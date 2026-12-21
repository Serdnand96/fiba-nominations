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
