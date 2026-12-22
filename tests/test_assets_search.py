"""Búsqueda de activos: etiqueta y QR de la bodega exactos antes que el texto.

La etiqueta ("Etiqueta 353.") y el QR ("QR bodega XXXX.") viven en `notes`.
El frontend repite la regla en `src/lib/assets.js`; acá se fija la del backend.
"""
from api._lib.routers.assets import asset_label, asset_warehouse_qr, filter_by_search

NGC = "Bodega All My Sons Miami, inventario NGC901."
MESA = {"id": "1", "name": "Mesa", "notes": f"{NGC} Etiqueta 353. QR bodega AB12CD34EF. Fotos en el portal: 4."}
PIEZA = {"id": "2", "name": "Pieza de mesa", "notes": f"{NGC} Etiqueta 35. QR bodega ZZ99ZZ99ZZ. Fotos en el portal: 3."}
SILLA = {"id": "3", "name": "Silla 353", "notes": f"{NGC} Etiqueta 1353. QR bodega QQQQQQQQQQ."}
CAMARA = {"id": "4", "name": "Sony A7", "serial_number": "353", "brand": "Sony", "notes": None}
TROFEO = {"id": "5", "name": "Trofeo 2023", "name_en": "2023 trophy", "notes": f"{NGC} Etiqueta 7."}
ALL = [MESA, PIEZA, SILLA, CAMARA, TROFEO]


def test_label_and_qr_are_read_from_notes():
    assert asset_label(MESA) == "353"
    assert asset_warehouse_qr(MESA) == "AB12CD34EF"
    assert asset_label(CAMARA) == "" and asset_warehouse_qr(CAMARA) == ""


def test_a_number_matches_the_exact_label_or_serial_only():
    ids = {a["id"] for a in filter_by_search(ALL, "353")}
    assert ids == {"1", "4"}          # ni la 1353 ni "Silla 353"


def test_hash_prefix_is_accepted():
    assert [a["id"] for a in filter_by_search(ALL, "#35")] == ["2"]


def test_number_without_label_falls_back_to_text():
    assert [a["id"] for a in filter_by_search(ALL, "2023")] == ["5"]


def test_warehouse_qr_matches_exactly_in_any_case():
    assert [a["id"] for a in filter_by_search(ALL, "ab12cd34ef")] == ["1"]


def test_text_search_covers_notes_and_english_name():
    assert [a["id"] for a in filter_by_search(ALL, "trophy")] == ["5"]
    assert {a["id"] for a in filter_by_search(ALL, "ngc901")} == {"1", "2", "3", "5"}


def test_empty_search_returns_everything():
    assert filter_by_search(ALL, "  ") is ALL
