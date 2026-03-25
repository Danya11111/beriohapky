import { describe, expect, it } from 'vitest';
import { buildAttributionOperationalSummary } from './attribution-operational-summary.service';

describe('attribution-operational-summary.service', () => {
  it('reports errors for invalid API/WEBAPP URL and missing bot username', () => {
    const summary = buildAttributionOperationalSummary({
      apiUrl: 'not-a-url',
      webappUrl: 'also-not-url',
      botUsername: '',
      nodeEnv: 'production',
      corsOrigins: ['https://app.example.com'],
    });
    expect(summary.driftSummary.errorsCount).toBeGreaterThan(0);
    expect(summary.driftSummary.manualActionRequired).toBe(true);
    expect(summary.sanityFlags.apiUrlValid).toBe(false);
    expect(summary.sanityFlags.webappUrlValid).toBe(false);
    expect(summary.sanityFlags.botUsernameMissing).toBe(true);
  });

  it('reports CORS mismatch when WEBAPP origin is not allowed', () => {
    const summary = buildAttributionOperationalSummary({
      apiUrl: 'https://api.example.com',
      webappUrl: 'https://mini.example.com',
      botUsername: 'beriohapkybot',
      nodeEnv: 'production',
      corsOrigins: ['https://api.example.com'],
    });
    expect(summary.sanityFlags.webappOriginAllowedByCors).toBe(false);
    expect(summary.driftSummary.errors.join(' ')).toContain('CORS_ORIGIN');
  });

  it('returns healthy summary for aligned config', () => {
    const summary = buildAttributionOperationalSummary({
      apiUrl: 'https://app.example.com',
      webappUrl: 'https://app.example.com',
      botUsername: 'beriohapkybot',
      nodeEnv: 'production',
      corsOrigins: ['https://app.example.com'],
    });
    expect(summary.driftSummary.errorsCount).toBe(0);
    expect(summary.sanityFlags.webappOriginAllowedByCors).toBe(true);
  });
});
