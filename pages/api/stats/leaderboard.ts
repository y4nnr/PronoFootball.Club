import { NextApiRequest, NextApiResponse } from 'next';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { prisma } from '../../../lib/prisma';

const PLACEHOLDER_TEAM_NAMES = ['xxxx', 'xxx2', 'xxxx2'];

// Helper function to calculate streaks
function calculateStreaks(bets: any[]) {
  if (bets.length === 0) {
    return { longestStreak: 0, exactScoreStreak: 0 };
  }

  // Sort bets by game date to ensure chronological order
  const sortedBets = [...bets].sort((a, b) => new Date(a.game.date).getTime() - new Date(b.game.date).getTime());
  
  let longestStreak = 0;
  let currentStreak = 0;
  let exactScoreStreak = 0;
  let currentExactStreak = 0;

  for (const bet of sortedBets) {
    if (bet.points > 0) {
      // Points streak
      currentStreak++;
      longestStreak = Math.max(longestStreak, currentStreak);
    } else {
      currentStreak = 0;
    }

    if (bet.points === 3) {
      // Exact score streak
      currentExactStreak++;
      exactScoreStreak = Math.max(exactScoreStreak, currentExactStreak);
    } else {
      currentExactStreak = 0;
    }
  }

  return { longestStreak, exactScoreStreak };
}

// Add interfaces for User, Bet, Competition
interface Bet {
  id: string;
  points: number;
  game: {
    status: string;
    date: Date;
    competition: Competition;
  };
}

interface User {
  id: string;
  name: string;
  email: string;
  createdAt: Date;
  stats?: any;
  bets: Bet[];
}

interface Competition {
  id: string;
  name: string;
  startDate: Date;
  endDate: Date;
  status: string;
  winner?: { id: string };
  logo?: string;
}

interface UserStats {
  totalPredictions: number;
  totalPoints: number;
  /** Bets and points since 2025-08-01 (Champions League 25/26) for moyenne par pari */
  totalPredictionsRecent?: number;
  totalPointsRecent?: number;
  totalFinishedGames?: number; // all-time finished games in user's competitions (for moyenne par match)
  exactScores: number;
  correctOutcomes: number;
  noShows: number;
  forgottenBets: number;
  accuracy: number;
  wins: number;
  longestStreak: number;
  exactScoreStreak: number;
  longestStreakStart: Date | null;
  longestStreakEnd: Date | null;
  exactStreakStart: Date | null;
  exactStreakEnd: Date | null;
}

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
        winner: true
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

    // Calculate stats for users who don't have UserStats records yet
    const usersWithCalculatedStats = await Promise.all(
      users.map(async (user: User) => {
        let stats = user.stats;
        
        // If no stats record exists, calculate from bets
        if (!stats) {
          // Only count bets from finished games for accurate averages
          const finishedGameBets = user.bets.filter((bet: any) => 
            bet.game.status === 'FINISHED' || bet.game.status === 'LIVE'
          );
          // Filter by sport type
          const filteredFinishedBets = filterBetsBySport(finishedGameBets);
          const totalBets = filteredFinishedBets.length;
          const totalPoints = filteredFinishedBets.reduce((sum: number, bet: any) => sum + bet.points, 0);
          // Calculate exact scores (3 points) - only from competitions starting August 2025 onwards
          const exactScores = filteredFinishedBets.filter((bet: any) => 
            bet.points === 3 && 
            new Date(bet.game.competition.startDate) >= new Date('2025-08-01')
          ).length;

          // Calculate correct outcomes (1 point) - only from competitions starting August 2025 onwards
          const correctOutcomes = filteredFinishedBets.filter((bet: any) => 
            bet.points === 1 && 
            new Date(bet.game.competition.startDate) >= new Date('2025-08-01')
          ).length;

          // Calculate no-shows - games where user didn't bet but should have
          const noShows = user.stats?.forgottenBets || 0;
          // Calculate accuracy as percentage of correct predictions (1+ points) - only from finished games
          const correctPredictions = filteredFinishedBets.filter((bet: any) => bet.points > 0).length;
          const accuracy = totalBets > 0 ? (correctPredictions / totalBets) * 100 : 0;
          
          // Calculate forgotten bets - games user should have bet on but didn't
          // Only count competitions starting August 2025 onwards (exclude old competitions)
          // Exclude placeholder-team games (xxxx, xxx2, xxxx2) so they don't inflate no-shows
          const userCompetitions = await prisma.competitionUser.findMany({
            where: { 
              userId: user.id,
              ...(filterSportType ? {
                competition: {
                  sportType: filterSportType
                }
              } : {})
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
          
          const recentCompetitions = userCompetitions.filter((userComp: any) => 
            new Date(userComp.competition.startDate) >= new Date('2025-08-01')
          );
          
          let forgottenBets = 0;
          for (const userComp of recentCompetitions) {
            const competitionGames = userComp.competition.games;
            const userBetsInCompetition = user.bets.filter((bet: any) => 
              competitionGames.some((game: any) => game.id === bet.gameId)
            );
            forgottenBets += competitionGames.length - userBetsInCompetition.length;
          }
          const totalFinishedGames = userCompetitions.reduce((sum: number, uc: any) => sum + uc.competition.games.length, 0);
          const recentBetsForPari = filteredFinishedBets.filter((bet: any) => 
            new Date(bet.game.competition.startDate) >= new Date('2025-08-01')
          );
          const totalPredictionsRecent = recentBetsForPari.length;
          const totalPointsRecent = recentBetsForPari.reduce((s: number, b: any) => s + b.points, 0);
          
          // Calculate actual competition wins (not games with points) - only completed competitions
          const competitionWins = competitions.filter((comp: any) => comp.winner?.id === user.id && comp.status === 'COMPLETED').length;
          
          // Calculate streaks only from competitions starting August 2025 onwards
          const recentBets = filteredFinishedBets.filter((bet: any) => 
            new Date(bet.game.competition.startDate) >= new Date('2025-08-01')
          );
          const { longestStreak, exactScoreStreak } = calculateStreaks(recentBets);
          
          const longestStreakStart: Date | null = null;
          const longestStreakEnd: Date | null = null;
          const exactStreakStart: Date | null = null;
          const exactStreakEnd: Date | null = null;
          
          stats = {
            totalPredictions: totalBets,
            totalPoints,
            totalPredictionsRecent,
            totalPointsRecent,
            totalFinishedGames,
            exactScores,
            correctOutcomes,
            noShows,
            forgottenBets,
            accuracy: Math.round(accuracy * 100) / 100,
            wins: competitionWins, // Fixed: actual competition wins, not games with points
            longestStreak,
            exactScoreStreak,
            longestStreakStart,
            longestStreakEnd,
            exactStreakStart,
            exactStreakEnd
          };
        } else {
          // For existing stats, recalculate competition wins and reset streaks to 0
          const competitionWins = competitions.filter((comp: any) => comp.winner?.id === user.id && comp.status === 'COMPLETED').length;
          
          // Only count bets from finished games for accurate averages
          const finishedGameBets = user.bets.filter((bet: any) => 
            bet.game.status === 'FINISHED' || bet.game.status === 'LIVE'
          );
          // Filter by sport type
          const filteredFinishedBets = filterBetsBySport(finishedGameBets);
          
          // Calculate exact scores (3 points) from bets - only from competitions starting August 2025 onwards
          const exactScores = filteredFinishedBets.filter((bet: any) => 
            bet.points === 3 && 
            new Date(bet.game.competition.startDate) >= new Date('2025-08-01')
          ).length;

          // Calculate correct outcomes (1 point) from bets - only from competitions starting August 2025 onwards
          const correctOutcomes = filteredFinishedBets.filter((bet: any) => 
            bet.points === 1 && 
            new Date(bet.game.competition.startDate) >= new Date('2025-08-01')
          ).length;

          // Calculate no-shows - games where user didn't bet but should have
          const noShows = user.stats?.forgottenBets || 0;
          
          // Calculate forgotten bets - games user should have bet on but didn't
          // Only count competitions starting August 2025 onwards (exclude old competitions)
          // Exclude placeholder-team games (xxxx, xxx2, xxxx2) so they don't inflate no-shows
          const userCompetitions = await prisma.competitionUser.findMany({
            where: { 
              userId: user.id,
              ...(filterSportType ? {
                competition: {
                  sportType: filterSportType
                }
              } : {})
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
          
          const recentCompetitions = userCompetitions.filter((userComp: any) => 
            new Date(userComp.competition.startDate) >= new Date('2025-08-01')
          );
          
          let forgottenBets = 0;
          for (const userComp of recentCompetitions) {
            const competitionGames = userComp.competition.games;
            const userBetsInCompetition = user.bets.filter((bet: any) => 
              competitionGames.some((game: any) => game.id === bet.gameId)
            );
            forgottenBets += competitionGames.length - userBetsInCompetition.length;
          }
          // All-time finished games for Moyenne par Match
          const totalFinishedGames = userCompetitions.reduce((sum: number, uc: any) => sum + uc.competition.games.length, 0);
          const recentBetsForPari = filteredFinishedBets.filter((bet: any) => 
            new Date(bet.game.competition.startDate) >= new Date('2025-08-01')
          );
          const totalPredictionsRecent = recentBetsForPari.length;
          const totalPointsRecent = recentBetsForPari.reduce((s: number, b: any) => s + b.points, 0);
          
          // Calculate streaks only from competitions starting August 2025 onwards
          const recentBets = filteredFinishedBets.filter((bet: any) => 
            new Date(bet.game.competition.startDate) >= new Date('2025-08-01')
          );
          const { longestStreak, exactScoreStreak } = calculateStreaks(recentBets);
          
          const longestStreakStart: Date | null = null;
          const longestStreakEnd: Date | null = null;
          const exactStreakStart: Date | null = null;
          const exactStreakEnd: Date | null = null;

          // Recalculate totalPredictions and totalPoints from filtered bets
          const totalBets = filteredFinishedBets.length;
          const totalPoints = filteredFinishedBets.reduce((sum: number, bet: any) => sum + bet.points, 0);
          const correctPredictions = filteredFinishedBets.filter((bet: any) => bet.points > 0).length;
          const accuracy = totalBets > 0 ? (correctPredictions / totalBets) * 100 : 0;

          stats = {
            ...stats,
            totalPredictions: totalBets,
            totalPoints,
            totalPredictionsRecent,
            totalPointsRecent,
            totalFinishedGames,
            exactScores,
            correctOutcomes,
            noShows,
            forgottenBets,
            accuracy: Math.round(accuracy * 100) / 100,
            wins: competitionWins, // Fixed: actual competition wins
            longestStreak,
            exactScoreStreak,
            longestStreakStart,
            longestStreakEnd,
            exactStreakStart,
            exactStreakEnd
          };
        }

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