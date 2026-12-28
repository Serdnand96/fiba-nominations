"""Vistas públicas del Inventario (sin auth).

- `/public/asset/{id}`: el QR pegado en cada activo.
- `/public/assets/tag/{token}`: la lista de una etiqueta de color, por el link
  que se comparte desde el panel "Compartir" del Inventario (migración 064).

El bypass de auth y el rate limit de /api/public/* viven en api/index.py.
"""
import logging
import re
import secrets
import unicodedata
from typing import Optional

from fastapi import APIRouter, HTTPException

from api._lib.database import supabase
from api._lib.routers.assets import asset_label

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/public", tags=["public"])


@router.get("/asset/{asset_id}")
def public_asset(asset_id: str):
    """Limited public view of an asset for QR scans. No auth required."""
    res = (
        supabase.table("assets")
        .select("name,name_en,serial_number,category,category_en,brand,model,status,location,photo_url")
        .eq("id", asset_id)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="Asset not found")
    asset = res.data[0]

    if asset["status"] == "in_use":
        loan = (
            supabase.table("loans")
            .select("assigned_to,expected_return")
            .eq("asset_id", asset_id)
            .eq("status", "active")
            .execute()
            .data
        )
        if loan:
            asset["assigned_to"] = loan[0]["assigned_to"]
            asset["expected_return"] = loan[0]["expected_return"]

    return asset


# ─── Lista por etiqueta de color ────────────────────────────────────────────
# El token es el único credencial. Token malo, inexistente o con el link
# apagado contestan el mismo 404, así no se revela qué tokens existen.
#
# Se publica una PROYECCIÓN CERRADA: foto, número de etiqueta, nombre y
# categoría en los dos idiomas. Nada de ubicación en la bodega, condición,
# notas, n.º de serie, estado ni préstamos (fue una decisión del cliente). El
# número sale de `notes` con asset_label(); `notes` en sí nunca se devuelve.
# Si alguna vez hay que sumar un campo, es `_TAG_PUBLIC_FIELDS` y nada más.
#
# La foto NO es `photo_url`: esa URL es `photos/<asset_id>.<ext>`, y con el id
# se abre la ficha del QR de arriba, que sí muestra ubicación, serie, estado y
# préstamo. Se sirve una copia con el nombre del artículo y su etiqueta,
# `shared/silla-402.jpg` (`_public_photo`): las dos cosas ya se ven en la
# página, así que la URL no agrega nada. Sin etiqueta (los activos de oficina)
# lleva un sufijo corto al azar. Ningún campo de la respuesta puede llevar el
# id del activo; un test lo afirma.

_TAG_PUBLIC_FIELDS = ("name", "name_en", "category", "category_en")
_BUCKET = "inventory"
_SHARED_FOLDER = "shared"


def _bucket_key(url: Optional[str]) -> Optional[str]:
    """Ruta dentro del bucket `inventory` de una URL pública, o None si no es de ahí."""
    marker = f"/storage/v1/object/public/{_BUCKET}/"
    if not url or marker not in url:
        return None
    return url.split(marker, 1)[1].split("?", 1)[0] or None


def _slug(text: Optional[str]) -> str:
    plain = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-")[:60] or "articulo"


def _public_photo(row: dict) -> Optional[str]:
    """URL de la copia de la foto con el nombre del artículo; la crea si falta o está vieja.

    La copia sirve mientras salga del `photo_url` actual (`public_photo_source`)
    y su nombre siga siendo el del artículo. Si no, se rehace: Storage no copia
    encima de un archivo, así que primero se libera el nombre. La URL guardada
    lleva `?v=` porque el nombre se repite al cambiar la foto y la CDN serviría
    la anterior. Si Storage falla, el artículo sale sin foto: nunca con la
    original.
    """
    source = row.get("photo_url")
    key = _bucket_key(source)
    if not key:
        return None
    ext = key.rsplit(".", 1)[-1].lower() if "." in key.rsplit("/", 1)[-1] else "jpg"
    prefix = f"{_SHARED_FOLDER}/{_slug(row.get('name'))}-"
    label = asset_label(row)

    current = row.get("public_photo_url")
    current_key = _bucket_key(current)
    if label:
        dest = f"{prefix}{label}.{ext}"
        named_ok = current_key == dest
    else:
        named_ok = bool(current_key) and current_key.startswith(prefix) and current_key.endswith(f".{ext}")
        dest = current_key if named_ok else f"{prefix}{secrets.token_hex(3)}.{ext}"
    if current and named_ok and row.get("public_photo_source") == source:
        return current

    bucket = supabase.storage.from_(_BUCKET)
    try:
        bucket.remove([dest])            # no falla si no existe
        bucket.copy(key, dest)
    except Exception as exc:  # noqa: BLE001 - sin copia, sin foto; la lista sigue
        logger.warning("No se pudo copiar la foto de %s: %s", row.get("id"), exc)
        return None
    new_url = f"{bucket.get_public_url(dest)}?v={secrets.token_hex(4)}"
    supabase.table("assets").update({
        "public_photo_url": new_url,
        "public_photo_source": source,
    }).eq("id", row["id"]).execute()

    # El artículo cambió de nombre: sobra la copia con el nombre viejo. Solo se
    # borra dentro de shared/, nunca la foto original.
    if current_key and current_key != dest and current_key.startswith(f"{_SHARED_FOLDER}/"):
        try:
            bucket.remove([current_key])
        except Exception as exc:  # noqa: BLE001 - un huérfano en shared/ no rompe nada
            logger.warning("No se pudo borrar la copia vieja %s: %s", current_key, exc)
    return new_url


def _resolve_tag_link(token: str) -> dict:
    # Acotar el token antes de que se vuelva un query param; los reales son de
    # 43 caracteres urlsafe base64.
    if not token or len(token) > 128:
        raise HTTPException(status_code=404, detail="Not found")
    rows = supabase.table("asset_tag_links").select("*").eq("token", token).execute().data
    if not rows or not rows[0].get("enabled"):
        raise HTTPException(status_code=404, detail="Not found")
    return rows[0]


def _label_key(label: str):
    return (0, int(label)) if label.isdigit() else (1, label)


@router.get("/assets/tag/{token}")
def public_assets_by_tag(token: str):
    link = _resolve_tag_link(token)
    rows = (
        supabase.table("assets")
        .select("id,name,name_en,category,category_en,photo_url,public_photo_url,public_photo_source,notes,status")
        .eq("tag", link["tag"])
        .execute()
        .data
        or []
    )
    items = []
    for row in rows:
        if row.get("status") == "retired":
            continue
        item = {f: row.get(f) for f in _TAG_PUBLIC_FIELDS}
        item["label"] = asset_label(row)
        item["photo_url"] = _public_photo(row)
        items.append(item)
    items.sort(key=lambda a: ((a["category"] or "").lower(), _label_key(a["label"]), a["name"] or ""))
    return {"tag": link["tag"], "items": items}
