#!/usr/bin/env bash
# One-time setup of a fresh Contabo VPS (Ubuntu 22.04 / 24.04). Run as root:
#
#   curl -fsSL https://raw.githubusercontent.com/<you>/skills-marketplace-api/main/deploy/setup-vps.sh -o setup-vps.sh
#   sudo bash setup-vps.sh "ssh-ed25519 AAAA... github-actions-deploy"
#
# For a NEW server only (your current VPS already has Docker and the deploy user).
# Creates a "deploy" user for CI (SSH key only), installs Docker, enables the firewall
# (SSH, HTTP, HTTPS only), automatic security updates, fail2ban, a swap file, the shared
# "edge" network, and the folders /opt/edge (proxy) and /opt/dial4work (this app).
set -euo pipefail

DEPLOY_KEY="${1:?pass the CI public SSH key (the private half goes in the GitHub secret VPS_SSH_KEY)}"
APP_DIR=/opt/dial4work

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get upgrade -y
apt-get install -y ca-certificates curl ufw fail2ban unattended-upgrades

# Docker (official script) + compose plugin
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

# deploy user: can run docker, logs in with the CI key only
id deploy >/dev/null 2>&1 || adduser --disabled-password --gecos "" deploy
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
grep -qF "$DEPLOY_KEY" /home/deploy/.ssh/authorized_keys 2>/dev/null || echo "$DEPLOY_KEY" >> /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys

# Folders: shared proxy + this app (compose.yml and scripts are copied by CI; .env files are yours)
install -d -o deploy -g deploy /opt/edge "$APP_DIR"
docker network inspect edge >/dev/null 2>&1 || docker network create edge

# Firewall: only SSH, HTTP, HTTPS. (Docker publishes only Caddy's 80/443; the database has no port.)
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

# Security updates + brute-force protection for SSH
dpkg-reconfigure -f noninteractive unattended-upgrades
systemctl enable --now fail2ban

# 2 GB swap if none (protects small plans from out-of-memory during image pulls)
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo
echo "Done. Next:"
echo "  1. Add the server's host key to GitHub secret VPS_KNOWN_HOSTS:   ssh-keyscan -H $(hostname -I | awk '{print $1}')"
echo "  2. Start the shared proxy: copy deploy/edge/* to /opt/edge, then: cd /opt/edge && docker compose up -d"
echo "  3. Create $APP_DIR/.env and api.env from the examples in deploy/ (as user deploy)."
echo "  4. Push the API repo to main — CI copies the stack files and starts everything."
echo "  Optional hardening once your own key works: set 'PasswordAuthentication no' and 'PermitRootLogin prohibit-password' in /etc/ssh/sshd_config."
