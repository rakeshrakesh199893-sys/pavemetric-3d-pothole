import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { api } from './api'
import { Navigation } from './components/Navigation'
import { HomeView } from './components/HomeView'
import { AnalyzerView } from './components/AnalyzerView'
import { ResearchLabView } from './components/ResearchLabView'
import { DashboardView } from './components/DashboardView'
import { GuideView } from './components/GuideView'
import { ToastStack } from './components/ToastStack'
import type {
  EvaluationData,
  HealthStatus,
  HistoryItem,
  MetaResponse,
  PageId,
  SampleImage,
  SampleVideo,
  StatsResponse,
  ToastMessage,
} from './types'

export function App() {
  const [activePage, setActivePage] = useState<PageId>('home')
  const [analyzerMode, setAnalyzerMode] = useState<'photo' | 'batch' | 'video' | 'camera'>('photo')
  const [health, setHealth] = useState<HealthStatus | null>(null)
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [samples, setSamples] = useState<SampleImage[]>([])
  const [sampleVideos, setSampleVideos] = useState<SampleVideo[]>([])
  const [evaluation, setEvaluation] = useState<EvaluationData | null>(null)
  const [stats, setStats] = useState<StatsResponse | null>(null)
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [pendingSample, setPendingSample] = useState<string | null>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [toasts, setToasts] = useState<ToastMessage[]>([])

  const pushToast = useCallback((text: string, tone: ToastMessage['tone'] = 'success') => {
    const id = `${Date.now()}-${Math.random()}`
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }])
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 3400)
  }, [])

  const refreshAnalytics = useCallback(async () => {
    try {
      const [s, h] = await Promise.all([api.stats(), api.history(40)])
      setStats(s)
      setHistory(h.items)
    } catch {
      // backend still booting
    }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        const [hp, mt, smp, ev] = await Promise.all([
          api.health(),
          api.meta(),
          api.samples(),
          api.evaluation(),
        ])
        setHealth(hp)
        setMeta(mt)
        setSamples(smp.images)
        setSampleVideos(smp.videos)
        setEvaluation(ev)
      } catch {
        // retry on interaction
      }
      await refreshAnalytics()
    })()
  }, [refreshAnalytics])

  const navigate = (page: PageId) => {
    setActivePage(page)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-screen flex-col bg-[#F4F5F7] text-[#111827]">
        <Navigation
          activePage={activePage}
          onNavigate={navigate}
          modelReady={Boolean(health?.ready)}
          customSeg={Boolean(health?.custom_seg_loaded)}
        />

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-6 sm:px-6 md:pb-12 lg:px-8">
          <AnimatePresence mode="wait">
            <motion.div
              key={activePage}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            >
              {activePage === 'home' && (
                <HomeView
                  limitations={meta?.limitations_solved ?? []}
                  samples={samples}
                  stats={stats}
                  onNavigate={navigate}
                  onRunSampleScan={(filename) => {
                    setAnalyzerMode('photo')
                    setPendingSample(filename)
                    navigate('scan')
                  }}
                  onQuickUploadFile={(file) => {
                    setAnalyzerMode('photo')
                    setPendingFile(file)
                    navigate('scan')
                  }}
                  onOpenVideoMode={() => {
                    setAnalyzerMode('video')
                    navigate('scan')
                  }}
                  onOpenCameraMode={() => {
                    setAnalyzerMode('camera')
                    navigate('scan')
                  }}
                />
              )}

              {activePage === 'scan' && (
                <AnalyzerView
                  presets={meta?.calibration_presets ?? []}
                  samples={samples}
                  sampleVideos={sampleVideos}
                  initialMode={analyzerMode}
                  pendingSample={pendingSample}
                  pendingFile={pendingFile}
                  onClearPending={() => {
                    setPendingSample(null)
                    setPendingFile(null)
                  }}
                  onScanComplete={() => void refreshAnalytics()}
                  onToast={pushToast}
                />
              )}

              {activePage === 'lab' && (
                <ResearchLabView
                  project={meta?.project ?? null}
                  literature={meta?.literature_matrix ?? []}
                  actionPlan={meta?.action_plan_30_day ?? []}
                />
              )}

              {activePage === 'dashboard' && (
                <DashboardView
                  stats={stats}
                  history={history}
                  evaluation={evaluation}
                  health={health}
                  onRefresh={() => void refreshAnalytics()}
                  onToast={pushToast}
                />
              )}

              {activePage === 'guide' && (
                <GuideView
                  presets={meta?.calibration_presets ?? []}
                  severityRules={meta?.severity_rules ?? []}
                  falsePositives={meta?.false_positive_guide ?? []}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>

        <footer className="no-print hidden border-t border-slate-200 bg-white/80 py-6 md:block">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 text-xs text-slate-500 lg:px-8">
            <div className="flex items-center gap-2.5">
              <img src="./icons/icon.svg" alt="PaveMetric 3D" className="h-6 w-6 rounded-lg" />
              <span className="font-display text-sm font-bold text-[#0E1117]">PaveMetric 3D</span>
              <span>Road Pothole Detection &amp; Area Measurement · UBCA398J Capstone</span>
            </div>
            <div className="flex items-center gap-5 font-semibold">
              <button type="button" onClick={() => navigate('scan')} className="hover:text-amber-600">Analyzer</button>
              <button type="button" onClick={() => navigate('lab')} className="hover:text-amber-600">Research Lab</button>
              <button type="button" onClick={() => navigate('dashboard')} className="hover:text-amber-600">Dashboard</button>
              <a href="/docs" target="_blank" rel="noreferrer" className="hover:text-amber-600">REST API</a>
            </div>
          </div>
        </footer>

        <ToastStack toasts={toasts} />
      </div>
    </MotionConfig>
  )
}

export default App
