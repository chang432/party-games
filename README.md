# Party Games

Phone-controlled party games for up to 12 players. One screen (TV or laptop) hosts, and everyone else joins on their phone by scanning a QR code or typing a 4-letter room code at `/play`. The site opens on a games menu.

- **Sketchy**: everyone writes 2 things to draw, then players take turns drawing one on their phone, live on the big screen, while everyone else races to guess it.
- **Turn-Based Soccer**: two teams of pucks and a ball. Everyone aims on their phone, then all the moves play out at once.
- **Beer Pong**: Red vs Blue throw ping-pong balls at one waste basket against the clock, with new wind every throw.
- **Flip Cup**: Red vs Blue relay race: flick on your phone (swipe, or jerk the phone up) to flip the cup face down 3 times, then the next teammate goes. Same spot in the order, same wind.
- **Wheel of Truth or Dare**: everyone writes 2 truths and 2 dares, then takes turns spinning one big wheel of them on the TV.
- **First and Last**: everyone fills in a "first person to ___ gets to give out a drink" and a "last person to ___ has to take a drink", then they go round one phone at a time.
- **Capture The Flag**: Red vs Blue, top down. Draw your path on your phone, everyone moves at once, and whoever brings the other team's flag home wins.
- **Ping Pong**: 1 v 1 table tennis, live. Swing your phone like a paddle when the ball reaches you. Alone? Play the CPU.
- **Skee-Ball**: one 3D arcade lane on the TV and everyone rolling at once. Swing your phone underhand like a bowling ball. 9 balls each, most points wins.
- **Fishing**: everyone drops a hook into the same sea at once and steers it down with ◀ ▶. The first fish you touch bites and you reel up, keeping anything else you hit on the way. Sharks snap your line (you lose the lot); jellyfish sting you still for a second; starfish give a shield that takes one hit; a treasure chest on the sea floor is worth +35. Smaller and deeper fish are rarer, from Useless (worth nothing) to Godlike.
- **Bow Fight**: Red vs Blue archers with a mountain in between. Each turn, walk or line up a shot on your phone (your team sees your arc), then every move and arrow happens at once. Last team standing wins.

## Sketchy

1. Open **Sketchy** from the menu (or `/sketchy/host`) and pick **1, 2 or 3 rounds** in the lobby. Each round, everyone draws once. 2–12 players.
2. **Write prompts:** after the VIP starts, everyone types **2 things to draw** on their phone (up to 30 characters each). There's no timer. Drawing starts once everyone has sent theirs, and you can edit yours until then. The host or VIP can start without players who are stuck. If two people write the same thing, it counts once.
3. **Your turn:** pick one of up to 3 of the other players' prompts within 15 seconds (or one is picked for you), then draw it on your phone for 80 seconds. You have 12 colours, 3 brush sizes, an eraser, Undo and Clear. The drawing appears live on the TV and on everyone's phone.
4. **Everyone else** types guesses on their phone. Guesses ignore case, spaces and accents.
   - Wrong guesses appear in the feed on the TV.
   - A guess **one letter off** gets a private "so close!" and is not shown to anyone else, since it would give the word away.
   - A correct guess scores **50–300 points**, more the faster you are. You then see the word, and your phone stops taking guesses.
   - The drawer gets **+50 for every player who guesses it**.
   - **Whoever wrote the prompt can't guess it.** They see it on their phone and watch, and the turn doesn't wait for them. The TV shows who wrote it at the reveal.
5. **Hints:** the blanks show the word's length. One letter is revealed at the halfway point, and another at 75% (for longer words).
6. The turn ends when time runs out or everyone has guessed, and the TV reveals the word and the points. If a drawer disconnects, they get 10 seconds to come back before their turn is skipped. A refresh or screen lock doesn't cost them the turn.

Each player writes 2 prompts but may draw up to 3 times, so once nobody has an unused prompt left for a drawer, choices come from the built-in list in `server/games/sketchy/words.js`.

## Turn-Based Soccer

1. Open **Turn-Based Soccer** from the menu (or `/soccer/host`). Players join **Red** or **Blue** (new players go to the smaller team) and can switch on their phone. The TV can **shuffle teams** and pick **first to 1, 3 or 5** goals (default 3). 2–12 players (up to 24 on the two Mega maps), at least one per team.
   - **Maps:** the TV picks one in the lobby, with a preview. 🏟️ **Classic** (a plain pitch), 🎯 **Pinball** (springy bumpers that fire things away), 🧱 **Fortress** (a wall in front of each goal and walls squeezing the halfway line), 🚗 **Rush Hour** (cars driving across the pitch and a gate sliding in front of each goal) 🌋 **Mega Stadium** (a big pitch for up to 12 v 12, with bumpers and two spinners circling the centre spot) and 🏟️ **Mega Classic** (the same big pitch with nothing in the way). Moving obstacles (yellow and black stripes) only move while a turn plays out, so you can see where they are while you aim. They keep going until every puck and the ball have stopped. Maps too small for everyone in the room are greyed out.
   - **👯 Clones:** in the lobby, any player can add clones to their team with **+** and **−** on their phone: extra pucks they aim themselves each turn (handy for evening out uneven teams). The phone and TV show how many pucks each team has. On the pitch a clone is labelled with its controller's initial and a number (A2, A3, …), and its goals and stats count for them. Aim one puck, lock it in, and the phone moves to the next. You can also tap a puck or **⇄** to switch. Players plus clones can't go over the map's limit (12, or 24 on the Mega maps), and if someone new joins when it's full, clones are removed to make room. If a player drops out, a teammate controls their clones until they're back.
2. **Each turn (30 s):** your phone shows the pitch turned so your team always attacks **up the screen**. Drag anywhere to aim: the arrow is your direction, its length is your power, and the dashed circle is where you'll stop if nothing's in the way. You can also set the power from 0 to 100 with the **power bar** beside the pitch. It keeps your direction, or aims straight at the other team's goal if you haven't picked one. Tap **Lock in move**, or **⚓ Anchor in** to stay where you are and be 5× heavier that turn, which makes you hard to shove off the ball (good for defending). Tap **✏️** to draw on the pitch for your teammates, in your own colour (the other team and the TV never see it). While drawing, the pencil becomes **✕** to go back to aiming, and **🧽 Clear** wipes your team's drawings. Tap **⏪ Last turn** to watch the previous turn again on your phone: everyone's arrows first, then the whole turn. You see your teammates' arrows live while they aim: dashed means still aiming, solid means locked in. The other team never sees them, and neither does the TV.
3. When everyone connected has locked in (or time runs out, in which case you're anchored in), the TV flashes everyone's arrows and then plays all the moves at once. Pucks bounce off each other, the walls and the posts. The ball is lighter and rolls further.
   **⚡ Boost:** every 5 turns your boost charges. Tap **⚡ Boost** before locking in, and that move goes 2.2× as far (and hits that much harder). The TV shows a ⚡ on every puck with a charged boost, and boosted arrows glow gold.
4. **Goal:** when the ball crosses the goal line. The last player to touch it gets the credit, and own goals count for the other team. After the celebration, a 3‑2‑1 countdown plays over everyone's arrows from the start of that turn. Then the TV shows a **slow-motion replay** of the whole turn, with a ball trail. A very long turn is sped up just enough to fit in about 16 seconds. Then everyone resets to kickoff positions. First team to the target wins.
5. **Full time:** the TV shows awards (Golden Boot, Marathon Runner, Bulldozer, Ball Magnet, Punching Bag, Wrong Way) and a stats table for each player: goals, ball touches, hits dealt, hits taken, distance run and boosts used. Each phone shows that player's own stats and awards.

The physics is in `server/games/soccer/physics.js`. It runs on the server and is deterministic, and the TV and phones replay the recorded frames.

## Wheel of Truth or Dare

1. Open **Wheel of Truth or Dare** from the menu (or `/wheel/host`). 2–12 players.
2. **Writing:** each player writes **2 truths and 2 dares** on their phone. There's no time limit, and you can tap **Edit mine** until everyone is done. Nobody sees who wrote what. If someone is stuck or has left, the TV (or the ★ VIP) can **start the wheel without them** once at least 2 players are done.
3. **Spinning:** players take turns in a random order. On your turn, tap **SPIN** on your phone, or tap the wheel or the Spin button on the TV. The wheel spins and slows to a stop on one entry. Every slice is the same size, and the server picks the entry uniformly at random (`crypto.randomInt`), so every entry on the wheel has an equal chance.
4. The entry shows on the TV and on every phone. When you're done, tap **Done** on your phone (or **Next player** on the TV). The entry comes off the wheel and it's the next player's turn.
5. The game ends when the wheel is empty. **Play again** goes back to the lobby.

## First and Last

1. Open **First and Last** from the menu (or `/firstlast/host`). 2–12 players.
2. **Writing:** each player fills in two blanks on their phone: **"First person to ___ gets to give out a drink"** and **"Last person to ___ has to take a drink"**. There's no time limit, and you can tap **Edit mine** until everyone is done. Nobody sees who wrote what. If someone is stuck or has left, the TV (or the ★ VIP) can **start without them** once at least 2 players are done.
3. **Reading:** all the prompts are shuffled together. One at a time, a prompt appears on one player's phone only, with no timer. That player reads it out, everyone races, and once it's settled they tap **Next**. The next prompt goes to the next player (a fixed random order, skipping anyone who has disconnected). You're only handed your own prompt if nothing else is left.
4. The TV shows who has the prompt, whether it's a First or a Last, and how many are left, but not the prompt itself. The TV (or the VIP) can skip to the next prompt. If the reader's phone drops, they get 10 seconds to come back before their prompt goes back in the pile and the next player is up.
5. The game ends when every prompt has been read. **Play again** goes back to the lobby.

## Capture The Flag

1. Open **Capture The Flag** from the menu (or `/ctf/host`). Players pick **Red** or **Blue** on their phone; the TV can shuffle teams. 2–12 players, at least one per team.
2. **The field** is top down and split down the middle. Red owns one half and Blue the other. Each team's **flag** sits at the back of its half, centred: on your phone, yours is at the bottom middle and theirs is at the top middle. Each team has **one jail**, against a side line of its half. A dashed **SAFE** rectangle surrounds each flag. Everyone starts in a line across the middle of their half. A flag is more than one turn's move from the middle, so a capture takes at least two turns.
3. **Each turn (45 s):** draw a path for your circle on your phone, starting on your circle (the one with the white ring). Paths can bend and curve however you like, and everyone gets the same length; the bar fills as you draw. Tap **Lock in**, or **Stay put** to not move. You see your teammates' paths and arms live while they draw them (dashed and faint), and solid once they lock in, so you can plan together. The other team and the TV never see them. Tap **✏️** (top right of the field) to sketch on the field for your teammates, in your own colour, even after you've locked in. While drawing, the pencil becomes **✕** to go back, and **🧽 Clear** wipes your team's sketches. Each turn starts with a clean board. When everyone who can move has locked in (or time runs out), the TV shows all the paths, then **everyone moves at the same time, at the same speed**.
4. **Tags:** once you cross the middle line, any opponent standing in their own half who touches you sends you to **their jail**. On your own half you're safe.
   - **Safe zones:** nobody inside the rectangle around either flag can be tagged, even if they touch an opponent there. You can be tagged again once you step out, including on the way home with their flag.
   - **Only the other team can go into a team's safe zone.** Defenders can't stand guard over their own flag: a path drawn into your own zone stops at its edge (your phone tells you why), and the turn stops you there too.
   - **🙌 Arms out:** you can stick your arms out, whether you move or stay put. Switch to **🙌 Arms out**, drag in any direction to aim, then lock in (switch back to **🏃 Move** to draw a path as well). The arm is a line 70 units long (just over two body-widths) from your centre. It keeps pointing the same way and travels with you along your path. For the whole turn, any opponent on your half who touches it is tagged, just like touching you. Arms only work on your own half. **Arms in** takes them back.
5. **Jailbreak:** a tagged player goes to the other team's jail. If a teammate touches the jail, everyone from your team in it respawns on your side. Jailed players can't draw a path.
6. **Winning:** touch the other team's flag to pick it up, then carry it back across the middle into your half. If you're tagged while carrying it, the flag goes back home.
7. The end screen shows each player's tags, rescues, flag grabs and times jailed.

**On phones** the field is turned so **your team is at the bottom** and the other team is at the top. It fills the screen's height and is wider than the phone, so drag the **bar under the field** to scroll across the map. It scrolls to your circle at the start of each turn. **While a turn plays, every phone zooms out to show the whole map**, then zooms back in for the next turn. The TV shows the whole map turned the same way, long side across the screen, with Red's half at the bottom and Blue's at the top.

**Solo practice** (`/ctf/solo`, or the button on the Capture The Flag page) is 2 vs 2 on one phone with no room or TV: you plan Red 1, Red 2, Blue 1 and Blue 2 in turn (skipping anyone in jail), then everyone moves. It runs the same rules in the browser.

The field and the rules live in `public/ctf/field.js`, which both the server (it runs the turn) and the screens (they draw the field and play back the turn's frames) load.

## Beer Pong

1. Open **Beer Pong** from the menu (or `/pong/host`). Players join **Red** or **Blue** and can switch on their phone. The TV can shuffle teams and set the round length: **60, 90 or 120 seconds** (default 90). 2–12 players, at least one per team.
2. After a 3-second countdown, **everyone on both teams throws at the same time**, as often as they like. Each player has one ball in the air at a time. Red throws from the left of the TV and Blue from the right, at a single waste basket in the middle.
3. **Throwing:** on your phone, pull back anywhere and let go, like a slingshot. The direction sets the angle, and the pull length sets the power. A coloured arrow shows the throw before you release. Once your ball lands, its path stays on screen as a reference for the next throw.
4. **Wind:** every player gets their own random wind, from a calm to a 10 tailwind or headwind, and it **changes after every throw**. Your phone shows it as text and as streaks drifting across the screen. A strong wind moves the ball by about a basket's width.
5. **Scoring:** a ball can clip the rim and bounce out. Each ball in is 1 point for your team. When time runs out, balls already in the air still count. The team with the most points wins, and a tie is a tie.

The throw physics is in `server/games/pong/physics.js`: gravity, wind strength, and the basket's size and position.


## Flip Cup

1. Open **Flip Cup** from the menu (or `/flipcup/host`). Players join **Red** or **Blue** and can switch on their phone; the TV can shuffle teams. 2–12 players, at least one per team.
2. **Order:** when the game starts, each team gets a random order, shown on the TV and on each phone during a 6-second countdown.
   **Uneven teams:** the smaller team's captain 👑 (its first player still connected, marked on the TV) picks on their phone who goes twice. If it's short by more than one, they pick that many extra turns, at most 2 per teammate more than everyone else. The extra turns go at the end of the order. A team of one just goes every time, and if the captain doesn't pick within 45 seconds it's picked at random.
3. **Flipping:** both teams race at the same time. The player up on each team gets the cup on their phone and flicks up to flip it from face up to face down. The flick's speed sets the spin: too soft and it lands face up again, too hard and it over-rotates. A miss just resets the cup.

   **📱 Motion flips:** instead of swiping, hold your phone like the cup and jerk it straight up, fast. The phone measures how fast it moved up, and that sets the flick's power. About 1.8 m/s is a perfect flip with no wind. Each result shows the power you used (100% is perfect), so you can learn the speed. It works whichever way you hold the phone. Stopping a downward move or wobbling the phone doesn't count. On iPhone, tap **📱 Turn on motion flips** once (on your turn or while waiting) to allow motion access. Android needs no tap. Motion needs the site on **HTTPS**. Over plain `http://` (like the local LAN link) only swiping works. Hold on tight! The detector is in `public/flipcup/motion.js`, and `IDEAL_SPEED` there changes how hard you need to flick.
4. **3 flips each:** after 3 successful flips, the next player in the order is up (their phone buzzes). If the player up has disconnected, any teammate can flip for them.
5. **Wind:** each spot in the order has its own wind (up to 18 mph), and **the same spot on both teams gets the same wind**. Wind blowing right adds spin, so flick softer; wind blowing left takes spin away, so flick harder.
6. **Winning:** the first team through its whole order wins.

The flick physics is in `public/flipcup/physics.js`, used by the server (it decides every flip) and by the screens (they animate it). `/flipcup/mockup` is a standalone sandbox with sliders for tuning the flick.

## All games

Phones that drop connection (screen lock, wifi) rejoin automatically: each device keeps a token in `localStorage`. The host screen can also be refreshed safely.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # plays full simulated games against a real server
```

To test with phones on your wifi, open the host page using your computer's LAN IP (e.g. `http://192.168.1.20:3000`), so the QR code points somewhere the phones can reach.

`TIME_SCALE=0.2 npm run dev` speeds up every timer, which is handy for trying things out.

Sketchy's fallback words (used once the players' prompts run out) are in `server/games/sketchy/words.js`. Add as many as you like.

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
server/index.js              Express + Socket.IO server, game registry, /play routing, QR codes, housekeeping
server/room.js               BaseRoom shared by every game: codes, joining/reconnecting, VIP, timers
server/games/sketchy/        Sketchy rules (lobby → writing → choosing → drawing → turnEnd → … → end), stroke relay + words
server/games/soccer/         Turn-Based Soccer rules (lobby → kickoff → planning ⇄ playing → goal → … → end) + puck physics
server/games/pong/           Beer Pong rules (lobby → countdown → playing → buzzer → end) + throw physics
server/games/wheel/          Wheel of Truth or Dare rules (lobby → writing → turn → spinning → result → … → end)
server/games/firstlast/      First and Last rules (lobby → writing → reading → … → end)
server/games/ctf/            Capture The Flag rules (lobby → planning ⇄ playing → … → end); the simulation is in public/ctf/field.js
server/games/flipcup/        Flip Cup rules (lobby → [picking] → countdown → playing → end); the physics is in public/flipcup/physics.js
server/games/pingpong/       Ping Pong rules (lobby → playing (serve → flight → … → point) → end), hit timing and the CPU
server/games/skeeball/       Skee-Ball rules (lobby → countdown → playing → end); the physics is in public/skeeball/physics.js
server/games/fishing/        Fishing rules (lobby → cast → fishing → results → … → end) and the live 20 Hz loop; the sea is in public/fishing/sea.js
public/index.html            Games menu (games are listed in public/js/menu.js)
public/sketchy/, soccer/, pong/, wheel/, firstlast/, ctf/, flipcup/, pingpong/, skeeball/, fishing/
                             Each game's landing page, host screen and phone controller (plain JS, no build step);
                             sketchy/canvas.js renders strokes and captures touch drawing;
                             soccer/pitch.js draws the pitch (landscape on TV, rotated on phones) and plays replays;
                             pong/scene.js draws the side-view room, flying balls, wind streaks and aim arrow;
                             wheel/wheel.js draws the wheel and animates each spin onto the slice the server picked;
                             ctf/field.js (field + rules, also used by the server), ctf/draw.js (canvas + turn playback),
                             ctf/planner.js (phone scroller, path/arm drawing) and ctf/solo.js (one-phone practice);
                             flipcup/physics.js (flick simulation, also used by the server), flipcup/scene.js (table + cup) and flipcup/motion.js (motion flips);
                             pingpong/table.js (table, ball flight + sounds, TV and phone views) and pingpong/swing.js (motion swings);
                             skeeball/physics.js (lane, board and throw paths, also used by the server), skeeball/scene.js (the TV's 3D view)
                             and skeeball/throw.js (motion throws);
                             fishing/sea.js (fish, rarities and hook rules, also used by the server) and fishing/draw.js (the sea, TV and phone)
public/css, js/              Styles and DOM helpers shared by every game
test/                        Unit + end-to-end tests that play full games with simulated players

Adding a game:
1. Write server/games/<slug>/game.js (a Room extending BaseRoom).
2. Register it in GAMES in server/index.js.
3. Add public/<slug>/ pages and an entry in public/js/menu.js.
```

Game state lives in memory, so restarting the container (including during a deploy) ends any games in progress.

## Bow Fight

1. Open **Bow Fight** from the menu (or `/bowfight/host`). Players pick **Red** or **Blue** on their phone; the TV can shuffle teams. 2–12 players, at least one per team.
2. **The map** is a 2D side view, about twice as wide as it is tall, with Red starting at the left end and Blue at the right. Every map is randomly made, but there's always a mountain around the middle, taller than anything else, so you have to arc your shots over it. There's no wind.
3. **The TV** shows the whole map. **Your phone** shows a closer view, centred on you at the start of each turn. Scroll it with the slider at the bottom: it's a minimap of the whole map, with every archer on it.
4. **Each turn (45 s)**, choose one of two things on your phone, then tap **Lock in**:
   - **🚶 Move:** drag the slider left or right to plan up to 5 steps that way (the middle is "stay put"). An arrow on the map shows the walk, a step at a time, with a faint ghost of you where you'll end up. You can't walk off the edge, or up a slope that's too steep (more than 40 up in one 40-wide step): those steps are shaded on the slider, and it stops before them. Archers walk through each other.
   - **🏹 Shoot:** drag anywhere on the map to pull back the bow. The shot goes the opposite way to your drag, and the drag's length sets the power. Fine-tune with the **−/+** buttons for angle and power. Only the **start of the arc** is shown (its first third of a second, fading out). Where it comes down is yours to judge.
5. **Teammates see each other's plans live** while they set them: your teammates' arcs and move arrows show in their colour, dashed while they're still aiming and solid once locked in. The other team and the TV never see them. **✏️ Change my plan** unlocks yours.
6. When everyone still standing has locked in (or time runs out, and then anyone not locked in stays put), the TV shows everyone's moves and drawn bows for a moment. Then **all the walking and all the arrows happen at once**: an arrow lands wherever its target is by then, so a well-timed step can dodge one.
7. **Damage:** a body hit does 25, a headshot 50. Everyone has 100 HP, and at 0 you're out (a gravestone marks the spot), but you can still watch your team's plans. Arrows only hit the other team. They stay where they land, in the ground or in the archer they hit.
8. **Winning:** the last team with anyone standing wins. If the last archers on both teams go down in the same turn, it's a draw. The end screen shows each player's hits, headshots, knockouts, damage and steps walked.

The terrain, the rules and the turn simulation live in `public/bowfight/world.js`, which both the server (it runs the turn) and the screens (they draw the map and play the turn back) load. Maps come from a seed, so only the seed is sent to the screens. `public/bowfight/mockup.html` is the original single-player mockup, kept for tuning.

## Ping Pong

1. Open **Ping Pong** from the menu (or `/pingpong/host`). 1 v 1: the first two players to join play each other. If only one person joins, they play the **CPU**.
2. **Swing your phone like a paddle.** Your phone shows the table with your end at the bottom. When the ball comes at you, a **hit zone** lights up green near your end: swing while it's green. Your phone buzzes when the ball bounces on your side (on phones that can vibrate), so you can keep your eyes on the TV.
   - **Timing aims the shot:** swing early and it goes one way, late and it goes the other. Right in the middle is "Perfect!" and goes back down the middle.
   - **Swing speed is power:** a harder swing sends a faster ball, which is harder for the other player to time. Rallies also speed up the longer they go.
   - **Too early** (before the zone): your paddle locks for a moment, so flailing doesn't work. Don't swing at all and the ball goes past you: their point.
   - After each swing your phone shows how it went, e.g. "Perfect! · power 104%".
3. **Serving:** the server swings to serve (or it goes by itself after 10 s). Serve changes every 2 points, and every point at 6–6. First to **7**, win by 2.
4. **Motion needs HTTPS.** On iPhone, tap **📱 Turn on motion swings** once. Android needs no tap. Without motion (plain `http://`, or a computer), tap the big **🏓 SWING** button or press the space bar.

The server decides every hit: a swing counts when it reaches the server inside the window around the ball's arrival (380 ms early to 260 ms late). The swing detector is in `public/pingpong/swing.js`: `IDEAL_PEAK` sets what counts as a 100% swing, and `START` how hard a movement has to be to count as a swing at all.

## Skee-Ball

1. Open **Skee-Ball** from the menu (or `/skeeball/host`). 1–12 players. Everyone plays at once, on one lane.
2. **The TV** shows a skee-ball machine in 3D, as if you're standing at the foul line: the wooden lane, the ramp, and the target board with rings for **10** (the gutter along the bottom), **20, 30, 40, 50** (the centre), plus two **100** pockets in the top corners. Every ball rolls in its player's colour, and a "+40 NAME" pops up beside the board when it drops. The scoreboard beside it shows totals and balls left.
3. **On your phone**, set your **aim** with the slider (a little lane: drag the ball left or right; it remembers your aim). Then **throw**: hold the phone flat in your palm, screen up, and swing your arm back and then forward, underhand, like bowling (keep hold of the phone!). The faster the swing, the harder the roll. Without motion (plain `http://` or a computer), **swipe up** on the pad instead.
   - **Power** decides how far up the board it lands. 100% is a 50; a bit soft or hard is a 40 or 30. Much too soft drops into the 10s. Too hard hits the net and drops into the 10s too.
   - **The 100s** need a hard throw (about 156–160%) aimed far to one side.
   - Your phone shows the power of each throw, and its score once the ball drops on the TV.
4. **9 balls each**, one at a time (about a second between throws), within a **2-minute** shot clock. When everyone's out of balls (or time's up and the last balls have dropped), the highest total wins.
5. **Motion needs HTTPS.** On iPhone, tap **📱 Turn on motion throws** once. Android needs no tap.

The lane, the board and every throw's path are in `public/skeeball/physics.js`. The server scores each throw with it, and the TV animates the same path, so they always agree. The throw detector is `public/skeeball/throw.js`: `IDEAL_PEAK` sets what counts as a 100% throw, and `START` how hard a swing has to be to count.

## Fishing

1. Open **Fishing** from the menu (or `/fishing/host`). 1–12 players, everyone at once. Pick **1, 3 or 5 rounds** in the lobby (default 3).
2. **Each round** starts with a 4-second countdown. Every hook sits at the surface and you can slide yours left or right to choose where to drop. Then all hooks drop together and sink on their own.
3. **On your phone**, hold **◀** or **▶** to steer your hook (arrow keys work on a computer). Your view follows your own hook. The TV shows the whole sea, following the hooks still in the water, with live scores and a rarity key.
4. **The first fish your hook touches bites**, and your line reels straight up, fast. You can still steer on the way up, and every fish the hook touches comes too. A hook that reaches the sea floor comes back up empty (but it can still catch things on the way up). A fish someone catches is gone for everyone.
5. **Rarity**: Useless 0 points (the biggest, slowest fish, mostly in the shallows: it still bites, so it just wastes your dive), Basic 2 points, Common 5, Uncommon 10, Rare 20, Super Rare 35, Epic 50, Legendary 100, Godlike 150. Rarer fish are smaller and faster (from about 5.5 m/s for a Useless or 7 m/s for a Basic up to 32 m/s for a Godlike), and they only live deeper down (Godlike only in the bottom fifth of the sea). The shallows are full of Basic and Common fish, so the skill is steering around them on the way down. The sea is 360 m deep. Each sea has two or three Godlike fish on average. Some of the top kinds don't swim straight: about half of Epic, 70% of Legendary and 90% of Godlike fish swim erratically, surging, stalling, doubling back and weaving up and down out of their lane.
6. **Watch out**: about 6 **sharks** patrol each sea from 79 m down. If one touches your hook, on the way down or up, your line snaps: the hook is gone, and so is everything on it (those points come back off your score). About 17 small **jellyfish** drift and bob from 40 m down. A sting freezes your hook for 1 second (no sinking, reeling or steering), and a passing shark can still get you while you're frozen. Each jellyfish only stings your hook once.
7. **Starfish** are rare (2 or 3 per sea, from 54 m down) and glow gold. The first hook to touch one gets a **shield** (a bubble round the hook) and the starfish is gone. The shield takes one hit: the next fish that bites on the way down is caught but your hook keeps sinking, or a shark touches you at any time and your line holds (and that shark can't get you again for 1.5 s, so you can get clear). A hook holds one shield at most, and passes over other starfish while it has one.
8. **Treasure**: one small chest sits somewhere on the sea floor each round. The first hook to touch it grabs it (+35 points) and reels up. It rides your line like a fish, so if a shark snaps the line you lose the treasure too.
9. After every round the TV shows everyone's catch. After the last round, most points wins, with each player's best catch and their collection by rarity.

Every round's fish come from one seed, and where each fish is depends only on the seed and the time. The server runs the hooks 20 times a second and sends just their positions; the TV and phones draw the fish themselves, a tenth of a second behind, so what you see bite is what really bit. To tune the game, edit `public/fishing/sea.js`: sea size, `SINK_V`, `REEL_V` and `STEER_V` speeds, `TIERS` (points, size, speed, how deep each rarity starts, `odds`, and `erratic`, the chance a fish of that kind swims erratically; the moves themselves are in `wiggle`), `CRITTERS` (shark, jellyfish and starfish size, speed, first depth and spacing), `STING_S`, `SPARED_S` and `CHEST_POINTS`. Sharks and jellyfish come from the same seed too.
