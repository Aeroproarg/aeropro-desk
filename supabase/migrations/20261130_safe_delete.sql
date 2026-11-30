-- Eliminar registros de forma segura: clientes, proyectos, solicitudes, trabajos, piezas y producciones.
-- Ejecutar UNA sola vez, después de 20261028_calendar.sql.
-- Reglas acordadas:
--   * Puede eliminar quien puede editar: usuario activo con Coordinación, Administración, Producción,
--     Responsable de proyecto o Edición (Freelance no).
--   * Si el registro tiene contenido (piezas, material, carpeta NAS, reuniones, etc.) NO se elimina:
--     se explica qué tiene para que se cancele o archive en su lugar.
--   * Nada del NAS se toca: solo se borran filas de la base. Todo queda en Actividad.
begin;

create function public.can_delete_records()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'ACTIVE')
     and exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                  where ur.user_id = auth.uid()
                    and r.name in ('COORDINACION', 'ADMINISTRACION', 'PRODUCCION', 'RESPONSABLE_PROYECTO', 'EDITOR'));
$$;
revoke all on function public.can_delete_records() from public, anon;
grant execute on function public.can_delete_records() to authenticated;

-- "3 piezas" / "1 pieza"; nada si es 0.
create function public.delete_count_label(n bigint, singular text, plural text)
returns text language sql immutable set search_path = '' as $$
  select case when n = 0 then null when n = 1 then '1 ' || singular else n || ' ' || plural end;
$$;
revoke all on function public.delete_count_label(bigint, text, text) from public, anon;

-- Qué impide eliminar (blockers) y qué se borraría junto (removes). Solo cuenta: no cambia nada.
create function public.record_delete_check(p_kind text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  blockers text[] := '{}';
  removes text[] := '{}';
  piece_status text;
  production_status text;
begin
  if not public.is_active_user() then
    raise exception 'No autorizado.';
  end if;

  case p_kind
  when 'client' then
    if not exists (select 1 from public.clients where id = p_id) then raise exception 'El cliente no existe.'; end if;
    blockers := array[
      public.delete_count_label((select count(*) from public.projects where client_id = p_id), 'proyecto', 'proyectos'),
      public.delete_count_label((select count(*) from public.requests where client_id = p_id), 'solicitud', 'solicitudes')];

  when 'project' then
    if not exists (select 1 from public.projects where id = p_id) then raise exception 'El proyecto no existe.'; end if;
    blockers := array[
      public.delete_count_label((select count(*) from public.jobs where project_id = p_id), 'trabajo', 'trabajos'),
      public.delete_count_label((select count(*) from public.requests where project_id = p_id), 'solicitud', 'solicitudes'),
      public.delete_count_label((select count(*) from public.events where project_id = p_id), 'reunión', 'reuniones'),
      public.delete_count_label((select count(*) from public.nas_material_detections where project_id = p_id), 'material detectado en el NAS', 'materiales detectados en el NAS')];
    removes := array[
      public.delete_count_label((select count(*) from public.pending_items where project_id = p_id), 'pendiente', 'pendientes')];

  when 'request' then
    if not exists (select 1 from public.requests where id = p_id) then raise exception 'La solicitud no existe.'; end if;
    blockers := array[
      public.delete_count_label((select count(*) from public.jobs where source_request_id = p_id), 'trabajo generado', 'trabajos generados')];
    removes := array[
      public.delete_count_label((select count(*) from public.request_followups where request_id = p_id), 'seguimiento', 'seguimientos'),
      public.delete_count_label((select count(*) from public.pending_items where request_id = p_id), 'pendiente', 'pendientes')];

  when 'job' then
    if not exists (select 1 from public.jobs where id = p_id) then raise exception 'El trabajo no existe.'; end if;
    blockers := array[
      public.delete_count_label((select count(*) from public.deliverables where job_id = p_id), 'pieza', 'piezas'),
      public.delete_count_label((select count(*) from public.production_jobs where job_id = p_id), 'producción vinculada', 'producciones vinculadas'),
      public.delete_count_label((select count(*) from public.events where job_id = p_id), 'reunión', 'reuniones'),
      public.delete_count_label((select count(*) from public.minutes where job_id = p_id), 'minuta', 'minutas'),
      public.delete_count_label((select count(*) from public.comments where job_id = p_id), 'comentario', 'comentarios'),
      public.delete_count_label((select count(*) from public.attachments where job_id = p_id), 'adjunto', 'adjuntos'),
      public.delete_count_label((select count(*) from public.scope_changes where job_id = p_id), 'cambio de alcance', 'cambios de alcance'),
      public.delete_count_label((select count(*) from public.administrative_items where job_id = p_id), 'ítem administrativo', 'ítems administrativos')];
    removes := array[
      public.delete_count_label((select count(*) from public.deliverable_groups where job_id = p_id), 'grupo de piezas vacío', 'grupos de piezas vacíos'),
      public.delete_count_label((select count(*) from public.pending_items where job_id = p_id), 'pendiente', 'pendientes')];

  when 'piece' then
    select status::text into piece_status from public.deliverables where id = p_id;
    if not found then raise exception 'La pieza no existe.'; end if;
    blockers := array[
      case when piece_status not in ('DEFINED', 'PENDING_MATERIAL', 'READY_POST') then 'la edición ya empezó' end,
      public.delete_count_label((select count(*) from public.deliverable_versions where deliverable_id = p_id), 'versión', 'versiones'),
      public.delete_count_label((select count(*) from public.editing_sessions where deliverable_id = p_id), 'sesión de edición', 'sesiones de edición'),
      public.delete_count_label((select count(*) from public.feedback_items where deliverable_id = p_id), 'devolución', 'devoluciones'),
      public.delete_count_label((select count(*) from public.client_sends where deliverable_id = p_id), 'envío al cliente', 'envíos al cliente'),
      public.delete_count_label((select count(*) from public.comments where deliverable_id = p_id), 'comentario', 'comentarios'),
      public.delete_count_label((select count(*) from public.attachments where deliverable_id = p_id), 'adjunto', 'adjuntos')];
    removes := array[
      public.delete_count_label((select count(*) from public.deliverable_productions where deliverable_id = p_id), 'vínculo con producción', 'vínculos con producciones'),
      public.delete_count_label((select count(*) from public.pending_items where deliverable_id = p_id), 'pendiente', 'pendientes')];

  when 'production' then
    select status::text into production_status from public.productions where id = p_id;
    if not found then raise exception 'La producción no existe.'; end if;
    blockers := array[
      case when production_status = 'COMPLETED' then 'figura como realizada' end,
      case when exists (select 1 from public.nas_folder_plans where production_id = p_id) then 'carpeta en el NAS' end,
      public.delete_count_label((select count(*) from public.material_downloads where production_id = p_id), 'descarga de material', 'descargas de material'),
      public.delete_count_label((select count(*) from public.material_backups where production_id = p_id), 'backup de material', 'backups de material'),
      public.delete_count_label((select count(*) from public.nas_material_detections where production_id = p_id), 'material detectado en el NAS', 'materiales detectados en el NAS'),
      public.delete_count_label((select count(*) from public.deliverable_productions where production_id = p_id), 'pieza vinculada', 'piezas vinculadas'),
      public.delete_count_label((select count(*) from public.events where production_id = p_id), 'reunión', 'reuniones'),
      public.delete_count_label((select count(*) from public.comments where production_id = p_id), 'comentario', 'comentarios'),
      public.delete_count_label((select count(*) from public.attachments where production_id = p_id), 'adjunto', 'adjuntos')];
    removes := array[
      public.delete_count_label((select count(*) from public.production_jobs where production_id = p_id), 'vínculo con trabajo', 'vínculos con trabajos'),
      public.delete_count_label((select count(*) from public.production_participants where production_id = p_id)
                              + (select count(*) from public.production_external_participants where production_id = p_id), 'persona del equipo', 'personas del equipo'),
      public.delete_count_label((select count(*) from public.production_equipment where production_id = p_id), 'equipo asignado', 'equipos asignados'),
      public.delete_count_label((select count(*) from public.production_checklist_items where production_id = p_id), 'ítem de checklist', 'ítems de checklist'),
      public.delete_count_label((select count(*) from public.pending_items where production_id = p_id), 'pendiente', 'pendientes')];

  else
    raise exception 'Tipo de registro desconocido: %', p_kind;
  end case;

  return jsonb_build_object(
    'can_delete', public.can_delete_records(),
    'blockers', to_jsonb(array_remove(blockers, null)),
    'removes', to_jsonb(array_remove(removes, null)));
end;
$$;
revoke all on function public.record_delete_check(text, uuid) from public, anon;
grant execute on function public.record_delete_check(text, uuid) to authenticated;

-- Elimina si está permitido y no tiene contenido. Vuelve a revisar todo en el momento (no confía en la pantalla).
create function public.delete_record(p_kind text, p_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if not public.can_delete_records() then
    raise exception 'No tenés permiso para eliminar.';
  end if;

  -- Bloquea la fila para que nadie le agregue contenido mientras se revisa.
  case p_kind
    when 'client' then perform 1 from public.clients where id = p_id for update;
    when 'project' then perform 1 from public.projects where id = p_id for update;
    when 'request' then perform 1 from public.requests where id = p_id for update;
    when 'job' then perform 1 from public.jobs where id = p_id for update;
    when 'piece' then perform 1 from public.deliverables where id = p_id for update;
    when 'production' then perform 1 from public.productions where id = p_id for update;
    else raise exception 'Tipo de registro desconocido: %', p_kind;
  end case;

  result := public.record_delete_check(p_kind, p_id);
  if jsonb_array_length(result -> 'blockers') > 0 then
    raise exception 'No se puede eliminar: %',
      (select string_agg(value, ', ') from jsonb_array_elements_text(result -> 'blockers'));
  end if;

  case p_kind
    when 'client' then delete from public.clients where id = p_id;
    when 'project' then delete from public.projects where id = p_id;
    when 'request' then delete from public.requests where id = p_id;
    when 'job' then delete from public.jobs where id = p_id;
    when 'piece' then delete from public.deliverables where id = p_id;
    when 'production' then delete from public.productions where id = p_id;
  end case;
end;
$$;
revoke all on function public.delete_record(text, uuid) from public, anon;
grant execute on function public.delete_record(text, uuid) to authenticated;

commit;
