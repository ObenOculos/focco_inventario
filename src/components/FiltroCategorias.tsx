import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  NIVEIS,
  opcoesDoNivel,
  sanearSelecao,
  type ComCategorias,
  type NivelCategoria,
  type SelecaoCategorias,
} from '@/lib/categoriasProduto';

/**
 * Recorte por categoria de produto — Marca, Tipo, Subtipo e Grupo, a hierarquia que o
 * Ciclone já entrega em cada linha da comparação.
 *
 * Os quatro níveis são ENCADEADOS, não independentes: escolher OBEN faz o seletor de
 * Tipo oferecer só os tipos que existem dentro de OBEN. Quatro listas soltas ofereceriam
 * recortes que devolvem zero linhas, e quem escolheu só descobre depois de aplicar.
 *
 * Cada nível aceita VÁRIOS valores (pedido do Erick, 15/12/2026): OBEN e POWER juntos
 * numa conferência só, em vez de olhar uma, anotar, e trocar. Por isso caixas de marcar
 * num menu, e não o Select de escolha única. O menu não fecha a cada marcação.
 */

interface Props<T extends ComCategorias> {
  /** Linhas ANTES do recorte por categoria — são elas que definem o que existe para oferecer. */
  linhas: readonly T[];
  selecao: SelecaoCategorias;
  onSelecao: (s: SelecaoCategorias) => void;
  /**
   * Traço que separa este bloco do que vem antes dele na mesma barra.
   *
   * Só faz sentido onde existe algo à esquerda para separar — a barra do Comparativo,
   * que mistura filtro de produto com filtro de resultado. Na contagem os seletores
   * abrem a linha, e o traço apareceria como um risco solto na margem.
   */
  comSeparador?: boolean;
  /**
   * Quantidade de cada linha. Passada, cada opção mostra também as unidades daquela
   * categoria — na contagem, "63 produtos" e "129 unidades" respondem a perguntas
   * diferentes, e só o segundo diz o tamanho do trabalho de recontar o recorte.
   */
  quantidadeDa?: (linha: T) => number;
}

export function FiltroCategorias<T extends ComCategorias>({
  linhas,
  selecao,
  onSelecao,
  comSeparador = true,
  quantidadeDa,
}: Props<T>) {
  const niveis = NIVEIS.map((nivel) => ({
    ...nivel,
    opcoes: opcoesDoNivel(linhas, selecao, nivel.chave, quantidadeDa),
  }));

  /**
   * Um nível só aparece quando há escolha a fazer.
   *
   * Com uma opção só, o seletor não recorta nada — e o catálogo real tem níveis assim
   * (Tipo tem dois valores, Grupo às vezes um). Quatro seletores sempre visíveis
   * gastariam a linha inteira para oferecer, em metade deles, um clique sem efeito.
   * O nível escolhido continua visível mesmo sozinho: é preciso poder desfazer.
   */
  const visiveis = niveis.filter((n) => n.opcoes.length > 1 || selecao[n.chave] !== null);
  if (visiveis.length === 0) return null;

  const trocar = (chave: NivelCategoria, valores: readonly string[] | null) => {
    const bruta: SelecaoCategorias = {
      ...selecao,
      [chave]: valores && valores.length > 0 ? valores : null,
    };
    // Sanear aqui, e não no consumidor, porque é aqui que se sabe quais linhas estavam
    // na mesa quando a escolha foi feita.
    onSelecao(sanearSelecao(linhas, bruta));
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* Separa, dentro da barra de recorte, o filtro POR PRODUTO do filtro PELO
          RESULTADO da contagem. Só no desktop: empilhado, a quebra de linha já separa.
          Mora aqui para nascer e morrer junto dos seletores. */}
      {comSeparador && <div className="hidden h-8 w-px shrink-0 bg-border lg:block" />}

      {visiveis.map(({ chave, rotulo, opcoes }) => {
        const marcados = selecao[chave] ?? [];
        const resumo =
          marcados.length === 0
            ? 'Todos'
            : marcados.length <= 2
              ? marcados.join(', ')
              : `${marcados.length} marcados`;
        return (
          <DropdownMenu key={chave}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                aria-label={`${rotulo}: ${resumo}`}
                className={`w-full justify-between font-normal sm:w-44 ${
                  marcados.length > 0 ? 'border-primary/60' : ''
                }`}
              >
                {/* O rótulo do nível viaja junto do valor: fora de contexto, "ACETATO"
                    sozinho num seletor não diz se é Grupo, Subtipo ou Marca. */}
                <span className="truncate">
                  <span className="text-muted-foreground">{rotulo}: </span>
                  {resumo}
                </span>
                <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 w-72 overflow-y-auto">
              <DropdownMenuItem onSelect={() => trocar(chave, null)}>Todos</DropdownMenuItem>
              <DropdownMenuSeparator />
              {opcoes.map((o) => (
                <DropdownMenuCheckboxItem
                  key={o.valor}
                  checked={marcados.includes(o.valor)}
                  // Sem isto o menu fecha a cada caixa marcada, e escolher três exige
                  // reabri-lo três vezes.
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={(ligado) =>
                    trocar(
                      chave,
                      ligado ? [...marcados, o.valor] : marcados.filter((v) => v !== o.valor)
                    )
                  }
                >
                  <span className="min-w-0 truncate">{o.valor}</span>
                  <span className="ml-auto pl-3 tabular-nums text-muted-foreground">
                    {o.unidades === undefined ? o.total : `${o.total} pçs | ${o.unidades} und`}
                  </span>
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      })}
    </div>
  );
}
