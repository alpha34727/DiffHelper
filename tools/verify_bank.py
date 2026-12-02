# -*- coding: utf-8 -*-
"""
DiffHelper — Automated Question Bank QA & Integrity Verifier
"""
import json
import math
import os
import re
import sys
import numpy as np
from PIL import Image

sys.stdout.reconfigure(encoding="utf-8")

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
JSON_PATH = os.path.join(ROOT, "題庫匯入檔", "hematology-diff.json")
IMAGES_DIR = os.path.join(ROOT, "banks", "hematology-diff", "images")
MC_ANNOTATIONS_PATH = os.path.join(ROOT, "tools", "mc_annotations.json")


def main():
    assert os.path.exists(JSON_PATH), f"Missing {JSON_PATH}"
    with open(JSON_PATH, "r", encoding="utf-8") as fp:
        bank = json.load(fp)

    assert bank.get("format") == "diffhelper-bank", "Invalid format"
    questions = bank.get("questions", [])
    images = bank.get("images", {})
    taxonomy = bank.get("taxonomy", {})

    assert len(questions) > 0, "No questions generated"
    ids = set()
    used_imgs = set()
    errors = []

    by_qtype = {}
    by_lineage = {}
    by_source = {}
    by_disease = {}
    mc_groups = {}

    for q in questions:
        qid = q.get("id")
        if not qid or qid in ids:
            errors.append(f"Duplicate or missing id: {qid}")
        ids.add(qid)

        for req in ("qType", "lineage", "sourceType", "canonicalAnswer", "explanation", "image"):
            if not q.get(req):
                errors.append(f"{qid} missing {req}")

        img = q.get("image")
        used_imgs.add(img)
        if img not in images:
            errors.append(f"{qid} image {img} missing from images map")
        if not os.path.exists(os.path.join(IMAGES_DIR, img)):
            errors.append(f"{qid} local webp {img} missing on disk")

        for pi in q.get("panelImages") or []:
            used_imgs.add(pi)
            if pi not in images:
                errors.append(f"{qid} panelImage {pi} missing from images map")

        tgt = q.get("target") or {}
        if tgt.get("mode") == "point":
            x, y = tgt.get("x", -1), tgt.get("y", -1)
            if not (0.02 <= x <= 0.98 and 0.02 <= y <= 0.98):
                errors.append(f"{qid} out-of-bounds target ({x}, {y})")

        if img and img.startswith("lab_mc_"):
            mc_groups.setdefault(img, []).append(q)

        by_qtype[q["qType"]] = by_qtype.get(q["qType"], 0) + 1
        by_lineage[q["lineage"]] = by_lineage.get(q["lineage"], 0) + 1
        by_source[q["sourceType"]] = by_source.get(q["sourceType"], 0) + 1
        by_disease[q.get("diseaseContext", "Other")] = by_disease.get(q.get("diseaseContext", "Other"), 0) + 1

    # Verify multi-cell completeness, zero collisions, valid radii, and mc_annotations.json coverage
    mc_annotations = {}
    if not os.path.exists(MC_ANNOTATIONS_PATH):
        errors.append(f"Missing verified annotations file: {MC_ANNOTATIONS_PATH}")
    else:
        with open(MC_ANNOTATIONS_PATH, "r", encoding="utf-8") as fp:
            mc_annotations = json.load(fp)

    for img_key, mc_qs in sorted(mc_groups.items()):
        ref = mc_qs[0].get("ref", "")
        stem = os.path.splitext(os.path.basename(ref))[0]
        expected_letters = sorted(set(re.findall(r"\(([A-E])\)", stem)))
        emitted_letters = sorted((q.get("target") or {}).get("letter", "") for q in mc_qs)
        if emitted_letters != expected_letters:
            errors.append(f"{img_key} letter mismatch: expected {expected_letters}, got {emitted_letters}")

        siblings = (mc_qs[0].get("target") or {}).get("siblings") or []
        sib_letters = sorted(s.get("letter", "") for s in siblings)
        if len(siblings) != len(expected_letters) or sib_letters != expected_letters:
            errors.append(f"{img_key} siblings mismatch: expected {expected_letters}, got {sib_letters}")

        for s in siblings:
            sr = s.get("r", -1)
            if not (0.03 <= sr <= 0.16):
                errors.append(f"{img_key} sibling {s.get('letter')} radius out of bounds: {sr}")

        for i in range(len(siblings)):
            for j in range(i + 1, len(siblings)):
                a, b = siblings[i], siblings[j]
                dist = math.hypot(a["x"] - b["x"], a["y"] - b["y"])
                if dist < 0.035:
                    errors.append(
                        f"{img_key} colliding siblings {a.get('letter')}-{b.get('letter')}: dist={dist:.4f}"
                    )

        if mc_annotations:
            if ref not in mc_annotations:
                errors.append(f"{img_key} missing from tools/mc_annotations.json ({ref})")
            else:
                missing_ch = [ch for ch in expected_letters if ch not in mc_annotations[ref]]
                if missing_ch:
                    errors.append(f"{img_key} missing letters {missing_ch} in tools/mc_annotations.json")

    orphans = set(images.keys()) - used_imgs
    if orphans:
        errors.append(f"Orphan images in JSON: {sorted(orphans)}")

    # Check residual pure-black pixels on multi-cell inpainted images
    black_residuals = []
    for key in sorted(used_imgs):
        if key.startswith("lab_mc_"):
            arr = np.array(Image.open(os.path.join(IMAGES_DIR, key)).convert("RGB"))
            pure_black = int(np.sum((arr[:, :, 0] < 12) & (arr[:, :, 1] < 12) & (arr[:, :, 2] < 12)))
            if pure_black > 40:
                black_residuals.append((key, pure_black))

    print("=== DiffHelper Bank Verification ===")
    print(f"Total questions : {len(questions)}")
    print(f"Unique images   : {len(images)}")
    print(f"Taxonomy entries: {len(taxonomy)}")
    print(f"JSON file size  : {os.path.getsize(JSON_PATH) / (1024*1024):.2f} MB")
    print("By qType        :", json.dumps(by_qtype, ensure_ascii=False))
    print("By sourceType   :", json.dumps(by_source, ensure_ascii=False))
    print("By lineage      :", json.dumps(by_lineage, ensure_ascii=False))
    print("By disease      :", json.dumps(by_disease, ensure_ascii=False))
    if black_residuals:
        print("Notice (dark pixels > 40 on multi-cell):", black_residuals[:10])
    if errors:
        print("ERRORS:", "\n".join(errors[:30]))
        sys.exit(1)
    print("STATUS: PASS (0 errors)")


if __name__ == "__main__":
    main()
