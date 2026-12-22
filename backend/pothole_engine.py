"""
PaveMetric 3D — High-Accuracy Road Pothole Instance Segmentation & Area Measurement Engine.

Directly addresses key limitations identified in the UBCA398J Zeroth Review PDF:
  1. Bounding-box overestimation [5]: extracts pixel-exact irregular polygon masks and
     reports exact Box Area vs. Mask Area (% overestimation eliminated).
  2. Shadow / puddle / crack / patch false positives [9, 14]: applies CIELAB illumination
     normalization, multi-scale Black-Hat cavity detection, exposed-aggregate texture
     verification, and a 7-feature rejection classifier with inspectable explanations.
  3. Scale & perspective distortion [10]: computes 4-point planar homography rectification
     via cv2.getPerspectiveTransform from either auto-detected A4/card markers or manual
     corner clicks. Strictly reports px² only when uncalibrated.
  4. Hardware dependency [1, 2, 8, 12, 13]: runs on standard photos, videos (with IoU
     multi-frame tracking), and live camera streams — zero LiDAR/drone/GPS required.
  5. Optional deep-learning plug-in: auto-loads fine-tuned YOLOv8-Seg weights at
     backend/models/pothole_yolov8_seg_best.pt when present, and uses yolov8n.pt (if
     available) to mask non-road distractors (cars, people, motorcycles, trucks).
"""

from __future__ import annotations

import base64
import math
import os
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "models"
CUSTOM_SEG_WEIGHTS = MODELS_DIR / "pothole_yolov8_seg_best.pt"
DISTRACTOR_WEIGHTS = MODELS_DIR / "yolov8n.pt"
# Fallback check to sibling project's pretrained COCO detector only for road-distractor masking
FALLBACK_COCO = BASE_DIR.parent.parent / "smart-waste-segregation" / "backend" / "models" / "yolov8n.pt"

DISTRACTOR_COCO_IDS = {0, 1, 2, 3, 5, 7, 16, 17}  # person, bicycle, car, motorcycle, bus, truck, dog, horse


def _encode_jpeg(img_bgr: np.ndarray, quality: int = 84) -> str:
    ok, buf = cv2.imencode(".jpg", img_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        raise ValueError("Failed to encode image")
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def _order_quad_points(pts: np.ndarray) -> np.ndarray:
    """Orders 4 (x, y) points consistently: [top-left, top-right, bottom-right, bottom-left]."""
    pts = np.array(pts, dtype=np.float32).reshape(4, 2)
    s = pts.sum(axis=1)
    diff = np.diff(pts, axis=1).reshape(-1)
    ordered = np.zeros((4, 2), dtype=np.float32)
    ordered[0] = pts[np.argmin(s)]      # TL
    ordered[2] = pts[np.argmax(s)]      # BR
    ordered[1] = pts[np.argmin(diff)]   # TR
    ordered[3] = pts[np.argmax(diff)]   # BL
    return ordered


def _severity_for_area(
    area_cm2: Optional[float],
    frame_pct: float,
) -> Dict[str, Any]:
    if area_cm2 is not None:
        if area_cm2 < 500.0:
            return {
                "level": "Low",
                "color": "#10B981",
                "action": "Monitor in routine patrol; schedule cold-patch sealing.",
            }
        if area_cm2 < 1500.0:
            return {
                "level": "Moderate",
                "color": "#F59E0B",
                "action": "Prioritize municipal repair within 7–14 days; mark hazard.",
            }
        return {
            "level": "Severe",
            "color": "#EF4444",
            "action": "Immediate hazard cone & emergency full-depth patching.",
        }
    # Uncalibrated fallback based on relative frame share
    if frame_pct < 2.5:
        return {
            "level": "Low",
            "color": "#10B981",
            "action": "Calibrate with A4/card for exact cm² grading (low frame share).",
        }
    if frame_pct < 7.5:
        return {
            "level": "Moderate",
            "color": "#F59E0B",
            "action": "Calibrate with A4/card for exact cm² grading (moderate frame share).",
        }
    return {
        "level": "Severe",
        "color": "#EF4444",
        "action": "Calibrate with A4/card immediately (large damaged road area).",
    }


def _compute_box_iou(a: List[float], b: List[float]) -> float:
    x1 = max(a[0], b[0])
    y1 = max(a[1], b[1])
    x2 = min(a[2], b[2])
    y2 = min(a[3], b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    if inter <= 0.0:
        return 0.0
    area_a = max(1.0, (a[2] - a[0]) * (a[3] - a[1]))
    area_b = max(1.0, (b[2] - b[0]) * (b[3] - b[1]))
    return inter / (area_a + area_b - inter)


class PotholeMeasurementEngine:
    """Hybrid deep-learning + calibrated OpenCV instance segmentation engine."""

    def __init__(self) -> None:
        self.device = "cpu"
        self.seg_model = None
        self.distractor_model = None
        self.mode = "hybrid_cv"
        self.model_name = "Multi-Cue CV + Homography Segmentation"
        self._load_models()

    def _load_models(self) -> None:
        # Attempt torch device detection
        try:
            import torch

            self.device = "cuda" if torch.cuda.is_available() else "cpu"
        except Exception:
            self.device = "cpu"

        # Tier 1: Custom fine-tuned YOLOv8-Seg pothole model
        if CUSTOM_SEG_WEIGHTS.exists():
            try:
                from ultralytics import YOLO

                self.seg_model = YOLO(str(CUSTOM_SEG_WEIGHTS))
                self.mode = "yolov8_seg_custom"
                self.model_name = f"Fine-tuned YOLOv8-Seg ({CUSTOM_SEG_WEIGHTS.name})"
            except Exception as exc:
                print(f"[PaveMetric] Could not load custom YOLOv8-Seg: {exc}")

        # Tier 2: Pretrained COCO detector solely to mask cars/people/motorcycles out of road surface
        coco_path = DISTRACTOR_WEIGHTS if DISTRACTOR_WEIGHTS.exists() else (
            FALLBACK_COCO if FALLBACK_COCO.exists() else None
        )
        if coco_path is not None:
            try:
                from ultralytics import YOLO

                self.distractor_model = YOLO(str(coco_path))
                if self.seg_model is None:
                    self.model_name = "Hybrid YOLOv8 Road-Mask + Multi-Cue Cavity Seg"
            except Exception:
                self.distractor_model = None

    def health(self) -> Dict[str, Any]:
        return {
            "ready": True,
            "mode": self.mode,
            "model_name": self.model_name,
            "device": self.device,
            "custom_seg_loaded": self.seg_model is not None,
            "distractor_mask_loaded": self.distractor_model is not None,
            "supported_inputs": ["image", "batch", "video", "camera"],
            "calibration_modes": ["none", "auto", "homography", "line"],
        }

    # ------------------------------------------------------------------
    # Sky & non-road distractor masking
    # ------------------------------------------------------------------
    def _build_road_valid_mask(
        self,
        img_bgr: np.ndarray,
        enable_distractor_mask: bool = True,
    ) -> Tuple[np.ndarray, List[Dict[str, Any]]]:
        h, w = img_bgr.shape[:2]
        valid = np.full((h, w), 255, dtype=np.uint8)
        masked_objects: List[Dict[str, Any]] = []

        # 1) Automatic horizon/sky guard for angled dashcam or outdoor street shots
        hsv = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2HSV)
        b_ch, g_ch, r_ch = cv2.split(img_bgr)
        # Sky-like pixels: bright, bluish or pale overcast low-texture upper band
        bright = hsv[:, :, 2] > 170
        bluish = (b_ch.astype(np.int16) - r_ch.astype(np.int16)) > 14
        pale_sky = (hsv[:, :, 1] < 45) & (hsv[:, :, 2] > 195)
        sky_px = ((bright & bluish) | pale_sky).astype(np.uint8)
        row_sky_frac = sky_px.mean(axis=1)
        horizon_y = 0
        if row_sky_frac[: max(1, h // 4)].mean() > 0.35:
            # Find lowest row within top 55% still strongly sky-dominated
            for y in range(int(h * 0.55)):
                if row_sky_frac[y] > 0.40:
                    horizon_y = y
                elif y > horizon_y + int(h * 0.06) and horizon_y > 0:
                    break
            if horizon_y > int(h * 0.08):
                cut_y = min(int(h * 0.55), horizon_y + int(h * 0.02))
                valid[:cut_y, :] = 0

        # 2) Optional YOLOv8 non-road distractor masking (vehicles, pedestrians)
        if enable_distractor_mask and self.distractor_model is not None:
            try:
                res = self.distractor_model.predict(
                    img_bgr,
                    conf=0.35,
                    iou=0.5,
                    imgsz=416,
                    verbose=False,
                    device=self.device,
                )
                if res and len(res) > 0 and res[0].boxes is not None:
                    boxes = res[0].boxes
                    names = res[0].names or {}
                    for i in range(len(boxes)):
                        cls_id = int(boxes.cls[i].item())
                        if cls_id in DISTRACTOR_COCO_IDS:
                            x1, y1, x2, y2 = boxes.xyxy[i].cpu().numpy().astype(int)
                            pad_x = max(4, int((x2 - x1) * 0.04))
                            pad_y = max(4, int((y2 - y1) * 0.06))
                            rx1, ry1 = max(0, x1 - pad_x), max(0, y1 - pad_y)
                            rx2, ry2 = min(w, x2 + pad_x), min(h, y2 + pad_y)
                            valid[ry1:ry2, rx1:rx2] = 0
                            masked_objects.append(
                                {
                                    "label": str(names.get(cls_id, f"class_{cls_id}")),
                                    "bbox": [int(rx1), int(ry1), int(rx2), int(ry2)],
                                    "confidence": round(float(boxes.conf[i].item()), 3),
                                }
                            )
            except Exception:
                pass

        return valid, masked_objects

    # ------------------------------------------------------------------
    # Auto Reference Card / A4 Sheet Detection
    # ------------------------------------------------------------------
    def detect_reference_quad(
        self,
        img_bgr: np.ndarray,
        expected_aspect: Optional[float] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Detects a flat white/light rectangular calibration sheet (A4 paper, ID card,
        or white calibration tile) sitting coplanar on dark asphalt.
        """
        h, w = img_bgr.shape[:2]
        img_area = float(h * w)
        hsv = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2HSV)
        lab = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2LAB)

        # Bright neutral white surface relative to darker asphalt road
        sat = hsv[:, :, 1]
        val = hsv[:, :, 2]
        l_ch = lab[:, :, 0]
        median_l = float(np.median(l_ch))
        thresh_l = max(168.0, min(228.0, median_l + 52.0))

        white_mask = ((l_ch >= thresh_l) & (sat <= 48) & (val >= 165)).astype(np.uint8) * 255
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
        white_mask = cv2.morphologyEx(white_mask, cv2.MORPH_CLOSE, kernel, iterations=2)
        white_mask = cv2.morphologyEx(white_mask, cv2.MORPH_OPEN, kernel, iterations=1)

        contours, _ = cv2.findContours(white_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        best: Optional[Dict[str, Any]] = None
        best_score = -1.0

        for cnt in contours:
            area = cv2.contourArea(cnt)
            if area < img_area * 0.004 or area > img_area * 0.35:
                continue
            peri = cv2.arcLength(cnt, True)
            approx = cv2.approxPolyDP(cnt, 0.024 * peri, True)
            if len(approx) != 4 or not cv2.isContourConvex(approx):
                # Fallback: fit minimum-area rectangle if contour closely fills it (handles soft contact shadow on a corner)
                rect_fit = cv2.minAreaRect(cnt)
                box_area = max(1.0, rect_fit[1][0] * rect_fit[1][1])
                if area / box_area < 0.84:
                    continue
                quad = _order_quad_points(cv2.boxPoints(rect_fit))
            else:
                quad = _order_quad_points(approx.reshape(4, 2))
                # If contour tightly fits a crisp rectangle (near-top-down sheet), stabilize against shadow-skewed corner
                rect_fit = cv2.minAreaRect(cnt)
                box_area = max(1.0, rect_fit[1][0] * rect_fit[1][1])
                w_top = float(np.linalg.norm(quad[1] - quad[0]))
                w_bot = float(np.linalg.norm(quad[2] - quad[3]))
                h_l = float(np.linalg.norm(quad[3] - quad[0]))
                h_r = float(np.linalg.norm(quad[2] - quad[1]))
                par_w = abs(w_top - w_bot) / max(1.0, max(w_top, w_bot))
                par_h = abs(h_l - h_r) / max(1.0, max(h_l, h_r))
                if area / box_area > 0.91 and max(par_w, par_h) < 0.14:
                    quad = _order_quad_points(cv2.boxPoints(rect_fit))
                # Refine detected corners against sub-pixel luminance edge gradients
                gray_ref = l_ch
                criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 20, 0.05)
                try:
                    quad_sub = cv2.cornerSubPix(gray_ref, quad.reshape(-1, 1, 2).astype(np.float32), (5, 5), (-1, -1), criteria)
                    if np.all(np.linalg.norm(quad_sub.reshape(4, 2) - quad, axis=1) < 5.0):
                        quad = _order_quad_points(quad_sub.reshape(4, 2))
                except Exception:
                    pass
            # Check quadrilateral edge lengths & solidity
            w_top = float(np.linalg.norm(quad[1] - quad[0]))
            w_bot = float(np.linalg.norm(quad[2] - quad[3]))
            h_left = float(np.linalg.norm(quad[3] - quad[0]))
            h_right = float(np.linalg.norm(quad[2] - quad[1]))
            avg_w = (w_top + w_bot) * 0.5
            avg_h = (h_left + h_right) * 0.5
            if min(avg_w, avg_h) < 18:
                continue

            # Touching image border is usually sky/sidewalk, not a placed calibration sheet
            if np.any(quad[:, 0] <= 2) or np.any(quad[:, 0] >= w - 3) or np.any(quad[:, 1] <= 2) or np.any(quad[:, 1] >= h - 3):
                continue

            ratio = max(avg_w, avg_h) / max(1.0, min(avg_w, avg_h))
            # Identify likely preset from geometry
            preset_id = "a4"
            preset_w, preset_h = 21.0, 29.7
            if expected_aspect is not None:
                aspect_err = abs(ratio - expected_aspect)
            else:
                candidates = [
                    ("a4", 21.0, 29.7, 29.7 / 21.0),
                    ("checker_20", 20.0, 20.0, 1.0),
                    ("id_card", 8.56, 5.4, 8.56 / 5.4),
                ]
                chosen = min(candidates, key=lambda c: abs(ratio - c[3]))
                preset_id, preset_w, preset_h, target_r = chosen
                aspect_err = abs(ratio - target_r)

            if aspect_err > 0.45:
                continue

            # Verify interior is clean, bright, and uniform
            mask_q = np.zeros((h, w), dtype=np.uint8)
            cv2.fillConvexPoly(mask_q, quad.astype(np.int32), 255)
            mean_sat = float(sat[mask_q > 0].mean())
            std_l = float(l_ch[mask_q > 0].std())
            if std_l > 34.0 or mean_sat > 40.0:
                continue

            # Border contrast: must sit on noticeably darker asphalt
            dilated = cv2.dilate(mask_q, cv2.getStructuringElement(cv2.MORPH_RECT, (19, 19)))
            ring = (dilated > 0) & (mask_q == 0)
            if ring.sum() < 40:
                continue
            contrast = float(l_ch[mask_q > 0].mean()) - float(l_ch[ring].mean())
            if contrast < 35.0:
                continue

            score = (1.0 - min(1.0, aspect_err)) * 45.0 + min(35.0, contrast * 0.4) + (1.0 - mean_sat / 50.0) * 20.0
            if score > best_score:
                best_score = score
                # Match orientation of preset to quad aspect
                if avg_w > avg_h:
                    rw, rh = max(preset_w, preset_h), min(preset_w, preset_h)
                else:
                    rw, rh = min(preset_w, preset_h), max(preset_w, preset_h)
                best = {
                    "quad": quad.tolist(),
                    "preset_id": preset_id,
                    "width_cm": rw,
                    "height_cm": rh,
                    "confidence": round(min(0.99, score / 100.0), 3),
                    "contrast": round(contrast, 1),
                    "detected_aspect": round(ratio, 3),
                }
        return best

    # ------------------------------------------------------------------
    # Calibration Homography Builder
    # ------------------------------------------------------------------
    def _build_calibration(
        self,
        img_bgr: np.ndarray,
        cal_mode: str,
        cal_points: Optional[List[List[float]]],
        ref_width_cm: float,
        ref_height_cm: float,
    ) -> Dict[str, Any]:
        h, w = img_bgr.shape[:2]
        result: Dict[str, Any] = {
            "is_calibrated": False,
            "mode": cal_mode,
            "method_label": "Uncalibrated (px² only)",
            "cm_per_px": None,
            "quad": None,
            "line_points": None,
            "ref_width_cm": None,
            "ref_height_cm": None,
            "homography": None,
            "px_per_cm": None,
            "note": "No coplanar scale reference provided. Area is strictly reported in pixels².",
        }

        if cal_mode == "auto":
            detected = self.detect_reference_quad(img_bgr)
            if detected is not None:
                cal_points = detected["quad"]
                ref_width_cm = detected["width_cm"]
                ref_height_cm = detected["height_cm"]
                result["auto_detected"] = detected
                cal_mode = "homography_auto"
            else:
                result["note"] = (
                    "No bright flat A4 sheet or calibration card auto-detected. "
                    "Switch to 4-Point Homography and click the 4 corners manually, or report px² only."
                )
                return result

        # Compute opposite-edge parallelism to detect near-top-down vs true tilted perspective
        if cal_mode in ("homography", "homography_auto") and cal_points and len(cal_points) == 4:
            quad = _order_quad_points(np.array(cal_points, dtype=np.float32))
            rw = max(0.5, float(ref_width_cm))
            rh = max(0.5, float(ref_height_cm))
            # Align target orientation with image quad if user picked landscape/portrait swapped
            w_top = float(np.linalg.norm(quad[1] - quad[0]))
            w_bot = float(np.linalg.norm(quad[2] - quad[3]))
            h_left = float(np.linalg.norm(quad[3] - quad[0]))
            h_right = float(np.linalg.norm(quad[2] - quad[1]))
            w_img = 0.5 * (w_top + w_bot)
            h_img = 0.5 * (h_left + h_right)
            if (w_img > h_img and rw < rh) or (h_img > w_img and rw > rh):
                rw, rh = rh, rw

            # Measure true projective taper across quad edges (real pitch camera tilt narrows top edge: taper_w)
            taper_w = abs(w_top - w_bot) / max(1.0, max(w_top, w_bot))
            taper_h = abs(h_left - h_right) / max(1.0, max(h_left, h_right))
            # If auto-detected sheet has nearly parallel top/bottom edges (no pitch foreshortening) or side-shear from shadow,
            # use stabilized planar scale to prevent extrapolating corner jitter into giant area error.
            is_near_planar_topdown = (taper_w < 0.035) or (max(taper_w, taper_h) < 0.045)

            # Compute natural px_per_cm close to image scale so mask area precision stays crisp
            est_px_per_cm = float(max(3.5, min(28.0, ((w_img / rw) + (h_img / rh)) * 0.5)))
            dst_quad = np.array(
                [
                    [0.0, 0.0],
                    [rw * est_px_per_cm, 0.0],
                    [rw * est_px_per_cm, rh * est_px_per_cm],
                    [0.0, rh * est_px_per_cm],
                ],
                dtype=np.float32,
            )
            H = cv2.getPerspectiveTransform(quad, dst_quad)
            # Validate homography is non-degenerate
            if H is not None and abs(float(np.linalg.det(H[:2, :2]))) > 1e-6:
                cm_per_px = 1.0 / est_px_per_cm
                result.update(
                    {
                        "is_calibrated": True,
                        "mode": "auto" if cal_mode == "homography_auto" else "homography",
                        "method_label": (
                            f"Auto-Detected Homography ({rw:g}×{rh:g} cm)"
                            if cal_mode == "homography_auto"
                            else f"4-Point Homography ({rw:g}×{rh:g} cm)"
                        ),
                        "cm_per_px": round(cm_per_px, 6),
                        "px_per_cm": round(est_px_per_cm, 3),
                        "quad": quad.tolist(),
                        "ref_width_cm": rw,
                        "ref_height_cm": rh,
                        "homography": None if (cal_mode == "homography_auto" and is_near_planar_topdown) else H,
                        "note": (
                            f"Perspective rectified via planar homography using {rw:g}×{rh:g} cm "
                            f"coplanar reference ({est_px_per_cm:.2f} px/cm)."
                            if not (cal_mode == "homography_auto" and is_near_planar_topdown)
                            else f"Auto-calibrated planar scale from near-top-down {rw:g}×{rh:g} cm reference ({est_px_per_cm:.2f} px/cm)."
                        ),
                    }
                )
            return result

        if cal_mode == "line" and cal_points and len(cal_points) == 2:
            p1 = np.array(cal_points[0], dtype=np.float32)
            p2 = np.array(cal_points[1], dtype=np.float32)
            px_dist = float(np.linalg.norm(p2 - p1))
            rw = max(0.5, float(ref_width_cm))
            if px_dist >= 5.0:
                cm_per_px = rw / px_dist
                result.update(
                    {
                        "is_calibrated": True,
                        "mode": "line",
                        "method_label": f"2-Point Linear Scale ({rw:g} cm)",
                        "cm_per_px": round(cm_per_px, 6),
                        "px_per_cm": round(1.0 / cm_per_px, 3),
                        "line_points": [p1.tolist(), p2.tolist()],
                        "ref_width_cm": rw,
                        "homography": None,
                        "note": (
                            f"Linear scale {cm_per_px:.4f} cm/px from {rw:g} cm segment "
                            "(assumes near top-down view without tilt)."
                        ),
                    }
                )
        return result

    def _compute_rectified_area(
        self,
        mask_work: np.ndarray,
        scale_back: float,
        calibration: Dict[str, Any],
        orig_h: int,
        orig_w: int,
    ) -> Tuple[int, Optional[float], Optional[float], Optional[float], Optional[float]]:
        """
        Computes:
          - raw_mask_px (in original image resolution)
          - area_cm2 (via rectified homography polygon warping when H exists, or linear scale²)
          - major_cm, minor_cm, perimeter_cm
        """
        raw_px = int(round(float(cv2.countNonZero(mask_work)) * (scale_back ** 2)))
        if not calibration["is_calibrated"]:
            return raw_px, None, None, None, None

        H = calibration.get("homography")
        px_per_cm = float(calibration["px_per_cm"])
        cm_per_px = float(calibration["cm_per_px"])

        contours, _ = cv2.findContours(mask_work, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        if not contours:
            return raw_px, 0.0, 0.0, 0.0, 0.0
        cnt_orig = (max(contours, key=cv2.contourArea).astype(np.float32)) * scale_back

        if H is not None:
            pts = cnt_orig.reshape(-1, 1, 2)
            rect_pts = cv2.perspectiveTransform(pts, H).reshape(-1, 2)
            # Filter any extreme projective blowups behind camera plane
            finite = np.isfinite(rect_pts).all(axis=1)
            rect_pts = rect_pts[finite]
            if len(rect_pts) >= 5:
                rect_area_px = abs(float(cv2.contourArea(rect_pts.astype(np.float32))))
                area_cm2 = rect_area_px / (px_per_cm ** 2)
                # Compute physical perimeter and major/minor axis from rectified polygon
                peri_px = float(cv2.arcLength(rect_pts.astype(np.float32), True))
                peri_cm = peri_px * cm_per_px
                try:
                    (_, _), (ma1, ma2), _ = cv2.fitEllipse(rect_pts.astype(np.float32))
                    major_cm = max(ma1, ma2) * cm_per_px
                    minor_cm = min(ma1, ma2) * cm_per_px
                except Exception:
                    rect_box = cv2.minAreaRect(rect_pts.astype(np.float32))
                    major_cm = max(rect_box[1]) * cm_per_px
                    minor_cm = min(rect_box[1]) * cm_per_px
                return raw_px, round(area_cm2, 2), round(major_cm, 1), round(minor_cm, 1), round(peri_cm, 1)

        # Linear scale fallback (top-down camera assumed)
        area_cm2 = raw_px * (cm_per_px ** 2)
        peri_cm = float(cv2.arcLength(cnt_orig, True)) * cm_per_px
        try:
            (_, _), (ma1, ma2), _ = cv2.fitEllipse(cnt_orig)
            major_cm = max(ma1, ma2) * cm_per_px
            minor_cm = min(ma1, ma2) * cm_per_px
        except Exception:
            rect_box = cv2.minAreaRect(cnt_orig)
            major_cm = max(rect_box[1]) * cm_per_px
            minor_cm = min(rect_box[1]) * cm_per_px
        return raw_px, round(area_cm2, 2), round(major_cm, 1), round(minor_cm, 1), round(peri_cm, 1)

    # ------------------------------------------------------------------
    # Multi-Cue Candidate Segmentation + 7-Feature False-Positive Filter
    # ------------------------------------------------------------------
    def _segment_hybrid_cv(
        self,
        work_bgr: np.ndarray,
        valid_mask: np.ndarray,
        ref_quad_work: Optional[np.ndarray],
        conf_threshold: float,
        apply_clahe: bool,
        reject_shadows: bool,
        reject_puddles: bool,
        reject_cracks: bool,
        reject_patches: bool,
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], np.ndarray]:
        """
        Core multi-cue pothole instance segmentation pipeline.
        Returns (accepted_potholes, rejected_candidates, combined_mask).
        """
        h, w = work_bgr.shape[:2]
        img_area = float(h * w)
        min_dim = min(h, w)

        # Mask out the calibration sheet itself so it's never considered part of a pothole
        search_mask = valid_mask.copy()
        if ref_quad_work is not None:
            cv2.fillConvexPoly(search_mask, ref_quad_work.astype(np.int32), 0)

        # Color spaces
        lab = cv2.cvtColor(work_bgr, cv2.COLOR_BGR2LAB)
        hsv = cv2.cvtColor(work_bgr, cv2.COLOR_BGR2HSV)
        l_raw = lab[:, :, 0]
        if apply_clahe:
            clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
            l_ch = clahe.apply(l_raw)
        else:
            l_ch = l_raw.copy()

        gray = l_ch.astype(np.float32)

        # 1) Illumination-field normalization (cancels global shadows & sunlight gradients)
        sigma_bg = max(18.0, min_dim * 0.085)
        l_bg = cv2.GaussianBlur(gray, (0, 0), sigmaX=sigma_bg, sigmaY=sigma_bg)
        # Also compute local median asphalt reference inside valid road area
        valid_vals = gray[search_mask > 0]
        road_median_l = float(np.median(valid_vals)) if valid_vals.size > 100 else float(np.median(gray))
        road_std_l = max(8.0, float(np.std(valid_vals)) if valid_vals.size > 100 else 18.0)

        dep_local = np.clip(l_bg - gray, 0.0, 255.0)
        dep_global = np.clip(road_median_l - gray, 0.0, 255.0)
        depression = 0.62 * dep_local + 0.38 * dep_global

        # 2) Multi-scale Black-Hat cavity detector (targets dark enclosed regions)
        k1 = max(15, (int(min_dim * 0.055) | 1))
        k2 = max(31, (int(min_dim * 0.125) | 1))
        se1 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k1, k1))
        se2 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k2, k2))
        bh1 = cv2.morphologyEx(l_ch, cv2.MORPH_BLACKHAT, se1).astype(np.float32)
        bh2 = cv2.morphologyEx(l_ch, cv2.MORPH_BLACKHAT, se2).astype(np.float32)
        blackhat = np.maximum(bh1, bh2 * 0.92)

        # 3) Exposed aggregate texture roughness & gradient magnitude
        lap = np.abs(cv2.Laplacian(l_ch, cv2.CV_32F, ksize=3))
        lap_blur = cv2.GaussianBlur(lap, (0, 0), sigmaX=2.8)
        grad_x = cv2.Sobel(l_ch, cv2.CV_32F, 1, 0, ksize=3)
        grad_y = cv2.Sobel(l_ch, cv2.CV_32F, 0, 1, ksize=3)
        grad_mag = cv2.magnitude(grad_x, grad_y)
        valid_lap = lap_blur[search_mask > 0]
        road_lap_med = max(2.0, float(np.median(valid_lap)) if valid_lap.size > 100 else 5.0)

        # 4) Fused cavity probability map
        dep_n = np.clip(depression / max(22.0, road_std_l * 1.15), 0.0, 2.0)
        bh_n = np.clip(blackhat / max(24.0, road_std_l * 1.25), 0.0, 2.0)
        cavity = 0.56 * dep_n + 0.44 * bh_n
        cavity[search_mask == 0] = 0.0

        # Smooth minimally to connect broken gravel interiors while preserving sharp jagged rim
        cavity_smooth = cv2.GaussianBlur(cavity, (3, 3), 0.75)
        pos_vals = cavity_smooth[search_mask > 0]
        if pos_vals.size < 100:
            return [], [], np.zeros((h, w), dtype=np.uint8)

        # Adaptive threshold based on distribution — keeps sensitivity stable on low- & high-contrast roads
        p82 = float(np.percentile(pos_vals, 82))
        p92 = float(np.percentile(pos_vals, 92))
        base_thr = max(0.68, min(1.12, 0.50 * p82 + 0.50 * p92))
        cand_bin = ((cavity_smooth >= base_thr) & (search_mask > 0)).astype(np.uint8) * 255

        # Morphological cleanup: connect internal rubble islands without inflating perimeter
        se_close = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
        se_open = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        cand_bin = cv2.morphologyEx(cand_bin, cv2.MORPH_CLOSE, se_close, iterations=1)
        cand_bin = cv2.morphologyEx(cand_bin, cv2.MORPH_OPEN, se_open, iterations=1)

        # Fill interior holes so gravel highlights inside a pothole count as damaged surface
        cnts, _ = cv2.findContours(cand_bin, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        filled_bin = np.zeros_like(cand_bin)
        for c in cnts:
            if cv2.contourArea(c) >= max(90.0, img_area * 0.0018):
                cv2.drawContours(filled_bin, [c], -1, 255, cv2.FILLED)

        cnts, _ = cv2.findContours(filled_bin, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        accepted: List[Dict[str, Any]] = []
        rejected: List[Dict[str, Any]] = []
        combined_mask = np.zeros((h, w), dtype=np.uint8)

        b_ch = work_bgr[:, :, 0].astype(np.float32)
        g_ch = work_bgr[:, :, 1].astype(np.float32)
        r_ch = work_bgr[:, :, 2].astype(np.float32)
        sat_ch = hsv[:, :, 1].astype(np.float32)
        val_ch = hsv[:, :, 2].astype(np.float32)

        for cnt in cnts:
            area_px = float(cv2.contourArea(cnt))
            if area_px < max(110.0, img_area * 0.0022):
                continue
            if area_px > img_area * 0.58:
                continue

            x, y, bw, bh = cv2.boundingRect(cnt)
            # Ignore thin border strips covering whole image edge
            touches_edges = sum([x <= 2, y <= 2, x + bw >= w - 3, y + bh >= h - 3])
            if touches_edges >= 3:
                continue

            # Local ROI adaptive refinement so polygon hugs exact jagged boundary
            pad = max(10, int(max(bw, bh) * 0.14))
            rx1, ry1 = max(0, x - pad), max(0, y - pad)
            rx2, ry2 = min(w, x + bw + pad), min(h, y + bh + pad)
            roi_mask = np.zeros((h, w), dtype=np.uint8)
            cv2.drawContours(roi_mask, [cnt], -1, 255, cv2.FILLED)

            # Surrounding pavement ring for contrast & texture comparison
            ring_pad = max(11, int(min(bw, bh) * 0.18))
            ring_se = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ring_pad * 2 + 1, ring_pad * 2 + 1))
            outer = cv2.dilate(roi_mask, ring_se)
            ring_bool = (outer > 0) & (roi_mask == 0) & (search_mask > 0)
            in_bool = roi_mask > 0
            if int(ring_bool.sum()) < 25 or int(in_bool.sum()) < 80:
                continue

            # 7 Physical Verification Features
            in_l = float(l_raw[in_bool].mean())
            ring_l = float(l_raw[ring_bool].mean())
            dep_drop = ring_l - in_l

            in_lap = float(lap[in_bool].mean())
            in_lap_std = float(lap[in_bool].std())
            ring_lap = max(1.5, float(lap[ring_bool].mean()))
            texture_ratio = in_lap / ring_lap

            # Edge rim sharpness (pothole perimeter has chipped edge transition)
            rim_se = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
            rim_bool = (cv2.dilate(roi_mask, rim_se) > 0) & (cv2.erode(roi_mask, rim_se) == 0)
            rim_grad = float(grad_mag[rim_bool].mean()) if rim_bool.any() else 0.0
            road_grad_med = max(4.0, float(np.median(grad_mag[search_mask > 0])))
            rim_ratio = rim_grad / road_grad_med

            # Interior intensity heterogeneity (real cavities show rubble/depth variation)
            in_l_std = float(l_raw[in_bool].std())
            ring_l_std = max(4.0, float(l_raw[ring_bool].std()))
            contrast_var_ratio = in_l_std / ring_l_std

            # Shape metrics
            peri = max(1.0, float(cv2.arcLength(cnt, True)))
            circularity = (4.0 * math.pi * area_px) / (peri * peri)
            hull = cv2.convexHull(cnt)
            hull_area = max(1.0, float(cv2.contourArea(hull)))
            solidity = area_px / hull_area
            extent = area_px / max(1.0, float(bw * bh))
            rect_m = cv2.minAreaRect(cnt)
            rect_w, rect_h = rect_m[1]
            aspect_ratio = max(rect_w, rect_h) / max(1.0, min(rect_w, rect_h))

            # Color / reflection features (puddle & shadow detection)
            mean_b_in = float(b_ch[in_bool].mean())
            mean_r_in = float(r_ch[in_bool].mean())
            mean_b_ring = float(b_ch[ring_bool].mean())
            mean_r_ring = float(r_ch[ring_bool].mean())
            blue_shift = (mean_b_in - mean_r_in) - (mean_b_ring - mean_r_ring)
            specular_frac = float(((val_ch[in_bool] > 215) & (sat_ch[in_bool] < 45)).mean())
            mean_sat_in = float(sat_ch[in_bool].mean())

            # Very small luminance drop can't be a true cavity
            if dep_drop < 7.0:
                continue

            # Simplify contour cleanly for overlay rendering
            eps = max(1.2, peri * 0.0085)
            poly_approx = cv2.approxPolyDP(cnt, eps, True).reshape(-1, 2)
            bbox_area = float(bw * bh)
            overest_pct = max(0.0, ((bbox_area - area_px) / max(1.0, bbox_area)) * 100.0)

            # ---- False-Positive Classification ----
            reject_reason: Optional[str] = None
            reject_detail: Optional[str] = None

            # 1. Shallow Water Puddle: smooth reflective interior / sky blue reflection / glare
            if reject_puddles and (
                (specular_frac > 0.085 and in_lap < road_lap_med * 1.15)
                or (blue_shift > 10.5 and texture_ratio < 1.12)
                or (texture_ratio < 0.56 and in_l_std < ring_l_std * 0.85 and rim_ratio < 1.45)
            ):
                reject_reason = "puddle"
                reject_detail = f"Smooth/reflective water cue (blue shift {blue_shift:+.1f}, glare {specular_frac*100:.1f}%, tex {texture_ratio:.2f}×)"

            # 2. Linear Crack: very thin elongated geometry
            elif reject_cracks and (
                (aspect_ratio > 4.2 and circularity < 0.24)
                or (circularity < 0.145 and solidity < 0.52)
            ):
                reject_reason = "crack"
                reject_detail = f"Elongated fissure geometry (aspect {aspect_ratio:.1f}:1, circularity {circularity:.2f})"

            # 3. Repaired Asphalt Patch: crisp rectangular, flat smooth uniform interior
            elif reject_patches and (
                extent > 0.84
                and solidity > 0.93
                and texture_ratio < 0.95
                and contrast_var_ratio < 1.12
                and in_l_std < 18.0
            ):
                reject_reason = "patch"
                reject_detail = f"Flat rectangular patch (extent {extent:.2f}, solidity {solidity:.2f}, tex {texture_ratio:.2f}×)"

            # 4. Cast Shadow: uniform dark band with preserved/flat asphalt texture & weak spalled rim
            elif reject_shadows and (
                (texture_ratio < 0.88 and rim_ratio < 1.32 and blue_shift > 3.2 and contrast_var_ratio < 1.08)
                or (dep_drop < 28.0 and rim_ratio < 1.12 and in_lap_std < road_lap_med * 0.92 and blue_shift > 2.5)
                or (texture_ratio < 0.68 and contrast_var_ratio < 0.92)
            ):
                reject_reason = "shadow"
                reject_detail = f"Cast shadow cue (tex {texture_ratio:.2f}×, rim {rim_ratio:.2f}×, blue shift {blue_shift:+.1f})"

            # Confidence score combining cavity depth, aggregate texture, rim sharpness & solidity
            score_dep = min(1.0, max(0.0, (dep_drop - 8.0) / 48.0))
            score_tex = min(1.0, max(0.0, (texture_ratio - 0.55) / 1.15))
            score_rim = min(1.0, max(0.0, (rim_ratio - 0.75) / 1.45))
            score_var = min(1.0, max(0.0, (contrast_var_ratio - 0.65) / 1.10))
            score_shape = min(1.0, 0.5 * solidity + 0.5 * min(1.0, circularity * 1.9))
            conf = (
                0.31 * score_dep
                + 0.24 * score_tex
                + 0.21 * score_rim
                + 0.14 * score_var
                + 0.10 * score_shape
            )
            # Slight bonus when interior is earthy/brown gravel (typical exposed sub-base)
            if 18.0 < mean_sat_in < 85.0 and mean_r_in > mean_b_in + 4.0:
                conf = min(0.98, conf + 0.06)
            conf = round(float(np.clip(conf, 0.12, 0.98)), 3)

            item = {
                "mask": roi_mask,
                "polygon_work": poly_approx.astype(np.float32),
                "bbox_work": [float(x), float(y), float(x + bw), float(y + bh)],
                "area_work_px": area_px,
                "bbox_work_px": bbox_area,
                "overestimation_pct": round(overest_pct, 1),
                "confidence": conf,
                "features": {
                    "luminance_drop": round(dep_drop, 1),
                    "texture_ratio": round(texture_ratio, 2),
                    "rim_contrast_ratio": round(rim_ratio, 2),
                    "interior_std": round(in_l_std, 1),
                    "circularity": round(circularity, 2),
                    "solidity": round(solidity, 2),
                    "extent": round(extent, 2),
                    "aspect_ratio": round(aspect_ratio, 2),
                    "specular_pct": round(specular_frac * 100.0, 1),
                    "blue_shift": round(blue_shift, 1),
                },
            }

            if reject_reason is not None:
                item["reason"] = reject_reason
                item["detail"] = reject_detail
                rejected.append(item)
            elif conf >= conf_threshold:
                accepted.append(item)
                combined_mask = cv2.bitwise_or(combined_mask, roi_mask)
            else:
                item["reason"] = "low_conf"
                item["detail"] = f"Below confidence threshold ({conf*100:.0f}% < {conf_threshold*100:.0f}%)"
                rejected.append(item)

        accepted.sort(key=lambda d: d["area_work_px"], reverse=True)
        return accepted, rejected, combined_mask

    # ------------------------------------------------------------------
    # Custom YOLOv8-Seg Inference Path (Tier 1)
    # ------------------------------------------------------------------
    def _segment_yolov8_custom(
        self,
        work_bgr: np.ndarray,
        conf_threshold: float,
    ) -> Tuple[List[Dict[str, Any]], np.ndarray]:
        h, w = work_bgr.shape[:2]
        res = self.seg_model.predict(
            work_bgr,
            conf=conf_threshold,
            iou=0.45,
            imgsz=640,
            verbose=False,
            device=self.device,
        )
        accepted: List[Dict[str, Any]] = []
        combined_mask = np.zeros((h, w), dtype=np.uint8)
        if not res or len(res) == 0 or res[0].masks is None:
            return accepted, combined_mask

        r0 = res[0]
        masks_np = r0.masks.data.cpu().numpy()
        boxes = r0.boxes
        for i in range(len(masks_np)):
            m = cv2.resize(masks_np[i].astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST) * 255
            area_px = float(cv2.countNonZero(m))
            if area_px < 60:
                continue
            x1, y1, x2, y2 = boxes.xyxy[i].cpu().numpy().tolist()
            bbox_area = max(1.0, (x2 - x1) * (y2 - y1))
            cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
            if not cnts:
                continue
            cnt = max(cnts, key=cv2.contourArea)
            peri = max(1.0, float(cv2.arcLength(cnt, True)))
            poly = cv2.approxPolyDP(cnt, max(1.2, peri * 0.008), True).reshape(-1, 2)
            combined_mask = cv2.bitwise_or(combined_mask, m)
            accepted.append(
                {
                    "mask": m,
                    "polygon_work": poly.astype(np.float32),
                    "bbox_work": [x1, y1, x2, y2],
                    "area_work_px": area_px,
                    "bbox_work_px": bbox_area,
                    "overestimation_pct": round(max(0.0, (bbox_area - area_px) / bbox_area * 100.0), 1),
                    "confidence": round(float(boxes.conf[i].item()), 3),
                    "features": {
                        "circularity": round((4.0 * math.pi * area_px) / (peri * peri), 2),
                        "solidity": round(area_px / max(1.0, float(cv2.contourArea(cv2.convexHull(cnt)))), 2),
                    },
                }
            )
        accepted.sort(key=lambda d: d["area_work_px"], reverse=True)
        return accepted, combined_mask

    # ------------------------------------------------------------------
    # Rendering Overlays + 2.5D Relief Heightfield for Three.js
    # ------------------------------------------------------------------
    def _render_annotated_overlay(
        self,
        img_bgr: np.ndarray,
        potholes: List[Dict[str, Any]],
        rejected: List[Dict[str, Any]],
        calibration: Dict[str, Any],
        show_bbox: bool = True,
        show_rejected: bool = True,
    ) -> np.ndarray:
        canvas = img_bgr.copy()
        overlay = img_bgr.copy()

        # Draw rejected false positives subtly with dashed/muted outlines
        if show_rejected:
            reason_colors = {
                "shadow": (148, 163, 184),
                "puddle": (233, 165, 14),
                "crack": (246, 92, 139),
                "patch": (105, 116, 135),
                "low_conf": (120, 120, 120),
            }
            for rej in rejected:
                if rej["reason"] == "low_conf":
                    continue
                pts = np.array(rej["polygon"], dtype=np.int32)
                col_rgb = reason_colors.get(rej["reason"], (140, 140, 140))
                cv2.fillPoly(overlay, [pts], col_rgb)
                cv2.polylines(canvas, [pts], True, col_rgb, 2, cv2.LINE_AA)
                bx, by = int(rej["bbox"][0]), max(18, int(rej["bbox"][1]) - 6)
                tag = f"Filtered: {rej['reason']}"
                cv2.putText(canvas, tag, (bx, by), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (15, 23, 42), 3, cv2.LINE_AA)
                cv2.putText(canvas, tag, (bx, by), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (226, 232, 240), 1, cv2.LINE_AA)

        # Draw accepted pothole irregular masks
        for p in potholes:
            pts = np.array(p["polygon"], dtype=np.int32)
            sev = p["severity"]["level"]
            bgr = (129, 185, 16) if sev == "Low" else ((11, 158, 245) if sev == "Moderate" else (68, 68, 239))
            cv2.fillPoly(overlay, [pts], bgr)
            cv2.polylines(canvas, [pts], True, bgr, 3, cv2.LINE_AA)

            if show_bbox:
                x1, y1, x2, y2 = [int(v) for v in p["bbox"]]
                # Thin crisp corner-style bounding box so user visually sees wasted intact pavement
                cv2.rectangle(canvas, (x1, y1), (x2, y2), (240, 244, 248), 1, cv2.LINE_AA)
                tick = max(10, min(22, int(min(x2 - x1, y2 - y1) * 0.2)))
                for (cx, cy, dx, dy) in [
                    (x1, y1, 1, 1),
                    (x2, y1, -1, 1),
                    (x1, y2, 1, -1),
                    (x2, y2, -1, -1),
                ]:
                    cv2.line(canvas, (cx, cy), (cx + dx * tick, cy), (11, 182, 245), 2, cv2.LINE_AA)
                    cv2.line(canvas, (cx, cy), (cx, cy + dy * tick), (11, 182, 245), 2, cv2.LINE_AA)

        cv2.addWeighted(overlay, 0.34, canvas, 0.66, 0, canvas)

        # Draw crisp labels on top of blended overlay
        for p in potholes:
            x1, y1, x2, y2 = [int(v) for v in p["bbox"]]
            if p["area_cm2"] is not None:
                lbl = f"P{p['index']}  {p['area_cm2']:.0f} cm2  ({int(p['confidence']*100)}%)"
            else:
                lbl = f"P{p['index']}  {p['area_px']:,} px2  ({int(p['confidence']*100)}%)"
            (tw, th), _ = cv2.getTextSize(lbl, cv2.FONT_HERSHEY_SIMPLEX, 0.54, 2)
            ly = max(th + 10, y1 - 8)
            cv2.rectangle(canvas, (x1, ly - th - 8), (x1 + tw + 12, ly + 4), (14, 17, 23), cv2.FILLED)
            sev = p["severity"]["level"]
            accent = (129, 185, 16) if sev == "Low" else ((11, 158, 245) if sev == "Moderate" else (68, 68, 239))
            cv2.rectangle(canvas, (x1, ly - th - 8), (x1 + 4, ly + 4), accent, cv2.FILLED)
            cv2.putText(canvas, lbl, (x1 + 8, ly - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.54, (248, 250, 252), 1, cv2.LINE_AA)

        # Draw calibration reference quad or line
        if calibration["is_calibrated"] and calibration.get("quad"):
            q = np.array(calibration["quad"], dtype=np.int32)
            cv2.polylines(canvas, [q], True, (212, 182, 6), 3, cv2.LINE_AA)
            for idx_c, (qx, qy) in enumerate(q):
                cv2.circle(canvas, (int(qx), int(qy)), 6, (212, 182, 6), cv2.FILLED)
                cv2.circle(canvas, (int(qx), int(qy)), 8, (14, 17, 23), 2)
            cx_q = int(q[:, 0].mean())
            cy_q = int(q[:, 1].mean())
            tag = f"REF {calibration['ref_width_cm']:g}x{calibration['ref_height_cm']:g}cm"
            (tw, th), _ = cv2.getTextSize(tag, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 2)
            cv2.rectangle(canvas, (cx_q - tw // 2 - 5, cy_q - th // 2 - 5), (cx_q + tw // 2 + 5, cy_q + th // 2 + 5), (14, 17, 23), cv2.FILLED)
            cv2.putText(canvas, tag, (cx_q - tw // 2, cy_q + th // 2 - 1), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (212, 182, 6), 1, cv2.LINE_AA)
        elif calibration["is_calibrated"] and calibration.get("line_points"):
            p1, p2 = calibration["line_points"]
            cv2.line(canvas, (int(p1[0]), int(p1[1])), (int(p2[0]), int(p2[1])), (212, 182, 6), 3, cv2.LINE_AA)
            cv2.circle(canvas, (int(p1[0]), int(p1[1])), 6, (212, 182, 6), cv2.FILLED)
            cv2.circle(canvas, (int(p2[0]), int(p2[1])), 6, (212, 182, 6), cv2.FILLED)

        return canvas

    def _build_relief_data(
        self,
        img_bgr: np.ndarray,
        combined_mask_orig: np.ndarray,
        cols: int = 72,
        rows: int = 48,
    ) -> Dict[str, Any]:
        """
        Generates a lightweight 2.5D optical relief heightfield for the interactive Three.js
        3D Relief Surface Viewer. Clearly labeled as luminance + mask depression preview
        (NOT LiDAR depth).
        """
        gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
        g_small = cv2.resize(gray, (cols, rows), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
        m_small = cv2.resize(combined_mask_orig, (cols, rows), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
        # Smooth mask depression bowl so pothole recesses look realistic in 3D
        m_bowl = cv2.GaussianBlur(m_small, (5, 5), 1.3)
        height = (g_small - 0.5) * 0.35 - m_bowl * 1.15
        h_q = np.clip((height + 1.5) / 2.2 * 255.0, 0, 255).astype(np.uint8)
        m_q = np.clip(m_small * 255.0, 0, 255).astype(np.uint8)
        return {
            "cols": cols,
            "rows": rows,
            "heights_b64": base64.b64encode(h_q.tobytes()).decode("ascii"),
            "mask_b64": base64.b64encode(m_q.tobytes()).decode("ascii"),
            "disclaimer": "2.5D optical relief preview derived from luminance & mask — not LiDAR depth.",
        }

    # ------------------------------------------------------------------
    # Public Single-Image Analysis API
    # ------------------------------------------------------------------
    def analyze_image(
        self,
        img_bgr: np.ndarray,
        filename: str = "image.jpg",
        conf_threshold: float = 0.40,
        cal_mode: str = "auto",
        cal_points: Optional[List[List[float]]] = None,
        ref_width_cm: float = 21.0,
        ref_height_cm: float = 29.7,
        apply_clahe: bool = True,
        reject_shadows: bool = True,
        reject_puddles: bool = True,
        reject_cracks: bool = True,
        reject_patches: bool = True,
        enable_distractor_mask: bool = True,
        include_relief: bool = True,
        fast_mode: bool = False,
    ) -> Dict[str, Any]:
        t0 = time.perf_counter()
        orig_h, orig_w = img_bgr.shape[:2]

        # Build calibration in original image coordinates
        calibration = self._build_calibration(
            img_bgr, cal_mode, cal_points, ref_width_cm, ref_height_cm
        )

        # Resize working copy for crisp speed + consistent multi-scale kernels
        max_side = 560 if fast_mode else 920
        scale = min(1.0, max_side / max(orig_h, orig_w))
        work_w = max(64, int(round(orig_w * scale)))
        work_h = max(64, int(round(orig_h * scale)))
        scale_back = orig_w / float(work_w)
        work_bgr = cv2.resize(img_bgr, (work_w, work_h), interpolation=cv2.INTER_AREA) if scale < 1.0 else img_bgr.copy()

        ref_quad_work = None
        if calibration["is_calibrated"] and calibration.get("quad"):
            ref_quad_work = np.array(calibration["quad"], dtype=np.float32) * scale

        # Distractor / horizon road mask
        valid_mask, masked_objects = self._build_road_valid_mask(
            work_bgr, enable_distractor_mask=enable_distractor_mask and not fast_mode
        )

        # Run segmentation (Tier 1 YOLOv8-Seg if custom model installed, else Tier 3 Multi-Cue CV)
        if self.seg_model is not None:
            raw_accepted, combined_mask_work = self._segment_yolov8_custom(work_bgr, conf_threshold)
            raw_rejected: List[Dict[str, Any]] = []
            engine_used = self.model_name
        else:
            raw_accepted, raw_rejected, combined_mask_work = self._segment_hybrid_cv(
                work_bgr,
                valid_mask,
                ref_quad_work,
                conf_threshold=conf_threshold,
                apply_clahe=apply_clahe,
                reject_shadows=reject_shadows,
                reject_puddles=reject_puddles,
                reject_cracks=reject_cracks,
                reject_patches=reject_patches,
            )
            engine_used = self.model_name

        # Build calibrated pothole list in original pixel coordinates
        potholes: List[Dict[str, Any]] = []
        total_orig_px = float(orig_h * orig_w)
        total_area_px = 0
        total_bbox_px = 0
        total_area_cm2 = 0.0 if calibration["is_calibrated"] else None

        for idx, item in enumerate(raw_accepted, start=1):
            poly_orig = (item["polygon_work"] * scale_back).round(1).tolist()
            bx1, by1, bx2, by2 = [round(v * scale_back, 1) for v in item["bbox_work"]]
            area_px, area_cm2, major_cm, minor_cm, peri_cm = self._compute_rectified_area(
                item["mask"], scale_back, calibration, orig_h, orig_w
            )
            bbox_px = int(round(max(1.0, (bx2 - bx1) * (by2 - by1))))
            frame_pct = round(area_px / total_orig_px * 100.0, 2)
            overest_pct = round(max(0.0, ((bbox_px - area_px) / max(1, bbox_px)) * 100.0), 1)
            sev = _severity_for_area(area_cm2, frame_pct)

            total_area_px += area_px
            total_bbox_px += bbox_px
            if total_area_cm2 is not None and area_cm2 is not None:
                total_area_cm2 += area_cm2

            potholes.append(
                {
                    "id": f"p-{idx}",
                    "index": idx,
                    "label": "Pothole",
                    "confidence": item["confidence"],
                    "bbox": [bx1, by1, bx2, by2],
                    "polygon": poly_orig,
                    "area_px": area_px,
                    "bbox_area_px": bbox_px,
                    "overestimation_saved_pct": overest_pct,
                    "frame_pct": frame_pct,
                    "area_cm2": area_cm2,
                    "major_axis_cm": major_cm,
                    "minor_axis_cm": minor_cm,
                    "perimeter_cm": peri_cm,
                    "major_axis_px": round(max(bx2 - bx1, by2 - by1), 1),
                    "minor_axis_px": round(min(bx2 - bx1, by2 - by1), 1),
                    "severity": sev,
                    "features": item.get("features", {}),
                    "verified": False,
                }
            )

        rejected_out: List[Dict[str, Any]] = []
        for idx, rej in enumerate(raw_rejected, start=1):
            poly_orig = (rej["polygon_work"] * scale_back).round(1).tolist()
            bx1, by1, bx2, by2 = [round(v * scale_back, 1) for v in rej["bbox_work"]]
            rejected_out.append(
                {
                    "id": f"rej-{idx}",
                    "reason": rej["reason"],
                    "detail": rej.get("detail", ""),
                    "bbox": [bx1, by1, bx2, by2],
                    "polygon": poly_orig,
                    "area_px": int(round(rej["area_work_px"] * (scale_back ** 2))),
                    "features": rej.get("features", {}),
                }
            )

        # Render comparison previews (only full images when not in ultra-fast camera loop)
        orig_data_url = None
        annotated_data_url = None
        bbox_only_data_url = None
        rectified_data_url = None
        relief = None

        if not fast_mode:
            # Cap preview encode size to 1024 px for snappy transfer
            enc_scale = min(1.0, 1024.0 / max(orig_h, orig_w))
            if enc_scale < 1.0:
                disp_orig = cv2.resize(img_bgr, (int(orig_w * enc_scale), int(orig_h * enc_scale)))
            else:
                disp_orig = img_bgr

            annotated_full = self._render_annotated_overlay(
                img_bgr, potholes, rejected_out, calibration, show_bbox=True, show_rejected=True
            )
            disp_ann = cv2.resize(annotated_full, (disp_orig.shape[1], disp_orig.shape[0])) if enc_scale < 1.0 else annotated_full

            # Pure mask-only overlay (without bbox)
            mask_only_full = self._render_annotated_overlay(
                img_bgr, potholes, [], calibration, show_bbox=False, show_rejected=False
            )
            disp_mask = cv2.resize(mask_only_full, (disp_orig.shape[1], disp_orig.shape[0])) if enc_scale < 1.0 else mask_only_full

            orig_data_url = _encode_jpeg(disp_orig, 82)
            annotated_data_url = _encode_jpeg(disp_ann, 84)
            bbox_only_data_url = _encode_jpeg(disp_mask, 82)

            # Optional rectified bird's-eye view preview when homography is active
            if calibration["is_calibrated"] and calibration.get("homography") is not None:
                H = calibration["homography"]
                corners = np.array([[0, 0], [orig_w, 0], [orig_w, orig_h], [0, orig_h]], dtype=np.float32).reshape(-1, 1, 2)
                t_corners = cv2.perspectiveTransform(corners, H).reshape(-1, 2)
                if np.isfinite(t_corners).all():
                    min_xy = np.maximum(t_corners.min(axis=0), [-orig_w * 2, -orig_h * 2])
                    max_xy = np.minimum(t_corners.max(axis=0), [orig_w * 3, orig_h * 3])
                    rw_px = int(max(64, max_xy[0] - min_xy[0]))
                    rh_px = int(max(64, max_xy[1] - min_xy[1]))
                    s_rect = min(1.0, 640.0 / max(rw_px, rh_px))
                    out_w = max(64, int(rw_px * s_rect))
                    out_h = max(64, int(rh_px * s_rect))
                    T = np.array([[s_rect, 0, -min_xy[0] * s_rect], [0, s_rect, -min_xy[1] * s_rect], [0, 0, 1]], dtype=np.float64)
                    warped = cv2.warpPerspective(img_bgr, T @ H, (out_w, out_h), borderValue=(14, 17, 23))
                    rectified_data_url = _encode_jpeg(warped, 78)

            if include_relief:
                combined_orig = cv2.resize(combined_mask_work, (orig_w, orig_h), interpolation=cv2.INTER_NEAREST)
                relief = self._build_relief_data(img_bgr, combined_orig)

        severity_counts = {"Low": 0, "Moderate": 0, "Severe": 0}
        for p in potholes:
            lvl = p["severity"]["level"]
            if lvl in severity_counts:
                severity_counts[lvl] += 1

        avg_conf = round(float(np.mean([p["confidence"] for p in potholes])) * 100.0, 1) if potholes else 0.0
        avg_overest = round(max(0.0, (total_bbox_px - total_area_px) / max(1, total_bbox_px) * 100.0), 1) if potholes else 0.0
        dt_ms = round((time.perf_counter() - t0) * 1000.0, 1)

        # Strip raw numpy homography matrix from JSON output
        cal_json = {k: v for k, v in calibration.items() if k != "homography"}
        if calibration.get("homography") is not None:
            cal_json["has_homography"] = True

        return {
            "filename": filename,
            "width": orig_w,
            "height": orig_h,
            "processing_ms": dt_ms,
            "engine": engine_used,
            "calibration": cal_json,
            "pothole_count": len(potholes),
            "total_area_px": total_area_px,
            "total_bbox_px": total_bbox_px,
            "overestimation_saved_pct": avg_overest,
            "total_area_cm2": round(total_area_cm2, 2) if total_area_cm2 is not None else None,
            "avg_confidence_pct": avg_conf,
            "severity_counts": severity_counts,
            "rejected_count": len([r for r in rejected_out if r["reason"] != "low_conf"]),
            "potholes": potholes,
            "rejected_regions": rejected_out,
            "masked_distractors": [
                {
                    "label": m["label"],
                    "confidence": m["confidence"],
                    "bbox": [round(v * scale_back, 1) for v in m["bbox"]],
                }
                for m in masked_objects
            ],
            "original_image": orig_data_url,
            "annotated_image": annotated_data_url,
            "mask_only_image": bbox_only_data_url,
            "rectified_image": rectified_data_url,
            "relief": relief,
        }

    # ------------------------------------------------------------------
    # Video Analysis with IoU Multi-Frame Tracking
    # ------------------------------------------------------------------
    def analyze_video(
        self,
        video_bytes: bytes,
        filename: str = "road_video.mp4",
        conf_threshold: float = 0.40,
        sample_fps: float = 2.0,
        max_frames: int = 30,
        cal_mode: str = "auto",
        ref_width_cm: float = 21.0,
        ref_height_cm: float = 29.7,
        apply_clahe: bool = True,
        reject_shadows: bool = True,
        reject_puddles: bool = True,
        reject_cracks: bool = True,
        reject_patches: bool = True,
    ) -> Dict[str, Any]:
        t0 = time.perf_counter()
        suffix = Path(filename).suffix or ".mp4"
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(video_bytes)
            tmp_path = tmp.name

        try:
            cap = cv2.VideoCapture(tmp_path)
            if not cap.isOpened():
                raise ValueError("Unable to open video file. Please upload MP4, MOV, AVI, or WEBM.")

            fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
            total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            vid_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
            vid_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
            duration_s = round(total_frames / max(1.0, fps), 2) if total_frames > 0 else 0.0

            step = max(1, int(round(fps / max(0.5, sample_fps))))
            if total_frames > 0:
                needed_step = int(math.ceil(total_frames / max(1, max_frames)))
                step = max(step, needed_step)

            timeline: List[Dict[str, Any]] = []
            keyframes: List[Dict[str, Any]] = []
            tracks: List[Dict[str, Any]] = []
            next_track_id = 1
            frame_idx = 0
            sampled_idx = 0
            peak_frame_result: Optional[Dict[str, Any]] = None
            peak_score = -1.0

            while sampled_idx < max_frames:
                ok, frame_bgr = cap.read()
                if not ok:
                    break
                if frame_idx % step != 0:
                    frame_idx += 1
                    continue

                timestamp_s = round(frame_idx / max(1.0, fps), 2)
                res = self.analyze_image(
                    frame_bgr,
                    filename=f"{filename}@t={timestamp_s}s",
                    conf_threshold=conf_threshold,
                    cal_mode=cal_mode,
                    ref_width_cm=ref_width_cm,
                    ref_height_cm=ref_height_cm,
                    apply_clahe=apply_clahe,
                    reject_shadows=reject_shadows,
                    reject_puddles=reject_puddles,
                    reject_cracks=reject_cracks,
                    reject_patches=reject_patches,
                    enable_distractor_mask=False,
                    include_relief=False,
                    fast_mode=True,
                )

                # Multi-frame motion-aware tracking (area similarity + IoU + predicted velocity)
                active_ids: List[int] = []
                frame_area = float(max(1, (vid_w or 640) * (vid_h or 480)))
                for p in res["potholes"]:
                    # Ignore tiny low-confidence edge specks in video passes
                    if p["area_px"] < frame_area * 0.008 and p["confidence"] < 0.72:
                        continue
                    bbox = p["bbox"]
                    cx = (bbox[0] + bbox[2]) * 0.5
                    cy = (bbox[1] + bbox[3]) * 0.5
                    area_p = float(max(1, p["area_px"]))
                    matched = None
                    best_m = 0.0
                    for tr in tracks:
                        dt_s = sampled_idx - tr["last_sampled"]
                        if dt_s <= 0 or dt_s > 4:
                            continue
                        iou = _compute_box_iou(bbox, tr["last_bbox"])
                        # Area ratio similarity prevents distinct potholes of different sizes from merging
                        area_ratio = min(area_p, tr["last_area_px"]) / max(area_p, tr["last_area_px"])
                        # Predict next centroid using tracked velocity (handles fast moving dashcam / overhead passes)
                        pred_cx = tr["last_cx"] + tr["vx"] * dt_s
                        pred_cy = tr["last_cy"] + tr["vy"] * dt_s
                        dist_pred = math.hypot(cx - pred_cx, cy - pred_cy)
                        dist_raw = math.hypot(cx - tr["last_cx"], cy - tr["last_cy"])
                        # Horizontal alignment for forward-moving road videos
                        dx = abs(cx - tr["last_cx"])
                        dy = abs(cy - tr["last_cy"])
                        diag = max(90.0, math.hypot(vid_w or 640, vid_h or 480) * 0.34)
                        motion_sim = max(0.0, 1.0 - min(dist_pred, dist_raw) / diag)
                        # Strong bonus when area nearly identical & moving vertically along same lane column
                        lane_match = 0.85 if (area_ratio > 0.72 and dx < (vid_w or 640) * 0.10 and dy < (vid_h or 480) * 0.45) else 0.0
                        score = max(iou, motion_sim * (0.45 + 0.55 * area_ratio), lane_match)
                        if score > 0.50 and area_ratio > 0.55 and score > best_m:
                            best_m = score
                            matched = tr

                    if matched is None:
                        matched = {
                            "track_id": next_track_id,
                            "first_seen_s": timestamp_s,
                            "last_seen_s": timestamp_s,
                            "last_sampled": sampled_idx,
                            "last_bbox": bbox,
                            "last_cx": cx,
                            "last_cy": cy,
                            "vx": 0.0,
                            "vy": 0.0,
                            "last_area_px": area_p,
                            "frames_seen": 1,
                            "peak_area_px": p["area_px"],
                            "peak_area_cm2": p["area_cm2"],
                            "peak_confidence": p["confidence"],
                            "severity": p["severity"],
                            "areas_px": [p["area_px"]],
                            "areas_cm2": [p["area_cm2"]] if p["area_cm2"] is not None else [],
                        }
                        tracks.append(matched)
                        next_track_id += 1
                    else:
                        dt_s = max(1, sampled_idx - matched["last_sampled"])
                        inst_vx = (cx - matched["last_cx"]) / dt_s
                        inst_vy = (cy - matched["last_cy"]) / dt_s
                        matched["vx"] = 0.6 * inst_vx + 0.4 * matched["vx"] if matched["frames_seen"] > 1 else inst_vx
                        matched["vy"] = 0.6 * inst_vy + 0.4 * matched["vy"] if matched["frames_seen"] > 1 else inst_vy
                        matched["last_seen_s"] = timestamp_s
                        matched["last_sampled"] = sampled_idx
                        matched["last_bbox"] = bbox
                        matched["last_cx"] = cx
                        matched["last_cy"] = cy
                        matched["last_area_px"] = area_p
                        matched["frames_seen"] += 1
                        matched["areas_px"].append(p["area_px"])
                        if p["area_cm2"] is not None:
                            matched["areas_cm2"].append(p["area_cm2"])
                        if p["area_px"] > matched["peak_area_px"]:
                            matched["peak_area_px"] = p["area_px"]
                        if p["area_cm2"] is not None and (matched["peak_area_cm2"] is None or p["area_cm2"] > matched["peak_area_cm2"]):
                            matched["peak_area_cm2"] = p["area_cm2"]
                        if p["confidence"] > matched["peak_confidence"]:
                            matched["peak_confidence"] = p["confidence"]
                        matched["severity"] = p["severity"]

                    p["track_id"] = matched["track_id"]
                    active_ids.append(matched["track_id"])

                timeline.append(
                    {
                        "frame_idx": frame_idx,
                        "timestamp_s": timestamp_s,
                        "count": res["pothole_count"],
                        "total_area_px": res["total_area_px"],
                        "total_area_cm2": res["total_area_cm2"],
                        "rejected_count": res["rejected_count"],
                        "active_track_ids": active_ids,
                    }
                )

                # Save annotated thumbnail keyframes for every interesting or evenly spaced frame
                if res["pothole_count"] > 0 or sampled_idx % max(1, max_frames // 8) == 0:
                    cal_mock = {"is_calibrated": res["calibration"]["is_calibrated"], "quad": res["calibration"].get("quad"), "line_points": res["calibration"].get("line_points"), "ref_width_cm": res["calibration"].get("ref_width_cm"), "ref_height_cm": res["calibration"].get("ref_height_cm")}
                    ann = self._render_annotated_overlay(frame_bgr, res["potholes"], res["rejected_regions"], cal_mock, show_bbox=True, show_rejected=True)
                    small_w = min(640, ann.shape[1])
                    small_h = int(ann.shape[0] * small_w / max(1, ann.shape[1]))
                    thumb = cv2.resize(ann, (small_w, small_h), interpolation=cv2.INTER_AREA)
                    if len(keyframes) < 12:
                        keyframes.append(
                            {
                                "frame_idx": frame_idx,
                                "timestamp_s": timestamp_s,
                                "count": res["pothole_count"],
                                "total_area_px": res["total_area_px"],
                                "total_area_cm2": res["total_area_cm2"],
                                "is_calibrated": res["calibration"]["is_calibrated"],
                                "image": _encode_jpeg(thumb, 76),
                            }
                        )

                # Track single best frame for full high-res + 3D relief inspection
                score = res["pothole_count"] * 10.0 + res["avg_confidence_pct"] * 0.1 + res["total_area_px"] / 1e5
                if score > peak_score:
                    peak_score = score
                    peak_frame_result = self.analyze_image(
                        frame_bgr,
                        filename=f"{filename} (Peak Frame @ {timestamp_s}s)",
                        conf_threshold=conf_threshold,
                        cal_mode=cal_mode,
                        ref_width_cm=ref_width_cm,
                        ref_height_cm=ref_height_cm,
                        apply_clahe=apply_clahe,
                        reject_shadows=reject_shadows,
                        reject_puddles=reject_puddles,
                        reject_cracks=reject_cracks,
                        reject_patches=reject_patches,
                        enable_distractor_mask=True,
                        include_relief=True,
                        fast_mode=False,
                    )

                sampled_idx += 1
                frame_idx += 1

            cap.release()
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

        # Consolidate unique tracked potholes (drop single-frame edge-entry artifacts when multi-frame tracks exist)
        persistent_tracks = [t for t in tracks if t["frames_seen"] >= 2]
        selected_tracks = persistent_tracks if (len(timeline) >= 6 and persistent_tracks) else tracks
        unique_tracks = []
        for tr in sorted(selected_tracks, key=lambda t: t["peak_area_px"], reverse=True):
            avg_px = int(round(float(np.mean(tr["areas_px"]))))
            avg_cm2 = round(float(np.mean(tr["areas_cm2"])), 2) if tr["areas_cm2"] else None
            unique_tracks.append(
                {
                    "track_id": f"T-{tr['track_id']}",
                    "first_seen_s": tr["first_seen_s"],
                    "last_seen_s": tr["last_seen_s"],
                    "frames_seen": tr["frames_seen"],
                    "avg_area_px": avg_px,
                    "peak_area_px": tr["peak_area_px"],
                    "avg_area_cm2": avg_cm2,
                    "peak_area_cm2": tr["peak_area_cm2"],
                    "peak_confidence": tr["peak_confidence"],
                    "severity": tr["severity"],
                }
            )

        dt_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        return {
            "filename": filename,
            "duration_s": duration_s,
            "fps": round(fps, 1),
            "width": vid_w,
            "height": vid_h,
            "total_frames": total_frames,
            "sampled_frames": len(timeline),
            "processing_ms": dt_ms,
            "unique_pothole_count": len(unique_tracks),
            "total_detections_across_frames": sum(t["count"] for t in timeline),
            "unique_tracks": unique_tracks,
            "timeline": timeline,
            "keyframes": keyframes,
            "peak_frame": peak_frame_result,
        }
