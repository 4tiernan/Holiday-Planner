---
title: Security and privacy
layout: default
nav_order: 9
---

# Security and privacy

## Vibe coded

- **How it was made:** a person decided what the app should do, and an AI (Claude Code) wrote the code, tests and docs.
- **What has been checked:** automated tests run before every release, including tests that try to reach other people's trips. The AI also reviewed the security of every endpoint.
- **What hasn't:** no independent security expert has audited it. The AI's review can miss the same things the AI missed when writing it.
- **What to do about it:** install updates, keep backups, turn on two-factor sign-in, and don't make it the only copy of anything important, such as passport scans or tickets.

It is a personal project and comes with no warranty or support.

## Outside services

All are free and need no key. The server, not your phone, contacts all of them except the map and Google Maps.

| Service | Used for | What it receives |
|---|---|---|
| OpenFreeMap | Map background | Your device's IP address and the area you view |
| OSRM public server | Driving routes | Coordinates of stops and of the trip's start |
| Photon | Place search | What you type in the search box, and your start location to the nearest 10 km or so |
| Open-Meteo | Weather | Rounded coordinates and dates |
| Frankfurter | Exchange rates | The two currencies and the date |
| Google Maps | Only if you press **Directions** | Your device opens Google Maps with that stop's coordinates |

You can point `OSRM_URL` and `PHOTON_URL` in `.env` at your own servers.

## How it's protected

- **Everything needs a sign-in.** The only exceptions are sign-in, registration, the health check, and the app's static files, which hold no user data. A test checks every registered route.
- **Every trip route declares who may use it**, or the server will not start. Outsiders get `404`, so they can't tell whether a trip exists. Temporary access is checked on every request, so it stops the moment it ends.
- **Secrets:** passwords use Argon2id. Session and invite tokens are stored only as hashes, and two-factor secrets are encrypted.
- **Invites** are tied to one email address and expire. Lowering someone's role or removing them cancels the trip's open links, so an old link can't restore their access.
- **Changes** must come from `APP_ORIGIN`.
- **Pictures from a web address** can only come from public internet addresses. The address is checked after DNS lookup and again on every redirect, and the picture is re-encoded.
- **Uploads** are identified by their content, stored under random names, and sent only after a permission check. Documents are always sent as downloads, and photos are re-encoded without their location. Uploads stop while less than 1 GB of disk space is free, so the database can always save.
- **`CF-Connecting-IP`** is believed only from `TRUSTED_PROXY_IPS`.
- **Records:** sign-ins and trip changes are kept in the `audit_log` table for two years.
