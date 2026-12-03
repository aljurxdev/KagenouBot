const AuroraBetaStyler = require("@aurora/styler");

const cache = new Map();
const adminCache = new Map();
const failNotice = new Map();
const debugThreads = new Set();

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

const isBotStaff = (uid) => {
  uid = String(uid);
  if (!global.config) return false;
  return ["developers", "admins", "moderators", "vips"].some((key) =>
    (global.config[key] || []).map(String).includes(uid)
  );
};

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

const getAdminList = async (api, threadID, force = false) => {
  const hit = adminCache.get(threadID);
  if (!force && hit && Date.now() - hit.at < ADMIN_TTL) return hit.ids;

  try {
    const info = await callApi((cb) => api.getThreadInfo(threadID, cb));
    const ids = ((info && info.adminIDs) || []).map((a) => String(a && typeof a === "object" ? a.id : a));
    adminCache.set(threadID, { ids, at: Date.now() });
    return ids;
  } catch (err) {
    console.error(`Chat-Off: could not read adminIDs for ${threadID}: ${err.message}`);
    return null;
  }
};

const checkAdmin = async (api, threadID, uid) => {
  const id = String(uid);

  const cached = await getAdminList(api, threadID);
  if (cached && cached.includes(id)) return "admin";

  const fresh = await getAdminList(api, threadID, true);
  if (!fresh) return "unknown";
  if (fresh.includes(id)) return "admin";
  if (fresh.length === 0) return "empty";
  return "member";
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

const adminSummary = (ids) =>
  ids === null
    ? "Group admins: could not read the admin list. Kicking will not work until the bot can read it."
    : ids.length === 0
      ? "Group admins: none found. Only bot staff (config roles) can chat in this group."
      : `Group admins found: ${ids.length}`;

module.exports = {
  config: {
    name: "chat-off",
    description: "Disable chat for members. Only group admins can chat. Everyone else is kicked if they chat.",
    usage: "chat-off [on|off|status|debug]",
    category: "System ⚡",
    role: 4,
    nonPrefix: false,
  },

  run: async ({ api, event, args, db }) => {
    const { threadID, messageID } = event;

    const send = (header, body, symbol) =>
      api.sendMessage(style(header, body, symbol), threadID, messageID);

    if (!db) {
      return send("Error", "Database not initialized. Ensure MongoDB is connected and try again.", "❌");
    }

    const col = db.db("chatOffThreads");
    const action = args[0]?.toLowerCase();

    try {
      if (action === "on") {
        await setEnabled(col, threadID, true);
        const ids = await getAdminList(api, threadID, true);
        return send(
          "Chat-Off",
          `Chat is now disabled. Only the group admins can chat. Anyone else who sends a message will be kicked.\n${adminSummary(ids)}`,
          "🚫"
        );
      }

      if (action === "off") {
        await setEnabled(col, threadID, false);
        return send("Chat-Off", "Chat is now enabled for everyone.", "✅");
      }

      if (action === "status") {
        const enabled = await isEnabled(col, threadID);
        const ids = await getAdminList(api, threadID, true);
        return send(
          "Chat-Off",
          `Chat-off: ${enabled ? "ON" : "OFF"}\n${adminSummary(ids)}\nDebug: ${debugThreads.has(threadID) ? "ON" : "OFF"}`,
          "📌"
        );
      }

      if (action === "debug") {
        const mode = args[1]?.toLowerCase();

        if (mode === "on") {
          debugThreads.add(threadID);
          return send("Chat-Off Debug", "Debug is ON. The bot will explain what it does with every message in this group.", "🛠️");
        }

        if (mode === "off") {
          debugThreads.delete(threadID);
          return send("Chat-Off Debug", "Debug is now OFF.", "🛠️");
        }

        return send("Chat-Off Debug", "Usage:\n• /chat-off debug on\n• /chat-off debug off", "📌");
      }

      return send("Chat-Off", "Usage:\n• /chat-off on\n• /chat-off off\n• /chat-off status\n• /chat-off debug on|off", "⚠️");
    } catch (error) {
      return send("Error", `Failed to update chat-off: ${error.message}`, "❌");
    }
  },

  handleEvent: async ({ api, event, db }) => {
    const { threadID, senderID, body, attachments, type } = event;

    if (type !== "message" && type !== "message_reply") return;
    if (!body && !(attachments && attachments.length)) return;
    if (!senderID) return;
    if (String(senderID) === String(api.getCurrentUserID())) return;

    const report = (reason) => {
      if (debugThreads.has(threadID)) {
        api.sendMessage(style("Chat-Off Debug", `Sender: ${senderID}\n${reason}`, "🛠️"), threadID);
      }
    };

    const database = db || global.db;
    if (!database) return report("No database connection.");

    try {
      const col = database.db("chatOffThreads");

      if (!(await isEnabled(col, threadID))) return report("Chat-off is OFF in this group. Nothing to do.");

      const status = await checkAdmin(api, threadID, senderID);

      if (status === "admin") return report("The sender is a group admin. Allowed.");
      if (status === "unknown") return report("Could not read the admin list, so nobody was kicked.");

      if (status === "empty" && isBotStaff(senderID)) {
        return report("This group has no admins, and the sender is bot staff. Allowed.");
      }

      report(
        status === "empty"
          ? "This group has no admins and the sender is not bot staff. Kicking."
          : "The sender is not a group admin. Kicking."
      );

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
                `Could not remove ${name}. Make sure the bot has permission to remove members in this group.\n${String(err.message).slice(0, 120)}`,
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
      report(`Error: ${err.message}`);
    }
  },
};
