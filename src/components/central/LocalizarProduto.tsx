import { Fragment, useMemo, useState } from 'react';
import { ChevronRight, MapPin, Package, Search, Wallet } from 'lucide-react';
import { CartaoResumo } from '@/components/CartaoResumo';
import { SeletorMarcas } from '@/components/SeletorMarcas';
import { ConsultaGrauPower } from '@/components/central/ConsultaGrauPower';
import { FiltroSelect } from '@/components/central/FiltroSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useEstoqueExternoQuery, useEstoqueInternoQuery } from '@/hooks/usePanoramaQuery';
import type { useEstoqueDoGrupo } from '@/hooks/useEstoqueDoGrupo';
import { LOJA_PADRAO } from '@/lib/centralEstoque';
import { NOME_EMPRESA, type EmpresaGrupo } from '@/lib/estoqueUnificado';
import { reais } from '@/lib/faturamentoFocco';
import { fmt } from '@/lib/formatoEstoque';
import {
  agruparPorReferencia,
  casaBusca,
  montarLocalizacao,
  type ReferenciaLocalizada,
} from '@/lib/localizarProduto';

type EstoqueDoGrupo = ReturnType<typeof useEstoqueDoGrupo>;

const TH = 'px-3 py-3 text-right font-semibold';
const TD = 'px-3 py-2.5 text-right tabular-nums';
const POR_PAGINA = 50;

const PONTO: Record<EmpresaGrupo, string> = {
  focco: 'bg-empresa-focco',
  power: 'bg-empresa-power',
  oticas: 'bg-empresa-oticas',
};

const rotuloTipo = (t: string) =>
  t === 'OCULOS RECEITUARIO'
    ? 'Armação'
    : t === 'OCULOS SOLAR'
      ? 'Solar'
      : t
        ? t.charAt(0) + t.slice(1).toLowerCase()
        : '—';

/**
 * Aba "Localizar" da Visão geral (Fábio, 22/12/2026, ponto 2): uma referência ou um tipo de
 * produto, e TODOS os locais onde há saldo numa tabela só — o depósito, cada mala, cada ótica.
 *
 * A tabela é por referência (o agregado que o Fábio lê) e abre na linha os locais e as cores.
 * Com busca curta (até 10 referências) já vem aberta: quem digitou "OB1108" quer ver onde está,
 * não clicar mais uma vez.
 */
export function LocalizarProduto({ estoque }: { estoque: EstoqueDoGrupo }) {
  // Mesmas chaves da Central (giro das malas) e do estoque do grupo: não vai de novo ao ERP.
  const deposito = useEstoqueInternoQuery({ empresas: [LOJA_PADRAO], nivel: 'produto' });
  const malas = useEstoqueExternoQuery({ nivel: 'produto' });

  const [busca, setBusca] = useState('');
  const [empresa, setEmpresa] = useState<string | null>(null);
  const [local, setLocal] = useState<string | null>(null);
  const [tipo, setTipo] = useState<string | null>(null);
  const [marcas, setMarcas] = useState<string[]>([]);
  const [saldo, setSaldo] = useState<string | null>('positivo');
  const [mostrar, setMostrar] = useState(POR_PAGINA);
  const [abertas, setAbertas] = useState<Set<string>>(new Set());

  const todas = useMemo(
    () =>
      montarLocalizacao({
        depositoPorProduto: deposito.data,
        malasPorProduto: malas.data,
        linhas: estoque.linhas,
        locais: estoque.locais,
      }),
    [deposito.data, malas.data, estoque.linhas, estoque.locais]
  );

  // Opções de cada filtro saem do recorte dos filtros ANTERIORES (empresa → local → tipo),
  // para nunca oferecer um local que daria tabela vazia.
  const daEmpresa = useMemo(
    () => todas.filter((l) => !empresa || l.empresa === empresa),
    [todas, empresa]
  );
  const opcoesLocal = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of daEmpresa) if (l.unidades > 0) m.set(l.localId, l.local);
    return [...m]
      .map(([valor, rotulo]) => ({ valor, rotulo }))
      .sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
  }, [daEmpresa]);
  const doLocal = useMemo(
    () => daEmpresa.filter((l) => !local || l.localId === local),
    [daEmpresa, local]
  );
  const opcoesTipo = useMemo(
    () =>
      [...new Set(doLocal.map((l) => l.tipo).filter(Boolean))]
        .sort()
        .map((t) => ({ valor: t, rotulo: rotuloTipo(t) })),
    [doLocal]
  );
  const opcoesMarca = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of doLocal) if (l.unidades > 0) m.set(l.marca, (m.get(l.marca) ?? 0) + l.unidades);
    return [...m].sort((a, b) => b[1] - a[1]).map(([valor, total]) => ({ valor, total }));
  }, [doLocal]);

  const filtradas = useMemo(
    () =>
      doLocal.filter(
        (l) =>
          (!tipo || l.tipo === tipo) &&
          (marcas.length === 0 || marcas.includes(l.marca)) &&
          (saldo === null || (saldo === 'positivo' ? l.unidades > 0 : l.unidades < 0)) &&
          casaBusca(l, busca)
      ),
    [doLocal, tipo, marcas, saldo, busca]
  );
  const referencias = useMemo(() => agruparPorReferencia(filtradas), [filtradas]);
  const totais = useMemo(() => {
    const comSaldo = filtradas.filter((l) => l.unidades > 0);
    return {
      locais: new Set(comSaldo.map((l) => l.localId)).size,
      unidades: filtradas.reduce((s, l) => s + l.unidades, 0),
      custo: filtradas.reduce((s, l) => s + l.custo, 0),
    };
  }, [filtradas]);

  const termo = busca.trim();
  const abrirTudo = termo.length > 0 && referencias.length <= 10;
  const estaAberta = (k: string) => abrirTudo || abertas.has(k);
  const alternar = (k: string) =>
    setAbertas((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const limpar = () => {
    setBusca('');
    setEmpresa(null);
    setLocal(null);
    setTipo(null);
    setMarcas([]);
    setSaldo('positivo');
    setMostrar(POR_PAGINA);
  };
  const temFiltro =
    !!termo || !!empresa || !!local || !!tipo || marcas.length > 0 || saldo !== 'positivo';

  const carregandoTudo =
    Object.values(estoque.situacao).every((s) => s === 'carregando') && todas.length === 0;
  const corChegando = deposito.isPending || malas.isPending;

  return (
    <div className="space-y-4">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          autoFocus
          value={busca}
          onChange={(e) => {
            setBusca(e.target.value);
            setMostrar(POR_PAGINA);
          }}
          placeholder="Referência, cor, marca ou tipo (ex.: OB1108, solar, core crateús)"
          aria-label="Buscar produto"
          className="pl-9"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <FiltroSelect
          rotulo="Operação"
          valor={empresa}
          onValor={(v) => {
            setEmpresa(v);
            setLocal(null);
          }}
          opcoes={(['focco', 'oticas', 'power'] as EmpresaGrupo[]).map((e) => ({
            valor: e,
            rotulo: NOME_EMPRESA[e],
          }))}
          rotuloTodos="Todas"
          className="sm:w-44"
        />
        <FiltroSelect
          rotulo="Local"
          valor={local}
          onValor={setLocal}
          opcoes={opcoesLocal}
          className="sm:w-60"
        />
        <FiltroSelect
          rotulo="Tipo"
          valor={tipo}
          onValor={setTipo}
          opcoes={opcoesTipo}
          className="sm:w-48"
        />
        <SeletorMarcas
          opcoes={opcoesMarca}
          marcas={marcas}
          onMarcas={setMarcas}
          formatarTotal={fmt}
        />
        <FiltroSelect
          rotulo="Saldo"
          valor={saldo}
          onValor={setSaldo}
          opcoes={[
            { valor: 'positivo', rotulo: 'Com saldo' },
            { valor: 'negativo', rotulo: 'Negativo' },
          ]}
          rotuloTodos="Tudo"
          className="sm:w-44"
        />
        {temFiltro && (
          <Button variant="ghost" onClick={limpar}>
            Limpar filtros
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <CartaoResumo
          icone={Package}
          titulo="Referências"
          numero={fmt(referencias.length)}
          frase="no filtro"
        />
        <CartaoResumo
          icone={MapPin}
          titulo="Locais com saldo"
          numero={fmt(totais.locais)}
          frase="depósito, malas, lojas"
        />
        <CartaoResumo
          icone={Package}
          titulo="Unidades"
          numero={fmt(totais.unidades)}
          frase="somadas nos locais"
        />
        <CartaoResumo
          icone={Wallet}
          titulo="A custo"
          numero={reais(totais.custo)}
          frase="custo do cadastro"
        />
      </div>

      <CartaoResumo
        icone={MapPin}
        titulo="Onde está cada referência"
        etiqueta={corChegando ? 'carregando as cores da Focco…' : undefined}
        info="Uma linha por referência; clique para ver cada local (e, na Focco, cada cor). A Focco vem do Ciclone na hora, só a empresa 2: o depósito e a mala de cada representante. As Óticas vêm da planilha do SSótica (sem cor separada; a cor está no nome) e a Power do Microbit, por grupo de lente. Saldo negativo é cadastro a acertar no sistema de origem: escolha 'Saldo: Negativo' para vê-los."
      >
        {carregandoTudo ? (
          <Skeleton className="h-64 rounded-xl" />
        ) : (
          <div className="max-h-[44rem] overflow-auto rounded-xl border border-border/80">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-muted text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold">Referência</th>
                  <th className="px-3 py-3 text-left font-semibold">Marca</th>
                  <th className="px-3 py-3 text-left font-semibold">Tipo</th>
                  <th className={TH}>Locais</th>
                  <th className={`${TH} text-foreground`}>Unidades</th>
                  <th className={`${TH} pr-4`}>Custo</th>
                </tr>
              </thead>
              <tbody>
                {referencias.slice(0, mostrar).map((r) => (
                  <LinhaReferencia
                    key={r.chave}
                    r={r}
                    aberta={estaAberta(r.chave)}
                    onAlternar={() => alternar(r.chave)}
                  />
                ))}
                {referencias.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      Nada encontrado. Confira a referência, tente um tipo como "solar" ou limpe os
                      filtros.
                    </td>
                  </tr>
                )}
              </tbody>
              {referencias.length > 0 && (
                <tfoot className="border-t bg-muted/40 font-bold">
                  <tr>
                    <td className="px-4 py-3" colSpan={3}>
                      Total · {fmt(referencias.length)}{' '}
                      {referencias.length === 1 ? 'referência' : 'referências'}
                    </td>
                    <td className={TD}>{fmt(totais.locais)}</td>
                    <td className={TD}>{fmt(totais.unidades)}</td>
                    <td className={`${TD} pr-4`}>{reais(totais.custo)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
        {referencias.length > mostrar && (
          <div className="mt-3 flex justify-center">
            <Button variant="outline" onClick={() => setMostrar((m) => m + POR_PAGINA)}>
              Mostrar mais {fmt(Math.min(POR_PAGINA, referencias.length - mostrar))} de{' '}
              {fmt(referencias.length - mostrar)}
            </Button>
          </div>
        )}
      </CartaoResumo>

      {/* A Power acima é por grupo de lente (o custo do Microbit é por grupo); o grau tem a
          consulta dele (ponto 1 do Fábio, 22/12/2026). */}
      {(!empresa || empresa === 'power') && <ConsultaGrauPower />}
    </div>
  );
}

function LinhaReferencia({
  r,
  aberta,
  onAlternar,
}: {
  r: ReferenciaLocalizada;
  aberta: boolean;
  onAlternar: () => void;
}) {
  return (
    <Fragment>
      <tr
        onClick={onAlternar}
        className="cursor-pointer border-t border-border/60 hover:bg-muted/40"
      >
        <td className="py-2.5 pl-4 pr-3">
          <button
            type="button"
            aria-expanded={aberta}
            aria-label={`${aberta ? 'Fechar' : 'Abrir'} os locais de ${r.ref}`}
            onClick={(e) => {
              e.stopPropagation();
              onAlternar();
            }}
            className="flex items-start gap-1.5 text-left"
          >
            <ChevronRight
              className={`mt-0.5 h-4 w-4 shrink-0 transition-transform ${aberta ? 'rotate-90' : ''}`}
              aria-hidden="true"
            />
            <span>
              <span className="flex items-center gap-2 font-semibold">
                <span className={`h-2 w-2 rounded-full ${PONTO[r.empresa]}`} aria-hidden="true" />
                {r.ref}
              </span>
              {r.nome && r.nome !== r.ref && (
                <span className="block text-xs text-muted-foreground">{r.nome}</span>
              )}
            </span>
          </button>
        </td>
        <td className="px-3 py-2.5">{r.marca}</td>
        <td className="px-3 py-2.5">{rotuloTipo(r.tipo)}</td>
        <td className={TD}>{fmt(r.locaisComSaldo)}</td>
        <td className={`${TD} font-bold`}>{fmt(r.unidades)}</td>
        <td className={`${TD} pr-4`}>{reais(r.custo)}</td>
      </tr>
      {aberta &&
        r.linhas.map((l, i) => (
          <tr
            key={`${l.localId}|${l.cor}|${i}`}
            className="border-t border-border/40 bg-muted/20 text-muted-foreground"
          >
            <td className="py-2 pl-12 pr-3" colSpan={3}>
              <span className="text-foreground">{l.local}</span>
              {l.cor && <span> · cor {l.cor}</span>}
            </td>
            <td className={TD} />
            <td
              className={`${TD} ${l.unidades < 0 ? 'text-destructive-strong' : 'text-foreground'}`}
            >
              {fmt(l.unidades)}
            </td>
            <td className={`${TD} pr-4`}>{reais(l.custo)}</td>
          </tr>
        ))}
    </Fragment>
  );
}
