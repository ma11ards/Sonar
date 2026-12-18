# How warship sonar works

An interactive explainer of real naval sonar for people who know it from games. It covers:

- **Active vs passive**: ping a submarine and see why it hears you about seven times farther away than you hear its echo.
- **Layers**: a ray-traced cross-section of the ocean with a surface duct, a layer, shadow zones and convergence zones, for a winter and a summer sound-speed profile.
- **Operator screens**: a live broadband waterfall and narrowband gram with four contacts to find and classify, and own-ship noise that rises with speed.
- **Finding range**: target motion analysis from bearings alone, and why the ship has to turn.
- **The hunt**, **WWII ASDIC**, **War Thunder vs real navies**, and a short quiz.

## Run it

Open `index.html` in a browser. There is no build step and nothing to install.

## Files

- `index.html`: the page, its styles and diagrams.
- `js/physics.js`: the models, as pure functions (ray tracing, the sonar equation, self-noise, the TMA solver).
- `js/app.js`: drawing and interaction.
- `test/physics.test.js`: checks that the models show what the page says they show.

Run the tests with Node 18 or later:

```sh
node --test
```

## About the models

Everything is simplified for teaching. The ping uses the sonar equation with spherical spreading. The ocean is a ray trace through two made-up but typical sound-speed profiles over a flat 5 km bottom, without diffraction or scattering. The waterfall's noise and frequencies are invented. The TMA solver fits a straight-line target track to noisy bearings by least squares. None of it predicts real sonar performance.
