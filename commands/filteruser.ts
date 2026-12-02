
import AuroraBetaStyler from '@aurora/styler';

function sleep(time: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, time));
}

const FOOTER = 'Developed by: **Aljur Pogoy**';
const API_TIMEOUT = 15000;
const REMOVE_DELAY = 700;
const RETRY_COUNT = 3;
const RETRY_DELAY = 1000;

type FilteruserReaction = {
  messageID: string;
  threadID: string;
  authorID: string;
  callback: (data: {
    api: any;
    event: any;
    threadID: string;
    messageID: string;
    senderID: string;
  }) => Promise<void>;
};

type ThreadInfo = {
  adminIDs?: Array<string | { id: string }>;
  userInfo?: Array<{
    id: string;
    name?: string;
    type?: string;
    messageCount?: number;
  }>;
};
function getReactionStore(): Map<string, FilteruserReaction> {
  const root = globalThis as typeof globalThis & {
    reactionData?: Map<string, FilteruserReaction>;
  };

  if (!(root.reactionData instanceof Map)) {
    root.reactionData = new Map<string, FilteruserReaction>();
  }

  return root.reactionData;
}
function normalizeMessageID(messageID: string): string {
  return String(messageID).trim().replace(/\s+/g, '');
}
function extractThreadInfo(value: any, threadID: string): ThreadInfo | null {
  const looksLikeInfo = (v: any): boolean =>
    !!v &&
    typeof v === 'object' &&
    (Array.isArray(v.userInfo) ||
      Array.isArray(v.adminIDs) ||
      Array.isArray(v.participantIDs));

  if (looksLikeInfo(value)) return value as ThreadInfo;

  for (const key of ['threadInfo', 'data', 'info', 'result', threadID]) {
    if (value && looksLikeInfo(value[key])) return value[key] as ThreadInfo;
  }

  return null;
}

function describeValue(value: any): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value !== 'object') return `${typeof value}: ${String(value)}`;
  return `object keys: [${Object.keys(value).slice(0, 15).join(', ')}]`;
}

function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out.`)),
      API_TIMEOUT
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function getThreadInfoOnce(
  api: any,
  threadID: string,
  diagnostics: string[]
): Promise<ThreadInfo | null> {
  const ids: any[] = [threadID];
  if (String(threadID) !== threadID) ids.push(String(threadID));

  for (const id of ids) {
    try {
      const result = api.getThreadInfo(id);
      const value =
        result && typeof result.then === 'function'
          ? await withTimeout<any>(result, 'getThreadInfo (promise)')
          : result;
      const info = extractThreadInfo(value, threadID);
      if (info) return info;
      diagnostics.push(`promise style -> ${describeValue(value)}`);
    } catch (error: any) {
      diagnostics.push(`promise style threw: ${error?.message || error}`);
    }
  }

  try {
    const value = await withTimeout<any>(
      new Promise<any>((resolve, reject) => {
        const maybePromise = api.getThreadInfo(
          threadID,
          (err: any, data: any) => {
            if (err && !extractThreadInfo(err, threadID)) return reject(err);
            resolve(err && !data ? err : data);
          }
        );
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(
            (data: any) => {
              if (extractThreadInfo(data, threadID)) resolve(data);
            },
            reject
          );
        }
      }),
      'getThreadInfo (callback)'
    );
    const info = extractThreadInfo(value, threadID);
    if (info) return info;
    diagnostics.push(`callback style -> ${describeValue(value)}`);
  } catch (error: any) {
    diagnostics.push(`callback style threw: ${error?.message || error}`);
  }

  return null;
}

async function getThreadInfo(
  api: any,
  threadID: string
): Promise<ThreadInfo> {
  const diagnostics: string[] = [`threadID: ${String(threadID)} (${typeof threadID})`];

  for (let attempt = 1; attempt <= RETRY_COUNT; attempt++) {
    const info = await getThreadInfoOnce(api, threadID, diagnostics);
    if (info) return info;
    if (attempt < RETRY_COUNT) await sleep(RETRY_DELAY);
  }

  console.error(
    `[filteruser] getThreadInfo failed for thread ${threadID}:\n  ` +
      diagnostics.join('\n  ')
  );

  throw new Error(
    `getThreadInfo returned null or invalid group information.\n${diagnostics.slice(0, 4).join('\n')}`
  );
}

function getAdminIDs(threadInfo: ThreadInfo): string[] {
  return (threadInfo.adminIDs || [])
    .map((admin: any) =>
      String(
        typeof admin === 'object' && admin !== null
          ? admin.id
          : admin
      )
    )
    .filter((id) => id && id !== 'undefined');
}

function styleMessage(
  headerText: string,
  headerSymbol: string,
  bodyText: string
): string {
  return AuroraBetaStyler.styleOutput({
    headerText,
    headerSymbol,
    headerStyle: 'bold',
    bodyText,
    bodyStyle: 'sansSerif',
    footerText: FOOTER,
  });
}
async function fetchGroupInfo(
  api: any,
  threadID: string,
  threadsData?: any,
  requireAccountTypes = false
): Promise<ThreadInfo> {
  let info: ThreadInfo | null = null;
  let failure: any = null;

  try {
    info = await getThreadInfo(api, threadID);
  } catch (error) {
    failure = error;
  }

  if (!info && !requireAccountTypes && threadsData && typeof threadsData.get === 'function') {
    try {
      const data = await threadsData.get(threadID);
      if (data && Array.isArray(data.members) && Array.isArray(data.adminIDs)) {
        info = {
          adminIDs: data.adminIDs,
          userInfo: data.members
            .filter((member: any) => member.inGroup === true)
            .map((member: any) => ({
              id: String(member.userID),
              name: member.name,
              type: 'User',
              messageCount: Number(member.count) || 0,
            })),
        };
      }
    } catch (error) {
      console.error('[filteruser] threadsData fallback failed:', error);
    }
  }

  if (!info) throw failure || new Error('Group information is unavailable.');

  if (!Array.isArray(info.userInfo)) {
    throw new Error('Group member information is unavailable.');
  }

  return info;
}
async function removeMembers(
  api: any,
  threadID: string,
  members: Array<{ userID: string; name: string }>,
  minimum?: number
): Promise<string> {
  const errors: string[] = [];
  let successCount = 0;

  for (const member of members) {
    try {
      await api.removeUserFromGroup(member.userID, threadID);
      successCount++;
    } catch (error) {
      errors.push(member.name || `User ${member.userID}`);
      console.error(
        `[filteruser] Failed to remove ${member.userID}:`,
        error
      );
    }

    await sleep(REMOVE_DELAY);
  }

  let msg = '';

  if (successCount > 0) {
    msg += minimum !== undefined
      ? `✅ Successfully removed ${successCount} members with less than ${minimum} messages.\n`
      : `✅ Successfully removed ${successCount} unavailable accounts.\n`;
  }

  if (errors.length > 0) {
    msg += `\n❌ Could not remove ${errors.length} members:\n`;
    msg += errors.join('\n');
  }

  if (!msg) {
    msg = minimum !== undefined
      ? `✅ There are no members with less than ${minimum} messages.`
      : '✅ There are no unavailable accounts.';
  }

  return msg.trim();
}

const filteruserCommand: ShadowBot.Command = {
  config: {
    name: 'filteruser',
    description: 'Filter group members by number of messages or locked account',
    usage: '/filteruser [<number of messages> | die]',
    aliases: [],
    category: 'box chat',
    role: 1,
    author: 'NTKhang | Aljur Pogoy',
    nonPrefix: false,
  },

  run: async ({ api, event, args, threadsData }: any) => {
    const { threadID, messageID, senderID } = event;
    if (!threadID || !messageID || !senderID) {
      return api.sendMessage(
        styleMessage(
          'Filteruser Error',
          '❌',
          'Missing threadID, messageID, or senderID in event.'
        ),
        threadID,
        messageID
      );
    }

    const botID = String(api.getCurrentUserID());
    const argument = String(args[0] ?? '').trim().toLowerCase();
    let threadInfo: ThreadInfo;

    try {
      threadInfo = await fetchGroupInfo(api, threadID, threadsData, argument === 'die');
    } catch (error: any) {
      return api.sendMessage(
        styleMessage(
          'Filteruser Error',
          '❌',
          `Failed to retrieve group information:\n${error.message || error}`
        ),
        threadID,
        messageID
      );
    }

    const adminIDs = getAdminIDs(threadInfo);
    if (!adminIDs.includes(botID)) {
      return api.sendMessage(
        styleMessage(
          'Filteruser Error',
          '⚠️',
          'Please add the bot as a group admin to use this command.'
        ),
        threadID,
        messageID
      );
    }

    if (/^\d+$/.test(argument)) {
      const minimum = Number(argument);

      if (!Number.isSafeInteger(minimum) || minimum < 0) {
        return api.sendMessage(
          styleMessage(
            'Filteruser Error',
            '❌',
            'Please provide a valid non-negative integer.'
          ),
          threadID,
          messageID
        );
      }

      const promptMessage = styleMessage(
        'Filteruser Confirm',
        '⚠️',
        `Are you sure you want to remove group members with less than ${minimum} messages?\n\nReact with 👍 or ✅ to confirm.\nReact with 👎 or ❌ to cancel.`
      );

      try {
        const messageInfo = await new Promise<any>(
          (resolve, reject) => {
            api.sendMessage(
              promptMessage,
              threadID,
              (err: any, info: any) => {
                if (err) return reject(err);
                if (!info?.messageID) {
                  return reject(
                    new Error('Could not retrieve confirmation message ID.')
                  );
                }
                resolve(info);
              },
              messageID
            );
          }
        );

        const normalizedMessageID = normalizeMessageID(
          messageInfo.messageID
        );

        getReactionStore().set(normalizedMessageID, {
          messageID: normalizedMessageID,
          threadID,
          authorID: String(senderID),

          callback: async ({
            api,
            event,
            threadID,
            messageID,
            senderID,
          }) => {
            try {
              const currentInfo = await fetchGroupInfo(api, threadID, threadsData);
              const currentAdminIDs = getAdminIDs(currentInfo);
              const currentBotID = String(api.getCurrentUserID());
              if (!currentAdminIDs.includes(currentBotID)) {
                await api.sendMessage(
                  styleMessage(
                    'Filteruser Error',
                    '⚠️',
                    'The bot is no longer a group admin. Operation cancelled.'
                  ),
                  threadID,
                  messageID
                );
                return;
              }

              if (!threadsData || typeof threadsData.get !== 'function') {
                await api.sendMessage(
                  styleMessage(
                    'Filteruser Error',
                    '⚠️',
                    'threadsData is not available, so message counts cannot be read. Operation cancelled.'
                  ),
                  threadID,
                  messageID
                );
                return;
              }

              const threadData = await threadsData.get(threadID);
              const dbMembers: any[] = Array.isArray(threadData?.members)
                ? threadData.members
                : [];

              if (dbMembers.length === 0) {
                await api.sendMessage(
                  styleMessage(
                    'Filteruser Error',
                    '⚠️',
                    'No stored member data found for this group. Operation cancelled.'
                  ),
                  threadID,
                  messageID
                );
                return;
              }

              const membersCountLess = dbMembers
                .filter((member: any) => {
                  const userID = String(member.userID);

                  return (
                    Number(member.count) < minimum &&
                    member.inGroup === true &&
                    userID !== currentBotID &&
                    !currentAdminIDs.includes(userID)
                  );
                })
                .map((member: any) => ({
                  userID: String(member.userID),
                  name: member.name || `User ${member.userID}`,
                }));

              if (membersCountLess.length === 0) {
                await api.sendMessage(
                  styleMessage(
                    'Filteruser Result',
                    '✅',
                    `There are no members with less than ${minimum} messages.`
                  ),
                  threadID,
                  messageID
                );
                return;
              }

              const result = await removeMembers(
                api,
                threadID,
                membersCountLess,
                minimum
              );

              await api.sendMessage(
                styleMessage(
                  'Filteruser Result',
                  '✅',
                  result
                ),
                threadID,
                messageID
              );
            } catch (error: any) {
              console.error('[filteruser] Confirmation error:', error);

              await api.sendMessage(
                styleMessage(
                  'Filteruser Error',
                  '❌',
                  `Operation failed:\n${error.message || error}`
                ),
                threadID,
                messageID
              );
            }
          },
        });

      } catch (error: any) {
        console.error('[filteruser] Confirmation setup error:', error);

        return api.sendMessage(
          styleMessage(
            'Filteruser Error',
            '❌',
            `Could not create confirmation message:\n${error.message || error}`
          ),
          threadID,
          messageID
        );
      }

      return;
    }
    if (argument === 'die') {
      try {
        const membersBlocked = (threadInfo.userInfo || [])
          .filter((user) => {
            const userID = String(user.id);

            return (
              user.type !== 'User' &&
              userID !== botID &&
              !adminIDs.includes(userID)
            );
          })
          .map((user) => ({
            userID: String(user.id),
            name: user.name || `User ${user.id}`,
          }));

        if (membersBlocked.length === 0) {
          return api.sendMessage(
            styleMessage(
              'Filteruser Result',
              '✅',
              'There are no unavailable accounts.'
            ),
            threadID,
            messageID
          );
        }

        const result = await removeMembers(
          api,
          threadID,
          membersBlocked
        );

        return api.sendMessage(
          styleMessage(
            'Filteruser Result',
            '✅',
            result
          ),
          threadID,
          messageID
        );
      } catch (error: any) {
        console.error('[filteruser] Die filter error:', error);

        return api.sendMessage(
          styleMessage(
            'Filteruser Error',
            '❌',
            `Failed to filter unavailable accounts:\n${error.message || error}`
          ),
          threadID,
          messageID
        );
      }
    }
    return api.sendMessage(
      styleMessage(
        'Filteruser Error',
        '❌',
        `Invalid usage.\n\nUsage: ${filteruserCommand.config.usage}`
      ),
      threadID,
      messageID
    );
  },
  onReaction: async ({ api, event, reaction }) => {
    const { threadID, messageID, senderID } = event;

    if (!threadID || !messageID || !senderID) return;

    const normalizedMessageID = normalizeMessageID(messageID);
    const reactionStore = getReactionStore();
    const reactionData = reactionStore.get(normalizedMessageID);

    if (!reactionData) return;
    if (
      String(reactionData.authorID) !== String(senderID) ||
      String(reactionData.threadID) !== String(threadID)
    ) {
      return;
    }
    const acceptedReactions = ['👍', '✅'];
    const cancelledReactions = ['👎', '❌'];
    if (
      !acceptedReactions.includes(reaction) &&
      !cancelledReactions.includes(reaction)
    ) {
      return;
    }
    reactionStore.delete(normalizedMessageID);

    if (cancelledReactions.includes(reaction)) {
      return api.sendMessage(
        styleMessage(
          'Filteruser Cancelled',
          '❌',
          'The operation has been cancelled.'
        ),
        threadID
      );
    }

    console.log(
      '[filteruser] Confirmation received:',
      normalizedMessageID,
      'by',
      senderID
    );

    await reactionData.callback({
      api,
      event,
      threadID,
      messageID,
      senderID,
    });
  },
};

export default filteruserCommand;
