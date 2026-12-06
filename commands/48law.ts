import AuroraBetaStyler from '@aurora/styler';
import axios from 'axios';

interface Law {
  number: number;
  title: string;
  description: string;
}

const API_URL = 'https://betadash-api-swordslush-production.up.railway.app/api/48laws';
let cache: Law[] | null = null;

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

async function getLaws(): Promise<Law[]> {
  if (cache) return cache;
  const { data } = await axios.get(API_URL, { timeout: 30000 });
  cache = Array.isArray(data && data.laws) ? data.laws : [];
  return cache as Law[];
}

module.exports = {
  config: {
    name: '48law',
    author: 'Aljur Pogoy',
    description: 'Read any of the 48 Laws of Power by its number.',
    version: '12.28.120',
    usage: '<prefix>48law <1-48>',
  },
  async run({ api, event, args }: { api: any; event: any; args: string[] }) {
    const { threadID, messageID } = event;
    const number = parseInt(args[0], 10);

    if (isNaN(number) || number < 1 || number > 48) {
      return api.sendMessage(
        format('48 Laws of Power', '📜', 'Please enter a law number from 1 to 48.\nExample: /48law 12'),
        threadID,
        messageID
      );
    }

    try {
      const laws = await getLaws();
      const law = laws.find(l => l.number === number);

      if (!law) {
        return api.sendMessage(format('48 Laws of Power', '❌', `Law ${number} was not found.`), threadID, messageID);
      }

      await api.sendMessage(
        format('48 Laws of Power', '📜', `🔢 Number: ${law.number}\n📌 Title: ${law.title}\n\n📖 Description:\n${law.description}`),
        threadID,
        messageID
      );
    } catch (error) {
      console.error('Error Command:', error);
      api.sendMessage(format('48 Laws of Power', '❌', 'An error occurred while fetching the law. Please try again later.'), threadID, messageID);
    }
  },
};
