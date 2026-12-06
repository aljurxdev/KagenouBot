import AuroraBetaStyler from '@aurora/styler';
import axios from 'axios';

const API_URL = 'https://api.popcat.xyz/v2/achievement';
const MAX_LENGTH = 100;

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
    name: 'achievement',
    author: 'Aljur Pogoy',
    description: 'Create a Minecraft style achievement image with your text.',
    version: '12.28.120',
    usage: '<prefix>achievement <text>',
  },
  async run({ api, event, args }: { api: any; event: any; args: string[] }) {
    const { threadID, messageID } = event;
    const text = args.join(' ').trim();

    if (!text) {
      return api.sendMessage(
        format('Achievement', '🏆', 'Please enter your achievement text.\nExample: /achievement Yayy i got something!'),
        threadID,
        messageID
      );
    }

    if (text.length > MAX_LENGTH) {
      return api.sendMessage(format('Achievement', '⚠️', `Your text is too long. Maximum is ${MAX_LENGTH} characters.`), threadID, messageID);
    }

    try {
      const res = await axios.get(API_URL, {
        params: { text },
        responseType: 'stream',
        timeout: 30000,
      });
      res.data.path = 'achievement.png';

      await api.sendMessage(
        { body: format('Achievement', '🏆', 'Achievement unlocked!'), attachment: res.data },
        threadID,
        messageID
      );
    } catch (error) {
      console.error('Error Command:', error);
      api.sendMessage(format('Achievement', '❌', 'An error occurred while creating the achievement. Please try again later.'), threadID, messageID);
    }
  },
};
