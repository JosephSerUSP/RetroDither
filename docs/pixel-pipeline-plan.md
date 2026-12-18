# Pixel pipeline plan: HD monsters to pixel art and RPG Maker 2003

Status: design plus a working prototype (`pixelpipe/`), 2026-12-09.
Owner of judgement: Jo. Never generative: every step is a fixed, inspectable algorithm.

This lane serves maintenance goal 4 in the 2026-12-09 goals draft (BI drive,
`04 — Reports/2026/2026-12-09_Goals_and_Schedule_Draft.md`): pixel and RM2K3
editions of the HD monster packs. Milestones there: first batch recipe on a test
sprite (March 2027), export pilot on one HD pack (June 2027), rollout (September 2027).
The cross-pack rules are in `G:/Meu Drive/Catalog/assets/taxonomy/style-profiles.json`
under `conventions` (variant registration, pixel scale, HD scale).

## 1. What exists

`index.html` (Retro Pixel Lab) is a single-file browser tool: palette presets and
"auto" palettes, six dither kernels plus Bayer 2/4/8, two-algorithm mixing,
horizontal resolution with snap, contrast/brightness/saturation, hold to compare.
It is good for exploring a look by eye. It is not a production path, for reasons
that matter to this plan:

- **Not reproducible.** Downscaling uses canvas `drawImage` with
  `imageSmoothingQuality = 'high'`, whose filter is browser- and GPU-dependent.
  The same settings give different pixels in Chrome and Firefox.
- **Error diffusion defects.** Errors are written into a `Uint8ClampedArray`, so
  they are clamped and rounded per neighbour. `_distribute` does not stop at row
  ends (an error at x = 0 with dx = −1 lands on the previous row's last pixel) and
  skips index 0. In mixing, the mix factor is passed to strategies that ignore it,
  so two diffusion kernels both receive the full error (error doubles).
- **"Auto" palettes do not extract.** `auto8/16/32` return fixed CGA/EGA/VGA
  subsets, not colours from the image.
- **Alpha is ignored.** Transparent pixels are dithered like opaque ones.
- **One image at a time**, framed per image: no notion of a variant set.

These should be fixed in the browser tool as well, but the batch path below does
not depend on them.

## 2. Architecture

**Recommendation: a separate Python CLI is the reference engine; the browser tool
becomes the recipe editor and previewer.**

| | Shared JS core (browser + Node) | Separate Python CLI (chosen) |
|---|---|---|
| One implementation of each pass | yes | no: the browser previews approximately until a pass is ported |
| Byte-identical output | needs care: no canvas resampling, integer math, a hand-written PNG writer | same care, but numpy integer arrays make it natural |
| Analysis passes (distance transform, connected components, morphology, skeletons) | hand-written in JS | numpy + scipy.ndimage already installed |
| Fits Jo's tooling (catalog.py, itch-bridge, Agent Hub scripts) | no | yes, the catalog can call it |
| Scale (whole packs, hundreds of variants) | fine in Node | fine |

The deciding factors are the analysis passes this plan needs (stroke-width
measurement, outline extraction, orphan and cluster cleanup are all
morphology) and determinism: integer numpy is easy to make bit-exact, and
the check scripts live next to the engine. The cost is duplicated logic for
preview. Mitigation:

1. The browser tool gains **Export recipe / Import recipe** (the JSON below) so
   Jo tunes a look by eye and hands the exact settings to the CLI.
2. Each pass ported to JS gets a **golden parity test**: the CLI writes a small
   fixture output, and the JS port must reproduce the same index array. Until a
   pass has parity, the UI labels its preview "approximate".
3. A later option is to run the Python engine behind a local preview server
   (or Pyodide) so the UI shows true output; not needed for the pilot.

## 3. Inputs and units of work

- **Variant set** = one monster's members in one output: base, recolours, edits,
  evolutions, part swaps. It is the unit of work: one folder of PNGs (or a set
  manifest listing them) on **one source canvas**. Members with different canvas
  sizes are rejected: the fix is in the sources, never per-file cropping or padding.
- **Pack line** = a family of sets that share a look. One recipe per pack line.
- Sources should be the HD re-renders (clean line art, flat-ish colour) once the
  re-render pilot exists; the old HD files work but need the scale normalisation
  in section 6.

## 4. Recipe format

One JSON file per pack line, versioned. Every value that changes output lives in
it; nothing is read from the environment. The output manifest embeds the recipe
and its SHA-256 (canonical JSON, `_doc` excluded). Prototype-implemented fields
are marked ✔; the rest are the planned shape.

```json
{
  "_doc": "Free text. Ignored by the hash.",
  "recipe_version": 1,                                     // ✔
  "name": "sc-pixel-arcane",                               // ✔
  "target": {                                              // ✔
    "tile_px": 24, "tiles": [2, 2],                        // ✔ output canvas = 48x48
    "anchor": "bottom-center", "margin_px": 1,             // ✔ (also "center")
    "size_class_tiles": {"small": [2,2], "medium": [3,3], "large": [4,4], "boss": [6,5]}
  },
  "scale": {
    "mode": "fit_set_bbox",                                // ✔ or "fixed" ✔, or "stroke_normalised"
    "source_px_per_output_px": 3.625,                      // ✔ for "fixed"
    "stroke": {"target_output_px": 1, "measure": "median_dt_ridge", "clamp": [0.8, 1.25]}
  },
  "alpha_threshold": 128,                                  // ✔
  "palette": {
    "transparent_index": 0,                                // ✔ (must be 0 in the prototype)
    "colors": ["#FF00FF", "#14101C", "..."],               // ✔ locked palette, ≤ 256 entries
    "build": {"method": "median_cut_oklab", "count": 32, "from": "pack", "lock_file": "arcane.pal.json"}
  },
  "color_distance": "redmean",                             // ✔ or "euclidean"; planned "oklab"
  "pre": {"contrast": 0, "brightness": 0, "saturation": 100},
  "dither": {
    "algorithms": [{"type": "bayer4", "weight": 0.7},      // ✔ ordered types: none, bayer2/4/8
                   {"type": "bayer2", "weight": 0.3}],
    "amount": 0.5,                                         // ✔ 0..1 (peak-to-peak 64 levels at 1)
    "regions": {"outline": 0, "flat": 0.3, "gradient": 0.6}
  },
  "outline": {"mode": "extract", "width_px": 1, "colour": "darkest_ramp", "sel_out": true, "inner_lines": "keep_if_ge_0.6px"},
  "grid_snap": {"line_cleanup": true, "pixel_perfect_lines": true},
  "cleanup": [
    {"pass": "orphans", "max_cluster": 1, "except": ["eye", "highlight"]},
    {"pass": "jaggies", "patterns": "pixel_perfect"},
    {"pass": "cluster_smooth", "min_cluster": 3}
  ],
  "passes": ["palette_dither"],                            // ✔ order of passes
  "export": {"rm2k3": true, "scales": [1], "contact_sheet": [1, 2, 3, 4, 5]}
}
```

**Determinism rules** (enforced in the prototype, kept for every new pass):
integer or exact-rational arithmetic in anything that decides a pixel; ties broken
by lowest index; members in sorted name order; no randomness (any "noise" is a
fixed table such as Bayer or a committed blue-noise tile); PNGs written by the
engine's own writer (fixed chunks, filter 0, zlib level 9). The manifest records
both the PNG SHA-256 (depends on the zlib build) and a pixel hash over the index
array and palette (does not).

## 5. Passes

Order: **frame → pre-adjust → resample → outline → palette + dither → grid snap
→ cleanup → export**. Each pass is a pure function `(image or index array,
recipe, set context) → same`. "Set context" is anything computed once per
variant set (section 7).

### 5.1 Framing and resampling ✔
Union alpha bounding box over **all members**, one scale (fit, fixed or
stroke-normalised), one integer grid offset, anchor bottom-centre so battlers
share a ground line. Area (box-coverage) resampling with exact rational overlaps
quantised once to integer weights; premultiplied alpha. Every output pixel depends
only on its source footprint, which is what makes registration provable.

Content-aware options, each set-level:
- **Integer pre-reduction**: when the scale allows, resample to an exact multiple
  of the target first (for example 4x), run line-aware steps there, then box-reduce.
- **Line-preserving reduction**: thin dark lines vanish under area averaging. Use a
  rank or min filter on a line mask (from the outline pass) inside each footprint
  so a line that covers ≥ a threshold of the footprint survives as a full pixel.
  Footprint-local, so registration-safe.
- **Majority/mode downsampling** for flat-colour regions (avoids muddy blends on
  borders, the fringe visible around the prototype's eye): pick the most covered
  source colour cluster in the footprint. Footprint-local.
- Not planned: seam carving or per-image warps; they move content and break
  registration.

### 5.2 Palette building and locking
Build once per **pack line** from all members of all sets (or a curated subset),
then lock it into the recipe (`colors`) or a referenced `.pal.json`. Methods:
median cut or k-means in OKLab with fixed initialisation (sorted seeds, fixed
iteration count, so it is deterministic), then **ramp organisation**: group colours
into hue ramps, sort by lightness, let Jo edit. Index 0 is reserved for
transparency. A locked palette never changes between runs; changing it is a
recipe change with a new hash. Per-image palettes are not allowed: they break
both pack consistency and recolour variants.

### 5.3 Dither mixing ✔ (ordered only)
Ordered (Bayer) offsets anchored to the output canvas origin, mixed by weight into
one integer table, scaled by `amount`. Per-pixel and position-locked, so
registration-safe. Planned:
- **Region masks**: no dither on outlines, little on flat regions, more on
  gradients (gradient magnitude computed per member is fine: it is footprint-local).
- **Blue-noise tile** (committed file, not generated at run time).
- **Error diffusion** (Floyd–Steinberg, Atkinson, JJN, Sierra Lite, Stucki) is *not
  registration-safe* as is: error from a recoloured area flows into shared areas.
  Safe variant: diffuse only inside the per-set **differing mask** plus a
  stop-band, or diffuse within connected regions of one source colour with error
  reset at region borders, and prove it with the registration gate. Also fix the
  browser defects listed in section 1 when porting.

### 5.4 Outline extraction
Line art is the HD packs' strongest signal. Detect dark line pixels in the source
(luma below a set threshold and local contrast), measure them (section 6), and
redraw outlines at output scale as a clean 1 px line: outer silhouette from the
binarised alpha (`alpha ≥ threshold`, one-pixel morphological border), inner lines
kept where the scaled source line is at least a set fraction of an output pixel.
Options: single dark outline colour, or **sel-out** (outline takes the darkest
ramp colour of the region it bounds). All decisions are per pixel on the
registered grid; a silhouette border depends on neighbours, so the registration
check's footprint must grow by the structuring element (1 px) for this pass.

### 5.5 Pixel-grid snap
Snapping the *content* to the grid, not the canvas: after reduction, enforce
pixel-perfect lines (no L-corners doubling a diagonal), uniform stair steps on
slopes (1-1-1 or 2-2-2, not 2-1-3), and one-pixel-wide outlines. Pattern-based
rewrites on 3x3 windows, applied in fixed raster order with a fixed rule priority.

### 5.6 Non-generative cleanup
- **Orphans**: single pixels whose 8 neighbours are all one other colour → take
  that colour, except protected classes (eyes, highlights, from a small colour list
  or mask in the recipe).
- **Jaggies**: the pixel-perfect line patterns above, plus removing single-pixel
  notches in silhouettes.
- **Cluster smoothing**: connected components per colour below `min_cluster` merge
  into the most-bordering neighbour colour; deterministic order by component
  label then lowest index.
All are local rewrites. Registration safety: a rewrite at a pixel depends on a
window of neighbours; if every pixel in the window is shared, the rewrite is the
same in every member. The check enlarges footprints by the window radius times
the number of iterations; a pass with unbounded reach (global flood fills) must be
computed once per set on a reference member and applied as a fixed mask.

### 5.7 Export
- Pixel edition: indexed PNG at 1x plus optional integer upscales (nearest only).
- RM2K3 (section 8).
- Contact sheets (section 9).

## 6. Scale: tile scale and stroke-width normalisation

Pixel output follows a **tile scale**: 2x2 tiles reads as a small monster;
MEMORIA's Ooze is 2x2 tiles at 24 px (48x48). The recipe sets `tile_px` and the
monster's size class (tiles), so all smalls in a pack line share one canvas.

HD sources were scaled by eye from a ~7 px Clip Studio brush (a setting, not a
measured width), and the old packs drift. Two monsters of the same size class
can therefore reduce to visibly different line weights and detail density.
Proposal: **measure stroke width and normalise scale per set before reduction.**

Method (scipy.ndimage, deterministic):
1. Line mask: dark pixels (luma < T, from the recipe) inside the alpha.
2. Euclidean distance transform of the mask; the local maxima along the medial
   axis (skeleton ridge) give half-widths. Stroke width = 2 × median ridge value
   (median resists blobs and fills).
3. Pack reference width W_ref = median of set widths (or a chosen gold-standard
   monster). Per-set correction c = W_ref / W_set, clamped (for example 0.8–1.25),
   applied to the set scale. One value per set, so registration holds.
4. Report the measured widths per set in the manifest and a pack histogram; a set
   outside the clamp is flagged for Jo rather than silently forced.

Caveats to test on real packs: anti-aliased line edges (threshold choice), hatching
and texture strokes that are not outlines, and monsters drawn with deliberately
heavier line art. For pixel output the goal is that the *output* outline lands
near 1 px, so `scale.stroke.target_output_px` can set the scale directly:
`s = target_output_px / W_set`, then fit to the size-class canvas and warn if the
monster no longer fits. Since HD packs' main problem is visual grammar and style,
not scale, this is a consistency aid for pixel output, not a fix for the HD art.

## 7. Variant registration (hard requirement)

Variants of one monster in the same output must match positions perfectly so
developers can morph between them or mix and match parts.

Rules:
- Batch by variant set. One transform (scale, grid offset, anchor), one palette,
  one dither table, one recipe for every member.
- Never crop, trim or centre per file. The set's union bbox decides framing.
- Every adaptive step (stroke width, palette, thresholds, region masks with global
  reach) is computed **once per set** from all members, or is **footprint-local**
  so identical inputs give identical outputs at the same position.
- Recolour variants are converted against the same locked palette, so a red
  recolour uses the red ramp of the same palette, not a palette of its own.

**Registration gate** (`python -m pixelpipe check`, a release gate):
1. Same canvas for every output, equal to the manifest's canvas.
2. One transform and recipe for the set, and the recorded transform equals the
   one recomputed from all current sources (catches per-file framing).
3. For every pair of members: every output pixel whose source footprint is
   identical in both sources has the same palette index in both outputs. The
   footprint comes from the converter's own resampling weights, enlarged by each
   later pass's neighbourhood radius once those passes exist.
The report lists, per pair, shared, differing and mismatched pixels.

## 8. RPG Maker 2003 constraints

- **Paletted images**: 8-bit indexed PNG (or BMP), at most 256 colours. The
  transparent colour is **palette index 0**; RM2K3 keys transparency off index 0,
  not alpha, so its RGB must not be used for any visible pixel (use a magenta that
  is not in the art). No partial alpha: the pipeline binarises alpha before
  quantising.
- **One palette per image**; for a pack, share one palette across all battlers of
  a line so recolours and edits stay consistent.
- **Battler sizes**: RM2K3 monster battlers (`Monster` folder) are single images
  with no fixed size; the 320x240 screen is the practical bound, and stock
  monsters range from roughly 32x32 to about 160x120 for bosses. Suggested size
  classes on a 24 px tile: small 48x48 (2x2), medium 72x72 (3x3), large 96x96
  (4x4), boss up to 144x120 (6x5). Confirm against the RM2K3 version Jo targets
  and the stock RTP sizes before the June pilot; the recipe makes these values
  data, not code.
- Export check: verify colour count ≤ 256, index 0 unused by visible pixels and
  marked transparent, mode P, no alpha channel beyond the tRNS entry.

## 9. QA

Per set and per pack line:
1. **Registration gate** (section 7).
2. **Determinism**: run twice, compare PNG bytes and pixel hashes.
3. **Contact sheets**: for each set, a sheet with the HD source (downscaled for
   view), then the pixel output at 1x, 2x, 3x, 4x and 5x (nearest), members side by
   side on a neutral checker, plus a **difference overlay** (shared pixels grey,
   differing pixels coloured) to see registration at a glance. A pack sheet puts all
   smalls at 1x and 3x in one grid to judge consistency of line weight and palette.
4. **Palette audit**: colours used per set, unused palette entries, colour count.
5. **Stroke report**: measured source widths and the per-set correction.
6. Jo's eye: the sheets are the review surface; recipe changes are the only fix.

## 10. Prototype (done, 2026-12-09)

`pixelpipe/` (Python 3.10+, numpy, Pillow): batch CLI with `run` and `check`,
set-wide framing and exact area resampling, the `palette_dither` pass (locked
palette, redmean or Euclidean distance, mixed ordered dither), a deterministic
indexed-PNG writer with index 0 transparent, an output manifest and the
registration gate. `scripts/verify_pixelpipe.py` draws a synthetic three-member
set (base, recolour, part swap that extends the bbox) and checks determinism, the
gate, two negative cases (1 px shift; per-file framing) and the output format.

Visible limits on the synthetic set: colour fringes where two flat colours meet
inside one footprint (fixed by majority downsampling, 5.1) and a stray outline stub
(fixed by orphan cleanup, 5.6).

## 11. Next steps

1. Jo picks the pilot pack and one test monster set (March 2027 milestone: first
   batch recipe on a test sprite).
2. Palette build + lock pass (OKLab median cut, ramp sort, lock file).
3. Majority downsampling and line-preserving reduction.
4. Outline extraction and stroke-width measurement with a per-pack report.
5. Cleanup passes with footprint growth in the registration gate.
6. Contact sheet and RM2K3 export check.
7. Browser: export/import recipe, fix the error-diffusion defects, then parity
   tests per ported pass.
