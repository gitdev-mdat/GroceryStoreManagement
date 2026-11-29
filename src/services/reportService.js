import { supabase, isSupabaseConfigured } from '../lib/supabase.js';
import { fetchQuery, getQueryState, isFresh, setQueryData } from '../lib/queryCache.js';
import { fetchDayMarks } from '../lib/s1aRecords.js';

const PAGE_SIZE = 1000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDate(value) {
  const match = ISO_DATE.exec(String(value || ''));
  if (!match) throw new Error('Kỳ báo cáo không hợp lệ.');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const days = new Date(year, month, 0).getDate();
  if (year < 2000 || year > 9998 || month < 1 || month > 12 || day < 1 || day > days) throw new Error('Kỳ báo cáo không hợp lệ.');
  return { year, month, day };
}

const iso = (year, month, day) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

export function periodBounds(mode, value) {
  if (!['day', 'month', 'year'].includes(mode)) throw new Error('Loại kỳ báo cáo không hợp lệ.');
  if (mode === 'year') {
    const year = Number(value);
    if (!Number.isInteger(year) || year < 2000 || year > 9998) throw new Error('Kỳ báo cáo không hợp lệ.');
    return { mode, value: String(year), from: `${year}-01-01`, to: `${year + 1}-01-01`, label: `Năm ${year}` };
  }
  if (mode === 'month') {
    const match = /^(\d{4})-(\d{2})$/.exec(String(value || ''));
    if (!match) throw new Error('Kỳ báo cáo không hợp lệ.');
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (year < 2000 || year > 9998 || month < 1 || month > 12) throw new Error('Kỳ báo cáo không hợp lệ.');
    const nextYear = month === 12 ? year + 1 : year;
    const nextMonth = month === 12 ? 1 : month + 1;
    return { mode, value: `${year}-${match[2]}`, from: iso(year, month, 1), to: iso(nextYear, nextMonth, 1), label: `Tháng ${match[2]}/${year}` };
  }
  const { year, month, day } = parseDate(value);
  let nextDay = day + 1, nextMonth = month, nextYear = year;
  if (nextDay > new Date(year, month, 0).getDate()) { nextDay = 1; nextMonth += 1; }
  if (nextMonth > 12) { nextMonth = 1; nextYear += 1; }
  return { mode, value: iso(year, month, day), from: iso(year, month, day), to: iso(nextYear, nextMonth, nextDay), label: `Ngày ${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}` };
}

function summarize(rows) {
  let total = 0;
  let count = 0;
  let invalidCount = 0;
  for (const row of rows) {
    const raw = row.total_amount;
    const amount = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
    if (!Number.isFinite(amount) || amount < 0) { invalidCount += 1; continue; }
    total += amount;
    count += 1;
  }
  return { total, count, invalidCount };
}

async function readAll(makeQuery) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const result = await makeQuery().range(from, from + PAGE_SIZE - 1);
    if (result.error) throw new Error(result.error.message || 'Không thể tải dữ liệu báo cáo.');
    const page = result.data || [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

export async function fetchFinancialSummary(period, client = supabase) {
  if (client === supabase && !isSupabaseConfigured()) throw new Error('Supabase chưa được cấu hình.');
  const bounds = periodBounds(period?.mode, period?.value);
  const [invoices, sales] = await Promise.all([
    readAll(() => client.from('invoices').select('id,invoice_type,issue_date,total_amount').eq('invoice_type', 'VAT').gte('issue_date', bounds.from).lt('issue_date', bounds.to).order('issue_date').order('id')),
    readAll(() => client.from('sales_tickets').select('id,sale_date,total_amount').gte('sale_date', bounds.from).lt('sale_date', bounds.to).order('sale_date').order('id')),
  ]);
  return { period: bounds, vat: summarize(invoices), revenue: summarize(sales) };
}

export function formatReportCurrency(value) {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '—';
  const safe = Object.is(Number(value), -0) ? 0 : Math.round(Number(value));
  return `${safe.toLocaleString('vi-VN')} đ`;
}

/** The period just before this one (previous day, month or year), for comparison. */
export function previousPeriod(mode, value) {
  const current = periodBounds(mode, value);
  if (mode === 'year') return periodBounds('year', String(Number(current.value) - 1));
  if (mode === 'month') {
    const [year, month] = current.value.split('-').map(Number);
    return periodBounds('month', month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`);
  }
  const [year, month, day] = current.value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day - 1));
  return periodBounds('day', date.toISOString().slice(0, 10));
}

// ── Year blocks for the report page ──────────────────────────────────────────
// The report reads whole calendar years (≤ 366 revenue rows and a few hundred
// VAT invoices each, two narrow columns), cached per year. Moving between
// days or months of a loaded year, or switching Day/Month/Year, needs no new
// request; a missing span of years is read with ONE bounded query per table.
// Keys start with "report:" so every revenue/invoice save already clears them.

const STALE_MS = 60_000;
export const reportYearKey = (year) => `report:rows:${year}`;

/** Rows of the years [first, last], split per year. Three requests in total. */
export async function fetchReportSpan(first, last, client = supabase) {
  if (client === supabase && !isSupabaseConfigured()) throw new Error('Supabase chưa được cấu hình.');
  const from = `${first}-01-01`;
  const to = `${last + 1}-01-01`;
  const [sales, vat, marks] = await Promise.all([
    readAll(() => client.from('sales_tickets').select('id,sale_date,total_amount').gte('sale_date', from).lt('sale_date', to).order('sale_date').order('id')),
    readAll(() => client.from('invoices').select('id,issue_date,total_amount').eq('invoice_type', 'VAT').gte('issue_date', from).lt('issue_date', to).order('issue_date').order('id')),
    // Store-closed days are optional (older databases): without them no day is "nghỉ bán".
    fetchDayMarks(client, from, `${last}-12-31`).catch(() => ({ available: false, byDate: new Map() })),
  ]);
  const out = {};
  for (let y = first; y <= last; y += 1) out[y] = { year: y, sales: [], vat: [], marks: new Map(), marksAvailable: marks.available };
  for (const row of sales) out[Number(String(row.sale_date).slice(0, 4))]?.sales.push(row);
  for (const row of vat) out[Number(String(row.issue_date).slice(0, 4))]?.vat.push(row);
  for (const [date, mark] of marks.byDate) out[Number(date.slice(0, 4))]?.marks.set(date, mark);
  return out;
}

/** Cached year blocks (possibly stale) or null for each year — for an instant first paint. */
export function peekReportYears(years) {
  return years.map(y => getQueryState(reportYearKey(y)).data || null);
}

/** Load the years (stale or missing ones only, or all with `force`). */
export async function loadReportYears(years, { force = false, client = supabase } = {}) {
  const need = years.filter(y => force || !isFresh(reportYearKey(y), STALE_MS));
  if (need.length) {
    const first = Math.min(...need);
    const last = Math.max(...need);
    // Concurrent loads of the same span share one request set.
    const span = await fetchQuery(`report:span:${first}-${last}`, () => fetchReportSpan(first, last, client), { staleMs: 0, force: true });
    for (let y = first; y <= last; y += 1) setQueryData(reportYearKey(y), span[y]);
  }
  return peekReportYears(years);
}

export const REPORT_PAGE_SIZE = PAGE_SIZE;
export const __test__ = { summarize };
