import { SoundEngine } from './audio.js?v=5.8';
import { CATEGORIES, EL, ELEMENTS } from './elements.js?v=5.8';
import { PRESETS } from './presets.js?v=5.8';
import { Renderer } from './renderer.js?v=5.8';
import {
  GRAVITY_MODES,
  RESOLUTION_PRESETS,
  formatTemp,
  loadSettings,
  saveSettings,
} from './settings.js?v=5.8';
import { Simulation } from './simulation.js?v=5.8';
import { BRUSH_SHAPES, drawFilledRect, drawLineStroke, floodFill, paintBrush } from './tools.js?v=5.8';
import {
  bindSettingsDialog,
  installDialogFallbacks,
  loadFavorites,
  loadStamps,
  renderCategories,
  renderElementStrip,
  renderEncyclopedia,
  renderStampsList,
  renderViewModeButtons,
  saveFavorites,
  saveStamps,
  syncSliderValue,
} from './ui.js?v=5.8';

const SHAPE_LABELS = {
  circle: '● Circle',
  square: '■ Square',
  diamond: '◆ Diamond',
  spray: '∴ Spray',
};

const settings = loadSettings();
const resPreset = RESOLUTION_PRESETS[settings.resolution] || RESOLUTION_PRESETS.standard;
const sim = new Simulation(resPreset.width, resPreset.height, settings);

const simCanvas = document.getElementById('sim-canvas');
const overlayCanvas = document.getElementById('overlay-canvas');
const canvasFrame = document.getElementById('canvas-frame');
const brushCursor = document.getElementById('brush-cursor');
const renderer = new Renderer(simCanvas, overlayCanvas);
const sound = new SoundEngine();
sound.configure(settings.soundEnabled, settings.soundVolume);

const canvasMetrics = {
  left: 0,
  top: 0,
  frameW: 320,
  frameH: 200,
  frameOffX: 0,
  frameOffY: 0,
  drawW: 320,
  drawH: 200,
  offX: 0,
  offY: 0,
  scaleX: 1,
  scaleY: 1,
};

function updateCanvasMetrics() {
  const rect = simCanvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const frameRect = canvasFrame ? canvasFrame.getBoundingClientRect() : rect;
  const canvasAspect = sim.width / sim.height;
  const rectAspect = rect.width / rect.height;
  let drawW = rect.width;
  let drawH = rect.height;
  let offX = 0;
  let offY = 0;
  if (rectAspect > canvasAspect) {
    drawW = rect.height * canvasAspect;
    offX = (rect.width - drawW) * 0.5;
  } else {
    drawH = rect.width / canvasAspect;
    offY = (rect.height - drawH) * 0.5;
  }
  canvasMetrics.left = rect.left;
  canvasMetrics.top = rect.top;
  canvasMetrics.frameW = rect.width;
  canvasMetrics.frameH = rect.height;
  canvasMetrics.frameOffX = rect.left - frameRect.left;
  canvasMetrics.frameOffY = rect.top - frameRect.top;
  canvasMetrics.drawW = drawW;
  canvasMetrics.drawH = drawH;
  canvasMetrics.offX = offX;
  canvasMetrics.offY = offY;
  canvasMetrics.scaleX = drawW / sim.width;
  canvasMetrics.scaleY = drawH / sim.height;
}

if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(updateCanvasMetrics).observe(simCanvas);
}
window.addEventListener('resize', updateCanvasMetrics);
window.addEventListener('scroll', updateCanvasMetrics, { passive: true });

sim.onEvent = (type, intensity) => sound.play(type, intensity);

const state = {
  settings,
  paused: false,
  primaryId: EL.SAND,
  secondaryId: EL.EMPT,
  activeCategory: 'powders',
  searchQuery: '',
  favorites: loadFavorites(),
  stamps: loadStamps(),
  brushSize: 6,
  brushShape: 'circle',
  toolMode: 'brush', // 'brush' | 'line' | 'rect' | 'fill' | 'sample' | 'select' | 'paste'
  shapePreview: null,
  activeStamp: null,
  stampRotate: 0,
  stampFlipH: false,
  zoomLoupe: false,
  highlightElem: false,
  cursor: { x: 0, y: 0, inside: false },
  drawing: { active: false, button: 0, startX: 0, startY: 0, lastX: 0, lastY: 0, tempMode: null },
  activeCommunitySave: null,
};

// DOM References
const elStrip = document.getElementById('element-strip');
const catList = document.getElementById('category-buttons');
const viewBtnsWrap = document.getElementById('view-mode-buttons');
const brushSlider = document.getElementById('brush-size-range');
const brushSizeVal = document.getElementById('brush-size-val');
const brushShapeBtn = document.getElementById('btn-brush-shape');
const brushShapeLabel = document.getElementById('brush-shape-label');
const presetSelect = document.getElementById('preset-select');
const searchInput = document.getElementById('element-search');
const stampBar = document.getElementById('stamp-bar');

const settingsDialog = document.getElementById('settings-dialog');
const infoDialog = document.getElementById('info-dialog');
const stampsDialog = document.getElementById('stamps-dialog');
const communityDialog = document.getElementById('community-dialog');
const helpDialog = document.getElementById('help-dialog');

installDialogFallbacks();

// Populate Presets dropdown
presetSelect.innerHTML = PRESETS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
presetSelect.addEventListener('change', () => {
  const preset = PRESETS.find((p) => p.id === presetSelect.value);
  if (!preset) return;
  sim.pushUndo();
  preset.build(sim);
  sim.recountParticles();
});

// Load initial preset ("Sandspiel Garden")
PRESETS[0].build(sim);
sim.recountParticles();

function updateThemeAndHud() {
  document.documentElement.dataset.theme = settings.theme;
  document.getElementById('hud-overlay').hidden = !settings.showHud;

  // Quick toggles (P G D N A M)
  const qtP = document.getElementById('qt-p');
  const qtG = document.getElementById('qt-g');
  const qtD = document.getElementById('qt-d');
  const qtN = document.getElementById('qt-n');
  const qtA = document.getElementById('qt-a');
  const qtRad = document.getElementById('qt-rad');
  const qtM = document.getElementById('qt-m');

  qtP.classList.toggle('active', settings.pressureEnabled);
  qtP.setAttribute('aria-pressed', String(settings.pressureEnabled));

  qtG.classList.toggle('active', settings.gravityMode !== 'zero' && settings.gravityStrength > 0);
  qtG.setAttribute('aria-pressed', String(settings.gravityMode !== 'zero'));

  qtD.classList.toggle('active', settings.showDebug);
  qtD.setAttribute('aria-pressed', String(settings.showDebug));

  qtN.classList.toggle('active', settings.heatEnabled);
  qtN.setAttribute('aria-pressed', String(settings.heatEnabled));

  qtA.classList.toggle('active', settings.airEnabled);
  qtA.setAttribute('aria-pressed', String(settings.airEnabled));

  qtRad.classList.toggle('active', Boolean(settings.showRadiation));
  qtRad.setAttribute('aria-pressed', String(Boolean(settings.showRadiation)));

  qtM.classList.toggle('active', settings.soundEnabled);
  qtM.setAttribute('aria-pressed', String(settings.soundEnabled));
  document.getElementById('hud-rad').hidden = !(settings.showRadiation || settings.viewMode === 9);

  document.getElementById('gravity-pill').textContent = `Gravity: ${GRAVITY_MODES[settings.gravityMode]?.label || settings.gravityMode}`;
  document.getElementById('speed-pill').textContent = `Speed: ${settings.simSpeed}x`;
  sound.configure(settings.soundEnabled, settings.soundVolume);
}

function updateActiveSwatches() {
  const pEl = ELEMENTS[state.primaryId] || ELEMENTS[EL.SAND];
  const sEl = ELEMENTS[state.secondaryId] || ELEMENTS[EL.EMPT];
  document.getElementById('primary-dot').style.background = pEl.color;
  document.getElementById('primary-code').textContent = pEl.code;
  document.getElementById('secondary-dot').style.background = sEl.color;
  document.getElementById('secondary-code').textContent = sEl.code;
  updateDetailLine(pEl);
}

function updateDetailLine(el) {
  const cat = CATEGORIES.find((c) => c.id === el.category);
  document.getElementById('detail-name').textContent = `${el.name} (${el.code})`;
  document.getElementById('detail-category').textContent = cat ? cat.name : el.category;
  document.getElementById('detail-desc').textContent = el.description;
}

function refreshCategories() {
  document.querySelectorAll('.category-rail > .cat-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.cat === state.activeCategory);
  });
  renderCategories(catList, state.activeCategory, (catId) => {
    state.activeCategory = catId;
    state.searchQuery = '';
    searchInput.value = '';
    refreshCategories();
    refreshElements();
  });
}

document.querySelectorAll('.category-rail > .cat-btn').forEach((b) => {
  b.addEventListener('click', () => {
    state.activeCategory = b.dataset.cat;
    state.searchQuery = '';
    searchInput.value = '';
    refreshCategories();
    refreshElements();
  });
});

function refreshElements() {
  renderElementStrip({
    container: elStrip,
    activeCategory: state.activeCategory,
    searchQuery: state.searchQuery,
    favorites: state.favorites,
    primaryId: state.primaryId,
    secondaryId: state.secondaryId,
    labelStyle: settings.labelStyle,
    onSelectPrimary: (id) => {
      state.primaryId = id;
      if (state.toolMode === 'paste' || state.toolMode === 'sample') setToolMode('brush');
      updateActiveSwatches();
      refreshElements();
    },
    onSelectSecondary: (id) => {
      state.secondaryId = id;
      updateActiveSwatches();
      refreshElements();
    },
    onToggleFavorite: (code) => {
      if (state.favorites.has(code)) state.favorites.delete(code);
      else state.favorites.add(code);
      saveFavorites(state.favorites);
      refreshElements();
    },
    onHover: (el) => updateDetailLine(el),
  });
}

function refreshViewModes() {
  renderViewModeButtons(viewBtnsWrap, settings.viewMode, (modeId) => {
    settings.viewMode = modeId;
    saveSettings(settings);
    refreshViewModes();
    settingsApi.populateValues();
  });
}

function setBrushSize(newSize) {
  state.brushSize = Math.max(0, Math.min(32, Math.round(newSize)));
  brushSlider.value = String(state.brushSize);
  syncSliderValue(brushSlider);
  brushSizeVal.textContent = `${state.brushSize}px`;
  document.querySelectorAll('.dot-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.size) === state.brushSize);
  });
  updateBrushCursorStyle();
}

function cycleBrushShape() {
  const idx = BRUSH_SHAPES.indexOf(state.brushShape);
  state.brushShape = BRUSH_SHAPES[(idx + 1) % BRUSH_SHAPES.length];
  brushShapeLabel.textContent = SHAPE_LABELS[state.brushShape];
  updateBrushCursorStyle();
}

function setToolMode(mode) {
  state.toolMode = mode;
  document.querySelectorAll('.mode-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === mode);
  });
  stampBar.hidden = mode !== 'paste';
  updateBrushCursorStyle();
}

function togglePause(force = null) {
  state.paused = force !== null ? force : !state.paused;
  const btn = document.getElementById('btn-play-pause');
  btn.setAttribute('aria-pressed', String(state.paused));
  document.getElementById('play-icon').textContent = state.paused ? '▶' : '⏸';
  document.getElementById('play-label').textContent = state.paused ? 'Play' : 'Pause';
  updateHud(performance.now(), true);
}

// Settings modal wiring
const settingsApi = bindSettingsDialog(settingsDialog, settings, {
  onApply: () => {
    updateThemeAndHud();
    updateBrushCursorStyle();
    refreshElements();
    refreshViewModes();
  },
  onResolutionChange: (resKey) => {
    const p = RESOLUTION_PRESETS[resKey] || RESOLUTION_PRESETS.standard;
    sim.resize(p.width, p.height);
    PRESETS[0].build(sim);
    sim.recountParticles();
    sim.markAllChunks();
    updateCanvasMetrics();
    updateBrushCursorStyle();
  },
  onClearStamps: () => {
    state.stamps = [];
    saveStamps(state.stamps);
    refreshStampsModal();
  },
});

// Topbar buttons
document.getElementById('btn-play-pause').addEventListener('click', () => togglePause());
document.getElementById('btn-step').addEventListener('click', () => {
  togglePause(true);
  sim.step();
});
document.getElementById('btn-undo').addEventListener('click', () => sim.undo());
document.getElementById('btn-redo').addEventListener('click', () => sim.redo());
document.getElementById('btn-clear').addEventListener('click', () => {
  sim.pushUndo();
  sim.clear();
});

brushSlider.addEventListener('input', () => setBrushSize(Number(brushSlider.value)));
document.querySelectorAll('.dot-btn').forEach((btn) => {
  btn.addEventListener('click', () => setBrushSize(Number(btn.dataset.size)));
});
brushShapeBtn.addEventListener('click', cycleBrushShape);

document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => setToolMode(btn.dataset.mode));
});

document.getElementById('btn-swap').addEventListener('click', () => {
  const tmp = state.primaryId;
  state.primaryId = state.secondaryId;
  state.secondaryId = tmp;
  updateActiveSwatches();
  refreshElements();
});

document.getElementById('btn-zoom-loupe').addEventListener('click', (e) => {
  state.zoomLoupe = !state.zoomLoupe;
  e.currentTarget.setAttribute('aria-pressed', String(state.zoomLoupe));
});

document.getElementById('btn-highlight').addEventListener('click', (e) => {
  state.highlightElem = !state.highlightElem;
  e.currentTarget.setAttribute('aria-pressed', String(state.highlightElem));
});

document.getElementById('btn-theme').addEventListener('click', () => {
  const order = ['dark', 'light', 'midnight'];
  settings.theme = order[(order.indexOf(settings.theme) + 1) % order.length];
  saveSettings(settings);
  updateThemeAndHud();
  settingsApi.populateValues();
});

document.getElementById('btn-settings').addEventListener('click', () => {
  settingsApi.populateValues();
  settingsDialog.showModal();
});

// Quick Physics Toggles (P G D N A M)
document.getElementById('qt-p').addEventListener('click', () => {
  settings.pressureEnabled = !settings.pressureEnabled;
  saveSettings(settings);
  updateThemeAndHud();
  settingsApi.populateValues();
});
document.getElementById('qt-g').addEventListener('click', () => {
  const keys = Object.keys(GRAVITY_MODES);
  settings.gravityMode = keys[(keys.indexOf(settings.gravityMode) + 1) % keys.length];
  saveSettings(settings);
  updateThemeAndHud();
  settingsApi.populateValues();
});
document.getElementById('qt-d').addEventListener('click', () => {
  settings.showDebug = !settings.showDebug;
  saveSettings(settings);
  updateThemeAndHud();
  settingsApi.populateValues();
});
document.getElementById('qt-n').addEventListener('click', () => {
  settings.heatEnabled = !settings.heatEnabled;
  saveSettings(settings);
  updateThemeAndHud();
  settingsApi.populateValues();
});
document.getElementById('qt-a').addEventListener('click', () => {
  settings.airEnabled = !settings.airEnabled;
  saveSettings(settings);
  updateThemeAndHud();
  settingsApi.populateValues();
});
document.getElementById('qt-rad').addEventListener('click', () => {
  settings.showRadiation = !settings.showRadiation;
  saveSettings(settings);
  updateThemeAndHud();
  settingsApi.populateValues();
});
document.getElementById('qt-m').addEventListener('click', () => {
  settings.soundEnabled = !settings.soundEnabled;
  if (settings.soundEnabled) sound.unlock();
  saveSettings(settings);
  updateThemeAndHud();
  settingsApi.populateValues();
});

// Encyclopedia Dialog
const infoGrid = document.getElementById('info-grid');
const infoSearch = document.getElementById('info-search');
function refreshEncyclopedia() {
  renderEncyclopedia(infoGrid, infoSearch.value, settings.tempUnit, (elemId) => {
    state.primaryId = elemId;
    state.activeCategory = ELEMENTS[elemId].category;
    updateActiveSwatches();
    refreshCategories();
    refreshElements();
    infoDialog.close();
  });
}
document.getElementById('btn-info').addEventListener('click', () => {
  refreshEncyclopedia();
  infoDialog.showModal();
});
infoSearch.addEventListener('input', refreshEncyclopedia);
document.getElementById('btn-close-info').addEventListener('click', () => infoDialog.close());

// Stamps & Export Dialog
function exportPNG() {
  const link = document.createElement('a');
  link.download = `powderforge-${Date.now()}.png`;
  link.href = simCanvas.toDataURL('image/png');
  link.click();
}

function exportJSON() {
  const payload = sim.exportRegion(0, 0, sim.width, sim.height);
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `powderforge-scene-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function refreshStampsModal() {
  renderStampsList(
    document.getElementById('stamps-list'),
    state.stamps,
    (stamp) => {
      sim.pushUndo();
      sim.importRegion(stamp.data, 0, 0, { clear: true });
      sim.recountParticles();
      stampsDialog.close();
    },
    (stamp) => {
      state.activeStamp = stamp.data;
      state.stampRotate = 0;
      state.stampFlipH = false;
      setToolMode('paste');
      stampsDialog.close();
    },
    (id) => {
      state.stamps = state.stamps.filter((s) => s.id !== id);
      saveStamps(state.stamps);
      refreshStampsModal();
    }
  );
}

document.getElementById('btn-stamps').addEventListener('click', () => {
  refreshStampsModal();
  stampsDialog.showModal();
});
document.getElementById('btn-close-stamps').addEventListener('click', () => stampsDialog.close());
document.getElementById('btn-save-canvas-stamp').addEventListener('click', () => {
  const nameInput = document.getElementById('stamp-name-input');
  const name = nameInput.value.trim() || `Scene ${state.stamps.length + 1}`;
  const data = sim.exportRegion(0, 0, sim.width, sim.height);
  state.stamps.unshift({ id: String(Date.now()), name, data });
  if (state.stamps.length > 24) state.stamps.pop();
  saveStamps(state.stamps);
  nameInput.value = '';
  refreshStampsModal();
});
document.getElementById('btn-export-json').addEventListener('click', exportJSON);
document.getElementById('btn-export-png').addEventListener('click', exportPNG);
document.getElementById('btn-export-png-modal').addEventListener('click', exportPNG);

document.getElementById('input-import-json').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    sim.pushUndo();
    sim.importRegion(parsed, 0, 0, { clear: true });
    sim.recountParticles();
    stampsDialog.close();
  } catch {
    // ignore invalid file
  }
  e.target.value = '';
});

document.getElementById('btn-stamp-rotate').addEventListener('click', () => {
  state.stampRotate = (state.stampRotate + 90) % 360;
});
document.getElementById('btn-stamp-flip').addEventListener('click', () => {
  state.stampFlipH = !state.stampFlipH;
});
document.getElementById('btn-stamp-cancel').addEventListener('click', () => {
  setToolMode('brush');
});

// Help Dialog
document.getElementById('btn-help').addEventListener('click', () => helpDialog.showModal());
document.getElementById('btn-close-help').addEventListener('click', () => helpDialog.close());

// Community Gallery (MySQL API)
const simTitleBtn = document.getElementById('btn-sim-title');
const simVoteBtn = document.getElementById('btn-sim-vote');
const dbBadge = document.getElementById('db-status-badge');
const communityGrid = document.getElementById('community-grid');
const communityFeedback = document.getElementById('community-feedback');
const communitySearch = document.getElementById('community-search');
const communitySort = document.getElementById('community-sort');

function updateActiveSimFooter() {
  if (!state.activeCommunitySave) {
    simTitleBtn.textContent = '[untitled simulation]';
    simVoteBtn.textContent = '▲ Vote';
    simVoteBtn.disabled = true;
    return;
  }
  simTitleBtn.textContent = state.activeCommunitySave.title;
  simVoteBtn.textContent = `▲ ${state.activeCommunitySave.votes ?? 0}`;
  simVoteBtn.disabled = false;
}

async function fetchCommunitySaves() {
  communityFeedback.textContent = 'Loading community creations...';
  try {
    const healthRes = await fetch('/api/health');
    const health = await healthRes.json();
    dbBadge.textContent = health.ok ? 'MySQL Connected' : 'DB Offline';

    const params = new URLSearchParams({
      sort: communitySort.value || 'top',
      q: communitySearch.value.trim(),
    });
    const res = await fetch(`/api/saves?${params.toString()}`);
    const payload = await res.json();

    if (!res.ok || !payload.ok) {
      communityFeedback.textContent = payload.error || 'Database unavailable (local stamps still work).';
      communityGrid.innerHTML = '';
      return;
    }

    communityFeedback.textContent = payload.saves.length
      ? `${payload.saves.length} community simulation${payload.saves.length === 1 ? '' : 's'} found`
      : 'No community saves yet — be the first to publish your canvas!';

    renderCommunityGrid(payload.saves);
  } catch {
    dbBadge.textContent = 'Static / Offline';
    communityFeedback.textContent = 'Community server API is offline. Start Node server with MySQL to browse & publish.';
    communityGrid.innerHTML = '';
  }
}

function renderCommunityGrid(saves) {
  communityGrid.innerHTML = '';
  for (const item of saves) {
    const card = document.createElement('article');
    card.className = 'community-card';

    const thumb = document.createElement('img');
    thumb.className = 'community-thumb';
    thumb.alt = item.title;
    if (item.thumbnail) thumb.src = item.thumbnail;
    card.appendChild(thumb);

    const titleEl = document.createElement('strong');
    titleEl.textContent = item.title;
    card.appendChild(titleEl);

    const meta = document.createElement('div');
    meta.className = 'community-meta';
    meta.innerHTML = `<span>by ${escapeText(item.author)}</span><span>${Number(item.particle_count || 0).toLocaleString()} pts</span>`;
    card.appendChild(meta);

    if (item.tags) {
      const tagRow = document.createElement('div');
      tagRow.className = 'community-meta';
      tagRow.textContent = `#${item.tags}`;
      card.appendChild(tagRow);
    }

    const actions = document.createElement('div');
    actions.className = 'stamp-card-actions';

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'mini-btn';
    loadBtn.textContent = 'Load Scene';
    loadBtn.addEventListener('click', () => loadCommunitySave(item.id));

    const voteBtn = document.createElement('button');
    voteBtn.type = 'button';
    voteBtn.className = 'mini-btn vote-btn';
    voteBtn.textContent = `▲ ${item.votes ?? 0}`;
    voteBtn.addEventListener('click', async () => {
      const votes = await upvoteCommunitySave(item.id);
      if (votes !== null) voteBtn.textContent = `▲ ${votes}`;
    });

    actions.appendChild(loadBtn);
    actions.appendChild(voteBtn);
    card.appendChild(actions);
    communityGrid.appendChild(card);
  }
}

function escapeText(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function loadCommunitySave(id) {
  try {
    const res = await fetch(`/api/saves/${id}`);
    const payload = await res.json();
    if (!res.ok || !payload.ok || !payload.save?.data) {
      communityFeedback.textContent = payload.error || 'Could not load simulation.';
      return;
    }
    sim.pushUndo();
    if (payload.save.width && payload.save.height && (payload.save.width !== sim.width || payload.save.height !== sim.height)) {
      sim.resize(payload.save.width, payload.save.height);
    }
    sim.importRegion(payload.save.data, 0, 0, { clear: true });
    sim.recountParticles();
    state.activeCommunitySave = { id: payload.save.id, title: payload.save.title, votes: payload.save.votes };
    updateActiveSimFooter();
    communityDialog.close();
  } catch {
    communityFeedback.textContent = 'Network error loading simulation.';
  }
}

async function upvoteCommunitySave(id) {
  try {
    const res = await fetch(`/api/saves/${id}/vote`, { method: 'POST' });
    const payload = await res.json();
    if (!res.ok || !payload.ok) return null;
    if (state.activeCommunitySave && state.activeCommunitySave.id === id) {
      state.activeCommunitySave.votes = payload.votes;
      updateActiveSimFooter();
    }
    return payload.votes;
  } catch {
    return null;
  }
}

document.getElementById('btn-publish-sim').addEventListener('click', async () => {
  const titleInput = document.getElementById('pub-title');
  const authorInput = document.getElementById('pub-author');
  const tagsInput = document.getElementById('pub-tags');
  const title = titleInput.value.trim();
  if (!title) {
    communityFeedback.textContent = 'Enter a title before publishing.';
    titleInput.focus();
    return;
  }

  communityFeedback.textContent = 'Publishing to MySQL...';
  try {
    const data = sim.exportRegion(0, 0, sim.width, sim.height);
    const thumbnail = simCanvas.toDataURL('image/png');
    const res = await fetch('/api/saves', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        author: authorInput.value.trim() || 'Anonymous',
        tags: tagsInput.value.trim(),
        thumbnail,
        data,
      }),
    });
    const payload = await res.json();
    if (!res.ok || !payload.ok) {
      communityFeedback.textContent = payload.error || 'Publish failed.';
      return;
    }
    state.activeCommunitySave = { id: payload.id, title, votes: 0 };
    updateActiveSimFooter();
    titleInput.value = '';
    tagsInput.value = '';
    await fetchCommunitySaves();
    communityFeedback.textContent = `Published "${title}" (#${payload.id}) to MySQL!`;
  } catch {
    communityFeedback.textContent = 'Could not reach server API to publish.';
  }
});

function openCommunityModal() {
  communityDialog.showModal();
  fetchCommunitySaves();
}

document.getElementById('btn-community').addEventListener('click', openCommunityModal);
simTitleBtn.addEventListener('click', openCommunityModal);
simVoteBtn.addEventListener('click', () => {
  if (state.activeCommunitySave) upvoteCommunitySave(state.activeCommunitySave.id);
});
document.getElementById('btn-close-community').addEventListener('click', () => communityDialog.close());
document.getElementById('btn-refresh-community').addEventListener('click', fetchCommunitySaves);
communitySort.addEventListener('change', fetchCommunitySaves);
communitySearch.addEventListener('input', fetchCommunitySaves);

// Element search
searchInput.addEventListener('input', () => {
  state.searchQuery = searchInput.value;
  refreshElements();
});

// --- Canvas Pointer & Zero-Lag Brush Cursor ---
function updateBrushCursorStyle() {
  if (!brushCursor) return;
  if (!settings.showCursor || !state.cursor.inside || state.toolMode === 'paste') {
    brushCursor.hidden = true;
    return;
  }
  const isCross = state.toolMode === 'sample' || state.toolMode === 'fill';
  const shapeClass = isCross ? 'shape-crosshair' : `shape-${state.brushShape}`;
  const themeClass = settings.theme === 'light' ? ' theme-light' : '';
  brushCursor.className = `brush-cursor ${shapeClass}${themeClass}`;

  let w, h, rot = '';
  if (isCross) {
    w = 14;
    h = 14;
  } else {
    const r = Math.max(0.5, state.brushSize);
    w = Math.max(4, Math.round(r * 2 * canvasMetrics.scaleX));
    h = Math.max(4, Math.round(r * 2 * canvasMetrics.scaleY));
    if (state.brushShape === 'diamond') {
      w = Math.max(4, Math.round(w * 0.7071));
      h = Math.max(4, Math.round(h * 0.7071));
      rot = ' rotate(45deg)';
    }
  }
  brushCursor.style.width = `${w}px`;
  brushCursor.style.height = `${h}px`;

  const cx = (state.cursor.rawX ?? (canvasMetrics.offX + (state.cursor.x + 0.5) * canvasMetrics.scaleX)) + (canvasMetrics.frameOffX || 0);
  const cy = (state.cursor.rawY ?? (canvasMetrics.offY + (state.cursor.y + 0.5) * canvasMetrics.scaleY)) + (canvasMetrics.frameOffY || 0);
  brushCursor.style.transform = `translate3d(${(cx - w * 0.5).toFixed(1)}px, ${(cy - h * 0.5).toFixed(1)}px, 0)${rot}`;
  brushCursor.hidden = false;
}

function clientToGrid(clientX, clientY) {
  if (canvasMetrics.frameW <= 0) updateCanvasMetrics();
  const relX = clientX - canvasMetrics.left;
  const relY = clientY - canvasMetrics.top;
  const gx = Math.floor(((relX - canvasMetrics.offX) / canvasMetrics.drawW) * sim.width);
  const gy = Math.floor(((relY - canvasMetrics.offY) / canvasMetrics.drawH) * sim.height);
  return {
    x: Math.max(0, Math.min(sim.width - 1, gx)),
    y: Math.max(0, Math.min(sim.height - 1, gy)),
    rawX: relX,
    rawY: relY,
  };
}

function getElementForButton(button) {
  if (button === 2) {
    if (settings.rightClickMode === 'erase') return EL.EMPT;
    return state.secondaryId;
  }
  return state.primaryId;
}

simCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

simCanvas.addEventListener('pointerdown', (e) => {
  sound.unlock();
  updateCanvasMetrics();
  const pt = clientToGrid(e.clientX, e.clientY);
  state.cursor = { ...pt, inside: true };
  updateBrushCursorStyle();

  // Middle click or right-click sample mode
  if (e.button === 1 || (e.button === 2 && settings.rightClickMode === 'sample') || state.toolMode === 'sample') {
    e.preventDefault();
    const sampled = sim.type[sim.idx(pt.x, pt.y)];
    if (sampled !== EL.EMPT) {
      state.primaryId = sampled;
      updateActiveSwatches();
      refreshElements();
    }
    if (state.toolMode === 'sample') setToolMode('brush');
    return;
  }

  if (state.toolMode === 'paste' && state.activeStamp) {
    sim.pushUndo();
    const rw = (state.stampRotate === 90 || state.stampRotate === 270) ? state.activeStamp.height : state.activeStamp.width;
    const rh = (state.stampRotate === 90 || state.stampRotate === 270) ? state.activeStamp.width : state.activeStamp.height;
    sim.importRegion(
      state.activeStamp,
      pt.x - Math.floor(rw / 2),
      pt.y - Math.floor(rh / 2),
      { rotate: state.stampRotate, flipH: state.stampFlipH }
    );
    sim.recountParticles();
    return;
  }

  const elemId = getElementForButton(e.button);
  if (state.toolMode === 'fill') {
    sim.pushUndo();
    floodFill(sim, pt.x, pt.y, elemId);
    return;
  }

  simCanvas.setPointerCapture(e.pointerId);
  const tempMode = e.shiftKey ? 'line' : e.altKey ? 'rect' : state.toolMode;

  state.drawing = {
    active: true,
    button: e.button,
    startX: pt.x,
    startY: pt.y,
    lastX: pt.x,
    lastY: pt.y,
    tempMode,
  };

  if (tempMode === 'brush') {
    sim.pushUndo();
    paintBrush(sim, pt.x, pt.y, state.brushSize, state.brushShape, elemId, pt.x, pt.y);
  } else if (tempMode === 'line' || tempMode === 'rect' || tempMode === 'select') {
    state.shapePreview = { kind: tempMode, x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y };
  }
});

simCanvas.addEventListener('pointermove', (e) => {
  const pt = clientToGrid(e.clientX, e.clientY);
  state.cursor = { ...pt, inside: true };
  updateBrushCursorStyle();

  if (!state.drawing.active) return;

  const mode = state.drawing.tempMode;
  const elemId = getElementForButton(state.drawing.button);

  if (mode === 'brush') {
    if (settings.smoothStroke) {
      drawLineStroke(sim, state.drawing.lastX, state.drawing.lastY, pt.x, pt.y, state.brushSize, state.brushShape, elemId);
    } else {
      paintBrush(sim, pt.x, pt.y, state.brushSize, state.brushShape, elemId, state.drawing.lastX, state.drawing.lastY);
    }
    state.drawing.lastX = pt.x;
    state.drawing.lastY = pt.y;
  } else if (state.shapePreview) {
    state.shapePreview.x1 = pt.x;
    state.shapePreview.y1 = pt.y;
  }
});

function finishStroke(e) {
  if (!state.drawing.active) return;
  const pt = clientToGrid(e.clientX, e.clientY);
  const mode = state.drawing.tempMode;
  const elemId = getElementForButton(state.drawing.button);

  if (mode === 'line') {
    sim.pushUndo();
    drawLineStroke(sim, state.drawing.startX, state.drawing.startY, pt.x, pt.y, state.brushSize, state.brushShape, elemId);
  } else if (mode === 'rect') {
    sim.pushUndo();
    drawFilledRect(sim, state.drawing.startX, state.drawing.startY, pt.x, pt.y, elemId);
  } else if (mode === 'select') {
    const x0 = Math.min(state.drawing.startX, pt.x);
    const y0 = Math.min(state.drawing.startY, pt.y);
    const w = Math.max(1, Math.abs(pt.x - state.drawing.startX) + 1);
    const h = Math.max(1, Math.abs(pt.y - state.drawing.startY) + 1);
    const stampData = sim.exportRegion(x0, y0, w, h);
    if (stampData.cells.length > 0) {
      state.activeStamp = stampData;
      state.stampRotate = 0;
      state.stampFlipH = false;
      state.stamps.unshift({ id: String(Date.now()), name: `Stamp ${w}×${h}`, data: stampData });
      if (state.stamps.length > 24) state.stamps.pop();
      saveStamps(state.stamps);
      setToolMode('paste');
    }
  }

  state.drawing.active = false;
  state.shapePreview = null;
}

simCanvas.addEventListener('pointerup', finishStroke);
simCanvas.addEventListener('pointercancel', finishStroke);
simCanvas.addEventListener('pointerleave', () => {
  state.cursor.inside = false;
  updateBrushCursorStyle();
});

simCanvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const dir = e.deltaY < 0 ? 1 : -1;
  if (settings.wheelAction === 'brush') {
    setBrushSize(state.brushSize + dir * (state.brushSize >= 10 ? 2 : 1));
    updateBrushCursorStyle();
  } else if (settings.wheelAction === 'zoom') {
    state.zoomLoupe = dir > 0;
    document.getElementById('btn-zoom-loupe').setAttribute('aria-pressed', String(state.zoomLoupe));
  } else if (settings.wheelAction === 'element') {
    const idx = ELEMENTS.findIndex((el) => el.id === state.primaryId);
    const next = (idx + dir + ELEMENTS.length) % ELEMENTS.length;
    state.primaryId = ELEMENTS[next].id;
    updateActiveSwatches();
    refreshElements();
  }
}, { passive: false });

// --- Browser-Safe Keyboard Shortcuts ---
// Explicitly avoids ALL Ctrl+/Meta+/F1-F12 browser shortcuts!
window.addEventListener('keydown', (e) => {
  // Never hijack browser shortcuts (Ctrl+W, Ctrl+T, Ctrl+R, Ctrl+F, etc.)
  if (e.ctrlKey || e.metaKey) return;
  if (document.querySelector('dialog[open]')) return;
  if (e.target && e.target.closest('input, textarea, select, [contenteditable]')) {
    if (e.key === 'Escape') e.target.blur();
    return;
  }

  const k = e.key.toLowerCase();

  if (e.code === 'Space') {
    e.preventDefault();
    togglePause();
    return;
  }
  if (k === '.' || e.key === 'ArrowRight') {
    e.preventDefault();
    togglePause(true);
    sim.step();
    updateHud();
    return;
  }
  if (k === '[') {
    setBrushSize(state.brushSize - 1);
    return;
  }
  if (k === ']') {
    setBrushSize(state.brushSize + 1);
    return;
  }
  if (k === 'b') { cycleBrushShape(); return; }
  if (k === 'l') { setToolMode('line'); return; }
  if (k === 'r') { setToolMode('rect'); return; }
  if (k === 'g') { setToolMode('fill'); return; }
  if (k === 'q') { setToolMode('sample'); return; }
  if (k === 'v') { setToolMode('select'); return; }
  if (k === 'e') { state.primaryId = EL.EMPT; updateActiveSwatches(); refreshElements(); return; }
  if (k === 'x') {
    const tmp = state.primaryId;
    state.primaryId = state.secondaryId;
    state.secondaryId = tmp;
    updateActiveSwatches();
    refreshElements();
    return;
  }
  if (k === 'u') {
    if (e.shiftKey) sim.redo();
    else sim.undo();
    return;
  }
  if (e.key === 'Backspace' && e.shiftKey) {
    e.preventDefault();
    sim.pushUndo();
    sim.clear();
    return;
  }
  if (k === 't') {
    if (e.shiftKey) state.stampFlipH = !state.stampFlipH;
    else state.stampRotate = (state.stampRotate + 90) % 360;
    return;
  }
  if (k === 'z') {
    state.zoomLoupe = !state.zoomLoupe;
    document.getElementById('btn-zoom-loupe').setAttribute('aria-pressed', String(state.zoomLoupe));
    return;
  }
  if (k === 'k') {
    state.highlightElem = !state.highlightElem;
    document.getElementById('btn-highlight').setAttribute('aria-pressed', String(state.highlightElem));
    return;
  }
  if (k === 'p') { document.getElementById('qt-p').click(); return; }
  if (k === 'd') { document.getElementById('qt-d').click(); return; }
  if (k === 'n') { document.getElementById('qt-n').click(); return; }
  if (k === 'a') { document.getElementById('qt-a').click(); return; }
  if (k === 'i') { document.getElementById('qt-rad').click(); return; }
  if (k === 'm') { document.getElementById('qt-m').click(); return; }
  if (k === 'h') {
    settings.showHud = !settings.showHud;
    saveSettings(settings);
    updateThemeAndHud();
    settingsApi.populateValues();
    return;
  }
  if (k === 'o') {
    settingsApi.populateValues();
    settingsDialog.showModal();
    return;
  }
  if (k === '/') {
    e.preventDefault();
    searchInput.focus();
    return;
  }
  if (e.key === '?') {
    helpDialog.showModal();
    return;
  }
  if (e.key === 'Escape') {
    setToolMode('brush');
    state.shapePreview = null;
    return;
  }
  if (/^[0-9]$/.test(e.key)) {
    settings.viewMode = Number(e.key);
    saveSettings(settings);
    refreshViewModes();
    settingsApi.populateValues();
  }
});

// --- HUD Update & Main Animation Loop ---
let fpsFrames = 0;
let fpsLastTime = performance.now();
let currentFps = 60;
let lastHudTextTime = 0;

const hudStatusEl = document.getElementById('hud-status');
const hudCoordsEl = document.getElementById('hud-coords');
const hudHoverEl = document.getElementById('hud-hover');
const hudTempEl = document.getElementById('hud-temp');
const hudPressEl = document.getElementById('hud-press');
const hudRadEl = document.getElementById('hud-rad');
const hudPartsEl = document.getElementById('hud-parts');
const fpsBadgeEl = document.getElementById('fps-badge');
const hudPrev = { status: '', coords: '', hover: '', temp: '', press: '', rad: '', radHidden: true, parts: '' };

function setTextIfChanged(el, key, value) {
  if (hudPrev[key] !== value) {
    hudPrev[key] = value;
    el.textContent = value;
  }
}

function updateHud(now = performance.now(), force = false) {
  if (!settings.showHud) return;
  if (!force && now - lastHudTextTime < 65) return;
  lastHudTextTime = now;

  const cx = state.cursor.x;
  const cy = state.cursor.y;
  const i = sim.idx(cx, cy);
  const t = sim.type[i];
  const el = ELEMENTS[t] || ELEMENTS[0];
  const air = sim.getAirAt(cx, cy);

  setTextIfChanged(hudStatusEl, 'status', state.paused ? 'PAUSED' : 'RUN');
  setTextIfChanged(hudCoordsEl, 'coords', `X:${cx} Y:${cy}`);
  setTextIfChanged(hudHoverEl, 'hover', t === EL.EMPT ? 'Empty' : `${el.code} (${el.name})`);
  setTextIfChanged(hudTempEl, 'temp', formatTemp(sim.temp[i], settings.tempUnit));
  setTextIfChanged(hudPressEl, 'press', `P:${air.pressure.toFixed(2)}`);

  const showRadChip = Boolean(settings.showRadiation || settings.viewMode === 9);
  if (hudPrev.radHidden !== !showRadChip) {
    hudPrev.radHidden = !showRadChip;
    hudRadEl.hidden = !showRadChip;
  }
  if (showRadChip) {
    setTextIfChanged(hudRadEl, 'rad', `Rad:${sim.getRadAt(cx, cy).toFixed(1)} (${sim.radCount})`);
  }
  setTextIfChanged(hudPartsEl, 'parts', `Parts:${sim.particleCount.toLocaleString()}`);
}

let lastFrameTick = 0;

function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  if (settings.fpsLock !== false) {
    if (now - lastFrameTick < 15.5) return;
    lastFrameTick = now;
  }

  if (!state.paused) {
    const steps = Math.max(1, Math.min(4, settings.simSpeed || 1));
    for (let s = 0; s < steps; s++) {
      sim.step();
    }
  }

  renderer.render(sim, settings, state.highlightElem ? state.primaryId : -1);
  renderer.renderOverlay(sim, state, canvasMetrics);
  updateHud(now);

  fpsFrames++;
  if (now - fpsLastTime >= 400) {
    currentFps = Math.round((fpsFrames * 1000) / (now - fpsLastTime));
    fpsFrames = 0;
    fpsLastTime = now;
    fpsBadgeEl.textContent = `FPS: ${currentFps}`;
  }
}

// Initial UI setup
updateCanvasMetrics();
setBrushSize(6);
updateThemeAndHud();
updateActiveSwatches();
refreshCategories();
refreshElements();
refreshViewModes();
requestAnimationFrame(frame);
