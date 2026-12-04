/**
 * TEST only
 */
const path = require("path");
const fs = require("fs-extra");
const { FBClient } = require("fb-messenger-e2ee");

const DB_DIR = path.join(__dirname, "..", "database");
const APPSTATE_FILE = path.join(DB_DIR, "e2ee-appstate.json"); // login cookies - keep private
const SESSION_FILE = path.join(DB_DIR, "e2ee-session.json");
const DEVICE_STORE = path.join(DB_DIR, "e2ee-device-store.json"); // E2EE identity - never delete

const isGroupJid = (id) => String(id).endsWith("@g.us");
const userIdFromJid = (jid) => (String(jid || "").match(/^(\d+)/) || [])[1] || "";

/**
* Wrapper
*/
function makeE2EEApi(client, fcaApi) {
  const sendMessage = async (msg, threadID, cb, replyID) => {
    if (typeof cb === "string") {
      replyID = cb;
      cb = null;
    }
    try {
      const text = typeof msg === "string" ? msg : (msg && msg.body) || "";
      if (msg && typeof msg === "object" && msg.attachment) {
        global.log.warn("[E2EE] Attachments are not wired up yet, sending text only.");
      }
      if (!text.trim()) return null;
      const res = await client.sendMessage({ threadId: String(threadID), text });
      const info = {
        threadID: String(threadID),
        messageID: (res && (res.messageId || res.id)) || null,
      };
      if (typeof cb === "function") cb(null, info);
      return info;
    } catch (err) {
      if (typeof cb === "function") return cb(err);
      global.log.error(`[E2EE] sendMessage failed: ${err.message}`);
      return null;
    }
  };

  return new Proxy(fcaApi, {
    get(target, prop) {
      if (prop === "sendMessage") return sendMessage;
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/**
 * @param {object} fcaApi   the logged-in fca-nx api
 * @param {Array}  appState fallback appState if fcaApi.getAppState() is missing
 * @param {(api: object, event: object) => Promise<void>} onMessage
 */
async function startE2EE(fcaApi, appState, onMessage) {
  if (global.config && global.config.e2ee === false) return;
  try {
    fs.ensureDirSync(DB_DIR);
    const state = typeof fcaApi.getAppState === "function" ? fcaApi.getAppState() : appState;
    fs.writeFileSync(APPSTATE_FILE, JSON.stringify(state));

    const client = new FBClient({
      appStatePath: APPSTATE_FILE,
      sessionStorePath: SESSION_FILE,
      platform: "facebook",
      fcaApi,
    });

    const { userId } = await client.connect();
    await client.connectE2EE(DEVICE_STORE, userId);

    const e2eeApi = makeE2EEApi(client, fcaApi);

    client.onEvent(async (event) => {
      try {
        if (global.config && global.config.e2eeDebug) {
          console.log("[E2EE RAW]", JSON.stringify(event));
        }
        if (event.type === "e2ee_connected") {
          return global.log.success("[E2EE] Encrypted stream is ready.");
        }
        if (event.type === "error") {
          return global.log.error(`[E2EE] ${event.data && event.data.message}`);
        }
        if (event.type !== "e2ee_message") return;

        const d = event.data || {};
        if (!d.text) return; // text-only because just a test

        const senderID = userIdFromJid(d.senderJid);
        if (senderID === String(userId)) return;

        const threadID = String(d.threadId);
        await onMessage(e2eeApi, {
          type: "message",
          threadID,
          senderID,
          messageID: d.messageId || d.id || `e2ee-${Date.now()}`,
          body: d.text,
          attachments: [],
          isGroup: isGroupJid(threadID),
          isE2EE: true,
          raw: d,
        });
      } catch (err) {
        global.log.error(`[E2EE] Handler error: ${err.message}`);
      }
    });

    global.e2eeClient = client;
    global.log.success("[E2EE] Client connected.");
  } catch (err) {
    global.log.error(`[E2EE] Failed to start, bot continues without it: ${err.message}`);
  }
}

module.exports = { startE2EE };
