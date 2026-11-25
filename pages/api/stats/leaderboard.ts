import { NextApiRequest, NextApiResponse } from 'next';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { prisma } from '../../../lib/prisma';
import { calculateStreaks, countOutcomes } from '../../../lib/bet-outcome';

const PLACEHOLDER_TEAM_NAMES = ['xxxx', 'xxx2', 'xxxx2'];
// Bet-level stats (exact scores, 1-N-2, streaks, no-shows) start with Champions League 25/26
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

    // Get sportType from query parameter
    const sportType = req.query.sportType as string | undefined;
    const validSportTypes = ['FOOTBALL', 'RUGBY', 'ALL'];
    const filterSportType = sportType && validSportTypes.includes(sportType) && sportType !== 'ALL' 
      ? sportType as 'FOOTBALL' | 'RUGBY'
      : undefined;

    // Load everything the stats need in a few flat queries (instead of every user's full bet
    // history with nested games/competitions plus ~2 queries per user and 3 per competition).
    const sportWhere = filterSportType ? { competition: { sportType: filterSportType } } : {};
    const [competitions, users, bets, competitionUsers, countableGames, gameCounts] = await Promise.all([
      prisma.competition.findMany({
        where: filterSportType ? { sportType: filterSportType } : undefined,
        include: {
          // id + name only: this is sent to every player (never the hash, email or photo)
          winner: { select: { id: true, name: true } }
        }
      }),
      prisma.user.findMany({
        where: { role: { not: 'admin' } },
        select: { id: true, name: true, createdAt: true },
        orderBy: { createdAt: 'asc' }
      }),
      // Bets on finished/live games, sport-filtered, with just the fields the stats use
      prisma.bet.findMany({
        where: { game: { status: { in: ['FINISHED', 'LIVE'] }, ...sportWhere } },
        select: {
          userId: true,
          gameId: true,
          points: true,
          score1: true,
          score2: true,
          game: {
            select: {
              date: true,
              status: true,
              homeScore: true,
              awayScore: true,
              competitionId: true,
              competition: { select: { startDate: true } }
            }
          }
        }
      }),
      prisma.competitionUser.findMany({
        where: sportWhere,
        select: { userId: true, competitionId: true, competition: { select: { startDate: true } } }
      }),
      // Games a member is expected to bet on: finished or live, real teams (no xxxx placeholders)
      prisma.game.findMany({
        where: {
          status: { in: ['FINISHED', 'LIVE'] },
          ...sportWhere,
          AND: [
            { homeTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
            { awayTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } }
          ]
        },
        select: { id: true, competitionId: true }
      }),
      prisma.game.groupBy({ by: ['competitionId'], _count: { _all: true } })
    ]);

    const countableGamesByComp = new Map<string, Set<string>>();
    for (const g of countableGames) {
      if (!countableGamesByComp.has(g.competitionId)) countableGamesByComp.set(g.competitionId, new Set());
      countableGamesByComp.get(g.competitionId)!.add(g.id);
    }
    const betsByUser = new Map<string, typeof bets>();
    for (const b of bets) {
      if (!betsByUser.has(b.userId)) betsByUser.set(b.userId, []);
      betsByUser.get(b.userId)!.push(b);
    }
    const membershipsByUser = new Map<string, typeof competitionUsers>();
    for (const cu of competitionUsers) {
      if (!membershipsByUser.has(cu.userId)) membershipsByUser.set(cu.userId, []);
      membershipsByUser.get(cu.userId)!.push(cu);
    }

    // Per-user stats, recomputed from bets (sport-filtered)
    const usersWithCalculatedStats = users.map(user => {
      const filteredFinishedBets = betsByUser.get(user.id) ?? [];
      const totalBets = filteredFinishedBets.length;
      const totalPoints = filteredFinishedBets.reduce((sum, bet) => sum + bet.points, 0);
      const correctPredictions = filteredFinishedBets.filter(bet => bet.points > 0).length;
      const accuracy = totalBets > 0 ? (correctPredictions / totalBets) * 100 : 0;

      // Bet-level detail is only reliable from CL 25/26 onwards (older bets are reconstructed)
      const recentBets = filteredFinishedBets.filter(bet =>
        new Date(bet.game.competition.startDate) >= RECENT_CUTOFF
      );
      // Exact / 1-N-2 / right results and streaks are judged on scores, not points (rugby, final bonus)
      const { exactScores, correctOutcomes, goodResults } = countOutcomes(recentBets);
      const streaks = calculateStreaks(recentBets);
      const totalPredictionsRecent = recentBets.length;
      const totalPointsRecent = recentBets.reduce((s, b) => s + b.points, 0);

      // Forgotten bets — expected games without a bet, competitions since CL 25/26 only.
      // totalFinishedGames — expected games in all the user's competitions (Moyenne par Match).
      const userGameIds = new Set(filteredFinishedBets.map(b => b.gameId));
      let forgottenBets = 0;
      let totalFinishedGames = 0;
      for (const membership of membershipsByUser.get(user.id) ?? []) {
        const competitionGames = countableGamesByComp.get(membership.competitionId) ?? new Set<string>();
        totalFinishedGames += competitionGames.size;
        if (new Date(membership.competition.startDate) < RECENT_CUTOFF) continue;
        let betCount = 0;
        competitionGames.forEach(id => { if (userGameIds.has(id)) betCount++; });
        forgottenBets += competitionGames.size - betCount;
      }

      // Actual competition wins (not games with points) - only completed competitions
      const competitionWins = competitions.filter(comp => comp.winner?.id === user.id && comp.status === 'COMPLETED').length;

      const stats = {
        totalPredictions: totalBets,
        totalPoints,
        totalPredictionsRecent,
        totalPointsRecent,
        totalFinishedGames,
        exactScores,
        correctOutcomes,
        goodResults,
        noShows: 0,
        forgottenBets,
        accuracy: Math.round(accuracy * 100) / 100,
        wins: competitionWins,
        ...streaks
      };

      // Generate avatar initials
      const nameParts = user.name.split(' ');
      const avatar = nameParts.length > 1
        ? `${nameParts[0][0]}${nameParts[1][0]}`.toUpperCase()
        : user.name.substring(0, 2).toUpperCase();

      // No email here: this payload goes to every logged-in player.
      return {
        id: user.id,
        name: user.name,
        avatar,
        stats,
        createdAt: user.createdAt
      };
    });

    // Include users with at least one bet OR at least one no-show (joined competition but never bet),
    // so No-Show (Shooters) matches Classement en cours. Return full pool (no slice) so the stats page
    // can show top 10 by points, top 10 by no-shows, etc. from the same list.
    const topPlayersByPoints = usersWithCalculatedStats
      .filter(user => user.stats.totalPredictions > 0 || (user.stats.forgottenBets ?? 0) > 0)
      .sort((a, b) => b.stats.totalPoints - a.stats.totalPoints);

    // Sort by average points per bet since CL 25/26 (min 50 paris) — Moyenne par pari
    const topPlayersByAverage = usersWithCalculatedStats
      .filter(user => (user.stats.totalPredictionsRecent ?? user.stats.totalPredictions) >= 50)
      .map(user => {
        const recent = user.stats.totalPredictionsRecent ?? 0;
        return {
          ...user,
          averagePoints: recent > 0 && (user.stats.totalPointsRecent ?? user.stats.totalPoints) !== undefined
            ? parseFloat(((user.stats.totalPointsRecent ?? user.stats.totalPoints) / recent).toFixed(3))
            : 0
        };
      })
      .sort((a, b) => b.averagePoints - a.averagePoints)
      .slice(0, 10);

    // Sort by average points per finished game, all-time (min 50 matchs) — Moyenne par match
    const topPlayersByAveragePerGame = usersWithCalculatedStats
      .filter(user => (user.stats.totalFinishedGames ?? 0) >= 50)
      .map(user => ({
        ...user,
        averagePerGame: (user.stats.totalFinishedGames ?? 0) > 0
          ? parseFloat((user.stats.totalPoints / (user.stats.totalFinishedGames ?? 0)).toFixed(3))
          : 0
      }))
      .sort((a, b) => b.averagePerGame - a.averagePerGame)
      .slice(0, 10);

    // Get total user count (excluding admins)
    const totalUsers = usersWithCalculatedStats.length;

    // Competition history: winner's points, participants and games per competition
    const winners = competitions.filter(c => c.winner);
    const [winnerBets, participantCounts] = await Promise.all([
      winners.length > 0
        ? prisma.bet.findMany({
            where: { OR: winners.map(c => ({ userId: c.winner!.id, game: { competitionId: c.id } })) },
            select: { userId: true, points: true, game: { select: { competitionId: true } } }
          })
        : Promise.resolve([]),
      prisma.competitionUser.groupBy({ by: ['competitionId'], _count: { _all: true } })
    ]);
    const participantsByComp = new Map(participantCounts.map(p => [p.competitionId, p._count._all]));
    const gamesByComp = new Map(gameCounts.map(g => [g.competitionId, g._count._all]));

    const competitionsData = competitions.map(comp => ({
      id: comp.id,
      name: comp.name,
      startDate: comp.startDate,
      endDate: comp.endDate,
      status: comp.status,
      winner: comp.winner,
      winnerPoints: comp.winner
        ? winnerBets
            .filter(b => b.userId === comp.winner!.id && b.game.competitionId === comp.id)
            .reduce((sum, b) => sum + b.points, 0)
        : 0,
      participantCount: participantsByComp.get(comp.id) ?? 0,
      gameCount: gamesByComp.get(comp.id) ?? 0,
      logo: comp.logo,
      sportType: comp.sportType,
      entryFee: comp.entryFee
    }));

    // Sort competitions by start date - most recent first (newest at top, oldest at bottom)
    const sortedCompetitions = competitionsData.sort((a, b) => {
      return new Date(b.startDate).getTime() - new Date(a.startDate).getTime();
    });

    res.status(200).json({
      topPlayersByPoints,
      topPlayersByAverage,
      topPlayersByAveragePerGame,
      totalUsers,
      competitions: sortedCompetitions
    });

  } catch (error) {
    console.error('Error fetching leaderboard:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
} 