const AuroraBetaStyler = require("@aurora/styler");

const cache = new Map();
const adminCache = new Map();
const failNotice = new Map();

const ADMIN_TTL = 60 * 1000;
const NOTICE_DELAY = 60 * 1000;
const TIMEOUT = 15000;

const style = (header, body, symbol, footer = "Developed by: **Aljur Pogoy**") =>
  AuroraBetaStyler.styleOutput({
    headerText: header,
    headerSymbol: symbol,
    headerStyle: "bold",
    bodyText: body,
    bodyStyle: "bold",
    footerText: footer,
  });

const callApi = (fn) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error("Request timed out.");
      err.timeout = true;
      reject(err);
    }, TIMEOUT);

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

const getAdminIDs = async (api, threadID, force = false) => {
  const hit = adminCache.get(threadID);
  if (!force && hit && Date.now() - hit.at < ADMIN_TTL) return hit.ids;

  try {
    const info = await callApi((cb) => api.getThreadInfo(threadID, cb));
    const ids = ((info && info.adminIDs) || []).map((a) => String(a && typeof a === "object" ? a.id : a));

    if (ids.length === 0) {
      console.error(`Chat-Off: no adminIDs found for ${threadID}, skipping.`);
      return null;
    }

    adminCache.set(threadID, { ids, at: Date.now() });
    return ids;
  } catch (err) {
    console.error(`Chat-Off: could not read adminIDs for ${threadID}: ${err.message}`);
    return null;
  }
};

const isGroupAdmin = async (api, threadID, uid) => {
  const id = String(uid);

  const cached = await getAdminIDs(api, threadID);
  if (cached && cached.includes(id)) return true;

  const fresh = await getAdminIDs(api, threadID, true);
  return fresh ? fresh.includes(id) : null;
};

const isEnabled = async (col, threadID) => {
  if (cache.has(threadID)) return cache.get(threadID);
  const doc = await col.findOne({ threadID });
  const enabled = !!doc;
  cache.set(threadID, enabled);
  return enabled;
};

const setEnabled = async (col, threadID, enabled) => {
  await col.deleteOne({ threadID });
  if (enabled) await col.insertOne({ threadID, enabledAt: new Date() });
  cache.set(threadID, enabled);
};

module.exports = {
  config: {
    name: "chat-off",
    description: "Disable chat for members. Only group admins can chat. Everyone else is kicked if they chat.",
    usage: "chat-off [on|off]",
    category: "System ⚡",
    role: 4,
    nonPrefix: false,
  },

  run: async ({ api, event, args, db }) => {
    const { threadID, messageID } = event;

    if (!db) {
      return api.sendMessage(
        style("Error", "Database not initialized. Ensure MongoDB is connected and try again.", "❌"),
        threadID,
        messageID
      );
    }

    const col = db.db("chatOffThreads");
    const action = args[0]?.toLowerCase();

    try {
      if (action === "on") {
        await setEnabled(col, threadID, true);
        return api.sendMessage(
          style(
            "Chat-Off",
            "Chat is now disabled. Only the group admins can chat. Anyone else who sends a message will be kicked.",
            "🚫"
          ),
          threadID,
          messageID
        );
      }

      if (action === "off") {
        await setEnabled(col, threadID, false);
        return api.sendMessage(
          style("Chat-Off", "Chat is now enabled for everyone.", "✅"),
          threadID,
          messageID
        );
      }

      return api.sendMessage(
        style("Chat-Off", "Usage: /chat-off [on|off]", "⚠️"),
        threadID,
        messageID
      );
    } catch (error) {
      return api.sendMessage(
        style("Error", `Failed to update chat-off: ${error.message}`, "❌"),
        threadID,
        messageID
      );
    }
  },

  handleEvent: async ({ api, event, db }) => {
    const { threadID, senderID, body, attachments, type } = event;

    if (type !== "message" && type !== "message_reply") return;
    if (!body && !(attachments && attachments.length)) return;
    if (!senderID) return;
    if (String(senderID) === String(api.getCurrentUserID())) return;

    const database = db || global.db;
    if (!database) return;

    try {
      const col = database.db("chatOffThreads");
      if (!(await isEnabled(col, threadID))) return;

      const admin = await isGroupAdmin(api, threadID, senderID);
      if (admin !== false) return;

      const userInfo = await api.getUserInfo([senderID]);
      const name = userInfo[senderID]?.name || "Unknown User";

      try {
        await callApi((cb) => api.removeUserFromGroup(senderID, threadID, cb));
      } catch (err) {
        if (!err.timeout) {
          console.error(`Chat-Off Error | could not remove ${senderID}: ${err.message}`);

          if ((failNotice.get(threadID) || 0) < Date.now()) {
            failNotice.set(threadID, Date.now() + NOTICE_DELAY);
            await api.sendMessage(
              style(
                "Chat-Off System",
                `Could not remove ${name}. Make sure the bot has permission to remove members in this group.`,
                "⚠️"
              ),
              threadID
            );
          }
          return;
        }
      }

      await api.sendMessage(
        style(
          "Chat-Off System",
          `User ${name} has been kicked for chatting while chat is disabled.`,
          "🚫",
          "You have been removed automatically."
        ),
        threadID
      );
    } catch (err) {
      console.error(`Chat-Off Error | ${err.message}`);
    }
  },
};
