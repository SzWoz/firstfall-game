<div align="center">

# 🪐 Firstfall

**A lone colony on a hostile world.**

A browser turn-based 4X with a light city builder: land on a procedurally generated planet,
grow your colony district by district, fight the alien fauna in tactical battles and, later,
spread to the other worlds of the system.

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React_19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![Three.js](https://img.shields.io/badge/Three.js_·_R3F-000000?style=for-the-badge&logo=threedotjs&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-000000?style=for-the-badge&logo=fastify&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)

<a href="docs/media/firstfall-trailer.mp4"><img src="docs/media/firstfall.webp" alt="Firstfall gameplay" width="720" /></a>

**[▶ Watch the trailer](docs/media/firstfall-trailer.mp4)**

</div>

## ✨ Features

- **Planets as real globes.** Every world is a geodesic hex grid (with exactly 12 pentagons)
  laid over a continuous, displaced 3D sphere: continents, mountain ranges, biomes, polar caps,
  lakes and rivers that meander down to the sea. Four planet sizes, up to ~7,800 cells.
- **Procedural everything, fully deterministic.** A game is defined by its seed and its action
  log: `replayFromSeed(seed, actions)` reproduces the exact state, on the client and the server.
- **City building.** Habitats, farms, mines and barracks with building slots, district levels
  and upgrades (walls, turrets, fusion cells, crop drones…), per-city stocks and logistic networks.
- **Tactical WEGO battles.** Attacks open a battle on a hex field generated from the 7 map tiles
  involved: cover, line of sight, high ground, overwatch, reinforcements and side abilities.
- **Hand-built procedural models.** No downloaded meshes: districts, buildings and animated
  unit squads (rigged, skinned, with full clip sets) are all generated in code.
- **Play as a guest or online.** Guest games live in IndexedDB; signed-in games are
  server-authoritative with client-side prediction and a sync queue.

<table>
  <tr>
    <td><img src="docs/images/planet.jpg" alt="Planet view"></td>
    <td><img src="docs/images/system.jpg" alt="Solar system view"></td>
  </tr>
  <tr>
    <td align="center"><sub>Planet view: the colony, rivers, forests and an alien nest</sub></td>
    <td align="center"><sub>System view: the colony planet and its neighbours</sub></td>
  </tr>
</table>

## 🧱 Architecture

An npm-workspaces monorepo:

| Package | What it is |
| --- | --- |
| [`packages/sim`](packages/sim) | Pure, dependency-free, deterministic game simulation and static data, shared by client and server |
| [`packages/protocol`](packages/protocol) | Wire contract: zod schemas for actions and API bodies, DTO types |
| [`apps/web`](apps/web) | Vite + React + react-three-fiber client (planet, system and battle views) |
| [`apps/server`](apps/server) | Fastify + PostgreSQL (Drizzle) + Better Auth, authoritative for signed-in games |

```mermaid
flowchart LR
  UI["apps/web<br/>React + R3F"] -- "GameAction" --> SIM["packages/sim<br/>applyAction()"]
  UI -- "POST /api/games/:id/actions" --> API["apps/server<br/>Fastify"]
  API -- "replay + validate" --> SIM
  API --> DB[("PostgreSQL")]
  PROTO["packages/protocol<br/>zod schemas"] -.-> UI
  PROTO -.-> API
```

Key rules: the simulation never imports UI code, the `GameState` is plain JSON, every change
to a game is a `GameAction`, and all randomness goes through a seeded RNG. Details are in
[CLAUDE.md](CLAUDE.md) and in [`docs/`](docs).

## 🚀 Running locally

Requirements: Docker, and Node `^20.19.0 || >=22.12.0` on the host (`nvm use`).

```bash
npm install
npm run backend:up   # API on :4000 + Postgres on :5433, in Docker
npm run dev          # client on http://localhost:5173
```

Playing as a guest (saved only in the browser) works without the backend.

```bash
npm run typecheck    # tsc in every workspace
npm test             # sim + protocol tests, then server tests in Docker
npm run lint
```

## 🗺️ Roadmap

- [x] Procedural star system and spherical planets with rivers and biomes
- [x] Districts, buildings, levels and upgrades
- [x] Alien nests, fauna AI and tactical battles
- [x] Online games with accounts
- [ ] Roads and trade routes between cities
- [ ] Expansion to other planets and space combat
