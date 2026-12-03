const path = require("path");

const AuroraBetaStyler = require(path.join(__dirname, "..", "core", "plugins", "aurora-beta-styler"));

const footer = "Developed by: **Aljur Pogoy**";
const TIMEOUT = 30000;
const KICK_DELAY = 700;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

const adminIDsOf = (info) =>
  ((info && info.adminIDs) || []).map((a) => String(a && typeof a === "object" ? a.id : a));
const fetchThreadInfo = (api, threadID) =>
  new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value && typeof value === "object" ? value : null);
    };
    const timer = setTimeout(() => finish(null), 15000);

    try {
      const result = api.getThreadInfo(threadID, (err, value) => finish(err ? null : value));
      if (result && typeof result.then === "function") {
        result.then((value) => value && finish(value), () => {});
      }
    } catch {
      finish(null);
    }
  });

const getThreadInfo = async (api, threadID, tries = 3) => {
  for (let i = 0; i < tries; i++) {
    const info = await fetchThreadInfo(api, threadID);
    if (info) return info;
    console.error(`[filteruser] getThreadInfo returned null for ${threadID} (attempt ${i + 1}/${tries})`);
    if (i < tries - 1) await sleep(1000);
  }
  console.error(`[filteruser] getThreadInfo failed for ${threadID} after ${tries} attempts`);
  return null;
};
const isUnavailable = (user) => !!user && !!user.type && user.type !== "User";

module.exports = {
  config: {
    name: "filteruser",
    description: "Find unavailable, suspended or disabled accounts in the group and remove them.",
    usage: "/filteruser die",
    role: 1,
    cooldown: 5,
    aliases: ["filteruser", "filter-user"],
  },

  run: async ({ api, event, args, admins }) => {
    const { threadID, messageID, senderID } = event;
    const action = args[0]?.toLowerCase();

    if (action !== "die") {
      return api.sendMessage(
        style("Filter User", "📌", "Usage:\n• /filteruser die\n\nRemoves unavailable, suspended or disabled accounts from this group."),
        threadID,
        messageID
      );
    }

    try {
      const info = await getThreadInfo(api, threadID);

      if (!info) {
        return api.sendMessage(
          style("Filter User", "⚠️", "Could not read the group info (the API returned nothing). Please try again in a moment."),
          threadID,
          messageID
        );
      }

      if (info.isGroup === false) {
        return api.sendMessage(
          style("Filter User", "❌", "This command only works in group chats."),
          threadID,
          messageID
        );
      }

      const botID = String(api.getCurrentUserID());
      const adminIDs = adminIDsOf(info);
      const sender = String(senderID);

      const isDeveloper = Array.isArray(admins) && admins.map(String).includes(sender);
      if (!isDeveloper && !adminIDs.includes(sender)) {
        return api.sendMessage(
          style("Access Denied", "❌", "Only group admins can use this command."),
          threadID,
          messageID
        );
      }

      if (!adminIDs.includes(botID)) {
        return api.sendMessage(
          style("Filter User", "⚠️", "Please add the bot as a group admin to use this command."),
          threadID,
          messageID
        );
      }

      const targets = (info.userInfo || []).filter(
        (user) =>
          isUnavailable(user) &&
          String(user.id) !== botID &&
          !adminIDs.includes(String(user.id))
      );

      if (targets.length === 0) {
        return api.sendMessage(
          style("Filter User", "✅", "No unavailable, suspended or disabled accounts found in this group."),
          threadID,
          messageID
        );
      }

      await api.sendMessage(
        style("Filter User", "🔎", `Found ${targets.length} unavailable account(s). Removing them now...`),
        threadID
      );

      const success = [];
      const errors = [];

      for (const user of targets) {
        try {
          await callApi((cb) => api.removeUserFromGroup(String(user.id), threadID, cb));
          success.push(user.id);
        } catch (err) {
          errors.push(user.name || user.id);
        }
        await sleep(KICK_DELAY);
      }

      let msg = "";
      if (success.length > 0) {
        msg += `Successfully removed ${success.length} unavailable account(s).\n`;
      }
      if (errors.length > 0) {
        msg += `Could not remove ${errors.length} account(s):\n${errors.join("\n")}\n`;
      }

      return api.sendMessage(
        style("Filter User", errors.length > 0 ? "⚠️" : "✅", msg.trim()),
        threadID,
        messageID
      );
    } catch (error) {
      return api.sendMessage(
        style("Error", "❌", `Failed to filter users: ${String(error?.message || error).slice(0, 150)}`),
        threadID,
        messageID
      );
    }
  },
};
