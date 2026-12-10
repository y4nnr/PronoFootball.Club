import {
  shortenAvatarUrl,
  avatarUrlFor,
  shortenAvatarsInPayload,
  normalizeAvatarMime,
  parseAvatarDataUrl,
  isAcceptableAvatarUploadValue,
  AVATAR_ALLOWED_IMAGE_TYPES,
} from '../avatar';

describe('shortenAvatarUrl', () => {
  it('returns null for null/undefined/empty', () => {
    expect(shortenAvatarUrl(null, 'u1')).toBeNull();
    expect(shortenAvatarUrl(undefined, 'u1')).toBeNull();
    expect(shortenAvatarUrl('', 'u1')).toBeNull();
  });

  it('passes external http(s) URLs through unchanged', () => {
    expect(shortenAvatarUrl('https://cdn.example.com/a.png', 'u1')).toBe('https://cdn.example.com/a.png');
    expect(shortenAvatarUrl('http://example.com/a.png', 'u1')).toBe('http://example.com/a.png');
  });

  it('shortens data: URLs to the endpoint path', () => {
    const data = 'data:image/jpeg;base64,/9j/4AAQ';
    expect(shortenAvatarUrl(data, 'u1')).toBe('/api/avatar/u1');
  });

  it('appends ?v=<updatedAtMs> when updatedAt is provided', () => {
    const data = 'data:image/jpeg;base64,/9j/4AAQ';
    const d = new Date('2026-12-10T00:00:00Z');
    expect(shortenAvatarUrl(data, 'u1', d)).toBe(`/api/avatar/u1?v=${d.getTime()}`);
    expect(shortenAvatarUrl(data, 'u1', d.toISOString())).toBe(`/api/avatar/u1?v=${d.getTime()}`);
    expect(shortenAvatarUrl(data, 'u1', d.getTime())).toBe(`/api/avatar/u1?v=${d.getTime()}`);
  });

  it('skips the ?v= on an invalid updatedAt', () => {
    expect(shortenAvatarUrl('data:image/png;base64,AAA', 'u1', 'not-a-date')).toBe('/api/avatar/u1');
  });
});

describe('avatarUrlFor', () => {
  it('reads the fields off a user-shaped object', () => {
    const url = avatarUrlFor({ id: 'u1', profilePictureUrl: 'data:image/jpeg;base64,X', updatedAt: new Date(1000) });
    expect(url).toBe('/api/avatar/u1?v=1000');
  });
});

describe('shortenAvatarsInPayload', () => {
  it('mutates nested user objects in place', () => {
    const payload = {
      list: [
        { id: 'u1', name: 'A', profilePictureUrl: 'data:image/jpeg;base64,X', updatedAt: new Date(1000) },
        { id: 'u2', name: 'B', profilePictureUrl: 'https://cdn.example.com/b.png' },
        { id: 'u3', name: 'C', profilePictureUrl: null },
      ],
      nested: {
        winner: { id: 'u4', profilePictureUrl: 'data:image/png;base64,Y' },
      },
    };
    const out = shortenAvatarsInPayload(payload);
    expect(out).toBe(payload); // mutated in place
    expect(out.list[0].profilePictureUrl).toBe('/api/avatar/u1?v=1000');
    expect(out.list[1].profilePictureUrl).toBe('https://cdn.example.com/b.png');
    expect(out.list[2].profilePictureUrl).toBeNull();
    expect(out.nested.winner.profilePictureUrl).toBe('/api/avatar/u4');
  });

  it('leaves standalone profilePictureUrl fields (no sibling id/userId) untouched', () => {
    const payload = { profilePictureUrl: 'data:image/jpeg;base64,X' };
    const out = shortenAvatarsInPayload(payload);
    expect(out.profilePictureUrl).toBe('data:image/jpeg;base64,X');
  });

  it('matches `userId` when `id` is absent (joined / aggregated rows)', () => {
    const payload = { stats: [
      { userId: 'u9', userName: 'Zed', profilePictureUrl: 'data:image/jpeg;base64,X' },
    ] };
    const out = shortenAvatarsInPayload(payload);
    expect(out.stats[0].profilePictureUrl).toBe('/api/avatar/u9');
  });

  it('prefers `id` when BOTH id and userId are present', () => {
    // Nested user object with both keys: id is the right one (userId is the
    // join-table column that happens to carry the same value here).
    const payload = { row: { id: 'u1', userId: 'u1', profilePictureUrl: 'data:X' } };
    const out = shortenAvatarsInPayload(payload);
    expect(out.row.profilePictureUrl).toBe('/api/avatar/u1');
  });

  it('is a no-op on primitives and empty payloads', () => {
    expect(shortenAvatarsInPayload(null)).toBeNull();
    expect(shortenAvatarsInPayload(42 as unknown as number)).toBe(42);
    expect(shortenAvatarsInPayload({})).toEqual({});
    expect(shortenAvatarsInPayload([])).toEqual([]);
  });
});

describe('normalizeAvatarMime', () => {
  it('accepts the four whitelisted raster types', () => {
    for (const t of AVATAR_ALLOWED_IMAGE_TYPES) {
      expect(normalizeAvatarMime(t)).toBe(t);
      expect(normalizeAvatarMime(t.toUpperCase())).toBe(t); // case-insensitive
    }
  });

  it('maps image/jpg → image/jpeg', () => {
    expect(normalizeAvatarMime('image/jpg')).toBe('image/jpeg');
    expect(normalizeAvatarMime('IMAGE/JPG')).toBe('image/jpeg');
  });

  it('rejects everything else (SVG, HTML, bogus)', () => {
    expect(normalizeAvatarMime('image/svg+xml')).toBeNull();
    expect(normalizeAvatarMime('text/html')).toBeNull();
    expect(normalizeAvatarMime('application/javascript')).toBeNull();
    expect(normalizeAvatarMime('image/bmp')).toBeNull();
    expect(normalizeAvatarMime('')).toBeNull();
    expect(normalizeAvatarMime(null)).toBeNull();
  });
});

describe('parseAvatarDataUrl', () => {
  it('parses an allowed base64 data URL', () => {
    const r = parseAvatarDataUrl('data:image/jpeg;base64,/9j/4AAQSk');
    expect(r).toEqual({ mime: 'image/jpeg', base64: '/9j/4AAQSk' });
  });

  it('normalises image/jpg to image/jpeg', () => {
    expect(parseAvatarDataUrl('data:image/jpg;base64,AAA')).toEqual({ mime: 'image/jpeg', base64: 'AAA' });
  });

  it('refuses SVG (same-origin script risk)', () => {
    expect(parseAvatarDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBeNull();
  });

  it('refuses non-base64 data URLs (e.g. raw SVG)', () => {
    expect(parseAvatarDataUrl('data:image/svg+xml,<svg></svg>')).toBeNull();
    expect(parseAvatarDataUrl('data:image/png,plain')).toBeNull();
  });

  it('refuses text/html base64', () => {
    expect(parseAvatarDataUrl('data:text/html;base64,PGh0bWw+')).toBeNull();
  });
});

describe('isAcceptableAvatarUploadValue', () => {
  it('accepts null, undefined and the empty string (no picture)', () => {
    expect(isAcceptableAvatarUploadValue(null)).toBe(true);
    expect(isAcceptableAvatarUploadValue(undefined)).toBe(true);
    expect(isAcceptableAvatarUploadValue('')).toBe(true);
  });

  it('accepts external http(s) URLs unchanged', () => {
    expect(isAcceptableAvatarUploadValue('http://example.com/a.png')).toBe(true);
    expect(isAcceptableAvatarUploadValue('https://i.pravatar.cc/150?u=x')).toBe(true);
  });

  it('accepts an allowed base64 data URL', () => {
    expect(isAcceptableAvatarUploadValue('data:image/jpeg;base64,AAA')).toBe(true);
    expect(isAcceptableAvatarUploadValue('data:image/png;base64,AAA')).toBe(true);
    expect(isAcceptableAvatarUploadValue('data:image/webp;base64,AAA')).toBe(true);
    expect(isAcceptableAvatarUploadValue('data:image/gif;base64,AAA')).toBe(true);
    expect(isAcceptableAvatarUploadValue('data:image/jpg;base64,AAA')).toBe(true); // normalised
  });

  it('refuses SVG and other active content', () => {
    expect(isAcceptableAvatarUploadValue('data:image/svg+xml;base64,AAA')).toBe(false);
    expect(isAcceptableAvatarUploadValue('data:text/html;base64,AAA')).toBe(false);
    expect(isAcceptableAvatarUploadValue('data:application/javascript;base64,AAA')).toBe(false);
  });

  it('refuses non-URLs and non-strings', () => {
    expect(isAcceptableAvatarUploadValue('just some text')).toBe(false);
    expect(isAcceptableAvatarUploadValue('javascript:alert(1)')).toBe(false);
    expect(isAcceptableAvatarUploadValue(123 as unknown as string)).toBe(false);
    expect(isAcceptableAvatarUploadValue({ profilePictureUrl: 'x' } as unknown as string)).toBe(false);
  });
});
