#!/usr/bin/env bash
# Runs ON THE VPS, from the uploaded checkout, invoked by .github/workflows/deploy.yml.
# Installs Docker on a bare box (first deploy only), then rebuilds and restarts the stack.
set -euo pipefail

cd "$(dirname "$0")/.."

# --- passwordless sudo ---------------------------------------------------------
# There's no TTY over this SSH session, so a sudo password prompt would hang the
# job until it times out. -n turns that into an immediate, explained failure.
SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  if ! sudo -n true 2>/dev/null; then
    echo "::error::sudo needs a password for $(id -un). Give this user passwordless sudo (e.g. /etc/sudoers.d/) or deploy as root." >&2
    exit 1
  fi
  SUDO="sudo"
fi

# --- Docker --------------------------------------------------------------------
if ! command -v docker >/dev/null 2>&1 || ! $SUDO docker compose version >/dev/null 2>&1; then
  echo "Docker (with the compose plugin) not found; installing…"
  . /etc/os-release
  case "${ID}" in
    ubuntu|debian) DISTRO="${ID}" ;;
    *) echo "::error::Unsupported OS '${ID}'. Install Docker + the compose plugin manually, then re-run." >&2; exit 1 ;;
  esac
  export DEBIAN_FRONTEND=noninteractive
  $SUDO -E apt-get update -y
  $SUDO -E apt-get install -y ca-certificates curl gnupg
  $SUDO install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${DISTRO}/gpg" \
    | $SUDO gpg --batch --yes --dearmor -o /etc/apt/keyrings/docker.gpg
  $SUDO chmod a+r /etc/apt/keyrings/docker.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/${DISTRO} ${VERSION_CODENAME} stable" \
    | $SUDO tee /etc/apt/sources.list.d/docker.list >/dev/null
  $SUDO -E apt-get update -y
  $SUDO -E apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  $SUDO systemctl enable --now docker
fi

compose() { $SUDO docker compose "$@"; }

# --- ports 80/443 must be ours -------------------------------------------------
# Our Caddy publishes through docker-proxy. Anything else on :80/:443 (nginx,
# Apache, another project's host-network Caddy) would make `up` fail with a
# cryptic "address already in use", so name the culprit instead.
for port in 80 443; do
  holder="$($SUDO ss -Htlnp "sport = :${port}" 2>/dev/null | grep -o 'users:(("[^"]*"' | head -1 | cut -d'"' -f2 || true)"
  if [ -n "${holder}" ] && [ "${holder}" != "docker-proxy" ]; then
    echo "::error::Port ${port} is already used by '${holder}' on this VPS. Zinger's Caddy needs 80/443 — stop that service, or put Zinger behind it (see README)." >&2
    exit 1
  fi
done

# --- build & run ---------------------------------------------------------------
compose up -d --build --remove-orphans

echo "Waiting for the app to report healthy…"
for _ in $(seq 1 30); do
  if compose exec -T app wget -qO- http://127.0.0.1:3000/healthz >/dev/null 2>&1; then
    echo "App is healthy."
    $SUDO docker image prune -f >/dev/null || true
    compose ps
    exit 0
  fi
  sleep 2
done

echo "::error::App did not become healthy. Recent logs:" >&2
compose logs --tail 80 app caddy || true
exit 1
