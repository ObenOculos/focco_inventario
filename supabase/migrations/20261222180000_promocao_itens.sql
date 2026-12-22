-- `promocao_itens` — as peças paradas marcadas para promoção, por loja ou mala (ponto 6 do
-- Fábio, 22/12/2026: "marcar os itens, definir a quantidade e o preço promocional por loja ou
-- mala").
--
-- Antes ficava no localStorage do navegador: o gerente montava a promoção num computador e o
-- outro não via. A peça em si mora no ERP (Ciclone, SSótica); aqui fica a ESCOLHA, com o
-- retrato do momento em que foi marcada (saldo e custo), para a margem não mudar sozinha
-- quando o estoque mexer.
--
-- `id` é a chave da linha na tela de Parado: "deposito|REF|COR", "mala:CODIGO|REF|COR",
-- "otica:LOJA|PRODUTO|". Uma linha por peça em cada local, então a mesma referência pode estar
-- em promoção numa mala e não no depósito.
--
-- `quantidade` e `preco` nulos = ainda não preenchidos: a tela grava enquanto o gerente digita
-- e só deixa gerar o relatório do vendedor com os dois válidos.

CREATE TABLE public.promocao_itens (
  id text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 200),
  local text NOT NULL,
  local_id text NOT NULL,
  referencia text NOT NULL,
  cor text NOT NULL DEFAULT '',
  marca text NOT NULL DEFAULT '',
  saldo numeric NOT NULL,
  custo_unitario numeric NOT NULL,
  preco_tabela numeric,
  quantidade integer CHECK (quantidade IS NULL OR quantidade > 0),
  preco numeric(12, 2) CHECK (preco IS NULL OR preco > 0),
  atualizado_por uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.promocao_itens ENABLE ROW LEVEL SECURITY;

-- GRANT explícito: o Supabase local (CLI 2.111) não dá mais o privilégio de tabela por padrão,
-- e sem ele o RLS nem chega a ser consultado ("permission denied"). Quem filtra é a política.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.promocao_itens TO authenticated;

-- Só o gerente: a visão interna tem custo e margem, que o vendedor não vê (ponto 6).
CREATE POLICY "Gerentes veem a promoção" ON public.promocao_itens
  FOR SELECT TO authenticated
  USING (public.get_user_role(auth.uid()) = 'gerente');

-- Quem grava assina a linha: sem isso, um gerente poderia gravar em nome de outro.
CREATE POLICY "Gerentes marcam peças" ON public.promocao_itens
  FOR INSERT TO authenticated
  WITH CHECK (public.get_user_role(auth.uid()) = 'gerente' AND atualizado_por = auth.uid());

CREATE POLICY "Gerentes editam a promoção" ON public.promocao_itens
  FOR UPDATE TO authenticated
  USING (public.get_user_role(auth.uid()) = 'gerente')
  WITH CHECK (public.get_user_role(auth.uid()) = 'gerente' AND atualizado_por = auth.uid());

CREATE POLICY "Gerentes desmarcam peças" ON public.promocao_itens
  FOR DELETE TO authenticated
  USING (public.get_user_role(auth.uid()) = 'gerente');

-- A edição assina e data a linha no servidor. O upsert do app manda só os campos da peça:
-- sem o gatilho, `atualizado_por` ficaria com o primeiro gerente e a checagem do UPDATE
-- recusaria a edição do segundo.
CREATE OR REPLACE FUNCTION public.promocao_itens_assinar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.atualizado_por := auth.uid();
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER promocao_itens_assinar
  BEFORE UPDATE ON public.promocao_itens
  FOR EACH ROW EXECUTE FUNCTION public.promocao_itens_assinar();
