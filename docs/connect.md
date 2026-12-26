---
title: Connect and sign in
layout: default
nav_order: 4
---

# Connect and sign in

Do this once, after [installing](install.md).

## 1. Point the tunnel at it

In the Cloudflare dashboard, add a public hostname to your existing tunnel with the service `http://<VM-IP>:3000`. If `cloudflared` runs on the same VM, use `http://127.0.0.1:3000`.

For that hostname, leave Rocket Loader and Email Address Obfuscation off. They inject scripts that the app's security policy blocks.

## 2. Create the first account

1. Open your public address and choose **Create an account**.
2. Enter your details and the invite code the installer printed. The code changes each time the app restarts. To see the current one, run `holiday-planner invite-code` on the Proxmox host, or `docker compose logs app` on the VM if you installed by hand.
3. Open **Account** and turn on two-factor sign-in.
4. Still under **Account**, check the list of signed-in devices. It should show your own internet address. If it shows the `cloudflared` machine's address, fix `TRUSTED_PROXY_IPS`.

This first account is [the admin](accounts.md#who-can-invite-whom).

## 3. Check that it's locked down

From a device other than the `cloudflared` machine, open `http://<VM-IP>:3000`. It should **not** load. If it does, go back to [locking down the port](install-by-hand.md#3-lock-down-the-port).

## 4. Turn on backups

Add the VM to your Proxmox backups. See [Update and back up](update-and-back-up.md#back-up).

## 5. Invite the family

See [Accounts and invites](accounts.md).
