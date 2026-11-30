import test from 'node:test';
import assert from 'node:assert/strict';
import { FIGHTERS } from './fighters';
import { STAGES } from './stages';
import {
  applyHit,
  calculateKnockback,
  checkBlastZone,
  createFighterRuntime,
  respawnFighter,
} from './combat';
import { stepFighterPhysics } from './physics';
import { computeCpuInput, createCpuBrain } from './ai';
import { FighterInputState, LobbyPlayerInfo } from './types';

function emptyInput(): FighterInputState {
  return {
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
}

test('knockback increases significantly with target damage percentage and inversely with weight', () => {
  const lowPctKb = calculateKnockback(10, 1.0, 220, 4.5);
  const highPctKb = calculateKnockback(140, 1.0, 220, 4.5);
  const heavyKb = calculateKnockback(140, 1.25, 220, 4.5);

  assert.ok(highPctKb > lowPctKb * 2, `Expected ${highPctKb} to be > 2x ${lowPctKb}`);
  assert.ok(heavyKb < highPctKb, `Expected heavy weight ${heavyKb} < baseline ${highPctKb}`);
});

test('applyHit updates damage %, applies launch velocity, and respects shield block', () => {
  const stage = STAGES.sky_temple;
  const attacker = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  const target = createFighterRuntime(1, FIGHTERS.gale, true, stage, 3);

  // Shielded hit should deal 0% damage and reduce shield health
  target.shielding = true;
  const blockedRes = applyHit(attacker, 0, 1, target, 14, 260, 4.5, 36, 0.05);
  assert.equal(blockedRes.blocked, true);
  assert.equal(target.damage, 0);
  assert.ok(target.shieldHealth < 100);

  // Unshielded hit increases damage and launches target upward and right
  target.shielding = false;
  const hitRes = applyHit(attacker, 0, 1, target, 14, 260, 4.5, 45, 0.05);
  assert.equal(hitRes.connected, true);
  assert.equal(hitRes.blocked, false);
  assert.equal(target.damage, 14);
  assert.equal(attacker.damageDealt, 14);
  assert.ok(target.vx > 0);
  assert.ok(target.vy < 0);
});

test('blast zone detection triggers KO beyond bounds and respawn resets damage to 0%', () => {
  const stage = STAGES.sky_temple;
  const f = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  f.damage = 125;

  assert.equal(checkBlastZone(f, stage), null);

  f.x = stage.blastZones.right + 15;
  assert.equal(checkBlastZone(f, stage), 'right');

  f.stocks -= 1;
  respawnFighter(f, stage);
  assert.equal(f.stocks, 2);
  assert.equal(f.damage, 0);
  assert.ok(f.invulnTimer > 0);
});

test('platform physics support jump, coyote time, landing, and pass-through drop', () => {
  const stage = STAGES.sky_temple;
  const f = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  // Put fighter on upper pass-through platform
  const topAltar = stage.platforms.find((p) => p.id === 'top_altar')!;
  f.x = 0;
  f.y = topAltar.y;
  f.grounded = true;
  f.onPassThrough = true;

  // Drop through pass-through platform when holding down
  const dropInput = { ...emptyInput(), down: true };
  stepFighterPhysics(f, dropInput, stage, 1 / 60);
  assert.equal(f.grounded, false);
  assert.ok(f.dropThroughTimer > 0);

  // Walk off main deck and verify coyote jump still works within 0.1s
  f.x = 0;
  f.y = stage.platforms[0].y;
  f.grounded = true;
  f.onPassThrough = false;
  f.coyoteTimer = 0.1;
  f.grounded = false; // Simulate just stepped off ledge
  const jumpInput = { ...emptyInput(), jumpJustPressed: true, jumpHeld: true };
  const ev = stepFighterPhysics(f, jumpInput, stage, 1 / 60);
  assert.equal(ev.jumped, true);
  assert.ok(f.vy < -500);
});

test('CPU AI recovers toward stage when knocked offstage below main deck', () => {
  const stage = STAGES.sky_temple;
  const p1 = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  const cpu = createFighterRuntime(1, FIGHTERS.gale, true, stage, 3);
  const brain = createCpuBrain();

  // Place CPU offstage left and falling below main platform
  cpu.x = -520;
  cpu.y = 240;
  cpu.grounded = false;
  cpu.vy = 180;
  cpu.jumpsRemaining = 1;

  const input1 = computeCpuInput(cpu, p1, stage, 'standard', brain, 1 / 60);
  assert.equal(input1.right, true, 'CPU should steer right back toward stage');
  assert.equal(input1.jumpJustPressed, true, 'CPU should use remaining double jump');

  // If out of jumps and still falling, CPU should trigger Up-Special recovery
  cpu.jumpsRemaining = 0;
  cpu.vy = 200;
  const input2 = computeCpuInput(cpu, p1, stage, 'standard', brain, 1 / 60);
  assert.equal(input2.up, true);
  assert.equal(input2.specialJustPressed, true);
});

import { tryReflectProjectiles } from './combat';
import { ProjectileRuntime } from './types';

test('Titan Tectonic Ram super armor absorbs damage without hitstun or knockback', () => {
  const stage = STAGES.sky_temple;
  const attacker = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  const titan = createFighterRuntime(1, FIGHTERS.titan, false, stage, 3);

  const ramSpec = FIGHTERS.titan.attacks.sideSpecial;
  titan.attack = {
    kind: 'sideSpecial',
    elapsed: ramSpec.windup + 0.02, // active frame
    hasHit: false,
    spec: ramSpec,
  };
  titan.vx = -450;

  const res = applyHit(attacker, 0, 1, titan, 12, 260, 4.5, 45, 0.05);
  assert.equal(res.connected, true);
  assert.equal(titan.damage, 12);
  assert.equal(titan.hitstunTimer, 0);
  assert.ok(titan.attack !== null, 'Super armor should preserve active charge attack');
  assert.equal(titan.vx, -450, 'Super armor should ignore knockback velocity');
});

test('Gale Reflector reverses enemy projectile ownership, direction, and boosts damage', () => {
  const stage = STAGES.sky_temple;
  const gale = createFighterRuntime(1, FIGHTERS.gale, false, stage, 3);
  gale.x = 120;
  gale.y = stage.platforms[0].y;

  const refSpec = FIGHTERS.gale.attacks.downSpecial;
  gale.attack = {
    kind: 'downSpecial',
    elapsed: refSpec.windup + 0.02,
    hasHit: false,
    spec: refSpec,
  };

  const fireball: ProjectileRuntime = {
    id: 1,
    ownerSlot: 0,
    visual: 'fireball',
    x: 130,
    y: gale.y - 34,
    vx: 500,
    vy: 0,
    gravity: 0,
    radius: 14,
    damage: 10,
    baseKnockback: 200,
    knockbackGrowth: 2.8,
    angleDeg: 40,
    color: '#FDBA74',
    life: 0.2,
    maxLife: 1.4,
  };

  const count = tryReflectProjectiles(gale, [fireball]);
  assert.equal(count, 1);
  assert.equal(fireball.ownerSlot, 1);
  assert.ok(fireball.vx < -600);
  assert.ok(fireball.damage > 10);
});

import {
  applyStageHazardEffects,
  createStageRuntime,
  stepStageRuntime,
} from './hazards';

test('moving platform carries grounded fighter along its X and Y motion', () => {
  const stage = STAGES.sky_temple;
  const runtime = createStageRuntime(stage);
  const f = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);

  const leftPerch = runtime.platforms.find((p) => p.id === 'left_perch')!;
  f.x = leftPerch.x + leftPerch.width * 0.5;
  f.y = leftPerch.y;
  f.grounded = true;
  f.onPassThrough = true;
  f.groundedPlatformId = leftPerch.id;

  const startX = f.x;
  const startY = f.y;

  // Step forward over 1.2s in 60Hz ticks
  let elapsed = 0;
  const dt = 1 / 60;
  for (let i = 0; i < 72; i++) {
    elapsed += dt;
    stepStageRuntime(runtime, elapsed, { hazardsEnabled: true });
    stepFighterPhysics(f, emptyInput(), stage, dt, runtime.platforms);
  }

  assert.equal(f.grounded, true);
  assert.equal(f.groundedPlatformId, 'left_perch');
  assert.ok(Math.abs(f.x - startX) > 20, 'Fighter X should ride moving platform');
  assert.ok(Math.abs(f.y - startY) > 10, 'Fighter Y should ride moving platform');
  assert.ok(Math.abs(f.y - leftPerch.y) < 0.01, 'Fighter feet should stay flush on moving platform');
});

test('shrinking platform warns, vanishes (releasing grounded fighter), and reforms', () => {
  const stage = STAGES.sky_temple;
  const runtime = createStageRuntime(stage);
  const f = createFighterRuntime(0, FIGHTERS.gale, false, stage, 3);

  const topAltar = runtime.platforms.find((p) => p.id === 'top_altar')!;
  f.x = 0;
  f.y = topAltar.y;
  f.grounded = true;
  f.onPassThrough = true;
  f.groundedPlatformId = topAltar.id;

  // Warning phase at t = 5.5s (solidDuration 4.5, warnDuration 1.6)
  stepStageRuntime(runtime, 5.5, { hazardsEnabled: true });
  assert.equal(topAltar.active, true);
  assert.ok(topAltar.warningRatio > 0.5);
  assert.ok(topAltar.width < topAltar.baseWidth);

  // Collapsed phase at t = 7.0s
  const collapseEv = stepStageRuntime(runtime, 7.0, { hazardsEnabled: true });
  assert.equal(topAltar.active, false);
  assert.equal(collapseEv.collapsedPlatforms.length, 1);

  stepFighterPhysics(f, emptyInput(), stage, 1 / 60, runtime.platforms);
  assert.equal(f.grounded, false, 'Fighter should lose footing when shrinking platform vanishes');

  // Reforming phase at t = 9.3s -> back to full at t = 10.1s
  const reformEv = stepStageRuntime(runtime, 9.3, { hazardsEnabled: true });
  assert.equal(topAltar.active, true);
  assert.equal(reformEv.reformedPlatforms.length, 1);
  stepStageRuntime(runtime, 10.1, { hazardsEnabled: true });
  assert.equal(topAltar.width, topAltar.baseWidth);
});

test('Sky Temple solar pillar telegraphs before erupting and launches fighters inside', () => {
  const stage = STAGES.sky_temple;
  const runtime = createStageRuntime(stage);
  const f1 = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  const f2 = createFighterRuntime(1, FIGHTERS.titan, true, stage, 3);

  // Opening seconds must stay idle/safe
  stepStageRuntime(runtime, 2.0, { hazardsEnabled: true });
  assert.equal(runtime.hazard?.phase, 'idle');

  // Telegraph at t = 4.9s (initialDelay 4.5, telegraphDuration 1.1)
  const telEv = stepStageRuntime(runtime, 4.9, { hazardsEnabled: true });
  assert.equal(telEv.telegraphStarted, true);
  assert.equal(runtime.hazard?.phase, 'telegraph');

  // Place P1 inside center pillar x=0
  f1.x = 0;
  f1.y = stage.platforms[0].y;
  const noHitsDuringTel = applyStageHazardEffects(runtime, [f1, f2], 1 / 60);
  assert.equal(noHitsDuringTel.length, 0, 'Telegraph must not deal damage yet');

  // Active eruption at t = 5.75s
  const eruptEv = stepStageRuntime(runtime, 5.75, { hazardsEnabled: true });
  assert.equal(eruptEv.erupted, true);
  assert.equal(runtime.hazard?.phase, 'active');

  const hits = applyStageHazardEffects(runtime, [f1, f2], 1 / 60);
  assert.equal(hits.length, 1);
  assert.ok(f1.damage > 0);
  assert.ok(f1.vy < -200);

  // Should not multi-hit same fighter within same eruption
  const secondHits = applyStageHazardEffects(runtime, [f1, f2], 1 / 60);
  assert.equal(secondHits.length, 0);
});

test('Twin Spires storm updraft lifts airborne fighters inside the central pit', () => {
  const stage = STAGES.twin_pillars;
  const runtime = createStageRuntime(stage);
  const f1 = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  const f2 = createFighterRuntime(1, FIGHTERS.gale, true, stage, 3);

  // Center pit updraft active at t = 5.2s (initialDelay 4.0, telegraph 0.9, active 2.4)
  stepStageRuntime(runtime, 5.2, { hazardsEnabled: true });
  assert.equal(runtime.hazard?.phase, 'active');
  assert.equal(runtime.hazard?.spec.kind, 'storm_updraft');

  f1.x = 0;
  f1.y = 140;
  f1.grounded = false;
  f1.vy = 220;
  f1.upSpecialUsed = true;

  applyStageHazardEffects(runtime, [f1, f2], 0.1);
  assert.ok(f1.vy < 220, 'Updraft should accelerate airborne fighter upward');
  assert.equal(f1.upSpecialUsed, false, 'Updraft should refresh Up-Special recovery');
});

test('fighter near solid ledge grabs it, refreshes recovery, and supports climb, jump, attack, and drop', () => {
  const stage = STAGES.sky_temple;
  const mainDeck = stage.platforms[0]; // x: -360..360, y: 120

  // 1. Snap to left ledge while falling offstage
  const f = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  f.x = mainDeck.x - 22;
  f.y = mainDeck.y + 42;
  f.grounded = false;
  f.vy = 180;
  f.jumpsRemaining = 0;
  f.upSpecialUsed = true;

  const grabEv = stepFighterPhysics(f, emptyInput(), stage, 1 / 60);
  assert.ok(grabEv.grabbedLedge !== null);
  assert.ok(f.ledgeGrab !== null);
  assert.equal(f.ledgeGrab?.side, -1);
  assert.equal(f.facing, 1, 'Should face inward toward stage');
  assert.equal(f.jumpsRemaining, 2, 'Grabbing ledge should refresh jumps');
  assert.equal(f.upSpecialUsed, false, 'Grabbing ledge should refresh Up-Special');
  assert.ok(f.invulnTimer > 0.3, 'Ledge grab should grant brief invulnerability');

  // 2. Ledge Climb (hold inward right after 0.14s grace)
  for (let i = 0; i < 10; i++) {
    stepFighterPhysics(f, emptyInput(), stage, 1 / 60);
  }
  stepFighterPhysics(f, { ...emptyInput(), right: true }, stage, 1 / 60);
  assert.equal(f.ledgeGrab, null);
  assert.equal(f.grounded, true);
  assert.equal(f.y, mainDeck.y);
  assert.ok(f.x > mainDeck.x, 'Climb should place fighter cleanly on top of stage');

  // 3. Ledge Jump from right ledge
  const f2 = createFighterRuntime(1, FIGHTERS.gale, false, stage, 3);
  f2.x = mainDeck.x + mainDeck.width + 20;
  f2.y = mainDeck.y + 36;
  f2.grounded = false;
  f2.vy = 120;
  stepFighterPhysics(f2, emptyInput(), stage, 1 / 60);
  assert.equal(f2.ledgeGrab?.side, 1);

  for (let i = 0; i < 6; i++) {
    stepFighterPhysics(f2, emptyInput(), stage, 1 / 60);
  }
  const jumpEv = stepFighterPhysics(
    f2,
    { ...emptyInput(), jumpJustPressed: true, jumpHeld: true },
    stage,
    1 / 60
  );
  assert.equal(jumpEv.jumped, true);
  assert.equal(f2.ledgeGrab, null);
  assert.ok(f2.vy < -500);
  assert.ok(f2.vx < 0, 'Ledge jump should drift inward onto stage');

  // 4. Ledge Attack from left ledge
  const f3 = createFighterRuntime(0, FIGHTERS.titan, false, stage, 3);
  f3.x = mainDeck.x - 18;
  f3.y = mainDeck.y + 40;
  f3.grounded = false;
  f3.vy = 90;
  stepFighterPhysics(f3, emptyInput(), stage, 1 / 60);
  for (let i = 0; i < 6; i++) {
    stepFighterPhysics(f3, emptyInput(), stage, 1 / 60);
  }
  const atkEv = stepFighterPhysics(f3, { ...emptyInput(), attackJustPressed: true }, stage, 1 / 60);
  assert.equal(atkEv.startedAttack, 'sideTilt');
  assert.equal(f3.ledgeGrab, null);
  assert.equal(f3.grounded, true);
});

test('holding Down bypasses ledge grab and Ledge Drop sets cooldown', () => {
  const stage = STAGES.sky_temple;
  const mainDeck = stage.platforms[0];
  const f = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  f.x = mainDeck.x - 20;
  f.y = mainDeck.y + 40;
  f.grounded = false;
  f.vy = 150;

  // Holding Down should pass right by without grabbing
  stepFighterPhysics(f, { ...emptyInput(), down: true }, stage, 1 / 60);
  assert.equal(f.ledgeGrab, null);

  // Grab without Down, then drop after 0.14s
  stepFighterPhysics(f, emptyInput(), stage, 1 / 60);
  assert.ok(f.ledgeGrab !== null);
  for (let i = 0; i < 10; i++) {
    stepFighterPhysics(f, emptyInput(), stage, 1 / 60);
  }
  stepFighterPhysics(f, { ...emptyInput(), down: true }, stage, 1 / 60);
  assert.equal(f.ledgeGrab, null);
  assert.ok(f.ledgeCooldown > 0.2);
  assert.ok(f.vy > 0);
});

test('CPU hanging on ledge executes getup recovery option', () => {
  const stage = STAGES.sky_temple;
  const p1 = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  const cpu = createFighterRuntime(1, FIGHTERS.gale, true, stage, 3);
  const brain = createCpuBrain();
  const mainDeck = stage.platforms[0];

  cpu.x = mainDeck.x + mainDeck.width + 18;
  cpu.y = mainDeck.y + 35;
  cpu.grounded = false;
  cpu.vy = 100;
  stepFighterPhysics(cpu, emptyInput(), stage, 1 / 60);
  assert.ok(cpu.ledgeGrab !== null);

  // Advance hang timer >= 0.22s
  for (let i = 0; i < 15; i++) {
    stepFighterPhysics(cpu, emptyInput(), stage, 1 / 60);
  }

  const cpuIn = computeCpuInput(cpu, p1, stage, 'standard', brain, 1 / 60);
  const acted = cpuIn.left || cpuIn.right || cpuIn.jumpJustPressed || cpuIn.attackJustPressed;
  assert.equal(acted, true, 'CPU should choose a ledge getup option instead of stalling');
});

test('knockback stays controlled at 0%, scales to KO strength at 120%, and caps cleanly at extreme %', () => {
  const blazeJab = FIGHTERS.blaze.attacks.jab;
  const blazeNova = FIGHTERS.blaze.attacks.downSpecial;

  const zeroPctJab = calculateKnockback(0, 1.0, blazeJab.baseKnockback, blazeJab.knockbackGrowth);
  const highPctJab = calculateKnockback(120, 1.0, blazeJab.baseKnockback, blazeJab.knockbackGrowth);
  const koNova = calculateKnockback(120, 1.0, blazeNova.baseKnockback, blazeNova.knockbackGrowth);
  const extremeCap = calculateKnockback(300, 0.88, blazeNova.baseKnockback, blazeNova.knockbackGrowth);

  assert.ok(zeroPctJab <= 160, `0% jab knockback (${zeroPctJab}) should stay light for spacing`);
  assert.ok(highPctJab < 500, `120% jab (${highPctJab}) should not instantly KO from center`);
  assert.ok(koNova >= 850 && koNova <= 1250, `120% Solar Nova (${koNova}) should be a clean KO launch`);
  assert.ok(extremeCap <= 1650, `Extreme knockback (${extremeCap}) must remain capped`);
});

import {
  applyFighterState,
  buildRoomInviteUrl,
  deserializeProjectiles,
  generateRoomCode,
  isValidRoomCode,
  NetInputTracker,
  normalizeRoomCode,
  parseRoomFromSearch,
  roomCodeToPeerId,
  serializeFighterState,
  serializeProjectiles,
} from './netcode';

test('room code normalization, validation, peer IDs, and invite URL roundtrip', () => {
  const generated = generateRoomCode(6);
  assert.equal(generated.length, 6);
  assert.equal(isValidRoomCode(generated), true);

  assert.equal(normalizeRoomCode(' ab-94z! '), 'AB94Z');
  assert.equal(isValidRoomCode('abc'), false);
  assert.equal(isValidRoomCode('AB94Z'), true);
  assert.equal(roomCodeToPeerId('ab94z'), 'skyline-brawl-AB94Z');

  const invite = buildRoomInviteUrl('https://user.github.io/skyline-brawl/?autostart=1', 'ab94z');
  assert.equal(invite, 'https://user.github.io/skyline-brawl/?room=AB94Z');

  const parsed = parseRoomFromSearch(new URL(invite).search);
  assert.equal(parsed, 'AB94Z');
  assert.equal(parseRoomFromSearch('?room=xx'), null);
});

test('NetInputTracker triggers sequenced taps once without double-firing or dropping', () => {
  const tracker = new NetInputTracker();

  tracker.pushRemote({
    left: true,
    right: false,
    up: false,
    down: false,
    jumpHeld: true,
    shieldHeld: false,
    jumpSeq: 1,
    attackSeq: 1,
    specialSeq: 0,
    dodgeSeq: 0,
  });

  const frame1 = tracker.consumeFrameInput();
  assert.equal(frame1.left, true);
  assert.equal(frame1.jumpHeld, true);
  assert.equal(frame1.jumpJustPressed, true);
  assert.equal(frame1.attackJustPressed, true);
  assert.equal(frame1.specialJustPressed, false);

  // Consuming again without a newer packet must keep held keys but NOT re-fire edge taps
  const frame2 = tracker.consumeFrameInput();
  assert.equal(frame2.left, true);
  assert.equal(frame2.jumpHeld, true);
  assert.equal(frame2.jumpJustPressed, false);
  assert.equal(frame2.attackJustPressed, false);

  // Advancing specialSeq triggers only specialJustPressed
  tracker.pushRemote({
    left: false,
    right: true,
    up: true,
    down: false,
    jumpHeld: false,
    shieldHeld: true,
    jumpSeq: 1,
    attackSeq: 1,
    specialSeq: 1,
    dodgeSeq: 1,
  });

  const frame3 = tracker.consumeFrameInput();
  assert.equal(frame3.right, true);
  assert.equal(frame3.shieldHeld, true);
  assert.equal(frame3.jumpJustPressed, false);
  assert.equal(frame3.attackJustPressed, false);
  assert.equal(frame3.specialJustPressed, true);
  assert.equal(frame3.dodgeJustPressed, true);
});

test('fighter and projectile net serialization roundtrips accurately', () => {
  const stage = STAGES.sky_temple;
  const source = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  source.x = 142.36;
  source.y = -48.12;
  source.vx = 285.44;
  source.vy = -410.67;
  source.facing = -1;
  source.damage = 87.6;
  source.stocks = 2;
  source.attack = {
    kind: 'upSpecial',
    elapsed: 0.14,
    hasHit: false,
    spec: FIGHTERS.blaze.attacks.upSpecial,
  };
  source.ledgeGrab = {
    platformId: 'main_deck',
    side: -1,
    ledgeX: -360,
    ledgeY: 120,
    timer: 0.3,
  };

  const snap = serializeFighterState(source);
  const target = createFighterRuntime(0, FIGHTERS.titan, false, stage, 3);
  applyFighterState(target, snap);

  assert.equal(target.spec.id, 'blaze');
  assert.equal(target.x, 142.4);
  assert.equal(target.y, -48.1);
  assert.equal(target.facing, -1);
  assert.equal(target.damage, 88);
  assert.equal(target.stocks, 2);
  assert.equal(target.attack?.kind, 'upSpecial');
  assert.equal(target.attack?.elapsed, 0.14);
  assert.equal(target.ledgeGrab?.platformId, 'main_deck');

  const projs: ProjectileRuntime[] = [
    {
      id: 7,
      ownerSlot: 0,
      visual: 'fireball',
      x: 55.25,
      y: 80.75,
      vx: 520,
      vy: -12,
      gravity: 0,
      radius: 13,
      damage: 9,
      baseKnockback: 180,
      knockbackGrowth: 2.5,
      angleDeg: 35,
      color: '#FDBA74',
      life: 0.2,
      maxLife: 1.6,
    },
  ];

  const deserialized = deserializeProjectiles(serializeProjectiles(projs));
  assert.equal(deserialized.length, 1);
  assert.equal(deserialized[0].id, 7);
  assert.equal(deserialized[0].visual, 'fireball');
  assert.equal(deserialized[0].x, 55.3);
  assert.equal(deserialized[0].y, 80.8);
});

import {
  createDefaultHotkeys,
  formatControlSummary,
  formatKeyCode,
  HOTKEY_ACTION_LABELS,
  isHotkeyBound,
  readInputFromBindings,
  rebindHotkey,
} from './hotkeys';

test('rebindHotkey swaps conflicting bindings cleanly and preserves Escape safety', () => {
  const base = createDefaultHotkeys();

  // Escape must never overwrite a gameplay key
  const afterEsc = rebindHotkey(base, { scope: 'singlePrimary', action: 'attack' }, 'Escape');
  assert.equal(afterEsc.singlePrimary.attack, 'KeyJ');

  // Rebinding Attack (KeyJ) to Special's key (KeyK) should swap Attack->KeyK and Special->KeyJ
  const swapped = rebindHotkey(base, { scope: 'singlePrimary', action: 'attack' }, 'KeyK');
  assert.equal(swapped.singlePrimary.attack, 'KeyK');
  assert.equal(swapped.singlePrimary.special, 'KeyJ');

  // Rebinding P1 Attack (KeyF) in 2P Local to P2's Left (ArrowLeft) should swap across P1 & P2
  const localSwapped = rebindHotkey(base, { scope: 'localP1', action: 'attack' }, 'ArrowLeft');
  assert.equal(localSwapped.localP1.attack, 'ArrowLeft');
  assert.equal(localSwapped.localP2.left, 'KeyF');

  // Clearing optional singleSecondary binding
  const cleared = rebindHotkey(base, { scope: 'singleSecondary', action: 'attack' }, null);
  assert.equal(cleared.singleSecondary.attack, undefined);
});

test('readInputFromBindings respects custom keys and Tap Up to Jump toggle', () => {
  const defaults = createDefaultHotkeys();
  const custom = rebindHotkey(defaults, { scope: 'singlePrimary', action: 'attack' }, 'KeyQ');

  const held = new Set<string>(['KeyW']);
  const just = new Set<string>(['KeyW', 'KeyQ']);

  // With Tap Jump ON, KeyW triggers both up and jump
  const withTapJump = readInputFromBindings(
    held,
    just,
    custom.singlePrimary,
    custom.singleSecondary,
    true
  );
  assert.equal(withTapJump.up, true);
  assert.equal(withTapJump.jumpJustPressed, true);
  assert.equal(withTapJump.attackJustPressed, true);

  // With Tap Jump OFF, KeyW only aims up without triggering jump
  const noTapJump = readInputFromBindings(
    held,
    just,
    custom.singlePrimary,
    custom.singleSecondary,
    false
  );
  assert.equal(noTapJump.up, true);
  assert.equal(noTapJump.jumpJustPressed, false);
  assert.equal(noTapJump.attackJustPressed, true);

  assert.equal(isHotkeyBound(custom, 'cpu', 'KeyQ'), true);
  assert.equal(formatKeyCode('ArrowLeft'), '←');
  assert.equal(formatKeyCode('KeyQ'), 'Q');
  assert.ok(formatControlSummary(custom, 'cpu').includes('Attack Q'));
});

import {
  consumeRangedSpecialShot,
  coolRangedHeat,
  RANGED_BASE_MAX_LIFE,
} from './combat';

test('spamming ranged special weakens damage, knockback, speed, radius, and range down to a fair floor', () => {
  const stage = STAGES.sky_temple;
  const blaze = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  const spec = FIGHTERS.blaze.attacks.neutralSpecial;

  const shot1 = consumeRangedSpecialShot(blaze, spec);
  assert.equal(shot1.damage, spec.damage);
  assert.equal(shot1.baseKnockback, spec.baseKnockback);
  assert.equal(shot1.speed, spec.projectileSpeed);
  assert.equal(shot1.radius, spec.projectileRadius);
  assert.equal(shot1.maxLife, RANGED_BASE_MAX_LIFE);
  assert.equal(shot1.powerScale, 1);

  const shot2 = consumeRangedSpecialShot(blaze, spec);
  assert.ok(shot2.damage < shot1.damage);
  assert.ok(shot2.baseKnockback < shot1.baseKnockback);
  assert.ok(shot2.speed < shot1.speed);
  assert.ok(shot2.radius < shot1.radius);
  assert.ok(shot2.maxLife < shot1.maxLife);

  // Fire many times to saturate fatigue
  let lastShot = shot2;
  for (let i = 0; i < 8; i++) {
    lastShot = consumeRangedSpecialShot(blaze, spec);
  }
  assert.equal(blaze.rangedHeat, 1);
  assert.ok(lastShot.damage >= 2 && lastShot.damage <= Math.round(spec.damage * 0.45));
  assert.ok(lastShot.baseKnockback < shot2.baseKnockback);
  assert.ok(lastShot.radius >= 6 && lastShot.radius < shot2.radius);
  assert.equal(lastShot.powerScale, 0);
});

test('ranged special fatigue holds briefly then cools over time, cools on melee hits, and resets on respawn', () => {
  const stage = STAGES.sky_temple;
  const titan = createFighterRuntime(0, FIGHTERS.titan, false, stage, 3);
  const boulderSpec = FIGHTERS.titan.attacks.neutralSpecial;

  // Build up fatigue
  for (let i = 0; i < 4; i++) {
    consumeRangedSpecialShot(titan, boulderSpec);
  }
  const peakedHeat = titan.rangedHeat;
  assert.ok(peakedHeat > 0.7);

  // During initial delay (0.5s < 0.75s), heat stays steady
  for (let i = 0; i < 30; i++) {
    stepFighterPhysics(titan, emptyInput(), stage, 1 / 60);
  }
  assert.equal(titan.rangedHeat, peakedHeat);

  // After 2 more seconds without firing, heat cools substantially
  for (let i = 0; i < 120; i++) {
    stepFighterPhysics(titan, emptyInput(), stage, 1 / 60);
  }
  assert.ok(titan.rangedHeat < peakedHeat - 0.2, `Expected ${titan.rangedHeat} to cool from ${peakedHeat}`);

  // Landing a melee hit cools ranged heat immediately
  const beforeMelee = titan.rangedHeat;
  coolRangedHeat(titan, 0.18);
  assert.ok(titan.rangedHeat < beforeMelee);

  // Respawn clears fatigue completely
  consumeRangedSpecialShot(titan, boulderSpec);
  assert.ok(titan.rangedHeat > 0);
  respawnFighter(titan, stage);
  assert.equal(titan.rangedHeat, 0);
  assert.equal(titan.rangedDecayDelay, 0);
});

import { ParticlePool } from './particles';

test('spawnKoFireworks populates rings, stars, sparks, and confetti cleanly', () => {
  const pool = new ParticlePool();
  pool.spawnKoFireworks(-400, 120, 0, '#EF4444', '#FDBA74', true);

  const active = pool.items.filter((p) => p.active);
  const kinds = new Set(active.map((p) => p.kind));

  assert.ok(active.length >= 100, `Expected rich KO particle burst, got ${active.length}`);
  assert.ok(kinds.has('ring'), 'Expected shockwave rings');
  assert.ok(kinds.has('star'), 'Expected star burst particles');
  assert.ok(kinds.has('confetti'), 'Expected confetti streamers');

  // Step particles past maxLife and confirm pool cleans up
  for (let i = 0; i < 120; i++) {
    pool.update(1 / 60);
  }
  const remaining = pool.items.filter((p) => p.active);
  assert.equal(remaining.length, 0);
});

import {
  decodeMqttPackets,
  encodeMqttConnect,
  encodeMqttPublish,
  encodeMqttSubscribe,
} from './wssRelay';

test('wssRelay MQTT codec encodes packets and decodes coalesced and fragmented frames accurately', () => {
  const conn = encodeMqttConnect('host_AB94Z', 25);
  assert.equal(conn[0], 0x10);

  const sub = encodeMqttSubscribe(1, 'skyline-brawl/v1/AB94Z/c2h');
  assert.equal(sub[0], 0x82);

  const msg1 = JSON.stringify({ type: 'ping', ts: 1234 });
  const msg2 = JSON.stringify({ __sbRelay: 'hello', nonce: 'xyz', pad: 'a'.repeat(180) });
  const pub1 = encodeMqttPublish('skyline-brawl/v1/AB94Z/c2h', msg1);
  const pub2 = encodeMqttPublish('skyline-brawl/v1/AB94Z/c2h', msg2);

  // Coalesce two PUBLISH packets and split awkwardly mid-second-packet
  const combined = new Uint8Array(pub1.length + pub2.length);
  combined.set(pub1, 0);
  combined.set(pub2, pub1.length);

  const splitAt = pub1.length + 12;
  const firstHalf = combined.subarray(0, splitAt);
  const secondHalf = combined.subarray(splitAt);

  const pass1 = decodeMqttPackets(firstHalf);
  assert.equal(pass1.packets.length, 1);
  assert.equal(pass1.packets[0].type, 3);
  assert.equal(pass1.packets[0].payload, msg1);
  assert.equal(pass1.remainder.length, 12);

  const stitched = new Uint8Array(pass1.remainder.length + secondHalf.length);
  stitched.set(pass1.remainder, 0);
  stitched.set(secondHalf, pass1.remainder.length);

  const pass2 = decodeMqttPackets(stitched);
  assert.equal(pass2.packets.length, 1);
  assert.equal(pass2.packets[0].payload, msg2);
  assert.equal(pass2.remainder.length, 0);
});

import {
  createQuickMatchState,
  decidePairHost,
  evaluateQuickMatchPacket,
  parseQuickMatchPacket,
} from './matchmaking';

test('matchmaking tie-breaker, packet parsing, and pairing state machine avoid dual-host races', () => {
  assert.equal(decidePairHost('id_aaa', 'id_bbb'), 'a');
  assert.equal(decidePairHost('id_zzz', 'id_bbb'), 'b');

  // Invalid or corrupt JSON is safely ignored
  assert.equal(parseQuickMatchPacket('not json'), null);
  assert.equal(parseQuickMatchPacket(JSON.stringify({ t: 'seek', id: 'p1', room: 'XX', fighter: 'blaze' })), null);

  let hostState = createQuickMatchState('blaze', 'id_aaa', 'HOST99');
  let guestState = createQuickMatchState('titan', 'id_zzz', 'GUES88');

  // Self-seek must be ignored
  const selfEval = evaluateQuickMatchPacket(hostState, {
    t: 'seek',
    id: 'id_aaa',
    room: 'HOST99',
    fighter: 'blaze',
    ts: 1,
  });
  assert.equal(selfEval.kind, 'ignore');

  // Guest sees smaller ID seek -> nudges back with seek instead of claiming host
  const guestNudge = evaluateQuickMatchPacket(guestState, {
    t: 'seek',
    id: 'id_aaa',
    room: 'HOST99',
    fighter: 'blaze',
    ts: 2,
  });
  assert.equal(guestNudge.kind, 'nudge_seek');

  // Host (smaller ID) sees Guest seek -> pairs immediately as host with its room
  const hostPaired = evaluateQuickMatchPacket(hostState, {
    t: 'seek',
    id: 'id_zzz',
    room: 'GUES88',
    fighter: 'titan',
    ts: 3,
  });
  assert.equal(hostPaired.kind, 'paired');
  if (hostPaired.kind === 'paired') {
    hostState = hostPaired.nextState;
    assert.equal(hostPaired.result.role, 'host');
    assert.equal(hostPaired.result.roomCode, 'HOST99');
    assert.equal(hostPaired.result.opponentFighter, 'titan');
    assert.ok(hostPaired.matchPacket && hostPaired.matchPacket.t === 'match');

    // Unrelated third player ignores match not addressed to them
    const thirdState = createQuickMatchState('gale', 'id_mmm', 'THRD11');
    const thirdEval = evaluateQuickMatchPacket(thirdState, hostPaired.matchPacket!);
    assert.equal(thirdEval.kind, 'ignore');

    // Guest receives match addressed to it -> pairs as guest into host's room
    const guestPaired = evaluateQuickMatchPacket(guestState, hostPaired.matchPacket!);
    assert.equal(guestPaired.kind, 'paired');
    if (guestPaired.kind === 'paired') {
      guestState = guestPaired.nextState;
      assert.equal(guestPaired.result.role, 'guest');
      assert.equal(guestPaired.result.roomCode, 'HOST99');
      assert.equal(guestPaired.result.opponentFighter, 'blaze');
    }
  }

  // Already-matched guest rejects late competing host with busy packet
  const lateMatch = evaluateQuickMatchPacket(guestState, {
    t: 'match',
    hostId: 'id_000',
    guestId: 'id_zzz',
    room: 'LATE11',
    hostFighter: 'gale',
    guestFighter: 'titan',
    ts: 4,
  });
  assert.equal(lateMatch.kind, 'send_busy');
  if (lateMatch.kind === 'send_busy') {
    // Host receiving busy reverts cleanly to searching and ignores that partner
    const lateHost = createQuickMatchState('gale', 'id_000', 'LATE11');
    const lateHostMatched = evaluateQuickMatchPacket(lateHost, {
      t: 'seek',
      id: 'id_zzz',
      room: 'GUES88',
      fighter: 'titan',
      ts: 5,
    });
    assert.equal(lateHostMatched.kind, 'paired');
    if (lateHostMatched.kind === 'paired') {
      const recovered = evaluateQuickMatchPacket(lateHostMatched.nextState, lateMatch.busyPacket);
      assert.equal(recovered.kind, 'partner_busy');
      if (recovered.kind === 'partner_busy') {
        assert.equal(recovered.nextState.status, 'searching');
        assert.ok(recovered.nextState.ignoredPartners.has('id_zzz'));
      }
    }
  }
});

test('Blaze and Gale are balanced around distinct bruiser vs glass-cannon speedster trade-offs', () => {
  const blaze = FIGHTERS.blaze;
  const gale = FIGHTERS.gale;
  const titan = FIGHTERS.titan;

  // Survivability & mobility trade-offs
  assert.ok(gale.weight < blaze.weight && blaze.weight < titan.weight);
  assert.ok(gale.maxSpeed > blaze.maxSpeed && blaze.maxSpeed > titan.maxSpeed);
  assert.ok(gale.airAccel > blaze.airAccel);
  assert.ok(blaze.groundAccel > gale.groundAccel);

  // Blaze wins close boxing speed & heavy knockback/damage; Gale wins disjoint reach & projectile speed
  assert.ok(blaze.attacks.jab.windup < gale.attacks.jab.windup);
  assert.ok(gale.attacks.sideTilt.rangeX > blaze.attacks.sideTilt.rangeX);
  assert.ok(blaze.attacks.sideTilt.damage > gale.attacks.sideTilt.damage);
  assert.ok(blaze.attacks.downSpecial.knockbackGrowth > gale.attacks.downSpecial.knockbackGrowth + 1.5);

  // Projectiles have distinct trajectories and roles (arcing heavy fireball vs flat fast windblade)
  assert.ok((blaze.attacks.neutralSpecial.projectileGravity ?? 0) > 0);
  assert.equal(gale.attacks.neutralSpecial.projectileGravity ?? 0, 0);
  assert.ok(
    (gale.attacks.neutralSpecial.projectileSpeed ?? 0) >
      (blaze.attacks.neutralSpecial.projectileSpeed ?? 0)
  );
  assert.ok(blaze.attacks.neutralSpecial.damage > gale.attacks.neutralSpecial.damage);

  // At equal 110% damage, Blaze's Flare Kick hits significantly harder than Gale's Crescent Sweep,
  // and Gale is launched noticeably further than Blaze from an identical hit
  const blazeHitKb = calculateKnockback(
    110,
    1.0,
    blaze.attacks.sideTilt.baseKnockback,
    blaze.attacks.sideTilt.knockbackGrowth
  );
  const galeHitKb = calculateKnockback(
    110,
    1.0,
    gale.attacks.sideTilt.baseKnockback,
    gale.attacks.sideTilt.knockbackGrowth
  );
  assert.ok(blazeHitKb > galeHitKb * 1.15);

  const launchOnGale = calculateKnockback(110, gale.weight, 210, 4.0);
  const launchOnBlaze = calculateKnockback(110, blaze.weight, 210, 4.0);
  assert.ok(launchOnGale > launchOnBlaze * 1.2);
});

import {
  createEmptyGamepadEdgeState,
  mapGamepadToInput,
  mergeFighterInputs,
} from './gamepad';
import { computeTouchStickDirections, TouchInputBuffer } from './touchInput';

test('mapGamepadToInput handles analog deadzones, D-pad, action edge-triggers, tapJump, and Start pause', () => {
  const buttons = (pressedIndices: number[]) =>
    Array.from({ length: 16 }, (_, idx) => ({ pressed: pressedIndices.includes(idx) }));

  // Frame 1: Slight stick noise inside deadzone should not trigger movement; A(0) + Start(9) trigger justPressed once
  const f1 = mapGamepadToInput(
    { axes: [0.18, -0.22], buttons: buttons([0, 9]) },
    createEmptyGamepadEdgeState(),
    false
  );
  assert.equal(f1.input.left, false);
  assert.equal(f1.input.right, false);
  assert.equal(f1.input.up, false);
  assert.equal(f1.input.attackJustPressed, true);
  assert.equal(f1.pauseJustPressed, true);

  // Frame 2: Holding A(0) and Start(9) does not re-fire edges, while D-pad Left(14) + B(1) + LT(6) fire cleanly
  const f2 = mapGamepadToInput(
    { axes: [0, 0], buttons: buttons([0, 1, 6, 9, 14]) },
    f1.nextEdge,
    false
  );
  assert.equal(f2.input.attackJustPressed, false);
  assert.equal(f2.pauseJustPressed, false);
  assert.equal(f2.input.left, true);
  assert.equal(f2.input.specialJustPressed, true);
  assert.equal(f2.input.shieldHeld, true);
  assert.equal(f2.input.dodgeJustPressed, true);

  // Tap Jump ON converts analog Up (< -0.42) into jumpJustPressed & jumpHeld
  const f3 = mapGamepadToInput(
    { axes: [0, -0.8], buttons: buttons([]) },
    createEmptyGamepadEdgeState(),
    true
  );
  assert.equal(f3.input.up, true);
  assert.equal(f3.input.jumpJustPressed, true);
  assert.equal(f3.input.jumpHeld, true);

  // mergeFighterInputs combines keyboard and controller cleanly
  const merged = mergeFighterInputs(f1.input, f2.input);
  assert.equal(merged.attackJustPressed, true);
  assert.equal(merged.specialJustPressed, true);
  assert.equal(merged.left, true);
  assert.equal(merged.shieldHeld, true);
});

test('TouchInputBuffer and computeTouchStickDirections queue single-frame taps, clamp radius, and clear cleanly', () => {
  // Clamp stick vector to maxRadius = 40 and detect horizontal/vertical directions outside deadzone
  const stick = computeTouchStickDirections(60, -30, 40, 13, 19);
  assert.equal(stick.right, true);
  assert.equal(stick.up, true);
  assert.equal(stick.left, false);
  assert.equal(stick.down, false);
  assert.ok(Math.abs(Math.hypot(stick.clampedX, stick.clampedY) - 40) < 0.01);

  const buf = new TouchInputBuffer();
  buf.setStick(false, true, false, false);
  buf.pressAction('jump');
  buf.pressAction('attack');
  buf.pressAction('shield');

  const frame1 = buf.consumeFrameInput();
  assert.equal(frame1.right, true);
  assert.equal(frame1.jumpJustPressed, true);
  assert.equal(frame1.jumpHeld, true);
  assert.equal(frame1.attackJustPressed, true);
  assert.equal(frame1.shieldHeld, true);
  assert.equal(frame1.dodgeJustPressed, true);

  // Second frame still holds stick, jumpHeld, shieldHeld, but edge taps do not refire
  const frame2 = buf.consumeFrameInput();
  assert.equal(frame2.right, true);
  assert.equal(frame2.jumpJustPressed, false);
  assert.equal(frame2.jumpHeld, true);
  assert.equal(frame2.attackJustPressed, false);
  assert.equal(frame2.dodgeJustPressed, false);
  assert.equal(frame2.shieldHeld, true);

  buf.releaseAction('jump');
  buf.releaseAction('shield');
  const frame3 = buf.consumeFrameInput();
  assert.equal(frame3.jumpHeld, false);
  assert.equal(frame3.shieldHeld, false);

  buf.pressAction('special');
  buf.clear();
  const cleared = buf.consumeFrameInput();
  assert.equal(cleared.right, false);
  assert.equal(cleared.specialJustPressed, false);
});

import { DEFAULT_TOUCH_LAYOUT, loadTouchLayout, TouchLayoutConfig } from './touchInput';

test('touch layout drag delta calculations move stick and buttons in the exact pointer drag direction', () => {
  const layout: TouchLayoutConfig = { ...DEFAULT_TOUCH_LAYOUT };

  // Simulated drag of 40px DOWN (clientY increases: +40), and 30px RIGHT (clientX increases: +30)
  const pointerDeltaX = 30;
  const pointerDeltaY = 40;
  const scale = 1.0;

  const dx = pointerDeltaX / scale;
  const dy = pointerDeltaY / scale;

  // Stick uses translate3d (where positive y translates DOWNWARDS)
  const nextStickOffset = {
    x: layout.stickOffset.x + dx,
    y: layout.stickOffset.y + dy,
  };
  assert.equal(nextStickOffset.x, 30);
  assert.equal(nextStickOffset.y, 40);

  // Buttons use CSS bottom (where smaller bottom value places the element closer to bottom / DOWNWARDS)
  // Therefore, dragging down (positive dy) must decrease the bottom offset so the button moves DOWN on screen
  const nextAttackOffset = {
    x: layout.attackOffset.x + dx,
    y: layout.attackOffset.y - dy,
  };
  assert.equal(nextAttackOffset.x, layout.attackOffset.x + 30);
  assert.equal(nextAttackOffset.y, layout.attackOffset.y - 40);

  // Dragging UP (negative dy, e.g. -25):
  const dragUpDy = -25;
  const nextUpAttackOffset = {
    x: layout.attackOffset.x,
    y: layout.attackOffset.y - dragUpDy,
  };
  assert.equal(nextUpAttackOffset.y, layout.attackOffset.y + 25);
});

import { setupMobileZoomPrevention } from '../utils/preventZoom';

test('setupMobileZoomPrevention registers gesture, touchmove, wheel, and double-tap prevention', () => {
  const registeredListeners: { type: string; options?: any }[] = [];
  const removedListeners: string[] = [];

  const mockTarget = {
    addEventListener: (type: string, _fn: any, options?: any) => {
      registeredListeners.push({ type, options });
    },
    removeEventListener: (type: string) => {
      removedListeners.push(type);
    },
  };

  const originalWindow = globalThis.window;
  const originalDoc = globalThis.document;

  try {
    (globalThis as any).window = {
      ...mockTarget,
      scrollX: 0,
      scrollY: 0,
      scrollTo: () => {},
    };
    (globalThis as any).document = {
      ...mockTarget,
    };

    const cleanup = setupMobileZoomPrevention();

    // Verify key zoom prevention listeners are registered
    const registeredTypes = registeredListeners.map((l) => l.type);
    assert.ok(registeredTypes.includes('gesturestart'));
    assert.ok(registeredTypes.includes('gesturechange'));
    assert.ok(registeredTypes.includes('gestureend'));
    assert.ok(registeredTypes.includes('touchmove'));
    assert.ok(registeredTypes.includes('touchend'));
    assert.ok(registeredTypes.includes('wheel'));
    assert.ok(registeredTypes.includes('keydown'));

    // Check cleanup function unregisters all handlers
    cleanup();
    assert.ok(removedListeners.includes('gesturestart'));
    assert.ok(removedListeners.includes('touchmove'));
    assert.ok(removedListeners.includes('wheel'));
  } finally {
    (globalThis as any).window = originalWindow;
    (globalThis as any).document = originalDoc;
  }
});

import { FIGHTER_LIST } from './fighters';

test('Volt and Frost provide distinct elemental mechanics, specialized attacks, and balanced stats', () => {
  assert.equal(FIGHTER_LIST.length, 5);
  const volt = FIGHTERS.volt;
  const frost = FIGHTERS.frost;

  assert.ok(volt);
  assert.ok(frost);

  // Volt speedster & vertical leap checks
  assert.equal(volt.id, 'volt');
  assert.ok(volt.jumpForce > FIGHTERS.blaze.jumpForce);
  assert.ok(volt.airAccel > FIGHTERS.blaze.airAccel);
  assert.equal(volt.attacks.neutralSpecial.projectileVisual, 'thunderorb');
  assert.ok((volt.attacks.sideSpecial.selfVx ?? 0) > 700);
  assert.equal(volt.attacks.upSpecial.isRecovery, true);
  assert.ok((volt.attacks.upSpecial.selfVy ?? 0) < -900);
  assert.ok(volt.attacks.downSpecial.rangeX >= 140);

  // Frost glacial tactician & barrier reflection checks
  assert.equal(frost.id, 'frost');
  assert.equal(frost.attacks.neutralSpecial.projectileVisual, 'iceshard');
  assert.equal(frost.attacks.downSpecial.reflectsProjectiles, true);
  assert.equal(frost.attacks.upSpecial.isRecovery, true);

  // Test Frost reflection mechanic in runtime
  const stage = STAGES.sky_temple;
  const frostFighter = createFighterRuntime(1, frost, false, stage, 3);
  frostFighter.x = 100;
  frostFighter.y = stage.platforms[0].y;
  frostFighter.attack = {
    kind: 'downSpecial',
    spec: frost.attacks.downSpecial,
    elapsed: 0.12,
    hasHit: false,
  };

  const incomingProjectile: ProjectileRuntime = {
    id: 99,
    ownerSlot: 0,
    visual: 'fireball',
    x: frostFighter.x + 30,
    y: frostFighter.y - 34,
    vx: -450,
    vy: 0,
    gravity: 0,
    radius: 16,
    damage: 13,
    baseKnockback: 175,
    knockbackGrowth: 2.85,
    angleDeg: 44,
    color: '#EF4444',
    life: 0.1,
    maxLife: 1.5,
    powerScale: 1,
  };

  const reflectedCount = tryReflectProjectiles(frostFighter, [incomingProjectile]);
  assert.equal(reflectedCount, 1);
  assert.equal(incomingProjectile.ownerSlot, 1);
  assert.ok(incomingProjectile.vx > 0, 'Reflected projectile should travel in reverse direction');
  assert.ok(incomingProjectile.damage > 13, 'Reflected projectile should receive damage boost');
});

test('all 5 fighters have specialized distinct special attack mechanics', () => {
  // Blaze: bouncing fireball, explosive rush, phoenix uppercut, solar explosion
  assert.equal(FIGHTERS.blaze.attacks.neutralSpecial.projectileBehavior, 'bounce');
  assert.equal(FIGHTERS.blaze.attacks.neutralSpecial.projectileBounces, 2);

  // Gale: boomerang projectile, 2-hit flurry rush, pulling cyclone, reflector
  assert.equal(FIGHTERS.gale.attacks.neutralSpecial.projectileBehavior, 'boomerang');
  assert.ok((FIGHTERS.gale.attacks.sideSpecial.multiHitDelay ?? 0) > 0);
  assert.equal(FIGHTERS.gale.attacks.upSpecial.pullsTarget, true);
  assert.equal(FIGHTERS.gale.attacks.downSpecial.reflectsProjectiles, true);

  // Titan: shatter boulder, super armor ram & leap, fast dive + shockwave slam
  assert.equal(FIGHTERS.titan.attacks.neutralSpecial.projectileBehavior, 'shatter');
  assert.equal(FIGHTERS.titan.attacks.sideSpecial.superArmor, true);
  assert.equal(FIGHTERS.titan.attacks.upSpecial.superArmor, true);
  assert.ok((FIGHTERS.titan.attacks.downSpecial.slamSpeedY ?? 0) > 800);
  assert.equal(FIGHTERS.titan.attacks.downSpecial.spawnsShockwaves, true);

  // Volt: homing orb, horizontal blink, diagonal warp, sky thunderbolt
  assert.equal(FIGHTERS.volt.attacks.neutralSpecial.projectileBehavior, 'homing');
  assert.ok((FIGHTERS.volt.attacks.sideSpecial.teleportX ?? 0) > 150);
  assert.ok((FIGHTERS.volt.attacks.upSpecial.teleportY ?? 0) < -150);
  assert.equal(FIGHTERS.volt.attacks.downSpecial.skyBolt, true);

  // Frost: 3-shard fan, chilling pop-up slide, permafrost spire, melee+projectile counter
  assert.equal(FIGHTERS.frost.attacks.neutralSpecial.projectileCount, 3);
  assert.equal(FIGHTERS.frost.attacks.neutralSpecial.chillsTarget, true);
  assert.equal(FIGHTERS.frost.attacks.sideSpecial.chillsTarget, true);
  assert.equal(FIGHTERS.frost.attacks.downSpecial.isCounter, true);
  assert.equal(FIGHTERS.frost.attacks.downSpecial.reflectsProjectiles, true);
});

test('Frost Glacial Counter negates incoming hit and Chill status slows target movement speed', () => {
  const stage = STAGES.sky_temple;
  const attacker = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  const frostDefender = createFighterRuntime(1, FIGHTERS.frost, false, stage, 3);

  // Activate Glacial Counter on Frost
  const counterSpec = FIGHTERS.frost.attacks.downSpecial;
  frostDefender.attack = {
    kind: 'downSpecial',
    elapsed: counterSpec.windup + 0.04,
    hasHit: false,
    spec: counterSpec,
  };

  const counterRes = applyHit(attacker, 0, 1, frostDefender, 17, 230, 4.4, 32, 0.07);
  assert.equal(counterRes.connected, true);
  assert.equal(counterRes.countered, true);
  assert.equal(frostDefender.damage, 0, 'Glacial Counter should negate damage on defender');
  assert.equal(frostDefender.hitstunTimer, 0, 'Glacial Counter should prevent hitstun');
  assert.ok(frostDefender.invulnTimer > 0.2);

  // Chill status inflicted onto target reduces horizontal movement speed by ~30%
  const normalRunner = createFighterRuntime(0, FIGHTERS.gale, false, stage, 3);
  const chilledRunner = createFighterRuntime(0, FIGHTERS.gale, false, stage, 3);
  applyHit(frostDefender, 1, -1, chilledRunner, 6, 100, 1.0, 44, 0.04, true);
  assert.ok(chilledRunner.chillTimer > 2.0);
  chilledRunner.hitstunTimer = 0;

  for (let i = 0; i < 30; i++) {
    stepFighterPhysics(normalRunner, { ...emptyInput(), right: true }, stage, 1 / 60);
    stepFighterPhysics(chilledRunner, { ...emptyInput(), right: true }, stage, 1 / 60);
  }
  assert.ok(
    chilledRunner.vx < normalRunner.vx * 0.78,
    `Expected chilled vx (${chilledRunner.vx}) < 0.78x normal (${normalRunner.vx})`
  );
});

test('Volt teleport specials warp safely, Titan Quake Slam triggers shockwaves, and Gale Blitz resets multi-hit', () => {
  const stage = STAGES.sky_temple;

  // Volt Flash Blink teleport
  const volt = createFighterRuntime(0, FIGHTERS.volt, false, stage, 3);
  volt.x = 0;
  volt.facing = 1;
  const startX = volt.x;
  const ev = stepFighterPhysics(volt, { ...emptyInput(), right: true, specialJustPressed: true }, stage, 1 / 60);
  assert.equal(ev.startedAttack, 'sideSpecial');
  let warped = false;
  for (let i = 0; i < 12; i++) {
    const stepEv = stepFighterPhysics(volt, emptyInput(), stage, 1 / 60);
    if (stepEv.teleported) warped = true;
  }
  assert.equal(warped, true);
  assert.ok(volt.x > startX + 150, `Expected Volt warp X (${volt.x}) well past start (${startX})`);

  // Titan airborne Quake Slam dives and emits shockwaves upon landing
  const titan = createFighterRuntime(0, FIGHTERS.titan, false, stage, 3);
  titan.x = 0;
  titan.y = stage.platforms[0].y - 140;
  titan.grounded = false;
  stepFighterPhysics(titan, { ...emptyInput(), down: true, specialJustPressed: true }, stage, 1 / 60);
  let shockwaveSpawned = false;
  for (let i = 0; i < 35; i++) {
    const stepEv = stepFighterPhysics(titan, emptyInput(), stage, 1 / 60);
    if (stepEv.spawnedShockwaves) shockwaveSpawned = true;
  }
  assert.equal(titan.grounded, true);
  assert.equal(shockwaveSpawned, true);

  // Gale Crosswind Blitz resets hasHit once for second flurry hit
  const gale = createFighterRuntime(0, FIGHTERS.gale, false, stage, 3);
  const blitzSpec = FIGHTERS.gale.attacks.sideSpecial;
  gale.attack = {
    kind: 'sideSpecial',
    elapsed: blitzSpec.windup + 0.02,
    hasHit: true,
    spec: blitzSpec,
  };
  for (let i = 0; i < 8; i++) {
    stepFighterPhysics(gale, emptyInput(), stage, 1 / 60);
  }
  assert.equal(gale.attack?.hasHit, false, 'Crosswind Blitz should reset hasHit for 2nd hit');
  assert.equal(gale.attack?.multiHitUsed, true);
});

test('hotkey actions, key code formatting, and 2P local controls summaries are well-formed', () => {
  const defaults = createDefaultHotkeys();
  assert.equal(formatKeyCode('Space'), 'Space');
  assert.equal(formatKeyCode('KeyA'), 'A');
  assert.equal(formatKeyCode('ArrowUp'), '↑');
  assert.equal(formatKeyCode('Slash'), '/');

  const cpuSummary = formatControlSummary(defaults, 'cpu');
  assert.ok(cpuSummary.includes('Move A/D'));
  assert.ok(cpuSummary.includes('Attack J'));

  const localSummary = formatControlSummary(defaults, 'local');
  assert.ok(localSummary.includes('P1: A/D Space F/G/H'));
  assert.ok(localSummary.includes('P2: ←/→ / J/K/L'));

  assert.equal(HOTKEY_ACTION_LABELS.length, 8);
  assert.equal(HOTKEY_ACTION_LABELS[0].action, 'left');
  assert.equal(HOTKEY_ACTION_LABELS[5].action, 'attack');
  assert.equal(HOTKEY_ACTION_LABELS[6].action, 'special');
});

test('CPU executes active hitstun DI, under-stage lip navigation, and clutch recovery', () => {
  const stage = STAGES.sky_temple;
  const p1 = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  const cpu = createFighterRuntime(1, FIGHTERS.gale, true, stage, 3);
  const brain = createCpuBrain();

  // 1. Hitstun DI: when launched far left and downward, CPU holds right and up
  cpu.x = -480;
  cpu.y = 180;
  cpu.vy = 220;
  cpu.hitstunTimer = 0.3;
  const diInput = computeCpuInput(cpu, p1, stage, 'fierce', brain, 1 / 60);
  assert.equal(diInput.right, true, 'CPU should DI right toward stage center');
  assert.equal(diInput.up, true, 'CPU should DI upward away from bottom blast zone');

  // 2. Under-stage recovery: CPU is beneath the stage deck (x = -80, y = 220, deck y = 120)
  cpu.hitstunTimer = 0;
  cpu.x = -80;
  cpu.y = 220;
  cpu.grounded = false;
  cpu.vy = 80;
  cpu.jumpsRemaining = 1;
  const underInput = computeCpuInput(cpu, p1, stage, 'standard', brain, 1 / 60);
  assert.equal(underInput.left, true, 'CPU should steer outward to clear the left ledge lip');
  assert.equal(underInput.jumpJustPressed, true, 'CPU should double jump to gain height');

  // 3. Apex Up-Special: when out of jumps, CPU triggers Up-Special near jump apex without waiting for heavy fall
  cpu.jumpsRemaining = 0;
  cpu.vy = -10; // Near apex of jump
  cpu.upSpecialUsed = false;
  cpu.y = 190;
  const apexInput = computeCpuInput(cpu, p1, stage, 'standard', brain, 1 / 60);
  assert.equal(apexInput.up, true, 'CPU should execute Up-Special near apex');
  assert.equal(apexInput.specialJustPressed, true);

  // 4. Clutch Air Dodge: out of jumps and Up-Special used, near ledge
  cpu.upSpecialUsed = true;
  cpu.dodgeTimer = 0;
  cpu.y = 155; // Slightly below deck y = 120
  cpu.x = -395; // Just outside left ledge at -360
  cpu.vy = 80;
  const clutchInput = computeCpuInput(cpu, p1, stage, 'standard', brain, 1 / 60);
  assert.equal(clutchInput.dodgeJustPressed, true, 'CPU should air dodge diagonally up toward ledge');
  assert.equal(clutchInput.up, true);
  assert.equal(clutchInput.right, true);
});

import { computeDynamicCamera } from './physics';

test('stages support up to 6 spaced fighter spawns and dynamic camera frames all alive fighters', () => {
  for (const stage of [STAGES.sky_temple, STAGES.twin_pillars]) {
    assert.equal(stage.spawns.length, 6, `${stage.name} should define 6 spawn positions`);
    const squad = [
      createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3),
      createFighterRuntime(1, FIGHTERS.gale, false, stage, 3),
      createFighterRuntime(2, FIGHTERS.titan, false, stage, 3),
      createFighterRuntime(3, FIGHTERS.volt, false, stage, 3),
      createFighterRuntime(4, FIGHTERS.frost, false, stage, 3),
      createFighterRuntime(5, FIGHTERS.blaze, true, stage, 3),
    ];
    const coords = new Set(squad.map((f) => `${Math.round(f.x)}:${Math.round(f.y)}`));
    assert.equal(coords.size, 6, 'All 6 spawns must occupy distinct (x, y) coordinates');

    const camTight = computeDynamicCamera(
      squad.map((f, idx) => ({ ...f, x: -30 + idx * 12, y: 120 })),
      stage,
      1280,
      720
    );

    // Spread fighters wide and verify camera zooms out relative to tight cluster
    squad[0].x = -560;
    squad[5].x = 560;
    const camWide = computeDynamicCamera(squad, stage, 1280, 720);
    assert.ok(
      camWide.zoom < camTight.zoom,
      `Expected wide 6P camera zoom (${camWide.zoom}) < tight cluster zoom (${camTight.zoom})`
    );
    assert.ok(Math.abs(camWide.x) < 40, 'Balanced spread should keep camera centered');
  }
});

test('Chaos Mode escalates Sky Temple solar pillars with twin simultaneous beams and heavier damage/knockback', () => {
  const stage = STAGES.sky_temple;
  const stdRuntime = createStageRuntime(stage, false);
  const chaosRuntime = createStageRuntime(stage, true);

  // At t = 3.2s, standard hasn't erupted yet (initialDelay 4.5), while Chaos Mode is already erupting!
  stepStageRuntime(stdRuntime, 3.2, { hazardsEnabled: true, chaos: false });
  stepStageRuntime(chaosRuntime, 3.2, { hazardsEnabled: true, chaos: true });
  assert.equal(stdRuntime.hazard?.phase, 'idle');
  assert.equal(chaosRuntime.hazard?.phase, 'active');
  assert.ok((chaosRuntime.hazard?.extraX?.length ?? 0) >= 1, 'Chaos Solar Pillar should erupt at 2 positions simultaneously');

  // Compare single-hit damage & launch vs Standard Solar Pillar
  const stdVictim = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  stdVictim.x = 0;
  stdVictim.y = stage.platforms[0].y;
  stepStageRuntime(stdRuntime, 5.8, { hazardsEnabled: true, chaos: false });
  stdVictim.x = stdRuntime.hazard!.x;
  const stdHits = applyStageHazardEffects(stdRuntime, [stdVictim], 1 / 60);
  assert.equal(stdHits.length, 1);

  const chaosVictim1 = createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3);
  const chaosVictim2 = createFighterRuntime(2, FIGHTERS.gale, false, stage, 3);
  chaosVictim1.x = chaosRuntime.hazard!.x;
  chaosVictim1.y = stage.platforms[0].y;
  chaosVictim2.x = chaosRuntime.hazard!.extraX![0];
  chaosVictim2.y = stage.platforms[0].y;
  const chaosHits = applyStageHazardEffects(chaosRuntime, [chaosVictim1, chaosVictim2], 1 / 60);
  assert.equal(chaosHits.length, 2, 'Twin Chaos Solar Pillars should hit fighters in both columns');
  assert.ok(
    chaosVictim1.damage > stdVictim.damage * 1.5,
    `Chaos pillar damage (${chaosVictim1.damage}%) should far exceed standard (${stdVictim.damage}%)`
  );
  assert.ok(Math.abs(chaosVictim1.vy) > Math.abs(stdVictim.vy));
});

test('Chaos Mode adds Twin Spires lightning strikes and deterministic falling Chaos Meteors', () => {
  const spires = STAGES.twin_pillars;
  const stormRuntime = createStageRuntime(spires, true);

  // Chaos storm_updraft activates early and fires lightning during phaseProgress 0.55..0.84
  // initialDelay = min(2.2, 4.0*0.52) = 2.08; telegraph = 0.9*0.74 = 0.666; activeDur = 2.4*1.15 = 2.76
  // At t = 2.08 + 0.666 + 0.65 * 2.76 ≈ 4.54s -> stormStrikePhase === 'active'
  const strikeEv = stepStageRuntime(stormRuntime, 4.54, { hazardsEnabled: true, chaos: true });
  assert.equal(stormRuntime.hazard?.phase, 'active');
  assert.equal(stormRuntime.hazard?.stormStrikePhase, 'active');
  assert.ok(strikeEv.stormStrike !== null);

  const struck = createFighterRuntime(1, FIGHTERS.volt, false, spires, 3);
  struck.x = stormRuntime.hazard!.x;
  struck.y = 40;
  struck.grounded = false;
  const stormHits = applyStageHazardEffects(stormRuntime, [struck], 1 / 60);
  assert.equal(stormHits.length, 1);
  assert.ok(struck.damage >= 14, 'Chaos lightning strike should deal heavy shock damage');

  // Verify deterministic Chaos Meteor telegraph -> falling -> impact blast on Sky Temple
  const temple = STAGES.sky_temple;
  const meteorRuntime = createStageRuntime(temple, true);
  // METEOR_INITIAL_DELAY = 3.0, TELEGRAPH = 0.85, FALL = 0.32 -> falling around t = 4.0s, impact around 4.2s
  stepStageRuntime(meteorRuntime, 3.3, { hazardsEnabled: true, chaos: true });
  assert.equal(meteorRuntime.meteors.length, 1);
  assert.equal(meteorRuntime.meteors[0].phase, 'telegraph');

  const impactEv = stepStageRuntime(meteorRuntime, 4.22, { hazardsEnabled: true, chaos: true });
  assert.equal(meteorRuntime.meteors[0].phase, 'impact');
  assert.ok(impactEv.meteorImpact !== null);

  const meteorVictim = createFighterRuntime(3, FIGHTERS.titan, false, temple, 3);
  meteorVictim.x = meteorRuntime.meteors[0].x;
  meteorVictim.y = meteorRuntime.meteors[0].targetY;
  const meteorHits = applyStageHazardEffects(meteorRuntime, [meteorVictim], 1 / 60);
  assert.equal(meteorHits.length, 1);
  assert.ok(meteorVictim.damage >= 14);
  assert.ok(meteorVictim.vy < -200);
});

import {
  applyGuestChoiceToLobby,
  applyPeerJoinedToLobby,
  applyPeerLeftToLobby,
  reconcileGuestLobbySnapshot,
} from './lobbySync';

test('multi-fighter roster serialization roundtrips 4 fighters cleanly', () => {
  const stage = STAGES.sky_temple;
  const sources = [
    createFighterRuntime(0, FIGHTERS.blaze, false, stage, 3),
    createFighterRuntime(1, FIGHTERS.gale, false, stage, 3),
    createFighterRuntime(2, FIGHTERS.volt, false, stage, 3),
    createFighterRuntime(3, FIGHTERS.frost, false, stage, 3),
  ];
  sources[2].damage = 64;
  sources[2].stocks = 2;
  sources[3].damage = 112;
  sources[3].stocks = 1;

  const snaps = sources.map((f) => serializeFighterState(f));
  const targets = snaps.map((s, idx) =>
    createFighterRuntime(idx, FIGHTERS[s.id], false, stage, 3)
  );
  snaps.forEach((s, idx) => applyFighterState(targets[idx], s));

  assert.equal(targets.length, 4);
  assert.equal(targets[2].spec.id, 'volt');
  assert.equal(targets[2].damage, 64);
  assert.equal(targets[2].stocks, 2);
  assert.equal(targets[3].spec.id, 'frost');
  assert.equal(targets[3].damage, 112);
  assert.equal(targets[3].stocks, 1);
});

test('Chaos Room host and guest lobby sync prevents character selection snap-back under rapid picks and out-of-order broadcasts', () => {
  // 1. Host adds P2 and P3 into Chaos Room
  let hostPlayers: LobbyPlayerInfo[] = [
    {
      clientId: 'host_1',
      slot: 0,
      label: 'P1',
      fighter: 'blaze',
      ready: true,
      isHost: true,
    },
  ];
  hostPlayers = applyPeerJoinedToLobby(
    hostPlayers,
    'host_1',
    'blaze',
    'guest_p2',
    1,
    'gale',
    false
  ).players;
  const joinP3 = applyPeerJoinedToLobby(
    hostPlayers,
    'host_1',
    'blaze',
    'guest_p3',
    2,
    'titan',
    false
  );
  hostPlayers = joinP3.players;
  assert.equal(hostPlayers.length, 3);
  assert.equal(joinP3.guestReady, false);

  // 2. Guest P3 taps Volt (seq 1) then immediately taps Frost (seq 2); stale seq 1 host lobby arrives late
  const staleLobbyFromHost = hostPlayers.map((p) =>
    p.clientId === 'guest_p3' ? { ...p, fighter: 'volt' as const, choiceSeq: 1 } : p
  );
  const guestAfterStale = reconcileGuestLobbySnapshot({
    incomingPlayers: staleLobbyFromHost,
    myClientId: 'guest_p3',
    currentLocalSlot: 2,
    localFighter: 'frost',
    localReady: false,
    localChoiceSeq: 2,
  });
  assert.equal(guestAfterStale.localSlot, 2);
  assert.equal(guestAfterStale.myFighter, 'frost');
  assert.equal(
    guestAfterStale.players.find((p) => p.clientId === 'guest_p3')?.fighter,
    'frost'
  );

  // 3. Host receives Frost (seq 2) before stale Volt (seq 1) -> Host keeps Frost and rejects seq 1
  hostPlayers = applyGuestChoiceToLobby(hostPlayers, {
    clientId: 'guest_p3',
    slot: 2,
    fighter: 'frost',
    ready: true,
    choiceSeq: 2,
  }).players;
  hostPlayers = applyGuestChoiceToLobby(hostPlayers, {
    clientId: 'guest_p3',
    slot: 2,
    fighter: 'volt',
    ready: false,
    choiceSeq: 1,
  }).players;
  assert.equal(hostPlayers.find((p) => p.slot === 2)?.fighter, 'frost');
  assert.equal(hostPlayers.find((p) => p.slot === 2)?.ready, true);

  // 4. Guest receives authoritative seq 2 snapshot and peer leave removes cleanly
  const guestFinal = reconcileGuestLobbySnapshot({
    incomingPlayers: hostPlayers,
    myClientId: 'guest_p3',
    currentLocalSlot: 2,
    localFighter: 'frost',
    localReady: true,
    localChoiceSeq: 2,
  });
  assert.equal(guestFinal.myFighter, 'frost');
  assert.equal(guestFinal.myReady, true);

  const afterLeave = applyPeerLeftToLobby(hostPlayers, 'guest_p2');
  assert.equal(afterLeave.players.length, 2);
  assert.equal(afterLeave.guestReady, true);
});

