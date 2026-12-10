import { NextApiRequest, NextApiResponse } from 'next';
import { prisma } from '../../../lib/prisma';
import { parseAvatarDataUrl } from '../../../lib/avatar';

/**
 * Serves a user's profile picture — the single place where the inlined
 * `data:` bytes from `User.profilePictureUrl` leave the database. Every other
 * endpoint returns a short URL pointing here (see `lib/avatar.ts`) so JSON
 * payloads stay small.
 *
 *   - data: URL   → only when the mime-type is image/jpeg|png|webp|gif
 *                   (see `parseAvatarDataUrl`). Anything else — including
 *                   `image/svg+xml`, `text/html`, non-base64 data: URLs —
 *                   returns 404 so a malicious upload can never be served
 *                   as same-origin executable content. On success: image
 *                   bytes, 24-hour public cache, ETag keyed on `updatedAt`,
 *                   nosniff + locked-down CSP for defence in depth.
 *                   If-None-Match → 304.
 *   - http(s) URL → 302 redirect to the external URL (also cached 24 h).
 *   - no URL / user not found → 404. The UI already falls back to DiceBear
 *                   or initials, so no further handling is needed.
 *
 * This endpoint is intentionally UN-authenticated: avatars are already public
 * in the UI (shown to every logged-in viewer), and gating this would keep
 * the browser from caching them across tabs/windows.
 */

const ONE_DAY = 60 * 60 * 24;
// Defence-in-depth headers served alongside every 200. `nosniff` stops the
// browser from guessing a different Content-Type; the CSP keeps a serialised
// raster image from doing anything active even if it is somehow parsed as
// HTML; `inline` is explicit so no download prompt ever happens.
const IMAGE_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Content-Disposition': 'inline',
} as const;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).end();
    return;
  }

  const { userId } = req.query;
  if (typeof userId !== 'string' || userId.length === 0) {
    res.status(400).end();
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { profilePictureUrl: true, updatedAt: true },
    });
    if (!user || !user.profilePictureUrl) {
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.status(404).end();
      return;
    }

    const url = user.profilePictureUrl;
    if (/^https?:\/\//.test(url)) {
      res.setHeader('Cache-Control', `public, max-age=${ONE_DAY}`);
      res.redirect(302, url);
      return;
    }

    const parsed = parseAvatarDataUrl(url);
    if (!parsed) {
      // Unknown or disallowed format (SVG, HTML, a non-base64 data: URL, …).
      // Don't leak what the stored value is — look like "no avatar".
      res.status(404).end();
      return;
    }
    const buf = Buffer.from(parsed.base64, 'base64');

    // ETag keyed on updatedAt so an avatar change invalidates caches naturally.
    // Use res.end(buf) rather than res.send(buf) because Next's send() path
    // overwrites the ETag with a body-hash of its own, which breaks keying on
    // updatedAt — a new upload would then still match the old hash until the
    // bytes actually change.
    const etag = `"${user.updatedAt.getTime()}"`;
    const inm = req.headers['if-none-match'];
    if (inm && inm === etag) {
      res.writeHead(304, {
        ETag: etag,
        'Cache-Control': `public, max-age=${ONE_DAY}`,
        ...IMAGE_SECURITY_HEADERS,
      });
      res.end();
      return;
    }

    res.writeHead(200, {
      'Content-Type': parsed.mime,
      'Content-Length': String(buf.length),
      ETag: etag,
      'Cache-Control': `public, max-age=${ONE_DAY}`,
      ...IMAGE_SECURITY_HEADERS,
    });
    res.end(buf);
  } catch (error) {
    console.error('Error serving avatar:', error);
    res.status(500).end();
  }
}
