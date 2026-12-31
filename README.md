# Openswell

A real-time ocean in the browser, computed from the Navier-Stokes equations. Choose an open sea, a beach, a rocky shore or a wave tank, by day or under the real night sky. Tap the water to splash it, with sound, and change the wind, swell, depth, gravity, viscosity and light.

**Live site:** https://harisfateh.github.io/Openswell/

Plain JavaScript and WebGL 2. No build step, no libraries, no photographs or audio files. To run it locally, open `index.html`.

## Controls

| Action | Mouse or touch | Keyboard |
|---|---|---|
| Splash | Tap the water, hold for a bigger one | Space |
| Look around | Drag | Arrow keys |
| Zoom | Scroll wheel (not in the tank) | |

Sound starts with the first tap, because browsers do not allow it earlier.

## The equations

All the water in Openswell starts from the incompressible Navier-Stokes equations for the velocity $\mathbf{u}$ and pressure $p$, with density $\rho$, kinematic viscosity $\nu$ and gravity $\mathbf{g}$:

$$
\frac{\partial \mathbf{u}}{\partial t} + (\mathbf{u}\cdot\nabla)\mathbf{u} = -\frac{1}{\rho}\nabla p + \nu \nabla^2 \mathbf{u} + \mathbf{g}
$$

$$
\nabla\cdot\mathbf{u} = 0
$$

At the free surface $z = \eta(x, y, t)$ the water moves with the surface, and the pressure follows from the air pressure (taken as zero) and surface tension $\sigma$ with surface curvature $\kappa$:

$$
\frac{\partial \eta}{\partial t} + u\frac{\partial \eta}{\partial x} + v\frac{\partial \eta}{\partial y} = w, \qquad p = \sigma\kappa
$$

Solving these in full for kilometres of sea in three dimensions, in real time, is far beyond what a browser or a home computer can do. Each place therefore uses the form of the equations that is suited to its scale, and the wave tank solves them in full.

| Place | What is solved | What is left out |
|---|---|---|
| Wave tank | Full nonlinear Navier-Stokes, in a vertical slice | The third dimension, surface tension |
| Beach, rocky shore | Navier-Stokes averaged over the depth | Vertical detail, so no curling crests |
| Open sea | Navier-Stokes linearised for gentle waves | Interaction between waves |

### Wave tank: the full equations

The nonlinear term, viscosity, gravity and pressure are all kept. Water is carried by about 11,000 particles, and each time step $\Delta t$ is split into three parts.

1. **Forces on a grid.** Gravity and viscosity give a provisional velocity

$$
\mathbf{u}^{\ast} = \mathbf{u}^{n} + \Delta t \left( \mathbf{g} + \nu\nabla^2\mathbf{u}^{n} \right)
$$

2. **Pressure.** The pressure that keeps the flow divergence-free solves a Poisson equation, with $p = 0$ at the surface, and corrects the velocity

$$
\nabla\cdot\left(\frac{\Delta t}{\rho}\nabla p\right) = \nabla\cdot\mathbf{u}^{\ast}, \qquad \mathbf{u}^{n+1} = \mathbf{u}^{\ast} - \frac{\Delta t}{\rho}\nabla p
$$

3. **Advection.** The nonlinear term $(\mathbf{u}\cdot\nabla)\mathbf{u}$ is handled by moving the particles with the flow

$$
\frac{d\mathbf{x}_p}{dt} = \mathbf{u}(\mathbf{x}_p, t)
$$

This is the FLIP method (Brackbill and Ruppel 1986, Zhu and Bridson 2005). The surface is placed inside grid cells with the ghost fluid method, and the sloping bed enters through cut cells (Batty et al. 2007). The waves come from a moving paddle, whose stroke follows Biesel's theory. They steepen on the slope, curl over, trap air and throw up a splash, with no rule that tells them to.

### Beach and rocky shore: averaged over the depth

Where waves are long compared with the depth, the pressure is close to hydrostatic, $p = \rho g(\eta - z)$. Integrating the Navier-Stokes equations from the bed $b(x, y)$ up to the surface then gives the nonlinear shallow-water equations for the water depth $h = \eta - b$ and the mean horizontal velocity $\mathbf{U}$:

$$
\frac{\partial h}{\partial t} + \nabla\cdot(h\mathbf{U}) = 0
$$

$$
\frac{\partial \mathbf{U}}{\partial t} + (\mathbf{U}\cdot\nabla)\mathbf{U} = -g\nabla(h + b) - \frac{g n^2 |\mathbf{U}|}{h^{4/3}}\mathbf{U} - \frac{3\nu}{h^2}\mathbf{U}
$$

The last two terms are bed friction (Manning, $n^2 = 0.0005$) and laminar drag, which matters for thick liquids. The scheme conserves momentum (Stelling and Duinmeijer 2003), so breaking waves lose the right amount of energy. The patch is 96 m by 64 m. Waves enter in 3.5 m of water, with a period capped at 8 s.

### Open sea: linearised

For waves of small steepness the products of small quantities can be dropped from the Navier-Stokes equations. For small viscosity, a wave with wavenumber $k$ in water of depth $d$ then has the exact solution

$$
\eta(x, t) = a e^{-2\nu k^2 t}\cos(kx - \omega t), \qquad \omega^2 = \left( g k + \frac{\sigma}{\rho}k^3 \right)\tanh(kd)
$$

The decay rate $2\nu k^2$ is Lamb's result. The sea is a sum of thousands of such waves moving in all directions, each advanced with this formula, so there is no time-stepping error. For a tapped splash the starting shape is a crater with zero net volume, turned into waves by a Fourier transform:

$$
\eta_0(r) = -A\left(1 - \frac{r^2}{R^2}\right)e^{-r^2/R^2}
$$

How much energy each wave carries comes from the measured JONSWAP spectrum for wind speed $U$ and fetch $F$, with $\gamma = 3.3$ and the TMA correction in shallow water:

$$
S(\omega) = \frac{\alpha g^2}{\omega^5}\exp\left[-\frac{5}{4}\left(\frac{\omega_p}{\omega}\right)^4\right]\gamma^{\exp\left[-\frac{(\omega-\omega_p)^2}{2 s^2\omega_p^2}\right]}
$$

$$
\alpha = 0.076\left(\frac{U^2}{F g}\right)^{0.22}, \qquad \omega_p = 22\left(\frac{g^2}{U F}\right)^{1/3}
$$

Here $s = 0.07$ below the peak and $0.09$ above it. Crests are sharpened with the horizontal motion of Gerstner's wave, an exact solution of the inviscid equations in deep water.

### Sound

Splashes, surf and crashes are synthesised and follow the computed flow. Bubbles ring at the Minnaert frequency, with bubble radius $R$ in metres, polytropic index $\gamma = 1.4$ and air pressure $p_0$:

$$
f = \frac{1}{2\pi R}\sqrt{\frac{3\gamma p_0}{\rho}} \approx \frac{3.26}{R}
$$

## The night sky

At night the page shows 5,044 naked-eye stars, the Moon with its real phase, and five planets, placed for the date, time and location you choose. By default it follows the clock, checked against the time reported by the web server. If it is still light there, it shows the next dark moment.

- Star positions, brightness and colours come from the Hipparcos-based catalogue in [d3-celestial](https://github.com/ofrohn/d3-celestial), corrected for precession and atmospheric refraction.
- The Sun, Moon and planets follow Paul Schlyter's orbital elements with the main perturbations. Compared with the independent [astronomy-engine](https://github.com/cosinekitty/astronomy) library for 1960 to 2090, the largest error was 0.1 degrees for the Moon and under 0.05 degrees for everything else.
- The outline of the Milky Way is measured, its fine grain is invented. The Moon is drawn 2.5 times its true size so that the phase can be read, and its dark patches are not a map.
- In the open sea the view starts towards the south, or towards the north in the southern hemisphere. "My location" stays in your browser.

## How well it matches theory

`node tests/physics.test.js` runs these checks.

| Check | Result | Theory |
|---|---|---|
| Navier-Stokes: Taylor-Green vortex after 2 s, an exact solution | 0.612 | 0.610 |
| Navier-Stokes: sloshing period of a 4 m tank | 2.84 s | 2.80 s |
| Shore: bore speed after a dam break (Stoker's exact solution) | 4.17 m/s | 4.17 m/s |
| Shore: water level behind the bore | 1.102 m | 1.104 m |
| Open sea: viscous decay of a wave after 10 s | 0.8813 | 0.8813 |
| Open sea: length of a 10 s wave | 156.1 m | 156.1 m |

The tank uses random starting positions, so its last digit varies a little between runs.

## Limits

- These are numerical solutions. No general formula for solutions of the Navier-Stokes equations is known, and the proofs announced in 2026 concern whether smooth solutions can break down, not a formula for them.
- The tank has a 10 cm grid, so it does not resolve small eddies, thin films or fine spray, and the bed is treated as free of friction. The air has no motion of its own.
- In the open sea, foam, droplets and the splash crown are visual effects. At the shore, spray is also visual but starts where the computed flow hits rock.

## Files

```
index.html          page
style.css           look
js/navier.js        full Navier-Stokes solver (wave tank)
js/shore.js         shallow-water solver, beach and rocks
js/physics.js       linear waves (open sea)
js/astro.js         positions of stars, Moon, Sun and planets
js/skydata.js       star catalogue
js/render.js        WebGL 2 drawing
js/audio.js         sound
js/main.js          controls, camera, droplets
tests/              checks against theory
tools/              script that packs the star catalogue
```

## Licence

MIT. The star data come from d3-celestial by Olaf Frohn, under the BSD licence in `LICENSE-d3-celestial`.
