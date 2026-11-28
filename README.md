# Zinger!

A party game of quick comebacks for 3–12 players. One screen (TV or laptop) hosts. Everyone else joins on their phone by scanning a QR code or typing a 4-letter room code.

## How a game works

1. Open `/host` on the big screen. It creates a room and shows the code and a QR code.
2. Players scan the code, or go to `/play` and enter the code and a name. The first player is the ★ VIP and can start the game from their phone (the host screen can too).
3. **Rounds 1 & 2:** each player gets two prompts, and each prompt goes to two players. The answers then go head-to-head on the big screen, and everyone else votes on their phone. Each vote is worth 100 points in round 1 and 200 in round 2. Taking every vote (with at least 2 voters) earns a **ZINGER!** sweep bonus. If you don't answer, your opponent wins by default.
   **Before the final round:** the player in last place (ties broken at random) gets 60 seconds to write the final prompt on their phone. If they tap "Just use a regular prompt", or time runs out, a stock prompt is used instead. Everyone answers it, the writer included, and it's credited on screen ("✍️ by NAME").
4. **Final round:** everyone answers the same prompt and votes for their favorite (you can't vote for your own). Each vote is worth 300 points.
5. The scoreboard is shown and the winner is crowned. **Play again** keeps everyone in the room.

Phones that drop connection (screen lock, wifi) rejoin automatically: each device keeps a token in `localStorage`. The host screen can also be refreshed safely.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # plays full simulated games against a real server
```

To test with phones on your wifi, open the host page using your computer's LAN IP (e.g. `http://192.168.1.20:3000/host`), so the QR code points somewhere the phones can reach.

`TIME_SCALE=0.2 npm run dev` speeds up every timer, which is handy for trying things out.

Prompts are in `server/prompts.js`. Add as many as you like.

## Deploy to an OVH VPS (GitHub Actions)

The workflow in `.github/workflows/deploy.yml` runs the tests on every push and PR. On pushes to `main`, it then copies the repo to the VPS with rsync and runs `docker compose up -d --build`. Caddy serves the app over HTTPS with automatic Let's Encrypt certificates, and proxies WebSockets.

### 1. One-time VPS setup

You don't need to install Docker yourself: on the first deploy, `deploy/remote.sh` installs Docker and the compose plugin on Ubuntu or Debian. The SSH user needs **passwordless sudo**, or you can deploy as root. OVH's default `ubuntu`/`debian` users already have it.

```bash
# on the VPS
sudo apt-get install -y rsync          # the workflow uploads files with rsync
# if ufw is enabled:
sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp
```

Create a deploy key and authorize it on the VPS:

```bash
# on your machine
ssh-keygen -t ed25519 -f zinger_deploy -N ""
ssh-copy-id -i zinger_deploy.pub <user>@<vps-ip>
```

**Domain (optional).** For HTTPS, Caddy needs a hostname that resolves to the VPS. You can use any of these:
- your own domain, with an **A record** pointing at the VPS IP
- the hostname OVH gives every VPS, e.g. `vps-1a2b3c4d.vps.ovh.net` (shown in the OVH control panel)
- a free wildcard DNS name, e.g. `51-75-10-20.sslip.io`, which resolves to `51.75.10.20`

**No domain at all?** Leave `DOMAIN` empty. The game is then served over plain HTTP at `http://<vps-ip>/`, and the QR code automatically points at the IP.

> Ports 80/443 must be free. If the VPS already runs nginx/Apache, either stop it or remove the `caddy` service from `docker-compose.yml`, publish the app's port 3000 (e.g. `ports: ["127.0.0.1:3000:3000"]`), and proxy to it with WebSocket upgrade headers enabled.

### 2. GitHub settings → Secrets and variables → Actions

| Kind | Name | Value |
|---|---|---|
| Secret | `VPS_HOST` | VPS IP or hostname |
| Secret | `VPS_USER` | SSH user (in the `docker` group) |
| Secret | `VPS_SSH_KEY` | contents of the private key `zinger_deploy` |
| Secret | `VPS_PORT` | *(optional)* SSH port, default 22 |
| Secret | `VPS_KNOWN_HOSTS` | *(optional, recommended)* output of `ssh-keyscan <vps-ip>`. Without it, the workflow trusts the host key on first contact. |
| Variable | `DOMAIN` | e.g. `games.example.com`. If left empty, the app is served as plain HTTP on port 80. |
| Variable | `PUBLIC_URL` | *(optional)* forces the URL in the QR code, e.g. `https://games.example.com` |
| Variable | `APP_DIR` | *(optional)* directory on the VPS, relative to the user's home. Default `zinger`. |

The deploy job uses a GitHub **environment** named `production`. Under Settings → Environments, you can add required reviewers to it if you want a manual approval before each deploy.

### 3. Ship it

Push to `main` (or run the workflow manually from the Actions tab). Then open `https://<DOMAIN>/host` on the TV.

## Layout

```
server/index.js    Express + Socket.IO server, QR endpoint, room housekeeping
server/game.js     Room state machine: lobby → intro → answering → voting → reveal → scores → end
server/prompts.js  Prompt list
public/            Landing page, host screen, phone controller (plain JS, no build step)
test/              End-to-end tests that play full games with simulated players
```

Game state lives in memory, so restarting the container (including during a deploy) ends any games in progress.
