import axios from 'axios';
import fs from 'fs';
import path from 'path';
import AuroraBetaStyler from '@aurora/styler';

const MAX_BYTES = 45 * 1024 * 1024;
const MAX_ATTEMPTS = 3;
const API_URL = 'https://www.zyckee.org/xvideos';

interface XvidItem {
  title?: string;
  videoUrl: string;
}

const style = (body: string): string =>
  AuroraBetaStyler.styleOutput({
    bodyText: body,
    bodyStyle: 'bold',
    footerText: 'Developed by: **Aljur Pogoy**',
  });

const shuffle = <T>(list: T[]): T[] => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

const downloadVideo = async (url: string, filePath: string): Promise<boolean> => {
  const res = await axios.get(url, {
    responseType: 'stream',
    timeout: 60000,
    maxRedirects: 5,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/120 Safari/537.36',
      Referer: 'https://www.xvideos.com/',
    },
  });

  const size = Number(res.headers['content-length']);
  if (size && size > MAX_BYTES) {
    res.data.destroy();
    return false;
  }

  let received = 0;

  await new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(filePath);

    res.data.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > MAX_BYTES) res.data.destroy(new Error('The video is too large.'));
    });

    res.data.on('error', reject);
    out.on('error', reject);
    out.on('finish', () => resolve());
    res.data.pipe(out);
  });

  return true;
};

const xvidCommand: ShadowBot.Command = {
  config: {
    name: 'xvid',
    author: 'Aljur Pogoy',
    description: 'Sends a random video from the API. Developer only, private chat only.',
    usage: 'xvid [page]',
    category: 'Media',
    role: 3,
    TelegramRole: true,
    cooldown: 10,
    nonPrefix: false,
  },

  run: async ({ api, event, args }) => {
    const { threadID, messageID } = event;
    if (!threadID || !messageID) return;

    const send = (body: string) => api.sendMessage(style(body), threadID, messageID);

    const isGroup = (event as any).isGroup === true || Number(threadID) < 0;
    if (isGroup) {
      return send('❌ This command only works in a private chat.');
    }

    const page = Number(args[0] || 1);
    if (!Number.isInteger(page) || page < 1 || page > 20) {
      return send('⚠️ Usage: /xvid [page]\nThe page must be a number from 1 to 20.');
    }

    const filePath = path.join(process.cwd(), `xvid_${threadID}_${Date.now()}.mp4`);

    try {
      const response = await axios.get(API_URL, {
        params: { page },
        timeout: 30000,
      });

      const results: XvidItem[] = Array.isArray(response.data?.result) ? response.data.result : [];
      const candidates = shuffle(
        results.filter(
          (item) => item && typeof item.videoUrl === 'string' && /^https?:\/\//i.test(item.videoUrl)
        )
      ).slice(0, MAX_ATTEMPTS);

      if (candidates.length === 0) {
        return send('❌ No videos found. Please try again.');
      }

      let chosen: XvidItem | null = null;

      for (const item of candidates) {
        try {
          if (await downloadVideo(item.videoUrl, filePath)) {
            chosen = item;
            break;
          }
        } catch (err: any) {
          console.error(`[xvid] Download failed: ${err?.message}`);
        }

        try {
          fs.unlinkSync(filePath);
        } catch {}
      }

      if (!chosen) {
        return send("❌ Couldn't download a video small enough to send. Please try again.");
      }

      const title = String(chosen.title || 'Untitled').slice(0, 120);

      await api.sendMessage(
        {
          body: style(`🎬 ${title}`),
          attachment: fs.createReadStream(filePath),
        },
        threadID,
        messageID
      );
    } catch (error: any) {
      console.error('[xvid] Error:', error);
      return send(`❌ An error occurred: ${error?.message || 'Unknown error'}`);
    } finally {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {}
    }
  },
};

export default xvidCommand;
