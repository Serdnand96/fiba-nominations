"""Nombre, categoría y notas en inglés al lado del español (migración 062).

El frontend elige por idioma; acá se prueba que el backend deja pasar los
campos `_en`, que la búsqueda los mira y que las vistas que arman su propia
proyección (pública por QR, préstamos) los incluyen.
"""
import pytest

from api._lib.routers import assets, loans, public_assets
from api._lib.schemas import AssetCreate, AssetUpdate

ASSET = "11111111-1111-1111-1111-111111111111"


@pytest.fixture
def db(fake_db):
    fake_db.seed("assets", [
        {"id": ASSET, "name": "Escritorio", "name_en": "Desk", "category": "Escritorios y mesas",
         "category_en": "Desks and tables", "notes": "Bodega", "notes_en": "Warehouse",
         "status": "available", "created_at": "2026-12-21T00:00:00+00:00"},
        {"id": "22222222-2222-2222-2222-222222222222", "name": "Silla", "name_en": None,
         "category": "Sillas", "status": "available", "created_at": "2026-12-20T00:00:00+00:00"},
    ])
    fake_db.seed("loans", [
        {"id": "l1", "asset_id": ASSET, "status": "returned", "assigned_to": "Ana",
         "loan_date": "2026-12-01", "assets": {"name": "Escritorio", "name_en": "Desk", "serial_number": None}},
    ])
    return fake_db


def test_schemas_accept_the_english_fields():
    created = AssetCreate(name="Escritorio", name_en="Desk", category_en="Desks", notes_en="Warehouse")
    assert created.model_dump(exclude_none=True) == {
        "name": "Escritorio", "name_en": "Desk", "category_en": "Desks", "notes_en": "Warehouse",
        "status": "available",
    }
    updated = AssetUpdate(name_en="Desk")
    assert {k: v for k, v in updated.model_dump().items() if v is not None} == {"name_en": "Desk"}


def test_search_matches_the_english_name(db):
    found = assets.list_assets(search="desk", status=None, category=None, tag=None)
    assert [a["id"] for a in found] == [ASSET]
    assert found[0]["name_en"] == "Desk"


def test_search_still_matches_the_spanish_name(db):
    found = assets.list_assets(search="silla", status=None, category=None, tag=None)
    assert [a["name"] for a in found] == ["Silla"]


def test_public_view_selects_both_languages(db):
    asset = public_assets.public_asset(ASSET)
    calls = [c for c in db.calls if c.table == "assets"]
    selected = calls[0].params["select"].split(",")
    assert {"name", "name_en", "category", "category_en"} <= set(selected)
    assert "notes" not in selected and "notes_en" not in selected
    assert asset["name_en"] == "Desk"


def test_loans_flatten_the_english_asset_name(db):
    rows = loans.list_loans(asset_id=None, status=None)
    assert rows[0]["asset_name"] == "Escritorio"
    assert rows[0]["asset_name_en"] == "Desk"
    assert "assets" not in rows[0]
