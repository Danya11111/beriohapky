import { describe, expect, it } from 'vitest';
import {
  appendTgWebAppStartParam,
  buildOrdersWebAppUrl,
  buildProfileWebAppUrl,
  buildTelegramStartLink,
  isValidBotUsername,
  normalizeBotUsername,
} from './telegram-links';

describe('telegram-links', () => {
  it('builds profile/orders webapp links and preserves tgWebAppStartParam', () => {
    const profile = buildProfileWebAppUrl('https://app.example.com', 'rsya');
    const orders = buildOrdersWebAppUrl('https://app.example.com', 'rsya');
    expect(profile).toContain('/profile');
    expect(profile).toContain('tgWebAppStartParam=rsya');
    expect(orders).toContain('tab=orders');
    expect(orders).toContain('tgWebAppStartParam=rsya');
  });

  it('appends tgWebAppStartParam only once', () => {
    const one = appendTgWebAppStartParam('https://app.example.com/profile', 'vk');
    const two = appendTgWebAppStartParam(one, 'google');
    const count = (two.match(/tgWebAppStartParam=/g) || []).length;
    expect(count).toBe(1);
  });

  it('normalizes and validates bot usernames', () => {
    expect(normalizeBotUsername('@beriohapkybot')).toBe('beriohapkybot');
    expect(isValidBotUsername('beriohapkybot')).toBe(true);
    expect(isValidBotUsername('@bad name')).toBe(false);
    expect(buildTelegramStartLink('@beriohapkybot', 'Insta Gram')).toContain('https://t.me/beriohapkybot?start=insta_gram');
  });
});
