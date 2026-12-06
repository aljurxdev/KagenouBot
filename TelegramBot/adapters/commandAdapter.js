/**
* @Note Do Not Modify This File.
*/

const path = require("path");
const { log } = require("../utils");

const root = path.join(__dirname, "..", "..");
const tryRequire = (p) => { try { return require(p); } catch { return null; } };
const AuroraBetaStyler = tryRequire(path.join(root, "core", "plugins", "aurora-beta-styler.js"));
const aurora = tryRequire(path.join(root, "core", "aurora"));

const styled = (headerText, bodyText, headerSymbol, footerText = "") => {
  try {
    if (AuroraBetaStyler && AuroraBetaStyler.styleOutput) {
      return AuroraBetaStyler.styleOutput({ headerText, headerSymbol, headerStyle: "bold", bodyText, bodyStyle: "sansSerif", footerText });
    }
  } catch {}
  return `${headerSymbol} ${headerText}\n${bodyText}`;
};

/**
 * @returns {Object}
 */
const tgConfig = () => (global.config && global.config.telegram) || {};

function isTelegramOpen(command) {
  return !!(command && command.config && command.config.TelegramRole === true);
}
function getRole(uid) {
  uid = String(uid);
  const t = tgConfig();
  const has = (k) => (t[k] || []).map(String).includes(uid);
  if (has("developers")) return 4;
  if (has("vips")) return 3;
  if (has("moderators")) return 2;
  if (has("admins")) return 1;
  return 0;
}
async function sendMessage(api, messageData) {
  const { threadID, message, replyHandler, messageID, senderID, attachment } = messageData;
  if (threadID === undefined || threadID === null) throw new Error("ThreadID cannot be undefined.");
  const hasText = message != null && String(message).trim() !== "";
  if (!hasText && !attachment) return;

  let finalMessage = hasText ? String(message) : "";
  if (hasText && global.profanityFilter && global.profanityEnabled) {
    try { finalMessage = global.profanityFilter.clean(finalMessage); }
    catch (e) { log.error(`Profanity filter error in sendMessage: ${e.message}`); }
  }

  const info = await api.sendMessage({ body: finalMessage, attachment }, threadID, null, messageID || null);

  if (typeof replyHandler === "function" && info) {
    global.Kagenou = global.Kagenou || { replies: {}, replyListeners: new Map() };
    const ttl = (global.config.replyTimeout || 300) * 1000;
    global.Kagenou.replies[info.messageID] = { callback: replyHandler, author: senderID };
    const t = setTimeout(() => delete global.Kagenou.replies[info.messageID], ttl);
    if (t.unref) t.unref();
  }
  return info;
}
function createCommandAdapter({ api }) {
  const cfg = () => tgConfig();

   /**
   * @returns {Promise<boolean>} True when a handler consumed the reply
   */
  async function routeReply(event) {
    const id = event.messageReply && event.messageReply.messageID;
    if (!id) return false;
    const attachments = event.attachments || [];
    const fail = async (err) => {
      log.error(`Reply handler failed (${id}): ${err.message}`);
      await api.sendMessage(`An error occurred while processing your reply: ${err.message}`, event.threadID, null, event.messageID).catch(() => {});
    };

    const rd = global.Kagenou && global.Kagenou.replies && global.Kagenou.replies[id];
    if (rd) {
      if (rd.author && String(event.senderID) !== String(rd.author)) {
        await api.sendMessage("Only the original sender can reply to this message.", event.threadID, null, event.messageID).catch(() => {});
        return true;
      }
      try { await rd.callback({ ...event, event, api, attachments, data: rd }); } catch (e) { await fail(e); }
      return true;
    }

    const el = global.replyListeners && global.replyListeners.get(id);
    if (el) {
      if (el.expiresAt && Date.now() > el.expiresAt) { global.replyListeners.delete(id); return true; }
      try { await el.callback({ ...event, event, api, attachments, data: el.data || {}, originalMessageID: id }); } catch (e) { await fail(e); }
      return true;
    }

    const kl = global.Kagenou && global.Kagenou.replyListeners && global.Kagenou.replyListeners.get(id);
    if (kl) {
      if (typeof kl.callback === "function") {
        try {
          await kl.callback({ api, event, attachments, data: { senderID: event.senderID, threadID: event.threadID, messageID: event.messageID } });
        } catch (e) { await fail(e); }
        global.Kagenou.replyListeners.delete(id);
      }
      return true;
    }
    return false;
  }
  async function handleMessage(event) {
    const { threadID, senderID, body, messageID } = event;
    const attachments = event.attachments || [];
    if (!body && !attachments.length) return;
    let message = body ? body.trim() : "";
    const reply = (text) => api.sendMessage(text, threadID, null, messageID);

    if (global.profanityFilter && global.profanityEnabled) {
      try {
        const censored = global.profanityFilter.clean(message);
        if (censored !== message) {
          if (getRole(senderID) < 2) return;
          event.body = censored;
          message = censored;
        }
      } catch (e) { log.error(`Profanity filter error: ${e.message}`); }
    }

    const words = message.split(/ +/);
    const prefix = typeof global.getPrefix === "function" ? global.getPrefix(threadID) : (global.config.Prefix || ["/"])[0];
    let commandName = words[0] ? words[0].toLowerCase() : "";
    let args = words.slice(1);
    let command = null;
    let isCommandAttempt = false;

    if (message.startsWith(prefix)) {
      const parts = message.slice(prefix.length).split(/ +/);
      commandName = (parts[0] || "").toLowerCase();
      args = parts.slice(1);
      command = global.commands.get(commandName);
      isCommandAttempt = true;
      if (command && command.config && command.config.nonPrefix && message === commandName) command = null;
    }
    if (!command) {
      command = global.nonPrefixCommands.get(commandName);
      if (command) isCommandAttempt = true;
    }

    if (isCommandAttempt && global.db) {
      try {
        const banned = await global.db.db("bannedUsers").findOne({ userId: String(senderID) });
        if (banned) {
          return reply(styled("Access Denied", `You are currently banned from using this bot.\n\n📌 Reason: ${banned.reason || "No reason provided"}`, "🚫", "**Banned Users**"));
        }
      } catch (e) {
        log.error(`Error checking banned user: ${e.message}`);
        return reply("Error checking ban status. Please try again later.");
      }
    }

    if (!command) {
      if (!isCommandAttempt) return;
      if (commandName === "start" && !event.isGroup) {
        return reply(styled(`Hello, I'm ${global.config.botName}!`, `Type ${prefix}help to see everything I can do.`, "🌟", global.config.botName));
      }
      if (event.isGroup && !cfg().replyUnknownInGroups) return;
      return reply(styled("Unknown Command", `Oops! That command doesn't exist.\nTry ${prefix}help to see all available commands.`, "🔍", `${global.config.botName} • Type ${prefix}help anytime!`));
    }

    if (command.config && command.config.nsfw && !global.nsfwEnabled.get(threadID)) {
      return reply("🚫 NSFW commands are disabled in this chat. An admin can enable them using nsfw on.");
    }

    const userRole = getRole(senderID);
    if (global.maintenanceMode && userRole === 0) {
      return reply(styled("Bot Under Maintenance", "Please try again later, bot is under maintenance.", "🔧"));
    }

    const commandRole = (command.config && command.config.role) ?? command.role ?? 0;
    if (userRole < commandRole && !isTelegramOpen(command)) {
      return reply(styled("Permission Denied", "Only Moderators, VIPs, or higher can use this command.", "🛡️"));
    }

    const disabled = global.disabledCommands.get("disabled") || [];
    if (disabled.includes(commandName)) {
      return reply(`${commandName.charAt(0).toUpperCase() + commandName.slice(1)} Command is under maintenance, please wait..`);
    }

    const cooldown = (command.config && command.config.cooldown) ?? command.cooldown ?? 0;
    const key = `${senderID}:${commandName}`;
    const expiry = global.userCooldowns.get(key);
    if (expiry && Date.now() < expiry) {
      return sendMessage(api, { threadID, messageID, message: `Please wait ${Math.ceil((expiry - Date.now()) / 1000)} second(s) before using '${commandName}' again.` });
    }
    if (cooldown > 0) global.userCooldowns.set(key, Date.now() + cooldown * 1000);

    try {
      if (global.trackUsage) global.trackUsage(commandName);
      const admins = cfg().admins || [];
      if (command.execute) {
        await command.execute(api, event, args, global.commands, prefix, admins, [], (a, d) => sendMessage(a || api, d), global.usersData, global.globalData);
      } else if (command.run) {
        await command.run({ api, event, args, attachments, usersData: global.usersData, globalData: global.globalData, admins, prefix, db: global.db, commands: global.commands });
      }
      if (global.db && global.usersData.has(senderID)) {
        await global.db.db("users").updateOne(
          { userId: senderID },
          { $set: { userId: senderID, data: global.usersData.get(senderID) || {} } },
          { upsert: true }
        );
      }
    } catch (error) {
      log.error(`Failed to execute command '${commandName}': ${error.message}`);
      sendMessage(api, { threadID, message: `Error executing command '${commandName}': ${error.message}` }).catch(() => {});
    }
  }
  async function handleReaction(event) {
    const { messageID, reaction, threadID, senderID } = event;
    if (!reaction) return;
    if (!global.usersData.has(senderID)) global.usersData.set(senderID, { messages: 0, reactions: 0 });
    const stats = global.usersData.get(senderID);
    stats.reactions = (stats.reactions || 0) + 1;

    const info = global.reactionData.get(messageID);
    if (!info) return;
    info.count = (info.count || 0) + 1;
    info.users = info.users || new Set();
    info.users.add(senderID);
    if (!info.callback) return;
    try {
      await info.callback({ api, event, reaction, threadID, messageID, senderID });
      global.reactionData.delete(messageID);
    } catch (e) {
      log.error(`Reaction callback failed: ${e.message}`);
      await api.sendMessage(`An error occurred while processing your reaction: ${e.message}`, threadID, null, messageID).catch(() => {});
    }
  }

   /**
   * @type {Set<string>}
   */
  const recentJoin = new Set();

  async function handleThreadEvent(event) {
    const botId = String(api.getCurrentUserID());
    const { threadID } = event;
    const data = event.logMessageData || {};
    const ts = global.threadState;

    if (event.logMessageType === "log:subscribe") {
      const added = data.addedParticipants || [];
      if (!added.some((u) => String(u.userFbId) === botId)) return;
      if (recentJoin.has(threadID)) return;
      recentJoin.add(threadID);
      const t = setTimeout(() => recentJoin.delete(threadID), 15000);
      if (t.unref) t.unref();

      log.info(`Bot was added to thread ${threadID}`);
      let threadName = `Unnamed Thread (ID: ${threadID})`;
      try { threadName = (await api.getThreadInfo(threadID)).name || threadName; } catch {}
      if (global.db) {
        try {
          await global.db.db("threads").updateOne({ threadID }, { $set: { threadID, name: threadName } }, { upsert: true });
          log.info(`[ThreadList] Saved thread ${threadID}: ${threadName}`);
        } catch (e) { log.error(`[ThreadList] Failed to save thread ${threadID}: ${e.message}`); }
      }

      const known = ts && (ts.active.has(threadID) || ts.approved.has(threadID) || ts.pending.has(threadID));
      if (!known) {
        if (ts) ts.pending.set(threadID, { addedAt: new Date() });
        const prefix = typeof global.getPrefix === "function" ? global.getPrefix(threadID) : "/";
        const intro = styled(
          `Hello, I'm ${global.config.botName}! 👋`,
          `Hey everyone! Thanks so much for inviting me — I'm thrilled to be here! 🎉\n\nType ${prefix}help anytime to see everything I can do.\n\nLet's have a great time together! 🚀`,
          "🌟",
          `${global.config.botName}`
        );
        await api.sendMessage(intro, threadID).catch((e) => log.error(`Intro failed in ${threadID}: ${e.message}`));
      }
    } else if (event.logMessageType === "log:unsubscribe") {
      if (String(data.leftParticipantFbId) !== botId) return;
      log.info(`Bot was removed from thread ${threadID}`);
      if (global.db) {
        await global.db.db("threads").deleteOne({ threadID }).catch((e) => log.error(`Failed to delete thread ${threadID}: ${e.message}`));
      }
      if (ts) { ts.active.delete(threadID); ts.approved.delete(threadID); ts.pending.delete(threadID); }
    } else if (event.logMessageType === "log:migrate") {
      const { oldThreadID, newThreadID } = data;
      log.info(`Thread ${oldThreadID} migrated to ${newThreadID}`);
      if (global.db) {
        await global.db.db("threads").updateOne({ threadID: oldThreadID }, { $set: { threadID: newThreadID } })
          .catch((e) => log.error(`Failed to migrate thread: ${e.message}`));
      }
      if (ts) {
        for (const m of [ts.active, ts.approved, ts.pending]) {
          if (m.has(oldThreadID)) { m.set(newThreadID, m.get(oldThreadID)); m.delete(oldThreadID); }
        }
      }
      if (global.threadConfigs && global.threadConfigs.has(oldThreadID)) {
        global.threadConfigs.set(newThreadID, global.threadConfigs.get(oldThreadID));
        global.threadConfigs.delete(oldThreadID);
      }
    }
  }
  function handleApprove(event) {
    const ts = global.threadState;
    if (!ts || !event.body) return;
    const prefix = typeof global.getPrefix === "function" ? global.getPrefix(event.threadID) : "/";
    if (!event.body.startsWith(prefix)) return;
    const words = event.body.trim().split(/ +/);
    if (words[0].slice(prefix.length).toLowerCase() !== "approve") return;
    const isAdmin = getRole(event.senderID) >= 1;
    const target = (words[1] || "").trim();
    if (!isAdmin || !/^-?\d+$/.test(target) || target.toLowerCase() === "pending") return;
    if (ts.pending.has(target)) {
      ts.pending.delete(target);
      ts.approved.set(target, { approvedAt: new Date() });
      api.sendMessage(`Thread ${target} has been approved.`, event.threadID).catch(() => {});
    } else if (!ts.approved.has(target)) {
      ts.approved.set(target, { approvedAt: new Date() });
      api.sendMessage(`Thread ${target} has been approved.`, event.threadID).catch(() => {});
    }
  }

   /**
   * @returns {Promise<void>}
   */
  async function handleEvent(event) {
    try {
      if (global.db && event.threadID) {
        const bt = await global.db.db("bannedThreads").findOne({ threadID: String(event.threadID) });
        if (bt) return;
      }
      for (const c of global.eventCommands || []) {
        try { if (c.handleEvent) await c.handleEvent({ api, event, db: global.db }); }
        catch (e) { log.error(`Error in event command '${(c.config && c.config.name) || c.name}': ${e.message}`); }
      }
      if (event.type === "event") { await handleThreadEvent(event); return; }
      if (event.type === "message_reply" && (await routeReply(event))) return;
      if (event.type === "message" || event.type === "message_reply") {
        handleApprove(event);
        await handleMessage(event);
        if (cfg().useAuroraCommands !== false && aurora && aurora.handleAuroraCommand) {
          Promise.resolve(aurora.handleAuroraCommand(api, event)).catch((e) => log.error(`Aurora: ${e.message}`));
        }
      } else if (event.type === "message_reaction") {
        await handleReaction(event);
      }
    } catch (e) {
      log.error(`Error handling event: ${e.stack || e.message}`);
    }
  }

  return { handleEvent, sendMessage: (d) => sendMessage(api, d), getRole };
}

module.exports = { createCommandAdapter, sendMessage, getRole, isTelegramOpen };
