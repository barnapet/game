// ============================================================================
// src/ui/controller.js — HUD, egér/érintés/billentyűzet vezérlés, Debug & Önteszt
// ============================================================================

import { VERSION, WEAPONS, GRENADES, STANCES, INTERRUPT_CONFIG } from '../config.js';
import { calcShotStats } from '../engine/ballistics.js';
import { getDirectionIndex, updateVisibility } from '../engine/visibility.js';
import { calcThrowChance, simulateThrowTrajectory, getThrowStartZ } from '../engine/grenades.js';
import {
  createInitialState,
  getActiveUnit,
  getUnitAt,
  applyAction,
  calcShotAPCost,
  findPath,
} from '../engine/game.js';
import { getVisibleOverwatchThreats } from '../engine/interrupts.js';
import { runAllTests } from '../engine/selftest.js';

export class TacticalController {
  constructor(state, renderer, audio) {
    this.state = state;
    this.renderer = renderer;
    this.audio = audio;

    this.uiState = {
      mode: 'default', // 'default' | 'look' | 'grenade_M67' | 'grenade_M18'
      bodyPart: 'torso',
      aimAP: 0,
      fowEnabled: true,
      visionMode: 'active', // 'active' | 'team' | 'off'
      hoverTile: null,
      touchPendingTile: null,
    };

    this.lastTestReport = runAllTests();
    this._cacheDom();
    this._bindEvents();
    this.syncUI();
  }

  _cacheDom() {
    const $ = (id) => document.getElementById(id);
    this.dom = {
      versionBadge: $('version-badge'),
      turnBadge: $('turn-badge'),
      btnSelfTestBadge: $('btn-selftest-badge'),
      btnMute: $('btn-mute'),
      btnEndTurn: $('btn-end-turn'),
      victoryBanner: $('victory-banner'),
      victoryText: $('victory-text'),
      btnVictoryReset: $('btn-victory-reset'),
      canvas: $('game-canvas'),
      modeIndicator: $('mode-indicator'),
      hoverSummary: $('hover-summary'),
      squadBar: $('squad-bar'),
      profileTag: $('profile-tag'),
      analyzerReadout: $('analyzer-readout'),
      unitPanelName: $('unit-panel-name'),
      unitPanelWeapon: $('unit-panel-weapon'),
      btnPartHead: $('btn-part-head'),
      btnPartTorso: $('btn-part-torso'),
      btnPartLegs: $('btn-part-legs'),
      aimApVal: $('aim-ap-val'),
      aimBonusVal: $('aim-bonus-val'),
      btnAimMinus: $('btn-aim-minus'),
      btnAimPlus: $('btn-aim-plus'),
      btnFireMode: $('btn-fire-mode'),
      btnReload: $('btn-reload'),
      btnStanceStand: $('btn-stance-stand'),
      btnStanceCrouch: $('btn-stance-crouch'),
      btnStanceProne: $('btn-stance-prone'),
      btnLook: $('btn-look'),
      btnOverwatch: $('btn-overwatch'),
      btnFrag: $('btn-frag'),
      btnSmoke: $('btn-smoke'),
      btnFowToggle: $('btn-fow-toggle'),
      btnVisionToggle: $('btn-vision-toggle'),
      btnRefill: $('btn-refill'),
      btnReset: $('btn-reset'),
      combatLog: $('combat-log'),
      selfTestModal: $('selftest-modal'),
      selfTestTitle: $('selftest-modal-title'),
      selfTestBody: $('selftest-modal-body'),
      btnCloseSelfTest: $('btn-close-selftest'),
    };
  }

  _bindEvents() {
    const { dom } = this;

    // Egér & érintés kezelése a harctéren (Pointer Events)
    dom.canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const tile = this.renderer.screenToTile(
        e.clientX,
        e.clientY,
        this.state.map[0].length,
        this.state.map.length
      );
      this.uiState.hoverTile = tile;
      this.updateAnalyzer();
    });

    dom.canvas.addEventListener('pointerleave', () => {
      this.uiState.hoverTile = null;
      this.updateAnalyzer();
    });

    dom.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.uiState.mode !== 'default') {
        this.setMode('default');
        return;
      }
      const tile = this.renderer.screenToTile(
        e.clientX,
        e.clientY,
        this.state.map[0].length,
        this.state.map.length
      );
      const u = getActiveUnit(this.state);
      if (tile && u) {
        const dir = getDirectionIndex(tile.x - u.x, tile.y - u.y);
        this.dispatch({ type: 'TURN', dir });
      }
    });

    dom.canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 2) return; // jobb klikk külön kezelve
      const tile = this.renderer.screenToTile(
        e.clientX,
        e.clientY,
        this.state.map[0].length,
        this.state.map.length
      );
      if (!tile) return;

      // Saját zsoldos kiválasztása egy érintéssel/kattintással
      const clickedUnit = getUnitAt(this.state, tile.x, tile.y);
      if (clickedUnit && clickedUnit.team === 'player' && this.uiState.mode === 'default') {
        this.audio.playUiClick();
        this.uiState.touchPendingTile = null;
        this.dispatch({ type: 'SELECT_UNIT', unitId: clickedUnit.id });
        return;
      }

      // Mobilon/érintőképernyőn: 1. érintés = előnézet, 2. érintés ugyanarra = végrehajtás
      if (e.pointerType === 'touch' && this.uiState.mode !== 'look') {
        const prev = this.uiState.touchPendingTile;
        if (!prev || prev.x !== tile.x || prev.y !== tile.y) {
          this.uiState.hoverTile = tile;
          this.uiState.touchPendingTile = tile;
          this.updateAnalyzer(true);
          return;
        }
        this.uiState.touchPendingTile = null;
      }

      this.uiState.hoverTile = tile;
      this._executeTileAction(tile);
    });

    // Egérgörgő: extra célzás AP (0-4)
    dom.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 1 : -1;
        this.adjustAimAP(delta);
      },
      { passive: false }
    );

    // Gombok
    dom.btnPartHead.onclick = () => this.setBodyPart('head');
    dom.btnPartTorso.onclick = () => this.setBodyPart('torso');
    dom.btnPartLegs.onclick = () => this.setBodyPart('legs');
    dom.btnAimMinus.onclick = () => this.adjustAimAP(-1);
    dom.btnAimPlus.onclick = () => this.adjustAimAP(1);

    dom.btnFireMode.onclick = () => {
      const res = this.dispatch({ type: 'TOGGLE_FIRE_MODE' });
      if (res.ok && res.fireMode === 'burst') {
        this.uiState.aimAP = 0;
      }
      this.syncUI();
    };

    dom.btnReload.onclick = () => this.dispatch({ type: 'RELOAD' });
    dom.btnStanceStand.onclick = () => this.dispatch({ type: 'SET_STANCE', stance: 'stand' });
    dom.btnStanceCrouch.onclick = () => this.dispatch({ type: 'SET_STANCE', stance: 'crouch' });
    dom.btnStanceProne.onclick = () => this.dispatch({ type: 'SET_STANCE', stance: 'prone' });
    dom.btnLook.onclick = () => this.setMode(this.uiState.mode === 'look' ? 'default' : 'look');
    dom.btnOverwatch.onclick = () => this.dispatch({ type: 'OVERWATCH' });
    dom.btnFrag.onclick = () => this.setMode(this.uiState.mode === 'grenade_M67' ? 'default' : 'grenade_M67');
    dom.btnSmoke.onclick = () => this.setMode(this.uiState.mode === 'grenade_M18' ? 'default' : 'grenade_M18');
    dom.btnEndTurn.onclick = () => {
      this.setMode('default');
      this.dispatch({ type: 'END_TURN' });
    };

    dom.btnMute.onclick = () => {
      const muted = this.audio.toggleMute();
      dom.btnMute.textContent = muted ? 'Hang: KI' : 'Hang: BE';
    };

    dom.btnFowToggle.onclick = () => {
      this.uiState.fowEnabled = !this.uiState.fowEnabled;
      this.syncUI();
    };

    dom.btnVisionToggle.onclick = () => {
      const order = ['active', 'team', 'off'];
      const idx = order.indexOf(this.uiState.visionMode);
      this.uiState.visionMode = order[(idx + 1) % order.length];
      this.syncUI();
    };

    dom.btnRefill.onclick = () => {
      for (const u of this.state.units) {
        if (u.team === 'player' && u.hp > 0) {
          u.ap = u.maxAp;
          u.hp = u.maxHp;
          u.ammo = WEAPONS[u.weaponId].magSize;
          u.bleeding = 0;
          u.suppression = 0;
          u.grenades = { M67: 2, M18: 2 };
        }
      }
      updateVisibility(this.state);
      this.syncUI();
    };

    const doReset = () => {
      this.state = createInitialState();
      this.renderer.effects = [];
      this.uiState.mode = 'default';
      this.uiState.aimAP = 0;
      this.uiState.touchPendingTile = null;
      this.syncUI();
    };
    dom.btnReset.onclick = doReset;
    dom.btnVictoryReset.onclick = doReset;

    // Önteszt modal
    dom.btnSelfTestBadge.onclick = () => this.openSelfTestModal();
    dom.btnCloseSelfTest.onclick = () => dom.selfTestModal.classList.remove('open');
    dom.selfTestModal.addEventListener('click', (e) => {
      if (e.target === dom.selfTestModal) dom.selfTestModal.classList.remove('open');
    });

    // Billentyűparancsok
    window.addEventListener('keydown', (e) => {
      if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === 'escape') {
        this.setMode('default');
        dom.selfTestModal.classList.remove('open');
      } else if (k === '1' || k === '2' || k === '3') {
        const players = this.state.units.filter((u) => u.team === 'player');
        const target = players[Number(k) - 1];
        if (target && target.hp > 0) this.dispatch({ type: 'SELECT_UNIT', unitId: target.id });
      } else if (k === 'b') {
        dom.btnFireMode.click();
      } else if (k === 'g') {
        dom.btnFrag.click();
      } else if (k === 'f') {
        dom.btnSmoke.click();
      } else if (k === 'l') {
        dom.btnLook.click();
      } else if (k === 'o') {
        dom.btnOverwatch.click();
      } else if (k === 'r') {
        dom.btnReload.click();
      } else if (k === '+' || k === '=') {
        this.adjustAimAP(1);
      } else if (k === '-') {
        this.adjustAimAP(-1);
      } else if (k === 'enter' || k === ' ') {
        e.preventDefault();
        dom.btnEndTurn.click();
      }
    });
  }

  setMode(mode) {
    this.uiState.mode = mode;
    this.uiState.touchPendingTile = null;
    this.syncUI();
  }

  setBodyPart(part) {
    this.uiState.bodyPart = part;
    this.audio.playUiClick();
    this.syncUI();
  }

  adjustAimAP(delta) {
    const u = getActiveUnit(this.state);
    if (u && u.fireMode === 'burst') return;
    this.uiState.aimAP = Math.max(0, Math.min(4, this.uiState.aimAP + delta));
    this.syncUI();
  }

  _executeTileAction(tile) {
    const u = getActiveUnit(this.state);
    if (!u || u.hp <= 0) return;

    if (this.uiState.mode === 'look') {
      const dir = getDirectionIndex(tile.x - u.x, tile.y - u.y);
      this.dispatch({ type: 'TURN', dir });
      this.setMode('default');
      return;
    }

    if (this.uiState.mode === 'grenade_M67' || this.uiState.mode === 'grenade_M18') {
      const grenadeId = this.uiState.mode === 'grenade_M67' ? 'M67' : 'M18';
      const res = this.dispatch({
        type: 'THROW_GRENADE',
        grenadeId,
        x: tile.x,
        y: tile.y,
        aimAP: this.uiState.aimAP,
      });
      if (res.ok) this.setMode('default');
      return;
    }

    const tgt = getUnitAt(this.state, tile.x, tile.y);
    const enemyVisible =
      tgt && tgt.team === 'enemy' && (!this.uiState.fowEnabled || this.state.visibleEnemyIds.has(tgt.id));

    if (enemyVisible) {
      this.dispatch({
        type: 'SHOOT',
        targetId: tgt.id,
        bodyPart: this.uiState.bodyPart,
        aimAP: this.uiState.aimAP,
        isBurst: u.fireMode === 'burst',
      });
    } else if (!tgt) {
      this.dispatch({ type: 'MOVE', x: tile.x, y: tile.y });
    }
  }

  dispatch(action) {
    const res = applyAction(this.state, action);
    if (!res.ok) {
      if (res.reason) {
        this.dom.hoverSummary.textContent = res.reason;
      }
      return res;
    }

    if (action.type === 'OVERWATCH' && res.overwatch) {
      this.audio.playOverwatchSet();
    }

    if (res.events && res.events.length > 0) {
      this.renderer.pushEvents(res.events);
      this._playAudioForEvents(res.events);
    }

    this.syncUI();
    if (action.type === 'MOVE' && res.interrupted) {
      this.dom.hoverSummary.textContent = '⚠ MEGSZAKÍTÁS! A reakciólövés megállította a mozgást.';
    }
    return res;
  }

  _playAudioForEvents(events) {
    let burstCount = 0;
    let hasSingleShot = false;
    const u = getActiveUnit(this.state);
    const weaponId = u ? u.weaponId : 'M4A1';

    for (const ev of events) {
      if (ev.type === 'BULLET') {
        if (ev.isBurst) burstCount++;
        else hasSingleShot = true;
      } else if (ev.type === 'EXPLOSION') {
        this.audio.playExplosion();
      } else if (ev.type === 'GRENADE_THROW' && ev.kind === 'smoke') {
        this.audio.playSmokeHiss();
      } else if (ev.type === 'RELOAD') {
        this.audio.playReload();
      } else if (ev.type === 'TURN') {
        this.audio.playTurn();
      } else if (ev.type === 'STEP') {
        this.audio.playStep();
      } else if (ev.type === 'INTERRUPT') {
        this.audio.playInterrupt(Boolean(ev.isOverwatch));
      }
    }
    if (burstCount > 0) this.audio.playBurst(weaponId, burstCount);
    else if (hasSingleShot) this.audio.playShot(weaponId);
  }

  openSelfTestModal() {
    this.lastTestReport = runAllTests();
    const { passed, total, results } = this.lastTestReport;
    this.dom.selfTestTitle.textContent = `Automatikus Önteszt (${passed}/${total})`;
    this.dom.selfTestBody.innerHTML = '';
    for (const r of results) {
      const row = document.createElement('div');
      row.className = `test-row${r.pass ? '' : ' fail'}`;
      row.innerHTML = `<span>${r.pass ? '✔' : '✖'} ${r.num}. ${r.name}</span><span class="test-detail">${r.detail}</span>`;
      this.dom.selfTestBody.appendChild(row);
    }
    this.dom.selfTestModal.classList.add('open');
    this._syncTestBadge();
  }

  _syncTestBadge() {
    const { passed, total, allPassed } = this.lastTestReport;
    this.dom.btnSelfTestBadge.textContent = `Önteszt: ${passed}/${total} ${allPassed ? 'PASS' : 'FAIL'}`;
    this.dom.btnSelfTestBadge.className = `badge ${allPassed ? 'pass' : 'fail'}`;
  }

  updateAnalyzer(isTouchConfirmHint = false) {
    const u = getActiveUnit(this.state);
    const tile = this.uiState.hoverTile;
    this.renderer.renderProfile(this.state, this.uiState);

    if (!u || !tile) {
      this.dom.profileTag.textContent = 'Készenlét';
      this.dom.analyzerReadout.textContent =
        'Mutass rá egy célpontra vagy válassz gránátot a 2.5D röppálya megtekintéséhez.';
      this.dom.hoverSummary.textContent = 'Vidd az egeret vagy érints meg egy mezőt';
      return;
    }

    const suffix = isTouchConfirmHint ? ' — Érintsd meg újra a végrehajtáshoz!' : '';

    if (this.uiState.mode === 'grenade_M67' || this.uiState.mode === 'grenade_M18') {
      const gId = this.uiState.mode === 'grenade_M67' ? 'M67' : 'M18';
      const g = GRENADES[gId];
      const chance = calcThrowChance(u, tile.x, tile.y, g, this.uiState.aimAP);
      const traj = simulateThrowTrajectory(this.state.map, u.x, u.y, getThrowStartZ(u), tile.x, tile.y);
      this.dom.profileTag.textContent = g.name;
      this.dom.analyzerReadout.innerHTML =
        `Pontosság: <strong>${chance}%</strong> · Becs. hely: <strong>(${traj.landX},${traj.landY})</strong>` +
        (traj.bounced ? ' · <strong style="color:#f87171;">FALRÓL VISSZAPATTAN</strong>' : '');
      this.dom.hoverSummary.textContent = `${g.name} (${g.apCost} AP)${suffix}`;
      return;
    }

    if (this.uiState.mode === 'look') {
      this.dom.profileTag.textContent = 'Forgás';
      this.dom.analyzerReadout.textContent = 'Kattints/érints a kívánt nézési irányba.';
      this.dom.hoverSummary.textContent = `Forgás mód (${STANCES[u.stance].turnAP} AP)`;
      return;
    }

    const tgt = getUnitAt(this.state, tile.x, tile.y);
    const enemyVisible =
      tgt && tgt.team === 'enemy' && (!this.uiState.fowEnabled || this.state.visibleEnemyIds.has(tgt.id));

    if (enemyVisible) {
      const w = WEAPONS[u.weaponId];
      const isBurst = u.fireMode === 'burst';
      const stats = calcShotStats(this.state, u, tgt, {
        bodyPart: this.uiState.bodyPart,
        aimAP: this.uiState.aimAP,
        isBurst,
      });
      const ap = calcShotAPCost(u, tgt.x, tgt.y, { isBurst, aimAP: this.uiState.aimAP });
      this.dom.profileTag.textContent = `${stats.dist.toFixed(1)}m · ${isBurst ? `Sorozat ×${Math.min(w.burstSize, u.ammo)}` : 'Egyes'}`;

      let extra = '';
      if (stats.ray.smokeTiles === 1) extra = ' · Füst (-20% CTH)';
      else if (stats.ray.smokeBlocked) extra = ' · Sűrű füst (LOS blokk)';

      this.dom.analyzerReadout.innerHTML =
        `CTH <strong>${stats.cth}%</strong> × CTGT <strong>${stats.ctgt}%</strong> = ` +
        `<strong>${stats.effective}%</strong> · Költség: <strong>${ap} AP</strong>${extra}`;
      this.dom.hoverSummary.textContent = `Lövés -> ${tgt.name}: ${stats.effective}% (${ap} AP)${suffix}`;
      return;
    }

    const pathRes = findPath(this.state, u, tile.x, tile.y);
    if (pathRes && pathRes.path.length > 0) {
      const stance = STANCES[u.stance] || STANCES.stand;
      let simAP = u.ap;
      let prevX = u.x;
      let prevY = u.y;
      const threatNames = new Set();

      for (const step of pathRes.path) {
        const isDiag = step.x !== prevX && step.y !== prevY;
        const stepCost = isDiag ? Math.round(stance.moveAP * 1.4) : stance.moveAP;
        simAP = Math.max(0, simAP - stepCost);
        prevX = step.x;
        prevY = step.y;
        const threats = getVisibleOverwatchThreats(
          this.state,
          { ...u, ap: simAP },
          step.x,
          step.y,
          this.uiState.fowEnabled
        );
        for (const t of threats) threatNames.add(t.enemy.name);
      }

      if (threatNames.size > 0) {
        const list = [...threatNames].join(', ');
        this.dom.profileTag.textContent = '⚠ Őrszem-veszély';
        this.dom.analyzerReadout.innerHTML =
          `Útvonal: <strong>${pathRes.path.length} mező</strong> · Költség: <strong>${pathRes.cost} AP</strong>` +
          ` · <strong style="color:#f59e0b;">⚠ Őrszem-veszély (${list})</strong>`;
        this.dom.hoverSummary.textContent = `⚠ Őrszem-veszély (${list})! Mozgás (${tile.x},${tile.y}) — ${pathRes.cost} AP${suffix}`;
      } else {
        this.dom.profileTag.textContent = 'Mozgás';
        this.dom.analyzerReadout.innerHTML = `Útvonal: <strong>${pathRes.path.length} mező</strong> · Költség: <strong>${pathRes.cost} AP</strong>`;
        this.dom.hoverSummary.textContent = `Mozgás (${tile.x},${tile.y}) — ${pathRes.cost} AP${suffix}`;
      }
    } else {
      this.dom.profileTag.textContent = 'Mozgás';
      this.dom.analyzerReadout.textContent = 'A kijelölt mező nem járható.';
      this.dom.hoverSummary.textContent = `Mező (${tile.x},${tile.y})`;
    }
  }

  syncUI() {
    const { dom, state, uiState } = this;
    const u = getActiveUnit(state);

    dom.versionBadge.textContent = VERSION;
    dom.turnBadge.textContent = `Kör: ${state.turn}`;
    this._syncTestBadge();

    // Győzelmi / Vereség sáv
    if (state.winner) {
      dom.victoryBanner.classList.add('visible');
      dom.victoryBanner.classList.toggle('enemy', state.winner === 'enemy');
      dom.victoryText.textContent =
        state.winner === 'player'
          ? 'GYŐZELEM! Minden ellenség harcképtelen.'
          : 'VERESÉG! Az osztag elesett.';
    } else {
      dom.victoryBanner.classList.remove('visible');
    }

    // Osztag sáv
    dom.squadBar.innerHTML = '';
    for (const m of state.units.filter((x) => x.team === 'player')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `merc-card${u && u.id === m.id ? ' active' : ''}${m.hp <= 0 ? ' dead' : ''}`;
      const hpPct = Math.round((m.hp / m.maxHp) * 100);
      const apPct = Math.round((m.ap / m.maxAp) * 100);
      const owTag = m.overwatch ? '<span class="ow-tag">◎ ŐRSZEM</span>' : '';
      btn.innerHTML = `
        <div class="merc-head"><span>${m.name} ${owTag}</span><span>${m.ap}/${m.maxAp} AP</span></div>
        <div class="merc-sub">${m.role} · ${WEAPONS[m.weaponId].id} (${m.ammo}/${WEAPONS[m.weaponId].magSize})</div>
        <div class="mini-bars">
          <div class="bar-track"><div class="bar-fill hp${hpPct < 45 ? ' low' : ''}" style="width:${hpPct}%"></div></div>
          <div class="bar-track"><div class="bar-fill ap" style="width:${apPct}%"></div></div>
        </div>
      `;
      if (m.hp > 0) {
        btn.onclick = () => {
          this.audio.playUiClick();
          this.dispatch({ type: 'SELECT_UNIT', unitId: m.id });
        };
      }
      dom.squadBar.appendChild(btn);
    }

    // Aktív zsoldos panel
    if (u) {
      const w = WEAPONS[u.weaponId];
      const isBurst = u.fireMode === 'burst';
      dom.unitPanelName.textContent = `${u.name} (${u.hp} HP · ${u.ap} AP)`;
      dom.unitPanelWeapon.textContent = `${w.name} [${u.ammo}/${w.magSize}]`;

      dom.btnPartHead.classList.toggle('active', uiState.bodyPart === 'head');
      dom.btnPartTorso.classList.toggle('active', uiState.bodyPart === 'torso');
      dom.btnPartLegs.classList.toggle('active', uiState.bodyPart === 'legs');

      if (isBurst) uiState.aimAP = 0;
      dom.aimApVal.textContent = String(uiState.aimAP);
      dom.aimBonusVal.textContent = String(uiState.aimAP * 10);
      dom.btnAimMinus.disabled = isBurst || uiState.aimAP <= 0;
      dom.btnAimPlus.disabled = isBurst || uiState.aimAP >= 4;

      dom.btnFireMode.disabled = !w.burstSize;
      dom.btnFireMode.classList.toggle('active', isBurst);
      dom.btnFireMode.textContent = !w.burstSize
        ? 'Csak egyes'
        : isBurst
          ? `Sorozat ×${w.burstSize} (B)`
          : 'Mód: Egyes (B)';

      dom.btnStanceStand.classList.toggle('active', u.stance === 'stand');
      dom.btnStanceCrouch.classList.toggle('active', u.stance === 'crouch');
      dom.btnStanceProne.classList.toggle('active', u.stance === 'prone');

      dom.btnLook.classList.toggle('active', uiState.mode === 'look');
      const owSetup = INTERRUPT_CONFIG.OVERWATCH_SETUP_AP;
      dom.btnOverwatch.classList.toggle('active', u.overwatch);
      dom.btnOverwatch.textContent = u.overwatch
        ? `Őrszem AKTÍV (${u.ap} AP)`
        : `Őrszem (O) [${owSetup}+${w.apCost} AP]`;

      const fragCnt = u.grenades.M67 || 0;
      const smokeCnt = u.grenades.M18 || 0;
      dom.btnFrag.textContent = `Repesz (G) [${fragCnt}]`;
      dom.btnFrag.disabled = fragCnt <= 0;
      dom.btnFrag.classList.toggle('active', uiState.mode === 'grenade_M67');

      dom.btnSmoke.textContent = `Füst (F) [${smokeCnt}]`;
      dom.btnSmoke.disabled = smokeCnt <= 0;
      dom.btnSmoke.classList.toggle('active', uiState.mode === 'grenade_M18');
    }

    // Mód jelző
    const modeLabels = {
      default: 'Alap (Mozgás / Lövés)',
      look: 'Forgás — jelölj irányt',
      grenade_M67: 'M67 Repeszgránát dobás',
      grenade_M18: 'M18 Füstgránát dobás',
    };
    dom.modeIndicator.innerHTML = `Mód: <strong>${modeLabels[uiState.mode] || uiState.mode}</strong>`;

    // Debug gombok
    dom.btnFowToggle.textContent = uiState.fowEnabled ? 'FoW: BE' : 'FoW: KI (God)';
    const visLabels = { active: 'Látókúp: Aktív', team: 'Látókúp: Csapat', off: 'Látókúp: Ki' };
    dom.btnVisionToggle.textContent = visLabels[uiState.visionMode];

    // Napló
    dom.combatLog.innerHTML = '';
    for (const entry of state.logs.slice(0, 20)) {
      const div = document.createElement('div');
      div.className = `log-item ${entry.kind}`;
      div.textContent = `[K${entry.turn}] ${entry.text}`;
      dom.combatLog.appendChild(div);
    }

    this.updateAnalyzer();
  }
}
