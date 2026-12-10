/**
 * BilanOverlay — Spotify-Wrapped / Instagram-Stories-style recap player.
 *
 * Shape (Instagram Stories):
 *   • Opens as a full-screen modal portaled into document.body.
 *   • Thin segmented progress bars at the very top (one segment per slide).
 *   • Header row below the bars: Toopil logo avatar + "Le Bilan <year>" +
 *     elapsed label on the left, pause/play + mute + X on the right.
 *   • Tap zones: left 1/3 of the card = previous, right 2/3 = next.
 *     Press-and-hold anywhere pauses and HIDES the header chrome.
 *   • Desktop: round chevron buttons outside the card + arrow keys + space
 *     (pause). Esc or swipe-down closes.
 *   • Reveal step is award-only. Podiums and "ton année" play straight through.
 *   • First slide is still "Commencer" so audio can autoplay after a user
 *     gesture; it looks like a story slide (not a start screen).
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
  | { kind: 'intro-start'; dur: number }
  | { kind: 'competitions'; dur: number }
  | { kind: 'numbers'; dur: number }
  | { kind: 'podium-completed'; dur: number; podium: CompetitionPodium }
  | { kind: 'king'; dur: number }
  | { kind: 'most-points-day'; dur: number }
  | { kind: 'best-day-average'; dur: number }
  | { kind: 'festival'; dur: number }
  | { kind: 'nobody-right'; dur: number }
  | { kind: 'scores'; dur: number }
  | { kind: 'ceremony-intro'; dur: number }
  | { kind: 'award'; dur: number; award: Award }
  | { kind: 'podium-inprogress'; dur: number; podium: CompetitionPodium }
  | { kind: 'personal'; dur: number; personal: PersonalBilan }
  | { kind: 'outro'; dur: number };

// Target durations tuned so text has time to be read (shorter than IG stories
// which are 7 s fixed — reading fewer lines is quicker here).
function buildSlides(data: BilanOutput, me: PersonalBilan | null): Slide[] {
  const s: Slide[] = [];
  s.push({ kind: 'intro-start', dur: 0 /* waits for the "Commencer" tap */ });
  if (data.competitions.length > 0) s.push({ kind: 'competitions', dur: 7 });
  s.push({ kind: 'numbers', dur: 8 });
  for (const p of data.podiums) {
    if (p.entries.length === 0) continue;
    s.push({ kind: 'podium-completed', dur: 9, podium: p });
  }
  if (data.kingOfYear.length > 0) s.push({ kind: 'king', dur: 8 });
  if (data.mostPointsInADay.length > 0) s.push({ kind: 'most-points-day', dur: 7 });
  if (data.bestDayAverage.length > 0) s.push({ kind: 'best-day-average', dur: 9 });
  if (data.festival.length > 0) s.push({ kind: 'festival', dur: 7 });
  if (data.nobodyRightCount > 0) s.push({ kind: 'nobody-right', dur: 11 });
  if (data.topBetScore.count > 0 || data.topActualScore.count > 0) s.push({ kind: 'scores', dur: 9 });
  if (data.awards.some(a => a.nominees.length > 0)) {
    s.push({ kind: 'ceremony-intro', dur: 4 });
    for (const award of data.awards) {
      if (award.nominees.length === 0) continue;
      // The slide holds at the reveal point; the full-segment budget is just
      // the FILLING time before the reveal pill appears + the reveal animation.
      s.push({ kind: 'award', dur: 999, award });
    }
  }
  if (data.inProgressPodium && data.inProgressPodium.entries.length > 0) {
    s.push({ kind: 'podium-inprogress', dur: 9, podium: data.inProgressPodium });
  }
  if (me) s.push({ kind: 'personal', dur: 10, personal: me });
  s.push({ kind: 'outro', dur: 7 });
  return s;
}

// Progress-bar budget (seconds). Award slides pause here and resume after the
// reveal tap, so the SEGMENT shown to the viewer fills over this many seconds
// of visible time, not the slide's `dur` (which may be 999).
function fillBudget(slide: Slide): number {
  if (slide.kind === 'award') return 5.5;          // nominees fade-in time
  if (slide.kind === 'nobody-right') return 11;
  if (slide.kind === 'intro-start') return Infinity; // never auto-advances
  return slide.dur;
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
   *  (modal over dashboard); 'dark' paints a plain black backdrop. */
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
  const [elapsed, setElapsed] = useState(0);   // 0..1 within current slide
  const [paused, setPaused] = useState(false); // user press-and-hold
  const [awardRevealed, setAwardRevealed] = useState(false);
  const [muted, setMuted] = useState(false);
  const [started, setStarted] = useState(false); // becomes true after "Commencer"
  const [holding, setHolding] = useState(false); // used to hide chrome while holding
  const lastFrameRef = useRef<number | null>(null);
  const touchStart = useRef<{ x: number; y: number; t: number; holdTimer: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const slide = slides[index] ?? slides[0];
  const total = slides.length;
  const isAward = slide.kind === 'award';
  const isStart = slide.kind === 'intro-start';
  const budget = fillBudget(slide);

  // Reset per-slide state when index changes.
  useEffect(() => {
    setElapsed(0);
    setAwardRevealed(false);
    lastFrameRef.current = null;
  }, [index]);

  // When the player is "started", the first-slide (intro-start) still has
  // `dur = 0` and `budget = Infinity` so it stays visible until the viewer
  // taps Commencer — which also increments `index` to 1.

  // Visible-time ticker.
  useEffect(() => {
    let raf = 0;
    const tick = (t: number) => {
      if (lastFrameRef.current == null) lastFrameRef.current = t;
      const dt = (t - lastFrameRef.current) / 1000;
      lastFrameRef.current = t;
      if (!paused && !isStart) {
        setElapsed(e => {
          // Award slides pause their segment-fill at 1 if the winner hasn't
          // been revealed yet. After the reveal they resume filling with a
          // short tail (REVEAL_TAIL seconds) and then auto-advance.
          if (isAward) {
            if (!awardRevealed) return Math.min(1, e + dt / budget);
            const total = budget + REVEAL_TAIL;
            return Math.min(1, e + dt / total);
          }
          return Math.min(1, e + dt / budget);
        });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paused, isAward, isStart, awardRevealed, budget]);

  const advance = useCallback(() => setIndex(i => Math.min(i + 1, total - 1)), [total]);
  const back = useCallback(() => setIndex(i => Math.max(i - 1, 0)), []);

  // Auto-advance when a segment fills — for awards, only once revealed.
  useEffect(() => {
    if (elapsed >= 1) {
      if (isAward && !awardRevealed) return;
      if (index < total - 1) advance();
    }
  }, [elapsed, isAward, awardRevealed, advance, index, total]);

  // Keyboard controls.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') { tapRight(); }
      else if (e.key === 'ArrowLeft') { back(); }
      else if (e.key === 'Escape') { onClose(); }
      else if (e.key === ' ') { e.preventDefault(); setPaused(p => !p); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slide, awardRevealed, index, total]);

  const tapRight = () => {
    if (isStart) { setStarted(true); advance(); return; }
    if (isAward && !awardRevealed) { setAwardRevealed(true); return; }
    if (index < total - 1) advance();
    else onClose();
  };

  // Pointer handling: left-third = back, right = forward, press-and-hold = pause,
  // swipe-down = close.
  const onPointerDown = (e: React.PointerEvent) => {
    if (isStart) return; // the big Commencer button handles taps itself
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const timer = window.setTimeout(() => { setHolding(true); setPaused(true); }, 220);
    touchStart.current = { x: e.clientX, y: e.clientY, t: performance.now(), holdTimer: timer };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = touchStart.current;
    setPaused(false); setHolding(false);
    if (!start) return;
    clearTimeout(start.holdTimer);
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const moved = Math.abs(dx) + Math.abs(dy) > 10;
    const held = performance.now() - start.t > 220;
    if (moved) {
      // swipe down closes
      if (dy > 80 && Math.abs(dy) > Math.abs(dx)) onClose();
    } else if (!held) {
      const xInCard = e.clientX - rect.left;
      // Left third = back; right two-thirds = forward (Instagram behaviour).
      if (xInCard < rect.width / 3) back();
      else tapRight();
    }
    touchStart.current = null;
  };

  // Music: fade between anthem and award-ceremonies tracks.
  const inCeremony = slide.kind === 'ceremony-intro' || isAward;
  useMusic({ ceremony: inCeremony, muted, armed: started });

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

      {/* Instagram-style framing wrapper.
          Mobile: vertical flex — thin top black strip (safe area + 8px),
          the card filling the middle, bottom black strip (safe area + 60px)
          hosting a muted "toopil.app" caption where IG shows its message bar.
          Desktop: centres the 9:16 card in the viewport. */}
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
          onPointerCancel={() => { setPaused(false); setHolding(false); touchStart.current = null; }}
        >
          <BackgroundBlobs />

          {/* Subtle dark top gradient so chrome stays readable on every slide. */}
          <div
            className="absolute inset-x-0 top-0 h-[90px] z-20 pointer-events-none transition-opacity duration-200"
            style={{
              opacity: holding ? 0 : 1,
              background: 'linear-gradient(to bottom, rgba(0,0,0,0.55), rgba(0,0,0,0))',
            }}
            aria-hidden
          />

          {/* Instagram-style chrome — inside the card, over its top edge.
              Hidden while holding to pause. */}
          <div
            className="absolute inset-x-0 top-0 z-30 transition-opacity duration-200"
            style={{ opacity: holding ? 0 : 1 }}
          >
            <div className="px-2 pt-2">
              <ProgressBars count={total} index={index} progress={elapsed} />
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
              year={year}
              onStart={() => { setStarted(true); setIndex(i => (i === 0 ? 1 : i)); }}
            />
          </div>

          {/* Reveal pill — only on award slides, only until the tap fires. */}
          {isAward && !awardRevealed && elapsed >= 0.98 && (
            <div className="absolute left-0 right-0 bottom-6 z-20 grid place-items-center pointer-events-none">
              <div className="px-5 py-3 rounded-full bg-white text-[#0d0f0e] font-extrabold text-sm animate-pulse shadow-lg">
                👆 Touchez pour révéler le gagnant
              </div>
            </div>
          )}

          {paused && !isStart && (
            <div className="absolute inset-0 grid place-items-center z-20 pointer-events-none">
              <div className="text-6xl opacity-40">⏸</div>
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

const REVEAL_TAIL = 2.5; // extra seconds after the winner reveal before auto-advance

// --- Header pieces -------------------------------------------------------

const ProgressBars = memo(function ProgressBars({ count, index, progress }: { count: number; index: number; progress: number }) {
  // h-[3px] on the row so segments have a non-zero content height (the padding
  // sits on the outer wrapper). Done segments read full, the current one fills
  // over time, future ones empty.
  return (
    <div className="flex gap-[3px] h-[3px]" aria-hidden>
      {Array.from({ length: count }, (_, i) => {
        const p = i < index ? 1 : i === index ? progress : 0;
        return (
          <div key={i} className="flex-1 rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,0.35)' }}>
            <div
              className="h-full bg-white rounded-full"
              style={{ width: `${Math.round(p * 100)}%`, transition: 'width 60ms linear' }}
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

// --- Music ---------------------------------------------------------------

function useMusic({ ceremony, muted, armed }: { ceremony: boolean; muted: boolean; armed: boolean }) {
  const anthem = useRef<HTMLAudioElement | null>(null);
  const award = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    if (!armed) return;
    const a = new Audio('/bilan/champions-anthem.mp3');
    const b = new Audio('/bilan/award-ceremonies.mp3');
    a.loop = true; b.loop = true; a.volume = 0; b.volume = 0;
    anthem.current = a; award.current = b;
    // The "Commencer" tap is the user gesture that unlocks autoplay.
    a.play().catch(() => { /* file missing or autoplay denied */ });
    b.play().catch(() => { /* file missing or autoplay denied */ });
    return () => { a.pause(); b.pause(); };
  }, [armed]);
  useEffect(() => {
    if (!armed) return;
    const target = ceremony ? award.current : anthem.current;
    const other = ceremony ? anthem.current : award.current;
    if (!target || !other) return;
    const step = () => {
      if (!target || !other) return;
      const targetVol = muted ? 0 : 0.6;
      target.volume = Math.min(target.volume + 0.04, targetVol);
      other.volume = Math.max(other.volume - 0.04, 0);
      if (target.volume < targetVol || other.volume > 0) setTimeout(step, 50);
    };
    step();
  }, [ceremony, muted, armed]);
}

// --- Slide renderer ------------------------------------------------------

function SlideRenderer({ slide, data, awardRevealed, year, onStart }: { slide: Slide; data: BilanOutput; awardRevealed: boolean; year: number; onStart: () => void }) {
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
          <div className="text-xs sm:text-sm font-semibold tracking-[0.3em] uppercase text-[#34d399] mb-4">
            {data.competitions.length} compétitions en {year}
          </div>
          <div className="grid grid-cols-2 gap-3 w-full max-w-sm">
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
          <div className="text-xs sm:text-sm font-semibold tracking-[0.3em] uppercase text-[#34d399] mb-4">
            L'année en chiffres
          </div>
          <div className="grid grid-cols-2 gap-3 w-full max-w-sm">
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
          <div className="text-xs sm:text-sm font-semibold tracking-[0.3em] uppercase text-[#34d399] mb-3">
            Le roi de l'année {year}
          </div>
          <Avatar name={first.userName} url={first.profilePictureUrl} size={160} glow />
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
          <div className="text-xs sm:text-sm font-semibold tracking-[0.3em] uppercase text-[#34d399] mb-3">
            Le plus de points en un jour
          </div>
          <Avatar name={d.userName} url={d.profilePictureUrl} size={140} glow />
          <div className="font-black text-5xl sm:text-6xl mt-4">
            <span className="text-[#34d399]">{d.points}</span> points
          </div>
          <div className="mt-3 text-base sm:text-lg opacity-80">
            {d.userName} · {formatDateFr(d.date)}<br />{d.gamesCount} matchs de {d.competitionName}
          </div>
        </div>
      );
    }
    case 'best-day-average': {
      const [one, ...rest] = data.bestDayAverage;
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <div className="text-xs sm:text-sm font-semibold tracking-[0.3em] uppercase text-[#34d399] mb-1">
            La meilleure journée
          </div>
          <div className="text-xs sm:text-sm opacity-70 mb-3">le plus de points par match (min. 5 matchs)</div>
          <Avatar name={one.userName} url={one.profilePictureUrl} size={130} glow />
          <div className="font-black text-5xl sm:text-6xl mt-4">
            <span className="text-[#34d399]">{formatFloatFr(one.average)}</span> pt/match
          </div>
          <div className="mt-2 text-base opacity-80">
            {one.userName} · {formatDateFr(one.date)}<br />{one.points} points en {one.gamesCount} matchs
          </div>
          {rest.length > 0 && (
            <div className="mt-6 text-xs opacity-70 max-w-xs">
              {rest.slice(0, 3).map((r, i) => (
                <div key={i}>{i + 2}. {r.userName} · {formatFloatFr(r.average)} ({formatDateFr(r.date)})</div>
              ))}
            </div>
          )}
        </div>
      );
    }
    case 'festival':
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <div className="text-xs sm:text-sm font-semibold tracking-[0.3em] uppercase text-[#34d399] mb-3">
            Le festival de buts
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mb-4">Les matchs les plus fous de {year}</div>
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
            <div className="text-[10px] sm:text-xs font-semibold tracking-[0.3em] uppercase text-[#34d399]">Le prono le plus joué</div>
            <div className="font-black text-7xl sm:text-8xl mt-2">{data.topBetScore.label}</div>
            <div className="mt-2 text-sm opacity-80">
              pronostiqué <b className="text-[#34d399]">{data.topBetScore.count}</b> fois en {year}
            </div>
          </div>
          <div className="w-3/4 h-px bg-white/15 my-6" />
          <div className="w-full max-w-sm">
            <div className="text-[10px] sm:text-xs font-semibold tracking-[0.3em] uppercase text-[#F5C542]">Le score final le plus fréquent</div>
            <div className="font-black text-7xl sm:text-8xl mt-2 text-[#F5C542]">{data.topActualScore.label}</div>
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
      return <AwardSlide award={slide.award} revealed={awardRevealed} />;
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
  // No reveal step: everything shows straight through, with each tier fading
  // in from the lowest to the highest to keep the hero shot on #1.
  return (
    <div className="h-full flex flex-col items-center justify-center text-center px-6">
      {podium.competition.logo ? (
        <img src={podium.competition.logo} alt="" className="w-20 h-20 bg-white rounded-xl p-2 object-contain mb-3" />
      ) : (
        <div className="w-20 h-20 bg-white/10 rounded-xl grid place-items-center text-3xl mb-3">🏆</div>
      )}
      <div className="text-xs sm:text-sm font-semibold tracking-[0.3em] uppercase text-[#34d399]">
        {podium.competition.name}{inProgress ? ' · en cours' : ''}
      </div>
      <div className="mt-6 flex items-end justify-center gap-4 w-full max-w-sm">
        <div className="flex-1 flex flex-col items-center opacity-90" style={{ animation: 'fadeInUp 0.6s 1.4s both' }}>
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
        <div className="flex-1 flex flex-col items-center opacity-90" style={{ animation: 'fadeInUp 0.6s 2.0s both' }}>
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

function AwardSlide({ award, revealed }: { award: Award; revealed: boolean }) {
  const winners = award.nominees.slice(0, award.winners);
  const losers = award.nominees.slice(award.winners);
  return (
    <div className="h-full flex flex-col items-center text-center px-5 pt-6">
      <div className="text-5xl sm:text-6xl mb-2 animate-[popIn_0.5s_both]">{award.emoji}</div>
      <div className="font-extrabold text-2xl sm:text-3xl animate-[fadeInUp_0.6s_0.1s_both]">{award.title}</div>
      <div className="mt-1 text-sm opacity-80 max-w-sm animate-[fadeInUp_0.6s_0.3s_both]">{award.description}</div>
      <div className="mt-5 flex-1 w-full max-w-sm">
        {revealed ? (
          <div className="flex flex-col items-center justify-center h-full gap-4 animate-[fadeInUp_0.5s_both]">
            {winners.map(n => (
              <div key={n.userId} className="flex flex-col items-center animate-[popIn_0.6s_both]">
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
        ) : (
          // Nominees appear bottom-up, staggered, so the segment and the
          // slide fill at the same pace. Values reveal 0.3s after the face.
          <div className="grid grid-cols-2 gap-3 pt-2">
            {award.nominees.slice(0, 4).map((n, i) => (
              <div key={n.userId} className="flex flex-col items-center" style={{ animation: `fadeInUp 0.5s ${0.4 + i * 0.6}s both` }}>
                <Avatar name={n.userName} url={n.profilePictureUrl} size={64} />
                <div className="mt-1 font-extrabold text-sm">{n.userName}</div>
                <div className="text-sm font-bold text-[#34d399]" style={{ animation: `fadeInUp 0.4s ${0.7 + i * 0.6}s both` }}>
                  {n.value}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PersonalSlide({ personal, year }: { personal: PersonalBilan; year: number }) {
  return (
    <div className="h-full flex flex-col items-center justify-center text-center px-6">
      <div className="text-xs sm:text-sm font-semibold tracking-[0.3em] uppercase text-[#34d399] mb-3">
        Ton année {year}
      </div>
      <Avatar name={personal.userName} url={personal.profilePictureUrl} size={110} glow />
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
  // The chips cross the card on a looped CSS animation — the player thread
  // never touches React state while they fly.
  const chips = data.nobodyRightGames;
  const sides = useMemo<Array<'l' | 'r' | 't' | 'b'>>(() => {
    const out: Array<'l' | 'r' | 't' | 'b'> = [];
    let seed = 7;
    for (let i = 0; i < chips.length; i++) {
      seed = (seed * 16807) % 2147483647;
      const s = seed % 4;
      out.push(s === 0 ? 'l' : s === 1 ? 'r' : s === 2 ? 't' : 'b');
    }
    return out;
  }, [chips.length]);
  return (
    <div className="h-full relative overflow-hidden">
      {chips.map((m, i) => (
        <FlyChip key={i} match={m} delay={0.4 + i * 0.14} side={sides[i]} />
      ))}
      <div className="absolute inset-0 grid place-items-center pointer-events-none">
        <div className="bg-[#0d0f0e] rounded-3xl px-6 py-6 text-center shadow-[0_0_80px_40px_rgba(13,15,14,0.85)] animate-[popIn_0.5s_both]">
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

function FlyChip({ match, delay, side }: { match: { homeTeamName: string; homeTeamLogo: string | null; awayTeamName: string; awayTeamLogo: string | null; homeScore: number; awayScore: number }; delay: number; side: 'l' | 'r' | 't' | 'b' }) {
  const dir = {
    l: { from: '-80vw 20vh', to: '80vw 40vh' },
    r: { from: '80vw 50vh', to: '-80vw 70vh' },
    t: { from: '10vw -40vh', to: '-10vw 80vh' },
    b: { from: '-10vw 80vh', to: '10vw -40vh' },
  }[side];
  return (
    <div
      className="absolute left-1/2 top-0 flex items-center gap-2 bg-black/80 border border-white/10 rounded-full px-3 py-2 whitespace-nowrap font-bold text-xs sm:text-sm"
      style={{ animation: `fly-${side} 3.6s ${delay}s linear forwards`, willChange: 'transform' }}
    >
      <TeamLogo name={match.homeTeamName} logo={match.homeTeamLogo} small />
      <span>{match.homeTeamName}</span>
      <span className="text-[#F5C542] font-black">{match.homeScore}-{match.awayScore}</span>
      <span>{match.awayTeamName}</span>
      <TeamLogo name={match.awayTeamName} logo={match.awayTeamLogo} small />
      <style jsx>{`
        @keyframes fly-${side} {
          0%   { transform: translate(${dir.from}); opacity: 0; }
          15%  { opacity: 1; }
          85%  { opacity: 1; }
          100% { transform: translate(${dir.to}); opacity: 0; }
        }
      `}</style>
    </div>
  );
}

// --- Small building blocks ----------------------------------------------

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
