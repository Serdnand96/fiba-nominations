# CLAUDE.md — Onboarding para sesiones de IA

> Leé este archivo primero si arrancás una sesión nueva sobre este repo.
> Acá está el contexto crítico para no caminar a tientas.

---

## TL;DR

Sistema admin de FIBA Americas para nominaciones de oficiales (TDs, VGOs),
training, logística, inventory, etc. Stack:

- **Frontend:** React + Vite + Tailwind, deployado como SPA estático
- **Backend:** FastAPI (Python 3.11) con gunicorn + uvicorn workers
- **DB + Auth + Storage:** Supabase (proyecto `mckaplalscnvaanukrmz`)
- **Hosting:** **DigitalOcean droplet** (NO Vercel — ver más abajo)
- **CI/CD:** GitHub Actions → SSH deploy al droplet

Dominio prod: **https://www.fibaapp.com** (con redirect 301 desde el
legacy `fibaamericascloud.com`).

---

## ⚠️ Cosas que confunden a sesiones nuevas

1. **NO está en Vercel.** `vercel.json` ya no existe (a lo sumo queda un
   `.vercel/` local, gitignoreado). El deploy real es al droplet DO.
   La migración a DO se completó en abril 2026.

2. **Los PDFs se generan con python-docx + docxtpl → LibreOffice**, no
   WeasyPrint ni templates HTML. Las cartas de nominación
   (`api/_lib/services/document_generator.py`) renderizan templates `.docx`
   con placeholders `docxtpl` y los convierten a PDF con `soffice` local
   (`USE_LOCAL_LIBREOFFICE=1`); CloudConvert quedó como fallback
   deshabilitado. **Ojo:** el export de training schedule
   (`api/_lib/routers/training.py`) es un camino aparte — arma la tabla con
   python-docx y todavía convierte vía CloudConvert únicamente (si no hay
   API key, sirve el `.docx`). Hay un **tercer camino**: el PDF operativo para
   delegaciones de Logística (`services/logistics_briefing.py`, punto 7) arma
   el `.docx` con python-docx en código y lo convierte con el LibreOffice local,
   como las cartas. Las fuentes de la conversión salen de `fonts/` (punto 20).

3. **Hay dos tablas distintas para personas:**
   - `personnel` → TDs / VGOs (oficiales que se nominan)
   - `employees` → staff interno de FIBA (no se nomina, solo aparece en
     inventario para asignar activos)

   El módulo **Evaluations** ("external staff") evalúa a `personnel`, no a
   `employees` — el "externo" es respecto de FIBA, no del sistema.

4. **`storage://nominations/X` paths** son una convención propia para
   referirse a objects en el bucket privado `nominations` de Supabase
   Storage. El backend los convierte a URLs autenticadas; el frontend
   nunca debe construir URLs públicas porque el bucket es privado.

5. **El frontend descarga PDFs vía blob + JWT**, no via `<a href>` con
   URL pública. La función está en `src/api/client.js`
   (`downloadNominationBlob`, `downloadTrainingPdf`).

6. **CSS variables hacen los tokens `fiba-*` dark-aware.** No es
   Tailwind nativo — ver `DESIGN_SYSTEM.md`. Si tocás colores, leelo
   primero.

7. **Transport ya no es un módulo: es una sección de Logística.** Desde la
   migración 025 el permiso se llama `logistics` (`transport` no existe más
   en `user_permissions`) y el módulo tiene cuatro secciones:
   - **Transporte** — vehículos, choferes, viajes. Sigue viviendo en
     `api/_lib/routers/transport.py` con prefijo `/api/transport/*`: la URL
     quedó igual porque es interna, solo cambió el permiso que exige.
   - **Hospedaje** — hoteles, rooming list y comidas.
   - **Travel Manifest** — llegadas y salidas de cada persona.
   - **Servicios** — directorio de contactos y proveedores (transporte, hotel,
     hielo, lavandería, hidratación, VIP) y salones (Media Day, charla técnica,
     PIC). Vive en `api/_lib/routers/logistics_ops.py`, que además tiene los
     adicionales de hotel y los documentos privados (más abajo).

   Hospedaje y Travel Manifest viven en `api/_lib/routers/logistics.py`; los
   cronogramas (más abajo) en `api/_lib/routers/logistics_schedules.py`. Todo cuelga de
   `logistics_participants`, el padrón de quién viene a la competencia
   (oficiales de `personnel`, staff de `employees`, VIPs y delegaciones sin
   vínculo). **No hay "Supabase Auth standalone"** ni sandbox separado:
   revisalo con el mismo checklist de permisos que cualquier otro módulo.

   Ojo con dos cosas que se ven raras y son correctas:
   - Las **noches** de la rooming list se derivan de `check_in`/`check_out`;
     la grilla `1`/`OUT` del Excel es una vista, no una tabla. El total que
     se le manda al hotel cuenta **habitaciones**, no personas: de una pareja
     que comparte cuarto, solo una fila suma (`is_room_holder`).
   - Los importadores de Excel (`services/logistics_import.py`) son de **dos
     pasos** (preview → commit) y nunca adivinan: un nombre dudoso se importa
     sin vincular y se reporta como warning. Las planillas vienen con typos
     reales (`Guyo`/`Juyo`, `BUELVAS`/`Vuelvas`) y con `Names`/`Last Name`
     invertidos en varias filas. La rooming de equipos trae filas "cama libre
     (fisioterapia)": ocupan la habitación pero no son nadie, así que se
     saltean y se reportan (`skipped` + warning) en vez de inventar una persona.

   **Cada import tiene su plantilla descargable** (`services/import_templates.py`,
   botón "Descargar plantilla" junto al archivo): el `.xlsx` vacío en el formato
   que lee su parser. La grilla de noches y los cronogramas traen además las
   fechas de la competencia (una columna por noche, un bloque `FECHA` por día). La forma sigue a la audiencia: Delegación
   recibe la rooming de equipo y el cronograma `team`; Staff y VIP, la grilla de
   noches y el `referee`. Las hojas de datos van **sin ejemplos** (se
   importarían): los ejemplos están en la hoja `Instrucciones`, que los
   importadores saltean por nombre (`GUIDE_SHEETS`). Un test completa cada
   plantilla y la pasa por su parser (`tests/test_import_templates.py`): si
   cambiás los rótulos que acepta un parser, la plantilla va en el mismo PR. El
   import de Personal tiene la suya en el mismo archivo.

   **Las secciones se dividen por audiencia** (noviembre 2026):
   `staff` (oficiales y staff FIBA), `delegation` (equipos) y `vip` (VIPs e
   invitados). Para las personas no es un dato nuevo: sale de
   `logistics_participants.category` vía `AUDIENCES` en
   `api/_lib/logistics_audiences.py`. `audience` es un parámetro **opcional** en
   participantes, movimientos, rooming, imports y exports; sin él no hay recorte,
   como antes. Es un **filtro de vista, no un permiso**: quien tiene `logistics`
   ve las tres. La flota de Transporte no se divide (un vehículo sirve a staff y
   a delegaciones).
   - **Hoteles, contactos y salones sí guardan su `audience`** (migración 055),
     y `NULL` significa **compartido**: un filtro por audiencia devuelve los de
     esa audiencia **más** los compartidos, no solo los exactos. Es lo que hace
     que una competencia con un solo hotel (todas las filas viejas) siga viéndose
     igual en las tres pestañas. Se filtra en Python (`for_audience` en
     `logistics_audiences.py`), no con `.or_()`.
   - `logistics_participants.team` es el club de la persona de una delegación
     (texto libre, como viene en la rooming). La **fila agregada** de una
     delegación ("Barbados", pax 18) sigue existiendo y es válida: `team` no la
     reemplaza, solo permite cargar a las personas una por una.

   **Los cronogramas son documentos, no una vista derivada** (migración 054,
   `logistics_schedules` + `logistics_schedule_rows`). Son las dos planillas que
   logística manda afuera: transporte (`PICK UP HOTEL` / `RETURN HOTEL`) y
   comidas (`ALMUERZO` / `MERIENDA` / `CENA`). Un documento por competencia +
   sección + audiencia + **`label`** (migración 055); transporte y comidas son
   dos documentos aunque repitan la base de entrenamientos. El `label` vacío es
   el cronograma general; "Árbitros" y "Comunicaciones" son cronogramas propios
   dentro de staff, con sus horarios y su Excel.
   - No salen de `training_slots` ni de `game_schedule` y el import **no los
     toca**: cada fila guarda su texto y sus horas, porque el pick-up no sigue
     ninguna regla y la planilla se vuelve a subir cuando cambia.
   - Reimportar **reemplaza** el documento (el Excel es la autoridad; el preview
     avisa cuántas filas pisa) y guarda el original en el bucket privado
     `nominations` bajo `logistics/schedules/`. Reemplaza **solo el de ese
     `label`**: reimportar el general no toca el de Árbitros, y un `label` nuevo
     crea otro documento. Por eso el commit devuelve el documento por id y no
     `load_schedules(...)[0]`.
   - El parser (`services/logistics_schedule_import.py`) **ignora las columnas
     ocultas** — las planillas de equipos traen B:C ocultas con los mismos
     rótulos y horarios viejos — y **no importa las filas tachadas en negro**
     (el equipo local, que no usa transporte ni hotel): las lista en el preview.
     Una sección que no encuentra sus columnas visibles es un 400, no una
     adivinanza. Reconoce **dos layouts explícitos** (`team` y `referee`, el de
     árbitros: solo partidos, con pick-up y regreso visibles en la fila `FECHA`)
     y cualquier otra forma es 400; el de rooming también tiene dos (la grilla de
     noches del staff y la "Team Rooming List" por club). Los detalles de los
     cuatro están en el skill `fiba-excel-format`.
   - Las comidas son **texto**, no hora: el hotel recibe `TAKE AWAY` y
     `15:30 al IN`.
   - En Transporte, "Cronograma" es este documento y "Viajes por vehículo" es
     el despacho de flota de siempre (`transport_trips`). No son lo mismo.

   **Traslados desde el manifiesto:** `POST /transport/trips/from-movements`
   crea un viaje `transfer` por grupo de llegadas/salidas (fecha + aeropuerto)
   y deja los tramos apuntando a su traslado (`logistics_travel_legs.trip_id`).
   La persona elige vehículo y hora en un modal; un grupo ya cubierto
   (`covered`) se saltea en vez de duplicarse.

   **Adicionales de hotel, documentos y el PDF para equipos** (migración 055,
   `logistics_ops.py`):
   - **Adicionales y cotizaciones** (`logistics_hotel_charges`) son un
     **registro operativo**: el monto es lo que informó el hotel y es
     **informativo, no suma en Budget** (punto 14: la plata real es un
     `expense`). Lo pagado se ve en el detalle del hotel en solo lectura, leído
     de `expenses` con `GET /logistics/hotels/{id}/payments` (excepción del
     punto 16). No copies esos montos a ninguna tabla de Budget.
   - **Documentos privados** (`logistics_documents`: menús de hotel, pasaportes
     de delegaciones, PDF de una cotización) van al bucket privado `nominations`
     bajo `logistics/docs/`: PDF/JPEG/PNG por magic bytes, 10 MB (413). La
     descarga es **POST a propósito** (`POST /logistics/documents/{id}/download`):
     el activity log no audita los GET y un pasaporte escaneado tiene que dejar
     rastro de quién lo bajó, mismo criterio que el W-8 (punto 25). La respuesta
     de la lista nunca lleva `file_path`.
   - El `ON DELETE CASCADE` borra la **fila** del documento pero no el objeto de
     Storage. Por eso borrar un hotel, un participante, un cargo o una
     competencia **junta las rutas antes** (`document_paths`; en la competencia,
     también el Excel original de cada cronograma) y **quita los objetos
     después** (`remove_objects`): con la fila ya borrada no habría de dónde
     sacar la ruta.
   - **PDF operativo para delegaciones** (`services/logistics_briefing.py`,
     `GET /logistics/export/delegation-briefing`): **un** documento general por
     competencia que logística le manda a todos los equipos. Por eso no lee
     participantes, pasaportes, VIPs ni staff; solo hoteles, cronogramas de
     delegación (label vacío), salones (sin PIC) y contactos operativos
     (transporte, hotel, hielo, lavandería, hidratación). Se arma con
     python-docx y se convierte con LibreOffice; si no hay `soffice` sirve el
     `.docx`. Los contactos y salones llegan a los equipos **por este PDF**, no
     por el link público (punto 8).

8. **Hay una vista pública de logística, sin auth.** `/logistica/<token>`
   (frontend) → `/api/public/logistics/<token>` (backend). Un link secreto por
   competencia, rotable y desactivable desde el panel "Compartir".
   **Publica los datos completos, número de pasaporte incluido** — fue una
   decisión explícita del cliente. Si alguna vez hay que recortar, el único
   lugar es `_redact()` en `public_logistics.py`. Los cronogramas (punto 7)
   también se publican ahí (`/schedules`), pero solo la tabla: el Excel
   original no se sirve por el link. Lo operativo del punto 7 **no se publica**:
   contactos, salones, adicionales de hotel y documentos (los escaneos de
   pasaporte incluidos; el *número* sí sale, como siempre) no tienen endpoint
   público. Lo único nuevo que sale es el `label` de cada
   cronograma, que la página usa de título cuando hay más de uno por audiencia.
   `get_rooming` también pasa los hoteles por `_redact()` (antes salía el email
   del hotel porque `build_rooming` hace un `select("*")`), y `contact_name` del
   hotel se quita igual que el email.

9. **Hay dos formas de asignar personal, y las decide `competitions.fee_type`:**
   - `per_game` → asignación **por partido** en `game_assignments` (un cargo
     por juego), solo para templates WCQ/BCLA/LSB.
   - `tournament` → el **crew del torneo** en `competition_assignments`
     (helper: `api/_lib/crew.py`) cubre los partidos y los slots de training,
     sin importar el template. Las filas por partido pasan a ser un *override*
     opcional (quién estuvo realmente en la mesa) y ahí sí puede haber más de
     una persona en el mismo cargo.
   `sync-nominations` sale del crew en modo torneo y de `game_assignments` en
   modo per-game. El crew se edita desde Games y desde el panel de Calendar.

   **El crew cubre toda la competencia, salvo que la fila diga su sede**
   (`competition_assignments.cities`, migración 059). Una ventana de la BCLA
   se juega en tres o cuatro ciudades a la vez y cada TD o VGO trabaja una:
   sin sede, los cuatro TD figuraban en los doce partidos y la sincronización
   les ponía las fechas y las sedes de toda la ventana.
   - `NULL` o vacío = toda la competencia. Es el caso de un torneo de una sola
     sede, la mayoría, y ninguna fila vieja cambió de significado.
   - La sede es la **ciudad** (`game_schedule.city`), no el grupo: Montevideo
     recibe a dos grupos en el mismo estadio con un solo TD. Es una lista
     porque una persona puede cubrir dos sedes seguidas.
   - Se compara por nombre, sin mayúsculas ni acentos (`city_key`). Si FIBA
     renombra la ciudad, la persona queda con cero partidos y **se reporta**
     (`games_covered` en el panel, `no_games` en el sync): no se adivina. El
     sync no le crea ni le toca la nominación, y la carta sale sin anfitrión
     en vez de nombrar otra ciudad. La sede vieja se puede quitar desde el
     panel aunque ya no exista.
   - Cambiar la sede **no reescribe el viaje** de una nominación que ya existe:
     el sync le actualiza las fechas de partido y "Recalcular viajes" el resto,
     como siempre.
   - **Una sola regla, `covers_game()` en `crew.py`.** La usan
     `sync-nominations`, `/nominations/prefill`, el anfitrión de la carta
     (`_host_location_for_nomination`), las tarjetas de Games y Google
     Calendar. Un lector nuevo del crew que mire partidos pasa por ahí, no
     vuelve a asumir "todos". El espejo del frontend es `src/lib/crew.js`.
   - La sede se elige en el panel de Games (`PATCH /games/crew/{id}`), que la
     muestra solo cuando la competencia tiene más de una ciudad. El panel de
     Calendar la muestra pero no la edita.
   - Siguen siendo de toda la competencia, a propósito: el padrón de logística
     (`from-crew`), la lista del checklist público y el selector de TDs de
     Training.

10. **El "Staffing Plan" NO es el crew.** `competition_staffing` (migración
    029, router `staffing.py`, panel en Games) registra a los **empleados FIBA**
    que trabajan un evento — `employees`, no `personnel`. Está deliberadamente
    fuera de `competition_assignments` porque esa tabla alimenta
    `sync-nominations`, las cartas y los fees: **un empleado FIBA no se nomina
    ni cobra window fee**. Si algún día hay que cruzarlos, el puente correcto es
    sembrar `logistics_participants` con `category = 'fiba_staff'`, no unificar
    las tablas. Permiso: `games`. El picker sale de `/staffing/candidates` y no
    de `/employees`, para no exigir el permiso `employees` a quien planifica.

    **Los viajes por año del empleado son derivados, no guardados.** La columna
    "Viajes" de Empleados (`/employees/trip-counts` y `/employees/{id}/trips`)
    se calcula al leer, sumando `competition_staffing` **y**
    `logistics_participants` y deduplicando por competencia: **un viaje = una
    competencia**, aunque la persona cubra dos funciones en el mismo evento. No
    agregar una columna contador a `employees` — habría que recalcularla en
    cada alta, baja y cambio de año. La columna "Días comp." sale del mismo
    cálculo: sábados y domingos **dentro del tramo** de cada viaje, base de los
    compensatorios. **Los feriados no se cuentan** (no hay calendario de
    feriados y varía por país de la persona).

    Los días compensatorios llevan **permiso propio `comp_days`** (migración
    030). No corresponde a una página: no tiene ruta ni entrada de sidebar,
    gobierna una columna dentro de Employees y solo usa `can_view`. El backend
    recorta `weekend_days` de la respuesta con `has_view()` (la variante de
    `auth.py` que devuelve bool en vez de tirar 403, para permisos que recortan
    datos en lugar de cerrar un endpoint).

    Hay un **segundo** permiso no-página: **`payments_approve`** (migración
    047). Tampoco tiene ruta; solo usa `can_view` y habilita pasar un pago a
    `completed` (punto 14). Los dos están en `VIEW_ONLY_MODULES` de `Users.jsx`,
    que les deshabilita la casilla de edición.

    Al agregar un permiso hay que tocar **tres** lugares: el CHECK de
    `user_permissions.module`, `MODULES` en `permissions.py` y `MODULES` en
    `src/pages/Users.jsx` (y `VIEW_ONLY_MODULES` si no es una página).

11. **Los checklists de sede son datos, no código** (migración 038,
    `checklists.py` + `public_checklists.py`). "El VGO llega a la sede y prueba
    reloj, fill & key, software, GFX y stats" es *una* plantilla
    (`checklist_templates`), editable desde el panel **Control de operación** en
    Games. Agregar la del TD o la del médico no toca el backend.

    - La corrida se engancha al **partido**, no a la sede ni al día.
    - Abrir una corrida **copia** los ítems de la plantilla a
      `game_checklist_items`. Editar la plantilla en octubre no reescribe lo que
      se firmó en agosto — por eso hay `label` duplicado, no es un descuido.
    - **El estado no se guarda.** `pending` / en curso / cerrado / con falla se
      derivan de los ítems en `run_state()`. No agregar una columna `status`.
    - Permiso `games`, el mismo del crew y del staffing plan. No es una página.
    - Hay una **tercera vista pública**, `/checklist/<token>` →
      `/api/public/checklists/<token>`. A diferencia de logística y
      availability, esta **escribe**: cada PATCH revalida la cadena ítem →
      corrida → partido → competencia contra el token, y una corrida cerrada es
      de solo lectura desde afuera (reabrirla exige permiso `games`). La firma
      se pide una vez al abrir la corrida, no ítem por ítem; `checked_source`
      distingue lo cargado en la cancha (`self`) de lo transcripto en la oficina
      (`admin`).

12. **`date`/`time` de un partido son hora LOCAL de la sede.** No UTC, no hora
    de Argentina, no la del navegador. Es lo que ve el TD en el gimnasio y lo
    que muestra la web de FIBA. El ancla para convertir a cualquier otra zona
    es `game_schedule.datetime_utc` (migración 039), que sale de
    `gameDateTimeUTC` de FIBA.

    - **Nunca sumes un offset a la hora local.** La competencia toca 16 zonas
      IANA que cambian de horario de verano en fechas distintas, y algunas no
      cambian. Convertí desde `datetime_utc`.
    - Cuidado con la fecha: México juega 20:10 local y eso es **02:10 UTC del
      día siguiente**. `datetime_utc` es timestamptz justamente por eso, y la
      card marca `+1`/`-1` cuando en la zona destino el partido cae otro día.
    - `NULL` significa que FIBA todavía no fijó horario
      (`hasTimeGameDateTime=false`); la UI muestra `--:--` en vez de inventar.
      `'00:00'` en `time` es lo mismo: relleno, no medianoche.
    - La hora del war room (Miami) vive en `src/lib/warRoom.js`, con la zona en
      una sola constante `WAR_ROOM_TZ`.

13. **FIBA no devuelve un tramo: devuelve la competencia entera.** El sync de
    calendario, partidos y resultados sale de **GDAP**
    (`gdap.fiba.basketball`, `GDAP_API_KEY`), en `services/fiba_sync.py`. Lo
    usan el botón Sync de Games (`POST /games/sync-results`) y el cron
    `scripts/fiba_sync.py` (`--live` cada 15 min, `--all` diario). Las
    **nominaciones no se sincronizan**: las hace este sistema.

    `GET /v1/competitions/{id}/games` del WC 2027 Americas Qualifiers trae los
    **84 partidos de las seis ventanas**; el de la LSB 2026 trae los 40 de
    grupos, QFs y Finals. Acá cada ventana o grupo es una **competencia
    aparte** con su crew, sus nominaciones y sus fees. Por eso, en
    `competitions` (migraciones 040, 051, 053 y 058):
    - `fiba_competition_id` → el ID de GDAP. Varias competencias nuestras lo
      comparten. `fiba_games_url` (URL o ID) sigue valiendo: el sync lo resuelve
      y lo guarda.
    - `fiba_window_code` (W1..W6) filtra por `windowCode`; `fiba_group_codes`
      (`A`, o `37,38,39,40` para un Final Four) filtra por `groupPairingCode`.
      `NULL` = sin filtro, que es lo correcto para una AmeriCup o un
      CentroBasket — la mayoría.
    - `fiba_game_numbers` (058) → filtra por `gameNumber`, el número del
      partido **dentro de su grupo**. Son las ventanas de la **BCLA**: la
      temporada entera es un solo ID (S8 = 209060), el feed no trae
      `windowCode` y `/windows` viene vacío. Cada grupo juega 9 partidos en
      tres sedes de 3, numerados del 1 al 9: `1,2,3` es la Window 1, `4,5,6` la
      2 y `7,8,9` la 3, **12 por ventana**. Los QFs (`A`, `B`, `C`) y el Final 4
      (`49`, `51`, `52`) no entran en ninguna y se separan por grupo.
    - `fiba_segment_from` / `fiba_segment_to` (053) → otro filtro: la fecha
      **local** de los partidos tiene que caer en ese rango. Se hizo para la
      BCLA y **la BCLA ya no lo usa**: el grupo A juega sus tres sedes entre
      fines de enero y febrero, así que por fecha La Asunción y Managua caían
      en la W3 y el reparto daba 9, 9 y 18. Queda para un feed que no tenga
      otro dato que separe los tramos. Van las dos
      o ninguna (400). Un partido que ya es de la competencia se sigue
      sincronizando aunque FIBA lo saque del rango, y uno que ya está en otra
      competencia no se duplica (`claimed_elsewhere` en el reporte). Ese control
      corre **siempre**, con tramo o sin él: la W1 de la S8 perdió sus fechas en
      octubre 2026 (un guardado del formulario las dejó vacías) y el cron le
      cargó los 27 partidos de W2 y W3. Una competencia sin ningún filtro
      aplicado que comparte partidos con otra queda con `fiba_sync_error`.
    - `fiba_start_date` / `fiba_end_date` → las fechas que FIBA le da al tramo.
      **No pisan** `start_date`/`end_date`: el Calendario muestra la diferencia
      y una persona la aplica (`POST /calendar/competitions/{id}/apply-fiba-dates`).
    - `fiba_synced_at` / `fiba_sync_error` → la salud del cron, visible en
      Competencias y Calendario.
    - **Qué se sigue sincronizando lo decide el tramo real**, no `end_date`
      sola: `fiba_sync.active_range()` une las fechas del equipo con las de
      FIBA, y lo usan el cron (`--live` y `--all`) y Google Calendar. La W1 de
      la S8 termina el 14 de diciembre para el equipo y tiene partidos del
      grupo A hasta el 25 de enero: con `end_date` sola el cron la daba por
      terminada y esos resultados no entraban.

    Reglas que se ven raras y son correctas:
    - **Usá la v1 de `/games`, no la v2.** La v2 no trae `windowCode` ni
      `groupPairingCode`.
    - **No filtres por `start_date`/`end_date` de la competencia.** Window 3 de
      FIBA termina el 2026-07-08 y la competencia declara hasta el 07-07: ese
      filtro se come un partido, y en el caso real ese partido tenía TD y VGO
      asignados. Los bordes de un tramo no coinciden con las fechas que carga
      el equipo, que incluyen viaje. El tramo de `fiba_segment_*` es otra cosa:
      son las fechas de los partidos, se declaran a propósito y solo cuando el
      feed no separa las ventanas.
    - Ventana, grupos y números de partido **fallan del lado seguro**: si la
      competencia declara uno pero ningún partido del feed trae ese campo, no
      filtran. Un feed sin ventanas tiene que devolver sus partidos, no cero.
      Por eso vincular las ventanas de la BCLA solo con `fiba_window_code`
      metía los 36 partidos en cada una. El filtro de fechas no tiene ese
      fallback porque todo partido definido tiene fecha.
    - Los cruces que FIBA publica **sin fecha (`0001-01-01`) o sin equipos**
      (un QF o una final todavía no definidos) no se importan: el reporte los
      cuenta en `pending_in_fiba` y entran solos cuando FIBA los complete.
    - Los equipos invertidos se reportan (`mismatches`), no se aplican: quién es
      local define la sede y el texto de las cartas.
    - "Nuevas en FIBA" (`GET /competitions/fiba/discover`) lista lo que GDAP
      tiene en Americas (`zoneId=10`) y ninguna competencia nuestra vincula.
      Solo lista; el alta la decide una persona.
      - Busca por **año en que se juega**, no por la `season` de GDAP: un
        clasificatorio lleva la temporada del torneo al que clasifica. Los
        Pre-Qualifiers de la AmeriCup 2029 (209058) son temporada 2029 y se
        jugaron en noviembre de 2026; pidiendo solo 2026-2027 no aparecían. Por
        eso se le piden a FIBA cuatro temporadas de más (`SEASON_LOOKAHEAD`) y
        el recorte por fecha se hace acá.
      - Muestra **todas las sedes** (`hosts`), no la primera: ese clasificatorio
        se jugó en Managua y en Isla Margarita.
      - `candidates` son las competencias nuestras **sin vincular en las mismas
        fechas**. Es el caso habitual: la competencia ya está cargada desde el
        calendario del año y lo que falta es el vínculo. El modal ofrece
        "Vincular" (abre su formulario con el ID puesto) en vez de crear un
        duplicado. No se vincula sola.
    - Sin `GDAP_API_KEY`, los partidos salen del feed de la web
      (`digital-api…/hapi`, `FIBA_API_KEY`), que tiene la misma forma; ventanas,
      fechas y discover necesitan GDAP.
    - Sin el filtro de ventana (hasta agosto 2026) W3 y W4 tenían 84 filas cada
      una, de las cuales 17 y 12 eran suyas; se limpiaron 139 filas. La LSB 2026
      se cargó a mano en octubre 2026 por el mismo problema, por grupo.

14. **Hay DOS tablas de gasto y el reporte suma las dos.** No son alternativas
    ni una reemplaza a la otra:
    - `payments` (migración 012) → pago a **una persona nominada a un evento**.
      `nomination_id` es NOT NULL UNIQUE: sin nominación no hay pago. De ahí
      salen los fees de TDs, VGOs y árbitros.
    - `expenses` (migración 034) → **todo lo demás**: gasto de departamento sin
      evento (licencias, internet, leasing) y gasto de evento sin persona
      (shipping, branding, seguros).

    `/budget/summary` suma las dos fuentes. Un gasto cuenta como ejecutado con
    `paid` y como comprometido con `approved`. Un pago (`new` / `in_process` /
    `completed` / `cancelled` desde la migración 047 — **`split` ya no
    existe**) es ejecutado en `completed` y comprometido en `new`; el pago
    parcial es un `in_process` con `paid_amount`, que cuenta lo pagado como
    ejecutado y el resto (`total − paid_amount`) como comprometido
    (`_payment_buckets`). `cancelled` no cuenta. Lo comprometido no descuenta
    del restante.

    El **año** de un pago no es el de cualquier fecha: `completed` → año de
    `payment_date` (o de la competencia si no tiene); abierto → año de la
    competencia (`_payment_fiscal_year`). Un ingreso, por `received_date` o
    `expected_date` según su estado (`_revenue_year`). Ver BUDGET_MODULE.md §8.

    **No metas un `nomination_id` nullable en `payments`** para unificarlas: eso
    volvería condicional el prefill desde `nominations.total`, la lógica de
    W8/bank info y el bloqueo de borrado de la migración 028.

    `expenses.hotel_id` (migración 056) es un vínculo **opcional** a
    `logistics_hotels`: exige `competition_id` y que el hotel sea de esa
    competencia (400 si no), y **no es campo financiero** — no toca
    `last_financial_edit_by` ni escribe historial, y se puede cambiar incluso en
    `paid` (el hotel suele facturar después de pagado). Es solo la etiqueta que
    deja a Logística ver qué pagó FIBA por hotel; los montos de
    `logistics_hotel_charges` no entran acá (punto 7).

    El contrato completo del módulo está en `BUDGET_MODULE.md` y se actualiza en
    el mismo PR que el código.

15. **La imputación de un pago al presupuesto es derivada, y son DOS.**
    `payments.department_code` / `account_code` (migración 036) no se piden en
    el formulario: salen del `budget_code` que el usuario ya eligió y del rol de
    la persona nominada. Y un pago aporta **dos** imputaciones, no una:

    | Concepto | Va a la cuenta | Mapeo |
    |---|---|---|
    | fee (`total` = amount + extra) | de **fees** del rol | `api/_lib/budget_accounts.py` |
    | pasaje (`airfare`, migración 013) | de **travel** del rol | el mismo archivo |
    | (departamento) | — | columna `payment_budgets.department_code` (migración **041**) |

    - **Nunca imputes el pasaje a la cuenta del fee.** Infla una línea y deja la
      otra en cero, y encima parece correcto. El plan de cuentas viene apareado:
      TD 11/12, VGO 13/14, REF 10/07, REF_INSTRUCTOR 08/09, VIDEO_OPERATOR
      29/30 (las dos últimas las crea la migración 045; antes sus pagos nacían
      sin imputar).
    - El departamento es **dato, no código**: agregar un `payment_budgets` sin
      mapear manda esos pagos a `unallocated_payments` (el ámbar del dashboard).
      El backend loguea un warning cuando pasa, pero es lo único que avisa.
    - Un valor sin mapear queda en `NULL` **a propósito**: se reporta como sin
      imputar en vez de esconderse dentro del total de un área ajena.

16. **Budget es el único módulo con filtrado por FILA.** En todos los demás un
    permiso abre o cierra el endpoint entero: quien tiene `logistics` ve toda la
    logística. Acá no alcanza — el designado de IT ve los gastos de IT y no los
    de Competitions.

    Y **no se resuelve con RLS**: el backend pega con el `service_role`, que la
    bypassa por diseño. El recorte vive en el código, en **cada** query del
    router, vía `_scoped()` (`budget.py`) contra la tabla `budget_access`.

    - Una query de budget sin `_scoped()` es un agujero **P0**, igual que un
      endpoint sin `require_view`.
    - `_scoped()` resuelve el scope y el filtro que pidió el usuario en **un
      solo** `.eq`/`.in_`: el query builder guarda un filtro por columna, así que
      encadenar dos pisa el scope en silencio. Eso sería el bypass.
    - `/budget/access/{user_id}` es **solo superadmin**: quién ve qué plata no lo
      decide alguien que ya tiene el módulo.
    - Son **tres** acciones, no dos: `_departments_for(request, action)` acepta
      `'view'` / `'edit'` / `'approve'` (columnas `can_view` / `can_edit` /
      `can_approve` de `budget_access`, la última de la migración 048).
      `can_approve` **no** se deduce de `can_edit` (el que carga y el que aprueba
      son roles distintos) y sí implica `can_view`. Nadie aprueba un gasto que
      cargó (`created_by`) ni uno cuyo último cambio de plata hizo él
      (`last_financial_edit_by`, migración 050); el superadmin puede, con
      motivo, y queda como override en el historial. Por eso `POST /budget/expenses/{id}/transition`
      y `/approve` no llevan `require_edit` en el decorador: el permiso lo decide
      la transición (punto 23).
    - Lo que no es de ningún departamento no se puede recortar por fila y queda
      para el **admin general** (superadmin o fila `'*'` con `can_edit`,
      `_assert_general_admin()`): el plan de cuentas (`POST`/`PATCH` y `remap`
      de `/budget/accounts`), borrar proveedores o cambiarles `name` / `active`,
      leer o escribir `bank_info` / `tax_id` de un proveedor (el resto ve
      `has_bank_info`) y la **carga histórica** de gastos ya pagados: de a uno
      (`POST /budget/expenses` con `status = 'paid'`) o en lote con el import
      del ledger de Finanzas (`/budget/import/expenses/{preview,commit,undo}`,
      `services/expense_import.py`, BUDGET_MODULE.md §13). El headcount y los supuestos exigen en cambio el
      departamento **Competitions**, que es lo que alimentan: verlo para los
      GET, editarlo para los PUT.
    - **Hay dos lecturas de tablas de Budget que NO pasan por `_scoped()`, a
      propósito**: `GET /budget/competitions/{id}/cost` (BUDGET_MODULE.md §9) y
      `GET /logistics/hotels/{hotel_id}/payments` (`logistics_ops.py`, permiso
      `logistics`). La segunda lee solo gastos `approved`/`paid` con `hotel_id`
      de ese hotel y devuelve una **proyección cerrada**: `record_no`,
      `description`, `amount`, `status`, `expense_date`, `payment_date`,
      `invoice_no` y el nombre del proveedor (más los totales). Nada de
      `bank_confirmation`, `payment_method`, `comments`, emails ni adjuntos.
      Logística necesita ver qué pagó FIBA por hotel sin tener acceso al
      departamento que lo imputó. Cualquier otra lectura de `expenses`,
      `payments` o `budget_*` sin `_scoped()` sigue siendo P0: no ensanches la
      proyección ni copies este patrón "porque ya hay uno".
    - **Los selectores de Budget salen del propio módulo**:
      `GET /budget/catalog/competitions` y `/budget/catalog/employees`, con el
      permiso `budget` y una proyección cerrada (nombres y fechas). La pantalla
      no llama a `/calendar/competitions` ni a `/employees`: un designado con
      `budget` y sin `employees` recibía un 403 y se quedaba sin departamentos,
      aunque su fila de `budget_access` estuviera bien. Mismo criterio que
      `/staffing/candidates` (punto 10). No son tablas de Budget, así que no
      llevan `_scoped()`.

17. **Las migraciones de Budget NO van en el deploy automático.** Son la
    **033-037**, la **041**, la **045-050**, la **056** (`expenses.hotel_id`),
    la **057** (plan de cuentas oficial de Finance: solo datos, ya aplicada) y
    la **060-061** (Officiating como departamento y el budget de pagos
    `referees` imputando ahí: solo datos, ya aplicadas)
    (las 038-040 son de otros módulos: checklists, hora UTC de los partidos,
    ventanas FIBA; la **055** es de Logística y sigue la misma regla: hoteles con
    audiencia, contactos, salones, adicionales, documentos y `label` de los
    cronogramas; la **058**, el número de partido del sync con FIBA, y la **059**,
    las sedes del crew, también). Se aplican a mano
    contra Supabase **antes** de pushear el código que las usa — si no, el
    deploy encuentra una columna que no existe. Cada archivo lo dice en su
    cabecera. El resto del schema sigue la misma convención, pero acá es
    especialmente fácil olvidarlo porque son muchas y van en orden: la 045-050
    (flujo de finanzas, octubre 2026) son cuentas del Video Operator, historial
    de estados, pipeline de pagos + `personnel_banking` + `payments_approve`,
    aprobación de gastos, notificaciones y `last_financial_edit_by/at` (quién
    tocó la plata por última vez).

    **Estado hoy (octubre 2026):** el presupuesto está cargado ($1.627.431
    para 2027, entre IT, Competitions y Comms; $280.111 para 2026, solo IT). El
    **ejecutado** tiene los 129 gastos de IT de enero a julio 2026
    (`scripts/import_it_2026.py`, $41.667) y 1 pago; sigue sin gastos de
    Competitions ni Comms y sin proveedores. Si el dashboard 2027 te da el
    ejecutado en cero, es el dato y no un bug. `personnel_banking` arranca
    vacía, nadie tiene `payments_approve` por defecto y `can_approve` solo lo
    recibe la fila `'*'` con `can_edit` (backfill de la 048): hasta que un
    superadmin los asigne en Usuarios, completar pagos y aprobar gastos queda en
    manos del superadmin.

18. **El Muro (`feed`) es el único permiso donde `can_view` ESCRIBE.** Es el
    feed interno a lo Facebook (`api/_lib/routers/feed.py`, página
    `src/pages/Feed.jsx`, ruta `/muro`, migración 043): novedades de los
    compañeros, eventos, avisos de RRHH, encuestas, reacciones y comentarios.
    Es deliberadamente el módulo menos formal del sistema, y por eso el permiso
    no sigue la regla "toda escritura lleva `require_edit`" (la otra excepción
    a esa regla es aprobar un gasto, que pide `budget:view` más `can_approve`
    del departamento en vez de `budget:edit` — punto 16):

    | Permiso | Qué habilita |
    |---|---|
    | `feed:view` | **participar**: leer, publicar, reaccionar, comentar, votar y editar/borrar lo propio |
    | `feed:edit` | **moderar**: fijar arriba, marcar una publicación como oficial, borrar ajeno |

    - Las escrituras sobre contenido propio van con el `require_view` del
      router más `_assert_can_manage()` (autor o moderador, vía `has_edit()` de
      `auth.py`, la hermana bool de `has_view()`). Lo que solo modera sí lleva
      `require_edit`. Un `require_edit` en `POST /feed/posts` dejaría el muro
      mudo para casi todos: no lo "arregles".
    - Las fotos van al bucket **público** `inventory` bajo `feed/`, como las de
      personnel. El muro no lleva documentos.
    - `author_name` es una foto al publicar (sale de `employees` por email o
      del email mismo). Renombrar al empleado no reescribe el muro.
    - La barra lateral (`/feed/sidebar`) muestra competencias próximas y quién
      viaja (`competition_staffing`) a quien tenga `feed` aunque no tenga
      `calendar`, `games` ni `employees`. Solo nombres, fechas y ciudades: es
      información de pasillo. Si alguna vez hay que recortar, es ahí.
    - Si el usuario tiene `feed`, el Muro es su página de entrada (va primero
      en `allNavItems`).

19. **El avatar del usuario vive en `user_profiles.avatar_url`** (migración
    044, router `profile.py`, prefijo `/api/me`). Es la foto de perfil de quien
    usa la plataforma: se ve en el sidebar, como autor en el Muro y en la lista
    de Usuarios. Se edita desde el modal "Mi perfil" (clic en el usuario del
    sidebar, `src/components/ProfileModal.jsx`).

    - `/me` **no lleva permiso de módulo**: es lo propio del logueado, con
      `require_user` (401 sin usuario, falla cerrado). Cada uno sube y borra
      **solo su** foto; no hay endpoint para cambiar la de otro.
    - `user_profiles` tenía fila solo para superadmins. Subir un avatar crea la
      fila del usuario **sin tocar `is_superadmin`** (queda en `false`). No usar
      esa tabla como "existe el usuario".
    - La imagen va al bucket público `inventory` bajo `avatars/<user_id>.<ext>`,
      como personnel y el muro. La URL guardada lleva `?v=<timestamp>` porque la
      key es siempre la misma y si no el navegador muestra la foto anterior.
    - En el muro la foto **no se congela** como `author_name`: se lee en vivo por
      `author_id` con `avatars_for()` (batch, sin N+1). Cambiar el avatar se ve
      en lo ya publicado.
    - El frontend recorta en cuadrado y baja a 512px (canvas) antes de subir; el
      backend igual valida tipo (sin SVG) y tamaño (2 MB).
    - **La pestaña "Avatar" no es otro camino:** genera un dibujo con DiceBear
      (`src/lib/avatars.js`, cargado con `import()` para no engordar el bundle),
      lo pasa a PNG con canvas y lo sube por el **mismo** endpoint. El backend
      no sabe si fue foto o avatar, y el bucket sigue sin SVG. Los estilos son
      MIT o "free for commercial use"; no agregar uno que exija atribución.

20. **Las cartas se convierten a PDF con las fuentes de `fonts/`, no con las
    del sistema.** El droplet no tiene Univers, IBM Plex Sans, Cochocib Script ni
    Titillium, y hasta septiembre 2026 LibreOffice las reemplazaba por DejaVu
    Sans: títulos partidos, firma de WCQ en cuatro líneas, "Gino Rullo" en texto
    plano gigante, footer de GENERIC cortado a mitad de palabra. Ahora
    `_convert_to_pdf_libreoffice()` lanza `soffice` con
    `FONTCONFIG_FILE=<repo>/fonts/fonts.conf`: las fuentes libres viven en el
    repo y los alias (`Univers → Nimbus Sans`, `Cochocib Script → Alex Brush`,
    `Calibri → Carlito`, …) viven en ese archivo. No hay nada que instalar en
    el sistema ni depende del HOME del servicio.

    - Las fuentes con licencia van a `fonts/private/` (gitignoreado) si FIBA
      las entrega; al estar presentes ganan sobre el sustituto porque los alias
      usan `<accept>`, no `<prefer>`.
    - `fonts_report()` compara las familias de un `.docx` contra `fc-match` y
      Templates lo muestra por plantilla (ok / sustituida / falta). Es el único
      aviso: la conversión "termina bien" aunque falte la fuente.
    - Las cajas de texto del footer de GENERIC ("@FIBA", "FIBA.basketball")
      llevan `Calibri` explícito en el `.docx` fuente porque LibreOffice no les
      aplica la fuente del tema de Word y con cualquier otra se parten. Si se
      reemplaza el membrete, hay que repetir ese parche.
    - Firma de BCLA y LSB: sigue siendo texto en una script (Alex Brush como
      sustituto). Una imagen escaneada sería mejor; pedirla al cliente.

21. **Generar una nominación: el sistema rellena, el usuario corrige.** Desde
    septiembre 2026 el formulario de Nominaciones prellena desde
    `GET /nominations/prefill`: defaults de la competencia, tarifa por cargo,
    fechas de partido de la competencia o de la persona (misma derivación que
    `sync-nominations`, importada de `games.py`, no duplicada). Si `window_fee`
    llega `null` al crear, el backend aplica la tarifa del cargo de cada persona.

    - **La carta no se genera con huecos.** `required_fields_for(competition)`
      exige `letter_date` y `window_fee` siempre, `confirmation_deadline` en
      cartas de nominación (WCQ/GENERIC/custom `nomination`) y al menos un
      `game_dates` en `per_game`. `POST /{id}/generate` responde **422** con
      `detail = {code: "missing_fields", missing: [...]}` (un dict, a
      propósito); bulk y `generate-pdfs` lo reportan por ítem. La vista previa
      sí renderiza igual, con header `X-Missing-Fields`, para ver qué falta.
    - Existe `PATCH /nominations/{id}` (editar) y dos previews sin persistir:
      `POST /nominations/{id}/preview` y `POST /nominations/preview` (payload
      del formulario). Ninguno toca Storage ni `status`.
    - `letter_data_for(nom)` es la única forma de armar el dict que consume
      `generate_nomination()`; lo usan nominations.py, games.py y el preview de
      Templates con nominación real. No lo vuelvas a copiar a mano.
    - Descarga en lote: `POST /nominations/download-zip`.

22. **Las plantillas subidas usan tags simples.** El usuario escribe siempre
    `{{ campo }}`: `LetterTemplate.patch_xml()` en `document_generator.py` le
    pone la `r` a los valores `RichText` antes de que docxtpl los procese, y
    resuelve alias en español (`{{ saludo }}`, `{{ partidos }}`,
    `{{ honorarios }}`, en `FRIENDLY_ALIASES`). Las listas llegan armadas en un
    solo valor multilínea (`game_list`, `fees_block`, `details_block`); los
    bucles `{%p for %}` siguen funcionando pero la UI los marca como avanzados.
    Un tipo creado desde la UI recibe el contexto **unificado** (nomination ∪
    confirmation): `kind` solo elige el starter, ya no limita los campos.
    Se puede duplicar una plantilla (`POST /templates/{key}/duplicate`) y
    previsualizar con una nominación real (`?nomination_id=`).

23. **En gastos y pagos el `status` no se edita por PATCH/PUT.** Solo cambia por
    `POST /budget/expenses/{id}/transition` y `POST /payments/{id}/transition`
    (más `/payments/bulk-status`, que aplica la misma regla ítem por ítem). Un
    PATCH/PUT con `status` es 400, y un alta nace `draft` / `new`.

    - Cada máquina es una **función pura** (`check_expense_transition` en
      `budget.py`, `check_payment_transition` en `payments.py`): recibe la fila,
      el destino, el body y los derechos del caller ya resueltos, y devuelve qué
      escribir o levanta 400 (falta un dato) / 403 (no te toca) / 409 (no existe
      esa transición). Las tablas están en BUDGET_MODULE.md §14 y en un test
      (`test_transition_table_is_the_documented_one`) que falla si cambian sin
      actualizarlo.
    - El endpoint escribe con `.eq("status", <el validado>)` (lock optimista:
      si alguien lo movió en el medio, 409), deja traza con
      `record_transition()` (`services/finance_history.py`, tabla
      `finance_status_history`, migración 046) y avisa con `notify()`.
    - Separación de funciones: nadie aprueba un gasto ni completa un pago que
      **creó o cuyo último cambio de plata hizo** (`created_by` y
      `last_financial_edit_by`, migración 050); el superadmin sí, **con
      motivo**, y queda `meta.override`. Completar un pago exige
      `payments:edit` **más** `payments_approve`, fecha, nominación no
      declinada, el CM aprobado, W-8 vigente y datos bancarios, y paga **el
      total** (`paid_amount` distinto del total → 400).
    - El pago parcial no es un estado ni un campo del PUT: es
      `POST /payments/{id}/record-partial {paid_amount, reason?}`, con el mismo
      gating que completar. El PUT ya no acepta `paid_amount`.
    - Las **ediciones de plata** (PUT de un pago con `amount` / `extra` /
      `airfare` / `budget_code`, PATCH de un gasto con campos financieros,
      `sync-amount`) y los **DELETE** también quedan en el historial: con el
      mismo status y `meta.edit`, o con `to_status = 'deleted'`.
    - No hay `approved → cancelled` en gastos ni `completed → cancelled` en
      pagos: primero se reabre. Un pago con `paid_amount > 0` no vuelve a `new`
      ni se cancela (desaparecería del ejecutado).
    - **El import del ledger crea gastos `paid` en lote y es la única forma de
      eliminar un `paid`** (`POST /budget/import/expenses/undo`): solo el lote
      importado, solo quien lo importó o un superadmin, con motivo, y solo las
      filas que siguen exactamente como entraron. Qué gastos son del lote lo
      dice el historial (`meta.import.batch`), **no** `comments`: ese campo se
      edita hasta en `paid` y dejaría meter un gasto ajeno en un lote. No es un atajo para borrar
      gastos pagados: `DELETE /budget/expenses/{id}` sigue en draft / rejected /
      cancelled. Como un `paid` casi no se corrige, el import **no asigna nada
      solo**: departamento, proyecto y cuenta desconocida los elige una persona
      en la vista previa (BUDGET_MODULE.md §13).

24. **Las notificaciones son in-app y no tienen cron ni email.** La campana
    (`src/components/NotificationsBell.jsx`) lee de `/api/me/notifications`
    (router `notifications.py`), que como `/me` va bajo **`require_user`** y sin
    permiso de módulo: **toda** query filtra por `user_id = caller`, incluido el
    UPDATE de marcar leída (una ajena da 404). Dos cosas distintas:
    - **Novedades** → tabla `notifications` (migración 049). Las escribe
      `notify()` (`services/notify.py`) en el mismo handler que produce el
      evento; es best-effort y nunca rompe el request.
    - **Pendientes** → `GET /me/notifications/pending`, **calculados en vivo**
      según los permisos del caller (gastos por aprobar, pagos sin W-8 o sin
      banco, pagos esperando al CM, recurrentes del mes). No se guardan; no
      agregues una tabla para eso.
    El front hace poll cada 60 s y al volver a la pestaña. Quién recibe qué:
    BUDGET_MODULE.md §15.

25. **`personnel_banking` vive SOLO en el router `payments`.** Es la ficha
    bancaria y el W-8/W-9 de cada persona (migración 047), bajo
    `/api/payments/personnel/{id}/banking`: hereda `require_view("payments")`,
    así que quien tiene `personnel` sin `payments` no la ve. **Nunca** la
    expongas por `personnel.py`.
    - El GET devuelve los números **enmascarados** (`****1234`) y, si la persona
      no tiene ficha, `exists: false` (no 404).
    - `POST …/banking/reveal` muestra los números completos y es **POST a
      propósito**: el middleware del `activity_log` audita POST/PUT/PATCH/DELETE,
      no los GET. No lo pases a GET.
    - Bajar el PDF del W-8 también es **POST** (`…/tax-form/download`, con
      `payments:edit`), por la misma razón.
    - El W-8 **bloquea** `completed` y `record-partial` (tiene que estar `ok` o
      `exempt`), igual que no tener datos bancarios; en `new → in_process` solo
      **advierte**. Un W-8 sin fecha de vencimiento vence el 31/12 del tercer
      año posterior a la firma; uno sin PDF cuenta como faltante. El PDF va al
      bucket privado `nominations` bajo `banking/`.
    - El export de pagos no lleva números de cuenta.

26. **Los partidos van al Google Calendar de cada usuario, no a uno
    compartido.** Migración 052, `services/google_calendar.py`, router
    `google_calendar.py` (`/api/me/google-calendar`), cron
    `scripts/google_calendar_sync.py` (cada 15 min, después del `--live` de
    FIBA). Quien tiene `calendar` o `games` conecta su cuenta desde Mi perfil →
    Google Calendar y la app le crea un calendario **secundario** propio,
    "FIBA Americas — Partidos", con los partidos de las competencias activas
    (su último día `>= hoy - 3 días`, tomando el mayor entre `end_date` y
    `fiba_end_date`, punto 13: la gracia es para que llegue el resultado del
    último partido, que en América termina cuando en UTC ya es mañana).

    - Scope `calendar.app.created`: la app solo ve los calendarios que creó.
      No pidas `calendar` ni `calendar.events` "para simplificar": eso es leer y
      escribir el calendario principal de la persona.
    - **No hay tabla de mapeo partido ↔ evento.** El ID del evento es
      `"g" + game_id sin guiones` (hex ⊂ base32hex) y el hash del contenido va en
      `extendedProperties.private.fiba_hash`: solo se escribe lo que cambió.
    - Cuando una competencia termina, sus eventos **se quedan** como historial.
      Solo se borra un evento si su partido ya no existe en `game_schedule`.
    - La hora sale de `datetime_utc` (punto 12). Sin `datetime_utc` o con el
      `'00:00'` de relleno, el partido va como evento de día completo.
    - Es lo propio del usuario: `require_user` y toda query por su `user_id`.
      Conectar y sincronizar piden además `calendar` o `games`; ver el estado y
      desconectar no (quien perdió el permiso tiene que poder cortar). El cron
      **vuelve a chequear** el permiso en cada corrida (`user_can_sync`).
    - **Una sync por usuario a la vez** (`sync_started_at`, claim atómico con
      lease de 10 min) y el `calendar_id` se guarda apenas se crea el
      calendario. Sacar cualquiera de las dos le deja calendarios duplicados a
      la persona cuando una sync se corta o el cron pisa al botón.
    - Un evento que Google rechaza no corta la sync de los demás (`failed`);
      un token revocado sí, y además borra el token guardado y avisa por la
      campana. Borrar un usuario revoca su token (`forget_user`).
    - El refresh token se guarda **cifrado** con Fernet (`GOOGLE_TOKEN_KEY`) y
      nunca vuelve al frontend. Cambiar la clave desconecta a todos.
    - El OAuth vuelve a la ruta del **frontend** `/google/callback`, que le pasa
      `code` y `state` al backend por POST con el JWT: no hay endpoint público.
      Van en el body porque el activity log guarda los query params.
    - El setup de Google Cloud y el aviso de los tokens de 7 días en modo
      *Testing* están en DEPLOYMENT.md.

27. **Los activos del Inventario tienen nombre, categoría y notas en dos
    idiomas, en columnas separadas** (migración 062): `name` / `category` /
    `notes` son el español y `name_en` / `category_en` / `notes_en` el inglés.
    No se concatenan ("Escritorio / Desk" fue un intento y se deshizo): el
    frontend elige por el idioma de la app con `assetText()` en
    `src/lib/assets.js`, y si falta la traducción muestra el español. Vale
    para la lista, el detalle, Préstamos y la página pública del QR. Los 343
    activos de la bodega NGC901 (diciembre 2026) tienen las tres traducciones;
    el resto solo español hasta que alguien las cargue desde el formulario.
    La **etiqueta de la bodega** ("Etiqueta 353.") y el **QR de la mudanza**
    ("QR bodega XXXX.") viven en `notes`, no en una columna: la búsqueda los
    lee de ahí y un número suelto busca la etiqueta exacta antes que el texto
    (`filter_by_search` en `assets.py`, `filterAssetsBySearch` en
    `src/lib/assets.js`: misma regla en los dos lados, con test).
    Los activos llevan además una **etiqueta de color** opcional (`tag`,
    migración 063: `yellow`, `red`, `green`, `blue`, `orange`, `purple`), para
    agrupar cosas que van juntas sin importar la categoría ni la unidad. Es un
    conjunto cerrado repetido en el CHECK, en `AssetTag` (schemas.py) y en
    `ASSET_TAGS` (`src/lib/assets.js`); el nombre visible sale de i18n. Es el
    único campo que el PUT de un activo vacía a propósito (`tag: null` quita la
    etiqueta; los demás `None` siguen siendo "no tocar").

    **Cada etiqueta se puede compartir con un link público** (migración 064,
    `asset_tag_links`): el botón "Compartir" aparece en Inventario al filtrar
    por una etiqueta y abre `TagSharePanel` (link, QR, desactivar, generar
    nuevo), el mismo modelo que el link de Logística (punto 8). La página es
    `/inventario/<token>` → `/api/public/assets/tag/<token>`, solo lectura, y
    muestra lo que **hoy** tiene esa etiqueta: lo que se marca o desmarca
    aparece o desaparece solo. Publica **foto, número de etiqueta, nombre y
    categoría** (ES/EN) y nada más: ni ubicación en la bodega, ni condición,
    ni notas, ni n.º de serie (decisión del cliente). Si hay que sumar un campo
    es `_TAG_PUBLIC_FIELDS` en `public_assets.py`. **La foto es una copia**,
    `inventory/shared/<nombre>-<etiqueta>.jpg` (`public_photo_url` /
    `public_photo_source` en `assets`), nunca `photo_url`: esa URL lleva el id
    del activo y con el id se abre `/asset/<id>`, la ficha del QR, que sí
    muestra ubicación, serie, estado y préstamo. El link rehace la copia
    cuando cambia la foto (subir una pone `public_photo_source` en NULL) o el
    nombre. Los endpoints del panel
    (`/assets/tag-links/{tag}`) piden `require_edit("assets")`, también el GET:
    devuelve el secreto.

---

## 🗺️ Mapa del repo

```
fiba-nominations/
├── CLAUDE.md                  ← este archivo
├── README.md                  ← overview general
├── ARCHITECTURE.md            ← sistema completo
├── DEPLOYMENT.md              ← GH Actions → droplet
├── DEVELOPMENT.md             ← correr local
├── DESIGN_SYSTEM.md           ← tokens / componentes UI
├── SECURITY_RUNBOOK.md        ← acciones manuales pendientes (Supabase, DNS)
├── PAYMENTS_MODULE.md         ← análisis del legacy vbills (histórico; la
│                                 implementación final difiere — ver nota adentro)
├── BUDGET_MODULE.md           ← contrato del módulo Budget (schema, endpoints,
│                                 scoping por departamento, datos cargados)
├── GLOSARIO_CUENTAS.md        ← las 112 cuentas de gasto del plan de Finance:
│                                 qué se imputa en cada una y qué falta confirmar
├── LSB_LETTER_SPEC.md         ← la carta de LSB: su texto, su membrete y por qué
│                                 el starter de `confirmation` no es el de LSB
├── MANUAL_USUARIO.md          ← manual para usuarios finales (y su PDF exportado
│                                 a mano, Manual_Usuario_FIBA.pdf)
├── .claude/                   ← subagentes + skills para sesiones de IA (ver abajo)
├── deploy/                    ← referencias versionadas de nginx y systemd +
│                                 MANUAL_ACTIONS_2026-08.md (auditoría del droplet)
│
├── api/                       ← FastAPI backend
│   ├── index.py               ← entry, middleware, mounting routers
│   └── _lib/
│       ├── auth.py            ← require_view, require_edit, require_user, has_view/has_edit
│       ├── database.py        ← lightweight supabase client (httpx)
│       ├── crew.py            ← crew del torneo (competition_assignments) y qué partidos cubre cada uno (punto 9)
│       ├── travel.py          ← sede y fechas de viaje derivadas de los partidos
│       ├── budget_accounts.py ← rol → cuenta de fees / de travel (payments ↔ budget)
│       ├── logistics_audiences.py ← staff / delegation / vip → categorías del padrón; for_audience (punto 7)
│       ├── finance_years.py   ← a qué año cae un pago (budget y la cola de payments)
│       ├── routers/           ← uno por módulo (nominations, training, …) + notifications (/me)
│       └── services/
│           ├── document_generator.py  ← docx (docxtpl) → pdf (LibreOffice)
│           ├── expense_import.py      ← lee el ledger de Finanzas y arma el plan de gastos a importar (punto 23)
│           ├── fiba_sync.py           ← sync con FIBA GDAP: partidos, resultados, fechas (punto 13)
│           ├── finance_history.py     ← record_transition(s) / history_for (punto 23)
│           ├── google_calendar.py     ← OAuth + sync de partidos al Google Calendar de cada usuario (punto 26)
│           ├── import_templates.py    ← plantillas .xlsx de los imports de Logística y Personal (punto 7)
│           ├── logistics_briefing.py  ← PDF operativo para delegaciones: python-docx → LibreOffice (punto 7)
│           ├── logistics_schedule_import.py ← lee los cronogramas de transporte y comidas (punto 7)
│           ├── notify.py              ← notify(), budget_approvers_for, module_editors (punto 24)
│           └── xlsx_utils.py          ← helpers de los exports .xlsx nuevos
│
├── src/                       ← React frontend
│   ├── App.jsx                ← shell (sidebar + topbar + router)
│   ├── pages/                 ← una por ruta
│   │   ├── budget/            ← pestañas de Budget, editores, scope.jsx (BudgetScopeContext)
│   │   └── payments/          ← Cola, Por evento, PaymentDrawer, BulkStatusModal
│   ├── components/
│   │   ├── ui/                ← Button, Input, Table, Tabs, Drawer, … (DS primitivos)
│   │   ├── charts/            ← BudgetCharts (recharts, chunk `charts`, solo con React.lazy)
│   │   └── brand/             ← Logo.jsx (Monogram, Wordmark, …)
│   ├── lib/icons.jsx          ← Tabler icons
│   ├── contexts/              ← Auth, Language
│   └── i18n/                  ← ES + EN
│
├── public/favicon.png         ← monograma F + basketball seam
├── fonts/                     ← fuentes libres + fonts.conf para LibreOffice (punto 20)
├── scripts/
│   ├── build_letter_templates.py  ← regenera los *_TPL.docx (correr si cambia el membrete)
│   ├── fiba_sync.py               ← cron del sync con FIBA (corre en droplet, punto 13)
│   ├── google_calendar_sync.py    ← cron del sync a Google Calendar (corre en droplet, punto 26)
│   ├── fiba-security-scan.sh      ← scanner horario de nginx logs (corre en droplet)
│   └── fiba-supabase-keepalive.sh ← ping diario a Supabase (evita el auto-pause del Free)
├── supabase/migrations/       ← schema SQL
├── tests/                     ← pytest sin red ni base (ver DEVELOPMENT.md → Tests)
├── verify_security.sh         ← smoke test post-deploy
├── .github/workflows/deploy.yml  ← CI/CD
└── tailwind.config.js         ← tokens del DS
```

---

## 🤖 Subagentes y skills (para sesiones de Claude Code)

En `.claude/` hay subagentes y skills con las convenciones **reales** del
repo, para no reconstruirlas de cero en cada sesión:

- **Agentes** (`.claude/agents/`): `explorer` (read-only, entender un módulo
  antes de tocarlo), `frontend-implementer`, `api-implementer`,
  `pdf-specialist`, `excel-import-specialist` y `code-reviewer`. Flujo
  sugerido: explorer → implementer(s) → code-reviewer.
- **Skills** (`.claude/skills/`, se auto-cargan según el contexto):
  `api-conventions`, `frontend-conventions`, `fiba-excel-format`,
  `pdf-templates`, `security-checklist`.

⚠️ Son una **foto del código**: si refactorizás auth, la generación de PDF o
el import de Excel, actualizá el skill correspondiente en el mismo PR — un
skill desactualizado es peor que ninguno.

---

## 🔑 Cuentas / dónde están las cosas

| Servicio        | Dónde                                                              |
|-----------------|--------------------------------------------------------------------|
| Repo            | `Serdnand96/fiba-nominations` (GitHub)                             |
| Droplet         | `ssh fiba` (alias en `~/.ssh/config`) → `64.227.19.67`             |
| Code en droplet | `/opt/fiba-nominations` (owner: `fiba` user)                       |
| Supabase        | proyecto `mckaplalscnvaanukrmz`                                    |
| Domain          | GoDaddy (DNS), Let's Encrypt (TLS)                                 |
| GH Actions secrets | `DROPLET_SSH_KEY`, `DROPLET_HOST`                                |
| Service prod    | `systemctl status fiba-api` (gunicorn → 127.0.0.1:8000)            |
| nginx config    | `/etc/nginx/sites-available/fiba-nominations`                      |

---

## 🚀 Comandos clave

```bash
# ── Deploy (es automático en push a main, pero también manual): ──
git push origin main
# → GH Actions tira ssh fiba, git pull, pip install, npm build, restart fiba-api

# ── Ver el deploy en marcha: ──
gh run watch                # último workflow

# ── Smoke test después de un deploy: ──
bash verify_security.sh

# ── Logs del API: ──
ssh fiba sudo journalctl -u fiba-api -n 100 --no-pager

# ── Logs de nginx: ──
ssh fiba sudo tail -f /var/log/nginx/access.log
ssh fiba sudo tail -f /var/log/nginx/error.log

# ── Alertas de seguridad: ──
ssh fiba sudo tail -f /var/log/fiba-security-alerts.log

# ── Restart manual: ──
ssh fiba sudo systemctl restart fiba-api && sleep 2 && \
  ssh fiba sudo systemctl is-active fiba-api

# ── Dev local (frontend + backend): ──
npm run dev                 # vite
# y aparte:
./venv/bin/uvicorn api.index:app --reload --port 8000
```

---

## 🧭 Convenciones del proyecto

### Backend (FastAPI)

- **Auth middleware** (en `api/index.py`) valida JWT contra Supabase
  `/auth/v1/user`. Bypasses solo para: OPTIONS, `/api`, `/api/public/*`.
  Endpoints `/download` y `/export/pdf` **requieren auth** (pen-test N1).

- **Autorización a nivel de app (NO RLS).** El backend pega a Supabase con
  el `service_role` key (`api/_lib/database.py`), que **bypassa Row Level
  Security**. Por eso el control de acceso vive en el código: cada router
  declara `require_view("X")` a nivel `APIRouter` y cada escritura agrega
  `require_edit("X")` (de `api/_lib/auth.py`). Los permisos salen de
  `user_permissions` (`can_view`/`can_edit`); el flag `is_superadmin` sale
  de `user_profiles` y se cachea por request en
  `request.state._is_superadmin`. RLS existe solo como defensa en
  profundidad en algunas tablas (migraciones 006/007), no como control
  principal. **Un endpoint sin dependency de permiso = agujero P0.**

- **Storage path normalization** (`api/_lib/routers/nominations.py` →
  `_extract_storage_key()`) maneja 3 formatos: `storage://nominations/X`,
  `/storage/v1/object/public/nominations/X`, `/storage/v1/object/nominations/X`.

### Frontend (React)

- **Lazy-load todas las pages**: `const X = lazy(() => import('./pages/X'))`.
  Vite genera un chunk por pagina.

- **Vendor chunking** definido en `vite.config.js`: `react-vendor`,
  `supabase`, `qrcode-scan`, `http`.

- **Permission guards** envuelven cada ruta: `<PermissionGuard module="X">`
  redirige a 403 si no hay `can_view`.

- **i18n** vía `useLanguage()` (ES por default, switch en sidebar).

- **Modo oscuro** vía `.dark` en `<html>`, persistido en
  `localStorage.fiba_dark`. Default actual: dark (ver
  `DESIGN_SYSTEM.md` para por qué). Las rutas públicas (`/logistica`,
  `/checklist`, `/availability` con token, `/inventario` con token y `/asset`)
  van siempre en claro.

- **Texto visible**: sigue la sección "Redacción" de `DESIGN_SYSTEM.md`
  (tuteo neutro, glosario único, sin raya larga). Vale también para toasts,
  `confirm()` y documentos generados.

### Plan mode

- **Entrar en plan mode antes de** cada feature nueva, cada tradeoff de
  diseño y cada bug que sobrevivió al primer fix.

### Git / commits

- Convención: **type prefix** (`feat:`, `fix:`, `docs:`, `design:`,
  `ops:`, `security:`) + descripción corta + cuerpo opcional con
  detalles. Ver `git log` para el patrón.

- **No amend** — siempre commits nuevos (pre-commit hooks pueden
  fallar y dejar el repo en estado raro).

- **No push --force a main.** Si hay que reescribir historia, en
  branch nuevo.

---

## 🩺 Cómo está la salud del sistema

Pen-test cerrado en mayo 2026 (3 rondas). H1-H9 + N1, N2, N3 cerrados.
Pendientes manuales (ver `SECURITY_RUNBOOK.md`):

- **N4** (HTTP 500 → 400 en filter de dominio) — necesita Supabase Pro
- **N5/N6** (SPF/DMARC/CAA en `fibaamericascloud.com`) — pendiente
- **N7** (Cloudflare WAF + ocultar IP origen) — decisión pendiente
- **N8** (rate limits en Supabase Auth) — pendiente

Hay scanner horario corriendo en `/var/log/fiba-security-alerts.log`
(via cron `/etc/cron.d/fiba-security-scan`).

La auditoría del droplet de agosto 2026 dejó su lista de acciones manuales
(permisos del `.env`, sudo de la deploy key, hardening de systemd, nginx) en
`deploy/MANUAL_ACTIONS_2026-08.md`, con las referencias versionadas en
`deploy/nginx/` y `deploy/systemd/`.

---

## 🎨 Trabajo de UI / diseño

Hay un **design system completo** activo desde mayo 2026:
- Navy (`#0c2340`) + basketball orange (`#F57C2A`) + ink neutrals
- IBM Plex Sans + IBM Plex Mono
- Componentes en `src/components/{ui,layout,brand}/`
- Iconos Tabler en `src/lib/icons.jsx`

**Antes de tocar colores/clases, leer `DESIGN_SYSTEM.md`.** Tiene la
explicación del truco de CSS variables para los aliases legacy
`fiba-*` que los hace dark-aware sin tocar JSX.

---

## 🎯 Si te piden algo

- **"Agregá un módulo nuevo"** → router en `api/_lib/routers/X.py`,
  mount en `api/index.py`, página en `src/pages/X.jsx`, ruta en
  `App.jsx`, icono en el map `moduleIcon`, y el permiso en **tres** lugares
  (CHECK de `user_permissions.module`, `MODULES` en
  `api/_lib/routers/permissions.py`, `MODULES` en `src/pages/Users.jsx`).
  Paso a paso en `DEVELOPMENT.md`.

- **"Tocá partidos, crew o checklists"** → puntos 9 a 13. Crew, Staffing
  Plan y Control de operación comparten el permiso `games`; la hora del
  partido es local de la sede y se convierte desde `datetime_utc`.

- **"Tocá tipos o selectores de competencia"** → `src/lib/competitions.js`,
  no una lista local en la página.

- **"Tocá el Muro"** (feed) → punto 18: `can_view` publica, `can_edit`
  modera. No le pongas `require_edit` a publicar/comentar/reaccionar.

- **"Tocá algo de plata"** (budget, payments, fees) → leé `BUDGET_MODULE.md`
  primero: es el contrato del módulo y se actualiza en el mismo PR. Checklist
  corto: `_scoped()` en toda query nueva de budget, la migración aplicada a mano
  ANTES del push, y si tocás la imputación de un pago acordate de que son dos
  (fee y pasaje, puntos 15 a 17). Además:
  - Un cambio de estado nuevo es una **fila en la tabla de transiciones** de la
    función pura (`check_expense_transition` / `check_payment_transition`), con
    su test y su fila en BUDGET_MODULE.md §14 — nunca un `status` en un
    PATCH/PUT (punto 23).
  - Si el evento le importa a alguien, `notify()` en el mismo handler
    (best-effort, con el autor en `exclude`); si es "algo que espera una
    acción", va como pendiente calculado en `notifications.py`, no como fila
    (punto 24).
  - El Resumen y el Flujo de caja por trimestre salen de **una sola carga**,
    `_summary_rows()` (`budget.py`): por eso los cuatro trimestres suman los
    totales del Resumen. Una vista nueva de esos montos agrega su dato ahí, no
    una query propia (BUDGET_MODULE.md §8).
  - Todo export de budget sale de la misma función que la pantalla y pasa por
    `_scoped()`: el Excel no puede traer nada que la tabla no muestre. Los
    `.xlsx` nuevos usan `services/xlsx_utils.py` (`safe_text` contra fórmulas,
    `no-store`).

- **"Cambiá el deploy"** → modificá `.github/workflows/deploy.yml`. Hay
  un user en el droplet llamado `fiba` con clave SSH agregada via
  `DROPLET_SSH_KEY` secret.

- **"Probá un cambio en el droplet"** → `ssh fiba`, navegá a
  `/opt/fiba-nominations`, podés correr el venv directamente con
  `./venv/bin/python` o reiniciar el servicio.

- **"Hay algo lento"** → `ssh fiba sudo journalctl -u fiba-api`,
  buscar P99 en gunicorn logs. La DB es Supabase Free → puede tener
  rate limits.

---

## 🚫 Cosas que NO hacer

- ❌ Asumir que está en Vercel (ya no — droplet DO).
- ❌ Llamar al bucket `nominations` como público (es privado, siempre
  vía service_role en el backend).
- ❌ Generar las cartas de nominación vía CloudConvert (deshabilitado;
  usar LibreOffice local via `document_generator.py`). El único uso vivo
  de CloudConvert hoy es el export de training schedule (`training.py`).
- ❌ Borrar registros directamente con SQL si tocan storage — usar
  el endpoint que llama a Storage API (`_delete_pdf_from_storage`).
- ❌ Confundir `personnel` con `employees` (TDs/VGOs vs staff interno).
- ❌ Escribir una query en `budget.py` sin `_scoped()` — es un P0 (punto 16).
- ❌ "Corregir" el Muro poniéndole `require_edit` a publicar o comentar: ahí
  `can_view` participa y `can_edit` modera, a propósito (punto 18).
- ❌ Imputar el pasaje de un pago a la cuenta de fees (punto 15).
- ❌ Pushear código que usa una migración de Budget sin haberla aplicado antes
  a mano en Supabase (punto 17).
- ❌ Cambiar el `status` de un gasto o de un pago por PATCH/PUT, o aceptar un
  alta que no nazca `draft` / `new`: solo por `/transition` (punto 23).
- ❌ "Corregir" `/budget/expenses/{id}/transition` o `/approve` agregándoles
  `require_edit`: el aprobador puede no tener `can_edit`, y el permiso lo
  decide la transición (punto 16).
- ❌ Exponer `personnel_banking` por `personnel.py`, o pasar `/reveal` o la
  descarga del W-8 a GET (dejarían de quedar en el activity log) (punto 25).
- ❌ Mandarle `bank_info` / `tax_id` de un proveedor a alguien que no es admin
  general de budget, ni en un GET ni en la respuesta de un PATCH (punto 16).
- ❌ Publicar contactos, salones, adicionales de hotel o documentos de logística
  por el link público `/logistica/<token>`: llegan a los equipos por el PDF de
  delegaciones, y los pasaportes solo los ve quien tiene `logistics` (puntos 7 y 8).
- ❌ Sumar `logistics_hotel_charges` en `/budget/summary` o en cualquier reporte
  de Budget (su monto es informativo; el pago real es un `expense` con
  `hotel_id`), ni pasar la descarga de documentos de logística a GET (dejaría
  de quedar en el activity log) (puntos 7 y 14).
