import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, ChevronDown, Minus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { loadReportYears, peekReportYears } from '../services/reportService';
import { buildReport, formatChange, formatCompact, formatMoney, yearsNeeded } from '../lib/reportModel';
import { isValidIsoDate, todayIso, weekdayVn } from '../lib/dailyRevenue';
import RevenueThresholdBar from '../components/RevenueThresholdBar';
import PeriodBar from '../components/report/PeriodBar';
import TrendChart, { valueOf } from '../components/report/TrendChart';
import { policyForYear } from '../lib/taxPolicy';

// The view lives in the URL (?xem=thang&ngay=2026-11-29) so Back and reload keep it.
const MODE_PARAM = { day: 'ngay', month: 'thang', year: 'nam' };
const PARAM_MODE = { ngay: 'day', thang: 'month', nam: 'year' };
const METRIC = {
  revenue: { label: 'Doanh thu', dot: 'bg-emerald-500', ring: 'ring-emerald-500', value: 'text-emerald-700' },
  vat: { label: 'Hóa đơn VAT đầu vào', short: 'HĐ VAT đầu vào', dot: 'bg-blue-400', ring: 'ring-brand-600', value: 'text-slate-900' },
};
const dm = (iso) => `${iso.slice(8)}/${iso.slice(5, 7)}`;
const spanText = (from, to) => (from === to ? dm(from) : from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8))}–${dm(to)}` : `${dm(from)}–${dm(to)}`);

/** One short trend line: icon + change + compared span. Text explains anything that is not a percentage. */
function Trend({ c, metric }) {
  if (!c || c.kind === 'none' || c.kind === 'curClosed') return <p className="h-4" aria-hidden="true" />;
  const text = formatChange(c);
  const vs = c.window?.label;
  if (!text) {
    const why = {
      noPrev: metric === 'vat' ? 'Kỳ trước không có HĐ' : 'Kỳ trước chưa ghi',
      incomplete: c.prevMissing ? 'Kỳ trước thiếu ngày' : 'Còn ngày chưa ghi',
      prevZero: `${vs[0].toUpperCase()}${vs.slice(1)}: 0 đ`,
      prevClosed: 'Hôm trước nghỉ bán',
    }[c.kind];
    return <p className="truncate text-xs text-slate-500" title={`${why} (${vs}): chưa tính %`}>{why}</p>;
  }
  // Revenue: up is good. VAT invoices: neither direction is good or bad, so no colour.
  const colour = metric === 'revenue' ? (c.direction === 'up' ? 'text-emerald-700' : c.direction === 'down' ? 'text-rose-700' : 'text-slate-600') : 'text-slate-700';
  const Icon = c.direction === 'up' ? ArrowUpRight : c.direction === 'down' ? ArrowDownRight : Minus;
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs leading-5" title={`${formatMoney(c.current)} so với ${formatMoney(c.previous)} (${vs})`}>
      <span className={`inline-flex items-center gap-0.5 font-bold tabular-nums ${colour}`}><Icon size={14} strokeWidth={2.5} aria-hidden="true" />{text}</span>
      <span className="text-slate-500">so với {vs}</span>
    </p>
  );
}

function KpiCard({ metric, active, onSelect, value, empty, note, compare }) {
  const m = METRIC[metric];
  const exact = value === null ? null : formatMoney(value);
  const compact = value === null ? null : (value >= 1e7 ? formatCompact(value) : exact);
  return (
    <button type="button" onClick={onSelect} aria-pressed={active}
      className={`flex min-w-0 flex-col items-start rounded-2xl border bg-white p-3 text-left shadow-sm outline-none transition focus-visible:ring-2 focus-visible:ring-brand-600 sm:p-4 ${active ? `border-transparent ring-2 ${m.ring}` : 'border-slate-200 hover:border-slate-300'}`}>
      <span className="flex w-full items-center gap-1.5 text-xs font-semibold text-slate-600 sm:text-sm">
        <span className={`h-2 w-2 shrink-0 rounded-full ${m.dot}`} aria-hidden="true" />
        <span className="truncate sm:hidden">{m.short || m.label}</span><span className="hidden truncate sm:inline">{m.label}</span>
      </span>
      {value === null
        ? <span className="mt-1.5 text-xl font-bold leading-8 text-slate-400 sm:text-2xl">{empty}</span>
        : <>
          <span className={`mt-1 text-[26px] font-bold leading-8 tracking-tight tabular-nums sm:hidden ${m.value}`}>{compact}</span>
          <span className={`mt-1 hidden text-2xl font-bold leading-8 tracking-tight tabular-nums sm:block xl:text-[28px] ${m.value}`}>{exact}</span>
          <span className={`text-[11px] leading-4 tabular-nums text-slate-500 sm:hidden ${compact === exact ? 'invisible' : ''}`}>{exact}</span>
        </>}
      <span className="mt-1 w-full"><Trend c={compare} metric={metric} /></span>
      <span className="mt-0.5 w-full truncate text-xs font-medium text-slate-600">{note}</span>
    </button>
  );
}

function Skeleton() {
  return <div className="grid gap-3 lg:grid-cols-[minmax(0,22rem)_1fr]" aria-label="Đang tải số liệu" aria-busy="true">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">{[0, 1].map(i => <div key={i} className="h-[132px] animate-pulse rounded-2xl border border-slate-200 bg-white p-4"><div className="h-3 w-20 rounded bg-slate-100" /><div className="mt-3 h-7 w-28 rounded bg-slate-100" /><div className="mt-4 h-3 w-24 rounded bg-slate-100" /></div>)}</div>
    <div className="h-[268px] animate-pulse rounded-2xl border border-slate-200 bg-white" />
  </div>;
}

function readoutFor(report, metric, key) {
  const { period, series } = report;
  const mode = period.mode;
  const item = series.find(s => s.key === key);
  if (!item) {
    // Default line: the strongest day/month of the view.
    const best = series.reduce((a, s) => ((valueOf(s, metric) || 0) > (valueOf(a, metric) || 0) ? s : a), series[0]);
    const v = valueOf(best, metric) || 0;
    if (!v) return { title: mode === 'year' ? 'Chạm vào cột để xem từng tháng' : 'Chạm vào cột để xem từng ngày', value: null };
    return { title: `Cao nhất: ${mode === 'year' ? `tháng ${best.month}` : dm(best.iso)}`, value: formatMoney(v) };
  }
  if (mode === 'year') {
    const revenue = metric === 'revenue';
    const extra = revenue ? (item.future ? '' : `ghi ${item.recorded}/${item.elapsed - item.nonOperating} ngày`) : `${item.vatCount} hóa đơn`;
    const value = revenue ? (item.revenue === null ? (item.future ? 'Chưa tới' : 'Chưa ghi') : formatMoney(item.revenue)) : formatMoney(item.vat);
    const aside = revenue && item.cumulative ? `lũy kế ${formatCompact(item.cumulative)}` : '';
    return { title: `Tháng ${item.month}/${period.from.slice(0, 4)}`, value, extra, aside, drill: { mode: 'month', anchor: `${item.key}-01`, label: 'Xem tháng' } };
  }
  const title = `${weekdayVn(item.iso)} ${dm(item.iso)}`;
  const drill = mode === 'month' ? { mode: 'day', anchor: item.iso, label: 'Xem ngày' } : null;
  if (metric === 'vat') return { title, value: item.vatCount ? formatMoney(item.vat) : 'Không có hóa đơn', extra: item.vatCount ? `${item.vatCount} hóa đơn` : '', drill };
  const value = { recorded: formatMoney(item.revenue), zero: '0 đ', nonOperating: 'Nghỉ bán', missing: 'Chưa ghi', future: 'Chưa tới' }[item.status];
  return { title, value, extra: item.status === 'zero' ? 'không bán được' : '', drill };
}

export default function BaoCao({ canOpenLedger = true }) {
  const today = useMemo(() => todayIso(), []);
  const [params, setParams] = useSearchParams();
  const mode = PARAM_MODE[params.get('xem')] || 'month';
  const requested = params.get('ngay');
  const anchor = isValidIsoDate(requested) && requested >= '2000-01-01' ? (requested > today ? today : requested) : today;
  const setView = useCallback((nextMode, nextAnchor) => {
    const next = {};
    if (nextMode !== 'month') next.xem = MODE_PARAM[nextMode];
    if (nextAnchor !== today) next.ngay = nextAnchor;
    setParams(next, { replace: true });
  }, [setParams, today]);

  const years = useMemo(() => yearsNeeded(mode, anchor), [mode, anchor]);
  const yearsKey = years.join(',');
  const [blocks, setBlocks] = useState(() => Object.fromEntries(years.map((y, i) => [y, peekReportYears(years)[i]]).filter(([, d]) => d)));
  const [status, setStatus] = useState({ loading: false, error: false });
  const [refreshTick, setRefreshTick] = useState(0);
  const lastTick = useRef(0);
  const request = useRef(0);

  useEffect(() => {
    const list = yearsKey.split(',').map(Number);
    const id = ++request.current;
    const force = lastTick.current !== refreshTick;
    lastTick.current = refreshTick;
    const cached = peekReportYears(list);
    if (cached.some(Boolean)) setBlocks(prev => { const next = { ...prev }; list.forEach((y, i) => { if (cached[i] && next[y] !== cached[i]) next[y] = cached[i]; }); return next; });
    setStatus({ loading: true, error: false });
    loadReportYears(list, { force }).then(fresh => {
      if (id !== request.current) return;
      setBlocks(prev => { const next = { ...prev }; list.forEach((y, i) => { next[y] = fresh[i]; }); return next; });
      setStatus({ loading: false, error: false });
    }, () => {
      if (id === request.current) setStatus({ loading: false, error: true });
    });
  }, [yearsKey, refreshTick]);

  const report = useMemo(() => buildReport(mode, anchor, years.map(y => blocks[y]), today), [mode, anchor, years, blocks, today]);
  // While another period loads, keep the last figures on screen (dimmed) instead of a blank page.
  const shown = useRef(null);
  if (report) shown.current = report;
  const view = report || shown.current;

  const [metric, setMetric] = useState('revenue');
  const [selected, setSelected] = useState(null);
  useEffect(() => { setSelected(mode === 'day' ? anchor : null); }, [mode, anchor]);

  if (!view) {
    return <div className="mx-auto w-full max-w-7xl">
      <Header mode={mode} anchor={anchor} today={today} setView={setView} status={status} onRefresh={() => setRefreshTick(t => t + 1)} />
      {status.error
        ? <div role="alert" className="rounded-2xl border border-red-200 bg-white p-5 shadow-sm"><h2 className="font-bold text-red-700">Không tải được số liệu</h2><p className="mt-1 text-sm text-slate-600">Kiểm tra mạng rồi thử lại.</p><button type="button" onClick={() => setRefreshTick(t => t + 1)} className="mt-4 min-h-11 rounded-xl bg-brand-700 px-5 font-semibold text-white focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2">Thử lại</button></div>
        : <Skeleton />}
    </div>;
  }

  const { period, revenue, vat, compare } = view;
  const stale = !report;
  const pMode = period.mode;
  const revenueValue = pMode === 'day'
    ? (revenue.status === 'recorded' || revenue.status === 'zero' ? revenue.total : null)
    : (revenue.recorded ? revenue.total : null);
  const revenueEmpty = pMode === 'day' ? ({ missing: 'Chưa ghi', nonOperating: 'Nghỉ bán', future: 'Chưa tới' }[revenue.status] || '—') : (period.from > today ? 'Chưa tới' : 'Chưa ghi');
  const revenueNote = pMode === 'day'
    ? ({ recorded: 'Đã ghi sổ', zero: 'Không bán được' }[revenue.status] || '')
    : (revenue.expected > 0 ? `Đã ghi ${revenue.recorded}/${revenue.expected} ngày` : '');
  const sel = view.series.find(s => s.key === selected);
  const ymForLinks = pMode === 'year' ? (sel ? sel.key : null) : period.from.slice(0, 7);
  const recordsLink = metric === 'vat'
    ? { to: `/nhat-ky-hoa-don?type=VAT&month=${ymForLinks || 'ALL'}`, label: ymForLinks ? `Hóa đơn tháng ${Number(ymForLinks.slice(5))}` : 'Tất cả hóa đơn' }
    : canOpenLedger && { to: ymForLinks ? `/s1a?view=ledger&month=${ymForLinks}` : `/s1a?view=ledger&period=year&year=${period.from.slice(0, 4)}`, label: ymForLinks ? `Sổ S1a tháng ${Number(ymForLinks.slice(5))}` : 'Sổ S1a cả năm' };
  const readout = readoutFor(view, metric, selected);
  const recordedValues = view.series.filter(s => metric === 'revenue' && pMode !== 'year' && (s.status === 'recorded' || s.status === 'zero')).map(s => s.revenue);
  const average = recordedValues.length >= 3 ? recordedValues.reduce((a, b) => a + b, 0) / recordedValues.length : null;
  const legend = metric === 'revenue' ? legendFor(view) : [];
  const policy = pMode === 'year' && canOpenLedger ? policyForYear(period.from.slice(0, 4)) : null;
  const invalid = revenue.invalidCount + vat.invalidCount;
  const cmp = compare[metric];
  const chartTitle = `${METRIC[metric].label} ${pMode === 'year' ? 'theo tháng' : pMode === 'month' ? 'theo ngày' : '14 ngày gần nhất'}`;

  return <div className="mx-auto w-full max-w-7xl">
    <Header mode={mode} anchor={anchor} today={today} setView={setView} status={status} onRefresh={() => setRefreshTick(t => t + 1)} />
    {status.error && <p role="status" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Không tải lại được. Đang hiện số đã tải trước đó. <button type="button" className="font-semibold underline" onClick={() => setRefreshTick(t => t + 1)}>Thử lại</button></p>}
    <div className={`grid gap-3 transition-opacity lg:grid-cols-[minmax(0,22rem)_1fr] lg:gap-4 ${stale ? 'opacity-60' : ''}`} aria-busy={status.loading}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-1 lg:content-start lg:gap-4">
        <KpiCard metric="revenue" active={metric === 'revenue'} onSelect={() => setMetric('revenue')} value={revenueValue} empty={revenueEmpty} note={revenueNote} compare={compare.revenue} />
        <KpiCard metric="vat" active={metric === 'vat'} onSelect={() => setMetric('vat')} value={vat.total} note={`${vat.count.toLocaleString('vi-VN')} hóa đơn`} compare={compare.vat} />
      </div>
      <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4" aria-label={chartTitle}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="truncate text-sm font-semibold text-slate-900">{chartTitle}</h2>
          {recordsLink && <Link to={recordsLink.to} className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-1 text-sm font-semibold text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-600">{recordsLink.label}<ArrowRight size={15} aria-hidden="true" /></Link>}
        </div>
        <div className="mt-1 flex min-h-[44px] items-center justify-between gap-2" aria-live="polite">
          <div className="min-w-0">
            <p className="truncate text-xs text-slate-500">{readout.title}{readout.extra ? ` · ${readout.extra}` : ''}</p>
            <p className="truncate text-base font-bold tabular-nums text-slate-900">{readout.value || ' '}{readout.aside && <span className="ml-1.5 text-xs font-medium text-slate-500">{readout.aside}</span>}</p>
          </div>
          {readout.drill && <button type="button" onClick={() => setView(readout.drill.mode, readout.drill.anchor > today ? today : readout.drill.anchor)} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-brand-600">{readout.drill.label}<ArrowRight size={14} aria-hidden="true" /></button>}
        </div>
        <div className="relative mt-1">
          {metric === 'revenue' && pMode !== 'day' && revenue.recorded === 0 && <p className="pointer-events-none absolute inset-x-0 top-8 z-10 text-center text-sm text-slate-500">{period.from > today ? 'Kỳ này chưa tới' : `Chưa ghi doanh thu ngày nào trong ${pMode === 'year' ? 'năm' : 'tháng'} này`}</p>}
          {metric === 'vat' && vat.count === 0 && <p className="pointer-events-none absolute inset-x-0 top-8 z-10 text-center text-sm text-slate-500">Không có hóa đơn VAT trong kỳ này</p>}
          <ChartBox series={view.series} mode={pMode} metric={metric} selected={selected} onSelect={setSelected} average={average} label={chartTitle} />
        </div>
        {(legend.length > 0 || average || cmp?.window) && <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
          {average && <span className="inline-flex items-center gap-1"><span className="w-3 border-t border-dashed border-slate-500" aria-hidden="true" />TB {formatCompact(average)}/ngày</span>}
          {legend.map(item => <span key={item.key} className="inline-flex items-center gap-1">{item.swatch}{item.text}</span>)}
          {legend.some(l => l.key === 'missing') && canOpenLedger && pMode !== 'year' && <Link to="/s1a" className="font-semibold text-brand-700 hover:underline">Ghi bù</Link>}
          {cmp?.window && (cmp.kind === 'change' || cmp.kind === 'prevZero') && <span className="w-full tabular-nums sm:ml-auto sm:w-auto">So sánh: {spanText(cmp.window.curFrom, cmp.window.curTo)} {formatMoney(cmp.current)} · {cmp.window.label} {formatMoney(cmp.previous)}</span>}
        </div>}
        <DataTable view={view} metric={metric} />
      </section>
    </div>
    {policy && <div className="mt-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4 lg:mt-4"><div className="mb-1 flex items-center justify-between gap-2"><h2 className="text-sm font-semibold text-slate-900">So với ngưỡng doanh thu năm</h2><Link to="/thue-nam" className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">Thuế năm<ArrowRight size={15} aria-hidden="true" /></Link></div><RevenueThresholdBar total={revenue.total} policy={policy} /></div>}
    {invalid > 0 && <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Bỏ qua {invalid.toLocaleString('vi-VN')} bản ghi có số tiền không hợp lệ.</p>}
    <details className="group mt-3 rounded-xl text-sm text-slate-600 lg:mt-4">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 px-1 font-medium text-slate-600 hover:text-slate-900">Không phải lợi nhuận · Cách tính<ChevronDown size={15} className="transition-transform group-open:rotate-180" aria-hidden="true" /></summary>
      <ul className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-3 leading-relaxed">
        <li><b className="text-slate-800">Doanh thu</b>: tổng số đã ghi trong sổ doanh thu S1A. Ngày chưa ghi không được tính là 0 đ.</li>
        <li><b className="text-slate-800">Hóa đơn VAT đầu vào</b>: tổng tiền các hóa đơn VAT đã nhập, theo ngày trên hóa đơn. Không gồm hóa đơn bán lẻ.</li>
        <li><b className="text-slate-800">So sánh</b>: kỳ đang chạy so với cùng số ngày của kỳ trước (ví dụ 1–28/11 với 1–28/10). Hôm nay chưa ghi thì tính đến hôm qua. Nếu một trong hai kỳ còn ngày chưa ghi doanh thu, không tính phần trăm.</li>
        <li><b className="text-slate-800">Không phải lợi nhuận</b>: chưa tính tồn kho, hàng mua không có hóa đơn VAT và các chi phí khác.</li>
      </ul>
    </details>
  </div>;
}

function Header({ mode, anchor, today, setView, status, onRefresh }) {
  return <header className="mb-3 flex flex-col gap-3 md:mb-4 lg:flex-row lg:items-center lg:justify-between">
    <h1 className="hidden text-2xl font-bold text-slate-900 lg:block">Báo cáo tài chính</h1>
    <PeriodBar mode={mode} anchor={anchor} today={today} refreshing={status.loading}
      onMode={(m) => setView(m, anchor)} onAnchor={(a) => setView(mode, a)} onRefresh={onRefresh} />
  </header>;
}

function ChartBox(props) {
  // Taller chart on wide screens; same component, no remount between periods.
  const [tall, setTall] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const on = () => setTall(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return <TrendChart {...props} selectedKey={props.selected} height={tall ? 230 : 150} />;
}

function legendFor(view) {
  const s = view.series;
  const mode = view.period.mode;
  const out = [];
  const count = (st) => s.filter(d => d.status === st).length;
  if (mode === 'year') {
    const gaps = s.filter(m => !m.future && m.missing > 0).reduce((a, m) => a + m.missing, 0);
    const empty = s.filter(m => !m.future && m.revenue === null && m.missing > 0).length;
    const partial = s.filter(m => m.revenue !== null && m.missing > 0).length;
    if (empty) out.push({ key: 'empty', text: 'Tháng chưa ghi', swatch: <span className="h-2.5 w-2 rounded-sm border border-dashed border-amber-600 bg-amber-50" aria-hidden="true" /> });
    if (partial) out.push({ key: 'partial', text: 'Tháng còn thiếu ngày', swatch: <span className="h-2 w-2 rounded-full bg-amber-600" aria-hidden="true" /> });
    if (gaps) out.push({ key: 'missing', text: `Thiếu ${gaps} ngày`, swatch: null });
    return out;
  }
  const missing = count('missing'); const closed = count('nonOperating'); const zero = count('zero');
  if (missing) out.push({ key: 'missing', text: `Chưa ghi ${missing}`, swatch: <span className="h-2.5 w-2 rounded-sm border border-dashed border-amber-600 bg-amber-50" aria-hidden="true" /> });
  if (zero) out.push({ key: 'zero', text: `0 đ: ${zero}`, swatch: <span className="h-0.5 w-2.5 rounded bg-emerald-600" aria-hidden="true" /> });
  if (closed) out.push({ key: 'closed', text: `Nghỉ ${closed}`, swatch: <span className="h-1.5 w-1.5 rounded-full bg-slate-400" aria-hidden="true" /> });
  return out;
}

/** The chart's numbers as a table, for screen readers. */
function DataTable({ view, metric }) {
  const year = view.period.mode === 'year';
  return <div className="sr-only"><table>
    <caption>{METRIC[metric].label}</caption>
    <thead><tr><th>{year ? 'Tháng' : 'Ngày'}</th><th>Số tiền</th></tr></thead>
    <tbody>{view.series.filter(s => !s.future).map(s => {
      const v = valueOf(s, metric);
      const text = metric === 'revenue' && (year ? s.revenue === null : s.status === 'missing') ? 'Chưa ghi' : metric === 'revenue' && s.status === 'nonOperating' ? 'Nghỉ bán' : formatMoney(v || 0);
      return <tr key={s.key}><td>{year ? `Tháng ${s.month}` : dm(s.iso)}</td><td>{text}</td></tr>;
    })}</tbody>
  </table></div>;
}
