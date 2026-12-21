-- Nombre, categoría y notas de un activo en inglés, al lado del español.
--
-- Se aplica A MANO contra Supabase ANTES de pushear el código que la usa
-- (routers/assets.py, public_assets.py, loans.py y las páginas de Inventario):
-- si no, guardar un activo escribe una columna que no existe.
--
-- El problema que resuelve: la app se usa en español y en inglés, y el
-- inventario de la bodega NGC901 llegó con los dos nombres. Guardarlos
-- pegados en una sola columna ("Escritorio / Desk") repetía la información en
-- los dos idiomas a la vez. Ahora `name`, `category` y `notes` siguen siendo
-- el español, y `*_en` guardan la versión en inglés. NULL = sin traducción:
-- la app muestra el español en los dos idiomas.
alter table assets
  add column if not exists name_en text,
  add column if not exists category_en text,
  add column if not exists notes_en text;
