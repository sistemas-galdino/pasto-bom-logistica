// Página de SEPARAÇÃO: a fila de trabalho do almoxarifado.
//
// Antes desta tela, quem separa precisava caçar card por card no quadro de
// entregas. Aqui a pergunta é uma só: "o que tem para separar HOJE?".
//
// Mostra exatamente o que está na aba Agenda — as VIAGENS agendadas —,
// filtradas por um dia e agrupadas por PERÍODO (o domínio do sistema é
// slot = data × período; ver pages/Agenda.tsx).
//
// Onda 2: a conferência é POR VIAGEM. Se o mesmo pedido sai em dois caminhões,
// são dois cartões e duas conferências independentes — que é como a carga é
// realmente montada no pátio.
//
// Duas escolhas vieram da reunião de 16/07/2026:
//   - FILTRO POR CAMINHÃO: quem carrega o 1620 quer ver só a carga do 1620.
//   - ATRASADOS: pedido agendado para um dia que já passou não some da fila.
//     Antes ele só aparecia se alguém adivinhasse a data no seletor.
//
// Dá para marcar item a item (igual ao SeparacaoModal) ou "dar OK" no pedido
// inteiro de uma vez, que é o caminho rápido do dia a dia.
//
// Fuso: as datas vêm como 'YYYY-MM-DD'. Toda conversão passa por isoDeData
// (Date local) — `new Date('YYYY-MM-DD')` viraria UTC e volta um dia.

import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  Check,
  MapPin,
  PackageCheck,
  Printer,
  Truck,
  TruckIcon,
  User,
  Undo2,
  X,
} from 'lucide-react';
import type { Entrega, PeriodoEntrega, Reserva } from '@pastobom/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../auth/AuthProvider';
import { pilulaFiltro } from '../lib/pilula';
import { addDias, capitalizar, hojeLocal, isoDeData } from '../lib/datas';
import { ConfirmacaoModal } from '../components/ConfirmacaoModal';
import { rotuloAcaoEntrega } from '../components/status';
import { TagPedido } from '../components/TagPedido';

/**
 * Como a tela se organiza (Natália, 02/12/2026): os TURNOS (manhã e tarde)
 * voltaram, e dentro de cada turno a fila é POR VIAGEM montada — um card por
 * viagem, fechado, que abre os clientes. Viagem que atravessa os dois turnos
 * aparece nos dois, cada um com os pedidos daquele turno.
 */
type ChaveTurno = PeriodoEntrega | 'sem' | 'atrasado';

const TURNOS: ChaveTurno[] = ['atrasado', 'manha', 'tarde', 'sem'];

const TURNO_ROTULO: Record<ChaveTurno, string> = {
  manha: 'Manhã',
  tarde: 'Tarde',
  sem: 'Sem período definido',
  atrasado: 'Atrasados',
};

const TURNO_BADGE: Record<ChaveTurno, string> = {
  manha: 'bg-folha-claro text-mata',
  tarde: 'bg-trigo-claro text-trigo-escuro',
  sem: 'bg-creme-100 text-tinta-suave',
  atrasado: 'bg-brasa-claro text-brasa-escuro',
};

/** Uma viagem montada dentro de um turno. */
interface ViagemSecao {
  chave: string;
  titulo: string;
  detalhe: string;
  lista: Entrega[];
  /** Parâmetros da impressão desta viagem (a viagem INTEIRA, os dois turnos). */
  imprimir: Record<string, string>;
}

interface TurnoSecao {
  chave: ChaveTurno;
  viagens: ViagemSecao[];
  lista: Entrega[];
  /** Reservas de caminhão do turno: aparecem mesmo sem produto (02/12). */
  reservas: Reserva[];
}

/** O que a tela está mostrando: um dia específico ou a fila de atrasados. */
type Selecao = { tipo: 'dia'; iso: string } | { tipo: 'atrasados' };

/** Chave de agrupamento por caminhão (o pedido pode ainda não ter um). */
const SEM_CAMINHAO = 'Sem caminhão';

// --- datas (sempre locais; nunca `new Date('YYYY-MM-DD')`) -----------------

/** 'YYYY-MM-DD' → "Terça-feira, 14 de julho". */
function rotuloDoDia(iso: string): string {
  const partes = iso.split('-').map(Number);
  const ano = partes[0];
  const mes = partes[1];
  const dia = partes[2];
  if (ano === undefined || mes === undefined || dia === undefined) return iso;
  const d = new Date(ano, mes - 1, dia);
  return capitalizar(
    d.toLocaleDateString('pt-BR', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
    }),
  );
}

/** 'YYYY-MM-DD' → "13/07" (só o essencial: o cartão é apertado). */
function formatarDataCurta(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}` : iso;
}

function formatarQtd(qtd: number): string {
  return qtd.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
}

function formatarPeso(kg: number): string {
  return `${kg.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} kg`;
}

/** Uma viagem só está "pronta" quando tem itens e todos estão marcados. */
function estaSeparado(entrega: Entrega): boolean {
  return entrega.itens.length > 0 && entrega.itens.every((i) => i.separado);
}

// --- página -----------------------------------------------------------------

export default function Separacao(): React.ReactElement {
  const { podeSeparar, podeEscrever } = useAuth();
  const queryClient = useQueryClient();

  const [selecao, setSelecao] = useState<Selecao>(() => ({
    tipo: 'dia',
    iso: isoDeData(hojeLocal()),
  }));
  // null = "Todos os caminhões". Guarda o NOME do caminhão (ou SEM_CAMINHAO).
  const [caminhao, setCaminhao] = useState<string | null>(null);
  // Como a fila se organiza (02/12/2026): por turno (o de sempre), por VIAGEM
  // (a carga do caminhão — é como o caminhão é montado no pátio) ou por
  // MOTORISTA.
  // Viagens abertas (o card começa fechado; um toque abre os clientes).
  const [abertas, setAbertas] = useState<Set<string>>(() => new Set());
  function alternarViagem(chave: string): void {
    setAbertas((atual) => {
      const novo = new Set(atual);
      if (novo.has(chave)) novo.delete(chave);
      else novo.add(chave);
      return novo;
    });
  }
  const [erro, setErro] = useState<string | null>(null);
  // Viagem esperando confirmação de "pôr em rota" (pedido dela: "aí ele já
  // separou naquela mesma tela, ele já consegue pôr em rota").
  const [emRota, setEmRota] = useState<Entrega | null>(null);
  const [erroEmRota, setErroEmRota] = useState<string | null>(null);
  // Última viagem que saiu daqui. A lista é `status: ['agendada']`, então o
  // cartão SOME no sucesso — sumir logo depois de um "OK" que também some é
  // desorientador. Esta faixa diz para onde ele foi.
  const [saiuEmRota, setSaiuEmRota] = useState<string | null>(null);

  // Trocar o dia ou o caminhão troca a lista inteira: a faixa passaria a falar
  // de uma viagem que nem estava sendo mostrada. Some junto com o contexto.
  function escolherSelecao(nova: Selecao): void {
    setSelecao(nova);
    setSaiuEmRota(null);
  }
  function escolherCaminhao(nome: string | null): void {
    setCaminhao(nome);
    setSaiuEmRota(null);
  }

  const isoHoje = isoDeData(hojeLocal());
  const isoAmanha = isoDeData(addDias(hojeLocal(), 1));

  // QueryKey própria, mas sob o prefixo ['pedidos'] — as mutações invalidam o
  // prefixo, então o quadro de entregas também se atualiza junto.
  // RESERVAS de caminhão do dia (Natália, 02/12/2026): "reserva também tem que
  // aparecer na separação, mesmo sem produto para separar" — a observação
  // dela diz o que vai.
  const reservasQuery = useQuery({
    queryKey: [
      'reservas',
      'separacao',
      selecao.tipo === 'dia' ? selecao.iso : 'atrasados',
    ],
    queryFn: ({ signal }) =>
      selecao.tipo === 'dia'
        ? api.listarReservas({ de: selecao.iso, ate: selecao.iso }, signal)
        : Promise.resolve([] as Reserva[]),
  });

  const pedidosQuery = useQuery({
    queryKey: ['entregas', 'separacao'],
    queryFn: ({ signal }) =>
      api.listarEntregas({ status: ['agendada'], comCarga: true }, signal),
  });

  function aoFalhar(e: unknown): void {
    setErro(e instanceof Error ? e.message : 'Não foi possível salvar.');
  }

  async function aoConcluir(): Promise<void> {
    setErro(null);
    // Invalida os dois: a separação muda a viagem e libera o "pôr em rota" no
    // quadro, que lista entregas e pedidos lado a lado.
    await queryClient.invalidateQueries({ queryKey: ['entregas'] });
    await queryClient.invalidateQueries({ queryKey: ['pedidos'] });
  }

  const itemMut = useMutation({
    mutationFn: (v: { pedidoId: string; itemId: string; separado: boolean }) =>
      api.definirSeparacaoItemEntrega(v.pedidoId, v.itemId, v.separado),
    onSuccess: aoConcluir,
    onError: aoFalhar,
  });

  // OK na VIAGEM inteira (carga): uma chamada por pedido, nas mesmas rotas.
  const viagemMut = useMutation({
    mutationFn: async (lista: Entrega[]) => {
      for (const e of lista) await api.definirSeparacaoEntrega(e.id, true);
    },
    onSuccess: aoConcluir,
    onError: async (e: unknown) => {
      aoFalhar(e);
      await queryClient.invalidateQueries({ queryKey: ['entregas'] });
    },
  });

  const pedidoMut = useMutation({
    mutationFn: (v: { pedidoId: string; separado: boolean }) =>
      api.definirSeparacaoEntrega(v.pedidoId, v.separado),
    onSuccess: aoConcluir,
    onError: aoFalhar,
  });

  const emRotaMut = useMutation({
    mutationFn: (entregaId: string) =>
      api.transicionarEntrega(entregaId, { para: 'em_rota' }),
    onSuccess: async () => {
      setSaiuEmRota(emRota?.clienteNome || emRota?.orixNumero || 'A viagem');
      setEmRota(null);
      setErroEmRota(null);
      // Além de entregas/pedidos: a viagem sai de 'agendada', e a agenda e a
      // ocupação dos caminhões mostram isso. Sem invalidar as quatro, o
      // calendário segue dizendo que a carga está esperando no galpão.
      await queryClient.invalidateQueries({ queryKey: ['entregas'] });
      await queryClient.invalidateQueries({ queryKey: ['pedidos'] });
      await queryClient.invalidateQueries({ queryKey: ['agenda'] });
      await queryClient.invalidateQueries({ queryKey: ['reservas'] });
    },
    onError: (e: unknown) => {
      setErroEmRota(
        e instanceof ApiError || e instanceof Error
          ? e.message
          : 'Não foi possível pôr em rota.',
      );
    },
  });

  // O que a seleção atual traz, ANTES do filtro de caminhão (é desta lista que
  // saem as pílulas de caminhão — senão o filtro esconderia as próprias opções).
  const daSelecao = useMemo(() => {
    const todos = pedidosQuery.data ?? [];
    if (selecao.tipo === 'atrasados') {
      // Comparação de string funciona: 'YYYY-MM-DD' ordena igual à data.
      return todos.filter(
        (p) => p.dataAgendada !== null && p.dataAgendada < isoHoje,
      );
    }
    return todos.filter((p) => p.dataAgendada === selecao.iso);
  }, [pedidosQuery.data, selecao, isoHoje]);

  /** Caminhões presentes na seleção, com quantos pedidos cada um tem. */
  const caminhoes = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const p of daSelecao) {
      const chave = p.caminhaoNome || SEM_CAMINHAO;
      mapa.set(chave, (mapa.get(chave) ?? 0) + 1);
    }
    return [...mapa].sort(([a], [b]) => {
      if (a === SEM_CAMINHAO) return 1;
      if (b === SEM_CAMINHAO) return -1;
      return a.localeCompare(b, 'pt-BR');
    });
  }, [daSelecao]);

  // Filtro EFETIVO: se o caminhão escolhido não está mais na seleção (mudou de
  // dia, a carga saiu), cai para "Todos" em vez de mostrar uma tela vazia.
  const caminhaoAtivo =
    caminhao !== null && caminhoes.some(([nome]) => nome === caminhao)
      ? caminhao
      : null;

  const doDia = useMemo(
    () =>
      caminhaoAtivo === null
        ? daSelecao
        : daSelecao.filter(
            (p) => (p.caminhaoNome || SEM_CAMINHAO) === caminhaoAtivo,
          ),
    [daSelecao, caminhaoAtivo],
  );

  /**
   * Turno → viagem montada → pedidos. A viagem vem do servidor (?comCarga=1,
   * cargas.ts, com a escolha gravada no agendamento — 0029).
   */
  const turnos = useMemo((): TurnoSecao[] => {
    const porCliente = (a: Entrega, b: Entrega) =>
      a.clienteNome.localeCompare(b.clienteNome, 'pt-BR');
    const mapa = new Map<
      ChaveTurno,
      Map<string, ViagemSecao & { ordem: string }>
    >();
    for (const e of doDia) {
      const turno: ChaveTurno =
        selecao.tipo === 'atrasados' ? 'atrasado' : (e.periodo ?? 'sem');
      const cam = e.caminhaoNome || SEM_CAMINHAO;
      const n = e.carga?.numero ?? null;
      const chave = `${turno}|${e.dataAgendada}|${cam}|${n ?? '-'}`;
      const viagens = mapa.get(turno) ?? new Map();
      mapa.set(turno, viagens);
      const atual = viagens.get(chave);
      if (atual) {
        atual.lista.push(e);
        continue;
      }
      viagens.set(chave, {
        chave,
        ordem: `${cam === SEM_CAMINHAO ? '~' : cam}|${e.dataAgendada}|${String(n ?? 99).padStart(2, '0')}`,
        titulo: `${cam}${n !== null ? ` · ${n}ª viagem` : ''}${e.carga?.nome ? ` · ${e.carga.nome}` : ''}${
          selecao.tipo === 'atrasados'
            ? ` · ${formatarDataCurta(e.dataAgendada)}`
            : ''
        }`,
        detalhe: [
          e.motoristaNome || 'Sem motorista',
          e.carga
            ? `${formatarPeso(e.carga.pesoKg)}${e.carga.capacidadeKg > 0 ? ` de ${formatarPeso(e.carga.capacidadeKg)}` : ''}`
            : null,
        ]
          .filter(Boolean)
          .join(' · '),
        lista: [e],
        imprimir: {
          caminhao: cam,
          dataViagem: e.dataAgendada,
          // A folha é a do CARD: esta viagem NESTE turno (Natália, 02/12).
          ...(e.periodo ? { turno: e.periodo } : {}),
          ...(n !== null ? { carga: String(n) } : {}),
        },
      });
    }
    const reservasDoDia = (reservasQuery.data ?? []).filter(
      (rv) =>
        rv.status === 'ativa' &&
        rv.concluidaEm === null &&
        (caminhaoAtivo === null ||
          (rv.caminhaoNome || SEM_CAMINHAO) === caminhaoAtivo),
    );
    return TURNOS.flatMap((chave) => {
      const viagens = mapa.get(chave) ?? new Map();
      const reservas = reservasDoDia.filter((rv) => rv.periodo === chave);
      if (viagens.size === 0 && reservas.length === 0) return [];
      const lista = [...viagens.values()]
        .sort((a, b) => a.ordem.localeCompare(b.ordem, 'pt-BR'))
        .map(({ ordem: _o, ...v }) => ({
          ...v,
          lista: v.lista.sort(porCliente),
        }));
      return [
        {
          chave,
          viagens: lista,
          lista: lista.flatMap((v) => v.lista),
          reservas,
        },
      ];
    });
  }, [doDia, selecao.tipo, reservasQuery.data, caminhaoAtivo]);
  const totalReservas = turnos.reduce((n, t) => n + t.reservas.length, 0);

  /** Abre a impressão com a seleção da tela e o recorte da seção. */
  function abrirImpressao(extra: Record<string, string> = {}): void {
    const p = new URLSearchParams();
    if (selecao.tipo === 'atrasados') p.set('modo', 'atrasados');
    else p.set('dia', selecao.iso);
    if (caminhaoAtivo !== null && !extra.caminhao)
      p.set('caminhao', caminhaoAtivo);
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    window.open(`/separacao/imprimir?${p.toString()}`, '_blank');
  }

  const total = doDia.length;
  const prontos = doDia.filter(estaSeparado).length;
  const totalSelecao = daSelecao.length;

  /** Este pedido tem uma escrita em voo? (trava os botões do cartão) */
  function ocupado(pedidoId: string): boolean {
    return (
      (itemMut.isPending && itemMut.variables?.pedidoId === pedidoId) ||
      (pedidoMut.isPending && pedidoMut.variables?.pedidoId === pedidoId)
    );
  }

  const botaoDia = (ativo: boolean) =>
    `rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
      ativo
        ? 'bg-mata text-creme-50 shadow-sm'
        : 'border border-linha bg-papel text-tinta-suave hover:border-mata/30 hover:text-mata'
    }`;

  if (!podeSeparar) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-md rounded-xl2 border border-trigo/30 bg-trigo-claro px-5 py-6 text-center">
          <PackageCheck
            className="mx-auto h-6 w-6 text-trigo-escuro"
            aria-hidden="true"
          />
          <h2 className="mt-3 font-display text-base font-semibold text-trigo-escuro">
            Sem permissão
          </h2>
          <p className="mt-1 text-sm text-trigo-escuro">
            A separação de mercadorias é feita pelo almoxarifado ou pela
            logística.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Barra do dia */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-linha bg-creme-50/70 px-4 py-2.5 backdrop-blur sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={selecao.tipo === 'dia' ? selecao.iso : ''}
              onChange={(e) =>
                escolherSelecao({ tipo: 'dia', iso: e.target.value || isoHoje })
              }
              aria-label="Dia da separação"
              className="rounded-lg border border-linha bg-papel px-2.5 py-1.5 text-xs font-semibold text-tinta outline-none transition focus:border-mata/40"
            />
            <button
              type="button"
              onClick={() => escolherSelecao({ tipo: 'dia', iso: isoHoje })}
              className={botaoDia(
                selecao.tipo === 'dia' && selecao.iso === isoHoje,
              )}
            >
              Hoje
            </button>
            <button
              type="button"
              onClick={() => escolherSelecao({ tipo: 'dia', iso: isoAmanha })}
              className={botaoDia(
                selecao.tipo === 'dia' && selecao.iso === isoAmanha,
              )}
            >
              Amanhã
            </button>
            {/* Agendado para trás não some da fila: continua para separar. */}
            <button
              type="button"
              onClick={() => escolherSelecao({ tipo: 'atrasados' })}
              title="Pedidos agendados para dias que já passaram e ainda não saíram"
              className={botaoDia(selecao.tipo === 'atrasados')}
            >
              Atrasados
            </button>
          </div>

          <div className="flex items-baseline gap-2 text-sm">
            <h2 className="font-display text-base font-semibold text-mata-escuro">
              {selecao.tipo === 'atrasados'
                ? 'Atrasados'
                : rotuloDoDia(selecao.iso)}
            </h2>
            {pedidosQuery.isFetching && (
              <span className="text-xs text-pedra">atualizando…</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs font-semibold">
          {/* O galpão ainda separa no papel (áudio da Natália). Leva o filtro
              da tela: usa caminhaoAtivo, e não `caminhao`, para não gerar link
              de um filtro que já caiu. */}
          <button
            type="button"
            onClick={() => abrirImpressao({ agrupar: 'viagem' })}
            disabled={total === 0}
            title="Abre a lista em papel numa aba nova. O PDF sai pelo diálogo de impressão (Salvar como PDF)."
            className="inline-flex items-center gap-1.5 rounded-lg border border-linha bg-papel px-2.5 py-1 text-tinta-suave transition hover:border-mata/30 hover:text-mata disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            Imprimir lista
          </button>
          <span className="rounded-full bg-creme-100 px-2.5 py-1 text-tinta-suave">
            {total === 1 ? '1 pedido' : `${total} pedidos`}
          </span>
          <span
            className={`rounded-full px-2.5 py-1 ${
              total > 0 && prontos === total
                ? 'bg-mata-claro text-mata-escuro'
                : 'bg-trigo-claro text-trigo-escuro'
            }`}
          >
            {prontos} separado{prontos === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      <main className="flex-1 overflow-auto scroll-suave">
        {pedidosQuery.isLoading ? (
          <div className="flex h-full items-center justify-center text-sm text-tinta-suave">
            Carregando pedidos…
          </div>
        ) : pedidosQuery.isError ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-tinta-suave">
            <p>
              {pedidosQuery.error instanceof Error
                ? pedidosQuery.error.message
                : 'Não foi possível carregar os pedidos.'}
            </p>
            <button
              type="button"
              onClick={() => void pedidosQuery.refetch()}
              className="rounded-lg border border-linha bg-papel px-3 py-1.5 text-xs font-semibold text-tinta-suave hover:border-mata/30 hover:text-mata"
            >
              Tentar novamente
            </button>
          </div>
        ) : (
          <div className="w-full animate-sobe space-y-5 p-4 sm:p-6 lg:p-8">
            {erro && (
              <div
                role="alert"
                className="rounded-xl2 border border-terra/30 bg-terra-claro px-4 py-2.5 text-sm text-terra-escuro"
              >
                {erro}
              </div>
            )}

            {/* Para onde o cartão foi. A lista é `status: ['agendada']`, então
                a viagem some no sucesso — sumir logo depois de um "OK" que
                também some deixaria a pessoa procurando o que ela mesma fez. */}
            {saiuEmRota && (
              <div className="flex items-start justify-between gap-3 rounded-xl2 border border-folha/40 bg-mata-claro px-4 py-2.5 text-sm text-mata-escuro">
                <span>
                  <strong className="font-semibold">{saiuEmRota}</strong> saiu
                  para entrega e deixou esta lista.
                </span>
                <button
                  type="button"
                  onClick={() => setSaiuEmRota(null)}
                  aria-label="Fechar aviso"
                  className="shrink-0 rounded p-0.5 text-mata-escuro/70 hover:text-mata-escuro"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Filtro por caminhão: quem carrega o 1620 quer ver só o 1620.
                Só aparece quando há mais de um caminhão para escolher. */}
            {caminhoes.length > 1 && (
              <div
                role="group"
                aria-label="Filtrar por caminhão"
                className="flex flex-wrap items-center gap-2"
              >
                <button
                  type="button"
                  onClick={() => escolherCaminhao(null)}
                  aria-pressed={caminhaoAtivo === null}
                  className={pilulaFiltro(caminhaoAtivo === null)}
                >
                  Todos os caminhões ({totalSelecao})
                </button>
                {caminhoes.map(([nome, qtde]) => (
                  <button
                    key={nome}
                    type="button"
                    onClick={() => escolherCaminhao(nome)}
                    aria-pressed={caminhaoAtivo === nome}
                    className={pilulaFiltro(caminhaoAtivo === nome)}
                  >
                    {nome} ({qtde})
                  </button>
                ))}
              </div>
            )}

            {total === 0 && totalReservas === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl2 border border-dashed border-linha bg-papel/60 py-14 text-center">
                <CalendarDays
                  className="h-6 w-6 text-pedra"
                  aria-hidden="true"
                />
                <p className="font-display text-base font-semibold text-mata-escuro">
                  {selecao.tipo === 'atrasados'
                    ? 'Nenhum pedido atrasado'
                    : 'Nada para separar neste dia'}
                </p>
                <p className="max-w-sm text-sm text-tinta-suave">
                  {selecao.tipo === 'atrasados'
                    ? 'Tudo que foi agendado para trás já saiu para rota.'
                    : `Assim que a logística agendar uma entrega para ${rotuloDoDia(
                        selecao.iso,
                      ).toLowerCase()}, o pedido aparece aqui.`}
                </p>
              </div>
            ) : (
              turnos.map((turno) => {
                const prontosTurno = turno.lista.filter(estaSeparado).length;
                return (
                  <section key={turno.chave}>
                    <div className="mb-2.5 flex items-center gap-2">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${TURNO_BADGE[turno.chave]}`}
                      >
                        {TURNO_ROTULO[turno.chave]}
                      </span>
                      <span className="text-xs text-tinta-suave">
                        {turno.viagens.length === 1
                          ? '1 viagem'
                          : `${turno.viagens.length} viagens`}{' '}
                        · {prontosTurno}/{turno.lista.length} separados
                      </span>
                      <span className="h-px flex-1 bg-linha" />
                    </div>

                    <div className="space-y-3">
                      {turno.reservas.map((rv) => (
                        <div
                          key={rv.id}
                          className="rounded-xl2 border border-dashed border-mata/60 bg-creme-50 px-5 py-4"
                        >
                          <div className="flex flex-wrap items-center gap-3">
                            <TruckIcon
                              className="h-5 w-5 shrink-0 text-pedra"
                              aria-hidden="true"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="font-display text-base font-semibold text-mata-escuro">
                                Reserva de caminhão · {rv.servico}
                                {rv.viagemNumero != null &&
                                  ` · ${rv.viagemNumero}ª viagem`}
                              </p>
                              <p className="text-sm text-tinta-suave">
                                {[
                                  rv.caminhaoNome || 'Sem caminhão',
                                  rv.motoristaNome || 'Sem motorista',
                                  rv.fornecedorNome,
                                  rv.cidade,
                                  rv.pesoPrevistoKg !== null
                                    ? formatarPeso(rv.pesoPrevistoKg)
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            </div>
                            <span className="rounded-full bg-creme-100 px-3 py-1 text-sm font-semibold text-tinta-suave">
                              sem pedido
                            </span>
                          </div>
                          {(rv.observacoes || rv.produtos) && (
                            <div className="mt-2 rounded-lg border border-linha bg-papel px-3 py-2 text-sm text-tinta">
                              {rv.produtos && (
                                <p>
                                  <span className="font-semibold">
                                    Produtos:{' '}
                                  </span>
                                  {rv.produtos}
                                </p>
                              )}
                              {rv.observacoes && (
                                <p className="whitespace-pre-wrap">
                                  <span className="font-semibold">
                                    Observação:{' '}
                                  </span>
                                  {rv.observacoes}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                      {turno.viagens.map((v) => {
                        const aberta = abertas.has(v.chave);
                        const prontos = v.lista.filter(estaSeparado).length;
                        const faltando = v.lista.filter(
                          (e) => !estaSeparado(e),
                        );
                        const completa = prontos === v.lista.length;
                        return (
                          <div
                            key={v.chave}
                            className="rounded-xl2 border border-linha bg-papel shadow-carta"
                          >
                            <div className="flex flex-wrap items-center gap-3 px-5 py-4">
                              <button
                                type="button"
                                onClick={() => alternarViagem(v.chave)}
                                aria-expanded={aberta}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                              >
                                <span
                                  aria-hidden="true"
                                  className={`inline-block text-xl leading-none text-mata transition-transform ${aberta ? 'rotate-90' : ''}`}
                                >
                                  ›
                                </span>
                                <TruckIcon
                                  className="h-5 w-5 shrink-0 text-pedra"
                                  aria-hidden="true"
                                />
                                <span className="min-w-0">
                                  <span className="block truncate font-display text-base font-semibold text-mata-escuro">
                                    {v.titulo}
                                  </span>
                                  <span className="block truncate text-sm text-tinta-suave">
                                    {v.detalhe} ·{' '}
                                    {v.lista.length === 1
                                      ? '1 cliente'
                                      : `${v.lista.length} clientes`}
                                  </span>
                                </span>
                              </button>
                              <span
                                className={`rounded-full px-3 py-1 text-sm font-semibold ${
                                  completa
                                    ? 'bg-mata-claro text-mata-escuro'
                                    : 'bg-trigo-claro text-trigo-escuro'
                                }`}
                              >
                                {prontos}/{v.lista.length} separados
                              </span>
                              {faltando.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setErro(null);
                                    viagemMut.mutate(faltando);
                                  }}
                                  disabled={viagemMut.isPending}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-mata px-3.5 py-2 text-sm font-bold text-creme-50 transition hover:bg-mata-escuro disabled:opacity-60"
                                >
                                  <Check
                                    className="h-4 w-4"
                                    aria-hidden="true"
                                  />
                                  {viagemMut.isPending
                                    ? 'Gravando…'
                                    : 'OK na separação'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  abrirImpressao({
                                    ...v.imprimir,
                                    agrupar: 'viagem',
                                  })
                                }
                                title="Imprime a folha desta viagem, separada por cliente"
                                className="inline-flex items-center gap-1.5 rounded-lg border border-linha bg-papel px-3.5 py-2 text-sm font-semibold text-tinta-suave transition hover:border-mata/30 hover:text-mata"
                              >
                                <Printer
                                  className="h-4 w-4"
                                  aria-hidden="true"
                                />
                                Imprimir
                              </button>
                            </div>

                            {aberta && (
                              <div className="grid grid-cols-1 gap-4 border-t border-linha p-4 xl:grid-cols-2">
                                {v.lista.map((pedido) => (
                                  <CartaoSeparacao
                                    key={pedido.id}
                                    pedido={pedido}
                                    mostrarData={selecao.tipo === 'atrasados'}
                                    ocupado={ocupado(pedido.id)}
                                    onToggleItem={(itemId, separado) => {
                                      setErro(null);
                                      itemMut.mutate({
                                        pedidoId: pedido.id,
                                        itemId,
                                        separado,
                                      });
                                    }}
                                    onDefinirPedido={(separado) => {
                                      setErro(null);
                                      pedidoMut.mutate({
                                        pedidoId: pedido.id,
                                        separado,
                                      });
                                    }}
                                    onPorEmRota={
                                      podeEscrever
                                        ? () => {
                                            setErroEmRota(null);
                                            setEmRota(pedido);
                                          }
                                        : undefined
                                    }
                                  />
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })
            )}
          </div>
        )}
      </main>

      {/* Confirma, e não clique direto, por duas razões que se somam: pôr em
          rota MANDA WHATSAPP ao cliente (efeito externo e irreversível), e daqui
          o cartão some da lista. A descrição diz quem consegue desfazer. */}
      {emRota && (
        <ConfirmacaoModal
          titulo={rotuloAcaoEntrega('agendada', 'em_rota')}
          subtitulo={`Pedido nº ${emRota.orixNumero || '—'} — ${
            emRota.clienteNome || 'Cliente'
          }`}
          descricao="O cliente recebe a mensagem de que o pedido saiu para entrega, e a viagem deixa esta lista. Depois disso, só a logística consegue voltá-la para agendada."
          rotuloConfirmar={rotuloAcaoEntrega('agendada', 'em_rota')}
          enviando={emRotaMut.isPending}
          erro={erroEmRota}
          onConfirmar={() => emRotaMut.mutate(emRota.id)}
          onCancelar={() => {
            setEmRota(null);
            setErroEmRota(null);
          }}
        />
      )}
    </div>
  );
}

// --- cartão de um pedido ----------------------------------------------------

interface CartaoProps {
  pedido: Entrega;
  /** Na fila de atrasados os cartões são de dias diferentes: a data importa. */
  mostrarData?: boolean;
  ocupado: boolean;
  onToggleItem: (itemId: string, separado: boolean) => void;
  onDefinirPedido: (separado: boolean) => void;
  /**
   * Ausente = sem o botão de despachar. Hoje isso é o papel `almoxarifado`:
   * pôr em rota manda WhatsApp ao cliente e só a LOGÍSTICA consegue reverter
   * (`reverterEntrega` devolve 403 para os demais), então dar o botão a quem
   * não pode desfazer seria uma armadilha.
   */
  onPorEmRota?: () => void;
}

function CartaoSeparacao({
  pedido,
  mostrarData = false,
  ocupado,
  onToggleItem,
  onDefinirPedido,
  onPorEmRota,
}: CartaoProps): React.ReactElement {
  const tot = pedido.itens.length;
  const sep = pedido.itens.filter((i) => i.separado).length;
  const completa = estaSeparado(pedido);
  const pct = tot > 0 ? Math.round((sep / tot) * 100) : 0;

  const local = [pedido.bairro, pedido.cidadeCliente]
    .filter((p) => p && p.trim().length > 0)
    .join(' · ');

  return (
    <article
      className={`rounded-xl2 border bg-papel p-4 shadow-carta transition ${
        completa ? 'border-folha/50 ring-1 ring-folha/30' : 'border-linha'
      }`}
    >
      {/* Cabeçalho */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate font-display text-[0.9375rem] font-semibold leading-tight text-tinta">
            {pedido.clienteNome || pedido.clienteCodigo || 'Cliente'}
          </h3>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-tinta-suave">
            <MapPin
              className="h-3.5 w-3.5 shrink-0 text-pedra"
              aria-hidden="true"
            />
            <span className="truncate">{local || '—'}</span>
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <TagPedido
            numero={pedido.orixNumero}
            parcial={pedido.pedidoParcial}
          />
          {mostrarData && pedido.dataAgendada && (
            <span
              title="Data para a qual esta entrega foi agendada"
              className="rounded-md bg-brasa-claro px-1.5 py-0.5 text-[10px] font-semibold text-brasa-escuro"
            >
              {formatarDataCurta(pedido.dataAgendada)}
            </span>
          )}
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
              completa
                ? 'bg-mata-claro text-mata-escuro'
                : 'bg-trigo-claro text-trigo-escuro'
            }`}
          >
            {sep}/{tot}
          </span>
        </div>
      </div>

      {/* Motorista · caminhão · peso */}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-linha/70 pt-2 text-xs text-tinta-suave">
        <span className="flex min-w-0 items-center gap-1">
          <User
            className="h-3.5 w-3.5 shrink-0 text-pedra"
            aria-hidden="true"
          />
          <span className="truncate">
            {pedido.motoristaNome || 'Sem motorista'}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-1">
          <Truck
            className="h-3.5 w-3.5 shrink-0 text-pedra"
            aria-hidden="true"
          />
          <span className="truncate">{pedido.caminhaoNome || '—'}</span>
        </span>
        {pedido.pesoTotalKg !== null ? (
          <span className="font-semibold text-mata-escuro">
            {formatarPeso(pedido.pesoTotalKg)}
          </span>
        ) : (
          // Peso desconhecido sumia da tela sem dizer nada. Agora aparece, como
          // já aparece na Agenda — quem separa a carga é quem percebe primeiro.
          <span
            className="font-semibold text-trigo-escuro"
            title="Algum item desta viagem está sem peso cadastrado."
          >
            peso pendente
          </span>
        )}
      </div>

      {/* Progresso */}
      <div className="mb-3 mt-3 h-2 w-full overflow-hidden rounded-full bg-creme-100">
        <div
          className={`h-full rounded-full transition-all ${
            completa ? 'bg-folha' : 'bg-trigo'
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* Itens */}
      <ul className="scroll-suave max-h-64 space-y-1.5 overflow-y-auto pr-1">
        {tot === 0 ? (
          <li className="rounded-lg bg-creme-50 px-3 py-4 text-center text-sm text-tinta-suave">
            Este pedido não tem itens cadastrados.
          </li>
        ) : (
          pedido.itens.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => onToggleItem(item.id, !item.separado)}
                className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition disabled:opacity-60 ${
                  item.separado
                    ? 'border-folha/40 bg-folha-claro/60'
                    : 'border-linha bg-creme-50 hover:border-folha/40'
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                    item.separado
                      ? 'border-mata bg-mata text-creme-50'
                      : 'border-pedra bg-papel text-transparent'
                  }`}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={`block truncate text-sm font-medium ${
                      item.separado ? 'text-mata-escuro' : 'text-tinta'
                    }`}
                  >
                    {item.qtd > 0 && (
                      <span className="font-bold">
                        {formatarQtd(item.qtd)}×{' '}
                      </span>
                    )}
                    {item.nomeProduto || item.produtoCodigo || 'Item'}
                  </span>
                  {item.produtoCodigo && (
                    <span className="text-[11px] text-tinta-suave">
                      cód. {item.produtoCodigo}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))
        )}
      </ul>

      {/* Ação */}
      <div className="mt-3.5">
        {completa ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-mata-claro px-3 py-2">
            <span className="flex items-center gap-1.5 text-sm font-semibold text-mata-escuro">
              <Check className="h-4 w-4" aria-hidden="true" />
              Separado
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={ocupado}
                onClick={() => onDefinirPedido(false)}
                className="flex items-center gap-1.5 rounded-lg border border-mata/30 bg-papel px-3 py-1.5 text-xs font-semibold text-mata-escuro transition hover:border-mata/60 disabled:opacity-60"
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                Desfazer
              </button>
              {/* Só no estado COMPLETO, e sem versão desabilitada no
                  incompleto: ali a única ação certa é o botão largo "Dar OK na
                  separação", e um segundo botão apagado ao lado só competiria
                  com ele. O rótulo vem da fonte única de rótulos de transição —
                  nada de digitar "Pôr em rota" numa terceira tela. */}
              {onPorEmRota && (
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={onPorEmRota}
                  className="flex items-center gap-1.5 rounded-lg bg-mata px-3 py-1.5 text-xs font-bold text-creme-50 shadow-sm transition hover:bg-mata-escuro disabled:opacity-60"
                >
                  <TruckIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  {rotuloAcaoEntrega('agendada', 'em_rota')}
                </button>
              )}
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={ocupado || tot === 0}
            onClick={() => onDefinirPedido(true)}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-mata px-4 py-2.5 text-sm font-semibold text-creme-50 shadow-sm transition hover:bg-mata-escuro disabled:opacity-60"
          >
            <PackageCheck className="h-4 w-4" aria-hidden="true" />
            Dar OK na separação
          </button>
        )}
      </div>
    </article>
  );
}
