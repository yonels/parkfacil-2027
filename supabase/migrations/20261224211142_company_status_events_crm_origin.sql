-- SOL-2026-12-24-003: el CRM también puede activar o desactivar una empresa.
-- Quien actúa desde el CRM no tiene usuario en esta aplicación: se registra su correo
-- y el origen. Los cambios de Root siguen exigiendo su usuario.
begin;

alter table public.company_status_events add column if not exists origin text not null default 'ROOT';
alter table public.company_status_events alter column actor_id drop not null;
alter table public.company_status_events drop constraint if exists company_status_events_origin_actor_check;
alter table public.company_status_events add constraint company_status_events_origin_actor_check check (
  (origin = 'ROOT' and actor_id is not null)
  or (origin = 'CRM' and actor_id is null and nullif(btrim(coalesce(actor_email, '')), '') is not null)
);

-- Con p_origin por defecto, las llamadas actuales de Root (6 parámetros) siguen igual.
drop function if exists public.set_company_service_status(text, text, text, text, uuid, text);

create or replace function public.set_company_service_status(
  p_company_id text,
  p_new_status text,
  p_reason_code text,
  p_reason_detail text,
  p_actor_id uuid,
  p_actor_email text,
  p_origin text default 'ROOT'
) returns public.company_status_events
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company public.companies%rowtype;
  v_event public.company_status_events%rowtype;
begin
  select * into v_company from public.companies where id = p_company_id for update;
  if not found then raise exception 'COMPANY_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_company.relationship_type <> 'client' then raise exception 'COMPANY_STATUS_NOT_MANAGEABLE' using errcode = 'P0001'; end if;
  if p_new_status not in ('active', 'inactive') or v_company.status not in ('active', 'inactive') then
    raise exception 'COMPANY_STATUS_NOT_MANAGEABLE' using errcode = 'P0001';
  end if;
  if v_company.status = p_new_status then raise exception 'COMPANY_STATUS_UNCHANGED' using errcode = 'P0001'; end if;

  update public.companies set status = p_new_status, updated_at = now() where id = p_company_id;
  insert into public.company_status_events (company_id, previous_status, new_status, reason_code, reason_detail, actor_id, actor_email, origin)
  values (p_company_id, v_company.status, p_new_status, p_reason_code, nullif(btrim(coalesce(p_reason_detail, '')), ''), p_actor_id, p_actor_email, p_origin)
  returning * into v_event;
  return v_event;
end;
$$;

revoke all on function public.set_company_service_status(text, text, text, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_company_service_status(text, text, text, text, uuid, text, text) to service_role;

commit;
