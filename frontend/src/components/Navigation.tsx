import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import {
  BarChart3,
  BookOpen,
  Compass,
  Download,
  FlaskConical,
  ScanLine,
} from 'lucide-react'
import type { PageId } from '../types'

interface NavigationProps {
  activePage: PageId
  onNavigate: (page: PageId) => void
  modelReady: boolean
  customSeg: boolean
}

const NAV_ITEMS: { id: PageId; label: string; short: string; icon: typeof Compass }[] = [
  { id: 'home', label: 'Overview', short: 'Home', icon: Compass },
  { id: 'scan', label: 'Analyzer', short: 'Scan', icon: ScanLine },
  { id: 'lab', label: 'Research Lab', short: 'Lab', icon: FlaskConical },
  { id: 'dashboard', label: 'Dashboard', short: 'Stats', icon: BarChart3 },
  { id: 'guide', label: 'Field Guide', short: 'Guide', icon: BookOpen },
]

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export function Navigation({ activePage, onNavigate, modelReady, customSeg }: NavigationProps) {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setInstallPrompt(e as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    return () => window.removeEventListener('beforeinstallprompt', onPrompt)
  }, [])

  const handleInstall = async () => {
    if (!installPrompt) return
    await installPrompt.prompt()
    const choice = await installPrompt.userChoice
    if (choice.outcome === 'accepted') setInstallPrompt(null)
  }

  return (
    <>
      <header className="no-print sticky top-0 z-40 border-b border-slate-200/80 bg-[#F4F5F7]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="flex shrink-0 items-center gap-2.5 text-left transition hover:opacity-85"
          >
            <img src="./icons/icon.svg" alt="PaveMetric 3D" className="h-9 w-9 rounded-xl shadow-sm" />
            <div>
              <span className="font-display block text-lg font-bold leading-tight tracking-tight text-[#0E1117]">
                PaveMetric <span className="text-amber-500">3D</span>
              </span>
              <span className="block text-[10px] font-medium text-slate-500">
                Pothole Metrology
              </span>
            </div>
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-1 rounded-full border border-slate-200 bg-white/95 p-1 shadow-xs md:flex"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon
              const isActive = activePage === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`relative flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    isActive ? 'text-white' : 'text-slate-600 hover:text-[#0E1117]'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="nav-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-full bg-[#0E1117]"
                    />
                  )}
                  <Icon className="relative h-3.5 w-3.5" />
                  <span className="relative">{item.label}</span>
                </button>
              )
            })}
          </nav>

          <div className="flex items-center gap-2">
            {installPrompt && (
              <button
                type="button"
                onClick={handleInstall}
                className="hidden items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 sm:flex"
              >
                <Download className="h-3.5 w-3.5" />
                Install App
              </button>
            )}
            <div className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-700 sm:flex">
              <span
                className={`h-2 w-2 rounded-full ${
                  modelReady ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                }`}
              />
              <span>{customSeg ? 'YOLOv8-Seg Active' : modelReady ? 'Hybrid CV Ready' : 'Connecting'}</span>
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Dock */}
      <nav
        aria-label="Mobile navigation"
        className="no-print fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 bg-white/95 px-2 py-1.5 backdrop-blur-lg md:hidden"
      >
        <div className="grid grid-cols-5 gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const active = activePage === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] font-semibold transition ${
                  active ? 'bg-[#0E1117] text-amber-400' : 'text-slate-500'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.short}
              </button>
            )
          })}
        </div>
      </nav>
    </>
  )
}
