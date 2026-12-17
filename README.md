# PowderForge

A browser-based falling-sand, thermodynamics, fluid pressure, electricity, and cellular automata physics sandbox inspired by **The Powder Toy** and **Sandspiel**. Built with zero-dependency ES Modules so it deploys directly to **Hostinger** static hosting or Git integration with no build step.

## Features

- **68 Interactive Elements across 9 Categories**:
  - **Powders**: Sand, Salt, Snow, Dust, Gunpowder, Coal, Ash, Broken Metal, Freeze Powder
  - **Liquids**: Water, Saltwater, Oil, Lava, Acid, Liquid Nitrogen, Mercury, Soap, Honey
  - **Gases & Fire**: Fire, Smoke, Steam, Flammable Gas, Hydrogen, Oxygen, CO2, Plasma, Bubbles
  - **Solids & Metals**: Stone, Glass, Breakable Glass, Ice, Wood, Metal, Iron, Copper, Gold, Sponge
  - **Explosives & Nuclear**: C-4, Nitroglycerin, Firework, Rocket, Bomb, Uranium, Plutonium, Neutron, Photon
  - **Electronics**: Wire, Battery, Switch, P-Silicon, N-Silicon, Instant Wire, Spark, Lightning, Heater, Cooler, Air Fan
  - **Life & Bio**: Seed, Plant (blooming flowers), Fungus, Mite, Yeast, Virus, Bio-Matter
  - **Walls & Cloner**: Wall, Diamond, Insulator, Cloner, Breakable Cloner, Void
  - **Force & Tools**: Eraser, Black Hole, White Hole, Wind Brush, Heat Brush, Cool Brush, Vacuum Brush, Mix Brush
- **Real Physics Systems**:
  - Coarse 4×4 fluid **Air Velocity & Pressure** simulation (shockwaves shatter Breakable Glass, fans lift powders, heat creates updrafts)
  - **Thermodynamics & Phase Changes** (freezing, boiling, melting sand to glass, cooling lava to stone, flashpoints)
  - **Electricity & Logic** (Battery, P/N Silicon diodes, toggleable Switches, Instant Wire, Joule heating)
  - **Dedicated Settings Page**: Physics, Gravity Modes (Down / Up / Zero-G / Radial), Grid Resolution, Edge Modes, Display Themes (*Powder Toy Dark*, *Sandspiel Light*, *Midnight Neon*), 10 View Modes (`0`–`9`), Controls, and Web Audio Sound Effects.
- **Browser-Safe Keyboard Shortcuts**: All hotkeys avoid `Ctrl+W/T/R/S/F/P/L/N` and `F1–F12` browser conflicts.

## Deploying to Hostinger

Because PowderForge uses standard HTML, CSS, and native ES Modules with `.htaccess` configured at the repository root, no build step is required:

1. **Option A — Hostinger Git Auto-Deploy (Recommended)**:
   - Push this repository to GitHub (`main` branch).
   - In **Hostinger hPanel → Websites → Manage → Git**, connect `https://github.com/thirstyboiscool-coder/powdergame` (`main` branch) with install path `/` (inside `public_html`).
   - Hostinger deploys `index.html`, `.htaccess`, `styles/`, `src/`, `favicon.svg`, `site.webmanifest`, `robots.txt`, and `404.html` directly.
2. **Option B — File Manager / FTP**:
   - Upload all root files (`index.html`, `.htaccess`, `404.html`, `favicon.svg`, `robots.txt`, `site.webmanifest`, `styles/`, `src/`) into `public_html/`.

## Local Development & Testing

```bash
node --test tests/*.test.mjs
npm run check
```

To preview locally, serve the root directory over HTTP (ES Modules require HTTP, not `file://`):

```bash
npx serve .
```
