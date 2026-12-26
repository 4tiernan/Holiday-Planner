---
title: Install by hand
layout: default
nav_order: 3
---

# Install by hand

Use this if [the one-line installer](install.md) doesn't suit your setup, for example when `cloudflared` runs on the same VM.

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

If `cloudflared` runs on this VM, connections reach the app through Docker's own network. Once the app has started, find the address to use for `TRUSTED_PROXY_IPS`, then run `docker compose up -d --wait` again:

{% raw %}
```
docker network inspect holiday-planner_default --format '{{(index .IPAM.Config 0).Gateway}}'
```
{% endraw %}

## 3. Lock down the port

In Proxmox, open the VM's **Firewall** page and:

1. Add a rule: direction **in**, action **ACCEPT**, protocol **tcp**, source **the cloudflared machine's IP**, destination port **3000**.
2. Add a similar rule for SSH (port 22) from your own PC.
3. Under **Options**, set the input policy to **DROP** and turn the firewall on.
4. Check that the firewall is also on for the VM's network device and at datacenter level. Before turning it on at datacenter level, make sure you will still be able to reach the Proxmox web page (port 8006).

Do this in Proxmox rather than with `ufw` inside the VM, because Docker's published ports bypass `ufw`.

Then [connect it and sign in](connect.md).
