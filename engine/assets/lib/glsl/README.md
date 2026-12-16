# Programmatic Video Studio — Modular GLSL ES 3.00 Library (`assets/lib/glsl/`)

Zero-dependency, deterministic, GPU-property-tested GLSL ES 3.00 building blocks for the `programmatic-video-studio` WebGL2 rendering stack.

## Module Dependency Order (`MODULE_ORDER`)

Modules form a strict acyclic DAG — a module may only call symbols defined in itself or earlier modules:

1. `common.glsl` — constants (`PI`, `TAU`, `INV_PI`), `rot2`, `remap`, `smootherstep`, `cosinePalette`
2. `hash.glsl` — bit-exact integer PCG hashes (`pcg3d`, `pcg4d`, `hash12`, `hash22`, `hash33`, `interleavedGradientNoise`, `r2Sequence`)
3. `noise.glsl` — `valueNoise`/`valueNoiseD`, `gradientNoise`/`gradientNoiseD`, `simplexNoise`/`simplexNoiseD`, `fbm`/`fbmD`/`fbmFiltered`, `ridgedFbm`, `billowFbm`, `domainWarp`, analytic `curl2D`, `voronoi`, `voronoiBorder`, `worley`, `waterCaustic`
4. `pattern.glsl` — box-filtered `checkerFiltered`, `stripesFiltered`, `gridFiltered`, `hexGrid`, `hexEdgeDistance`, `hexTileWeights`, `truchetArcs`, `bayer4x4`, `risoHalftone`
5. `sdf2d.glsl` — 15 exact 2D signed distance primitives
6. `sdf3d.glsl` — 14 verified 3D signed distance primitives
7. `operators.glsl` — smooth min/max/subtract, `sminMat`, chamfer/stairs, round/onion/extrude/revolve/elongate
8. `domain.glsl` — repetition, polar sectors, plane folding, twist + Lipschitz bound `domTwistBound`, bend
9. `raymarch.glsl` — 4-tap tetrahedral `calcNormal`, `raymarch`, `softShadow`, `calcAO`, `sdfThickness`
10. `material.glsl` — `samplePaper`, `paperFiberField`, `beerLambert`, `fresnelDielectric`, GGX/Smith `shadePBR`, `streamlineCylinder`
11. `color.glsl` — exact IEC 61966-2-1 sRGB curves, Oklab/linear transforms, `mixOklab`, `blackbodyColor`
12. `tonemap.glsl` — AgX, AgX Punchy, Khronos PBR Neutral, ACES, `ditherTPDF`, `applyVignette`
13. `debug.glsl` — standard `DEBUG_MODE` field visualizers (`debugDistance`, `debugNormal`, `debugId`, `debugSteps`, `debugMask`)

## Commands

```powershell
# Search building blocks by keyword / @use tag
node programmatic-video/scripts/v2_cli.mjs glsl-search curl noise --compact

# Bundle a shader file with transitive GLSL dependencies
node programmatic-video/scripts/v2_cli.mjs glsl-bundle my_shot.glsl --out my_shot.bundled.glsl

# Static lint + module DAG + doc/code drift + optional glslangValidator compile
node programmatic-video/scripts/v2_cli.mjs glsl-check

# Rebuild assets/lib/glsl-snippets.js & references/glsl-library-index.md from lib/glsl/*.glsl
node programmatic-video/scripts/v2_cli.mjs glsl-build-lib

# Run GPU numerical property tests (128x128 random samples per invariant via headless Chrome CDP)
node programmatic-video/scripts/v2_cli.mjs glsl-test
```

## License & Credits

Released under the MIT License. Architecture and mathematical verification methodology inspired by and adapted from:

- **[gokayfem/shader-skills](https://github.com/gokayfem/shader-skills)** (MIT License) — modular GLSL DAG architecture, `glsl_tools` bundler/linter/drift-check workflow, `DEBUG_MODE` conventions, and GPU numerical property-testing methodology.
- **Inigo Quilez** — exact 2D/3D SDF primitives, box-filtered checker, improved soft shadows, cosine palettes (`iquilezles.org`).
- **Mark Jarzynski & Marc Olano** — PCG3D/PCG4D GPU integer hashes (JCGT 2020).
- **Morten S. Mikkelsen** — Practical Real-Time Hex-Tiling (JCGT 2022).
- **Björn Ottosson** — Oklab perceptual color space (2020).
- **Troy Sobotka / Blender & Khronos Group** — AgX and PBR Neutral tonemapping curves.
- **MERCURY (`hg_sdf`)** — chamfer and stairs SDF operators.
