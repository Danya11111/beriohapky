import { Context } from 'telegraf';
import { config } from '../../config';
import { db } from '../../database/connection';
import { logger } from '../../utils/logger';
import { getBot } from '../bot';

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function extractThreadId(ctx: Context): number | null {
  const message: any = (ctx as any).message;
  const tid = message?.message_thread_id;
  const n = typeof tid === 'number' ? tid : Number(tid);
  return Number.isFinite(n) ? n : null;
}

function extractMediaGroupId(ctx: Context): string | null {
  const message: any = (ctx as any).message;
  const mg = message?.media_group_id;
  return typeof mg === 'string' && mg.trim() ? mg.trim() : null;
}

type PendingMediaGroup = {
  chatId: number;
  threadId: number;
  fromId: number;
  messageIds: number[];
  timer: NodeJS.Timeout;
};

const pendingMediaGroups = new Map<string, PendingMediaGroup>();

async function broadcastCopyMessage(
  sourceChatId: number,
  sourceMessageId: number,
  userIds: number[],
  opts: { perUserDelayMs: number }
): Promise<{ ok: number; failed: number; blocked: number }> {
  const bot = getBot();
  let ok = 0;
  let failed = 0;
  let blocked = 0;

  for (const uid of userIds) {
    try {
      await bot.telegram.copyMessage(uid, sourceChatId, sourceMessageId, {
        disable_notification: true,
      });
      ok += 1;
    } catch (err: any) {
      const status = err?.response?.error_code ?? err?.response?.status;
      const desc = err?.response?.description || err?.message || String(err);
      const retryAfter = err?.response?.parameters?.retry_after ?? err?.response?.retry_after;

      // 403: bot blocked by user / user deactivated
      if (status === 403) {
        blocked += 1;
      } else if (status === 429 && Number.isFinite(Number(retryAfter))) {
        const waitSec = Math.max(1, Number(retryAfter));
        logger.warn('Broadcast: hit 429, waiting', { waitSec });
        await sleep((waitSec + 1) * 1000);
        try {
          await bot.telegram.copyMessage(uid, sourceChatId, sourceMessageId, {
            disable_notification: true,
          });
          ok += 1;
        } catch (e2: any) {
          const status2 = e2?.response?.error_code ?? e2?.response?.status;
          if (status2 === 403) blocked += 1;
          else failed += 1;
        }
      } else {
        failed += 1;
        logger.debug('Broadcast: copy failed', { uid, status, desc: String(desc).slice(0, 200) });
      }
    }
    if (opts.perUserDelayMs > 0) {
      await sleep(opts.perUserDelayMs);
    }
  }

  return { ok, failed, blocked };
}

async function loadAllUserTelegramIds(): Promise<number[]> {
  const result = await db.query<{ telegram_id: string | number }>(
    `SELECT telegram_id FROM users WHERE telegram_id IS NOT NULL`
  );
  const ids: number[] = [];
  for (const row of result.rows) {
    const n = typeof row.telegram_id === 'number' ? row.telegram_id : Number(row.telegram_id);
    if (Number.isFinite(n) && n > 0) ids.push(n);
  }
  // De-dup just in case.
  return Array.from(new Set(ids));
}

async function runBroadcast(sourceChatId: number, threadId: number, fromId: number, messageIds: number[]): Promise<void> {
  const groupChatId = config.broadcast.groupChatId;
  const broadcastThreadId = config.broadcast.threadId;
  // TS narrowing: config values may be number | null.
  if (groupChatId == null || broadcastThreadId == null) {
    return;
  }
  if (!Number.isFinite(groupChatId) || !Number.isFinite(broadcastThreadId)) {
    return;
  }

  const bot = getBot();
  const perUserDelayMs = Math.max(0, Number(config.broadcast.perUserDelayMs || 0));

  const userIds = await loadAllUserTelegramIds();
  logger.info('Broadcast: starting', {
    fromId,
    sourceChatId,
    threadId,
    messages: messageIds.length,
    users: userIds.length,
    perUserDelayMs,
  });

  // Send a status message into the broadcast thread (bot message; ignored by handler).
  try {
    await bot.telegram.sendMessage(sourceChatId, `📣 Рассылка запущена: ${userIds.length} пользователей`, {
      message_thread_id: broadcastThreadId,
    });
  } catch {
    // ignore
  }

  let totalOk = 0;
  let totalFailed = 0;
  let totalBlocked = 0;
  const sorted = [...messageIds].filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  for (const mid of sorted) {
    const res = await broadcastCopyMessage(sourceChatId, mid, userIds, { perUserDelayMs });
    totalOk += res.ok;
    totalFailed += res.failed;
    totalBlocked += res.blocked;
  }

  logger.info('Broadcast: finished', {
    fromId,
    users: userIds.length,
    messages: sorted.length,
    ok: totalOk,
    failed: totalFailed,
    blocked: totalBlocked,
  });
  try {
    await bot.telegram.sendMessage(
      sourceChatId,
      `✅ Рассылка завершена\nПолучили: ${totalOk}\nЗаблокировали бота: ${totalBlocked}\nОшибки: ${totalFailed}`,
      { message_thread_id: broadcastThreadId }
    );
  } catch {
    // ignore
  }
}

/**
 * Broadcast routing middleware.
 * Returns true when message was handled (consumed).
 */
export async function handleBroadcastRouting(ctx: Context): Promise<boolean> {
  const broadcastChatId = config.broadcast.groupChatId;
  const broadcastThreadId = config.broadcast.threadId;
  // TS narrowing: config values may be number | null.
  if (broadcastChatId == null || broadcastThreadId == null) {
    return false;
  }
  if (!Number.isFinite(broadcastChatId) || !Number.isFinite(broadcastThreadId)) {
    return false;
  }

  const chatId = (ctx.chat as any)?.id;
  if (!Number.isFinite(chatId) || Number(chatId) !== Number(broadcastChatId)) {
    return false;
  }

  const threadId = extractThreadId(ctx);
  if (!threadId || Number(threadId) !== Number(broadcastThreadId)) {
    return false;
  }

  // Ignore bot messages to avoid loops (status messages).
  if ((ctx.from as any)?.is_bot) return true;

  const message: any = (ctx as any).message;
  const sourceMessageId = Number(message?.message_id);
  if (!Number.isFinite(sourceMessageId)) return true;

  const mediaGroupId = extractMediaGroupId(ctx);
  if (mediaGroupId) {
    // Group media (album): collect message ids for a short time, then broadcast them together.
    const existing = pendingMediaGroups.get(mediaGroupId);
    if (existing) {
      existing.messageIds.push(sourceMessageId);
      return true;
    }
    const timer = setTimeout(() => {
      const pending = pendingMediaGroups.get(mediaGroupId);
      if (!pending) return;
      pendingMediaGroups.delete(mediaGroupId);
      setImmediate(() => {
        void runBroadcast(pending.chatId, pending.threadId, pending.fromId, pending.messageIds);
      });
    }, 1200);
    pendingMediaGroups.set(mediaGroupId, {
      chatId: Number(chatId),
      threadId,
      fromId: Number(ctx.from?.id || 0),
      messageIds: [sourceMessageId],
      timer,
    });
    return true;
  }

  // Single message: broadcast in background and return.
  setImmediate(() => {
    void runBroadcast(Number(chatId), threadId, Number(ctx.from?.id || 0), [sourceMessageId]);
  });

  return true;
}

