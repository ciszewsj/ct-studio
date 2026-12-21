"""
Independent validation of files exported by CT Studio, using SimpleITK and NiBabel.

Usage: python validate_exports.py <exports_manifest.json>

The manifest lists exported files with the reference image they were made for and the expected
voxel content. For each export the script checks, with SimpleITK:
  * size, spacing, origin and direction equal to the reference image as SimpleITK reads it,
  * voxel values equal to the expected pattern,
and for NIfTI files, with NiBabel:
  * qform and sform both set and identical,
  * sform equal to the RAS affine derived from the reference geometry,
  * intent code NIFTI_INTENT_LABEL (1002) for label maps.
Prints a JSON report; exit code 0 even if checks fail (the caller asserts on the report).
"""
import json
import sys

import numpy as np
import SimpleITK as sitk

try:
    import nibabel as nib
except ImportError:  # pragma: no cover
    nib = None

TOL_ORIGIN = 1e-3
TOL_SPACING = 1e-4
TOL_DIRECTION = 1e-5


def read_reference(ref):
    if ref["kind"] == "dicom":
        r = sitk.ImageSeriesReader()
        r.SetFileNames(r.GetGDCMSeriesFileNames(ref["path"]))
        return r.Execute()
    return sitk.ReadImage(ref["path"])


def label_pattern(shape_kji):
    nz, ny, nx = shape_kji
    k, j, i = np.meshgrid(np.arange(nz), np.arange(ny), np.arange(nx), indexing="ij")
    return ((i // 3 + j // 4 + k) % 7).astype(np.uint8)


def ras_affine(img):
    d = np.array(img.GetDirection()).reshape(3, 3)
    s = np.array(img.GetSpacing())
    o = np.array(img.GetOrigin())
    a = np.eye(4)
    a[:3, :3] = d * s
    a[:3, 3] = o
    return np.diag([-1.0, -1.0, 1.0, 1.0]) @ a


def check(report, file, name, ok, detail=""):
    report.append({"file": file, "check": name, "ok": bool(ok), "detail": detail})


def main(manifest_path):
    with open(manifest_path, encoding="utf-8") as f:
        manifest = json.load(f)
    report = []
    for e in manifest["exports"]:
        path = e["path"]
        ref_img = read_reference(e["reference"])
        img = sitk.ReadImage(path)
        check(report, path, "size", img.GetSize() == ref_img.GetSize(), f"{img.GetSize()} vs {ref_img.GetSize()}")
        sp = np.max(np.abs(np.array(img.GetSpacing()) - np.array(ref_img.GetSpacing())) / np.array(ref_img.GetSpacing()))
        check(report, path, "spacing", sp <= TOL_SPACING, f"max rel diff {sp:.3g}")
        od = np.max(np.abs(np.array(img.GetOrigin()) - np.array(ref_img.GetOrigin())))
        check(report, path, "origin", od <= TOL_ORIGIN, f"max diff {od:.3g} mm")
        dd = np.max(np.abs(np.array(img.GetDirection()) - np.array(ref_img.GetDirection())))
        check(report, path, "direction", dd <= TOL_DIRECTION, f"max diff {dd:.3g}")

        arr = sitk.GetArrayFromImage(img)
        exp = e["expected"]
        if exp["type"] == "labels":
            want = label_pattern(arr.shape)
            keep = np.isin(want, exp.get("ids", list(range(1, 256))))
            want = np.where(keep, want, 0)
        elif exp["type"] == "binary":
            want = (label_pattern(arr.shape) == exp["id"]).astype(np.uint8)
        else:  # the reference intensities themselves
            want = sitk.GetArrayFromImage(ref_img)
        mism = int(np.count_nonzero(arr.astype(np.float64) != want.astype(np.float64)))
        check(report, path, "voxels", mism == 0, f"{mism} mismatching voxels of {arr.size}")

        # physical-space equivalence: nearest-neighbour resampling onto the reference grid is identity
        if exp["type"] in ("labels", "binary"):
            res = sitk.Resample(img, ref_img, sitk.Transform(), sitk.sitkNearestNeighbor, 0, img.GetPixelID())
            diff = int(np.count_nonzero(sitk.GetArrayFromImage(res) != arr))
            check(report, path, "resample_identity", diff == 0, f"{diff} voxels move when resampled onto the reference")

        if path.endswith(".seg.nrrd"):
            keys = set(img.GetMetaDataKeys())
            check(report, path, "slicer_metadata", "Segment0_Name" in keys and "Segment0_LabelValue" in keys, ", ".join(sorted(k for k in keys if k.startswith("Segment0_"))))

        if nib is not None and (path.endswith(".nii") or path.endswith(".nii.gz")):
            n = nib.load(path)
            hdr = n.header
            q, qc = n.get_qform(coded=True)
            s, sc = n.get_sform(coded=True)
            check(report, path, "nifti_codes", int(qc) > 0 and int(sc) > 0, f"qform_code={qc} sform_code={sc}")
            if q is not None and s is not None:
                check(report, path, "qform_equals_sform", np.allclose(q, s, atol=1e-4), f"max diff {np.max(np.abs(q - s)):.3g}")
                ra = ras_affine(ref_img)
                check(report, path, "sform_matches_reference", np.allclose(s, ra, atol=1e-3), f"max diff {np.max(np.abs(s - ra)):.3g}")
            if exp["type"] in ("labels", "binary"):
                check(report, path, "intent_label", int(hdr["intent_code"]) == 1002, f"intent_code={int(hdr['intent_code'])}")
                check(report, path, "dtype_uint8", n.get_data_dtype() == np.uint8, str(n.get_data_dtype()))

    print(json.dumps({"simpleitk": sitk.Version_VersionString(), "nibabel": getattr(nib, "__version__", None), "report": report}))


if __name__ == "__main__":
    main(sys.argv[1])
