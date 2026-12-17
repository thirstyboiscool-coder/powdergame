import { EL, ELEMENTS, STATE } from './elements.js?v=5.8';

const DX4 = [0, 1, 0, -1];
const DY4 = [-1, 0, 1, 0];
const DX8 = [-1, 0, 1, -1, 1, -1, 0, 1];
const DY8 = [-1, -1, -1, 0, 0, 1, 1, 1];

const MAX_RAD_RAYS = 1500;
const MAX_SHOCKWAVES = 24;

const LIQ_WEIGHT = new Uint8Array(ELEMENTS.length);
for (let id = 0; id < ELEMENTS.length; id++) {
  const e = ELEMENTS[id];
  if (e && e.state === STATE.LIQUID) {
    LIQ_WEIGHT[id] = Math.max(1, (e.density / 16) | 0);
  }
}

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
      radiationEnabled: true,
      showRadiation: false,
      explosionPower: 1.0,
      bioGrowthRate: 1.0,
    };

    this.undoStack = [];
    this.redoStack = [];
    this.maxHistory = 20;
    this.onEvent = null;
    this.rng = 0x9e3779b9;
    this._gx = 0;
    this._gy = 0.25;

    // Iconic Cherenkov blue flash state when criticality occurs
    this.blueFlash = 0;
    this.flashX = 0;
    this.flashY = 0;
    this.visualVersion = 1;
    this.airDirty = false;
    this.heatDirty = false;
    this.radFieldDirty = false;
    this.hasActiveChunks = false;

    this.resize(width, height);
  }

  rand() {
    let x = this.rng;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x >>> 0;
    return this.rng;
  }

  randFloat() {
    return (this.rand() & 0xffffff) * 5.960464477539063e-8;
  }

  randInt(max) {
    return (this.randFloat() * max) | 0;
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
    this.radCharge = new Uint8Array(this.size);
    this.liqFall = new Float32Array(this.size);
    this.liqVx = new Float32Array(this.size);
    this.liqHead = new Uint16Array(this.size);
    this.updated = new Uint8Array(this.size);

    // Preallocated BFS scratch buffers for instant wire propagation
    this.bfsQueue = new Int32Array(2600);
    this.bfsMark = new Uint8Array(this.size);

    // Coarse 4x4 air, pressure & local radiation density field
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
    this.radField = new Float32Array(this.asize);

    // Discrete bouncing radiation ray pool (zero-allocation, invisible unless toggled)
    this.radCount = 0;
    this.radX = new Float32Array(MAX_RAD_RAYS);
    this.radY = new Float32Array(MAX_RAD_RAYS);
    this.radVx = new Float32Array(MAX_RAD_RAYS);
    this.radVy = new Float32Array(MAX_RAD_RAYS);
    this.radEnergy = new Float32Array(MAX_RAD_RAYS);
    this.radLife = new Int16Array(MAX_RAD_RAYS);
    this.radColor = new Uint8Array(MAX_RAD_RAYS);

    // Expanding blast shockwave ring pool
    this.swCount = 0;
    this.swX = new Float32Array(MAX_SHOCKWAVES);
    this.swY = new Float32Array(MAX_SHOCKWAVES);
    this.swR = new Float32Array(MAX_SHOCKWAVES);
    this.swMaxR = new Float32Array(MAX_SHOCKWAVES);
    this.swAlpha = new Float32Array(MAX_SHOCKWAVES);
    this.swKind = new Uint8Array(MAX_SHOCKWAVES);

    // Active 8x8 dirty chunk tracking
    this.cw = Math.ceil(width / 8);
    this.ch = Math.ceil(height / 8);
    this.csize = this.cw * this.ch;
    this.chunkActive = new Uint8Array(this.csize);
    this.chunkNext = new Uint8Array(this.csize);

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
    this.radCharge.fill(0);
    this.liqFall.fill(0);
    this.liqVx.fill(0);
    this.liqHead.fill(0);
    this.updated.fill(0);
    this.airVx.fill(0);
    this.airVy.fill(0);
    this.airPress.fill(0);
    this.radField.fill(0);
    this.radCount = 0;
    this.swCount = 0;
    this.blueFlash = 0;
    this.chunkActive.fill(0);
    this.chunkNext.fill(0);
    this.particleCount = 0;
    this.airDirty = false;
    this.heatDirty = false;
    this.radFieldDirty = false;
    this.hasActiveChunks = false;
    this.visualVersion++;
  }

  markChunk(x, y) {
    this.hasActiveChunks = true;
    const cx = x >> 3;
    const cy = y >> 3;
    const x0 = cx > 0 ? cx - 1 : 0;
    const x1 = cx < this.cw - 1 ? cx + 1 : this.cw - 1;
    const y0 = cy > 0 ? cy - 1 : 0;
    const y1 = cy < this.ch - 1 ? cy + 1 : this.ch - 1;
    for (let yy = y0; yy <= y1; yy++) {
      const row = yy * this.cw;
      for (let xx = x0; xx <= x1; xx++) {
        this.chunkNext[row + xx] = 1;
        this.chunkActive[row + xx] = 1;
      }
    }
  }

  markAllChunks() {
    this.chunkActive.fill(1);
    this.chunkNext.fill(1);
    this.hasActiveChunks = true;
    this.airDirty = true;
    this.heatDirty = true;
    this.visualVersion++;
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
      radCharge: new Uint8Array(this.radCharge),
      liqFall: new Float32Array(this.liqFall),
      liqVx: new Float32Array(this.liqVx),
      liqHead: new Uint16Array(this.liqHead),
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
    if (snap.radCharge) this.radCharge.set(snap.radCharge);
    else this.radCharge.fill(0);
    if (snap.liqFall) this.liqFall.set(snap.liqFall);
    else this.liqFall.fill(0);
    if (snap.liqVx) this.liqVx.set(snap.liqVx);
    else this.liqVx.fill(0);
    if (snap.liqHead) this.liqHead.set(snap.liqHead);
    else this.liqHead.fill(0);
    this.radCount = 0;
    this.radField.fill(0);
    this.markAllChunks();
    this.recountParticles();
    return true;
  }

  undo() {
    if (this.undoStack.length === 0) return false;
    this.redoStack.push(this.captureSnapshot());
    return this.restoreSnapshot(this.undoStack.pop());
  }

  redo() {
    if (this.redoStack.length === 0) return false;
    this.undoStack.push(this.captureSnapshot());
    return this.restoreSnapshot(this.redoStack.pop());
  }

  recountParticles() {
    let count = 0;
    for (let i = 0; i < this.size; i++) {
      if (this.type[i] !== EL.EMPT) count++;
    }
    this.particleCount = count;
    return count;
  }

  // --- Radiation Ray Emitter & Field ---
  getRadAt(x, y) {
    const ax = Math.max(0, Math.min(this.aw - 1, x >> 2));
    const ay = Math.max(0, Math.min(this.ah - 1, y >> 2));
    return this.radField[ay * this.aw + ax];
  }

  spawnShockwave(cx, cy, maxR = 24, kind = 0) {
    let slot = this.swCount;
    if (slot >= MAX_SHOCKWAVES) {
      slot = this.randInt(MAX_SHOCKWAVES);
    } else {
      this.swCount++;
    }
    this.swX[slot] = cx + 0.5;
    this.swY[slot] = cy + 0.5;
    this.swR[slot] = 2;
    this.swMaxR[slot] = Math.max(8, maxR);
    this.swAlpha[slot] = 1.0;
    this.swKind[slot] = kind;
    this.visualVersion++;
  }

  stepShockwaves() {
    if (this.swCount === 0) return;
    let write = 0;
    for (let s = 0; s < this.swCount; s++) {
      const r = this.swR[s] + Math.max(1.2, (this.swMaxR[s] - this.swR[s]) * 0.16);
      const alpha = Math.max(0, 1 - r / this.swMaxR[s]);
      if (alpha <= 0.03 || r >= this.swMaxR[s]) continue;
      this.swX[write] = this.swX[s];
      this.swY[write] = this.swY[s];
      this.swR[write] = r;
      this.swMaxR[write] = this.swMaxR[s];
      this.swAlpha[write] = alpha;
      this.swKind[write] = this.swKind[s];
      write++;
    }
    this.swCount = write;
    this.visualVersion++;
  }

  spawnRadiationRay(x, y, energy = 1.0, life = 75, vx = null, vy = null, color = 0) {
    if (this.settings.radiationEnabled === false && color === 0) return;
    this.radFieldDirty = true;
    this.visualVersion++;
    if (this.radCount >= MAX_RAD_RAYS) {
      const slot = this.randInt(MAX_RAD_RAYS);
      this.setRay(slot, x, y, energy, life, vx, vy, color);
      return;
    }
    this.setRay(this.radCount++, x, y, energy, life, vx, vy, color);
  }

  setRay(slot, x, y, energy, life, vx, vy, color = 0) {
    if (vx === null || vy === null) {
      const ang = this.randFloat() * Math.PI * 2;
      const spd = 2.4 + this.randFloat() * 1.1;
      vx = Math.cos(ang) * spd;
      vy = Math.sin(ang) * spd;
    }
    this.radX[slot] = x + 0.5;
    this.radY[slot] = y + 0.5;
    this.radVx[slot] = vx;
    this.radVy[slot] = vy;
    this.radEnergy[slot] = energy;
    this.radLife[slot] = life;
    this.radColor[slot] = color;
  }

  emitRadiationBurst(cx, cy, count = 24, energy = 2.0, life = 90, color = 0) {
    for (let k = 0; k < count; k++) {
      const ang = (k / count) * Math.PI * 2 + (this.randFloat() - 0.5) * 0.15;
      const spd = 2.6 + this.randFloat() * 1.2;
      const c = color === -1 ? 1 + (k % 6) : color;
      this.spawnRadiationRay(cx, cy, energy, life, Math.cos(ang) * spd, Math.sin(ang) * spd, c);
    }
  }

  // --- Cell manipulation ---
  setCell(x, y, elemId, opts = {}) {
    x = x | 0;
    y = y | 0;
    if (this.settings.edgeMode === 'wrap') x = this.wrapX(x);
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return false;

    const i = y * this.width + x;
    const el = ELEMENTS[elemId];
    if (!el || el.state === STATE.TOOL) return false;

    this.markChunk(x, y);
    this.heatDirty = true;
    this.visualVersion++;

    const prev = this.type[i];
    if (elemId === EL.EMPT) {
      this.type[i] = EL.EMPT;
      this.temp[i] = this.settings.ambientTemp ?? 22;
      this.life[i] = 0;
      this.ctype[i] = 0;
      this.vx[i] = 0;
      this.vy[i] = 0;
      this.liqFall[i] = 0;
      this.liqVx[i] = 0;
      this.liqHead[i] = 0;
      if (prev !== EL.EMPT) this.particleCount--;
      return true;
    }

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
    this.colorVar[i] = this.rand() & 255;
    this.radCharge[i] = opts.radCharge !== undefined ? opts.radCharge : 0;
    this.liqFall[i] = opts.liqFall !== undefined ? opts.liqFall : 0;
    this.liqVx[i] = opts.liqVx !== undefined ? opts.liqVx : 0;
    this.liqHead[i] = 0;

    if (opts.life !== undefined) {
      this.life[i] = opts.life;
    } else if (elemId === EL.FIRE) {
      this.life[i] = 28 + this.randInt(34);
    } else if (elemId === EL.SMKE) {
      this.life[i] = 95 + this.randInt(85);
    } else if (elemId === EL.PLSM) {
      this.life[i] = 20 + this.randInt(25);
    } else if (elemId === EL.BUBB) {
      this.life[i] = 180 + this.randInt(220);
    } else if (elemId === EL.FWRK) {
      this.life[i] = 28 + this.randInt(24);
      this.ctype[i] = 1 + this.randInt(6);
      this.vy[i] = -2.8 - this.randFloat() * 1.4;
      this.vx[i] = (this.randFloat() - 0.5) * 0.9;
    } else if (elemId === EL.RCKT) {
      this.life[i] = 120;
      this.vy[i] = -1.6;
      this.vx[i] = (this.randFloat() - 0.5) * 0.3;
    } else if (elemId === EL.NEUT) {
      const ang = this.randFloat() * Math.PI * 2;
      const spd = 2.2 + this.randFloat() * 1.4;
      this.vx[i] = Math.cos(ang) * spd;
      this.vy[i] = Math.sin(ang) * spd;
      this.life[i] = 140 + this.randInt(120);
    } else if (elemId === EL.PHOT) {
      const ang = this.randFloat() * Math.PI * 2;
      this.vx[i] = Math.cos(ang) * 3.0;
      this.vy[i] = Math.sin(ang) * 3.0;
      this.life[i] = 160;
    } else if (elemId === EL.THDR) {
      this.life[i] = 45;
      this.vx[i] = (this.randFloat() - 0.5) * 1.2;
      this.vy[i] = 2.8;
    } else if (elemId === EL.BTRY) {
      this.life[i] = 1;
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

    const rc = this.radCharge[i1];
    this.radCharge[i1] = this.radCharge[i2];
    this.radCharge[i2] = rc;

    const lfFall = this.liqFall[i1];
    this.liqFall[i1] = this.liqFall[i2];
    this.liqFall[i2] = lfFall;

    const lVx = this.liqVx[i1];
    this.liqVx[i1] = this.liqVx[i2];
    this.liqVx[i2] = lVx;

    const lHd = this.liqHead[i1];
    this.liqHead[i1] = this.liqHead[i2];
    this.liqHead[i2] = lHd;

    const u = this.updated[i1];
    this.updated[i1] = this.updated[i2];
    this.updated[i2] = u;
  }

  clearLiquidState(i) {
    this.liqFall[i] = 0;
    this.liqVx[i] = 0;
    this.liqHead[i] = 0;
  }

  convertCell(i, newType) {
    const prevEl = ELEMENTS[this.type[i]];
    const nextEl = ELEMENTS[newType];
    const wasLiquid = prevEl && prevEl.state === STATE.LIQUID;
    const isLiquid = nextEl && nextEl.state === STATE.LIQUID;
    this.type[i] = newType;
    if (isLiquid) {
      if (!wasLiquid) {
        this.liqFall[i] = 0;
        this.liqVx[i] = 0;
        this.liqHead[i] = 0;
      }
    } else if (wasLiquid) {
      this.liqFall[i] = 0;
      this.liqVx[i] = 0;
      this.liqHead[i] = 0;
    }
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
    this.airDirty = true;
    this.visualVersion++;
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
  explode(cx, cy, radius, power = 1.0, heat = 1200, fireChance = 0.55, shockKind = 0) {
    this.airDirty = true;
    this.heatDirty = true;
    this.visualVersion++;
    const mult = this.settings.explosionPower ?? 1.0;
    const r = Math.max(2, Math.round(radius * Math.sqrt(mult)));
    const pScale = power * mult;
    this.emitEvent('explosion', Math.min(1, pScale * 0.4));
    this.spawnShockwave(cx, cy, r * 1.55 + 6, shockKind);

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
          this.airPress[ai] = Math.min(45, this.airPress[ai] + 12 * f);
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

        this.markChunk(x, y);
        const i = y * this.width + x;
        const t = this.type[i];
        const el = ELEMENTS[t];

        const falloff = 1 - d / (r + 0.5);
        this.temp[i] = Math.min(9000, this.temp[i] + heat * falloff);

        // Vibranium absorbs shock & heat from blasts
        if (t === EL.VIBR) {
          this.life[i] = Math.min(1000, this.life[i] + ((165 * pScale * falloff) | 0));
          continue;
        }

        if (el.blastResist) continue;

        if (t === EL.NITR || t === EL.GUNP || t === EL.C4 || t === EL.BOMB) {
          const isEnriched = this.radCharge[i] > 40;
          this.type[i] = EL.FIRE;
          this.life[i] = isEnriched ? 55 : 30;
          this.ctype[i] = isEnriched ? 1 + this.randInt(6) : 0;
          this.vx[i] = (dx / (d || 1)) * (isEnriched ? 4.4 : 3.2) * falloff;
          this.vy[i] = (dy / (d || 1)) * (isEnriched ? 4.4 : 3.2) * falloff;
          if (isEnriched && this.randFloat() < 0.35) {
            this.spawnRadiationRay(x, y, 2.0, 75, null, null, 4);
          }
          continue;
        }

        if (d < r * 0.68) {
          if (t === EL.METL || t === EL.IRON || t === EL.COPP) {
            if (this.randFloat() < (pScale > 2.2 ? 0.72 : 0.48) * falloff) {
              this.type[i] = pScale > 2.5 && this.randFloat() < 0.25 ? EL.LAVA : EL.BRMT;
              this.vx[i] = (dx / (d || 1)) * 3.8;
              this.vy[i] = (dy / (d || 1)) * 3.8 - 1.1;
            }
            continue;
          }
          if (t !== EL.EMPT) this.particleCount--;
          if (this.randFloat() < fireChance * falloff) {
            this.type[i] = this.randFloat() < 0.28 ? EL.PLSM : EL.FIRE;
            this.life[i] = 32 + this.randInt(34);
            if (shockKind === 2 || pScale >= 2.2) {
              this.ctype[i] = 1 + this.randInt(6);
            }
            this.particleCount++;
          } else {
            this.type[i] = this.randFloat() < 0.36 ? EL.SMKE : EL.EMPT;
            if (this.type[i] === EL.SMKE) {
              this.life[i] = 75 + this.randInt(55);
              this.particleCount++;
            }
          }
          this.vx[i] = (dx / (d || 1)) * 3.6 * falloff;
          this.vy[i] = (dy / (d || 1)) * 3.6 * falloff;
        } else if (t !== EL.EMPT && el.state !== STATE.SOLID) {
          this.vx[i] += (dx / (d || 1)) * 3.2 * falloff;
          this.vy[i] += (dy / (d || 1)) * 3.2 * falloff - 0.5;
        }
      }
    }
  }

  // --- Iconic Blue Flash Criticality Event ---
  triggerCriticality(cx, cy) {
    const ci = cy * this.width + cx;
    this.type[ci] = EL.PLSM;
    this.life[ci] = 40;
    this.temp[ci] = 6500;

    // Iconic Cherenkov Blue Flash!
    this.blueFlash = 1.0;
    this.flashX = cx;
    this.flashY = cy;

    // Devastating pressure, thermal blast, lethal radiation rays & neutrons
    this.explode(cx, cy, 16, 2.2, 3800, 0.55);
    this.emitRadiationBurst(cx, cy, 36, 3.2, 110);

    for (let k = 0; k < 10; k++) {
      const ang = (k / 10) * Math.PI * 2;
      const nx = this.resolveX(Math.round(cx + Math.cos(ang) * 2));
      const ny = Math.round(cy + Math.sin(ang) * 2);
      if (this.inBounds(nx, ny) && (this.type[ny * this.width + nx] === EL.EMPT || ELEMENTS[this.type[ny * this.width + nx]].state === STATE.GAS)) {
        this.setCell(nx, ny, EL.NEUT, { vx: Math.cos(ang) * 3.4, vy: Math.sin(ang) * 3.4 });
      }
    }

    // Supercharge any surrounding Vibranium casing
    for (let dy = -10; dy <= 10; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= this.height) continue;
      for (let dx = -10; dx <= 10; dx++) {
        const nx = this.resolveX(cx + dx);
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * this.width + nx;
        if (this.type[ni] === EL.VIBR) {
          this.life[ni] = Math.min(1000, this.life[ni] + 340);
        }
      }
    }
  }

  // --- Inside-Out Rainbow Cascade Vibranium Detonation ---
  detonateVibranium(cx, cy) {
    const ci = cy * this.width + cx;
    this.type[ci] = EL.PLSM;
    this.life[ci] = 55;
    this.temp[ci] = 7200;
    this.ctype[ci] = 1 + this.randInt(6);

    // Cherenkov flash + rainbow shockwave + devastating blast
    this.blueFlash = Math.max(this.blueFlash, 0.98);
    this.flashX = cx;
    this.flashY = cy;

    this.explode(cx, cy, 28, 3.4, 6200, 0.84, 2);
    // Bouncing rainbow rays (-1 => cycles 1..6) that ricochet inside remaining VIBR & supercharge it!
    this.emitRadiationBurst(cx, cy, 32, 3.2, 120, -1);

    const rays = 24;
    for (let k = 0; k < rays; k++) {
      const ang = (k / rays) * Math.PI * 2 + (this.randFloat() - 0.5) * 0.16;
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);
      const rx = this.resolveX(Math.round(cx + cos * 3));
      const ry = Math.round(cy + sin * 3);
      if (!this.inBounds(rx, ry)) continue;
      const ri = ry * this.width + rx;
      if (this.type[ri] === EL.EMPT || ELEMENTS[this.type[ri]].state === STATE.GAS) {
        const elem = k % 4 === 0 ? EL.NEUT : k % 2 === 0 ? EL.PHOT : EL.PLSM;
        this.setCell(rx, ry, elem, {
          vx: cos * 4.0,
          vy: sin * 4.0,
          life: 52 + this.randInt(34),
          ctype: 1 + (k % 6),
        });
      }
    }

    // Inside-out outer shell charge cascade (pushes remaining outer VIBR closer to rupture)
    for (let dy = -8; dy <= 8; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= this.height) continue;
      for (let dx = -8; dx <= 8; dx++) {
        const nx = this.resolveX(cx + dx);
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * this.width + nx;
        if (this.type[ni] === EL.VIBR) {
          this.life[ni] = Math.min(1000, this.life[ni] + 240);
        }
      }
    }
  }

  // --- Step Discrete Bouncing Radiation Rays ---
  stepRadiationRays() {
    if (this.blueFlash > 0) {
      this.blueFlash = Math.max(0, this.blueFlash - 0.065);
      this.visualVersion++;
    }

    if (this.radFieldDirty) {
      let anyField = false;
      for (let ai = 0; ai < this.asize; ai++) {
        const v = this.radField[ai];
        if (v > 0) {
          if (v < 0.05) {
            this.radField[ai] = 0;
          } else {
            this.radField[ai] = v * 0.86;
            anyField = true;
          }
        }
      }
      this.radFieldDirty = anyField;
      this.visualVersion++;
    }

    this.stepShockwaves();

    if (this.settings.radiationEnabled === false && this.radCount === 0) {
      return;
    }
    if (this.radCount === 0) return;
    this.radFieldDirty = true;
    this.visualVersion++;

    const w = this.width;
    const h = this.height;
    const wrapEdge = this.settings.edgeMode === 'wrap';
    let write = 0;

    for (let r = 0; r < this.radCount; r++) {
      let x = this.radX[r];
      let y = this.radY[r];
      let vx = this.radVx[r];
      let vy = this.radVy[r];
      let energy = this.radEnergy[r];
      let life = this.radLife[r] - 1;
      const color = this.radColor[r];

      if (life <= 0 || energy <= 0.1) continue;

      const subSteps = Math.max(1, Math.min(6, Math.ceil(Math.max(Math.abs(vx), Math.abs(vy)))));
      const invSub = 1 / subSteps;
      const dx = vx * invSub;
      const dy = vy * invSub;
      let curX = x | 0;
      let curY = y | 0;
      let bounced = false;
      let terminated = false;

      for (let s = 0; s < subSteps; s++) {
        const nextXF = x + dx;
        const nextYF = y + dy;
        let nx = nextXF | 0;
        let ny = nextYF | 0;

        if (wrapEdge) nx = this.wrapX(nx);
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) {
          terminated = true; // Escapes open world
          break;
        }

        if (nx === curX && ny === curY && s > 0) {
          x = nextXF;
          y = nextYF;
          continue;
        }

        // Deposit energy into 4x4 radiation readout grid
        const ai = (ny >> 2) * this.aw + (nx >> 2);
        this.radField[ai] = Math.min(60, this.radField[ai] + energy * 0.45 * invSub);

        const ni = ny * w + nx;
        const nt = this.type[ni];

        if (nt !== EL.EMPT) {
          this.markChunk(nx, ny);

          // 1. VIBRANIUM: Nearly perfect bounce + absorbs vibrational charge (rainbow rays supercharge!)
          if (nt === EL.VIBR) {
            const gain = color > 0 ? Math.max(45, (32 * energy) | 0) : Math.max(1, (7 * energy) | 0);
            this.life[ni] = Math.min(1000, this.life[ni] + gain);
            const prevX = Math.max(0, Math.min(w - 1, curX));
            const prevY = Math.max(0, Math.min(h - 1, curY));
            const hitX = this.type[prevY * w + nx] !== EL.EMPT;
            const hitY = this.type[ny * w + prevX] !== EL.EMPT;
            if (hitX && !hitY) vx = -vx;
            else if (hitY && !hitX) vy = -vy;
            else {
              vx = -vx;
              vy = -vy;
            }
            energy *= 0.96; // Almost lossless bounce inside Vibranium!
            life -= 1;
            bounced = true;
            break;
          }

          // 1b. CONTROL ROD (CTRL): Boron-cadmium absorber halts rays cleanly
          if (nt === EL.CTRL) {
            this.temp[ni] += energy * 2.5;
            terminated = true;
            break;
          }

          // 2. Reflectors (DMND, GOLD, WALL, METL, IRON, COPP): bounce or attenuate + induce radioactivity
          if (nt === EL.DMND || nt === EL.GOLD || nt === EL.WALL || nt === EL.METL || nt === EL.IRON || nt === EL.COPP) {
            const bounceChance = nt === EL.DMND ? 0.88 : nt === EL.GOLD ? 0.82 : nt === EL.WALL ? 0.65 : 0.55;
            if (nt !== EL.DMND && nt !== EL.WALL && energy > 0.45) {
              this.radCharge[ni] = Math.min(255, this.radCharge[ni] + ((energy * 14) | 0));
              if (nt === EL.GOLD && this.radCharge[ni] > 180 && energy > 1.7 && this.randFloat() < 0.03) {
                this.type[ni] = EL.RADM;
                this.radCharge[ni] = 0;
              }
            }
            if (this.randFloat() < bounceChance) {
              const prevX = Math.max(0, Math.min(w - 1, curX));
              const prevY = Math.max(0, Math.min(h - 1, curY));
              const hitX = this.type[prevY * w + nx] !== EL.EMPT;
              const hitY = this.type[ny * w + prevX] !== EL.EMPT;
              if (hitX && !hitY) vx = -vx;
              else if (hitY && !hitX) vy = -vy;
              else { vx = -vx; vy = -vy; }
              energy *= 0.82;
              bounced = true;
              break;
            } else {
              this.temp[ni] += energy * 2.0;
              energy *= 0.35;
              if (energy <= 0.15) {
                terminated = true;
                break;
              }
            }
          } else if (nt === EL.PLUT) {
            // 3. Fissile / Fusion interactions (Gradual Criticality!)
            this.temp[ni] += energy * 2.8;
            this.life[ni] = Math.min(250, this.life[ni] + Math.max(1, (4 * energy) | 0));
            if (this.life[ni] >= 95) {
              this.triggerCriticality(nx, ny);
              terminated = true;
              break;
            }
            if (this.randFloat() < 0.12) {
              this.spawnRadiationRay(nx, ny, energy * 0.92, 70);
            }
            energy *= 0.78;
          } else if (nt === EL.URAN || nt === EL.ENRC) {
            const isEnrc = nt === EL.ENRC;
            this.temp[ni] += energy * (isEnrc ? 3.2 : 2.0);
            this.life[ni] = Math.min(250, this.life[ni] + Math.max(1, ((isEnrc ? 2.8 : 1.5) * energy) | 0));
            if (this.life[ni] >= (isEnrc ? 75 : 120) && this.randFloat() < (isEnrc ? 0.1 : 0.04)) {
              this.type[ni] = EL.PLUT; // Breeds U/ENRC -> Pu!
              this.life[ni] = 15;
            }
            energy *= 0.75;
          } else if (nt === EL.TRIT) {
            this.temp[ni] += energy * 3.5;
            this.life[ni] = Math.min(250, this.life[ni] + Math.max(1, (3.5 * energy) | 0));
            energy *= 0.88;
          } else if (nt === EL.DEUT) {
            this.temp[ni] += energy * 3.8;
            this.life[ni] = Math.min(250, this.life[ni] + Math.max(1, (3.0 * energy) | 0));
            if (this.life[ni] >= 105 && this.temp[ni] > 180) {
              this.blueFlash = Math.max(this.blueFlash, 0.85);
              this.flashX = nx;
              this.flashY = ny;
              this.explode(nx, ny, 13, 1.85, 4500, 0.6);
              this.emitRadiationBurst(nx, ny, 24, 2.5, 90);
              terminated = true;
              break;
            }
            energy *= 0.84;
          } else if (nt === EL.WATR || nt === EL.HWTR || nt === EL.SLTW) {
            this.temp[ni] += energy * 1.1;
            if (energy > 0.45) this.radCharge[ni] = Math.min(255, this.radCharge[ni] + ((energy * 12) | 0));
            if (nt === EL.WATR && energy > 1.2 && this.randFloat() < 0.015) {
              this.convertCell(ni, EL.HWTR);
            } else if (nt === EL.HWTR && energy > 1.6 && this.randFloat() < 0.01) {
              this.convertCell(ni, EL.DEUT);
            } else if (this.randFloat() < 0.018 && ny > 0 && this.type[(ny - 1) * w + nx] === EL.EMPT) {
              this.setCell(nx, ny - 1, this.randFloat() < 0.66 ? EL.H2 : EL.O2);
            }
            energy *= nt === EL.HWTR ? 0.72 : 0.8;
          } else if (nt === EL.GLAS || nt === EL.BGLA) {
            this.ctype[ni] = 1; // Irradiated green Uranium glass
            if (energy > 0.5) this.radCharge[ni] = Math.min(255, this.radCharge[ni] + ((energy * 10) | 0));
            energy *= 0.88;
          } else if (nt === EL.SAND) {
            this.temp[ni] += energy * 2.4;
            if (energy > 0.45) this.radCharge[ni] = Math.min(255, this.radCharge[ni] + ((energy * 16) | 0));
            if ((energy > 1.6 || this.temp[ni] > 250) && this.randFloat() < 0.18) {
              this.type[ni] = EL.GLAS; // Trinitite green vitrification
              this.ctype[ni] = 1;
            }
            energy *= 0.82;
          } else if (nt === EL.COAL) {
            this.temp[ni] += energy * 2.2;
            if (energy > 0.45) this.radCharge[ni] = Math.min(255, this.radCharge[ni] + ((energy * 18) | 0));
            if (energy > 1.8 && this.radCharge[ni] > 120 && this.randFloat() < 0.04) {
              this.type[ni] = EL.DMND;
              this.radCharge[ni] = 0;
            }
            energy *= 0.78;
          } else if (nt === EL.SEED || nt === EL.PLNT) {
            if (energy > 0.45) this.radCharge[ni] = Math.min(255, this.radCharge[ni] + ((energy * 14) | 0));
            if (this.randFloat() < 0.06) {
              if (nt === EL.SEED) {
                this.type[ni] = this.randFloat() < 0.5 ? EL.FUNG : EL.PLNT;
                this.life[ni] = 18;
                this.ctype[ni] = 1 + this.randInt(5);
              } else {
                this.ctype[ni] = 1 + this.randInt(5);
                if (energy > 1.8 && this.randFloat() < 0.2) this.type[ni] = EL.VIRS;
              }
            }
            energy *= 0.86;
          } else if (nt === EL.MITE) {
            if (this.randFloat() < 0.08) {
              this.type[ni] = EL.VIRS;
              this.life[ni] = 280;
            }
            energy *= 0.88;
          } else if (nt === EL.VIRS && energy > 1.5 && this.randFloat() < 0.25) {
            this.type[ni] = EL.EMPT;
            this.particleCount--;
          } else if ((nt === EL.WIRE || nt === EL.PSCN || nt === EL.NSCN) && energy > 1.2 && this.randFloat() < 0.08) {
            this.ctype[ni] = nt;
            this.type[ni] = EL.SPRK;
            this.life[ni] = 4;
            energy *= 0.7;
          } else if ((nt === EL.OIL || nt === EL.GAS) && energy > 1.9 && this.randFloat() < 0.08) {
            this.type[ni] = EL.FIRE;
            this.life[ni] = 40;
            this.temp[ni] = 950;
            energy *= 0.65;
          } else if ((nt === EL.NITR || nt === EL.C4 || nt === EL.GUNP) && energy > 2.1 && this.radCharge[ni] > 140 && this.randFloat() < 0.12) {
            this.explode(nx, ny, nt === EL.C4 ? 14 : 9, 1.5, 1600, 0.7);
            terminated = true;
            break;
          } else {
            // Penetrates stone/wood/soil/gas while inducing temporary radioactivity
            const shield = ELEMENTS[nt].radShield ?? 0.2;
            this.temp[ni] += energy * 0.9;
            if (nt !== EL.VOID && nt !== EL.RADM && energy > 0.45) {
              this.radCharge[ni] = Math.min(255, this.radCharge[ni] + ((energy * 16) | 0));
            }
            energy *= (1 - shield * 0.45);
          }
        }

        if (energy <= 0.1) {
          terminated = true;
          break;
        }
        x = wrapEdge ? ((nextXF % w) + w) % w : nextXF;
        y = nextYF;
        curX = nx;
        curY = ny;
      }

      if (terminated || energy <= 0.1) continue;

      this.radX[write] = x;
      this.radY[write] = y;
      this.radVx[write] = vx;
      this.radVy[write] = vy;
      this.radEnergy[write] = bounced ? energy : energy * 0.992;
      this.radLife[write] = life;
      this.radColor[write] = color;
      write++;
    }

    this.radCount = write;
  }

  // --- Gravity vector (zero allocation) ---
  computeGravity(x, y) {
    const s = this.settings.gravityStrength ?? 1.0;
    const mode = this.settings.gravityMode || 'down';
    if (mode === 'zero' || s === 0) {
      this._gx = 0;
      this._gy = 0;
      return;
    }
    if (mode === 'down') {
      this._gx = 0;
      this._gy = 0.25 * s;
      return;
    }
    if (mode === 'up') {
      this._gx = 0;
      this._gy = -0.25 * s;
      return;
    }
    const dx = x - this.width * 0.5;
    const dy = y - this.height * 0.5;
    const d = Math.hypot(dx, dy) || 1;
    const f = (0.28 * s) / d;
    if (mode === 'radial_in') {
      this._gx = -dx * f;
      this._gy = -dy * f;
    } else {
      this._gx = dx * f;
      this._gy = dy * f;
    }
  }

  getGravity(x, y) {
    this.computeGravity(x, y);
    return [this._gx, this._gy];
  }

  // --- Coarse Air & Pressure Grid ---
  updateAir() {
    if (!this.settings.airEnabled && !this.settings.pressureEnabled) return;
    if (!this.airDirty && this.particleCount === 0) return;

    const aw = this.aw;
    const ah = this.ah;
    const drag = this.settings.airDrag ?? 0.985;
    const pressOn = this.settings.pressureEnabled;

    if (this.particleCount > 0) {
      this.airBlock.fill(0);
      for (let ay = 0; ay < ah; ay++) {
        const py = Math.min(this.height - 1, ay * 4 + 1);
        const py1 = Math.min(this.height - 1, py + 1);
        for (let ax = 0; ax < aw; ax++) {
          const px = Math.min(this.width - 1, ax * 4 + 1);
          const px1 = Math.min(this.width - 1, px + 1);
          const t1 = this.type[py * this.width + px];
          const t2 = this.type[py1 * this.width + px1];
          if (ELEMENTS[t1].blocksAir && ELEMENTS[t2].blocksAir) {
            this.airBlock[ay * aw + ax] = 1;
          }
        }
      }
    }

    let anyAir = false;
    for (let ay = 0; ay < ah; ay++) {
      const row = ay * aw;
      for (let ax = 0; ax < aw; ax++) {
        const ai = row + ax;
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

        let p = (this.airPress[l] + this.airPress[r] + this.airPress[u] + this.airPress[d] + this.airPress[ai] * 2) * 0.1666667;
        let vx = (this.airVx[l] + this.airVx[r] + this.airVx[u] + this.airVx[d] + this.airVx[ai] * 4) * 0.125;
        let vy = (this.airVy[l] + this.airVy[r] + this.airVy[u] + this.airVy[d] + this.airVy[ai] * 4) * 0.125;

        if (pressOn) {
          vx += (this.airPress[l] - this.airPress[r]) * 0.25;
          vy += (this.airPress[u] - this.airPress[d]) * 0.25;
          p -= (this.airVx[r] - this.airVx[l] + this.airVy[d] - this.airVy[u]) * 0.14;
        } else {
          p = 0;
        }

        vx *= drag;
        vy *= drag;
        p *= 0.992;
        if (vx > 0.002 || vx < -0.002 || vy > 0.002 || vy < -0.002 || p > 0.002 || p < -0.002) {
          anyAir = true;
        } else {
          vx = 0;
          vy = 0;
          p = 0;
        }

        this.airVxNext[ai] = vx;
        this.airVyNext[ai] = vy;
        this.airPressNext[ai] = p;
      }
    }

    this.airVx.set(this.airVxNext);
    this.airVy.set(this.airVyNext);
    this.airPress.set(this.airPressNext);
    this.airDirty = anyAir;
    if (anyAir) this.visualVersion++;
  }

  // --- Thermodynamics / Heat Diffusion ---
  updateHeat() {
    if (!this.settings.heatEnabled) return;
    if (!this.heatDirty && this.particleCount === 0) return;

    const w = this.width;
    const h = this.height;
    const amb = this.settings.ambientTemp ?? 22;
    const rate = Math.min(0.45, 0.22 * (this.settings.heatSpeed ?? 1.0));
    const wrap = this.settings.edgeMode === 'wrap';
    const parity = this.tickCount & 1;
    let anyHeat = false;

    for (let y = 0; y < h; y++) {
      const rowOffset = y * w;
      const cyOffset = (y >> 3) * this.cw;
      for (let x = (y + parity) & 1; x < w; x += 2) {
        const i = rowOffset + x;
        const t = this.type[i];
        const el = ELEMENTS[t];
        const cSelf = el.conductivity;
        if (cSelf === 0) continue;

        let curT = this.temp[i];
        if (t === EL.EMPT) {
          if (!this.chunkActive[cyOffset + (x >> 3)] && Math.abs(curT - amb) < 0.5) {
            this.temp[i] = amb;
            continue;
          }
          anyHeat = true;
          curT += (amb - curT) * 0.015;
        } else {
          anyHeat = true;
          if (t === EL.HEAT) curT += (480 - curT) * 0.15;
          else if (t === EL.COOL) curT += (-140 - curT) * 0.15;
          else if (t === EL.FRZZ) curT += (-110 - curT) * 0.08;
          else if (t === EL.LN2) curT += (-196 - curT) * 0.04;
          else if (t === EL.DRYC) curT += (-90 - curT) * 0.04;
          else if (t === EL.LO2) curT += (-190 - curT) * 0.04;
        }

        let delta = 0;
        if (y > 0) {
          const ni = i - w;
          const nc = ELEMENTS[this.type[ni]].conductivity;
          if (nc > 0) delta += (this.temp[ni] - curT) * (cSelf < nc ? cSelf : nc);
        }
        if (y < h - 1) {
          const ni = i + w;
          const nc = ELEMENTS[this.type[ni]].conductivity;
          if (nc > 0) delta += (this.temp[ni] - curT) * (cSelf < nc ? cSelf : nc);
        }
        const lx = x > 0 ? x - 1 : wrap ? w - 1 : -1;
        if (lx >= 0) {
          const ni = rowOffset + lx;
          const nc = ELEMENTS[this.type[ni]].conductivity;
          if (nc > 0) delta += (this.temp[ni] - curT) * (cSelf < nc ? cSelf : nc);
        }
        const rx = x < w - 1 ? x + 1 : wrap ? 0 : -1;
        if (rx >= 0) {
          const ni = rowOffset + rx;
          const nc = ELEMENTS[this.type[ni]].conductivity;
          if (nc > 0) delta += (this.temp[ni] - curT) * (cSelf < nc ? cSelf : nc);
        }

        const nextT = Math.max(-273, Math.min(9500, curT + delta * rate));
        if (Math.abs(nextT - this.temp[i]) > 0.35) {
          this.markChunk(x, y);
        }
        this.temp[i] = nextT;

        if (this.settings.airEnabled && nextT > 260 && t !== EL.EMPT) {
          const ai = (y >> 2) * this.aw + (x >> 2);
          this.airVy[ai] = Math.max(-18, this.airVy[ai] - Math.min(0.25, (nextT - 260) * 0.00012));
          this.airDirty = true;
        }
      }
    }

    if (!anyHeat && this.particleCount === 0) {
      this.heatDirty = false;
    } else if (anyHeat) {
      this.visualVersion++;
    }
  }

  // --- Instant Wire (INST) Flood Propagation ---
  sparkInstantWire(startX, startY) {
    const startIdx = startY * this.width + startX;
    let qLen = 0;
    let head = 0;
    this.bfsQueue[qLen++] = startIdx;
    this.bfsMark[startIdx] = 1;

    while (head < qLen && qLen < 2500) {
      const ci = this.bfsQueue[head++];
      const cx = ci % this.width;
      const cy = (ci / this.width) | 0;

      for (let d = 0; d < 4; d++) {
        let nx = cx + DX4[d];
        const ny = cy + DY4[d];
        if (this.settings.edgeMode === 'wrap') nx = this.wrapX(nx);
        if (nx < 0 || nx >= this.width || ny < 0 || ny >= this.height) continue;
        const ni = ny * this.width + nx;
        if (this.bfsMark[ni]) continue;
        const nt = this.type[ni];

        if (nt === EL.INST) {
          this.bfsMark[ni] = 1;
          this.bfsQueue[qLen++] = ni;
        } else if (
          nt === EL.WIRE || nt === EL.METL || nt === EL.IRON ||
          nt === EL.COPP || nt === EL.GOLD || nt === EL.PSCN ||
          nt === EL.NSCN || nt === EL.VIBR || (nt === EL.SWCH && this.life[ni] >= 10)
        ) {
          this.ctype[ni] = nt;
          this.type[ni] = EL.SPRK;
          this.life[ni] = 4;
          this.updated[ni] = 1;
          this.markChunk(nx, ny);
        } else if (nt === EL.C4 || nt === EL.NITR || nt === EL.GUNP || nt === EL.BOMB || nt === EL.THRM) {
          this.temp[ni] = 600;
          this.markChunk(nx, ny);
        }
      }
    }

    for (let k = 0; k < qLen; k++) {
      this.bfsMark[this.bfsQueue[k]] = 0;
    }
  }

  // --- Phase Transitions & Heat/Pressure Reactions ---
  applyEnvironmentTransitions(x, y, i) {
    const t = this.type[i];
    const temp = this.temp[i];

    if (this.settings.pressureEnabled) {
      const ai = (y >> 2) * this.aw + (x >> 2);
      const press = Math.abs(this.airPress[ai]);
      if (t === EL.BGLA && press > 3.2) {
        this.type[i] = EL.SAND;
        this.ctype[i] = EL.GLAS;
        this.vx[i] = (this.randFloat() - 0.5) * 3;
        this.vy[i] = (this.randFloat() - 0.5) * 3;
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
      if (t === EL.COAL && press > 5.0 && temp > 2200) {
        this.type[i] = EL.DMND;
        return true;
      }
      if (t === EL.VIBR && press > 1.5) {
        this.life[i] = Math.min(1000, this.life[i] + ((press * 3) | 0));
      }
    }

    if (!this.settings.heatEnabled) return false;

    switch (t) {
      case EL.WATR:
        if (temp < 0) { this.convertCell(i, EL.ICE); return true; }
        if (temp > 100) { this.convertCell(i, EL.STEA); this.life[i] = 0; this.vy[i] = -0.8; return true; }
        break;
      case EL.HWTR:
        if (temp < 4) { this.convertCell(i, EL.ICE); return true; }
        if (temp > 102) { this.convertCell(i, EL.STEA); this.life[i] = 0; this.vy[i] = -0.8; return true; }
        break;
      case EL.SLTW:
        if (temp < -12) { this.convertCell(i, this.randFloat() < 0.75 ? EL.ICE : EL.SALT); return true; }
        if (temp > 106) { this.convertCell(i, this.randFloat() < 0.75 ? EL.STEA : EL.SALT); return true; }
        break;
      case EL.ICE:
        if (temp > 1) { this.convertCell(i, EL.WATR); return true; }
        break;
      case EL.SNOW:
        if (temp > 0.5) { this.convertCell(i, EL.WATR); return true; }
        break;
      case EL.STEA:
        if (temp < -2 && this.randFloat() < 0.14) { this.convertCell(i, EL.SNOW); return true; }
        if (temp < 92 && this.randFloat() < 0.08) { this.convertCell(i, EL.WATR); return true; }
        break;
      case EL.ACID:
        if (temp > 115 && this.randFloat() < 0.14) { this.convertCell(i, EL.ACVG); this.vy[i] = -0.4; return true; }
        break;
      case EL.ACVG:
        if (temp < 85 && this.randFloat() < 0.1) { this.convertCell(i, EL.ACID); return true; }
        break;
      case EL.CO2:
        if (temp < -78 && this.randFloat() < 0.12) { this.type[i] = EL.DRYC; return true; }
        break;
      case EL.DRYC:
        if (temp > -78 && this.randFloat() < 0.08) { this.type[i] = EL.CO2; return true; }
        break;
      case EL.O2:
        if (temp < -183 && this.randFloat() < 0.15) { this.convertCell(i, EL.LO2); return true; }
        break;
      case EL.LO2:
        if (temp > -180 && this.randFloat() < 0.12) { this.convertCell(i, EL.O2); return true; }
        break;
      case EL.GAS:
        if (temp < -160 && this.randFloat() < 0.1) { this.convertCell(i, EL.OIL); return true; }
        if (temp > 420) { this.explode(x, y, 5, 0.75, 1300, 0.85); return true; }
        break;
      case EL.LAVA:
        if (temp < 680) { this.convertCell(i, this.randFloat() < 0.15 ? EL.BGLA : EL.STNE); return true; }
        break;
      case EL.STNE:
        if (temp > 1200) { this.convertCell(i, EL.LAVA); return true; }
        break;
      case EL.SAND:
        if (temp > 1550) { this.type[i] = EL.GLAS; return true; }
        break;
      case EL.GLAS:
      case EL.BGLA:
        if (temp > 1650) { this.convertCell(i, EL.LAVA); return true; }
        break;
      case EL.SALT:
        if (temp > 801) { this.convertCell(i, EL.LAVA); return true; }
        break;
      case EL.METL:
      case EL.IRON:
      case EL.BRMT:
        if (temp > 1450) { this.convertCell(i, EL.LAVA); return true; }
        break;
      case EL.COPP:
        if (temp > 1085) { this.convertCell(i, EL.LAVA); return true; }
        break;
      case EL.GOLD:
        if (temp > 1064) { this.convertCell(i, EL.LAVA); return true; }
        break;
      case EL.MERC:
        if (temp < -39) { this.convertCell(i, EL.METL); return true; }
        if (temp > 357) { this.convertCell(i, EL.GAS); return true; }
        break;
      case EL.LN2:
        if (temp > -190 && this.randFloat() < 0.08) {
          this.convertCell(i, EL.STEA);
          this.temp[i] = -80;
          this.life[i] = 45;
          return true;
        }
        break;
      case EL.C4:
        if (temp > 240) {
          const enr = this.radCharge[i] > 40;
          this.explode(x, y, enr ? 27 : 16, enr ? 3.8 : 1.8, enr ? 4200 : 2200, 0.8, enr ? 1 : 0);
          if (enr) this.emitRadiationBurst(x, y, 22, 2.2, 85);
          return true;
        }
        break;
      case EL.NITR:
        if (temp > 160) {
          const enr = this.radCharge[i] > 40;
          this.explode(x, y, enr ? 20 : 11, enr ? 3.0 : 1.4, enr ? 3400 : 1700, 0.78, enr ? 1 : 0);
          if (enr) this.emitRadiationBurst(x, y, 18, 2.0, 80);
          return true;
        }
        break;
      case EL.GUNP:
        if (temp > 270) {
          const enr = this.radCharge[i] > 40;
          this.explode(x, y, enr ? 12 : 6, enr ? 2.0 : 0.9, enr ? 2300 : 1100, 0.82, enr ? 1 : 0);
          if (enr) this.emitRadiationBurst(x, y, 12, 1.8, 70);
          return true;
        }
        break;
      case EL.BOMB:
        if (temp > 260) {
          const enr = this.radCharge[i] > 40;
          this.explode(x, y, enr ? 24 : 14, enr ? 3.4 : 1.6, enr ? 3600 : 1800, 0.75, enr ? 1 : 0);
          if (enr) this.emitRadiationBurst(x, y, 20, 2.1, 80);
          return true;
        }
        break;
      case EL.THRM:
        if (temp > 280) {
          const enr = this.radCharge[i] > 40;
          if (enr) {
            this.explode(x, y, 14, 2.4, 3800, 0.85, 1);
            this.emitRadiationBurst(x, y, 14, 1.8, 75);
            return true;
          }
          this.convertCell(i, EL.LAVA);
          this.temp[i] = 2850;
          if (y > 0 && this.type[(y - 1) * this.width + x] === EL.EMPT) {
            this.setCell(x, y - 1, EL.FIRE, { temp: 2600, life: 45 });
          }
          return true;
        }
        break;
      case EL.URAN:
      case EL.PLUT:
      case EL.ENRC:
        if (temp > 1150) {
          this.convertCell(i, EL.NUKW);
          this.temp[i] = Math.max(this.temp[i], 350);
          this.radCharge[i] = 180;
          return true;
        }
        break;
      case EL.H2:
        if (temp > 420) { this.explode(x, y, 8, 1.15, 1300, 0.85); return true; }
        break;
      case EL.OIL:
      case EL.DUST:
        if (temp > 260 && this.randFloat() < 0.35) {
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
        if (temp > 290 && this.randFloat() < 0.14) {
          this.type[i] = EL.FIRE;
          this.life[i] = 45;
          this.temp[i] = 850;
          return true;
        }
        break;
      case EL.COAL:
        if (temp > 370 && this.randFloat() < 0.04) {
          this.type[i] = EL.FIRE;
          this.life[i] = 95;
          this.temp[i] = 1050;
          return true;
        }
        break;
      case EL.YEST:
        if (temp > 55) { this.type[i] = EL.ASH; return true; }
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

  // --- Main Simulation Step (Chunk-accelerated) ---
  step() {
    this.tickCount++;
    if (
      this.particleCount === 0 &&
      this.radCount === 0 &&
      this.swCount === 0 &&
      this.blueFlash <= 0 &&
      !this.airDirty &&
      !this.heatDirty &&
      !this.radFieldDirty &&
      !this.hasActiveChunks
    ) {
      return;
    }

    this.updateAir();
    this.stepRadiationRays();
    this.updateHeat();

    if (!this.hasActiveChunks && this.particleCount === 0) {
      return;
    }

    if (this.settings.gravityMode !== 'zero' && this.hasActiveChunks) {
      this.updateLiquidHead();
    }

    this.updated.fill(0);
    this.visualVersion++;

    const w = this.width;
    const h = this.height;
    const cw = this.cw;
    const ch = this.ch;
    const flipX = (this.tickCount & 1) === 1;
    const upwardGravity = this.settings.gravityMode === 'up';
    const bioRate = this.settings.bioGrowthRate ?? 1.0;

    for (let rcy = 0; rcy < ch; rcy++) {
      const cy = upwardGravity ? rcy : ch - 1 - rcy;
      const yStart = cy * 8;
      const yEnd = yStart + 8 < h ? yStart + 8 : h;
      const chunkRow = cy * cw;

      for (let rcx = 0; rcx < cw; rcx++) {
        const cx = flipX ? cw - 1 - rcx : rcx;
        if (!this.chunkActive[chunkRow + cx]) continue;

        const xStart = cx * 8;
        const xEnd = xStart + 8 < w ? xStart + 8 : w;

        for (let ry = yStart; ry < yEnd; ry++) {
          const y = upwardGravity ? ry : yEnd - 1 - (ry - yStart);
          const rowOff = y * w;
          for (let rx = xStart; rx < xEnd; rx++) {
            const x = flipX ? xEnd - 1 - (rx - xStart) : rx;
            const i = rowOff + x;
            if (this.updated[i]) continue;

            const t = this.type[i];
            if (t === EL.EMPT) continue;
            this.updated[i] = 1;

            if (this.applyEnvironmentTransitions(x, y, i)) {
              this.markChunk(x, y);
              continue;
            }

            if (t === EL.VIBR) {
              this.stepVibranium(x, y, i);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.RTG) {
              this.stepRTG(x, y, i);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.CTRL) {
              this.stepControlRod(x, y, i);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.AMRC) {
              this.stepAmericium(x, y, i);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.CLNE || t === EL.BCLN) {
              this.stepCloner(x, y, i);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.VOID) {
              this.stepVoid(x, y);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.BHOL) {
              this.stepGravityWell(x, y, -1);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.WHOL) {
              this.stepGravityWell(x, y, 1);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.FAN) {
              this.addAirForce(x, y - 3, 0, -3.5, 1.5, 2);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.HEAT || t === EL.COOL) {
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.BTRY) {
              this.stepBattery(x, y, i);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.SPRK) {
              this.stepSpark(x, y, i);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.THDR) {
              this.stepLightning(x, y, i);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.RCKT) {
              this.stepRocket(x, y, i);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.FWRK) {
              this.stepFirework(x, y, i);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.NEUT) {
              this.stepNeutron(x, y, i);
              this.markChunk(x, y);
              continue;
            }
            if (t === EL.PHOT) {
              this.stepPhoton(x, y, i);
              this.markChunk(x, y);
              continue;
            }

            // Induced radioactivity decay & secondary emission on irradiated matter
            if (this.radCharge[i] > 0) {
              if (this.randFloat() < 0.004 * (this.radCharge[i] / 255)) {
                this.spawnRadiationRay(x, y, 0.65, 45);
              }
              if ((this.tickCount % 6) === 0) {
                this.radCharge[i]--;
              }
              this.markChunk(x, y);
            }

            // Radioactive emitters & criticality cooldown (calmer, controllable buildup)
            if (t === EL.RADM) {
              if (this.randFloat() < 0.045) this.spawnRadiationRay(x, y, 1.45, 65);
              this.temp[i] = Math.min(180, this.temp[i] + 0.04);
              this.markChunk(x, y);
            } else if (t === EL.PLUT) {
              if (this.life[i] > 0 && (this.tickCount % 6) === 0) this.life[i]--;
              if (this.randFloat() < 0.032) this.spawnRadiationRay(x, y, 1.2, 75);
              if (this.randFloat() < 0.004) this.temp[i] += 8;
              this.markChunk(x, y);
            } else if (t === EL.URAN) {
              if (this.life[i] > 0 && (this.tickCount & 1)) this.life[i]--;
              if (this.randFloat() < 0.008) this.spawnRadiationRay(x, y, 0.85, 60);
              if (this.randFloat() < 0.003) {
                this.temp[i] += 6;
                const d = this.randInt(8);
                const nx = this.resolveX(x + DX8[d]);
                const ny = y + DY8[d];
                if (this.inBounds(nx, ny) && this.type[ny * w + nx] === EL.EMPT) {
                  this.setCell(nx, ny, EL.NEUT);
                }
              }
              this.markChunk(x, y);
            } else if (t === EL.ENRC) {
              if (this.life[i] > 0 && (this.tickCount & 3) === 0) this.life[i]--;
              if (this.randFloat() < 0.016) this.spawnRadiationRay(x, y, 1.15, 70);
              if (this.randFloat() < 0.005) this.temp[i] += 10;
              this.markChunk(x, y);
            } else if (t === EL.TRIT) {
              if (this.randFloat() < 0.025) this.spawnRadiationRay(x, y, 1.0, 55);
              this.stepTritium(x, y, i);
              this.markChunk(x, y);
              if (this.type[i] !== EL.TRIT) continue;
            } else if (t === EL.NUKW) {
              if (this.randFloat() < 0.018) this.spawnRadiationRay(x, y, 1.0, 55);
              this.stepNuclearWaste(x, y, i);
              this.markChunk(x, y);
            } else if (t === EL.HELI) {
              this.stepHelium(x, y, i);
              this.markChunk(x, y);
            } else if (t === EL.C4 || t === EL.NITR || t === EL.GUNP || t === EL.BOMB || t === EL.THRM) {
              this.checkExplosiveEnrichment(x, y, i);
            } else if (t === EL.DEUT) {
              if (this.life[i] > 0) this.life[i]--;
              this.markChunk(x, y);
            }

            if (t === EL.FIRE) {
              this.stepFire(x, y, i);
              this.markChunk(x, y);
              if (this.type[i] !== EL.FIRE) continue;
            } else if (t === EL.PLSM) {
              this.stepPlasma(x, y, i);
              this.markChunk(x, y);
              if (this.type[i] !== EL.PLSM) continue;
            } else if (t === EL.SMKE) {
              this.life[i]--;
              this.markChunk(x, y);
              if (this.life[i] <= 0) {
                this.type[i] = EL.EMPT;
                this.particleCount--;
                continue;
              }
            } else if (t === EL.BUBB) {
              this.stepBubble(x, y, i);
              this.markChunk(x, y);
              if (this.type[i] !== EL.BUBB) continue;
            }

            if (t === EL.LAVA) this.stepLava(x, y, i);
            else if (t === EL.WATR || t === EL.SLTW || t === EL.HWTR) this.stepWater(x, y, i, t);
            else if (t === EL.ACID || t === EL.ACVG) this.stepAcid(x, y, i, t === EL.ACVG);
            else if (t === EL.LN2) this.stepLN2(x, y, i);
            else if (t === EL.DRYC) this.stepDryIce(x, y, i);
            else if (t === EL.LO2) this.stepLO2(x, y, i);
            else if (t === EL.CLOR) this.stepChlorine(x, y, i);
            else if (t === EL.ASH) this.stepAsh(x, y, i);
            else if (t === EL.SOAP) this.stepSoap(x, y, i);
            else if (t === EL.SPNG) this.stepSponge(x, y, i);
            else if (t === EL.SEED) this.stepSeed(x, y, i, bioRate);
            else if (t === EL.PLNT) this.stepPlant(x, y, i, bioRate);
            else if (t === EL.FUNG) this.stepFungus(x, y, i, bioRate);
            else if (t === EL.MITE) {
              this.stepMite(x, y, i, bioRate);
              this.markChunk(x, y);
              continue;
            } else if (t === EL.YEST) this.stepYeast(x, y, i, bioRate);
            else if (t === EL.VIRS) {
              this.stepVirus(x, y, i, bioRate);
              this.markChunk(x, y);
            } else if (t === EL.CO2) this.stepCO2(x, y, i);
            else if (t === EL.O2) this.stepO2(x, y, i);
            else if (t === EL.H2) this.stepH2(x, y, i);

            const currEl = ELEMENTS[this.type[i]];
            if (!currEl || currEl.state === STATE.EMPTY || currEl.state === STATE.SOLID) continue;

            if (Math.abs(this.vx[i]) > 0.35 || Math.abs(this.vy[i]) > 0.35) {
              if (this.stepVelocity(x, y, i, currEl)) {
                this.markChunk(x, y);
                continue;
              }
            }

            if (currEl.state === STATE.POWDER) {
              this.movePowder(x, y, i, currEl);
            } else if (currEl.state === STATE.LIQUID) {
              this.moveLiquid(x, y, i, currEl);
            } else if (currEl.state === STATE.GAS) {
              this.moveGas(x, y, i, currEl);
              this.markChunk(x, y);
            }
          }
        }
      }
    }

    let nextHasChunks = false;
    for (let k = 0; k < this.csize; k++) {
      const a = this.chunkNext[k];
      this.chunkActive[k] = a;
      this.chunkNext[k] = 0;
      if (a) nextHasChunks = true;
    }
    this.hasActiveChunks = nextHasChunks;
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
      this.clearLiquidState(i);
      this.particleCount--;
      return true;
    }
    this.vx[i] = 0;
    this.vy[i] = 0;
    this.liqFall[i] = 0;
    this.liqVx[i] = 0;
    return false;
  }

  stepVelocity(x, y, i, el) {
    this.computeGravity(x, y);
    if (el.state === STATE.POWDER || el.state === STATE.LIQUID) {
      this.vx[i] += this._gx * 0.4;
      this.vy[i] += this._gy * 0.4;
    }
    if (this.settings.airEnabled) {
      const ax = Math.max(0, Math.min(this.aw - 1, x >> 2));
      const ay = Math.max(0, Math.min(this.ah - 1, y >> 2));
      const ai = ay * this.aw + ax;
      const dragFactor = el.state === STATE.GAS ? 0.25 : 0.08;
      this.vx[i] += this.airVx[ai] * dragFactor;
      this.vy[i] += this.airVy[ai] * dragFactor;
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
    if (rx < 0 || rx >= this.width || ty < 0 || ty >= this.height) {
      if (this.handleOutOfBounds(i)) return true;
      return false;
    }

    const ti = ty * this.width + rx;
    const targetEl = ELEMENTS[this.type[ti]];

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
      this.markChunk(rx, ty);
      return true;
    }

    this.vx[i] = -vx * 0.25;
    this.vy[i] = -vy * 0.25;
    return false;
  }

  movePowder(x, y, i, el) {
    const dirY = this.settings.gravityMode === 'up' ? -1 : 1;
    const ny = y + dirY;

    if (this.settings.airEnabled && el.density < 30) {
      const ai = (y >> 2) * this.aw + (x >> 2);
      const avx = this.airVx[ai];
      const avy = this.airVy[ai];
      if (Math.abs(avx) > 0.6 || Math.abs(avy) > 0.6) {
        const wx = this.resolveX(x + Math.sign(avx));
        const wy = y + Math.sign(avy);
        if (wx >= 0 && wx < this.width && wy >= 0 && wy < this.height) {
          const wi = wy * this.width + wx;
          if (this.type[wi] === EL.EMPT) {
            this.swapCells(i, wi);
            this.markChunk(wx, wy);
            return;
          }
        }
      }
    }

    if (ny < 0 || ny >= this.height) {
      this.handleOutOfBounds(i);
      return;
    }

    const downIdx = ny * this.width + x;
    const downEl = ELEMENTS[this.type[downIdx]];
    if (this.type[downIdx] === EL.EMPT || ((downEl.state === STATE.LIQUID || downEl.state === STATE.GAS) && downEl.density < el.density)) {
      this.swapCells(i, downIdx);
      this.markChunk(x, ny);
      return;
    }

    const d1 = (this.rand() & 1) ? 1 : -1;
    for (let k = 0; k < 2; k++) {
      const dx = k === 0 ? d1 : -d1;
      const nx = this.resolveX(x + dx);
      if (nx < 0 || nx >= this.width) continue;
      const diagIdx = ny * this.width + nx;
      const diagEl = ELEMENTS[this.type[diagIdx]];
      if (this.type[diagIdx] === EL.EMPT || ((diagEl.state === STATE.LIQUID || diagEl.state === STATE.GAS) && diagEl.density < el.density)) {
        this.swapCells(i, diagIdx);
        this.markChunk(nx, ny);
        return;
      }
    }
  }

  updateLiquidHead() {
    const w = this.width;
    const h = this.height;
    const type = this.type;
    const liqHead = this.liqHead;
    if (this.settings.gravityMode === 'up') {
      for (let x = 0; x < w; x++) {
        let head = 0;
        for (let y = h - 1; y >= 0; y--) {
          const i = y * w + x;
          const wt = LIQ_WEIGHT[type[i]];
          if (wt > 0) {
            head = head + wt > 65535 ? 65535 : head + wt;
            liqHead[i] = head;
          } else {
            head = 0;
            liqHead[i] = 0;
          }
        }
      }
    } else {
      for (let x = 0; x < w; x++) {
        let head = 0;
        for (let y = 0; y < h; y++) {
          const i = y * w + x;
          const wt = LIQ_WEIGHT[type[i]];
          if (wt > 0) {
            head = head + wt > 65535 ? 65535 : head + wt;
            liqHead[i] = head;
          } else {
            head = 0;
            liqHead[i] = 0;
          }
        }
      }
    }
  }

  _canLiquidPass(targetIdx, el) {
    const t = this.type[targetIdx];
    if (t === EL.EMPT) return 1;
    const tEl = ELEMENTS[t];
    if (tEl.state === STATE.GAS) return 1;
    if (tEl.state === STATE.LIQUID && tEl.density < el.density) return 2;
    return 0;
  }

  moveLiquid(x, y, i, el) {
    const w = this.width;
    const h = this.height;
    const gMode = this.settings.gravityMode;

    if (gMode === 'zero') {
      let lvx = this.liqVx[i];
      let lvy = this.liqFall[i];
      let dx = 0;
      let dy = 0;
      if (Math.abs(lvx) > 0.15 || Math.abs(lvy) > 0.15) {
        dx = Math.abs(lvx) > 0.15 ? Math.sign(lvx) : 0;
        dy = Math.abs(lvy) > 0.15 ? Math.sign(lvy) : 0;
        this.liqVx[i] = lvx * 0.94;
        this.liqFall[i] = lvy * 0.94;
      } else if (this.randFloat() < 0.45) {
        dx = this.randInt(3) - 1;
        dy = this.randInt(3) - 1;
      } else {
        return;
      }
      if (dx === 0 && dy === 0) return;
      const nx = this.resolveX(x + dx);
      const zy = y + dy;
      if (nx < 0 || nx >= w || zy < 0 || zy >= h) {
        if (this.handleOutOfBounds(i)) return;
        this.liqVx[i] = -lvx * 0.4;
        this.liqFall[i] = -lvy * 0.4;
        return;
      }
      const ni = zy * w + nx;
      const pass = this._canLiquidPass(ni, el);
      if (pass === 1 || (pass === 2 && this.randFloat() < 0.5)) {
        this.swapCells(i, ni);
        this.markChunk(nx, zy);
        this.updated[ni] = 1;
      } else {
        this.liqVx[i] = -lvx * 0.3;
        this.liqFall[i] = -lvy * 0.3;
      }
      return;
    }

    const dirY = gMode === 'up' ? -1 : 1;
    const ny = y + dirY;

    let visc = el.viscosity ?? 0.1;
    if (el.id === EL.LAVA) {
      const t = this.temp[i];
      if (t < 950) visc = Math.min(0.93, visc + (950 - t) * 0.0004);
      else if (t > 1600) visc = Math.max(0.55, visc - 0.15);
    } else if (el.id === EL.HONY) {
      const t = this.temp[i];
      if (t < 15) visc = Math.min(0.94, visc + 0.05);
      else if (t > 50) visc = Math.max(0.70, visc - 0.16);
    }

    if (visc > 0.15 && this.randFloat() < visc * 0.85) {
      // Viscous wake fix: keep chunk awake if creeping or unsettled so slow fluids settle completely
      let unsettled = this.liqFall[i] > 0.1 || Math.abs(this.liqVx[i]) > 0.15;
      if (!unsettled && ny >= 0 && ny < h) {
        if (this._canLiquidPass(ny * w + x, el)) unsettled = true;
        else {
          const lx = this.resolveX(x - 1);
          const rx = this.resolveX(x + 1);
          if ((lx >= 0 && lx < w && (this._canLiquidPass(ny * w + lx, el) || this._canLiquidPass(y * w + lx, el))) ||
              (rx >= 0 && rx < w && (this._canLiquidPass(ny * w + rx, el) || this._canLiquidPass(y * w + rx, el)))) {
            unsettled = true;
          }
        }
      }
      if (unsettled) this.markChunk(x, y);
      return;
    }

    const grav = Math.max(0.2, this.settings.gravityStrength ?? 1.0);
    const term = el.termSpeed || 4;

    // 1. Accelerating vertical fall
    if (ny >= 0 && ny < h) {
      const firstPass = this._canLiquidPass(ny * w + x, el);
      if (firstPass) {
        const acc = (0.35 + (1 - visc) * 0.35) * grav;
        let fall = Math.min(term, Math.max(1, this.liqFall[i] + acc));
        const steps = fall | 0;
        let curIdx = i;
        let curY = y;
        let movedDown = false;

        for (let s = 0; s < steps; s++) {
          const ty = curY + dirY;
          if (ty < 0 || ty >= h) {
            if (this.handleOutOfBounds(curIdx)) return;
            this.liqFall[curIdx] = 0;
            break;
          }
          const ti = ty * w + x;
          const pass = this._canLiquidPass(ti, el);
          if (pass === 1) {
            this.swapCells(curIdx, ti);
            curIdx = ti;
            curY = ty;
            movedDown = true;
            this.markChunk(x, curY);
          } else if (pass === 2) {
            const tEl = ELEMENTS[this.type[ti]];
            const sinkProb = Math.min(0.96, 0.45 + ((el.density - tEl.density) / el.density) * 0.55) * (1 - visc * 0.45);
            if (this.randFloat() < sinkProb) {
              this.swapCells(curIdx, ti);
              curIdx = ti;
              curY = ty;
              movedDown = true;
              fall *= 0.65;
              this.markChunk(x, curY);
            } else {
              this.liqFall[curIdx] = 0;
              break;
            }
          } else {
            const tEl = ELEMENTS[this.type[ti]];
            if (this.type[curIdx] === EL.NITR && tEl.state === STATE.SOLID && fall >= 3.2) {
              this.explode(x, curY, 11, 1.45, 1700, 0.7);
              return;
            }
            if (fall >= 1.8 && Math.abs(this.liqVx[curIdx]) < 0.4) {
              this.liqVx[curIdx] = ((this.rand() & 1) ? 1 : -1) * Math.min(2.2, fall * 0.45 * (1 - visc * 0.6));
            }
            this.liqFall[curIdx] = 0;
            break;
          }
        }

        if (movedDown) {
          this.liqFall[curIdx] = fall;
          // Parabolic arc: carry active horizontal jet momentum while falling
          const jx = this.liqVx[curIdx];
          if (Math.abs(jx) > 0.35) {
            const jDir = jx > 0 ? 1 : -1;
            const jxNext = this.resolveX(x + jDir);
            if (jxNext >= 0 && jxNext < w) {
              const ji = curY * w + jxNext;
              if (this._canLiquidPass(ji, el) === 1) {
                this.swapCells(curIdx, ji);
                curIdx = ji;
                this.markChunk(jxNext, curY);
              }
            }
            this.liqVx[curIdx] = jx * 0.94;
          }
          this.updated[curIdx] = 1;
          return;
        }
      } else {
        const bEl = ELEMENTS[this.type[ny * w + x]];
        const prevFall = this.liqFall[i];
        if (this.type[i] === EL.NITR && bEl.state === STATE.SOLID && prevFall >= 3.2) {
          this.explode(x, y, 11, 1.45, 1700, 0.7);
          return;
        }
        if (prevFall >= 1.8 && Math.abs(this.liqVx[i]) < 0.4) {
          this.liqVx[i] = ((this.rand() & 1) ? 1 : -1) * Math.min(2.2, prevFall * 0.45 * (1 - visc * 0.6));
        }
        this.liqFall[i] = 0;
      }
    } else if (this.handleOutOfBounds(i)) {
      return;
    }

    // 2. Horizontal jet momentum with decay
    if (Math.abs(this.liqVx[i]) > 0.25) {
      const jDir = this.liqVx[i] > 0 ? 1 : -1;
      const jSteps = Math.min(5, Math.max(1, Math.round(Math.abs(this.liqVx[i]))));
      let curIdx = i;
      let curX = x;
      let movedH = false;

      for (let s = 0; s < jSteps; s++) {
        const nx = this.resolveX(curX + jDir);
        if (nx < 0 || nx >= w) {
          this.liqVx[curIdx] = 0;
          break;
        }
        const ni = y * w + nx;
        const pass = this._canLiquidPass(ni, el);
        if (pass === 1 || (pass === 2 && this.randFloat() < 0.65)) {
          this.swapCells(curIdx, ni);
          curIdx = ni;
          curX = nx;
          movedH = true;
          this.markChunk(curX, y);
        } else {
          this.liqVx[curIdx] = 0;
          break;
        }
      }

      const decayed = this.liqVx[curIdx] * Math.max(0.4, 0.86 - visc * 0.22);
      this.liqVx[curIdx] = Math.abs(decayed) < 0.15 ? 0 : decayed;
      if (movedH) {
        this.updated[curIdx] = 1;
        return;
      }
    }

    const d1 = (this.rand() & 1) ? 1 : -1;

    // 3. Hydrostatic pressure lateral spouts (deeper tank holes shoot farther)
    const head = this.liqHead[i];
    if (head > 2) {
      const jet = Math.min(4.5, Math.sqrt(head) * 0.42 * (1 - visc * 0.7));
      if (jet >= 0.45) {
        for (let k = 0; k < 2; k++) {
          const dir = k === 0 ? d1 : -d1;
          const nx = this.resolveX(x + dir);
          if (nx < 0 || nx >= w) continue;
          const ni = y * w + nx;
          const pass = this._canLiquidPass(ni, el);
          if (pass === 1 || (pass === 2 && this.randFloat() < 0.6)) {
            this.liqVx[i] = dir * jet;
            this.swapCells(i, ni);
            this.markChunk(nx, y);
            this.updated[ni] = 1;
            return;
          }
        }
      }
    }

    // 4. Diagonal drop
    if (ny >= 0 && ny < h) {
      for (let k = 0; k < 2; k++) {
        const dx = k === 0 ? d1 : -d1;
        const nx = this.resolveX(x + dx);
        if (nx < 0 || nx >= w) continue;
        const diagIdx = ny * w + nx;
        const pass = this._canLiquidPass(diagIdx, el);
        if (pass === 1 || (pass === 2 && this.randFloat() < 0.75)) {
          this.swapCells(i, diagIdx);
          this.markChunk(nx, ny);
          this.updated[diagIdx] = 1;
          return;
        }
      }
    }

    // 5. Surface leveling scan (finds lower openings across surface row) + lateral spread
    const disp = el.dispersion || 4;
    const scanMax = Math.min(12, Math.max(2, Math.round(disp * 1.8 * (1 - visc * 0.5))));
    let dropDir = 0;
    let bestDropDist = 999;

    if (ny >= 0 && ny < h) {
      for (let k = 0; k < 2; k++) {
        const dir = k === 0 ? d1 : -d1;
        for (let s = 1; s <= scanMax; s++) {
          const sx = this.resolveX(x + dir * s);
          if (sx < 0 || sx >= w) break;
          const si = y * w + sx;
          const sType = this.type[si];
          const pass = this._canLiquidPass(si, el);
          if (pass) {
            if (this._canLiquidPass(ny * w + sx, el)) {
              if (s < bestDropDist) {
                bestDropDist = s;
                dropDir = dir;
              }
              break;
            }
          } else if (sType === el.id) {
            // Continue scanning across same-liquid surface to find a lower edge
            if (this._canLiquidPass(ny * w + sx, el)) {
              if (s < bestDropDist) {
                bestDropDist = s;
                dropDir = dir;
              }
              break;
            }
          } else {
            break;
          }
        }
      }
    }

    const dir = dropDir !== 0 ? dropDir : d1;
    let bestIdx = -1;
    let bestX = x;
    for (let s = 1; s <= disp; s++) {
      const nx = this.resolveX(x + dir * s);
      if (nx < 0 || nx >= w) break;
      const si = y * w + nx;
      const pass = this._canLiquidPass(si, el);
      if (pass === 1 || (pass === 2 && this.randFloat() < 0.45)) {
        bestIdx = si;
        bestX = nx;
      } else {
        break;
      }
    }

    if (bestIdx !== -1) {
      this.swapCells(i, bestIdx);
      this.markChunk(bestX, y);
      this.updated[bestIdx] = 1;
    } else if (dropDir !== 0) {
      // Blocked by same liquid on the way to a drop-off: swap with adjacent same-liquid or nudge
      const adjX = this.resolveX(x + dropDir);
      if (adjX >= 0 && adjX < w && this.type[y * w + adjX] === el.id) {
        this.markChunk(adjX, y);
      }
    }
  }

  // --- Billowy Cohesive Gas Movement ---
  moveGas(x, y, i, el) {
    const w = this.width;
    const h = this.height;
    const selfType = el.id;

    let sameCount = 0;
    let pullX = 0;
    let pullY = 0;

    for (let oy = -2; oy <= 2; oy += 2) {
      const sy = y + oy;
      if (sy < 0 || sy >= h) continue;
      const sRow = sy * w;
      for (let ox = -2; ox <= 2; ox += 2) {
        if (ox === 0 && oy === 0) continue;
        const sx = this.resolveX(x + ox);
        if (sx >= 0 && sx < w && this.type[sRow + sx] === selfType) {
          sameCount++;
          pullX += ox;
          pullY += oy;
        }
      }
    }
    if (x > 0 && this.type[i - 1] === selfType) { sameCount++; pullX -= 1; }
    if (x < w - 1 && this.type[i + 1] === selfType) { sameCount++; pullX += 1; }
    if (y > 0 && this.type[i - w] === selfType) { sameCount++; pullY -= 1; }
    if (y < h - 1 && this.type[i + w] === selfType) { sameCount++; pullY += 1; }

    const tempBias = (this.temp[i] - 22) * 0.004;
    const netDensity = el.density - tempBias;
    let dy = 0;
    if (netDensity < 0.72) {
      dy = this.randFloat() < 0.72 ? -1 : 0;
    } else if (netDensity > 1.15) {
      dy = this.randFloat() < 0.72 ? 1 : 0;
    } else {
      const r = this.randFloat();
      dy = r < 0.28 ? -1 : r < 0.52 ? 1 : 0;
    }

    if (this.settings.gravityMode === 'up') dy = -dy;
    if (this.settings.gravityMode === 'zero') dy = this.randInt(3) - 1;

    let dx = 0;
    if (sameCount <= 2 && (pullX !== 0 || pullY !== 0)) {
      dx = pullX > 0 ? 1 : pullX < 0 ? -1 : 0;
      if (this.randFloat() < 0.65) {
        dy = pullY > 0 ? 1 : pullY < 0 ? -1 : dy;
      }
    } else if (sameCount >= 5) {
      const curl = ((x >> 2) + (y >> 2) + (this.tickCount >> 2)) & 3;
      dx = curl === 0 ? 1 : curl === 1 ? -1 : (this.randInt(3) - 1);
    } else {
      dx = this.randInt(3) - 1;
    }

    if (this.settings.airEnabled) {
      const ai = (y >> 2) * this.aw + (x >> 2);
      const avx = this.airVx[ai];
      const avy = this.airVy[ai];
      if (Math.abs(avx) > 0.35) dx = Math.sign(avx);
      if (Math.abs(avy) > 0.55) dy = Math.sign(avy);
    }

    const nx = this.resolveX(x + dx);
    const ny = y + dy;
    if (nx < 0 || nx >= w || ny < 0 || ny >= h) {
      if (this.settings.edgeMode === 'void') {
        this.type[i] = EL.EMPT;
        this.particleCount--;
      } else if (dx !== 0) {
        const lx = this.resolveX(x + (this.rand() & 1 ? 1 : -1));
        if (lx >= 0 && lx < w && this.type[y * w + lx] === EL.EMPT) {
          this.swapCells(i, y * w + lx);
        }
      }
      return;
    }

    const ni = ny * w + nx;
    const targetEl = ELEMENTS[this.type[ni]];
    if (
      this.type[ni] === EL.EMPT ||
      (targetEl.state === STATE.GAS && ((dy < 0 && targetEl.density > el.density) || (dy > 0 && targetEl.density < el.density)))
    ) {
      this.swapCells(i, ni);
      this.markChunk(nx, ny);
    } else if (dy !== 0) {
      const side = (this.rand() & 1) ? 1 : -1;
      const sx = this.resolveX(x + side);
      if (sx >= 0 && sx < w && this.type[y * w + sx] === EL.EMPT) {
        this.swapCells(i, y * w + sx);
        this.markChunk(sx, y);
      }
    }
  }

  // --- New Nuclear & Enrichment Behaviors ---
  stepRTG(x, y, i) {
    let fueled = this.temp[i] > 90 || this.radCharge[i] > 30;
    if (!fueled) {
      for (let d = 0; d < 4; d++) {
        const nx = this.resolveX(x + DX4[d]);
        const ny = y + DY4[d];
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * this.width + nx;
        const nt = this.type[ni];
        if (
          nt === EL.PLUT || nt === EL.RADM || nt === EL.AMRC || nt === EL.ENRC ||
          nt === EL.TRIT || nt === EL.NUKW || nt === EL.URAN || this.radCharge[ni] > 35
        ) {
          fueled = true;
          break;
        }
      }
    }
    if (!fueled || (this.tickCount % 8) !== 0) return;

    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.WIRE || nt === EL.PSCN || nt === EL.METL || nt === EL.COPP || nt === EL.INST) {
        if (nt === EL.INST) {
          this.sparkInstantWire(nx, ny);
        } else {
          this.ctype[ni] = nt;
          this.type[ni] = EL.SPRK;
          this.life[ni] = 4;
        }
      }
    }
  }

  stepControlRod(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.PLUT || nt === EL.URAN || nt === EL.ENRC || nt === EL.DEUT) {
        if (this.life[ni] > 0) this.life[ni] = Math.max(0, this.life[ni] - 8);
      }
      if (this.temp[ni] > 60) {
        this.temp[ni] -= (this.temp[ni] - 40) * 0.08;
      }
    }
  }

  stepAmericium(x, y, i) {
    if (this.randFloat() < 0.028) this.spawnRadiationRay(x, y, 1.05, 60);
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if ((nt === EL.O2 || nt === EL.GAS || nt === EL.TRIT) && this.randFloat() < 0.012) {
        this.type[ni] = EL.SPRK;
        this.ctype[ni] = EL.EMPT;
        this.life[ni] = 4;
      } else if ((nt === EL.WIRE || nt === EL.PSCN) && this.randFloat() < 0.04) {
        this.ctype[ni] = nt;
        this.type[ni] = EL.SPRK;
        this.life[ni] = 4;
      } else if (nt === EL.VIBR && (this.tickCount & 1)) {
        this.life[ni] = Math.min(1000, this.life[ni] + 1);
      }
    }
  }

  stepTritium(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.DEUT && (this.temp[i] > 100 || this.temp[ni] > 100 || this.life[ni] > 25)) {
        this.blueFlash = Math.max(this.blueFlash, 0.95);
        this.flashX = nx;
        this.flashY = ny;
        this.explode(nx, ny, 18, 2.5, 5800, 0.72, 1);
        this.emitRadiationBurst(nx, ny, 28, 2.8, 95);
        for (let d2 = 0; d2 < 8; d2++) {
          const hx = this.resolveX(nx + DX8[d2]);
          const hy = ny + DY8[d2];
          if (this.inBounds(hx, hy)) this.setCell(hx, hy, EL.HELI, { temp: 180 });
        }
        return;
      }
      if (nt === EL.WATR && this.randFloat() < 0.02) {
        this.convertCell(ni, EL.HWTR);
      }
    }
  }

  stepNuclearWaste(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.WATR || nt === EL.SLTW) {
        this.temp[ni] += 28;
        this.radCharge[ni] = Math.min(255, this.radCharge[ni] + 6);
      } else if ((nt === EL.WOOD || nt === EL.IRON || nt === EL.BRMT || nt === EL.BGLA) && this.randFloat() < 0.02) {
        this.type[ni] = EL.EMPT;
        this.particleCount--;
      }
    }
  }

  stepHelium(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.FIRE) {
        this.type[ni] = EL.SMKE;
        this.life[ni] = 24;
      } else if (this.temp[ni] > 60) {
        this.temp[ni] -= Math.min(18, (this.temp[ni] - 35) * 0.12);
      }
    }
  }

  checkExplosiveEnrichment(x, y, i) {
    if (this.radCharge[i] >= 120) return;
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.ENRC || nt === EL.PLUT || nt === EL.RADM || nt === EL.TRIT || nt === EL.NUKW || this.radCharge[ni] > 80) {
        this.radCharge[i] = Math.min(255, this.radCharge[i] + 45);
        this.markChunk(x, y);
      }
    }
  }

  // --- Vibranium Energy Absorption, Resonance & Self-Detonating Bombs ---
  stepVibranium(x, y, i) {
    if (this.temp[i] > 70) {
      const absorbed = (this.temp[i] - 70) * 0.08;
      this.life[i] = Math.min(1000, this.life[i] + Math.max(1, absorbed | 0));
      this.temp[i] -= absorbed * 0.5;
    }

    const halfTick = (this.tickCount & 1) === 0;
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (nx < 0 || nx >= this.width || ny < 0 || ny >= this.height) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];

      if (halfTick) {
        if (nt === EL.PLUT) this.life[i] = Math.min(1000, this.life[i] + 1);
        else if (nt === EL.RADM) this.life[i] = Math.min(1000, this.life[i] + 2);
        else if (nt === EL.DEUT) this.life[i] = Math.min(1000, this.life[i] + 1);
        else if (nt === EL.URAN) this.life[i] = Math.min(1000, this.life[i] + 1);
        else if (nt === EL.FIRE || nt === EL.LAVA || nt === EL.PLSM) {
          this.life[i] = Math.min(1000, this.life[i] + 2);
        }
      }
      if (nt === EL.VIBR) {
        const diff = this.life[ni] - this.life[i];
        if (diff > 4) {
          const share = diff >> 2;
          this.life[i] += share;
          this.life[ni] -= share;
        }
      }
    }

    if (this.life[i] >= 650) {
      this.detonateVibranium(x, y);
    }
  }

  // --- Specific Element Behaviors ---
  stepCloner(x, y, i) {
    let cloned = this.ctype[i];
    if (cloned === 0) {
      for (let d = 0; d < 8; d++) {
        const nx = this.resolveX(x + DX8[d]);
        const ny = y + DY8[d];
        if (!this.inBounds(nx, ny)) continue;
        const nt = this.type[ny * this.width + nx];
        if (nt !== EL.EMPT && nt !== EL.CLNE && nt !== EL.BCLN && nt !== EL.WALL && nt !== EL.VOID && nt !== EL.DMND) {
          this.ctype[i] = nt;
          cloned = nt;
          break;
        }
      }
    }
    if (cloned > 0 && this.randFloat() < 0.32) {
      const d = this.randInt(8);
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
    const r = 18;
    if (this.settings.airEnabled) {
      this.addAirForce(x, y, 0, 0, polarity * 2.5, 4);
    }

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

    for (let s = 0; s < 14; s++) {
      const dx = this.randInt(r * 2 + 1) - r;
      const dy = this.randInt(r * 2 + 1) - r;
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
      this.markChunk(px, py);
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
        nt === EL.VIBR || (nt === EL.SWCH && this.life[ni] >= 10)
      ) {
        this.ctype[ni] = nt;
        this.type[ni] = EL.SPRK;
        this.life[ni] = 4;
        this.updated[ni] = 1;
        this.markChunk(nx, ny);
      }
    }
  }

  stepSpark(x, y, i) {
    const orig = this.ctype[i];
    if (this.life[i] === 4 && orig !== EL.EMPT) {
      for (let d = 0; d < 8; d++) {
        const nx = this.resolveX(x + DX8[d]);
        const ny = y + DY8[d];
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * this.width + nx;
        const nt = this.type[ni];
        if (nt === EL.EMPT || nt === EL.SPRK) continue;

        if (nt === EL.C4) { this.explode(nx, ny, 16, 1.8, 2200, 0.75); continue; }
        if (nt === EL.NITR || nt === EL.BOMB) { this.explode(nx, ny, 13, 1.5, 1700, 0.7); continue; }
        if (nt === EL.GUNP) { this.explode(nx, ny, 6, 0.9, 1100, 0.8); continue; }
        if (nt === EL.THRM) { this.temp[ni] = 700; continue; }
        if (nt === EL.VIBR) {
          this.life[ni] = Math.min(1000, this.life[ni] + 55);
          this.ctype[ni] = EL.VIBR;
          this.type[ni] = EL.SPRK;
          this.life[ni] = 4;
          this.updated[ni] = 1;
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
        if (nt === EL.HEAT) { this.temp[ni] = Math.min(2500, this.temp[ni] + 350); continue; }
        if (nt === EL.COOL) { this.temp[ni] = Math.max(-260, this.temp[ni] - 80); continue; }
        if (nt === EL.FAN) { this.addAirForce(nx, ny - 4, 0, -8, 4, 3); continue; }
        if (nt === EL.INST) { this.sparkInstantWire(nx, ny); continue; }
        if (nt === EL.SWCH) {
          if (orig === EL.PSCN) this.life[ni] = 10;
          else if (orig === EL.NSCN) this.life[ni] = 0;
          else if (this.life[ni] >= 10) {
            this.ctype[ni] = EL.SWCH;
            this.type[ni] = EL.SPRK;
            this.life[ni] = 4;
            this.updated[ni] = 1;
          }
          continue;
        }
        if (orig === EL.NSCN && nt === EL.PSCN) continue;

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
        this.life[i] = orig === EL.SWCH ? 10 : orig === EL.VIBR ? 120 : 0;
      }
    }
  }

  stepLightning(x, y, i) {
    this.life[i]--;
    this.temp[i] = 3500;
    this.addAirForce(x, y, (this.randFloat() - 0.5) * 4, 2, 3.5, 2);

    if (this.life[i] <= 0) {
      this.type[i] = EL.EMPT;
      this.particleCount--;
      return;
    }

    const dx = this.randInt(3) - 1;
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
      this.type[i] = EL.PLSM;
      this.life[i] = 6;
      this.setCell(nx, ny, EL.THDR, { life: this.life[i] });
      this.updated[ni] = 1;
      if (this.randFloat() < 0.09) {
        const bx = this.resolveX(x + (this.rand() & 1 ? -1 : 1));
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
    const vx = this.vx[i] + (this.randFloat() - 0.5) * 0.12;
    const vy = Math.max(-3.6, this.vy[i] - 0.18);
    this.vx[i] = vx;
    this.vy[i] = vy;

    if (this.inBounds(x, y + 1) && this.type[(y + 1) * this.width + x] === EL.EMPT) {
      this.setCell(x, y + 1, this.randFloat() < 0.7 ? EL.FIRE : EL.SMKE);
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
      if (this.randFloat() < 0.35 && this.inBounds(x, y + 1) && this.type[(y + 1) * this.width + x] === EL.EMPT) {
        this.setCell(x, y + 1, EL.FIRE, { life: 12 });
      }
      if (this.life[i] <= 0) {
        const hue = this.ctype[i] || (1 + this.randInt(6));
        this.emitEvent('explosion', 0.35);
        this.addAirForce(x, y, 0, 0, 4, 2);
        const burstCount = 26;
        for (let k = 0; k < burstCount; k++) {
          const ang = (k / burstCount) * Math.PI * 2 + (this.randFloat() - 0.5) * 0.2;
          const spd = 1.6 + this.randFloat() * 2.1;
          const sx = this.resolveX(Math.round(x + Math.cos(ang) * 2));
          const sy = Math.round(y + Math.sin(ang) * 2);
          if (this.inBounds(sx, sy) && this.type[sy * this.width + sx] === EL.EMPT) {
            this.setCell(sx, sy, EL.FIRE, {
              life: 24 + this.randInt(18),
              ctype: hue,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
            });
          }
        }
        this.type[i] = EL.PLSM;
        this.life[i] = 8;
      }
    }
  }

  stepNeutron(x, y, i) {
    this.life[i]--;
    if (this.randFloat() < 0.1) this.spawnRadiationRay(x, y, 1.3, 55);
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

    if (nt === EL.CTRL) {
      this.type[i] = EL.EMPT;
      this.particleCount--;
      this.temp[ni] += 25;
      return;
    }

    if (nt === EL.PLUT) {
      this.life[ni] = Math.min(250, this.life[ni] + 55);
      this.temp[ni] += 90;
      if (this.life[ni] >= 95) {
        this.triggerCriticality(nx, ny);
      } else {
        this.emitRadiationBurst(nx, ny, 4, 1.4, 65);
      }
      return;
    }

    if (nt === EL.ENRC) {
      this.life[ni] = Math.min(250, this.life[ni] + 40);
      this.temp[ni] += 70;
      if (this.life[ni] >= 75) {
        this.type[ni] = EL.PLUT;
        this.life[ni] = 20;
      }
      return;
    }

    if (nt === EL.DEUT) {
      this.blueFlash = Math.max(this.blueFlash, 0.8);
      this.flashX = nx;
      this.flashY = ny;
      this.explode(nx, ny, 12, 1.65, 4200, 0.6);
      this.emitRadiationBurst(nx, ny, 24, 2.5, 90);
      return;
    }

    if (nt === EL.VIBR) {
      this.life[ni] = Math.min(1000, this.life[ni] + 90);
      this.vx[i] = -this.vx[i];
      this.vy[i] = -this.vy[i];
      return;
    }

    if (nt === EL.URAN) {
      this.temp[ni] += 95;
      if (this.randFloat() < 0.25) {
        this.vx[i] = -this.vx[i];
        this.vy[i] = -this.vy[i];
        return;
      }
    }

    if (nt === EL.WATR || nt === EL.SLTW || nt === EL.HWTR) {
      this.temp[ni] += 25;
      this.vx[i] *= nt === EL.HWTR ? 0.68 : 0.82;
      this.vy[i] *= nt === EL.HWTR ? 0.68 : 0.82;
    }

    if (nt === EL.EMPT) {
      this.swapCells(i, ni);
    } else if (nt === EL.WALL || nt === EL.DMND) {
      this.vx[i] = -this.vx[i];
      this.vy[i] = -this.vy[i];
    } else {
      this.vx[i] += (this.randFloat() - 0.5) * 0.4;
      this.vy[i] += (this.randFloat() - 0.5) * 0.4;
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

    if (nt === EL.CLOR || nt === EL.H2) {
      for (let d = 0; d < 4; d++) {
        const ax = this.resolveX(nx + DX4[d]);
        const ay = ny + DY4[d];
        if (!this.inBounds(ax, ay)) continue;
        const ai = ay * this.width + ax;
        if ((nt === EL.CLOR && this.type[ai] === EL.H2) || (nt === EL.H2 && this.type[ai] === EL.CLOR)) {
          this.type[ni] = EL.ACVG;
          this.type[ai] = EL.ACVG;
          this.temp[ni] = 160;
          this.type[i] = EL.EMPT;
          this.particleCount--;
          return;
        }
      }
    }

    if (nt === EL.VIBR) {
      this.life[ni] = Math.min(1000, this.life[ni] + 24);
      this.type[i] = EL.EMPT;
      this.particleCount--;
      return;
    }

    if (nt === EL.EMPT || nEl.transparent || nEl.state === STATE.GAS) {
      if (nt === EL.GLAS || nt === EL.BGLA) {
        this.ctype[i] = 1 + this.randInt(5);
      }
      this.swapCells(i, ni);
    } else if (nEl.reflective) {
      if (this.rand() & 1) this.vx[i] = -this.vx[i];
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

      if (nt === EL.WATR || nt === EL.SLTW || nt === EL.CO2 || nt === EL.LN2 || nt === EL.DRYC) {
        this.type[i] = nt === EL.WATR ? EL.STEA : EL.SMKE;
        this.life[i] = 45;
        if (nt === EL.WATR && this.randFloat() < 0.35) this.type[ni] = EL.STEA;
        return;
      }

      if (nt === EL.LO2) {
        this.explode(nx, ny, 7, 1.1, 1600, 0.9);
        return;
      }

      if (nEl.flammability > 0 && this.randFloat() < nEl.flammability * 0.18) {
        if (nt === EL.C4) { this.explode(nx, ny, 16, 1.8, 2200, 0.75); return; }
        if (nt === EL.NITR) { this.explode(nx, ny, 11, 1.4, 1700, 0.7); return; }
        if (nt === EL.GUNP) { this.explode(nx, ny, 6, 0.9, 1100, 0.8); return; }
        if (nt === EL.H2 || nt === EL.GAS) { this.explode(nx, ny, nt === EL.H2 ? 8 : 5, 0.95, 1300, 0.85); return; }
        if (nt === EL.THRM) {
          this.type[ni] = EL.LAVA;
          this.temp[ni] = 2850;
          return;
        }
        if (nt === EL.WOOD || nt === EL.COAL) {
          if (this.randFloat() < 0.08) {
            this.type[ni] = this.randFloat() < 0.4 ? EL.ASH : EL.FIRE;
            this.life[ni] = 48;
            this.temp[ni] = 900;
          }
        } else {
          this.type[ni] = EL.FIRE;
          this.life[ni] = 32 + this.randInt(25);
          this.temp[ni] = 900;
        }
      }
    }

    if (this.life[i] <= 0) {
      if (this.randFloat() < 0.35) {
        this.type[i] = EL.SMKE;
        this.life[i] = 90 + this.randInt(70);
      } else {
        this.type[i] = EL.EMPT;
        this.particleCount--;
      }
    }
  }

  stepPlasma(x, y, i) {
    this.life[i]--;
    this.temp[i] = Math.max(this.temp[i], 3800);
    if (this.randFloat() < 0.04) this.spawnRadiationRay(x, y, 0.85, 45);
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
        if (this.randFloat() < 0.18) {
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
      if (nt === EL.WATR || nt === EL.SLTW || nt === EL.HWTR) {
        this.convertCell(i, EL.STNE);
        this.temp[i] = 350;
        this.convertCell(ni, EL.STEA);
        this.temp[ni] = 140;
        return;
      }
      if (nt === EL.ICE || nt === EL.SNOW) {
        this.convertCell(ni, EL.WATR);
        this.temp[i] -= 180;
      }
      if (this.temp[i] > 2000 && (nt === EL.METL || nt === EL.IRON || nt === EL.STNE)) {
        this.temp[ni] += 260;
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

      if (selfType === EL.WATR && nt === EL.SALT && this.randFloat() < 0.12) {
        this.convertCell(i, EL.SLTW);
        this.type[ni] = EL.EMPT;
        this.particleCount--;
        return;
      }
      if (selfType === EL.WATR && nt === EL.ASH && this.randFloat() < 0.14) {
        this.type[ni] = EL.SOIL;
        this.convertCell(i, EL.EMPT);
        this.particleCount--;
        return;
      }
      if (nt === EL.IRON && this.randFloat() < 0.004) {
        this.type[ni] = EL.BRMT;
      }
      if (nt === EL.ACID && this.randFloat() < 0.05) {
        this.convertCell(ni, EL.WATR);
        this.temp[i] += 15;
      }
      if (nt === EL.CO2 && this.settings.pressureEnabled && Math.abs(this.airPress[(y >> 2) * this.aw + (x >> 2)]) > 1.3 && this.randFloat() < 0.08) {
        this.type[ni] = EL.BUBB;
        this.life[ni] = 160;
      }
    }
  }

  stepAcid(x, y, i, isVapor = false) {
    const chance = isVapor ? 0.07 : 0.16;
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.EMPT || ELEMENTS[nt].acidResist) continue;

      if (nt === EL.URAN && this.randFloat() < chance) {
        this.type[ni] = EL.ENRC;
        this.temp[ni] += 30;
        this.type[i] = EL.SMKE;
        this.life[i] = 28;
        return;
      }

      if (this.randFloat() < chance) {
        this.emitEvent('acid', 0.15);
        this.type[ni] = this.randFloat() < 0.45 ? EL.H2 : EL.EMPT;
        if (this.type[ni] === EL.EMPT) this.particleCount--;
        this.temp[i] += 18;
        if (this.randFloat() < 0.45) {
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

  stepDryIce(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      this.temp[ni] = Math.max(-95, this.temp[ni] - 12);
      if (this.type[ni] === EL.WATR && this.randFloat() < 0.08) {
        if (y > 0 && this.type[(y - 1) * this.width + x] === EL.EMPT) {
          this.setCell(x, y - 1, EL.CO2);
        }
      }
    }
  }

  stepLO2(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      this.temp[ni] = Math.max(-195, this.temp[ni] - 15);
      if (nt === EL.FIRE || nt === EL.PLSM || nt === EL.LAVA) {
        this.explode(x, y, 9, 1.35, 1900, 0.9);
        return;
      }
    }
  }

  stepChlorine(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.MITE || nt === EL.VIRS) {
        this.type[ni] = EL.EMPT;
        this.particleCount--;
      } else if (nt === EL.PLNT && this.randFloat() < 0.05) {
        this.type[ni] = EL.ASH;
      } else if (nt === EL.IRON && this.randFloat() < 0.03) {
        this.type[ni] = EL.BRMT;
      } else if (nt === EL.H2 && (this.temp[i] > 180 || this.randFloat() < 0.005)) {
        this.type[i] = EL.ACVG;
        this.type[ni] = EL.ACVG;
        this.temp[i] += 60;
        return;
      }
    }
  }

  stepAsh(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      if (this.type[ni] === EL.WATR && this.randFloat() < 0.14) {
        this.type[i] = EL.SOIL;
        this.convertCell(ni, EL.EMPT);
        this.particleCount--;
        return;
      }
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
        this.convertCell(ni, EL.WATR);
      } else if (nt === EL.OIL && this.randFloat() < 0.08) {
        this.convertCell(ni, EL.BUBB);
        this.life[ni] = 160;
      } else if (nt === EL.WATR && this.randFloat() < 0.015) {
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
    if (this.randFloat() > 0.14 * bioRate) return;
    let onSoil = false;
    let hasWater = false;
    for (let d = 0; d < 8; d++) {
      const nx = this.resolveX(x + DX8[d]);
      const ny = y + DY8[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.WATR) {
        this.type[ni] = EL.EMPT;
        this.particleCount--;
        hasWater = true;
      } else if (nt === EL.SOIL) {
        onSoil = true;
      }
    }
    if (hasWater || onSoil) {
      this.type[i] = EL.PLNT;
      this.life[i] = onSoil ? 28 : 16;
      this.ctype[i] = 0;
    }
  }

  stepPlant(x, y, i, bioRate) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      if (this.type[ni] === EL.WATR && this.life[i] < 24) {
        this.type[ni] = EL.EMPT;
        this.particleCount--;
        this.life[i] += 8;
      }
    }

    if (this.life[i] > 0 && this.randFloat() < 0.08 * bioRate) {
      const dx = this.randInt(3) - 1;
      const gx = this.resolveX(x + dx);
      const gy = y - 1;
      if (this.inBounds(gx, gy) && this.type[gy * this.width + gx] === EL.EMPT) {
        const isFlower = this.life[i] <= 2 && this.randFloat() < 0.45;
        this.setCell(gx, gy, EL.PLNT, {
          life: isFlower ? 0 : this.life[i] - 1,
          ctype: isFlower ? 1 + this.randInt(5) : 0,
        });
        this.life[i] = Math.max(0, this.life[i] - 2);
      }
    }
  }

  stepFungus(x, y, i, bioRate) {
    if (this.randFloat() > 0.045 * bioRate) return;
    const d = this.randInt(8);
    const nx = this.resolveX(x + DX8[d]);
    const ny = y + DY8[d];
    if (!this.inBounds(nx, ny)) return;
    const ni = ny * this.width + nx;
    const nt = this.type[ni];
    if (nt === EL.WOOD || nt === EL.PLNT || nt === EL.SEED || nt === EL.FLSH) {
      this.type[ni] = EL.FUNG;
      this.ctype[ni] = 1 + this.randInt(3);
    } else if (nt === EL.EMPT && this.randFloat() < 0.12) {
      this.setCell(nx, ny, EL.FUNG, { ctype: 1 });
    }
  }

  stepMite(x, y, i, bioRate) {
    const dir = (this.ctype[i] & 1) ? 1 : -1;
    let moved = false;

    for (let d = 0; d < 8; d++) {
      const nx = this.resolveX(x + DX8[d]);
      const ny = y + DY8[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];

      if (nt === EL.FIRE || nt === EL.ACID || nt === EL.LAVA || nt === EL.LN2 || nt === EL.CLOR) {
        this.type[i] = EL.EMPT;
        this.particleCount--;
        return;
      }

      if (nt === EL.WOOD || nt === EL.PLNT || nt === EL.SEED || nt === EL.FUNG || nt === EL.HONY || nt === EL.FLSH) {
        if (this.randFloat() < 0.25 * bioRate) {
          this.type[ni] = this.randFloat() < 0.3 ? EL.MITE : EL.EMPT;
          if (this.type[ni] === EL.EMPT) this.particleCount--;
          return;
        }
      }
    }

    if (this.randFloat() < 0.65) {
      const nx = this.resolveX(x + dir);
      const ny = y - (this.randFloat() < 0.35 ? 1 : 0);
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
    if (this.randFloat() > 0.08 * bioRate) return;
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.HONY || (nt === EL.WATR && this.randFloat() < 0.3)) {
        this.type[ni] = (this.rand() & 1) ? EL.YEST : EL.CO2;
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
    if (this.randFloat() > 0.08 * bioRate) return;
    const d = this.randInt(4);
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
      nt !== EL.CLNE &&
      nt !== EL.VIBR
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

  stepH2(x, y, i) {
    for (let d = 0; d < 4; d++) {
      const nx = this.resolveX(x + DX4[d]);
      const ny = y + DY4[d];
      if (!this.inBounds(nx, ny)) continue;
      const ni = ny * this.width + nx;
      const nt = this.type[ni];
      if (nt === EL.FIRE || nt === EL.SPRK || nt === EL.PLSM) {
        this.explode(x, y, 8, 1.15, 1400, 0.8);
        return;
      }
    }
  }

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
    this.markAllChunks();
    return true;
  }
}
