"""Independent check of masks re-saved by CT Studio against the originals (SimpleITK + NiBabel).

Usage: python -I compare_masks.py manifest.json
manifest: [{"case", "image", "original", "exported", "counts": {"1": n, ...}}]
Prints one JSON object: {"cases": [{case, ok, failures: [...]}, ...]}.
"""
import json
import sys

import nibabel as nib
import numpy as np
import SimpleITK as sitk


def check(item):
    failures = []
    orig = sitk.ReadImage(item["original"])
    exp = sitk.ReadImage(item["exported"])
    img = sitk.ReadImage(item["image"])
    if orig.GetSize() != exp.GetSize():
        failures.append(f"size {exp.GetSize()} != {orig.GetSize()}")
    for name in ("GetSpacing", "GetOrigin", "GetDirection"):
        a = np.array(getattr(exp, name)())
        b = np.array(getattr(img, name)())
        if not np.allclose(a, b, atol=1e-5):
            failures.append(f"{name[3:].lower()} {a.tolist()} != image {b.tolist()}")
    a = sitk.GetArrayViewFromImage(orig)
    b = sitk.GetArrayViewFromImage(exp)
    if a.shape == b.shape:
        diff = int(np.count_nonzero(a.astype(np.int64) != b.astype(np.int64)))
        if diff:
            failures.append(f"{diff} voxels differ")
    if exp.GetPixelID() != sitk.sitkUInt8:
        failures.append(f"pixel type {exp.GetPixelIDTypeAsString()}")
    # label counts reported by CT Studio vs numpy
    vals, cnt = np.unique(a, return_counts=True)
    ref = {str(int(v)): int(c) for v, c in zip(vals, cnt) if v != 0}
    if ref != {k: int(v) for k, v in item["counts"].items()}:
        failures.append(f"label counts {item['counts']} != {ref}")
    # header: same affine as the image (NiBabel, both qform and sform)
    ni = nib.load(item["image"])
    ne = nib.load(item["exported"])
    if not np.allclose(ni.affine, ne.affine, atol=1e-4):
        failures.append("affine differs from image")
    if not np.allclose(ne.header.get_sform(), ne.header.get_qform(), atol=1e-4):
        failures.append("qform != sform")
    return {"case": item["case"], "ok": not failures, "failures": failures}


def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        items = json.load(f)
    print(json.dumps({"cases": [check(i) for i in items]}))


if __name__ == "__main__":
    main()
