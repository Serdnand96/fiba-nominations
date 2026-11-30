"""Plantillas .xlsx de los importadores: Logística y Personal.

Una plantilla por importador y por forma de planilla, para que nadie tenga que
adivinar el formato:

* **Manifiesto de vuelos** (`read_manifest`): una fila por persona, llegada a la
  izquierda y salida a la derecha. En Delegación suma la hoja `Teams`.
* **Rooming list** (`read_rooming`): la grilla de noches para Staff y VIP, y la
  "Team Rooming List" (una hoja por club) para Delegación.
* **Cronogramas** (`read_schedule`): transporte o comidas, en el layout `team`
  para Delegación y en el `referee` (solo partidos) para Staff y VIP.
* **Personal** (`bulk_import.process_bulk_import`): una fila por persona.

Reglas de este archivo:

* Los encabezados de las hojas de datos son **los que el parser acepta**. En
  Logística no se traducen: `FECHA` no tiene alias en inglés y `Name` / `Room`
  son los de las planillas reales. Solo se traduce la hoja de instrucciones y
  las ayudas.
* Las hojas de datos van **sin filas de ejemplo**: un ejemplo se importaría como
  una persona. Los ejemplos viven en la hoja de instrucciones, que los
  importadores saltean por nombre (`GUIDE_SHEETS` en Logística, `_GUIDE_SHEETS`
  en `bulk_import`): quien guarda parado en esa hoja la deja como activa.
* Lo que sale de la competencia son las fechas (columnas de noche, un bloque por
  día). Sin fechas cargadas quedan en blanco: no se inventa ninguna.
* Cada plantilla tiene un test que la completa y la pasa por su parser
  (`tests/test_import_templates.py`). Si cambia un parser, falla ahí.
"""
from datetime import date, datetime, timedelta
from typing import Optional

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from openpyxl.worksheet.datavalidation import DataValidation

from api._lib.logistics_audiences import categories_for
from api._lib.roles import VALID_ROLES
from api._lib.services.logistics_schedule_import import SECTIONS
from api._lib.services.xlsx_utils import safe_text, workbook_bytes

LANGS = ("es", "en")

GUIDE_SHEET = {"es": "Instrucciones", "en": "Instructions"}

# Hoja de personas del manifiesto. `read_manifest` busca "Staff" y si no toma la
# primera hoja, así que el nombre puede decir a quién es.
MANIFEST_SHEET = {None: "Staff", "staff": "Staff", "delegation": "Personas", "vip": "VIP"}
TEAMS_SHEET = "Teams"
ROOMING_SHEET = "Rooming"
TEAM_ROOMING_SHEET = "Equipo"
SCHEDULE_SHEET = {"transport": "Transporte", "meals": "Comidas"}

# (encabezado, tipo de celda). Los repetidos ("Flight #", "Comments") son a
# propósito: el parser los separa por posición, llegada primero y salida después.
MANIFEST_COLUMNS = (
    ("Name", "text"), ("Last Name", "text"), ("Role", "text"), ("Passport #", "code"),
    ("Arrival Date", "date"), ("Arrival Time", "time"), ("Flight #", "code"),
    ("Arriving Airport", "text"), ("Comments", "text"),
    ("Departure Date", "date"), ("Pick Up Time", "time"), ("Departure Flight Time", "time"),
    ("Flight #", "code"), ("Departing Airport", "text"), ("Comments", "text"),
)
_MANIFEST_GROUPS = (
    (1, 4, ("Persona", "Person")),
    (5, 9, ("Llegada", "Arrival")),
    (10, 15, ("Salida", "Departure")),
)
TEAMS_COLUMNS = (
    ("Teams", "text"), ("Pax", "int"), ("Departure Date", "date"),
    ("Departure Hotel Time", "time"), ("Departure Flight Time", "time"),
    ("Flight #", "code"), ("Departing Airport", "text"),
)

ROOMING_LEAD = ("Name", "Last Name", "Role", "Room", "Dietary Restrictions")
ROOMING_TAIL = "Comments"

TEAM_ROOMING_HEADERS = ("Hab", "Tipo", "Nombre", "Check-in", "Check-out")
TEAM_ROOMING_HEADER_ROW = 5
TEAM_ROOMING_CLUB_CELL = "B3"
TEAM_ROOMING_FOOTER = (
    "Requisitos alimenticios (alergias):", "Contacto del equipo:", "Whatsapp:",
)

SCHEDULE_OWN = {
    "transport": ("PICK UP HOTEL", "RETURN HOTEL"),
    "meals": ("ALMUERZO", "MERIENDA", "CENA"),
}
NOTES_LABEL = "Comentarios/Notas"

_MANIFEST_ROWS = 200
_ROOMING_ROWS = 150
_TEAM_ROOMING_ROWS = 30
_MAX_NIGHTS = 31
_MAX_DAYS = 14
_BLANK_NIGHTS = 7
_BLANK_DAYS = 3
_TRAINING_ROWS = 4
_GAME_ROWS = 3
_REFEREE_ROWS = 4

# En minúscula: Excel no distingue, pero Quick Look y Numbers leen `DD` como el
# día del año (el 13 de noviembre salía "317/11/2026").
_FORMATS = {"date": "dd/mm/yyyy", "time": "hh:mm", "code": "@", "int": "0"}

_NAVY = "FF0C2340"
_BAND = "FFE4EAF1"
_INPUT = "FFFFF6D6"
_UNUSED = "FFEDEDED"
_THIN = Side(style="thin", color="FFC9D1DB")
_BOX = Border(left=_THIN, right=_THIN, top=_THIN, bottom=_THIN)


def _tr(pair, lang: str) -> str:
    return pair[0] if lang == "es" else pair[1]


def check_lang(lang: Optional[str]) -> str:
    return lang if lang in LANGS else "es"


# ── Estilo ───────────────────────────────────────────────────────────────────

def _head(cell, value=None):
    if value is not None:
        cell.value = value
    cell.font = Font(bold=True, color="FFFFFFFF")
    cell.fill = PatternFill("solid", fgColor=_NAVY)
    cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    cell.border = _BOX
    return cell


def _band(cell, value=None):
    if value is not None:
        cell.value = value
    cell.font = Font(bold=True, color="FF0C2340")
    cell.fill = PatternFill("solid", fgColor=_BAND)
    cell.alignment = Alignment(horizontal="center", vertical="center")
    cell.border = _BOX
    return cell


def _input(cell, kind: Optional[str] = None, highlight: bool = False):
    """Celda para completar: con borde, y con el formato de su tipo."""
    cell.border = _BOX
    if kind in _FORMATS:
        cell.number_format = _FORMATS[kind]
    if highlight:
        cell.fill = PatternFill("solid", fgColor=_INPUT)
    return cell


def _widths(ws, widths: dict) -> None:
    for col, width in widths.items():
        letter = col if isinstance(col, str) else get_column_letter(col)
        ws.column_dimensions[letter].width = width


def _table(ws, columns, header_row: int, rows: int) -> None:
    """Fila de encabezados + `rows` filas vacías con el formato de cada columna."""
    for index, (label, kind) in enumerate(columns, start=1):
        _head(ws.cell(row=header_row, column=index), label)
        for row in range(header_row + 1, header_row + rows + 1):
            _input(ws.cell(row=row, column=index), kind)
    ws.row_dimensions[header_row].height = 30
    ws.freeze_panes = f"A{header_row + 1}"


# ── Fechas de la competencia ─────────────────────────────────────────────────

def competition_days(competition: dict, cap: int) -> list[date]:
    """Días de la competencia, del primero al último. Vacío si no tiene fechas."""
    try:
        start = date.fromisoformat(str(competition.get("start_date") or "")[:10])
    except ValueError:
        return []
    try:
        end = date.fromisoformat(str(competition.get("end_date") or "")[:10])
    except ValueError:
        end = start
    if end < start:
        end = start
    span = min((end - start).days + 1, cap)
    return [start + timedelta(days=i) for i in range(span)]


def is_truncated(competition: dict, cap: int) -> bool:
    """¿La competencia dura más de lo que entra en la plantilla?"""
    return len(competition_days(competition, 10_000)) > cap


def day_title(index: int, lang: str) -> str:
    """Título de arranque de cada bloque; la persona lo cambia por el suyo."""
    return f"{_tr(('DÍA', 'DAY'), lang)} {index + 1}"


def _as_cell_date(day: date) -> datetime:
    return datetime(day.year, day.month, day.day)


# ── Hoja de instrucciones ────────────────────────────────────────────────────

def _text_height(text: str, per_line: int = 115) -> int:
    """Alto de una fila combinada de la guía: Excel no lo ajusta solo."""
    return 16 * (1 + len(text) // per_line)


def _guide(wb: Workbook, lang: str, title, competition: dict, steps, columns, notes) -> None:
    """Hoja de instrucciones: pasos, qué va en cada columna y un ejemplo.

    La tabla de columnas es vertical a propósito (una columna por fila): así
    ningún rótulo queda alineado como un encabezado que un parser pueda leer.
    """
    ws = wb.create_sheet(GUIDE_SHEET[lang])
    wrap = Alignment(wrap_text=True, vertical="top")
    _widths(ws, {"A": 30, "B": 78, "C": 26})

    ws["A1"] = _tr(title, lang)
    ws["A1"].font = Font(bold=True, size=14, color="FF0C2340")
    name = competition.get("name")
    if name:
        ws["A2"] = safe_text(name)
        ws["A2"].font = Font(color="FF5B6675")

    row = 4
    ws.cell(row=row, column=1, value=_tr(("Cómo completarla", "How to fill it in"), lang)).font = Font(bold=True)
    row += 1
    for number, step in enumerate(steps, start=1):
        cell = ws.cell(row=row, column=1, value=f"{number}. {_tr(step, lang)}")
        cell.alignment = wrap
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=3)
        ws.row_dimensions[row].height = _text_height(cell.value)
        row += 1

    row += 1
    for col, label in enumerate((("Columna", "Column"), ("Qué va", "What goes in it"),
                                 ("Ejemplo", "Example")), start=1):
        _head(ws.cell(row=row, column=col), _tr(label, lang))
    row += 1
    for label, what, example in columns:
        ws.cell(row=row, column=1, value=label if isinstance(label, str) else _tr(label, lang)).font = Font(bold=True)
        ws.cell(row=row, column=2, value=_tr(what, lang))
        example_cell = ws.cell(row=row, column=3, value=example if isinstance(example, str) else _tr(example, lang))
        example_cell.number_format = "@"
        for col in (1, 2, 3):
            ws.cell(row=row, column=col).alignment = wrap
            ws.cell(row=row, column=col).border = _BOX
        row += 1

    row += 1
    ws.cell(row=row, column=1, value=_tr(("Ten en cuenta", "Keep in mind"), lang)).font = Font(bold=True)
    row += 1
    for note in notes:
        cell = ws.cell(row=row, column=1, value=_tr(note, lang))
        cell.alignment = wrap
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=3)
        ws.row_dimensions[row].height = _text_height(cell.value)
        row += 1


_UPLOAD_STEP = (
    "Guarda el archivo como .xlsx y súbelo en la misma pantalla donde descargaste esta plantilla. "
    "Antes de guardar verás un resumen con lo que se leyó y los avisos.",
    "Save the file as .xlsx and upload it on the same screen where you downloaded this template. "
    "You will see a summary of what was read, with any warnings, before saving.",
)
_DATE_NOTE = (
    "Las fechas van como día/mes/año (13/11/2026) y las horas en formato de 24 horas (14:35).",
    "Dates go as day/month/year (13/11/2026) and times in 24-hour format (14:35).",
)
_HEADERS_NOTE = (
    "No cambies los nombres de las columnas ni las ocultes: la importación las busca por su nombre.",
    "Do not rename or hide the columns: the import finds them by their heading.",
)


# ── Manifiesto de vuelos ─────────────────────────────────────────────────────

def manifest_template(competition: dict, audience: Optional[str] = None, lang: str = "es") -> bytes:
    categories_for(audience)  # valida
    lang = check_lang(lang)
    wb = Workbook()
    ws = wb.active
    ws.title = MANIFEST_SHEET.get(audience, "Staff")

    # Fila 1: a qué mitad pertenece cada columna. Fila 2: los encabezados.
    for first, last, label in _MANIFEST_GROUPS:
        _band(ws.cell(row=1, column=first), _tr(label, lang))
        for col in range(first + 1, last + 1):
            _band(ws.cell(row=1, column=col))
        ws.merge_cells(start_row=1, start_column=first, end_row=1, end_column=last)
    _table(ws, MANIFEST_COLUMNS, header_row=2, rows=_MANIFEST_ROWS)
    _widths(ws, {1: 18, 2: 20, 3: 16, 4: 14, 5: 13, 6: 11, 7: 12, 8: 18, 9: 26,
                 10: 13, 11: 11, 12: 13, 13: 12, 14: 18, 15: 26})

    with_teams = audience == "delegation"
    if with_teams:
        teams = wb.create_sheet(TEAMS_SHEET)
        _table(teams, TEAMS_COLUMNS, header_row=1, rows=60)
        _widths(teams, {1: 26, 2: 8, 3: 14, 4: 14, 5: 14, 6: 12, 7: 20})

    steps = [
        (f"Completa una fila por persona en la hoja {ws.title}. Una persona puede tener solo llegada "
         f"o solo salida: deja en blanco lo que no aplique.",
         f"Fill in one row per person on the {ws.title} sheet. A person can have only an arrival or "
         f"only a departure: leave blank whatever does not apply."),
        _UPLOAD_STEP,
    ]
    columns = [
        ("Name", ("Nombre de pila.", "First name."), "Ana"),
        ("Last Name", ("Apellido.", "Last name."), "Lima"),
        ("Role", ("Cargo o función de la persona.", "The person's role."), "TD"),
        ("Passport #", ("Número de pasaporte. Opcional.", "Passport number. Optional."), "AB123456"),
        ("Arrival Date", ("Fecha de llegada.", "Arrival date."), "13/11/2026"),
        ("Arrival Time", ("Hora de llegada.", "Arrival time."), "14:35"),
        (("Flight # (llegada)", "Flight # (arrival)"),
         ("Número de vuelo de llegada. También sirve para un bus o un ferry.",
          "Arrival flight number. It also works for a bus or a ferry."), "CM 417"),
        ("Arriving Airport", ("Aeropuerto o terminal de llegada.", "Arrival airport or terminal."), "MDE"),
        (("Comments (llegada)", "Comments (arrival)"),
         ("Notas de la llegada. Opcional.", "Arrival notes. Optional."), ""),
        ("Departure Date", ("Fecha de salida.", "Departure date."), "16/11/2026"),
        ("Pick Up Time", ("Hora de recogida en el hotel el día de salida.",
                          "Hotel pick-up time on the departure day."), "05:30"),
        ("Departure Flight Time", ("Hora a la que sale el vuelo.", "Time the flight departs."), "08:10"),
        (("Flight # (salida)", "Flight # (departure)"),
         ("Número de vuelo de salida.", "Departure flight number."), "CM 418"),
        ("Departing Airport", ("Aeropuerto o terminal de salida.", "Departure airport or terminal."), "MDE"),
        (("Comments (salida)", "Comments (departure)"),
         ("Notas de la salida. Opcional.", "Departure notes. Optional."), ""),
    ]
    notes = [
        _DATE_NOTE,
        _HEADERS_NOTE,
        ("Si una persona ya tenía vuelos cargados, la importación los reemplaza por los de esta planilla.",
         "If a person already had flights on record, the import replaces them with the ones in this sheet."),
        ("Una fila sin cargo, sin pasaporte y sin datos de viaje no se importa.",
         "A row with no role, no passport and no travel details is not imported."),
    ]
    if with_teams:
        notes.append((
            "La hoja Teams es opcional: una fila por delegación completa, con la cantidad de personas "
            "(Pax), la fecha y la hora del vuelo de salida, y la hora de salida del hotel "
            "(Departure Hotel Time).",
            "The Teams sheet is optional: one row per whole delegation, with its headcount (Pax), the "
            "departure date and flight time, and the time it leaves the hotel (Departure Hotel Time).",
        ))
    _guide(wb, lang, ("Plantilla del manifiesto de vuelos", "Flight manifest template"),
           competition, steps, columns, notes)
    return workbook_bytes(wb, _tr(("Plantilla del manifiesto de vuelos", "Flight manifest template"), lang))


# ── Rooming list ─────────────────────────────────────────────────────────────

_ROOMING_NOTES = (
    ("La planilla no lleva el hotel. Las estadías quedan en el hotel de la competencia (el "
     "principal, si hay más de uno) o sin hotel si todavía no hay ninguno: revísalo después de "
     "importar.",
     "The sheet does not name the hotel. Stays go to the competition's hotel (the main one, if "
     "there are several) or to no hotel if none is on record yet: check it after importing."),
    ("Si una persona ya tenía una estadía cargada, la importación la reemplaza por la de esta "
     "planilla, con los cambios hechos a mano.",
     "If a person already had a stay on record, the import replaces it with the one in this "
     "sheet, including any manual edits."),
)


def rooming_layout(audience: Optional[str]) -> str:
    """`team` (una hoja por club) para Delegación; la grilla de noches para el resto."""
    categories_for(audience)  # valida
    return "team" if audience == "delegation" else "staff"


def rooming_template(competition: dict, audience: Optional[str] = None, lang: str = "es") -> bytes:
    lang = check_lang(lang)
    if rooming_layout(audience) == "team":
        return _team_rooming_template(competition, lang)
    return _staff_rooming_template(competition, lang)


def _staff_rooming_template(competition: dict, lang: str) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = ROOMING_SHEET

    nights = competition_days(competition, _MAX_NIGHTS)
    night_count = len(nights) or _BLANK_NIGHTS
    lead = len(ROOMING_LEAD)
    last_col = lead + night_count + 1

    # La ayuda de la fila 1 no puede decir "name": la fila de encabezados se
    # reconoce por contener "name" y "room".
    hint = ws.cell(row=1, column=1, value=_tr((
        "Escribe 1 en cada noche que la persona duerme en el hotel y OUT en el día de salida. "
        "Para compartir habitación, combina las celdas Room de esas filas.",
        "Type 1 on every night the person sleeps at the hotel and OUT on the departure day. "
        "To share a room, merge the Room cells of those rows.",
    ), lang))
    hint.alignment = Alignment(wrap_text=True, vertical="center")
    hint.font = Font(italic=True, color="FF5B6675")
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=last_col)
    ws.row_dimensions[1].height = 34

    columns = [(label, "text") for label in ROOMING_LEAD]
    columns += [(None, "night")] * night_count
    columns.append((ROOMING_TAIL, "text"))
    _table(ws, columns, header_row=2, rows=_ROOMING_ROWS)
    for index in range(night_count):
        cell = ws.cell(row=2, column=lead + 1 + index)
        cell.number_format = "dd/mm"
        if nights:
            cell.value = _as_cell_date(nights[index])
        else:
            # Sin fechas en la competencia no se inventan: quedan para completar.
            cell.fill = PatternFill("solid", fgColor=_INPUT)
            cell.font = Font(bold=True, color="FF0C2340")
        for row in range(3, 3 + _ROOMING_ROWS):
            ws.cell(row=row, column=lead + 1 + index).alignment = Alignment(horizontal="center")
    ws.freeze_panes = "C3"
    _widths(ws, {1: 18, 2: 20, 3: 16, 4: 12, 5: 22, last_col: 28,
                 **{lead + 1 + i: 8 for i in range(night_count)}})

    steps = [
        ("Completa una fila por persona en la hoja Rooming.",
         "Fill in one row per person on the Rooming sheet."),
        ("En las columnas con fecha, escribe 1 en cada noche que la persona duerme en el hotel y OUT "
         "en el día de salida.",
         "In the date columns, type 1 on every night the person sleeps at the hotel and OUT on the "
         "departure day."),
        _UPLOAD_STEP,
    ]
    columns_help = [
        ("Name", ("Nombre de pila.", "First name."), "Ana"),
        ("Last Name", ("Apellido.", "Last name."), "Lima"),
        ("Role", ("Cargo o función de la persona.", "The person's role."), "TD"),
        ("Room", ("Tipo de habitación.", "Room type."), "Single"),
        ("Dietary Restrictions", ("Restricciones alimenticias. Opcional.",
                                  "Dietary restrictions. Optional."), ("Vegetariana", "Vegetarian")),
        (("Columnas con fecha", "Date columns"),
         ("Una columna por noche. Puedes agregar o quitar columnas: cada fecha del encabezado "
          "cuenta como una noche.",
          "One column per night. You can add or remove columns: every date in the heading row "
          "counts as a night."), "1 / OUT"),
        ("Comments", ("Notas de la estadía. Opcional.", "Notes about the stay. Optional."), ""),
    ]
    notes = [
        ("Para indicar que dos personas comparten habitación, combina verticalmente sus celdas de la "
         "columna Room. La primera fila es la titular y las noches se marcan solo en ella.",
         "To show that two people share a room, merge their Room cells vertically. The first row "
         "holds the room and the nights are marked only on it."),
        ("Si no marcas OUT, la salida queda el día siguiente a la última noche marcada.",
         "If you do not mark OUT, check-out is set to the day after the last marked night."),
        ("Las fechas del encabezado van como día/mes/año (13/11/2026).",
         "Heading dates go as day/month/year (13/11/2026)."),
        _HEADERS_NOTE,
        *_ROOMING_NOTES,
    ]
    if is_truncated(competition, _MAX_NIGHTS):
        notes.insert(0, (
            f"La plantilla trae las primeras {_MAX_NIGHTS} noches de la competencia. Para las que "
            f"faltan, agrega columnas con su fecha en el encabezado.",
            f"The template covers the first {_MAX_NIGHTS} nights of the competition. For the rest, "
            f"add columns with their date in the heading row.",
        ))
    if not nights:
        notes.insert(0, (
            "La competencia no tiene fechas cargadas: escribe la fecha de cada noche en las celdas "
            "resaltadas del encabezado.",
            "The competition has no dates on record: type the date of each night in the highlighted "
            "heading cells.",
        ))
    _guide(wb, lang, ("Plantilla de la rooming list", "Rooming list template"),
           competition, steps, columns_help, notes)
    return workbook_bytes(wb, _tr(("Plantilla de la rooming list", "Rooming list template"), lang))


def _team_rooming_template(competition: dict, lang: str) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = TEAM_ROOMING_SHEET

    ws["A1"] = "LISTADO DE HABITACIONES"
    ws["A1"].font = Font(bold=True, size=13, color="FF0C2340")
    ws["A1"].alignment = Alignment(horizontal="center")
    ws.merge_cells("A1:E1")

    _band(ws["A3"], "Club")
    club = ws[TEAM_ROOMING_CLUB_CELL]
    _input(club, highlight=True)
    for col in (3, 4, 5):
        _input(ws.cell(row=3, column=col), highlight=True)
    ws.merge_cells("B3:E3")

    kinds = ("code", "text", "text", "date", "date")
    header = TEAM_ROOMING_HEADER_ROW
    for index, label in enumerate(TEAM_ROOMING_HEADERS, start=1):
        _head(ws.cell(row=header, column=index), label)
        for row in range(header + 1, header + 1 + _TEAM_ROOMING_ROWS):
            _input(ws.cell(row=row, column=index), kinds[index - 1])
    ws.freeze_panes = f"A{header + 1}"

    # Pie: una fila en blanco y después los rótulos, con el valor a su derecha.
    row = header + _TEAM_ROOMING_ROWS + 2
    for label in TEAM_ROOMING_FOOTER:
        ws.cell(row=row, column=1, value=label).font = Font(bold=True)
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=2)
        for col in (3, 4, 5):
            _input(ws.cell(row=row, column=col))
        ws.cell(row=row, column=3).number_format = "@"
        ws.merge_cells(start_row=row, start_column=3, end_row=row, end_column=5)
        row += 1
    _widths(ws, {"A": 16, "B": 20, "C": 36, "D": 14, "E": 14})

    steps = [
        ("Usa una hoja por equipo. Para agregar otro equipo, duplica la hoja Equipo.",
         "Use one sheet per team. To add another team, duplicate the Equipo sheet."),
        ("Escribe el nombre del equipo en la celda resaltada, junto a Club.",
         "Type the team's name in the highlighted cell, next to Club."),
        ("Completa una fila por persona.", "Fill in one row per person."),
        _UPLOAD_STEP,
    ]
    columns = [
        ("Hab", ("Número de habitación. Escríbelo solo en la primera persona de cada habitación: "
                 "las filas siguientes sin número comparten esa habitación.",
                 "Room number. Type it only on the first person of each room: the following rows "
                 "with no number share that room."), "101"),
        ("Tipo", ("Tipo de habitación.", "Room type."), ("Doble", "Double")),
        ("Nombre", ("Nombre completo en una sola celda. También se acepta \"Apellido, Nombre\".",
                    "Full name in a single cell. \"Last name, First name\" also works."),
         "Ana Lima Costa"),
        ("Check-in", ("Fecha de entrada.", "Check-in date."), "10/11/2026"),
        ("Check-out", ("Fecha de salida.", "Check-out date."), "16/11/2026"),
    ]
    notes = [
        ("Las fechas van como día/mes/año (10/11/2026).", "Dates go as day/month/year (10/11/2026)."),
        ("No dejes filas en blanco entre personas de la misma habitación: una fila en blanco cierra "
         "la habitación.",
         "Do not leave blank rows between people in the same room: a blank row closes the room."),
        ("Una cama sin persona se escribe como \"cama libre\": ocupa la habitación y no se importa "
         "como persona.",
         "A bed with nobody in it goes as \"cama libre\": it takes up the room and is not imported "
         "as a person."),
        ("Si necesitas más filas, insértalas arriba del pie (requisitos alimenticios, contacto y "
         "WhatsApp).",
         "If you need more rows, insert them above the footer (dietary requirements, contact and "
         "WhatsApp)."),
        ("El pie es opcional. Los requisitos alimenticios se muestran como aviso al importar y no "
         "se asignan a ninguna persona.",
         "The footer is optional. Dietary requirements show up as a warning on import and are not "
         "assigned to anyone."),
        *_ROOMING_NOTES,
        _HEADERS_NOTE,
    ]
    _guide(wb, lang, ("Plantilla de la rooming list de equipo", "Team rooming list template"),
           competition, steps, columns, notes)
    return workbook_bytes(wb, _tr(("Plantilla de la rooming list de equipo",
                                   "Team rooming list template"), lang))


# ── Cronogramas ──────────────────────────────────────────────────────────────

def schedule_layout(audience: str) -> str:
    """`team` (entrenamientos y partidos) para Delegación; `referee` para el resto."""
    return "team" if audience == "delegation" else "referee"


def schedule_columns(section: str, layout: str) -> dict:
    """{campo: columna} de la plantilla. Lo usan el armado y los tests."""
    own = SCHEDULE_OWN[section]
    cols = {"date": 1}
    for index, label in enumerate(own):
        cols[label] = 2 + index
    base = 2 + len(own)
    if layout == "team":
        cols.update(start=base, end=base + 1, team=base + 2, away=base + 3, notes=base + 4)
    else:
        cols.update(game=base, label=base + 1, team=base + 2, away=base + 3, notes=base + 4)
    return cols


def schedule_blocks(section: str, layout: str, days: int) -> list[dict]:
    """Filas de cada bloque de la plantilla: `fecha`, `date`, `trainings`, `games`."""
    blocks = []
    row = 4
    for _ in range(days):
        if layout == "team":
            trainings = list(range(row + 2, row + 2 + _TRAINING_ROWS))
            band = trainings[-1] + 1
            games = list(range(band + 1, band + 1 + _GAME_ROWS))
            blocks.append({"fecha": row, "date": row + 1, "labels": row + 1,
                           "trainings": trainings, "band": band, "games": games})
        else:
            games = list(range(row + 1, row + 1 + _REFEREE_ROWS))
            blocks.append({"fecha": row, "date": row + 1, "trainings": [], "games": games})
        row = games[-1] + 2
    return blocks


def schedule_template(competition: dict, section: str, audience: str, lang: str = "es") -> bytes:
    if section not in SECTIONS:
        raise ValueError(f"section must be one of {', '.join(SECTIONS)}")
    categories_for(audience)  # valida
    lang = check_lang(lang)
    layout = schedule_layout(audience)
    own = SCHEDULE_OWN[section]
    own_kind = "time" if section == "transport" else None
    cols = schedule_columns(section, layout)
    days = competition_days(competition, _MAX_DAYS)
    blocks = schedule_blocks(section, layout, len(days) or _BLANK_DAYS)

    wb = Workbook()
    ws = wb.active
    ws.title = SCHEDULE_SHEET[section]

    # A1 es el título del cronograma (y A2, si se completa, el subtítulo).
    ws["A1"] = safe_text(competition.get("name")) or _tr(("Cronograma", "Schedule"), lang)
    ws["A1"].font = Font(bold=True, size=13, color="FF0C2340")

    for index, block in enumerate(blocks):
        day = days[index] if days else None
        day_label = day_title(index, lang)
        r0 = block["fecha"]
        _head(ws.cell(row=r0, column=cols["date"]), "FECHA")
        _head(ws.cell(row=r0, column=cols["notes"]), NOTES_LABEL)
        date_cell = _input(ws.cell(row=block["date"], column=cols["date"]), "date", highlight=day is None)
        if day is not None:
            date_cell.value = _as_cell_date(day)
        date_cell.alignment = Alignment(horizontal="center", vertical="top")
        date_cell.font = Font(bold=True)

        if layout == "team":
            # Fila FECHA: el título del día. Fila de abajo: los rótulos reales.
            first, last = cols[own[0]], cols["away"]
            for col in range(first, last + 1):
                _band(ws.cell(row=r0, column=col))
            ws.cell(row=r0, column=cols["start"], value=day_label)
            labels = block["labels"]
            for label in own:
                _head(ws.cell(row=labels, column=cols[label]), label)
            _head(ws.cell(row=labels, column=cols["start"]), "Comienzo")
            _head(ws.cell(row=labels, column=cols["end"]), "Final")
            _head(ws.cell(row=labels, column=cols["team"]), "Equipo")
            _band(ws.cell(row=labels, column=cols["away"]))
            _input(ws.cell(row=labels, column=cols["notes"]))

            band = block["band"]
            for col in range(first, last + 1):
                _band(ws.cell(row=band, column=col))
            ws.cell(row=band, column=cols["start"], value="PARTIDOS")
            ws.cell(row=band, column=cols["team"], value=_tr(("Local", "Home"), lang))
            ws.cell(row=band, column=cols["away"], value=_tr(("Visitante", "Away"), lang))
            for row in (*block["trainings"], *block["games"]):
                for label in own:
                    _input(ws.cell(row=row, column=cols[label]), own_kind)
                _input(ws.cell(row=row, column=cols["start"]), "time")
                _input(ws.cell(row=row, column=cols["end"]), "time")
                _input(ws.cell(row=row, column=cols["team"]))
                _input(ws.cell(row=row, column=cols["away"]))
            # El visitante solo existe en los partidos: en un entrenamiento esa
            # celda no se usa.
            for row in block["trainings"]:
                ws.cell(row=row, column=cols["away"]).fill = PatternFill("solid", fgColor=_UNUSED)
        else:
            # Planilla de staff: los rótulos van en la propia fila FECHA y la
            # fila de abajo ya es un partido. El título del día tiene que ser el
            # primer texto que no es un rótulo, así que va antes de Local.
            for label in own:
                _head(ws.cell(row=r0, column=cols[label]), label)
            _head(ws.cell(row=r0, column=cols["game"]), "PARTIDO")
            _band(ws.cell(row=r0, column=cols["label"]), day_label)
            _head(ws.cell(row=r0, column=cols["team"]), _tr(("Local", "Home"), lang))
            _head(ws.cell(row=r0, column=cols["away"]), _tr(("Visitante", "Away"), lang))
            for row in block["games"]:
                for label in own:
                    _input(ws.cell(row=row, column=cols[label]), own_kind)
                _input(ws.cell(row=row, column=cols["game"]), "time")
                # Bajo el título del día no va nada: lo que se escriba ahí se
                # leería como un equipo.
                ws.cell(row=row, column=cols["label"]).fill = PatternFill("solid", fgColor=_UNUSED)
                _input(ws.cell(row=row, column=cols["team"]))
                _input(ws.cell(row=row, column=cols["away"]))
            _input(ws.cell(row=block["date"], column=cols["notes"]))

    own_width = 16 if section == "transport" else 15
    widths = {cols["date"]: 14, cols["team"]: 26, cols["away"]: 26, cols["notes"]: 44}
    widths.update({cols[label]: own_width for label in own})
    if layout == "team":
        widths.update({cols["start"]: 12, cols["end"]: 12})
    else:
        widths.update({cols["game"]: 12, cols["label"]: 22})
    _widths(ws, widths)

    title = (
        ("Plantilla del cronograma de transporte", "Transport schedule template")
        if section == "transport" else
        ("Plantilla del cronograma de comidas", "Meals schedule template")
    )
    _guide(wb, lang, title, competition,
           *_schedule_help(section, layout, lang, has_dates=bool(days),
                           truncated=is_truncated(competition, _MAX_DAYS)))
    return workbook_bytes(wb, _tr(title, lang))


_UNUSED_BLOCKS_STEP = (
    "Elimina los bloques de los días que no uses: un bloque con fecha y sin filas queda en el "
    "cronograma como un día vacío. Si necesitas otro día u otra fila, copia un bloque o una fila "
    "completos.",
    "Delete the blocks of the days you do not use: a block with a date and no rows stays in the "
    "schedule as an empty day. If you need another day or another row, copy a whole block or a "
    "whole row.",
)


def _schedule_help(section: str, layout: str, lang: str, has_dates: bool, truncated: bool = False):
    first = day_title(0, lang)
    if section == "transport":
        own_help = [
            ("PICK UP HOTEL", ("Hora de recogida en el hotel.", "Hotel pick-up time."), "08:10"),
            ("RETURN HOTEL", ("Hora de regreso al hotel.", "Time of the return to the hotel."), "10:00"),
        ]
    else:
        meal = ("Una hora o un texto libre.", "A time or free text.")
        own_help = [
            ("ALMUERZO", meal, "12:30"),
            ("MERIENDA", meal, "TAKE AWAY"),
            ("CENA", meal, "15:30 al IN"),
        ]
    # En la planilla de staff el título ocupa una columna propia, que debajo
    # queda vacía (gris): un texto ahí se leería como un equipo.
    if layout == "team":
        title_help = (f"El texto \"{first}\" es el título del día. Cámbialo por el que corresponda.",
                      f"The \"{first}\" text is the day's title. Replace it with the right one.")
    else:
        title_help = (f"El texto \"{first}\" es el título del día. Cámbialo por el que corresponda y "
                      f"deja en blanco las celdas grises de abajo.",
                      f"The \"{first}\" text is the day's title. Replace it with the right one and "
                      f"leave the grey cells under it blank.")
    title_row = (("Título del día", "Day title"), title_help, ("DÍA DE PARTIDO 1", "GAME DAY 1"))
    date_help = ("FECHA", ("La fecha del día, en la celda de abajo del rótulo FECHA.",
                           "The day's date, in the cell under the FECHA label."), "13/11/2026")
    notes_help = (NOTES_LABEL, ("Notas del día. Escríbelas en la primera fila del bloque.",
                                "Notes for the day. Type them on the first row of the block."), "")

    if layout == "team":
        steps = [
            ("Cada bloque es un día: empieza en la fila FECHA y termina donde empieza el siguiente.",
             "Each block is one day: it starts at the FECHA row and ends where the next one starts."),
            ("En las filas de entrenamiento, completa la hora de inicio y de fin, el equipo y sus "
             "horarios.",
             "On the training rows, fill in the start and end time, the team and its times."),
            ("Debajo de PARTIDOS, completa la hora del partido en Comienzo, el equipo local y el "
             "visitante.",
             "Under PARTIDOS, fill in the game time under Comienzo, the home team and the away team."),
            _UNUSED_BLOCKS_STEP,
            _UPLOAD_STEP,
        ]
        columns = [
            date_help, title_row, *own_help,
            ("Comienzo / Final", ("Hora de inicio y de fin del entrenamiento. En un partido, solo la "
                                  "hora de inicio.",
                                  "Start and end time of the training. For a game, only the start "
                                  "time."), "09:00 / 09:50"),
            ("Equipo", ("El equipo que entrena. En un partido, el local; el visitante va en la "
                        "columna siguiente.",
                        "The team that trains. For a game, the home team; the away team goes in the "
                        "next column."), "Boca Juniors"),
            notes_help,
        ]
    else:
        steps = [
            ("Cada bloque es un día: empieza en la fila FECHA y termina donde empieza el siguiente.",
             "Each block is one day: it starts at the FECHA row and ends where the next one starts."),
            ("Completa una fila por partido: sus horarios, la hora del partido, el equipo local y el "
             "visitante.",
             "Fill in one row per game: its times, the game time, the home team and the away team."),
            _UNUSED_BLOCKS_STEP,
            _UPLOAD_STEP,
        ]
        columns = [
            date_help, *own_help,
            ("PARTIDO", ("Hora del partido.", "Game time."), "17:10"),
            title_row,
            (("Local / Visitante", "Home / Away"),
             ("Los dos equipos del partido.", "The two teams of the game."),
             "Paisas / Flamengo"),
            notes_help,
        ]

    notes = [
        ("Las fechas van como día/mes/año (13/11/2026) y las horas en formato de 24 horas (17:10).",
         "Dates go as day/month/year (13/11/2026) and times in 24-hour format (17:10)."),
        ("El texto de la celda A1 es el título del cronograma. Lo que escribas en A2 queda como "
         "subtítulo.",
         "The text in cell A1 is the schedule's title. Whatever you type in A2 becomes the subtitle."),
        ("Al importar se reemplaza el cronograma que ya estaba cargado en esa pantalla, con los "
         "cambios hechos a mano.",
         "Importing replaces the schedule already on that screen, including any manual edits."),
        ("Las filas ocultas o con relleno negro no se importan, y una columna oculta no se lee.",
         "Hidden rows and rows with a black fill are not imported, and a hidden column is not read."),
        ("No cambies los rótulos de las columnas: la importación las busca por su nombre.",
         "Do not rename the column labels: the import finds them by their text."),
    ]
    if truncated:
        notes.insert(0, (
            f"La plantilla trae los primeros {_MAX_DAYS} días de la competencia. Para los que "
            f"faltan, copia un bloque completo y cambia su fecha.",
            f"The template covers the first {_MAX_DAYS} days of the competition. For the rest, "
            f"copy a whole block and change its date.",
        ))
    if not has_dates:
        notes.insert(0, (
            "La competencia no tiene fechas cargadas: escribe la fecha de cada día en las celdas "
            "resaltadas. Un bloque sin fecha no se importa.",
            "The competition has no dates on record: type each day's date in the highlighted cells. "
            "A block with no date is not imported.",
        ))
    return steps, columns, notes


# ── Personal ─────────────────────────────────────────────────────────────────

PERSONNEL_SHEET = {"es": "Personal", "en": "Personnel"}
# Encabezados por idioma: los dos juegos están en `bulk_import.COLUMN_MAP`.
PERSONNEL_COLUMNS = {
    "es": ("Nombre", "Correo electrónico", "País", "Teléfono", "Pasaporte", "Cargo"),
    "en": ("Name", "Email", "Country", "Phone", "Passport", "Role"),
}
_PERSONNEL_KINDS = ("text", "text", "text", "code", "code", "text")
_PERSONNEL_ROWS = 300


def personnel_template(lang: str = "es") -> bytes:
    lang = check_lang(lang)
    wb = Workbook()
    ws = wb.active
    ws.title = PERSONNEL_SHEET[lang]
    headers = PERSONNEL_COLUMNS[lang]
    _table(ws, list(zip(headers, _PERSONNEL_KINDS)), header_row=1, rows=_PERSONNEL_ROWS)
    _widths(ws, {1: 30, 2: 32, 3: 18, 4: 20, 5: 18, 6: 18})

    # El cargo es una lista cerrada: se elige, no se escribe.
    roles = DataValidation(type="list", formula1=f'"{",".join(VALID_ROLES)}"', allow_blank=True)
    roles.error = _tr(("Elige un cargo de la lista.", "Pick a role from the list."), lang)
    roles.showErrorMessage = True
    ws.add_data_validation(roles)
    roles.add(f"F2:F{_PERSONNEL_ROWS + 1}")

    steps = [
        (f"Completa una fila por persona en la hoja {ws.title}.",
         f"Fill in one row per person on the {ws.title} sheet."),
        ("Guarda el archivo como .xlsx y súbelo en la misma pantalla donde descargaste esta plantilla.",
         "Save the file as .xlsx and upload it on the same screen where you downloaded this template."),
    ]
    required = ("Obligatorio.", "Required.")
    optional = ("Opcional.", "Optional.")
    name, email, country, phone, passport, role = headers
    columns = [
        (name, (f"Nombre completo. {required[0]}", f"Full name. {required[1]}"), "Ana Lima Costa"),
        (email, (f"Correo de la persona. {required[0]}", f"The person's email. {required[1]}"),
         "ana.lima@example.com"),
        (country, (f"País. {optional[0]}", f"Country. {optional[1]}"), "Brasil"),
        (phone, (f"Teléfono con código de país. {optional[0]}",
                 f"Phone with country code. {optional[1]}"), "+55 11 90000 0000"),
        (passport, (f"Número de pasaporte. {optional[0]}", f"Passport number. {optional[1]}"), "AB123456"),
        (role, (f"Cargo, elegido de la lista. {required[0]}", f"Role, picked from the list. {required[1]}"),
         " / ".join(VALID_ROLES)),
    ]
    notes = [
        ("Una persona cuyo correo ya está cargado no se importa de nuevo: se omite.",
         "A person whose email is already on record is not imported again: the row is skipped."),
        ("No cambies los nombres de las columnas: la importación las busca por su nombre.",
         "Do not rename the columns: the import finds them by their heading."),
    ]
    title = ("Plantilla de personal", "Personnel template")
    _guide(wb, lang, title, {}, steps, columns, notes)
    return workbook_bytes(wb, _tr(title, lang))
