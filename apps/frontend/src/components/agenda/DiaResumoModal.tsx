// Janela do DIA aberta a partir da visão Mês (Natália, 01/12/2026: "quando
// clicar no dia, uma nova janela acima da agenda com os pedidos dos clientes
// e o que foi entregue. Não jogue na visão Dia").
//
// Busca o dia nas DUAS situações (agendadas e entregues), independente do
// filtro da tela: a pergunta aqui é "o que aconteceu neste dia", inteiro.
// Clicar numa viagem abre o detalhe de sempre, por cima desta janela.

import React, { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarClock,
  CheckCircle2,
  MapPin,
  Truck,
  User,
  X,
} from 'lucide-react';
import type {
  AgendaEntrega,
  AgendaReserva,
  AgendaResposta,
  PeriodoEntrega,
} from '@pastobom/shared';
import { api } from '../../lib/api';
import { formatarData } from '../../lib/format';
import { STATUS_ENTREGA_META } from '../status';
import { TagPedido } from '../TagPedido';

export interface DiaResumoModalProps {
  data: string;
  onFechar: () => void;
  onAbrirEntrega: (entregaId: string) => void;
  /** Detalhe de uma viagem aberto por cima: o Esc é dele, não desta janela. */
  pausado?: boolean;
}

const PERIODOS: { chave: PeriodoEntrega; rotulo: string }[] = [
  { chave: 'manha', rotulo: 'Manhã' },
  { chave: 'tarde', rotulo: 'Tarde' },
];

function doPeriodo(r: AgendaResposta | undefined, periodo: PeriodoEntrega) {
  const slot = r?.slots.find((s) => s.periodo === periodo);
  return { entregas: slot?.entregas ?? [], reservas: slot?.reservas ?? [] };
}

function LinhaViagem({
  e,
  onAbrir,
}: {
  e: AgendaEntrega;
  onAbrir: (id: string) => void;
}): React.ReactElement {
  const meta = STATUS_ENTREGA_META[e.status];
  const local = [e.bairro, e.cidade].filter((p) => p && p.trim()).join(' · ');
  return (
    <button
      type="button"
      onClick={() => onAbrir(e.entregaId)}
      className={`block w-full rounded-xl border p-3 text-left transition hover:-translate-y-0.5 hover:shadow-flutua focus:outline-none focus-visible:ring-2 focus-visible:ring-folha ${
        e.reagendada
          ? 'border-laranja/60 bg-laranja-claro'
          : 'border-linha bg-papel'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 font-display text-sm font-semibold text-tinta">
          <span className="block truncate">{e.clienteNome || 'Cliente'}</span>
        </p>
        <TagPedido numero={e.orixNumero} parcial={e.pedidoParcial} />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-tinta-suave">
        <span className="flex items-center gap-1">
          <User className="h-3.5 w-3.5 text-pedra" aria-hidden="true" />
          {e.motoristaNome || 'Sem motorista'}
        </span>
        <span className="flex items-center gap-1">
          <Truck className="h-3.5 w-3.5 text-pedra" aria-hidden="true" />
          {e.caminhaoNome || '—'}
        </span>
        <span className="flex min-w-0 items-center gap-1">
          <MapPin className="h-3.5 w-3.5 text-pedra" aria-hidden="true" />
          <span className="truncate">{local || '—'}</span>
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
        <span className={`rounded-full px-2.5 py-0.5 font-bold ${meta.badge}`}>
          {meta.rotulo}
        </span>
        {e.status === 'entregue' && e.dataEntregaReal && (
          <span className="flex items-center gap-1 font-semibold text-mata">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Entregue em {formatarData(e.dataEntregaReal)}
          </span>
        )}
        {e.reagendada && (
          <span className="flex items-center gap-1 font-semibold text-laranja-escuro">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            Reagendada
            {e.motivoReagendamento ? ` — ${e.motivoReagendamento}` : ''}
          </span>
        )}
      </div>
    </button>
  );
}

function LinhaReserva({ r }: { r: AgendaReserva }): React.ReactElement {
  return (
    <div className="rounded-xl border border-dashed border-mata/60 bg-creme-50 p-3 text-xs text-tinta-suave">
      <p className="flex items-center gap-1.5 font-semibold text-mata-escuro">
        <Truck className="h-3.5 w-3.5" aria-hidden="true" />
        Reserva de caminhão: {r.servico}
        {r.viagemNumero != null && ` · ${r.viagemNumero}ª viagem`}
        {r.concluidaEm && (
          <span className="font-normal text-mata"> · concluída</span>
        )}
      </p>
      <p className="mt-0.5">
        {r.caminhaoNome || '—'} · {r.motoristaNome || 'Sem motorista'}
        {r.cidade ? ` · ${r.cidade}` : ''}
      </p>
    </div>
  );
}

export function DiaResumoModal({
  data,
  onFechar,
  onAbrirEntrega,
  pausado = false,
}: DiaResumoModalProps): React.ReactElement {
  const agendadas = useQuery({
    queryKey: ['agenda', data, data, 'agendadas'],
    queryFn: ({ signal }) => api.agenda(data, data, signal, 'agendadas'),
  });
  const entregues = useQuery({
    queryKey: ['agenda', data, data, 'entregues'],
    queryFn: ({ signal }) => api.agenda(data, data, signal, 'entregues'),
  });

  useEffect(() => {
    function aoTeclar(ev: KeyboardEvent) {
      if (ev.key === 'Escape' && !pausado) onFechar();
    }
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [onFechar, pausado]);

  const carregando = agendadas.isLoading || entregues.isLoading;
  const erro = agendadas.isError || entregues.isError;

  const canceladas = (agendadas.data?.canceladas ?? []).reduce(
    (s, c) => s + c.total,
    0,
  );
  let totalViagens = 0;
  let totalEntregues = 0;

  const blocos = PERIODOS.map(({ chave, rotulo }) => {
    const a = doPeriodo(agendadas.data, chave);
    const en = doPeriodo(entregues.data, chave);
    const viagens = [...a.entregas, ...en.entregas];
    const reservas = [...a.reservas, ...en.reservas];
    totalViagens += viagens.length;
    totalEntregues += en.entregas.length;
    const cancelPeriodo =
      agendadas.data?.canceladas.find((c) => c.periodo === chave)?.total ?? 0;
    return { chave, rotulo, viagens, reservas, cancelPeriodo };
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-mata-escuro/30 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Viagens de ${formatarData(data)}`}
      onMouseDown={(ev) => {
        if (ev.target === ev.currentTarget) onFechar();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl animate-sobe flex-col rounded-xl2 bg-papel shadow-flutua">
        <div className="flex items-start justify-between gap-3 border-b border-linha p-5">
          <div>
            <h2 className="font-display text-lg font-semibold text-mata-escuro">
              {formatarData(data)}
            </h2>
            {!carregando && !erro && (
              <p className="mt-0.5 text-sm text-tinta-suave">
                {totalViagens === 1 ? '1 viagem' : `${totalViagens} viagens`} ·{' '}
                {totalEntregues === 1
                  ? '1 entregue'
                  : `${totalEntregues} entregues`}
                {canceladas > 0 &&
                  ` · ${canceladas === 1 ? '1 cancelada' : `${canceladas} canceladas`}`}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onFechar}
            aria-label="Fechar"
            className="rounded-lg p-1 text-tinta-suave hover:bg-creme-50"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto p-5">
          {carregando ? (
            <p className="text-sm text-tinta-suave">Carregando o dia…</p>
          ) : erro ? (
            <p className="text-sm text-terra-escuro">
              Não foi possível carregar este dia.
            </p>
          ) : totalViagens === 0 &&
            canceladas === 0 &&
            blocos.every((b) => b.reservas.length === 0) ? (
            <p className="text-sm text-tinta-suave">
              Nenhuma viagem neste dia.
            </p>
          ) : (
            blocos.map((b) =>
              b.viagens.length === 0 &&
              b.reservas.length === 0 &&
              b.cancelPeriodo === 0 ? null : (
                <section key={b.chave}>
                  <h3 className="mb-2 flex items-baseline justify-between text-xs font-bold uppercase tracking-wide text-tinta-suave">
                    <span>{b.rotulo}</span>
                    <span className="font-semibold normal-case tracking-normal">
                      {b.viagens.length === 1
                        ? '1 viagem'
                        : `${b.viagens.length} viagens`}
                      {b.cancelPeriodo > 0 &&
                        ` · ${b.cancelPeriodo === 1 ? '1 cancelada' : `${b.cancelPeriodo} canceladas`}`}
                    </span>
                  </h3>
                  <div className="space-y-2">
                    {b.viagens.map((e) => (
                      <LinhaViagem
                        key={e.entregaId}
                        e={e}
                        onAbrir={onAbrirEntrega}
                      />
                    ))}
                    {b.reservas.map((r) => (
                      <LinhaReserva key={r.reservaId} r={r} />
                    ))}
                  </div>
                </section>
              ),
            )
          )}
        </div>
      </div>
    </div>
  );
}
