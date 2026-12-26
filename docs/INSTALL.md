# Installing Holiday Planner

This sets the planner up on a Proxmox server, reachable from the internet through a Cloudflare Tunnel.

> The app is vibe coded: an AI wrote it. Read [what that means](../README.md#vibe-coded) before putting private documents in it.

## Before you start

You need:

- A Proxmox server, and its web page open in your browser
- A domain name managed by Cloudflare
- A Cloudflare Tunnel that already works. It can run on this VM or on another machine.

## 1. Create the VM

Use a Debian VM with 2 vCPU, 2 GB RAM and a 32 GB disk, and give it a fixed LAN IP. Install [Docker Engine](https://docs.docker.com/engine/install/debian/) and `git`.

A VM is recommended over an LXC because this app is exposed to the internet and a VM isolates it better. If you do use an LXC, make it unprivileged and turn on the `nesting` and `keyctl` features.

## 2. Configure and start

Every version is tested and published by GitHub, so there is nothing to build on the VM. Run these commands on the VM:

```
git clone https://github.com/4tiernan/Holiday-Planner.git
cd Holiday-Planner
cp .env.example .env
chmod 600 .env
openssl rand -hex 32      # paste the result into APP_SECRET
nano .env                 # see the table below; Ctrl+O saves, Ctrl+X closes
docker compose up -d --wait
docker compose logs app   # shows the invite code for the first account
```

Your `.env` needs these settings:

| Setting | Value |
|---|---|
| `APP_SECRET` | The long random text from `openssl` above. Keep a copy somewhere safe |
| `APP_ORIGIN` | The public address, such as `https://planner.example.com` |
| `BIND_ADDRESS` | This VM's LAN IP, or `127.0.0.1` if `cloudflared` runs on this VM |
| `TRUSTED_PROXY_IPS` | The `cloudflared` machine's LAN IP. See below if it runs on this VM |

If `cloudflared` runs on this VM, connections reach the app through Docker's own network. Find the address to use for `TRUSTED_PROXY_IPS` with `docker network inspect holiday-planner_default --format '{{(index .IPAM.Config 0).Gateway}}'` once the app has started, then run `docker compose up -d --wait` again.

If the download is refused because the package is private, sign in first with `docker login ghcr.io` and a GitHub token that has only the `read:packages` scope.

## 3. Lock down the port

In Proxmox, open the VM's **Firewall** page and:

1. Add a rule: direction **in**, action **ACCEPT**, protocol **tcp**, source **the cloudflared machine's IP**, destination port **3000**.
2. Add a similar rule for SSH (port 22) from your own PC.
3. Under **Options**, set the input policy to **DROP** and turn the firewall on. Check that the firewall is also on for the VM's network device and at datacenter level. Before turning it on at datacenter level, make sure you will still be able to reach the Proxmox web page (port 8006).

Do this in Proxmox rather than with `ufw` inside the VM, because Docker's published ports bypass `ufw`.

## 4. Point the tunnel at it

In the Cloudflare dashboard, add a public hostname to your existing tunnel with the service `http://<VM-IP>:3000`.

For that hostname, leave Rocket Loader and Email Address Obfuscation off. They inject scripts that the app's security policy blocks.

If `cloudflared` runs on this VM, use `http://127.0.0.1:3000` instead.

## 5. Create the first account

1. Open your public address and choose **Create an account**.
2. Enter your details and the invite code from step 2. If it has scrolled away, run `docker compose logs app` again. The code changes each time the app restarts, so use the last one shown.
3. Open **Account** and turn on two-factor sign-in.
4. Still under **Account**, check the list of signed-in devices. It should show your own internet address. If it shows the `cloudflared` machine's address, fix `TRUSTED_PROXY_IPS`.

## 6. Check that it's locked down

From a device other than the `cloudflared` machine, open `http://<VM-IP>:3000`. It should **not** load. If it does, go back to step 3.

## 7. Invite the family

In a trip, open **More** and create an invite link. Whoever opens it can register and joins that trip. On phones, add the site to the home screen to use it like an app.

## Update

On the VM:

```
./update.sh
```

If you changed the code yourself, push it to `main` first and wait for the green tick on GitHub.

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

## If something goes wrong

| What you see | What to try |
|---|---|
| The app won't start | Run `docker compose logs app`. A wrong setting in `.env` is named in the message |
| "Request blocked: unexpected origin" | `APP_ORIGIN` must match the address in your browser exactly, with `https://` and no slash at the end |
| Cloudflare shows error 502 | The tunnel can't reach the app. Check `BIND_ADDRESS`, the firewall rule, and the tunnel's service address |
| The page is blank | Turn off Rocket Loader for this hostname in Cloudflare |
| "Too many requests" for everyone at once | `TRUSTED_PROXY_IPS` is empty or wrong, so all visitors look like one |
