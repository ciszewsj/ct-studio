# CT Studio — Performance

Target (PER-01): 512 × 512 × 1000 CT volumes with smooth slice scrolling and lag-free mask editing.

Measured on 2026-12-20, AMD Ryzen 9 5900HS, 23 GB RAM, Windows 11, Node 24.19, headless
Chromium (Playwright 1.66, **software WebGL via SwiftShader**: a real GPU is faster).

## Browser (end-to-end), 512 × 512 × 1000 int16 (524 MB)

`CT_STUDIO_PERF=1 npx playwright test e2e/perf.spec.ts`

| Operation | Result |
|---|---|
| Open an uncompressed 524 MB `.nii` → all three views rendered | 3.6 s |
| Frame time while scrolling (median / p95 / max) | 16.7 / 16.7 / 16.8 ms (60 fps, no dropped frames) |
| 100 wheel steps, axial / coronal (includes Playwright round trips ≈ 50 ms each) | 5.1 s / 5.2 s |
| 3D brush stroke, 11 mm sphere, 20 pointer moves, incl. commit to history | 0.7 s for the whole stroke (≈ 35 ms per move incl. automation) |
| Undo of that stroke | 77 ms |
| JS heap after loading + one segmentation | 10 MB (voxel data lives in typed arrays outside the JS heap and outside React state) |
| Data memory shown in the status bar | 750 MiB = image 500 MiB + label map 250 MiB |

## Core operations (Node), 512 × 512 × 1000

`npm run bench`

| Operation | Time |
|---|---|
| Extract axial slice (512 × 512) | 0.43 ms |
| Extract coronal slice (512 × 1000) | 0.89 ms |
| Extract sagittal slice (512 × 1000, strided) | 3.2 ms |
| min/max over the volume | 0.43 s (worker) |
| Histogram (integral bins) | 0.62 s (worker) |
| 2D brush stroke, 10 mm, 100 mm long | 5.9 ms |
| Commit stroke → sparse diff (2 297 voxels) | 7.2 ms |
| 3D brush stroke, 20 mm sphere, 50 mm long | 26 ms |
| Commit 3D stroke → sparse diff (57 913 voxels) | 44 ms |
| Undo / redo (apply diff) | 1.2 / 0.5 ms |
| Export multi-label `.nii.gz` (262 MB uint8 → 0.2 MB) | 3.9 s (worker, UI stays responsive) |
| Re-import that `.nii.gz` | 0.66 s |
| Write / read uncompressed image `.nii` | 0.14 / 0.15 s |

## Design decisions behind the numbers

* **No full-volume copies on the main thread.** Files are decoded in a dedicated worker; the
  resulting `ArrayBuffer` is *transferred* (zero-copy). Image data is `Int16Array` when all
  values are integral (typical CT), `Float32Array` otherwise.
* **Slice textures, not volume textures.** Each view uploads only its current slice
  (`R32F`) and, per segmentation, the label slice (`R8UI`). A brush stroke re-uploads only label
  slices whose index range intersects the changed box.
* **Copy-on-write undo.** Before a stroke writes to slab *k* (one axial slice of the label map) the
  slab is copied once; on commit only changed voxels are kept (`Uint32` indices + before/after
  bytes). History has a memory budget (default 512 MB, Settings) and drops the oldest steps.
* **Workers per task.** Every long task runs in its own worker; *Cancel* terminates it, which
  releases its memory immediately.
* **Out of memory** while allocating a volume or label map produces a readable error message
  instead of a crash (PER-04). Closing a volume releases its image, label maps and history.

## Known limits

* A 512 × 512 × 1000 study needs ≈ 0.5 GB for the image and 0.25 GB per segmentation. Several
  such studies open at once can exceed the browser's per-tab memory (≈ 4 GB in Chromium).
* Export compression of very large masks takes seconds (in a worker). `.nii` (uncompressed) is
  faster to write but larger.
