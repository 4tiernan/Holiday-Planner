# Holiday Planner

A private, self-hosted trip planner for the family. It runs as one container on a Proxmox VM behind a Cloudflare Tunnel.

All planned features are built:

- Accounts, two-factor sign-in, trips and sharing
- Day-by-day itinerary with drag-and-drop, timezones, travel times and a live map
- Bookings, documents, stop pictures and weather
- Expenses in any currency, even or custom splits, who owes whom, and fuel or charging estimates
- Shared packing list
- Trip photos in a day-by-day memory book, and a ZIP export of the whole trip
- Printable itinerary and overview map
- Installable app that works without signal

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

## Install on Proxmox

### 1. Create the VM

Use a Debian VM with 2 vCPU, 2 GB RAM and a 32 GB disk, and give it a fixed LAN IP. Install [Docker Engine](https://docs.docker.com/engine/install/debian/) and `git`.

A VM is recommended over an LXC because this app is exposed to the internet and a VM isolates it better. If you do use an LXC, make it unprivileged and turn on the `nesting` and `keyctl` features.

### 2. Configure and start

Pushing to `main` makes GitHub Actions test the code and publish the container image, so wait for the first run to finish. If the repository or package is private, first sign in on the VM with a GitHub token that has only the `read:packages` scope: `docker login ghcr.io`.

```
git clone https://github.com/4tiernan/Holiday-Planner.git
cd Holiday-Planner
cp .env.example .env
chmod 600 .env
openssl rand -hex 32      # paste the result into APP_SECRET
nano .env
docker compose up -d --wait
docker compose logs app   # shows the invite code for the first account
```

With `cloudflared` on another machine, set these in `.env`:

| Setting | Value |
|---|---|
| `APP_ORIGIN` | The public address, such as `https://planner.example.com` |
| `BIND_ADDRESS` | This VM's LAN IP |
| `TRUSTED_PROXY_IPS` | The `cloudflared` machine's LAN IP |

### 3. Lock down the port

In Proxmox, open the VM's **Firewall** page and:

1. Add a rule: direction **in**, action **ACCEPT**, protocol **tcp**, source **the cloudflared machine's IP**, destination port **3000**.
2. Add a similar rule for SSH (port 22) from your own PC.
3. Under **Options**, set the input policy to **DROP** and turn the firewall on. Check that the firewall is also on for the VM's network device and at datacenter level. Before turning it on at datacenter level, make sure you will still be able to reach the Proxmox web page (port 8006).

Do this in Proxmox rather than with `ufw` inside the VM, because Docker's published ports bypass `ufw`.

### 4. Point the tunnel at it

In the Cloudflare dashboard, add a public hostname to your existing tunnel with the service `http://<VM-IP>:3000`.

For that hostname, leave Rocket Loader and Email Address Obfuscation off. They inject scripts that the app's security policy blocks.

## Update

Push to `main` and wait for the green tick on GitHub. Then, on the VM:

```
./update.sh
```

It backs up the database, downloads the new version, restarts, and checks that the app is healthy. Database changes are applied on startup.

### Rolling back

1. Set `APP_VERSION` in `.env` to an earlier tag, such as `sha-1a2b3c4`. Tags are listed on the GitHub package page.
2. Run `docker compose up -d --wait`.
3. If the newer version had changed the database, restore the backup made just before the update.

## Back up and restore

Schedule backups of the whole VM in Proxmox. They include `.env`, which holds `APP_SECRET`. For a database copy at any time:

```
docker compose exec app node dist/cli.js backup
```

This also covers uploaded documents, pictures and trip photos. The newest 7 are kept in the data volume under `/data/backups`, so they protect against mistakes but not a failed disk. Keep the Proxmox backups for that. To restore one:

```
docker compose run --rm --entrypoint ls app /data/backups
docker compose down
docker compose run --rm --entrypoint sh app -c \
  'rm -f /data/planner.db-wal /data/planner.db-shm && cp /data/backups/<name>/planner.db /data/planner.db && cp -r /data/backups/<name>/files/. /data/files/'
docker compose up -d --wait
```

## Accounts

- **Family members** join with a trip invite link, or with `REGISTRATION_INVITE_CODE` if you set one. Otherwise registration is closed.
- **Forgotten password:** this prints a new password and signs out all of that person's devices. Add `--disable-2fa` if they lost their authenticator and recovery codes.

```
docker compose exec app node dist/cli.js reset-password <email or username>
```

## Outside services

All are free and need no key. The server, not your phone, contacts all of them except the map.

| Service | Used for | What it receives |
|---|---|---|
| OpenFreeMap | Map background | Your device's IP address and the area you view |
| OSRM public server | Driving routes | Coordinates of stops |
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
