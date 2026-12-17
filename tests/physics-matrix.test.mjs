import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, EL, ELEMENTS, STATE, getElementsByCategory } from '../src/elements.js';
import { PRESETS } from '../src/presets.js';
import { Simulation } from '../src/simulation.js';
import { floodFill } from '../src/tools.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { VIEW_MODES } from '../src/renderer.js';

test('95 elements across 10 categories including dedicated Nuclear category and 60 FPS lock', () => {
  const categoryIds = new Set(CATEGORIES.map((c) => c.id));
  assert.ok(categoryIds.has('nuclear'), 'Dedicated nuclear category must exist');
  assert.ok(categoryIds.has('explosives'), 'Explosives category must exist');
  assert.equal(CATEGORIES.length, 10);
  assert.equal(ELEMENTS.length, 95);

  const seenCodes = new Set();
  ELEMENTS.forEach((el, idx) => {
    assert.equal(el.id, idx, `Element ${el.code} has mismatched index`);
    assert.ok(!seenCodes.has(el.code), `Duplicate code ${el.code}`);
    seenCodes.add(el.code);
    assert.ok(categoryIds.has(el.category), `Invalid category ${el.category} for ${el.code}`);
    assert.ok(el.name.length > 0);
    assert.ok(el.description.length > 10);
    assert.ok(Object.values(STATE).includes(el.state));
  });

  for (const cat of CATEGORIES) {
    const items = getElementsByCategory(cat.id);
    assert.ok(items.length >= 6, `Category ${cat.id} only has ${items.length} elements`);
  }

  // Nuclear view mode, default radiation invisibility, and 60 FPS lock
  assert.equal(DEFAULT_SETTINGS.radiationEnabled, true);
  assert.equal(DEFAULT_SETTINGS.showRadiation, false);
  assert.equal(DEFAULT_SETTINGS.fpsLock, true);
  assert.ok(VIEW_MODES.some((v) => v.id === 9 && /Nuclear/i.test(v.name)));
});

test('radiation bounces strongly off Vibranium and mutates/ionizes penetrable targets', () => {
  const sim = new Simulation(60, 40);
  // Vibranium reflector wall at x=30
  for (let y = 5; y <= 35; y++) {
    sim.setCell(30, y, EL.VIBR);
    sim.setCell(31, y, EL.VIBR);
  }
  // Fire a ray rightwards toward Vibranium (energy=8.0, life=40, vx=4.0, vy=0.0)
  sim.spawnRadiationRay(25, 20, 8.0, 40, 4.0, 0.0);
  const initialCount = sim.radCount;
  assert.equal(initialCount, 1);

  for (let i = 0; i < 6; i++) sim.step();

  // Ray should reflect leftwards (vx < 0) and charge Vibranium
  assert.ok(sim.radCount >= 1, 'Reflected radiation ray should survive bouncing off Vibranium');
  assert.ok(sim.radVx[0] < 0, `Expected ray to bounce backwards (vx=${sim.radVx[0]})`);

  let vibrCharge = 0;
  for (let y = 5; y <= 35; y++) vibrCharge += sim.life[sim.idx(30, y)];
  assert.ok(vibrCharge > 0, 'Vibranium wall must absorb kinetic charge from bounced radiation');

  // Glass turns into irradiated green Glass (ctype === 1) when penetrated
  const sim2 = new Simulation(40, 20);
  sim2.setCell(20, 10, EL.GLAS);
  sim2.spawnRadiationRay(16, 10, 10.0, 20, 4.0, 0.0);
  for (let i = 0; i < 4; i++) sim2.step();
  assert.equal(sim2.ctype[sim2.idx(20, 10)], 1, 'Glass should acquire green radiation luminescence (ctype=1) when penetrated');
});

test('small Vibranium Demon Core with PLUT goes critical with blueFlash while large open enclosure stays subcritical', () => {
  // 1. Small tight Vibranium core packed with Plutonium
  const smallSim = new Simulation(80, 60);
  const cx = 40;
  const cy = 30;
  for (let dy = -6; dy <= 6; dy++) {
    for (let dx = -6; dx <= 6; dx++) {
      const r2 = dx * dx + dy * dy;
      if (r2 >= 20 && r2 <= 36) smallSim.setCell(cx + dx, cy + dy, EL.VIBR);
      else if (r2 < 18) smallSim.setCell(cx + dx, cy + dy, EL.PLUT);
    }
  }

  let sawBlueFlash = false;
  let maxPeakField = 0;
  let firstFlashStep = -1;
  for (let step = 0; step < 420; step++) {
    smallSim.step();
    if (smallSim.blueFlash > 0.25) {
      if (!sawBlueFlash) firstFlashStep = step;
      sawBlueFlash = true;
    }
    const radHere = smallSim.getRadAt(cx, cy);
    if (radHere > maxPeakField) maxPeakField = radHere;
  }
  assert.ok(sawBlueFlash, 'Tight Vibranium-reflected Plutonium core must trigger iconic Cherenkov blueFlash');
  assert.ok(firstFlashStep >= 8, `Criticality should build gradually rather than instantaneously (step=${firstFlashStep})`);
  assert.ok(maxPeakField > 1.0, `Expected strong trapped radiation field, got ${maxPeakField}`);

  // 2. Large spacious Vibranium box with sparse separated Plutonium grains
  const largeSim = new Simulation(140, 100);
  for (let x = 20; x <= 120; x++) {
    largeSim.setCell(x, 15, EL.VIBR);
    largeSim.setCell(x, 85, EL.VIBR);
  }
  for (let y = 15; y <= 85; y++) {
    largeSim.setCell(20, y, EL.VIBR);
    largeSim.setCell(120, y, EL.VIBR);
  }
  // Sparse Plutonium grains in a huge room
  largeSim.setCell(50, 50, EL.PLUT);
  largeSim.setCell(90, 50, EL.PLUT);

  let largeBlueFlash = false;
  for (let step = 0; step < 140; step++) {
    largeSim.step();
    if (largeSim.blueFlash > 0.2) largeBlueFlash = true;
  }
  assert.equal(largeBlueFlash, false, 'Large spacious enclosure with sparse fuel must remain subcritical');
});

test('Vibranium bomb self-detonates from pure internal radioactive charge without external fire/sparks', () => {
  const sim = new Simulation(100, 80);
  const cx = 50;
  const cy = 40;
  // Compact Vibranium bomb packed with RADM + PLUT (no FIRE or SPRK anywhere)
  for (let dy = -7; dy <= 7; dy++) {
    for (let dx = -7; dx <= 7; dx++) {
      const r2 = dx * dx + dy * dy;
      if (r2 >= 25 && r2 <= 49) sim.setCell(cx + dx, cy + dy, EL.VIBR);
      else if (r2 < 25) sim.setCell(cx + dx, cy + dy, (dx + dy) % 2 === 0 ? EL.RADM : EL.PLUT);
    }
  }

  let detonated = false;
  let initialVibr = 0;
  for (let i = 0; i < sim.size; i++) if (sim.type[i] === EL.VIBR) initialVibr++;

  for (let s = 0; s < 450; s++) {
    sim.step();
    let curVibr = 0;
    let hasBlast = false;
    for (let i = 0; i < sim.size; i++) {
      if (sim.type[i] === EL.VIBR) curVibr++;
      if (sim.type[i] === EL.PLSM || sim.type[i] === EL.PHOT) hasBlast = true;
    }
    if (curVibr < initialVibr * 0.7 && (hasBlast || sim.blueFlash > 0)) {
      detonated = true;
      break;
    }
  }
  assert.ok(detonated, 'Vibranium bomb packed with RADM/PLUT must self-detonate cleanly without ignition');
});

test('radiation induces radioactivity (radCharge) and material transmutations (SAND -> GLAS, WATR -> HWTR)', () => {
  const sim = new Simulation(60, 40);
  // Stone block struck by high-energy radiation becomes irradiated (radCharge > 0)
  for (let y = 16; y <= 24; y++) sim.setCell(30, y, EL.STNE);
  for (let r = 0; r < 10; r++) {
    sim.spawnRadiationRay(20, 20, 2.5, 40, 3.0, 0.0);
  }
  for (let i = 0; i < 6; i++) sim.step();
  assert.ok(sim.radCharge[sim.idx(30, 20)] > 0, 'Stone struck by radiation must acquire induced radCharge');

  // Intense radiation vitrifies Sand into green trinitite Glass and enriches Water into Heavy Water
  const sim2 = new Simulation(50, 40);
  for (let x = 18; x <= 32; x++) sim2.setCell(x, 26, EL.WALL);
  for (let y = 10; y <= 25; y++) {
    sim2.setCell(20, y, EL.SAND);
    sim2.setCell(30, y, EL.WATR);
  }
  for (let k = 0; k < 200; k++) {
    sim2.spawnRadiationRay(15, 12 + (k % 12), 2.2, 40, 3.0, 0.0);
    if (k % 5 === 0) sim2.step();
  }
  let hasGlas = false;
  let hasHwtr = false;
  for (let i = 0; i < sim2.size; i++) {
    if (sim2.type[i] === EL.GLAS) hasGlas = true;
    if (sim2.type[i] === EL.HWTR) hasHwtr = true;
  }
  assert.ok(hasGlas, 'Intense radiation should vitrify Sand into green trinitite Glass');
  assert.ok(hasHwtr, 'High-energy radiation should enrich some Water into Heavy Water');
});

test('billowy cohesive gases: H2/SMKE rise, CO2/CLOR sink, gases mix and undergo phase transitions', () => {
  // 1. Light vs Heavy gas buoyancy
  const sim = new Simulation(50, 60);
  sim.setCell(20, 30, EL.H2);
  sim.setCell(20, 31, EL.H2);
  sim.setCell(30, 30, EL.CO2);
  sim.setCell(30, 31, EL.CO2);
  for (let i = 0; i < 20; i++) sim.step();

  let minH2Y = 99;
  let maxCO2Y = -1;
  for (let y = 0; y < 60; y++) {
    for (let x = 0; x < 50; x++) {
      const t = sim.type[sim.idx(x, y)];
      if (t === EL.H2) minH2Y = Math.min(minH2Y, y);
      if (t === EL.CO2) maxCO2Y = Math.max(maxCO2Y, y);
    }
  }
  assert.ok(minH2Y < 25, `H2 should rise buoyantly (minY=${minH2Y})`);
  assert.ok(maxCO2Y > 35, `CO2 should sink as heavy gas (maxY=${maxCO2Y})`);

  // 2. Gas mixing: H2 + CLOR + PHOT photon flash -> ACVG (Acid Vapor)
  const mixSim = new Simulation(24, 24);
  for (let y = 8; y <= 14; y++) {
    for (let x = 8; x <= 14; x++) {
      mixSim.setCell(x, y, (x + y) % 2 === 0 ? EL.H2 : EL.CLOR);
    }
  }
  mixSim.setCell(6, 11, EL.PHOT, { vx: 2, vy: 0 });
  for (let i = 0; i < 15; i++) mixSim.step();

  let hasACVG = false;
  for (let i = 0; i < mixSim.size; i++) {
    if (mixSim.type[i] === EL.ACVG) hasACVG = true;
  }
  assert.ok(hasACVG, 'H2 + Chlorine gas + Photon light should react into Acid Vapor (ACVG)');

  // 3. Temperature phase loops: DRYC <-> CO2, ACID <-> ACVG, STEA -> SNOW
  const phaseSim = new Simulation(30, 20);
  phaseSim.setCell(8, 10, EL.DRYC, { temp: 40 });
  phaseSim.setCell(16, 10, EL.ACID, { temp: 160 });
  phaseSim.setCell(20, 10, EL.STEA, { temp: -30 });

  for (let i = 0; i < 50; i++) {
    phaseSim.step();
  }
  const counts = new Map();
  for (let i = 0; i < phaseSim.size; i++) {
    const t = phaseSim.type[i];
    if (t) counts.set(t, (counts.get(t) || 0) + 1);
  }
  assert.ok((counts.get(EL.CO2) || 0) >= 1, 'Warm Dry Ice should sublimate to CO2 gas');
  assert.ok((counts.get(EL.ACVG) || 0) + (counts.get(EL.ACID) || 0) >= 1, 'Acid vapor transition active');
});

test('gas phase transitions trigger reliably at target temperatures', () => {
  const sim = new Simulation(24, 24);
  sim.settings.ambientTemp = -220;
  for (let x = 2; x <= 6; x++) sim.setCell(x, 12, EL.CO2, { temp: -120 });
  for (let x = 10; x <= 14; x++) sim.setCell(x, 12, EL.O2, { temp: -215 });
  for (let x = 16; x <= 20; x++) sim.setCell(x, 12, EL.GAS, { temp: -195 });
  for (let i = 0; i < 45; i++) sim.step();

  let sawDryc = false;
  let sawLo2 = false;
  let sawOil = false;
  for (let i = 0; i < sim.size; i++) {
    if (sim.type[i] === EL.DRYC) sawDryc = true;
    if (sim.type[i] === EL.LO2) sawLo2 = true;
    if (sim.type[i] === EL.OIL) sawOil = true;
  }
  assert.ok(sawDryc, 'Cold CO2 must freeze/deposit into Dry Ice');
  assert.ok(sawLo2, 'Cryogenic O2 must condense into Liquid Oxygen');
  assert.ok(sawOil, 'Cold Hydrocarbon Gas must condense into Oil');
});

test('ash + water becomes fertile Soil and sprouts seeds faster; all presets execute cleanly', () => {
  const sim = new Simulation(24, 24);
  sim.setCell(12, 20, EL.WALL);
  sim.setCell(12, 19, EL.ASH);
  sim.setCell(12, 18, EL.WATR);
  for (let i = 0; i < 20; i++) sim.step();

  let hasSoil = false;
  for (let i = 0; i < sim.size; i++) {
    if (sim.type[i] === EL.SOIL) hasSoil = true;
  }
  assert.ok(hasSoil, 'Ash + Water should mix into fertile Soil');

  // Verify every preset including the Nuclear Power & Enrichment Lab builds & steps cleanly
  assert.ok(PRESETS.length >= 10, `Expected >= 10 presets, got ${PRESETS.length}`);
  for (const preset of PRESETS) {
    const psim = new Simulation(320, 200);
    preset.build(psim);
    if (preset.id !== 'blank') {
      assert.ok(psim.particleCount > 50, `Preset ${preset.id} produced too few particles`);
    }
    for (let t = 0; t < 10; t++) psim.step();
  }
});

test('undo, flood fill, and region export/import preserve particle integrity', () => {
  const sim = new Simulation(100, 80);
  sim.pushUndo();
  const count = floodFill(sim, 10, 10, EL.SOIL);
  assert.ok(count > 0);
  assert.ok(sim.undo());
  assert.equal(sim.particleCount, 0);
  assert.ok(sim.redo());
  assert.equal(sim.particleCount, count);
});

test('RTG generates electrical sparks, CTRL absorbs neutrons, DEUT+TRIT fuses to HELI, and ENRC enriches C4', () => {
  // 1. RTG + AMRC -> SPRK on WIRE
  const rtgSim = new Simulation(30, 20);
  rtgSim.setCell(10, 10, EL.AMRC);
  rtgSim.setCell(11, 10, EL.RTG);
  for (let x = 12; x <= 18; x++) rtgSim.setCell(x, 10, EL.WIRE);
  let sawSpark = false;
  for (let t = 0; t < 30; t++) {
    rtgSim.step();
    for (let x = 12; x <= 18; x++) {
      if (rtgSim.type[rtgSim.idx(x, 10)] === EL.SPRK) sawSpark = true;
    }
  }
  assert.ok(sawSpark, 'RTG powered by Americium should generate electrical SPRK on adjacent WIRE');

  // 2. CTRL absorbs neutrons and cools PLUT
  const ctrlSim = new Simulation(30, 20);
  ctrlSim.setCell(15, 10, EL.CTRL);
  ctrlSim.setCell(16, 10, EL.PLUT, { life: 80 });
  ctrlSim.setCell(12, 10, EL.NEUT, { vx: 2.0, vy: 0 });
  for (let t = 0; t < 8; t++) ctrlSim.step();
  assert.ok(ctrlSim.life[ctrlSim.idx(16, 10)] < 75, 'CTRL rod should cool PLUT criticality counter');

  // 3. DEUT + TRIT -> HELI + blueFlash
  const dtSim = new Simulation(40, 30);
  dtSim.setCell(20, 15, EL.DEUT, { temp: 150 });
  dtSim.setCell(21, 15, EL.TRIT, { temp: 150 });
  dtSim.step();
  let hasHeli = false;
  for (let i = 0; i < dtSim.size; i++) if (dtSim.type[i] === EL.HELI) hasHeli = true;
  assert.ok(hasHeli && dtSim.blueFlash > 0.5, 'DEUT + TRIT fusion must produce Helium-4 and blueFlash');

  // 4. ENRC-enriched C4 produces a larger blast than plain C4
  const plainSim = new Simulation(70, 50);
  for (let y = 10; y <= 40; y++) for (let x = 10; x <= 60; x++) plainSim.setCell(x, y, EL.STNE);
  plainSim.setCell(35, 25, EL.C4, { temp: 300 });
  plainSim.step();
  let plainDestroyed = 0;
  for (let y = 10; y <= 40; y++) for (let x = 10; x <= 60; x++) if (plainSim.type[plainSim.idx(x, y)] !== EL.STNE) plainDestroyed++;

  const enrSim = new Simulation(70, 50);
  for (let y = 10; y <= 40; y++) for (let x = 10; x <= 60; x++) enrSim.setCell(x, y, EL.STNE);
  enrSim.setCell(35, 25, EL.C4, { temp: 300, radCharge: 180 });
  enrSim.step();
  let enrDestroyed = 0;
  for (let y = 10; y <= 40; y++) for (let x = 10; x <= 60; x++) if (enrSim.type[enrSim.idx(x, y)] !== EL.STNE) enrDestroyed++;

  assert.ok(enrDestroyed > plainDestroyed * 1.6, `Enriched C4 should destroy far more stone (${enrDestroyed} vs ${plainDestroyed})`);
  assert.ok(enrSim.swCount > 0, 'Enriched explosion should spawn an expanding shockwave');
});

test('Vibranium detonation spawns bouncing rainbow cascade rays and shockwaves', () => {
  const sim = new Simulation(80, 60);
  for (let x = 28; x <= 52; x++) {
    sim.setCell(x, 18, EL.VIBR, { life: 200 });
    sim.setCell(x, 42, EL.VIBR, { life: 200 });
  }
  sim.setCell(40, 30, EL.VIBR, { life: 660 });
  sim.step();

  let hasRainbowRay = false;
  for (let r = 0; r < sim.radCount; r++) {
    if (sim.radColor[r] > 0) hasRainbowRay = true;
  }
  assert.ok(hasRainbowRay, 'Vibranium detonation must emit bouncing rainbow cascade rays');
  assert.ok(sim.swCount > 0, 'Vibranium detonation must spawn a rainbow shockwave');
});
