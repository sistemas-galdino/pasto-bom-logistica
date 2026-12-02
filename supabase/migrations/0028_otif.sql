-- 0028_otif.sql
-- Base do indicador OTIF (entrega no prazo e completa) e do tempo de atendimento
-- — pedido da Natália, 01/12/2026.
--
-- Três problemas impediam um OTIF confiável com o que existia:
--
--   1) A data combinada se perdia no reagendamento: `data_agendada` é
--      sobrescrita e a original só ficava num texto em `observacoes`.
--      -> `data_prometida`: a data combinada com o cliente. Nasce igual à data
--         agendada e SÓ muda quando o reagendamento é a pedido do cliente (motivo
--         que não penaliza). Reagendar por falta de caminhão mantém a promessa,
--         e a entrega depois dela conta como atraso.
--
--   2) `data_entregue` é a hora em que alguém CLICOU em entregue. A logística
--      dá baixa no dia seguinte com frequência, e a entrega parecia atrasada.
--      -> `data_entrega_real`: o dia em que o cliente recebeu, informado na
--         baixa (o app do motorista grava o dia de hoje).
--
--   3) O tempo de atendimento não separa a espera que o CLIENTE pediu
--      ("entrega na safra") da espera por nossa conta.
--      -> `cliente_pediu_data`: marcado no agendamento, ou pelo reagendamento a
--         pedido do cliente.
--
-- E a lista de motivos de reagendamento, no mesmo molde dos motivos de não
-- entrega (0012): escolha restrita à lista, para o relatório agrupar; `penaliza`
-- diz se o motivo conta contra o prazo.

alter table entregas add column if not exists data_prometida date;
alter table entregas add column if not exists data_entrega_real date;
alter table entregas add column if not exists cliente_pediu_data boolean not null default false;

comment on column entregas.data_prometida is
  'Data combinada com o cliente (OTIF). Igual à agendada na criação; só muda em reagendamento a pedido do cliente.';
comment on column entregas.data_entrega_real is
  'Dia em que o cliente recebeu (OTIF). Informado na baixa; pode ser anterior à data do clique.';
comment on column entregas.cliente_pediu_data is
  'O cliente escolheu esta data (entrega futura, safra): a espera não conta como demora nossa.';

-- ---------------------------------------------------------------------------
-- Passado
-- ---------------------------------------------------------------------------
-- Data prometida = a PRIMEIRA data do histórico "Reagendada de dd/mm …" (a
-- original); sem histórico, a própria data agendada. O texto não tem ano: vem
-- o da data agendada, recuando um ano quando o mês original é bem maior
-- (dezembro reagendado para janeiro). Nenhum reagendamento antigo tem motivo,
-- então todos contam como nossos — o passado é medido com rigor.
update entregas e
   set data_prometida = coalesce(
         (select make_date(
                   case when m[2]::int > extract(month from e.data_agendada)::int + 6
                        then extract(year from e.data_agendada)::int - 1
                        else extract(year from e.data_agendada)::int end,
                   m[2]::int, m[1]::int)
            from regexp_match(e.observacoes, 'Reagendada de (\d{2})/(\d{2})') as m),
         e.data_agendada)
 where e.data_prometida is null;

-- Entrega real do passado = o dia do clique, no fuso da operação. É o melhor que
-- existe; daqui para frente a baixa informa o dia certo.
update entregas
   set data_entrega_real = (data_entregue at time zone 'America/Sao_Paulo')::date
 where data_entrega_real is null and data_entregue is not null;

-- ---------------------------------------------------------------------------
-- Motivos de reagendamento
-- ---------------------------------------------------------------------------
create table if not exists motivos_reagendamento (
  id        uuid primary key default gen_random_uuid(),
  descricao text        not null,
  -- true = conta contra o prazo (a data prometida fica a antiga);
  -- false = o cliente pediu ou não dependia de nós (a promessa passa a ser a nova data).
  penaliza  boolean     not null default true,
  ativo     boolean     not null default true,
  ordem     int         not null default 0,
  criado_em timestamptz not null default now()
);

create unique index if not exists idx_motivos_reag_descricao_unica
  on motivos_reagendamento (lower(descricao));

alter table motivos_reagendamento enable row level security;

drop policy if exists motivos_reag_select_todos on motivos_reagendamento;
create policy motivos_reag_select_todos on motivos_reagendamento
  for select
  using (auth.uid() is not null);

drop policy if exists motivos_reag_logistica_all on motivos_reagendamento;
create policy motivos_reag_logistica_all on motivos_reagendamento
  for all
  using (public.papel_atual() = 'logistica')
  with check (public.papel_atual() = 'logistica');

insert into motivos_reagendamento (descricao, penaliza, ordem)
values
  ('Cliente pediu outra data',               false, 1),
  ('Chuva ou estrada sem condição',          false, 2),
  ('Falta de caminhão ou motorista',         true,  3),
  ('Carga não separada a tempo',             true,  4),
  ('Produto em falta no estoque',            true,  5),
  ('Reorganização da rota',                  true,  6),
  ('Outro motivo interno',                   true,  7)
on conflict do nothing;
