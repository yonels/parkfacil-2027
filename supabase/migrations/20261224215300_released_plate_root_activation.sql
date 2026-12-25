-- Pago liberado: ParkFacil Root también puede activar o desactivar el módulo en
-- un estacionamiento (SOL-2026-12-24-006, decisión del usuario 2026-12-24).
--
-- Root SOLO cambia la activación. Patentes, importación y regularización siguen
-- exigiendo company_admin (released_plate_admin_actor / released_payment_admin_actor,
-- sin cambios). Queda registrado quién hizo el último cambio (updated_by*).
-- Reemplaza una función; no modifica datos.

create or replace function public.released_plate_set_parking(p_actor_id uuid, p_parking_id uuid, p_enabled boolean)
returns public.released_plate_parking_settings
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_company text;
  v_email text;
  v_row public.released_plate_parking_settings%rowtype;
begin
  select company_id into v_company from public.parkings where id = p_parking_id;
  if v_company is null then
    raise exception 'RELEASED_PLATE_PARKING_NOT_FOUND' using errcode = '23514';
  end if;
  -- Root se verifica en auth.users, no en lo que envíe la aplicación.
  select email into v_email from auth.users
  where id = p_actor_id and raw_app_meta_data->>'role' = 'platform_admin';
  if v_email is null then
    v_email := public.released_plate_admin_actor(p_actor_id, v_company);
  end if;
  insert into public.released_plate_parking_settings (parking_id, company_id, enabled, updated_by, updated_by_email, updated_at)
  values (p_parking_id, v_company, coalesce(p_enabled, false), p_actor_id, v_email, clock_timestamp())
  on conflict (parking_id) do update
    set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_by_email = excluded.updated_by_email, updated_at = excluded.updated_at
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.released_plate_set_parking(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.released_plate_set_parking(uuid, uuid, boolean) to service_role;

comment on table public.released_plate_parking_settings is 'Pago liberado (modelo cliente): activación por estacionamiento hecha por el administrador de la empresa o por ParkFacil Root.';
