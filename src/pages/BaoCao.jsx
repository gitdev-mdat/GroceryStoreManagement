import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, FileInput, Info, RefreshCw, ShoppingBag } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fetchFinancialSummary, formatReportCurrency, periodBounds, previousPeriod } from '../services/reportService';
import { fetchQuery, getQueryState } from '../lib/queryCache';
import RevenueThresholdBar from '../components/RevenueThresholdBar';
import { policyForYear } from '../lib/taxPolicy';

const reportKey = (p) => `report:${p.mode}:${p.value}`;
const cachedSummary = (p, force = false) => fetchQuery(reportKey(p), () => fetchFinancialSummary(p), { staleMs: 30_000, force });

const MODES = [['day', 'Ngày'], ['month', 'Tháng'], ['year', 'Năm']];
const today = new Date();
const initial = {
  day: `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`,
  month: `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`,
  year: String(today.getFullYear()),
};

function Comparison({ current, previous, label, ongoing }) {
  if (!previous) return null;
  const diff = current - previous;
  const text = previous === 0
    ? (current === 0 ? 'bằng' : 'kỳ trước chưa có số liệu')
    : `${diff >= 0 ? 'tăng' : 'giảm'} ${Math.abs(Math.round((diff / previous) * 100)).toLocaleString('vi-VN')}%`;
  return <p className="mt-1 text-sm text-slate-500">{label}: <span className="font-medium tabular-nums text-slate-700">{formatReportCurrency(previous)}</span> · {text}{ongoing ? ' (kỳ này chưa kết thúc)' : ''}</p>;
}

function MetricCard({ icon: Icon, title, value, previous, previousLabel, ongoing, countLabel, source, period, empty, link, tone = 'blue' }) {
  return <article className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <div className="flex items-center gap-3"><span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${tone === 'green' ? 'bg-emerald-50 text-emerald-700' : 'bg-brand-50 text-brand-700'}`}><Icon size={21} aria-hidden="true" /></span><div><h2 className="font-semibold text-slate-900">{title}</h2><p className="text-xs text-slate-500">{source}</p></div></div>
    <p className={`mt-5 break-words text-3xl font-bold tabular-nums tracking-tight sm:text-4xl ${tone === 'green' ? 'text-emerald-700' : 'text-slate-900'}`}>{formatReportCurrency(value.total)}</p>
    <p className="mt-3 text-sm font-medium text-slate-700">{value.count.toLocaleString('vi-VN')} {countLabel} · {period}</p>
    <Comparison current={value.total} previous={previous?.total} label={previousLabel} ongoing={ongoing} />
    {value.count === 0 && <p className="mt-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-600">{empty}</p>}
    {link && <Link to={link.to} className="mt-4 inline-flex min-h-11 items-center gap-1.5 self-start rounded-lg text-sm font-semibold text-brand-700 hover:text-brand-800 hover:underline">{link.label}<ArrowRight size={16} aria-hidden="true" /></Link>}
  </article>;
}

function Skeletons() { return <div className="grid gap-4 lg:grid-cols-2" aria-label="Đang tải dữ liệu báo cáo">{[0, 1].map(i => <div key={i} className="h-60 animate-pulse rounded-2xl border border-slate-200 bg-white p-6"><div className="h-11 w-11 rounded-xl bg-slate-100"/><div className="mt-6 h-10 w-3/4 rounded bg-slate-100"/><div className="mt-5 h-4 w-1/2 rounded bg-slate-100"/></div>)}</div>; }

export default function BaoCao({ canOpenLedger = true }) {
  const [mode, setMode] = useState('month');
  const [values, setValues] = useState(initial);
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState({ loading: true, data: null, error: false });
  const request = useRef(0);
  const selected = values[mode];
  const period = useMemo(() => { try { return periodBounds(mode, selected); } catch { return null; } }, [mode, selected]);
  const forcedRefresh = useRef(0);
  const load = useCallback(async () => {
    if (!period) return;
    const id = ++request.current;
    const prevPeriod = previousPeriod(period.mode, period.value);
    // Periods already opened in this session show at once; the cache re-reads
    // them in the background when stale (and after any revenue save).
    const cachedNow = getQueryState(reportKey(period)).data;
    const force = forcedRefresh.current !== refresh;
    forcedRefresh.current = refresh;
    if (cachedNow && !force) setState({ loading: false, data: { ...cachedNow, previous: getQueryState(reportKey(prevPeriod)).data || null }, error: false });
    else setState(previous => ({ loading: true, data: previous.data, error: false }));
    try {
      // Previous period is only for comparison; if it fails the main figures still show.
      const [data, previous] = await Promise.all([
        cachedSummary(period, force),
        cachedSummary(prevPeriod, force).catch(() => null),
      ]);
      if (id === request.current) setState({ loading: false, data: { ...data, previous }, error: false });
    }
    catch {
      if (id !== request.current) return;
      // A failed background refresh keeps the figures already on screen.
      if (cachedNow && !force) setState(previous => ({ ...previous, loading: false }));
      else setState({ loading: false, data: null, error: true });
    }
  }, [period, refresh]);
  useEffect(() => { load(); }, [load]);
  const commitValue = (value) => setValues(previous => previous[mode] === value ? previous : { ...previous, [mode]: value });
  const drill = useMemo(() => {
    if (!period) return {};
    const month = period.mode === 'year' ? null : period.from.slice(0, 7);
    return {
      vat: { to: `/nhat-ky-hoa-don?type=VAT&month=${month || 'ALL'}`, label: month ? 'Xem hóa đơn trong tháng' : 'Xem tất cả hóa đơn VAT' },
      revenue: canOpenLedger && { to: month ? `/s1a?view=ledger&month=${month}` : `/s1a?view=ledger&period=year&year=${period.value}`, label: month ? 'Mở sổ doanh thu S1A tháng này' : 'Mở sổ S1a-HKD cả năm' },
    };
  }, [period, canOpenLedger]);
  const invalid = (state.data?.vat.invalidCount || 0) + (state.data?.revenue.invalidCount || 0);

  return <div className="mx-auto w-full max-w-7xl">
    <header className="mb-4 md:mb-6 lg:flex lg:items-end lg:justify-between lg:gap-8">
      <div><h1 className="hidden text-2xl font-bold text-slate-900 md:block lg:text-3xl">Tổng quan tài chính</h1><p className="text-sm text-slate-600 md:mt-2">Giá trị hóa đơn VAT đầu vào và doanh thu bán hàng trong cùng một kỳ.</p></div>
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end lg:mt-0">
        <div><span className="mb-1.5 block text-xs font-semibold text-slate-600">Loại kỳ</span><div className="inline-flex min-h-11 rounded-xl border border-slate-300 bg-white p-1" role="group" aria-label="Chọn loại kỳ báo cáo">{MODES.map(([id, label]) => <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)} className={`min-h-9 rounded-lg px-4 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-1 ${mode === id ? 'bg-brand-700 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'}`}>{label}</button>)}</div></div>
        <div className="block"><span className="mb-1.5 block text-xs font-semibold text-slate-600">Kỳ báo cáo</span>{mode === 'month' ? <div className="flex gap-2">
          <label className="sr-only" htmlFor="report-month">Tháng</label><select id="report-month" value={selected.slice(5, 7)} onChange={e => commitValue(`${selected.slice(0, 4)}-${e.target.value}`)} className="h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-brand-600 sm:w-32" aria-label="Chọn tháng">{Array.from({ length: 12 }, (_, index) => { const month = String(index + 1).padStart(2, '0'); return <option key={month} value={month}>Tháng {month}</option>; })}</select>
          <label className="sr-only" htmlFor="report-month-year">Năm</label><input id="report-month-year" aria-label="Chọn năm" type="number" min="2000" max="9998" defaultValue={selected.slice(0, 4)} key={`month-year-${selected.slice(0, 4)}`} onBlur={e => { const year = e.currentTarget.value; if (/^\d{4}$/.test(year) && Number(year) >= 2000 && Number(year) <= 9998) commitValue(`${year}-${selected.slice(5, 7)}`); else e.currentTarget.value = selected.slice(0, 4); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} className="h-11 w-24 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-brand-600" />
        </div> : <input aria-label={`Chọn ${MODES.find(([id]) => id === mode)[1].toLowerCase()}`} type={mode === 'day' ? 'date' : 'number'} min={mode === 'year' ? '2000' : undefined} max={mode === 'year' ? '9998' : undefined} value={selected} onChange={e => commitValue(e.target.value)} className="h-11 w-full min-w-[170px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-brand-600 sm:w-auto" />}</div>
        <button type="button" disabled={state.loading || !period} onClick={() => setRefresh(value => value + 1)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700 outline-none hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 disabled:opacity-60"><RefreshCw size={17} className={state.loading ? 'animate-spin' : ''}/>Làm mới</button>
      </div>
    </header>
    <p className="mb-4 text-sm text-slate-600"><span className="font-semibold text-slate-800">Đang xem:</span> {period?.label}</p>
    {state.loading && !state.data ? <Skeletons /> : state.error ? <div role="alert" className="rounded-2xl border border-red-200 bg-white p-6 shadow-sm"><h2 className="text-lg font-bold text-red-700">Không thể tải dữ liệu báo cáo</h2><p className="mt-2 text-sm text-slate-600">Vui lòng kiểm tra kết nối và thử lại với kỳ đang chọn.</p><button onClick={() => setRefresh(value => value + 1)} className="mt-5 min-h-11 rounded-xl bg-brand-700 px-5 font-semibold text-white focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2">Thử lại</button></div> : state.data && <>
      <div className={`grid gap-4 lg:grid-cols-2 ${state.loading ? 'opacity-60' : ''}`} aria-busy={state.loading}>
        <MetricCard icon={FileInput} title="Hóa đơn VAT đầu vào" source="Nguồn: hóa đơn VAT đã nhập (không gồm hóa đơn bán lẻ)" value={state.data.vat} previous={state.data.previous?.vat} previousLabel={state.data.previous?.period.label} ongoing={state.data.period.to > initial.day} countLabel="hóa đơn" period={state.data.period.label} empty="Không có hóa đơn VAT đầu vào hợp lệ trong kỳ này." link={drill.vat} />
        <MetricCard icon={ShoppingBag} title="Doanh thu bán hàng" source="Nguồn: doanh thu S1A đã ghi theo ngày" value={state.data.revenue} previous={state.data.previous?.revenue} previousLabel={state.data.previous?.period.label} ongoing={state.data.period.to > initial.day} countLabel="ngày đã ghi" period={state.data.period.label} empty="Chưa ghi doanh thu ngày nào trong kỳ này." link={drill.revenue} tone="green" />
      </div>
      {canOpenLedger && state.data.period.mode === 'year' && policyForYear(state.data.period.value) && <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold text-slate-900">Doanh thu năm so với ngưỡng</h2><Link to="/thue-nam" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">Thuế năm<ArrowRight size={15} aria-hidden="true" /></Link></div><RevenueThresholdBar total={state.data.revenue.total} policy={policyForYear(state.data.period.value)} /></div>}
      <p className="mt-4 flex gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600"><Info size={18} className="mt-0.5 shrink-0 text-slate-400" aria-hidden="true" />Đây là tiền mua hàng có hóa đơn VAT và tiền bán ra trong kỳ. Hai số này không phải lợi nhuận: chưa tính tồn kho, hàng mua không có hóa đơn VAT và các chi phí khác.</p>
      {invalid > 0 && <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Đã loại {invalid.toLocaleString('vi-VN')} bản ghi có tổng tiền không hợp lệ hoặc âm; số lượng và tổng tiền chỉ tính các bản ghi hợp lệ.</p>}
    </>}
  </div>;
}
