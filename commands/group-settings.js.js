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
    headerStyle: "bold",
    bodyText,
    bodyStyle: "bold",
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

const isBotAdmin = async (api, threadID) => {
  try {
    const info = await callApi((cb) => api.getThreadInfo(threadID, cb));
    const adminIDs = (info.adminIDs || []).map((a) => String(a && typeof a === "object" ? a.id : a));
    return adminIDs.includes(String(api.getCurrentUserID()));
  } catch {
    return null;
  }
};

const reportFailure = async (api, threadID, header, what, err) => {
  console.error(`[group-settings] Could not restore ${what}: ${err?.message || err}`);
  const botAdmin = await isBotAdmin(api, threadID);
  const hint = botAdmin === false ? "\nThe bot is not a group admin. Make the bot an admin so it can restore it." : "";
  api.sendMessage(
    style(header, "⚠️", `Unauthorized ${what} change detected, but it could not be restored.${hint}`),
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
  const { _id, ...rest } = existing;
  const next = { name: "", locked: false, ...rest, ...fields };
  await col.deleteOne({ threadID });
  await col.insertOne({ ...next, threadID, updatedAt: new Date() });
  cache.set(threadID, { name: next.name, locked: next.locked });
};

const savePhoto = async (api, col, threadID, eventData) => {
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

      await save(col, threadID, { photo });

      const check = await col.findOne({ threadID });
      if (!check || !check.photo) {
        return { ok: false, reason: "The photo was saved but could not be read back from MongoDB." };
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

const restorePhoto = async (api, col, threadID) => {
  const doc = await col.findOne({ threadID });
  if (!doc || !doc.photo) return false;

  const buffer = Buffer.from(doc.photo, "base64");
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
    description: "Lock the thread name and group photo. Names are auto-saved to MongoDB.",
    usage: "/group-settings <on/off/status>",
    role: 4,
    cooldown: 5,
    aliases: ["group-settings", "groupsettings", "anti-thread", "antithread", "namelock", "antiphoto"],
  },

  handleEvent: true,

  async handleEvent({ api, event, db, admins }) {
    const { threadID, logMessageType, logMessageData, author } = event;
    const database = db || global.db;
    if (!threadID || !database) return;

    try {
      const col = database.db("threadNames");
      const record = await ensure(api, col, threadID);

      const adminList = (admins || global.admins || []).map(String);
      const authorized =
        String(author) === String(api.getCurrentUserID()) || adminList.includes(String(author));

      if (logMessageType === "log:thread-image") {
        log(`Photo change in ${threadID} by ${author} (locked: ${record.locked}, authorized: ${authorized})`);

        if (!record.locked) return;

        if (authorized) {
          const result = await savePhoto(api, col, threadID, logMessageData);
          if (!result.ok) log(`Could not update the saved photo: ${result.reason}`);
          return;
        }

        try {
          const restored = await restorePhoto(api, col, threadID);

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
          await reportFailure(api, threadID, "Photo Lock", "group photo", err);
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

      if (record.locked && !authorized) {
        api.setTitle(record.name, threadID, async (err) => {
          if (err) return reportFailure(api, threadID, "Name Lock", "thread name", err);
          api.sendMessage(
            style("Name Lock", "🔒", "Unauthorized thread name change detected. The name has been restored."),
            threadID
          );
        });
        return;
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

        const photo = await savePhoto(api, col, threadID, null);
        await save(col, threadID, { name: currentName, locked: true });

        const botAdmin = await isBotAdmin(api, threadID);
        const adminLine =
          botAdmin === true
            ? "Bot admin: Yes"
            : botAdmin === false
              ? "Bot admin: No. Make the bot a group admin so it can restore the name and photo."
              : "Bot admin: Could not check";

        return api.sendMessage(
          style(
            "Group Settings",
            "🔒",
            `Group lock is now ON.\nThread name: ${currentName || "None"}\nGroup photo: ${
              photo.ok ? `Saved to MongoDB (${photo.kb} KB)` : `Not saved. ${photo.reason}`
            }\n${adminLine}`
          ),
          threadID,
          messageID
        );
      }

      if (action === "off") {
        await ensure(api, col, threadID);
        await save(col, threadID, { locked: false, photo: "" });
        return api.sendMessage(
          style("Group Settings", "🔓", "Group lock is now OFF. Name changes are still saved automatically."),
          threadID,
          messageID
        );
      }

      if (action === "status") {
        const record = await ensure(api, col, threadID);
        const doc = await col.findOne({ threadID });
        const kb = doc && doc.photo ? Math.round((doc.photo.length * 0.75) / 1024) : 0;
        const botAdmin = await isBotAdmin(api, threadID);
        return api.sendMessage(
          style(
            "Group Settings",
            "📌",
            `Lock: ${record.locked ? "ON" : "OFF"}\nSaved name: ${record.name || "None"}\nSaved photo: ${
              kb ? `Yes (${kb} KB)` : "None"
            }\nBot admin: ${botAdmin === true ? "Yes" : botAdmin === false ? "No" : "Unknown"}`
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
