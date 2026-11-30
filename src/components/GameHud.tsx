import { FighterHudSnapshot, MatchHudSnapshot } from '../game/types';
import { FighterEmblem } from './FighterEmblem';

interface GameHudProps {
  hud: MatchHudSnapshot;
  muted: boolean;
  isOnline?: boolean;
  touchActive?: boolean;
  onToggleMute: () => void;
  onPause: () => void;
  onRestart: () => void;
  onShowHotkeys?: () => void;
}

const SLOT_CARD_STYLES = [
  { border: 'border-red-500/75', tagBg: 'bg-red-600' },
  { border: 'border-blue-500/75', tagBg: 'bg-blue-600' },
  { border: 'border-emerald-500/75', tagBg: 'bg-emerald-600' },
  { border: 'border-amber-500/75', tagBg: 'bg-amber-600' },
  { border: 'border-pink-500/75', tagBg: 'bg-pink-600' },
  { border: 'border-violet-500/75', tagBg: 'bg-violet-600' },
] as const;

function getSlotCardStyle(slot: number) {
  return SLOT_CARD_STYLES[slot % SLOT_CARD_STYLES.length] ?? SLOT_CARD_STYLES[0];
}

function getDamageColor(damage: number): string {
  if (damage >= 120) return 'text-red-400';
  if (damage >= 70) return 'text-amber-300';
  return 'text-slate-50';
}

function FighterCard({
  fighter,
  compact = false,
}: {
  fighter: FighterHudSnapshot;
  compact?: boolean;
}) {
  const slotStyle = getSlotCardStyle(fighter.slot);
  const tagLabel =
    fighter.isLocalControl === true
      ? 'YOU'
      : fighter.label ?? (fighter.isCpu ? 'CPU' : `P${fighter.slot + 1}`);
  const eliminated = fighter.stocks <= 0;

  return (
    <div
      className={`flex items-center rounded-xl bg-slate-950/90 border-2 ${slotStyle.border} shadow-[0_8px_20px_rgba(0,0,0,0.55)] min-w-0 transition-opacity ${
        eliminated ? 'opacity-45 grayscale-[35%]' : ''
      } ${
        compact
          ? 'gap-1.5 sm:gap-2 px-2 py-1 sm:px-2.5 sm:py-1.5 min-w-[122px] sm:min-w-[162px] max-w-[175px]'
          : 'gap-2 sm:gap-3 px-2.5 py-1.5 sm:px-3.5 sm:py-2.5 flex-1 max-w-[180px] sm:flex-none sm:max-w-none sm:min-w-[235px]'
      }`}
    >
      <div className="relative shrink-0">
        <FighterEmblem
          id={fighter.id}
          className={compact ? 'w-7 h-7 sm:w-8 sm:h-8' : 'w-8 h-8 sm:w-11 sm:h-11'}
        />
        <span
          className={`absolute -bottom-1 -right-1 px-1 py-0.2 rounded text-[8px] sm:text-[9px] font-extrabold tracking-wide text-white ${slotStyle.tagBg}`}
        >
          {tagLabel}
        </span>
      </div>

      <div className="flex flex-col flex-1 min-w-0">
        <div className="flex items-baseline justify-between gap-1 sm:gap-2">
          <span
            className={`font-display font-bold tracking-wide text-slate-100 leading-none truncate ${
              compact ? 'text-xs sm:text-sm' : 'text-sm sm:text-lg'
            }`}
          >
            {fighter.name}
          </span>
          <span
            data-testid={`damage-p${fighter.slot + 1}`}
            className={`font-display font-extrabold leading-none tabular-nums hud-stroke ${
              compact ? 'text-lg sm:text-2xl' : 'text-2xl sm:text-3xl'
            } ${getDamageColor(fighter.damage)}`}
          >
            {eliminated ? 'OUT' : `${fighter.damage}%`}
          </span>
        </div>

        {/* Discrete Stock Pips (Full vs Empty Hollow Socket) */}
        <div
          className={`flex items-center gap-1 ${compact ? 'mt-0.5 sm:mt-1' : 'sm:gap-1.5 mt-1 sm:mt-1.5'}`}
          aria-label={`${fighter.stocks} stocks remaining`}
        >
          {Array.from({ length: fighter.maxStocks }).map((_, idx) => {
            const alive = idx < fighter.stocks;
            return (
              <svg
                key={idx}
                viewBox="0 0 14 14"
                className={compact ? 'w-2.5 h-2.5 sm:w-3 sm:h-3' : 'w-3 h-3 sm:w-3.5 sm:h-3.5'}
                aria-hidden="true"
              >
                <circle
                  cx="7"
                  cy="7"
                  r="5.5"
                  fill={alive ? fighter.primaryColor : 'transparent'}
                  stroke={alive ? fighter.accentColor : '#475569'}
                  strokeWidth="2"
                />
              </svg>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function GameHud({
  hud,
  muted,
  isOnline = false,
  touchActive = false,
  onToggleMute,
  onPause,
  onRestart,
  onShowHotkeys,
}: GameHudProps) {
  const mins = Math.floor(hud.elapsedSeconds / 60);
  const secs = String(hud.elapsedSeconds % 60).padStart(2, '0');
  const isMulti = hud.fighters.length > 2;
  const isDramaticBanner =
    hud.koBannerText === 'KO!' ||
    hud.koBannerText === 'GAME!' ||
    Boolean(hud.koBannerText?.endsWith('OUT!'));

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-3 sm:p-5">
      <div className="flex flex-col gap-2">
        {/* Top Row: Match Clock (+ inline cards on 2P landscape touch) + Utility Icon Buttons */}
        <div className="flex items-start justify-between gap-2">
          {touchActive && !isMulti ? (
            <div className="hidden sm:flex items-start gap-2.5">
              {hud.fighters[0] && <FighterCard fighter={hud.fighters[0]} />}
              <div className="flex flex-col items-center gap-1 self-center">
                <div className="px-3 py-1 rounded-lg bg-slate-950/88 border border-slate-700/75 text-slate-100 font-mono-tabular text-sm font-bold shadow-md">
                  {mins}:{secs}
                </div>
                {hud.chaosMode && (
                  <span className="px-2 py-0.5 rounded bg-orange-950/90 border border-orange-500/70 text-[9px] font-extrabold uppercase tracking-wider text-orange-300">
                    Chaos Hazards
                  </span>
                )}
              </div>
              {hud.fighters[1] && <FighterCard fighter={hud.fighters[1]} />}
            </div>
          ) : (
            <div className="w-28 hidden sm:block" />
          )}

          <div
            className={`flex items-center gap-2 ${
              touchActive && !isMulti ? 'sm:hidden' : ''
            }`}
          >
            <div className="px-3.5 py-1 rounded-lg bg-slate-950/88 border border-slate-700/75 text-slate-100 font-mono-tabular text-sm font-bold shadow-md">
              {mins}:{secs}
            </div>
            {hud.chaosMode && (
              <div className="px-2.5 py-1 rounded-lg bg-orange-950/90 border border-orange-500/75 text-orange-300 text-[10px] sm:text-xs font-extrabold uppercase tracking-wider shadow-md">
                Chaos Hazards
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 pointer-events-auto shrink-0">
            {onShowHotkeys && (
              <button
                type="button"
                tabIndex={-1}
                aria-label="View Controls and Hotkeys Guide"
                title="Controls & Hotkeys"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onShowHotkeys();
                }}
                className="w-10 h-10 rounded-lg bg-slate-950/90 hover:bg-slate-800 border border-slate-700 hover:border-amber-500/60 text-slate-100 hover:text-amber-300 flex items-center justify-center transition-colors cursor-pointer"
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="4" width="20" height="16" rx="2" />
                  <path d="M6 8h.001" />
                  <path d="M10 8h.001" />
                  <path d="M14 8h.001" />
                  <path d="M18 8h.001" />
                  <path d="M8 12h.001" />
                  <path d="M12 12h.001" />
                  <path d="M16 12h.001" />
                  <path d="M7 16h10" />
                </svg>
              </button>
            )}

            <button
              type="button"
              tabIndex={-1}
              aria-label={muted ? 'Unmute audio (M)' : 'Mute audio (M)'}
              title={muted ? 'Unmute (M)' : 'Mute (M)'}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleMute();
              }}
              className="w-10 h-10 rounded-lg bg-slate-950/90 hover:bg-slate-800 border border-slate-700 text-slate-100 flex items-center justify-center transition-colors cursor-pointer"
            >
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" />
                {muted ? (
                  <>
                    <line x1="22" y1="9" x2="16" y2="15" />
                    <line x1="16" y1="9" x2="22" y2="15" />
                  </>
                ) : (
                  <>
                    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                    <path d="M18.5 5.5a9 9 0 0 1 0 13" />
                  </>
                )}
              </svg>
            </button>

            {!isOnline && (
              <button
                type="button"
                tabIndex={-1}
                aria-label="Restart match (R)"
                title="Restart (R)"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onRestart();
                }}
                className="w-10 h-10 rounded-lg bg-slate-950/90 hover:bg-slate-800 border border-slate-700 text-slate-100 flex items-center justify-center transition-colors cursor-pointer"
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                  <path d="M3 3v5h5" />
                </svg>
              </button>
            )}

            <button
              type="button"
              tabIndex={-1}
              aria-label="Pause match (P or Escape)"
              title="Pause (Esc)"
              onClick={(e) => {
                e.currentTarget.blur();
                onPause();
              }}
              className="w-10 h-10 rounded-lg bg-slate-950/90 hover:bg-slate-800 border border-slate-700 text-slate-100 flex items-center justify-center transition-colors cursor-pointer"
            >
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor">
                <rect x="6" y="5" width="4" height="14" rx="1" />
                <rect x="14" y="5" width="4" height="14" rx="1" />
              </svg>
            </button>
          </div>
        </div>

        {/* Touch HUD: place Fighter Cards cleanly below top bar (all fighters in Chaos mode, portrait-only in 2P) */}
        {touchActive && (
          <div
            className={`${
              isMulti ? 'flex flex-wrap' : 'flex sm:hidden'
            } items-start justify-center gap-1.5 sm:gap-2`}
          >
            {hud.fighters.map((f) => (
              <FighterCard key={`touch-hud-${f.slot}`} fighter={f} compact={isMulti} />
            ))}
          </div>
        )}
      </div>

      {/* Transient Countdown / KO Callout */}
      {(hud.countdownText || hud.koBannerText) && (
        <div className="fixed inset-0 pointer-events-none flex items-center justify-center">
          {isDramaticBanner && hud.koBannerText ? (
            <div
              key={hud.koBannerText}
              className="relative flex items-center justify-center animate-ko-slam"
            >
              <div
                className={`absolute -inset-x-20 sm:-inset-x-28 h-14 sm:h-16 -skew-x-12 rounded-sm shadow-[0_12px_36px_rgba(0,0,0,0.6)] border-y-2 ${
                  hud.koBannerText === 'GAME!'
                    ? 'bg-gradient-to-r from-transparent via-red-600/90 to-transparent border-amber-300'
                    : 'bg-gradient-to-r from-transparent via-amber-500/90 to-transparent border-yellow-200'
                }`}
              />
              <div
                className={`relative font-display italic font-extrabold text-6xl sm:text-9xl tracking-widest hud-stroke drop-shadow-[0_6px_22px_rgba(251,191,36,0.65)] ${
                  hud.koBannerText === 'GAME!' ? 'text-yellow-300' : 'text-white'
                }`}
              >
                {hud.koBannerText}
              </div>
            </div>
          ) : (
            <div className="font-display italic font-extrabold text-6xl sm:text-8xl tracking-wider text-amber-400 hud-stroke">
              {hud.countdownText ?? hud.koBannerText}
            </div>
          )}
        </div>
      )}

      {/* Bottom Row: Classic Smash Fighter Cards when Touch Controls are inactive */}
      {!touchActive && (
        <div
          className={`flex items-end justify-center pb-1 ${
            isMulti ? 'flex-wrap gap-1.5 sm:gap-2.5' : 'gap-2.5 sm:gap-10'
          }`}
        >
          {hud.fighters.map((f) => (
            <FighterCard key={`hud-${f.slot}`} fighter={f} compact={isMulti} />
          ))}
        </div>
      )}
    </div>
  );
}
