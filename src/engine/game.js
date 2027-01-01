// ============================================================================
// src/engine/game.js — Fő headless harci motor (állapot, A*, akciók, körök, MI)
// Teljesen DOM-független, strukturált eseményeket ad vissza a UI/Renderer számára.
// ============================================================================

import {
  TILE,
  DIRS,
  STANCES,
  STANCE_CHANGE_AP,
  WEAPONS,
  GRENADES,
  INTERRUPT_CONFIG,
  INITIAL_UNITS,
  parseMapStrings,
} from '../config.js';
import {
  clamp,
  getRangeTiles,
  inBounds,
  calcShotStats,
  calcBulletDamage,
} from './ballistics.js';
import {
  getDirectionIndex,
  getTurnAPCost,
  canUnitSeeUnit,
  updateVisibility,
  registerSound,
  spawnSmokeCloud,
  decaySmokeClouds,
  rebuildSmokeMap,
} from './visibility.js';
import {
  calcThrowChance,
  simulateThrowTrajectory,
  computeBlastSpread,
  resolveThrowScatter,
  getThrowStartZ,
} from './grenades.js';
import { resolveMovementInterrupts } from './interrupts.js';

export function cloneUnitTemplate(tpl) {
  const weapon = WEAPONS[tpl.weaponId];
  return {
    ...tpl,
    traits: [...(tpl.traits || [])],
    grenades: { ...(tpl.grenades || {}) },
    ammo: weapon ? weapon.magSize : 0,
    fireMode: 'single',
    overwatch: false,
    bleeding: 0,
    suppression: 0,
    lastTargetId: null,
    tilesMovedLastTurn: 0,
  };
}

export function createInitialState(opts = {}) {
  const map = opts.map ? opts.map.map((r) => [...r]) : parseMapStrings();
  const units = (opts.units || INITIAL_UNITS).map(cloneUnitTemplate);
  const firstPlayer = units.find((u) => u.team === 'player');

  const state = {
    map,
    units,
    turn: 1,
    activeTeam: 'player',
    selectedUnitId: firstPlayer ? firstPlayer.id : null,
    winner: null,
    visibleTiles: new Set(),
    exploredTiles: new Set(),
    visibleEnemyIds: new Set(),
    lastSeenEnemyPos: new Map(),
    ghosts: new Map(),
    soundMarkers: [],
    smokeClouds: [],
    smokeMap: new Map(),
    logs: [],
    nextEntityId: 1,
    rng: opts.rng || Math.random,
  };

  rebuildSmokeMap(state);
  updateVisibility(state);
  addLog(state, 'Harci helyzet aktív. Jelöld ki a célpontot vagy mozogj fedezékbe!', 'info');
  return state;
}

export function addLog(state, text, kind = 'info') {
  state.logs.unshift({ turn: state.turn, text, kind });
  if (state.logs.length > 60) state.logs.length = 60;
}

export function getUnit(state, id) {
  return state.units.find((u) => u.id === id) || null;
}

export function getActiveUnit(state) {
  return getUnit(state, state.selectedUnitId);
}

export function getUnitAt(state, x, y) {
  return state.units.find((u) => u.hp > 0 && u.x === x && u.y === y) || null;
}

export function isWalkable(state, x, y, ignoreUnitId = null) {
  if (!inBounds(state.map, x, y)) return false;
  if (state.map[y][x] !== TILE.EMPTY) return false;
  const occ = getUnitAt(state, x, y);
  if (occ && occ.id !== ignoreUnitId) return false;
  return true;
}

export function checkVictory(state) {
  const playersAlive = state.units.some((u) => u.team === 'player' && u.hp > 0);
  const enemiesAlive = state.units.some((u) => u.team === 'enemy' && u.hp > 0);
  if (!playersAlive) state.winner = 'enemy';
  else if (!enemiesAlive) state.winner = 'player';
  return state.winner;
}

/**
 * Lövés teljes AP költsége (alap + forgás + extra célzás VAGY sorozat AP).
 */
export function calcShotAPCost(unit, targetX, targetY, opts = {}) {
  const weapon = WEAPONS[unit.weaponId];
  const isBurst = Boolean(opts.isBurst);
  const aimAP = isBurst ? 0 : clamp(opts.aimAP ?? 0, 0, 4);
  const needDir = getDirectionIndex(targetX - unit.x, targetY - unit.y);
  const turnAP = opts.ignoreTurn ? 0 : getTurnAPCost(unit, needDir);
  return weapon.apCost + turnAP + (isBurst ? weapon.burstAP : aimAP);
}

/**
 * A* útvonalkeresés AP-költséggel (8 irány, átlós lépés ×1.4 kerekítve).
 */
export function findPath(state, unit, destX, destY) {
  if (!isWalkable(state, destX, destY, unit.id)) return null;
  if (unit.x === destX && unit.y === destY) return { path: [], cost: 0 };

  const stance = STANCES[unit.stance] || STANCES.stand;
  const baseStep = stance.moveAP;

  const startKey = `${unit.x},${unit.y}`;
  const open = [{ x: unit.x, y: unit.y, g: 0, f: getRangeTiles(unit.x, unit.y, destX, destY) * baseStep }];
  const gScore = new Map([[startKey, 0]]);
  const cameFrom = new Map();

  while (open.length > 0) {
    open.sort((a, b) => a.f - b.f);
    const cur = open.shift();
    if (cur.x === destX && cur.y === destY) {
      const path = [];
      let k = `${destX},${destY}`;
      while (cameFrom.has(k)) {
        const [px, py] = k.split(',').map(Number);
        path.unshift({ x: px, y: py });
        k = cameFrom.get(k);
      }
      return { path, cost: Math.round(cur.g) };
    }

    const curKey = `${cur.x},${cur.y}`;
    if (cur.g > (gScore.get(curKey) ?? Infinity)) continue;

    for (let d = 0; d < 8; d++) {
      const nx = cur.x + DIRS[d].dx;
      const ny = cur.y + DIRS[d].dy;
      if (!isWalkable(state, nx, ny, unit.id)) continue;

      // Sarokvágás tiltása két akadály között
      if (d % 2 === 1) {
        if (state.map[cur.y][nx] !== TILE.EMPTY && state.map[ny][cur.x] !== TILE.EMPTY) {
          continue;
        }
      }

      const stepCost = d % 2 === 1 ? Math.round(baseStep * 1.4) : baseStep;
      const tentativeG = cur.g + stepCost;
      const nKey = `${nx},${ny}`;
      if (tentativeG < (gScore.get(nKey) ?? Infinity)) {
        cameFrom.set(nKey, curKey);
        gScore.set(nKey, tentativeG);
        const h = getRangeTiles(nx, ny, destX, destY) * baseStep;
        open.push({ x: nx, y: ny, g: tentativeG, f: tentativeG + h });
      }
    }
  }

  return null;
}

/**
 * Egyetlen lövedék feloldása (egyes lövés és sorozatlövés is ezt hívja).
 */
export function resolveSingleBullet(state, attacker, target, opts = {}, events = []) {
  const weapon = WEAPONS[attacker.weaponId];
  const stats = calcShotStats(state, attacker, target, opts);
  const rng = state.rng;

  // Elnyomás (suppression) már a közeli lövedékektől is keletkezik
  target.suppression = Math.min(10, target.suppression + 1);

  const cthRoll = Math.floor(rng() * 100);
  const ctgtRoll = Math.floor(rng() * 100);
  const hitAim = cthRoll < stats.cth;
  const passedCover = ctgtRoll < stats.ctgt;
  const hit = hitAim && passedCover;

  let damage = 0;
  let knockedDown = false;

  if (hit) {
    const hitBy = stats.cth - cthRoll;
    const res = calcBulletDamage(weapon, stats.bodyPart, hitBy, rng);
    damage = res.damage;
    knockedDown = res.knockedDown;

    target.hp = Math.max(0, target.hp - damage);
    if (damage >= 15 && target.hp > 0) {
      target.bleeding = Math.min(6, target.bleeding + 2);
    }
    if (knockedDown && target.stance === 'stand' && target.hp > 0) {
      target.stance = 'prone';
    }
  }

  events.push({
    type: 'BULLET',
    fromX: attacker.x,
    fromY: attacker.y,
    toX: target.x,
    toY: target.y,
    hit,
    blockedByCover: hitAim && !passedCover,
    damage,
    bodyPart: stats.bodyPart,
    shotIndex: opts.burstShotIndex ?? 0,
    isBurst: Boolean(opts.isBurst),
  });

  return { hit, blockedByCover: hitAim && !passedCover, damage, knockedDown, stats };
}

// Megszakítások (Interrupt / Overwatch) feloldása: src/engine/interrupts.js

/**
 * Központi akció-kezelő. Minden játékos és MI művelet ezen megy keresztül.
 */
export function applyAction(state, action) {
  if (state.winner && action.type !== 'RESET') {
    return { ok: false, reason: 'A csata már véget ért.', events: [] };
  }

  const events = [];
  const unit = action.unitId ? getUnit(state, action.unitId) : getActiveUnit(state);

  switch (action.type) {
    case 'SELECT_UNIT': {
      const target = getUnit(state, action.unitId);
      if (!target || target.team !== 'player' || target.hp <= 0) {
        return { ok: false, reason: 'Érvénytelen egység.', events };
      }
      state.selectedUnitId = target.id;
      return { ok: true, events };
    }

    case 'TURN': {
      if (!unit || unit.hp <= 0) return { ok: false, reason: 'Nincs aktív egység.', events };
      const newDir = ((action.dir % 8) + 8) % 8;
      const cost = getTurnAPCost(unit, newDir);
      if (cost === 0) return { ok: true, events };
      if (unit.ap < cost) return { ok: false, reason: `Nincs elég AP a forgáshoz (${cost} AP kell).`, events };

      unit.ap -= cost;
      unit.dir = newDir;
      updateVisibility(state);
      events.push({ type: 'TURN', unitId: unit.id, dir: newDir });
      return { ok: true, cost, events };
    }

    case 'SET_STANCE': {
      if (!unit || unit.hp <= 0) return { ok: false, reason: 'Nincs aktív egység.', events };
      if (!STANCES[action.stance]) return { ok: false, reason: 'Ismeretlen testhelyzet.', events };
      if (unit.stance === action.stance) return { ok: true, events };

      const cost = STANCE_CHANGE_AP[`${unit.stance}->${action.stance}`] ?? 2;
      if (unit.ap < cost) return { ok: false, reason: `Nincs elég AP (${cost} AP kell).`, events };

      unit.ap -= cost;
      unit.stance = action.stance;
      updateVisibility(state);
      addLog(state, `${unit.name} testhelyzetet váltott: ${STANCES[action.stance].label}.`, 'info');
      return { ok: true, cost, events };
    }

    case 'TOGGLE_FIRE_MODE': {
      if (!unit || unit.hp <= 0) return { ok: false, reason: 'Nincs aktív egység.', events };
      const weapon = WEAPONS[unit.weaponId];
      if (!weapon.burstSize || weapon.burstSize <= 0) {
        return { ok: false, reason: `${weapon.name} nem képes sorozatlövésre.`, events };
      }
      unit.fireMode = unit.fireMode === 'burst' ? 'single' : 'burst';
      return { ok: true, fireMode: unit.fireMode, events };
    }

    case 'MOVE': {
      if (!unit || unit.hp <= 0) return { ok: false, reason: 'Nincs aktív egység.', events };
      const pathRes = findPath(state, unit, action.x, action.y);
      if (!pathRes || pathRes.path.length === 0) {
        return { ok: false, reason: 'Nem elérhető mező.', events };
      }
      if (unit.ap < pathRes.cost) {
        return { ok: false, reason: `Nincs elég AP (${pathRes.cost} AP kell).`, events };
      }

      const stance = STANCES[unit.stance] || STANCES.stand;
      unit.overwatch = false;
      const triggeredWatchers = new Set();
      let interrupted = false;

      for (const step of pathRes.path) {
        const dx = step.x - unit.x;
        const dy = step.y - unit.y;
        const isDiag = dx !== 0 && dy !== 0;
        const stepCost = isDiag ? Math.round(stance.moveAP * 1.4) : stance.moveAP;
        if (unit.ap < stepCost) break;

        unit.dir = getDirectionIndex(dx, dy);
        unit.x = step.x;
        unit.y = step.y;
        unit.ap -= stepCost;
        unit.tilesMovedLastTurn += 1;
        events.push({ type: 'STEP', unitId: unit.id, x: unit.x, y: unit.y, dir: unit.dir });

        updateVisibility(state);
        const intRes = resolveMovementInterrupts(state, unit, events, triggeredWatchers, {
          resolveSingleBullet,
          addLog,
          checkVictory,
        });
        if (intRes.stopped) {
          interrupted = true;
          break;
        }
        if (unit.hp <= 0) break;
      }

      return { ok: true, interrupted, events };
    }

    case 'SHOOT': {
      if (!unit || unit.hp <= 0) return { ok: false, reason: 'Nincs aktív egység.', events };
      const target = getUnit(state, action.targetId);
      if (!target || target.hp <= 0) return { ok: false, reason: 'Érvénytelen célpont.', events };

      const weapon = WEAPONS[unit.weaponId];
      if (unit.ammo <= 0) return { ok: false, reason: 'Üres a tár! Tölts újra (R).', events };

      const isBurst = action.isBurst ?? unit.fireMode === 'burst';
      if (isBurst && (!weapon.burstSize || weapon.burstSize <= 0)) {
        return { ok: false, reason: `${weapon.name} nem tud sorozatot lőni.`, events };
      }

      const aimAP = isBurst ? 0 : clamp(action.aimAP ?? 0, 0, 4);
      const bodyPart = action.bodyPart || 'torso';
      const totalAP = calcShotAPCost(unit, target.x, target.y, { isBurst, aimAP });
      if (unit.ap < totalAP) {
        return { ok: false, reason: `Nincs elég AP (${totalAP} AP kell).`, events };
      }

      unit.ap -= totalAP;
      unit.dir = getDirectionIndex(target.x - unit.x, target.y - unit.y);
      unit.overwatch = false;

      const shotsWanted = isBurst ? weapon.burstSize : 1;
      const shotsToFire = Math.min(shotsWanted, unit.ammo);
      let hits = 0;
      let totalDmg = 0;

      for (let i = 0; i < shotsToFire; i++) {
        if (target.hp <= 0) break;
        unit.ammo -= 1;
        const res = resolveSingleBullet(
          state,
          unit,
          target,
          { bodyPart, aimAP, isBurst, burstShotIndex: i },
          events
        );
        if (res.hit) {
          hits += 1;
          totalDmg += res.damage;
        }
      }

      unit.lastTargetId = target.id;
      updateVisibility(state);
      registerSound(state, unit.x, unit.y, weapon.volume, 'gunfire', unit);

      if (isBurst) {
        addLog(
          state,
          `${unit.name} sorozatot lőtt (${shotsToFire} lövés) -> ${target.name}: ${hits} találat (-${totalDmg} HP).`,
          hits > 0 ? 'combat' : 'info'
        );
      } else if (hits > 0) {
        addLog(state, `${unit.name} eltalálta ${target.name}-t (${bodyPart}, -${totalDmg} HP).`, 'combat');
      } else {
        addLog(state, `${unit.name} mellélőtt (${target.name}).`, 'info');
      }

      checkVictory(state);
      return { ok: true, shotsFired: shotsToFire, hits, totalDmg, events };
    }

    case 'THROW_GRENADE': {
      if (!unit || unit.hp <= 0) return { ok: false, reason: 'Nincs aktív egység.', events };
      const grenadeId = action.grenadeId || 'M67';
      const grenade = GRENADES[grenadeId];
      if (!grenade) return { ok: false, reason: 'Ismeretlen gránát.', events };
      if ((unit.grenades[grenadeId] || 0) <= 0) {
        return { ok: false, reason: `Elfogyott a(z) ${grenade.name}.`, events };
      }

      const needDir = getDirectionIndex(action.x - unit.x, action.y - unit.y);
      const turnAP = getTurnAPCost(unit, needDir);
      const aimAP = clamp(action.aimAP ?? 0, 0, 4);
      const totalAP = grenade.apCost + turnAP + aimAP;
      if (unit.ap < totalAP) {
        return { ok: false, reason: `Nincs elég AP (${totalAP} AP kell).`, events };
      }

      unit.ap -= totalAP;
      unit.dir = needDir;
      unit.overwatch = false;
      unit.grenades[grenadeId] -= 1;

      const hitChance = calcThrowChance(unit, action.x, action.y, grenade, aimAP);
      const roll = Math.floor(state.rng() * 100);
      const missBy = roll >= hitChance ? roll - hitChance : 0;
      const aimed = action.noScatter
        ? { x: action.x, y: action.y }
        : resolveThrowScatter(state.map, unit, action.x, action.y, missBy, state.rng);

      const startZ = getThrowStartZ(unit);
      const traj = simulateThrowTrajectory(state.map, unit.x, unit.y, startZ, aimed.x, aimed.y);

      events.push({
        type: 'GRENADE_THROW',
        grenadeId,
        kind: grenade.kind,
        fromX: unit.x,
        fromY: unit.y,
        landX: traj.landX,
        landY: traj.landY,
        bounced: traj.bounced,
        points: traj.points,
      });

      if (grenade.kind === 'smoke') {
        spawnSmokeCloud(state, traj.landX, traj.landY, grenade, unit.id);
        registerSound(state, traj.landX, traj.landY, grenade.volume, 'smoke', unit);
        addLog(
          state,
          `${unit.name} füstgránátot dobott (${traj.landX},${traj.landY})${traj.bounced ? ' [falról visszapattant]' : ''}.`,
          'info'
        );
      } else {
        const blast = computeBlastSpread(state.map, traj.landX, traj.landY, grenade.radius, grenade.damage);
        const affectedTiles = [...blast.values()];
        events.push({ type: 'EXPLOSION', x: traj.landX, y: traj.landY, tiles: affectedTiles });

        for (const u of state.units) {
          if (u.hp <= 0) continue;
          const hitTile = blast.get(`${u.x},${u.y}`);
          if (hitTile) {
            u.hp = Math.max(0, u.hp - hitTile.damage);
            u.suppression = Math.min(10, u.suppression + grenade.suppression);
            addLog(state, `Robbanás sebezte ${u.name}-t (-${hitTile.damage} HP).`, 'combat');
          }
        }
        registerSound(state, traj.landX, traj.landY, grenade.volume, 'explosion', null);
        updateVisibility(state);
        checkVictory(state);
      }

      return { ok: true, landX: traj.landX, landY: traj.landY, bounced: traj.bounced, events };
    }

    case 'RELOAD': {
      if (!unit || unit.hp <= 0) return { ok: false, reason: 'Nincs aktív egység.', events };
      const weapon = WEAPONS[unit.weaponId];
      if (unit.ammo >= weapon.magSize) return { ok: false, reason: 'A tár már tele van.', events };
      if (unit.ap < weapon.reloadAP) return { ok: false, reason: `Nincs elég AP (${weapon.reloadAP} AP kell).`, events };

      unit.ap -= weapon.reloadAP;
      unit.ammo = weapon.magSize;
      addLog(state, `${unit.name} újratöltötte a fegyverét (${weapon.magSize}/${weapon.magSize}).`, 'info');
      events.push({ type: 'RELOAD', unitId: unit.id });
      return { ok: true, events };
    }

    case 'OVERWATCH': {
      if (!unit || unit.hp <= 0) return { ok: false, reason: 'Nincs aktív egység.', events };
      if (unit.overwatch) {
        unit.overwatch = false;
        addLog(state, `${unit.name} kilépett az Őrszem módból.`, 'info');
        return { ok: true, overwatch: false, events };
      }
      const weapon = WEAPONS[unit.weaponId];
      const setupCost = INTERRUPT_CONFIG.OVERWATCH_SETUP_AP;
      const minTotalAP = setupCost + weapon.apCost;
      if (unit.ammo <= 0) return { ok: false, reason: 'Üres tárral nem lehet Őrszemet állítani.', events };
      if (unit.ap < minTotalAP) {
        return {
          ok: false,
          reason: `Őrszemhez min. ${minTotalAP} AP kell (${setupCost} felkészülés + ${weapon.apCost} tartalék lövésre).`,
          events,
        };
      }

      unit.ap -= setupCost;
      unit.overwatch = true;
      addLog(
        state,
        `${unit.name} Őrszembe állt (${unit.ap} AP tartalékolva, +${INTERRUPT_CONFIG.OVERWATCH_PTS_BONUS} megszakítás).`,
        'info'
      );
      return { ok: true, overwatch: true, reservedAP: unit.ap, events };
    }

    case 'END_TURN': {
      state.soundMarkers = [];
      state.activeTeam = 'enemy';

      // Ellenséges kör futtatása
      runEnemyAI(state, events);

      // Körváltás: füst öregítése, vérzés, AP visszaállítása
      state.turn += 1;
      state.activeTeam = 'player';
      decaySmokeClouds(state);

      for (const u of state.units) {
        if (u.hp <= 0) continue;
        if (u.bleeding > 0) {
          u.hp = Math.max(0, u.hp - u.bleeding);
          u.bleeding = Math.max(0, u.bleeding - 1);
          addLog(state, `${u.name} vérzik (-HP).`, 'combat');
        }
        if (u.team === 'player') {
          u.ap = u.maxAp;
          u.overwatch = false;
          u.tilesMovedLastTurn = 0;
          u.suppression = Math.max(0, u.suppression - 2);
        }
      }

      // Ha a kijelölt zsoldos meghalt, válasszuk a következő élőt
      const cur = getActiveUnit(state);
      if (!cur || cur.hp <= 0) {
        const next = state.units.find((u) => u.team === 'player' && u.hp > 0);
        state.selectedUnitId = next ? next.id : null;
      }

      updateVisibility(state);
      checkVictory(state);
      return { ok: true, events };
    }

    default:
      return { ok: false, reason: `Ismeretlen akció: ${action.type}`, events };
  }
}

/**
 * Egyszerű, de taktikus ellenséges MI (látókúp-, füst-, fedezék- és sorozat-tudatos).
 */
export function runEnemyAI(state, events = []) {
  const enemies = state.units.filter((u) => u.team === 'enemy' && u.hp > 0);
  const players = state.units.filter((u) => u.team === 'player' && u.hp > 0);

  for (const enemy of enemies) {
    if (checkVictory(state)) break;
    enemy.ap = enemy.maxAp;
    enemy.overwatch = false;
    enemy.tilesMovedLastTurn = 0;
    enemy.suppression = Math.max(0, enemy.suppression - 2);

    const weapon = WEAPONS[enemy.weaponId];
    if (enemy.ammo <= 0 && enemy.ap >= weapon.reloadAP) {
      applyAction(state, { type: 'RELOAD', unitId: enemy.id });
    }

    // Látott célpontok keresése
    const seenPlayers = players.filter((p) => p.hp > 0 && canUnitSeeUnit(state, enemy, p));

    if (seenPlayers.length > 0) {
      // Legjobb várható találatú célpont és testrész (JA2 Weapons.cc logika: ha törzs <25% CTGT, váltson fejre)
      let best = null;
      for (const p of seenPlayers) {
        const torsoStats = calcShotStats(state, enemy, p, { bodyPart: 'torso' });
        const headStats = calcShotStats(state, enemy, p, { bodyPart: 'head' });
        let bodyPart = 'torso';
        let score = torsoStats.effective;
        if (torsoStats.ctgt < 25 && headStats.ctgt > torsoStats.ctgt * 2) {
          bodyPart = 'head';
          score = headStats.effective;
        }
        if (!best || score > best.score) {
          best = { target: p, bodyPart, score, dist: torsoStats.dist };
        }
      }

      if (best && enemy.ammo > 0) {
        const useBurst = weapon.burstSize > 0 && best.dist <= 8 && enemy.ammo >= 2;
        const burstAP = calcShotAPCost(enemy, best.target.x, best.target.y, { isBurst: true });
        const singleAP = calcShotAPCost(enemy, best.target.x, best.target.y, { isBurst: false, aimAP: 0 });

        if (useBurst && enemy.ap >= burstAP) {
          const res = applyAction(state, {
            type: 'SHOOT',
            unitId: enemy.id,
            targetId: best.target.id,
            bodyPart: best.bodyPart,
            isBurst: true,
          });
          events.push(...res.events);
        } else if (enemy.ap >= singleAP) {
          const extraAim = Math.min(2, enemy.ap - singleAP);
          const res = applyAction(state, {
            type: 'SHOOT',
            unitId: enemy.id,
            targetId: best.target.id,
            bodyPart: best.bodyPart,
            isBurst: false,
            aimAP: extraAim,
          });
          events.push(...res.events);
        }
      }
    } else if (players.length > 0) {
      // Nem lát senkit: forduljon a legközelebbi játékos irányába és lépjen közelebb fedezékbe
      const nearest = [...players].sort(
        (a, b) => getRangeTiles(enemy.x, enemy.y, a.x, a.y) - getRangeTiles(enemy.x, enemy.y, b.x, b.y)
      )[0];
      const desiredDir = getDirectionIndex(nearest.x - enemy.x, nearest.y - enemy.y);
      if (enemy.dir !== desiredDir) {
        applyAction(state, { type: 'TURN', unitId: enemy.id, dir: desiredDir });
      }
      // 1-2 lépés közeledés, ha nyitott
      const stepX = clamp(enemy.x + Math.sign(nearest.x - enemy.x), 0, state.map[0].length - 1);
      const stepY = clamp(enemy.y + Math.sign(nearest.y - enemy.y), 0, state.map.length - 1);
      if (isWalkable(state, stepX, stepY, enemy.id)) {
        const res = applyAction(state, { type: 'MOVE', unitId: enemy.id, x: stepX, y: stepY });
        events.push(...res.events);
      }
      // Ha maradt elég tartalék AP és lőszer, az őr Őrszem (Overwatch) pozíciót vesz fel
      if (enemy.hp > 0 && enemy.ammo > 0 && enemy.ap >= INTERRUPT_CONFIG.OVERWATCH_SETUP_AP + weapon.apCost) {
        const owRes = applyAction(state, { type: 'OVERWATCH', unitId: enemy.id });
        events.push(...owRes.events);
      }
    }
  }
}
