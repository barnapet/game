// ============================================================================
// src/engine/ballistics.js — 2.5D raycast, CTH x CTGT, sebzés és sorozat-visszarúgás
// JA2 Weapons.cc és LOS.cc elvek alapján (teljesen DOM-független)
// ============================================================================

import { TILE, COVER_Z, STANCES, WEAPONS, SMOKE_CONFIG } from '../config.js';

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function getRangeTiles(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

export function inBounds(map, x, y) {
  return y >= 0 && y < map.length && x >= 0 && x < map[0].length;
}

export function getUnitZ(unit, part = 'torso') {
  const s = STANCES[unit.stance] || STANCES.stand;
  switch (part) {
    case 'los': return s.losZ;
    case 'firing': return s.firingZ;
    case 'head': return s.headZ;
    case 'legs': return s.legsZ;
    case 'torso':
    default:
      return s.torsoZ;
  }
}

/**
 * 2D fal-ellenőrzés (robbanásterjedés és fal-árnyékolás számára).
 * Igazat ad vissza, ha nincs HIGH_WALL a két mező középpontja között.
 */
export function has2DWallLOS(map, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist === 0) return true;

  const steps = Math.max(12, Math.ceil(dist * 10));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const tx = Math.floor(x1 + 0.5 + dx * t);
    const ty = Math.floor(y1 + 0.5 + dy * t);
    if (tx === x1 && ty === y1) continue;
    if (tx === x2 && ty === y2) continue;
    if (!inBounds(map, tx, ty)) return false;
    if (map[ty][tx] === TILE.HIGH_WALL) return false;
  }
  return true;
}

/**
 * 2.5D magassági raycast két 3D pont között.
 * Kiszámítja a fizikai átjutási esélyt (CTGT), a füstmezők számát és az oldalnézeti profilpontokat.
 */
export function raycast25D(map, smokeMap, x1, y1, z1, x2, y2, z2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dz = z2 - z1;
  const dist2D = Math.hypot(dx, dy);

  if (dist2D < 0.001) {
    return {
      ctgt: 100,
      blockedByWall: false,
      blockedByCover: false,
      smokeTiles: 0,
      smokeBlocked: false,
      clearLOS: true,
      obstacles: [],
      dist2D: 0,
    };
  }

  const steps = Math.max(24, Math.ceil(dist2D * 14));
  let ctgtFactor = 1.0;
  let blockedByWall = false;
  let blockedByCover = false;

  const coverTileHits = new Map(); // key -> 'graze' | 'solid'
  const seenSmokeTiles = new Set();
  const obstacles = [];

  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const wx = x1 + 0.5 + dx * t;
    const wy = y1 + 0.5 + dy * t;
    const wz = z1 + dz * t;
    const tx = Math.floor(wx);
    const ty = Math.floor(wy);

    if (!inBounds(map, tx, ty)) {
      blockedByWall = true;
      ctgtFactor = 0;
      break;
    }

    const key = `${tx},${ty}`;
    const isStartTile = tx === x1 && ty === y1;
    const isEndTile = tx === x2 && ty === y2;

    // Füst ellenőrzése (minden keresztezett füstmező egyszer számít)
    if (smokeMap && smokeMap.has(key) && !isStartTile) {
      if (!seenSmokeTiles.has(key)) {
        seenSmokeTiles.add(key);
        obstacles.push({ type: 'smoke', x: tx, y: ty, t, z: wz });
      }
    }

    if (isStartTile || isEndTile) continue;

    const tile = map[ty][tx];

    if (tile === TILE.HIGH_WALL) {
      if (wz <= COVER_Z.HIGH_WALL) {
        blockedByWall = true;
        ctgtFactor = 0;
        obstacles.push({ type: 'wall', x: tx, y: ty, t, z: wz, height: COVER_Z.HIGH_WALL });
        break;
      }
    } else if (tile === TILE.LOW_COVER) {
      const distFromStart = dist2D * t;
      // JA2 CLOSE_TO_FIRER: ha a lövő közvetlenül a fedezék mögött áll/guggol, átlő fölötte
      if (distFromStart <= 1.25 && z1 >= COVER_Z.LOW_GRAZE_TOP) {
        continue;
      }

      // Ha a sugár a fedezékmezőn belül bármely ponton a tömör zóna alá süllyed, elakad
      if (wz < COVER_Z.LOW_SOLID) {
        coverTileHits.set(key, 'solid');
        blockedByCover = true;
        ctgtFactor = 0;
        obstacles.push({ type: 'low_solid', x: tx, y: ty, t, z: wz, height: COVER_Z.LOW_GRAZE_TOP });
        break;
      } else if (wz < COVER_Z.LOW_GRAZE_TOP && !coverTileHits.has(key)) {
        coverTileHits.set(key, 'graze');
        ctgtFactor *= COVER_Z.LOW_GRAZE_CTGT;
        obstacles.push({ type: 'low_graze', x: tx, y: ty, t, z: wz, height: COVER_Z.LOW_GRAZE_TOP });
      }
    }
  }

  const smokeTiles = seenSmokeTiles.size;
  const smokeBlocked = smokeTiles >= SMOKE_CONFIG.BLOCK_LOS_TILES;
  const ctgt = Math.round(ctgtFactor * 100);
  const clearLOS = !blockedByWall && !blockedByCover && !smokeBlocked;

  return {
    ctgt,
    blockedByWall,
    blockedByCover,
    smokeTiles,
    smokeBlocked,
    clearLOS,
    obstacles,
    dist2D,
  };
}

/**
 * JA2 Weapons.cc CalcChanceToHitGun alapú találati esély (CTH) + CTGT bontás.
 */
export function calcShotStats(state, attacker, target, opts = {}) {
  const weapon = WEAPONS[attacker.weaponId];
  const bodyPart = opts.bodyPart || 'torso';
  const isBurst = Boolean(opts.isBurst);
  const aimAP = isBurst ? 0 : clamp(opts.aimAP ?? 0, 0, 4);
  const burstShotIndex = opts.burstShotIndex ?? 0;

  const z1 = getUnitZ(attacker, 'firing');
  const z2 = getUnitZ(target, bodyPart);
  const ray = raycast25D(state.map, state.smokeMap, attacker.x, attacker.y, z1, target.x, target.y, z2);
  const dist = ray.dist2D;

  // 1. Alap célzás
  let cth = attacker.marksmanship;

  // 2. Ismétlési bónusz ugyanarra a célpontra
  if (attacker.lastTargetId === target.id) {
    cth += 10;
  }

  // 3. Lövő testhelyzet bónusz / közelharci fekvő büntetés
  if (attacker.stance === 'crouch') {
    cth += Math.min(10, Math.floor(dist));
  } else if (attacker.stance === 'prone') {
    if (dist > 2) {
      cth += Math.min(20, Math.floor(dist));
    } else if (target.stance === 'stand') {
      // JA2: közelről fekve álló célpontra nehezebb célozni
      const partFactor = bodyPart === 'head' ? 4 : bodyPart === 'torso' ? 3 : 2;
      const pen = Math.max(0, (partFactor - Math.floor(dist)) * 10);
      cth -= pen;
    }
  }

  // 4. Extra célzás AP (+10% / AP, sorozat módban tiltva)
  if (!isBurst && aimAP > 0) {
    cth += aimAP * 10;
  }

  // 5. Sorozatlövés visszarúgás-levonás (AUTO képesség felezi)
  if (isBurst && burstShotIndex > 0) {
    let penalty = weapon.burstPenalty * burstShotIndex;
    if (attacker.traits && attacker.traits.includes('AUTO')) {
      penalty = Math.floor(penalty / 2);
    }
    cth -= penalty;
  }

  // 6. Testrész célzási módosító (Fej: -3%/mező, Láb: -1%/mező)
  if (bodyPart === 'head') {
    cth -= Math.round(3 * dist);
  } else if (bodyPart === 'legs') {
    cth -= Math.round(1 * dist);
  }

  // 7. Távolsággörbe (JA2 NORMAL_RANGE = 9 mező: ±3%/mező)
  cth += Math.round(3 * (9 - dist));

  // Fegyver hatótáv harmadán túl enyhe esés
  const rangePenalty = Math.floor(((weapon.range - dist * 3) * 10) / 17);
  if (rangePenalty < 0) {
    cth += rangePenalty;
  }

  // 8. Célpont testhelyzet és mozgás levonás
  const tgtStance = STANCES[target.stance] || STANCES.stand;
  if (tgtStance.targetPenaltyMax > 0 && dist > 1.5) {
    cth -= Math.min(tgtStance.targetPenaltyMax, Math.round(3 * (dist - 1)));
  }
  if (target.tilesMovedLastTurn > 0) {
    cth -= Math.min(30, Math.floor((target.tilesMovedLastTurn * 3) / 2));
  }

  // 9. Füst levonás (1 mező: -20%, >=2 mező: vaktűz -40%)
  if (ray.smokeTiles === 1) {
    cth -= SMOKE_CONFIG.ONE_TILE_CTH_PENALTY;
  } else if (ray.smokeTiles >= SMOKE_CONFIG.BLOCK_LOS_TILES) {
    cth -= 40;
  }

  // 10. Sérülés és elnyomás (suppression) hatása
  if (attacker.hp < attacker.maxHp) {
    const missingRatio = (attacker.maxHp - attacker.hp) / attacker.maxHp;
    cth -= Math.round(cth * missingRatio * 0.45);
  }
  if (attacker.suppression > 0) {
    cth -= Math.min(25, attacker.suppression * 5);
  }

  // 11. Maximális hatótávon túl felezés (JA2: iChance /= 2)
  if (dist > weapon.range) {
    cth = Math.floor(cth / 2);
  }

  cth = clamp(Math.round(cth), 1, 95);
  const effective = Math.round((cth * ray.ctgt) / 100);

  return {
    cth,
    ctgt: ray.ctgt,
    effective,
    dist,
    ray,
    bodyPart,
    aimAP,
    isBurst,
    burstShotIndex,
  };
}

/**
 * JA2 BulletImpact alapú sebzésszámítás.
 * hitBy = (cth - roll), minél pontosabb a lövés, annál nagyobb a bónusz (max +50%).
 */
export function calcBulletDamage(weapon, bodyPart, hitBy, rng = Math.random) {
  const fluke = Math.floor(rng() * 51) - 25; // -25%..+25%
  const aimBonus = Math.min(50, Math.max(0, Math.floor(hitBy / 2)));
  let dmg = Math.max(1, Math.round((weapon.damage * (100 + fluke + aimBonus)) / 100));

  let knockedDown = false;
  if (bodyPart === 'head') {
    dmg = Math.round(dmg * 1.5);
  } else if (bodyPart === 'legs') {
    dmg = Math.max(1, Math.round(dmg * 0.5));
    if (dmg >= 10) knockedDown = true;
  }

  return { damage: dmg, knockedDown };
}
