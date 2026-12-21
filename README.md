# CT Studio

A local, offline, browser-based CT viewer and manual segmentation workstation for research.

> **Research use only.** CT Studio is not a medical device and must not be used for clinical
> diagnosis or treatment decisions.

* Runs entirely on this computer — no login, no internet connection, no external backend.
* Images, segmentations and settings never leave the computer.
* Two ways to run it: **CT Studio desktop** (one program for Windows / Linux, recommended — direct
  access to folders, no permission prompts) or any Chromium browser (installable PWA, offline).

## Download

Windows and Linux programs and the web build: [Releases](https://github.com/ciszewsj/ct-studio/releases)
(see the [code signing policy](#code-signing-policy)).

## CT Studio desktop (Windows / Linux)

`CT Studio.exe` (Windows) or `ct-studio` (Linux) starts a small local server for the app and
opens it in its own window (Edge / Chrome / Chromium in app mode; else the default browser).
Closing the window quits the program.

* **Folders by path:** the app's own file browser (Recent, Home, Desktop, Documents, Downloads,
  drives; path field, filter, keyboard), case folders recognised and opened in one click,
  recent case folders on the start screen.
* **Reload / restart without losing work:** the last case folder, case, slice and zoom come back
  by themselves; unsaved mask edits are restored automatically (a toast offers to discard them).
* **Saving where you want:** corrected masks next to the originals; exports and downloads open a
  *Save as* dialog that starts in the image's folder; *Show files* opens the file manager.
* **Local only:** listens on `127.0.0.1` (port 47613 or the next free one); requests need a
  per-launch token and the right `Host`, no CORS — other web pages and other computers cannot use
  it; files are replaced only when the app asks for it, atomically (temp file + rename).
* Settings, recent folders, the window's browser profile and a log:
  `%LOCALAPPDATA%\CT Studio` (Windows), `~/.local/state/ct-studio` (Linux).

```bash
npm run desktop:build              # release/CT Studio (Windows)/CT Studio.exe  (~94 MB, no console)
npm run desktop:build -- --linux   # also release/ct-studio-linux-x64/ct-studio (~127 MB)
npm run desktop                    # run from source with Node (serves dist/)
```

The executables are Node single executable applications with `dist/` embedded; the Linux build
downloads the matching Linux Node binary once, at build time. Nothing is downloaded at run time.
Until the Windows program is signed (see [code signing policy](#code-signing-policy)), Windows
SmartScreen may ask once (More info → Run anyway). To avoid it for a downloaded zip, unblock it
before unpacking: `Unblock-File .\CT-Studio-<version>-windows-x64.zip` (or Properties → Unblock).

**Uninstall:** CT Studio installs nothing. Delete the program folder, and, to remove its settings,
recent folders, unsaved drafts and log as well, `%LOCALAPPDATA%\CT Studio` (Windows) or
`~/.local/state/ct-studio` (Linux). Images, masks and review files you saved stay where you saved
them.

## Features (P0)

* Open NIfTI (`.nii`, `.nii.gz`), NRRD and DICOM (files or whole folders, drag & drop), with
  series detection and thumbnails.
* Axial / coronal / sagittal MPR, synchronised crosshair, zoom, pan, rotate, flip, layouts.
* Window presets you can create, edit, reorder, favourite, bind to keys and share as JSON;
  WW/WL and min/max HU editor with histogram.
* **Case review mode** for datasets with one folder per case (`image.nii.gz` + `mask.nii.gz`):
  case list with progress and filters, one case in memory at a time, crosshair and zoom on the
  mask, status (to review / OK / corrected / problem) and comments, corrected masks saved next to
  the originals as `mask_corrected.nii.gz` (originals never overwritten), review saved as
  `ct_studio_review.csv` / `.json` in the dataset folder.
* Several segmentations per volume, class templates (built-in **Adrenal**), brush and eraser in
  millimetres (2D/3D, HU range), undo/redo with history.
* Export to NIfTI or 3D Slicer `.seg.nrrd` (multi-label or binary masks) with exactly the
  geometry of the reference image — ready for SimpleITK, NiBabel, PyRadiomics and nnU-Net.

## Use

```bash
npm install
npm run dev        # development server
npm run build      # production build in dist/
npm run preview    # serve the production build (PWA, offline)
```

Mouse: wheel = slice (Shift = ×5), Ctrl+wheel = zoom, middle drag = pan, right drag = zoom,
double-click = maximise view. Keyboard shortcuts are listed and configurable in **Settings**.

### Reviewing a dataset of cases

**Open → Case folder…** (or drop the folder onto the window) and pick the dataset root:

```
dataset/
  P01_case/image.nii.gz
  P01_case/mask.nii.gz
  …
```

In Chrome or Edge the folder is opened read-write (the browser asks once): **Save mask**
(Ctrl+S) writes `<case>/mask_corrected.nii.gz` (uint8, header geometry copied from the image) and
the review is kept in `ct_studio_review.json` + `ct_studio_review.csv` at the dataset root. A case
that already has `mask_corrected.nii.gz` opens with it; **Load original** goes back to the original
mask. In other browsers the folder is read-only: saves are downloaded and the review is kept in
the browser (download it with **Download review**). Label values are never changed; their names
come from **Label names** (default: 1 = left adrenal gland, 2 = right adrenal gland), and the
panel checks that the label named *left* really lies to the patient's left of the one named *right*.

The **Case** tab holds everything for the review: status and comment, *Edit mask* (label 1 / 2,
navigate / brush / eraser, size, opacity, outline, show / hide) and *Save mask*.

Keys: N / Shift+N next / previous case, Ctrl+Enter = mask OK → next case, G = **Find centre**
(centre of the mask on the slice shown in the active view — the slice stays; with both glands on
the slice, the one nearest the crosshair; on a slice without mask: the nearest slice with mask;
the same with the target button of each view), Shift+G = go to the whole mask (3D centre), X = centre
the views on the crosshair, Ctrl+S = save the mask. Leaving a case with unsaved edits asks
Save / Discard / Stay.

The display (window, preset, colour map, rotation, mask opacity/outline) stays the same from one
case to the next and after a reload. After a reload, **Resume review** reopens the folder at the
last case; unsaved mask edits are kept in the browser as a draft and offered for restoring.

**ITK-SNAP:** *Write ITK-SNAP files* adds `itksnap_labels.txt` and `<case>/<case>.itksnap` workspaces
(image + mask + label names and colours; they still work after the folder is moved). The same is
available from the command line:

```bash
node scripts/itksnap/write-dataset-files.mjs /path/to/dataset [--dry-run]
```

ITK-SNAP label files (.txt) and workspaces (.itksnap) can be imported as class templates, chosen
together with a mask in *Import segmentation*, and written with exports.

## Tests

```bash
npm run typecheck  # strict TypeScript
npm test           # unit + integration (includes SimpleITK validation if Python is available)
npm run test:sitk  # only the SimpleITK / NiBabel validation
npm run test:e2e   # Playwright against the production build (npx playwright install chromium)
npm run bench      # 512×512×1000 core benchmark
```

The SimpleITK validation needs Python 3 with `SimpleITK`, `nibabel` and `numpy`
(`CT_STUDIO_PYTHON` selects the interpreter). It is skipped automatically otherwise.

Checks on a real case dataset (local only; the data never enters the repository):

```bash
CT_STUDIO_DATASET=/path/to/dataset npx vitest run src/tests/dataset.local.test.ts   # every case decodes, re-saves identically (SimpleITK/NiBabel)
CT_STUDIO_DATASET=/path/to/dataset npx playwright test e2e/dataset.local.spec.ts    # browser steps through every case (read-only)
```

## Documentation

* [REQUIREMENTS.md](REQUIREMENTS.md) — numbered requirements
* [ARCHITECTURE.md](ARCHITECTURE.md) — design, data model, coordinate conventions, ADRs
* [ROADMAP.md](ROADMAP.md) — stages and their status
* [PERFORMANCE.md](PERFORMANCE.md) — measurements on 512 × 512 × 1000 volumes

## Coordinate conventions

World coordinates are **LPS** (as in DICOM, ITK/SimpleITK and 3D Slicer files). NIfTI's RAS is
converted when reading and writing. The viewer shows the voxel grid in the nearest anatomical
orientation using the radiological convention (patient left on screen right).

## Privacy

This program will not transfer any information to other networked systems unless specifically
requested by the user or the person installing or operating it. CT Studio desktop serves the app
only on `127.0.0.1` of the same computer; images, segmentations, reviews and settings stay on it.

## Code signing policy

Windows releases are built from this repository by GitHub Actions
([release workflow](.github/workflows/release.yml)) and are to be signed through SignPath:

Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by
[SignPath Foundation](https://signpath.org/).

* Committers and reviewers: [ciszewsj](https://github.com/ciszewsj)
* Approvers: [ciszewsj](https://github.com/ciszewsj)

Every signing request is approved by hand for a release tag; only programs built by the workflow
from this repository's source are signed. Release 0.1.0 was published before signing was set up
and is not signed. The signed program also contains the Node.js runtime
([MIT and bundled licenses](https://github.com/nodejs/node/blob/main/LICENSE)), as every Node.js
single executable application does.

## License

[Apache License 2.0](LICENSE). Research use only: CT Studio is not a medical device and comes
without any warranty (see the license).
