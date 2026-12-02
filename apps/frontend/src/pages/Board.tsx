// Página principal: QUADRO — Onda 2.
//
// O quadro mistura DOIS objetos, e essa é a mudança central do modelo:
//
//   Pendente ................ PEDIDOS com saldo ("restam 80 de 180")
//   Agendada / Em rota /
//   Entregue / Não realizado  ENTREGAS (cada viagem é um cartão)
//
// Assim um pedido grande pode ter três caminhões saindo no mesmo dia — três
// cartões em rota — e ainda mostrar o que sobrou na coluna Pendente. No modelo
// antigo, um pedido era um cartão só e nada disso cabia.
//
// SALDO CALCULADO NO CLIENTE. Usamos a MESMA função do backend
// (calcularSaldo, de @pastobom/shared) sobre os pedidos e as entregas já
// carregados. Isso evita uma chamada por pedido e, mais importante, garante que
// tela e servidor não possam discordar sobre quanto falta entregar.
//
// JANELAS DE EXIBIÇÃO. As colunas de desfecho são listas de trabalho, não
// arquivo: 'não realizado' mostra os últimos 7 dias e 'entregue' os últimos 30.
// O corte é só VISUAL — o saldo é calculado sobre TODAS as entregas, senão uma
// viagem antiga sumiria da conta e o pedido reapareceria com saldo que não tem.

import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  AtualizarReservaRequest,
  CriarReservaRequest,
  Entrega,
  Pedido,
  PeriodoEntrega,
  Reserva,
  StatusEntrega,
} from '@pastobom/shared';
import { cargaDeCadaParada, montarCargasDoDia, ordenarCartoesAgendada } from '@pastobom/shared';
import { api, ApiError } from '../lib/api';
import { invalidarAgendamento } from '../lib/cache';
import {
  agruparEntregasPorPedido,
  isoMenosDias,
  pedidosComSaldo,
  type PedidoComSaldo,
} from '../lib/saldo-pedidos';
import { formatarData } from '../lib/format';
import { useAuth } from '../auth/AuthProvider';
import { EntregaDetalheModal } from '../components/EntregaDetalheModal';
import { EntregaCard } from '../components/EntregaCard';
import { PedidoCard } from '../components/PedidoCard';
import { AgendarEntregaModal } from '../components/AgendarEntregaModal';
import { ConfirmacaoModal } from '../components/ConfirmacaoModal';
import {
  ConcluirEntregaModal,
  type ConclusaoEntrega,
} from '../components/ConcluirEntregaModal';
import { SeparacaoModal } from '../components/SeparacaoModal';
import { ReagendarEntregaModal } from '../components/ReagendarEntregaModal';
import { NaoRealizadoModal } from '../components/NaoRealizadoModal';
import { ReservaCard } from '../components/ReservaCard';
import { ReservaModal } from '../components/ReservaModal';
import { AcaoRotasCidade } from '../components/agenda';
import {
  COLUNAS_ENTREGA,
  STATUS_ENTREGA_META,
  STATUS_META,
  STATUS_ORIX_META,
  textoConfirmacaoEntrega,
} from '../components/status';

const STATUS_ORIX_OPCOES = STATUS_ORIX_META;

/** Dias mostrados nas colunas de desfecho (só exibição; ver topo do arquivo). */
const DIAS_NAO_REALIZADO = 7;
const DIAS_ENTREGUE = 30;

/** Horizonte da previsão do Open-Meteo (services/clima.ts). */
const HORIZONTE_CLIMA_DIAS = 16;

/** Transição de entrega aguardando confirmação. */
interface AlvoEntrega {
  entrega: Entrega;
  para: StatusEntrega;
  /** true quando é uma reversão (volta uma etapa), não um avanço. */
  reversao?: boolean;
}

function mensagemDeErro(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return fallback;
}

/** Minúsculas e sem acento — a busca do quadro é digitada com pressa. */
function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

export function Board(): React.ReactElement {
  const { podeEscrever, podeSeparar } = useAuth();
  const queryClient = useQueryClient();

  const [verCancelados, setVerCancelados] = useState(false);

  // Agendamento (pedido -> nova entrega)
  const [agendando, setAgendando] = useState<PedidoComSaldo | null>(null);
  const [erroAgendar, setErroAgendar] = useState<string | null>(null);

  // Transições de entrega (confirmação simples)
  const [alvoEntrega, setAlvoEntrega] = useState<AlvoEntrega | null>(null);
  const [erroEntrega, setErroEntrega] = useState<string | null>(null);
  const [reagendando, setReagendando] = useState<Entrega | null>(null);
  // Viagem aberta no detalhe (clique no card) — ver se e quando foi entregue.
  const [detalheId, setDetalheId] = useState<string | null>(null);
  const [erroReagendar, setErroReagendar] = useState<string | null>(null);

  // Conclusão da viagem (em rota -> entregue) com as quantidades recebidas.
  // Fica FORA do alvoEntrega de propósito: aquele estado alimenta a confirmação
  // genérica de um clique, e a conclusão é um formulário com payload próprio
  // (entregues, restante recusado). Misturar os dois faria o ConfirmacaoModal
  // precisar saber de quantidade.
  const [concluindo, setConcluindo] = useState<Entrega | null>(null);
  const [erroConcluir, setErroConcluir] = useState<string | null>(null);

  // Descarte/restauração do pedido
  const [alvoPedido, setAlvoPedido] = useState<{
    pedido: Pedido;
    descartar: boolean;
  } | null>(null);
  const [erroPedido, setErroPedido] = useState<string | null>(null);

  const [separandoId, setSeparandoId] = useState<string | null>(null);
  const [erroSeparacao, setErroSeparacao] = useState<string | null>(null);

  const [alvoNaoRealizado, setAlvoNaoRealizado] = useState<Entrega | null>(null);
  const [erroNaoRealizado, setErroNaoRealizado] = useState<string | null>(null);

  // Reserva de caminhão (o card avulso). `undefined` = modal fechado; `null` =
  // aberto para uma reserva NOVA; um objeto = aberto em edição. Sem essa
  // distinção o mesmo estado não conseguiria dizer "abrir vazio".
  const [reservaEdicao, setReservaEdicao] = useState<Reserva | null | undefined>(
    undefined,
  );
  const [erroReserva, setErroReserva] = useState<string | null>(null);
  const [cancelandoReserva, setCancelandoReserva] = useState<Reserva | null>(
    null,
  );
  const [erroCancelarReserva, setErroCancelarReserva] = useState<string | null>(
    null,
  );

  // Filtros server-side (período de ENTRADA + status do Órix) e busca local.
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const [statusOrix, setStatusOrix] = useState<string[]>([]);
  const [busca, setBusca] = useState('');

  // Filtro por DATA DA ENTREGA (entregas.data_agendada). Fica FORA do `filtros`
  // abaixo de propósito: aquele objeto é a queryKey dos pedidos, e este filtro
  // não vai ao servidor. Ver o comentário em entregasPorStatus.
  const [entregaDe, setEntregaDe] = useState('');
  const [entregaAte, setEntregaAte] = useState('');

  const filtros = useMemo(() => {
    const f: { de?: string; ate?: string; statusOrix?: string[] } = {};
    if (de) f.de = de;
    if (ate) f.ate = ate;
    if (statusOrix.length > 0) f.statusOrix = statusOrix;
    return f;
  }, [de, ate, statusOrix]);

  const pedidosQuery = useQuery({
    queryKey: ['pedidos', filtros],
    queryFn: ({ signal }) =>
      api.listarPedidos(['pendente', 'entregue', 'cancelada'], signal, filtros),
    refetchInterval: 60_000,
  });

  // TODAS as entregas: o saldo depende de todas elas (ver topo do arquivo).
  const entregasQuery = useQuery({
    queryKey: ['entregas'],
    queryFn: ({ signal }) => api.listarEntregas({}, signal),
    refetchInterval: 60_000,
  });

  /**
   * Janela das reservas, agora MESMO CRITÉRIO da coluna Agendada.
   *
   * Enquanto a reserva morava numa faixa própria, cortar em "de hoje em diante"
   * fazia sentido: a faixa existia para o dia à frente não parecer vago. Dentro
   * da coluna esse corte vira incoerência visível — a coluna Agendada NÃO tem
   * janela (agendado para trás continua na fila, é trabalho que não aconteceu),
   * então a entrega de ontem apareceria e a reserva de ontem, não, lado a lado.
   *
   * Reserva ativa com data passada é exatamente isso: um caminhão bloqueado que
   * ninguém resolveu. Ela some quando for cancelada, como a entrega some quando
   * for entregue.
   */
  const filtroReservas = useMemo(() => {
    const f: { de?: string; ate?: string } = {};
    if (entregaDe !== '') f.de = entregaDe;
    if (entregaAte !== '') f.ate = entregaAte;
    return f;
  }, [entregaDe, entregaAte]);

  // Só as ATIVAS: é o padrão da rota. Reserva cancelada não ocupa caminhão e
  // não tem por que voltar ao quadro.
  const reservasQuery = useQuery({
    queryKey: ['reservas', filtroReservas],
    queryFn: ({ signal }) => api.listarReservas(filtroReservas, signal),
    refetchInterval: 60_000,
  });

  // As quatro chaves que um agendamento mexe, em lib/cache.ts: a tela de
  // Agendamento invalida exatamente as mesmas, e esquecer uma delas num dos
  // lados não daria erro nenhum — só deixaria o calendário mentindo.
  function invalidarTudo(): void {
    invalidarAgendamento(queryClient);
  }

  // --- mutações -------------------------------------------------------------

  const agendarMutacao = useMutation({
    mutationFn: (body: Parameters<typeof api.criarEntrega>[0]) =>
      api.criarEntrega(body),
    onSuccess: () => {
      invalidarTudo();
      setAgendando(null);
      setErroAgendar(null);
    },
    onError: (err) =>
      setErroAgendar(mensagemDeErro(err, 'Falha ao agendar a entrega.')),
  });

  const entregaMutacao = useMutation({
    mutationFn: ({ id, para, reversao }: { id: string; para: StatusEntrega; reversao?: boolean }) =>
      reversao
        ? api.reverterEntrega(id, para)
        : api.transicionarEntrega(id, { para }),
    onSuccess: () => {
      invalidarTudo();
      setAlvoEntrega(null);
      setErroEntrega(null);
    },
    onError: (err) =>
      setErroEntrega(mensagemDeErro(err, 'Falha ao atualizar a entrega.')),
  });

  // A conclusão com quantidades (0025). O servidor refaz a conta com a mesma
  // `avaliarConclusao` do modal e recusa o que não fecha — o erro volta para
  // dentro do formulário, com as quantidades digitadas ainda lá.
  const concluirMutacao = useMutation({
    mutationFn: ({ id, conclusao }: { id: string; conclusao: ConclusaoEntrega }) =>
      api.transicionarEntrega(id, { para: 'entregue', ...conclusao }),
    onSuccess: () => {
      invalidarTudo();
      setConcluindo(null);
      setErroConcluir(null);
    },
    onError: (err) =>
      setErroConcluir(mensagemDeErro(err, 'Falha ao concluir a entrega.')),
  });

  const reagendarMutacao = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: Parameters<typeof api.reagendarEntrega>[1];
    }) => api.reagendarEntrega(id, body),
    onSuccess: () => {
      invalidarTudo();
      setReagendando(null);
      setErroReagendar(null);
    },
    onError: (err) =>
      setErroReagendar(mensagemDeErro(err, 'Falha ao reagendar a entrega.')),
  });

  const pedidoMutacao = useMutation({
    mutationFn: ({ id, descartar }: { id: string; descartar: boolean }) =>
      descartar
        ? api.transicionar(id, { para: 'cancelada' })
        : api.reverter(id, 'pendente'),
    onSuccess: () => {
      invalidarTudo();
      setAlvoPedido(null);
      setErroPedido(null);
    },
    onError: (err) =>
      setErroPedido(mensagemDeErro(err, 'Falha ao atualizar o pedido.')),
  });

  const separacaoMutacao = useMutation({
    mutationFn: ({
      entregaId,
      itemId,
      separado,
    }: {
      entregaId: string;
      itemId: string;
      separado: boolean;
    }) => api.definirSeparacaoItemEntrega(entregaId, itemId, separado),
    onSuccess: () => {
      invalidarTudo();
      setErroSeparacao(null);
    },
    onError: (err) =>
      setErroSeparacao(mensagemDeErro(err, 'Falha ao atualizar a separação.')),
  });

  const naoRealizadoMutacao = useMutation({
    mutationFn: ({ id, motivo }: { id: string; motivo: string }) =>
      api.transicionarEntrega(id, { para: 'nao_realizado', motivo }),
    onSuccess: () => {
      invalidarTudo();
      setAlvoNaoRealizado(null);
      setErroNaoRealizado(null);
    },
    onError: (err) =>
      setErroNaoRealizado(
        mensagemDeErro(err, 'Falha ao marcar a entrega como não realizada.'),
      ),
  });

  const reservaMutacao = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      /** Ausente = criar. */
      id?: string;
      body: CriarReservaRequest | AtualizarReservaRequest;
    }) =>
      id === undefined
        ? api.criarReserva(body as CriarReservaRequest)
        : api.atualizarReserva(id, body),
    onSuccess: () => {
      invalidarTudo();
      setReservaEdicao(undefined);
      setErroReserva(null);
    },
    onError: (err) =>
      setErroReserva(mensagemDeErro(err, 'Falha ao salvar a reserva.')),
  });

  const cancelarReservaMutacao = useMutation({
    mutationFn: (id: string) => api.cancelarReserva(id),
    onSuccess: () => {
      invalidarTudo();
      setCancelandoReserva(null);
      setErroCancelarReserva(null);
    },
    onError: (err) =>
      setErroCancelarReserva(
        mensagemDeErro(err, 'Falha ao cancelar a reserva.'),
      ),
  });

  // --- dados derivados ------------------------------------------------------

  const pedidos = useMemo(() => pedidosQuery.data ?? [], [pedidosQuery.data]);
  // Autocomplete do cadastro de rota de cidade: as cidades dos pedidos na tela.
  const cidadesDosPedidos = useMemo(
    () => [...new Set(pedidos.map((p) => p.cidadeCliente?.trim()).filter((c): c is string => !!c))],
    [pedidos],
  );
  const entregas = useMemo(() => entregasQuery.data ?? [], [entregasQuery.data]);

  // CARGAS (02/12/2026): em qual viagem do caminhão no dia cada entrega viva
  // caiu — a MESMA regra da agenda e do servidor (cargas.ts). Mesma queryKey
  // do modal de agendar: não é requisição a mais.
  const caminhoesQuery = useQuery({
    queryKey: ['caminhoes'],
    queryFn: ({ signal }) => api.listarCaminhoes(signal),
    staleTime: 5 * 60 * 1000,
  });
  const cargaPorEntrega = useMemo(() => {
    const capacidade = new Map((caminhoesQuery.data ?? []).map((c) => [c.id, c.capacidadeKg]));
    const grupos = new Map<string, Entrega[]>();
    for (const e of entregas) {
      // Entregues e não realizadas do dia continuam ocupando a carga delas.
      if (e.status === 'cancelada' || e.encerraSaldo || !e.caminhaoId || !e.periodo) continue;
      const chave = `${e.dataAgendada}|${e.caminhaoId}`;
      const g = grupos.get(chave) ?? [];
      g.push(e);
      grupos.set(chave, g);
    }
    const mapa = new Map<string, number>();
    for (const g of grupos.values()) {
      const cargas = montarCargasDoDia(
        g.map((e) => ({
          id: e.id,
          periodo: e.periodo as PeriodoEntrega,
          pesoKg: e.pesoTotalKg,
          ordemRota: e.ordemRota,
          criadoEm: e.criadoEm,
          status: e.status,
          viagem: e.viagemNumero,
        })),
        capacidade.get(g[0]!.caminhaoId as string) ?? 0,
      );
      for (const [id, n] of cargaDeCadaParada(cargas)) mapa.set(id, n);
    }
    return mapa;
  }, [entregas, caminhoesQuery.data]);

  /** Entregas agrupadas por pedido — insumo do cálculo de saldo. */
  const entregasPorPedido = useMemo(
    () => agruparEntregasPorPedido(entregas),
    [entregas],
  );

  /**
   * Pedidos que já tiveram entrega parcial de verdade — acendem a tag amarela
   * do PedidoCard.
   *
   * O dado vem pronto em cada Entrega (`pedidoParcial`, calculado no servidor
   * sobre TODAS as viagens do pedido); o Pedido não o carrega. Basta uma viagem
   * dizer true para o pedido inteiro ser parcial. Sai da query ['entregas'] já
   * carregada — sem request novo — e é justamente na coluna Pendente que a cor
   * mais importa: o card ali é o RESTANTE de uma entrega parcial esperando
   * ser reagendado.
   */
  const pedidosParciais = useMemo(() => {
    const ids = new Set<string>();
    for (const e of entregas) {
      if (e.pedidoParcial) ids.add(e.pedidoId);
    }
    return ids;
  }, [entregas]);

  /** Pedidos que ainda têm o que entregar, com o saldo já calculado. */
  const pendentesComSaldo = useMemo<PedidoComSaldo[]>(
    () => pedidosComSaldo(pedidos, entregasPorPedido),
    [pedidos, entregasPorPedido],
  );

  // --- busca ----------------------------------------------------------------

  const termo = normalizar(busca.trim());

  const casaPedido = useMemo(
    () =>
      (p: Pedido): boolean => {
        if (termo === '') return true;
        const campos = [p.clienteNome, p.orixNumero, p.cidadeCliente, p.bairro ?? ''];
        if (campos.some((c) => normalizar(c ?? '').includes(termo))) return true;
        return p.itens.some(
          (i) =>
            normalizar(i.produtoCodigo).includes(termo) ||
            normalizar(i.nomeProduto).includes(termo),
        );
      },
    [termo],
  );

  const casaEntrega = useMemo(
    () =>
      (e: Entrega): boolean => {
        if (termo === '') return true;
        const campos = [e.clienteNome, e.orixNumero, e.cidadeCliente, e.bairro ?? ''];
        if (campos.some((c) => normalizar(c ?? '').includes(termo))) return true;
        return e.itens.some(
          (i) =>
            normalizar(i.produtoCodigo).includes(termo) ||
            normalizar(i.nomeProduto).includes(termo),
        );
      },
    [termo],
  );

  const pendentesVisiveis = useMemo(
    () => pendentesComSaldo.filter((x) => casaPedido(x.pedido)),
    [pendentesComSaldo, casaPedido],
  );

  /**
   * Entregas por coluna, já com a janela de exibição das colunas de desfecho.
   *
   * O filtro por data da entrega é aplicado AQUI, na exibição, e não na query.
   * Duas razões: a query ['entregas'] sem filtro alimenta o saldo da coluna
   * Pendente (ver o topo do arquivo) — recortá-la no servidor faria o saldo
   * mentir; e essa queryKey é compartilhada com o Dashboard, que passaria a
   * discordar do quadro sobre o universo de viagens.
   *
   * Quando o filtro está ativo, ele MANDA e as janelas de 7/30 dias saem de
   * cena: quem escolhe "01/03 a 31/03" e recebe zero na coluna Entregue não tem
   * como adivinhar que havia um corte de 30 dias por cima.
   */
  const entregasPorStatus = useMemo(() => {
    const janelaAtiva = entregaDe === '' && entregaAte === '';
    const corteNaoRealizado = isoMenosDias(DIAS_NAO_REALIZADO);
    const corteEntregue = isoMenosDias(DIAS_ENTREGUE);

    const mapa: Record<StatusEntrega, Entrega[]> = {
      agendada: [],
      em_rota: [],
      entregue: [],
      nao_realizado: [],
      cancelada: [],
    };

    for (const e of entregas) {
      if (!casaEntrega(e)) continue;
      if (entregaDe && e.dataAgendada < entregaDe) continue;
      if (entregaAte && e.dataAgendada > entregaAte) continue;
      if (janelaAtiva) {
        if (e.status === 'nao_realizado' && e.dataAgendada < corteNaoRealizado) {
          continue;
        }
        if (e.status === 'entregue' && e.dataAgendada < corteEntregue) continue;
      }
      mapa[e.status].push(e);
    }

    // Mais antigo primeiro: é a ordem de trabalho pedida na reunião.
    for (const lista of Object.values(mapa)) {
      lista.sort((a, b) => a.dataAgendada.localeCompare(b.dataAgendada));
    }
    return mapa;
  }, [entregas, casaEntrega, entregaDe, entregaAte]);

  /**
   * PREVISÃO DO TEMPO nos cartões de viagem.
   *
   * `EntregaCard` declara a prop `clima` desde a Onda 2 e NINGUÉM a preenchia:
   * o lote que a alimentava foi embora junto com o quadro antigo, no commit
   * 7343f9a. Ou seja, o selo existia no código e nunca aparecia na tela.
   *
   * Só `agendada` e `em_rota`: viagem entregue ou não realizada já aconteceu, e
   * prever o tempo dela é gasto sem decisão. Só dentro do horizonte de 16 dias
   * do Open-Meteo (services/clima.ts), senão a consulta volta
   * `fora_do_horizonte` e o selo não renderiza de qualquer jeito.
   *
   * `isoMenosDias(-N)` = hoje + N dias, como no atalho "Amanhã" dos filtros.
   */
  const idsClima = useMemo(() => {
    const hoje = isoMenosDias(0);
    const limite = isoMenosDias(-HORIZONTE_CLIMA_DIAS);
    const ids = new Set<string>();
    for (const status of ['agendada', 'em_rota'] as const) {
      for (const e of entregasPorStatus[status]) {
        if (e.dataAgendada < hoje || e.dataAgendada > limite) continue;
        ids.add(e.pedidoId);
      }
    }
    // Teto da rota (MAX_LOTE em routes/clima.ts). As colunas já vêm ordenadas
    // por data crescente, então o corte sacrifica o dia mais distante — o menos
    // útil, e o mais provável de já estar fora do horizonte de previsão.
    return [...ids].slice(0, 200);
  }, [entregasPorStatus]);

  const idsClimaKey = useMemo(
    () => idsClima.slice().sort().join(','),
    [idsClima],
  );

  const climaQuery = useQuery({
    queryKey: ['clima-quadro', idsClimaKey],
    queryFn: ({ signal }) => api.climaLote(idsClima, signal),
    enabled: idsClima.length > 0,
    staleTime: 30 * 60 * 1000,
  });
  const climaPorPedido = climaQuery.data ?? {};

  const cancelados = useMemo(
    () =>
      pedidos.filter((p) => p.statusLogistico === 'cancelada' && casaPedido(p)),
    [pedidos, casaPedido],
  );

  /**
   * Reservas da coluna Agendada, obedecendo a MESMA busca dos cards.
   *
   * Quem digita "oficina" espera achar a reserva; quem digita o nome de um
   * cliente não espera ver reserva nenhuma. Deixar a reserva fora da busca faria
   * o quadro filtrado mostrar cartões que não casam com o termo.
   */
  const reservasVisiveis = useMemo(() => {
    const lista = reservasQuery.data ?? [];
    if (termo === '') return lista;
    return lista.filter((r) =>
      [
        r.servico,
        r.fornecedorNome ?? '',
        r.cidade ?? '',
        r.produtos ?? '',
        r.caminhaoNome ?? '',
        r.motoristaNome ?? '',
      ].some((c) => normalizar(c).includes(termo)),
    );
  }, [reservasQuery.data, termo]);

  /**
   * A pilha da coluna Agendada: entregas e reservas na ordem do calendário.
   *
   * A regra de ordem é pura e testada (`ordenarCartoesAgendada`) porque ela é
   * o que a mudança de lugar da reserva de fato decide — ver o cabeçalho do
   * arquivo em packages/shared.
   */
  // Reserva CONCLUÍDA sai da Agendada e vai para a Entregue (pedido da Natália,
  // 01/12/2026) — com a mesma janela de 30 dias da coluna, pela data da reserva,
  // quando não há filtro de data.
  const reservasAtivas = useMemo(
    () => reservasVisiveis.filter((r) => !r.concluidaEm),
    [reservasVisiveis],
  );
  const reservasConcluidas = useMemo(() => {
    const janelaAtiva = entregaDe === '' && entregaAte === '';
    const corte = isoMenosDias(DIAS_ENTREGUE);
    return reservasVisiveis
      .filter((r) => r.concluidaEm && (!janelaAtiva || r.dataAgendada >= corte))
      .sort((a, b) => a.dataAgendada.localeCompare(b.dataAgendada));
  }, [reservasVisiveis, entregaDe, entregaAte]);

  const cartoesAgendada = useMemo(
    () => ordenarCartoesAgendada(entregasPorStatus.agendada, reservasAtivas),
    [entregasPorStatus, reservasAtivas],
  );

  const entregaSeparacao = useMemo(
    () => entregas.find((e) => e.id === separandoId) ?? null,
    [entregas, separandoId],
  );

  const totalNoFluxo =
    pendentesVisiveis.length +
    COLUNAS_ENTREGA.reduce((s, st) => s + entregasPorStatus[st].length, 0);

  const carregando = pedidosQuery.isLoading || entregasQuery.isLoading;
  const erroCarregar = pedidosQuery.error ?? entregasQuery.error;

  // --- ações ----------------------------------------------------------------

  function abrirAgendamento(pedido: Pedido): void {
    const alvo = pendentesComSaldo.find((x) => x.pedido.id === pedido.id);
    if (!alvo) return;
    setErroAgendar(null);
    setAgendando(alvo);
  }

  function abrirTransicaoEntrega(entrega: Entrega, para: StatusEntrega): void {
    // "Marcar entregue" deixou de ser um clique de confirmação: a Natália pediu
    // (24/09/2026) para declarar quanto o cliente de fato recebeu. As demais
    // transições (pôr em rota, desfazer o agendamento) seguem na confirmação
    // simples.
    if (para === 'entregue') {
      setErroConcluir(null);
      setConcluindo(entrega);
      return;
    }
    setErroEntrega(null);
    setAlvoEntrega({ entrega, para });
  }

  function abrirReversaoEntrega(entrega: Entrega, para: StatusEntrega): void {
    setErroEntrega(null);
    setAlvoEntrega({ entrega, para, reversao: true });
  }

  function alternarStatusOrix(codigo: string): void {
    setStatusOrix((atual) =>
      STATUS_ORIX_OPCOES.map((o) => o.codigo).filter((c) =>
        c === codigo ? !atual.includes(c) : atual.includes(c),
      ),
    );
  }

  function limparFiltros(): void {
    setDe('');
    setAte('');
    setStatusOrix([]);
    setBusca('');
    setEntregaDe('');
    setEntregaAte('');
  }

  const temFiltros =
    de !== '' ||
    ate !== '' ||
    entregaDe !== '' ||
    entregaAte !== '' ||
    statusOrix.length > 0 ||
    busca.trim() !== '';

  /**
   * Rótulo da janela de uma coluna, para o cabeçalho não mentir.
   *
   * Com filtro de data da entrega ativo, ele manda e a janela padrão sai de
   * cena (ver entregasPorStatus). Sem filtro e sem janela padrão — as colunas
   * Agendada e Em rota — não há nada a dizer.
   */
  function notaJanela(diasPadrao?: number): string | undefined {
    if (entregaDe === '' && entregaAte === '') {
      return diasPadrao === undefined ? undefined : `últimos ${diasPadrao} dias`;
    }
    if (entregaDe && entregaAte) {
      return `${formatarData(entregaDe)} – ${formatarData(entregaAte)}`;
    }
    if (entregaDe) return `de ${formatarData(entregaDe)}`;
    return `até ${formatarData(entregaAte)}`;
  }

  /**
   * Nota do cabeçalho da coluna.
   *
   * A Agendada ganha a decomposição quando tem reserva: o badge passou a contar
   * CARTÕES, e sem esta linha o número mente para quem conta viagens. Sem
   * reserva nenhuma a coluna não diz nada — "3 entregas" abaixo de um badge
   * escrito 3 é repetição.
   */
  function notaDaColuna(status: StatusEntrega, reservas: number): string | undefined {
    const janela =
      status === 'nao_realizado'
        ? notaJanela(DIAS_NAO_REALIZADO)
        : status === 'entregue'
          ? notaJanela(DIAS_ENTREGUE)
          : notaJanela();
    if (reservas === 0) return janela;

    const entregas = entregasPorStatus[status].length;
    const partes = [
      `${entregas} ${entregas === 1 ? 'entrega' : 'entregas'}`,
      `${reservas} ${reservas === 1 ? 'reserva' : 'reservas'}`,
    ];
    return janela ? [janela, ...partes].join(' · ') : partes.join(' · ');
  }

  /** O cartão de viagem, que agora é renderizado de dois lugares. */
  function cartaoEntrega(e: Entrega): React.ReactElement {
    return (
      <EntregaCard
        key={e.id}
        entrega={e}
        clima={climaPorPedido[e.pedidoId] ?? null}
        podeEscrever={podeEscrever}
        podeSeparar={podeSeparar}
        onTransicionar={abrirTransicaoEntrega}
        onSeparar={(entrega) => {
          setErroSeparacao(null);
          setSeparandoId(entrega.id);
        }}
        onReverter={abrirReversaoEntrega}
        onReagendar={(entrega) => {
          setErroReagendar(null);
          setReagendando(entrega);
        }}
        onNaoRealizado={(entrega) => {
          setErroNaoRealizado(null);
          setAlvoNaoRealizado(entrega);
        }}
        onAbrir={(entrega) => setDetalheId(entrega.id)}
        carga={cargaPorEntrega.get(e.id) ?? null}
      />
    );
  }

  const abaCls = (ativo: boolean) =>
    `rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
      ativo
        ? 'bg-mata text-creme-50 shadow-sm'
        : 'border border-linha bg-papel text-tinta-suave hover:border-mata/30 hover:text-mata'
    }`;

  const campoCls =
    'rounded-lg border border-linha bg-papel px-2 py-1 text-xs text-tinta outline-none transition focus:border-mata/40';

  /** Texto do modal de confirmação — fonte única em components/status.ts. */
  function textoConfirmacao(alvo: AlvoEntrega) {
    return textoConfirmacaoEntrega(
      alvo.entrega.status,
      alvo.para,
      alvo.reversao === true,
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-linha bg-creme-50/70 px-4 py-2.5 backdrop-blur sm:px-6">
        <div className="flex items-baseline gap-2 text-sm">
          <h2 className="font-display text-base font-semibold text-mata-escuro">
            Quadro de pedidos
          </h2>
          <span className="text-pedra">·</span>
          <span className="text-tinta-suave">
            {verCancelados
              ? `${cancelados.length} descartados`
              : `${totalNoFluxo} no fluxo`}
          </span>
          {/* A reserva não entra no "no fluxo": ela não é pedido nem viagem,
              não caminha pelas colunas. Mas ela sumiu da faixa própria e passou
              a dividir a coluna Agendada — sem este número, quem conta viagens
              pelo badge da coluna conta errado e não tem onde conferir. */}
          {!verCancelados && reservasVisiveis.length > 0 && (
            <span className="text-tinta-suave">
              ·{' '}
              {reservasVisiveis.length === 1
                ? '1 reserva'
                : `${reservasVisiveis.length} reservas`}
            </span>
          )}
          {(pedidosQuery.isFetching || entregasQuery.isFetching) && (
            <span className="text-xs text-pedra">atualizando…</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {/* Reservar caminhão fica JUNTO das abas, e não dentro de uma coluna:
              a reserva não pertence a nenhuma etapa do fluxo — ela é o caminhão
              tomado por outra coisa. */}
          {podeEscrever && (
            <button
              type="button"
              onClick={() => {
                setErroReserva(null);
                setReservaEdicao(null);
              }}
              title="Ocupa o caminhão com algo que não é entrega: oficina, buscar mercadoria, outro serviço."
              className="rounded-lg border border-dashed border-pedra bg-papel px-3 py-1.5 text-xs font-semibold text-tinta-suave transition hover:border-mata/40 hover:text-mata"
            >
              + Reservar caminhão
            </button>
          )}
          {/* Cadastro de rota de cidade também aqui, ao lado da reserva
              (Natália, 01/12/2026). Para quem não é logística o componente
              devolve null. */}
          <AcaoRotasCidade cidadesSugeridas={cidadesDosPedidos} />
          <button
            type="button"
            onClick={() => setVerCancelados(false)}
            className={abaCls(!verCancelados)}
          >
            Fluxo
          </button>
          <button
            type="button"
            onClick={() => setVerCancelados(true)}
            className={abaCls(verCancelados)}
          >
            Descartados ({cancelados.length})
          </button>
        </div>
      </div>

      {/* Filtros: período de entrada + status do Órix (servidor) e busca (local). */}
      <div className="flex flex-wrap items-start gap-x-5 gap-y-3 border-b border-linha bg-papel/70 px-4 py-3 sm:px-6">
        <div className="flex min-w-[240px] flex-1 flex-col">
          <label htmlFor="busca-pedidos" className="sr-only">
            Buscar
          </label>
          <input
            id="busca-pedidos"
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por cliente, nº do pedido, cidade, bairro ou produto…"
            className="w-full rounded-lg border border-linha bg-creme-50 px-3 py-1.5 text-sm text-tinta outline-none transition placeholder:text-pedra focus:border-mata/40 focus:bg-papel"
          />
          <span className="mt-1 text-[10px] text-pedra">
            A busca acontece dentro do período filtrado.
          </span>
        </div>

        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-pedra">
            Entrada do pedido (cadastro)
          </span>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-tinta-suave">
            <label htmlFor="filtro-de" className="sr-only">
              Data de entrada — de
            </label>
            <input
              id="filtro-de"
              type="date"
              value={de}
              max={ate || undefined}
              onChange={(e) => setDe(e.target.value)}
              className={campoCls}
            />
            <span className="text-pedra">até</span>
            <label htmlFor="filtro-ate" className="sr-only">
              Data de entrada — até
            </label>
            <input
              id="filtro-ate"
              type="date"
              value={ate}
              min={de || undefined}
              onChange={(e) => setAte(e.target.value)}
              className={campoCls}
            />
          </div>
          {/* Dois pares de data lado a lado sem dizer o que cada um recorta é
              convite a erro — daí os dois hints. */}
          <span className="mt-1 text-[10px] text-pedra">
            filtra a coluna Pendente
          </span>
        </div>

        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-pedra">
            Data da entrega
          </span>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-tinta-suave">
            <label htmlFor="filtro-entrega-de" className="sr-only">
              Data da entrega — de
            </label>
            <input
              id="filtro-entrega-de"
              type="date"
              value={entregaDe}
              max={entregaAte || undefined}
              onChange={(e) => setEntregaDe(e.target.value)}
              className={campoCls}
            />
            <span className="text-pedra">até</span>
            <label htmlFor="filtro-entrega-ate" className="sr-only">
              Data da entrega — até
            </label>
            <input
              id="filtro-entrega-ate"
              type="date"
              value={entregaAte}
              min={entregaDe || undefined}
              onChange={(e) => setEntregaAte(e.target.value)}
              className={campoCls}
            />
            {/* O uso real do Johnny é "o que sai hoje" e "o que sai amanhã". */}
            <button
              type="button"
              onClick={() => {
                const hoje = isoMenosDias(0);
                setEntregaDe(hoje);
                setEntregaAte(hoje);
              }}
              className="rounded-lg border border-linha bg-papel px-2 py-1 text-[11px] font-semibold text-tinta-suave transition hover:border-mata/30 hover:text-mata"
            >
              Hoje
            </button>
            <button
              type="button"
              onClick={() => {
                // isoMenosDias(-1) = hoje + 1 dia.
                const amanha = isoMenosDias(-1);
                setEntregaDe(amanha);
                setEntregaAte(amanha);
              }}
              className="rounded-lg border border-linha bg-papel px-2 py-1 text-[11px] font-semibold text-tinta-suave transition hover:border-mata/30 hover:text-mata"
            >
              Amanhã
            </button>
          </div>
          <span className="mt-1 text-[10px] text-pedra">
            filtra as colunas de viagem
          </span>
        </div>

        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-pedra">
            Status no Órix
          </span>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {STATUS_ORIX_OPCOES.map((opcao) => {
              const ativo = statusOrix.includes(opcao.codigo);
              return (
                <button
                  key={opcao.codigo}
                  type="button"
                  onClick={() => alternarStatusOrix(opcao.codigo)}
                  aria-pressed={ativo}
                  title={`${opcao.codigo} — ${opcao.descricao}`}
                  className={`rounded-lg border px-2 py-1 text-xs font-semibold transition ${
                    ativo
                      ? 'border-mata/40 bg-folha-claro text-mata'
                      : 'border-linha bg-papel text-tinta-suave hover:border-mata/30 hover:text-mata'
                  }`}
                >
                  {opcao.rotulo}
                </button>
              );
            })}
          </div>
        </div>

        {temFiltros && (
          <button
            type="button"
            onClick={limparFiltros}
            className="self-center rounded-lg px-2.5 py-1.5 text-xs font-semibold text-tinta-suave transition hover:bg-creme-100 hover:text-tinta"
          >
            Limpar filtros
          </button>
        )}
      </div>

      <main className="flex-1 overflow-hidden">
        {carregando ? (
          <div className="flex h-full items-center justify-center text-sm text-tinta-suave">
            Carregando…
          </div>
        ) : erroCarregar ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-tinta-suave">
            <p>
              {erroCarregar instanceof Error
                ? erroCarregar.message
                : 'Não foi possível carregar o quadro.'}
            </p>
            <button
              type="button"
              onClick={() => {
                void pedidosQuery.refetch();
                void entregasQuery.refetch();
              }}
              className="rounded-lg border border-linha bg-papel px-3 py-1.5 text-xs font-semibold text-tinta-suave hover:border-mata/30 hover:text-mata"
            >
              Tentar novamente
            </button>
          </div>
        ) : verCancelados ? (
          <div className="scroll-suave h-full overflow-y-auto p-4 sm:p-6">
            {cancelados.length === 0 ? (
              <p className="text-center text-sm text-pedra">
                {temFiltros
                  ? 'Nenhum pedido descartado com esses filtros.'
                  : 'Nenhum pedido descartado.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {cancelados.map((p) => (
                  <PedidoCard
                    key={p.id}
                    pedido={p}
                    parcial={pedidosParciais.has(p.id)}
                    podeEscrever={podeEscrever}
                    onAgendar={abrirAgendamento}
                    onDescartar={(pedido) => {
                      setErroPedido(null);
                      setAlvoPedido({ pedido, descartar: true });
                    }}
                    onRestaurar={(pedido) => {
                      setErroPedido(null);
                      setAlvoPedido({ pedido, descartar: false });
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="flex h-full flex-col">
            <div className="scroll-suave flex min-h-0 flex-1 gap-3 overflow-x-auto p-4 sm:p-6">
              {/* Coluna PENDENTE: pedidos com saldo. */}
            <Coluna
              rotulo="Pendente"
              faixa={STATUS_META.pendente.faixa}
              quantidade={pendentesVisiveis.length}
              vazia={pendentesVisiveis.length === 0}
              nota={
                // Pedido pendente não TEM data de entrega — é o que ainda não
                // foi agendado. Esconder a coluna esconderia o trabalho a
                // fazer; dizer que ela não é filtrada é o honesto.
                entregaDe !== '' || entregaAte !== ''
                  ? 'sem data de entrega — não filtrado'
                  : undefined
              }
            >
              {pendentesVisiveis.map(({ pedido, saldo }) => (
                <PedidoCard
                  key={pedido.id}
                  pedido={pedido}
                  saldo={saldo}
                  parcial={pedidosParciais.has(pedido.id)}
                  podeEscrever={podeEscrever}
                  onAgendar={abrirAgendamento}
                  onDescartar={(p) => {
                    setErroPedido(null);
                    setAlvoPedido({ pedido: p, descartar: true });
                  }}
                />
              ))}
            </Coluna>

            {/* Colunas de VIAGEM.

                A RESERVA mora na Agendada desde 09/2026 (pedido da Natália na
                reunião de 27/08: a faixa acima das colunas comia a altura e
                travava o scroll do grid). Ela não caminha pelo fluxo — não é
                separada, não vai em rota —, então fica só nesta coluna, que é
                onde o caminhão está comprometido e nada aconteceu ainda. */}
            {COLUNAS_ENTREGA.map((status) => {
              const ehAgendada = status === 'agendada';
              const reservas = ehAgendada
                ? reservasAtivas.length
                : status === 'entregue'
                  ? reservasConcluidas.length
                  : 0;
              const cartoes = entregasPorStatus[status].length + reservas;
              return (
                <Coluna
                  key={status}
                  rotulo={STATUS_ENTREGA_META[status].rotulo}
                  faixa={STATUS_ENTREGA_META[status].faixa}
                  quantidade={cartoes}
                  vazia={cartoes === 0}
                  nota={notaDaColuna(status, reservas)}
                >
                  {ehAgendada
                    ? cartoesAgendada.map((c) =>
                        c.tipo === 'reserva' ? (
                          <ReservaCard
                            key={`reserva:${c.reserva.id}`}
                            reserva={c.reserva}
                            podeEscrever={podeEscrever}
                            onEditar={(reserva) => {
                              setErroReserva(null);
                              setReservaEdicao(reserva);
                            }}
                            onCancelar={(reserva) => {
                              setErroCancelarReserva(null);
                              setCancelandoReserva(reserva);
                            }}
                          />
                        ) : (
                          cartaoEntrega(c.entrega)
                        ),
                      )
                    : [
                        ...entregasPorStatus[status].map((e) => cartaoEntrega(e)),
                        ...(status === 'entregue'
                          ? reservasConcluidas.map((r) => (
                              <ReservaCard
                                key={`reserva:${r.id}`}
                                reserva={r}
                                podeEscrever={podeEscrever}
                                onEditar={(reserva) => {
                                  setErroReserva(null);
                                  setReservaEdicao(reserva);
                                }}
                                onCancelar={(reserva) => {
                                  setErroCancelarReserva(null);
                                  setCancelandoReserva(reserva);
                                }}
                              />
                            ))
                          : []),
                      ]}
                </Coluna>
              );
            })}
            </div>
          </div>
        )}
      </main>

      {agendando && (
        <AgendarEntregaModal
          pedido={agendando.pedido}
          saldo={agendando.saldo}
          enviando={agendarMutacao.isPending}
          erro={erroAgendar}
          onCancelar={() => {
            if (!agendarMutacao.isPending) {
              setAgendando(null);
              setErroAgendar(null);
            }
          }}
          onConfirmar={(dados) =>
            agendarMutacao.mutate({ pedidoId: agendando.pedido.id, ...dados })
          }
        />
      )}

      {detalheId && (
        <EntregaDetalheModal
          entregaId={detalheId}
          onFechar={() => setDetalheId(null)}
        />
      )}

      {reagendando && (
        <ReagendarEntregaModal
          entrega={reagendando}
          enviando={reagendarMutacao.isPending}
          erro={erroReagendar}
          onFechar={() => {
            if (!reagendarMutacao.isPending) {
              setReagendando(null);
              setErroReagendar(null);
            }
          }}
          onConfirmar={(body) =>
            reagendarMutacao.mutate({ id: reagendando.id, body })
          }
        />
      )}

      {alvoEntrega &&
        (() => {
          const t = textoConfirmacao(alvoEntrega);
          return (
            <ConfirmacaoModal
              titulo={t.titulo}
              subtitulo={`Pedido nº ${alvoEntrega.entrega.orixNumero || '—'} — ${
                alvoEntrega.entrega.clienteNome
              }`}
              descricao={t.descricao}
              rotuloConfirmar={t.rotulo}
              perigo={t.perigo}
              enviando={entregaMutacao.isPending}
              erro={erroEntrega}
              onCancelar={() => {
                if (!entregaMutacao.isPending) {
                  setAlvoEntrega(null);
                  setErroEntrega(null);
                }
              }}
              onConfirmar={() =>
                entregaMutacao.mutate({
                  id: alvoEntrega.entrega.id,
                  para: alvoEntrega.para,
                  reversao: alvoEntrega.reversao,
                })
              }
            />
          );
        })()}

      {concluindo && (
        <ConcluirEntregaModal
          entrega={concluindo}
          enviando={concluirMutacao.isPending}
          erro={erroConcluir}
          perguntarData
          onCancelar={() => {
            if (!concluirMutacao.isPending) {
              setConcluindo(null);
              setErroConcluir(null);
            }
          }}
          onConfirmar={(conclusao) =>
            concluirMutacao.mutate({ id: concluindo.id, conclusao })
          }
        />
      )}

      {alvoPedido && (
        <ConfirmacaoModal
          titulo={
            alvoPedido.descartar ? 'Descartar pedido' : 'Restaurar pedido'
          }
          subtitulo={`nº ${alvoPedido.pedido.orixNumero || '—'} — ${
            alvoPedido.pedido.clienteNome
          }`}
          descricao={
            alvoPedido.descartar
              ? 'Some do quadro por não ser uma entrega. Não avisa o cliente e dá para restaurar depois.'
              : 'O pedido volta para a fila e pode ser agendado de novo.'
          }
          rotuloConfirmar={alvoPedido.descartar ? 'Descartar' : 'Restaurar'}
          perigo={alvoPedido.descartar}
          enviando={pedidoMutacao.isPending}
          erro={erroPedido}
          onCancelar={() => {
            if (!pedidoMutacao.isPending) {
              setAlvoPedido(null);
              setErroPedido(null);
            }
          }}
          onConfirmar={() =>
            pedidoMutacao.mutate({
              id: alvoPedido.pedido.id,
              descartar: alvoPedido.descartar,
            })
          }
        />
      )}

      {entregaSeparacao && (
        <SeparacaoModal
          entrega={entregaSeparacao}
          enviando={separacaoMutacao.isPending}
          erro={erroSeparacao}
          onToggle={(itemId, separado) =>
            separacaoMutacao.mutate({
              entregaId: entregaSeparacao.id,
              itemId,
              separado,
            })
          }
          onFechar={() => {
            if (!separacaoMutacao.isPending) {
              setSeparandoId(null);
              setErroSeparacao(null);
            }
          }}
        />
      )}

      {alvoNaoRealizado && (
        <NaoRealizadoModal
          entrega={alvoNaoRealizado}
          enviando={naoRealizadoMutacao.isPending}
          erro={erroNaoRealizado}
          onCancelar={() => {
            if (!naoRealizadoMutacao.isPending) {
              setAlvoNaoRealizado(null);
              setErroNaoRealizado(null);
            }
          }}
          onConfirmar={(motivo) =>
            naoRealizadoMutacao.mutate({ id: alvoNaoRealizado.id, motivo })
          }
        />
      )}

      {/* `undefined` é fechado; `null` é aberto em branco (reserva nova). */}
      {reservaEdicao !== undefined && (
        <ReservaModal
          reserva={reservaEdicao}
          enviando={reservaMutacao.isPending}
          erro={erroReserva}
          onFechar={() => {
            if (!reservaMutacao.isPending) {
              setReservaEdicao(undefined);
              setErroReserva(null);
            }
          }}
          onConfirmar={(body) =>
            reservaMutacao.mutate({
              id: reservaEdicao?.id,
              body,
            })
          }
        />
      )}

      {/* Cancelar reserva passa pela MESMA confirmação dos outros cards: nada de
          window.confirm, que não tem a paleta, não diz a consequência e não sabe
          mostrar o erro do servidor. */}
      {cancelandoReserva && (
        <ConfirmacaoModal
          titulo="Cancelar a reserva"
          subtitulo={`${cancelandoReserva.servico} — ${formatarData(
            cancelandoReserva.dataAgendada,
          )}`}
          descricao="O caminhão fica livre neste período e volta a aceitar entrega. A reserva não é apagada: fica no histórico."
          rotuloConfirmar="Cancelar reserva"
          perigo
          enviando={cancelarReservaMutacao.isPending}
          erro={erroCancelarReserva}
          onCancelar={() => {
            if (!cancelarReservaMutacao.isPending) {
              setCancelandoReserva(null);
              setErroCancelarReserva(null);
            }
          }}
          onConfirmar={() => cancelarReservaMutacao.mutate(cancelandoReserva.id)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Coluna do quadro
// ---------------------------------------------------------------------------

interface ColunaProps {
  rotulo: string;
  faixa: string;
  /** O número do badge. Conta CARTÕES — na Agendada, entregas + reservas. */
  quantidade: number;
  /**
   * Se a coluna está vazia, dito por quem sabe — e não deduzido de
   * `quantidade`.
   *
   * Era `quantidade === 0`, e isso funcionou enquanto cada coluna tinha um tipo
   * de cartão só. Com a reserva dentro da Agendada, deduzir voltaria a esconder
   * os children no dia que só tem reserva — exatamente o dia que a Onda C
   * existia para não perder — se um dia alguém resolvesse não contar a reserva
   * no badge. Separar os dois tira a armadilha do caminho.
   */
  vazia: boolean;
  /** Nota do cabeçalho (ex.: a janela de dias das colunas de desfecho). */
  nota?: string;
  children: React.ReactNode;
}

function Coluna({
  rotulo,
  faixa,
  quantidade,
  vazia,
  nota,
  children,
}: ColunaProps): React.ReactElement {
  return (
    <section className="flex min-w-[280px] max-w-[360px] flex-1 flex-col rounded-xl2 border border-linha/70 bg-creme-50/50">
      <header className="sticky top-0 z-10 rounded-t-xl2 bg-creme-50/95 px-4 pt-3.5 backdrop-blur">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${faixa}`} />
            <h2 className="font-display text-[0.9375rem] font-semibold text-mata-escuro">
              {rotulo}
            </h2>
          </div>
          <span className="rounded-full bg-papel px-2 py-0.5 text-xs font-semibold text-tinta-suave shadow-sm">
            {quantidade}
          </span>
        </div>
        {nota && <p className="mt-0.5 text-[10px] text-pedra">{nota}</p>}
        <div className={`mt-2.5 h-[3px] w-full rounded-full ${faixa} opacity-70`} />
      </header>

      <div className="scroll-suave flex flex-1 flex-col gap-3 overflow-y-auto p-3">
        {vazia ? (
          <p className="px-1 py-10 text-center text-xs text-pedra">
            Nada aqui.
          </p>
        ) : (
          children
        )}
      </div>
    </section>
  );
}
