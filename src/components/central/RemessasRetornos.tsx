import { Fragment, useMemo, useState } from 'react';
import { format, startOfYear } from 'date-fns';
import { ChevronRight, FileDown, PackageOpen, Send, ShoppingBag, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { CartaoResumo } from '@/components/CartaoResumo';
import { FiltroSelect } from '@/components/central/FiltroSelect';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useErpNotasQuery, useErpRegrasQuery } from '@/hooks/useConsultaErpQuery';
import { useEstoqueExternoQuery } from '@/hooks/usePanoramaQuery';
import { paramsDaConferencia } from '@/hooks/usePerguntasDasMalas';
import { normalizarCodigoErp } from '@/lib/codigoErp';
import { dataBr, nomeCurto, reais } from '@/lib/faturamentoFocco';
import { fmt } from '@/lib/formatoEstoque';
import { downloadXml, gerarXmlRetornoCiclone, nomeArquivoXml } from '@/lib/gerarXmlCiclone';
import { montarRemessas, type Remessa } from '@/lib/remessasMala';

const TH = 'px-3 py-3 text-right font-semibold';
const TD = 'px-3 py-2.5 text-right tabular-nums';

type Situacao = 'aberto' | 'fechada';

/**
 * Aba "Remessas" da Visão geral (Fábio, 22/12/2026, ponto 8): o estoque virtual de cada
 * mala, remessa por remessa, e o retorno — inteiro ou parcial — num XML de pedido que o
 * Cleber importa no Ciclone para emitir a nota de retorno. O XML é o mesmo da aba
 * "Exportar XML" (`gerarXmlRetornoCiclone`), só que montado a partir da remessa.
 */
export function RemessasRetornos() {
  const hoje = format(new Date(), 'yyyy-MM-dd');
  const [codigo, setCodigo] = useState<string | null>(null);
  const [de, setDe] = useState(format(startOfYear(new Date()), 'yyyy-MM-dd'));
  const [ate, setAte] = useState(hoje);
  const [situacao, setSituacao] = useState<string | null>('aberto');
  const [abertas, setAbertas] = useState<Set<string>>(new Set());
  /** Retorno sendo montado: `remessa|peça` → quantidade digitada. */
  const [retorno, setRetorno] = useState<Record<string, string>>({});

  const externo = useEstoqueExternoQuery({ nivel: 'produto' });
  const regras = useErpRegrasQuery();
  const malas = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of externo.data ?? [])
      if (l.empresa === 2 && l.terceiro_cod != null) m.set(String(l.terceiro_cod), l.terceiro);
    return [...m]
      .map(([valor, nome]) => ({ valor, rotulo: nomeCurto(nome), nome }))
      .sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
  }, [externo.data]);
  const escolhido = codigo ?? malas[0]?.valor ?? null;
  const nomeMala = malas.find((m) => m.valor === escolhido)?.nome ?? '';

  // O código de verdade da peça (com os zeros) e o nome, para o XML: a nota só traz a chave.
  const cadastro = useMemo(() => {
    const m = new Map<string, { codigo: string; nome: string }>();
    for (const l of externo.data ?? [])
      if (l.codigo_auxiliar)
        m.set(normalizarCodigoErp(l.codigo_auxiliar), {
          codigo: l.codigo_auxiliar,
          nome: l.nome_produto ?? l.codigo_auxiliar,
        });
    return m;
  }, [externo.data]);

  const datasOk = !!de && !!ate && de <= ate;
  const params = useMemo(
    () => (escolhido && datasOk ? paramsDaConferencia(escolhido, { de, ate }, regras.data) : null),
    [escolhido, de, ate, datasOk, regras.data]
  );
  const notas = useErpNotasQuery(params);
  const conta = useMemo(() => montarRemessas(notas.data ?? []), [notas.data]);
  const visiveis = conta.remessas.filter(
    (r) => !situacao || (situacao === 'aberto' ? r.aberto > 0 : r.aberto === 0)
  );
  const tot = visiveis.reduce(
    (t, r) => ({
      enviado: t.enviado + r.enviado,
      devolvido: t.devolvido + r.devolvido,
      vendido: t.vendido + r.vendido,
      aberto: t.aberto + r.aberto,
    }),
    { enviado: 0, devolvido: 0, vendido: 0, aberto: 0 }
  );

  const marcados = Object.entries(retorno).filter(([, q]) => q !== '');
  const qtdRetorno = (r: Remessa, key: string) => {
    const bruto = retorno[`${r.id}|${key}`];
    if (bruto === undefined || bruto === '') return null;
    const n = Number(bruto);
    const item = r.itens.find((i) => i.key === key);
    return Number.isInteger(n) && n > 0 && item && n <= item.aberto ? n : NaN;
  };
  const unidadesRetorno = conta.remessas.reduce(
    (s, r) => s + r.itens.reduce((t, i) => t + (qtdRetorno(r, i.key) || 0), 0),
    0
  );
  const invalido = conta.remessas.some((r) =>
    r.itens.some((i) => Number.isNaN(qtdRetorno(r, i.key)))
  );

  const marcarRemessa = (r: Remessa, sim: boolean) =>
    setRetorno((s) => {
      const n = { ...s };
      for (const i of r.itens) {
        if (i.aberto <= 0) continue;
        if (sim) n[`${r.id}|${i.key}`] = String(i.aberto);
        else delete n[`${r.id}|${i.key}`];
      }
      return n;
    });

  const gerar = () => {
    if (!escolhido || invalido || unidadesRetorno === 0) return;
    // Um XML por loja: a nota de retorno sai pela mesma empresa que emitiu a remessa.
    const porLoja = new Map<
      number,
      {
        codigo_auxiliar: string;
        nome_produto: string;
        quantidade: number;
        valor_unitario: number;
      }[]
    >();
    const notasPorLoja = new Map<number, Set<string>>();
    for (const r of conta.remessas)
      for (const i of r.itens) {
        const q = qtdRetorno(r, i.key);
        if (!q) continue;
        const c = cadastro.get(i.key);
        const lista = porLoja.get(r.loja) ?? [];
        const ja = lista.find((x) => x.codigo_auxiliar === (c?.codigo ?? i.key));
        if (ja) ja.quantidade += q;
        else
          lista.push({
            codigo_auxiliar: c?.codigo ?? i.key,
            nome_produto: c?.nome ?? i.key,
            quantidade: q,
            valor_unitario: Math.round(i.valorUnitario * 100) / 100,
          });
        porLoja.set(r.loja, lista);
        notasPorLoja.set(r.loja, new Set([...(notasPorLoja.get(r.loja) ?? []), r.nota]));
      }
    let seq = 0;
    for (const [loja, itens] of porLoja) {
      seq += 1;
      const xml = gerarXmlRetornoCiclone({
        codigoVendedor: escolhido,
        nomeVendedor: nomeMala,
        codigoLoja: loja,
        itens,
        sequencia: porLoja.size > 1 ? seq : undefined,
        observacao: `RETORNO DE REMESSA - NF ${[...(notasPorLoja.get(loja) ?? [])].join(', ')}`,
      });
      downloadXml(
        xml,
        `${nomeArquivoXml(
          'Retorno de remessa',
          `${nomeMala} ${escolhido}`,
          // Com hora: é comum tirar mais de um retorno parcial no mesmo dia.
          format(new Date(), "dd-MM-yyyy HH'h'mm"),
          `loja ${loja}`
        )}.xml`
      );
    }
    toast.success(
      `${porLoja.size === 1 ? 'XML gerado' : `${porLoja.size} XMLs gerados (um por loja)`}: ${fmt(unidadesRetorno)} unidades.`
    );
  };

  const alternar = (id: string) =>
    setAbertas((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <FiltroSelect
          rotulo="Mala"
          valor={escolhido}
          onValor={(v) => {
            setCodigo(v);
            setRetorno({});
          }}
          semTodos
          className="sm:w-64"
          opcoes={malas}
        />
        <label className="flex items-center gap-1.5 text-sm">
          <span className="text-muted-foreground">De:</span>
          <Input
            type="date"
            value={de}
            onChange={(e) => setDe(e.target.value)}
            className="w-40 tabular-nums"
          />
        </label>
        <label className="flex items-center gap-1.5 text-sm">
          <span className="text-muted-foreground">Até:</span>
          <Input
            type="date"
            value={ate}
            onChange={(e) => setAte(e.target.value)}
            className="w-40 tabular-nums"
          />
        </label>
        <FiltroSelect
          rotulo="Situação"
          valor={situacao}
          onValor={setSituacao}
          rotuloTodos="Todas"
          className="sm:w-52"
          opcoes={[
            { valor: 'aberto' satisfies Situacao, rotulo: 'Com saldo em aberto' },
            { valor: 'fechada' satisfies Situacao, rotulo: 'Fechadas' },
          ]}
        />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <CartaoResumo
          icone={Send}
          titulo="Enviado"
          numero={fmt(tot.enviado)}
          frase="unidades nas remessas do período"
        />
        <CartaoResumo
          icone={Undo2}
          titulo="Devolvido"
          numero={fmt(tot.devolvido)}
          frase="voltou ao depósito em nota"
        />
        <CartaoResumo
          icone={ShoppingBag}
          titulo="Vendido"
          numero={fmt(tot.vendido)}
          frase="saiu da mala em nota de venda"
        />
        <CartaoResumo
          icone={PackageOpen}
          titulo="Em aberto"
          tom={tot.aberto > 0 ? 'primario' : 'neutro'}
          numero={fmt(tot.aberto)}
          frase="ainda com o representante"
        />
      </div>

      <CartaoResumo
        icone={PackageOpen}
        titulo="Remessas e retornos"
        info="Cada nota de remessa para a mala, com o que já voltou e o que já foi vendido. O Ciclone não diz de qual remessa veio a peça devolvida ou vendida; a conta abate sempre da remessa mais antiga da peça (a primeira que entra é a primeira que sai). Para devolver, marque a remessa inteira ou digite a quantidade peça a peça (retorno parcial) e gere o XML: o Cleber importa no Ciclone como pedido e emite a nota de retorno. Validar: importar, emitir e conferir se referência, cor e quantidade bateram com a remessa."
        etiqueta={
          conta.semRemessaNoPeriodo.devolvido + conta.semRemessaNoPeriodo.vendido > 0
            ? `${fmt(conta.semRemessaNoPeriodo.devolvido + conta.semRemessaNoPeriodo.vendido)} unid. de remessas antes do "De"`
            : undefined
        }
      >
        {!escolhido || notas.isPending || regras.isPending ? (
          externo.error || notas.error ? (
            <p className="text-sm text-destructive-strong">
              Não consegui ler: {(externo.error ?? notas.error)?.message}
            </p>
          ) : (
            <Skeleton className="h-64 rounded-xl" />
          )
        ) : notas.error ? (
          <p className="text-sm text-destructive-strong">
            Não consegui ler as notas: {notas.error.message}
          </p>
        ) : (
          <>
            <div className="max-h-[44rem] overflow-auto rounded-xl border border-border/80">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-muted text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="w-12 px-3 py-3">
                      <span className="sr-only">Devolver</span>
                    </th>
                    <th className="px-3 py-3 text-left font-semibold">Remessa</th>
                    <th className={TH}>Enviado</th>
                    <th className={TH}>Devolvido</th>
                    <th className={TH}>Vendido</th>
                    <th className={`${TH} text-foreground`}>Em aberto</th>
                    <th className={`${TH} pr-4`}>Devolver agora</th>
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map((r) => {
                    const aberta = abertas.has(r.id);
                    const daRemessa = r.itens.reduce((s, i) => s + (qtdRetorno(r, i.key) || 0), 0);
                    const tudo =
                      r.aberto > 0 &&
                      r.itens.every((i) => i.aberto === 0 || qtdRetorno(r, i.key) === i.aberto);
                    return (
                      <Fragment key={r.id}>
                        <tr className="border-t border-border/60 hover:bg-muted/30">
                          <td className="px-3 py-2.5">
                            {r.aberto > 0 && (
                              <Checkbox
                                checked={tudo ? true : daRemessa > 0 ? 'indeterminate' : false}
                                onCheckedChange={(v) => marcarRemessa(r, v === true)}
                                aria-label={`Devolver todo o saldo em aberto da NF ${r.nota}`}
                              />
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              onClick={() => alternar(r.id)}
                              aria-expanded={aberta}
                              className="flex items-center gap-1.5 text-left font-semibold"
                            >
                              <ChevronRight
                                className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${aberta ? 'rotate-90' : ''}`}
                                aria-hidden="true"
                              />
                              NF {r.nota}
                              <span className="font-normal text-muted-foreground">
                                · {dataBr(r.data)} · Loja {r.loja} · {fmt(r.itens.length)} peças
                              </span>
                            </button>
                          </td>
                          <td className={TD}>{fmt(r.enviado)}</td>
                          <td className={TD}>{fmt(r.devolvido)}</td>
                          <td className={TD}>{fmt(r.vendido)}</td>
                          <td className={`${TD} font-bold`}>
                            {r.aberto ? fmt(r.aberto) : 'Fechada'}
                          </td>
                          <td className={`${TD} pr-4 font-semibold`}>
                            {daRemessa ? fmt(daRemessa) : '—'}
                          </td>
                        </tr>
                        {aberta &&
                          r.itens.map((i) => {
                            const k = `${r.id}|${i.key}`;
                            const q = qtdRetorno(r, i.key);
                            return (
                              <tr
                                key={k}
                                className="border-t border-border/40 bg-muted/20 text-[13px]"
                              >
                                <td />
                                <td className="py-2 pl-10 pr-3">
                                  {cadastro.get(i.key)?.codigo ?? i.key}
                                  <span className="ml-2 text-xs text-muted-foreground">
                                    {reais(i.valorUnitario)}
                                  </span>
                                </td>
                                <td className={`${TD} py-2`}>{fmt(i.enviado)}</td>
                                <td className={`${TD} py-2`}>{fmt(i.devolvido)}</td>
                                <td className={`${TD} py-2`}>{fmt(i.vendido)}</td>
                                <td className={`${TD} py-2 font-semibold`}>
                                  {i.aberto ? fmt(i.aberto) : '—'}
                                </td>
                                <td className="py-1.5 pr-4 text-right">
                                  {i.aberto > 0 && (
                                    <Input
                                      inputMode="numeric"
                                      placeholder="0"
                                      value={retorno[k] ?? ''}
                                      onChange={(e) =>
                                        setRetorno((s) => {
                                          const n = { ...s };
                                          if (e.target.value === '') delete n[k];
                                          else n[k] = e.target.value;
                                          return n;
                                        })
                                      }
                                      aria-label={`Unidades a devolver de ${i.key} da NF ${r.nota}`}
                                      aria-invalid={Number.isNaN(q)}
                                      className="ml-auto w-20 text-right tabular-nums"
                                    />
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                      </Fragment>
                    );
                  })}
                  {visiveis.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                        Nenhuma remessa neste recorte.
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot className="border-t bg-muted/40 font-bold">
                  <tr>
                    <td />
                    <td className="px-3 py-3">
                      {fmt(visiveis.length)} {visiveis.length === 1 ? 'remessa' : 'remessas'}
                    </td>
                    <td className={TD}>{fmt(tot.enviado)}</td>
                    <td className={TD}>{fmt(tot.devolvido)}</td>
                    <td className={TD}>{fmt(tot.vendido)}</td>
                    <td className={TD}>{fmt(tot.aberto)}</td>
                    <td className={`${TD} pr-4`}>{fmt(unidadesRetorno)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
              {invalido && (
                <span className="text-sm text-destructive-strong">
                  Quantidade inválida: use um número inteiro até o saldo em aberto.
                </span>
              )}
              {marcados.length > 0 && (
                <Button variant="ghost" onClick={() => setRetorno({})}>
                  Limpar
                </Button>
              )}
              <Button onClick={gerar} disabled={invalido || unidadesRetorno === 0}>
                <FileDown className="mr-2 h-4 w-4" aria-hidden="true" />
                Gerar XML de retorno ({fmt(unidadesRetorno)})
              </Button>
            </div>
          </>
        )}
      </CartaoResumo>
    </div>
  );
}
