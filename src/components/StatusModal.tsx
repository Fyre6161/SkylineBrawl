import { MatchResultSnapshot, OnlineRole } from '../game/types';
import { FighterEmblem } from './FighterEmblem';

interface PauseModalProps {
  isOnline?: boolean;
  controlSummary?: string;
  showTouchEdit?: boolean;
  isEditingTouch?: boolean;
  onResume: () => void;
  onRestart: () => void;
  onToggleTouchEdit?: () => void;
  onShowHotkeys?: () => void;
  onReturnTitle: () => void;
}

export function PauseModal({
  isOnline = false,
  controlSummary,
  showTouchEdit = false,
  isEditingTouch = false,
  onResume,
  onRestart,
  onToggleTouchEdit,
  onShowHotkeys,
  onReturnTitle,
}: PauseModalProps) {
  return (
    <div
      className="fixed inset-0 z-20 flex items-start justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={isOnline ? 'Online Match Menu' : 'Match Paused'}
    >
      <div className="my-auto w-full max-w-sm rounded-xl bg-slate-900 border border-slate-700 p-6 shadow-2xl flex flex-col gap-5">
        <div className="text-center">
          <h2 className="font-display text-4xl font-extrabold italic tracking-wide text-white">
            {isOnline ? 'MATCH MENU' : 'PAUSED'}
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            {isOnline
              ? 'Online match stays live while this menu is open'
              : 'Press Esc or P to resume battle'}
          </p>
        </div>

        <p className="text-xs text-slate-300 text-center leading-relaxed border-y border-slate-800 py-2.5">
          {controlSummary ?? 'Normal: J / Z · Special: K / X · Up + Special: Recovery · Shield / Dodge: L / C'}
        </p>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onResume}
            className="w-full py-2.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display text-lg font-extrabold uppercase tracking-wide transition-colors cursor-pointer"
          >
            Resume Match
          </button>
          {onShowHotkeys && (
            <button
              type="button"
              onClick={onShowHotkeys}
              className="w-full py-2 px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 font-semibold text-xs border border-amber-500/40 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
            >
              <span>View Controls & Hotkeys Guide</span>
            </button>
          )}
          {showTouchEdit && onToggleTouchEdit && (
            <button
              type="button"
              onClick={onToggleTouchEdit}
              className={`w-full py-2.5 px-4 rounded-lg font-bold text-sm border transition-colors cursor-pointer ${
                isEditingTouch
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400'
                  : 'bg-blue-600/90 hover:bg-blue-500 text-white border-blue-500'
              }`}
            >
              {isEditingTouch ? 'Done Editing Touch HUD' : 'Customize / Edit Touch HUD'}
            </button>
          )}
          {!isOnline && (
            <button
              type="button"
              onClick={onRestart}
              className="w-full py-2.5 px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold text-sm border border-slate-700 transition-colors cursor-pointer"
            >
              Restart Match
            </button>
          )}
          <button
            type="button"
            onClick={onReturnTitle}
            className="w-full py-2.5 px-4 rounded-lg bg-slate-950 hover:bg-slate-800 text-slate-300 font-semibold text-sm border border-slate-800 transition-colors cursor-pointer"
          >
            {isOnline ? 'Leave Online Match' : 'Back to Title'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface GameOverModalProps {
  result: MatchResultSnapshot;
  isOnline?: boolean;
  onlineRole?: OnlineRole;
  rematchRequested?: boolean;
  opponentRematchRequested?: boolean;
  onRequestRematch?: () => void;
  onPlayAgain: () => void;
  onReturnTitle: () => void;
}

const RESULT_SLOT_STYLES = [
  { border: 'border-red-500', text: 'text-red-400', bg: 'bg-red-600' },
  { border: 'border-blue-500', text: 'text-blue-400', bg: 'bg-blue-600' },
  { border: 'border-emerald-500', text: 'text-emerald-400', bg: 'bg-emerald-600' },
  { border: 'border-amber-500', text: 'text-amber-400', bg: 'bg-amber-600' },
  { border: 'border-pink-500', text: 'text-pink-400', bg: 'bg-pink-600' },
  { border: 'border-violet-500', text: 'text-violet-400', bg: 'bg-violet-600' },
] as const;

export function GameOverModal({
  result,
  isOnline = false,
  onlineRole,
  rematchRequested = false,
  opponentRematchRequested = false,
  onRequestRematch,
  onPlayAgain,
  onReturnTitle,
}: GameOverModalProps) {
  const p1Won = result.winnerSlot === 0;
  const p2Label = result.mode === 'cpu' ? 'CPU' : 'P2';
  const isGuest = isOnline && onlineRole === 'guest';
  const isMulti = Boolean(result.allStats && result.allStats.length > 2);

  return (
    <div
      className="fixed inset-0 z-20 flex items-start justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Match Results"
    >
      <div
        className={`my-auto w-full rounded-xl bg-slate-900 border border-slate-700 p-6 shadow-2xl flex flex-col gap-5 ${
          isMulti ? 'max-w-xl' : 'max-w-lg'
        }`}
      >
        <div className="text-center">
          <div className="flex items-center justify-center gap-2 text-xs font-semibold uppercase tracking-widest text-amber-400">
            <span>
              {result.stageName} · {result.durationSeconds}s
            </span>
            {result.chaosMode && (
              <span className="px-2 py-0.5 rounded bg-orange-950/90 border border-orange-500/70 text-[10px] font-extrabold text-orange-300 uppercase tracking-wider">
                Chaos Mode
              </span>
            )}
          </div>
          <h2 className="font-display text-4xl sm:text-5xl font-extrabold italic tracking-wide text-white mt-1">
            {result.winnerName} WINS!
          </h2>
          {isOnline && opponentRematchRequested && (
            <p className="text-xs font-semibold text-emerald-400 mt-1.5">
              {isMulti ? 'Another player wants a rematch!' : 'Opponent wants a rematch!'}
            </p>
          )}
        </div>

        {/* Multi-player Chaos Standings vs 2-Player Comparison */}
        {isMulti && result.allStats ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {result.allStats.map((st, idx) => {
              const slotStyle = RESULT_SLOT_STYLES[st.slot % RESULT_SLOT_STYLES.length] ?? RESULT_SLOT_STYLES[0];
              const isWinner = idx === 0 || st.slot === result.winnerSlot;
              return (
                <div
                  key={`res-slot-${st.slot}`}
                  className={`rounded-lg p-3 border ${
                    isWinner
                      ? `bg-slate-800/95 ${slotStyle.border} shadow-[0_0_18px_rgba(245,158,11,0.18)]`
                      : 'bg-slate-950/80 border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold text-white shrink-0 ${slotStyle.bg}`}
                      >
                        #{idx + 1}
                      </span>
                      <FighterEmblem id={st.fighterId} className="w-7 h-7 shrink-0" />
                      <div className="min-w-0">
                        <div className={`text-[11px] font-bold ${slotStyle.text}`}>{st.label}</div>
                        <div className="text-sm font-bold text-white leading-none truncate">
                          {st.name}
                        </div>
                      </div>
                    </div>
                    {isWinner && (
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-300 shrink-0">
                        Winner
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-[11px] tabular-nums border-t border-slate-800/80 pt-1.5">
                    <div className="flex flex-col">
                      <span className="text-slate-400 text-[10px]">KOs</span>
                      <span className="font-bold text-white">{st.kos}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-slate-400 text-[10px]">Damage</span>
                      <span className="font-bold text-white">{st.damageDealt}%</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-slate-400 text-[10px]">Stocks</span>
                      <span className="font-bold text-white">{st.stocksLeft}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <div
              className={`rounded-lg p-3.5 border ${
                p1Won
                  ? 'bg-slate-800/90 border-red-500'
                  : 'bg-slate-950/80 border-slate-800'
              }`}
            >
              <div className="flex items-center gap-2 mb-2.5">
                <FighterEmblem id={result.p1Stats.fighterId} className="w-8 h-8" />
                <div>
                  <div className="text-xs font-bold text-red-400">P1</div>
                  <div className="text-sm font-bold text-white leading-none">
                    {result.p1Stats.name}
                  </div>
                </div>
              </div>
              <div className="flex flex-col gap-1 text-xs tabular-nums">
                <div className="flex justify-between text-slate-300">
                  <span>KOs</span>
                  <span className="font-bold text-white">{result.p1Stats.kos}</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>Damage Dealt</span>
                  <span className="font-bold text-white">{result.p1Stats.damageDealt}%</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>Stocks Left</span>
                  <span className="font-bold text-white">{result.p1Stats.stocksLeft}</span>
                </div>
              </div>
            </div>

            <div
              className={`rounded-lg p-3.5 border ${
                !p1Won
                  ? 'bg-slate-800/90 border-blue-500'
                  : 'bg-slate-950/80 border-slate-800'
              }`}
            >
              <div className="flex items-center gap-2 mb-2.5">
                <FighterEmblem id={result.p2Stats.fighterId} className="w-8 h-8" />
                <div>
                  <div className="text-xs font-bold text-blue-400">{p2Label}</div>
                  <div className="text-sm font-bold text-white leading-none">
                    {result.p2Stats.name}
                  </div>
                </div>
              </div>
              <div className="flex flex-col gap-1 text-xs tabular-nums">
                <div className="flex justify-between text-slate-300">
                  <span>KOs</span>
                  <span className="font-bold text-white">{result.p2Stats.kos}</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>Damage Dealt</span>
                  <span className="font-bold text-white">{result.p2Stats.damageDealt}%</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>Stocks Left</span>
                  <span className="font-bold text-white">{result.p2Stats.stocksLeft}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center gap-3">
          {isGuest ? (
            <button
              type="button"
              disabled={rematchRequested}
              onClick={onRequestRematch}
              className="flex-1 py-3 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-300 text-slate-950 font-display text-xl font-extrabold uppercase tracking-wide transition-colors cursor-pointer disabled:cursor-default"
            >
              {rematchRequested ? 'Rematch Requested...' : 'Request Rematch'}
            </button>
          ) : (
            <button
              type="button"
              data-start="true"
              onClick={onPlayAgain}
              className="flex-1 py-3 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display text-xl font-extrabold uppercase tracking-wide transition-colors cursor-pointer"
            >
              {isOnline && opponentRematchRequested ? 'Start Rematch' : 'Play Again'}
            </button>
          )}
          <button
            type="button"
            onClick={onReturnTitle}
            className="py-3 px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-sm border border-slate-700 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isOnline ? 'Back to Lobby' : 'Change Fighters'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface DisconnectModalProps {
  message: string;
  onReturnLobby: () => void;
}

export function DisconnectModal({ message, onReturnLobby }: DisconnectModalProps) {
  return (
    <div
      className="fixed inset-0 z-30 flex items-start justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Connection Lost"
    >
      <div className="my-auto w-full max-w-sm rounded-xl bg-slate-900 border border-slate-700 p-6 shadow-2xl flex flex-col gap-4 text-center">
        <h2 className="font-display text-3xl font-extrabold uppercase tracking-wide text-white">
          Connection Lost
        </h2>
        <p className="text-sm text-slate-300">{message}</p>
        <button
          type="button"
          onClick={onReturnLobby}
          className="w-full py-2.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display text-lg font-extrabold uppercase tracking-wide transition-colors cursor-pointer"
        >
          Back to Online Lobby
        </button>
      </div>
    </div>
  );
}
