import { useEffect, useState } from 'react';

/**
 * "Toopil.app" wordmark shared across the navbar and the landing/login
 * header, so a seasonal decoration (Santa hat during Christmas) stays
 * in one place.
 *
 * The hat is an inline SVG (no asset, no new dep) positioned absolutely
 * on the top-right corner of the ".app" letters so it doesn't affect
 * header layout or height. Decorative only — aria-hidden and pointer-
 * events-none.
 */

/**
 * True from 1 December through 6 January (Epiphany), based on the
 * client's local date. Kept as a named helper so it can be reused,
 * unit-tested, or disabled from one place later.
 */
export function isChristmasSeason(now: Date = new Date()): boolean {
  const m = now.getMonth(); // 0-indexed; December = 11
  const d = now.getDate();
  if (m === 11) return true;             // Dec 1–31
  if (m === 0 && d <= 6) return true;    // Jan 1–6
  return false;
}

export default function BrandLogo({ className = '' }: { className?: string }) {
  // Only decide the season on the client — SSR renders without the hat
  // to keep hydration clean. The hat appears on the first paint after
  // mount; there is no visible flash because the span layout never moves.
  const [showHat, setShowHat] = useState(false);
  useEffect(() => { setShowHat(isChristmasSeason()); }, []);

  return (
    <span className={`relative inline-block ${className}`}>
      Toopil<span className="dark:text-accent-dark-500">.app</span>
      {showHat && <SantaHat />}
    </span>
  );
}

function SantaHat() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute -top-[0.55em] -right-[0.2em] w-[1em] h-[1em] bilan-santa-hat"
    >
      <svg
        viewBox="0 0 32 32"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full block"
      >
        {/* Red hat body: floppy cone curving up-right to the pompom */}
        <path
          d="M 3 23 Q 4 14 12 11 Q 20 8 26 5 Q 24 11 20 15 Q 14 20 8 22 Z"
          fill="#DC2626"
        />
        {/* White fur trim band at the base of the hat */}
        <rect x="1" y="21" width="22" height="6" rx="3" fill="#ffffff" />
        {/* Subtle shading on the fur */}
        <rect x="1" y="21" width="22" height="2" rx="1" fill="#f3f4f6" />
        {/* Pompom at the tip */}
        <circle cx="27" cy="5" r="3.5" fill="#ffffff" />
        <circle cx="27" cy="5" r="3.5" fill="none" stroke="#e5e7eb" strokeWidth="0.5" />
      </svg>
    </span>
  );
}
