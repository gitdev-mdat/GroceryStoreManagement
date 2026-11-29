import { BrowserRouter, Routes, Route, NavLink, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { lazy, Suspense, useState, useEffect } from 'react'
import { ArrowLeft, LogOut, Menu, Wallet, ScanLine, Search, ReceiptText, BarChart3, Package, Users, Landmark } from 'lucide-react'
import { AppProvider } from './context/AppContext'
import { AuthProvider, useAuth } from './context/AuthContext'
import HoSoS1A from './pages/HoSoS1A'
import LoginPage from './pages/LoginPage'
import RoleGuard from './components/RoleGuard'

// S1A (the owner's start screen) ships in the main bundle; every other screen
// is downloaded the first time it is opened, then kept by the PWA cache.
const loadBaoCao = () => import('./pages/BaoCao')
const loadHoaDonVAT = () => import('./pages/HoaDonVAT')
const loadNhatKyHoaDon = () => import('./pages/NhatKyHoaDon')
const loadTraCuuGia = () => import('./pages/TraCuuGia')
const TonKhoDauNam = lazy(() => import('./pages/TonKhoDauNam'))
const BaoCao = lazy(loadBaoCao)
const HoaDonVAT = lazy(loadHoaDonVAT)
const NhatKyHoaDon = lazy(loadNhatKyHoaDon)
const TraCuuGia = lazy(loadTraCuuGia)
const ThueNam = lazy(() => import('./pages/ThueNam'))

// Once the first screen is up and the phone is idle, fetch the code of the
// other daily screens so opening them later does not wait for a download.
function preloadDailyScreens() {
  const run = () => [loadTraCuuGia, loadHoaDonVAT, loadNhatKyHoaDon, loadBaoCao].forEach(load => load().catch(() => {}))
  if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 5000 })
  else setTimeout(run, 2000)
}
const AdminUsers = lazy(() => import('./pages/AdminUsers'))

function PageLoading() {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500" role="status">
      <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" /></svg>
      Đang mở…
    </div>
  )
}

// Navigation is ordered by how often the household uses each screen.
// Legacy S2A/inventory screens stay reachable under "Khác" for historical access.
const NAV_GROUPS = [
  {
    label: 'Hằng ngày',
    items: [
      { to: '/s1a', label: 'Doanh thu S1A', short: 'Doanh thu', icon: Wallet, roles: ['ADMIN'] },
      { to: '/hoa-don', label: 'Nhập hóa đơn', short: 'Nhập HĐ', icon: ScanLine, roles: ['ADMIN', 'STAFF'] },
      { to: '/tra-cuu-gia', label: 'Tra cứu giá', short: 'Tra giá', icon: Search, roles: ['ADMIN', 'STAFF'] },
    ],
  },
  {
    label: 'Sổ sách & báo cáo',
    items: [
      { to: '/nhat-ky-hoa-don', label: 'Hóa đơn đã nhập', short: 'Hóa đơn', icon: ReceiptText, roles: ['ADMIN', 'STAFF'] },
      { to: '/bao-cao', label: 'Báo cáo tài chính', short: 'Báo cáo', icon: BarChart3, roles: ['ADMIN', 'STAFF'] },
      { to: '/thue-nam', label: 'Thuế năm', short: 'Thuế năm', icon: Landmark, roles: ['ADMIN'] },
    ],
  },
  {
    label: 'Khác',
    items: [
      { to: '/ton-kho', label: 'Tồn kho đầu năm', icon: Package, roles: ['ADMIN'] },
      { to: '/admin/users', label: 'Tài khoản', icon: Users, roles: ['ADMIN'] },
    ],
  },
]

// Phone bottom bar: the four daily destinations, one tap away.
const MOBILE_TABS = ['/s1a', '/hoa-don', '/tra-cuu-gia', '/bao-cao', '/nhat-ky-hoa-don']

function allNavItems() {
  return NAV_GROUPS.flatMap(group => group.items)
}

// S1A sub-screens live under /s1a?view=…; the phone header names the screen
// actually open so the page body need not repeat it.
const S1A_VIEW_TITLES = { ledger: 'Sổ S1a-HKD', closeBook: 'Chốt sổ', importHistory: 'Nhập sổ cũ' }

function usePageTitle() {
  const { pathname, search } = useLocation()
  if (pathname === '/s1a') {
    const view = new URLSearchParams(search).get('view')
    if (S1A_VIEW_TITLES[view]) return S1A_VIEW_TITLES[view]
  }
  const item = allNavItems().find(entry => pathname === entry.to || pathname.startsWith(entry.to + '/'))
  return item?.label || 'Hải Kiều'
}

// Sub-screens that show a back arrow instead of the menu button (the bottom
// tab bar still reaches every main screen).
const BACK_VIEWS = new Set(['ledger'])

function MobileTopbar({ onMenu }) {
  const title = usePageTitle()
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const view = pathname === '/s1a' ? new URLSearchParams(search).get('view') : null
  const showBack = BACK_VIEWS.has(view)
  const goBack = () => {
    if (window.history.state?.idx > 0) navigate(-1)
    else navigate('/s1a', { replace: true })
  }
  return (
    <div className="mobile-topbar">
      {showBack ? (
        <button type="button" className="mobile-menu-btn" onClick={goBack} aria-label="Quay lại Doanh thu S1A">
          <ArrowLeft size={20} />
        </button>
      ) : (
        <button type="button" className="mobile-menu-btn" onClick={onMenu} aria-label="Mở menu">
          <Menu size={20} />
        </button>
      )}
      <span className="mobile-topbar-title">{title}</span>
      {/* Screens may place a compact action here (e.g. the book's "i"). */}
      <div id="hk-topbar-actions" className="ml-auto flex items-center gap-1" />
    </div>
  )
}

function MobileTabBar({ role }) {
  const items = allNavItems()
    .filter(item => item.roles.includes(role) && MOBILE_TABS.includes(item.to))
    .sort((a, b) => MOBILE_TABS.indexOf(a.to) - MOBILE_TABS.indexOf(b.to))
    .slice(0, 4)
  return (
    <nav className="mobile-tabbar" aria-label="Điều hướng nhanh">
      {items.map(({ to, short, label, icon: Icon }) => (
        <NavLink key={to} to={to} className={({ isActive }) => 'mobile-tab' + (isActive ? ' active' : '')}>
          <Icon size={20} />
          <span>{short || label}</span>
        </NavLink>
      ))}
    </nav>
  )
}

const SIDEBAR_KEY = 'hk-sidebar-collapsed'

// ── Full-screen loading indicator ──────────────────────────────────────────
function AuthLoadingScreen() {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-white">
      <div className="flex flex-col items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#1e3a5f] flex items-center justify-center">
          <span className="text-white font-black text-sm">HK</span>
        </div>
        <svg className="animate-spin w-5 h-5 text-[#1e3a5f]" viewBox="0 0 24 24" fill="none">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
        </svg>
        <span className="text-xs text-slate-400 font-medium">Đang khởi tạo...</span>
      </div>
    </div>
  )
}

// ── Main dashboard shell (only rendered when authenticated) ─────────────────
function Dashboard() {
  const { user, signOut } = useAuth()
  const userRole = user?.role ?? 'STAFF'

  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem(SIDEBAR_KEY) === '1' } catch { return false }
  })
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => {
    setMobileOpen(false)
    const timer = setTimeout(preloadDailyScreens, 1500)
    return () => clearTimeout(timer)
  }, [])

  const toggleCollapse = () => {
    const next = !sidebarCollapsed
    setSidebarCollapsed(next)
    try { localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0') } catch {}
  }

  const handleLogout = async () => {
    await signOut()
    setMobileOpen(false)
  }

  return (
    <AppProvider>
      <BrowserRouter>
        <div className={`app-shell${sidebarCollapsed ? ' sidebar-collapsed' : ''}${mobileOpen ? ' mobile-open' : ''}`}>
          {mobileOpen && (
            <div className="sidebar-backdrop" onClick={() => setMobileOpen(false)} />
          )}

          <aside className={`app-sidebar${sidebarCollapsed ? ' collapsed' : ''}${mobileOpen ? ' mobile-open' : ''}`}>
            <div className="app-sidebar-header">
              <div className="flex items-center gap-3">
                <div className="app-sidebar-logo-mark">HK</div>
                {!sidebarCollapsed && (
                  <div>
                    <div className="app-sidebar-logo-name">Hải Kiều</div>
                    <div className="app-sidebar-logo-sub">Sổ Doanh thu</div>
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              className="sidebar-toggle-btn desktop-only"
              onClick={toggleCollapse}
              title={sidebarCollapsed ? 'Mở rộng sidebar' : 'Thu gọn sidebar'}
            >
              {sidebarCollapsed ? '▶' : '◀'}
            </button>

            <nav className="app-sidebar-nav">
              {NAV_GROUPS
                .map((group) => {
                  const allowedItems = group.items.filter(item => item.roles.includes(userRole))

                  if (allowedItems.length === 0) return null

                  return (
                    <div key={group.label} className="app-sidebar-group">
                      {!sidebarCollapsed && (
                        <div className="app-sidebar-group-label">{group.label}</div>
                      )}
                      {allowedItems.map(({ to, end, label, icon: Icon }) => (
                        <NavLink
                          key={to}
                          to={to}
                          end={end}
                          className={({ isActive }) =>
                            'app-sidebar-item' + (isActive ? ' active' : '')
                          }
                          title={sidebarCollapsed ? label : undefined}
                          onClick={() => setMobileOpen(false)}
                        >
                          <span className="app-sidebar-icon"><Icon size={18} /></span>
                          {!sidebarCollapsed && (
                            <span className="app-sidebar-text">{label}</span>
                          )}
                        </NavLink>
                      ))}
                    </div>
                  )
                })}
            </nav>

            <div className="app-sidebar-footer flex flex-col gap-2">
              <div className="flex items-center gap-3 w-full bg-white/5 rounded-lg p-2 border border-white/10">
                <div className="w-8 h-8 rounded-full bg-[#1e3a5f] flex items-center justify-center text-white font-bold shrink-0">
                   {user?.full_name ? user.full_name.charAt(0).toUpperCase() : 'U'}
                </div>
                {!sidebarCollapsed && (
                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="text-sm font-semibold text-white truncate">{user?.full_name || 'Người dùng'}</span>
                    <span className="text-xs text-white/50">{user?.role === 'ADMIN' ? 'Chủ hộ (quản trị)' : 'Nhân viên'}</span>
                  </div>
                )}
              </div>

              {!sidebarCollapsed && (
                <div className="flex flex-col gap-1 mt-2">
                  <div className="app-sidebar-mst">MST: 051179002157</div>
                  <div className="app-sidebar-ver">v2026.11</div>
                </div>
              )}

              <button
                type="button"
                onClick={handleLogout}
                title="Đăng xuất"
                className="sidebar-logout-btn mt-1"
              >
                <LogOut size={17} className="sidebar-logout-icon" />
                {!sidebarCollapsed && (
                  <span className="sidebar-logout-text">Đăng xuất</span>
                )}
              </button>

              <button
                type="button"
                className="sidebar-mobile-close-btn mobile-only"
                onClick={() => setMobileOpen(false)}
                title="Đóng menu"
              >
                ✕
              </button>
            </div>
          </aside>

          <div className="app-body">
            <MobileTopbar onMenu={() => setMobileOpen(true)} />

            <Suspense fallback={<PageLoading />}>
            <Routes>
              <Route path="/" element={<Navigate to={userRole === 'ADMIN' ? '/s1a' : '/hoa-don'} replace />} />
              <Route path="/ton-kho" element={<RoleGuard roles={['ADMIN']} userRole={userRole}><TonKhoDauNam /></RoleGuard>} />
              <Route path="/s1a" element={<RoleGuard roles={['ADMIN']} userRole={userRole}><HoSoS1A /></RoleGuard>} />
              <Route path="/hoa-don" element={<RoleGuard roles={['ADMIN', 'STAFF']} userRole={userRole}><HoaDonVAT /></RoleGuard>} />
              <Route path="/nhat-ky-hoa-don" element={<RoleGuard roles={['ADMIN', 'STAFF']} userRole={userRole}><NhatKyHoaDon /></RoleGuard>} />
              {/* Bảng kê / Tổng hợp mua vào (S2A cũ) were removed; old links land on the invoice screens. */}
              <Route path="/bang-ke-mua-vao" element={<Navigate to="/nhat-ky-hoa-don" replace />} />
              <Route path="/bao-cao" element={<RoleGuard roles={['ADMIN', 'STAFF']} userRole={userRole}><BaoCao canOpenLedger={userRole === 'ADMIN'} /></RoleGuard>} />
              <Route path="/tra-cuu-gia" element={<RoleGuard roles={['ADMIN', 'STAFF']} userRole={userRole}><TraCuuGia /></RoleGuard>} />
              <Route path="/quick-checkout" element={<Navigate to="/tra-cuu-gia" replace />} />
              <Route path="/tong-hop-thang" element={<Navigate to="/bao-cao" replace />} />
              <Route path="/thue-nam" element={<RoleGuard roles={['ADMIN']} userRole={userRole}><ThueNam /></RoleGuard>} />
              <Route path="/admin/users" element={<RoleGuard roles={['ADMIN']} userRole={userRole}><AdminUsers /></RoleGuard>} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </Suspense>
          </div>
          <MobileTabBar role={userRole} />
        </div>
      </BrowserRouter>
    </AppProvider>
  )
}

const PriceLookupPreview = import.meta.env.DEV && lazy(async () => {
  const [{ default: Page }, data, { mapPriceBook }] = await Promise.all([
    import('./pages/TraCuuGia'), import('./dev/priceLookupPreview.js'), import('./lib/priceBook'),
  ])
  const book = mapPriceBook(data.PREVIEW_PRODUCTS, data.PREVIEW_HISTORY)
  const loadPriceBook = async status => book.filter(product => (product.status || 'ACTIVE') === status)
  const recognizeImage = async (_blob, { signal } = {}) => {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, Number(window.__previewDelayMs ?? 600))
      signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')) })
    })
    return {
      recognition: window.__previewRecognition || { product_count: 1, products: [{ brand: 'CHIN-SU', product_type: 'Tương ớt', product_family: 'chili_sauce', flavor: 'cay', size: '', packaging: 'bottle', promotion: '', variant: '', visible_text: '' }] },
      latencyMs: Number(window.__previewDelayMs ?? 600),
    }
  }
  return { default: () => <Page loadPriceBook={loadPriceBook} loadPriceHistory={async () => []} recognizeImage={recognizeImage} /> }
})

// ── Root component: handles auth state machine ───────────────────────────────
export default function App() {
  const { user, loading } = useAuth()
  // Development-only visual review entry point. It renders the real report and
  // still uses the anon Supabase client/RLS; production builds remove this path.
  const visualReport = import.meta.env.DEV
    && new URLSearchParams(window.location.search).get('visual-report') === '1'
  // Development-only: Tra cứu giá with sample data and a stubbed recogniser
  // (window.__previewRecognition), for layout and flow checks without login.
  const priceLookupPreview = import.meta.env.DEV
    && new URLSearchParams(window.location.search).get('price-lookup-preview') === '1'

  if (priceLookupPreview) {
    return (
      <BrowserRouter>
        <div className="app-shell">
          <div className="app-body">
            <MobileTopbar onMenu={() => {}} />
            <Suspense fallback={<PageLoading />}><PriceLookupPreview /></Suspense>
          </div>
          <MobileTabBar role="ADMIN" />
        </div>
      </BrowserRouter>
    )
  }

  if (visualReport) {
    return (
      <BrowserRouter>
        <main className="min-h-screen bg-slate-50 p-4 sm:p-6 lg:p-8">
          <Suspense fallback={<PageLoading />}><BaoCao /></Suspense>
        </main>
      </BrowserRouter>
    )
  }

  if (loading) return <AuthLoadingScreen />

  if (!user) return <LoginPage />

  return <Dashboard />
}
