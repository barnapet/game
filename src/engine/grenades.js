// ============================================================================
// src/engine/grenades.js — Parabolikus 3D dobásfizika, fal-visszapattanás, robbanás
// JA2 Weapons.cc, Physics.cc és Explosion_Control.cc elvek alapján
// ============================================================================

import { TILE, COVER_Z } from '../config.js';
import { clamp, getRangeTiles, getUnitZ, has2DWallLOS, inBounds } from './ballistics.js';

/**
 * JA2 Weapons.cc CalcMaxTossRange: erő és gránát súly alapján (mezőkben).
 */
export function calcMaxThrowRange(unit, grenade) {
  const throwStr = Math.floor((unit.strength * 2 + 100) / 3);
  const weightDiv = Math.min(4, 3 + Math.floor((grenade.weight || 4) / 3));
  return Math.max(3, 2 + Math.floor(throwStr / weightDiv));
}

/**
 * JA2 Weapons.cc CalcThrownChanceToHit: ügyesség + célzás átlaga, távolsággörbe.
 */
export function calcThrowChance(unit, targetX, targetY, grenade, aimAP = 0) {
  const base = Math.floor((unit.dexterity + unit.marksmanship) / 2);
  const maxRange = calcMaxThrowRange(unit, grenade);
  const dist = getRangeTiles(unit.x, unit.y, targetX, targetY);

  let chance = base + clamp(aimAP, 0, 4) * 10;
  chance += Math.round((50 * 2 * (maxRange / 2 - dist)) / maxRange);

  if (dist > maxRange) {
    chance = Math.floor(chance / 2);
  }
  return clamp(chance, 5, 95);
}

/**
 * 3D parabolikus gránát-röppálya szimuláció.
 * - Alacsony fedezék fölött (z > 1.05) simán átível.
 * - Magas fal (z <= 3.20) megállítja és visszapattantja a fal előtti nyitott mezőre.
 */
export function simulateThrowTrajectory(map, startX, startY, startZ, targetX, targetY) {
  const dx = targetX - startX;
  const dy = targetY - startY;
  const dist = Math.hypot(dx, dy);

  if (dist < 0.01) {
    return {
      landX: startX,
      landY: startY,
      bounced: false,
      hitWallAt: null,
      points: [{ x: startX + 0.5, y: startY + 0.5, z: startZ, t: 0 }],
    };
  }

  // Ív csúcsmagassága: alacsony fedezéket (1.05) átrepüli, magas falat (3.20) viszont eltalálja
  const arcPeak = clamp(0.45 * dist + 0.8, 1.4, 2.45);
  const steps = Math.max(24, Math.ceil(dist * 12));
  const points = [];

  let lastOpenX = startX;
  let lastOpenY = startY;
  let bounced = false;
  let hitWallAt = null;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const wx = startX + 0.5 + dx * t;
    const wy = startY + 0.5 + dy * t;
    // Parabolikus magasság: indul startZ-ről, csúcs t=0.5-nél, földet ér t=1-nél (z=0)
    const baseLineZ = startZ * (1 - t);
    const parabola = 4 * t * (1 - t) * Math.max(0.4, arcPeak - startZ * 0.5);
    const wz = Math.max(0, baseLineZ + parabola);

    const tx = Math.floor(wx);
    const ty = Math.floor(wy);

    points.push({ x: wx, y: wy, z: wz, t });

    if (i === 0) continue;

    if (!inBounds(map, tx, ty)) {
      bounced = true;
      hitWallAt = { x: tx, y: ty, z: wz };
      break;
    }

    const tile = map[ty][tx];
    if (tile === TILE.HIGH_WALL && wz <= COVER_Z.HIGH_WALL) {
      bounced = true;
      hitWallAt = { x: tx, y: ty, z: wz };
      break;
    }

    // Ha nem fal, megjegyezzük az utolsó szabad/nem-fal mezőt (ütközés előtti visszapattanási mező)
    if (tile !== TILE.HIGH_WALL) {
      lastOpenX = tx;
      lastOpenY = ty;
    }
  }

  // Ha a célmező maga magas fal volt, akkor is visszapattan
  if (!bounced && (!inBounds(map, targetX, targetY) || map[targetY][targetX] === TILE.HIGH_WALL)) {
    bounced = true;
    hitWallAt = { x: targetX, y: targetY, z: 0 };
  }

  return {
    landX: bounced ? lastOpenX : targetX,
    landY: bounced ? lastOpenY : targetY,
    bounced,
    hitWallAt,
    points,
  };
}

/**
 * JA2 Explosion_Control.cc ReduceDamageAmount képlet:
 * - distance === 0 -> 100%
 * - distance < radius -> damage - floor(damage * distance / radius)
 * - distance === radius -> floor((damage / radius) / 2)
 */
export function reduceExplosionDamage(baseDamage, radius, distance) {
  if (radius <= 0) return distance === 0 ? baseDamage : 0;
  if (distance > radius) return 0;
  if (distance < radius) {
    return Math.max(0, baseDamage - Math.floor((baseDamage * distance) / radius));
  }
  return Math.max(0, Math.floor(baseDamage / radius / 2));
}

/**
 * Robbanás terjedése 2D fal-árnyékolással (magas fal mögött 0 sebzés!).
 * Visszaad egy Map-et: "x,y" -> { x, y, dist, damage }
 */
export function computeBlastSpread(map, centerX, centerY, radius, baseDamage) {
  const affected = new Map();
  if (!inBounds(map, centerX, centerY) || map[centerY][centerX] === TILE.HIGH_WALL) {
    return affected;
  }

  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const tx = centerX + dx;
      const ty = centerY + dy;
      if (!inBounds(map, tx, ty)) continue;
      if (map[ty][tx] === TILE.HIGH_WALL) continue;

      const rawDist = Math.hypot(dx, dy);
      if (rawDist > radius + 0.25) continue;

      // 2D fal-árnyékolás: magas fal teljes mértékben leárnyékolja a mögötte lévő mezőket
      if (!has2DWallLOS(map, centerX, centerY, tx, ty)) continue;

      const distBucket = Math.min(radius, Math.round(rawDist));
      const dmg = reduceExplosionDamage(baseDamage, radius, distBucket);
      if (dmg > 0) {
        affected.set(`${tx},${ty}`, { x: tx, y: ty, dist: distBucket, damage: dmg });
      }
    }
  }

  return affected;
}

/**
 * Mellédobás szórásának kiszámítása (JA2 Physics.cc CalculateLaunchItemParamsForThrow).
 */
export function resolveThrowScatter(map, unit, targetX, targetY, missBy, rng = Math.random) {
  if (missBy <= 0) return { x: targetX, y: targetY };
  const clampedMiss = clamp(missBy, 1, 30);
  const maxR = Math.min(3, Math.max(1, Math.ceil((clampedMiss / 30) * 3)));
  const dx = Math.round((rng() * 2 - 1) * maxR);
  const dy = Math.round((rng() * 2 - 1) * maxR);
  const sx = clamp(targetX + dx, 0, map[0].length - 1);
  const sy = clamp(targetY + dy, 0, map.length - 1);
  return { x: sx, y: sy };
}

export function getThrowStartZ(unit) {
  return getUnitZ(unit, 'firing');
}
