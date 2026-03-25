const BOT_USERNAME_RE = /^[a-zA-Z0-9_]{5,32}$/;

export function getWebAppBaseUrl(raw: string): string {
  return String(raw || '').trim().replace(/\/+$/, '');
}

export function appendTgWebAppStartParam(url: string, sourceCode?: string | null): string {
  const normalized = String(sourceCode || '')
    .trim()
    .slice(0, 50)
    .replace(/[^a-z0-9_-]/gi, '_')
    .toLowerCase();
  if (!normalized) return url;
  const u = new URL(url);
  // Telegram recognizes tgWebAppStartParam when opening Web App URLs.
  if (!u.searchParams.has('tgWebAppStartParam')) {
    u.searchParams.set('tgWebAppStartParam', normalized);
  }
  return u.toString();
}

export function buildWebAppUrl(base: string, path: string, sourceCode?: string | null): string {
  const normalizedBase = getWebAppBaseUrl(base);
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const rawUrl = `${normalizedBase}${normalizedPath}`;
  return appendTgWebAppStartParam(rawUrl, sourceCode);
}

export function buildProfileWebAppUrl(base: string, sourceCode?: string | null): string {
  return buildWebAppUrl(base, '/profile', sourceCode);
}

export function buildOrdersWebAppUrl(base: string, sourceCode?: string | null): string {
  const profileUrl = buildProfileWebAppUrl(base, sourceCode);
  const u = new URL(profileUrl);
  u.searchParams.set('tab', 'orders');
  return u.toString();
}

export function buildRulesWebAppUrl(base: string, sourceCode?: string | null): string {
  return buildWebAppUrl(base, '/rules', sourceCode);
}

export function normalizeBotUsername(raw: string | null | undefined): string {
  return String(raw || '').trim().replace(/^@+/, '');
}

export function isValidBotUsername(raw: string | null | undefined): boolean {
  const normalized = normalizeBotUsername(raw);
  return BOT_USERNAME_RE.test(normalized);
}

export function buildTelegramStartLink(botUsername: string, sourceCode: string): string {
  const username = normalizeBotUsername(botUsername);
  const normalizedSource = String(sourceCode || '')
    .trim()
    .slice(0, 50)
    .replace(/[^a-z0-9_-]/gi, '_')
    .toLowerCase();
  return `https://t.me/${username}?start=${encodeURIComponent(normalizedSource)}`;
}
