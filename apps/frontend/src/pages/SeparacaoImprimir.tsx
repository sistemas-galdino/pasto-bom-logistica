// Lista de separação em papel — pedido da Natália por áudio (08/2026).
//
// "Coloca pra gente lá aonde tem o menu de separação (...) uma flagzinha para a
//  gente conseguir baixar essa lista de separação em pdf (...) porque a gente
//  ainda não automatizou todo mundo eletrônico, então se o Johnny sentir
//  necessidade de baixar aquele pedido em pdf para o pessoal separar (...)"
//
// A regra dura dela: "que não misture um pedido de um caminhão para o outro".
// Daí UMA FOLHA POR VIAGEM: a folha não tem como conter carga de dois
// caminhões, e o Johnny pode entregar uma folha para cada pessoa do galpão. O
// formato ela deixou a nosso critério ("da maneira mais fácil que você achar").
//
// POR QUE window.print() E NÃO UMA BIBLIOTECA DE PDF
// ---------------------------------------------------------------------------
// jspdf/pdfmake custariam ~350-400 KB no bundle, posicionamento manual de cada
// text(x, y) — nada de reaproveitar componente — e paginação por aritmética. Em
// troca dariam só o nome do arquivo automático. O diálogo de impressão do
// navegador já tem "Salvar como PDF", e o destino real disto é a IMPRESSORA do
// galpão, não um arquivo.
//
// A tela fica FORA do AppShell (ver App.tsx): sem sidebar e sem topbar não há
// nada a esconder na impressão, e ela abre em aba nova sem perder o filtro da
// tela de separação.

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Printer, X } from 'lucide-react';
import type { Entrega, PeriodoEntrega } from '@pastobom/shared';
import { api } from '../lib/api';
import { emToneladas } from '../lib/format';
import { hojeLocal, isoDeData } from '../lib/datas';
import { useAuth } from '../auth/AuthProvider';

const SEM_CAMINHAO = 'Sem caminhão';

const PERIODO_ROTULO: Record<PeriodoEntrega, string> = {
  manha: 'MANHÃ',
  tarde: 'TARDE',
};

// --- datas (sempre locais; nunca `new Date('YYYY-MM-DD')`) -----------------

function dataLonga(iso: string): string {
  const p = iso.split('-').map(Number);
  const ano = p[0];
  const mes = p[1];
  const dia = p[2];
  if (ano === undefined || mes === undefined || dia === undefined) return iso;
  return new Date(ano, mes - 1, dia).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatarQtd(qtd: number): string {
  return qtd.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
}

/** Caminhão da viagem, com o mesmo rótulo da tela de separação. */
function caminhaoDe(e: Entrega): string {
  return e.caminhaoNome || SEM_CAMINHAO;
}

/**
 * Ordena as viagens do papel: caminhão, período, cliente, nº da OV.
 *
 * Mesmo critério da agenda (ver agenda-grupos.ts em @pastobom/shared), aqui
 * sobre `Entrega[]` em vez de `AgendaEntrega[]`. "Sem caminhão" no fim, para a
 * pendência não abrir o maço.
 */
function ordenar(entregas: Entrega[]): Entrega[] {
  const ordemPeriodo: Record<string, number> = { manha: 0, tarde: 1 };
  return [...entregas].sort((a, b) => {
    const ca = caminhaoDe(a);
    const cb = caminhaoDe(b);
    if (ca !== cb) {
      if (ca === SEM_CAMINHAO) return 1;
      if (cb === SEM_CAMINHAO) return -1;
      const porCaminhao = ca.localeCompare(cb, 'pt-BR');
      if (porCaminhao !== 0) return porCaminhao;
    }
    const pa = ordemPeriodo[a.periodo ?? ''] ?? 9;
    const pb = ordemPeriodo[b.periodo ?? ''] ?? 9;
    if (pa !== pb) return pa - pb;
    const porCliente = a.clienteNome.localeCompare(b.clienteNome, 'pt-BR', {
      sensitivity: 'base',
    });
    if (porCliente !== 0) return porCliente;
    return a.orixNumero.localeCompare(b.orixNumero, 'pt-BR', { numeric: true });
  });
}

export default function SeparacaoImprimir(): React.ReactElement {
  const [params] = useSearchParams();
  const { papel } = useAuth();
  const podeSeparar = papel === 'logistica' || papel === 'almoxarifado';

  const modo = params.get('modo') === 'atrasados' ? 'atrasados' : 'dia';
  const dia = params.get('dia') ?? isoDeData(hojeLocal());
  const caminhaoFiltro = params.get('caminhao');
  // 02/12/2026: impressão POR VIAGEM (uma folha por carga, com todos os
  // pedidos dela) quando a tela de Separação está agrupada por viagem ou por
  // motorista. No agrupamento por turno continua uma folha por pedido.
  const porViagem =
    params.get('agrupar') === 'viagem' || params.get('agrupar') === 'motorista';
  const cargaFiltro = params.get('carga');
  const motoristaFiltro = params.get('motorista');
  const dataViagemFiltro = params.get('dataViagem');
  // Turno do card que mandou imprimir: a folha é a dele, não a viagem inteira.
  const turnoFiltro = params.get('turno');

  // MESMA queryKey da tela de Separação: abre com o cache quente de quem
  // clicou no botão.
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['entregas', 'separacao'],
    queryFn: ({ signal }) =>
      api.listarEntregas({ status: ['agendada'], comCarga: true }, signal),
    enabled: podeSeparar,
  });

  const isoHoje = isoDeData(hojeLocal());

  const viagens = React.useMemo(() => {
    const todas = data ?? [];
    const daSelecao =
      modo === 'atrasados'
        ? todas.filter((e) => e.dataAgendada < isoHoje)
        : todas.filter((e) => e.dataAgendada === dia);
    const filtradas = daSelecao.filter(
      (e) =>
        (caminhaoFiltro === null || caminhaoDe(e) === caminhaoFiltro) &&
        (cargaFiltro === null ||
          String(e.carga?.numero ?? '') === cargaFiltro) &&
        (motoristaFiltro === null ||
          (e.motoristaNome || 'Sem motorista') === motoristaFiltro) &&
        (dataViagemFiltro === null || e.dataAgendada === dataViagemFiltro) &&
        (turnoFiltro === null || e.periodo === turnoFiltro),
    );
    return ordenar(filtradas);
  }, [
    data,
    modo,
    dia,
    isoHoje,
    caminhaoFiltro,
    cargaFiltro,
    motoristaFiltro,
    dataViagemFiltro,
    turnoFiltro,
  ]);

  /** Uma folha por VIAGEM (carga do caminhão no dia), na ordem caminhão/carga. */
  const cargas = React.useMemo(() => {
    if (!porViagem) return [];
    const mapa = new Map<string, Entrega[]>();
    for (const e of viagens) {
      // Uma folha por CARD da tela: viagem + turno (manhã antes da tarde).
      const turno =
        e.periodo === 'tarde' ? '1' : e.periodo === 'manha' ? '0' : '2';
      const chave = `${e.dataAgendada}|${turno}|${caminhaoDe(e)}|${String(e.carga?.numero ?? 99).padStart(2, '0')}`;
      const lista = mapa.get(chave) ?? [];
      lista.push(e);
      mapa.set(chave, lista);
    }
    return [...mapa.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'pt-BR'))
      .map(([chave, lista]) => ({ chave, lista }));
  }, [porViagem, viagens]);
  const totalFolhas = porViagem ? cargas.length : viagens.length;

  const titulo =
    modo === 'atrasados' ? 'ATRASADOS' : dataLonga(dia).toUpperCase();

  if (!podeSeparar) {
    return (
      <div className="p-8">
        <p className="text-sm text-tinta-suave">
          Esta lista é da logística e do almoxarifado.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[820px] p-6 print:p-0">
      {/* Barra de controle: some na impressão. */}
      <div className="nao-imprimir mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-linha bg-papel p-3">
        <div className="text-sm text-tinta-suave">
          <strong className="font-semibold text-mata-escuro">
            Lista de separação
          </strong>{' '}
          · {titulo}
          {caminhaoFiltro ? ` · ${caminhaoFiltro}` : ''}
          {cargaFiltro ? ` · ${cargaFiltro}ª viagem` : ''}
          {motoristaFiltro ? ` · ${motoristaFiltro}` : ''} ·{' '}
          {totalFolhas === 1 ? '1 folha' : `${totalFolhas} folhas`}
        </div>
        <div className="flex items-center gap-2">
          {/* Manual de propósito: window.print() num useEffect dispara antes de
              os dados chegarem e imprime folha vazia. */}
          <button
            type="button"
            onClick={() => window.print()}
            disabled={viagens.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-mata px-3 py-1.5 text-xs font-bold text-creme-50 transition hover:bg-mata-escuro disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            Imprimir / Salvar como PDF
          </button>
          <button
            type="button"
            onClick={() => window.close()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-linha px-3 py-1.5 text-xs font-semibold text-tinta-suave transition hover:border-mata/30 hover:text-mata"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Fechar
          </button>
        </div>
      </div>

      {isLoading && (
        <p className="nao-imprimir text-sm text-tinta-suave">Carregando…</p>
      )}
      {isError && (
        <p className="nao-imprimir text-sm text-brasa-escuro">
          {error instanceof Error ? error.message : 'Falha ao carregar.'}
        </p>
      )}
      {!isLoading && !isError && viagens.length === 0 && (
        <p className="nao-imprimir text-sm text-tinta-suave">
          Nada a separar nesta seleção.
        </p>
      )}

      {porViagem
        ? cargas.map((c, i) => (
            <FolhaViagem
              key={c.chave}
              entregas={c.lista}
              numero={i + 1}
              total={cargas.length}
              titulo={
                modo === 'atrasados'
                  ? dataLonga(c.lista[0]?.dataAgendada ?? dia)
                  : titulo
              }
            />
          ))
        : viagens.map((e, i) => (
            <Folha
              key={e.id}
              entrega={e}
              numero={i + 1}
              total={viagens.length}
              titulo={titulo}
            />
          ))}
    </div>
  );
}

interface FolhaProps {
  entrega: Entrega;
  numero: number;
  total: number;
  titulo: string;
}

/**
 * Uma folha A4 — uma viagem.
 *
 * Tudo em preto no branco e com fonte grande: isto vai para uma prancheta em
 * galpão, com luz ruim. A quantidade vem antes do nome e em corpo maior porque
 * é o que o separador lê primeiro.
 */
function Folha({
  entrega,
  numero,
  total,
  titulo,
}: FolhaProps): React.ReactElement {
  const local = [entrega.bairro, entrega.cidadeCliente]
    .filter((p) => p && p.trim().length > 0)
    .join(' · ');

  return (
    <section className="folha mb-8 border border-tinta/30 p-5 text-tinta print:mb-0 print:border-0 print:p-0">
      <header className="flex items-baseline justify-between gap-3 border-b-2 border-tinta pb-1.5">
        <h1 className="text-[0.9375rem] font-bold uppercase tracking-wide">
          Pasto Bom — Lista de separação
        </h1>
        <span className="text-[0.8125rem] font-bold">
          {titulo}
          {entrega.periodo ? ` · ${PERIODO_ROTULO[entrega.periodo]}` : ''}
        </span>
      </header>

      <dl className="mt-2 grid grid-cols-[auto_1fr_auto_1fr] gap-x-3 gap-y-1 text-[0.8125rem]">
        <dt className="font-bold uppercase">Caminhão</dt>
        {/* Sem a placa: `Entrega` não a carrega, e buscá-la exigiria mexer no
            backend por um detalhe que o galpão não usa — lá o caminhão é
            chamado pelo nome. */}
        <dd>{entrega.caminhaoNome || '—'}</dd>
        <dt className="font-bold uppercase">Motorista</dt>
        <dd>{entrega.motoristaNome || '—'}</dd>

        <dt className="font-bold uppercase">Cliente</dt>
        <dd className="font-semibold">{entrega.clienteNome || '—'}</dd>
        <dt className="font-bold uppercase">Pedido nº</dt>
        <dd className="font-semibold">{entrega.orixNumero || '—'}</dd>

        <dt className="font-bold uppercase">Local</dt>
        <dd className="col-span-3">{local || '—'}</dd>
      </dl>

      <table className="mt-3 w-full border-collapse text-[0.8125rem]">
        <thead>
          <tr className="border-y-2 border-tinta text-left">
            <th className="w-[70px] py-1 text-right font-bold uppercase">
              Quant.
            </th>
            <th className="py-1 pl-3 font-bold uppercase">Produto</th>
            <th className="w-[90px] py-1 text-center font-bold uppercase">
              Conferido
            </th>
          </tr>
        </thead>
        <tbody>
          {entrega.itens.length === 0 ? (
            <tr>
              <td colSpan={3} className="py-3 text-center">
                Esta viagem não tem itens.
              </td>
            </tr>
          ) : (
            entrega.itens.map((item) => (
              <tr key={item.id} className="border-b border-tinta/30">
                <td className="py-1.5 text-right align-top text-[1rem] font-bold">
                  {formatarQtd(item.qtd)}
                </td>
                <td className="break-words py-1.5 pl-3 align-top">
                  {item.nomeProduto || item.produtoCodigo}
                </td>
                {/* Quadradinho para marcar à mão: é assim que o galpão trabalha
                    hoje, e é por isso que esta folha existe. */}
                <td className="py-1.5 text-center align-top">
                  <span className="inline-block h-4 w-4 border border-tinta" />
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      <p className="mt-2 text-[0.8125rem]">
        <strong>Total:</strong>{' '}
        {entrega.pesoTotalKg === null
          ? 'peso pendente'
          : `${emToneladas(entrega.pesoTotalKg)} t`}{' '}
        ·{' '}
        {entrega.itens.length === 1
          ? '1 item'
          : `${entrega.itens.length} itens`}
      </p>

      <footer className="mt-5 flex items-end justify-between gap-4 text-[0.75rem]">
        <span className="flex-1">
          Separado por:{' '}
          <span className="inline-block w-40 border-b border-tinta" />
        </span>
        <span>
          Hora: <span className="inline-block w-16 border-b border-tinta" />
        </span>
        <span>
          Conferido:{' '}
          <span className="inline-block w-20 border-b border-tinta" />
        </span>
        <span className="whitespace-nowrap text-tinta/70">
          folha {numero} de {total}
        </span>
      </footer>
    </section>
  );
}

/**
 * Uma folha A4 — uma VIAGEM (carga do caminhão), com todos os pedidos dela.
 *
 * Só POR CLIENTE (Natália, 02/12/2026: "tire a lista de produtos acima,
 * deixa apenas por cliente"): cada pedido com os seus produtos e o
 * quadradinho para marcar.
 */
function FolhaViagem({
  entregas,
  numero,
  total,
  titulo,
}: {
  entregas: Entrega[];
  numero: number;
  total: number;
  titulo: string;
}): React.ReactElement {
  const primeira = entregas[0] as Entrega;
  const periodos = [
    ...new Set(entregas.map((e) => e.periodo).filter(Boolean)),
  ] as PeriodoEntrega[];
  const motoristas = [
    ...new Set(entregas.map((e) => e.motoristaNome || '—')),
  ].join(', ');
  const pesoSeparacao = entregas.some((e) => e.pesoTotalKg === null)
    ? null
    : entregas.reduce((s, e) => s + (e.pesoTotalKg ?? 0), 0);

  return (
    <section className="folha mb-8 border border-tinta/30 p-5 text-tinta print:mb-0 print:border-0 print:p-0">
      <header className="flex items-baseline justify-between gap-3 border-b-2 border-tinta pb-1.5">
        <h1 className="text-[0.9375rem] font-bold uppercase tracking-wide">
          Pasto Bom — Separação da viagem
        </h1>
        <span className="text-[0.8125rem] font-bold">
          {titulo}
          {periodos.length > 0
            ? ` · ${periodos.map((p) => PERIODO_ROTULO[p]).join(' + ')}`
            : ''}
        </span>
      </header>

      <dl className="mt-2 grid grid-cols-[auto_1fr_auto_1fr] gap-x-3 gap-y-1 text-[0.8125rem]">
        <dt className="font-bold uppercase">Caminhão</dt>
        <dd className="font-semibold">
          {primeira.caminhaoNome || '—'}
          {primeira.carga ? ` · ${primeira.carga.numero}ª viagem` : ''}
          {primeira.carga?.nome ? ` · ${primeira.carga.nome}` : ''}
        </dd>
        <dt className="font-bold uppercase">Motorista</dt>
        <dd>{motoristas}</dd>
        <dt className="font-bold uppercase">Pedidos</dt>
        <dd>{entregas.length}</dd>
        <dt className="font-bold uppercase">Peso</dt>
        <dd>
          {pesoSeparacao === null
            ? 'peso pendente'
            : `${emToneladas(pesoSeparacao)} t`}
          {primeira.carga && primeira.carga.capacidadeKg > 0
            ? ` de ${emToneladas(primeira.carga.capacidadeKg)} t`
            : ''}
        </dd>
      </dl>

      <h2 className="mt-3 text-[0.8125rem] font-bold uppercase">Por cliente</h2>
      {entregas.map((e) => {
        const local = [e.bairro, e.cidadeCliente]
          .filter((p) => p && p.trim().length > 0)
          .join(' · ');
        return (
          <div
            key={e.id}
            className="mt-2 break-inside-avoid border-t border-tinta/40 pt-1.5 text-[0.8125rem]"
          >
            <p className="font-semibold">
              {e.clienteNome || '—'} · Pedido nº {e.orixNumero || '—'}
              {e.periodo ? ` · ${PERIODO_ROTULO[e.periodo]}` : ''}
            </p>
            {local && <p className="text-tinta/80">{local}</p>}
            <ul className="mt-0.5">
              {e.itens.map((i) => (
                <li key={i.id} className="flex items-start gap-2 py-0.5">
                  <span className="w-[70px] shrink-0 text-right text-[1rem] font-bold">
                    {formatarQtd(i.qtd)}
                  </span>
                  <span className="min-w-0 flex-1 break-words pl-1">
                    {i.nomeProduto || i.produtoCodigo}
                  </span>
                  {/* Quadradinho para marcar à mão na separação. */}
                  <span className="mt-0.5 inline-block h-4 w-4 shrink-0 border border-tinta" />
                </li>
              ))}
            </ul>
          </div>
        );
      })}

      <footer className="mt-5 flex items-end justify-between gap-4 text-[0.75rem]">
        <span className="flex-1">
          Separado por:{' '}
          <span className="inline-block w-40 border-b border-tinta" />
        </span>
        <span>
          Hora: <span className="inline-block w-16 border-b border-tinta" />
        </span>
        <span>
          Conferido:{' '}
          <span className="inline-block w-20 border-b border-tinta" />
        </span>
        <span className="whitespace-nowrap text-tinta/70">
          folha {numero} de {total}
        </span>
      </footer>
    </section>
  );
}
