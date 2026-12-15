-- `atividades_ti` — os pedidos do gestor para a TI (Erick, 14/12/2026).
--
-- Nasce para o chat do gestor: quando o Fábio pergunta algo que o app ainda não calcula,
-- ou pede para criar/mudar alguma coisa, o chat NÃO executa nada — monta um pedido, ele
-- confere e envia, e o pedido cai aqui para o Erick fazer. Também dá para criar à mão na
-- página "Atividades da TI".
--
-- Sem DELETE de propósito: pedido que não vai ser feito muda para `recusada`, com a
-- resposta dizendo por quê. Apagar faria sumir o histórico do que foi pedido e respondido.
--
-- `contexto` guarda de onde o pedido veio (tela, filtros, trecho da conversa), para quem
-- for fazer não precisar perguntar de novo o que ele quis dizer.

CREATE TABLE public.atividades_ti (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  titulo text NOT NULL CHECK (length(btrim(titulo)) BETWEEN 3 AND 200),
  descricao text NOT NULL DEFAULT '' CHECK (length(descricao) <= 5000),
  tela text CHECK (length(tela) <= 300),
  contexto jsonb,
  origem text NOT NULL DEFAULT 'manual' CHECK (origem IN ('manual', 'chat')),
  situacao text NOT NULL DEFAULT 'nova'
    CHECK (situacao IN ('nova', 'andamento', 'feita', 'recusada')),
  resposta text CHECK (length(resposta) <= 5000),
  criado_por uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  concluida_em timestamptz
);

CREATE INDEX atividades_ti_situacao_idx ON public.atividades_ti (situacao, created_at DESC);

ALTER TABLE public.atividades_ti ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Gerentes veem as atividades da TI" ON public.atividades_ti
  FOR SELECT TO authenticated
  USING (public.get_user_role(auth.uid()) = 'gerente');

-- Quem cria é sempre o próprio usuário: não dá para registrar pedido em nome de outro.
CREATE POLICY "Gerentes criam atividades da TI" ON public.atividades_ti
  FOR INSERT TO authenticated
  WITH CHECK (public.get_user_role(auth.uid()) = 'gerente' AND criado_por = auth.uid());

CREATE POLICY "Gerentes atualizam atividades da TI" ON public.atividades_ti
  FOR UPDATE TO authenticated
  USING (public.get_user_role(auth.uid()) = 'gerente')
  WITH CHECK (public.get_user_role(auth.uid()) = 'gerente');

-- `concluida_em` acompanha a situação sozinho: a tela não precisa lembrar de preencher.
CREATE OR REPLACE FUNCTION public.atividades_ti_concluida_em()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.situacao IN ('feita', 'recusada') THEN
    IF TG_OP = 'INSERT' OR OLD.situacao IS DISTINCT FROM NEW.situacao THEN
      NEW.concluida_em := now();
    END IF;
  ELSE
    NEW.concluida_em := NULL;
  END IF;
  -- Autor e origem não mudam depois de criado.
  IF TG_OP = 'UPDATE' THEN
    NEW.criado_por := OLD.criado_por;
    NEW.origem := OLD.origem;
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER atividades_ti_concluida_em
  BEFORE INSERT OR UPDATE ON public.atividades_ti
  FOR EACH ROW EXECUTE FUNCTION public.atividades_ti_concluida_em();

CREATE TRIGGER atividades_ti_updated_at
  BEFORE UPDATE ON public.atividades_ti
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
