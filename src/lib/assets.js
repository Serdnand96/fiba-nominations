// Textos de un activo en el idioma de la app.
//
// `name`, `category` y `notes` de `assets` son el español; `name_en`,
// `category_en` y `notes_en` la versión en inglés (migración 062). En inglés
// se muestra la traducción si existe y si no el español: un activo cargado
// solo en un idioma se ve igual en los dos.

export function assetText(asset, field, lang) {
  if (!asset) return ''
  const en = asset[`${field}_en`]
  if (lang === 'en' && en) return en
  return asset[field] || ''
}

export const assetName = (asset, lang) => assetText(asset, 'name', lang)
export const assetCategory = (asset, lang) => assetText(asset, 'category', lang)
export const assetNotes = (asset, lang) => assetText(asset, 'notes', lang)

// ── Etiqueta de color ───────────────────────────────────────────────────────
//
// Conjunto cerrado, el mismo del CHECK de la migración 063 y de `AssetTag` en
// schemas.py. El nombre visible sale de i18n (`assets.tagYellow`, …).

export const ASSET_TAGS = ['yellow', 'red', 'green', 'blue', 'orange', 'purple']

// Clases del punto de color. Relleno sólido con borde más oscuro para que se
// lea igual sobre card clara y oscura.
export const TAG_DOT = {
  yellow: 'bg-yellow-400 border-yellow-600',
  red:    'bg-red-500 border-red-700',
  green:  'bg-emerald-500 border-emerald-700',
  blue:   'bg-blue-500 border-blue-700',
  orange: 'bg-orange-500 border-orange-700',
  purple: 'bg-purple-500 border-purple-700',
}

export const tagLabel = (t, tag) => tag ? t(`assets.tag${tag[0].toUpperCase()}${tag.slice(1)}`) : ''

// ── Búsqueda ────────────────────────────────────────────────────────────────
//
// La etiqueta de la bodega ("Etiqueta 353.") y el QR de la mudanza
// ("QR bodega 43MXUCYAX2.") viven en las notas, no en una columna. Un número
// suelto busca la etiqueta exacta (o el n.º de serie exacto) antes que el
// texto, para que escribir lo que está pegado en la caja traiga esa caja y no
// todo lo que contenga esos dígitos. Si ningún activo tiene esa etiqueta, cae
// a la búsqueda por texto, que mira nombre, serie, marca y notas. El backend
// aplica la misma regla en `assets.py` (`matches_search`).

const LABEL_RE = /\bEtiqueta (\d+)\./
const QR_RE = /\bQR bodega ([A-Z0-9]+)\./

export function assetLabel(asset) {
  const m = LABEL_RE.exec(asset?.notes || '')
  return m ? m[1] : ''
}

export function assetWarehouseQr(asset) {
  const m = QR_RE.exec(asset?.notes || '')
  return m ? m[1] : ''
}

function textMatches(asset, q) {
  return ['name', 'name_en', 'serial_number', 'brand', 'model', 'notes', 'notes_en']
    .some(f => (asset[f] || '').toLowerCase().includes(q))
}

export function filterAssetsBySearch(assets, search) {
  const raw = (search || '').trim()
  if (!raw) return assets
  const q = raw.toLowerCase()
  const numeric = /^#?\d+$/.test(raw) ? raw.replace(/^#/, '') : null
  if (numeric) {
    const exact = assets.filter(a => assetLabel(a) === numeric || (a.serial_number || '') === numeric)
    if (exact.length) return exact
  }
  const code = /^[A-Z0-9]{6,}$/i.test(raw) ? raw.toUpperCase() : null
  if (code) {
    const exact = assets.filter(a => assetWarehouseQr(a) === code || (a.serial_number || '').toUpperCase() === code)
    if (exact.length) return exact
  }
  return assets.filter(a => textMatches(a, q))
}
