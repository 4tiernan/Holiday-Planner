---
title: Update and back up
layout: default
nav_order: 7
---

# Update and back up

## Update

On the Proxmox host:

```
holiday-planner update
```

If you installed by hand, run `./update.sh` on the VM instead.

Either way, it backs up the database, downloads the new version, restarts, and checks that the app is healthy. Database changes are applied on startup.

If you changed the code yourself, push it to `main` first and wait for the green tick on GitHub.

## Roll back

On the VM, in the app's folder (`/opt/holiday-planner` if you used the installer):

1. Set `APP_VERSION` in `.env` to an earlier tag, such as `sha-1a2b3c4`. Tags are listed on the [GitHub package page](https://github.com/4tiernan/Holiday-Planner/pkgs/container/holiday-planner).
2. Run `docker compose up -d --wait`.
3. If the newer version had changed the database, [restore the backup](#restore) made just before the update.

## Back up

Schedule backups of the whole VM in Proxmox. They include `.env`, which holds `APP_SECRET`.

For a copy of just the app's data at any time, run this on the VM:

```
docker compose exec app node dist/cli.js backup
```

It covers the database, uploaded documents, pictures and trip photos. The newest 7 are kept in the data volume under `/data/backups`, so they protect against mistakes but not a failed disk. Keep the Proxmox backups for that.

## Restore

{: .warning }
> This replaces the current database with the one from the backup.

On the VM, in the app's folder. The first command lists the backups. Put the one you want in place of `<name>`:

```
docker compose run --rm --entrypoint ls app /data/backups
docker compose down
docker compose run --rm --entrypoint sh app -c \
  'rm -f /data/planner.db-wal /data/planner.db-shm && cp /data/backups/<name>/planner.db /data/planner.db && cp -r /data/backups/<name>/files/. /data/files/'
docker compose up -d --wait
```
