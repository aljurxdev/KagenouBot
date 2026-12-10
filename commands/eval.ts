
import util from "util";
import path from "path";
/**
 * Generated asynchronous functions.
 *
 * @type {new (...args: string[]) => (...values: any[]) => Promise<any>}
 */
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...values: any[]) => Promise<any>;

const CHUNK_SIZE = 4000;
const MAX_CHUNKS = 5;

const format = (value: any): string => {
  if (typeof value === "string") return value;

  return util.inspect(value, {
    depth: 2,
    maxArrayLength: 50,
    maxStringLength: 2000,
    breakLength: 80,
  });
};

/**
 * @type {ShadowBot.Command}
 */
const evalCommand: ShadowBot.Command = {
  config: {
    name: "eval",
    author: "Aljur pogoy",
    description: "Run JavaScript inside the bot. Developer only.",
    usage: "/eval <code>",
    role: 3,
  },
  run: async (context: ShadowBot.CommandContext) => {
    /** @type {any} */
    const ctx: any = context;

    const { api, event, args, db, usersData } = ctx;
    const { threadID, messageID, senderID } = event;

    /**
     
     * @type {string[]}
     */
    const reply = async (text: string): Promise<void> => {
      const output = text.length ? text : "(no output)";
      const chunks: string[] = [];

      for (let i = 0; i < output.length && chunks.length < MAX_CHUNKS; i += CHUNK_SIZE) {
        chunks.push(output.slice(i, i + CHUNK_SIZE));
      }

      if (output.length > CHUNK_SIZE * MAX_CHUNKS) {
        chunks[chunks.length - 1] += "\n... (output truncated)";
      }

      for (let i = 0; i < chunks.length; i++) {
        await api.sendMessage(chunks[i], threadID, i === 0 ? messageID : undefined);
      }
    };

    const raw = String(event.body || "");
    const code = (raw.replace(/^\s*\S+\s*/, "") || (args || []).join(" ")).trim();
    if (!code) {
      return reply(
        "Usage: eval <code>\n\nExamples:\n/eval api.sendMessage('hello', threadID, messageID)\n/eval (await api.getThreadInfo(threadID)).threadName\n/eval 1 + 1"
      );
    }

    /**
     * output
     * @type {string[]}
     */
    const logs: string[] = [];
    const capture = (...items: any[]): void => {
      logs.push(items.map(format).join(" "));
      console.log(...items);
    };
    const fakeConsole = {
      log: capture,
      info: capture,
      warn: capture,
      error: capture,
      debug: capture,
    };
    const scope: Record<string, any> = {
      api,
      event,
      args,
      threadID,
      messageID,
      senderID,
      db,
      usersData,
      context: ctx,
      console: fakeConsole,
      global,
      process,
      require: typeof require !== "undefined" ? require : undefined,
      styler: require(path.join(process.cwd(), "core", "plugins", "aurora-beta-styler.js")),
      sleep: (ms: number): Promise<void> =>
        new Promise((resolve) => setTimeout(resolve, ms)),
      send: (text: any) => api.sendMessage(String(text), threadID),
    };
    const names = Object.keys(scope);
    const values = Object.values(scope);

    try {
      /**
       * asynchronous function.
       * @type {(...values: any[]) => Promise<any>}
       */
      let fn: (...values: any[]) => Promise<any>;

      try {
        fn = new AsyncFunction(...names, `return (\n${code.replace(/;+\s*$/, "")}\n);`);
      } catch {
        fn = new AsyncFunction(...names, code);
      }
      const started = Date.now();
      const result = await fn(...values);
      const elapsed = Date.now() - started;
      const parts: string[] = [];

      if (logs.length) parts.push(logs.join("\n"));
      if (result !== undefined || logs.length === 0) parts.push(format(result));

      parts.push(`(${elapsed}ms)`);

      return reply(parts.join("\n"));
    } catch (err: any) {
      const message =
        err && err.stack
          ? String(err.stack).split("\n").slice(0, 6).join("\n")
          : String(err);
      const output = logs.length
        ? `${logs.join("\n")}\n${message}`
        : message;

      return reply(output);
    }
  },
};

/**
 * @type {ShadowBot.Command}
 */
export default evalCommand;
