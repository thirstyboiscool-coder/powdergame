import { EL, ELEMENTS, STATE } from './elements.js?v=5.8';

export const BRUSH_SHAPES = ['circle', 'square', 'diamond', 'spray'];

export function paintBrush(sim, cx, cy, radius, shape, elemId, prevX = cx, prevY = cy) {
  const el = ELEMENTS[elemId];
  if (!el) return;

  // Handle Force / Brush Tools
  if (el.state === STATE.TOOL) {
    applyForceTool(sim, cx, cy, radius, elemId, prevX, prevY);
    return;
  }

  const r = Math.max(0, Math.round(radius));
  for (let dy = -r; dy <= r; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= sim.height) continue;
    for (let dx = -r; dx <= r; dx++) {
      let x = cx + dx;
      if (sim.settings.edgeMode === 'wrap') x = sim.wrapX(x);
      if (x < 0 || x >= sim.width) continue;

      if (shape === 'circle' && dx * dx + dy * dy > r * r + 0.5) continue;
      if (shape === 'diamond' && Math.abs(dx) + Math.abs(dy) > r) continue;
      if (shape === 'spray') {
        if (dx * dx + dy * dy > r * r + 0.5) continue;
        if (Math.random() > 0.24) continue;
      }

      // When painting powders/gases/liquids, avoid overwriting existing solid walls unless using Eraser
      if (elemId !== EL.EMPT) {
        const existing = sim.type[y * sim.width + x];
        if (existing !== EL.EMPT && el.state !== STATE.SOLID && ELEMENTS[existing].state === STATE.SOLID && elemId !== EL.SPRK) {
          continue;
        }
      }
      sim.setCell(x, y, elemId);
    }
  }
}

function applyForceTool(sim, cx, cy, radius, elemId, prevX, prevY) {
  const r = Math.max(2, Math.round(radius));
  const strokeDx = cx - prevX;
  const strokeDy = cy - prevY;

  if (elemId === EL.WIND) {
    const fx = Math.max(-12, Math.min(12, strokeDx * 1.6));
    const fy = Math.max(-12, Math.min(12, strokeDy * 1.6));
    sim.addAirForce(cx, cy, fx, fy, 1.2, Math.max(1, Math.ceil(r / 3)));
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= sim.height) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const x = sim.resolveX(cx + dx);
        if (!sim.inBounds(x, y)) continue;
        const i = y * sim.width + x;
        const t = sim.type[i];
        if (t !== EL.EMPT && ELEMENTS[t].state !== STATE.SOLID) {
          sim.vx[i] += fx * 0.35 + (Math.random() - 0.5) * 0.4;
          sim.vy[i] += fy * 0.35 + (Math.random() - 0.5) * 0.4;
        }
      }
    }
    return;
  }

  if (elemId === EL.VACM) {
    sim.addAirForce(cx, cy, 0, 0, -5.5, Math.max(2, Math.ceil(r / 2)));
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= sim.height) continue;
      for (let dx = -r; dx <= r; dx++) {
        const d = Math.hypot(dx, dy);
        if (d > r || d < 0.5) continue;
        const x = sim.resolveX(cx + dx);
        if (!sim.inBounds(x, y)) continue;
        const i = y * sim.width + x;
        const t = sim.type[i];
        if (t !== EL.EMPT && ELEMENTS[t].state !== STATE.SOLID) {
          sim.vx[i] -= (dx / d) * 1.4;
          sim.vy[i] -= (dy / d) * 1.4;
        }
      }
    }
    return;
  }

  for (let dy = -r; dy <= r; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= sim.height) continue;
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const x = sim.resolveX(cx + dx);
      if (!sim.inBounds(x, y)) continue;
      const i = y * sim.width + x;

      if (elemId === EL.HBRS) {
        sim.temp[i] = Math.min(8000, sim.temp[i] + 120);
      } else if (elemId === EL.CBRS) {
        sim.temp[i] = Math.max(-250, sim.temp[i] - 120);
      } else if (elemId === EL.MIX) {
        const t = sim.type[i];
        if (t !== EL.EMPT && ELEMENTS[t].state !== STATE.SOLID && Math.random() < 0.45) {
          const sx = sim.resolveX(x + (((Math.random() * 5) | 0) - 2));
          const sy = y + (((Math.random() * 5) | 0) - 2);
          if (sim.inBounds(sx, sy)) {
            const si = sy * sim.width + sx;
            const st = sim.type[si];
            if (st === EL.EMPT || ELEMENTS[st].state !== STATE.SOLID) {
              sim.swapCells(i, si);
            }
          }
        }
      }
    }
  }
}

export function drawLineStroke(sim, x0, y0, x1, y1, radius, shape, elemId) {
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const steps = Math.max(1, Math.max(dx, dy));
  let prevX = x0;
  let prevY = y0;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const x = Math.round(x0 + (x1 - x0) * t);
    const y = Math.round(y0 + (y1 - y0) * t);
    paintBrush(sim, x, y, radius, shape, elemId, prevX, prevY);
    prevX = x;
    prevY = y;
  }
}

export function drawFilledRect(sim, x0, y0, x1, y1, elemId) {
  const minX = Math.max(0, Math.min(x0, x1));
  const maxX = Math.min(sim.width - 1, Math.max(x0, x1));
  const minY = Math.max(0, Math.min(y0, y1));
  const maxY = Math.min(sim.height - 1, Math.max(y0, y1));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      sim.setCell(x, y, elemId);
    }
  }
}

export function floodFill(sim, startX, startY, elemId) {
  if (!sim.inBounds(startX, startY)) return 0;
  if (ELEMENTS[elemId]?.state === STATE.TOOL) return 0;

  const startIdx = sim.idx(startX, startY);
  const targetType = sim.type[startIdx];
  if (targetType === elemId) return 0;

  const queue = [startIdx];
  const visited = new Uint8Array(sim.size);
  visited[startIdx] = 1;
  let head = 0;
  let count = 0;
  const maxCells = 28000;

  while (head < queue.length && count < maxCells) {
    const ci = queue[head++];
    const cx = ci % sim.width;
    const cy = (ci / sim.width) | 0;
    sim.setCell(cx, cy, elemId);
    count++;

    const neighbors = [
      [cx - 1, cy],
      [cx + 1, cy],
      [cx, cy - 1],
      [cx, cy + 1],
    ];
    for (const [nx, ny] of neighbors) {
      if (!sim.inBounds(nx, ny)) continue;
      const ni = ny * sim.width + nx;
      if (!visited[ni] && sim.type[ni] === targetType) {
        visited[ni] = 1;
        queue.push(ni);
      }
    }
  }
  return count;
}
