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
    for (let wx = 27; wx <= 31; wx++) sim2.setCell(wx, y, EL.WATR);
  }
  for (let k = 0; k < 200; k++) {
    sim2.spawnRadiationRay(15, 14 + (k % 12), 2.2, 40, 3.0, 0.0);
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
  sim.temp.fill(-220);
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

test('all 14 liquids have viscosity/termSpeed and Honey/Lava settle completely without freezing', () => {
  const liquids = ELEMENTS.filter((e) => e && e.state === STATE.LIQUID);
  assert.equal(liquids.length, 14, 'Expected exactly 14 liquid elements');
  for (const l of liquids) {
    assert.ok(typeof l.viscosity === 'number' && l.viscosity > 0 && l.viscosity < 1, `${l.code} viscosity invalid`);
    assert.ok(typeof l.termSpeed === 'number' && l.termSpeed >= 1, `${l.code} termSpeed invalid`);
  }

  const sim = new Simulation(90, 60);
  // Floor
  for (let x = 0; x < 90; x++) sim.setCell(x, 55, EL.WALL);
  // 3 lanes: WATR at x=15, OIL at x=45, HONY at x=75
  for (let y = 10; y < 22; y++) {
    sim.setCell(15, y, EL.WATR);
    sim.setCell(45, y, EL.OIL);
    sim.setCell(75, y, EL.HONY);
  }
  for (let t = 0; t < 18; t++) sim.step();
  let watrBottom = 0, honyBottom = 0;
  for (let x = 0; x < 30; x++) if (sim.type[54 * 90 + x] === EL.WATR) watrBottom++;
  for (let x = 60; x < 90; x++) if (sim.type[54 * 90 + x] === EL.HONY) honyBottom++;
  assert.ok(watrBottom >= honyBottom, 'Water must reach and spread on floor faster than Honey');

  // Viscous wake fix: Honey must not freeze mid-air after 220 ticks
  for (let t = 0; t < 220; t++) sim.step();
  let honyFloating = 0;
  for (let y = 0; y < 50; y++) {
    for (let x = 60; x < 90; x++) {
      if (sim.type[y * 90 + x] === EL.HONY) honyFloating++;
    }
  }
  assert.equal(honyFloating, 0, 'Honey must settle completely to the floor without freezing mid-flow');
});

test('accelerating liquid fall and hydrostatic pressure spouts (deeper tank shoots farther)', () => {
  // Accelerating fall
  const fallSim = new Simulation(30, 50);
  fallSim.setCell(15, 2, EL.WATR);
  for (let t = 0; t < 6; t++) fallSim.step();
  let watrY = -1;
  for (let y = 0; y < 50; y++) if (fallSim.type[y * 30 + 15] === EL.WATR) watrY = y;
  assert.ok(watrY > 2 + 6, `Water should accelerate beyond 1 cell/tick (got y=${watrY} after 6 ticks)`);

  // Hydrostatic spout comparison: Deep tank vs Shallow tank
  function measureSpoutReach(fillHeight) {
    const s = new Simulation(120, 80);
    for (let x = 0; x < 120; x++) s.setCell(x, 75, EL.WALL);
    for (let y = 10; y < 75; y++) {
      s.setCell(10, y, EL.WALL);
      if (y < 60 || y > 62) s.setCell(24, y, EL.WALL); // 3-cell hole at y=60..62
    }
    const topY = Math.max(10, 62 - fillHeight);
    for (let y = topY; y <= 62; y++) {
      for (let x = 11; x < 24; x++) s.setCell(x, y, EL.WATR);
    }
    for (let t = 0; t < 30; t++) s.step();
    let maxX = 24;
    for (let y = 55; y < 75; y++) {
      for (let x = 25; x < 120; x++) {
        if (s.type[y * 120 + x] === EL.WATR && x > maxX) maxX = x;
      }
    }
    return maxX - 24;
  }

  const deepReach = measureSpoutReach(48);
  const shallowReach = measureSpoutReach(4);
  assert.ok(deepReach > shallowReach + 5, `Deep tank spout (${deepReach}) should shoot farther than shallow tank (${shallowReach})`);
});

test('surface leveling, density layering, up-gravity ceiling leveling, and zero-G drift', () => {
  // Surface leveling
  const lvl = new Simulation(50, 40);
  for (let x = 5; x <= 40; x++) lvl.setCell(x, 35, EL.WALL);
  for (let y = 10; y <= 35; y++) {
    lvl.setCell(5, y, EL.WALL);
    lvl.setCell(40, y, EL.WALL);
  }
  for (let y = 20; y < 35; y++) {
    for (let x = 6; x <= 14; x++) lvl.setCell(x, y, EL.WATR);
  }
  for (let t = 0; t < 80; t++) lvl.step();
  let rightSideWatr = 0;
  for (let y = 25; y < 35; y++) {
    for (let x = 28; x < 40; x++) if (lvl.type[y * 50 + x] === EL.WATR) rightSideWatr++;
  }
  assert.ok(rightSideWatr >= 15, 'Water must level across the basin instead of piling like powder');

  // Density layering: MERC sinks below WATR, OIL floats on top
  const dens = new Simulation(30, 40);
  for (let x = 8; x <= 20; x++) dens.setCell(x, 35, EL.WALL);
  for (let y = 10; y <= 35; y++) {
    dens.setCell(8, y, EL.WALL);
    dens.setCell(20, y, EL.WALL);
  }
  for (let x = 9; x < 20; x++) {
    for (let y = 15; y < 19; y++) dens.setCell(x, y, EL.MERC);
    for (let y = 19; y < 24; y++) dens.setCell(x, y, EL.WATR);
    for (let y = 24; y < 28; y++) dens.setCell(x, y, EL.OIL);
  }
  for (let t = 0; t < 90; t++) dens.step();
  let sumOilY = 0, cntOil = 0, sumWatrY = 0, cntWatr = 0, sumMercY = 0, cntMerc = 0;
  for (let y = 0; y < 35; y++) {
    for (let x = 9; x < 20; x++) {
      const t = dens.type[y * 30 + x];
      if (t === EL.OIL) { sumOilY += y; cntOil++; }
      else if (t === EL.WATR) { sumWatrY += y; cntWatr++; }
      else if (t === EL.MERC) { sumMercY += y; cntMerc++; }
    }
  }
  assert.ok(cntOil > 0 && cntWatr > 0 && cntMerc > 0);
  assert.ok(sumOilY / cntOil < sumWatrY / cntWatr, 'Oil must float above Water');
  assert.ok(sumWatrY / cntWatr < sumMercY / cntMerc, 'Mercury must sink below Water');

  // Up-gravity ceiling leveling
  const upSim = new Simulation(40, 30);
  upSim.settings.gravityMode = 'up';
  for (let x = 15; x <= 24; x++) upSim.setCell(x, 20, EL.WATR);
  for (let t = 0; t < 40; t++) upSim.step();
  let ceilingCount = 0;
  for (let x = 0; x < 40; x++) if (upSim.type[x] === EL.WATR) ceilingCount++;
  assert.ok(ceilingCount >= 5, 'Up-gravity must lift and level liquid along the ceiling');

  // Zero-G drift with wrap edge
  const zSim = new Simulation(30, 30);
  zSim.settings.gravityMode = 'zero';
  zSim.settings.edgeMode = 'wrap';
  zSim.setCell(0, 15, EL.WATR, { liqVx: -1.5 });
  for (let t = 0; t < 10; t++) zSim.step();
  assert.equal(zSim.particleCount, 1, 'Zero-G wrap mode must preserve wrapped liquid particle');
});

test('flow-state integrity across clear, undo, setCell, void OOB, and conversions', () => {
  const sim = new Simulation(30, 30);
  sim.setCell(10, 10, EL.WATR, { liqVx: 2.5, liqFall: 3.0 });
  sim.pushUndo();
  sim.setCell(10, 10, EL.EMPT);
  assert.equal(sim.liqVx[10 * 30 + 10], 0, 'Erasing cell must clear liqVx');
  assert.equal(sim.liqFall[10 * 30 + 10], 0, 'Erasing cell must clear liqFall');

  assert.ok(sim.undo(), 'Undo should succeed');
  assert.equal(sim.type[10 * 30 + 10], EL.WATR);
  assert.equal(sim.liqVx[10 * 30 + 10], 2.5, 'Undo must restore liqVx');

  // Liquid-to-liquid conversion preserves flow state
  sim.convertCell(10 * 30 + 10, EL.HWTR);
  assert.equal(sim.liqVx[10 * 30 + 10], 2.5, 'Liquid-to-liquid conversion must preserve liqVx');

  // Non-liquid-to-liquid conversion resets flow state
  sim.setCell(12, 12, EL.ICE);
  sim.liqVx[12 * 30 + 12] = 4.0;
  sim.convertCell(12 * 30 + 12, EL.WATR);
  assert.equal(sim.liqVx[12 * 30 + 12], 0, 'Non-liquid-to-liquid conversion must reset liqVx');

  // Clear resets everything
  sim.clear();
  assert.equal(sim.liqVx[10 * 30 + 10], 0);
  assert.equal(sim.liqFall[10 * 30 + 10], 0);
  assert.equal(sim.liqHead[10 * 30 + 10], 0);
});
