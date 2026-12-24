# Scorch3D

A turn-based 3D tank artillery game for one to eight people, sharing a computer or online, with
computer players to fill the gaps. Plain HTML, CSS and JavaScript with Three.js. There is no build step.

## Run it

Browsers block JavaScript modules opened straight from disk, so serve the folder:

    npx http-server -c-1        # or: python3 -m http.server

## Test the weapons

Open `/weapontest/`. Space (or the orange button) mends the ground, counts down from 3 and fires the
next weapon onto open ground. The list, Previous and Again go straight to a weapon.

## Host it on GitHub Pages

Settings > Pages > Deploy from a branch > `main`, `/ (root)`. All paths are relative, so it works
from `https://<user>.github.io/<repo>/`.

## Online games

One player presses **Host online** and gets a five-letter code and an invite link; the others use
**Join online** or open the link. The host's browser runs the match, so the host has to stay. The
browsers connect directly to each other (WebRTC). [PeerJS](https://peerjs.com) and its free public
server introduce them, so no server or account of our own is needed. Two networks that both refuse
direct connections (some mobile carriers and offices) may not be able to reach each other.

Guests play each shot from the host's random seed, and the host then sends the resulting tanks and
changed ground, so differences between browsers cannot build up. Shots must take their chance from
`this.luck()`, not `Math.random()`; decoration can use either. If somebody drops out, the match waits
45 seconds and then the computer plays for them until they return with the same code.

To test against a local matching server, run `npx peerjs --port 9000` and set
`window.scorchPeer = { host: 'localhost', port: 9000, path: '/', secure: false }` before hosting or joining.

## Where things are

| File | What it does |
| --- | --- |
| `js/weapons.js` | Every weapon and piece of gear: names, prices, pack sizes, strength |
| `js/game.js` | Turns, shells in flight, damage, money. `PAY` sets the rewards |
| `js/ballistics.js` | Shell flight, shared by the game and the computer players |
| `js/terrain.js` | The ground: shapes, craters, landslides |
| `js/fuel.js` | Napalm: liquid that runs, pools and burns |
| `js/ai.js` | Computer players |
| `js/world.js` | Rendering: island, sea, sky, tanks, smoke, camera |
| `js/main.js` | Screens, controls, minimap |
| `js/online.js` | Hosting and joining: who is told what, dropouts |
| `js/net.js` | Game codes and connections |
| `js/wire.js` | Packing, checking and unpacking what is sent |
| `js/weapontest.js`, `weapontest/` | The weapon test range |
| `js/audio.js` | Synthesised sound |

## Weapons and accessories

The 32 weapons and 15 accessories use the names, prices, bundle sizes, blast radii and arms levels
listed in the manual of the original Scorched Earth 1.5. The manual has no figures for damage,
shield strength, tunnelling warhead counts or money earned, so those are this game's own; they are
marked `(ours)` in `js/weapons.js`. One original pixel is `PX` (0.44) metres here. The original's Earth
Disrupter is left out, because ground here never hangs in the air for it to bring down.

A destroyed tank sets off one of the weapons on the spot, with its full effect, so it can take others
with it. `DEATHS` in `js/weapons.js` lists which ones and how often.

Three.js r186 is in `vendor/` under the MIT licence. PeerJS 1.5.5 is there too, also MIT.
