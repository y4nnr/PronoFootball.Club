import { NextApiRequest, NextApiResponse } from 'next';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { prisma } from '../../../lib/prisma';
import {
  computeBilan,
  type BilanInput,
  type BilanInputCompetition,
  type BilanInputGame,
  type BilanInputBet,
  type BilanInputUser,
  type BilanInputCompetitionUser,
  type BilanOutput,
  type NextGame,
} from '../../../lib/bilan';
import { shortenAvatarUrl } from '../../../lib/avatar';

const PLACEHOLDER_TEAM_NAMES = ['xxxx', 'xxx2', 'xxxx2'];

// Per-process in-memory cache keyed by year. The bilan changes only when a new
// game is marked FINISHED (or a bet point is corrected), so a 10-minute TTL
// gives the big "revive your year" animation page plenty of hits without ever
// going more than that stale.
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map<number, { expiresAt: number; body: BilanOutput }>();

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const session = await getServerSession(req, res, authOptions);
  if (!session?.user?.id) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const yearParam = req.query.year;
  const yearStr = Array.isArray(yearParam) ? yearParam[0] : yearParam;
  const year = Number(yearStr);
  if (!Number.isInteger(year) || year < 2016 || year > 2099) {
    return res.status(400).json({ error: 'Invalid year' });
  }

  const now = Date.now();
  const cached = cache.get(year);
  if (cached && cached.expiresAt > now) {
    // The bilan body itself can stay cached, but nextGame has to be live so
    // "Rendez-vous le …" never points at a game that has already kicked off.
    const nextGame = await fetchNextGame();
    res.setHeader('Cache-Control', 'private, max-age=60');
    return res.json({ ...cached.body, nextGame });
  }

  try {
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const yearEnd = new Date(Date.UTC(year + 1, 0, 1));

    // Step 1: competitions with at least one FINISHED game in the year —
    // these are the competitions the bilan mentions. Their full game history
    // must come along so podium totals aren't only the year-end slice.
    const yearGameComps = await prisma.game.findMany({
      where: {
        status: 'FINISHED',
        date: { gte: yearStart, lt: yearEnd },
        AND: [
          { homeTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
          { awayTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
        ],
      },
      select: { competitionId: true },
      distinct: ['competitionId'],
    });
    const competitionIds = yearGameComps.map(g => g.competitionId);

    // Step 2: every FINISHED game of those competitions. computeBilan filters
    // internally to the year for everything but podiums.
    const rawGames = competitionIds.length
      ? await prisma.game.findMany({
          where: {
            status: 'FINISHED',
            competitionId: { in: competitionIds },
            AND: [
              { homeTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
              { awayTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
            ],
          },
          select: {
            id: true,
            competitionId: true,
            date: true,
            homeScore: true,
            awayScore: true,
            homeTeam: { select: { name: true, logo: true } },
            awayTeam: { select: { name: true, logo: true } },
            competition: { select: { sportType: true } },
          },
        })
      : [];
    const games: BilanInputGame[] = rawGames
      .filter(g => g.homeScore !== null && g.awayScore !== null)
      .map(g => ({
        id: g.id,
        competitionId: g.competitionId,
        date: g.date,
        homeScore: g.homeScore as number,
        awayScore: g.awayScore as number,
        sportType: g.competition.sportType,
        homeTeamName: g.homeTeam.name,
        homeTeamLogo: g.homeTeam.logo,
        awayTeamName: g.awayTeam.name,
        awayTeamLogo: g.awayTeam.logo,
      }));
    const gameIds = games.map(g => g.id);

    // Also include the currently-active football competition even if its
    // games fall outside the year-end slice — the "en cours" slide needs the
    // competition row even when games are only in the current year.
    const rawCompetitions = await prisma.competition.findMany({
      where: {
        OR: [
          { id: { in: competitionIds } },
          {
            AND: [
              { sportType: 'FOOTBALL' },
              { status: { not: 'COMPLETED' } },
              { startDate: { lt: yearEnd } },
              { endDate: { gte: yearStart } },
            ],
          },
        ],
      },
      select: {
        id: true, name: true, status: true, sportType: true, logo: true,
        startDate: true, endDate: true, finalWinnerEnabled: true,
      },
    });
    const competitions: BilanInputCompetition[] = rawCompetitions.map(c => ({
      id: c.id, name: c.name, status: c.status,
      sportType: c.sportType, logo: c.logo,
      startDate: c.startDate, endDate: c.endDate,
      finalWinnerEnabled: c.finalWinnerEnabled,
    }));

    const rawBets = gameIds.length
      ? await prisma.bet.findMany({
          where: { gameId: { in: gameIds } },
          select: {
            userId: true, gameId: true, points: true,
            score1: true, score2: true, createdAt: true,
          },
        })
      : [];
    const bets: BilanInputBet[] = rawBets.map(b => ({
      userId: b.userId, gameId: b.gameId, points: b.points,
      score1: b.score1, score2: b.score2, createdAt: b.createdAt,
    }));

    const allCompIds = Array.from(new Set([...competitionIds, ...competitions.map(c => c.id)]));
    const rawCU = allCompIds.length
      ? await prisma.competitionUser.findMany({
          where: { competitionId: { in: allCompIds } },
          select: { userId: true, competitionId: true },
        })
      : [];
    const competitionUsers: BilanInputCompetitionUser[] = rawCU.map(cu => ({
      userId: cu.userId, competitionId: cu.competitionId,
    }));

    const userIds = Array.from(new Set([
      ...bets.map(b => b.userId),
      ...competitionUsers.map(cu => cu.userId),
    ]));
    const rawUsers = userIds.length
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, profilePictureUrl: true, updatedAt: true },
        })
      : [];
    const users: BilanInputUser[] = rawUsers.map(u => ({
      id: u.id, name: u.name,
      // Short /api/avatar URLs keep the payload tiny — the whole bilan
      // response otherwise ships ~1 MB of base64 if any user still has
      // an inlined data: URL.
      profilePictureUrl: shortenAvatarUrl(u.profilePictureUrl, u.id, u.updatedAt),
    }));

    const input: BilanInput = { year, users, competitions, games, bets, competitionUsers };
    const body = computeBilan(input);

    cache.set(year, { expiresAt: now + CACHE_TTL_MS, body });
    const nextGame = await fetchNextGame();
    res.setHeader('Cache-Control', 'private, max-age=60');
    return res.json({ ...body, nextGame });
  } catch (error) {
    console.error('Error computing bilan:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

/**
 * Earliest UPCOMING game with date > now(), across all competitions. Ties
 * (same kickoff) broken by game id so the pick stays stable within a day.
 *
 * The competition info is shown on the outro only when every upcoming game
 * on that same Paris calendar day belongs to the same competition; when
 * several comps play that day, competitionName/Logo come back null so the
 * banner doesn't single out just one of them.
 */
const parisDateKey = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

async function fetchNextGame(): Promise<NextGame | null> {
  const now = new Date();
  const g = await prisma.game.findFirst({
    where: {
      status: 'UPCOMING',
      date: { gt: now },
      AND: [
        { homeTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
        { awayTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
      ],
    },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
    select: {
      date: true,
      competitionId: true,
      competition: { select: { name: true, logo: true } },
    },
  });
  if (!g) return null;

  // A 48h window from the earliest upcoming game is enough to cover any
  // game on the same Paris calendar day (DST transitions included), then
  // the Paris date key is compared in JS so the "same day" check isn't
  // tied to UTC midnight.
  const windowEnd = new Date(g.date.getTime() + 48 * 60 * 60 * 1000);
  const sameWindow = await prisma.game.findMany({
    where: {
      status: 'UPCOMING',
      date: { gte: g.date, lt: windowEnd },
      AND: [
        { homeTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
        { awayTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
      ],
    },
    select: { date: true, competitionId: true },
  });
  const key = parisDateKey(g.date);
  const sameDay = sameWindow.filter(x => parisDateKey(x.date) === key);
  const distinctComps = new Set(sameDay.map(x => x.competitionId));
  const singleComp = distinctComps.size === 1;

  return {
    date: g.date.toISOString(),
    competitionName: singleComp ? g.competition.name : null,
    competitionLogo: singleComp ? g.competition.logo : null,
  };
}
