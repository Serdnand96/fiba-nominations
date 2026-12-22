-- Etiqueta de color de un activo, para agrupar cosas que van juntas.
--
-- Se aplica A MANO contra Supabase ANTES de pushear el código que la usa
-- (routers/assets.py y las páginas de Inventario): si no, guardar un activo
-- escribe una columna que no existe.
--
-- El problema que resuelve: en la bodega hay que marcar grupos que no
-- coinciden con la categoría ni con la unidad (las cosas de cocina, la mesa
-- de la sala de juntas y sus sillas van juntas a la oficina nueva). Es una
-- etiqueta de color, como las de Finder: un activo tiene una o ninguna.
-- NULL = sin etiqueta. Los colores son un conjunto cerrado y el nombre que
-- se muestra sale de i18n (`assets.tagYellow`, …), no de la base.

alter table assets
  add column if not exists tag text
  check (tag is null or tag in ('yellow', 'red', 'green', 'blue', 'orange', 'purple'));

create index if not exists assets_tag_idx on assets (tag) where tag is not null;
