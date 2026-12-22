# PaveMetric 3D — Road Pothole Detection & Area Measurement Platform

- **Live Website (GitHub Pages)**: [https://rakeshrakesh199893-sys.github.io/pavemetric-3d-pothole/](https://rakeshrakesh199893-sys.github.io/pavemetric-3d-pothole/)
- **Source Repository**: [https://github.com/rakeshrakesh199893-sys/pavemetric-3d-pothole](https://github.com/rakeshrakesh199893-sys/pavemetric-3d-pothole)

> **Dual-Mode Engine**: When hosted statically on GitHub Pages, PaveMetric 3D automatically runs its **in-browser HTML5 Canvas CV Engine** so photo uploads, batch audits, video uploads, live camera overlays, 3D relief meshes, and audit history work immediately with zero server setup. When run locally (`.\start_all.ps1`) or deployed via Docker/Render (`render.yaml`), it automatically switches to the full **FastAPI + OpenCV + YOLOv8 + SQLite** backend.

Full-stack **3D-animated web app**, **installable PWA**, **REST API**, **Streamlit desktop prototype**, and **YOLOv8-Seg training pipeline** built directly around the **UBCA398J Capstone Project Zeroth Review (Winter Semester 2026–27)** by **Rakesh R (`24BCA0067`)**, guided by **Dr. Prabukumar M (`11236`)**, SCORE, VIT.

## Research Limitations Solved

| Research Paper Limitation | How PaveMetric 3D Solves It |
| --- | --- |
| Bounding boxes overestimate intact pavement *[5]* | Irregular polygon instance segmentation showing exact **Box vs. Mask % error removed** on every scan |
| Thresholding fails on shadows, puddles, cracks & patches *[9, 14]* | CIELAB illumination normalization + multi-scale Black-Hat + texture roughness + inspectable 7-feature rejection filter |
| Pixel counts lack physical scale & perspective correction *[10]* | **Auto A4/card detection**, **4-point perspective homography**, **2-point ruler**, and strict **`px² only` uncalibrated guardrail** |
| LiDAR / Drone / SONAR hardware dependency *[1, 2, 8, 12, 13]* | Camera-only software supporting **Photos, Batch (10), Videos (IoU tracking), and Live Camera** |
| Separate area error unreported *[2, 3, 7, 10]* | Built-in **Ground-Truth Error Calculator (MAE, RMSE, MPE%)** & evaluation scripts |
| Conflating 2D depth estimates with area *[4, 13]* | Interactive **3D Optical Relief Preview** clearly separated from calibrated 2D surface area |

## Interactive 3D Scenes (Three.js)

1. **Hero 3D Road Scanner** — Sculpted asphalt crater, sweeping laser plane, polygon rim, bounding box overlay, A4 sheet & homography rays.
2. **3D Box vs. Mask Arena** — Explode/merge comparison showing wasted intact pavement inside bounding boxes.
3. **3D Perspective Rectification Tilt Simulator** — Drag tilt angle (0°–62°) and watch homography flatten the road plane live.
4. **3D Exploded 5-Stage CV Pipeline** — Isolate each stage plate interactively.
5. **Real-Image 3D Relief Viewer** — Converts every analyzed photo or video peak frame into an orbitable 3D surface mesh (Photo Mesh, Mask Relief, Wireframe).

## Run Locally

```powershell
# Full 3D Website + PWA + REST API (http://127.0.0.1:8020)
cd road-pothole-measurement
.\start_all.ps1

# Optional Streamlit prototype
streamlit run streamlit_app.py
```

## Plug In Custom Fine-Tuned YOLOv8-Seg Weights

```powershell
python ml/prepare_dataset.py --images path/to/images --labels path/to/polygon_labels
python ml/train_yolov8_seg.py --data ml/dataset.yaml --epochs 60 --imgsz 640
python ml/evaluate_area.py --weights backend/models/pothole_yolov8_seg_best.pt --data ml/dataset.yaml
```

Dropping `pothole_yolov8_seg_best.pt` into `backend/models/` automatically upgrades the backend from hybrid CV to deep-learning YOLOv8-Seg instance segmentation on restart.
