import { NextApiRequest, NextApiResponse } from 'next';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { prisma } from '../../../lib/prisma';
import { calculateStreaks, countOutcomes } from '../../../lib/bet-outcome';

const PLACEHOLDER_TEAM_NAMES = ['xxxx', 'xxx2', 'xxxx2'];
// Bet-level stats (exact scores, 1-N-2, streaks) start with Champions League 25/26
const RECENT_CUTOFF = new Date('2025-08-01');

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    // Get sportType filter from query parameter (optional: 'FOOTBALL', 'RUGBY', or 'ALL')
    const sportType = req.query.sportType as 'FOOTBALL' | 'RUGBY' | 'ALL' | undefined;
    const sportFilter = sportType && sportType !== 'ALL' ? sportType : undefined;

    // Get current user with their bets
    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      include: {
        bets: {
          include: {
            game: {
              include: {
                competition: true
              }
            }
          }
        }
      }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Only count bets from finished games, filtered by sport
    const filteredFinishedBets = user.bets.filter(bet =>
      (bet.game.status === 'FINISHED' || bet.game.status === 'LIVE') &&
      (!sportFilter || bet.game.competition.sportType === sportFilter)
    );
    const totalPredictions = filteredFinishedBets.length;
    const totalPoints = filteredFinishedBets.reduce((sum, bet) => sum + bet.points, 0);
    const correctPredictions = filteredFinishedBets.filter(bet => bet.points > 0).length;
    const accuracy = totalPredictions > 0 ? Math.round((correctPredictions / totalPredictions) * 10000) / 100 : 0;

    // Exact / 1-N-2 / streaks: judged on scores, only from CL 25/26 onwards (consistent with leaderboard)
    const recentBets = filteredFinishedBets.filter(bet => new Date(bet.game.competition.startDate) >= RECENT_CUTOFF);
    const { exactScores, correctOutcomes, goodResults } = countOutcomes(recentBets);
    const { longestStreak, exactScoreStreak } = calculateStreaks(recentBets);

    // Actual competition wins (consistent with leaderboard API) - only completed competitions
    const wins = await prisma.competition.count({
      where: {
        winnerId: user.id,
        status: 'COMPLETED',
        ...(sportFilter ? { sportType: sportFilter } : {})
      }
    });

    // Ranking among non-admin users with at least one bet on a finished/live game (consistent with
    // leaderboard): the database sums points per user instead of loading every bet of every user.
    const sportGameWhere = sportFilter ? { competition: { sportType: sportFilter } } : {};
    const [pointsByUser, nonAdminUsers] = await Promise.all([
      prisma.bet.groupBy({
        by: ['userId'],
        where: { game: { status: { in: ['FINISHED', 'LIVE'] }, ...sportGameWhere } },
        _sum: { points: true },
        _count: { _all: true }
      }),
      prisma.user.findMany({ where: { role: { not: 'admin' } }, select: { id: true } })
    ]);
    const nonAdminIds = new Set(nonAdminUsers.map(u => u.id));
    const userRankings = pointsByUser
      .filter(u => nonAdminIds.has(u.userId) && u._count._all > 0)
      .map(u => ({ id: u.userId, totalPoints: u._sum.points ?? 0 }))
      .sort((a, b) => b.totalPoints - a.totalPoints);

    // 0 = not ranked yet (no bet on a finished game). Ties: players with the same points share
    // the best position, so the rank doesn't depend on database row order.
    const ranking = userRankings.some(u => u.id === user.id)
      ? userRankings.filter(u => u.totalPoints > totalPoints).length + 1
      : 0;
    const rankedPlayers = userRankings.length;

    // Moyenne par match: points ÷ finished games in the user's competitions (missed games count
    // as 0), same definition as "Meilleure Moyenne par Match" in /api/stats/leaderboard.
    const userCompetitions = await prisma.competitionUser.findMany({
      where: { userId: user.id, ...sportGameWhere },
      select: { competitionId: true }
    });
    const totalFinishedGames = userCompetitions.length > 0
      ? await prisma.game.count({
          where: {
            competitionId: { in: userCompetitions.map(uc => uc.competitionId) },
            status: { in: ['FINISHED', 'LIVE'] },
            AND: [
              { homeTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
              { awayTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } }
            ]
          }
        })
      : 0;
    const averagePoints = totalFinishedGames > 0
      ? parseFloat((totalPoints / totalFinishedGames).toFixed(3))
      : 0;

    res.status(200).json({
      totalPoints,
      totalPredictions,
      accuracy,
      longestStreak,
      exactScoreStreak,
      wins,
      ranking,
      rankedPlayers,
      averagePoints,
      totalFinishedGames,
      exactScores,
      correctOutcomes,
      goodResults
    });

  } catch (error) {
    console.error('Error fetching current user stats:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
