# Holiday Planner

A private, self-hosted trip planner for the family. It runs as one container on a Proxmox VM behind a Cloudflare Tunnel.

> **This app is vibe coded.** An AI (Claude Code) wrote the code, tests and docs, directed by a person describing what they wanted. See [what that means for you](docs/security.md#vibe-coded).

What it does:

- Day-by-day itinerary with drag-and-drop, timezones, driving times, weather and a live map
- Bookings and documents, expenses and who owes whom, a shared packing list, and a photo memory book
- Printable itinerary and map, and a ZIP export of the whole trip
- Installable app that works without signal
- Trips shared by email invite, with two-factor sign-in

## Install it

On your Proxmox host, as root:

```
bash -c "$(curl -fsSL https://raw.githubusercontent.com/4tiernan/Holiday-Planner/main/proxmox.sh)" -- install
```

Read [what you need first](docs/install.md). To update later, run `holiday-planner update`.

## Documentation

Read it at **<https://4tiernan.github.io/Holiday-Planner/>**, or here:

- [Install](docs/install.md), [install by hand](docs/install-by-hand.md), then [connect and sign in](docs/connect.md)
- [Using it](docs/using-it.md)
- [Accounts and invites](docs/accounts.md)
- [Update and back up](docs/update-and-back-up.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Security and privacy](docs/security.md)
- [Development](docs/development.md)

## Run it on your PC

With Node.js 22.12 or newer:

```
npm install
npm run dev
```

Open http://localhost:5173. The first time, the terminal prints an invite code for the first account.
