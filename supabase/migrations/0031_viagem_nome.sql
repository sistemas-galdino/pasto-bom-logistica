-- 0031: NOME DA VIAGEM (Natália, 02/12/2026).
--
-- "As viagens, é possível colocarmos nome nelas na hora? Exemplo:
--  1ª São Gonçalo, 2ª João Neri."
--
-- O nome é da VIAGEM (caminhão + dia + número), não do pedido: por isso mora
-- numa tabela própria, e não em cada entrega. Escrito pela logística no
-- agendamento; sem linha aqui = viagem sem nome (mostra só "2ª viagem").

create table if not exists public.viagens_nome (
  data_agendada date not null,
  caminhao_id uuid not null references public.caminhoes (id) on delete cascade,
  numero smallint not null check (numero between 1 and 50),
  nome text not null check (length(trim(nome)) between 1 and 60),
  atualizado_em timestamptz not null default now(),
  primary key (data_agendada, caminhao_id, numero)
);

alter table public.viagens_nome enable row level security;

drop policy if exists viagens_nome_select_todos on public.viagens_nome;
create policy viagens_nome_select_todos on public.viagens_nome
  for select
  using (auth.uid() is not null);

drop policy if exists viagens_nome_logistica_all on public.viagens_nome;
create policy viagens_nome_logistica_all on public.viagens_nome
  for all
  using (public.papel_atual() = 'logistica')
  with check (public.papel_atual() = 'logistica');
