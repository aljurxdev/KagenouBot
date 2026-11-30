const path = require("path");
const fs = require("fs");
const axios = require("axios");

const AuroraBetaStyler = require(path.join(__dirname, "..", "core", "plugins", "aurora-beta-styler"));

const footer = "Developed by: **Aljur Pogoy**";
const TIMEOUT = 30000;
const MAX_PHOTO_BASE64 = 8 * 1024 * 1024;
const IMAGE_KEYS = ["imageSrc", "imageURL", "imageUrl", "threadImage", "image", "picture", "pictureUrl"];
const cache = new Map();
const checked = new Set();

const log = (message) => console.log(`[group-settings] ${message}`);

const style = (headerText, headerSymbol, bodyText) =>
  AuroraBetaStyler.styleOutput({
    headerText,
    headerSymbol,
    headerStyle: "sanSerif",
    bodyText,
    bodyStyle: "sanSerif",
    footerText: footer,
  });

const callApi = (fn) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Request timed out.")), TIMEOUT);
    const done = (err, value) => {
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(value);
    };

    try {
      const result = fn(done);
      if (result && typeof result.then === "function") {
        result.then(
          (value) => done(null, value),
          (err) => done(err || new Error("Request failed."))
        );
      }
    } catch (err) {
      done(err);
    }
  });

const fetchName = (api, threadID) =>
  new Promise((resolve) => {
    try {
      api.getThreadInfo(threadID, (err, info) => {
        if (err || !info) return resolve("");
        resolve(info.threadName ?? info.name ?? "");
      });
    } catch {
      resolve("");
    }
  });

const getGroupAdminIDs = async (api, threadID) => {
  try {
    const info = await callApi((cb) => api.getThreadInfo(threadID, cb));
    return (info.adminIDs || []).map((a) => String(a && typeof a === "object" ? a.id : a));
  } catch (err) {
    log(`Could not read adminIDs for ${threadID}: ${err?.message || err}`);
    return null;
  }
};

const isAuthorized = async (api, threadID, author) => {
  if (String(author) === String(api.getCurrentUserID())) return true;

  const adminIDs = await getGroupAdminIDs(api, threadID);
  if (!adminIDs) return true;

  return adminIDs.includes(String(author));
};

const reportFailure = (api, threadID, header, what, err) => {
  console.error(`[group-settings] Could not restore ${what}: ${err?.message || err}`);
  api.sendMessage(
    style(header, "⚠️", `Unauthorized ${what} change detected, but it could not be restored.\n${String(err?.message || err).slice(0, 150)}`),
    threadID
  );
};

const pickUrl = (value) => {
  if (typeof value === "string" && /^https?:\/\//i.test(value)) return value;
  if (value && typeof value === "object") {
    return pickUrl(value.uri) || pickUrl(value.url) || pickUrl(value.src);
  }
  return "";
};

const findImageUrl = (info) => {
  if (!info || typeof info !== "object") return "";

  for (const key of IMAGE_KEYS) {
    const url = pickUrl(info[key]);
    if (url) return url;
  }

  for (const key of Object.keys(info)) {
    if (/image|img|pic|photo/i.test(key)) {
      const url = pickUrl(info[key]);
      if (url) return url;
    }
  }

  return "";
};

const urlFromEvent = async (api, data) => {
  if (!data || typeof data !== "object") return "";

  const direct = pickUrl(data.url) || pickUrl(data.image) || pickUrl(data.uri);
  if (direct) return direct;

  const attachmentID = data.attachmentID || data.attachment_id || data.fbid;
  if (attachmentID && typeof api.resolvePhotoUrl === "function") {
    try {
      const resolved = await callApi((cb) => api.resolvePhotoUrl(attachmentID, cb));
      return pickUrl(resolved);
    } catch (err) {
      log(`resolvePhotoUrl failed: ${err?.message || err}`);
    }
  }

  return "";
};

const fetchPhotoURL = async (api, threadID) => {
  const info = await callApi((cb) => api.getThreadInfo(threadID, cb));
  const url = findImageUrl(info);
  if (!url) {
    log(`getThreadInfo has no image URL for ${threadID}. Keys: ${Object.keys(info || {}).join(", ")}`);
  }
  return url;
};

const downloadImage = async (url) => {
  const res = await axios.get(url, {
    responseType: "arraybuffer",
    timeout: TIMEOUT,
    headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/120 Safari/537.36" },
  });
  return Buffer.from(res.data).toString("base64");
};

const extFromBuffer = (buffer) => {
  if (buffer.length > 4 && buffer[0] === 0x89 && buffer[1] === 0x50) return ".png";
  if (buffer.length > 3 && buffer[0] === 0x47 && buffer[1] === 0x49) return ".gif";
  if (buffer.length > 12 && buffer.slice(8, 12).toString() === "WEBP") return ".webp";
  return ".jpg";
};

const ensure = async (api, col, threadID) => {
  if (cache.has(threadID)) return cache.get(threadID);

  let doc = await col.findOne({ threadID });
  if (!doc) {
    const name = await fetchName(api, threadID);
    doc = { threadID, name, locked: false, updatedAt: new Date() };
    await col.insertOne(doc);
  }

  const record = { name: doc.name, locked: doc.locked };
  cache.set(threadID, record);
  return record;
};

const save = async (col, threadID, fields) => {
  const existing = (await col.findOne({ threadID })) || {};
  const { _id, photo, ...rest } = existing;
  const next = { name: "", locked: false, ...rest, ...fields };
  await col.deleteOne({ threadID });
  await col.insertOne({ ...next, threadID, updatedAt: new Date() });
  cache.set(threadID, { name: next.name, locked: next.locked });
};

const writePhoto = async (photoCol, threadID, photo) => {
  try {
    await photoCol.updateOne(
      { threadID },
      { $set: { threadID, photo, updatedAt: new Date() } },
      { upsert: true }
    );
    const check = await photoCol.findOne({ threadID });
    if (check && check.photo) return true;
    log("updateOne did not persist the photo, retrying with insertOne");
  } catch (err) {
    log(`updateOne failed: ${err?.message || err}`);
  }

  try {
    await photoCol.deleteOne({ threadID });
    await photoCol.insertOne({ threadID, photo, updatedAt: new Date() });
    const check = await photoCol.findOne({ threadID });
    if (check && check.photo) return true;
    log(`Read back after insertOne: ${check ? Object.keys(check).join(", ") : "no document"}`);
  } catch (err) {
    log(`insertOne failed: ${err?.message || err}`);
  }

  return false;
};

const readPhoto = async (photoCol, threadID) => {
  const doc = await photoCol.findOne({ threadID });
  return (doc && doc.photo) || "";
};

const savePhoto = async (api, database, threadID, eventData) => {
  const photoCol = database.db("threadPhotos");
  const urls = [];

  const fromEvent = await urlFromEvent(api, eventData);
  if (fromEvent) urls.push(fromEvent);

  try {
    const fromInfo = await fetchPhotoURL(api, threadID);
    if (fromInfo && !urls.includes(fromInfo)) urls.push(fromInfo);
  } catch (err) {
    log(`getThreadInfo failed: ${err?.message || err}`);
  }

  if (urls.length === 0) {
    return { ok: false, reason: "No photo URL found. The group may not have a photo." };
  }

  let lastError = "";

  for (const url of urls) {
    try {
      const photo = await downloadImage(url);

      if (photo.length > MAX_PHOTO_BASE64) {
        return { ok: false, reason: "The photo is too large to store." };
      }

      const stored = await writePhoto(photoCol, threadID, photo);
      if (!stored) {
        return { ok: false, reason: "The photo downloaded but MongoDB did not keep it. Check the bot logs." };
      }

      const kb = Math.round((photo.length * 0.75) / 1024);
      log(`Saved group photo for ${threadID} (${kb} KB)`);
      return { ok: true, kb };
    } catch (err) {
      lastError = err?.response?.status ? `HTTP ${err.response.status}` : err?.message || String(err);
      log(`Photo download failed: ${lastError}`);
    }
  }

  return { ok: false, reason: `Download failed (${lastError}).` };
};

const restorePhoto = async (api, database, threadID) => {
  const photo = await readPhoto(database.db("threadPhotos"), threadID);
  if (!photo) return false;

  const buffer = Buffer.from(photo, "base64");
  const filePath = path.join(process.cwd(), `groupphoto_${threadID}_${Date.now()}${extFromBuffer(buffer)}`);

  try {
    fs.writeFileSync(filePath, buffer);
    await callApi((cb) => api.changeGroupImage(fs.createReadStream(filePath), threadID, cb));
    return true;
  } finally {
    try {
      fs.unlinkSync(filePath);
    } catch {}
  }
};

module.exports = {
  config: {
    name: "group-settings",
    description: "Lock the thread name and group photo. Only group admins can change them.",
    usage: "/group-settings <on/off/status>",
    role: 4,
    cooldown: 5,
    aliases: ["group-settings", "groupsettings", "anti-thread", "antithread", "namelock", "antiphoto"],
  },

  handleEvent: true,

  async handleEvent({ api, event, db }) {
    const { threadID, logMessageType, logMessageData, author } = event;
    const database = db || global.db;
    if (!threadID || !database) return;

    try {
      const col = database.db("threadNames");
      const record = await ensure(api, col, threadID);

      if (logMessageType === "log:thread-image") {
        if (!record.locked) return;

        const authorized = await isAuthorized(api, threadID, author);
        log(`Photo change in ${threadID} by ${author} (authorized: ${authorized})`);

        if (authorized) {
          const result = await savePhoto(api, database, threadID, logMessageData);
          if (!result.ok) log(`Could not update the saved photo: ${result.reason}`);
          return;
        }

        try {
          const restored = await restorePhoto(api, database, threadID);

          if (restored) {
            api.sendMessage(
              style("Photo Lock", "🔒", "Unauthorized group photo change detected. The photo has been restored."),
              threadID
            );
          } else {
            api.sendMessage(
              style(
                "Photo Lock",
                "⚠️",
                "Unauthorized group photo change detected, but there is no saved photo to restore. Run /group-settings on again to save one."
              ),
              threadID
            );
          }
        } catch (err) {
          reportFailure(api, threadID, "Photo Lock", "group photo", err);
        }
        return;
      }

      if (logMessageType !== "log:thread-name") {
        if (record.locked && !checked.has(threadID)) {
          checked.add(threadID);
          const currentName = await fetchName(api, threadID);
          if (currentName && currentName !== record.name) {
            api.setTitle(record.name, threadID, (err) => {
              if (err) return;
              api.sendMessage(
                style("Name Lock", "🔒", "The thread name was changed while the bot was offline. The locked name has been restored."),
                threadID
              );
            });
          }
        }
        return;
      }

      checked.add(threadID);

      const newName = logMessageData?.name ?? "";

      if (record.locked) {
        const authorized = await isAuthorized(api, threadID, author);
        log(`Name change in ${threadID} by ${author} (authorized: ${authorized})`);

        if (!authorized) {
          api.setTitle(record.name, threadID, (err) => {
            if (err) return reportFailure(api, threadID, "Name Lock", "thread name", err);
            api.sendMessage(
              style("Name Lock", "🔒", "Unauthorized thread name change detected. The name has been restored."),
              threadID
            );
          });
          return;
        }
      }

      await save(col, threadID, { name: newName });
    } catch (error) {
      console.error("[group-settings] error:", error?.message || error);
    }
  },

  run: async ({ api, event, args, db, admins }) => {
    const { threadID, messageID, senderID } = event;
    const action = args[0]?.toLowerCase();

    if (!admins.includes(senderID.toString())) {
      return api.sendMessage(
        style("Access Denied", "❌", "Only developers can manage the group settings."),
        threadID,
        messageID
      );
    }

    if (!db) {
      return api.sendMessage(
        style("Error", "❌", "Database not initialized. Ensure MongoDB is connected and try again."),
        threadID,
        messageID
      );
    }

    const col = db.db("threadNames");

    try {
      if (action === "on") {
        const record = await ensure(api, col, threadID);
        const currentName = (await fetchName(api, threadID)) || record.name;

        const photo = await savePhoto(api, db, threadID, null);
        await save(col, threadID, { name: currentName, locked: true });

        return api.sendMessage(
          style(
            "Group Settings",
            "🔒",
            `Group lock is now ON.\nThread name: ${currentName || "None"}\nGroup photo: ${
              photo.ok ? `Saved to MongoDB (${photo.kb} KB)` : `Not saved. ${photo.reason}`
            }\nOnly group admins can change the name or photo. Changes by other members are restored.`
          ),
          threadID,
          messageID
        );
      }

      if (action === "off") {
        await ensure(api, col, threadID);
        await save(col, threadID, { locked: false });
        await db.db("threadPhotos").deleteOne({ threadID });
        return api.sendMessage(
          style("Group Settings", "🔓", "Group lock is now OFF. Name changes are still saved automatically."),
          threadID,
          messageID
        );
      }

      if (action === "status") {
        const record = await ensure(api, col, threadID);
        const photo = await readPhoto(db.db("threadPhotos"), threadID);
        const kb = photo ? Math.round((photo.length * 0.75) / 1024) : 0;
        return api.sendMessage(
          style(
            "Group Settings",
            "📌",
            `Lock: ${record.locked ? "ON" : "OFF"}\nSaved name: ${record.name || "None"}\nSaved photo: ${
              kb ? `Yes (${kb} KB)` : "None"
            }`
          ),
          threadID,
          messageID
        );
      }

      return api.sendMessage(
        style("Group Settings", "📌", "Usage:\n• /group-settings on\n• /group-settings off\n• /group-settings status"),
        threadID,
        messageID
      );
    } catch (error) {
      return api.sendMessage(
        style("Error", "❌", `Failed to update group settings: ${error.message}`),
        threadID,
        messageID
      );
    }
  },
};
