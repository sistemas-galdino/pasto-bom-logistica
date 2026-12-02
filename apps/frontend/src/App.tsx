// Composição do app: provedores (react-query + auth) e rotas.
// /login é pública; a casca de equipe (dashboard/entregas/agenda/rotas/
// motoristas/caminhões) e /rota (motorista) exigem sessão.
// O destino pós-login depende do papel: motorista vai para /rota; demais, /dashboard.

import React from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
} from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth, type Papel } from './auth/AuthProvider';
import { Login } from './auth/Login';
import { DefinirSenha } from './auth/DefinirSenha';
import { Acesso } from './auth/Acesso';
import { AppShell } from './components/layout/AppShell';
import { MarcaOficial } from './components/Marca';
import { Board } from './pages/Board';
import { Dashboard } from './pages/Dashboard';
import Agenda from './pages/Agenda';
import Agendamento from './pages/Agendamento';
import Caminhoes from './pages/Caminhoes';
import { Rotas } from './pages/Rotas';
import Separacao from './pages/Separacao';
import SeparacaoImprimir from './pages/SeparacaoImprimir';
import { Usuarios } from './pages/Usuarios';
import Motivos from './pages/Motivos';
import RegrasSistema from './pages/RegrasSistema';
import { RotaDoDia } from './pages/RotaDoDia';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

/** Página inicial conforme o papel do usuário. */
function homePath(papel: Papel | null): string {
  return papel === 'motorista' ? '/rota' : '/dashboard';
}

/** Abertura enquanto a sessão carrega: a mesma do index.html, para a troca
 *  do HTML estático para o React não piscar. */
function TelaCarregando(): React.ReactElement {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-papel">
      <MarcaOficial className="h-auto w-[min(53vw,282px)]" />
    </div>
  );
}

/** Bloqueia rotas que exigem sessão; redireciona ao login preservando destino. */
function RotaProtegida({
  children,
}: {
  children: React.ReactElement;
}): React.ReactElement {
  const { carregando, session } = useAuth();
  const location = useLocation();

  if (carregando) return <TelaCarregando />;
  if (!session) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  return children;
}

/** Mantém o motorista fora do quadro da equipe (manda p/ a rota do dia). */
function SomenteEquipe({
  children,
}: {
  children: React.ReactElement;
}): React.ReactElement {
  const { ehMotorista } = useAuth();
  if (ehMotorista) return <Navigate to="/rota" replace />;
  return children;
}

/** Mantém a equipe fora da tela do motorista (manda p/ o quadro). */
function SomenteMotorista({
  children,
}: {
  children: React.ReactElement;
}): React.ReactElement {
  const { papel, ehMotorista } = useAuth();
  if (papel && !ehMotorista) return <Navigate to="/dashboard" replace />;
  return children;
}

/** Restringe rotas administrativas ao papel 'logistica'. */
function SomenteLogistica({
  children,
}: {
  children: React.ReactElement;
}): React.ReactElement {
  const { papel } = useAuth();
  if (papel && papel !== 'logistica') return <Navigate to="/dashboard" replace />;
  return children;
}

/** Em /login, se já houver sessão, manda ao destino do papel. */
function RotaLogin(): React.ReactElement {
  const { carregando, session, papel } = useAuth();
  if (carregando) return <TelaCarregando />;
  if (session) return <Navigate to={homePath(papel)} replace />;
  return <Login />;
}

/** Catch-all: leva ao destino do papel (ou ao login, via RotaProtegida). */
function HomeRedirect(): React.ReactElement {
  const { carregando, papel } = useAuth();
  if (carregando) return <TelaCarregando />;
  return <Navigate to={homePath(papel)} replace />;
}

export function App(): React.ReactElement {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<RotaLogin />} />
            <Route
              element={
                <RotaProtegida>
                  <SomenteEquipe>
                    <AppShell />
                  </SomenteEquipe>
                </RotaProtegida>
              }
            >
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/entregas" element={<Board />} />
              <Route path="/agenda" element={<Agenda />} />
              {/* SEM SomenteLogistica: o backend já libera GET /agenda a
                  logística, almoxarifado e vendedor, e recusa escrita de quem
                  não é logística. O vendedor precisa ver — é o motivo de a tela
                  existir. */}
              <Route path="/agendamento" element={<Agendamento />} />
              {/* A própria página barra quem não pode separar (logística e
                  almoxarifado passam); a Sidebar já esconde o item dos demais. */}
              <Route path="/separacao" element={<Separacao />} />
              <Route path="/rotas" element={<Rotas />} />
              {/* A tela de Motoristas virou o resumo do topo da Rota (06/11/2026);
                  o caminho antigo continua valendo para quem tinha salvo. */}
              <Route path="/motoristas" element={<Navigate to="/rotas" replace />} />
              <Route
                path="/caminhoes"
                element={
                  <SomenteLogistica>
                    <Caminhoes />
                  </SomenteLogistica>
                }
              />
              <Route
                path="/usuarios"
                element={
                  <SomenteLogistica>
                    <Usuarios />
                  </SomenteLogistica>
                }
              />
              <Route
                path="/motivos"
                element={
                  <SomenteLogistica>
                    <Motivos />
                  </SomenteLogistica>
                }
              />
              <Route
                path="/regras"
                element={
                  <SomenteLogistica>
                    <RegrasSistema />
                  </SomenteLogistica>
                }
              />
            </Route>
            {/* Públicas: quem abre estas ainda não tem senha. Precisam vir
                ANTES do catch-all "*", senão caem no redirect de home. */}
            <Route path="/definir-senha" element={<DefinirSenha />} />
            <Route path="/acesso/:token" element={<Acesso />} />
            {/* Apelidos históricos do quadro. Ele já se chamou "Board" e depois
                "Expedição"; hoje o menu diz "Quadro de pedidos". O path
                canônico segue /entregas em todas essas trocas — mexer nele
                invalidaria link salvo por quem usa o sistema todo dia, sem
                ganho nenhum. */}
            <Route path="/board" element={<Navigate to="/entregas" replace />} />
            <Route path="/expedicao" element={<Navigate to="/entregas" replace />} />
            <Route
              path="/rota"
              element={
                <RotaProtegida>
                  <SomenteMotorista>
                    <RotaDoDia />
                  </SomenteMotorista>
                </RotaProtegida>
              }
            />
            {/* Lista de separação em papel. FORA do AppShell de propósito: sem
                sidebar nem topbar não há nada a esconder na impressão, e a aba
                nova não faz a tela de Separação perder o filtro. */}
            <Route
              path="/separacao/imprimir"
              element={
                <RotaProtegida>
                  <SomenteEquipe>
                    <SeparacaoImprimir />
                  </SomenteEquipe>
                </RotaProtegida>
              }
            />
            <Route path="*" element={<HomeRedirect />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
