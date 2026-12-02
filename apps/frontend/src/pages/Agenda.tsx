// Página de AGENDA: calendário de entregas em mês / semana / dia.
//
// O domínio é SLOT = (data + período manhã/tarde) — a reunião de 25/06 decidiu
// planejar por turno, nunca por horário. Por isso não há timeline: cada dia se
// parte em dois blocos, e o que interessa em cada bloco é quanto de carga já
// está em cada caminhão (é assim que o vendedor decide se "cabe mais uma").
//
// SOMENTE LEITURA das entregas, para todos os papéis: quem agenda é a
// logística, na tela de Agendamento — onde também mora o cadastro de ROTA DE
// CIDADE (Natália, 01/12/2026). Aqui as rotas só aparecem como chips.
//
// Fuso: as datas vêm como 'YYYY-MM-DD'. Toda conversão passa por dataDeIso/
// isoDeData (Date local) — `new Date('YYYY-MM-DD')` viraria UTC e volta um dia.
//
// Os componentes do calendário moram em components/agenda/: a tela de Rota
// mostra as MESMAS visões do mesmo GET /api/agenda, e duplicá-las seria garantir
// que as duas telas divergissem na primeira correção. Aqui ficou só a montagem:
// a busca, o estado da visão/âncora e o mapa de slots.

import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays } from 'lucide-react';
import type { AgendaSlot } from '@pastobom/shared';
import { expandirRotasCidade } from '@pastobom/shared';
import { api } from '../lib/api';
import { EntregaDetalheModal } from '../components/EntregaDetalheModal';
import {
  chaveSlot,
  DiaResumoModal,
  indexarRotasPorSlot,
  intervaloParaTela,
  NavegadorPeriodo,
  tituloDoPeriodo,
  VisaoDia,
  VisaoMes,
  VisaoSemana,
} from '../components/agenda';
import type { SituacaoAgenda, Visao } from '../components/agenda';
import { ehCelular, useEhCelular } from '../lib/tela';
import {
  addDias,
  addMeses,
  dataDeIso,
  hojeLocal,
  isoDeData,
} from '../lib/datas';

export default function Agenda(): React.ReactElement {
  // No app do celular a agenda abre sempre no Dia: a semana em sete colunas
  // não cabe na tela. No computador segue a Semana.
  const [visao, setVisao] = useState<Visao>(() =>
    ehCelular() ? 'dia' : 'semana',
  );
  const [ancora, setAncora] = useState<Date>(() => hojeLocal());
  // Abre sempre no que está agendado (Natália, 01/12/2026).
  const [situacao, setSituacao] = useState<SituacaoAgenda>('agendadas');

  const ancoraIso = isoDeData(ancora);
  const intervalo = useMemo(
    () => intervaloParaTela(visao, ancoraIso),
    [visao, ancoraIso],
  );
  const de = intervalo.inicio;
  const ate = intervalo.fim;

  // Viagem cujo detalhe está aberto. A busca é sob demanda, dentro do modal.
  const [detalheId, setDetalheId] = useState<string | null>(null);
  // Dia clicado no Mês: abre a janela do dia por cima (Natália, 01/12/2026).
  const [diaAberto, setDiaAberto] = useState<string | null>(null);

  const agendaQuery = useQuery({
    queryKey: ['agenda', de, ate, situacao],
    queryFn: ({ signal }) => api.agenda(de, ate, signal, situacao),
  });

  // Canceladas por slot, para o mês (Natália, 01/12/2026).
  const canceladasPorSlot = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const c of agendaQuery.data?.canceladas ?? []) {
      mapa.set(chaveSlot(c.data, c.periodo), c.total);
    }
    return mapa;
  }, [agendaQuery.data]);

  const porSlot = useMemo(() => {
    const mapa = new Map<string, AgendaSlot>();
    for (const slot of agendaQuery.data?.slots ?? []) {
      mapa.set(chaveSlot(slot.data, slot.periodo), slot);
    }
    return mapa;
  }, [agendaQuery.data]);

  /**
   * ROTAS DE CIDADE do período mostrado.
   *
   * As configurações vêm CRUAS no payload da agenda (campo irmão de `slots` —
   * ver o tipo) e quem as expande em ocorrências é a regra pura, com a borda
   * de vigência inclusiva escrita num lugar só.
   */
  const rotasPorSlot = useMemo(
    () =>
      indexarRotasPorSlot(
        expandirRotasCidade(agendaQuery.data?.rotas ?? [], de, ate),
      ),
    [agendaQuery.data, de, ate],
  );

  /**
   * PREVISÃO DO TEMPO no cartão da agenda — pedido dela em 11/09/2026: "se você
   * puder colocar na agenda também, fica legal".
   *
   * SÓ nas visões Dia e Semana. O Mês não desenha cartão nenhum (é um mapa de
   * densidade: contadores e barra), então buscar lá seria pagar por nada — e é
   * justamente lá que os ~42 dias na tela estourariam o teto de 200 pedidos da
   * rota. O `slice` fica como cinto, não como plano.
   */
  const idsClima = useMemo(() => {
    if (visao === 'mes' || situacao === 'entregues') return [];
    const ids = new Set<string>();
    for (const slot of agendaQuery.data?.slots ?? []) {
      for (const e of slot.entregas) ids.add(e.pedidoId);
    }
    return [...ids].slice(0, 200);
  }, [agendaQuery.data, visao, situacao]);

  const idsClimaKey = useMemo(
    () => idsClima.slice().sort().join(','),
    [idsClima],
  );

  const climaQuery = useQuery({
    queryKey: ['clima-agenda', idsClimaKey],
    queryFn: ({ signal }) => api.climaLote(idsClima, signal),
    enabled: idsClima.length > 0,
    staleTime: 30 * 60 * 1000,
  });
  const climaPorPedido = climaQuery.data ?? {};

  const totalEntregas = (agendaQuery.data?.slots ?? []).reduce(
    (s, slot) => s + slot.entregas.length,
    0,
  );
  // As reservas contam separado: elas não são entrega, mas OCUPAM o período, e
  // é por isso que o aviso de vazio abaixo tem de olhar as duas coisas.
  const totalReservas = (agendaQuery.data?.slots ?? []).reduce(
    (s, slot) => s + slot.reservas.length,
    0,
  );

  const isoHoje = isoDeData(hojeLocal());
  const celular = useEhCelular();
  const titulo = tituloDoPeriodo(visao, intervalo, ancoraIso, celular);

  function navegar(passo: -1 | 1) {
    if (visao === 'dia') setAncora((a) => addDias(a, passo));
    else if (visao === 'semana') setAncora((a) => addDias(a, passo * 7));
    else setAncora((a) => addMeses(a, passo));
  }

  return (
    <div className="flex h-full flex-col">
      <NavegadorPeriodo
        visao={visao}
        titulo={titulo}
        totalEntregas={totalEntregas}
        totalReservas={totalReservas}
        atualizando={agendaQuery.isFetching}
        onNavegar={navegar}
        onHoje={() => setAncora(hojeLocal())}
        onVisao={setVisao}
        situacao={situacao}
        onSituacao={setSituacao}
      />

      <main className="flex-1 overflow-auto scroll-suave">
        {agendaQuery.isLoading ? (
          <div className="flex h-full items-center justify-center text-sm text-tinta-suave">
            Carregando agenda…
          </div>
        ) : agendaQuery.isError ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-tinta-suave">
            <p>
              {agendaQuery.error instanceof Error
                ? agendaQuery.error.message
                : 'Não foi possível carregar a agenda.'}
            </p>
            <button
              type="button"
              onClick={() => void agendaQuery.refetch()}
              className="rounded-lg border border-linha bg-papel px-3 py-1.5 text-xs lg:text-[11px] font-semibold text-tinta-suave hover:border-mata/30 hover:text-mata"
            >
              Tentar novamente
            </button>
          </div>
        ) : (
          <div className="w-full space-y-4 p-4 animate-sobe sm:p-6 lg:p-8">
            {/* Só é "nenhuma entrega" quando também não há RESERVA. Contar só
                entregas fazia o período da oficina exibir o aviso de vazio e,
                logo embaixo, os cards da reserva — a mesma armadilha que o
                BlocoSlot já resolve um nível abaixo, reaparecendo aqui. */}
            {/* A ROTA DE CIDADE NÃO ENTRA NESTA CONTA, e isto não é
                esquecimento: uma semana que só tem rota realmente não tem
                entrega agendada. A frase é verdadeira, e o chip aparece logo
                abaixo dizendo o que aquele dia tem. Não "conserte" isto
                somando as rotas — passaria a dizer que há entrega onde não há.
            */}
            {totalEntregas === 0 && totalReservas === 0 && (
              <p className="flex items-center justify-center gap-2 rounded-xl2 border border-dashed border-linha bg-papel/60 py-6 text-sm text-tinta-suave">
                <CalendarDays
                  className="h-4 w-4 text-pedra"
                  aria-hidden="true"
                />
                {situacao === 'entregues'
                  ? 'Nenhuma entrega concluída neste período.'
                  : 'Nenhuma entrega agendada neste período.'}
              </p>
            )}

            {visao === 'mes' && (
              <VisaoMes
                rotasPorSlot={rotasPorSlot}
                dias={intervalo.diasData}
                mesAtual={ancora.getMonth()}
                isoHoje={isoHoje}
                porSlot={porSlot}
                canceladas={canceladasPorSlot}
                onAbrirDia={setDiaAberto}
              />
            )}

            {visao === 'semana' && (
              <VisaoSemana
                onAbrirDia={(iso) => {
                  setAncora(dataDeIso(iso));
                  setVisao('dia');
                }}
                rotasPorSlot={rotasPorSlot}
                dias={intervalo.diasData}
                isoHoje={isoHoje}
                porSlot={porSlot}
                onAbrir={setDetalheId}
                climaPorPedido={climaPorPedido}
              />
            )}

            {visao === 'dia' && (
              <VisaoDia
                rotasPorSlot={rotasPorSlot}
                data={isoDeData(ancora)}
                porSlot={porSlot}
                onAbrir={setDetalheId}
                climaPorPedido={climaPorPedido}
              />
            )}
          </div>
        )}
      </main>

      {diaAberto !== null && (
        <DiaResumoModal
          data={diaAberto}
          onFechar={() => setDiaAberto(null)}
          onAbrirEntrega={setDetalheId}
          pausado={detalheId !== null}
        />
      )}

      {detalheId !== null && (
        <EntregaDetalheModal
          entregaId={detalheId}
          onFechar={() => setDetalheId(null)}
        />
      )}
    </div>
  );
}
