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

  const params = new URLSearchParams({
    channel,
    post: String(postId),
  });

  if (threadId != null && Number.isFinite(threadId)) {
    params.set('thread', String(threadId));
  }

  return `tg://privatepost?${params.toString()}`;
}

export function buildTelegramPrivateTopicLink(chatId: number, threadId: number): string | null {
  if (!Number.isFinite(threadId)) {
    return null;
  }

  return buildTelegramPrivatePostLink(chatId, threadId, threadId);
}
