// CARGAS DO CAMINHÃO NO DIA — Natália, 02/12/2026.
//
// "Eu tenho que ter a tonelada por viagem, e essa viagem pode ter vários
//  pedidos." A estrutura do sistema não muda: continua uma ENTREGA por pedido
// agendado (a "parada"). A CARGA é CALCULADA a partir delas, sem coluna nova:
//
//   - Por caminhão e por DIA. Manhã primeiro, depois tarde, numa sequência só:
//     a carga NÃO recomeça na troca de turno (Natália, 02/12/2026: "não precisa
//     travar quantidade de viagem por período, deixa a quantidade máxima no
//     dia"). Uma carga pode ter pedidos da manhã e da tarde.
//   - Na SEQUÊNCIA dos agendamentos (criadoEm). A ordem das paradas
//     (ordemRota) NÃO mexe na carga — ela só ordena as paradas DENTRO da
//     carga. Senão, o motorista tocar em "próxima parada" no meio do dia
//     trocaria pedido de carga com o caminhão já carregado (02/12/2026).
//   - As viagens já ENTREGUES e NÃO REALIZADAS do dia continuam na conta: a
//     viagem aconteceu. Sem isso a 2ª carga viraria "1ª" quando a 1ª
//     terminasse, e o limite do dia devolveria a vaga. Só a cancelada sai.
//   - A VIAGEM É ESCOLHIDA NO AGENDAMENTO (0029, 02/12/2026) e fica gravada.
//     O sistema só SUGERE: a última viagem com espaço, senão a próxima. Passar
//     da tonelada avisa e deixa; viagem que já saiu não recebe pedido; viagem
//     que esvazia não renumera (o ajuste é manual); só a logística escolhe.
//   - Sem viagem gravada (agendamento antigo), vale a regra anterior: enche a
//     última viagem até a capacidade e o que não cabe abre a próxima.
//   - Peso desconhecido conta como 0 e marca a carga como "peso pendente".
//   - Pedido maior que o caminhão inteiro ocupa uma carga sozinho (e aparece
//     acima da capacidade — é o caso de dividir em viagens pelo saldo).
//   - Caminhão sem capacidade cadastrada: uma carga só no dia.
//
// O LIMITE DO DIA (caminhao_limites.max_entregas_dia) passa a contar CARGAS,
// não pedidos: "mantenha a regra de slot por caminhão, mas que ele considere a
// quantidade de viagens do dia, e não siga a regra em cima de pedidos".

import { limiteVigente } from './limite-entregas.js';
import type { LimiteCaminhao } from './limite-entregas.js';
import type { PeriodoEntrega, StatusEntrega } from './types/domain.js';

/** Uma parada (entrega) de um caminhão num dia. */
export interface ParadaCarga {
  id: string;
  periodo: PeriodoEntrega;
  /** Peso da parada; null = algum item sem peso (conta como 0). */
  pesoKg: number | null;
  ordemRota: number | null;
  /** Instante do agendamento: define a sequência das paradas SEM viagem. */
  criadoEm: string;
  /** Situação da parada (concluídas e "já saiu"). Opcional. */
  status?: StatusEntrega;
  /**
   * Viagem ESCOLHIDA no agendamento (0029). null/ausente = ainda não
   * escolhida: o sistema calcula (a última viagem com espaço, senão a próxima).
   */
  viagem?: number | null;
}

export interface CargaMontada {
  /** 1ª, 2ª… do DIA. Pode ter buraco: viagem que esvazia não renumera. */
  numero: number;
  /** Turno da primeira parada da carga. */
  periodo: PeriodoEntrega;
  /** Turnos que a carga atravessa (manhã, tarde ou os dois). */
  periodos: PeriodoEntrega[];
  pesoKg: number;
  /** Alguma parada sem peso conhecido. */
  pesoPendente: boolean;
  /** Ids das paradas, na ordem. */
  ids: string[];
  /** Quantas já foram concluídas (entregue ou não realizada). */
  concluidas: number;
  /** A viagem já saiu (alguma parada em rota ou concluída): não recebe pedido. */
  saiu: boolean;
}

const ORDEM_PERIODO: Record<PeriodoEntrega, number> = { manha: 0, tarde: 1 };

function compararParadas(a: ParadaCarga, b: ParadaCarga): number {
  const p = ORDEM_PERIODO[a.periodo] - ORDEM_PERIODO[b.periodo];
  if (p !== 0) return p;
  if (a.criadoEm !== b.criadoEm) return a.criadoEm < b.criadoEm ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function tetoDe(capacidadeKg: number): number {
  return Number.isFinite(capacidadeKg) && capacidadeKg > 0
    ? capacidadeKg
    : Number.POSITIVE_INFINITY;
}

function pesoDe(p: ParadaCarga): number {
  return p.pesoKg !== null && Number.isFinite(p.pesoKg)
    ? Math.max(0, p.pesoKg)
    : 0;
}

function novaCarga(numero: number, periodo: PeriodoEntrega): CargaMontada {
  return {
    numero,
    periodo,
    periodos: [],
    pesoKg: 0,
    pesoPendente: false,
    ids: [],
    concluidas: 0,
    saiu: false,
  };
}

function somar(carga: CargaMontada, p: ParadaCarga): void {
  carga.pesoKg = Math.round((carga.pesoKg + pesoDe(p)) * 1000) / 1000;
  if (p.pesoKg === null) carga.pesoPendente = true;
  if (!carga.periodos.includes(p.periodo)) carga.periodos.push(p.periodo);
  if (
    carga.ids.length === 0 ||
    ORDEM_PERIODO[p.periodo] < ORDEM_PERIODO[carga.periodo]
  ) {
    carga.periodo = p.periodo;
  }
  carga.ids.push(p.id);
  if (p.status === 'entregue' || p.status === 'nao_realizado')
    carga.concluidas += 1;
  if (
    p.status === 'em_rota' ||
    p.status === 'entregue' ||
    p.status === 'nao_realizado'
  ) {
    carga.saiu = true;
  }
}

/**
 * Monta as viagens de UM caminhão em UM dia.
 *
 * Quem tem viagem ESCOLHIDA (0029) fica nela — a escolha é da logística e o
 * sistema não mexe (nem renumera quando esvazia). Quem não tem (agendamento
 * antigo) entra na sequência do agendamento: na última viagem se couber,
 * senão abre a próxima — a regra de antes da escolha manual.
 */
export function montarCargasDoDia(
  paradas: readonly ParadaCarga[],
  capacidadeKg: number,
): CargaMontada[] {
  const teto = tetoDe(capacidadeKg);
  const porNumero = new Map<number, CargaMontada>();

  // Uma passada só, na sequência do agendamento: a escolhida vai para o número
  // dela; a sem escolha vai para a viagem de maior número aberta ATÉ AQUI, se
  // couber, senão abre a próxima. Com tudo sem escolha, é exatamente a regra
  // de antes.
  for (const p of [...paradas].sort(compararParadas)) {
    let numero: number;
    if (typeof p.viagem === 'number' && p.viagem > 0) {
      numero = p.viagem;
    } else {
      const maior = Math.max(0, ...porNumero.keys());
      const ultima = porNumero.get(maior);
      numero =
        ultima && ultima.pesoKg + pesoDe(p) <= teto + 0.001 ? maior : maior + 1;
    }
    const c = porNumero.get(numero) ?? novaCarga(numero, p.periodo);
    somar(c, p);
    porNumero.set(numero, c);
  }

  return [...porNumero.values()].sort((a, b) => a.numero - b.numero);
}

/** Em qual carga cada parada caiu (id -> número). */
export function cargaDeCadaParada(
  cargas: readonly CargaMontada[],
): Map<string, number> {
  const mapa = new Map<string, number>();
  for (const c of cargas) for (const id of c.ids) mapa.set(id, c.numero);
  return mapa;
}

/** Escolha da viagem no agendamento: um número, "nova" ou automática (null). */
export type EscolhaViagem = number | 'nova' | null;

export interface EntradaViagensDoDia {
  /** Paradas que o caminhão JÁ tem no dia (sem a que está sendo agendada). */
  existentes: readonly ParadaCarga[];
  /** A parada que se quer agendar ou mover para este caminhão/dia. */
  nova: ParadaCarga;
  /** A viagem escolhida; ausente/null = a sugestão do sistema. */
  escolha?: EscolhaViagem;
  capacidadeKg: number;
  limites: readonly LimiteCaminhao[];
  data: string;
}

export interface ResultadoViagensDoDia {
  /** false = recusa (ver `motivo`). Passar da tonelada NÃO recusa: só avisa. */
  cabe: boolean;
  /** Por que não cabe. */
  motivo: 'limite' | 'viagem_saiu' | null;
  /** Viagens do dia sem a parada nova. */
  viagensAntes: number;
  /** Viagens do dia com a parada nova. */
  viagensDepois: number;
  /** null = sem limite cadastrado para a data. */
  maxViagensDia: number | null;
  /** O número que a parada vai gravar. */
  numero: number;
  /** A carga em que a parada nova entra (com ela dentro). */
  carga: CargaMontada;
  /** A parada nova abriu uma viagem só para ela? */
  abriuCarga: boolean;
  /** Quanto ainda cabe na viagem dela depois de entrar (kg); negativo = passou. */
  folgaKg: number | null;
  /** A viagem que o sistema sugeriria (última com espaço, senão a próxima). */
  sugestao: number;
  /** As viagens do dia ANTES da parada entrar — para o seletor. */
  viagens: CargaMontada[];
}

/**
 * Onde esta parada entra e se pode entrar, contando VIAGENS.
 *
 * Recusa em dois casos só:
 *   - a viagem escolhida já saiu em rota (regra 2 de 02/12/2026);
 *   - a parada abriria uma viagem além do limite do dia.
 * Passar da tonelada da viagem escolhida AVISA e deixa (regra 1).
 */
export function avaliarViagensDoDia(
  entrada: EntradaViagensDoDia,
): ResultadoViagensDoDia {
  const antes = montarCargasDoDia(entrada.existentes, entrada.capacidadeKg);
  const teto = tetoDe(entrada.capacidadeKg);
  const peso = pesoDe(entrada.nova);
  const maior = Math.max(0, ...antes.map((c) => c.numero));
  const ultima = antes.find((c) => c.numero === maior);
  const sugestao =
    ultima && !ultima.saiu && ultima.pesoKg + peso <= teto + 0.001
      ? maior
      : maior + 1;

  const escolha = entrada.escolha ?? null;
  const numero =
    escolha === 'nova'
      ? maior + 1
      : typeof escolha === 'number'
        ? escolha
        : sugestao;

  const depois = montarCargasDoDia(
    [...entrada.existentes, { ...entrada.nova, viagem: numero }],
    entrada.capacidadeKg,
  );
  const carga = depois.find((c) => c.numero === numero) as CargaMontada;
  const vigente = limiteVigente(entrada.limites, entrada.data);
  const max = vigente?.maxEntregasDia ?? null;
  const aumentou = depois.length > antes.length;
  const saiu = antes.find((c) => c.numero === numero)?.saiu === true;

  let motivo: ResultadoViagensDoDia['motivo'] = null;
  if (saiu) motivo = 'viagem_saiu';
  else if (max !== null && aumentou && depois.length > max) motivo = 'limite';

  return {
    cabe: motivo === null,
    motivo,
    viagensAntes: antes.length,
    viagensDepois: depois.length,
    maxViagensDia: max,
    numero,
    carga,
    abriuCarga: carga.ids.length === 1,
    folgaKg:
      teto === Number.POSITIVE_INFINITY
        ? null
        : Math.round((teto - carga.pesoKg) * 1000) / 1000,
    sugestao,
    viagens: antes,
  };
}

/** "1ª viagem", "2ª viagem"… */
export function rotuloCarga(numero: number): string {
  return `${numero}ª viagem`;
}
