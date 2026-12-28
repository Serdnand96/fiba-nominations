import { useEffect, useState } from 'react'
import { useLanguage } from '../../i18n/LanguageContext'
import {
  getAssetTagLink, rotateAssetTagLink, toggleAssetTagLink, getAssetTagLinkQr,
} from '../../api/client'
import { TAG_DOT, tagLabel } from '../../lib/assets'
import { Icon } from '../../lib/icons'

// Panel para compartir lo que lleva una etiqueta de color con gente sin cuenta
// (la mudanza, la oficina nueva). Un link secreto por color, mismo modelo que
// el panel de Logística (src/pages/logistics/SharePanel.jsx). Qué se publica lo
// decide public_assets.py: foto, número de etiqueta, nombre y categoría.

export default function TagSharePanel({ tag, onClose }) {
  const { t, lang } = useLanguage()
  const [link, setLink] = useState(null)
  const [qrUrl, setQrUrl] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [copied, setCopied] = useState(false)

  const errorText = (err, fallback) => {
    const detail = err?.response?.data?.detail
    return typeof detail === 'string' ? detail : fallback
  }

  useEffect(() => {
    let cancelled = false
    let createdUrl = null
    setLoading(true)
    getAssetTagLink(tag)
      .then(async (l) => {
        if (cancelled) return
        setLink(l)
        try {
          createdUrl = await getAssetTagLinkQr(tag)
          if (!cancelled) setQrUrl(createdUrl)
          else URL.revokeObjectURL(createdUrl)
        } catch { /* el QR es un extra: sin él el link sigue sirviendo */ }
      })
      .catch(err => { if (!cancelled) setError(errorText(err, t('assets.shareLoadError'))) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true; if (createdUrl) URL.revokeObjectURL(createdUrl) }
  }, [tag])

  async function refreshQr() {
    // Sacar el QR viejo antes de pedir el nuevo: si la descarga falla, no
    // queda a la vista el QR de un link que ya no sirve.
    setQrUrl(prev => { if (prev) URL.revokeObjectURL(prev); return null })
    try {
      const next = await getAssetTagLinkQr(tag)
      setQrUrl(prev => { if (prev) URL.revokeObjectURL(prev); return next })
    } catch { /* no-op */ }
  }

  async function handleCopy() {
    if (!link?.url) return
    try {
      await navigator.clipboard.writeText(link.url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError(t('assets.shareClipboard'))
    }
  }

  async function handleRotate() {
    if (!confirm(t('assets.shareRotateConfirm'))) return
    try {
      setLink(await rotateAssetTagLink(tag))
      setError(null)
      await refreshQr()
    } catch (err) { setError(errorText(err, t('assets.shareSaveError'))) }
  }

  async function handleToggle() {
    try {
      setLink(await toggleAssetTagLink(tag, !link.enabled))
      setError(null)
    } catch (err) { setError(errorText(err, t('assets.shareSaveError'))) }
  }

  const name = tagLabel(t, tag).toLowerCase()

  return (
    <div className="fiba-modal-overlay">
      <div className="fiba-modal max-w-lg p-6" role="dialog" aria-modal="true" aria-labelledby="tag-share-title">
        <div className="flex items-start justify-between gap-3 mb-4">
          <h3 id="tag-share-title" className="text-lg font-bold text-ink-900 dark:text-white flex items-center gap-2">
            <span className={`inline-block w-3 h-3 rounded-full border ${TAG_DOT[tag] || ''}`} aria-hidden="true" />
            {t('assets.shareTitle', { tag: name })}
          </h3>
          <button onClick={onClose} aria-label={t('assets.publicClose')} className="text-fiba-muted hover:text-ink-700 dark:hover:text-white">
            <Icon.X className="w-5 h-5" />
          </button>
        </div>

        {loading && <div className="py-8 text-center text-sm text-fiba-muted">{t('common.loading')}</div>}

        {error && (
          <div className="mb-3 rounded-lg bg-red-500/10 border border-red-500/20 px-3 py-2 text-xs text-red-600 dark:text-red-400">{error}</div>
        )}

        {link && (
          <div className="space-y-4">
            <div>
              <label htmlFor="tag-share-url" className="fiba-label">{t('assets.shareLink')}</label>
              <div className="flex gap-2">
                <input id="tag-share-url" readOnly value={link.url} onFocus={e => e.target.select()} className="fiba-input font-mono text-xs" />
                <button onClick={handleCopy} className="btn-fiba whitespace-nowrap text-xs px-3">
                  {copied ? t('assets.shareCopied') : t('assets.shareCopy')}
                </button>
              </div>
            </div>

            <div className="flex items-start gap-4">
              {qrUrl && <img src={qrUrl} alt="QR" className="w-32 h-32 rounded-lg bg-white p-2 shrink-0" />}
              <div className="text-xs text-fiba-muted space-y-2">
                <p>{t('assets.shareWho')}</p>
                <p>{t('assets.shareLive')}</p>
                {qrUrl && (
                  <a href={qrUrl} download={`inventario-${tag}-qr.png`} className="text-fiba-accent hover:underline inline-block">
                    {t('assets.shareDownloadQr')}
                  </a>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-fiba-border px-3 py-2">
              <div>
                <div className="text-sm font-medium text-ink-900 dark:text-white">
                  {link.enabled ? t('assets.shareActive') : t('assets.shareDisabled')}
                </div>
                <div className="text-[11px] text-fiba-muted">
                  {link.enabled ? t('assets.shareActiveHint') : t('assets.shareDisabledHint')}
                </div>
              </div>
              <button onClick={handleToggle} className="btn-fiba-ghost text-xs px-3 py-1.5">
                {link.enabled ? t('assets.shareDisable') : t('assets.shareEnable')}
              </button>
            </div>

            {link.rotated_at && (
              <p className="text-[11px] text-fiba-muted">
                {t('assets.shareRotated')} {new Date(link.rotated_at).toLocaleString(lang === 'es' ? 'es' : 'en-US')}
              </p>
            )}

            <div className="flex justify-between pt-2">
              <button onClick={handleRotate} className="text-xs text-red-600 dark:text-red-400 hover:underline">
                {t('assets.shareRotate')}
              </button>
              <button onClick={onClose} className="btn-fiba">{t('assets.shareDone')}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
