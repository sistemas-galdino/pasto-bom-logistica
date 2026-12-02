// Tipos de domínio (camelCase) usados por backend e frontend.

export type StatusLogistico =
  | 'pendente'
  | 'agendada'
  | 'em_rota'
  | 'entregue'
  /** Saiu para entrega e não deu: cliente ausente, porteira fechada, chuva… */
  | 'nao_realizado'
  | 'cancelada';

/**
 * Status de uma ENTREGA (uma viagem), diferente do status do PEDIDO.
 *
 * O pedido responde "em que situação está a ordem de venda"; a entrega responde
 * "o que aconteceu com esta viagem". Separados de propósito: compartilhar o
 * mesmo tipo convidaria a confundir os dois para sempre.
 *
 * `nao_realizado` é TERMINAL: a viagem morreu. O saldo volta sozinho para o
 * pedido (a entrega deixa de consumir saldo) e remarcar é criar uma entrega
 * nova — o registro da que falhou fica no histórico.
 */
export type StatusEntrega =
  'agendada' | 'em_rota' | 'entregue' | 'nao_realizado' | 'cancelada';

/** Período de entrega. A reunião decidiu planejar por turno, não por horário. */
export type PeriodoEntrega = 'manha' | 'tarde';

export interface ItemPedido {
  id: string;
  produtoCodigo: string;
  nomeProduto: string;
  qtd: number;
  valorUnit: number;
  total: number;
  /** RF-2.2: marca de separação de mercadoria (Fase 2). */
  separado: boolean;
  /**
   * Peso UNITÁRIO do produto em kg (tabela produtos_peso), ou null quando ainda
   * não se sabe o peso — aí a equipe digita no agendamento. Nunca vem da API do
   * Órix, cujo campo `peso` é inutilizável (ver packages/shared/src/peso.ts).
   */
  pesoUnitKg: number | null;
}

export interface Pedido {
  id: string;
  orixIdPedido: string;
  orixNumero: string;
  empresa: number;
  clienteCodigo: string;
  clienteNome: string;
  cidadeCliente: string;
  vendedorCodigo: string;
  vendedorNome: string;
  propriedadeCodigo: string | null;
  valorTotal: number;
  dataPedido: string | null;
  statusOrix: string;
  statusOrixNome: string;
  statusLogistico: StatusLogistico;
  dataAgendada: string | null;
  /** Turno da entrega, escolhido no agendamento (junto com data/motorista/caminhão). */
  periodo: PeriodoEntrega | null;
  dataEntregue: string | null;
  /** Fase 3: motorista atribuído ao pedido (auth.uid). */
  motoristaId: string | null;
  /** Fase 3: nome do motorista resolvido via profiles (pode ser vazio). */
  motoristaNome: string | null;
  /** Caminhão que leva a carga; escolhido no agendamento, separado do motorista. */
  caminhaoId: string | null;
  caminhaoNome: string | null;
  /**
   * Bairro do cliente. Entregas são rurais (sem rua/número): o motorista se
   * orienta por bairro + cidade + nome do cliente.
   */
  bairro: string | null;
  /**
   * Contatos do cliente, do cadastro do Órix — o celular e o telefone, cada um
   * com o seu rótulo, sem repetir o mesmo número —, para a logística ligar ao
   * agendar. Vazio = sem número.
   */
  clienteTelefones: ContatoTelefone[];
  /**
   * Peso total da carga em kg = Σ(pesoUnitKg × qtd).
   * `null` quando ALGUM item ainda está sem peso — nesse caso o pedido não pode
   * ser agendado até a equipe completar os pesos que faltam.
   */
  pesoTotalKg: number | null;
  /** Observação livre (ex.: anotação do motorista na entrega). */
  observacoes?: string | null;
  /**
   * Por que a entrega não foi realizada. Obrigatório na transição para
   * `nao_realizado` — sem o motivo, a logística não sabe o que remarcar.
   */
  motivoNaoEntrega?: string | null;
  /** Fase 3: destino resolvido (só preenchido na rota do motorista). */
  destino?: DestinoEntrega | null;
  itens: ItemPedido[];
  criadoEm: string;
  atualizadoEm: string;
}

// ---------------------------------------------------------------------------
// Entregas (Onda 2): um pedido → N viagens
// ---------------------------------------------------------------------------

/** Um produto dentro de uma viagem, com a quantidade QUE VAI nesta viagem. */
export interface EntregaItem {
  id: string;
  produtoCodigo: string;
  nomeProduto: string;
  /** Quanto deste produto sai NESTA entrega (não é o total do pedido). */
  qtd: number;
  /**
   * Quanto o cliente de fato recebeu, declarado na conclusão (0025). null = não
   * declarado, e vale `qtd` — é o caso de toda entrega anterior à migração e de
   * toda viagem que ainda não terminou. Menor que `qtd` = entrega parcial.
   */
  qtdEntregue: number | null;
  separado: boolean;
  separadoEm: string | null;
  /**
   * Peso unitário do produto em kg, ou null quando ainda não se sabe.
   * Resolvido fora da tabela (produtos_peso), igual ao ItemPedido.
   */
  pesoUnitKg: number | null;
}

/**
 * Uma ENTREGA: uma viagem de parte (ou de tudo) de um pedido.
 *
 * Carrega os dados do pedido/cliente já resolvidos porque é assim que o cartão
 * do quadro precisa deles — o front não faz uma segunda chamada só para saber
 * de quem é a carga.
 */
/** As viagens de um caminhão num dia — seletor do agendamento (0029). */
export interface ViagensDoDia {
  capacidadeKg: number;
  /** null = sem limite cadastrado para a data. */
  maxViagensDia: number | null;
  viagens: {
    numero: number;
    pesoKg: number;
    pesoPendente: boolean;
    pedidos: number;
    /** Já saiu em rota: não recebe pedido novo. */
    saiu: boolean;
    periodos: PeriodoEntrega[];
    /** Nome dado pela logística (0031), ex.: "São Gonçalo". */
    nome: string | null;
  }[];
}

/** A carga (viagem do caminhão no dia) em que uma entrega caiu — cargas.ts. */
export interface CargaDaEntrega {
  numero: number;
  /** Peso total da carga (todas as paradas, inclusive as já concluídas). */
  pesoKg: number;
  capacidadeKg: number;
  paradas: number;
  concluidas: number;
  /** Nome da viagem (0031); null = sem nome. */
  nome: string | null;
}

export interface Entrega {
  id: string;
  pedidoId: string;
  status: StatusEntrega;

  dataAgendada: string;
  periodo: PeriodoEntrega | null;
  motoristaId: string | null;
  motoristaNome: string | null;
  caminhaoId: string | null;
  caminhaoNome: string | null;
  propriedadeCodigo: string | null;
  /**
   * Ordem desta parada dentro do dia do motorista (1 = primeira); null enquanto
   * ninguém sequenciou (migração 0022).
   *
   * Quem informa é o MOTORISTA, ao concluir a parada anterior — pedido da
   * Natália, item 11: "informar qual será o próximo cliente/entrega após a
   * conclusão da entrega atual". A logística lê; nesta rodada não edita.
   *
   * Não há unicidade no banco: empate é desempatado na leitura, para não travar
   * a rota na estrada por erro de banco.
   */
  ordemRota: number | null;
  /**
   * A carga do caminhão no dia em que esta viagem caiu (02/12/2026). Só vem
   * preenchida onde o servidor calcula (app do motorista); ausente nas demais.
   */
  carga?: CargaDaEntrega | null;
  /** Viagem ESCOLHIDA no agendamento (0029); null = calculada. */
  viagemNumero: number | null;

  dataEntregue: string | null;
  /**
   * OTIF (0028): a data COMBINADA com o cliente. Nasce igual à agendada e só
   * acompanha o reagendamento quando o motivo não penaliza (o cliente pediu).
   * Sempre preenchida: viagem anterior à 0028 cai na data agendada.
   */
  dataPrometida: string;
  /**
   * OTIF (0028): o dia em que o cliente RECEBEU, informado na baixa. Difere de
   * `dataEntregue` (a hora do clique) quando a baixa é feita depois. Null
   * enquanto não foi entregue.
   */
  dataEntregaReal: string | null;
  /** O cliente escolheu esta data (0028): a espera não conta como demora nossa. */
  clientePediuData: boolean;
  motivoNaoEntrega: string | null;
  observacoes: string | null;
  /**
   * Recado de quem AGENDOU a viagem (0027) — "ligar antes", "porteira de baixo".
   * Separado de `observacoes`, que é histórico. Null = sem observação.
   */
  observacaoAgendamento: string | null;
  /**
   * Só em nao_realizado: é o RESTANTE RECUSADO pelo cliente numa entrega parcial
   * (0025). Encerra o saldo em vez de devolvê-lo — ver `qtdConsumida`.
   */
  encerraSaldo: boolean;
  /** A viagem cuja conclusão parcial gerou este card; null nas demais. */
  origemEntregaId: string | null;
  /**
   * O PEDIDO desta viagem já teve alguma entrega que entregou menos do que levou
   * (`temDivergencia`). É o que pinta de amarelo a tag do número do pedido —
   * pedido da Natália, 24/09/2026.
   *
   * É do pedido, não da viagem, de propósito: o card que mais precisa do aviso é
   * o do RESTANTE, reagendado depois, e ele em si não divergiu de nada. A divisão
   * planejada no agendamento continua cinza: sem divergência declarada, não é
   * parcial.
   *
   * Calculado no servidor sobre TODAS as viagens do pedido, para não depender da
   * janela de datas que a tela carregou.
   */
  pedidoParcial: boolean;

  // --- dados do pedido, resolvidos para o cartão ---
  orixNumero: string;
  clienteCodigo: string;
  clienteNome: string;
  cidadeCliente: string;
  bairro: string | null;
  /** Data de ENTRADA da ordem de venda (o cartão mostra; a fila ordena por ela). */
  dataPedido: string | null;
  /** Vendedor da ordem de venda, como está no Órix; null quando vazio. */
  vendedorNome: string | null;

  /** Σ(pesoUnitKg × qtd) desta viagem; null se algum item está sem peso. */
  pesoTotalKg: number | null;
  /**
   * Destino resolvido (propriedade preferida; senão o cliente). Só preenchido
   * na rota do motorista — é o que alimenta o link do Google Maps.
   */
  destino?: DestinoEntrega | null;
  itens: EntregaItem[];

  criadoEm: string;
  atualizadoEm: string;
}

/**
 * Saldo de um produto de um pedido: o que ainda não foi para nenhuma viagem.
 * É o que a coluna "Pendente" do quadro mostra.
 */
export interface SaldoItem {
  produtoCodigo: string;
  nomeProduto: string;
  /** Quantidade total do produto no pedido (o que o Órix diz). */
  qtdPedido: number;
  /** Quanto já está comprometido com entregas que consomem saldo. */
  qtdComprometida: number;
  /** qtdPedido − qtdComprometida (nunca negativo). */
  qtdSaldo: number;
  pesoUnitKg: number | null;
  /**
   * De onde veio o peso: 'auto' (extraído do nome do produto) ou 'manual'
   * (digitado pela equipe). null quando não há peso. O agendamento pede
   * conferência do 'manual' — é o peso que muda a cada compra, como a soja.
   */
  pesoOrigem?: OrigemPeso | null;
  /** Quando o peso foi informado (ISO) — a tela mostra a data na conferência. */
  pesoAtualizadoEm?: string | null;
}

/** Destino de entrega resolvido (propriedade ou, na falta, cliente). */
export interface DestinoEntrega {
  latitude: string;
  longitude: string;
  endereco: string;
  cidade: string;
  uf: string;
}

/** Resumo de motorista para seleção pela logística. */
export interface MotoristaResumo {
  id: string;
  nome: string;
}

export interface Cliente {
  codigo: string;
  nome: string;
  celular: string;
  telefone: string;
  email: string;
  endereco: string;
  cidade: string;
  uf: string;
}

export interface Propriedade {
  codigo: string;
  clienteCodigo: string;
  nome: string;
  endereco: string;
  cidade: string;
  uf: string;
  latitude: string;
  longitude: string;
}

// ---------------------------------------------------------------------------
// Carga: caminhões e peso dos produtos
// ---------------------------------------------------------------------------

/** Caminhão da frota, com a capacidade máxima que pode carregar. */
export interface Caminhao {
  id: string;
  nome: string;
  placa: string | null;
  /** Capacidade máxima em kg (a tela mostra em toneladas). */
  capacidadeKg: number;
  ativo: boolean;
}

/** De onde veio o peso: 'auto' = parser do nome; 'manual' = digitado pela equipe. */
export type OrigemPeso = 'auto' | 'manual';

/** Peso unitário conhecido de um produto (tabela produtos_peso). */
export interface PesoProduto {
  produtoCodigo: string;
  nomeProduto: string | null;
  pesoKg: number;
  origem: OrigemPeso;
  atualizadoEm: string;
}

// ---------------------------------------------------------------------------
// Agenda (calendário de entregas — mês/semana/dia)
// ---------------------------------------------------------------------------

/**
 * Janela de limite de entregas de um caminhão (migração 0020).
 *
 * O TETO é por dia; a janela diz em que período do calendário ele vale. A regra
 * que escolhe a janela vigente e decide se cabe mais uma entrega está em
 * limite-entregas.ts, compartilhada pela tela e pelo servidor.
 */
export interface LimiteEntregasCaminhao {
  id: string;
  caminhaoId: string;
  /** Data ISO inicial, inclusiva. */
  validoDe: string;
  /** Data ISO final, inclusiva. null = vigência aberta. */
  validoAte: string | null;
  maxEntregasDia: number;
  observacoes: string | null;
  criadoEm: string;
}

/** Uma VIAGEM como aparece no card da agenda (Onda 2: entrega, não pedido). */
export interface AgendaEntrega {
  entregaId: string;
  pedidoId: string;
  orixNumero: string;
  clienteNome: string;
  /** O vendedor usa o bairro para saber se "cabe" mais uma entrega na região. */
  bairro: string | null;
  cidade: string;
  motoristaId: string | null;
  motoristaNome: string | null;
  caminhaoId: string | null;
  caminhaoNome: string | null;
  pesoTotalKg: number | null;
  status: StatusEntrega;
  /** Ordem da parada no dia do motorista (0022); null = não sequenciada. */
  ordemRota: number | null;
  /** O PEDIDO já teve uma entrega parcial de verdade (ver `Entrega.pedidoParcial`). */
  pedidoParcial: boolean;
  /** Recado de quem agendou (ver `Entrega.observacaoAgendamento`). */
  observacaoAgendamento: string | null;
  /** O dia desta viagem já foi mudado (ver lerReagendamentos). */
  reagendada: boolean;
  /** Motivo do último reagendamento; null sem reagendamento ou sem motivo. */
  motivoReagendamento: string | null;
  /** Dia em que o cliente recebeu (só nas entregues). */
  dataEntregaReal: string | null;
  /** Instante do agendamento (sequência das cargas). */
  criadoEm: string;
  /** Em qual carga do dia do caminhão esta parada caiu (cargas.ts); null sem caminhão. */
  carga: number | null;
  /** Nome da viagem (0031); null = sem nome. */
  viagemNome: string | null;
}

/** Uma carga (viagem) do caminhão no slot — 02/12/2026, ver cargas.ts. */
export interface AgendaCarga {
  /** 1ª, 2ª… do DIA (a numeração continua da manhã para a tarde). */
  numero: number;
  pesoKg: number;
  pesoPendente: boolean;
  entregas: number;
  /** Nome da viagem (0031); null = sem nome. */
  nome: string | null;
}

/** Ocupação de um caminhão dentro de um slot (data + período). */
export interface AgendaOcupacao {
  caminhaoId: string;
  caminhaoNome: string;
  capacidadeKg: number;
  usadoKg: number;
  /** Motorista que leva esse caminhão no slot (o par é único por slot). */
  motoristaId: string | null;
  motoristaNome: string | null;
  entregas: number;
  /** As cargas deste caminhão NESTE slot, em ordem. */
  cargas: AgendaCarga[];
}

/**
 * Uma RESERVA de caminhão vista pela agenda.
 *
 * Não é entrega e não é coleta: é o caminhão ocupado por outra coisa (oficina,
 * buscar adubo na fábrica). O propósito, nas palavras do Johnny, é o dia não
 * PARECER vago — se a agenda mostra a manhã livre, alguém promete uma entrega
 * que depois tem de ser refeita. Por isso a reserva aparece no calendário como
 * cidadã de primeira classe, e não como observação escondida.
 *
 * No lugar do cliente vem o `servico` (texto livre), e o destino pode ser um
 * fornecedor do Órix ou uma cidade digitada à mão.
 */
export interface AgendaReserva {
  reservaId: string;
  /** Título do card: o que o caminhão vai fazer ("oficina", "buscar adubo"). */
  servico: string;
  /** Cidade em texto — congelada na reserva, não relida do cadastro. */
  cidade: string | null;
  /** Nome do fornecedor, quando a reserva foi vinculada a um. */
  fornecedorNome: string | null;
  /** O que se vai buscar/levar, em texto livre. */
  produtos: string | null;
  motoristaId: string | null;
  motoristaNome: string | null;
  caminhaoId: string;
  caminhaoNome: string | null;
  /** Null quando a reserva ocupa o caminhão sem contar tonelagem. */
  pesoPrevistoKg: number | null;
  /** true = o caminhão não sai para entrega nenhuma neste período. */
  bloqueiaCaminhao: boolean;
  /** Quando o serviço foi dado como feito (0026); null = não concluída. */
  concluidaEm: string | null;
  /** Viagem à qual a reserva pertence (0030); null = solta. */
  viagemNumero: number | null;
}

/** Um slot da agenda: um período (manhã ou tarde) de um dia. */
export interface AgendaSlot {
  /** Data ISO (YYYY-MM-DD). */
  data: string;
  periodo: PeriodoEntrega;
  entregas: AgendaEntrega[];
  ocupacao: AgendaOcupacao[];
  /** Reservas ativas do slot. Um slot pode ter reserva e nenhuma entrega. */
  reservas: AgendaReserva[];
}

/**
 * Resposta de GET /api/agenda?de=&ate= — os slots que têm alguma entrega OU
 * alguma reserva ativa. Slot sem nenhuma das duas não é emitido.
 */
export interface AgendaResposta {
  slots: AgendaSlot[];
  /** Frota ativa, para a tela mostrar capacidade total mesmo em slot vazio. */
  caminhoes: Caminhao[];
  /**
   * Tetos de entregas/dia da frota que TOCAM a janela consultada.
   *
   * As janelas CRUAS, e não as vagas já expandidas por dia: com MAX_DIAS = 92 e
   * N caminhões, expandir seriam até 92×N objetos para carregar uma ou duas
   * configurações. Quem resolve qual janela vale numa data é `limiteVigente`,
   * regra pura que o frontend já usa no modal de agendar.
   *
   * Também NÃO vem "entregas no dia": esse número já está em
   * `slot.ocupacao[].entregas`, e duplicá-lo criaria duas verdades que podem
   * discordar no dia em que alguém mudar um dos dois caminhos.
   *
   * Obrigatório. Caminhão sem janela simplesmente não aparece aqui — e isso
   * significa SEM TETO, não teto zero.
   */
  limites: AgendaLimite[];
  /**
   * Rotas de cidade ATIVAS, CRUAS (a configuração, não as ocorrências).
   *
   * CAMPO IRMÃO DE `slots`, e não campo dentro de `AgendaSlot` — esta é a
   * decisão que manda na feature inteira. `filtrarSlotsPorCaminhao` descarta o
   * slot que não tem entrega nem reserva DAQUELE caminhão; a rota dentro do
   * slot seria apagada exatamente onde ela foi pedida ("na hora que ele vier
   * aqui na agenda do caminhão, vai mostrar para ele"). A rota não é de um
   * caminhão, então não pode morar numa estrutura filtrada por caminhão.
   *
   * Cruas, e não expandidas por dia, pelo mesmo motivo de `limites`: a tabela
   * tem dezenas de linhas e a janela é recortada por `expandirRotasCidade`, que
   * mantém a borda inclusiva escrita num lugar só (filtrar no PostgREST
   * duplicaria a regra em SQL e em TS).
   *
   * Obrigatório: esquecer de preencher tem de ser erro de compilação.
   */
  rotas: RotaCidade[];
  /**
   * Viagens CANCELADAS da janela, contadas por dia e período (Natália,
   * 01/12/2026: "quando canceladas mostrar também" no mês). Só a contagem: a
   * cancelada não ocupa caminhão nem vira cartão.
   */
  canceladas: AgendaCanceladas[];
}

export interface AgendaCanceladas {
  data: string;
  periodo: PeriodoEntrega;
  total: number;
}

/**
 * Uma configuração de rota de cidade — "toda terça e quinta, Cabo Verde, de
 * manhã, a partir de 15/09".
 *
 * É um AVISO NO CALENDÁRIO: não reserva caminhão, não ocupa slot, não consome
 * teto de entregas e não impede agendar outra cidade no mesmo período. A regra
 * que expande isto em ocorrências é `expandirRotasCidade` (rota-cidade.ts).
 */
export interface RotaCidade {
  id: string;
  /** A grafia digitada — é a que o chip mostra. */
  cidade: string;
  /** 0 = domingo … 6 = sábado (Date#getDay / extract(dow)). */
  diasSemana: number[];
  /** Dia inteiro = ['manha','tarde']. Não existe um terceiro valor no enum. */
  periodos: PeriodoEntrega[];
  /** Data ISO inicial, inclusiva. */
  validoDe: string;
  /** Data ISO final, inclusiva. null = vigência aberta. */
  validoAte: string | null;
  /** Pausada some do calendário e continua cadastrada. */
  ativo: boolean;
  observacoes: string | null;
  criadoEm: string;
}

/**
 * O estoque de um produto, como o espelho do Órix (0024) o publica.
 *
 * A resposta de `GET /api/estoque?produtos=` é `Record<codigo, EstoqueProduto |
 * null>`, e o `null` significa NÃO SEI — produto nunca espelhado, código que
 * não casa, ou item de prestação de serviço (que não tem estoque). Nunca zero:
 * confundir os dois faria o alerta gritar em tudo.
 */
export interface EstoqueProduto {
  produtoCodigo: string;
  /** Soma dos cinco depósitos do Órix. PODE SER NEGATIVA. */
  quantidade: number;
  unidade: string | null;
  /** Quando o espelho leu — a tela mostra a idade junto do número. */
  atualizadoEm: string;
}

/** Corpo de POST /api/rotas-cidade. */
export interface CriarRotaCidadeRequest {
  cidade: string;
  diasSemana: number[];
  periodos: PeriodoEntrega[];
  validoDe: string;
  validoAte?: string | null;
  observacoes?: string | null;
}

/**
 * Corpo de PATCH /api/rotas-cidade/:id — SÓ pausa e observação.
 *
 * Mudar cidade, dia, período ou vigência é ROTA NOVA: configuração datada não
 * se reescreve, pela mesma razão que fez a 0020 virar tabela com vigência em
 * vez de coluna. Quem editasse "terça" para "quinta" apagaria o registro de que
 * às terças, até ontem, o caminhão ia para Cabo Verde.
 */
export interface AtualizarRotaCidadeRequest {
  ativo?: boolean;
  observacoes?: string | null;
}

/** Uma janela de teto de entregas/dia, como a agenda a publica. */
export interface AgendaLimite {
  caminhaoId: string;
  /** Data ISO inicial, inclusiva. */
  validoDe: string;
  /** Data ISO final, inclusiva. null = vigência aberta. */
  validoAte: string | null;
  maxEntregasDia: number;
}

// ---------------------------------------------------------------------------
// Reserva de caminhão (o card avulso do Johnny) — migração 0021
// ---------------------------------------------------------------------------

/**
 * Situação de uma reserva.
 *
 * Só duas, e de propósito: a reserva não vai em rota, não é entregue e não é
 * separada. Reusar `StatusEntrega` aqui convidaria a confundir os dois objetos
 * para sempre.
 */
export type StatusReserva = 'ativa' | 'cancelada';

/**
 * Uma reserva de caminhão: o caminhão ocupado por algo que não é entrega a
 * cliente (oficina, buscar adubo na fábrica, "reservar para outra coisa").
 *
 * No lugar do cliente vem o `servico`, texto livre, que é o título do card. O
 * destino pode ser um fornecedor do Órix ou uma cidade digitada — e a `cidade`
 * fica gravada em texto NOS DOIS CASOS, para que mudança no cadastro do Órix
 * não reescreva a reserva de ontem.
 */
export interface Reserva {
  id: string;
  status: StatusReserva;
  servico: string;
  fornecedorCodigo: string | null;
  /** Resolvido na leitura; null quando a reserva não tem fornecedor. */
  fornecedorNome: string | null;
  cidade: string | null;
  produtos: string | null;
  /** Data ISO (YYYY-MM-DD). */
  dataAgendada: string;
  periodo: PeriodoEntrega;
  caminhaoId: string;
  caminhaoNome: string | null;
  motoristaId: string | null;
  motoristaNome: string | null;
  /** null = ocupa o caminhão sem consumir tonelagem. */
  pesoPrevistoKg: number | null;
  /** true = nenhuma entrega de cliente entra neste caminhão/slot. */
  bloqueiaCaminhao: boolean;
  observacoes: string | null;
  /** Viagem do caminhão no dia à qual a reserva pertence (0030); null = solta. */
  viagemNumero: number | null;
  criadoEm: string;
  /**
   * Quando o serviço foi dado como feito (0026); null = não concluída. A
   * reserva concluída continua `ativa` — segue ocupando o caminhão no slot — e
   * passa a contar como viagem do motorista na Rota e no Dashboard.
   */
  concluidaEm: string | null;
}

/** Um número de contato do cliente e o campo do Órix de onde ele veio. */
export interface ContatoTelefone {
  tipo: 'celular' | 'telefone';
  /** Como está no Órix (pode trazer um nome anotado, como "(ALICE)"). */
  numero: string;
}

/** Corpo de POST /api/reservas. */
export interface CriarReservaRequest {
  servico: string;
  dataAgendada: string;
  periodo: PeriodoEntrega;
  caminhaoId: string;
  motoristaId?: string | null;
  fornecedorCodigo?: string | null;
  cidade?: string | null;
  produtos?: string | null;
  pesoPrevistoKg?: number | null;
  /** Ausente = true (o pedido literal do Johnny é reservar o caminhão). */
  bloqueiaCaminhao?: boolean;
  observacoes?: string | null;
  /** Vincular a uma viagem do caminhão no dia (0030); null = solta. */
  viagemNumero?: number | null;
}

/**
 * Corpo de PATCH /api/reservas/:id — só o que veio muda.
 *
 * `status` fica FORA: cancelar tem rota própria, como no resto do projeto, para
 * um PATCH distraído não apagar uma reserva sem passar pela mesma porta.
 */
export type AtualizarReservaRequest = Partial<CriarReservaRequest>;

/**
 * Fornecedor do espelho do Órix, na forma enxuta que o autocomplete da reserva
 * consome. O que importa ali é o nome (para achar) e a cidade (que é o motivo
 * de puxar do Órix em vez de digitar).
 */
export interface Fornecedor {
  codigo: string;
  nome: string;
  fantasia: string | null;
  cidade: string | null;
  bairro: string | null;
  uf: string | null;
}

// ---------------------------------------------------------------------------
// Motivos de não entrega (cadastro da logística)
// ---------------------------------------------------------------------------

/**
 * Um motivo pelo qual uma entrega pode não ser realizada.
 *
 * A lista é FECHADA e cadastrada pela logística: quem registra a não entrega
 * escolhe daqui, não digita. É o que mantém o filtro por motivo utilizável
 * (reunião de 16/07/2026).
 */
export interface MotivoNaoEntrega {
  id: string;
  descricao: string;
  /** Desativado sai da lista de escolha, mas não some do histórico. */
  ativo: boolean;
  /** Ordem de exibição; empate desempata por descrição. */
  ordem: number;
  criadoEm: string;
}

/**
 * Motivo de reagendamento (0028). `penaliza` = conta contra o prazo do OTIF:
 * a data prometida ao cliente continua a antiga. Sem penalidade (o cliente
 * pediu, chuva), a promessa passa a ser a nova data.
 */
export interface MotivoReagendamento {
  id: string;
  descricao: string;
  penaliza: boolean;
  ativo: boolean;
  ordem: number;
}

// ---------------------------------------------------------------------------
// Administração de usuários (console da logística)
// ---------------------------------------------------------------------------

/** Papel/setor de um usuário do sistema (espelha profiles.papel). */
export type PapelUsuario =
  'logistica' | 'almoxarifado' | 'vendedor' | 'motorista';

/** Situação de acesso de um usuário no diretório administrativo. */
export type StatusUsuario =
  | 'ativo' // login habilitado e e-mail confirmado
  | 'pendente' // convidado; ainda não definiu a senha / confirmou
  | 'inativo'; // acesso bloqueado (banido)

/** Usuário do sistema na visão do console de administração (logística). */
export interface UsuarioAdmin {
  id: string;
  email: string;
  /** Nome do perfil (profiles.nome); pode ser vazio. */
  nome: string;
  /** Papel do perfil; null se o usuário ainda não tem linha em profiles. */
  papel: PapelUsuario | null;
  status: StatusUsuario;
  /** Último login (auth.users.last_sign_in_at); null se nunca acessou. */
  ultimoAcesso: string | null;
  /** Criação do usuário no Auth (auth.users.created_at). */
  criadoEm: string;
}

/** Corpo do convite de um novo usuário por e-mail. */
export interface ConviteUsuarioRequest {
  email: string;
  nome: string;
  papel: PapelUsuario;
}

/** Atualização de papel e/ou nome de um usuário existente. */
export interface AtualizarUsuarioRequest {
  papel?: PapelUsuario;
  nome?: string;
}

/**
 * Resposta do convite: o usuário criado + o link de acesso a ser repassado
 * (ex.: WhatsApp). O Supabase NÃO envia e-mail; quem entrega o link é a logística.
 */
export interface ConviteUsuarioResposta {
  usuario: UsuarioAdmin;
  link: string;
}

/** Resposta ao (re)gerar um link de acesso para um usuário já existente. */
export interface LinkAcessoResposta {
  link: string;
}

/**
 * Estado de um link curto de acesso, consultado pela página /acesso ANTES de
 * qualquer coisa ser consumida. É o que permite o robô de pré-visualização do
 * WhatsApp abrir o link sem queimá-lo.
 */
export interface EstadoLinkAcesso {
  valido: boolean;
  /** Primeiro nome de quem vai criar a senha, para a página cumprimentar. */
  nome?: string;
  /** Por que não vale. Ausente quando `valido`. */
  motivo?: 'expirado' | 'invalido';
}

/** Resposta ao confirmar o link: para onde o navegador deve ir. */
export interface AcessoConfirmadoResposta {
  url: string;
}
