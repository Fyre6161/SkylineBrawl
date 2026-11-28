import {
  ActiveHazardState,
  CpuDifficulty,
  FighterInputState,
  FighterRuntime,
  Platform,
  RuntimePlatform,
  StageSpec,
} from './types';

export interface CpuBrainState {
  decisionTimer: number;
  attackCooldown: number;
  shieldTimer: number;
  desiredDir: -1 | 0 | 1;
  usedSideSpecialRecovery?: boolean;
}

export function createCpuBrain(): CpuBrainState {
  return {
    decisionTimer: 0.35,
    attackCooldown: 0.9,
    shieldTimer: 0,
    desiredDir: 0,
    usedSideSpecialRecovery: false,
  };
}

function isPlatActive(p: Platform | RuntimePlatform): boolean {
  return !('active' in p) || p.active;
}

function findNearestSolidPlatform(
  x: number,
  platforms: (Platform | RuntimePlatform)[]
): Platform {
  const solids = platforms.filter((p) => !p.passThrough && isPlatActive(p));
  let best = solids[0] ?? platforms[0];
  let bestDist = Infinity;
  for (const p of solids) {
    const cx = p.x + p.width * 0.5;
    const dist = Math.abs(x - cx);
    if (dist < bestDist) {
      bestDist = dist;
      best = p;
    }
  }
  return best;
}

export function isOverStagePlatform(
  x: number,
  stageOrPlatforms: StageSpec | (Platform | RuntimePlatform)[]
): boolean {
  const platforms = Array.isArray(stageOrPlatforms)
    ? stageOrPlatforms
    : stageOrPlatforms.platforms;
  return platforms.some(
    (p) => !p.passThrough && isPlatActive(p) && x >= p.x + 16 && x <= p.x + p.width - 16
  );
}

export function computeCpuInput(
  cpu: FighterRuntime,
  opponent: FighterRuntime,
  stage: StageSpec,
  difficulty: CpuDifficulty,
  brain: CpuBrainState,
  dt: number,
  platformsOverride?: RuntimePlatform[],
  activeHazard?: ActiveHazardState | null
): FighterInputState {
  const input: FighterInputState = {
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

  if (cpu.respawnTimer > 0) {
    return input;
  }

  // Priority 0: Active Directional Influence (DI) during hitstun to survive heavy knockback
  if (cpu.hitstunTimer > 0) {
    const stageCenterX = (stage.blastZones.left + stage.blastZones.right) * 0.5;
    if (cpu.x < stageCenterX - 30) {
      input.right = true;
    } else if (cpu.x > stageCenterX + 30) {
      input.left = true;
    }
    // DI upward if falling downward or below deck to avoid bottom blast zone
    const mainDeckY = (platformsOverride ?? stage.platforms)[0]?.y ?? 120;
    if (cpu.vy > 40 || cpu.y > mainDeckY + 15) {
      input.up = true;
    } else if (cpu.y < stage.blastZones.top + 140 && cpu.vy < -180) {
      // If launched toward ceiling blast zone, DI downward
      input.down = true;
    }
    return input;
  }

  // Reset side special recovery status when grounded or holding ledge
  if (cpu.grounded || cpu.ledgeGrab) {
    brain.usedSideSpecialRecovery = false;
  }

  // Priority 1: Ledge getup decision when hanging on a ledge
  if (cpu.ledgeGrab) {
    brain.usedSideSpecialRecovery = false;
    if (cpu.ledgeGrab.timer >= 0.18) {
      const distToOpp = Math.abs(opponent.x - cpu.x);
      const oppAtLedge = distToOpp < 120 && Math.abs(opponent.y - cpu.ledgeGrab.ledgeY) < 70;
      const oppAttacking = oppAtLedge && Boolean(opponent.attack);

      if (oppAttacking) {
        // If opponent is charging attack on ledge, roll/climb with invulnerability or jump
        if (Math.random() < 0.6) {
          if (cpu.ledgeGrab.side === -1) input.right = true;
          else input.left = true;
        } else {
          input.jumpJustPressed = true;
          input.jumpHeld = true;
        }
      } else if (oppAtLedge && Math.random() < 0.45) {
        // Opponent is close: Ledge Attack
        input.attackJustPressed = true;
      } else if (opponent.y < cpu.ledgeGrab.ledgeY - 40 || Math.random() < 0.35) {
        input.jumpJustPressed = true;
        input.jumpHeld = true;
      } else {
        if (cpu.ledgeGrab.side === -1) input.right = true;
        else input.left = true;
      }
    }
    return input;
  }

  brain.decisionTimer = Math.max(0, brain.decisionTimer - dt);
  brain.attackCooldown = Math.max(0, brain.attackCooldown - dt);
  brain.shieldTimer = Math.max(0, brain.shieldTimer - dt);

  const reactionCadence = difficulty === 'fierce' ? 0.08 : difficulty === 'standard' ? 0.16 : 0.28;
  const attackCadence = difficulty === 'fierce' ? 0.28 : difficulty === 'standard' ? 0.48 : 0.8;

  const platforms = platformsOverride ?? stage.platforms;
  const nearestSolid = findNearestSolidPlatform(cpu.x, platforms);
  const leftLedgeX = nearestSolid.x;
  const rightLedgeX = nearestSolid.x + nearestSolid.width;

  // Check if CPU is safely positioned over an active platform that it can land on
  const hasSolidLandingBelow = platforms.some(
    (p) => !p.passThrough && isPlatActive(p) && cpu.x >= p.x + 14 && cpu.x <= p.x + p.width - 14 && cpu.y <= p.y + 12
  );
  const hasPassThroughLandingBelow = platforms.some(
    (p) => p.passThrough && isPlatActive(p) && cpu.x >= p.x + 14 && cpu.x <= p.x + p.width - 14 && cpu.y <= p.y + 8
  );
  const isSafeAirborne = (hasSolidLandingBelow || hasPassThroughLandingBelow) && cpu.y <= nearestSolid.y + 12;
  const needsRecovery = !cpu.grounded && !isSafeAirborne;

  // Priority 2: Offstage Recovery toward nearest ledge!
  if (needsRecovery) {
    const isOffLeft = cpu.x < leftLedgeX;
    const isOffRight = cpu.x > rightLedgeX;
    const targetSide: -1 | 1 = isOffLeft
      ? -1
      : isOffRight
        ? 1
        : cpu.x < (leftLedgeX + rightLedgeX) * 0.5
          ? -1
          : 1;
    const targetLedgeX = targetSide === -1 ? leftLedgeX : rightLedgeX;
    const targetLedgeY = nearestSolid.y;

    // Sweetspot where tryGrabLedge snaps: slightly outside the ledge
    const sweetspotX = targetSide === -1 ? leftLedgeX - 18 : rightLedgeX + 18;
    const horizDistToLedge = Math.abs(targetLedgeX - cpu.x);
    const belowDeck = cpu.y > targetLedgeY + 12;

    // Continuous horizontal steering:
    // If below deck, steer toward sweetspotX outside the lip to avoid bumping the underside
    // If at or above deck, steer toward targetLedgeX / stage deck
    if (belowDeck) {
      if (cpu.x < sweetspotX) {
        input.right = true;
      } else {
        input.left = true;
      }
    } else {
      const stageSideX = targetSide === -1 ? targetLedgeX + 35 : targetLedgeX - 35;
      if (cpu.x < stageSideX) {
        input.right = true;
      } else {
        input.left = true;
      }
    }

    // Step A: Far horizontal boost with Side-Special
    if (
      horizDistToLedge > 165 &&
      cpu.y <= targetLedgeY + 65 &&
      cpu.y >= targetLedgeY - 110 &&
      !cpu.attack &&
      !brain.usedSideSpecialRecovery &&
      cpu.jumpsRemaining <= 1
    ) {
      brain.usedSideSpecialRecovery = true;
      input.specialJustPressed = true;
      return input;
    }

    // Step B: Double Jump Execution
    if (cpu.jumpsRemaining > 0 && !cpu.attack) {
      if (belowDeck) {
        // Jump when starting to fall or near jump apex, or immediately if deep down
        if (cpu.vy > -60 || cpu.y > targetLedgeY + 55) {
          input.jumpJustPressed = true;
          input.jumpHeld = true;
          return input;
        }
      } else if (cpu.y > targetLedgeY - 45 && cpu.vy > 140 && horizDistToLedge > 40) {
        // High off-stage but rapidly descending
        input.jumpJustPressed = true;
        input.jumpHeld = true;
        return input;
      }
    }

    // Step C: Up-Special Recovery Execution (The Lifesaver!)
    if (!cpu.upSpecialUsed && !cpu.attack) {
      const canJump = cpu.jumpsRemaining > 0;
      const criticalDepth = cpu.y > targetLedgeY + 130 || cpu.y > stage.blastZones.bottom - 180;

      if (!canJump || criticalDepth) {
        const nearApexOrFalling = cpu.vy >= -45;
        const lowAltitude = cpu.y > targetLedgeY + 28;

        if (nearApexOrFalling || lowAltitude) {
          input.up = true;
          input.specialJustPressed = true;
          if (cpu.x < targetLedgeX) {
            input.right = true;
          } else {
            input.left = true;
          }
          return input;
        }
      }
    }

    // Step D: Directional Air Dodge to ledge as a clutch last-resort save
    if (
      cpu.upSpecialUsed &&
      cpu.jumpsRemaining === 0 &&
      !cpu.attack &&
      cpu.dodgeTimer <= 0 &&
      belowDeck &&
      cpu.y < targetLedgeY + 95 &&
      horizDistToLedge < 105
    ) {
      input.dodgeJustPressed = true;
      input.up = true;
      if (cpu.x < targetLedgeX) input.right = true;
      else input.left = true;
      return input;
    }

    return input;
  }

  // Priority 2: Defensive Shielding if opponent is attacking nearby
  if (brain.shieldTimer > 0) {
    input.shieldHeld = true;
    return input;
  }

  const dx = opponent.x - cpu.x;
  const dy = opponent.y - cpu.y;
  const dist = Math.hypot(dx, dy);

  if (
    cpu.grounded &&
    opponent.attack &&
    dist < 115 &&
    brain.decisionTimer <= 0 &&
    difficulty !== 'chill'
  ) {
    // Frost occasionally reads close attacks with Glacial Counter
    if (
      cpu.spec.id === 'frost' &&
      !cpu.attack &&
      dist < 95 &&
      Math.random() < (difficulty === 'fierce' ? 0.35 : 0.18)
    ) {
      brain.decisionTimer = reactionCadence;
      brain.attackCooldown = attackCadence * 1.3;
      input.down = true;
      input.specialJustPressed = true;
      return input;
    }
    const blockChance = difficulty === 'fierce' ? 0.45 : 0.25;
    if (Math.random() < blockChance) {
      brain.shieldTimer = 0.28;
      brain.decisionTimer = reactionCadence;
      input.shieldHeld = true;
      return input;
    }
  }

  // Priority 3: Positioning toward opponent (while staying safe from ledges)
  if (brain.decisionTimer <= 0) {
    brain.decisionTimer = reactionCadence;
    if (Math.abs(dx) > 58) {
      brain.desiredDir = dx > 0 ? 1 : -1;
    } else {
      brain.desiredDir = 0;
    }
  }

  // Dodge telegraphed Solar Pillar floor hazard when grounded
  if (
    activeHazard &&
    activeHazard.spec.kind === 'solar_pillar' &&
    activeHazard.phase !== 'idle' &&
    Math.abs(cpu.x - activeHazard.x) < activeHazard.spec.width * 0.68
  ) {
    brain.desiredDir = cpu.x >= activeHazard.x ? 1 : -1;
  }

  // Avoid running blind off edge unless chasing cleanly
  const nextEdgeLeft = nearestSolid.x + 28;
  const nextEdgeRight = nearestSolid.x + nearestSolid.width - 28;
  if (cpu.grounded && cpu.x < nextEdgeLeft && brain.desiredDir === -1) {
    brain.desiredDir = 1;
  } else if (cpu.grounded && cpu.x > nextEdgeRight && brain.desiredDir === 1) {
    brain.desiredDir = -1;
  }

  if (brain.desiredDir === -1) input.left = true;
  if (brain.desiredDir === 1) input.right = true;

  // Jump up to pursue aerial or upper-platform opponents
  if (dy < -75 && cpu.grounded && Math.abs(dx) < 220) {
    input.jumpJustPressed = true;
    input.jumpHeld = true;
  } else if (dy > 75 && cpu.grounded && cpu.onPassThrough) {
    input.down = true;
  }

  // Priority 4: Attack Selection
  if (brain.attackCooldown <= 0 && !cpu.attack) {
    // Volt Sky Thunderbolt anti-air when opponent hovers directly above
    if (
      cpu.spec.id === 'volt' &&
      cpu.grounded &&
      dy < -70 &&
      dy > -230 &&
      Math.abs(dx) < 82 &&
      difficulty !== 'chill' &&
      Math.random() < 0.4
    ) {
      input.down = true;
      input.specialJustPressed = true;
      brain.attackCooldown = attackCadence * 1.4;
      return input;
    }

    if (dist < 88) {
      // Close-quarters combat
      if (dy < -42) {
        input.up = true;
        input.attackJustPressed = true;
      } else if (!cpu.grounded && dy > 32) {
        input.down = true;
        input.attackJustPressed = true;
      } else if (
        cpu.spec.id === 'titan' &&
        cpu.grounded &&
        Math.random() < 0.26
      ) {
        input.down = true;
        input.specialJustPressed = true;
      } else if (opponent.damage > 75 || Math.random() < 0.35) {
        if (dx !== 0) {
          input.left = dx < 0;
          input.right = dx > 0;
        }
        input.specialJustPressed = Math.random() < 0.45;
        input.attackJustPressed = !input.specialJustPressed;
      } else {
        if (dx !== 0 && Math.abs(dx) > 48) {
          input.left = dx < 0;
          input.right = dx > 0;
        }
        input.attackJustPressed = true;
      }
      brain.attackCooldown = attackCadence;
    } else if (dist > 180 && dist < 440 && Math.abs(dy) < 55 && cpu.grounded) {
      // Mid/long-range projectile poke
      if (difficulty !== 'chill' || Math.random() < 0.5) {
        input.left = false;
        input.right = false;
        cpu.facing = dx >= 0 ? 1 : -1;
        input.specialJustPressed = true;
        brain.attackCooldown = attackCadence * 1.45;
      }
    }
  }

  return input;
}
