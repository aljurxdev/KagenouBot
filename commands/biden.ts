import AuroraBetaStyler from '@aurora/styler';
import axios from 'axios';

const API_URL = 'https://api.popcat.xyz/v2/biden';
const MAX_LENGTH = 150;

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
    name: 'biden',
    author: 'Aljur Pogoy',
    description: 'Create a Biden tweet meme image with your text.',
    version: '12.28.120',
    usage: '<prefix>biden <text>',
  },
  async run({ api, event, args }: { api: any; event: any; args: string[] }) {
    const { threadID, messageID } = event;
    const text = args.join(' ').trim();

    if (!text) {
      return api.sendMessage(
        format('Biden', '🖼️', 'Please enter your text.\nExample: /biden Hey love Aljurxx HAHA'),
        threadID,
        messageID
      );
    }

    if (text.length > MAX_LENGTH) {
      return api.sendMessage(format('Biden', '⚠️', `Your text is too long. Maximum is ${MAX_LENGTH} characters.`), threadID, messageID);
    }

    try {
      const res = await axios.get(API_URL, {
        params: { text },
        responseType: 'stream',
        timeout: 30000,
        validateStatus: () => true,
      });

      if (res.status !== 200) {
        return api.sendMessage(format('Biden', '❌', 'The API did not return an image. Please try again.'), threadID, messageID);
      }

      res.data.path = 'biden.png';
      await api.sendMessage({ attachment: res.data }, threadID, messageID);
    } catch (error) {
      console.error('Error Command:', error);
      api.sendMessage(format('Biden', '❌', 'An error occurred while creating the image. Please try again later.'), threadID, messageID);
    }
  },
};
