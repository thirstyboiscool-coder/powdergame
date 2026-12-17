import { CATEGORIES, ELEMENTS, STATE } from './elements.js?v=5.8';
import { VIEW_MODES } from './renderer.js?v=5.8';
import {
  EDGE_MODES,
  GRAVITY_MODES,
  RESOLUTION_PRESETS,
  formatTemp,
  resetSettings,
  saveSettings,
} from './settings.js?v=5.8';

const FAV_KEY = 'powderforge_favorites_v1';
const STAMPS_KEY = 'powderforge_stamps_v1';

const CAT_ICONS = {
  powders: '∴',
  liquids: '💧',
  gases: '🔥',
  solids: '▣',
  explosives: '💥',
  nuclear: '☢',
  electronics: '⚡',
  life: '🌱',
  walls: '🧱',
  tools: '🌀',
};

export function loadFavorites() {
  try {
    const raw = localStorage.getItem(FAV_KEY);
    if (raw) return new Set(JSON.parse(raw));
  } catch {
    // ignore
  }
  return new Set(['SAND', 'WATR', 'FIRE', 'LAVA', 'ACID', 'SEED', 'C4', 'WIRE', 'SPRK', 'CLNE']);
}

export function saveFavorites(favSet) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify([...favSet]));
  } catch {
    // ignore
  }
}

export function loadStamps() {
  try {
    const raw = localStorage.getItem(STAMPS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveStamps(stamps) {
  try {
    localStorage.setItem(STAMPS_KEY, JSON.stringify(stamps));
  } catch {
    // ignore
  }
}

export function syncSliderValue(slider) {
  if (!slider) return;
  slider.style.setProperty('--attr-min', slider.min || '0');
  slider.style.setProperty('--attr-max', slider.max || '100');
  slider.style.setProperty('--control-value', slider.value);
}

export function installDialogFallbacks() {
  // Clean up dialog returnValue on close
  for (const dlg of document.querySelectorAll('dialog')) {
    dlg.addEventListener('close', () => {
      dlg.returnValue = '';
    });
  }

  // Fallback for browsers lacking HTMLDialogElement.prototype.closedBy
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }
}

export function renderCategories(container, activeCategory, onSelect) {
  container.innerHTML = '';
  for (const cat of CATEGORIES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `cat-btn${activeCategory === cat.id ? ' active' : ''}`;
    btn.dataset.cat = cat.id;
    btn.title = `${cat.name} — ${cat.description}`;
    btn.innerHTML = `<span class="cat-icon">${CAT_ICONS[cat.id] || '•'}</span><span class="cat-text">${cat.short}</span>`;
    btn.addEventListener('click', () => onSelect(cat.id));
    container.appendChild(btn);
  }
}

export function renderViewModeButtons(container, activeMode, onSelect) {
  container.innerHTML = '';
  for (const vm of VIEW_MODES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `view-btn${activeMode === vm.id ? ' active' : ''}`;
    btn.dataset.view = String(vm.id);
    btn.title = `${vm.name} (Key ${vm.id}): ${vm.desc}`;
    btn.textContent = `${vm.id}:${vm.short}`;
    btn.addEventListener('click', () => onSelect(vm.id));
    container.appendChild(btn);
  }
}

export function renderElementStrip({
  container,
  activeCategory,
  searchQuery,
  favorites,
  primaryId,
  secondaryId,
  labelStyle,
  onSelectPrimary,
  onSelectSecondary,
  onToggleFavorite,
  onHover,
}) {
  const q = searchQuery.trim().toLowerCase();
  const filtered = ELEMENTS.filter((el) => {
    if (q) {
      return (
        el.name.toLowerCase().includes(q) ||
        el.code.toLowerCase().includes(q) ||
        el.description.toLowerCase().includes(q)
      );
    }
    if (activeCategory === 'all') return true;
    if (activeCategory === 'favorites') return favorites.has(el.code);
    return el.category === activeCategory;
  });

  container.innerHTML = '';
  if (filtered.length === 0) {
    const empty = document.createElement('span');
    empty.style.color = 'var(--text-muted)';
    empty.style.padding = '0.3rem';
    empty.textContent = activeCategory === 'favorites'
      ? 'No favorites yet — click the ★ on any element to star it.'
      : 'No matching elements found.';
    container.appendChild(empty);
    return;
  }

  for (const el of filtered) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'elem-btn';
    if (el.id === primaryId) btn.classList.add('primary-selected');
    if (el.id === secondaryId) btn.classList.add('secondary-selected');
    btn.style.borderLeftColor = el.color;
    btn.title = `${el.name} (${el.code}) — Left-click: Primary | Right-click: Secondary\n${el.description}`;
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', String(el.id === primaryId));

    const label = labelStyle === 'name' ? el.name : el.code;
    const textSpan = document.createElement('span');
    textSpan.textContent = label;
    btn.appendChild(textSpan);

    const star = document.createElement('span');
    star.className = `elem-fav-star${favorites.has(el.code) ? ' starred' : ''}`;
    star.textContent = '★';
    star.title = 'Toggle favorite';
    star.addEventListener('click', (e) => {
      e.stopPropagation();
      onToggleFavorite(el.code);
    });
    btn.appendChild(star);

    btn.addEventListener('click', () => onSelectPrimary(el.id));
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      onSelectSecondary(el.id);
    });
    btn.addEventListener('mouseenter', () => onHover(el));
    container.appendChild(btn);
  }
}

export function renderEncyclopedia(grid, query, tempUnit, onPickElement) {
  const q = query.trim().toLowerCase();
  const stateNames = ['Empty', 'Solid', 'Powder', 'Liquid', 'Gas', 'Energy', 'Tool'];
  const list = ELEMENTS.filter((el) => {
    if (!q) return true;
    return (
      el.name.toLowerCase().includes(q) ||
      el.code.toLowerCase().includes(q) ||
      el.category.toLowerCase().includes(q) ||
      el.description.toLowerCase().includes(q) ||
      el.interactions.some((x) => x.toLowerCase().includes(q))
    );
  });

  grid.innerHTML = '';
  for (const el of list) {
    const card = document.createElement('article');
    card.className = 'info-card';

    const cat = CATEGORIES.find((c) => c.id === el.category);
    const interHtml = el.interactions.length
      ? `<ul class="info-interactions">${el.interactions.map((x) => `<li>${x}</li>`).join('')}</ul>`
      : '';

    card.innerHTML = `
      <div class="info-card-head">
        <div class="info-card-title">
          <span class="info-swatch" style="background:${el.color}"></span>
          <span>${el.name}</span>
          <span class="badge">${el.code}</span>
        </div>
        <button type="button" class="mini-btn pick-elem-btn">Use</button>
      </div>
      <div class="info-stats">
        <span class="badge">${cat ? cat.name : el.category}</span>
        <span class="badge">${stateNames[el.state] || 'Other'}</span>
        <span class="badge">Temp: ${formatTemp(el.defaultTemp, tempUnit)}</span>
        ${el.electric ? '<span class="badge">Conductive</span>' : ''}
        ${el.acidResist ? '<span class="badge">Acid-Proof</span>' : ''}
      </div>
      <p>${el.description}</p>
      ${interHtml}
    `;

    card.querySelector('.pick-elem-btn').addEventListener('click', () => {
      onPickElement(el.id);
    });
    grid.appendChild(card);
  }
}

export function renderStampsList(container, stamps, onLoadReplace, onUseStamp, onDelete) {
  container.innerHTML = '';
  if (!stamps.length) {
    const p = document.createElement('p');
    p.style.color = 'var(--text-muted)';
    p.textContent = 'No stamps saved yet. Save the current canvas or use the Stamp (V) selection tool on the canvas.';
    container.appendChild(p);
    return;
  }

  for (const stamp of stamps) {
    const card = document.createElement('div');
    card.className = 'stamp-card';
    card.innerHTML = `
      <strong>${escapeHtml(stamp.name)}</strong>
      <span style="font-size:0.74rem;color:var(--text-muted)">
        ${stamp.data.width}×${stamp.data.height} • ${stamp.data.cells.length.toLocaleString()} cells
      </span>
      <div class="stamp-card-actions">
        <button type="button" class="mini-btn btn-paste">Paste Stamp</button>
        <button type="button" class="mini-btn btn-load">Load Scene</button>
        <button type="button" class="mini-btn btn-del" style="color:var(--danger)">Delete</button>
      </div>
    `;
    card.querySelector('.btn-paste').addEventListener('click', () => onUseStamp(stamp));
    card.querySelector('.btn-load').addEventListener('click', () => onLoadReplace(stamp));
    card.querySelector('.btn-del').addEventListener('click', () => onDelete(stamp.id));
    container.appendChild(card);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function bindSettingsDialog(dialog, settings, callbacks) {
  // Populate dynamic select options
  const resSelect = dialog.querySelector('#set-resolution');
  resSelect.innerHTML = Object.entries(RESOLUTION_PRESETS)
    .map(([k, v]) => `<option value="${k}">${v.label}</option>`)
    .join('');

  const gravSelect = dialog.querySelector('#set-gravity-mode');
  gravSelect.innerHTML = Object.entries(GRAVITY_MODES)
    .map(([k, v]) => `<option value="${k}">${v.label}</option>`)
    .join('');

  const edgeSelect = dialog.querySelector('#set-edge-mode');
  edgeSelect.innerHTML = Object.entries(EDGE_MODES)
    .map(([k, v]) => `<option value="${k}">${v.label}</option>`)
    .join('');

  const viewSelect = dialog.querySelector('#set-view-mode');
  viewSelect.innerHTML = VIEW_MODES
    .map((vm) => `<option value="${vm.id}">${vm.id} — ${vm.name}</option>`)
    .join('');

  // Tab navigation
  const tabs = dialog.querySelectorAll('.settings-tab');
  const panels = dialog.querySelectorAll('.settings-panel');
  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      tabs.forEach((t) => t.classList.toggle('active', t === tab));
      panels.forEach((p) => p.classList.toggle('active', p.dataset.panel === target));
    });
  }

  function populateValues() {
    resSelect.value = settings.resolution;
    dialog.querySelector('#set-sim-speed').value = String(settings.simSpeed);
    gravSelect.value = settings.gravityMode;
    dialog.querySelector('#set-gravity-strength').value = String(settings.gravityStrength);
    edgeSelect.value = settings.edgeMode;
    dialog.querySelector('#set-air-enabled').checked = Boolean(settings.airEnabled);
    dialog.querySelector('#set-pressure-enabled').checked = Boolean(settings.pressureEnabled);
    dialog.querySelector('#set-air-drag').value = String(settings.airDrag);
    dialog.querySelector('#set-heat-enabled').checked = Boolean(settings.heatEnabled);
    dialog.querySelector('#set-ambient-temp').value = String(settings.ambientTemp);
    dialog.querySelector('#set-heat-speed').value = String(settings.heatSpeed);
    dialog.querySelector('#set-explosion-power').value = String(settings.explosionPower);
    dialog.querySelector('#set-bio-rate').value = String(settings.bioGrowthRate);
    dialog.querySelector('#set-rad-enabled').checked = Boolean(settings.radiationEnabled);

    dialog.querySelector('#set-theme').value = settings.theme;
    viewSelect.value = String(settings.viewMode);
    dialog.querySelector('#set-label-style').value = settings.labelStyle;
    dialog.querySelector('#set-temp-unit').value = settings.tempUnit;
    dialog.querySelector('#set-particle-noise').checked = Boolean(settings.particleNoise);
    dialog.querySelector('#set-glow-enabled').checked = Boolean(settings.glowEnabled);
    dialog.querySelector('#set-show-rad').checked = Boolean(settings.showRadiation);
    dialog.querySelector('#set-show-cursor').checked = Boolean(settings.showCursor);
    dialog.querySelector('#set-show-hud').checked = Boolean(settings.showHud);
    dialog.querySelector('#set-show-debug').checked = Boolean(settings.showDebug);
    dialog.querySelector('#set-fps-lock').checked = settings.fpsLock !== false;

    dialog.querySelector('#set-wheel-action').value = settings.wheelAction;
    dialog.querySelector('#set-right-click').value = settings.rightClickMode;
    dialog.querySelector('#set-smooth-stroke').checked = Boolean(settings.smoothStroke);
    dialog.querySelector('#set-sound-enabled').checked = Boolean(settings.soundEnabled);
    dialog.querySelector('#set-sound-volume').value = String(settings.soundVolume);

    updateReadouts();
  }

  function updateReadouts() {
    dialog.querySelector('#val-sim-speed').textContent = `${settings.simSpeed}x`;
    dialog.querySelector('#val-gravity-strength').textContent = Number(settings.gravityStrength).toFixed(1);
    dialog.querySelector('#val-air-drag').textContent = Number(settings.airDrag).toFixed(3);
    dialog.querySelector('#val-ambient-temp').textContent = formatTemp(settings.ambientTemp, settings.tempUnit);
    dialog.querySelector('#val-heat-speed').textContent = `${Number(settings.heatSpeed).toFixed(1)}x`;
    dialog.querySelector('#val-explosion-power').textContent = `${Number(settings.explosionPower).toFixed(1)}x`;
    dialog.querySelector('#val-bio-rate').textContent = `${Number(settings.bioGrowthRate).toFixed(1)}x`;
    dialog.querySelector('#val-sound-volume').textContent = `${Math.round(settings.soundVolume * 100)}%`;

    for (const r of dialog.querySelectorAll('input[type="range"]')) {
      syncSliderValue(r);
    }
  }

  function bindControl(selector, key, parser = (v) => v, onAfter = null) {
    const el = dialog.querySelector(selector);
    const ev = el.type === 'range' ? 'input' : 'change';
    el.addEventListener(ev, () => {
      settings[key] = el.type === 'checkbox' ? el.checked : parser(el.value);
      saveSettings(settings);
      updateReadouts();
      callbacks.onApply();
      if (onAfter) onAfter(settings[key]);
    });
  }

  bindControl('#set-resolution', 'resolution', String, (resKey) => {
    callbacks.onResolutionChange(resKey);
  });
  bindControl('#set-sim-speed', 'simSpeed', Number);
  bindControl('#set-gravity-mode', 'gravityMode', String);
  bindControl('#set-gravity-strength', 'gravityStrength', Number);
  bindControl('#set-edge-mode', 'edgeMode', String);
  bindControl('#set-air-enabled', 'airEnabled', Boolean);
  bindControl('#set-pressure-enabled', 'pressureEnabled', Boolean);
  bindControl('#set-air-drag', 'airDrag', Number);
  bindControl('#set-heat-enabled', 'heatEnabled', Boolean);
  bindControl('#set-ambient-temp', 'ambientTemp', Number);
  bindControl('#set-heat-speed', 'heatSpeed', Number);
  bindControl('#set-explosion-power', 'explosionPower', Number);
  bindControl('#set-bio-rate', 'bioGrowthRate', Number);
  bindControl('#set-rad-enabled', 'radiationEnabled', Boolean);

  bindControl('#set-theme', 'theme', String);
  bindControl('#set-view-mode', 'viewMode', Number);
  bindControl('#set-label-style', 'labelStyle', String);
  bindControl('#set-temp-unit', 'tempUnit', String);
  bindControl('#set-particle-noise', 'particleNoise', Boolean);
  bindControl('#set-glow-enabled', 'glowEnabled', Boolean);
  bindControl('#set-show-rad', 'showRadiation', Boolean);
  bindControl('#set-show-cursor', 'showCursor', Boolean);
  bindControl('#set-show-hud', 'showHud', Boolean);
  bindControl('#set-show-debug', 'showDebug', Boolean);
  bindControl('#set-fps-lock', 'fpsLock', Boolean);

  bindControl('#set-wheel-action', 'wheelAction', String);
  bindControl('#set-right-click', 'rightClickMode', String);
  bindControl('#set-smooth-stroke', 'smoothStroke', Boolean);
  bindControl('#set-sound-enabled', 'soundEnabled', Boolean);
  bindControl('#set-sound-volume', 'soundVolume', Number);

  dialog.querySelector('#btn-reset-settings').addEventListener('click', () => {
    const fresh = resetSettings();
    Object.assign(settings, fresh);
    populateValues();
    callbacks.onResolutionChange(settings.resolution);
    callbacks.onApply();
  });

  dialog.querySelector('#btn-clear-stamps').addEventListener('click', () => {
    callbacks.onClearStamps();
  });

  dialog.querySelector('#btn-export-settings').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'powderforge-settings.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  dialog.querySelector('#btn-close-settings').addEventListener('click', () => dialog.close());

  populateValues();
  return { populateValues };
}
