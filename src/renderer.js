import { EL, ELEMENTS, STATE } from './elements.js?v=5.8';

export const VIEW_MODES = [
  { id: 0, name: 'Fancy', short: 'FNC', desc: 'Billowy clouds, fire glow, Cherenkov shimmer, and thermal tint' },
  { id: 1, name: 'Crisp', short: 'CRP', desc: 'Clean flat pixel colors with subtle grain' },
  { id: 2, name: 'Thermal', short: 'THM', desc: 'Infrared temperature map (-200°C to 2500°C)' },
  { id: 3, name: 'Pressure', short: 'PRS', desc: 'Air pressure overlay (blue vacuum / red compression)' },
  { id: 4, name: 'Velocity', short: 'VEL', desc: 'Airflow speed and direction field' },
  { id: 5, name: 'Glow', short: 'GLW', desc: 'Luminescent bloom on fire, plasma, vibranium, and radiation' },
  { id: 6, name: 'Life / Age', short: 'LIF', desc: 'Visualizes particle charge, criticality, and velocity' },
  { id: 7, name: 'No-Noise', short: 'FLT', desc: 'Pure solid element colors for crisp circuit inspection' },
  { id: 8, name: 'Electric', short: 'ELC', desc: 'Highlights conductors, silicon diodes, switches, and sparks' },
  { id: 9, name: 'Nuclear', short: 'NUC', desc: 'Highlights isotopes, Vibranium, neutrons, and active radiation field' },
];

const FLOWER_PALETTE = [
  [62, 201, 92],
  [255, 92, 138],
  [255, 214, 70],
  [180, 122, 255],
  [92, 225, 255],
  [255, 145, 77],
];

const FIREWORK_PALETTE = [
  [255, 111, 31],
  [255, 77, 148],
  [82, 242, 255],
  [255, 232, 77],
  [138, 255, 110],
  [188, 122, 255],
  [255, 255, 255],
];

// Precomputed 256-entry sine LUT for zero-overhead water/bubble/highlight shimmer
const SIN_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  SIN_LUT[i] = Math.sin((i / 256) * Math.PI * 2);
}

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function pack(r, g, b, a = 255) {
  return ((a & 255) << 24) | (clamp255(b) << 16) | (clamp255(g) << 8) | clamp255(r);
}

function tempToColor(temp) {
  const t = Math.max(0, Math.min(1, (temp + 180) / 1800));
  let r = 0, g = 0, b = 0;
  if (t < 0.2) {
    const k = t / 0.2;
    r = 15 * (1 - k);
    g = 80 * k;
    b = 140 + 115 * k;
  } else if (t < 0.45) {
    const k = (t - 0.2) / 0.25;
    r = 20 + 40 * k;
    g = 80 + 150 * k;
    b = 255 * (1 - k);
  } else if (t < 0.7) {
    const k = (t - 0.45) / 0.25;
    r = 60 + 195 * k;
    g = 230 - 90 * k;
    b = 0;
  } else {
    const k = (t - 0.7) / 0.3;
    r = 255;
    g = 140 + 115 * k;
    b = 255 * k;
  }
  return pack(r, g, b);
}

export class Renderer {
  constructor(canvas, overlayCanvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.overlayCanvas = overlayCanvas;
    this.octx = overlayCanvas ? overlayCanvas.getContext('2d') : null;
    this.glowCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this.gctx = this.glowCanvas ? this.glowCanvas.getContext('2d') : null;
    this.imageData = null;
    this.buf32 = null;
    this.width = 0;
    this.height = 0;
    this.lastVisualVersion = -1;
    this.lastViewMode = -1;
    this.lastTheme = '';
    this.lastHighlight = -2;
    this.lastShowRad = false;
    this.lastWasBlank = false;
    this.overlayDirty = false;
  }

  ensureSize(w, h) {
    if (this.width === w && this.height === h && this.imageData) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.imageData = this.ctx.createImageData(w, h);
    this.buf32 = new Uint32Array(this.imageData.data.buffer);
    this.lastVisualVersion = -1;
    this.lastWasBlank = false;
    if (this.glowCanvas) {
      this.glowCanvas.width = Math.max(1, w >> 2);
      this.glowCanvas.height = Math.max(1, h >> 2);
    }
  }

  getBgRgb(theme) {
    if (theme === 'light') return [244, 234, 230];
    if (theme === 'midnight') return [5, 7, 14];
    return [11, 13, 19];
  }

  render(sim, settings, highlightElemId = -1) {
    this.ensureSize(sim.width, sim.height);
    const mode = settings.viewMode ?? 0;
    const showRad = Boolean(settings.showRadiation) || mode === 9;
    const theme = settings.theme || 'dark';
    const visVer = sim.visualVersion ?? sim.tickCount;

    // Skip redundant buffer rebuild + putImageData when simulation & render flags haven't changed
    if (
      this.lastVisualVersion === visVer &&
      this.lastViewMode === mode &&
      this.lastTheme === theme &&
      this.lastHighlight === highlightElemId &&
      this.lastShowRad === showRad &&
      mode !== 0 && mode !== 5
    ) {
      return;
    }

    const buf = this.buf32;
    const w = sim.width;
    const h = sim.height;
    const useNoise = settings.particleNoise !== false && mode !== 7;
    const useGlow = settings.glowEnabled !== false && (mode === 0 || mode === 5);
    const cloudBlend = mode === 0 || mode === 5;
    const [bgR, bgG, bgB] = this.getBgRgb(theme);
    const bgPacked = pack(bgR, bgG, bgB);
    const flash = sim.blueFlash || 0;

    // Fast blank-canvas short-circuit: 0 loop iterations & skip putImageData when already blank
    if (
      sim.particleCount === 0 &&
      flash <= 0.02 &&
      !sim.radFieldDirty &&
      !sim.airDirty &&
      !sim.heatDirty &&
      mode !== 2 &&
      mode !== 3 &&
      mode !== 4
    ) {
      if (
        this.lastWasBlank &&
        this.lastTheme === theme &&
        this.lastViewMode === mode &&
        this.lastShowRad === showRad
      ) {
        return;
      }
      buf.fill(bgPacked);
      this.ctx.putImageData(this.imageData, 0, 0);
      this.lastWasBlank = true;
      this.lastVisualVersion = visVer;
      this.lastViewMode = mode;
      this.lastTheme = theme;
      this.lastHighlight = highlightElemId;
      this.lastShowRad = showRad;
      return;
    }

    if (
      this.lastVisualVersion === visVer &&
      this.lastViewMode === mode &&
      this.lastTheme === theme &&
      this.lastHighlight === highlightElemId &&
      this.lastShowRad === showRad
    ) {
      return;
    }

    this.lastWasBlank = false;
    this.lastVisualVersion = visVer;
    this.lastViewMode = mode;
    this.lastTheme = theme;
    this.lastHighlight = highlightElemId;
    this.lastShowRad = showRad;

    const tick = sim.tickCount;
    const type = sim.type;
    const radField = sim.radField;
    const aw = sim.aw;
    const simpleBg = mode !== 2 && mode !== 3 && mode !== 4 && !showRad && flash <= 0.02;
    if (simpleBg) {
      buf.fill(bgPacked);
    }

    for (let y = 0; y < h; y++) {
      const row = y * w;
      const ayRow = (y >> 2) * aw;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        const t = type[i];
        if (t === EL.EMPT) {
          if (simpleBg) continue;
          const ai = ayRow + (x >> 2);
          if (mode === 2) {
            buf[i] = tempToColor(sim.temp[i]);
          } else if (mode === 3) {
            const p = sim.airPress[ai];
            const intensity = Math.min(220, Math.abs(p) * 28);
            buf[i] = p >= 0
              ? pack(bgR + intensity, bgG + intensity * 0.25, bgB + intensity * 0.15)
              : pack(bgR + intensity * 0.15, bgG + intensity * 0.55, bgB + intensity);
          } else if (mode === 4) {
            const avx = sim.airVx[ai];
            const avy = sim.airVy[ai];
            buf[i] = pack(
              bgR + Math.min(200, Math.abs(avx) * 22),
              bgG + Math.min(200, Math.abs(avy) * 22),
              bgB + Math.min(200, (Math.abs(avx) + Math.abs(avy)) * 12)
            );
          } else if (showRad) {
            const rv = radField[ai];
            if (rv > 0.08) {
              const gBoost = Math.min(210, rv * 18);
              buf[i] = pack(bgR + gBoost * 0.15, bgG + gBoost, bgB + gBoost * 0.45);
            } else {
              buf[i] = bgPacked;
            }
          } else {
            buf[i] = pack(bgR + flash * 55, bgG + flash * 165, bgB + flash * 255);
          }
          continue;
        }
        const ai = ayRow + (x >> 2);

        const el = ELEMENTS[t];
        let r = el.r;
        let g = el.g;
        let b = el.b;

        if (mode === 2) {
          buf[i] = tempToColor(sim.temp[i]);
          continue;
        } else if (mode === 6) {
          const v = Math.min(255, Math.abs(sim.life[i]) * 2 + (Math.hypot(sim.vx[i], sim.vy[i]) * 45));
          buf[i] = pack(40 + v * 0.85, 80 + (sim.ctype[i] * 17) % 175, 255 - v * 0.5);
          continue;
        } else if (mode === 8) {
          if (el.electric || t === EL.SPRK || t === EL.THDR || t === EL.BTRY) {
            if (t === EL.SWCH && sim.life[i] >= 10) {
              r = 90; g = 255; b = 150;
            }
          } else {
            r = (r * 0.22) | 0;
            g = (g * 0.22) | 0;
            b = (b * 0.22) | 0;
          }
        } else if (mode === 9) {
          if (el.category === 'nuclear' || t === EL.PLSM) {
            r = clamp255(r * 1.25);
            g = clamp255(g * 1.25);
            b = clamp255(b * 1.25);
          } else {
            r = (r * 0.28) | 0;
            g = (g * 0.28) | 0;
            b = (b * 0.28) | 0;
          }
        } else {
          if (t === EL.VIBR) {
            const charge = Math.min(1, Math.max(0, sim.life[i] / 650));
            if (charge < 0.35) {
              const k = charge / 0.35;
              const pulse = SIN_LUT[(tick * 6 + x + y) & 255] * 26 * k;
              r = 143 - k * 25 + pulse * 0.5;
              g = 71 + k * 75 + pulse;
              b = 255 - k * 45;
            } else if (charge < 0.75) {
              const k = (charge - 0.35) / 0.4;
              const pulse = SIN_LUT[(tick * 11 + x * 2 + y * 2) & 255] * 24;
              r = 118 * (1 - k) + 45 * k;
              g = 146 + k * 105 + pulse * 0.4;
              b = 210 * (1 - k) + 75 * k;
              // Procedural glowing green fracture cracks across the Vibranium lattice!
              const crackHash = ((x * 73 ^ y * 139) + ((x + y) >> 1) * 19) & 15;
              if (crackHash <= (1 + k * 4)) {
                r = 155 + k * 85;
                g = 255;
                b = 140 + k * 90;
              }
            } else {
              // Critical stage: completely vivid bright pulsing green right before inside-out detonation!
              const k = (charge - 0.75) / 0.25;
              const pulse = Math.abs(SIN_LUT[(tick * 16 + x + y) & 255]);
              r = 85 + k * 145 + pulse * 25;
              g = 255;
              b = 115 + k * 125 + pulse * 20;
            }
          } else if (t === EL.PLUT) {
            const crit = Math.min(1, Math.max(0, sim.life[i] / 95));
            r = 56 + crit * 140;
            g = 232 + crit * 23;
            b = 100 + crit * 155;
          } else if (t === EL.C4 || t === EL.NITR || t === EL.GUNP || t === EL.BOMB || t === EL.THRM) {
            if (sim.radCharge && sim.radCharge[i] > 40) {
              const glint = 0.5 + 0.5 * SIN_LUT[(tick * 8 + x * 3 + y * 5) & 255];
              r = r * 0.75 + 95 * glint;
              g = Math.min(255, g * 0.75 + 185 * glint);
              b = b * 0.65 + 40;
            }
          } else if (t === EL.GLAS || t === EL.BGLA) {
            if (sim.ctype[i] > 0) {
              r = 118; g = 242; b = 128; // Irradiated green Uranium glass
            }
          } else if (t === EL.PLNT && sim.ctype[i] > 0) {
            const fp = FLOWER_PALETTE[sim.ctype[i] % FLOWER_PALETTE.length];
            r = fp[0]; g = fp[1]; b = fp[2];
          } else if (t === EL.FIRE) {
            if (sim.ctype[i] > 0) {
              const fw = FIREWORK_PALETTE[sim.ctype[i] % FIREWORK_PALETTE.length];
              r = fw[0]; g = fw[1]; b = fw[2];
            } else {
              const ratio = Math.max(0, Math.min(1, sim.life[i] / 55));
              r = 255;
              g = (70 + ratio * 175) | 0;
              b = (ratio > 0.7 ? (ratio - 0.7) * 400 : 12) | 0;
            }
          } else if (t === EL.LAVA) {
            const heatNorm = Math.max(0, Math.min(1, (sim.temp[i] - 650) / 1000));
            r = 220 + heatNorm * 35;
            g = 55 + heatNorm * 145;
            b = 12 + heatNorm * 40;
          } else if (t === EL.SWCH && sim.life[i] >= 10) {
            r = 84; g = 235; b = 132;
          } else if (t === EL.SPNG && sim.life[i] > 0) {
            const damp = sim.life[i] / 6;
            r = (r * (1 - damp * 0.45)) | 0;
            g = (g * (1 - damp * 0.3)) | 0;
            b = clamp255(b + damp * 110);
          } else if (t === EL.CLNE || t === EL.BCLN) {
            if (sim.ctype[i] > 0) {
              const ce = ELEMENTS[sim.ctype[i]];
              r = ((r + ce.r) * 0.55) | 0;
              g = ((g + ce.g) * 0.55) | 0;
              b = ((b + ce.b) * 0.55) | 0;
            }
          } else if (t === EL.WATR || t === EL.SLTW || t === EL.HWTR) {
            const shimmer = SIN_LUT[((x * 10) + (y * 6) + (tick * 5)) & 255] * 10;
            r += shimmer * 0.3;
            g += shimmer * 0.6;
            b += shimmer;
            // Cherenkov blue glow in irradiated Water / Heavy Water
            const rv = radField[ai];
            if (rv > 1.8) {
              const ch = Math.min(1, (rv - 1.8) * 0.14);
              r += ch * 40;
              g += ch * 140;
              b += ch * 255;
            }
          } else if (t === EL.BUBB) {
            const lutIdx = ((x + y + tick) * 4) & 255;
            r = 190 + SIN_LUT[lutIdx] * 60;
            g = 190 + SIN_LUT[(lutIdx + 85) & 255] * 60;
            b = 220 + SIN_LUT[(lutIdx + 170) & 255] * 35;
          } else if (t === EL.PHOT && sim.ctype[i] > 0) {
            const fp = FIREWORK_PALETTE[sim.ctype[i] % FIREWORK_PALETTE.length];
            r = fp[0]; g = fp[1]; b = fp[2];
          } else if (t === EL.SPRK) {
            r = 255; g = 248; b = 120 + (sim.life[i] * 30);
          }

          // Billowy volumetric cloud shading for gases in Fancy & Glow modes
          if (cloudBlend && el.state === STATE.GAS && t !== EL.FIRE && t !== EL.PLSM) {
            let gn = 0;
            if (x > 0 && ELEMENTS[type[i - 1]].state === STATE.GAS) gn++;
            if (x < w - 1 && ELEMENTS[type[i + 1]].state === STATE.GAS) gn++;
            if (y > 0 && ELEMENTS[type[i - w]].state === STATE.GAS) gn++;
            if (y < h - 1 && ELEMENTS[type[i + w]].state === STATE.GAS) gn++;
            const alpha = gn >= 4 ? 0.88 : gn === 3 ? 0.74 : gn === 2 ? 0.56 : gn === 1 ? 0.40 : 0.28;
            r = bgR + (r - bgR) * alpha + gn * 4;
            g = bgG + (g - bgG) * alpha + gn * 4;
            b = bgB + (b - bgB) * alpha + gn * 4;
          }

          if (useNoise && el.noise > 0) {
            const n = ((sim.colorVar[i] - 128) / 128) * el.noise;
            r += n;
            g += n;
            b += n;
          }

          if (mode === 0 && sim.temp[i] > 420 && t !== EL.FIRE && t !== EL.LAVA && t !== EL.PLSM) {
            const hBoost = Math.min(1, (sim.temp[i] - 420) / 1200);
            r += hBoost * 150;
            g += hBoost * 45;
            b -= hBoost * 30;
          }

          if (mode === 5 && el.glow) {
            r *= 1.2;
            g *= 1.2;
            b *= 1.2;
          }
        }

        if (highlightElemId > 0) {
          if (t === highlightElemId) {
            const pulse = 35 + SIN_LUT[(tick * 10) & 255] * 25;
            r += pulse; g += pulse; b += pulse;
          } else {
            r *= 0.28; g *= 0.28; b *= 0.28;
          }
        }

        if (mode === 3) {
          const p = sim.airPress[ai];
          if (p > 0.2) r += Math.min(140, p * 20);
          else if (p < -0.2) b += Math.min(140, -p * 20);
        }

        if (showRad) {
          const rc = sim.radCharge ? sim.radCharge[i] : 0;
          if (rc > 0) {
            const cBoost = (rc / 255) * 115;
            r += cBoost * 0.2;
            g += cBoost;
            b += cBoost * 0.35;
          }
          if (mode !== 9) {
            const rv = radField[ai];
            if (rv > 0.15) {
              const boost = Math.min(140, rv * 12);
              g += boost;
              b += boost * 0.4;
            }
          }
        }

        if (flash > 0.02) {
          r += flash * 55;
          g += flash * 165;
          b += flash * 255;
        }

        buf[i] = pack(r, g, b);
      }
    }

    this.ctx.putImageData(this.imageData, 0, 0);

    // Fast downsampled additive bloom pass (replaces expensive ctx.filter blur)
    if (useGlow && mode === 5 && this.glowCanvas && this.gctx) {
      const gw = this.glowCanvas.width;
      const gh = this.glowCanvas.height;
      this.gctx.clearRect(0, 0, gw, gh);
      this.gctx.imageSmoothingEnabled = true;
      this.gctx.drawImage(this.canvas, 0, 0, gw, gh);
      this.ctx.save();
      this.ctx.globalCompositeOperation = 'lighter';
      this.ctx.globalAlpha = 0.24;
      this.ctx.imageSmoothingEnabled = true;
      this.ctx.drawImage(this.glowCanvas, 0, 0, w, h);
      this.ctx.restore();
    }
  }

  renderOverlay(sim, state, metrics = null) {
    if (!this.octx || !this.overlayCanvas) return;
    const oc = this.overlayCanvas;
    const showRad = Boolean(state.settings.showRadiation) || state.settings.viewMode === 9;
    const needsOverlay =
      sim.blueFlash > 0.02 ||
      sim.swCount > 0 ||
      sim.radCount > 0 ||
      state.settings.showDebug ||
      Boolean(state.shapePreview) ||
      (state.toolMode === 'paste' && Boolean(state.activeStamp) && state.cursor.inside) ||
      (state.zoomLoupe && state.cursor.inside);

    // Skip overlay clearRect & compositing completely when no heavy overlay is active
    if (!needsOverlay) {
      if (this.overlayDirty) {
        this.octx.clearRect(0, 0, oc.width, oc.height);
        this.overlayDirty = false;
      }
      if (!oc.hidden) oc.hidden = true;
      return;
    }

    if (oc.hidden) oc.hidden = false;
    // Cap overlay canvas at 1x CSS pixels (4x fewer pixels at DPR=2, eliminates multi-million-pixel clearRect stalls)
    const dpr = 1;
    let frameW, frameH, drawW, drawH, offX, offY;
    if (metrics) {
      frameW = metrics.frameW;
      frameH = metrics.frameH;
      drawW = metrics.drawW;
      drawH = metrics.drawH;
      offX = metrics.offX;
      offY = metrics.offY;
    } else {
      const rect = this.canvas.getBoundingClientRect();
      frameW = rect.width;
      frameH = rect.height;
      const canvasAspect = sim.width / sim.height;
      const ocAspect = frameW / Math.max(1, frameH);
      drawW = frameW;
      drawH = frameH;
      offX = 0;
      offY = 0;
      if (ocAspect > canvasAspect) {
        drawW = frameH * canvasAspect;
        offX = (frameW - drawW) * 0.5;
      } else {
        drawH = frameW / canvasAspect;
        offY = (frameH - drawH) * 0.5;
      }
    }

    const targetW = Math.max(1, Math.round(frameW));
    const targetH = Math.max(1, Math.round(frameH));
    if (oc.width !== targetW || oc.height !== targetH) {
      oc.width = targetW;
      oc.height = targetH;
    }

    const ctx = this.octx;
    ctx.clearRect(0, 0, oc.width, oc.height);
    this.overlayDirty = true;

    const scaleX = drawW / sim.width;
    const scaleY = drawH / sim.height;
    const toPxX = (gx) => offX + gx * scaleX;
    const toPxY = (gy) => offY + gy * scaleY;

    // Iconic Cherenkov Blue Flash radial burst
    if (sim.blueFlash > 0.02) {
      const fx = toPxX(sim.flashX + 0.5);
      const fy = toPxY(sim.flashY + 0.5);
      const radPx = (1 - sim.blueFlash) * Math.max(drawW, drawH) * 0.6 + 24 * dpr;
      const grad = ctx.createRadialGradient(fx, fy, 0, fx, fy, radPx);
      grad.addColorStop(0, `rgba(215, 245, 255, ${sim.blueFlash * 0.85})`);
      grad.addColorStop(0.35, `rgba(60, 175, 255, ${sim.blueFlash * 0.55})`);
      grad.addColorStop(1, 'rgba(20, 90, 255, 0)');
      ctx.save();
      ctx.fillStyle = grad;
      ctx.fillRect(offX, offY, drawW, drawH);
      ctx.restore();
    }

    // Expanding Blast & Rainbow Shockwaves
    if (sim.swCount > 0) {
      ctx.save();
      for (let s = 0; s < sim.swCount; s++) {
        const sx = toPxX(sim.swX[s]);
        const sy = toPxY(sim.swY[s]);
        const sr = sim.swR[s] * Math.min(scaleX, scaleY);
        const alpha = sim.swAlpha[s];
        const kind = sim.swKind[s];
        if (kind === 2) {
          const fp = FIREWORK_PALETTE[(sim.tickCount + s) % FIREWORK_PALETTE.length];
          ctx.strokeStyle = `rgba(${fp[0]}, ${fp[1]}, ${fp[2]}, ${alpha * 0.85})`;
          ctx.lineWidth = Math.max(2.2, alpha * 4.5);
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = `rgba(110, 255, 165, ${alpha * 0.7})`;
          ctx.lineWidth = Math.max(1.2, alpha * 2.4);
          ctx.beginPath();
          ctx.arc(sx, sy, sr * 0.76, 0, Math.PI * 2);
          ctx.stroke();
        } else if (kind === 1) {
          ctx.strokeStyle = `rgba(115, 225, 255, ${alpha * 0.8})`;
          ctx.lineWidth = Math.max(1.8, alpha * 3.5);
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.strokeStyle = `rgba(255, 195, 110, ${alpha * 0.65})`;
          ctx.lineWidth = Math.max(1.4, alpha * 2.8);
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Live bouncing Radiation Rays (normal rays visible when toggled; Vibranium rainbow cascade rays always visible!)
    if (sim.radCount > 0) {
      ctx.save();
      ctx.lineWidth = Math.max(1.2, dpr * 1.1);
      for (let r = 0; r < sim.radCount; r++) {
        const rc = sim.radColor ? sim.radColor[r] : 0;
        if (!showRad && rc === 0) continue;
        const rx = toPxX(sim.radX[r]);
        const ry = toPxY(sim.radY[r]);
        const alpha = Math.min(0.96, sim.radEnergy[r] * 0.55);
        if (rc > 0) {
          const fp = FIREWORK_PALETTE[(rc + (sim.tickCount >> 1)) % FIREWORK_PALETTE.length];
          ctx.strokeStyle = `rgba(${fp[0]}, ${fp[1]}, ${fp[2]}, ${alpha})`;
        } else {
          ctx.strokeStyle = sim.radEnergy[r] > 1.8
            ? `rgba(125, 255, 215, ${alpha})`
            : `rgba(110, 255, 85, ${alpha})`;
        }
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx - sim.radVx[r] * scaleX * 1.35, ry - sim.radVy[r] * scaleY * 1.35);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Debug velocity grid
    if (state.settings.showDebug) {
      ctx.save();
      ctx.strokeStyle = 'rgba(100, 220, 255, 0.42)';
      ctx.lineWidth = Math.max(1, dpr);
      for (let ay = 1; ay < sim.ah; ay += 2) {
        for (let ax = 1; ax < sim.aw; ax += 2) {
          const ai = ay * sim.aw + ax;
          const vx = sim.airVx[ai];
          const vy = sim.airVy[ai];
          if (Math.abs(vx) + Math.abs(vy) < 0.25) continue;
          const cx = toPxX(ax * 4 + 2);
          const cy = toPxY(ay * 4 + 2);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + vx * scaleX * 1.8, cy + vy * scaleY * 1.8);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    if (state.shapePreview) {
      const { kind, x0, y0, x1, y1 } = state.shapePreview;
      ctx.save();
      ctx.strokeStyle = '#ffbe4d';
      ctx.lineWidth = Math.max(1.5, dpr);
      ctx.setLineDash([5 * dpr, 4 * dpr]);
      if (kind === 'line') {
        ctx.beginPath();
        ctx.moveTo(toPxX(x0 + 0.5), toPxY(y0 + 0.5));
        ctx.lineTo(toPxX(x1 + 0.5), toPxY(y1 + 0.5));
        ctx.stroke();
      } else {
        const minX = toPxX(Math.min(x0, x1));
        const minY = toPxY(Math.min(y0, y1));
        const rw = (Math.abs(x1 - x0) + 1) * scaleX;
        const rh = (Math.abs(y1 - y0) + 1) * scaleY;
        ctx.strokeRect(minX, minY, rw, rh);
      }
      ctx.restore();
    }

    if (state.toolMode === 'paste' && state.activeStamp && state.cursor.inside) {
      const stamp = state.activeStamp;
      const rw = (state.stampRotate === 90 || state.stampRotate === 270) ? stamp.height : stamp.width;
      const rh = (state.stampRotate === 90 || state.stampRotate === 270) ? stamp.width : stamp.height;
      const sx = toPxX(state.cursor.x - Math.floor(rw / 2));
      const sy = toPxY(state.cursor.y - Math.floor(rh / 2));
      ctx.save();
      ctx.strokeStyle = '#62f5a9';
      ctx.lineWidth = Math.max(1.5, dpr);
      ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.strokeRect(sx, sy, rw * scaleX, rh * scaleY);
      ctx.restore();
    }

    if (state.zoomLoupe && state.cursor.inside) {
      const loupeSize = 112 * dpr;
      const sampleR = 14;
      const margin = 16 * dpr;
      const curPxX = toPxX(state.cursor.x + 0.5);
      const curPxY = toPxY(state.cursor.y + 0.5);
      let lx = curPxX + 24 * dpr;
      let ly = curPxY - loupeSize - 12 * dpr;
      if (lx + loupeSize > oc.width - margin) lx = curPxX - loupeSize - 24 * dpr;
      if (ly < margin) ly = curPxY + 24 * dpr;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(lx, ly, loupeSize, loupeSize, 10 * dpr);
      ctx.clip();
      ctx.imageSmoothingEnabled = false;
      const sx = Math.max(0, Math.min(sim.width - sampleR * 2, state.cursor.x - sampleR));
      const sy = Math.max(0, Math.min(sim.height - sampleR * 2, state.cursor.y - sampleR));
      ctx.drawImage(this.canvas, sx, sy, sampleR * 2, sampleR * 2, lx, ly, loupeSize, loupeSize);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = '#ff9d42';
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.roundRect(lx, ly, loupeSize, loupeSize, 10 * dpr);
      ctx.stroke();
      ctx.restore();
    }
  }
}
