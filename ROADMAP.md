# CT Studio — Roadmap

Status legend: ✅ done (implemented + tested) · 🚧 in progress · ⬜ not started.
Requirement IDs refer to [REQUIREMENTS.md](REQUIREMENTS.md).

| Stage | Scope | Prio | Status |
|---|---|---|---|
| 0 | Project setup, architecture, documentation | P0 | ✅ |
| 1 | NIfTI / NRRD / DICOM import, basic viewer | P0 | ✅ |
| 2 | MPR, windowing, own HU presets | P0 | ✅ |
| 3 | Segmentations: create, import, edit metadata, colours, templates | P0 | ✅ |
| 4 | Brush, Eraser, Undo/Redo, NIfTI/NRRD export | P0 | ✅ |
| 5 | Smart Brush, Threshold, HU colour mapping, tool presets, research profiles | P1 | 🚧 (Smart Brush HU range done early) |
| 6 | Measurements, statistics, PNG/CSV export, autosave/recovery | P1 | 🚧 (PNG of the active view done early) |
| 7 | Morphology, logical operations, interpolation, region growing, remaining tools | P1 | ⬜ |
| 8 | Segmentation comparison (Dice, IoU, HD, HD95, ASSD, TP/FP/FN) | P1 | ⬜ |
| 9 | 3D volume rendering (vtk.js), 3 MPR + 3D layout | P2 | ⬜ |
| 10 | AI integration (ONNX Runtime Web, local nnU-Net/TotalSegmentator backend), DICOM SEG | P2 | ⬜ |
| — | Case review mode (dataset of image + mask folders) | added | ✅ |

## How P0 is verified

| Check | Command | Result (2026-12-20) |
|---|---|---|
| Type check (strict) | `npm run typecheck` | 0 errors |
| Unit + integration tests | `npm test` | 110 passed (+ opt-in benchmark and real-dataset check skipped) |
| Independent validation (SimpleITK 2.5.5, NiBabel 5.4.2) | `npm run test:sitk` | 11 passed: 8 fixtures read identically to SimpleITK, 115 checks on exports |
| End-to-end (production build, Chromium) | `npm run test:e2e` | 11 passed (incl. desktop server + case folder on disk, reload restore) |
| Desktop executables | `npm run desktop:build -- --linux`, run with `--no-open` | Windows exe and Linux binary (WSL Ubuntu 22.04) serve the app, refuse requests without token / with a foreign Host, quit cleanly |
| Real case dataset, local only (93 adrenal cases) | `CT_STUDIO_DATASET=… npx vitest run src/tests/dataset.local.test.ts`, `… npx playwright test e2e/dataset.local.spec.ts` | 93/93 masks re-saved identically (SimpleITK/NiBabel); browser opened all 93 cases without error, one case in memory at a time; left/right check 89 agree, 4 not decidable |
| Performance 512 × 512 × 1000 | `npm run bench`, `CT_STUDIO_PERF=1 npx playwright test e2e/perf.spec.ts` | see [PERFORMANCE.md](PERFORMANCE.md) |

## Stage 0 — setup ✅

React 19 + TypeScript 7 (native `tsc`) + Vite 8, Tailwind 4, Radix (`radix-ui`), Zustand 5,
Vitest 5, Playwright 1.66, vite-plugin-pwa 2 — versions checked against npm on 2026-12-20, peer
dependencies verified. ADR-001: own WebGL2 slice renderer instead of Cornerstone3D (see
[ARCHITECTURE.md](ARCHITECTURE.md)).

## Stage 1 — import and viewer ✅

* NIfTI-1/2 (`.nii`, `.nii.gz`): sform/qform with qfac, units, `scl_slope/inter`, big endian.
* NRRD (raw/gzip/ascii, any `space`, 4D layered), DICOM Part 10 and raw: implicit/explicit LE,
  explicit BE, deflate, RLE, JPEG Lossless (.57/.70); per-slice rescale, BitsStored masking.
* Series grouping study → series → stack, thumbnails, choose series, several volumes, progress
  bar, cancel, drag & drop of files/folders, directory picker.
* Warnings for non-uniform spacing, missing/duplicate slices, gantry tilt, unsupported syntaxes.
* Tests: geometry (all orientations incl. oblique and left-handed), readers, DICOM assembly with
  shuffled files, rescale, RLE; SimpleITK cross-check of NIfTI/NRRD/DICOM written by ITK/GDCM.

## Stage 2 — MPR and windowing ✅

* Axial / coronal / sagittal in the nearest anatomical orientation (radiological convention),
  orientation markers from the direction matrix, synchronised crosshair, layouts 1/2/3 + maximise,
  zoom/pan/rotate/flip/reset, invert, colour maps, go-to-slice, overlays (slice, IJK, LPS/RAS mm,
  HU, WW/WL, zoom, segmentation).
* Window presets: 11 factory presets, create/edit/duplicate/delete/reorder, favourites, default,
  per-preset shortcuts (Shift+1…9), JSON import/export, factory reset, IndexedDB persistence;
  editor with WW/WL ↔ min/max sync, live preview, cancel restores; histogram with draggable window;
  per-view or synchronised window.

## Stage 3 — segmentations ✅

* Several segmentations per volume (overlapping masks = separate segmentations), up to 255
  classes each; create from template (built-in **Adrenal**: 6 classes with the specified colours),
  duplicate, rename, delete, hide, lock; per-segment colour, opacity, visibility, lock; global
  opacity, outline with thickness, show only active segment.
* Import NIfTI / NRRD / 3D Slicer `.seg.nrrd` (names and colours from Slicer metadata, CT Studio
  NIfTI extension or sidecar JSON); masks on a different grid are resampled (nearest neighbour,
  world space) with a warning.
* Class templates: save, import/export JSON, default template.

## Stage 4 — editing and export ✅

* Brush / Eraser in physical millimetres, 2D disc or 3D sphere, cursor preview, anisotropy,
  overwrite switch, locks, editable area (everywhere / empty / inside a segment), Smart-Brush HU
  range (P1 feature, done early).
* Undo/redo (one stroke = one step), history list with jump, sparse diffs under a memory budget,
  warning before closing with unsaved work.
* Export: `.nii.gz`, `.nii`, `.seg.nrrd`; multi-label / binary per class / selected classes;
  JSON sidecar; ZIP bundling; reference image → NIfTI; NIfTI exports carry identical qform and
  sform. Validated with SimpleITK and NiBabel (geometry, voxels, qform = sform = reference,
  intent code, resampling identity).

## Case review mode ✅ (added 2026-12-20)

* Dataset folder with one sub-folder per case (`image.*` + `mask.*`, natural sort); read-write via
  the File System Access API, read-only fallback (`webkitdirectory`, downloads, review in
  IndexedDB).
* One case in memory at a time; previous volume closed before the next one loads; unsaved-edit
  guard (Save / Discard / Stay).
* Per-label voxel count, volume, centroid and bounding box computed in the worker; crosshair and
  zoom on the mask (or one label).
* Status + comment per case, filters, progress; `ct_studio_review.json` / `.csv`.
* Corrected masks saved as `<case>/mask_corrected.nii.gz` with the image header geometry;
  originals never overwritten.
* Tests: unit (scan, review CSV/JSON, label statistics), e2e on a synthetic dataset in the
  origin-private file system, opt-in local runs on a real dataset (Node + SimpleITK/NiBabel, and a
  browser pass through every case).

## Desktop + work that survives reloads ✅ (added 2026-12-21)

* `desktop/ct-studio.cjs`: local server (127.0.0.1, token, Host check, CSP, atomic writes, recent
  folders) + app window; `scripts/desktop/build.mjs` → `CT Studio.exe` / Linux `ct-studio`.
* In-app file browser (folder / files / save), Save as next to the image, Show files.
* Case mode: folder reopened after a reload or restart (desktop always; browser when the
  permission is still granted), unsaved edits restored automatically, slice / zoom restored.
* Outside case mode: open images and segmentations (with unsaved edits) restored after a reload
  (desktop: re-read from disk; browser: copies kept in this browser, max 6 GB, Settings switch).
* Find centre on the current slice; Case tab with Edit mask; Studies / Volumes hidden in case mode;
  start screen with *Open case folder* first and recent folders; toasts kept off the views.

## ITK-SNAP parity (goal: every ITK-SNAP 4.4 function the user needs, without crashes)

Status: ✅ done · 🚧 partial · ⬜ to do · — not planned (conflicts with offline/local-only).
The order column is the implementation order (most time saved in mask review first).

| Area | ITK-SNAP function | CT Studio | Order |
|---|---|---|---|
| Viewing | 3 orthogonal views, linked crosshair, layouts, maximise | ✅ | |
| Viewing | Zoom / pan, centre on cursor, go to segmentation centre | ✅ (Center X, Find centre G, per segment) | |
| Viewing | Synchronised zoom between views, zoom thumbnail | ⬜ | 8 |
| Viewing | 3D view with label meshes, mesh export (STL/VTK/OBJ) | ⬜ | 7 |
| Viewing | 3D scalpel (cut a label with a plane) | ⬜ | 7 |
| Images | NIfTI, NRRD, DICOM | ✅ | |
| Images | MHA/MHD, Analyze, VTK images | ⬜ | 10 |
| Images | Additional image layers (overlay another phase), layer opacity, tiled/stacked | ⬜ | 8 |
| Images | Multi-component / RGB, 4D time series | ⬜ | 12 |
| Contrast | Window/level, presets, histogram | ✅ | |
| Contrast | Curve editor with control points, auto contrast | ⬜ | 8 |
| Contrast | Colour maps + colour-map editor | 🚧 (colour maps, no editor) | 8 |
| Info | Image information (dims, spacing, origin, direction, value at cursor) | 🚧 (status bar / overlay) | 8 |
| Tools | Reorient, resample, registration (manual / automatic) | ⬜ | 11 |
| Segmentation | Paintbrush round, 2D/3D, intensity range | ✅ | |
| Segmentation | Square brush, isotropic, chase cursor, adaptive (watershed) brush | ⬜ | 6 |
| Segmentation | Polygon tool (vertices, freehand, paste last polygon) | ⬜ | 2 |
| Segmentation | Interpolation of labels between slices | ⬜ | 1 |
| Segmentation | Snake / active contours (thresholding, clustering, classification, bubbles) | ⬜ | 9 |
| Segmentation | Paint-over modes (all / visible / clear / one label) | ✅ (editable area + overwrite) | |
| Segmentation | Several segmentation layers | ✅ | |
| Labels | Label editor: names, colours, opacity, visibility, lock | ✅ | |
| Labels | Relabel / merge / swap labels, smooth labels, fill holes | ⬜ | 5 |
| Labels | Import / export ITK-SNAP label descriptions (.txt) | ✅ | |
| Statistics | Volumes and statistics per label (count, mm³) | 🚧 (case panel) | 3 |
| Statistics | Mean / SD intensity per label, export | ⬜ | 3 |
| Annotation | Rulers (distance), landmarks, text annotations | ⬜ | 4 |
| Workspace | Write ITK-SNAP workspaces (.itksnap) | ✅ | |
| Workspace | Open ITK-SNAP workspaces in CT Studio | ⬜ | 10 |
| Undo / redo, configurable shortcuts | | ✅ | |
| Screenshots | Active view PNG; screenshot series | 🚧 | 8 |
| AI | nnInteractive-style interactive AI segmentation | ⬜ (local ONNX, stage 10) | 13 |
| Cloud | Distributed segmentation service (DSS) | — (no data leaves the computer) | |

Only in CT Studio: case review mode (93 cases, status, comments, review CSV), drafts of unsaved
edits that survive a reload, left/right check of label names, export validated against SimpleITK.

## Next: stage 5 (P1)

Threshold tool, HU colour mapping, segmentation-tool presets and research profiles
(`Adrenal Research`, `Adrenal Adenoma`, `Kidney`, `Body Composition`). Keys P / F / T are
registered when their tools exist.
