-- Referencia del contrato correlativa para los módulos Off Street (SOL-2026-12-18-002).
-- Decisión del usuario (2026-12-18): la «Referencia del contrato» la genera ParkFacil
-- como correlativo; el «N.º de propuesta CRM» se elige desde el CRM (pantalla).
--
-- Formato: CUP-AAAA-NNNN (Cupones) y PL-AAAA-NNNN (Pago liberado); reinicia cada año.
-- Una nueva versión del mismo contrato (misma empresa en Cupones, mismo estacionamiento
-- en Pago liberado) conserva la referencia ya asignada. Se asigna con un trigger
-- BEFORE INSERT: no cambia las funciones de guardado y cualquier valor enviado por la
-- pantalla se reemplaza.

create table if not exists public.module_contract_reference_counters (
  module text not null check (module in ('CUP', 'PL')),
  year integer not null check (year between 2000 and 2999),
  last_value integer not null default 0 check (last_value >= 0),
  primary key (module, year)
);

alter table public.module_contract_reference_counters enable row level security;
revoke all on public.module_contract_reference_counters from public, anon, authenticated;
grant select on public.module_contract_reference_counters to service_role;

create or replace function public.next_module_contract_reference(p_module text, p_at timestamptz default now())
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_year integer := extract(year from (p_at at time zone 'America/Santiago'))::integer;
  v_value integer;
begin
  if p_module not in ('CUP', 'PL') then
    raise exception 'MODULE_CONTRACT_REFERENCE_MODULE_INVALID' using errcode = '22023';
  end if;
  insert into public.module_contract_reference_counters as c (module, year, last_value)
  values (p_module, v_year, 1)
  on conflict (module, year) do update set last_value = c.last_value + 1
  returning c.last_value into v_value;
  return p_module || '-' || v_year::text || '-' || lpad(v_value::text, 4, '0');
end;
$$;

revoke all on function public.next_module_contract_reference(text, timestamptz) from public, anon, authenticated;

create or replace function public.assign_module_contract_reference()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing text;
begin
  if tg_table_name = 'coupon_module_contracts' then
    select contract_reference into v_existing from public.coupon_module_contracts
     where company_id = new.company_id and contract_reference ~ '^CUP-[0-9]{4}-[0-9]{4,}$'
     order by version desc limit 1;
    new.contract_reference := coalesce(v_existing, public.next_module_contract_reference('CUP'));
  elsif tg_table_name = 'released_payment_contracts' then
    select contract_reference into v_existing from public.released_payment_contracts
     where parking_id = new.parking_id and contract_reference ~ '^PL-[0-9]{4}-[0-9]{4,}$'
     order by version desc limit 1;
    new.contract_reference := coalesce(v_existing, public.next_module_contract_reference('PL'));
  end if;
  return new;
end;
$$;

revoke all on function public.assign_module_contract_reference() from public, anon, authenticated;

drop trigger if exists coupon_module_contracts_assign_reference on public.coupon_module_contracts;
create trigger coupon_module_contracts_assign_reference
  before insert on public.coupon_module_contracts
  for each row execute function public.assign_module_contract_reference();

drop trigger if exists released_payment_contracts_assign_reference on public.released_payment_contracts;
create trigger released_payment_contracts_assign_reference
  before insert on public.released_payment_contracts
  for each row execute function public.assign_module_contract_reference();
