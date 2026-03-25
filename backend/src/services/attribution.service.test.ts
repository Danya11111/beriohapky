import { describe, expect, it } from 'vitest';
import { isAttributionPayload, normalizeSourceCode, resolveSourceCandidate } from './attribution.service';

describe('attribution.service', () => {
  it('normalizes source code and trims unsupported chars', () => {
    expect(normalizeSourceCode('  YaNdEx Map!!!  ')).toBe('yandex_map___');
    expect(normalizeSourceCode('')).toBeNull();
    expect(normalizeSourceCode(null)).toBeNull();
  });

  it('validates attribution payload and excludes support flow', () => {
    expect(isAttributionPayload('instagram')).toBe(true);
    expect(isAttributionPayload('support')).toBe(false);
    expect(isAttributionPayload('support_manager')).toBe(false);
  });

  it('resolves source by strict priority: signed -> body -> query -> pending', () => {
    expect(
      resolveSourceCandidate({
        signedStartParam: 'signed',
        bodyStartParam: 'body',
        queryStartParam: 'query',
        pendingSource: 'pending',
      })
    ).toEqual({ source: 'signed', origin: 'signed' });

    expect(
      resolveSourceCandidate({
        bodyStartParam: 'body',
        queryStartParam: 'query',
        pendingSource: 'pending',
      })
    ).toEqual({ source: 'body', origin: 'body' });

    expect(
      resolveSourceCandidate({
        queryStartParam: 'query',
        pendingSource: 'pending',
      })
    ).toEqual({ source: 'query', origin: 'query' });

    expect(resolveSourceCandidate({ pendingSource: 'pending' })).toEqual({ source: 'pending', origin: 'pending' });
    expect(resolveSourceCandidate({})).toEqual({ source: null, origin: 'none' });
  });
});
