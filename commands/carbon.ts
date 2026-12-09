import AuroraBetaStyler from '@aurora/styler';
import axios from 'axios';

const API_URL = 'https://betadash-api-swordslush-production.up.railway.app/carbon';
const DEFAULT_THEME = 'vscode-dark';
const MAX_CODE_LENGTH = 10000;
const THEMES = [
  '3024-night', 'a11y-dark', 'blackboard', 'base16-dark', 'base16-light', 'cobalt', 'dracula',
  'duotone-dark', 'duotone-earth', 'duotone-forest', 'duotone-light', 'duotone-sea', 'duotone-space',
  'framer', 'hopscotch', 'lucario', 'material', 'monokai', 'night-owl', 'nord', 'oceanic-next',
  'one-dark', 'one-light', 'panda-syntax', 'paraiso-dark', 'seti', 'shades-of-purple', 'synthwave-84',
  'timbukto', 'twilight', 'verminal', 'vscode-dark', 'yeti', 'zenburn',
];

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

function parseInput(input: string): { code: string; theme: string } {
  const match = input.match(/^([\s\S]+?)\s+\|\s+([A-Za-z0-9-]+)\s*$/);
  if (match) return { code: match[1].trim(), theme: match[2].toLowerCase() };
  return { code: input.trim(), theme: DEFAULT_THEME };
}

function readStream(stream: any): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: any[] = [];
    stream.on('data', (chunk: any) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    stream.on('error', reject);
  });
}

module.exports = {
  config: {
    name: 'carbon',
    author: 'Aljur Pogoy',
    description: 'Turn your code into a clean image using Carbon themes.',
    version: '12.28.120',
    usage: '<prefix>carbon <code> | <theme>',
  },
  async run({ api, event, args }: { api: any; event: any; args: string[] }) {
    const { threadID, messageID } = event;
    const input = args.join(' ').trim();

    if (!input) {
      return api.sendMessage(
        format('Carbon', '💻', `Please enter your code.\nExample: /carbon Print('hello') | ${DEFAULT_THEME}\n\nThe theme is optional. Default theme: ${DEFAULT_THEME}`),
        threadID,
        messageID
      );
    }

    const { code, theme } = parseInput(input);

    if (!code) {
      return api.sendMessage(format('Carbon', '⚠️', 'Please enter some code before the theme.'), threadID, messageID);
    }

    if (code.length > MAX_CODE_LENGTH) {
      return api.sendMessage(format('Carbon', '⚠️', `Your code is too long. Maximum is ${MAX_CODE_LENGTH} characters.`), threadID, messageID);
    }

    if (!THEMES.includes(theme)) {
      return api.sendMessage(
        format('Carbon', '❌', `Unsupported theme "${theme}".\n\nAvailable themes:\n${THEMES.join(', ')}`),
        threadID,
        messageID
      );
    }

    try {
      const res = await axios.get(API_URL, {
        params: { code, theme },
        responseType: 'stream',
        timeout: 60000,
        validateStatus: () => true,
      });

      const type = String((res.headers && res.headers['content-type']) || '');

      if (res.status !== 200 || !type.startsWith('image/')) {
        let reason = 'The API did not return an image. Please try again.';
        try {
          const json = JSON.parse(await readStream(res.data));
          if (json && json.message) reason = json.message;
          if (json && json.available && Array.isArray(json.available.themes)) reason += `\n\nAvailable themes:\n${json.available.themes.join(', ')}`;
        } catch {}
        return api.sendMessage(format('Carbon', '❌', reason), threadID, messageID);
      }

      res.data.path = 'carbon.png';
      await api.sendMessage({ attachment: res.data }, threadID, messageID);
    } catch (error) {
      console.error('Error Command:', error);
      api.sendMessage(format('Carbon', '❌', 'An error occurred while creating the image. Please try again later.'), threadID, messageID);
    }
  },
};
