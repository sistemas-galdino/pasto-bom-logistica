-- 0029: VIAGEM ESCOLHIDA NO AGENDAMENTO (Natália, 02/12/2026).
--
-- "Eu preciso que o agendamento tenha a opção de adicionar o pedido que ele
--  quer na viagem, não posso deixar sugerir uma viagem nova só quando a
--  tonelada encher."
--
-- A viagem (carga) do caminhão no dia deixa de ser só calculada: o número
-- escolhido no agendamento fica gravado aqui. Regras combinadas:
--   1. passar da tonelada AVISA e deixa agendar;
--   2. viagem que já saiu em rota não recebe pedido novo;
--   3. viagem que esvazia NÃO renumera — o ajuste é manual;
--   4. só a logística escolhe/troca a viagem.
--
-- NULL = viagem ainda não escolhida (agendamentos anteriores a esta versão).
-- Para esses o sistema calcula como antes (a última viagem com espaço, senão a
-- próxima) — ver packages/shared/src/cargas.ts.

alter table public.entregas
  add column if not exists viagem_numero smallint
    check (viagem_numero is null or viagem_numero between 1 and 50);

comment on column public.entregas.viagem_numero is
  'Viagem (carga) do caminhão no dia: 1ª, 2ª… Escolhida no agendamento (0029). NULL = calculada.';

create index if not exists entregas_dia_caminhao_viagem_idx
  on public.entregas (data_agendada, caminhao_id, viagem_numero);
