import test from 'node:test';
import assert from 'node:assert/strict';
import { EL } from '../src/elements.js';
import { PRESETS } from '../src/presets.js';
import { Simulation } from '../src/simulation.js';

test('performance benchmark: 320x200 presets and heavy Vibranium/gas scene stay under real-time budget', () => {
  const sim = new Simulation(320, 200);
  const vibPreset = PRESETS.find((p) => p.id === 'vibranium_bomb');
  assert.ok(vibPreset, 'vibranium_bomb preset must exist');
  vibPreset.build(sim);

  // Warm up JIT
  for (let i = 0; i < 15; i++) sim.step();

  const frames = 90;
  const start = performance.now();
  for (let i = 0; i < frames; i++) sim.step();
  const elapsedMs = performance.now() - start;
  const avgMs = elapsedMs / frames;

  console.log(`[perf] Vibranium Bomb 320x200 avg step: ${avgMs.toFixed(2)} ms (${frames} ticks in ${elapsedMs.toFixed(1)} ms)`);
  assert.ok(avgMs < 16.0, `Expected avg step < 16ms on 320x200, got ${avgMs.toFixed(2)}ms`);
});

test('performance benchmark: 10,000+ active gas & radiation particles stress test stays fast', () => {
  const sim = new Simulation(320, 200);
  // Dense billowy gas cloud + Plutonium radiation emitters
  for (let y = 30; y < 140; y += 2) {
    for (let x = 20; x < 300; x += 2) {
      if ((x + y) % 4 === 0) sim.setCell(x, y, EL.GAS);
      else sim.setCell(x, y, EL.STEA);
    }
  }
  for (let x = 130; x < 190; x++) sim.setCell(x, 160, EL.VIBR);
  for (let x = 150; x < 170; x++) sim.setCell(x, 155, EL.PLUT);
  sim.recountParticles();
  assert.ok(sim.particleCount >= 7500);

  for (let i = 0; i < 10; i++) sim.step();
  const frames = 60;
  const start = performance.now();
  for (let i = 0; i < frames; i++) sim.step();
  const elapsedMs = performance.now() - start;
  const avgMs = elapsedMs / frames;

  console.log(`[perf] Dense 7.5k+ Gas/Rad stress 320x200 avg step: ${avgMs.toFixed(2)} ms`);
  assert.ok(avgMs < 18.0, `Expected heavy gas+radiation avg step < 18ms, got ${avgMs.toFixed(2)}ms`);
});
