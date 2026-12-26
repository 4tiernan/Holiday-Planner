---
title: Troubleshooting
layout: default
nav_order: 8
---

# Troubleshooting

## Signing in and invites

| What you see | What to try |
|---|---|
| "This invite is for a different email address" | Sign up or sign in with the address the invite was sent to, or ask for a new link |
| "This invite link has expired or been revoked" | Ask for a new link. Making a new one for the same person also cancels the old one |
| "There is already an account with that email" | Sign in instead, then open the invite link again |
| Forgotten password | See [Forgotten password](accounts.md#forgotten-password) |

## The site

| What you see | What to try |
|---|---|
| The app won't start | Run `docker compose logs app` on the VM. A wrong setting in `.env` is named in the message |
| "Request blocked: unexpected origin" | `APP_ORIGIN` must match the address in your browser exactly, with `https://` and no slash at the end |
| Cloudflare shows error 502 | The tunnel can't reach the app. Check `BIND_ADDRESS`, the firewall rule, and the tunnel's service address |
| An old version of the app, such as one that asks for a username | Your browser saved an older copy. Close every planner tab and any installed planner app, then open it again. If that doesn't help, clear the site data for the address |
| The page is blank | Turn off Rocket Loader for this hostname in Cloudflare |
| "Too many requests" for everyone at once | `TRUSTED_PROXY_IPS` is empty or wrong, so all visitors look like one |

## The installer

| What you see | What to try |
|---|---|
| Nothing happens, or `curl` shows an error | The Proxmox host can't reach GitHub. Check its internet connection and DNS |
| "There is already a VM called holiday-planner here" | It's already installed. Use `holiday-planner update` |
| "VM ... is not answering" | It may still be starting. Wait a minute and try again |
| "Setup did not finish" | It shows the end of the setup log. If there's no log, the VM probably had no network: check the address, router and DNS server you entered |
| "The Debian download is damaged" | Run it again. Nothing was created |
