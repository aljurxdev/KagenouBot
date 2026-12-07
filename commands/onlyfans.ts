import AuroraBetaStyler from '@aurora/styler';
import axios from 'axios';

interface Creator {
  username: string;
  url: string;
  profile_pic: string;
}

const API_URL = 'https://betadash-api-swordslush-production.up.railway.app/leakgallery/onlyfans';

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

async function streamImage(url: string): Promise<any | null> {
  try {
    const res = await axios.get(url, {
      responseType: 'stream',
      timeout: 20000,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const ext = (url.split('?')[0].match(/\.(jpe?g|png|gif|webp)$/i) || [])[1] || 'jpg';
    res.data.path = `profile.${ext}`;
    return res.data;
  } catch {
    return null;
  }
}

module.exports = {
  config: {
    name: 'onlyfans',
    author: 'Aljur Pogoy',
    description: 'Get a random creator with their profile picture, username and link.',
    version: '12.28.120',
    role: 3,
    TelegramRole: true,
    usage: '<prefix>onlyfans',
  },
  async run({ api, event }: { api: any; event: any }) {
    const { threadID, messageID } = event;

    try {
      const { data } = await axios.get(API_URL, { timeout: 30000 });
      const creators: Creator[] = (Array.isArray(data) ? data : []).filter(
        (c: any) => c && c.username && c.url
      );

      if (!creators.length) {
        return api.sendMessage(format('Onlyfans', '❌', 'No creators found. Please try again later.'), threadID, messageID);
      }

      const pick = creators[Math.floor(Math.random() * creators.length)];
      const picture = pick.profile_pic ? await streamImage(pick.profile_pic) : null;

      const message: any = {
        body: format('Onlyfans', '📸', `👤 Username: ${pick.username}\n🔗 URL: ${pick.url}`),
      };
      if (picture) message.attachment = picture;

      await api.sendMessage(message, threadID, messageID);
    } catch (error) {
      console.error('Error Command:', error);
      api.sendMessage(format('Onlyfans', '❌', 'An error occurred while fetching a creator. Please try again later.'), threadID, messageID);
    }
  },
};
