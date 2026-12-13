# Madman's Foundry Calculator

**Live:** <https://madmerlyn.github.io/madmans-foundry-calculator/>

A production planner for [FOUNDRY](https://store.steampowered.com/app/983870/FOUNDRY/), built from scratch
rather than on a Factorio calculator.

You say what you want to make and how fast. The planner works out the machines, power, raw ore and belts, and
lays the factory out as a production line, stage by stage.

## Ideas it's built around

- **Goal first.** Each goal is a chip with its own rate in items per minute (or per second).
- **Common plans.** One click loads a predefined set of goals. To add one, set up the goals, click "Copy goals as
  a preset" and paste the result into `js/presets.js`.
- **Where you are in the game.** Your ore-processing tier and research decide which recipes it uses. Recipes you
  haven't unlocked are hidden.
- **Production line view.** Each step is a card showing whole machines, how busy they are, the recipe, and what
  the step feeds. You change a step's recipe on its card.
- **Tells you what to do.** It warns when a step runs above 95% and offers to round a goal up to what its machines
  can really make.
- **Layout view.** The plan as a flow diagram: building cards in stage columns, joined by belts, pipes and
  side outputs labelled with their rate and belt load. Drag cards to tidy it; moved cards are kept in the share
  link. It's plain SVG with no libraries, drawn only when the plan changes.
- **Belts in and out.** How many belts the block needs for its raw inputs, and for its goals and left-over
  by-products, with a faster conveyor to suggest when a line needs more than one. Tick "Sushi belts" to put items
  under half a belt together on shared belts.
- **Build checklist.** Tick off buildings as you place them. The ticks are kept in the share link.
- **Honest about gaps.** Steps with no modelled machine (the blast furnace, for now) show their materials and say
  so.

The whole plan lives in the URL hash, so a link restores it exactly.

## Running it

It's a static site with no build step, meant to be served from GitHub Pages. To run it locally, serve the
folder over HTTP (browsers won't run its modules or load the game data from a page opened as a file):

```
python -m http.server 8000
```

Then open <http://localhost:8000/>.

## Tests

`tests/` runs planner tests against the real game data. Open <http://localhost:8000/tests/>, or run them headless in
Microsoft Edge:

```
pwsh tools/test.ps1
```

## Releasing

GitHub Pages lets browsers keep each file for 10 minutes, so right after a deploy a browser could mix new and old
scripts. To stop that, `index.html` loads every script and the stylesheet with a version tag taken from their
contents. After changing anything in `js/` or `css/`, run:

```
python tools/stamp.py
```

The tests fail if the tag is out of date.

## Layout

| Path | What it holds |
| --- | --- |
| `js/data.js` | Loads a game data set and indexes items, recipes, machines, belts and tiers |
| `js/rules.js` | Recipe and machine choice: tiers, Advanced Steelmaking, default machines |
| `js/solver.js` | Exact linear solve of recipe rates; handles loops (Biomass) and by-products |
| `js/plan.js` | Machines, busy share, power, stages, flows and warnings |
| `js/state.js` | Plan state and its URL-hash form |
| `js/presets.js` | The common plans shown above the goal bar |
| `js/belts.js` | Belts in and out: belt counts, faster-belt hints and sushi packing |
| `js/layout.js` | The Layout view's flow diagram: arrangement, drawing, drag, pan and zoom |
| `js/search.js` | Item search for the goal bar |
| `js/view.js`, `css/app.css` | The page |
| `data/` | Game data extracted from FOUNDRY 0.6.0.26518 |
| `images/` | Item icon sprite sheet |

## Known gaps

- Blast furnace speed isn't modelled, so blast furnace steps have no furnace count. The furnace is a modular
  building, so its output depends on how it's built.
- The Ore Vein Miner and Fracking Tower aren't offered yet. The Ore Vein Miner's template works out to 160 ore a
  minute (22.5 game ticks per ore); neither has been checked in game.

Miner rates come from the game's building templates, not the data file: Drone Miner I 60/min and Drone Miner II
90/min (`droneMiner_miningSpeed_str` is game ticks per ore, at 60 ticks a second; both match the in-game miner
panels), and Pumpjack I 1,800/min
(`pumpjack_amountPerSec_str` 30; also matches its panel). See `MINER_RATES` in `js/rules.js`.

## Credits

The game data and icon sprite sheet were extracted for the
[Foundry-Calculator](https://github.com/MadMerlyn/Foundry-Calculator) project (KirkMcDonald's Factorio
calculator, as forked by erkle64, carionsm, mellester and MadMerlyn). FOUNDRY and its art belong to Channel 3
Entertainment. The planner code here is new.

## Support

The calculator is free and will stay free. If it saves you time, you can chip in through
[GitHub Sponsors](https://github.com/sponsors/MadMerlyn). It's entirely optional.

## License

Apache License 2.0, the same as the calculator it grew out of. See [LICENSE](LICENSE).
