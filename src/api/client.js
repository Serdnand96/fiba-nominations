import axios from 'axios'
import { supabase } from '../lib/supabase'

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
})

// Attach Supabase JWT to every request
api.interceptors.request.use(async (config) => {
  const { data: { session } } = await supabase.auth.getSession()
  if (session?.access_token) {
    config.headers.Authorization = `Bearer ${session.access_token}`
  }
  return config
})

// Personnel
export const getPersonnel = (params) => api.get('/personnel', { params }).then(r => r.data)
export const createPersonnel = (data) => api.post('/personnel', data).then(r => r.data)
export const getPersonnelById = (id) => api.get(`/personnel/${id}`).then(r => r.data)
export const getPersonnelWorkload = (id, months = 12) => api.get(`/personnel/${id}/workload`, { params: { months } }).then(r => r.data)
export const uploadPersonnelPhoto = (id, file) => {
  const fd = new FormData()
  fd.append('photo', file)
  return api.post(`/personnel/${id}/photo`, fd, { headers: { 'Content-Type': 'multipart/form-data' } }).then(r => r.data)
}
export const updatePersonnel = (id, data) => api.put(`/personnel/${id}`, data).then(r => r.data)
export const deletePersonnel = (id, force = false) => api.delete(`/personnel/${id}`, { params: { force } }).then(r => r.data)
export const importPersonnel = (file) => {
  const form = new FormData()
  form.append('file', file)
  return api.post('/personnel/import', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data)
}
// La planilla vacía que lee el import, con el cargo como lista desplegable.
export const downloadPersonnelTemplate = async (lang) => {
  const resp = await api.get('/personnel/import/template.xlsx', { params: { lang }, responseType: 'blob' })
  saveBlob(resp.data, 'plantilla-personal.xlsx')
}

// Competitions
export const getCompetitions = () => api.get('/competitions').then(r => r.data)
export const createCompetition = (data) => api.post('/competitions', data).then(r => r.data)
// Competencias de FIBA Americas (GDAP) que todavía no están vinculadas a ninguna nuestra.
export const discoverFibaCompetitions = (params) => api.get('/competitions/fiba/discover', { params, timeout: 60000 }).then(r => r.data)
export const updateCompetition = (id, data) => api.put(`/competitions/${id}`, data).then(r => r.data)
export const deleteCompetition = (id, force = false) => api.delete(`/competitions/${id}`, { params: { force } }).then(r => r.data)

// Nominations
export const getNominations = () => api.get('/nominations').then(r => r.data)
export const createNomination = (data) => api.post('/nominations', data).then(r => r.data)
export const createBulkNominations = (data) => api.post('/nominations/bulk', data).then(r => r.data)
export const bulkGenerateNominations = (ids) => api.post('/nominations/bulk-generate', ids, { timeout: 300000 }).then(r => r.data)
export const getNominationById = (id) => api.get(`/nominations/${id}`).then(r => r.data)
export const deleteNomination = (id) => api.delete(`/nominations/${id}`).then(r => r.data)
export const bulkDeleteNominations = (ids) => api.delete('/nominations/bulk/delete', { data: ids }).then(r => r.data)
export const generateNomination = (id) => api.post(`/nominations/${id}/generate`).then(r => r.data)
export const updateNominationConfirmation = (id, status, notes = null) =>
  api.patch(`/nominations/${id}/confirmation`, { status, notes }).then(r => r.data)
export const updateNominationApproval = (id, approved) =>
  api.patch(`/nominations/${id}/approval`, { approved }).then(r => r.data)

// Prefill: what the system already knows for a competition (and, if
// `personnel_ids` is passed, per-person data) so the "New nomination" form
// stops asking for things the backend can already answer — see
// api/_lib/routers/nominations.py `/prefill`.
export const getNominationPrefill = (competitionId, personnelIds = []) =>
  api.get('/nominations/prefill', {
    params: {
      competition_id: competitionId,
      ...(personnelIds.length ? { personnel_ids: personnelIds.join(',') } : {}),
    },
  }).then(r => r.data)

// Partial update of a draft (or already-generated) nomination — any subset of
// the editable fields. Regenerating the letter after a PATCH is a separate,
// explicit `generateNomination()` call; this endpoint never renders a PDF.
export const updateNomination = (id, data) => api.patch(`/nominations/${id}`, data).then(r => r.data)

// Preview blob pattern, same shape as `previewTemplate`: PDF unless
// LibreOffice is down, in which case the server falls back to the .docx and
// flags it via the `X-Conversion-Error` header. `X-Missing-Fields` (optional)
// lists the placeholders the letter renders blank because the nomination —or
// the draft payload— doesn't have them yet.
function _parseNominationPreview(resp) {
  const type = resp.headers['content-type'] || ''
  const missingHeader = resp.headers['x-missing-fields']
  return {
    blob: resp.data,
    isPdf: type.includes('pdf'),
    missing: missingHeader ? missingHeader.split(',').map(s => s.trim()).filter(Boolean) : [],
    conversionError: resp.headers['x-conversion-error'] || null,
  }
}
export const previewNomination = async (id) => {
  const resp = await api.post(`/nominations/${id}/preview`, null, { responseType: 'blob' })
  return _parseNominationPreview(resp)
}
// Same preview, but for a nomination that doesn't exist yet — the "Ver carta"
// button inside the New Nomination form. `payload` is the same shape as
// `createNomination` (single `personnel_id`, not the bulk `personnel_ids`).
export const previewNominationDraft = async (payload) => {
  const resp = await api.post('/nominations/preview', payload, { responseType: 'blob' })
  return _parseNominationPreview(resp)
}

// Bulk download after generating several letters in one go — one save dialog
// instead of N. `X-Skipped` counts requested ids the server left out (e.g. not
// generated yet), surfaced back to the caller instead of silently dropped.
export const downloadNominationsZip = async (ids) => {
  const resp = await api.post('/nominations/download-zip', { nomination_ids: ids }, { responseType: 'blob' })
  const skippedHeader = resp.headers['x-skipped']
  return { blob: resp.data, skipped: skippedHeader ? (parseInt(skippedHeader, 10) || 0) : 0 }
}

// Guarda un Blob como archivo: object URL + <a download> efímero. Es la
// segunda mitad del patrón de descarga de buckets privados (la primera es el
// GET con `responseType: 'blob'` y el JWT del interceptor). Nunca un <a href>
// a una URL pública.
export const saveBlob = (blob, filename) => {
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = filename || 'download'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
}

// Authenticated file download — fetches with JWT, returns a Blob the caller
// turns into an object URL to trigger the browser save dialog. Replaces the
// previous <a href={url}> pattern, which exposed the file without auth.
export const downloadNominationBlob = async (id, filename) => {
  const params = filename ? `?filename=${encodeURIComponent(filename)}` : ''
  const resp = await api.get(`/nominations/${id}/download${params}`, {
    responseType: 'blob',
  })
  return resp.data
}

// Payments
export const getPaymentBudgets = () => api.get('/payments/budgets').then(r => r.data)
export const getPaymentNominees = (competitionId) =>
  api.get('/payments/nominees', { params: { competition_id: competitionId } }).then(r => r.data)
export const getPayments = (params) => api.get('/payments', { params }).then(r => r.data)
export const getPaymentsSummary = (competitionId, budget) =>
  api.get('/payments/summary', { params: { competition_id: competitionId, ...(budget ? { budget } : {}) } }).then(r => r.data)
export const createPayment = (data) => api.post('/payments', data).then(r => r.data)
export const updatePayment = (id, data) => api.put(`/payments/${id}`, data).then(r => r.data)
export const deletePayment = (id) => api.delete(`/payments/${id}`).then(r => r.data)
export const getPaymentAttachments = (paymentId) => api.get(`/payments/${paymentId}/attachments`).then(r => r.data)
export const uploadPaymentAttachment = (paymentId, file, kind) => {
  const fd = new FormData()
  fd.append('file', file)
  if (kind) fd.append('kind', kind)
  return api.post(`/payments/${paymentId}/attachments`, fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data)
}
export const deletePaymentAttachment = (attId) => api.delete(`/payments/attachments/${attId}`).then(r => r.data)
// Authenticated download — private bucket, returns a Blob (same pattern as
// downloadNominationBlob). Never build a public URL for these files.
export const downloadPaymentAttachment = async (attId, filename) => {
  const params = filename ? `?filename=${encodeURIComponent(filename)}` : ''
  const resp = await api.get(`/payments/attachments/${attId}/download${params}`, { responseType: 'blob' })
  return resp.data
}
// Pipeline de pagos (WP3). El estado de un pago NO se cambia con PUT: solo por
// /transition (uno) o /bulk-status (lote), que aplican la máquina de estados.
// Cola cross-evento: { items, total, totals: { amount, airfare, paid_amount } }.
// Filtros: status, year, budget, missing_docs=1, stale=1, cm_pending=1, search, limit, offset.
export const getPaymentsQueue = (params) => api.get('/payments/queue', { params }).then(r => r.data)
// Un pago ya aplanado, como una fila de la cola (drawer abierto por `?open=`).
export const getPayment = (id) => api.get(`/payments/${id}`).then(r => r.data)
// { status, reason?, payment_date?, bank_confirmation? } →
// { payment: <fila de la cola>, warnings: [] } (p. ej. 'tax_form_missing').
// Completar no lleva `paid_amount`: el backend lo fija en el total.
export const transitionPayment = (id, data) => api.post(`/payments/${id}/transition`, data).then(r => r.data)
// Pago parcial de un pago `in_process`: { paid_amount, reason? }, con
// 0 < paid_amount < total (si se pagó todo, se completa). `paid_amount` no se
// edita por PUT. Mismo gating que completar (payments_approve, no lo propio).
export const recordPartialPayment = (id, data) => api.post(`/payments/${id}/record-partial`, data).then(r => r.data)
// { ids, status, reason?, payment_date?, bank_confirmation? } →
// { ok: [{id, record_no, status, warnings}], failed: [{id, record_no, error, status_code}] }.
// Nunca aborta el lote: cada pago se valida por separado.
export const bulkPaymentStatus = (data) => api.post('/payments/bulk-status', data).then(r => r.data)
// { competition_id, budget_code, nomination_ids? } → { created: [...], skipped: [{nomination_id, name, reason}] }
export const bulkCreatePayments = (data) => api.post('/payments/bulk', data).then(r => r.data)
// amount = nominations.total, solo en pagos new / in_process →
// { updated: [{id, record_no, old_amount, new_amount}], skipped: [{id, record_no, reason}] }.
export const syncPaymentAmounts = (ids) => api.post('/payments/sync-amount', { ids }).then(r => r.data)
export const getPaymentHistory = (id) => api.get(`/payments/${id}/history`).then(r => r.data)
// Export de la cola con los mismos filtros (+ `lang`). Blob + JWT, como el resto de las descargas.
export const downloadPaymentsXlsx = async (params) => {
  const resp = await api.get('/payments/export.xlsx', { params, responseType: 'blob' })
  saveBlob(resp.data, `payments${params?.year ? `-${params.year}` : ''}.xlsx`)
}
// Ficha bancaria por persona (personnel_banking). Solo vive bajo /payments: el
// router de personnel no la expone. GET devuelve la ficha enmascarada (con
// `exists: false` si no hay); `reveal` es POST a propósito, para que quede en
// activity_log.
export const getPersonnelBanking = (personnelId) =>
  api.get(`/payments/personnel/${personnelId}/banking`).then(r => r.data)
export const revealPersonnelBanking = (personnelId) =>
  api.post(`/payments/personnel/${personnelId}/banking/reveal`).then(r => r.data)
export const updatePersonnelBanking = (personnelId, data) =>
  api.put(`/payments/personnel/${personnelId}/banking`, data).then(r => r.data)
// Sube o reemplaza el PDF firmado. `meta` = { kind, signed_at, expires_at }:
// un documento nuevo trae sus fechas (sin mandarlas, quedan vacías). `exempt`
// no se sube: se guarda con updatePersonnelBanking.
export const uploadPersonnelTaxForm = (personnelId, file, meta = {}) => {
  const fd = new FormData()
  fd.append('file', file)
  Object.entries(meta).forEach(([k, v]) => { if (v) fd.append(k, v) })
  return api.post(`/payments/personnel/${personnelId}/banking/tax-form`, fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data)
}
// Bucket privado: blob + JWT. El caller lo guarda con saveBlob. Es POST y exige
// `payments:edit`: el W-8 es un dato fiscal, no alcanza con ver pagos.
export const downloadPersonnelTaxForm = async (personnelId) => {
  const resp = await api.post(`/payments/personnel/${personnelId}/banking/tax-form/download`, null, { responseType: 'blob' })
  return resp.data
}
export const deletePersonnelTaxForm = (personnelId) =>
  api.delete(`/payments/personnel/${personnelId}/banking/tax-form`).then(r => r.data)

// Budget — gastos por departamento, con o sin evento (ver BUDGET_MODULE.md)
export const getDepartments = () => api.get('/budget/departments').then(r => r.data)
// Los selectores de Presupuesto salen del propio módulo y no de
// /calendar/competitions ni /employees, que piden otros permisos.
export const getBudgetCompetitions = () => api.get('/budget/catalog/competitions').then(r => r.data)
export const getBudgetEmployees = () => api.get('/budget/catalog/employees').then(r => r.data)
// Acceso por departamento (fase 3). Solo superadmin puede leer/escribir el de
// otro usuario; /access/me/scope lo puede pedir cualquiera con el módulo.
export const getBudgetAccess = (userId) => api.get(`/budget/access/${userId}`).then(r => r.data)
export const updateBudgetAccess = (userId, items) => api.put(`/budget/access/${userId}`, { items }).then(r => r.data)
export const getMyBudgetScope = () => api.get('/budget/access/me/scope').then(r => r.data)
export const getAccounts = (params) => api.get('/budget/accounts', { params }).then(r => r.data)
export const createAccount = (data) => api.post('/budget/accounts', data).then(r => r.data)
export const updateAccount = (code, data) => api.patch(`/budget/accounts/${code}`, data).then(r => r.data)

export const getVendors = (params) => api.get('/budget/vendors', { params }).then(r => r.data)
export const createVendor = (data) => api.post('/budget/vendors', data).then(r => r.data)
export const updateVendor = (id, data) => api.patch(`/budget/vendors/${id}`, data).then(r => r.data)
export const deleteVendor = (id) => api.delete(`/budget/vendors/${id}`).then(r => r.data)

export const getExpenses = (params) => api.get('/budget/expenses', { params }).then(r => r.data)
export const getExpensesSummary = (params) => api.get('/budget/expenses/summary', { params }).then(r => r.data)
export const createExpense = (data) => api.post('/budget/expenses', data).then(r => r.data)
export const updateExpense = (id, data) => api.patch(`/budget/expenses/${id}`, data).then(r => r.data)
export const approveExpense = (id) => api.post(`/budget/expenses/${id}/approve`).then(r => r.data)
export const deleteExpense = (id) => api.delete(`/budget/expenses/${id}`).then(r => r.data)

export const getExpenseAttachments = (id) => api.get(`/budget/expenses/${id}/attachments`).then(r => r.data)
export const uploadExpenseAttachment = (id, file, kind) => {
  const fd = new FormData()
  fd.append('file', file)
  if (kind) fd.append('kind', kind)
  return api.post(`/budget/expenses/${id}/attachments`, fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data)
}
export const deleteExpenseAttachment = (attId) => api.delete(`/budget/attachments/${attId}`).then(r => r.data)
// Descarga autenticada — el bucket es privado, nunca construir URL pública.
export const downloadExpenseAttachment = async (attId, filename) => {
  const params = filename ? `?filename=${encodeURIComponent(filename)}` : ''
  const resp = await api.get(`/budget/attachments/${attId}/download${params}`, { responseType: 'blob' })
  return resp.data
}
// Aprobación de gastos (WP4). El cambio de estado va SIEMPRE por /transition:
// el PATCH rechaza `status` y `payment_date`. payload = {status, reason?,
// payment_date?, payment_method?, bank_confirmation?} → el gasto actualizado.
// Errores: 400 falta dato, 403 no puede, 409 transición inválida (detail texto).
export const transitionExpense = (id, payload) =>
  api.post(`/budget/expenses/${id}/transition`, payload).then(r => r.data)
export const getExpenseHistory = (id) => api.get(`/budget/expenses/${id}/history`).then(r => r.data)

export const getRecurring = (params) => api.get('/budget/recurring', { params }).then(r => r.data)
export const createRecurring = (data) => api.post('/budget/recurring', data).then(r => r.data)
export const updateRecurring = (id, data) => api.patch(`/budget/recurring/${id}`, data).then(r => r.data)
export const deleteRecurring = (id) => api.delete(`/budget/recurring/${id}`).then(r => r.data)
export const getPendingRecurring = (period) => api.get('/budget/recurring/pending', { params: { period } }).then(r => r.data)
export const generateRecurring = (items) => api.post('/budget/recurring/generate', { items }).then(r => r.data)

// Presupuesto (fase 2): la matriz de Competitions y la lista multi-año de IT
// son dos vistas de la misma tabla budget_lines.
export const getBudgetLines = (params) => api.get('/budget/lines', { params }).then(r => r.data)
export const createBudgetLine = (data) => api.post('/budget/lines', data).then(r => r.data)
export const updateBudgetLine = (id, data) => api.patch(`/budget/lines/${id}`, data).then(r => r.data)
export const deleteBudgetLine = (id) => api.delete(`/budget/lines/${id}`).then(r => r.data)
export const projectBudget = (data) => api.post('/budget/lines/project', data).then(r => r.data)
export const getLineSeries = (seriesId) => api.get(`/budget/lines/series/${seriesId}`).then(r => r.data)
export const getBudgetSummary = (params) => api.get('/budget/summary', { params }).then(r => r.data)
// { year, department? } → salidas, ingresos y neto por trimestre, con matrices por
// departamento, evento y cuenta. Mismas filas que el resumen.
export const getBudgetCashflow = (params) => api.get('/budget/cashflow', { params }).then(r => r.data)

// Import del presupuesto desde Excel, en dos pasos: el preview no escribe nada
// y devuelve el mapeo de columnas propuesto; el commit manda el mapeo que el
// usuario confirmó. El archivo viaja en las dos llamadas — el backend no
// guarda subidas a medio confirmar.
const budgetImportForm = (file, options) => {
  const form = new FormData()
  form.append('file', file)
  form.append('year', options.year)
  form.append('department', options.department)
  form.append('kind', options.kind || 'expense')
  if (options.sheet) form.append('sheet', options.sheet)
  if (options.mapping) form.append('mapping', JSON.stringify(options.mapping))
  if (options.defaultCompetitionId) form.append('default_competition_id', options.defaultCompetitionId)
  form.append('create_accounts', options.createAccounts !== false)
  form.append('replace', !!options.replace)
  return form
}
const postBudgetImport = (path, file, options) =>
  api.post(path, budgetImportForm(file, options), {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data)
export const previewBudgetImport = (file, options) => postBudgetImport('/budget/import/lines/preview', file, options)
export const commitBudgetImport = (file, options) => postBudgetImport('/budget/import/lines/commit', file, options)

// Import de gastos desde el ledger de Finanzas. Mismo esquema: preview sin
// escribir, commit con lo que el usuario asignó. El commit manda además lo que
// el preview prometió (cantidad y total): si el backend recalcula otra cosa
// responde 409 y no escribe. Solo admin general de budget.
const expenseImportForm = (file, options = {}) => {
  const form = new FormData()
  form.append('file', file)
  if (options.sheet) form.append('sheet', options.sheet)
  if (options.mapping) form.append('mapping', JSON.stringify(options.mapping))
  if (options.expected) {
    form.append('expected_count', options.expected.count)
    form.append('expected_total', options.expected.total)
  }
  return form
}
const postExpenseImport = (path, file, options) =>
  api.post(path, expenseImportForm(file, options), {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data)
export const previewExpenseImport = (file, options) => postExpenseImport('/budget/import/expenses/preview', file, options)
export const commitExpenseImport = (file, options) => postExpenseImport('/budget/import/expenses/commit', file, options)
export const undoExpenseImport = (batch, reason) =>
  api.post('/budget/import/expenses/undo', { batch, reason }).then(r => r.data)

// Export de las líneas en el mismo formato que lee el import (plantilla y
// round-trip). Blob + JWT, como el resto de las descargas.
export const downloadBudgetLinesXlsx = async (params) => {
  const resp = await api.get('/budget/lines/export.xlsx', { params, responseType: 'blob' })
  saveBlob(resp.data, `budget-${params.year}.xlsx`)
}
// Costo total del evento. NO está recortado por departamento a propósito: el
// scoping rige cargar y editar, no leer la cifra de una competencia.
export const getCompetitionCost = (id) => api.get(`/budget/competitions/${id}/cost`).then(r => r.data)
// Hoteles de la competencia (id + nombre) para el selector del gasto. No exige
// el permiso 'logistics'.
export const getBudgetCompetitionHotels = (id) => api.get(`/budget/competitions/${id}/hotels`).then(r => r.data)
// Tarifario: rellena competitions.{prefix}_window_fee/_incidentals, que es lo
// que sync-nominations ya lee. No es una segunda fuente de verdad.
export const getFeeSchedule = (params) => api.get('/budget/fee-schedule', { params }).then(r => r.data)
export const applyFeeSchedule = (data) => api.post('/budget/fee-schedule/apply', data).then(r => r.data)
export const getHeadcount = (year) => api.get('/budget/headcount', { params: { year } }).then(r => r.data)
export const putHeadcount = (data) => api.put('/budget/headcount', data).then(r => r.data)
export const getAssumptions = (year) => api.get(`/budget/assumptions/${year}`).then(r => r.data)
export const putAssumptions = (year, data) => api.put(`/budget/assumptions/${year}`, data).then(r => r.data)
// Headcount × costo de vuelo → líneas de travel. El endpoint lee `year`,
// `department` y `replace_manual` como query params, no del body.
export const generateTravelLines = ({ year, department = 'competitions', replace_manual = false }) =>
  api.post('/budget/headcount/generate', null, { params: { year, department, replace_manual } }).then(r => r.data)
// Renombrar una cuenta provisoria (COMP-*) a su código oficial. Las FK son
// ON UPDATE CASCADE; si la cuenta está mapeada en budget_accounts.py el
// backend responde 409 salvo `force`.
export const remapAccount = (code, { new_code, force = false }) =>
  api.post(`/budget/accounts/${encodeURIComponent(code)}/remap`, { new_code, force }).then(r => r.data)

export const getRevenues = (params) => api.get('/budget/revenues', { params }).then(r => r.data)
export const createRevenue = (data) => api.post('/budget/revenues', data).then(r => r.data)
export const updateRevenue = (id, data) => api.patch(`/budget/revenues/${id}`, data).then(r => r.data)
export const deleteRevenue = (id) => api.delete(`/budget/revenues/${id}`).then(r => r.data)

// Exports del dashboard (WP7). Blob + JWT como downloadBudgetLinesXlsx; el
// backend recorta por departamento con _scoped(), así que un designado de IT
// exporta solo IT aunque pida otra cosa. `lang` elige el idioma de los
// encabezados. Los filtros vacíos no se mandan: `department=''` no es "todos".
const exportParams = (params) =>
  Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== '' && v != null))
const exportSuffix = (params) =>
  [params?.year, params?.department].filter(Boolean).map(v => `-${v}`).join('')

// Acepta los mismos filtros que getExpenses (year, department, account, status…).
export const downloadBudgetExpensesXlsx = async (params) => {
  const resp = await api.get('/budget/expenses/export.xlsx', { params: exportParams(params), responseType: 'blob' })
  saveBlob(resp.data, `expenses${exportSuffix(params)}.xlsx`)
}

// { year, department?, lang } → Totales / Por departamento / Por cuenta / Por competencia / Por mes.
export const downloadBudgetSummaryXlsx = async (params) => {
  const resp = await api.get('/budget/summary/export.xlsx', { params: exportParams(params), responseType: 'blob' })
  saveBlob(resp.data, `budget-summary${exportSuffix(params)}.xlsx`)
}

// { year, department?, lang } → Por trimestre / Por departamento / Por competencia / Por cuenta.
export const downloadBudgetCashflowXlsx = async (params) => {
  const resp = await api.get('/budget/cashflow/export.xlsx', { params: exportParams(params), responseType: 'blob' })
  saveBlob(resp.data, `budget-cashflow${exportSuffix(params)}.xlsx`)
}

// Competition reports
export const getReportTypes = () => api.get('/reports/types').then(r => r.data)
export const getReportFacets = () => api.get('/reports/facets').then(r => r.data)
export const getReports = (params) => api.get('/reports', { params }).then(r => r.data)
export const createReport = (data) => api.post('/reports', data).then(r => r.data)
export const updateReport = (id, data) => api.put(`/reports/${id}`, data).then(r => r.data)
export const deleteReport = (id) => api.delete(`/reports/${id}`).then(r => r.data)
export const getReportFiles = (reportId) => api.get(`/reports/${reportId}/files`).then(r => r.data)
export const uploadReportFile = (reportId, file) => {
  const fd = new FormData()
  fd.append('file', file)
  return api.post(`/reports/${reportId}/files`, fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data)
}
export const deleteReportFile = (fileId) => api.delete(`/reports/files/${fileId}`).then(r => r.data)
// Authenticated download — private bucket, returns a Blob.
export const downloadReportFile = async (fileId, filename) => {
  const params = filename ? `?filename=${encodeURIComponent(filename)}` : ''
  const resp = await api.get(`/reports/files/${fileId}/download${params}`, { responseType: 'blob' })
  return resp.data
}

// External staff evaluations
export const getEvaluationCriteria = () => api.get('/evaluations/criteria').then(r => r.data)
export const getEvaluationNominees = (competitionId) =>
  api.get('/evaluations/nominees', { params: { competition_id: competitionId } }).then(r => r.data)
export const getEvaluations = (params) => api.get('/evaluations', { params }).then(r => r.data)
export const getPersonnelEvaluations = (personnelId) =>
  api.get(`/evaluations/personnel/${personnelId}`).then(r => r.data)
export const createEvaluation = (data) => api.post('/evaluations', data).then(r => r.data)
export const updateEvaluation = (id, data) => api.put(`/evaluations/${id}`, data).then(r => r.data)
export const deleteEvaluation = (id) => api.delete(`/evaluations/${id}`).then(r => r.data)

// Calendar
export const getCalendarCompetitions = (params) => api.get('/calendar/competitions', { params }).then(r => r.data)
export const getCalendarCompetition = (id) => api.get(`/calendar/competitions/${id}`).then(r => r.data)
export const createCalendarEvent = (data) => api.post('/calendar/competitions', data).then(r => r.data)
export const updateCalendarEvent = (id, data) => api.put(`/calendar/competitions/${id}`, data).then(r => r.data)
// Copia a start/end las fechas que FIBA le da al tramo (fiba_start/end_date).
export const applyFibaDates = (id) => api.post(`/calendar/competitions/${id}/apply-fiba-dates`).then(r => r.data)
export const deleteCalendarEvent = (id) => api.delete(`/calendar/competitions/${id}`).then(r => r.data)
export const assignStaff = (compId, data) => api.post(`/calendar/competitions/${compId}/assign`, data).then(r => r.data)
export const removeAssignment = (assignmentId) => api.delete(`/calendar/assignments/${assignmentId}`).then(r => r.data)

// Users
export const getUsers = () => api.get('/users').then(r => r.data)
export const createUser = (data) => api.post('/users', data).then(r => r.data)
export const deleteUser = (id) => api.delete(`/users/${id}`).then(r => r.data)
export const updateUserPassword = (id, password) => api.put(`/users/${id}/password`, { password }).then(r => r.data)

// Transport
export const getTransportEvents = () => api.get('/transport/events').then(r => r.data)
export const createTransportEvent = (data) => api.post('/transport/events', data).then(r => r.data)
export const getTransportEvent = (id) => api.get(`/transport/events/${id}`).then(r => r.data)
export const getTransportEventByCompetition = (competitionId) => api.get(`/transport/events/by-competition/${competitionId}`).then(r => r.data)
export const getTransportVehicles = (eventId) => api.get('/transport/vehicles', { params: { event_id: eventId } }).then(r => r.data)
export const createTransportVehicle = (data) => api.post('/transport/vehicles', data).then(r => r.data)
export const updateTransportVehicle = (id, data) => api.put(`/transport/vehicles/${id}`, data).then(r => r.data)
export const deleteTransportVehicle = (id) => api.delete(`/transport/vehicles/${id}`).then(r => r.data)
export const getTransportDrivers = (eventId) => api.get('/transport/drivers', { params: { event_id: eventId } }).then(r => r.data)
export const createTransportDriver = (data) => api.post('/transport/drivers', data).then(r => r.data)
export const updateTransportDriver = (id, data) => api.put(`/transport/drivers/${id}`, data).then(r => r.data)
export const deleteTransportDriver = (id) => api.delete(`/transport/drivers/${id}`).then(r => r.data)
export const getTransportVehicleDrivers = (eventId, date) => api.get('/transport/vehicle-drivers', { params: { event_id: eventId, date } }).then(r => r.data)
export const assignTransportDriver = (data) => api.post('/transport/vehicle-drivers', data).then(r => r.data)
export const getTransportTrips = (eventId, date) => api.get('/transport/trips', { params: { event_id: eventId, date } }).then(r => r.data)
export const getTransportTripDates = (eventId) => api.get('/transport/trip-dates', { params: { event_id: eventId } }).then(r => r.data)
export const createTransportTrip = (data) => api.post('/transport/trips', data).then(r => r.data)
export const updateTransportTrip = (id, data) => api.put(`/transport/trips/${id}`, data).then(r => r.data)
export const deleteTransportTrip = (id) => api.delete(`/transport/trips/${id}`).then(r => r.data)
export const getTransportConflicts = (eventId, date) => api.get('/transport/conflicts', { params: { event_id: eventId, date } }).then(r => r.data)
export const getTransportVenues = (eventId) => api.get('/transport/venues', { params: { event_id: eventId } }).then(r => r.data)
export const createTransportVenue = (data) => api.post('/transport/venues', data).then(r => r.data)
export const deleteTransportVenue = (id) => api.delete(`/transport/venues/${id}`).then(r => r.data)
// Logística — padrón, manifest, hospedaje y comidas. Transporte (arriba) es la
// otra mitad del mismo módulo y comparte el permiso 'logistics'.
// `audience` (staff / delegation / vip) recorta el padrón por categoría; vacío = todo.
const logisticsParams = (competitionId, audience) => (
  audience ? { competition_id: competitionId, audience } : { competition_id: competitionId }
)
export const getLogisticsParticipants = (competitionId, audience) => api.get('/logistics/participants', { params: logisticsParams(competitionId, audience) }).then(r => r.data)
export const createLogisticsParticipant = (data) => api.post('/logistics/participants', data).then(r => r.data)
export const updateLogisticsParticipant = (id, data) => api.put(`/logistics/participants/${id}`, data).then(r => r.data)
export const deleteLogisticsParticipant = (id) => api.delete(`/logistics/participants/${id}`).then(r => r.data)
export const seedLogisticsFromCrew = (competitionId) => api.post('/logistics/participants/from-crew', null, { params: { competition_id: competitionId } }).then(r => r.data)

export const getLogisticsTravelLegs = (competitionId) => api.get('/logistics/travel-legs', { params: { competition_id: competitionId } }).then(r => r.data)
export const createLogisticsTravelLeg = (data) => api.post('/logistics/travel-legs', data).then(r => r.data)
export const updateLogisticsTravelLeg = (id, data) => api.put(`/logistics/travel-legs/${id}`, data).then(r => r.data)
export const deleteLogisticsTravelLeg = (id) => api.delete(`/logistics/travel-legs/${id}`).then(r => r.data)
export const getLogisticsMovements = (competitionId, audience) => api.get('/logistics/movements', { params: logisticsParams(competitionId, audience) }).then(r => r.data)

export const getLogisticsHotels = (competitionId, audience) => api.get('/logistics/hotels', { params: logisticsParams(competitionId, audience) }).then(r => r.data)
export const createLogisticsHotel = (data) => api.post('/logistics/hotels', data).then(r => r.data)
export const updateLogisticsHotel = (id, data) => api.put(`/logistics/hotels/${id}`, data).then(r => r.data)
export const deleteLogisticsHotel = (id) => api.delete(`/logistics/hotels/${id}`).then(r => r.data)

export const getLogisticsRooming = (competitionId, audience) => api.get('/logistics/rooming', { params: logisticsParams(competitionId, audience) }).then(r => r.data)
export const createLogisticsStay = (data) => api.post('/logistics/stays', data).then(r => r.data)
export const updateLogisticsStay = (id, data) => api.put(`/logistics/stays/${id}`, data).then(r => r.data)
export const deleteLogisticsStay = (id) => api.delete(`/logistics/stays/${id}`).then(r => r.data)

export const getLogisticsMeals = (competitionId) => api.get('/logistics/meals', { params: { competition_id: competitionId } }).then(r => r.data)
export const createLogisticsMeal = (data) => api.post('/logistics/meals', data).then(r => r.data)
export const updateLogisticsMeal = (id, data) => api.put(`/logistics/meals/${id}`, data).then(r => r.data)
export const deleteLogisticsMeal = (id) => api.delete(`/logistics/meals/${id}`).then(r => r.data)

// Link público de la competencia. La lectura también pide can_edit en el
// backend: el token es un secreto, no un dato de consulta.
export const getLogisticsLink = (competitionId) => api.get(`/logistics/link/${competitionId}`).then(r => r.data)
export const rotateLogisticsLink = (competitionId) => api.post(`/logistics/link/${competitionId}/rotate`).then(r => r.data)
export const toggleLogisticsLink = (competitionId, enabled) => api.put(`/logistics/link/${competitionId}/toggle`, null, { params: { enabled } }).then(r => r.data)

// El QR sale del backend (bucket privado + JWT), así que se baja como blob y
// se muestra vía object URL — nunca como <img src="/api/...">.
export const getLogisticsLinkQr = async (competitionId) => {
  const resp = await api.get(`/logistics/link/${competitionId}/qr.png`, { responseType: 'blob' })
  return URL.createObjectURL(resp.data)
}

const uploadLogisticsSheet = (path, params, file) => {
  const form = new FormData()
  form.append('file', file)
  return api.post(path, form, {
    params,
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data)
}
// Importando desde la pestaña de una audiencia, lo que la planilla no
// clasifica entra con la categoría de esa pestaña.
export const previewLogisticsManifest = (competitionId, file, audience) => uploadLogisticsSheet('/logistics/import/manifest/preview', logisticsParams(competitionId, audience), file)
export const commitLogisticsManifest = (competitionId, file, audience) => uploadLogisticsSheet('/logistics/import/manifest/commit', logisticsParams(competitionId, audience), file)
export const previewLogisticsRooming = (competitionId, file, audience) => uploadLogisticsSheet('/logistics/import/rooming/preview', logisticsParams(competitionId, audience), file)
export const commitLogisticsRooming = (competitionId, file, audience) => uploadLogisticsSheet('/logistics/import/rooming/commit', logisticsParams(competitionId, audience), file)

export const downloadLogisticsXlsx = async (kind, competitionId, audience) => {
  const resp = await api.get(`/logistics/export/${kind}.xlsx`, {
    params: logisticsParams(competitionId, audience),
    responseType: 'blob',
  })
  const base = kind === 'manifest' ? 'flight-manifest' : 'rooming-list'
  saveBlob(resp.data, `${base}${audience ? `-${audience}` : ''}.xlsx`)
}

// Cronogramas (transporte con pick-up/return, y comidas). Un documento por
// competencia + sección ('transport' | 'meals') + audiencia + etiqueta: una
// misma audiencia puede tener varios ('' = el general, 'Árbitros', …).
const scheduleParams = (competitionId, section, audience, label) => ({
  competition_id: competitionId, section, audience, ...(label ? { label } : {}),
})
export const getLogisticsSchedules = (competitionId, section) => api.get('/logistics/schedules', { params: { competition_id: competitionId, section } }).then(r => r.data)
export const previewLogisticsSchedule = (competitionId, section, audience, file, label) => uploadLogisticsSheet('/logistics/schedules/import/preview', scheduleParams(competitionId, section, audience, label), file)
// Devuelve el documento importado (el de esa sección + audiencia + etiqueta).
export const commitLogisticsSchedule = (competitionId, section, audience, file, label) => uploadLogisticsSheet('/logistics/schedules/import/commit', scheduleParams(competitionId, section, audience, label), file)
export const createLogisticsSchedule = (data) => api.post('/logistics/schedules', data).then(r => r.data)
export const updateLogisticsSchedule = (id, data) => api.patch(`/logistics/schedules/${id}`, data).then(r => r.data)
export const deleteLogisticsSchedule = (id) => api.delete(`/logistics/schedules/${id}`).then(r => r.data)
export const createLogisticsScheduleRow = (scheduleId, data) => api.post(`/logistics/schedules/${scheduleId}/rows`, data).then(r => r.data)
export const updateLogisticsScheduleRow = (rowId, data) => api.put(`/logistics/schedules/rows/${rowId}`, data).then(r => r.data)
export const deleteLogisticsScheduleRow = (rowId) => api.delete(`/logistics/schedules/rows/${rowId}`).then(r => r.data)
// El Excel original vive en el bucket privado: baja como blob con el JWT.
export const downloadLogisticsScheduleFile = async (schedule) => {
  const resp = await api.get(`/logistics/schedules/${schedule.id}/file`, { responseType: 'blob' })
  saveBlob(resp.data, schedule.file_name || 'cronograma.xlsx')
}

// Con responseType 'blob' el JSON de un error llega como Blob y el `detail` del
// backend se pierde: se recupera acá y queda en `err.detail` (mismo patrón que
// downloadTrainingScheduleXlsx).
const blobRequest = async (config) => {
  try {
    return await api.request({ ...config, responseType: 'blob' })
  } catch (err) {
    const blob = err?.response?.data
    if (blob instanceof Blob) {
      try { err.detail = JSON.parse(await blob.text())?.detail } catch { /* keep generic message */ }
    }
    throw err
  }
}

// Plantillas de los imports: el .xlsx vacío en el formato que lee cada
// importador, con las fechas de la competencia. `kind` = 'manifest' | 'rooming'.
// La forma depende de la audiencia (Delegación recibe la planilla de equipos).
const TEMPLATE_AUDIENCE = { staff: 'staff', delegation: 'delegacion', vip: 'vip' }
const templateSuffix = (audience) => (audience ? `-${TEMPLATE_AUDIENCE[audience] || audience}` : '')
export const downloadLogisticsTemplate = async (kind, competitionId, audience, lang) => {
  const resp = await blobRequest({
    method: 'get',
    url: `/logistics/import/${kind}/template.xlsx`,
    params: { ...logisticsParams(competitionId, audience), lang },
  })
  const base = kind === 'manifest' ? 'plantilla-manifiesto' : 'plantilla-rooming'
  saveBlob(resp.data, `${base}${templateSuffix(audience)}.xlsx`)
}
export const downloadLogisticsScheduleTemplate = async (competitionId, section, audience, lang) => {
  const resp = await blobRequest({
    method: 'get',
    url: '/logistics/schedules/import/template.xlsx',
    params: { competition_id: competitionId, section, audience, lang },
  })
  const base = section === 'transport' ? 'plantilla-cronograma-transporte' : 'plantilla-cronograma-comidas'
  saveBlob(resp.data, `${base}${templateSuffix(audience)}.xlsx`)
}

// Operación de logística: directorio de contactos y proveedores, salones,
// adicionales/cotizaciones de hotel y documentos privados (menús, pasaportes,
// cotizaciones). Mismo permiso 'logistics'. `audience` null = visible a todas;
// con una audiencia el GET trae la suya más las compartidas.
export const getLogisticsContacts = (competitionId, audience, kind) => api.get('/logistics/contacts', { params: { ...logisticsParams(competitionId, audience), ...(kind ? { kind } : {}) } }).then(r => r.data)
export const createLogisticsContact = (data) => api.post('/logistics/contacts', data).then(r => r.data)
export const updateLogisticsContact = (id, data) => api.put(`/logistics/contacts/${id}`, data).then(r => r.data)
export const deleteLogisticsContact = (id) => api.delete(`/logistics/contacts/${id}`).then(r => r.data)

export const getLogisticsRooms = (competitionId, audience) => api.get('/logistics/rooms', { params: logisticsParams(competitionId, audience) }).then(r => r.data)
export const createLogisticsRoom = (data) => api.post('/logistics/rooms', data).then(r => r.data)
export const updateLogisticsRoom = (id, data) => api.put(`/logistics/rooms/${id}`, data).then(r => r.data)
export const deleteLogisticsRoom = (id) => api.delete(`/logistics/rooms/${id}`).then(r => r.data)

// Adicionales y cotizaciones de un hotel. Informativo: NO es un gasto de Budget.
export const getLogisticsHotelCharges = (competitionId, hotelId) => api.get('/logistics/hotel-charges', { params: { competition_id: competitionId, hotel_id: hotelId } }).then(r => r.data)
export const createLogisticsHotelCharge = (data) => api.post('/logistics/hotel-charges', data).then(r => r.data)
export const updateLogisticsHotelCharge = (id, data) => api.put(`/logistics/hotel-charges/${id}`, data).then(r => r.data)
export const deleteLogisticsHotelCharge = (id) => api.delete(`/logistics/hotel-charges/${id}`).then(r => r.data)

// Pagos de FIBA a un hotel: solo lectura, salen de los gastos de Budget que
// apuntan a ese hotel → { rows, total_paid, total_approved }.
export const getLogisticsHotelPayments = (hotelId) => api.get(`/logistics/hotels/${hotelId}/payments`).then(r => r.data)

// Documentos privados (PDF, JPG o PNG hasta 10 MB). `filters` = { kind,
// hotel_id, participant_id, charge_id }. La subida lleva el archivo en `file` y
// el resto por query params, como las planillas; la descarga es POST a
// propósito (queda en el activity log) y va por blob + JWT.
const documentParams = (competitionId, filters = {}) => (
  Object.fromEntries(Object.entries({ competition_id: competitionId, ...filters }).filter(([, v]) => v))
)
export const getLogisticsDocuments = (competitionId, filters) => api.get('/logistics/documents', { params: documentParams(competitionId, filters) }).then(r => r.data)
export const uploadLogisticsDocument = (competitionId, file, filters) => uploadLogisticsSheet('/logistics/documents', documentParams(competitionId, filters), file)
export const downloadLogisticsDocument = async (doc) => {
  const resp = await blobRequest({ method: 'post', url: `/logistics/documents/${doc.id}/download` })
  saveBlob(resp.data, doc.file_name || 'documento')
}
export const deleteLogisticsDocument = (id) => api.delete(`/logistics/documents/${id}`).then(r => r.data)

// PDF operativo para delegaciones (uno por competencia, sin datos personales).
// Si el servidor no pudo convertir a PDF manda el .docx: la extensión sale del
// content-type de la respuesta.
export const downloadLogisticsBriefing = async (competitionId, baseName = 'delegation-briefing') => {
  const resp = await blobRequest({ method: 'get', url: '/logistics/export/delegation-briefing', params: { competition_id: competitionId } })
  const isPdf = String(resp.headers?.['content-type'] || resp.data?.type || '').includes('pdf')
  saveBlob(resp.data, `${baseName}.${isPdf ? 'pdf' : 'docx'}`)
}

// Un viaje por grupo de llegadas/salidas del manifest.
export const createTransportTripsFromMovements = (data) => api.post('/transport/trips/from-movements', data).then(r => r.data)

// Vista pública de logística (sin auth, el token es el credencial)
export const getPublicLogistics = (token) => api.get(`/public/logistics/${token}`).then(r => r.data)
export const getPublicLogisticsTransport = (token, date) => api.get(`/public/logistics/${token}/transport`, { params: date ? { date } : {} }).then(r => r.data)
export const getPublicLogisticsManifest = (token, audience) => api.get(`/public/logistics/${token}/manifest`, { params: audience ? { audience } : {} }).then(r => r.data)
export const getPublicLogisticsRooming = (token, audience) => api.get(`/public/logistics/${token}/rooming`, { params: audience ? { audience } : {} }).then(r => r.data)
export const getPublicLogisticsSchedules = (token) => api.get(`/public/logistics/${token}/schedules`).then(r => r.data)

// Permissions
export const getUserPermissions = (userId) => api.get(`/permissions/${userId}`).then(r => r.data)

// Mi perfil (avatar) — ver api/_lib/routers/profile.py. Sin permiso de módulo:
// es lo propio de quien está logueado.
export const getMyProfile = () => api.get('/me').then(r => r.data)
export const uploadMyAvatar = (file) => {
  const fd = new FormData()
  fd.append('photo', file)
  return api.post('/me/avatar', fd, { headers: { 'Content-Type': 'multipart/form-data' } }).then(r => r.data)
}
export const deleteMyAvatar = () => api.delete('/me/avatar').then(r => r.data)

// Google Calendar del usuario (api/_lib/routers/google_calendar.py, bajo /me).
// El code/state del OAuth van en el body: el activity log guarda los query params.
export const getGoogleCalendar = () => api.get('/me/google-calendar').then(r => r.data)
export const connectGoogleCalendar = () => api.post('/me/google-calendar/connect').then(r => r.data)
export const finishGoogleCalendar = (code, state) =>
  api.post('/me/google-calendar/callback', { code, state }).then(r => r.data)
export const syncGoogleCalendar = () => api.post('/me/google-calendar/sync').then(r => r.data)
export const disconnectGoogleCalendar = (deleteCalendar = true) =>
  api.delete('/me/google-calendar', { params: { delete_calendar: deleteCalendar } }).then(r => r.data)
export const updateUserPermissions = (userId, permissions) => api.put(`/permissions/${userId}`, { permissions }).then(r => r.data)

// Training
export const getTrainingSlots = (competitionId) => api.get('/training/slots', { params: { competition_id: competitionId } }).then(r => r.data)
export const getTrainingSlotsByTeam = (competitionId, teamLabel) => api.get('/training/slots/by-team', { params: { competition_id: competitionId, team_label: teamLabel } }).then(r => r.data)
export const getTrainingSlotsByDate = (competitionId, date) => api.get('/training/slots/by-date', { params: { competition_id: competitionId, date } }).then(r => r.data)
export const getTrainingSlotsByPersonnel = (personnelId, competitionId) => api.get('/training/slots/by-personnel', { params: { personnel_id: personnelId, competition_id: competitionId } }).then(r => r.data)
export const createTrainingSlot = (data) => api.post('/training/slots', data).then(r => r.data)
export const updateTrainingSlot = (id, data) => api.put(`/training/slots/${id}`, data).then(r => r.data)
export const deleteTrainingSlot = (id) => api.delete(`/training/slots/${id}`).then(r => r.data)
export const bulkCreateTrainingSlots = (data) => api.post('/training/slots/bulk', data).then(r => r.data)
export const createTrainingAssignment = (data) => api.post('/training/assignments', data).then(r => r.data)
export const deleteTrainingAssignment = (id) => api.delete(`/training/assignments/${id}`).then(r => r.data)
export const checkTrainingConflicts = (personnelId, slotId) => api.get('/training/conflicts', { params: { personnel_id: personnelId, slot_id: slotId } }).then(r => r.data)
export const importTrainingExcel = (file, competitionId, sport = 'Basketball') => {
  const form = new FormData()
  form.append('file', file)
  form.append('competition_id', competitionId)
  form.append('sport', sport)
  return api.post('/training/import/excel', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 120000,
  }).then(r => r.data)
}
export const previewTrainingExcel = (file, competitionId, sport = 'Basketball') => {
  const form = new FormData()
  form.append('file', file)
  form.append('competition_id', competitionId)
  form.append('sport', sport)
  return api.post('/training/import/preview', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data)
}
// Training PDF export — fetches authenticated and triggers a browser download
// of the resulting blob. Replaces the previous URL-based <a href> pattern that
// served PDFs without auth (pen-test N1).
export const downloadTrainingPdf = async (type, params) => {
  let url
  if (type === 'competition') url = `/training/export/pdf/competition/${params.competition_id}`
  else if (type === 'daily') url = `/training/export/pdf/daily?competition_id=${params.competition_id}&date=${params.date}`
  else if (type === 'team') url = `/training/export/pdf/team?competition_id=${params.competition_id}&team_label=${encodeURIComponent(params.team_label)}`
  else throw new Error(`Unknown training PDF type: ${type}`)

  const resp = await api.get(url, { responseType: 'blob' })
  const filename = `training-${type}-${Date.now()}.pdf`
  const objectUrl = URL.createObjectURL(resp.data)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
}
// Game & Practice Schedule (official FIBA layout) as .xlsx — same
// authenticated blob pattern as downloadTrainingPdf. `mainVenue`/`trainingVenue`
// are optional overrides for the document header; omitted (or blank) values
// are left out of the request so the backend falls back to its own
// inference (main venue from games) / "TBC" (training venue) defaults.
export const downloadTrainingScheduleXlsx = async (competitionId, lang = 'es', { mainVenue, trainingVenue } = {}) => {
  let resp
  try {
    const params = { competition_id: competitionId, lang }
    if (mainVenue) params.main_venue = mainVenue
    if (trainingVenue) params.training_venue = trainingVenue
    resp = await api.get('/training/export/schedule-xlsx', {
      params,
      responseType: 'blob',
    })
  } catch (err) {
    // With responseType blob the JSON error body arrives as a Blob and the
    // backend detail gets lost — recover it so callers can show the reason.
    const blob = err?.response?.data
    if (blob instanceof Blob) {
      try { err.detail = JSON.parse(await blob.text())?.detail } catch { /* keep generic message */ }
    }
    throw err
  }
  const objectUrl = URL.createObjectURL(resp.data)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = `game-practice-schedule-${Date.now()}.xlsx`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
}

// Games
export const getGames = (competitionId) => api.get('/games', { params: { competition_id: competitionId } }).then(r => r.data)
export const getGamesByDate = (competitionId, date) => api.get('/games/by-date', { params: { competition_id: competitionId, date } }).then(r => r.data)
export const getGameTeams = (competitionId) => api.get('/games/teams', { params: { competition_id: competitionId } }).then(r => r.data)
export const getGameDates = (competitionId) => api.get('/games/dates', { params: { competition_id: competitionId } }).then(r => r.data)
export const getGame = (id) => api.get(`/games/${id}`).then(r => r.data)
export const createGame = (data) => api.post('/games', data).then(r => r.data)
export const bulkCreateGames = (data) => api.post('/games/bulk', data).then(r => r.data)
export const updateGame = (id, data) => api.put(`/games/${id}`, data).then(r => r.data)
export const deleteGame = (id) => api.delete(`/games/${id}`).then(r => r.data)
export const syncGameResults = (competitionId) => api.post('/games/sync-results', null, { params: { competition_id: competitionId }, timeout: 60000 }).then(r => r.data)
export const importGamesExcel = (file, competitionId) => {
  const form = new FormData()
  form.append('file', file)
  form.append('competition_id', competitionId)
  return api.post('/games/import/excel', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 120000,
  }).then(r => r.data)
}

// Tournament crew: competition-level roster. On fee_type='tournament' it
// covers every game and training slot; per-game rows are only an override.
export const getCompetitionCrew = (competitionId) =>
  api.get('/games/crew/by-competition', { params: { competition_id: competitionId } }).then(r => r.data)
export const addCrewMember = (competitionId, personnelId, role = null, cities = null) =>
  api.post('/games/crew', {
    competition_id: competitionId,
    personnel_id: personnelId,
    ...(role ? { role } : {}),
    ...(Array.isArray(cities) && cities.length > 0 ? { cities } : {}),
  }).then(r => r.data)
// Sedes de un oficial del torneo: { cities: [] | null } = toda la competencia.
export const updateCrewMember = (assignmentId, data) =>
  api.patch(`/games/crew/${assignmentId}`, data).then(r => r.data)
export const removeCrewMember = (assignmentId) =>
  api.delete(`/games/crew/${assignmentId}`).then(r => r.data)
export const getTrainingCrew = (competitionId) =>
  api.get('/training/crew', { params: { competition_id: competitionId } }).then(r => r.data)

// Staffing plan — empleados FIBA designados a la competencia. No se nominan:
// van por su propia tabla, aparte del crew (ver migración 029).
// Viajes por año de cada empleado. No hay contador guardado: se derivan del
// staffing plan y del padrón de logística (ver employees.py).
export const getEmployeeTripCounts = (year) =>
  api.get('/employees/trip-counts', { params: year ? { year } : {} }).then(r => r.data)
export const getEmployeeTrips = (employeeId, year) =>
  api.get(`/employees/${employeeId}/trips`, { params: year ? { year } : {} }).then(r => r.data)

export const getStaffing = (competitionId) =>
  api.get('/staffing/by-competition', { params: { competition_id: competitionId } }).then(r => r.data)
export const getStaffingCandidates = (search = '') =>
  api.get('/staffing/candidates', { params: search ? { search } : {} }).then(r => r.data)
export const addStaffing = (payload) =>
  api.post('/staffing', payload).then(r => r.data)
export const updateStaffing = (id, payload) =>
  api.put(`/staffing/${id}`, payload).then(r => r.data)
export const removeStaffing = (id) =>
  api.delete(`/staffing/${id}`).then(r => r.data)

// Per-game TD/VGO/referee assignments (WCQ / BCLA / LSB)
export const getGameAssignments = (competitionId) =>
  api.get('/games/assignments/by-competition', { params: { competition_id: competitionId } }).then(r => r.data)
// Club country per team (referee neutrality on club competitions)
export const setTeamCountries = (competitionId, countries) =>
  api.post('/games/team-countries', { competition_id: competitionId, countries }).then(r => r.data)
export const setGameAssignment = (gameId, personnelId, role) =>
  api.post('/games/assignments', { game_id: gameId, personnel_id: personnelId, role }).then(r => r.data)
export const deleteGameAssignment = (assignmentId) =>
  api.delete(`/games/assignments/${assignmentId}`).then(r => r.data)
// overwriteTravel=true re-derives venue/location/arrival/departure per person
// and overwrites them on existing nominations (the "recalculate travel" button).
// role filters by personnel role (TD/VGO/REF/...) — only those people sync.
export const syncAssignmentsToNominations = (competitionId, overwriteTravel = false, role = null) =>
  api.post('/games/assignments/sync-nominations', null, {
    params: {
      competition_id: competitionId,
      ...(overwriteTravel ? { overwrite_travel: true } : {}),
      ...(role ? { role } : {}),
    },
  }).then(r => r.data)
// Flight-purchase check (per person per competition)
export const getCompetitionFlights = (competitionId) =>
  api.get('/games/flights/by-competition', { params: { competition_id: competitionId } }).then(r => r.data)
export const setFlightBooked = (competitionId, personnelId, flightBooked) =>
  api.post('/games/flights', { competition_id: competitionId, personnel_id: personnelId, flight_booked: flightBooked }).then(r => r.data)
export const generateAssignmentPDFs = (competitionId) =>
  api.post('/games/assignments/generate-pdfs', null, { params: { competition_id: competitionId }, timeout: 120000 }).then(r => r.data)

// Availability
export const getPersonnelAvailability = (personnelId) => api.get(`/availability/personnel/${personnelId}`).then(r => r.data)
export const getCompetitionAvailability = (competitionId, role = 'TD') => api.get(`/availability/competition/${competitionId}`, { params: { role } }).then(r => r.data)
export const createAvailability = (data) => api.post('/availability', data).then(r => r.data)
export const updateAvailability = (id, data) => api.put(`/availability/${id}`, data).then(r => r.data)
export const deleteAvailability = (id) => api.delete(`/availability/${id}`).then(r => r.data)

// Availability self-service links (admin side)
export const getAvailabilityLinks = () => api.get('/availability/links').then(r => r.data)
export const rotateAvailabilityLink = (role) => api.post(`/availability/links/${role}/rotate`).then(r => r.data)

// Availability self-service form (public, token-authenticated)
export const getPublicAvailabilityForm = (token) => api.get(`/public/availability/${token}`).then(r => r.data)
export const getPublicAvailabilityPerson = (token, personnelId) => api.get(`/public/availability/${token}/personnel/${personnelId}`).then(r => r.data)
export const submitPublicAvailability = (token, personnelId, data) => api.put(`/public/availability/${token}/personnel/${personnelId}`, data).then(r => r.data)

// Inventory: Assets
export const getAssets = (params) => api.get('/assets', { params }).then(r => r.data)
export const getAsset = (id) => api.get(`/assets/${id}`).then(r => r.data)
export const createAsset = (data) => api.post('/assets', data).then(r => r.data)
export const updateAsset = (id, data) => api.put(`/assets/${id}`, data).then(r => r.data)
export const retireAsset = (id) => api.delete(`/assets/${id}`).then(r => r.data)
export const getAssetQR = (id) => api.get(`/assets/${id}/qr`).then(r => r.data)
export const uploadAssetPhoto = (id, file) => {
  const fd = new FormData()
  fd.append('photo', file)
  return api.post(`/assets/${id}/photo`, fd, { headers: { 'Content-Type': 'multipart/form-data' } }).then(r => r.data)
}

// Inventory: Loans
export const getLoans = (params) => api.get('/loans', { params }).then(r => r.data)
export const createLoan = (data) => api.post('/loans', data).then(r => r.data)
export const returnLoan = (id) => api.put(`/loans/${id}/return`).then(r => r.data)
export const deleteLoan = (id) => api.delete(`/loans/${id}`).then(r => r.data)

// Letter templates
export const getTemplates = () => api.get('/templates').then(r => r.data)
// Returns { blob, isPdf } — the server falls back to .docx if LibreOffice is down.
// `staged` renders the pending upload instead of the active template.
// `nominationId`, when given, renders that real nomination's data through
// this template instead of the fictional sample (requires nominations:view
// on top of templates:view — see preview_template() in templates.py).
export const previewTemplate = async (key, staged = false, nominationId = null) => {
  const params = {}
  if (staged) params.staged = true
  if (nominationId) params.nomination_id = nominationId
  const resp = await api.get(`/templates/${key}/preview`, {
    params: Object.keys(params).length ? params : undefined,
    responseType: 'blob',
  })
  const type = resp.headers['content-type'] || ''
  return { blob: resp.data, isPdf: type.includes('pdf') }
}
export const uploadTemplate = (key, file) => {
  const fd = new FormData()
  fd.append('file', file)
  return api.post(`/templates/${key}/upload`, fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data)
}
// The .docx to open in Word. For a type with no file yet this returns the
// starter for its shape, so the user has the placeholders to design around.
export const downloadTemplateFile = async (key) => {
  const resp = await api.get(`/templates/${key}/file`, { responseType: 'blob' })
  return resp.data
}
export const createTemplateType = (data) => api.post('/templates', data).then(r => r.data)
export const deleteTemplateType = (key) => api.delete(`/templates/${key}`).then(r => r.data)
export const activateTemplate = (key) => api.post(`/templates/${key}/activate`).then(r => r.data)
export const discardStagedTemplate = (key) => api.delete(`/templates/${key}/staged`).then(r => r.data)
export const revertTemplate = (key) => api.delete(`/templates/${key}/custom`).then(r => r.data)
// Creates a new template type by copying the origin's active .docx — active
// immediately, no staging step (see duplicate_template() in templates.py).
export const duplicateTemplate = (sourceKey, data) =>
  api.post(`/templates/${sourceKey}/duplicate`, data).then(r => r.data)

// Link público por etiqueta de color (migración 064). Como el de Logística,
// la lectura también pide can_edit en el backend: el token es un secreto.
export const getAssetTagLink = (tag) => api.get(`/assets/tag-links/${tag}`).then(r => r.data)
export const rotateAssetTagLink = (tag) => api.post(`/assets/tag-links/${tag}/rotate`).then(r => r.data)
export const toggleAssetTagLink = (tag, enabled) => api.put(`/assets/tag-links/${tag}/toggle`, null, { params: { enabled } }).then(r => r.data)
export const getAssetTagLinkQr = async (tag) => {
  const resp = await api.get(`/assets/tag-links/${tag}/qr.png`, { responseType: 'blob' })
  return URL.createObjectURL(resp.data)
}

// Public asset (no auth)
export const getPublicAsset = (id) => api.get(`/public/asset/${id}`).then(r => r.data)
export const getPublicAssetTag = (token) => api.get(`/public/assets/tag/${token}`).then(r => r.data)

// Activity log (audit trail, superadmin only)
export const getActivityLog = (params) => api.get('/activity', { params }).then(r => r.data)

// Employees (internal staff for inventory loans)
export const getEmployees = (params) => api.get('/employees', { params }).then(r => r.data)
export const getEmployee = (id) => api.get(`/employees/${id}`).then(r => r.data)
export const createEmployee = (data) => api.post('/employees', data).then(r => r.data)
export const updateEmployee = (id, data) => api.put(`/employees/${id}`, data).then(r => r.data)
export const deleteEmployee = (id) => api.delete(`/employees/${id}`).then(r => r.data)

// ── Control de operación por partido (checklists de sede) ───────────────────
// Las plantillas son datos, no código: agregar un checklist de TD o de médico
// se hace desde la UI. Permiso `games`, igual que el crew (ver migración 038).
export const getChecklistTemplates = (includeInactive = false) =>
  api.get('/checklists/templates', { params: includeInactive ? { include_inactive: true } : {} }).then(r => r.data)
export const createChecklistTemplate = (data) => api.post('/checklists/templates', data).then(r => r.data)
export const updateChecklistTemplate = (id, data) => api.put(`/checklists/templates/${id}`, data).then(r => r.data)
export const deleteChecklistTemplate = (id) => api.delete(`/checklists/templates/${id}`).then(r => r.data)

// Resumen por competencia en una sola llamada: la página pinta N cards y no
// puede pedir una corrida por card.
export const getChecklistSummary = (competitionId) =>
  api.get('/checklists/summary', { params: { competition_id: competitionId } }).then(r => r.data)
export const getGameChecklists = (gameId) => api.get(`/checklists/games/${gameId}`).then(r => r.data)
export const startGameChecklist = (gameId, templateId) =>
  api.post(`/checklists/games/${gameId}`, { template_id: templateId }).then(r => r.data)
export const deleteGameChecklist = (runId) => api.delete(`/checklists/runs/${runId}`).then(r => r.data)
export const updateChecklistItem = (itemId, patch) =>
  api.patch(`/checklists/items/${itemId}`, patch).then(r => r.data)
export const submitGameChecklist = (runId, payload = {}) =>
  api.post(`/checklists/runs/${runId}/submit`, payload).then(r => r.data)
export const reopenGameChecklist = (runId) => api.post(`/checklists/runs/${runId}/reopen`).then(r => r.data)

// Link para que el oficial cargue el checklist desde la sede. OJO: este link
// ESCRIBE, a diferencia del de logística. Rotarlo invalida el ya compartido.
export const getChecklistLink = (competitionId) => api.get(`/checklists/link/${competitionId}`).then(r => r.data)
export const rotateChecklistLink = (competitionId) => api.post(`/checklists/link/${competitionId}/rotate`).then(r => r.data)
export const toggleChecklistLink = (competitionId, enabled) =>
  api.put(`/checklists/link/${competitionId}/toggle`, null, { params: { enabled } }).then(r => r.data)
export const getChecklistLinkQr = async (competitionId) => {
  const resp = await api.get(`/checklists/link/${competitionId}/qr.png`, { responseType: 'blob' })
  return URL.createObjectURL(resp.data)
}

// Vista pública del checklist (sin auth, token en la URL)
export const getPublicChecklists = (token, date) =>
  api.get(`/public/checklists/${token}`, { params: date ? { date } : {} }).then(r => r.data)
export const getPublicChecklistGame = (token, gameId, role) =>
  api.get(`/public/checklists/${token}/games/${gameId}`, { params: role ? { role } : {} }).then(r => r.data)
export const startPublicChecklist = (token, gameId, payload) =>
  api.post(`/public/checklists/${token}/games/${gameId}`, payload).then(r => r.data)
export const updatePublicChecklistItem = (token, itemId, patch) =>
  api.patch(`/public/checklists/${token}/items/${itemId}`, patch).then(r => r.data)
export const submitPublicChecklist = (token, runId, payload = {}) =>
  api.post(`/public/checklists/${token}/runs/${runId}/submit`, payload).then(r => r.data)

// Muro (feed) — ver api/_lib/routers/feed.py. Publicar va en multipart para
// mandar la foto junto con el texto en un solo request.
export const getFeedMe = () => api.get('/feed/me').then(r => r.data)
export const getFeedPosts = (params) => api.get('/feed/posts', { params }).then(r => r.data)
export const createFeedPost = ({ body, category, link_url, poll_options, competition_id, is_official, image }) => {
  const fd = new FormData()
  fd.append('body', body)
  fd.append('category', category || 'general')
  if (link_url) fd.append('link_url', link_url)
  if (poll_options && poll_options.length) fd.append('poll_options', JSON.stringify(poll_options))
  if (competition_id) fd.append('competition_id', competition_id)
  if (is_official) fd.append('is_official', 'true')
  if (image) fd.append('image', image)
  return api.post('/feed/posts', fd, { headers: { 'Content-Type': 'multipart/form-data' } }).then(r => r.data)
}
export const updateFeedPost = (id, data) => api.patch(`/feed/posts/${id}`, data).then(r => r.data)
export const deleteFeedPost = (id) => api.delete(`/feed/posts/${id}`).then(r => r.data)
export const pinFeedPost = (id, pinned) => api.post(`/feed/posts/${id}/pin`, { pinned }).then(r => r.data)
export const reactFeedPost = (id, emoji) => api.put(`/feed/posts/${id}/reaction`, { emoji }).then(r => r.data)
export const getFeedComments = (id) => api.get(`/feed/posts/${id}/comments`).then(r => r.data)
export const addFeedComment = (id, body) => api.post(`/feed/posts/${id}/comments`, { body }).then(r => r.data)
export const deleteFeedComment = (commentId) => api.delete(`/feed/comments/${commentId}`).then(r => r.data)
export const voteFeedPoll = (id, option_index) => api.post(`/feed/posts/${id}/vote`, { option_index }).then(r => r.data)
export const getFeedSidebar = () => api.get('/feed/sidebar').then(r => r.data)

// ─── Notifications ───
// Campana del topbar (api/_lib/routers/notifications.py, bajo /me: solo las
// del usuario logueado). "pending" son contadores en vivo, no filas.
export const getNotifications = ({ unread, limit = 20, offset = 0 } = {}) =>
  api.get('/me/notifications', {
    params: { ...(unread != null ? { unread: unread ? 1 : 0 } : {}), limit, offset },
  }).then(r => r.data)
export const getPendingInbox = () => api.get('/me/notifications/pending').then(r => r.data)
export const markNotificationRead = (id) => api.post(`/me/notifications/${id}/read`).then(r => r.data)
export const markAllNotificationsRead = () => api.post('/me/notifications/read-all').then(r => r.data)
