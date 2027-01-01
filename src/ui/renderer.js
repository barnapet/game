// ============================================================================
// src/ui/renderer.js — Harctér Canvas és 2.5D Oldalnézeti Keresztmetszet
// ============================================================================

import { TILE, DIRS, COVER_Z, STANCES, GRENADES } from '../config.js';
import { getUnitZ, raycast25D, calcShotStats } from '../engine/ballistics.js';
import {
  canUnitSeeTile,
  getDirectionIndex,
  getSectorDiff,
  getTurnAPCost,
  computeSmokeSpread,
} from '../engine/visibility.js';
import { simulateThrowTrajectory, computeBlastSpread, getThrowStartZ } from '../engine/grenades.js';
import { getActiveUnit, getUnitAt, findPath, calcShotAPCost } from '../engine/game.js';
import { getVisibleOverwatchThreats } from '../engine/interrupts.js';

export class TacticalRenderer {
  constructor(mapCanvas, profileCanvas) {
    this.mapCanvas = mapCanvas;
    this.mapCtx = mapCanvas.getContext('2d');
    this.profileCanvas = profileCanvas;
    this.profileCtx = profileCanvas.getContext('2d');
    this.tileSize = 40;
    this.effects = [];
  }

  resize(mapCols, mapRows) {
    const parent = this.mapCanvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const cssW = Math.max(300, Math.floor(rect.width));
    const cssH = Math.max(200, Math.floor((cssW * mapRows) / mapCols));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.mapCanvas.width = Math.floor(cssW * dpr);
    this.mapCanvas.height = Math.floor(cssH * dpr);
    this.mapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cssW = cssW;
    this.cssH = cssH;
    this.tileSize = cssW / mapCols;

    // 2.5D profil canvas méretezése
    const pRect = this.profileCanvas.getBoundingClientRect();
    if (pRect.width > 50) {
      const pW = Math.floor(pRect.width);
      const pH = 118;
      this.profileCanvas.width = Math.floor(pW * dpr);
      this.profileCanvas.height = Math.floor(pH * dpr);
      this.profileCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.pW = pW;
      this.pH = pH;
    }
  }

  screenToTile(clientX, clientY, mapCols, mapRows) {
    const rect = this.mapCanvas.getBoundingClientRect();
    const x = Math.floor(((clientX - rect.left) / rect.width) * mapCols);
    const y = Math.floor(((clientY - rect.top) / rect.height) * mapRows);
    if (x < 0 || x >= mapCols || y < 0 || y >= mapRows) return null;
    return { x, y };
  }

  pushEvents(events) {
    const now = performance.now();
    for (const ev of events) {
      if (ev.type === 'BULLET') {
        const delay = ev.isBurst ? ev.shotIndex * 85 : 0;
        this.effects.push({
          kind: 'tracer',
          fromX: ev.fromX + 0.5,
          fromY: ev.fromY + 0.5,
          toX: ev.toX + 0.5,
          toY: ev.toY + 0.5,
          hit: ev.hit,
          blockedByCover: ev.blockedByCover,
          damage: ev.damage,
          start: now + delay,
          duration: 240,
        });
        this.effects.push({
          kind: 'float',
          x: ev.toX + 0.5,
          y: ev.toY + 0.25 - ev.shotIndex * 0.16,
          text: ev.hit ? `-${ev.damage}` : ev.blockedByCover ? 'FEDEZÉK!' : 'MELLÉ',
          color: ev.hit ? '#f87171' : ev.blockedByCover ? '#fbbf24' : '#94a3b8',
          start: now + delay + 90,
          duration: 850,
        });
      } else if (ev.type === 'EXPLOSION') {
        this.effects.push({
          kind: 'explosion',
          x: ev.x + 0.5,
          y: ev.y + 0.5,
          tiles: ev.tiles || [],
          start: now,
          duration: 520,
        });
      } else if (ev.type === 'GRENADE_THROW') {
        this.effects.push({
          kind: 'grenade_arc',
          points: ev.points || [],
          isSmoke: ev.kind === 'smoke',
          start: now,
          duration: 380,
        });
      } else if (ev.type === 'INTERRUPT') {
        this.effects.push({
          kind: 'interrupt_ring',
          x: ev.watcherX + 0.5,
          y: ev.watcherY + 0.5,
          isOverwatch: Boolean(ev.isOverwatch),
          start: now,
          duration: 720,
        });
        this.effects.push({
          kind: 'interrupt_banner',
          x: ev.watcherX + 0.5,
          y: ev.watcherY - 0.15,
          text: ev.isOverwatch ? 'ŐRSZEM!' : 'MEGSZAKÍTÁS!',
          sub: `${ev.watcherPts} vs ${ev.moverPts}`,
          isOverwatch: Boolean(ev.isOverwatch),
          start: now,
          duration: 1250,
        });
      }
    }
  }

  render(state, uiState) {
    const now = performance.now();
    this.effects = this.effects.filter((fx) => now < fx.start + fx.duration);

    const rows = state.map.length;
    const cols = state.map[0].length;
    if (!this.cssW) this.resize(cols, rows);

    const ctx = this.mapCtx;
    const ts = this.tileSize;
    ctx.clearRect(0, 0, this.cssW, this.cssH);

    // 1. Alap mezők (talaj, alacsony fedezék, magas fal)
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const px = x * ts;
        const py = y * ts;
        const tile = state.map[y][x];

        // Talaj sakktábla árnyalat
        ctx.fillStyle = (x + y) % 2 === 0 ? '#121925' : '#101622';
        ctx.fillRect(px, py, ts, ts);

        if (tile === TILE.LOW_COVER) {
          ctx.fillStyle = '#5c4b37';
          ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
          ctx.strokeStyle = '#927958';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px + 3, py + 3, ts - 6, ts - 6);
          // Homokzsák csíkok
          ctx.strokeStyle = 'rgba(0,0,0,0.35)';
          ctx.beginPath();
          ctx.moveTo(px + 4, py + ts * 0.5);
          ctx.lineTo(px + ts - 4, py + ts * 0.5);
          ctx.stroke();
        } else if (tile === TILE.HIGH_WALL) {
          ctx.fillStyle = '#263042';
          ctx.fillRect(px, py, ts, ts);
          ctx.fillStyle = '#334155';
          ctx.fillRect(px + 2, py + 2, ts - 4, ts - 6);
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 1;
          ctx.strokeRect(px + 1, py + 1, ts - 2, ts - 2);
        }

        // Rácsvonal
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
        ctx.lineWidth = 1;
        ctx.strokeRect(px, py, ts, ts);
      }
    }

    // 2. Látókúp réteg (Aktív / Csapat / Ki)
    const activeUnit = getActiveUnit(state);
    if (uiState.visionMode !== 'off') {
      const observers =
        uiState.visionMode === 'active'
          ? activeUnit && activeUnit.hp > 0
            ? [activeUnit]
            : []
          : state.units.filter((u) => u.team === 'player' && u.hp > 0);

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          let seen = false;
          for (const obs of observers) {
            if (canUnitSeeTile(state, obs, x, y)) {
              seen = true;
              break;
            }
          }
          if (seen) {
            ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
            ctx.fillRect(x * ts, y * ts, ts, ts);
          }
        }
      }
    }

    // 3. Fog of War árnyékolás
    if (uiState.fowEnabled) {
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const key = `${x},${y}`;
          if (!state.visibleTiles.has(key)) {
            ctx.fillStyle = state.exploredTiles.has(key)
              ? 'rgba(6, 10, 18, 0.56)'
              : 'rgba(3, 6, 12, 0.86)';
            ctx.fillRect(x * ts, y * ts, ts, ts);
          }
        }
      }
    }

    // 3b. Borostyán Őrszem-látókúp (elülső 90°-os figyelési zóna: szektor <= 1)
    this._renderOverwatchCones(ctx, state, uiState, rows, cols, ts);

    // 4. Füstfelhők (M18 füstmezők)
    if (state.smokeMap && state.smokeMap.size > 0) {
      for (const [key, info] of state.smokeMap.entries()) {
        const [sx, sy] = key.split(',').map(Number);
        const cx = (sx + 0.5) * ts;
        const cy = (sy + 0.5) * ts;
        const alpha = info.density === 'dense' ? 0.72 : 0.38;
        ctx.fillStyle = `rgba(176, 196, 218, ${alpha})`;
        ctx.beginPath();
        ctx.arc(cx, cy, ts * 0.48, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(215, 228, 242, ${alpha * 0.55})`;
        ctx.beginPath();
        ctx.arc(cx - ts * 0.14, cy - ts * 0.1, ts * 0.28, 0, Math.PI * 2);
        ctx.arc(cx + ts * 0.15, cy + ts * 0.12, ts * 0.26, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5. Ghost markerek (utoljára látott ellenség)
    if (uiState.fowEnabled) {
      for (const ghost of state.ghosts.values()) {
        const cx = (ghost.x + 0.5) * ts;
        const cy = (ghost.y + 0.5) * ts;
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(cx, cy, ts * 0.34, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = '#fca5a5';
        ctx.font = `700 ${Math.max(11, Math.round(ts * 0.38))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', cx, cy);
      }
    }

    // 6. Hangjelzések (nem látott lövés / robbanás)
    const pulse = (Math.sin(now / 220) + 1) * 0.5;
    for (const sm of state.soundMarkers) {
      const cx = (sm.x + 0.5) * ts;
      const cy = (sm.y + 0.5) * ts;
      ctx.strokeStyle = `rgba(245, 158, 11, ${0.4 + pulse * 0.5})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, ts * (0.28 + pulse * 0.22), 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.font = `700 ${Math.max(11, Math.round(ts * 0.34))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('~', cx, cy);
    }

    // 7. Hover / Előnézeti réteg
    this._renderPreview(ctx, state, uiState, activeUnit, ts);

    // 8. Egységek kirajzolása
    for (const u of state.units) {
      if (u.hp <= 0) continue;
      if (u.team === 'enemy' && uiState.fowEnabled && !state.visibleEnemyIds.has(u.id)) {
        continue;
      }
      this._renderUnit(ctx, u, activeUnit && activeUnit.id === u.id, ts, now);
    }

    // 9. Aktív harci effektek (nyomjelzők, robbanás, gránátív, sebzésszámok)
    this._renderEffects(ctx, ts, now);
  }

  _renderOverwatchCones(ctx, state, uiState, rows, cols, ts) {
    const watchers = state.units.filter((u) => {
      if (u.hp <= 0 || !u.overwatch) return false;
      if (u.team === 'player') return true;
      return !uiState.fowEnabled || state.visibleEnemyIds.has(u.id);
    });
    if (watchers.length === 0) return;

    for (const w of watchers) {
      const isPlayer = w.team === 'player';
      const fill = isPlayer ? 'rgba(245, 158, 11, 0.17)' : 'rgba(239, 68, 68, 0.15)';
      const stroke = isPlayer ? 'rgba(251, 191, 36, 0.34)' : 'rgba(248, 113, 113, 0.36)';

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          if (x === w.x && y === w.y) continue;
          if (Math.hypot(x - w.x, y - w.y) > 14.5) continue;
          const dirToTile = getDirectionIndex(x - w.x, y - w.y);
          if (getSectorDiff(w.dir, dirToTile) > 1) continue;
          if (!canUnitSeeTile(state, w, x, y)) continue;

          ctx.fillStyle = fill;
          ctx.fillRect(x * ts + 1, y * ts + 1, ts - 2, ts - 2);
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1;
          ctx.strokeRect(x * ts + 1.5, y * ts + 1.5, ts - 3, ts - 3);
        }
      }
    }
  }

  _renderUnit(ctx, u, isSelected, ts, now) {
    const cx = (u.x + 0.5) * ts;
    const cy = (u.y + 0.5) * ts;
    const r = ts * 0.33;

    // Nézési irány ék (Őrszemben borostyán kiemeléssel)
    const dirVec = DIRS[u.dir] || DIRS[0];
    const angle = Math.atan2(dirVec.dy, dirVec.dx);
    ctx.fillStyle = u.overwatch
      ? u.team === 'player'
        ? 'rgba(245, 158, 11, 0.42)'
        : 'rgba(249, 115, 22, 0.42)'
      : u.team === 'player'
        ? 'rgba(56, 189, 248, 0.28)'
        : 'rgba(239, 68, 68, 0.28)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, ts * (u.overwatch ? 0.78 : 0.62), angle - (u.overwatch ? 0.62 : 0.38), angle + (u.overwatch ? 0.62 : 0.38));
    ctx.closePath();
    ctx.fill();

    // Őrszem pulzáló borostyán gyűrű
    if (u.overwatch) {
      const owPulse = 0.55 + 0.45 * Math.sin(now / 210);
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = u.team === 'player'
        ? `rgba(245, 158, 11, ${owPulse})`
        : `rgba(248, 113, 113, ${owPulse})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r + 6.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Kiválasztási gyűrű
    if (isSelected) {
      const glow = 0.6 + 0.4 * Math.sin(now / 260);
      ctx.strokeStyle = `rgba(250, 204, 21, ${glow})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Test kör
    ctx.fillStyle = u.team === 'player' ? '#0284c7' : '#dc2626';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Testhelyzet jelző (Á / G / F)
    const stanceChar = u.stance === 'stand' ? 'Á' : u.stance === 'crouch' ? 'G' : 'F';
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.max(10, Math.round(ts * 0.3))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(stanceChar, cx, cy);

    // Őrszem ikon
    if (u.overwatch) {
      ctx.fillStyle = '#facc15';
      ctx.font = `700 ${Math.max(9, Math.round(ts * 0.26))}px sans-serif`;
      ctx.fillText('◎', cx + r, cy - r);
    }

    // HP sáv az egység alatt
    const barW = ts * 0.72;
    const barH = 4;
    const bx = cx - barW / 2;
    const by = cy + r + 3;
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(bx, by, barW, barH);
    const hpRatio = Math.max(0, u.hp / u.maxHp);
    ctx.fillStyle = hpRatio > 0.45 ? '#22c55e' : '#ef4444';
    ctx.fillRect(bx, by, barW * hpRatio, barH);
  }

  _renderPreview(ctx, state, uiState, activeUnit, ts) {
    if (!activeUnit || activeUnit.hp <= 0 || !uiState.hoverTile) return;
    const { x, y } = uiState.hoverTile;

    if (uiState.mode === 'look') {
      const dir = getDirectionIndex(x - activeUnit.x, y - activeUnit.y);
      const ap = getTurnAPCost(activeUnit, dir);
      const cx = (activeUnit.x + 0.5) * ts;
      const cy = (activeUnit.y + 0.5) * ts;
      const dVec = DIRS[dir];
      const ang = Math.atan2(dVec.dy, dVec.dx);
      ctx.fillStyle = 'rgba(250, 204, 21, 0.24)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, ts * 2.1, ang - 0.42, ang + 0.42);
      ctx.closePath();
      ctx.fill();
      this._drawTilePill(ctx, x, y, ts, `Fordul ${ap} AP`, '#facc15');
      return;
    }

    if (uiState.mode === 'grenade_M67' || uiState.mode === 'grenade_M18') {
      const grenadeId = uiState.mode === 'grenade_M67' ? 'M67' : 'M18';
      const grenade = GRENADES[grenadeId];
      const startZ = getThrowStartZ(activeUnit);
      const traj = simulateThrowTrajectory(state.map, activeUnit.x, activeUnit.y, startZ, x, y);

      // Hatásterület előnézet
      if (grenade.kind === 'smoke') {
        const spread = computeSmokeSpread(state.map, traj.landX, traj.landY, grenade.maxRadius);
        ctx.fillStyle = 'rgba(148, 197, 238, 0.26)';
        for (const k of spread.keys()) {
          const [tx, ty] = k.split(',').map(Number);
          ctx.fillRect(tx * ts + 2, ty * ts + 2, ts - 4, ts - 4);
        }
      } else {
        const blast = computeBlastSpread(state.map, traj.landX, traj.landY, grenade.radius, grenade.damage);
        for (const tile of blast.values()) {
          ctx.fillStyle = `rgba(249, 115, 22, ${0.14 + (tile.damage / grenade.damage) * 0.32})`;
          ctx.fillRect(tile.x * ts + 2, tile.y * ts + 2, ts - 4, ts - 4);
        }
      }

      // Íves röppálya vonal
      ctx.save();
      ctx.strokeStyle = grenade.kind === 'smoke' ? '#7dd3fc' : '#fb923c';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      for (let i = 0; i < traj.points.length; i++) {
        const pt = traj.points[i];
        const sx = pt.x * ts;
        const sy = pt.y * ts - pt.z * ts * 0.22;
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
      ctx.restore();

      if (traj.bounced && traj.hitWallAt) {
        ctx.fillStyle = '#ef4444';
        ctx.font = `700 ${Math.max(13, Math.round(ts * 0.42))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('✕', (traj.hitWallAt.x + 0.5) * ts, (traj.hitWallAt.y + 0.5) * ts);
      }

      this._drawTilePill(
        ctx,
        traj.landX,
        traj.landY,
        ts,
        traj.bounced ? 'Visszapattan!' : `${grenade.apCost} AP`,
        grenade.kind === 'smoke' ? '#7dd3fc' : '#fb923c'
      );
      return;
    }

    // Alap mód: ellenségre lövés előnézet VAGY üres mezőre A* útvonal
    const hoveredUnit = getUnitAt(state, x, y);
    const enemyVisible =
      hoveredUnit &&
      hoveredUnit.team === 'enemy' &&
      (!uiState.fowEnabled || state.visibleEnemyIds.has(hoveredUnit.id));

    if (enemyVisible) {
      const isBurst = activeUnit.fireMode === 'burst';
      const stats = calcShotStats(state, activeUnit, hoveredUnit, {
        bodyPart: uiState.bodyPart,
        aimAP: uiState.aimAP,
        isBurst,
      });
      const apCost = calcShotAPCost(activeUnit, hoveredUnit.x, hoveredUnit.y, {
        isBurst,
        aimAP: uiState.aimAP,
      });
      const color = stats.effective >= 60 ? '#22c55e' : stats.effective >= 25 ? '#f59e0b' : '#ef4444';

      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo((activeUnit.x + 0.5) * ts, (activeUnit.y + 0.5) * ts);
      ctx.lineTo((hoveredUnit.x + 0.5) * ts, (hoveredUnit.y + 0.5) * ts);
      ctx.stroke();
      ctx.restore();

      this._drawTilePill(ctx, x, y, ts, `${stats.effective}% (${apCost} AP)`, color);
      return;
    }

    if (!hoveredUnit && state.map[y][x] === TILE.EMPTY) {
      const pathRes = findPath(state, activeUnit, x, y);
      if (pathRes && pathRes.path.length > 0) {
        const canAfford = activeUnit.ap >= pathRes.cost;
        const stance = STANCES[activeUnit.stance] || STANCES.stand;
        let simAP = activeUnit.ap;
        let prevX = activeUnit.x;
        let prevY = activeUnit.y;
        let hasOverwatchDanger = false;

        for (const step of pathRes.path) {
          const isDiag = step.x !== prevX && step.y !== prevY;
          const stepCost = isDiag ? Math.round(stance.moveAP * 1.4) : stance.moveAP;
          simAP = Math.max(0, simAP - stepCost);
          prevX = step.x;
          prevY = step.y;

          const threats = getVisibleOverwatchThreats(
            state,
            { ...activeUnit, ap: simAP },
            step.x,
            step.y,
            uiState.fowEnabled
          );

          if (threats.length > 0) {
            hasOverwatchDanger = true;
            ctx.fillStyle = 'rgba(239, 68, 68, 0.36)';
            ctx.fillRect(step.x * ts + 2, step.y * ts + 2, ts - 4, ts - 4);
            ctx.strokeStyle = '#f59e0b';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(step.x * ts + 2.5, step.y * ts + 2.5, ts - 5, ts - 5);
            ctx.fillStyle = '#fef08a';
            ctx.font = `800 ${Math.max(10, Math.round(ts * 0.32))}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('⚠', (step.x + 0.5) * ts, (step.y + 0.5) * ts);
          } else {
            ctx.fillStyle = canAfford ? 'rgba(56, 189, 248, 0.28)' : 'rgba(239, 68, 68, 0.22)';
            ctx.beginPath();
            ctx.arc((step.x + 0.5) * ts, (step.y + 0.5) * ts, ts * 0.16, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        const borderCol = !canAfford ? '#ef4444' : hasOverwatchDanger ? '#f59e0b' : '#38bdf8';
        ctx.strokeStyle = borderCol;
        ctx.lineWidth = 2;
        ctx.strokeRect(x * ts + 2, y * ts + 2, ts - 4, ts - 4);
        const pillText = hasOverwatchDanger ? `⚠ ${pathRes.cost} AP (Őrszem!)` : `${pathRes.cost} AP`;
        this._drawTilePill(ctx, x, y, ts, pillText, borderCol);
      }
    }
  }

  _drawTilePill(ctx, x, y, ts, text, color) {
    const cx = (x + 0.5) * ts;
    const py = Math.max(12, y * ts - 4);
    ctx.font = '700 11px sans-serif';
    const w = ctx.measureText(text).width + 10;
    ctx.fillStyle = 'rgba(11, 15, 23, 0.88)';
    ctx.fillRect(cx - w / 2, py - 9, w, 17);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(cx - w / 2, py - 9, w, 17);
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, py);
  }

  _renderEffects(ctx, ts, now) {
    for (const fx of this.effects) {
      if (now < fx.start) continue;
      const p = Math.min(1, (now - fx.start) / fx.duration);

      if (fx.kind === 'tracer') {
        ctx.strokeStyle = fx.hit
          ? `rgba(253, 224, 71, ${1 - p})`
          : `rgba(148, 163, 184, ${0.85 * (1 - p)})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(fx.fromX * ts, fx.fromY * ts);
        ctx.lineTo(fx.toX * ts, fx.toY * ts);
        ctx.stroke();
      } else if (fx.kind === 'explosion') {
        for (const t of fx.tiles) {
          ctx.fillStyle = `rgba(249, 115, 22, ${(1 - p) * 0.55})`;
          ctx.fillRect(t.x * ts, t.y * ts, ts, ts);
        }
        ctx.strokeStyle = `rgba(253, 186, 116, ${1 - p})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(fx.x * ts, fx.y * ts, ts * (0.4 + p * 2.4), 0, Math.PI * 2);
        ctx.stroke();
      } else if (fx.kind === 'grenade_arc' && fx.points.length > 0) {
        const idx = Math.min(fx.points.length - 1, Math.floor(p * fx.points.length));
        const pt = fx.points[idx];
        ctx.fillStyle = fx.isSmoke ? '#7dd3fc' : '#fb923c';
        ctx.beginPath();
        ctx.arc(pt.x * ts, pt.y * ts - pt.z * ts * 0.25, 4.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (fx.kind === 'float') {
        ctx.fillStyle = fx.color;
        ctx.globalAlpha = 1 - p;
        ctx.font = '800 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(fx.text, fx.x * ts, (fx.y - p * 0.65) * ts);
        ctx.globalAlpha = 1;
      } else if (fx.kind === 'interrupt_ring') {
        const ringColor = fx.isOverwatch ? `rgba(245, 158, 11, ${1 - p})` : `rgba(250, 204, 21, ${1 - p})`;
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(fx.x * ts, fx.y * ts, ts * (0.35 + p * 1.15), 0, Math.PI * 2);
        ctx.stroke();
      } else if (fx.kind === 'interrupt_banner') {
        const alpha = p < 0.72 ? 1 : (1 - p) / 0.28;
        const bx = fx.x * ts;
        const by = Math.max(18, (fx.y - p * 0.45) * ts);
        const label = fx.sub ? `${fx.text} (${fx.sub})` : fx.text;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
        ctx.font = '800 11px sans-serif';
        const w = ctx.measureText(label).width + 14;
        ctx.fillStyle = fx.isOverwatch ? 'rgba(69, 26, 3, 0.94)' : 'rgba(69, 10, 10, 0.94)';
        ctx.fillRect(bx - w / 2, by - 10, w, 20);
        ctx.strokeStyle = fx.isOverwatch ? '#f59e0b' : '#facc15';
        ctx.lineWidth = 1.6;
        ctx.strokeRect(bx - w / 2, by - 10, w, 20);
        ctx.fillStyle = fx.isOverwatch ? '#fde68a' : '#fef08a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx, by);
        ctx.restore();
      }
    }
  }

  /**
   * 2.5D Oldalnézeti keresztmetszet (lövés VAGY gránátív) kirajzolása.
   */
  renderProfile(state, uiState) {
    const ctx = this.profileCtx;
    const W = this.pW || this.profileCanvas.width;
    const H = this.pH || this.profileCanvas.height;
    ctx.clearRect(0, 0, W, H);

    const groundY = H - 18;
    const padX = 24;
    const spanW = W - padX * 2;
    const maxZ = 3.5;
    const zToY = (z) => groundY - (z / maxZ) * (groundY - 14);

    // Talajvonal
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(8, groundY);
    ctx.lineTo(W - 8, groundY);
    ctx.stroke();

    const activeUnit = getActiveUnit(state);
    if (!activeUnit || !uiState.hoverTile) {
      ctx.fillStyle = '#64748b';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('2.5D magassági metszet — válassz célpontot', W / 2, H / 2);
      return;
    }

    const { x, y } = uiState.hoverTile;

    // Gránát 3D parabola metszet
    if (uiState.mode === 'grenade_M67' || uiState.mode === 'grenade_M18') {
      const startZ = getThrowStartZ(activeUnit);
      const traj = simulateThrowTrajectory(state.map, activeUnit.x, activeUnit.y, startZ, x, y);
      const dist = Math.max(1, Math.hypot(x - activeUnit.x, y - activeUnit.y));

      // Köztes akadályok a szakasz mentén
      const steps = Math.max(12, Math.ceil(dist * 6));
      const drawn = new Set();
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const tx = Math.floor(activeUnit.x + 0.5 + (x - activeUnit.x) * t);
        const ty = Math.floor(activeUnit.y + 0.5 + (y - activeUnit.y) * t);
        const k = `${tx},${ty}`;
        if (drawn.has(k) || (tx === activeUnit.x && ty === activeUnit.y)) continue;
        drawn.add(k);
        if (ty < 0 || ty >= state.map.length || tx < 0 || tx >= state.map[0].length) continue;
        const tile = state.map[ty][tx];
        const ox = padX + t * spanW;
        if (tile === TILE.HIGH_WALL) {
          ctx.fillStyle = '#475569';
          ctx.fillRect(ox - 7, zToY(COVER_Z.HIGH_WALL), 14, groundY - zToY(COVER_Z.HIGH_WALL));
        } else if (tile === TILE.LOW_COVER) {
          ctx.fillStyle = '#786246';
          ctx.fillRect(ox - 7, zToY(COVER_Z.LOW_GRAZE_TOP), 14, groundY - zToY(COVER_Z.LOW_GRAZE_TOP));
        }
      }

      // Parabola görbe
      ctx.strokeStyle = uiState.mode === 'grenade_M18' ? '#7dd3fc' : '#fb923c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < traj.points.length; i++) {
        const pt = traj.points[i];
        const px = padX + pt.t * spanW;
        const py = zToY(pt.z);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();

      // Dobó jelző
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(padX - 4, zToY(STANCES[activeUnit.stance].losZ), 8, groundY - zToY(STANCES[activeUnit.stance].losZ));
      return;
    }

    // Lövés 2.5D metszet (ha látható ellenség fölött vagyunk)
    const target = getUnitAt(state, x, y);
    if (!target || target.team !== 'enemy' || (uiState.fowEnabled && !state.visibleEnemyIds.has(target.id))) {
      ctx.fillStyle = '#64748b';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Mutass ellenségre a 2.5D sugár és fedezék elemzéséhez', W / 2, H / 2);
      return;
    }

    const z1 = getUnitZ(activeUnit, 'firing');
    const z2 = getUnitZ(target, uiState.bodyPart);
    const ray = raycast25D(state.map, state.smokeMap, activeUnit.x, activeUnit.y, z1, target.x, target.y, z2);

    // Akadályok és füstoszlopok kirajzolása
    for (const obs of ray.obstacles) {
      const ox = padX + obs.t * spanW;
      if (obs.type === 'smoke') {
        ctx.fillStyle = 'rgba(176, 196, 218, 0.36)';
        ctx.fillRect(ox - 9, zToY(2.4), 18, groundY - zToY(2.4));
      } else if (obs.type === 'wall') {
        ctx.fillStyle = '#475569';
        ctx.fillRect(ox - 7, zToY(COVER_Z.HIGH_WALL), 14, groundY - zToY(COVER_Z.HIGH_WALL));
      } else if (obs.type === 'low_solid' || obs.type === 'low_graze') {
        // Tömör alsó zóna
        ctx.fillStyle = '#5c4b37';
        ctx.fillRect(ox - 7, zToY(COVER_Z.LOW_SOLID), 14, groundY - zToY(COVER_Z.LOW_SOLID));
        // Súrolási felső sáv
        ctx.fillStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.fillRect(ox - 7, zToY(COVER_Z.LOW_GRAZE_TOP), 14, zToY(COVER_Z.LOW_SOLID) - zToY(COVER_Z.LOW_GRAZE_TOP));
      }
    }

    // Lövő és célpont sziluett
    const attH = STANCES[activeUnit.stance].losZ;
    const tgtH = STANCES[target.stance].losZ;
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(padX - 4, zToY(attH), 8, groundY - zToY(attH));
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(padX + spanW - 4, zToY(tgtH), 8, groundY - zToY(tgtH));

    // Lövedéksugár
    ctx.strokeStyle = ray.ctgt === 0 ? '#ef4444' : ray.ctgt < 100 ? '#f59e0b' : '#22c55e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padX, zToY(z1));
    ctx.lineTo(padX + spanW, zToY(z2));
    ctx.stroke();

    // Célzott testrész pont
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(padX + spanW, zToY(z2), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
}
