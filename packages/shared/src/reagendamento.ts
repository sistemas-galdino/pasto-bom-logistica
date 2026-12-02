// Leitura dos REAGENDAMENTOS de uma viagem (pedido da Natália, 01/12/2026:
// card reagendado em outra cor e o motivo ao clicar no card).
//
// O reagendamento não tem tabela própria: cada um vira uma linha no histórico
// em `entregas.observacoes`, escrita por historicoReagendamento (backend):
//
//   [01/12 14:28] Reagendada de 02/12 manhã para 04/12 tarde — Cliente pediu outra data — detalhe
//
// Só conta como reagendada a linha em que o DIA mudou: trocar só o período ou
// o caminhão no mesmo dia também grava linha, mas não é reagendar o cliente.

export interface Reagendamento {
  /** "01/12 14:28", como gravado; null nas linhas antigas sem carimbo. */
  quando: string | null;
  /** "02/12 manhã" */
  de: string;
  /** "04/12 tarde" */
  para: string;
  /** Motivo da lista + detalhe; null quando não foi informado (antes de 01/12/2026). */
  motivo: string | null;
}

const LINHA =
  /^(?:\[([^\]]+)\]\s*)?Reagendada de (\d{2}\/\d{2})((?: (?:manhã|tarde))?) para (\d{2}\/\d{2})((?: (?:manhã|tarde))?)(?:\s+—\s+(.*))?$/;

/** Todos os reagendamentos de dia, do mais antigo ao mais recente. */
export function lerReagendamentos(
  observacoes: string | null | undefined,
): Reagendamento[] {
  if (!observacoes) return [];
  const lista: Reagendamento[] = [];
  for (const bruta of observacoes.split('\n')) {
    const m = LINHA.exec(bruta.trim());
    if (!m) continue;
    const [, quando, diaDe, perDe, diaPara, perPara, motivo] = m;
    if (diaDe === diaPara) continue;
    lista.push({
      quando: quando?.trim() || null,
      de: `${diaDe}${perDe ?? ''}`,
      para: `${diaPara}${perPara ?? ''}`,
      motivo: motivo?.trim() || null,
    });
  }
  return lista;
}
