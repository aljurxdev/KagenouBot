/**
* @Note Do Not Modify This File.
*/
const path = require("path");
const {
  MAX_TEXT, MAX_CAPTION, log, makeMessageID, parseMessageID, toChatId, splitText, readAttachment, sniffKind,
} = require("../utils");

const MEDIA = {
  photo: ["sendPhoto", "photo"],
  video: ["sendVideo", "video"],
  audio: ["sendAudio", "audio"],
  animation: ["sendAnimation", "animation"],
  document: ["sendDocument", "document"],
};

/**
 * @New Patched 
 * Media kinds that Telegram allows in the same album. Animations cannot be in an album.
 * @type {Record<string, string>}
 */
const ALBUM_GROUP = {
  photo: "visual",
  video: "visual",
  audio: "audio",
  document: "document",
};
const REACTION_MAP = {
  "✅": "👍", "✔": "👌", "❌": "👎", "😂": "🤣", "😆": "😁", "😮": "😱",
  "⏳": "🤔", "😠": "😡", "💖": "❤", "👍🏻": "👍",
};
const fmt = (r) => ({
  messageID: makeMessageID(r.chat.id, r.message_id),
  threadID: String(r.chat.id),
  timestamp: Date.now(),
});
const userToInfo = (u) => ({
  id: String(u.id),
  name: [u.first_name, u.last_name].filter(Boolean).join(" ") || u.username || String(u.id),
  firstName: u.first_name || "",
  lastName: u.last_name || "",
  vanity: u.username || "",
  profileUrl: u.username ? `https://t.me/${u.username}` : "",
  gender: 0,
  type: "user",
  isFriend: false,
  isBirthday: false,
  thumbSrc: null,
});
function createApiWrapper(client) {
  const users = new Map();
  const chats = new Map();
  const members = new Map();
  const usernames = new Map();
  const listeners = new Set();
  const warned = new Set();
  const warnOnce = (name, text) => {
    if (warned.has(name)) return;
    warned.add(name);
    log.warn(text);
  };
  const dual = (fn) => (...args) => {
    if (typeof args[args.length - 1] === "function") {
      const cb = args.pop();
      return fn(...args).then((r) => { cb(null, r); return r; }, (e) => { cb(e); });
    }
    return fn(...args);
  };
  async function sendMedia(chatId, kind, file, caption, extra) {
    const attempt = (k) => {
      const [method, field] = MEDIA[k];
      return client.call(method, { chat_id: chatId, [field]: file, ...(caption ? { caption } : {}), ...extra });
    };
    try {
      return fmt(await attempt(kind));
    } catch (e) {
      if (kind === "document" || e.code !== 400) throw e;
      return fmt(await attempt("document"));
    }
  }
  async function sendAlbum(chatId, items, caption, extra) {
    const params = {
      chat_id: chatId,
      media: items.map((it, i) => ({
        type: it.kind,
        media: `attach://file${i}`,
        ...(i === 0 && caption ? { caption } : {}),
      })),
      ...extra,
    };
    items.forEach((it, i) => { params[`file${i}`] = it.file; });
    const sent = await client.call("sendMediaGroup", params);
    return fmt(sent[0]);
  }
  async function sendBatch(chatId, items, caption, extra) {
    if (items.length === 1) return [await sendMedia(chatId, items[0].kind, items[0].file, caption, extra)];
    try {
      return [await sendAlbum(chatId, items, caption, extra)];
    } catch (e) {
      if (e.code !== 400) throw e;
      const out = [];
      for (let i = 0; i < items.length; i++) {
        out.push(await sendMedia(chatId, items[i].kind, items[i].file, i === 0 ? caption : undefined, i === 0 ? extra : {}));
      }
      return out;
    }
  }
  async function doSend(msg, threadID, replyID) {
    const chatId = toChatId(threadID);
    const m = typeof msg === "string" ? { body: msg } : msg || {};
    let body = m.body != null ? String(m.body) : "";
    if (m.url) body = body ? `${body}\n${m.url}` : String(m.url);
    const atts = m.attachment == null ? [] : Array.isArray(m.attachment) ? m.attachment : [m.attachment];

    let replyTo = null;
    if (replyID != null && replyID !== "") {
      const p = parseMessageID(replyID, chatId);
      if (String(p.chatId) === chatId && Number.isInteger(p.id) && p.id > 0 && p.id <= 2147483647) replyTo = p.id;
    }
    let replyUsed = false;
    const withReply = () => {
      if (replyTo == null || replyUsed) return {};
      replyUsed = true;
      return { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } };
    };

    const infos = [];
    const captionFits = body.length > 0 && body.length <= MAX_CAPTION;
    let bodySent = false;

    const prepared = [];
    for (const att of atts) {
      const { buffer, hint } = await readAttachment(att);
      const { kind, ext } = sniffKind(buffer, hint);
      prepared.push({ kind, file: { buffer, filename: (hint && path.basename(hint)) || `file${ext}` } });
    }

    const batches = [];
    for (const item of prepared) {
      const last = batches[batches.length - 1];
      const group = ALBUM_GROUP[item.kind];
      if (last && group && last.group === group && last.items.length < 10) last.items.push(item);
      else batches.push({ group, items: [item] });
    }

    for (const batch of batches) {
      const caption = !bodySent && captionFits ? body : undefined;
      const sent = await sendBatch(chatId, batch.items, caption, withReply());
      if (caption) bodySent = true;
      infos.push(...sent.map((s, i) => ({ ...s, carrier: !!caption && i === 0 })));
    }
    if (body && !bodySent) {
      for (const chunk of splitText(body)) {
        const r = await client.call("sendMessage", { chat_id: chatId, text: chunk, ...withReply() });
        infos.push({ ...fmt(r), carrier: true });
      }
    }
    if (!infos.length) throw new Error("Cannot send an empty message");
    const { carrier, ...info } = infos.find((i) => i.carrier) || infos[0];
    return info;
  }
  async function sendMessage(msg, threadID, cb, replyID) {
    if (typeof cb === "string" || typeof cb === "number") { replyID = cb; cb = null; }
    if (typeof cb !== "function") cb = null;
    try {
      const info = Array.isArray(threadID)
        ? (await Promise.all(threadID.map((t) => doSend(msg, t, replyID))))[0]
        : await doSend(msg, threadID, replyID);
      if (cb) cb(null, info);
      return info;
    } catch (e) {
      if (cb) { cb(e); return; }
      throw e;
    }
  }

 /**
   * @New Media Group Wrapper
   * @param {Array<any>} media
   * @param {string|number} threadID
   * @param {((err: Error|null, info?: import('../utils').SendInfo) => void)|string|number|null} [cb]
   * @param {string|number} [replyID]
   * @returns {Promise<import('../utils').SendInfo|undefined>}
   */
  const sendMediaGroup = (media, threadID, cb, replyID) => {
    const list = Array.isArray(media) ? media : [media];
    const first = list[0];
    const body = first && typeof first === "object" && !Buffer.isBuffer(first) && first.caption ? first.caption : "";
    const attachment = list.map((m) => (m && typeof m === "object" && !Buffer.isBuffer(m) && m.media !== undefined ? m.media : m));
    return sendMessage({ body, attachment }, threadID, cb, replyID);
  };

  const getUserInfo = dual(async (ids) => {
    const out = {};
    for (const id of Array.isArray(ids) ? ids : [ids]) {
      let u = users.get(String(id));
      if (!u) {
        try {
          const c = await client.call("getChat", { chat_id: String(id) });
          u = { id: c.id, first_name: c.first_name || c.title, last_name: c.last_name, username: c.username };
          users.set(String(id), u);
        } catch {
          u = { id, first_name: String(id) };
        }
      }
      out[String(id)] = userToInfo(u);
    }
    return out;
  });
  const getThreadInfo = dual(async (threadID) => {
    const chatId = toChatId(threadID);
    const chat = await client.call("getChat", { chat_id: chatId });
    chats.set(chatId, chat);
    const isGroup = chat.type !== "private";
    let admins = [];
    let count = 1;
    if (isGroup) {
      admins = await client.call("getChatAdministrators", { chat_id: chatId }).catch(() => []);
      count = await client.call("getChatMemberCount", { chat_id: chatId }).catch(() => admins.length);
      admins.forEach((a) => users.set(String(a.user.id), a.user));
    }
    const name = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username || chatId;
    const ids = new Set([...admins.map((a) => String(a.user.id)), ...(members.get(chatId) || [])]);
    if (!isGroup) ids.add(chatId);
    return {
      threadID: chatId,
      threadName: name,
      name,
      isGroup,
      participantIDs: [...ids],
      userInfo: [...ids].map((id) => (users.has(id) ? userToInfo(users.get(id)) : { id, name: id })),
      adminIDs: admins.map((a) => ({ id: String(a.user.id) })),
      participantCount: count,
      nicknames: {},
      emoji: null,
      approvalMode: false,
      imageSrc: null,
    };
  });
  const getThreadList = dual(async (limit = 20) =>
    [...chats.values()].slice(-limit).reverse().map((c) => ({
      threadID: String(c.id),
      name: c.title || c.first_name || c.username || String(c.id),
      isGroup: c.type !== "private",
    }))
  );
  const unsendMessage = dual(async (messageID, threadID) => {
    const { chatId, id } = parseMessageID(messageID, threadID);
    if (!chatId) throw new Error("unsendMessage: unknown chat for messageID");
    await client.call("deleteMessage", { chat_id: chatId, message_id: id });
  });
  async function setMessageReaction(reaction, messageID, cb) {
    if (typeof cb !== "function") cb = null;
    try {
      const { chatId, id } = parseMessageID(messageID);
      if (!chatId) throw new Error("setMessageReaction: unknown chat for messageID");
      const e = String(reaction || "").replace(/\uFE0F/g, "");
      const emoji = REACTION_MAP[e] || e;
      await client.call("setMessageReaction", {
        chat_id: chatId,
        message_id: id,
        reaction: emoji ? [{ type: "emoji", emoji }] : [],
      }).catch((err) => { if (!/REACTION_INVALID/.test(err.message)) throw err; });
      if (cb) cb(null);
    } catch (err) {
      if (cb) cb(err); else throw err;
    }
  }
  async function editMessage(text, messageID, threadID, cb) {
    if (typeof threadID === "function") { cb = threadID; threadID = null; }
    if (typeof cb !== "function") cb = null;
    try {
      const { chatId, id } = parseMessageID(messageID, threadID);
      if (!chatId) throw new Error("editMessage: unknown chat for messageID");
      let body = typeof text === "object" && text !== null ? String(text.body ?? "") : String(text ?? "");
      if (body.length > MAX_TEXT) body = body.slice(0, MAX_TEXT - 1) + "…";
      const target = { chat_id: chatId, message_id: id };
      try {
        await client.call("editMessageText", { ...target, text: body });
      } catch (e) {
        if (/no text in the message/i.test(e.message)) {
          await client.call("editMessageCaption", { ...target, caption: body.slice(0, MAX_CAPTION) });
        } else if (!/message is not modified/i.test(e.message)) {
          throw e;
        }
      }
      const info = { messageID: makeMessageID(chatId, id), threadID: chatId };
      if (cb) cb(null, info);
      return info;
    } catch (e) {
      if (cb) { cb(e); return; }
      throw e;
    }
  }
  const removeUserFromGroup = dual(async (userID, threadID) => {
    const p = { chat_id: String(threadID), user_id: Number(userID) };
    await client.call("banChatMember", p);
    await client.call("unbanChatMember", { ...p, only_if_banned: true });
  });
  const setTitle = dual(async (title, threadID) => {
    await client.call("setChatTitle", { chat_id: String(threadID), title: String(title) });
  });
  const changeAdminStatus = dual(async (threadID, adminIDs, adminStatus) => {
    const s = !!adminStatus;
    for (const id of Array.isArray(adminIDs) ? adminIDs : [adminIDs]) {
      await client.call("promoteChatMember", {
        chat_id: String(threadID), user_id: Number(id),
        can_manage_chat: s, can_delete_messages: s, can_restrict_members: s,
        can_pin_messages: s, can_invite_users: s,
      });
    }
  });
  const changeGroupImage = dual(async (image, threadID) => {
    const { buffer } = await readAttachment(image);
    await client.call("setChatPhoto", { chat_id: String(threadID), photo: { buffer, filename: "photo.jpg" } });
  });
  const sendTypingIndicator = (threadID, cb) => {
    client.call("sendChatAction", { chat_id: String(threadID), action: "typing" }).catch(() => {});
    if (typeof cb === "function") cb(null);
    return () => {};
  };
  const noop = (name, text) => (...args) => {
    if (text) warnOnce(name, text);
    const cb = args.find((a) => typeof a === "function");
    if (cb) { cb(null, null); return; }
    return Promise.resolve(null);
  };

  /**
   * @type {Object}
   */
  const api = {
    sendMessage,
    sendMediaGroup,
    getUserInfo,
    getThreadInfo,
    getThreadList,
    unsendMessage,
    editMessage,
    setMessageReaction,
    removeUserFromGroup,
    setTitle,
    changeAdminStatus,
    changeGroupImage,
    sendTypingIndicator,
    changeNickname: noop("changeNickname", "api.changeNickname() has no Telegram equivalent - ignored."),
    markAsRead: noop("markAsRead"),
    markAsDelivered: noop("markAsDelivered"),
    markAsReadAll: noop("markAsReadAll"),
    setOptions: () => {},
    getFriendsList: dual(async () => []),
    getAppState: () => [],
    getCurrentUserID: () => String(client.me?.id ?? ""),
    listenMqtt: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    listen: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    stopListening: () => listeners.clear(),
    isTelegram: true,
    _remember(chat, user) {
      if (chat) chats.set(String(chat.id), chat);
      if (user) {
        users.set(String(user.id), user);
        if (user.username) usernames.set(user.username.toLowerCase(), String(user.id));
        if (chat && chat.type !== "private") {
          if (!members.has(String(chat.id))) members.set(String(chat.id), new Set());
          members.get(String(chat.id)).add(String(user.id));
        }
      }
    },
    _userByUsername: (name) => usernames.get(String(name).replace(/^@/, "").toLowerCase()),
    _emit(event) { for (const cb of listeners) { try { cb(null, event); } catch (e) { log.error(e.message); } } },
  };

  return new Proxy(api, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === "symbol" || ["then", "toJSON", "inspect"].includes(prop)) return undefined;
      return (...args) => {
        const text = `api.${prop}() is not supported on Telegram`;
        warnOnce(prop, text);
        const err = new Error(text);
        const cb = args.find((a) => typeof a === "function");
        if (cb) { cb(err); return; }
        return Promise.reject(err);
      };
    },
  });
}

module.exports = { createApiWrapper };
