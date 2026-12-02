// Seletor da VIAGEM no agendamento (0029, Natália 02/12/2026): "preciso que o
// agendamento tenha a opção de adicionar o pedido que ele quer na viagem".
//
// Lista as viagens do caminhão no dia com o peso e os pedidos de cada uma, e a
// opção de abrir uma nova. O sistema SUGERE (a última viagem com espaço, senão
// a próxima), mas quem escolhe é a logística. Regras:
//   - passar da tonelada AVISA e deixa;
//   - viagem que já saiu em rota não recebe pedido (fica desabilitada);
//   - viagem nova além do limite do dia não abre.

import React from 'react';
import { CalendarPlus, Truck } from 'lucide-react';
import type { EscolhaViagem, ViagensDoDia } from '@pastobom/shared';
import { emToneladas } from '../lib/format';
import type { AvaliacaoViagem } from '../lib/viagens';

export interface SeletorViagemProps {
  resumo: ViagensDoDia | undefined;
  carregando: boolean;
  avaliacao: AvaliacaoViagem;
  /** Peso do pedido que vai entrar; null = desconhecido. */
  pesoKg: number | null;
  escolha: EscolhaViagem;
  onEscolher: (v: EscolhaViagem) => void;
  nomeCaminhao: string;
  /** Nome da viagem escolhida (0031), editável aqui. */
  nomeViagem: string;
  onNomeViagem: (nome: string) => void;
}

const T = (kg: number) => `${emToneladas(kg)} t`;

export function SeletorViagem({
  resumo,
  carregando,
  avaliacao,
  pesoKg,
  escolha,
  onEscolher,
  nomeCaminhao,
  nomeViagem,
  onNomeViagem,
}: SeletorViagemProps): React.ReactElement {
  const viagens = resumo?.viagens ?? [];
  const cap = resumo?.capacidadeKg ?? 0;
  const max = avaliacao.maxViagensDia;
  const proxima = Math.max(0, ...viagens.map((v) => v.numero)) + 1;
  const limiteCheio = max !== null && viagens.length >= max;
  const peso = pesoKg ?? 0;
  const selecionada = avaliacao.numero;

  const opcao = (ativo: boolean, desabilitado: boolean) =>
    `flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-sm transition ${
      desabilitado
        ? 'cursor-not-allowed border-linha bg-creme-50 text-pedra opacity-70'
        : ativo
          ? 'border-mata bg-folha-claro text-mata-escuro ring-1 ring-mata/40'
          : 'border-linha bg-papel text-tinta hover:border-mata/40'
    }`;

  return (
    <div className="mt-4">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-tinta">
        <Truck className="h-4 w-4 text-pedra" aria-hidden="true" />
        Viagem do {nomeCaminhao} neste dia
      </p>
      {carregando ? (
        <p className="mt-1 text-xs text-tinta-suave">Carregando as viagens…</p>
      ) : (
        <div
          role="radiogroup"
          aria-label="Viagem"
          className="mt-1.5 space-y-1.5"
        >
          {viagens.map((v) => {
            const ativo = selecionada === v.numero;
            const total = v.pesoKg + (ativo ? peso : 0);
            return (
              <button
                key={v.numero}
                type="button"
                role="radio"
                aria-checked={ativo}
                disabled={v.saiu}
                onClick={() => onEscolher(v.numero)}
                className={opcao(ativo, v.saiu)}
              >
                <span className="font-semibold">
                  {v.numero}ª viagem
                  {v.nome && <span className="font-normal"> · {v.nome}</span>}
                  {escolha === null && avaliacao.sugestao === v.numero && (
                    <span className="ml-1.5 text-[11px] font-normal text-mata">
                      (sugerida)
                    </span>
                  )}
                </span>
                <span className="text-right text-xs">
                  {v.saiu
                    ? 'já saiu em rota'
                    : `${T(ativo ? total : v.pesoKg)}${cap > 0 ? ` de ${T(cap)}` : ''} · ${
                        v.pedidos === 1 ? '1 pedido' : `${v.pedidos} pedidos`
                      }${ativo ? ' (com este)' : ''}`}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={avaliacao.ehNova}
            disabled={limiteCheio}
            onClick={() => onEscolher('nova')}
            className={opcao(avaliacao.ehNova, limiteCheio)}
          >
            <span className="flex items-center gap-1.5 font-semibold">
              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
              Nova viagem ({proxima}ª)
              {escolha === null && avaliacao.ehNova && (
                <span className="text-[11px] font-normal text-mata">
                  (sugerida)
                </span>
              )}
            </span>
            <span className="text-right text-xs">
              {limiteCheio
                ? `limite de ${max} viagens no dia`
                : `${T(peso)}${cap > 0 ? ` de ${T(cap)}` : ''}${
                    max !== null
                      ? ` · ${viagens.length + 1} de ${max} no dia`
                      : ''
                  }`}
            </span>
          </button>
        </div>
      )}

      {/* Nome da viagem (0031): "1ª São Gonçalo", "2ª João Neri". Vale para
          a viagem inteira — trocar aqui renomeia para todos os pedidos dela. */}
      {!carregando && (
        <label className="mt-2 block">
          <span className="text-xs font-semibold text-tinta">
            Nome da {selecionada}ª viagem{' '}
            <span className="font-normal text-pedra">
              (opcional · {nomeViagem.length}/20)
            </span>
          </span>
          <input
            type="text"
            value={nomeViagem}
            maxLength={20}
            placeholder="Ex.: São Gonçalo, João Neri"
            onChange={(e) => onNomeViagem(e.target.value)}
            className="mt-1 w-full rounded-lg border border-linha bg-creme-50 px-3 py-2 text-sm text-tinta outline-none transition focus:border-mata/40 focus:bg-papel"
          />
        </label>
      )}

      {!carregando && avaliacao.folgaKg !== null && avaliacao.folgaKg < 0 && (
        <p className="mt-2 rounded-lg border border-terra/40 bg-terra-claro px-3 py-2 text-xs text-terra-escuro">
          A {selecionada}ª viagem fica com {T(avaliacao.carga.pesoKg)} de{' '}
          {T(cap)} — passa {T(-avaliacao.folgaKg)}. Dá para agendar assim mesmo;
          confira a carga.
        </p>
      )}
      {!carregando && avaliacao.motivo === 'limite' && (
        <p className="mt-2 rounded-lg border border-terra/40 bg-terra-claro px-3 py-2 text-xs text-terra-escuro">
          O {nomeCaminhao} já tem {viagens.length}{' '}
          {viagens.length === 1 ? 'viagem' : 'viagens'} neste dia e o limite é{' '}
          {max}. Coloque o pedido numa viagem que já existe, ou escolha outro
          caminhão ou outro dia.
        </p>
      )}
    </div>
  );
}
