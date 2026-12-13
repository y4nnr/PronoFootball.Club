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
 *   • Audio is a single looping bed (chamber-strings) with fade-in on start,
 *     fade-out on close, and pause/resume when the tab is backgrounded.
 *
 * Mounts both from the dashboard banner (as a client-side modal) and from the
 * /bilan/[year] page (as a page-level overlay that returns to /dashboard on
 * close), so the single component owns the entire feature.
 */

import { useSession } from 'next-auth/react';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback, memo } from 'react';
import { createPortal } from 'react-dom';
import type { BilanOutput, PersonalBilan, CompetitionPodium, Award, AwardMatchContext, NextGame, CompetitionRef, BigDay, BestDayAverage } from '../lib/bilan';

/**
 * Card-size context. Density is driven by MEASUREMENT, not viewport
 * breakpoints: PlayerFrame renders each slide at level 0, inspects the
 * resulting layout, and bumps the level up until nothing overflows the
 * card (or the ceiling at level 3 is hit). Each step shrinks the hero
 * avatar, the big number and the gaps; veryDense also drops the last
 * runner row, ultraDense drops one more. Thresholded breakpoints kept
 * missing real devices — for instance a 412×700 card above the old
 * dense:≤640 cutoff still overflowed on Android Chrome with the URL
 * bar up — so correctness now comes from the measurement loop in
 * PlayerFrame, not from a size table.
 */
interface BilanCardSize {
  cardHeight: number;
  slideHeight: number;
  densityLevel: 0 | 1 | 2 | 3;
  dense: boolean;       // densityLevel >= 1 — smaller hero
  veryDense: boolean;   // densityLevel >= 2 — also drops the last runner
  ultraDense: boolean;  // densityLevel >= 3 — smallest + one fewer runner
}
const BilanCardSizeContext = createContext<BilanCardSize>({
  cardHeight: 844, slideHeight: 756, densityLevel: 0,
  dense: false, veryDense: false, ultraDense: false,
});
function useBilanCardSize() { return useContext(BilanCardSizeContext); }

// ---- Slide model --------------------------------------------------------

type ChapterId = 'competitions' | 'numbers' | 'ceremony';

type Slide =
  | { kind: 'intro-start' }
  | { kind: 'chapter'; id: ChapterId; number: number; title: string; emoji: string }
  | { kind: 'competitions' }
  | { kind: 'numbers' }
  | { kind: 'podium-completed'; podium: CompetitionPodium }
  | { kind: 'king' }
  | { kind: 'most-points-day' }
  | { kind: 'best-day-average' }
  | { kind: 'festival' }
  | { kind: 'nobody-right' }
  | { kind: 'top-bet-score' }
  | { kind: 'top-final-score' }
  | { kind: 'award'; award: Award }
  | { kind: 'podium-inprogress'; podium: CompetitionPodium }
  | { kind: 'personal'; personal: PersonalBilan }
  | { kind: 'outro' };

/**
 * Three-chapter story (Task 16h):
 *   1. "Les compétitions" — competitions summary + every podium (completed
 *      THEN in-progress, since the latter is still a competition).
 *   2. "Les chiffres" — year-in-numbers + king + day records + festival +
 *      nobody-right + scores.
 *   3. "La cérémonie des trophées" — every populated award.
 * Each chapter is preceded by a ChapterSlide separator; empty chapters are
 * skipped and the surviving separators keep sequential numbering.
 */
function buildSlides(data: BilanOutput, me: PersonalBilan | null): Slide[] {
  const s: Slide[] = [];
  s.push({ kind: 'intro-start' });

  // Chapter 1 — competitions.
  const ch1: Slide[] = [];
  if (data.competitions.length > 0) ch1.push({ kind: 'competitions' });
  for (const p of data.podiums) {
    if (p.entries.length === 0) continue;
    ch1.push({ kind: 'podium-completed', podium: p });
  }
  if (data.inProgressPodium && data.inProgressPodium.entries.length > 0) {
    ch1.push({ kind: 'podium-inprogress', podium: data.inProgressPodium });
  }

  // Chapter 2 — numbers & records. King moved out of here into chapter 3 as
  // the grand finale (16h add-on), so this chapter is just the stats block.
  const ch2: Slide[] = [];
  ch2.push({ kind: 'numbers' });
  if (data.mostPointsInADay.length > 0) ch2.push({ kind: 'most-points-day' });
  if (data.bestDayAverage.length > 0) ch2.push({ kind: 'best-day-average' });
  if (data.festival.length > 0) ch2.push({ kind: 'festival' });
  if (data.nobodyRightCount > 0) ch2.push({ kind: 'nobody-right' });
  // Two separate slides, next to each other, so each gets its own header +
  // hero + runners and sits in the same chapter-2 template as the other
  // stat slides.
  if (data.topBetScores.length > 0) ch2.push({ kind: 'top-bet-score' });
  if (data.topActualScores.length > 0) ch2.push({ kind: 'top-final-score' });

  // Chapter 3 — awards ceremony, closed by the Ballon d'Or as the finale.
  const ch3: Slide[] = [];
  for (const award of data.awards) {
    if (award.nominees.length === 0) continue;
    ch3.push({ kind: 'award', award });
  }
  if (data.kingOfYear.length > 0) ch3.push({ kind: 'king' });

  // Chapter separators are intentionally minimal: emoji + title only.
  // Nothing else (no logos, no subtitle) so all three slides share the
  // same vertical rhythm.
  const chapters: ReadonlyArray<{ id: ChapterId; title: string; emoji: string; slides: Slide[] }> = [
    { id: 'competitions', title: 'Les compétitions', emoji: '🏟️', slides: ch1 },
    { id: 'numbers',      title: 'Les chiffres',     emoji: '⚽', slides: ch2 },
    { id: 'ceremony',     title: 'La cérémonie des trophées', emoji: '🏆', slides: ch3 },
  ];
  let num = 0;
  for (const c of chapters) {
    if (c.slides.length === 0) continue;
    num += 1;
    s.push({ kind: 'chapter', id: c.id, number: num, title: c.title, emoji: c.emoji });
    s.push(...c.slides);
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
  // The reveal pill appears ~2 s after an award slide's entrance animation
  // finishes (only use of the hint timer now — the generic "continuer" hint
  // was dropped; the progress bars alone signal that another tap is possible).
  const [showRevealPill, setShowRevealPill] = useState(false);
  const touchStart = useRef<{ x: number; y: number; t: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // Measured card height — informational only. Density is chosen by the
  // measure-and-step loop below, not by comparing cardHeight to a table.
  const [cardHeight, setCardHeight] = useState<number>(0);
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const measure = () => setCardHeight(el.getBoundingClientRect().height);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Measure-and-step density. Every state transition (slide navigation,
  // award reveal, award hero reveal) resets the level to 0; the cascade
  // then probes LAYOUT (offsetTop + offsetHeight), not transformed
  // bounding rects, so popIn's scale(0.75) and fadeInUp's translateY(16)
  // can no longer inflate the first measurement and push the slide all
  // the way to ultraDense when it would have fit at level 0 or 1. One
  // step-DOWN is permitted per state when the content sits well above
  // the limit (>120 px headroom) at level > 0 — that way an early
  // bump that was over-eager can be reversed without oscillation.
  const [densityLevel, setDensityLevel] = useState<0 | 1 | 2 | 3>(0);
  const slideWrapperRef = useRef<HTMLDivElement>(null);
  // Phase of the probe loop. 'climbing' bumps on overflow; once a fit is
  // found the phase flips to 'descending', which steps back down on any
  // headroom > HEADROOM; a bump while descending latches 'done' to
  // prevent oscillation.
  const phaseRef = useRef<'climbing' | 'descending' | 'done'>('climbing');
  const STEP_DOWN_HEADROOM = 32;
  const bumpDensity = useCallback(() => {
    setDensityLevel(lv => (lv < 3 ? ((lv + 1) as 0 | 1 | 2 | 3) : lv));
  }, []);
  const stepDownDensity = useCallback(() => {
    setDensityLevel(lv => (lv > 0 ? ((lv - 1) as 0 | 1 | 2 | 3) : lv));
  }, []);
  useLayoutEffect(() => {
    const outer = slideWrapperRef.current;
    if (!outer) return;
    // Layout-based bottom: offsetTop walked up to the slide wrapper,
    // plus offsetHeight. getBoundingClientRect includes transforms; that
    // was the bug — popIn's scale(0.75) shrank the first measurement
    // and fadeInUp's translateY(16) shifted it, so the cascade raced
    // ahead on partial animations.
    const layoutBottom = (el: HTMLElement): number => {
      let top = 0;
      let node: HTMLElement | null = el;
      while (node && node !== outer) {
        top += node.offsetTop;
        const parent = node.offsetParent;
        if (!(parent instanceof HTMLElement)) break;
        node = parent;
      }
      return top + el.offsetHeight;
    };
    // The CTA pill ("Touchez pour révéler le gagnant") is absolute-
    // positioned at the bottom of the card and overlays the slide. On
    // award slides in nominees state it sits on top of the lowest grid
    // row, so the visible content floor is the pill's top edge, not the
    // card's bottom. Find it in the card's subtree and read its top in
    // the same coordinate system as the slide wrapper's content.
    const card = outer.parentElement;
    const pillTopFromWrapper = (): number | null => {
      if (!card) return null;
      const pill = card.querySelector('[data-reveal-pill="1"]');
      if (!(pill instanceof HTMLElement)) return null;
      const pillRect = pill.getBoundingClientRect();
      const outerRect = outer.getBoundingClientRect();
      // 2 px safety margin: layoutBottom uses offsetTop/offsetHeight which
      // round to integers, while the pill rect is sub-pixel. On a 360×640
      // card the grid landed 1.4 px below the pill top but the integer-
      // rounded descendant walk read as flush with it, so the cascade
      // never bumped. Shaving the floor by 2 px forces a bump that the
      // rounded measurement would otherwise miss.
      return pillRect.top - outerRect.top - 2;
    };
    const check = () => {
      const limit = (() => {
        const pill = pillTopFromWrapper();
        if (pill !== null) return pill;
        return outer.clientHeight - 16;
      })();
      let maxBottom = 0;
      outer.querySelectorAll<HTMLElement>('*').forEach(child => {
        if (child.offsetWidth === 0 || child.offsetHeight === 0) return;
        // Only count leaf elements: a flex-1 wrapper's own bottom sits at
        // the card's bottom even when its children (the actual grid)
        // stop far above it, which otherwise reads as 50-px overflow on
        // an award nominees slide whose grid fits fine.
        if (child.childElementCount > 0) return;
        const b = layoutBottom(child);
        if (b > maxBottom) maxBottom = b;
      });
      const overflow = maxBottom - limit;
      if (overflow > 1) {
        // Any bump after we've stepped down this state latches so we
        // don't oscillate; bumps are otherwise always allowed, because
        // content coming on screen after mount (the award reveal pill
        // appears at 2 s) can shrink the effective floor mid-cascade.
        if (phaseRef.current === 'descending') phaseRef.current = 'done';
        bumpDensity();
        return;
      }
      // Fits. Step DOWN once if we're at level > 0 with real headroom
      // (> HEADROOM px). Each successful step-down leaves phase as
      // 'descending' so the next tick can try again; if descending
      // triggers a bump, we latch 'done'.
      if (phaseRef.current === 'done') return;
      if (densityLevel > 0 && -overflow > STEP_DOWN_HEADROOM) {
        phaseRef.current = 'descending';
        stepDownDensity();
      }
      // else: leave phase as 'climbing' so later checks (CTA pill
      // appearing at 2 s, award hero mounting at 2.5 s) can still bump
      // if the layout changes under us.
    };
    check();
    // Re-measure on a spread of settle intervals. The old reason for
    // this (post-animation re-checks) is less critical now — layoutBottom
    // ignores transforms — but ResizeObserver still doesn't fire for
    // in-slide re-renders of the award hero, so these timers stay the
    // safety net that re-probes once content has swapped in.
    const timers = [250, 600, 1200, 2000, 3200].map(ms => window.setTimeout(check, ms));
    const ro = new ResizeObserver(check);
    ro.observe(outer);
    return () => {
      for (const id of timers) window.clearTimeout(id);
      ro.disconnect();
    };
    // awardRevealed/awardAnimDone re-run this so the award slide's grid →
    // hero transition (which grows the content box without changing the
    // outer wrapper size that RO watches) triggers a fresh overflow check.
    // `index` is in the deps too so the cascade restarts on every slide
    // navigation — otherwise an A→B where B's natural density happens to
    // match A's keeps the old slide's cached ResizeObserver and never
    // probes B's layout.
  }, [index, densityLevel, bumpDensity, stepDownDensity, awardRevealed, awardAnimDone]);

  const cardSize = useMemo<BilanCardSize>(() => {
    // Slide wrapper padding: 72 px top + 16 px bottom (PlayerFrame below).
    const slideHeight = Math.max(0, cardHeight - 88);
    return {
      cardHeight,
      slideHeight,
      densityLevel,
      dense: densityLevel >= 1,
      veryDense: densityLevel >= 2,
      ultraDense: densityLevel >= 3,
    };
  }, [cardHeight, densityLevel]);

  const slide = slides[index] ?? slides[0];
  const total = slides.length;
  const isAward = slide.kind === 'award';
  const isStart = slide.kind === 'intro-start';

  // Reset per-slide state when index changes.
  useEffect(() => {
    setAwardRevealed(false);
    setAwardAnimDone(false);
  }, [index]);
  // Reset measured density on every state transition that changes the
  // slide's content: slide navigation, award reveal (grid → ceremony),
  // and award hero reveal (ceremony → hero). The phase latch clears at
  // the same time so the cascade is free to probe the new layout from
  // scratch — climbing up on overflow, then descending as long as
  // headroom exists — instead of carrying the previous state's level
  // over an award hero that could have fit at a looser one.
  useLayoutEffect(() => {
    setDensityLevel(0);
    phaseRef.current = 'climbing';
  }, [index, awardRevealed, awardAnimDone]);

  // Reveal-pill timer — only runs on award slides before the user has tapped
  // to reveal, so there's no work to do elsewhere.
  useEffect(() => {
    setShowRevealPill(false);
    if (!isAward || awardRevealed) return;
    const t = window.setTimeout(() => setShowRevealPill(true), 2000);
    return () => window.clearTimeout(t);
  }, [index, isAward, awardRevealed]);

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

  // Music: a single calm bed that loops through the whole Bilan, trophy
  // ceremony included. The earlier anthem / award-ceremony split felt too
  // aggressive — one soft track reads better under the text.
  useMusic({ muted, armed: started });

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

          {/* key={index} forces a remount on every slide change so CSS
              entrance animations (fadeInUp / popIn with delays) replay even
              on back-to-back same-kind slides — without it React reuses the
              DOM and the podium stagger, award pop-in, etc. play only once.
              awardRevealed / awardAnimDone live in PlayerFrame and reset via
              a separate [index] effect, so remounting the subtree doesn't
              lose them; the music hook lives here too, so it's unaffected;
              NobodyRightSlide's FlyChip trajectories are useMemo'd on a
              deterministic seed, so they're identical across mounts. */}
          <div key={index} ref={slideWrapperRef} data-density={densityLevel} className="absolute inset-0 z-10 pointer-events-none" style={{ paddingTop: '72px', paddingBottom: '16px' }}>
            <BilanCardSizeContext.Provider value={cardSize}>
              <SlideRenderer
                slide={slide}
                data={data}
                awardRevealed={awardRevealed}
                awardAnimDone={awardAnimDone}
                onAwardAnimDone={onAwardAnimDone}
                year={year}
                onStart={() => { setStarted(true); setIndex(i => (i === 0 ? 1 : i)); }}
              />
            </BilanCardSizeContext.Provider>
          </div>

          {/* Reveal prompt on award slides until the winner is revealed —
              the only persistent hint now (the generic "continuer" hint was
              dropped: the progress bars at the top signal the tap already).
              data-reveal-pill tags the outer absolute-positioned box so the
              density cascade can read its top edge and treat it as the
              visible content floor (otherwise the pill overlays the bottom
              row of the nominees grid). */}
          {showRevealPill && (
            <div data-reveal-pill="1" className="absolute left-0 right-0 bottom-6 z-20 grid place-items-center pointer-events-none">
              <div className="px-5 py-3 rounded-full bg-white text-[#0d0f0e] font-extrabold text-sm animate-pulse shadow-lg">
                👆 Touchez pour révéler le gagnant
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
function SectionTitle({ children, accent = 'green', delay = '0s' }: { children: React.ReactNode; accent?: 'green' | 'gold'; delay?: string }) {
  const color = accent === 'gold' ? 'text-[#F5C542]' : 'text-[#34d399]';
  return (
    <div
      className={`font-extrabold uppercase leading-tight ${color}`}
      style={{
        fontSize: 'clamp(22px, 7.3vw, 30px)',
        letterSpacing: '0.08em',
        animation: podiumAnim(FADE_UP, delay),
      }}
    >
      {children}
    </div>
  );
}

/**
 * Shared chapter-2 wrapper: pins the SectionTitle at a fixed Y offset
 * (`pt-10`, ~40 px below the status bar) so every content slide has its
 * title at the SAME position regardless of how tall the body is. Anything
 * below the title stays in normal flow; children decide their own spacing.
 */
function ChapterContent({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-full flex flex-col items-center text-center px-6 pt-10 pb-6">
      {children}
    </div>
  );
}

/**
 * Shared header for every chapter-2 content slide: SectionTitle + optional
 * one-line subtitle in TEXT_SECONDARY. Used instead of hand-rolling the
 * title block on each slide so the title size, colour, offset and the
 * subtitle styling stay locked together.
 */
function SlideHeader({ title, subtitle, accent = 'green', subtitleDelay = '0.6s' }: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  accent?: 'green' | 'gold';
  subtitleDelay?: string;
}) {
  return (
    <>
      <SectionTitle accent={accent}>{title}</SectionTitle>
      {subtitle && (
        <div
          className={`mt-1 ${TEXT_SECONDARY}`}
          style={{ animation: entrance(FADE_UP, subtitleDelay) }}
        >
          {subtitle}
        </div>
      )}
    </>
  );
}

/**
 * Minimal chapter separator: emoji on top, title under it. Same vertical
 * rhythm for all three chapters, nothing else — no kicker, no subtitle,
 * no logos. text-wrap: balance keeps the ceremony title's two lines
 * roughly equal; the shorter titles still fit on one line at 390px.
 */
function ChapterSlide({ title, emoji }: { title: string; emoji: string }) {
  return (
    <div className="h-full flex flex-col items-center justify-center text-center px-6">
      <div
        className="text-[80px] leading-none"
        style={{ animation: entrance(POP_IN, '0.2s') }}
      >
        {emoji}
      </div>
      <div
        className="font-extrabold text-[clamp(36px,10vw,46px)] leading-[1.1] mt-5 max-w-[18ch]"
        style={{ animation: entrance(FADE_UP, '0.55s'), textWrap: 'balance' }}
      >
        {title}
      </div>
    </div>
  );
}

// --- Entrance helpers ----------------------------------------------------

// prefers-reduced-motion is also enforced globally in styles/globals.css by
// collapsing durations/delays to ~0 inside .bilan-card; this hook exists so
// JS-driven count-ups can skip straight to their final value too.
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const h = () => setReduced(mq.matches);
    h();
    mq.addEventListener?.('change', h);
    return () => mq.removeEventListener?.('change', h);
  }, []);
  return reduced;
}

// Count a numeric value from 0 → target over `dur` seconds (ease-out cubic),
// optionally delayed by `delayMs`. Returns the current frame value; the caller
// formats it. Skips the animation entirely under prefers-reduced-motion.
function useCountUp(target: number, dur = 1.0, delayMs = 0): number {
  const reduced = usePrefersReducedMotion();
  const [v, setV] = useState(reduced ? target : 0);
  useEffect(() => {
    if (reduced) { setV(target); return; }
    let raf = 0;
    let startTs: number | null = null;
    const tick = () => {
      const now = performance.now();
      if (startTs === null) startTs = now;
      const elapsed = (now - startTs) / 1000;
      if (elapsed >= dur) { setV(target); return; }
      const t = elapsed / dur;
      const eased = 1 - Math.pow(1 - t, 3);
      setV(eased * target);
      raf = requestAnimationFrame(tick);
    };
    const to = window.setTimeout(() => { raf = requestAnimationFrame(tick); }, delayMs);
    return () => { window.clearTimeout(to); if (raf) cancelAnimationFrame(raf); };
  }, [target, dur, delayMs, reduced]);
  return v;
}

// Integer count-up with fr-FR grouping.
function CountInt({ to, dur = 1.0, delayMs = 0 }: { to: number; dur?: number; delayMs?: number }) {
  const v = useCountUp(to, dur, delayMs);
  return <>{Math.round(v).toLocaleString('fr-FR')}</>;
}

// Float count-up with a given decimal count, fr-FR comma.
function CountFloat({ to, dur = 1.0, delayMs = 0, decimals = 2 }: { to: number; dur?: number; delayMs?: number; decimals?: number }) {
  const v = useCountUp(to, dur, delayMs);
  return <>{v.toFixed(decimals).replace('.', ',')}</>;
}

// "Six Nations 2026" → "Six Nations 2026" (already short).
// "UEFA Champions League 26/27" → "LdC 26/27".
// "FIFA World Cup 2026" → "Mondial 2026".
// Falls back to the raw name for competitions we don't have a canonical
// French shorthand for.
function shortCompetitionName(full: string): string {
  const s = full.trim();
  const uclMatch = s.match(/UEFA\s+Champions\s+League\s*(.*)$/i);
  if (uclMatch) return `LdC ${uclMatch[1]}`.trim();
  const uelMatch = s.match(/UEFA\s+Europa\s+League\s*(.*)$/i);
  if (uelMatch) return `LE ${uelMatch[1]}`.trim();
  const wcMatch = s.match(/(?:FIFA\s+)?World\s+Cup\s*(.*)$/i);
  if (wcMatch) return `Mondial ${wcMatch[1]}`.trim();
  const l1Match = s.match(/Ligue\s*1\s*(.*)$/i);
  if (l1Match) return `L1 ${l1Match[1]}`.trim();
  return s;
}

// --- Paris date formatting (for podium date ranges) ---------------------

function formatParisDay(iso: string, withYear: boolean): string {
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' as const } : {}),
  }).format(new Date(iso));
}

function parisYear(iso: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', year: 'numeric' }).format(new Date(iso));
}

// "16 sept. 2025 – 30 mai 2026", or "7 févr. – 14 mars 2026" when both
// dates fall in the same Paris calendar year.
function formatCompetitionRange(startIso: string, endIso: string): string {
  const sameYear = parisYear(startIso) === parisYear(endIso);
  return `${formatParisDay(startIso, !sameYear)} – ${formatParisDay(endIso, true)}`;
}

// --- Music ---------------------------------------------------------------

const MUSIC_TARGET_VOL = 0.12;    // calm bed under the text
const MUSIC_FADE_IN_MS = 2500;    // very first ramp from silence
const MUSIC_FADE_MUTE_MS = 1500;  // mute / unmute ramp
const MUSIC_FADE_OUT_MS = 1200;   // overlay close
const MUSIC_FADE_RESUME_MS = 800; // returning from a backgrounded tab

function useMusic({ muted, armed }: { muted: boolean; armed: boolean }) {
  const track = useRef<HTMLAudioElement | null>(null);
  // rAF handle for the current fade. A new fade cancels the prior one so
  // mute / visibility changes don't layer competing ramps.
  const fadeRaf = useRef<number | null>(null);
  // True once the initial silence→volume ramp has fired, so later mute
  // flips use the shorter duration instead of the long first-start one.
  const hasFadedIn = useRef(false);
  // Latest muted value, for the visibility handler bound once at mount.
  const mutedRef = useRef(muted);
  useEffect(() => { mutedRef.current = muted; }, [muted]);
  // Was the music audibly playing when the tab went to the background?
  // If so, resume on revisit. Nothing resumes if the user muted or closed.
  const pausedForHidden = useRef(false);

  useEffect(() => {
    if (!armed) return;

    const el = new Audio('/bilan/chamber-strings.mp3');
    el.loop = true;
    el.volume = 0;
    track.current = el;
    hasFadedIn.current = false;
    pausedForHidden.current = false;
    // The "Commencer" tap is the user gesture that unlocks autoplay.
    el.play().catch(() => { /* file missing or autoplay denied */ });

    const cancelFade = () => {
      if (fadeRaf.current !== null) {
        cancelAnimationFrame(fadeRaf.current);
        fadeRaf.current = null;
      }
    };

    const onHide = () => {
      if (!track.current) return;
      // Snapshot whether the track was audible, so we only resume what
      // the user hadn't silenced via the mute button.
      pausedForHidden.current = track.current.volume > 0.001;
      cancelFade();
      track.current.pause();
    };
    const onShow = () => {
      if (document.hidden) return;
      if (!pausedForHidden.current) return;
      if (!track.current) return;
      pausedForHidden.current = false;
      // Autoplay is still unlocked from the earlier user gesture, so this
      // play() promise succeeds after visibility returns on Android Chrome.
      track.current.play().catch(() => {});
      runFade([
        { el: track.current, to: mutedRef.current ? 0 : MUSIC_TARGET_VOL },
      ], MUSIC_FADE_RESUME_MS);
    };
    const onVisibility = () => { if (document.hidden) onHide(); else onShow(); };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
      cancelFade();
      // Smooth fade-out then release. The rAF keeps running after the
      // component has unmounted — the Audio object outlives React and
      // gets paused when the ramp reaches zero.
      const start = el.volume;
      const t0 = performance.now();
      const stepOut = (now: number) => {
        const p = Math.min(1, (now - t0) / MUSIC_FADE_OUT_MS);
        const e = 1 - Math.pow(1 - p, 2); // ease-out
        el.volume = start * (1 - e);
        if (p < 1) requestAnimationFrame(stepOut);
        else el.pause();
      };
      requestAnimationFrame(stepOut);
      track.current = null;
    };
  }, [armed]);

  useEffect(() => {
    if (!armed) return;
    const el = track.current;
    if (!el) return;
    const dur = hasFadedIn.current ? MUSIC_FADE_MUTE_MS : MUSIC_FADE_IN_MS;
    hasFadedIn.current = true;
    runFade([{ el, to: muted ? 0 : MUSIC_TARGET_VOL }], dur);
  }, [muted, armed]);

  // Shared fade: rAF ease-in-out so volume ramps sound musical rather
  // than linear. Cancels any in-flight fade so a new one doesn't fight
  // it over the same element.
  function runFade(targets: { el: HTMLAudioElement; to: number }[], durationMs: number) {
    if (fadeRaf.current !== null) {
      cancelAnimationFrame(fadeRaf.current);
      fadeRaf.current = null;
    }
    const starts = targets.map(t => t.el.volume);
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / durationMs);
      const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      targets.forEach((t, i) => {
        const v = starts[i] + (t.to - starts[i]) * e;
        t.el.volume = Math.max(0, Math.min(1, v));
      });
      if (p < 1) {
        fadeRaf.current = requestAnimationFrame(tick);
      } else {
        fadeRaf.current = null;
      }
    };
    fadeRaf.current = requestAnimationFrame(tick);
  }
}

// --- Slide renderer ------------------------------------------------------

function SlideRenderer({ slide, data, awardRevealed, awardAnimDone, onAwardAnimDone, year, onStart }: { slide: Slide; data: BilanOutput; awardRevealed: boolean; awardAnimDone: boolean; onAwardAnimDone: () => void; year: number; onStart: () => void }) {
  switch (slide.kind) {
    case 'intro-start':
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6 pointer-events-auto">
          <div className="text-[13px] font-semibold tracking-[0.4em] uppercase text-white/75 mb-3" style={{ animation: entrance(FADE_UP, '0.1s') }}>Toopil présente</div>
          <div className="font-black text-5xl sm:text-6xl leading-none" style={{ animation: entrance(FADE_UP, '0.35s') }}>LE BILAN</div>
          <div className="font-black text-7xl sm:text-8xl leading-none text-[#34d399] mt-1" style={{ animation: entrance(POP_IN, '0.6s') }}>{year}</div>
          <p className={`mt-6 ${TEXT_SECONDARY} max-w-sm`} style={{ animation: entrance(FADE_UP, '1.0s') }}>
            Une année de pronos.
          </p>
          <button
            onClick={e => { e.stopPropagation(); onStart(); }}
            className="mt-10 px-8 py-4 rounded-full bg-[#00A36C] hover:bg-[#1dc686] transition font-extrabold uppercase tracking-widest text-sm shadow-[0_8px_30px_rgba(0,163,108,0.5)]"
            style={{ animation: entrance(POP_IN, '1.4s') }}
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
            {data.competitions.map((c, i) => (
              <div
                key={c.id}
                className="rounded-2xl bg-white/5 border border-white/10 p-4 flex flex-col items-center gap-2"
                style={{ animation: entrance(POP_IN, `${0.35 + i * 0.15}s`) }}
              >
                {c.logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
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
        <ChapterContent>
          <SlideHeader title="L'année en chiffres" subtitle="un toopil = un score exact" />
          <div className="grid grid-cols-2 gap-3 w-full max-w-sm mt-6">
            <Stat n={data.numbers.matches}  label="matchs"  delayMs={400} />
            <Stat n={data.numbers.bets}     label="pronos"  delayMs={550} />
            <Stat n={data.numbers.points}   label="points"  delayMs={700} />
            <Stat n={data.numbers.toopils}  label="toopils" delayMs={850} gold />
          </div>
        </ChapterContent>
      );
    case 'podium-completed':
    case 'podium-inprogress':
      return <PodiumSlide podium={slide.podium} inProgress={slide.kind === 'podium-inprogress'} />;
    case 'king':
      return <KingSlide data={data} year={year} />;
    case 'most-points-day':
      return (
        <DayStatSlide<BigDay>
          title="Le plus de points en une journée"
          subtitle="le total de points sur une seule journée"
          valueFormat="int"
          unit="points"
          entries={data.mostPointsInADay}
          numericValueOf={r => r.points}
          tailOf={r => `${r.gamesCount} matchs`}
          runnerFormat={r => `${r.points} pts`}
        />
      );
    case 'best-day-average':
      return (
        <DayStatSlide<BestDayAverage>
          title="La meilleure journée"
          subtitle="le plus de points par match (min. 5 matchs)"
          valueFormat="float2"
          unit="pt / match"
          entries={data.bestDayAverage}
          numericValueOf={r => r.average}
          tailOf={r => `${r.points} pts en ${r.gamesCount} matchs`}
          runnerFormat={r => formatFloatFr(r.average)}
        />
      );
    case 'festival': {
      return (
        <ChapterContent>
          <SlideHeader title="Le festival de buts" subtitle={`les matchs les plus prolifiques de ${year}`} />
          <div className="flex flex-col gap-3 w-full max-w-sm mt-5">
            {data.festival.map((m, i) => {
              const cardDelayMs = 450 + i * 250;
              const total = m.homeScore + m.awayScore;
              return (
                <div
                  key={i}
                  className="rounded-2xl bg-white/5 border border-white/10 p-3 flex flex-col items-center gap-1"
                  style={{ animation: entrance(FADE_RIGHT, `${cardDelayMs / 1000}s`) }}
                >
                  <div className="flex items-center justify-center gap-3 w-full">
                    <TeamLogo name={m.homeTeamName} logo={m.homeTeamLogo} />
                    <div className="text-[15px] font-semibold flex-1 text-right truncate">{m.homeTeamName}</div>
                    <div className="font-black text-2xl sm:text-3xl text-[#F5C542]">
                      <CountInt to={m.homeScore} dur={0.9} delayMs={cardDelayMs + 300} />-<CountInt to={m.awayScore} dur={0.9} delayMs={cardDelayMs + 300} />
                    </div>
                    <div className="text-[15px] font-semibold flex-1 text-left truncate">{m.awayTeamName}</div>
                    <TeamLogo name={m.awayTeamName} logo={m.awayTeamLogo} />
                  </div>
                  {/* Per-card total — computed from THIS match's home+away, so a
                      split pair (4-6 / 1-9) each show their real 10 instead of
                      a single aggregate line that could mid-count-up at 9. */}
                  <div className={`${TEXT_SECONDARY} font-semibold`}>
                    <CountInt to={total} dur={0.9} delayMs={cardDelayMs + 350} /> buts
                  </div>
                </div>
              );
            })}
          </div>
        </ChapterContent>
      );
    }
    case 'nobody-right':
      return <NobodyRightSlide data={data} />;
    case 'top-bet-score': {
      const top = data.topBetScores[0];
      return (
        <ScoreRankingSlide
          title="Le prono le plus joué"
          subtitle={<>pronostiqué <b className="text-[#34d399]"><CountInt to={top.count} dur={1.0} delayMs={700} /></b> fois en {year}</>}
          entries={data.topBetScores}
          heroAccent="green"
          runnerSuffix={n => `${n} fois`}
        />
      );
    }
    case 'top-final-score': {
      const top = data.topActualScores[0];
      return (
        <ScoreRankingSlide
          title="Le score final le plus fréquent"
          subtitle={<><b><CountInt to={top.count} dur={1.0} delayMs={700} /></b> matchs sur <CountInt to={data.numbers.footballMatches} dur={1.0} delayMs={700} /> ont fini sur ce score</>}
          entries={data.topActualScores}
          heroAccent="gold"
          runnerSuffix={n => `${n} matchs`}
        />
      );
    }
    case 'chapter':
      return <ChapterSlide title={slide.title} emoji={slide.emoji} />;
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
    case 'outro': {
      const ng = data.nextGame ?? null;
      const joueurs = Object.keys(data.personals).length;
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <div className="text-lg sm:text-xl font-extrabold leading-tight opacity-90" style={{ animation: entrance(FADE_UP, '0.1s') }}>
            {joueurs} {joueurs === 1 ? 'joueur' : 'joueurs'}<br />
            {data.numbers.bets.toLocaleString('fr-FR')} {data.numbers.bets === 1 ? 'prono' : 'pronos'}<br />
            {data.numbers.toopils} {data.numbers.toopils === 1 ? 'toopil' : 'toopils'}
          </div>
          {ng ? <NextGameBlock game={ng} fallbackYear={year} /> : (
            <div className="font-black text-4xl sm:text-5xl leading-tight mt-8" style={{ animation: entrance(FADE_UP, '0.5s') }}>
              On remet ça<br />en <span className="text-[#34d399]">{year + 1}</span> ?
            </div>
          )}
          <div className="mt-8 px-6 py-3 rounded-full bg-[#00A36C] text-[#04140d] font-extrabold tracking-wider text-sm" style={{ animation: entrance(POP_IN, ng ? '1.4s' : '1.0s') }}>
            toopil.app
          </div>
        </div>
      );
    }
  }
}

// --- Sub-slides ----------------------------------------------------------

// Shared podium entrance animations — one source of truth so PodiumSlide and
// the king slide can't drift apart. Keyframes and durations are identical;
// only the delays differ, because PodiumSlide builds winner-first (classic
// trophy reveal) while the king slide inverts the order so the crescendo
// lands on the king.
const POP_IN = { anim: 'popIn', dur: '0.7s' };
const FADE_UP = { anim: 'fadeInUp', dur: '0.6s' };
const FADE_RIGHT = { anim: 'bilanFadeInRight', dur: '0.5s' };
const DRAW_X = { anim: 'bilanDrawX', dur: '0.6s' };
const podiumAnim = (spec: { anim: string; dur: string }, delay: string) =>
  `${spec.anim} ${spec.dur} ${delay} both`;
// Alias — same helper, just a non-podium-sounding name for the general
// entrance staggers below.
const entrance = podiumAnim;

// Shared secondary-text class (16i). 15 px at 375 px wide, ~16 px on larger
// phones; white at 75 % so it reads cleanly on the dark backdrop. Used on
// every subtitle, context line, muted date, "Nommés : …" caption, and other
// supporting copy. Exceptions: the StoryHeader (Le Bilan 2026 / Toopil) and
// the bottom "toopil.app · Le Bilan 2026" caption, which keep their small
// chrome-sized text.
const TEXT_SECONDARY = 'text-[15px] sm:text-[16px] text-white/75 leading-snug';

function PodiumSlide({ podium, inProgress }: { podium: CompetitionPodium; inProgress: boolean }) {
  const { dense, veryDense, ultraDense } = useBilanCardSize();
  const first = podium.entries.filter(e => e.position === 1);
  const second = podium.entries.filter(e => e.position === 2);
  const third = podium.entries.filter(e => e.position === 3);
  const tieAtFirst = first.length > 1;
  // In-progress podiums add two extra lines (En cours pill + "la suite en
  // janvier"), so the whole column shrinks a notch sooner than a completed
  // one. veryDense collapses to the same compact tier as level 1 since
  // measure-and-step will bump past level 1 only when overflow persists.
  const compact = dense && (inProgress || veryDense);
  const extraCompact = veryDense && inProgress || ultraDense;
  const logoSize   = extraCompact ? 'w-10 h-10' : compact ? 'w-16 h-16' : 'w-20 h-20';
  const logoMb     = extraCompact ? 'mb-1' : compact ? 'mb-2' : 'mb-3';
  const firstSz    = extraCompact ? 64 : compact ? 88 : dense ? 100 : 110;
  const secondSz   = extraCompact ? 44 : compact ? 56 : dense ? 64 : 70;
  const thirdSz    = extraCompact ? 36 : compact ? 48 : dense ? 56 : 60;
  const barFirst   = extraCompact ? 'h-10' : compact ? 'h-16' : 'h-24';
  const barSecond  = extraCompact ? 'h-7'  : compact ? 'h-12' : 'h-16';
  const barThird   = extraCompact ? 'h-4'  : compact ? 'h-7'  : 'h-10';
  const podiumGap  = extraCompact ? 'mt-1' : compact ? 'mt-3' : dense ? 'mt-4' : 'mt-6';
  const nameClass  = extraCompact ? 'text-xs' : 'text-sm';
  const pointsClass = extraCompact ? 'text-base' : 'text-lg';
  const firstNameClass = extraCompact ? 'text-sm' : 'text-lg';
  const firstPointsClass = extraCompact ? 'text-base' : 'text-2xl';
  const rankClass = extraCompact ? 'text-sm' : 'text-xl';
  return (
    <div className="h-full flex flex-col items-center justify-center text-center px-6">
      {podium.competition.logo ? (
        <img src={podium.competition.logo} alt="" className={`${logoSize} bg-white rounded-xl p-2 object-contain ${logoMb}`} />
      ) : (
        <div className={`${logoSize} bg-white/10 rounded-xl grid place-items-center text-3xl ${logoMb}`}>🏆</div>
      )}
      <SectionTitle>
        {podium.competition.name}
      </SectionTitle>
      <div className={`mt-2 ${TEXT_SECONDARY} text-white/70`}>
        {inProgress
          ? `Depuis le ${formatParisDay(podium.startDate, true)}`
          : formatCompetitionRange(podium.startDate, podium.endDate)}
      </div>
      {inProgress && (
        <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 text-white/80 text-[13px] uppercase tracking-wide font-semibold">
          <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" aria-hidden />
          En cours
        </div>
      )}
      <div className={`${podiumGap} flex items-end justify-center gap-4 w-full max-w-sm`}>
        <div className="flex-1 flex flex-col items-center opacity-90" style={{ animation: podiumAnim(FADE_UP, '0.8s') }}>
          {(extraCompact ? second.slice(0, 1) : second).map(p => (
            <div key={p.userId} className="flex flex-col items-center">
              <div className={`${rankClass} font-extrabold text-[#F5C542]`}>2</div>
              <Avatar name={p.userName} url={p.profilePictureUrl} size={secondSz} />
              <div className={`mt-2 font-extrabold ${nameClass}`}>{p.userName}</div>
              <div className={`font-black ${pointsClass} text-[#34d399]`}>{p.points} pts</div>
            </div>
          ))}
          <div className={`w-full ${barSecond} mt-2 rounded-t-xl bg-gradient-to-b from-[#00A36C]/60 to-transparent`} />
        </div>
        <div className="flex-1 flex flex-col items-center" style={{ animation: podiumAnim(POP_IN, '0.2s') }}>
          {/* Ultra-compact: a tied first (3+ people stacked) blows the column
              past the card bottom on 320×568. Show one avatar; the
              "Égalité à la 1ère place" message below already names the tie. */}
          {(extraCompact ? first.slice(0, 1) : first).map(p => (
            <div key={p.userId} className="flex flex-col items-center">
              <div className={`${rankClass} font-extrabold text-[#F5C542]`}>1 🏆</div>
              <Avatar name={p.userName} url={p.profilePictureUrl} size={firstSz} glow />
              <div className={`mt-2 font-extrabold ${firstNameClass}`}>{p.userName}</div>
              <div className={`font-black ${firstPointsClass} text-[#34d399]`}>{p.points} pts</div>
            </div>
          ))}
          <div className={`w-full ${barFirst} mt-2 rounded-t-xl bg-gradient-to-b from-[#00A36C]/70 to-transparent`} />
        </div>
        <div className="flex-1 flex flex-col items-center opacity-90" style={{ animation: podiumAnim(FADE_UP, '1.2s') }}>
          {(extraCompact ? third.slice(0, 1) : third).map(p => (
            <div key={p.userId} className="flex flex-col items-center">
              <div className={`${rankClass} font-extrabold text-[#F5C542]`}>3</div>
              <Avatar name={p.userName} url={p.profilePictureUrl} size={thirdSz} />
              <div className={`mt-2 font-extrabold ${nameClass}`}>{p.userName}</div>
              <div className={`font-black ${pointsClass} text-[#34d399]`}>{p.points} pts</div>
            </div>
          ))}
          <div className={`w-full ${barThird} mt-2 rounded-t-xl bg-gradient-to-b from-[#00A36C]/50 to-transparent`} />
        </div>
      </div>
      {tieAtFirst && !extraCompact && (
        <div className={`${compact ? 'mt-3' : 'mt-6'} ${TEXT_SECONDARY} max-w-xs`}>Égalité à la 1ʳᵉ place</div>
      )}
      {inProgress && !extraCompact && (
        <div className={`${compact ? 'mt-2' : 'mt-4'} ${TEXT_SECONDARY} max-w-xs`}>Rien n'est joué : la suite en janvier</div>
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
/**
 * Prono-le-plus-fou hero: the bet as a big green number, then a compact
 * festival-style match card with the actual final score (smaller), then one
 * muted line "Prono : 7-0 · Mondial 2026 · 14 juin". Only rendered when the
 * award carries match context (lib/bilan.ts populates it exclusively for
 * the 'prono-fou' award — other awards render the plain `value` line).
 */
/**
 * Outro's "Rendez-vous le …" block, driven by the earliest upcoming game
 * across all competitions. Date rendered in Europe/Paris so the user sees
 * the kickoff day the way they'd show up for it. Falls back to the literal
 * "On remet ça en {year+1} ?" inline when the API returns no nextGame.
 */
function NextGameBlock({ game, fallbackYear: _fallbackYear }: { game: NextGame; fallbackYear: number }) {
  const dt = new Date(game.date);
  const parisLong = new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris',
  }).format(dt);
  // Split so the year gets its own green span.
  const parts = parisLong.match(/^(.+?)\s+(\d{4})$/);
  const dayMonth = parts ? parts[1] : parisLong;
  const yr = parts ? parts[2] : '';
  const shortComp = game.competitionName ? shortCompetitionName(game.competitionName) : null;
  return (
    <div className="mt-8 flex flex-col items-center">
      <div className="font-black text-4xl sm:text-5xl leading-tight" style={{ animation: entrance(FADE_UP, '0.5s') }}>
        Rendez-vous le
      </div>
      <div className="font-black text-4xl sm:text-5xl leading-tight mt-1 text-[#34d399]" style={{ animation: entrance(POP_IN, '0.85s') }}>
        {dayMonth} {yr}
      </div>
      {/* Competition line only — no fixture. The API nulls out competitionName
          when several comps play that day so the outro doesn't single out one
          of them. */}
      {game.competitionName && (
        <div className={`mt-3 ${TEXT_SECONDARY} flex items-center justify-center gap-1.5 max-w-[95%]`} style={{ animation: entrance(FADE_UP, '1.15s') }}>
          {game.competitionLogo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={game.competitionLogo} alt="" className="w-5 h-5 object-contain bg-white rounded-[4px] p-[2px]" />
          )}
          <span>{shortComp}</span>
        </div>
      )}
    </div>
  );
}

function PronoFouHero({ match: m }: { match: AwardMatchContext }) {
  const { dense, veryDense, ultraDense } = useBilanCardSize();
  const shortName = shortCompetitionName(m.competitionName);
  // Shrink the three stacked blocks together on short cards — otherwise the
  // Prono-le-plus-fou hero + match card + context block + three loser rows
  // overflow even on 412×700 (seen on Android Chrome with the URL bar).
  // Driven by measure-and-step so the right density is chosen for whatever
  // card height the device actually renders at.
  const heroFontSize = ultraDense
    ? 'clamp(22px, 7vw, 30px)'
    : veryDense
      ? 'clamp(32px, 10vw, 44px)'
      : dense
        ? 'clamp(40px, 12vw, 52px)'
        : 'clamp(44px, 14vw, 60px)';
  const matchCardPad = ultraDense ? 'p-1' : veryDense ? 'p-2' : 'p-2.5';
  const matchGap     = ultraDense ? 'mt-1' : veryDense ? 'mt-2' : 'mt-3';
  const contextGap   = ultraDense ? 'mt-1' : veryDense ? 'mt-1.5' : 'mt-2';
  // Stack context on one line on dense too, not just veryDense — the 3-line
  // date/comp/matchs block is what pushed the 4th loser row off the card at
  // 412×700 above the old dense threshold.
  const contextRow = veryDense || dense || ultraDense;
  // At ultraDense, drop the context line entirely — the match card already
  // shows the fixture, and ultraDense already dropped every loser row, so
  // the extra date/comp info is the easiest line to lose.
  const showContext = !ultraDense;
  return (
    <>
      {/* Hero: the bet. The PRONO is what makes the story — it dominates. */}
      <div
        className="mt-2 font-black leading-none text-[#34d399]"
        style={{ fontSize: heroFontSize }}
      >
        {m.betScore}
      </div>
      {/* Compact match card — festival shell. Final score in gold, smaller
          than the hero bet above it. */}
      <div className={`${matchGap} w-full rounded-2xl bg-white/5 border border-white/10 ${matchCardPad} flex items-center justify-center gap-2`}>
        <TeamLogo name={m.homeTeamName} logo={m.homeTeamLogo} small />
        <div className="text-[11px] flex-1 text-right truncate">{m.homeTeamName}</div>
        <div className="font-extrabold text-base text-[#F5C542]">
          {m.homeScore}-{m.awayScore}
        </div>
        <div className="text-[11px] flex-1 text-left truncate">{m.awayTeamName}</div>
        <TeamLogo name={m.awayTeamName} logo={m.awayTeamLogo} small />
      </div>
      {/* Context — single flex-wrap line on short cards so the date can tuck
          up next to the comp instead of taking its own row. Dropped entirely
          at ultraDense (the match card already carries the fixture). */}
      {showContext && (
        <div className={`${contextGap} ${TEXT_SECONDARY} flex ${contextRow ? 'flex-row flex-wrap' : 'flex-col'} items-center justify-center gap-x-1.5 gap-y-0.5 max-w-[95%]`}>
          <div className="flex items-center justify-center gap-1.5 flex-wrap">
            <span>Prono&nbsp;: {m.betScore}</span>
            <span aria-hidden>·</span>
            {m.competitionLogo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={m.competitionLogo} alt="" className="w-5 h-5 object-contain bg-white rounded-[4px] p-[2px]" />
            )}
            <span>{shortName}</span>
          </div>
          {contextRow && <span aria-hidden>·</span>}
          <div>{formatDateFr(m.date, 'short')}</div>
        </div>
      )}
    </>
  );
}

function AwardSlide({ award, revealed, animDone, onAnimDone }: {
  award: Award;
  revealed: boolean;
  animDone: boolean;
  onAnimDone: () => void;
}) {
  const { dense, veryDense, ultraDense } = useBilanCardSize();
  // Hero sizing — shrink avatar, name and loser row on short cards so the
  // runner rows underneath keep room.
  const heroEmojiClass  = ultraDense ? 'text-3xl' : veryDense ? 'text-4xl' : dense ? 'text-5xl' : 'text-5xl sm:text-6xl';
  const heroTitleClass  = ultraDense ? 'text-lg' : veryDense ? 'text-xl' : dense ? 'text-2xl' : 'text-2xl sm:text-3xl';
  const heroDescClass   = ultraDense ? 'max-w-sm text-[12px]' : veryDense ? 'max-w-sm text-[13px]' : 'max-w-sm';
  const heroPadTop      = ultraDense ? 'pt-2' : veryDense ? 'pt-3' : dense ? 'pt-4' : 'pt-6';
  const heroGap         = ultraDense ? 'mt-2' : veryDense ? 'mt-3' : dense ? 'mt-4' : 'mt-5';
  const winnerAvatarSz  = ultraDense ? 56 : veryDense ? 76 : dense ? 88 : 110;
  const winnerMatchSz   = ultraDense ? 48 : veryDense ? 68 : dense ? 80 : 96;
  const winnerNameClass = ultraDense ? 'text-base' : veryDense ? 'text-xl' : dense ? 'text-2xl' : 'text-2xl sm:text-3xl';
  const coAvatarSz      = ultraDense ? 40 : veryDense ? 52 : dense ? 58 : 64;
  const loserRowClass   = ultraDense ? 'h-[28px]' : veryDense ? 'h-[36px]' : dense ? 'h-[40px]' : 'h-[44px]';
  const loserGap        = ultraDense ? 'mt-1' : veryDense ? 'mt-2' : dense ? 'mt-3' : 'mt-4';
  const rankedTop4 = useMemo(() => award.nominees.slice(0, 4), [award.nominees]);
  const winners = useMemo(() => award.nominees.slice(0, award.winners), [award.nominees, award.winners]);
  // ultraDense drops loser rows so the hero stays visible on tiny viewports
  // (320×568-class). Match-having awards (prono-fou) have a hero that is
  // already match card + bet + context — they drop every loser row at
  // ultraDense. Everybody else keeps all but the lowest.
  const hasMatch = Boolean(award.nominees[0]?.match);
  const losers = useMemo(() => {
    const rest = award.nominees.slice(award.winners);
    if (ultraDense) return hasMatch ? [] : rest.slice(0, Math.max(0, rest.length - 1));
    return rest;
  }, [award.nominees, award.winners, ultraDense, hasMatch]);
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
      <div className={`${heroEmojiClass} ${ultraDense ? 'mb-0.5' : 'mb-2'} animate-[popIn_0.5s_both]`}>{award.emoji}</div>
      <div className={`font-extrabold ${heroTitleClass} animate-[fadeInUp_0.6s_0.1s_both]`}>{award.title}</div>
      <div className={`mt-1 ${TEXT_SECONDARY} ${heroDescClass} animate-[fadeInUp_0.6s_0.3s_both]`}>{award.description}</div>
    </>
  );

  if (animDone) {
    const isCoWinners = winners.length > 1;
    return (
      <div className={`h-full flex flex-col items-center text-center px-5 ${heroPadTop}`}>
        {header}
        <div className={`${heroGap} flex-1 w-full max-w-sm`}>
          <div className="flex flex-col items-center justify-center h-full gap-3 animate-[fadeInUp_0.4s_both]">
            {isCoWinners ? (
              // Condensed co-winner layout: small avatars side by side so all
              // of them fit on 360×740 without clipping. One shared trophy
              // above the row.
              <div className="flex flex-col items-center w-full">
                <div className="text-2xl mb-2">🏆</div>
                <div className="flex items-start justify-center gap-3 w-full">
                  {winners.map(n => (
                    <div key={n.userId} className="flex flex-col items-center flex-1 min-w-0">
                      <Avatar name={n.userName} url={n.profilePictureUrl} size={coAvatarSz} glow />
                      <div className="mt-2 font-black text-base leading-tight truncate w-full">{n.userName}</div>
                      <div className="mt-0.5 text-sm font-extrabold text-[#34d399]">{n.valueLong ?? n.value}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : winners.map(n => (
              <div key={n.userId} className="flex flex-col items-center w-full">
                <div className="text-2xl mb-1">🏆</div>
                <Avatar
                  name={n.userName}
                  url={n.profilePictureUrl}
                  size={n.match ? winnerMatchSz : winnerAvatarSz}
                  glow
                />
                <div className={`mt-3 font-black ${winnerNameClass}`}>{n.userName}</div>
                {n.match ? (
                  <PronoFouHero match={n.match} />
                ) : (
                  /* valueLong takes over on the hero only (Le Prévoyant uses
                     it to switch "52 h avant" → "2 j 4 h avant"); grid +
                     count-up keep the shorter `value` so the counter can
                     parse it. */
                  <div className="mt-1 text-lg font-extrabold text-[#34d399]">{n.valueLong ?? n.value}</div>
                )}
              </div>
            ))}
            {losers.length > 0 && (
              // Runner rows — same look as the chapter-2 rankings so the
              // losing nominees' ranks and values stay legible instead of
              // compressed into one "Nommés : …" line. Short values only
              // (the shared `value` string is already short; competition
              // chains live on the winner hero as logo lines).
              <div className={`${loserGap} w-full divide-y divide-white/10 animate-[fadeInUp_0.5s_0.2s_both]`}>
                {losers.map((r) => (
                  <div key={r.userId} className={`flex items-center gap-3 ${loserRowClass}`}>
                    <div className="w-5 text-[13px] text-white/60 text-right">{r.rank}</div>
                    <Avatar name={r.userName} url={r.profilePictureUrl} size={28} />
                    <div className="flex-1 text-left min-w-0 leading-snug truncate">
                      <span className="font-extrabold text-[15px]">{r.userName}</span>
                    </div>
                    <div className="font-extrabold text-[15px] text-[#34d399]">{r.value}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`h-full flex flex-col items-center text-center px-5 ${heroPadTop}`}>
      {header}
      <div className={`${heroGap} flex-1 w-full max-w-sm`}>
        <div className={`grid grid-cols-2 ${ultraDense ? 'gap-x-2 gap-y-1 pt-0' : 'gap-x-3 gap-y-3 pt-2'}`}>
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
                <div className={`${ultraDense ? 'h-12' : veryDense ? 'h-14' : 'h-16'} flex items-center`}>
                  <Avatar
                    name={n.userName}
                    url={n.profilePictureUrl}
                    size={ultraDense ? 48 : veryDense ? 56 : 64}
                    glow={promoting && isWinner}
                  />
                </div>
                {/* min-h + items-end keeps the row aligned while pulling the
                    name down close to the value (4-6 px gap, was 10+ with the
                    old fixed h-10 centering). */}
                <div className={`${ultraDense ? 'mt-0.5 min-h-[1.4rem] text-[12px]' : 'mt-1 min-h-[2.4rem] text-sm'} flex items-end justify-center font-extrabold leading-tight text-center`}>
                  {n.userName}
                </div>
                <div
                  className={`mt-0.5 ${ultraDense ? 'h-4 text-[12px]' : 'h-5 text-sm'} flex items-center justify-center font-bold text-[#34d399] transition-opacity duration-200`}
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
  const { dense, veryDense, ultraDense } = useBilanCardSize();
  const avatarSize = ultraDense ? 56 : veryDense ? 84 : dense ? 96 : 110;
  const nameClass  = ultraDense ? 'text-base' : veryDense ? 'text-xl' : 'text-2xl';
  const topGap     = ultraDense ? 'mt-1' : veryDense ? 'mt-2' : dense ? 'mt-3' : 'mt-4';
  const nameGap    = ultraDense ? 'mt-1' : veryDense ? 'mt-2' : 'mt-3';
  const gridGap    = ultraDense ? 'mt-2' : veryDense ? 'mt-3' : 'mt-4';
  const awardsGap  = ultraDense ? 'mt-2' : veryDense ? 'mt-4' : 'mt-6';
  const statPadY   = ultraDense ? 'py-1.5' : 'py-3';
  const statNumCls = ultraDense ? 'text-lg' : 'text-2xl sm:text-3xl';
  return (
    <div className="h-full flex flex-col items-center justify-center text-center px-6">
      <SectionTitle>Ton année {year}</SectionTitle>
      <div className={topGap} style={{ animation: entrance(POP_IN, '0.3s') }}>
        <Avatar name={personal.userName} url={personal.profilePictureUrl} size={avatarSize} glow />
      </div>
      <div className={`${nameGap} font-extrabold ${nameClass}`} style={{ animation: entrance(FADE_UP, '0.6s') }}>{personal.userName}</div>
      <div className={`${gridGap} grid grid-cols-2 gap-2 w-full max-w-sm`}>
        <SmallStat n={personal.points}  label="points"                            delayMs={800}  padY={statPadY} numCls={statNumCls} />
        <SmallStat n={personal.toopils} label="toopils"                 gold      delayMs={950}  padY={statPadY} numCls={statNumCls} />
        <SmallStat n={`#${personal.rank}`} label={`sur ${personal.totalPlayers}`} delayMs={1100} padY={statPadY} numCls={statNumCls} />
        {personal.bestDay ? (
          <SmallStat n={personal.bestDay.points} label={`pts · ${formatDateFr(personal.bestDay.date, 'short')}`} delayMs={1250} padY={statPadY} numCls={statNumCls} />
        ) : (
          <SmallStat n="—" label="meilleure journée" delayMs={1250} padY={statPadY} numCls={statNumCls} />
        )}
      </div>
      <div className={`${awardsGap} w-full max-w-sm`} style={{ animation: entrance(FADE_UP, '1.6s') }}>
        {personal.awardsWon.length > 0 && (
          <>
            <div className="text-[13px] font-semibold text-white/75 uppercase tracking-wider mb-1">🏆 Trophées gagnés</div>
            <div className={`${TEXT_SECONDARY} font-extrabold`}>{personal.awardsWon.join(' · ')}</div>
          </>
        )}
        {personal.awardNominations.length > 0 && (
          <>
            <div className="text-[13px] font-semibold text-white/75 uppercase tracking-wider mt-3 mb-1">Nominations</div>
            <div className={TEXT_SECONDARY}>{personal.awardNominations.join(' · ')}</div>
          </>
        )}
        {personal.awardsWon.length === 0 && personal.awardNominations.length === 0 && (
          <div className={TEXT_SECONDARY}>Pas de trophée cette année — à {year + 1}&nbsp;!</div>
        )}
      </div>
    </div>
  );
}

/**
 * Le Ballon d'Or (chapter 3 finale): inverted-order podium entrance — 3rd
 * fades in, then 2nd, then the king pops last — on a shared staggered
 * timeline with PodiumSlide. On a tied top, the king cluster becomes a
 * co-king row (small avatars side by side) so a shared crown isn't awarded
 * to one of two tied players; capped at 3. Sized from BilanCardSizeContext
 * so the 160-px king avatar shrinks on short cards before the layout gets
 * close to clipping.
 */
function KingSlide({ data, year }: { data: BilanOutput; year: number }) {
  const { dense, veryDense, ultraDense } = useBilanCardSize();
  const firstPlace = useMemo(
    () => data.kingOfYear.filter(k => k.rank === 1).slice(0, 3),
    [data.kingOfYear],
  );
  const runnersUp = useMemo(() => data.kingOfYear.filter(k => k.rank > 1), [data.kingOfYear]);
  // Inverted animation delays — same pattern as the single-king path, so
  // whichever branch renders, the final cluster lands last.
  const second = runnersUp.find(k => k.rank === 2) ?? null;
  // Ultra-dense drops the 3rd runner — we'd rather lose rank-3 than clip it
  // under the "toopil.app" footer. The measure-and-step loop picks the step.
  const third = ultraDense ? null : (runnersUp.find(k => k.rank === 3) ?? null);
  const kingAvatarSize   = ultraDense ? 96 : veryDense ? 112 : dense ? 136 : 160;
  const coKingAvatarSize = ultraDense ? 64 : veryDense ? 76 : dense ? 88 : 104;
  const runnerAvatarSize = ultraDense ? 44 : veryDense ? 52 : 60;
  const kingNameClass    = ultraDense ? 'text-2xl' : veryDense ? 'text-3xl' : dense ? 'text-[2.25rem]' : 'text-4xl sm:text-5xl';
  const coKingNameClass  = ultraDense ? 'text-base' : veryDense ? 'text-lg' : dense ? 'text-xl' : 'text-2xl';
  return (
    <div className="h-full flex flex-col items-center justify-center text-center px-6">
      <SectionTitle>Le Ballon d'Or {year}</SectionTitle>
      {(second || third) && (
        <div className="mt-6 flex items-end gap-6 order-2">
          {second && (
            <div className="flex flex-col items-center" style={{ animation: podiumAnim(FADE_UP, '0.9s') }}>
              <Avatar name={second.userName} url={second.profilePictureUrl} size={runnerAvatarSize} />
              <div className={`mt-1 ${TEXT_SECONDARY}`}><b>2.</b> {second.userName} · {second.points}</div>
            </div>
          )}
          {third && (
            <div className="flex flex-col items-center" style={{ animation: podiumAnim(FADE_UP, '0.2s') }}>
              <Avatar name={third.userName} url={third.profilePictureUrl} size={runnerAvatarSize - 4} />
              <div className={`mt-1 ${TEXT_SECONDARY}`}><b>3.</b> {third.userName} · {third.points}</div>
            </div>
          )}
        </div>
      )}
      {firstPlace.length <= 1 ? (
        <div className="order-1 flex flex-col items-center" style={{ animation: podiumAnim(POP_IN, '1.6s') }}>
          <div className="mt-4">
            <Avatar name={firstPlace[0]?.userName ?? ''} url={firstPlace[0]?.profilePictureUrl ?? null} size={kingAvatarSize} glow />
          </div>
          <div className={`font-black ${kingNameClass} mt-4`}>👑 {firstPlace[0]?.userName}</div>
          <div className={`mt-3 ${TEXT_SECONDARY}`}>
            <b className="text-[#34d399]">{firstPlace[0]?.points}</b> points · <b className="text-[#F5C542]">{firstPlace[0]?.toopils}</b> toopils
          </div>
        </div>
      ) : (
        /* Co-kings — the trophy is shared, no single avatar oversized. Each
           tied king keeps their own toopils count (same points by
           definition) so the row reads as a true draw. */
        <div className="order-1 flex flex-col items-center w-full" style={{ animation: podiumAnim(POP_IN, '1.6s') }}>
          <div className="text-3xl mt-4">👑</div>
          <div className="mt-2 flex items-start justify-center gap-3 w-full max-w-sm">
            {firstPlace.map(k => (
              <div key={k.userId} className="flex flex-col items-center flex-1 min-w-0">
                <Avatar name={k.userName} url={k.profilePictureUrl} size={coKingAvatarSize} glow />
                <div className={`mt-2 font-black ${coKingNameClass} leading-tight truncate w-full`}>{k.userName}</div>
                <div className={`mt-1 ${TEXT_SECONDARY} text-[12px]`}>
                  <b className="text-[#34d399]">{k.points}</b> pts · <b className="text-[#F5C542]">{k.toopils}</b> toopils
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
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
      {/* Shared chapter-2 header pinned at the same Y as the other slides.
          Sits above the flying chips with its own backdrop so it stays
          legible when chips pass under it. */}
      <div className="absolute top-0 left-0 right-0 pt-10 px-6 text-center pointer-events-none">
        <div className="relative inline-block px-4 py-1 rounded-xl bg-[#0d0f0e]/70 shadow-[0_0_30px_20px_rgba(13,15,14,0.7)]">
          <SlideHeader title="Personne n'a trouvé" />
        </div>
      </div>
      <div className="absolute inset-0 grid place-items-center pointer-events-none">
        <div className="bg-[#0d0f0e] rounded-3xl px-6 py-6 text-center shadow-[0_0_80px_40px_rgba(13,15,14,0.85)] max-w-[85%]" style={{ animation: entrance(POP_IN, '0.1s') }}>
          <div className="font-black text-7xl sm:text-8xl text-[#F5C542] leading-none">
            <CountInt to={data.nobodyRightCount} dur={1.6} delayMs={300} />
          </div>
          <div className="mt-2 text-lg sm:text-xl font-extrabold leading-tight" style={{ animation: entrance(FADE_UP, '0.5s') }}>
            matchs où personne<br />n'a trouvé le bon résultat
          </div>
          <div className={`mt-2 ${TEXT_SECONDARY}`} style={{ animation: entrance(FADE_UP, '0.9s') }}>0 point pour tout le monde</div>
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

type DayStatEntry = {
  userId: string;
  userName: string;
  profilePictureUrl: string | null;
  date: string;
  rank: number;
  competitionName: string;
  competitionLogo: string | null;
};

/**
 * Simplified day-stat slide (16g add-on #3): title → subtitle → gold-ringed
 * avatar → bold name → big green value + small unit (count-up) → single muted
 * context line → up to 3 runner-up rows separated by hairlines. No bordered
 * chips, no bordered cards. Entrance sequence staged per add-on #2 (avatar
 * popIn, everything else fadeInUp, runners slide in from the right one by
 * one).
 *
 * Tied-1st handling (16p): the caller passes the full top-N list and we
 * split it on `rank === 1` ourselves. When 2+ entries tie for 1st we render
 * them as a condensed co-winner row (same shape as AwardSlide's co-winners,
 * smaller avatars side by side, shared big value above) so the loser list
 * doesn't lead with a "1 Renato" that reads like a second winner.
 *
 * Overflow handling (16p): sized from the measured card height via
 * BilanCardSizeContext so Android Chrome's URL-bar bite no longer clips the
 * last runner row. `dense` shrinks avatar/number/gaps; `veryDense` also
 * drops the lowest runner as a last resort instead of scrolling it off
 * screen.
 */
const DAY_STAT_WINNER_CAP = 3;
function DayStatSlide<R extends DayStatEntry>({
  title,
  subtitle,
  valueFormat,
  unit,
  entries,
  numericValueOf,
  tailOf,
  runnerFormat,
}: {
  title: string;
  subtitle?: string;
  valueFormat: 'int' | 'float2';
  unit: string;
  entries: ReadonlyArray<R>;
  numericValueOf: (r: R) => number;
  tailOf: (r: R) => string;
  runnerFormat: (r: R) => string;
}) {
  const { dense, veryDense, ultraDense } = useBilanCardSize();
  const winners = useMemo(
    () => entries.filter(e => e.rank === 1).slice(0, DAY_STAT_WINNER_CAP),
    [entries],
  );
  const runnersAll = useMemo(() => entries.filter(e => e.rank > 1), [entries]);
  // Each density step drops one more runner — we'd rather lose rank-4 then
  // rank-3 than clip them under the "toopil.app" footer. The step is
  // decided by the measure-and-step loop in PlayerFrame.
  const runnerCap = ultraDense ? 1 : veryDense ? 2 : 3;
  const runners = useMemo(() => runnersAll.slice(0, runnerCap), [runnersAll, runnerCap]);
  const heroValue = winners.length > 0 ? numericValueOf(winners[0]) : 0;

  // Timing — kept low so the whole sequence resolves in < 2 s.
  const DELAY_SUBTITLE  = '0.15s';
  const DELAY_AVATAR    = '0.35s';
  const DELAY_NAME      = '0.6s';
  const DELAY_VALUE_CSS = '0.8s';
  const DELAY_VALUE_MS  = 850;      // count-up kicks in just after the popIn lands
  const DELAY_CONTEXT   = '1.25s';
  const RUNNERS_BASE_MS = 1500;
  const RUNNERS_STEP_MS = 180;

  // Density-driven sizing. Each knob bumps down a notch on dense, further on
  // veryDense. Kept here so the whole slide shrinks consistently (not just
  // the avatar) when the card is short.
  const avatarSize    = ultraDense ? 60 : veryDense ? 72 : dense ? 84 : 96;
  const coAvatarSize  = ultraDense ? 44 : veryDense ? 52 : dense ? 58 : 64;
  const numberClass   = ultraDense ? 'text-[40px]' : veryDense ? 'text-[48px]' : dense ? 'text-[56px]' : 'text-[64px]';
  const unitClass     = ultraDense ? 'text-[14px]' : veryDense ? 'text-[16px]' : dense ? 'text-[18px]' : 'text-[20px]';
  const nameClass     = ultraDense ? 'text-[18px]' : veryDense ? 'text-[20px]' : dense ? 'text-[23px]' : 'text-[26px]';
  const heroTopGap    = ultraDense ? 'mt-1' : veryDense ? 'mt-2' : dense ? 'mt-3' : 'mt-4';
  const nameGap       = ultraDense ? 'mt-1' : veryDense ? 'mt-1' : 'mt-3';
  const contextGap    = ultraDense ? 'mt-1' : veryDense ? 'mt-1.5' : 'mt-3';
  const runnersGap    = ultraDense ? 'mt-2' : veryDense ? 'mt-3' : dense ? 'mt-4' : 'mt-6';
  const runnerHeight  = ultraDense ? 'h-[40px]' : veryDense ? 'h-[44px]' : dense ? 'h-[48px]' : 'h-[52px]';

  const renderContext = (e: R) => (
    // One line that wraps naturally (date · logo · comp · tail). On a wide
    // enough card everything fits on one row; narrow phones wrap tail onto
    // its own line. Was two forced lines before — that pushed the hero down
    // and clipped the last runner row on 412-px Android Chrome.
    <div className="flex items-center justify-center gap-x-1.5 gap-y-0.5 flex-wrap">
      <span>{formatDateFr(e.date, 'short')}</span>
      <span aria-hidden>·</span>
      {e.competitionLogo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={e.competitionLogo} alt="" className="w-5 h-5 object-contain bg-white rounded-[4px] p-[2px]" />
      )}
      <span>{shortCompetitionName(e.competitionName)}</span>
      <span aria-hidden>·</span>
      <span>{tailOf(e)}</span>
    </div>
  );

  const heroValueNode = (
    <div
      className="flex items-baseline justify-center gap-2"
      style={{ animation: entrance(FADE_UP, DELAY_VALUE_CSS) }}
    >
      <span className={`font-black leading-none text-[#34d399] ${numberClass}`}>
        {valueFormat === 'int'
          ? <CountInt to={heroValue} dur={1.1} delayMs={DELAY_VALUE_MS} />
          : <CountFloat to={heroValue} dur={1.1} delayMs={DELAY_VALUE_MS} decimals={2} />}
      </span>
      <span className={`font-extrabold text-white/75 ${unitClass}`}>{unit}</span>
    </div>
  );

  return (
    <ChapterContent>
      <SlideHeader title={title} subtitle={subtitle} subtitleDelay={DELAY_SUBTITLE} />

      {winners.length <= 1 ? (
        <div className={`${heroTopGap} flex flex-col items-center`}>
          <div style={{ animation: entrance(POP_IN, DELAY_AVATAR) }}>
            <Avatar name={winners[0]?.userName ?? ''} url={winners[0]?.profilePictureUrl ?? null} size={avatarSize} glow />
          </div>
          <div
            className={`${nameGap} font-extrabold leading-tight ${nameClass}`}
            style={{ animation: entrance(FADE_UP, DELAY_NAME) }}
          >
            {winners[0]?.userName}
          </div>
          <div className="mt-1">{heroValueNode}</div>
          <div
            className={`${contextGap} ${TEXT_SECONDARY} max-w-[92%]`}
            style={{ animation: entrance(FADE_UP, DELAY_CONTEXT) }}
          >
            {winners[0] && renderContext(winners[0])}
          </div>
        </div>
      ) : (
        /* Co-winner compact row — shared big value above, small avatars side
           by side with each winner's own date/competition/tail below. Cap 3
           so a four-way tie can't overflow horizontally; the condensed cell
           width matches AwardSlide's co-winner layout. */
        <div className={`${heroTopGap} flex flex-col items-center w-full`}>
          <div style={{ animation: entrance(FADE_UP, DELAY_VALUE_CSS) }}>{heroValueNode}</div>
          <div
            className={`${nameGap} flex items-start justify-center gap-2 w-full max-w-sm`}
            style={{ animation: entrance(POP_IN, DELAY_AVATAR) }}
          >
            {winners.map(w => (
              <div key={`${w.userId}-${w.date}`} className="flex flex-col items-center flex-1 min-w-0">
                <Avatar name={w.userName} url={w.profilePictureUrl} size={coAvatarSize} glow />
                <div className="mt-1.5 font-black text-[15px] leading-tight truncate w-full">{w.userName}</div>
                <div className={`mt-1 ${TEXT_SECONDARY} text-[12px] leading-snug flex flex-col items-center gap-0.5 w-full`}>
                  <div className="flex items-center justify-center gap-1 max-w-full">
                    {w.competitionLogo && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={w.competitionLogo} alt="" className="w-4 h-4 object-contain bg-white rounded-[3px] shrink-0" />
                    )}
                    <span className="leading-tight">{formatDateFr(w.date, 'short')}</span>
                  </div>
                  <div className="leading-tight">{tailOf(w)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {runners.length > 0 && (
        <div className={`${runnersGap} self-center w-[85%] max-w-sm divide-y divide-white/10`}>
          {runners.map((r, i) => (
            <div
              key={`${r.userId}-${r.date}-${i}`}
              className={`flex items-center gap-3 ${runnerHeight}`}
              style={{ animation: entrance(FADE_RIGHT, `${(RUNNERS_BASE_MS + i * RUNNERS_STEP_MS) / 1000}s`) }}
            >
              <div className="w-5 text-[13px] text-white/60 text-right">{r.rank}</div>
              <Avatar name={r.userName} url={r.profilePictureUrl} size={28} />
              <div className="flex-1 text-left min-w-0 leading-snug truncate">
                <span className="font-extrabold text-[17px]">{r.userName}</span>
                <span className="text-white/60 text-[15px]"> · {formatDateFr(r.date, 'short')}</span>
              </div>
              <div className="font-extrabold text-[18px] text-[#34d399]">{runnerFormat(r)}</div>
            </div>
          ))}
        </div>
      )}
    </ChapterContent>
  );
}

/**
 * Chapter-2 score-ranking slide (prono le plus joué / score final le plus
 * fréquent). Same shape as DayStatSlide — SectionTitle, optional subtitle,
 * hero number, 3 runner rows — so the two scores slides sit visually in
 * the same template as their siblings.
 */
function ScoreRankingSlide({
  title,
  subtitle,
  entries,
  heroAccent,
  runnerSuffix,
}: {
  title: string;
  subtitle: React.ReactNode;
  entries: ReadonlyArray<{ label: string; count: number; rank: number }>;
  heroAccent: 'green' | 'gold';
  runnerSuffix: (count: number) => string;
}) {
  const { dense, veryDense, ultraDense } = useBilanCardSize();
  const heroColor = heroAccent === 'gold' ? 'text-[#F5C542]' : 'text-[#34d399]';
  // Split on rank===1 so a tied top score shows every label in the hero
  // (same rule as DayStatSlide) instead of a lone winner above a "1 <label>"
  // row that looks like a second winner.
  const winners = useMemo(() => entries.filter(e => e.rank === 1).slice(0, 3), [entries]);
  const runnersAll = useMemo(() => entries.filter(e => e.rank > 1), [entries]);
  const runnerCap = ultraDense ? 1 : veryDense ? 2 : 3;
  const runners = useMemo(() => runnersAll.slice(0, runnerCap), [runnersAll, runnerCap]);
  const RUNNERS_BASE_MS = 1300;
  const RUNNERS_STEP_MS = 180;
  const heroClass = ultraDense
    ? 'text-[48px]'
    : veryDense
      ? 'text-[56px]'
      : dense
        ? 'text-[64px] sm:text-[72px]'
        : 'text-[72px] sm:text-[88px]';
  const coHeroClass = ultraDense
    ? 'text-[32px]'
    : veryDense
      ? 'text-[40px]'
      : dense
        ? 'text-[48px]'
        : 'text-[56px]';
  const runnerHeight = ultraDense ? 'h-[40px]' : veryDense ? 'h-[44px]' : dense ? 'h-[48px]' : 'h-[52px]';
  const runnersGap = ultraDense ? 'mt-2' : veryDense ? 'mt-3' : dense ? 'mt-4' : 'mt-6';
  const heroGap = ultraDense ? 'mt-1' : veryDense ? 'mt-2' : dense ? 'mt-3' : 'mt-4';
  return (
    <ChapterContent>
      <SlideHeader title={title} subtitle={subtitle} accent={heroAccent} />
      <div className={`${heroGap} flex flex-col items-center`}>
        {winners.length <= 1 ? (
          <div
            className={`font-black leading-none ${heroColor} ${heroClass}`}
            style={{ animation: entrance(POP_IN, '0.3s') }}
          >
            {winners[0]?.label}
          </div>
        ) : (
          <div
            className="flex items-baseline justify-center gap-4 flex-wrap"
            style={{ animation: entrance(POP_IN, '0.3s') }}
          >
            {winners.map(w => (
              <div key={w.label} className={`font-black leading-none ${heroColor} ${coHeroClass}`}>
                {w.label}
              </div>
            ))}
          </div>
        )}
      </div>
      {runners.length > 0 && (
        <div className={`${runnersGap} self-center w-[85%] max-w-sm divide-y divide-white/10`}>
          {runners.map((r, i) => (
            <div
              key={`${r.label}-${i}`}
              className={`flex items-center gap-3 ${runnerHeight}`}
              style={{ animation: entrance(FADE_RIGHT, `${(RUNNERS_BASE_MS + i * RUNNERS_STEP_MS) / 1000}s`) }}
            >
              <div className="w-5 text-[13px] text-white/60 text-right">{r.rank}</div>
              <div className="flex-1 text-left min-w-0 leading-snug">
                <span className={`font-extrabold text-[22px] ${heroColor}`}>{r.label}</span>
              </div>
              <div className="font-extrabold text-[16px] text-white/80">{runnerSuffix(r.count)}</div>
            </div>
          ))}
        </div>
      )}
    </ChapterContent>
  );
}

function Stat({ n, label, gold, delayMs = 0 }: { n: number; label: string; gold?: boolean; delayMs?: number }) {
  return (
    <div
      className="rounded-2xl bg-white/5 border border-white/10 p-5"
      style={{ animation: entrance(POP_IN, `${delayMs / 1000}s`) }}
    >
      <div className={`font-black text-4xl sm:text-5xl leading-none ${gold ? 'text-[#F5C542]' : 'text-[#34d399]'}`}>
        <CountInt to={n} dur={1.2} delayMs={delayMs + 100} />
      </div>
      <div className="mt-2 text-[13px] sm:text-sm uppercase tracking-[0.2em] text-white/80 font-semibold">{label}</div>
    </div>
  );
}

function SmallStat({ n, label, gold, delayMs = 0, padY = 'py-3', numCls = 'text-2xl sm:text-3xl' }: { n: number | string; label: string; gold?: boolean; delayMs?: number; padY?: string; numCls?: string }) {
  return (
    <div
      className={`rounded-xl bg-white/5 border border-white/10 ${padY}`}
      style={{ animation: entrance(POP_IN, `${delayMs / 1000}s`) }}
    >
      <div className={`font-black ${numCls} leading-none ${gold ? 'text-[#F5C542]' : 'text-[#34d399]'}`}>
        {typeof n === 'number' ? <CountInt to={n} dur={1.0} delayMs={delayMs + 100} /> : n}
      </div>
      <div className="mt-1 text-[11px] uppercase tracking-wider text-white/75 font-semibold">{label}</div>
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
