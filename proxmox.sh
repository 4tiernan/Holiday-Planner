#!/usr/bin/env bash
# Runs Holiday Planner in its own VM. To install it, run this on the Proxmox host, as root:
#
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/4tiernan/Holiday-Planner/main/proxmox.sh)" -- install
#
# That also keeps a copy of this script on the host, as the command holiday-planner.
# Running the line above with "update" instead of "install" refreshes that copy too.
set -euo pipefail

NAME=holiday-planner
REPO=https://github.com/4tiernan/Holiday-Planner.git
IMAGES=https://cloud.debian.org/images/cloud/trixie/latest
IMAGE=debian-13-genericcloud-amd64.qcow2
APP_DIR=/opt/holiday-planner
STATE=/var/lib/holiday-planner/state
SETUP_LOG=/var/log/holiday-planner-setup.log
COMMAND=/usr/local/sbin/holiday-planner
DOCS=https://4tiernan.github.io/Holiday-Planner

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\033[31mError: %s\033[0m\n' "$*" >&2; exit 1; }
usage() {
  cat <<USAGE
Runs Holiday Planner in its own VM. Use it on the Proxmox host, as root:

  holiday-planner install        create the VM and start the app
  holiday-planner update         back up the database and install the newest version
  holiday-planner invite-code    show the code for creating the first account
  holiday-planner run <command>  run a command in the VM, in the app's folder

The VM is found by its name. If you have several, put VMID=<number> before the command.
Guide: $DOCS
USAGE
}

# Keeps this script on the host as a command, whether it was run from a file or with bash -c.
keep_command() {
  [[ $0 != "$COMMAND" ]] || return 0
  local new=$COMMAND.new
  if [[ -n ${BASH_EXECUTION_STRING:-} ]]; then printf '%s\n' "$BASH_EXECUTION_STRING" >"$new"; else cat -- "$0" >"$new"; fi
  chmod 755 "$new"
  mv "$new" "$COMMAND"
}

# --- questions ---------------------------------------------------------------
# Answers end up in config files, so each one must match a strict pattern.

is_ip() {
  local IFS=. part
  [[ $1 =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || return 1
  for part in $1; do ((10#$part <= 255)) || return 1; done
}
is_lan() { [[ $1 =~ ^[0-9.]+/[0-9]{1,2}$ ]] && is_ip "${1%/*}" && ((10#${1#*/} >= 8 && 10#${1#*/} <= 30)); }
is_origin() { [[ $1 =~ ^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]]; }
is_vlan() { [[ -z $1 ]] || { [[ $1 =~ ^[0-9]{1,4}$ ]] && ((10#$1 >= 1 && 10#$1 <= 4094)); }; }
is_bridge() { [[ $1 =~ ^[A-Za-z0-9_.-]+$ && -d /sys/class/net/$1 ]]; }
is_storage() { [[ -n $1 ]] && grep -qxF -- "$1" <<<"$STORAGES"; }
is_free_id() { [[ $1 =~ ^[1-9][0-9]{2,8}$ ]] && pvesh get /cluster/nextid --vmid "$1" >/dev/null 2>&1; }

ip_number() { local IFS=. a b c d; read -r a b c d <<<"$1"; echo $(((10#$a << 24) + (10#$b << 16) + (10#$c << 8) + 10#$d)); }
same_network() { # address/bits other-address
  local shift=$((32 - 10#${1#*/}))
  (($(ip_number "${1%/*}") >> shift == $(ip_number "$2") >> shift))
}

# ask <variable> <question> <default> <check> <what to say if it is wrong>
ask() {
  local answer
  while :; do
    read -rp "$2${3:+ [$3]}: " answer </dev/tty || die "No answer given"
    answer=${answer:-$3}
    if [[ $1 == ORIGIN ]]; then # forgive the usual variations
      answer=${answer,,}; answer=${answer%/}
      [[ $answer == *://* ]] || answer=https://$answer
    fi
    if "$4" "$answer"; then printf -v "$1" '%s' "$answer"; return; fi
    echo "  $5" >&2
  done
}

# --- talking to the VM -------------------------------------------------------

find_vm() {
  if [[ -z ${VMID:-} ]]; then
    VMID=$(qm list | awk -v n="$NAME" '$2 == n { print $1 }')
    [[ -n $VMID ]] || die "No VM called $NAME on this Proxmox host. If you renamed it, put VMID=<number> before the command"
    [[ $VMID != *$'\n'* ]] || die "There are several VMs called $NAME. Put VMID=<number> before the command"
  fi
  [[ $(qm status "$VMID") == *running* ]] || die "VM $VMID is not running. Start it first: qm start $VMID"
  qm agent "$VMID" ping >/dev/null 2>&1 || die "VM $VMID is not answering. If it has just started, wait a minute and try again"
}

# guest <seconds> <shell command>: runs it as root in the VM, passing on its output and exit code.
guest() {
  local reply
  reply=$(qm guest exec "$VMID" --timeout "$1" -- /usr/bin/env HOME=/root bash -c "$2") || return 125
  perl -MJSON -e '
    local $/; my $r = JSON->new->utf8->decode(<STDIN>);
    binmode $_, ":utf8" for *STDOUT, *STDERR;
    print STDOUT $r->{"out-data"} // ""; print STDERR $r->{"err-data"} // "";
    exit 124 unless $r->{exited};
    exit($r->{exitcode} // 1);' <<<"$reply"
}

invite_code() {
  guest 60 "cd $APP_DIR && docker compose logs --no-log-prefix app" | grep -o 'invite code: [^"]*' | tail -n 1 | cut -d' ' -f3- || true
}

# --- what the VM does on its first start -------------------------------------
# No secrets in here: the VM makes its own.

user_data() {
  cat <<YAML
#cloud-config
hostname: $NAME
manage_etc_hosts: true
timezone: $TIMEZONE
users: []
ssh_pwauth: false
package_update: true
package_upgrade: true
packages: [qemu-guest-agent, docker.io, docker-cli, docker-compose, git, openssl, iptables, ca-certificates, unattended-upgrades]
write_files:
  - path: /etc/apt/apt.conf.d/52holiday-planner
    content: |
      APT::Periodic::Update-Package-Lists "1";
      APT::Periodic::Unattended-Upgrade "1";
      Unattended-Upgrade::Automatic-Reboot "true";
      Unattended-Upgrade::Automatic-Reboot-Time "04:00";
  - path: /etc/systemd/system/docker.service.d/holiday-planner.conf
    content: |
      # Docker does not start unless the firewall rules are in place.
      [Service]
      ExecStartPre=/usr/local/sbin/holiday-planner-firewall
  - path: /usr/local/sbin/holiday-planner-firewall
    permissions: '0755'
    content: |
      #!/bin/bash
      # Only the machines in TRUSTED_PROXY_IPS may reach the app. Docker's ports skip the
      # usual firewall chains, so this goes in the one Docker keeps for its users.
      # After changing .env: systemctl restart docker
      set -euo pipefail
      setting() { sed -n "s/^\$1=//p" $APP_DIR/.env 2>/dev/null | tail -n 1; }
      port=\$(setting PORT || true)
      ips=\$(setting TRUSTED_PROXY_IPS || true)
      iptables -w -N DOCKER-USER 2>/dev/null || true
      iptables -w -N HOLIDAY-PLANNER 2>/dev/null || true
      iptables -w -F HOLIDAY-PLANNER
      for ip in \${ips//,/ }; do iptables -w -A HOLIDAY-PLANNER -s "\$ip" -j RETURN; done
      iptables -w -A HOLIDAY-PLANNER -j DROP
      rule=(-p tcp -m conntrack --ctorigdstport "\${port:-3000}" --ctdir ORIGINAL -j HOLIDAY-PLANNER)
      iptables -w -C DOCKER-USER "\${rule[@]}" 2>/dev/null || iptables -w -I DOCKER-USER "\${rule[@]}"
  - path: /usr/local/sbin/holiday-planner-setup
    permissions: '0755'
    content: |
      #!/bin/bash
      set -euo pipefail
      export HOME=/root
      mkdir -p ${STATE%/*}
      exec >>$SETUP_LOG 2>&1
      trap 'echo failed >$STATE' ERR
      systemctl disable --now ssh.service ssh.socket || true
      systemctl start qemu-guest-agent || true
      [ -d $APP_DIR ] || git clone $REPO $APP_DIR
      cd $APP_DIR
      if [ ! -e .env ]; then
        umask 077
        sed -e 's|^APP_ORIGIN=.*|APP_ORIGIN=$ORIGIN|' -e "s|^APP_SECRET=.*|APP_SECRET=\$(openssl rand -hex 32)|" \\
          -e 's|^BIND_ADDRESS=.*|BIND_ADDRESS=${ADDRESS%/*}|' -e 's|^TRUSTED_PROXY_IPS=.*|TRUSTED_PROXY_IPS=$TUNNEL|' .env.example >.env.new
        mv .env.new .env
      fi
      systemctl daemon-reload
      systemctl restart docker
      docker compose pull
      docker compose up -d --wait --wait-timeout 180
      echo ok >$STATE
runcmd:
  - /usr/local/sbin/holiday-planner-setup
YAML
}

network_config() {
  cat <<YAML
version: 2
ethernets:
  lan:
    match: { name: "e*" }
    addresses: [$ADDRESS]
    routes: [{ to: 0.0.0.0/0, via: $GATEWAY }]
    nameservers: { addresses: [$DNS] }
YAML
}

# --- commands ----------------------------------------------------------------

WORK='' CREATED=''
clean_up() {
  local code=$?
  [[ -z $WORK ]] || rm -rf "$WORK"
  # Only a VM this run made that has never been started.
  if ((code)) && [[ -n $CREATED ]]; then
    echo "Removing the unfinished VM $VMID..." >&2
    qm destroy "$VMID" --purge >&2 || true
    rm -f "/etc/pve/firewall/$VMID.fw"
  fi
}

install_vm() {
  [[ $(dpkg --print-architecture) == amd64 ]] || die "This needs a 64-bit Intel or AMD machine"
  command -v genisoimage >/dev/null || die "genisoimage is missing. Install it with: apt install genisoimage"
  if qm list | awk -v n="$NAME" '$2 == n { found = 1 } END { exit !found }'; then
    die "There is already a VM called $NAME here. To update it, run: holiday-planner update"
  fi
  STORAGES=$(pvesm status --content images | awk 'NR > 1 && $3 == "active" { print $1 }')
  [[ -n $STORAGES ]] || die "No active storage on this host can hold VM disks"
  TIMEZONE=$(readlink -f /etc/localtime | sed -n 's|^/usr/share/zoneinfo/||p')
  [[ $TIMEZONE =~ ^[A-Za-z0-9_+/-]+$ ]] || TIMEZONE=Etc/UTC

  say "Holiday Planner needs its own VM: 2 cores, 2 GB of memory and up to 32 GB of disk"
  echo "Press Enter to accept a suggestion in [brackets]."
  local storage bridge vlan answer
  ask ORIGIN "Public address, such as https://planner.example.com" "" is_origin "Enter just the address: no path or port"
  ask ADDRESS "Unused LAN address for the VM, such as 192.168.1.50/24" "" is_lan "Enter an address and network size, such as 192.168.1.50/24"
  while ping -c 1 -W 1 "${ADDRESS%/*}" >/dev/null 2>&1; do
    ask ADDRESS "${ADDRESS%/*} is already in use. Choose another" "" is_lan "Enter an address and network size, such as 192.168.1.50/24"
  done
  ask GATEWAY "Router (gateway)" "$(ip -4 route show default | awk '{ print $3; exit }')" is_ip "Enter an address such as 192.168.1.1"
  same_network "$ADDRESS" "$GATEWAY" || die "The router $GATEWAY is not in the same network as $ADDRESS"
  ask DNS "DNS server" "$GATEWAY" is_ip "Enter an address such as 192.168.1.1"
  ask TUNNEL "Address of the machine running cloudflared" "" is_ip "Enter an address such as 192.168.1.20"
  [[ $TUNNEL != "${ADDRESS%/*}" ]] || die "cloudflared has to run on a different machine from this VM. To set it up by hand, see $DOCS/install-by-hand"
  ask bridge "Network bridge" vmbr0 is_bridge "There is no such bridge on this host"
  ask vlan "VLAN tag, or leave empty for none" "" is_vlan "Enter a number from 1 to 4094"
  echo "Storage that can hold the disk: ${STORAGES//$'\n'/, }"
  ask storage "Storage" "$(grep -xE 'local-(lvm|zfs)' <<<"$STORAGES" | head -n 1 || head -n 1 <<<"$STORAGES")" is_storage "Choose one of the storages listed"
  ask VMID "VM number" "$(pvesh get /cluster/nextid | tr -d '"')" is_free_id "That number is taken or not valid"

  say "About to create VM $VMID ($NAME)"
  printf '  %-16s %s\n' "Public address" "$ORIGIN" "VM address" "$ADDRESS via $GATEWAY, DNS $DNS" "Allowed in" "only $TUNNEL, to port 3000" \
    "Network" "$bridge${vlan:+, VLAN $vlan}" "Disk" "32 GB on $storage"
  read -rp "Go ahead? [y/N]: " answer </dev/tty || answer=
  [[ ${answer,,} == y || ${answer,,} == yes ]] || { echo "Nothing was changed."; exit 0; }

  WORK=$(mktemp -d /var/tmp/holiday-planner.XXXXXX)
  trap clean_up EXIT
  trap 'exit 130' INT TERM

  say "Downloading Debian"
  curl -fL --proto '=https' --progress-bar -o "$WORK/$IMAGE" "$IMAGES/$IMAGE"
  curl -fsSL --proto '=https' "$IMAGES/SHA512SUMS" | awk -v f="$IMAGE" '$2 == f' >"$WORK/sum"
  [[ -s $WORK/sum ]] || die "Debian's checksum list does not mention $IMAGE"
  (cd "$WORK" && sha512sum --check --quiet sum) || die "The Debian download is damaged. Try again"

  # First-start settings, on a small disk that cloud-init recognises by its label.
  mkdir "$WORK/seed"
  user_data >"$WORK/seed/user-data"
  network_config >"$WORK/seed/network-config"
  printf 'instance-id: %s-%s\nlocal-hostname: %s\n' "$NAME" "$(date +%s)" "$NAME" >"$WORK/seed/meta-data"
  genisoimage -quiet -output "$WORK/seed.raw" -volid cidata -joliet -rock "$WORK/seed"

  say "Creating the VM"
  qm create "$VMID" --name "$NAME" --ostype l26 --cores 2 --memory 2048 --cpu x86-64-v2-AES --agent enabled=1 --onboot 1 \
    --scsihw virtio-scsi-single --serial0 socket --net0 "virtio,bridge=$bridge,firewall=1${vlan:+,tag=$vlan}" \
    --description "Holiday Planner, $ORIGIN. Update it from the Proxmox host with: holiday-planner update"
  CREATED=1
  qm set "$VMID" --scsi0 "$storage:0,import-from=$WORK/$IMAGE,discard=on,iothread=1" --scsi1 "$storage:0,import-from=$WORK/seed.raw" --boot order=scsi0
  qm disk resize "$VMID" scsi0 32G
  mkdir -p /etc/pve/firewall
  cat >"/etc/pve/firewall/$VMID.fw" <<FW
[OPTIONS]
enable: 1
policy_in: DROP

[RULES]
IN ACCEPT -source $TUNNEL -p tcp -dport 3000 # cloudflared
FW
  qm start "$VMID"
  CREATED=''
  keep_command

  say "Setting up the VM. This usually takes 3 to 10 minutes"
  local state='' end=$((SECONDS + 1200))
  while ((SECONDS < end)); do
    state=$(guest 20 "cat $STATE" 2>/dev/null) || state=''
    [[ -z $state ]] || break
    printf .
    sleep 5
  done
  echo
  if [[ $state != ok ]]; then
    guest 20 "tail -n 30 $SETUP_LOG" 2>/dev/null || true
    die "Setup did not finish. If there is no log above, open the VM's console in Proxmox: the usual cause is a wrong address, router or DNS server. To start again, remove the VM with: qm stop $VMID; qm destroy $VMID --purge"
  fi

  say "Holiday Planner is running"
  cat <<DONE
1. In Cloudflare, add a public hostname to your tunnel:
     ${ORIGIN#https://}  ->  http://${ADDRESS%/*}:3000
   Leave Rocket Loader and Email Address Obfuscation off for it.
2. Open $ORIGIN and create the first account with this invite code:
     $(invite_code)
   It changes when the app restarts. To see the current one: holiday-planner invite-code
3. Turn on two-factor sign-in under Account.
4. Add VM $VMID to your Proxmox backups.

To update later, run this on the Proxmox host: holiday-planner update
Guide: $DOCS
DONE
  if ! grep -qsE '^enable:[[:space:]]*1' /etc/pve/firewall/cluster.fw; then
    echo
    echo "The Proxmox firewall is off for this datacenter, so its rules for this VM have no effect yet."
    echo "The VM also blocks everyone but $TUNNEL by itself, so turning the Proxmox one on is optional."
  fi
}

main() {
  case ${1:-} in install | update | invite-code | run) ;; *) usage; exit 1 ;; esac
  [[ $EUID == 0 ]] || die "Run this as root on the Proxmox host"
  command -v qm >/dev/null || die "This has to run on the Proxmox host itself, not in a VM or container"
  case $1 in
    install) install_vm ;;
    update)
      find_vm
      keep_command
      say "Updating VM $VMID. This takes a minute or two"
      guest 900 "cd $APP_DIR && bash update.sh 2>&1" || die "The update did not finish. To go back to the version before, see $DOCS/update-and-back-up"
      ;;
    invite-code)
      find_vm
      code=$(invite_code)
      [[ -n $code ]] || die "No code found. It is only shown until the first account exists"
      echo "$code"
      ;;
    run)
      find_vm
      shift
      (($#)) || die "Say what to run, such as: holiday-planner run docker compose logs app"
      guest 900 "cd $APP_DIR && $(printf '%q ' "$@")"
      ;;
  esac
}
main "$@"; exit
