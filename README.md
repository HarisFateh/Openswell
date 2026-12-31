# Openswell

A real-time ocean in the browser. Tap the water to splash it, with sound, and change the wind, swell, depth, gravity, viscosity and light.

**Live site:** https://harisfateh.github.io/openswell/

Plain JavaScript and WebGL 2. No build step, no libraries, no image or audio files. To run it locally, open `index.html`.

## Controls

| Action | Mouse or touch | Keyboard |
|---|---|---|
| Splash | Tap the water, hold for a bigger one | Space |
| Look around | Drag | Arrow keys |
| Zoom | Scroll wheel | |

Sound starts with the first tap, because browsers do not allow it earlier.

## The model

The sea is a sum of waves. Each wave evolves with the exact solution of the linearised free-surface equations, so there is no time-stepping error.

- **Dispersion:** ω² = (gk + (σ/ρ)k³) tanh(kd), with gravity, surface tension and finite depth.
- **Viscosity:** splash waves decay as exp(−2νk²t), Lamb's result for the linearised Navier-Stokes equations with small viscosity. For the wind sea the same rate is used to wear down the short waves.
- **Wind sea:** JONSWAP spectrum from wind speed and fetch, with the TMA correction for shallow water.
- **Crest shape:** the horizontal motion of Gerstner's wave, which is an exact solution of the Euler equations for a single wave train in deep water.
- **Splash:** a crater with zero net volume, evolved with the same equations. Droplets follow gravity and air drag.
- **Sound:** synthesised noise plus bubbles that ring at the Minnaert frequency, f ≈ 3.26 / R.

`node tests/physics.test.js` checks wavelength, wave speed, wave height, viscous decay and splash volume against the formulas.

## What it is not

Openswell does not solve the full nonlinear Navier-Stokes equations, and no general closed-form solution of them is known. The proofs announced in 2026 concern the Millennium Prize question of whether smooth solutions can break down in finite time. They do not give a formula for the motion of water.

Overturning breakers, currents and the flow inside a splash are therefore not simulated. Foam appears where the surface is squeezed past a threshold. Droplets, spray and the splash crown are visual effects with simple physics. Splash waves cover a 100 m patch around the viewer and carry a little extra damping so they fade before its edge.

## Files

```
index.html        page
style.css         look
js/physics.js     wave solver
js/render.js      WebGL 2 drawing
js/audio.js       sound
js/main.js        controls, camera, droplets
tests/            checks for the solver
```

## Licence

MIT
