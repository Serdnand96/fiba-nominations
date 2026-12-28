"""Inventory: assets router."""
import io
import logging
import os
import re
import secrets
import uuid
from datetime import datetime, timezone
from typing import Optional, get_args

import qrcode
from fastapi import APIRouter, HTTPException, Query, Request, Response, UploadFile, File, Depends

from api._lib.database import supabase
from api._lib.auth import require_view, require_edit
from api._lib.schemas import AssetCreate, AssetTag, AssetUpdate

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/assets", tags=["assets"], dependencies=[Depends(require_view("assets"))])

_BUCKET = "inventory"
_PUBLIC_BASE = (os.environ.get("PUBLIC_APP_URL") or "https://www.fibaapp.com").rstrip("/")


def _user_id(request: Request) -> Optional[str]:
    user = getattr(request.state, "user", None)
    if user and isinstance(user, dict):
        return user.get("id")
    return None


def _generate_qr_png(asset_id: str) -> bytes:
    """Generate a PNG QR code that links to the public asset page."""
    url = f"{_PUBLIC_BASE}/asset/{asset_id}"
    img = qrcode.make(url)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _upload_to_storage(path: str, content: bytes, content_type: str) -> str:
    """Upload bytes to Supabase Storage and return the public URL."""
    # Try to remove first (upsert behaviour) — ignore errors if it doesn't exist
    try:
        supabase.storage.from_(_BUCKET).remove([path])
    except Exception:
        pass
    supabase.storage.from_(_BUCKET).upload(
        path=path,
        file=content,
        file_options={"content-type": content_type, "upsert": "true"},
    )
    return supabase.storage.from_(_BUCKET).get_public_url(path)


_PHOTO_EXTS = ("jpg", "jpeg", "png", "webp")


def photo_gallery(asset_id: str, photo_url: Optional[str], objects: list[dict], public_url) -> list[str]:
    """URLs de las fotos de un activo, la principal primero y después las `_<n>`.

    `objects` es el listado de la carpeta `photos/` buscando `<asset_id>`; cada
    uno trae su `name` (relativo a la carpeta o con ella). Solo entran los que
    se llaman exactamente `<asset_id>.<ext>` o `<asset_id>_<n>.<ext>`: la
    búsqueda es un "contiene" y mezclaría otro activo cuyo id la incluya. Las `_<n>`
    van en orden numérico (la 10 después de la 9, no después de la 1).

    La principal es `photo_url`, que es lo que ve la lista de Inventario; si
    el activo no la tiene pero el bucket sí trae `<asset_id>.<ext>`, se usa
    esa. Una `_<n>` repetida con otra extensión se queda con la primera.
    """
    pattern = re.compile(
        rf"^{re.escape(asset_id)}(?:_(\d+))?\.({'|'.join(_PHOTO_EXTS)})$", re.IGNORECASE
    )
    main = photo_url or None
    extras: dict[int, str] = {}
    for obj in objects or []:
        name = str((obj or {}).get("name") or "").rsplit("/", 1)[-1]
        match = pattern.match(name)
        if not match:
            continue
        url = public_url(f"photos/{name}")
        if match.group(1) is None:
            main = main or url
            continue
        n = int(match.group(1))
        if n < 2:
            # `_0` y `_1` no son de la carga: la primera foto es la sin sufijo.
            continue
        extras.setdefault(n, url)
    photos = [main] if main else []
    photos.extend(url for _, url in sorted(extras.items()))
    return photos


def _asset_photos(asset_id: str, photo_url: Optional[str]) -> list[str]:
    """La galería del activo; si Storage no responde, al menos la principal."""
    bucket = supabase.storage.from_(_BUCKET)
    try:
        objects = bucket.list("photos", search=asset_id)
    except Exception as exc:  # noqa: BLE001 - el detalle no se cae por la galería
        logger.warning("No se pudo listar las fotos de %s: %s", asset_id, exc)
        objects = []
    return photo_gallery(asset_id, photo_url, objects, bucket.get_public_url)


# ─── Búsqueda ───────────────────────────────────────────────────────────────
#
# La etiqueta de la bodega ("Etiqueta 353.") y el QR de la mudanza
# ("QR bodega 43MXUCYAX2.") viven en `notes`, no en una columna. Un número
# suelto busca la etiqueta exacta (o el n.º de serie exacto) antes que el
# texto, para que lo que está pegado en la caja traiga esa caja y no todo lo
# que contenga esos dígitos; sin etiqueta igual cae a la búsqueda por texto.
# El frontend aplica la misma regla en `src/lib/assets.js`.

_LABEL_RE = re.compile(r"\bEtiqueta (\d+)\.")
_QR_RE = re.compile(r"\bQR bodega ([A-Z0-9]+)\.")
_TEXT_FIELDS = ("name", "name_en", "serial_number", "brand", "model", "notes", "notes_en")


def asset_label(asset: dict) -> str:
    m = _LABEL_RE.search(asset.get("notes") or "")
    return m.group(1) if m else ""


def asset_warehouse_qr(asset: dict) -> str:
    m = _QR_RE.search(asset.get("notes") or "")
    return m.group(1) if m else ""


def filter_by_search(assets: list[dict], search: str) -> list[dict]:
    raw = (search or "").strip()
    if not raw:
        return assets
    if re.fullmatch(r"#?\d+", raw):
        number = raw.lstrip("#")
        exact = [a for a in assets if asset_label(a) == number or (a.get("serial_number") or "") == number]
        if exact:
            return exact
    if re.fullmatch(r"[A-Za-z0-9]{6,}", raw):
        code = raw.upper()
        exact = [a for a in assets
                 if asset_warehouse_qr(a) == code or (a.get("serial_number") or "").upper() == code]
        if exact:
            return exact
    q = raw.lower()
    return [a for a in assets if any(q in (a.get(f) or "").lower() for f in _TEXT_FIELDS)]


# ─── GET /assets ────────────────────────────────────────────────────────────
@router.get("")
def list_assets(
    search: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    category: Optional[str] = Query(None),
    tag: Optional[str] = Query(None),
):
    """List assets with optional filters. Joins active loan info."""
    q = supabase.table("assets").select("*").order("created_at", desc=True)
    if status:
        q = q.eq("status", status)
    if category:
        q = q.eq("category", category)
    if tag:
        q = q.eq("tag", tag)
    assets = q.execute().data or []

    # Filter by search client-side (Supabase REST has limited OR support across columns)
    if search:
        assets = filter_by_search(assets, search)

    # Attach active loan info — fetch all active loans then join in memory
    # (the older supabase-py version doesn't expose .in_/.filter on the builder)
    if assets:
        asset_ids = {a["id"] for a in assets}
        loans = (
            supabase.table("loans")
            .select("id,asset_id,assigned_to,expected_return")
            .eq("status", "active")
            .execute()
            .data
            or []
        )
        loan_map = {l["asset_id"]: l for l in loans if l["asset_id"] in asset_ids}
        for a in assets:
            l = loan_map.get(a["id"])
            if l:
                a["active_loan_id"] = l["id"]
                a["assigned_to"] = l["assigned_to"]
                a["expected_return"] = l.get("expected_return")

    return assets


# ─── Link público por etiqueta ──────────────────────────────────────────────
# Un link por color (migración 064), mismo modelo que el de Logística: el
# token es el único credencial, así que también la lectura pide require_edit:
# quien solo puede mirar el Inventario no se lleva el secreto. Lo que publica
# el link está en public_assets.py.

TAG_LINK_PATH = "inventario"


def _check_tag(tag: str) -> str:
    if tag not in get_args(AssetTag):
        raise HTTPException(status_code=400, detail="Unknown tag")
    return tag


def _tag_link_row(tag: str) -> Optional[dict]:
    rows = supabase.table("asset_tag_links").select("*").eq("tag", tag).execute().data
    return rows[0] if rows else None


def _tag_link_url(link: dict) -> str:
    return f"{_PUBLIC_BASE}/{TAG_LINK_PATH}/{link['token']}"


def _with_url(link: dict) -> dict:
    return {**link, "url": _tag_link_url(link)}


def _existing_tag_link(tag: str) -> dict:
    link = _tag_link_row(_check_tag(tag))
    if not link:
        raise HTTPException(status_code=404, detail="Link not found — open the share panel first")
    return link


@router.get("/tag-links/{tag}", dependencies=[Depends(require_edit("assets"))])
def get_tag_link(tag: str):
    """Link de la etiqueta; se crea la primera vez que se lo pide."""
    link = _tag_link_row(_check_tag(tag))
    if not link:
        link = supabase.table("asset_tag_links").insert({
            "tag": tag,
            "token": secrets.token_urlsafe(32),
            "enabled": True,
        }).execute().data[0]
    return _with_url(link)


@router.post("/tag-links/{tag}/rotate", dependencies=[Depends(require_edit("assets"))])
def rotate_tag_link(tag: str):
    """Cambia el token: el link que ya se compartió deja de funcionar."""
    _existing_tag_link(tag)
    updated = supabase.table("asset_tag_links").update({
        "token": secrets.token_urlsafe(32),
        "rotated_at": datetime.now(timezone.utc).isoformat(),
    }).eq("tag", tag).execute()
    return _with_url(updated.data[0])


@router.put("/tag-links/{tag}/toggle", dependencies=[Depends(require_edit("assets"))])
def toggle_tag_link(tag: str, enabled: bool = Query(...)):
    """Apaga o prende el link sin cambiar el token."""
    _existing_tag_link(tag)
    updated = supabase.table("asset_tag_links").update({"enabled": enabled}).eq("tag", tag).execute()
    return _with_url(updated.data[0])


@router.get("/tag-links/{tag}/qr.png", dependencies=[Depends(require_edit("assets"))])
def tag_link_qr(tag: str):
    """QR del link, para pegarlo en una caja o imprimirlo."""
    img = qrcode.make(_tag_link_url(_existing_tag_link(tag)))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return Response(content=buf.getvalue(), media_type="image/png")


# ─── GET /assets/{id} ───────────────────────────────────────────────────────
@router.get("/{asset_id}")
def get_asset(asset_id: str):
    """Asset detail with active loan and recent loan history."""
    res = supabase.table("assets").select("*").eq("id", asset_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Asset not found")
    asset = res.data[0]

    active = (
        supabase.table("loans")
        .select("*")
        .eq("asset_id", asset_id)
        .eq("status", "active")
        .execute()
        .data
        or []
    )
    history = (
        supabase.table("loans")
        .select("*")
        .eq("asset_id", asset_id)
        .order("loan_date", desc=True)
        .execute()
        .data
        or []
    )

    asset["active_loan"] = active[0] if active else None
    asset["loan_history"] = history[:5]
    asset["photos"] = _asset_photos(asset_id, asset.get("photo_url"))
    return asset


# ─── POST /assets ───────────────────────────────────────────────────────────
@router.post("", status_code=201, dependencies=[Depends(require_edit("assets"))])
def create_asset(data: AssetCreate, request: Request):
    record = data.model_dump(exclude_none=True)
    record.setdefault("status", "available")
    record["created_by"] = _user_id(request)

    inserted = supabase.table("assets").insert(record).execute()
    asset = inserted.data[0]

    # Generate QR + upload to storage
    try:
        png = _generate_qr_png(asset["id"])
        qr_url = _upload_to_storage(f"qr/{asset['id']}.png", png, "image/png")
        updated = (
            supabase.table("assets")
            .update({"qr_code_url": qr_url})
            .eq("id", asset["id"])
            .execute()
        )
        asset = updated.data[0] if updated.data else {**asset, "qr_code_url": qr_url}
    except Exception as e:
        # QR generation failure shouldn't break asset creation
        logger.warning(f"[assets] QR generation failed for {asset['id']}: {e}")

    return asset


# ─── PUT /assets/{id} ───────────────────────────────────────────────────────
@router.put("/{asset_id}", dependencies=[Depends(require_edit("assets"))])
def update_asset(asset_id: str, data: AssetUpdate):
    # None quiere decir "no tocar", salvo en `tag`: mandarlo en null quita la
    # etiqueta (es el único campo que se vacía a propósito desde el formulario).
    sent = data.model_dump(exclude_unset=True)
    updates = {k: v for k, v in sent.items() if v is not None or k == "tag"}
    if not updates:
        raise HTTPException(status_code=400, detail="No fields to update")
    result = (
        supabase.table("assets")
        .update(updates)
        .eq("id", asset_id)
        .execute()
    )
    if not result.data:
        raise HTTPException(status_code=404, detail="Asset not found")
    return result.data[0]


# ─── DELETE /assets/{id} (soft delete: status=retired) ──────────────────────
@router.delete("/{asset_id}", dependencies=[Depends(require_edit("assets"))])
def retire_asset(asset_id: str):
    result = (
        supabase.table("assets")
        .update({"status": "retired"})
        .eq("id", asset_id)
        .execute()
    )
    if not result.data:
        raise HTTPException(status_code=404, detail="Asset not found")
    return {"ok": True, "message": "Asset retired"}


# ─── GET /assets/{id}/qr  (returns PNG bytes) ───────────────────────────────
@router.get("/{asset_id}/qr")
def get_asset_qr(asset_id: str):
    res = supabase.table("assets").select("qr_code_url").eq("id", asset_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Asset not found")
    qr_url = res.data[0].get("qr_code_url")
    if qr_url:
        # Redirect to the storage URL — frontend can also <img src> directly
        return {"qr_code_url": qr_url}
    # Generate on-the-fly if missing
    png = _generate_qr_png(asset_id)
    qr_url = _upload_to_storage(f"qr/{asset_id}.png", png, "image/png")
    supabase.table("assets").update({"qr_code_url": qr_url}).eq("id", asset_id).execute()
    return {"qr_code_url": qr_url}


# ─── POST /assets/{id}/photo ────────────────────────────────────────────────
@router.post("/{asset_id}/photo", dependencies=[Depends(require_edit("assets"))])
async def upload_asset_photo(asset_id: str, photo: UploadFile = File(...)):
    try:
        uuid.UUID(asset_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid asset id")
    if not (photo.content_type or "").startswith("image/"):
        raise HTTPException(status_code=400, detail="Only image files are allowed")
    content = await photo.read()
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Photo too large (max 5 MB)")

    ext = (photo.filename or "").rsplit(".", 1)[-1].lower()
    if ext not in ("jpg", "jpeg", "png", "webp"):
        ext = "jpg"

    photo_url = _upload_to_storage(f"photos/{asset_id}.{ext}", content, photo.content_type)

    # public_photo_source = NULL deja vieja la copia que sirve el link por
    # etiqueta (public_assets.py): la URL de la foto puede no cambiar al
    # reemplazarla, así que hay que avisar a mano que hay que recopiarla.
    result = (
        supabase.table("assets")
        .update({"photo_url": photo_url, "public_photo_source": None})
        .eq("id", asset_id)
        .execute()
    )
    if not result.data:
        raise HTTPException(status_code=404, detail="Asset not found")
    return result.data[0]
