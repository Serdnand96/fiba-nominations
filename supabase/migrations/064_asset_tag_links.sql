-- Link público por etiqueta de color del Inventario.
--
-- Se aplica A MANO contra Supabase ANTES de pushear el código que la usa
-- (routers/assets.py y routers/public_assets.py): si no, abrir el panel
-- "Compartir" del Inventario consulta una tabla que no existe.
--
-- Lo que resuelve: la etiqueta de color (063) agrupa cosas que van juntas
-- (la amarilla: cocina, mesa de la sala de juntas y sus sillas) y esa lista
-- hay que mandársela a gente que no tiene cuenta. Un link por color, mismo
-- modelo que logistics_public_links (025): el token es el único credencial,
-- rotarlo invalida el link compartido y enabled=false lo apaga sin perderlo.
--
-- La lista que sirve el link es la de hoy: lo que se marca o desmarca con esa
-- etiqueta aparece o desaparece solo. Qué campos publica lo decide
-- public_assets.py (foto, número de etiqueta, nombre y categoría), no esta
-- tabla.

create table if not exists asset_tag_links (
    id          uuid primary key default gen_random_uuid(),
    tag         text not null unique
                check (tag in ('yellow', 'red', 'green', 'blue', 'orange', 'purple')),
    token       text not null unique,
    enabled     boolean not null default true,
    created_at  timestamptz not null default now(),
    rotated_at  timestamptz
);

alter table asset_tag_links enable row level security;

comment on table asset_tag_links is
  'Link público del Inventario por etiqueta de color. El token es un secreto: rotarlo invalida el link compartido. Accedido solo por el backend FastAPI con service_role.';

-- ── Copia de la foto con el nombre del artículo ────────────────────────────
-- La foto de un activo vive en `inventory/photos/<asset_id>.<ext>`: su URL
-- lleva el id, y con el id se abre la ficha pública del QR (`/asset/<id>`),
-- que muestra ubicación, n.º de serie, estado y préstamo. El link por
-- etiqueta no debe llevar a eso, así que sirve una copia en
-- `inventory/shared/<nombre>-<etiqueta>.<ext>` (ej. `shared/silla-402.jpg`):
-- nombre y número ya se ven en la página. Sin etiqueta, sufijo corto al azar.
--
-- public_photo_url    = URL de la copia.
-- public_photo_source = el photo_url del que salió la copia. Si no coincide
--                       con photo_url (o es NULL), la copia está vieja y el
--                       link público la rehace. Subir una foto nueva la pone
--                       en NULL, porque el photo_url puede no cambiar.
alter table assets
  add column if not exists public_photo_url text,
  add column if not exists public_photo_source text;
