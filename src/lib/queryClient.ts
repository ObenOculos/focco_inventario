import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // 5 minutos
      // 1 hora sem uso antes de descartar (Erick, 21/12/2026). Com 10 min, voltar a uma tela
      // depois de um tempo mostrava skeleton em vez do dado anterior com "atualizando". Só
      // memória: nada fica gravado no aparelho.
      gcTime: 60 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});
