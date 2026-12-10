import { shortenAvatarUrl, avatarUrlFor, shortenAvatarsInPayload } from '../avatar';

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
