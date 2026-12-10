import { NextApiRequest, NextApiResponse } from 'next';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { prisma } from '../../../lib/prisma';
import {
  RECORDS_SCOPE_START_DATE,
  RECORDS_EXTENDED_SCOPE_START_DATE,
  computeRecords,
  type RecordsOutput,
} from '../../../lib/records';
import { shortenAvatarUrl } from '../../../lib/avatar';

const PLACEHOLDER_TEAM_NAMES = ['xxxx', 'xxx2', 'xxxx2'];

// Simple in-memory cache (per server process). Records only change when a game is
// marked FINISHED, which happens rarely; a 5-minute TTL keeps the page snappy
// without going stale beyond that. Keyed by nothing — the scope is global.
const CACHE_TTL_MS = 5 * 60 * 1000;
let cached: { expiresAt: number; body: RecordsOutput } | null = null;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.id) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    // Serve a fresh cached response if we have one.
    const now = Date.now();
    if (cached && cached.expiresAt > now) {
      res.setHeader('Cache-Control', 'private, max-age=60');
      return res.json(cached.body);
    }

    // Pull two scopes:
    //   1. Primary (CL 25/26+): drives every record except per-competition average.
    //   2. Extended (Euro 2016+): drives bestCompetitionAverages only.
    // We query by the wider date, then split by competition.startDate.
    const extendedCompetitions = await prisma.competition.findMany({
      where: {
        sportType: 'FOOTBALL',
        startDate: { gte: RECORDS_EXTENDED_SCOPE_START_DATE },
      },
      select: { id: true, name: true, status: true, logo: true, startDate: true },
    });
    if (extendedCompetitions.length === 0) {
      const body = computeRecords({ games: [], bets: [], competitionUsers: [], competitions: [], users: [] });
      cached = { expiresAt: now + CACHE_TTL_MS, body };
      res.setHeader('Cache-Control', 'private, max-age=60');
      return res.json(body);
    }

    // Prisma stores status as a lowercase string on Competition (e.g. "active",
    // "completed"); the pure module compares to 'COMPLETED'. Normalize up.
    const normalizedExtendedCompetitions = extendedCompetitions.map(c => ({
      ...c,
      status: (c.status || '').toUpperCase(),
    }));
    const extendedCompetitionIds = normalizedExtendedCompetitions.map(c => c.id);
    const primaryCompetitions = normalizedExtendedCompetitions.filter(
      c => c.startDate >= RECORDS_SCOPE_START_DATE
    );
    const primaryCompetitionIdSet = new Set(primaryCompetitions.map(c => c.id));

    const extendedGames = await prisma.game.findMany({
      where: {
        competitionId: { in: extendedCompetitionIds },
        status: 'FINISHED',
        AND: [
          { homeTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
          { awayTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
        ],
        // Only count games with a stored final score — a FINISHED game with null
        // scores is a data glitch we don't want in the per-day aggregates.
        homeScore: { not: null },
        awayScore: { not: null },
      },
      select: {
        id: true,
        competitionId: true,
        date: true,
        homeScore: true,
        awayScore: true,
      },
    });

    const extendedGameIds = extendedGames.map(g => g.id);
    const [extendedBets, extendedCompetitionUsers] = await Promise.all([
      extendedGameIds.length > 0
        ? prisma.bet.findMany({
            where: { gameId: { in: extendedGameIds } },
            select: { userId: true, gameId: true, points: true, score1: true, score2: true },
          })
        : Promise.resolve([]),
      prisma.competitionUser.findMany({
        where: { competitionId: { in: extendedCompetitionIds } },
        select: { userId: true, competitionId: true },
      }),
    ]);

    const userIdSet = new Set<string>();
    extendedBets.forEach(b => userIdSet.add(b.userId));
    extendedCompetitionUsers.forEach(cu => userIdSet.add(cu.userId));
    const userIds = Array.from(userIdSet);
    const usersRaw = userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, profilePictureUrl: true, updatedAt: true },
        })
      : [];
    // Shorten profile-picture URLs here so the records payload never carries
    // the raw data: bytes — every record row below just references the same
    // User row by id, so one pass over `users` is enough.
    const users = usersRaw.map(u => ({
      id: u.id,
      name: u.name,
      profilePictureUrl: shortenAvatarUrl(u.profilePictureUrl, u.id, u.updatedAt),
    }));

    // Shape extended-scope arrays.
    const extendedGamesInput = extendedGames.map(g => ({
      id: g.id,
      competitionId: g.competitionId,
      date: g.date,
      // homeScore / awayScore are filtered non-null above, so the cast is safe.
      homeScore: g.homeScore as number,
      awayScore: g.awayScore as number,
    }));
    const extendedBetsInput = extendedBets.map(b => ({
      userId: b.userId,
      gameId: b.gameId,
      points: b.points ?? 0,
      score1: b.score1,
      score2: b.score2,
    }));

    // Project to primary scope for all the other records.
    const primaryGames = extendedGamesInput.filter(g => primaryCompetitionIdSet.has(g.competitionId));
    const primaryGameIdSet = new Set(primaryGames.map(g => g.id));
    const primaryBets = extendedBetsInput.filter(b => primaryGameIdSet.has(b.gameId));
    const primaryCompetitionUsers = extendedCompetitionUsers.filter(
      cu => primaryCompetitionIdSet.has(cu.competitionId)
    );

    const body = computeRecords({
      games: primaryGames,
      bets: primaryBets,
      competitionUsers: primaryCompetitionUsers,
      competitions: primaryCompetitions,
      users,
      extendedScope: {
        games: extendedGamesInput,
        bets: extendedBetsInput,
        competitionUsers: extendedCompetitionUsers,
        competitions: normalizedExtendedCompetitions,
        users,
      },
    });
    cached = { expiresAt: now + CACHE_TTL_MS, body };
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.json(body);
  } catch (error) {
    console.error('Error computing records:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
