import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { getPublicAssetTag } from '../api/client'
import { useLanguage } from '../i18n/LanguageContext'
import { assetName, assetCategory, TAG_DOT, tagLabel } from '../lib/assets'
import { Icon } from '../lib/icons'
import { PublicShell, PublicUnavailable } from '../components/layout/PublicShell'

// Lista pública de una etiqueta de color: /inventario/<token>
// (public_assets.py). La abre gente sin cuenta, casi siempre desde el
// celular, para reconocer qué cajas y muebles van juntos: por eso la foto
// manda y el número de etiqueta (el que está pegado en el artículo) va
// resaltado. El backend ya manda solo foto, número, nombre y categoría.

export default function PublicAssetTag() {
  const { token } = useParams()
  const { t, lang } = useLanguage()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  // 'gone' = el link no existe o está apagado (404); 'error' = cualquier
  // otra falla (sin red, 429 con varios detrás de la misma IP, 500).
  const [failed, setFailed] = useState(null)
  const [zoom, setZoom] = useState(null)
  const dialogRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    getPublicAssetTag(token)
      .then(d => { if (!cancelled) setData(d) })
      .catch(err => { if (!cancelled) setFailed(err?.response?.status === 404 ? 'gone' : 'error') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [token])

  useEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return
    if (zoom && !dlg.open) dlg.showModal()
    if (!zoom && dlg.open) dlg.close()
  }, [zoom])

  // Agrupado por categoría en el idioma de la página; el backend ya ordena
  // por categoría y número, así que el orden de llegada se respeta.
  const groups = useMemo(() => {
    const out = new Map()
    for (const item of data?.items || []) {
      const key = assetCategory(item, lang) || ''
      if (!out.has(key)) out.set(key, [])
      out.get(key).push(item)
    }
    return [...out.entries()]
  }, [data, lang])

  const title = t('assets.publicTitle')

  if (loading) return (
    <PublicShell width="max-w-5xl" title={title}>
      <div className="flex justify-center py-20 text-sm text-fiba-muted">{t('common.loading')}</div>
    </PublicShell>
  )

  if (failed === 'error') return (
    <PublicUnavailable title={t('assets.publicLoadError')} message={t('assets.publicLoadErrorHint')} />
  )
  if (failed || !data) return (
    <PublicUnavailable title={t('assets.publicUnavailable')} message={t('assets.publicUnavailableHint')} />
  )

  const label = tagLabel(t, data.tag)
  const heading = t('assets.publicTagHeading', { tag: lang === 'es' ? label.toLowerCase() : label })
  const count = data.items.length === 1
    ? t('assets.publicTagCountOne')
    : t('assets.publicTagCount', { n: data.items.length })

  return (
    <PublicShell width="max-w-5xl" title={title}>
      <main className="max-w-5xl mx-auto px-4 py-6">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-ink-900 flex items-center gap-2 text-balance">
            <span className={`inline-block w-4 h-4 rounded-full border ${TAG_DOT[data.tag] || ''}`} aria-hidden="true" />
            {heading}
          </h1>
          <p className="text-sm text-ink-600 mt-1">{count}. {t('assets.publicTagHint')}</p>
        </div>

        {data.items.length === 0 && (
          <div className="rounded-xl border border-ink-200 bg-white px-4 py-12 text-center text-sm text-ink-600">
            {t('assets.publicTagEmpty')}
          </div>
        )}

        <div className="space-y-8">
          {groups.map(([category, items]) => (
            <section key={category || '-'}>
              {category && (
                <h2 className="text-base font-semibold text-ink-900 mb-3">
                  {category} <span className="text-ink-500 font-normal text-sm">{items.length}</span>
                </h2>
              )}
              <ul className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                {items.map((item, i) => {
                  const name = assetName(item, lang)
                  return (
                    <li key={`${item.label}-${i}`} className="bg-white rounded-lg border border-ink-200 overflow-hidden flex flex-col">
                      {item.photo_url ? (
                        <button type="button" onClick={() => setZoom({ src: item.photo_url, alt: name })}
                          className="block w-full aspect-[3/4] bg-ink-100 cursor-zoom-in focus-visible:outline focus-visible:outline-2 focus-visible:outline-basketball-500">
                          <img src={item.photo_url} alt={name} loading="lazy" className="w-full h-full object-cover" />
                        </button>
                      ) : (
                        <div className="w-full aspect-[3/4] bg-ink-100 flex items-center justify-center text-ink-400">
                          <Icon.Photo className="w-8 h-8" />
                        </div>
                      )}
                      <div className="p-2.5 flex items-start gap-2">
                        {item.label && (
                          <span className="shrink-0 rounded bg-yellow-300 text-ink-900 px-1.5 text-xs font-semibold tabular-nums">
                            {item.label}
                          </span>
                        )}
                        <span className="text-sm text-ink-900 leading-snug">{name}</span>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      </main>

      {/* Tocar la foto o el fondo la cierra; Esc también (nativo del dialog). */}
      <dialog ref={dialogRef} aria-label={t('assets.publicPhotoDialog')}
        onClose={() => setZoom(null)} onClick={() => setZoom(null)}
        className="bg-transparent p-0 max-w-[94vw] max-h-[94vh] overflow-visible backdrop:bg-black/85">
        <button type="button" onClick={() => setZoom(null)}
          className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-white/90 text-ink-900 px-3 py-1.5 text-sm font-medium shadow focus-visible:outline focus-visible:outline-2 focus-visible:outline-basketball-500">
          <Icon.X className="w-4 h-4" />{t('assets.publicClose')}
        </button>
        {zoom && (
          <img src={zoom.src} alt={zoom.alt} className="block max-w-[94vw] max-h-[90vh] object-contain cursor-zoom-out" />
        )}
      </dialog>
    </PublicShell>
  )
}
