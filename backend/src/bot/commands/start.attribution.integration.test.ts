import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockDbQuery = vi.fn();
const mockUpsertPendingSource = vi.fn();
const mockShowMainMenuKeyboard = vi.fn();
const mockSendSupportMessageAndPinToUser = vi.fn();

vi.mock('../../database/connection', () => ({
  db: { query: mockDbQuery },
}));

vi.mock('../../services/attribution.service', async () => {
  const actual = await vi.importActual<typeof import('../../services/attribution.service')>('../../services/attribution.service');
  return {
    ...actual,
    upsertPendingSource: mockUpsertPendingSource,
  };
});

vi.mock('./menu', () => ({
  showMainMenuKeyboard: mockShowMainMenuKeyboard,
}));

vi.mock('../support/support-pin', () => ({
  sendSupportMessageAndPinToUser: mockSendSupportMessageAndPinToUser,
}));

describe('handleStart attribution integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('persists pending source for /start payload before continuing flow', async () => {
    const { handleStart } = await import('./start');
    let selectCount = 0;
    mockDbQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes('SELECT id, privacy_policy_accepted_at FROM users')) {
        selectCount += 1;
        if (selectCount === 1) return { rows: [] };
        return { rows: [{ id: 1, privacy_policy_accepted_at: new Date() }] };
      }
      return { rows: [], rowCount: 1 };
    });
    const reply = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      from: { id: 12345, first_name: 'Test', username: 'test' },
      chat: { id: 12345 },
      message: { text: '/start yandexmap' },
      telegram: { callApi: vi.fn().mockResolvedValue(undefined) },
      reply,
    } as any;

    await handleStart(ctx);

    expect(mockUpsertPendingSource).toHaveBeenCalledWith({
      telegramId: '12345',
      sourceCode: 'yandexmap',
      origin: 'deeplink_start',
    });
    expect(reply).toHaveBeenCalled();
  });

  it('handles repeated /start with different source codes (latest pending upsert)', async () => {
    const { handleStart } = await import('./start');
    mockDbQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes('SELECT id, privacy_policy_accepted_at FROM users')) {
        return { rows: [{ id: 1, privacy_policy_accepted_at: new Date() }] };
      }
      return { rows: [], rowCount: 1 };
    });

    const makeCtx = (payload: string) =>
      ({
        from: { id: 12345, first_name: 'Test', username: 'test' },
        chat: { id: 12345 },
        message: { text: `/start ${payload}` },
        telegram: { callApi: vi.fn().mockResolvedValue(undefined) },
        reply: vi.fn().mockResolvedValue(undefined),
      }) as any;

    await handleStart(makeCtx('instagram'));
    await handleStart(makeCtx('google'));

    expect(mockUpsertPendingSource).toHaveBeenNthCalledWith(1, {
      telegramId: '12345',
      sourceCode: 'instagram',
      origin: 'deeplink_start',
    });
    expect(mockUpsertPendingSource).toHaveBeenNthCalledWith(2, {
      telegramId: '12345',
      sourceCode: 'google',
      origin: 'deeplink_start',
    });
  });

  it('skips attribution when telegram user is missing', async () => {
    const { handleStart } = await import('./start');
    const ctx = {
      from: null,
      message: { text: '/start yandexmap' },
      reply: vi.fn().mockResolvedValue(undefined),
      telegram: { callApi: vi.fn().mockResolvedValue(undefined) },
    } as any;

    await handleStart(ctx);
    expect(mockUpsertPendingSource).not.toHaveBeenCalled();
  });
});
