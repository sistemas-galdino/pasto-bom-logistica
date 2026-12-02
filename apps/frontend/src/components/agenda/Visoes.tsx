// As três VISÕES do calendário: mês, semana e dia.
//
// Estão no mesmo arquivo porque são a mesma coisa vista de três distâncias — o
// intervalo de dias chega por prop e cada uma decide o que vale mostrar naquele
// zoom (o mês resume em contagem e tonelagem; a semana e o dia abrem os blocos
// de slot). Mexer numa quase sempre pede olhar as outras duas.
//
// Nenhuma delas tem estado: quem escolhe a visão e a âncora é a página. É isso
// que permite a tela de Rota reusá-las com a sua própria navegação.

import React from 'react';
import { Truck } from 'lucide-react';
import type {
  AgendaEntrega,
  AgendaSlot,
  PrevisaoClima,
  RotaCidadeNoSlot,
} from '@pastobom/shared';
import { DIAS_CURTOS, isoDeData } from '../../lib/datas';
import { BlocoSlot } from './BlocoSlot';
import { FaixaRotasCidade } from './ChipRotaCidade';
import { chaveSlot, PERIODO_ROTULO, PERIODOS, rotasDoDia } from './slots';

/**
 * Rotas de cidade por slot — OBRIGATÓRIO nas três visões.
 *
 * Obrigatório de propósito: as duas telas de calendário montam as mesmas
 * visões, e uma prop opcional esquecida numa delas faria o chip aparecer numa
 * tela e sumir na outra, sem erro nenhum. Foi exatamente assim que a onda das
 * reservas falhou. Sem rota nenhuma, passe um Map vazio.
 */
type RotasPorSlot = Map<string, RotaCidadeNoSlot[]>;

export interface VisaoMesProps {
  dias: Date[];
  mesAtual: number;
  isoHoje: string;
  porSlot: Map<string, AgendaSlot>;
  rotasPorSlot: RotasPorSlot;
  /**
   * Clique no dia: a página abre aquele dia com todos os clientes e viagens
   * (Natália, 01/12/2026). Sem ele a célula é só leitura.
   */
  onAbrirDia?: (iso: string) => void;
  /** Canceladas por slot (chaveSlot -> total). Opcional: a tela de Rota não tem. */
  canceladas?: Map<string, number>;
}

export function VisaoMes({
  dias,
  mesAtual,
  isoHoje,
  porSlot,
  rotasPorSlot,
  onAbrirDia,
  canceladas,
}: VisaoMesProps): React.ReactElement {
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[820px]">
        <div className="grid grid-cols-7 gap-2 pb-2">
          {DIAS_CURTOS.map((d) => (
            <div
              key={d}
              className="text-center text-[11px] font-semibold uppercase tracking-wide text-tinta-suave"
            >
              {d}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-2">
          {dias.map((d) => {
            const iso = isoDeData(d);
            const manha = porSlot.get(chaveSlot(iso, 'manha'));
            const tarde = porSlot.get(chaveSlot(iso, 'tarde'));
            const entregas =
              (manha?.entregas.length ?? 0) + (tarde?.entregas.length ?? 0);
            // A reserva CONTA no dia. Sem isso, o dia em que o caminhão só vai
            // à oficina aparece vazio no mês — e é justamente esse "parece
            // vago" que faz alguém prometer entrega e depois refazer tudo.
            const reservas =
              (manha?.reservas.length ?? 0) + (tarde?.reservas.length ?? 0);
            const itens = entregas + reservas;
            // A rota do dia (manhã + tarde). Ela NÃO entra em `itens`: um dia
            // que só tem rota realmente não tem entrega nem reserva marcada —
            // o que ela muda é o travessão, logo abaixo.
            const rotas = rotasDoDia(rotasPorSlot, iso);
            const foraDoMes = d.getMonth() !== mesAtual;
            const ehHoje = iso === isoHoje;
            const qManha = manha?.entregas.length ?? 0;
            const qTarde = tarde?.entregas.length ?? 0;
            const cancManha = canceladas?.get(chaveSlot(iso, 'manha')) ?? 0;
            const cancTarde = canceladas?.get(chaveSlot(iso, 'tarde')) ?? 0;
            const qCanceladas = cancManha + cancTarde;

            const abrir = onAbrirDia ? () => onAbrirDia(iso) : undefined;

            return (
              <div
                key={iso}
                role={abrir ? 'button' : undefined}
                tabIndex={abrir ? 0 : undefined}
                onClick={abrir}
                onKeyDown={
                  abrir
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          abrir();
                        }
                      }
                    : undefined
                }
                title={abrir ? 'Ver os clientes e viagens deste dia' : undefined}
                className={`min-h-[104px] rounded-xl border p-2 transition ${
                  abrir
                    ? 'cursor-pointer hover:-translate-y-0.5 hover:border-mata/40 hover:shadow-flutua focus:outline-none focus-visible:ring-2 focus-visible:ring-folha'
                    : ''
                } ${
                  foraDoMes
                    ? 'border-linha/60 bg-creme-50/50'
                    : 'border-linha bg-papel shadow-carta'
                } ${ehHoje ? 'ring-2 ring-folha/40' : ''}`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-xs lg:text-[11px] font-semibold ${
                      foraDoMes
                        ? 'text-pedra'
                        : ehHoje
                          ? 'text-mata'
                          : 'text-tinta'
                    }`}
                  >
                    {d.getDate()}
                  </span>

                </div>

                {rotas.length > 0 && (
                  <div className="mt-1">
                    <FaixaRotasCidade rotas={rotas} compacto />
                  </div>
                )}

                {/* O travessão é "não há NADA aqui". Com um chip de rota logo
                    acima ele vira contradição na mesma célula — some, e o chip
                    fala pelo dia. */}
                {/* Natália, 01/12/2026: no mês, SÓ a quantidade por período —
                    sem toneladas nem avisos. Canceladas aparecem à parte, e a
                    reserva de caminhão num bloco próprio, tracejado. */}
                {itens === 0 && qCanceladas === 0 ? (
                  rotas.length === 0 ? (
                    <p className="mt-3 text-center text-[11px] text-pedra">—</p>
                  ) : null
                ) : (
                  <div className="mt-2 space-y-1">
                    {entregas > 0 && (
                      <>
                        <p className="flex items-center justify-between rounded bg-folha-claro px-1.5 py-0.5 text-[11px] text-mata">
                          <span>Manhã</span>
                          <strong>{qManha}</strong>
                        </p>
                        <p className="flex items-center justify-between rounded bg-trigo-claro px-1.5 py-0.5 text-[11px] text-trigo-escuro">
                          <span>Tarde</span>
                          <strong>{qTarde}</strong>
                        </p>
                      </>
                    )}
                    {qCanceladas > 0 && (
                      <p
                        className="flex items-center justify-between rounded bg-terra-claro px-1.5 py-0.5 text-[11px] text-terra-escuro"
                        title={`Canceladas: manhã ${cancManha} · tarde ${cancTarde}`}
                      >
                        <span>{qCanceladas === 1 ? 'Cancelada' : 'Canceladas'}</span>
                        <strong>{qCanceladas}</strong>
                      </p>
                    )}
                    {reservas > 0 && (
                      <p
                        className="flex items-center justify-between rounded border border-dashed border-mata/60 bg-creme-50 px-1.5 py-0.5 text-[11px] text-mata-escuro"
                        title={reservas === 1 ? "1 reserva de caminhão" : `${reservas} reservas de caminhão`}
                      >
                        <span className="flex items-center gap-1">
                          <Truck className="h-3 w-3 shrink-0" aria-hidden="true" />
                          Reserva
                        </span>
                        <strong>{reservas}</strong>
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export interface VisaoSemanaProps {
  dias: Date[];
  isoHoje: string;
  porSlot: Map<string, AgendaSlot>;
  onAbrir: (entregaId: string) => void;
  /**
   * Previsão por pedido, para o selo no cartão. Opcional: a VisaoMes não recebe
   * (não desenha cartão nenhum) e as páginas só buscam nas visões que mostram.
   */
  climaPorPedido?: Record<string, PrevisaoClima | null>;
  /**
   * Faixa de vagas no cabeçalho do dia. OPCIONAL: a /agenda não passa e a semana
   * dela renderiza exatamente como sempre renderizou.
   *
   * É `render` e não uma prop de dados porque as vagas dependem da frota, dos
   * tetos e de quem está olhando (o vendedor vê o número, não o botão) — coisas
   * que a visão não tem por que conhecer. Assim a semana continua sem estado.
   */
  renderVagas?: (dataIso: string) => React.ReactNode;
  rotasPorSlot: RotasPorSlot;
  /**
   * Arrastar os cards para reordenar as paradas — o mesmo da VisaoDia (ver lá).
   * `data` é a da COLUNA em que o card foi solto.
   */
  onReordenar?: ReordenarAgenda;
}

/** Contrato do arrasto nas visões: o dia da rota e o grupo antes/depois. */
export type ReordenarAgenda = (args: {
  data: string;
  antes: AgendaEntrega[];
  depois: AgendaEntrega[];
}) => Promise<void>;

export function VisaoSemana({
  dias,
  isoHoje,
  porSlot,
  onAbrir,
  climaPorPedido,
  renderVagas,
  rotasPorSlot,
  onReordenar,
}: VisaoSemanaProps): React.ReactElement {
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[1040px] space-y-4">
        <div className="grid grid-cols-7 gap-2">
          {dias.map((d) => {
            const iso = isoDeData(d);
            const ehHoje = iso === isoHoje;
            return (
              <div
                key={iso}
                className={`rounded-lg px-2 py-1.5 text-center ${
                  ehHoje ? 'bg-folha-claro' : ''
                }`}
              >
                <p className="text-[11px] font-semibold uppercase tracking-wide text-tinta-suave">
                  {DIAS_CURTOS[d.getDay()]}
                </p>
                <p
                  className={`font-display text-lg font-semibold ${
                    ehHoje ? 'text-mata' : 'text-tinta'
                  }`}
                >
                  {d.getDate()}
                </p>
                {renderVagas?.(iso)}
              </div>
            );
          })}
        </div>

        {PERIODOS.map((periodo) => (
          <div key={periodo}>
            <div className="mb-2 flex items-center gap-2">
              <span
                className={`inline-flex rounded-full px-2.5 py-0.5 text-xs lg:text-[11px] font-bold ${
                  periodo === 'manha'
                    ? 'bg-folha-claro text-mata'
                    : 'bg-trigo-claro text-trigo-escuro'
                }`}
              >
                {PERIODO_ROTULO[periodo]}
              </span>
              <span className="h-px flex-1 bg-linha" />
            </div>
            <div className="grid grid-cols-7 items-start gap-2">
              {dias.map((d) => {
                const iso = isoDeData(d);
                const rotas = rotasPorSlot.get(chaveSlot(iso, periodo)) ?? [];
                return (
                  <div key={iso} className="space-y-1">
                    {/* O chip ACIMA do bloco, e fora dele: a rota é do
                        dia/período, não de um caminhão — e BlocoSlot é a
                        estrutura que se recorta por caminhão. */}
                    <FaixaRotasCidade rotas={rotas} compacto />
                    <BlocoSlot
                      slot={porSlot.get(chaveSlot(iso, periodo))}
                      periodo={periodo}
                      compacto
                      onAbrir={onAbrir}
                      climaPorPedido={climaPorPedido}
                      onReordenar={
                        onReordenar
                          ? (antes, depois) =>
                              onReordenar({ data: iso, antes, depois })
                          : undefined
                      }
                    />
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface VisaoDiaProps {
  data: string;
  porSlot: Map<string, AgendaSlot>;
  onAbrir: (entregaId: string) => void;
  /**
   * Previsão por pedido, para o selo no cartão. Opcional: a VisaoMes não recebe
   * (não desenha cartão nenhum) e as páginas só buscam nas visões que mostram.
   */
  climaPorPedido?: Record<string, PrevisaoClima | null>;
  rotasPorSlot: RotasPorSlot;
  /**
   * Arrastar os cards para reordenar as paradas (pedido da Natália, 24/09/2026).
   * OPCIONAL, ao contrário de `rotasPorSlot`: aqui a ausência é o estado certo
   * da /agenda (somente leitura) e de quem não é logística — a Agenda não
   * passa e não ganha alça nenhuma.
   *
   * Vale no Dia e na Semana. Nasceu só no Dia, com o receio de que a alça
   * comesse o nome do cliente numa coluna estreita; a Natália foi direto à
   * Semana tentar arrastar (30/09/2026) — é nela que se trabalha, e a coluna
   * comporta a alça. O Mês não desenha card.
   *
   * `data` é a do dia mostrado — é o dia da rota que o PATCH renumera.
   */
  onReordenar?: ReordenarAgenda;
}

export function VisaoDia({
  data,
  porSlot,
  onAbrir,
  climaPorPedido,
  rotasPorSlot,
  onReordenar,
}: VisaoDiaProps): React.ReactElement {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {PERIODOS.map((periodo) => {
        const rotas = rotasPorSlot.get(chaveSlot(data, periodo)) ?? [];
        return (
          <div key={periodo} className="space-y-2">
            <FaixaRotasCidade rotas={rotas} />
            <BlocoSlot
              slot={porSlot.get(chaveSlot(data, periodo))}
              periodo={periodo}
              mostrarTitulo
              onAbrir={onAbrir}
              climaPorPedido={climaPorPedido}
              onReordenar={
                onReordenar
                  ? (antes, depois) => onReordenar({ data, antes, depois })
                  : undefined
              }
            />
          </div>
        );
      })}
    </div>
  );
}
