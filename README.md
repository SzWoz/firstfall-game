# Firstfall

Browser turn-based 4X with a light city builder.

- `packages/sim`: deterministic game simulation (pure TypeScript), shared by client and server
- `apps/web`: Vite + React + react-three-fiber client
- `apps/server`: Fastify + Postgres (Drizzle) + Better Auth, authoritative for signed-in games

## Running locally

Requirements: Docker, and Node `^20.19.0 || >=22.12.0` on the host (`nvm use`).

```bash
npm install
npm run backend:up   # API on :4000 + Postgres on :5433, in Docker
npm run dev          # client on http://localhost:5173
```

Playing as a guest (saved only in the browser) works without the backend.

See [CLAUDE.md](CLAUDE.md) for architecture rules and how to extend the game.
