// Um CAMINHÃO e a carga dele num slot: barra de capacidade em cima, cards
// embaixo. Junto dele mora a BarraOcupacao, porque a barra só existe como
// cabeçalho deste grupo — separá-las esconderia essa dependência.
//
// Está nesta pasta porque a agenda do caminhão (tela de Rota) mostra o mesmo
// agrupamento; a regra e a ordenação continuam em @pastobom/shared, testadas.

import React from 'react';
import { AlertTriangle, User } from 'lucide-react';
import type {
  AgendaOcupacao,
  GrupoCaminhaoAgenda,
  PrevisaoClima,
} from '@pastobom/shared';
import { avaliarCapacidade, rotuloCarga } from '@pastobom/shared';
import { emToneladas } from '../../lib/format';
import { CardEntrega } from './CardEntrega';
import { CardReserva } from './CardReserva';
import { ListaEntregasOrdenavel } from './ListaEntregasOrdenavel';
import type { ReordenarGrupo } from './ListaEntregasOrdenavel';

export interface GrupoCaminhaoProps {
  grupo: GrupoCaminhaoAgenda;
  compacto: boolean;
  onAbrir: (entregaId: string) => void;
  /** Previsão por pedido. Opcional: o Mês não desenha cartão e não busca. */
  climaPorPedido?: Record<string, PrevisaoClima | null>;
  /**
   * Arrastar para reordenar as entregas do grupo. OPCIONAL, e é a ausência que
   * vale: sem ela (a /agenda, o Mês) a lista é a de sempre, sem alça nenhuma.
   * Só as visões Dia e Semana da /agendamento, para a logística, passam — ver
   * ListaEntregasOrdenavel.tsx.
   */
  onReordenar?: ReordenarGrupo;
  /** Cards enxutos (celular, visão Dia). */
  enxuto?: boolean;
}

// O caminhão e a sua carga do período, juntos: barra em cima, clientes embaixo.
// A borda à esquerda é o que amarra visualmente os cards ao cabeçalho — sem
// ela, dois grupos seguidos voltam a parecer uma lista só.
export function GrupoCaminhao({
  grupo,
  compacto,
  onAbrir,
  climaPorPedido,
  onReordenar,
  enxuto = false,
}: GrupoCaminhaoProps): React.ReactElement {
  const semCaminhao = grupo.caminhaoId === null;

  // VIAGENS SEPARADAS (Natália, 03/12/2026: "é possível mostrar na agenda as
  // viagens separadas? E acima ter o motorista, a tonelada e a viagem"). Cada
  // viagem do caminhão vira uma caixa própria, com o cabeçalho dela e só os
  // pedidos dela. Só entram as viagens que têm card (ou reserva) aqui.
  const viagens = React.useMemo(() => {
    const cargas = grupo.ocupacao?.cargas ?? [];
    return cargas
      .map((c) => ({
        carga: c,
        entregas: grupo.entregas.filter((e) => e.carga === c.numero),
        reservas: grupo.reservas.filter((r) => r.viagemNumero === c.numero),
      }))
      .filter((v) => v.entregas.length > 0 || v.reservas.length > 0)
      .sort((a, b) => a.carga.numero - b.carga.numero);
  }, [grupo]);
  const numerosComCaixa = new Set(viagens.map((v) => v.carga.numero));
  const reservasSoltas = grupo.reservas.filter(
    (r) => r.viagemNumero == null || !numerosComCaixa.has(r.viagemNumero),
  );
  const entregasSoltas = grupo.entregas.filter(
    (e) => e.carga === null || !numerosComCaixa.has(e.carga),
  );

  const listaDeCards = (
    entregas: typeof grupo.entregas,
    ocultarMotorista = false,
  ) =>
    onReordenar ? (
      <ListaEntregasOrdenavel
        entregas={entregas}
        compacto={compacto}
        onAbrir={onAbrir}
        climaPorPedido={climaPorPedido}
        onReordenar={onReordenar}
        enxuto={enxuto}
        ocultarMotorista={ocultarMotorista}
      />
    ) : (
      entregas.map((e) => (
        <CardEntrega
          key={e.entregaId}
          entrega={e}
          compacto={compacto}
          onAbrir={onAbrir}
          clima={climaPorPedido?.[e.pedidoId] ?? null}
          enxuto={enxuto}
          ocultarMotorista={ocultarMotorista}
        />
      ))
    );

  if (grupo.ocupacao && viagens.length > 0) {
    const ocupacao = grupo.ocupacao;
    return (
      <div>
        <div
          className={`flex items-baseline justify-between gap-2 px-1 ${compacto ? 'text-[11px]' : 'text-xs lg:text-[11px]'}`}
        >
          <span className="truncate font-semibold text-tinta">
            {ocupacao.caminhaoNome}
          </span>
          <span className="shrink-0 text-pedra">
            {viagens.length === 1 ? '1 viagem' : `${viagens.length} viagens`}
          </span>
        </div>

        {reservasSoltas.length > 0 && (
          <div className={`mt-1.5 ${compacto ? 'space-y-1.5' : 'space-y-2'}`}>
            {reservasSoltas.map((r) => (
              <CardReserva key={r.reservaId} reserva={r} compacto={compacto} />
            ))}
          </div>
        )}

        <div className={`mt-1.5 ${compacto ? 'space-y-2' : 'space-y-3'}`}>
          {viagens.map(({ carga, entregas, reservas }) => (
            <div
              key={carga.numero}
              className={`rounded-xl border border-linha bg-creme-50/70 ${compacto ? 'p-1.5' : 'p-2.5'}`}
            >
              <CabecalhoViagem
                ocupacao={ocupacao}
                numero={carga.numero}
                nome={carga.nome}
                pesoKg={carga.pesoKg}
                pesoPendente={carga.pesoPendente}
                motorista={
                  entregas.find((e) => e.motoristaNome)?.motoristaNome ?? null
                }
                quantidade={entregas.length}
                compacto={compacto}
              />
              <div
                className={`mt-1.5 ${compacto ? 'space-y-1.5' : 'space-y-2'}`}
              >
                {reservas.map((r) => (
                  <CardReserva
                    key={r.reservaId}
                    reserva={r}
                    compacto={compacto}
                  />
                ))}
                {listaDeCards(entregas, true)}
              </div>
            </div>
          ))}
        </div>

        {entregasSoltas.length > 0 && (
          <div className={`mt-1.5 ${compacto ? 'space-y-1.5' : 'space-y-2'}`}>
            {listaDeCards(entregasSoltas)}
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <div
        className={`rounded-xl border bg-papel ${
          semCaminhao ? 'border-trigo/50' : 'border-linha'
        } ${compacto ? 'p-2' : 'p-3'}`}
      >
        {grupo.ocupacao ? (
          <BarraOcupacao ocupacao={grupo.ocupacao} compacto={compacto} />
        ) : (
          // Sem caminhão não há capacidade a medir — e viagem sem caminhão é
          // pendência, não detalhe: fica em âmbar e sempre no fim do período.
          <div className="flex items-center gap-1.5">
            <AlertTriangle
              className={`${compacto ? 'h-3 w-3' : 'h-3.5 w-3.5'} shrink-0 text-trigo-escuro`}
              aria-hidden="true"
            />
            <span
              className={`font-semibold text-trigo-escuro ${
                compacto ? 'text-[11px]' : 'text-xs lg:text-[11px]'
              }`}
            >
              {semCaminhao ? 'Sem caminhão' : grupo.caminhaoNome}
            </span>
            <span
              className={`ml-auto text-pedra ${compacto ? 'text-[10px]' : 'text-[11px]'}`}
            >
              {grupo.entregas.length + grupo.reservas.length}
            </span>
          </div>
        )}
      </div>

      <div
        className={`mt-1.5 border-l border-linha ${
          compacto ? 'space-y-1.5 pl-1.5' : 'space-y-2 pl-2.5'
        }`}
      >
        {/* Reservas primeiro: elas são o contexto do caminhão no período. Ler
            "está na oficina" depois da lista de clientes é ler na ordem errada. */}
        {grupo.reservas.map((r) => (
          <CardReserva key={r.reservaId} reserva={r} compacto={compacto} />
        ))}
        {/* Reservas não arrastam: não são parada de rota, são o caminhão
            ocupado. Ficam fora da lista ordenável, sempre em cima. */}
        {onReordenar ? (
          <ListaEntregasOrdenavel
            entregas={grupo.entregas}
            compacto={compacto}
            onAbrir={onAbrir}
            climaPorPedido={climaPorPedido}
            onReordenar={onReordenar}
            enxuto={enxuto}
          />
        ) : (
          grupo.entregas.map((e) => (
            <CardEntrega
              key={e.entregaId}
              entrega={e}
              compacto={compacto}
              onAbrir={onAbrir}
              clima={climaPorPedido?.[e.pedidoId] ?? null}
              enxuto={enxuto}
            />
          ))
        )}
      </div>
    </div>
  );
}

export interface BarraOcupacaoProps {
  ocupacao: AgendaOcupacao;
  compacto: boolean;
}

// "Truck Branco: 4,2 / 10,0 t" + barra.
//
// Esta barra deixou de ser decoração em 27/08/2026. Com o peso não recusando
// mais agendamento, ela é O SINAL que a Natália pediu no lugar da trava:
// "mostrando na agenda, mas que ele não seja um impeditivo de agendamento, mas
// que ele sinalize para ele se aquele caminhão já tá lotado ou não".
//
// Por isso a comparação saiu daqui e foi para `avaliarCapacidade` no shared:
// ela existia em três cópias que discordavam entre si (a barra ficava vermelha
// em >=, o servidor recusava em >), e um caminhão fechado na capacidade exata
// aparecia vermelho e passava. Agora "fechou" (âmbar) e "passou" (terra) são
// estados diferentes, e o excedente aparece escrito.
export function BarraOcupacao({
  ocupacao,
  compacto,
}: BarraOcupacaoProps): React.ReactElement {
  const txt = compacto ? 'text-[11px]' : 'text-xs lg:text-[11px]';
  // Desde 02/12/2026 a tonelada é POR CARGA (cargas.ts): o caminhão que sai
  // cheio, volta e sai de novo não "passou" — fez duas viagens. Sem carga
  // (só reserva no período) cai na barra do caminhão inteiro, como antes.
  const linhas =
    ocupacao.cargas.length > 0
      ? ocupacao.cargas.map((c) => ({
          chave: String(c.numero),
          rotulo: c.nome ? `${c.numero}ª · ${c.nome}` : rotuloCarga(c.numero),
          usadoKg: c.pesoKg,
          pendente: c.pesoPendente,
        }))
      : [
          {
            chave: 'total',
            rotulo: null,
            usadoKg: ocupacao.usadoKg,
            pendente: false,
          },
        ];

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className={`truncate font-semibold text-tinta ${txt}`}>
          {ocupacao.caminhaoNome}
        </span>
        {ocupacao.cargas.length > 0 && (
          <span
            className={`shrink-0 text-pedra ${compacto ? 'text-[10px]' : 'text-[11px]'}`}
          >
            {ocupacao.cargas.length === 1
              ? '1 viagem'
              : `${ocupacao.cargas.length} viagens`}
          </span>
        )}
      </div>
      <div className="mt-1 space-y-1">
        {linhas.map((l) => {
          const cap = avaliarCapacidade({
            capacidadeKg: ocupacao.capacidadeKg,
            usadoKg: l.usadoKg,
          });
          const pct = Math.min(100, cap.percentual ?? 0);
          return (
            <div key={l.chave}>
              <div
                className={`flex items-baseline justify-between gap-2 ${compacto ? 'text-[10px]' : 'text-[11px]'}`}
              >
                <span className="truncate font-semibold text-mata-escuro">
                  {l.rotulo ?? ''}
                </span>
                <span
                  className={`shrink-0 font-semibold ${
                    cap.nivel === 'excedido'
                      ? 'text-terra-escuro'
                      : cap.nivel === 'cheio'
                        ? 'text-trigo-escuro'
                        : 'text-tinta-suave'
                  }`}
                  title={
                    l.pendente
                      ? 'Algum pedido desta viagem está sem peso cadastrado.'
                      : cap.nivel === 'excedido'
                        ? `Um pedido sozinho passa da capacidade em ${emToneladas(cap.excedenteKg)} t — divida em viagens.`
                        : undefined
                  }
                >
                  {emToneladas(l.usadoKg)} /{' '}
                  {emToneladas(ocupacao.capacidadeKg)} t
                  {l.pendente && ' · peso pendente'}
                  {cap.nivel === 'excedido' &&
                    ` · passou ${emToneladas(cap.excedenteKg)} t`}
                </span>
              </div>
              <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-creme-100">
                <div
                  className={`h-full rounded-full transition-all ${
                    cap.nivel === 'excedido'
                      ? 'bg-terra'
                      : cap.nivel === 'cheio'
                        ? 'bg-trigo'
                        : 'bg-folha'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
      {!compacto && ocupacao.motoristaNome && (
        <p className="mt-1 text-[11px] text-tinta-suave">
          {ocupacao.motoristaNome} ·{' '}
          {ocupacao.entregas === 1
            ? '1 entrega'
            : `${ocupacao.entregas} entregas`}
        </p>
      )}
    </div>
  );
}

/**
 * Cabeçalho de UMA viagem do caminhão (03/12/2026): número e nome da viagem,
 * a tonelada com a barra, e o motorista com a quantidade de pedidos.
 */
function CabecalhoViagem({
  ocupacao,
  numero,
  nome,
  pesoKg,
  pesoPendente,
  motorista,
  quantidade,
  compacto,
}: {
  ocupacao: AgendaOcupacao;
  numero: number;
  nome: string | null;
  pesoKg: number;
  pesoPendente: boolean;
  motorista: string | null;
  quantidade: number;
  compacto: boolean;
}): React.ReactElement {
  const cap = avaliarCapacidade({
    capacidadeKg: ocupacao.capacidadeKg,
    usadoKg: pesoKg,
  });
  const pct = Math.min(100, cap.percentual ?? 0);
  const txt = compacto ? 'text-[11px]' : 'text-xs lg:text-[11px]';
  return (
    <div>
      <div className={`flex items-baseline justify-between gap-2 ${txt}`}>
        <span className="min-w-0 truncate font-bold uppercase tracking-wide text-mata-escuro">
          {numero}ª viagem{nome ? ` · ${nome}` : ''}
        </span>
        <span
          className={`shrink-0 font-semibold ${
            cap.nivel === 'excedido'
              ? 'text-terra-escuro'
              : cap.nivel === 'cheio'
                ? 'text-trigo-escuro'
                : 'text-tinta-suave'
          }`}
          title={
            pesoPendente
              ? 'Algum pedido desta viagem está sem peso cadastrado.'
              : undefined
          }
        >
          {emToneladas(pesoKg)} / {emToneladas(ocupacao.capacidadeKg)} t
        </span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-creme-100">
        <div
          className={`h-full rounded-full ${
            cap.nivel === 'excedido'
              ? 'bg-terra'
              : cap.nivel === 'cheio'
                ? 'bg-trigo'
                : 'bg-folha'
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p
        className={`mt-1 flex items-center gap-1 truncate text-tinta-suave ${compacto ? 'text-[10px]' : 'text-[11px]'}`}
      >
        <User className="h-3 w-3 shrink-0 text-pedra" aria-hidden="true" />
        <span className="truncate">{motorista || 'Sem motorista'}</span>
        <span className="shrink-0">
          · {quantidade === 1 ? '1 pedido' : `${quantidade} pedidos`}
          {pesoPendente ? ' · peso pendente' : ''}
        </span>
      </p>
    </div>
  );
}
