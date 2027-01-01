// ============================================================================
// src/main.js — Alkalmazás belépési pont (összeköti a motort, renderert és UI-t)
// ============================================================================

import { createInitialState } from './engine/game.js';
import { TacticalAudio } from './ui/audio.js';
import { TacticalRenderer } from './ui/renderer.js';
import { TacticalController } from './ui/controller.js';

function boot() {
  const mapCanvas = document.getElementById('game-canvas');
  const profileCanvas = document.getElementById('profile-canvas');
  if (!mapCanvas || !profileCanvas) {
    throw new Error('Hiányzó canvas elem az index.html-ben.');
  }

  const state = createInitialState();
  const audio = new TacticalAudio();
  const renderer = new TacticalRenderer(mapCanvas, profileCanvas);
  const controller = new TacticalController(state, renderer, audio);

  const handleResize = () => {
    renderer.resize(controller.state.map[0].length, controller.state.map.length);
    renderer.renderProfile(controller.state, controller.uiState);
  };

  handleResize();
  window.addEventListener('resize', handleResize);

  function frame() {
    renderer.render(controller.state, controller.uiState);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

try {
  boot();
} catch (err) {
  if (typeof window.__showFatalError === 'function') {
    window.__showFatalError(`[INDÍTÁSI HIBA] ${err.message}`);
  }
  console.error(err);
}
