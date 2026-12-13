import { useEffect, useState } from 'react';
import BilanOverlay from './BilanOverlay';

/**
 * Dashboard banner that advertises "Le Bilan <year>". Clicking it opens
 * the Bilan as an overlay on top of the dashboard (not a navigation) so
 * the user returns straight to what they were doing. The banner stays
 * put through the season and hides itself automatically from
 * `BILAN_BANNER_END` onward — no X, no dismissal. Any prior
 * localStorage flag is ignored on purpose so people who dismissed the
 * earlier version see it again.
 *
 * Two layouts, same button:
 *   • below lg — the compact strip from launch day, untouched.
 *   • lg and up — a taller hero (~190 px) with bigger copy on the left
 *     and a fanned trio of phone-shaped teaser cards on the right. The
 *     teaser cards are static markup (podium bars, a blurred number, an
 *     award emoji) — no real Bilan data leaks into them, so the preview
 *     stays non-spoiling. Reduced motion is respected: the hover lift
 *     only applies under `motion-safe`.
 */
const BILAN_YEAR = 2026;
// Paris local midnight on 10 Jan 2027: the banner hides from that moment.
// Written with the +01:00 offset so Date() parses it deterministically
// whatever the browser's local timezone is.
const BILAN_BANNER_END = new Date('2027-01-10T00:00:00+01:00');

export default function BilanBanner() {
  // `null` = SSR / unknown — avoids hydration mismatch when the client
  // decides visibility from `new Date()`.
  const [visible, setVisible] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setVisible(new Date() < BILAN_BANNER_END);
  }, []);

  return (
    <>
      {visible === true && (
        <div className="mb-6">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="group bilan-banner-shimmer relative block w-full text-left overflow-hidden rounded-2xl p-4 sm:p-5 lg:p-8 text-white shadow-xl shadow-emerald-500/40 hover:shadow-emerald-500/50 transition-shadow bg-gradient-to-br from-[#047857] via-[#00A36C] to-[#0f766e] dark:bg-gradient-to-br dark:from-[#00A36C] dark:via-[#0b5d43] dark:to-[#04140d] dark:shadow-lg dark:shadow-black/40 dark:hover:shadow-xl"
            aria-label={`Ouvrir Le Bilan ${BILAN_YEAR}`}
          >
            <div className="relative">
              {/* Gold glow blob — shared by light and dark so the banner has
                  the same warm spark in both themes. Grows at lg+ to
                  anchor the taller hero. */}
              <div className="absolute -right-10 -top-10 w-40 h-40 lg:w-56 lg:h-56 rounded-full bg-[#F5C542]/25 blur-3xl pointer-events-none" aria-hidden />

              {/* --- below lg: the launch-day compact strip, untouched. --- */}
              <div className="relative flex items-center justify-between gap-4 lg:hidden">
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold tracking-[0.3em] uppercase text-white/80">Nouveau</div>
                  <div className="text-lg sm:text-xl font-extrabold mt-1">🎉 Le Bilan {BILAN_YEAR} est là&nbsp;!</div>
                  <div className="text-sm mt-1 text-white/90">Revivez votre année sur Toopil.</div>
                </div>
                <div className="flex-shrink-0">
                  <span className="hidden sm:inline-block px-4 py-2 rounded-full bg-white text-[#047857] group-hover:bg-white/90 transition font-extrabold text-sm dark:bg-white/15 dark:text-white dark:group-hover:bg-white/25">
                    Commencer →
                  </span>
                </div>
              </div>

              {/* --- lg and up: hero version with teaser cards on the right. --- */}
              <div className="relative hidden lg:flex items-center gap-8 min-h-[180px]">
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold tracking-[0.3em] uppercase text-white/80">Nouveau</div>
                  <div className="text-3xl xl:text-4xl font-extrabold mt-2 leading-tight">🎉 Le Bilan {BILAN_YEAR} est là&nbsp;!</div>
                  <div className="text-base xl:text-lg mt-2 text-white/90">Revivez votre année sur Toopil.</div>
                  <span className="inline-block mt-5 px-6 py-3 rounded-full bg-white text-[#047857] group-hover:bg-white/90 transition font-extrabold text-base dark:bg-white/15 dark:text-white dark:group-hover:bg-white/25">
                    Commencer →
                  </span>
                </div>

                {/* Teaser cards. Three phone-shaped cards fanned at
                    -8° / 0° / +8°, overlapping. Static markup only —
                    no real Bilan content, so the preview can't spoil
                    anything. The hover lift lives on each card's
                    `motion-safe:group-hover:[transform:...]` so it is
                    skipped when the viewer prefers reduced motion. Each
                    card sets its own full transform (centre + rotate +
                    lift) so the base rotation is preserved during the
                    hover tilt. */}
                <div className="flex-shrink-0 relative w-[260px] h-[180px]" aria-hidden>
                  {/* Card 1 — podium silhouette, left, -8° */}
                  <div
                    className="absolute left-0 top-1/2 w-[90px] h-[160px] rounded-xl bg-gradient-to-b from-emerald-800/90 via-emerald-900/80 to-slate-900/85 border border-white/15 shadow-xl overflow-hidden transition-transform duration-500 ease-out will-change-transform motion-safe:group-hover:[transform:translateY(calc(-50%-6px))_rotate(-11deg)]"
                    style={{ transform: 'translateY(-50%) rotate(-8deg)' }}
                  >
                    <div className="absolute top-3 inset-x-0 text-center text-[9px] font-semibold tracking-[0.18em] uppercase text-white/70">Podium</div>
                    <div className="absolute inset-x-3 bottom-3 flex items-end gap-1.5">
                      <div className="flex-1 h-[38px] rounded-t-md bg-slate-300/85" />
                      <div className="flex-1 h-[58px] rounded-t-md bg-amber-400/90" />
                      <div className="flex-1 h-[28px] rounded-t-md bg-amber-700/80" />
                    </div>
                  </div>

                  {/* Card 2 — blurred big number, centre, 0°, on top */}
                  <div
                    className="absolute left-1/2 top-1/2 w-[94px] h-[168px] rounded-xl bg-gradient-to-b from-indigo-800/90 via-indigo-900/85 to-slate-900/90 border border-white/15 shadow-2xl overflow-hidden z-10 transition-transform duration-500 ease-out will-change-transform motion-safe:group-hover:[transform:translate(-50%,calc(-50%-10px))]"
                    style={{ transform: 'translate(-50%, -50%)' }}
                  >
                    <div className="absolute top-3 inset-x-0 text-center text-[9px] font-semibold tracking-[0.18em] uppercase text-white/70">Les chiffres</div>
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div
                        className="text-[38px] font-black text-white/90 tracking-tight tabular-nums"
                        style={{ filter: 'blur(1.5px)' }}
                      >
                        2026
                      </div>
                    </div>
                  </div>

                  {/* Card 3 — trophy emoji, right, +8° */}
                  <div
                    className="absolute right-0 top-1/2 w-[90px] h-[160px] rounded-xl bg-gradient-to-b from-amber-700/90 via-amber-900/80 to-slate-900/90 border border-white/15 shadow-xl overflow-hidden transition-transform duration-500 ease-out will-change-transform motion-safe:group-hover:[transform:translateY(calc(-50%-6px))_rotate(11deg)]"
                    style={{ transform: 'translateY(-50%) rotate(8deg)' }}
                  >
                    <div className="absolute top-3 inset-x-0 text-center text-[9px] font-semibold tracking-[0.18em] uppercase text-white/70">Trophées</div>
                    <div className="absolute inset-0 flex items-center justify-center text-[56px] leading-none" style={{ filter: 'blur(0.5px)' }}>🏆</div>
                  </div>
                </div>
              </div>
            </div>
          </button>
        </div>
      )}
      {open && <BilanOverlay year={BILAN_YEAR} onClose={() => setOpen(false)} backdrop="dashboard" />}
    </>
  );
}
