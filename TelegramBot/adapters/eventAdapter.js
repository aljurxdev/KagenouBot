/**
* @Note Do Not Modify This File.
*/

const { makeMessageID } = require("../utils");

const fullName = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ") || u.username || String(u.id);
function parseMention(text, botUsername) {
  const m = /^\/\w+@(\w+)/.exec(text);
  if (!m) return { text, foreign: false };
  if (m[1].toLowerCase() !== String(botUsername || "").toLowerCase()) return { text, foreign: true };
  return { text: text.replace(/^(\/\w+)@\w+/, "$1"), foreign: false };
}
async function extractAttachments(msg, ctx) {
  const items = [];
  if (msg.photo && msg.photo.length) items.push(["photo", msg.photo[msg.photo.length - 1], "photo.jpg"]);
  if (msg.video) items.push(["video", msg.video, msg.video.file_name]);
  if (msg.video_note) items.push(["video", msg.video_note, "video_note.mp4"]);
  if (msg.animation) items.push(["animated_image", msg.animation, msg.animation.file_name]);
  if (msg.audio) items.push(["audio", msg.audio, msg.audio.file_name]);
  if (msg.voice) items.push(["audio", msg.voice, "voice.ogg"]);
  if (msg.document) items.push(["file", msg.document, msg.document.file_name]);
  if (msg.sticker) items.push(["sticker", msg.sticker, "sticker.webp"]);

  return Promise.all(items.map(async ([type, f, name]) => ({
    type,
    ID: f.file_id,
    url: await ctx.fileUrl(f.file_id),
    name: name || "",
    filename: name || "",
    mimeType: f.mime_type || "",
    fileSize: f.file_size || 0,
    width: f.width,
    height: f.height,
    duration: f.duration,
  })));
}
function extractMentions(msg, ctx) {
  const out = {};
  const text = msg.text || msg.caption || "";
  for (const e of msg.entities || msg.caption_entities || []) {
    if (e.type === "text_mention" && e.user) out[String(e.user.id)] = text.substr(e.offset, e.length);
    if (e.type === "mention") {
      const name = text.substr(e.offset, e.length);
      const id = ctx.api._userByUsername(name);
      if (id) out[id] = name;
    }
  }
  return out;
}
async function messageToEvents(msg, ctx, nested = false) {
  const chatId = String(msg.chat.id);
  const from = msg.from || {};
  ctx.api._remember(msg.chat, msg.from);

  const base = {
    threadID: chatId,
    messageID: makeMessageID(chatId, msg.message_id),
    senderID: String(from.id ?? msg.sender_chat?.id ?? ""),
    isGroup: msg.chat.type !== "private",
    timestamp: String((msg.date || 0) * 1000),
    platform: "telegram",
    senderName: from.id ? fullName(from) : "",
    threadName: msg.chat.title || "",
    telegram: msg,
  };

  if (msg.migrate_to_chat_id) {
    return [{ ...base, type: "event", logMessageType: "log:migrate", author: base.senderID,
      logMessageData: { oldThreadID: chatId, newThreadID: String(msg.migrate_to_chat_id) } }];
  }

  if (msg.new_chat_members) {
    msg.new_chat_members.forEach((u) => ctx.api._remember(msg.chat, u));
    return [{ ...base, type: "event", logMessageType: "log:subscribe", author: base.senderID,
      logMessageData: { addedParticipants: msg.new_chat_members.map((u) => ({ userFbId: String(u.id), fullName: fullName(u) })) } }];
  }
  if (msg.left_chat_member) {
    return [{ ...base, type: "event", logMessageType: "log:unsubscribe", author: base.senderID,
      logMessageData: { leftParticipantFbId: String(msg.left_chat_member.id) } }];
  }
  if (msg.new_chat_title) {
    return [{ ...base, type: "event", logMessageType: "log:thread-name", author: base.senderID,
      logMessageData: { name: msg.new_chat_title } }];
  }

  const raw = msg.text ?? msg.caption ?? "";
  const { text, foreign } = parseMention(raw, ctx.botUsername);
  if (foreign) return [];

  const event = {
    ...base,
    type: msg.reply_to_message && !nested ? "message_reply" : "message",
    body: text,
    attachments: await extractAttachments(msg, ctx),
    mentions: extractMentions(msg, ctx),
  };
  if (msg.reply_to_message && !nested) {
    const [replied] = await messageToEvents(msg.reply_to_message, ctx, true);
    if (replied) event.messageReply = replied;
    else event.type = "message";
  }
  return [event];
}
function reactionToEvent(r, ctx) {
  ctx.api._remember(r.chat, r.user);
  const emoji = (r.new_reaction || []).find((x) => x.type === "emoji");
  const uid = String(r.user?.id ?? r.actor_chat?.id ?? "");
  return {
    type: "message_reaction",
    threadID: String(r.chat.id),
    messageID: makeMessageID(r.chat.id, r.message_id),
    senderID: uid,
    userID: uid,
    reaction: emoji ? emoji.emoji : "",
    platform: "telegram",
    telegram: r,
  };
}

/**
 * @type {string[]}
 */
const IN_CHAT = ["member", "administrator", "creator", "restricted"];
function myChatMemberToEvent(m, ctx) {
  if (!["group", "supergroup"].includes(m.chat.type)) return null;
  ctx.api._remember(m.chat, null);
  const was = IN_CHAT.includes(m.old_chat_member.status);
  const now = IN_CHAT.includes(m.new_chat_member.status);
  if (was === now) return null;
  const bot = m.new_chat_member.user;
  const threadID = String(m.chat.id);
  const base = {
    type: "event",
    threadID,
    messageID: makeMessageID(threadID, 0),
    senderID: String(m.from?.id ?? ""),
    author: String(m.from?.id ?? ""),
    isGroup: true,
    timestamp: String((m.date || 0) * 1000),
    platform: "telegram",
    threadName: m.chat.title || "",
    telegram: m,
  };
  return now
    ? { ...base, logMessageType: "log:subscribe",
        logMessageData: { addedParticipants: [{ userFbId: String(bot.id), fullName: fullName(bot) }] } }
    : { ...base, logMessageType: "log:unsubscribe",
        logMessageData: { leftParticipantFbId: String(bot.id) } };
}
async function adaptUpdate(update, ctx) {
  if (update.my_chat_member) {
    const ev = myChatMemberToEvent(update.my_chat_member, ctx);
    return ev ? [ev] : [];
  }
  if (update.message) return messageToEvents(update.message, ctx);
  if (update.message_reaction) return [reactionToEvent(update.message_reaction, ctx)];
  return [];
}

module.exports = { adaptUpdate };
