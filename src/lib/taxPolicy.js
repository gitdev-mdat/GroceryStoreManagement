// Central, versioned tax rules for a household business (hộ kinh doanh) using S1a-HKD.
// Every legal number used by the UI comes from here, never from a component.
// Sources and review notes: docs/S1A_LEGAL_REQUIREMENTS.md.

export const LEGAL_REVIEW_DATE = '2026-11-28'

const DECREE_68 = {
  number: '68/2026/NĐ-CP',
  url: 'https://chinhphu.vn/?classid=1&docid=217111&orggroupid=2&pageid=27160',
  effective: '2026-03-05',
}
const DECREE_141 = {
  number: '141/2026/NĐ-CP',
  url: 'https://vanban.chinhphu.vn/?docid=217960&pageid=27160',
  effective: '2026-01-01',
}
const CIRCULAR_152 = {
  number: '152/2025/TT-BTC',
  url: 'https://vanban.chinhphu.vn/?docid=216533&pageid=27160&typegroupid=6',
  effective: '2026-01-01',
}
const CIRCULAR_18 = {
  number: '18/2026/TT-BTC',
  url: 'https://chinhphu.vn/?docid=217174&pageid=27160',
  effective: '2026-03-05',
}

/**
 * One entry per tax year. `verified: true` means the rule was read in the
 * official text for that year. Years after the last verified entry reuse it
 * with `verified: false`, so the UI can say "chưa xác minh cho năm này".
 */
const RULES = [
  {
    jurisdiction: 'VN',
    taxYear: 2026,
    verified: true,
    // NĐ 68/2026 Điều 3, Điều 4 (cụm "500 triệu" sửa thành "01 tỷ" bởi NĐ 141/2026 Điều 1 khoản 1).
    // Wording: "từ 01 tỷ đồng trở xuống" is exempt, "trên 01 tỷ đồng" is taxable.
    annualRevenueThreshold: 1_000_000_000,
    thresholdInclusive: true,
    thresholdRefs: [
      { ...DECREE_68, article: 'Điều 3 khoản 1 (GTGT), Điều 4 khoản 1 (TNCN)' },
      { ...DECREE_141, article: 'Điều 1 khoản 1 (nâng ngưỡng 500 triệu → 01 tỷ), Điều 3 (hiệu lực 01/01/2026)' },
    ],
    // NĐ 68/2026 Điều 8 khoản 1 điểm a: thông báo doanh thu thực tế chậm nhất ngày 31/01 năm sau.
    revenueNotice: {
      form: '01/TKN-CNKD',
      formRef: { ...CIRCULAR_18, article: 'Điều 4' },
      deadlineMonthDay: '01-31',
      ref: { ...DECREE_68, article: 'Điều 8 khoản 1 điểm a; Điều 17 khoản 4 điểm b' },
    },
    // Khi vượt ngưỡng: khai thuế từ quý phát sinh doanh thu trên ngưỡng (NĐ 68 Điều 8 khoản 1 điểm a),
    // khai theo quý nếu doanh thu ≤ 50 tỷ (Điều 10 khoản 1 điểm a), hạn ngày cuối tháng đầu quý sau (Điều 8 khoản 3 điểm a).
    exceeded: {
      declarationRef: { ...DECREE_68, article: 'Điều 8 khoản 1 điểm a, khoản 3 điểm a; Điều 10 khoản 1' },
      // NĐ 68 Điều 8 khoản 5 điểm c (sửa bởi NĐ 141 Điều 1 khoản 2): đăng ký HĐĐT trong 30 ngày
      // kể từ ngày cuối cùng của kỳ tính thuế có doanh thu lũy kế trên 01 tỷ.
      eInvoiceRegisterDays: 30,
      eInvoiceRef: { ...DECREE_141, article: 'Điều 1 khoản 2 (khoản 5 Điều 8 NĐ 68)' },
      bookRef: { ...CIRCULAR_152, article: 'Điều 5 (S2a-HKD) hoặc Điều 6 (S2b–S2e-HKD)' },
    },
    book: { form: 'S1a-HKD', ref: { ...CIRCULAR_152, article: 'Điều 4' } },
    retentionYears: 5,
    retentionRef: { ...CIRCULAR_152, article: 'Điều 3 khoản 2' },
  },
]

export function policyForYear(year) {
  const y = Number(year)
  const exact = RULES.find(rule => rule.taxYear === y)
  if (exact) return exact
  const older = RULES.filter(rule => rule.taxYear < y).sort((a, b) => b.taxYear - a.taxYear)[0]
  if (older) return { ...older, taxYear: y, verified: false, inheritedFrom: older.taxYear }
  return null // before 2026 the household was taxed under the old regime (khoán); no rule here.
}

/** 'below' | 'reached' (exactly at the threshold, still exempt) | 'exceeded' */
export function thresholdState(total, policy) {
  if (!policy) return null
  const limit = policy.annualRevenueThreshold
  const amount = Number(total) || 0
  if (amount > limit) return 'exceeded'
  if (amount === limit) return 'reached'
  return 'below'
}

/** Product UX milestones (not legal thresholds): 0, 80, 90, 100 (% of the threshold). */
export function thresholdMilestone(total, policy) {
  if (!policy) return 0
  const ratio = (Number(total) || 0) / policy.annualRevenueThreshold
  if (ratio > 1) return 101
  if (ratio >= 1) return 100
  if (ratio >= 0.9) return 90
  if (ratio >= 0.8) return 80
  return 0
}

export function revenueNoticeDeadline(year, policy = policyForYear(year)) {
  if (!policy?.revenueNotice) return null
  return `${Number(year) + 1}-${policy.revenueNotice.deadlineMonthDay}`
}

const pad = n => String(n).padStart(2, '0')
function lastDayOfMonth(year, month) {
  return `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`
}
function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(y, m - 1, d + days)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * Walk the year's rows in date order and find the first day on which the
 * cumulative recorded revenue goes ABOVE the threshold. Returns the quarter and
 * the dates that follow from NĐ 68 (as amended), or null when not exceeded.
 */
export function thresholdCrossing(rows, year, policy = policyForYear(year)) {
  if (!policy) return null
  const limit = policy.annualRevenueThreshold
  const sorted = [...rows]
    .filter(row => String(row.sale_date).startsWith(`${year}-`))
    .sort((a, b) => a.sale_date.localeCompare(b.sale_date))
  let running = 0
  for (const row of sorted) {
    running += Number(row.total_amount) || 0
    if (running > limit) {
      const month = Number(row.sale_date.slice(5, 7))
      const quarter = Math.ceil(month / 3)
      const quarterEnd = lastDayOfMonth(Number(year), quarter * 3)
      const nextQuarterFirstMonth = quarter === 4
        ? { y: Number(year) + 1, m: 1 }
        : { y: Number(year), m: quarter * 3 + 1 }
      return {
        date: row.sale_date,
        cumulative: running,
        quarter,
        quarterEnd,
        declarationDeadline: lastDayOfMonth(nextQuarterFirstMonth.y, nextQuarterFirstMonth.m),
        eInvoiceRegisterBy: addDays(quarterEnd, policy.exceeded.eInvoiceRegisterDays),
      }
    }
  }
  return null
}

export function refLabel(ref) {
  return ref ? `${ref.article ? ref.article + ', ' : ''}${ref.number}` : ''
}
