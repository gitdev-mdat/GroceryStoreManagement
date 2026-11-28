import { lazy, Suspense, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import DailyRevenueHome from '../components/s1a/DailyRevenueHome'
import { Loader2 } from 'lucide-react'

// The daily screen loads with the app; the ledger, close-book and PDF import
// screens (PDF.js is ~1 MB) are fetched only when opened.
const SoS1aHKD = lazy(() => import('../components/s1a/SoS1aHKD'))
const CloseBookForm = lazy(() => import('../components/s1a/CloseBookForm'))
const S2aImportWizard = lazy(() => import('../components/s1a/S2aImportWizard'))

function ViewLoading() {
  return <p className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Đang mở…</p>
}

// Sub-screens are kept in the URL (?view=...) so the phone's Back button
// returns to the S1A home instead of leaving the module.
const VIEWS = ['ledger', 'closeBook', 'importHistory']

export default function HoSoS1A() {
  const [params, setParams] = useSearchParams()
  const view = VIEWS.includes(params.get('view')) ? params.get('view') : 'home'

  const open = useCallback((next) => setParams({ view: next }), [setParams])
  const back = useCallback(() => {
    if (window.history.state?.idx > 0) window.history.back()
    else setParams({}, { replace: true })
  }, [setParams])

  // The book has its own width and print layout.
  if (view === 'ledger') return <Suspense fallback={<ViewLoading />}><SoS1aHKD onBack={back} initialMonth={params.get('month')} initialPeriod={params.get('period')} initialYear={params.get('year')} /></Suspense>

  // Home uses two columns on wide screens (editor + month calendar).
  const width = view === 'home' ? 'max-w-[720px] lg:max-w-[1120px]' : 'max-w-[720px]'
  return (
    <div className={`mx-auto w-full ${width} pb-8 sm:pt-2`}>
      {view === 'closeBook' && (
        <button type="button" onClick={back} className="hk-back-btn">
          <ArrowLeft size={16} /> Doanh thu S1A
        </button>
      )}
      {view === 'home' && <DailyRevenueHome onOpen={open} />}
      <Suspense fallback={<ViewLoading />}>
        {view === 'closeBook' && <CloseBookForm onBack={back} />}
        {view === 'importHistory' && <S2aImportWizard onBack={back} />}
      </Suspense>
    </div>
  )
}
