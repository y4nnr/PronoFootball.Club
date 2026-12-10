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

/** Raster image types we are willing to serve from `/api/avatar/<id>`. SVG and
 *  anything else are excluded on purpose: the user controls the Content-Type
 *  on upload, and an `image/svg+xml` served from our own origin would run its
 *  own script (stored XSS on this origin). The endpoint 404s on anything else
 *  and the upload handlers reject anything else, so bad values can never be
 *  stored and old ones can never be served. */
export const AVATAR_ALLOWED_IMAGE_TYPES = Object.freeze([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const);

const ALLOWED_SET = new Set<string>(AVATAR_ALLOWED_IMAGE_TYPES);

/** Normalise a data-URL mime-type (lowercase, map `image/jpg` → `image/jpeg`).
 *  Returns null for anything that isn't a plain, allowed raster image type. */
export function normalizeAvatarMime(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  const mime = lower === 'image/jpg' ? 'image/jpeg' : lower;
  return ALLOWED_SET.has(mime) ? mime : null;
}

/** Match a base64 data URL and pick out its mime + payload. Non-base64 data:
 *  URLs (e.g. `data:image/svg+xml,<svg>...`) do NOT match, so they never
 *  reach the whitelist check. `[\s\S]` instead of `.` with the `s` flag so
 *  the regex compiles under the project's ES5 TS target but still accepts
 *  any accidentally line-wrapped base64 payload. */
const DATA_URL_RE = /^data:([^;,]+);base64,([\s\S]*)$/;

export interface ParsedAvatarDataUrl {
  mime: string;         // normalised, from AVATAR_ALLOWED_IMAGE_TYPES
  base64: string;       // payload after the comma
}

/** Parse a stored data URL and return the normalised mime + payload when it
 *  is an allowed raster image. Returns null otherwise — callers treat that
 *  as "not an avatar we can serve" (404 from the endpoint, rejected at
 *  upload). */
export function parseAvatarDataUrl(url: string): ParsedAvatarDataUrl | null {
  const m = DATA_URL_RE.exec(url);
  if (!m) return null;
  const mime = normalizeAvatarMime(m[1]);
  if (!mime) return null;
  return { mime, base64: m[2] };
}

/** True when the supplied string is either empty/null (no picture), an
 *  external http(s) URL, or an allowed base-64 data URL. Used by upload
 *  handlers before writing to the DB — anything else is rejected with 400. */
export function isAcceptableAvatarUploadValue(value: unknown): boolean {
  if (value == null || value === '') return true;
  if (typeof value !== 'string') return false;
  if (/^https?:\/\//.test(value)) return true;
  if (!value.startsWith(DATA_URL_PREFIX)) return false;
  return parseAvatarDataUrl(value) !== null;
}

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
