import { useEffect, useState } from 'react';
import { FIGHTER_LIST, FIGHTERS } from '../game/fighters';
import {
  createDefaultHotkeys,
  formatControlSummary,
  formatKeyCode,
  HOTKEY_ACTION_LABELS,
  HotkeySettings,
  rebindHotkey,
  RebindTarget,
} from '../game/hotkeys';
import { QuickMatchStatus } from '../game/matchmaking';
import { buildRoomInviteUrl, isValidRoomCode, normalizeRoomCode } from '../game/netcode';
import { STAGE_LIST, STAGES } from '../game/stages';
import { TouchControlMode, TouchLayoutConfig } from '../game/touchInput';
import {
  CpuDifficulty,
  FighterId,
  GameMode,
  LobbyPlayerInfo,
  MatchConfig,
  OnlineConnectionStatus,
  OnlineRole,
  StageId,
} from '../game/types';
import { FighterEmblem } from './FighterEmblem';

export type MenuView = 'main' | 'setup' | 'online' | 'settings' | 'hud_editor';
export type OnlineTab = 'quick' | 'host' | 'join';

const LOBBY_SLOT_STYLES = [
  { border: 'border-red-500', text: 'text-red-400', bg: 'bg-red-600' },
  { border: 'border-blue-500', text: 'text-blue-400', bg: 'bg-blue-600' },
  { border: 'border-emerald-500', text: 'text-emerald-400', bg: 'bg-emerald-600' },
  { border: 'border-amber-500', text: 'text-amber-400', bg: 'bg-amber-600' },
  { border: 'border-pink-500', text: 'text-pink-400', bg: 'bg-pink-600' },
  { border: 'border-violet-500', text: 'text-violet-400', bg: 'bg-violet-600' },
] as const;

export function getLobbySlotStyle(slot: number) {
  return LOBBY_SLOT_STYLES[slot % LOBBY_SLOT_STYLES.length] ?? LOBBY_SLOT_STYLES[0];
}

export interface OnlineLobbyState {
  status: OnlineConnectionStatus;
  error: string | null;
  role: OnlineRole | null;
  roomCode: string;
  pingMs: number | null;
  guestReady: boolean;
  transportMode?: 'webrtc' | 'relay' | null;
  chaosMode: boolean;
  maxPlayers: number;
  localSlot: number;
  players: LobbyPlayerInfo[];
  localReady: boolean;
  localFighter?: FighterId;
}

interface TitleScreenProps {
  config: MatchConfig;
  hotkeys: HotkeySettings;
  muted: boolean;
  touchMode: TouchControlMode;
  touchLayout: TouchLayoutConfig;
  showTouchControls: boolean;
  gamepadCount: number;
  menuView: MenuView;
  onlineTab: OnlineTab;
  joinCode: string;
  onlineState: OnlineLobbyState;
  quickFighter: FighterId;
  quickMatchStatus: QuickMatchStatus;
  quickMatchError: string | null;
  onChangeMenuView: (view: MenuView) => void;
  onChangeOnlineTab: (tab: OnlineTab) => void;
  onChangeJoinCode: (code: string) => void;
  onChangeConfig: (next: MatchConfig) => void;
  onChangeHotkeys: (next: HotkeySettings) => void;
  onToggleMute: () => void;
  onChangeTouchMode: (mode: TouchControlMode) => void;
  onChangeTouchLayout: (layout: TouchLayoutConfig) => void;
  onResetTouchLayout: () => void;
  onChangeQuickFighter: (fighter: FighterId) => void;
  onStartMatch: (overrideConfig?: MatchConfig) => void;
  onQuickPlayOnline: () => void;
  onStartQuickMatch: (overrideFighter?: FighterId) => void;
  onCancelQuickMatch: () => void;
  onHostOnline: (options?: { chaos?: boolean }) => void;
  onJoinOnline: (code: string) => void;
  onLeaveOnline: () => void;
  onGuestChoice: (fighter: FighterId, ready: boolean) => void;
  onStartOnlineMatch: () => void;
}

function getStatusText(
  online: OnlineLobbyState,
  onlineTab: OnlineTab,
  quickMatchStatus: QuickMatchStatus,
  quickMatchError: string | null
): string {
  if (onlineTab === 'quick' && online.status !== 'connected') {
    if (quickMatchStatus === 'searching') {
      return 'Searching for opponent...';
    }
    if (quickMatchStatus === 'matched') {
      return online.roomCode
        ? `Match found! Connecting to room ${online.roomCode}...`
        : 'Match found! Connecting...';
    }
    if (quickMatchStatus === 'error') {
      return quickMatchError || online.error || 'Matchmaking error.';
    }
    return 'Pick a fighter and search for an opponent.';
  }

  switch (online.status) {
    case 'creating':
      return online.chaosMode ? 'Opening Chaos Room...' : 'Opening room...';
    case 'waiting':
      return online.chaosMode
        ? `Waiting for players (${online.players.length}/${online.maxPlayers})...`
        : 'Waiting for opponent to join...';
    case 'connecting':
      return `Joining room ${online.roomCode}...`;
    case 'connected': {
      const modeLabel =
        online.transportMode === 'relay'
          ? 'Relay'
          : online.transportMode === 'webrtc'
            ? 'Direct P2P'
            : null;
      const countLabel =
        online.maxPlayers > 2
          ? `${online.players.length}/${online.maxPlayers} Players`
          : 'Connected';
      const parts = [countLabel];
      if (modeLabel) parts.push(modeLabel);
      if (online.pingMs !== null) parts.push(`${online.pingMs} ms`);
      return parts.join(' · ');
    }
    case 'disconnected':
      return online.error || 'Opponent disconnected.';
    case 'error':
      return online.error || 'Connection error.';
    default:
      return 'Ready to connect.';
  }
}

export function TitleScreen({
  config,
  hotkeys,
  muted,
  touchMode,
  touchLayout,
  showTouchControls,
  gamepadCount,
  menuView,
  onlineTab,
  joinCode,
  onlineState,
  quickFighter,
  quickMatchStatus,
  quickMatchError,
  onChangeMenuView,
  onChangeOnlineTab,
  onChangeJoinCode,
  onChangeConfig,
  onChangeHotkeys,
  onToggleMute,
  onChangeTouchMode,
  onChangeTouchLayout,
  onResetTouchLayout,
  onChangeQuickFighter,
  onStartMatch,
  onQuickPlayOnline,
  onStartQuickMatch,
  onCancelQuickMatch,
  onHostOnline,
  onJoinOnline,
  onLeaveOnline,
  onGuestChoice,
  onStartOnlineMatch,
}: TitleScreenProps) {
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);
  const [hotkeyScopeTab, setHotkeyScopeTab] = useState<'single' | 'local'>(() =>
    config.mode === 'local' ? 'local' : 'single'
  );
  const [listeningTarget, setListeningTarget] = useState<RebindTarget | null>(null);

  useEffect(() => {
    if (menuView !== 'settings') {
      setListeningTarget(null);
    }
  }, [menuView]);

  // Capture the next pressed key while listening for a hotkey rebind
  useEffect(() => {
    if (!listeningTarget) return;
    const onCaptureKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') {
        setListeningTarget(null);
        return;
      }
      if (/^F\d+$/.test(e.code)) return;
      if (
        listeningTarget.scope === 'singleSecondary' &&
        (e.code === 'Backspace' || e.code === 'Delete')
      ) {
        onChangeHotkeys(rebindHotkey(hotkeys, listeningTarget, null));
        setListeningTarget(null);
        return;
      }
      onChangeHotkeys(rebindHotkey(hotkeys, listeningTarget, e.code));
      setListeningTarget(null);
    };
    window.addEventListener('keydown', onCaptureKey, { capture: true });
    return () => window.removeEventListener('keydown', onCaptureKey, { capture: true });
  }, [listeningTarget, hotkeys, onChangeHotkeys]);

  // Bind Enter and Space ONLY on the main menu to open CPU Match Setup
  useEffect(() => {
    if (menuView !== 'main') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT') {
        if (e.code === 'Enter') return;
      }
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        onStartMatch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuView, onStartMatch]);

  const update = (patch: Partial<MatchConfig>) => {
    onChangeConfig({ ...config, ...patch });
  };

  const openModeSetup = (mode: 'cpu' | 'local') => {
    const count = mode === 'local' ? 2 : Math.max(2, config.fighters?.length ?? 2);
    onChangeConfig({
      ...config,
      mode,
      onlineRole: undefined,
      fighters: mode === 'local' ? undefined : config.fighters,
      cpuSlots: mode === 'local' ? undefined : config.cpuSlots,
      chaosMode: mode === 'local' ? Boolean(config.chaosMode) : count > 2 ? true : Boolean(config.chaosMode),
    });
    onChangeMenuView('setup');
  };

  const setCpuBrawlCount = (count: number) => {
    if (count <= 2) {
      update({
        fighters: undefined,
        cpuSlots: undefined,
      });
      return;
    }
    const pool = FIGHTER_LIST.map((f) => f.id);
    const roster: FighterId[] = [config.p1Fighter, config.p2Fighter];
    for (let i = 2; i < count; i++) {
      roster.push(pool[(i + 1) % pool.length]);
    }
    const cpus = roster.map((_, idx) => idx > 0);
    update({
      fighters: roster,
      cpuSlots: cpus,
      chaosMode: true,
    });
  };

  const openOnlineMenu = (chaos = false) => {
    onChangeMenuView('online');
    onChangeOnlineTab('host');
    if (
      onlineState.status === 'idle' ||
      onlineState.status === 'error' ||
      onlineState.status === 'disconnected' ||
      onlineState.chaosMode !== chaos
    ) {
      onHostOnline({ chaos });
    }
  };

  const copyText = async (value: string, kind: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedType(kind);
      window.setTimeout(() => setCopiedType((cur) => (cur === kind ? null : cur)), 1600);
    } catch {
      // Clipboard blocked in restricted browser contexts
    }
  };

  const setStage = (stage: StageId) => update({ stage });
  const setStocks = (stocks: number) => update({ stocks });
  const setDifficulty = (difficulty: CpuDifficulty) => update({ difficulty });
  const setP1 = (p1Fighter: FighterId) => {
    if (config.fighters && config.fighters.length >= 2) {
      const nextFighters = [...config.fighters];
      nextFighters[0] = p1Fighter;
      update({ p1Fighter, fighters: nextFighters });
      return;
    }
    update({ p1Fighter });
  };
  const setP2 = (p2Fighter: FighterId) => {
    if (config.fighters && config.fighters.length >= 2) {
      const nextFighters = [...config.fighters];
      nextFighters[1] = p2Fighter;
      update({ p2Fighter, fighters: nextFighters });
      return;
    }
    update({ p2Fighter });
  };

  const isConnected = onlineState.status === 'connected';
  const activeSummaryMode: GameMode = menuView === 'online' ? 'online' : config.mode;

  const isListening = (target: RebindTarget) =>
    listeningTarget !== null &&
    listeningTarget.scope === target.scope &&
    listeningTarget.action === target.action;

  return (
    <div
      className={`fixed inset-0 z-10 overflow-y-auto overflow-x-hidden ${
        menuView === 'hud_editor' ? 'pointer-events-none' : 'pointer-events-auto'
      }`}
    >
      <div className="min-h-full flex flex-col justify-between gap-4 p-4 sm:p-8">
      {menuView === 'main' && (
        <div className="flex flex-col items-center text-center gap-3 sm:gap-4 pt-1 sm:pt-4">
          <svg
            viewBox="0 0 460 112"
            className="w-[250px] sm:w-[400px] h-auto drop-shadow-[0_6px_18px_rgba(0,0,0,0.65)]"
            role="img"
            aria-label="Skyline Brawl"
          >
            <path
              d="M18 56 L42 18 L56 18 L38 56 L58 94 L44 94 Z"
              fill="#EF4444"
              stroke="#0B1120"
              strokeWidth="4"
              strokeLinejoin="round"
            />
            <path
              d="M46 56 L70 18 L84 18 L66 56 L86 94 L72 94 Z"
              fill="#F59E0B"
              stroke="#0B1120"
              strokeWidth="4"
              strokeLinejoin="round"
            />
            <text
              x="100"
              y="60"
              fill="#F8FAFC"
              stroke="#0B1120"
              strokeWidth="8"
              paintOrder="stroke fill"
              fontFamily="'Barlow Condensed', sans-serif"
              fontWeight="800"
              fontStyle="italic"
              fontSize="56"
              letterSpacing="2"
            >
              SKYLINE
            </text>
            <text
              x="102"
              y="102"
              fill="#FBBF24"
              stroke="#0B1120"
              strokeWidth="7"
              paintOrder="stroke fill"
              fontFamily="'Barlow Condensed', sans-serif"
              fontWeight="800"
              fontStyle="italic"
              fontSize="44"
              letterSpacing="4"
            >
              BRAWL
            </text>
          </svg>

          <nav
            aria-label="Main menu"
            className="pointer-events-auto flex flex-col w-full max-w-[270px] gap-2"
          >
            <button
              type="button"
              data-start="true"
              onClick={(e) => {
                e.currentTarget.blur();
                openModeSetup('cpu');
              }}
              className="w-full py-2.5 px-6 rounded-lg bg-amber-500 hover:bg-amber-400 active:translate-y-0.5 text-slate-950 font-display text-2xl font-extrabold uppercase tracking-wide shadow-[0_5px_0_#92400E] transition-colors cursor-pointer whitespace-nowrap"
            >
              Play vs CPU
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onQuickPlayOnline();
              }}
              className="w-full py-2.5 px-6 rounded-lg bg-emerald-500 hover:bg-emerald-400 active:translate-y-0.5 text-slate-950 font-display text-xl font-extrabold uppercase tracking-wide shadow-[0_4px_0_#065F46] transition-colors cursor-pointer whitespace-nowrap"
            >
              Quick Play Online
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                openModeSetup('local');
              }}
              className="w-full py-2 px-6 rounded-lg bg-slate-900/92 hover:bg-slate-800 text-slate-100 font-display text-xl font-bold uppercase tracking-wide border border-slate-700 transition-colors cursor-pointer whitespace-nowrap"
            >
              2P Local
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                openOnlineMenu(false);
              }}
              className="w-full py-2 px-6 rounded-lg bg-blue-600/95 hover:bg-blue-500 text-white font-display text-xl font-bold uppercase tracking-wide border border-blue-400/60 transition-colors cursor-pointer whitespace-nowrap"
            >
              Online Rooms
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                openOnlineMenu(true);
              }}
              className="w-full py-2 px-6 rounded-lg bg-gradient-to-r from-orange-600 to-red-600 hover:from-orange-500 hover:to-red-500 text-white font-display text-xl font-extrabold uppercase tracking-wide border border-orange-400/75 shadow-[0_3px_0_#7C2D12] transition-colors cursor-pointer whitespace-nowrap"
            >
              Chaos Rooms (2–6P)
            </button>

            <button
              type="button"
              onClick={() => {
                setHotkeyScopeTab(config.mode === 'local' ? 'local' : 'single');
                onChangeMenuView('settings');
              }}
              className="w-full py-2 px-6 rounded-lg bg-slate-950/90 hover:bg-slate-900 text-slate-300 hover:text-white font-semibold text-sm border border-slate-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              Settings
            </button>
          </nav>
        </div>
      )}

      {menuView === 'setup' && (
        <section
          aria-label="Match setup"
          className="pointer-events-auto mx-auto my-auto w-full max-w-[470px] [@media(min-height:540px)]:max-h-[calc(100dvh-72px)] [@media(min-height:540px)]:overflow-y-auto rounded-xl bg-slate-950/94 border border-slate-700/85 p-4 sm:p-5 shadow-2xl flex flex-col gap-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-xl sm:text-2xl font-extrabold uppercase tracking-wide text-white whitespace-nowrap">
              {config.mode === 'local' ? '2P Local Setup' : 'Play vs CPU'}
            </h2>

            <button
              type="button"
              onClick={() => onChangeMenuView('main')}
              className="px-3 py-1 rounded-md text-xs font-semibold text-slate-300 hover:text-white bg-slate-900 hover:bg-slate-800 border border-slate-800 transition-colors cursor-pointer"
            >
              Back
            </button>
          </div>

          {/* Mode + Stocks */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-900 border border-slate-800">
              <button
                type="button"
                onClick={() => update({ mode: 'cpu', onlineRole: undefined })}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  config.mode === 'cpu'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                1P vs CPU
              </button>
              <button
                type="button"
                onClick={() => update({ mode: 'local', onlineRole: undefined })}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  config.mode === 'local'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                2P Local
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium text-slate-400">Stocks</span>
              {[2, 3, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-label={`${n} stocks`}
                  onClick={() => setStocks(n)}
                  className={`w-8 h-8 rounded-md text-xs font-bold tabular-nums transition-colors cursor-pointer ${
                    config.stocks === n
                      ? 'bg-slate-100 text-slate-950'
                      : 'bg-slate-900 text-slate-300 hover:bg-slate-800 border border-slate-800'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          {/* Fighter Selectors */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-xs font-semibold text-red-400 mb-1.5">Player 1</div>
              <div className="flex flex-col gap-1.5">
                {FIGHTER_LIST.map((f) => {
                  const selected = config.p1Fighter === f.id;
                  return (
                    <button
                      key={`p1-${f.id}`}
                      type="button"
                      aria-label={`Player 1 select ${f.name}`}
                      onClick={() => setP1(f.id)}
                      className={`flex items-center gap-2.5 p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        selected
                          ? 'bg-slate-800 border-red-500 text-white'
                          : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <FighterEmblem id={f.id} className="w-7 h-7 shrink-0" />
                      <span className="text-sm font-bold">{f.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-blue-400 mb-1.5">
                {config.mode === 'cpu' ? 'CPU Rival' : 'Player 2'}
              </div>
              <div className="flex flex-col gap-1.5">
                {FIGHTER_LIST.map((f) => {
                  const selected = config.p2Fighter === f.id;
                  return (
                    <button
                      key={`p2-${f.id}`}
                      type="button"
                      aria-label={`${config.mode === 'cpu' ? 'CPU' : 'Player 2'} select ${f.name}`}
                      onClick={() => setP2(f.id)}
                      className={`flex items-center gap-2.5 p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        selected
                          ? 'bg-slate-800 border-blue-500 text-white'
                          : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <FighterEmblem id={f.id} className="w-7 h-7 shrink-0" />
                      <span className="text-sm font-bold">{f.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Selected Fighter Specialized Moves Showcase */}
          {(() => {
            const spec = FIGHTERS[config.p1Fighter];
            return (
              <div className="p-3 rounded-lg bg-slate-900/90 border border-slate-800 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FighterEmblem id={spec.id} className="w-6 h-6 shrink-0" />
                    <div>
                      <span className="text-xs font-extrabold text-white tracking-wide uppercase">
                        {spec.name}
                      </span>
                      <span className="text-[11px] text-slate-400 ml-2">
                        {spec.archetype}
                      </span>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono-tabular text-slate-400">
                    Weight: {spec.weight.toFixed(2)}x
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-800/80 text-[11px]">
                  <div className="bg-slate-950/70 rounded px-2 py-1.5 border border-slate-800 flex flex-col">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-amber-400 font-bold uppercase text-[10px]">Neutral</span>
                      <span className="text-slate-100 font-semibold truncate">{spec.attacks.neutralSpecial.name}</span>
                    </div>
                    {spec.attacks.neutralSpecial.shortDesc && (
                      <span className="text-[10px] text-slate-400 truncate">{spec.attacks.neutralSpecial.shortDesc}</span>
                    )}
                  </div>
                  <div className="bg-slate-950/70 rounded px-2 py-1.5 border border-slate-800 flex flex-col">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-amber-400 font-bold uppercase text-[10px]">Side</span>
                      <span className="text-slate-100 font-semibold truncate">{spec.attacks.sideSpecial.name}</span>
                    </div>
                    {spec.attacks.sideSpecial.shortDesc && (
                      <span className="text-[10px] text-slate-400 truncate">{spec.attacks.sideSpecial.shortDesc}</span>
                    )}
                  </div>
                  <div className="bg-slate-950/70 rounded px-2 py-1.5 border border-slate-800 flex flex-col">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-amber-400 font-bold uppercase text-[10px]">Up</span>
                      <span className="text-slate-100 font-semibold truncate">{spec.attacks.upSpecial.name}</span>
                    </div>
                    {spec.attacks.upSpecial.shortDesc && (
                      <span className="text-[10px] text-slate-400 truncate">{spec.attacks.upSpecial.shortDesc}</span>
                    )}
                  </div>
                  <div className="bg-slate-950/70 rounded px-2 py-1.5 border border-slate-800 flex flex-col">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-amber-400 font-bold uppercase text-[10px]">Down</span>
                      <span className="text-slate-100 font-semibold truncate">{spec.attacks.downSpecial.name}</span>
                    </div>
                    {spec.attacks.downSpecial.shortDesc && (
                      <span className="text-[10px] text-slate-400 truncate">{spec.attacks.downSpecial.shortDesc}</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Stage, Hazards & Difficulty */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-800">
            <div className="flex items-center gap-1.5">
              {STAGE_LIST.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStage(st.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    config.stage === st.id
                      ? 'bg-slate-100 text-slate-950'
                      : 'bg-slate-900 text-slate-300 hover:bg-slate-800 border border-slate-800'
                  }`}
                >
                  {st.name}
                </button>
              ))}
            </div>

            {config.mode === 'cpu' && (
              <div className="flex items-center gap-1">
                {([
                  ['chill', 'Chill'],
                  ['standard', 'Standard'],
                  ['fierce', 'Fierce'],
                ] as [CpuDifficulty, string][]).map(([diff, label]) => (
                  <button
                    key={diff}
                    type="button"
                    onClick={() => setDifficulty(diff)}
                    className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                      config.difficulty === diff
                        ? 'bg-blue-500 text-white'
                        : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Chaos Hazards & Multi-Fighter Brawl Options */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-900/90 border border-slate-800">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-300">Hazards</span>
              <div className="flex items-center gap-1 p-0.5 rounded bg-slate-950 border border-slate-800">
                <button
                  type="button"
                  onClick={() => update({ chaosMode: false })}
                  className={`px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                    !config.chaosMode
                      ? 'bg-slate-200 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Standard
                </button>
                <button
                  type="button"
                  onClick={() => update({ chaosMode: true })}
                  className={`px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                    config.chaosMode
                      ? 'bg-orange-500 text-slate-950'
                      : 'text-slate-400 hover:text-orange-300'
                  }`}
                >
                  Chaos
                </button>
              </div>
            </div>

            {config.mode === 'cpu' && (
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-300">Fighters</span>
                {[2, 4, 6].map((cnt) => {
                  const activeCnt = config.fighters?.length ?? 2;
                  return (
                    <button
                      key={`cpu-cnt-${cnt}`}
                      type="button"
                      onClick={() => setCpuBrawlCount(cnt)}
                      className={`px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                        activeCnt === cnt
                          ? 'bg-orange-500 text-slate-950'
                          : 'bg-slate-950 text-slate-300 hover:text-white border border-slate-800'
                      }`}
                    >
                      {cnt}P
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            data-start="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onStartMatch();
            }}
            className="w-full py-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display text-2xl font-extrabold uppercase tracking-wide shadow-[0_4px_0_#92400E] transition-colors cursor-pointer"
          >
            Start Match
          </button>
        </section>
      )}

      {menuView === 'settings' && (
        <section
          aria-label="Settings"
          className="pointer-events-auto mx-auto my-auto w-full max-w-[470px] [@media(min-height:540px)]:max-h-[calc(100dvh-72px)] [@media(min-height:540px)]:overflow-y-auto rounded-xl bg-slate-950/94 border border-slate-700/85 p-4 sm:p-5 shadow-2xl flex flex-col gap-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-xl sm:text-2xl font-extrabold uppercase tracking-wide text-white whitespace-nowrap">
              Settings
            </h2>

            <button
              type="button"
              onClick={() => {
                setListeningTarget(null);
                onChangeMenuView('main');
              }}
              className="px-3 py-1 rounded-md text-xs font-semibold text-slate-300 hover:text-white bg-slate-900 hover:bg-slate-800 border border-slate-800 transition-colors cursor-pointer"
            >
              Back
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-900/90 border border-slate-800">
            <span className="text-xs font-semibold text-slate-200">Sound Effects</span>
            <button
              type="button"
              aria-pressed={!muted}
              onClick={onToggleMute}
              className={`px-3 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                !muted
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-800 text-slate-300 border border-slate-700'
              }`}
            >
              {muted ? 'Muted' : 'On'}
            </button>
          </div>

          <div className="flex flex-col gap-2.5" aria-label="Hotkey bindings">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-900 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setListeningTarget(null);
                      setHotkeyScopeTab('single');
                    }}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      hotkeyScopeTab === 'single'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    1P / Online
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setListeningTarget(null);
                      setHotkeyScopeTab('local');
                    }}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      hotkeyScopeTab === 'local'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    2P Local
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setListeningTarget(null);
                    onChangeHotkeys(createDefaultHotkeys());
                  }}
                  className="px-2.5 py-1.5 rounded-md text-xs font-semibold text-slate-300 hover:text-white bg-slate-900 hover:bg-slate-800 border border-slate-800 transition-colors cursor-pointer"
                >
                  Reset Defaults
                </button>
              </div>

              <p
                data-testid="hotkey-status-hint"
                className={`text-xs ${
                  listeningTarget ? 'text-amber-300 font-semibold' : 'text-slate-400'
                }`}
              >
                {listeningTarget
                  ? listeningTarget.scope === 'singleSecondary'
                    ? 'Press any key to bind (Esc cancels, Backspace clears)...'
                    : 'Press any key to bind (Esc cancels)...'
                  : 'Click a key button to rebind. Duplicate keys swap automatically.'}
              </p>

              {hotkeyScopeTab === 'single' ? (
                <>
                  <div className="grid grid-cols-[1fr_92px_92px] gap-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <span>Action</span>
                    <span className="text-center">Primary</span>
                    <span className="text-center">Alt</span>
                  </div>

                  <div className="flex flex-col gap-1">
                    {HOTKEY_ACTION_LABELS.map(({ action, label }) => {
                      const primTarget: RebindTarget = { scope: 'singlePrimary', action };
                      const altTarget: RebindTarget = { scope: 'singleSecondary', action };
                      const primActive = isListening(primTarget);
                      const altActive = isListening(altTarget);
                      return (
                        <div
                          key={`hk-single-${action}`}
                          className="grid grid-cols-[1fr_92px_92px] items-center gap-1.5 px-2 py-1 rounded-md bg-slate-900/75 border border-slate-800/80"
                        >
                          <span className="text-xs font-semibold text-slate-200">{label}</span>
                          <button
                            type="button"
                            aria-label={`${label} primary hotkey`}
                            onClick={() => setListeningTarget(primActive ? null : primTarget)}
                            className={`py-1 px-2 rounded text-xs font-mono-tabular font-bold border transition-colors cursor-pointer ${
                              primActive
                                ? 'bg-amber-500 text-slate-950 border-amber-300'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-700'
                            }`}
                          >
                            {primActive
                              ? 'Press key...'
                              : formatKeyCode(hotkeys.singlePrimary[action])}
                          </button>
                          <button
                            type="button"
                            aria-label={`${label} alternate hotkey`}
                            onClick={() => setListeningTarget(altActive ? null : altTarget)}
                            className={`py-1 px-2 rounded text-xs font-mono-tabular font-bold border transition-colors cursor-pointer ${
                              altActive
                                ? 'bg-amber-500 text-slate-950 border-amber-300'
                                : 'bg-slate-950 hover:bg-slate-800 text-slate-300 border-slate-800'
                            }`}
                          >
                            {altActive
                              ? 'Press key...'
                              : formatKeyCode(hotkeys.singleSecondary[action])}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-800">
                    <span className="text-xs font-medium text-slate-300">
                      Tap Up to Jump
                    </span>
                    <button
                      type="button"
                      aria-pressed={hotkeys.singleTapJump}
                      onClick={() =>
                        onChangeHotkeys({
                          ...hotkeys,
                          singleTapJump: !hotkeys.singleTapJump,
                        })
                      }
                      className={`px-3 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                        hotkeys.singleTapJump
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-800 text-slate-300 border border-slate-700'
                      }`}
                    >
                      {hotkeys.singleTapJump ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-[1fr_92px_92px] gap-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <span>Action</span>
                    <span className="text-center text-red-400">Player 1</span>
                    <span className="text-center text-blue-400">Player 2</span>
                  </div>

                  <div className="flex flex-col gap-1">
                    {HOTKEY_ACTION_LABELS.map(({ action, label }) => {
                      const p1Target: RebindTarget = { scope: 'localP1', action };
                      const p2Target: RebindTarget = { scope: 'localP2', action };
                      const p1Active = isListening(p1Target);
                      const p2Active = isListening(p2Target);
                      return (
                        <div
                          key={`hk-local-${action}`}
                          className="grid grid-cols-[1fr_92px_92px] items-center gap-1.5 px-2 py-1 rounded-md bg-slate-900/75 border border-slate-800/80"
                        >
                          <span className="text-xs font-semibold text-slate-200">{label}</span>
                          <button
                            type="button"
                            aria-label={`P1 ${label} hotkey`}
                            onClick={() => setListeningTarget(p1Active ? null : p1Target)}
                            className={`py-1 px-2 rounded text-xs font-mono-tabular font-bold border transition-colors cursor-pointer ${
                              p1Active
                                ? 'bg-amber-500 text-slate-950 border-amber-300'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-red-500/40'
                            }`}
                          >
                            {p1Active ? 'Press key...' : formatKeyCode(hotkeys.localP1[action])}
                          </button>
                          <button
                            type="button"
                            aria-label={`P2 ${label} hotkey`}
                            onClick={() => setListeningTarget(p2Active ? null : p2Target)}
                            className={`py-1 px-2 rounded text-xs font-mono-tabular font-bold border transition-colors cursor-pointer ${
                              p2Active
                                ? 'bg-amber-500 text-slate-950 border-amber-300'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-blue-500/40'
                            }`}
                          >
                            {p2Active ? 'Press key...' : formatKeyCode(hotkeys.localP2[action])}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-800">
                    <button
                      type="button"
                      aria-pressed={hotkeys.localP1TapJump}
                      onClick={() =>
                        onChangeHotkeys({
                          ...hotkeys,
                          localP1TapJump: !hotkeys.localP1TapJump,
                        })
                      }
                      className={`flex-1 py-1 px-2 rounded-md text-xs font-semibold border transition-colors cursor-pointer ${
                        hotkeys.localP1TapJump
                          ? 'bg-slate-800 border-red-500/50 text-white'
                          : 'bg-slate-900 border-slate-800 text-slate-400'
                      }`}
                    >
                      P1 Tap Up Jump: {hotkeys.localP1TapJump ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      aria-pressed={hotkeys.localP2TapJump}
                      onClick={() =>
                        onChangeHotkeys({
                          ...hotkeys,
                          localP2TapJump: !hotkeys.localP2TapJump,
                        })
                      }
                      className={`flex-1 py-1 px-2 rounded-md text-xs font-semibold border transition-colors cursor-pointer ${
                        hotkeys.localP2TapJump
                          ? 'bg-slate-800 border-blue-500/50 text-white'
                          : 'bg-slate-900 border-slate-800 text-slate-400'
                      }`}
                    >
                      P2 Tap Up Jump: {hotkeys.localP2TapJump ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <span className="text-xs font-medium text-slate-300">
                  On-Screen Touch Pad
                </span>
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-900 border border-slate-800">
                  {([
                    ['auto', 'Auto'],
                    ['on', 'Always On'],
                    ['off', 'Off'],
                  ] as [TouchControlMode, string][]).map(([modeVal, label]) => (
                    <button
                      key={`touch-mode-${modeVal}`}
                      type="button"
                      aria-pressed={touchMode === modeVal}
                      onClick={() => onChangeTouchMode(modeVal)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        touchMode === modeVal
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Touch HUD Customization Controls */}
              <div className="flex flex-col gap-2 p-3 rounded-lg bg-slate-900/90 border border-slate-800">
                <div className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                  Touch HUD Layout & Style
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-300">Layout Preset</span>
                  <div className="flex items-center gap-1 p-0.5 rounded bg-slate-950 border border-slate-800">
                    {(
                      [
                        ['standard', 'Standard'],
                        ['lefty', 'Lefty Swap'],
                        ['compact', 'Compact'],
                      ] as [TouchLayoutConfig['layoutPreset'], string][]
                    ).map(([preset, label]) => (
                      <button
                        key={`preset-${preset}`}
                        type="button"
                        onClick={() =>
                          onChangeTouchLayout({
                            ...touchLayout,
                            layoutPreset: preset,
                            stickSide: preset === 'lefty' ? 'right' : 'left',
                          })
                        }
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                          touchLayout.layoutPreset === preset
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-300">Size / Scale ({Math.round(touchLayout.scale * 100)}%)</span>
                  <input
                    type="range"
                    min="0.75"
                    max="1.35"
                    step="0.05"
                    value={touchLayout.scale}
                    onChange={(e) =>
                      onChangeTouchLayout({ ...touchLayout, scale: parseFloat(e.target.value) })
                    }
                    className="w-32 accent-amber-500 cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-300">Opacity ({Math.round(touchLayout.opacity * 100)}%)</span>
                  <input
                    type="range"
                    min="0.4"
                    max="1.0"
                    step="0.05"
                    value={touchLayout.opacity}
                    onChange={(e) =>
                      onChangeTouchLayout({ ...touchLayout, opacity: parseFloat(e.target.value) })
                    }
                    className="w-32 accent-amber-500 cursor-pointer"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => onChangeMenuView('hud_editor')}
                  className="w-full mt-1 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-display text-sm font-bold uppercase tracking-wider transition-colors cursor-pointer shadow"
                >
                  Open Touch HUD Editor Page
                </button>
              </div>

              <div className="rounded-lg bg-slate-900/75 border border-slate-800 px-2.5 py-2 flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span className="text-slate-300 uppercase tracking-wider">Gamepad Support</span>
                  <span className={gamepadCount > 0 ? 'text-emerald-400' : 'text-slate-400'}>
                    {gamepadCount > 0 ? `${gamepadCount} Connected` : 'Plug & Play'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">
                  Stick / D-Pad Move · A Attack · B Special · X/Y/LB Jump · RB/Triggers Shield · Start Pause
                </p>
              </div>
            </div>
        </section>
      )}

      {menuView === 'online' && (
        <section
          aria-label="Online Lobby"
          className="pointer-events-auto mx-auto my-auto w-full max-w-[490px] [@media(min-height:540px)]:max-h-[calc(100dvh-72px)] [@media(min-height:540px)]:overflow-y-auto rounded-xl bg-slate-950/95 border border-slate-700/85 p-4 sm:p-5 shadow-2xl flex flex-col gap-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-2xl font-extrabold uppercase tracking-wide text-white leading-none">
                  {onlineTab !== 'quick' && onlineState.chaosMode
                    ? `Chaos Room · 2–${onlineState.maxPlayers}P`
                    : 'Online Arena'}
                </h2>
                {onlineTab !== 'quick' && onlineState.chaosMode && (
                  <span className="px-2 py-0.5 rounded bg-orange-950 border border-orange-500/75 text-[10px] font-extrabold uppercase tracking-wider text-orange-300">
                    Chaos Hazards
                  </span>
                )}
              </div>
              <p
                data-testid="online-status-text"
                className={`text-xs font-medium mt-1 ${
                  onlineState.status === 'connected'
                    ? 'text-emerald-400'
                    : (onlineTab === 'quick' && quickMatchStatus === 'error') ||
                        onlineState.status === 'error' ||
                        onlineState.status === 'disconnected'
                      ? 'text-rose-400'
                      : onlineTab === 'quick' &&
                          (quickMatchStatus === 'searching' || quickMatchStatus === 'matched')
                        ? 'text-amber-300'
                        : 'text-slate-400'
                }`}
              >
                {getStatusText(onlineState, onlineTab, quickMatchStatus, quickMatchError)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onLeaveOnline();
                onChangeMenuView('main');
              }}
              className="px-3 py-1 rounded-md text-xs font-semibold text-slate-300 hover:text-white bg-slate-900 hover:bg-slate-800 border border-slate-800 transition-colors cursor-pointer"
            >
              Back
            </button>
          </div>

          {/* Quick Match / Create / Join Tabs */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-900 border border-slate-800">
            <button
              type="button"
              onClick={() => {
                if (onlineTab !== 'quick') {
                  onLeaveOnline();
                }
                onChangeOnlineTab('quick');
              }}
              className={`py-1.5 rounded-md text-xs font-bold uppercase tracking-wide transition-colors cursor-pointer ${
                onlineTab === 'quick'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Quick Match
            </button>
            <button
              type="button"
              onClick={() => {
                onCancelQuickMatch();
                onChangeOnlineTab('host');
                if (onlineState.role !== 'host' || onlineState.status === 'idle' || onlineState.status === 'error' || onlineState.status === 'disconnected') {
                  onHostOnline({ chaos: onlineState.chaosMode });
                }
              }}
              className={`py-1.5 rounded-md text-xs font-bold uppercase tracking-wide transition-colors cursor-pointer ${
                onlineTab === 'host'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Create Room
            </button>
            <button
              type="button"
              onClick={() => {
                onCancelQuickMatch();
                onChangeOnlineTab('join');
                if (onlineState.role === 'host') {
                  onLeaveOnline();
                }
              }}
              className={`py-1.5 rounded-md text-xs font-bold uppercase tracking-wide transition-colors cursor-pointer ${
                onlineTab === 'join'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Join Room
            </button>
          </div>

          {onlineTab === 'quick' ? (
            <>
              {/* Queue Status Card */}
              <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    className={`w-3 h-3 rounded-full shrink-0 ${
                      quickMatchStatus === 'matched' || isConnected
                        ? 'bg-emerald-400'
                        : quickMatchStatus === 'searching'
                          ? 'bg-amber-400 animate-pulse'
                          : quickMatchStatus === 'error'
                            ? 'bg-rose-500'
                            : 'bg-slate-600'
                    }`}
                  />
                  <div>
                    <div className="text-sm font-bold text-white">
                      {quickMatchStatus === 'matched'
                        ? 'Opponent Found!'
                        : quickMatchStatus === 'searching'
                          ? 'Finding Opponent...'
                          : quickMatchStatus === 'error'
                            ? 'Matchmaking Interrupted'
                            : '1v1 Quick Matchmaking'}
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {quickMatchStatus === 'matched'
                        ? `Room ${onlineState.roomCode} · Launching match automatically`
                        : `${STAGES[config.stage].name} · ${config.stocks} Stocks`}
                    </div>
                  </div>
                </div>

                {quickMatchStatus === 'matched' && (
                  <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-slate-950 border border-slate-800">
                    <FighterEmblem
                      id={onlineState.role === 'host' ? config.p2Fighter : config.p1Fighter}
                      className="w-6 h-6 shrink-0"
                    />
                    <span className="text-xs font-bold text-slate-200">
                      {FIGHTERS[onlineState.role === 'host' ? config.p2Fighter : config.p1Fighter].name}
                    </span>
                  </div>
                )}
              </div>

              {/* Fighter Select for Quick Play */}
              <div>
                <div className="text-xs font-semibold text-slate-300 mb-2">Your Fighter</div>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 sm:gap-2">
                  {FIGHTER_LIST.map((f) => {
                    const selected = quickFighter === f.id;
                    return (
                      <button
                        key={`qm-${f.id}`}
                        type="button"
                        disabled={quickMatchStatus === 'searching' || quickMatchStatus === 'matched'}
                        aria-label={`Quick match select ${f.name}`}
                        onClick={() => onChangeQuickFighter(f.id)}
                        className={`flex flex-col items-center gap-1.5 p-2.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                          selected
                            ? 'bg-slate-800 border-emerald-400 text-white'
                            : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        <FighterEmblem id={f.id} className="w-9 h-9" />
                        <span className="text-sm font-bold">{f.name}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 grid grid-cols-2 gap-1.5 text-[11px]">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-amber-400 font-bold text-[10px]">N</span>
                    <span className="text-slate-200 truncate">{FIGHTERS[quickFighter].attacks.neutralSpecial.shortDesc ?? FIGHTERS[quickFighter].attacks.neutralSpecial.name}</span>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-amber-400 font-bold text-[10px]">SIDE</span>
                    <span className="text-slate-200 truncate">{FIGHTERS[quickFighter].attacks.sideSpecial.shortDesc ?? FIGHTERS[quickFighter].attacks.sideSpecial.name}</span>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-amber-400 font-bold text-[10px]">UP</span>
                    <span className="text-slate-200 truncate">{FIGHTERS[quickFighter].attacks.upSpecial.shortDesc ?? FIGHTERS[quickFighter].attacks.upSpecial.name}</span>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-amber-400 font-bold text-[10px]">DOWN</span>
                    <span className="text-slate-200 truncate">{FIGHTERS[quickFighter].attacks.downSpecial.shortDesc ?? FIGHTERS[quickFighter].attacks.downSpecial.name}</span>
                  </div>
                </div>
              </div>

              {/* Stage + Stocks for Quick Play */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <div className="flex items-center gap-1.5">
                  {STAGE_LIST.map((st) => (
                    <button
                      key={`qm-st-${st.id}`}
                      type="button"
                      disabled={quickMatchStatus === 'searching' || quickMatchStatus === 'matched'}
                      onClick={() => setStage(st.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                        config.stage === st.id
                          ? 'bg-slate-100 text-slate-950'
                          : 'bg-slate-900 text-slate-300 hover:bg-slate-800 border border-slate-800'
                      }`}
                    >
                      {st.name}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-slate-400">Stocks</span>
                  {[2, 3, 5].map((n) => (
                    <button
                      key={`qm-stk-${n}`}
                      type="button"
                      disabled={quickMatchStatus === 'searching' || quickMatchStatus === 'matched'}
                      onClick={() => setStocks(n)}
                      className={`w-7 h-7 rounded-md text-xs font-bold tabular-nums transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                        config.stocks === n
                          ? 'bg-slate-100 text-slate-950'
                          : 'bg-slate-900 text-slate-300 hover:bg-slate-800 border border-slate-800'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              {quickMatchStatus === 'searching' || quickMatchStatus === 'matched' ? (
                <button
                  type="button"
                  onClick={onCancelQuickMatch}
                  className="w-full py-3 rounded-lg bg-slate-800 hover:bg-rose-950/90 text-slate-200 hover:text-rose-200 border border-slate-700 hover:border-rose-700 font-display text-2xl font-extrabold uppercase tracking-wide transition-colors cursor-pointer"
                >
                  Cancel Search
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onStartQuickMatch()}
                  className="w-full py-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-display text-2xl font-extrabold uppercase tracking-wide shadow-[0_4px_0_#065F46] transition-colors cursor-pointer"
                >
                  Find Match
                </button>
              )}
            </>
          ) : onlineTab === 'host' ? (
            <>
              {/* Room Type Selector: 1v1 vs Chaos Room (2-6P) */}
              <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-900/90 border border-slate-800">
                <div className="flex items-center gap-1 p-0.5 rounded-md bg-slate-950 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      if (onlineState.chaosMode) onHostOnline({ chaos: false });
                    }}
                    className={`px-2.5 py-1 rounded text-xs font-bold transition-colors cursor-pointer ${
                      !onlineState.chaosMode
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    1v1 Room (2P)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!onlineState.chaosMode) onHostOnline({ chaos: true });
                    }}
                    className={`px-2.5 py-1 rounded text-xs font-bold transition-colors cursor-pointer ${
                      onlineState.chaosMode
                        ? 'bg-gradient-to-r from-orange-500 to-red-600 text-white'
                        : 'text-slate-400 hover:text-orange-300'
                    }`}
                  >
                    Chaos Room (2–6P)
                  </button>
                </div>

                <span className="text-[11px] font-semibold text-slate-400">
                  {onlineState.players.length}/{onlineState.maxPlayers} Joined
                </span>
              </div>

              {onlineState.chaosMode && (
                <div className="rounded-lg bg-orange-950/45 border border-orange-500/45 px-3 py-2 text-[11px] text-orange-200 leading-snug">
                  <span className="font-extrabold text-orange-400 uppercase tracking-wide mr-1">
                    Chaos Hazards Active:
                  </span>
                  Twin Solar Pillars, Storm Lightning Strikes, Falling Meteors, and rapid shifting platforms.
                </div>
              )}

              {/* Room Code & Share Link */}
              <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Room Code
                  </div>
                  <div
                    data-testid="host-room-code"
                    className="font-mono-tabular text-2xl font-extrabold tracking-widest text-amber-400 leading-tight"
                  >
                    {onlineState.roomCode || '......'}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!onlineState.roomCode}
                    onClick={() => copyText(onlineState.roomCode, 'code')}
                    className="px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-semibold text-slate-200 border border-slate-700 transition-colors cursor-pointer"
                  >
                    {copiedType === 'code' ? 'Copied!' : 'Copy Code'}
                  </button>
                  <button
                    type="button"
                    disabled={!onlineState.roomCode}
                    onClick={() =>
                      copyText(buildRoomInviteUrl(window.location.href, onlineState.roomCode), 'link')
                    }
                    className="px-2.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors cursor-pointer"
                  >
                    {copiedType === 'link' ? 'Link Copied!' : 'Copy Invite Link'}
                  </button>
                </div>
              </div>

              {(onlineState.status === 'error' || onlineState.status === 'disconnected') && (
                <button
                  type="button"
                  onClick={() => onHostOnline({ chaos: onlineState.chaosMode })}
                  className="w-full py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-amber-300 border border-slate-700 transition-colors cursor-pointer"
                >
                  Open New Room
                </button>
              )}

              {/* Host Controls: Responsive Fighter Grid + Multi-Player Roster */}
              <div className="flex flex-col gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-semibold text-red-400">Your Fighter (P1)</span>
                    <span className="text-[11px] font-bold text-slate-300">
                      {FIGHTERS[config.p1Fighter].name}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 sm:gap-2">
                    {FIGHTER_LIST.map((f) => {
                      const selected = config.p1Fighter === f.id;
                      return (
                        <button
                          key={`host-p1-${f.id}`}
                          type="button"
                          aria-label={`Host select ${f.name}`}
                          aria-pressed={selected}
                          onClick={() => setP1(f.id)}
                          className={`flex flex-col items-center justify-center gap-1 min-h-[58px] p-2 rounded-lg border text-center transition-colors cursor-pointer ${
                            selected
                              ? 'bg-slate-800 border-red-500 ring-1 ring-red-500/60 text-white'
                              : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          <FighterEmblem id={f.id} className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
                          <span className="text-xs font-bold leading-none">{f.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-xs font-semibold text-blue-400 mb-1.5">
                    {onlineState.chaosMode
                      ? `Players (${onlineState.players.length}/${onlineState.maxPlayers})`
                      : 'Opponent (P2)'}
                  </div>
                  {onlineState.chaosMode ? (
                    <div className="flex flex-col gap-2">
                      <div className="grid grid-cols-2 gap-1.5">
                        {onlineState.players.map((pl) => {
                          const style = getLobbySlotStyle(pl.slot);
                          return (
                            <div
                              key={`host-roster-${pl.clientId}`}
                              className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg bg-slate-900/90 border ${style.border}/60`}
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold text-white shrink-0 ${style.bg}`}
                                >
                                  P{pl.slot + 1}
                                </span>
                                <FighterEmblem id={pl.fighter} className="w-5 h-5 shrink-0" />
                                <span className="text-xs font-bold text-white truncate">
                                  {FIGHTERS[pl.fighter].name}
                                </span>
                              </div>
                              <span
                                className={`text-[10px] font-bold uppercase shrink-0 ${
                                  pl.isHost
                                    ? 'text-amber-300'
                                    : pl.ready
                                      ? 'text-emerald-400'
                                      : 'text-slate-400'
                                }`}
                              >
                                {pl.isHost ? 'Host' : pl.ready ? 'Ready' : 'Pick'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      {onlineState.players.length < 2 && (
                        <div className="rounded-lg bg-slate-900/70 border border-dashed border-slate-800 p-2.5 text-center text-[11px] text-slate-400 leading-snug">
                          Share code or invite link so up to {onlineState.maxPlayers - 1} friends can join.
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex items-center justify-between gap-3">
                      {isConnected ? (
                        <>
                          <div className="flex items-center gap-2.5">
                            <FighterEmblem id={config.p2Fighter} className="w-9 h-9 shrink-0" />
                            <div className="text-sm font-bold text-white">
                              {FIGHTERS[config.p2Fighter].name}
                            </div>
                          </div>
                          <span
                            className={`text-[11px] font-bold uppercase tracking-wider ${
                              onlineState.guestReady ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {onlineState.guestReady ? 'Ready' : 'Picking Fighter'}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-slate-400 leading-relaxed">
                          Share the code or invite link with a friend to connect.
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Stage + Stocks */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <div className="flex items-center gap-1.5">
                  {STAGE_LIST.map((st) => (
                    <button
                      key={`host-st-${st.id}`}
                      type="button"
                      onClick={() => setStage(st.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        config.stage === st.id
                          ? 'bg-slate-100 text-slate-950'
                          : 'bg-slate-900 text-slate-300 hover:bg-slate-800 border border-slate-800'
                      }`}
                    >
                      {st.name}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-slate-400">Stocks</span>
                  {[2, 3, 5].map((n) => (
                    <button
                      key={`host-stk-${n}`}
                      type="button"
                      onClick={() => setStocks(n)}
                      className={`w-7 h-7 rounded-md text-xs font-bold tabular-nums transition-colors cursor-pointer ${
                        config.stocks === n
                          ? 'bg-slate-100 text-slate-950'
                          : 'bg-slate-900 text-slate-300 hover:bg-slate-800 border border-slate-800'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={!isConnected}
                onClick={onStartOnlineMatch}
                className="w-full py-3 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-display text-2xl font-extrabold uppercase tracking-wide shadow-[0_4px_0_#92400E] disabled:shadow-none transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                {isConnected
                  ? onlineState.chaosMode
                    ? `Launch Chaos Match (${onlineState.players.length}P)`
                    : 'Start Online Match'
                  : 'Waiting for Players...'}
              </button>
            </>
          ) : (
            <>
              {/* Join Room Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (isValidRoomCode(joinCode)) {
                    onJoinOnline(joinCode);
                  }
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  aria-label="Room code"
                  placeholder="Enter room code"
                  value={joinCode}
                  maxLength={8}
                  onChange={(e) => onChangeJoinCode(normalizeRoomCode(e.target.value))}
                  className="flex-1 px-3.5 py-2.5 rounded-lg bg-slate-900 border border-slate-700 focus:border-blue-500 outline-none font-mono-tabular text-lg font-bold tracking-widest text-white uppercase placeholder:text-slate-500 placeholder:tracking-normal placeholder:font-sans placeholder:text-sm"
                />
                <button
                  type="submit"
                  disabled={!isValidRoomCode(joinCode) || onlineState.status === 'connecting'}
                  className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500 text-white font-display text-lg font-bold uppercase tracking-wide transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  {onlineState.status === 'connecting' ? 'Joining...' : 'Connect'}
                </button>
              </form>

              {isConnected && onlineState.chaosMode && (
                <div className="rounded-lg bg-orange-950/45 border border-orange-500/45 px-3 py-2 text-[11px] text-orange-200 leading-snug">
                  <span className="font-extrabold text-orange-400 uppercase tracking-wide mr-1">
                    Chaos Room:
                  </span>
                  Dangerous Chaos Stage Hazards active · {STAGES[config.stage].name} · {config.stocks} Stocks
                </div>
              )}

              {/* Guest Fighter Select + Room Lobby Roster (Mobile-First Responsive) */}
              {(() => {
                const mySlot = onlineState.localSlot > 0 ? onlineState.localSlot : 1;
                const mySlotStyle = getLobbySlotStyle(mySlot);
                const myPlayer = onlineState.players.find((p) => p.slot === mySlot);
                const myFighter =
                  myPlayer?.fighter ?? onlineState.localFighter ?? config.p2Fighter;
                return (
                  <div className="flex flex-col gap-3">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className={`text-xs font-semibold ${mySlotStyle.text}`}>
                          Your Fighter (P{mySlot + 1})
                        </span>
                        <span className="text-[11px] font-bold text-slate-300">
                          {FIGHTERS[myFighter].name}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 sm:gap-2">
                        {FIGHTER_LIST.map((f) => {
                          const selected = myFighter === f.id;
                          return (
                            <button
                              key={`guest-pick-${f.id}`}
                              type="button"
                              aria-label={`Guest select ${f.name}`}
                              aria-pressed={selected}
                              onClick={() => {
                                onGuestChoice(f.id, onlineState.localReady);
                              }}
                              className={`flex flex-col items-center justify-center gap-1 min-h-[58px] p-2 rounded-lg border text-center transition-colors cursor-pointer ${
                                selected
                                  ? `bg-slate-800 ${mySlotStyle.border} ring-1 ring-white/30 text-white`
                                  : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:border-slate-600'
                              }`}
                            >
                              <FighterEmblem id={f.id} className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
                              <span className="text-xs font-bold leading-none">{f.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <div className="text-xs font-semibold text-slate-300 mb-1.5">
                        {onlineState.chaosMode
                          ? `Room Roster (${onlineState.players.length}/${onlineState.maxPlayers})`
                          : 'Host (P1)'}
                      </div>
                      {!isConnected ? (
                        <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-3 text-center">
                          <span className="text-xs text-slate-400 leading-relaxed">
                            Enter the host&apos;s room code to join their lobby. You can pre-pick your fighter above.
                          </span>
                        </div>
                      ) : onlineState.chaosMode ? (
                        <div className="grid grid-cols-2 gap-1.5">
                          {onlineState.players.map((pl) => {
                            const style = getLobbySlotStyle(pl.slot);
                            const isMe = pl.slot === mySlot;
                            return (
                              <div
                                key={`guest-roster-${pl.clientId}`}
                                className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg bg-slate-900/90 border ${style.border}/60`}
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold text-white shrink-0 ${style.bg}`}
                                  >
                                    {isMe ? 'YOU' : `P${pl.slot + 1}`}
                                  </span>
                                  <FighterEmblem id={pl.fighter} className="w-5 h-5 shrink-0" />
                                  <span className="text-xs font-bold text-white truncate">
                                    {FIGHTERS[pl.fighter].name}
                                  </span>
                                </div>
                                <span
                                  className={`text-[10px] font-bold uppercase shrink-0 ${
                                    pl.isHost
                                      ? 'text-amber-300'
                                      : pl.ready
                                        ? 'text-emerald-400'
                                        : 'text-slate-400'
                                  }`}
                                >
                                  {pl.isHost ? 'Host' : pl.ready ? 'Ready' : 'Pick'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-3 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <FighterEmblem id={config.p1Fighter} className="w-9 h-9 shrink-0" />
                            <div className="text-sm font-bold text-white">
                              {FIGHTERS[config.p1Fighter].name}
                            </div>
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {STAGES[config.stage].name} · {config.stocks} Stocks
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              <button
                type="button"
                disabled={!isConnected}
                onClick={() => {
                  const mySlot = onlineState.localSlot > 0 ? onlineState.localSlot : 1;
                  const myPlayer = onlineState.players.find((p) => p.slot === mySlot);
                  const myFighter =
                    myPlayer?.fighter ?? onlineState.localFighter ?? config.p2Fighter;
                  onGuestChoice(myFighter, !onlineState.localReady);
                }}
                className={`w-full py-3 rounded-lg font-display text-2xl font-extrabold uppercase tracking-wide transition-colors cursor-pointer disabled:cursor-not-allowed ${
                  !isConnected
                    ? 'bg-slate-800 text-slate-500'
                    : onlineState.localReady
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                }`}
              >
                {!isConnected
                  ? 'Connect to Ready Up'
                  : onlineState.localReady
                    ? 'Ready! Waiting for Host...'
                    : 'Ready Up'}
              </button>
            </>
          )}
        </section>
      )}

      {menuView === 'hud_editor' && (
        <section
          aria-label="Touch HUD Editor"
          className="pointer-events-auto mx-auto my-auto w-full max-w-[500px] max-h-[calc(100dvh-48px)] overflow-y-auto rounded-2xl bg-slate-950/96 border-2 border-amber-500/70 p-5 sm:p-6 shadow-2xl flex flex-col gap-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-extrabold uppercase tracking-wide text-amber-400">
                Touch HUD Editor
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                Drag any touch button or joystick directly on the screen to reposition it.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onChangeMenuView('settings')}
              className="px-4 py-2 rounded-lg text-xs font-bold text-slate-950 bg-amber-500 hover:bg-amber-400 transition-colors cursor-pointer shadow whitespace-nowrap"
            >
              Save & Exit
            </button>
          </div>

          <div className="flex flex-col gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-200">Layout Preset</span>
              <div className="flex items-center gap-1 p-0.5 rounded bg-slate-950 border border-slate-800">
                {(
                  [
                    ['standard', 'Standard'],
                    ['lefty', 'Lefty Swap'],
                    ['compact', 'Compact'],
                  ] as [TouchLayoutConfig['layoutPreset'], string][]
                ).map(([preset, label]) => (
                  <button
                    key={`editor-preset-${preset}`}
                    type="button"
                    onClick={() =>
                      onChangeTouchLayout({
                        ...touchLayout,
                        layoutPreset: preset,
                        stickSide: preset === 'lefty' ? 'right' : 'left',
                      })
                    }
                    className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer ${
                      touchLayout.layoutPreset === preset
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-300">
                Size Scale ({Math.round(touchLayout.scale * 100)}%)
              </span>
              <input
                type="range"
                min="0.75"
                max="1.35"
                step="0.05"
                value={touchLayout.scale}
                onChange={(e) =>
                  onChangeTouchLayout({ ...touchLayout, scale: parseFloat(e.target.value) })
                }
                className="w-36 accent-amber-500 cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-300">
                Opacity ({Math.round(touchLayout.opacity * 100)}%)
              </span>
              <input
                type="range"
                min="0.4"
                max="1.0"
                step="0.05"
                value={touchLayout.opacity}
                onChange={(e) =>
                  onChangeTouchLayout({ ...touchLayout, opacity: parseFloat(e.target.value) })
                }
                className="w-36 accent-amber-500 cursor-pointer"
              />
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onResetTouchLayout}
                className="flex-1 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold uppercase tracking-wider border border-slate-700 transition-colors cursor-pointer"
              >
                Reset Default Positions
              </button>
              <button
                type="button"
                onClick={() => onChangeMenuView('settings')}
                className="flex-1 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer shadow"
              >
                Save Layout
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Bottom Safe Margin: Adaptive control hint */}
      <div className="w-full text-center text-xs sm:text-sm text-slate-300/90 drop-shadow-[0_2px_4px_rgba(0,0,0,0.85)]">
        {showTouchControls && gamepadCount === 0 ? (
          <span>Touch Pad: Left Stick Move · ATK Attack · SPC Special · JMP Jump · SHD Shield</span>
        ) : gamepadCount > 0 ? (
          <span>
            Gamepad{gamepadCount > 1 ? ` (${gamepadCount})` : ''}: Stick/D-Pad Move · A Attack · B Special · X/Y/LB Jump · RB Shield · Start Pause
          </span>
        ) : (
          <span>{formatControlSummary(hotkeys, activeSummaryMode)}</span>
        )}
      </div>
    </div>
    </div>
  );
}
