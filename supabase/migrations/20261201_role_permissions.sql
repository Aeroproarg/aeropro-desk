-- Permisos por rol (pedido 01/12/2026):
--   * Eliminar: solo Coordinación y Administración.
--   * Crear y editar clientes, proyectos, solicitudes, trabajos, producciones y piezas: Coordinación,
--     Administración, Producción o Responsable de proyecto.
--   * Edición (y Freelance) ve todo, pero solo cambia SUS piezas (estado, versiones, devoluciones, envíos).
--     Las descargas del NAS las sigue confirmando como hasta ahora (eso va por sus propias funciones).
-- Ejecutar UNA sola vez, después de 20261130_safe_delete.sql.
begin;

-- 1. Quién puede eliminar.
create or replace function public.can_delete_records()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'ACTIVE')
     and exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                  where ur.user_id = auth.uid() and r.name in ('COORDINACION', 'ADMINISTRACION'));
$$;

-- 2. Quién puede crear y editar registros generales.
create function public.can_manage_records()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'ACTIVE')
     and exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                  where ur.user_id = auth.uid()
                    and r.name in ('COORDINACION', 'ADMINISTRACION', 'PRODUCCION', 'RESPONSABLE_PROYECTO'));
$$;
revoke all on function public.can_manage_records() from public, anon;
grant execute on function public.can_manage_records() to authenticated;

-- La pieza es del usuario actual (es su editor).
create function public.is_my_piece(p_deliverable_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.deliverables d join public.profiles p on p.id = auth.uid() and p.status = 'ACTIVE'
                  where d.id = p_deliverable_id and d.editor_user_id = auth.uid());
$$;
revoke all on function public.is_my_piece(uuid) from public, anon;
grant execute on function public.is_my_piece(uuid) to authenticated;

-- 3. Registros generales: solo quienes gestionan.
drop policy "Authenticated users can create clients" on public.clients;
drop policy "Authenticated users can update clients" on public.clients;
create policy clients_insert on public.clients for insert to authenticated with check (public.can_manage_records());
create policy clients_update on public.clients for update to authenticated using (public.can_manage_records()) with check (public.can_manage_records());

drop policy "Authenticated users can create projects" on public.projects;
drop policy "Authenticated users can update projects" on public.projects;
create policy projects_insert on public.projects for insert to authenticated with check (public.can_manage_records());
create policy projects_update on public.projects for update to authenticated using (public.can_manage_records()) with check (public.can_manage_records());

drop policy "Authenticated users can create requests" on public.requests;
drop policy "Authenticated users can update requests" on public.requests;
create policy requests_insert on public.requests for insert to authenticated with check (public.can_manage_records());
create policy requests_update on public.requests for update to authenticated using (public.can_manage_records()) with check (public.can_manage_records());

drop policy "Authenticated users can create jobs" on public.jobs;
drop policy "Authenticated users can update jobs" on public.jobs;
create policy jobs_insert on public.jobs for insert to authenticated with check (public.can_manage_records());
create policy jobs_update on public.jobs for update to authenticated using (public.can_manage_records()) with check (public.can_manage_records());

drop policy "Authenticated users can create productions" on public.productions;
drop policy "Authenticated users can update productions" on public.productions;
create policy productions_insert on public.productions for insert to authenticated with check (public.can_manage_records());
create policy productions_update on public.productions for update to authenticated using (public.can_manage_records()) with check (public.can_manage_records());

drop policy "Authenticated users can create production jobs" on public.production_jobs;
create policy production_jobs_insert on public.production_jobs for insert to authenticated with check (public.can_manage_records());

drop policy "Authenticated users can create production participants" on public.production_participants;
drop policy "Authenticated users can update production participants" on public.production_participants;
create policy production_participants_insert on public.production_participants for insert to authenticated with check (public.can_manage_records());
create policy production_participants_update on public.production_participants for update to authenticated using (public.can_manage_records()) with check (public.can_manage_records());

drop policy "Authenticated users can create production equipment" on public.production_equipment;
create policy production_equipment_insert on public.production_equipment for insert to authenticated with check (public.can_manage_records());

drop policy "Authenticated users can create production checklist" on public.production_checklist_items;
drop policy "Authenticated users can update production checklist" on public.production_checklist_items;
create policy production_checklist_insert on public.production_checklist_items for insert to authenticated with check (public.can_manage_records());
create policy production_checklist_update on public.production_checklist_items for update to authenticated using (public.can_manage_records()) with check (public.can_manage_records());

drop policy "Authenticated users can create deliverable groups" on public.deliverable_groups;
create policy deliverable_groups_insert on public.deliverable_groups for insert to authenticated with check (public.can_manage_records());

-- Los borrados sueltos de vínculos y equipo de producción, también solo quienes gestionan.
drop policy "Authenticated users can delete deliverable groups" on public.deliverable_groups;
create policy deliverable_groups_delete on public.deliverable_groups for delete to authenticated using (public.can_manage_records());
drop policy "Authenticated users can delete production jobs" on public.production_jobs;
create policy production_jobs_delete on public.production_jobs for delete to authenticated using (public.can_manage_records());
drop policy "Authenticated users can delete production participants" on public.production_participants;
create policy production_participants_delete on public.production_participants for delete to authenticated using (public.can_manage_records());
drop policy "Authenticated users can delete production equipment" on public.production_equipment;
create policy production_equipment_delete on public.production_equipment for delete to authenticated using (public.can_manage_records());
drop policy "Authenticated users can delete production checklist" on public.production_checklist_items;
create policy production_checklist_delete on public.production_checklist_items for delete to authenticated using (public.can_manage_records());

-- 4. Piezas: crear, solo quienes gestionan. Editar: quienes gestionan, o su editor (sin pasársela a otro).
drop policy "Authenticated users can create deliverables" on public.deliverables;
drop policy "Authenticated users can update deliverables" on public.deliverables;
create policy deliverables_insert on public.deliverables for insert to authenticated with check (public.can_manage_records());
create policy deliverables_update on public.deliverables for update to authenticated
  using (public.can_manage_records() or (editor_user_id = auth.uid() and public.is_active_user()))
  with check (public.can_manage_records() or (editor_user_id = auth.uid() and public.is_active_user()));

-- 5. Lo que cuelga de una pieza (versiones, devoluciones, envíos): quienes gestionan o el editor de esa pieza.
drop policy "Authenticated users can create deliverable versions" on public.deliverable_versions;
drop policy "Authenticated users can update deliverable versions" on public.deliverable_versions;
create policy deliverable_versions_insert on public.deliverable_versions for insert to authenticated
  with check (public.can_manage_records() or public.is_my_piece(deliverable_id));
create policy deliverable_versions_update on public.deliverable_versions for update to authenticated
  using (public.can_manage_records() or public.is_my_piece(deliverable_id))
  with check (public.can_manage_records() or public.is_my_piece(deliverable_id));

drop policy "Authenticated users can create feedback items" on public.feedback_items;
drop policy "Authenticated users can update feedback items" on public.feedback_items;
create policy feedback_items_insert on public.feedback_items for insert to authenticated
  with check (public.can_manage_records() or public.is_my_piece(deliverable_id));
create policy feedback_items_update on public.feedback_items for update to authenticated
  using (public.can_manage_records() or public.is_my_piece(deliverable_id))
  with check (public.can_manage_records() or public.is_my_piece(deliverable_id));

drop policy "Authenticated users can create client sends" on public.client_sends;
drop policy "Authenticated users can update client sends" on public.client_sends;
create policy client_sends_insert on public.client_sends for insert to authenticated
  with check (public.can_manage_records() or public.is_my_piece(deliverable_id));
create policy client_sends_update on public.client_sends for update to authenticated
  using (public.can_manage_records() or public.is_my_piece(deliverable_id))
  with check (public.can_manage_records() or public.is_my_piece(deliverable_id));

-- 6. Pendientes: solo quienes gestionan.
drop policy "Authenticated users can create pending items" on public.pending_items;
drop policy "Authenticated users can update pending items" on public.pending_items;
create policy pending_items_insert on public.pending_items for insert to authenticated with check (public.can_manage_records());
create policy pending_items_update on public.pending_items for update to authenticated using (public.can_manage_records()) with check (public.can_manage_records());

commit;
