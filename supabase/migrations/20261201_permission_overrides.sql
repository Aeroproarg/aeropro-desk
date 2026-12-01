-- Quién gestiona la plataforma (pedido 01/12/2026):
--   * Crear y editar clientes, proyectos, solicitudes, trabajos, producciones y piezas:
--     Coordinación, Administración y Responsable de proyecto. Producción, Edición y Freelance no.
--   * Eliminar: Coordinación y Administración.
--   * Además, a una persona puntual se le pueden dar estos permisos desde su ficha en Usuarios,
--     sin cambiarle el rol ("Puede crear y editar" / "Puede eliminar").
-- Ejecutar UNA sola vez, después de 20261201_role_permissions.sql.
begin;

alter table public.profiles
  add column extra_can_manage boolean not null default false,
  add column extra_can_delete boolean not null default false;

create or replace function public.can_manage_records()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'ACTIVE')
     and (
       exists (select 1 from public.profiles where id = auth.uid() and extra_can_manage)
       or exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                   where ur.user_id = auth.uid()
                     and r.name in ('COORDINACION', 'ADMINISTRACION', 'RESPONSABLE_PROYECTO'))
     );
$$;

create or replace function public.can_delete_records()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'ACTIVE')
     and (
       exists (select 1 from public.profiles where id = auth.uid() and extra_can_delete)
       or exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                   where ur.user_id = auth.uid() and r.name in ('COORDINACION', 'ADMINISTRACION'))
     );
$$;

-- Lo cambia solo Coordinación o Administración. Queda en Actividad a nombre de quien lo cambió.
create function public.admin_set_user_permissions(p_user_id uuid, p_can_manage boolean, p_can_delete boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage_users() then
    raise exception 'No tenés permiso para gestionar usuarios.';
  end if;
  update public.profiles
     set extra_can_manage = coalesce(p_can_manage, false),
         extra_can_delete = coalesce(p_can_delete, false)
   where id = p_user_id
     and (extra_can_manage, extra_can_delete) is distinct from (coalesce(p_can_manage, false), coalesce(p_can_delete, false));
end;
$$;
revoke all on function public.admin_set_user_permissions(uuid, boolean, boolean) from public, anon;
grant execute on function public.admin_set_user_permissions(uuid, boolean, boolean) to authenticated;

commit;
