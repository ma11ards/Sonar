# How warship sonar works

An interactive explainer of real naval sonar for people who know it from games. It covers:

- **Active vs passive**: ping a submarine and see why it hears you about seven times farther away than you hear its echo.
- **Layers**: a ray-traced cross-section of the ocean with a surface duct, a layer, shadow zones and convergence zones, for a winter and a summer sound-speed profile.
- **Operator screens**: a live broadband waterfall and narrowband gram with four contacts to find and classify, and own-ship noise that rises with speed.
- **Finding range**: target motion analysis from bearings alone, and why the ship has to turn.
- **The hunt**: how a frigate's team runs a real anti-submarine search.
- **Torpedoes**: heavyweight and lightweight torpedoes, wire guidance, seekers and wake homers, how an explosion under the keel breaks a ship, and how ships defend themselves.
- **Ship vs sub**: a simulated fight between a frigate and a submarine, played back on a map with an event log. Change the frigate's speed, sonar, helicopter and decoys, and the submarine's type and torpedo, then run 500 fights to see how the outcomes shift.
- **Real fights**: INS Khukri (1971), the Falklands (1982) and ROKS Cheonan (2010).
- **WWII ASDIC**, **War Thunder vs real navies**, an 11-question quiz, and a long list of further reading, viewing and games.

## Run it

Open `index.html` in a browser. There is no build step and nothing to install.

## Files

- `index.html`: the page, its styles and diagrams.
- `js/physics.js`: the models, as pure functions (ray tracing, the sonar equation, self-noise, the TMA solver).
- `js/combat.js`: the ship-versus-submarine fight model, as pure functions (hearing, tactics, torpedoes, decoys, the helicopter).
- `js/app.js`: drawing and interaction.
- `test/physics.test.js` and `test/combat.test.js`: check that the models show what the page says they show.

Run the tests with Node 18 or later:

```sh
node --test
```

## About the models

Everything is simplified for teaching. The ping uses the sonar equation with spherical spreading. The ocean is a ray trace through two made-up but typical sound-speed profiles over a flat 5 km bottom, without diffraction or scattering. The waterfall's noise and frequencies are invented. The TMA solver fits a straight-line target track to noisy bearings by least squares. None of it predicts real sonar performance.

The fight uses the passive sonar equation in a uniform ocean (no layers), invented noise levels for each speed, and simple fixed tactics for each side. Its percentages show how the settings push the odds, not real odds.
