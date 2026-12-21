# CT Studio — Architecture

## 1. Overview

```
            ┌──────────────────────────── React UI (features/*, components/*) ────────────────────────────┐
            │  TopBar · LeftPanel (studies, segmentations) · Viewports · RightPanel tabs · StatusBar        │
            └───────────────┬───────────────────────────────────────────────┬───────────────────────────────┘
                            │ Zustand stores (metadata only)                │ pointer / keyboard events
                            ▼                                               ▼
   stores/  studies · viewer · presets · segmentation · tools · history · settings   features/viewer/tools/*
                            │                                               │
                            ▼                                               ▼
   core/  ── registries (Volume, LabelMap: TypedArrays, never in React state)
          ── geometry   (affines, orientation, view mapping, coordinates)
          ── imaging    (NIfTI / NRRD / DICOM readers+writers, histogram, slice extraction)
          ── segmentation (label maps, brush kernels, copy-on-write history diffs, import/resample)
          ── rendering  (WebGL2 slice renderer, colour maps)
          ── storage    (IndexedDB)
                            │
                            ▼
   workers/  imaging.worker.ts — decoding/encoding files, DICOM scanning, histograms, resampling
```

Rules:

* `core/` has **no React imports**. Everything in `core/` is plain TypeScript and is unit-tested in
  Node (Vitest) without a browser.
* Voxel data (image volumes, label maps, history diffs) lives in registries in `core/` and is
  referenced from stores by id. Stores carry metadata and `version` counters that trigger redraws.
* Workers are thin shells around `core/` functions. Large buffers cross the worker boundary as
  transferables (no copy).

## 2. Directory layout

```
src/
├── app/            App shell, top bar, side panels, status bar, drag & drop, PWA update prompt
├── core/
│   ├── geometry/   mat.ts, geometry.ts (ImageGeometry, ijk↔world), orientation.ts, view.ts
│   ├── imaging/    volume.ts, nifti/, nrrd/, dicom/, histogram.ts, slice.ts, registry.ts
│   ├── segmentation/ model.ts, changes.ts (diffs), brush.ts, history.ts, importSeg.ts, loadSeg.ts, exportSeg.ts, templates.ts, registry.ts
│   ├── rendering/  sliceRenderer.ts (WebGL2 + GLSL), colormaps.ts
│   └── storage/    idb.ts
├── features/
│   ├── study-browser/   file/folder/drag-drop import, series list, thumbnails, progress, cancel
│   ├── viewer/          Viewport, layouts, overlays, interaction tools (crosshair, window, pan, zoom, brush)
│   ├── windowing/       preset model + operations, preset manager, preset editor, histogram
│   ├── segmentation/    segmentation list, segment table, templates, display options, brush options
│   ├── history/         history panel
│   ├── export/          export dialog, save
│   └── settings/        configurable shortcuts (keys.ts, useShortcuts.ts), settings dialog
│   (hu-mapping, measurements, statistics, comparison: added in stages 5–8)
├── components/ui/  shadcn/ui-style primitives (Radix based)
├── workers/        imaging.worker.ts + typed RPC client
├── stores/         Zustand stores
├── types/          declarations for untyped dependencies
├── utils/          small helpers (ids, format, download)
└── tests/          synthetic data, SimpleITK integration test, opt-in benchmark
e2e/                Playwright tests
scripts/            SimpleITK / NiBabel validation, benchmarks, icon generation
```

## 3. Data model

### 3.1 World coordinates and geometry

* Internal world space is **LPS** (DICOM / ITK / SimpleITK convention). NIfTI (RAS) is converted
  on read and converted back on write: `x_LPS = −x_RAS`, `y_LPS = −y_RAS`, `z_LPS = z_RAS`.
* `ImageGeometry = { dims, spacing, origin, direction }`; `direction` is a 3×3 matrix whose
  **columns** are the unit LPS directions of the i, j, k index axes (same as SimpleITK
  `GetDirection()`), `origin` is the LPS position of the centre of voxel (0,0,0).
* `ijkToWorld = [direction · diag(spacing) | origin]`; `worldToIjk` is its inverse.
* Voxel memory order: `index = i + nx·(j + ny·k)` (NIfTI, NRRD and DICOM all use this).
* Displayed world coordinates can be shown as LPS or RAS (setting).

### 3.2 Volume

```ts
interface Volume {
  id; name;
  geometry: ImageGeometry;
  data: Int16Array | Float32Array;   // physical values (HU for CT) — rescale already applied
  range: [min, max];
  histogram;                          // computed in the worker at load time
  source: NiftiSource | NrrdSource | DicomSource;  // keeps original header geometry for export
}
```

`Int16Array` is used whenever all rescaled values are integers in the int16 range (typical CT),
otherwise `Float32Array`. 512×512×1000 int16 = 512 MiB.

### 3.3 Segmentations

* A **segmentation** = one `Uint8Array` label map on the reference volume grid + metadata
  (`name, segments[], visible, locked, opacity, outline, outlineThickness, showOnlyActive`).
* Classes inside one segmentation are mutually exclusive (label value = segment id, 1–255).
* Spatially **overlapping** structures are modelled as **separate segmentations** on the same
  volume (e.g. "Organs" and "Lesions"), each rendered as its own layer. This satisfies both
  multi-class label maps and independent binary masks (SEG-07) at 1 byte/voxel per layer.
* Import of a segmentation on a different grid: if the geometry matches (tolerance 1e-3 mm,
  1e-4 direction) the data is used directly; otherwise it is resampled to the reference grid with
  nearest neighbour in world space (handles RAS/LPS flips and axis permutations) and the user is
  warned.

## 4. Rendering

<a id="view-mapping"></a>
### 4.1 View mapping (ITK-SNAP style)

Axial / coronal / sagittal views display slices **in index space**: each view shows the index
plane whose axes best align with the anatomical screen directions. For each index axis the
dominant LPS axis is found (optimal permutation over the 3×3 direction matrix), giving for a view:
`normalAxis`, `uAxis` (screen right), `vAxis` (screen down) and flips. Screen conventions
(radiological):

| View | screen right | screen down | normal |
|---|---|---|---|
| Axial | patient Left | Posterior | S/I |
| Coronal | patient Left | Inferior | A/P |
| Sagittal | Posterior | Inferior | L/R |

Consequences: one screen pixel block = one voxel, so brush edits map exactly to voxels and the
saved mask is exactly what was drawn. Pixel aspect is physical (anisotropic voxels are stretched
correctly). For oblique acquisitions the display is the nearest orthogonal plane (as in ITK-SNAP);
coordinates and HU read-outs always use the exact affine. Free oblique reslicing is a later stage.

### 4.2 WebGL2 slice renderer

* One WebGL2 context per viewport; a full-screen triangle; the fragment shader maps screen
  pixels to slice pixels with a 3×3 matrix (zoom, pan, 90° rotation, flips, physical aspect).
* Image slice: `R32F` texture, `texelFetch` (nearest), window → normalised value → colour map
  LUT (`RGBA8` 256×1), optional inversion.
* Each visible segmentation: an extra pass with an `R8UI` label texture and a 256-entry `RGBA8`
  palette (colour, opacity × global opacity × visibility). Outline mode tests neighbours at
  ±thickness **screen** pixels, so outline width is constant while zooming.
* Slices are extracted from the TypedArray only when the slice index / data version changes;
  label slices are re-extracted only for views whose plane intersects the dirty box of a stroke.
* Crosshair, brush cursor and text overlays are drawn on a 2D canvas / HTML layer above WebGL.

## 5. Segmentation editing and history

* Brush kernels work in index space with physical distances: `d² = Σ (Δindex·spacing)²`, so the
  brush is a true disc/sphere in mm on anisotropic grids. Strokes are interpolated between pointer
  samples (step ≤ ½ min(radius, spacing)).
* Constraints evaluated per voxel: locked segmentation/segment, overwrite switch, editable area,
  optional HU range (Smart Brush, stage 5).
* **History** (HIS-03): before a slice (`k`) of a label map is first written during an operation,
  a copy of that slice is kept (copy-on-write). On commit the touched slices are diffed and stored
  as sparse `(indices: Uint32Array, before: Uint8Array, after: Uint8Array)`. Undo/redo apply the
  diff. One brush stroke = one entry. Entries are evicted oldest-first above a memory budget.

## 6. File I/O

| Format | Read | Write | Notes |
|---|---|---|---|
| NIfTI-1/2 | nifti-reader-js (+ own affine logic) | own NIfTI-1 writer | sform preferred, then qform, then pixdim; seg export copies the source qform/sform verbatim; `intent_code = NIFTI_INTENT_LABEL`; segment metadata also embedded as a JSON NIfTI extension |
| NRRD | own reader | own writer | attached data, raw/gzip/ascii; any `space`; Slicer `Segment{N}_*` keys read/written; 4D layered `.seg.nrrd` split into segmentations |
| DICOM | dicom-parser | — | uncompressed (implicit/explicit LE, explicit BE), deflate, RLE, JPEG Lossless (jpeg-lossless-decoder-js). JPEG 2000 / JPEG-LS / HTJ2K: roadmap (Cornerstone WASM codecs) |
| JSON | — | — | presets, templates, segment sidecars |

Gzip: fflate (synchronous, fast, works in workers and Node).

## 7. Persistence

IndexedDB (idb-keyval, one store per domain) holds window presets, segment templates, tool
settings, keyboard shortcuts and general settings. Image data is never persisted automatically
(autosave is a later, opt-in feature).

## 8. Testing strategy

* **Unit (Vitest, Node)**: matrices, orientation, view mapping, NIfTI/NRRD round trips, DICOM
  series assembly from synthetic DICOM files (shuffled, reversed, rescaled, signed/unsigned, RLE),
  brush kernels on anisotropic grids, history diffs, preset operations, segmentation resampling.
* **Independent validation (SimpleITK + NiBabel)**: `scripts/sitk/` generates fixtures with
  SimpleITK (axial, flipped, oblique, sagittal-acquired, anisotropic; NIfTI, NRRD, DICOM series),
  the TypeScript pipeline imports them, checks geometry and probe values, paints a sphere at a
  known world point and exports NIfTI/NRRD; Python then checks geometry identity and the sphere
  centroid with SimpleITK and the affine with NiBabel.
* **End-to-end (Playwright, Chromium)**: load a synthetic volume through the real UI, read HU,
  paint, undo/redo, export and parse the downloaded file.

## 9. Architecture decision records

<a id="adr-001"></a>
### ADR-001 — Own WebGL2 slice renderer instead of Cornerstone3D (2026-12-20)

**Context.** The specification prefers Cornerstone3D (current: 5.29.x), vtk.js and the Cornerstone
DICOM image loader. The core of the P0 scope is 2D MPR viewing and voxel-exact manual
segmentation whose exported masks must match the source image geometry bit-for-bit.

**Decision.** 2D viewing and segmentation use an own, small WebGL2 renderer over our own
`Volume`/label map model. From the Cornerstone ecosystem we use `dicom-parser` (DICOM parsing)
and, later, its WASM codecs for compressed transfer syntaxes. vtk.js is reserved for the 3D view
(stage 9), where it is the right tool.

**Reasons.**
1. *Geometry ownership and testability.* Every step from file bytes to exported mask is plain
   TypeScript that runs in Node and is validated against SimpleITK. Cornerstone volumes carry their
   own internal representation (NIfTI is re-oriented on load), so proving export alignment would
   mean testing through a WebGL-dependent stack.
2. *Exact voxel editing.* Index-space display ([4.1](#view-mapping)) guarantees 1:1 voxel edits;
   label maps are plain `Uint8Array`s we control (diff-based history, HU-constrained brush, layered
   overlapping masks, outline rendering).
3. *Offline/PWA simplicity.* No codec worker/WASM bundling problems in the P0 path; smaller bundle.
4. *API stability.* Cornerstone3D has had breaking major releases yearly (v2 → v5 in ~2 years).

**Consequences.** We implement MPR, crosshair, windowing and brush ourselves (done in P0).
Free oblique reslicing and 3D need more work later (vtk.js for 3D). Compressed DICOM support beyond
RLE/JPEG Lossless needs the codec packages (roadmap).

### ADR-002 — LPS internal world space
SimpleITK/ITK/DICOM use LPS; validation compares numbers directly. NIfTI conversion happens only
at the file boundary.

### ADR-003 — One Uint8 label map per segmentation
≤255 classes per segmentation; overlap through multiple segmentations. Memory: 1 byte/voxel per
layer (256 MiB for 512×512×1000).

### ADR-004 — Copy-on-write slice history
Constant-time bookkeeping during a stroke, sparse diffs at rest, no full-volume snapshots.

## 10. Extension points (stage 10+)

* `core/segmentation` accepts label maps from any producer → AI results (ONNX Runtime Web in a
  worker, or an optional local nnU-Net/TotalSegmentator HTTP backend on `localhost`) arrive as a
  new segmentation, editable with the same tools and undoable.
* Volumes are independent objects with their own geometry → multi-phase studies and registration
  results can be loaded side by side; a `Transform` field can be added to `Volume` without
  changing readers/writers.
* Radiomics: statistics module will expose `(volume, labelmap, segmentId)` iterators that a feature
  extractor can reuse.
