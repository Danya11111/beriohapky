import type https from 'https';
import type { Logger } from 'winston';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';

const ALLOWED_PROXY_PROTOCOLS = new Set([
  'socks4:',
  'socks4a:',
  'socks5:',
  'socks5h:',
  'http:',
  'https:',
]);

let transportLogged = false;

/** @internal Vitest-only: clears one-shot startup log guard. */
export function resetTelegramBotApiTransportLogForTests(): void {
  transportLogged = false;
}

/** Primary env used in this repo; `TELEGRAM_PROXY_URL` is a backward-compatible alias. */
export function resolveTelegramBotApiProxyUrl(): string | undefined {
  const primary = String(process.env.TELEGRAM_BOT_API_PROXY ?? '').trim();
  if (primary) return primary;
  const fallback = String(process.env.TELEGRAM_PROXY_URL ?? '').trim();
  return fallback || undefined;
}

export function validateTelegramBotApiProxyUrl(raw: string): URL {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Telegram Bot API proxy URL is empty');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Telegram Bot API proxy URL is not a valid URL');
  }
  const proto = parsed.protocol.toLowerCase();
  if (!ALLOWED_PROXY_PROTOCOLS.has(proto)) {
    throw new Error(
      `Telegram Bot API proxy URL has unsupported scheme "${parsed.protocol}". Allowed: socks4, socks4a, socks5, socks5h, http, https.`
    );
  }
  if (!parsed.hostname) {
    throw new Error('Telegram Bot API proxy URL must include a host');
  }
  return parsed;
}

export function describeProxyForLog(parsed: URL): {
  scheme: string;
  host: string;
  port: string;
  hasCredentials: boolean;
} {
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  const host = parsed.hostname;
  const port =
    parsed.port ||
    (scheme === 'http' ? '80' : scheme === 'https' ? '443' : scheme.startsWith('socks') ? '1080' : '');
  return {
    scheme,
    host,
    port,
    hasCredentials: Boolean(parsed.username || parsed.password),
  };
}

function createProxyAgent(proxyUrlString: string): https.Agent {
  const u = validateTelegramBotApiProxyUrl(proxyUrlString);
  const proto = u.protocol.toLowerCase();
  if (proto === 'socks4:' || proto === 'socks4a:' || proto === 'socks5:' || proto === 'socks5h:') {
    return new SocksProxyAgent(proxyUrlString) as unknown as https.Agent;
  }
  return new HttpsProxyAgent(proxyUrlString) as unknown as https.Agent;
}

/**
 * Options fragment for `new Telegraf(token, options)`.
 * When no proxy is configured, returns `{}` so Telegraf keeps its default HTTPS keep-alive agent.
 */
export function buildTelegrafTelegramOptions(
  proxyUrlRaw: string | undefined
): { telegram?: { agent: https.Agent; attachmentAgent: https.Agent } } {
  if (!proxyUrlRaw?.trim()) {
    return {};
  }
  const agent = createProxyAgent(proxyUrlRaw.trim());
  return {
    telegram: {
      agent,
      // Telegraf uses `attachmentAgent` for auxiliary fetches (e.g. media by URL). Same egress policy as Bot API.
      attachmentAgent: agent,
    },
  };
}

/**
 * One-time startup log: transport mode for Bot API (direct vs proxied), without tokens or proxy credentials.
 */
export function logTelegramBotApiTransportOnce(logger: Logger, proxyUrlRaw: string | undefined): void {
  if (transportLogged) {
    return;
  }
  transportLogged = true;

  const raw = proxyUrlRaw?.trim();
  if (!raw) {
    logger.info('[Startup] Telegram Bot API HTTP path', {
      transport: 'direct',
      apiRoot: 'https://api.telegram.org',
    });
    logger.info('[TelegramClient] using default Telegraf HTTPS agent (no proxy)', {
      stack: 'telegraf/node-fetch',
    });
    return;
  }

  try {
    const parsed = validateTelegramBotApiProxyUrl(raw);
    const safe = describeProxyForLog(parsed);
    logger.info('[Startup] Telegram Bot API HTTP path', {
      transport: 'proxied',
      proxyScheme: safe.scheme,
      proxyHost: safe.host,
      proxyPort: safe.port,
      proxyHasCredentials: safe.hasCredentials,
      apiRoot: 'https://api.telegram.org',
    });
    logger.info('[TelegramClient] custom proxy agent enabled for Bot API requests', {
      stack: 'telegraf/node-fetch',
      proxyScheme: safe.scheme,
      proxyHost: safe.host,
      proxyPort: safe.port,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    logger.error('[Startup] Telegram Bot API HTTP path — invalid TELEGRAM_BOT_API_PROXY / TELEGRAM_PROXY_URL', {
      transport: 'invalid_proxy_config',
      errorMessage: message,
    });
    throw e;
  }
}
