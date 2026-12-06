/**
 * @Note Do Not Modfiy This File.
 */

const { createClient } = require("./telegramClient");
const { createApiWrapper } = require("./wrappers/apiWrapper");
const { createCommandAdapter } = require("./adapters/commandAdapter");
const { adaptUpdate } = require("./adapters/eventAdapter");
const { log } = require("./utils");

/**
 * @type {{api: Object, client: Object, adapter: Object, stop: Function}|null}
 */
let running = null;

async function publishCommandMenu(client) {
  const prefix = ((global.config && global.config.Prefix) || ["/"])[0];
  if (prefix !== "/" || !global.commands) return;
  const seen = new Set();
  const list = [];
  for (const [name, cmd] of global.commands) {
    if (seen.has(cmd) || !/^[a-z0-9_]{1,32}$/.test(name)) continue;
    seen.add(cmd);
    const cfg = cmd.config || {};
    if (((cfg.role ?? cmd.role ?? 0) > 0 && cfg.TelegramRole !== true) || cfg.nsfw) continue;
    const desc = [cfg.description, cmd.description].find((d) => typeof d === "string" && d.trim());
    list.push({ command: name, description: (desc || "No description").trim().slice(0, 256) });
  }
  list.sort((a, b) => a.command.localeCompare(b.command));
  try {
    await client.call("setMyCommands", { commands: list.slice(0, 100) });
  } catch (e) {
    log.warn(`Could not set the command menu: ${e.message}`);
  }
}
function readConfig() {
  const c = (global.config && global.config.telegram) || {};
  return {
    token: process.env.TELEGRAM_BOT_TOKEN || c.token || null,
    pollTimeout: c.pollTimeout || 30,
    setCommandMenu: c.setCommandMenu !== false,
    debug: c.debug === true,
  };
}
async function start() {
  if (running) return running;
  const cfg = readConfig();
  if (!cfg.token) {
    log.error("No bot token. Put TELEGRAM_BOT_TOKEN in .env (or config.json -> telegram.token).");
    return null;
  }

  if ((!global.commands || global.commands.size === 0) && typeof global.reloadCommands === "function") {
    global.reloadCommands();
  }

  const client = createClient(cfg.token);
  client.me = await client.call("getMe");
  if (client.me.can_read_all_group_messages === false) {
    log.warn("Privacy mode is ON: in groups the bot only receives /commands. In BotFather use /setprivacy -> Disable, then remove and re-add the bot in each group, or make the bot a group admin.");
  }
  if (cfg.setCommandMenu) await publishCommandMenu(client);
  const api = createApiWrapper(client);
  const adapter = createCommandAdapter({ api });
  const ctx = {
    api,
    botUsername: client.me.username,
    fileUrl: (id) => client.getFileUrl(id).catch(() => null),
  };

  const onUpdate = async (update) => {
    if (cfg.debug) {
      const part = update.message || update.my_chat_member || update.message_reaction || {};
      const text = update.message ? update.message.text || update.message.caption || "" : "";
      log.info(`update ${update.update_id} chat=${part.chat ? `${part.chat.type}:${part.chat.id}` : "?"} text=${JSON.stringify(text.slice(0, 60))}`);
    }
    const events = await adaptUpdate(update, ctx);
    for (const ev of events) {
      api._emit(ev);
      await adapter.handleEvent(ev);
    }
  };

  client
    .startPolling(onUpdate, { timeout: cfg.pollTimeout, allowedUpdates: ["message", "message_reaction", "my_chat_member"] })
    .catch((e) => log.error(`Polling stopped: ${e.message}`));

  global.telegramApi = api;
  running = { api, client, adapter, stop };
  log.success(`Logged in as @${client.me.username} | commands loaded: ${global.commands ? global.commands.size : 0}`);
  return running;
}
function stop() {
  if (running) running.client.stop();
  running = null;
}

module.exports = { start, stop };
