"""La galería de fotos de un activo (Inventario), sin red.

`assets.photo_url` guarda una sola foto (`photos/<id>.jpg`); las demás están en
el mismo bucket público como `photos/<id>_<n>.jpg`. `GET /assets/{id}` las junta
en `photos` buscando su id en la carpeta `photos/` del bucket y filtrando por
nombre exacto.
"""
from types import SimpleNamespace

import pytest

from api._lib import database
from api._lib.routers import assets
from api._lib.routers.assets import photo_gallery

ASSET = "0a1b2c3d-0000-0000-0000-000000000001"
PUBLIC = "https://supabase.invalid/storage/v1/object/public/inventory/"


def url(path: str) -> str:
    return PUBLIC + path


def objs(*names):
    return [{"name": n, "id": f"id-{i}", "metadata": {"size": 1}} for i, n in enumerate(names)]


# ─── photo_gallery (función pura) ───────────────────────────────────────────

def test_main_photo_first_then_extras_in_numeric_order():
    listing = objs(f"{ASSET}_10.jpg", f"{ASSET}_2.jpg", f"{ASSET}.jpg", f"{ASSET}_3.jpg")
    photos = photo_gallery(ASSET, url(f"photos/{ASSET}.jpg"), listing, url)
    assert photos == [
        url(f"photos/{ASSET}.jpg"),
        url(f"photos/{ASSET}_2.jpg"),
        url(f"photos/{ASSET}_3.jpg"),
        url(f"photos/{ASSET}_10.jpg"),
    ]


def test_ignores_other_assets_sharing_the_prefix_and_odd_names():
    listing = objs(
        f"{ASSET}.jpg",
        f"{ASSET}_2.jpg",
        f"{ASSET}a.jpg",          # otro id que empieza igual
        f"{ASSET}a_2.jpg",
        f"{ASSET}_2.txt",         # no es imagen
        f"{ASSET}_x.jpg",         # sufijo que no es un número
        f"{ASSET}_1.jpg",         # la 1 es la sin sufijo
        "otro.jpg",
    )
    photos = photo_gallery(ASSET, url(f"photos/{ASSET}.jpg"), listing, url)
    assert photos == [url(f"photos/{ASSET}.jpg"), url(f"photos/{ASSET}_2.jpg")]


def test_photo_url_wins_as_main_even_with_another_extension_in_bucket():
    # La lista de Inventario muestra photo_url; la galería no la contradice.
    listing = objs(f"{ASSET}.png", f"{ASSET}_2.jpg")
    photos = photo_gallery(ASSET, url(f"photos/{ASSET}.jpg"), listing, url)
    assert photos[0] == url(f"photos/{ASSET}.jpg")
    assert photos[1:] == [url(f"photos/{ASSET}_2.jpg")]


def test_without_photo_url_the_bucket_main_is_used():
    listing = objs(f"{ASSET}_2.jpg", f"{ASSET}.jpg")
    assert photo_gallery(ASSET, None, listing, url) == [
        url(f"photos/{ASSET}.jpg"), url(f"photos/{ASSET}_2.jpg"),
    ]


def test_names_with_folder_prefix_are_accepted():
    listing = objs(f"photos/{ASSET}.jpg", f"photos/{ASSET}_2.jpg")
    photos = photo_gallery(ASSET, None, listing, url)
    assert photos == [url(f"photos/{ASSET}.jpg"), url(f"photos/{ASSET}_2.jpg")]


def test_single_photo_and_no_photo():
    assert photo_gallery(ASSET, url(f"photos/{ASSET}.jpg"), objs(f"{ASSET}.jpg"), url) == [url(f"photos/{ASSET}.jpg")]
    assert photo_gallery(ASSET, None, [], url) == []


def test_duplicate_n_with_two_extensions_keeps_the_first():
    listing = objs(f"{ASSET}_2.jpg", f"{ASSET}_2.png")
    photos = photo_gallery(ASSET, url(f"photos/{ASSET}.jpg"), listing, url)
    assert photos == [url(f"photos/{ASSET}.jpg"), url(f"photos/{ASSET}_2.jpg")]


# ─── GET /assets/{id} contra la base en memoria ──────────────────────────────

class FakeBucket:
    def __init__(self, names, fail=False):
        self.names = names
        self.fail = fail
        self.searches = []

    def from_(self, bucket):
        assert bucket == "inventory"
        return self

    def list(self, folder, search="", limit=100):
        self.searches.append((folder, search))
        if self.fail:
            raise RuntimeError("storage down")
        return objs(*self.names)

    def get_public_url(self, path):
        return url(path)


@pytest.fixture
def db(fake_db):
    fake_db.seed("assets", [{"id": ASSET, "name": "Switch", "status": "available",
                             "photo_url": url(f"photos/{ASSET}.jpg")}])
    fake_db.seed("loans", [])
    return fake_db


def test_get_asset_returns_the_gallery(db):
    db.storage = FakeBucket([f"{ASSET}.jpg", f"{ASSET}_2.jpg", f"{ASSET}_3.jpg"])
    asset = assets.get_asset(ASSET)
    assert asset["photos"] == [
        url(f"photos/{ASSET}.jpg"), url(f"photos/{ASSET}_2.jpg"), url(f"photos/{ASSET}_3.jpg"),
    ]
    assert db.storage.searches == [("photos", ASSET)]
    assert asset["photo_url"] == url(f"photos/{ASSET}.jpg")


def test_get_asset_survives_a_storage_failure(db):
    db.storage = FakeBucket([], fail=True)
    asset = assets.get_asset(ASSET)
    assert asset["photos"] == [url(f"photos/{ASSET}.jpg")]


# ─── _StorageBucket.list: la llamada a Storage ───────────────────────────────

def test_storage_list_posts_folder_and_search(monkeypatch):
    sent = {}

    def fake_post(url_, headers=None, json=None, **kw):
        sent.update(url=url_, headers=headers, json=json)
        return SimpleNamespace(status_code=200, text="[]", json=lambda: [{"name": "a.jpg"}])

    monkeypatch.setattr(database._HTTP, "post", fake_post)
    bucket = database._StorageBucket("http://supabase.invalid", {"apikey": "k"}, "inventory")
    assert bucket.list("photos", search="abc") == [{"name": "a.jpg"}]
    assert sent["url"] == "http://supabase.invalid/storage/v1/object/list/inventory"
    assert sent["json"]["prefix"] == "photos"
    assert sent["json"]["search"] == "abc"
    assert sent["json"]["limit"] == 100
    assert sent["headers"]["apikey"] == "k"


def test_storage_list_without_search_sends_no_search_key(monkeypatch):
    sent = {}
    monkeypatch.setattr(database._HTTP, "post",
                        lambda u, headers=None, json=None, **k: (sent.update(json=json),
                                                                 SimpleNamespace(status_code=200, text="[]", json=lambda: []))[1])
    database._StorageBucket("http://supabase.invalid", {}, "inventory").list("photos")
    assert "search" not in sent["json"]


def test_storage_list_raises_on_error(monkeypatch):
    monkeypatch.setattr(database._HTTP, "post",
                        lambda *a, **k: SimpleNamespace(status_code=400, text="bad", json=lambda: {}))
    bucket = database._StorageBucket("http://supabase.invalid", {}, "inventory")
    with pytest.raises(Exception, match="Storage list error 400"):
        bucket.list("photos", search="abc")
