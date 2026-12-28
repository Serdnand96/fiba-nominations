import { lazy, Suspense, useState, useEffect } from 'react'
import { Routes, Route, NavLink, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { useAuth } from './contexts/AuthContext'
import { useLanguage } from './i18n/LanguageContext'
import { Icon } from './lib/icons'
import { Avatar } from './components/ui'
import ProfileModal from './components/ProfileModal'
import NotificationsBell from './components/NotificationsBell'

// Eager-load Login (always shown when logged out) and PublicAsset (no-auth route)
import Login from './pages/Login'
import PublicAsset from './pages/PublicAsset'

// Public self-service availability form (no-auth route, lazy: only official
// links ever hit it, so it stays out of the main bundle)
const PublicAvailability = lazy(() => import('./pages/PublicAvailability'))

// Vista pública de logística (ruta sin auth, lazy: solo la abre quien recibe
// el link compartido de una competencia)
const PublicLogistics = lazy(() => import('./pages/PublicLogistics'))
const PublicChecklist = lazy(() => import('./pages/PublicChecklist'))
const PublicAssetTag  = lazy(() => import('./pages/PublicAssetTag'))

// Lazy-load every authenticated page so the initial bundle is small
const Feed         = lazy(() => import('./pages/Feed'))
const Calendar     = lazy(() => import('./pages/Calendar'))
const Nominations  = lazy(() => import('./pages/Nominations'))
const Personnel    = lazy(() => import('./pages/Personnel'))
const Competitions = lazy(() => import('./pages/Competitions'))
const Templates    = lazy(() => import('./pages/Templates'))
const Users        = lazy(() => import('./pages/Users'))
const Logistics    = lazy(() => import('./pages/Logistics'))
const Availability = lazy(() => import('./pages/Availability'))
const Training     = lazy(() => import('./pages/Training'))
const Games        = lazy(() => import('./pages/Games'))
const Assets       = lazy(() => import('./pages/Assets'))
const AssetDetail  = lazy(() => import('./pages/AssetDetail'))
const Loans        = lazy(() => import('./pages/Loans'))
const Scan         = lazy(() => import('./pages/Scan'))
const Employees    = lazy(() => import('./pages/Employees'))
const Payments     = lazy(() => import('./pages/Payments'))
const Budget       = lazy(() => import('./pages/Budget'))
const Reports      = lazy(() => import('./pages/Reports'))
const Evaluations  = lazy(() => import('./pages/Evaluations'))
const Activity     = lazy(() => import('./pages/Activity'))
const GoogleCallback = lazy(() => import('./pages/GoogleCallback'))

/* ── Module → icon map (uses Tabler-style icons from lib/icons) ──── */
const moduleIcon = {
  feed:         Icon.Feed,
  calendar:     Icon.Calendar,
  nominations:  Icon.Trophy,
  payments:     Icon.Doc,
  budget:       Icon.Wallet,
  personnel:    Icon.Users,
  competitions: Icon.Trophy,
  templates:    Icon.Doc,
  users:        Icon.Shield,
  availability: Icon.Clock,
  logistics:    Icon.Truck,
  training:     Icon.Whistle,
  games:        Icon.Globe,
  assets:       Icon.Dashboard,
  loans:        Icon.Upload,
  scan:         Icon.Pin,
  employees:    Icon.Users,
  reports:      Icon.Report,
  evaluations:  Icon.Star,
  activity:     Icon.History,
}

// Superadmin-only routes (e.g. Activity) sit outside the assignable
// permission matrix on purpose: they can never be granted to regular users.
function SuperadminGuard({ children }) {
  const { isSuperadmin } = useAuth()
  const { t } = useLanguage()

  if (!isSuperadmin) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-center">
          <div className="text-5xl text-ink-300 dark:text-navy-700 font-bold mb-4">403</div>
          <p className="text-ink-500 dark:text-ink-400 text-sm">{t('permissions.accessDenied')}</p>
        </div>
      </div>
    )
  }

  return children
}

function PermissionGuard({ module, children }) {
  const { hasView } = useAuth()
  const { t } = useLanguage()

  if (!hasView(module)) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-center">
          <div className="text-5xl text-ink-300 dark:text-navy-700 font-bold mb-4">403</div>
          <p className="text-ink-500 dark:text-ink-400 text-sm">{t('permissions.accessDenied')}</p>
        </div>
      </div>
    )
  }

  return children
}

// Rutas sin sesión: activo por QR, disponibilidad, logística, checklist y la
// lista de una etiqueta del Inventario.
const PUBLIC_PATH = /^\/(asset\/[0-9a-f-]+|(availability|logistica|checklist|inventario)\/[A-Za-z0-9_-]{16,}$)/i

export default function App() {
  const { user, loading, hasView, isSuperadmin } = useAuth()
  const { t } = useLanguage()
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  // Default to dark mode: the not-yet-migrated pages use dark-only styling.
  // Once all pages are on the new design system, default can switch to light.
  const [dark, setDark] = useState(() => {
    if (typeof window === 'undefined') return true
    const stored = localStorage.getItem('fiba_dark')
    return stored === null ? true : stored === '1'
  })

  // Sync dark mode with <html> class + localStorage.
  // Los enlaces públicos se muestran siempre en claro y no tocan la preferencia.
  useEffect(() => {
    if (PUBLIC_PATH.test(window.location.pathname)) {
      document.documentElement.classList.remove('dark')
      return
    }
    document.documentElement.classList.toggle('dark', dark)
    localStorage.setItem('fiba_dark', dark ? '1' : '0')
  }, [dark])

  // Public routes (no auth required) — must be rendered before the user check
  if (typeof window !== 'undefined' && /^\/asset\/[0-9a-f-]+/i.test(window.location.pathname)) {
    return (
      <Routes>
        <Route path="/asset/:id" element={<PublicAsset />} />
      </Routes>
    )
  }

  // Self-service availability form: /availability/<token>. The token is a long
  // urlsafe secret, so the length guard keeps the authenticated /availability
  // matrix route from matching here.
  if (typeof window !== 'undefined' && /^\/availability\/[A-Za-z0-9_-]{16,}$/.test(window.location.pathname)) {
    return (
      <Suspense fallback={
        <div className="min-h-screen bg-ink-50 dark:bg-navy-950 flex items-center justify-center">
          <div className="w-6 h-6 border-2 border-basketball-500 border-t-transparent rounded-full animate-spin" />
        </div>
      }>
        <Routes>
          <Route path="/availability/:token" element={<PublicAvailability />} />
        </Routes>
      </Suspense>
    )
  }

  // Vista pública de logística: /logistica/<token>. Mismo criterio que la
  // ruta de disponibilidad — el token es un secreto largo, así que el guard de
  // longitud alcanza para distinguirla de cualquier ruta autenticada.
  if (typeof window !== 'undefined' && /^\/logistica\/[A-Za-z0-9_-]{16,}$/.test(window.location.pathname)) {
    return (
      <Suspense fallback={
        <div className="min-h-screen bg-ink-50 dark:bg-navy-950 flex items-center justify-center">
          <div className="w-6 h-6 border-2 border-basketball-500 border-t-transparent rounded-full animate-spin" />
        </div>
      }>
        <Routes>
          <Route path="/logistica/:token" element={<PublicLogistics />} />
        </Routes>
      </Suspense>
    )
  }

  // Checklist de sede: /checklist/<token>. Mismo criterio de token largo que
  // las dos anteriores. OJO: a diferencia de esas, esta vista ESCRIBE — el
  // oficial marca los ítems desde acá (ver public_checklists.py).
  if (typeof window !== 'undefined' && /^\/checklist\/[A-Za-z0-9_-]{16,}$/.test(window.location.pathname)) {
    return (
      <Suspense fallback={
        <div className="min-h-screen bg-ink-50 dark:bg-navy-950 flex items-center justify-center">
          <div className="w-6 h-6 border-2 border-basketball-500 border-t-transparent rounded-full animate-spin" />
        </div>
      }>
        <Routes>
          <Route path="/checklist/:token" element={<PublicChecklist />} />
        </Routes>
      </Suspense>
    )
  }

  // Lista pública de una etiqueta de color del Inventario: /inventario/<token>.
  // Solo lectura, mismo guard de token largo. La ruta autenticada es
  // /inventory, así que no hay choque.
  if (typeof window !== 'undefined' && /^\/inventario\/[A-Za-z0-9_-]{16,}$/.test(window.location.pathname)) {
    return (
      <Suspense fallback={
        <div className="min-h-screen bg-ink-50 dark:bg-navy-950 flex items-center justify-center">
          <div className="w-6 h-6 border-2 border-basketball-500 border-t-transparent rounded-full animate-spin" />
        </div>
      }>
        <Routes>
          <Route path="/inventario/:token" element={<PublicAssetTag />} />
        </Routes>
      </Suspense>
    )
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-ink-50 dark:bg-navy-950 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-basketball-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-ink-500 dark:text-ink-400 text-sm">{t('app.loading')}</span>
        </div>
      </div>
    )
  }

  if (!user) {
    return <Login />
  }

  // El Muro va primero a propósito: para quien lo tiene, es la página de
  // entrada (defaultRoute es el primer item visible).
  const allNavItems = [
    { to: '/muro',         label: t('nav.feed'),         module: 'feed' },
    { to: '/calendar',     label: t('nav.calendar'),     module: 'calendar' },
    { to: '/nominations',  label: t('nav.nominations'),  module: 'nominations' },
    { to: '/payments',     label: t('nav.payments'),     module: 'payments' },
    { to: '/budget',       label: t('nav.budget'),       module: 'budget' },
    { to: '/personnel',    label: t('nav.personnel'),    module: 'personnel' },
    { to: '/competitions', label: t('nav.competitions'), module: 'competitions' },
    { to: '/templates',    label: t('nav.templates'),    module: 'templates' },
    { to: '/users',        label: t('nav.users'),        module: 'users' },
    { to: '/availability', label: t('nav.availability'), module: 'availability' },
    { to: '/logistics',    label: t('nav.logistics'),    module: 'logistics' },
    { to: '/training',     label: t('nav.training'),     module: 'training' },
    { to: '/games',        label: t('nav.games'),        module: 'games' },
    { to: '/inventory',    label: t('nav.inventory'),    module: 'assets' },
    { to: '/loans',        label: t('nav.loans'),        module: 'loans' },
    { to: '/scan',         label: t('nav.scan'),         module: 'assets' },
    { to: '/employees',    label: t('nav.employees'),    module: 'employees' },
    { to: '/reports',      label: t('nav.reports'),      module: 'reports' },
    { to: '/evaluations',  label: t('nav.evaluations'),  module: 'evaluations' },
    { to: '/activity',     label: t('nav.activity'),     module: 'activity', superadminOnly: true },
  ]

  const navItems = allNavItems.filter(item => item.superadminOnly ? isSuperadmin : hasView(item.module))
  const defaultRoute = navItems.length > 0 ? navItems[0].to : '/calendar'

  return (
    <div className="flex h-screen bg-ink-50 dark:bg-navy-950 relative">
      {/* ── Mobile backdrop ──────────────────────────────────── */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-navy-950/60 backdrop-blur-sm z-30 md:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* ── Sidebar ──────────────────────────────────────────── */}
      <aside className={`
        ${sidebarCollapsed ? 'md:w-[72px]' : 'md:w-[232px]'}
        ${mobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
        fixed md:relative z-40 md:z-auto
        w-[232px] h-full
        bg-navy-900 text-white flex flex-col flex-shrink-0 border-r border-navy-950
        transition-transform duration-200 md:transition-all
      `}>
        {/* Brand */}
        <div className="h-14 px-4 flex items-center gap-2.5 border-b border-navy-800 flex-shrink-0">
          <img
            src={sidebarCollapsed ? '/fiba-mark.png' : '/fiba-logo.png'}
            alt="FIBA"
            className={`flex-shrink-0 object-contain ${sidebarCollapsed ? 'h-8 w-8 rounded-md' : 'h-8 w-auto'}`}
          />
          <div className={`leading-tight min-w-0 ${sidebarCollapsed ? 'md:hidden' : ''}`}>
            <div className="text-[13px] font-semibold truncate">Americas</div>
            <div className="text-2xs text-navy-300 font-medium tracking-wide truncate">{t('app.subtitle')}</div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {!sidebarCollapsed && (
            <div className="text-2xs font-semibold text-navy-300 uppercase tracking-wider px-2.5 mb-1.5 mt-1">
              {t('common.operations')}
            </div>
          )}
          {navItems.map(item => {
            const IconComp = moduleIcon[item.module] || Icon.Dashboard
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                title={sidebarCollapsed ? item.label : undefined}
                className={({ isActive }) =>
                  `w-full flex items-center gap-3 px-2.5 h-9 text-[13.5px] rounded-md transition-colors relative ${
                    isActive
                      ? 'bg-navy-800 text-white font-medium'
                      : 'text-navy-200 hover:bg-navy-800/60 hover:text-white'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-basketball-500" />
                    )}
                    <IconComp className="w-[18px] h-[18px] flex-shrink-0" />
                    <span className={`flex-1 text-left truncate ${sidebarCollapsed ? 'md:hidden' : ''}`}>
                      {item.label}
                    </span>
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>

        {/* Bottom: user card + collapse */}
        <div className="border-t border-navy-800 p-3 space-y-2 flex-shrink-0">
          <UserCard collapsed={sidebarCollapsed} onOpen={() => setMobileOpen(false)} />
          {!sidebarCollapsed && <LanguageSwitcher />}
          <button
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="hidden md:flex w-full items-center justify-center py-1.5 text-navy-300 hover:text-white transition-colors"
            title={sidebarCollapsed ? t('common.expand') : t('common.collapse')}
          >
            <svg className={`w-4 h-4 transition-transform ${sidebarCollapsed ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
            </svg>
          </button>
        </div>
      </aside>

      {/* ── Main column ─────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar */}
        <header className="h-14 px-4 md:px-6 bg-white dark:bg-navy-900 border-b border-ink-200 dark:border-navy-800 flex items-center gap-3 flex-shrink-0">
          {/* Mobile hamburger */}
          <button
            onClick={() => setMobileOpen(true)}
            aria-label={t('common.openMenu')}
            className="md:hidden p-2.5 -ml-1.5 rounded-md text-ink-600 dark:text-ink-300 hover:bg-ink-100 dark:hover:bg-navy-800"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
            </svg>
          </button>

          <div className="flex-1 min-w-0">
            <h1 className="text-[15px] md:text-[17px] font-semibold text-navy-900 dark:text-white tracking-tight truncate">
              FIBA Americas
            </h1>
          </div>

          <div className="flex items-center gap-1">
            <NotificationsBell />
            <button
              onClick={() => setDark(d => !d)}
              aria-label={t('common.toggleTheme')}
              title={t('common.toggleTheme')}
              className="w-9 h-9 inline-flex items-center justify-center rounded-md text-ink-600 dark:text-ink-300 hover:bg-ink-100 dark:hover:bg-navy-800 transition-colors"
            >
              {dark ? <Icon.Sun className="w-[18px] h-[18px]" /> : <Icon.Moon className="w-[18px] h-[18px]" />}
            </button>
          </div>
        </header>

        {/* Page content */}
        <main className="flex-1 overflow-y-auto">
          <div className="p-4 md:p-6 lg:p-8 max-w-[1440px] mx-auto screen-enter">
            <Suspense fallback={
              <div className="flex items-center justify-center py-20">
                <div className="w-6 h-6 border-2 border-basketball-500 border-t-transparent rounded-full animate-spin" />
              </div>
            }>
              <Routes>
                <Route path="/" element={<RootRedirect to={defaultRoute} />} />
                {/* Vuelta del OAuth de Google. Sin PermissionGuard: el backend exige calendar o games. */}
                <Route path="/google/callback" element={<GoogleCallback />} />
                <Route path="/muro"            element={<PermissionGuard module="feed"><Feed /></PermissionGuard>} />
                <Route path="/calendar"        element={<PermissionGuard module="calendar"><Calendar /></PermissionGuard>} />
                <Route path="/nominations"     element={<PermissionGuard module="nominations"><Nominations /></PermissionGuard>} />
                <Route path="/payments"        element={<PermissionGuard module="payments"><Payments /></PermissionGuard>} />
                <Route path="/budget"          element={<PermissionGuard module="budget"><Budget /></PermissionGuard>} />
                <Route path="/personnel"       element={<PermissionGuard module="personnel"><Personnel /></PermissionGuard>} />
                <Route path="/competitions"    element={<PermissionGuard module="competitions"><Competitions /></PermissionGuard>} />
                <Route path="/templates"       element={<PermissionGuard module="templates"><Templates /></PermissionGuard>} />
                <Route path="/users"           element={<PermissionGuard module="users"><Users /></PermissionGuard>} />
                <Route path="/availability"    element={<PermissionGuard module="availability"><Availability /></PermissionGuard>} />
                <Route path="/logistics"       element={<PermissionGuard module="logistics"><Logistics /></PermissionGuard>} />
                <Route path="/training"        element={<PermissionGuard module="training"><Training /></PermissionGuard>} />
                <Route path="/games"           element={<PermissionGuard module="games"><Games /></PermissionGuard>} />
                <Route path="/inventory"       element={<PermissionGuard module="assets"><Assets /></PermissionGuard>} />
                <Route path="/inventory/:id"   element={<PermissionGuard module="assets"><AssetDetail /></PermissionGuard>} />
                <Route path="/loans"           element={<PermissionGuard module="loans"><Loans /></PermissionGuard>} />
                <Route path="/scan"            element={<PermissionGuard module="assets"><Scan /></PermissionGuard>} />
                <Route path="/employees"       element={<PermissionGuard module="employees"><Employees /></PermissionGuard>} />
                <Route path="/reports"         element={<PermissionGuard module="reports"><Reports /></PermissionGuard>} />
                <Route path="/evaluations"     element={<PermissionGuard module="evaluations"><Evaluations /></PermissionGuard>} />
                <Route path="/activity"        element={<SuperadminGuard><Activity /></SuperadminGuard>} />
              </Routes>
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  )
}

function LanguageSwitcher() {
  const { lang, setLang } = useLanguage()
  return (
    <div className="flex items-center gap-0.5 bg-navy-800 rounded-md p-0.5">
      <button
        onClick={() => setLang('es')}
        className={`flex-1 px-2 py-1 rounded text-2xs font-semibold transition-all ${
          lang === 'es'
            ? 'bg-basketball-700 text-white'
            : 'text-navy-300 hover:text-white'
        }`}
      >
        ES
      </button>
      <button
        onClick={() => setLang('en')}
        className={`flex-1 px-2 py-1 rounded text-2xs font-semibold transition-all ${
          lang === 'en'
            ? 'bg-basketball-700 text-white'
            : 'text-navy-300 hover:text-white'
        }`}
      >
        EN
      </button>
    </div>
  )
}

// `/` → la primera página visible, sin perder el query: `/?profile=google`
// (la campana y la vuelta del OAuth de Google) tiene que llegar a UserCard.
function RootRedirect({ to }) {
  const { search } = useLocation()
  return <Navigate to={{ pathname: to, search }} replace />
}

function UserCard({ collapsed, onOpen }) {
  const { signOut, user, isSuperadmin, profile } = useAuth()
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const [initialTab, setInitialTab] = useState('photo')
  const [searchParams, setSearchParams] = useSearchParams()
  const role = isSuperadmin ? t('common.superadmin') : t('common.user')

  // `?profile=<pestaña>` abre Mi perfil en esa pestaña y se borra de la URL.
  const profileParam = searchParams.get('profile')
  useEffect(() => {
    if (!profileParam) return
    setInitialTab(profileParam)
    setOpen(true)
    setSearchParams(prev => { const next = new URLSearchParams(prev); next.delete('profile'); return next }, { replace: true })
  }, [profileParam, setSearchParams])

  // Cierra el drawer móvil al abrir el perfil, si no queda abierto detrás.
  const openProfile = () => { setInitialTab('photo'); setOpen(true); onOpen?.() }
  const avatar = <Avatar name={user.email} src={profile?.avatar_url || null} size="md" tone="basketball" />
  const modal = <ProfileModal open={open} initialTab={initialTab} onClose={() => setOpen(false)} />
  const logoutBtn = (
    <button
      type="button"
      onClick={signOut}
      title={t('common.signOut')}
      aria-label={t('common.signOut')}
      className="p-2.5 -m-2.5 rounded-md text-navy-300 hover:text-white hover:bg-white/5 flex-shrink-0"
    >
      <Icon.Logout className="w-4 h-4" />
    </button>
  )

  if (collapsed) {
    return (
      <div className="hidden md:flex flex-col items-center gap-4">
        <button
          type="button"
          onClick={openProfile}
          title={t('myProfile.editProfile')}
          aria-label={t('myProfile.editProfile')}
          className="rounded-full ring-offset-2 ring-offset-navy-900 hover:ring-2 hover:ring-basketball-500 transition"
        >
          {avatar}
        </button>
        {logoutBtn}
        {modal}
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2.5">
      <button
        type="button"
        onClick={openProfile}
        title={t('myProfile.editProfile')}
        aria-label={`${t('myProfile.editProfile')} · ${user.email}`}
        className="flex items-center gap-2.5 flex-1 min-w-0 text-left rounded-md -m-1.5 p-1.5 hover:bg-white/5 transition"
      >
        {avatar}
        <div className="flex-1 min-w-0 leading-tight">
          <div className="text-[13px] font-medium text-white truncate">{user.email}</div>
          <div className="text-2xs text-navy-300 truncate">{role}</div>
        </div>
      </button>
      {logoutBtn}
      {modal}
    </div>
  )
}
