import { NextApiRequest, NextApiResponse } from 'next';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { prisma } from '../../../lib/prisma';
import {
  RECORDS_SCOPE_START_DATE,
  computeRecords,
  type RecordsOutput,
} from '../../../lib/records';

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

    // Pull every in-scope competition, then its games / bets / competition-users
    // in a few bulk queries. Everything downstream is in-memory computation.
    const competitions = await prisma.competition.findMany({
      where: {
        sportType: 'FOOTBALL',
        startDate: { gte: RECORDS_SCOPE_START_DATE },
      },
      select: { id: true, name: true, status: true, logo: true, startDate: true },
    });
    if (competitions.length === 0) {
      const body = computeRecords({ games: [], bets: [], competitionUsers: [], competitions: [], users: [] });
      cached = { expiresAt: now + CACHE_TTL_MS, body };
      res.setHeader('Cache-Control', 'private, max-age=60');
      return res.json(body);
    }
    const competitionIds = competitions.map(c => c.id);

    // Prisma stores status as a lowercase string on Competition (e.g. "active",
    // "completed"), but we compare to 'COMPLETED' in the pure module. Normalize up.
    const normalizedCompetitions = competitions.map(c => ({
      ...c,
      status: (c.status || '').toUpperCase(),
    }));

    const games = await prisma.game.findMany({
      where: {
        competitionId: { in: competitionIds },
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

    if (games.length === 0) {
      const body = computeRecords({ games: [], bets: [], competitionUsers: [], competitions: normalizedCompetitions, users: [] });
      cached = { expiresAt: now + CACHE_TTL_MS, body };
      res.setHeader('Cache-Control', 'private, max-age=60');
      return res.json(body);
    }

    const gameIds = games.map(g => g.id);
    const [bets, competitionUsers] = await Promise.all([
      prisma.bet.findMany({
        where: { gameId: { in: gameIds } },
        select: { userId: true, gameId: true, points: true, score1: true, score2: true },
      }),
      prisma.competitionUser.findMany({
        where: { competitionId: { in: competitionIds } },
        select: { userId: true, competitionId: true },
      }),
    ]);

    const userIdSet = new Set<string>();
    bets.forEach(b => userIdSet.add(b.userId));
    competitionUsers.forEach(cu => userIdSet.add(cu.userId));
    const userIds = Array.from(userIdSet);
    const users = userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, profilePictureUrl: true },
        })
      : [];

    const body = computeRecords({
      games: games.map(g => ({
        id: g.id,
        competitionId: g.competitionId,
        date: g.date,
        // homeScore / awayScore are filtered non-null above, so the `!` is safe.
        homeScore: g.homeScore as number,
        awayScore: g.awayScore as number,
      })),
      bets: bets.map(b => ({
        userId: b.userId,
        gameId: b.gameId,
        points: b.points ?? 0,
        score1: b.score1,
        score2: b.score2,
      })),
      competitionUsers,
      competitions: normalizedCompetitions,
      users,
    });
    cached = { expiresAt: now + CACHE_TTL_MS, body };
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.json(body);
  } catch (error) {
    console.error('Error computing records:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
