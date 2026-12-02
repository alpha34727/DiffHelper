# -*- coding: utf-8 -*-
"""
DiffHelper — Dual-Source Hematology Question Bank Builder
Processes:
  1. data/ (170 lab & quiz photos: 119 single-target + 51 multi-cell A-E TIFs)
  2. slides/ (curated unannotated images from 4 lecture PDFs)
Outputs:
  - banks/hematology-diff/images/*.webp
  - banks/hematology-diff/questions.js
  - banks/local.js
  - 題庫匯入檔/hematology-diff.json
  - scratch/verify_overlays/*.jpg (for visual QA of A-E detection & inpainting)
"""

import base64
from collections import deque
import json
import math
import os
import re
import sys
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont
import pymupdf
from scipy import ndimage as ndi
from scipy.optimize import linear_sum_assignment
from skimage.feature import peak_local_max
from skimage.segmentation import watershed

sys.stdout.reconfigure(encoding="utf-8")

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
DATA_DIR = os.path.join(ROOT, "data")
SLIDES_DIR = os.path.join(ROOT, "slides")
BANKS_DIR = os.path.join(ROOT, "banks")
BANK_SUBDIR = os.path.join(BANKS_DIR, "hematology-diff")
IMAGES_OUT_DIR = os.path.join(BANK_SUBDIR, "images")
IMPORT_OUT_DIR = os.path.join(ROOT, "題庫匯入檔")
MC_ANNOTATIONS_PATH = os.path.join(os.path.dirname(__file__), "mc_annotations.json")
import tempfile

SCRATCH_VERIFY = os.environ.get(
    "DIFFHELPER_VERIFY_DIR",
    os.path.join(tempfile.gettempdir(), "diffhelper_mc_qa"),
)

sys.path.insert(0, os.path.dirname(__file__))
from taxonomy import (
    CELL_TAXONOMY,
    DISEASE_TAXONOMY,
    FILENAME_LABEL_ALIASES,
    LINEAGE_LABELS,
    LINEAGE_ORDER,
    get_entity,
)


def compute_outer_bg_color(rgb_arr):
    """Median RGB of outer 12px border for seamless canvas rotation corner fill."""
    h, w, _ = rgb_arr.shape
    pad = min(14, h // 10, w // 10)
    strips = [
        rgb_arr[:pad, :, :].reshape(-1, 3),
        rgb_arr[-pad:, :, :].reshape(-1, 3),
        rgb_arr[:, :pad, :].reshape(-1, 3),
        rgb_arr[:, -pad:, :].reshape(-1, 3),
    ]
    border = np.vstack(strips)
    med = np.median(border, axis=0).astype(int)
    return "#{:02x}{:02x}{:02x}".format(int(med[0]), int(med[1]), int(med[2]))


def save_webp(pil_img, out_path, max_dim=1150, quality=80):
    img = pil_img.convert("RGB")
    w, h = img.size
    if max(w, h) > max_dim:
        scale = max_dim / float(max(w, h))
        img = img.resize((int(round(w * scale)), int(round(h * scale))), Image.Resampling.LANCZOS)
    img.save(out_path, "WEBP", quality=quality, method=4)
    return img.size


def build_letter_templates():
    """Render bold A-E glyph templates for normalized cross-correlation matching."""
    font_candidates = [
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\calibrib.ttf",
        r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\arial.ttf",
    ]
    font_path = next((f for f in font_candidates if os.path.exists(f)), None)
    templates = {ch: [] for ch in "ABCDE"}
    for ch in "ABCDE":
        for size in (22, 28, 36):
            font = ImageFont.truetype(font_path, size) if font_path else ImageFont.load_default()
            canvas = Image.new("L", (64, 64), 0)
            draw = ImageDraw.Draw(canvas)
            draw.text((12, 8), ch, fill=255, font=font)
            arr = np.array(canvas)
            ys, xs = np.where(arr > 80)
            if len(xs) == 0:
                continue
            crop = canvas.crop((int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1))
            resized = crop.resize((24, 24), Image.Resampling.BILINEAR)
            vec = np.array(resized, dtype=np.float32).flatten()
            vec = (vec - vec.mean()) / (vec.std() + 1e-6)
            templates[ch].append(vec)
    return templates


LETTER_TEMPLATES = build_letter_templates()


def find_connected_components(mask, min_area=18, max_area=1800):
    """Fast pure-NumPy/Python 8-connected components on sparse foreground pixels."""
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return []
    h, w = mask.shape
    pts = set(zip(ys.tolist(), xs.tolist()))
    comps = []
    while pts:
        sy, sx = pts.pop()
        q = deque([(sy, sx)])
        comp_y = [sy]
        comp_x = [sx]
        while q:
            cy, cx = q.popleft()
            for dy in (-1, 0, 1):
                ny = cy + dy
                if ny < 0 or ny >= h:
                    continue
                for dx in (-1, 0, 1):
                    if dy == 0 and dx == 0:
                        continue
                    nx = cx + dx
                    if (ny, nx) in pts:
                        pts.remove((ny, nx))
                        q.append((ny, nx))
                        comp_y.append(ny)
                        comp_x.append(nx)
        area = len(comp_x)
        if min_area <= area <= max_area:
            x0, x1 = min(comp_x), max(comp_x)
            y0, y1 = min(comp_y), max(comp_y)
            bw = x1 - x0 + 1
            bh = y1 - y0 + 1
            comps.append({
                "xs": np.array(comp_x, dtype=np.int32),
                "ys": np.array(comp_y, dtype=np.int32),
                "bbox": (x0, y0, x1, y1),
                "bw": bw,
                "bh": bh,
                "area": area,
                "cx": float(np.mean(comp_x)),
                "cy": float(np.mean(comp_y)),
            })
    return comps


def score_letter_component(comp, dark_mask):
    x0, y0, x1, y1 = comp["bbox"]
    patch = dark_mask[y0 : y1 + 1, x0 : x1 + 1].astype(np.uint8) * 255
    img = Image.fromarray(patch, mode="L").resize((24, 24), Image.Resampling.BILINEAR)
    vec = np.array(img, dtype=np.float32).flatten()
    vec = (vec - vec.mean()) / (vec.std() + 1e-6)
    scores = {}
    for ch, tmpls in LETTER_TEMPLATES.items():
        best = max(float(np.dot(vec, t) / len(vec)) for t in tmpls)
        scores[ch] = best
    best_ch = max(scores, key=scores.get)
    return best_ch, scores[best_ch], scores


def detect_stained_cells(rgb_arr, letter_mask):
    """
    Detect individual nucleated cells (plus pale platelet/smudge fallback candidates)
    using yellow-arrow bridging, watershed separation of touching WBCs, and cytoplasm expansion.
    """
    ds_rgb = rgb_arr[::2, ::2]
    ds_let = letter_mask[::2, ::2]
    r = ds_rgb[:, :, 0].astype(np.int16)
    g = ds_rgb[:, :, 1].astype(np.int16)
    b = ds_rgb[:, :, 2].astype(np.int16)

    # Yellow microscope pointer arrow (plus soft halo edges)
    arrow = (r > 185) & (g > 180) & (b < 185) & ((r - b) > 30)
    arrow_dil = ndi.binary_dilation(arrow, structure=np.ones((5, 5)))

    # Primary nuclear chromatin mask
    stain = (b - g > 24) & ((r + b - 2 * g) > 50) & (b - r > -10) & (g < 150) & (~ds_let)
    # Bridge slices caused by yellow pointer arrows crossing a cell
    closed_stain = ndi.binary_closing(stain, structure=np.ones((11, 11)))
    stain_bridged = stain | (closed_stain & arrow_dil & (~ds_let))
    stain_bridged = ndi.binary_fill_holes(stain_bridged)
    # Clean tiny dust before distance transform
    stain_clean = ndi.binary_opening(stain_bridged, structure=np.ones((3, 3)))
    if not np.any(stain_clean):
        stain_clean = stain_bridged

    # Watershed split on nuclear distance transform so touching cells do not merge
    nuc_dist = ndi.distance_transform_edt(stain_clean)
    coords = peak_local_max(nuc_dist, min_distance=19, threshold_abs=5.0, labels=stain_clean.astype(np.int32))
    markers = np.zeros(stain_clean.shape, dtype=np.int32)
    for idx_m, (py, px) in enumerate(coords, start=1):
        markers[py, px] = idx_m

    # Secondary cytoplasm mask (blue-violet WBC cytoplasm) bounded near nuclei
    cyto = (b - r > -4) & (b - g > 12) & (g < 210) & (~ds_let)
    whole_mask = ndi.binary_fill_holes(stain_clean | cyto | (closed_stain & arrow_dil))
    # Restrict expansion to within 24px (48px full-res) of nuclear chromatin so background smudges don't balloon
    near_nuc = ndi.distance_transform_edt(~stain_clean) <= 24.0
    whole_mask = stain_clean | (whole_mask & near_nuc)
    whole_mask = ndi.binary_fill_holes(whole_mask)

    if len(coords) > 0:
        labels = watershed(-ndi.distance_transform_edt(whole_mask), markers, mask=whole_mask)
    else:
        _, labels = cv2.connectedComponents(whole_mask.astype(np.uint8))

    cells = []
    max_lbl = int(labels.max())
    for lbl_id in range(1, max_lbl + 1):
        ys, xs = np.where(labels == lbl_id)
        area_ds = len(xs)
        if area_ds < 60:
            continue
        area_px = area_ds * 4
        # Full-res coordinates
        pts_x = xs.astype(np.float32) * 2.0
        pts_y = ys.astype(np.float32) * 2.0
        # Use bounding-box + centroid blend so eccentric cytoplasm is encompassed cleanly
        x0, x1 = float(pts_x.min()), float(pts_x.max())
        y0, y1 = float(pts_y.min()), float(pts_y.max())
        cx = 0.65 * float(np.mean(pts_x)) + 0.35 * ((x0 + x1) * 0.5)
        cy = 0.65 * float(np.mean(pts_y)) + 0.35 * ((y0 + y1) * 0.5)
        r_area = math.sqrt(area_px / math.pi)
        r_span = 0.5 * max(x1 - x0, y1 - y0)
        r_est = 0.65 * r_area + 0.35 * r_span
        cells.append({
            "cx": cx,
            "cy": cy,
            "r": r_est,
            "area": area_px,
            "kind": "nucleated",
            "pts_x": pts_x[::2] if len(pts_x) > 400 else pts_x,
            "pts_y": pts_y[::2] if len(pts_y) > 400 else pts_y,
            "bbox": (int(x0), int(y0), int(x1), int(y1)),
        })

    # Pale lavender / granular non-nucleated fallback candidates (for giant platelets, smudge cells)
    pale_only = (b - r > -2) & (b - g > 9) & (g < 226) & (~ds_let) & (labels == 0)
    pale_only = ndi.binary_closing(pale_only, structure=np.ones((3, 3)))
    pale_only = ndi.binary_fill_holes(pale_only)
    num_p, p_labels = cv2.connectedComponents(pale_only.astype(np.uint8))
    for pid in range(1, num_p):
        ys, xs = np.where(p_labels == pid)
        area_px = len(xs) * 4
        if area_px < 400 or area_px > 60000:
            continue
        pts_x = xs.astype(np.float32) * 2.0
        pts_y = ys.astype(np.float32) * 2.0
        x0, x1 = float(pts_x.min()), float(pts_x.max())
        y0, y1 = float(pts_y.min()), float(pts_y.max())
        cells.append({
            "cx": float(np.mean(pts_x)),
            "cy": float(np.mean(pts_y)),
            "r": math.sqrt(area_px / math.pi),
            "area": area_px,
            "kind": "pale",
            "pts_x": pts_x[::2] if len(pts_x) > 300 else pts_x,
            "pts_y": pts_y[::2] if len(pts_y) > 300 else pts_y,
            "bbox": (int(x0), int(y0), int(x1), int(y1)),
        })

    return cells


def inpaint_letter_masks(rgb_arr, components):
    """Dilate all matched letter masks by 4px and inpaint seamlessly using OpenCV Telea."""
    if not components:
        return rgb_arr.copy()
    h, w, _ = rgb_arr.shape
    mask = np.zeros((h, w), dtype=np.uint8)
    for comp in components:
        mask[comp["ys"], comp["xs"]] = 255
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    dilated = cv2.dilate(mask, kernel, iterations=1)
    return cv2.inpaint(rgb_arr, dilated, inpaintRadius=4, flags=cv2.INPAINT_TELEA)


def parse_multi_cell_filename(stem):
    """
    Parse e.g. '34.(A)Band (B)promyelocyte(C)(D)myelocyte' -> {'A': 'Band form', ...}
    """
    # Normalize whitespace around parens
    matches = list(re.finditer(r"((?:\([A-E]\)\s*)+)([^()]+)", stem))
    mapping = {}
    for m in matches:
        letters = re.findall(r"\(([A-E])\)", m.group(1))
        raw_lbl = m.group(2).strip(" ._-")
        # Remove trailing disease/notes in Chinese if attached
        raw_lbl = re.sub(r"\(.*?\)", "", raw_lbl).strip()
        for ch in letters:
            mapping[ch] = raw_lbl
    return mapping


def normalize_raw_label(raw_lbl):
    s = re.sub(r"\s+", " ", str(raw_lbl).strip().lower())
    s = re.sub(r"[\u4e00-\u9fff]+", "", s).strip() if s not in FILENAME_LABEL_ALIASES else s
    if s in FILENAME_LABEL_ALIASES:
        return FILENAME_LABEL_ALIASES[s]
    # Try partial matching
    for k, v in FILENAME_LABEL_ALIASES.items():
        if k in s:
            return v
    return None


def parse_folder_context(rel_path):
    parts = rel_path.replace("\\", "/").split("/")
    disease = "PB / Normal"
    specimen = "PB"
    if "AML" in parts:
        disease = "AML"
    elif "CMML" in parts:
        disease = "CMML"
    elif "CML" in parts:
        disease = "CML"
    elif any("ALL L3" in p for p in parts):
        disease = "ALL (Burkitt L3)"
    elif any("ALL (" in p for p in parts):
        disease = "ALL"
    elif "CLL" in parts:
        disease = "CLL"
    elif any("M4" in p for p in parts):
        disease = "AML-M4"
    elif any("MM-Multiple Myeloma" in p for p in parts):
        disease = "Multiple Myeloma"
        specimen = "BM" if "BM" in parts else "PB"
    elif any("Platelet serie" in p for p in parts):
        disease = "Essential Thrombocythemia"
        specimen = "BM"
    elif any("RBC Serie" in p for p in parts):
        disease = "BM Erythroid"
        specimen = "BM"
    elif "PB" in parts:
        disease = "Normal / Reactive PB"
        specimen = "PB"
    elif "第一次小考" in parts:
        disease = "第一次小考精選"
        specimen = "PB / BM"
    if any("osteoblast" in p.lower() or "osteoclast" in p.lower() for p in parts):
        disease = "BM Stromal Cells"
        specimen = "BM"
    return disease, specimen


def build_question_item(
    qid,
    entity_key,
    img_key,
    bg_color,
    source_type,
    disease_context,
    specimen,
    ref,
    target=None,
    extra_synonyms=None,
    custom_prompt=None,
    extra_note=None,
    panel_images=None,
):
    ent = get_entity(entity_key)
    if not ent:
        raise KeyError(f"Unknown taxonomy entity: {entity_key}")
    synonyms = list(ent["acceptedSynonyms"])
    if extra_synonyms:
        for s in extra_synonyms:
            if s not in synonyms and s != ent["canonicalAnswer"]:
                synonyms.append(s)

    qtype = ent["qType"]
    if custom_prompt:
        prompt = custom_prompt
    elif qtype == "inclusion":
        prompt = "請輸入圖片箭頭／指標所指「異常包涵體或特殊顆粒」的英文名稱："
    elif qtype == "disease":
        prompt = "請依據血液抹片的整體血球組成與異常型態，輸入最符合的「血液疾病／病變」名稱："
    else:
        prompt = "請辨識畫面指標所指（或主要目標）血球的英文名稱："

    explanation = ent["explanation"]
    if extra_note:
        explanation = f"{extra_note}｜{explanation}"

    item = {
        "id": qid,
        "qType": qtype,
        "lineage": ent["lineage"],
        "diseaseContext": disease_context,
        "specimen": specimen,
        "sourceType": source_type,
        "prompt": prompt,
        "canonicalAnswer": ent["canonicalAnswer"],
        "acceptedSynonyms": synonyms,
        "chineseName": ent["chineseName"],
        "image": img_key,
        "bgColor": bg_color,
        "target": target or {"mode": "baked_pointer"},
        "augPolicy": {"allowRotate": True, "allowFlip": True, "maxZoom": 1.32},
        "morphology": ent["morphology"],
        "confusedWith": ent["confusedWith"],
        "explanation": explanation,
        "ref": ref,
    }
    if panel_images:
        item["panelImages"] = panel_images
    return item


LETTER_COLORS = {
    "A": (37, 99, 235),
    "B": (225, 29, 72),
    "C": (5, 150, 105),
    "D": (217, 119, 6),
    "E": (124, 58, 237),
}


def render_qa_sheet(idx, rel_norm, orig_rgb, clean_rgb, assigned_coords, resolved_labels, out_path):
    """Render side-by-side 1620x668 QA sheet (Left: original + grid, Right: inpainted + circles + grid)."""
    panel_w, panel_h = 800, 600
    header_h = 68
    gap = 20
    canvas = Image.new("RGB", (panel_w * 2 + gap, header_h + panel_h), (15, 23, 42))

    left_img = Image.fromarray(orig_rgb).resize((panel_w, panel_h), Image.Resampling.LANCZOS).convert("RGBA")
    right_img = Image.fromarray(clean_rgb).resize((panel_w, panel_h), Image.Resampling.LANCZOS).convert("RGBA")

    # Draw semi-transparent coordinate grid on both panels (0.05 minor, 0.10 major)
    def add_grid(rgba_img):
        overlay = Image.new("RGBA", (panel_w, panel_h), (0, 0, 0, 0))
        odraw = ImageDraw.Draw(overlay)
        for step in range(1, 20):
            frac = step * 0.05
            gx = int(round(frac * panel_w))
            gy = int(round(frac * panel_h))
            is_major = (step % 2 == 0)
            col = (15, 23, 42, 115) if is_major else (15, 23, 42, 48)
            odraw.line([(gx, 0), (gx, panel_h)], fill=col, width=1)
            odraw.line([(0, gy), (panel_w, gy)], fill=col, width=1)
        return Image.alpha_composite(rgba_img, overlay).convert("RGB")

    left_rgb = add_grid(left_img)
    right_rgb = add_grid(right_img)

    try:
        font_hdr = ImageFont.truetype(r"C:\Windows\Fonts\arialbd.ttf", 16)
        font_sub = ImageFont.truetype(r"C:\Windows\Fonts\arial.ttf", 13)
        font_tick = ImageFont.truetype(r"C:\Windows\Fonts\arialbd.ttf", 11)
        font_lbl = ImageFont.truetype(r"C:\Windows\Fonts\arialbd.ttf", 15)
    except Exception:
        font_hdr = font_sub = font_tick = font_lbl = ImageFont.load_default()

    # Draw circles and badges on right panel
    rdraw = ImageDraw.Draw(right_rgb)
    for ch in sorted(assigned_coords.keys()):
        nx, ny, nr = assigned_coords[ch]
        px = nx * panel_w
        py = ny * panel_h
        pr = nr * min(panel_w, panel_h)
        col = LETTER_COLORS.get(ch, (37, 99, 235))
        rdraw.ellipse((px - pr, py - pr, px + pr, py + pr), outline=(255, 255, 255), width=5)
        rdraw.ellipse((px - pr, py - pr, px + pr, py + pr), outline=col, width=3)
        bx = int(np.clip(px - 12, 4, panel_w - 28))
        by = int(py - pr - 22) if py - pr - 24 > 4 else int(min(panel_h - 22, py + pr + 4))
        rdraw.rectangle((bx, by, bx + 24, by + 20), fill=col, outline=(255, 255, 255), width=1)
        rdraw.text((bx + 7, by + 2), ch, fill=(255, 255, 255), font=font_lbl)

    # Draw crisp axis ticks on both panels
    for panel in (left_rgb, right_rgb):
        pdraw = ImageDraw.Draw(panel)
        for step in range(1, 10):
            frac = step * 0.1
            lbl = f"{frac:.1f}"
            gx = int(round(frac * panel_w))
            gy = int(round(frac * panel_h))
            pdraw.rectangle((gx - 11, 2, gx + 11, 15), fill=(15, 23, 42))
            pdraw.text((gx - 8, 2), lbl, fill=(248, 250, 252), font=font_tick)
            pdraw.rectangle((gx - 11, panel_h - 16, gx + 11, panel_h - 3), fill=(15, 23, 42))
            pdraw.text((gx - 8, panel_h - 15), lbl, fill=(248, 250, 252), font=font_tick)
            pdraw.rectangle((2, gy - 7, 23, gy + 6), fill=(15, 23, 42))
            pdraw.text((4, gy - 6), lbl, fill=(248, 250, 252), font=font_tick)
            pdraw.rectangle((panel_w - 24, gy - 7, panel_w - 3, gy + 6), fill=(15, 23, 42))
            pdraw.text((panel_w - 22, gy - 6), lbl, fill=(248, 250, 252), font=font_tick)

    canvas.paste(left_rgb, (0, header_h))
    canvas.paste(right_rgb, (panel_w + gap, header_h))

    cdraw = ImageDraw.Draw(canvas)
    cdraw.text((14, 10), f"mc_{idx + 1:03d}  |  {rel_norm}", fill=(248, 250, 252), font=font_hdr)
    parts = []
    for ch in sorted(assigned_coords.keys()):
        nx, ny, nr = assigned_coords[ch]
        ans = resolved_labels[ch][0]
        parts.append(f"({ch}) {ans} [{nx:.3f}, {ny:.3f}, r={nr:.3f}]")
    cdraw.text((14, 36), "   |   ".join(parts), fill=(148, 163, 184), font=font_sub)

    canvas.save(out_path, "JPEG", quality=88)


def process_multi_cell_tifs(rel_files):
    questions = []
    img_meta = {}
    os.makedirs(SCRATCH_VERIFY, exist_ok=True)
    mismatches = []

    mc_overrides = {}
    if os.path.exists(MC_ANNOTATIONS_PATH):
        with open(MC_ANNOTATIONS_PATH, "r", encoding="utf-8") as fp:
            mc_overrides = json.load(fp)
        print(f"Loaded ground-truth multi-cell overrides: {len(mc_overrides)} images")

    proposals = {}

    for idx, rel in enumerate(sorted(rel_files)):
        rel_norm = rel.replace("\\", "/")
        full_p = os.path.join(ROOT, rel)
        stem = os.path.splitext(os.path.basename(rel))[0]
        label_map = parse_multi_cell_filename(stem)
        disease_ctx, specimen = parse_folder_context(rel)

        with Image.open(full_p) as im:
            rgb = np.array(im.convert("RGB"))
        h, w, _ = rgb.shape

        # Pure/near-black pixels belong exclusively to overlaid A-E letters
        dark_mask = (rgb[:, :, 0] < 28) & (rgb[:, :, 1] < 28) & (rgb[:, :, 2] < 28)
        comps = find_connected_components(dark_mask, min_area=20, max_area=1600)
        glyphs = [
            c for c in comps
            if 10 <= c["bh"] <= 55 and 6 <= c["bw"] <= 55
        ]

        expected_letters = sorted(label_map.keys())
        scored = []
        for g in glyphs:
            best_ch, best_sc, all_sc = score_letter_component(g, dark_mask)
            scored.append((g, best_ch, best_sc, all_sc))

        # Match each expected letter cleanly
        matched = {}
        used_indices = set()
        candidates = []
        for gi, (g, _, _, all_sc) in enumerate(scored):
            for ch in expected_letters:
                candidates.append((all_sc[ch], gi, ch, g))
        candidates.sort(key=lambda x: x[0], reverse=True)
        for sc, gi, ch, g in candidates:
            if ch in matched or gi in used_indices:
                continue
            if sc > 0.15:
                matched[ch] = g
                used_indices.add(gi)

        if len(matched) != len(expected_letters):
            mismatches.append((rel, expected_letters, sorted(matched.keys()), len(glyphs)))

        to_inpaint = list(matched.values())
        clean_rgb = inpaint_letter_masks(rgb, to_inpaint)
        bg_color = compute_outer_bg_color(clean_rgb)

        # Locate separated cell instances via watershed + pale fallback
        all_cells = detect_stained_cells(clean_rgb, np.zeros((h, w), dtype=bool))
        assigned_coords = {}

        if all_cells and matched:
            letters_list = [ch for ch in expected_letters if ch in matched]
            cost = np.full((len(letters_list), len(all_cells)), 1e6, dtype=np.float64)
            for li, ch in enumerate(letters_list):
                g = matched[ch]
                lx, ly = g["cx"], g["cy"]
                raw_lbl_lower = label_map.get(ch, "").lower()
                is_pale_target = any(k in raw_lbl_lower for k in ("platelet", "plt", "smudge"))
                for ci, cell in enumerate(all_cells):
                    edge_d = float(np.min(np.hypot(cell["pts_x"] - lx, cell["pts_y"] - ly)))
                    if is_pale_target:
                        pen = 60.0 if (cell["kind"] == "nucleated" and cell["area"] > 6000) else 0.0
                    else:
                        if cell["kind"] == "pale":
                            pen = 380.0
                        elif cell["area"] < 1200:
                            pen = 240.0
                        else:
                            pen = 0.0
                    cost[li, ci] = edge_d + pen

            row_ind, col_ind = linear_sum_assignment(cost)
            for li, ci in zip(row_ind, col_ind):
                if cost[li, ci] >= 1e5:
                    continue
                ch = letters_list[li]
                cell = all_cells[ci]
                nx = float(np.clip(cell["cx"] / w, 0.04, 0.96))
                ny = float(np.clip(cell["cy"] / h, 0.04, 0.96))
                nr = float(np.clip((cell["r"] * 1.06) / min(w, h), 0.048, 0.125))
                assigned_coords[ch] = (nx, ny, nr)

        # Fallback if fewer segmented cells than letters
        for ch in expected_letters:
            if ch not in assigned_coords:
                g = matched.get(ch)
                if g:
                    nx = float(np.clip((g["cx"] + 35) / w, 0.05, 0.95))
                    ny = float(np.clip((g["cy"] + 35) / h, 0.05, 0.95))
                else:
                    nx, ny = 0.5, 0.5
                assigned_coords[ch] = (nx, ny, 0.068)

        # Apply verified ground-truth overrides when present
        if rel_norm in mc_overrides:
            for ch in expected_letters:
                if ch in mc_overrides[rel_norm]:
                    ov = mc_overrides[rel_norm][ch]
                    assigned_coords[ch] = (float(ov["x"]), float(ov["y"]), float(ov["r"]))

        # Resolve taxonomy labels early for QA header & siblings
        resolved_labels = {}
        for ch in expected_letters:
            raw_lbl = label_map[ch]
            canon_key = normalize_raw_label(raw_lbl)
            if not canon_key:
                raise ValueError(f"Unmapped label '{raw_lbl}' in {rel}")
            resolved_labels[ch] = (canon_key, raw_lbl)

        # Save clean webp image
        safe_key = f"lab_mc_{idx + 1:03d}.webp"
        out_img_path = os.path.join(IMAGES_OUT_DIR, safe_key)
        save_webp(Image.fromarray(clean_rgb), out_img_path, max_dim=1150, quality=80)
        img_meta[safe_key] = bg_color

        # Render side-by-side QA sheet for ALL 51 multi-cell images
        qa_path = os.path.join(SCRATCH_VERIFY, f"mc_{idx + 1:03d}.jpg")
        render_qa_sheet(idx, rel_norm, rgb, clean_rgb, assigned_coords, resolved_labels, qa_path)

        proposals[f"mc_{idx + 1:03d}"] = {
            "ref": rel_norm,
            "image": safe_key,
            "letters": {
                ch: {
                    "answer": resolved_labels[ch][0],
                    "x": round(assigned_coords[ch][0], 4),
                    "y": round(assigned_coords[ch][1], 4),
                    "r": round(assigned_coords[ch][2], 4),
                    "letter_x": round(matched[ch]["cx"] / w, 4) if ch in matched else None,
                    "letter_y": round(matched[ch]["cy"] / h, 4) if ch in matched else None,
                }
                for ch in expected_letters
            },
        }

        # Build siblings summary
        siblings = []
        for ch in expected_letters:
            canon_key, _ = resolved_labels[ch]
            ent = get_entity(canon_key)
            nx, ny, nr = assigned_coords[ch]
            siblings.append({
                "letter": ch,
                "label": ch,
                "x": round(nx, 4),
                "y": round(ny, 4),
                "r": round(nr, 4),
                "radius": round(nr, 4),
                "answer": ent["canonicalAnswer"],
                "chineseName": ent["chineseName"],
            })

        # Emit 1 question per labeled target
        group_id = f"MC_{idx + 1:03d}"
        num_match = re.match(r"(\d+)", stem)
        num_tag = num_match.group(1) if num_match else str(idx + 1)

        for ch in expected_letters:
            canon_key, raw_lbl = resolved_labels[ch]
            nx, ny, nr = assigned_coords[ch]
            extra_syn = []
            if "promyelocyte-myelocyte" in raw_lbl.lower():
                extra_syn.extend(["Promyelocyte", "Myelocyte"])
            if "large-giant" in raw_lbl.lower():
                extra_syn.extend(["Large platelet", "Giant platelet"])
            target = {
                "mode": "point",
                "x": round(nx, 4),
                "y": round(ny, 4),
                "r": round(nr, 4),
                "radius": round(nr, 4),
                "letter": ch,
                "originalLabel": ch,
                "groupId": group_id,
                "siblings": siblings,
            }
            qid = f"DH_L{num_tag}_{ch}_{idx + 1:03d}"
            q = build_question_item(
                qid=qid,
                entity_key=canon_key,
                img_key=safe_key,
                bg_color=bg_color,
                source_type="lab_photo",
                disease_context=disease_ctx,
                specimen=specimen,
                ref=rel_norm,
                target=target,
                extra_synonyms=extra_syn,
            )
            questions.append(q)

    with open(os.path.join(SCRATCH_VERIFY, "initial_proposals.json"), "w", encoding="utf-8") as fp:
        json.dump(proposals, fp, ensure_ascii=False, indent=2)

    print(f"Multi-cell TIFs processed: {len(rel_files)}, questions emitted: {len(questions)}, label mismatches: {len(mismatches)}")
    if mismatches:
        print("MISMATCHES:", mismatches)
    return questions, img_meta


def process_single_lab_files(rel_files):
    questions = []
    img_meta = {}
    disease_case_pools = {}

    for idx, rel in enumerate(sorted(rel_files)):
        full_p = os.path.join(ROOT, rel)
        stem = os.path.splitext(os.path.basename(rel))[0]
        disease_ctx, specimen = parse_folder_context(rel)
        low_stem = stem.lower()

        with Image.open(full_p) as im:
            rgb = np.array(im.convert("RGB"))
        bg_color = compute_outer_bg_color(rgb)
        safe_key = f"lab_sg_{idx + 1:03d}.webp"
        save_webp(Image.fromarray(rgb), os.path.join(IMAGES_OUT_DIR, safe_key), max_dim=1150, quality=80)
        img_meta[safe_key] = bg_color

        # Track per-disease pools for multi-field disease diagnosis questions
        if disease_ctx in ("CML", "CMML", "AML", "AML-M4", "CLL", "ALL"):
            disease_case_pools.setdefault(disease_ctx, []).append(safe_key)

        # Determine entity key & special question overrides
        num_match = re.match(r"(\d+)", stem)
        num_tag = num_match.group(1) if num_match else str(idx + 1)
        clean_stem = re.sub(r"^\d+[\.\s]*", "", stem).strip()

        extra_syn = []
        extra_note = None
        target_mode = "baked_pointer"

        if "52.全部都是myeloblast" in stem:
            canon_key = "Myeloblast"
            target_mode = "field"
            extra_note = "整張抹片充滿均質未成熟骨髓芽球（AML 病例）"
        elif "155." in stem and "et-" in low_stem:
            canon_key = "Essential Thrombocythemia"
            target_mode = "field"
        elif "157." in stem and "rouleaux" in low_stem:
            canon_key = "Plasma cell"
            extra_syn = ["Multiple Myeloma", "Rouleaux formation"]
            extra_note = "畫面同時可見 Plasma cell 與背景紅血球緡錢狀排列（Rouleaux formation）"
        elif "123." in stem and "small lymphocytes" in low_stem:
            canon_key = "Small lymphocyte"
            target_mode = "field"
            extra_note = "CLL 病例常見大量胞質極少、具染色質龜裂的小淋巴球（Lymphocytosis）"
        elif "60." in stem and "auer rod" in low_stem:
            canon_key = "Myeloblast"
            extra_syn = ["Auer rod", "Auer body"]
            extra_note = "此骨髓芽球（Myeloblast）細胞質內含有細棒狀 Auer rod"
        elif "90." in stem and "auer body" in low_stem:
            canon_key = "Promyelocyte"
            extra_syn = ["Auer rod", "Auer body"]
            extra_note = "此雙葉核前骨髓球（Promyelocyte）內含有 Auer body"
        elif "100." in stem and "basophilic stippling" in low_stem:
            canon_key = "Orthochromatic normoblast"
            extra_syn = ["Basophilic stippling", "NRBC"]
            extra_note = "有核紅血球細胞質伴隨明顯嗜鹼性斑點（Basophilic stippling）"
        elif "70." in stem and "poly-ortho" in low_stem:
            canon_key = "Orthochromatic normoblast"
            extra_syn = ["Polychromatophilic normoblast", "NRBC"]
        elif "4. 問什麼顆粒" in stem:
            canon_key = "Toxic granules"
        elif "7. 問什麼inclusion" in stem:
            canon_key = "Auer rod"
        elif "134." in stem:
            canon_key = "Smudge cell"
        elif "136." in stem or "137." in stem:
            canon_key = "Lymphoblast"
            extra_note = "具 Cytoplasmic blebs / Uropod（手持式鏡子 Hand-mirror 外觀）之淋巴芽球"
        elif "140." in stem or "141." in stem or "142." in stem:
            canon_key = "Lymphoblast"
            extra_syn = ["Burkitt lymphoma", "ALL L3"]
            extra_note = "ALL L3 (Burkitt's lymphoma) 特徵：深藍胞質含大量空泡"
        elif "158." in stem or "159." in stem:
            canon_key = "Plasma cell"
            target_mode = "field"
            extra_note = "Multiple Myeloma 骨髓抹片可見大量漿細胞增生"
        else:
            # Strip trailing parenthetical notes for lookup
            base_lbl = re.sub(r"\(.*?\)", "", clean_stem).strip()
            canon_key = normalize_raw_label(base_lbl) or normalize_raw_label(clean_stem)
            if not canon_key:
                raise ValueError(f"Unmapped single file label: {rel}")

        if "第一次小考" in rel:
            qid = f"DH_Q1_{num_tag}_{idx + 1:03d}"
        else:
            qid = f"DH_S{num_tag}_{idx + 1:03d}"

        q = build_question_item(
            qid=qid,
            entity_key=canon_key,
            img_key=safe_key,
            bg_color=bg_color,
            source_type="lab_photo",
            disease_context=disease_ctx,
            specimen=specimen,
            ref=rel.replace("\\", "/"),
            target={"mode": target_mode},
            extra_synonyms=extra_syn,
            extra_note=extra_note,
        )
        questions.append(q)

        # Also add disease-diagnosis questions for hallmark single smears
        if "52.全部都是myeloblast" in stem:
            questions.append(build_question_item(
                qid=f"DH_D_AML52_{idx + 1:03d}",
                entity_key="AML",
                img_key=safe_key,
                bg_color=bg_color,
                source_type="lab_photo",
                disease_context="AML",
                specimen=specimen,
                ref=rel.replace("\\", "/"),
                target={"mode": "field"},
            ))
        elif "140." in stem:
            questions.append(build_question_item(
                qid=f"DH_D_ALL140_{idx + 1:03d}",
                entity_key="ALL",
                img_key=safe_key,
                bg_color=bg_color,
                source_type="lab_photo",
                disease_context="ALL (Burkitt L3)",
                specimen=specimen,
                ref=rel.replace("\\", "/"),
                target={"mode": "field"},
                extra_note="ALL L3 (Burkitt's lymphoma/leukemia) 細胞質空泡豐富",
            ))
        elif "157." in stem:
            questions.append(build_question_item(
                qid=f"DH_D_MM157_{idx + 1:03d}",
                entity_key="Multiple Myeloma",
                img_key=safe_key,
                bg_color=bg_color,
                source_type="lab_photo",
                disease_context="Multiple Myeloma",
                specimen="PB",
                ref=rel.replace("\\", "/"),
                target={"mode": "field"},
                extra_note="周邊血出現 Plasma cell 併紅血球緡錢狀排列（Rouleaux formation）",
            ))

    # Multi-field clinical case disease questions (using 4 representative fields per disease)
    for d_key, pool in disease_case_pools.items():
        if len(pool) >= 4:
            panel = pool[:4]
            questions.append(build_question_item(
                qid=f"DH_D_PANEL_{re.sub(r'[^A-Z0-9]', '', d_key.upper())}",
                entity_key=d_key,
                img_key=panel[0],
                bg_color=img_meta[panel[0]],
                source_type="lab_photo",
                disease_context=d_key,
                specimen="PB",
                ref=f"2026 {d_key} 多視野綜合病例",
                target={"mode": "field"},
                custom_prompt="請綜合觀察此病例的多張周邊血抹片視野（細胞譜系分布與主要異常型態），輸入最可能的血液疾病（縮寫或全名皆可）：",
                panel_images=panel,
            ))

    print(f"Single-label lab files processed: {len(rel_files)}, questions emitted: {len(questions)}")
    return questions, img_meta


SLIDE_SCOPES = [
    {
        "id": "exp5",
        "label": "EXP [5] RBC Morphology",
        "shortLabel": "EXP [5] RBC",
        "subtitle": "紅血球異常型態、包涵體與寄生蟲",
        "entities": [
            "Hypochromia",
            "Spherocyte",
            "Ovalocyte",
            "Leptocyte",
            "Codocyte",
            "Stomatocyte",
            "Knizocyte",
            "Dacryocyte",
            "Keratocyte",
            "Schistocyte",
            "Drepanocyte",
            "Echinocyte",
            "Acanthocyte",
            "Howell-Jolly body",
            "Basophilic stippling",
            "Pappenheimer bodies",
            "Cabot ring",
            "Heinz bodies",
            "Orthochromatic normoblast",
            "Polychromatophilic normoblast",
            "Rouleaux formation",
            "Agglutination",
            "Malaria",
        ],
    },
    {
        "id": "exp7",
        "label": "EXP [7] WBC Morphology (I)",
        "shortLabel": "EXP [7] WBC (I)",
        "subtitle": "正常周邊血白血球與血小板",
        "entities": [
            "Band form",
            "Segmented neutrophil",
            "Eosinophil",
            "Basophil",
            "Small lymphocyte",
            "Large lymphocyte",
            "Monocyte",
            "Platelet",
            "Platelets on top of RBC",
        ],
    },
    {
        "id": "exp12",
        "label": "EXP [12] WBC Morphology (II)",
        "shortLabel": "EXP [12] WBC (II)",
        "subtitle": "白血球分化前期、毒性變化與異常包涵體",
        "entities": [
            "Myeloblast",
            "Promyelocyte",
            "Myelocyte",
            "Metamyelocyte",
            "Band form",
            "Segmented neutrophil",
            "Eosinophil",
            "Basophil",
            "Small lymphocyte",
            "Large lymphocyte",
            "Monocyte",
            "Plasma cell",
            "Pelger-Huët anomaly",
            "Hypersegmented neutrophil",
            "Barr body",
            "Pyknotic cell",
            "Toxic granules",
            "Alder-Reilly anomaly",
            "Chédiak-Higashi anomaly",
            "Döhle body",
            "May-Hegglin anomaly",
            "Auer rod",
            "LE cell",
            "Hairy cell",
            "Giant platelet",
            "Megakaryocyte",
            "Platelet",
            "AML",
            "ALL",
        ],
    },
    {
        "id": "exp13",
        "label": "EXP [13] 血球型態",
        "shortLabel": "EXP [13] 血球型態",
        "subtitle": "白血病、骨髓抹片與各譜系進階鑑別",
        "entities": [
            "Myeloblast",
            "Promyelocyte",
            "Myelocyte",
            "Eosinophilic myelocyte",
            "Metamyelocyte",
            "Band form",
            "Segmented neutrophil",
            "Eosinophil",
            "Basophil",
            "Monoblast",
            "Promonocyte",
            "Monocyte",
            "Lymphoblast",
            "Prolymphocyte",
            "Small lymphocyte",
            "Large lymphocyte",
            "Reactive lymphocyte",
            "Abnormal lymphocyte",
            "Smudge cell",
            "Hairy cell",
            "Plasma cell",
            "Flame cell",
            "Mott cell",
            "Pronormoblast",
            "Basophilic normoblast",
            "Polychromatophilic normoblast",
            "Orthochromatic normoblast",
            "Megakaryoblast",
            "Megakaryocyte",
            "Platelet",
            "Giant platelet",
            "Osteoblast",
            "Osteoclast",
            "Auer rod",
            "Döhle body",
            "Pelger-Huët anomaly",
            "Dacryocyte",
            "Schistocyte",
            "Rouleaux formation",
            "CML",
            "AML",
            "APL",
            "CMML",
            "AML-M4",
            "CLL",
            "ALL",
            "ATLL",
            "Multiple Myeloma",
            "Primary Myelofibrosis",
            "Essential Thrombocythemia",
            "MDS",
        ],
    },
]


def trim_slide_border(rgb_arr):
    """Trim PPT outer white/gray shadow borders cleanly when > 3% of pixels are bright border."""
    h, w, _ = rgb_arr.shape
    # Check if outer 2% is pure white or shadow frame (common in EXP 5)
    top_mean = float(np.mean(rgb_arr[:4, :, :]))
    bot_mean = float(np.mean(rgb_arr[-4:, :, :]))
    if top_mean > 245 or bot_mean < 120 or bot_mean > 245:
        crop_y = max(4, int(h * 0.045))
        crop_x = max(4, int(w * 0.035))
        return rgb_arr[crop_y : h - crop_y, crop_x : w - crop_x]
    return rgb_arr


def process_slides():
    """Curated unannotated hematology images extracted from the 4 lecture PDFs."""
    # (pdf_name, 1based_page, image_idx, entity_key, disease_ctx, specimen, custom_note, crop_half)
    manifest = [
        # --- EXP [5] RBC Morphology ---
        ("EXP [5] RBC Morphology.pdf", 7, 1, "Hypochromia", "RBC Morphology", "PB", "血紅素濃度下降，中央淡染區明顯擴大", None),
        ("EXP [5] RBC Morphology.pdf", 12, 0, "Spherocyte", "RBC Morphology", "PB", "球形紅血球（Hereditary spherocytosis），體積小、中央淡染區消失", None),
        ("EXP [5] RBC Morphology.pdf", 13, 0, "Ovalocyte", "RBC Morphology", "PB", "卵圓／橢圓形紅血球（Hereditary elliptocytosis）", None),
        ("EXP [5] RBC Morphology.pdf", 14, 0, "Leptocyte", "RBC Morphology", "PB", "薄細胞（Hypochromic、直徑增大但體積正常）", None),
        ("EXP [5] RBC Morphology.pdf", 15, 0, "Codocyte", "RBC Morphology", "PB", "靶狀細胞（Target cell，見於 Thalassemia、Hb S/C）", None),
        ("EXP [5] RBC Morphology.pdf", 16, 0, "Stomatocyte", "RBC Morphology", "PB", "口狀細胞（單面凹陷呈嘴唇裂隙狀）", None),
        ("EXP [5] RBC Morphology.pdf", 17, 0, "Knizocyte", "RBC Morphology", "PB", "捏扁狀紅血球（豬鼻子外觀，溶血性貧血）", None),
        ("EXP [5] RBC Morphology.pdf", 18, 0, "Dacryocyte", "RBC Morphology", "PB", "淚滴形細胞（髓外造血、骨髓纖維化、地中海貧血）", None),
        ("EXP [5] RBC Morphology.pdf", 19, 1, "Keratocyte", "RBC Morphology", "PB", "角膜狀細胞（Microangiopathic hemolytic anemia）", None),
        ("EXP [5] RBC Morphology.pdf", 20, 0, "Schistocyte", "RBC Morphology", "PB", "裂紅血球碎片（DIC、微血管溶血）", None),
        ("EXP [5] RBC Morphology.pdf", 21, 0, "Drepanocyte", "RBC Morphology", "PB", "鐮刀形細胞（Sickle cell anemia, Hb S）", None),
        ("EXP [5] RBC Morphology.pdf", 22, 0, "Echinocyte", "RBC Morphology", "PB", "刺狀細胞（Burr cell，表面排列規則等長小刺）", None),
        ("EXP [5] RBC Morphology.pdf", 23, 0, "Acanthocyte", "RBC Morphology", "PB", "棘細胞（Spur cell，2–10 根長短不一不規則鈍針突起）", None),
        ("EXP [5] RBC Morphology.pdf", 24, 0, "Howell-Jolly body", "RBC Morphology", "PB", "核殘留物 DNA（1–2 μm 單顆銳利深紫圓點）", None),
        ("EXP [5] RBC Morphology.pdf", 25, 0, "Basophilic stippling", "RBC Morphology", "PB", "核醣體 RNA 聚集（超過 10 顆細小藍紫點分散全細胞質）", None),
        ("EXP [5] RBC Morphology.pdf", 26, 0, "Pappenheimer bodies", "RBC Morphology", "PB", "含鐵血鐵質小體（5–8 顆小圓點叢聚一處）", None),
        ("EXP [5] RBC Morphology.pdf", 27, 0, "Cabot ring", "RBC Morphology", "PB", "紡錘微管殘留（紅紫色圓環或 8 字形構造）", None),
        ("EXP [5] RBC Morphology.pdf", 28, 1, "Heinz bodies", "RBC Morphology", "PB", "Supravital 活體染色顯現緊貼細胞膜邊緣的變性 Globin 顆粒（G6PD 缺乏）", None),
        ("EXP [5] RBC Morphology.pdf", 30, 0, "Orthochromatic normoblast", "RBC Morphology", "PB", "周邊血有核紅血球（NRBC）", None),
        ("EXP [5] RBC Morphology.pdf", 31, 0, "Rouleaux formation", "RBC Morphology", "PB", "高蛋白血症／多發性骨髓瘤導致紅血球呈緡錢狀排列", None),
        ("EXP [5] RBC Morphology.pdf", 32, 0, "Agglutination", "RBC Morphology", "PB", "冷凝集素／自體免疫溶血導致紅血球不規則成團凝集", None),
        ("EXP [5] RBC Morphology.pdf", 33, 0, "Malaria", "RBC Morphology", "PB", "瘧原蟲感染紅血球（Ring-form stage）", None),

        # --- EXP [7] WBC Morphology (I) ---
        ("EXP [7] WBC Morphology (I).pdf", 15, 6, "Segmented neutrophil", "Normal / Reactive PB", "PB", "正常分葉嗜中性球（2–5 葉核、粉色細胞質與均勻次級顆粒）", None),
        ("EXP [7] WBC Morphology (I).pdf", 16, 26, "Eosinophil", "Normal / Reactive PB", "PB", "正常嗜酸性球（兩葉八字核、橘紅色立體大顆粒）", None),
        ("EXP [7] WBC Morphology (I).pdf", 16, 27, "Eosinophil", "Normal / Reactive PB", "PB", "正常嗜酸性球", None),
        ("EXP [7] WBC Morphology (I).pdf", 17, 5, "Basophil", "Normal / Reactive PB", "PB", "正常嗜鹼性球（黑紫色粗大水溶顆粒遮蓋分葉核）", None),
        ("EXP [7] WBC Morphology (I).pdf", 19, 8, "Large lymphocyte", "Normal / Reactive PB", "PB", "大淋巴球（透明淺藍灰胞質、偏心圓核、可見少數紅紫顆粒）", None),
        ("EXP [7] WBC Morphology (I).pdf", 20, 8, "Small lymphocyte", "Normal / Reactive PB", "PB", "小淋巴球（直徑接近周邊 RBC，染色質圓密、胞質極少）", None),
        ("EXP [7] WBC Morphology (I).pdf", 22, 3, "Monocyte", "Normal / Reactive PB", "PB", "正常單核球（鬆散腎形核、灰藍胞質偶見空泡與偽足）", None),
        ("EXP [7] WBC Morphology (I).pdf", 27, 18, "Platelet", "Normal / Reactive PB", "PB", "血小板（2–4 μm 無核淡紫色顆粒小體）", None),
        ("EXP [7] WBC Morphology (I).pdf", 29, 7, "Platelets on top of RBC", "RBC Morphology", "PB", "與 Howell-Jolly body 易混淆：血小板壓在紅血球上方周圍具折光白暈", None),

        # --- EXP [12] WBC Morphology (II) ---
        ("EXP [12] WBC Morphology (II).pdf", 22, 0, "Pelger-Huët anomaly", "WBC Anomaly", "PB", "Pelger-Huët anomaly（雙葉太陽眼鏡核、核染色質極緻密）", None),
        ("EXP [12] WBC Morphology (II).pdf", 22, 2, "Pelger-Huët anomaly", "WBC Anomaly", "PB", "Pelger-Huët anomaly（對稱雙葉低分葉核）", None),
        ("EXP [12] WBC Morphology (II).pdf", 23, 1, "Pyknotic cell", "WBC Anomaly", "PB", "皺縮細胞（核碎裂成獨立緻密深紫圓團，見於感染或老舊標本）", None),
        ("EXP [12] WBC Morphology (II).pdf", 26, 1, "Toxic granules", "WBC Anomaly", "PB", "嗜中性球出現大量深藍紫色毒性顆粒（嚴重感染／敗血症）", None),
        ("EXP [12] WBC Morphology (II).pdf", 27, 0, "Alder-Reilly anomaly", "WBC Anomaly", "PB", "Alder-Reilly anomaly（巨大不均勻紅紫色顆粒，黏多醣貯積症指標）", None),
        ("EXP [12] WBC Morphology (II).pdf", 28, 1, "Chédiak-Higashi anomaly", "WBC Anomaly", "PB", "Chédiak-Higashi anomaly（巨大大小不一之融合異常溶酶體顆粒）", None),
        ("EXP [12] WBC Morphology (II).pdf", 30, 0, "Döhle body", "WBC Anomaly", "PB", "嗜中性球細胞質邊緣之淺藍色 RER 殘留小體（Döhle body）", None),
        ("EXP [12] WBC Morphology (II).pdf", 31, 1, "May-Hegglin anomaly", "WBC Anomaly", "PB", "May-Hegglin anomaly（較大清晰之淺藍 Döhle-like body 伴隨 Giant platelet）", None),
        ("EXP [12] WBC Morphology (II).pdf", 32, 1, "Auer rod", "AML", "BM", "未成熟骨髓芽球胞質內紅紫色針狀 Auer rod", None),
        ("EXP [12] WBC Morphology (II).pdf", 33, 2, "LE cell", "WBC Anomaly", "BM", "LE cell（嗜中性球吞噬均勻粉紅變性核物質並將分葉核擠至邊緣）", None),
        ("EXP [12] WBC Morphology (II).pdf", 34, 0, "Hairy cell", "HCL", "PB", "Hairy cell（細胞質周圍明顯毛狀／絨毛狀突起）", None),

        # --- EXP [13] 血球型態 (High-Res Clean Clinical Smears) ---
        ("EXP [13] 血球型態.pdf", 16, 1, "CML", "CML", "PB", "慢性期 CML：低倍可見顯著白血球上升、全分化階段顆粒球與嗜鹼／嗜酸球增多", None),
        ("EXP [13] 血球型態.pdf", 18, 1, "CML", "CML", "PB", "CML 抹片同時可見 Promyelocyte、Myelocyte、Metamyelocyte、Band 與 Segmented", None),
        ("EXP [13] 血球型態.pdf", 36, 1, "AML", "AML", "PB", "AML 抹片：大量均質未成熟骨髓芽球（Leukocytosis）併貧血與血小板低下", None),
        ("EXP [13] 血球型態.pdf", 43, 1, "Myeloblast", "AML", "PB", "NPM1 突變 AML 典型特徵：Cup-shaped / Cup-like nuclei 凹陷芽球核", None),
        ("EXP [13] 血球型態.pdf", 48, 1, "APL", "APL", "PB", "APL (FAB M3)：異常前骨髓球伴隨 Auer rods", None),
        ("EXP [13] 血球型態.pdf", 53, 1, "APL", "APL", "PB", "APL variant (Microgranular M3v)：典型雙葉蝴蝶翅膀／腎形核且顆粒微少", None),
        ("EXP [13] 血球型態.pdf", 58, 3, "Auer rod", "APL", "PB", "Hypergranular APL 常見成束針狀 Auer rods（Faggot cells）", None),
        ("EXP [13] 血球型態.pdf", 64, 1, "CMML", "CMML", "PB", "CMML：周邊血同時呈現單核球明顯增多與左移顆粒球", None),
        ("EXP [13] 血球型態.pdf", 72, 1, "AML-M4", "AML-M4", "PB", "AML (FAB M4)：單核球系（Monoblast / Promonocyte）與髓系細胞同時增生", None),
        ("EXP [13] 血球型態.pdf", 78, 1, "CLL", "CLL", "PB", "CLL 經典抹片：大量成熟外觀小淋巴球（Soccer-ball 粗凝染色質與核凹裂）", None),
        ("EXP [13] 血球型態.pdf", 91, 0, "Lymphoblast", "ALL (Burkitt L3)", "PB", "Burkitt lymphoma / ALL-L3：深藍胞質伴隨大量脂肪空泡", None),
        ("EXP [13] 血球型態.pdf", 95, 1, "Reactive lymphocyte", "Reactive PB", "PB", "EBV 傳染性單核球增多症：多形性反應性淋巴球，嗜鹼胞質包繞周圍紅血球", None),
        ("EXP [13] 血球型態.pdf", 109, 1, "Abnormal lymphocyte", "ATLL", "PB", "ATLL 經典 Flower cells（深裂多葉花瓣核異常淋巴球）", None),
        ("EXP [13] 血球型態.pdf", 110, 1, "ATLL", "ATLL", "PB", "ATLL (HTLV-1) 周邊血抹片：多形性深分葉花瓣核淋巴球（Flower cells）", None),
        ("EXP [13] 血球型態.pdf", 112, 0, "Hairy cell", "SMZL", "PB", "Splenic MZL / Villous lymphocyte（極性細絲絨毛狀突起）", None),
        ("EXP [13] 血球型態.pdf", 120, 1, "Plasma cell", "Multiple Myeloma", "BM", "多發性骨髓瘤（雙核與偏心漿細胞）", None),
        ("EXP [13] 血球型態.pdf", 128, 1, "Primary Myelofibrosis", "Primary Myelofibrosis", "PB", "原發性骨髓纖維化：周邊血出現 Bare megakaryocyte nucleus 與多顆 Tear drop RBC", None),
        ("EXP [13] 血球型態.pdf", 140, 1, "MDS", "MDS", "PB", "MDS (5q- syndrome)：周邊血同時出現 Bare megakaryocyte nucleus、Giant PLT 與低顆粒 Gray PLT", None),
        ("EXP [13] 血球型態.pdf", 161, 0, "Osteoblast", "BM Stromal Cells", "BM", "骨髓成骨細胞（成群出現、核極偏心、高爾基蒼白區遠離細胞核）", "left"),
        ("EXP [13] 血球型態.pdf", 161, 0, "Osteoclast", "BM Stromal Cells", "BM", "骨髓蝕骨細胞（極巨大且具有多顆彼此獨立分離的圓形小核）", "right"),
        ("EXP [13] 血球型態.pdf", 164, 2, "Flame cell", "Multiple Myeloma", "BM", "Flame cell（細胞質外緣呈火焰般紅色，常見於 IgA 骨髓瘤）", None),
        ("EXP [13] 血球型態.pdf", 164, 3, "Mott cell", "Multiple Myeloma", "BM", "Mott cell（細胞質內充滿成串免疫球蛋白 Russell bodies 空泡）", None),
    ]

    doc_cache = {}
    questions = []
    img_meta = {}
    saved_xrefs = {}

    for idx, (pdf_name, p1, im_idx, entity_key, disease_ctx, specimen, note, crop_half) in enumerate(manifest):
        if pdf_name not in doc_cache:
            doc_cache[pdf_name] = pymupdf.open(os.path.join(SLIDES_DIR, pdf_name))
        doc = doc_cache[pdf_name]
        page = doc[p1 - 1]
        imgs = page.get_images(full=True)
        xref = imgs[im_idx][0]
        cache_key = (xref, crop_half)
        if cache_key in saved_xrefs:
            safe_key, bg_color = saved_xrefs[cache_key]
        else:
            pix = pymupdf.Pixmap(doc, xref)
            if pix.n - pix.alpha > 3:
                pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
            pil = Image.frombytes("RGB" if pix.n == 3 else "RGBA", (pix.width, pix.height), pix.samples).convert("RGB")
            arr = np.array(pil)
            if crop_half == "left":
                arr = arr[:, : arr.shape[1] // 2]
            elif crop_half == "right":
                arr = arr[:, arr.shape[1] // 2 :]
            if pdf_name.startswith("EXP [5]") or pdf_name.startswith("EXP [7]") or pdf_name.startswith("EXP [12]"):
                arr = trim_slide_border(arr)
            bg_color = compute_outer_bg_color(arr)
            safe_key = f"slide_{idx + 1:03d}.webp"
            save_webp(Image.fromarray(arr), os.path.join(IMAGES_OUT_DIR, safe_key), max_dim=1100, quality=80)
            img_meta[safe_key] = bg_color
            saved_xrefs[cache_key] = (safe_key, bg_color)

        qid = f"DH_SL_{idx + 1:03d}"
        q = build_question_item(
            qid=qid,
            entity_key=entity_key,
            img_key=safe_key,
            bg_color=bg_color,
            source_type="slides",
            disease_context=disease_ctx,
            specimen=specimen,
            ref=f"{pdf_name} p.{p1}",
            target={"mode": "field"},
            extra_note=note,
        )
        questions.append(q)

    print(f"Slide items extracted: {len(questions)}")
    return questions, img_meta


def main():
    os.makedirs(IMAGES_OUT_DIR, exist_ok=True)
    os.makedirs(IMPORT_OUT_DIR, exist_ok=True)

    # Clear previously generated webp files to keep zero orphans
    for fn in os.listdir(IMAGES_OUT_DIR):
        if fn.lower().endswith(".webp"):
            os.remove(os.path.join(IMAGES_OUT_DIR, fn))

    multi_files = []
    single_files = []
    for root, _, files in os.walk(DATA_DIR):
        for f in sorted(files):
            if not f.lower().endswith((".tif", ".tiff", ".jpg", ".jpeg", ".png")):
                continue
            rel = os.path.relpath(os.path.join(root, f), ROOT)
            stem = os.path.splitext(f)[0]
            if re.search(r"\([A-E]\)", stem):
                multi_files.append(rel)
            else:
                single_files.append(rel)

    q_multi, m_multi = process_multi_cell_tifs(multi_files)
    q_single, m_single = process_single_lab_files(single_files)
    q_slides, m_slides = process_slides()

    all_questions = q_single + q_multi + q_slides

    # Build taxonomy payload for Atlas & Differential Compare
    taxonomy_payload = {}
    for k, v in {**CELL_TAXONOMY, **DISEASE_TAXONOMY}.items():
        taxonomy_payload[k] = {
            "canonicalAnswer": v["canonicalAnswer"],
            "acceptedSynonyms": v["acceptedSynonyms"],
            "chineseName": v["chineseName"],
            "qType": v["qType"],
            "lineage": v["lineage"],
            "morphology": v["morphology"],
            "confusedWith": v["confusedWith"],
            "explanation": v["explanation"],
        }

    # 1. Write local zero-import JS files (banks/hematology-diff/questions.js & banks/local.js)
    local_questions = []
    for q in all_questions:
        qc = dict(q)
        qc["image"] = f"banks/hematology-diff/images/{q['image']}"
        if q.get("panelImages"):
            qc["panelImages"] = [f"banks/hematology-diff/images/{pi}" for pi in q["panelImages"]]
        local_questions.append(qc)

    subject_meta = {
        "id": "hematology-diff",
        "name": "血液學實驗 — 血球型態辨識",
        "subtitle": "RBC · WBC · 骨髓與白血病抹片",
        "description": "整合實驗課高解析實拍抹片與四份講義圖譜，支援防背圖隨機旋轉縮放、英文拼字批改與易混淆血球並排比較。",
        "lineages": LINEAGE_ORDER,
        "lineageLabels": LINEAGE_LABELS,
        "slideScopes": SLIDE_SCOPES,
    }

    q_js_path = os.path.join(BANK_SUBDIR, "questions.js")
    with open(q_js_path, "w", encoding="utf-8") as fp:
        fp.write("window.DiffHelper && window.DiffHelper.registerQuestions('hematology-diff', ")
        fp.write(json.dumps({"questions": local_questions, "taxonomy": taxonomy_payload}, ensure_ascii=False))
        fp.write(");\n")

    local_js_path = os.path.join(BANKS_DIR, "local.js")
    local_subject = dict(subject_meta)
    local_subject["dataFile"] = "banks/hematology-diff/questions.js"
    with open(local_js_path, "w", encoding="utf-8") as fp:
        fp.write("window.DiffHelper && window.DiffHelper.registerSubjects([")
        fp.write(json.dumps(local_subject, ensure_ascii=False))
        fp.write("]);\n")

    # 2. Write portable single-file JSON (題庫匯入檔/hematology-diff.json)
    # Re-encode WebPs slightly smaller for portable JSON if needed so total JSON stays fast to import/sync
    images_b64 = {}
    used_img_keys = set()
    for q in all_questions:
        used_img_keys.add(q["image"])
        for pi in q.get("panelImages") or []:
            used_img_keys.add(pi)

    for key in sorted(used_img_keys):
        img_p = os.path.join(IMAGES_OUT_DIR, key)
        with Image.open(img_p) as im:
            w, h = im.size
            if max(w, h) > 960:
                scale = 960 / float(max(w, h))
                im = im.resize((int(round(w * scale)), int(round(h * scale))), Image.Resampling.LANCZOS)
            from io import BytesIO
            buf = BytesIO()
            im.save(buf, "WEBP", quality=74, method=4)
            images_b64[key] = "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

    bank_json = {
        "format": "diffhelper-bank",
        "version": 1,
        "updatedAt": "2026-12-01T15:45:00Z",
        "subject": subject_meta,
        "taxonomy": taxonomy_payload,
        "images": images_b64,
        "questions": all_questions,
    }
    json_out_path = os.path.join(IMPORT_OUT_DIR, "hematology-diff.json")
    with open(json_out_path, "w", encoding="utf-8") as fp:
        json.dump(bank_json, fp, ensure_ascii=False)

    size_mb = os.path.getsize(json_out_path) / (1024 * 1024)
    print(f"DONE! Total questions: {len(all_questions)}, unique images: {len(images_b64)}, JSON size: {size_mb:.2f} MB")


if __name__ == "__main__":
    main()
