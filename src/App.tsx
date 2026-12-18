import { Toaster as Sonner } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createBrowserRouter, RouterProvider, Navigate, Outlet } from 'react-router-dom';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { ChatGestorProvider } from '@/contexts/ChatGestorContext';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { PageLoader } from '@/components/PageLoader';
import { lazy, Suspense } from 'react';

// Lazy load all page components
const Auth = lazy(() => import('./pages/Auth'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Inventario = lazy(() => import('./pages/Inventario'));
const Historico = lazy(() => import('./pages/Historico'));
const Configuracoes = lazy(() => import('./pages/Configuracoes'));
const Contagens = lazy(() => import('./pages/Contagens'));
const Conferencia = lazy(() => import('./pages/Conferencia'));
const FichaMala = lazy(() => import('./pages/FichaMala'));
const LentePower = lazy(() => import('./pages/LentePower'));
const PecaFocco = lazy(() => import('./pages/PecaFocco'));
const CompararInventarios = lazy(() => import('./pages/CompararInventarios'));
const ConsultaErp = lazy(() => import('./pages/ConsultaErp'));
const Panorama = lazy(() => import('./pages/Panorama'));
const CentralEstoque = lazy(() => import('./pages/CentralEstoque'));
const ExportarXml = lazy(() => import('./pages/ExportarXml'));
const AtividadesTi = lazy(() => import('./pages/AtividadesTi'));
const PedidosAbertos = lazy(() => import('./pages/PedidosAbertos'));
const OAuthAutorizar = lazy(() => import('./pages/OAuthAutorizar'));
const NotFound = lazy(() => import('./pages/NotFound'));

const HomeRedirect = () => {
  const { profile, user, loading } = useAuth();

  // Aguarda auth + perfil carregarem antes de decidir o destino, evitando
  // redirecionar para a área do papel errado enquanto o role ainda é nulo.
  if (loading) {
    return <PageLoader />;
  }

  if (!user) {
    return <Navigate to="/auth" replace />;
  }

  const redirectPath = profile?.role === 'vendedor' ? '/inventario' : '/central';
  return <Navigate to={redirectPath} replace />;
};

const RootLayout = () => {
  return (
    <>
      <Suspense fallback={<PageLoader />}>
        <Outlet />
      </Suspense>
    </>
  );
};

const router = createBrowserRouter(
  [
    {
      element: <RootLayout />,
      children: [
        { path: '/', element: <HomeRedirect /> },
        { path: '/auth', element: <Auth /> },
        // Autorização do ChatGPT (conector MCP). A página cuida do login e do papel sozinha.
        { path: '/oauth/autorizar', element: <OAuthAutorizar /> },
        {
          path: '/dashboard',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <Dashboard />
            </ProtectedRoute>
          ),
        },
        {
          path: '/inventario',
          element: (
            <ProtectedRoute allowedRoles={['vendedor']}>
              <Inventario />
            </ProtectedRoute>
          ),
        },
        {
          path: '/inventario/:inventarioId',
          element: (
            <ProtectedRoute allowedRoles={['vendedor']}>
              <Inventario />
            </ProtectedRoute>
          ),
        },
        {
          path: '/historico',
          element: (
            <ProtectedRoute allowedRoles={['vendedor']}>
              <Historico />
            </ProtectedRoute>
          ),
        },
        {
          path: '/central',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <CentralEstoque />
            </ProtectedRoute>
          ),
        },
        {
          // A ficha de UMA mala: as duas conferências (contagem × contagem e
          // + remessa − venda) numa tabela só. O código é o do vendedor, não o do
          // inventário, porque a ficha escolhe entre as contagens dele.
          path: '/central/mala/:codigo',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <FichaMala />
            </ProtectedRoute>
          ),
        },
        {
          // Uma linha de lente da Power, com a grade de graus. O código é o prefixo que o
          // Microbit usa no código do grau ("02", "AX0"), não o produto.
          path: '/central/power/:codigo',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <LentePower />
            </ProtectedRoute>
          ),
        },
        {
          // Uma referência da Focco: cores, malas e extrato direto do Ciclone.
          path: '/central/focco/:codigo',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <PecaFocco />
            </ProtectedRoute>
          ),
        },
        {
          path: '/contagens',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <Contagens />
            </ProtectedRoute>
          ),
        },
        {
          path: '/pedidos-abertos',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <PedidosAbertos />
            </ProtectedRoute>
          ),
        },
        {
          path: '/atividades-ti',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <AtividadesTi />
            </ProtectedRoute>
          ),
        },
        {
          path: '/configuracoes',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <Configuracoes />
            </ProtectedRoute>
          ),
        },
        // Vendedores e Produtos viraram abas de Configurações (pedido do Fábio,
        // 2026-12-04). Os redirects mantêm favoritos e links antigos funcionando.
        { path: '/vendedores', element: <Navigate to="/configuracoes?aba=vendedores" replace /> },
        { path: '/controle-vendedores', element: <Navigate to="/configuracoes?aba=vendedores" replace /> },
        { path: '/produtos', element: <Navigate to="/configuracoes?aba=produtos" replace /> },
        {
          path: '/conferencia',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <Conferencia />
            </ProtectedRoute>
          ),
        },
        {
          path: '/comparar-inventarios',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <CompararInventarios />
            </ProtectedRoute>
          ),
        },
        {
          path: '/exportar-xml',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <ExportarXml />
            </ProtectedRoute>
          ),
        },
        {
          // Mesma restrição da Consulta ao ERP, e pelo mesmo motivo: os agregados
          // somam vendas e valores de todos os vendedores. A Edge Function repete a
          // checagem no servidor.
          path: '/panorama',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <Panorama />
            </ProtectedRoute>
          ),
        },
        {
          // Só gerente: a consulta expõe vendas, clientes e valores de TODOS os
          // vendedores. A Edge Function repete essa checagem no servidor — esta
          // aqui só evita a viagem inútil.
          path: '/consulta-erp',
          element: (
            <ProtectedRoute allowedRoles={['gerente']}>
              <ConsultaErp />
            </ProtectedRoute>
          ),
        },
        { path: '*', element: <NotFound /> },
      ],
    },
  ],
  {
    future: {
      v7_relativeSplatPath: true,
      v7_fetcherPersist: true,
      v7_normalizeFormMethod: true,
      v7_partialHydration: true,
      v7_skipActionErrorRevalidation: true,
    },
  }
);

const App = () => (
  <AuthProvider>
    <TooltipProvider>
      <Sonner />
      {/* Acima do roteador: a conversa do chat do gestor sobrevive à troca de tela. */}
      <ChatGestorProvider>
        <RouterProvider router={router} />
      </ChatGestorProvider>
    </TooltipProvider>
  </AuthProvider>
);
export default App;
