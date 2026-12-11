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
            className="group bilan-banner-shimmer relative block w-full text-left overflow-hidden rounded-2xl p-4 sm:p-5 text-white shadow-xl shadow-emerald-500/40 hover:shadow-emerald-500/50 transition-shadow bg-gradient-to-br from-[#047857] via-[#00A36C] to-[#0f766e] dark:bg-gradient-to-br dark:from-[#00A36C] dark:via-[#0b5d43] dark:to-[#04140d] dark:shadow-lg dark:shadow-black/40 dark:hover:shadow-xl"
            aria-label={`Ouvrir Le Bilan ${BILAN_YEAR}`}
          >
            <div className="relative">
              {/* Gold glow blob — shared by light and dark so the banner has
                  the same warm spark in both themes. */}
              <div className="absolute -right-10 -top-10 w-40 h-40 rounded-full bg-[#F5C542]/25 blur-3xl pointer-events-none" aria-hidden />
              <div className="relative flex items-center justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold tracking-[0.3em] uppercase text-white/80">Nouveau</div>
                  <div className="text-lg sm:text-xl font-extrabold mt-1">🎉 Le Bilan {BILAN_YEAR} est là&nbsp;!</div>
                  <div className="text-sm mt-1 text-white/90">Revivez votre année — matchs, toopils, trophées.</div>
                </div>
                <div className="flex-shrink-0">
                  <span className="hidden sm:inline-block px-4 py-2 rounded-full bg-white text-[#047857] group-hover:bg-white/90 transition font-extrabold text-sm dark:bg-white/15 dark:text-white dark:group-hover:bg-white/25">
                    Commencer →
                  </span>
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
