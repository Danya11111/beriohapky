function toTelegramPrivateChannelId(chatId: number): string | null {
  const raw = String(chatId);
  if (raw.startsWith('-100')) return raw.slice(4);
  if (raw.startsWith('-')) return raw.slice(1);
  return raw || null;
}

export function buildTelegramPrivatePostLink(
  chatId: number,
  postId: number,
  threadId?: number | null
): string | null {
  if (!Number.isFinite(postId)) {
    return null;
  }

  const channel = toTelegramPrivateChannelId(chatId);
  if (!channel) {
    return null;
  }

  if (threadId != null && Number.isFinite(threadId)) {
    return `https://t.me/c/${channel}/${threadId}/${postId}`;
  }

  return `https://t.me/c/${channel}/${postId}`;
}

export function buildTelegramPrivateTopicLink(
  chatId: number,
  threadId: number,
  messageId?: number | null
): string | null {
  if (!Number.isFinite(threadId)) {
    return null;
  }

  return buildTelegramPrivatePostLink(chatId, messageId ?? threadId, threadId);
}

export function buildTopicLinkCallbackData(threadId: number, messageId?: number | null): string {
  return messageId != null && Number.isFinite(messageId)
    ? `topic_link:${threadId}:${messageId}`
    : `topic_link:${threadId}`;
}

export function parseTopicLinkCallbackData(
  callbackData: string
): { threadId: number; messageId: number | null } | null {
  if (!callbackData.startsWith('topic_link:')) {
    return null;
  }

  const [, rawThreadId, rawMessageId] = callbackData.split(':');
  const threadId = Number(rawThreadId);
  const messageId = rawMessageId != null ? Number(rawMessageId) : null;

  if (!Number.isFinite(threadId)) {
    return null;
  }

  return {
    threadId,
    messageId: messageId != null && Number.isFinite(messageId) ? messageId : null,
  };
}
