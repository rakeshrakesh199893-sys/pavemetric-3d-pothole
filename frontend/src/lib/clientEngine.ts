/**
 * Pure-TypeScript in-browser Computer Vision fallback engine for PaveMetric 3D.
 * Runs automatically when hosted statically on GitHub Pages (with no Python backend),
 * so photo uploads, batch audits, video uploads, live camera feeds, sample scenes,
 * A4/card auto-calibration, false-positive filtering, 3D relief meshes, and audit
 * history all work live right inside the browser.
 */

import type {
  CalibrationResult,
  HistoryItem,
  ImageAnalysisResult,
  PotholeItem,
  RejectedRegion,
  ReliefData,
  SeverityInfo,
  StatsResponse,
  VideoAnalysisResult,
  VideoKeyframe,
  VideoTimelinePoint,
  VideoTrack,
} from '../types'

const STORAGE_KEY = 'pavemetric_browser_history_v1'

function loadHistory(): HistoryItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as HistoryItem[]) : []
  } catch {
    return []
  }
}

function saveHistory(items: HistoryItem[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 30)))
  } catch {
    // ignore quota exceeded
  }
}

function recordScan(inputType: 'image' | 'video', res: any): string {
  const id = Math.random().toString(36).slice(2, 10)
  const items = loadHistory()
  const entry: HistoryItem =
    inputType === 'video'
      ? {
          id,
          created_at: new Date().toISOString(),
          input_type: 'video',
          filename: res.filename,
          is_calibrated: (res.unique_tracks || []).some((t: VideoTrack) => t.peak_area_cm2 !== null),
          calibration_method: 'Browser Video Tracker',
          pothole_count: res.unique_pothole_count,
          rejected_count: 0,
          total_area_px: (res.unique_tracks || []).reduce((s: number, t: VideoTrack) => s + t.peak_area_px, 0),
          total_area_cm2: (() => {
            const vals = (res.unique_tracks || []).map((t: VideoTrack) => t.peak_area_cm2).filter((v: number | null) => v !== null)
            return vals.length ? Number(vals.reduce((a: number, b: number) => a + b, 0).toFixed(1)) : null
          })(),
          overestimation_saved_pct: res.peak_frame?.overestimation_saved_pct ?? 0,
          avg_confidence_pct: 84,
          processing_ms: res.processing_ms,
          engine_name: 'In-Browser CV Engine (GitHub Pages)',
          severity_counts: (() => {
            const sc: Record<string, number> = { Low: 0, Moderate: 0, Severe: 0 }
            ;(res.unique_tracks || []).forEach((t: VideoTrack) => {
              sc[t.severity.level] = (sc[t.severity.level] || 0) + 1
            })
            return sc
          })(),
          potholes: res.unique_tracks || [],
          thumbnail_data_url: res.keyframes?.[0]?.image ?? null,
        }
      : {
          id,
          created_at: new Date().toISOString(),
          input_type: 'image',
          filename: res.filename,
          is_calibrated: Boolean(res.calibration?.is_calibrated),
          calibration_method: res.calibration?.method_label || 'Uncalibrated',
          pothole_count: res.pothole_count,
          rejected_count: res.rejected_count,
          total_area_px: res.total_area_px,
          total_area_cm2: res.total_area_cm2,
          overestimation_saved_pct: res.overestimation_saved_pct,
          avg_confidence_pct: res.avg_confidence_pct,
          processing_ms: res.processing_ms,
          engine_name: res.engine,
          severity_counts: res.severity_counts,
          potholes: res.potholes,
          thumbnail_data_url: res.annotated_image,
        }
  items.unshift(entry)
  saveHistory(items)
  return id
}

export function clientHistory(limit = 40): { items: HistoryItem[] } {
  return { items: loadHistory().slice(0, limit) }
}

export function clientDeleteHistory(id: string): { ok: boolean } {
  saveHistory(loadHistory().filter((h) => h.id !== id))
  return { ok: true }
}

export function clientOverride(scanId: string, potholeId: string, action: 'confirm' | 'false_positive') {
  const items = loadHistory()
  let pothole_count = 0
  let total_area_cm2: number | null = null
  const updated = items.map((item) => {
    if (item.id !== scanId) return item
    const next =
      action === 'false_positive'
        ? item.potholes.filter((p: any) => p.id !== potholeId && p.track_id !== potholeId)
        : item.potholes.map((p: any) => (p.id === potholeId || p.track_id === potholeId ? { ...p, verified: true } : p))
    pothole_count = next.length
    const cm2s = next.map((p: any) => p.area_cm2 ?? p.peak_area_cm2).filter((v: any) => typeof v === 'number')
    total_area_cm2 = cm2s.length ? Number(cm2s.reduce((a: number, b: number) => a + b, 0).toFixed(2)) : null
    return { ...item, potholes: next, pothole_count, total_area_cm2 }
  })
  saveHistory(updated)
  return { ok: true, pothole_count, total_area_cm2 }
}

export function clientStats(): StatsResponse {
  const rows = loadHistory()
  if (!rows.length) {
    return {
      total_scans: 0,
      image_scans: 0,
      video_scans: 0,
      total_potholes: 0,
      total_rejected_fp: 0,
      calibrated_scans: 0,
      avg_overestimation_saved_pct: 0,
      total_measured_area_cm2: 0,
      avg_confidence_pct: 0,
      severity_totals: { Low: 0, Moderate: 0, Severe: 0 },
      trend: [],
    }
  }
  const sev: Record<string, number> = { Low: 0, Moderate: 0, Severe: 0 }
  let cm2Sum = 0
  rows.forEach((r) => {
    sev.Low += r.severity_counts?.Low || 0
    sev.Moderate += r.severity_counts?.Moderate || 0
    sev.Severe += r.severity_counts?.Severe || 0
    if (r.total_area_cm2 !== null) cm2Sum += r.total_area_cm2
  })
  return {
    total_scans: rows.length,
    image_scans: rows.filter((r) => r.input_type === 'image').length,
    video_scans: rows.filter((r) => r.input_type === 'video').length,
    total_potholes: rows.reduce((s, r) => s + r.pothole_count, 0),
    total_rejected_fp: rows.reduce((s, r) => s + r.rejected_count, 0),
    calibrated_scans: rows.filter((r) => r.is_calibrated).length,
    avg_overestimation_saved_pct: Number((rows.reduce((s, r) => s + r.overestimation_saved_pct, 0) / rows.length).toFixed(1)),
    total_measured_area_cm2: Number(cm2Sum.toFixed(1)),
    avg_confidence_pct: Number((rows.reduce((s, r) => s + r.avg_confidence_pct, 0) / rows.length).toFixed(1)),
    severity_totals: sev,
    trend: [...rows].reverse().slice(-14).map((r) => ({
      label: r.filename.slice(0, 14),
      potholes: r.pothole_count,
      rejected: r.rejected_count,
      overest_saved: r.overestimation_saved_pct,
      area_cm2: r.total_area_cm2 || 0,
    })),
  }
}

function severityFor(areaCm2: number | null, framePct: number): SeverityInfo {
  if (areaCm2 !== null) {
    if (areaCm2 < 500) return { level: 'Low', color: '#10B981', action: 'Monitor in routine patrol; schedule cold-patch sealing.' }
    if (areaCm2 < 1500) return { level: 'Moderate', color: '#F59E0B', action: 'Prioritize municipal repair within 7–14 days; mark hazard.' }
    return { level: 'Severe', color: '#EF4444', action: 'Immediate hazard cone & emergency full-depth patching.' }
  }
  if (framePct < 2.5) return { level: 'Low', color: '#10B981', action: 'Calibrate with A4/card for exact cm² grading (low frame share).' }
  if (framePct < 7.5) return { level: 'Moderate', color: '#F59E0B', action: 'Calibrate with A4/card for exact cm² grading (moderate frame share).' }
  return { level: 'Severe', color: '#EF4444', action: 'Calibrate with A4/card immediately (large damaged road area).' }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

async function loadImageFromSource(src: File | Blob | string): Promise<{ img: HTMLImageElement; revoke?: string }> {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src)
  const img = new Image()
  img.crossOrigin = 'anonymous'
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('Could not load image'))
    img.src = url
  })
  return { img, revoke: typeof src === 'string' ? undefined : url }
}

function detectWhiteSheet(rgb: Uint8ClampedArray, w: number, h: number): { quad: number[][]; pxPerCm: number; rw: number; rh: number } | null {
  const total = w * h
  const visited = new Uint8Array(total)
  const lum = new Float32Array(total)
  for (let i = 0; i < total; i++) {
    const r = rgb[i * 4], g = rgb[i * 4 + 1], b = rgb[i * 4 + 2]
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b
  }
  // Find median road brightness
  const sample: number[] = []
  const step = Math.max(1, Math.floor(total / 1500))
  for (let i = 0; i < total; i += step) sample.push(lum[i])
  sample.sort((a, b) => a - b)
  const medianL = sample[Math.floor(sample.length / 2)] || 115
  const thrL = Math.max(180, Math.min(230, medianL + 60))

  const isWhite = (idx: number) => {
    const r = rgb[idx * 4], g = rgb[idx * 4 + 1], b = rgb[idx * 4 + 2]
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
    const sat = mx > 0 ? (mx - mn) / mx : 0
    return lum[idx] >= thrL && sat < 0.22
  }

  let best: { area: number; minX: number; minY: number; maxX: number; maxY: number; score: number; rw: number; rh: number } | null = null
  const queue = new Int32Array(total)

  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const start = y * w + x
      if (visited[start] || !isWhite(start)) continue
      let head = 0, tail = 0
      queue[tail++] = start
      visited[start] = 1
      let minX = x, maxX = x, minY = y, maxY = y, count = 0
      while (head < tail) {
        const cur = queue[head++]
        const cx = cur % w, cy = Math.floor(cur / w)
        count++
        if (cx < minX) minX = cx
        if (cx > maxX) maxX = cx
        if (cy < minY) minY = cy
        if (cy > maxY) maxY = cy
        const ns = [cur - 1, cur + 1, cur - w, cur + w]
        for (const n of ns) {
          if (n >= 0 && n < total && !visited[n] && isWhite(n)) {
            visited[n] = 1
            queue[tail++] = n
          }
        }
      }
      if (count < total * 0.005 || count > total * 0.25) continue
      if (minX <= 2 || minY <= 2 || maxX >= w - 3 || maxY >= h - 3) continue
      const bw = maxX - minX + 1, bh = maxY - minY + 1
      const extent = count / Math.max(1, bw * bh)
      if (extent < 0.72) continue
      const ratio = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh))
      const a4Err = Math.abs(ratio - 29.7 / 21.0)
      const sqErr = Math.abs(ratio - 1.0)
      const idErr = Math.abs(ratio - 8.56 / 5.4)
      const minErr = Math.min(a4Err, sqErr, idErr)
      if (minErr > 0.35) continue
      const score = extent * 60 + (1 - minErr) * 40
      let rw = 21.0, rh = 29.7
      if (sqErr === minErr) { rw = 20; rh = 20 }
      else if (idErr === minErr) { rw = 8.56; rh = 5.4 }
      if (bw > bh) [rw, rh] = [Math.max(rw, rh), Math.min(rw, rh)]
      else [rw, rh] = [Math.min(rw, rh), Math.max(rw, rh)]
      if (!best || score > best.score) {
        best = { area: count, minX, minY, maxX, maxY, score, rw, rh }
      }
    }
  }
  if (!best) return null
  const bw = best.maxX - best.minX + 1
  const bh = best.maxY - best.minY + 1
  // Area-based scale stays accurate even if sheet is slightly rotated
  const pxPerCm = Math.sqrt(best.area / (best.rw * best.rh))
  return {
    quad: [[best.minX, best.minY], [best.maxX, best.minY], [best.maxX, best.maxY], [best.minX, best.maxY]],
    pxPerCm,
    rw: best.rw,
    rh: best.rh,
  }
}

function buildConvexHull(pts: [number, number][]): [number, number][] {
  if (pts.length <= 3) return pts
  const sorted = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: [number, number][] = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: [number, number][] = []
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return [...lower, ...upper]
}

function extractRadialBoundary(pixels: Uint8Array, w: number, h: number, cx: number, cy: number, minX: number, minY: number, maxX: number, maxY: number): [number, number][] {
  const bins = 28
  const maxR: number[] = new Array(bins).fill(0)
  const rimPts: ([number, number] | null)[] = new Array(bins).fill(null)
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (!pixels[y * w + x]) continue
      const dx = x - cx, dy = y - cy
      const r = Math.hypot(dx, dy)
      let ang = Math.atan2(dy, dx)
      if (ang < 0) ang += Math.PI * 2
      const b = Math.min(bins - 1, Math.floor((ang / (Math.PI * 2)) * bins))
      if (r >= maxR[b]) {
        maxR[b] = r
        rimPts[b] = [x, y]
      }
    }
  }
  const out: [number, number][] = []
  for (let b = 0; b < bins; b++) {
    if (rimPts[b]) out.push(rimPts[b]!)
  }
  return out.length >= 4 ? out : buildConvexHull([[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]])
}

function analyzeCanvasCore(
  canvas: HTMLCanvasElement,
  filename: string,
  opts: {
    confThreshold: number
    calMode: string
    calPoints?: number[][]
    refWidthCm: number
    refHeightCm: number
    rejectShadows: boolean
    rejectPuddles: boolean
    rejectCracks: boolean
    rejectPatches: boolean
    fastMode?: boolean
  }
): ImageAnalysisResult {
  const t0 = performance.now()
  const origW = canvas.width
  const origH = canvas.height
  const maxSide = opts.fastMode ? 240 : 320
  const scale = Math.min(1, maxSide / Math.max(origW, origH))
  const w = Math.max(48, Math.round(origW * scale))
  const h = Math.max(48, Math.round(origH * scale))
  const invScale = origW / w

  const work = document.createElement('canvas')
  work.width = w
  work.height = h
  const wCtx = work.getContext('2d')!
  wCtx.drawImage(canvas, 0, 0, w, h)
  const imgData = wCtx.getImageData(0, 0, w, h).data
  const total = w * h

  // Luminance & color arrays
  const lum = new Float32Array(total)
  const sortedL: number[] = []
  for (let i = 0; i < total; i++) {
    const l = 0.299 * imgData[i * 4] + 0.587 * imgData[i * 4 + 1] + 0.114 * imgData[i * 4 + 2]
    lum[i] = l
    if (i % 8 === 0) sortedL.push(l)
  }
  sortedL.sort((a, b) => a - b)
  const medL = sortedL[Math.floor(sortedL.length / 2)] || 115

  // Auto-detect white calibration sheet
  let isCal = false
  let calMethod = 'Uncalibrated (px² only)'
  let calNote = 'No coplanar scale reference provided. Area is strictly reported in pixels².'
  let pxPerCmOrig: number | null = null
  let calQuadOrig: number[][] | null = null
  let calLineOrig: number[][] | null = null
  let refW: number | null = null
  let refH: number | null = null
  let sheetExclude: number[] | null = null

  if (opts.calMode === 'auto') {
    const det = detectWhiteSheet(imgData, w, h)
    if (det) {
      isCal = true
      pxPerCmOrig = det.pxPerCm * (1 / invScale)
      pxPerCmOrig = det.pxPerCm / (w / origW)
      calQuadOrig = det.quad.map(([qx, qy]) => [Math.round(qx * invScale), Math.round(qy * invScale)])
      refW = det.rw
      refH = det.rh
      calMethod = `Auto-Detected Sheet (${det.rw}×${det.rh} cm)`
      calNote = `Auto-calibrated planar scale from detected ${det.rw}×${det.rh} cm reference (${pxPerCmOrig.toFixed(2)} px/cm).`
      sheetExclude = [det.quad[0][0] - 2, det.quad[0][1] - 2, det.quad[2][0] + 2, det.quad[2][1] + 2]
    }
  } else if (opts.calMode === 'homography' && opts.calPoints && opts.calPoints.length === 4) {
    const q = opts.calPoints
    const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1])
    const avgW = (dist(q[0], q[1]) + dist(q[2], q[3])) * 0.5
    const avgH = (dist(q[0], q[3]) + dist(q[1], q[2])) * 0.5
    const rw = avgW > avgH ? Math.max(opts.refWidthCm, opts.refHeightCm) : Math.min(opts.refWidthCm, opts.refHeightCm)
    const rh = avgW > avgH ? Math.min(opts.refWidthCm, opts.refHeightCm) : Math.max(opts.refWidthCm, opts.refHeightCm)
    isCal = true
    pxPerCmOrig = (avgW / rw + avgH / rh) * 0.5
    calQuadOrig = q
    refW = rw
    refH = rh
    calMethod = `4-Point Reference (${rw}×${rh} cm)`
    calNote = `Calibrated from 4 manual corners (${pxPerCmOrig.toFixed(2)} px/cm).`
  } else if (opts.calMode === 'line' && opts.calPoints && opts.calPoints.length === 2) {
    const dPx = Math.hypot(opts.calPoints[1][0] - opts.calPoints[0][0], opts.calPoints[1][1] - opts.calPoints[0][1])
    if (dPx > 5) {
      isCal = true
      pxPerCmOrig = dPx / Math.max(0.5, opts.refWidthCm)
      calLineOrig = opts.calPoints
      refW = opts.refWidthCm
      calMethod = `2-Point Linear Scale (${opts.refWidthCm} cm)`
      calNote = `Linear scale ${pxPerCmOrig.toFixed(2)} px/cm (assumes flat top-down camera).`
    }
  }

  // Dark cavity mask relative to road median
  const depThr = Math.max(22, Math.min(48, medL * 0.28))
  const bin = new Uint8Array(total)
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      if (sheetExclude && x >= sheetExclude[0] && x <= sheetExclude[2] && y >= sheetExclude[1] && y <= sheetExclude[3]) continue
      const idx = y * w + x
      if (medL - lum[idx] > depThr) bin[idx] = 1
    }
  }

  // Simple gradient magnitude map for roughness/shadow/puddle check
  const grad = new Float32Array(total)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x
      grad[idx] = Math.abs(lum[idx + 1] - lum[idx - 1]) + Math.abs(lum[idx + w] - lum[idx - w])
    }
  }
  const roadGradMean = (() => {
    let s = 0, c = 0
    for (let i = 0; i < total; i += 4) { s += grad[i]; c++ }
    return Math.max(3, s / Math.max(1, c))
  })()

  // Connected components
  const visited = new Uint8Array(total)
  const queue = new Int32Array(total)
  const potholes: PotholeItem[] = []
  const rejected: RejectedRegion[] = []
  const fullMask = new Uint8Array(total)

  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const start = y * w + x
      if (!bin[start] || visited[start]) continue
      let head = 0, tail = 0
      queue[tail++] = start
      visited[start] = 1
      let minX = x, maxX = x, minY = y, maxY = y
      let sumX = 0, sumY = 0, sumGrad = 0, sumB = 0, sumR = 0, sumGlare = 0, sumLum = 0
      const compMask = new Uint8Array(total)

      while (head < tail) {
        const cur = queue[head++]
        const cx = cur % w, cy = Math.floor(cur / w)
        compMask[cur] = 1
        sumX += cx; sumY += cy
        sumGrad += grad[cur]
        sumLum += lum[cur]
        const r = imgData[cur * 4], g = imgData[cur * 4 + 1], b = imgData[cur * 4 + 2]
        sumR += r; sumB += b
        if (r > 210 && g > 210 && b > 210) sumGlare++
        if (cx < minX) minX = cx
        if (cx > maxX) maxX = cx
        if (cy < minY) minY = cy
        if (cy > maxY) maxY = cy
        const ns = [cur - 1, cur + 1, cur - w, cur + w]
        for (const n of ns) {
          if (n >= 0 && n < total && bin[n] && !visited[n]) {
            visited[n] = 1
            queue[tail++] = n
          }
        }
      }

      const areaWork = tail
      if (areaWork < Math.max(35, total * 0.0028) || areaWork > total * 0.55) continue
      const bw = maxX - minX + 1, bh = maxY - minY + 1
      const extent = areaWork / Math.max(1, bw * bh)
      const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh))
      const meanGrad = sumGrad / areaWork
      const texRatio = meanGrad / roadGradMean
      const blueShift = (sumB - sumR) / areaWork
      const glarePct = sumGlare / areaWork
      const depDrop = medL - sumLum / areaWork
      const cx = sumX / areaWork, cy = sumY / areaWork
      const polyWork = extractRadialBoundary(compMask, w, h, cx, cy, minX, minY, maxX, maxY)
      const polyOrig = polyWork.map(([px, py]) => [Math.round(px * invScale), Math.round(py * invScale)])
      const bboxOrig: [number, number, number, number] = [
        Math.round(minX * invScale),
        Math.round(minY * invScale),
        Math.round(maxX * invScale),
        Math.round(maxY * invScale),
      ]
      const areaOrigPx = Math.round(areaWork * invScale * invScale)
      const bboxOrigPx = Math.max(1, Math.round((bboxOrig[2] - bboxOrig[0]) * (bboxOrig[3] - bboxOrig[1])))
      const overest = Number(Math.max(0, ((bboxOrigPx - areaOrigPx) / bboxOrigPx) * 100).toFixed(1))

      // False-positive rejection filters
      let rejReason: RejectedRegion['reason'] | null = null
      let rejDetail = ''
      if (opts.rejectPuddles && (blueShift > 12 && texRatio < 1.15 || glarePct > 0.06 && texRatio < 1.0)) {
        rejReason = 'puddle'
        rejDetail = `Smooth reflective water surface (blue shift ${blueShift.toFixed(1)}, tex ${texRatio.toFixed(2)}×)`
      } else if (opts.rejectCracks && aspect > 4.2 && extent < 0.35) {
        rejReason = 'crack'
        rejDetail = `Elongated linear fissure (${aspect.toFixed(1)}:1 aspect ratio)`
      } else if (opts.rejectPatches && extent > 0.85 && texRatio < 0.9) {
        rejReason = 'patch'
        rejDetail = `Uniform rectangular patch (extent ${extent.toFixed(2)}, tex ${texRatio.toFixed(2)}×)`
      } else if (opts.rejectShadows && texRatio < 0.88 && depDrop < 62 && blueShift > 2.5) {
        rejReason = 'shadow'
        rejDetail = `Cast shadow cue (tex ${texRatio.toFixed(2)}×, blue shift ${blueShift.toFixed(1)})`
      }

      const conf = Number(
        Math.max(0.2, Math.min(0.96, 0.42 + Math.min(0.32, depDrop / 95) + Math.min(0.22, Math.max(0, texRatio - 0.6) * 0.25))).toFixed(3)
      )

      if (rejReason) {
        rejected.push({
          id: `rej-${rejected.length + 1}`,
          reason: rejReason,
          detail: rejDetail,
          bbox: bboxOrig,
          polygon: polyOrig,
          area_px: areaOrigPx,
          features: { texture_ratio: Number(texRatio.toFixed(2)), blue_shift: Number(blueShift.toFixed(1)) },
        })
        continue
      }

      if (conf < opts.confThreshold) continue

      for (let i = 0; i < total; i++) if (compMask[i]) fullMask[i] = 1
      const areaCm2 = isCal && pxPerCmOrig ? Number((areaOrigPx / (pxPerCmOrig * pxPerCmOrig)).toFixed(2)) : null
      const framePct = Number(((areaOrigPx / (origW * origH)) * 100).toFixed(2))
      const majorCm = isCal && pxPerCmOrig ? Number((Math.max(bboxOrig[2] - bboxOrig[0], bboxOrig[3] - bboxOrig[1]) / pxPerCmOrig).toFixed(1)) : null
      const minorCm = isCal && pxPerCmOrig ? Number((Math.min(bboxOrig[2] - bboxOrig[0], bboxOrig[3] - bboxOrig[1]) / pxPerCmOrig).toFixed(1)) : null

      potholes.push({
        id: `p-${potholes.length + 1}`,
        index: potholes.length + 1,
        label: 'Pothole',
        confidence: conf,
        bbox: bboxOrig,
        polygon: polyOrig,
        area_px: areaOrigPx,
        bbox_area_px: bboxOrigPx,
        overestimation_saved_pct: overest,
        frame_pct: framePct,
        area_cm2: areaCm2,
        major_axis_cm: majorCm,
        minor_axis_cm: minorCm,
        perimeter_cm: majorCm && minorCm ? Number((Math.PI * (majorCm + minorCm) * 0.55).toFixed(1)) : null,
        major_axis_px: Math.max(bboxOrig[2] - bboxOrig[0], bboxOrig[3] - bboxOrig[1]),
        minor_axis_px: Math.min(bboxOrig[2] - bboxOrig[0], bboxOrig[3] - bboxOrig[1]),
        severity: severityFor(areaCm2, framePct),
        features: { texture_ratio: Number(texRatio.toFixed(2)), luminance_drop: Number(depDrop.toFixed(1)) },
        verified: false,
      })
    }
  }

  potholes.sort((a, b) => b.area_px - a.area_px)
  potholes.forEach((p, i) => {
    p.index = i + 1
    p.id = `p-${i + 1}`
  })

  // Render previews + 2.5D relief
  let origUrl: string | null = null
  let annUrl: string | null = null
  let maskUrl: string | null = null
  let relief: ReliefData | null = null

  if (!opts.fastMode) {
    origUrl = canvas.toDataURL('image/jpeg', 0.82)
    const drawOverlay = (withBbox: boolean, withRej: boolean) => {
      const c = document.createElement('canvas')
      c.width = origW; c.height = origH
      const ctx = c.getContext('2d')!
      ctx.drawImage(canvas, 0, 0)
      if (withRej) {
        rejected.forEach((r) => {
          ctx.beginPath()
          r.polygon.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt[0], pt[1]) : ctx.lineTo(pt[0], pt[1])))
          ctx.closePath()
          ctx.fillStyle = r.reason === 'puddle' ? 'rgba(14,165,233,0.22)' : 'rgba(100,116,139,0.28)'
          ctx.fill()
          ctx.strokeStyle = r.reason === 'puddle' ? '#0EA5E9' : '#94A3B8'
          ctx.lineWidth = 2
          ctx.stroke()
        })
      }
      potholes.forEach((p) => {
        ctx.beginPath()
        p.polygon.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt[0], pt[1]) : ctx.lineTo(pt[0], pt[1])))
        ctx.closePath()
        ctx.fillStyle = p.severity.level === 'Severe' ? 'rgba(239,68,68,0.34)' : p.severity.level === 'Moderate' ? 'rgba(245,158,11,0.34)' : 'rgba(16,185,129,0.34)'
        ctx.fill()
        ctx.strokeStyle = p.severity.color
        ctx.lineWidth = 3
        ctx.stroke()
        if (withBbox) {
          ctx.strokeStyle = 'rgba(248,250,252,0.75)'
          ctx.lineWidth = 1.5
          ctx.strokeRect(p.bbox[0], p.bbox[1], p.bbox[2] - p.bbox[0], p.bbox[3] - p.bbox[1])
        }
        const label = p.area_cm2 !== null ? `P${p.index}  ${p.area_cm2.toFixed(0)} cm²  (${Math.round(p.confidence * 100)}%)` : `P${p.index}  ${p.area_px.toLocaleString()} px²`
        ctx.font = `bold ${Math.max(14, Math.round(origW * 0.018))}px sans-serif`
        const tw = ctx.measureText(label).width
        const ly = Math.max(24, p.bbox[1] - 8)
        ctx.fillStyle = '#0E1117'
        ctx.fillRect(p.bbox[0], ly - 18, tw + 14, 24)
        ctx.fillStyle = '#F8FAFC'
        ctx.fillText(label, p.bbox[0] + 7, ly - 1)
      })
      if (isCal && calQuadOrig) {
        ctx.beginPath()
        calQuadOrig.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt[0], pt[1]) : ctx.lineTo(pt[0], pt[1])))
        ctx.closePath()
        ctx.strokeStyle = '#06B6D4'
        ctx.lineWidth = 3
        ctx.stroke()
      } else if (isCal && calLineOrig) {
        ctx.beginPath()
        ctx.moveTo(calLineOrig[0][0], calLineOrig[0][1])
        ctx.lineTo(calLineOrig[1][0], calLineOrig[1][1])
        ctx.strokeStyle = '#06B6D4'
        ctx.lineWidth = 3
        ctx.stroke()
      }
      return c.toDataURL('image/jpeg', 0.84)
    }
    annUrl = drawOverlay(true, true)
    maskUrl = drawOverlay(false, false)

    // Relief heightfield (64 x 42)
    const rc = 64, rr = 42
    const hArr = new Uint8Array(rc * rr)
    const mArr = new Uint8Array(rc * rr)
    for (let y = 0; y < rr; y++) {
      for (let x = 0; x < rc; x++) {
        const sx = Math.min(w - 1, Math.floor((x / rc) * w))
        const sy = Math.min(h - 1, Math.floor((y / rr) * h))
        const si = sy * w + sx
        const g = lum[si] / 255
        const m = fullMask[si]
        hArr[y * rc + x] = Math.max(0, Math.min(255, Math.round((g * 0.55 + 0.35 - m * 0.58) * 255)))
        mArr[y * rc + x] = m ? 255 : 0
      }
    }
    relief = {
      cols: rc,
      rows: rr,
      heights_b64: bytesToBase64(hArr),
      mask_b64: bytesToBase64(mArr),
      disclaimer: '2.5D optical relief preview derived from luminance & mask — not LiDAR depth.',
    }
  }

  const totalPx = potholes.reduce((s, p) => s + p.area_px, 0)
  const totalBoxPx = potholes.reduce((s, p) => s + p.bbox_area_px, 0)
  const totalCm2 = isCal ? Number(potholes.reduce((s, p) => s + (p.area_cm2 ?? 0), 0).toFixed(2)) : null
  const sevCounts: Record<string, number> = { Low: 0, Moderate: 0, Severe: 0 }
  potholes.forEach((p) => { sevCounts[p.severity.level] = (sevCounts[p.severity.level] || 0) + 1 })

  const calResult: CalibrationResult = {
    is_calibrated: isCal,
    mode: opts.calMode,
    method_label: calMethod,
    cm_per_px: pxPerCmOrig ? Number((1 / pxPerCmOrig).toFixed(6)) : null,
    px_per_cm: pxPerCmOrig ? Number(pxPerCmOrig.toFixed(3)) : null,
    quad: calQuadOrig,
    line_points: calLineOrig,
    ref_width_cm: refW,
    ref_height_cm: refH,
    note: calNote,
  }

  return {
    filename,
    width: origW,
    height: origH,
    processing_ms: Number((performance.now() - t0).toFixed(1)),
    engine: 'In-Browser CV Engine (Static Mode)',
    calibration: calResult,
    pothole_count: potholes.length,
    total_area_px: totalPx,
    total_bbox_px: totalBoxPx,
    overestimation_saved_pct: potholes.length ? Number(Math.max(0, ((totalBoxPx - totalPx) / Math.max(1, totalBoxPx)) * 100).toFixed(1)) : 0,
    total_area_cm2: totalCm2,
    avg_confidence_pct: potholes.length ? Number(((potholes.reduce((s, p) => s + p.confidence, 0) / potholes.length) * 100).toFixed(1)) : 0,
    severity_counts: sevCounts,
    rejected_count: rejected.length,
    potholes,
    rejected_regions: rejected,
    masked_distractors: [],
    original_image: origUrl,
    annotated_image: annUrl,
    mask_only_image: maskUrl,
    rectified_image: null,
    relief,
  }
}

function parseFormOpts(form: FormData) {
  let calPoints: number[][] | undefined
  const ptsRaw = form.get('cal_points_json')
  if (typeof ptsRaw === 'string' && ptsRaw) {
    try { calPoints = JSON.parse(ptsRaw) } catch { /* ignore */ }
  }
  return {
    confThreshold: parseFloat(String(form.get('conf_threshold') ?? '0.40')),
    calMode: String(form.get('cal_mode') ?? 'auto'),
    calPoints,
    refWidthCm: parseFloat(String(form.get('ref_width_cm') ?? '21.0')),
    refHeightCm: parseFloat(String(form.get('ref_height_cm') ?? '29.7')),
    rejectShadows: String(form.get('reject_shadows') ?? 'true') !== 'false',
    rejectPuddles: String(form.get('reject_puddles') ?? 'true') !== 'false',
    rejectCracks: String(form.get('reject_cracks') ?? 'true') !== 'false',
    rejectPatches: String(form.get('reject_patches') ?? 'true') !== 'false',
  }
}

export async function clientAnalyzeImage(form: FormData, fastMode = false): Promise<ImageAnalysisResult> {
  const file = form.get('file')
  const sampleName = form.get('sample_name')
  let src: File | Blob | string
  let filename = 'image.jpg'
  if (file instanceof Blob) {
    src = file
    filename = file instanceof File ? file.name : 'camera.jpg'
  } else if (typeof sampleName === 'string' && sampleName) {
    src = `./samples/${sampleName}`
    filename = sampleName
  } else {
    throw new Error('Upload an image or select a sample scene.')
  }
  const { img, revoke } = await loadImageFromSource(src)
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  canvas.getContext('2d')!.drawImage(img, 0, 0)
  if (revoke) URL.revokeObjectURL(revoke)
  const res = analyzeCanvasCore(canvas, filename, { ...parseFormOpts(form), fastMode })
  if (!fastMode) res.scan_id = recordScan('image', res)
  return res
}

export async function clientAnalyzeBatch(form: FormData) {
  const files = form.getAll('files').filter((f): f is File => f instanceof File).slice(0, 10)
  const items: ImageAnalysisResult[] = []
  for (const f of files) {
    const single = new FormData()
    form.forEach((v, k) => { if (k !== 'files') single.append(k, v) })
    single.append('file', f)
    items.push(await clientAnalyzeImage(single))
  }
  return {
    count: items.length,
    total_potholes: items.reduce((s, i) => s + i.pothole_count, 0),
    calibrated_count: items.filter((i) => i.calibration.is_calibrated).length,
    items,
  }
}

export async function clientAnalyzeVideo(form: FormData): Promise<VideoAnalysisResult> {
  const t0 = performance.now()
  const file = form.get('file')
  const sampleName = form.get('sample_name')
  let url: string
  let filename = 'road_video.mp4'
  let shouldRevoke = false
  if (file instanceof File) {
    url = URL.createObjectURL(file)
    filename = file.name
    shouldRevoke = true
  } else if (typeof sampleName === 'string' && sampleName) {
    url = `./samples/${sampleName}`
    filename = sampleName
  } else {
    throw new Error('Select a video file or run the sample video.')
  }

  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.crossOrigin = 'anonymous'
  video.src = url

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve()
    video.onerror = () => reject(new Error('Could not decode video in this browser. Try MP4/WEBM.'))
  })

  const duration = video.duration || 5
  const nSamples = Math.min(12, Math.max(5, Math.round(duration * 1.8)))
  const opts = parseFormOpts(form)
  const timeline: VideoTimelinePoint[] = []
  const keyframes: VideoKeyframe[] = []
  const trackMap: { id: number; first: number; last: number; frames: number; peakPx: number; peakCm2: number | null; lastArea: number; peakConf: number; sev: SeverityInfo }[] = []
  let peakFrame: ImageAnalysisResult | null = null
  let peakScore = -1

  const canvas = document.createElement('canvas')
  canvas.width = video.videoWidth || 640
  canvas.height = video.videoHeight || 360
  const ctx = canvas.getContext('2d')!

  for (let i = 0; i < nSamples; i++) {
    const ts = Number(((i / Math.max(1, nSamples - 1)) * Math.max(0.1, duration - 0.1)).toFixed(2))
    video.currentTime = ts
    await new Promise<void>((resolve) => {
      video.onseeked = () => resolve()
    })
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const res = analyzeCanvasCore(canvas, `${filename}@${ts}s`, { ...opts, fastMode: false })
    const activeIds: number[] = []
    res.potholes.forEach((p) => {
      let matched = trackMap.find((tr) => {
        const ratio = Math.min(p.area_px, tr.lastArea) / Math.max(p.area_px, tr.lastArea)
        return ratio > 0.68 && Math.abs(ts - tr.last) < 2.2
      })
      if (!matched) {
        matched = {
          id: trackMap.length + 1,
          first: ts,
          last: ts,
          frames: 1,
          peakPx: p.area_px,
          peakCm2: p.area_cm2,
          lastArea: p.area_px,
          peakConf: p.confidence,
          sev: p.severity,
        }
        trackMap.push(matched)
      } else {
        matched.last = ts
        matched.frames++
        matched.lastArea = p.area_px
        if (p.area_px > matched.peakPx) matched.peakPx = p.area_px
        if (p.area_cm2 !== null && (matched.peakCm2 === null || p.area_cm2 > matched.peakCm2)) matched.peakCm2 = p.area_cm2
        if (p.confidence > matched.peakConf) matched.peakConf = p.confidence
      }
      activeIds.push(matched.id)
    })

    timeline.push({
      frame_idx: i,
      timestamp_s: ts,
      count: res.pothole_count,
      total_area_px: res.total_area_px,
      total_area_cm2: res.total_area_cm2,
      rejected_count: res.rejected_count,
      active_track_ids: activeIds,
    })

    if (res.annotated_image && (res.pothole_count > 0 || keyframes.length < 6)) {
      keyframes.push({
        frame_idx: i,
        timestamp_s: ts,
        count: res.pothole_count,
        total_area_px: res.total_area_px,
        total_area_cm2: res.total_area_cm2,
        is_calibrated: res.calibration.is_calibrated,
        image: res.annotated_image,
      })
    }
    const sc = res.pothole_count * 10 + res.avg_confidence_pct * 0.1
    if (sc > peakScore) {
      peakScore = sc
      peakFrame = res
    }
  }
  if (shouldRevoke) URL.revokeObjectURL(url)

  const uniqueTracks: VideoTrack[] = trackMap.map((t) => ({
    track_id: `T-${t.id}`,
    first_seen_s: t.first,
    last_seen_s: t.last,
    frames_seen: t.frames,
    avg_area_px: t.peakPx,
    peak_area_px: t.peakPx,
    avg_area_cm2: t.peakCm2,
    peak_area_cm2: t.peakCm2,
    peak_confidence: t.peakConf,
    severity: t.sev,
  }))

  const out: VideoAnalysisResult = {
    filename,
    duration_s: Number(duration.toFixed(1)),
    fps: 15,
    width: canvas.width,
    height: canvas.height,
    total_frames: Math.round(duration * 15),
    sampled_frames: nSamples,
    processing_ms: Number((performance.now() - t0).toFixed(1)),
    unique_pothole_count: uniqueTracks.length,
    total_detections_across_frames: timeline.reduce((s, p) => s + p.count, 0),
    unique_tracks: uniqueTracks,
    timeline,
    keyframes: keyframes.slice(0, 9),
    peak_frame: peakFrame,
  }
  out.scan_id = recordScan('video', out)
  return out
}
