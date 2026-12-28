"""Link público por etiqueta de color del Inventario (migración 064).

Un link por color, rotable y desactivable, y una vista pública que solo
publica foto, número de etiqueta, nombre y categoría. La foto es una copia
nombrada por el artículo (`shared/silla-402.jpg`): la original lleva el id del
activo, y con el id se abre la ficha del QR, que sí muestra ubicación, serie,
estado y préstamo.
"""
import pytest
from fastapi import HTTPException

from api._lib.routers import assets, public_assets

PUBLIC = "https://supabase.invalid/storage/v1/object/public/inventory/"
NOTES = ("Bodega All My Sons Miami, inventario NGC901. Etiqueta {n}. QR bodega ABC{n}XYZ. "
         "Condición anotada: Roto, Sucio.")


def _id(i):
    return f"{i:08d}-aaaa-4bbb-8ccc-{i:012d}"


def _asset(i, n, tag="yellow", status="available", category="Sillas", name="Silla", photo=True):
    return {"id": _id(i), "name": name, "name_en": "Chair", "category": category,
            "category_en": "Chairs", "photo_url": f"{PUBLIC}photos/{_id(i)}.jpg" if photo else None,
            "tag": tag, "status": status, "notes": NOTES.format(n=n),
            "location": "MV77 / Lot 1 Row L", "serial_number": "SN-1", "brand": "Acme"}


class FakeBucket:
    """Como Storage: copiar encima de un archivo que existe falla."""

    def __init__(self, fail_copy=False):
        self.copies, self.removed, self.fail_copy = [], [], fail_copy
        self.objects = set()

    def from_(self, bucket):
        assert bucket == "inventory"
        return self

    def copy(self, src, dest):
        if self.fail_copy:
            raise RuntimeError("storage down")
        if dest in self.objects:
            raise RuntimeError("The resource already exists")
        self.objects.add(dest)
        self.copies.append((src, dest))

    def remove(self, paths):
        self.removed.extend(paths)
        self.objects -= set(paths)

    def get_public_url(self, path):
        return PUBLIC + path


@pytest.fixture
def db(fake_db):
    fake_db.seed("assets", [
        _asset(1, 402),
        _asset(2, 21, category="Baloncesto", name="Poste"),
        _asset(3, 157),
        _asset(4, 99, tag="red"),
        _asset(5, 300, status="retired"),
        _asset(6, 12, photo=False),
    ])
    fake_db.storage = FakeBucket()
    return fake_db


def _public(token):
    return public_assets.public_assets_by_tag(token)


# ─── El link ────────────────────────────────────────────────────────────────

def test_link_is_created_once(db):
    first = assets.get_tag_link("yellow")
    again = assets.get_tag_link("yellow")
    assert first["token"] == again["token"]
    assert len(db.tables["asset_tag_links"]) == 1
    assert first["url"].endswith(f"/inventario/{first['token']}")


def test_unknown_tag_is_400(db):
    with pytest.raises(HTTPException) as exc:
        assets.get_tag_link("amarilla")
    assert exc.value.status_code == 400


@pytest.mark.parametrize("call", [
    lambda: assets.rotate_tag_link("yellow"),
    lambda: assets.toggle_tag_link("yellow", enabled=False),
    lambda: assets.tag_link_qr("yellow"),
])
def test_rotate_toggle_and_qr_need_an_existing_link(db, call):
    with pytest.raises(HTTPException) as exc:
        call()
    assert exc.value.status_code == 404


def test_rotate_invalidates_the_old_token(db):
    old = assets.get_tag_link("yellow")["token"]
    new = assets.rotate_tag_link("yellow")["token"]
    assert new != old
    with pytest.raises(HTTPException) as exc:
        _public(old)
    assert exc.value.status_code == 404
    assert _public(new)["tag"] == "yellow"


def test_disabled_link_is_the_same_404(db):
    token = assets.get_tag_link("yellow")["token"]
    assets.toggle_tag_link("yellow", enabled=False)
    for bad in (token, "no-existe", "x" * 200):
        with pytest.raises(HTTPException) as exc:
            _public(bad)
        assert exc.value.status_code == 404 and exc.value.detail == "Not found"
    assets.toggle_tag_link("yellow", enabled=True)
    assert _public(token)["items"]


# ─── Lo que publica ─────────────────────────────────────────────────────────

def test_public_list_is_a_closed_projection(db):
    out = _public(assets.get_tag_link("yellow")["token"])
    # Solo los amarillos que no están retirados, por categoría y número.
    assert [a["label"] for a in out["items"]] == ["21", "12", "157", "402"]
    for item in out["items"]:
        assert set(item) == {"label", "name", "name_en", "category", "category_en", "photo_url"}
    text = str(out)
    assert "MV77" not in text and "Roto" not in text and "SN-1" not in text


def test_no_asset_id_reaches_the_public_list(db):
    out = _public(assets.get_tag_link("yellow")["token"])
    text = str(out)
    for row in db.tables["assets"]:
        assert row["id"] not in text
    photos = {a["label"]: a["photo_url"] for a in out["items"]}
    assert photos["12"] is None                                  # sin foto, sin copia
    assert photos["402"].startswith(f"{PUBLIC}shared/silla-402.jpg?v=")
    assert photos["21"].startswith(f"{PUBLIC}shared/poste-21.jpg?v=")


def test_the_copy_is_made_once_and_reused(db):
    token = assets.get_tag_link("yellow")["token"]
    first = _public(token)
    assert sorted(dest for _, dest in db.storage.copies) == [
        "shared/poste-21.jpg", "shared/silla-157.jpg", "shared/silla-402.jpg"]
    assert all(src.startswith("photos/") for src, _ in db.storage.copies)
    assert _public(token) == first
    assert len(db.storage.copies) == 3


def test_a_new_photo_replaces_the_copy_under_the_same_name(db):
    token = assets.get_tag_link("yellow")["token"]
    before = {a["label"]: a["photo_url"] for a in _public(token)["items"]}
    row = next(r for r in db.tables["assets"] if r["id"] == _id(1))
    row["public_photo_source"] = None          # lo que hace upload_asset_photo
    after = {a["label"]: a["photo_url"] for a in _public(token)["items"]}
    # Mismo archivo, otra versión en la URL para que la CDN no sirva la vieja.
    assert after["402"].split("?")[0] == before["402"].split("?")[0]
    assert after["402"] != before["402"] and after["157"] == before["157"]
    assert db.storage.copies[-1][1] == "shared/silla-402.jpg"


def test_a_renamed_asset_gets_a_new_copy_and_the_old_one_goes(db):
    token = assets.get_tag_link("yellow")["token"]
    _public(token)
    row = next(r for r in db.tables["assets"] if r["id"] == _id(1))
    row["name"] = "Silla de montura"
    photo = next(a["photo_url"] for a in _public(token)["items"] if a["label"] == "402")
    assert photo.startswith(f"{PUBLIC}shared/silla-de-montura-402.jpg?v=")
    assert "shared/silla-402.jpg" in db.storage.removed
    assert "shared/silla-402.jpg" not in db.storage.objects


def test_an_asset_without_label_keeps_its_suffix(db):
    db.tables["assets"].append({**_asset(7, 0), "notes": None})
    token = assets.get_tag_link("yellow")["token"]
    first = next(a["photo_url"] for a in _public(token)["items"] if a["label"] == "")
    assert first.startswith(f"{PUBLIC}shared/silla-") and _id(7) not in first
    again = next(a["photo_url"] for a in _public(token)["items"] if a["label"] == "")
    assert again == first


def test_slug_drops_accents_and_symbols():
    assert public_assets._slug("Máquina de café / Nº 2") == "maquina-de-cafe-no-2"
    assert public_assets._slug("") == "articulo"


def test_storage_failure_means_no_photo_never_the_original(db):
    db.storage = FakeBucket(fail_copy=True)
    out = _public(assets.get_tag_link("yellow")["token"])
    assert all(a["photo_url"] is None for a in out["items"])


def test_a_newly_tagged_asset_shows_up(db):
    token = assets.get_tag_link("yellow")["token"]
    db.tables["assets"][3]["tag"] = "yellow"
    assert "99" in [a["label"] for a in _public(token)["items"]]
