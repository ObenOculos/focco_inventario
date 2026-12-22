import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { NOME_EMPRESA, type EmpresaGrupo, type LocalEstoque } from '@/lib/estoqueUnificado';

/**
 * O filtro "Loja" da Visão geral, como o da cobrança: uma lista de marcar, agrupada por empresa,
 * que vale para a página inteira (Fábio, 21/12/2026: "a mesma tela para todas as lojas").
 *
 * Guarda os EXCLUÍDOS, não os escolhidos, também como lá: vazio = todos. Assim uma ótica nova
 * que aparecer no SSótica já entra marcada, e "todas" não precisa ser reescrito a cada loja.
 * Desmarcar a última volta para todas: uma página vazia por filtro parece dado faltando.
 *
 * Com TODAS marcadas, o primeiro clique ESCOLHE (Erick, 22/12/2026): clicar em "Messejana"
 * deixava todas menos ela, o contrário do que se espera de um filtro. Daí em diante, cada
 * clique soma ou tira uma loja.
 */
export function FiltroLocais({
  locais,
  excluidos,
  onExcluidos,
}: {
  locais: LocalEstoque[];
  excluidos: string[];
  onExcluidos: (ids: string[]) => void;
}) {
  const ativos = locais.filter((l) => !excluidos.includes(l.id));
  const empresas = (['focco', 'power', 'oticas'] as EmpresaGrupo[]).filter((e) =>
    locais.some((l) => l.empresa === e)
  );
  const nomeCompleto = (l: LocalEstoque) => `${NOME_EMPRESA[l.empresa]} · ${l.nome}`;

  const rotulo =
    excluidos.length === 0 || ativos.length === locais.length
      ? 'Todas'
      : ativos.length === 1
        ? nomeCompleto(ativos[0])
        : // Uma empresa inteira e só ela: dizer o nome dela, não "9 de 12".
          (empresas.find(
            (e) =>
              ativos.every((l) => l.empresa === e) &&
              locais.filter((l) => l.empresa === e).length === ativos.length
          ) &&
            NOME_EMPRESA[ativos[0].empresa]) ||
          `${ativos.length} de ${locais.length}`;

  const definir = (novosExcluidos: string[]) =>
    onExcluidos(novosExcluidos.length >= locais.length ? [] : novosExcluidos);

  const todas = excluidos.length === 0;
  /** Só estes ids ligados. */
  const somente = (ids: string[]) =>
    definir(locais.filter((l) => !ids.includes(l.id)).map((l) => l.id));

  const alternarEmpresa = (e: EmpresaGrupo, ligar: boolean) => {
    const ids = locais.filter((l) => l.empresa === e).map((l) => l.id);
    if (todas) return somente(ids);
    definir(
      ligar ? excluidos.filter((x) => !ids.includes(x)) : [...new Set([...excluidos, ...ids])]
    );
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          className={`w-full justify-between font-normal sm:w-60 ${
            excluidos.length > 0 ? 'border-primary/60' : ''
          }`}
        >
          <span className="truncate">
            <span className="text-muted-foreground">Loja: </span>
            {rotulo}
          </span>
          <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-96 w-64 overflow-y-auto">
        <DropdownMenuCheckboxItem
          className="font-semibold"
          checked={todas}
          onCheckedChange={() => onExcluidos([])}
        >
          Todas as lojas
        </DropdownMenuCheckboxItem>
        <p className="px-2 pb-1.5 pt-0.5 text-xs text-muted-foreground">
          Clique para escolher; clique em outras para somar.
        </p>
        {empresas.map((e) => {
          const daEmpresa = locais.filter((l) => l.empresa === e);
          const ligados = daEmpresa.filter((l) => !excluidos.includes(l.id)).length;
          return (
            <div key={e}>
              <DropdownMenuSeparator />
              {/* A empresa marca e desmarca as lojas dela de uma vez. */}
              <DropdownMenuCheckboxItem
                className="font-semibold"
                checked={
                  todas
                    ? false
                    : ligados === daEmpresa.length
                      ? true
                      : ligados === 0
                        ? false
                        : 'indeterminate'
                }
                onSelect={(ev) => ev.preventDefault()}
                onCheckedChange={() => alternarEmpresa(e, ligados < daEmpresa.length)}
              >
                {NOME_EMPRESA[e]}
                {!todas && (
                  <span className="ml-auto pl-3 text-xs font-normal text-muted-foreground">
                    {ligados}/{daEmpresa.length}
                  </span>
                )}
              </DropdownMenuCheckboxItem>
              {daEmpresa.length > 1 &&
                daEmpresa.map((l) => (
                  <DropdownMenuCheckboxItem
                    key={l.id}
                    className="pl-12"
                    checked={!todas && !excluidos.includes(l.id)}
                    // Sem isto o menu fecha a cada loja marcada.
                    onSelect={(ev) => ev.preventDefault()}
                    onCheckedChange={(ligado) =>
                      todas
                        ? somente([l.id])
                        : definir(
                            ligado ? excluidos.filter((x) => x !== l.id) : [...excluidos, l.id]
                          )
                    }
                  >
                    {l.nome}
                  </DropdownMenuCheckboxItem>
                ))}
            </div>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
