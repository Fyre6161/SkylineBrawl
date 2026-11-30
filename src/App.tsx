import { useCallback, useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { DisconnectModal, GameOverModal, PauseModal } from './components/StatusModal';
import { MenuView, OnlineLobbyState, OnlineTab, TitleScreen } from './components/TitleScreen';
import { TouchControls } from './components/TouchControls';
import { HotkeysModal } from './components/HotkeysModal';
import { GameEngine } from './game/engine';
import { getConnectedGamepads } from './game/gamepad';
import {
  formatControlSummary,
  HotkeySettings,
  isHotkeyBound,
  loadHotkeySettings,
  saveHotkeySettings,
} from './game/hotkeys';
import {
  QuickMatchmaker,
  QuickMatchResult,
  QuickMatchStatus,
} from './game/matchmaking';
import { NetMessage, normalizeRoomCode, parseRoomFromSearch } from './game/netcode';
import {
  applyGuestChoiceToLobby,
  applyPeerJoinedToLobby,
  applyPeerLeftToLobby,
  reconcileGuestLobbySnapshot,
} from './game/lobbySync';
import { P2PTransport } from './game/p2p';
import {
  detectTouchCapability,
  DEFAULT_TOUCH_LAYOUT,
  loadTouchControlMode,
  loadTouchLayout,
  saveTouchControlMode,
  saveTouchLayout,
  TouchControlMode,
  TouchInputBuffer,
  TouchLayoutConfig,
} from './game/touchInput';
import { FIGHTER_LIST } from './game/fighters';
import {
  FighterId,
  GameScreenState,
  LobbyPlayerInfo,
  MatchConfig,
  MatchHudSnapshot,
  MatchResultSnapshot,
  MAX_CHAOS_PLAYERS,
} from './game/types';

const SKIP_HOTKEYS_STORAGE_KEY = 'skyline_brawl_skip_hotkeys_intro';

const INITIAL_CONFIG: MatchConfig = {
  mode: 'cpu',
  p1Fighter: 'blaze',
  p2Fighter: 'gale',
  stage: 'sky_temple',
  stocks: 3,
  difficulty: 'standard',
  chaosMode: false,
};

const INITIAL_ONLINE: OnlineLobbyState = {
  status: 'idle',
  error: null,
  role: null,
  roomCode: '',
  pingMs: null,
  guestReady: false,
  transportMode: null,
  chaosMode: false,
  maxPlayers: 2,
  localSlot: 0,
  players: [],
  localReady: false,
};

const INITIAL_HUD: MatchHudSnapshot = {
  fighters: [
    {
      slot: 0,
      id: 'blaze',
      name: 'Blaze',
      isCpu: false,
      damage: 0,
      stocks: 3,
      maxStocks: 3,
      shieldRatio: 1,
      hitFlash: false,
      respawning: false,
      primaryColor: '#EF4444',
      accentColor: '#FDBA74',
    },
    {
      slot: 1,
      id: 'gale',
      name: 'Gale',
      isCpu: true,
      damage: 0,
      stocks: 3,
      maxStocks: 3,
      shieldRatio: 1,
      hitFlash: false,
      respawning: false,
      primaryColor: '#3B82F6',
      accentColor: '#67E8F9',
    },
  ],
  elapsedSeconds: 0,
  countdownText: null,
  winnerSlot: null,
  koBannerText: null,
};

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const [engineInstance, setEngineInstance] = useState<GameEngine | null>(null);
  const p2pRef = useRef<P2PTransport | null>(null);

  const initialInviteRoom = useRef<string | null>(
    typeof window !== 'undefined' ? parseRoomFromSearch(window.location.search) : null
  );

  const [config, setConfig] = useState<MatchConfig>(INITIAL_CONFIG);
  const configRef = useRef<MatchConfig>(INITIAL_CONFIG);

  const [hotkeys, setHotkeys] = useState<HotkeySettings>(() => loadHotkeySettings());
  const hotkeysRef = useRef<HotkeySettings>(hotkeys);

  const [touchMode, setTouchMode] = useState<TouchControlMode>(() => loadTouchControlMode());
  const [touchLayout, setTouchLayout] = useState<TouchLayoutConfig>(() => loadTouchLayout());
  const [isEditingTouchLayout, setIsEditingTouchLayout] = useState(false);
  const [touchDetected, setTouchDetected] = useState<boolean>(() => detectTouchCapability());
  const [gamepadCount, setGamepadCount] = useState<number>(() => getConnectedGamepads().length);

  const [screenState, setScreenState] = useState<GameScreenState>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') === '1' ? 'playing' : 'title';
  });
  const screenStateRef = useRef<GameScreenState>(screenState);

  const [menuView, setMenuView] = useState<MenuView>(() =>
    initialInviteRoom.current ? 'online' : 'main'
  );
  const [onlineTab, setOnlineTab] = useState<OnlineTab>(() =>
    initialInviteRoom.current ? 'join' : 'host'
  );
  const [joinCode, setJoinCode] = useState<string>(
    () => initialInviteRoom.current ?? ''
  );

  const [onlineState, setOnlineState] = useState<OnlineLobbyState>(INITIAL_ONLINE);
  const onlineStateRef = useRef<OnlineLobbyState>(INITIAL_ONLINE);

  const guestFighterRef = useRef<FighterId>('gale');
  const guestReadyRef = useRef<boolean>(false);
  const guestChoiceSeqRef = useRef<number>(0);
  const clientIdToMatchSlotRef = useRef<Map<string, number>>(new Map());
  const transportSlotToMatchSlotRef = useRef<Map<number, number>>(new Map());

  const matchmakerRef = useRef<QuickMatchmaker | null>(null);
  const isQuickMatchRef = useRef(false);
  const quickAutoStartTimerRef = useRef<number | null>(null);
  const guestJoinDelayTimerRef = useRef<number | null>(null);
  const [quickFighter, setQuickFighter] = useState<FighterId>('blaze');
  const quickFighterRef = useRef<FighterId>('blaze');
  const [quickMatchStatus, setQuickMatchStatus] = useState<QuickMatchStatus>('idle');
  const [quickMatchError, setQuickMatchError] = useState<string | null>(null);

  const [hud, setHud] = useState<MatchHudSnapshot>(INITIAL_HUD);
  const [matchResult, setMatchResult] = useState<MatchResultSnapshot | null>(null);
  const [muted, setMuted] = useState(false);
  const [rematchRequested, setRematchRequested] = useState(false);
  const [opponentRematchRequested, setOpponentRematchRequested] = useState(false);
  const [disconnectNotice, setDisconnectNotice] = useState<string | null>(null);

  const [showHotkeysModal, setShowHotkeysModal] = useState(false);
  const [isMidMatchHotkeys, setIsMidMatchHotkeys] = useState(false);
  const [skipHotkeysIntro, setSkipHotkeysIntro] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SKIP_HOTKEYS_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const skipHotkeysIntroRef = useRef(skipHotkeysIntro);
  useEffect(() => {
    skipHotkeysIntroRef.current = skipHotkeysIntro;
  }, [skipHotkeysIntro]);

  const handleToggleSkipHotkeysIntro = useCallback((val: boolean) => {
    setSkipHotkeysIntro(val);
    skipHotkeysIntroRef.current = val;
    try {
      localStorage.setItem(SKIP_HOTKEYS_STORAGE_KEY, val ? 'true' : 'false');
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  const handleCloseHotkeysModal = useCallback(() => {
    setShowHotkeysModal(false);
    setIsMidMatchHotkeys(false);
    engineRef.current?.setIntroFrozen(false);
  }, []);

  const handleOpenHotkeysModal = useCallback(() => {
    setIsMidMatchHotkeys(true);
    setShowHotkeysModal(true);
    if (configRef.current.mode !== 'online') {
      engineRef.current?.setIntroFrozen(true);
    }
  }, []);

  const clearQuickTimers = useCallback(() => {
    if (quickAutoStartTimerRef.current !== null) {
      window.clearTimeout(quickAutoStartTimerRef.current);
      quickAutoStartTimerRef.current = null;
    }
    if (guestJoinDelayTimerRef.current !== null) {
      window.clearTimeout(guestJoinDelayTimerRef.current);
      guestJoinDelayTimerRef.current = null;
    }
  }, []);

  const updateOnlineState = useCallback(
    (updater: (prev: OnlineLobbyState) => OnlineLobbyState): OnlineLobbyState => {
      const next = updater(onlineStateRef.current);
      onlineStateRef.current = next;
      setOnlineState(next);
      return next;
    },
    []
  );

  const syncHostLobbyPreview = useCallback(
    (players: LobbyPlayerInfo[], curConfig: MatchConfig, chaosMode: boolean) => {
      const sorted = [...players].sort((a, b) => a.slot - b.slot);
      const rosterIds =
        sorted.length >= 2
          ? sorted.map((p) => p.fighter)
          : [curConfig.p1Fighter, curConfig.p2Fighter];
      const nextPreview: MatchConfig = {
        ...curConfig,
        p1Fighter: sorted[0]?.fighter ?? curConfig.p1Fighter,
        p2Fighter: sorted[1]?.fighter ?? curConfig.p2Fighter,
        chaosMode,
        fighters: rosterIds.length > 2 ? rosterIds : undefined,
        cpuSlots: rosterIds.length > 2 ? rosterIds.map(() => false) : undefined,
      };
      configRef.current = nextPreview;
      setConfig(nextPreview);
      engineRef.current?.updatePreviewConfig(nextPreview);
      return nextPreview;
    },
    []
  );

  const launchHostOnlineMatch = useCallback(() => {
    if (!p2pRef.current?.isConnected()) return;
    clearQuickTimers();
    isQuickMatchRef.current = false;
    setQuickMatchStatus('idle');
    setQuickMatchError(null);
    matchmakerRef.current?.stop();
    matchmakerRef.current = null;

    const lobby = onlineStateRef.current;
    const sortedPlayers = [...lobby.players].sort((a, b) => a.slot - b.slot);

    clientIdToMatchSlotRef.current.clear();
    transportSlotToMatchSlotRef.current.clear();

    const playerSlots =
      sortedPlayers.length >= 2
        ? sortedPlayers.map((p, idx) => {
            clientIdToMatchSlotRef.current.set(p.clientId, idx);
            transportSlotToMatchSlotRef.current.set(p.slot, idx);
            return {
              clientId: p.clientId,
              slot: idx,
              label: `P${idx + 1}`,
              fighter: p.fighter,
              isCpu: false,
            };
          })
        : [
            {
              clientId: p2pRef.current.getClientId(),
              slot: 0,
              label: 'P1',
              fighter: configRef.current.p1Fighter,
              isCpu: false,
            },
            {
              clientId: 'guest',
              slot: 1,
              label: 'P2',
              fighter: configRef.current.p2Fighter,
              isCpu: false,
            },
          ];

    const fighters = playerSlots.map((ps) => ps.fighter);
    const next: MatchConfig = {
      ...configRef.current,
      mode: 'online',
      onlineRole: 'host',
      chaosMode: lobby.chaosMode,
      p1Fighter: fighters[0] ?? configRef.current.p1Fighter,
      p2Fighter: fighters[1] ?? configRef.current.p2Fighter,
      fighters: fighters.length > 2 ? fighters : undefined,
      cpuSlots: fighters.map(() => false),
      localPlayerSlot: 0,
    };
    configRef.current = next;
    setConfig(next);
    p2pRef.current.send({
      type: 'start_match',
      stage: next.stage,
      stocks: next.stocks,
      chaosMode: Boolean(next.chaosMode),
      p1Fighter: next.p1Fighter,
      p2Fighter: next.p2Fighter,
      fighters,
      playerSlots,
    });
    setMatchResult(null);
    setRematchRequested(false);
    setOpponentRematchRequested(false);
    setDisconnectNotice(null);

    const shouldShowIntro = !skipHotkeysIntroRef.current;
    if (shouldShowIntro) {
      setShowHotkeysModal(true);
      setIsMidMatchHotkeys(false);
    } else {
      setShowHotkeysModal(false);
    }

    setScreenState('playing');
    engineRef.current?.startNewMatch(next, false);
  }, [clearQuickTimers]);

  // Sync body[data-state] for unambiguous state inspection
  useEffect(() => {
    screenStateRef.current = screenState;
    document.body.dataset.state = screenState;
    engineRef.current?.setScreenState(screenState);
  }, [screenState]);

  // Mount canvas engine + WebRTC P2P transport once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = new GameEngine(container, configRef.current, {
      onHudUpdate: (snapshot) => {
        setHud(snapshot);
      },
      onMatchEnd: (result) => {
        setMatchResult(result);
        setScreenState('gameover');
      },
      onScreenStateRequest: (next) => {
        setScreenState(next);
      },
      onSendNetMessage: (msg) => {
        p2pRef.current?.send(msg);
      },
    });
    engine.setHotkeys(hotkeysRef.current);
    engineRef.current = engine;
    setEngineInstance(engine);

    const sendLobbySnapshot = (
      curConfig: MatchConfig,
      players: LobbyPlayerInfo[],
      chaosMode: boolean,
      maxPlayers: number
    ) => {
      const sorted = [...players].sort((a, b) => a.slot - b.slot);
      const guestReady =
        sorted.length > 1 && sorted.slice(1).every((p) => p.ready);
      p2pRef.current?.send({
        type: 'lobby',
        stage: curConfig.stage,
        stocks: curConfig.stocks,
        chaosMode,
        maxPlayers,
        p1Fighter: sorted[0]?.fighter ?? curConfig.p1Fighter,
        p2Fighter: sorted[1]?.fighter ?? curConfig.p2Fighter,
        hostReady: true,
        guestReady,
        players: sorted,
      });
    };

    const transport = new P2PTransport({
      onStatusChange: (status, detail, mode) => {
        const role = transport.getRole();
        const roomCode = transport.getRoomCode();
        updateOnlineState((prev) => ({
          ...prev,
          status,
          role,
          roomCode: roomCode || prev.roomCode,
          error: status === 'error' || status === 'disconnected' ? detail ?? null : null,
          guestReady: status === 'connected' ? prev.guestReady : false,
          transportMode: status === 'connected' ? mode ?? prev.transportMode ?? null : null,
        }));

        if (status === 'connected' && role === 'host') {
          if (isQuickMatchRef.current) {
            matchmakerRef.current?.stop();
            matchmakerRef.current = null;
          }
          sendLobbySnapshot(
            configRef.current,
            onlineStateRef.current.players,
            onlineStateRef.current.chaosMode,
            onlineStateRef.current.maxPlayers
          );
          if (isQuickMatchRef.current && screenStateRef.current === 'title') {
            clearQuickTimers();
            quickAutoStartTimerRef.current = window.setTimeout(() => {
              if (
                isQuickMatchRef.current &&
                screenStateRef.current === 'title' &&
                p2pRef.current?.isConnected()
              ) {
                launchHostOnlineMatch();
              }
            }, 2200);
          }
        }

        if (status === 'connected' && role === 'guest') {
          if (isQuickMatchRef.current) {
            const chosen = quickFighterRef.current;
            guestFighterRef.current = chosen;
            guestReadyRef.current = true;
            guestChoiceSeqRef.current += 1;
            const seq = guestChoiceSeqRef.current;
            updateOnlineState((prev) => ({
              ...prev,
              guestReady: true,
              localReady: true,
              localFighter: chosen,
            }));
            transport.send({
              type: 'join_hello',
              clientId: transport.getClientId(),
              fighter: chosen,
              ready: true,
              choiceSeq: seq,
            });
            transport.send({
              type: 'guest_choice',
              clientId: transport.getClientId(),
              slot: transport.getLocalSlot(),
              fighter: chosen,
              ready: true,
              choiceSeq: seq,
            });
          } else {
            transport.send({
              type: 'join_hello',
              clientId: transport.getClientId(),
              fighter: guestFighterRef.current,
              ready: guestReadyRef.current,
              choiceSeq: guestChoiceSeqRef.current,
            });
          }
        }

        if (
          (status === 'disconnected' || status === 'error') &&
          screenStateRef.current === 'title' &&
          isQuickMatchRef.current
        ) {
          clearQuickTimers();
          isQuickMatchRef.current = false;
          setQuickMatchStatus('error');
          setQuickMatchError(detail || 'Connection timed out. Try searching again.');
        }

        if (
          (status === 'disconnected' || status === 'error') &&
          screenStateRef.current !== 'title' &&
          configRef.current.mode === 'online'
        ) {
          setDisconnectNotice(detail || 'Opponent disconnected from the match.');
        }
      },
      onRoomReady: (roomCode) => {
        updateOnlineState((prev) => ({
          ...prev,
          roomCode,
        }));
      },
      onAssignedSlot: (slot) => {
        updateOnlineState((prev) => ({
          ...prev,
          localSlot: slot,
        }));
        const next: MatchConfig = {
          ...configRef.current,
          localPlayerSlot: slot,
        };
        configRef.current = next;
        setConfig(next);
      },
      onPeerJoined: (clientId, slot) => {
        if (transport.getRole() !== 'host') return;
        const defaultFighter =
          isQuickMatchRef.current
            ? configRef.current.p2Fighter
            : FIGHTER_LIST[slot % FIGHTER_LIST.length].id;

        const nextOnline = updateOnlineState((prev) => {
          const res = applyPeerJoinedToLobby(
            prev.players,
            transport.getClientId(),
            configRef.current.p1Fighter,
            clientId,
            slot,
            defaultFighter,
            isQuickMatchRef.current
          );
          return {
            ...prev,
            players: res.players,
            guestReady: res.guestReady,
          };
        });

        const syncedConfig = syncHostLobbyPreview(
          nextOnline.players,
          configRef.current,
          nextOnline.chaosMode
        );
        transport.sendToGuest(clientId, {
          type: 'welcome',
          targetClientId: clientId,
          slot,
          chaosMode: nextOnline.chaosMode,
          maxPlayers: nextOnline.maxPlayers,
          players: nextOnline.players,
        });
        sendLobbySnapshot(
          syncedConfig,
          nextOnline.players,
          nextOnline.chaosMode,
          nextOnline.maxPlayers
        );
      },
      onPeerLeft: (clientId, slot) => {
        if (transport.getRole() !== 'host') return;
        const nextOnline = updateOnlineState((prev) => {
          const res = applyPeerLeftToLobby(prev.players, clientId);
          return {
            ...prev,
            players: res.players,
            guestReady: res.guestReady,
          };
        });

        if (screenStateRef.current === 'title') {
          const syncedConfig = syncHostLobbyPreview(
            nextOnline.players,
            configRef.current,
            nextOnline.chaosMode
          );
          sendLobbySnapshot(
            syncedConfig,
            nextOnline.players,
            nextOnline.chaosMode,
            nextOnline.maxPlayers
          );
        } else {
          const matchSlot =
            clientIdToMatchSlotRef.current.get(clientId) ??
            transportSlotToMatchSlotRef.current.get(slot) ??
            slot;
          engineRef.current?.eliminateRemoteSlot(matchSlot);
        }
      },
      onPingUpdate: (pingMs) => {
        updateOnlineState((prev) => ({
          ...prev,
          pingMs,
        }));
      },
      onMessage: (msg: NetMessage, senderClientId, senderSlot) => {
        const role = transport.getRole();
        switch (msg.type) {
          case 'welcome': {
            if (role !== 'guest' || msg.targetClientId !== transport.getClientId()) break;
            const reconciled = reconcileGuestLobbySnapshot({
              incomingPlayers: msg.players,
              myClientId: transport.getClientId(),
              currentLocalSlot: msg.slot,
              localFighter: guestFighterRef.current,
              localReady: guestReadyRef.current,
              localChoiceSeq: guestChoiceSeqRef.current,
            });
            guestFighterRef.current = reconciled.myFighter;
            guestReadyRef.current = reconciled.myReady;
            updateOnlineState((prev) => ({
              ...prev,
              localSlot: reconciled.localSlot,
              chaosMode: msg.chaosMode,
              maxPlayers: msg.maxPlayers,
              players: reconciled.players,
              localFighter: reconciled.myFighter,
              localReady: reconciled.myReady,
            }));
            const next: MatchConfig = {
              ...configRef.current,
              mode: 'online',
              onlineRole: 'guest',
              chaosMode: msg.chaosMode,
              localPlayerSlot: reconciled.localSlot,
              p2Fighter:
                reconciled.localSlot === 1 ? reconciled.myFighter : configRef.current.p2Fighter,
              fighters:
                reconciled.players.length > 2
                  ? reconciled.players.map((p) => p.fighter)
                  : undefined,
              cpuSlots:
                reconciled.players.length > 2
                  ? reconciled.players.map(() => false)
                  : undefined,
            };
            configRef.current = next;
            setConfig(next);
            engineRef.current?.updatePreviewConfig(next);
            break;
          }
          case 'lobby': {
            if (role !== 'guest') break;
            const chaos = Boolean(msg.chaosMode);
            const myClientId = transport.getClientId();
            const rawPlayers =
              msg.players && msg.players.length > 0
                ? msg.players
                : [
                    {
                      clientId: 'host',
                      slot: 0,
                      label: 'P1',
                      fighter: msg.p1Fighter,
                      ready: true,
                      isHost: true,
                    },
                    {
                      clientId: myClientId,
                      slot: onlineStateRef.current.localSlot || 1,
                      label: `P${(onlineStateRef.current.localSlot || 1) + 1}`,
                      fighter: msg.p2Fighter,
                      ready: msg.guestReady,
                      isHost: false,
                    },
                  ];
            const reconciled = reconcileGuestLobbySnapshot({
              incomingPlayers: rawPlayers,
              myClientId,
              currentLocalSlot: onlineStateRef.current.localSlot || 1,
              localFighter: guestFighterRef.current,
              localReady: guestReadyRef.current,
              localChoiceSeq: guestChoiceSeqRef.current,
              fallbackP2Fighter: msg.p2Fighter,
            });
            guestFighterRef.current = reconciled.myFighter;
            guestReadyRef.current = reconciled.myReady;
            const rosterIds =
              reconciled.players.length > 2
                ? reconciled.players.map((p) => p.fighter)
                : undefined;
            const next: MatchConfig = {
              ...configRef.current,
              mode: 'online',
              onlineRole: 'guest',
              stage: msg.stage,
              stocks: msg.stocks,
              chaosMode: chaos,
              p1Fighter: msg.p1Fighter,
              p2Fighter:
                reconciled.localSlot === 1 ? reconciled.myFighter : msg.p2Fighter,
              fighters: rosterIds,
              cpuSlots: rosterIds ? rosterIds.map(() => false) : undefined,
              localPlayerSlot: reconciled.localSlot,
            };
            configRef.current = next;
            setConfig(next);
            engineRef.current?.updatePreviewConfig(next);
            updateOnlineState((prev) => ({
              ...prev,
              localSlot: reconciled.localSlot,
              chaosMode: chaos,
              maxPlayers: msg.maxPlayers ?? prev.maxPlayers,
              guestReady: msg.guestReady,
              players: reconciled.players,
              localFighter: reconciled.myFighter,
              localReady: reconciled.myReady,
            }));
            break;
          }
          case 'join_hello':
          case 'guest_choice': {
            if (role !== 'host') break;
            const cid = senderClientId ?? msg.clientId;
            const msgSlot = senderSlot ?? (msg.type === 'guest_choice' ? msg.slot : undefined);
            let matchedSlot = msgSlot;
            const nextOnline = updateOnlineState((prev) => {
              const res = applyGuestChoiceToLobby(prev.players, {
                clientId: cid,
                slot: msgSlot,
                fighter: msg.fighter,
                ready: msg.ready,
                choiceSeq: msg.choiceSeq,
              });
              matchedSlot = res.matchedSlot;
              return {
                ...prev,
                players: res.players,
                guestReady: res.guestReady,
              };
            });

            const synced = syncHostLobbyPreview(
              nextOnline.players,
              configRef.current,
              nextOnline.chaosMode
            );
            if (msg.type === 'join_hello' && cid && matchedSlot !== undefined) {
              transport.sendToGuest(cid, {
                type: 'welcome',
                targetClientId: cid,
                slot: matchedSlot,
                chaosMode: nextOnline.chaosMode,
                maxPlayers: nextOnline.maxPlayers,
                players: nextOnline.players,
              });
            }
            sendLobbySnapshot(
              synced,
              nextOnline.players,
              nextOnline.chaosMode,
              nextOnline.maxPlayers
            );

            if (
              msg.type === 'guest_choice' &&
              isQuickMatchRef.current &&
              msg.ready &&
              screenStateRef.current === 'title'
            ) {
              launchHostOnlineMatch();
            }
            break;
          }
          case 'start_match': {
            clearQuickTimers();
            isQuickMatchRef.current = false;
            setQuickMatchStatus('idle');
            setQuickMatchError(null);
            matchmakerRef.current?.stop();
            matchmakerRef.current = null;

            const myId = transport.getClientId();
            const mySlotEntry = msg.playerSlots?.find((ps) => ps.clientId === myId);
            const myMatchSlot =
              role === 'host'
                ? 0
                : mySlotEntry?.slot ?? onlineStateRef.current.localSlot ?? 1;
            const roster =
              msg.fighters && msg.fighters.length >= 2
                ? msg.fighters
                : [msg.p1Fighter, msg.p2Fighter];

            const next: MatchConfig = {
              ...configRef.current,
              mode: 'online',
              onlineRole: role ?? 'guest',
              stage: msg.stage,
              stocks: msg.stocks,
              chaosMode: Boolean(msg.chaosMode),
              p1Fighter: roster[0] ?? msg.p1Fighter,
              p2Fighter: roster[1] ?? msg.p2Fighter,
              fighters: roster.length > 2 ? roster : undefined,
              cpuSlots: roster.map(() => false),
              localPlayerSlot: myMatchSlot,
            };
            configRef.current = next;
            setConfig(next);
            setMatchResult(null);
            setRematchRequested(false);
            setOpponentRematchRequested(false);
            setDisconnectNotice(null);
            const shouldShowIntro = !skipHotkeysIntroRef.current;
            if (shouldShowIntro) {
              setShowHotkeysModal(true);
              setIsMidMatchHotkeys(false);
            } else {
              setShowHotkeysModal(false);
            }
            setScreenState('playing');
            engineRef.current?.startNewMatch(next, false);
            break;
          }
          case 'input': {
            if (role === 'host') {
              const matchSlot =
                (senderClientId ? clientIdToMatchSlotRef.current.get(senderClientId) : undefined) ??
                (senderSlot !== undefined
                  ? transportSlotToMatchSlotRef.current.get(senderSlot)
                  : undefined) ??
                msg.slot ??
                senderSlot ??
                1;
              engineRef.current?.pushRemoteInput(msg.payload, matchSlot);
            }
            break;
          }
          case 'state': {
            if (role === 'guest') {
              engineRef.current?.applyRemoteState(msg.payload);
            }
            break;
          }
          case 'match_end': {
            if (role === 'guest') {
              engineRef.current?.applyRemoteMatchEnd(msg.result);
            }
            break;
          }
          case 'rematch_request': {
            setOpponentRematchRequested(true);
            break;
          }
          case 'return_lobby': {
            setMatchResult(null);
            setRematchRequested(false);
            setOpponentRematchRequested(false);
            setOnlineTab(role === 'host' ? 'host' : 'join');
            setMenuView('online');
            setScreenState('title');
            engineRef.current?.updatePreviewConfig(configRef.current);
            break;
          }
        }
      },
    });
    p2pRef.current = transport;

    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      engine.startNewMatch(configRef.current, true);
      setScreenState('playing');
    } else if (initialInviteRoom.current) {
      const next: MatchConfig = {
        ...configRef.current,
        mode: 'online',
        onlineRole: 'guest',
        localPlayerSlot: 1,
      };
      configRef.current = next;
      setConfig(next);
      updateOnlineState((prev) => ({
        ...prev,
        role: 'guest',
        localSlot: 1,
        localFighter: guestFighterRef.current,
        roomCode: initialInviteRoom.current ?? '',
      }));
      transport.joinRoom(initialInviteRoom.current);
    }

    return () => {
      clearQuickTimers();
      matchmakerRef.current?.stop();
      matchmakerRef.current = null;
      transport.destroy();
      p2pRef.current = null;
      engine.destroy();
      engineRef.current = null;
      setEngineInstance(null);
    };
  }, [clearQuickTimers, launchHostOnlineMatch, syncHostLobbyPreview, updateOnlineState]);

  const handleChangeConfig = useCallback(
    (next: MatchConfig) => {
      if (onlineStateRef.current.role === 'host') {
        const nextOnline = updateOnlineState((prev) => ({
          ...prev,
          players: prev.players.map((p) =>
            p.isHost ? { ...p, fighter: next.p1Fighter } : p
          ),
        }));
        const merged = syncHostLobbyPreview(
          nextOnline.players,
          next,
          nextOnline.chaosMode
        );
        if (nextOnline.status === 'connected') {
          const sorted = [...nextOnline.players].sort((a, b) => a.slot - b.slot);
          p2pRef.current?.send({
            type: 'lobby',
            stage: merged.stage,
            stocks: merged.stocks,
            chaosMode: nextOnline.chaosMode,
            maxPlayers: nextOnline.maxPlayers,
            p1Fighter: sorted[0]?.fighter ?? merged.p1Fighter,
            p2Fighter: sorted[1]?.fighter ?? merged.p2Fighter,
            hostReady: true,
            guestReady:
              sorted.length > 1 && sorted.slice(1).every((p) => p.ready),
            players: sorted,
          });
        }
        return;
      }

      configRef.current = next;
      setConfig(next);
      engineRef.current?.updatePreviewConfig(next);
    },
    [syncHostLobbyPreview, updateOnlineState]
  );

  const handleChangeHotkeys = useCallback((next: HotkeySettings) => {
    hotkeysRef.current = next;
    setHotkeys(next);
    saveHotkeySettings(next);
    engineRef.current?.setHotkeys(next);
  }, []);

  const handleChangeTouchMode = useCallback((next: TouchControlMode) => {
    setTouchMode(next);
    saveTouchControlMode(next);
  }, []);

  const handleChangeTouchLayout = useCallback((next: TouchLayoutConfig) => {
    setTouchLayout(next);
    saveTouchLayout(next);
  }, []);

  const handleResetTouchLayout = useCallback(() => {
    const next = { ...DEFAULT_TOUCH_LAYOUT };
    setTouchLayout(next);
    saveTouchLayout(next);
  }, []);

  const handleStartMatch = useCallback((overrideConfig?: MatchConfig) => {
    const nextConfig = overrideConfig ?? configRef.current;
    if (overrideConfig) {
      configRef.current = overrideConfig;
      setConfig(overrideConfig);
    }
    setMatchResult(null);
    setRematchRequested(false);
    setOpponentRematchRequested(false);
    setDisconnectNotice(null);

    const shouldShowIntro = !skipHotkeysIntroRef.current;
    if (shouldShowIntro) {
      setShowHotkeysModal(true);
      setIsMidMatchHotkeys(false);
      engineRef.current?.setIntroFrozen(true);
    } else {
      setShowHotkeysModal(false);
      engineRef.current?.setIntroFrozen(false);
    }

    setScreenState('playing');
    engineRef.current?.startNewMatch(nextConfig, false);
  }, []);

  const handleCancelQuickMatch = useCallback(() => {
    clearQuickTimers();
    isQuickMatchRef.current = false;
    matchmakerRef.current?.stop();
    matchmakerRef.current = null;
    setQuickMatchStatus('idle');
    setQuickMatchError(null);
    p2pRef.current?.destroy();
    updateOnlineState(() => INITIAL_ONLINE);
  }, [clearQuickTimers, updateOnlineState]);

  const handleChangeQuickFighter = useCallback((fighter: FighterId) => {
    quickFighterRef.current = fighter;
    setQuickFighter(fighter);
    matchmakerRef.current?.setFighter(fighter);
    const next: MatchConfig = {
      ...configRef.current,
      p1Fighter: fighter,
    };
    configRef.current = next;
    setConfig(next);
    engineRef.current?.updatePreviewConfig(next);
  }, []);

  const handleStartQuickMatch = useCallback(
    (overrideFighter?: FighterId) => {
      const chosen = overrideFighter ?? quickFighterRef.current;
      if (overrideFighter) {
        quickFighterRef.current = overrideFighter;
        setQuickFighter(overrideFighter);
      }

      clearQuickTimers();
      matchmakerRef.current?.stop();
      matchmakerRef.current = null;
      p2pRef.current?.destroy();

      isQuickMatchRef.current = true;
      setQuickMatchStatus('searching');
      setQuickMatchError(null);
      updateOnlineState(() => INITIAL_ONLINE);

      const searchConfig: MatchConfig = {
        ...configRef.current,
        mode: 'online',
        onlineRole: undefined,
        chaosMode: false,
        fighters: undefined,
        cpuSlots: undefined,
        p1Fighter: chosen,
      };
      configRef.current = searchConfig;
      setConfig(searchConfig);
      engineRef.current?.updatePreviewConfig(searchConfig);

      matchmakerRef.current = new QuickMatchmaker(chosen, {
        onStatusChange: (status, detail) => {
          setQuickMatchStatus(status);
          if (status === 'error') {
            isQuickMatchRef.current = false;
            setQuickMatchError(detail || 'Could not reach quick-match queue.');
          } else {
            setQuickMatchError(null);
          }
        },
        onRetrySearch: () => {
          p2pRef.current?.destroy();
          updateOnlineState(() => INITIAL_ONLINE);
        },
        onMatched: (result: QuickMatchResult) => {
          setQuickMatchStatus('matched');
          setQuickMatchError(null);

          if (result.role === 'host') {
            const hostConfig: MatchConfig = {
              ...configRef.current,
              mode: 'online',
              onlineRole: 'host',
              chaosMode: false,
              fighters: undefined,
              cpuSlots: undefined,
              p1Fighter: result.myFighter,
              p2Fighter: result.opponentFighter,
            };
            configRef.current = hostConfig;
            setConfig(hostConfig);
            engineRef.current?.updatePreviewConfig(hostConfig);
            updateOnlineState(() => ({
              ...INITIAL_ONLINE,
              role: 'host',
              roomCode: result.roomCode,
              status: 'creating',
              players: [
                {
                  clientId: p2pRef.current?.getClientId() ?? 'host',
                  slot: 0,
                  label: 'P1',
                  fighter: result.myFighter,
                  ready: true,
                  isHost: true,
                },
              ],
            }));
            p2pRef.current?.hostRoom(result.roomCode, { maxPlayers: 2 });
          } else {
            guestFighterRef.current = result.myFighter;
            guestReadyRef.current = true;
            const guestConfig: MatchConfig = {
              ...configRef.current,
              mode: 'online',
              onlineRole: 'guest',
              chaosMode: false,
              fighters: undefined,
              cpuSlots: undefined,
              p1Fighter: result.opponentFighter,
              p2Fighter: result.myFighter,
              localPlayerSlot: 1,
            };
            configRef.current = guestConfig;
            setConfig(guestConfig);
            engineRef.current?.updatePreviewConfig(guestConfig);
            updateOnlineState(() => ({
              ...INITIAL_ONLINE,
              role: 'guest',
              roomCode: result.roomCode,
              status: 'connecting',
              localSlot: 1,
              localReady: true,
            }));
            clearQuickTimers();
            guestJoinDelayTimerRef.current = window.setTimeout(() => {
              if (isQuickMatchRef.current) {
                p2pRef.current?.joinRoom(result.roomCode);
              }
            }, 180);
          }
        },
      });
    },
    [clearQuickTimers, updateOnlineState]
  );

  const handleQuickPlayOnline = useCallback(() => {
    setMenuView('online');
    setOnlineTab('quick');
  }, []);

  const handleHostOnline = useCallback(
    (options?: { chaos?: boolean }) => {
      clearQuickTimers();
      isQuickMatchRef.current = false;
      matchmakerRef.current?.stop();
      matchmakerRef.current = null;
      setQuickMatchStatus('idle');
      setQuickMatchError(null);

      const chaosMode = options?.chaos ?? onlineStateRef.current.chaosMode;
      const maxPlayers = chaosMode ? MAX_CHAOS_PLAYERS : 2;
      const hostPlayer: LobbyPlayerInfo = {
        clientId: p2pRef.current?.getClientId() ?? 'host',
        slot: 0,
        label: 'P1',
        fighter: configRef.current.p1Fighter,
        ready: true,
        isHost: true,
      };

      const next: MatchConfig = {
        ...configRef.current,
        mode: 'online',
        onlineRole: 'host',
        chaosMode,
        fighters: undefined,
        cpuSlots: undefined,
        localPlayerSlot: 0,
      };
      configRef.current = next;
      setConfig(next);
      engineRef.current?.updatePreviewConfig(next);
      updateOnlineState(() => ({
        ...INITIAL_ONLINE,
        role: 'host',
        status: 'creating',
        chaosMode,
        maxPlayers,
        localSlot: 0,
        players: [hostPlayer],
      }));
      p2pRef.current?.hostRoom(undefined, { maxPlayers });
    },
    [clearQuickTimers, updateOnlineState]
  );

  const handleJoinOnline = useCallback(
    (rawCode: string) => {
      clearQuickTimers();
      isQuickMatchRef.current = false;
      matchmakerRef.current?.stop();
      matchmakerRef.current = null;
      setQuickMatchStatus('idle');
      setQuickMatchError(null);
      guestReadyRef.current = false;
      const code = normalizeRoomCode(rawCode);
      const next: MatchConfig = {
        ...configRef.current,
        mode: 'online',
        onlineRole: 'guest',
        fighters: undefined,
        cpuSlots: undefined,
      };
      configRef.current = next;
      setConfig(next);
      engineRef.current?.updatePreviewConfig(next);
      updateOnlineState(() => ({
        ...INITIAL_ONLINE,
        role: 'guest',
        roomCode: code,
        status: 'connecting',
        localSlot: 1,
        localFighter: guestFighterRef.current,
      }));
      p2pRef.current?.joinRoom(code);
    },
    [clearQuickTimers, updateOnlineState]
  );

  const handleLeaveOnline = useCallback(() => {
    clearQuickTimers();
    isQuickMatchRef.current = false;
    matchmakerRef.current?.stop();
    matchmakerRef.current = null;
    setQuickMatchStatus('idle');
    setQuickMatchError(null);
    guestReadyRef.current = false;
    guestChoiceSeqRef.current = 0;
    p2pRef.current?.destroy();
    updateOnlineState(() => INITIAL_ONLINE);
    const next: MatchConfig = {
      ...configRef.current,
      mode: 'cpu',
      onlineRole: undefined,
      chaosMode: false,
      fighters: undefined,
      cpuSlots: undefined,
      localPlayerSlot: undefined,
    };
    configRef.current = next;
    setConfig(next);
    engineRef.current?.updatePreviewConfig(next);
  }, [clearQuickTimers, updateOnlineState]);

  const handleGuestChoice = useCallback(
    (fighter: FighterId, ready: boolean) => {
      guestFighterRef.current = fighter;
      guestReadyRef.current = ready;
      guestChoiceSeqRef.current += 1;
      const choiceSeq = guestChoiceSeqRef.current;
      const myClientId = p2pRef.current?.getClientId();
      const mySlot = onlineStateRef.current.localSlot || 1;
      const curFighters = configRef.current.fighters
        ? [...configRef.current.fighters]
        : undefined;
      if (curFighters && mySlot < curFighters.length) {
        curFighters[mySlot] = fighter;
      }
      const next: MatchConfig = {
        ...configRef.current,
        p2Fighter: mySlot === 1 ? fighter : configRef.current.p2Fighter,
        fighters: curFighters,
      };
      configRef.current = next;
      setConfig(next);
      engineRef.current?.updatePreviewConfig(next);
      updateOnlineState((prev) => ({
        ...prev,
        guestReady: ready,
        localReady: ready,
        localFighter: fighter,
        players: prev.players.map((p) =>
          (myClientId && p.clientId === myClientId) || p.slot === mySlot
            ? { ...p, fighter, ready, choiceSeq }
            : p
        ),
      }));
      if (p2pRef.current?.isConnected()) {
        p2pRef.current.send({
          type: 'guest_choice',
          clientId: myClientId,
          slot: mySlot,
          fighter,
          ready,
          choiceSeq,
        });
      }
    },
    [updateOnlineState]
  );

  const handleStartOnlineMatch = useCallback(() => {
    launchHostOnlineMatch();
  }, [launchHostOnlineMatch]);

  const handleRequestRematch = useCallback(() => {
    setRematchRequested(true);
    p2pRef.current?.send({
      type: 'rematch_request',
      clientId: p2pRef.current?.getClientId(),
      slot: onlineStateRef.current.localSlot,
    });
  }, []);

  const handleResume = useCallback(() => {
    setScreenState('playing');
  }, []);

  const handleRestart = useCallback(() => {
    if (configRef.current.mode === 'online') return;
    setMatchResult(null);
    setScreenState('playing');
    engineRef.current?.startNewMatch(configRef.current, false);
  }, []);

  const handleReturnTitle = useCallback(() => {
    const isOnline = configRef.current.mode === 'online';
    const isLeavingMidMatch = isOnline && (screenStateRef.current === 'paused' || Boolean(disconnectNotice));

    setMatchResult(null);
    setRematchRequested(false);
    setOpponentRematchRequested(false);
    setDisconnectNotice(null);
    setShowHotkeysModal(false);
    setIsMidMatchHotkeys(false);
    engineRef.current?.setIntroFrozen(false);

    if (isOnline && !isLeavingMidMatch && p2pRef.current?.isConnected()) {
      p2pRef.current.send({ type: 'return_lobby' });
      setOnlineTab(configRef.current.onlineRole === 'host' ? 'host' : 'join');
      setMenuView('online');
      setScreenState('title');
      engineRef.current?.updatePreviewConfig(configRef.current);
      return;
    }

    if (isOnline) {
      handleLeaveOnline();
      setMenuView('online');
      setScreenState('title');
      return;
    }

    setMenuView('main');
    setScreenState('title');
    engineRef.current?.updatePreviewConfig(configRef.current);
  }, [disconnectNotice, handleLeaveOnline]);

  const handleToggleMute = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = !engine.audio.isMuted();
    engine.audio.setMuted(next);
    setMuted(next);
  }, []);

  // Global keyboard shortcuts when paused / playing (R to restart offline, Esc/P to toggle pause)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const boundToGame = isHotkeyBound(hotkeysRef.current, configRef.current.mode, e.code);
      if (
        screenStateRef.current === 'paused' &&
        (e.code === 'Escape' || (!boundToGame && e.code === 'KeyP'))
      ) {
        e.preventDefault();
        handleResume();
      } else if (
        screenStateRef.current === 'playing' &&
        !boundToGame &&
        e.code === 'KeyR' &&
        configRef.current.mode !== 'online'
      ) {
        e.preventDefault();
        handleRestart();
      } else if (screenStateRef.current === 'playing' && !boundToGame && e.code === 'KeyM') {
        setMuted(engineRef.current?.audio.isMuted() ?? false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleResume, handleRestart]);

  // Detect touch pointer interaction & connected gamepads dynamically
  useEffect(() => {
    const syncGamepads = () => {
      setGamepadCount(getConnectedGamepads().length);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        setTouchDetected(true);
      }
    };
    syncGamepads();
    window.addEventListener('gamepadconnected', syncGamepads);
    window.addEventListener('gamepaddisconnected', syncGamepads);
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => {
      window.removeEventListener('gamepadconnected', syncGamepads);
      window.removeEventListener('gamepaddisconnected', syncGamepads);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, []);

  // Poll Gamepad Start (button 9) to resume from pause when offline loop is frozen
  useEffect(() => {
    if (screenState !== 'paused') return;
    const initPads = getConnectedGamepads();
    let prevStartPressed = initPads.some((p) => Boolean(p.buttons[9]?.pressed));
    const timer = window.setInterval(() => {
      const pads = getConnectedGamepads();
      const startPressed = pads.some((p) => Boolean(p.buttons[9]?.pressed));
      if (startPressed && !prevStartPressed) {
        handleResume();
      }
      prevStartPressed = startPressed;
    }, 60);
    return () => window.clearInterval(timer);
  }, [screenState, handleResume]);

  const isOnlineMatch = config.mode === 'online';
  const showTouchControls = touchMode === 'on' || (touchMode === 'auto' && touchDetected);

  const pauseControlSummary =
    showTouchControls && gamepadCount === 0
      ? 'Touch Pad: Left Stick Move · ATK Attack · SPC Special · JMP Jump · SHD Shield'
      : gamepadCount > 0
        ? 'Gamepad: Stick/D-Pad Move · A Attack · B Special · X/Y/LB Jump · RB/Triggers Shield · Start Pause'
        : formatControlSummary(hotkeys, config.mode);

  const lockMainTouch = screenState === 'playing' && !showHotkeysModal;

  return (
    <main
      className={`relative w-full h-full overflow-hidden bg-slate-950 select-none ${
        lockMainTouch ? 'touch-none' : 'touch-pan-y'
      }`}
    >
      {/* Isolated Canvas Mount */}
      <div ref={mountRef} className="fixed inset-0 touch-none select-none" />

      {screenState === 'title' && (
        <TitleScreen
          config={config}
          hotkeys={hotkeys}
          muted={muted}
          touchMode={touchMode}
          touchLayout={touchLayout}
          showTouchControls={showTouchControls}
          gamepadCount={gamepadCount}
          menuView={menuView}
          onlineTab={onlineTab}
          joinCode={joinCode}
          onlineState={onlineState}
          quickFighter={quickFighter}
          quickMatchStatus={quickMatchStatus}
          quickMatchError={quickMatchError}
          onChangeMenuView={setMenuView}
          onChangeOnlineTab={setOnlineTab}
          onChangeJoinCode={setJoinCode}
          onChangeConfig={handleChangeConfig}
          onChangeHotkeys={handleChangeHotkeys}
          onToggleMute={handleToggleMute}
          onChangeTouchMode={handleChangeTouchMode}
          onChangeTouchLayout={handleChangeTouchLayout}
          onResetTouchLayout={handleResetTouchLayout}
          onChangeQuickFighter={handleChangeQuickFighter}
          onStartMatch={handleStartMatch}
          onQuickPlayOnline={handleQuickPlayOnline}
          onStartQuickMatch={handleStartQuickMatch}
          onCancelQuickMatch={handleCancelQuickMatch}
          onHostOnline={handleHostOnline}
          onJoinOnline={handleJoinOnline}
          onLeaveOnline={handleLeaveOnline}
          onGuestChoice={handleGuestChoice}
          onStartOnlineMatch={handleStartOnlineMatch}
        />
      )}

      {menuView === 'hud_editor' && (
        <TouchControls
          touchInput={engineInstance ? engineInstance.touchInput : new TouchInputBuffer()}
          layout={touchLayout}
          isEditing={true}
          onUpdateLayout={handleChangeTouchLayout}
        />
      )}

      {(screenState === 'playing' || screenState === 'paused') && (
        <GameHud
          hud={hud}
          muted={muted}
          isOnline={isOnlineMatch}
          touchActive={showTouchControls}
          onToggleMute={handleToggleMute}
          onPause={() => setScreenState('paused')}
          onRestart={handleRestart}
          onShowHotkeys={handleOpenHotkeysModal}
        />
      )}

      {screenState === 'playing' && showTouchControls && engineInstance && (
        <TouchControls
          touchInput={engineInstance.touchInput}
          layout={touchLayout}
          isEditing={isEditingTouchLayout}
          onUpdateLayout={handleChangeTouchLayout}
          onUnlockAudio={() => engineInstance.audio.unlock()}
        />
      )}

      {screenState === 'paused' && !disconnectNotice && (
        <PauseModal
          isOnline={isOnlineMatch}
          controlSummary={pauseControlSummary}
          showTouchEdit={showTouchControls}
          isEditingTouch={isEditingTouchLayout}
          onResume={handleResume}
          onRestart={handleRestart}
          onToggleTouchEdit={() => setIsEditingTouchLayout((cur) => !cur)}
          onShowHotkeys={handleOpenHotkeysModal}
          onReturnTitle={handleReturnTitle}
        />
      )}

      <HotkeysModal
        isOpen={showHotkeysModal}
        mode={config.mode}
        config={config}
        hotkeys={hotkeys}
        gamepadCount={gamepadCount}
        showTouchControls={showTouchControls}
        dontShowAgain={skipHotkeysIntro}
        onToggleDontShowAgain={handleToggleSkipHotkeysIntro}
        onClose={handleCloseHotkeysModal}
        isMidMatch={isMidMatchHotkeys}
      />

      {screenState === 'gameover' && matchResult && !disconnectNotice && (
        <GameOverModal
          result={matchResult}
          isOnline={isOnlineMatch}
          onlineRole={config.onlineRole}
          rematchRequested={rematchRequested}
          opponentRematchRequested={opponentRematchRequested}
          onRequestRematch={handleRequestRematch}
          onPlayAgain={() => (isOnlineMatch ? handleStartOnlineMatch() : handleStartMatch())}
          onReturnTitle={handleReturnTitle}
        />
      )}

      {disconnectNotice && (
        <DisconnectModal
          message={disconnectNotice}
          onReturnLobby={handleReturnTitle}
        />
      )}
    </main>
  );
}
