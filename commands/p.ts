import AuroraBetaStyler from "@aurora/styler";

const formatUptime = (seconds: number): string => {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return [d ? `${d}d` : "", h ? `${h}h` : "", m ? `${m}m` : "", `${s}s`].filter(Boolean).join(" ");
};

const pingCommand: ShadowBot.Command = {
  config: {
    name: "ping",
    description: "Checks the bot's response time and status",
    usage: "/ping",
    aliases: [],
    category: "Utility",
    cooldown: 5
  },
  run: async ({ api, event }) => {
    const { threadID, messageID } = event;
    const isE2EE = Boolean((event as any).isE2EE);
    const e2ee = (api as any).e2ee;
    const canE2EE = isE2EE && e2ee && typeof e2ee.sendMessage === "function";

    // TEST E2EE
    const send = (text: string): Promise<any> =>
      new Promise(resolve => {
        try {
          if (canE2EE) {
            Promise.resolve(e2ee.sendMessage(threadID, text))
              .then(resolve)
              .catch(() => resolve(null));
            return;
          }
          api.sendMessage(
            text,
            threadID,
            (err: any, info: any) => {
              resolve(err ? null : info);
            },
            messageID
          );
        } catch (error) {
          resolve(null);
        }
      });

    const edit = async (sentID: string | undefined, text: string): Promise<boolean> => {
      if (!sentID) return false;
      try {
        if (canE2EE && typeof e2ee.editMessage === "function") {
          await e2ee.editMessage(threadID, sentID, text);
          return true;
        }
        if (!isE2EE && typeof (api as any).editMessage === "function") {
          await (api as any).editMessage(text, sentID);
          return true;
        }
      } catch (error) {
        // fall through to false
      }
      return false;
    };

    const styled = (body: string) =>
      AuroraBetaStyler.styleOutput({
        headerText: "Pong!",
        headerSymbol: "🏓",
        headerStyle: "bold",
        bodyText: body,
        bodyStyle: "sansSerif",
        footerText: "Developed by: **Aljur Pogoy**"
      });

    const start = Date.now();
    const info = await send("🏓 Pinging...");
    const latency = Date.now() - start;

    const memoryMB = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
    const body = [
      `⚡ Response: ${latency}ms`,
      `🕒 Uptime: ${formatUptime(process.uptime())}`,
      `💾 Memory: ${memoryMB} MB`,
      `🔐 Mode: ${canE2EE ? "E2EE" : isE2EE ? "E2EE (normal send fallback)" : "Normal"}`
    ].join("\n");

    const result = styled(body);
    const edited = await edit(info?.messageID, result);
    if (!edited) await send(result);
  }
};

export default pingCommand;
