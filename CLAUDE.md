# RetroDither

Jo's pixel-conversion tools, part of the research lane for pixel art and RPG Maker 2003
editions of the HD monster packs. Deterministic and non-generative: never use
generative AI here.

## What is here

- [index.html](index.html): **Retro Pixel Lab**, a single-file browser tool (open it
  directly, no build). Palette presets and import, ordered (Bayer 2/4/8) and
  error-diffusion dithering (Floyd–Steinberg, Atkinson, JJN, Sierra Lite, Stucki) with
  two-algorithm mixing, resolution snap, colour adjust, hold to compare, undo/redo.
  For exploring a look by eye. Known defects (not reproducible across browsers,
  error-diffusion bugs, "auto" palettes do not extract, alpha ignored) are listed in
  section 1 of the plan. [README.md](README.md) is its user guide;
  [ASSESSMENT.md](ASSESSMENT.md) is an older improvement review.
- [pixelpipe/](pixelpipe/): the **batch engine prototype** (Python 3.10+, numpy,
  Pillow). Converts a *variant set* (one monster's base, recolours, edits, part swaps
  on one source canvas) with a JSON recipe into indexed PNGs, byte-identical on rerun,
  and checks registration. Module map in [pixelpipe/__init__.py](pixelpipe/__init__.py).
- [recipes/](recipes/): recipe JSON, one per pack line.
  [example-small-monster.json](recipes/example-small-monster.json) is synthetic.
- [docs/pixel-pipeline-plan.md](docs/pixel-pipeline-plan.md): **the design**:
  architecture, recipe format, passes, variant registration, stroke-width scale
  normalisation, RM2K3 constraints, QA, next steps. Read it before changing pixelpipe.
- [scripts/verify_pixelpipe.py](scripts/verify_pixelpipe.py): end-to-end check on a
  synthetic set (writes only to a temp folder it removes).

## Run and verify

```
python -m pip install -r requirements.txt
python -B scripts/verify_pixelpipe.py            # must print ALL PASS
python -B -m pixelpipe run   --recipe recipes/example-small-monster.json --set SET_DIR --out OUT_DIR
python -B -m pixelpipe check --set SET_DIR --out OUT_DIR   # registration gate, exit 1 on failure
```

## Jo's decisions (2026-12-09)

- Two lanes: business (pixel and RM2K3 exports of HD packs as maintenance updates,
  pilot June 2027, rollout September 2027) and research (this toolset). Goals draft:
  BI drive `04 — Reports/2026/2026-12-09_Goals_and_Schedule_Draft.md`.
- Cross-pack rules live in `G:/Meu Drive/Catalog/assets/taxonomy/style-profiles.json`
  under `conventions` (read, don't edit from here):
  - **Variant registration** is a hard requirement: one transform, palette and grid
    offset per variant set; never crop or centre per file; registration gate before release.
  - **Pixel scale** follows tiles (2x2 tiles = small monster; MEMORIA Ooze = 2x2 at 24 px).
    HD scale is judged by eye from a ~7 px Clip Studio stroke and is inconsistent;
    HD packs' main problem is visual grammar and style, not scale.
- A per-pack look must feel hand-tuned and consistent: one locked palette, a chosen
  dither mix, an outline rule and grid snap per pack line, all in the recipe.

Architecture choice (recommendation in the plan, section 2, not yet confirmed by Jo):
the Python CLI is the reference engine; the browser tool becomes the recipe editor
and previewer, with golden parity tests per ported pass.

## Rules for changes

- Every pass must be deterministic (integer or exact-rational maths, fixed tie-breaks,
  no run-time randomness) and registration-safe, or computed once per set. Extend the
  registration gate's footprint when a pass looks at neighbours.
- Recipes reject unknown or unimplemented fields; do not silently ignore them.
- Use synthetic fixtures in the repo. Don't read, copy or write pack files or the
  asset catalog from here; real pack runs output to a folder Jo names.

## Next

See section 11 of the plan: Jo picks the pilot set; then palette build and lock,
majority and line-preserving reduction, outline extraction and stroke measurement,
cleanup passes, contact sheets and the RM2K3 export check.
