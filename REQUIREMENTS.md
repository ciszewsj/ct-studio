# CT Studio — Requirements

CT Studio is a local, browser-based workstation for viewing, analysing and manually segmenting
computed tomography (CT) volumes. It is a **research tool**. It is **not** a medical device and
must not be used for clinical diagnosis.

This file is the English, numbered version of the original specification (Polish, 2026-12-20).
Every requirement has an ID, a priority and the implementation stage it belongs to
(see [ROADMAP.md](ROADMAP.md)). Status of each item is tracked in the roadmap, not here.

Priorities: **P0** — needed for the first usable release; **P1** — research workflow;
**P2** — 3D and AI.

---

## 1. Global constraints

| ID | Requirement | Prio |
|---|---|---|
| GEN-01 | Runs entirely in the browser on the user's machine. No backend, no login. | P0 |
| GEN-02 | Works offline. No runtime CDN; every dependency is bundled. | P0 |
| GEN-03 | Medical data never leaves the computer (no network requests carrying image data). | P0 |
| GEN-04 | Handles large CT studies (target 512 × 512 × 1000 voxels). | P0 |
| GEN-05 | English user interface. | P0 |
| GEN-06 | Professional dark UI in the spirit of 3D Slicer / ITK-SNAP / OHIF. | P0 |
| GEN-07 | Installable as a PWA. | P0 |
| GEN-08 | Modular architecture; image processing separated from UI components. | P0 |
| GEN-09 | No mock features: every visible button/menu item is implemented. | P0 |
| GEN-10 | The UI states it is for research use only. | P0 |

## 2. Technology

| ID | Requirement | Prio |
|---|---|---|
| TEC-01 | React + TypeScript, Vite build. | P0 |
| TEC-02 | Zustand for UI state; voxel arrays are kept **outside** React state. | P0 |
| TEC-03 | Tailwind CSS + shadcn/ui-style components (Radix primitives), Lucide icons. | P0 |
| TEC-04 | IndexedDB for local settings and presets. | P0 |
| TEC-05 | Web Workers for expensive computation (file decoding, histograms, volume-wide ops). | P0 |
| TEC-06 | WebGL2 for slice rendering. | P0 |
| TEC-07 | Vitest (unit/integration) + Playwright (end-to-end). | P0 |
| TEC-08 | Library versions verified for compatibility; current stable releases. | P0 |

The original specification lists Cornerstone3D / vtk.js as *preferred*. The decision on how they
are used is recorded in [ARCHITECTURE.md → ADR-001](ARCHITECTURE.md#adr-001).

## 3. Data import

| ID | Requirement | Prio | Stage |
|---|---|---|---|
| IMP-01 | DICOM files (`.dcm` and files without extension). | P0 | 1 |
| IMP-02 | NIfTI `.nii` / `.nii.gz` volumes. | P0 | 1 |
| IMP-03 | NRRD `.nrrd` volumes (attached data, raw/gzip). | P0 | 1 |
| IMP-04 | NIfTI segmentations. | P0 | 3 |
| IMP-05 | NRRD segmentations, including 3D Slicer `.seg.nrrd` metadata. | P0 | 3 |
| IMP-06 | DICOM SEG. | P2 | later |
| IMP-07 | Open a single file / several files. | P0 | 1 |
| IMP-08 | Open a whole DICOM directory (recursive). | P0 | 1 |
| IMP-09 | Drag and drop of files and folders. | P0 | 1 |
| IMP-10 | Automatic series detection, grouping by StudyInstanceUID and SeriesInstanceUID. | P0 | 1 |
| IMP-11 | User chooses which series to load. | P0 | 1 |
| IMP-12 | Series thumbnails. | P0 | 1 |
| IMP-13 | Several studies/volumes open at the same time. | P0 | 1 |
| IMP-14 | Loading progress bar. | P0 | 1 |
| IMP-15 | Loading can be cancelled. | P0 | 1 |

### 3.1 Geometry and intensity correctness

| ID | Requirement | Prio |
|---|---|---|
| GEO-01 | Preserve pixel spacing, slice spacing, origin, direction matrix and native resolution. | P0 |
| GEO-02 | NIfTI: honour sform/qform (incl. qfac), spatial units and `scl_slope`/`scl_inter`. | P0 |
| GEO-03 | DICOM: geometry from ImagePositionPatient / ImageOrientationPatient of every slice; slices sorted along the slice normal; non-uniform spacing and gantry tilt are detected and reported. | P0 |
| GEO-04 | DICOM: HU = stored value × RescaleSlope + RescaleIntercept, applied per slice; BitsStored / PixelRepresentation honoured. | P0 |
| GEO-05 | Anatomical orientation labels are derived from the direction matrix. | P0 |
| GEO-06 | Exported segmentations have exactly the geometry of the reference image. | P0 |
| GEO-07 | Correctness is proven with synthetic data of known geometry and intensities: round-trip tests and independent validation with SimpleITK (and NiBabel). | P0 |

## 4. Viewer

| ID | Requirement | Prio | Stage |
|---|---|---|---|
| VIE-01 | Axial, sagittal and coronal views. | P0 | 1–2 |
| VIE-02 | 3D volume rendering view. | P2 | 9 |
| VIE-03 | Layouts: 1 view, 2 views, 3 MPR views, maximise a single view. | P0 | 2 |
| VIE-04 | Layout 3 MPR + 3D. | P2 | 9 |
| VIE-05 | Slice change with mouse wheel. | P0 | 1 |
| VIE-06 | Zoom, pan. | P0 | 1 |
| VIE-07 | View rotation (90° steps) and flips. | P0 | 2 |
| VIE-08 | Oblique (free-angle) reslicing. | P2 | later |
| VIE-09 | Synchronised slices and crosshair across views. | P0 | 2 |
| VIE-10 | Reset view; invert grayscale; go to slice number. | P0 | 2 |
| VIE-11 | Overlay: slice n / N, voxel IJK, world coordinates (mm), HU under cursor, WW/WL, zoom, orientation markers, active segmentation name. | P0 | 1–3 |

## 5. Windowing presets (key feature)

| ID | Requirement | Prio | Stage |
|---|---|---|---|
| WIN-01 | Factory presets: Soft Tissue 40/400, Abdomen 50/350, Liver 60/150, Adrenal 40/200, Kidney 50/300, Lung −600/1500, Bone 500/2000, Brain 40/80, Fat −100/200, Muscle 50/250, Full Range (auto min/max). | P0 | 2 |
| WIN-02 | Create, edit, duplicate, delete, reorder presets. | P0 | 2 |
| WIN-03 | Favourites; default preset; keyboard shortcut per preset. | P0 | 2 |
| WIN-04 | Export / import presets as JSON; restore factory presets. | P0 | 2 |
| WIN-05 | Presets persist locally (IndexedDB) across restarts. | P0 | 2 |
| WIN-06 | Editor with WW/WL **and** min/max HU, kept in sync: WW = max − min, WL = (max + min)/2. | P0 | 2 |
| WIN-07 | Sliders with numeric input; live preview; cancel restores the previous window. | P0 | 2 |
| WIN-08 | Intensity histogram with the window range marked on it. | P0 | 2 |
| WIN-09 | Independent window per view, or synchronised across all views. | P0 | 2 |
| WIN-10 | Preset model: `id, name, windowWidth, windowLevel, colorMap, inverted, shortcut?, favorite, isDefault` (+ `auto` for Full Range). | P0 | 2 |

## 6. HU colour mapping

| ID | Requirement | Prio | Stage |
|---|---|---|---|
| HUM-01 | Any number of HU ranges, each with name, min, max, colour, opacity, visibility, priority. | P1 | 5 |
| HUM-02 | Optional colour gradient within a range. | P1 | 5 |
| HUM-03 | Range sets saved as presets. Demo set: Air, Fat, Water-like, Soft tissue, High density, Very high density. | P1 | 5 |
| HUM-04 | Pure visualisation: never modifies the image or segmentations; not anatomical recognition. | P1 | 5 |

## 7. Segmentations

| ID | Requirement | Prio | Stage |
|---|---|---|---|
| SEG-01 | Create empty segmentation; import; edit. | P0 | 3 |
| SEG-02 | Several independent segmentations per volume. | P0 | 3 |
| SEG-03 | Duplicate, rename, delete, hide, lock, export a segmentation. | P0 | 3–4 |
| SEG-04 | Multiple classes (segments) per segmentation; segment model `id, name, color, opacity, visible, locked`. | P0 | 3 |
| SEG-05 | Per-segment colour and opacity; global opacity; outline-only display with thickness; show only selected segment. | P0 | 3 |
| SEG-06 | Save / import class templates (names + colours). Built-in "Adrenal" template (Left/Right adrenal gland, Left/Right adrenal lesion, Left/Right kidney). | P0 | 3 |
| SEG-07 | Multi-class label maps **and** independent, spatially overlapping binary masks. | P0 | 3 |

## 8. Segmentation tools

| ID | Requirement | Prio | Stage |
|---|---|---|---|
| TOO-01 | Brush and Eraser. | P0 | 4 |
| TOO-02 | Brush size in mm; 2D disc or 3D sphere; size preview under cursor; voxel anisotropy respected. | P0 | 4 |
| TOO-03 | Overwrite-other-classes switch; locked segments protected; editable area (everywhere / inside a segment / empty voxels only). | P0 | 4 |
| TOO-04 | Smart Brush: edits only voxels inside an HU range; saved as tool preset. | P1 | 5 |
| TOO-05 | Polygon, Freehand, Rectangle, Ellipse, Fill, Scissors, Pipette. | P1 | 5–7 |
| TOO-06 | HU threshold: slice / volume / ROI / inside mask; add, subtract, replace; preview; from an HU colour range. | P1 | 5 |
| TOO-07 | Region growing. | P1 | 7 |
| TOO-08 | Morphology (erode, dilate, open, close, fill holes, remove islands, largest component, smoothing), 2D and 3D. | P1 | 7 |
| TOO-09 | Interpolation between slices. | P1 | 7 |
| TOO-10 | Logical ops: union, intersection, subtraction, XOR (e.g. adrenal parenchyma = gland − lesion). | P1 | 7 |

## 9. History

| ID | Requirement | Prio | Stage |
|---|---|---|---|
| HIS-01 | Undo / redo; one brush stroke = one undo step. | P0 | 4 |
| HIS-02 | History list of operations; jump to any state. | P0 | 4 |
| HIS-03 | History stores voxel differences (not full copies) under a memory budget. | P0 | 4 |
| HIS-04 | Warning before closing with unsaved changes. | P0 | 4 |
| HIS-05 | Optional local autosave and project recovery. | P1 | 6 |

## 10. Measurements and statistics

| ID | Requirement | Prio | Stage |
|---|---|---|---|
| MEA-01 | Distance (mm), angle, area, rectangle/ellipse/polygon ROI, HU probe. | P1 | 6 |
| MEA-02 | Per-segment statistics: voxel count, volume mm³/cm³, cross-section area, mean, median, SD, min, max, P5/P25/P75/P95, histogram; CSV/JSON export. | P1 | 6 |
| MEA-03 | Segmentation comparison: Dice, IoU, Hausdorff, HD95, ASSD, volume difference (mm, geometry-aware); TP/FP/FN overlay. | P1 | 8 |

## 11. Export

| ID | Requirement | Prio | Stage |
|---|---|---|---|
| EXP-01 | Segmentation to NIfTI `.nii.gz` and `.nii`. | P0 | 4 |
| EXP-02 | Segmentation to NRRD (3D Slicer compatible `.seg.nrrd`). | P0 | 4 |
| EXP-03 | All classes in one file / one binary mask per class / selected classes only. | P0 | 4 |
| EXP-04 | Original geometry and class IDs preserved; names, colours, opacity in a JSON sidecar. | P0 | 4 |
| EXP-05 | Reference image export to NIfTI (DICOM → NIfTI with identical geometry to the mask). | P0 | 4 |
| EXP-06 | Masks usable in Python: SimpleITK, NiBabel, PyRadiomics, nnU-Net. | P0 | 4 |
| EXP-07 | PNG of current slice, with or without overlay. | P1 | 6 |
| EXP-08 | Statistics CSV, configuration JSON, project ZIP. | P1 | 6 |

## 12. User interface

| ID | Requirement | Prio |
|---|---|---|
| UI-01 | Top bar: Open, Import segmentation, Save, Export, Undo/Redo, Layout, Window presets, Settings. | P0 |
| UI-02 | Left panel: studies, series, volumes, segmentations, segment list with colours and visibility. | P0 |
| UI-03 | Centre: maximal viewing area with MPR views and overlays. | P0 |
| UI-04 | Right panel tabs: Display, Segmentation, History (P0); HU Mapping, Measurements, Statistics (P1, added when implemented). | P0 |
| UI-05 | Status bar: cursor position, HU, active segment, brush size, slice, memory use. | P0 |
| UI-06 | Collapsible, resizable side panels. | P0 |

## 13. Keyboard shortcuts (all configurable)

| Key | Action | Stage |
|---|---|---|
| B / E | Brush / Eraser | 4 |
| W | Windowing tool | 2 |
| C | Crosshair tool / toggle | 2 |
| H | Hide/show segmentations | 3 |
| R | Reset view | 2 |
| Space | Maximise view | 2 |
| Ctrl+Z / Ctrl+Y | Undo / Redo | 4 |
| Ctrl+S | Save | 4 |
| [ / ] | Brush size | 4 |
| 1–9 | Select segment | 3 |
| Shift+1–9 | Window presets | 2 |
| P / F / T | Polygon / Fill / Threshold | 5 (registered only when the tool exists) |

## 14. Performance

| ID | Requirement | Prio |
|---|---|---|
| PER-01 | 512 × 512 × 1000 volumes; smooth slice scrolling; lag-free mask editing. | P0 |
| PER-02 | TypedArrays; no voxel arrays in React state; no needless full-volume copies. | P0 |
| PER-03 | Heavy work in Web Workers; memory released when a volume is closed. | P0 |
| PER-04 | Out-of-memory errors reported to the user. | P0 |
| PER-05 | Performance measured and documented ([PERFORMANCE.md](PERFORMANCE.md)). | P0 |

## 15. Presets and research profiles

Three independent preset kinds, plus a profile that bundles them — this standardises annotation
of a whole research cohort (e.g. 75 adrenal CT studies).

| ID | Requirement | Prio | Stage |
|---|---|---|---|
| PRO-01 | Windowing preset (e.g. Adrenal WL 40 / WW 200). | P0 | 2 |
| PRO-02 | HU mapping preset (coloured intensity ranges). | P1 | 5 |
| PRO-03 | Segmentation tool preset (e.g. brush 5 mm, −20…100 HU, class, colour). | P1 | 5 |
| PRO-04 | Research profile = window preset + HU mapping preset + class template + tool preset, applied in one click (e.g. `Adrenal Research`, `Adrenal Adenoma`, `Kidney`, `Body Composition`). | P1 | 5 |

## 16. Future integration (architecture must allow)

ONNX Runtime Web, AI auto-segmentation, nnU-Net via optional local backend, TotalSegmentator,
radiomics feature extraction, image registration, multi-phase CT analysis. (P2, stage 10.)
