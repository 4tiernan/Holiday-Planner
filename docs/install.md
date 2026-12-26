---
title: Install
layout: default
nav_order: 2
---

# Install on Proxmox

One command creates a VM, installs everything in it and starts the app.

## Before you start

You need:

- Proxmox 8 or newer on an Intel or AMD machine
- A domain name managed by Cloudflare
- A Cloudflare Tunnel that already works, with `cloudflared` on a different machine from the new VM

Have these ready:

- The public address, such as `https://planner.example.com`
- An unused LAN address for the VM, such as `192.168.1.50/24`
- The LAN address of the machine running `cloudflared`

If your setup is different, [install it by hand](install-by-hand.md) instead.

## Run it

In Proxmox, select your server, open **Shell**, and run:

```
bash -c "$(curl -fsSL https://raw.githubusercontent.com/4tiernan/Holiday-Planner/main/proxmox.sh)" -- install
```

It asks a few questions, shows a summary, and changes nothing until you agree. At the end it prints the invite code for the first account and what to enter in Cloudflare.

Then [connect it and sign in](connect.md).

{: .note }
> This runs a script from the internet as root. To read it first, [open it on GitHub](https://github.com/4tiernan/Holiday-Planner/blob/main/proxmox.sh).

## What it sets up

- A Debian 13 VM called `holiday-planner` with 2 cores, 2 GB of memory and a 32 GB disk, starting with the server
- Only the `cloudflared` machine can reach the app. The VM enforces this itself, and there are matching Proxmox firewall rules for when that firewall is on.
- No SSH and no passwords. You manage it from the Proxmox host.
- Debian security updates install by themselves. If one needs a restart, the VM restarts at 4 am.
- A `holiday-planner` command on the Proxmox host

## The holiday-planner command

Run these in the Proxmox **Shell**:

| Command | What it does |
|---|---|
| `holiday-planner update` | Backs up the database, then installs the newest version |
| `holiday-planner invite-code` | Shows the invite code for the first account |
| `holiday-planner run <command>` | Runs a command in the VM, in the app's folder |

If you have several VMs with that name, put `VMID=<number>` in front.

`update` updates the app, not this command. To refresh the command as well, run the install line with `update` at the end instead of `install`.

### Commands in this guide

Where a page says to run `docker compose exec app ...` on the VM, run this on the Proxmox host instead:

```
holiday-planner run docker compose exec -T app ...
```

## Changing it later

To log in on the VM's console in Proxmox, first set a password with `qm guest passwd <VM number> root`.

If the `cloudflared` machine's address changes:

1. Log in on the console and change `TRUSTED_PROXY_IPS` in `/opt/holiday-planner/.env`.
2. In that folder, run `systemctl restart docker && docker compose up -d --wait`.
3. In Proxmox, change the address on the VM's **Firewall** page too.
