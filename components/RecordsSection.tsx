import { memo, useEffect, useState, ReactNode } from 'react';
import Link from 'next/link';
import { TrophyIcon } from '@heroicons/react/24/outline';

// ---------- Shared JSON shapes (mirror lib/records output) ----------------

interface PlayerRef {
  userId: string;
  userName: string;
  profilePictureUrl: string | null;
}

interface CompetitionRef {
  id: string;
  name: string;
  logo: string | null;
}

interface DayRecord extends PlayerRef {
  competition: CompetitionRef;
  date: string;
  points: number;
  betsPlaced: number;
  gamesCount: number;
  rank: number;
}

interface WorstDayRecord extends DayRecord {
  pointsPerBet: number;
}

interface RunRecord extends PlayerRef {
  competition: CompetitionRef;
  startDate: string;
  endDate: string;
  length: number;
  rank: number;
}

interface DayExactRecord extends PlayerRef {
  competition: CompetitionRef;
  date: string;
  exactScores: number;
  betsPlaced: number;
  rank: number;
}

interface CountRecord extends PlayerRef {
  competition?: CompetitionRef;
  count: number;
  rank: number;
  mostRecentDate?: string;
}

interface PositionChangeRecord extends PlayerRef {
  competition: CompetitionRef;
  fromDate: string;
  toDate: string;
  fromPosition: number;
  toPosition: number;
  delta: number;
  rank: number;
}

interface AverageRecord extends PlayerRef {
  competition: CompetitionRef;
  points: number;
  betsPlaced: number;
  gamesCount: number;
  average: number;
  rank: number;
}

interface ForgottenRecord extends PlayerRef {
  competition: CompetitionRef;
  forgotten: number;
  gamesCount: number;
  rank: number;
}

interface ComebackRecord extends PlayerRef {
  competition: CompetitionRef;
  worstPosition: number;
  worstPositionDate: string;
}

interface RecordsResponse {
  scope: { startDate: string; competitionIds: string[]; computedAt: string };
  bestDays: DayRecord[];
  worstDays: WorstDayRecord[];
  leaderRuns: RunRecord[];
  lastRuns: RunRecord[];
  mostExactInOneDay: DayExactRecord[];
  loneExact: CountRecord[];
  upsetHunters: CountRecord[];
  biggestClimbs: PositionChangeRecord[];
  biggestFalls: PositionChangeRecord[];
  bestCompetitionAverages: AverageRecord[];
  forgottenBets: ForgottenRecord[];
  comebacks: ComebackRecord[];
}

// ---------- Formatters ----------------------------------------------------

const FR_MONTH_ABBR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

function formatDay(iso: string): string {
  // iso is a yyyy-mm-dd string; render "9 déc." without a timezone shift.
  const [y, m, d] = iso.split('-').map(n => parseInt(n, 10));
  if (!y || !m || !d) return iso;
  return `${d} ${FR_MONTH_ABBR[m - 1] ?? ''} ${y}`;
}

function formatRange(fromIso: string, toIso: string): string {
  if (fromIso === toIso) return formatDay(fromIso);
  return `${formatDay(fromIso)} → ${formatDay(toIso)}`;
}

function avatarUrl(player: PlayerRef): string {
  return (
    player.profilePictureUrl ||
    `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(player.userName.toLowerCase())}&backgroundColor=b6e3f4,c0aede,d1d4f9,ffd5dc,ffdfbf`
  );
}

function ptsLabel(n: number): string {
  return `${n} pt${n > 1 ? 's' : ''}`;
}

// ---------- Primitives ----------------------------------------------------

const RecordCard = ({ title, subtitle, children, empty }: { title: string; subtitle?: string; children: ReactNode; empty?: boolean }) => (
  <div className="bg-white dark:bg-[rgb(58,58,58)] border-2 border-gray-300 dark:border-gray-600 rounded-xl shadow-lg dark:shadow-dark-modern-lg overflow-hidden flex flex-col">
    <div className="bg-gradient-to-br from-primary-100 to-primary-200 dark:from-[rgb(40,40,40)] dark:to-[rgb(40,40,40)] border-b border-gray-300 dark:border-gray-600 px-4 py-3">
      <h3 className="text-sm md:text-base font-bold text-gray-900 dark:text-gray-100">{title}</h3>
      {subtitle && (
        <p className="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5">{subtitle}</p>
      )}
    </div>
    <div className="p-3 flex-1">
      {empty ? (
        <p className="text-center text-xs text-gray-500 dark:text-gray-400 py-4">Pas encore d&apos;entrée.</p>
      ) : children}
    </div>
  </div>
);

const RankBadge = ({ rank }: { rank: number }) => (
  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-gray-100 dark:bg-[rgb(40,40,40)] border border-gray-300 dark:border-gray-600 text-[10px] font-bold text-gray-700 dark:text-gray-200 flex-shrink-0">
    {rank}
  </span>
);

const PlayerCell = ({ player }: { player: PlayerRef }) => (
  // Clickable → hover opacity (per user rule: non-clickable cards don't get hover).
  <Link
    href={`/players/${player.userId}`}
    className="inline-flex items-center gap-2 min-w-0 hover:opacity-80 transition-opacity"
  >
    <img
      src={avatarUrl(player)}
      alt={player.userName}
      className="w-6 h-6 rounded-full object-cover border border-gray-200 dark:border-transparent flex-shrink-0"
    />
    <span className="text-xs font-medium text-gray-900 dark:text-gray-100 truncate">
      {player.userName}
    </span>
  </Link>
);

const CompetitionCell = ({ competition }: { competition: CompetitionRef }) => (
  <span className="text-[10px] text-gray-500 dark:text-gray-400 truncate">
    {competition.name}
  </span>
);

const Value = ({ children }: { children: ReactNode }) => (
  <span className="text-xs font-bold text-primary-700 dark:text-accent-dark-400 whitespace-nowrap">{children}</span>
);

const RowList = <T,>({ items, renderRow }: { items: T[]; renderRow: (item: T, i: number) => ReactNode }) => (
  <ul className="space-y-2">
    {items.map((item, i) => (
      <li key={i} className="flex items-center gap-2">
        {renderRow(item, i)}
      </li>
    ))}
  </ul>
);

// ---------- Section ------------------------------------------------------

interface Props { currentUserId?: string }

const RecordsSection = memo((_props: Props) => {
  const [data, setData] = useState<RecordsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const resp = await fetch('/api/stats/records');
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const json = await resp.json();
        if (!cancelled) {
          setData(json);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError('Impossible de charger les records');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <section
      className="bg-white dark:bg-[rgb(58,58,58)] rounded-2xl shadow-2xl border border-neutral-200/50 dark:border-gray-600 overflow-hidden mb-8"
      style={{ boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)' }}
    >
      <div className="bg-gradient-to-br from-primary-100 to-primary-200 dark:from-[rgb(40,40,40)] dark:to-[rgb(40,40,40)] border-b border-neutral-200 dark:border-accent-dark-500 px-6 py-4">
        <h2 className="text-lg md:text-xl font-bold text-gray-900 dark:text-gray-100 flex items-center">
          <div className="p-2 bg-primary-600 dark:bg-accent-dark-600 rounded-full shadow-lg mr-2 flex items-center justify-center">
            <TrophyIcon className="h-6 w-6 text-white" />
          </div>
          Records
        </h2>
        <p className="text-xs text-gray-600 dark:text-gray-300 mt-1 ml-12">
          Stats individuelles avancées · football uniquement, à partir de la Ligue des Champions 25/26 · égalités partagées
        </p>
      </div>

      <div className="p-4 md:p-6">
        {loading && (
          <div className="py-8 text-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600 mx-auto" />
            <p className="text-sm text-neutral-500 dark:text-gray-400 mt-2">Chargement…</p>
          </div>
        )}
        {error && (
          <div className="py-8 text-center">
            <p className="text-red-500 text-sm mb-2">{error}</p>
            <button
              onClick={() => window.location.reload()}
              className="text-primary-600 dark:text-accent-dark-500 text-sm hover:underline"
            >
              Réessayer
            </button>
          </div>
        )}
        {!loading && !error && data && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* Record 1 — best day */}
            <RecordCard title="Meilleure journée" subtitle="Plus de points marqués en un jour" empty={data.bestDays.length === 0}>
              <RowList items={data.bestDays} renderRow={r => (
                <>
                  <RankBadge rank={r.rank} />
                  <div className="flex-1 min-w-0">
                    <PlayerCell player={r} />
                    <div className="flex items-center gap-1 mt-0.5">
                      <CompetitionCell competition={r.competition} />
                      <span className="text-[10px] text-gray-400 dark:text-gray-500">·</span>
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">{formatDay(r.date)}</span>
                    </div>
                  </div>
                  <Value>{ptsLabel(r.points)} · {r.betsPlaced}/{r.gamesCount}</Value>
                </>
              )} />
            </RecordCard>

            {/* Record 2 — worst day */}
            <RecordCard title="Pire journée" subtitle="Moyenne/pari la plus basse · min. 5 paris placés" empty={data.worstDays.length === 0}>
              <RowList items={data.worstDays} renderRow={r => (
                <>
                  <RankBadge rank={r.rank} />
                  <div className="flex-1 min-w-0">
                    <PlayerCell player={r} />
                    <div className="flex items-center gap-1 mt-0.5">
                      <CompetitionCell competition={r.competition} />
                      <span className="text-[10px] text-gray-400 dark:text-gray-500">·</span>
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">{formatDay(r.date)}</span>
                    </div>
                  </div>
                  <Value>{ptsLabel(r.points)} · {r.betsPlaced}/{r.gamesCount} ({r.pointsPerBet.toFixed(2)}/pari)</Value>
                </>
              )} />
            </RecordCard>

            {/* Record 3 — longest leader run */}
            <RecordCard title="Plus longue série en tête" subtitle="Journées consécutives classé 1er · égalités comptent" empty={data.leaderRuns.length === 0}>
              <RowList items={data.leaderRuns} renderRow={r => (
                <>
                  <RankBadge rank={r.rank} />
                  <div className="flex-1 min-w-0">
                    <PlayerCell player={r} />
                    <div className="flex items-center gap-1 mt-0.5">
                      <CompetitionCell competition={r.competition} />
                      <span className="text-[10px] text-gray-400 dark:text-gray-500">·</span>
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">{formatRange(r.startDate, r.endDate)}</span>
                    </div>
                  </div>
                  <Value>{r.length} journée{r.length > 1 ? 's' : ''}</Value>
                </>
              )} />
            </RecordCard>

            {/* Record 4 — longest last-place run */}
            <RecordCard title="Plus longue série en dernier" subtitle="Journées consécutives classé dernier · égalités comptent" empty={data.lastRuns.length === 0}>
              <RowList items={data.lastRuns} renderRow={r => (
                <>
                  <RankBadge rank={r.rank} />
                  <div className="flex-1 min-w-0">
                    <PlayerCell player={r} />
                    <div className="flex items-center gap-1 mt-0.5">
                      <CompetitionCell competition={r.competition} />
                      <span className="text-[10px] text-gray-400 dark:text-gray-500">·</span>
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">{formatRange(r.startDate, r.endDate)}</span>
                    </div>
                  </div>
                  <Value>{r.length} journée{r.length > 1 ? 's' : ''}</Value>
                </>
              )} />
            </RecordCard>

            {/* Record 6 — most exact scores in one day */}
            <RecordCard title="Plus de scores exacts en un jour" empty={data.mostExactInOneDay.length === 0}>
              <RowList items={data.mostExactInOneDay} renderRow={r => (
                <>
                  <RankBadge rank={r.rank} />
                  <div className="flex-1 min-w-0">
                    <PlayerCell player={r} />
                    <div className="flex items-center gap-1 mt-0.5">
                      <CompetitionCell competition={r.competition} />
                      <span className="text-[10px] text-gray-400 dark:text-gray-500">·</span>
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">{formatDay(r.date)}</span>
                    </div>
                  </div>
                  <Value>{r.exactScores} / {r.betsPlaced} paris</Value>
                </>
              )} />
            </RecordCard>

            {/* Record 7 — lone exact score */}
            <RecordCard title="Scores exacts solitaires" subtitle="Score exact deviné par personne d'autre" empty={data.loneExact.length === 0}>
              <RowList items={data.loneExact} renderRow={r => (
                <>
                  <RankBadge rank={r.rank} />
                  <div className="flex-1 min-w-0">
                    <PlayerCell player={r} />
                    {r.mostRecentDate && (
                      <div className="flex items-center gap-1 mt-0.5">
                        <span className="text-[10px] text-gray-500 dark:text-gray-400">dernier : {formatDay(r.mostRecentDate)}</span>
                      </div>
                    )}
                  </div>
                  <Value>{r.count}×</Value>
                </>
              )} />
            </RecordCard>

            {/* Record 8 — upset hunters */}
            <RecordCard title="Chasseurs de surprises" subtitle="Bons résultats contre l'avis majoritaire" empty={data.upsetHunters.length === 0}>
              <RowList items={data.upsetHunters} renderRow={r => (
                <>
                  <RankBadge rank={r.rank} />
                  <div className="flex-1 min-w-0">
                    <PlayerCell player={r} />
                  </div>
                  <Value>{r.count}×</Value>
                </>
              )} />
            </RecordCard>

            {/* Record 9a — biggest climb */}
            <RecordCard title="Plus grosse remontée" subtitle="Places gagnées entre deux journées" empty={data.biggestClimbs.length === 0}>
              <RowList items={data.biggestClimbs} renderRow={r => (
                <>
                  <RankBadge rank={r.rank} />
                  <div className="flex-1 min-w-0">
                    <PlayerCell player={r} />
                    <div className="flex items-center gap-1 mt-0.5">
                      <CompetitionCell competition={r.competition} />
                      <span className="text-[10px] text-gray-400 dark:text-gray-500">·</span>
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">{formatDay(r.toDate)}</span>
                    </div>
                  </div>
                  <Value>+{r.delta} ({r.fromPosition}ᵉ → {r.toPosition}ᵉ)</Value>
                </>
              )} />
            </RecordCard>

            {/* Record 9b — biggest fall */}
            <RecordCard title="Plus grosse chute" subtitle="Places perdues entre deux journées" empty={data.biggestFalls.length === 0}>
              <RowList items={data.biggestFalls} renderRow={r => (
                <>
                  <RankBadge rank={r.rank} />
                  <div className="flex-1 min-w-0">
                    <PlayerCell player={r} />
                    <div className="flex items-center gap-1 mt-0.5">
                      <CompetitionCell competition={r.competition} />
                      <span className="text-[10px] text-gray-400 dark:text-gray-500">·</span>
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">{formatDay(r.toDate)}</span>
                    </div>
                  </div>
                  <Value>{r.delta} ({r.fromPosition}ᵉ → {r.toPosition}ᵉ)</Value>
                </>
              )} />
            </RecordCard>

            {/* Record 10 — best competition averages */}
            <RecordCard title="Meilleure moyenne par compétition" subtitle="Min. 50 % des matchs pariés" empty={data.bestCompetitionAverages.length === 0}>
              <RowList items={data.bestCompetitionAverages} renderRow={r => (
                <>
                  <RankBadge rank={r.rank} />
                  <div className="flex-1 min-w-0">
                    <PlayerCell player={r} />
                    <div className="flex items-center gap-1 mt-0.5">
                      <CompetitionCell competition={r.competition} />
                      <span className="text-[10px] text-gray-400 dark:text-gray-500">·</span>
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">{r.points} pts / {r.betsPlaced} paris</span>
                    </div>
                  </div>
                  <Value>{r.average.toFixed(2)}/pari</Value>
                </>
              )} />
            </RecordCard>

            {/* Record 11 — forgotten bets */}
            <RecordCard title="Paris oubliés" subtitle="Plus de matchs sans pari dans une compétition" empty={data.forgottenBets.length === 0}>
              <RowList items={data.forgottenBets} renderRow={r => (
                <>
                  <RankBadge rank={r.rank} />
                  <div className="flex-1 min-w-0">
                    <PlayerCell player={r} />
                    <div className="flex items-center gap-1 mt-0.5">
                      <CompetitionCell competition={r.competition} />
                    </div>
                  </div>
                  <Value>{r.forgotten} / {r.gamesCount}</Value>
                </>
              )} />
            </RecordCard>

            {/* Record 12 — comebacks */}
            <RecordCard title="Remontées héroïques" subtitle="Vainqueurs passés par la dernière place" empty={data.comebacks.length === 0}>
              {data.comebacks.length === 0 ? null : (
                <RowList items={data.comebacks} renderRow={(r, i) => (
                  <>
                    <RankBadge rank={i + 1} />
                    <div className="flex-1 min-w-0">
                      <PlayerCell player={r} />
                      <div className="flex items-center gap-1 mt-0.5">
                        <CompetitionCell competition={r.competition} />
                      </div>
                    </div>
                    <Value>parti {r.worstPosition}ᵉ</Value>
                  </>
                )} />
              )}
            </RecordCard>
          </div>
        )}
      </div>
    </section>
  );
});

RecordsSection.displayName = 'RecordsSection';

export default RecordsSection;
