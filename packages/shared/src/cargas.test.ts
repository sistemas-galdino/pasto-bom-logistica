import { describe, expect, it } from 'vitest';
import { avaliarViagensDoDia, montarCargasDoDia, type ParadaCarga } from './cargas.js';

function p(
  id: string,
  pesoKg: number | null,
  extra: Partial<ParadaCarga> = {},
): ParadaCarga {
  return {
    id,
    periodo: 'manha',
    pesoKg,
    ordemRota: null,
    criadoEm: `2026-12-01T10:00:${String(id.charCodeAt(0) - 96).padStart(2, "0")}Z`,
    ...extra,
  };
}

describe('montarCargasDoDia', () => {
  it('enche a carga na sequência e abre a próxima quando não cabe', () => {
    const cargas = montarCargasDoDia(
      [p('a', 12000), p('b', 10000), p('c', 6000), p('d', 25000), p('e', 18000), p('f', 9000)],
      30000,
    );
    expect(cargas.map((c) => c.ids)).toEqual([['a', 'b', 'c'], ['d'], ['e', 'f']]);
    expect(cargas.map((c) => c.pesoKg)).toEqual([28000, 25000, 27000]);
  });

  it('ordem pura: carga que ficou para trás não recebe pedido depois', () => {
    const cargas = montarCargasDoDia([p('a', 20000), p('b', 15000), p('c', 2000)], 30000);
    expect(cargas.map((c) => c.ids)).toEqual([['a'], ['b', 'c']]);
  });

  it('a ordem das paradas NÃO troca pedido de carga (vale a ordem do agendamento)', () => {
    const cargas = montarCargasDoDia(
      [p('a', 20000, { ordemRota: 2 }), p('b', 15000, { ordemRota: 1 })],
      30000,
    );
    expect(cargas.map((c) => c.ids)).toEqual([['a'], ['b']]);
  });

  it('conta as concluídas da carga', () => {
    const cargas = montarCargasDoDia(
      [p('a', 1000, { status: 'entregue' }), p('b', 1000, { status: 'em_rota' })],
      30000,
    );
    expect(cargas[0]?.concluidas).toBe(1);
  });

  it('a carga não recomeça no turno: manhã primeiro, depois tarde, na mesma sequência', () => {
    const cargas = montarCargasDoDia(
      [p('a', 1000), p('b', 1000, { periodo: 'tarde' }), p('c', 1000)],
      30000,
    );
    expect(cargas.map((c) => [c.numero, c.periodos, c.ids])).toEqual([
      [1, ['manha', 'tarde'], ['a', 'c', 'b']],
    ]);
  });

  it('pedido maior que o caminhão fica sozinho; peso nulo marca pendente', () => {
    const cargas = montarCargasDoDia([p('a', 5000), p('b', 40000), p('c', null)], 30000);
    expect(cargas.map((c) => c.ids)).toEqual([['a'], ['b'], ['c']]);
    expect(cargas[2]?.pesoPendente).toBe(true);
  });

  it('sem capacidade cadastrada: uma carga só no dia', () => {
    expect(montarCargasDoDia([p('a', 50000), p('b', 50000)], 0)).toHaveLength(1);
  });
});

describe('avaliarViagensDoDia', () => {
  const limites = [{ validoDe: '2026-01-01', validoAte: null, maxEntregasDia: 3 }];
  const tres = [p('a', 28000), p('b', 25000), p('c', 27000)];

  it('recusa quando a parada abriria a 4ª viagem com limite 3', () => {
    const r = avaliarViagensDoDia({
      existentes: tres,
      nova: p('z', 15000, { criadoEm: '2026-12-02T00:00:00Z' }),
      capacidadeKg: 30000,
      limites,
      data: '2026-12-03',
    });
    expect(r.cabe).toBe(false);
    expect(r.viagensDepois).toBe(4);
  });

  it('aceita quando a parada cabe na última carga', () => {
    const r = avaliarViagensDoDia({
      existentes: tres,
      nova: p('z', 2000, { criadoEm: '2026-12-02T00:00:00Z' }),
      capacidadeKg: 30000,
      limites,
      data: '2026-12-03',
    });
    expect(r.cabe).toBe(true);
    expect(r.carga.numero).toBe(3);
    expect(r.folgaKg).toBe(1000);
  });

  it('sem limite cadastrado sempre cabe', () => {
    const r = avaliarViagensDoDia({
      existentes: tres,
      nova: p('z', 29000, { criadoEm: '2026-12-02T00:00:00Z' }),
      capacidadeKg: 30000,
      limites: [],
      data: '2026-12-03',
    });
    expect(r.cabe).toBe(true);
    expect(r.abriuCarga).toBe(true);
  });
});

describe('viagem escolhida no agendamento (0029)', () => {
  const limites = [{ validoDe: '2026-01-01', validoAte: null, maxEntregasDia: 3 }];
  const base = [p('a', 4000, { viagem: 1 }), p('b', 1000, { viagem: 2 })];
  const nova = p('z', 3000, { criadoEm: '2026-12-02T00:00:00Z' });

  it('a escolhida manda: entra na 1ª mesmo com a 2ª aberta, e passar da tonelada só avisa', () => {
    const r = avaliarViagensDoDia({ existentes: base, nova, escolha: 1, capacidadeKg: 6000, limites, data: '2026-12-03' });
    expect(r.cabe).toBe(true);
    expect(r.numero).toBe(1);
    expect(r.folgaKg).toBe(-1000);
  });

  it('"nova viagem" abre a próxima mesmo havendo espaço', () => {
    const r = avaliarViagensDoDia({ existentes: base, nova, escolha: 'nova', capacidadeKg: 6000, limites, data: '2026-12-03' });
    expect(r.numero).toBe(3);
    expect(r.sugestao).toBe(2);
  });

  it('viagem que já saiu não recebe pedido', () => {
    const r = avaliarViagensDoDia({
      existentes: [p('a', 1000, { viagem: 1, status: 'em_rota' })],
      nova,
      escolha: 1,
      capacidadeKg: 6000,
      limites,
      data: '2026-12-03',
    });
    expect(r.cabe).toBe(false);
    expect(r.motivo).toBe('viagem_saiu');
  });

  it('viagem que esvazia não renumera', () => {
    const cargas = montarCargasDoDia([p('a', 1000, { viagem: 1 }), p('c', 1000, { viagem: 3 })], 6000);
    expect(cargas.map((c) => c.numero)).toEqual([1, 3]);
  });
});
