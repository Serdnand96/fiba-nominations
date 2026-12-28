import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  getAssets, createAsset, updateAsset, retireAsset,
} from '../api/client'
import { useLanguage } from '../i18n/LanguageContext'
import { useToast } from '../components/ui/Toast'
import { useAuth } from '../contexts/AuthContext'
import { camel } from '../lib/utils'
import { assetName, assetCategory, assetLabel, filterAssetsBySearch, ASSET_TAGS, TAG_DOT, tagLabel } from '../lib/assets'
import { Icon } from '../lib/icons'
import TagSharePanel from './assets/TagSharePanel'

// La galería es la vista por defecto: el inventario es sobre todo físico y la
// foto dice más que el nombre. La tabla queda para comparar series y estados.
const VIEW_KEY = 'fiba_assets_view'

// dark-aware: en claro los text-*-400 sobre card blanca daban ~1.5-2.5:1 (bajo
// AA). Claro usa -100/-700; oscuro conserva el look original.
const STATUS_BADGES = {
  available:   'bg-emerald-100 text-emerald-700 border border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-400',
  in_use:      'bg-blue-100 text-blue-700 border border-blue-500/40 dark:bg-blue-500/20 dark:text-blue-400',
  maintenance: 'bg-yellow-100 text-yellow-800 border border-yellow-500/40 dark:bg-yellow-500/20 dark:text-yellow-400',
  retired:     'bg-gray-100 text-ink-600 border border-gray-500/40 dark:bg-gray-500/20 dark:text-gray-400',
}

const EMPTY_FORM = {
  name: '', serial_number: '', category: '', brand: '', model: '',
  status: 'available', location: '', purchase_date: '', notes: '',
  name_en: '', category_en: '', notes_en: '', tag: '',
}

export default function Assets() {
  const { t, lang } = useLanguage()
  const { push } = useToast()
  const { hasEdit } = useAuth()
  const canEdit = hasEdit('assets')

  const [assets, setAssets] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [tagFilter, setTagFilter] = useState('')
  const [sharingTag, setSharingTag] = useState(null)
  const [view, setView] = useState(() => localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'gallery')
  function switchView(v) { setView(v); localStorage.setItem(VIEW_KEY, v) }

  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)

  useEffect(() => { load() }, [])

  async function load() {
    setLoading(true)
    try {
      setAssets(await getAssets())
    } catch (e) { console.error(e) }
    setLoading(false)
  }

  const filtered = useMemo(() => {
    const base = assets.filter(a => {
      if (statusFilter && a.status !== statusFilter) return false
      if (categoryFilter && assetCategory(a, lang) !== categoryFilter) return false
      if (tagFilter && a.tag !== tagFilter) return false
      return true
    })
    return filterAssetsBySearch(base, search)
  }, [assets, search, statusFilter, categoryFilter, tagFilter, lang])

  // Las opciones salen del idioma activo: cambiar de idioma limpia el filtro
  // elegido porque el texto ya no coincide con ninguna opción.
  const categoryOptions = useMemo(() =>
    [...new Set(assets.map(a => assetCategory(a, lang)).filter(Boolean))].sort(),
    [assets, lang])
  useEffect(() => { setCategoryFilter('') }, [lang])

  const stats = useMemo(() => ({
    total: assets.length,
    available: assets.filter(a => a.status === 'available').length,
    in_use: assets.filter(a => a.status === 'in_use').length,
    maintenance: assets.filter(a => a.status === 'maintenance').length,
  }), [assets])

  function openNew() {
    setEditing(null)
    setForm(EMPTY_FORM)
    setShowForm(true)
  }

  function openEdit(asset) {
    setEditing(asset)
    setForm({
      name: asset.name || '',
      serial_number: asset.serial_number || '',
      category: asset.category || '',
      brand: asset.brand || '',
      model: asset.model || '',
      status: asset.status || 'available',
      location: asset.location || '',
      purchase_date: asset.purchase_date || '',
      notes: asset.notes || '',
      name_en: asset.name_en || '',
      category_en: asset.category_en || '',
      notes_en: asset.notes_en || '',
      tag: asset.tag || '',
    })
    setShowForm(true)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setSaving(true)
    try {
      const payload = { ...form }
      // Don't send empty strings for optional fields
      Object.keys(payload).forEach(k => {
        if (payload[k] === '') payload[k] = null
      })
      if (editing) {
        await updateAsset(editing.id, payload)
      } else {
        await createAsset(payload)
      }
      setShowForm(false)
      await load()
    } catch (err) {
      push({ type: 'error', title: err.response?.data?.detail || err.message })
    }
    setSaving(false)
  }

  async function handleRetire(asset) {
    if (!confirm(`${t('assets.confirmRetire')} "${assetName(asset, lang)}"?`)) return
    try {
      await retireAsset(asset.id)
      await load()
    } catch (err) {
      push({ type: 'error', title: err.response?.data?.detail || err.message })
    }
  }

  if (loading) return <div className="text-fiba-muted text-sm">{t('common.loading')}</div>

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold text-ink-900 dark:text-white">{t('assets.title')}</h2>
        {canEdit && (
          <button onClick={openNew} className="btn-fiba">{t('assets.newAsset')}</button>
        )}
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        {[
          { label: t('assets.total'), value: stats.total },
          { label: t('assets.available'), value: stats.available, color: 'text-emerald-400' },
          { label: t('assets.inUse'), value: stats.in_use, color: 'text-blue-400' },
          { label: t('assets.maintenance'), value: stats.maintenance, color: 'text-yellow-400' },
        ].map(s => (
          <div key={s.label} className="fiba-stat">
            <p className="text-xs text-fiba-muted">{s.label}</p>
            <p className={`text-2xl font-bold ${s.color || 'text-ink-900 dark:text-white'}`}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 mb-4">
        <input type="text" placeholder={t('assets.searchPlaceholder')} value={search}
          onChange={e => setSearch(e.target.value)}
          className="fiba-input w-full md:w-80" />
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
          className="fiba-select !w-auto min-w-[160px] flex-shrink-0">
          <option value="">{t('assets.allStatuses')}</option>
          <option value="available">{t('assets.available')}</option>
          <option value="in_use">{t('assets.inUse')}</option>
          <option value="maintenance">{t('assets.maintenance')}</option>
          <option value="retired">{t('assets.retired')}</option>
        </select>
        <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}
          className="fiba-select !w-auto min-w-[160px] flex-shrink-0">
          <option value="">{t('assets.allCategories')}</option>
          {categoryOptions.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={tagFilter} onChange={e => setTagFilter(e.target.value)}
          className="fiba-select !w-auto min-w-[160px] flex-shrink-0">
          <option value="">{t('assets.allTags')}</option>
          {ASSET_TAGS.map(c => <option key={c} value={c}>{tagLabel(t, c)}</option>)}
        </select>
        {canEdit && tagFilter && (
          <button type="button" onClick={() => setSharingTag(tagFilter)}
            className="btn-fiba-ghost inline-flex items-center gap-1.5 text-sm px-3 flex-shrink-0">
            <Icon.Link className="w-4 h-4" />{t('assets.share')}
          </button>
        )}
        <div className="ml-auto flex items-center gap-3">
          <span className="text-xs text-fiba-muted">
            {filtered.length === 1 ? t('assets.countOne') : t('assets.count', { n: filtered.length })}
          </span>
          <div role="group" aria-label={t('assets.viewMode')} className="inline-flex rounded-lg border border-fiba-border overflow-hidden">
            <ViewButton active={view === 'gallery'} onClick={() => switchView('gallery')} label={t('assets.viewGallery')} icon={<Icon.LayoutGrid />} />
            <ViewButton active={view === 'table'} onClick={() => switchView('table')} label={t('assets.viewTable')} icon={<Icon.ListView />} />
          </div>
        </div>
      </div>

      {/* Gallery */}
      {view === 'gallery' && (
        filtered.length === 0 ? (
          <div className="rounded-xl border border-fiba-border px-4 py-12 text-center text-fiba-muted text-sm">{t('assets.noAssets')}</div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
            {filtered.map(a => (
              <AssetCard key={a.id} asset={a} lang={lang} t={t} canEdit={canEdit}
                onEdit={() => openEdit(a)} onRetire={() => handleRetire(a)} />
            ))}
          </div>
        )
      )}

      {/* Table */}
      {view === 'table' && (
      <div className="rounded-xl border border-fiba-border overflow-hidden">
        <div className="overflow-x-auto">
        <table className="fiba-table">
          <thead>
            <tr>
              <th>{t('assets.name')}</th>
              <th>{t('assets.serial')}</th>
              <th>{t('assets.category')}</th>
              <th>{t('assets.location')}</th>
              <th>{t('assets.status')}</th>
              <th>{t('assets.assignedTo')}</th>
              <th>{t('assets.action')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(a => (
              <tr key={a.id}>
                <td className="px-4 py-3">
                  <TagDot tag={a.tag} t={t} />
                  <Link to={`/inventory/${a.id}`} className="text-fiba-accent hover:underline">{assetName(a, lang)}</Link>
                  {a.brand && <div className="text-[11px] text-fiba-muted">{a.brand} {a.model || ''}</div>}
                  {assetLabel(a) && <div className="text-[11px] text-fiba-muted font-mono">#{assetLabel(a)}</div>}
                </td>
                <td className="px-4 py-3 font-mono text-xs text-fiba-muted">{a.serial_number || '-'}</td>
                <td className="px-4 py-3">{assetCategory(a, lang) || '-'}</td>
                <td className="px-4 py-3">{a.location || '-'}</td>
                <td className="px-4 py-3">
                  <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${STATUS_BADGES[a.status]}`}>
                    {t(`assets.${camel(a.status)}`)}
                  </span>
                </td>
                <td className="px-4 py-3 text-sm">{a.assigned_to || '-'}</td>
                <td className="px-4 py-3">
                  <div className="flex gap-2 text-sm">
                    <Link to={`/inventory/${a.id}`} className="text-fiba-accent hover:underline">{t('assets.view')}</Link>
                    {canEdit && (
                      <>
                        <button onClick={() => openEdit(a)} className="text-fiba-muted hover:text-fiba-accent hover:underline">{t('assets.edit')}</button>
                        {a.status !== 'retired' && (
                          <button onClick={() => handleRetire(a)} className="text-red-400 hover:underline">{t('assets.retire')}</button>
                        )}
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-fiba-muted">{t('assets.noAssets')}</td></tr>
            )}
          </tbody>
        </table>
        </div>
      </div>
      )}

      {/* Modal */}
      {showForm && (
        <div className="fiba-modal-overlay">
          <div className="fiba-modal max-w-2xl p-6">
            <h3 className="text-lg font-bold text-ink-900 dark:text-white mb-4">
              {editing ? t('assets.editAsset') : t('assets.newAsset')}
            </h3>
            <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="fiba-label">{t('assets.name')} *</label>
                <input required value={form.name}
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  className="fiba-input" />
              </div>
              <div>
                <label className="fiba-label">{t('assets.serial')}</label>
                <input value={form.serial_number}
                  onChange={e => setForm(f => ({ ...f, serial_number: e.target.value }))}
                  className="fiba-input" />
              </div>
              <div>
                <label className="fiba-label">{t('assets.category')}</label>
                <input placeholder={lang === 'es' ? 'Ej.: laptop, cámara, equipo audiovisual' : 'e.g. laptop, camera, AV equipment'} value={form.category}
                  onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
                  className="fiba-input" />
              </div>
              <div>
                <label className="fiba-label">{t('assets.brand')}</label>
                <input value={form.brand}
                  onChange={e => setForm(f => ({ ...f, brand: e.target.value }))}
                  className="fiba-input" />
              </div>
              <div>
                <label className="fiba-label">{t('assets.model')}</label>
                <input value={form.model}
                  onChange={e => setForm(f => ({ ...f, model: e.target.value }))}
                  className="fiba-input" />
              </div>
              <div>
                <label className="fiba-label">{t('assets.status')}</label>
                <select value={form.status}
                  onChange={e => setForm(f => ({ ...f, status: e.target.value }))}
                  className="fiba-select">
                  <option value="available">{t('assets.available')}</option>
                  <option value="in_use">{t('assets.inUse')}</option>
                  <option value="maintenance">{t('assets.maintenance')}</option>
                  <option value="retired">{t('assets.retired')}</option>
                </select>
              </div>
              <div>
                <label className="fiba-label">{t('assets.tag')}</label>
                <select value={form.tag}
                  onChange={e => setForm(f => ({ ...f, tag: e.target.value }))}
                  className="fiba-select">
                  <option value="">{t('assets.noTag')}</option>
                  {ASSET_TAGS.map(c => <option key={c} value={c}>{tagLabel(t, c)}</option>)}
                </select>
              </div>
              <div>
                <label className="fiba-label">{t('assets.location')}</label>
                <input value={form.location}
                  onChange={e => setForm(f => ({ ...f, location: e.target.value }))}
                  className="fiba-input" />
              </div>
              <div>
                <label className="fiba-label">{t('assets.purchaseDate')}</label>
                <input type="date" value={form.purchase_date}
                  onChange={e => setForm(f => ({ ...f, purchase_date: e.target.value }))}
                  className="fiba-input" />
              </div>
              <div className="col-span-2">
                <label className="fiba-label">{t('assets.notes')}</label>
                <textarea rows={3} value={form.notes}
                  onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                  className="fiba-input" />
              </div>

              {/* Versión en inglés: opcional, se muestra cuando la app está en inglés */}
              <fieldset className="col-span-2 rounded-lg border border-fiba-border p-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <legend className="px-1 text-xs font-medium text-fiba-muted">{t('assets.inEnglish')}</legend>
                <p className="col-span-2 text-xs text-fiba-muted -mt-1">{t('assets.inEnglishHint')}</p>
                <div>
                  <label className="fiba-label">{t('assets.nameEn')}</label>
                  <input value={form.name_en}
                    onChange={e => setForm(f => ({ ...f, name_en: e.target.value }))}
                    className="fiba-input" />
                </div>
                <div>
                  <label className="fiba-label">{t('assets.categoryEn')}</label>
                  <input value={form.category_en}
                    onChange={e => setForm(f => ({ ...f, category_en: e.target.value }))}
                    className="fiba-input" />
                </div>
                <div className="col-span-2">
                  <label className="fiba-label">{t('assets.notesEn')}</label>
                  <textarea rows={2} value={form.notes_en}
                    onChange={e => setForm(f => ({ ...f, notes_en: e.target.value }))}
                    className="fiba-input" />
                </div>
              </fieldset>
              <div className="col-span-2 flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setShowForm(false)}
                  className="px-4 py-2 text-sm text-fiba-muted hover:text-ink-900 dark:text-white">
                  {t('common.cancel')}
                </button>
                <button type="submit" disabled={saving} className="btn-fiba disabled:opacity-50">
                  {saving ? t('common.saving') : (editing ? t('common.save') : t('common.create'))}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {sharingTag && <TagSharePanel tag={sharingTag} onClose={() => setSharingTag(null)} />}
    </div>
  )
}

function ViewButton({ active, onClick, label, icon }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} title={label} aria-label={label}
      className={`p-2 transition-colors ${active
        ? 'bg-fiba-accent text-white'
        : 'bg-fiba-card text-fiba-muted hover:text-ink-900 dark:hover:text-white'}`}>
      {icon}
    </button>
  )
}

// Punto de color de la etiqueta; el nombre va en title y para lectores de pantalla.
export function TagDot({ tag, t, className = '' }) {
  if (!tag || !TAG_DOT[tag]) return null
  const label = tagLabel(t, tag)
  return (
    <span className={`inline-block w-2.5 h-2.5 rounded-full border align-middle mr-1.5 ${TAG_DOT[tag]} ${className}`}
      title={label} role="img" aria-label={label} />
  )
}

function AssetCard({ asset, lang, t, canEdit, onEdit, onRetire }) {
  const name = assetName(asset, lang)
  const category = assetCategory(asset, lang)
  const label = assetLabel(asset)
  return (
    <div className="fiba-card overflow-hidden flex flex-col">
      <Link to={`/inventory/${asset.id}`} className="block bg-fiba-surface aspect-square overflow-hidden">
        {asset.photo_url ? (
          <img src={asset.photo_url} alt={name} loading="lazy"
            className="w-full h-full object-cover transition-transform duration-200 hover:scale-[1.03]" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-fiba-muted">
            <Icon.Photo className="w-8 h-8" />
          </div>
        )}
      </Link>
      <div className="p-3 flex flex-col gap-1.5 flex-1">
        <div className="flex items-start justify-between gap-2">
          <Link to={`/inventory/${asset.id}`} className="font-semibold text-sm text-ink-900 dark:text-white hover:text-fiba-accent leading-snug line-clamp-2">
            <TagDot tag={asset.tag} t={t} />{name}
          </Link>
          <span className={`shrink-0 inline-block px-1.5 py-0.5 rounded text-[10px] font-medium ${STATUS_BADGES[asset.status]}`}>
            {t(`assets.${camel(asset.status)}`)}
          </span>
        </div>
        {category && <p className="text-xs text-fiba-muted truncate">{category}</p>}
        {(asset.location || label) && (
          <p className="text-xs text-ink-700 dark:text-gray-300 truncate">
            {label && <span className="font-mono text-fiba-muted mr-1.5">#{label}</span>}
            {asset.location}
          </p>
        )}
        {asset.assigned_to && (
          <p className="text-xs text-blue-600 dark:text-blue-400 truncate">{t('assets.assignedTo')}: {asset.assigned_to}</p>
        )}
        {canEdit && (
          <div className="mt-auto pt-2 flex gap-3 text-xs">
            <button onClick={onEdit} className="text-fiba-muted hover:text-fiba-accent hover:underline">{t('assets.edit')}</button>
            {asset.status !== 'retired' && (
              <button onClick={onRetire} className="text-red-400 hover:underline">{t('assets.retire')}</button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
