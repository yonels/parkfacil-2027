-- Off Street — Descuentos por locatario, etapa 1 (SOL-2026-11-12-001).
--
-- Decisiones del usuario (2026-12-25): cada tienda o restaurante de un
-- estacionamiento tiene un % de descuento definido en el Portal Cliente; en la
-- salida, el operador solo elige el locatario en el POS (sin N° de boleta). El
-- módulo no tiene costo y lo activa el administrador de la empresa o ParkFacil
-- Root en cada estacionamiento. Es independiente de Cupones.
--
-- Cada descuento tiene fecha de creación (automática) y de expiración
-- (obligatoria). Rige hasta el final del día de expiración, hora de Chile.
--
-- Esta etapa solo crea la activación y los locatarios. No toca parking_stays ni
-- el cobro: el POS todavía no aplica estos descuentos (etapas 2 y 3).
-- Acceso: solo vía API server-side (service_role); RLS sin políticas.

create table public.store_discount_parking_settings (
  parking_id uuid primary key references public.parkings(id) on delete restrict,
  company_id text not null references public.companies(id) on delete restrict,
  enabled boolean not null default false,
  updated_by uuid null references auth.users(id) on delete set null,
  updated_by_email text not null default '',
  updated_at timestamptz not null default clock_timestamp()
);

comment on table public.store_discount_parking_settings is 'Descuentos por locatario: activación por estacionamiento, hecha por el administrador de la empresa o por ParkFacil Root.';

create table public.store_discount_stores (
  id uuid primary key default gen_random_uuid(),
  parking_id uuid not null references public.parkings(id) on delete restrict,
  company_id text not null references public.companies(id) on delete restrict,
  name text not null check (name = btrim(name) and length(name) between 2 and 60),
  -- Compara nombres sin distinguir mayúsculas ni tildes («Café» = «CAFE»). La ñ sí distingue.
  name_key text not null generated always as (
    lower(translate(name, 'ÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑáàäâéèëêíìïîóòöôúùüû', 'AAAAEEEEIIIIOOOOUUUUñaaaaeeeeiiiioooouuuu'))
  ) stored,
  category text not null check (category in ('STORE', 'RESTAURANT', 'SERVICE')),
  discount_percent integer not null check (discount_percent between 0 and 100),
  expires_on date not null,
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'INACTIVE')),
  created_by uuid null references auth.users(id) on delete set null,
  created_by_email text not null default '',
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid null references auth.users(id) on delete set null,
  updated_by_email text not null default '',
  updated_at timestamptz not null default clock_timestamp()
);

comment on column public.store_discount_stores.expires_on is 'Último día en que rige el descuento, inclusive (America/Santiago).';
comment on table public.store_discount_stores is 'Descuentos por locatario: tiendas, restaurantes y servicios de un estacionamiento con su % de descuento. No se eliminan: se desactivan.';

create unique index store_discount_stores_name_uidx on public.store_discount_stores(parking_id, name_key);
create index store_discount_stores_company_idx on public.store_discount_stores(company_id);

create table public.store_discount_events (
  id uuid primary key default gen_random_uuid(),
  store_id uuid null references public.store_discount_stores(id) on delete restrict,
  parking_id uuid not null references public.parkings(id) on delete restrict,
  company_id text not null references public.companies(id) on delete restrict,
  event_type text not null check (event_type in ('MODULE_ENABLED', 'MODULE_DISABLED', 'CREATED', 'UPDATED', 'ACTIVATED', 'DEACTIVATED')),
  previous_values jsonb not null default '{}'::jsonb,
  new_values jsonb not null default '{}'::jsonb,
  actor_id uuid null references auth.users(id) on delete set null,
  actor_email text not null default '',
  created_at timestamptz not null default clock_timestamp(),
  check ((event_type in ('MODULE_ENABLED', 'MODULE_DISABLED')) = (store_id is null))
);

comment on table public.store_discount_events is 'Descuentos por locatario: historial inmutable de activaciones y cambios (quién, cuándo, valor anterior y nuevo).';

create index store_discount_events_store_idx on public.store_discount_events(store_id, created_at);
create index store_discount_events_parking_idx on public.store_discount_events(parking_id, created_at);

create function public.store_discount_block_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Única excepción: el borrado de un usuario deja actor_id en NULL (on delete set null).
  if tg_op = 'UPDATE' then
    if to_jsonb(new)->>'actor_id' is null and to_jsonb(new) - 'actor_id' = to_jsonb(old) - 'actor_id' then
      return new;
    end if;
  end if;
  raise exception 'STORE_DISCOUNT_IMMUTABLE' using errcode = '23514';
end;
$$;

create trigger store_discount_events_immutable
  before update or delete on public.store_discount_events
  for each row execute function public.store_discount_block_mutation();

create trigger store_discount_stores_no_delete
  before delete on public.store_discount_stores
  for each row execute function public.store_discount_block_mutation();

-- Actor: administrador activo de la empresa.
create function public.store_discount_admin_actor(p_actor_id uuid, p_company_id text)
returns text
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_email text;
begin
  select u.email into v_email
  from auth.users u
  join public.company_members cm on cm.user_id = u.id
  where u.id = p_actor_id and cm.company_id = p_company_id and cm.role = 'company_admin' and cm.status = 'active';
  if v_email is null then
    raise exception 'STORE_DISCOUNT_FORBIDDEN' using errcode = '42501';
  end if;
  return v_email;
end;
$$;

-- Activar o desactivar en un estacionamiento: administrador de la empresa o Root.
create function public.store_discount_set_parking(p_actor_id uuid, p_parking_id uuid, p_enabled boolean)
returns public.store_discount_parking_settings
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_company text;
  v_email text;
  v_before boolean;
  v_row public.store_discount_parking_settings%rowtype;
begin
  -- Bloquea el estacionamiento: dos cambios a la vez quedan en orden en el historial.
  select company_id into v_company from public.parkings where id = p_parking_id and type = 'OFF_STREET' for update;
  if v_company is null then
    raise exception 'STORE_DISCOUNT_PARKING_NOT_FOUND' using errcode = '23514';
  end if;
  -- Root se verifica en auth.users, no en lo que envíe la aplicación.
  select email into v_email from auth.users
  where id = p_actor_id and raw_app_meta_data->>'role' = 'platform_admin';
  if v_email is null then
    v_email := public.store_discount_admin_actor(p_actor_id, v_company);
  end if;
  select * into v_row from public.store_discount_parking_settings where parking_id = p_parking_id;
  v_before := coalesce(v_row.enabled, false);
  if v_row.parking_id is not null and v_before = coalesce(p_enabled, false) then
    return v_row;
  end if;
  insert into public.store_discount_parking_settings (parking_id, company_id, enabled, updated_by, updated_by_email, updated_at)
  values (p_parking_id, v_company, coalesce(p_enabled, false), p_actor_id, v_email, clock_timestamp())
  on conflict (parking_id) do update
    set company_id = excluded.company_id, enabled = excluded.enabled, updated_by = excluded.updated_by, updated_by_email = excluded.updated_by_email, updated_at = excluded.updated_at
  returning * into v_row;
  if v_before <> v_row.enabled then
    insert into public.store_discount_events (parking_id, company_id, event_type, previous_values, new_values, actor_id, actor_email)
    values (p_parking_id, v_company, case when v_row.enabled then 'MODULE_ENABLED' else 'MODULE_DISABLED' end,
      jsonb_build_object('enabled', v_before), jsonb_build_object('enabled', v_row.enabled), p_actor_id, v_email);
  end if;
  return v_row;
end;
$$;

-- Crear (p_store_id NULL) o modificar un locatario: solo el administrador de la empresa.
create function public.store_discount_save(
  p_actor_id uuid, p_company_id text, p_parking_id uuid, p_store_id uuid, p_expected_updated_at timestamptz,
  p_name text, p_category text, p_discount_percent integer, p_expires_on date
)
returns public.store_discount_stores
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text := public.store_discount_admin_actor(p_actor_id, p_company_id);
  v_today date := (clock_timestamp() at time zone 'America/Santiago')::date;
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_old public.store_discount_stores%rowtype;
  v_row public.store_discount_stores%rowtype;
begin
  if p_store_id is null then
    if not exists (select 1 from public.parkings where id = p_parking_id and company_id = p_company_id and type = 'OFF_STREET' and status = 'ACTIVE') then
      raise exception 'STORE_DISCOUNT_PARKING_NOT_FOUND' using errcode = '23514';
    end if;
    if p_expires_on is null or p_expires_on < v_today then
      raise exception 'STORE_DISCOUNT_EXPIRY_PAST' using errcode = '23514';
    end if;
    insert into public.store_discount_stores (parking_id, company_id, name, category, discount_percent, expires_on, created_by, created_by_email, updated_by, updated_by_email)
    values (p_parking_id, p_company_id, v_name, p_category, p_discount_percent, p_expires_on, p_actor_id, v_email, p_actor_id, v_email)
    returning * into v_row;
    insert into public.store_discount_events (store_id, parking_id, company_id, event_type, new_values, actor_id, actor_email)
    values (v_row.id, v_row.parking_id, p_company_id, 'CREATED',
      jsonb_build_object('name', v_row.name, 'category', v_row.category, 'discount_percent', v_row.discount_percent, 'expires_on', v_row.expires_on), p_actor_id, v_email);
    return v_row;
  end if;

  select * into v_old from public.store_discount_stores where id = p_store_id and company_id = p_company_id for update;
  if v_old.id is null then
    raise exception 'STORE_DISCOUNT_NOT_FOUND' using errcode = '23514';
  end if;
  if p_expected_updated_at is null or v_old.updated_at <> p_expected_updated_at then
    raise exception 'STORE_DISCOUNT_CONFLICT' using errcode = '23514';
  end if;
  if (v_old.name, v_old.category, v_old.discount_percent, v_old.expires_on) is not distinct from (v_name, p_category, p_discount_percent, p_expires_on) then
    return v_old;
  end if;
  -- Un descuento vencido se puede corregir sin renovarlo; una fecha nueva no puede ser pasada.
  if p_expires_on is null or (p_expires_on < v_today and p_expires_on <> v_old.expires_on) then
    raise exception 'STORE_DISCOUNT_EXPIRY_PAST' using errcode = '23514';
  end if;
  update public.store_discount_stores
  set name = v_name, category = p_category, discount_percent = p_discount_percent, expires_on = p_expires_on,
    updated_by = p_actor_id, updated_by_email = v_email, updated_at = clock_timestamp()
  where id = p_store_id
  returning * into v_row;
  insert into public.store_discount_events (store_id, parking_id, company_id, event_type, previous_values, new_values, actor_id, actor_email)
  values (v_row.id, v_row.parking_id, p_company_id, 'UPDATED',
    jsonb_build_object('name', v_old.name, 'category', v_old.category, 'discount_percent', v_old.discount_percent, 'expires_on', v_old.expires_on),
    jsonb_build_object('name', v_row.name, 'category', v_row.category, 'discount_percent', v_row.discount_percent, 'expires_on', v_row.expires_on), p_actor_id, v_email);
  return v_row;
end;
$$;

-- Activar o desactivar un locatario: solo el administrador de la empresa.
create function public.store_discount_set_status(p_actor_id uuid, p_company_id text, p_store_id uuid, p_active boolean)
returns public.store_discount_stores
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text := public.store_discount_admin_actor(p_actor_id, p_company_id);
  v_status text := case when p_active then 'ACTIVE' else 'INACTIVE' end;
  v_row public.store_discount_stores%rowtype;
begin
  select * into v_row from public.store_discount_stores where id = p_store_id and company_id = p_company_id for update;
  if v_row.id is null then
    raise exception 'STORE_DISCOUNT_NOT_FOUND' using errcode = '23514';
  end if;
  if v_row.status = v_status then
    return v_row;
  end if;
  insert into public.store_discount_events (store_id, parking_id, company_id, event_type, previous_values, new_values, actor_id, actor_email)
  values (v_row.id, v_row.parking_id, p_company_id, case when p_active then 'ACTIVATED' else 'DEACTIVATED' end,
    jsonb_build_object('status', v_row.status), jsonb_build_object('status', v_status), p_actor_id, v_email);
  update public.store_discount_stores
  set status = v_status, updated_by = p_actor_id, updated_by_email = v_email, updated_at = clock_timestamp()
  where id = p_store_id
  returning * into v_row;
  return v_row;
end;
$$;

-- Seguridad: solo service_role.
alter table public.store_discount_parking_settings enable row level security;
alter table public.store_discount_parking_settings force row level security;
alter table public.store_discount_stores enable row level security;
alter table public.store_discount_stores force row level security;
alter table public.store_discount_events enable row level security;
alter table public.store_discount_events force row level security;

-- La aplicación solo lee estas tablas; toda escritura pasa por las funciones, que validan al actor.
revoke all on public.store_discount_parking_settings, public.store_discount_stores, public.store_discount_events from public, anon, authenticated, service_role;
grant select on public.store_discount_parking_settings, public.store_discount_stores, public.store_discount_events to service_role;

revoke all on function public.store_discount_block_mutation() from public, anon, authenticated;
revoke all on function public.store_discount_admin_actor(uuid, text) from public, anon, authenticated;
revoke all on function public.store_discount_set_parking(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.store_discount_save(uuid, text, uuid, uuid, timestamptz, text, text, integer, date) from public, anon, authenticated;
revoke all on function public.store_discount_set_status(uuid, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.store_discount_set_parking(uuid, uuid, boolean) to service_role;
grant execute on function public.store_discount_save(uuid, text, uuid, uuid, timestamptz, text, text, integer, date) to service_role;
grant execute on function public.store_discount_set_status(uuid, text, uuid, boolean) to service_role;
