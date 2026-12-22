import { AnimatePresence, motion } from 'framer-motion'
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react'
import type { ToastMessage } from '../types'

export function ToastStack({ toasts }: { toasts: ToastMessage[] }) {
  return (
    <div className="no-print pointer-events-none fixed bottom-20 right-4 z-50 flex flex-col gap-2 md:bottom-6 md:right-6">
      <AnimatePresence>
        {toasts.map((t) => {
          const Icon =
            t.tone === 'error'
              ? AlertCircle
              : t.tone === 'warning'
                ? TriangleAlert
                : t.tone === 'info'
                  ? Info
                  : CheckCircle2
          const style =
            t.tone === 'error'
              ? 'border-red-500/40 bg-[#0E1117] text-red-200'
              : t.tone === 'warning'
                ? 'border-amber-500/40 bg-[#0E1117] text-amber-200'
                : 'border-cyan-500/40 bg-[#0E1117] text-cyan-100'
          return (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, x: 30, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 20, scale: 0.96 }}
              className={`pointer-events-auto flex items-center gap-2.5 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl backdrop-blur ${style}`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{t.text}</span>
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>
  )
}
