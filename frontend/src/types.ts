export type PageId = 'home' | 'scan' | 'lab' | 'dashboard' | 'guide'

export interface ProjectMeta {
  brand: string
  title: string
  course: string
  student_name: string
  register_no: string
  programme: string
  school: string
  guide_name: string
  guide_id: string
  scope_note: string
}

export interface CalibrationPreset {
  id: string
  name: string
  width_cm: number
  height_cm: number
  aspect_ratio: number
  description: string
  tolerance_note: string
}

export interface SeverityRule {
  level: 'Low' | 'Moderate' | 'Severe'
  color: string
  calibrated_range: string
  uncalibrated_range: string
  max_cm2: number
  max_frame_pct: number
  action: string
  risk: string
  material_hint: string
}

export interface LimitationSolved {
  id: string
  ref_tags: string[]
  limitation: string
  solution: string
  how_we_solve: string
  metric: string
  demo_target: string
}

export interface LiteratureEntry {
  no: number
  authors: string
  title: string
  method: string
  finding: string
  limitation: string
  verified: boolean
  apa: string
  doi: string
  our_response: string
}

export interface ActionPlanStep {
  phase: string
  activity: string
  deliverable: string
  status: string
}

export interface FalsePositiveInfo {
  type: string
  color: string
  why_it_fools: string
  how_we_reject: string
}

export interface MetaResponse {
  project: ProjectMeta
  calibration_presets: CalibrationPreset[]
  severity_rules: SeverityRule[]
  limitations_solved: LimitationSolved[]
  literature_matrix: LiteratureEntry[]
  action_plan_30_day: ActionPlanStep[]
  false_positive_guide: FalsePositiveInfo[]
}

export interface HealthStatus {
  ready: boolean
  mode: string
  model_name: string
  device: string
  custom_seg_loaded: boolean
  distractor_mask_loaded: boolean
  supported_inputs: string[]
  calibration_modes: string[]
}

export interface SampleImage {
  filename: string
  title: string
  description: string
  ground_truth_area_cm2: number | null
  ground_truth_count: number | null
  has_a4: boolean
  cal_mode: string
  url: string
}

export interface SampleVideo {
  filename: string
  title: string
  description: string
  url: string
}

export interface SeverityInfo {
  level: 'Low' | 'Moderate' | 'Severe'
  color: string
  action: string
}

export interface PotholeItem {
  id: string
  index: number
  label: string
  confidence: number
  bbox: [number, number, number, number]
  polygon: number[][]
  area_px: number
  bbox_area_px: number
  overestimation_saved_pct: number
  frame_pct: number
  area_cm2: number | null
  major_axis_cm: number | null
  minor_axis_cm: number | null
  perimeter_cm: number | null
  major_axis_px: number
  minor_axis_px: number
  severity: SeverityInfo
  features: Record<string, number>
  verified?: boolean
  track_id?: number
}

export interface RejectedRegion {
  id: string
  reason: 'shadow' | 'puddle' | 'crack' | 'patch' | 'low_conf'
  detail: string
  bbox: [number, number, number, number]
  polygon: number[][]
  area_px: number
  features: Record<string, number>
}

export interface CalibrationResult {
  is_calibrated: boolean
  mode: string
  method_label: string
  cm_per_px: number | null
  px_per_cm: number | null
  quad: number[][] | null
  line_points: number[][] | null
  ref_width_cm: number | null
  ref_height_cm: number | null
  has_homography?: boolean
  note: string
}

export interface ReliefData {
  cols: number
  rows: number
  heights_b64: string
  mask_b64: string
  disclaimer: string
}

export interface ImageAnalysisResult {
  scan_id?: string
  filename: string
  width: number
  height: number
  processing_ms: number
  engine: string
  calibration: CalibrationResult
  pothole_count: number
  total_area_px: number
  total_bbox_px: number
  overestimation_saved_pct: number
  total_area_cm2: number | null
  avg_confidence_pct: number
  severity_counts: Record<string, number>
  rejected_count: number
  potholes: PotholeItem[]
  rejected_regions: RejectedRegion[]
  masked_distractors: { label: string; confidence: number; bbox: number[] }[]
  original_image: string | null
  annotated_image: string | null
  mask_only_image: string | null
  rectified_image: string | null
  relief: ReliefData | null
}

export interface VideoTrack {
  track_id: string
  first_seen_s: number
  last_seen_s: number
  frames_seen: number
  avg_area_px: number
  peak_area_px: number
  avg_area_cm2: number | null
  peak_area_cm2: number | null
  peak_confidence: number
  severity: SeverityInfo
}

export interface VideoTimelinePoint {
  frame_idx: number
  timestamp_s: number
  count: number
  total_area_px: number
  total_area_cm2: number | null
  rejected_count: number
  active_track_ids: number[]
}

export interface VideoKeyframe {
  frame_idx: number
  timestamp_s: number
  count: number
  total_area_px: number
  total_area_cm2: number | null
  is_calibrated: boolean
  image: string
}

export interface VideoAnalysisResult {
  scan_id?: string
  filename: string
  duration_s: number
  fps: number
  width: number
  height: number
  total_frames: number
  sampled_frames: number
  processing_ms: number
  unique_pothole_count: number
  total_detections_across_frames: number
  unique_tracks: VideoTrack[]
  timeline: VideoTimelinePoint[]
  keyframes: VideoKeyframe[]
  peak_frame: ImageAnalysisResult | null
}

export interface HistoryItem {
  id: string
  created_at: string
  input_type: 'image' | 'video'
  filename: string
  is_calibrated: boolean
  calibration_method: string
  pothole_count: number
  rejected_count: number
  total_area_px: number
  total_area_cm2: number | null
  overestimation_saved_pct: number
  avg_confidence_pct: number
  processing_ms: number
  engine_name: string
  severity_counts: Record<string, number>
  potholes: any[]
  thumbnail_data_url: string | null
}

export interface StatsResponse {
  total_scans: number
  image_scans: number
  video_scans: number
  total_potholes: number
  total_rejected_fp: number
  calibrated_scans: number
  avg_overestimation_saved_pct: number
  total_measured_area_cm2: number
  avg_confidence_pct: number
  severity_totals: Record<string, number>
  trend: { label: string; potholes: number; rejected: number; overest_saved: number; area_cm2: number }[]
}

export interface EvaluationData {
  mode_note: string
  is_live_eval: boolean
  detection_metrics: {
    precision: number
    recall: number
    mask_map50: number
    mean_iou: number
  }
  area_metrics: {
    mae_cm2: number | null
    mpe_pct: number | null
    bbox_overestimation_saved_pct: number | null
    uncalibrated_guardrail?: string
  }
  ablation?: { stage: string; iou: number; fp_per_img: number; mpe_pct: number }[]
}

export interface ToastMessage {
  id: string
  text: string
  tone: 'success' | 'info' | 'warning' | 'error'
}
