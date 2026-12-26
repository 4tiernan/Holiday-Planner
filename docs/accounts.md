---
title: Accounts and invites
layout: default
nav_order: 6
---

# Accounts and invites

Everyone signs in with their email address and a password. Nobody can sign up without an invite.

## Who can invite whom

| Who | Can do |
|---|---|
| **The admin**, whoever created the first account | Invite someone to create an account and plan their own trips. This doesn't share any of the admin's trips |
| **A trip's owner** | Share that trip, including with people who don't have an account yet |

## Invite someone to the planner

Only the admin can do this.

1. Open **Account** and find **Invite people to Holiday Planner**.
2. Enter their email address and press **Create invite link**.
3. Press **Email invite**, **Share** or **Copy** to send it.

The link works once, for 7 days, and only for that email address.

## Share a trip

In the trip, open **More** and find **Shared with**. Start typing the person's name or email address, choose whether they can view or edit, then press one of these. People who already have an account are listed as you type, so you can pick them: the admin sees everyone, and other owners see people from trips they own.

| Button | They can see the trip | What happens |
|---|---|---|
| **Add** | Until you remove them | If they have an account, they're on the trip straight away. If not, you get a link to send them, which works for 30 days |
| **Create temporary link** | Until the trip ends | You get a link to send them |

Send the link with **Email invite**, **Share** or **Copy**. If they don't have an account, they create one from the link and join the trip in the same step. Every link only works for the email address you entered. They have to sign up or sign in with it.

### Temporary links

Use these for people who only need the trip while it's on.

- **When it ends:** the link and their access last until the end of the trip's last day, or for 7 days if the trip is already over. If you make the trip longer, their access is extended too.
- **Afterwards:** they lose the trip, including its expenses and photos, but keep their account.
- **To let them stay:** press **Keep** next to their name before the trip ends.

### Cancel a link

Press **Revoke** next to it. Making a new link for the same person also replaces the old one. Removing someone from the trip, or lowering their access, cancels all of that trip's open links.

#### If someone forwards a link

The planner doesn't send email, so it can't check that an address really belongs to the person signing up. If someone new forwards their link, whoever opens it could sign up with the address it was made for. Links to people who already have an account are safe from this, because they have to sign in.

## What each person can do

| | Can view | Can edit | Owner |
|---|---|---|---|
| See the trip | Yes | Yes | Yes |
| See documents and expenses marked **Editors only** | No | Yes | Yes |
| Change the trip | No | Yes | Yes |
| Share or delete the trip | No | No | Yes |

## Forgotten password

This prints a new password and signs out all of that person's devices. On the Proxmox host:

```
holiday-planner run docker compose exec -T app node dist/cli.js reset-password sam@example.com
```

If you installed by hand, run this on the VM:

```
docker compose exec app node dist/cli.js reset-password sam@example.com
```

Add `--disable-2fa` at the end if they lost both their authenticator and their recovery codes.

## A shared code instead of links

If you set `REGISTRATION_INVITE_CODE` in `.env`, anyone who knows that code can create an account. It is off unless you set it.
