// Página do MOTORISTA (Fase 3, RF-3.1/RF-3.2): a "rota do dia".
//
// Lista os pedidos em rota atribuídos ao motorista logado, com botão de
// navegação (Abrir no Maps), os produtos da viagem, a confirmação de entrega
// (declarando quanto o cliente recebeu) e o "não realizado". Mobile-first, no
// visual "Campo Claro". O backend é a fonte de verdade: as duas transições só
// valem para as próprias viagens do motorista.
//
// PEDIDOS DA NATÁLIA DE 24/09/2026 QUE MORAM AQUI
// ---------------------------------------------------------------------------
//  - "quando ele clicar no pedido ele consiga ver os produtos e quantidade":
//    o payload já trazia os itens; a tela só mostrava a contagem;
//  - declarar quanto de cada produto o cliente recebeu e, divergindo, perguntar
//    se ele quer o restante — "tem que dar essa opção também no aplicativo do
//    motorista". É o MESMO ConcluirEntregaModal do Quadro, de propósito: duas
//    telas com a mesma pergunta escrita de dois jeitos divergem na 1ª correção;
//  - "não realizado" pela tela: o backend já aceitava do motorista, mas não
//    havia botão, e ele ligava para a logística marcar.
//
// ORDEM DAS PARADAS (item 11 da Natália)
// ---------------------------------------------------------------------------
// Quem sabe qual é a próxima parada é o motorista — ele acabou de descarregar e
// conhece a estrada. Então a tela dele é o lugar onde a sequência é INFORMADA
// (um toque, nunca um formulário de ordenação) e a logística apenas lê.
// A ordenação em si vem de `ordenarParadas` (@pastobom/shared, com teste); aqui
// não se escreve comparação nenhuma.

import React, { useMemo, useState } from 'react';
import { ordenarParadas } from '@pastobom/shared';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { Entrega, PeriodoEntrega, Reserva } from '@pastobom/shared';
import { api, ApiError } from '../lib/api';
import { Header } from '../components/Header';
import { ClimaResumo } from '../components/ClimaResumo';
import { TagPedido } from '../components/TagPedido';
import { ObservacaoAgendamento } from '../components/ObservacaoAgendamento';
import {
  ConcluirEntregaModal,
  type ConclusaoEntrega,
} from '../components/ConcluirEntregaModal';
import { NaoRealizadoModal } from '../components/NaoRealizadoModal';
import { ConfirmacaoModal } from '../components/ConfirmacaoModal';
import {
  BotaoConcluirReserva,
  SeloReservaConcluida,
} from '../components/ConcluirReserva';
import { formatarData, formatarQuantidade } from '../lib/format';
import { linkGoogleMaps } from '../lib/maps';

/**
 * Frase do WhatsApp que o antigo modal local dizia. Continua sendo dita pelo
 * motorista porque é ele quem está na frente do cliente: se o cliente perguntar
 * "vou receber alguma coisa?", a resposta está na tela.
 */
const AVISO_WHATSAPP =
  'Ao confirmar, o pedido é marcado como entregue e o cliente recebe um WhatsApp de confirmação.';

const ROTULO_PERIODO: Record<PeriodoEntrega, string> = {
  manha: 'manhã',
  tarde: 'tarde',
};

/**
 * Data de hoje em ISO local (yyyy-mm-dd). Não dá para usar toISOString(): ela
 * converte para UTC e, à noite no fuso do Brasil, já devolve o dia seguinte —
 * o motorista veria "amanhã" numa reserva que é dele hoje.
 */
function hojeISO(): string {
  const d = new Date();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mes}-${dia}`;
}

/** Para onde o caminhão vai: fornecedor do Órix ou cidade digitada. */
function destinoDaReserva(r: Reserva): string {
  const partes = [r.fornecedorNome, r.cidade].filter(Boolean);
  return partes.length > 0 ? partes.join(' · ') : 'Destino não informado';
}

function mensagemDeErro(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return fallback;
}

/** Linha de endereço a partir do destino resolvido (ou do cliente). */
function enderecoDaEntrega(p: Entrega): string {
  const d = p.destino;
  const partes = [d?.endereco, d?.cidade, d?.uf].filter(Boolean);
  if (partes.length > 0) return partes.join(', ');
  if (p.propriedadeCodigo) {
    return [`Propriedade ${p.propriedadeCodigo}`, p.cidadeCliente]
      .filter(Boolean)
      .join(' · ');
  }
  return p.cidadeCliente || 'Endereço não informado';
}

function IconePin(): React.ReactElement {
  return (
    <svg
      viewBox="0 0 16 16"
      className="mt-0.5 h-4 w-4 shrink-0 text-mata"
      aria-hidden="true"
    >
      <path
        fill="currentColor"
        d="M8 1.5a4 4 0 0 0-4 4c0 2.8 4 8 4 8s4-5.2 4-8a4 4 0 0 0-4-4Zm0 5.6a1.6 1.6 0 1 1 0-3.2 1.6 1.6 0 0 1 0 3.2Z"
      />
    </svg>
  );
}

function IconeMapa(): React.ReactElement {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        d="M6 2.5 2 4v9.5l4-1.5 4 1.5 4-1.5V4l-4 1.5L6 2.5Z"
      />
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        d="M6 2.5v9.5M10 5.5V15"
      />
    </svg>
  );
}

/** Carga conferida: todos os itens marcados. Viagem sem itens não trava. */
function viagemSeparada(e: Entrega): boolean {
  return e.itens.every((i) => i.separado);
}

export function RotaDoDia(): React.ReactElement {
  const queryClient = useQueryClient();
  const [confirmando, setConfirmando] = useState<Entrega | null>(null);
  const [erroModal, setErroModal] = useState<string | null>(null);
  // "Não realizado" tem estado PRÓPRIO, separado da confirmação: são dois
  // modais diferentes e o erro de um não pode aparecer aberto no outro.
  const [naoRealizando, setNaoRealizando] = useState<Entrega | null>(null);
  const [erroNaoRealizado, setErroNaoRealizado] = useState<string | null>(null);
  // Cards com a lista de produtos aberta. Por entrega e local à tela: é
  // consulta de relance ("quantos sacos são desse cliente?"), não preferência
  // que valha guardar. Set por id porque o motorista pode querer duas abertas
  // para comparar na hora de descarregar.
  const [produtosAbertos, setProdutosAbertos] = useState<Set<string>>(
    () => new Set(),
  );
  // Id da entrega que ACABOU de ser confirmada. Guardar o id (e não a lista de
  // candidatas) é de propósito: a pergunta "qual é a próxima?" precisa ler a
  // lista viva depois do refetch, senão o motorista escolheria numa foto velha.
  // null = ninguém está sendo perguntado.
  const [perguntandoDepoisDe, setPerguntandoDepoisDe] = useState<string | null>(
    null,
  );
  // Erro de gravação da ORDEM, separado do erro da confirmação: a entrega já
  // está persistida no servidor quando isto aparece, então é aviso, não falha
  // de tela — e por isso vive fora do modal, num banner que se dispensa.
  const [erroOrdem, setErroOrdem] = useState<string | null>(null);
  // Viagem aguardando a confirmação de "Colocar em rota" (manda WhatsApp, por
  // isso pergunta antes) e o erro dessa confirmação, que vive no modal.
  const [pondoEmRota, setPondoEmRota] = useState<Entrega | null>(null);
  const [erroEmRota, setErroEmRota] = useState<string | null>(null);
  // Erro do OK de separação: banner dispensável, como o da ordem.
  const [erroAcao, setErroAcao] = useState<string | null>(null);

  // A rota do motorista lista VIAGENS (Onda 2): se o mesmo pedido sair em dois
  // caminhões, cada motorista vê só a sua carga, com a quantidade dele.
  const rotaQuery = useQuery({
    queryKey: ['minhas-entregas'],
    queryFn: ({ signal }) => api.listarMinhasEntregas(signal),
    refetchInterval: 60_000,
  });

  // Reservas de caminhão (oficina, buscar adubo na fábrica) numa query SEPARADA
  // das entregas: o endpoint devolve Reserva[], que não tem cliente, itens nem
  // pedidoId — juntar as duas listas num array só quebraria o clima e o Maps.
  // A falha aqui é silenciosa de propósito (ver bloco de reservas no JSX): a
  // rota de entregas é a função principal da tela e não pode cair com ela.
  const reservasQuery = useQuery({
    queryKey: ['minhas-reservas'],
    queryFn: ({ signal }) => api.minhasReservas(signal),
    refetchInterval: 60_000,
  });

  // A conclusão vai inteira para o servidor (entregues, restante, motivo,
  // observação): quem decide se é entrega parcial é `avaliarConclusao`, a mesma
  // função no modal e no serviço — a tela não reinterpreta nada.
  const entregaMutacao = useMutation({
    mutationFn: ({
      id,
      conclusao,
    }: {
      id: string;
      conclusao: ConclusaoEntrega;
    }) =>
      api.transicionarEntrega(id, {
        para: 'entregue',
        ...conclusao,
      }),
    onSuccess: (_entregue, variaveis) => {
      void queryClient.invalidateQueries({ queryKey: ['minhas-entregas'] });
      setConfirmando(null);
      setErroModal(null);
      // Momento exato do pedido da Natália: acabou de descarregar, sabe para
      // onde vai. A pergunta vem AQUI, e não num menu escondido.
      setPerguntandoDepoisDe(variaveis.id);
    },
    onError: (err) => {
      setErroModal(mensagemDeErro(err, 'Falha ao confirmar a entrega.'));
    },
  });

  // em_rota -> nao_realizado. Invalida a MESMA query da conclusão: a viagem
  // encerrada sai da lista no refetch. NÃO dispara a pergunta da próxima
  // parada: aquela pergunta nasceu do "acabou de descarregar", e aqui a carga
  // continua no caminhão — o motorista pode estar voltando, não seguindo.
  const naoRealizadoMutacao = useMutation({
    mutationFn: ({ id, motivo }: { id: string; motivo: string }) =>
      api.transicionarEntrega(id, { para: 'nao_realizado', motivo }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['minhas-entregas'] });
      setNaoRealizando(null);
      setErroNaoRealizado(null);
    },
    onError: (err) => {
      setErroNaoRealizado(
        mensagemDeErro(err, 'Falha ao marcar a entrega como não realizada.'),
      );
    },
  });

  // SAÍDA (02/12/2026): no app do motorista só existe "Colocar em rota", e
  // só depois que a separação teve OK no sistema principal (tela de
  // Separação). Natália: "só dar a opção de colocar em rota quando der ok na
  // separação no sistema principal". O motorista não separa por aqui. O
  // servidor também exige a viagem separada e só aceita as DELE e de HOJE.
  async function porEmRota(e: Entrega): Promise<void> {
    await api.transicionarEntrega(e.id, { para: 'em_rota' });
  }

  const emRotaMutacao = useMutation({
    mutationFn: (e: Entrega) => porEmRota(e),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['minhas-entregas'] });
      setPondoEmRota(null);
      setErroEmRota(null);
    },
    onError: (err) => {
      setErroEmRota(
        mensagemDeErro(err, 'Não foi possível pôr a viagem em rota.'),
      );
    },
  });

  // Gravação da ordem da parada. Sem mudança otimista de propósito: a ordem é
  // atribuída pelo SERVIDOR (incremental e idempotente), então adivinhar o
  // número na tela só criaria número piscando errado. O invalidate na mesma
  // queryKey da lista é o que faz o número aparecer sem recarregar a página.
  const proximaMutacao = useMutation({
    mutationFn: (id: string) => api.definirProximaEntrega(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['minhas-entregas'] });
      setErroOrdem(null);
      setPerguntandoDepoisDe(null);
    },
    onError: (err) => {
      // NÃO fecha nada e NÃO desfaz a confirmação: a entrega já foi para o
      // servidor; a ordem é acessório e pode ser tentada de novo depois.
      setErroOrdem(
        mensagemDeErro(err, 'Não foi possível gravar a ordem da parada.'),
      );
    },
  });

  // A lista já sai na ordem das paradas: sequenciadas primeiro, na sequência
  // que o motorista informou; as demais depois, por período e cliente.
  const entregas = useMemo(
    () => ordenarParadas(rotaQuery.data ?? []),
    [rotaQuery.data],
  );

  // Candidatas à próxima parada: o que sobrou do dia, menos a que acabou de ser
  // entregue (ela pode ainda estar no cache até o refetch chegar) e menos as que
  // JÁ estão na fila — apontar uma parada já sequenciada seria um toque sem
  // efeito, porque o servidor é idempotente.
  const candidatasProxima = useMemo(() => {
    if (perguntandoDepoisDe === null) return [];
    return entregas.filter(
      (e) => e.id !== perguntandoDepoisDe && e.ordemRota === null,
    );
  }, [entregas, perguntandoDepoisDe]);

  // Clima por parada da rota (entregas em rota têm data agendada).
  const idsClima = useMemo(() => entregas.map((e) => e.pedidoId), [entregas]);
  const idsClimaKey = useMemo(
    () => idsClima.slice().sort().join(','),
    [idsClima],
  );
  const climaQuery = useQuery({
    queryKey: ['clima-rota', idsClimaKey],
    queryFn: ({ signal }) => api.climaLote(idsClima, signal),
    enabled: idsClima.length > 0,
    staleTime: 30 * 60 * 1000,
  });
  const climaPorPedido = climaQuery.data ?? {};

  // CARGAS (02/12/2026): a rota agrupada pela carga do caminhão — carrega,
  // sai, entrega, volta. A carga vem do servidor (cargas.ts); sem ela (falha
  // ou dado antigo) cai num grupo só, sem cabeçalho, como a lista de antes.
  const gruposCarga = useMemo(() => {
    const mapa = new Map<
      string,
      {
        chave: string;
        data: string;
        carga: Entrega['carga'];
        entregas: Entrega[];
      }
    >();
    for (const e of entregas) {
      const chave = e.carga
        ? `${e.dataAgendada}|${e.caminhaoId}|${e.carga.numero}`
        : 'sem-carga';
      const g = mapa.get(chave) ?? {
        chave,
        data: e.dataAgendada,
        carga: e.carga ?? null,
        entregas: [],
      };
      g.entregas.push(e);
      mapa.set(chave, g);
    }
    return [...mapa.values()].sort((a, b) => {
      if (!a.carga) return 1;
      if (!b.carga) return -1;
      if (a.data !== b.data) return a.data < b.data ? -1 : 1;
      return a.carga.numero - b.carga.numero;
    });
  }, [entregas]);

  // Aberta por padrão: a primeira carga e a que já está na estrada. As
  // seguintes ficam recolhidas para a tela não ficar comprida; um toque abre.
  const [gruposAlternados, setGruposAlternados] = useState<Set<string>>(
    () => new Set(),
  );
  function grupoAberto(g: {
    chave: string;
    carga: Entrega['carga'];
    entregas: Entrega[];
  }): boolean {
    const padrao =
      !g.carga ||
      g.chave === gruposCarga[0]?.chave ||
      g.entregas.some((e) => e.status === 'em_rota');
    return gruposAlternados.has(g.chave) ? !padrao : padrao;
  }
  function alternarGrupo(chave: string) {
    setGruposAlternados((atual) => {
      const novo = new Set(atual);
      if (novo.has(chave)) novo.delete(chave);
      else novo.add(chave);
      return novo;
    });
  }

  // Ações da carga inteira: uma chamada por viagem, em sequência, nas MESMAS
  // rotas do card (o servidor valida cada uma como sempre).
  const [cargaEmRota, setCargaEmRota] = useState<Entrega[] | null>(null);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const cargaMutacao = useMutation({
    mutationFn: async ({ entregas: lista }: { entregas: Entrega[] }) => {
      for (const e of lista) await porEmRota(e);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['minhas-entregas'] });
      setCargaEmRota(null);
      setErroCarga(null);
    },
    onError: (err) => {
      // Uma parte pode ter saído: o refetch mostra o que ficou de verdade.
      void queryClient.invalidateQueries({ queryKey: ['minhas-entregas'] });
      setErroCarga(
        mensagemDeErro(err, 'Não foi possível pôr a viagem inteira em rota.'),
      );
    },
  });

  function abrirConfirmacao(p: Entrega) {
    setErroModal(null);
    setConfirmando(p);
  }

  function abrirNaoRealizado(p: Entrega) {
    setErroNaoRealizado(null);
    setNaoRealizando(p);
  }

  function alternarProdutos(id: string) {
    setProdutosAbertos((atual) => {
      const novo = new Set(atual);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });
  }

  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <div className="flex items-center justify-between gap-3 border-b border-linha bg-creme-50/70 px-4 py-2.5 backdrop-blur sm:px-6">
        <div className="flex items-baseline gap-2 text-sm">
          <h2 className="font-display text-base font-semibold text-mata-escuro">
            Rota do dia
          </h2>
          <span className="text-pedra">·</span>
          <span className="text-tinta-suave">
            {entregas.length === 1
              ? '1 entrega'
              : `${entregas.length} entregas`}
          </span>
          {rotaQuery.isFetching && (
            <span className="text-xs text-pedra">atualizando…</span>
          )}
        </div>
      </div>

      <main className="flex-1 overflow-y-auto scroll-suave">
        <div className="mx-auto max-w-xl px-4 py-5 sm:px-6">
          {/*
            Bloco das reservas ANTES da lista de entregas e FORA do encadeamento
            de estados dela: se a consulta de entregas falhar ou estiver
            carregando, o motorista ainda vê que o caminhão dele está reservado.
            Sem reserva (ou com erro na consulta) o bloco simplesmente não
            existe — nada de "nenhuma reserva" gastando tela de celular.
          */}
          {/*
            Erro de ORDEM: banner dispensável, no fluxo da página, nunca modal.
            A entrega que ele acabou de confirmar já está gravada — derrubar a
            tela ou reabrir o modal aqui faria o motorista achar que perdeu a
            entrega.
          */}
          {erroOrdem !== null && (
            <div
              role="alert"
              className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-terra/30 bg-terra-claro px-3 py-2 text-sm text-terra-escuro"
            >
              <span>
                {erroOrdem} A entrega já foi confirmada — você pode marcar a
                próxima parada quando quiser.
              </span>
              <button
                type="button"
                onClick={() => setErroOrdem(null)}
                className="shrink-0 text-xs font-bold uppercase tracking-wide underline"
              >
                ok
              </button>
            </div>
          )}

          {erroAcao !== null && (
            <div
              role="alert"
              className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-terra/30 bg-terra-claro px-3 py-2 text-sm text-terra-escuro"
            >
              <span>{erroAcao}</span>
              <button
                type="button"
                onClick={() => setErroAcao(null)}
                className="shrink-0 text-xs font-bold uppercase tracking-wide underline"
              >
                ok
              </button>
            </div>
          )}

          <ReservasDoCaminhao reservas={reservasQuery.data ?? []} />

          {rotaQuery.isLoading ? (
            <p className="py-16 text-center text-sm text-tinta-suave">
              Carregando suas entregas…
            </p>
          ) : rotaQuery.isError ? (
            <div className="flex flex-col items-center gap-3 py-16 text-sm text-tinta-suave">
              <p>
                {rotaQuery.error instanceof Error
                  ? rotaQuery.error.message
                  : 'Não foi possível carregar a rota.'}
              </p>
              <button
                type="button"
                onClick={() => void rotaQuery.refetch()}
                className="rounded-lg border border-linha bg-papel px-3 py-1.5 text-xs font-semibold text-tinta-suave hover:border-mata/30 hover:text-mata"
              >
                Tentar novamente
              </button>
            </div>
          ) : entregas.length === 0 ? (
            <div className="py-20 text-center">
              <p className="font-display text-lg text-mata-escuro">
                Nenhuma entrega para hoje.
              </p>
              <p className="mt-1 text-sm text-tinta-suave">
                Quando a logística despachar um pedido para você, ele aparece
                aqui.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {gruposCarga.map((g) => {
                const aberto = grupoAberto(g);
                const paraRota = g.entregas.filter(
                  (e) => e.status === 'agendada' && viagemSeparada(e),
                );
                const aguardando = g.entregas.filter(
                  (e) => e.status === 'agendada' && !viagemSeparada(e),
                ).length;
                return (
                  <section key={g.chave}>
                    {g.carga && (
                      <div className="mb-2 rounded-xl border border-mata/30 bg-folha-claro/60 p-3">
                        <button
                          type="button"
                          onClick={() => alternarGrupo(g.chave)}
                          aria-expanded={aberto}
                          className="flex w-full items-center justify-between gap-2 text-left"
                        >
                          <span className="font-display text-sm font-bold uppercase tracking-wide text-mata-escuro">
                            <span
                              aria-hidden="true"
                              className={`mr-1 inline-block transition-transform ${aberto ? 'rotate-90' : ''}`}
                            >
                              ›
                            </span>
                            {g.carga.numero}ª viagem
                            {g.carga.nome ? ` · ${g.carga.nome}` : ''}
                            {g.data !== hojeISO() &&
                              ` · ${formatarData(g.data)}`}
                          </span>
                          <span className="shrink-0 text-xs font-semibold text-mata-escuro">
                            {g.carga.concluidas} de {g.carga.paradas} concluídas
                          </span>
                        </button>
                        <p className="mt-1 text-xs text-tinta-suave">
                          {(g.carga.pesoKg / 1000).toLocaleString('pt-BR', {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1,
                          })}
                          {g.carga.capacidadeKg > 0 &&
                            ` de ${(g.carga.capacidadeKg / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`}{' '}
                          t ·{' '}
                          {g.carga.paradas === 1
                            ? '1 parada'
                            : `${g.carga.paradas} paradas`}
                        </p>
                        {/* Ações da CARGA inteira, num toque: é assim que o
                            caminhão sai — carregado de uma vez. As ações por
                            pedido continuam nos cards. */}
                        {aberto && paraRota.length > 0 && (
                          <div className="mt-2">
                            <button
                              type="button"
                              onClick={() => {
                                setErroCarga(null);
                                setCargaEmRota(paraRota);
                              }}
                              className="w-full rounded-lg bg-mata px-3 py-2.5 text-sm font-bold text-creme-50 transition hover:bg-mata-escuro"
                            >
                              Colocar a viagem em rota ({paraRota.length})
                            </button>
                          </div>
                        )}
                        {aberto && aguardando > 0 && (
                          <p className="mt-2 text-xs font-semibold text-trigo-escuro">
                            {aguardando === 1
                              ? '1 viagem aguardando a separação'
                              : `${aguardando} viagens aguardando a separação`}
                          </p>
                        )}
                      </div>
                    )}
                    {aberto && (
                      <ul className="space-y-3">
                        {g.entregas.map((p) => (
                          <li
                            key={p.id}
                            className="animate-sobe rounded-xl border border-linha bg-papel p-4 shadow-carta"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex min-w-0 items-start gap-2.5">
                                {/*
                        A POSIÇÃO da parada, grande, à esquerda do nome: é o que
                        o motorista procura de relance com o caminhão parado.
                        Sem ordem, nenhum número aparece — e nada de "?" ou de
                        cor de alerta, porque não sequenciado é o estado NORMAL
                        antes de alguém sequenciar, não pendência.
                      */}
                                {p.ordemRota !== null && (
                                  <span
                                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-mata font-display text-lg font-bold text-creme-50"
                                    aria-label={`Parada ${p.ordemRota}`}
                                  >
                                    {p.ordemRota}
                                  </span>
                                )}
                                <h3 className="font-display text-base font-semibold leading-tight text-tinta">
                                  {p.clienteNome ||
                                    p.clienteCodigo ||
                                    'Cliente'}
                                </h3>
                              </div>
                              <TagPedido
                                numero={p.orixNumero}
                                parcial={p.pedidoParcial}
                              />
                            </div>

                            <p className="mt-2 flex items-start gap-1.5 text-sm text-tinta-suave">
                              <IconePin />
                              <span>{enderecoDaEntrega(p)}</span>
                            </p>

                            {/* Recado de quem agendou: inteiro, sem cortar — é para o
                      motorista ler antes de sair. */}
                            <ObservacaoAgendamento
                              texto={p.observacaoAgendamento}
                              status={p.status}
                              className="mt-2"
                            />

                            {climaPorPedido[p.pedidoId]?.disponivel && (
                              <div className="mt-1.5 pl-5">
                                <ClimaResumo
                                  variant="badge"
                                  previsao={climaPorPedido[p.pedidoId]}
                                />
                              </div>
                            )}

                            {/*
                    Produtos atrás de um BOTÃO, não do cartão inteiro clicável —
                    pelo mesmo motivo da "próxima parada" abaixo: o cartão tem
                    Maps, Confirmar e Não realizado, e um toque para ver produto
                    não pode cair num deles. O botão ocupa a linha inteira da
                    contagem (alvo de toque de 44px de altura no celular) e o
                    peso continua ao lado, como antes.
                  */}
                            <div className="mt-2 flex items-center justify-between gap-2 text-xs text-tinta-suave">
                              {p.itens.length === 0 ? (
                                <span>Sem itens</span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => alternarProdutos(p.id)}
                                  aria-expanded={produtosAbertos.has(p.id)}
                                  aria-controls={`produtos-${p.id}`}
                                  className="-my-2 -ml-2 flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-sm font-semibold text-mata transition hover:bg-folha-claro"
                                >
                                  <span
                                    aria-hidden="true"
                                    className={`inline-block transition-transform ${
                                      produtosAbertos.has(p.id)
                                        ? 'rotate-90'
                                        : ''
                                    }`}
                                  >
                                    ›
                                  </span>
                                  {produtosAbertos.has(p.id)
                                    ? 'Esconder produtos'
                                    : `Ver produtos (${p.itens.length})`}
                                </button>
                              )}
                              {p.pesoTotalKg !== null && (
                                <span className="font-display text-sm font-semibold text-mata-escuro">
                                  {(p.pesoTotalKg / 1000).toLocaleString(
                                    'pt-BR',
                                    {
                                      minimumFractionDigits: 1,
                                      maximumFractionDigits: 1,
                                    },
                                  )}{' '}
                                  t
                                </span>
                              )}
                            </div>

                            {/*
                    Lista no molde do detalhe do card da logística
                    (EntregaDetalheModal): quantidade primeiro, em negrito, e o
                    nome depois — é o que o motorista confere contra o que está
                    descendo do caminhão. São os itens DESTA viagem: se o pedido
                    saiu em dois caminhões, aqui está só a parte dele.
                  */}
                            {produtosAbertos.has(p.id) &&
                              p.itens.length > 0 && (
                                <ul
                                  id={`produtos-${p.id}`}
                                  className="mt-2 divide-y divide-linha/70 rounded-xl border border-linha"
                                >
                                  {p.itens.map((item) => (
                                    <li
                                      key={item.id}
                                      className="flex items-start gap-2 px-3 py-2 text-sm"
                                    >
                                      <span className="w-16 shrink-0 text-right font-bold tabular-nums text-mata-escuro">
                                        {formatarQuantidade(item.qtd)}
                                      </span>
                                      <span className="min-w-0 flex-1 text-tinta">
                                        {item.nomeProduto || item.produtoCodigo}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              )}

                            {/*
                    Segunda porta para sequenciar, fora do pós-confirmação: o
                    motorista pode querer marcar a próxima parada a qualquer
                    momento (na fila da balança, antes de sair). Botão explícito
                    em vez de "cartão inteiro clicável": o cartão já tem o Maps e
                    o Confirmar, e um toque errado no volante não pode mexer na
                    rota sem o cara ter pedido.
                  */}
                            {p.ordemRota === null && (
                              <button
                                type="button"
                                onClick={() => proximaMutacao.mutate(p.id)}
                                disabled={proximaMutacao.isPending}
                                className="mt-3 w-full rounded-lg border border-dashed border-pedra/70 px-3 py-2 text-xs font-semibold text-tinta-suave transition hover:border-mata/40 hover:text-mata disabled:opacity-60"
                              >
                                {proximaMutacao.isPending &&
                                proximaMutacao.variables === p.id
                                  ? 'Marcando…'
                                  : 'Marcar como próxima parada'}
                              </button>
                            )}

                            <div className="mt-3 flex flex-col gap-2 border-t border-linha/70 pt-3 sm:flex-row">
                              <a
                                href={linkGoogleMaps(p)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center justify-center gap-1.5 rounded-lg border border-mata/30 bg-creme-50 px-3 py-2.5 text-sm font-semibold text-mata transition hover:bg-folha-claro sm:flex-1"
                              >
                                <IconeMapa />
                                Abrir no Maps
                              </a>
                              {/*
                      Também só em em_rota. A lista traz as viagens `agendada` do
                      dia (o motorista vê o que vem pela frente), mas elas ainda
                      não saíram do galpão: confirmar uma delas era um 409 do
                      servidor — e, com o formulário das quantidades, um 409
                      DEPOIS de o motorista digitar tudo.
                    */}
                              {/*
                      Agendada: o caminho é separar e depois pôr em rota, um
                      botão de cada vez, para o motorista não pular a conferência.
                    */}
                              {p.status === 'em_rota' ? (
                                <button
                                  type="button"
                                  onClick={() => abrirConfirmacao(p)}
                                  className="rounded-lg bg-mata px-3 py-2.5 text-sm font-bold text-creme-50 transition hover:bg-mata-escuro sm:flex-1"
                                >
                                  Confirmar entrega
                                </button>
                              ) : viagemSeparada(p) ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setErroEmRota(null);
                                    setPondoEmRota(p);
                                  }}
                                  className="rounded-lg bg-mata px-3 py-2.5 text-sm font-bold text-creme-50 transition hover:bg-mata-escuro sm:flex-1"
                                >
                                  Colocar em rota
                                </button>
                              ) : (
                                <span className="flex items-center justify-center rounded-lg border border-trigo/40 bg-trigo-claro px-3 py-2.5 text-sm font-semibold text-trigo-escuro sm:flex-1">
                                  Aguardando separação
                                </span>
                              )}
                              {/*
                      Só em em_rota: é a única origem de nao_realizado na máquina
                      de estados (entrega-state-machine). A lista também traz
                      viagens `agendada` do dia, e nelas o botão só renderia um
                      422. Secundário e em contorno vermelho, como no Quadro:
                      é o desfecho excepcional, não pode competir com o
                      Confirmar pelo polegar.
                    */}
                              {p.status === 'em_rota' && (
                                <button
                                  type="button"
                                  onClick={() => abrirNaoRealizado(p)}
                                  className="rounded-lg border border-brasa/40 px-3 py-2.5 text-sm font-semibold text-brasa transition hover:bg-brasa-claro sm:flex-1"
                                >
                                  Não realizado
                                </button>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/*
        key por id: o modal guarda as quantidades digitadas em estado interno,
        inicializado uma vez. Sem a key, fechar um e abrir outro no mesmo
        render herdaria os números da entrega anterior.
      */}
      {confirmando && (
        <ConcluirEntregaModal
          key={confirmando.id}
          entrega={confirmando}
          enviando={entregaMutacao.isPending}
          erro={erroModal}
          aviso={AVISO_WHATSAPP}
          onConfirmar={(conclusao) =>
            entregaMutacao.mutate({ id: confirmando.id, conclusao })
          }
          onCancelar={() => {
            if (!entregaMutacao.isPending) {
              setConfirmando(null);
              setErroModal(null);
            }
          }}
        />
      )}

      {pondoEmRota && (
        <ConfirmacaoModal
          titulo="Colocar em rota?"
          subtitulo={pondoEmRota.clienteNome || pondoEmRota.clienteCodigo}
          descricao="A viagem sai para entrega e o cliente recebe um WhatsApp avisando que a carga está a caminho."
          rotuloConfirmar="Colocar em rota"
          enviando={emRotaMutacao.isPending}
          erro={erroEmRota}
          onConfirmar={() => emRotaMutacao.mutate(pondoEmRota)}
          onCancelar={() => {
            if (!emRotaMutacao.isPending) {
              setPondoEmRota(null);
              setErroEmRota(null);
            }
          }}
        />
      )}

      {cargaEmRota && (
        <ConfirmacaoModal
          titulo="Colocar a viagem em rota?"
          subtitulo={
            cargaEmRota.length === 1
              ? '1 viagem'
              : `${cargaEmRota.length} viagens`
          }
          descricao="Todos os pedidos desta viagem saem para entrega, e cada cliente recebe um WhatsApp avisando que a carga está a caminho."
          rotuloConfirmar="Colocar em rota"
          enviando={cargaMutacao.isPending}
          erro={erroCarga}
          onConfirmar={() => cargaMutacao.mutate({ entregas: cargaEmRota })}
          onCancelar={() => {
            if (!cargaMutacao.isPending) {
              setCargaEmRota(null);
              setErroCarga(null);
            }
          }}
        />
      )}

      {naoRealizando && (
        <NaoRealizadoModal
          key={naoRealizando.id}
          entrega={naoRealizando}
          enviando={naoRealizadoMutacao.isPending}
          erro={erroNaoRealizado}
          onConfirmar={(motivo) =>
            naoRealizadoMutacao.mutate({ id: naoRealizando.id, motivo })
          }
          onCancelar={() => {
            if (!naoRealizadoMutacao.isPending) {
              setNaoRealizando(null);
              setErroNaoRealizado(null);
            }
          }}
        />
      )}

      {/*
        Só pergunta se ainda houver parada sem sequência para apontar: se tudo o
        que sobrou já está na fila, a resposta já é conhecida e a pergunta seria
        um obstáculo entre o motorista e a estrada.
      */}
      {perguntandoDepoisDe !== null && candidatasProxima.length > 0 && (
        <ProximaParadaSheet
          candidatas={candidatasProxima}
          gravandoId={
            proximaMutacao.isPending ? (proximaMutacao.variables ?? null) : null
          }
          erro={erroOrdem}
          onEscolher={(id) => proximaMutacao.mutate(id)}
          onDepois={() => setPerguntandoDepoisDe(null)}
        />
      )}
    </div>
  );
}

/**
 * "Qual é a próxima?" — logo depois de confirmar uma entrega.
 *
 * Regras que vêm do uso real (motorista no celular, às vezes sem sinal):
 *  - UM TOQUE por opção; nada de escolher e depois confirmar;
 *  - dá para sair sem escolher ("Depois"), inclusive tocando fora — ninguém
 *    fica preso num modal na beira da estrada;
 *  - o erro aparece dentro do painel E fica no banner da página, para o caso de
 *    ele fechar o painel antes de ler.
 */
function ProximaParadaSheet({
  candidatas,
  gravandoId,
  erro,
  onEscolher,
  onDepois,
}: {
  candidatas: Entrega[];
  gravandoId: string | null;
  erro: string | null;
  onEscolher: (id: string) => void;
  onDepois: () => void;
}): React.ReactElement {
  const gravando = gravandoId !== null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-mata-escuro/30 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Qual é a próxima parada"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !gravando) onDepois();
      }}
    >
      <div className="max-h-[85vh] w-full max-w-md animate-sobe overflow-y-auto rounded-t-xl2 bg-papel p-5 shadow-flutua sm:rounded-xl2">
        <h2 className="font-display text-lg font-semibold text-mata-escuro">
          Qual é a próxima parada?
        </h2>
        <p className="mt-0.5 text-sm text-tinta-suave">
          Toque no cliente para onde você vai agora. A logística passa a ver a
          sua sequência.
        </p>

        {erro !== null && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-terra/30 bg-terra-claro px-3 py-2 text-sm text-terra-escuro"
          >
            {erro}
          </div>
        )}

        <ul className="mt-4 space-y-2">
          {candidatas.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onEscolher(c.id)}
                disabled={gravando}
                className="w-full rounded-lg border border-linha bg-creme-50 px-3 py-3 text-left transition hover:border-mata/40 hover:bg-folha-claro disabled:opacity-60"
              >
                <span className="block font-display text-base font-semibold text-tinta">
                  {c.clienteNome || c.clienteCodigo || 'Cliente'}
                </span>
                <span className="mt-0.5 block text-sm text-tinta-suave">
                  {gravandoId === c.id ? 'Marcando…' : enderecoDaEntrega(c)}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <button
          type="button"
          onClick={onDepois}
          disabled={gravando}
          className="mt-4 w-full rounded-lg border border-linha px-4 py-2.5 text-sm font-semibold text-tinta-suave transition hover:bg-creme-50 disabled:opacity-60"
        >
          Depois
        </button>
      </div>
    </div>
  );
}

/**
 * Reservas do caminhão do motorista, SOMENTE LEITURA (decisão do David): ele
 * precisa saber que o caminhão vai para a oficina amanhã e nada além disso —
 * sem confirmar, editar ou cancelar. O visual é deliberadamente diferente do
 * card de entrega (tracejado, fundo creme, sem cor de status) para que ninguém
 * confunda "vou à oficina" com "tenho uma entrega".
 */
function ReservasDoCaminhao({
  reservas,
}: {
  reservas: Reserva[];
}): React.ReactElement | null {
  const hoje = hojeISO();
  if (reservas.length === 0) return null;

  return (
    <section className="mb-5" aria-label="Reservas do caminhão">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-tinta-suave">
        Caminhão reservado
      </h3>
      <ul className="space-y-3">
        {reservas.map((r) => {
          const eHoje = r.dataAgendada === hoje;
          return (
            <li
              key={r.id}
              className="animate-sobe rounded-xl border-2 border-dashed border-pedra/70 bg-creme-100 p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <h4 className="font-display text-lg font-semibold leading-tight text-tinta">
                  {r.servico}
                  {r.viagemNumero != null && ` · ${r.viagemNumero}ª viagem`}
                </h4>
                {eHoje && (
                  <span className="shrink-0 rounded-md bg-tinta px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-creme-50">
                    Hoje
                  </span>
                )}
              </div>

              <p className="mt-1.5 text-base font-semibold text-tinta-suave">
                {eHoje ? 'Hoje' : formatarData(r.dataAgendada)} ·{' '}
                {ROTULO_PERIODO[r.periodo]}
              </p>

              <p className="mt-2 flex items-start gap-1.5 text-base text-tinta-suave">
                <IconePin />
                <span>{destinoDaReserva(r)}</span>
              </p>

              {r.produtos && (
                <p className="mt-2 text-sm text-tinta-suave">
                  Produtos: {r.produtos}
                </p>
              )}

              <p className="mt-3 border-t border-pedra/30 pt-2 text-sm text-tinta-suave">
                Caminhão:{' '}
                <span className="font-semibold text-tinta">
                  {r.caminhaoNome || '—'}
                </span>
              </p>

              {/* Concluir só a de hoje — mesma trava do servidor e do "Colocar
                  em rota": a reserva de amanhã não pode ser dada como feita. */}
              {r.concluidaEm && (
                <div className="mt-3">
                  <SeloReservaConcluida />
                </div>
              )}
              {eHoje && (
                <div className="mt-3">
                  <BotaoConcluirReserva
                    reservaId={r.id}
                    concluida={r.concluidaEm !== null}
                    grande
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
