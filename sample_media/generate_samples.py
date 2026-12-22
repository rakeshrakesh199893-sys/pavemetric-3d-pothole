"""
Generates realistic asphalt road pothole test scenes with EXACT mathematically known
physical areas (via coplanar A4 21x29.7 cm calibration sheets and perspective warp) plus
a moving-camera road inspection MP4 video so both photo & video pipelines can be tested
and verified quantitatively immediately out of the box.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import List, Tuple

import cv2
import numpy as np

OUT_DIR = Path(__file__).resolve().parent
OUT_DIR.mkdir(parents=True, exist_ok=True)


def _make_asphalt(w: int, h: int, seed: int = 42, base_val: int = 112) -> np.ndarray:
    rng = np.random.default_rng(seed)
    base = np.full((h, w, 3), (base_val + 4, base_val + 1, base_val - 2), dtype=np.float32)

    # Multi-scale granular asphalt aggregate noise
    n1 = rng.normal(0, 14, (h, w)).astype(np.float32)
    n2 = cv2.resize(rng.normal(0, 11, (h // 3, w // 3)).astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
    n3 = cv2.resize(rng.normal(0, 9, (h // 10, w // 10)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
    grain = 0.50 * n1 + 0.30 * n2 + 0.20 * n3
    for c in range(3):
        base[:, :, c] += grain

    # Subtle weathered tarmac mottling & tire track streaks
    y_grid = np.linspace(-1, 1, h)[:, None]
    x_grid = np.linspace(-1, 1, w)[None, :]
    vignette = -10.0 * (0.4 * x_grid ** 2 + 0.35 * y_grid ** 2)
    base += vignette[:, :, None]

    # Tiny bright mineral flecks
    specks = rng.random((h, w)) > 0.965
    base[specks] += rng.uniform(22, 48, int(specks.sum()))[:, None]
    return np.clip(base, 0, 255).astype(np.uint8)


def _irregular_polygon(cx: float, cy: float, rx: float, ry: float, n_pts: int = 28, seed: int = 7, jagged: float = 0.26) -> np.ndarray:
    rng = np.random.default_rng(seed)
    angles = np.linspace(0, 2 * math.pi, n_pts, endpoint=False)
    # Smooth radial harmonics + sharp spalling jags
    phase1, phase2, phase3 = rng.uniform(0, 2 * math.pi, 3)
    radii = (
        1.0
        + jagged * 0.48 * np.sin(2 * angles + phase1)
        + jagged * 0.36 * np.sin(3 * angles + phase2)
        + jagged * 0.28 * np.cos(5 * angles + phase3)
        + rng.normal(0, jagged * 0.24, n_pts)
    )
    radii = np.clip(radii, 0.48, 1.42)
    xs = cx + rx * radii * np.cos(angles)
    ys = cy + ry * radii * np.sin(angles)
    return np.stack([xs, ys], axis=1).astype(np.int32)


def _paint_pothole(img: np.ndarray, poly: np.ndarray, seed: int = 11) -> np.ndarray:
    h, w = img.shape[:2]
    rng = np.random.default_rng(seed)
    mask = np.zeros((h, w), dtype=np.uint8)
    cv2.fillPoly(mask, [poly], 255)

    # Distance from rim for recessed depth shading
    dist = cv2.distanceTransform(mask, cv2.DIST_L2, 5)
    max_d = max(1.0, float(dist.max()))
    depth = np.clip(dist / max_d, 0.0, 1.0)

    # Exposed rough gravel/earthy sub-base inside pothole
    gravel = np.zeros((h, w, 3), dtype=np.float32)
    g_n = rng.normal(0, 24, (h, w)).astype(np.float32)
    g_c = cv2.resize(rng.normal(0, 18, (max(8, h // 4), max(8, w // 4))).astype(np.float32), (w, h))
    rough = 0.62 * g_n + 0.38 * g_c
    # Darker brown-gray recessed asphalt cavity
    gravel[:, :, 0] = 36 + (1.0 - depth) * 28 + rough  # B
    gravel[:, :, 1] = 41 + (1.0 - depth) * 26 + rough  # G
    gravel[:, :, 2] = 49 + (1.0 - depth) * 24 + rough  # R

    # Chipped pebble stones inside cavity
    stones = (mask > 0) & (rng.random((h, w)) > 0.90)
    gravel[stones] += rng.uniform(28, 70, int(stones.sum()))[:, None]
    gravel = np.clip(gravel, 10, 185)

    # Subtle directional shadow inside top-left rim + brighter broken spalled outer lip
    soft_mask = cv2.GaussianBlur(mask.astype(np.float32) / 255.0, (5, 5), 1.0)[:, :, None]
    out = img.astype(np.float32) * (1.0 - soft_mask) + gravel * soft_mask

    # Spalled lighter cracked rim ring
    rim_outer = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
    rim_ring = ((rim_outer > 0) & (mask == 0)).astype(np.float32)
    rim_ring = cv2.GaussianBlur(rim_ring, (5, 5), 0.9)[:, :, None]
    out = out + rim_ring * 20.0
    cv2.polylines(out, [poly], True, (24, 26, 30), 2, cv2.LINE_AA)

    return np.clip(out, 0, 255).astype(np.uint8)


def _paint_a4_sheet(img: np.ndarray, top_left: Tuple[int, int], width_px: int, angle_deg: float = 0.0) -> List[List[float]]:
    """Draws a flat white A4 sheet (21 x 29.7 cm) on asphalt and returns its 4 corners."""
    h_px = int(round(width_px * (29.7 / 21.0)))
    cx = top_left[0] + width_px / 2.0
    cy = top_left[1] + h_px / 2.0
    rect = np.array(
        [
            [-width_px / 2.0, -h_px / 2.0],
            [width_px / 2.0, -h_px / 2.0],
            [width_px / 2.0, h_px / 2.0],
            [-width_px / 2.0, h_px / 2.0],
        ],
        dtype=np.float32,
    )
    rad = math.radians(angle_deg)
    rot = np.array([[math.cos(rad), -math.sin(rad)], [math.sin(rad), math.cos(rad)]], dtype=np.float32)
    quad = rect @ rot.T + np.array([cx, cy], dtype=np.float32)
    # Soft thin paper contact shadow
    cv2.fillConvexPoly(img, (quad + np.array([3, 4])).astype(np.int32), (62, 62, 62))
    # Matte bright A4 sheet
    paper_mask = np.zeros(img.shape[:2], dtype=np.uint8)
    cv2.fillConvexPoly(paper_mask, quad.astype(np.int32), 255)
    noise = np.random.default_rng(123).normal(0, 2.2, img.shape[:2]).astype(np.float32)
    sheet = np.clip(np.stack([238 + noise, 240 + noise, 241 + noise], axis=2), 215, 252).astype(np.uint8)
    img[paper_mask > 0] = sheet[paper_mask > 0]
    cv2.polylines(img, [quad.astype(np.int32)], True, (182, 185, 190), 1, cv2.LINE_AA)
    return quad.round(1).tolist()


def _paint_shadow(img: np.ndarray, poly: np.ndarray, strength: float = 0.62) -> np.ndarray:
    """Paints a cast shadow (preserves asphalt texture, shifts slightly cooler/bluer)."""
    mask = np.zeros(img.shape[:2], dtype=np.float32)
    cv2.fillPoly(mask, [poly], 1.0)
    mask = cv2.GaussianBlur(mask, (15, 15), 4.5)[:, :, None]
    out = img.astype(np.float32)
    mult = np.array([strength * 1.12, strength * 1.0, strength * 0.94], dtype=np.float32)
    shadowed = out * mult
    return np.clip(out * (1.0 - mask) + shadowed * mask, 0, 255).astype(np.uint8)


def _paint_puddle(img: np.ndarray, poly: np.ndarray) -> np.ndarray:
    """Paints a smooth reflective rainwater puddle with subtle sky-blue reflection & specular glint."""
    h, w = img.shape[:2]
    mask = np.zeros((h, w), dtype=np.uint8)
    cv2.fillPoly(mask, [poly], 255)
    soft = cv2.GaussianBlur(mask.astype(np.float32) / 255.0, (9, 9), 2.2)[:, :, None]

    # Smooth sky-tinted water surface (low texture)
    y_norm = np.linspace(0, 1, h)[:, None]
    water = np.zeros((h, w, 3), dtype=np.float32)
    water[:, :, 0] = 112 + 30 * (1 - y_norm)  # Blue reflection
    water[:, :, 1] = 88 + 20 * (1 - y_norm)
    water[:, :, 2] = 66 + 15 * (1 - y_norm)
    # Specular cloud glare streaks
    x, y, bw, bh = cv2.boundingRect(poly)
    cv2.ellipse(water, (x + int(bw * 0.48), y + int(bh * 0.34)), (max(8, bw // 4), max(4, bh // 11)), -12, 0, 360, (238, 240, 244), -1)
    water = cv2.GaussianBlur(water, (9, 9), 2.5)
    out = img.astype(np.float32) * (1.0 - soft * 0.92) + water * (soft * 0.92)
    return np.clip(out, 0, 255).astype(np.uint8)


def _paint_crack(img: np.ndarray, pts: List[Tuple[int, int]], thickness: int = 5) -> np.ndarray:
    arr = np.array(pts, dtype=np.int32)
    cv2.polylines(img, [arr], False, (34, 34, 36), thickness, cv2.LINE_AA)
    return img


def _paint_patch(img: np.ndarray, x1: int, y1: int, x2: int, y2: int) -> np.ndarray:
    """Paints a smooth dark rectangular repaired asphalt patch."""
    patch = np.full((y2 - y1, x2 - x1, 3), (58, 57, 56), dtype=np.float32)
    noise = np.random.default_rng(77).normal(0, 2.5, (y2 - y1, x2 - x1)).astype(np.float32)
    patch += noise[:, :, None]
    img[y1:y2, x1:x2] = np.clip(patch, 0, 255).astype(np.uint8)
    return img


def _paint_lane_markings(img: np.ndarray, y_center: int, color=(230, 232, 235)) -> np.ndarray:
    h, w = img.shape[:2]
    for x in range(20, w, 150):
        cv2.rectangle(img, (x, y_center - 8), (min(w, x + 78), y_center + 8), color, -1)
    return img


def generate_all() -> None:
    gt = {}
    W, H = 960, 640

    # --- Scene 1: Calibrated Single Pothole with exact A4 sheet ---
    img1 = _make_asphalt(W, H, seed=101, base_val=118)
    p1 = _irregular_polygon(420, 330, 145, 108, n_pts=32, seed=14, jagged=0.28)
    img1 = _paint_pothole(img1, p1, seed=21)
    # 1 cm = 5.0 px  -> A4 is 105 x 148.5 px
    px_per_cm_1 = 5.0
    quad1 = _paint_a4_sheet(img1, (690, 240), int(21.0 * px_per_cm_1), angle_deg=4.0)
    m1 = np.zeros((H, W), dtype=np.uint8)
    cv2.fillPoly(m1, [p1], 255)
    area1_cm2 = round(float(cv2.countNonZero(m1)) / (px_per_cm_1 ** 2), 1)
    cv2.imwrite(str(OUT_DIR / "calibrated_single_pothole.jpg"), img1, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    gt["calibrated_single_pothole.jpg"] = {
        "title": "Calibrated Single Pothole (A4 Reference)",
        "description": f"Top-down weathered asphalt with one jagged pothole and flat A4 sheet (exact ground truth: {area1_cm2} cm²).",
        "ground_truth_area_cm2": area1_cm2,
        "ground_truth_count": 1,
        "has_a4": True,
        "a4_quad": quad1,
        "cal_mode": "auto",
    }

    # --- Scene 2: Shadow, Water Puddle, Crack & Repaired Patch Stress Test ---
    img2 = _make_asphalt(W, H, seed=202, base_val=124)
    p2 = _irregular_polygon(295, 345, 128, 96, n_pts=30, seed=31, jagged=0.30)
    img2 = _paint_pothole(img2, p2, seed=32)
    # Smooth reflective puddle on the right (should be REJECTED!)
    puddle = _irregular_polygon(690, 390, 122, 82, n_pts=24, seed=33, jagged=0.20)
    img2 = _paint_puddle(img2, puddle)
    # Cast shadow strip across upper background (should be REJECTED!)
    shadow = np.array([[50, 90], [420, 70], [460, 175], [80, 195]], dtype=np.int32)
    img2 = _paint_shadow(img2, shadow, strength=0.60)
    # Thin diagonal crack (should be REJECTED as crack!)
    img2 = _paint_crack(img2, [(510, 80), (545, 155), (535, 225), (578, 305), (562, 375)], thickness=6)
    # Flat dark repaired asphalt patch
    img2 = _paint_patch(img2, 700, 95, 860, 215)
    # Add A4 sheet at bottom center for scale
    px_per_cm_2 = 4.6
    _paint_a4_sheet(img2, (460, 445), int(21.0 * px_per_cm_2), angle_deg=-3.0)
    m2 = np.zeros((H, W), dtype=np.uint8)
    cv2.fillPoly(m2, [p2], 255)
    area2_cm2 = round(float(cv2.countNonZero(m2)) / (px_per_cm_2 ** 2), 1)
    cv2.imwrite(str(OUT_DIR / "shadow_puddle_stress_test.jpg"), img2, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    gt["shadow_puddle_stress_test.jpg"] = {
        "title": "Shadow, Puddle & Crack Stress Test",
        "description": "Contains 1 real pothole alongside a cast shadow, reflective puddle, linear crack & smooth patch to verify false-positive rejection.",
        "ground_truth_area_cm2": area2_cm2,
        "ground_truth_count": 1,
        "has_a4": True,
        "cal_mode": "auto",
    }

    # --- Scene 3: Multi-Pothole Highway Lane (3 severities) ---
    img3 = _make_asphalt(W, H, seed=303, base_val=116)
    img3 = _paint_lane_markings(img3, 95, color=(226, 229, 232))
    p3a = _irregular_polygon(230, 315, 118, 92, n_pts=30, seed=41, jagged=0.27)
    p3b = _irregular_polygon(560, 250, 78, 62, n_pts=26, seed=42, jagged=0.25)
    p3c = _irregular_polygon(645, 455, 62, 48, n_pts=24, seed=43, jagged=0.24)
    for idx_s, poly in enumerate([p3a, p3b, p3c]):
        img3 = _paint_pothole(img3, poly, seed=50 + idx_s)
    px_per_cm_3 = 4.2
    _paint_a4_sheet(img3, (790, 220), int(21.0 * px_per_cm_3), angle_deg=6.0)
    m3 = np.zeros((H, W), dtype=np.uint8)
    for poly in [p3a, p3b, p3c]:
        cv2.fillPoly(m3, [poly], 255)
    area3_cm2 = round(float(cv2.countNonZero(m3)) / (px_per_cm_3 ** 2), 1)
    cv2.imwrite(str(OUT_DIR / "multi_pothole_highway.jpg"), img3, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    gt["multi_pothole_highway.jpg"] = {
        "title": "Multi-Pothole Highway Lane (3 Severities)",
        "description": f"Three distinct irregular potholes (Low, Moderate & Severe) with A4 reference (total ground truth: {area3_cm2} cm²).",
        "ground_truth_area_cm2": area3_cm2,
        "ground_truth_count": 3,
        "has_a4": True,
        "cal_mode": "auto",
    }

    # --- Scene 4: Perspective-Tilted Road View (Tests 4-Point Homography!) ---
    base4 = _make_asphalt(W, H, seed=404, base_val=120)
    p4 = _irregular_polygon(430, 320, 140, 102, n_pts=30, seed=61, jagged=0.28)
    base4 = _paint_pothole(base4, p4, seed=62)
    px_per_cm_4 = 5.0
    _paint_a4_sheet(base4, (660, 245), int(21.0 * px_per_cm_4), angle_deg=0.0)
    m4 = np.zeros((H, W), dtype=np.uint8)
    cv2.fillPoly(m4, [p4], 255)
    area4_cm2 = round(float(cv2.countNonZero(m4)) / (px_per_cm_4 ** 2), 1)
    # Apply realistic ~32-degree camera tilt homography warp
    src_pts = np.float32([[0, 0], [W, 0], [W, H], [0, H]])
    dst_pts = np.float32([[150, 75], [W - 150, 75], [W, H - 15], [0, H - 15]])
    H_tilt = cv2.getPerspectiveTransform(src_pts, dst_pts)
    img4 = cv2.warpPerspective(base4, H_tilt, (W, H), borderMode=cv2.BORDER_REPLICATE)
    cv2.imwrite(str(OUT_DIR / "tilted_perspective_pothole.jpg"), img4, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    gt["tilted_perspective_pothole.jpg"] = {
        "title": "Perspective-Tilted Camera Shot (~32° Tilt)",
        "description": f"Tests homography rectification on an angled road frame with skewed A4 sheet (exact planar ground truth: {area4_cm2} cm²).",
        "ground_truth_area_cm2": area4_cm2,
        "ground_truth_count": 1,
        "has_a4": True,
        "cal_mode": "auto",
    }

    # --- Scene 5: Uncalibrated Large Crater (Tests px² Only Guardrail!) ---
    img5 = _make_asphalt(W, H, seed=505, base_val=110)
    p5 = _irregular_polygon(485, 325, 195, 138, n_pts=34, seed=71, jagged=0.31)
    img5 = _paint_pothole(img5, p5, seed=72)
    img5 = _paint_lane_markings(img5, 560, color=(215, 165, 38))
    cv2.imwrite(str(OUT_DIR / "uncalibrated_large_crater.jpg"), img5, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    gt["uncalibrated_large_crater.jpg"] = {
        "title": "Uncalibrated Road Crater (px² Guardrail)",
        "description": "No reference sheet present — verifies PaveMetric strictly reports px² only without fabricating physical cm².",
        "ground_truth_area_cm2": None,
        "ground_truth_count": 1,
        "has_a4": False,
        "cal_mode": "none",
    }

    # --- Sample Video: Moving Dashcam/Overhead Road Pass (MP4) ---
    vw, vh = 640, 420
    big_h = 1500
    strip = _make_asphalt(vw, big_h, seed=606, base_val=116)
    strip = _paint_lane_markings(strip, 70, color=(226, 229, 232))
    # Rotate lane marking vertically to look like driving forward down a road
    cv2.line(strip, (vw // 2, 0), (vw // 2, big_h), (235, 178, 42), 5)
    for y_dash in range(0, big_h, 120):
        cv2.line(strip, (55, y_dash), (55, y_dash + 65), (230, 232, 235), 6)
        cv2.line(strip, (vw - 55, y_dash), (vw - 55, y_dash + 65), (230, 232, 235), 6)

    vid_p1 = _irregular_polygon(205, 300, 74, 56, n_pts=26, seed=81, jagged=0.27)
    vid_p2 = _irregular_polygon(445, 730, 88, 64, n_pts=28, seed=82, jagged=0.29)
    vid_p3 = _irregular_polygon(220, 1140, 60, 46, n_pts=24, seed=83, jagged=0.25)
    for i, vp in enumerate([vid_p1, vid_p2, vid_p3]):
        strip = _paint_pothole(strip, vp, seed=90 + i)
    _paint_a4_sheet(strip, (470, 250), int(21.0 * 3.1), angle_deg=0.0)

    vid_path = OUT_DIR / "sample_road_pass.mp4"
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(vid_path), fourcc, 15.0, (vw, vh))
    n_vid_frames = 90  # 6 seconds at 15 fps
    for f in range(n_vid_frames):
        t = f / float(n_vid_frames - 1)
        y_top = int(round((1.0 - t) * (big_h - vh)))
        frame = strip[y_top : y_top + vh, :].copy()
        writer.write(frame)
    writer.release()

    with open(OUT_DIR / "ground_truth.json", "w", encoding="utf-8") as fp:
        json.dump(gt, fp, indent=2)

    print("Generated 5 sample road images + ground_truth.json + sample_road_pass.mp4")


if __name__ == "__main__":
    generate_all()
