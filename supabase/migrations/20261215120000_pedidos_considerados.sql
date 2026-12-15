-- `pedidos_considerados` — pedidos de mala SEM nota que o gerente manda contar na conferência
-- (Erick, 15/12/2026).
--
-- A conta da mala só enxerga nota: um pedido de remessa entregue ao representante, mas ainda
-- aberto no Ciclone, vira falta falsa. O pedido em si mora no ERP e é lido pelo gateway
-- (`/pedidos/abertos`); aqui fica só a ESCOLHA, por pedido.
--
-- Linha existe = o pedido conta. O padrão é não contar: a conta só muda quando alguém marca,
-- e nenhuma conferência já feita muda sozinha. Desmarcar apaga a linha.
--
-- A chave é (empresa, pedido) porque o número do pedido se repete entre as empresas.

CREATE TABLE public.pedidos_considerados (
  empresa integer NOT NULL,
  pedido integer NOT NULL,
  considerado_por uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empresa, pedido)
);

ALTER TABLE public.pedidos_considerados ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Gerentes veem os pedidos considerados" ON public.pedidos_considerados
  FOR SELECT TO authenticated
  USING (public.get_user_role(auth.uid()) = 'gerente');

-- Quem marca é sempre o próprio usuário.
CREATE POLICY "Gerentes marcam pedidos" ON public.pedidos_considerados
  FOR INSERT TO authenticated
  WITH CHECK (public.get_user_role(auth.uid()) = 'gerente' AND considerado_por = auth.uid());

CREATE POLICY "Gerentes desmarcam pedidos" ON public.pedidos_considerados
  FOR DELETE TO authenticated
  USING (public.get_user_role(auth.uid()) = 'gerente');
