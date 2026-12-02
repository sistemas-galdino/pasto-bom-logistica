// Painel (Dashboard): indicadores da operação — Onda 2.
//
// Ele conta ENTREGAS, não pedidos. Na Onda 2 o pedido perdeu o ciclo da viagem
// (ficou com pendente / entregue / cancelada) e quem tem agendada, em rota e não
// realizado passou a ser a ENTREGA. Contar status de pedido aqui devolvia zero
// fixo em metade dos cartões.
//
// DUAS RÉGUAS, e a tela diz qual é qual:
//
//   AGORA ....... Pedidos em aberto, Agendadas, Em rota, Motoristas ativos.
//                 Ignoram o filtro de período de propósito: "em rota nos últimos
//                 7 dias" não quer dizer nada, e uma janela curta esconderia a
//                 viagem agendada para daqui a dez dias — que existe.
//   NO PERÍODO .. Entregues, Não realizadas, Taxa de sucesso e os gráficos.
//                 Estes são desfechos: só fazem sentido com um recorte.
//
// A TAXA DE SUCESSO mudou de base. Era entregue/(entregue+cancelada), que
// misturava cancelamento comercial (a venda caiu) com falha de entrega (o
// caminhão foi e voltou). Agora é entregue/(entregue+não realizado): os dois
// desfechos de VIAGEM. É a taxa que diz se a operação está errando na rua.
//
// Carregamos TODAS as entregas de uma vez (mesma query key do Quadro, para o
// painel abrir instantâneo depois dele) e recortamos o período no cliente. Não é
// preguiça: o saldo dos pedidos precisa de todas as entregas, sem recorte de
// data — uma viagem antiga fora da conta faria o pedido reaparecer na fila com
// saldo que ele não tem.

import React, { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Entrega, StatusEntrega } from '@pastobom/shared';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  LabelList,
} from 'recharts';
import {
  Package,
  CalendarClock,
  Truck,
  CheckCircle2,
  PackageX,
  TrendingUp,
  Users,
} from 'lucide-react';
import { api } from '../lib/api';
import { nomeProprio } from '../lib/format';
import { useEhCelular } from '../lib/tela';
import { STATUS_META, STATUS_HEX } from '../components/status';
import { StatCard } from '../components/StatCard';
import { IndicadoresServico } from '../components/IndicadoresServico';
import {
  agruparEntregasPorPedido,
  isoMenosDias,
  pedidosComSaldo,
} from '../lib/saldo-pedidos';

// Estilo compartilhado do tooltip dos gráficos (paleta "Campo Claro").
const TOOLTIP_CONTENT_STYLE: React.CSSProperties = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #CDD6C8',
  borderRadius: 12,
  color: '#191C1D',
  boxShadow: '0 18px 50px -16px rgba(20,58,41,0.32)',
};
const TOOLTIP_LABEL_STYLE: React.CSSProperties = { color: '#4A554A' };
const TOOLTIP_ITEM_STYLE: React.CSSProperties = { color: '#191C1D' };

// --- período ---------------------------------------------------------------

interface Periodo {
  chave: string;
  rotulo: string;
  /** null = sem corte ("Tudo"). */
  dias: number | null;
}

const PERIODOS: Periodo[] = [
  { chave: '7', rotulo: '7 dias', dias: 7 },
  { chave: '15', rotulo: '15 dias', dias: 15 },
  { chave: '30', rotulo: '30 dias', dias: 30 },
  { chave: 'ano', rotulo: 'Ano', dias: 365 },
  { chave: 'tudo', rotulo: 'Tudo', dias: null },
];

const PERIODO_PADRAO = '30';

/** Ordem das fatias da rosca — a mesma do fluxo da viagem. */
const ORDEM_STATUS: StatusEntrega[] = [
  'agendada',
  'em_rota',
  'entregue',
  'nao_realizado',
  'cancelada',
];

/**
 * Status que entram em "viagens por motorista", empilhados nesta ordem.
 * Cancelada fica de fora: viagem desfeita antes de sair não é trabalho do
 * motorista.
 */
const STATUS_POR_MOTORISTA = [
  'entregue',
  'nao_realizado',
  'em_rota',
  'agendada',
] as const satisfies readonly StatusEntrega[];

/**
 * As séries das barras: os status de viagem e, desde 06/11/2026, a RESERVA
 * concluída (0026) — o caminhão foi buscar adubo, foi à oficina: é trabalho do
 * motorista, mas não é entrega a cliente, então tem cor própria e não entra na
 * taxa de sucesso nem na rosca. Fica logo depois de "entregue" (trabalho feito);
 * "agendada" segue por último porque é onde vai o total da pilha.
 */
type ChaveSerie = (typeof STATUS_POR_MOTORISTA)[number] | 'reserva';

const SERIES_MOTORISTA: { chave: ChaveSerie; rotulo: string; cor: string }[] = [
  { chave: 'entregue', rotulo: STATUS_META.entregue.rotulo, cor: STATUS_HEX.entregue },
  { chave: 'reserva', rotulo: 'Reserva', cor: '#BDCB3B' },
  {
    chave: 'nao_realizado',
    rotulo: STATUS_META.nao_realizado.rotulo,
    cor: STATUS_HEX.nao_realizado,
  },
  { chave: 'em_rota', rotulo: STATUS_META.em_rota.rotulo, cor: STATUS_HEX.em_rota },
  { chave: 'agendada', rotulo: STATUS_META.agendada.rotulo, cor: STATUS_HEX.agendada },
];

type LinhaMotorista = { nome: string; total: number } & Record<ChaveSerie, number>;

// --- datas -----------------------------------------------------------------

/** Chave yyyy-mm-dd em horário LOCAL (sem deslocamento de fuso). */
function chaveLocal(d: Date): string {
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

/**
 * Extrai a chave yyyy-mm-dd de uma data, espelhando format.ts: data pura
 * (yyyy-mm-dd) é usada como-está (local); timestamp ISO é parseado e convertido
 * para a chave local.
 */
function chaveData(iso: string | null | undefined): string | null {
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return chaveLocal(d);
}

interface Bucket {
  chave: string;
  label: string;
  entregas: number;
}

/**
 * Série do gráfico, com a granularidade seguindo o período: dia até 30 dias,
 * mês daí em diante. Um ano em barras diárias são 365 espetos ilegíveis.
 *
 * A data usada é `dataEntregue ?? dataAgendada`: o dia em que a carga chegou é o
 * que interessa; a data agendada é só o fallback de quem foi migrado da Onda 1.
 */
function montarSerie(
  entregues: Entrega[],
  dias: number | null,
): { buckets: Bucket[]; porMes: boolean } {
  const hoje = new Date();
  const porMes = dias === null || dias > 30;
  const buckets: Bucket[] = [];

  if (!porMes) {
    const total = dias ?? 7;
    for (let i = total - 1; i >= 0; i--) {
      const d = new Date(hoje);
      d.setDate(hoje.getDate() - i);
      buckets.push({
        chave: chaveLocal(d),
        label: `${String(d.getDate()).padStart(2, '0')}/${String(
          d.getMonth() + 1,
        ).padStart(2, '0')}`,
        entregas: 0,
      });
    }
  } else {
    // "Ano" = 12 meses. "Tudo" começa na entrega mais antiga, com teto de 24
    // meses para o eixo não virar um borrão.
    let meses = 12;
    if (dias === null) {
      const chaves = entregues
        .map((e) => chaveData(e.dataEntregue ?? e.dataAgendada))
        .filter((c): c is string => c !== null);
      if (chaves.length > 0) {
        const maisAntiga = chaves.reduce((a, b) => (a < b ? a : b));
        const d = new Date(`${maisAntiga}T00:00:00`);
        const diff =
          (hoje.getFullYear() - d.getFullYear()) * 12 +
          (hoje.getMonth() - d.getMonth()) +
          1;
        meses = Math.min(24, Math.max(1, diff));
      } else {
        meses = 1;
      }
    }
    for (let i = meses - 1; i >= 0; i--) {
      const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      buckets.push({
        chave: `${d.getFullYear()}-${mm}`,
        label: `${mm}/${String(d.getFullYear()).slice(2)}`,
        entregas: 0,
      });
    }
  }

  const indice = new Map(buckets.map((b) => [b.chave, b]));
  for (const e of entregues) {
    const dia = chaveData(e.dataEntregue ?? e.dataAgendada);
    if (dia == null) continue;
    const bucket = indice.get(porMes ? dia.slice(0, 7) : dia);
    if (bucket) bucket.entregas += 1;
  }
  return { buckets, porMes };
}

// --- página ----------------------------------------------------------------

export function Dashboard(): React.ReactElement {
  const [periodoChave, setPeriodoChave] = useState(PERIODO_PADRAO);
  // O gráfico por motorista começa RECOLHIDO (pedido da Natália, 01/12/2026):
  // é consulta eventual, e aberto ele empurrava o resto do painel para baixo.
  const [verMotoristas, setVerMotoristas] = useState(false);
  const periodo =
    PERIODOS.find((p) => p.chave === periodoChave) ?? PERIODOS[2]!;

  // Mesmas query keys do Quadro: quem vem de lá encontra o painel já montado.
  const pedidosQuery = useQuery({
    queryKey: ['pedidos', {}],
    queryFn: ({ signal }) =>
      api.listarPedidos(['pendente', 'entregue', 'cancelada'], signal),
    refetchInterval: 60_000,
  });

  const entregasQuery = useQuery({
    queryKey: ['entregas'],
    queryFn: ({ signal }) => api.listarEntregas({}, signal),
    refetchInterval: 60_000,
  });

  const motoristasQuery = useQuery({
    queryKey: ['motoristas'],
    queryFn: ({ signal }) => api.listarMotoristas(signal),
  });

  const pedidos = useMemo(() => pedidosQuery.data ?? [], [pedidosQuery.data]);
  const entregas = useMemo(() => entregasQuery.data ?? [], [entregasQuery.data]);
  const motoristas = useMemo(
    () => motoristasQuery.data ?? [],
    [motoristasQuery.data],
  );

  // --- AGORA (ignora o filtro) ---------------------------------------------

  /** Pedidos que ainda têm o que entregar — a fila de trabalho da logística. */
  const emAberto = useMemo(
    () => pedidosComSaldo(pedidos, agruparEntregasPorPedido(entregas)).length,
    [pedidos, entregas],
  );

  const agendadas = useMemo(
    () => entregas.filter((e) => e.status === 'agendada').length,
    [entregas],
  );

  const emRota = useMemo(
    () => entregas.filter((e) => e.status === 'em_rota').length,
    [entregas],
  );

  /** Quem está com carga na rua neste momento. */
  const motoristasAtivos = useMemo(() => {
    const ids = new Set<string>();
    for (const e of entregas) {
      if (e.status === 'em_rota' && e.motoristaId) ids.add(e.motoristaId);
    }
    return ids.size;
  }, [entregas]);

  // --- NO PERÍODO ----------------------------------------------------------

  /**
   * O corte é só um piso (`>= corte`), nunca um teto: a viagem agendada para a
   * semana que vem tem de continuar aparecendo na rosca.
   */
  const entregasNoPeriodo = useMemo(() => {
    if (periodo.dias === null) return entregas;
    const corte = isoMenosDias(periodo.dias);
    return entregas.filter((e) => e.dataAgendada >= corte);
  }, [entregas, periodo.dias]);

  const entregues = useMemo(
    () => entregasNoPeriodo.filter((e) => e.status === 'entregue'),
    [entregasNoPeriodo],
  );

  // Reservas do período, para o gráfico por motorista. Acessório: se falhar,
  // o gráfico segue só com as entregas.
  const corteReservas =
    periodo.dias === null ? undefined : isoMenosDias(periodo.dias);
  const reservasQuery = useQuery({
    queryKey: ['reservas', 'dashboard', corteReservas ?? 'tudo'],
    queryFn: ({ signal }) => api.listarReservas({ de: corteReservas }, signal),
    refetchInterval: 60_000,
  });
  const reservasNoPeriodo = useMemo(
    () => reservasQuery.data ?? [],
    [reservasQuery.data],
  );

  // O card do RESTANTE RECUSADO (encerraSaldo, 0025) não é viagem que falhou: é
  // a metade que o cliente não quis de uma entrega que aconteceu. Contá-lo aqui
  // faria cada entrega parcial com recusa aparecer como "1 entregue + 1 falha"
  // e derrubaria a taxa de sucesso por uma viagem que deu certo.
  const naoRealizadas = useMemo(
    () =>
      entregasNoPeriodo.filter(
        (e) => e.status === 'nao_realizado' && !e.encerraSaldo,
      ).length,
    [entregasNoPeriodo],
  );

  const baseTaxa = entregues.length + naoRealizadas;
  const taxaSucesso =
    baseTaxa === 0 ? 0 : Math.round((entregues.length / baseTaxa) * 100);

  const { buckets: serie, porMes } = useMemo(
    () => montarSerie(entregues, periodo.dias),
    [entregues, periodo.dias],
  );

  /** Distribuição das viagens do período por status (omite os zerados). */
  const distribuicao = useMemo(() => {
    const contagem: Record<StatusEntrega, number> = {
      agendada: 0,
      em_rota: 0,
      entregue: 0,
      nao_realizado: 0,
      cancelada: 0,
    };
    // Sem o card do restante recusado, pelo mesmo motivo de `naoRealizadas`:
    // ele não é uma viagem.
    for (const e of entregasNoPeriodo) {
      if (!e.encerraSaldo) contagem[e.status] += 1;
    }
    return ORDEM_STATUS.map((s) => ({
      status: s,
      nome: STATUS_META[s].rotulo,
      valor: contagem[s],
    })).filter((d) => d.valor > 0);
  }, [entregasNoPeriodo]);

  /**
   * Viagens do período por motorista, abertas por status, do que mais viajou
   * para o que menos. Viagem sem motorista atribuído não entra nas barras —
   * só no contador do rodapé do card, para não sumir em silêncio.
   */
  const { porMotorista, semMotorista } = useMemo(() => {
    const linhas = new Map<string, LinhaMotorista>();
    const linhaDe = (motoristaId: string, nome: string | null) => {
      let linha = linhas.get(motoristaId);
      if (!linha) {
        linha = {
          nome: nome ? nomeProprio(nome) : 'Sem nome',
          total: 0,
          entregue: 0,
          reserva: 0,
          nao_realizado: 0,
          em_rota: 0,
          agendada: 0,
        };
        linhas.set(motoristaId, linha);
      }
      return linha;
    };

    let semMotorista = 0;
    for (const e of entregasNoPeriodo) {
      if (e.encerraSaldo || e.status === 'cancelada') continue;
      if (!e.motoristaId) {
        semMotorista += 1;
        continue;
      }
      const linha = linhaDe(e.motoristaId, e.motoristaNome);
      linha[e.status] += 1;
      linha.total += 1;
    }
    // Só a reserva CONCLUÍDA conta: a agendada ainda não é trabalho feito.
    for (const r of reservasNoPeriodo) {
      if (!r.concluidaEm || !r.motoristaId) continue;
      const linha = linhaDe(r.motoristaId, r.motoristaNome);
      linha.reserva += 1;
      linha.total += 1;
    }
    return {
      porMotorista: [...linhas.values()].sort(
        (a, b) => b.total - a.total || a.nome.localeCompare(b.nome),
      ),
      semMotorista,
    };
  }, [entregasNoPeriodo, reservasNoPeriodo]);

  /**
   * Largura da coluna de nomes pelo nome mais longo (~6,8px por caractere a
   * 12px). Com largura fixa, o nome comprido era cortado na borda esquerda do
   * card. O teto evita que um nome enorme esprema as barras; acima dele o
   * Recharts quebra o nome em duas linhas.
   */
  // No celular a coluna de nomes espremia as barras: lá vai só o primeiro
  // nome. O tooltip continua com o nome inteiro.
  const celular = useEhCelular();
  const rotuloMotorista = useCallback(
    (nome: string) => (celular ? (nome.split(' ')[0] ?? nome) : nome),
    [celular],
  );

  const larguraNomes = useMemo(() => {
    const maior = porMotorista.reduce(
      (m, l) => Math.max(m, rotuloMotorista(l.nome).length),
      0,
    );
    return Math.min(200, Math.max(90, Math.ceil(maior * 6.8) + 12));
  }, [porMotorista, rotuloMotorista]);

  // --- estados de carga ----------------------------------------------------

  // Motoristas é acessório (o papel do usuário pode não ter leitura do
  // cadastro) e degrada para "—"; pedidos e entregas são o painel.
  const semMotoristas = motoristasQuery.isError;
  const carregando = pedidosQuery.isLoading || entregasQuery.isLoading;
  const falhou = pedidosQuery.isError || entregasQuery.isError;

  if (carregando) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-tinta-suave">
        Carregando indicadores…
      </div>
    );
  }

  if (falhou) {
    const err = pedidosQuery.error ?? entregasQuery.error;
    const msg =
      err instanceof Error ? err.message : 'Não foi possível carregar o painel.';
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-tinta-suave">
        <p>{msg}</p>
        <button
          type="button"
          onClick={() => {
            void pedidosQuery.refetch();
            void entregasQuery.refetch();
            void motoristasQuery.refetch();
          }}
          className="rounded-lg border border-linha bg-papel px-3 py-1.5 text-xs font-semibold text-tinta-suave hover:border-mata/30 hover:text-mata"
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  if (pedidos.length === 0 && entregas.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-pedra">
        Nenhum pedido ou entrega encontrado.
      </div>
    );
  }

  const rotuloPeriodo =
    periodo.dias === null ? 'desde o início' : `últimos ${periodo.rotulo}`;

  return (
    <div className="scroll-suave h-full overflow-y-auto">
      <div className="animate-sobe w-full space-y-6 p-4 sm:p-6 lg:p-8">
        {/* --- AGORA --------------------------------------------------- */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-pedra">
            Agora
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Pedidos em aberto"
              value={emAberto}
              sub="Com saldo a entregar"
              icon={Package}
              accent="pedra"
            />
            <StatCard
              label="Agendadas"
              value={agendadas}
              sub="Viagens marcadas"
              icon={CalendarClock}
              accent="folha"
            />
            <StatCard
              label="Em rota"
              value={emRota}
              sub="Carga na rua"
              icon={Truck}
              accent="trigo"
            />
            <StatCard
              label="Motoristas ativos"
              value={semMotoristas ? '—' : motoristasAtivos}
              sub={
                semMotoristas
                  ? 'Cadastro indisponível'
                  : `${motoristas.length} cadastrados`
              }
              icon={Users}
              accent="mata"
            />
          </div>
        </section>

        {/* --- NO PERÍODO ---------------------------------------------- */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-pedra">
              No período
            </h2>
            <div
              role="group"
              aria-label="Período dos indicadores"
              className="flex flex-wrap gap-1.5"
            >
              {PERIODOS.map((p) => {
                const ativo = p.chave === periodo.chave;
                return (
                  <button
                    key={p.chave}
                    type="button"
                    aria-pressed={ativo}
                    onClick={() => setPeriodoChave(p.chave)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      ativo
                        ? 'bg-mata text-creme-50'
                        : 'border border-linha bg-papel text-tinta-suave hover:border-mata/30 hover:text-mata'
                    }`}
                  >
                    {p.rotulo}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <StatCard
              label="Entregues"
              value={entregues.length}
              sub={rotuloPeriodo}
              icon={CheckCircle2}
              accent="mata"
            />
            {/* O caminhão foi e a entrega não aconteceu: precisa saltar aos
                olhos da logística. O acento fica em "terra" porque o StatCard
                ainda não expõe o vermelho "brasa" da paleta. */}
            <StatCard
              label="Não realizadas"
              value={naoRealizadas}
              sub="Viagens que falharam na rua"
              icon={PackageX}
              accent="terra"
            />
            <StatCard
              label="Taxa de sucesso"
              value={baseTaxa === 0 ? '—' : `${taxaSucesso}%`}
              sub={
                baseTaxa === 0
                  ? 'Nenhuma viagem encerrada no período'
                  : `${entregues.length} de ${baseTaxa} viagens encerradas`
              }
              icon={TrendingUp}
              accent="folha"
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <section className="font-sans rounded-xl2 border border-linha bg-papel p-4 shadow-carta sm:p-5 lg:col-span-2">
              <h3 className="font-display text-base font-semibold text-mata-escuro">
                Entregas concluídas por {porMes ? 'mês' : 'dia'}
              </h3>
              <p className="mt-0.5 text-xs text-pedra">{rotuloPeriodo}</p>
              <div className="mt-4 h-80 lg:h-96">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={serie}
                    margin={{ top: 8, right: 16, left: 0, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient
                        id="gradEntregas"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="0%"
                          stopColor="#3A7D2E"
                          stopOpacity={0.35}
                        />
                        <stop
                          offset="100%"
                          stopColor="#3A7D2E"
                          stopOpacity={0}
                        />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      stroke="#CDD6C8"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      stroke="#6B7568"
                      tick={{ fill: '#4A554A', fontSize: 12 }}
                      tickLine={false}
                      axisLine={{ stroke: '#CDD6C8' }}
                      interval="preserveStartEnd"
                      minTickGap={16}
                    />
                    <YAxis
                      allowDecimals={false}
                      stroke="#6B7568"
                      tick={{ fill: '#4A554A', fontSize: 12 }}
                      tickLine={false}
                      axisLine={false}
                      width={36}
                    />
                    <Tooltip
                      contentStyle={TOOLTIP_CONTENT_STYLE}
                      labelStyle={TOOLTIP_LABEL_STYLE}
                      itemStyle={TOOLTIP_ITEM_STYLE}
                      cursor={{ stroke: '#6B7568', strokeWidth: 1 }}
                    />
                    <Area
                      type="monotone"
                      dataKey="entregas"
                      name="Entregas"
                      stroke="#1C4416"
                      strokeWidth={2}
                      fill="url(#gradEntregas)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="font-sans rounded-xl2 border border-linha bg-papel p-4 shadow-carta sm:p-5">
              <h3 className="font-display text-base font-semibold text-mata-escuro">
                Status das viagens
              </h3>
              <p className="mt-0.5 text-xs text-pedra">{rotuloPeriodo}</p>
              <div className="mt-4 h-80 lg:h-96">
                {distribuicao.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-sm text-pedra">
                    Nenhuma viagem no período.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={distribuicao}
                        dataKey="valor"
                        nameKey="nome"
                        innerRadius="58%"
                        outerRadius="85%"
                        paddingAngle={2}
                        stroke="#FFFFFF"
                        strokeWidth={2}
                      >
                        {distribuicao.map((d) => (
                          <Cell key={d.status} fill={STATUS_HEX[d.status]} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={TOOLTIP_CONTENT_STYLE}
                        labelStyle={TOOLTIP_LABEL_STYLE}
                        itemStyle={TOOLTIP_ITEM_STYLE}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>
            </section>
          </div>

          <section className="font-sans rounded-xl2 border border-linha bg-papel p-4 shadow-carta sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-mata-escuro">
                  Viagens por motorista
                </h3>
                <p className="mt-0.5 text-xs text-pedra">
                  {rotuloPeriodo} · sem as canceladas
                </p>
              </div>
              <button
                type="button"
                aria-expanded={verMotoristas}
                onClick={() => setVerMotoristas((v) => !v)}
                className="rounded-lg border border-linha bg-papel px-3 py-1.5 text-xs font-semibold text-tinta-suave transition hover:border-mata/30 hover:text-mata"
              >
                {verMotoristas ? 'Esconder' : 'Mostrar gráfico'}
              </button>
            </div>
            {verMotoristas && (
            <>
            <div className="mt-3 flex flex-wrap justify-end">
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-tinta-suave">
                {SERIES_MOTORISTA.map((s) => (
                  <li key={s.chave} className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-sm"
                      style={{ backgroundColor: s.cor }}
                    />
                    {s.rotulo}
                  </li>
                ))}
              </ul>
            </div>
            {porMotorista.length === 0 ? (
              <div className="flex h-40 items-center justify-center text-sm text-pedra">
                Nenhuma viagem com motorista no período.
              </div>
            ) : (
              <div
                className="mt-4"
                style={{ height: Math.max(160, porMotorista.length * 44 + 32) }}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={porMotorista}
                    layout="vertical"
                    margin={{ top: 0, right: 40, left: 0, bottom: 0 }}
                    barCategoryGap={10}
                  >
                    <CartesianGrid
                      stroke="#CDD6C8"
                      strokeDasharray="3 3"
                      horizontal={false}
                    />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tick={{ fill: '#4A554A', fontSize: 12 }}
                      tickLine={false}
                      axisLine={{ stroke: '#CDD6C8' }}
                    />
                    <YAxis
                      type="category"
                      dataKey="nome"
                      width={larguraNomes}
                      tickFormatter={rotuloMotorista}
                      tick={{ fill: '#191C1D', fontSize: 12, fontWeight: 600 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      contentStyle={TOOLTIP_CONTENT_STYLE}
                      labelStyle={TOOLTIP_LABEL_STYLE}
                      itemStyle={TOOLTIP_ITEM_STYLE}
                      cursor={{ fill: '#F1F5EF' }}
                    />
                    {SERIES_MOTORISTA.map((s, i) => (
                      <Bar
                        key={s.chave}
                        dataKey={s.chave}
                        name={s.rotulo}
                        stackId="viagens"
                        fill={s.cor}
                        radius={
                          i === SERIES_MOTORISTA.length - 1
                            ? [0, 6, 6, 0]
                            : 0
                        }
                      >
                        {/* Total no fim da pilha: vai no último segmento, que
                            termina onde a barra termina mesmo quando vale 0. */}
                        {i === SERIES_MOTORISTA.length - 1 && (
                          <LabelList
                            dataKey="total"
                            position="right"
                            fill="#191C1D"
                            fontSize={12}
                            fontWeight={700}
                          />
                        )}
                      </Bar>
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            {semMotorista > 0 && (
              <p className="mt-2 text-xs text-pedra">
                {semMotorista === 1
                  ? '1 viagem ainda sem motorista atribuído.'
                  : `${semMotorista} viagens ainda sem motorista atribuído.`}
              </p>
            )}
            </>
            )}
          </section>
        </section>

        {/* --- SERVIÇO AO CLIENTE (OTIF e tempo de atendimento, 0028) -------- */}
        <IndicadoresServico
          entregas={entregas}
          corte={periodo.dias === null ? null : isoMenosDias(periodo.dias)}
          rotuloPeriodo={rotuloPeriodo}
        />
      </div>
    </div>
  );
}
