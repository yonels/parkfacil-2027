-- Off Street — Descuentos por locatario, etapa 2 (SOL-2026-11-12-001).
--
-- El pago guarda el locatario elegido y las condiciones con que se cobró: nombre,
-- tipo y %. Si después cambia el %, los pagos anteriores no cambian. El monto
-- descontado queda en discount_amount, como en los cupones; el operador y la hora,
-- en las columnas de salida que ya existen.

alter table public.parking_stays
  add column store_discount_store_id uuid null references public.store_discount_stores(id) on delete restrict,
  add column store_discount_name text null,
  add column store_discount_category text null,
  add column store_discount_percent integer null,
  add constraint parking_stays_store_discount_shape_check check (
    (store_discount_store_id is null and store_discount_name is null and store_discount_category is null and store_discount_percent is null)
    or (store_discount_store_id is not null and store_discount_name is not null and store_discount_category is not null and store_discount_percent between 0 and 100)
  );

comment on column public.parking_stays.store_discount_store_id is 'Descuentos por locatario: locatario elegido por el operador en la salida. Nunca junto con un cupón.';
comment on column public.parking_stays.store_discount_percent is 'Descuentos por locatario: % aplicado al cobrar (copia del cálculo firmado).';

create index parking_stays_store_discount_idx on public.parking_stays(store_discount_store_id, exit_at)
  where store_discount_store_id is not null;

-- Pago con tarjeta: misma función de 20261020090000, con las cuatro columnas del
-- locatario. No cambia montos, estados ni ninguna otra columna.
create or replace function public.register_pos_card_payment(
  p_attempt_id uuid,
  p_company_id text,
  p_operator_id uuid,
  p_operator_name text,
  p_shift_id uuid,
  p_payment jsonb
) returns public.parking_stays
language plpgsql security definer set search_path = public as $$
declare
  v_attempt public.pos_card_payment_attempts%rowtype;
  v_stay public.parking_stays%rowtype;
  v_now timestamptz := clock_timestamp();
  v_exit_at timestamptz;
  v_card_type text;
  v_last4 text;
begin
  select * into v_attempt from public.pos_card_payment_attempts
   where id = p_attempt_id and company_id = p_company_id for update;
  if not found then raise exception 'CARD_ATTEMPT_NOT_FOUND' using errcode = 'P0001'; end if;

  select * into v_stay from public.parking_stays where id = v_attempt.stay_id for update;
  if not found then raise exception 'CARD_ATTEMPT_STAY_NOT_FOUND' using errcode = 'P0001'; end if;

  if v_attempt.status = 'PAID' then
    if v_stay.card_payment_attempt_id is distinct from v_attempt.id then
      raise exception 'CARD_ATTEMPT_INCONSISTENT' using errcode = 'P0001';
    end if;
    return v_stay;
  end if;
  if v_attempt.status <> 'APPROVED_PENDING_REGISTRATION' then
    raise exception 'CARD_ATTEMPT_NOT_APPROVED' using errcode = 'P0001';
  end if;
  if v_stay.status <> 'OPEN' then raise exception 'CARD_ATTEMPT_STAY_NOT_OPEN' using errcode = 'P0001'; end if;
  -- El monto registrado es exactamente el reservado y enviado a TUU.
  if round((p_payment->>'total_amount')::numeric) <> round(v_attempt.amount) then
    raise exception 'CARD_ATTEMPT_AMOUNT_MISMATCH' using errcode = 'P0001';
  end if;

  -- Tipo de venta: el que informa TUU prevalece sobre el elegido (si es válido).
  v_card_type := case when p_payment->>'payment_card_type' in ('CREDIT', 'DEBIT') then p_payment->>'payment_card_type' else v_attempt.card_type end;
  v_last4 := case when coalesce(p_payment->>'card_last4', '') ~ '^[0-9]{4}$' then p_payment->>'card_last4' else null end;

  -- Hora del pago: la de aprobación (posterior al ingreso); si no, la del registro.
  v_exit_at := coalesce(v_attempt.approved_at, v_now);
  if v_exit_at < v_stay.entry_at or v_exit_at > v_now then v_exit_at := v_now; end if;

  update public.parking_stays set
    status = 'PAID',
    exit_at = v_exit_at,
    exit_operator_id = p_operator_id,
    exit_operator_name = p_operator_name,
    payment_shift_id = p_shift_id,
    elapsed_minutes = (p_payment->>'elapsed_minutes')::integer,
    rate_id = nullif(p_payment->>'rate_id', '')::uuid,
    rate_name = p_payment->>'rate_name',
    billing_mode = p_payment->>'billing_mode',
    subtotal_amount = coalesce(round((p_payment->>'subtotal_amount')::numeric), 0)::integer,
    discount_amount = coalesce(round((p_payment->>'discount_amount')::numeric), 0)::integer,
    coupon_id = nullif(p_payment->>'coupon_id', '')::uuid,
    coupon_code = nullif(p_payment->>'coupon_code', ''),
    store_discount_store_id = nullif(p_payment->>'store_discount_store_id', '')::uuid,
    store_discount_name = p_payment->>'store_discount_name',
    store_discount_category = p_payment->>'store_discount_category',
    store_discount_percent = (p_payment->>'store_discount_percent')::integer,
    net_amount = coalesce(round((p_payment->>'net_amount')::numeric), 0)::integer,
    tax_amount = coalesce(round((p_payment->>'tax_amount')::numeric), 0)::integer,
    total_amount = coalesce(round((p_payment->>'total_amount')::numeric), 0)::integer,
    charge_breakdown = case when p_payment ? 'charge_breakdown' then p_payment->'charge_breakdown' else charge_breakdown end,
    payment_method = 'CARD',
    payment_card_type = v_card_type,
    card_type_selected = v_attempt.card_type,
    card_last4 = v_last4,
    payment_code = p_payment->>'payment_code',
    card_payment_provider = case when v_attempt.provider_reference is null then null else v_attempt.provider end,
    card_payment_reference = v_attempt.provider_reference,
    card_payment_attempt_id = v_attempt.id,
    card_payment_approved_at = v_attempt.approved_at,
    card_payment_registered_at = v_now,
    card_payment_registration = case
      when v_attempt.regularized_at is not null or v_now - coalesce(v_attempt.approved_at, v_now) > interval '2 minutes' then 'REGULARIZED'
      else 'IMMEDIATE'
    end,
    updated_at = v_now
  where id = v_stay.id and status = 'OPEN'
  returning * into v_stay;
  if not found then raise exception 'CARD_ATTEMPT_STAY_NOT_OPEN' using errcode = 'P0001'; end if;

  update public.pos_card_payment_attempts
     set status = 'PAID', paid_at = v_now, payment_code = v_stay.payment_code, updated_at = v_now
   where id = v_attempt.id;

  return v_stay;
end;
$$;

revoke all on function public.register_pos_card_payment(uuid, text, uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.register_pos_card_payment(uuid, text, uuid, text, uuid, jsonb) to service_role;
