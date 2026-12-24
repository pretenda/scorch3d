# Scorch3D

A turn-based 3D tank artillery game for one to eight people sharing a computer, with computer
players to fill the gaps. Plain HTML, CSS and JavaScript with Three.js. There is no build step.

## Run it

Browsers block JavaScript modules opened straight from disk, so serve the folder:

    npx http-server -c-1        # or: python3 -m http.server

## Host it on GitHub Pages

Settings > Pages > Deploy from a branch > `main`, `/ (root)`. All paths are relative, so it works
from `https://<user>.github.io/<repo>/`.

## Where things are

| File | What it does |
| --- | --- |
| `js/weapons.js` | Every weapon and piece of gear: names, prices, pack sizes, strength |
| `js/game.js` | Turns, shells in flight, damage, money. `PAY` sets the rewards |
| `js/ballistics.js` | Shell flight, shared by the game and the computer players |
| `js/terrain.js` | The ground: shapes, craters, landslides |
| `js/ai.js` | Computer players |
| `js/world.js` | Rendering: island, sea, sky, tanks, smoke, camera |
| `js/main.js` | Screens, controls, minimap |
| `js/audio.js` | Synthesised sound |

Three.js r186 is in `vendor/` under the MIT licence.
