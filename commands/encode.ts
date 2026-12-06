import AuroraBetaStyler from '@aurora/styler';
import axios from 'axios';

const API_URL = 'https://api.popcat.xyz/v2/encode';
const MAX_LENGTH = 500;

function format(header: string, symbol: string, body: string): string {
  return AuroraBetaStyler.styleOutput({
    headerText: header,
    headerSymbol: symbol,
    headerStyle: 'bold',
    bodyText: body,
    bodyStyle: 'sansSerif',
    footerText: 'Developed by: Aljur Pogoy',
  });
}

module.exports = {
  config: {
    name: 'encode',
    author: 'Aljur Pogoy',
    description: 'Text to Binary',
    version: '12.28.120',
    usage: '<prefix>encode <text>',
  },
  async run({ api, event, args }: { api: any; event: any; args: string[] }) {
    const { threadID, messageID } = event;
    const text = args.join(' ').trim();

    if (!text) {
      return api.sendMessage(
        format('Encode', '💻', 'Please enter the text to convert.\nExample: /encode Hello guys!'),
        threadID,
        messageID
      );
    }

    if (text.length > MAX_LENGTH) {
      return api.sendMessage(format('Encode', '⚠️', `Your text is too long. Maximum is ${MAX_LENGTH} characters.`), threadID, messageID);
    }

    try {
      const { data } = await axios.get(API_URL, { params: { text }, timeout: 30000 });
      const binary = data && !data.error && data.message ? data.message.text : null;

      if (!binary) {
        return api.sendMessage(format('Encode', '❌', 'The API did not return a result. Please try again.'), threadID, messageID);
      }

      await api.sendMessage(
        format('Encode', '💻', `📝 Text: ${text}\n\n🔢 Binary:\n${binary}`),
        threadID,
        messageID
      );
    } catch (error) {
      console.error('Error Command:', error);
      api.sendMessage(format('Encode', '❌', 'An error occurred while encoding. Please try again later.'), threadID, messageID);
    }
  },
};
