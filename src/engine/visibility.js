// ============================================================================
// src/engine/visibility.js — 8-irányú látókúp, Fog of War, Ghost, Hang és Füst
// JA2 OppList.cc, Points.cc, SmokeEffects.cc elvek alapján
// ============================================================================

import {
  TILE,
  DIRS,
  STANCES,
  VISION_BY_SECTOR,
  SMOKE_CONFIG,
} from '../config.js';
import { getRangeTiles, getUnitZ, inBounds, raycast25D } from './ballistics.js';

export function getDirectionIndex(dx, dy) {
  if (dx === 0 && dy === 0) return 0;
  const angle = Math.atan2(dy, dx); // -PI..PI, 0=Kelet (index 2)
  const deg = ((angle * 180) / Math.PI + 360 + 90) % 360; // 0=Észak
  return Math.round(deg / 45) % 8;
}

export function getSectorDiff(dirA, dirB) {
  const diff = Math.abs(dirA - dirB) % 8;
  return diff > 4 ? 8 - diff : diff; // 0..4
}

/**
 * JA2 Points.cc GetAPsToLook: állva/guggolva 1 AP, fekve 5 AP (2+1+2).
 */
export function getTurnAPCost(unit, newDir) {
  if (unit.dir === newDir) return 0;
  const stance = STANCES[unit.stance] || STANCES.stand;
  return stance.turnAP;
}

/**
 * JA2 OppList.cc DistanceVisible:
 * - Előre: 14m, 45°: 12m, Oldalra (90°): 8m, Hátra-oldal: 5m, Hátra (180°): 3m
 * - Füstben állva: max. 2 mező
 */
export function getVisionRange(unit, targetDir, smokeMap) {
  const sector = getSectorDiff(unit.dir, targetDir);
  let range = VISION_BY_SECTOR[sector] ?? 3;

  if (smokeMap && smokeMap.has(`${unit.x},${unit.y}`)) {
    range = Math.min(range, SMOKE_CONFIG.MAX_VISION_INSIDE);
  }
  return range;
}

/**
 * Ellenőrzi, hogy az observer látja-e a target egységet (látókúp + 2.5D LOS + füst).
 */
export function canUnitSeeUnit(state, observer, target) {
  if (!observer || !target || observer.hp <= 0 || target.hp <= 0) return false;
  if (observer.id === target.id) return true;

  const dist = getRangeTiles(observer.x, observer.y, target.x, target.y);
  const dirToTarget = getDirectionIndex(target.x - observer.x, target.y - observer.y);
  const maxRange = getVisionRange(observer, dirToTarget, state.smokeMap);

  if (dist > maxRange) return false;

  const z1 = getUnitZ(observer, 'los');
  const z2 = getUnitZ(target, 'los');
  const ray = raycast25D(state.map, state.smokeMap, observer.x, observer.y, z1, target.x, target.y, z2);

  // Fal, tömör alacsony fedezék (pl. mögötte fekvő) vagy >=2 füstmező blokkolja a látást
  if (ray.blockedByWall || ray.blockedByCover || ray.smokeBlocked) {
    return false;
  }

  return true;
}

/**
 * Ellenőrzi, hogy egy egység lát-e egy adott pályamezőt (FoW térképréteghez).
 */
export function canUnitSeeTile(state, observer, tx, ty) {
  if (!observer || observer.hp <= 0) return false;
  if (observer.x === tx && observer.y === ty) return true;

  const dist = getRangeTiles(observer.x, observer.y, tx, ty);
  const dirToTile = getDirectionIndex(tx - observer.x, ty - observer.y);
  const maxRange = getVisionRange(observer, dirToTile, state.smokeMap);
  if (dist > maxRange) return false;

  const z1 = getUnitZ(observer, 'los');
  const z2 = STANCES.stand.losZ; // Mezőre nézés álló szemmagasságra
  const ray = raycast25D(state.map, state.smokeMap, observer.x, observer.y, z1, tx, ty, z2);
  return !ray.blockedByWall && !ray.smokeBlocked;
}

/**
 * Csapat-szintű Fog of War és Ghost (utoljára látott pozíció) újraszámítása.
 * JAVÍTOTT 14-es teszt logika: eltárolja az előzőleg látott ellenségeket, és ha egy élő
 * ellenség kikerül a csapat látómezejéből, biztosan létrehozza a Ghost markert.
 */
export function updateVisibility(state) {
  const prevVisibleEnemies = new Set(state.visibleEnemyIds);
  const newVisibleTiles = new Set();
  const newVisibleEnemies = new Set();

  const h = state.map.length;
  const w = state.map[0].length;
  const playerUnits = state.units.filter((u) => u.team === 'player' && u.hp > 0);
  const enemyUnits = state.units.filter((u) => u.team === 'enemy' && u.hp > 0);

  for (const unit of playerUnits) {
    const uKey = `${unit.x},${unit.y}`;
    newVisibleTiles.add(uKey);
    state.exploredTiles.add(uKey);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (Math.hypot(x - unit.x, y - unit.y) > 14.5) continue;
        if (canUnitSeeTile(state, unit, x, y)) {
          const key = `${x},${y}`;
          newVisibleTiles.add(key);
          state.exploredTiles.add(key);
        }
      }
    }

    for (const enemy of enemyUnits) {
      if (canUnitSeeUnit(state, unit, enemy)) {
        newVisibleEnemies.add(enemy.id);
      }
    }
  }

  // Ghost frissítés: ha korábban láttuk, de most nem (és még él) -> Ghost!
  for (const enemy of enemyUnits) {
    if (newVisibleEnemies.has(enemy.id)) {
      state.ghosts.delete(enemy.id);
      state.lastSeenEnemyPos.set(enemy.id, { x: enemy.x, y: enemy.y });
    } else if (prevVisibleEnemies.has(enemy.id)) {
      const last = state.lastSeenEnemyPos.get(enemy.id) || { x: enemy.x, y: enemy.y };
      state.ghosts.set(enemy.id, {
        id: enemy.id,
        name: enemy.name,
        x: last.x,
        y: last.y,
        turn: state.turn,
      });
    }
  }

  // Halott ellenségek ghostjainak törlése
  for (const unit of state.units) {
    if (unit.team === 'enemy' && unit.hp <= 0) {
      state.ghosts.delete(unit.id);
    }
  }

  state.visibleTiles = newVisibleTiles;
  state.visibleEnemyIds = newVisibleEnemies;
}

/**
 * Hangjelzés generálása (JA2 OppList.cc ProcessNoise):
 * Ha a játékos csapata nem látja a zajforrást, de legalább egy katona hallótávolságán
 * belül van, hangmarker kerül a térképre.
 */
export function registerSound(state, x, y, volume, kind = 'gunfire', sourceUnit = null) {
  if (volume <= 0) return false;
  if (sourceUnit && sourceUnit.team === 'player') return false;
  if (sourceUnit && state.visibleEnemyIds.has(sourceUnit.id)) return false;

  const listeners = state.units.filter((u) => u.team === 'player' && u.hp > 0);
  let heard = false;
  for (const listener of listeners) {
    const dist = getRangeTiles(listener.x, listener.y, x, y);
    if (volume - (dist - 1) > 0) {
      heard = true;
      break;
    }
  }

  if (heard) {
    state.soundMarkers.push({
      x,
      y,
      kind,
      volume,
      turn: state.turn,
    });
  }
  return heard;
}

/**
 * Füstterjedés kiszámítása egyetlen felhőre (JA2 Explosion_Control.cc SpreadEffect elv):
 * - Magas fal teljesen megállítja.
 * - Alacsony fedezék 1 egységgel csökkenti a maradék hatótávot, így átkúszik rajta.
 */
export function computeSmokeSpread(map, centerX, centerY, radius) {
  const tiles = new Map(); // "x,y" -> dist
  if (!inBounds(map, centerX, centerY) || map[centerY][centerX] === TILE.HIGH_WALL) {
    return tiles;
  }

  // Dijkstra-szerű költségalapú terjedés: üres mező költség 1, alacsony fedezék +1 (össz. 2), fal tiltva
  // Átlós lépés 1.4, hogy kerek legyen a felhő
  const bestCost = new Map();
  const queue = [{ x: centerX, y: centerY, cost: 0 }];
  const startKey = `${centerX},${centerY}`;
  bestCost.set(startKey, 0);
  tiles.set(startKey, 0);

  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift();
    if (cur.cost > bestCost.get(`${cur.x},${cur.y}`)) continue;

    for (let d = 0; d < 8; d++) {
      const nx = cur.x + DIRS[d].dx;
      const ny = cur.y + DIRS[d].dy;
      if (!inBounds(map, nx, ny)) continue;

      const tile = map[ny][nx];
      if (tile === TILE.HIGH_WALL) continue;

      // Átlós sarkoknál ne szivárogjon át két magas fal között
      if (d % 2 === 1) {
        if (map[cur.y][nx] === TILE.HIGH_WALL && map[ny][cur.x] === TILE.HIGH_WALL) {
          continue;
        }
      }

      const stepBase = d % 2 === 1 ? 1.4 : 1.0;
      const coverPenalty = tile === TILE.LOW_COVER ? 1.0 : 0.0;
      const nextCost = cur.cost + stepBase + coverPenalty;

      if (nextCost <= radius + 0.05) {
        const key = `${nx},${ny}`;
        if (!bestCost.has(key) || nextCost < bestCost.get(key)) {
          bestCost.set(key, nextCost);
          tiles.set(key, Math.round(nextCost));
          queue.push({ x: nx, y: ny, cost: nextCost });
        }
      }
    }
  }

  return tiles;
}

export function rebuildSmokeMap(state) {
  const smokeMap = new Map(); // "x,y" -> { density: 'dense'|'dissipating', age, remaining }
  for (const cloud of state.smokeClouds) {
    const spread = computeSmokeSpread(state.map, cloud.x, cloud.y, cloud.radius);
    const remaining = cloud.duration - cloud.age;
    const density = remaining <= 2 ? 'dissipating' : 'dense';

    for (const key of spread.keys()) {
      const prev = smokeMap.get(key);
      if (!prev || (prev.density === 'dissipating' && density === 'dense')) {
        smokeMap.set(key, { density, age: cloud.age, remaining });
      }
    }
  }
  state.smokeMap = smokeMap;
}

export function spawnSmokeCloud(state, x, y, grenadeDef, ownerId = null) {
  const cloud = {
    id: `smk_${state.nextEntityId++}`,
    x,
    y,
    age: 0,
    duration: grenadeDef.duration ?? 4,
    radius: grenadeDef.initialRadius ?? 1,
    maxRadius: grenadeDef.maxRadius ?? 2,
    ownerId,
  };
  state.smokeClouds.push(cloud);
  rebuildSmokeMap(state);
  updateVisibility(state);
  return cloud;
}

/**
 * JA2 SmokeEffects.cc DecaySmokeEffects:
 * Körök végén minden felhő öregszik (+1), R=1 -> R=2-re tágul, utolsó 2 körben oszlik,
 * duration elérésekor eltűnik.
 */
export function decaySmokeClouds(state) {
  const remaining = [];
  for (const cloud of state.smokeClouds) {
    cloud.age += 1;
    if (cloud.age < cloud.duration) {
      if (cloud.radius < cloud.maxRadius) {
        cloud.radius += 1;
      }
      remaining.push(cloud);
    }
  }
  state.smokeClouds = remaining;
  rebuildSmokeMap(state);
  updateVisibility(state);
}
