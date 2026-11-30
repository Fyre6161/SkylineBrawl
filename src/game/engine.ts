import { SoundSynth } from './audio';
import { CpuBrainState, computeCpuInput, createCpuBrain } from './ai';
import {
  applyHit,
  boxesOverlap,
  checkBlastZone,
  checkProjectileHit,
  consumeRangedSpecialShot,
  coolRangedHeat,
  createFighterRuntime,
  getAttackHitbox,
  getHurtbox,
  isAttackActive,
  respawnFighter,
  tryReflectProjectiles,
} from './combat';
import { FIGHTERS } from './fighters';
import {
  applyStageHazardEffects,
  createStageRuntime,
  stepStageRuntime,
} from './hazards';
import {
  createEmptyGamepadEdgeState,
  createEmptyInput,
  GamepadEdgeState,
  getConnectedGamepads,
  mapGamepadToInput,
  mergeFighterInputs,
} from './gamepad';
import {
  cloneHotkeySettings,
  createDefaultHotkeys,
  HotkeySettings,
  isHotkeyBound,
  readInputFromBindings,
} from './hotkeys';
import { TouchInputBuffer } from './touchInput';
import {
  applyFighterState,
  deserializeProjectiles,
  NetEvent,
  NetEventKind,
  NetInputPayload,
  NetInputTracker,
  NetMatchStatePayload,
  NetMessage,
  serializeFighterState,
  serializeProjectiles,
} from './netcode';
import { ParticlePool } from './particles';
import { computeDynamicCamera, stepFighterPhysics } from './physics';
import { BlastBeamEffect, renderArena } from './renderer';
import { STAGES } from './stages';
import {
  FighterHudSnapshot,
  FighterInputState,
  FighterMatchStats,
  FighterRuntime,
  GameScreenState,
  MatchConfig,
  MatchHudSnapshot,
  MatchResultSnapshot,
  ProjectileRuntime,
  StageRuntime,
  StageSpec,
} from './types';

export interface EngineCallbacks {
  onHudUpdate: (hud: MatchHudSnapshot) => void;
  onMatchEnd: (result: MatchResultSnapshot) => void;
  onScreenStateRequest?: (next: GameScreenState) => void;
  onSendNetMessage?: (msg: NetMessage) => void;
}

const EMPTY_INPUT: FighterInputState = {
  left: false,
  right: false,
  up: false,
  down: false,
  jumpJustPressed: false,
  jumpHeld: false,
  attackJustPressed: false,
  specialJustPressed: false,
  shieldHeld: false,
  dodgeJustPressed: false,
};

export class GameEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private callbacks: EngineCallbacks;
  public readonly audio = new SoundSynth();
  private particles = new ParticlePool();

  private screenState: GameScreenState = 'title';
  private config: MatchConfig;
  private stage: StageSpec;
  private stageRuntime: StageRuntime;
  private fighters: FighterRuntime[] = [];
  private projectiles: ProjectileRuntime[] = [];
  private blastBeams: BlastBeamEffect[] = [];
  private cpuBrains = new Map<number, CpuBrainState>();

  private keysHeld = new Set<string>();
  private keysJustPressed = new Set<string>();
  private hotkeys: HotkeySettings = createDefaultHotkeys();
  public readonly touchInput = new TouchInputBuffer();
  private touchFrameInput: FighterInputState = { ...EMPTY_INPUT };
  private gamepadEdges: [GamepadEdgeState, GamepadEdgeState] = [
    createEmptyGamepadEdgeState(),
    createEmptyGamepadEdgeState(),
  ];
  private gamepadFrameInputs: [FighterInputState, FighterInputState] = [
    { ...EMPTY_INPUT },
    { ...EMPTY_INPUT },
  ];

  private rafId = 0;
  private paceTimerId = 0;
  private destroyed = false;
  private lastTime = 0;
  private worldTime = 0;
  private matchElapsed = 0;
  private countdownTimer = 0;
  private lastCountdownInt = 4;
  private hitstopTimer = 0;
  private trauma = 0;
  private koBannerTimer = 0;
  private koBannerText: string | null = null;
  private matchEndDelayTimer = -1;
  private winnerSlot: number | null = null;
  private nextProjId = 1;
  private lastHudKey = '';

  // Online P2P netcode state
  private remoteInputTrackers = new Map<number, NetInputTracker>();
  private pendingNetEvents: NetEvent[] = [];
  private nextNetEventSeq = 1;
  private netStateSeq = 0;
  private netSyncAccum = 0;
  private lastRemoteStateSeq = 0;
  private lastRemoteEventSeq = 0;
  private guestJumpSeq = 0;
  private guestAttackSeq = 0;
  private guestSpecialSeq = 0;
  private guestDodgeSeq = 0;
  private lastSentInputKey = '';
  private guestInputAccum = 0;

  private camX = 0;
  private camY = 0;
  private camZoom = 1;
  private viewportW = 1280;
  private viewportH = 720;
  private resizeObserver: ResizeObserver | null = null;

  constructor(
    container: HTMLElement,
    initialConfig: MatchConfig,
    callbacks: EngineCallbacks
  ) {
    this.callbacks = callbacks;
    this.config = { ...initialConfig };
    this.stage = STAGES[this.config.stage];
    this.stageRuntime = createStageRuntime(this.stage, Boolean(this.config.chaosMode));

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'block w-full h-full outline-none';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('data-testid', 'game-canvas');
    container.appendChild(this.canvas);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D context');
    this.ctx = ctx;

    this.fighters = this.spawnRoster();
    this.setupResize(container);
    this.bindEvents();
    this.emitHudSnapshot();

    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private spawnRoster(): FighterRuntime[] {
    const ids =
      this.config.fighters && this.config.fighters.length >= 2
        ? this.config.fighters
        : [this.config.p1Fighter, this.config.p2Fighter];

    this.cpuBrains.clear();
    this.remoteInputTrackers.clear();

    return ids.map((fid, slot) => {
      const isCpu = this.config.cpuSlots
        ? Boolean(this.config.cpuSlots[slot])
        : this.config.mode === 'cpu' && slot === 1;
      if (isCpu) {
        this.cpuBrains.set(slot, createCpuBrain());
      }
      this.remoteInputTrackers.set(slot, new NetInputTracker());
      return createFighterRuntime(slot, FIGHTERS[fid], isCpu, this.stage, this.config.stocks);
    });
  }

  private setupResize(container: HTMLElement): void {
    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.viewportW = Math.max(320, rect.width);
      this.viewportH = Math.max(240, rect.height);
      this.canvas.width = Math.round(this.viewportW * dpr);
      this.canvas.height = Math.round(this.viewportH * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    updateSize();
    this.resizeObserver = new ResizeObserver(updateSize);
    this.resizeObserver.observe(container);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (
      this.screenState === 'playing' &&
      (code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        isHotkeyBound(this.hotkeys, this.config.mode, code))
    ) {
      e.preventDefault();
    }

    if (e.repeat) return;
    try {
      this.audio.unlock();
    } catch {
      // Ignore audio context restriction errors
    }

    if (this.screenState === 'playing') {
      const boundToGame = isHotkeyBound(this.hotkeys, this.config.mode, code);
      if (
        code === 'Escape' ||
        e.key === 'Escape' ||
        (!boundToGame && (code === 'KeyP' || e.key === 'p' || e.key === 'P'))
      ) {
        e.preventDefault();
        this.callbacks.onScreenStateRequest?.('paused');
        return;
      }
      if (!boundToGame && code === 'KeyM') {
        this.audio.setMuted(!this.audio.isMuted());
        return;
      }
    }

    if (!this.keysHeld.has(code)) {
      this.keysJustPressed.add(code);
    }
    this.keysHeld.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysHeld.delete(e.code);
  };

  private handleBlur = (): void => {
    this.clearInputs();
  };

  private handleVisibility = (): void => {
    if (document.hidden) {
      this.clearInputs();
    }
  };

  private handlePointerDown = (): void => {
    this.audio.unlock();
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('visibilitychange', this.handleVisibility);
  }

  public destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.rafId);
    if (this.paceTimerId) window.clearTimeout(this.paceTimerId);
    this.resizeObserver?.disconnect();
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.canvas.remove();
  }

  public clearInputs(): void {
    this.keysHeld.clear();
    this.keysJustPressed.clear();
    this.touchInput.clear();
    this.touchFrameInput = createEmptyInput();
    this.gamepadFrameInputs = [createEmptyInput(), createEmptyInput()];
    const pads = getConnectedGamepads();
    this.gamepadEdges = [
      { ...createEmptyGamepadEdgeState(), pause: Boolean(pads[0]?.buttons[9]?.pressed) },
      { ...createEmptyGamepadEdgeState(), pause: Boolean(pads[1]?.buttons[9]?.pressed) },
    ];
  }

  private introFrozen = false;

  public setHotkeys(next: HotkeySettings): void {
    this.hotkeys = cloneHotkeySettings(next);
  }

  private isPausedFreeze(): boolean {
    return (this.screenState === 'paused' || this.introFrozen) && this.config.mode !== 'online';
  }

  public setIntroFrozen(frozen: boolean): void {
    if (this.introFrozen === frozen) return;
    const wasFrozen = this.isPausedFreeze();
    this.introFrozen = frozen;
    const isNowFrozen = this.isPausedFreeze();
    if (wasFrozen && !isNowFrozen && this.screenState === 'playing') {
      this.lastTime = performance.now();
      this.clearInputs();
      this.scheduleNextFrame(0);
    } else if (!wasFrozen && isNowFrozen) {
      this.clearInputs();
      this.renderFrame();
    }
  }

  public setScreenState(next: GameScreenState): void {
    const prev = this.screenState;
    const wasFrozen = prev === 'paused' && this.config.mode !== 'online';
    this.screenState = next;
    if (next === 'playing') {
      this.clearInputs();
      this.canvas.focus();
      if (wasFrozen) {
        this.lastTime = performance.now();
        this.scheduleNextFrame(0);
      }
    } else {
      this.clearInputs();
      if (next === 'paused' && this.config.mode !== 'online') {
        this.renderFrame();
      } else if (wasFrozen) {
        this.lastTime = performance.now();
        this.scheduleNextFrame(0);
      }
    }
  }

  public updatePreviewConfig(config: MatchConfig): void {
    this.config = { ...config };
    this.stage = STAGES[this.config.stage];
    this.stageRuntime = createStageRuntime(this.stage, Boolean(this.config.chaosMode));
    if (this.screenState === 'title') {
      this.fighters = this.spawnRoster();
      this.projectiles = [];
      this.particles.clear();
      this.emitHudSnapshot();
    }
  }

  public startNewMatch(config: MatchConfig, skipCountdown = false): void {
    this.config = { ...config };
    this.stage = STAGES[this.config.stage];
    this.stageRuntime = createStageRuntime(this.stage, Boolean(this.config.chaosMode));
    this.fighters = this.spawnRoster();
    this.projectiles = [];
    this.blastBeams = [];
    this.particles.clear();
    this.matchElapsed = 0;
    this.countdownTimer = skipCountdown ? 0 : 1.5;
    this.lastCountdownInt = skipCountdown ? 0 : 4;
    this.hitstopTimer = 0;
    this.trauma = 0;
    this.koBannerTimer = 0;
    this.koBannerText = null;
    this.matchEndDelayTimer = -1;
    this.winnerSlot = null;

    this.pendingNetEvents = [];
    this.nextNetEventSeq = 1;
    this.netStateSeq = 0;
    this.netSyncAccum = 0;
    this.lastRemoteStateSeq = 0;
    this.lastRemoteEventSeq = 0;
    this.guestJumpSeq = 0;
    this.guestAttackSeq = 0;
    this.guestSpecialSeq = 0;
    this.guestDodgeSeq = 0;
    this.lastSentInputKey = '';
    this.guestInputAccum = 0;

    const wasFrozen = this.isPausedFreeze();
    this.clearInputs();
    this.screenState = 'playing';
    this.canvas.focus();
    this.lastHudKey = '';
    this.emitHudSnapshot();
    if (wasFrozen && !this.isPausedFreeze()) {
      this.lastTime = performance.now();
      this.scheduleNextFrame(0);
    } else if (this.isPausedFreeze()) {
      this.renderFrame();
    }
  }

  public pushRemoteInput(payload: NetInputPayload, slot = 1): void {
    let tracker = this.remoteInputTrackers.get(slot);
    if (!tracker) {
      tracker = new NetInputTracker();
      this.remoteInputTrackers.set(slot, tracker);
    }
    tracker.pushRemote(payload);
  }

  public eliminateRemoteSlot(slot: number): void {
    if (this.config.mode !== 'online' || this.config.onlineRole !== 'host') return;
    const victim = this.fighters[slot];
    if (!victim || victim.stocks <= 0) return;
    victim.stocks = 0;
    victim.respawnTimer = 0;
    victim.damage = 0;

    const alive = this.fighters.filter((f) => f.stocks > 0);
    if (alive.length <= 1 && this.winnerSlot === null) {
      this.winnerSlot = alive[0]?.slot ?? 0;
      this.koBannerText = 'GAME!';
      this.koBannerTimer = 1.45;
      this.matchEndDelayTimer = 0.85;
    } else {
      this.koBannerText = `P${slot + 1} LEFT`;
      this.koBannerTimer = 1.05;
    }
    this.emitHudSnapshot();
    this.broadcastHostState(true);
  }

  public applyRemoteState(payload: NetMatchStatePayload): void {
    if (this.config.mode !== 'online' || this.config.onlineRole !== 'guest') return;
    if (payload.seq <= this.lastRemoteStateSeq) return;
    this.lastRemoteStateSeq = payload.seq;

    const prevCountdown = this.countdownTimer;
    this.matchElapsed = payload.t;
    this.countdownTimer = payload.cd;

    if (this.countdownTimer > 0) {
      const sec = Math.ceil(this.countdownTimer * 2);
      if (sec !== this.lastCountdownInt && sec > 0) {
        this.lastCountdownInt = sec;
        this.audio.playCountdown(false);
      }
    } else if (prevCountdown > 0 && this.countdownTimer === 0) {
      this.audio.playCountdown(true);
    }

    if (payload.banner && payload.banner !== this.koBannerText) {
      this.koBannerTimer = 0.85;
    } else if (!payload.banner && this.koBannerTimer <= 0) {
      this.koBannerText = null;
    }
    if (payload.banner) {
      this.koBannerText = payload.banner;
    }
    this.winnerSlot = payload.win;

    if (this.fighters.length !== payload.f.length) {
      this.fighters = payload.f.map((nf, idx) =>
        createFighterRuntime(idx, FIGHTERS[nf.id], false, this.stage, this.config.stocks)
      );
    }
    for (let i = 0; i < payload.f.length; i++) {
      applyFighterState(this.fighters[i], payload.f[i]);
    }
    this.projectiles = deserializeProjectiles(payload.p);
    stepStageRuntime(this.stageRuntime, this.matchElapsed, {
      hazardsEnabled: this.countdownTimer <= 0,
      chaos: Boolean(this.config.chaosMode),
    });

    for (const ev of payload.ev) {
      if (ev.seq <= this.lastRemoteEventSeq) continue;
      this.lastRemoteEventSeq = ev.seq;
      this.replayNetEvent(ev);
    }

    this.emitHudSnapshot();
  }

  public applyRemoteMatchEnd(result: MatchResultSnapshot): void {
    this.winnerSlot = result.winnerSlot;
    this.audio.playVictory();
    this.emitHudSnapshot();
    this.callbacks.onMatchEnd(result);
  }

  private queueNetEvent(
    kind: NetEventKind,
    x: number,
    y: number,
    extra?: Omit<NetEvent, 'seq' | 'kind' | 'x' | 'y'>
  ): void {
    if (this.config.mode !== 'online' || this.config.onlineRole !== 'host') return;
    this.pendingNetEvents.push({
      seq: this.nextNetEventSeq++,
      kind,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      ...extra,
    });
  }

  private replayNetEvent(ev: NetEvent): void {
    switch (ev.kind) {
      case 'jump':
        this.audio.playJump(false);
        this.particles.spawnDust(ev.x, ev.y, -(ev.dir ?? 1), 4);
        break;
      case 'doubleJump':
        this.audio.playJump(true);
        this.particles.spawnRing(ev.x, ev.y, ev.color ?? '#93C5FD', 8, 130);
        break;
      case 'land':
        this.audio.playLand();
        this.particles.spawnDust(ev.x, ev.y, 0, 5);
        break;
      case 'dodge':
        this.particles.spawnRing(ev.x, ev.y, '#E2E8F0', 10, 140);
        break;
      case 'ledgeGrab':
        this.audio.playLedgeGrab();
        this.particles.spawnRing(ev.x, ev.y, ev.color ?? '#FBBF24', 9, 130);
        this.particles.spawnBurst(ev.x, ev.y, 6, 180, ev.color ?? '#FBBF24', 'spark');
        break;
      case 'swing':
        this.audio.playSwing(Boolean(ev.heavy));
        break;
      case 'hit':
        this.audio.playHit(Boolean(ev.heavy), ev.dir ?? 20);
        this.particles.spawnBurst(
          ev.x,
          ev.y,
          ev.heavy ? 18 : 9,
          ev.heavy ? 480 : 280,
          ev.heavy ? '#FDE047' : '#F8FAFC',
          ev.heavy ? 'star' : 'spark'
        );
        this.particles.spawnRing(
          ev.x,
          ev.y,
          ev.heavy ? '#FB923C' : '#F8FAFC',
          10,
          ev.heavy ? 260 : 140
        );
        this.trauma = Math.min(1, this.trauma + (ev.heavy ? 0.45 : 0.2));
        break;
      case 'shieldBlock':
        this.audio.playShieldBlock(Boolean(ev.flag));
        this.particles.spawnRing(ev.x, ev.y, ev.flag ? '#FACC15' : '#93C5FD', 12, 180);
        if (ev.flag) {
          this.trauma = Math.min(1, this.trauma + 0.55);
        }
        break;
      case 'ko': {
        const victimSlot = Math.max(0, Math.min(this.fighters.length - 1, ev.dir ?? 0));
        const spec = this.fighters[victimSlot]?.spec ?? FIGHTERS.blaze;
        this.triggerKoSpectacle(
          ev.x,
          ev.y,
          ev.angle ?? 0,
          ev.color ?? spec.primaryColor,
          spec.accentColor,
          Boolean(ev.flag)
        );
        break;
      }
      case 'hazardTelegraph':
        this.audio.playHazardTelegraph();
        break;
      case 'hazardErupt': {
        const isWind = Boolean(ev.flag);
        this.audio.playHazardErupt(isWind);
        this.particles.spawnBurst(
          ev.x,
          ev.y,
          14,
          360,
          isWind ? '#67E8F9' : '#FEF08A',
          isWind ? 'spark' : 'star'
        );
        if (!isWind) {
          this.trauma = Math.min(1, this.trauma + 0.28);
        }
        break;
      }
    }
  }

  private pollExternalInputs(): boolean {
    this.touchFrameInput = this.touchInput.consumeFrameInput();
    const pads = getConnectedGamepads();
    let pauseRequested = false;

    if (this.config.mode === 'local') {
      const p1Tap = this.hotkeys.localP1TapJump;
      const p2Tap = this.hotkeys.localP2TapJump;
      const r0 = mapGamepadToInput(pads[0], this.gamepadEdges[0], p1Tap);
      const r1 = mapGamepadToInput(pads[1], this.gamepadEdges[1], p2Tap);
      this.gamepadEdges[0] = r0.nextEdge;
      this.gamepadEdges[1] = r1.nextEdge;
      this.gamepadFrameInputs = [r0.input, r1.input];
      pauseRequested = r0.pauseJustPressed || r1.pauseJustPressed;
    } else {
      const r0 = mapGamepadToInput(pads[0], this.gamepadEdges[0], this.hotkeys.singleTapJump);
      this.gamepadEdges[0] = r0.nextEdge;
      this.gamepadEdges[1] = createEmptyGamepadEdgeState();
      this.gamepadFrameInputs = [r0.input, createEmptyInput()];
      pauseRequested = r0.pauseJustPressed;
    }

    return pauseRequested;
  }

  private readPlayerInput(slot: 0 | 1): FighterInputState {
    if (this.screenState === 'paused') {
      return { ...EMPTY_INPUT };
    }

    if (this.config.mode === 'cpu' || this.config.mode === 'online') {
      const kb = readInputFromBindings(
        this.keysHeld,
        this.keysJustPressed,
        this.hotkeys.singlePrimary,
        this.hotkeys.singleSecondary,
        this.hotkeys.singleTapJump
      );
      return mergeFighterInputs(
        mergeFighterInputs(kb, this.gamepadFrameInputs[0]),
        this.touchFrameInput
      );
    }

    if (slot === 0) {
      const kb1 = readInputFromBindings(
        this.keysHeld,
        this.keysJustPressed,
        this.hotkeys.localP1,
        undefined,
        this.hotkeys.localP1TapJump
      );
      return mergeFighterInputs(
        mergeFighterInputs(kb1, this.gamepadFrameInputs[0]),
        this.touchFrameInput
      );
    }

    const kb2 = readInputFromBindings(
      this.keysHeld,
      this.keysJustPressed,
      this.hotkeys.localP2,
      undefined,
      this.hotkeys.localP2TapJump
    );
    return mergeFighterInputs(kb2, this.gamepadFrameInputs[1]);
  }

  private scheduleNextFrame(renderMs: number): void {
    if (this.destroyed) return;
    if (this.isPausedFreeze()) return;
    if (renderMs > 10) {
      this.paceTimerId = window.setTimeout(() => {
        if (!this.destroyed && !this.isPausedFreeze()) {
          this.rafId = requestAnimationFrame(this.loop);
        }
      }, 32);
    } else {
      this.rafId = requestAnimationFrame(this.loop);
    }
  }

  private loop = (now: number): void => {
    if (this.destroyed) return;
    if (this.isPausedFreeze()) return;
    const frameStart = performance.now();
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    this.worldTime += dt;

    const gamepadPaused = this.pollExternalInputs();
    if (gamepadPaused && this.screenState === 'playing') {
      this.callbacks.onScreenStateRequest?.('paused');
    } else if (this.screenState === 'title') {
      this.stepTitlePreview(dt);
    } else if (
      this.screenState === 'playing' ||
      (this.screenState === 'paused' && this.config.mode === 'online')
    ) {
      this.stepPlaying(dt);
    }

    this.keysJustPressed.clear();
    this.renderFrame();

    const renderMs = performance.now() - frameStart;
    this.scheduleNextFrame(renderMs);
  };

  private stepTitlePreview(dt: number): void {
    const chaos = Boolean(this.config.chaosMode);
    // Gentle world pan + moving platform preview without damaging hazards
    stepStageRuntime(this.stageRuntime, this.worldTime, { hazardsEnabled: false, chaos });
    this.camX = Math.sin(this.worldTime * 0.35) * 70;
    this.camY = -12 + Math.cos(this.worldTime * 0.25) * 14;
    const baseScale = Math.min(this.viewportW / 1180, this.viewportH / 680);
    this.camZoom = baseScale * 1.02;
    this.particles.update(dt);
  }

  private stepGuestPlaying(dt: number): void {
    this.trauma = Math.max(0, this.trauma - 1.9 * dt);
    this.particles.update(dt);
    for (let i = this.blastBeams.length - 1; i >= 0; i--) {
      this.blastBeams[i].life += dt;
      if (this.blastBeams[i].life >= this.blastBeams[i].maxLife) {
        this.blastBeams.splice(i, 1);
      }
    }
    if (this.koBannerTimer > 0) {
      this.koBannerTimer = Math.max(0, this.koBannerTimer - dt);
      if (this.koBannerTimer === 0) this.koBannerText = null;
    }

    // Send local guest input state reliably whenever changed or at 30Hz heartbeat
    const input = this.readPlayerInput(1);
    if (input.jumpJustPressed) this.guestJumpSeq += 1;
    if (input.attackJustPressed) this.guestAttackSeq += 1;
    if (input.specialJustPressed) this.guestSpecialSeq += 1;
    if (input.dodgeJustPressed) this.guestDodgeSeq += 1;

    const payload: NetInputPayload = {
      left: input.left,
      right: input.right,
      up: input.up,
      down: input.down,
      jumpHeld: input.jumpHeld,
      shieldHeld: input.shieldHeld,
      jumpSeq: this.guestJumpSeq,
      attackSeq: this.guestAttackSeq,
      specialSeq: this.guestSpecialSeq,
      dodgeSeq: this.guestDodgeSeq,
    };

    const inputKey = `${payload.left ? 1 : 0}${payload.right ? 1 : 0}${payload.up ? 1 : 0}${payload.down ? 1 : 0}${payload.jumpHeld ? 1 : 0}${payload.shieldHeld ? 1 : 0}:${payload.jumpSeq}:${payload.attackSeq}:${payload.specialSeq}:${payload.dodgeSeq}`;
    this.guestInputAccum += dt;
    if (inputKey !== this.lastSentInputKey || this.guestInputAccum >= 0.033) {
      this.lastSentInputKey = inputKey;
      this.guestInputAccum = 0;
      this.callbacks.onSendNetMessage?.({
        type: 'input',
        slot: this.config.localPlayerSlot ?? 1,
        payload,
      });
    }

    const chaos = Boolean(this.config.chaosMode);
    // Smooth visual interpolation between authoritative host snapshots
    if (this.countdownTimer <= 0) {
      this.matchElapsed += dt;
      stepStageRuntime(this.stageRuntime, this.matchElapsed, { hazardsEnabled: true, chaos });
      for (const f of this.fighters) {
        if (f.stocks <= 0 || f.respawnTimer > 0 || f.ledgeGrab) continue;
        f.x += f.vx * dt * 0.55;
        f.y += f.vy * dt * 0.55;
      }
      for (const p of this.projectiles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
    } else {
      stepStageRuntime(this.stageRuntime, this.matchElapsed, { hazardsEnabled: false, chaos });
    }

    this.updateCamera(dt);
    this.emitHudSnapshot();
  }

  private broadcastHostState(force = false): void {
    if (this.config.mode !== 'online' || this.config.onlineRole !== 'host') return;
    if (!force && this.netSyncAccum < 1 / 30 && this.pendingNetEvents.length === 0) return;
    this.netSyncAccum = 0;
    const ev = this.pendingNetEvents;
    this.pendingNetEvents = [];
    this.callbacks.onSendNetMessage?.({
      type: 'state',
      payload: {
        seq: ++this.netStateSeq,
        t: Math.round(this.matchElapsed * 1000) / 1000,
        cd: Math.round(this.countdownTimer * 1000) / 1000,
        banner: this.koBannerText,
        win: this.winnerSlot,
        f: this.fighters.map((f) => serializeFighterState(f)),
        p: serializeProjectiles(this.projectiles),
        ev,
      },
    });
  }

  private findNearestAliveOpponent(source: FighterRuntime): FighterRuntime {
    let best: FighterRuntime | null = null;
    let bestDist = Infinity;
    for (const candidate of this.fighters) {
      if (candidate.slot === source.slot || candidate.stocks <= 0) continue;
      const dist = Math.hypot(candidate.x - source.x, candidate.y - source.y);
      if (dist < bestDist) {
        bestDist = dist;
        best = candidate;
      }
    }
    if (best) return best;
    return this.fighters.find((f) => f.slot !== source.slot) ?? source;
  }

  private stepPlaying(dt: number): void {
    if (this.config.mode === 'online' && this.config.onlineRole === 'guest') {
      this.stepGuestPlaying(dt);
      return;
    }

    // Trauma decay & particle visual updates always tick in real dt even during hitstop
    this.trauma = Math.max(0, this.trauma - 1.9 * dt);
    this.particles.update(dt);
    for (let i = this.blastBeams.length - 1; i >= 0; i--) {
      this.blastBeams[i].life += dt;
      if (this.blastBeams[i].life >= this.blastBeams[i].maxLife) {
        this.blastBeams.splice(i, 1);
      }
    }

    if (this.koBannerTimer > 0) {
      this.koBannerTimer = Math.max(0, this.koBannerTimer - dt);
      if (this.koBannerTimer === 0) this.koBannerText = null;
    }

    this.netSyncAccum += dt;

    // Countdown before match starts
    if (this.countdownTimer > 0) {
      this.countdownTimer = Math.max(0, this.countdownTimer - dt);
      const sec = Math.ceil(this.countdownTimer * 2);
      if (sec !== this.lastCountdownInt && sec > 0) {
        this.lastCountdownInt = sec;
        this.audio.playCountdown(false);
      }
      if (this.countdownTimer === 0) {
        this.audio.playCountdown(true);
        this.koBannerText = 'FIGHT!';
        this.koBannerTimer = 0.75;
      }
      this.updateCamera(dt);
      this.emitHudSnapshot();
      this.broadcastHostState(this.countdownTimer === 0);
      return;
    }

    // Victory beat delay before showing modal
    if (this.matchEndDelayTimer > 0) {
      this.matchEndDelayTimer = Math.max(0, this.matchEndDelayTimer - dt);
      if (this.matchEndDelayTimer === 0 && this.winnerSlot !== null) {
        this.audio.playVictory();
        this.finalizeMatch(this.winnerSlot);
        return;
      }
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      this.updateCamera(dt);
      this.broadcastHostState();
      return;
    }

    this.matchElapsed += dt;

    // Step dynamic stage platforms & hazards
    const chaos = Boolean(this.config.chaosMode);
    const stageEvents = stepStageRuntime(this.stageRuntime, this.matchElapsed, {
      hazardsEnabled: true,
      chaos,
    });
    if (stageEvents.telegraphStarted) {
      this.audio.playHazardTelegraph();
      this.queueNetEvent('hazardTelegraph', 0, 0);
    }
    if (stageEvents.erupted && this.stageRuntime.hazard) {
      const haz = this.stageRuntime.hazard;
      const isWind = haz.spec.kind === 'storm_updraft';
      const eruptY = isWind ? 80 : haz.spec.yBottom - 16;
      this.audio.playHazardErupt(isWind);
      this.particles.spawnBurst(
        haz.x,
        eruptY,
        chaos ? 20 : 14,
        chaos ? 420 : 360,
        isWind ? '#67E8F9' : '#FEF08A',
        isWind ? 'spark' : 'star'
      );
      if (!isWind) {
        this.trauma = Math.min(1, this.trauma + (chaos ? 0.42 : 0.28));
      }
      this.queueNetEvent('hazardErupt', haz.x, eruptY, { flag: isWind });
    }
    if (stageEvents.stormStrike) {
      this.audio.playHazardErupt(false);
      this.trauma = Math.min(1, this.trauma + 0.38);
      this.particles.spawnBurst(stageEvents.stormStrike.x, 40, 18, 420, '#FACC15', 'star');
      this.queueNetEvent('hazardErupt', stageEvents.stormStrike.x, 40, { flag: false });
    }
    if (stageEvents.meteorImpact) {
      const { x: mx, y: my } = stageEvents.meteorImpact;
      this.audio.playHazardErupt(false);
      this.trauma = Math.min(1, this.trauma + 0.45);
      this.particles.spawnBurst(mx, my - 10, 20, 440, '#FB923C', 'star');
      this.particles.spawnRing(mx, my - 10, '#FEF08A', 24, 300);
      this.queueNetEvent('hazardErupt', mx, my - 10, { flag: false });
    }
    for (const collapsed of stageEvents.collapsedPlatforms) {
      this.particles.spawnDust(collapsed.baseX + collapsed.baseWidth * 0.5, collapsed.baseY, 0, 8);
    }
    for (const reformed of stageEvents.reformedPlatforms) {
      this.particles.spawnRing(
        reformed.baseX + reformed.baseWidth * 0.5,
        reformed.baseY + reformed.height * 0.5,
        '#94A3B8',
        12,
        140
      );
    }

    // Step fighters
    const inputs: FighterInputState[] = this.fighters.map((f) => {
      if (f.isCpu) {
        let brain = this.cpuBrains.get(f.slot);
        if (!brain) {
          brain = createCpuBrain();
          this.cpuBrains.set(f.slot, brain);
        }
        return computeCpuInput(
          f,
          this.findNearestAliveOpponent(f),
          this.stage,
          this.config.difficulty,
          brain,
          dt,
          this.stageRuntime.platforms,
          this.stageRuntime.hazard
        );
      }
      if (this.config.mode === 'online') {
        if (f.slot === 0) return this.readPlayerInput(0);
        return this.remoteInputTrackers.get(f.slot)?.consumeFrameInput() ?? { ...EMPTY_INPUT };
      }
      return this.readPlayerInput(f.slot === 0 ? 0 : 1);
    });

    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (f.stocks <= 0) continue;

      const ev = stepFighterPhysics(f, inputs[i], this.stage, dt, this.stageRuntime.platforms);
      if (ev.jumped) {
        this.audio.playJump(false);
        this.particles.spawnDust(f.x, f.y, -f.facing, 4);
        this.queueNetEvent('jump', f.x, f.y, { dir: f.facing });
      }
      if (ev.doubleJumped) {
        this.audio.playJump(true);
        this.particles.spawnRing(f.x, f.y, f.spec.accentColor, 8, 130);
        this.queueNetEvent('doubleJump', f.x, f.y, { color: f.spec.accentColor });
      }
      if (ev.landed) {
        this.audio.playLand();
        this.particles.spawnDust(f.x, f.y, 0, 5);
        this.queueNetEvent('land', f.x, f.y);
      }
      if (ev.dodged) {
        const dy = f.y - f.spec.height * 0.5;
        this.particles.spawnRing(f.x, dy, '#E2E8F0', 10, 140);
        this.queueNetEvent('dodge', f.x, dy);
      }
      if (ev.grabbedLedge) {
        this.audio.playLedgeGrab();
        this.particles.spawnRing(ev.grabbedLedge.x, ev.grabbedLedge.y, f.spec.accentColor, 9, 130);
        this.particles.spawnBurst(ev.grabbedLedge.x, ev.grabbedLedge.y, 6, 180, f.spec.accentColor, 'spark');
        this.queueNetEvent('ledgeGrab', ev.grabbedLedge.x, ev.grabbedLedge.y, { color: f.spec.accentColor });
      }
      if (ev.startedAttack) {
        const heavy = ev.startedAttack.includes('Special') || ev.startedAttack === 'sideTilt';
        this.audio.playSwing(heavy);
        this.queueNetEvent('swing', f.x, f.y, { heavy });
      }
      if (ev.spawnedProjectile && f.attack) {
        const spec = f.attack.spec;
        const scaled = consumeRangedSpecialShot(f, spec);
        const count = Math.max(1, spec.projectileCount ?? 1);
        const spreadDeg = spec.projectileSpreadDeg ?? 0;
        for (let k = 0; k < count; k++) {
          const offsetAngleRad =
            count > 1 ? (((k - (count - 1) / 2) * spreadDeg) * Math.PI) / 180 : 0;
          const speedMag = scaled.speed;
          const vx = Math.cos(offsetAngleRad) * speedMag * f.facing;
          const vy = scaled.vy + Math.sin(offsetAngleRad) * speedMag;
          this.projectiles.push({
            id: this.nextProjId++,
            ownerSlot: f.slot,
            visual: spec.projectileVisual ?? 'fireball',
            x: f.x + spec.offsetX * f.facing,
            y: f.y + spec.offsetY,
            vx,
            vy,
            gravity: scaled.gravity,
            radius: scaled.radius,
            damage: scaled.damage,
            baseKnockback: scaled.baseKnockback,
            knockbackGrowth: scaled.knockbackGrowth,
            angleDeg: spec.angleDeg,
            color: f.spec.accentColor,
            life: 0,
            maxLife: scaled.maxLife,
            powerScale: scaled.powerScale,
            behavior: spec.projectileBehavior ?? 'standard',
            bouncesLeft: spec.projectileBounces ?? 0,
            originDir: f.facing,
            chillsTarget: spec.chillsTarget,
          });
        }
      }

      if (ev.teleported) {
        const { fromX, fromY, toX, toY } = ev.teleported;
        this.particles.spawnRing(fromX, fromY - 34, '#FACC15', 10, 180);
        this.particles.spawnBurst(fromX, fromY - 34, 8, 220, '#8B5CF6', 'spark');
        this.particles.spawnRing(toX, toY - 34, '#FACC15', 14, 240);
        this.particles.spawnBurst(toX, toY - 34, 10, 280, '#FEF08A', 'spark');
        this.audio.playSwing(true);
      }

      if (ev.spawnedShockwaves) {
        const { x, y } = ev.spawnedShockwaves;
        this.audio.playHit(true, 18);
        this.trauma = Math.min(1, this.trauma + 0.34);
        this.particles.spawnDust(x, y, 0, 10);
        this.particles.spawnRing(x, y - 6, '#FACC15', 14, 240);
        for (const dir of [-1, 1] as const) {
          this.projectiles.push({
            id: this.nextProjId++,
            ownerSlot: f.slot,
            visual: 'shockwave',
            x: x + dir * 24,
            y: y - 14,
            vx: dir * 500,
            vy: 0,
            gravity: 0,
            radius: 17,
            damage: 11,
            baseKnockback: 195,
            knockbackGrowth: 3.4,
            angleDeg: 58,
            color: '#F59E0B',
            life: 0,
            maxLife: 0.65,
            powerScale: 1,
            behavior: 'shockwave',
            originDir: dir,
          });
        }
      }

      // Active-frame special hooks (Cyclone pull & Sky Thunderbolt strike FX)
      if (f.attack && isAttackActive(f.attack)) {
        const spec = f.attack.spec;
        if (spec.pullsTarget) {
          for (const opp of this.fighters) {
            if (opp.slot === f.slot || opp.stocks <= 0 || opp.respawnTimer > 0 || opp.shielding || opp.invulnTimer > 0) {
              continue;
            }
            const dxPull = f.x - opp.x;
            const dyPull = f.y - 42 - (opp.y - opp.spec.height * 0.5);
            const distPull = Math.hypot(dxPull, dyPull);
            if (distPull > 16 && distPull < 150) {
              opp.x += (dxPull / distPull) * 145 * dt;
              opp.y += (dyPull / distPull) * 85 * dt;
            }
          }
        }
        if (spec.skyBolt && !f.attack.specialTriggered) {
          f.attack.specialTriggered = true;
          this.trauma = Math.min(1, this.trauma + 0.24);
          this.particles.spawnBurst(f.x, f.y - 36, 12, 340, '#FACC15', 'star');
          this.particles.spawnRing(f.x, f.y - 12, '#8B5CF6', 14, 240);
        }
      }

      // Chilled status frost sparkles
      if (f.chillTimer > 0 && Math.random() < 0.25) {
        this.particles.spawn(
          'spark',
          f.x + (Math.random() - 0.5) * 28,
          f.y - f.spec.height * 0.5 + (Math.random() - 0.5) * 28,
          (Math.random() - 0.5) * 30,
          18 + Math.random() * 25,
          3.2,
          -1,
          0.28,
          '#BAE6FD',
          0.8
        );
      }

      // Elemental special VFX bursts/trails during active frames
      if (f.attack && isAttackActive(f.attack) && Math.random() < 0.55) {
        const kind = f.attack.kind;
        if (kind === 'upSpecial' || kind === 'sideSpecial' || kind === 'downSpecial') {
          const sparkColor =
            f.spec.id === 'blaze'
              ? '#FB923C'
              : f.spec.id === 'gale'
                ? '#67E8F9'
                : f.spec.id === 'titan'
                  ? '#FACC15'
                  : f.spec.id === 'volt'
                    ? '#FACC15'
                    : '#38BDF8';
          this.particles.spawn(
            f.spec.id === 'titan' && kind === 'sideSpecial' ? 'dust' : 'spark',
            f.x + (Math.random() - 0.5) * 26,
            f.y - f.spec.height * 0.45 + (Math.random() - 0.5) * 22,
            -f.vx * 0.25 + (Math.random() - 0.5) * 80,
            -40 + (Math.random() - 0.5) * 70,
            f.spec.id === 'titan' ? 6 : 4.5,
            -2,
            0.22,
            sparkColor,
            0.9
          );
        }
      }

      // High-percent knockback smoke trail
      if (f.hitstunTimer > 0 && f.smokeTimer <= 0 && f.damage > 75) {
        f.smokeTimer = 0.045;
        this.particles.spawn(
          'smoke',
          f.x,
          f.y - f.spec.height * 0.5,
          (Math.random() - 0.5) * 35,
          (Math.random() - 0.5) * 35,
          9,
          12,
          0.34,
          f.damage > 120 ? '#94A3B8' : '#CBD5E1',
          0.75
        );
      }
    }

    // Melee Hitbox checks & Projectile Reflection
    for (let a = 0; a < this.fighters.length; a++) {
      for (let d = 0; d < this.fighters.length; d++) {
        if (a === d) continue;
        this.resolveMeleePair(this.fighters[a], this.fighters[d]);
      }
    }

    for (const f of this.fighters) {
      if (f.stocks <= 0) continue;
      if (tryReflectProjectiles(f, this.projectiles) > 0) {
        const ry = f.y - f.spec.height * 0.5;
        this.audio.playShieldBlock(false);
        this.particles.spawnRing(f.x, ry, '#67E8F9', 16, 220);
        this.queueNetEvent('shieldBlock', f.x, ry, { flag: false });
      }
    }

    // Step Projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      const prevY = p.y;
      p.life += dt;

      if (p.behavior === 'boomerang') {
        const dir = p.originDir ?? (p.vx >= 0 ? 1 : -1);
        p.vx -= dir * 1150 * dt;
      } else if (p.behavior === 'homing' && p.life < 1.1) {
        let homingTarget: FighterRuntime | null = null;
        let bestHomingDist = Infinity;
        for (const candidate of this.fighters) {
          if (candidate.slot === p.ownerSlot || candidate.stocks <= 0 || candidate.respawnTimer > 0) continue;
          const d = Math.hypot(candidate.x - p.x, candidate.y - candidate.spec.height * 0.5 - p.y);
          if (d < bestHomingDist) {
            bestHomingDist = d;
            homingTarget = candidate;
          }
        }
        if (homingTarget) {
          const tx = homingTarget.x - p.x;
          const ty = homingTarget.y - homingTarget.spec.height * 0.5 - p.y;
          const desiredAngle = Math.atan2(ty, tx);
          const curAngle = Math.atan2(p.vy, p.vx);
          let diff = desiredAngle - curAngle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const maxTurn = 3.1 * dt;
          const nextAngle = curAngle + Math.max(-maxTurn, Math.min(maxTurn, diff));
          const speed = Math.hypot(p.vx, p.vy) || 440;
          p.vx = Math.cos(nextAngle) * speed;
          p.vy = Math.sin(nextAngle) * speed;
        }
      }

      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      // Floor collision for bouncing Fireballs & shattering Boulders
      let shattered = false;
      if ((p.behavior === 'bounce' || p.behavior === 'shatter') && p.vy > 0) {
        for (const plat of this.stageRuntime.platforms) {
          if (!plat.active) continue;
          const withinX = p.x + p.radius * 0.5 > plat.x && p.x - p.radius * 0.5 < plat.x + plat.width;
          if (withinX && prevY <= plat.y + 8 && p.y + p.radius * 0.5 >= plat.y) {
            if (p.behavior === 'bounce' && (p.bouncesLeft ?? 0) > 0) {
              p.y = plat.y - p.radius * 0.5;
              p.vy = -Math.max(250, Math.abs(p.vy) * 0.78);
              p.bouncesLeft = (p.bouncesLeft ?? 1) - 1;
              this.particles.spawnBurst(p.x, plat.y, 5, 160, '#FB923C', 'spark');
            } else if (p.behavior === 'shatter') {
              this.particles.spawnDust(p.x, plat.y, 0, 8);
              this.particles.spawnBurst(p.x, plat.y - 6, 8, 220, '#F59E0B', 'spark');
              this.trauma = Math.min(1, this.trauma + 0.16);
              for (const dir of [-1, 1] as const) {
                this.projectiles.push({
                  id: this.nextProjId++,
                  ownerSlot: p.ownerSlot,
                  visual: 'rockshard',
                  x: p.x + dir * 10,
                  y: plat.y - 10,
                  vx: dir * 260,
                  vy: -380,
                  gravity: 900,
                  radius: 10,
                  damage: 7,
                  baseKnockback: 145,
                  knockbackGrowth: 2.3,
                  angleDeg: 52,
                  color: '#F59E0B',
                  life: 0,
                  maxLife: 0.9,
                  powerScale: p.powerScale ?? 1,
                  behavior: 'shard',
                  originDir: dir,
                });
              }
              shattered = true;
            }
            break;
          }
        }
      }
      if (shattered) {
        this.projectiles.splice(i, 1);
        continue;
      }

      if (p.visual === 'fireball' && Math.random() < 0.45) {
        this.particles.spawn('spark', p.x, p.y, -p.vx * 0.15, -25, 4, -4, 0.18, '#FB923C', 0.85);
      } else if (p.visual === 'shockwave' && Math.random() < 0.6) {
        this.particles.spawn('dust', p.x, p.y + 8, -p.vx * 0.12, -30, 5, 4, 0.2, '#D97706', 0.8);
      }

      const owner = this.fighters[p.ownerSlot];
      if (
        owner &&
        p.behavior === 'boomerang' &&
        p.life > 0.48 &&
        owner.stocks > 0 &&
        Math.hypot(owner.x - p.x, owner.y - owner.spec.height * 0.5 - p.y) < 34
      ) {
        coolRangedHeat(owner, 0.1);
        this.projectiles.splice(i, 1);
        continue;
      }

      let hitTarget = false;
      for (const target of this.fighters) {
        if (target.slot === p.ownerSlot || target.stocks <= 0) continue;
        const res = checkProjectileHit(p, target, owner ?? null);
        if (res && res.connected) {
          if (res.countered) {
            this.particles.spawnRing(target.x, target.y - 34, '#67E8F9', 16, 240);
            this.particles.spawnBurst(target.x, target.y - 34, 12, 260, '#E0F2FE', 'star');
            this.audio.playShieldBlock(false);
          } else {
            this.onHitConnected(res, p.visual === 'boulder' || p.visual === 'shockwave');
          }
          hitTarget = true;
          break;
        }
      }
      if (hitTarget) {
        this.projectiles.splice(i, 1);
        continue;
      }
      if (p.life >= p.maxLife || Math.abs(p.x) > 1000 || p.y > this.stage.blastZones.bottom) {
        this.projectiles.splice(i, 1);
      }
    }

    // Apply Stage Hazard Hits / Updraft Lift
    const hazardHits = applyStageHazardEffects(this.stageRuntime, this.fighters, dt);
    for (const hRes of hazardHits) {
      this.onHitConnected(hRes, true);
    }

    // Check Blast Zone KOs
    for (const f of this.fighters) {
      if (f.stocks <= 0) continue;
      const side = checkBlastZone(f, this.stage);
      if (side) {
        this.handleBlastKo(f, side);
      }
    }

    this.updateCamera(dt);
    this.emitHudSnapshot();
    this.broadcastHostState();
  }

  private resolveMeleePair(attacker: FighterRuntime, defender: FighterRuntime): void {
    if (
      attacker.stocks <= 0 ||
      defender.stocks <= 0 ||
      !attacker.attack ||
      attacker.attack.hasHit ||
      attacker.attack.spec.projectileSpeed ||
      attacker.attack.spec.isCounter
    ) {
      return;
    }
    if (!isAttackActive(attacker.attack)) return;

    const hitbox = getAttackHitbox(attacker, attacker.attack.spec);
    const hurtbox = getHurtbox(defender);
    if (!boxesOverlap(hitbox, hurtbox)) return;

    attacker.attack.hasHit = true;
    const spec = attacker.attack.spec;
    const res = applyHit(
      attacker,
      attacker.slot,
      attacker.facing,
      defender,
      spec.damage,
      spec.baseKnockback,
      spec.knockbackGrowth,
      spec.angleDeg,
      spec.hitstop,
      spec.chillsTarget
    );

    if (res.connected) {
      if (res.countered && defender.attack) {
        const cSpec = defender.attack.spec;
        defender.facing = attacker.x >= defender.x ? 1 : -1;
        this.particles.spawnRing(defender.x, defender.y - 34, '#67E8F9', 18, 280);
        this.particles.spawnBurst(defender.x, defender.y - 34, 14, 340, '#E0F2FE', 'star');
        const counterRes = applyHit(
          defender,
          defender.slot,
          defender.facing,
          attacker,
          cSpec.damage,
          cSpec.baseKnockback,
          cSpec.knockbackGrowth,
          cSpec.angleDeg,
          cSpec.hitstop,
          cSpec.chillsTarget
        );
        if (counterRes.connected) {
          this.onHitConnected(counterRes, true);
        }
        return;
      }

      if (!res.blocked) {
        coolRangedHeat(attacker, 0.18);
      }
      const heavy = spec.damage >= 12 || defender.damage > 95;
      this.onHitConnected(res, heavy);
    }
  }

  private onHitConnected(
    res: ReturnType<typeof applyHit>,
    heavy: boolean
  ): void {
    if (res.blocked) {
      this.audio.playShieldBlock(res.shieldBroken);
      this.particles.spawnRing(res.impactX, res.impactY, res.shieldBroken ? '#FACC15' : '#93C5FD', 12, 180);
      this.hitstopTimer = Math.max(this.hitstopTimer, res.hitstop);
      if (res.shieldBroken) {
        this.trauma = Math.min(1, this.trauma + 0.55);
        this.koBannerText = 'SHIELD BREAK!';
        this.koBannerTimer = 1.0;
      }
      this.queueNetEvent('shieldBlock', res.impactX, res.impactY, { flag: res.shieldBroken });
    } else {
      const pitchMag = Math.round(res.knockbackMagnitude * 0.15);
      this.audio.playHit(heavy, pitchMag);
      this.particles.spawnBurst(
        res.impactX,
        res.impactY,
        heavy ? 18 : 9,
        heavy ? 480 : 280,
        heavy ? '#FDE047' : '#F8FAFC',
        heavy ? 'star' : 'spark'
      );
      this.particles.spawnRing(
        res.impactX,
        res.impactY,
        heavy ? '#FB923C' : '#F8FAFC',
        10,
        heavy ? 260 : 140
      );
      this.hitstopTimer = Math.max(this.hitstopTimer, res.hitstop);
      this.trauma = Math.min(1, this.trauma + (heavy ? 0.45 : 0.2));
      this.queueNetEvent('hit', res.impactX, res.impactY, { heavy, dir: pitchMag });
    }
    this.emitHudSnapshot();
  }

  private handleBlastKo(
    victim: FighterRuntime,
    side: 'left' | 'right' | 'top' | 'bottom'
  ): void {
    victim.stocks = Math.max(0, victim.stocks - 1);
    victim.deaths += 1;

    if (
      victim.lastHitBySlot !== null &&
      victim.lastHitBySlot !== victim.slot &&
      this.fighters[victim.lastHitBySlot]
    ) {
      this.fighters[victim.lastHitBySlot].kos += 1;
    } else if (this.fighters.length === 2 && victim.lastHitBySlot === null) {
      const other = this.fighters[victim.slot === 0 ? 1 : 0];
      if (other) other.kos += 1;
    }

    // Blast beam pointing inward from KO edge
    const angle =
      side === 'left'
        ? 0
        : side === 'right'
          ? Math.PI
          : side === 'top'
            ? Math.PI * 0.5
            : -Math.PI * 0.5;
    const bx = Math.max(this.stage.blastZones.left, Math.min(this.stage.blastZones.right, victim.x));
    const by = Math.max(this.stage.blastZones.top, Math.min(this.stage.blastZones.bottom, victim.y));

    const aliveAfter = this.fighters.filter((f) => f.stocks > 0);
    const isFinal = victim.stocks === 0 && aliveAfter.length <= 1;

    this.triggerKoSpectacle(
      bx,
      by,
      angle,
      victim.spec.primaryColor,
      victim.spec.accentColor,
      isFinal
    );
    this.hitstopTimer = isFinal ? 0.16 : 0.11;
    this.queueNetEvent('ko', bx, by, {
      angle: Math.round(angle * 100) / 100,
      color: victim.spec.primaryColor,
      dir: victim.slot,
      flag: isFinal,
    });

    if (victim.stocks > 0) {
      respawnFighter(victim, this.stage);
      this.koBannerText = 'KO!';
      this.koBannerTimer = 1.05;
    } else if (aliveAfter.length <= 1) {
      this.winnerSlot = aliveAfter[0]?.slot ?? (victim.lastHitBySlot !== null ? victim.lastHitBySlot : 0);
      this.koBannerText = 'GAME!';
      this.koBannerTimer = 1.45;
      this.matchEndDelayTimer = 1.05;
    } else {
      this.koBannerText = `P${victim.slot + 1} OUT!`;
      this.koBannerTimer = 1.05;
    }
    this.emitHudSnapshot();
    this.broadcastHostState(true);
  }

  private triggerKoSpectacle(
    x: number,
    y: number,
    angle: number,
    primaryColor: string,
    accentColor: string,
    isFinal: boolean
  ): void {
    this.blastBeams.push({
      x,
      y,
      angle,
      color: primaryColor,
      accentColor,
      isFinal,
      life: 0,
      maxLife: isFinal ? 0.95 : 0.78,
    });
    this.particles.spawnKoFireworks(x, y, angle, primaryColor, accentColor, isFinal);
    this.audio.playBlastKo(isFinal);
    this.trauma = isFinal ? 1.0 : 0.92;
  }

  private formatSlotLabel(f: FighterRuntime): string {
    if (f.isCpu) return f.slot > 1 ? `CPU${f.slot}` : 'CPU';
    return `P${f.slot + 1}`;
  }

  private finalizeMatch(winnerSlot: number): void {
    const f1 = this.fighters[0];
    const f2 = this.fighters[1] ?? this.fighters[0];
    const winner = this.fighters[winnerSlot] ?? f1;
    const loser = this.fighters.find((f) => f.slot !== winner.slot) ?? f2;

    const allStats: FighterMatchStats[] = this.fighters
      .map((f) => ({
        slot: f.slot,
        label: this.formatSlotLabel(f),
        name: f.spec.name,
        fighterId: f.spec.id,
        kos: f.kos,
        stocksLeft: f.stocks,
        damageDealt: Math.round(f.damageDealt),
        peakDamage: Math.round(f.peakDamage),
        isCpu: f.isCpu,
      }))
      .sort((a, b) => {
        if (a.slot === winnerSlot) return -1;
        if (b.slot === winnerSlot) return 1;
        if (b.stocksLeft !== a.stocksLeft) return b.stocksLeft - a.stocksLeft;
        if (b.kos !== a.kos) return b.kos - a.kos;
        return b.damageDealt - a.damageDealt;
      });

    const result: MatchResultSnapshot = {
      winnerSlot,
      winnerName: `${this.formatSlotLabel(winner)} · ${winner.spec.name}`,
      loserName: `${this.formatSlotLabel(loser)} · ${loser.spec.name}`,
      mode: this.config.mode,
      chaosMode: Boolean(this.config.chaosMode),
      stageName: this.stage.name,
      durationSeconds: Math.round(this.matchElapsed),
      p1Stats: {
        name: f1.spec.name,
        fighterId: f1.spec.id,
        kos: f1.kos,
        stocksLeft: f1.stocks,
        damageDealt: Math.round(f1.damageDealt),
        peakDamage: Math.round(f1.peakDamage),
      },
      p2Stats: {
        name: f2.spec.name,
        fighterId: f2.spec.id,
        kos: f2.kos,
        stocksLeft: f2.stocks,
        damageDealt: Math.round(f2.damageDealt),
        peakDamage: Math.round(f2.peakDamage),
      },
      allStats,
    };

    this.broadcastHostState(true);
    if (this.config.mode === 'online' && this.config.onlineRole === 'host') {
      this.callbacks.onSendNetMessage?.({ type: 'match_end', result });
    }

    this.emitHudSnapshot();
    this.callbacks.onMatchEnd(result);
  }

  private updateCamera(dt: number): void {
    const target = computeDynamicCamera(
      this.fighters,
      this.stage,
      this.viewportW,
      this.viewportH
    );
    const rate = 1 - Math.exp(-7.5 * dt);
    this.camX += (target.x - this.camX) * rate;
    this.camY += (target.y - this.camY) * rate;
    this.camZoom += (target.zoom - this.camZoom) * rate;
  }

  private renderFrame(): void {
    const shakeMag = this.trauma * this.trauma * 18;
    const shakeX = (Math.random() * 2 - 1) * shakeMag;
    const shakeY = (Math.random() * 2 - 1) * shakeMag;

    renderArena(this.ctx, this.viewportW, this.viewportH, {
      stage: this.stage,
      platforms: this.stageRuntime.platforms,
      activeHazard: this.stageRuntime.hazard,
      meteors: this.stageRuntime.meteors,
      chaosMode: Boolean(this.config.chaosMode),
      fighters: this.fighters,
      projectiles: this.projectiles,
      particles: this.particles,
      blastBeams: this.blastBeams,
      camX: this.camX,
      camY: this.camY,
      camZoom: this.camZoom,
      shakeX,
      shakeY,
      worldTime: this.worldTime,
      isTitleTour: this.screenState === 'title',
    });
  }

  private toHudFighter(f: FighterRuntime): FighterHudSnapshot {
    const localSlot = this.config.localPlayerSlot ?? (this.config.onlineRole === 'guest' ? 1 : 0);
    const isLocalControl =
      this.config.mode === 'online' ? f.slot === localSlot : undefined;

    return {
      slot: f.slot,
      id: f.spec.id,
      name: f.spec.name,
      label: this.formatSlotLabel(f),
      isCpu: f.isCpu,
      isLocalControl,
      damage: Math.round(f.damage),
      stocks: f.stocks,
      maxStocks: this.config.stocks,
      shieldRatio: f.shieldHealth / 100,
      hitFlash: f.hitFlashTimer > 0,
      respawning: f.respawnTimer > 0,
      primaryColor: f.spec.primaryColor,
      accentColor: f.spec.accentColor,
    };
  }

  private emitHudSnapshot(): void {
    let countdownText: string | null = null;
    if (this.countdownTimer > 0) {
      const sec = Math.ceil(this.countdownTimer * 2);
      countdownText = sec > 0 ? String(sec) : null;
    }
    const hudFighters = this.fighters.map((f) => this.toHudFighter(f));
    const elapsedSeconds = Math.floor(this.matchElapsed);
    const fightersKey = hudFighters
      .map((f) => `${f.id}:${f.damage}:${f.stocks}:${Math.round(f.shieldRatio * 20)}:${f.isLocalControl ?? ''}`)
      .join('|');
    const hudKey = `${fightersKey}|${elapsedSeconds}|${countdownText ?? ''}|${this.koBannerText ?? ''}|${this.winnerSlot ?? ''}|${Boolean(this.config.chaosMode)}`;
    if (hudKey === this.lastHudKey) return;
    this.lastHudKey = hudKey;

    this.callbacks.onHudUpdate({
      fighters: hudFighters,
      elapsedSeconds,
      countdownText,
      winnerSlot: this.winnerSlot,
      koBannerText: this.koBannerText,
      chaosMode: Boolean(this.config.chaosMode),
    });
  }
}
