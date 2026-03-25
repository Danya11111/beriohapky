import { beforeEach, describe, expect, it, vi } from 'vitest';

type UserState = {
  source: string | null;
  initial_source: string | null;
  last_source_param: string | null;
};

const store: {
  user: UserState;
  pending: { source_code: string | null; consumed: boolean; expired: boolean };
  lock: boolean;
} = {
  user: { source: null, initial_source: null, last_source_param: null },
  pending: { source_code: null, consumed: false, expired: false },
  lock: false,
};

const dbQuery = vi.fn(async (sql: string) => {
  if (sql.includes('SELECT first_name_override')) {
    return { rows: [{ first_name_override: null, last_name_override: null, middle_name_override: null }] };
  }
  return { rows: [], rowCount: 0 };
});

const clientQuery = vi.fn(async (sql: string, values?: unknown[]) => {
  if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
  if (sql.includes('SELECT source, initial_source, last_source_param')) {
    return { rows: [{ ...store.user }], rowCount: 1 };
  }
  if (sql.includes('FROM telegram_start_payloads') && sql.includes('FOR UPDATE SKIP LOCKED')) {
    if (store.lock || store.pending.consumed || store.pending.expired || !store.pending.source_code) {
      return { rows: [], rowCount: 0 };
    }
    store.lock = true;
    return { rows: [{ id: '1', source_code: store.pending.source_code }], rowCount: 1 };
  }
  if (sql.includes('FROM telegram_start_payloads') && sql.includes('expires_at <= NOW()') && sql.includes('LIMIT 1')) {
    if (store.pending.expired && !store.pending.consumed) {
      return { rows: [{ id: 'expired-1' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }
  if (sql.includes('UPDATE telegram_start_payloads') && sql.includes('expires_at <= NOW()')) {
    if (store.pending.expired && !store.pending.consumed) {
      store.pending.consumed = true;
      return { rows: [{ cnt: '1' }], rowCount: 1 };
    }
    return { rows: [{ cnt: '0' }], rowCount: 0 };
  }
  if (sql.includes('SET source = $1')) {
    const source = String(values?.[0] ?? '');
    store.user.source = source;
    store.user.initial_source = store.user.initial_source || source;
    store.user.last_source_param = source;
    return { rows: [], rowCount: 1 };
  }
  if (sql.includes('SET last_source_param = $1')) {
    const source = String(values?.[0] ?? '');
    store.user.last_source_param = source;
    return { rows: [], rowCount: 1 };
  }
  if (sql.includes('SET consumed_at = NOW()')) {
    store.pending.consumed = true;
    store.lock = false;
    return { rows: [], rowCount: 1 };
  }
  return { rows: [], rowCount: 0 };
});

vi.mock('../../database/connection', () => ({
  db: {
    query: dbQuery,
    connect: vi.fn(async () => ({
      query: clientQuery,
      release: vi.fn(),
    })),
  },
}));

vi.mock('../../services/loyalty.service', () => ({
  upsertUserFromTelegram: vi.fn(async () => ({
    id: 1,
    telegram_id: 12345,
    name: 'Test User',
    phone: null,
    email: null,
    bonus_balance: 0,
    privacy_policy_accepted_at: null,
    privacy_policy_version: null,
  })),
  getLoyaltyInfoByTelegramId: vi.fn(async () => ({
    bonusBalance: 0,
    totalSpent: 0,
    cashbackPercent: 5,
    welcomeBonus: 500,
    maxSpendPercent: 10,
  })),
  getWelcomeBonusClaimed: vi.fn(async () => false),
  claimWelcomeBonus: vi.fn(),
  grantWelcomeBonusIfNeeded: vi.fn(),
}));

describe('usersController attribution integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.user = { source: null, initial_source: null, last_source_param: null };
    store.pending = { source_code: null, consumed: false, expired: false };
    store.lock = false;
  });

  const makeReqRes = (opts: {
    signedStartParam?: string;
    bodyStartParam?: string;
    queryStartParam?: string;
  }) => {
    const req = {
      user: { id: 12345, first_name: 'Test', username: 'tester', start_param: opts.signedStartParam },
      body: opts.bodyStartParam ? { start_param: opts.bodyStartParam } : {},
      query: opts.queryStartParam ? { start_param: opts.queryStartParam } : {},
    } as any;
    const res = { json: vi.fn() } as any;
    return { req, res };
  };

  it('uses direct signed start_param with highest priority', async () => {
    const { usersController } = await import('./users.controller');
    const { req, res } = makeReqRes({ signedStartParam: 'yandexmap', bodyStartParam: 'bodycode' });

    await usersController.getMe(req, res);

    expect(store.user.source).toBe('yandexmap');
    expect(store.user.initial_source).toBe('yandexmap');
    expect(store.user.last_source_param).toBe('yandexmap');
  });

  it('uses pending fallback when direct/request params are absent', async () => {
    const { usersController } = await import('./users.controller');
    store.pending.source_code = 'instagram';
    const { req, res } = makeReqRes({});

    await usersController.getMe(req, res);

    expect(store.user.source).toBe('instagram');
    expect(store.pending.consumed).toBe(true);
  });

  it('preserves existing source and updates only last_source_param', async () => {
    const { usersController } = await import('./users.controller');
    store.user.source = 'vk';
    store.user.initial_source = 'vk';
    const { req, res } = makeReqRes({ signedStartParam: 'google' });

    await usersController.getMe(req, res);

    expect(store.user.source).toBe('vk');
    expect(store.user.initial_source).toBe('vk');
    expect(store.user.last_source_param).toBe('google');
  });

  it('handles parallel init requests without double pending attribution', async () => {
    const { usersController } = await import('./users.controller');
    store.pending.source_code = 'rsya';
    const one = makeReqRes({});
    const two = makeReqRes({});

    await Promise.all([usersController.getMe(one.req, one.res), usersController.getMe(two.req, two.res)]);

    expect(store.user.source).toBe('rsya');
    expect(store.pending.consumed).toBe(true);
  });

  it('ignores expired pending source', async () => {
    const { usersController } = await import('./users.controller');
    store.pending.source_code = 'expiredcode';
    store.pending.expired = true;
    const { req, res } = makeReqRes({});

    await usersController.getMe(req, res);

    expect(store.user.source).toBeNull();
    expect(store.user.last_source_param).toBeNull();
    expect(store.pending.consumed).toBe(true);
  });

  it('keeps existing source when pending is found and updates last_source_param', async () => {
    const { usersController } = await import('./users.controller');
    store.user.source = 'vk';
    store.user.initial_source = 'vk';
    store.pending.source_code = 'instagram';
    const { req, res } = makeReqRes({});

    await usersController.getMe(req, res);

    expect(store.user.source).toBe('vk');
    expect(store.user.initial_source).toBe('vk');
    expect(store.user.last_source_param).toBe('instagram');
    expect(store.pending.consumed).toBe(true);
  });
});
