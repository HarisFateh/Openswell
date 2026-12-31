# Openswell

A real-time ocean in the browser, with an open sea, a beach and a rocky shore, by day or by moonlight. Tap the water to splash it, with sound, and change the wind, swell, depth, gravity, viscosity and light.

**Live site:** https://harisfateh.github.io/Openswell/

Plain JavaScript and WebGL 2. No build step, no libraries, no image or audio files. To run it locally, open `index.html`.

## Controls

| Action | Mouse or touch | Keyboard |
|---|---|---|
| Splash | Tap the water, hold for a bigger one | Space |
| Look around | Drag | Arrow keys |
| Zoom | Scroll wheel | |

Sound starts with the first tap, because browsers do not allow it earlier.

## The model

### Open sea

The sea is a sum of waves. Each wave evolves with the exact solution of the linearised free-surface equations, so there is no time-stepping error.

- **Dispersion:** ω² = (gk + (σ/ρ)k³) tanh(kd), with gravity, surface tension and finite depth.
- **Viscosity:** splash waves decay as exp(−2νk²t), Lamb's result for the linearised Navier-Stokes equations with small viscosity. For the wind sea the same rate is used to wear down the short waves.
- **Wind sea:** JONSWAP spectrum from wind speed and fetch, with the TMA correction for shallow water.
- **Crest shape:** the horizontal motion of Gerstner's wave, which is an exact solution of the Euler equations for a single wave train in deep water.
- **Splash:** a crater with zero net volume, evolved with the same equations. Droplets follow gravity and air drag.
- **Sound:** synthesised noise plus bubbles that ring at the Minnaert frequency, f ≈ 3.26 / R. At the shore the breakers, the hiss of the backwash and each hit on the rocks are driven by the flow.

### Beach and rocky shore

Linear waves cannot break or run up land, so the 96 m by 64 m next to the shore uses the nonlinear shallow-water equations. These are the Navier-Stokes equations averaged over depth, with pressure taken as hydrostatic. They are solved with the momentum-conserving scheme of Stelling and Duinmeijer (2003), including friction and viscosity.

Waves steepen into bores, run up the sand and drain back, and bounce off the rocks. Foam, wet sand, spray and sound all follow from the computed flow. Waves arrive with a height limited by the 3.5 m depth at the outer edge and with the swell period, capped at 8 s because longer swell surges up such a short slope without breaking.

### Checks

`node tests/physics.test.js` checks wavelength, wave speed, wave height, viscous decay and splash volume against the formulas. For the shore it checks that still water stays still around rocks, that volume is conserved, and that a dam break matches Stoker's exact solution.

## What it is not

Openswell does not solve the full nonlinear Navier-Stokes equations, and no general closed-form solution of them is known. The proofs announced in 2026 concern the Millennium Prize question of whether smooth solutions can break down in finite time. They do not give a formula for the motion of water.

Overturning (curling) breakers, currents and the flow inside a splash are therefore not simulated. Breakers at the shore are steep moving fronts, not curling tubes. Foam appears where the surface is squeezed or steepened past a threshold. Droplets, spray and the splash crown are visual effects with simple physics. Splash waves cover a 100 m patch around the viewer and carry a little extra damping so they fade before its edge.

## Files

```
index.html        page
style.css         look
js/physics.js     wave solver
js/shore.js       beach and rocks: land shape and shallow-water solver
js/render.js      WebGL 2 drawing
js/audio.js       sound
js/main.js        controls, camera, droplets
tests/            checks for the solver
```

## Licence

MIT
