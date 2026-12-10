import axios from "axios";
import fs from "fs";
import path from "path";
import AuroraBetaStyler from "@aurora/styler";

const style = (headerText: string, headerSymbol: string, bodyText: string) =>
  AuroraBetaStyler.styleOutput({
    headerText,
    headerSymbol,
    headerStyle: "bold",
    bodyText,
    bodyStyle: "bold",
    footerText: "Developed by: **Aljur pogoy**",
  });

const formatDate = (value: any) => {
  const date = new Date(value);
  if (!value || isNaN(date.getTime())) return String(value || "Unknown");
  return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
};

const downloadFile = async (url: string, filePath: string) => {
  const res = await axios.get(url, { responseType: "arraybuffer", timeout: 60000 });
  fs.writeFileSync(filePath, Buffer.from(res.data));
};

const appleSearchCommand: ShadowBot.Command = {
  config: {
    name: "apple-search",
    author: "Aljur pogoy",
    description: "Search a song and get its details, thumbnail, and audio preview.",
    usage: "/apple-search <song title>",
    aliases: ["applesearch"],
    category: "Music 🎵",
    cooldown: 5,
    role: 0,
  },

  run: async ({ api, event, args }) => {
    const { threadID, messageID } = event;

    const send = (header: string, symbol: string, body: string) =>
      api.sendMessage(style(header, symbol, body), threadID, messageID);

    const query = args.join(" ").trim();

    if (!query) {
      return send("Apple Search", "⚠️", "Usage: /apple-search <song title>\nExample: /apple-search Nuts");
    }

    const stamp = `${threadID}_${Date.now()}`;
    const thumbPath = path.join(process.cwd(), `apple_${stamp}_thumb.jpg`);
    const audioPath = path.join(process.cwd(), `apple_${stamp}_preview.m4a`);

    try {
      const response = await axios.get("https://betadash-api-swordslush-production.up.railway.app/shazam", {
        params: { title: query, limit: 1 },
        timeout: 30000,
      });

      const song = response.data?.results?.[0];

      if (!song) {
        return send("Apple Search", "❌", `No results found for "${query}".`);
      }

      const attachments: fs.ReadStream[] = [];

      if (typeof song.thumbnail === "string" && song.thumbnail) {
        try {
          await downloadFile(song.thumbnail, thumbPath);
          attachments.push(fs.createReadStream(thumbPath));
        } catch (err: any) {
          console.error(`[apple-search] Thumbnail failed: ${err.message}`);
        }
      }

      if (typeof song.previewUrl === "string" && song.previewUrl) {
        try {
          await downloadFile(song.previewUrl, audioPath);
          attachments.push(fs.createReadStream(audioPath));
        } catch (err: any) {
          console.error(`[apple-search] Preview failed: ${err.message}`);
        }
      }

      const bodyText =
        `Title: ${song.title || "Unknown"}\n` +
        `Album: ${song.albumName || "Unknown"}\n` +
        `Artist: ${song.artistName || "Unknown"}\n` +
        `Release Date: ${formatDate(song.releaseDate)}`;

      await api.sendMessage(
        {
          body: style("Apple Search", "🎵", bodyText),
          attachment: attachments,
        },
        threadID,
        messageID
      );
    } catch (error: any) {
      console.error("[apple-search] Error:", error);
      return send("Apple Search", "❌", `An error occurred: ${error.message || "Unknown error"}`);
    } finally {
      for (const file of [thumbPath, audioPath]) {
        try {
          if (fs.existsSync(file)) fs.unlinkSync(file);
        } catch {}
      }
    }
  },
};

export default appleSearchCommand;
