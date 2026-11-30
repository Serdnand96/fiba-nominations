/**
 * Budget — gastos por departamento, con o sin evento.
 *
 * Complementa Pagos, que solo paga a personas nominadas. Acá entra todo lo
 * demás: licencias e internet (departamento sin evento) y shipping, branding o
 * seguros (evento sin persona). Ver BUDGET_MODULE.md.
 *
 * Solo el gasto en estado "pagado" consume presupuesto; lo aprobado sin pagar
 * se muestra aparte como comprometido.
 *
 * Este archivo es solo el shell: carga los catálogos compartidos y el scope
 * por departamento, y dibuja la pestaña activa. Cada pestaña vive en
 * `pages/budget/*Tab.jsx` y sus editores en `pages/budget/editors/`.
 *
 * La pestaña va en la URL (`?tab=expenses`) y una pestaña puede abrir un
 * registro con `?open=<id>`: así los links de las notificaciones caen directo
 * en el detalle.
 */
import { useEffect, useState } from 'react'
import {
  getDepartments, getAccounts, getBudgetCompetitions, getBudgetEmployees, getVendors,
} from '../api/client'
import { useLanguage } from '../i18n/LanguageContext'
import { useToast } from '../components/ui/Toast'
import { Tabs, useTabParam } from '../components/ui/Tabs'
import { useAuth } from '../contexts/AuthContext'
import { BudgetScopeProvider, useBudgetScope } from './budget/scope'
import DashboardTab from './budget/DashboardTab'
import CashflowTab from './budget/CashflowTab'
import PlanTab from './budget/PlanTab'
import ExpensesTab from './budget/ExpensesTab'
import RecurringTab from './budget/RecurringTab'
import RevenuesTab from './budget/RevenuesTab'
import VendorsTab from './budget/VendorsTab'
import AccountsTab from './budget/AccountsTab'

const TABS = ['dashboard', 'cashflow', 'plan', 'expenses', 'recurring', 'revenues', 'vendors']
// El plan de cuentas es transversal a los departamentos: lo administra solo el
// admin general (el backend lo exige en POST/PATCH/remap de /budget/accounts).
const ADMIN_TABS = [...TABS, 'accounts']

export default function Budget() {
  return (
    <BudgetScopeProvider>
      <BudgetShell />
    </BudgetScopeProvider>
  )
}

function BudgetShell() {
  const { t, lang } = useLanguage()
  const { push } = useToast()
  const { hasEdit } = useAuth()
  const canEdit = hasEdit('budget')
  const scope = useBudgetScope()

  // Sin el scope cargado la pestaña de cuentas no figura: un `?tab=accounts`
  // cae en el resumen hasta saber si el usuario es admin general.
  const tabs = scope.isGeneralAdmin ? ADMIN_TABS : TABS
  const [tab, setTab] = useTabParam(tabs, 'dashboard')

  // Catálogos, compartidos por todas las pestañas.
  const [departments, setDepartments] = useState([])
  const [expenseAccounts, setExpenseAccounts] = useState([])
  const [revenueAccounts, setRevenueAccounts] = useState([])
  const [competitions, setCompetitions] = useState([])
  const [vendors, setVendors] = useState([])
  const [employees, setEmployees] = useState([])
  const [catalogsReady, setCatalogsReady] = useState(false)

  useEffect(() => {
    // Cada catálogo se guarda por separado: si uno falla, los demás quedan
    // cargados. Con un solo Promise.all, un 403 en la lista de empleados dejaba
    // la pantalla sin departamentos ni cuentas.
    const loads = [
      [getDepartments(), setDepartments],
      [getAccounts({ kind: 'expense' }), setExpenseAccounts],
      [getAccounts({ kind: 'revenue' }), setRevenueAccounts],
      [getBudgetCompetitions(), setCompetitions],
      [getVendors(), setVendors],
      [getBudgetEmployees(), setEmployees],
    ]
    Promise.allSettled(loads.map(([request]) => request)).then(results => {
      let failed = false
      results.forEach((result, i) => {
        if (result.status === 'fulfilled') {
          loads[i][1](result.value)
        } else {
          failed = true
          console.error(result.reason)
        }
      })
      if (failed) {
        push({
          type: 'error',
          title: lang === 'en' ? 'Could not load the budget data.' : 'No se pudieron cargar los datos del presupuesto.',
        })
      }
      setCatalogsReady(true)
    })
  }, [])

  async function reloadVendors() {
    try { setVendors(await getVendors()) } catch (e) { console.error(e) }
  }

  // Tras crear, editar o renombrar una cuenta, los selects de las demás
  // pestañas tienen que ver el código nuevo.
  async function reloadAccounts() {
    try {
      const [accE, accR] = await Promise.all([getAccounts({ kind: 'expense' }), getAccounts({ kind: 'revenue' })])
      setExpenseAccounts(accE)
      setRevenueAccounts(accR)
    } catch (e) { console.error(e) }
  }

  // El scope se espera junto con los catálogos: una pestaña que decide qué
  // botones mostrar por departamento no tiene que dibujarse sin él.
  if (!catalogsReady || !scope.ready) return <div className="text-fiba-muted text-sm">{t('common.loading')}</div>

  const shared = {
    t, push, canEdit, departments, expenseAccounts, revenueAccounts,
    competitions, vendors, employees, reloadVendors, reloadAccounts,
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold text-ink-900 dark:text-white">{t('budget.title')}</h2>
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        items={tabs.map(key => ({
          key,
          label: key === 'accounts'
            ? t('budget.accountsTab')
            : t(`budget.tab${key.charAt(0).toUpperCase()}${key.slice(1)}`),
        }))}
      />

      {tab === 'dashboard' && <DashboardTab {...shared} />}
      {tab === 'cashflow' && <CashflowTab {...shared} />}
      {tab === 'plan' && <PlanTab {...shared} />}
      {tab === 'expenses' && <ExpensesTab {...shared} />}
      {tab === 'recurring' && <RecurringTab {...shared} />}
      {tab === 'revenues' && <RevenuesTab {...shared} />}
      {tab === 'vendors' && <VendorsTab {...shared} />}
      {tab === 'accounts' && scope.isGeneralAdmin && <AccountsTab {...shared} />}
    </div>
  )
}
