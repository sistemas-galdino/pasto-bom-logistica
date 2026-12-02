-- Desfaz 0029.
drop index if exists public.entregas_dia_caminhao_viagem_idx;
alter table public.entregas drop column if exists viagem_numero;
