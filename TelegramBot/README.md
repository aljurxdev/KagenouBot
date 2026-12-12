# Telegrambot Files

Runs existing `commands/` on Telegram through two layers. No Telegram-specific commands.

| File | Job |
|---|---|
| `index.js` | `start()` / `stop()`, wires everything |
| `telegramClient.js` | Bot API client (long polling, multipart uploads, 429 retry), no npm dependency |
| `adapters/eventAdapter.js` | Telegram update -> fca-style `event` (`message`, `message_reply`, `message_reaction`, `event`) |
| `adapters/commandAdapter.js` | Same pipeline as index.js: replies, bans, NSFW, maintenance, roles, cooldowns, `execute()` / `run()` / `handleEvent()` |
| `wrappers/apiWrapper.js` | fca-nx `api` methods mapped to Telegram |
| `utils.js` | logging, ID encoding, text splitting, attachment sniffing |


## 2. Config

`.env`:
```
TELEGRAM_BOT_TOKEN=123456:ABC...
```

`config.json` (Telegram IDs, not Facebook UIDs):
```json
"TelegramMode": true,
"telegram": {
  "admins": ["123456789"],
  "moderators": [],
  "developers": ["123456789"],
  "vips": [],
  "replyUnknownInGroups": false,
  "useAuroraCommands": true
}
```

## How to Get Your Telegram IDs?
- Step 1: Go to Telegram and login your account
- Step 2: Use this Bot to get your Telegram ID: @Getmyid_bot
- Step 3: Then /start, Example Response of Bot: Your ID: 5555399762
Current chat ID: 5555399762, once you get your Telegram ID put it to main root Config.json


## 3. BotFather (needed for groups)
- `/setjoingroups` -> Enable, so the bot can be added to groups.
- `/setprivacy` -> Disable, so the bot sees non-prefix commands, `handleEvent`s and replies in groups. If the bot was already in a group, remove and re-add it after changing this.
- Add it: open the bot's profile -> "Add to Group". Make it a group admin for reaction events, `removeUserFromGroup`, `setTitle` and `changeAdminStatus`.
- When the bot is added it is saved to the `threads` collection, sends the intro and is marked pending (same as the Facebook flow). When removed, the thread is deleted. If a group upgrades to a supergroup, its thread data moves to the new ID.
- On start the bot fills Telegram's "/" menu with your commands (role 0, non-NSFW). Turn off with `"setCommandMenu": false` in the `telegram` config.

## TelegramRole
Add `TelegramRole: true` to a command's `config` and everyone can use it on Telegram, whatever its `role` is:

```js
config: { name: "uptime", role: 1, TelegramRole: true }
```

Only the role check is skipped. Bans, maintenance mode, NSFW, disabled commands and cooldowns still apply. Facebook and Discord ignore the flag, so the command keeps its normal `role` there. Checks written inside a command's own code still run.

## Albums
Two or more photos or videos in one `sendMessage` go out as a single album (up to 10 per album):

```js
await api.sendMessage({ body: "Caption", attachment: [url1, url2, stream3] }, threadID, null, messageID);
await api.sendMediaGroup([{ type: "photo", media: url1, caption: "Caption" }, { type: "photo", media: url2 }], threadID);
```

Photos and videos can share an album, audio and documents each need their own, and GIFs are always sent alone. The caption goes on the first item.

## What maps to what
- `threadID` = chat id, `senderID` = user id, `messageID` = `"<chatId>:<message_id>"` (Telegram ids are per chat, bot reply handlers need global uniqueness).
- `api.sendMessage` (string, `{body, attachment, url}`, stream/Buffer/path/URL, callback or promise, reply id), `unsendMessage`, `editMessage(text, messageID, threadID)`, `setMessageReaction` (FB emojis mapped to Telegram's allowed set), `getUserInfo`, `getThreadInfo`, `getThreadList`, `removeUserFromGroup` (kick), `setTitle`, `changeAdminStatus`, `changeGroupImage`, `sendTypingIndicator`, `getCurrentUserID`, `listenMqtt`.
- No-ops: `changeNickname`, `markAsRead*`, `setOptions`. Unsupported methods (e.g. `addUserToGroup`) return a clear error instead of crashing.

## Contribution And Credits
- **Aljur Pogoy** - Main Developer Creating api wrappers and adapters
- **Jacob Arcken** - Fixing errors and Bot Account Maintenance
