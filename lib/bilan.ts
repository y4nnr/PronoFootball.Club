/**
 * "Le Bilan <year>" — Spotify-Wrapped-style end-of-year story.
 *
 * Side-effect-free computation module. The API endpoint
 * (`pages/api/bilan/[year].ts`) collects the input data from Prisma for
 * `year-01-01 <= game.date < (year+1)-01-01`, FINISHED games only,
 * placeholder teams excluded, and hands it to `computeBilan`.
 *
 * Scope rules (same as in `build_data.py`):
 *   - Awards and raw-year records are FOOTBALL only. Rugby is in the
 *     competitions list and its podium (Six Nations) so the story keeps
 *     feeling complete, but the "Ballon d'Or", "meilleure journée",
 *     awards, etc. would be meaningless on tiny 15-game samples.
 *   - Per-game points come from `Bet.points` (3 exact / 1 outcome / 0
 *     otherwise for football). Final-winner bonuses (+5) are already baked
 *     into `Bet.points` by `lib/award-final-winner-points.ts`, so competition
 *     podiums here match "Historique des Compétitions".
 */

import { outcomeFromScore, dayKey, type RecordsInputGame, type RecordsInputBet } from './records';

// ---------- Input shapes --------------------------------------------------

export type SportType = 'FOOTBALL' | 'RUGBY';

export interface BilanInputCompetition {
  id: string;
  name: string;
  status: string;                 // 'COMPLETED' | 'ACTIVE' | 'UPCOMING'…
  sportType: SportType;
  logo: string | null;
  startDate: Date;
  endDate: Date;
  finalWinnerEnabled?: boolean;
}

export interface BilanInputGame extends RecordsInputGame {
  sportType: SportType;
  homeTeamName: string;
  homeTeamLogo: string | null;
  awayTeamName: string;
  awayTeamLogo: string | null;
}

export interface BilanInputBet extends RecordsInputBet {
  createdAt: Date;
}

export interface BilanInputCompetitionUser {
  userId: string;
  competitionId: string;
}

export interface BilanInputUser {
  id: string;
  name: string;
  profilePictureUrl: string | null;
}

export interface BilanInput {
  year: number;
  users: ReadonlyArray<BilanInputUser>;
  competitions: ReadonlyArray<BilanInputCompetition>;
  /** All games the caller wants in scope. Podiums use every game of a
   *  competition that is relevant to the year (a competition that spans two
   *  calendar years ends in the year, so its podium totals all of its games,
   *  not only the year-end slice). Every other stat filters internally to
   *  `year-01-01 <= date < (year+1)-01-01`. */
  games: ReadonlyArray<BilanInputGame>;
  bets: ReadonlyArray<BilanInputBet>;
  competitionUsers: ReadonlyArray<BilanInputCompetitionUser>;
}

// ---------- Output shapes -------------------------------------------------

export interface PersonRef {
  userId: string;
  userName: string;
  profilePictureUrl: string | null;
}

export interface CompetitionRef {
  id: string;
  name: string;
  logo: string | null;
  sportType: SportType;
}

export interface YearNumbers {
  matches: number;        // all sports
  footballMatches: number; // football only — denominator for score-finals
  bets: number;
  points: number;
  toopils: number;
}

export interface PodiumEntry extends PersonRef {
  position: number;    // 1, 2 or 3 (ties share a position — more than one may land on each)
  points: number;
  exactScores: number;
}

export interface CompetitionPodium {
  competition: CompetitionRef;
  status: 'COMPLETED' | 'IN_PROGRESS';
  startDate: string;
  endDate: string;
  entries: PodiumEntry[];       // at most top 3 positions, with ties
  tieNote?: string;             // short note when positions share ground
}

export interface PlayerPoints extends PersonRef {
  points: number;
  toopils: number;
  rank: number;                   // 1..N, ties share rank (Ballon d'Or)
}

export interface BigDay extends PersonRef {
  date: string;                 // yyyy-mm-dd
  points: number;
  gamesCount: number;           // games the player bet on that day
  rank: number;                 // 1..N, ties share rank
  competitionName: string;
  competitionLogo: string | null;
}

export interface BestDayAverage extends PersonRef {
  date: string;
  points: number;
  gamesCount: number;
  average: number;              // points / gamesCount
  rank: number;                 // 1..N, ties share rank
  competitionName: string;
  competitionLogo: string | null;
}

export interface FestivalGame {
  homeTeamName: string;
  homeTeamLogo: string | null;
  awayTeamName: string;
  awayTeamLogo: string | null;
  homeScore: number;
  awayScore: number;
  date: string;
  competitionName: string;
}

export interface ScoreCount {
  home: number;
  away: number;
  label: string;                 // "2-1"
  count: number;
  rank: number;                  // 1..N, ties share rank
}

export interface AwardNominee extends PersonRef {
  value: string;                 // human-readable number ("451 pronos", "1,83 buts/match"…)
  rank: number;                  // 1..N (ties share rank)
  numericValue: number;          // raw sort key (for the UI to reveal in order)
  /** Longer, final-state value that replaces `value` on the award hero view
   *  only. Pre-reveal grid and the count-up frame use the simpler `value`
   *  (so the shared-rate counter can still parse its leading number). Set
   *  when the hero wants richer phrasing — e.g. "2 j 4 h avant" instead of
   *  "52 h avant" on Le Prévoyant. */
  valueLong?: string;
  /** Award-specific match context. Currently only populated for 'prono-fou'
   *  so the UI can render the actual game the bet was on (and the final
   *  score) under the winner. Undefined on every other award. */
  match?: AwardMatchContext;
  /** Award-specific competition list, rendered as [logo] shortName lines on
   *  the winner hero only. Currently populated for the position awards
   *  ('dauphin' and 'podium' = 2nd and 3rd places on the year), where a
   *  flat concatenated string wrapped messily on narrow screens. */
  competitionList?: CompetitionRef[];
}

export interface AwardMatchContext {
  homeTeamName: string;
  homeTeamLogo: string | null;
  awayTeamName: string;
  awayTeamLogo: string | null;
  homeScore: number;             // final score — what actually happened
  awayScore: number;
  betScore: string;              // e.g. "7-0" — what the user predicted
  date: string;                  // yyyy-mm-dd
  competitionName: string;
  competitionLogo: string | null;
}

export interface Award {
  id: string;
  emoji: string;
  title: string;
  description: string;
  winners: number;               // usually 1, sometimes 2 for co-winners
  nominees: AwardNominee[];      // top 4 (with ties → may be more)
}

export interface PersonalBilan {
  userId: string;
  userName: string;
  profilePictureUrl: string | null;
  points: number;
  rank: number;
  totalPlayers: number;
  toopils: number;
  bestDay: { date: string; points: number; gamesCount: number } | null;
  awardsWon: string[];           // award titles where the viewer is a winner
  awardNominations: string[];    // award titles where the viewer is a nominee but not a winner
}

export interface NextGame {
  date: string;                        // ISO 8601 UTC, so the client can render Europe/Paris
  // Competition shown only when every upcoming game on that same Paris day
  // belongs to the same competition; otherwise null so the outro stays
  // honest about there being several comps that day.
  competitionName: string | null;
  competitionLogo: string | null;
}

export interface BilanOutput {
  year: number;
  generatedAt: string;
  numbers: YearNumbers;
  competitions: CompetitionRef[];
  podiums: CompetitionPodium[];         // completed-in-year, chronological
  inProgressPodium: CompetitionPodium | null; // latest "en cours" comp with games in year
  kingOfYear: PlayerPoints[];           // top 3 players by year points
  mostPointsInADay: BigDay[];           // top 1 + up to 3 runners (ties share rank)
  bestDayAverage: BestDayAverage[];     // top 3 (ties)
  festival: FestivalGame[];             // top 2 highest-scoring games
  nobodyRightCount: number;             // games where nobody got the result (or a toopil)
  nobodyRightGames: FestivalGame[];     // all of them, for the flying-chips animation
  topBetScores: ScoreCount[];           // most predicted scores (top 4)
  topActualScores: ScoreCount[];        // most frequent final scores (top 4)
  awards: Award[];                      // the 13 awards in the order from build_data.py
  personals: Record<string, PersonalBilan>; // keyed by userId
  /** Earliest UPCOMING game with date > now(), across all competitions. Used
   *  by the outro slide ("Rendez-vous le …"). Populated by the API route at
   *  request time rather than by computeBilan, so the heavy bilan cache
   *  doesn't freeze it. Null when there's nothing upcoming. */
  nextGame?: NextGame | null;
}

// ---------- Helpers -------------------------------------------------------

function fmtNumberFr(n: number, digits: number): string {
  return n.toFixed(digits).replace('.', ',');
}

function topNWithTies<T extends { _key: number }>(
  items: T[],
  cmpDesc: (a: T, b: T) => number,
  n: number,
): Array<T & { rank: number }> {
  const sorted = items.slice().sort(cmpDesc);
  const out: Array<T & { rank: number }> = [];
  let rank = 0;
  let placed = 0;
  let lastKey: number | null = null;
  for (const item of sorted) {
    if (lastKey === null || item._key !== lastKey) {
      rank = placed + 1;
    }
    if (rank > n) break;
    out.push(Object.assign({}, item, { rank }));
    placed++;
    lastKey = item._key;
  }
  return out;
}

// Assign 1..N ranks to a sorted-by-count row set, with ties (equal counts)
// sharing the previous rank. Input is expected to already be sorted desc by
// count; we only compute rank numbers here.
function rankByCount<R extends { home: number; away: number; count: number }>(sorted: R[]): ScoreCount[] {
  const out: ScoreCount[] = [];
  let rank = 0;
  let lastCount: number | null = null;
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i];
    if (lastCount === null || r.count !== lastCount) rank = i + 1;
    lastCount = r.count;
    out.push({
      home: r.home, away: r.away,
      label: `${r.home}-${r.away}`,
      count: r.count,
      rank,
    });
  }
  return out;
}

function userRef(u: BilanInputUser | undefined, id: string): PersonRef {
  return {
    userId: id,
    userName: u?.name ?? 'Inconnu',
    profilePictureUrl: u?.profilePictureUrl ?? null,
  };
}

function compRef(c: BilanInputCompetition): CompetitionRef {
  return { id: c.id, name: c.name, logo: c.logo, sportType: c.sportType };
}

/** Standings for one competition — same tie-break chain as
 *  `lib/classement.ts.computeStandingsAtDate`, so the podium shown here
 *  matches "Historique des Compétitions" and awards that count podium
 *  positions (Éternel Dauphin, Abonné au podium) read from the exact same
 *  numbers. Ties share position (1, 1, 3, …). Chain:
 *    totalPoints desc → exactScores desc → shooters asc →
 *    (completed only) totalScoreDifference asc.
 *  `totalScoreDifference` = sum over the user's bets of
 *  |score1 - homeScore| + |score2 - awayScore|. */
function standingsFor(
  compId: string,
  games: ReadonlyArray<BilanInputGame>,
  bets: ReadonlyArray<BilanInputBet>,
  users: ReadonlyArray<BilanInputUser>,
  competitionUsers: ReadonlyArray<BilanInputCompetitionUser>,
  completed: boolean,
): PodiumEntry[] {
  const userById = new Map(users.map(u => [u.id, u]));
  const gameById = new Map<string, BilanInputGame>();
  for (const g of games) gameById.set(g.id, g);
  type S = {
    userId: string; totalPoints: number; exactScores: number;
    shooters: number; totalScoreDifference: number;
  };
  const stats = new Map<string, S>();
  for (const cu of competitionUsers) {
    if (cu.competitionId !== compId) continue;
    stats.set(cu.userId, {
      userId: cu.userId, totalPoints: 0, exactScores: 0,
      shooters: 0, totalScoreDifference: 0,
    });
  }
  const betCount = new Map<string, number>();
  for (const b of bets) {
    const g = gameById.get(b.gameId);
    if (!g) continue;
    const s = stats.get(b.userId);
    if (!s) continue;
    s.totalPoints += b.points;
    // Exact must be derived from the score, not from b.points — the
    // final-winner +5 bonus (lib/award-final-winner-points.ts) inflates
    // points on the trophy game and would otherwise count a wrong-score
    // bet as "exact" (or miss an exact that already carries the bonus).
    if (b.score1 === g.homeScore && b.score2 === g.awayScore) s.exactScores += 1;
    s.totalScoreDifference +=
      Math.abs(b.score1 - g.homeScore) + Math.abs(b.score2 - g.awayScore);
    betCount.set(b.userId, (betCount.get(b.userId) ?? 0) + 1);
  }
  const totalGames = games.length;
  const arr = Array.from(stats.values()).map(s => ({
    ...s,
    shooters: totalGames - (betCount.get(s.userId) ?? 0),
  }));
  arr.sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.exactScores !== a.exactScores) return b.exactScores - a.exactScores;
    if (a.shooters !== b.shooters) return a.shooters - b.shooters;
    if (completed) return a.totalScoreDifference - b.totalScoreDifference;
    return 0;
  });
  const out: PodiumEntry[] = [];
  let pos = 0;
  let lastKey = '';
  for (let i = 0; i < arr.length; i++) {
    const r = arr[i];
    const key = completed
      ? `${r.totalPoints}|${r.exactScores}|${r.shooters}|${r.totalScoreDifference}`
      : `${r.totalPoints}|${r.exactScores}|${r.shooters}`;
    if (key !== lastKey) {
      pos = i + 1;
      lastKey = key;
    }
    if (pos > 3) break;
    out.push({
      ...userRef(userById.get(r.userId), r.userId),
      position: pos,
      points: r.totalPoints,
      exactScores: r.exactScores,
    });
  }
  return out;
}

// ---------- Main entry ----------------------------------------------------

export function computeBilan(input: BilanInput): BilanOutput {
  const { year, users, competitions, games, bets, competitionUsers } = input;
  const userById = new Map(users.map(u => [u.id, u]));
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const yearEnd = new Date(Date.UTC(year + 1, 0, 1));

  // Every stat BUT podiums filters to the year — podiums take the whole
  // competition's games (a competition spanning two calendar years ends in
  // the year, so its podium totals all of its games).
  const inYear = (g: BilanInputGame) => g.date >= yearStart && g.date < yearEnd;
  const yearGames = games.filter(inYear);
  const yearFootballGames = yearGames.filter(g => g.sportType === 'FOOTBALL');
  const yearGameIds = new Set(yearGames.map(g => g.id));
  const footballGameIds = new Set(yearFootballGames.map(g => g.id));
  const yearBets = bets.filter(b => yearGameIds.has(b.gameId));
  const footballBets = bets.filter(b => footballGameIds.has(b.gameId));

  const gameById = new Map(games.map(g => [g.id, g]));
  // betsByGame restricted to year football games (awards look up bets per game
  // via this map). Podium standings use the full `bets` array directly.
  const betsByGame = new Map<string, BilanInputBet[]>();
  for (const b of footballBets) {
    const list = betsByGame.get(b.gameId);
    if (list) list.push(b);
    else betsByGame.set(b.gameId, [b]);
  }

  // -------- Numbers ------------------------------------------------------
  // Matches / bets / points cover EVERY in-year game across the competitions
  // shown on the "4 compétitions" slide (so rugby's Six Nations contributes
  // too). Toopils stay football-only — a rugby "toopil" is a different beast
  // (any-draw bets rarely match huge rugby score lines), and the slide says
  // "un toopil = un score exact [football]".
  const numbers: YearNumbers = {
    matches: yearGames.length,
    footballMatches: yearFootballGames.length,
    bets: yearBets.length,
    points: yearBets.reduce((s, b) => s + b.points, 0),
    // Score-based (final-winner +5 bonus doesn't make a bet "exact").
    toopils: footballBets.filter(b => {
      const g = gameById.get(b.gameId);
      return !!g && b.score1 === g.homeScore && b.score2 === g.awayScore;
    }).length,
  };

  // -------- Competitions list (chronological; includes rugby) ------------
  // A competition is "in the year" when at least one of its games is in the
  // year — the caller already filters games to the year so this list is
  // derived rather than inferred from startDate/endDate (keeps dev DB tidy).
  const compIdsWithYearGames = new Set(yearGames.map(g => g.competitionId));
  const yearCompetitions = competitions
    .filter(c => compIdsWithYearGames.has(c.id))
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime());

  // startDate/endDate on the podium is what the UI shows under the title.
  // Prefer the actual first/last kickoff of the competition — the stored
  // c.startDate / c.endDate on Competition is a planning date that is often
  // a day or two off the real schedule. Fall back to the competition's own
  // dates only when no game records survive for it.
  const rangeFromGames = (allCompGames: typeof games, fallbackStart: Date, fallbackEnd: Date) => {
    if (allCompGames.length === 0) return { start: fallbackStart, end: fallbackEnd };
    let min = allCompGames[0].date;
    let max = allCompGames[0].date;
    for (const g of allCompGames) {
      if (g.date < min) min = g.date;
      if (g.date > max) max = g.date;
    }
    return { start: min, end: max };
  };

  // -------- Podiums for completed comps in year --------------------------
  // "Completed in year" means: COMPLETED status AND endDate falls in the year.
  // Totals cover every game of the competition (so a comp spanning two years
  // still shows its full standings), matching "Historique des Compétitions".
  const podiums: CompetitionPodium[] = [];
  for (const c of yearCompetitions) {
    const inYearEnd = c.endDate >= yearStart && c.endDate < yearEnd;
    if (!inYearEnd) continue;
    if (c.status !== 'COMPLETED') continue;
    const compGames = games.filter(g => g.competitionId === c.id);
    const entries = standingsFor(c.id, compGames, bets, users, competitionUsers, true);
    const range = rangeFromGames(compGames, c.startDate, c.endDate);
    podiums.push({
      competition: compRef(c),
      status: 'COMPLETED',
      startDate: range.start.toISOString(),
      endDate: range.end.toISOString(),
      entries,
    });
  }

  // -------- In-progress competition podium (end of year snapshot) --------
  // An ACTIVE football competition that has games in the year. If there are
  // several, take the one with the latest startDate (most recent season).
  const activeComps = yearCompetitions
    .filter(c => c.status !== 'COMPLETED' && c.sportType === 'FOOTBALL')
    .sort((a, b) => b.startDate.getTime() - a.startDate.getTime());
  let inProgressPodium: CompetitionPodium | null = null;
  if (activeComps.length > 0) {
    const c = activeComps[0];
    const compGames = games.filter(g => g.competitionId === c.id && g.date < yearEnd);
    const entries = standingsFor(c.id, compGames, bets, users, competitionUsers, false);
    // For in-progress, the UI only shows the "Depuis le <startDate>" — but
    // we still populate endDate for consistency.
    const range = rangeFromGames(compGames, c.startDate, c.endDate);
    inProgressPodium = {
      competition: compRef(c),
      status: 'IN_PROGRESS',
      startDate: range.start.toISOString(),
      endDate: range.end.toISOString(),
      entries,
    };
  }

  // Score-based helpers: don't trust b.points for correctness because the
  // final-winner +5 bonus (lib/award-final-winner-points.ts) inflates
  // points on the trophy game. Exact = score matches; rightResult = same
  // outcome sign (W/D/L). Point totals still use b.points.
  const isExact = (b: BilanInputBet, g: BilanInputGame) =>
    b.score1 === g.homeScore && b.score2 === g.awayScore;
  const isRightResult = (b: BilanInputBet, g: BilanInputGame) =>
    Math.sign(b.score1 - b.score2) === Math.sign(g.homeScore - g.awayScore);

  // -------- Roi de l'année (football only, year scope) -------------------
  const pointsByUser = new Map<string, { points: number; toopils: number }>();
  for (const b of footballBets) {
    const g = gameById.get(b.gameId);
    const s = pointsByUser.get(b.userId) ?? { points: 0, toopils: 0 };
    s.points += b.points;
    if (g && isExact(b, g)) s.toopils += 1;
    pointsByUser.set(b.userId, s);
  }
  const rawKings = Array.from(pointsByUser.entries()).map(([userId, s]) => ({
    userId,
    _key: s.points,
    points: s.points,
    toopils: s.toopils,
  }));
  const kingOfYear: PlayerPoints[] = topNWithTies(rawKings, (a, b) => b.points - a.points, 3).map(
    r => ({
      ...userRef(userById.get(r.userId), r.userId),
      points: r.points,
      toopils: r.toopils,
      rank: r.rank,
    }),
  );

  // -------- Day aggregation (per user per day, football only) ------------
  type DayAgg = {
    userId: string;
    competitionId: string;
    dateKey: string;
    points: number;
    gamesCount: number;    // bets placed that day (= games bet on)
    exactScores: number;
  };
  // Day bucketing in Europe/Paris, not UTC. A kickoff at 23:00 UTC is
  // 00:00/01:00 Paris, so UTC bucketing splits a Paris matchday in two —
  // the World Cup 22:00-23:59 UTC kickoffs were spread across two days
  // under the old scheme.
  const parisDayKey = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Paris',
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(d);
  const dayAggs = new Map<string, DayAgg>();
  for (const b of footballBets) {
    const g = gameById.get(b.gameId);
    if (!g) continue;
    const dk = parisDayKey(g.date);
    const key = `${b.userId}|${g.competitionId}|${dk}`;
    let agg = dayAggs.get(key);
    if (!agg) {
      agg = {
        userId: b.userId,
        competitionId: g.competitionId,
        dateKey: dk,
        points: 0,
        gamesCount: 0,
        exactScores: 0,
      };
      dayAggs.set(key, agg);
    }
    agg.points += b.points;
    agg.gamesCount += 1;
    if (isExact(b, g)) agg.exactScores += 1;
  }
  const dayAggList = Array.from(dayAggs.values());

  const compById = new Map(competitions.map(c => [c.id, c]));

  // -------- Most points in a day (top 1 + 3 runners, ties share rank) ----
  // Returns up to 4 entries so the slide can show winner + rows 2–3–4,
  // matching La meilleure journée's template.
  const mostPointsInADay: BigDay[] = topNWithTies(
    dayAggList.map(a => ({ ...a, _key: a.points })),
    // Points desc, then fewer matchs wins (= better average, which is a
    // more impressive day), then older date to stay deterministic.
    (a, b) => b.points - a.points || a.gamesCount - b.gamesCount || a.dateKey.localeCompare(b.dateKey),
    4,
  ).map(a => ({
    ...userRef(userById.get(a.userId), a.userId),
    date: a.dateKey,
    points: a.points,
    gamesCount: a.gamesCount,
    rank: a.rank,
    competitionName: compById.get(a.competitionId)?.name ?? 'Compétition',
    competitionLogo: compById.get(a.competitionId)?.logo ?? null,
  }));

  // -------- Best day average (min 5 games, top 3) ------------------------
  const dayAvgPool = dayAggList
    .filter(a => a.gamesCount >= 5)
    .map(a => ({ ...a, _key: a.points / a.gamesCount, average: a.points / a.gamesCount }));
  const bestDayAverage: BestDayAverage[] = topNWithTies(
    dayAvgPool,
    // Average desc, then more points (= more matches at the same average),
    // then older date to stay deterministic.
    (a, b) => b.average - a.average || b.points - a.points || a.dateKey.localeCompare(b.dateKey),
    4,
  ).map(a => ({
    ...userRef(userById.get(a.userId), a.userId),
    date: a.dateKey,
    points: a.points,
    gamesCount: a.gamesCount,
    average: a.average,
    rank: a.rank,
    competitionName: compById.get(a.competitionId)?.name ?? 'Compétition',
    competitionLogo: compById.get(a.competitionId)?.logo ?? null,
  }));

  // -------- Festival de buts (top 2 highest-scoring football games) ------
  const scored = yearFootballGames
    .map(g => ({ g, tot: g.homeScore + g.awayScore }))
    .sort((a, b) => b.tot - a.tot || a.g.date.getTime() - b.g.date.getTime())
    .slice(0, 2);
  const festival: FestivalGame[] = scored.map(({ g }) => ({
    homeTeamName: g.homeTeamName,
    homeTeamLogo: g.homeTeamLogo,
    awayTeamName: g.awayTeamName,
    awayTeamLogo: g.awayTeamLogo,
    homeScore: g.homeScore,
    awayScore: g.awayScore,
    date: parisDayKey(g.date),
    competitionName: compById.get(g.competitionId)?.name ?? 'Compétition',
  }));

  // -------- Games where nobody got the result ---------------------------
  // Score-based: right result = same outcome sign as the final score. Any
  // exact score is also a right result by definition. A game with zero bets
  // does NOT count — nobody could have been right. The old `b.points === 0`
  // check missed the trophy game, which carries a +5 final-winner bonus
  // on EVERY bet even when the bet is wrong.
  const nobodyRightGames: FestivalGame[] = [];
  for (const g of yearFootballGames) {
    const list = betsByGame.get(g.id);
    if (!list || list.length === 0) continue;
    if (list.every(b => !isRightResult(b, g))) {
      nobodyRightGames.push({
        homeTeamName: g.homeTeamName,
        homeTeamLogo: g.homeTeamLogo,
        awayTeamName: g.awayTeamName,
        awayTeamLogo: g.awayTeamLogo,
        homeScore: g.homeScore,
        awayScore: g.awayScore,
        date: dayKey(g.date),
        competitionName: compById.get(g.competitionId)?.name ?? 'Compétition',
      });
    }
  }
  nobodyRightGames.sort((a, b) => a.date.localeCompare(b.date));

  // -------- Score frequencies --------------------------------------------
  const betScoreCount = new Map<string, { home: number; away: number; count: number }>();
  for (const b of footballBets) {
    const k = `${b.score1}-${b.score2}`;
    const v = betScoreCount.get(k);
    if (v) v.count += 1;
    else betScoreCount.set(k, { home: b.score1, away: b.score2, count: 1 });
  }
  const topBetScores: ScoreCount[] = rankByCount(
    Array.from(betScoreCount.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 4),
  );

  const actualScoreCount = new Map<string, { home: number; away: number; count: number }>();
  for (const g of yearFootballGames) {
    const k = `${g.homeScore}-${g.awayScore}`;
    const v = actualScoreCount.get(k);
    if (v) v.count += 1;
    else actualScoreCount.set(k, { home: g.homeScore, away: g.awayScore, count: 1 });
  }
  const topActualScores: ScoreCount[] = rankByCount(
    Array.from(actualScoreCount.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 4),
  );

  // -------- Awards -------------------------------------------------------
  const awards = computeAwards({
    year,
    users,
    footballBets,
    yearFootballGames,
    gameById,
    betsByGame,
    competitionUsers,
    competitions,
    podiums,
    inProgressPodium,
  });

  // -------- Personal bilan per user --------------------------------------
  const personals: Record<string, PersonalBilan> = {};
  const totalPlayers = pointsByUser.size;
  const ranked = Array.from(pointsByUser.entries())
    .map(([userId, s]) => ({ userId, ...s }))
    .sort((a, b) => b.points - a.points);
  const userRank = new Map<string, number>();
  let lastPts = Number.NaN;
  let rank = 0;
  for (let i = 0; i < ranked.length; i++) {
    if (ranked[i].points !== lastPts) {
      rank = i + 1;
      lastPts = ranked[i].points;
    }
    userRank.set(ranked[i].userId, rank);
  }
  for (const u of users) {
    const s = pointsByUser.get(u.id) ?? { points: 0, toopils: 0 };
    // Best day for this user (football, year): highest daily points, with
    // the same tie-break as the public award (fewer matchs wins = better
    // average, then older date). Keeps the personal slide consistent with
    // the "Le plus de points en une journée" ranking.
    const bestDay = dayAggList
      .filter(a => a.userId === u.id)
      .sort((a, b) => b.points - a.points || a.gamesCount - b.gamesCount || a.dateKey.localeCompare(b.dateKey))[0];
    const awardsWon: string[] = [];
    const awardNominations: string[] = [];
    for (const aw of awards) {
      const nom = aw.nominees.find(n => n.userId === u.id);
      if (!nom) continue;
      if (nom.rank <= aw.winners) awardsWon.push(aw.title);
      else awardNominations.push(aw.title);
    }
    personals[u.id] = {
      userId: u.id,
      userName: u.name,
      profilePictureUrl: u.profilePictureUrl,
      points: s.points,
      rank: userRank.get(u.id) ?? totalPlayers,
      totalPlayers,
      toopils: s.toopils,
      bestDay: bestDay
        ? { date: bestDay.dateKey, points: bestDay.points, gamesCount: bestDay.gamesCount }
        : null,
      awardsWon,
      awardNominations,
    };
  }

  return {
    year,
    generatedAt: new Date().toISOString(),
    numbers,
    competitions: yearCompetitions.map(compRef),
    podiums,
    inProgressPodium,
    kingOfYear,
    mostPointsInADay,
    bestDayAverage,
    festival,
    nobodyRightCount: nobodyRightGames.length,
    nobodyRightGames,
    topBetScores,
    topActualScores,
    awards,
    personals,
  };
}

// ---------- Awards --------------------------------------------------------

interface AwardsCtx {
  year: number;
  users: ReadonlyArray<BilanInputUser>;
  footballBets: BilanInputBet[];
  yearFootballGames: BilanInputGame[];
  gameById: Map<string, BilanInputGame>;
  betsByGame: Map<string, BilanInputBet[]>;
  competitionUsers: ReadonlyArray<BilanInputCompetitionUser>;
  competitions: ReadonlyArray<BilanInputCompetition>;
  podiums: CompetitionPodium[];
  inProgressPodium: CompetitionPodium | null;
}

function computeAwards(ctx: AwardsCtx): Award[] {
  const {
    year, users, footballBets, yearFootballGames, gameById, betsByGame,
    competitionUsers, competitions, podiums, inProgressPodium,
  } = ctx;
  const userById = new Map(users.map(u => [u.id, u]));
  const compById = new Map(competitions.map(c => [c.id, c]));

  // Shared setup: per-user aggregates over the football, year bets.
  type UB = {
    userId: string;
    goalsSum: number;           // sum of (score1+score2)
    betCount: number;
    pointsSum: number;
    correctResults: number;     // score matches outcome sign
    toopils: number;            // score matches exactly
    maxGoalsBet: { tot: number; label: string; diff: number; gameId: string } | null;
    submittedBeforeGame: number;    // bets with createdAt < game.date
    lastHourBets: number;           // bets < 1h before kickoff
    hoursBeforeGame: number[];      // for median
  };
  const map = new Map<string, UB>();
  const ensure = (uid: string): UB => {
    let v = map.get(uid);
    if (!v) {
      v = {
        userId: uid, goalsSum: 0, betCount: 0, pointsSum: 0,
        correctResults: 0, toopils: 0, maxGoalsBet: null,
        submittedBeforeGame: 0, lastHourBets: 0, hoursBeforeGame: [],
      };
      map.set(uid, v);
    }
    return v;
  };
  for (const b of footballBets) {
    const g = gameById.get(b.gameId);
    if (!g) continue;
    const u = ensure(b.userId);
    const tot = b.score1 + b.score2;
    u.goalsSum += tot;
    u.betCount += 1;
    u.pointsSum += b.points;
    // Score-based: don't trust b.points because the final-winner +5 bonus
    // inflates the trophy game's bets.
    const right = Math.sign(b.score1 - b.score2) === Math.sign(g.homeScore - g.awayScore);
    const exact = b.score1 === g.homeScore && b.score2 === g.awayScore;
    if (right) u.correctResults += 1;
    if (exact) u.toopils += 1;
    // Prono-fou candidate: only winning bets count. A high-scoring bet that
    // lost is not a "prono fou", it's just a guess.
    if (right &&
        (!u.maxGoalsBet || tot > u.maxGoalsBet.tot ||
         (tot === u.maxGoalsBet.tot && Math.abs(b.score1 - b.score2) > u.maxGoalsBet.diff))) {
      u.maxGoalsBet = { tot, label: `${b.score1}-${b.score2}`, diff: Math.abs(b.score1 - b.score2), gameId: b.gameId };
    }
    if (b.createdAt < g.date) {
      u.submittedBeforeGame += 1;
      const hours = (g.date.getTime() - b.createdAt.getTime()) / 3_600_000;
      u.hoursBeforeGame.push(hours);
      if (hours < 1) u.lastHourBets += 1;
    }
  }

  const nameOf = (uid: string) => userById.get(uid)?.name ?? 'Inconnu';
  const picOf = (uid: string) => userById.get(uid)?.profilePictureUrl ?? null;
  const asNom = (uid: string, value: string, numericValue: number, rank: number): AwardNominee => ({
    userId: uid, userName: nameOf(uid), profilePictureUrl: picOf(uid),
    value, numericValue, rank,
  });

  const topNWithTiesSimple = <T,>(
    items: T[],
    keyOf: (x: T) => number,
    direction: 'desc' | 'asc',
    n: number,
  ): Array<T & { rank: number }> => {
    const sorted = items.slice().sort((a, b) =>
      direction === 'desc' ? keyOf(b) - keyOf(a) : keyOf(a) - keyOf(b));
    const out: Array<T & { rank: number }> = [];
    let lastKey: number | null = null;
    let rank = 0;
    let placed = 0;
    for (const item of sorted) {
      const k = keyOf(item);
      if (lastKey === null || k !== lastKey) {
        rank = placed + 1;
      }
      if (rank > n) break;
      out.push(Object.assign({}, item, { rank }));
      placed++;
      lastKey = k;
    }
    return out;
  };

  /** Sort by primary then secondary, with the SECONDARY counting towards the
   *  rank (two items share rank only if BOTH keys match). Used for "Prono le
   *  plus fou", where the ceremony needs one single winner — a 7-0 beats a
   *  6-1 beats a 4-3 even when they share the same total-goals number. */
  const topNWithUniqueRank = <T,>(
    items: T[],
    primary: (x: T) => number,
    secondary: (x: T) => number,
    direction: 'desc' | 'asc',
    n: number,
  ): Array<T & { rank: number }> => {
    const mul = direction === 'desc' ? -1 : 1;
    const sorted = items.slice().sort((a, b) => {
      const dp = mul * (primary(a) - primary(b));
      if (dp !== 0) return dp;
      return mul * (secondary(a) - secondary(b));
    });
    const out: Array<T & { rank: number }> = [];
    let lastP: number | null = null;
    let lastS: number | null = null;
    let rank = 0;
    let placed = 0;
    for (const item of sorted) {
      const p = primary(item);
      const s = secondary(item);
      if (lastP === null || p !== lastP || s !== lastS) {
        rank = placed + 1;
      }
      if (rank > n) break;
      out.push(Object.assign({}, item, { rank }));
      placed++;
      lastP = p;
      lastS = s;
    }
    return out;
  };

  const perUser = Array.from(map.values()).filter(u => u.betCount > 0);
  const median = (xs: number[]): number => {
    if (xs.length === 0) return 0;
    const s = xs.slice().sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
  };

  // --- 1. Prono le plus fou — biggest total-goals prediction, then biggest
  // |home − away| diff as a tie-break on RANK (not just order), so the
  // ceremony has a clear winner: 7-0 ranks 1, 6-1 ranks 2, 4-3 ranks 3 even
  // though all three share 7 total goals. Only a bet with the exact same
  // (tot, diff) would share rank, which is rare enough to be fine.
  const pronoFouPool = perUser
    .filter(u => u.maxGoalsBet !== null)
    .map(u => ({
      userId: u.userId,
      label: u.maxGoalsBet!.label,
      tot: u.maxGoalsBet!.tot,
      diff: u.maxGoalsBet!.diff,
      gameId: u.maxGoalsBet!.gameId,
    }));
  const pronoFou = topNWithUniqueRank(
    pronoFouPool, p => p.tot, p => p.diff, 'desc', 4,
  ).map(p => {
    const base = asNom(p.userId, `${p.tot} buts · ${p.label}`, p.tot, p.rank);
    const g = gameById.get(p.gameId);
    if (!g) return base;
    const match: AwardMatchContext = {
      homeTeamName: g.homeTeamName,
      homeTeamLogo: g.homeTeamLogo,
      awayTeamName: g.awayTeamName,
      awayTeamLogo: g.awayTeamLogo,
      homeScore: g.homeScore,
      awayScore: g.awayScore,
      betScore: p.label,
      date: dayKey(g.date),
      competitionName: compById.get(g.competitionId)?.name ?? 'Compétition',
      competitionLogo: compById.get(g.competitionId)?.logo ?? null,
    };
    return { ...base, match };
  });

  // --- 2. Optimiste — most goals predicted per match ---------------------
  const optimistePool = perUser.map(u => ({ userId: u.userId, avg: u.goalsSum / u.betCount }));
  const optimiste = topNWithTiesSimple(optimistePool, p => p.avg, 'desc', 4)
    .map(p => asNom(p.userId, `${fmtNumberFr(p.avg, 2)} buts/match`, p.avg, p.rank));

  // --- 3. Bétonneur — fewest goals predicted per match -------------------
  const betonneurPool = perUser.map(u => ({ userId: u.userId, avg: u.goalsSum / u.betCount }));
  const betonneur = topNWithTiesSimple(betonneurPool, p => p.avg, 'asc', 4)
    .map(p => asNom(p.userId, `${fmtNumberFr(p.avg, 2)} buts/match`, p.avg, p.rank));

  // --- 4. Dernier Moment — bets < 1h before kickoff ----------------------
  const dernierPool = perUser.map(u => ({ userId: u.userId, n: u.lastHourBets }));
  const dernier = topNWithTiesSimple(dernierPool, p => p.n, 'desc', 4)
    .map(p => asNom(p.userId, `${p.n} pronos`, p.n, p.rank));

  // --- 5. Prévoyant — median hours before game ---------------------------
  const prevoyantPool = perUser
    .filter(u => u.hoursBeforeGame.length > 0)
    .map(u => ({ userId: u.userId, h: median(u.hoursBeforeGame) }));
  // Short "52 h avant" for the count-up frame (so formatCountSample's leading
  // number parses cleanly); long "2 j 4 h avant" for the final hero view
  // when the median is ≥ 24 h, via valueLong.
  // Rank on the displayed rounded hours (not the raw median) so two players
  // whose medians round to the same hour share a rank visibly — no "52 h"
  // vs "52 h" split into distinct 1st and 2nd places.
  // Use the same "N h avant" format on the hero and the rows (dropping the
  // "N j M h" long form) so the winner and runners read in the same units.
  const prevoyant = topNWithTiesSimple(prevoyantPool, p => Math.round(p.h), 'desc', 4)
    .map(p => {
      const hours = Math.round(p.h);
      const base = asNom(p.userId, `${hours} h avant`, hours, p.rank);
      return base;
    });

  // --- 6. Distrait — games the user was in but didn't bet on -------------
  // Per-user missed count across the year's football competitions they joined.
  const footballCompIds = new Set(competitions.filter(c => c.sportType === 'FOOTBALL').map(c => c.id));
  const gamesByComp = new Map<string, BilanInputGame[]>();
  for (const g of yearFootballGames) {
    const list = gamesByComp.get(g.competitionId);
    if (list) list.push(g);
    else gamesByComp.set(g.competitionId, [g]);
  }
  const betByUserGame = new Set<string>();
  for (const b of footballBets) betByUserGame.add(`${b.userId}|${b.gameId}`);
  const missedByUser = new Map<string, { missed: number; total: number }>();
  for (const cu of competitionUsers) {
    if (!footballCompIds.has(cu.competitionId)) continue;
    const list = gamesByComp.get(cu.competitionId) ?? [];
    for (const g of list) {
      const key = `${cu.userId}|${g.id}`;
      const s = missedByUser.get(cu.userId) ?? { missed: 0, total: 0 };
      s.total += 1;
      if (!betByUserGame.has(key)) s.missed += 1;
      missedByUser.set(cu.userId, s);
    }
  }
  const distraitPool = Array.from(missedByUser.entries()).map(([uid, s]) => ({
    userId: uid, n: s.missed,
  }));
  const distrait = topNWithTiesSimple(distraitPool, p => p.n, 'desc', 4)
    .map(p => asNom(p.userId, `${p.n} match${p.n > 1 ? 's' : ''} oublié${p.n > 1 ? 's' : ''}`, p.n, p.rank));

  // --- 7. Fidèle — fewest forgotten bets (reverse of Distrait) -----------
  const fidelePool = Array.from(missedByUser.entries())
    .filter(([, s]) => s.total > 0)
    .map(([uid, s]) => ({ userId: uid, missed: s.missed, total: s.total }));
  const fidele = topNWithTiesSimple(fidelePool, p => p.missed, 'asc', 4).map(p => {
    const miss = p.missed;
    const missLabel = `${miss} oublié${miss > 1 ? 's' : ''}`;
    return asNom(p.userId, `${missLabel} · ${p.total - miss}/${p.total}`, miss, p.rank);
  });

  // --- 8. Chasseur de surprises — correct result against unique majority -
  const upsetByUser = new Map<string, number>();
  for (const [, gBets] of Array.from(betsByGame.entries())) {
    if (gBets.length === 0) continue;
    const counts: Record<'H' | 'D' | 'A', number> = { H: 0, D: 0, A: 0 };
    for (const b of gBets) counts[outcomeFromScore(b.score1, b.score2)]++;
    let top = 0;
    let majority: 'H' | 'D' | 'A' | null = null;
    let tie = false;
    for (const o of ['H', 'D', 'A'] as const) {
      if (counts[o] > top) { top = counts[o]; majority = o; tie = false; }
      else if (counts[o] === top && top > 0) { tie = true; }
    }
    if (!majority || tie) continue;
    const first = gBets[0];
    const g = gameById.get(first.gameId);
    if (!g) continue;
    const actual = outcomeFromScore(g.homeScore, g.awayScore);
    if (actual === majority) continue; // majority was right — no surprise
    for (const b of gBets) {
      // Gate on the bet's PREDICTED outcome equalling actual — not on
      // `b.points >= 1`. A final-winner +5 bonus bet is stored as 0-0 with
      // 5 points (see lib/award-final-winner-points.ts), so its predicted
      // outcome is D regardless of who actually won the final. The
      // points-based gate would wrongly count that bonus as a surprise
      // when the final wasn't a draw.
      if (outcomeFromScore(b.score1, b.score2) !== actual) continue;
      upsetByUser.set(b.userId, (upsetByUser.get(b.userId) ?? 0) + 1);
    }
  }
  const chasseurPool = Array.from(upsetByUser.entries()).map(([uid, n]) => ({ userId: uid, n }));
  const chasseur = topNWithTiesSimple(chasseurPool, p => p.n, 'desc', 4)
    .map(p => asNom(p.userId, `${p.n} surprises`, p.n, p.rank));

  // --- 9. Régulier — % of bets whose outcome sign matched the final -------
  // Rank on the exact percentage (not the rounded display value) so two
  // players separated by 0.4 % don't appear tied just because both round to
  // the same integer. Display stays rounded for readability.
  const regulierPool = perUser.map(u => ({
    userId: u.userId, pct: (100 * u.correctResults) / u.betCount,
  }));
  const regulier = topNWithTiesSimple(regulierPool, p => p.pct, 'desc', 4)
    .map(p => asNom(p.userId, `${Math.round(p.pct)} %`, Math.round(p.pct), p.rank));

  // --- 10. Sniper — lone toopils -----------------------------------------
  // Score-based exact check, so the trophy game's +5 bonus bets don't
  // register as toopils.
  const sniperByUser = new Map<string, number>();
  for (const [gid, gBets] of Array.from(betsByGame.entries())) {
    const g = gameById.get(gid);
    if (!g) continue;
    const exacts = gBets.filter(b => b.score1 === g.homeScore && b.score2 === g.awayScore);
    if (exacts.length !== 1) continue;
    const b = exacts[0];
    sniperByUser.set(b.userId, (sniperByUser.get(b.userId) ?? 0) + 1);
  }
  const sniperPool = Array.from(sniperByUser.entries()).map(([uid, n]) => ({ userId: uid, n }));
  const sniper = topNWithTiesSimple(sniperPool, p => p.n, 'desc', 4)
    .map(p => asNom(p.userId, `${p.n} toopils`, p.n, p.rank));

  // --- 11. Roi du Toopil — most toopils ----------------------------------
  const roiPool = perUser.map(u => ({ userId: u.userId, n: u.toopils }));
  const roi = topNWithTiesSimple(roiPool, p => p.n, 'desc', 4)
    .map(p => asNom(p.userId, `${p.n} toopils`, p.n, p.rank));

  // --- 12. Abonné au podium — 3rd places on COMPLETED comps --------------
  // --- 13. Éternel Dauphin — 2nd places on COMPLETED comps ---------------
  // Counted off podium entries (ties share position → multiple people can be
  // 3rd). The in-progress podium is excluded on purpose: a current standing
  // isn't a final place, so a user sitting 2nd in an unfinished competition
  // doesn't earn "Éternel Dauphin" credit for it yet.
  const buildPositionAward = (targetPos: number) => {
    const hits = new Map<string, CompetitionRef[]>();
    for (const pod of podiums) {
      for (const e of pod.entries) {
        if (e.position !== targetPos) continue;
        const list = hits.get(e.userId) ?? [];
        list.push(pod.competition);
        hits.set(e.userId, list);
      }
    }
    const pool = Array.from(hits.entries()).map(([uid, list]) => ({ userId: uid, n: list.length, list }));
    const ordinal = targetPos === 2 ? '2ᵉ' : '3ᵉ';
    return topNWithTiesSimple(pool, p => p.n, 'desc', 4).map(p => {
      const fois = `${p.n} fois`;
      // `value` drives the pre-reveal grid and the shared count-up — keep it
      // short so it fits in the grid cell without wrapping over the name.
      // `valueLong` is what the winner hero shows (with the ordinal).
      const nom = asNom(p.userId, fois, p.n, p.rank);
      nom.valueLong = `${fois} ${ordinal}`;
      nom.competitionList = p.list;
      return nom;
    });
  };
  const podium3 = buildPositionAward(3);
  const dauphin = buildPositionAward(2);
  // Preserve ties at rank 1 as co-winners (default stays 1 when there's no
  // tie). AwardSlide uses award.winners to decide how many hero cells to
  // render.
  const rank1Count = (nominees: AwardNominee[]) => nominees.filter(n => n.rank === 1).length || 1;

  // Build the 13 awards in the order the brief lists.
  const awards: Award[] = [
    { id: 'roi-toopil', emoji: '🎯', title: 'Le Roi du Toopil',
      description: `Le plus de toopils en ${year}`,
      winners: 1, nominees: roi },
    { id: 'sniper', emoji: '🔍', title: 'Le Sniper',
      description: "Toopils que personne d'autre n'avait trouvés",
      winners: 1, nominees: sniper },
    { id: 'regulier', emoji: '📈', title: 'Le Régulier',
      description: 'Pourcentage de bons résultats',
      winners: 1, nominees: regulier },
    { id: 'chasseur', emoji: '🔮', title: 'Le Chasseur de surprises',
      description: "Bons résultats quand la majorité avait parié autre chose",
      winners: 1, nominees: chasseur },
    { id: 'optimiste', emoji: '💥', title: "L'Optimiste",
      description: 'Le plus de buts pronostiqués par match',
      winners: 1, nominees: optimiste },
    { id: 'betonneur', emoji: '🧱', title: 'Le Bétonneur',
      description: 'Le moins de buts pronostiqués par match',
      winners: 1, nominees: betonneur },
    { id: 'prono-fou', emoji: '🤪', title: 'Le Prono le plus fou',
      description: 'Le prono gagnant avec le plus de buts',
      winners: 1, nominees: pronoFou },
    { id: 'dernier-moment', emoji: '⏰', title: 'Le Dernier Moment',
      description: "Pronos placés moins d'1 h avant le coup d'envoi",
      winners: 1, nominees: dernier },
    { id: 'prevoyant', emoji: '🗓️', title: 'Le Prévoyant',
      description: 'Place ses pronos le plus tôt avant les matchs',
      winners: 1, nominees: prevoyant },
    { id: 'distrait', emoji: '👻', title: 'Le Distrait',
      description: 'Le plus de matchs oubliés (sans prono)',
      winners: 1, nominees: distrait },
    { id: 'fidele', emoji: '🫡', title: 'Le Fidèle',
      description: 'Le moins de matchs oubliés',
      winners: 1, nominees: fidele },
    { id: 'dauphin', emoji: '🥈', title: "L'Éternel Dauphin",
      description: 'Deuxièmes places sur l\'année',
      winners: rank1Count(dauphin), nominees: dauphin },
    { id: 'podium', emoji: '🥉', title: "L'Abonné au podium",
      description: 'Troisièmes places sur l\'année',
      winners: rank1Count(podium3), nominees: podium3 },
  ];
  return awards;
}
