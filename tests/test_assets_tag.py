"""Etiqueta de color de los activos (migración 063).

Un conjunto cerrado de colores, filtrable en la lista, y el único campo que el
PUT vacía a propósito (null = quitar la etiqueta).
"""
import pytest
from pydantic import ValidationError

from api._lib.routers import assets
from api._lib.schemas import AssetCreate, AssetUpdate

A, B = "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"


@pytest.fixture
def db(fake_db):
    fake_db.seed("assets", [
        {"id": A, "name": "Cafetera", "status": "available", "tag": "yellow", "location": "MV77",
         "created_at": "2026-12-21T00:00:00+00:00"},
        {"id": B, "name": "Silla", "status": "available", "tag": None, "location": "O331",
         "created_at": "2026-12-20T00:00:00+00:00"},
    ])
    return fake_db


def test_tag_is_a_closed_set():
    assert AssetCreate(name="x", tag="yellow").tag == "yellow"
    assert AssetUpdate(tag=None).tag is None
    with pytest.raises(ValidationError):
        AssetCreate(name="x", tag="amarilla")


def test_list_filters_by_tag(db):
    assert [a["id"] for a in assets.list_assets(search=None, status=None, category=None, tag="yellow")] == [A]
    assert len(assets.list_assets(search=None, status=None, category=None, tag=None)) == 2


def test_put_with_null_tag_removes_it(db):
    out = assets.update_asset(A, AssetUpdate(tag=None))
    assert out["tag"] is None
    assert db.tables["assets"][0]["location"] == "MV77"      # lo demás no se toca


def test_put_without_tag_keeps_it(db):
    out = assets.update_asset(A, AssetUpdate(location="MV42"))
    assert out["tag"] == "yellow" and out["location"] == "MV42"
