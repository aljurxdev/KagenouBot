/**
 * TelegramBot/telegramClient.js
 * Dependency-free Telegram Bot API client (uses Node 18+ global fetch/FormData/Blob).
 * - call(method, params): JSON, or multipart automatically when a param is { buffer, filename }
 * - startPolling / stop: long polling via getUpdates
 */
const { log } = require("./utils");

const API = "https://api.telegram.org";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isBinary = (v) => v && typeof v === "object" && Buffer.isBuffer(v.buffer);

class TelegramClient {
  constructor(token) {
    this.token = token;
    this.base = `${API}/bot${token}`;
    this.fileBase = `${API}/file/bot${token}`;
    this.offset = 0;
    this.running = false;
    this.abort = null;
    this.me = null;
  }

  redact(text) {
    return String(text).split(this.token).join("<token>");
  }

  async call(method, params = {}, { signal, _retried } = {}) {
    let res;
    try {
      if (Object.values(params).some(isBinary)) {
        const form = new FormData();
        for (const [k, v] of Object.entries(params)) {
          if (v == null) continue;
          if (isBinary(v)) form.append(k, new Blob([v.buffer]), v.filename || "file");
          else form.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
        }
        res = await fetch(`${this.base}/${method}`, { method: "POST", body: form, signal });
      } else {
        res = await fetch(`${this.base}/${method}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(params),
          signal,
        });
      }
    } catch (e) {
      if (e.name === "AbortError") throw e;
      throw new Error(this.redact(`Telegram ${method} network error: ${e.message}`));
    }
    const json = await res.json().catch(() => null);
    if (json && json.ok) return json.result;

    const err = new Error(this.redact(`Telegram ${method} failed: ${json?.description || res.status}`));
    err.code = json?.error_code || res.status;
    err.parameters = json?.parameters;
    const wait = json?.parameters?.retry_after;
    if (err.code === 429 && wait && !_retried) {
      await sleep((wait + 1) * 1000);
      return this.call(method, params, { signal, _retried: true });
    }
    throw err;
  }

  async getFileUrl(fileId) {
    const f = await this.call("getFile", { file_id: fileId });
    return f.file_path ? `${this.fileBase}/${f.file_path}` : null;
  }

  async startPolling(onUpdate, { timeout = 30, allowedUpdates } = {}) {
    if (this.running) return;
    this.running = true;
    await this.call("deleteWebhook", { drop_pending_updates: false }).catch(() => {});
    let backoff = 1000;
    while (this.running) {
      this.abort = new AbortController();
      try {
        const updates = await this.call(
          "getUpdates",
          { offset: this.offset, timeout, allowed_updates: allowedUpdates },
          { signal: this.abort.signal }
        );
        backoff = 1000;
        for (const u of updates) {
          this.offset = u.update_id + 1;
          Promise.resolve()
            .then(() => onUpdate(u))
            .catch((e) => log.error(`Update handler failed: ${e.message}`));
        }
      } catch (e) {
        if (!this.running) break;
        if (e.name === "AbortError") continue;
        if (e.code === 409) log.error("Another process is polling this bot token (409 Conflict). Only one instance can run.");
        else log.error(e.message);
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 30000);
      }
    }
  }

  stop() {
    this.running = false;
    if (this.abort) this.abort.abort();
  }
}

const createClient = (token) => new TelegramClient(token);
module.exports = { TelegramClient, createClient };
