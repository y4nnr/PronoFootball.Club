import { NextApiRequest, NextApiResponse } from 'next';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]';
import { prisma } from '../../../../lib/prisma';

const PLACEHOLDER_TEAM_NAMES = ['xxxx', 'xxx2', 'xxxx2'];

// Companion endpoint to ranking-evolution: tells a 0 bet-day apart from a 0-point bet-day.
// Kept intentionally small — per date we emit one `gamesCount` int plus one int per user who
// actually placed a bet that day (users with 0 bets are omitted). Response is O(dates * users)
// of integers, in the few-KB range even for a full season, so adding it next to ranking-evolution
// (already north of 4MB on big competitions) doesn't move the needle.
interface BetsByDayPoint {
  date: string;              // same ISO-of-latest-game-on-day as ranking-evolution
  gamesCount: number;        // non-placeholder games on this calendar date
  bets: Record<string, number>; // userId → count of games on this date they placed a bet on
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.id) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { id: competitionId } = req.query;
    if (!competitionId || typeof competitionId !== 'string') {
      return res.status(400).json({ error: 'Invalid competition ID' });
    }

    // Same filter as ranking-evolution so the date keys line up 1:1.
    const games = await prisma.game.findMany({
      where: {
        competitionId,
        status: { in: ['FINISHED', 'LIVE'] },
        AND: [
          { homeTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
          { awayTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
        ],
      },
      orderBy: { date: 'asc' },
      select: { id: true, date: true },
    });

    if (games.length === 0) {
      return res.json({ betsByDay: [] });
    }

    const bets = await prisma.bet.findMany({
      where: { gameId: { in: games.map(g => g.id) } },
      select: { userId: true, gameId: true },
    });

    // Bets are unique per (gameId, userId) in the schema, so a Set is both a dedup guard
    // and the fastest way to count per-user placements for a given game.
    const bettorsByGame = new Map<string, Set<string>>();
    bets.forEach(bet => {
      const set = bettorsByGame.get(bet.gameId);
      if (set) {
        set.add(bet.userId);
      } else {
        bettorsByGame.set(bet.gameId, new Set([bet.userId]));
      }
    });

    // Group by calendar date (YYYY-MM-DD) — matching ranking-evolution's grouping.
    const gamesByDate = new Map<string, typeof games>();
    games.forEach(g => {
      const key = g.date.toISOString().split('T')[0];
      const list = gamesByDate.get(key);
      if (list) {
        list.push(g);
      } else {
        gamesByDate.set(key, [g]);
      }
    });

    const sortedDates = Array.from(gamesByDate.keys()).sort();
    const betsByDay: BetsByDayPoint[] = sortedDates.map(dateKey => {
      const gamesOnDate = gamesByDate.get(dateKey)!;
      const latestGameOnDate = gamesOnDate[gamesOnDate.length - 1];
      const perUser: Record<string, number> = {};
      for (const g of gamesOnDate) {
        const userIds = bettorsByGame.get(g.id);
        if (!userIds) continue;
        userIds.forEach(uid => {
          perUser[uid] = (perUser[uid] || 0) + 1;
        });
      }
      return {
        date: latestGameOnDate.date.toISOString(),
        gamesCount: gamesOnDate.length,
        bets: perUser,
      };
    });

    // Private: response is session-gated, so no shared caching.
    res.setHeader('Cache-Control', 'private, max-age=30, stale-while-revalidate=120');
    res.json({ betsByDay });
  } catch (error) {
    console.error('Error fetching bets placed by day:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
