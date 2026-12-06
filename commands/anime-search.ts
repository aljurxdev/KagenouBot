import AuroraBetaStyler from '@aurora/styler';
import axios from 'axios';

interface AnimeResult {
  title: string;
  link: string;
  img: string;
  episode: string;
  subDub: string;
}

const API_URL = 'https://betadash-api-swordslush-production.up.railway.app/123anime';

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

async function streamImage(url: string, index: number): Promise<any | null> {
  try {
    const res = await axios.get(url, {
      responseType: 'stream',
      timeout: 20000,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    res.data.path = `anime_${index}.jpg`;
    return res.data;
  } catch {
    return null;
  }
}

module.exports = {
  config: {
    name: 'anime-search',
    author: 'Aljur Pogoy',
    description: 'Search anime and get posters, titles, links and latest episodes.',
    version: '12.28.120',
    usage: '<prefix>anime-search <title>',
  },
  async run({ api, event, args }: { api: any; event: any; args: string[] }) {
    const { threadID, messageID } = event;
    const query = args.join(' ').trim();

    if (!query) {
      return api.sendMessage(
        format('Anime Search', '🔎', 'Please enter an anime title.\nExample: /anime-search jujutsu kaisen'),
        threadID,
        messageID
      );
    }

    try {
      const { data } = await axios.get(API_URL, { params: { search: query }, timeout: 30000 });
      const results: AnimeResult[] = data && data.status && Array.isArray(data.results) ? data.results : [];

      if (!results.length) {
        return api.sendMessage(format('Anime Search', '❌', `No results found for "${query}".`), threadID, messageID);
      }

      const streams = (await Promise.all(results.map((r, i) => streamImage(r.img, i + 1)))).filter(Boolean);

      const list = results
        .map((r, i) => `${i + 1}. ${r.title}\n🔗 Link: ${r.link}\n📺 Episode: ${r.episode}`)
        .join('\n\n');

      const message: any = { body: format('Anime Search', '🔎', `Results for "${query}" (${results.length})\n\n${list}`) };
      if (streams.length) message.attachment = streams;

      await api.sendMessage(message, threadID, messageID);
    } catch (error) {
      console.error('Error Command:', error);
      api.sendMessage(format('Anime Search', '❌', 'An error occurred while searching. Please try again later.'), threadID, messageID);
    }
  },
};
