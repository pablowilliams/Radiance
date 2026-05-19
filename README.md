# Radiance

An interactive monograph on ray tracing and how a computer renders a three-dimensional scene. A single long-form page that develops the subject from the primary ray cast through a pixel to the rendering equation and its Monte-Carlo solution, with six live figures and a literature review.

**Live:** https://pablowilliams.github.io/Radiance/

## What is here

Nine sections on one continuous-scroll page:

1. Light, and which way to trace it — the rendering problem, and why renderers trace backward from the eye
2. The camera and the ray — the pinhole camera, the image plane, the primary ray
3. **A history of rendering: a literature review** — scanline and hidden-surface methods, Appel's ray casting, Whitted's recursive ray tracing, distributed ray tracing, the rendering equation, photon mapping, Metropolis light transport, and the move to real-time hardware ray tracing; each method traced to the failure of its predecessor
4. Ray and object intersection — the ray-circle quadratic and the nearest hit
5. Shading: the surface and the light — the surface normal, Lambert's cosine law, the Phong highlight
6. Shadows — the shadow ray and occlusion
7. Reflection and recursion — the reflected ray and the recursion-depth limit
8. The rendering equation and global illumination — the equation, indirect light, and Monte-Carlo path tracing
9. Conclusion

Six interactive figures run a real two-dimensional ray tracer over a synthetic scene of circles, so every intersection, shadow, reflection and Monte-Carlo estimate is computed exactly rather than approximated by a trained model or hidden inside a library. Eleven references.

## Accessibility

Built to WCAG 2.2 AA, with an accessibility pattern set reviewed ahead of writing the code.

- Each figure is a `<canvas role="img">` with a stable accessible name and a description that updates as the reader interacts; a single `role="status"` region announces results, debounced, never on every frame.
- The movable element of each figure is operated with the arrow keys, with a held Shift for coarse steps; a single click or tap places it, so no dragging movement is required (WCAG 2.2 SC 2.5.7).
- Sliders are native `<input type="range">` with labels, visible `<output>` values and `aria-valuetext`; the trace and surface-model controls are keyboard-operated radio groups.
- State is never carried by colour alone: rays, hits and surfaces are distinguished by dash pattern, shape and a paired text legend.
- All text meets 4.5:1 contrast; canvas marks, controls and focus indicators meet 3:1. Light and dark themes are both verified.
- The reading-progress bar is decorative and marked `aria-hidden`; `prefers-reduced-motion` is honoured in CSS and in JavaScript.

## Stack

Vanilla HTML, CSS and JavaScript. No build step, no frameworks, no dependencies. One stylesheet and one engine (`app.js`) holding the vector and intersection routines, the exact ray tracer, and the six figures.

## Run locally

```bash
git clone https://github.com/pablowilliams/Radiance.git
cd Radiance
open index.html
```

## Sources

The literature review cites eleven works; full bibliographic details are in the References section of the page. The principal sources are Lambert (1760), Appel (1968), Phong (1975), Whitted (1980), Cook, Porter and Carpenter (1984), Kajiya (1986), Jensen (1996), and Veach and Guibas (1997).
