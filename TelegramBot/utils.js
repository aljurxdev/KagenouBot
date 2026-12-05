/**
 * TelegramBot/utils.js
 * Small shared helpers: logging, ID encoding, text splitting, attachment reading.
 */
const fs = require("fs");
const path = require("path");

const MAX_TEXT = 4096;
const MAX_CAPTION = 1024;

const wrapLog = (level, fallback) => (msg) =>
  global.log && global.log[level] ? global.log[level](`[Telegram] ${msg}`) : console[fallback]("[Telegram]", msg);

const log = {
  info: wrapLog("info", "log"),
  warn: wrapLog("warn", "warn"),
  error: wrapLog("error", "error"),
  success: wrapLog("success", "log"),
};

/**
 * Telegram message_ids are only unique per chat, but KagenouBot keys its reply and
 * reaction handlers by messageID alone. So every messageID on the Telegram side is
 * "<chatId>:<message_id>".
 */
const makeMessageID = (chatId, id) => `${chatId}:${id}`;

function parseMessageID(messageID, fallbackChat) {
  const s = String(messageID);
  const i = s.lastIndexOf(":");
  if (i > 0) return { chatId: s.slice(0, i), id: Number(s.slice(i + 1)) };
  return { chatId: fallbackChat != null ? String(fallbackChat) : null, id: Number(s) };
}

function splitText(text, max = MAX_TEXT) {
  const out = [];
  let rest = String(text);
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(" ", max);
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\s+/, "");
  }
  if (rest.length) out.push(rest);
  return out;
}

/** Turns a Buffer / stream / file path / URL into { buffer, hint } */
async function readAttachment(att) {
  if (Buffer.isBuffer(att)) return { buffer: att, hint: "" };
  if (att && typeof att.pipe === "function") {
    const chunks = [];
    for await (const c of att) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    return { buffer: Buffer.concat(chunks), hint: typeof att.path === "string" ? att.path : "" };
  }
  if (typeof att === "string") {
    if (/^https?:\/\//i.test(att)) {
      const res = await fetch(att);
      if (!res.ok) throw new Error(`Failed to download attachment (${res.status})`);
      let hint = "";
      try { hint = new URL(att).pathname; } catch {}
      return { buffer: Buffer.from(await res.arrayBuffer()), hint };
    }
    return { buffer: await fs.promises.readFile(att), hint: att };
  }
  throw new Error("Unsupported attachment type");
}

const EXT_KIND = {
  ".jpg": "photo", ".jpeg": "photo", ".png": "photo", ".webp": "photo",
  ".gif": "animation",
  ".mp4": "video", ".mov": "video", ".mkv": "video", ".webm": "video",
  ".mp3": "audio", ".m4a": "audio", ".wav": "audio", ".ogg": "audio", ".flac": "audio",
};

/** Decides which Telegram send method fits (by extension first, then magic bytes). */
function sniffKind(buf, hint = "") {
  const ext = path.extname(hint).toLowerCase();
  if (EXT_KIND[ext]) return { kind: EXT_KIND[ext], ext };
  const s = (a, b) => buf.toString("latin1", a, b);
  if (buf[0] === 0xff && buf[1] === 0xd8) return { kind: "photo", ext: ".jpg" };
  if (s(1, 4) === "PNG") return { kind: "photo", ext: ".png" };
  if (s(0, 3) === "GIF") return { kind: "animation", ext: ".gif" };
  if (s(0, 4) === "RIFF" && s(8, 12) === "WEBP") return { kind: "photo", ext: ".webp" };
  if (s(4, 8) === "ftyp") return { kind: "video", ext: ".mp4" };
  if (s(0, 4) === "OggS") return { kind: "audio", ext: ".ogg" };
  if (s(0, 3) === "ID3" || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return { kind: "audio", ext: ".mp3" };
  if (s(0, 4) === "%PDF") return { kind: "document", ext: ".pdf" };
  return { kind: "document", ext: ext || ".bin" };
}

module.exports = {
  MAX_TEXT, MAX_CAPTION, log,
  makeMessageID, parseMessageID, splitText, readAttachment, sniffKind,
};
