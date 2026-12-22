import type {
  EvaluationData,
  HealthStatus,
  HistoryItem,
  ImageAnalysisResult,
  MetaResponse,
  SampleImage,
  SampleVideo,
  StatsResponse,
  VideoAnalysisResult,
} from './types'
import {
  clientAnalyzeBatch,
  clientAnalyzeImage,
  clientAnalyzeVideo,
  clientDeleteHistory,
  clientHistory,
  clientOverride,
  clientStats,
} from './lib/clientEngine'

let backendAvailable: boolean | null = null

async function probeBackend(): Promise<boolean> {
  if (backendAvailable !== null) return backendAvailable
  // On GitHub Pages (*.github.io) immediately run in pure client-side CV mode with zero failed network logs
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('github.io')) {
    backendAvailable = false
    return false
  }
  try {
    const res = await fetch('/api/health', { method: 'GET' })
    const ct = res.headers.get('content-type') || ''
    backendAvailable = res.ok && ct.includes('application/json')
  } catch {
    backendAvailable = false
  }
  return backendAvailable
}

async function checkJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `Request failed (${res.status})`
    try {
      const d = await res.json()
      if (d?.detail) msg = String(d.detail)
    } catch {
      // ignore
    }
    throw new Error(msg)
  }
  return res.json() as Promise<T>
}

export const api = {
  health: async (): Promise<HealthStatus> => {
    if (await probeBackend()) return fetch('/api/health').then(checkJson<HealthStatus>)
    return {
      ready: true,
      mode: 'browser_cv',
      model_name: 'In-Browser CV Engine (GitHub Pages)',
      device: 'client-canvas',
      custom_seg_loaded: false,
      distractor_mask_loaded: false,
      supported_inputs: ['image', 'batch', 'video', 'camera'],
      calibration_modes: ['none', 'auto', 'homography', 'line'],
    }
  },
  meta: async (): Promise<MetaResponse> => {
    if (await probeBackend()) return fetch('/api/meta').then(checkJson<MetaResponse>)
    return fetch('./data/meta.json').then(checkJson<MetaResponse>)
  },
  evaluation: async (): Promise<EvaluationData> => {
    if (await probeBackend()) return fetch('/api/evaluation').then(checkJson<EvaluationData>)
    return fetch('./data/evaluation.json').then(checkJson<EvaluationData>)
  },
  samples: async (): Promise<{ images: SampleImage[]; videos: SampleVideo[] }> => {
    if (await probeBackend()) return fetch('/api/samples').then(checkJson<{ images: SampleImage[]; videos: SampleVideo[] }>)
    return fetch('./data/samples.json').then(checkJson<{ images: SampleImage[]; videos: SampleVideo[] }>)
  },
  stats: async (): Promise<StatsResponse> => {
    if (await probeBackend()) return fetch('/api/stats').then(checkJson<StatsResponse>)
    return clientStats()
  },
  history: async (limit = 40): Promise<{ items: HistoryItem[] }> => {
    if (await probeBackend()) return fetch(`/api/history?limit=${limit}`).then(checkJson<{ items: HistoryItem[] }>)
    return clientHistory(limit)
  },
  deleteHistory: async (id: string): Promise<{ ok: boolean }> => {
    if (await probeBackend()) return fetch(`/api/history/${id}`, { method: 'DELETE' }).then(checkJson<{ ok: boolean }>)
    return clientDeleteHistory(id)
  },
  overridePothole: async (scanId: string, potholeId: string, action: 'confirm' | 'false_positive') => {
    if (await probeBackend()) {
      return fetch(`/api/scans/${scanId}/override`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pothole_id: potholeId, action }),
      }).then(checkJson<{ ok: boolean; pothole_count: number; total_area_cm2: number | null }>)
    }
    return clientOverride(scanId, potholeId, action)
  },
  analyzeImage: async (form: FormData): Promise<ImageAnalysisResult> => {
    if (await probeBackend()) return fetch('/api/analyze-image', { method: 'POST', body: form }).then(checkJson<ImageAnalysisResult>)
    return clientAnalyzeImage(form, false)
  },
  analyzeFrame: async (form: FormData): Promise<ImageAnalysisResult> => {
    if (await probeBackend()) return fetch('/api/analyze-frame', { method: 'POST', body: form }).then(checkJson<ImageAnalysisResult>)
    return clientAnalyzeImage(form, true)
  },
  analyzeBatch: async (form: FormData) => {
    if (await probeBackend()) {
      return fetch('/api/analyze-batch', { method: 'POST', body: form }).then(
        checkJson<{ count: number; total_potholes: number; calibrated_count: number; items: ImageAnalysisResult[] }>
      )
    }
    return clientAnalyzeBatch(form)
  },
  analyzeVideo: async (form: FormData): Promise<VideoAnalysisResult> => {
    if (await probeBackend()) return fetch('/api/analyze-video', { method: 'POST', body: form }).then(checkJson<VideoAnalysisResult>)
    return clientAnalyzeVideo(form)
  },
  detectReference: async (form: FormData) => {
    if (await probeBackend()) {
      return fetch('/api/detect-reference', { method: 'POST', body: form }).then(
        checkJson<{ found: boolean; reference: any; width: number; height: number }>
      )
    }
    return { found: false, reference: null, width: 0, height: 0 }
  },
}
