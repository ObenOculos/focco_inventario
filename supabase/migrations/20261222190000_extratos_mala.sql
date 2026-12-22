-- `extratos_mala` — o extrato da mala que o gerente envia ao vendedor (ponto 4 do Fábio,
-- 22/12/2026: "para o vendedor, a principal entrega é um extrato da mala que ele consiga
-- conferir sozinho").
--
-- POR QUE UM RETRATO GRAVADO, e não a conta ao vivo no celular do vendedor: a conta da mala
-- lê o ERP, e a Edge Function `erp-consulta` só atende gerente porque devolve dados de TODOS
-- os vendedores. Abrir o ERP ao vendedor exigiria filtrar cada rota por ele. Além disso, o
-- extrato só vale depois das correções do gerente, que moram na conferência. Então o gerente
-- confere, envia, e o vendedor recebe o que foi conferido: o mesmo PDF, sem custo.
--
-- `conteudo` é o relatório pronto ({titulo, subtitulo, secoes, rodape}), o mesmo objeto que
-- `imprimirRelatorio` desenha. Gravado como está: se a regra do extrato mudar, o que foi
-- enviado continua dizendo o que o vendedor recebeu.

CREATE TABLE public.extratos_mala (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_vendedor text NOT NULL,
  de date NOT NULL,
  ate date NOT NULL CHECK (ate >= de),
  titulo text NOT NULL,
  conteudo jsonb NOT NULL CHECK (octet_length(conteudo::text) < 2000000),
  criado_por uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX extratos_mala_vendedor_idx ON public.extratos_mala (codigo_vendedor, created_at DESC);

ALTER TABLE public.extratos_mala ENABLE ROW LEVEL SECURITY;

-- GRANT explícito pelo mesmo motivo de `promocao_itens`: sem ele o RLS nem é consultado.
-- Sem UPDATE: extrato enviado não muda; corrigir é enviar outro.
GRANT SELECT, INSERT, DELETE ON public.extratos_mala TO authenticated;

CREATE POLICY "Gerentes veem os extratos" ON public.extratos_mala
  FOR SELECT TO authenticated
  USING (public.get_user_role(auth.uid()) = 'gerente');

-- O vendedor vê só os da própria mala, pelo código do perfil (não por um campo que ele mande).
CREATE POLICY "Vendedor vê os próprios extratos" ON public.extratos_mala
  FOR SELECT TO authenticated
  USING (
    public.get_user_role(auth.uid()) = 'vendedor'
    AND codigo_vendedor = public.get_user_codigo_vendedor(auth.uid())
  );

CREATE POLICY "Gerentes enviam extratos" ON public.extratos_mala
  FOR INSERT TO authenticated
  WITH CHECK (public.get_user_role(auth.uid()) = 'gerente' AND criado_por = auth.uid());

CREATE POLICY "Gerentes apagam extratos" ON public.extratos_mala
  FOR DELETE TO authenticated
  USING (public.get_user_role(auth.uid()) = 'gerente');
