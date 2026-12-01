-- Limpieza de datos de prueba que quedaron (pedida por el usuario el 01/12/2026).
-- Borra SOLO estos registros, por su código. Si alguno no coincide con su nombre, no borra nada.
-- No toca el NAS: las carpetas físicas quedan como están (solo se borran filas de la base).
-- Posesión Lago Sereno (producción y sus 2 trabajos) NO se toca.
do $limpieza$
declare
  jobs_to_delete jsonb := '{
    "587754f9-df83-4f1e-81ec-496b6d6b3cd0": "Congreso Inmobiliario Santa Fe",
    "5970a303-ec4f-459c-8189-7817acf1f720": "Reel noviembre",
    "dd1a5f11-88c4-400c-9b20-9f9d995f85ac": "Avance de obra"
  }';
  productions_to_delete jsonb := '{
    "ba0536d1-1f65-4c8c-838e-44dd79a217dd": "Cinco Lagos",
    "ee589c62-4b79-42ad-b1f4-562692683b65": "Cinco Lagos",
    "101abbe6-ee5d-41c0-8fb4-dbc946842768": "Avance de obra CARC",
    "e92d81b9-fccc-451e-8990-ebc81b9a57a9": "Botania",
    "504251b7-ce5e-458c-96c0-dc675c3a30a5": "Congreso Inmobiliario Rosario"
  }';
  k text;
  n int;
begin
  -- 1. Verificar que cada código corresponde al nombre esperado.
  for k in select jsonb_object_keys(jobs_to_delete) loop
    if not exists (select 1 from public.jobs where id = k::uuid and name = jobs_to_delete->>k) then
      raise exception 'No se borró nada: el trabajo % ("%") no está o cambió de nombre.', k, jobs_to_delete->>k;
    end if;
  end loop;
  for k in select jsonb_object_keys(productions_to_delete) loop
    if not exists (select 1 from public.productions where id = k::uuid and name = productions_to_delete->>k) then
      raise exception 'No se borró nada: la producción % ("%") no está o cambió de nombre.', k, productions_to_delete->>k;
    end if;
  end loop;

  -- 2. Registros de carpetas NAS de esas producciones (solo la base; el NAS no se toca).
  delete from public.nas_material_filings f using public.nas_folder_plans p
    where f.plan_id = p.id and p.production_id::text in (select jsonb_object_keys(productions_to_delete));
  delete from public.nas_folder_downloads d using public.nas_folder_plans p
    where d.plan_id = p.id and p.production_id::text in (select jsonb_object_keys(productions_to_delete));
  delete from public.nas_folder_plans
    where production_id::text in (select jsonb_object_keys(productions_to_delete));

  -- 3. Producciones (sus vínculos, equipo, checklist, etc. se borran con ellas).
  delete from public.productions where id::text in (select jsonb_object_keys(productions_to_delete));
  get diagnostics n = row_count;
  raise notice 'Producciones borradas: %', n;

  -- 4. Trabajos (sus piezas, grupos y pendientes se borran con ellos).
  delete from public.jobs where id::text in (select jsonb_object_keys(jobs_to_delete));
  get diagnostics n = row_count;
  raise notice 'Trabajos borrados: %', n;
end;
$limpieza$;
