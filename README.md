# Holiday Planner

A private, self-hosted trip planner for the family. It runs as one container on a Proxmox VM behind a Cloudflare Tunnel.

> **This app is vibe coded.** An AI (Claude Code) wrote the code, tests and docs, directed by a person describing what they wanted. See [what that means for you](#vibe-coded).

What it does:

- Accounts, two-factor sign-in, trips and sharing
- Day-by-day itinerary with drag-and-drop, a start and end point, timezones, travel times and a live map
- Bookings, documents, stop pictures and weather
- Expenses in any currency, even or custom splits, who owes whom, and fuel or charging estimates
- Shared packing list
- Trip photos in a day-by-day memory book, and a ZIP export of the whole trip
- Printable itinerary and overview map
- Installable app that works without signal

## Vibe coded

- **How it was made:** a person decided what the app should do, and an AI wrote it.
- **What has been checked:** automated tests run before every release, including tests that try to reach other people's trips. The AI also reviewed the security of every endpoint.
- **What hasn't:** no independent security expert has audited it. The AI's review can miss the same things the AI missed when writing it.
- **What to do about it:** install updates, keep backups, turn on two-factor sign-in, and don't make it the only copy of anything important, such as passport scans or tickets.

It is a personal project and comes with no warranty or support.

## Using it without signal

1. Open the site on your phone and add it to the home screen (on iPhone: Safari, Share, Add to Home Screen). Do this first: on iPhone the installed app keeps its own storage, separate from Safari.
2. In the installed app, open the trip, then **More**, then **Cache for Offline Use**. Do it again before leaving to pick up new photos.

Offline you can read everything you saved, tick packing items, change a booking's status and add expenses. Those changes are sent when you're back online. iPhones only sync while the app is open. The map background covers only areas you've already looked at. Offline copies aren't encrypted and are deleted when you sign out, so keep a screen lock on the device.

## Run it on your PC

You need Node.js 22.12 or newer. Docker is not required.

```
npm install
npm run dev
```

Open http://localhost:5173. The first time, the terminal prints an **invite code** for creating the first account. Local data lives in `data/` and is never committed.

| Command | What it does |
|---|---|
| `npm test` | Runs the tests, including the security tests |
| `npm run typecheck` | Checks types |
| `npm run build`, then `npm start` | Runs the production build at http://localhost:3000 |
| `npm run db:generate` | Creates a migration after editing `apps/api/src/db/schema.ts` |

## Install it

[docs/INSTALL.md](docs/INSTALL.md) goes from an empty Proxmox server to a working site, one step at a time. It also covers updating, rolling back, backups and forgotten passwords.

## Outside services

All are free and need no key. The server, not your phone, contacts all of them except the map.

| Service | Used for | What it receives |
|---|---|---|
| OpenFreeMap | Map background | Your device's IP address and the area you view |
| OSRM public server | Driving routes | Coordinates of stops and of the trip's start |
| Photon | Place search | What you type in the search box |
| Open-Meteo | Weather | Rounded coordinates and dates |
| Frankfurter | Exchange rates | The two currencies and the date |

You can point `OSRM_URL` and `PHOTON_URL` in `.env` at your own servers.

## Security design

- Every route needs a session unless it is marked public. Only sign-in, registration and the health check are, plus the app's static files, which hold no user data. A test checks every registered route.
- Every trip route must declare a minimum role or the server will not start. Outsiders get `404`, so they cannot tell whether a trip exists.
- Passwords use Argon2id. Session and invite tokens are stored only as hashes, and two-factor secrets are encrypted.
- State-changing requests must come from `APP_ORIGIN`.
- Pictures fetched from a web address can only come from public internet addresses. The address is checked after DNS lookup and again on every redirect, and the picture is re-encoded.
- Uploads are identified by their content, stored under random names, and sent only after a permission check. Documents are always sent as downloads, and photos are re-encoded without their location.
- `CF-Connecting-IP` is believed only from `TRUSTED_PROXY_IPS`.
- Sign-ins and trip changes are recorded in the `audit_log` table for two years.
- Lowering someone's role or removing them cancels the trip's open invite links, so an old link can't restore their access.
- Uploads stop while less than 1 GB of disk space is free, so the database can always save.
