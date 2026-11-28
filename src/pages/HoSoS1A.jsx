import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import DailyRevenueHome from '../components/s1a/DailyRevenueHome'
import SoS1aHKD from '../components/s1a/SoS1aHKD'
import CloseBookForm from '../components/s1a/CloseBookForm'
import S2aImportWizard from '../components/s1a/S2aImportWizard'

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

  if (view === 'ledger') return <SoS1aHKD onBack={back} initialMonth={params.get('month')} />

  return (
    <div className="mx-auto w-full max-w-[720px] pb-8 sm:pt-2">
      {view === 'closeBook' && (
        <button type="button" onClick={back} className="hk-back-btn">
          <ArrowLeft size={16} /> Doanh thu S1A
        </button>
      )}
      {view === 'home' && <DailyRevenueHome onOpen={open} />}
      {view === 'closeBook' && <CloseBookForm onBack={back} />}
      {view === 'importHistory' && <S2aImportWizard onBack={back} />}
    </div>
  )
}
