import { applyHit, boxesOverlap, getHurtbox, HitResolution } from './combat';
import {
  ActiveHazardState,
  ChaosMeteorState,
  FighterRuntime,
  RuntimePlatform,
  StageRuntime,
  StageSpec,
} from './types';

export interface StageHazardEvents {
  telegraphStarted: boolean;
  erupted: boolean;
  meteorImpact?: { x: number; y: number } | null;
  stormStrike?: { x: number } | null;
  collapsedPlatforms: RuntimePlatform[];
  reformedPlatforms: RuntimePlatform[];
}

const CHAOS_METEOR_SPOTS = [-250, 160, -70, 260, 20, -175];
const METEOR_INITIAL_DELAY = 3.0;
const METEOR_PERIOD = 4.4;
const METEOR_TELEGRAPH_DUR = 0.85;
const METEOR_FALL_DUR = 0.32;
const METEOR_IMPACT_DUR = 0.25;

export function createStageRuntime(stage: StageSpec, chaosMode = false): StageRuntime {
  const platforms: RuntimePlatform[] = stage.platforms.map((p) => ({
    ...p,
    baseX: p.x,
    baseY: p.y,
    baseWidth: p.width,
    prevX: p.x,
    prevY: p.y,
    dx: 0,
    dy: 0,
    active: true,
    warningRatio: 0,
  }));

  const hazard: ActiveHazardState | null = stage.hazard
    ? {
        spec: stage.hazard,
        phase: 'idle',
        phaseProgress: 0,
        x: stage.hazard.xSpots[0] ?? 0,
        extraX: [],
        spotIndex: 0,
        hitSlots: [],
        stormStrikePhase: 'none',
        stormStrikeHitSlots: [],
      }
    : null;

  return {
    platforms,
    hazard,
    meteors: [],
    cycleTimer: 0,
    chaosMode,
  };
}

export function stepStageRuntime(
  runtime: StageRuntime,
  elapsed: number,
  options?: { hazardsEnabled?: boolean; chaos?: boolean }
): StageHazardEvents {
  const hazardsEnabled = options?.hazardsEnabled ?? true;
  const chaos = options?.chaos ?? runtime.chaosMode;
  runtime.chaosMode = chaos;
  runtime.cycleTimer = elapsed;

  const events: StageHazardEvents = {
    telegraphStarted: false,
    erupted: false,
    meteorImpact: null,
    stormStrike: null,
    collapsedPlatforms: [],
    reformedPlatforms: [],
  };

  for (const plat of runtime.platforms) {
    plat.prevX = plat.x;
    plat.prevY = plat.y;

    const behavior = plat.behavior;
    if (!behavior) {
      plat.dx = 0;
      plat.dy = 0;
      plat.active = true;
      plat.warningRatio = 0;
      continue;
    }

    if (behavior.kind === 'move') {
      const speedMul = chaos ? 1.4 : 1;
      const ampMul = chaos ? 1.18 : 1;
      const t = elapsed * speedMul + (behavior.phase ?? 0);
      const wave = Math.sin((t / behavior.period) * Math.PI * 2);
      plat.x = plat.baseX + behavior.ampX * ampMul * wave;
      plat.y = plat.baseY + behavior.ampY * ampMul * wave;
      plat.width = plat.baseWidth;
      plat.active = true;
      plat.warningRatio = 0;
    } else if (behavior.kind === 'shrink') {
      if (!hazardsEnabled) {
        plat.x = plat.baseX;
        plat.y = plat.baseY;
        plat.width = plat.baseWidth;
        plat.active = true;
        plat.warningRatio = 0;
      } else {
        const wasActive = plat.active;
        const speedMul = chaos ? 1.52 : 1;
        const minW = chaos ? Math.max(24, (behavior.minWidth ?? 40) * 0.65) : (behavior.minWidth ?? 40);
        const cycleT =
          (((elapsed * speedMul + (behavior.phase ?? 0)) % behavior.period) + behavior.period) %
          behavior.period;
        const solidDur = chaos ? behavior.solidDuration * 0.78 : behavior.solidDuration;
        const warnDur = chaos ? behavior.warnDuration * 0.85 : behavior.warnDuration;
        const goneDur = chaos ? behavior.goneDuration * 1.25 : behavior.goneDuration;
        const warnEnd = solidDur + warnDur;
        const goneEnd = Math.min(behavior.period - 0.15, warnEnd + goneDur);
        const centerX = plat.baseX + plat.baseWidth * 0.5;

        if (cycleT < solidDur) {
          plat.width = plat.baseWidth;
          plat.active = true;
          plat.warningRatio = 0;
        } else if (cycleT < warnEnd) {
          const p = (cycleT - solidDur) / Math.max(0.01, warnDur);
          plat.width = plat.baseWidth - (plat.baseWidth - minW) * p;
          plat.active = true;
          plat.warningRatio = p;
        } else if (cycleT < goneEnd) {
          plat.width = 0;
          plat.active = false;
          plat.warningRatio = 0;
        } else {
          const reformDur = Math.max(0.05, behavior.period - goneEnd);
          const p = (cycleT - goneEnd) / reformDur;
          plat.width = minW + (plat.baseWidth - minW) * p;
          plat.active = true;
          plat.warningRatio = 0;
        }

        plat.x = centerX - plat.width * 0.5;
        plat.y = plat.baseY;

        if (wasActive && !plat.active) {
          events.collapsedPlatforms.push(plat);
        } else if (!wasActive && plat.active) {
          events.reformedPlatforms.push(plat);
        }
      }
    }

    plat.dx = plat.x - plat.prevX;
    plat.dy = plat.y - plat.prevY;
  }

  if (runtime.hazard) {
    const haz = runtime.hazard;
    const baseSpec = haz.spec;
    const initialDelay = chaos ? Math.min(2.2, baseSpec.initialDelay * 0.52) : baseSpec.initialDelay;
    const period = chaos ? baseSpec.period * 0.56 : baseSpec.period;
    const telegraphDuration = chaos ? baseSpec.telegraphDuration * 0.74 : baseSpec.telegraphDuration;
    const activeDuration = chaos
      ? baseSpec.kind === 'solar_pillar'
        ? baseSpec.activeDuration * 1.25
        : baseSpec.activeDuration * 1.15
      : baseSpec.activeDuration;
    const prevPhase = haz.phase;
    const prevStormPhase = haz.stormStrikePhase ?? 'none';

    if (!hazardsEnabled || elapsed < initialDelay) {
      haz.phase = 'idle';
      haz.phaseProgress = 0;
      haz.extraX = [];
      haz.hitSlots = [];
      haz.stormStrikePhase = 'none';
      haz.stormStrikeHitSlots = [];
    } else {
      const t = elapsed - initialDelay;
      const cycleIndex = Math.floor(t / period);
      const cycleT = t % period;
      const spots = baseSpec.xSpots;
      const spotIndex = cycleIndex % Math.max(1, spots.length);
      haz.spotIndex = spotIndex;
      haz.x = spots[spotIndex] ?? 0;

      // In Chaos Mode, Solar Pillars erupt at TWO spots simultaneously!
      if (chaos && baseSpec.kind === 'solar_pillar' && spots.length > 1) {
        const secondSpotIdx = (spotIndex + 1 + (cycleIndex % 2)) % spots.length;
        const sx = spots[secondSpotIdx];
        haz.extraX = sx !== undefined && sx !== haz.x ? [sx] : [];
      } else {
        haz.extraX = [];
      }

      if (cycleT < telegraphDuration) {
        haz.phase = 'telegraph';
        haz.phaseProgress = cycleT / Math.max(0.01, telegraphDuration);
        haz.hitSlots = [];
        haz.stormStrikePhase = 'none';
        haz.stormStrikeHitSlots = [];
        if (prevPhase !== 'telegraph') {
          events.telegraphStarted = true;
        }
      } else if (cycleT < telegraphDuration + activeDuration) {
        haz.phase = 'active';
        haz.phaseProgress =
          (cycleT - telegraphDuration) / Math.max(0.01, activeDuration);
        if (prevPhase !== 'active') {
          events.erupted = true;
        }
        if (chaos && baseSpec.kind === 'storm_updraft') {
          if (haz.phaseProgress >= 0.25 && haz.phaseProgress < 0.55) {
            haz.stormStrikePhase = 'telegraph';
            haz.stormStrikeHitSlots = [];
          } else if (haz.phaseProgress >= 0.55 && haz.phaseProgress < 0.84) {
            haz.stormStrikePhase = 'active';
            if (prevStormPhase !== 'active') {
              events.stormStrike = { x: haz.x };
            }
          } else {
            haz.stormStrikePhase = 'none';
          }
        } else {
          haz.stormStrikePhase = 'none';
        }
      } else {
        haz.phase = 'idle';
        haz.phaseProgress = 0;
        haz.hitSlots = [];
        haz.stormStrikePhase = 'none';
        haz.stormStrikeHitSlots = [];
      }
    }
  }

  // Chaos Mode Falling Meteors (deterministic from elapsed time so Host & Guests match identically)
  if (!hazardsEnabled || !chaos || elapsed < METEOR_INITIAL_DELAY) {
    runtime.meteors = [];
  } else {
    const mt = elapsed - METEOR_INITIAL_DELAY;
    const mIdx = Math.floor(mt / METEOR_PERIOD);
    const mCycleT = mt % METEOR_PERIOD;
    const totalMeteorDur = METEOR_TELEGRAPH_DUR + METEOR_FALL_DUR + METEOR_IMPACT_DUR;

    if (mCycleT < totalMeteorDur) {
      const targetX = CHAOS_METEOR_SPOTS[mIdx % CHAOS_METEOR_SPOTS.length];
      const targetY = 120;
      const startY = -380;
      let existing = runtime.meteors[0];
      if (!existing || existing.id !== mIdx + 1) {
        existing = {
          id: mIdx + 1,
          x: targetX,
          targetY,
          y: startY,
          radius: 56,
          phase: 'telegraph',
          phaseProgress: 0,
          hitSlots: [],
        };
        runtime.meteors = [existing];
      }

      const prevPhase = existing.phase;
      if (mCycleT < METEOR_TELEGRAPH_DUR) {
        existing.phase = 'telegraph';
        existing.phaseProgress = mCycleT / METEOR_TELEGRAPH_DUR;
        existing.y = startY;
      } else if (mCycleT < METEOR_TELEGRAPH_DUR + METEOR_FALL_DUR) {
        existing.phase = 'falling';
        const fp = (mCycleT - METEOR_TELEGRAPH_DUR) / METEOR_FALL_DUR;
        existing.phaseProgress = fp;
        existing.y = startY + (targetY - startY) * (fp * fp);
      } else {
        existing.phase = 'impact';
        existing.phaseProgress =
          (mCycleT - METEOR_TELEGRAPH_DUR - METEOR_FALL_DUR) / METEOR_IMPACT_DUR;
        existing.y = targetY;
        if (prevPhase !== 'impact') {
          events.meteorImpact = { x: existing.x, y: targetY };
        }
      }
    } else {
      runtime.meteors = [];
    }
  }

  return events;
}

export function applyStageHazardEffects(
  runtime: StageRuntime,
  fighters: FighterRuntime[],
  dt: number
): HitResolution[] {
  const chaos = runtime.chaosMode;
  const hits: HitResolution[] = [];

  const haz = runtime.hazard;
  if (haz && haz.phase === 'active') {
    const spec = haz.spec;
    const effectiveWidth = chaos ? spec.width * 1.28 : spec.width;
    const activeXs = [haz.x, ...(haz.extraX ?? [])];

    for (const f of fighters) {
      if (f.stocks <= 0 || f.respawnTimer > 0) continue;
      const hurtbox = getHurtbox(f);

      let insideColumn = false;
      let columnCenterX = haz.x;
      for (const hx of activeXs) {
        const hazBox = {
          left: hx - effectiveWidth * 0.5,
          right: hx + effectiveWidth * 0.5,
          top: spec.yTop,
          bottom: spec.yBottom,
        };
        if (boxesOverlap(hazBox, hurtbox)) {
          insideColumn = true;
          columnCenterX = hx;
          break;
        }
      }

      if (!insideColumn) continue;

      if (spec.kind === 'storm_updraft') {
        const lift = (spec.liftAccel ?? 1900) * (chaos ? 1.24 : 1);
        if (!f.grounded && f.invulnTimer <= 0) {
          f.vy = Math.max(chaos ? -540 : -460, f.vy - lift * dt);
          f.upSpecialUsed = false;
        }
        // Chaos Storm Lightning Strike inside the vortex!
        if (chaos && haz.stormStrikePhase === 'active') {
          haz.stormStrikeHitSlots = haz.stormStrikeHitSlots ?? [];
          if (!haz.stormStrikeHitSlots[f.slot]) {
            const pushDir: 1 | -1 = f.x >= columnCenterX ? 1 : -1;
            const res = applyHit(
              null,
              f.lastHitBySlot ?? -1,
              pushDir,
              f,
              15,
              300,
              3.9,
              76,
              0.06
            );
            if (res.connected) {
              haz.stormStrikeHitSlots[f.slot] = true;
              hits.push(res);
            }
          }
        }
      } else {
        if (haz.hitSlots[f.slot]) continue;
        const pushDir: 1 | -1 = f.x >= columnCenterX ? 1 : -1;
        const dmg = chaos ? Math.round(spec.damage * 1.75) : spec.damage;
        const baseKb = chaos ? Math.round(spec.baseKnockback * 1.52) : spec.baseKnockback;
        const kbGrowth = chaos ? Math.round(spec.knockbackGrowth * 1.6 * 10) / 10 : spec.knockbackGrowth;

        const res = applyHit(
          null,
          f.lastHitBySlot ?? -1,
          pushDir,
          f,
          dmg,
          baseKb,
          kbGrowth,
          spec.angleDeg,
          chaos ? 0.07 : 0.05
        );
        if (res.connected) {
          haz.hitSlots[f.slot] = true;
          hits.push(res);
        }
      }
    }
  }

  // Chaos Meteor Impact Effects
  if (chaos) {
    for (const meteor of runtime.meteors) {
      if (meteor.phase !== 'falling' && meteor.phase !== 'impact') continue;
      const blastR = meteor.phase === 'impact' ? meteor.radius * 1.25 : meteor.radius * 0.72;
      const meteorBox = {
        left: meteor.x - blastR,
        right: meteor.x + blastR,
        top: meteor.y - blastR,
        bottom: meteor.y + blastR * 0.65,
      };
      for (const f of fighters) {
        if (f.stocks <= 0 || f.respawnTimer > 0 || meteor.hitSlots[f.slot]) continue;
        if (!boxesOverlap(meteorBox, getHurtbox(f))) continue;
        const pushDir: 1 | -1 = f.x >= meteor.x ? 1 : -1;
        const res = applyHit(
          null,
          f.lastHitBySlot ?? -1,
          pushDir,
          f,
          14,
          290,
          3.9,
          68,
          0.06
        );
        if (res.connected) {
          meteor.hitSlots[f.slot] = true;
          hits.push(res);
        }
      }
    }
  }

  return hits;
}
