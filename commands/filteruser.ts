
import AuroraBetaStyler from '@aurora/styler';

function sleep(time: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, time));
}

const FOOTER = 'Developed by: **Aljur Pogoy**';
const API_TIMEOUT = 15000;
const REMOVE_DELAY = 700;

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
async function getThreadInfo(
  api: any,
  threadID: string
): Promise<ThreadInfo> {
  const isInfo = (value: any): value is ThreadInfo =>
    !!value &&
    typeof value === 'object' &&
    (Array.isArray(value.userInfo) || Array.isArray(value.adminIDs));

  const withTimeout = <T,>(promise: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('getThreadInfo request timed out.')),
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

  // Same call as the original GoatBot command: promise style, NO callback.
  // Passing a callback makes some fca forks resolve the promise with undefined.
  let result: any;
  try {
    result = api.getThreadInfo(threadID);
  } catch (error) {
    throw error;
  }

  if (result && typeof result.then === 'function') {
    const info = await withTimeout<any>(result);
    if (isInfo(info)) return info;
    throw new Error('getThreadInfo returned null or invalid group information.');
  }

  if (isInfo(result)) return result;

  // Callback-only API fallback.
  return withTimeout<ThreadInfo>(
    new Promise<ThreadInfo>((resolve, reject) => {
      api.getThreadInfo(threadID, (err: any, info: any) => {
        if (err) return reject(err);
        if (isInfo(info)) return resolve(info);
        reject(
          new Error('getThreadInfo returned null or invalid group information.')
        );
      });
    })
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
  threadID: string
): Promise<ThreadInfo> {
  const info = await getThreadInfo(api, threadID);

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
    let threadInfo: ThreadInfo;

    try {
      threadInfo = await fetchGroupInfo(api, threadID);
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

    const argument = String(args[0] ?? '').trim().toLowerCase();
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
              const currentInfo = await fetchGroupInfo(api, threadID);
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

              // Per-member message counts live in the bot DB (threadsData),
              // exactly like the original GoatBot command. getThreadInfo has none.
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
    // hard coded para mas madali 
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
