import type { Logger } from 'winston';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildTelegrafTelegramOptions,
  describeProxyForLog,
  logTelegramBotApiTransportOnce,
  resetTelegramBotApiTransportLogForTests,
  resolveTelegramBotApiProxyUrl,
  validateTelegramBotApiProxyUrl,
} from './telegram-bot-api-transport';

describe('telegram-bot-api-transport', () => {
  const origBotProxy = process.env.TELEGRAM_BOT_API_PROXY;
  const origLegacyProxy = process.env.TELEGRAM_PROXY_URL;

  beforeEach(() => {
    delete process.env.TELEGRAM_BOT_API_PROXY;
    delete process.env.TELEGRAM_PROXY_URL;
    resetTelegramBotApiTransportLogForTests();
  });

  afterEach(() => {
    resetTelegramBotApiTransportLogForTests();
    if (origBotProxy === undefined) delete process.env.TELEGRAM_BOT_API_PROXY;
    else process.env.TELEGRAM_BOT_API_PROXY = origBotProxy;
    if (origLegacyProxy === undefined) delete process.env.TELEGRAM_PROXY_URL;
    else process.env.TELEGRAM_PROXY_URL = origLegacyProxy;
  });

  it('resolveTelegramBotApiProxyUrl prefers TELEGRAM_BOT_API_PROXY over TELEGRAM_PROXY_URL', () => {
    process.env.TELEGRAM_PROXY_URL = 'http://legacy:8080';
    process.env.TELEGRAM_BOT_API_PROXY = 'socks5h://primary:1080';
    expect(resolveTelegramBotApiProxyUrl()).toBe('socks5h://primary:1080');
  });

  it('resolveTelegramBotApiProxyUrl falls back to TELEGRAM_PROXY_URL', () => {
    process.env.TELEGRAM_PROXY_URL = 'http://10.0.0.1:3128';
    expect(resolveTelegramBotApiProxyUrl()).toBe('http://10.0.0.1:3128');
  });

  it('validateTelegramBotApiProxyUrl accepts socks5h and https schemes', () => {
    const u1 = validateTelegramBotApiProxyUrl('socks5h://62.60.233.253:1080');
    expect(u1.hostname).toBe('62.60.233.253');
    expect(u1.port).toBe('1080');
    const u2 = validateTelegramBotApiProxyUrl('https://proxy.example.com:8443');
    expect(u2.hostname).toBe('proxy.example.com');
  });

  it('validateTelegramBotApiProxyUrl rejects unsupported schemes', () => {
    expect(() => validateTelegramBotApiProxyUrl('ftp://proxy:21')).toThrow(/unsupported scheme/i);
  });

  it('describeProxyForLog never includes username or password', () => {
    const parsed = validateTelegramBotApiProxyUrl('socks5://user:secret@host.example:1080');
    const d = describeProxyForLog(parsed);
    expect(d.hasCredentials).toBe(true);
    expect(d.host).toBe('host.example');
    expect(d.scheme).toBe('socks5');
    expect(JSON.stringify(d)).not.toContain('secret');
    expect(JSON.stringify(d)).not.toContain('user');
  });

  it('buildTelegrafTelegramOptions returns empty telegram options when proxy unset', () => {
    expect(buildTelegrafTelegramOptions(undefined)).toEqual({});
    expect(buildTelegrafTelegramOptions('  ')).toEqual({});
  });

  it('buildTelegrafTelegramOptions returns agents when proxy is valid', () => {
    const opts = buildTelegrafTelegramOptions('socks5h://127.0.0.1:1080');
    expect(opts.telegram).toBeDefined();
    expect(opts.telegram?.agent).toBeDefined();
    expect(opts.telegram?.attachmentAgent).toBe(opts.telegram?.agent);
  });

  it('logTelegramBotApiTransportOnce is a no-op after first call', () => {
    const info = vi.fn();
    const error = vi.fn();
    const logger = { info, error } as unknown as Logger;
    logTelegramBotApiTransportOnce(logger, undefined);
    logTelegramBotApiTransportOnce(logger, undefined);
    expect(info).toHaveBeenCalledTimes(2);
    info.mockClear();
    logTelegramBotApiTransportOnce(logger, undefined);
    expect(info).not.toHaveBeenCalled();
  });
});
