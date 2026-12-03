// Cartão de uma ENTREGA na AGENDA (somente leitura).
//
// Não confundir com components/EntregaCard.tsx, que é o cartão do QUADRO e
// carrega as ações da viagem: aqui é só consulta, cabe num slot estreito da
// semana e por isso tem modo compacto. Vive nesta pasta porque a agenda do
// caminhão (tela de Rota) mostra os MESMOS cartões — duplicá-los era garantir
// que as duas telas divergissem na primeira correção.

import React from 'react';
import {
  AlertTriangle,
  CalendarClock,
  MapPin,
  MessageSquareText,
  Truck,
  User,
} from 'lucide-react';
import type { AgendaEntrega, PrevisaoClima } from '@pastobom/shared';
import { STATUS_ENTREGA_META } from '../status';
import { emToneladas } from '../../lib/format';
import { ClimaResumo } from '../ClimaResumo';
import { TagPedido } from '../TagPedido';
import { ObservacaoAgendamento } from '../ObservacaoAgendamento';

export interface CardEntregaProps {
  entrega: AgendaEntrega;
  compacto: boolean;
  onAbrir: (entregaId: string) => void;
  /**
   * Previsão do dia para o destino desta viagem. Opcional: a visão de Mês não
   * desenha cartão nenhum, e quem não busca o clima simplesmente não passa.
   */
  clima?: PrevisaoClima | null;
  /**
   * Etiqueta da viagem neste card (Natália, 02/12/2026: "não faz sentido esse
   * tanto de 1ª viagem, deixa um só"). Quem decide é o grupo do caminhão: só
   * o PRIMEIRO card de cada viagem leva, e só quando há mais de uma viagem ou
   * a viagem tem nome. null/ausente = sem etiqueta.
   */
  rotuloViagem?: string | null;
  /**
   * Celular, visão Dia (02/12/2026): só cliente, local e peso. Motorista e
   * caminhão já estão no cabeçalho do grupo; o resto abre no toque.
   */
  enxuto?: boolean;
  /**
   * Dentro da caixa da viagem (03/12/2026) o motorista já está no cabeçalho:
   * "está repetindo o motorista duas vezes". O detalhe do card continua com ele.
   */
  ocultarMotorista?: boolean;
}

// Ordem de destaque pedida na reunião: CLIENTE, MOTORISTA, BAIRRO (+ cidade).
//
// O cartão é um <button> de largura cheia, e não um <article> com onClick: dá
// foco por Tab, aciona com Enter/Espaço e ganha :focus-visible sem precisar de
// role/tabIndex/onKeyDown à mão. Ela pediu para "clicar no card agendado ou em
// rota e ver os produtos da entrega e quantidade".
export function CardEntrega({
  entrega,
  compacto,
  onAbrir,
  clima,
  rotuloViagem,
  enxuto = false,
  ocultarMotorista = false,
}: CardEntregaProps): React.ReactElement {
  const meta = STATUS_ENTREGA_META[entrega.status];
  const local = [entrega.bairro, entrega.cidade]
    .filter((p) => p && p.trim().length > 0)
    .join(' · ');

  if (enxuto) {
    return (
      <button
        type="button"
        onClick={() => onAbrir(entrega.entregaId)}
        aria-label={`ver produtos de ${entrega.clienteNome || 'cliente'}`}
        className={`block w-full rounded-xl border px-3 py-2.5 text-left shadow-carta active:scale-[0.99] ${
          entrega.reagendada ? 'border-linha bg-papel' : 'border-linha bg-papel'
        }`}
      >
        <div className="flex items-center gap-2">
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${meta.faixa}`}
            title={meta.rotulo}
            aria-label={meta.rotulo}
          />
          {entrega.ordemRota !== null && (
            <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-mata px-1 text-[11px] font-bold text-creme-50">
              {entrega.ordemRota}
            </span>
          )}
          <span className="min-w-0 flex-1 truncate font-display text-sm font-semibold text-tinta">
            {entrega.clienteNome || 'Cliente'}
          </span>
          <span className="shrink-0 text-sm font-semibold text-mata-escuro">
            {entrega.pesoTotalKg === null
              ? '—'
              : `${emToneladas(entrega.pesoTotalKg)} t`}
          </span>
        </div>
        <div className="mt-1 flex items-center gap-2 pl-[18px] text-xs text-tinta-suave">
          <span className="min-w-0 flex-1 truncate">{local || '—'}</span>
          {rotuloViagem && (
            <span className="shrink-0 rounded bg-mata/10 px-1.5 py-0.5 text-[11px] font-semibold text-mata-escuro">
              {rotuloViagem}
            </span>
          )}
          {entrega.reagendada && (
            <span className="shrink-0 text-[11px] font-semibold text-laranja-escuro">
              Reagendada
            </span>
          )}
        </div>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onAbrir(entrega.entregaId)}
      aria-label={`${
        entrega.ordemRota !== null ? `Parada ${entrega.ordemRota}: ` : ''
      }ver produtos de ${entrega.clienteNome || 'cliente'}${
        entrega.orixNumero ? `, pedido nº ${entrega.orixNumero}` : ''
      }`}
      title={
        entrega.reagendada
          ? `Reagendada${entrega.motivoReagendamento ? ` — ${entrega.motivoReagendamento}` : ''}`
          : undefined
      }
      className={`animate-sobe block w-full cursor-pointer rounded-xl border text-left ${
        entrega.reagendada ? 'border-linha bg-papel' : 'border-linha bg-papel'
      } shadow-carta transition duration-200 hover:-translate-y-0.5 hover:shadow-flutua focus:outline-none focus-visible:ring-2 focus-visible:ring-folha ${
        compacto ? 'p-2' : 'p-3.5'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <h4
          className={`flex min-w-0 items-center gap-1.5 font-display font-semibold leading-tight text-tinta ${
            compacto
              ? 'text-xs lg:text-[11px]'
              : 'text-[0.9375rem] lg:text-[13px]'
          }`}
        >
          {/* No cartão compacto (mês/semana) não cabe a pílula do status, então
              a cor vira uma bolinha — é o que a legenda do topo explica. */}
          {compacto && (
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${meta.faixa}`}
              title={meta.rotulo}
              aria-label={meta.rotulo}
            />
          )}
          {/* A POSIÇÃO da parada no dia do motorista — o mesmo selo verde da
              Rota do Dia (RotaDoDia.tsx), em miniatura. Sem ele, arrastar os
              cards na visão Dia seria arrastar no escuro: não daria para
              conferir que a ordem gravou. É o número do DIA do motorista, não
              do grupo: se a manhã tem as paradas 1 e 2, a tarde começa no 3.
              Sem ordem, nada aparece — não sequenciado é o estado normal antes
              de alguém sequenciar, não pendência. */}
          {entrega.ordemRota !== null && (
            <span
              className={`flex shrink-0 items-center justify-center rounded-full bg-mata font-display font-bold text-creme-50 ${
                compacto
                  ? 'h-4 min-w-4 px-1 text-[10px]'
                  : 'h-5 min-w-5 px-1 text-[11px]'
              }`}
              aria-hidden="true"
              title={`Parada ${entrega.ordemRota} do dia do motorista`}
            >
              {entrega.ordemRota}
            </span>
          )}
          <span className="truncate">{entrega.clienteNome || 'Cliente'}</span>
        </h4>
        {!compacto && (
          <TagPedido
            numero={entrega.orixNumero}
            parcial={entrega.pedidoParcial}
          />
        )}
      </div>

      {/* Em qual carga do caminhão este pedido caiu (02/12/2026). */}
      {rotuloViagem && (
        <p
          className={`mt-1 inline-flex rounded bg-mata/10 px-1.5 py-0.5 font-semibold text-mata-escuro ${
            compacto ? 'text-[10px]' : 'text-[11px]'
          }`}
        >
          {rotuloViagem}
        </p>
      )}

      {entrega.reagendada && (
        <p
          className={`mt-1 flex items-center gap-1 font-semibold text-laranja-escuro ${
            compacto ? 'text-[10px]' : 'text-xs lg:text-[11px]'
          }`}
        >
          <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">Reagendada</span>
        </p>
      )}

      {entrega.status === 'entregue' && entrega.dataEntregaReal && (
        <p
          className={`mt-1 font-semibold text-mata ${
            compacto ? 'text-[10px]' : 'text-xs lg:text-[11px]'
          }`}
        >
          Entregue em {entrega.dataEntregaReal.slice(8, 10)}/
          {entrega.dataEntregaReal.slice(5, 7)}
        </p>
      )}

      {!ocultarMotorista && (
        <p
          className={`mt-1 flex items-center gap-1 font-medium text-tinta-suave ${
            compacto ? 'text-[11px]' : 'text-xs lg:text-[11px]'
          }`}
        >
          <User
            className="h-3.5 w-3.5 shrink-0 text-pedra"
            aria-hidden="true"
          />
          <span className="truncate">
            {entrega.motoristaNome || 'Sem motorista'}
          </span>
        </p>
      )}

      <p
        className={`mt-0.5 flex items-center gap-1 text-tinta-suave ${
          compacto ? 'text-[11px]' : 'text-xs lg:text-[11px]'
        }`}
      >
        <MapPin
          className="h-3.5 w-3.5 shrink-0 text-pedra"
          aria-hidden="true"
        />
        <span className="truncate">{local || '—'}</span>
      </p>

      {/* Recado de quem agendou (0027): no compacto só o ícone com o texto no
          title — o slot da semana não comporta a frase. */}
      {entrega.observacaoAgendamento &&
        (compacto ? (
          <p
            className="mt-0.5 flex items-center gap-1 text-[11px] text-trigo-escuro"
            title={entrega.observacaoAgendamento}
          >
            <MessageSquareText
              className="h-3.5 w-3.5 shrink-0"
              aria-hidden="true"
            />
            <span className="truncate">{entrega.observacaoAgendamento}</span>
          </p>
        ) : (
          <ObservacaoAgendamento
            texto={entrega.observacaoAgendamento}
            status={entrega.status}
            compacto
            className="mt-1.5"
          />
        ))}

      <div
        className={`mt-2 flex items-center justify-between gap-2 border-t border-linha/70 pt-2 ${
          compacto ? 'text-[11px]' : 'text-xs lg:text-[11px]'
        }`}
      >
        <span className="flex min-w-0 items-center gap-1 text-tinta-suave">
          <Truck
            className="h-3.5 w-3.5 shrink-0 text-pedra"
            aria-hidden="true"
          />
          <span className="truncate">{entrega.caminhaoNome || '—'}</span>
        </span>
        {entrega.pesoTotalKg === null ? (
          <span
            className="flex shrink-0 items-center gap-1 text-trigo-escuro"
            title="Algum item do pedido ainda está sem peso cadastrado."
          >
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            peso pendente
          </span>
        ) : (
          <span className="shrink-0 font-semibold text-mata-escuro">
            {emToneladas(entrega.pesoTotalKg)} t
          </span>
        )}
      </div>

      {/* O selo do tempo, pedido dela em 11/09: "se você puder colocar na
          agenda também, fica legal". Só no modo não-compacto — na semana
          estreita esta linha já disputa espaço com "peso pendente". */}
      {!compacto && clima?.disponivel && (
        <div className="mt-2">
          <ClimaResumo variant="badge" previsao={clima} />
        </div>
      )}

      {!compacto && (
        <span
          className={`mt-2 inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${meta.badge}`}
        >
          {meta.rotulo}
        </span>
      )}
    </button>
  );
}
