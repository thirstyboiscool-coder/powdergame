import { EL, ELEMENTS } from './elements.js';

export const VIEW_MODES = [
  { id: 0, name: 'Fancy', short: 'FNC', desc: 'Shaded textures, fire glow, flower colors, and thermal tint' },
  { id: 1, name: 'Crisp', short: 'CRP', desc: 'Clean flat pixel colors with subtle grain' },
  { id: 2, name: 'Thermal', short: 'THM', desc: 'Infrared temperature map (-200°C to 2500°C)' },
  { id: 3, name: 'Pressure', short: 'PRS', desc: 'Air pressure overlay (blue vacuum / red compression)' },
  { id: 4, name: 'Velocity', short: 'VEL', desc: 'Airflow speed and direction field' },
  { id: 5, name: 'Glow', short: 'GLW', desc: 'Luminescent bloom on fire, plasma, sparks, and radiation' },
  { id: 6, name: 'Life / Age', short: 'LIF', desc: 'Visualizes particle lifetime, velocity, and stored state' },
  { id: 7, name: 'No-Noise', short: 'FLT', desc: 'Pure solid element colors for crisp circuit inspection' },
  { id: 8, name: 'Electric', short: 'ELC', desc: 'Highlights conductors, silicon diodes, switches, and sparks' },
  { id: 9, name: 'Nuclear', short: 'NUC', desc: 'Highlights radioactive isotopes, neutrons, photons, and plasma' },
];

const FLOWER_PALETTE = [
  [62, 201, 92],   // Leaf green
  [255, 92, 138],  // Rose pink
  [255, 214, 70],  // Sun yellow
  [180, 122, 255], // Lavender
  [92, 225, 255],  // Sky petal
  [255, 145, 77],  // Marigold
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

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function pack(r, g, b, a = 255) {
  return ((a & 255) << 24) | ((clamp255(b)) << 16) | ((clamp255(g)) << 8) | clamp255(r);
}

function tempToColor(temp) {
  // Map -200°C..2500°C into a vivid thermal gradient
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
    this.imageData = null;
    this.buf32 = null;
    this.width = 0;
    this.height = 0;
  }

  ensureSize(w, h) {
    if (this.width === w && this.height === h && this.imageData) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.imageData = this.ctx.createImageData(w, h);
    this.buf32 = new Uint32Array(this.imageData.data.buffer);
  }

  getBgRgb(theme) {
    if (theme === 'light') return [244, 234, 230]; // Sandspiel warm paper
    if (theme === 'midnight') return [5, 7, 14];
    return [11, 13, 19]; // Powder Toy dark void
  }

  render(sim, settings, highlightElemId = -1) {
    this.ensureSize(sim.width, sim.height);
    const buf = this.buf32;
    const w = sim.width;
    const h = sim.height;
    const mode = settings.viewMode ?? 0;
    const useNoise = settings.particleNoise !== false && mode !== 7;
    const useGlow = settings.glowEnabled !== false && (mode === 0 || mode === 5);
    const [bgR, bgG, bgB] = this.getBgRgb(settings.theme);
    const bgPacked = pack(bgR, bgG, bgB);
    const tick = sim.tickCount;

    for (let y = 0; y < h; y++) {
      const row = y * w;
      const ay = y >> 2;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        const t = sim.type[i];

        // Background rendering for empty cells
        if (t === EL.EMPT) {
          if (mode === 2) {
            buf[i] = tempToColor(sim.temp[i]);
          } else if (mode === 3) {
            const p = sim.airPress[ay * sim.aw + (x >> 2)];
            const intensity = Math.min(220, Math.abs(p) * 28);
            buf[i] = p >= 0
              ? pack(bgR + intensity, bgG + intensity * 0.25, bgB + intensity * 0.15)
              : pack(bgR + intensity * 0.15, bgG + intensity * 0.55, bgB + intensity);
          } else if (mode === 4) {
            const ai = ay * sim.aw + (x >> 2);
            const avx = sim.airVx[ai];
            const avy = sim.airVy[ai];
            buf[i] = pack(
              bgR + Math.min(200, Math.abs(avx) * 22),
              bgG + Math.min(200, Math.abs(avy) * 22),
              bgB + Math.min(200, (Math.abs(avx) + Math.abs(avy)) * 12)
            );
          } else {
            buf[i] = bgPacked;
          }
          continue;
        }

        const el = ELEMENTS[t];
        let r = el.r;
        let g = el.g;
        let b = el.b;

        // Special view modes override base color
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
          if (t === EL.URAN || t === EL.PLUT || t === EL.NEUT || t === EL.PHOT || t === EL.PLSM) {
            r = clamp255(r * 1.25);
            g = clamp255(g * 1.25);
            b = clamp255(b * 1.25);
          } else {
            r = (r * 0.25) | 0;
            g = (g * 0.25) | 0;
            b = (b * 0.25) | 0;
          }
        } else {
          // Standard / Fancy / Glow / Pressure / Velocity element styling
          if (t === EL.PLNT && sim.ctype[i] > 0) {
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
          } else if (t === EL.WATR || t === EL.SLTW) {
            const shimmer = Math.sin((x * 0.25) + (y * 0.15) + tick * 0.12) * 10;
            r += shimmer * 0.3;
            g += shimmer * 0.6;
            b += shimmer;
          } else if (t === EL.BUBB) {
            const irid = ((x + y + tick) % 60) / 60;
            r = 190 + Math.sin(irid * 6.28) * 60;
            g = 190 + Math.sin(irid * 6.28 + 2.1) * 60;
            b = 220 + Math.sin(irid * 6.28 + 4.2) * 35;
          } else if (t === EL.PHOT && sim.ctype[i] > 0) {
            const fp = FIREWORK_PALETTE[sim.ctype[i] % FIREWORK_PALETTE.length];
            r = fp[0]; g = fp[1]; b = fp[2];
          } else if (t === EL.SPRK) {
            r = 255; g = 248; b = 120 + (sim.life[i] * 30);
          }

          // Organic particle grain
          if (useNoise && el.noise > 0) {
            const n = ((sim.colorVar[i] - 128) / 128) * el.noise;
            r += n;
            g += n;
            b += n;
          }

          // Subtle red-hot thermal glow on heated solids/powders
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

        // Highlight selected element (K shortcut)
        if (highlightElemId > 0) {
          if (t === highlightElemId) {
            const pulse = 35 + Math.sin(tick * 0.25) * 25;
            r += pulse; g += pulse; b += pulse;
          } else {
            r *= 0.28; g *= 0.28; b *= 0.28;
          }
        }

        // Pressure / Velocity overlays on particles too
        if (mode === 3) {
          const p = sim.airPress[ay * sim.aw + (x >> 2)];
          if (p > 0.2) r += Math.min(140, p * 20);
          else if (p < -0.2) b += Math.min(140, -p * 20);
        }

        buf[i] = pack(r, g, b);
      }
    }

    this.ctx.putImageData(this.imageData, 0, 0);

    // Subtle bloom pass on glow elements in Fancy/Glow mode
    if (useGlow && mode === 5) {
      this.ctx.save();
      this.ctx.globalCompositeOperation = 'lighter';
      this.ctx.globalAlpha = 0.16;
      this.ctx.filter = 'blur(2px)';
      this.ctx.drawImage(this.canvas, 0, 0);
      this.ctx.restore();
    }
  }

  renderOverlay(sim, state) {
    if (!this.octx || !this.overlayCanvas) return;
    const oc = this.overlayCanvas;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.max(1, Math.round(rect.width * dpr));
    const targetH = Math.max(1, Math.round(rect.height * dpr));
    if (oc.width !== targetW || oc.height !== targetH) {
      oc.width = targetW;
      oc.height = targetH;
    }

    const ctx = this.octx;
    ctx.clearRect(0, 0, oc.width, oc.height);

    // Match object-fit: contain letterboxing inside simCanvas
    const canvasAspect = sim.width / sim.height;
    const ocAspect = oc.width / oc.height;
    let drawW = oc.width;
    let drawH = oc.height;
    let offX = 0;
    let offY = 0;
    if (ocAspect > canvasAspect) {
      drawW = oc.height * canvasAspect;
      offX = (oc.width - drawW) * 0.5;
    } else {
      drawH = oc.width / canvasAspect;
      offY = (oc.height - drawH) * 0.5;
    }

    const scaleX = drawW / sim.width;
    const scaleY = drawH / sim.height;
    const toPxX = (gx) => offX + gx * scaleX;
    const toPxY = (gy) => offY + gy * scaleY;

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

    // Active line / rect / select preview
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

    // Stamp paste preview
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

    // Brush cursor
    if (state.settings.showCursor && state.cursor.inside && state.toolMode !== 'paste') {
      const cx = toPxX(state.cursor.x + 0.5);
      const cy = toPxY(state.cursor.y + 0.5);
      const r = Math.max(0.5, state.brushSize);
      const rx = r * scaleX;
      const ry = r * scaleY;

      ctx.save();
      ctx.strokeStyle = state.settings.theme === 'light' ? 'rgba(20, 24, 34, 0.78)' : 'rgba(255, 255, 255, 0.78)';
      ctx.lineWidth = Math.max(1, dpr);

      if (state.toolMode === 'sample' || state.toolMode === 'fill') {
        ctx.beginPath();
        ctx.moveTo(cx - 7 * dpr, cy);
        ctx.lineTo(cx + 7 * dpr, cy);
        ctx.moveTo(cx, cy - 7 * dpr);
        ctx.lineTo(cx, cy + 7 * dpr);
        ctx.stroke();
      } else if (state.brushShape === 'square') {
        ctx.strokeRect(cx - rx, cy - ry, rx * 2, ry * 2);
      } else if (state.brushShape === 'diamond') {
        ctx.beginPath();
        ctx.moveTo(cx, cy - ry);
        ctx.lineTo(cx + rx, cy);
        ctx.lineTo(cx, cy + ry);
        ctx.lineTo(cx - rx, cy);
        ctx.closePath();
        ctx.stroke();
      } else {
        if (state.brushShape === 'spray') ctx.setLineDash([3 * dpr, 3 * dpr]);
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(2 * dpr, rx), Math.max(2 * dpr, ry), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Zoom Loupe Magnifier (Z shortcut)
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
