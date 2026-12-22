import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import type { Tables, TablesInsert } from '@/integrations/supabase/types';
import {
  apagarRascunhoLocal,
  gravarRascunho,
  lerDinheiro,
  lerQuantidade,
  lerRascunho,
  type ItemPromocao,
} from '@/lib/estoqueParado';

/**
 * A promoção montada na aba Parado, guardada na tabela `promocao_itens` (ponto 6 do Fábio,
 * 22/12/2026). Antes morava no localStorage e cada computador tinha a sua.
 *
 * A tela continua editando um rascunho em memória, com o texto como a pessoa digita; o hook
 * grava a diferença no banco 700 ms depois da última tecla. Gravar a cada tecla mandaria uma
 * requisição por dígito do preço.
 *
 * Se a tabela ainda não existe no banco (front publicado antes da migração), a leitura falha
 * e o hook volta para o localStorage: a tela funciona como antes em vez de quebrar.
 */

type Linha = Tables<'promocao_itens'>;
type Rascunho = Record<string, ItemPromocao>;

const ESPERA_MS = 700;

function deLinha(l: Linha): ItemPromocao {
  return {
    id: l.id,
    local: l.local,
    localId: l.local_id,
    ref: l.referencia,
    cor: l.cor,
    marca: l.marca,
    saldo: Number(l.saldo),
    custoUnitario: Number(l.custo_unitario),
    precoTabela: l.preco_tabela === null ? null : Number(l.preco_tabela),
    quantidade: l.quantidade === null ? '' : String(l.quantidade),
    preco: l.preco === null ? '' : String(l.preco).replace('.', ','),
  };
}

/** O que vai para o banco: quantidade e preço inválidos viram nulo (ainda não preenchidos). */
function paraLinha(i: ItemPromocao): TablesInsert<'promocao_itens'> {
  return {
    id: i.id,
    local: i.local,
    local_id: i.localId,
    referencia: i.ref,
    cor: i.cor,
    marca: i.marca,
    saldo: i.saldo,
    custo_unitario: i.custoUnitario,
    preco_tabela: i.precoTabela,
    quantidade: lerQuantidade(i.quantidade, i.saldo),
    preco: lerDinheiro(i.preco),
  };
}

const mesmaLinha = (a: ItemPromocao, b: ItemPromocao) =>
  JSON.stringify(paraLinha(a)) === JSON.stringify(paraLinha(b));

export function usePromocaoItens() {
  const q = useQuery({
    queryKey: ['promocao-itens'],
    queryFn: async () => {
      const { data, error } = await supabase.from('promocao_itens').select('*');
      if (error) throw error;
      return data;
    },
    // Lido uma vez ao abrir: daí em diante quem manda é o rascunho da tela.
    staleTime: Infinity,
    retry: false,
  });
  const noBanco = !q.isError;

  const [rascunho, setEstado] = useState<Rascunho>({});
  const [pronto, setPronto] = useState(false);
  /** O que o banco já tem: a base da diferença a gravar. */
  const salvo = useRef<Rascunho>({});
  const pendente = useRef<Rascunho | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sincronizar = useCallback(async () => {
    const alvo = pendente.current;
    pendente.current = null;
    if (!alvo) return;
    const antes = salvo.current;
    const removidos = Object.keys(antes).filter((id) => !alvo[id]);
    const mudados = Object.values(alvo).filter((i) => !antes[i.id] || !mesmaLinha(antes[i.id], i));
    try {
      if (removidos.length) {
        const { error } = await supabase.from('promocao_itens').delete().in('id', removidos);
        if (error) throw error;
      }
      if (mudados.length) {
        const { error } = await supabase.from('promocao_itens').upsert(mudados.map(paraLinha));
        if (error) throw error;
      }
      salvo.current = alvo;
    } catch (e) {
      toast.error(
        `Não consegui gravar a promoção: ${e instanceof Error ? e.message : String(e)}. A próxima alteração tenta de novo.`
      );
    }
  }, []);

  // Primeira leitura: o banco, ou o rascunho antigo do navegador se o banco está vazio (sobe
  // uma vez e sai do localStorage), ou só o localStorage se a tabela não existe.
  useEffect(() => {
    if (pronto) return;
    if (q.isError) {
      setEstado(lerRascunho());
      setPronto(true);
      return;
    }
    if (!q.data) return;
    const doBanco: Rascunho = Object.fromEntries(q.data.map((l) => [l.id, deLinha(l)]));
    const local = lerRascunho();
    if (q.data.length === 0 && Object.keys(local).length > 0) {
      setEstado(local);
      pendente.current = local;
      void sincronizar().then(() => {
        if (Object.keys(salvo.current).length) apagarRascunhoLocal();
      });
    } else {
      salvo.current = doBanco;
      setEstado(doBanco);
    }
    setPronto(true);
  }, [q.data, q.isError, pronto, sincronizar]);

  // Saiu da tela com alteração na fila: grava já, sem esperar o relógio.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      void sincronizar();
    },
    [sincronizar]
  );

  const setRascunho = useCallback(
    (novo: Rascunho) => {
      setEstado(novo);
      if (!noBanco) {
        gravarRascunho(novo);
        return;
      }
      pendente.current = novo;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void sincronizar(), ESPERA_MS);
    },
    [noBanco, sincronizar]
  );

  return { rascunho, setRascunho, pronto, noBanco };
}
