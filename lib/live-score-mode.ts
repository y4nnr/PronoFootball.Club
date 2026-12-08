import { prisma } from './prisma';

/**
 * Normalize a team name for fuzzy matching against the external API.
 * Handles diacritics, Nordic letters (ø, å, æ) that NFD doesn't decompose,
 * and strips non-alphanumeric so "Bodø/Glimt" and "Bodo/Glimt" collapse to "bodoglimt".
 */
export function normalizeTeamName(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/ø/g, 'o').replace(/å/g, 'a').replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss').replace(/ñ/g, 'n')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Tokenize a team name for word-level matching. Returns normalized ≥3-char tokens.
 * Used as a weaker-than-substring fallback — "Bayern Munich" vs "Bayern München"
 * share the token "bayern" so they match, while "Munich"→"munich" and "München"→"munchen"
 * aren't substrings of each other. 2-char tokens like "FC"/"FK"/"AC" are dropped so
 * common suffixes don't drive matches on their own; the opponent's token has to also hit.
 */
export function tokenizeTeamName(s: string): string[] {
  return s
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/ø/g, 'o').replace(/å/g, 'a').replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss').replace(/ñ/g, 'n')
    .split(/[^a-z0-9]+/)
    .filter(t => t.length >= 3);
}

/**
 * Three-tier similarity score between one of our team names and an API team name:
 *   3 — exact match after normalization
 *   2 — one is a substring of the other after normalization
 *   1 — share at least one ≥3-char token (handles "Bayern Munich" vs "Bayern München",
 *       "Slavia Prague" vs "Slavia Praha", "Sabah FK" vs "Sabah FA")
 *   0 — no overlap
 */
export function scoreTeamMatch(dbName: string, apiName: string): number {
  const d = normalizeTeamName(dbName);
  const a = normalizeTeamName(apiName);
  if (!d || !a) return 0;
  if (d === a) return 3;
  if (d.includes(a) || a.includes(d)) return 2;
  const dTok = new Set(tokenizeTeamName(dbName));
  for (const t of tokenizeTeamName(apiName)) if (dTok.has(t)) return 1;
  return 0;
}

/**
 * Reject fixtures that cannot plausibly be our senior-first-team match, regardless of
 * how well the names score. Youth, reserve and women's teams can share almost every
 * token with the senior side ("Bayern München U19" vs "Bayern Munich") and will tie
 * or beat the right fixture on name alone. See the 2026-12-08 Bayern/Slavia Praha
 * incident where fixture 1637401 (UEFA Youth League, 15:00 UTC) was picked over
 * 1635633 (UEFA Champions League, 20:00 UTC).
 *
 * The check runs on the raw API strings (before `normalizeTeamName` strips non-alnum
 * characters) so the U-level markers, " II"/" B" suffixes and "(W)" tags are visible.
 */
export function isYouthReserveOrWomenFixture(fixture: {
  teams?: { home?: { name?: string } | null; away?: { name?: string } | null } | null;
  league?: { name?: string } | null;
}): boolean {
  const homeName = fixture?.teams?.home?.name ?? '';
  const awayName = fixture?.teams?.away?.name ?? '';
  const leagueName = fixture?.league?.name ?? '';

  // Youth age-group markers: U17, U18, U19, U20, U21, U23, U-19, "Sub 20", etc.
  // Reserve markers: trailing " II" or " B" (word-boundary end).
  // Women markers: "Women", "Féminin(e)", "Femenino", or trailing " W" / " (W)".
  const teamLooksExcluded = (n: string): boolean =>
    /\bU-?(1[6-9]|2[0-3])\b/i.test(n) ||
    /\bSub-?\d{2}\b/i.test(n) ||
    /\s(II|B)$/.test(n) ||
    /\b(women|wom|femenin[eo]?|femenino|femminile|damen)\b/i.test(n) ||
    /\s(?:\(W\)|W)$/.test(n) ||
    /\breserves?\b/i.test(n) ||
    /\bacademy\b/i.test(n);

  const leagueLooksExcluded = (n: string): boolean =>
    /\byouth\b/i.test(n) ||
    /\bU-?(1[6-9]|2[0-3])\b/i.test(n) ||
    /\b(women|femenin[eo]?|femenino|femminile|damen)\b/i.test(n) ||
    /\breserves?\b/i.test(n) ||
    /\bacademy\b/i.test(n);

  return teamLooksExcluded(homeName) || teamLooksExcluded(awayName) || leagueLooksExcluded(leagueName);
}

export type ApiFixtureLike = {
  fixture: { id: number | string; date: string };
  league?: { id?: number; name?: string } | null;
  teams: {
    home: { name: string } | null;
    away: { name: string } | null;
  };
};

export type FixturePick = {
  fixtureId: string;
  score: number;
  deltaMinutes: number;
};

/**
 * Pick the API fixture that best matches our game, or `null` when nothing passes
 * every guard — better unmatched than wrong (the 2026-12-08 Bayern/Slavia bug: an
 * unmatched game is caught on the next retry or by an admin, a wrong match marks
 * the game FINISHED with a bogus score and settles 9 bets.)
 *
 * Guards applied, in order:
 *  (1) drop youth / reserve / women fixtures (team or league name flags it);
 *  (2) drop fixtures whose kickoff differs from ours by > `maxDeltaMinutes` (default 120);
 *  (3) both home AND away teams must score > 0 against ours;
 *  (4) rank by (score DESC, |Δkickoff| ASC); if the top two tie on BOTH, return null.
 *
 * The caller still enforces the "no two of our games point to the same fixture" cross-game
 * collision guard — this helper only looks at one of our games at a time.
 */
export function pickBestFixture(
  game: { date: Date; homeTeam: string; awayTeam: string },
  fixtures: ReadonlyArray<ApiFixtureLike | null | undefined>,
  opts?: { maxDeltaMinutes?: number }
): FixturePick | null {
  const maxDelta = opts?.maxDeltaMinutes ?? 120;
  const gameMs = game.date.getTime();

  const candidates: Array<{ fx: ApiFixtureLike; score: number; deltaMinutes: number }> = [];
  for (const f of fixtures) {
    if (!f || !f.fixture || !f.teams) continue;
    if (isYouthReserveOrWomenFixture(f)) continue;

    const fxMs = new Date(f.fixture.date).getTime();
    if (!Number.isFinite(fxMs)) continue;
    const deltaMinutes = Math.abs(fxMs - gameMs) / 60_000;
    if (deltaMinutes > maxDelta) continue;

    const homeScore = scoreTeamMatch(game.homeTeam, f.teams.home?.name ?? '');
    const awayScore = scoreTeamMatch(game.awayTeam, f.teams.away?.name ?? '');
    if (homeScore === 0 || awayScore === 0) continue;

    candidates.push({ fx: f, score: homeScore + awayScore, deltaMinutes });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score || a.deltaMinutes - b.deltaMinutes);
  const best = candidates[0];
  const runner = candidates[1];
  if (runner && runner.score === best.score && runner.deltaMinutes === best.deltaMinutes) {
    return null;
  }
  return {
    fixtureId: String(best.fx.fixture.id),
    score: best.score,
    deltaMinutes: best.deltaMinutes,
  };
}

/**
 * Live-score polling mode.
 *
 *   LIVE        — poll every 20s (as fast as the cron fires). Updates scores, elapsed minute,
 *                 status transitions in real time. Expensive on the external API quota.
 *   FINAL_ONLY  — poll each game only around its scheduled end so we catch the FINAL score with
 *                 the minimum number of API calls. Two-tier schedule:
 *                   • T1 = kickoff + 110 min  → catches FT and most ET endings
 *                   • T2 = kickoff + 150 min  → catches penalties and late ET
 *                 Rugby (no live elapsed minute from the feed) uses T1=100 / T2=120.
 */
export type LiveScoreMode = 'LIVE' | 'FINAL_ONLY';

export const LIVE_SCORE_MODE_KEY = 'liveScoreMode';

/** Read the current mode. Defaults to FINAL_ONLY if nothing is set. */
export async function getLiveScoreMode(): Promise<LiveScoreMode> {
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: LIVE_SCORE_MODE_KEY } });
    if (row?.value === 'LIVE') return 'LIVE';
    return 'FINAL_ONLY';
  } catch (e) {
    // If the AppSetting table doesn't exist yet (first deploy race), default conservative.
    console.warn('[live-score-mode] fallback to FINAL_ONLY due to error:', e);
    return 'FINAL_ONLY';
  }
}

export async function setLiveScoreMode(mode: LiveScoreMode): Promise<void> {
  await prisma.appSetting.upsert({
    where: { key: LIVE_SCORE_MODE_KEY },
    create: { key: LIVE_SCORE_MODE_KEY, value: mode },
    update: { value: mode },
  });
}

/**
 * In FINAL_ONLY mode, decide whether this game is in a polling window right now.
 * Returns `true` if the external API should be queried for this game on the current tick,
 * `false` to skip.
 *
 * We use `game.lastSyncAt` as a cheap "did we poll already in this window?" marker, combined
 * with the current time to determine which of the 4 scheduled polls (football) or 2 (rugby)
 * windows we're in. Each window opens once and the per-game rate-limit prevents repeat polls
 * within the same window.
 *
 * Football cadence (per game, 4 polls total):
 *   P1 kickoff + 95 min  — catches most FT finishes
 *   P2 kickoff + 105 min — late FT + games entering ET
 *   P3 kickoff + 125 min — ET winners
 *   P4 kickoff + 140 min — penalty shootouts
 *
 * Rugby cadence (per game, 2 polls total):
 *   P1 kickoff + 100 min
 *   P2 kickoff + 120 min
 *
 * Hard cap: if a game is still LIVE at kickoff + 240 min we stop polling (abandoned / data error).
 */
const FOOTBALL_POLL_MINUTES = [95, 105, 125, 140] as const;
const RUGBY_POLL_MINUTES = [100, 120] as const;
const HARD_CAP_MINUTES = 240;
const MIN_POLL_SPACING_MINUTES = 8; // between polls on the same game

export function shouldPollForFinalScore(
  game: { date: Date; status: string; lastSyncAt: Date | null },
  sportType: 'FOOTBALL' | 'RUGBY',
  now: Date = new Date()
): boolean {
  if (game.status !== 'UPCOMING' && game.status !== 'LIVE') return false;

  const minutesSinceKickoff = (now.getTime() - game.date.getTime()) / 60_000;
  if (minutesSinceKickoff < 0) return false;
  if (minutesSinceKickoff > HARD_CAP_MINUTES) return false;

  const windows = sportType === 'RUGBY' ? RUGBY_POLL_MINUTES : FOOTBALL_POLL_MINUTES;

  // Find the latest poll window we've crossed; return true only if that window hasn't been
  // polled yet (based on lastSyncAt being older than the window's open time).
  let activeWindow: number | null = null;
  for (const w of windows) {
    if (minutesSinceKickoff >= w) activeWindow = w;
  }
  if (activeWindow === null) return false;

  const windowOpenTime = new Date(game.date.getTime() + activeWindow * 60_000);
  // Already polled during this window → skip.
  if (game.lastSyncAt && game.lastSyncAt >= windowOpenTime) return false;

  // Minimum spacing between any two polls on the same game.
  if (game.lastSyncAt) {
    const minutesSinceLastSync = (now.getTime() - game.lastSyncAt.getTime()) / 60_000;
    if (minutesSinceLastSync < MIN_POLL_SPACING_MINUTES) return false;
  }

  return true;
}
