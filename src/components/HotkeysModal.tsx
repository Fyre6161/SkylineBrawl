import { useEffect, useState } from 'react';
import { GameMode, MatchConfig } from '../game/types';
import { HotkeySettings, formatKeyCode } from '../game/hotkeys';
import { FIGHTERS } from '../game/fighters';
import { FighterEmblem } from './FighterEmblem';

export interface HotkeysModalProps {
  isOpen: boolean;
  mode: GameMode;
  config: MatchConfig;
  hotkeys: HotkeySettings;
  gamepadCount: number;
  showTouchControls: boolean;
  dontShowAgain: boolean;
  onToggleDontShowAgain: (val: boolean) => void;
  onClose: () => void;
  title?: string;
  isMidMatch?: boolean;
}

type TabType = 'keyboard' | 'gamepad' | 'touch' | 'fighters';

function KeyBadge({ label, alt }: { label: string; alt?: string }) {
  return (
    <div className="inline-flex items-center gap-1.5">
      <kbd className="inline-flex items-center justify-center min-w-[28px] h-7 px-2 rounded-md bg-slate-800 border-b-2 border-slate-700 text-amber-300 font-mono text-xs font-bold shadow-sm select-none">
        {label}
      </kbd>
      {alt && (
        <>
          <span className="text-slate-500 text-xs">/</span>
          <kbd className="inline-flex items-center justify-center min-w-[28px] h-7 px-2 rounded-md bg-slate-850 border-b-2 border-slate-750 text-slate-300 font-mono text-xs font-semibold shadow-sm select-none">
            {alt}
          </kbd>
        </>
      )}
    </div>
  );
}

export function HotkeysModal({
  isOpen,
  mode,
  config,
  hotkeys,
  gamepadCount,
  showTouchControls,
  dontShowAgain,
  onToggleDontShowAgain,
  onClose,
  title = 'HOW TO PLAY & HOTKEYS',
  isMidMatch = false,
}: HotkeysModalProps) {
  const [activeTab, setActiveTab] = useState<TabType>(() => {
    if (showTouchControls && gamepadCount === 0) return 'touch';
    if (gamepadCount > 0) return 'gamepad';
    return 'keyboard';
  });

  const p1Fighter = FIGHTERS[config.p1Fighter] ?? FIGHTERS.blaze;
  const p2Fighter = FIGHTERS[config.p2Fighter] ?? FIGHTERS.gale;
  const isLocal = mode === 'local';

  // Listen for Enter, Space, Escape, or Attack keys to quickly dismiss and fight
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't close if user is typing in a checkbox or input
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;

      if (e.code === 'Enter' || e.code === 'Space' || e.code === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      // Allow dismissing with attack keys
      const p1Atk = hotkeys.singlePrimary.attack;
      const localP1Atk = hotkeys.localP1.attack;
      if (e.code === p1Atk || e.code === localP1Atk || e.code === 'KeyJ' || e.code === 'KeyF') {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, hotkeys]);

  // Gamepad A / Start dismiss listener
  useEffect(() => {
    if (!isOpen) return;
    const interval = window.setInterval(() => {
      const pads = navigator.getGamepads?.() || [];
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (!p) continue;
        // Button 0 (A / Cross) or Button 9 (Start)
        if (p.buttons[0]?.pressed || p.buttons[9]?.pressed) {
          onClose();
          break;
        }
      }
    }, 100);
    return () => window.clearInterval(interval);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const modeBadge =
    mode === 'local' ? '2-Player Local' : mode === 'cpu' ? 'Player vs CPU' : 'Online Room';

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/85 p-3 sm:p-5 backdrop-blur-sm overflow-y-auto animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-label="Controls and Hotkeys"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-2xl rounded-2xl bg-slate-900 border-2 border-amber-500/80 shadow-[0_20px_50px_rgba(0,0,0,0.85)] flex flex-col [@media(min-height:540px)]:max-h-[92dvh] [@media(min-height:540px)]:overflow-hidden my-auto">
        {/* Header Bar */}
        <div className="relative shrink-0 bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/50 flex items-center justify-center text-amber-400 shrink-0">
              <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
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
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-widest text-amber-400">
                  Battle Controls
                </span>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-slate-800 text-slate-300 border border-slate-700">
                  {modeBadge}
                </span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold italic tracking-wide text-white leading-tight">
                {title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close hotkeys guide"
            className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="shrink-0 flex items-center border-b border-slate-800 bg-slate-950/60 px-4 pt-2.5 gap-2 overflow-x-auto text-xs font-bold">
          <button
            type="button"
            onClick={() => setActiveTab('keyboard')}
            className={`pb-2.5 px-3 border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'keyboard'
                ? 'border-amber-400 text-amber-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <span>⌨ Keyboard</span>
            {isLocal && (
              <span className="px-1.5 py-0.2 rounded text-[10px] bg-amber-500/20 text-amber-300">
                2P
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('gamepad')}
            className={`pb-2.5 px-3 border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'gamepad'
                ? 'border-amber-400 text-amber-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <span>🎮 Gamepad</span>
            {gamepadCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
                Connected ({gamepadCount})
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('touch')}
            className={`pb-2.5 px-3 border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'touch'
                ? 'border-amber-400 text-amber-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <span>📱 Touch HUD</span>
            {showTouchControls && (
              <span className="px-1.5 py-0.2 rounded text-[10px] bg-blue-500/20 text-blue-400">
                Active
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('fighters')}
            className={`pb-2.5 px-3 border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'fighters'
                ? 'border-amber-400 text-amber-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <span>⚔ Fighter Specials</span>
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 flex flex-col gap-4 text-slate-200 text-sm">
          {/* TAB 1: KEYBOARD */}
          {activeTab === 'keyboard' && (
            <>
              {isLocal ? (
                /* 2-Player Local Dual Columns */
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {/* Player 1 Card */}
                  <div className="rounded-xl bg-slate-950/80 border border-red-500/60 p-3.5 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between border-b border-red-500/30 pb-2">
                      <div className="flex items-center gap-2">
                        <FighterEmblem id={p1Fighter.id} className="w-6 h-6" />
                        <span className="font-bold text-red-400 uppercase text-xs tracking-wider">
                          Player 1 ({p1Fighter.name})
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400">Left Side</span>
                    </div>

                    <div className="flex flex-col gap-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Move Left / Right</span>
                        <div className="flex gap-1">
                          <KeyBadge label={formatKeyCode(hotkeys.localP1.left)} />
                          <KeyBadge label={formatKeyCode(hotkeys.localP1.right)} />
                        </div>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Aim Up / Jump</span>
                        <KeyBadge label={formatKeyCode(hotkeys.localP1.up)} />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Crouch / Drop Down</span>
                        <KeyBadge label={formatKeyCode(hotkeys.localP1.down)} />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 font-semibold text-white">Jump</span>
                        <KeyBadge label={formatKeyCode(hotkeys.localP1.jump)} />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 font-semibold text-amber-300">
                          Normal Attack
                        </span>
                        <KeyBadge label={formatKeyCode(hotkeys.localP1.attack)} />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 font-semibold text-cyan-300">
                          Special Move
                        </span>
                        <KeyBadge label={formatKeyCode(hotkeys.localP1.special)} />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 font-semibold text-emerald-300">
                          Shield / Air Dodge
                        </span>
                        <KeyBadge label={formatKeyCode(hotkeys.localP1.shield)} />
                      </div>
                      <div className="flex items-center justify-between pt-1 border-t border-slate-800/80 text-[11px]">
                        <span className="text-amber-400/90 font-medium">Recovery Leap</span>
                        <span className="text-slate-300 font-mono">
                          {formatKeyCode(hotkeys.localP1.up)} + {formatKeyCode(hotkeys.localP1.special)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Player 2 Card */}
                  <div className="rounded-xl bg-slate-950/80 border border-blue-500/60 p-3.5 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between border-b border-blue-500/30 pb-2">
                      <div className="flex items-center gap-2">
                        <FighterEmblem id={p2Fighter.id} className="w-6 h-6" />
                        <span className="font-bold text-blue-400 uppercase text-xs tracking-wider">
                          Player 2 ({p2Fighter.name})
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400">Right Side</span>
                    </div>

                    <div className="flex flex-col gap-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Move Left / Right</span>
                        <div className="flex gap-1">
                          <KeyBadge label={formatKeyCode(hotkeys.localP2.left)} />
                          <KeyBadge label={formatKeyCode(hotkeys.localP2.right)} />
                        </div>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Aim Up / Jump</span>
                        <KeyBadge label={formatKeyCode(hotkeys.localP2.up)} />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Crouch / Drop Down</span>
                        <KeyBadge label={formatKeyCode(hotkeys.localP2.down)} />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 font-semibold text-white">Jump</span>
                        <KeyBadge label={formatKeyCode(hotkeys.localP2.jump)} />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 font-semibold text-amber-300">
                          Normal Attack
                        </span>
                        <KeyBadge label={formatKeyCode(hotkeys.localP2.attack)} />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 font-semibold text-cyan-300">
                          Special Move
                        </span>
                        <KeyBadge label={formatKeyCode(hotkeys.localP2.special)} />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 font-semibold text-emerald-300">
                          Shield / Air Dodge
                        </span>
                        <KeyBadge label={formatKeyCode(hotkeys.localP2.shield)} />
                      </div>
                      <div className="flex items-center justify-between pt-1 border-t border-slate-800/80 text-[11px]">
                        <span className="text-amber-400/90 font-medium">Recovery Leap</span>
                        <span className="text-slate-300 font-mono">
                          {formatKeyCode(hotkeys.localP2.up)} + {formatKeyCode(hotkeys.localP2.special)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                /* 1-Player vs CPU / Online Standard Keyboard Table */
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 flex flex-col justify-between gap-1.5">
                    <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                      Movement & Direction
                    </span>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-300">Run Left / Right</span>
                      <div className="flex items-center gap-2">
                        <KeyBadge
                          label={formatKeyCode(hotkeys.singlePrimary.left)}
                          alt={formatKeyCode(hotkeys.singleSecondary.left)}
                        />
                        <KeyBadge
                          label={formatKeyCode(hotkeys.singlePrimary.right)}
                          alt={formatKeyCode(hotkeys.singleSecondary.right)}
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-300">Crouch / Drop Platform</span>
                      <KeyBadge
                        label={formatKeyCode(hotkeys.singlePrimary.down)}
                        alt={formatKeyCode(hotkeys.singleSecondary.down)}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 flex flex-col justify-between gap-1.5">
                    <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                      Jumping & Recovery
                    </span>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-300">Jump Button</span>
                      <KeyBadge label={formatKeyCode(hotkeys.singlePrimary.jump)} />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-300">Aim Up / Tap Jump</span>
                      <KeyBadge
                        label={formatKeyCode(hotkeys.singlePrimary.up)}
                        alt={formatKeyCode(hotkeys.singleSecondary.up)}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-950/70 border border-amber-500/30 p-3 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-400 uppercase tracking-wider">
                        Normal Attack (Jab & Tilts)
                      </span>
                      <KeyBadge
                        label={formatKeyCode(hotkeys.singlePrimary.attack)}
                        alt={formatKeyCode(hotkeys.singleSecondary.attack)}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 leading-snug">
                      Tap direction + Attack for Smash finishers. Use in air for Aerial tilts.
                    </p>
                  </div>

                  <div className="rounded-xl bg-slate-950/70 border border-cyan-500/30 p-3 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-cyan-400 uppercase tracking-wider">
                        Special Move
                      </span>
                      <KeyBadge
                        label={formatKeyCode(hotkeys.singlePrimary.special)}
                        alt={formatKeyCode(hotkeys.singleSecondary.special)}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 leading-snug">
                      Each fighter has unique projectile or burst attacks. Up + Special for high recovery!
                    </p>
                  </div>

                  <div className="rounded-xl bg-slate-950/70 border border-emerald-500/30 p-3 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
                        Shield & Air Dodge
                      </span>
                      <KeyBadge
                        label={formatKeyCode(hotkeys.singlePrimary.shield)}
                        alt={formatKeyCode(hotkeys.singleSecondary.shield)}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 leading-snug">
                      Hold on ground to block damage. Tap in mid-air to invincibly dodge through hits.
                    </p>
                  </div>

                  <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                        Pause & Menu
                      </span>
                      <div className="flex items-center gap-1.5">
                        <KeyBadge label="Esc" alt="P" />
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-snug">
                      Pause the match at any time or restart with <kbd className="text-amber-300 font-mono">R</kbd>.
                    </p>
                  </div>
                </div>
              )}
            </>
          )}

          {/* TAB 2: GAMEPAD */}
          {activeTab === 'gamepad' && (
            <div className="flex flex-col gap-3">
              <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-4">
                <div className="flex items-center justify-between mb-3 border-b border-slate-800 pb-2">
                  <span className="font-bold text-white text-sm">Standard Controller Mapping</span>
                  <span className="text-xs text-amber-400 font-mono">
                    Xbox / PlayStation / Nintendo layout
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-300">Move & Aim</span>
                    <span className="font-bold text-amber-300">Left Stick / D-Pad</span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-300">Normal Attack</span>
                    <span className="font-bold text-amber-300">A / Cross button</span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-300">Special Move</span>
                    <span className="font-bold text-cyan-300">B / Circle button</span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-300">Jump</span>
                    <span className="font-bold text-white">X / Y / LB (Left Bumper)</span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-300">Shield & Air Dodge</span>
                    <span className="font-bold text-emerald-300">RB / LT / RT (Triggers)</span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-300">Pause Match</span>
                    <span className="font-bold text-slate-200">Start / Options button</span>
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
                <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0 text-emerald-400" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10" />
                  <path d="M12 16v-4" />
                  <path d="M12 8h.01" />
                </svg>
                <span>
                  Plug in any USB or Bluetooth gamepad! Skyline Brawl automatically handles hot-plugging and button calibration.
                </span>
              </div>
            </div>
          )}

          {/* TAB 3: TOUCH HUD */}
          {activeTab === 'touch' && (
            <div className="flex flex-col gap-3">
              <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-4 flex flex-col gap-2.5">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="font-bold text-white text-sm">On-Screen Mobile Touch HUD</span>
                  <span className="text-xs text-blue-400">Zero-zoom touch controls</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-300">Left Virtual Joystick</span>
                    <span className="font-bold text-white">Run, Aim, Crouch</span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-300">ATK Button</span>
                    <span className="font-bold text-amber-300">Normal Attack / Smash</span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-300">SPC Button</span>
                    <span className="font-bold text-cyan-300">Special Move / Recovery</span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-300">JMP Button</span>
                    <span className="font-bold text-blue-300">Jump / Double Jump</span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-300">SHD Button</span>
                    <span className="font-bold text-emerald-300">Shield & Air Dodge</span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-300">High Recovery</span>
                    <span className="font-bold text-amber-400">Stick UP + SPC</span>
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-blue-950/40 border border-blue-500/30 text-xs text-blue-200">
                You can customize button scale and drag positions in Title Screen Settings or from the Pause menu!
              </div>
            </div>
          )}

          {/* TAB 4: FIGHTER SPECIALS */}
          {activeTab === 'fighters' && (
            <div className="flex flex-col gap-3">
              <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-300">
                Every fighter features specialized special moves and recovery mechanics tailored to their combat archetype.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Active Fighter P1 */}
                <div className="p-3.5 rounded-xl bg-slate-950/90 border-2 border-red-500/70 flex flex-col gap-2">
                  <div className="flex items-center gap-2.5">
                    <FighterEmblem id={p1Fighter.id} className="w-8 h-8" />
                    <div>
                      <div className="text-xs font-bold text-red-400">P1 Active Fighter</div>
                      <div className="text-sm font-extrabold text-white">
                        {p1Fighter.name} · {p1Fighter.archetype}
                      </div>
                    </div>
                  </div>
                  <div className="text-xs text-slate-300 space-y-1.5 pt-1 border-t border-slate-800">
                    <div>
                      <span className="font-bold text-cyan-400">Neutral Special: </span>
                      <span>{p1Fighter.attacks.neutralSpecial.name}</span>
                    </div>
                    <div>
                      <span className="font-bold text-amber-400">Up Special (Recovery): </span>
                      <span>{p1Fighter.attacks.upSpecial.name}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 italic">{p1Fighter.tagline}</div>
                  </div>
                </div>

                {/* Active Fighter P2 / CPU */}
                <div className="p-3.5 rounded-xl bg-slate-950/90 border-2 border-blue-500/70 flex flex-col gap-2">
                  <div className="flex items-center gap-2.5">
                    <FighterEmblem id={p2Fighter.id} className="w-8 h-8" />
                    <div>
                      <div className="text-xs font-bold text-blue-400">
                        {mode === 'cpu' ? 'CPU Opponent' : 'P2 Fighter'}
                      </div>
                      <div className="text-sm font-extrabold text-white">
                        {p2Fighter.name} · {p2Fighter.archetype}
                      </div>
                    </div>
                  </div>
                  <div className="text-xs text-slate-300 space-y-1.5 pt-1 border-t border-slate-800">
                    <div>
                      <span className="font-bold text-cyan-400">Neutral Special: </span>
                      <span>{p2Fighter.attacks.neutralSpecial.name}</span>
                    </div>
                    <div>
                      <span className="font-bold text-amber-400">Up Special (Recovery): </span>
                      <span>{p2Fighter.attacks.upSpecial.name}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 italic">{p2Fighter.tagline}</div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Core Combat Mechanics Advice Banner */}
          <div className="rounded-xl bg-slate-950/50 border border-slate-800/80 p-3 text-xs flex flex-col gap-1.5">
            <span className="font-bold uppercase tracking-wider text-slate-400 text-[11px]">
              Pro Combat Tips
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-slate-300 text-[11px] leading-relaxed">
              <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                <span className="font-bold text-amber-400">💥 Smash Finishers: </span>
                Flick a direction and tap Attack at the exact same moment for massive knockback.
              </div>
              <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                <span className="font-bold text-cyan-400">🚀 Ledge Recovery: </span>
                Save your double jump, then hold Up + Special to leap back onto the stage.
              </div>
              <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                <span className="font-bold text-emerald-400">🛡️ Air Dodging: </span>
                Press Shield while in the air to temporarily become invincible and dodge incoming smashes.
              </div>
            </div>
          </div>
        </div>

        {/* Footer Bar */}
        <div className="shrink-0 bg-slate-950 px-5 py-3.5 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
          <label className="flex items-center gap-2 cursor-pointer select-none text-xs text-slate-400 hover:text-slate-200">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => onToggleDontShowAgain(e.target.checked)}
              className="w-4 h-4 rounded bg-slate-900 border-slate-700 text-amber-500 focus:ring-amber-500 cursor-pointer"
            />
            <span>Don't show automatically at start of match</span>
          </label>

          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-slate-950 font-display text-lg font-extrabold uppercase tracking-wide shadow-lg shadow-amber-500/25 transition-all transform active:scale-95 cursor-pointer flex items-center justify-center gap-2"
          >
            <span>{isMidMatch ? 'Resume Match' : 'FIGHT!'}</span>
            <span className="text-xs font-mono font-bold bg-slate-950/20 px-1.5 py-0.5 rounded">
              Enter / Space
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
