const stylerModule = require('@aurora/styler');
const AuroraBetaStyler = stylerModule.default || stylerModule;
function sleep(time) {
  return new Promise((resolve) => setTimeout(resolve, time));
}
const FOOTER = 'Developed by: **Aljur Pogoy**';
const API_TIMEOUT = 15000;
const REMOVE_DELAY = 700;
const CALLBACK_TIMEOUT = 4000;
const RETRY_COUNT = 3;
const RETRY_DELAY = 1000;
function getReactionStore() {
  const root = globalThis;
  if (!(root.reactionData instanceof Map)) {
    root.reactionData = new Map();
  }
  return root.reactionData;
}
function normalizeMessageID(messageID) {
  return String(messageID).trim().replace(/\s+/g, '');
}
function extractThreadInfo(value, threadID) {
  const looksLikeInfo = (v) => !!v &&
    typeof v === 'object' &&
    (Array.isArray(v.userInfo) ||
      Array.isArray(v.adminIDs) ||
      Array.isArray(v.participantIDs));
  if (looksLikeInfo(value))
    return value;
  for (const key of ['threadInfo', 'data', 'info', 'result', threadID]) {
    if (value && looksLikeInfo(value[key]))
      return value[key];
  }
  return null;
}
function describeValue(value) {
  if (value === null)
    return 'null';
  if (value === undefined)
    return 'undefined';
  if (typeof value !== 'object')
    return `${typeof value}: ${String(value)}`;
  return `object keys: [${Object.keys(value).slice(0, 15).join(', ')}]`;
}
function withTimeout(promise, label, ms = API_TIMEOUT) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out.`)), ms);
    promise.then((value) => {
      clearTimeout(timer);
      resolve(value);
    }, (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}
async function getThreadInfoOnce(api, threadID, diagnostics, messageID, tryCallback = true) {
  if (messageID) {
    try {
      const result = api.getThreadInfo(threadID, messageID);
      const value = result && typeof result.then === 'function'
        ? await withTimeout(result, 'getThreadInfo (id, messageID)')
        : result;
      const info = extractThreadInfo(value, threadID);
      if (info)
        return info;
      diagnostics.push(`(threadID, messageID) -> ${describeValue(value)}`);
    }
    catch (error) {
      diagnostics.push(`(threadID, messageID) threw: ${error?.message || error}`);
    }
  }
  const ids = [threadID];
  if (String(threadID) !== threadID)
    ids.push(String(threadID));
  for (const id of ids) {
    try {
      const result = api.getThreadInfo(id);
      const value = result && typeof result.then === 'function'
        ? await withTimeout(result, 'getThreadInfo (promise)')
        : result;
      const info = extractThreadInfo(value, threadID);
      if (info)
        return info;
      diagnostics.push(`promise style -> ${describeValue(value)}`);
    }
    catch (error) {
      diagnostics.push(`promise style threw: ${error?.message || error}`);
    }
  }
  if (!tryCallback)
    return null;
  try {
    const value = await withTimeout(new Promise((resolve, reject) => {
      const maybePromise = api.getThreadInfo(threadID, (err, data) => {
        if (err && !extractThreadInfo(err, threadID))
          return reject(err);
        resolve(err && !data ? err : data);
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then((data) => {
          if (extractThreadInfo(data, threadID))
            resolve(data);
        }, reject);
      }
    }), 'getThreadInfo (callback)', CALLBACK_TIMEOUT);
    const info = extractThreadInfo(value, threadID);
    if (info)
      return info;
    diagnostics.push(`callback style -> ${describeValue(value)}`);
  }
  catch (error) {
    diagnostics.push(`callback style threw: ${error?.message || error}`);
  }
  return null;
}
async function getThreadInfo(api, threadID, messageID) {
  const diagnostics = [`threadID: ${String(threadID)} (${typeof threadID})`];
  for (let attempt = 1; attempt <= RETRY_COUNT; attempt++) {
    const info = await getThreadInfoOnce(api, threadID, diagnostics, messageID, attempt === 1);
    if (info)
      return info;
    if (attempt < RETRY_COUNT)
      await sleep(RETRY_DELAY);
  }
  console.error(`[filteruser] getThreadInfo failed for thread ${threadID}:\n  ` +
    diagnostics.join('\n  '));
  throw new Error(`getThreadInfo returned null or invalid group information.\n${diagnostics.slice(0, 5).join('\n')}`);
}
function getAdminIDs(threadInfo) {
  return (threadInfo.adminIDs || [])
    .map((admin) => String(typeof admin === 'object' && admin !== null
    ? admin.id
    : admin))
    .filter((id) => id && id !== 'undefined');
}
function styleMessage(headerText, headerSymbol, bodyText) {
  return AuroraBetaStyler.styleOutput({
    headerText,
    headerSymbol,
    headerStyle: 'bold',
    bodyText,
    bodyStyle: 'sansSerif',
    footerText: FOOTER,
  });
}
async function fetchGroupInfo(api, threadID, threadsData, requireAccountTypes = false, messageID) {
  let info = null;
  let failure = null;
  try {
    info = await getThreadInfo(api, threadID, messageID);
  }
  catch (error) {
    failure = error;
  }
  if (!info && !requireAccountTypes && threadsData && typeof threadsData.get === 'function') {
    try {
      const data = await threadsData.get(threadID);
      if (data && Array.isArray(data.members) && Array.isArray(data.adminIDs)) {
        info = {
          adminIDs: data.adminIDs,
          userInfo: data.members
            .filter((member) => member.inGroup === true)
            .map((member) => ({
            id: String(member.userID),
            name: member.name,
            type: 'User',
            messageCount: Number(member.count) || 0,
          })),
        };
      }
    }
    catch (error) {
      console.error('[filteruser] threadsData fallback failed:', error);
    }
  }
  if (!info)
    throw failure || new Error('Group information is unavailable.');
  if (!Array.isArray(info.userInfo)) {
    throw new Error('Group member information is unavailable.');
  }
  return info;
}
async function removeMembers(api, threadID, members, minimum) {
  const errors = [];
  let successCount = 0;
  for (const member of members) {
    try {
      await api.removeUserFromGroup(member.userID, threadID);
      successCount++;
    }
    catch (error) {
      errors.push(member.name || `User ${member.userID}`);
      console.error(`[filteruser] Failed to remove ${member.userID}:`, error);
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
function loadInfoFromDatabase(data) {
  if (!data || !Array.isArray(data.members) || !Array.isArray(data.adminIDs)) {
    return null;
  }
  return {
    adminIDs: data.adminIDs,
    userInfo: data.members
      .filter((member) => member.inGroup === true)
      .map((member) => ({
      id: String(member.userID),
      name: member.name,
      type: 'User',
      messageCount: Number(member.count) || 0,
    })),
  };
}
function getUserInfoMap(api, ids) {
  return withTimeout(new Promise((resolve, reject) => {
    const result = api.getUserInfo(ids, (err, data) => {
      if (err)
        return reject(err);
      resolve(data);
    });
    if (result && typeof result.then === 'function') {
      result.then(resolve, reject);
    }
  }), 'getUserInfo');
}
function looksLocked(info) {
  return (!!info &&
    info.name === 'Facebook user' &&
    !info.profileUrl &&
    !info.vanity);
}
async function dieWithoutThreadInfo(api, threadID, messageID, senderID, threadInfo, botID, adminIDs) {
  const candidates = (threadInfo.userInfo || [])
    .map((user) => ({
    userID: String(user.id),
    name: user.name || `User ${user.id}`,
  }))
    .filter((user) => user.userID !== botID && !adminIDs.includes(user.userID));
  const locked = [];
  for (let i = 0; i < candidates.length; i += 50) {
    const chunk = candidates.slice(i, i + 50);
    const map = await getUserInfoMap(api, chunk.map((user) => user.userID));
    if (!map || typeof map !== 'object') {
      throw new Error('getUserInfo returned null or invalid information.');
    }
    for (const user of chunk) {
      if (looksLocked(map[user.userID]))
        locked.push(user);
    }
  }
  if (locked.length === 0) {
    return api.sendMessage(styleMessage('Filteruser Result', '✅', 'There are no unavailable accounts.'), threadID, messageID);
  }
  const promptMessage = styleMessage('Filteruser Confirm', '⚠️', `Group info is unavailable, so accounts were checked by profile instead.\nFound ${locked.length} account(s) that look locked (no name, no profile).\n\nReact with 👍 or ✅ to remove them.\nReact with 👎 or ❌ to cancel.`);
  const messageInfo = await new Promise((resolve, reject) => {
    api.sendMessage(promptMessage, threadID, (err, info) => {
      if (err)
        return reject(err);
      if (!info?.messageID) {
        return reject(new Error('Could not retrieve confirmation message ID.'));
      }
      resolve(info);
    }, messageID);
  });
  const normalizedMessageID = normalizeMessageID(messageInfo.messageID);
  getReactionStore().set(normalizedMessageID, {
    messageID: normalizedMessageID,
    threadID,
    authorID: String(senderID),
    callback: async ({ api, threadID, messageID }) => {
      try {
        const result = await removeMembers(api, threadID, locked);
        await api.sendMessage(styleMessage('Filteruser Result', '✅', result), threadID, messageID);
      }
      catch (error) {
        console.error('[filteruser] Locked account removal error:', error);
        await api.sendMessage(styleMessage('Filteruser Error', '❌', `Operation failed:\n${error.message || error}`), threadID, messageID);
      }
    },
  });
}
async function runDebug(api, threadID, messageID, context, threadsData) {
  const lines = [];
  lines.push(`context keys: ${Object.keys(context).join(', ')}`);
  lines.push(`botID: ${String(api.getCurrentUserID())}`);
  lines.push(`threadsData: ${threadsData && typeof threadsData.get === 'function' ? 'available' : 'missing'}`);
  for (const name of [
    'getThreadInfo',
    'getThreadList',
    'getUserInfo',
    'removeUserFromGroup',
  ]) {
    lines.push(`api.${name}: ${typeof api[name]}`);
  }
  const attempts = [
    ['(threadID)', () => api.getThreadInfo(threadID)],
    ['(threadID, messageID)', () => api.getThreadInfo(threadID, messageID)],
  ];
  for (const [label, call] of attempts) {
    try {
      const result = call();
      const value = result && typeof result.then === 'function'
        ? await withTimeout(result, `getThreadInfo ${label}`, 8000)
        : result;
      lines.push(`getThreadInfo ${label}: ${describeValue(value)}`);
    }
    catch (error) {
      lines.push(`getThreadInfo ${label} threw: ${error?.message || error}`);
    }
  }
  if (threadsData && typeof threadsData.get === 'function') {
    try {
      const data = await threadsData.get(threadID);
      lines.push(`threadsData.get: ${describeValue(data)}, members: ${Array.isArray(data?.members) ? data.members.length : 'none'}`);
    }
    catch (error) {
      lines.push(`threadsData.get threw: ${error?.message || error}`);
    }
  }
  console.log('[filteruser] debug:\n' + lines.join('\n'));
  return api.sendMessage(styleMessage('Filteruser Debug', '🔧', lines.join('\n')), threadID, messageID);
}
const filteruserCommand = {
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
  run: async (context) => {
    const { api, event, args, threadsData } = context;
    const { threadID, messageID, senderID } = event;
    if (!threadID || !messageID || !senderID) {
      return api.sendMessage(styleMessage('Filteruser Error', '❌', 'Missing threadID, messageID, or senderID in event.'), threadID, messageID);
    }
    const botID = String(api.getCurrentUserID());
    const argument = String(args[0] ?? '').trim().toLowerCase();
    if (argument === 'debug') {
      return runDebug(api, threadID, messageID, context, threadsData);
    }
    let threadInfo;
    let typesUnavailable = false;
    try {
      threadInfo = await fetchGroupInfo(api, threadID, threadsData, argument === 'die', messageID);
    }
    catch (error) {
      let recovered = null;
      if (argument === 'die' && threadsData && typeof threadsData.get === 'function') {
        try {
          recovered = loadInfoFromDatabase(await threadsData.get(threadID));
        }
        catch (dbError) {
          console.error('[filteruser] threadsData fallback failed:', dbError);
        }
      }
      if (recovered) {
        threadInfo = recovered;
        typesUnavailable = true;
      }
      else {
        return api.sendMessage(styleMessage('Filteruser Error', '❌', `Failed to retrieve group information:\n${error.message || error}`), threadID, messageID);
      }
    }
    const adminIDs = getAdminIDs(threadInfo);
    if (!adminIDs.includes(botID)) {
      return api.sendMessage(styleMessage('Filteruser Error', '⚠️', 'Please add the bot as a group admin to use this command.'), threadID, messageID);
    }
    if (/^\d+$/.test(argument)) {
      const minimum = Number(argument);
      if (!Number.isSafeInteger(minimum) || minimum < 0) {
        return api.sendMessage(styleMessage('Filteruser Error', '❌', 'Please provide a valid non-negative integer.'), threadID, messageID);
      }
      const promptMessage = styleMessage('Filteruser Confirm', '⚠️', `Are you sure you want to remove group members with less than ${minimum} messages?\n\nReact with 👍 or ✅ to confirm.\nReact with 👎 or ❌ to cancel.`);
      try {
        const messageInfo = await new Promise((resolve, reject) => {
          api.sendMessage(promptMessage, threadID, (err, info) => {
            if (err)
              return reject(err);
            if (!info?.messageID) {
              return reject(new Error('Could not retrieve confirmation message ID.'));
            }
            resolve(info);
          }, messageID);
        });
        const normalizedMessageID = normalizeMessageID(messageInfo.messageID);
        getReactionStore().set(normalizedMessageID, {
          messageID: normalizedMessageID,
          threadID,
          authorID: String(senderID),
          callback: async ({ api, event, threadID, messageID, senderID, }) => {
            try {
              const currentInfo = await fetchGroupInfo(api, threadID, threadsData, false, messageID);
              const currentAdminIDs = getAdminIDs(currentInfo);
              const currentBotID = String(api.getCurrentUserID());
              if (!currentAdminIDs.includes(currentBotID)) {
                await api.sendMessage(styleMessage('Filteruser Error', '⚠️', 'The bot is no longer a group admin. Operation cancelled.'), threadID, messageID);
                return;
              }
              if (!threadsData || typeof threadsData.get !== 'function') {
                await api.sendMessage(styleMessage('Filteruser Error', '⚠️', 'threadsData is not available, so message counts cannot be read. Operation cancelled.'), threadID, messageID);
                return;
              }
              const threadData = await threadsData.get(threadID);
              const dbMembers = Array.isArray(threadData?.members)
                ? threadData.members
                : [];
              if (dbMembers.length === 0) {
                await api.sendMessage(styleMessage('Filteruser Error', '⚠️', 'No stored member data found for this group. Operation cancelled.'), threadID, messageID);
                return;
              }
              const membersCountLess = dbMembers
                .filter((member) => {
                const userID = String(member.userID);
                return (Number(member.count) < minimum &&
                  member.inGroup === true &&
                  userID !== currentBotID &&
                  !currentAdminIDs.includes(userID));
              })
                .map((member) => ({
                userID: String(member.userID),
                name: member.name || `User ${member.userID}`,
              }));
              if (membersCountLess.length === 0) {
                await api.sendMessage(styleMessage('Filteruser Result', '✅', `There are no members with less than ${minimum} messages.`), threadID, messageID);
                return;
              }
              const result = await removeMembers(api, threadID, membersCountLess, minimum);
              await api.sendMessage(styleMessage('Filteruser Result', '✅', result), threadID, messageID);
            }
            catch (error) {
              console.error('[filteruser] Confirmation error:', error);
              await api.sendMessage(styleMessage('Filteruser Error', '❌', `Operation failed:\n${error.message || error}`), threadID, messageID);
            }
          },
        });
      }
      catch (error) {
        console.error('[filteruser] Confirmation setup error:', error);
        return api.sendMessage(styleMessage('Filteruser Error', '❌', `Could not create confirmation message:\n${error.message || error}`), threadID, messageID);
      }
      return;
    }
    if (argument === 'die') {
      if (typesUnavailable) {
        try {
          return await dieWithoutThreadInfo(api, threadID, messageID, String(senderID), threadInfo, botID, adminIDs);
        }
        catch (error) {
          console.error('[filteruser] Locked account lookup error:', error);
          return api.sendMessage(styleMessage('Filteruser Error', '❌', `Failed to check accounts:\n${error.message || error}`), threadID, messageID);
        }
      }
      try {
        const membersBlocked = (threadInfo.userInfo || [])
          .filter((user) => {
          const userID = String(user.id);
          return (user.type !== 'User' &&
            userID !== botID &&
            !adminIDs.includes(userID));
        })
          .map((user) => ({
          userID: String(user.id),
          name: user.name || `User ${user.id}`,
        }));
        if (membersBlocked.length === 0) {
          return api.sendMessage(styleMessage('Filteruser Result', '✅', 'There are no unavailable accounts.'), threadID, messageID);
        }
        const result = await removeMembers(api, threadID, membersBlocked);
        return api.sendMessage(styleMessage('Filteruser Result', '✅', result), threadID, messageID);
      }
      catch (error) {
        console.error('[filteruser] Die filter error:', error);
        return api.sendMessage(styleMessage('Filteruser Error', '❌', `Failed to filter unavailable accounts:\n${error.message || error}`), threadID, messageID);
      }
    }
    return api.sendMessage(styleMessage('Filteruser Error', '❌', `Invalid usage.\n\nUsage: ${filteruserCommand.config.usage}`), threadID, messageID);
  },
  onReaction: async ({ api, event, reaction }) => {
    const { threadID, messageID, senderID } = event;
    if (!threadID || !messageID || !senderID)
      return;
    const normalizedMessageID = normalizeMessageID(messageID);
    const reactionStore = getReactionStore();
    const reactionData = reactionStore.get(normalizedMessageID);
    if (!reactionData)
      return;
    if (String(reactionData.authorID) !== String(senderID) ||
      String(reactionData.threadID) !== String(threadID)) {
      return;
    }
    const acceptedReactions = ['👍', '✅'];
    const cancelledReactions = ['👎', '❌'];
    if (!acceptedReactions.includes(reaction) &&
      !cancelledReactions.includes(reaction)) {
      return;
    }
    reactionStore.delete(normalizedMessageID);
    if (cancelledReactions.includes(reaction)) {
      return api.sendMessage(styleMessage('Filteruser Cancelled', '❌', 'The operation has been cancelled.'), threadID);
    }
    console.log('[filteruser] Confirmation received:', normalizedMessageID, 'by', senderID);
    await reactionData.callback({
      api,
      event,
      threadID,
      messageID,
      senderID,
    });
  },
};
module.exports = filteruserCommand;
module.exports.default = filteruserCommand;
