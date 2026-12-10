/**
 * "Le Bilan <year>" — a Spotify-Wrapped-style end-of-year story.
 *
 * The page is a single full-screen frame rendering one slide at a time.
 * Portrait by design (9:16): on desktop the frame is centred with letterboxed
 * black on the sides; on a phone it already fills the viewport.
 *
 * Controls:
 *   - Right-half tap  → next slide
 *   - Left-half tap   → previous slide
 *   - Press & hold    → pause the timer (and reveal any pending award)
 *   - Swipe down / X  → close (back to /dashboard)
 *   - Keyboard arrows → navigate on desktop; space/Esc close
 *
 * Reveal flow for award & "ton année" & podium slides:
 *   step 0 = setup, numbers animate in one by one
 *   step 1 = timer stops; pulsing "👆 Révéler le gagnant" waits for a tap
 *   step 2 = losers drop / 2nd & 3rd reveal / winner grows with trophy
 */

import { useRouter } from 'next/router';
import { useSession } from 'next-auth/react';
import { useEffect, useMemo, useRef, useState, useCallback, memo } from 'react';
import Head from 'next/head';
import { GetServerSideProps } from 'next';
import type { BilanOutput, PersonalBilan, PodiumEntry, CompetitionPodium, Award } from '../../lib/bilan';

type SlideKind =
  | 'intro'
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
  | { kind: 'intro'; dur: number }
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

function buildSlides(data: BilanOutput, me: PersonalBilan | null): Slide[] {
  const slides: Slide[] = [];
  slides.push({ kind: 'intro', dur: 5 });
  if (data.competitions.length > 0) slides.push({ kind: 'competitions', dur: 7 });
  slides.push({ kind: 'numbers', dur: 7 });
  for (const p of data.podiums) {
    if (p.entries.length === 0) continue;
    slides.push({ kind: 'podium-completed', dur: 12, podium: p });
  }
  if (data.kingOfYear.length > 0) slides.push({ kind: 'king', dur: 8 });
  if (data.mostPointsInADay.length > 0) slides.push({ kind: 'most-points-day', dur: 7 });
  if (data.bestDayAverage.length > 0) slides.push({ kind: 'best-day-average', dur: 8 });
  if (data.festival.length > 0) slides.push({ kind: 'festival', dur: 7 });
  if (data.nobodyRightCount > 0) slides.push({ kind: 'nobody-right', dur: 9 });
  if (data.topBetScore.count > 0 || data.topActualScore.count > 0) {
    slides.push({ kind: 'scores', dur: 8 });
  }
  if (data.awards.some(a => a.nominees.length > 0)) {
    slides.push({ kind: 'ceremony-intro', dur: 4 });
    for (const award of data.awards) {
      if (award.nominees.length === 0) continue;
      slides.push({ kind: 'award', dur: 999, award });
    }
  }
  if (data.inProgressPodium && data.inProgressPodium.entries.length > 0) {
    slides.push({ kind: 'podium-inprogress', dur: 12, podium: data.inProgressPodium });
  }
  if (me) slides.push({ kind: 'personal', dur: 12, personal: me });
  slides.push({ kind: 'outro', dur: 7 });
  return slides;
}

// Slide kinds that have a tap-to-reveal second step.
function hasRevealStep(kind: SlideKind): boolean {
  return kind === 'award' || kind === 'podium-completed' || kind === 'podium-inprogress' || kind === 'personal';
}

const CEREMONY_START_KINDS: SlideKind[] = ['ceremony-intro', 'award'];

type Props = { year: number };

export const getServerSideProps: GetServerSideProps<Props> = async ctx => {
  const yearStr = Array.isArray(ctx.params?.year) ? ctx.params?.year[0] : ctx.params?.year;
  const year = Number(yearStr);
  if (!Number.isInteger(year) || year < 2016 || year > 2099) {
    return { notFound: true };
  }
  return { props: { year } };
};

export default function BilanPage({ year }: Props) {
  const router = useRouter();
  const { data: session, status } = useSession();
  const [data, setData] = useState<BilanOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/');
  }, [status, router]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/bilan/${year}`)
      .then(r => (r.ok ? r.json() : Promise.reject(r.statusText)))
      .then((body: BilanOutput) => { if (!cancelled) setData(body); })
      .catch(e => { if (!cancelled) setError(String(e)); });
    return () => { cancelled = true; };
  }, [year]);

  const me = useMemo(() => {
    if (!data || !session?.user?.id) return null;
    return data.personals[session.user.id] ?? null;
  }, [data, session]);

  const slides = useMemo<Slide[]>(() => (data ? buildSlides(data, me) : []), [data, me]);

  const close = useCallback(() => router.push('/dashboard'), [router]);

  if (status === 'loading' || !data) {
    return (
      <div className="fixed inset-0 bg-black text-white flex items-center justify-center">
        {error ? (
          <div className="p-6 text-center">
            <p className="text-red-300 mb-4">Impossible de charger le bilan.</p>
            <button onClick={close} className="px-4 py-2 rounded bg-white/10">Retour</button>
          </div>
        ) : (
          <div className="animate-pulse text-sm uppercase tracking-widest opacity-60">
            Le Bilan {year} · chargement…
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <Head>
        <title>{`Le Bilan ${year} · Toopil`}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1, user-scalable=no" />
      </Head>
      {!started ? (
        <StartScreen year={year} onStart={() => setStarted(true)} onClose={close} />
      ) : (
        <BilanPlayer year={year} slides={slides} data={data} onClose={close} />
      )}
    </>
  );
}

// --- Start screen --------------------------------------------------------

function StartScreen({ year, onStart, onClose }: { year: number; onStart: () => void; onClose: () => void }) {
  return (
    <div className="fixed inset-0 bg-[#0d0f0e] text-white overflow-hidden">
      <BackgroundBlobs />
      <button
        onClick={onClose}
        aria-label="Fermer"
        className="absolute top-4 right-4 z-20 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 transition grid place-items-center"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
      </button>
      <div className="absolute inset-0 z-10 flex flex-col items-center justify-center text-center px-6">
        <div className="text-xs md:text-sm font-semibold tracking-[0.4em] uppercase opacity-70 mb-3">Toopil présente</div>
        <div className="font-black text-5xl sm:text-6xl md:text-7xl leading-none">LE BILAN</div>
        <div className="font-black text-7xl sm:text-8xl md:text-9xl leading-none text-[#34d399] mt-1">{year}</div>
        <p className="mt-6 text-base md:text-lg opacity-80 max-w-sm">
          Une année de pronos. Des exploits. Des drames. Des oublis.
        </p>
        <button
          onClick={onStart}
          className="mt-10 px-8 py-4 rounded-full bg-[#00A36C] hover:bg-[#1dc686] transition font-extrabold uppercase tracking-widest text-sm md:text-base shadow-[0_8px_30px_rgba(0,163,108,0.5)]"
        >
          ▶ Commencer
        </button>
        <p className="mt-5 text-xs opacity-50 max-w-xs">
          Tapez à droite pour avancer, à gauche pour revenir.<br />Appuyez sans relâcher pour mettre en pause.
        </p>
      </div>
    </div>
  );
}

// --- Player --------------------------------------------------------------

const AUTO_DUR_SEC = 10;

function BilanPlayer({ year, slides, data, onClose }: { year: number; slides: Slide[]; data: BilanOutput; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);        // 0..1 within current slide (visible-only time)
  const [paused, setPaused] = useState(false);
  const [revealStep, setRevealStep] = useState<0 | 1 | 2>(0); // for award/podium/personal slides
  const [muted, setMuted] = useState(false);
  const holdingRef = useRef(false);
  const lastFrameRef = useRef<number | null>(null);
  const touchStart = useRef<{ x: number; y: number; t: number } | null>(null);

  const slide = slides[index] ?? slides[0];
  const total = slides.length;

  // Progress-bar animation + auto-advance.
  useEffect(() => {
    setElapsed(0);
    setRevealStep(0);
    lastFrameRef.current = null;
  }, [index]);

  useEffect(() => {
    let raf = 0;
    const step = (t: number) => {
      if (lastFrameRef.current == null) lastFrameRef.current = t;
      const dt = (t - lastFrameRef.current) / 1000;
      lastFrameRef.current = t;
      if (!paused) {
        setElapsed(e => {
          // Award slides and reveal-steps wait at step 1 for a tap.
          if (hasRevealStep(slide.kind)) {
            if (revealStep === 1) return e;
          }
          const duration = Math.min(slide.dur, AUTO_DUR_SEC);
          const next = e + dt / duration;
          return Math.min(1, next);
        });
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [paused, slide, revealStep]);

  const advance = useCallback(() => setIndex(i => Math.min(i + 1, total - 1)), [total]);
  const back = useCallback(() => setIndex(i => Math.max(i - 1, 0)), []);

  // Auto-advance when progress hits 1 (except on reveal-pending step).
  useEffect(() => {
    if (elapsed >= 1) {
      if (hasRevealStep(slide.kind)) {
        if (revealStep === 0) { setRevealStep(1); return; }
        if (revealStep === 1) return; // wait for tap
      }
      // Guard: for the very last slide, stay; user can press X.
      if (index < total - 1) advance();
    }
  }, [elapsed, advance, index, total, slide.kind, revealStep]);

  // Keyboard controls (desktop).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') { tapRight(); }
      else if (e.key === 'ArrowLeft') { back(); }
      else if (e.key === 'Escape') { onClose(); }
      else if (e.key === ' ') { e.preventDefault(); setPaused(p => !p); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // tapRight / back defined below — rely on setState via refs is overkill; inline:
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slide, revealStep]);

  const tapRight = () => {
    if (hasRevealStep(slide.kind) && revealStep < 2) {
      setRevealStep(s => (s === 0 ? 1 : 2) as 0 | 1 | 2);
      if (revealStep === 0) setElapsed(1);
      return;
    }
    if (index < total - 1) advance();
    else onClose();
  };

  // Tap zones, press-and-hold, swipe-down.
  const onPointerDown = (e: React.PointerEvent) => {
    holdingRef.current = true;
    const t = window.setTimeout(() => {
      if (holdingRef.current) setPaused(true);
    }, 220);
    const target = e.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    touchStart.current = { x: e.clientX - rect.left, y: e.clientY - rect.top, t };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = touchStart.current;
    holdingRef.current = false;
    setPaused(false);
    if (!start) return;
    clearTimeout(start.t);
    const target = e.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const dx = x - start.x;
    const dy = y - start.y;
    const moved = Math.abs(dx) + Math.abs(dy) > 10;
    if (moved) {
      if (dy > 80 && Math.abs(dy) > Math.abs(dx)) {
        onClose();
      }
      touchStart.current = null;
      return;
    }
    // Tap: left half = back, right half = forward.
    if (x < rect.width / 2) back();
    else tapRight();
    touchStart.current = null;
  };

  // Music: crossfade from champions-anthem to award-ceremonies.
  const musicStart: SlideKind = slide.kind;
  const inCeremony = CEREMONY_START_KINDS.includes(musicStart);
  useMusic({ ceremony: inCeremony, muted });

  // Render current slide.
  return (
    <div className="fixed inset-0 bg-black text-white flex items-center justify-center overflow-hidden" style={{ touchAction: 'none' }}>
      <div
        className="relative bg-[#0d0f0e] overflow-hidden text-white select-none"
        style={frameStyle()}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
      >
        <BackgroundBlobs />
        <ProgressBar count={total} index={index} progress={elapsed} />
        <div className="absolute inset-0 top-10 pointer-events-none z-10">
          <SlideRenderer slide={slide} data={data} revealStep={revealStep} year={year} />
        </div>
        {/* top chrome */}
        <div className="absolute top-3 left-3 right-3 flex items-center justify-between z-20">
          <div className="text-xs font-semibold tracking-[0.3em] uppercase opacity-60">Le Bilan {year}</div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setMuted(m => !m)}
              aria-label={muted ? 'Activer le son' : 'Couper le son'}
              className="w-8 h-8 grid place-items-center rounded-full bg-white/10 hover:bg-white/20"
            >
              {muted ? '🔇' : '🔊'}
            </button>
            <button onClick={onClose} aria-label="Fermer" className="w-8 h-8 grid place-items-center rounded-full bg-white/10 hover:bg-white/20">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18 6L6 18M6 6l12 12"/></svg>
            </button>
          </div>
        </div>
        {/* pause indicator */}
        {paused && (
          <div className="absolute inset-0 grid place-items-center z-30 pointer-events-none">
            <div className="text-5xl opacity-40">⏸</div>
          </div>
        )}
      </div>
    </div>
  );
}

function frameStyle(): React.CSSProperties {
  // Portrait 9:16, fits the viewport. On landscape the frame is a centred
  // slab with black bars on the sides.
  return {
    aspectRatio: '9 / 16',
    height: '100dvh',
    maxWidth: '100vw',
    width: 'auto',
    boxShadow: '0 0 40px rgba(0,0,0,.8)',
  };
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

// --- Progress bar --------------------------------------------------------

const ProgressBar = memo(function ProgressBar({ count, index, progress }: { count: number; index: number; progress: number }) {
  return (
    <div className="absolute top-2 left-2 right-2 z-20 flex gap-1 h-1 pointer-events-none">
      {Array.from({ length: count }, (_, i) => {
        const p = i < index ? 1 : i === index ? progress : 0;
        return (
          <div key={i} className="flex-1 bg-white/20 rounded-full overflow-hidden">
            <div className="h-full bg-white rounded-full" style={{ width: `${Math.round(p * 100)}%`, transition: 'width 50ms linear' }} />
          </div>
        );
      })}
    </div>
  );
});

// --- Music ---------------------------------------------------------------

function useMusic({ ceremony, muted }: { ceremony: boolean; muted: boolean }) {
  const anthem = useRef<HTMLAudioElement | null>(null);
  const award = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const a = new Audio('/bilan/champions-anthem.mp3');
    const b = new Audio('/bilan/award-ceremonies.mp3');
    a.loop = true; b.loop = true; a.volume = 0; b.volume = 0;
    anthem.current = a; award.current = b;
    const tryPlay = (el: HTMLAudioElement) => {
      el.play().catch(() => { /* silent if the file is missing or autoplay blocked */ });
    };
    tryPlay(a); tryPlay(b);
    return () => { a.pause(); b.pause(); };
  }, []);
  useEffect(() => {
    const target = ceremony ? award.current : anthem.current;
    const other = ceremony ? anthem.current : award.current;
    if (!target || !other) return;
    const step = () => {
      if (!target || !other) return;
      target.volume = Math.min(target.volume + 0.04, muted ? 0 : 0.6);
      other.volume = Math.max(other.volume - 0.04, 0);
      if ((muted ? target.volume > 0 : target.volume < 0.6) || other.volume > 0) {
        setTimeout(step, 50);
      }
    };
    step();
  }, [ceremony, muted]);
}

// --- Slide renderer ------------------------------------------------------

function SlideRenderer({ slide, data, revealStep, year }: { slide: Slide; data: BilanOutput; revealStep: 0 | 1 | 2; year: number }) {
  switch (slide.kind) {
    case 'intro':
      return (
        <div className="h-full flex flex-col items-center justify-center text-center px-6">
          <div className="text-xs sm:text-sm font-semibold tracking-[0.4em] uppercase opacity-70 mb-3">Toopil présente</div>
          <div className="font-black text-5xl sm:text-6xl leading-none">LE BILAN</div>
          <div className="font-black text-7xl sm:text-8xl leading-none text-[#34d399] mt-1">{year}</div>
          <p className="mt-6 text-base sm:text-lg opacity-80 max-w-sm">
            Une année de pronos.<br />Des exploits. Des drames. Des oublis.
          </p>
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
              <div key={c.id} className="rounded-2xl bg-white/5 border border-white/10 p-4 flex flex-col items-center gap-2">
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
      return <PodiumSlide podium={slide.podium} inProgress={slide.kind === 'podium-inprogress'} revealStep={revealStep} />;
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
              <div key={i} className="rounded-2xl bg-white/5 border border-white/10 p-3 flex items-center justify-center gap-3">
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
          <div className="text-7xl sm:text-8xl mb-6">🏆</div>
          <div className="font-black text-4xl sm:text-5xl leading-tight">La cérémonie<br />des trophées</div>
        </div>
      );
    case 'award':
      return <AwardSlide award={slide.award} revealStep={revealStep} />;
    case 'personal':
      return <PersonalSlide personal={slide.personal} revealStep={revealStep} year={year} />;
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

function PodiumSlide({ podium, inProgress, revealStep }: { podium: CompetitionPodium; inProgress: boolean; revealStep: 0 | 1 | 2 }) {
  const first = podium.entries.filter(e => e.position === 1);
  const second = podium.entries.filter(e => e.position === 2);
  const third = podium.entries.filter(e => e.position === 3);
  const tieAtFirst = first.length > 1;
  const showWinner = revealStep === 2;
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
        {/* 2nd */}
        <div className="flex-1 flex flex-col items-center opacity-90">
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
        {/* 1st */}
        <div className="flex-1 flex flex-col items-center">
          {showWinner ? first.map(p => (
            <div key={p.userId} className="flex flex-col items-center">
              <div className="text-xl font-extrabold text-[#F5C542]">1 🏆</div>
              <Avatar name={p.userName} url={p.profilePictureUrl} size={110} glow />
              <div className="mt-2 font-extrabold text-lg">{p.userName}</div>
              <div className="font-black text-2xl text-[#34d399]">{p.points} pts</div>
            </div>
          )) : (
            <div className="flex flex-col items-center">
              <div className="w-[110px] h-[110px] rounded-full bg-white/10 grid place-items-center animate-pulse">
                <span className="text-4xl">🏆</span>
              </div>
              <div className="mt-3 text-xs opacity-80 animate-pulse">👆 Révéler le gagnant</div>
            </div>
          )}
          <div className="w-full h-24 mt-2 rounded-t-xl bg-gradient-to-b from-[#00A36C]/70 to-transparent" />
        </div>
        {/* 3rd */}
        <div className="flex-1 flex flex-col items-center opacity-90">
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
      {tieAtFirst && showWinner && (
        <div className="mt-6 text-xs opacity-70 max-w-xs">Égalité à la 1ʳᵉ place — départagés au tie-break</div>
      )}
      {inProgress && showWinner && (
        <div className="mt-4 text-xs opacity-70 max-w-xs">Rien n'est joué : la suite en janvier</div>
      )}
    </div>
  );
}

function AwardSlide({ award, revealStep }: { award: Award; revealStep: 0 | 1 | 2 }) {
  const winners = award.nominees.slice(0, award.winners);
  const losers = award.nominees.slice(award.winners);
  const showWinner = revealStep === 2;
  return (
    <div className="h-full flex flex-col items-center text-center px-5 pt-6">
      <div className="text-5xl sm:text-6xl mb-2">{award.emoji}</div>
      <div className="font-extrabold text-2xl sm:text-3xl">{award.title}</div>
      <div className="mt-1 text-sm opacity-80 max-w-sm">{award.description}</div>
      <div className="mt-5 flex-1 w-full max-w-sm">
        {showWinner ? (
          <div className="flex flex-col items-center justify-center h-full gap-4">
            {winners.map(n => (
              <div key={n.userId} className="flex flex-col items-center animate-[fadeIn_0.6s_ease-out]">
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
          <div className="grid grid-cols-2 gap-3 pt-2">
            {award.nominees.slice(0, 4).map(n => (
              <div key={n.userId} className="flex flex-col items-center">
                <Avatar name={n.userName} url={n.profilePictureUrl} size={64} />
                <div className="mt-1 font-extrabold text-sm">{n.userName}</div>
                <div className={`text-sm font-bold text-[#34d399] ${revealStep === 0 ? 'opacity-0' : 'opacity-100'} transition-opacity duration-500`}>
                  {n.value}
                </div>
              </div>
            ))}
            {revealStep === 1 && (
              <div className="col-span-2 mt-1 text-xs opacity-80 animate-pulse">
                👆 Révéler le gagnant
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function PersonalSlide({ personal, revealStep, year }: { personal: PersonalBilan; revealStep: 0 | 1 | 2; year: number }) {
  const showAwards = revealStep === 2;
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
      {showAwards ? (
        <div className="mt-6 w-full max-w-sm">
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
      ) : (
        <div className="mt-6 text-xs opacity-80 animate-pulse">👆 Révéler tes trophées</div>
      )}
    </div>
  );
}

function NobodyRightSlide({ data }: { data: BilanOutput }) {
  // The "flying chips" animation: each match crosses the screen on a random
  // direction. All position/transition work happens in CSS so the player
  // thread never touches React state during the fly-through.
  const chips = data.nobodyRightGames;
  const delays = useMemo(() => {
    const d: number[] = [];
    for (let i = 0; i < chips.length; i++) d.push(0.4 + i * 0.14);
    return d;
  }, [chips.length]);
  const sides = useMemo(() => {
    // Pseudo-random side per chip (stable across renders).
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
        <FlyChip key={i} match={m} delay={delays[i]} side={sides[i]} />
      ))}
      <div className="absolute inset-0 grid place-items-center pointer-events-none">
        <div className="bg-[#0d0f0e] rounded-3xl px-6 py-6 text-center shadow-[0_0_80px_40px_rgba(13,15,14,0.85)]">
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
  // Starts off-screen, ends off-screen; browser handles the whole trip.
  const dir = {
    l: { from: '-80vw 20vh', to: '80vw 40vh' },
    r: { from: '80vw 50vh', to: '-80vw 70vh' },
    t: { from: '10vw -40vh', to: '-10vw 80vh' },
    b: { from: '-10vw 80vh', to: '10vw -40vh' },
  }[side];
  return (
    <div
      className="absolute left-1/2 top-0 flex items-center gap-2 bg-black/80 border border-white/10 rounded-full px-3 py-2 whitespace-nowrap font-bold text-xs sm:text-sm"
      style={{
        animation: `fly-${side} 3.6s ${delay}s linear forwards`,
        willChange: 'transform',
      }}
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

// --- Tiny building blocks -------------------------------------------------

function Stat({ n, label, gold }: { n: number; label: string; gold?: boolean }) {
  return (
    <div className="rounded-2xl bg-white/5 border border-white/10 p-5">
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
  return (
    // Plain <img> (not next/image): avatar URLs come via /api/avatar/<id>?v=…
    // which is already cache-busted; next/image offers no further benefit here
    // and would need extra remotePatterns config for the proxy path.
    // eslint-disable-next-line @next/next/no-img-element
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
  if (variant === 'short') {
    return dt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  }
  return dt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

function formatFloatFr(n: number): string {
  return n.toFixed(2).replace('.', ',');
}
