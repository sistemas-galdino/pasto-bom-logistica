// A barra de navegação da agenda: ‹ Hoje ›, o título do período, a contagem de
// entregas e os seletores Mês / Semana / Dia.
//
// Não guarda estado NENHUM de propósito: visão e âncora continuam na página, e
// aqui chegam prontos (título já formatado, total já somado) com os callbacks
// para mexer neles. É o que deixa a tela de Rota montar a mesma barra sobre a
// sua própria navegação sem herdar o estado da tela de Agenda.

import React from 'react';
import { ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { useEhCelular } from '../../lib/tela';
import { Legenda } from './Legenda';
import type { Visao } from './slots';

/** Agendadas (padrão) ou Entregues — Natália, 01/12/2026. */
export type SituacaoAgenda = 'agendadas' | 'entregues';

export interface NavegadorPeriodoProps {
  visao: Visao;
  /** Título já formatado do período (a formatação é da montagem da página). */
  titulo: string;
  totalEntregas: number;
  /** Reservas do período. Contadas à parte: reserva não é entrega. */
  totalReservas: number;
  /** Mostra o "atualizando…" ao lado da contagem. */
  atualizando: boolean;
  onNavegar: (passo: -1 | 1) => void;
  onHoje: () => void;
  onVisao: (visao: Visao) => void;
  /**
   * Filtro Agendadas / Entregues. Opcional: a tela de Rota não tem. Fica junto
   * de Mês/Semana/Dia porque ela pediu "todos os filtros do mesmo lado".
   */
  situacao?: SituacaoAgenda;
  onSituacao?: (s: SituacaoAgenda) => void;
}

export function NavegadorPeriodo({
  visao,
  titulo,
  totalEntregas,
  totalReservas,
  atualizando,
  onNavegar,
  onHoje,
  onVisao,
  situacao,
  onSituacao,
}: NavegadorPeriodoProps): React.ReactElement {
  const celular = useEhCelular();
  const [verLegenda, setVerLegenda] = React.useState(false);

  // CELULAR (Natália, 02/12/2026: "achei confusa a visualização"): duas
  // linhas fixas — navegação e contagem em cima, os filtros como dois botões
  // segmentados embaixo. A legenda de cores sai do topo e vai para o ⓘ.
  if (celular) {
    const seg = (ativo: boolean) =>
      `flex-1 rounded-md px-2 py-2 text-sm font-semibold transition ${
        ativo ? 'bg-mata text-creme-50 shadow-sm' : 'text-tinta-suave'
      }`;
    const navBtn =
      'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-linha bg-papel text-tinta-suave';
    return (
      <div className="space-y-2 border-b border-linha bg-creme-50/90 px-3 py-2.5 backdrop-blur">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavegar(-1)}
            aria-label="Período anterior"
            className={navBtn}
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="truncate font-display text-base font-semibold text-mata-escuro">
              {titulo}
            </p>
            <p className="truncate text-xs text-tinta-suave">
              {totalEntregas === 1 ? '1 entrega' : `${totalEntregas} entregas`}
              {totalReservas > 0 &&
                ` · ${totalReservas === 1 ? '1 reserva' : `${totalReservas} reservas`}`}
              {atualizando && ' · atualizando…'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavegar(1)}
            aria-label="Próximo período"
            className={navBtn}
          >
            <ChevronRight className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={onHoje}
            className="h-10 shrink-0 rounded-lg border border-linha bg-papel px-3 text-sm font-semibold text-tinta-suave"
          >
            Hoje
          </button>
          <button
            type="button"
            onClick={() => setVerLegenda((v) => !v)}
            aria-label="Legenda de cores"
            aria-pressed={verLegenda}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border ${
              verLegenda
                ? 'border-mata bg-folha-claro text-mata'
                : 'border-linha bg-papel text-tinta-suave'
            }`}
          >
            <Info className="h-5 w-5" />
          </button>
        </div>
        <div className="flex gap-2">
          <div
            className="flex flex-1 rounded-lg border border-linha bg-papel p-0.5"
            role="group"
            aria-label="Visão"
          >
            {(['dia', 'semana', 'mes'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={visao === v}
                onClick={() => onVisao(v)}
                className={seg(visao === v)}
              >
                {v === 'dia' ? 'Dia' : v === 'semana' ? 'Semana' : 'Mês'}
              </button>
            ))}
          </div>
          {situacao && onSituacao && (
            <div
              className="flex flex-1 rounded-lg border border-linha bg-papel p-0.5"
              role="group"
              aria-label="Situação"
            >
              <button
                type="button"
                aria-pressed={situacao === 'agendadas'}
                onClick={() => onSituacao('agendadas')}
                className={seg(situacao === 'agendadas')}
              >
                Agendadas
              </button>
              <button
                type="button"
                aria-pressed={situacao === 'entregues'}
                onClick={() => onSituacao('entregues')}
                className={seg(situacao === 'entregues')}
              >
                Entregues
              </button>
            </div>
          )}
        </div>
        {verLegenda && (
          <div className="rounded-lg border border-linha bg-papel px-3 py-2">
            <Legenda />
          </div>
        )}
      </div>
    );
  }

  const abaCls = (ativo: boolean) =>
    `rounded-lg px-3 py-1.5 text-xs lg:text-[11px] font-semibold transition ${
      ativo
        ? 'bg-mata text-creme-50 shadow-sm'
        : 'border border-linha bg-papel text-tinta-suave hover:border-mata/30 hover:text-mata'
    }`;

  const navCls =
    'flex h-8 w-8 items-center justify-center rounded-lg border border-linha bg-papel text-tinta-suave transition hover:border-mata/30 hover:text-mata';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-linha bg-creme-50/70 px-4 py-2.5 backdrop-blur sm:px-6">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onNavegar(-1)}
            aria-label="Período anterior"
            className={navCls}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onHoje}
            className="rounded-lg border border-linha bg-papel px-3 py-1.5 text-xs lg:text-[11px] font-semibold text-tinta-suave transition hover:border-mata/30 hover:text-mata"
          >
            Hoje
          </button>
          <button
            type="button"
            onClick={() => onNavegar(1)}
            aria-label="Próximo período"
            className={navCls}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-baseline gap-2 text-sm">
          <h2 className="font-display text-base font-semibold text-mata-escuro">
            {titulo}
          </h2>
          <span className="text-pedra">·</span>
          <span className="text-tinta-suave">
            {totalEntregas === 1 ? '1 entrega' : `${totalEntregas} entregas`}
            {totalReservas > 0 &&
              ` · ${
                totalReservas === 1 ? '1 reserva' : `${totalReservas} reservas`
              }`}
          </span>
          {atualizando && (
            <span className="text-xs lg:text-[11px] text-pedra">
              atualizando…
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Legenda />
        <span className="hidden h-4 w-px bg-linha sm:block" />
        {situacao && onSituacao && (
          <>
            <span className="flex items-center gap-2">
              <button
                type="button"
                aria-pressed={situacao === 'agendadas'}
                onClick={() => onSituacao('agendadas')}
                className={abaCls(situacao === 'agendadas')}
              >
                Agendadas
              </button>
              <button
                type="button"
                aria-pressed={situacao === 'entregues'}
                onClick={() => onSituacao('entregues')}
                className={abaCls(situacao === 'entregues')}
              >
                Entregues
              </button>
            </span>
            <span className="hidden h-4 w-px bg-linha sm:block" />
          </>
        )}
        <span className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onVisao('mes')}
            className={abaCls(visao === 'mes')}
          >
            Mês
          </button>
          <button
            type="button"
            onClick={() => onVisao('semana')}
            className={abaCls(visao === 'semana')}
          >
            Semana
          </button>
          <button
            type="button"
            onClick={() => onVisao('dia')}
            className={abaCls(visao === 'dia')}
          >
            Dia
          </button>
        </span>
      </div>
    </div>
  );
}
