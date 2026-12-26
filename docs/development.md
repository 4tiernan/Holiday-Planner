---
title: Development
layout: default
nav_order: 10
---

# Development

## Run it on your PC

You need Node.js 22.12 or newer. Docker is not required.

```
npm install
npm run dev
```

Open <http://localhost:5173>. The first time, the terminal prints an **invite code** for creating the first account. Local data lives in `data/` and is never committed.

| Command | What it does |
|---|---|
| `npm test` | Runs the tests, including the security tests |
| `npm run typecheck` | Checks types |
| `npm run build`, then `npm start` | Runs the production build at <http://localhost:3000> |
| `npm run db:generate` | Creates a migration after editing `apps/api/src/db/schema.ts` |

## How it's laid out

| Folder | What's in it |
|---|---|
| `apps/api` | The server: Fastify, SQLite and Drizzle |
| `apps/web` | The app people see: React, Vite and Tailwind |
| `packages/shared` | Types, validation and calculations used by both |
| `docs` | This site |
| `proxmox.sh` | The installer |

## Releasing

Push to `main`. GitHub runs the tests, then publishes a new container image. After the green tick, [update the server](update-and-back-up.md#update).

## These docs

The pages are the Markdown files in `docs/`. GitHub Pages rebuilds the site after each push to `main`. To add a page, copy the block between the `---` lines at the top of an existing one, and change its title and `nav_order`.

To turn the site on for the first time, open the repository's **Settings** on GitHub, then **Pages**. Under **Build and deployment**, choose **Deploy from a branch**, then `main` and `/docs`, and press **Save**.
