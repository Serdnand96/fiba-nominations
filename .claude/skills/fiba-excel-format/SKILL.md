---
name: fiba-excel-format
description: Mapeo de columnas y reglas de parsing/matching de los imports de planilla de fiba-nominations — el formato Excel multi-sport de FIBA del Training Schedule (training.py), el import de roster de personnel (bulk_import.py), los imports de logística, flight manifest y rooming list (logistics_import.py), el import de presupuesto (budget_import.py) y el import de gastos desde el ledger de Finanzas (expense_import.py). Usar para cualquier cambio de parsing/validación de Excel o CSV.
---

# Formatos de import — Excel/CSV (fiba-nominations)

Hay **cinco importers distintos**. No los confundas: viven en archivos
separados, tienen formatos distintos y alimentan tablas distintas.

| Import | Código | Endpoint | Tabla destino |
|--------|--------|----------|---------------|
| Training Schedule (multi-sport FIBA) | `api/_lib/routers/training.py::_parse_fiba_schedule` | `POST /api/training/import/excel` y `/import/preview` | `training_slots` |
| Roster de personnel | `api/_lib/services/bulk_import.py::process_bulk_import` | `POST /api/personnel/import` | `personnel` |
| Logística (flight manifest + rooming list) | `api/_lib/services/logistics_import.py` | `POST /api/logistics/import/{manifest,rooming}/{preview,commit}` | `logistics_participants`, `logistics_travel_legs`, `logistics_stays` |
| Presupuesto | `api/_lib/services/budget_import.py` | `POST /api/budget/import/lines/{preview,commit}` | `budget_lines` (+ `accounts` provisorias) |
| Gastos (ledger de Finanzas) | `api/_lib/services/expense_import.py` | `POST /api/budget/import/expenses/{preview,commit,undo}` | `expenses` (entran `paid`) |

### Plantillas descargables (`services/import_templates.py`)

Los imports de Logística y el de personnel tienen un botón "Descargar
plantilla" que baja el `.xlsx` vacío **en el formato que lee su parser**:

| Plantilla | Endpoint (GET, permiso de lectura del módulo) | Forma |
|-----------|-----------------------------------------------|-------|
| Manifiesto | `/api/logistics/import/manifest/template.xlsx?competition_id&audience&lang` | hoja de personas (+ `Teams` en `delegation`) |
| Rooming | `/api/logistics/import/rooming/template.xlsx?competition_id&audience&lang` | grilla de noches; en `delegation`, la de equipo |
| Cronograma | `/api/logistics/schedules/import/template.xlsx?competition_id&section&audience&lang` | `team` en `delegation`, `referee` en `staff` / `vip` |
| Personnel | `/api/personnel/import/template.xlsx?lang` | una fila por persona, cargo como lista |

Reglas (si tocás un parser, tocás esto en el mismo PR):

- **Los encabezados de la plantilla son los del parser.** En Logística no se
  traducen (`FECHA` no tiene alias en inglés); `lang` solo cambia la hoja de
  instrucciones y las ayudas. `tests/test_import_templates.py` completa cada
  plantilla y la pasa por su parser: cambiar un rótulo aceptado sin tocar la
  plantilla rompe ese test.
- **Sin filas de ejemplo en las hojas de datos** (se importarían). Los ejemplos
  van en la hoja `Instrucciones` / `Instructions`, que los importadores de
  Logística saltean por nombre (`GUIDE_SHEETS` + `is_guide_sheet()` en
  `logistics_import.py`): no se lee ni genera el warning de "hoja sin formato".
- **De la competencia salen solo las fechas**: una columna de noche por día en
  la rooming, un bloque `FECHA` por día en los cronogramas (tope de 31 noches y
  14 días). Sin fechas quedan celdas resaltadas en blanco: no se inventan.
- Las ayudas dentro de la hoja no pueden chocar con la detección de encabezados:
  la fila 1 de la rooming no dice "name" (el header se reconoce por contener
  `name` y `room`), y en el cronograma `referee` el título del día va **antes**
  de `Local` / `Visitante` porque el parser toma como título el primer texto de
  la fila `FECHA` que no es un rótulo.
- En la del manifiesto la hora del vuelo de salida se rotula `Departure Flight
  Time` (el parser busca `departure flight` como subcadena) y no `Departure
  Flight` como el export: con el nombre viejo la gente cargaba el número.
- Formatos de celda en **minúscula** (`dd/mm/yyyy`, `hh:mm`): Quick Look y
  Numbers leen `DD` como día del año.
- Training, Games, Presupuesto y el ledger de gastos no tienen plantilla aquí:
  Presupuesto usa su export (round-trip) y los otros llegan en el formato de
  quien los emite.

---

## 1) Training Schedule — planillas FIBA (el principal)

Soporta **dos layouts** de FIBA (2026-07): el **multi-sport** clásico y el
**Game & Practice Schedule** (p.ej. AmeriCup SA Qualifier). Se parsea con
`openpyxl` (`load_workbook(..., data_only=True)`, hoja activa) recorriendo las
filas con estado `current_date` + `in_partidos`.

### Reglas de parsing (fila por fila)

1. **Fila de fecha (header):** si alguna de las **primeras 3 columnas** contiene
   el texto `"FECHA"` (case-insensitive, trim):
   - **Layout multi-sport:** la fecha está en la siguiente celda no vacía de
     `i+1 .. i+4`, como `datetime` o string parseable (`%Y-%m-%d`, `%d/%m/%Y`,
     `%d-%m-%Y`, `%d/%m/%y`). Strings que NO parsean como fecha se ignoran (ya
     no se usan "tal cual" — antes metían labels como fecha).
   - **Layout Game & Practice:** si la fila FECHA no trae fecha, se busca un
     valor fecha en la **columna A de las 2 filas siguientes** (ahí vive la
     fecha del bloque en ese template).
   - La fila FECHA además **resetea la sección PARTIDOS** (ver punto 3).
   - Las filas antes de la primera fecha resuelta se ignoran.
2. **Hora de inicio:** columna C (índice 2). Acepta `datetime`,
   **`datetime.time`** (celdas de hora reales — así vienen en el Game &
   Practice) y strings `HH:MM`/`HH:MM:SS` (`0 ≤ h ≤ 23`, `0 ≤ m ≤ 59`). Celdas
   vacías o no-hora (`"Comienza"`, headers) saltean la fila.
3. **Sección PARTIDOS:** una celda `"PARTIDOS"` en columna C activa
   `in_partidos` y **se saltea todo hasta la próxima fila FECHA** — esas filas
   son partidos (van al módulo games), no entrenamientos. Antes solo se
   salteaba la fila divisoria y los partidos podían colarse como slots.
4. **Hora de fin:** se lee de la **columna E (índice 4)** si parsea como hora y
   es mayor que el inicio; si no, fallback **inicio + 90 min** (con wrap
   módulo 24 h: `23:30 → 01:00`, nunca `25:00`).
5. **Labels de equipo / cancha:** por índice de columna:
   - **Venue `"Estadio"`:** columnas índice **5 o 7** (el índice 6 se omite a
     propósito: en el template Game & Practice esa columna suele arrastrar
     equipos basura de torneos anteriores).
   - **Venue `"Cancha de Entrenamiento"`:** columna índice **8**.
   - Se **excluyen** los valores que son headers/ruido:
     `"Estadio"`, `"Cancha de Entrenamiento"`, `"PARTIDOS"`, `"Comienza"`.
     Los `"TBC"` **sí** se importan (slot con equipo a confirmar).
   - Cada celda con un label válido genera un slot (una fila puede producir
     varios slots: Estadio y Cancha).

### Slot resultante

```python
{
  "competition_id": <str>,   # viene del form, no de la planilla
  "date": current_date,      # "YYYY-MM-DD" (siempre fecha real parseada)
  "start_time": "HH:MM",
  "end_time": "HH:MM",       # col E si existe; si no inicio + 90 min
  "venue": "Estadio" | "Cancha de Entrenamiento",
  "team_label": <str>,       # el texto de la celda
  "sport": <str>,            # del form, default "Basketball"
}
```

### Import vs. dedup

- Límites: solo `.xlsx`/`.xls`, **máx 5 MB** (413), `require_edit("training")`.
- Dedup al insertar (en `import_excel`): clave
  **`(competition_id, date, start_time, team_label)`**.
  - Si existe → `update` de `end_time`, `venue`, `sport`, `updated_at`
    (cuenta como `skipped`).
  - Si no existe → `insert` (cuenta como `imported`).
- `/import/preview` corre **el mismo** `_parse_fiba_schedule` sin insertar y
  devuelve `{ total, preview: slots[:10] }`.

### Gotchas al modificar

- `import_excel` y `preview_excel` **comparten** `_parse_fiba_schedule`: un
  cambio en el parser afecta a ambos — verificá los dos.
- Los índices de columna están **hardcodeados**; un off-by-one rompe el import
  en silencio (no tira error, simplemente no genera slots). Corré una planilla
  real de ejemplo antes/después de tocar índices.
- La hora de fin sale de la col E con fallback a inicio + 90 min: si FIBA
  cambia la duración por defecto, es acá.
- El parser es tolerante a errores por diseño: si `_parse_fiba_schedule` lanza,
  el endpoint devuelve 400 con un mensaje genérico (no filtra detalles del
  archivo).

---

## 2) Roster de personnel — CSV/XLSX simple (`bulk_import.py`)

Import genérico de oficiales. Detecta CSV vs XLSX por extensión.

### Mapeo de columnas (`COLUMN_MAP`, headers normalizados a lower/trim)

| Header (ES/EN) | Campo |
|----------------|-------|
| `nombre` / `name` | `name` |
| `email` / `e-mail` / `correo` / `correo electrónico` | `email` |
| `país` / `pais` / `country` | `country` |
| `teléfono` / `telefono` / `phone` | `phone` |
| `pasaporte` / `passport` | `passport` |
| `rol` / `role` / `cargo` | `role` |

`correo electrónico` y `cargo` son los rótulos de la UI en español: la
plantilla vieja (un CSV armado en el navegador) los usaba y el import los
rechazaba. La plantilla actual es el `.xlsx` de `import_templates.py`.

### Validación y matching

- Columnas **requeridas**: `name`, `email`, `role` (si falta alguna → error de
  columna faltante para todo el archivo).
- `email` debe matchear `EMAIL_REGEX`.
- `role` (upper) debe ser uno de:
  `VGO`, `TD`, `REF`, `REF_INSTRUCTOR`, `VIDEO_OPERATOR`.
- **Dedup por email** (case-insensitive) contra los emails ya existentes en
  `personnel` → los duplicados se cuentan como `skipped`.
- `country_code` se deriva del país libre con `name_to_code()` (los checks de
  neutralidad de árbitros matchean por este código; nombres no reconocidos
  quedan `NULL`).
- Filas con `name`/`email` vacío o `"nan"` → van a `errors` con el nº de fila
  (1-indexed + header).
- Una fila de `.xlsx` **totalmente vacía** se saltea (las celdas con formato de
  la plantilla no son personas sin nombre).
- CSV: separador `,` o `;` según cuál abunde en la primera línea (Excel en
  español guarda con punto y coma).

Respuesta: `{ total, imported, skipped, errors: [{row, email, reason}] }`.

---

## 3) Logística — Flight Manifest y Rooming List (`logistics_import.py`)

Importers del módulo Logística (`api/_lib/services/logistics_import.py`),
expuestos en `api/_lib/routers/logistics.py`:

- `POST /api/logistics/import/manifest/preview` → `read_manifest()`
- `POST /api/logistics/import/manifest/commit` → `commit_manifest()`
- `POST /api/logistics/import/rooming/preview` → `read_rooming()`
- `POST /api/logistics/import/rooming/commit` → `commit_rooming()`

Reglas de diseño (distintas de los otros dos importers):

- **Dos pasos siempre**: el preview devuelve las filas clasificadas
  (*vinculado* / *revisar* / *nuevo*) y el commit recién escribe. El
  importador **nunca adivina**: un nombre dudoso se importa sin vincular y
  se reporta como warning (las planillas reales traen typos —
  `Guyo`/`Juyo`, `BUELVAS`/`Vuelvas` — y `Names`/`Last Name` invertidos en
  varias filas).
- **Matching difuso** contra `personnel` y `employees`
  (`_similarity` / `_possible_duplicate`).
- **Parseo tolerante** de fechas y horas (`parse_date` / `parse_time`).
- Alimenta `logistics_participants` (padrón), `logistics_travel_legs`
  (llegadas/salidas) y `logistics_stays` (hospedaje).
- También exporta: `export_manifest_xlsx()` / `export_rooming_xlsx()`
  (openpyxl directo, `GET /api/logistics/export/{manifest,rooming}.xlsx`).

El mapeo fino de columnas vive en `logistics_import.py` — **leelo antes de
tocar nada**; este resumen no reemplaza el código.

### 3a) Rooming List: dos layouts

`read_rooming` detecta el layout por el **encabezado**, no por el nombre de la
hoja. Los dos producen filas con la misma estructura interna (`first_name`,
`last_name`, `category`, `match`, `is_room_holder`, `stay{room_type,
room_number, check_in, check_out, comments, share_with_row}`, `nights`), así
que preview, matching, warnings y commit son los mismos.

| | Staff (grilla de noches) | Equipo (`Team Rooming List`) |
|---|---|---|
| Encabezado | `Name` + `Room` (fila 2) | `Hab` + `Nombre` + `Check-in` + `Check-out` (+ `Tipo`), en la fila 6 |
| Una fila es | una persona; `Name` / `Last Name` pueden venir invertidos | una persona; el **nombre completo** va en una celda |
| Noches | una columna por fecha con `1` / `OUT` | `Check-in` / `Check-out` (fechas) |
| Habitación | celda `Room` combinada verticalmente | `Hab` **solo en la primera fila** de la habitación; las filas siguientes sin número la comparten |
| Equipo | no tiene | `Club` arriba (etiqueta en A3, nombre a su derecha) → `team` |
| Categoría | `categorize(role)` | siempre `team` |
| Hojas | una | **todas** las que tengan el encabezado (una por club) |

Reglas del layout de equipo, todas con test en
`tests/test_logistics_rooming_import.py`:

- **Nombre completo**: `Apellido, Nombre` si trae coma; si no, primera palabra =
  `first_name` y el resto = `last_name`. El preview lo avisa con un warning
  `name_split` por hoja. El matching ignora el orden de las palabras, así que
  partir mal no cambia a quién se vincula.
- **Filas sin persona** (`cama libre (fisioterapia)`, `vacante`, `por confirmar`,
  o nombre vacío con `Tipo`/fechas) **no se importan**: van a `skipped`
  (`reason: not_a_person`) y a un warning. Siguen ocupando la habitación, pero
  nunca son la titular: si la cama libre es la primera fila, la titular es la
  persona que sigue.
- **Compartir**: la primera persona de la habitación es la titular
  (`is_room_holder`, la que cuenta en `total_nights`); las demás apuntan a ella
  con `share_with_row` y heredan fechas y tipo si no los repiten. Una fila en
  blanco corta la habitación. Las de 3+ siguen generando el warning `share_with`
  de `commit_rooming` (el modelo guarda parejas).
- **Pie de la hoja** (`Requisitos Alimenticios`, `Nombre`, `Firma`, `Whatsapp`):
  la fila cuyo `Hab` es texto sin dígitos y sin `Tipo` ni fechas abre el pie; ahí
  no se lee ninguna persona. Contacto y teléfono salen en `teams[]` del preview;
  los requisitos alimenticios, si están escritos, salen como warning y **no se
  asignan a nadie**.
- **Fechas** ilegibles o faltantes son warnings y la estadía se guarda con lo que
  haya (la base acepta una sola fecha). Un **check-out anterior al check-in**
  (también el que resulta de heredar el de la titular) deja **las dos fechas en
  `NULL`**: `logistics_stays_dates_check` rechaza el insert y dejaría el commit a
  medias. `commit_rooming` repite esa red para cualquier layout (la grilla de
  staff con `OUT` antes de la `1`) y avisa.
- **Varias hojas**: la clave de una fila es `(sheet, source_row)` en el commit —
  la fila 7 de un club no es la del otro—. Las hojas visibles sin el encabezado se
  avisan y se ignoran.
- **Commit**: guarda `team` en `logistics_participants` al crear y al vincular con
  uno que **no lo tenga** (nunca pisa un equipo ya cargado).
- **Hotel de la estadía** (`choose_stay_hotel`, el mismo para preview y commit y
  para los dos layouts): solo cuentan los hoteles de la audiencia de la planilla
  (`delegation` para equipo, `staff` para staff) o compartidos (`audience` NULL;
  una fila sin esa clave, base sin migrar o fake de tests, cuenta como
  compartida). En equipo, el único hotel `delegation` gana. Si no, el primario y
  si no el primero, **ordenados por nombre** (la tabla no tiene índice único de
  primarios). Sin ninguno compatible, las estadías van sin hotel. Warning
  `field: "hotel"` (con el hotel usado) cuando se eligió entre varios sin un único
  primario, hay 2+ hoteles de delegación, o quedó sin hotel; el preview además
  devuelve `hotel: {id, name}`. Requiere la migración 055 (`team`, `audience`).
- El preview agrega `layout` (`team` | `staff`), `teams[]` y `skipped[]`.

Los cuatro endpoints y los dos exports aceptan `audience` (`staff` /
`delegation` / `vip`). Importando desde la pestaña de una audiencia,
`apply_default_category()` (`api/_lib/logistics_audiences.py`) reclasifica
**solo** las filas que `categorize()` dejó en el fallback `official` y que no
matchearon contra `personnel` / `employees`.

### 3b) Cronogramas de transporte y comidas (`logistics_schedule_import.py`)

`read_schedule(content, section)` con `section` = `transport` | `meals`,
expuesto en `api/_lib/routers/logistics_schedules.py`
(`POST /api/logistics/schedules/import/{preview,commit}`). Tres planillas
reales con el mismo esqueleto de **bloques por día** (fila `FECHA` + título
del día + `Comentarios/Notas`):

| | Equipos, transporte | Equipos, comidas | Staff (árbitros) |
|---|---|---|---|
| Columnas propias | `PICK UP HOTEL`, `RETURN HOTEL` | `ALMUERZO`, `MERIENDA`, `CENA` | `PICK UP HOTEL`, `DEPARTURE TO HOTL` (sic), `PARTIDO` |
| Rótulos | en la fila **siguiente** a `FECHA` | ídem | en la fila `FECHA` |
| Filas | entrenamientos + franja `PARTIDOS` | ídem | solo partidos |

**Dos layouts, y se reconocen por la forma** (`_detect_layout`). Si la planilla
no encaja en ninguno es `ScheduleFormatError` (400): nunca se adivina, porque un
off-by-one importaría pick-ups corridos sin avisar.

| | `team` (equipos) | `referee` (árbitros) |
|---|---|---|
| Se reconoce por | columna `Comienzo` (en la fila `FECHA` o en la sub-fila de abajo) | sin `Comienzo`, rótulos visibles en la propia fila `FECHA`: en `transport` `PICK UP HOTEL` **y** `DEPARTURE TO HOTL`; en `meals` al menos una de `ALMUERZO` / `MERIENDA` / `CENA` |
| Rótulos de las columnas reales | sub-fila `PICK UP HOTEL / RETURN HOTEL / Comienzo / Final / Estadio` | la fila `FECHA` (B = pick-up, C = regreso, D = `PARTIDO`) |
| Filas | `kind='training'` + franja `PARTIDOS` (`kind='game'`) | solo `kind='game'`: F = local, H = visitante, D = hora del partido |
| Sub-fila de abajo | se lee como rótulos | **no** se lee: ya es un partido (un equipo llamado `Final` no es una columna) |
| Salida | misma forma en los dos: `title`, `subtitle`, `days`, `rows`, `skipped`, `warnings`, `columns` | |

Un pick-up sin regreso (o al revés) en la fila `FECHA` no es el layout de
árbitros. La detección es **por sección**: una planilla de comidas con forma de
staff (sin `Comienzo`, comidas en la fila `FECHA`) se sigue importando igual que
antes del layout explícito. Las columnas B:C **ocultas** de la planilla de equipos llevan los
mismos rótulos pero no cuentan: sin `Comienzo` ni columnas visibles el archivo
se rechaza en vez de leer horarios viejos.

Reglas, todas con test en `tests/test_logistics_schedule_import.py`:

- **Las columnas ocultas no existen.** Las planillas de equipos traen B:C
  ocultas con los mismos rótulos y horarios viejos. Ni se leen ni cuentan para
  detectar encabezados (`_hidden_columns`: ojo que openpyxl agrupa el rango en
  la dimensión de la primera columna, `min`/`max`).
- **Las filas tachadas en negro no se importan** (equipo local). El relleno es
  "tema 1", no un RGB: `_is_black_fill` resuelve `dk1` del tema del libro. Van
  a `skipped`, igual que las filas ocultas.
- La columna `Estadio` trae el **nombre del equipo**.
- En un partido los equipos son los textos a la derecha de la hora (las celdas
  están combinadas de a dos).
- Un bloque **hereda** del anterior las columnas que no rotula: la planilla de
  árbitros pone `PARTIDO` solo en el primer día.
- Comidas en **texto** (`TAKE AWAY`, `15:30 al IN`); pick-up/return por
  `parse_time`, y lo ilegible es warning + `NULL`.
- Sin columnas visibles de la sección → `ScheduleFormatError` (400), con la
  pista de que el archivo parece el de la otra sección.
- Un bloque con fecha que queda **sin filas** (o sin columna de hora que
  heredar) siempre deja un warning: nunca se pierde un día en silencio.
- **Título del día**: el primer texto visible de la fila `FECHA` que no rotula
  una columna (`_is_column_label`). Un día titulado `FINAL` no es la columna
  `Final`: en `team` esa columna la rotula la fila de abajo, y en `referee` no
  existe. Los rótulos propios de la sección nunca son título. `Local` /
  `Visitante` / `Home` / `Away` (los pone la plantilla) están en `_LABELS` solo
  para no ser leídos como título: los equipos se siguen leyendo por posición.
- Un texto suelto sin hora y con menos de dos equipos (pie de página, firma)
  no es un partido: warning y no se importa. Una celda `vs` entre los equipos
  no es un equipo.
- El recorrido está acotado (`_MAX_ROWS` / `_MAX_COLS`): una celda perdida en
  la fila 200.000 no pone al handler a iterar vacío.

---

## 4) Presupuesto — `budget_import.py`

Import de `budget_lines` desde el Excel que ya usa cada área
(`api/_lib/services/budget_import.py`), expuesto en
`api/_lib/routers/budget.py`:

- `POST /api/budget/import/lines/preview` → `preview()`
- `POST /api/budget/import/lines/commit` → `commit()`
- `GET /api/budget/lines/export.xlsx` → `export_lines_xlsx()` (la plantilla:
  se exporta, se edita y se vuelve a subir)

Lo que lo diferencia de los otros tres:

- **La forma se detecta, no se asume.** `analyze()` busca la fila de
  encabezado (hasta la 25) y clasifica cada columna por su texto:
  `description`, `account`, `department`, `competition`, `qty`, `monthly`,
  `escalation`, `notes`, `year:<Y>`, `amount`. Lo que queda sin rol es
  candidato a **columna de competencia**. Dos formas resultantes:
  - **lista** — una línea por fila; con columnas de año (`Annual 2027`…
    `Annual 2030`) genera una fila por año unidas por `series_id`;
  - **matriz** — ≥3 columnas sin rol con números (filas = cuentas,
    columnas = eventos). Con menos de 3 se lee como lista a propósito: las
    planillas de seguimiento traen pares `Rate | Total` que serían dos
    "eventos" inventados.
  - **lista jerárquica** — grupo con subtotal + líneas hijas (el de Comms). El
    grupo es la dimensión de competencia y **no** se importa como línea.
    `_detect_groups()` exige **dos** señales: candidata por formato (negrita o
    menos sangría que la fila de abajo) **y** que el monto sea exactamente la
    suma de las filas siguientes no reclamadas, de abajo hacia arriba para
    resolver el anidado. Solo con aritmética se rompía: "Draw 8000" coincide
    con las dos líneas de abajo y le robaba los hijos a "BCLA 100000".
  - Sin encabezados, se busca **cualquier** par de columnas `texto | número`
    con 3 aciertos seguidos (el de Comms ni usa la columna A); a igual
    cobertura gana la de más a la izquierda y se descartan las columnas de
    puros valores < 1, que son porcentajes y no plata.
- **Nunca adivina plata.** Una columna solo se vincula a una competencia con
  match **exacto** de nombre. La *contención* está topeada a 0,85 (debajo del
  umbral 0,92) porque "Women's AmeriCup" está contenido en "FIBA U16 Women's
  AmeriCup" y son eventos distintos. Lo dudoso se propone en el preview y lo
  resuelve el usuario con un desplegable (`mapping: {etiqueta → id | __general__
  | __skip__}`); lo que no se resuelve **queda afuera** y se reporta con su
  monto — **nunca** se manda a "General", que es una columna real del Excel.
- **Cuentas**: por código explícito, o por el nombre de la línea contra
  `accounts.label` (exacto, contención con ≥2 palabras, o fuzzy ≥0,90; todo
  match no exacto se reporta). Sin match se abre una cuenta provisoria
  `<DEPT>-NN` con `pending_mapping = true`, siguiendo la serie `COMP-01…28`.
- **Idempotente sin marcas**: una fila que matchea
  (año + departamento + cuenta + competencia + descripción) o que trae el `ID`
  del export **actualiza** la línea en vez de duplicarla.
- **Filas de corte**: `Total*` corta la tabla (abajo solo hay totales y notas),
  `Subtotal*` saltea la fila.
- **Scoping**: `require_edit("budget")` + `_assert_can_edit` sobre el
  departamento elegido; las filas de un departamento que el caller no puede
  editar salen como error y no se importan. `replace=true` borra lo que no vino
  en la planilla, solo dentro de esos departamentos y años, listándolo antes.

Validado contra los archivos reales del cliente: el de IT reproduce
$215.015 (2027) y el de Competitions $970.416 con las 13 columnas mapeadas —
las mismas cifras de `BUDGET_MODULE.md` §10.

---

## 5) Gastos — ledger de Finanzas (`expense_import.py`)

Import de `expenses` desde el ledger plano que exporta Finanzas, una fila por
movimiento. Solo admin general de Budget. Contrato completo en
`BUDGET_MODULE.md` §13.

- `POST /api/budget/import/expenses/preview` → `read_ledger()` + `build_plan()`
- `POST /api/budget/import/expenses/commit` → lo mismo + `commit_records()`
- `POST /api/budget/import/expenses/undo` → elimina un lote

**El servicio es puro**: `read_ledger(content, sheet)` solo lee, y
`build_plan(parsed, mapping=, catalog=, existing=, lines=)` recibe los catálogos
y los gastos existentes que le pasa el router (`_ledger_plan` en `budget.py`,
siempre por `_scoped()`). No agregues una query adentro del servicio.

### Layout real (`10.31.26.xlsx`)

Encabezado en la **fila 2**, datos desde la 3, filas vacías al final:

```
Posting Date | Account | Details | Debit (LC) | Credit (LC) | Project | Departments | Cost Center
```

El encabezado se busca por texto exacto (normalizado) en las primeras 25 filas
y en cualquier columna; el mapa está en `_ROLES`. Variantes aceptadas: `Date`,
`Description`, `Amount`, `Dept`, y sus equivalentes en español. Obligatorios:
fecha, cuenta, detalle y monto (si falta uno, `LedgerFormatError` → 400).

### Gotchas

- **`Offset Account` no es la cuenta de gasto.** Es la contrapartida (la
  tarjeta, 102430). Tiene su propio rol y va a `comments`. No la agregues al
  rol `account`: una versión del export traía solo esa columna y todo habría
  ido a una cuenta inexistente. Por eso el clasificador es propio y exacto, y
  no se reutiliza `_classify` de `budget_import.py` (que toma "offset account"
  como cuenta y "total" como monto).
- **Códigos numéricos**: Excel guarda `611000` como número. `_code()` lo pasa a
  texto sin el `.0`.
- **Fechas**: celda de fecha o texto ISO. `3/4/2026` es error a propósito
  (ledger de EE. UU., usuarios en América Latina). No uses `parse_date` de
  `logistics_import.py`, que es día-primero.
- **Monto en centavos** (`cents()`, mitad hacia arriba): `round()` redondea al
  par y `numeric(12,2)` no; con centavos la clave de duplicado y lo guardado
  coinciden.
- **Clave de duplicado** (`dedupe_key`): fecha + `text_key(detalle)` + centavos.
  `text_key` deja solo letras y números: el mismo cargo sale con espacios de
  ancho fijo, con una comilla final (`ANYDESK AMERICAS, INC"`) o en otra
  capitalización según el export. No la cambies por `norm()`: deja pasar esa
  comilla y duplica.
- **Multiconjunto, tres pasadas**: clave + cuenta + departamento, clave +
  cuenta, clave. El mismo cargo dos veces el mismo día es legítimo (Apple) y
  el ledger llegó a traer las mismas 8 filas en dos cuentas.
- **Nada se asigna solo**: departamento y proyecto sin asignar son error; la
  sugerencia de departamento sale de dónde están los duplicados, nunca del
  parecido del nombre (`ADMN` no es `admin`).
- **Fila de total**: monto sin fecha, detalle ni cuenta. Se ignora solo si
  cierra con la suma de arriba; si no, es error.
- **Créditos y negativos** no se importan (`expenses.amount` no admite
  negativos) y se listan con su total.
- **`payee_name`** sale de `VENDOR_PATTERNS` (regex sobre el detalle en
  mayúsculas) o, sin patrón, del primer tramo del detalle crudo antes de dos
  espacios. Agregar un proveedor conocido es agregar una tupla ahí.
- **`comments`** empieza con `import:ledger:<lote>.` y es único por fila
  (archivo, hoja y fila). Es la traza para las personas y lo que usa el commit
  para saber qué entró cuando un insert termina en timeout. El **deshacer no
  lo usa**: identifica el lote por el historial (`meta.import.batch`).
- **Débito y crédito en la misma fila** es error, no un débito.
- **Sugerencia de departamento**: por evidencia o por código idéntico, y nunca
  se aplica sola.
