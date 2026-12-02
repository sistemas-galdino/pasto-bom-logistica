// OTIF (entrega no prazo e completa) e tempo de atendimento — 01/12/2026.
//
// Regras combinadas com a Natália:
//
//   - Nível: VIAGEM. É como o sistema trabalha: um pedido vai em várias viagens
//     e cada uma tem a sua data combinada.
//   - Base: viagens ENCERRADAS — entregues + não realizadas. A não realizada é
//     falha nas duas pontas. Cancelada fica de fora (a venda caiu, não é
//     entrega). O card do restante recusado (encerraSaldo) também: ele é a
//     metade de uma entrega que aconteceu, e a falha já aparece nela como
//     incompleta.
//   - No prazo: o cliente recebeu ATÉ a data combinada (`dataPrometida`),
//     sem tolerância. A data combinada só acompanha o reagendamento quando o
//     motivo não penaliza (o cliente pediu, chuva) — ver 0028.
//   - Completa: recebeu tudo o que saiu no caminhão (qtdEntregue >= qtd).
//   - O recorte do período é pela data combinada: "o que prometemos para o mês".
//
// Tempo de atendimento: da entrada do pedido (dataPedido) até o dia em que o
// cliente recebeu, por viagem entregue. A espera que o cliente pediu
// (`clientePediuData`) é separada — ela não é demora nossa.

import type { Entrega } from '@pastobom/shared';

export const META_OTIF = 90;

/** yyyy-mm-dd de uma data ou instante, no fuso do navegador. */
export function diaDe(valor: string | null | undefined): string | null {
  if (!valor) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) return valor;
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

/** Dias entre duas datas yyyy-mm-dd (b - a). */
export function diasEntre(a: string, b: string): number {
  const ms =
    Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) -
    Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
  return Math.round(ms / 86_400_000);
}

export type Falha =
  | { tipo: 'nao_realizada'; motivo: string }
  | { tipo: 'atrasou'; dias: number }
  | { tipo: 'incompleta'; recebido: number; levado: number }
  | { tipo: 'atrasou_incompleta'; dias: number; recebido: number; levado: number };

export interface ViagemAvaliada {
  entrega: Entrega;
  noPrazo: boolean;
  completa: boolean;
  /** null = passou (no prazo e completa). */
  falha: Falha | null;
}

/** A viagem entra no OTIF? */
export function entraNoOtif(e: Entrega): boolean {
  if (e.encerraSaldo) return false;
  return e.status === 'entregue' || e.status === 'nao_realizado';
}

export function avaliarViagem(e: Entrega): ViagemAvaliada {
  if (e.status !== 'entregue') {
    return {
      entrega: e,
      noPrazo: false,
      completa: false,
      falha: { tipo: 'nao_realizada', motivo: e.motivoNaoEntrega ?? 'Sem motivo' },
    };
  }
  const recebeu = diaDe(e.dataEntregaReal) ?? diaDe(e.dataEntregue) ?? e.dataAgendada;
  const prometida = e.dataPrometida || e.dataAgendada;
  const atraso = diasEntre(prometida, recebeu);
  const noPrazo = atraso <= 0;

  let levado = 0;
  let recebido = 0;
  for (const i of e.itens) {
    levado += i.qtd;
    recebido += i.qtdEntregue ?? i.qtd;
  }
  const completa = e.itens.every((i) => (i.qtdEntregue ?? i.qtd) >= i.qtd);

  let falha: Falha | null = null;
  if (!noPrazo && !completa) {
    falha = { tipo: 'atrasou_incompleta', dias: atraso, recebido, levado };
  } else if (!noPrazo) {
    falha = { tipo: 'atrasou', dias: atraso };
  } else if (!completa) {
    falha = { tipo: 'incompleta', recebido, levado };
  }
  return { entrega: e, noPrazo, completa, falha };
}

export interface ResumoOtif {
  base: number;
  otif: number;
  noPrazo: number;
  completas: number;
  /** Percentuais 0–100, ou null sem base. */
  pctOtif: number | null;
  pctNoPrazo: number | null;
  pctCompletas: number | null;
  avaliadas: ViagemAvaliada[];
}

function pct(n: number, base: number): number | null {
  return base === 0 ? null : Math.round((n / base) * 1000) / 10;
}

export function resumirOtif(entregas: Entrega[]): ResumoOtif {
  const avaliadas = entregas.filter(entraNoOtif).map(avaliarViagem);
  const base = avaliadas.length;
  const noPrazo = avaliadas.filter((a) => a.noPrazo).length;
  const completas = avaliadas.filter((a) => a.completa).length;
  const otif = avaliadas.filter((a) => a.falha === null).length;
  return {
    base,
    otif,
    noPrazo,
    completas,
    pctOtif: pct(otif, base),
    pctNoPrazo: pct(noPrazo, base),
    pctCompletas: pct(completas, base),
    avaliadas,
  };
}

/** OTIF mês a mês (pela data combinada), dos últimos `meses` meses. */
export function otifPorMes(
  entregas: Entrega[],
  meses = 6,
): { chave: string; label: string; otif: number | null; base: number }[] {
  const hoje = new Date();
  const linhas: { chave: string; label: string; otif: number | null; base: number }[] = [];
  for (let i = meses - 1; i >= 0; i--) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const chave = `${d.getFullYear()}-${mm}`;
    const doMes = entregas.filter(
      (e) => (e.dataPrometida || e.dataAgendada).slice(0, 7) === chave,
    );
    const r = resumirOtif(doMes);
    linhas.push({
      chave,
      label: `${mm}/${String(d.getFullYear()).slice(2)}`,
      otif: r.pctOtif,
      base: r.base,
    });
  }
  return linhas;
}

// --- tempo de atendimento ---------------------------------------------------

export interface TempoAtendimento {
  /** Viagens entregues com data de pedido conhecida. */
  base: number;
  /** Mediana em dias, de todas. */
  medianaTotal: number | null;
  /** Mediana sem as viagens com data escolhida pelo cliente. */
  medianaNossa: number | null;
  baseNossa: number;
  /** Medianas das etapas (todas as viagens). */
  medianaAteAgendar: number | null;
  medianaAgendarAteEntregar: number | null;
  /** Quantas passaram de 30 dias (sem as escolhidas pelo cliente). */
  acima30Nossa: number;
}

function mediana(valores: number[]): number | null {
  if (valores.length === 0) return null;
  const v = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(v.length / 2);
  return v.length % 2 ? v[meio]! : Math.round(((v[meio - 1]! + v[meio]!) / 2) * 10) / 10;
}

export function tempoAtendimento(entregas: Entrega[]): TempoAtendimento {
  const total: number[] = [];
  const nossa: number[] = [];
  const ateAgendar: number[] = [];
  const agendarAteEntregar: number[] = [];
  for (const e of entregas) {
    if (e.status !== 'entregue' || e.encerraSaldo || !e.dataPedido) continue;
    const recebeu = diaDe(e.dataEntregaReal) ?? diaDe(e.dataEntregue);
    const agendou = diaDe(e.criadoEm);
    if (!recebeu || !agendou) continue;
    const dias = Math.max(0, diasEntre(e.dataPedido, recebeu));
    total.push(dias);
    if (!e.clientePediuData) nossa.push(dias);
    ateAgendar.push(Math.max(0, diasEntre(e.dataPedido, agendou)));
    agendarAteEntregar.push(Math.max(0, diasEntre(agendou, recebeu)));
  }
  return {
    base: total.length,
    medianaTotal: mediana(total),
    medianaNossa: mediana(nossa),
    baseNossa: nossa.length,
    medianaAteAgendar: mediana(ateAgendar),
    medianaAgendarAteEntregar: mediana(agendarAteEntregar),
    acima30Nossa: nossa.filter((d) => d > 30).length,
  };
}
