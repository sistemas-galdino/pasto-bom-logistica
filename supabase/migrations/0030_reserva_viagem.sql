-- 0030: RESERVA VINCULADA A UMA VIAGEM (Natália, 02/12/2026).
--
-- "Quando formos criar uma reserva de caminhão devemos ter a opção de vincular
--  a uma viagem também."
--
-- A reserva pode fazer parte de uma viagem do caminhão no dia (ex.: buscar
-- adubo na volta da 2ª viagem). NULL = reserva solta, como antes.
-- Reserva vinculada não bloqueia o caminhão: ela é parte da viagem.

alter table public.reservas
  add column if not exists viagem_numero smallint
    check (viagem_numero is null or viagem_numero between 1 and 50);

comment on column public.reservas.viagem_numero is
  'Viagem do caminhão no dia à qual a reserva pertence (0030). NULL = solta.';
