/**
 * BilanOverlay — tap-driven, Instagram-stories-style recap player.
 *
 * Model (Task 16d):
 *   • Every slide is tap-driven. Right third = forward, left third = back.
 *     Swipe-down closes. No timer-based auto-advance, no press-hold pause.
 *   • Progress bar shows position only: past + current = full white, future
 *     segments stay dim.
 *   • A small pulsing hint pill appears about 2 s after a slide's entrance
 *     animation:
 *       - On award slides (before reveal) → "👆 Touchez pour révéler le gagnant".
 *       - Everywhere else (except the start slide, which has its own
 *         Commencer button) → "👆 Touchez pour continuer".
 *       - On an award slide after the reveal, the continuer hint appears 2 s
 *         after the reveal tap.
 *   • Audio stays on the same crossfade logic: anthem for most of the deck,
 *     ceremony track for the trophies ceremony + awards.
 *
 * Mounts both from the dashboard banner (as a client-side modal) and from the
 * /bilan/[year] page (as a page-level overlay that returns to /dashboard on
 * close), so the single component owns the entire feature.
 */

import { useSession } from 'next-auth/react';
import { useEffect, useMemo, useRef, useState, useCallback, memo } from 'react';
import { createPortal } from 'react-dom';
import type { BilanOutput, PersonalBilan, CompetitionPodium, Award } from '../lib/bilan';

// ---- Slide model --------------------------------------------------------

type SlideKind =
  | 'intro-start'
  | 'competitions'
  | 'numbers'
  | 'podium-completed'
  | 'king'
  | 'most-points-day'
  | 'best-day-average'
  | 'festival'
  | 'nobody-right'
  | 'scores'
  | 'ceremony-intro'
  | 'award'
  | 'podium-inprogress'
  | 'personal'
  | 'outro';

type Slide =
  | { kind: 'intro-start' }
  | { kind: 'competitions' }
  | { kind: 'numbers' }
  | { kind: 'podium-completed'; podium: CompetitionPodium }
  | { kind: 'king' }
  | { kind: 'most-points-day' }
  | { kind: 'best-day-average' }
  | { kind: 'festival' }
  | { kind: 'nobody-right' }
  | { kind: 'scores' }
  | { kind: 'ceremony-intro' }
  | { kind: 'award'; award: Award }
  | { kind: 'podium-inprogress'; podium: CompetitionPodium }
  | { kind: 'personal'; personal: PersonalBilan }
  | { kind: 'outro' };

function buildSlides(data: BilanOutput, me: PersonalBilan | null): Slide[] {
  const s: Slide[] = [];
  s.push({ kind: 'intro-start' });
  if (data.competitions.length > 0) s.push({ kind: 'competitions' });
  s.push({ kind: 'numbers' });
  for (const p of data.podiums) {
    if (p.entries.length === 0) continue;
    s.push({ kind: 'podium-completed', podium: p });
  }
  if (data.kingOfYear.length > 0) s.push({ kind: 'king' });
  if (data.mostPointsInADay.length > 0) s.push({ kind: 'most-points-day' });
  if (data.bestDayAverage.length > 0) s.push({ kind: 'best-day-average' });
  if (data.festival.length > 0) s.push({ kind: 'festival' });
  if (data.nobodyRightCount > 0) s.push({ kind: 'nobody-right' });
  if (data.topBetScore.count > 0 || data.topActualScore.count > 0) s.push({ kind: 'scores' });
  if (data.awards.some(a => a.nominees.length > 0)) {
    s.push({ kind: 'ceremony-intro' });
    for (const award of data.awards) {
      if (award.nominees.length === 0) continue;
      s.push({ kind: 'award', award });
    }
  }
  if (data.inProgressPodium && data.inProgressPodium.entries.length > 0) {
    s.push({ kind: 'podium-inprogress', podium: data.inProgressPodium });
  }
  if (me) s.push({ kind: 'personal', personal: me });
  s.push({ kind: 'outro' });
  return s;
}

// --- Public component ----------------------------------------------------

export default function BilanOverlay({
  year,
  onClose,
  backdrop = 'dark',
}: {
  year: number;
  onClose: () => void;
  /** 'dashboard' keeps the original page visible behind a dark blur
   *  (modal over dashboard, desktop only); 'dark' paints a plain black
   *  backdrop. Mobile is always solid #000. */
  backdrop?: 'dashboard' | 'dark';
}) {
  const { data: session } = useSession();
  const [mounted, setMounted] = useState(false);
  const [data, setData] = useState<BilanOutput | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/bilan/${year}`)
      .then(r => (r.ok ? r.json() : Promise.reject(r.statusText)))
      .then((body: BilanOutput) => { if (!cancelled) setData(body); })
      .catch(e => { if (!cancelled) setErr(String(e)); });
    return () => { cancelled = true; };
  }, [year]);

  // Lock the page's scroll while the overlay is open.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  if (!mounted) return null;

  const me = data && session?.user?.id ? (data.personals[session.user.id] ?? null) : null;

  return createPortal(
    <div className="fixed inset-0 z-[9999] text-white bg-black">
      {/* Desktop-only: optional dim + blur over the dashboard behind us.
          Mobile stays solid #000 (the card + strips cover the full viewport). */}
      {backdrop === 'dashboard' && (
        <div
          className="hidden md:block absolute inset-0 pointer-events-none"
          style={{
            background: 'rgba(4,8,6,0.85)',
            backdropFilter: 'blur(6px)',
            WebkitBackdropFilter: 'blur(6px)',
          }}
        />
      )}
      {err ? (
        <div className="h-full grid place-items-center p-6 text-center">
          <div>
            <p className="text-red-300 mb-4">Impossible de charger le bilan.</p>
            <button onClick={onClose} className="px-4 py-2 rounded bg-white/10">Fermer</button>
          </div>
        </div>
      ) : !data ? (
        <div className="h-full grid place-items-center">
          <div className="animate-pulse text-sm uppercase tracking-widest opacity-60">
            Le Bilan {year} · chargement…
          </div>
        </div>
      ) : (
        <PlayerFrame year={year} data={data} me={me} onClose={onClose} />
      )}
    </div>,
    document.body,
  );
}

// --- Player frame + chrome ----------------------------------------------

function PlayerFrame({ year, data, me, onClose }: { year: number; data: BilanOutput; me: PersonalBilan | null; onClose: () => void }) {
  const slides = useMemo(() => buildSlides(data, me), [data, me]);
  const [index, setIndex] = useState(0);
  // Award slide has a three-phase lifecycle:
  //   awardRevealed=false                → nominees grid, no scores (State 1)
  //   awardRevealed=true, animDone=false → 3 s ceremony animation (count-up + promote)
  //   awardRevealed=true, animDone=true  → final hero view
  // A right-tap during the animation sets animDone=true (skip to end state) rather
  // than advancing the slide.
  const [awardRevealed, setAwardRevealed] = useState(false);
  const [awardAnimDone, setAwardAnimDone] = useState(false);
  const [muted, setMuted] = useState(false);
  const [started, setStarted] = useState(false); // becomes true after "Commencer"
  // The hint pill appears ~2 s after a slide's entrance animation finishes.
  // Timer restarts on index or award-phase change.
  const [showHint, setShowHint] = useState(false);
  const touchStart = useRef<{ x: number; y: number; t: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const slide = slides[index] ?? slides[0];
  const total = slides.length;
  const isAward = slide.kind === 'award';
  const isStart = slide.kind === 'intro-start';

  // Reset per-slide state when index changes.
  useEffect(() => {
    setAwardRevealed(false);
    setAwardAnimDone(false);
  }, [index]);

  // Pulsing hint timer. Suppress the hint entirely during the ~2.5 s award
  // reveal animation; only start the 2 s countdown once the ceremony lands.
  useEffect(() => {
    setShowHint(false);
    if (isStart) return; // start slide has its own Commencer button
    if (isAward && awardRevealed && !awardAnimDone) return;
    const t = window.setTimeout(() => setShowHint(true), 2000);
    return () => window.clearTimeout(t);
  }, [index, awardRevealed, awardAnimDone, isStart, isAward]);

  const advance = useCallback(() => setIndex(i => Math.min(i + 1, total - 1)), [total]);
  const back = useCallback(() => setIndex(i => Math.max(i - 1, 0)), []);

  const tapRight = useCallback(() => {
    if (isStart) { setStarted(true); advance(); return; }
    if (isAward && !awardRevealed) { setAwardRevealed(true); return; }
    if (isAward && awardRevealed && !awardAnimDone) { setAwardAnimDone(true); return; }
    if (index < total - 1) advance();
    else onClose();
  }, [isStart, isAward, awardRevealed, awardAnimDone, index, total, advance, onClose]);

  // Keyboard controls.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') { tapRight(); }
      else if (e.key === 'ArrowLeft') { back(); }
      else if (e.key === 'Escape') { onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tapRight, back, onClose]);

  // Pointer handling: left-third = back, right two-thirds = forward,
  // swipe-down = close. No press-and-hold logic.
  const onPointerDown = (e: React.PointerEvent) => {
    if (isStart) return; // the big Commencer button handles taps itself
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    touchStart.current = { x: e.clientX, y: e.clientY, t: performance.now() };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = touchStart.current;
    if (!start) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const moved = Math.abs(dx) + Math.abs(dy) > 10;
    if (moved) {
      if (dy > 80 && Math.abs(dy) > Math.abs(dx)) onClose();
    } else {
      const xInCard = e.clientX - rect.left;
      if (xInCard < rect.width / 3) back();
      else tapRight();
    }
    touchStart.current = null;
  };

  // Music: fade between anthem and award-ceremonies tracks.
  const inCeremony = slide.kind === 'ceremony-intro' || isAward;
  useMusic({ ceremony: inCeremony, muted, armed: started });

  const showRevealPill = showHint && isAward && !awardRevealed;
  const showContinuerHint = showHint && !isStart && !(isAward && !awardRevealed);
  const onAwardAnimDone = useCallback(() => setAwardAnimDone(true), []);

  return (
    <>
      {/* Desktop chevrons live OUTSIDE the card — unreachable on phone's
          narrow viewport anyway. `md:` guards. */}
      <ChevronButton side="left" disabled={index === 0} onClick={back} />
      <ChevronButton side="right" onClick={tapRight} />
      <button
        onClick={onClose}
        aria-label="Fermer"
        className="hidden md:grid absolute top-4 right-4 w-10 h-10 place-items-center rounded-full bg-white/10 hover:bg-white/20 transition z-[10001]"
      >
        <CloseIcon />
      </button>

      {/* Instagram-style framing wrapper. Mobile: thin top strip (safe area
          + 8 px), the card filling the middle, bottom strip (safe area + 60
          px) with a muted toopil.app caption. Desktop: centred 9:16 card. */}
      <div className="absolute inset-0 flex flex-col md:items-center md:justify-center z-10">
        <div
          className="md:hidden flex-shrink-0 w-full"
          style={{ height: 'calc(env(safe-area-inset-top) + 8px)' }}
          aria-hidden
        />

        <div
          ref={cardRef}
          className="bilan-card"
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => { touchStart.current = null; }}
        >
          {/* Skip the three blur-3xl blobs on the nobody-right slide — on
              Android Chrome the 36 animated chips already weigh on the
              compositor, and three ~60vmin blurred layers piled behind them
              is wasted GPU memory. */}
          {slide.kind !== 'nobody-right' && <BackgroundBlobs />}

          {/* Subtle dark top gradient so chrome stays readable on every slide. */}
          <div
            className="absolute inset-x-0 top-0 h-[90px] z-20 pointer-events-none"
            style={{ background: 'linear-gradient(to bottom, rgba(0,0,0,0.55), rgba(0,0,0,0))' }}
            aria-hidden
          />

          {/* Instagram-style chrome — inside the card, over its top edge. */}
          <div className="absolute inset-x-0 top-0 z-30">
            <div className="px-2 pt-2">
              <ProgressBars count={total} index={index} />
            </div>
            <StoryHeader
              year={year}
              muted={muted}
              onToggleMute={() => setMuted(m => !m)}
              onClose={onClose}
            />
          </div>

          <div className="absolute inset-0 z-10 pointer-events-none" style={{ paddingTop: '72px', paddingBottom: '16px' }}>
            <SlideRenderer
              slide={slide}
              data={data}
              awardRevealed={awardRevealed}
              awardAnimDone={awardAnimDone}
              onAwardAnimDone={onAwardAnimDone}
              year={year}
              onStart={() => { setStarted(true); setIndex(i => (i === 0 ? 1 : i)); }}
            />
          </div>

          {/* Reveal prompt on award slides until the winner is revealed —
              kept prominent because it signals an action. */}
          {showRevealPill && (
            <div className="absolute left-0 right-0 bottom-6 z-20 grid place-items-center pointer-events-none">
              <div className="px-5 py-3 rounded-full bg-white text-[#0d0f0e] font-extrabold text-sm animate-pulse shadow-lg">
                👆 Touchez pour révéler le gagnant
              </div>
            </div>
          )}
          {/* Discreet "continue" hint on every non-start, non-awaiting-reveal
              slide. Instagram-style: muted white on a faint tint, no pulse. */}
          {showContinuerHint && (
            <div className="absolute left-0 right-0 bottom-3 z-20 grid place-items-center pointer-events-none">
              <div className="px-3 py-1.5 rounded-full bg-white/10 text-white/60 text-[12px] tracking-wide">
                👆 Touchez pour continuer
              </div>
            </div>
          )}
        </div>

        <div
          className="md:hidden flex-shrink-0 w-full flex items-center justify-center text-[11px] opacity-40 tracking-wide"
          style={{ height: 'calc(env(safe-area-inset-bottom) + 60px)' }}
        >
          toopil.app · Le Bilan {year}
        </div>
      </div>
    </>
  );
}

// --- Header pieces -------------------------------------------------------

const ProgressBars = memo(function ProgressBars({ count, index }: { count: number; index: number }) {
  // Position-only: past + current segments fill; future segments stay dim.
  // No time-based fill.
  return (
    <div className="flex gap-[3px] h-[3px]" aria-hidden>
      {Array.from({ length: count }, (_, i) => {
        const active = i <= index;
        return (
          <div key={i} className="flex-1 rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,0.35)' }}>
            <div
              className="h-full bg-white rounded-full"
              style={{ width: active ? '100%' : '0%' }}
            />
          </div>
        );
      })}
    </div>
  );
});

function StoryHeader({ year, muted, onToggleMute, onClose }: { year: number; muted: boolean; onToggleMute: () => void; onClose: () => void }) {
  return (
    <div className="flex items-center justify-between px-3 py-2">
      <div className="flex items-center gap-2 min-w-0">
        <div className="w-7 h-7 rounded-full bg-[#00A36C] grid place-items-center text-xs font-black">T</div>
        <div className="min-w-0">
          <div className="text-[13px] font-extrabold truncate leading-tight">Le Bilan {year}</div>
          <div className="text-[10px] opacity-60 leading-tight">Toopil</div>
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <IconButton onClick={onToggleMute} aria-label={muted ? 'Activer le son' : 'Couper le son'}>
          {muted ? '🔇' : '🔊'}
        </IconButton>
        <IconButton onClick={onClose} aria-label="Fermer">
          <CloseIcon />
        </IconButton>
      </div>
    </div>
  );
}

function IconButton({ children, onClick, 'aria-label': ariaLabel }: { children: React.ReactNode; onClick: () => void; 'aria-label': string }) {
  return (
    <button
      aria-label={ariaLabel}
      // Stop propagation so the icon tap doesn't register as a next/prev tap.
      onPointerDown={e => e.stopPropagation()}
      onPointerUp={e => e.stopPropagation()}
      onClick={e => { e.stopPropagation(); onClick(); }}
      className="w-8 h-8 grid place-items-center rounded-full bg-white/10 hover:bg-white/25 transition text-sm"
    >
      {children}
    </button>
  );
}

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  );
}

function ChevronButton({ side, onClick, disabled }: { side: 'left' | 'right'; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      aria-label={side === 'left' ? 'Précédent' : 'Suivant'}
      disabled={disabled}
      onClick={onClick}
      className={`hidden md:grid absolute top-1/2 -translate-y-1/2 ${side === 'left' ? 'left-4' : 'right-4'} w-12 h-12 place-items-center rounded-full bg-white/10 hover:bg-white/25 disabled:opacity-20 disabled:cursor-not-allowed transition z-[10001]`}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
        {side === 'left' ? <path d="M15 18l-6-6 6-6" /> : <path d="M9 6l6 6-6 6" />}
      </svg>
    </button>
  );
}

function BackgroundBlobs() {
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden pointer-events-none">
      <div className="absolute rounded-full blur-3xl opacity-50 bg-[#00A36C]" style={{ width: '60vmin', height: '60vmin', left: '-10vmin', top: '-10vmin' }} />
      <div className="absolute rounded-full blur-3xl opacity-40 bg-[#0b5d43]" style={{ width: '60vmin', height: '60vmin', right: '-10vmin', bottom: '-6vmin' }} />
      <div className="absolute rounded-full blur-3xl opacity-20 bg-[#F5C542]" style={{ width: '40vmin', height: '40vmin', right: '20vmin', top: '30vmin' }} />
    </div>
  );
}

// Reusable section title — bigger, bolder than the old pill, always green
// unless `accent="gold"` is passed. Used everywhere except on award headers.
function SectionTitle({ children, accent = 'green' }: { children: React.ReactNode; accent?: 'green' | 'gold' }) {
  const color = accent === 'gold' ? 'text-[#F5C542]' : 'text-[#34d399]';
  return (
    <div
      className={`font-extrabold uppercase leading-tight ${color}`}
      style={{ fontSize: 'clamp(22px, 7.3vw, 30px)', letterSpacing: '0.08em' }}
    >
      {children}
    </div>
  );
}

// --- Music ---------------------------------------------------------------

function useMusic({ ceremony, muted, armed }: { ceremony: boolean; muted: boolean; armed: boolean }) {
  const anthem = useRef<HTMLAudioElement | null>(null);
  const award = useRef<HTMLAudioElement | null>(null);
  // Track the ongoing fade timer so slide / mute / ceremony changes mid-fade
  // cancel the previous chain instead of spawning a parallel one that would
  // fight with the new chain over target.volume.
  const fadeTimer = useRef<number | null>(null);
  useEffect(() => {
    if (!armed) return;
    const a = new Audio('/bilan/champions-anthem.mp3');
    const b = new Audio('/bilan/award-ceremonies.mp3');
    a.loop = true; b.loop = true; a.volume = 0; b.volume = 0;
    anthem.current = a; award.current = b;
    // The "Commencer" tap is the user gesture that unlocks autoplay.
    a.play().catch(() => { /* file missing or autoplay denied */ });
    b.play().catch(() => { /* file missing or autoplay denied */ });
    return () => {
      if (fadeTimer.current !== null) {
        window.clearTimeout(fadeTimer.current);
        fadeTimer.current = null;
      }
      a.pause(); b.pause();
    };
  }, [armed]);
  useEffect(() => {
    if (!armed) return;
    if (fadeTimer.current !== null) {
      window.clearTimeout(fadeTimer.current);
      fadeTimer.current = null;
    }
    const target = ceremony ? award.current : anthem.current;
    const other = ceremony ? anthem.current : award.current;
    if (!target || !other) return;
    // Background music sits at ~25 % so it never fights the text.
    const targetVol = muted ? 0 : 0.25;
    const step = () => {
      if (!target || !other) return;
      target.volume = Math.min(target.volume + 0.02, targetVol);
      other.volume = Math.max(other.volume - 0.02, 0);
      if (target.volume < targetVol || other.volume > 0) {
        fadeTimer.current = window.setTimeout(step, 50);
      } else {
        fadeTimer.current = null;
      }
    };
    step();
    return () => {
      if (fadeTimer.current !== null) {
        window.clearTimeout(fadeTimer.current);
        fadeTimer.current = null;
      }
    };
  }, [ceremony, muted, armed]);
}

// --- Slide renderer ------------------------------------------------------

function SlideRenderer({ slide, data, awardRevealed, awardAnimDone, onAwardAnimDone, year, onStart }: { slide: Slide; data: BilanOutput; awardRevealed: boolean; awardAnimDone: boolean; onAwardAnimDone: () => void; year: number; onStart: () => void }) {
  switch (slide.kind) {
    case 'intro-start':
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6 pointer-events-auto">
          <div className="text-xs font-semibold tracking-[0.4em] uppercase opacity-70 mb-3">Toopil présente</div>
          <div className="font-black text-5xl sm:text-6xl leading-none">LE BILAN</div>
          <div className="font-black text-7xl sm:text-8xl leading-none text-[#34d399] mt-1">{year}</div>
          <p className="mt-6 text-base sm:text-lg opacity-85 max-w-sm">
            Une année de pronos.<br />Des exploits. Des drames. Des oublis.
          </p>
          <button
            onClick={e => { e.stopPropagation(); onStart(); }}
            className="mt-10 px-8 py-4 rounded-full bg-[#00A36C] hover:bg-[#1dc686] transition font-extrabold uppercase tracking-widest text-sm shadow-[0_8px_30px_rgba(0,163,108,0.5)]"
          >
            ▶ Commencer
          </button>
        </div>
      );
    case 'competitions':
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <SectionTitle>{data.competitions.length} compétitions en {year}</SectionTitle>
          <div className="grid grid-cols-2 gap-3 w-full max-w-sm mt-5">
            {data.competitions.map(c => (
              <div key={c.id} className="rounded-2xl bg-white/5 border border-white/10 p-4 flex flex-col items-center gap-2 animate-[fadeInUp_0.6s_both]">
                {c.logo ? (
                  <img src={c.logo} alt="" className="w-16 h-16 object-contain bg-white rounded-xl p-2" />
                ) : (
                  <div className="w-16 h-16 bg-white/10 rounded-xl grid place-items-center text-2xl">🏆</div>
                )}
                <div className="text-sm font-extrabold leading-tight">{c.name}</div>
              </div>
            ))}
          </div>
        </div>
      );
    case 'numbers':
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <SectionTitle>L'année en chiffres</SectionTitle>
          <div className="grid grid-cols-2 gap-3 w-full max-w-sm mt-5">
            <Stat n={data.numbers.matches} label="matchs" />
            <Stat n={data.numbers.bets} label="pronos" />
            <Stat n={data.numbers.points} label="points" />
            <Stat n={data.numbers.toopils} label="toopils" gold />
          </div>
          <div className="mt-6 text-sm opacity-70">(un toopil = un score exact)</div>
        </div>
      );
    case 'podium-completed':
    case 'podium-inprogress':
      return <PodiumSlide podium={slide.podium} inProgress={slide.kind === 'podium-inprogress'} />;
    case 'king': {
      const [first, second, third] = data.kingOfYear;
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <SectionTitle>Le roi de l'année {year}</SectionTitle>
          <div className="mt-4">
            <Avatar name={first.userName} url={first.profilePictureUrl} size={160} glow />
          </div>
          <div className="font-black text-4xl sm:text-5xl mt-4">👑 {first.userName}</div>
          <div className="mt-3 text-base sm:text-lg opacity-85">
            <b className="text-[#34d399]">{first.points}</b> points · <b className="text-[#F5C542]">{first.toopils}</b> toopils
          </div>
          {(second || third) && (
            <div className="mt-6 flex items-end gap-6">
              {second && (
                <div className="flex flex-col items-center">
                  <Avatar name={second.userName} url={second.profilePictureUrl} size={60} />
                  <div className="mt-1 text-sm opacity-80"><b>2.</b> {second.userName} · {second.points}</div>
                </div>
              )}
              {third && (
                <div className="flex flex-col items-center">
                  <Avatar name={third.userName} url={third.profilePictureUrl} size={56} />
                  <div className="mt-1 text-sm opacity-80"><b>3.</b> {third.userName} · {third.points}</div>
                </div>
              )}
            </div>
          )}
        </div>
      );
    }
    case 'most-points-day': {
      const d = data.mostPointsInADay[0];
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <SectionTitle>Le plus de points en un jour</SectionTitle>
          <div className="mt-4">
            <Avatar name={d.userName} url={d.profilePictureUrl} size={110} glow />
          </div>
          <div className="mt-3 font-black text-2xl sm:text-3xl">{d.userName}</div>
          <ValueWithUnit value={d.points.toLocaleString('fr-FR')} unit="points" />
          <ContextChips
            chips={[
              { label: formatDateFr(d.date) },
              { label: d.competitionName, logo: d.competitionLogo },
              { label: `en ${d.gamesCount} matchs` },
            ]}
          />
        </div>
      );
    }
    case 'best-day-average': {
      const [one, ...rest] = data.bestDayAverage;
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <SectionTitle>La meilleure journée</SectionTitle>
          <div className="text-xs sm:text-sm opacity-70 mt-1">le plus de points par match (min. 5 matchs)</div>
          <div className="mt-3">
            <Avatar name={one.userName} url={one.profilePictureUrl} size={100} glow />
          </div>
          <div className="mt-3 font-black text-2xl sm:text-3xl">{one.userName}</div>
          <ValueWithUnit value={formatFloatFr(one.average)} unit="pt / match" />
          <ContextChips
            chips={[
              { label: formatDateFr(one.date) },
              { label: one.competitionName, logo: one.competitionLogo },
              { label: `${one.points} pts en ${one.gamesCount} matchs` },
            ]}
          />
          {rest.length > 0 && (
            <div className="mt-4 w-full max-w-sm flex flex-col gap-2">
              {rest.slice(0, 3).map((r, i) => (
                <RunnerUpRow
                  key={`${r.userId}-${r.date}-${i}`}
                  rank={i + 2}
                  name={r.userName}
                  avatarUrl={r.profilePictureUrl}
                  date={r.date}
                  value={formatFloatFr(r.average)}
                />
              ))}
            </div>
          )}
        </div>
      );
    }
    case 'festival':
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <SectionTitle>Le festival de buts</SectionTitle>
          <div className="text-xl sm:text-2xl font-extrabold mt-2 mb-4">Les matchs les plus fous de {year}</div>
          <div className="flex flex-col gap-3 w-full max-w-sm">
            {data.festival.map((m, i) => (
              <div key={i} className="rounded-2xl bg-white/5 border border-white/10 p-3 flex items-center justify-center gap-3 animate-[fadeInUp_0.6s_both]">
                <TeamLogo name={m.homeTeamName} logo={m.homeTeamLogo} />
                <div className="text-xs sm:text-sm flex-1 text-right truncate">{m.homeTeamName}</div>
                <div className="font-black text-2xl sm:text-3xl text-[#F5C542]">{m.homeScore}-{m.awayScore}</div>
                <div className="text-xs sm:text-sm flex-1 text-left truncate">{m.awayTeamName}</div>
                <TeamLogo name={m.awayTeamName} logo={m.awayTeamLogo} />
              </div>
            ))}
          </div>
          <div className="mt-4 text-sm opacity-70">
            {data.festival[0].homeScore + data.festival[0].awayScore} buts !
          </div>
        </div>
      );
    case 'nobody-right':
      return <NobodyRightSlide data={data} />;
    case 'scores':
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <div className="w-full max-w-sm">
            <SectionTitle>Le prono le plus joué</SectionTitle>
            <div className="font-black text-7xl sm:text-8xl mt-3">{data.topBetScore.label}</div>
            <div className="mt-2 text-sm opacity-80">
              pronostiqué <b className="text-[#34d399]">{data.topBetScore.count}</b> fois en {year}
            </div>
          </div>
          <div className="w-3/4 h-px bg-white/15 my-6" />
          <div className="w-full max-w-sm">
            <SectionTitle accent="gold">Le score final le plus fréquent</SectionTitle>
            <div className="font-black text-7xl sm:text-8xl mt-3 text-[#F5C542]">{data.topActualScore.label}</div>
            <div className="mt-2 text-sm opacity-80">
              <b>{data.topActualScore.count}</b> matchs sur {data.numbers.matches} ont fini sur ce score
            </div>
          </div>
        </div>
      );
    case 'ceremony-intro':
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <div className="text-7xl sm:text-8xl mb-6 animate-[popIn_0.6s_both]">🏆</div>
          <div className="font-black text-4xl sm:text-5xl leading-tight">La cérémonie<br />des trophées</div>
        </div>
      );
    case 'award':
      return (
        <AwardSlide
          award={slide.award}
          revealed={awardRevealed}
          animDone={awardAnimDone}
          onAnimDone={onAwardAnimDone}
        />
      );
    case 'personal':
      return <PersonalSlide personal={slide.personal} year={year} />;
    case 'outro':
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <div className="text-lg sm:text-xl font-extrabold leading-tight opacity-90">
            {Object.keys(data.personals).length} joueurs<br />
            {data.numbers.bets.toLocaleString('fr-FR')} pronos<br />
            {data.numbers.toopils} toopils
          </div>
          <div className="font-black text-4xl sm:text-5xl leading-tight mt-8">
            On remet ça<br />en <span className="text-[#34d399]">{year + 1}</span> ?
          </div>
          <div className="mt-8 px-6 py-3 rounded-full bg-[#00A36C] text-[#04140d] font-extrabold tracking-wider text-sm">
            toopil.app
          </div>
        </div>
      );
  }
}

// --- Sub-slides ----------------------------------------------------------

function PodiumSlide({ podium, inProgress }: { podium: CompetitionPodium; inProgress: boolean }) {
  const first = podium.entries.filter(e => e.position === 1);
  const second = podium.entries.filter(e => e.position === 2);
  const third = podium.entries.filter(e => e.position === 3);
  const tieAtFirst = first.length > 1;
  return (
    <div className="h-full flex flex-col items-center justify-center text-center px-6">
      {podium.competition.logo ? (
        <img src={podium.competition.logo} alt="" className="w-20 h-20 bg-white rounded-xl p-2 object-contain mb-3" />
      ) : (
        <div className="w-20 h-20 bg-white/10 rounded-xl grid place-items-center text-3xl mb-3">🏆</div>
      )}
      <SectionTitle>
        {podium.competition.name}{inProgress ? ' · en cours' : ''}
      </SectionTitle>
      <div className="mt-6 flex items-end justify-center gap-4 w-full max-w-sm">
        <div className="flex-1 flex flex-col items-center opacity-90" style={{ animation: 'fadeInUp 0.6s 0.8s both' }}>
          {second.map(p => (
            <div key={p.userId} className="flex flex-col items-center">
              <div className="text-xl font-extrabold text-[#F5C542]">2</div>
              <Avatar name={p.userName} url={p.profilePictureUrl} size={70} />
              <div className="mt-2 font-extrabold text-sm">{p.userName}</div>
              <div className="font-black text-lg text-[#34d399]">{p.points} pts</div>
            </div>
          ))}
          <div className="w-full h-16 mt-2 rounded-t-xl bg-gradient-to-b from-[#00A36C]/60 to-transparent" />
        </div>
        <div className="flex-1 flex flex-col items-center" style={{ animation: 'popIn 0.7s 0.2s both' }}>
          {first.map(p => (
            <div key={p.userId} className="flex flex-col items-center">
              <div className="text-xl font-extrabold text-[#F5C542]">1 🏆</div>
              <Avatar name={p.userName} url={p.profilePictureUrl} size={110} glow />
              <div className="mt-2 font-extrabold text-lg">{p.userName}</div>
              <div className="font-black text-2xl text-[#34d399]">{p.points} pts</div>
            </div>
          ))}
          <div className="w-full h-24 mt-2 rounded-t-xl bg-gradient-to-b from-[#00A36C]/70 to-transparent" />
        </div>
        <div className="flex-1 flex flex-col items-center opacity-90" style={{ animation: 'fadeInUp 0.6s 1.2s both' }}>
          {third.map(p => (
            <div key={p.userId} className="flex flex-col items-center">
              <div className="text-xl font-extrabold text-[#F5C542]">3</div>
              <Avatar name={p.userName} url={p.profilePictureUrl} size={60} />
              <div className="mt-2 font-extrabold text-sm">{p.userName}</div>
              <div className="font-black text-lg text-[#34d399]">{p.points} pts</div>
            </div>
          ))}
          <div className="w-full h-10 mt-2 rounded-t-xl bg-gradient-to-b from-[#00A36C]/50 to-transparent" />
        </div>
      </div>
      {tieAtFirst && (
        <div className="mt-6 text-xs opacity-70 max-w-xs">Égalité à la 1ʳᵉ place</div>
      )}
      {inProgress && (
        <div className="mt-4 text-xs opacity-70 max-w-xs">Rien n'est joué : la suite en janvier</div>
      )}
    </div>
  );
}

/**
 * Award slide with a three-phase ceremony on reveal:
 *   • State 1 (revealed=false) — 2×2 alphabetical grid of nominees, photos +
 *     names only; no scores, no rank clue.
 *   • Tap starts the ceremony (revealed=true):
 *       0 – 1.5 s   shared-rate count-up to each nominee's numericValue.
 *                   Lower values hit their target earlier, so the winner's
 *                   number is the last one still climbing (suspense).
 *       1.7 – 2.5 s non-winners shrink + fade, winner's cell promotes to the
 *                   centre and grows.
 *       2.5 s +     the hero view (trophy + large gold-ringed photo + name
 *                   + value + "Nommés : …") fades in.
 *   • animDone=true snaps straight to the hero view (right-tap during the
 *     animation triggers this via the player frame).
 */
function AwardSlide({ award, revealed, animDone, onAnimDone }: {
  award: Award;
  revealed: boolean;
  animDone: boolean;
  onAnimDone: () => void;
}) {
  const rankedTop4 = useMemo(() => award.nominees.slice(0, 4), [award.nominees]);
  const winners = useMemo(() => award.nominees.slice(0, award.winners), [award.nominees, award.winners]);
  const losers = useMemo(() => award.nominees.slice(award.winners), [award.nominees, award.winners]);
  // Pre-reveal grid order: strictly alphabetical, so winner position gives
  // nothing away. fr-locale compare so accents collate as French readers
  // expect.
  const gridNominees = useMemo(
    () => [...rankedTop4].sort((a, b) => a.userName.localeCompare(b.userName, 'fr')),
    [rankedTop4],
  );
  const maxNumeric = useMemo(
    () => Math.max(1, ...rankedTop4.map(n => Math.abs(n.numericValue))),
    [rankedTop4],
  );
  const winnerId = winners[0]?.userId ?? null;

  // Animation state driven here, not by CSS alone: progress 0→1 for the
  // shared count-up, a 'phase' flag to time the CSS shrink/promote on the
  // non-winner / winner cells, and the final 'done' handoff to the hero view.
  const [progress, setProgress] = useState(0);
  const [promoting, setPromoting] = useState(false);
  const rafRef = useRef<number | null>(null);
  const t1Ref = useRef<number | null>(null);
  const t2Ref = useRef<number | null>(null);

  useEffect(() => {
    // Snap on external skip (right-tap during the animation sets animDone).
    if (animDone) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (t1Ref.current !== null) window.clearTimeout(t1Ref.current);
      if (t2Ref.current !== null) window.clearTimeout(t2Ref.current);
      rafRef.current = null; t1Ref.current = null; t2Ref.current = null;
      setProgress(1);
      setPromoting(true);
      return;
    }
    if (!revealed) {
      setProgress(0);
      setPromoting(false);
      return;
    }
    // Drive the shared count-up at rAF cadence. Ease-out cubic keeps the
    // numbers decelerating at the end.
    const start = performance.now();
    const tick = () => {
      const elapsed = (performance.now() - start) / 1000;
      if (elapsed >= 1.5) {
        setProgress(1);
        rafRef.current = null;
        return;
      }
      const t = elapsed / 1.5;
      setProgress(1 - Math.pow(1 - t, 3));
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    // Phase B: shrink the losers, promote the winner.
    t1Ref.current = window.setTimeout(() => setPromoting(true), 1700);
    // Phase C: hand off to the hero view.
    t2Ref.current = window.setTimeout(() => { onAnimDone(); }, 2500);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (t1Ref.current !== null) window.clearTimeout(t1Ref.current);
      if (t2Ref.current !== null) window.clearTimeout(t2Ref.current);
      rafRef.current = null; t1Ref.current = null; t2Ref.current = null;
    };
  }, [revealed, animDone, onAnimDone]);

  // Shared header (emoji, title, description) — identical in both the grid
  // and the hero view so the swap doesn't restart those entrance animations.
  const header = (
    <>
      <div className="text-5xl sm:text-6xl mb-2 animate-[popIn_0.5s_both]">{award.emoji}</div>
      <div className="font-extrabold text-2xl sm:text-3xl animate-[fadeInUp_0.6s_0.1s_both]">{award.title}</div>
      <div className="mt-1 text-sm opacity-80 max-w-sm animate-[fadeInUp_0.6s_0.3s_both]">{award.description}</div>
    </>
  );

  if (animDone) {
    return (
      <div className="h-full flex flex-col items-center text-center px-5 pt-6">
        {header}
        <div className="mt-5 flex-1 w-full max-w-sm">
          <div className="flex flex-col items-center justify-center h-full gap-4 animate-[fadeInUp_0.4s_both]">
            {winners.map(n => (
              <div key={n.userId} className="flex flex-col items-center">
                <div className="text-2xl mb-1">🏆</div>
                <Avatar name={n.userName} url={n.profilePictureUrl} size={140} glow />
                <div className="mt-3 font-black text-2xl sm:text-3xl">{n.userName}</div>
                <div className="mt-1 text-lg font-extrabold text-[#34d399]">{n.value}</div>
              </div>
            ))}
            {losers.length > 0 && (
              <div className="mt-2 text-xs opacity-60">
                Nommés : {losers.map(n => n.userName).join(' · ')}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col items-center text-center px-5 pt-6">
      {header}
      <div className="mt-5 flex-1 w-full max-w-sm">
        <div className="grid grid-cols-2 gap-x-3 gap-y-3 pt-2">
          {gridNominees.map((n, i) => {
            const isWinner = n.userId === winnerId;
            // Shared-rate count-up: each cell's current value tracks the
            // progress * maxNumeric curve, clamped at its own target, so
            // lower targets freeze earlier.
            const current = revealed
              ? Math.min(n.numericValue, progress * maxNumeric)
              : 0;
            return (
              <div
                key={n.userId}
                className="flex flex-col items-center"
                style={{
                  // Entrance stagger on the pre-reveal grid only.
                  animation: !revealed ? `fadeInUp 0.5s ${0.3 + i * 0.15}s both` : undefined,
                  // Phase B: non-winners shrink + fade, winner scales up.
                  transition: 'transform 0.7s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.6s ease-out',
                  transform: promoting
                    ? (isWinner ? 'scale(1.25)' : 'scale(0.5)')
                    : 'scale(1)',
                  opacity: promoting && !isWinner ? 0 : 1,
                }}
              >
                <div className="h-16 flex items-center">
                  <Avatar
                    name={n.userName}
                    url={n.profilePictureUrl}
                    size={64}
                    glow={promoting && isWinner}
                  />
                </div>
                {/* min-h + items-end keeps the row aligned while pulling the
                    name down close to the value (4-6 px gap, was 10+ with the
                    old fixed h-10 centering). */}
                <div className="mt-1 min-h-[2.4rem] flex items-end justify-center font-extrabold text-sm leading-tight text-center">
                  {n.userName}
                </div>
                <div
                  className="mt-1 h-5 flex items-center justify-center text-sm font-bold text-[#34d399] transition-opacity duration-200"
                  style={{ opacity: revealed ? 1 : 0 }}
                >
                  {revealed ? formatCountSample(current, n.value) : ' '}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * Format an in-flight count-up value so it mirrors the final `value` string's
 * style — same decimal count, fr-locale comma if present, suffix preserved
 * verbatim. Example: progress * target = 37.2, sample = "48 toopils" →
 * "37 toopils"; sample = "1,83 buts/match" → "1,42 buts/match".
 */
function formatCountSample(current: number, sample: string): string {
  const match = sample.match(/^(-?\d+(?:[.,]\d+)?)(.*)$/);
  if (!match) return sample;
  const numStr = match[1];
  const rest = match[2];
  const comma = numStr.includes(',');
  const decimalPart = comma ? numStr.split(',')[1] : numStr.includes('.') ? numStr.split('.')[1] : '';
  const decimals = decimalPart ? decimalPart.length : 0;
  let formatted = current.toFixed(decimals);
  if (comma) formatted = formatted.replace('.', ',');
  return formatted + rest;
}

function PersonalSlide({ personal, year }: { personal: PersonalBilan; year: number }) {
  return (
    <div className="h-full flex flex-col items-center justify-center text-center px-6">
      <SectionTitle>Ton année {year}</SectionTitle>
      <div className="mt-4">
        <Avatar name={personal.userName} url={personal.profilePictureUrl} size={110} glow />
      </div>
      <div className="mt-3 font-extrabold text-2xl">{personal.userName}</div>
      <div className="mt-4 grid grid-cols-2 gap-3 w-full max-w-sm">
        <SmallStat n={personal.points} label="points" />
        <SmallStat n={personal.toopils} label="toopils" gold />
        <SmallStat n={`#${personal.rank}`} label={`sur ${personal.totalPlayers}`} />
        {personal.bestDay ? (
          <SmallStat n={personal.bestDay.points} label={`pts · ${formatDateFr(personal.bestDay.date, 'short')}`} />
        ) : (
          <SmallStat n="—" label="meilleure journée" />
        )}
      </div>
      <div className="mt-6 w-full max-w-sm animate-[fadeInUp_0.6s_1.5s_both]">
        {personal.awardsWon.length > 0 && (
          <>
            <div className="text-xs opacity-70 uppercase tracking-wider mb-1">🏆 Trophées gagnés</div>
            <div className="text-sm font-extrabold">{personal.awardsWon.join(' · ')}</div>
          </>
        )}
        {personal.awardNominations.length > 0 && (
          <>
            <div className="text-xs opacity-70 uppercase tracking-wider mt-3 mb-1">Nominations</div>
            <div className="text-xs opacity-80">{personal.awardNominations.join(' · ')}</div>
          </>
        )}
        {personal.awardsWon.length === 0 && personal.awardNominations.length === 0 && (
          <div className="text-xs opacity-60">Pas de trophée cette année — à {year + 1}&nbsp;!</div>
        )}
      </div>
    </div>
  );
}

function NobodyRightSlide({ data }: { data: BilanOutput }) {
  const chips = data.nobodyRightGames;
  // Deterministic pseudorandom side/axis/offset assignment so re-renders don't
  // shuffle the trajectories. Each chip gets a side ('l' | 'r' | 't' | 'b'),
  // a perpendicular-axis offset in percent, a duration in seconds (10–16s)
  // and a staggered animation-delay so the first few appear immediately and
  // more keep arriving over the slide's lifetime.
  const trajectories = useMemo(() => {
    const sides: Array<'l' | 'r' | 't' | 'b'> = ['l', 'r', 't', 'b'];
    const out: Array<{ side: 'l' | 'r' | 't' | 'b'; cross: number; duration: number; delay: number }> = [];
    let seed = 7;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < chips.length; i++) {
      const side = sides[Math.floor(rand() * sides.length)];
      // Horizontal movers (l, r) get a vertical offset between 10% and 80%.
      // Vertical movers (t, b) get a horizontal offset in the same range.
      const cross = 10 + rand() * 70;
      const duration = 7 + rand() * 4;         // 7 – 11 s cross-card transit
      // 0.25 s stagger keeps a steady ~6-8 pills in flight at any moment
      // once the slide has warmed up for a second or two.
      const delay = i * 0.25;
      out.push({ side, cross, duration, delay });
    }
    return out;
  }, [chips.length]);

  return (
    <div className="h-full relative overflow-hidden">
      {chips.map((m, i) => (
        <FlyChip key={i} match={m} trajectory={trajectories[i]} />
      ))}
      <div className="absolute inset-0 grid place-items-center pointer-events-none">
        <div className="bg-[#0d0f0e] rounded-3xl px-6 py-6 text-center shadow-[0_0_80px_40px_rgba(13,15,14,0.85)] animate-[popIn_0.5s_both] max-w-[85%]">
          <div className="font-black text-7xl sm:text-8xl text-[#F5C542] leading-none">{data.nobodyRightCount}</div>
          <div className="mt-2 text-lg sm:text-xl font-extrabold leading-tight">
            matchs où personne<br />n'a trouvé le bon résultat
          </div>
          <div className="mt-2 text-sm opacity-80">0 point pour tout le monde</div>
        </div>
      </div>
    </div>
  );
}

// Memoise so the showHint state change on the player frame doesn't re-render
// each chip and risk restarting its CSS animation. The trajectory object is
// referentially stable (useMemo in NobodyRightSlide).
const FlyChip = memo(function FlyChip({
  match,
  trajectory,
}: {
  match: { homeTeamName: string; homeTeamLogo: string | null; awayTeamName: string; awayTeamLogo: string | null; homeScore: number; awayScore: number };
  trajectory: { side: 'l' | 'r' | 't' | 'b'; cross: number; duration: number; delay: number };
}) {
  const { side, cross, duration, delay } = trajectory;
  const horizontal = side === 'l' || side === 'r';
  // Anchor the chip at one edge of the card and let the keyframes translate it
  // all the way across. Horizontal movers anchor top:<cross>%, left:0 and
  // translate(X). Vertical movers anchor left:<cross>%, top:0 and translate(Y).
  const style: React.CSSProperties = horizontal
    ? { top: `${cross}%`, left: 0 }
    : { left: `${cross}%`, top: 0 };
  return (
    <div
      className="absolute flex items-center gap-2 bg-black/80 border border-white/10 rounded-full px-3 py-2 whitespace-nowrap font-bold text-xs sm:text-sm"
      style={{
        ...style,
        // `backwards` fill-mode holds the chip at the 0 % keyframe (offscreen,
        // opacity 0) during animation-delay. Without it the default `none`
        // fill-mode leaves it visible at the anchor point until the delay
        // elapses, so all late-delay chips stack at the top/left corner.
        // No `will-change`: a transform animation gets its own compositor
        // layer implicitly, and promoting 36 layers eagerly is what we are
        // trying NOT to do on low-end Android GPUs.
        animation: `bilan-fly-${side} ${duration}s ${delay}s linear infinite backwards`,
      }}
    >
      <TeamLogo name={match.homeTeamName} logo={match.homeTeamLogo} small />
      <span>{match.homeTeamName}</span>
      <span className="text-[#F5C542] font-black">{match.homeScore}-{match.awayScore}</span>
      <span>{match.awayTeamName}</span>
      <TeamLogo name={match.awayTeamName} logo={match.awayTeamLogo} small />
    </div>
  );
});

// --- Small building blocks ----------------------------------------------

// A dominant number + a small unit next to it. The number always wins the
// composition: unit is ~35 % of its size, white at 70 %. Used by the day-stat
// slides in place of the old "{n} unit" plain-text line.
function ValueWithUnit({ value, unit }: { value: string; unit: string }) {
  return (
    <div className="mt-2 flex items-baseline justify-center gap-2">
      <span className="font-black leading-none text-[#34d399]" style={{ fontSize: 'clamp(56px, 18vw, 80px)' }}>
        {value}
      </span>
      <span className="font-extrabold text-white/70" style={{ fontSize: 'clamp(16px, 5vw, 22px)' }}>
        {unit}
      </span>
    </div>
  );
}

// Compact context chips row: date · [logo + name] · "X pts en Y matchs" etc.
// Same visual language as the other dark-tinted cards (bg-white/5 / border-white/10).
function ContextChips({ chips }: { chips: Array<{ label: string; logo?: string | null }> }) {
  return (
    <div className="mt-4 flex flex-wrap justify-center gap-1.5 max-w-xs">
      {chips.map((c, i) => (
        <div
          key={i}
          className="flex items-center gap-1.5 rounded-full bg-white/5 border border-white/10 px-2.5 py-1 text-[11px] font-semibold"
        >
          {c.logo ? (
            // Dark-on-dark crests (UCL, Europa League…) vanish on the near-black
            // chip, so sit the logo on the same tiny white rounded tile the
            // competitions slide uses — small p-[2px] so the crest still reads.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={c.logo}
              alt=""
              className="w-[18px] h-[18px] object-contain bg-white rounded p-[2px]"
            />
          ) : null}
          <span className="whitespace-nowrap">{c.label}</span>
        </div>
      ))}
    </div>
  );
}

// One compact runner-up row — same shell as the podium cards. Rank circle,
// small avatar, name (bold) + muted date, green value aligned right.
function RunnerUpRow({
  rank,
  name,
  avatarUrl,
  date,
  value,
}: {
  rank: number;
  name: string;
  avatarUrl: string | null;
  date: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-white/5 border border-white/10 px-3 py-2">
      <div className="w-6 h-6 rounded-full bg-white/10 grid place-items-center text-[11px] font-black">
        {rank}
      </div>
      <Avatar name={name} url={avatarUrl} size={32} />
      <div className="flex-1 text-left min-w-0">
        <div className="font-extrabold text-sm leading-tight truncate">{name}</div>
        <div className="text-[11px] opacity-60 leading-tight">{formatDateFr(date, 'short')}</div>
      </div>
      <div className="font-extrabold text-sm text-[#34d399]">{value}</div>
    </div>
  );
}

function Stat({ n, label, gold }: { n: number; label: string; gold?: boolean }) {
  return (
    <div className="rounded-2xl bg-white/5 border border-white/10 p-5 animate-[fadeInUp_0.5s_both]">
      <div className={`font-black text-4xl sm:text-5xl leading-none ${gold ? 'text-[#F5C542]' : 'text-[#34d399]'}`}>
        {n.toLocaleString('fr-FR')}
      </div>
      <div className="mt-2 text-xs sm:text-sm uppercase tracking-[0.2em] opacity-80">{label}</div>
    </div>
  );
}

function SmallStat({ n, label, gold }: { n: number | string; label: string; gold?: boolean }) {
  return (
    <div className="rounded-xl bg-white/5 border border-white/10 py-3">
      <div className={`font-black text-2xl sm:text-3xl leading-none ${gold ? 'text-[#F5C542]' : 'text-[#34d399]'}`}>
        {typeof n === 'number' ? n.toLocaleString('fr-FR') : n}
      </div>
      <div className="mt-1 text-[10px] uppercase tracking-wider opacity-70">{label}</div>
    </div>
  );
}

function Avatar({ url, name, size, glow }: { url: string | null; name: string; size: number; glow?: boolean }) {
  const borderClass = glow ? 'border-[#F5C542] shadow-[0_0_30px_rgba(245,197,66,0.5)]' : 'border-[#00A36C]';
  const initials = name.slice(0, 2).toUpperCase();
  if (!url) {
    return (
      <div
        className={`rounded-full border-4 ${borderClass} bg-white/10 grid place-items-center font-extrabold`}
        style={{ width: size, height: size, fontSize: size * 0.3 }}
      >
        {initials}
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return (
    <img
      src={url}
      alt=""
      className={`rounded-full object-cover border-4 ${borderClass} bg-black/40`}
      style={{ width: size, height: size }}
    />
  );
}

function TeamLogo({ name, logo, small }: { name: string; logo: string | null; small?: boolean }) {
  const sz = small ? 24 : 40;
  if (!logo) {
    return (
      <div className="rounded-full bg-white/10 grid place-items-center text-[10px] font-bold" style={{ width: sz, height: sz }}>
        {name.slice(0, 3).toUpperCase()}
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={logo} alt="" className="object-contain" style={{ width: sz, height: sz }} />;
}

// --- Formatting ----------------------------------------------------------

function formatDateFr(iso: string, variant: 'full' | 'short' = 'full'): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (variant === 'short') return dt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return dt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

function formatFloatFr(n: number): string {
  return n.toFixed(2).replace('.', ',');
}
