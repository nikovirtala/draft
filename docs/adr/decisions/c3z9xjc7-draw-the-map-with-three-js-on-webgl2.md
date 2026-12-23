# Draw the map with three.js on WebGL2

## Context
The map becomes a canvas (docs/model.md, "The map"): thousands of dots, lines between lit neighbours, a perspective camera that tilts into the time stack, and a few named pills. The SVG graph cannot zoom continuously at that size or tilt. The interactive Map preview (issue 4pf29z7a) is where the canvas is accepted, and the drawing code it uses is the code the app will import (issue rar92694), so the renderer is chosen once, here.

What the choice has to serve:

- **Thousands of instanced dots and lines.** 5,000 items, up to about 15,000 lit lines, 14 layers of the stack, drawn from stored positions that never change.
- **A perspective camera for the stack,** held to a tilt of 0 to 70 degrees and a turn of 60, and straight above it must be exactly the flat view.
- **Text for pills.** At most 7 named pills, in the chips the other previews draw.
- **Bundle size** of an Electron renderer that today ships React, a Markdown renderer and Mermaid.
- **What the app reuses:** a module that takes a snapshot, a layout and a viewport and draws them, with no knowledge of the preview.
- **Platform:** WebGL2 runs in every Chromium Electron ships. WebGPU in Electron 45 on every Mac draft runs on is not something this sandbox can verify.

Options considered, with what was measured on 2026-12-22 (npm registry and a minified esbuild or vite bundle):

- **three.js 0.188.0** (the latest release, 21 December 2026; the design was written against r186). The preview's whole bundle, three.js (imported by name, so tree-shaken) plus the map's own code, is 725 KB minified, 163 KB gzipped. It gives the WebGL2 renderer, buffers, matrices and a perspective camera; the dot and line shaders are ours (about 60 lines of GLSL).
- **deck.gl 9.4.3** (MIT). Core plus the scatterplot and line layers is 800 KB minified, 232 KB gzipped, with nothing of the map's code in it yet. Its layers instance dots and lines and its OrbitView is a 3D camera, but it owns the view state, the controllers and picking, which are the pieces the design wants to own (a viewport that is data and a camera held to limits), and it is built for geospatial data.
- **Plain WebGL2 and a small helper.** No library bytes. We would write and keep the context handling, buffer management, matrices, the camera maths, line geometry and picking ourselves. Everything it saves in size it costs in code that three.js already tests.

## Decision
Draw the map with **three.js on WebGL2**, as one scene for the flat mesh and the tilted stack.

- **Flat is the same scene seen from straight above.** The camera is a perspective camera placed from the viewport (scale and centre) and a pose (pitch, yaw); at pitch 0 it reproduces the viewport's transform exactly, so tilting is a camera move and never a second view.
- **Dots are `THREE.Points`** with a shader that draws a 4px dot in a fixed number of device pixels; **lines are instanced screen-width quads**, so 0.75px, 1.5px and 1.6px lines are real widths (a width below a pixel is a fainter line).
- **Positions are written once**, when the mesh is set. Every other call changes colour, strength, lines or the camera.
- **Colours are read once** from the `:root` custom properties by one function, so tokens.json stays the only place a colour is written.
- **Text is never drawn on the canvas.** Pills, day labels and the command marks are DOM elements positioned over it, so they are the design system's own chips and are read by assistive technology.
- **WebGL2, not WebGPU.** Moving to three.js's WebGPU renderer later is a change inside the one drawing module.
- **The drawing code is one module** (`canvas.ts`) that takes a mesh, a snapshot and a viewport and knows nothing of the fixture or the page.

## Scope
The Map preview in `docs/design-system/components/Map` and the canvas that replaces the SVG graph in the app (issues rar92694 and the slices after it): the choice of renderer, the camera model and where text is drawn. It does not decide the lenses, the layout or the time machine.

## Consequences
- Adds `three` (163 KB gzipped in the preview's bundle) to the renderer, and the app takes the dependency when the canvas moves into it. three.js releases often and sometimes breaks its API, so the version is pinned and upgraded on purpose.
- Lines are drawn by our own shader, which we own and test, instead of three.js's one-pixel `Line`.
- A canvas is not read by assistive technology, so the same answer is given in words: a list beside it, a slider for the moment and a live region.
- The frame rates on this sandbox come from software rendering (SwiftShader) and say nothing about a Mac's GPU; they are recorded in the pull request, and a real-GPU measurement is a check for a person (After deploy).
- If three.js proves too heavy or its WebGL2 path is dropped, the drawing module is the one place to change; the data, the lenses and the time model do not touch it.
