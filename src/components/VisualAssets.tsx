import React from 'react';
import { createPortal } from 'react-dom';
import { DocumentCategory } from '../types/hr';

export const BrandLogo: React.FC<{ subtitle?: string; tone?: 'onDark' | 'onLight' }> = ({ subtitle = 'HR Portal', tone = 'onDark' }) => (
  <div className="flex items-center gap-3 select-none">
    <svg
      width="36"
      height="36"
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      <path d="M20 4L34 12V28L20 36L6 28V12L20 4Z" fill="#0B5216" />
      <path d="M20 4L34 12L20 20L6 12L20 4Z" fill="#7FC689" />
      <path d="M6 12L20 20V36L6 28V12Z" fill="#45A754" />
      <path d="M34 12L20 20V36L34 28V12Z" fill="#0B7A1B" />
      <circle cx="20" cy="14" r="3" fill="#FFFFFF" />
      <circle cx="13" cy="22" r="2.2" fill="#D7EFDA" />
      <circle cx="27" cy="22" r="2.2" fill="#D7EFDA" />
    </svg>
    <div className="leading-tight">
      <div className={`text-lg font-bold tracking-tight whitespace-nowrap ${tone === 'onDark' ? 'text-white' : 'text-slate-900'}`}>Mehnat</div>
      <div className={`text-xs whitespace-nowrap ${tone === 'onDark' ? 'text-white/85' : 'text-slate-500'}`}>{subtitle}</div>
    </div>
  </div>
);

export const CorporateHeroIllustration: React.FC = () => (
  <svg
    viewBox="0 0 460 190"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="w-full h-full object-cover pointer-events-none select-none"
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="skyGrad" x1="0" y1="0" x2="460" y2="190" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#EFF6FF" />
        <stop offset="55%" stopColor="#DBEAFE" />
        <stop offset="100%" stopColor="#BFDBFE" />
      </linearGradient>
      <linearGradient id="towerGrad1" x1="0" y1="20" x2="0" y2="190" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#93C5FD" stopOpacity="0.65" />
        <stop offset="100%" stopColor="#60A5FA" stopOpacity="0.2" />
      </linearGradient>
      <linearGradient id="towerGrad2" x1="0" y1="40" x2="0" y2="190" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#60A5FA" stopOpacity="0.55" />
        <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.18" />
      </linearGradient>
    </defs>
    <rect width="460" height="190" fill="url(#skyGrad)" />
    {/* Modern corporate glass towers */}
    <rect x="190" y="34" width="52" height="156" rx="3" fill="url(#towerGrad1)" />
    <rect x="252" y="16" width="68" height="174" rx="4" fill="url(#towerGrad2)" />
    <rect x="330" y="46" width="56" height="144" rx="3" fill="url(#towerGrad1)" />
    <rect x="396" y="28" width="48" height="162" rx="3" fill="url(#towerGrad2)" />
    {/* Architectural window lines */}
    <g stroke="#FFFFFF" strokeOpacity="0.55" strokeWidth="1.5">
      <line x1="266" y1="30" x2="306" y2="30" />
      <line x1="266" y1="46" x2="306" y2="46" />
      <line x1="266" y1="62" x2="306" y2="62" />
      <line x1="266" y1="78" x2="306" y2="78" />
      <line x1="266" y1="94" x2="306" y2="94" />
      <line x1="342" y1="62" x2="374" y2="62" />
      <line x1="342" y1="78" x2="374" y2="78" />
      <line x1="342" y1="94" x2="374" y2="94" />
    </g>
    {/* Subtle executive team silhouettes */}
    <g fill="#1E3A5F" fillOpacity="0.82">
      {/* Center leader */}
      <circle cx="318" cy="108" r="13" />
      <path d="M290 190C290 158 302 146 318 146C334 146 346 158 346 190H290Z" />
      <path d="M315 147L318 168L321 147H315Z" fill="#93C5FD" />
      {/* Left colleague */}
      <circle cx="268" cy="122" r="10.5" fillOpacity="0.68" />
      <path d="M246 190C246 164 255 154 268 154C281 154 290 164 290 190H246Z" fillOpacity="0.68" />
      {/* Right colleague */}
      <circle cx="368" cy="120" r="10.5" fillOpacity="0.68" />
      <path d="M346 190C346 164 355 154 368 154C381 154 390 164 390 190H346Z" fillOpacity="0.68" />
      {/* Outer team silhouettes */}
      <circle cx="228" cy="134" r="8.5" fillOpacity="0.45" />
      <path d="M211 190C211 170 218 162 228 162C238 162 245 170 245 190H211Z" fillOpacity="0.45" />
      <circle cx="408" cy="132" r="8.5" fillOpacity="0.45" />
      <path d="M391 190C391 170 398 162 408 162C418 162 425 170 425 190H391Z" fillOpacity="0.45" />
    </g>
  </svg>
);

const TONE_MAP: Record<string, { bg: string; suit: string; accent: string }> = {
  blue: { bg: '#DBEAFE', suit: '#1E3A8A', accent: '#2563EB' },
  indigo: { bg: '#E0E7FF', suit: '#312E81', accent: '#4F46E5' },
  teal: { bg: '#CCFBF1', suit: '#134E4A', accent: '#0D9488' },
  rose: { bg: '#FFE4E6', suit: '#881337', accent: '#E11D48' },
  amber: { bg: '#FEF3C7', suit: '#78350F', accent: '#D97706' },
  emerald: { bg: '#D1FAE5', suit: '#064E3B', accent: '#059669' },
  slate: { bg: '#E2E8F0', suit: '#0F172A', accent: '#334155' },
};

/** The photo over the whole screen; a click anywhere or Esc closes it. */
const PhotoViewer: React.FC<{ src: string; name: string; onClose: () => void }> = ({ src, name, onClose }) => {
  React.useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);
  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex flex-col items-center justify-center bg-slate-950/90 p-3 sm:p-6 cursor-zoom-out"
      role="dialog"
      aria-modal="true"
      aria-label={name}
      onClick={(e) => {
        // React events cross the portal: keep the click from reaching a row behind the avatar.
        e.stopPropagation();
        onClose();
      }}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        className="absolute top-3 right-3 w-10 h-10 rounded-full bg-white/10 text-white text-2xl leading-none hover:bg-white/20 cursor-pointer"
        aria-label="Yopish"
      >
        ×
      </button>
      <img src={src} alt={name} className="max-w-full max-h-[calc(100vh-4rem)] object-contain rounded-lg shadow-2xl" />
      <p className="mt-3 text-sm font-medium text-white/90">{name}</p>
    </div>,
    document.body
  );
};

export const EmployeeAvatar: React.FC<{
  fullName: string;
  gender?: 'Erkak' | 'Ayol';
  tone?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  photoUrl?: string | null;
  /** A click opens the photo full screen. On by default for the large (xl) avatar. */
  zoomable?: boolean;
}> = ({ fullName, gender = 'Erkak', tone = 'blue', size = 'md', photoUrl, zoomable = size === 'xl' }) => {
  const palette = TONE_MAP[tone] || TONE_MAP.blue;
  const dims =
    size === 'sm'
      ? 'w-9 h-9'
      : size === 'lg'
        ? 'w-14 h-14'
        : size === 'xl'
          ? 'w-24 h-24 rounded-2xl'
          : 'w-10 h-10';

  const roundedClass = size === 'xl' ? 'rounded-2xl' : 'rounded-full';
  // A photo that cannot be loaded falls back to the drawn avatar, never a broken image.
  const [failedUrl, setFailedUrl] = React.useState<string | null>(null);
  const [zoomed, setZoomed] = React.useState(false);

  if (photoUrl && failedUrl !== photoUrl) {
    const img = (
      <img
        src={photoUrl}
        alt={fullName}
        onError={() => setFailedUrl(photoUrl)}
        loading="lazy"
        className={`${dims} ${roundedClass} object-cover shrink-0 border border-white shadow-xs bg-slate-100`}
      />
    );
    if (!zoomable) return img;
    return (
      <>
        {/* A span, not a button: the avatar often sits inside a clickable row (a button). */}
        <span
          role="button"
          tabIndex={0}
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            setZoomed(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.stopPropagation();
              e.preventDefault();
              setZoomed(true);
            }
          }}
          className={`inline-flex shrink-0 ${roundedClass} cursor-zoom-in hover:ring-2 hover:ring-blue-400 focus-visible:ring-2 focus-visible:ring-blue-500 outline-none`}
          aria-label={`${fullName}: rasmni kattalashtirish`}
          title="Rasmni kattalashtirish"
        >
          {img}
        </span>
        {zoomed && <PhotoViewer src={photoUrl} name={fullName} onClose={() => setZoomed(false)} />}
      </>
    );
  }

  return (
    <div
      className={`${dims} ${roundedClass} overflow-hidden shrink-0 border border-white shadow-xs flex items-center justify-center`}
      style={{ backgroundColor: palette.bg }}
      title={fullName}
    >
      <svg viewBox="0 0 64 64" fill="none" className="w-full h-full" aria-hidden="true">
        <rect width="64" height="64" fill={palette.bg} />
        {/* Shoulders / Suit */}
        <path
          d="M10 64C10 47 19 41 32 41C45 41 54 47 54 64H10Z"
          fill={palette.suit}
        />
        {/* White shirt collar */}
        <path d="M25 41L32 53L39 41H25Z" fill="#FFFFFF" />
        {gender === 'Erkak' ? (
          <path d="M30.5 44L32 55L33.5 44H30.5Z" fill={palette.accent} />
        ) : (
          <circle cx="32" cy="46" r="2" fill={palette.accent} />
        )}
        {/* Neck */}
        <rect x="28" y="34" width="8" height="8" rx="3" fill="#F3C6A5" />
        {/* Hair back for female */}
        {gender === 'Ayol' && (
          <path
            d="M18 26C18 15 24 10 32 10C40 10 46 15 46 26V39C46 41 44 42 42 42H22C20 42 18 41 18 39V26Z"
            fill="#27272A"
          />
        )}
        {/* Head */}
        <circle cx="32" cy="25" r="11" fill="#F7D3B6" />
        {/* Hair top */}
        {gender === 'Erkak' ? (
          <path
            d="M21 23C21 15 25.5 11.5 32 11.5C38.5 11.5 43 15 43 23C41 19 37 17.5 32 17.5C27 17.5 23 19 21 23Z"
            fill="#1F2937"
          />
        ) : (
          <path
            d="M20.5 24C21 15 26 11.5 32 11.5C38 11.5 43 15 43.5 24C39.5 19.5 35 18 29 18.5C25 19 22 21 20.5 24Z"
            fill="#27272A"
          />
        )}
        {/* Subtle facial features */}
        <circle cx="28" cy="25" r="1.2" fill="#1E293B" />
        <circle cx="36" cy="25" r="1.2" fill="#1E293B" />
        <path
          d="M29 30C30.2 31.2 33.8 31.2 35 30"
          stroke="#9A5B42"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
};

export const OfficialDocumentPreview: React.FC<{ category: DocumentCategory }> = ({ category }) => {
  const sealColor =
    category === 'Diplom'
      ? '#1D4ED8'
      : category === 'Sudlanmaganlik'
        ? '#0D9488'
        : category === 'Narkologiya'
          ? '#0284C7'
          : '#4F46E5';

  return (
    <div className="w-28 h-20 rounded-lg border border-slate-200 bg-slate-50 p-2 shrink-0 overflow-hidden select-none">
      <svg viewBox="0 0 120 84" fill="none" className="w-full h-full" aria-hidden="true">
        <rect
          x="2"
          y="2"
          width="116"
          height="80"
          rx="4"
          fill="#FFFFFF"
          stroke="#CBD5E1"
          strokeWidth="1.5"
        />
        <rect
          x="7"
          y="7"
          width="106"
          height="70"
          rx="2"
          stroke={sealColor}
          strokeOpacity="0.25"
          strokeWidth="1"
        />
        <circle cx="60" cy="20" r="6" fill={sealColor} fillOpacity="0.18" />
        <circle cx="60" cy="20" r="3" fill={sealColor} />
        <rect x="28" y="31" width="64" height="3.5" rx="1.5" fill="#334155" />
        <rect x="20" y="40" width="80" height="2.5" rx="1.2" fill="#94A3B8" />
        <rect x="24" y="46" width="72" height="2.5" rx="1.2" fill="#CBD5E1" />
        <rect x="20" y="52" width="66" height="2.5" rx="1.2" fill="#CBD5E1" />
        {/* Official stamp */}
        <circle
          cx="90"
          cy="63"
          r="8"
          stroke={sealColor}
          strokeOpacity="0.65"
          strokeWidth="1.5"
        />
        <path
          d="M22 65C27 61 31 67 37 63"
          stroke="#475569"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
};
