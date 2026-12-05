/**
 * TelegramBot/index.js  -  entry point
 *
 *   require("./TelegramBot").start()
 *
 * Wiring:  Telegram client --(updates)--> eventAdapter --(fca-style events)--> commandAdapter
 *                                                                                   |
 *   your existing commands/  <----------- api (apiWrapper: fca methods on Telegram) -+
 */
const { createClient } = require("./telegramClient");
const { createApiWrapper } = require("./wrappers/apiWrapper");
const { createCommandAdapter } = require("./adapters/commandAdapter");
const { adaptUpdate } = require("./adapters/eventAdapter");
const { log } = require("./utils");

let running = null;

function readConfig() {
  const c = (global.config && global.config.telegram) || {};
  return {
    token: process.env.TELEGRAM_BOT_TOKEN || c.token || null,
    pollTimeout: c.pollTimeout || 30,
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
  const api = createApiWrapper(client);
  const adapter = createCommandAdapter({ api });
  const ctx = {
    api,
    botUsername: client.me.username,
    fileUrl: (id) => client.getFileUrl(id).catch(() => null),
  };

  const onUpdate = async (update) => {
    const events = await adaptUpdate(update, ctx);
    for (const ev of events) {
      api._emit(ev);
      await adapter.handleEvent(ev);
    }
  };

  client
    .startPolling(onUpdate, { timeout: cfg.pollTimeout, allowedUpdates: ["message", "message_reaction"] })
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
