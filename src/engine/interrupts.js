// ============================================================================
// src/engine/interrupts.js — JA2-alapú Megszakítás (Interrupt Duel) és Őrszem
// Látókúp, tartalékolt AP, Őrszem fókusz, füst-zavarás és elnyomás alapján.
// Teljesen DOM-független.
// ============================================================================

import { WEAPONS, INTERRUPT_CONFIG } from '../config.js';
import { getRangeTiles, getUnitZ, raycast25D } from './ballistics.js';
import {
  getDirectionIndex,
  getSectorDiff,
  getTurnAPCost,
  canUnitSeeUnit,
  registerSound,
} from './visibility.js';

/**
 * Kiszámítja, hogy egy figyelő (watcher) megszakíthatja-e a mozgó (mover) egységet.
 * Részletes pontbontást ad vissza (teszteléshez és UI elemzéshez is).
 */
export function calcInterruptDuel(state, watcher, mover) {
  if (!watcher || !mover || watcher.hp <= 0 || mover.hp <= 0) {
    return { canInterrupt: false, willInterrupt: false, reason: 'invalid_unit' };
  }
  if (watcher.team === mover.team) {
    return { canInterrupt: false, willInterrupt: false, reason: 'same_team' };
  }
  if (watcher.ammo <= 0) {
    return { canInterrupt: false, willInterrupt: false, reason: 'no_ammo' };
  }

  const weapon = WEAPONS[watcher.weaponId];
  if (!weapon) {
    return { canInterrupt: false, willInterrupt: false, reason: 'no_weapon' };
  }

  const dirToMover = getDirectionIndex(mover.x - watcher.x, mover.y - watcher.y);
  const sector = getSectorDiff(watcher.dir, dirToMover);

  // Háttal / hátra-oldalról nem lehet reflexből megszakítani
  if (sector > INTERRUPT_CONFIG.MAX_SECTOR) {
    return {
      canInterrupt: false,
      willInterrupt: false,
      reason: 'out_of_arc',
      sector,
      dirToMover,
    };
  }

  // Látóvonal, látókúp-távolság és sűrű füst (>=2 mező vagy füstben állva >2m) ellenőrzése
  if (!canUnitSeeUnit(state, watcher, mover)) {
    return {
      canInterrupt: false,
      willInterrupt: false,
      reason: 'no_los_or_smoke',
      sector,
      dirToMover,
    };
  }

  // Tartalékolt AP ellenőrzése: fedeznie kell a forgást + alap lövés AP-t
  const turnAP = getTurnAPCost(watcher, dirToMover);
  const neededAP = weapon.apCost + turnAP;
  if (watcher.ap < neededAP) {
    return {
      canInterrupt: false,
      willInterrupt: false,
      reason: 'no_ap',
      sector,
      dirToMover,
      turnAP,
      neededAP,
      availableAP: watcher.ap,
    };
  }

  const dist = getRangeTiles(watcher.x, watcher.y, mover.x, mover.y);
  const z1 = getUnitZ(watcher, 'los');
  const z2 = getUnitZ(mover, 'los');
  const ray = raycast25D(state.map, state.smokeMap, watcher.x, watcher.y, z1, mover.x, mover.y, z2);

  // Aktív Őrszem bónusz csak az elülső 90°-os figyelési kúpban (szektor 0 vagy 1)
  const isOverwatch = Boolean(watcher.overwatch && sector <= 1);
  const sectorBonus = INTERRUPT_CONFIG.SECTOR_BONUS[sector] ?? -8;
  const smokePenalty = ray.smokeTiles === 1 ? INTERRUPT_CONFIG.ONE_SMOKE_PENALTY : 0;
  const watcherSuppPen = (watcher.suppression || 0) * INTERRUPT_CONFIG.SUPPRESSION_PENALTY;
  const proximityBonus = Math.max(0, 12 - Math.floor(dist));

  const watcherPts =
    watcher.ap * INTERRUPT_CONFIG.AP_WEIGHT +
    Math.floor((watcher.dexterity || 70) / 4) +
    sectorBonus +
    (isOverwatch ? INTERRUPT_CONFIG.OVERWATCH_PTS_BONUS : 0) +
    proximityBonus -
    smokePenalty -
    watcherSuppPen;

  const moverStanceBonus = INTERRUPT_CONFIG.MOVER_STANCE_BONUS[mover.stance] ?? 0;
  const moverSuppPen = (mover.suppression || 0) * INTERRUPT_CONFIG.SUPPRESSION_PENALTY;

  const moverPts =
    mover.ap * INTERRUPT_CONFIG.AP_WEIGHT +
    Math.floor((mover.dexterity || 70) / 4) +
    moverStanceBonus -
    moverSuppPen;

  return {
    canInterrupt: true,
    willInterrupt: watcherPts > moverPts,
    reason: watcherPts > moverPts ? 'interrupt' : 'lost_duel',
    watcherPts,
    moverPts,
    neededAP,
    turnAP,
    sector,
    dirToMover,
    dist,
    smokeTiles: ray.smokeTiles,
    isOverwatch,
  };
}

/**
 * Mozgási lépés után feloldja az összes lehetséges Megszakítást / Őrszem lövést.
 * A legmagasabb párbaj-előnnyel rendelkező figyelő lő elsőként (JA2 prioritás).
 * Reakciólövés esetén a mozgó egység azonnal megáll (stopped = true).
 */
export function resolveMovementInterrupts(state, mover, events, triggeredWatchers, helpers) {
  const { resolveSingleBullet, addLog, checkVictory } = helpers;

  const candidates = [];
  for (const watcher of state.units) {
    if (watcher.hp <= 0 || watcher.team === mover.team) continue;
    if (triggeredWatchers && triggeredWatchers.has(watcher.id)) continue;

    const duel = calcInterruptDuel(state, watcher, mover);
    if (duel.canInterrupt && duel.willInterrupt) {
      candidates.push({ watcher, duel });
    }
  }

  if (candidates.length === 0) {
    return { triggeredCount: 0, stopped: false };
  }

  // JA2 gBestToMakeSighting rendezés: a legnagyobb párbaj-előny lő először
  candidates.sort(
    (a, b) => (b.duel.watcherPts - b.duel.moverPts) - (a.duel.watcherPts - a.duel.moverPts)
  );

  let triggeredCount = 0;
  let stopped = false;

  for (const { watcher, duel } of candidates) {
    if (mover.hp <= 0) break;
    if (watcher.hp <= 0 || watcher.ammo <= 0 || watcher.ap < duel.neededAP) continue;
    if (!canUnitSeeUnit(state, watcher, mover)) continue;

    if (triggeredWatchers) triggeredWatchers.add(watcher.id);

    const weapon = WEAPONS[watcher.weaponId];
    watcher.dir = duel.dirToMover;
    watcher.ap = Math.max(0, watcher.ap - duel.neededAP);
    watcher.ammo = Math.max(0, watcher.ammo - 1);

    // Őrszem aktív marad, ha maradt még AP és lőszer újabb reakcióra, különben kikapcsol
    if (watcher.overwatch && (watcher.ap < weapon.apCost || watcher.ammo <= 0)) {
      watcher.overwatch = false;
    }

    // Aktív Őrszem +10% CTH felkészült célzást kap (aimAP: 1), normál megszakítás 0
    const aimBonusSteps = duel.isOverwatch ? Math.round(INTERRUPT_CONFIG.OVERWATCH_CTH_BONUS / 10) : 0;
    const res = resolveSingleBullet(
      state,
      watcher,
      mover,
      { bodyPart: 'torso', aimAP: aimBonusSteps, isBurst: false },
      events
    );

    registerSound(state, watcher.x, watcher.y, weapon.volume, 'gunfire', watcher);

    events.push({
      type: 'INTERRUPT',
      watcherId: watcher.id,
      moverId: mover.id,
      watcherX: watcher.x,
      watcherY: watcher.y,
      isOverwatch: duel.isOverwatch,
      watcherPts: duel.watcherPts,
      moverPts: duel.moverPts,
      hit: res.hit,
      damage: res.damage,
    });

    const label = duel.isOverwatch ? 'ŐRSZEM!' : 'MEGSZAKÍTÁS!';
    if (res.hit) {
      addLog(
        state,
        `${label} ${watcher.name} reagált (${duel.watcherPts} vs ${duel.moverPts}) -> ${mover.name} (-${res.damage} HP).`,
        'combat'
      );
    } else {
      addLog(
        state,
        `${label} ${watcher.name} rálőtt ${mover.name}-re (${duel.watcherPts} vs ${duel.moverPts}), de mellément.`,
        'combat'
      );
    }

    triggeredCount += 1;
    stopped = true;
    checkVictory(state);
  }

  return { triggeredCount, stopped };
}

/**
 * UI előnézethez: megmondja, hogy egy látható ellenség aktív Őrszeméből
 * fenyegeti-e a célmezőt (nem szivárogtat ki FoW-ban rejtett ellenséget).
 */
export function getVisibleOverwatchThreats(state, mover, tileX, tileY, fowEnabled = true) {
  const virtualMover = { ...mover, x: tileX, y: tileY };
  const threats = [];

  for (const enemy of state.units) {
    if (enemy.hp <= 0 || enemy.team === mover.team) continue;
    if (fowEnabled && !state.visibleEnemyIds.has(enemy.id)) continue;
    if (!enemy.overwatch) continue;

    const duel = calcInterruptDuel(state, enemy, virtualMover);
    if (duel.canInterrupt && duel.willInterrupt) {
      threats.push({ enemy, duel });
    }
  }
  return threats;
}
