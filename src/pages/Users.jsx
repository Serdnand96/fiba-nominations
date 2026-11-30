import { useState, useEffect } from 'react'
import {
  getUsers, createUser, deleteUser, updateUserPassword,
  getUserPermissions, updateUserPermissions,
  getDepartments, getBudgetAccess, updateBudgetAccess,
} from '../api/client'
import { useLanguage } from '../i18n/LanguageContext'
import { useToast } from '../components/ui/Toast'
import { Avatar } from '../components/ui'
import { useAuth } from '../contexts/AuthContext'
import { Icon } from '../lib/icons'

const MODULES = ['feed', 'calendar', 'nominations', 'payments', 'payments_approve', 'budget', 'personnel', 'competitions', 'templates', 'users', 'logistics', 'availability', 'training', 'games', 'assets', 'loans', 'employees', 'reports', 'evaluations', 'comp_days']
// Permisos que gobiernan un dato, no una página: solo tienen sentido en "ver".
// Marcar "editar" no haría nada, así que el checkbox va deshabilitado.
// `payments_approve` habilita pasar un pago a `completed` (WP3): con can_view alcanza.
const VIEW_ONLY_MODULES = new Set(['comp_days', 'payments_approve'])
// Fila vacía de acceso por departamento de Presupuesto.
const NO_DEPT_ACCESS = { can_view: false, can_edit: false, can_approve: false }

export default function Users() {
  const { t, lang } = useLanguage()
  const { push } = useToast()
  const { isSuperadmin, hasEdit } = useAuth()
  const canEdit = hasEdit('users')
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // Password editor
  const [pwdUser, setPwdUser] = useState(null)
  const [newPwd, setNewPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [pwdError, setPwdError] = useState('')
  const [pwdSaving, setPwdSaving] = useState(false)
  const [pwdSuccess, setPwdSuccess] = useState(false)

  // Permission editor
  const [permUser, setPermUser] = useState(null)
  const [permData, setPermData] = useState([])
  const [permLoading, setPermLoading] = useState(false)
  const [permSaving, setPermSaving] = useState(false)
  const [permSuccess, setPermSuccess] = useState(false)
  // Acceso por departamento del módulo Presupuesto (tabla aparte de user_permissions)
  const [deptList, setDeptList] = useState([])
  const [deptAccess, setDeptAccess] = useState([])

  useEffect(() => { loadUsers() }, [])

  async function loadUsers() {
    try {
      const data = await getUsers()
      setUsers(data)
    } catch (err) {
      console.error('Error loading users:', err)
    } finally {
      setLoading(false)
    }
  }

  async function handleCreate(e) {
    e.preventDefault()
    setError('')
    setSaving(true)
    try {
      await createUser({ email, password })
      setEmail('')
      setPassword('')
      setShowForm(false)
      loadUsers()
    } catch (err) {
      setError(err.response?.data?.detail || err.message)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(user) {
    if (!confirm(t('users.confirmDelete', { email: user.email }))) return
    try {
      await deleteUser(user.id)
      loadUsers()
    } catch (err) {
      push({ type: 'error', title: t('users.errorDeleting') + ': ' + (err.response?.data?.detail || err.message) })
    }
  }

  function openPwdEditor(user) {
    setPwdUser(user)
    setNewPwd('')
    setConfirmPwd('')
    setPwdError('')
    setPwdSuccess(false)
  }

  async function handlePasswordSave(e) {
    e.preventDefault()
    setPwdError('')
    if (newPwd.length < 8) {
      setPwdError(t('users.passwordTooShort'))
      return
    }
    if (newPwd !== confirmPwd) {
      setPwdError(t('users.passwordMismatch'))
      return
    }
    setPwdSaving(true)
    try {
      await updateUserPassword(pwdUser.id, newPwd)
      setPwdSuccess(true)
      setTimeout(() => setPwdUser(null), 1500)
    } catch (err) {
      setPwdError(err.response?.data?.detail || err.message)
    } finally {
      setPwdSaving(false)
    }
  }

  async function openPermEditor(user) {
    if (user.is_superadmin) return
    setPermUser(user)
    setPermLoading(true)
    setPermSuccess(false)
    try {
      const data = await getUserPermissions(user.id)
      setPermData(data.permissions.map(p => ({ ...p })))
    } catch {
      setPermData(MODULES.map(m => ({ module: m, can_view: false, can_edit: false })))
    }
    // El acceso por departamento de Presupuesto vive en su propia tabla: el
    // permiso `budget` abre el módulo, esto recorta qué filas ve adentro.
    try {
      const [deps, access] = await Promise.all([getDepartments(), getBudgetAccess(user.id)])
      setDeptList(deps)
      const byCode = Object.fromEntries(access.map(a => [a.department_code, a]))
      setDeptAccess([
        { department_code: '*', ...NO_DEPT_ACCESS, ...(byCode['*'] || {}) },
        ...deps.map(d => ({
          department_code: d.code,
          ...NO_DEPT_ACCESS,
          ...(byCode[d.code] || {}),
        })),
      ])
    } catch {
      setDeptList([])
      setDeptAccess([])
    }
    setPermLoading(false)
  }

  function toggleDept(code, field) {
    // Dar un departamento da también el módulo: sin "Ver" en Presupuesto la
    // fila no tiene efecto, y sin "Editar" el usuario no puede cargar gastos
    // aunque el departamento lo permita. Eran dos casillas con el mismo nombre
    // y marcar solo la de abajo dejaba el acceso a medias. Va en un solo
    // sentido: quitar un departamento no le quita el módulo.
    const turningOn = !deptAccess.find(d => d.department_code === code)?.[field]
    if (turningOn) {
      setPermData(prev => prev.map(p => (
        p.module === 'budget'
          ? { ...p, can_view: true, can_edit: field === 'can_edit' ? true : p.can_edit }
          : p
      )))
    }
    setDeptAccess(prev => prev.map(d => {
      if (d.department_code !== code) return d
      // Editar o aprobar encienden "ver"; apagar "ver" apaga los otros dos.
      // Editar y aprobar son independientes: el aprobador puede no cargar
      // gastos, y quien carga no tiene por qué aprobar.
      if (field === 'can_view') {
        const v = !d.can_view
        return v ? { ...d, can_view: true } : { ...d, can_view: false, can_edit: false, can_approve: false }
      }
      const on = !d[field]
      return { ...d, [field]: on, can_view: on ? true : d.can_view }
    }))
  }

  function toggleView(module) {
    setPermData(prev => prev.map(p => {
      if (p.module !== module) return p
      const newView = !p.can_view
      return { ...p, can_view: newView, can_edit: newView ? p.can_edit : false }
    }))
  }

  function toggleEdit(module) {
    setPermData(prev => prev.map(p => {
      if (p.module !== module) return p
      const newEdit = !p.can_edit
      return { ...p, can_edit: newEdit, can_view: newEdit ? true : p.can_view }
    }))
  }

  async function savePermissions() {
    setPermSaving(true)
    try {
      await updateUserPermissions(permUser.id, permData)
      // Se guarda siempre, incluso vacío: quitarle todos los departamentos es
      // la forma de dejarlo sin datos sin tener que sacarle el módulo.
      await updateBudgetAccess(
        permUser.id,
        deptAccess.filter(d => d.can_view || d.can_edit || d.can_approve),
      )
      setPermSuccess(true)
      setTimeout(() => setPermSuccess(false), 2000)
    } catch (err) {
      push({ type: 'error', title: err.response?.data?.detail || t('permissions.errorSaving') })
    }
    setPermSaving(false)
  }

  function getModuleLabel(module) {
    // The permission is called 'assets' but the nav module is "Inventory".
    if (module === 'assets') return t('nav.inventory')
    // No es una página, así que no tiene entrada en el sidebar de dónde sacar
    // el nombre: gobierna la columna de días compensatorios de Empleados.
    if (module === 'comp_days') return t('employees.compDaysPermission')
    // Tampoco es una página: decide quién marca un pago como completado.
    if (module === 'payments_approve') return t('budget.approvalPaymentsPermission')
    return t(`nav.${module}`) || module
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-xl font-bold text-ink-900 dark:text-white">{t('users.title')}</h2>
        {canEdit && (
          <button onClick={() => setShowForm(!showForm)}
            className="btn-fiba">
            {showForm ? t('users.cancel') : t('users.newUser')}
          </button>
        )}
      </div>

      {showForm && canEdit && (
        <form onSubmit={handleCreate} className="fiba-card p-6 mb-6 max-w-md">
          {error && (
            <div className="bg-red-500/10 text-red-400 text-sm px-4 py-3 rounded-lg mb-4">{error}</div>
          )}
          <div className="space-y-4">
            <div>
              <label className="fiba-label">{t('users.email')}</label>
              <input type="email" required value={email} onChange={e => setEmail(e.target.value)}
                className="fiba-input"
                placeholder={lang === 'en' ? 'user@fiba.basketball' : 'usuario@fiba.basketball'} />
            </div>
            <div>
              <label className="fiba-label">{t('users.password')}</label>
              <input type="password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)}
                className="fiba-input"
                placeholder={t('users.minChars8')} />
            </div>
            <button type="submit" disabled={saving}
              className="btn-fiba disabled:opacity-50">
              {saving ? t('users.creating') : t('users.createUser')}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="text-fiba-muted/60 text-sm">{t('users.loading')}</p>
      ) : (
        <div className="rounded-xl border border-fiba-border overflow-hidden">
        <div className="overflow-x-auto">
        <table className="fiba-table">
            <thead>
              <tr>
                <th>{t('users.email')}</th>
                <th>{t('users.created')}</th>
                <th>{t('users.lastAccess')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {users.map(u => (
                <tr key={u.id} className={permUser?.id === u.id ? 'bg-fiba-accent/10' : ''}>
                  <td className="px-6 py-4 text-sm text-ink-900 dark:text-white">
                    <div className="flex items-center gap-2">
                      <Avatar name={u.email} src={u.avatar_url} size="sm" tone="ink" />
                      {u.email}
                      {u.is_superadmin && (
                        <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-400">
                          {t('permissions.superadmin')}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-sm text-fiba-muted">
                    {u.created_at ? new Date(u.created_at).toLocaleDateString() : '-'}
                  </td>
                  <td className="px-6 py-4 text-sm text-fiba-muted">
                    {u.last_sign_in_at ? new Date(u.last_sign_in_at).toLocaleDateString() : t('users.never')}
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex gap-3 justify-end">
                      {isSuperadmin && (
                        <button onClick={() => openPwdEditor(u)} className="text-fiba-accent hover:underline text-sm">
                          {t('users.changePassword')}
                        </button>
                      )}
                      {isSuperadmin && !u.is_superadmin && (
                        <button onClick={() => openPermEditor(u)} className="text-fiba-accent hover:underline text-sm">
                          {t('permissions.editPermissions')}
                        </button>
                      )}
                      {canEdit && !u.is_superadmin && (
                        <button onClick={() => handleDelete(u)} className="text-red-400 hover:text-red-300 text-sm">
                          {t('users.delete')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {users.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-6 py-8 text-center text-fiba-muted/60 text-sm">
                    {t('users.noUsers')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        </div>
      )}

      {/* Password Editor Modal */}
      {pwdUser && (
        <div className="fiba-modal-overlay">
          <div className="fiba-modal max-w-md p-6">
            <div className="flex justify-between items-start mb-4">
              <div>
                <h3 className="text-lg font-bold text-ink-900 dark:text-white">{t('users.changePasswordTitle')}</h3>
                <p className="text-sm text-fiba-muted">{pwdUser.email}</p>
              </div>
              <button onClick={() => setPwdUser(null)} aria-label={t('common.close')} title={t('common.close')} className="text-fiba-muted hover:text-ink-900 dark:text-white text-xl"><Icon.X className="w-5 h-5" /></button>
            </div>

            <form onSubmit={handlePasswordSave} className="space-y-4">
              {pwdError && (
                <div className="bg-red-500/10 text-red-400 text-sm px-4 py-3 rounded-lg">{pwdError}</div>
              )}
              {pwdSuccess && (
                <div className="bg-emerald-500/10 text-emerald-400 text-sm px-4 py-3 rounded-lg">
                  {t('users.passwordUpdated')}
                </div>
              )}
              <div>
                <label className="fiba-label">{t('users.newPassword')}</label>
                <input type="password" required minLength={8} value={newPwd} onChange={e => setNewPwd(e.target.value)}
                  className="fiba-input" placeholder={t('users.minChars8')} autoComplete="new-password" />
              </div>
              <div>
                <label className="fiba-label">{t('users.confirmPassword')}</label>
                <input type="password" required minLength={8} value={confirmPwd} onChange={e => setConfirmPwd(e.target.value)}
                  className="fiba-input" placeholder={t('users.minChars8')} autoComplete="new-password" />
              </div>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setPwdUser(null)} className="px-4 py-2 text-sm text-fiba-muted">
                  {t('users.cancel')}
                </button>
                <button type="submit" disabled={pwdSaving} className="btn-fiba disabled:opacity-50">
                  {pwdSaving ? t('users.savingPassword') : t('users.savePassword')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Permission Editor Modal */}
      {permUser && (
        <div className="fiba-modal-overlay">
          <div className="fiba-modal max-w-md p-6">
            <div className="flex justify-between items-start mb-4">
              <div>
                <h3 className="text-lg font-bold text-ink-900 dark:text-white">{t('permissions.editPermissions')}</h3>
                <p className="text-sm text-fiba-muted">{permUser.email}</p>
              </div>
              <button onClick={() => setPermUser(null)} aria-label={t('common.close')} title={t('common.close')} className="text-fiba-muted hover:text-ink-900 dark:text-white text-xl"><Icon.X className="w-5 h-5" /></button>
            </div>

            {permLoading ? (
              <div className="text-center py-8 text-fiba-muted/60 text-sm">{t('common.loading')}</div>
            ) : (
              <>
                <table className="w-full text-sm mb-4">
                  <thead className="bg-fiba-surface">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium text-fiba-muted">{t('permissions.module')}</th>
                      <th className="text-center px-3 py-2 font-medium text-fiba-muted w-24">{t('permissions.canView')}</th>
                      <th className="text-center px-3 py-2 font-medium text-fiba-muted w-24">{t('permissions.canEdit')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {permData.map(p => (
                      <tr key={p.module} className="border-t border-fiba-border">
                        <td className="px-3 py-2 font-medium">{getModuleLabel(p.module)}</td>
                        <td className="px-3 py-2 text-center">
                          <input type="checkbox" checked={p.can_view}
                            onChange={() => toggleView(p.module)}
                            className="rounded border-fiba-border" />
                        </td>
                        <td className="px-3 py-2 text-center">
                          <input type="checkbox" checked={p.can_edit}
                            disabled={VIEW_ONLY_MODULES.has(p.module)}
                            title={VIEW_ONLY_MODULES.has(p.module) ? t('permissions.viewOnlyModule') : undefined}
                            onChange={() => toggleEdit(p.module)}
                            className="rounded border-fiba-border disabled:opacity-30" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Presupuesto recorta por departamento además del módulo:
                    el permiso abre la página, esto decide qué filas ve. */}
                {deptAccess.length > 0 && (
                  <div className="mb-4 border-t border-fiba-border pt-4">
                    <h4 className="text-sm font-semibold text-ink-900 dark:text-white">
                      {t('budget.access')}
                    </h4>
                    <p className="text-xs text-fiba-muted mt-0.5 mb-2">{t('budget.accessHint')}</p>
                    {!permData.find(p => p.module === 'budget')?.can_view && (
                      <p className="text-xs text-amber-500 mb-2">{t('budget.accessNeedsModule')}</p>
                    )}
                    {/* "Editar" en un departamento no alcanza para cargar: las
                        escrituras piden además la edición del módulo. Aprobar
                        no, así que el aviso mira solo can_edit. */}
                    {permData.find(p => p.module === 'budget')?.can_view
                      && !permData.find(p => p.module === 'budget')?.can_edit
                      && deptAccess.some(d => d.can_edit) && (
                      <p className="text-xs text-amber-500 mb-2">{t('budget.accessNeedsModuleEdit')}</p>
                    )}
                    <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-fiba-surface">
                        <tr>
                          <th className="text-left px-3 py-2 font-medium text-fiba-muted">
                            {t('budget.department')}
                          </th>
                          <th className="text-center px-2 py-2 font-medium text-fiba-muted w-20">
                            {t('permissions.canView')}
                          </th>
                          <th className="text-center px-2 py-2 font-medium text-fiba-muted w-20">
                            {t('permissions.canEdit')}
                          </th>
                          <th className="text-center px-2 py-2 font-medium text-fiba-muted w-20"
                            title={t('budget.approvalCanApproveHint')}>
                            {t('budget.approvalCanApprove')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {deptAccess.map(d => {
                          const all = deptAccess.find(x => x.department_code === '*')
                          // Con "todos" marcado, las filas por departamento no
                          // suman nada: se deshabilitan para no dar a entender
                          // que recortan algo.
                          const overridden = d.department_code !== '*' && all?.can_view
                          const deptName = d.department_code === '*'
                            ? t('budget.accessAll')
                            : (deptList.find(x => x.code === d.department_code)?.label || d.department_code)
                          return (
                            <tr key={d.department_code}
                              className={`border-t border-fiba-border ${overridden ? 'opacity-40' : ''}`}>
                              <td className="px-3 py-2 font-medium">
                                {d.department_code === '*'
                                  ? <em>{t('budget.accessAll')}</em>
                                  : (deptList.find(x => x.code === d.department_code)?.label || d.department_code)}
                              </td>
                              <td className="px-2 py-2 text-center">
                                <input type="checkbox" checked={d.can_view} disabled={overridden}
                                  aria-label={`${t('permissions.canView')}: ${deptName}`}
                                  onChange={() => toggleDept(d.department_code, 'can_view')}
                                  className="rounded border-fiba-border disabled:opacity-30" />
                              </td>
                              <td className="px-2 py-2 text-center">
                                <input type="checkbox" checked={d.can_edit} disabled={overridden}
                                  aria-label={`${t('permissions.canEdit')}: ${deptName}`}
                                  onChange={() => toggleDept(d.department_code, 'can_edit')}
                                  className="rounded border-fiba-border disabled:opacity-30" />
                              </td>
                              <td className="px-2 py-2 text-center">
                                <input type="checkbox" checked={!!d.can_approve} disabled={overridden}
                                  aria-label={`${t('budget.approvalCanApprove')}: ${deptName}`}
                                  title={t('budget.approvalCanApproveHint')}
                                  onChange={() => toggleDept(d.department_code, 'can_approve')}
                                  className="rounded border-fiba-border disabled:opacity-30" />
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                    </div>
                  </div>
                )}

                {permSuccess && (
                  <div className="bg-emerald-500/10 text-emerald-400 text-sm px-4 py-2 rounded-lg mb-3">
                    {t('permissions.permissionsUpdated')}
                  </div>
                )}

                <div className="flex justify-end gap-3">
                  <button onClick={() => setPermUser(null)} className="px-4 py-2 text-sm text-fiba-muted">
                    {t('permissions.cancel')}
                  </button>
                  <button onClick={savePermissions} disabled={permSaving}
                    className="btn-fiba disabled:opacity-50">
                    {permSaving ? t('permissions.saving') : t('permissions.savePermissions')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
