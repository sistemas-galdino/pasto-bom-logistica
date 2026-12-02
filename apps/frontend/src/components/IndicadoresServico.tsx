// Bloco "Serviço ao cliente" do Dashboard: OTIF e tempo de atendimento.
// A conta mora em lib/otif.ts; aqui é só a apresentação.

import React, { useMemo } from 'react';
import type { Entrega } from '@pastobom/shared';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  Cell,
  LabelList,
} from 'recharts';
import { Target, Clock3, PackageCheck, Timer } from 'lucide-react';

import { StatCard } from './StatCard';
import {
  META_OTIF,
  otifPorMes,
  resumirOtif,
  tempoAtendimento
} from '../lib/otif';

interface Props {
  /** Todas as entregas (o recorte é feito aqui, pela data combinada). */
  entregas: Entrega[];
  /** Piso yyyy-mm-dd do período; null = desde o início. */
  corte: string | null;
  rotuloPeriodo: string;
}

const TOOLTIP_CONTENT_STYLE: React.CSSProperties = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #CDD6C8',
  borderRadius: 12,
  color: '#191C1D',
  boxShadow: '0 18px 50px -16px rgba(20,58,41,0.32)',
};

function fmtPct(v: number | null): string {
  return v === null ? '—' : `${String(v).replace('.', ',')}%`;
}

function fmtDias(v: number | null): string {
  if (v === null) return '—';
  const n = String(v).replace('.', ',');
  return v === 1 ? '1 dia' : `${n} dias`;
}

export function IndicadoresServico({ entregas, corte, rotuloPeriodo }: Props): React.ReactElement {
  const hoje = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  // Recorte pela data COMBINADA: "o que prometemos no período".
  const doPeriodo = useMemo(
    () =>
      entregas.filter((e) => {
        const prometida = e.dataPrometida || e.dataAgendada;
        return (corte === null || prometida >= corte) && prometida <= hoje;
      }),
    [entregas, corte, hoje],
  );

  const resumo = useMemo(() => resumirOtif(doPeriodo), [doPeriodo]);
  const porMes = useMemo(() => otifPorMes(entregas, 6), [entregas]);
  const tempo = useMemo(() => tempoAtendimento(doPeriodo), [doPeriodo]);

  const abaixoDaMeta = resumo.pctOtif !== null && resumo.pctOtif < META_OTIF;

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-xs font-semibold uppercase tracking-wider text-pedra">
          Serviço ao cliente
        </h2>
        <p className="mt-0.5 text-xs text-pedra">
          Viagens com data combinada {rotuloPeriodo} · entregues e não realizadas
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="OTIF"
          value={fmtPct(resumo.pctOtif)}
          sub={
            resumo.base === 0
              ? 'Nenhuma viagem encerrada no período'
              : `${resumo.otif} de ${resumo.base} no prazo e completas · meta ${META_OTIF}%`
          }
          icon={Target}
          accent={abaixoDaMeta ? 'terra' : 'mata'}
        />
        <StatCard
          label="No prazo"
          value={fmtPct(resumo.pctNoPrazo)}
          sub={`${resumo.noPrazo} entregues até a data combinada`}
          icon={Clock3}
          accent="folha"
        />
        <StatCard
          label="Completas"
          value={fmtPct(resumo.pctCompletas)}
          sub={`${resumo.completas} receberam tudo o que saiu`}
          icon={PackageCheck}
          accent="folha"
        />
        <StatCard
          label="Tempo de atendimento"
          value={fmtDias(tempo.medianaNossa)}
          sub={
            tempo.base === 0
              ? 'Nenhuma entrega no período'
              : `Mediana do pedido à entrega · ${tempo.base - tempo.baseNossa} com data pedida pelo cliente fora`
          }
          icon={Timer}
          accent="trigo"
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="font-sans rounded-xl2 border border-linha bg-papel p-4 shadow-carta sm:p-5 lg:col-span-2">
          <h3 className="font-display text-base font-semibold text-mata-escuro">OTIF por mês</h3>
          <p className="mt-0.5 text-xs text-pedra">
            Últimos 6 meses, pela data combinada · linha tracejada = meta de {META_OTIF}%
          </p>
          <div className="mt-4 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={porMes} margin={{ top: 20, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#CDD6C8" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#4A554A', fontSize: 12 }}
                  tickLine={false}
                  axisLine={{ stroke: '#CDD6C8' }}
                />
                <YAxis
                  domain={[0, 100]}
                  tickFormatter={(v: number) => `${v}%`}
                  tick={{ fill: '#4A554A', fontSize: 12 }}
                  tickLine={false}
                  axisLine={false}
                  width={44}
                />
                <Tooltip
                  contentStyle={TOOLTIP_CONTENT_STYLE}
                  cursor={{ fill: '#F1F5EF' }}
                  formatter={(v, _n, item) => [
                    v === null || v === undefined
                      ? 'sem viagens'
                      : `${String(v).replace('.', ',')}% de ${(item.payload as { base: number }).base} viagens`,
                    'OTIF',
                  ]}
                />
                <ReferenceLine y={META_OTIF} stroke="#B8860B" strokeDasharray="6 4" />
                <Bar dataKey="otif" name="OTIF" radius={[6, 6, 0, 0]} maxBarSize={56}>
                  {porMes.map((m) => (
                    <Cell
                      key={m.chave}
                      fill={m.otif !== null && m.otif < META_OTIF ? '#C9853A' : '#3A7D2E'}
                    />
                  ))}
                  <LabelList
                    dataKey="otif"
                    position="top"
                    formatter={(v: number | null) => (v === null ? '' : `${Math.round(v)}%`)}
                    fill="#191C1D"
                    fontSize={12}
                    fontWeight={700}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="font-sans rounded-xl2 border border-linha bg-papel p-4 shadow-carta sm:p-5">
          <h3 className="font-display text-base font-semibold text-mata-escuro">
            Tempo de atendimento
          </h3>
          <p className="mt-0.5 text-xs text-pedra">Medianas, {rotuloPeriodo}</p>
          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex items-baseline justify-between gap-3 border-b border-linha pb-2">
              <dt className="text-tinta-suave">Pedido aberto → agendado</dt>
              <dd className="font-display font-semibold text-tinta">{fmtDias(tempo.medianaAteAgendar)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-b border-linha pb-2">
              <dt className="text-tinta-suave">Agendado → entregue</dt>
              <dd className="font-display font-semibold text-tinta">
                {fmtDias(tempo.medianaAgendarAteEntregar)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-b border-linha pb-2">
              <dt className="text-tinta-suave">Pedido → entregue (todas)</dt>
              <dd className="font-display font-semibold text-tinta">{fmtDias(tempo.medianaTotal)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-b border-linha pb-2">
              <dt className="font-semibold text-tinta">Pedido → entregue (por nossa conta)</dt>
              <dd className="font-display font-bold text-mata">{fmtDias(tempo.medianaNossa)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-tinta-suave">Acima de 30 dias (por nossa conta)</dt>
              <dd className="font-display font-semibold text-tinta">{tempo.acima30Nossa}</dd>
            </div>
          </dl>
          <p className="mt-4 text-[11px] text-pedra">
            "Por nossa conta" tira as viagens em que o cliente escolheu a data (marcado no
            agendamento, ou reagendado a pedido dele).
          </p>
        </section>
      </div>

    </section>
  );
}
