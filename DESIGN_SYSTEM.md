# FIBA Americas — Design System

Documentación de los tokens, componentes y convenciones del rediseño
adoptado en mayo 2026 (commits `45800f5`, `b4eca5e`, `79904af`).

---

## 🎨 Marca

| Color           | Hex        | Token Tailwind        | Uso                                  |
|-----------------|------------|-----------------------|--------------------------------------|
| FIBA Navy       | `#0c2340`  | `navy-900`            | Sidebar, headers institucionales     |
| Basketball      | `#F57C2A`  | `basketball-500`      | CTAs primarios, active states        |
| Ink (warm slate)| `#0f1320…` | `ink-50…900`          | Texto, bordes, fondos neutros        |

Reglas de `basketball`:

- ✅ Botón primario (1 por vista), evento "live", indicador activo, eyebrows
- ❌ Múltiples botones naranja en la misma vista
- ❌ Backgrounds extensos ni gradientes
- ❌ Para indicar estado (eso lo cubre `success`/`warning`/`danger`)

**Fuentes:** IBM Plex Sans (UI) + IBM Plex Mono (IDs, datos tabulares, código).

---

## 🧱 Tokens completos

Definidos en `tailwind.config.js`:

| Familia         | Shades                          |
|-----------------|---------------------------------|
| `navy-*`        | 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950 |
| `basketball-*`  | 50, 100, 200, 300, 400, 500, 600, 700, 800, 900 |
| `ink-*`         | 50, 100, 200, 300, 400, 500, 600, 700, 800, 900 |
| `success/warning/danger/info` | 50, 100, 500, 600, 700 |

**Shadows:** `shadow-card`, `shadow-card-lg`, `shadow-pop`,
`shadow-focus`, `shadow-focus-accent`.

**Radios:** `rounded-{xs,sm,md,lg,xl,2xl}` (3, 4, 6, 8, 12, 16px).

**Tipografía escala:**

| Tag      | Tamaño / line-height | Peso |
|----------|----------------------|------|
| Display  | 36 / 40              | 600  |
| H1       | 30 / 36              | 600  |
| H2       | 24 / 30              | 600  |
| H3       | 20 / 26              | 600  |
| H4       | 17 / 24              | 600  |
| Body     | 14 / 20              | 400  |
| Small    | 13 / 18              | 400  |
| Caption  | 12 / 16              | 500  |
| Overline | 11 / 14 · upper      | 600  |

---

## 🌙 Modo oscuro

Activado por la clase `.dark` en `<html>`. Se persiste en
`localStorage.fiba_dark` (`"1"` = dark, `"0"` = light).

**Default actual: dark mode.** Esto es transitorio: muchas páginas
todavía no son 100% light-mode friendly (ver "Migración pendiente"
abajo). Cuando todas las páginas estén migradas, cambiar la línea
en `src/App.jsx`:

```diff
- return stored === null ? true : stored === '1'
+ return stored === null ? false : stored === '1'
```

Toggle en el topbar (icono ☀/🌙). Mobile theme-color en `index.html`
está hardcodeado a navy-900.

**Las rutas públicas van siempre en claro.** `/logistica/<token>`,
`/checklist/<token>`, `/availability/<token>`, `/inventario/<token>` y
`/asset/<id>` las abre gente
de afuera (hoteles, delegaciones, oficiales) y se imprimen: `App.jsx` les
quita la clase `dark` (`PUBLIC_PATH`) y no toca la preferencia guardada.

---

## 🪄 Aliases legacy (`fiba-*`) — dark-aware vía CSS vars

Para no migrar las ~600 ocurrencias inline de `bg-fiba-card` /
`text-fiba-muted` / etc. de un saque, los tokens `fiba-*` están
mapeados a **CSS custom properties** que cambian con `.dark`:

```js
// tailwind.config.js
fiba: {
  card:   'rgb(var(--c-fiba-card) / <alpha-value>)',
  muted:  'rgb(var(--c-fiba-muted) / <alpha-value>)',
  border: 'rgb(var(--c-fiba-border) / <alpha-value>)',
  // …
}
```

```css
/* src/index.css */
:root {
  --c-fiba-card:   255 255 255;   /* white */
  --c-fiba-muted:  107 115 133;   /* ink-500 */
  --c-fiba-border: 228 232 238;   /* ink-200 */
}
.dark {
  --c-fiba-card:   20  44  78;    /* navy-800 */
  --c-fiba-muted:  154 163 178;   /* ink-400 */
  --c-fiba-border: 26  54  104;   /* navy-700 */
}
```

**Esto significa que `bg-fiba-card` SE COMPORTA distinto según el
modo**, sin tocar el JSX. Si migras una página, podés:

- Dejar los tokens `fiba-*` (siguen funcionando)
- O reemplazar por los explícitos: `bg-white dark:bg-navy-900`,
  `text-ink-500 dark:text-ink-400`, etc.

Los aliases viven en el componente `@layer components` de
`src/index.css` (`.btn-fiba`, `.fiba-card`, `.fiba-input`, etc).

---

## Redacción

Vale para todo texto que ve una persona: `translations.js`, cadenas en JSX,
toasts, `confirm()`, `aria-label` y documentos generados.

**Registro (español).** Tuteo neutro en todo el sitio ("Elige", "Guarda",
"puedes"). Sin voseo y sin usted. Botones y rótulos en infinitivo o sustantivo,
y el infinitivo va sin pronombre pegado: "Cargar a mano", no "Cargarlo a mano".
Léxico neutro: aquí, omitir, reemplazar, monto, ahora. El sistema no habla en
primera persona: "No se pudo...", "No se encontró...".

**Glosario.** Un concepto, un nombre:

| Concepto | Se dice | No se dice |
|---|---|---|
| game | partido, Partidos (también el módulo) | juego, Juegos |
| crew del torneo (TD, VGO, árbitros) | oficiales del torneo | crew, equipo |
| staffing plan (empleados FIBA en un evento) | Personal FIBA | staffing plan, staff |
| training slot | turno de entrenamiento | slot |
| lo que cobra la persona | honorarios | fee |
| monto configurado por cargo o tipo | tarifa (por torneo, por partido, por ventana) | fee |
| incidentals / airfare / travel | viáticos / pasajes / viajes | |
| headcount | dotación | |
| template / link / sync | plantilla / enlace / sincronizar | |
| delete | eliminar | borrar, remover |
| reason / required | motivo / obligatorio | razón / requerido |
| TBD | por confirmar | |
| pick-up / return / transfer | recogida / regreso / traslado | pick up, retorno |
| travel manifest / flight manifest | Manifiesto de viaje / Manifiesto de vuelos | |
| meals | comidas | alimentación |
| módulos nombrados en un texto | Presupuesto, Pagos, Partidos, Calendario, Plantillas | Budget, Payments, Games |

"Rooming list" y la audiencia "Staff" de Logística se mantienen: son términos
del oficio. En inglés, crew, fee y slot quedan como están.

**Tipografía (los dos idiomas).**

- Sin raya larga ni raya media. Se reescribe con punto, coma, dos puntos o
  paréntesis.
- Rangos con guion ("08:00-10:00") o con "al" en fechas ("13 al 15 de noviembre").
- Sin flechas en frases ni botones. Rutas de menú: "Partidos > Datos comunes".
- Puntos suspensivos de tres puntos ("..."). Comillas rectas.
- Sin mayúsculas enfáticas. Celda vacía: "-".
- "·" solo como separador de metadatos en celdas densas.

**Forma.**

- Mayúscula solo en la primera palabra y en nombres propios, en los dos idiomas.
- Errores: "No se pudo guardar el evento" / "Could not save the event". Nunca
  "Error guardando...".
- Sin plurales con paréntesis: "Nominaciones elegibles: {count}".
- Sin "exitosamente" ni "correctamente": "TD asignado", "Guardado".
- Contraseña: el mínimo es 8 caracteres (lo exige el backend).

**Textos de ayuda.** Dicen qué hacer o qué va a pasar, en una oración. No
explican cómo está hecho el sistema ni muestran rutas de archivo, endpoints,
nombres de campo, permisos (`budget:view`) ni valores internos (`in_process`).
El porqué va al manual.

---

## 🧩 Componentes

Bajo `src/components/`:

### `ui/` — primitivos

| Componente         | Export                              | Notas                                          |
|--------------------|-------------------------------------|------------------------------------------------|
| `Button`           | `Button`, `IconButton`              | variants: `primary` (basketball), `navy`, `secondary`, `ghost`, `danger`, `link`. Sizes: `xs/sm/md/lg` |
| `Input`            | `Input`, `Select`                   | con `label`, `icon`, `error`                  |
| `Card`             | `Card`, `SectionHeader`             | shadow-card por default                       |
| `Badge`            | `Badge`, `StatusPill`               | tone: `navy/basketball/success/warning/danger/info` |
| `Avatar`           | `Avatar`, `NameCell`                | iniciales o imagen + nombre + flag           |

**Capas (z-index):** drawer móvil del sidebar `z-40` · `Modal` `z-50` (se monta con portal en `<body>`, porque el sidebar tiene `transform` y atraparía un `fixed`) · toasts `z-[70]`, siempre por encima de un modal.
| `Table`            | `Table`                             | columns/rows, `selectable`, `dense`           |
| `MultiSelect`      | `MultiSelect`                       | filtros Linear-style                          |
| `Modal`            | `Modal`                             | overlay con backdrop blur                     |
| `Toast`            | `ToastProvider`, `useToast`         | wrapper alrededor de `<App/>`                 |
| `Stat`             | `Stat`                              | tarjeta de KPI                                |
| `Empty`            | `Empty`, `Kbd`                      | estados vacíos + tecla helper                 |
| `Tabs`             | `Tabs`, `useTabParam`               | barra subrayada (activa con `border-orange-500`); `useTabParam` la guarda en `?tab=` |
| `Drawer`           | `Drawer`, `useOpenParam`            | panel lateral derecho, portal en `<body>` (`z-40` overlay / `z-50` panel); `useOpenParam` guarda el id en `?open=` |

Barrel: `import { Button, Badge } from '@/components/ui'`.

### Finanzas — compartidos fuera de `ui/`

Nacieron en Budget y Pagos (octubre 2026) pero no son de un módulo:

- **`Tabs` / `Drawer`** (arriba) — el patrón de página es "shell con pestañas
  + detalle en drawer", con las dos cosas en la URL para que un link caiga en
  el registro. Cambiar de pestaña borra `?open=`.
- **`AttachmentList`** (`components/AttachmentList.jsx`) — adjuntos de un pago
  o un gasto: lista, etiqueta (cerrada o libre), subir, bajar, borrar. Recibe
  los handlers; la descarga es blob + JWT, nunca un `<a href>` público.
- **`StatusHistory`** (`components/StatusHistory.jsx`) — timeline vertical del
  historial de estados: punto de color + `Badge` por estado (gris
  `new`/`draft`, warning `in_process`, info `approved`, success
  `completed`/`paid`, danger `rejected`, outline `cancelled`), usuario, fecha y
  motivo. No usa `StatusPill`.
- **`NotificationsBell`** (`components/NotificationsBell.jsx`) — campana del
  topbar con badge (`99+` de tope) y popover en dos bloques: "Pendientes"
  (chips con contador que llevan a la vista filtrada) y "Novedades" (punto de
  color por `kind`, marcar leída / todas).
- **Gráficos** (`components/charts/BudgetCharts.jsx`, `recharts`) — se cargan
  **siempre con `React.lazy`** (chunk `charts`), así ninguna otra página paga
  la librería. Como recharts pinta atributos SVG y no clases, el tema se
  resuelve en JS: grilla y texto leen `--c-fiba-border` / `--c-fiba-muted`, las
  series usan los hex de los tokens (`success-500` ejecutado, `info-500`
  comprometido, `danger-500` sobregiro, `ink-300` / `navy-500` presupuesto) y
  un `MutationObserver` sobre la clase `.dark` de `<html>` repinta al cambiar
  de tema. Mismo código de color que la `RollupTable` del dashboard.

### `brand/` (`src/components/brand/Logo.jsx`)

| Logo                  | Tamaño mínimo | Uso                                |
|-----------------------|---------------|------------------------------------|
| `LogoMonogram`        | 24px          | App icon, favicon, slot pequeño    |
| `LogoRoundel`         | 32px          | Splash, social, sello formal       |
| `LogoWordmark`        | 28px alto     | Lockup principal horizontal        |
| `LogoShield`          | —             | Documentos institucionales (.docx) |
| `LogoWordmarkCompact` | —             | Una línea, sin submark             |
| `LogoSidebar`         | —             | Lockup compacto del sidebar        |

Clear space mínimo = altura de la "F" alrededor del logo.

### `lib/icons.jsx`

Subset de **Tabler Icons** inline (sin dependencia npm). Uso:

```jsx
import { Icon } from '@/lib/icons'

<Icon.Trophy className="w-5 h-5" />
```

Iconos disponibles: Dashboard, Trophy, Users, Calendar, Whistle, Truck,
Shield, Plus, Search, Download, Upload, Doc, Check, X, Chevron,
ChevronDown, ArrowUp, ArrowDown, Alert, Info, Bell, Clock, Globe, Pin,
Pushpin, PushpinFilled, Plane, Moon, Sun, Cog, Logout, Eye, History,
Report, Wallet, Star, StarFilled, Feed, Message, Photo, Refresh, Link, Poll,
Dots, Trash, Pencil, Send, Megaphone, Bus, Ship, Car, Lock, Tool,
ChevronLeft, Menu.

No se usan emojis ni glifos (✓ ✕ ⚠) como íconos: siempre `Icon.*`. La única
excepción son las reacciones del Muro, donde el emoji es el contenido.

Si necesitás otro: agregalo a `lib/icons.jsx` con la sintaxis
`I(<><path d="…"/></>)` o instalá `@tabler/icons-react`.

---

## 🗺️ Mapa módulo → icono (sidebar)

Definido en `src/App.jsx` (`moduleIcon`):

```
calendar     → Icon.Calendar       training     → Icon.Whistle
nominations  → Icon.Trophy         games        → Icon.Globe
payments     → Icon.Doc            assets       → Icon.Dashboard
personnel    → Icon.Users          loans        → Icon.Upload
competitions → Icon.Trophy         scan         → Icon.Pin
templates    → Icon.Doc            employees    → Icon.Users
users        → Icon.Shield         reports      → Icon.Report
availability → Icon.Clock          evaluations  → Icon.Star
logistics    → Icon.Truck          activity     → Icon.History
```

---

## 🚧 Migración pendiente

El sweep automático (`text-white` → `text-ink-900 dark:text-white`,
etc.) cubrió 146 ocurrencias en `src/pages/*.jsx`. Lo que queda:

1. **Revisión visual por página** en light mode. El sweep agarra el
   patrón global pero puede romper contraste en sub-cases (texto blanco
   sobre fondo naranja, por ejemplo, donde el blanco DEBE quedar
   blanco — ver `Login.jsx` para el patrón corregido a mano).

2. **Migrar a componentes del DS.** Reemplazar `<button class="btn-fiba">`
   por `<Button variant="primary">`, `<input class="fiba-input">` por
   `<Input>`, etc. Esto da consistencia y elimina dependencia de los
   aliases legacy.

3. **Cuando todas las páginas estén migradas:** flipear el default a
   light mode (ver "Modo oscuro" arriba).

### Orden sugerido (por cantidad de markup dark-only, re-contado 2026-07-28)

```
1. Availability.jsx        (57 ocurrencias)
2. PublicAvailability.jsx  (48)
3. PublicLogistics.jsx     (47)
4. Games.jsx               (34)
5. Nominations.jsx         (21)
6. Training.jsx            (18)
7. Calendar.jsx            (17)
8. Evaluations.jsx         (11)
9. Personnel.jsx           (10)
10. resto (≤9 c/u)
```

---

## 📦 Archivos clave

```
tailwind.config.js               ← tokens (navy/basketball/ink + fiba-* legacy)
src/index.css                    ← globals + :root/.dark CSS vars + aliases legacy
src/App.jsx                      ← shell (sidebar navy + topbar + dark toggle)
src/pages/Login.jsx              ← entry rediseñado
src/lib/icons.jsx                ← Tabler icons
src/components/ui/               ← primitivos (Button, Input, Table, …)
src/components/brand/Logo.jsx    ← LogoMonogram, Roundel, Wordmark, Shield, …
public/favicon.png               ← monograma F + basketball seam
index.html                       ← favicon link + theme-color navy
```

---

## 📚 Referencias

- README original del export: contiene la spec completa de la marca
- Commits del rediseño:
  - `45800f5` — adopción inicial del design system
  - `b4eca5e` — soporte de light mode (CSS vars + sweep dark:)
  - `79904af` — monograma en sidebar + favicon
