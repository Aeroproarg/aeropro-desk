-- Notificaciones y comentarios (pedido 03/12/2026).
--   * Cada persona recibe avisos de lo que la involucra: piezas, producciones, reuniones, trabajos/proyectos
--     de los que es responsable, y comentarios donde la mencionan.
--   * No se avisa a uno mismo de lo que hizo. Los avisos repetidos del mismo tema en 10 minutos se juntan.
--   * Mail: un resumen diario (lo arma /api/notifications/digest). Cada uno lo puede apagar en Mi perfil.
-- Ejecutar UNA sola vez, después de 20261201_permission_overrides.sql.
begin;

-- 1. Tablas.
alter table public.notifications
  add column link text,
  add column actor_user_id uuid references public.profiles(id) on delete set null,
  add column emailed_at timestamptz;
create index if not exists notifications_user_unread_idx on public.notifications (user_id, created_at desc) where read_at is null;
create index if not exists notifications_to_email_idx on public.notifications (created_at) where emailed_at is null and read_at is null;

alter table public.profiles add column email_digest boolean not null default true;

-- Permisos: cada uno ve solo sus avisos; se crean y marcan por funciones.
do $$
declare p record;
begin
  for p in select policyname, tablename from pg_policies
           where schemaname = 'public' and tablename in ('notifications', 'comments', 'comment_mentions') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;
alter table public.notifications enable row level security;
alter table public.comments enable row level security;
alter table public.comment_mentions enable row level security;
create policy notifications_select_own on public.notifications for select to authenticated using (user_id = auth.uid());
create policy comments_select on public.comments for select to authenticated using (public.is_active_user());
create policy comment_mentions_select on public.comment_mentions for select to authenticated using (public.is_active_user());
grant select on public.notifications, public.comments, public.comment_mentions to authenticated;

-- 2. Crear un aviso.
create function public.notify_user(
  p_user uuid, p_type text, p_message text, p_entity_type text, p_entity_id uuid, p_link text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_user = auth.uid() then return; end if;
  if not exists (select 1 from public.profiles where id = p_user and status = 'ACTIVE') then return; end if;
  -- Mismo tema sin leer en los últimos 10 minutos: se actualiza en lugar de duplicar.
  update public.notifications
     set message = p_message, created_at = now(), actor_user_id = auth.uid(), link = p_link
   where user_id = p_user and type = p_type and related_entity_id is not distinct from p_entity_id
     and read_at is null and created_at > now() - interval '10 minutes';
  if found then return; end if;
  insert into public.notifications (user_id, type, message, related_entity_type, related_entity_id, link, actor_user_id)
  values (p_user, p_type, p_message, p_entity_type, p_entity_id, p_link, auth.uid());
end;
$$;
revoke all on function public.notify_user(uuid, text, text, text, uuid, text) from public, anon, authenticated;

create function public.fmt_ar(p timestamptz) returns text language sql stable set search_path = '' as $$
  select to_char(p at time zone 'America/Argentina/Buenos_Aires', 'DD/MM HH24:MI');
$$;

-- 3. Piezas: asignación de editor y cambios de estado.
create function public.notify_deliverable() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  link text := '/trabajos/' || new.job_id || '/entregables/' || new.id;
  label text := '«' || new.name || '»';
  st text := new.status::text;
begin
  if new.editor_user_id is not null and new.editor_user_id is distinct from (case when tg_op = 'UPDATE' then old.editor_user_id end) then
    perform public.notify_user(new.editor_user_id, 'PIECE_ASSIGNED', 'Te asignaron la pieza ' || label ||
      coalesce(' · primer corte ' || public.fmt_ar(new.target_first_cut_at), ''), 'deliverable', new.id, link);
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if st = 'READY_POST' then
      perform public.notify_user(new.editor_user_id, 'PIECE_STATUS', 'Ya está el material: la pieza ' || label || ' está lista para editar', 'deliverable', new.id, link);
    elsif st = 'CORRECTIONS' then
      perform public.notify_user(new.editor_user_id, 'PIECE_STATUS', 'La pieza ' || label || ' tiene correcciones', 'deliverable', new.id, link);
    elsif st in ('APPROVED', 'DELIVERED') then
      perform public.notify_user(new.editor_user_id, 'PIECE_STATUS', 'La pieza ' || label || case when st = 'APPROVED' then ' fue aprobada' else ' fue entregada al cliente' end, 'deliverable', new.id, link);
      perform public.notify_user(new.responsible_user_id, 'PIECE_STATUS', 'La pieza ' || label || case when st = 'APPROVED' then ' fue aprobada' else ' fue entregada al cliente' end, 'deliverable', new.id, link);
    elsif st in ('COORDINATOR_REVIEW', 'INTERNAL_REVIEW', 'CLIENT_REVIEW') then
      perform public.notify_user(new.responsible_user_id, 'PIECE_STATUS', 'La pieza ' || label || ' pasó a revisión', 'deliverable', new.id, link);
    end if;
  end if;
  return new;
end;
$$;
create trigger notify_deliverable after insert or update of editor_user_id, status on public.deliverables
  for each row execute function public.notify_deliverable();

-- 4. Producciones: te suman al equipo, cambia fecha/lugar, se cancela, sos responsable.
create function public.notify_production_participant() returns trigger language plpgsql security definer set search_path = '' as $$
declare pr record;
begin
  select id, name, start_at, location into pr from public.productions where id = new.production_id;
  perform public.notify_user(new.user_id, 'PRODUCTION_TEAM', 'Te sumaron a la producción «' || pr.name || '»' ||
    coalesce(' · ' || public.fmt_ar(pr.start_at), '') || coalesce(' · ' || pr.location, ''), 'production', pr.id, '/producciones/' || pr.id);
  return new;
end;
$$;
create trigger notify_production_participant after insert on public.production_participants
  for each row execute function public.notify_production_participant();

create function public.notify_production() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  msg text;
  person uuid;
begin
  if new.responsible_user_id is distinct from old.responsible_user_id then
    perform public.notify_user(new.responsible_user_id, 'PRODUCTION_RESPONSIBLE', 'Sos responsable de la producción «' || new.name || '»',
      'production', new.id, '/producciones/' || new.id);
  end if;
  if new.status::text = 'CANCELLED' and old.status::text <> 'CANCELLED' then
    msg := 'Se canceló la producción «' || new.name || '»';
  elsif new.start_at is distinct from old.start_at or new.location is distinct from old.location then
    msg := 'Cambió la producción «' || new.name || '»: ' || coalesce(public.fmt_ar(new.start_at), 'sin fecha') || coalesce(' · ' || new.location, '');
  end if;
  if msg is not null then
    for person in select distinct user_id from public.production_participants where production_id = new.id and user_id is not null
                  union select new.responsible_user_id loop
      perform public.notify_user(person, 'PRODUCTION_CHANGED', msg, 'production', new.id, '/producciones/' || new.id);
    end loop;
  end if;
  return new;
end;
$$;
create trigger notify_production after update on public.productions
  for each row execute function public.notify_production();

-- 5. Reuniones: te invitan, cambia o se cancela.
create function public.notify_event_participant() returns trigger language plpgsql security definer set search_path = '' as $$
declare ev record;
begin
  select id, title, start_at into ev from public.events where id = new.event_id;
  perform public.notify_user(new.user_id, 'MEETING_INVITE', 'Te invitaron a «' || ev.title || '» · ' || public.fmt_ar(ev.start_at),
    'event', ev.id, '/calendario/eventos/' || ev.id);
  return new;
end;
$$;
create trigger notify_event_participant after insert on public.event_participants
  for each row execute function public.notify_event_participant();

create function public.notify_event() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  msg text;
  person uuid;
begin
  if new.status = 'CANCELLED' and old.status <> 'CANCELLED' then
    msg := 'Se canceló la reunión «' || new.title || '»';
  elsif new.start_at is distinct from old.start_at or new.location is distinct from old.location then
    msg := 'Cambió la reunión «' || new.title || '»: ' || public.fmt_ar(new.start_at) || coalesce(' · ' || new.location, '');
  end if;
  if msg is not null then
    for person in select distinct user_id from public.event_participants where event_id = new.id and user_id is not null loop
      perform public.notify_user(person, 'MEETING_CHANGED', msg, 'event', new.id, '/calendario/eventos/' || new.id);
    end loop;
  end if;
  return new;
end;
$$;
create trigger notify_event after update on public.events
  for each row execute function public.notify_event();

-- 6. Responsable de trabajo o proyecto.
create function public.notify_job_responsible() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.responsible_user_id is distinct from old.responsible_user_id then
    perform public.notify_user(new.responsible_user_id, 'JOB_RESPONSIBLE', 'Sos responsable del trabajo «' || new.name || '»',
      'job', new.id, '/trabajos/' || new.id);
  end if;
  return new;
end;
$$;
create trigger notify_job_responsible after insert or update of responsible_user_id on public.jobs
  for each row execute function public.notify_job_responsible();

create function public.notify_project_responsible() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.main_responsible_user_id is distinct from old.main_responsible_user_id then
    perform public.notify_user(new.main_responsible_user_id, 'PROJECT_RESPONSIBLE', 'Sos responsable del proyecto «' || new.name || '»',
      'project', new.id, '/proyectos/' || new.id);
  end if;
  return new;
end;
$$;
create trigger notify_project_responsible after insert or update of main_responsible_user_id on public.projects
  for each row execute function public.notify_project_responsible();

-- 7. Comentarios con menciones.
create function public.add_comment(p_entity_type text, p_entity_id uuid, p_text text, p_mentions uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_where text;
  v_link text;
  v_author text;
  person uuid;
begin
  if not public.is_active_user() then raise exception 'No autorizado.'; end if;
  if length(btrim(coalesce(p_text, ''))) = 0 then raise exception 'Escribí el comentario.'; end if;

  if p_entity_type = 'job' then
    select 'el trabajo «' || name || '»', '/trabajos/' || id into v_where, v_link from public.jobs where id = p_entity_id;
    insert into public.comments (job_id, author_user_id, text) values (p_entity_id, auth.uid(), btrim(p_text)) returning id into v_id;
  elsif p_entity_type = 'deliverable' then
    select 'la pieza «' || name || '»', '/trabajos/' || job_id || '/entregables/' || id into v_where, v_link from public.deliverables where id = p_entity_id;
    insert into public.comments (deliverable_id, author_user_id, text) values (p_entity_id, auth.uid(), btrim(p_text)) returning id into v_id;
  elsif p_entity_type = 'production' then
    select 'la producción «' || name || '»', '/producciones/' || id into v_where, v_link from public.productions where id = p_entity_id;
    insert into public.comments (production_id, author_user_id, text) values (p_entity_id, auth.uid(), btrim(p_text)) returning id into v_id;
  else
    raise exception 'Tipo desconocido: %', p_entity_type;
  end if;
  if v_where is null then raise exception 'No existe el registro.'; end if;

  select full_name into v_author from public.profiles where id = auth.uid();
  for person in select distinct unnest(coalesce(p_mentions, '{}')) loop
    insert into public.comment_mentions (comment_id, mentioned_user_id) values (v_id, person);
    perform public.notify_user(person, 'MENTION',
      v_author || ' te mencionó en ' || v_where || ': «' || left(btrim(p_text), 120) || case when length(btrim(p_text)) > 120 then '…' else '' end || '»',
      p_entity_type, p_entity_id, v_link);
  end loop;
  return v_id;
end;
$$;
revoke all on function public.add_comment(text, uuid, text, uuid[]) from public, anon;
grant execute on function public.add_comment(text, uuid, text, uuid[]) to authenticated;

create function public.delete_my_comment(p_id uuid) returns void language sql security definer set search_path = '' as $$
  delete from public.comments where id = p_id and author_user_id = auth.uid();
$$;
revoke all on function public.delete_my_comment(uuid) from public, anon;
grant execute on function public.delete_my_comment(uuid) to authenticated;

-- 8. Marcar como leídas y preferencia de mail.
create function public.mark_notifications_read(p_ids uuid[] default null) returns void language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any(p_ids));
$$;
revoke all on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;

create function public.set_my_email_digest(p_enabled boolean) returns void language sql security definer set search_path = '' as $$
  update public.profiles set email_digest = coalesce(p_enabled, true) where id = auth.uid();
$$;
revoke all on function public.set_my_email_digest(boolean) from public, anon;
grant execute on function public.set_my_email_digest(boolean) to authenticated;

-- 9. Recordatorio de entregas: piezas que vencen en las próximas 48 h (lo corre el resumen diario).
create function public.generate_deadline_reminders() returns integer language plpgsql security definer set search_path = '' as $$
declare
  d record;
  n integer := 0;
  msg text;
begin
  for d in select id, job_id, name, deadline, editor_user_id, responsible_user_id from public.deliverables
           where deadline between now() and now() + interval '48 hours'
             and status::text not in ('APPROVED', 'DELIVERED', 'OUT_OF_SCOPE') loop
    msg := 'La pieza «' || d.name || '» vence el ' || public.fmt_ar(d.deadline);
    if d.editor_user_id is not null and not exists (select 1 from public.notifications where user_id = d.editor_user_id
         and type = 'PIECE_DEADLINE' and related_entity_id = d.id and created_at > now() - interval '20 hours') then
      insert into public.notifications (user_id, type, message, related_entity_type, related_entity_id, link)
      values (d.editor_user_id, 'PIECE_DEADLINE', msg, 'deliverable', d.id, '/trabajos/' || d.job_id || '/entregables/' || d.id);
      n := n + 1;
    end if;
    if d.responsible_user_id is not null and d.responsible_user_id is distinct from d.editor_user_id
       and not exists (select 1 from public.notifications where user_id = d.responsible_user_id
         and type = 'PIECE_DEADLINE' and related_entity_id = d.id and created_at > now() - interval '20 hours') then
      insert into public.notifications (user_id, type, message, related_entity_type, related_entity_id, link)
      values (d.responsible_user_id, 'PIECE_DEADLINE', msg, 'deliverable', d.id, '/trabajos/' || d.job_id || '/entregables/' || d.id);
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;
revoke all on function public.generate_deadline_reminders() from public, anon, authenticated;
grant execute on function public.generate_deadline_reminders() to service_role;

commit;
