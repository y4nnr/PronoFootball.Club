import { useEffect, useState } from 'react';
import BilanOverlay from './BilanOverlay';

/**
 * Dashboard banner that advertises "Le Bilan <year>". Clicking it opens
 * the Bilan as an overlay on top of the dashboard (not a navigation) so
 * the user returns straight to what they were doing. Dismissible via the
 * small X — the dismissal survives reloads via localStorage. The banner
 * hides itself past `CUTOFF_DATE` (next year's Jan 31) and reappears next
 * year under a new storage key.
 */
const BILAN_YEAR = 2026;
const CUTOFF_DATE = new Date('2027-01-31T23:59:59Z');
const STORAGE_KEY = `bilan-${BILAN_YEAR}-dismissed`;

export default function BilanBanner() {
  // `null` = SSR / unknown — avoids hydration mismatch when localStorage
  // decides visibility only on the client.
  const [visible, setVisible] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (new Date() > CUTOFF_DATE) { setVisible(false); return; }
    try {
      setVisible(localStorage.getItem(STORAGE_KEY) !== '1');
    } catch {
      setVisible(true);
    }
  }, []);

  const dismiss = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try { localStorage.setItem(STORAGE_KEY, '1'); } catch { /* private mode */ }
    setVisible(false);
  };

  return (
    <>
      {visible === true && (
        <div className="mb-6">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="group block w-full text-left overflow-hidden rounded-2xl p-4 sm:p-5 bg-gradient-to-br from-[#00A36C] via-[#0b5d43] to-[#04140d] text-white shadow-lg hover:shadow-xl transition-shadow"
            aria-label={`Ouvrir Le Bilan ${BILAN_YEAR}`}
          >
            <div className="relative">
              <div className="absolute -right-10 -top-10 w-40 h-40 rounded-full bg-[#F5C542]/20 blur-3xl pointer-events-none" aria-hidden />
              <div className="relative flex items-center justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold tracking-[0.3em] uppercase opacity-80">Nouveau</div>
                  <div className="text-lg sm:text-xl font-extrabold mt-1">🎉 Le Bilan {BILAN_YEAR} est là&nbsp;!</div>
                  <div className="text-sm opacity-90 mt-1">Revivez votre année — matchs, toopils, trophées.</div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <span className="hidden sm:inline-block px-4 py-2 rounded-full bg-white/15 group-hover:bg-white/25 transition font-extrabold text-sm">
                    Commencer →
                  </span>
                  <span
                    role="button"
                    aria-label="Masquer ce bandeau"
                    tabIndex={0}
                    onClick={dismiss}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') dismiss(e as unknown as React.MouseEvent); }}
                    className="w-8 h-8 grid place-items-center rounded-full bg-white/10 hover:bg-white/25 transition cursor-pointer"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden><path d="M18 6L6 18M6 6l12 12"/></svg>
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
