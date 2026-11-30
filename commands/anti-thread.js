const path = require("path");
const fs = require("fs");
const axios = require("axios");

const AuroraBetaStyler = require(path.join(__dirname, "..", "core", "plugins", "aurora-beta-styler"));

const footer = "Developed by: **Aljur Pogoy**";
const TIMEOUT = 30000;
const MAX_PHOTO_BASE64 = 8 * 1024 * 1024;
const cache = new Map();
const checked = new Set();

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

const fetchPhotoURL = async (api, threadID) => {
  try {
    const info = await callApi((cb) => api.getThreadInfo(threadID, cb));
    return (info && (info.imageSrc || (info.image && info.image.uri))) || "";
  } catch {
    return "";
  }
};

const downloadImage = async (url) => {
  const res = await axios.get(url, { responseType: "arraybuffer", timeout: TIMEOUT });
  return Buffer.from(res.data).toString("base64");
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

const savePhoto = async (api, col, threadID, urlHint) => {
  const candidates = [urlHint, await fetchPhotoURL(api, threadID)].filter(Boolean);

  for (const url of candidates) {
    try {
      const photo = await downloadImage(url);
      if (photo.length > MAX_PHOTO_BASE64) return false;
      await save(col, threadID, { photo });
      return true;
    } catch (err) {
      console.error(`group-settings photo download error: ${err?.message || err}`);
    }
  }

  return false;
};

const restorePhoto = async (api, col, threadID) => {
  const doc = await col.findOne({ threadID });
  if (!doc || !doc.photo) return false;

  const filePath = path.join(process.cwd(), `groupphoto_${threadID}_${Date.now()}.jpg`);

  try {
    fs.writeFileSync(filePath, Buffer.from(doc.photo, "base64"));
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
        if (!record.locked) return;

        if (authorized) {
          await savePhoto(api, col, threadID, logMessageData && logMessageData.url);
          return;
        }

        try {
          const restored = await restorePhoto(api, col, threadID);
          if (restored) {
            api.sendMessage(
              style("Photo Lock", "🔒", "Unauthorized group photo change detected. The photo has been restored."),
              threadID
            );
          }
        } catch (err) {
          console.error(`group-settings restore error: ${err?.message || err}`);
          api.sendMessage(
            style("Photo Lock", "⚠️", "Unauthorized group photo change detected, but the photo could not be restored."),
            threadID
          );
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
        api.setTitle(record.name, threadID, (err) => {
          if (err) return;
          api.sendMessage(
            style("Name Lock", "🔒", "Unauthorized thread name change detected. The name has been restored."),
            threadID
          );
        });
        return;
      }

      await save(col, threadID, { name: newName });
    } catch (error) {
      console.error("group-settings error:", error?.message || error);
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

        let photoSaved = false;
        try {
          photoSaved = await savePhoto(api, col, threadID);
        } catch (err) {
          console.error(`group-settings photo save error: ${err?.message || err}`);
        }

        await save(col, threadID, { name: currentName, locked: true });

        return api.sendMessage(
          style(
            "Group Settings",
            "🔒",
            `Group lock is now ON.\nThread name: ${currentName || "None"}\nGroup photo: ${
              photoSaved ? "Saved" : "None saved (the group has no photo or it could not be downloaded)"
            }`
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
        return api.sendMessage(
          style(
            "Group Settings",
            "📌",
            `Lock: ${record.locked ? "ON" : "OFF"}\nSaved name: ${record.name || "None"}\nSaved photo: ${
              doc && doc.photo ? "Yes" : "None"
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
