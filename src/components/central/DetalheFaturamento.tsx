import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@/components/ui/table';
import { CabecalhoOrdenavel } from '@/components/CabecalhoOrdenavel';
import { useIsMobile } from '@/hooks/use-mobile';
import type { NotaFocco, RecebidoFocco } from '@/hooks/useFoccoMesQuery';
import { alternarOrdem, type Ordenacao } from '@/lib/ordenacao';
import { fmt } from '@/lib/formatoEstoque';
import { dataBr, nomeCurto, reais, rotuloForma } from '@/lib/faturamentoFocco';

/**
 * O detalhe de um bloco do faturamento: as notas (ou os títulos recebidos) que somam o
 * número clicado. Pedido de 14/12/2026: "ao clicar, abrir um modal" em vez de mais uma
 * tabela comprida na página.
 */

export type Detalhe =
  | { tipo: 'notas'; titulo: string; descricao: string; notas: NotaFocco[] }
  | { tipo: 'recebidos'; titulo: string; descricao: string; recebidos: RecebidoFocco[] };

export function DetalheFaturamento({
  detalhe,
  onFechar,
}: {
  detalhe: Detalhe | null;
  onFechar: () => void;
}) {
  return (
    <Dialog open={detalhe !== null} onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
        {detalhe && (
          <>
            <DialogHeader>
              <DialogTitle>{detalhe.titulo}</DialogTitle>
              <DialogDescription>{detalhe.descricao}</DialogDescription>
            </DialogHeader>
            {detalhe.tipo === 'notas' ? (
              <ListaNotas notas={detalhe.notas} />
            ) : (
              <ListaRecebidos recebidos={detalhe.recebidos} />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

type CampoNota = 'data' | 'numero' | 'cliente' | 'vendedor' | 'pecas' | 'valor' | 'custo';

const VALOR_NOTA: Record<CampoNota, (n: NotaFocco) => string | number> = {
  data: (n) => n[2],
  numero: (n) => Number(n[1]) || 0,
  cliente: (n) => n[3],
  vendedor: (n) => n[5],
  pecas: (n) => n[11],
  valor: (n) => n[9],
  custo: (n) => n[13],
};

// Número começa no maior: quem ordena por valor procura a nota grande.
const INICIO_NOTA: Record<CampoNota, 'asc' | 'desc'> = {
  data: 'desc',
  numero: 'desc',
  cliente: 'asc',
  vendedor: 'asc',
  pecas: 'desc',
  valor: 'desc',
  custo: 'desc',
};

function ordenar<T, C extends string>(
  linhas: T[],
  o: Ordenacao<C>,
  valor: Record<C, (x: T) => string | number>
) {
  const f = valor[o.campo];
  const sinal = o.direcao === 'asc' ? 1 : -1;
  return [...linhas].sort((a, b) => {
    const x = f(a);
    const y = f(b);
    return (
      (typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y), 'pt-BR')) * sinal
    );
  });
}

function ListaNotas({ notas }: { notas: NotaFocco[] }) {
  const celular = useIsMobile();
  const [ordem, setOrdem] = useState<Ordenacao<CampoNota>>({ campo: 'data', direcao: 'desc' });
  const linhas = useMemo(() => ordenar(notas, ordem, VALOR_NOTA), [notas, ordem]);
  const onOrdenar = (c: CampoNota) => setOrdem((o) => alternarOrdem(o, c, INICIO_NOTA[c]));

  if (notas.length === 0) {
    return <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">Nenhuma nota.</p>;
  }

  if (celular) {
    return (
      <ul className="space-y-1.5">
        {linhas.map((n) => (
          <li key={n[0]} className="rounded-xl border p-3 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate font-semibold">{n[3] || '—'}</span>
              <span className="font-bold tabular-nums">{reais(n[9])}</span>
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {dataBr(n[2])} · Nº {n[1]} · {rotuloForma(n[6])} · {nomeCurto(n[5])}
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {fmt(n[11])} unidades · custo {reais(n[13])}
            </p>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border/80">
      <Table>
        <TableHeader className="bg-muted/40 text-xs uppercase tracking-wider">
          <TableRow>
            <CabecalhoOrdenavel
              rotulo="Data"
              campo="data"
              ordenacao={ordem}
              onOrdenar={onOrdenar}
            />
            <CabecalhoOrdenavel
              rotulo="Nº"
              campo="numero"
              ordenacao={ordem}
              onOrdenar={onOrdenar}
            />
            <CabecalhoOrdenavel
              rotulo="Cliente"
              campo="cliente"
              ordenacao={ordem}
              onOrdenar={onOrdenar}
            />
            <CabecalhoOrdenavel
              rotulo="Representante"
              campo="vendedor"
              ordenacao={ordem}
              onOrdenar={onOrdenar}
            />
            <CabecalhoOrdenavel
              rotulo="Unidades"
              campo="pecas"
              ordenacao={ordem}
              onOrdenar={onOrdenar}
              alinhamento="right"
            />
            <CabecalhoOrdenavel
              rotulo="Venda"
              campo="valor"
              ordenacao={ordem}
              onOrdenar={onOrdenar}
              alinhamento="right"
            />
            <CabecalhoOrdenavel
              rotulo="Custo"
              campo="custo"
              ordenacao={ordem}
              onOrdenar={onOrdenar}
              alinhamento="right"
            />
          </TableRow>
        </TableHeader>
        <TableBody>
          {linhas.map((n) => (
            <TableRow key={n[0]} className={n[7] ? 'bg-muted/30 text-muted-foreground' : ''}>
              <TableCell className="tabular-nums">{dataBr(n[2])}</TableCell>
              <TableCell className="tabular-nums">
                <span className="flex items-center gap-2">
                  {n[1]}
                  {n[6] !== 'nota' && <Badge variant="neutral">{rotuloForma(n[6])}</Badge>}
                  {n[7] && <Badge variant="destructive">Cancelada</Badge>}
                </span>
              </TableCell>
              <TableCell className="max-w-64 truncate" title={n[3]}>
                {n[3] || '—'}
              </TableCell>
              <TableCell>{nomeCurto(n[5])}</TableCell>
              <TableCell className="text-right tabular-nums">{n[11] ? fmt(n[11]) : '—'}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{reais(n[9])}</TableCell>
              <TableCell className="text-right tabular-nums">
                {n[13] ? reais(n[13]) : '—'}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

type CampoRecebido = 'data' | 'cliente' | 'vendedor' | 'forma' | 'valor';

const VALOR_RECEBIDO: Record<CampoRecebido, (r: RecebidoFocco) => string | number> = {
  data: (r) => r[0],
  cliente: (r) => r[2],
  vendedor: (r) => r[4],
  forma: (r) => r[5],
  valor: (r) => r[7],
};

const INICIO_RECEBIDO: Record<CampoRecebido, 'asc' | 'desc'> = {
  data: 'desc',
  cliente: 'asc',
  vendedor: 'asc',
  forma: 'asc',
  valor: 'desc',
};

function ListaRecebidos({ recebidos }: { recebidos: RecebidoFocco[] }) {
  const celular = useIsMobile();
  const [ordem, setOrdem] = useState<Ordenacao<CampoRecebido>>({ campo: 'data', direcao: 'desc' });
  const linhas = useMemo(() => ordenar(recebidos, ordem, VALOR_RECEBIDO), [recebidos, ordem]);
  const onOrdenar = (c: CampoRecebido) => setOrdem((o) => alternarOrdem(o, c, INICIO_RECEBIDO[c]));

  if (recebidos.length === 0) {
    return <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">Nada recebido.</p>;
  }

  if (celular) {
    return (
      <ul className="space-y-1.5">
        {linhas.map((r, i) => (
          <li key={`${r[1]}-${i}`} className="rounded-xl border p-3 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate font-semibold">{r[2] || '—'}</span>
              <span className="font-bold tabular-nums">{reais(r[7])}</span>
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {dataBr(r[0])} · {r[5]} · {r[4] ? nomeCurto(r[4]) : 'sem representante'}
            </p>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border/80">
      <Table>
        <TableHeader className="bg-muted/40 text-xs uppercase tracking-wider">
          <TableRow>
            <CabecalhoOrdenavel
              rotulo="Data"
              campo="data"
              ordenacao={ordem}
              onOrdenar={onOrdenar}
            />
            <CabecalhoOrdenavel
              rotulo="Cliente"
              campo="cliente"
              ordenacao={ordem}
              onOrdenar={onOrdenar}
            />
            <CabecalhoOrdenavel
              rotulo="Representante"
              campo="vendedor"
              ordenacao={ordem}
              onOrdenar={onOrdenar}
            />
            <CabecalhoOrdenavel
              rotulo="Forma"
              campo="forma"
              ordenacao={ordem}
              onOrdenar={onOrdenar}
            />
            <CabecalhoOrdenavel
              rotulo="Valor"
              campo="valor"
              ordenacao={ordem}
              onOrdenar={onOrdenar}
              alinhamento="right"
            />
          </TableRow>
        </TableHeader>
        <TableBody>
          {linhas.map((r, i) => (
            <TableRow key={`${r[1]}-${i}`}>
              <TableCell className="tabular-nums">{dataBr(r[0])}</TableCell>
              <TableCell className="max-w-72 truncate" title={r[2]}>
                {r[2] || '—'}
                <span className="block text-xs text-muted-foreground tabular-nums">
                  Título {r[1]}
                </span>
              </TableCell>
              <TableCell>{r[4] ? nomeCurto(r[4]) : '—'}</TableCell>
              <TableCell>
                {r[5]}
                {!r[6] && (
                  <Badge variant="warning" className="ml-2">
                    não é dinheiro
                  </Badge>
                )}
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{reais(r[7])}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
