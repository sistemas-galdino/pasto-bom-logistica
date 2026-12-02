// [AGENTE API] Rotas de ENTREGAS (a viagem) — Onda 2.
//
//   GET   /api/entregas                      -> Entrega[]   (filtros por query)
//   GET   /api/entregas/:id                  -> Entrega
//   GET   /api/pedidos/:id/saldo             -> SaldoItem[]
//   POST  /api/entregas                      -> 201 Entrega (o "agendar")
//   POST  /api/entregas/:id/transicao        -> Entrega
//   POST  /api/entregas/:id/reverter         -> Entrega
//   PATCH /api/entregas/:id/separacao        -> Entrega     ("dar OK" na viagem)
//   PATCH /api/entregas/:id/itens/:itemId/separacao -> Entrega
//   POST  /api/entregas/:id/proxima          -> Entrega     (a próxima parada)
//   GET   /api/minhas-entregas?dias=          -> Entrega[]   (app do motorista)
//
// A autorização "grossa" (leitura x escrita por papel) é do porteiro global
// (auth.ts). Aqui ficam as guardas finas: só logística agenda e reverte; o
// motorista só enxerga e encerra as próprias viagens.
//
// O prefixo /api é aplicado no registro do plugin (server.ts).

import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';

import type { StatusEntrega } from '@pastobom/shared';

import { log } from '../../log.js';
import { exigirLogistica } from '../guards.js';
import { TransicaoError } from '../../services/erros.js';
import {
  cargasDasEntregas,
  viagensDoCaminhaoNoDia,
} from '../../services/carga.js';
import {
  carregarEntrega,
  criarEntrega,
  definirSeparacaoEntrega,
  definirSeparacaoItemEntrega,
  listarEntregas,
  reordenarParadas,
  definirProximaEntrega,
  reagendarEntrega,
  reverterEntrega,
  saldoDoPedido,
  transicionarEntrega,
  trocarViagemDaEntrega,
} from '../../services/entregas.js';

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const STATUS: readonly StatusEntrega[] = [
  'agendada',
  'em_rota',
  'entregue',
  'nao_realizado',
  'cancelada',
];

const statusEnum = z.enum([
  'agendada',
  'em_rota',
  'entregue',
  'nao_realizado',
  'cancelada',
]);

const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Viagem (0029): 1ª…50ª ou "nova". */
const viagemSchema = z.union([
  z.number().int().min(1).max(50),
  z.literal('nova'),
]);

const criarSchema = z.object({
  pedidoId: z.string().uuid(),
  dataAgendada: z.string().regex(DATA_ISO, 'Use o formato YYYY-MM-DD.'),
  periodo: z.enum(['manha', 'tarde']),
  motoristaId: z.string().uuid(),
  caminhaoId: z.string().uuid(),
  propriedadeCodigo: z.string().optional(),
  /** produto_codigo -> quantidade desta viagem. */
  quantidades: z.record(z.string(), z.number().finite().nonnegative()),
  /**
   * produto_codigo -> peso unitário em kg, digitado na tela. Opcional: só vem
   * quando falta peso ou quando a equipe alterou um peso que ela mesma informou
   * antes (o caso da soja, que muda a cada compra).
   */
  pesos: z.record(z.string(), z.number().finite().positive()).optional(),
  /** Recado de quem agendou (0027). */
  observacaoAgendamento: z.string().max(1000).optional(),
  /** O cliente escolheu esta data (0028). */
  clientePediuData: z.boolean().optional(),
  /** Viagem escolhida (0029): número, 'nova', ou ausente = a sugestão. */
  viagem: viagemSchema.optional(),
  /** Nome da viagem (0031). */
  viagemNome: z.string().trim().max(20).optional(),
});

/**
 * Reagendamento: tudo opcional, mas ao menos um campo.
 *
 * O que NÃO está aqui não pode ser reinterpretado depois: quantidades, pesos,
 * propriedade e status ficam fora de propósito — mudar carga ou destino é uma
 * viagem nova, não a mesma noutro dia.
 */
const reagendarSchema = z
  .object({
    dataAgendada: z
      .string()
      .regex(DATA_ISO, 'Use o formato YYYY-MM-DD.')
      .optional(),
    periodo: z.enum(['manha', 'tarde']).optional(),
    motoristaId: z.string().uuid().optional(),
    caminhaoId: z.string().uuid().optional(),
    motivo: z.string().trim().min(3).max(500).optional(),
    /** Motivo da lista (0028); obrigatório quando a data muda. */
    motivoReagendamento: z.string().trim().min(1).max(120).optional(),
    /** Reenviar o aviso ao cliente. Falso por padrão: ver reagendarEntrega. */
    avisarCliente: z.boolean().optional(),
    /** Viagem escolhida (0029). */
    viagem: viagemSchema.optional(),
    /** Nome da viagem (0031). */
    viagemNome: z.string().trim().max(20).optional(),
  })
  .refine(
    (o) =>
      o.dataAgendada !== undefined ||
      o.periodo !== undefined ||
      o.motoristaId !== undefined ||
      o.caminhaoId !== undefined ||
      o.viagem !== undefined ||
      o.viagemNome !== undefined,
    { message: 'Informe ao menos um campo a alterar.' },
  );

const transicaoSchema = z.object({
  para: statusEnum,
  observacao: z.string().max(2000).optional(),
  motivo: z.string().max(1000).optional(),
  // Entrega parcial declarada (0025) — só com para: 'entregue'.
  entregues: z.record(z.string(), z.number()).optional(),
  restanteRecusado: z.boolean().optional(),
  motivoRecusa: z.string().max(1000).optional(),
  /** Só com para: 'entregue' (0028): o dia em que o cliente recebeu. */
  dataEntregaReal: z
    .string()
    .regex(DATA_ISO, 'Use o formato YYYY-MM-DD.')
    .optional(),
});

const reverterSchema = z.object({ para: statusEnum });

const reordenarSchema = z.object({
  motoristaId: z.string().uuid(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  ordem: z.array(z.string().uuid()).min(1).max(200),
});

const separacaoSchema = z.object({ separado: z.boolean() });

/**
 * Janela da rota do motorista. Teto de 30 dias: a tela é do DIA, e uma janela
 * grande aqui traria de volta o problema que o corte por data resolveu.
 */
const minhasEntregasSchema = z.object({
  dias: z.coerce.number().int().min(1).max(30).optional(),
});

/** CSV de status ('agendada,em_rota') -> lista validada. */
function parseStatus(bruto: unknown): StatusEntrega[] | undefined {
  if (typeof bruto !== 'string' || bruto.trim() === '') return undefined;
  const lista = bruto
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is StatusEntrega => STATUS.includes(s as StatusEntrega));
  return lista.length > 0 ? lista : undefined;
}

/** Data ISO válida ou undefined (nunca deixa string arbitrária virar filtro). */
function parseData(bruto: unknown): string | undefined {
  if (typeof bruto !== 'string' || !DATA_ISO.test(bruto)) return undefined;
  return bruto;
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export async function entregasRoutes(app: FastifyInstance): Promise<void> {
  // GET /entregas?status=&de=&ate=&motoristaId=&pedidoId=&naoRealizadoDias=
  app.get('/entregas', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    try {
      const entregas = await listarEntregas({
        status: parseStatus(q.status),
        de: parseData(q.de),
        ate: parseData(q.ate),
        motoristaId:
          typeof q.motoristaId === 'string' ? q.motoristaId : undefined,
        pedidoId: typeof q.pedidoId === 'string' ? q.pedidoId : undefined,
        naoRealizadoDesde: janelaNaoRealizado(q.naoRealizadoDias),
      });
      // ?comCarga=1 (tela de Separação, 02/12/2026): em qual carga do
      // caminhão no dia cada viagem caiu. Opcional porque custa uma leitura a
      // mais, e só quem agrupa por viagem precisa.
      if (q.comCarga === '1' || q.comCarga === 'true') {
        const cargas = await cargasDasEntregas(entregas);
        for (const e of entregas) e.carga = cargas.get(e.id) ?? null;
      }
      return reply.send(entregas);
    } catch (err) {
      return responderErro(reply, err, '[GET /entregas]');
    }
  });

  // GET /entregas/:id
  app.get('/entregas/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return reply.send(await carregarEntrega(id));
    } catch (err) {
      return responderErro(reply, err, `[GET /entregas/${id}]`);
    }
  });

  // GET /pedidos/:id/saldo — o que ainda falta entregar de um pedido.
  app.get('/pedidos/:id/saldo', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return reply.send(await saldoDoPedido(id));
    } catch (err) {
      return responderErro(reply, err, `[GET /pedidos/${id}/saldo]`);
    }
  });

  // POST /entregas — o "agendar" do quadro. Só logística.
  app.post('/entregas', async (req, reply) => {
    if (!exigirLogistica(req, reply)) return reply;
    const parsed = criarSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'body_invalido',
        message:
          'Informe pedidoId, dataAgendada, periodo, motoristaId, caminhaoId e as quantidades.',
        detalhes: parsed.error.issues,
      });
    }

    try {
      const entrega = await criarEntrega({
        ...parsed.data,
        atorUserId: req.usuario?.id ?? undefined,
      });
      return reply.code(201).send(entrega);
    } catch (err) {
      return responderErro(reply, err, '[POST /entregas]');
    }
  });

  // PATCH /entregas/:id/agendamento — reagendar sem voltar o card. Só logística.
  //
  // Rota com nome próprio, e não um PATCH /entregas/:id genérico: aquilo viraria
  // porta de entrada para editar status, itens e o que mais aparecesse.
  app.patch('/entregas/:id/agendamento', async (req, reply) => {
    if (!exigirLogistica(req, reply)) return reply;
    const { id } = req.params as { id: string };
    const parsed = reagendarSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'body_invalido',
        message:
          'Informe ao menos um de: dataAgendada, periodo, motoristaId, caminhaoId.',
        detalhes: parsed.error.issues,
      });
    }

    try {
      const entrega = await reagendarEntrega({
        entregaId: id,
        ...parsed.data,
        atorUserId: req.usuario?.id ?? undefined,
      });
      return reply.send(entrega);
    } catch (err) {
      return responderErro(reply, err, `[PATCH /entregas/${id}/agendamento]`);
    }
  });

  // PATCH /entregas/:id/viagem — troca a viagem (0029). Só logística.
  app.patch('/entregas/:id/viagem', async (req, reply) => {
    if (!exigirLogistica(req, reply)) return reply;
    const { id } = req.params as { id: string };
    const parsed = z.object({ viagem: viagemSchema }).safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'body_invalido',
        message: 'Informe a viagem: um número ou "nova".',
        detalhes: parsed.error.issues,
      });
    }
    try {
      return reply.send(
        await trocarViagemDaEntrega({
          entregaId: id,
          viagem: parsed.data.viagem,
        }),
      );
    } catch (err) {
      return responderErro(reply, err, `[PATCH /entregas/${id}/viagem]`);
    }
  });

  // GET /viagens?data=&caminhaoId=&ignorar= — as viagens do caminhão no dia,
  // para o seletor do agendamento (0029).
  app.get('/viagens', async (req, reply) => {
    const parsed = z
      .object({
        data: z.string().regex(DATA_ISO),
        caminhaoId: z.string().uuid(),
        ignorar: z.string().uuid().optional(),
      })
      .safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'query_invalida',
        message: 'Informe data (YYYY-MM-DD) e caminhaoId.',
      });
    }
    try {
      return reply.send(
        await viagensDoCaminhaoNoDia(
          parsed.data.data,
          parsed.data.caminhaoId,
          parsed.data.ignorar,
        ),
      );
    } catch (err) {
      return responderErro(reply, err, '[GET /viagens]');
    }
  });

  // POST /entregas/:id/transicao
  app.post('/entregas/:id/transicao', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = transicaoSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'body_invalido',
        message: 'Corpo da transição inválido.',
        detalhes: parsed.error.issues,
      });
    }

    try {
      const entrega = await transicionarEntrega({
        entregaId: id,
        para: parsed.data.para,
        observacao: parsed.data.observacao,
        motivo: parsed.data.motivo,
        entregues: parsed.data.entregues,
        restanteRecusado: parsed.data.restanteRecusado,
        motivoRecusa: parsed.data.motivoRecusa,
        dataEntregaReal: parsed.data.dataEntregaReal,
        atorUserId: req.usuario?.id ?? undefined,
        atorPapel: req.usuario?.papel,
      });
      return reply.send(entrega);
    } catch (err) {
      return responderErro(reply, err, `[POST /entregas/${id}/transicao]`);
    }
  });

  // PATCH /entregas/ordem — a logística reordena as paradas arrastando na
  // agenda (reunião de 24/09/2026). Rota estática: não colide com /:id/...
  app.patch('/entregas/ordem', async (req, reply) => {
    if (!exigirLogistica(req, reply)) return reply;
    const parsed = reordenarSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'body_invalido',
        message: 'Informe o motorista, o dia e as paradas na ordem nova.',
        detalhes: parsed.error.issues,
      });
    }
    try {
      const ordem = await reordenarParadas(parsed.data);
      return reply.send({ ordem });
    } catch (err) {
      return responderErro(reply, err, '[PATCH /entregas/ordem]');
    }
  });

  // POST /entregas/:id/reverter — só logística.
  app.post('/entregas/:id/reverter', async (req, reply) => {
    if (!exigirLogistica(req, reply)) return reply;
    const { id } = req.params as { id: string };
    const parsed = reverterSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'body_invalido',
        message: 'Informe o status de destino da reversão.',
        detalhes: parsed.error.issues,
      });
    }

    try {
      const entrega = await reverterEntrega({
        entregaId: id,
        para: parsed.data.para,
        atorUserId: req.usuario?.id ?? undefined,
        atorPapel: req.usuario?.papel,
      });
      return reply.send(entrega);
    } catch (err) {
      return responderErro(reply, err, `[POST /entregas/${id}/reverter]`);
    }
  });

  // PATCH /entregas/:id/separacao — "dar OK" na viagem inteira.
  // Escrita: logística + almoxarifado pelo write-gate global, e o motorista por
  // exceção explícita em auth.ts (a regra fina dele está no serviço).
  app.patch('/entregas/:id/separacao', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = separacaoSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'body_invalido',
        message: 'Informe separado: true|false.',
        detalhes: parsed.error.issues,
      });
    }

    try {
      const entrega = await definirSeparacaoEntrega({
        entregaId: id,
        separado: parsed.data.separado,
        atorUserId: req.usuario?.id ?? undefined,
        atorPapel: req.usuario?.papel,
      });
      return reply.send(entrega);
    } catch (err) {
      return responderErro(reply, err, `[PATCH /entregas/${id}/separacao]`);
    }
  });

  // PATCH /entregas/:id/itens/:itemId/separacao — item a item.
  app.patch('/entregas/:id/itens/:itemId/separacao', async (req, reply) => {
    const { id, itemId } = req.params as { id: string; itemId: string };
    const parsed = separacaoSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'body_invalido',
        message: 'Informe separado: true|false.',
        detalhes: parsed.error.issues,
      });
    }

    try {
      const entrega = await definirSeparacaoItemEntrega({
        entregaId: id,
        itemId,
        separado: parsed.data.separado,
      });
      return reply.send(entrega);
    } catch (err) {
      return responderErro(
        reply,
        err,
        `[PATCH /entregas/${id}/itens/${itemId}/separacao]`,
      );
    }
  });

  // GET /minhas-entregas — a rota do motorista logado.
  //
  // O motorista NUNCA escolhe de quem é a viagem: o filtro é o próprio uid,
  // vindo do token. É a mesma garantia que a rota antiga /minha-rota dava.
  //
  // A ROTA DO DIA PASSOU A SER DO DIA (Onda C). Antes, esta rota trazia TODAS
  // as agendada+em_rota do motorista, de qualquer data — uma tela chamada "Rota
  // do Dia" mostrando a semana inteira. Ficou tolerável enquanto a lista era só
  // uma lista; deixou de ser quando o motorista passou a SEQUENCIAR as paradas
  // (item 11 da Natália): ordenar "o dia" sobre uma lista que não é do dia não
  // significa nada.
  //
  // Duas exceções deliberadas ao corte por data, porque esconder trabalho a
  // fazer é pior que mostrar demais:
  //   - `em_rota` de QUALQUER data continua aparecendo: caminhão na estrada com
  //     data de ontem é viagem em curso, e ela não pode sumir da tela de quem
  //     está dirigindo;
  //   - `?dias=N` estende a janela para frente (o padrão é 1, só hoje), para a
  //     tela poder mostrar "amanhã" sem outra rota.
  app.get('/minhas-entregas', async (req, reply) => {
    const usuario = req.usuario;
    if (!usuario) {
      // Sem usuário resolvido (ALLOW_NO_AUTH em desenvolvimento) não há "meu".
      return reply.send([]);
    }

    const parsed = minhasEntregasSchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'query_invalida',
        message: 'dias precisa ser um inteiro de 1 a 30.',
        detalhes: parsed.error.issues,
      });
    }

    const motoristaId = usuario.id ?? undefined;
    const dias = parsed.data.dias ?? 1;

    try {
      const [doDia, naEstrada] = await Promise.all([
        listarEntregas(
          {
            motoristaId,
            status: ['agendada', 'em_rota'],
            de: hojeISO(),
            ate: hojeMaisDias(dias - 1),
          },
          true, // com destino: é o link do Maps do motorista
        ),
        listarEntregas({ motoristaId, status: ['em_rota'] }, true),
      ]);

      // União por id: a viagem em rota de hoje aparece nas duas consultas.
      const porId = new Map(doDia.map((e) => [e.id, e]));
      for (const e of naEstrada) porId.set(e.id, e);
      // A carga de cada viagem (02/12/2026): o motorista vê a rota agrupada
      // por carga — carrega, sai, entrega, volta. Falha aqui não derruba a
      // rota: sem a carga a tela mostra a lista simples de antes.
      const lista = [...porId.values()];
      try {
        const cargas = await cargasDasEntregas(lista);
        for (const e of lista) e.carga = cargas.get(e.id) ?? null;
      } catch (err) {
        log.warn(
          `[GET /minhas-entregas] cargas indisponíveis: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      return reply.send(lista);
    } catch (err) {
      return responderErro(reply, err, '[GET /minhas-entregas]');
    }
  });

  // POST /entregas/:id/proxima — o motorista aponta a próxima parada.
  //
  // Passa pelo portão global por uma exceção explícita em auth.ts (a mesma da
  // transição); a regra fina — só as próprias viagens, só agendada/em_rota — é
  // do serviço. A logística também pode chamar, para corrigir a sequência de
  // fora da estrada.
  app.post('/entregas/:id/proxima', async (req, reply) => {
    const { id } = req.params as { id: string };

    try {
      const entrega = await definirProximaEntrega({
        entregaId: id,
        usuarioId: req.usuario?.id ?? null,
        papel: req.usuario?.papel ?? null,
      });
      return reply.send(entrega);
    } catch (err) {
      return responderErro(reply, err, `[POST /entregas/${id}/proxima]`);
    }
  });
}

/** Data de hoje em ISO local — `toISOString()` viraria UTC e adiantaria o dia. */
function hojeISO(): string {
  return isoDeData(new Date());
}

function hojeMaisDias(dias: number): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return isoDeData(d);
}

function isoDeData(d: Date): string {
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mes}-${dia}`;
}

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

/**
 * Converte "?naoRealizadoDias=7" na data de corte das falhas exibidas.
 *
 * A coluna "Não realizado" do quadro é lista de trabalho, não arquivo: o saldo
 * já voltou para a fila sozinho, então a viagem de dois meses atrás ali é só
 * histórico e empurra para fora o que ainda precisa de atenção. Sem o
 * parâmetro, não corta nada.
 */
function janelaNaoRealizado(bruto: unknown): string | undefined {
  const dias = Number(bruto);
  if (!Number.isFinite(dias) || dias <= 0) return undefined;
  const corte = new Date();
  corte.setDate(corte.getDate() - Math.floor(dias));
  const mm = String(corte.getMonth() + 1).padStart(2, '0');
  const dd = String(corte.getDate()).padStart(2, '0');
  return `${corte.getFullYear()}-${mm}-${dd}`;
}

function responderErro(reply: FastifyReply, err: unknown, contexto: string) {
  if (err instanceof TransicaoError) {
    return reply
      .code(err.statusCode)
      .send({ error: err.codigo, message: err.message });
  }
  const mensagem = err instanceof Error ? err.message : String(err);
  log.error(`${contexto} erro inesperado: ${mensagem}`);
  return reply.code(500).send({ error: 'erro_interno', message: mensagem });
}
