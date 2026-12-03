# Party Games

Phone-controlled party games for up to 12 players (14 in Turkey Hunt). One screen (TV or laptop) hosts, and everyone else joins on their phone by scanning a QR code or typing a 4-letter room code at `/play`. The site opens on a games menu.

- **Zinger!**: answer silly prompts and vote for the funniest comeback.
- **Undercover**: everyone shares a secret word except one player. Give clues, then find the odd one out.
- **Sketchy**: one player draws a secret word on their phone, live on the big screen, while everyone else races to guess it.
- **Turn-Based Soccer**: two teams of pucks and a ball. Everyone aims on their phone, then all the moves play out at once.
- **Mini Golf**: five holes with walls, bumpers and sand. Take turns putting from your phone, and knock other balls around.
- **Beer Pong**: Red vs Blue throw ping-pong balls at one waste basket against the clock, with new wind every throw.
- **Turkey Hunt**: a pixelated first-person chase. Pilgrims hunt one very fast turkey around a farm maze.

## Zinger!

1. Open the site on the big screen and pick **Zinger!** from the games menu, or go straight to `/zinger/host`. It creates a room and shows the code and a QR code.
2. Players scan the code, or go to `/play` and enter the code and a name. The first player is the ★ VIP and can start the game from their phone (the host screen can too).
3. **Rounds 1 & 2:** each player gets two prompts, and each prompt goes to two players. The answers then go head-to-head on the big screen, and everyone else votes on their phone. Each vote is worth 100 points in round 1 and 200 in round 2. Taking every vote (with at least 2 voters) earns a **ZINGER!** sweep bonus. If you don't answer, your opponent wins by default.
   **Before the final round:** the player in last place (ties broken at random) gets 60 seconds to write the final prompt on their phone. If they tap "Just use a regular prompt", or time runs out, a stock prompt is used instead. Everyone answers it, the writer included, and it's credited on screen ("✍️ by NAME").
4. **Final round:** everyone answers the same prompt and votes for their favorite (you can't vote for your own). Each vote is worth 300 points.
5. The scoreboard is shown and the winner is crowned. **Play again** keeps everyone in the room.

## Undercover

1. Open **Undercover** from the menu (or `/undercover/host`). Players join the same way as Zinger.
2. Each phone shows a secret word. Everyone has the same word except one random player, who gets a similar word (e.g. *Coffee* vs *Tea*). **Nobody is told their role**, so the undercover has to work it out from the clues.
3. **Clues:** players take turns, in a fixed seating order, typing a **one-word** clue (45 seconds each). The clue can't be your secret word or contain it. The TV shows every clue so far in a table, one row per player and one column per round. The first speaker moves one seat each round.
4. **Vote:** everyone still in votes for who they think is undercover, or **skips**.
   - A **strict majority** of the players still in is needed to vote someone out. Otherwise there's another round of clues.
   - If the undercover is voted out, the **civilians win** (+1 point each).
   - If a civilian is voted out, they're out and play continues. If only 2 players remain, or the undercover survives 6 rounds, the **undercover wins** (+3 points).
5. Both words are revealed at the end. **Play again** deals a new word pair, and points carry over between games.

Word pairs are in `server/games/undercover/words.js`.

## Sketchy

1. Open **Sketchy** from the menu (or `/sketchy/host`) and pick **1, 2 or 3 rounds** in the lobby. Each round, everyone draws once. 2–12 players.
2. **Your turn:** pick one of 3 words within 15 seconds (or one is picked for you), then draw it on your phone for 80 seconds. You have 12 colours, 3 brush sizes, an eraser, Undo and Clear. The drawing appears live on the TV and on everyone's phone.
3. **Everyone else** types guesses on their phone. Guesses ignore case, spaces and accents.
   - Wrong guesses appear in the feed on the TV.
   - A guess **one letter off** gets a private "so close!" and is not shown to anyone else, since it would give the word away.
   - A correct guess scores **50–300 points**, more the faster you are. You then see the word, and your phone stops taking guesses.
   - The drawer gets **+50 for every player who guesses it**.
4. **Hints:** the blanks show the word's length. One letter is revealed at the halfway point, and another at 75% (for longer words).
5. The turn ends when time runs out or everyone has guessed, and the TV reveals the word and the points. If a drawer disconnects, they get 10 seconds to come back before their turn is skipped. A refresh or screen lock doesn't cost them the turn.

Words are in `server/games/sketchy/words.js`.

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

## Mini Golf

1. Open **Mini Golf** from the menu (or `/golf/host`). 1–12 players. Five holes, par 15: Easy Street, Dogleg, Pinball, Sand Trap and Zig-Zag.
2. **Turn order:** on each hole everyone tees off first. Hole 1 is in random order; after that, the best score on the last hole goes first. Then **whoever is furthest from the cup** plays next.
3. **Your shot:** drag on your phone towards where you want to hit. The arrow shows direction and power, and a dotted guide line shows the path up to the first bounce and a little beyond. Tap **Putt!**. Everyone watches you line up live on the TV.
4. Balls bounce off walls, blocks, bumpers and **each other**. Knocking someone's ball into the cup counts as holed for them. Sand slows the ball a lot. A putt that's too fast skips over the cup.
5. **Limits:** after 6 strokes you pick up and score 7. Taking longer than 30 seconds costs a penalty stroke. If the player whose turn it is has disconnected, they get 10 seconds to come back before their ball is picked up for that hole.
6. A scorecard appears after every hole, and the lowest total after hole 5 wins.

Courses are in `server/games/golf/courses.js` (polygons on a 1000 × 600 grid) and the physics is in `server/games/golf/physics.js`.

## Beer Pong

1. Open **Beer Pong** from the menu (or `/pong/host`). Players join **Red** or **Blue** and can switch on their phone. The TV can shuffle teams and set the round length: **60, 90 or 120 seconds** (default 90). 2–12 players, at least one per team.
2. After a 3-second countdown, **everyone on both teams throws at the same time**, as often as they like. Each player has one ball in the air at a time. Red throws from the left of the TV and Blue from the right, at a single waste basket in the middle.
3. **Throwing:** on your phone, pull back anywhere and let go, like a slingshot. The direction sets the angle, and the pull length sets the power. A coloured arrow shows the throw before you release. Once your ball lands, its path stays on screen as a reference for the next throw.
4. **Wind:** every player gets their own random wind, from a calm to a 10 tailwind or headwind, and it **changes after every throw**. Your phone shows it as text and as streaks drifting across the screen. A strong wind moves the ball by about a basket's width.
5. **Scoring:** a ball can clip the rim and bounce out. Each ball in is 1 point for your team. When time runs out, balls already in the air still count. The team with the most points wins, and a tie is a tie.

The throw physics is in `server/games/pong/physics.js`: gravity, wind strength, and the basket's size and position.

## Turkey Hunt

1. Open **Turkey Hunt** from the menu (or `/turkey/host`). 2–14 players. Set how long the turkeys must survive: **60, 90 or 120 seconds** (default 90).
2. With 4 or more players, **two players are turkeys**; with 2–3 players there's one. Turkeys are picked from whoever has been a turkey the fewest times, so it rotates over repeat games. Everyone else is a **pilgrim** with a blunderbuss. Each phone reveals your role during a 5-second countdown, and turkeys are told who their flockmate is.
3. **Phones:** each phone shows a pixelated first-person view of a farm maze full of stone walls, barns, hay bales, field stones and trees.
   - Hold anywhere on the **left half** of the screen for a movement stick, and drag on the **right half** to look around.
   - Pilgrims get a 🔥 **fire** button. Turkeys get 🦘 **jump** and 💨 **boost** buttons.
   - Keyboard: WASD or the arrow keys to move, Q/E or ←/→ to turn. Space fires (pilgrims) or jumps (turkeys), and Shift boosts.
   - It's played in **portrait**: the view sits on top and the controls go underneath. A phone held sideways shows a "turn your phone upright" screen. If the screen gets zoomed in by accident, the **⟲ Reset view** button at the bottom snaps it back.
4. **Turkeys** move almost **twice as fast** as pilgrims and get a **3-second head start** while the pilgrims are held in place. Each turkey has 3 hearts, and after each hit it's briefly untouchable.
   - **Jump** (0.7 s in the air, 1.4 s cooldown): blunderbuss shots pass underneath a turkey in the air. Other players see it hop.
   - **Boost** (3 per turkey per round): 1.8× faster for 2 seconds.
5. **Pilgrims** must bag **every** turkey with 3 hits each. The blunderbuss takes **3 seconds to reload**, and the fire button fills up as it reloads. Shots are instant, stop at walls, and allow a little for lag. Turkeys win if **any** of them survives the clock.
   - Points: the shooter who bags a turkey gets 2, and every pilgrim gets 1 if the pilgrims win. If the turkeys win, a surviving turkey gets 3 and a bagged one gets 1.
6. **Turkeys stay hidden, with one exception.** A third of the way through the round, every turkey still alive **gobbles once**. Turkeys get a 3-second warning first. For a few seconds the TV shows rings where they were, and the pilgrims' minimaps flash those spots. Otherwise the TV shows a top-down map of the **pilgrims only**. Shots show only as a flash at the shooter, never a line towards a target. The sidebar shows each turkey's hearts and boosts, plus a feed ("ROBO hit a turkey!", "A turkey is boosting!"). Pilgrims' minimaps show the other pilgrims, and turkeys' minimaps show their flockmate, but nobody's map shows the other side.

The map and movement rules live in `public/turkey/world.js`, which both the phones and the server load. Phones move themselves smoothly, and the server checks every move against speed limits and walls and decides every shot, including whether a turkey was in the air. Speeds, reload time, jump timing, boosts and the turkeys' health are set in `RULES`. The map is the `MAP` grid, where `#` is a stone wall, `W` a barn, `S` a field stone, `H` a hay bale, `T` a tree and `.` open ground.

## Prop Hunt

A 3D hide-and-seek (Three.js, smooth lighting and shadows) on a suburban street. You can climb stairs, jump onto things and look up and down.

- **House A:**
  - Downstairs: a living room (couch facing the TV, coffee table, side table, lamp), a study (work desk, bookshelves, paintings), and a kitchen with a bathroom and a food pantry off it.
  - Upstairs: a bedroom, a second study and a lounge.
  - A brick workshop split into a garage, a storage room and a back workroom under a mezzanine.
  - A driveway with a car.
  - A back yard with a two-room garden shed full of tools and a big treehouse in an old oak.
- **House B, next door:** a bungalow with a living room, a dining room and kitchen, two bedrooms, a bathroom, outdoor stairs up to a rooftop deck, and a hedge maze filling the back yard.
- **Fixed furniture:** beds, desks, dressers, tables, posters, paintings, the car and the trees block movement and shots, but nobody can become them.
- **Bunnies:** they hop around the back yards purely for decoration.

- **Teams:** half the room hunts (rounded down), the rest are props. Sides swap each round.
- **Hiding (20/30/45 s):** each prop starts as a random one of 41 objects, from a mug to a car (or a hopping bunny), and can swap 3 times while hiding among about 225 identical decoys. Hunters are blindfolded.
- **A new layout every round:** loose clutter moves around its room and is sometimes swapped for something that suits the spot. It never blocks a doorway, stairway or other entrance. Big furniture like couches, TVs and cars stays put.
- **Size matters:** small props are quick but take 2 hits, medium take 3, and large ones are slow but take 4.
- **Prop powers:**
  - ✨ **Become** turns you into whatever prop you're pointing at. You get 3 swaps while hiding, then 2 switches once the hunt starts, with a 5 s recharge.
  - 🔓 **Lock** stops your prop turning as you move, and brings up a slider to rotate it by hand.
  - 👥 **Decoy** drops a fake copy of yourself (2 per round).
- **Hunting (2/3/4 min):** hunters have 100 bullets and get 10 back for each prop they find. A hit on a player sprays blood. A hit on furniture just splinters it and wastes the bullet.
- **Winning:** hunters win by finding every prop. Props win if anyone is still hidden at the buzzer, or if the hunters run out of ammo.
- **Views:** props play in third person so they can see how well they blend in; hunters play in first person.
- **TV:** shows an orbiting overview of the map with hunters, shots and blood, but no props or furniture. During the hunt, ◀ ▶ (or ← →, or the mouse wheel) switch to a third-person chase camera behind each hunter, which does show what's around them, and 🔁 (or A) cycles cameras automatically.
- **Found props:** instead of a game-over screen, they watch the props still hidden from behind, cycling with ◀ ▶.
- **Phones:** portrait only, with the same ⟲ Reset view button as Turkey Hunt.
- **Explore mode (for testing):** the TV lobby's 🗺️ **Explore the map** button opens a solo page in a new tab. You can walk or fly around, try on any prop, open a showroom of every prop along the street (G), place props anywhere (N, with Z to undo and X to clear), show collision boxes (B), fire test shots (T) and shuffle the furniture like a new round does (L or the 🎲 New layout button). Add `?at=x,y,z,yaw,pitch` to the page address to start at a specific spot.
- **Three.js:** a copy is kept in `public/vendor/three/` (MIT), so there is still no build step.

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

Zinger prompts are in `server/games/zinger/prompts.js`, Undercover word pairs in `server/games/undercover/words.js`, and Sketchy words in `server/games/sketchy/words.js`. Add as many as you like.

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
server/games/zinger/         Zinger rules (lobby → intro → answering → voting → reveal → scores → writing → end) + prompts
server/games/undercover/     Undercover rules (lobby → reveal → clues → voting → voteResult → … → end) + word pairs
server/games/sketchy/        Sketchy rules (lobby → choosing → drawing → turnEnd → … → end), stroke relay + words
server/games/soccer/         Turn-Based Soccer rules (lobby → kickoff → planning ⇄ playing → goal → … → end) + puck physics
server/games/golf/           Mini Golf rules (lobby → holeIntro → aiming ⇄ rolling → holeEnd → … → end), courses + ball physics
server/games/pong/           Beer Pong rules (lobby → countdown → playing → buzzer → end) + throw physics
server/games/turkey/         Turkey Hunt rules (lobby → countdown → playing → end): move checks, hitscan, snapshots
public/index.html            Games menu (games are listed in public/js/menu.js)
public/zinger/, undercover/, sketchy/, soccer/, golf/, pong/, turkey/
                             Each game's landing page, host screen and phone controller (plain JS, no build step);
                             sketchy/canvas.js renders strokes and captures touch drawing;
                             soccer/pitch.js draws the pitch (landscape on TV, rotated on phones) and plays replays;
                             golf/course.js draws each hole zoomed to fit, the aim guide line, and shot replays;
                             pong/scene.js draws the side-view room, flying balls, wind streaks and aim arrow;
                             turkey/world.js (map + movement, also used by the server) and turkey/render.js (ray caster + pixel art)
public/css, js/              Styles and DOM helpers shared by every game
test/                        Unit + end-to-end tests that play full games with simulated players

Adding a game:
1. Write server/games/<slug>/game.js (a Room extending BaseRoom).
2. Register it in GAMES in server/index.js.
3. Add public/<slug>/ pages and an entry in public/js/menu.js.
```

Game state lives in memory, so restarting the container (including during a deploy) ends any games in progress.
