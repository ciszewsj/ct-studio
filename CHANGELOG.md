# Changelog

## [Unreleased]

* Licensed under the Apache License 2.0; privacy statement, uninstall notes and code signing
  policy in the README.
* Windows release: the Node.js signature copied with `node.exe` is removed during the build (it
  was left broken inside the program); the release workflow can have the program signed through
  SignPath Foundation (free code signing for open source projects).

## [0.1.0] - 2026-12-21

First release. **Research use only** — CT Studio is not a medical device and must not be used for
clinical diagnosis or treatment decisions.

### Downloads

* `CT-Studio-0.1.0-windows-x64.zip` — unzip and start `CT Studio.exe` (not code-signed: Windows
  SmartScreen may ask once — *More info → Run anyway*).
* `CT-Studio-0.1.0-linux-x64.tar.gz` — unpack and start `./ct-studio` (a `.desktop` file and icon
  are included).
* `CT-Studio-0.1.0-web.zip` — the static web app for any local web server (PWA, works offline).
* `SHA256SUMS.txt` — checksums.

Everything runs on the computer: the desktop program serves the app on `127.0.0.1` only (per-launch
token, Host check, no CORS), uses no internet connection and never sends images anywhere.

### Viewer
* NIfTI (`.nii`, `.nii.gz`), NRRD and DICOM (files or folders, drag & drop) with series detection.
* Axial / coronal / sagittal MPR with linked crosshair, zoom, pan, rotate, flip, layouts.
* Window presets (create, edit, favourite, key bindings, JSON import / export), WW/WL and min/max
  HU editor with histogram, colour maps.

### Segmentation
* Several segmentations per image, class templates (adrenal: 1 = left, 2 = right), brush and eraser
  in millimetres (2D / 3D, HU range, editable area), undo / redo with history.
* Export NIfTI / 3D Slicer `.seg.nrrd` (multi-label or binary) with exactly the image's geometry,
  validated independently with SimpleITK and NiBabel; ITK-SNAP label files and workspaces.

### Case review (datasets with one folder per case: image + mask)
* Case list with progress and filters, one case in memory at a time, status and comments, review
  saved as CSV / JSON, corrected masks saved next to the original as `mask_corrected.nii.gz`.
* *Edit mask* in the Case tab, left/right check of label names, *Find centre* on the current slice
  (G), whole mask (Shift+G), centre on the crosshair (X).
* Work survives reloads and restarts: folder, case, slice and zoom come back; unsaved edits are
  restored automatically.

### Desktop program (Windows / Linux)
* One executable: local server + app window (Edge / Chrome / Chromium app mode).
* Own file browser (recent folders, known folders, drives), case folders opened by path, *Save as*
  next to the image, *Show files* in the file manager.
