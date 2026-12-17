import { EL } from './elements.js';
import { drawFilledRect, drawLineStroke, paintBrush } from './tools.js';

export const PRESETS = [
  {
    id: 'garden',
    name: 'Sandspiel Garden',
    description: 'Terraced sand dunes, pond water, sprouting seeds, wood bridge, and roaming mites.',
    build(sim) {
      sim.clear();
      const w = sim.width;
      const h = sim.height;

      // Ground sand & stone bed
      for (let x = 0; x < w; x++) {
        const hill = Math.floor(Math.sin(x * 0.04) * 14 + Math.cos(x * 0.09) * 6 + h - 34);
        for (let y = hill; y < h; y++) {
          sim.setCell(x, y, y > h - 12 ? EL.STNE : EL.SAND);
        }
      }

      // Pond basin in center-right
      const cx = Math.floor(w * 0.65);
      for (let y = h - 42; y < h - 16; y++) {
        for (let x = cx - 34; x <= cx + 34; x++) {
          if ((x - cx) * (x - cx) / 1150 + (y - (h - 42)) * (y - (h - 42)) / 650 < 1) {
            sim.setCell(x, y, EL.WATR);
          }
        }
      }

      // Wood log & seeds
      drawFilledRect(sim, 36, h - 55, 76, h - 50, EL.WOOD);
      for (let x = 44; x < w - 30; x += 18) {
        sim.setCell(x, h - 62, EL.SEED);
      }

      // Cloud of water droplets + a few mites
      paintBrush(sim, Math.floor(w * 0.35), 24, 9, 'spray', EL.WATR);
      paintBrush(sim, 54, h - 58, 3, 'spray', EL.MITE);
    },
  },
  {
    id: 'reactor',
    name: 'Nuclear Coolant Reactor',
    description: 'Plutonium & Uranium core inside Diamond/Glass walls with Water cooling & Cloner.',
    build(sim) {
      sim.clear();
      const cx = Math.floor(sim.width * 0.5);
      const cy = Math.floor(sim.height * 0.52);

      // Reactor chamber walls
      drawFilledRect(sim, cx - 55, cy - 42, cx + 55, cy + 42, EL.WALL);
      drawFilledRect(sim, cx - 49, cy - 36, cx + 49, cy + 36, EL.EMPT);

      // Diamond inner neutron reflector + glass windows
      drawFilledRect(sim, cx - 36, cy - 26, cx + 36, cy + 26, EL.DMND);
      drawFilledRect(sim, cx - 31, cy - 21, cx + 31, cy + 21, EL.EMPT);
      drawFilledRect(sim, cx - 49, cy - 10, cx - 49, cy + 10, EL.BGLA);
      drawFilledRect(sim, cx + 49, cy - 10, cx + 49, cy + 10, EL.BGLA);

      // Water bath + Uranium & Plutonium rods
      drawFilledRect(sim, cx - 30, cy - 4, cx + 30, cy + 20, EL.WATR);
      drawFilledRect(sim, cx - 14, cy - 14, cx - 9, cy + 12, EL.URAN);
      drawFilledRect(sim, cx + 9, cy - 14, cx + 14, cy + 12, EL.PLUT);

      // Cooler fins on top
      drawFilledRect(sim, cx - 22, cy - 35, cx + 22, cy - 31, EL.COOL);
    },
  },
  {
    id: 'volcano',
    name: 'Volcano & Rain Cycle',
    description: 'Active lava volcano cloner meeting falling water rain to forge stone and steam clouds.',
    build(sim) {
      sim.clear();
      const w = sim.width;
      const h = sim.height;
      const cx = Math.floor(w * 0.5);

      // Mountain slopes
      for (let y = h - 76; y < h; y++) {
        const span = Math.floor((y - (h - 76)) * 1.15) + 12;
        for (let x = cx - span; x <= cx + span; x++) {
          if (Math.abs(x - cx) > 8 || y > h - 20) {
            sim.setCell(x, y, EL.STNE);
          }
        }
      }
      // Lava source inside crater
      drawFilledRect(sim, cx - 6, h - 55, cx + 6, h - 52, EL.CLNE);
      sim.setCell(cx, h - 56, EL.LAVA);

      // Rainmaker cloner in sky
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

      // Floor
      drawFilledRect(sim, 16, h - 18, sim.width - 16, h - 14, EL.WALL);

      // Battery -> PSCN -> SWCH -> INST -> Wire -> Firework Cloners
      drawFilledRect(sim, 28, y - 3, 35, y + 3, EL.BTRY);
      drawFilledRect(sim, 36, y - 1, 45, y + 1, EL.PSCN);
      drawFilledRect(sim, 46, y - 1, 56, y + 1, EL.SWCH);
      drawFilledRect(sim, 57, y, 160, y, EL.INST);
      drawFilledRect(sim, 161, y, 220, y, EL.WIRE);

      // Launch pads with Fireworks
      for (let lx = 175; lx <= 235; lx += 20) {
        drawFilledRect(sim, lx - 3, y - 6, lx + 3, y - 2, EL.FWRK);
      }

      // Cloner fireworks fountain on right
      drawFilledRect(sim, sim.width - 62, h - 25, sim.width - 54, h - 22, EL.CLNE);
      sim.setCell(sim.width - 58, h - 26, EL.FWRK);
    },
  },
  {
    id: 'acidlab',
    name: 'Chemistry & Cryo Lab',
    description: 'Glass vats with Acid, Mercury, Oil & Water density layers, Sponge, and Liquid Nitrogen.',
    build(sim) {
      sim.clear();
      const h = sim.height;

      // Vat 1: Glass tank with Acid + Iron + Gold
      drawFilledRect(sim, 30, 80, 100, 155, EL.GLAS);
      drawFilledRect(sim, 34, 80, 96, 150, EL.EMPT);
      drawFilledRect(sim, 44, 128, 86, 148, EL.ACID);
      drawFilledRect(sim, 46, 104, 62, 118, EL.IRON);
      drawFilledRect(sim, 68, 106, 84, 118, EL.GOLD);

      // Vat 2: Density column (Mercury -> Saltwater -> Water -> Oil -> Soap)
      drawFilledRect(sim, 125, 72, 195, 155, EL.GLAS);
      drawFilledRect(sim, 129, 72, 191, 150, EL.EMPT);
      drawFilledRect(sim, 130, 136, 190, 149, EL.MERC);
      drawFilledRect(sim, 130, 122, 190, 135, EL.SLTW);
      drawFilledRect(sim, 130, 108, 190, 121, EL.WATR);
      drawFilledRect(sim, 130, 95, 190, 107, EL.OIL);
      drawFilledRect(sim, 130, 86, 190, 94, EL.SOAP);

      // Vat 3: Cryo LN2 + Lava
      drawFilledRect(sim, 220, 80, 290, 155, EL.WALL);
      drawFilledRect(sim, 224, 80, 286, 150, EL.EMPT);
      drawFilledRect(sim, 225, 125, 255, 149, EL.LN2);
      drawFilledRect(sim, 256, 125, 285, 149, EL.LAVA);

      drawFilledRect(sim, 20, h - 16, sim.width - 20, h - 10, EL.STNE);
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
