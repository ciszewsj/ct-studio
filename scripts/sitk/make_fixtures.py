"""
Independent test fixtures written by SimpleITK (ITK/GDCM I/O), used to validate CT Studio's readers.

Usage: python make_fixtures.py <output_dir>

For every fixture the file is re-read with SimpleITK and its geometry (LPS, as ITK reports it) and
voxel values are stored next to it (<name>.json + <name>.raw, x fastest), so the TypeScript test
compares CT Studio's interpretation with SimpleITK's interpretation of the *same file*.
"""
import json
import os
import sys
import time

import numpy as np
import SimpleITK as sitk


def rotation_xyz(ax, ay, az):
    cx, sx, cy, sy, cz, sz = np.cos(ax), np.sin(ax), np.cos(ay), np.sin(ay), np.cos(az), np.sin(az)
    rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return rz @ ry @ rx


def index_code(nx, ny, nz):
    """Same as indexCode() in src/tests/synthetic.ts; array indexed [k, j, i]."""
    k, j, i = np.meshgrid(np.arange(nz), np.arange(ny), np.arange(nx), indexing="ij")
    return (i + 32 * j + 1024 * k - 16000).astype(np.int16)


def make_image(arr, spacing, origin, direction):
    img = sitk.GetImageFromArray(arr)
    img.SetSpacing([float(s) for s in spacing])
    img.SetOrigin([float(o) for o in origin])
    img.SetDirection([float(d) for d in np.asarray(direction).reshape(-1)])
    return img


def describe(img):
    return {
        "size": list(img.GetSize()),
        "spacing": list(img.GetSpacing()),
        "origin": list(img.GetOrigin()),
        "direction": list(img.GetDirection()),
        "pixelType": img.GetPixelIDTypeAsString(),
    }


def store_reference(out, name, img, kind, path):
    arr = sitk.GetArrayFromImage(img).astype(np.float64)  # exact for int16 and float32
    raw = f"{name}.raw"
    arr.tofile(os.path.join(out, raw))  # C order of [k, j, i] = x fastest
    ref = describe(img)
    ref.update({"name": name, "kind": kind, "path": path, "raw": raw, "dtype": "float64"})
    return ref


def write_dicom_series(img, folder, description):
    """CT series via GDCM (pattern from the SimpleITK DicomSeriesFromArray example)."""
    os.makedirs(folder, exist_ok=True)
    writer = sitk.ImageFileWriter()
    writer.KeepOriginalImageUIDOn()
    date, tm = time.strftime("%Y%m%d"), time.strftime("%H%M%S")
    root = "1.2.826.0.1.3680043.2.1125.9999"
    study_uid = f"{root}.1.{date}{tm}"
    series_uid = f"{root}.2.{date}{tm}"
    d = img.GetDirection()
    series_tags = [
        ("0008|0031", tm),
        ("0008|0021", date),
        ("0008|0008", "DERIVED\\SECONDARY"),
        ("0020|000d", study_uid),
        ("0020|000e", series_uid),
        ("0020|0037", "\\".join(f"{v:.10f}" for v in (d[0], d[3], d[6], d[1], d[4], d[7]))),
        ("0008|103e", description),
        ("0008|0060", "CT"),
        ("0010|0010", "Phantom^Synthetic"),
        ("0010|0020", "SYNTH-0001"),
        ("0020|0011", "7"),
    ]
    for k in range(img.GetDepth()):
        s = img[:, :, k]
        for tag, value in series_tags:
            s.SetMetaData(tag, value)
        s.SetMetaData("0020|0032", "\\".join(f"{v:.10f}" for v in img.TransformIndexToPhysicalPoint((0, 0, k))))
        s.SetMetaData("0020|0013", str(k + 1))
        s.SetMetaData("0008|0012", date)
        s.SetMetaData("0008|0013", tm)
        writer.SetFileName(os.path.join(folder, f"slice_{k:03d}.dcm"))
        writer.Execute(s)


def read_dicom_series(folder):
    reader = sitk.ImageSeriesReader()
    files = reader.GetGDCMSeriesFileNames(folder)
    reader.SetFileNames(files)
    return reader.Execute()


def main(out):
    os.makedirs(out, exist_ok=True)
    refs = []

    # 1) oblique, right-handed grid: NIfTI (.nii.gz), NRRD and a DICOM series
    dims = (24, 20, 14)
    oblique = make_image(index_code(*dims), (0.75, 0.9, 2.0), (12.3, -45.6, 78.9), rotation_xyz(0.17, -0.09, 0.35))
    for ext, kind in (("nii.gz", "nifti"), ("nrrd", "nrrd")):
        p = os.path.join(out, f"oblique.{ext}")
        sitk.WriteImage(oblique, p)
        refs.append(store_reference(out, f"oblique_{kind}", sitk.ReadImage(p), kind, p))
    # NIfTI-2 written by NiBabel (ITK neither writes nor reads NIfTI-2). Reference = SimpleITK's
    # reading of the NIfTI-1 file holding the same voxels and affine; NiBabel confirms the round trip.
    import nibabel as nib

    p = os.path.join(out, "oblique2.nii.gz")
    ref1 = sitk.ReadImage(os.path.join(out, "oblique.nii.gz"))
    d = np.array(ref1.GetDirection()).reshape(3, 3)
    aff = np.eye(4)
    aff[:3, :3] = d * np.array(ref1.GetSpacing())
    aff[:3, 3] = ref1.GetOrigin()
    aff = np.diag([-1.0, -1.0, 1.0, 1.0]) @ aff  # LPS → RAS
    n2 = nib.Nifti2Image(np.transpose(sitk.GetArrayFromImage(ref1), (2, 1, 0)), aff)
    n2.set_qform(aff, code=1)
    n2.set_sform(aff, code=1)
    nib.save(n2, p)
    back = nib.load(p)
    assert isinstance(back, nib.Nifti2Image) and np.allclose(back.affine, aff, atol=1e-6)
    refs.append(store_reference(out, "oblique_nifti2", ref1, "nifti", p))

    dcm_dir = os.path.join(out, "oblique_dicom")
    write_dicom_series(oblique, dcm_dir, "CT Studio SimpleITK fixture (oblique)")
    refs.append(store_reference(out, "oblique_dicom", read_dicom_series(dcm_dir), "dicom", dcm_dir))

    # 2) grid stored in RAS-like index order (i → R, j → A): exercises the NIfTI RAS↔LPS conversion
    dims = (18, 22, 12)
    ras = make_image(index_code(*dims), (1.2, 1.1, 3.0), (90.0, 110.0, -40.0), np.diag([-1.0, -1.0, 1.0]))
    p = os.path.join(out, "rasgrid.nii.gz")
    sitk.WriteImage(ras, p)
    refs.append(store_reference(out, "rasgrid_nifti", sitk.ReadImage(p), "nifti", p))

    # 3) left-handed sagittal acquisition (qfac = −1 in NIfTI)
    dims = (20, 16, 10)
    sag_dir = np.array([[0, 0, 1], [1, 0, 0], [0, -1, 0]], dtype=float)  # columns: i→P, j→I, k→L
    sag = make_image(index_code(*dims), (0.6, 0.6, 3.3), (-30.0, -60.0, 120.0), sag_dir)
    for ext, kind in (("nii", "nifti"), ("nrrd", "nrrd")):
        p = os.path.join(out, f"sagittal.{ext}")
        sitk.WriteImage(sag, p)
        refs.append(store_reference(out, f"sagittal_{kind}", sitk.ReadImage(p), kind, p))

    # 4) float32 intensities (non-integral)
    dims = (16, 12, 8)
    arr = index_code(*dims).astype(np.float32) * 0.5 + 0.25
    flt = make_image(arr, (0.5, 0.5, 1.25), (-5.0, 7.5, 3.0), rotation_xyz(0.0, 0.0, 0.2))
    p = os.path.join(out, "float.nii.gz")
    sitk.WriteImage(flt, p)
    refs.append(store_reference(out, "float_nifti", sitk.ReadImage(p), "nifti", p))

    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump({"simpleitk": sitk.Version_VersionString(), "fixtures": refs}, f, indent=2)
    print(json.dumps({"ok": True, "count": len(refs)}))


if __name__ == "__main__":
    main(sys.argv[1])
