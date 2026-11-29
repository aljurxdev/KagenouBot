const axios = require("axios");
const AuroraBetaStyler = require("../core/plugins/aurora-beta-styler.js");

const API = String.fromCharCode(104,116,116,112,115,58,47,47,116,111,111,108,115,46,98,101,116,97,98,111,116,122,46,101,117,46,111,114,103,47,116,111,111,108,115,47,111,112,101,110,97,105,63,113,61);

module.exports = {
  config: {
    name: "a",
    aliases: ["gpt", "ask"],
    author: "Aljur Pogoy",
    description: "Ask the AI anything",
    category: "ai",
    usage: "gpt <question>  (or reply to a message)",
    role: 0,
    cooldown: 3,
    nonPrefix: true,
  },

  run: async function ({ api, event, args, prefix }) {
    const { threadID, messageID, messageReply } = event;

    let question = args.join(" ").trim();
    if (!question && messageReply && messageReply.body) question = messageReply.body.trim();
    if (!question) question = "hello";

    try { api.sendTypingIndicator(threadID); } catch (_) {}

    try {
      const { data } = await axios.get(API + encodeURIComponent(question), { timeout: 30000 });
      const answer = data && (data.result || data.response || data.message);
      if (!answer) throw new Error("The AI returned an empty response.");

      const msg = AuroraBetaStyler.styleOutput({
        headerText: "AI Assistant",
        headerSymbol: "🤖",
        headerStyle: "bold",
        bodyText: String(answer).trim(),
        bodyStyle: "sansSerif",
        footerText: `${global.config.botName} • ${prefix || ""}ai <question>`,
      });
      return api.sendMessage(msg, threadID, null, messageID);
    } catch (error) {
      const msg = AuroraBetaStyler.styleOutput({
        headerText: "Error",
        headerSymbol: "⚠️",
        headerStyle: "bold",
        bodyText: `err: ${error.message}`,
        bodyStyle: "sansSerif",
        footerText: "",
      });
      return api.sendMessage(msg, threadID, null, messageID);
    }
  },
};
