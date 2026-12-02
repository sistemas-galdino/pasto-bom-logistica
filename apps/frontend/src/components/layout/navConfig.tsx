// Fonte única de navegação da casca de dashboard: seções do menu lateral
// (consumidas pela Sidebar) e metadados de título/subtítulo por rota
// (consumidos pela Topbar).

import {
  BookOpen,
  CalendarDays,
  CalendarPlus,
  ClipboardList,
  LayoutDashboard,
  Package,
  PackageCheck,
  Route,
  Truck,
  UserCog,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Papel } from '../../auth/AuthProvider';

export interface NavItem {
  rotulo: string;
  to: string;
  icone: LucideIcon;
  /** Se definido, o item só aparece para estes papéis. */
  papeis?: Papel[];
}

export interface NavSection {
  titulo: string;
  /** Se definido, a seção só aparece para estes papéis. */
  papeis?: Papel[];
  itens: NavItem[];
}

// Os RÓTULOS seguem o vocabulário da operação, pedido pela Natália. Os PATHS
// não mudam: /entregas e /rotas seguem valendo (e /expedicao redireciona para
// /entregas), para não invalidar link salvo de ninguém.
//
// A ORDEM DE OPERAÇÕES É A ORDEM DO PROCESSO (reunião de 27/08/2026): "ele vai
// agendar, ele vai separar, ele vai acompanhar a rota e depois ele tem o quadro
// de pedidos". O quadro foi para o FIM porque deixou de ser onde o trabalho
// começa: "quando a gente colocar os motoristas todos dentro do aplicativo, o
// quadro de pedido só vai ser para ele acompanhar, porque o próprio motorista
// vai finalizar o pedido".
export const NAV_SECTIONS: NavSection[] = [
  {
    titulo: 'Principal',
    itens: [
      // "Dashboard" e não "Dash": ela pediu a volta do nome inteiro — o apelido
      // tinha nascido de uma abreviação dela num documento anterior.
      { rotulo: 'Dashboard', to: '/dashboard', icone: LayoutDashboard },
      // A Agenda continua aqui, e continua somente leitura: é a visão de todos
      // os papéis. Quem AGENDA usa a tela de Agendamento, em Operações.
      { rotulo: 'Agenda', to: '/agenda', icone: CalendarDays },
    ],
  },
  {
    titulo: 'Operações',
    itens: [
      // Primeiro da lista porque é o começo do processo — e sem `papeis` DE
      // PROPÓSITO: o vendedor precisa ver a agenda do caminhão para responder
      // ao cliente ("ele não sabe se aquele caminhão está disponível"). O
      // backend é que recusa ESCRITA de quem não é logística; a tela só esconde
      // o botão que não adiantaria oferecer.
      { rotulo: 'Agendamento', to: '/agendamento', icone: CalendarPlus },
      {
        rotulo: 'Separação',
        to: '/separacao',
        icone: PackageCheck,
        papeis: ['logistica', 'almoxarifado'],
      },
      { rotulo: 'Rota', to: '/rotas', icone: Route, papeis: ['logistica', 'vendedor'] },
      // Sem `papeis` DE PROPÓSITO: o quadro é a tela que todos os papéis de
      // equipe abrem, vendedor incluído. Não restrinja aqui.
      { rotulo: 'Quadro de pedidos', to: '/entregas', icone: Package },
      { rotulo: 'Caminhões', to: '/caminhoes', icone: Truck, papeis: ['logistica'] },
    ],
  },
  {
    titulo: 'Administração',
    papeis: ['logistica'],
    itens: [
      { rotulo: 'Usuários', to: '/usuarios', icone: UserCog },
      { rotulo: 'Motivos', to: '/motivos', icone: ClipboardList },
      // Como os indicadores são calculados (01/12/2026).
      { rotulo: 'Regras do sistema', to: '/regras', icone: BookOpen },
    ],
  },
];

export interface RotaMeta {
  titulo: string;
  subtitulo: string;
}

export const ROTAS_META: Record<string, RotaMeta> = {
  '/dashboard': { titulo: 'Dashboard', subtitulo: 'Visão geral da operação' },
  '/entregas': {
    titulo: 'Quadro de pedidos',
    subtitulo: 'Acompanhamento do fim do processo',
  },
  '/agenda': { titulo: 'Agenda', subtitulo: 'Entregas por dia e período' },
  // O lookup da Topbar é EXATO: sem esta entrada o cabeçalho cai no genérico.
  '/agendamento': {
    titulo: 'Agendamento',
    subtitulo: 'Agenda do caminhão e vagas do dia',
  },
  '/separacao': {
    titulo: 'Separação',
    subtitulo: 'O que separar no dia, por período',
  },
  '/rotas': {
    titulo: 'Rota',
    subtitulo: 'O dia de cada motorista e quem está na estrada',
  },
  '/caminhoes': { titulo: 'Caminhões', subtitulo: 'Frota e capacidade de carga' },
  '/usuarios': { titulo: 'Usuários', subtitulo: 'Acessos e papéis da equipe' },
  '/motivos': {
    titulo: 'Motivos',
    subtitulo: 'Motivos de entrega não realizada',
  },
  '/regras': {
    titulo: 'Regras do sistema',
    subtitulo: 'Como os indicadores são calculados',
  },
};
