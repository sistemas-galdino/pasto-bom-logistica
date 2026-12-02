// Página REGRAS DO SISTEMA (somente logística) — pedido da Natália, 01/12/2026.
//
// Mostra como os indicadores são calculados. O texto mora em
// public/regras/otif.html, uma página estática: assim a regra se lê igual
// dentro do sistema e fora dele (impressa, mandada por e-mail), e mudar o texto
// não exige mexer em componente.
//
// Novas regras entram como mais um item em REGRAS.

import React, { useState } from 'react';

const REGRAS = [
  {
    chave: 'otif',
    rotulo: 'OTIF e tempo de atendimento',
    arquivo: '/regras/otif.html',
  },
  {
    chave: 'viagens',
    rotulo: 'Viagens e separação',
    arquivo: '/regras/viagens.html',
  },
] as const;

export default function RegrasSistema(): React.ReactElement {
  const [atual, setAtual] = useState<string>(REGRAS[0].chave);
  const regra = REGRAS.find((r) => r.chave === atual) ?? REGRAS[0];

  return (
    <div className="flex h-full flex-col gap-3 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Regras" className="flex flex-wrap gap-1.5">
          {REGRAS.map((r) => (
            <button
              key={r.chave}
              type="button"
              role="tab"
              aria-selected={r.chave === atual}
              onClick={() => setAtual(r.chave)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                r.chave === atual
                  ? 'bg-mata text-creme-50'
                  : 'border border-linha bg-papel text-tinta-suave hover:border-mata/30 hover:text-mata'
              }`}
            >
              {r.rotulo}
            </button>
          ))}
        </div>
        <a
          href={regra.arquivo}
          target="_blank"
          rel="noopener"
          className="rounded-lg border border-linha bg-papel px-3 py-1.5 text-xs font-semibold text-tinta-suave hover:border-mata/30 hover:text-mata"
        >
          Abrir em nova aba para imprimir
        </a>
      </div>
      <iframe
        key={regra.chave}
        src={regra.arquivo}
        title={regra.rotulo}
        className="min-h-0 w-full flex-1 rounded-xl2 border border-linha bg-papel shadow-carta"
      />
    </div>
  );
}
