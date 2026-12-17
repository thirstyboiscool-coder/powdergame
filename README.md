# PowderForge

A browser-based falling-sand, thermodynamics, fluid pressure, electricity, and cellular automata physics sandbox inspired by **The Powder Toy** and **Sandspiel**, powered by **Node.js + MySQL** for community scene sharing and voting on **Hostinger**.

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
- **Community Gallery & Voting (MySQL via `db.js` + `server.js`)**:
  - Publish scenes with PNG thumbnails, titles, author names, and tags directly into Hostinger's MySQL database (`simulations` table auto-created on startup).
  - Browse top-voted or newest community creations, search by title/author/tag, upvote (`▲ Vote`), and load any scene onto the canvas.
- **Browser-Safe Keyboard Shortcuts**: All hotkeys avoid `Ctrl+W/T/R/S/F/P/L/N` and `F1–F12` browser conflicts.

## Deploying to Hostinger (Node.js + MySQL)

1. Push this repository to GitHub (`main` branch).
2. In Hostinger **Node.js Web App** settings:
   - Connect `https://github.com/thirstyboiscool-coder/powdergame` (`main` branch).
   - Ensure `DATABASE_URL` is configured in Hostinger environment variables (Hostinger injects this automatically when you attach the MySQL database).
   - Hostinger runs `npm install` (installing `mysql2`) and starts the app with `npm start` (`node server.js`).
3. On startup, `db.js` connects to MySQL using `process.env.DATABASE_URL` and `server.js` automatically creates the `simulations` table if it does not exist yet.

## Local Development & Testing

```bash
npm install
npm test
npm run check
npm start
```
