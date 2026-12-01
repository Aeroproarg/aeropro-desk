-- Carga histórica de trabajos, producciones y piezas (generado desde Carga_historica_AeroPro.xlsx).
-- Se puede correr más de una vez: lo que ya existe (mismo nombre) no se duplica.
-- Si falta algo (una persona, una categoría), no carga NADA y dice qué falta.
-- No toca el NAS. Las producciones con fecha se copian al Google Calendar del equipo.
do $carga$
declare
  d jsonb := $json${
 "jobs": [
  {
   "client": "Life Desarrollos",
   "project": "Cinco Lagos",
   "project_category": "Desarrollo y Real State",
   "job": "Posesión Lago Sereno – Cobertura",
   "category": "Cobertura general (cámara y drone)",
   "responsible": "Cristian Omar Arasil",
   "brief": ""
  },
  {
   "client": "Life Desarrollos",
   "project": "Cinco Lagos",
   "project_category": "Desarrollo y Real State",
   "job": "Posesión Lago Sereno – Edición en vivo",
   "category": "Edición en vivo",
   "responsible": "Cristian Omar Arasil",
   "brief": ""
  }
 ],
 "productions": [
  {
   "name": "Posesión Lago Sereno",
   "start": "2026-11-29 08:00:00-03",
   "end": "2026-11-29 13:00:00-03",
   "location": "Cinco Lagos, Ibarlucea",
   "responsible": "Cristian Omar Arasil",
   "status": "COMPLETED",
   "jobs": [
    "Posesión Lago Sereno – Cobertura",
    "Posesión Lago Sereno – Edición en vivo"
   ],
   "notes": null
  }
 ],
 "pieces": [
  {
   "job": "Posesión Lago Sereno – Edición en vivo",
   "name": "4 Capsulas temáticas",
   "type": "Video",
   "status": "APPROVED",
   "editor": "Giovani Cassissa",
   "first_cut": "2026-11-29 18:00:00-03",
   "deadline": "2026-11-29 18:00:00-03",
   "notes": "Edicion en vivo"
  },
  {
   "job": "Posesión Lago Sereno – Edición en vivo",
   "name": "Recap Evento",
   "type": "Video",
   "status": "APPROVED",
   "editor": "Ezequiel Escobar",
   "first_cut": "2026-11-29 18:00:00-03",
   "deadline": "2026-11-29 18:00:00-03",
   "notes": "Edicion en vivo"
  },
  {
   "job": "Posesión Lago Sereno – Cobertura",
   "name": "Aftermovie",
   "type": "Video",
   "status": "EDITING",
   "editor": "Damian Stiefel",
   "first_cut": "2026-12-01 18:00:00-03",
   "deadline": "2026-12-02 18:00:00-03",
   "notes": null
  },
  {
   "job": "Posesión Lago Sereno – Cobertura",
   "name": "Capsula Interiorismo",
   "type": "Video",
   "status": "EDITING",
   "editor": "Gonzalo Sager",
   "first_cut": "2026-12-01 18:00:00-03",
   "deadline": "2026-12-02 18:00:00-03",
   "notes": null
  }
 ]
}$json$::jsonb;
  r jsonb;
  j text;
  v_client uuid; v_project uuid; v_job uuid; v_prod uuid; v_group uuid; v_type uuid;
  v_person uuid; v_editor uuid; v_cat uuid; v_queue int;
  created text[] := '{}';
  person_missing text[] := '{}';

begin
  -- 0. Revisar personas antes de cargar nada.
  for r in select * from jsonb_array_elements(d->'jobs') union all select * from jsonb_array_elements(d->'productions') loop
    if not exists (select 1 from public.profiles where lower(btrim(full_name)) = lower(btrim(r->>'responsible'))) then
      person_missing := array_append(person_missing, r->>'responsible');
    end if;
  end loop;
  for r in select * from jsonb_array_elements(d->'pieces') loop
    if r->>'editor' is not null and not exists (select 1 from public.profiles where lower(btrim(full_name)) = lower(btrim(r->>'editor'))) then
      person_missing := array_append(person_missing, r->>'editor');
    end if;
  end loop;
  if array_length(person_missing, 1) > 0 then
    raise exception 'No se cargó nada. Faltan estas personas en Usuarios (con ese nombre exacto): %',
      (select string_agg(distinct x, ', ') from unnest(person_missing) x);
  end if;

  -- 1. Clientes, proyectos y trabajos.
  for r in select * from jsonb_array_elements(d->'jobs') loop
    select id into v_person from public.profiles where lower(btrim(full_name)) = lower(btrim(r->>'responsible')) limit 1;

    select id into v_client from public.clients where lower(btrim(name)) = lower(btrim(r->>'client')) limit 1;
    if v_client is null then
      insert into public.clients (name, main_responsible_user_id, status) values (r->>'client', v_person, 'ACTIVE') returning id into v_client;
      created := created || ('cliente ' || (r->>'client'));
    end if;

    select id into v_project from public.projects where client_id = v_client and lower(btrim(name)) = lower(btrim(r->>'project')) limit 1;
    if v_project is null then
      if exists (select 1 from public.projects where lower(btrim(name)) = lower(btrim(r->>'project'))) then
        raise exception 'No se cargó nada. El proyecto "%" ya existe pero con otro cliente (no "%").', r->>'project', r->>'client';
      end if;
      select id into v_cat from public.project_categories where lower(name) = lower(coalesce(r->>'project_category', ''));
      if v_cat is null then
        raise exception 'No se cargó nada. El proyecto "%" es nuevo y necesita una categoría de proyecto válida.', r->>'project';
      end if;
      insert into public.projects (client_id, name, main_responsible_user_id, category_id, status)
        values (v_client, r->>'project', v_person, v_cat, 'ACTIVE') returning id into v_project;
      created := created || ('proyecto ' || (r->>'project'));
    end if;

    select id into v_job from public.jobs where project_id = v_project and lower(btrim(name)) = lower(btrim(r->>'job')) limit 1;
    if v_job is null then
      select id into v_cat from public.job_categories where lower(name) = lower(r->>'category');
      if v_cat is null then raise exception 'No se cargó nada. Categoría de trabajo desconocida: %', r->>'category'; end if;
      insert into public.jobs (name, project_id, category_id, responsible_user_id, status, original_brief)
        values (r->>'job', v_project, v_cat, v_person, 'PLANNED', coalesce(r->>'brief', '')) returning id into v_job;
      created := created || ('trabajo ' || (r->>'job'));
    end if;
  end loop;

  -- 2. Producciones (y su vínculo con los trabajos).
  for r in select * from jsonb_array_elements(d->'productions') loop
    select id into v_person from public.profiles where lower(btrim(full_name)) = lower(btrim(r->>'responsible')) limit 1;
    select id into v_prod from public.productions
      where lower(btrim(name)) = lower(btrim(r->>'name')) and start_at is not distinct from (r->>'start')::timestamptz limit 1;
    if v_prod is null then
      insert into public.productions (name, responsible_user_id, status, start_at, end_at, location, notes, updated_at)
        values (r->>'name', v_person, 'SCHEDULED', (r->>'start')::timestamptz, (r->>'end')::timestamptz, r->>'location', r->>'notes', now())
        returning id into v_prod;
      -- El estado se pone aparte (es una lista fija en la base).
      execute format('update public.productions set status = %L where id = %L', r->>'status', v_prod);
      created := created || ('producción ' || (r->>'name'));
    end if;
    for j in select * from jsonb_array_elements_text(r->'jobs') loop
      select id into v_job from public.jobs where lower(btrim(name)) = lower(btrim(j)) limit 1;
      if v_job is null then raise exception 'No se cargó nada. La producción "%" nombra un trabajo que no existe: %', r->>'name', j; end if;
      if not exists (select 1 from public.production_jobs where production_id = v_prod and job_id = v_job) then
        insert into public.production_jobs (production_id, job_id) values (v_prod, v_job);
      end if;
    end loop;
  end loop;

  -- 3. Piezas (cada una en su propio grupo, como cuando se carga de a una).
  for r in select * from jsonb_array_elements(d->'pieces') loop
    select id, responsible_user_id into v_job, v_person from public.jobs where lower(btrim(name)) = lower(btrim(r->>'job')) limit 1;
    if v_job is null then raise exception 'No se cargó nada. La pieza "%" nombra un trabajo que no existe: %', r->>'name', r->>'job'; end if;
    if exists (select 1 from public.deliverables where job_id = v_job and lower(btrim(name)) = lower(btrim(r->>'name'))) then
      continue;
    end if;
    select id into v_type from public.deliverable_types where lower(name) = lower(r->>'type');
    if v_type is null then raise exception 'No se cargó nada. Tipo de pieza desconocido: %', r->>'type'; end if;
    v_editor := null;
    if r->>'editor' is not null then
      select id into v_editor from public.profiles where lower(btrim(full_name)) = lower(btrim(r->>'editor')) limit 1;
    end if;
    v_queue := null;
    if r->>'status' in ('EDITING', 'CORRECTIONS') and v_editor is not null then
      select coalesce(max(queue_position), 0) + 1 into v_queue from public.deliverables
        where editor_user_id = v_editor and status in ('EDITING', 'CORRECTIONS');
    end if;

    insert into public.deliverable_groups (job_id, name, type_id, quantity, common_properties, group_deadline, notes)
      values (v_job, r->>'name', v_type, 1, '{}'::jsonb, (r->>'deadline')::timestamptz, r->>'notes') returning id into v_group;
    insert into public.deliverables (group_id, job_id, name, type_id, properties, status, deadline, responsible_user_id,
        editor_user_id, target_first_cut_at, urgent, queue_position)
      values (v_group, v_job, r->>'name', v_type, '{}'::jsonb, 'DEFINED', (r->>'deadline')::timestamptz, v_person,
        v_editor, case when v_editor is not null then (r->>'first_cut')::timestamptz end, false, v_queue)
      returning id into v_group;
      if r->>'status' <> 'DEFINED' then
        execute format('update public.deliverables set status = %L where id = %L', r->>'status', v_group);
      end if;
    created := created || ('pieza ' || (r->>'name'));
  end loop;

  raise notice 'Carga terminada. Creado: %', coalesce(array_to_string(created, ' | '), 'nada nuevo (ya estaba todo)');
end;
$carga$;
