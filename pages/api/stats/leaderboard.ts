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

    // Get all competitions to identify real ones and their winners
    const competitions = await prisma.competition.findMany({
      where: filterSportType ? { sportType: filterSportType } : undefined,
      include: {
        // id + name only: this is sent to every player (never the hash, email or photo)
        winner: { select: { id: true, name: true } }
      }
    });

    // Get all non-admin users with their stats and bets
    const users = await prisma.user.findMany({
      where: {
        role: {
          not: 'admin'
        }
      },
      include: {
        stats: true,
        bets: {
          include: {
            game: {
              include: {
                competition: true
              }
            }
          }
        }
      },
      orderBy: {
        createdAt: 'asc'
      }
    });

    // Helper function to filter bets by sport type
    const filterBetsBySport = (bets: any[]) => {
      if (!filterSportType) return bets;
      return bets.filter((bet: any) => bet.game.competition.sportType === filterSportType);
    };

    // Per-user stats, recomputed from bets (sport-filtered); a UserStats row only contributes extra fields
    const usersWithCalculatedStats = await Promise.all(
      users.map(async (user: any) => {
        // Only count bets from finished games for accurate averages, filtered by sport
        const filteredFinishedBets = filterBetsBySport(user.bets.filter((bet: any) =>
          bet.game.status === 'FINISHED' || bet.game.status === 'LIVE'
        ));
        const totalBets = filteredFinishedBets.length;
        const totalPoints = filteredFinishedBets.reduce((sum: number, bet: any) => sum + bet.points, 0);
        const correctPredictions = filteredFinishedBets.filter((bet: any) => bet.points > 0).length;
        const accuracy = totalBets > 0 ? (correctPredictions / totalBets) * 100 : 0;

        // Bet-level detail is only reliable from CL 25/26 onwards (older bets are reconstructed)
        const recentBets = filteredFinishedBets.filter((bet: any) =>
          new Date(bet.game.competition.startDate) >= RECENT_CUTOFF
        );
        // Exact / 1-N-2 / right results and streaks are judged on scores, not points (rugby, final bonus)
        const { exactScores, correctOutcomes, goodResults } = countOutcomes(recentBets);
        const streaks = calculateStreaks(recentBets);
        const totalPredictionsRecent = recentBets.length;
        const totalPointsRecent = recentBets.reduce((s: number, b: any) => s + b.points, 0);

        // Forgotten bets — games user should have bet on but didn't, competitions since CL 25/26 only.
        // Exclude placeholder-team games (xxxx, xxx2, xxxx2) so they don't inflate no-shows
        const userCompetitions = await prisma.competitionUser.findMany({
          where: {
            userId: user.id,
            ...(filterSportType ? { competition: { sportType: filterSportType } } : {})
          },
          include: {
            competition: {
              include: {
                games: {
                  where: {
                    status: { in: ['FINISHED', 'LIVE'] },
                    AND: [
                      { homeTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } },
                      { awayTeam: { name: { notIn: PLACEHOLDER_TEAM_NAMES } } }
                    ]
                  }
                }
              }
            }
          }
        });

        let forgottenBets = 0;
        for (const userComp of userCompetitions) {
          if (new Date(userComp.competition.startDate) < RECENT_CUTOFF) continue;
          const competitionGames = userComp.competition.games;
          const userBetsInCompetition = user.bets.filter((bet: any) =>
            competitionGames.some((game: any) => game.id === bet.gameId)
          );
          forgottenBets += competitionGames.length - userBetsInCompetition.length;
        }
        // All-time finished games for Moyenne par Match
        const totalFinishedGames = userCompetitions.reduce((sum: number, uc: any) => sum + uc.competition.games.length, 0);

        // Actual competition wins (not games with points) - only completed competitions
        const competitionWins = competitions.filter((comp: any) => comp.winner?.id === user.id && comp.status === 'COMPLETED').length;

        const stats = {
          ...(user.stats ?? {}),
          totalPredictions: totalBets,
          totalPoints,
          totalPredictionsRecent,
          totalPointsRecent,
          totalFinishedGames,
          exactScores,
          correctOutcomes,
          goodResults,
          noShows: user.stats?.forgottenBets || 0,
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
      })
    );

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

    // Add competitions data for Palmarès section with winner's points
    const competitionsData = await Promise.all(
      competitions.map(async (comp: any) => {
        let winnerPoints = 0;
        
        if (comp.winner) {
          // Get winner's bets for this specific competition
          const winnerBets = await prisma.bet.findMany({
            where: {
              userId: comp.winner.id,
              game: {
                competitionId: comp.id
              }
            }
          });
          
          winnerPoints = winnerBets.reduce((sum: number, bet: any) => sum + bet.points, 0);
        }
        
        // Get the actual number of participants for this competition
        const participantCount = await prisma.competitionUser.count({
          where: {
            competitionId: comp.id
          }
        });
        
        // Get the total number of games for this competition
        const gameCount = await prisma.game.count({
          where: {
            competitionId: comp.id
          }
        });
        
        return {
          id: comp.id,
          name: comp.name,
          startDate: comp.startDate,
          endDate: comp.endDate,
          status: comp.status,
          winner: comp.winner,
          winnerPoints,
          participantCount,
          gameCount,
          logo: comp.logo,
          sportType: comp.sportType,
          entryFee: comp.entryFee
        };
      })
    );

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