-- Calendario en doble vía: lo que se cambia en Google Calendar vuelve a la plataforma (pedido 03/12/2026).
-- Reglas acordadas:
--   * Gana el último cambio (Google o plataforma).
--   * Producción borrada en Google: se vuelve a crear (las producciones solo se cancelan desde la plataforma).
--   * Reunión borrada en Google: se borra también en la plataforma.
--   * Evento nuevo creado directo en Google: entra como reunión en la plataforma.
-- Lo aplica /api/calendar/pull (avisado por Google al instante, y cada hora por las dudas).
-- Ejecutar UNA sola vez, después de 20261203_notifications.sql.
begin;

alter table public.productions add column google_etag text;
alter table public.events add column google_etag text;
create unique index if not exists events_google_event_id_key on public.events (google_event_id) where google_event_id is not null;
-- Al borrar una reunión hay que saber qué evento de Google borrar (las importadas tienen su propio código).
alter table public.calendar_sync_queue add column google_event_id text;

-- Estado de la conexión con Google (una sola fila).
create table public.calendar_google_state (
  id boolean primary key default true check (id),
  sync_token text,
  channel_id text,
  channel_resource_id text,
  channel_expires_at timestamptz,
  last_pull_at timestamptz,
  last_error text
);
insert into public.calendar_google_state default values;
alter table public.calendar_google_state enable row level security;
revoke all on public.calendar_google_state from anon, authenticated;

-- Lo que viene de Google no se vuelve a mandar a Google (evita el ida y vuelta).
create or replace function public.enqueue_calendar_sync()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  kind text;
  target uuid;
begin
  if coalesce(current_setting('aeropro.from_google', true), '') = '1' then
    return null;
  end if;
  if TG_TABLE_NAME = 'productions' then
    kind := 'production';
    if TG_OP = 'UPDATE' and (NEW.name, NEW.start_at, NEW.end_at, NEW.location, NEW.status, NEW.responsible_user_id, NEW.description)
       is not distinct from (OLD.name, OLD.start_at, OLD.end_at, OLD.location, OLD.status, OLD.responsible_user_id, OLD.description) then
      return null;
    end if;
    target := coalesce(NEW.id, OLD.id);
  elsif TG_TABLE_NAME = 'events' then
    kind := 'event';
    if TG_OP = 'UPDATE' and (NEW.title, NEW.event_type, NEW.start_at, NEW.end_at, NEW.location, NEW.description, NEW.status)
       is not distinct from (OLD.title, OLD.event_type, OLD.start_at, OLD.end_at, OLD.location, OLD.description, OLD.status) then
      return null;
    end if;
    target := coalesce(NEW.id, OLD.id);
  else
    kind := 'event';
    target := coalesce(NEW.event_id, OLD.event_id);
  end if;
  insert into public.calendar_sync_queue (entity_type, entity_id, google_event_id)
  values (kind, target, case when TG_TABLE_NAME = 'events' then coalesce(to_jsonb(NEW) ->> 'google_event_id', to_jsonb(OLD) ->> 'google_event_id') end);
  return null;
end;
$$;

-- Última vez que la plataforma cambió algo de ese registro (para "gana el último cambio").
create function public.calendar_last_platform_change(p_kind text, p_id uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select max(requested_at) from public.calendar_sync_queue where entity_type = p_kind and entity_id = p_id;
$$;

-- Aplicar un cambio de Google a una producción (fecha, hora, lugar y título).
create function public.apply_google_production(
  p_id uuid, p_name text, p_start timestamptz, p_end timestamptz, p_location text, p_etag text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('aeropro.from_google', '1', true);
  update public.productions
     set name = coalesce(nullif(btrim(p_name), ''), name),
         start_at = p_start,
         end_at = p_end,
         location = nullif(btrim(coalesce(p_location, '')), ''),
         google_etag = p_etag,
         google_synced_at = now(),
         updated_at = now()
   where id = p_id;
  perform set_config('aeropro.from_google', '', true);
end;
$$;

-- Aplicar un cambio de Google a una reunión.
create function public.apply_google_event(
  p_id uuid, p_title text, p_start timestamptz, p_end timestamptz, p_location text, p_etag text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('aeropro.from_google', '1', true);
  update public.events
     set title = coalesce(nullif(btrim(p_title), ''), title),
         start_at = p_start,
         end_at = greatest(p_end, p_start),
         location = nullif(btrim(coalesce(p_location, '')), ''),
         google_etag = p_etag,
         google_synced_at = now()
   where id = p_id;
  perform set_config('aeropro.from_google', '', true);
end;
$$;

-- Reunión borrada en Google: se borra en la plataforma.
create function public.delete_event_from_google(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('aeropro.from_google', '1', true);
  delete from public.event_participants where event_id = p_id;
  delete from public.events where id = p_id;
  perform set_config('aeropro.from_google', '', true);
end;
$$;

-- Evento creado directo en Google: entra como reunión.
create function public.import_google_event(
  p_google_id text, p_title text, p_start timestamptz, p_end timestamptz, p_location text, p_description text, p_etag text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  select id into v_id from public.events where google_event_id = p_google_id;
  if v_id is not null then return v_id; end if;
  perform set_config('aeropro.from_google', '1', true);
  begin
  insert into public.events (title, event_type, status, start_at, end_at, location, description,
                             google_event_id, google_calendar_id, google_etag, google_synced_at)
  values (coalesce(nullif(btrim(p_title), ''), 'Evento de Google Calendar'), 'MEETING', 'SCHEDULED',
          p_start, greatest(p_end, p_start), nullif(btrim(coalesce(p_location, '')), ''), p_description,
          p_google_id, null, p_etag, now())
  returning id into v_id;
  exception when unique_violation then
    select id into v_id from public.events where google_event_id = p_google_id;
  end;
  perform set_config('aeropro.from_google', '', true);
  return v_id;
end;
$$;

revoke all on function public.calendar_last_platform_change(text, uuid) from public, anon, authenticated;
revoke all on function public.apply_google_production(uuid, text, timestamptz, timestamptz, text, text) from public, anon, authenticated;
revoke all on function public.apply_google_event(uuid, text, timestamptz, timestamptz, text, text) from public, anon, authenticated;
revoke all on function public.delete_event_from_google(uuid) from public, anon, authenticated;
revoke all on function public.import_google_event(text, text, timestamptz, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.calendar_last_platform_change(text, uuid) to service_role;
grant execute on function public.apply_google_production(uuid, text, timestamptz, timestamptz, text, text) to service_role;
grant execute on function public.apply_google_event(uuid, text, timestamptz, timestamptz, text, text) to service_role;
grant execute on function public.delete_event_from_google(uuid) to service_role;
grant execute on function public.import_google_event(text, text, timestamptz, timestamptz, text, text, text) to service_role;
grant all on public.calendar_google_state to service_role;

-- Actividad: la marca de versión de Google no cuenta como cambio; lo que llega de Google figura como "Google Calendar".
create or replace function public.log_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  id_column text := coalesce(TG_ARGV[0], 'id');
  old_row jsonb := case when TG_OP <> 'INSERT' then to_jsonb(OLD) end;
  new_row jsonb := case when TG_OP <> 'DELETE' then to_jsonb(NEW) end;
  row_data jsonb := coalesce(new_row, old_row);
  target uuid;
  diff jsonb;
  actor uuid := auth.uid();
  actor_name text;
begin
  begin
    target := (row_data ->> id_column)::uuid;
  exception when others then
    return null;
  end;
  if target is null then return null; end if;

  if TG_OP = 'UPDATE' then
    select jsonb_object_agg(n.key, jsonb_build_object('antes', old_row -> n.key, 'despues', n.value))
      into diff
      from jsonb_each(new_row) n
     where n.key not in ('updated_at', 'google_event_id', 'google_calendar_id', 'google_synced_at', 'google_etag')
       and (old_row -> n.key) is distinct from n.value;
    if diff is null then return null; end if;
  elsif TG_OP = 'INSERT' then
    diff := new_row - 'created_at' - 'updated_at';
  else
    diff := old_row;
  end if;

  if actor is not null then
    select full_name into actor_name from public.profiles where id = actor;
  end if;

  begin
    insert into public.activity_history
      (entity_type, entity_id, action, description, performed_by_user_id, performed_by_name,
       changes, context, is_automatic)
    values
      (TG_TABLE_NAME, target, TG_OP,
       coalesce(row_data ->> 'name', row_data ->> 'title', row_data ->> 'full_name',
                row_data ->> 'root_name', row_data ->> 'summary', left(row_data ->> 'description', 120)),
       actor, coalesce(actor_name, case when actor is null and coalesce(current_setting('aeropro.from_google', true), '') = '1' then 'Google Calendar' when actor is null then 'Sistema' end),
       diff,
       nullif(jsonb_strip_nulls(jsonb_build_object(
         'job_id', row_data -> 'job_id', 'production_id', row_data -> 'production_id',
         'project_id', row_data -> 'project_id', 'client_id', row_data -> 'client_id',
         'request_id', row_data -> 'request_id', 'deliverable_id', row_data -> 'deliverable_id',
         'plan_id', row_data -> 'plan_id', 'user_id', row_data -> 'user_id',
         'event_id', row_data -> 'event_id')), '{}'::jsonb),
       pg_trigger_depth() > 1);
  exception when others then
    raise warning 'activity_history: no se pudo registrar % en %: %', TG_OP, TG_TABLE_NAME, sqlerrm;
  end;
  return null;
end;
$$;


commit;
