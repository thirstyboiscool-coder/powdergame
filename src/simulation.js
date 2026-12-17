import { EL, ELEMENTS, STATE } from './elements.js';

const DX4 = [0, 1, 0, -1];
const DY4 = [-1, 0, 1, 0];
const DX8 = [-1, 0, 1, -1, 1, -1, 0, 1];
const DY8 = [-1, -1, -1, 0, 0, 1, 1, 1];

export class Simulation {
  constructor(width = 320, height = 200, settings = null) {
    this.settings = settings || {
      gravityMode: 'down',
      gravityStrength: 1.0,
      edgeMode: 'wall',
      airEnabled: true,
      pressureEnabled: true,
      airDrag: 0.985,
      heatEnabled: true,
      ambientTemp: 22,
      heatSpeed: 1.0,
      explosionPower: 1.0,
      bioGrowthRate: 1.0,
    };

    this.undoStack = [];
    this.redoStack = [];
    this.maxHistory = 20;
    this.onEvent = null; // Optional callback for sound/FX events: (type, intensity)

    this.resize(width, height);
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    this.size = width * height;
    this.tickCount = 0;
    this.particleCount = 0;

    // Particle grids
    this.type = new Uint8Array(this.size);
    this.temp = new Float32Array(this.size);
    this.life = new Int16Array(this.size);
    this.ctype = new Uint8Array(this.size);
    this.vx = new Float32Array(this.size);
    this.vy = new Float32Array(this.size);
    this.colorVar = new Uint8Array(this.size);
    this.updated = new Uint8Array(this.size);

    // Coarse 4x4 air & pressure grid
    this.aw = Math.ceil(width / 4);
    this.ah = Math.ceil(height / 4);
    this.asize = this.aw * this.ah;
    this.airVx = new Float32Array(this.asize);
    this.airVy = new Float32Array(this.asize);
    this.airPress = new Float32Array(this.asize);
    this.airVxNext = new Float32Array(this.asize);
    this.airVyNext = new Float32Array(this.asize);
    this.airPressNext = new Float32Array(this.asize);
    this.airBlock = new Uint8Array(this.asize);

    this.tempNext = new Float32Array(this.size);

    this.clear();
  }

  clear() {
    this.type.fill(EL.EMPT);
    this.temp.fill(this.settings.ambientTemp ?? 22);
    this.life.fill(0);
    this.ctype.fill(0);
    this.vx.fill(0);
    this.vy.fill(0);
    this.colorVar.fill(0);
    this.updated.fill(0);
    this.airVx.fill(0);
    this.airVy.fill(0);
    this.airPress.fill(0);
    this.particleCount = 0;
  }

  inBounds(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  wrapX(x) {
    if (this.settings.edgeMode === 'wrap') {
      return ((x % this.width) + this.width) % this.width;
    }
    return x;
  }

  idx(x, y) {
    return y * this.width + x;
  }

  emitEvent(name, intensity = 1) {
    if (this.onEvent) this.onEvent(name, intensity);
  }

  // --- Undo / Redo Snapshots ---
  captureSnapshot() {
    return {
      width: this.width,
      height: this.height,
      type: new Uint8Array(this.type),
      temp: new Float32Array(this.temp),
      life: new Int16Array(this.life),
      ctype: new Uint8Array(this.ctype),
      vx: new Float32Array(this.vx),
      vy: new Float32Array(this.vy),
      colorVar: new Uint8Array(this.colorVar),
    };
  }

  pushUndo() {
    this.undoStack.push(this.captureSnapshot());
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  restoreSnapshot(snap) {
    if (!snap || snap.width !== this.width || snap.height !== this.height) return false;
    this.type.set(snap.type);
    this.temp.set(snap.temp);
    this.life.set(snap.life);
    this.ctype.set(snap.ctype);
    this.vx.set(snap.vx);
    this.vy.set(snap.vy);
    this.colorVar.set(snap.colorVar);
    this.recountParticles();
    return true;
  }

  undo() {
    if (this.undoStack.length === 0) return false;
    this.redoStack.push(this.captureSnapshot());
    const snap = this.undoStack.pop();
    return this.restoreSnapshot(snap);
  }

  redo() {
    if (this.redoStack.length === 0) return false;
    this.undoStack.push(this.captureSnapshot());
    const snap = this.redoStack.pop();
    return this.restoreSnapshot(snap);
  }

  recountParticles() {
    let count = 0;
    for (let i = 0; i < this.size; i++) {
      if (this.type[i] !== EL.EMPT) count++;
    }
    this.particleCount = count;
    return count;
  }

  // --- Cell manipulation ---
  setCell(x, y, elemId, opts = {}) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (this.settings.edgeMode === 'wrap') x = this.wrapX(x);
    if (!this.inBounds(x, y)) return false;

    const i = this.idx(x, y);
    const el = ELEMENTS[elemId];
    if (!el || el.state === STATE.TOOL) return false;

    const prev = this.type[i];
    if (elemId === EL.EMPT) {
      this.type[i] = EL.EMPT;
      this.temp[i] = this.settings.ambientTemp ?? 22;
      this.life[i] = 0;
      this.ctype[i] = 0;
      this.vx[i] = 0;
      this.vy[i] = 0;
      if (prev !== EL.EMPT) this.particleCount--;
      return true;
    }

    // Painting SPRK onto an existing conductor converts it into active spark
    if (elemId === EL.SPRK) {
      const targetEl = ELEMENTS[prev];
      if (targetEl && targetEl.electric && prev !== EL.SPRK && prev !== EL.BTRY) {
        this.ctype[i] = prev;
        this.type[i] = EL.SPRK;
        this.life[i] = 4;
        return true;
      }
      if (prev === EL.EMPT) {
        this.type[i] = EL.SPRK;
        this.ctype[i] = EL.EMPT;
        this.life[i] = 4;
        this.temp[i] = 90;
        this.particleCount++;
        return true;
      }
      return false;
    }

    if (prev === EL.EMPT) this.particleCount++;

    this.type[i] = elemId;
    this.temp[i] = opts.temp !== undefined ? opts.temp : el.defaultTemp;
    this.ctype[i] = opts.ctype !== undefined ? opts.ctype : 0;
    this.vx[i] = opts.vx !== undefined ? opts.vx : 0;
    this.vy[i] = opts.vy !== undefined ? opts.vy : 0;
    this.colorVar[i] = (Math.random() * 255) | 0;

    if (opts.life !== undefined) {
      this.life[i] = opts.life;
    } else if (elemId === EL.FIRE) {
      this.life[i] = 28 + ((Math.random() * 34) | 0);
    } else if (elemId === EL.SMKE) {
      this.life[i] = 85 + ((Math.random() * 80) | 0);
    } else if (elemId === EL.PLSM) {
      this.life[i] = 20 + ((Math.random() * 25) | 0);
    } else if (elemId === EL.BUBB) {
      this.life[i] = 180 + ((Math.random() * 220) | 0);
    } else if (elemId === EL.FWRK) {
      this.life[i] = 28 + ((Math.random() * 24) | 0);
      this.ctype[i] = 1 + ((Math.random() * 6) | 0); // Vibrant color index
      this.vy[i] = -2.8 - Math.random() * 1.4;
      this.vx[i] = (Math.random() - 0.5) * 0.9;
    } else if (elemId === EL.RCKT) {
      this.life[i] = 120;
      this.vy[i] = -1.6;
      this.vx[i] = (Math.random() - 0.5) * 0.3;
    } else if (elemId === EL.NEUT) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.2 + Math.random() * 1.4;
      this.vx[i] = Math.cos(ang) * spd;
      this.vy[i] = Math.sin(ang) * spd;
      this.life[i] = 140 + ((Math.random() * 120) | 0);
    } else if (elemId === EL.PHOT) {
      const ang = Math.random() * Math.PI * 2;
      this.vx[i] = Math.cos(ang) * 3.0;
      this.vy[i] = Math.sin(ang) * 3.0;
      this.life[i] = 160;
    } else if (elemId === EL.THDR) {
      this.life[i] = 45;
      this.vx[i] = (Math.random() - 0.5) * 1.2;
      this.vy[i] = 2.8;
    } else if (elemId === EL.SWCH) {
      this.life[i] = 0; // Off by default until PSCN sparks it
    } else if (elemId === EL.BTRY) {
      this.life[i] = 1;
    } else if (elemId === EL.SPNG) {
      this.life[i] = 0; // Absorbed moisture
    } else if (elemId === EL.VIRS) {
      this.life[i] = 360;
    } else {
      this.life[i] = 0;
    }

    return true;
  }

  swapCells(i1, i2) {
    const t = this.type[i1];
    this.type[i1] = this.type[i2];
    this.type[i2] = t;

    const tmp = this.temp[i1];
    this.temp[i1] = this.temp[i2];
    this.temp[i2] = tmp;

    const lf = this.life[i1];
    this.life[i1] = this.life[i2];
    this.life[i2] = lf;

    const ct = this.ctype[i1];
    this.ctype[i1] = this.ctype[i2];
    this.ctype[i2] = ct;

    const vx = this.vx[i1];
    this.vx[i1] = this.vx[i2];
    this.vx[i2] = vx;

    const vy = this.vy[i1];
    this.vy[i1] = this.vy[i2];
    this.vy[i2] = vy;

    const cv = this.colorVar[i1];
    this.colorVar[i1] = this.colorVar[i2];
    this.colorVar[i2] = cv;

    const u = this.updated[i1];
    this.updated[i1] = this.updated[i2];
    this.updated[i2] = u;
  }

  getAirAt(x, y) {
    const ax = Math.max(0, Math.min(this.aw - 1, x >> 2));
    const ay = Math.max(0, Math.min(this.ah - 1, y >> 2));
    const ai = ay * this.aw + ax;
    return {
      vx: this.airVx[ai],
      vy: this.airVy[ai],
      pressure: this.airPress[ai],
    };
  }

  addAirForce(x, y, dvx, dvy, dpress = 0, radius = 1) {
    const cx = x >> 2;
    const cy = y >> 2;
    for (let dy = -radius; dy <= radius; dy++) {
      const ay = cy + dy;
      if (ay < 0 || ay >= this.ah) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const ax = cx + dx;
        if (ax < 0 || ax >= this.aw) continue;
        const dist = Math.hypot(dx, dy);
        if (dist > radius + 0.3) continue;
        const falloff = 1 - dist / (radius + 1);
        const ai = ay * this.aw + ax;
        this.airVx[ai] = Math.max(-25, Math.min(25, this.airVx[ai] + dvx * falloff));
        this.airVy[ai] = Math.max(-25, Math.min(25, this.airVy[ai] + dvy * falloff));
        this.airPress[ai] = Math.max(-35, Math.min(35, this.airPress[ai] + dpress * falloff));
      }
    }
  }

  // --- Explosion / Shockwave ---
  explode(cx, cy, radius, power = 1.0, heat = 1200, fireChance = 0.55) {
    const mult = this.settings.explosionPower ?? 1.0;
    const r = Math.max(2, Math.round(radius * Math.sqrt(mult)));
    const pScale = power * mult;
    this.emitEvent('explosion', Math.min(1, pScale * 0.4));

    if (this.settings.pressureEnabled || this.settings.airEnabled) {
      const airR = Math.max(2, Math.ceil(r / 3));
      const acx = cx >> 2;
      const acy = cy >> 2;
      for (let dy = -airR; dy <= airR; dy++) {
        const ay = acy + dy;
        if (ay < 0 || ay >= this.ah) continue;
        for (let dx = -airR; dx <= airR; dx++) {
          const ax = acx + dx;
          if (ax < 0 || ax >= this.aw) continue;
          const d = Math.hypot(dx, dy) || 0.5;
          if (d > airR) continue;
          const f = (1 - d / (airR + 1)) * pScale;
          const ai = ay * this.aw + ax;
          this.airPress[ai] = Math.min(40, this.airPress[ai] + 12 * f);
          this.airVx[ai] += (dx / d) * 8 * f;
          this.airVy[ai] += (dy / d) * 8 * f;
        }
      }
    }

    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= this.height) continue;
      for (let dx = -r; dx <= r; dx++) {
        let x = cx + dx;
        if (this.settings.edgeMode === 'wrap') x = this.wrapX(x);
        if (x < 0 || x >= this.width) continue;
        const d = Math.hypot(dx, dy);
        if (d > r) continue;

        const i = this.idx(x, y);
        const t = this.type[i];
        const el = ELEMENTS[t];
        if (el.blastResist) continue;

        const falloff = 1 - d / (r + 0.5);
        this.temp[i] = Math.min(9000, this.temp[i] + heat * falloff);

        // Chain reactions
        if (t === EL.NITR || t === EL.GUNP || t === EL.C4 || t === EL.BOMB) {
          this.type[i] = EL.FIRE;
          this.life[i] = 25;
          this.vx[i] = (dx / (d || 1)) * 3 * falloff;
          this.vy[i] = (dy / (d || 1)) * 3 * falloff;
          continue;
        }

        if (d < r * 0.65) {
          if (t === EL.METL || t === EL.IRON || t === EL.COPP) {
            if (Math.random() < 0.45 * falloff) {
              this.type[i] = EL.BRMT;
              this.vx[i] = (dx / (d || 1)) * 3.5;
              this.vy[i] = (dy / (d || 1)) * 3.5 - 1;
            }
            continue;
          }
          if (t !== EL.EMPT) {
            this.particleCount--;
          }
          if (Math.random() < fireChance * falloff) {
            this.type[i] = Math.random() < 0.25 ? EL.PLSM : EL.FIRE;
            this.life[i] = 18 + ((Math.random() * 24) | 0);
            this.particleCount++;
          } else {
            this.type[i] = Math.random() < 0.3 ? EL.SMKE : EL.EMPT;
            if (this.type[i] === EL.SMKE) {
              this.life[i] = 60 + ((Math.random() * 40) | 0);
              this.particleCount++;
            }
          }
          this.vx[i] = (dx / (d || 1)) * 3.2 * falloff;
          this.vy[i] = (dy / (d || 1)) * 3.2 * falloff;
        } else if (t !== EL.EMPT && el.state !== STATE.SOLID) {
          this.vx[i] += (dx / (d || 1)) * 2.8 * falloff;
          this.vy[i] += (dy / (d || 1)) * 2.8 * falloff - 0.5;
        }
      }
    }
  }

  // --- Gravity vector at (x, y) ---
  getGravity(x, y) {
    const s = this.settings.gravityStrength ?? 1.0;
    const mode = this.settings.gravityMode || 'down';
    if (mode === 'zero' || s === 0) return [0, 0];
    if (mode === 'down') return [0, 0.25 * s];
    if (mode === 'up') return [0, -0.25 * s];
    const dx = x - this.width * 0.5;
    const dy = y - this.height * 0.5;
    const d = Math.hypot(dx, dy) || 1;
    if (mode === 'radial_in') return [(-dx / d) * 0.28 * s, (-dy / d) * 0.28 * s];
    return [(dx / d) * 0.28 * s, (dy / d) * 0.28 * s];
  }

  // --- Update Coarse Air & Pressure Grid ---
  updateAir() {
    if (!this.settings.airEnabled && !this.settings.pressureEnabled) return;

    const aw = this.aw;
    const ah = this.ah;
    const drag = this.settings.airDrag ?? 0.985;

    // Build wall block map (sampled sparsely for speed)
    this.airBlock.fill(0);
    for (let ay = 0; ay < ah; ay++) {
      const py = Math.min(this.height - 1, ay * 4 + 1);
      for (let ax = 0; ax < aw; ax++) {
        const px = Math.min(this.width - 1, ax * 4 + 1);
        const t1 = this.type[py * this.width + px];
        const t2 = this.type[Math.min(this.height - 1, py + 1) * this.width + Math.min(this.width - 1, px + 1)];
        if (ELEMENTS[t1].blocksAir && ELEMENTS[t2].blocksAir) {
          this.airBlock[ay * aw + ax] = 1;
        }
      }
    }

    // Diffuse & advect pressure + velocity
    for (let ay = 0; ay < ah; ay++) {
      for (let ax = 0; ax < aw; ax++) {
        const ai = ay * aw + ax;
        if (this.airBlock[ai]) {
          this.airVxNext[ai] = 0;
          this.airVyNext[ai] = 0;
          this.airPressNext[ai] = 0;
          continue;
        }

        const l = ax > 0 && !this.airBlock[ai - 1] ? ai - 1 : ai;
        const r = ax < aw - 1 && !this.airBlock[ai + 1] ? ai + 1 : ai;
        const u = ay > 0 && !this.airBlock[ai - aw] ? ai - aw : ai;
        const d = ay < ah - 1 && !this.airBlock[ai + aw] ? ai + aw : ai;

        let p = (this.airPress[l] + this.airPress[r] + this.airPress[u] + this.airPress[d] + this.airPress[ai] * 2) / 6;
        const dpx = (this.airPress[l] - this.airPress[r]) * 0.25;
        const dpy = (this.airPress[u] - this.airPress[d]) * 0.25;

        let vx = (this.airVx[l] + this.airVx[r] + this.airVx[u] + this.airVx[d] + this.airVx[ai] * 4) / 8;
        let vy = (this.airVy[l] + this.airVy[r] + this.airVy[u] + this.airVy[d] + this.airVy[ai] * 4) / 8;

        if (this.settings.pressureEnabled) {
          vx += dpx;
          vy += dpy;
          p -= (this.airVx[r] - this.airVx[l] + this.airVy[d] - this.airVy[u]) * 0.14;
        } else {
          p = 0;
        }

        this.airVxNext[ai] = vx * drag;
        this.airVyNext[ai] = vy * drag;
        this.airPressNext[ai] = p * 0.992;
      }
    }

    this.airVx.set(this.airVxNext);
    this.airVy.set(this.airVyNext);
    this.airPress.set(this.airPressNext);
  }

  // --- Thermodynamics / Heat Diffusion ---
  updateHeat() {
    if (!this.settings.heatEnabled) return;

    const w = this.width;
    const h = this.height;
    const amb = this.settings.ambientTemp ?? 22;
    const rate = Math.min(0.45, 0.22 * (this.settings.heatSpeed ?? 1.0));
    const wrap = this.settings.edgeMode === 'wrap';

    // Run a fast checkerboard half-pass each tick so full diffusion stays < 0.8ms
    const parity = this.tickCount & 1;

    for (let y = 0; y < h; y++) {
      const rowOffset = y * w;
      for (let x = (y + parity) & 1; x < w; x += 2) {
        const i = rowOffset + x;
        const t = this.type[i];
        const el = ELEMENTS[t];

        if (el.conductivity === 0) continue;

        let curT = this.temp[i];
        if (t === EL.EMPT) {
          curT += (amb - curT) * 0.015;
        } else if (t === EL.HEAT) {
          curT += (480 - curT) * 0.15;
        } else if (t === EL.COOL) {
          curT += (-140 - curT) * 0.15;
        } else if (t === EL.FRZZ) {
          curT += (-110 - curT) * 0.08;
        } else if (t === EL.LN2) {
          curT += (-196 - curT) * 0.04;
        }

        // Exchange with 4 cardinal neighbors
        let delta = 0;
        const cSelf = el.conductivity;

        if (y > 0) {
          const ni = i - w;
          const nc = ELEMENTS[this.type[ni]].conductivity;
          if (nc > 0) delta += (this.temp[ni] - curT) * Math.min(cSelf, nc);
        }
        if (y < h - 1) {
          const ni = i + w;
          const nc = ELEMENTS[this.type[ni]].conductivity;
          if (nc > 0) delta += (this.temp[ni] - curT) * Math.min(cSelf, nc);
        }
        const lx = x > 0 ? x - 1 : wrap ? w - 1 : -1;
        if (lx >= 0) {
          const ni = rowOffset + lx;
          const nc = ELEMENTS[this.type[ni]].conductivity;
          if (nc > 0) delta += (this.temp[ni] - curT) * Math.min(cSelf, nc);
        }
        const rx = x < w - 1 ? x + 1 : wrap ? 0 : -1;
        if (rx >= 0) {
          const ni = rowOffset + rx;
          const nc = ELEMENTS[this.type[ni]].conductivity;
          if (nc > 0) delta += (this.temp[ni] - curT) * Math.min(cSelf, nc);
        }

        const nextT = Math.max(-273, Math.min(9500, curT + delta * rate));
        this.temp[i] = nextT;

        // Thermal updraft into air grid
        if (this.settings.airEnabled && nextT > 260 && t !== EL.EMPT) {
          const ai = (y >> 2) * this.aw + (x >> 2);
          this.airVy[ai] = Math.max(-18, this.airVy[ai] - Math.min(0.25, (nextT - 260) * 0.00012));
        }
      }
    }
  }

  // --- Instant Wire (INST) Flood Propagation ---
  sparkInstantWire(startX, startY) {
    const queue = [this.idx(startX, startY)];
    const visited = new Set(queue);
    let head = 0;

    while (head < queue.length && visited.size < 2500) {
      const ci = queue[head++];
      const cx = ci % this.width;
      const cy = (ci / this.width) | 0;

      for (let d = 0; d < 4; d++) {
        let nx = cx + DX4[d];
        const ny = cy + DY4[d];
        if (this.settings.edgeMode === 'wrap') nx = this.wrapX(nx);
        if (!this.inBounds(nx, ny)) continue;
        const ni = this.idx(nx, ny);
        if (visited.has(ni)) continue;
        const nt = this.type[ni];

        if (nt === EL.INST) {
          visited.add(ni);
          queue.push(ni);
        } else if (
          nt === EL.WIRE || nt === EL.METL || nt === EL.IRON ||
          nt === EL.COPP || nt === EL.GOLD || nt === EL.PSCN ||
          nt === EL.NSCN || (nt === EL.SWCH && this.life[ni] >= 10)
        ) {
          this.ctype[ni] = nt;
          this.type[ni] = EL.SPRK;
          this.life[ni] = 4;
          this.updated[ni] = 1;
        } else if (nt === EL.C4 || nt === EL.NITR || nt === EL.GUNP || nt === EL.BOMB) {
          this.temp[ni] = 600;
        }
      }
    }
  }

  // --- Phase Transitions & Heat/Pressure Reactions ---
  applyEnvironmentTransitions(x, y, i) {
    const t = this.type[i];
    const temp = this.temp[i];

    // Pressure shattering
    if (this.settings.pressureEnabled) {
      const ai = (y >> 2) * this.aw + (x >> 2);
      const press = Math.abs(this.airPress[ai]);
      if (t === EL.BGLA && press > 3.2) {
        this.type[i] = EL.SAND;
        this.ctype[i] = EL.GLAS;
        this.vx[i] = (Math.random() - 0.5) * 3;
        this.vy[i] = (Math.random() - 0.5) * 3;
        return true;
      }
      if (t === EL.BCLN && press > 4.0) {
        this.type[i] = EL.EMPT;
        this.particleCount--;
        return true;
      }
      if (t === EL.ICE && press > 4.8) {
        this.type[i] = EL.SNOW;
        return true;
      }
      if (t === EL.SNOW && press > 4.2) {
        this.type[i] = EL.ICE;
        return true;
      }
      if (t === EL.NITR && press > 2.2) {
        this.explode(x, y, 11, 1.35, 1600, 0.7);
        return true;
      }
    }

    // Temperature transitions
    if (!this.settings.heatEnabled) return false;

    switch (t) {
      case EL.WATR:
        if (temp < 0) {
          this.type[i] = EL.ICE;
          return true;
        }
        if (temp > 100) {
          this.type[i] = EL.STEA;
          this.life[i] = 0;
          this.vy[i] = -0.8;
          return true;
        }
        break;
      case EL.SLTW:
        if (temp < -12) {
          this.type[i] = Math.random() < 0.75 ? EL.ICE : EL.SALT;
          return true;
        }
        if (temp > 106) {
          this.type[i] = Math.random() < 0.75 ? EL.STEA : EL.SALT;
          return true;
        }
        break;
      case EL.ICE:
        if (temp > 1) {
          this.type[i] = EL.WATR;
          return true;
        }
        break;
      case EL.SNOW:
        if (temp > 0.5) {
          this.type[i] = EL.WATR;
          return true;
        }
        break;
      case EL.STEA:
        if (temp < 92 && Math.random() < 0.08) {
          this.type[i] = EL.WATR;
          return true;
        }
        break;
      case EL.LAVA:
        if (temp < 680) {
          this.type[i] = Math.random() < 0.15 ? EL.BGLA : EL.STNE;
          return true;
        }
        break;
      case EL.STNE:
        if (temp > 1200) {
          this.type[i] = EL.LAVA;
          return true;
        }
        break;
      case EL.SAND:
        if (temp > 1550) {
          this.type[i] = EL.GLAS;
          return true;
        }
        break;
      case EL.GLAS:
      case EL.BGLA:
        if (temp > 1650) {
          this.type[i] = EL.LAVA;
          return true;
        }
        break;
      case EL.SALT:
        if (temp > 801) {
          this.type[i] = EL.LAVA;
          return true;
        }
        break;
      case EL.METL:
      case EL.IRON:
      case EL.BRMT:
        if (temp > 1450) {
          this.type[i] = EL.LAVA;
          return true;
        }
        break;
      case EL.COPP:
        if (temp > 1085) {
          this.type[i] = EL.LAVA;
          return true;
        }
        break;
      case EL.GOLD:
        if (temp > 1064) {
          this.type[i] = EL.LAVA;
          return true;
        }
        break;
      case EL.MERC:
        if (temp < -39) {
          this.type[i] = EL.METL;
          return true;
        }
        if (temp > 357) {
          this.type[i] = EL.GAS;
          return true;
        }
        break;
      case EL.LN2:
        if (temp > -190 && Math.random() < 0.08) {
          this.type[i] = EL.STEA;
          this.temp[i] = -80;
          this.life[i] = 45;
          return true;
        }
        break;
      case EL.C4:
        if (temp > 240) {
          this.explode(x, y, 16, 1.8, 2200, 0.75);
          return true;
        }
        break;
      case EL.NITR:
        if (temp > 160) {
          this.explode(x, y, 11, 1.4, 1700, 0.7);
          return true;
        }
        break;
      case EL.GUNP:
        if (temp > 270) {
          this.explode(x, y, 6, 0.9, 1100, 0.8);
          return true;
        }
        break;
      case EL.BOMB:
        if (temp > 260) {
          this.explode(x, y, 14, 1.6, 1800, 0.65);
          return true;
        }
        break;
      case EL.GAS:
      case EL.H2:
        if (temp > 420) {
          this.explode(x, y, t === EL.H2 ? 8 : 5, t === EL.H2 ? 1.15 : 0.75, 1300, 0.85);
          return true;
        }
        break;
      case EL.OIL:
      case EL.DUST:
        if (temp > 260 && Math.random() < 0.35) {
          this.type[i] = EL.FIRE;
          this.life[i] = 55;
          this.temp[i] = 950;
          return true;
        }
        break;
      case EL.WOOD:
      case EL.PLNT:
      case EL.SEED:
      case EL.SPNG:
        if (temp > 290 && Math.random() < 0.14) {
          this.type[i] = EL.FIRE;
          this.life[i] = 45;
          this.temp[i] = 850;
          return true;
        }
        break;
      case EL.COAL:
        if (temp > 370 && Math.random() < 0.04) {
          this.type[i] = EL.FIRE;
          this.life[i] = 95;
          this.temp[i] = 1050;
          return true;
        }
        break;
      case EL.YEST:
        if (temp > 55) {
          this.type[i] = EL.ASH;
          return true;
        }
        break;
      case EL.MITE:
        if (temp > 85 || temp < -15) {
          this.type[i] = temp > 85 ? EL.FIRE : EL.ICE;
          this.life[i] = 15;
          return true;
        }
        break;
      case EL.VIRS:
        if (temp > 180 || temp < -60) {
          this.type[i] = EL.EMPT;
          this.particleCount--;
          return true;
        }
        break;
    }

    return false;
  }

  // --- Main Simulation Step ---
  step() {
    this.tickCount++;
    this.updated.fill(0);

    this.updateAir();
    this.updateHeat();

    const w = this.width;
    const h = this.height;
    const flipX = (this.tickCount & 1) === 1;
    const upwardGravity = this.settings.gravityMode === 'up';
    const bioRate = this.settings.bioGrowthRate ?? 1.0;

    for (let ry = 0; ry < h; ry++) {
      const y = upwardGravity ? ry : h - 1 - ry;
      for (let rx = 0; rx < w; rx++) {
        const x = flipX ? w - 1 - rx : rx;
        const i = y * w + x;
        if (this.updated[i]) continue;

        const t = this.type[i];
        if (t === EL.EMPT) continue;
        this.updated[i] = 1;

        if (this.applyEnvironmentTransitions(x, y, i)) continue;

        const el = ELEMENTS[t];

        // --- Special Element Logic ---
        if (t === EL.CLNE || t === EL.BCLN) {
          this.stepCloner(x, y, i);
          continue;
        }
        if (t === EL.VOID) {
          this.stepVoid(x, y);
          continue;
        }
        if (t === EL.BHOL) {
          this.stepGravityWell(x, y, -1);
          continue;
        }
        if (t === EL.WHOL) {
          this.stepGravityWell(x, y, 1);
          continue;
        }
        if (t === EL.FAN) {
          this.addAirForce(x, y - 3, 0, -3.5, 1.5, 2);
          continue;
        }
        if (t === EL.BTRY) {
          this.stepBattery(x, y, i);
          continue;
        }
        if (t === EL.SPRK) {
          this.stepSpark(x, y, i);
          continue;
        }
        if (t === EL.THDR) {
          this.stepLightning(x, y, i);
          continue;
        }
        if (t === EL.RCKT) {
          this.stepRocket(x, y, i);
          continue;
        }
        if (t === EL.FWRK) {
          this.stepFirework(x, y, i);
          continue;
        }
        if (t === EL.NEUT) {
          this.stepNeutron(x, y, i);
          continue;
        }
        if (t === EL.PHOT) {
          this.stepPhoton(x, y, i);
          continue;
        }
        if (t === EL.URAN) {
          if (Math.random() < 0.015) {
            this.temp[i] += 12;
            const d = (Math.random() * 8) | 0;
            const nx = this.resolveX(x + DX8[d]);
            const ny = y + DY8[d];
            if (this.inBounds(nx, ny) && this.type[ny * w + nx] === EL.EMPT) {
              this.setCell(nx, ny, EL.NEUT);
            }
          }
        }
        if (t === EL.PLUT) {
          if (Math.random() < 0.008) {
            this.temp[i] += 18;
          }
        }

        // Fire / Plasma / Smoke / Bubble lifetime & interactions
        if (t === EL.FIRE) {
          this.stepFire(x, y, i);
          if (this.type[i] !== EL.FIRE) continue;
        } else if (t === EL.PLSM) {
          this.stepPlasma(x, y, i);
          if (this.type[i] !== EL.PLSM) continue;
        } else if (t === EL.SMKE) {
          this.life[i]--;
          if (this.life[i] <= 0) {
            this.type[i] = EL.EMPT;
            this.particleCount--;
            continue;
          }
        } else if (t === EL.BUBB) {
          this.stepBubble(x, y, i);
          if (this.type[i] !== EL.BUBB) continue;
        }

        // Reactions with neighbors
        if (t === EL.LAVA) this.stepLava(x, y, i);
        else if (t === EL.WATR || t === EL.SLTW) this.stepWater(x, y, i, t);
        else if (t === EL.ACID) this.stepAcid(x, y, i);
        else if (t === EL.LN2) this.stepLN2(x, y, i);
        else if (t === EL.SOAP) this.stepSoap(x, y, i);
        else if (t === EL.SPNG) this.stepSponge(x, y, i);
        else if (t === EL.SEED) this.stepSeed(x, y, i, bioRate);
        else if (t === EL.PLNT) this.stepPlant(x, y, i, bioRate);
        else if (t === EL.FUNG) this.stepFungus(x, y, i, bioRate);
        else if (t === EL.MITE) {
          this.stepMite(x, y, i, bioRate);
          continue;
        } else if (t === EL.YEST) this.stepYeast(x, y, i, bioRate);
        else if (t === EL.VIRS) this.stepVirus(x, y, i, bioRate);
        else if (t === EL.CO2) this.stepCO2(x, y, i);
        else if (t === EL.O2) this.stepO2(x, y, i);

        // If particle became empty or solid during reaction, skip movement
        const currEl = ELEMENTS[this.type[i]];
        if (!currEl || currEl.state === STATE.EMPTY || currEl.state === STATE.SOLID) continue;

        // Momentum / Velocity integration for moving particles
        if (Math.abs(this.vx[i]) > 0.35 || Math.abs(this.vy[i]) > 0.35) {
          if (this.stepVelocity(x, y, i, currEl)) continue;
        }

        // Standard cellular movement by state
        if (currEl.state === STATE.POWDER) {
          this.movePowder(x, y, i, currEl);
        } else if (currEl.state === STATE.LIQUID) {
          this.moveLiquid(x, y, i, currEl);
        } else if (currEl.state === STATE.GAS) {
          this.moveGas(x, y, i, currEl);
        }
      }
    }
  }

  resolveX(x) {
    if (this.settings.edgeMode === 'wrap') {
      return ((x % this.width) + this.width) % this.width;
    }
    return x;
  }

  handleOutOfBounds(i) {
    if (this.settings.edgeMode === 'void') {
      this.type[i] = EL.EMPT;
      this.particleCount--;
      return true;
    }
    this.vx[i] = 0;
    this.vy[i] = 0;
    return false;
  }

  // --- Velocity Sub-stepper ---
  stepVelocity(x, y, i, el) {
    const [gx, gy] = this.getGravity(x, y);
    if (el.state === STATE.POWDER || el.state === STATE.LIQUID) {
      this.vx[i] += gx * 0.4;
      this.vy[i] += gy * 0.4;
    }
    if (this.settings.airEnabled) {
      const air = this.getAirAt(x, y);
      const dragFactor = el.state === STATE.GAS ? 0.25 : 0.08;
      this.vx[i] += air.vx * dragFactor;
      this.vy[i] += air.vy * dragFactor;
    }

    const vx = Math.max(-5, Math.min(5, this.vx[i]));
    const vy = Math.max(-5, Math.min(5, this.vy[i]));
    const tx = Math.round(x + vx);
    const ty = Math.round(y + vy);

    if (tx === x && ty === y) {
      this.vx[i] *= 0.7;
      this.vy[i] *= 0.7;
      return false;
    }

    const rx = this.resolveX(tx);
    if (!this.inBounds(rx, ty)) {
      if (this.handleOutOfBounds(i)) return true;
      return false;
    }

    const ti = this.idx(rx, ty);
    const targetEl = ELEMENTS[this.type[ti]];

    // Shock-sensitive explosives
    if ((this.type[i] === EL.NITR || this.type[i] === EL.BOMB) && targetEl.state === STATE.SOLID) {
      if (Math.hypot(vx, vy) > 2.1) {
        this.explode(x, y, this.type[i] === EL.BOMB ? 14 : 11, 1.45, 1700, 0.7);
        return true;
      }
    }

    if (this.type[ti] === EL.EMPT || (targetEl.density < el.density && targetEl.state !== STATE.SOLID)) {
      this.vx[i] = vx * 0.92;
      this.vy[i] = vy * 0.92;
      this.swapCells(i, ti);
      return true;
    }

    // Dampen on collision
    this.vx[i] = -vx * 0.25;
    this.vy[i] = -vy * 0.25;
    return false;
  }

  // --- Powder Movement ---
  movePowder(x, y, i, el) {
    const dirY = this.settings.gravityMode === 'up' ? -1 : 1;
    const ny = y + dirY;

    // Air wind influence for very light powders
    if (this.settings.airEnabled && el.density < 30) {
      const air = this.getAirAt(x, y);
      if (Math.abs(air.vx) > 0.6 || Math.abs(air.vy) > 0.6) {
        const wx = this.resolveX(x + Math.sign(air.vx));
        const wy = y + Math.sign(air.vy);
        if (this.inBounds(wx, wy)) {
          const wi = this.idx(wx, wy);
          if (this.type[wi] === EL.EMPT) {
            this.swapCells(i, wi);
            return;
          }
        }
      }
    }

    if (!this.inBounds(x, ny)) {
      this.handleOutOfBounds(i);
      return;
    }

    const downIdx = this.idx(x, ny);
    const downEl = ELEMENTS[this.type[downIdx]];
    if (this.type[downIdx] === EL.EMPT || ((downEl.state === STATE.LIQUID || downEl.state === STATE.GAS) && downEl.density < el.density)) {
      this.swapCells(i, downIdx);
      return;
    }

    const dir1 = Math.random() < 0.5 ? -1 : 1;
    for (const dx of [dir1, -dir1]) {
      const nx = this.resolveX(x + dx);
      if (!this.inBounds(nx, ny)) continue;
      const diagIdx = this.idx(nx, ny);
      const diagEl = ELEMENTS[this.type[diagIdx]];
      if (this.type[diagIdx] === EL.EMPT || ((diagEl.state === STATE.LIQUID || diagEl.state === STATE.GAS) && diagEl.density < el.density)) {
        this.swapCells(i, diagIdx);
        return;
      }
    }
  }

  // --- Liquid Movement ---
  moveLiquid(x, y, i, el) {
    const dirY = this.settings.gravityMode === 'up' ? -1 : 1;
    const ny = y + dirY;

    if (this.settings.gravityMode === 'zero') {
      const dx = ((Math.random() * 3) | 0) - 1;
      const dy = ((Math.random() * 3) | 0) - 1;
      const nx = this.resolveX(x + dx);
      const zy = y + dy;
      if (this.inBounds(nx, zy) && this.type[zy * this.width + nx] === EL.EMPT) {
        this.swapCells(i, zy * this.width + nx);
      }
      return;
    }

    if (this.inBounds(x, ny)) {
      const downIdx = this.idx(x, ny);
      const downEl = ELEMENTS[this.type[downIdx]];
      if (
        this.type[downIdx] === EL.EMPT ||
        downEl.state === STATE.GAS ||
        (downEl.state === STATE.LIQUID && downEl.density < el.density && Math.random() < 0.7)
      ) {
        this.swapCells(i, downIdx);
        return;
      }

      const dir1 = Math.random() < 0.5 ? -1 : 1;
      for (const dx of [dir1, -dir1]) {
        const nx = this.resolveX(x + dx);
        if (!this.inBounds(nx, ny)) continue;
        const diagIdx = this.idx(nx, ny);
        const diagEl = ELEMENTS[this.type[diagIdx]];
        if (this.type[diagIdx] === EL.EMPT || diagEl.state === STATE.GAS || (diagEl.state === STATE.LIQUID && diagEl.density < el.density)) {
          this.swapCells(i, diagIdx);
          return;
        }
      }
    } else if (this.handleOutOfBounds(i)) {
      return;
    }

    // Horizontal dispersion
    const disp = el.dispersion || 3;
    const dir = Math.random() < 0.5 ? -1 : 1;
    let bestIdx = -1;
    for (let s = 1; s <= disp; s++) {
      const nx = this.resolveX(x + dir * s);
      if (!this.inBounds(nx, y)) break;
      const si = this.idx(nx, y);
      const sEl = ELEMENTS[this.type[si]];
      if (this.type[si] === EL.EMPT || sEl.state === STATE.GAS || (sEl.state === STATE.LIQUID && sEl.density < el.density && Math.random() < 0.45)) {
        bestIdx = si;
      } else {
        break;
      }
    }
    if (bestIdx !== -1) {
      this.swapCells(i, bestIdx);
    }
  }

  // --- Gas Movement ---
  moveGas(x, y, i, el) {
    // Gases drift with air velocity if present
    let dx = ((Math.random() * 3) | 0) - 1;
    let dy = el.density > 1.0 ? 1 : -1; // CO2 sinks, light gases rise

    if (this.settings.gravityMode === 'up') dy = -dy;
    if (this.settings.gravityMode === 'zero') dy = ((Math.random() * 3) | 0) - 1;

    if (this.settings.airEnabled) {
      const air = this.getAirAt(x, y);
      if (Math.abs(air.vx) > 0.35) dx = Math.sign(air.vx);
      if (Math.abs(air.vy) > 0.55) dy = Math.sign(air.vy);
    }

    if (Math.random() < 0.25) dy = 0;

    const nx = this.resolveX(x + dx);
    const ny = y + dy;
    if (!this.inBounds(nx, ny)) {
      if (this.settings.edgeMode === 'void') {
        this.type[i] = EL.EMPT;
        this.particleCount--;
      }
      return;
    }

    const ni = this.idx(nx, ny);
    const targetEl = ELEMENTS[this.type[ni]];
    if (this.type[ni] === EL.EMPT || (targetEl.state === STATE.GAS && targetEl.density > el.density && dy < 0)) {
      this.swapCells(i, ni);
    }
  }

  // --- Specific Element Behaviors ---
  stepCloner(x, y, i) {
    let cloned = this.ctype[i];
    if (cloned === 0) {
      // Check neighbors to memorize first valid element
      for (let d = 0; d < 8; d++) {
        const nx = this.resolveX(x + DX8[d]);
        const ny = y + DY8[d];
        if (!this.inBounds(nx, ny)) continue;
        const nt = this.type[ny * this.width + nx];
        if (
          nt !== EL.EMPT &&
          nt !== EL.CLNE &&
          nt !== EL.BCLN &&
          nt !== EL.WALL &&
          nt !== EL.VOID &&
          nt !== EL.DMND
        ) {
          this.ctype[i] = nt;
          cloned = nt;
          break;
        }
      }
    }
    if (cloned > 0 && Math.random() < 0.32) {
      const d = (Math.random() * 8) | 0;
      const nx = this.resolveX(x + DX8[d]);
      const ny = y + DY8[d];
      if (this.inBounds(nx, ny) && this.type[ny * this.width + nx] === EL.EMPT) {
        this.setCell(nx, ny, cloned);
      }
    }
  }

  stepVoid(x, y) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt !== EL.EMPT && nt !== EL.WALL && nt !== EL.VOID && nt !== EL.DMND) {
        this.type[ni] = EL.EMPT;
        this.particleCount--;
      }
    }
  }

  stepGravityWell(x, y, polarity) {
    // polarity -1 = Black Hole (pull in), +1 = White Hole (push out)
    const r = 18;
    if (this.settings.airEnabled) {
      this.addAirForce(x, y, 0, 0, polarity * 2.5, 4);
    }

    // Consume touching matter for Black Hole
    if (polarity === -1) {
      for (let d = 0; d < 8; d++) {
        const nx = this.resolveX(x + DX8[d]);
        const ny = y + DY8[d];
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * this.width + nx;
        const nt = this.type[ni];
        if (nt !== EL.EMPT && nt !== EL.WALL && nt !== EL.BHOL && nt !== EL.DMND) {
          this.type[ni] = EL.EMPT;
          this.particleCount--;
        }
      }
    }

    // Apply radial velocity to subset of nearby cells for speed
    for (let s = 0; s < 14; s++) {
      const dx = ((Math.random() * (r * 2 + 1)) | 0) - r;
      const dy = ((Math.random() * (r * 2 + 1)) | 0) - r;
      if (dx === 0 && dy === 0) continue;
      const dist = Math.hypot(dx, dy);
      if (dist > r) continue;
      const px = this.resolveX(x + dx);
      const py = y + dy;
      if (!this.inBounds(px, py)) continue;
      const pi = py * this.width + px;
      const pt = this.type[pi];
      if (pt === EL.EMPT) continue;
      const pEl = ELEMENTS[pt];
      if (pEl.state === STATE.SOLID && !pEl.electric) continue;
      if (pEl.blastResist) continue;

      const force = ((r - dist) / r) * 1.4 * polarity;
      this.vx[pi] += (dx / dist) * force;
      this.vy[pi] += (dy / dist) * force;
    }
  }

  stepBattery(x, y, i) {
    if ((this.tickCount + x + y) % 10 !== 0) return;
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.INST) {
        this.sparkInstantWire(nx, ny);
      } else if (
        nt === EL.WIRE || nt === EL.METL || nt === EL.IRON ||
        nt === EL.COPP || nt === EL.GOLD || nt === EL.PSCN ||
        (nt === EL.SWCH && this.life[ni] >= 10)
      ) {
        this.ctype[ni] = nt;
        this.type[ni] = EL.SPRK;
        this.life[ni] = 4;
        this.updated[ni] = 1;
      }
    }
  }

  stepSpark(x, y, i) {
    const orig = this.ctype[i];
    if (this.life[i] === 4 && orig !== EL.EMPT) {
      // Conduct to neighbors
      for (let d = 0; d < 8; d++) {
        const nx = this.resolveX(x + DX8[d]);
        const ny = y + DY8[d];
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * this.width + nx;
        const nt = this.type[ni];
        if (nt === EL.EMPT || nt === EL.SPRK) continue;

        // Ignite flammables / explosives
        if (nt === EL.C4) {
          this.explode(nx, ny, 16, 1.8, 2200, 0.75);
          continue;
        }
        if (nt === EL.NITR || nt === EL.BOMB) {
          this.explode(nx, ny, 13, 1.5, 1700, 0.7);
          continue;
        }
        if (nt === EL.GUNP) {
          this.explode(nx, ny, 6, 0.9, 1100, 0.8);
          continue;
        }
        if (nt === EL.GAS || nt === EL.H2 || nt === EL.OIL || nt === EL.DUST) {
          this.type[ni] = EL.FIRE;
          this.life[ni] = 35;
          this.temp[ni] = 980;
          continue;
        }
        if (nt === EL.FWRK) {
          this.vy[ni] = -3.4;
          this.life[ni] = 24;
          continue;
        }
        if (nt === EL.HEAT) {
          this.temp[ni] = Math.min(2500, this.temp[ni] + 350);
          continue;
        }
        if (nt === EL.COOL) {
          this.temp[ni] = Math.max(-260, this.temp[ni] - 80);
          continue;
        }
        if (nt === EL.FAN) {
          this.addAirForce(nx, ny - 4, 0, -8, 4, 3);
          continue;
        }

        // Semiconductor & conductor rules
        if (nt === EL.INST) {
          this.sparkInstantWire(nx, ny);
          continue;
        }
        if (nt === EL.SWCH) {
          if (orig === EL.PSCN) {
            this.life[ni] = 10; // Turn ON
          } else if (orig === EL.NSCN) {
            this.life[ni] = 0; // Turn OFF
          } else if (this.life[ni] >= 10) {
            this.ctype[ni] = EL.SWCH;
            this.type[ni] = EL.SPRK;
            this.life[ni] = 4;
            this.updated[ni] = 1;
          }
          continue;
        }

        if (orig === EL.NSCN && nt === EL.PSCN) {
          // Diode blocks reverse current
          continue;
        }

        const nEl = ELEMENTS[nt];
        if (nEl.electric && nt !== EL.BTRY && this.life[ni] <= 0) {
          this.ctype[ni] = nt;
          this.type[ni] = EL.SPRK;
          this.life[ni] = 4;
          this.temp[ni] += 1.5;
          this.updated[ni] = 1;
        }
      }
      this.emitEvent('spark', 0.2);
    }

    this.life[i]--;
    if (this.life[i] <= 0) {
      if (orig === EL.EMPT) {
        this.type[i] = EL.EMPT;
        this.particleCount--;
      } else {
        this.type[i] = orig;
        this.ctype[i] = 0;
        // Keep SWCH ON after spark passes through
        this.life[i] = orig === EL.SWCH ? 10 : 0;
      }
    }
  }

  stepLightning(x, y, i) {
    this.life[i]--;
    this.temp[i] = 3500;
    this.addAirForce(x, y, (Math.random() - 0.5) * 4, 2, 3.5, 2);

    if (this.life[i] <= 0) {
      this.type[i] = EL.EMPT;
      this.particleCount--;
      return;
    }

    const dx = ((Math.random() * 3) | 0) - 1;
    const nx = this.resolveX(x + dx);
    const ny = y + 1;
    if (!this.inBounds(nx, ny)) {
      this.type[i] = EL.FIRE;
      this.life[i] = 12;
      return;
    }

    const ni = ny * this.width + nx;
    const nt = this.type[ni];
    if (nt === EL.EMPT) {
      // Leave short glowing trail
      this.type[i] = EL.PLSM;
      this.life[i] = 6;
      this.setCell(nx, ny, EL.THDR, { life: this.life[i] });
      this.updated[ni] = 1;
      // Occasional branch
      if (Math.random() < 0.09) {
        const bx = this.resolveX(x + (Math.random() < 0.5 ? -1 : 1));
        if (this.inBounds(bx, ny) && this.type[ny * this.width + bx] === EL.EMPT) {
          this.setCell(bx, ny, EL.THDR, { life: Math.max(4, this.life[i] - 10) });
        }
      }
    } else if (ELEMENTS[nt].electric && nt !== EL.SPRK) {
      this.ctype[ni] = nt;
      this.type[ni] = EL.SPRK;
      this.life[ni] = 4;
      this.type[i] = EL.PLSM;
      this.life[i] = 8;
      this.emitEvent('spark', 0.8);
    } else if (nt === EL.C4 || nt === EL.NITR || nt === EL.GUNP || nt === EL.BOMB) {
      this.explode(nx, ny, 12, 1.4, 1800, 0.75);
      this.type[i] = EL.EMPT;
      this.particleCount--;
    } else {
      this.explode(x, y, 4, 0.5, 1600, 0.7);
    }
  }

  stepRocket(x, y, i) {
    this.life[i]--;
    const vx = this.vx[i] + (Math.random() - 0.5) * 0.12;
    const vy = Math.max(-3.6, this.vy[i] - 0.18);
    this.vx[i] = vx;
    this.vy[i] = vy;

    // Exhaust
    if (this.inBounds(x, y + 1) && this.type[(y + 1) * this.width + x] === EL.EMPT) {
      this.setCell(x, y + 1, Math.random() < 0.7 ? EL.FIRE : EL.SMKE);
    }
    this.addAirForce(x, y, 0, 2.5, 0.8, 1);

    const nx = this.resolveX(Math.round(x + vx));
    const ny = Math.round(y + vy);
    if (!this.inBounds(nx, ny) || this.life[i] <= 0) {
      this.explode(x, y, 10, 1.25, 1400, 0.7);
      return;
    }

    const ni = ny * this.width + nx;
    const nt = this.type[ni];
    if (nt === EL.EMPT || ELEMENTS[nt].state === STATE.GAS) {
      this.swapCells(i, ni);
    } else {
      this.explode(x, y, 10, 1.25, 1400, 0.7);
    }
  }

  stepFirework(x, y, i) {
    if (this.life[i] > 0) {
      this.life[i]--;
      // Leave tiny spark trail
      if (Math.random() < 0.35 && this.inBounds(x, y + 1) && this.type[(y + 1) * this.width + x] === EL.EMPT) {
        this.setCell(x, y + 1, EL.FIRE, { life: 12 });
      }
      if (this.life[i] <= 0) {
        // Burst into colorful radial ring!
        const hue = this.ctype[i] || (1 + ((Math.random() * 6) | 0));
        this.emitEvent('explosion', 0.35);
        this.addAirForce(x, y, 0, 0, 4, 2);
        const burstCount = 26;
        for (let k = 0; k < burstCount; k++) {
          const ang = (k / burstCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
          const spd = 1.6 + Math.random() * 2.1;
          const sx = this.resolveX(Math.round(x + Math.cos(ang) * 2));
          const sy = Math.round(y + Math.sin(ang) * 2);
          if (this.inBounds(sx, sy) && this.type[sy * this.width + sx] === EL.EMPT) {
            this.setCell(sx, sy, EL.FIRE, {
              life: 24 + ((Math.random() * 18) | 0),
              ctype: hue,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
            });
          }
        }
        this.type[i] = EL.PLSM;
        this.life[i] = 8;
        return;
      }
    }
  }

  stepNeutron(x, y, i) {
    this.life[i]--;
    if (this.life[i] <= 0) {
      this.type[i] = EL.EMPT;
      this.particleCount--;
      return;
    }

    const nx = this.resolveX(Math.round(x + this.vx[i]));
    const ny = Math.round(y + this.vy[i]);
    if (!this.inBounds(nx, ny)) {
      if (this.settings.edgeMode === 'void') {
        this.type[i] = EL.EMPT;
        this.particleCount--;
      } else {
        this.vx[i] = -this.vx[i];
        this.vy[i] = -this.vy[i];
      }
      return;
    }

    const ni = ny * this.width + nx;
    const nt = this.type[ni];

    if (nt === EL.PLUT) {
      // Nuclear fission!
      this.explode(nx, ny, 9, 1.35, 3200, 0.45);
      for (let k = 0; k < 3; k++) {
        const bx = this.resolveX(nx + (((Math.random() * 5) | 0) - 2));
        const by = ny + (((Math.random() * 5) | 0) - 2);
        if (this.inBounds(bx, by) && this.type[by * this.width + bx] === EL.EMPT) {
          this.setCell(bx, by, EL.NEUT);
        }
      }
      return;
    }

    if (nt === EL.URAN) {
      this.temp[ni] += 95;
      if (Math.random() < 0.25) {
        this.vx[i] = -this.vx[i];
        this.vy[i] = -this.vy[i];
        return;
      }
    }

    if (nt === EL.WATR || nt === EL.SLTW) {
      this.temp[ni] += 25;
      this.vx[i] *= 0.82;
      this.vy[i] *= 0.82;
    }

    if (nt === EL.EMPT) {
      this.swapCells(i, ni);
    } else if (nt === EL.WALL || nt === EL.DMND) {
      this.vx[i] = -this.vx[i];
      this.vy[i] = -this.vy[i];
    } else {
      // Penetrates matter with slight deflection
      this.vx[i] += (Math.random() - 0.5) * 0.4;
      this.vy[i] += (Math.random() - 0.5) * 0.4;
      this.temp[ni] += 12;
      this.swapCells(i, ni);
    }
  }

  stepPhoton(x, y, i) {
    this.life[i]--;
    if (this.life[i] <= 0) {
      this.type[i] = EL.EMPT;
      this.particleCount--;
      return;
    }

    const nx = this.resolveX(Math.round(x + this.vx[i]));
    const ny = Math.round(y + this.vy[i]);
    if (!this.inBounds(nx, ny)) {
      if (this.settings.edgeMode === 'void') {
        this.type[i] = EL.EMPT;
        this.particleCount--;
      } else {
        this.vx[i] = -this.vx[i];
        this.vy[i] = -this.vy[i];
      }
      return;
    }

    const ni = ny * this.width + nx;
    const nt = this.type[ni];
    const nEl = ELEMENTS[nt];

    if (nt === EL.EMPT || nEl.transparent || nEl.state === STATE.GAS) {
      if (nt === EL.GLAS || nt === EL.BGLA) {
        this.ctype[i] = 1 + ((Math.random() * 5) | 0);
      }
      this.swapCells(i, ni);
    } else if (nEl.reflective) {
      if (Math.random() < 0.5) this.vx[i] = -this.vx[i];
      else this.vy[i] = -this.vy[i];
    } else if (nt === EL.PSCN) {
      this.ctype[ni] = EL.PSCN;
      this.type[ni] = EL.SPRK;
      this.life[ni] = 4;
      this.type[i] = EL.EMPT;
      this.particleCount--;
    } else {
      this.temp[ni] += 8;
      this.type[i] = EL.EMPT;
      this.particleCount--;
    }
  }

  stepFire(x, y, i) {
    this.life[i]--;
    this.temp[i] = Math.max(this.temp[i], 680);

    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      const nEl = ELEMENTS[nt];

      if (nt === EL.WATR || nt === EL.SLTW || nt === EL.CO2 || nt === EL.LN2) {
        this.type[i] = nt === EL.WATR ? EL.STEA : EL.SMKE;
        this.life[i] = 45;
        if (nt === EL.WATR && Math.random() < 0.35) {
          this.type[ni] = EL.STEA;
        }
        return;
      }

      if (nEl.flammability > 0 && Math.random() < nEl.flammability * 0.18) {
        if (nt === EL.C4) {
          this.explode(nx, ny, 16, 1.8, 2200, 0.75);
          return;
        }
        if (nt === EL.NITR) {
          this.explode(nx, ny, 11, 1.4, 1700, 0.7);
          return;
        }
        if (nt === EL.GUNP) {
          this.explode(nx, ny, 6, 0.9, 1100, 0.8);
          return;
        }
        if (nt === EL.H2 || nt === EL.GAS) {
          this.explode(nx, ny, nt === EL.H2 ? 8 : 5, 0.95, 1300, 0.85);
          return;
        }
        if (nt === EL.WOOD || nt === EL.COAL) {
          if (Math.random() < 0.08) {
            this.type[ni] = Math.random() < 0.4 ? EL.ASH : EL.FIRE;
            this.life[ni] = 48;
            this.temp[ni] = 900;
          }
        } else {
          this.type[ni] = EL.FIRE;
          this.life[ni] = 32 + ((Math.random() * 25) | 0);
          this.temp[ni] = 900;
        }
      }
    }

    if (this.life[i] <= 0) {
      if (Math.random() < 0.35) {
        this.type[i] = EL.SMKE;
        this.life[i] = 65 + ((Math.random() * 55) | 0);
      } else {
        this.type[i] = EL.EMPT;
        this.particleCount--;
      }
    }
  }

  stepPlasma(x, y, i) {
    this.life[i]--;
    this.temp[i] = Math.max(this.temp[i], 3800);
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      this.temp[ni] = Math.min(8000, this.temp[ni] + 450);
    }
    if (this.life[i] <= 0) {
      this.type[i] = EL.FIRE;
      this.life[i] = 18;
    }
  }

  stepBubble(x, y, i) {
    this.life[i]--;
    if (this.life[i] <= 0 || this.temp[i] > 80) {
      this.type[i] = EL.EMPT;
      this.particleCount--;
      return;
    }
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const nt = this.type[ny * this.width + nx];
      if (nt !== EL.EMPT && nt !== EL.BUBB && nt !== EL.SOAP && nt !== EL.WATR) {
        if (Math.random() < 0.18) {
          this.type[i] = EL.EMPT;
          this.particleCount--;
          return;
        }
      }
    }
  }

  stepLava(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.WATR || nt === EL.SLTW) {
        this.type[i] = EL.STNE;
        this.temp[i] = 350;
        this.type[ni] = EL.STEA;
        this.temp[ni] = 140;
        return;
      }
      if (nt === EL.ICE || nt === EL.SNOW) {
        this.type[ni] = EL.WATR;
        this.temp[i] -= 180;
      }
    }
  }

  stepWater(x, y, i, selfType) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];

      if (selfType === EL.WATR && nt === EL.SALT && Math.random() < 0.12) {
        this.type[i] = EL.SLTW;
        this.type[ni] = EL.EMPT;
        this.particleCount--;
        return;
      }
      if (nt === EL.IRON && Math.random() < 0.004) {
        this.type[ni] = EL.BRMT;
      }
      if (nt === EL.ACID && Math.random() < 0.05) {
        this.type[ni] = EL.WATR;
        this.temp[i] += 15;
      }
    }
  }

  stepAcid(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.EMPT || ELEMENTS[nt].acidResist) continue;

      if (Math.random() < 0.16) {
        this.emitEvent('acid', 0.15);
        this.type[ni] = Math.random() < 0.45 ? EL.H2 : EL.EMPT;
        if (this.type[ni] === EL.EMPT) this.particleCount--;
        this.temp[i] += 18;
        if (Math.random() < 0.45) {
          this.type[i] = EL.SMKE;
          this.life[i] = 28;
          return;
        }
      }
    }
  }

  stepLN2(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      this.temp[ni] = Math.max(-210, this.temp[ni] - 35);
    }
  }

  stepSoap(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.VIRS) {
        this.type[ni] = EL.WATR;
      } else if (nt === EL.OIL && Math.random() < 0.08) {
        this.type[ni] = EL.BUBB;
        this.life[ni] = 160;
      } else if (nt === EL.WATR && Math.random() < 0.015) {
        if (this.inBounds(x, y - 1) && this.type[(y - 1) * this.width + x] === EL.EMPT) {
          this.setCell(x, y - 1, EL.BUBB);
        }
      }
    }
  }

  stepSponge(x, y, i) {
    if (this.temp[i] > 90 || (this.settings.pressureEnabled && Math.abs(this.airPress[(y >> 2) * this.aw + (x >> 2)]) > 2.4)) {
      if (this.life[i] > 0) {
        for (let d = 0; d < 4; d++) {
          const nx = this.resolveX(x + DX4[d]);
          const ny = y + DY4[d];
          if (this.inBounds(nx, ny) && this.type[ny * this.width + nx] === EL.EMPT) {
            this.setCell(nx, ny, this.temp[i] > 100 ? EL.STEA : EL.WATR);
            this.life[i]--;
            break;
          }
        }
      }
      return;
    }

    if (this.life[i] < 6) {
      for (let d = 0; d < 4; d++) {
        const nx = this.resolveX(x + DX4[d]);
        const ny = y + DY4[d];
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * this.width + nx;
        const nt = this.type[ni];
        if (nt === EL.WATR || nt === EL.SLTW) {
          this.type[ni] = EL.EMPT;
          this.particleCount--;
          this.life[i]++;
          break;
        }
      }
    }
  }

  stepSeed(x, y, i, bioRate) {
    if (Math.random() > 0.14 * bioRate) return;
    for (let d = 0; d < 8; d++) {
      const nx = this.resolveX(x + DX8[d]);
      const ny = y + DY8[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      if (this.type[ni] === EL.WATR) {
        this.type[ni] = EL.EMPT;
        this.particleCount--;
        this.type[i] = EL.PLNT;
        this.life[i] = 16; // Growth energy
        this.ctype[i] = 0;
        return;
      }
    }
  }

  stepPlant(x, y, i, bioRate) {
    // Drink adjacent water to gain growth energy
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      if (this.type[ni] === EL.WATR && this.life[i] < 20) {
        this.type[ni] = EL.EMPT;
        this.particleCount--;
        this.life[i] += 8;
      }
    }

    if (this.life[i] > 0 && Math.random() < 0.08 * bioRate) {
      const dx = ((Math.random() * 3) | 0) - 1;
      const gx = this.resolveX(x + dx);
      const gy = y - 1;
      if (this.inBounds(gx, gy) && this.type[gy * this.width + gx] === EL.EMPT) {
        const isFlower = this.life[i] <= 2 && Math.random() < 0.45;
        this.setCell(gx, gy, EL.PLNT, {
          life: isFlower ? 0 : this.life[i] - 1,
          ctype: isFlower ? 1 + ((Math.random() * 5) | 0) : 0,
        });
        this.life[i] = Math.max(0, this.life[i] - 2);
      }
    }
  }

  stepFungus(x, y, i, bioRate) {
    if (Math.random() > 0.045 * bioRate) return;
    const d = (Math.random() * 8) | 0;
    const nx = this.resolveX(x + DX8[d]);
    const ny = y + DY8[d];
    if (!this.inBounds(nx, ny)) return;
    const ni = ny * this.width + nx;
    const nt = this.type[ni];
    if (nt === EL.WOOD || nt === EL.PLNT || nt === EL.SEED || nt === EL.FLSH) {
      this.type[ni] = EL.FUNG;
      this.ctype[ni] = 1 + ((Math.random() * 3) | 0);
    } else if (nt === EL.EMPT && Math.random() < 0.12) {
      this.setCell(nx, ny, EL.FUNG, { ctype: 1 });
    }
  }

  stepMite(x, y, i, bioRate) {
    // Mites crawl, seek organic food, climb, and multiply
    const dir = (this.ctype[i] & 1) ? 1 : -1;
    let moved = false;

    for (let d = 0; d < 8; d++) {
      const nx = this.resolveX(x + DX8[d]);
      const ny = y + DY8[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];

      if (nt === EL.FIRE || nt === EL.ACID || nt === EL.LAVA || nt === EL.LN2) {
        this.type[i] = EL.EMPT;
        this.particleCount--;
        return;
      }

      if (nt === EL.WOOD || nt === EL.PLNT || nt === EL.SEED || nt === EL.FUNG || nt === EL.HONY || nt === EL.FLSH) {
        if (Math.random() < 0.25 * bioRate) {
          this.type[ni] = Math.random() < 0.3 ? EL.MITE : EL.EMPT;
          if (this.type[ni] === EL.EMPT) this.particleCount--;
          return;
        }
      }
    }

    // Walk or climb
    if (Math.random() < 0.65) {
      const nx = this.resolveX(x + dir);
      const ny = y - (Math.random() < 0.35 ? 1 : 0);
      if (this.inBounds(nx, ny) && this.type[ny * this.width + nx] === EL.EMPT) {
        this.swapCells(i, ny * this.width + nx);
        moved = true;
      } else {
        this.ctype[i] ^= 1;
      }
    }

    if (!moved) {
      this.movePowder(x, y, i, ELEMENTS[EL.MITE]);
    }
  }

  stepYeast(x, y, i, bioRate) {
    if (Math.random() > 0.08 * bioRate) return;
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.HONY || (nt === EL.WATR && Math.random() < 0.3)) {
        this.type[ni] = Math.random() < 0.5 ? EL.YEST : EL.CO2;
        this.temp[i] += 2;
        return;
      }
    }
  }

  stepVirus(x, y, i, bioRate) {
    this.life[i]--;
    if (this.life[i] <= 0) {
      this.type[i] = EL.EMPT;
      this.particleCount--;
      return;
    }
    if (Math.random() > 0.08 * bioRate) return;
    const d = (Math.random() * 4) | 0;
    const nx = this.resolveX(x + DX4[d]);
    const ny = y + DY4[d];
    if (!this.inBounds(nx, ny)) return;
    const ni = ny * this.width + nx;
    const nt = this.type[ni];
    if (
      nt !== EL.EMPT &&
      nt !== EL.VIRS &&
      nt !== EL.SOAP &&
      nt !== EL.WALL &&
      nt !== EL.DMND &&
      nt !== EL.GLAS &&
      nt !== EL.VOID &&
      nt !== EL.CLNE
    ) {
      this.type[ni] = EL.VIRS;
      this.life[ni] = 320;
    }
  }

  stepCO2(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      if (this.type[ni] === EL.FIRE) {
        this.type[ni] = EL.SMKE;
        this.life[ni] = 35;
      }
    }
  }

  stepO2(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.FIRE) {
        this.temp[ni] = Math.min(2000, this.temp[ni] + 150);
        this.life[ni] = Math.min(90, this.life[ni] + 12);
      } else if (nt === EL.H2 && this.temp[i] > 280) {
        this.explode(x, y, 9, 1.25, 1600, 0.7);
        return;
      }
    }
  }

  // --- Serialization (JSON Save / Stamps) ---
  exportRegion(x0 = 0, y0 = 0, w = this.width, h = this.height) {
    const cells = [];
    for (let y = 0; y < h; y++) {
      const sy = y0 + y;
      if (sy < 0 || sy >= this.height) continue;
      for (let x = 0; x < w; x++) {
        const sx = x0 + x;
        if (sx < 0 || sx >= this.width) continue;
        const i = sy * this.width + sx;
        const t = this.type[i];
        if (t !== EL.EMPT) {
          cells.push([x, y, t, Math.round(this.temp[i]), this.life[i], this.ctype[i]]);
        }
      }
    }
    return {
      format: 'powderforge-v1',
      width: w,
      height: h,
      cells,
    };
  }

  importRegion(data, ox = 0, oy = 0, { clear = false, rotate = 0, flipH = false } = {}) {
    if (!data || data.format !== 'powderforge-v1' || !Array.isArray(data.cells)) return false;
    if (clear) this.clear();
    const rw = data.width || this.width;
    const rh = data.height || this.height;

    for (const [cx, cy, t, temp, life, ctype] of data.cells) {
      if (t <= 0 || t >= ELEMENTS.length) continue;
      let rx = flipH ? rw - 1 - cx : cx;
      let ry = cy;

      if (rotate === 90) {
        const tmp = rx;
        rx = rh - 1 - ry;
        ry = tmp;
      } else if (rotate === 180) {
        rx = rw - 1 - rx;
        ry = rh - 1 - ry;
      } else if (rotate === 270) {
        const tmp = rx;
        rx = ry;
        ry = rw - 1 - tmp;
      }

      const px = ox + rx;
      const py = oy + ry;
      if (!this.inBounds(px, py)) continue;
      this.setCell(px, py, t, { temp, life, ctype });
    }
    return true;
  }
}
