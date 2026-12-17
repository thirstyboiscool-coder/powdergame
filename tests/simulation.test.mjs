import test from 'node:test';
import assert from 'node:assert/strict';
import { EL } from '../src/elements.js';
import { PRESETS } from '../src/presets.js';
import { Simulation } from '../src/simulation.js';
import { floodFill } from '../src/tools.js';

test('gravity moves sand down and respects inverted gravity', () => {
  const sim = new Simulation(40, 40);
  sim.setCell(20, 10, EL.SAND);
  for (let i = 0; i < 8; i++) sim.step();

  let foundY = -1;
  for (let y = 0; y < 40; y++) {
    if (sim.type[sim.idx(20, y)] === EL.SAND) foundY = y;
  }
  assert.ok(foundY > 15, `Sand should fall downward, found at y=${foundY}`);

  sim.settings.gravityMode = 'up';
  for (let i = 0; i < 20; i++) sim.step();
  let upY = -1;
  for (let y = 0; y < 40; y++) {
    if (sim.type[sim.idx(20, y)] === EL.SAND) upY = y;
  }
  assert.ok(upY < foundY, `Sand should rise when gravityMode is up (${upY} < ${foundY})`);
});

test('density layering: sand sinks in water and oil floats on water', () => {
  const sim = new Simulation(30, 30);
  // Build small glass tank
  for (let x = 8; x <= 20; x++) sim.setCell(x, 26, EL.WALL);
  for (let y = 10; y <= 26; y++) {
    sim.setCell(8, y, EL.WALL);
    sim.setCell(20, y, EL.WALL);
  }
  // Fill water at bottom, oil below water, sand on top
  for (let x = 10; x <= 18; x++) {
    sim.setCell(x, 24, EL.OIL);
    sim.setCell(x, 20, EL.WATR);
  }
  sim.setCell(14, 14, EL.SAND);

  for (let i = 0; i < 60; i++) sim.step();

  let sandY = -1;
  let maxOilY = -1;
  let minWaterY = 99;
  for (let y = 10; y <= 25; y++) {
    for (let x = 9; x <= 19; x++) {
      const t = sim.type[sim.idx(x, y)];
      if (t === EL.SAND) sandY = Math.max(sandY, y);
      if (t === EL.OIL) maxOilY = Math.max(maxOilY, y);
      if (t === EL.WATR) minWaterY = Math.min(minWaterY, y);
    }
  }
  assert.equal(sandY, 25, 'Sand should sink to bottom of tank');
  assert.ok(maxOilY <= minWaterY + 1, `Oil should float above water (oilY=${maxOilY}, waterY=${minWaterY})`);
});

test('thermodynamics: water freezes below 0C and boils above 100C', () => {
  const sim = new Simulation(20, 20);
  sim.setCell(10, 10, EL.WATR, { temp: -20 });
  sim.step();
  assert.equal(sim.type[sim.idx(10, 10)], EL.ICE);

  sim.setCell(12, 10, EL.WATR, { temp: 140 });
  sim.step();
  assert.equal(sim.type[sim.idx(12, 10)], EL.STEA);
});

test('lava + water produces stone and steam', () => {
  const sim = new Simulation(20, 20);
  sim.setCell(10, 15, EL.WALL);
  sim.setCell(10, 14, EL.LAVA);
  sim.setCell(10, 13, EL.WATR);
  sim.step();

  let hasStone = false;
  let hasSteam = false;
  for (let i = 0; i < sim.size; i++) {
    if (sim.type[i] === EL.STNE) hasStone = true;
    if (sim.type[i] === EL.STEA) hasSteam = true;
  }
  assert.ok(hasStone && hasSteam, 'Lava + Water should form Stone and Steam');
});

test('acid dissolves iron but not glass', () => {
  const sim = new Simulation(20, 20);
  // Tall glass cup holding Iron with Acid poured on top
  for (let y = 11; y <= 15; y++) {
    sim.setCell(9, y, EL.GLAS);
    sim.setCell(11, y, EL.GLAS);
  }
  sim.setCell(10, 15, EL.GLAS);
  sim.setCell(10, 14, EL.IRON);
  sim.setCell(10, 13, EL.ACID);
  sim.setCell(10, 12, EL.ACID);

  for (let i = 0; i < 60; i++) sim.step();
  assert.equal(sim.type[sim.idx(10, 15)], EL.GLAS, 'Glass must resist Acid');
  assert.notEqual(sim.type[sim.idx(10, 14)], EL.IRON, 'Iron should be dissolved by Acid');
});

test('electricity propagates from Battery through Wire and Instant Wire', () => {
  const sim = new Simulation(30, 20);
  sim.setCell(5, 10, EL.BTRY);
  for (let x = 6; x <= 14; x++) sim.setCell(x, 10, EL.WIRE);
  for (let x = 15; x <= 20; x++) sim.setCell(x, 10, EL.INST);
  sim.setCell(21, 10, EL.WIRE);

  let sparkedEnd = false;
  for (let t = 0; t < 40; t++) {
    sim.step();
    if (sim.type[sim.idx(21, 10)] === EL.SPRK) {
      sparkedEnd = true;
      break;
    }
  }
  assert.ok(sparkedEnd, 'Spark should travel from Battery across Wire and Instant Wire to endpoint');
});

test('PSCN turns SWCH ON and diode blocks reverse spark from NSCN to PSCN', () => {
  const sim = new Simulation(20, 20);
  sim.setCell(5, 10, EL.PSCN);
  sim.setCell(6, 10, EL.SWCH);
  sim.setCell(5, 10, EL.SPRK); // Spark PSCN
  sim.step();
  assert.ok(sim.life[sim.idx(6, 10)] >= 10, 'PSCN spark should turn Switch ON');

  // Reverse diode test: NSCN sparking should not spark adjacent PSCN
  const sim2 = new Simulation(20, 20);
  sim2.setCell(5, 10, EL.PSCN);
  sim2.setCell(6, 10, EL.NSCN);
  sim2.setCell(6, 10, EL.SPRK);
  sim2.step();
  assert.equal(sim2.type[sim2.idx(5, 10)], EL.PSCN, 'NSCN must not conduct reverse spark to PSCN');
});

test('cloner memorizes touching sand and spawns copies', () => {
  const sim = new Simulation(20, 20);
  sim.setCell(10, 8, EL.CLNE);
  sim.setCell(10, 7, EL.SAND);
  for (let i = 0; i < 30; i++) sim.step();
  assert.equal(sim.ctype[sim.idx(10, 8)], EL.SAND);
  assert.ok(sim.particleCount > 2, 'Cloner should emit cloned particles');
});

test('pressure shockwave shatters breakable glass', () => {
  const sim = new Simulation(40, 40);
  for (let y = 16; y <= 24; y++) sim.setCell(24, y, EL.BGLA);
  sim.explode(16, 20, 6, 2.0, 1200, 0.4);
  for (let i = 0; i < 6; i++) sim.step();

  let remainingBGLA = 0;
  for (let y = 16; y <= 24; y++) {
    if (sim.type[sim.idx(24, y)] === EL.BGLA) remainingBGLA++;
  }
  assert.ok(remainingBGLA < 9, 'Explosion pressure should shatter Breakable Glass');
});

test('undo / redo, export / import, flood fill, and all presets run cleanly', () => {
  const sim = new Simulation(160, 100);
  sim.pushUndo();
  const filled = floodFill(sim, 10, 10, EL.SAND);
  assert.ok(filled > 0);
  assert.ok(sim.undo());
  assert.equal(sim.particleCount, 0);
  assert.ok(sim.redo());
  assert.ok(sim.particleCount > 0);

  const exported = sim.exportRegion();
  const sim2 = new Simulation(160, 100);
  assert.ok(sim2.importRegion(exported, 0, 0, { clear: true }));
  sim2.recountParticles();
  assert.equal(sim2.particleCount, sim.particleCount);

  for (const preset of PRESETS) {
    const psim = new Simulation(320, 200);
    preset.build(psim);
    psim.step();
    psim.step();
  }
});
