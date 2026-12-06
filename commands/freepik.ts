import AuroraBetaStyler from '@aurora/styler';
import axios from 'axios';

const API_URL = 'https://betadash-api-swordslush-production.up.railway.app/freepik';
const IMAGE_COUNT = 5;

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

function shuffle<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function streamImage(url: string, index: number): Promise<any | null> {
  try {
    const res = await axios.get(url, {
      responseType: 'stream',
      timeout: 20000,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const ext = (url.split('?')[0].match(/\.(jpe?g|png|gif|webp)$/i) || [])[1] || 'jpg';
    res.data.path = `freepik_${index}.${ext}`;
    return res.data;
  } catch {
    return null;
  }
}

async function collectImages(urls: string[], want: number): Promise<any[]> {
  const streams: any[] = [];
  let cursor = 0;
  while (streams.length < want && cursor < urls.length) {
    const batch = urls.slice(cursor, cursor + (want - streams.length));
    const got = await Promise.all(batch.map((u, k) => streamImage(u, cursor + k + 1)));
    cursor += batch.length;
    streams.push(...got.filter(Boolean));
  }
  return streams;
}

module.exports = {
  config: {
    name: 'freepik',
    author: 'Aljur Pogoy',
    description: 'Search Freepik and receive 5 random images.',
    version: '12.28.120',
    usage: '<prefix>freepik <search>',
  },
  async run({ api, event, args }: { api: any; event: any; args: string[] }) {
    const { threadID, messageID } = event;
    const query = args.join(' ').trim();

    if (!query) {
      return api.sendMessage(
        format('Freepik', '🖼️', 'Please enter something to search.\nExample: /freepik Fox'),
        threadID,
        messageID
      );
    }

    try {
      const { data } = await axios.get(API_URL, { params: { search: query }, timeout: 30000 });
      const images: string[] = Array.isArray(data && data.images) ? data.images.filter((u: any) => typeof u === 'string') : [];

      if (!images.length) {
        return api.sendMessage(format('Freepik', '❌', `No images found for "${query}".`), threadID, messageID);
      }

      const streams = await collectImages(shuffle(images), IMAGE_COUNT);

      if (!streams.length) {
        return api.sendMessage(format('Freepik', '❌', 'Could not download any images. Please try again.'), threadID, messageID);
      }

      await api.sendMessage(
        {
          body: format('Freepik', '🖼️', `Results for "${query}"\n📸 Sent ${streams.length} random image(s)`),
          attachment: streams,
        },
        threadID,
        messageID
      );
    } catch (error) {
      console.error('Error Command:', error);
      api.sendMessage(format('Freepik', '❌', 'An error occurred while fetching images. Please try again later.'), threadID, messageID);
    }
  },
};
