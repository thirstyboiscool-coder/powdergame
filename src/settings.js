// Persistent settings schema and defaults for PowderForge.

const STORAGE_KEY = 'powderforge_settings_v1';

export const RESOLUTION_PRESETS = {
  fast: { label: '240 x 150 (Fast)', width: 240, height: 150 },
  standard: { label: '320 x 200 (Standard)', width: 320, height: 200 },
  hd: { label: '420 x 260 (High Detail)', width: 420, height: 260 },
};

export const GRAVITY_MODES = {
  down: { label: 'Earth Down' },
  up: { label: 'Inverted Up' },
  zero: { label: 'Zero-G Float' },
  radial_in: { label: 'Radial Center Pull' },
  radial_out: { label: 'Radial Outward Push' },
};

export const EDGE_MODES = {
  wall: { label: 'Solid Borders' },
  void: { label: 'Open Void Edges' },
  wrap: { label: 'Wrap Horizontal' },
};

export const DEFAULT_SETTINGS = {
  // Simulation & Physics
  resolution: 'standard',
  simSpeed: 1,
  gravityMode: 'down',
  gravityStrength: 1.0,
  edgeMode: 'wall',
  airEnabled: true,
  pressureEnabled: true,
  airDrag: 0.985,
  heatEnabled: true,
  ambientTemp: 22,
  heatSpeed: 1.0,
  radiationEnabled: true,
  showRadiation: false,
  explosionPower: 1.0,
  bioGrowthRate: 1.0,

  // Visuals & UI
  theme: 'dark', // 'dark' (Powder Toy) | 'light' (Sandspiel) | 'midnight'
  viewMode: 0, // 0..9
  glowEnabled: true,
  particleNoise: true,
  showCursor: true,
  showBrushSizeText: true,
  labelStyle: 'code', // 'code' | 'name'
  tempUnit: 'C', // 'C' | 'F' | 'K'
  showHud: true,
  showDebug: false,
  fpsLock: true,

  // Controls
  wheelAction: 'brush', // 'brush' | 'zoom' | 'element'
  smoothStroke: true,
  rightClickMode: 'secondary', // 'secondary' | 'erase' | 'sample'

  // Audio
  soundEnabled: false,
  soundVolume: 0.35,
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

export function resetSettings() {
  const fresh = { ...DEFAULT_SETTINGS };
  saveSettings(fresh);
  return fresh;
}

export function formatTemp(celsius, unit = 'C') {
  if (unit === 'F') {
    return `${Math.round((celsius * 9) / 5 + 32)}°F`;
  }
  if (unit === 'K') {
    return `${Math.round(celsius + 273.15)} K`;
  }
  return `${Math.round(celsius)}°C`;
}
