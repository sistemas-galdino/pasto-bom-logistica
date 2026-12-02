// [AGENTE API] Carga: peso dos produtos, ocupação dos caminhões e as travas
// pedidas pelo Johnny na reunião de 25/06/2026.
//
// Modelo do domínio (definido na reunião):
//   - Uma entrega é agendada num SLOT = (data, período) — período é manhã/tarde,
//     nunca horário.
//   - No agendamento escolhe-se motorista E caminhão, SEPARADAMENTE.
//   - Dentro de um slot, o par motorista<->caminhão é ÚNICO: um caminhão não sai
//     com dois motoristas, e um motorista não leva dois caminhões. Várias
//     entregas compartilham o mesmo par — isso É a rota.
//   - A soma do peso das entregas de um caminhão no slot é MOSTRADA em toda
//     tela (agenda, quadro, modal de agendar) e não recusa nada. Quem recusa é
//     o teto de QUANTIDADE de viagens por dia (migração 0020). Decisão da
//     Natália em 27/08/2026 — ver validarCargaDoAgendamento.
//
// O peso vem da tabela `produtos_peso` (peso UNITÁRIO por produto), preenchida
// pelo parser do nome (origem='auto') ou digitada pela equipe (origem='manual').
// O campo `peso` da API do Órix é inutilizável — ver packages/shared/src/peso.ts.

import {
  avaliarViagensDoDia,
  limiteVigente,
  montarCargasDoDia,
  type ViagensDoDia,
  pesoDoNomeProduto,
  type CargaDaEntrega,
  type EscolhaViagem,
  type ParadaCarga,
  type StatusEntrega,
  type ItemPedido,
  type LimiteCaminhao,
  type OrigemPeso,
  type PeriodoEntrega,
} from '@pastobom/shared';

import { selecionarEmLotes } from '../db/lotes.js';
import { supabase } from '../db/supabase.js';
import { log } from '../log.js';
import { TransicaoError } from './erros.js';

// ---------------------------------------------------------------------------
// Peso
// ---------------------------------------------------------------------------

/** O que se sabe do peso de um produto, além do número. */
export interface PesoDetalhado {
  kg: number;
  origem: OrigemPeso;
  atualizadoEm: string | null;
}

/**
 * Peso de cada produto informado, com a procedência.
 *
 * A origem importa na tela de agendamento: peso 'manual' foi a equipe que
 * digitou, então é uma sugestão a conferir (a soja nunca vem com o mesmo peso);
 * peso 'auto' saiu do nome do produto e não precisa de aval humano nenhum.
 */
export async function lerPesosDetalhados(
  codigos: string[],
): Promise<Map<string, PesoDetalhado>> {
  const unicos = [...new Set(codigos.filter((c) => c.length > 0))];
  if (unicos.length === 0) return new Map();

  const { data, error } = await selecionarEmLotes(unicos, (lote) =>
    supabase
      .from('produtos_peso')
      .select('produto_codigo, peso_kg, origem, atualizado_em')
      .in('produto_codigo', lote),
  );

  if (error) {
    log.warn(`[carga] Falha ao ler pesos de produtos: ${error.message}`);
    return new Map();
  }

  const mapa = new Map<string, PesoDetalhado>();
  for (const r of data ?? []) {
    const kg = Number(r.peso_kg);
    if (!Number.isFinite(kg)) continue;
    mapa.set(r.produto_codigo as string, {
      kg,
      origem: r.origem === 'manual' ? 'manual' : 'auto',
      atualizadoEm: (r.atualizado_em as string | null) ?? null,
    });
  }
  return mapa;
}

/** Peso unitário conhecido de cada produto informado (código -> kg). */
export async function lerPesosProdutos(
  codigos: string[],
): Promise<Map<string, number>> {
  const detalhado = await lerPesosDetalhados(codigos);
  return new Map([...detalhado].map(([codigo, p]) => [codigo, p.kg]));
}

/**
 * Grava o peso digitado pela equipe (origem='manual'), sobrescrevendo o que
 * havia. É a porta do agendamento e da correção avulsa na rota de produtos.
 *
 * Sobrescrever é o comportamento certo AGORA que a viagem congela o próprio
 * peso (migração 0019): o cadastro guarda só o último valor informado, para
 * sugerir no próximo pedido. Nenhuma entrega já feita se mexe.
 */
export async function gravarPesosManuais(
  pesos: {
    produtoCodigo: string;
    nomeProduto?: string | null;
    pesoKg: number;
  }[],
  usuarioId: string | null,
): Promise<void> {
  const agora = new Date().toISOString();
  const linhas = pesos
    .filter((p) => p.produtoCodigo && Number.isFinite(p.pesoKg) && p.pesoKg > 0)
    .map((p) => {
      const linha: Record<string, unknown> = {
        produto_codigo: p.produtoCodigo,
        peso_kg: p.pesoKg,
        origem: 'manual',
        atualizado_em: agora,
        atualizado_por: usuarioId,
      };
      // `nome_produto` só entra quando se sabe: mandar null apagaria um nome já
      // gravado, e o upsert não tem como distinguir "não sei" de "apague".
      if (p.nomeProduto) linha.nome_produto = p.nomeProduto;
      return linha;
    });

  if (linhas.length === 0) return;

  const { error } = await supabase
    .from('produtos_peso')
    .upsert(linhas, { onConflict: 'produto_codigo' });

  if (error) {
    throw new TransicaoError(
      500,
      'erro_banco',
      `Falha ao gravar o peso do produto: ${error.message}`,
    );
  }
}

/**
 * Peso total da carga de um pedido, em kg.
 * `null` se ALGUM item ainda não tem peso — aí o pedido não pode ser agendado
 * enquanto a equipe não completar (era o "ó Johnny, falta esses produtos").
 */
export function pesoTotalDoPedido(itens: ItemPedido[]): number | null {
  if (itens.length === 0) return 0;
  let total = 0;
  for (const item of itens) {
    if (item.pesoUnitKg === null) return null;
    total += item.pesoUnitKg * item.qtd;
  }
  return Math.round(total * 1000) / 1000;
}

/** Itens do pedido que ainda estão sem peso (os que travam o agendamento). */
export function itensSemPeso(itens: ItemPedido[]): ItemPedido[] {
  return itens.filter((i) => i.pesoUnitKg === null);
}

/**
 * Para produtos ainda desconhecidos, tenta extrair o peso do NOME e grava com
 * origem='auto'. Nunca sobrescreve um peso já existente (em especial os
 * 'manual', que são a correção humana). Chamado pela ingestão — assim o
 * cadastro se auto-completa sozinho conforme os pedidos chegam.
 */
export async function semearPesosAuto(
  produtos: { codigo: string; nome: string }[],
): Promise<number> {
  const porCodigo = new Map<string, string>();
  for (const p of produtos) {
    if (p.codigo) porCodigo.set(p.codigo, p.nome);
  }
  if (porCodigo.size === 0) return 0;

  const jaConhecidos = await lerPesosProdutos([...porCodigo.keys()]);

  const novos: {
    produto_codigo: string;
    nome_produto: string;
    peso_kg: number;
    origem: 'auto';
  }[] = [];

  for (const [codigo, nome] of porCodigo) {
    if (jaConhecidos.has(codigo)) continue;
    const kg = pesoDoNomeProduto(nome);
    if (kg === null) continue; // sem embalagem no nome -> fica para o cadastro manual
    novos.push({
      produto_codigo: codigo,
      nome_produto: nome,
      peso_kg: kg,
      origem: 'auto',
    });
  }

  if (novos.length === 0) return 0;

  // onConflict ignora: se outro tick já inseriu (ou a equipe já corrigiu à mão),
  // o registro existente prevalece.
  const { error } = await supabase
    .from('produtos_peso')
    .upsert(novos, { onConflict: 'produto_codigo', ignoreDuplicates: true });

  if (error) {
    log.warn(`[carga] Falha ao semear pesos automáticos: ${error.message}`);
    return 0;
  }

  log.info(`[carga] ${novos.length} peso(s) inferido(s) do nome do produto.`);
  return novos.length;
}

// ---------------------------------------------------------------------------
// Ocupação de um slot (data + período)
// ---------------------------------------------------------------------------

/** Uso de um caminhão dentro de um slot. */
export interface UsoCaminhao {
  caminhaoId: string;
  usadoKg: number;
  motoristaIds: Set<string>;
  /** Viagens a cliente. RESERVA não entra aqui: ela não é entrega. */
  entregas: number;
  /**
   * Serviço da reserva que pediu o caminhão inteiro neste slot (ex.: "oficina"),
   * ou null. É o que faz a mensagem de erro dizer POR QUE o caminhão não pode
   * sair, em vez de um "indisponível" que ninguém sabe resolver.
   */
  bloqueadoPor: string | null;
}

interface LinhaSlot {
  id: string;
  motorista_id: string | null;
  caminhao_id: string | null;
}

interface LinhaReserva {
  id: string;
  servico: string;
  motorista_id: string | null;
  caminhao_id: string;
  peso_previsto_kg: number | string | null;
  bloqueia_caminhao: boolean;
}

/**
 * Reservas de caminhão vivas num slot (migração 0021).
 *
 * Degrada em vez de derrubar, no mesmo padrão de `lerLimitesDoCaminhao`: a
 * migração vai ao ar ANTES do deploy, então entre um e outro esta consulta pode
 * falhar — e uma falha aqui não pode impedir a equipe de agendar cliente, que é
 * a operação principal. O preço da degradação é uma reserva que deixa de
 * bloquear, e não o quadro parado.
 */
async function lerReservasDoSlot(
  data: string,
  periodo: PeriodoEntrega,
  ignorarReservaId?: string,
): Promise<LinhaReserva[]> {
  const { data: linhas, error } = await supabase
    .from('reservas')
    .select(
      'id, servico, motorista_id, caminhao_id, peso_previsto_kg, bloqueia_caminhao',
    )
    .eq('data_agendada', data)
    .eq('periodo', periodo)
    .eq('status', 'ativa');

  if (error) {
    log.error(
      `[carga] Falha ao ler as reservas de ${data}/${periodo}: ${error.message}`,
    );
    return [];
  }

  return ((linhas ?? []) as LinhaReserva[]).filter(
    (r) => r.id !== ignorarReservaId && r.caminhao_id,
  );
}

/** Entrada do mapa de ocupação, criando-a zerada na primeira vez. */
function pegarUso(
  uso: Map<string, UsoCaminhao>,
  caminhaoId: string,
): UsoCaminhao {
  const atual: UsoCaminhao = uso.get(caminhaoId) ?? {
    caminhaoId,
    usadoKg: 0,
    motoristaIds: new Set<string>(),
    entregas: 0,
    bloqueadoPor: null,
  };
  uso.set(caminhaoId, atual);
  return atual;
}

/**
 * Lê o que já está marcado num slot e soma o peso por caminhão.
 *
 * A partir da Onda 2 quem ocupa o caminhão é a ENTREGA, não o pedido — e o peso
 * é o das quantidades DAQUELA VIAGEM, não o do pedido inteiro. É essa mudança
 * que destrava a preocupação do Guto na reunião de 16/07: um pedido de 100
 * toneladas deixa de ser impossível de agendar, porque cada viagem pesa só o
 * que leva.
 *
 * `ignorar` exclui do cálculo a própria entrega OU a própria reserva que está
 * sendo editada — sem isso, reagendar competiria consigo mesmo pela capacidade.
 *
 * Só contam viagens vivas: 'agendada' e 'em_rota'. Entregue já saiu do caminhão;
 * nao_realizado voltou; cancelada nunca ocupou. Do lado das reservas, só 'ativa'.
 */
export async function ocupacaoDoSlot(
  data: string,
  periodo: PeriodoEntrega,
  ignorar?: { entregaId?: string; reservaId?: string },
): Promise<Map<string, UsoCaminhao>> {
  const uso = new Map<string, UsoCaminhao>();

  // As RESERVAS entram antes de tudo, de propósito: mais abaixo há um
  // early-return para o slot sem entrega nenhuma, e é justamente esse o caso da
  // manhã reservada para a oficina. Somar as reservas depois dele devolveria
  // mapa vazio e a reserva não bloquearia nada — a falha exata que esta feature
  // existe para evitar, e silenciosa.
  for (const r of await lerReservasDoSlot(data, periodo, ignorar?.reservaId)) {
    const atual = pegarUso(uso, r.caminhao_id);
    // Reserva sem peso ocupa o caminhão e o motorista, mas não desconta
    // tonelagem — é o caso da oficina, contra o da coleta de adubo.
    atual.usadoKg += Number(r.peso_previsto_kg) || 0;
    if (r.motorista_id) atual.motoristaIds.add(r.motorista_id);
    if (r.bloqueia_caminhao) atual.bloqueadoPor = r.servico;
  }

  const { data: linhas, error } = await supabase
    .from('entregas')
    .select('id, motorista_id, caminhao_id')
    .eq('data_agendada', data)
    .eq('periodo', periodo)
    .in('status', ['agendada', 'em_rota']);

  if (error) {
    throw new TransicaoError(
      500,
      'erro_banco',
      `Falha ao ler a ocupação do dia: ${error.message}`,
    );
  }

  const relevantes = ((linhas ?? []) as LinhaSlot[]).filter(
    (l) => l.id !== ignorar?.entregaId && l.caminhao_id,
  );
  // Devolve o que as reservas já acumularam, NÃO um mapa novo.
  if (relevantes.length === 0) return uso;

  // Peso de cada entrega: soma dos itens DA VIAGEM × peso unitário do produto.
  const ids = relevantes.map((l) => l.id);
  const { data: itens, error: errItens } = await supabase
    .from('entrega_itens')
    .select('entrega_id, produto_codigo, qtd, peso_unit_kg')
    .in('entrega_id', ids);

  if (errItens) {
    throw new TransicaoError(
      500,
      'erro_banco',
      `Falha ao ler os itens do dia: ${errItens.message}`,
    );
  }

  const pesos = await lerPesosProdutos(
    (itens ?? []).map((i) => (i.produto_codigo as string) ?? ''),
  );

  const pesoPorEntrega = new Map<string, number>();
  for (const item of itens ?? []) {
    const codigo = (item.produto_codigo as string) ?? '';
    // O peso CONGELADO da viagem manda (migração 0019). O cadastro é o fallback
    // das viagens agendadas antes dela. Sem nenhum dos dois, conta como 0 — a
    // trava de capacidade prefere subestimar a recusar uma viagem por um dado
    // que ninguém tem.
    const congelado = Number(item.peso_unit_kg);
    const unit = Number.isFinite(congelado)
      ? congelado
      : (pesos.get(codigo) ?? 0);
    const qtd = Number(item.qtd) || 0;
    const entregaId = item.entrega_id as string;
    pesoPorEntrega.set(
      entregaId,
      (pesoPorEntrega.get(entregaId) ?? 0) + unit * qtd,
    );
  }

  for (const l of relevantes) {
    const atual = pegarUso(uso, l.caminhao_id as string);
    atual.usadoKg += pesoPorEntrega.get(l.id) ?? 0;
    atual.entregas += 1;
    if (l.motorista_id) atual.motoristaIds.add(l.motorista_id);
  }
  return uso;
}

// ---------------------------------------------------------------------------
// Travas do agendamento
// ---------------------------------------------------------------------------

export interface Caminhao {
  id: string;
  nome: string;
  capacidadeKg: number;
  ativo: boolean;
}

/** Carrega um caminhão pelo id; 422 se não existir ou estiver inativo. */
export async function carregarCaminhao(id: string): Promise<Caminhao> {
  const { data, error } = await supabase
    .from('caminhoes')
    .select('id, nome, capacidade_kg, ativo')
    .eq('id', id)
    .maybeSingle<{
      id: string;
      nome: string;
      capacidade_kg: number | string;
      ativo: boolean;
    }>();

  if (error) {
    throw new TransicaoError(
      500,
      'erro_banco',
      `Falha ao carregar o caminhão: ${error.message}`,
    );
  }
  if (!data) {
    throw new TransicaoError(
      422,
      'caminhao_invalido',
      'Caminhão não encontrado.',
    );
  }
  if (!data.ativo) {
    throw new TransicaoError(
      422,
      'caminhao_inativo',
      `O caminhão ${data.nome} está inativo.`,
    );
  }
  return {
    id: data.id,
    nome: data.nome,
    capacidadeKg: Number(data.capacidade_kg) || 0,
    ativo: data.ativo,
  };
}

/**
 * Valida as travas de quem ocupa um caminhão num slot. Lança TransicaoError 422
 * com mensagem pronta para a tela.
 *
 *   1) o caminhão não pode estar reservado para outro serviço (oficina etc.);
 *   2) uma reserva exclusiva não pode cair sobre um caminhão que já tem viagem;
 *   3) número de entregas do caminhão no DIA, quando há limite configurado;
 *   4) o caminhão não pode sair com dois motoristas no mesmo slot;
 *   5) o motorista não pode levar dois caminhões no mesmo slot.
 *
 * O PESO NÃO ESTÁ NESTA LISTA, E ISSO É A DECISÃO — NÃO UM ESQUECIMENTO.
 * ---------------------------------------------------------------------------
 * Até 08/2026 havia aqui uma trava de capacidade: a soma do peso do slot não
 * podia passar de `caminhoes.capacidade_kg`. Ela saiu por decisão da Natália
 * com o consultor, na reunião de 27/08/2026:
 *
 *   "por mais que o consultor colocou que o cargo 816 pode ser agendado quatro
 *    vezes no dia, ele tá ainda seguindo a regra do peso. A hora que lotou o
 *    caminhão, ele não deixou agendar mais."
 *   "o peso não tem problema. Você pode deixar ele mostrando em todos os
 *    lugares, mostrando na agenda, mas que ele não seja um impeditivo de
 *    agendamento, mas que ele sinalize para ele se aquele caminhão já tá lotado
 *    ou não."
 *
 * O peso continua sendo CALCULADO e continua viajando na resposta da agenda
 * (`AgendaOcupacao.usadoKg`) — ele virou sinal, não porteiro. A comparação com
 * a capacidade vive em `avaliarCapacidade` (@pastobom/shared), um lugar só.
 *
 * CONSEQUÊNCIA QUE VOCÊ PRECISA SABER ANTES DE MEXER AQUI: caminhão SEM janela
 * em `caminhao_limites` não tem teto nenhum. Antes o peso o segurava; agora,
 * nada o segura. Isso é visível de propósito (a tela Caminhões marca "sem
 * teto") e NÃO deve ser resolvido inventando um default — ver
 * lerLimitesDoCaminhao.
 *
 * Ponto único: agendar, reagendar e reservar passam todos por aqui. Se você
 * criar outro caminho de escrita de `entregas` ou de `reservas`, chame esta
 * função — não copie as travas.
 */
export async function validarCargaDoAgendamento(args: {
  /** Entrega que está sendo criada/reagendada (excluída da ocupação). */
  entregaId?: string;
  /** Reserva que está sendo criada/editada (excluída da ocupação). */
  reservaId?: string;
  /**
   * Quem ocupa o caminhão. Muda duas travas: só a ENTREGA consome a cota de
   * entregas/dia (decisão do David em 24/08 — o teto é de entregas a cliente),
   * e só a RESERVA pode reclamar do caminhão que já tem viagem marcada.
   */
  alvo?: 'entrega' | 'reserva';
  data: string;
  periodo: PeriodoEntrega;
  /** Nulável porque reserva pode não ter motorista (o caminhão vai à oficina). */
  motoristaId: string | null;
  caminhaoId: string;
  /** Reserva que pede o caminhão inteiro no período (`bloqueia_caminhao`). */
  exigeExclusividade?: boolean;
  /**
   * A parada que está entrando (02/12/2026): o peso dela e o lugar na
   * sequência decidem se ela cabe numa carga aberta ou abre viagem nova.
   * Sem `criadoEm` ela entra no fim do turno (é o agendamento novo).
   */
  parada?: {
    pesoKg: number | null;
    criadoEm?: string;
    ordemRota?: number | null;
    /** Viagem escolhida (0029): número, 'nova' ou null = sugestão. */
    escolha?: EscolhaViagem;
  };
}): Promise<number | null> {
  const {
    entregaId,
    reservaId,
    alvo = 'entrega',
    data,
    periodo,
    motoristaId,
    caminhaoId,
    exigeExclusividade = false,
    parada,
  } = args;

  const caminhao = await carregarCaminhao(caminhaoId);
  const uso = await ocupacaoDoSlot(data, periodo, { entregaId, reservaId });
  const noCaminhao = uso.get(caminhaoId);

  // 1) O caminhão está reservado para outro serviço? É a trava mais forte: vale
  //    para entrega E para outra reserva, porque duas coisas não podem tomar o
  //    mesmo caminhão no mesmo turno.
  if (noCaminhao?.bloqueadoPor) {
    throw new TransicaoError(
      422,
      'caminhao_reservado',
      `O ${caminhao.nome} está reservado para ${noCaminhao.bloqueadoPor} neste período. Cancele a reserva ou escolha outro caminhão, outro período ou outro dia.`,
    );
  }

  // 2) O simétrico: a reserva quer o caminhão inteiro, mas ele já tem viagem
  //    marcada. Recusar aqui é melhor que deixar a reserva entrar e o motorista
  //    descobrir na hora da carga que o caminhão foi para a oficina.
  if (
    alvo === 'reserva' &&
    exigeExclusividade &&
    (noCaminhao?.entregas ?? 0) > 0
  ) {
    const n = noCaminhao?.entregas ?? 0;
    throw new TransicaoError(
      422,
      'caminhao_com_entregas',
      `O ${caminhao.nome} já tem ${n} ${
        n === 1 ? 'entrega marcada' : 'entregas marcadas'
      } neste período. Reagende ${
        n === 1 ? 'ela' : 'elas'
      } antes de bloquear o caminhão, ou desmarque "caminhão indisponível" para dividir o período.`,
    );
  }

  // 3) Quantidade de entregas no DIA. Desde 27/08/2026 esta é a ÚNICA trava que
  //    recusa agendamento de cliente — a tonelagem virou sinal visual.
  //
  //    Atenção ao escopo: o teto é por DIA e o slot é dia x turno, então a
  //    contagem soma manhã e tarde. Contar só o slot deixaria o caminhão levar
  //    5 de manhã e 5 à tarde com teto de 5.
  //
  //    RESERVA não passa por aqui: o teto é de entregas a cliente, e a reserva
  //    já bloqueia pela trava 1. Por isso `contarEntregasNoDia` continua
  //    olhando só a tabela `entregas`.
  //    DESDE 02/12/2026 O LIMITE CONTA VIAGENS (CARGAS), NÃO PEDIDOS. Os
  //    pedidos do caminhão no dia são montados em cargas pela sequência dos
  //    agendamentos (@pastobom/shared, cargas.ts); um pedido que cabe numa
  //    carga aberta sempre entra, e só se recusa o que abriria viagem além do
  //    limite. Natália: "mantenha a regra de slot por caminhão, mas que ele
  //    considere a quantidade de viagens do dia".
  //    0029: a VIAGEM é escolhida no agendamento. Aqui sai o número que a
  //    parada vai gravar, e as duas recusas: viagem que já saiu em rota, e
  //    viagem nova além do limite do dia. Passar da tonelada NÃO recusa.
  let numeroViagem: number | null = null;
  if (alvo === 'entrega') {
    const [limites, existentes] = await Promise.all([
      lerLimitesDoCaminhao(caminhaoId),
      paradasDoCaminhaoNoDia(data, caminhaoId, entregaId),
    ]);
    const veredicto = avaliarViagensDoDia({
      existentes,
      nova: {
        id: entregaId ?? '__nova__',
        periodo,
        pesoKg: parada?.pesoKg ?? null,
        ordemRota: parada?.ordemRota ?? null,
        criadoEm: parada?.criadoEm ?? new Date().toISOString(),
      },
      escolha: parada?.escolha ?? null,
      capacidadeKg: caminhao.capacidadeKg,
      limites,
      data,
    });
    if (veredicto.motivo === 'viagem_saiu') {
      throw new TransicaoError(
        422,
        'viagem_saiu',
        `A ${veredicto.numero}ª viagem do ${caminhao.nome} já saiu em rota e não recebe pedido novo. Escolha outra viagem ou uma nova.`,
      );
    }
    if (veredicto.motivo === 'limite') {
      const n = veredicto.viagensAntes;
      throw new TransicaoError(
        422,
        'limite_entregas_excedido',
        `O ${caminhao.nome} já tem ${n} ${n === 1 ? 'viagem' : 'viagens'} neste dia e o limite configurado é ${veredicto.maxViagensDia} por dia. Coloque o pedido numa viagem que já existe, ou escolha outro caminhão ou outro dia.`,
      );
    }
    numeroViagem = veredicto.numero;
  }

  // Sem motorista escolhido (só reserva chega aqui assim), as duas travas de
  // motorista não têm o que comparar.
  if (motoristaId === null) return numeroViagem;

  // 4) O caminhão já está com OUTRO motorista neste período?
  const outrosMotoristas = [...(noCaminhao?.motoristaIds ?? [])].filter(
    (id) => id !== motoristaId,
  );
  if (outrosMotoristas.length > 0) {
    const nome = await nomeDoMotorista(outrosMotoristas[0] as string);
    throw new TransicaoError(
      422,
      'caminhao_ocupado',
      `O ${caminhao.nome} já está com ${nome} neste período. Um caminhão não sai com dois motoristas no mesmo turno.`,
    );
  }

  // 5) O motorista já está em OUTRO caminhão neste período?
  for (const [outroCaminhaoId, u] of uso) {
    if (outroCaminhaoId === caminhaoId) continue;
    if (u.motoristaIds.has(motoristaId)) {
      const outro = await carregarCaminhao(outroCaminhaoId).catch(() => null);
      throw new TransicaoError(
        422,
        'motorista_ocupado',
        `Este motorista já está no ${
          outro?.nome ?? 'outro caminhão'
        } neste período. Ele não pode levar dois caminhões no mesmo turno.`,
      );
    }
  }
  return numeroViagem;
}

/**
 * Janelas de limite de um caminhão.
 *
 * Lê todas e deixa a escolha da vigente para a regra pura em @pastobom/shared —
 * assim a tela decide igual ao servidor.
 *
 * LISTA VAZIA = SEM TETO, E ISSO AGORA É SÉRIO. Até 08/2026 o caminhão sem
 * janela continuava limitado pela tonelagem; desde que o peso virou sinal
 * (27/08/2026), caminhão sem janela não tem limite NENHUM. Continuamos não
 * inventando default: um teto que ninguém configurou começaria a recusar
 * agendamento que hoje passa, e ninguém saberia de onde veio o número. O
 * tratamento é tornar o caso VISÍVEL (a tela Caminhões marca "sem teto"), não
 * adivinhar.
 *
 * FALHA DE LEITURA LANÇA, não degrada. Antes devolvíamos [] e seguíamos, porque
 * a tonelagem era a rede embaixo. Não é mais: engolir o erro aqui liberaria o
 * caminhão inteiro por causa de um blip do Supabase, em silêncio. É a mesma
 * postura de `contarEntregasNoDia`, logo abaixo, que sempre lançou — o caminho
 * já era meio fechado, e a promessa de degradação nunca foi inteira.
 */
export async function lerLimitesDoCaminhao(
  caminhaoId: string,
): Promise<LimiteCaminhao[]> {
  const { data, error } = await supabase
    .from('caminhao_limites')
    .select('valido_de, valido_ate, max_entregas_dia')
    .eq('caminhao_id', caminhaoId);

  if (error) {
    log.error(
      `[carga] Falha ao ler os limites do caminhão ${caminhaoId}: ${error.message}`,
    );
    throw new TransicaoError(
      500,
      'erro_banco',
      'Não foi possível conferir o limite de entregas deste caminhão. Tente de novo em alguns segundos.',
    );
  }

  return (data ?? []).map((l) => ({
    validoDe: String(l.valido_de),
    validoAte: l.valido_ate === null ? null : String(l.valido_ate),
    maxEntregasDia: Number(l.max_entregas_dia),
  }));
}

/** Situações que contam na montagem das cargas: só a cancelada fica fora. */
const STATUS_DA_CARGA = [
  'agendada',
  'em_rota',
  'entregue',
  'nao_realizado',
] as const;

/** Uma parada com o dia e o caminhão — insumo de `montarCargasDoDia`. */
export interface ParadaDaJanela extends ParadaCarga {
  data: string;
  caminhaoId: string;
}

/**
 * As paradas dos caminhões numa janela de datas, com o peso de cada uma, para
 * montar as cargas (cargas.ts no shared). Uma consulta só, para a agenda não
 * fazer uma por dia × caminhão.
 *
 * Entram as ENTREGUES e as NÃO REALIZADAS do dia, além das vivas: a viagem
 * aconteceu, e tirá-la renumeraria as cargas e devolveria a vaga do dia.
 *
 * Peso: o congelado da viagem (0019) manda; o cadastro é o fallback. Sem
 * nenhum dos dois a parada fica com peso null (conta 0, carga "peso pendente").
 */
export async function paradasDaJanela(args: {
  de: string;
  ate: string;
  caminhaoId?: string;
  ignorarEntregaId?: string;
}): Promise<ParadaDaJanela[]> {
  let consulta = supabase
    .from('entregas')
    .select(
      'id, data_agendada, caminhao_id, periodo, status, ordem_rota, criado_em, viagem_numero, entrega_itens(produto_codigo, qtd, peso_unit_kg)',
    )
    .gte('data_agendada', args.de)
    .lte('data_agendada', args.ate)
    .in('status', [...STATUS_DA_CARGA])
    .not('periodo', 'is', null)
    .not('caminhao_id', 'is', null)
    // O card do restante recusado é contabilidade da viagem de origem, não viagem.
    .eq('encerra_saldo', false);
  if (args.caminhaoId) consulta = consulta.eq('caminhao_id', args.caminhaoId);
  const { data: linhas, error } = await consulta;

  if (error) {
    throw new TransicaoError(
      500,
      'erro_banco',
      `Falha ao ler as viagens do dia: ${error.message}`,
    );
  }

  type Linha = {
    id: string;
    data_agendada: string;
    caminhao_id: string;
    periodo: PeriodoEntrega;
    status: StatusEntrega;
    ordem_rota: number | string | null;
    criado_em: string;
    viagem_numero: number | string | null;
    entrega_itens:
      | {
          produto_codigo: string | null;
          qtd: number | string | null;
          peso_unit_kg: number | string | null;
        }[]
      | null;
  };
  const vivas = ((linhas ?? []) as unknown as Linha[]).filter(
    (l) => l.id !== args.ignorarEntregaId,
  );
  const pesos = await lerPesosProdutos(
    vivas.flatMap((l) =>
      (l.entrega_itens ?? []).map((i) => i.produto_codigo ?? ''),
    ),
  );

  return vivas.map((l) => {
    let kg = 0;
    let pendente = false;
    for (const i of l.entrega_itens ?? []) {
      const congelado = i.peso_unit_kg === null ? NaN : Number(i.peso_unit_kg);
      const unit = Number.isFinite(congelado)
        ? congelado
        : pesos.get(i.produto_codigo ?? '');
      if (unit === undefined) {
        pendente = true;
        continue;
      }
      kg += unit * (Number(i.qtd) || 0);
    }
    const ordem = l.ordem_rota === null ? null : Number(l.ordem_rota);
    return {
      id: l.id,
      data: l.data_agendada,
      caminhaoId: l.caminhao_id,
      periodo: l.periodo,
      status: l.status,
      pesoKg: pendente ? null : kg,
      ordemRota: ordem !== null && Number.isFinite(ordem) ? ordem : null,
      criadoEm: l.criado_em,
      viagem: l.viagem_numero === null ? null : Number(l.viagem_numero) || null,
    };
  });
}

/** As paradas do caminhão NESSE DIA (ver `paradasDaJanela`). */
export async function paradasDoCaminhaoNoDia(
  data: string,
  caminhaoId: string,
  ignorarEntregaId?: string,
): Promise<ParadaCarga[]> {
  return paradasDaJanela({ de: data, ate: data, caminhaoId, ignorarEntregaId });
}

/**
 * As viagens do caminhão no dia, para o seletor do agendamento (0029): peso,
 * quantos pedidos, se já saiu, e o limite do dia. `ignorar` tira a própria
 * viagem quando é reagendamento/troca.
 */
export async function viagensDoCaminhaoNoDia(
  data: string,
  caminhaoId: string,
  ignorar?: string,
): Promise<ViagensDoDia> {
  const [caminhao, paradas, limites, nomes] = await Promise.all([
    carregarCaminhao(caminhaoId),
    paradasDoCaminhaoNoDia(data, caminhaoId, ignorar),
    lerLimitesDoCaminhao(caminhaoId),
    lerNomesViagens({ de: data, ate: data, caminhaoId }),
  ]);
  const cargas = montarCargasDoDia(paradas, caminhao.capacidadeKg);
  return {
    capacidadeKg: caminhao.capacidadeKg,
    maxViagensDia: limiteVigente(limites, data)?.maxEntregasDia ?? null,
    viagens: cargas.map((c) => ({
      numero: c.numero,
      pesoKg: c.pesoKg,
      pesoPendente: c.pesoPendente,
      pedidos: c.ids.length,
      saiu: c.saiu,
      periodos: c.periodos,
      nome: nomes.get(chaveNomeViagem(data, caminhaoId, c.numero)) ?? null,
    })),
  };
}

/** Chave do nome da viagem: "data|caminhão|número". */
export function chaveNomeViagem(
  data: string,
  caminhaoId: string,
  numero: number,
): string {
  return `${data}|${caminhaoId}|${numero}`;
}

/**
 * Nomes das viagens numa janela (0031). Falha degrada para "sem nome": o nome
 * é rótulo, não pode derrubar a agenda nem o agendamento.
 */
export async function lerNomesViagens(args: {
  de: string;
  ate: string;
  caminhaoId?: string;
}): Promise<Map<string, string>> {
  let consulta = supabase
    .from('viagens_nome')
    .select('data_agendada, caminhao_id, numero, nome')
    .gte('data_agendada', args.de)
    .lte('data_agendada', args.ate);
  if (args.caminhaoId) consulta = consulta.eq('caminhao_id', args.caminhaoId);
  const { data, error } = await consulta;
  const mapa = new Map<string, string>();
  if (error) {
    log.warn(`[carga] Falha ao ler os nomes das viagens: ${error.message}`);
    return mapa;
  }
  for (const r of data ?? []) {
    mapa.set(
      chaveNomeViagem(
        String(r.data_agendada),
        String(r.caminhao_id),
        Number(r.numero),
      ),
      String(r.nome),
    );
  }
  return mapa;
}

/** Grava (ou apaga, com nome vazio) o nome de uma viagem (0031). */
export async function gravarNomeViagem(args: {
  data: string;
  caminhaoId: string;
  numero: number;
  nome: string;
}): Promise<void> {
  const nome = args.nome.trim().slice(0, 60);
  const alvo = supabase.from('viagens_nome');
  const { error } =
    nome === ''
      ? await alvo
          .delete()
          .eq('data_agendada', args.data)
          .eq('caminhao_id', args.caminhaoId)
          .eq('numero', args.numero)
      : await alvo.upsert({
          data_agendada: args.data,
          caminhao_id: args.caminhaoId,
          numero: args.numero,
          nome,
          atualizado_em: new Date().toISOString(),
        });
  if (error) {
    throw new TransicaoError(
      500,
      'erro_banco',
      `Falha ao gravar o nome da viagem: ${error.message}`,
    );
  }
}

/** Agrupa paradas por "data|caminhão". */
export function agruparParadasPorDia(
  paradas: readonly ParadaDaJanela[],
): Map<string, ParadaDaJanela[]> {
  const mapa = new Map<string, ParadaDaJanela[]>();
  for (const p of paradas) {
    const chave = `${p.data}|${p.caminhaoId}`;
    const lista = mapa.get(chave) ?? [];
    lista.push(p);
    mapa.set(chave, lista);
  }
  return mapa;
}

/**
 * A carga de cada entrega informada (app do motorista, tela de Separação).
 * Uma leitura só das paradas da janela de datas envolvida, e a frota inteira
 * para as capacidades.
 */
export async function cargasDasEntregas(
  entregas: readonly {
    id: string;
    dataAgendada: string;
    caminhaoId: string | null;
    periodo: PeriodoEntrega | null;
  }[],
): Promise<Map<string, CargaDaEntrega>> {
  const resultado = new Map<string, CargaDaEntrega>();
  const comCaminhao = entregas.filter(
    (e) => e.caminhaoId && e.periodo && e.dataAgendada,
  );
  if (comCaminhao.length === 0) return resultado;
  const datas = comCaminhao.map((e) => e.dataAgendada).sort();
  const [paradas, frota, nomes] = await Promise.all([
    paradasDaJanela({
      de: datas[0] as string,
      ate: datas[datas.length - 1] as string,
    }),
    supabase.from('caminhoes').select('id, capacidade_kg'),
    lerNomesViagens({
      de: datas[0] as string,
      ate: datas[datas.length - 1] as string,
    }),
  ]);
  if (frota.error) {
    throw new TransicaoError(
      500,
      'erro_banco',
      `Falha ao ler a frota: ${frota.error.message}`,
    );
  }
  const capacidade = new Map(
    (frota.data ?? []).map((c) => [
      c.id as string,
      Number(c.capacidade_kg) || 0,
    ]),
  );
  const pedidas = new Set(
    comCaminhao.map((e) => `${e.dataAgendada}|${e.caminhaoId}`),
  );
  for (const [chave, lista] of agruparParadasPorDia(paradas)) {
    if (!pedidas.has(chave)) continue;
    const [data, caminhaoId] = chave.split('|') as [string, string];
    const capacidadeKg = capacidade.get(caminhaoId) ?? 0;
    for (const c of montarCargasDoDia(lista, capacidadeKg)) {
      for (const id of c.ids) {
        resultado.set(id, {
          numero: c.numero,
          pesoKg: c.pesoKg,
          capacidadeKg,
          paradas: c.ids.length,
          concluidas: c.concluidas,
          nome: nomes.get(chaveNomeViagem(data, caminhaoId, c.numero)) ?? null,
        });
      }
    }
  }
  return resultado;
}

/** Nome do motorista (profiles) para compor a mensagem de erro. */
async function nomeDoMotorista(id: string): Promise<string> {
  const { data } = await supabase
    .from('profiles')
    .select('nome')
    .eq('id', id)
    .maybeSingle<{ nome: string | null }>();
  const nome = data?.nome?.trim();
  return nome && nome.length > 0 ? nome : 'outro motorista';
}
