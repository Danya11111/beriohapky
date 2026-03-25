import { describe, expect, it } from 'vitest';
import { collectAttributionDriftWarnings } from './attribution-runtime-check.service';

describe('attribution-runtime-check.service', () => {
  it('returns drift warnings for invalid/unsafe config', () => {
    const warnings = collectAttributionDriftWarnings({
      apiUrl: 'https://api.example.com',
      webappUrl: 'http://webapp.example.com',
      botUsername: '@bad name',
      nodeEnv: 'production',
    });
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.join(' ')).toContain('BOT_USERNAME');
  });

  it('returns no warnings for aligned config', () => {
    const warnings = collectAttributionDriftWarnings({
      apiUrl: 'https://app.example.com',
      webappUrl: 'https://app.example.com',
      botUsername: 'beriohapkybot',
      nodeEnv: 'production',
    });
    expect(warnings).toEqual([]);
  });

  it('keeps backward-compat warning list interface', () => {
    const warnings = collectAttributionDriftWarnings({
      apiUrl: 'bad',
      webappUrl: 'bad',
      botUsername: '',
      nodeEnv: 'production',
    });
    expect(Array.isArray(warnings)).toBe(true);
  });
});
