"""Plantillas de los importadores de Logística.

Una plantilla sirve si el importador la lee: cada test la descarga, la completa
como lo haría una persona y la pasa por su parser. Si un parser cambia sus
encabezados o su forma, falla acá y no en la planilla de un usuario.
"""
import io
from datetime import datetime, time

import pytest
from fastapi import HTTPException
from openpyxl import load_workbook

from api._lib.routers import logistics, logistics_schedules
from api._lib.services import import_templates as templates
from api._lib.services.logistics_import import GUIDE_SHEETS, norm, read_manifest, read_rooming
from api._lib.services.logistics_schedule_import import ScheduleFormatError, read_schedule
from tests.test_logistics_schedule_import import _bytes

COMP = "comp-1"
COMPETITION = {"id": COMP, "name": "LSB Grupo F", "start_date": "2026-11-13", "end_date": "2026-11-15"}
NO_DATES = {"id": "comp-2", "name": "Sin fechas", "start_date": None, "end_date": None}
DAYS = ["2026-11-13", "2026-11-14", "2026-11-15"]

AUDIENCES = [None, "staff", "delegation", "vip"]
LANGS = ["es", "en"]


@pytest.fixture(autouse=True)
def seeded(fake_db):
    fake_db.seed("competitions", [COMPETITION, NO_DATES])
    fake_db.seed("personnel", [])
    fake_db.seed("employees", [])
    return fake_db


def book(content: bytes):
    return load_workbook(io.BytesIO(content))


def fill(ws, row: int, values, first_col: int = 1) -> None:
    for offset, value in enumerate(values):
        if value is not None:
            ws.cell(row=row, column=first_col + offset, value=value)


def test_guide_sheet_names_are_the_ones_the_importers_skip():
    assert {norm(name) for name in templates.GUIDE_SHEET.values()} <= GUIDE_SHEETS


# ── Manifiesto de vuelos ─────────────────────────────────────────────────────

@pytest.mark.parametrize("audience", AUDIENCES)
@pytest.mark.parametrize("lang", LANGS)
def test_empty_manifest_template_reads_clean(audience, lang):
    content = templates.manifest_template(COMPETITION, audience, lang)
    result = read_manifest(content, COMP)
    assert result["rows"] == []
    assert result["warnings"] == []
    assert result["sheet"] == templates.MANIFEST_SHEET[audience]
    assert book(content).sheetnames[-1] == templates.GUIDE_SHEET[lang]


@pytest.mark.parametrize("audience", AUDIENCES)
@pytest.mark.parametrize("lang", LANGS)
def test_filled_manifest_template_reads_every_column(audience, lang):
    wb = book(templates.manifest_template(COMPETITION, audience, lang))
    ws = wb.worksheets[0]
    assert [c.value for c in ws[2]] == [label for label, _ in templates.MANIFEST_COLUMNS]
    fill(ws, 3, ["Ana", "Lima", "TD", "AB123456",
                 datetime(2026, 11, 13), time(14, 35), "CM 417", "MDE", "Llega tarde",
                 "16/11/2026", "05:30", time(8, 10), "CM 418", "BOG", "Sale temprano"])

    result = read_manifest(_bytes(wb), COMP)
    assert result["warnings"] == []
    (row,) = result["rows"]
    assert (row["first_name"], row["last_name"], row["role"], row["passport"]) == \
        ("Ana", "Lima", "TD", "AB123456")
    arrival, departure = row["legs"]
    assert arrival == {
        "direction": "arrival", "date": "2026-11-13", "time": "14:35", "pickup_time": None,
        "flight_number": "CM 417", "carrier": None, "airport": "MDE",
        "transport_mode": "flight", "comments": "Llega tarde",
    }
    assert departure == {
        "direction": "departure", "date": "2026-11-16", "time": "08:10", "pickup_time": "05:30",
        "flight_number": "CM 418", "carrier": None, "airport": "BOG",
        "transport_mode": "flight", "comments": "Sale temprano",
    }


def test_delegation_manifest_template_has_the_teams_sheet():
    wb = book(templates.manifest_template(COMPETITION, "delegation"))
    assert wb.sheetnames == ["Personas", "Teams", "Instrucciones"]
    teams = wb["Teams"]
    assert [c.value for c in teams[1]] == [label for label, _ in templates.TEAMS_COLUMNS]
    fill(teams, 2, ["Barbados", 18, datetime(2026, 11, 16), time(5, 0), time(8, 10), "AA 100", "BGI"])

    (row,) = read_manifest(_bytes(wb), COMP)["rows"]
    assert (row["first_name"], row["category"], row["pax"]) == ("Barbados", "team", 18)
    (leg,) = row["legs"]
    assert (leg["date"], leg["time"], leg["pickup_time"], leg["flight_number"], leg["airport"]) == \
        ("2026-11-16", "08:10", "05:00", "AA 100", "BGI")


@pytest.mark.parametrize("audience", [None, "staff", "vip"])
def test_other_manifest_templates_have_no_teams_sheet(audience):
    assert "Teams" not in book(templates.manifest_template(COMPETITION, audience)).sheetnames


# ── Rooming list: grilla de noches ───────────────────────────────────────────

@pytest.mark.parametrize("audience", [None, "staff", "vip"])
@pytest.mark.parametrize("lang", LANGS)
def test_empty_staff_rooming_template_reads_clean(audience, lang):
    result = read_rooming(templates.rooming_template(COMPETITION, audience, lang), COMP)
    assert result["rows"] == []
    assert result["warnings"] == []
    assert result["sheet"] == "Rooming"
    assert result["dates"] == DAYS


@pytest.mark.parametrize("lang", LANGS)
def test_filled_staff_rooming_template_reads_nights_and_sharing(lang):
    wb = book(templates.rooming_template(COMPETITION, "staff", lang))
    ws = wb["Rooming"]
    lead = len(templates.ROOMING_LEAD)
    assert [c.value for c in ws[2]][:lead] == list(templates.ROOMING_LEAD)
    assert ws.cell(row=2, column=lead + 4).value == templates.ROOMING_TAIL
    fill(ws, 3, ["Ana", "Lima", "TD", "Single", "Vegetariana", 1, 1, "OUT", "Piso alto"])
    fill(ws, 4, ["Bia", "Souza", "REF", "Double", None, 1, "OUT"])
    fill(ws, 5, ["Caio", "Rocha", "REF"])
    ws.merge_cells("D4:D5")

    result = read_rooming(_bytes(wb), COMP)
    assert result["warnings"] == []
    ana, bia, caio = result["rows"]
    assert (ana["stay"]["room_type"], ana["stay"]["check_in"], ana["stay"]["check_out"], ana["nights"]) == \
        ("Single", "2026-11-13", "2026-11-15", 2)
    assert (ana["dietary_restrictions"], ana["stay"]["comments"]) == ("Vegetariana", "Piso alto")
    assert (bia["stay"]["check_in"], bia["stay"]["check_out"], bia["is_room_holder"]) == \
        ("2026-11-13", "2026-11-14", True)
    assert (caio["stay"]["share_with_row"], caio["is_room_holder"]) == (4, False)
    assert (caio["stay"]["room_type"], caio["stay"]["check_in"], caio["stay"]["check_out"]) == \
        ("Double", "2026-11-13", "2026-11-14")
    assert result["total_nights"] == 3


def test_staff_rooming_template_without_dates_invents_none():
    content = templates.rooming_template(NO_DATES, "staff")
    result = read_rooming(content, "comp-2")
    assert result["dates"] == []
    assert [w["field"] for w in result["warnings"]] == ["nights"]
    # Las celdas quedan para completar: con la fecha escrita, se lee.
    wb = book(content)
    ws = wb["Rooming"]
    first_night = len(templates.ROOMING_LEAD) + 1
    ws.cell(row=2, column=first_night, value=datetime(2026, 11, 13))
    fill(ws, 3, ["Ana", "Lima", "TD", "Single", None, 1])
    (row,) = read_rooming(_bytes(wb), "comp-2")["rows"]
    assert (row["stay"]["check_in"], row["stay"]["check_out"]) == ("2026-11-13", "2026-11-14")


# ── Rooming list de equipo ───────────────────────────────────────────────────

@pytest.mark.parametrize("lang", LANGS)
def test_empty_team_rooming_template_only_asks_for_the_club(lang):
    result = read_rooming(templates.rooming_template(COMPETITION, "delegation", lang), COMP)
    assert result["layout"] == "team"
    assert result["rows"] == [] and result["skipped"] == []
    # La hoja de instrucciones no se reporta como "hoja sin formato".
    assert sorted(w["field"] for w in result["warnings"]) == ["name_split", "team"]


@pytest.mark.parametrize("lang", LANGS)
def test_filled_team_rooming_template_reads_rooms_and_footer(lang):
    wb = book(templates.rooming_template(COMPETITION, "delegation", lang))
    ws = wb[templates.TEAM_ROOMING_SHEET]
    header = templates.TEAM_ROOMING_HEADER_ROW
    assert [c.value for c in ws[header]] == list(templates.TEAM_ROOMING_HEADERS)
    ws[templates.TEAM_ROOMING_CLUB_CELL] = "CLUB DEMO BASQUETE"
    check_in, check_out = datetime(2026, 11, 10), datetime(2026, 11, 16)
    fill(ws, header + 1, ["101", "Doble", "Ana Lima Costa", check_in, check_out])
    fill(ws, header + 2, [None, "Doble", "Bia Souza"])
    fill(ws, header + 3, [102, "Single", "cama libre (fisioterapia)", check_in, check_out])
    footer = {ws.cell(row=r, column=1).value: r for r in range(header + 1, ws.max_row + 1)
              if ws.cell(row=r, column=1).value in templates.TEAM_ROOMING_FOOTER}
    assert len(footer) == len(templates.TEAM_ROOMING_FOOTER)
    dietary, contact, phone = (footer[label] for label in templates.TEAM_ROOMING_FOOTER)
    ws.cell(row=dietary, column=3, value="Sin maní")
    ws.cell(row=contact, column=3, value="Ana Lima Costa")
    ws.cell(row=phone, column=3, value="+55 11 90000 0000")

    result = read_rooming(_bytes(wb), COMP)
    ana, bia = result["rows"]
    assert (ana["team"], ana["stay"]["room_number"], ana["stay"]["room_type"]) == \
        ("CLUB DEMO BASQUETE", "101", "Doble")
    assert (ana["stay"]["check_in"], ana["stay"]["check_out"], ana["nights"]) == \
        ("2026-11-10", "2026-11-16", 6)
    assert (bia["stay"]["room_number"], bia["is_room_holder"], bia["stay"]["check_in"]) == \
        ("101", False, "2026-11-10")
    assert [s["label"] for s in result["skipped"]] == ["cama libre (fisioterapia)"]
    (team,) = result["teams"]
    assert (team["team"], team["people"], team["rooms"]) == ("CLUB DEMO BASQUETE", 2, 2)
    assert (team["dietary_note"], team["contact_name"], team["contact_phone"]) == \
        ("Sin maní", "Ana Lima Costa", "+55 11 90000 0000")
    assert "team" not in {w["field"] for w in result["warnings"]}


# ── Cronogramas ──────────────────────────────────────────────────────────────

SECTIONS = ["transport", "meals"]
OWN_VALUES = {
    "transport": ({"PICK UP HOTEL": time(8, 10), "RETURN HOTEL": time(10, 0)},
                  {"pickup_time": "08:10", "return_time": "10:00"}),
    "meals": ({"ALMUERZO": time(12, 30), "MERIENDA": "TAKE AWAY", "CENA": "15:30 al IN"},
              {"lunch": "12:30", "snack": "TAKE AWAY", "dinner": "15:30 al IN"}),
}


@pytest.mark.parametrize("section", SECTIONS)
@pytest.mark.parametrize("audience", ["staff", "delegation", "vip"])
@pytest.mark.parametrize("lang", LANGS)
def test_empty_schedule_template_has_the_right_shape_and_no_rows(section, audience, lang):
    content = templates.schedule_template(COMPETITION, section, audience, lang)
    # Sin filas no hay nada que importar, pero el formato ya se reconoció: el
    # error es "no trae filas", no "no encontré las columnas".
    with pytest.raises(ScheduleFormatError, match="ninguna fila"):
        read_schedule(content, section, 2026)
    assert book(content).sheetnames == [templates.SCHEDULE_SHEET[section], templates.GUIDE_SHEET[lang]]


@pytest.mark.parametrize("section", SECTIONS)
@pytest.mark.parametrize("lang", LANGS)
def test_filled_team_schedule_template_reads_trainings_and_games(section, lang):
    wb = book(templates.schedule_template(COMPETITION, section, "delegation", lang))
    ws = wb.worksheets[0]
    cols = templates.schedule_columns(section, "team")
    block = templates.schedule_blocks(section, "team", 3)[0]
    cells, expected = OWN_VALUES[section]

    training, game = block["trainings"][0], block["games"][0]
    for label, value in cells.items():
        ws.cell(row=training, column=cols[label], value=value)
        ws.cell(row=game, column=cols[label], value=value)
    ws.cell(row=training, column=cols["start"], value=time(9, 0))
    ws.cell(row=training, column=cols["end"], value=time(9, 50))
    ws.cell(row=training, column=cols["team"], value="Boca Juniors")
    ws.cell(row=game, column=cols["start"], value=time(17, 10))
    ws.cell(row=game, column=cols["team"], value="Brasilia Basquete")
    ws.cell(row=game, column=cols["away"], value="Boca Juniors")
    ws.cell(row=block["date"], column=cols["notes"], value="Congresillo técnico")

    result = read_schedule(_bytes(wb), section, 2026)
    assert (result["title"], result["subtitle"]) == ("LSB Grupo F", None)
    assert result["days"] == [
        {"date": "2026-11-13", "label": templates.day_title(0, lang), "notes": "Congresillo técnico"},
        {"date": "2026-11-14", "label": templates.day_title(1, lang), "notes": None},
        {"date": "2026-11-15", "label": templates.day_title(2, lang), "notes": None},
    ]
    first, second = result["rows"]
    assert (first["kind"], first["date"], first["start_time"], first["end_time"], first["team"]) == \
        ("training", "2026-11-13", "09:00", "09:50", "Boca Juniors")
    assert (second["kind"], second["start_time"], second["team"], second["team_b"]) == \
        ("game", "17:10", "Brasilia Basquete", "Boca Juniors")
    for row in (first, second):
        assert {field: row[field] for field in expected} == expected
    assert result["skipped"] == []
    # Los dos días sin completar avisan; nada más.
    assert [w["field"] for w in result["warnings"]] == ["rows", "rows"]


@pytest.mark.parametrize("section", SECTIONS)
@pytest.mark.parametrize("audience", ["staff", "vip"])
@pytest.mark.parametrize("lang", LANGS)
def test_filled_referee_schedule_template_reads_games(section, audience, lang):
    wb = book(templates.schedule_template(COMPETITION, section, audience, lang))
    ws = wb.worksheets[0]
    cols = templates.schedule_columns(section, "referee")
    blocks = templates.schedule_blocks(section, "referee", 3)
    cells, expected = OWN_VALUES[section]

    def game(row, tip, home, away):
        for label, value in cells.items():
            ws.cell(row=row, column=cols[label], value=value)
        ws.cell(row=row, column=cols["game"], value=tip)
        ws.cell(row=row, column=cols["team"], value=home)
        ws.cell(row=row, column=cols["away"], value=away)

    game(blocks[0]["games"][0], time(17, 10), "Brasilia Basquete", "Boca Juniors")
    game(blocks[0]["games"][1], time(20, 40), "Paisas", "Flamengo")
    game(blocks[1]["games"][0], time(16, 10), "Flamengo", "Brasilia Basquete")

    result = read_schedule(_bytes(wb), section, 2026)
    assert [(d["date"], d["label"]) for d in result["days"]] == \
        [(day, templates.day_title(i, lang)) for i, day in enumerate(DAYS)]
    assert [(r["kind"], r["date"], r["start_time"], r["team"], r["team_b"]) for r in result["rows"]] == [
        ("game", "2026-11-13", "17:10", "Brasilia Basquete", "Boca Juniors"),
        ("game", "2026-11-13", "20:40", "Paisas", "Flamengo"),
        ("game", "2026-11-14", "16:10", "Flamengo", "Brasilia Basquete"),
    ]
    for row in result["rows"]:
        assert {field: row[field] for field in expected} == expected
    assert [w["field"] for w in result["warnings"]] == ["rows"]


def _one_game(ws, cols, row):
    ws.cell(row=row, column=cols["PICK UP HOTEL"], value=time(15, 30))
    ws.cell(row=row, column=cols["RETURN HOTEL"], value=time(19, 20))
    ws.cell(row=row, column=cols.get("game") or cols["start"], value=time(17, 10))
    ws.cell(row=row, column=cols["team"], value="Paisas")
    ws.cell(row=row, column=cols["away"], value="Flamengo")


@pytest.mark.parametrize("audience,layout", [("staff", "referee"), ("delegation", "team")])
@pytest.mark.parametrize("title", ["FINAL", "Fin", "Semifinales"])
def test_day_title_can_be_a_word_that_is_also_a_column_label(audience, layout, title):
    """La plantilla invita a cambiar "DÍA 1": un día titulado FINAL no es la columna Final."""
    wb = book(templates.schedule_template(COMPETITION, "transport", audience))
    ws = wb.worksheets[0]
    cols = templates.schedule_columns("transport", layout)
    block = templates.schedule_blocks("transport", layout, 3)[0]
    ws.cell(row=block["fecha"], column=cols.get("label") or cols["start"], value=title)
    _one_game(ws, cols, block["games"][0])

    result = read_schedule(_bytes(wb), "transport", 2026)
    assert result["days"][0]["label"] == title
    (row,) = result["rows"]
    assert (row["kind"], row["start_time"], row["team"], row["team_b"], row["pickup_time"]) == \
        ("game", "17:10", "Paisas", "Flamengo", "15:30")


@pytest.mark.parametrize("audience,layout", [("staff", "referee"), ("delegation", "team")])
def test_day_without_title_does_not_borrow_a_column_label(audience, layout):
    wb = book(templates.schedule_template(COMPETITION, "transport", audience))
    ws = wb.worksheets[0]
    cols = templates.schedule_columns("transport", layout)
    block = templates.schedule_blocks("transport", layout, 3)[0]
    ws.cell(row=block["fecha"], column=cols.get("label") or cols["start"]).value = None
    _one_game(ws, cols, block["games"][0])

    result = read_schedule(_bytes(wb), "transport", 2026)
    assert result["days"][0]["label"] is None
    assert len(result["rows"]) == 1


def test_long_competition_says_the_template_is_cut_short():
    long = {**COMPETITION, "end_date": "2026-12-31"}

    def guide_text(content):
        ws = book(content)["Instrucciones"]
        return " ".join(str(c.value) for row in ws.iter_rows() for c in row if c.value)

    schedule = templates.schedule_template(long, "transport", "staff")
    assert len(templates.schedule_blocks("transport", "referee", 14)) == 14
    assert "primeros 14 días" in guide_text(schedule)
    assert "primeras 31 noches" in guide_text(templates.rooming_template(long, "staff"))
    assert "primeros 14 días" not in guide_text(templates.schedule_template(COMPETITION, "transport", "staff"))
    assert "primeras 31 noches" not in guide_text(templates.rooming_template(COMPETITION, "staff"))


def test_competition_name_cannot_become_a_formula():
    risky = {**COMPETITION, "name": "=HYPERLINK(\"http://x\")"}
    ws = book(templates.schedule_template(risky, "transport", "staff")).worksheets[0]
    assert ws["A1"].value == "'=HYPERLINK(\"http://x\")"
    assert ws["A1"].data_type == "s"


def test_schedule_template_without_dates_leaves_them_blank():
    content = templates.schedule_template(NO_DATES, "transport", "staff")
    wb = book(content)
    ws = wb.worksheets[0]
    cols = templates.schedule_columns("transport", "referee")
    blocks = templates.schedule_blocks("transport", "referee", 3)
    assert all(ws.cell(row=b["date"], column=cols["date"]).value is None for b in blocks)

    row = blocks[0]["games"][0]
    ws.cell(row=row, column=cols["date"], value=datetime(2026, 11, 13))
    ws.cell(row=row, column=cols["PICK UP HOTEL"], value=time(15, 30))
    ws.cell(row=row, column=cols["RETURN HOTEL"], value=time(19, 20))
    ws.cell(row=row, column=cols["game"], value=time(17, 10))
    ws.cell(row=row, column=cols["team"], value="Paisas")
    ws.cell(row=row, column=cols["away"], value="Flamengo")
    result = read_schedule(_bytes(wb), "transport", 2026)
    assert [d["date"] for d in result["days"]] == ["2026-11-13"]
    assert len(result["rows"]) == 1


# ── Endpoints ────────────────────────────────────────────────────────────────

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@pytest.mark.parametrize("kind,audience,filename", [
    ("manifest", "staff", "plantilla-manifiesto-staff.xlsx"),
    ("manifest", None, "plantilla-manifiesto.xlsx"),
    ("rooming", "delegation", "plantilla-rooming-delegation.xlsx"),
])
def test_import_template_endpoint_serves_the_workbook(kind, audience, filename):
    response = logistics.import_template(kind, competition_id=COMP, audience=audience, lang="es")
    assert response.media_type == XLSX
    assert filename in response.headers["content-disposition"]
    assert book(response.body).sheetnames[-1] == "Instrucciones"


def test_import_template_endpoint_rejects_what_it_does_not_know():
    with pytest.raises(HTTPException) as unknown_kind:
        logistics.import_template("schedule", competition_id=COMP, audience=None, lang="es")
    assert unknown_kind.value.status_code == 404
    with pytest.raises(HTTPException) as bad_audience:
        logistics.import_template("manifest", competition_id=COMP, audience="press", lang="es")
    assert bad_audience.value.status_code == 400
    with pytest.raises(HTTPException) as no_competition:
        logistics.import_template("manifest", competition_id="nope", audience=None, lang="es")
    assert no_competition.value.status_code == 404


def test_schedule_template_endpoint_serves_the_workbook():
    response = logistics_schedules.schedule_import_template(
        competition_id=COMP, section="meals", audience="delegation", lang="en")
    assert response.media_type == XLSX
    assert "plantilla-cronograma-meals-delegation.xlsx" in response.headers["content-disposition"]
    assert book(response.body).sheetnames == ["Comidas", "Instructions"]


def test_schedule_template_endpoint_validates_section_and_audience():
    for section, audience, status in (("lunch", "staff", 400), ("transport", "press", 400)):
        with pytest.raises(HTTPException) as error:
            logistics_schedules.schedule_import_template(
                competition_id=COMP, section=section, audience=audience, lang="es")
        assert error.value.status_code == status
    with pytest.raises(HTTPException) as missing:
        logistics_schedules.schedule_import_template(
            competition_id="nope", section="transport", audience="staff", lang="es")
    assert missing.value.status_code == 404


# ── Personal ─────────────────────────────────────────────────────────────────

from api._lib.routers import personnel as personnel_router  # noqa: E402
from api._lib.services.bulk_import import process_bulk_import  # noqa: E402

PERSON = ["Ana Lima Costa", "ana.lima@example.com", "Brasil", "+55 11 90000 0000", "AB123456", "TD"]


@pytest.mark.parametrize("lang", LANGS)
def test_empty_personnel_template_imports_nobody(lang, seeded):
    result = process_bulk_import(templates.personnel_template(lang), "plantilla-personal.xlsx")
    assert result == {"total": 0, "imported": 0, "skipped": 0, "errors": []}
    assert seeded.tables["personnel"] == []


@pytest.mark.parametrize("lang", LANGS)
def test_filled_personnel_template_imports_the_person(lang, seeded):
    wb = book(templates.personnel_template(lang))
    ws = wb.worksheets[0]
    assert [c.value for c in ws[1]] == list(templates.PERSONNEL_COLUMNS[lang])
    fill(ws, 2, PERSON)
    # Una fila más abajo, con las del medio vacías: no son errores.
    fill(ws, 6, ["Bia Souza", "bia.souza@example.com", None, None, None, "ref"])

    result = process_bulk_import(_bytes(wb), "plantilla-personal.xlsx")
    assert (result["total"], result["imported"], result["errors"]) == (2, 2, [])
    ana, bia = seeded.tables["personnel"]
    assert (ana["name"], ana["email"], ana["role"], ana["country"], ana["phone"], ana["passport"]) == \
        ("Ana Lima Costa", "ana.lima@example.com", "TD", "Brasil", "+55 11 90000 0000", "AB123456")
    assert (bia["name"], bia["role"]) == ("Bia Souza", "REF")


def test_personnel_template_offers_every_valid_role():
    from api._lib.roles import VALID_ROLES
    ws = book(templates.personnel_template("es")).worksheets[0]
    (validation,) = ws.data_validations.dataValidation
    assert validation.formula1 == '"' + ",".join(VALID_ROLES) + '"'


def test_personnel_csv_with_spanish_headers_and_semicolons(seeded):
    csv = "Nombre;Correo electrónico;País;Teléfono;Pasaporte;Cargo\n" + ";".join(PERSON) + "\n"
    result = process_bulk_import(csv.encode("utf-8-sig"), "plantilla_personal.csv")
    assert (result["imported"], result["errors"]) == (1, [])
    assert seeded.tables["personnel"][0]["email"] == "ana.lima@example.com"


def test_personnel_template_endpoint_serves_the_workbook():
    response = personnel_router.import_template(lang="en")
    assert response.media_type == XLSX
    assert "plantilla-personal.xlsx" in response.headers["content-disposition"]
    assert book(response.body).sheetnames == ["Personnel", "Instructions"]


def test_personnel_import_reads_the_data_even_if_the_guide_sheet_was_left_open(seeded):
    """Guardar parado en Instrucciones deja esa hoja como activa."""
    wb = book(templates.personnel_template("es"))
    fill(wb.worksheets[0], 2, PERSON)
    wb.active = 1
    result = process_bulk_import(_bytes(wb), "plantilla-personal.xlsx")
    assert (result["total"], result["imported"], result["errors"]) == (1, 1, [])


def test_personnel_errors_report_the_row_of_the_sheet(seeded):
    wb = book(templates.personnel_template("es"))
    ws = wb.worksheets[0]
    fill(ws, 2, PERSON)
    fill(ws, 4, ["Bia Souza", "no-es-un-correo", None, None, None, "REF"])   # la 3 queda vacía
    result = process_bulk_import(_bytes(wb), "plantilla-personal.xlsx")
    assert result["imported"] == 1
    assert [(e["row"], e["reason"]) for e in result["errors"]] == [(4, "Invalid email format")]


def test_personnel_import_rejects_the_old_xls_format():
    import asyncio

    class Upload:
        filename = "personal.xls"

        async def read(self):
            return b""

    with pytest.raises(HTTPException) as error:
        asyncio.run(personnel_router.import_personnel(file=Upload()))
    assert error.value.status_code == 400
