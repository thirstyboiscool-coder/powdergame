import { EL } from './elements.js?v=5.8';
import { drawFilledRect, drawLineStroke, paintBrush } from './tools.js?v=5.8';

export const PRESETS = [
  {
    id: 'garden',
    name: 'Sandspiel Garden',
    description: 'Terraced sand dunes, pond water, sprouting seeds, wood bridge, and roaming mites.',
    build(sim) {
      sim.clear();
      const w = sim.width;
      const h = sim.height;

      for (let x = 0; x < w; x++) {
        const hill = Math.floor(Math.sin(x * 0.04) * 14 + Math.cos(x * 0.09) * 6 + h - 34);
        for (let y = hill; y < h; y++) {
          sim.setCell(x, y, y > h - 12 ? EL.STNE : EL.SAND);
        }
      }

      const cx = Math.floor(w * 0.65);
      for (let y = h - 42; y < h - 16; y++) {
        for (let x = cx - 34; x <= cx + 34; x++) {
          if ((x - cx) * (x - cx) / 1150 + (y - (h - 42)) * (y - (h - 42)) / 650 < 1) {
            sim.setCell(x, y, EL.WATR);
          }
        }
      }

      drawFilledRect(sim, 36, h - 55, 76, h - 50, EL.WOOD);
      for (let x = 44; x < w - 30; x += 18) {
        sim.setCell(x, h - 62, EL.SEED);
      }

      paintBrush(sim, Math.floor(w * 0.35), 24, 9, 'spray', EL.WATR);
      paintBrush(sim, 54, h - 58, 3, 'spray', EL.MITE);
    },
  },
  {
    id: 'vibranium_bomb',
    name: 'Vibranium Criticality Bomb',
    description: 'Compact Vibranium casing packed with Plutonium, Deuterium, Radium & Gold—self-detonates via pure bouncing radiation and blue criticality flash!',
    build(sim) {
      sim.clear();
      const cx = Math.floor(sim.width * 0.5);
      const cy = Math.floor(sim.height * 0.54);

      // Stone catch-basin below
      drawFilledRect(sim, 18, sim.height - 22, sim.width - 18, sim.height - 14, EL.STNE);
      drawFilledRect(sim, 40, sim.height - 32, 95, sim.height - 23, EL.HWTR);

      // Tight Vibranium sphere shell (small volume traps bouncing radiation -> critical!)
      for (let dy = -16; dy <= 16; dy++) {
        for (let dx = -16; dx <= 16; dx++) {
          const d = Math.hypot(dx, dy);
          if (d >= 11 && d <= 15.5) {
            sim.setCell(cx + dx, cy + dy, EL.VIBR);
          } else if (d < 11) {
            if (d < 4.5) sim.setCell(cx + dx, cy + dy, EL.RADM);
            else if (d < 7.8) sim.setCell(cx + dx, cy + dy, EL.PLUT);
            else if ((dx + dy) & 1) sim.setCell(cx + dx, cy + dy, EL.DEUT);
            else sim.setCell(cx + dx, cy + dy, EL.NITR);
          }
        }
      }

      // Decorative Gold & Breakable Glass targets around chamber
      drawFilledRect(sim, cx - 55, cy - 12, cx - 48, cy + 18, EL.BGLA);
      drawFilledRect(sim, cx + 48, cy - 12, cx + 55, cy + 18, EL.BGLA);
      drawFilledRect(sim, cx - 75, cy + 20, cx - 64, cy + 26, EL.GOLD);
      drawFilledRect(sim, cx + 64, cy + 20, cx + 75, cy + 26, EL.GOLD);
    },
  },
  {
    id: 'demon_core',
    name: 'Demon Core Reflection Lab',
    description: 'Press ☢ (Key I) to view radiation! Left: large Vibranium room bounces harmlessly. Right: tight Vibranium core reaches criticality!',
    build(sim) {
      sim.clear();
      const h = sim.height;
      const lx = Math.floor(sim.width * 0.28);
      const rx = Math.floor(sim.width * 0.72);
      const cy = Math.floor(h * 0.54);

      // Left: Large Vibranium chamber (radiation bounces around harmlessly)
      drawFilledRect(sim, lx - 42, cy - 38, lx + 42, cy + 38, EL.VIBR);
      drawFilledRect(sim, lx - 38, cy - 34, lx + 38, cy + 34, EL.EMPT);
      drawFilledRect(sim, lx - 4, cy + 26, lx + 4, cy + 32, EL.URAN);

      // Right: Small tight Vibranium core packed with Plutonium & Radium (goes critical!)
      drawFilledRect(sim, rx - 14, cy - 14, rx + 14, cy + 14, EL.VIBR);
      drawFilledRect(sim, rx - 10, cy - 10, rx + 10, cy + 10, EL.PLUT);
      drawFilledRect(sim, rx - 4, cy - 4, rx + 4, cy + 4, EL.RADM);

      // Heavy water pool beneath
      drawFilledRect(sim, 16, h - 18, sim.width - 16, h - 10, EL.WALL);
      drawFilledRect(sim, 22, h - 28, sim.width - 22, h - 19, EL.HWTR);
    },
  },
  {
    id: 'gas_lab',
    name: 'Gas & Cloud Chemistry Lab',
    description: 'Billowy rising Hydrogen & Steam clouds, sinking CO2/Chlorine pouring down stairs, Dry Ice sublimation, and photochemical Acid Vapor.',
    build(sim) {
      sim.clear();
      const w = sim.width;
      const h = sim.height;

      // Stepped glass stairs on left for heavy CO2 & Chlorine clouds to pour down
      for (let s = 0; s < 5; s++) {
        drawFilledRect(sim, 26 + s * 18, 60 + s * 18, 48 + s * 18, 64 + s * 18, EL.GLAS);
      }
      paintBrush(sim, 36, 44, 7, 'circle', EL.DRYC);
      paintBrush(sim, 54, 42, 6, 'circle', EL.CLOR);

      // Center: Acid + Heater boiling into ACVG -> cooled condenser coil
      drawFilledRect(sim, 140, 125, 195, 162, EL.GLAS);
      drawFilledRect(sim, 144, 125, 191, 158, EL.EMPT);
      drawFilledRect(sim, 145, 154, 190, 157, EL.HEAT);
      drawFilledRect(sim, 145, 136, 190, 153, EL.ACID);
      drawFilledRect(sim, 142, 46, 193, 52, EL.COOL);

      // Right: Hydrogen + Chlorine + Photon emitter
      drawFilledRect(sim, 225, 48, 295, 110, EL.GLAS);
      drawFilledRect(sim, 229, 52, 291, 106, EL.EMPT);
      paintBrush(sim, 248, 74, 8, 'circle', EL.H2);
      paintBrush(sim, 272, 86, 8, 'circle', EL.CLOR);
      paintBrush(sim, 260, 62, 4, 'spray', EL.PHOT);

      drawFilledRect(sim, 16, h - 16, w - 16, h - 10, EL.STNE);
    },
  },
  {
    id: 'nuclear_power',
    name: 'Nuclear Power & Enrichment Lab',
    description: 'RTG nuclear batteries powering circuits, Control Rods stabilizing Enriched Core & Helium cooling, and ENRC-enriched C4 chamber.',
    build(sim) {
      sim.clear();
      const w = sim.width;
      const h = sim.height;

      // Left: Controlled RTG Nuclear Power Plant
      drawFilledRect(sim, 22, 46, 128, 128, EL.WALL);
      drawFilledRect(sim, 27, 51, 123, 123, EL.EMPT);
      drawFilledRect(sim, 46, 86, 62, 118, EL.ENRC);
      drawFilledRect(sim, 63, 72, 67, 118, EL.CTRL); // Control rod stabilizer
      drawFilledRect(sim, 68, 86, 84, 118, EL.AMRC);
      drawFilledRect(sim, 85, 86, 92, 118, EL.RTG);  // Radioisotope Thermoelectric Generator
      drawLineStroke(sim, 93, 98, 148, 98, 1, 'circle', EL.WIRE);
      drawFilledRect(sim, 146, 92, 158, 104, EL.LAMP);
      paintBrush(sim, 64, 62, 7, 'circle', EL.HELI); // Helium reactor coolant

      // Right: Enriched C4 vs D-T Fusion Chamber
      drawFilledRect(sim, 184, 52, w - 26, 134, EL.STNE);
      drawFilledRect(sim, 190, 58, w - 32, 128, EL.EMPT);
      drawFilledRect(sim, 210, 106, 228, 126, EL.C4);
      drawFilledRect(sim, 212, 98, 226, 105, EL.ENRC); // Enriches C4!
      drawFilledRect(sim, 255, 112, 274, 126, EL.DEUT);
      paintBrush(sim, 265, 96, 6, 'circle', EL.TRIT);
    },
  },
  {
    id: 'reactor',
    name: 'Nuclear Coolant Reactor',
    description: 'Uranium & Plutonium rods inside Heavy Water coolant, Diamond reflector, Cooler fins, and Vibranium outer shield.',
    build(sim) {
      sim.clear();
      const cx = Math.floor(sim.width * 0.5);
      const cy = Math.floor(sim.height * 0.52);

      drawFilledRect(sim, cx - 55, cy - 42, cx + 55, cy + 42, EL.WALL);
      drawFilledRect(sim, cx - 49, cy - 36, cx + 49, cy + 36, EL.EMPT);
      drawFilledRect(sim, cx - 36, cy - 26, cx + 36, cy + 26, EL.DMND);
      drawFilledRect(sim, cx - 31, cy - 21, cx + 31, cy + 21, EL.EMPT);
      drawFilledRect(sim, cx - 49, cy - 10, cx - 49, cy + 10, EL.BGLA);
      drawFilledRect(sim, cx + 49, cy - 10, cx + 49, cy + 10, EL.BGLA);

      drawFilledRect(sim, cx - 30, cy - 4, cx + 30, cy + 20, EL.HWTR);
      drawFilledRect(sim, cx - 14, cy - 14, cx - 9, cy + 12, EL.URAN);
      drawFilledRect(sim, cx + 9, cy - 14, cx + 14, cy + 12, EL.PLUT);
      drawFilledRect(sim, cx - 22, cy - 35, cx + 22, cy - 31, EL.COOL);
    },
  },
  {
    id: 'volcano',
    name: 'Volcano & Rain Cycle',
    description: 'Active lava volcano cloner meeting falling water rain to forge stone and billowy steam clouds.',
    build(sim) {
      sim.clear();
      const w = sim.width;
      const h = sim.height;
      const cx = Math.floor(w * 0.5);

      for (let y = h - 76; y < h; y++) {
        const span = Math.floor((y - (h - 76)) * 1.15) + 12;
        for (let x = cx - span; x <= cx + span; x++) {
          if (Math.abs(x - cx) > 8 || y > h - 20) {
            sim.setCell(x, y, EL.STNE);
          }
        }
      }
      drawFilledRect(sim, cx - 6, h - 55, cx + 6, h - 52, EL.CLNE);
      sim.setCell(cx, h - 56, EL.LAVA);

      drawFilledRect(sim, 36, 16, 70, 18, EL.CLNE);
      sim.setCell(48, 19, EL.WATR);
      drawFilledRect(sim, w - 70, 16, w - 36, 18, EL.CLNE);
      sim.setCell(w - 48, 19, EL.WATR);
    },
  },
  {
    id: 'circuits',
    name: 'Logic & Fireworks',
    description: 'Battery + Switch + P/N Silicon + Instant Wire circuit launching continuous Fireworks.',
    build(sim) {
      sim.clear();
      const h = sim.height;
      const y = Math.floor(h * 0.72);

      drawFilledRect(sim, 16, h - 18, sim.width - 16, h - 14, EL.WALL);
      drawFilledRect(sim, 28, y - 3, 35, y + 3, EL.BTRY);
      drawFilledRect(sim, 36, y - 1, 45, y + 1, EL.PSCN);
      drawFilledRect(sim, 46, y - 1, 56, y + 1, EL.SWCH);
      drawFilledRect(sim, 57, y, 160, y, EL.INST);
      drawFilledRect(sim, 161, y, 220, y, EL.WIRE);

      for (let lx = 175; lx <= 235; lx += 20) {
        drawFilledRect(sim, lx - 3, y - 6, lx + 3, y - 2, EL.FWRK);
      }

      drawFilledRect(sim, sim.width - 62, h - 25, sim.width - 54, h - 22, EL.CLNE);
      sim.setCell(sim.width - 58, h - 26, EL.FWRK);
    },
  },
  {
    id: 'cosmos',
    name: 'Gravity & Nebula',
    description: 'Black Hole vs White Hole orbital tug-of-war with Hydrogen, Oxygen, Plasma, and Dust.',
    build(sim) {
      sim.clear();
      const cx = Math.floor(sim.width * 0.5);
      const cy = Math.floor(sim.height * 0.5);

      paintBrush(sim, cx - 55, cy, 4, 'circle', EL.BHOL);
      paintBrush(sim, cx + 55, cy, 4, 'circle', EL.WHOL);

      drawLineStroke(sim, cx - 35, 35, cx + 35, 35, 5, 'spray', EL.H2);
      drawLineStroke(sim, cx - 35, sim.height - 35, cx + 35, sim.height - 35, 5, 'spray', EL.O2);
      paintBrush(sim, cx, cy - 28, 8, 'spray', EL.DUST);
      paintBrush(sim, cx, cy + 28, 8, 'spray', EL.PLSM);
    },
  },
  {
    id: 'blank',
    name: 'Blank Canvas',
    description: 'Start from an empty simulation grid.',
    build(sim) {
      sim.clear();
    },
  },
];
