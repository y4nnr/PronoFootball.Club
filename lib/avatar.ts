/**
 * Avatar helpers: short-URL any inlined `data:` profile picture so API payloads,
 * SSR props and the next-auth session stay small. The bytes live on one
 * endpoint (/api/avatar/[userId]) that decodes and caches them; external
 * http(s) URLs stay unchanged; null stays null.
 *
 * Two entry points:
 *   - `shortenAvatarUrl(url, userId, version?)` — transform ONE value.
 *   - `shortenAvatarsInPayload(data)` — walk a payload and transform every
 *     `profilePictureUrl` sitting next to an `id` key. Keeps diffs small for
 *     handlers that already return user objects.
 *
 * Shortened URLs look like `/api/avatar/<id>?v=<version>`. The version is the
 * user's `updatedAt` as unix-ms when available; it is only needed as belt &
 * suspenders because the avatar endpoint also sets an ETag. Browsers that
 * already have a fresh copy keep it; after an upload, the new `updatedAt`
 * changes the URL and the new image loads without manual cache-busting.
 */

const DATA_URL_PREFIX = 'data:';

/** Serialised user-object shape we accept. `updatedAt` is optional — when it
 *  is missing the avatar URL is not versioned (the endpoint still revalidates
 *  via ETag, so stale reads are limited to the 24 h browser cache). */
export interface AvatarUser {
  id: string;
  profilePictureUrl?: string | null;
  updatedAt?: Date | string | number | null;
}

function versionFromUpdatedAt(updatedAt: AvatarUser['updatedAt']): string | null {
  if (updatedAt === undefined || updatedAt === null) return null;
  if (updatedAt instanceof Date) return String(updatedAt.getTime());
  if (typeof updatedAt === 'number') return String(updatedAt);
  const parsed = Date.parse(updatedAt);
  return Number.isFinite(parsed) ? String(parsed) : null;
}

/** Transform ONE profilePictureUrl value. Returns null when the input is
 *  nullish, the input unchanged for external http(s) URLs, and the short
 *  `/api/avatar/<id>` URL for inline data: URLs. */
export function shortenAvatarUrl(
  url: string | null | undefined,
  userId: string,
  updatedAt?: AvatarUser['updatedAt']
): string | null {
  if (!url) return null;
  if (!url.startsWith(DATA_URL_PREFIX)) return url;
  const v = versionFromUpdatedAt(updatedAt);
  return v ? `/api/avatar/${userId}?v=${v}` : `/api/avatar/${userId}`;
}

/** Convenience wrapper over `shortenAvatarUrl` that takes the whole user
 *  object — useful when you already have `{ id, profilePictureUrl, updatedAt }`
 *  in scope. */
export function avatarUrlFor(user: AvatarUser): string | null {
  return shortenAvatarUrl(user.profilePictureUrl, user.id, user.updatedAt);
}

/** Walk a response payload and shorten every `profilePictureUrl` that sits
 *  next to either an `id` or a `userId` key. Returns the SAME reference
 *  (mutated in place) for convenience in
 *  `res.json(shortenAvatarsInPayload(body))` calls — the original data: URL
 *  is replaced on the object, so if the caller still holds a reference,
 *  that is intentionally the shortened form.
 *
 *  Nearby `updatedAt` is used for the version string when present; missing
 *  updatedAt is handled gracefully (no `?v=`).
 *
 *  Only mutates string values that start with `data:` — external URLs and
 *  nulls are left alone.
 */
export function shortenAvatarsInPayload<T>(data: T): T {
  walk(data as unknown);
  return data;
}

function walk(node: unknown): void {
  if (node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item);
    return;
  }
  const obj = node as Record<string, unknown>;
  const url = obj.profilePictureUrl;
  if (typeof url === 'string' && url.startsWith(DATA_URL_PREFIX)) {
    // Accept either `id` (user row directly) or `userId` (joined /
    // aggregated row that re-exports the user's id under that name).
    const ownerId =
      typeof obj.id === 'string' ? obj.id :
      typeof obj.userId === 'string' ? obj.userId :
      null;
    if (ownerId) {
      obj.profilePictureUrl = shortenAvatarUrl(url, ownerId, obj.updatedAt as AvatarUser['updatedAt']);
    }
  }
  for (const key of Object.keys(obj)) {
    walk(obj[key]);
  }
}
