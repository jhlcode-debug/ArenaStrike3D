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
| Space | Jump |
| Shift | Sprint |
| R | Reload |
| V | Toggle first / third person view |
| Tab | Hold to show scoreboard |
| B | Add a practice bot (host only) |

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
