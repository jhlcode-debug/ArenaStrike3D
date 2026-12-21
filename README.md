# Arena Strike 3D

A lightweight 3D multiplayer arena shooter that runs entirely in the browser —
no game server needed, so it can be hosted free on GitHub Pages.

**Play:** https://jhlcode-debug.github.io/ArenaStrike3D/

## How multiplayer works

- One player clicks **HOST GAME** and gets a 5-digit room code.
- Friends click **JOIN GAME** and type the code — they connect directly to the
  host's browser over WebRTC (peer-to-peer, via the free PeerJS broker).
- The host's browser acts as the game authority (relays positions, applies
  damage, handles respawns). If the host leaves, the room closes.

## Controls

| Key | Action |
|---|---|
| WASD | Move |
| Mouse | Aim / shoot (click canvas first to capture mouse) |
| 1–6 | Switch weapon: Rifle / Pistol / Machine gun / Shotgun / Sniper / Rocket |
| G | Throw grenade (3 per life) |
| Space | Jump |
| Shift | Sprint |
| R | Reload |
| V | Toggle first / third person view |
| M | Mute / unmute microphone |
| Tab | Hold to show scoreboard |
| B | Add a practice bot (host only) — each bot favours a different weapon |

## Weapons

| Weapon | Damage (body/head) | Fire rate | Mag | Notes |
|---|---|---|---|---|
| Rifle | 20 / 50 | fast | 30 | all-rounder, full auto |
| Pistol | 28 / 70 | semi-auto | 12 | accurate, click per shot |
| Machine gun | 11 / 22 | very fast | 50 | full auto, wide spread |
| Shotgun | 8 pellets × 9 / 16 | slow | 6 | devastating up close, short range |
| Sniper | 85 / 170 | very slow | 5 | right-click to scope; wildly inaccurate from the hip |
| Rocket launcher | 105 splash | very slow | 4 | real projectile with a 5.5 m blast — can hurt you too |

## Game modes

The host picks the mode and kill limit (10 / 20 / 30) on the menu:

- **Free for all** — first player to the kill limit wins.
- **Red vs Blue** — players (and bots) are auto-balanced into teams, friendly
  fire is off, and the first team to reach the limit together wins.
- **Gun Game** — everyone starts with the pistol and weapon switching is
  locked: every 2 kills advances you to the next gun
  (pistol → MG → shotgun → rifle → sniper → rocket). First through all six
  weapons wins. Bots level up too.

A win screen shows for a few seconds, then scores reset and a new match starts
automatically. The bar under the room code shows the live match score.

## Maps, pickups, grenades, mobile

- **Six maps** — the host picks *Arena*, *Compound*, *Towers* (a vertical map
  with a climbable central ziggurat), *Dust* (a big CS-style map with lanes,
  two sites, a mid overpass and drivable vehicles), *Skyline* (rooftop parkour:
  jump the gaps between buildings, walk tightropes, ride elevators, climb
  stairs — the portal crowns the central tower) or *Ascent* (a spiral of
  floating platforms winding up a 16 m spire, with an express elevator and a
  46 m tightrope); everyone who joins gets the same map.
- **Teleport portals** — every map has a spinning purple portal in a
  hard-to-reach spot. Step into it and the *whole room* teleports to a random
  different map together, everyone respawned fresh with scores kept.
- **Parkour moves** — stairs and low ledges are walked up automatically (no
  jump needed), elevators carry you as they rise, and tightrope beams are just
  wide enough to cross if you keep your nerve.
- **Swing ropes** — every map has hanging ropes (glowing grip at the end).
  Jump at one and you grab it automatically, swing like a pendulum (pump with
  WASD), and press **Space** to let go — your momentum carries you flying.
  Chain rope-to-rope swings for style; you can even shoot while hanging.
- **Connectors everywhere** — bridges span Arena's lanes, skywalks link the
  Towers corner towers, and staircases climb Compound's roof, Dust's NW
  building and Ascent's NE tower, so every big object has a way up and across.
- **Playground builds** — every map has a signature parkour attraction:
  a 32-pad sky ring circling Arena, a watchtower pad-spiral in Compound,
  a floating crown above the Towers ziggurat, a 120 m elevated highway
  crossing Dust on pillars, a construction crane (with a 9 m swing rope)
  plus an 18 m supertower in Skyline, and a shrinking-pad "heaven climb"
  above Ascent's spire ending at a sky sanctuary.
- **Vehicles** (Dust) — walk up to a buggy and press **E** to drive. WASD
  drives, the mouse still aims and shoots, and running an enemy over at speed
  deals heavy damage. Press E again to get out.
- **Tron light cycles** (every map) — sleek neon motorbikes (cyan and orange)
  that ride faster and corner harder than the buggies, leaning into turns.
  While you ride, a glowing light wall trails behind you: anyone who touches
  it — on foot or on a bike, including you — is instantly destroyed. Box
  enemies in like the Tron movies, then press **E** to hop off (the wall
  lingers before fading).
- **In-game menu (P)** — press **P** mid-match for the game menu: the host
  can switch the whole room to any level and tune light-cycle speed
  (0.7×/1×/1.5×) and trail length (4s/9s/16s); everyone else sees the current
  settings. ⚙ button on touch screens.
- **Tron maps** — two levels built for light-cycle combat, styled after
  Tron: Legacy, each with an **underground**. **THE GRID** (200 m): a vast
  black arena with cyan grid lines, a neon wall rim, right-angled lane
  barriers, a disc-wars platform at the centre, a Recognizer, and two
  raised sub-grid decks — beneath each is a dark pillar hall lit by neon
  strips that light cycles race straight through, while fights rage on
  the deck above (side stairs + an elevator tower connect the levels) —
  10 light cycles. **END OF LINE** (140 m): a neon city of 12 edge-lit
  towers in cyan, orange and purple, split by a central boulevard; two
  huge city plates hover over underground plazas threaded with glowing
  pillars and tower bases, and the End of Line club crowns the tallest
  roof (elevator up, portal on top) — 6 light cycles.
- **Basements** — both Tron maps also go *below* the floor, and every way
  down stands under a glowing **gate arch**: walk straight through, no
  jumping needed (the low lip rails around each opening still bounce
  light cycles off). THE GRID (240 m) hides a 90 m pillared **combat
  pit** under the disc platform — stairs descend through gates east and
  west, elevators rise at north and south. END OF LINE (180 m) hides the
  **club sub-level**, a glowing dance floor under the tower with stairs,
  an elevator and drop-in hatches north and south. Both hold their own
  pickups, including a Double-Damage at the centre.
- **Bike ramps** — light cycles ride into the basements too: each map has
  two wide neon-railed **ramps** under their own gate arches (north/south
  on THE GRID, east/west on END OF LINE). Ride down, duel between the
  pillars — your light wall follows you underground and only kills at its
  own level — and ride back up the same ramps. Bikes still bounce off the
  lip rails around stairs and hatches, but anything that drops a bike —
  an open hatch, a deck edge — now lands it instead of stopping it.
- Characters **walk with animated legs and arms**, and sit in vehicles.

## Radar & kill streaks

- A **radar** in the top-left corner rotates with your view: red dots are
  enemies, blue dots teammates, grey squares vehicles, orange dots incoming
  meteor impact points.
- **Kill streaks** are announced to the whole room — 3 kills = KILLING SPREE,
  5 = RAMPAGE, 7 = UNSTOPPABLE, 10+ = GODLIKE — and each announcement instantly
  heals the streaker +25 HP. Kill a player on a 3+ streak and the room sees you
  ended it.

## Fun features (per room)

The host can switch these on in the **FUN FEATURES** panel before hosting;
everyone in the room gets them:

- **🕊 Flying** — hold **SPACE** to fly (superman pose included). You can fly
  over the walls and out of the map; fly back and you're fine, but fall out
  there and THE VOID claims you — you respawn inside.
- **💥 Wall cannons** — eight auto-cannons on the perimeter walls track and
  shoot anyone flying high near the boundary or already outside. Escaping is
  supposed to be dangerous.
- **☄ Meteors** — flaming rocks fall from the sky every few seconds. A red
  target ring marks the impact point: stand on it and you die instantly, so
  keep moving.
- **🌙 Low gravity** — moon jumps (~5 m high instead of ~1.8 m); grenades sail
  in long, lazy arcs.
- **∞ Infinite ammo** — never reload, never run dry.
- **🎈 Big heads** — everyone gets a giant bobblehead, and yes, it counts as a
  headshot target.
- **Pickups** glow and spin around the map: red = +50 HP, blue = full ammo,
  yellow = +2 grenades, green = ⚡ 1.45× speed for 10 s, purple = 🛡 a shield
  bubble that halves all damage for 15 s. They respawn 15 s after being taken.
- **Career stats** (matches, wins, kills, deaths) are saved on your device and
  shown on the menu.
- **Grenades** (G key, 3 per life) bounce off walls and explode after 2 s —
  up to 95 damage at the centre of the blast, and yes, you can hurt yourself.
- **Phones / tablets** get touch controls automatically: left side of the
  screen is a movement joystick, right side drags to aim, with FIRE / JUMP /
  grenade / reload / weapon buttons.

## Voice chat

Tick **Voice chat** on the menu before hosting/joining and allow microphone
access — players in the room hear each other directly over the same
peer-to-peer connections (no server). Press **M** in-game to mute. If you
decline the mic you can still hear others (listen-only).

## Tech

- [Three.js](https://threejs.org/) r149 for rendering (loaded from CDN)
- [PeerJS](https://peerjs.com/) 1.5 for WebRTC rooms (loaded from CDN)
- Plain JavaScript, two files, ~40 KB of code in the repo

Built for older laptops: low-poly geometry, no shadow maps, antialiasing off,
pixel ratio capped at 1.

## Run locally

Serve the folder with any static server, e.g.:

```
python -m http.server 8000
```

then open http://localhost:8000 (an internet connection is still needed for the
CDN libraries and the PeerJS broker).
