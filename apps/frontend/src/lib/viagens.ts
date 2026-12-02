// Viagem escolhida no agendamento (0029) — a conta do lado da tela.
//
// O servidor devolve as viagens do caminhão no dia já montadas (GET
// /api/viagens). Aqui cada viagem vira UMA parada sintética com o peso dela,
// e a MESMA regra do servidor (avaliarViagensDoDia, em @pastobom/shared)
// decide número, sugestão e recusa — a tela não pode ser mais nem menos
// permissiva do que o agendamento de verdade.

import {
  avaliarViagensDoDia,
  type EscolhaViagem,
  type LimiteCaminhao,
  type PeriodoEntrega,
  type ResultadoViagensDoDia,
  type ViagensDoDia,
} from '@pastobom/shared';

export interface AvaliacaoViagem extends ResultadoViagensDoDia {
  /** O número escolhido é de uma viagem que ainda não existe. */
  ehNova: boolean;
  /** O que mandar ao servidor. */
  envio: EscolhaViagem;
}

export function avaliarViagem(args: {
  resumo: ViagensDoDia | undefined;
  pesoKg: number | null;
  periodo: PeriodoEntrega;
  escolha: EscolhaViagem;
  capacidadeKg: number;
  limites: readonly LimiteCaminhao[];
  data: string;
}): AvaliacaoViagem {
  const vs = args.resumo?.viagens ?? [];
  const r = avaliarViagensDoDia({
    existentes: vs.map((v) => ({
      id: `viagem-${v.numero}`,
      periodo: v.periodos[0] ?? 'manha',
      pesoKg: v.pesoKg,
      ordemRota: null,
      criadoEm: '',
      status: v.saiu ? ('em_rota' as const) : ('agendada' as const),
      viagem: v.numero,
    })),
    nova: {
      id: '__nova__',
      periodo: args.periodo,
      pesoKg: args.pesoKg,
      ordemRota: null,
      criadoEm: '9999',
    },
    escolha: args.escolha,
    capacidadeKg: args.capacidadeKg,
    limites: args.limites,
    data: args.data,
  });
  const ehNova = !vs.some((v) => v.numero === r.numero);
  return { ...r, ehNova, envio: ehNova ? 'nova' : r.numero };
}
