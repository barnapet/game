// ============================================================================
// src/engine/selftest.js — 23 pontos automatikus harci motor önteszt
// Közösen használja a CLI (tests/engine.test.js) és a böngészős Debug panel.
// ============================================================================

import { TILE, WEAPONS, GRENADES, createEmptyMap } from '../config.js';
import { calcShotStats } from './ballistics.js';
import {
  getTurnAPCost,
  getVisionRange,
  canUnitSeeUnit,
  computeSmokeSpread,
  spawnSmokeCloud,
  decaySmokeClouds,
} from './visibility.js';
import { simulateThrowTrajectory, computeBlastSpread } from './grenades.js';
import { createInitialState, applyAction, calcShotAPCost } from './game.js';
import { calcInterruptDuel } from './interrupts.js';

function makeUnit(overrides = {}) {
  return {
    id: 'u1',
    name: 'Teszt',
    team: 'player',
    x: 2,
    y: 5,
    dir: 2, // Kelet
    stance: 'stand',
    hp: 100,
    maxHp: 100,
    ap: 14,
    maxAp: 14,
    marksmanship: 75,
    dexterity: 75,
    strength: 75,
    weaponId: 'M4A1',
    traits: [],
    grenades: { M67: 2, M18: 2 },
    ...overrides,
  };
}

function makeTestState(map, units, rng = () => 0.1) {
  return createInitialState({ map, units, rng });
}

export function runAllTests() {
  const results = [];
  const check = (num, name, pass, detail) => {
    results.push({ num, name, pass: Boolean(pass), detail });
  };

  // 1. Nyílt terepen 100% CTGT
  {
    const map = createEmptyMap(12, 10);
    const a = makeUnit({ id: 'a', x: 2, y: 5, stance: 'stand' });
    const b = makeUnit({ id: 'b', team: 'enemy', x: 7, y: 5, stance: 'stand' });
    const st = makeTestState(map, [a, b]);
    const stats = calcShotStats(st, st.units[0], st.units[1], { bodyPart: 'torso' });
    check(1, 'Nyílt terepen 100% CTGT', stats.ctgt === 100, `CTGT=${stats.ctgt}%`);
  }

  // 2. Magas fal blokkolja a lövést (0% CTGT)
  {
    const map = createEmptyMap(12, 10);
    map[5][4] = TILE.HIGH_WALL;
    const a = makeUnit({ id: 'a', x: 2, y: 5, stance: 'stand' });
    const b = makeUnit({ id: 'b', team: 'enemy', x: 6, y: 5, stance: 'stand' });
    const st = makeTestState(map, [a, b]);
    const stats = calcShotStats(st, st.units[0], st.units[1], { bodyPart: 'torso' });
    check(
      2,
      'Magas fal blokkolja a lövést (0% CTGT)',
      stats.ray.blockedByWall && stats.ctgt === 0,
      `blokk=${stats.ray.blockedByWall}, CTGT=${stats.ctgt}%`
    );
  }

  // 3. Fedezék mögött fekvő: 0% CTGT
  {
    const map = createEmptyMap(12, 10);
    map[5][5] = TILE.LOW_COVER;
    const a = makeUnit({ id: 'a', x: 2, y: 5, stance: 'stand' });
    const b = makeUnit({ id: 'b', team: 'enemy', x: 6, y: 5, stance: 'prone' });
    const st = makeTestState(map, [a, b]);
    const stats = calcShotStats(st, st.units[0], st.units[1], { bodyPart: 'torso' });
    check(3, 'Fedezék mögött fekvő: 0% CTGT', stats.ctgt === 0, `CTGT=${stats.ctgt}%`);
  }

  // 4. Fedezék mögött álló láb: 0% CTGT
  {
    const map = createEmptyMap(12, 10);
    map[5][5] = TILE.LOW_COVER;
    const a = makeUnit({ id: 'a', x: 2, y: 5, stance: 'stand' });
    const b = makeUnit({ id: 'b', team: 'enemy', x: 6, y: 5, stance: 'stand' });
    const st = makeTestState(map, [a, b]);
    const stats = calcShotStats(st, st.units[0], st.units[1], { bodyPart: 'legs' });
    check(4, 'Fedezék mögött álló láb: 0% CTGT', stats.ctgt === 0, `CTGT=${stats.ctgt}%`);
  }

  // 5. Fedezék mögött guggoló: részleges Törzs (15-50%), Fej >=90%
  {
    const map = createEmptyMap(12, 10);
    map[5][5] = TILE.LOW_COVER;
    const a = makeUnit({ id: 'a', x: 2, y: 5, stance: 'stand' });
    const b = makeUnit({ id: 'b', team: 'enemy', x: 6, y: 5, stance: 'crouch' });
    const st = makeTestState(map, [a, b]);
    const torso = calcShotStats(st, st.units[0], st.units[1], { bodyPart: 'torso' });
    const head = calcShotStats(st, st.units[0], st.units[1], { bodyPart: 'head' });
    check(
      5,
      'Fedezék mögött guggoló: részleges Törzs (15-50%), Fej ≥90%',
      torso.ctgt >= 15 && torso.ctgt <= 50 && head.ctgt >= 90,
      `Törzs=${torso.ctgt}%, Fej=${head.ctgt}%`
    );
  }

  // 6. Extra célzás AP növeli a CTH-t (+30%)
  {
    const map = createEmptyMap(15, 10);
    const a = makeUnit({ id: 'a', x: 1, y: 5, marksmanship: 60 });
    const b = makeUnit({ id: 'b', team: 'enemy', x: 10, y: 5 });
    const st = makeTestState(map, [a, b]);
    const s0 = calcShotStats(st, st.units[0], st.units[1], { aimAP: 0 });
    const s3 = calcShotStats(st, st.units[0], st.units[1], { aimAP: 3 });
    check(
      6,
      'Extra célzás AP növeli a CTH-t (+30%)',
      s3.cth - s0.cth === 30,
      `0AP=${s0.cth}%, 3AP=${s3.cth}%`
    );
  }

  // 7. Max hatótávon túl CTH drasztikusan esik
  {
    const map = createEmptyMap(18, 10);
    const a = makeUnit({ id: 'a', x: 1, y: 5, weaponId: 'MP5', marksmanship: 80 });
    const near = makeUnit({ id: 'b', team: 'enemy', x: 6, y: 5 });
    const far = makeUnit({ id: 'c', team: 'enemy', x: 14, y: 5 }); // 13m > 9m MP5 range
    const st = makeTestState(map, [a, near, far]);
    const sNear = calcShotStats(st, st.units[0], st.units[1]);
    const sFar = calcShotStats(st, st.units[0], st.units[2]);
    check(
      7,
      'Max hatótávon túl CTH drasztikusan esik',
      sNear.cth - sFar.cth >= 35,
      `5m=${sNear.cth}%, 13m=${sFar.cth}%`
    );
  }

  // 8. Fejlövés nehezebb, mint törzslövés
  {
    const map = createEmptyMap(12, 10);
    const a = makeUnit({ id: 'a', x: 2, y: 5, marksmanship: 75 });
    const b = makeUnit({ id: 'b', team: 'enemy', x: 8, y: 5 });
    const st = makeTestState(map, [a, b]);
    const head = calcShotStats(st, st.units[0], st.units[1], { bodyPart: 'head' });
    const torso = calcShotStats(st, st.units[0], st.units[1], { bodyPart: 'torso' });
    check(
      8,
      'Fejlövés nehezebb, mint törzslövés',
      head.cth < torso.cth,
      `Fej=${head.cth}%, Törzs=${torso.cth}%`
    );
  }

  // 9. Gránát átível az alacsony fedezék fölött
  {
    const map = createEmptyMap(12, 10);
    map[5][3] = TILE.LOW_COVER;
    const traj = simulateThrowTrajectory(map, 1, 5, 1.45, 5, 5);
    check(
      9,
      'Gránát átível az alacsony fedezék fölött',
      !traj.bounced && traj.landX === 5 && traj.landY === 5,
      `land=(${traj.landX},${traj.landY}), bounced=${traj.bounced}`
    );
  }

  // 10. Gránát visszapattan a magas falról
  {
    const map = createEmptyMap(12, 10);
    map[5][3] = TILE.HIGH_WALL;
    const traj = simulateThrowTrajectory(map, 1, 5, 1.45, 5, 5);
    check(
      10,
      'Gránát visszapattan a magas falról',
      traj.bounced && traj.landX === 2 && traj.landY === 5,
      `bounced=${traj.bounced}, land=(${traj.landX},${traj.landY})`
    );
  }

  // 11. Robbanás fal-árnyékolás & távolsági esés
  {
    const map = createEmptyMap(12, 10);
    map[5][6] = TILE.HIGH_WALL;
    const blast = computeBlastSpread(map, 5, 5, 3, 30);
    const d0 = blast.get('5,5')?.damage ?? 0;
    const d1 = blast.get('4,5')?.damage ?? 0;
    const d2 = blast.get('3,5')?.damage ?? 0;
    const d3 = blast.get('2,5')?.damage ?? 0;
    const behindWall = blast.get('7,5')?.damage ?? 0;
    check(
      11,
      'Robbanás fal-árnyékolás & távolsági esés',
      d0 > d1 && d1 > d2 && d2 > d3 && d3 > 0 && behindWall === 0,
      `${d0}>${d1}>${d2}>${d3}, fal=${behindWall}`
    );
  }

  // 12. 8-irányú látókúp (előre > oldal > hátra)
  {
    const u = makeUnit({ dir: 2 }); // Kelet
    const fwd = getVisionRange(u, 2, null);
    const side = getVisionRange(u, 4, null);
    const back = getVisionRange(u, 6, null);
    check(
      12,
      '8-irányú látókúp (előre > oldal > hátra)',
      fwd === 14 && side === 8 && back === 3,
      `${fwd}/${side}/${back}m`
    );
  }

  // 13. Forgás AP: állva 1 AP, fekve 5 AP
  {
    const standU = makeUnit({ stance: 'stand', dir: 2 });
    const proneU = makeUnit({ stance: 'prone', dir: 2 });
    const apStand = getTurnAPCost(standU, 6);
    const apProne = getTurnAPCost(proneU, 6);
    check(
      13,
      'Forgás AP: állva 1 AP, fekve 5 AP',
      apStand === 1 && apProne === 5,
      `állva=${apStand}, fekve=${apProne}`
    );
  }

  // 14. FoW elrejti a nem látott ellenséget + Ghost (?)
  {
    const map = createEmptyMap(14, 10);
    const p = makeUnit({ id: 'p1', team: 'player', x: 2, y: 5, dir: 2 }); // Keletre néz
    const e = makeUnit({ id: 'e1', team: 'enemy', x: 8, y: 5, dir: 6 });  // 6m keletre -> először látható
    const st = makeTestState(map, [p, e]);
    const initiallyVisible = st.visibleEnemyIds.has('e1');
    // Játékos elfordul Nyugatra (háttal van, 6m > 3m hátsó látótáv)
    applyAction(st, { type: 'TURN', unitId: 'p1', dir: 6 });
    const nowVisible = st.visibleEnemyIds.has('e1');
    const hasGhost = st.ghosts.has('e1');
    check(
      14,
      'FoW elrejti a nem látott ellenséget + Ghost (?)',
      initiallyVisible && !nowVisible && hasGhost,
      `előtte=${initiallyVisible}, utána=${nowVisible}, ghost=${hasGhost}`
    );
  }

  // 15. Hangjelzés nem látott lövésnél
  {
    const map = createEmptyMap(14, 10);
    map[5][5] = TILE.HIGH_WALL;
    const p = makeUnit({ id: 'p1', team: 'player', x: 2, y: 5, dir: 2 });
    const e = makeUnit({ id: 'e1', team: 'enemy', x: 8, y: 5, dir: 6, weaponId: 'AK74' });
    const st = makeTestState(map, [p, e]);
    applyAction(st, { type: 'SHOOT', unitId: 'e1', targetId: 'p1', isBurst: false });
    check(
      15,
      'Hangjelzés nem látott lövésnél',
      st.soundMarkers.length >= 1,
      `markerek=${st.soundMarkers.length}`
    );
  }

  // 16. Sorozat AP költség (Egyes + burstAP)
  {
    const u = makeUnit({ x: 2, y: 5, dir: 2, weaponId: 'M4A1' });
    const single = calcShotAPCost(u, 6, 5, { isBurst: false, aimAP: 0 });
    const burst = calcShotAPCost(u, 6, 5, { isBurst: true });
    check(
      16,
      'Sorozat AP költség (Egyes + burstAP)',
      single === 5 && burst === 8,
      `egyes=${single}, sorozat=${burst}`
    );
  }

  // 17. Sorozat visszarúgás-esés + AUTO felezés
  {
    const map = createEmptyMap(12, 10);
    const norm = makeUnit({ id: 'n', x: 2, y: 5, weaponId: 'M4A1', marksmanship: 75, traits: [] });
    const auto = makeUnit({ id: 'a', x: 2, y: 6, weaponId: 'M4A1', marksmanship: 75, traits: ['AUTO'] });
    const tgt = makeUnit({ id: 'e', team: 'enemy', x: 8, y: 5 });
    const st = makeTestState(map, [norm, auto, tgt]);
    const n0 = calcShotStats(st, st.units[0], st.units[2], { isBurst: true, burstShotIndex: 0 });
    const n1 = calcShotStats(st, st.units[0], st.units[2], { isBurst: true, burstShotIndex: 1 });
    const a0 = calcShotStats(st, st.units[1], st.units[2], { isBurst: true, burstShotIndex: 0 });
    const a1 = calcShotStats(st, st.units[1], st.units[2], { isBurst: true, burstShotIndex: 1 });
    const normDrop = n1.cth - n0.cth;
    const autoDrop = a1.cth - a0.cth;
    check(
      17,
      'Sorozat visszarúgás-esés + AUTO felezés',
      normDrop === -8 && autoDrop === -4,
      `norm=${normDrop}, AUTO=${autoDrop}`
    );
  }

  // 18. M21 mesterlövész nem tud sorozatot lőni
  {
    const map = createEmptyMap(12, 10);
    const sniper = makeUnit({ id: 's', weaponId: 'M21' });
    const st = makeTestState(map, [sniper]);
    const res = applyAction(st, { type: 'TOGGLE_FIRE_MODE', unitId: 's' });
    check(
      18,
      'M21 mesterlövész nem tud sorozatot lőni',
      !res.ok && WEAPONS.M21.burstSize === 0,
      `burstSize=${WEAPONS.M21.burstSize}`
    );
  }

  // 19. Részleges tár sorozat + erős elnyomás
  {
    const map = createEmptyMap(12, 10);
    const p = makeUnit({ id: 'p1', x: 2, y: 5, dir: 2, weaponId: 'M4A1' });
    const e = makeUnit({ id: 'e1', team: 'enemy', x: 6, y: 5, hp: 100 });
    const st = makeTestState(map, [p, e], () => 0.99); // mellélövés, de elnyomás számít
    st.units[0].ammo = 2; // csak 2 lőszer maradt a 3-as sorozathoz
    const res = applyAction(st, { type: 'SHOOT', unitId: 'p1', targetId: 'e1', isBurst: true });
    check(
      19,
      'Részleges tár sorozat + erős elnyomás',
      res.ok && res.shotsFired === 2 && st.units[0].ammo === 0 && st.units[1].suppression >= 2,
      `lövés=${res.shotsFired}, tár=${st.units[0].ammo}, elny=${st.units[1].suppression}`
    );
  }

  // 20. Füst átkúszik alacsony fedezéken, magas fal megállítja
  {
    const map = createEmptyMap(12, 10);
    map[5][6] = TILE.LOW_COVER;
    map[5][4] = TILE.HIGH_WALL;
    const spread = computeSmokeSpread(map, 5, 5, 2);
    const overLow = spread.has('6,5');
    const behindWall = spread.has('3,5');
    check(
      20,
      'Füst átkúszik alacsony fedezéken, magas fal megállítja',
      overLow && !behindWall,
      `alacsony=${overLow}, falMögött=${behindWall}`
    );
  }

  // 21. 1 füstmező -20% CTH, >=2 füstmező blokkolja a LOS-t (CTGT változatlan)
  {
    const map = createEmptyMap(12, 10);
    const a = makeUnit({ id: 'a', x: 2, y: 5, dir: 2, marksmanship: 70 });
    const b = makeUnit({ id: 'b', team: 'enemy', x: 9, y: 5 });
    const st = makeTestState(map, [a, b]);
    const clear = calcShotStats(st, st.units[0], st.units[1]);
    st.smokeMap.set('5,5', { density: 'dense', age: 0, remaining: 4 });
    const oneSmoke = calcShotStats(st, st.units[0], st.units[1]);
    st.smokeMap.set('6,5', { density: 'dense', age: 0, remaining: 4 });
    const twoSmoke = calcShotStats(st, st.units[0], st.units[1]);
    check(
      21,
      '1 füstmező -20% CTH, ≥2 füstmező blokkolja a LOS-t',
      clear.cth - oneSmoke.cth === 20 &&
        oneSmoke.ctgt === 100 &&
        twoSmoke.ray.smokeBlocked &&
        !canUnitSeeUnit(st, st.units[0], st.units[1]),
      `tiszta=${clear.cth}%, 1füst=${oneSmoke.cth}%, 2füstBlokk=${twoSmoke.ray.smokeBlocked}`
    );
  }

  // 22. Füstben álló egység látótávja max. 2 mező
  {
    const smokeMap = new Map([['5,5', { density: 'dense', age: 0, remaining: 4 }]]);
    const u = makeUnit({ x: 5, y: 5, dir: 2 });
    const vis = getVisionRange(u, 2, smokeMap);
    check(
      22,
      'Füstben álló egység látótávja max. 2 mező',
      vis === 2,
      `látótáv=${vis}m`
    );
  }

  // 23. Füst 4 körös életciklus (R=1 -> R=2 -> oszlás -> eltűnés)
  {
    const map = createEmptyMap(12, 10);
    const st = makeTestState(map, [makeUnit()]);
    spawnSmokeCloud(st, 5, 5, GRENADES.M18);
    const r0 = st.smokeClouds[0].radius;
    const d0 = st.smokeMap.get('5,5')?.density;
    decaySmokeClouds(st); // age=1, R=2
    const r1 = st.smokeClouds[0].radius;
    decaySmokeClouds(st); // age=2, remaining=2 -> dissipating
    const d2 = st.smokeMap.get('5,5')?.density;
    decaySmokeClouds(st); // age=3, remaining=1 -> dissipating
    const alive3 = st.smokeClouds.length;
    decaySmokeClouds(st); // age=4 -> eltűnik
    const alive4 = st.smokeClouds.length;
    check(
      23,
      'Füst 4 körös életciklus (R=1 → R=2 → oszlás → eltűnés)',
      r0 === 1 && d0 === 'dense' && r1 === 2 && d2 === 'dissipating' && alive3 === 1 && alive4 === 0,
      `R0=${r0}(${d0}), R1=${r1}, K2=${d2}, K4=${alive4}`
    );
  }

  // 24. Megszakítás: több tartalékolt AP nyer, elégtelen AP nem szakíthat meg
  {
    const map = createEmptyMap(14, 10);
    const watcher = makeUnit({ id: 'w', team: 'enemy', x: 8, y: 5, dir: 6, ap: 12, dexterity: 75, weaponId: 'AK74' });
    const mover = makeUnit({ id: 'm', team: 'player', x: 4, y: 5, dir: 2, ap: 6, dexterity: 75, weaponId: 'M4A1' });
    const st = makeTestState(map, [mover, watcher], () => 0.1);
    const duelHigh = calcInterruptDuel(st, st.units[1], st.units[0]);
    st.units[1].ap = 3; // kevesebb, mint az AK74 5 AP költsége
    const duelLow = calcInterruptDuel(st, st.units[1], st.units[0]);
    check(
      24,
      'Megszakítás: több tartalékolt AP nyer, kevés AP blokkolt',
      duelHigh.canInterrupt && duelHigh.willInterrupt && !duelLow.canInterrupt && duelLow.reason === 'no_ap',
      `12AP=${duelHigh.watcherPts}vs${duelHigh.moverPts}, 3AP=${duelLow.reason}`
    );
  }

  // 25. Megszakítás látókúp: elöl reagál, háttal nem szakíthat meg
  {
    const map = createEmptyMap(14, 10);
    const watcher = makeUnit({ id: 'w', team: 'enemy', x: 6, y: 5, dir: 2, ap: 12 }); // Keletre néz
    const frontMover = makeUnit({ id: 'm1', team: 'player', x: 9, y: 5, ap: 4 });    // Keletre (szektor 0)
    const backMover = makeUnit({ id: 'm2', team: 'player', x: 4, y: 5, ap: 4 });     // Nyugatra (háta mögött, szektor 4)
    const st = makeTestState(map, [frontMover, backMover, watcher]);
    const frontDuel = calcInterruptDuel(st, st.units[2], st.units[0]);
    const backDuel = calcInterruptDuel(st, st.units[2], st.units[1]);
    check(
      25,
      'Megszakítás látókúp: elöl reagál, háttal nem',
      frontDuel.canInterrupt && frontDuel.willInterrupt && !backDuel.canInterrupt && backDuel.reason === 'out_of_arc',
      `elöl=${frontDuel.willInterrupt}, hátul=${backDuel.reason}`
    );
  }

  // 26. Aktív Őrszem (O): 2 AP + tartalék követelmény és +15 párbaj-bónusz
  {
    const map = createEmptyMap(14, 10);
    const watcher = makeUnit({ id: 'w', team: 'player', x: 2, y: 5, dir: 2, ap: 6, dexterity: 70, weaponId: 'M4A1' });
    const mover = makeUnit({ id: 'm', team: 'enemy', x: 7, y: 5, dir: 6, ap: 11, dexterity: 80, weaponId: 'AK74' });
    const st = makeTestState(map, [watcher, mover]);
    // 6 AP kevés az M4A1 Őrszemhez (2 + 5 = 7 AP kell)
    const failOw = applyAction(st, { type: 'OVERWATCH', unitId: 'w' });
    // 10 AP-val sikerül (2 AP felkészülés, 8 AP marad tartalékban)
    st.units[0].ap = 10;
    const beforeOw = calcInterruptDuel(st, st.units[0], st.units[1]);
    const okOw = applyAction(st, { type: 'OVERWATCH', unitId: 'w' });
    // Állítsuk vissza a teszt kedvéért 10 AP-ra a tiszta bónusz-összehasonlításhoz
    const reservedAfter = st.units[0].ap;
    st.units[0].ap = 10;
    const withOw = calcInterruptDuel(st, st.units[0], st.units[1]);
    check(
      26,
      'Aktív Őrszem (O): tartalék AP követelmény +15 bónusz',
      !failOw.ok && okOw.ok && reservedAfter === 8 && withOw.watcherPts - beforeOw.watcherPts === 15,
      `6AP=${failOw.ok}, tartalék=${reservedAfter}, bónusz=+${withOw.watcherPts - beforeOw.watcherPts}`
    );
  }

  // 27. Füst védi az átfutást: 1 füst -18 pont, ≥2 füst blokkolja a megszakítást
  {
    const map = createEmptyMap(14, 10);
    const watcher = makeUnit({ id: 'w', team: 'enemy', x: 9, y: 5, dir: 6, ap: 12, weaponId: 'AK74' });
    const mover = makeUnit({ id: 'm', team: 'player', x: 3, y: 5, dir: 2, ap: 8, weaponId: 'M4A1' });
    const st = makeTestState(map, [mover, watcher]);
    const clearDuel = calcInterruptDuel(st, st.units[1], st.units[0]);
    st.smokeMap.set('6,5', { density: 'dense', age: 0, remaining: 4 });
    const oneSmokeDuel = calcInterruptDuel(st, st.units[1], st.units[0]);
    st.smokeMap.set('7,5', { density: 'dense', age: 0, remaining: 4 });
    const twoSmokeDuel = calcInterruptDuel(st, st.units[1], st.units[0]);
    check(
      27,
      'Füst a megszakítás ellen: 1 füst -18, ≥2 füst blokk',
      clearDuel.watcherPts - oneSmokeDuel.watcherPts === 18 && !twoSmokeDuel.canInterrupt,
      `tiszta=${clearDuel.watcherPts}, 1füst=${oneSmokeDuel.watcherPts}, 2füst=${twoSmokeDuel.reason}`
    );
  }

  // 28. Elnyomás gyengíti a megszakítást + reakciólövés megállítja a mozgást
  {
    const map = createEmptyMap(14, 10);
    map[4][6] = TILE.HIGH_WALL; // (4,4) még takarásban van, (5,5)-re kilépve láthatóvá válik
    const watcher = makeUnit({ id: 'w', team: 'enemy', x: 9, y: 5, dir: 6, ap: 12, weaponId: 'AK74' });
    const mover = makeUnit({ id: 'm', team: 'player', x: 4, y: 5, dir: 2, ap: 10, weaponId: 'M4A1' });
    const st = makeTestState(map, [mover, watcher], () => 0.1);
    const unsupp = calcInterruptDuel(st, st.units[1], st.units[0]);
    st.units[1].suppression = 5;
    const supp = calcInterruptDuel(st, st.units[1], st.units[0]);
    const suppDrop = unsupp.watcherPts - supp.watcherPts;

    // Reset suppression, állítsuk Őrszembe a figyelőt, és mozgassuk a játékost 3 mezőt (4,5 -> 7,5)
    st.units[1].suppression = 0;
    st.units[1].overwatch = true;
    const watcherApBefore = st.units[1].ap;
    const moveRes = applyAction(st, { type: 'MOVE', unitId: 'm', x: 7, y: 5 });
    const haltedEarly = moveRes.interrupted && st.units[0].x === 5 && st.units[1].ap < watcherApBefore;
    check(
      28,
      'Elnyomás (-20) + reakciólövés megállítja a mozgást',
      suppDrop === 20 && haltedEarly,
      `elny=-${suppDrop}, megálltX=${st.units[0].x}, AP=${watcherApBefore}->${st.units[1].ap}`
    );
  }

  const passed = results.filter((r) => r.pass).length;
  return { passed, total: results.length, allPassed: passed === results.length, results };
}
