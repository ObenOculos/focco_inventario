import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { addDays, format, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Download, Info, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useErpMovimentosQuery } from '@/hooks/useConsultaErpQuery';
import { useEstoqueExternoQuery, useEstoqueInternoQuery } from '@/hooks/usePanoramaQuery';
import { useCatalogoDeGradesQuery, useItensContadosQuery } from '@/hooks/useReposicaoMalaQuery';
import { DIAS_DE_COBERTURA, montarReposicao } from '@/lib/reposicaoMala';
import { DIAS_ATENCAO, LOJA_PADRAO, type LinhaMala } from '@/lib/centralEstoque';
import { downloadXml, gerarXmlRetornoCiclone, LOJAS } from '@/lib/gerarXmlCiclone';
import {
  NOTA_DO_DESTINO,
  OBSERVACAO_DO_DESTINO,
  pedidosDoAcerto,
  type PedidoDoAcerto,
  ROTULO_DESTINO,
  exportarAcertoExcel,
  montarAcerto,
  resumirDestinos,
  type DestinoPeca,
  type LinhaAcerto,
} from '@/lib/acertoMala';

/**
 * Acertar a mala — passo a passo para tirar do ERP o que não está com o representante.
 *
 * Quatro etapas, uma pergunta por vez, porque quem usa é o gestor e não quem emite nota:
 *
 *   1. De onde sai a conta  — ERP de hoje × contagem trazida para hoje.
 *   2. Não está com ele     — o que o ERP acha que está na mala. Para cada peça: voltou,
 *                             vendeu ou sumiu. Nasce "voltou", que é o caso comum.
 *   3. O ERP não sabe       — peça na mala sem nota de remessa. Só aviso.
 *   4. Resumo e planilha    — o que levar para quem emite as notas no Ciclone.
 *
 * O app NÃO emite nota: a decisão de cada peça é do gestor com o representante, e a
 * natureza fiscal é do contador. O que sai daqui é a lista pronta.
 */

const ETAPAS = ['De onde sai a conta', 'Não está com ele', 'O ERP não sabe', 'Resumo'] as const;
const POR_PAGINA = 40;
const DESTINOS: DestinoPeca[] = ['retorno', 'venda', 'perda'];

const fmt = (n: number) => n.toLocaleString('pt-BR');
const reais = (n: number) =>
  n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const dia = (iso: string) => format(parseISO(iso), 'dd/MM/yyyy');

export function AcertoMala({
  mala,
  aberto,
  onFechar,
}: {
  mala: LinhaMala;
  aberto: boolean;
  onFechar: () => void;
}) {
  const [etapa, setEtapa] = useState(0);
  const [destinos, setDestinos] = useState<Map<string, DestinoPeca>>(new Map());
  const [mostrarSobra, setMostrarSobra] = useState(POR_PAGINA);
  const [mostrarFalta, setMostrarFalta] = useState(POR_PAGINA);

  const terceiro = Number(mala.codigo_vendedor);
  const loja = useEstoqueInternoQuery(
    aberto ? { empresas: [LOJA_PADRAO], nivel: 'produto' } : null
  );
  const catalogo = useCatalogoDeGradesQuery(aberto);
  const contagem = useItensContadosQuery(aberto ? mala.inventarioAprovado : null);
  const malaErp = useEstoqueExternoQuery(
    aberto ? { nivel: 'produto', terceiros: [terceiro] } : null
  );

  // O dia SEGUINTE à contagem: nota do próprio dia pode ter saído antes ou depois de
  // contar, e somá-la arriscaria contar a mesma peça duas vezes. A dúvida de um dia fica
  // como diferença visível, não escondida.
  const janela = useMemo(() => {
    if (!mala.dataContagem) return null;
    const de = addDays(parseISO(mala.dataContagem), 1);
    const hoje = new Date();
    if (de > hoje) return null;
    return { de: format(de, 'yyyy-MM-dd'), ate: format(hoje, 'yyyy-MM-dd') };
  }, [mala.dataContagem]);
  const movimentos = useErpMovimentosQuery(
    aberto && janela ? { vendedor: terceiro, ...janela } : null
  );
  // Contagem de hoje: nada aconteceu depois dela, e a lista vazia é a resposta certa.
  const movimentosProntos = useMemo(
    () => (janela ? movimentos.data : []),
    [janela, movimentos.data]
  );

  const acerto = useMemo(() => {
    if (!loja.data || !catalogo.data || !contagem.data || !malaErp.data || !movimentosProntos) {
      return null;
    }
    const criterio = { base: 'inventario' as const, diasDeVenda: DIAS_DE_COBERTURA };
    const comVenda = montarReposicao(
      loja.data,
      catalogo.data,
      contagem.data,
      malaErp.data,
      movimentosProntos.map((m) => ({ codigo_auxiliar: m.codigo_auxiliar, quantidade: m.venda })),
      criterio
    );
    const comRemessa = montarReposicao(
      loja.data,
      catalogo.data,
      contagem.data,
      malaErp.data,
      movimentosProntos.map((m) => ({ codigo_auxiliar: m.codigo_auxiliar, quantidade: m.remessa })),
      criterio
    );
    return montarAcerto(comVenda, comRemessa);
  }, [loja.data, catalogo.data, contagem.data, malaErp.data, movimentosProntos]);

  const falhou =
    loja.isError || catalogo.isError || contagem.isError || malaErp.isError || movimentos.isError;

  const remessaDepois = (movimentosProntos ?? []).reduce((t, m) => t + m.remessa, 0);
  const vendaDepois = (movimentosProntos ?? []).reduce((t, m) => t + m.venda, 0);

  const resumo = useMemo(
    () => (acerto ? resumirDestinos(acerto.sobra, destinos) : null),
    [acerto, destinos]
  );

  const pedidos = useMemo(
    () =>
      acerto && malaErp.data
        ? pedidosDoAcerto(acerto.sobra, destinos, malaErp.data, LOJA_PADRAO)
        : [],
    [acerto, destinos, malaErp.data]
  );
  const [baixados, setBaixados] = useState<Set<string>>(new Set());

  const baixarXml = (p: PedidoDoAcerto) => {
    try {
      const xml = gerarXmlRetornoCiclone({
        codigoVendedor: mala.codigo_vendedor,
        nomeVendedor: mala.nome,
        codigoLoja: p.empresa,
        itens: p.itens,
        observacao: OBSERVACAO_DO_DESTINO[p.destino],
      });
      const dataIso = format(new Date(), 'yyyy-MM-dd');
      const nome = `acerto-${p.destino}-loja${p.empresa}-${mala.codigo_vendedor}-${dataIso}.xml`;
      downloadXml(xml, nome);
      setBaixados((b) => new Set(b).add(`${p.destino}:${p.empresa}`));
      toast.success('XML baixado', { description: nome });
    } catch (e) {
      toast.error('Não foi possível gerar o XML.', {
        description: e instanceof Error ? e.message : undefined,
      });
    }
  };

  const destinoDe = (codigo: string) => destinos.get(codigo) ?? 'retorno';
  const escolher = (codigo: string, d: DestinoPeca) =>
    setDestinos((atual) => new Map(atual).set(codigo, d));
  const marcarTodas = (d: DestinoPeca) => {
    if (!acerto) return;
    setDestinos(new Map(acerto.sobra.map((l) => [l.codigo_auxiliar, d])));
  };

  const baixar = () => {
    if (!acerto || !mala.dataContagem) return;
    try {
      const nome = exportarAcertoExcel(acerto, destinos, {
        nomeVendedor: mala.nome,
        codigoVendedor: mala.codigo_vendedor,
        dataContagem: dia(mala.dataContagem),
      });
      toast.success('Planilha do acerto baixada', { description: nome });
    } catch (e) {
      toast.error('Não foi possível gerar a planilha.', {
        description: e instanceof Error ? e.message : undefined,
      });
    }
  };

  const contagemAntiga = (mala.diasDesdeContagem ?? 0) > DIAS_ATENCAO;

  return (
    <Dialog open={aberto} onOpenChange={(a) => !a && onFechar()}>
      <DialogContent className="flex max-h-[92vh] w-[96vw] max-w-4xl flex-col gap-0 p-0">
        <DialogHeader className="space-y-3 border-b p-5">
          <DialogTitle className="text-xl">Acertar a mala · {mala.nome}</DialogTitle>
          <DialogDescription className="sr-only">
            Passo a passo para acertar o estoque em terceiro com a contagem.
          </DialogDescription>
          <Etapas atual={etapa} />
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {falhou ? (
            <p className="flex items-center gap-2 rounded-xl bg-destructive-subtle p-4 text-destructive-strong">
              <AlertTriangle className="h-5 w-5 shrink-0" />O ERP não respondeu. Feche e tente de
              novo em instantes.
            </p>
          ) : !acerto || !resumo ? (
            <div className="space-y-3">
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Buscando a mala no ERP e as notas depois da contagem…
              </p>
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
            </div>
          ) : etapa === 0 ? (
            <div className="space-y-5">
              {mala.aguardando && (
                <Aviso tom="alerta">
                  Há uma contagem de {dia(mala.aguardando.data_inventario)} esperando aprovação.
                  Aprove primeiro: o acerto usa a última contagem aprovada.{' '}
                  <Link
                    to={`/conferencia?inventario=${mala.aguardando.id}`}
                    className="font-semibold underline"
                  >
                    Revisar e aprovar
                  </Link>
                </Aviso>
              )}
              {contagemAntiga && !mala.aguardando && (
                <Aviso tom="alerta">
                  A contagem tem {mala.diasDesdeContagem} dias. Quanto mais antiga, mais o resultado
                  depende das notas — o ideal é contar de novo antes de acertar.
                </Aviso>
              )}

              <p className="text-base">
                O ERP diz quanto está com o representante <strong>hoje</strong>. A contagem é de{' '}
                <strong>{mala.dataContagem ? dia(mala.dataContagem) : '—'}</strong>. Para comparar
                os dois, trazemos a contagem para hoje com as notas que saíram depois dela:
              </p>

              <div className="grid gap-3 sm:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] sm:items-center">
                <Caixa rotulo="Contou" valor={acerto.totais.contado} />
                <Sinal>+</Sinal>
                <Caixa rotulo="Remessa depois" valor={remessaDepois} />
                <Sinal>−</Sinal>
                <Caixa rotulo="Venda depois" valor={vendaDepois} />
                <Sinal>=</Sinal>
                <Caixa rotulo="Deveria ter hoje" valor={acerto.totais.esperado} destaque />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border-2 border-destructive/40 bg-destructive-subtle p-4 text-destructive-strong">
                  <p className="text-sm font-semibold">O ERP acha que está com ele, e não está</p>
                  <p className="mt-1 text-4xl font-extrabold tabular-nums">
                    {fmt(acerto.totais.sobra)}
                    <span className="ml-2 text-base font-semibold">peças</span>
                  </p>
                  <p className="mt-1 text-sm tabular-nums">
                    {reais(resumo.valor.retorno + resumo.valor.venda + resumo.valor.perda)} a preço
                    de venda
                  </p>
                </div>
                <div className="rounded-2xl border-2 border-info/40 bg-info-subtle p-4 text-info-strong">
                  <p className="text-sm font-semibold">Está com ele, e o ERP não sabe</p>
                  <p className="mt-1 text-4xl font-extrabold tabular-nums">
                    {fmt(acerto.totais.falta)}
                    <span className="ml-2 text-base font-semibold">peças</span>
                  </p>
                  <p className="mt-1 text-sm">remessa sem nota ou erro de contagem</p>
                </div>
              </div>
            </div>
          ) : etapa === 1 ? (
            <div className="space-y-4">
              <p className="text-base">
                Estas peças estão no ERP como se estivessem com <strong>{mala.nome}</strong>, mas
                não foram contadas. Para cada uma, diga o que aconteceu. Na dúvida, deixe{' '}
                <strong>Voltou</strong> e confirme com o representante.
              </p>
              {acerto.sobra.length === 0 ? (
                <Vazio texto="Nenhuma peça sobrando no ERP. Nada a devolver." />
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted p-3">
                    <span className="text-sm font-semibold">Marcar todas como:</span>
                    {DESTINOS.map((d) => (
                      <Button key={d} variant="outline" onClick={() => marcarTodas(d)}>
                        {ROTULO_DESTINO[d]}
                      </Button>
                    ))}
                  </div>
                  <ul className="divide-y rounded-xl border">
                    {acerto.sobra.slice(0, mostrarSobra).map((l) => (
                      <LinhaSobra
                        key={l.codigo_auxiliar}
                        linha={l}
                        destino={destinoDe(l.codigo_auxiliar)}
                        onEscolher={(d) => escolher(l.codigo_auxiliar, d)}
                      />
                    ))}
                  </ul>
                  <MostrarMais
                    vistos={Math.min(mostrarSobra, acerto.sobra.length)}
                    total={acerto.sobra.length}
                    onMais={() => setMostrarSobra((n) => n + POR_PAGINA * 5)}
                  />
                </>
              )}
            </div>
          ) : etapa === 2 ? (
            <div className="space-y-4">
              <p className="text-base">
                Estas peças foram contadas com <strong>{mala.nome}</strong>, mas o ERP não sabe que
                estão com ele. Não há o que devolver: falta a nota de remessa, ou a contagem errou.
              </p>
              <Aviso tom="info">
                Um retorno feito depois da contagem também aparece aqui, porque a busca de notas
                ainda não traz retorno. Se a peça voltou com nota, ignore a linha.
              </Aviso>
              {acerto.falta.length === 0 ? (
                <Vazio texto="Tudo o que foi contado está no ERP." />
              ) : (
                <>
                  <ul className="divide-y rounded-xl border">
                    {acerto.falta.slice(0, mostrarFalta).map((l) => (
                      <li
                        key={l.codigo_auxiliar}
                        className="flex items-center justify-between gap-3 px-4 py-3"
                      >
                        <Produto linha={l} />
                        <span className="shrink-0 text-right">
                          <span className="block text-2xl font-extrabold tabular-nums text-info-strong">
                            {fmt(-l.diferenca)}
                          </span>
                          <span className="text-xs text-muted-foreground">sem nota</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <MostrarMais
                    vistos={Math.min(mostrarFalta, acerto.falta.length)}
                    total={acerto.falta.length}
                    onMais={() => setMostrarFalta((n) => n + POR_PAGINA * 5)}
                  />
                </>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-3">
                {DESTINOS.map((d) => (
                  <div key={d} className="rounded-2xl border-2 p-4">
                    <p className="text-sm font-semibold text-muted-foreground">
                      {ROTULO_DESTINO[d]}
                    </p>
                    <p className="text-4xl font-extrabold tabular-nums">
                      {fmt(resumo.pecas[d])}
                      <span className="ml-2 text-base font-semibold text-muted-foreground">
                        peças
                      </span>
                    </p>
                    <p className="text-sm tabular-nums">{reais(resumo.valor[d])}</p>
                    <p className="mt-2 border-t pt-2 text-sm font-semibold">{NOTA_DO_DESTINO[d]}</p>
                  </div>
                ))}
              </div>
              {acerto.totais.falta > 0 && (
                <Aviso tom="info">
                  Mais {fmt(acerto.totais.falta)} peças com ele que o ERP não sabe — ficam numa aba
                  à parte da planilha, para conferir.
                </Aviso>
              )}

              <div className="space-y-2">
                <p className="font-semibold">Arquivos para o Ciclone</p>
                {pedidos.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Nada vira nota: nenhuma peça marcada como Voltou ou Vendeu.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {pedidos.map((p) => {
                      const chave = `${p.destino}:${p.empresa}`;
                      const feito = baixados.has(chave);
                      const loja =
                        LOJAS.find((l) => l.codigo === p.empresa)?.nome ?? `Loja ${p.empresa}`;
                      return (
                        <li
                          key={chave}
                          className="flex flex-col gap-2 rounded-xl border-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <span>
                            <span className="block font-semibold">
                              {NOTA_DO_DESTINO[p.destino]} · {loja}
                            </span>
                            <span className="text-sm text-muted-foreground tabular-nums">
                              {fmt(p.pecas)} peças em {fmt(p.itens.length)} produtos
                            </span>
                          </span>
                          <Button
                            variant={feito ? 'outline' : 'default'}
                            onClick={() => baixarXml(p)}
                          >
                            {feito ? (
                              <Check className="mr-2 h-4 w-4" />
                            ) : (
                              <Download className="mr-2 h-4 w-4" />
                            )}
                            {feito ? 'Baixado · baixar de novo' : 'Baixar XML'}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {pedidos.length > 1 && (
                  <p className="text-xs text-muted-foreground">
                    Um arquivo por loja: a mala está nas duas no ERP, e cada peça volta para a loja
                    onde o ERP a enxerga.
                  </p>
                )}
              </div>

              <Button variant="outline" className="w-full" onClick={baixar}>
                <Download className="mr-2 h-4 w-4" />
                Baixar planilha do acerto (para conferir)
              </Button>

              <div className="rounded-2xl bg-muted p-4">
                <p className="font-semibold">Depois de baixar</p>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
                  <li>Confira com o representante as peças marcadas como Vendeu ou Sumiu.</li>
                  <li>Importe cada XML no Ciclone. A observação do pedido diz qual nota emitir.</li>
                  <li>As peças marcadas como Sumiu estão só na planilha: baixa ou cobrança.</li>
                  <li>
                    Quando as notas entrarem, clique em Atualizar na Central: esta etapa fica verde.
                  </li>
                </ol>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t p-4">
          <Button
            variant="outline"
            onClick={() => (etapa === 0 ? onFechar() : setEtapa((e) => e - 1))}
          >
            {etapa === 0 ? (
              'Fechar'
            ) : (
              <>
                <ArrowLeft className="mr-2 h-4 w-4" />
                Voltar
              </>
            )}
          </Button>
          <span className="text-sm text-muted-foreground tabular-nums">
            Etapa {etapa + 1} de {ETAPAS.length}
          </span>
          {etapa < ETAPAS.length - 1 ? (
            <Button onClick={() => setEtapa((e) => e + 1)} disabled={!acerto}>
              Continuar
              <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          ) : (
            <Button variant="outline" onClick={onFechar}>
              Concluir
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Etapas({ atual }: { atual: number }) {
  return (
    <ol className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Etapas">
      {ETAPAS.map((nome, i) => {
        const feita = i < atual;
        const agora = i === atual;
        return (
          <li
            key={nome}
            aria-current={agora ? 'step' : undefined}
            className={`flex items-center gap-2 text-sm ${
              agora ? 'font-semibold text-foreground' : 'text-muted-foreground'
            }`}
          >
            <span
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${
                agora
                  ? 'bg-primary text-primary-foreground'
                  : feita
                    ? 'bg-success text-success-foreground'
                    : 'bg-muted text-muted-foreground'
              }`}
            >
              {feita ? <Check className="h-4 w-4" /> : i + 1}
            </span>
            {nome}
          </li>
        );
      })}
    </ol>
  );
}

function Caixa({ rotulo, valor, destaque }: { rotulo: string; valor: number; destaque?: boolean }) {
  return (
    <div
      className={`rounded-xl p-3 text-center ${
        destaque ? 'bg-primary text-primary-foreground' : 'bg-muted'
      }`}
    >
      <p className={`text-xs font-semibold ${destaque ? '' : 'text-muted-foreground'}`}>{rotulo}</p>
      <p className="text-2xl font-extrabold tabular-nums">{fmt(valor)}</p>
    </div>
  );
}

function Sinal({ children }: { children: string }) {
  return (
    <span className="text-center text-2xl font-bold text-muted-foreground" aria-hidden="true">
      {children}
    </span>
  );
}

function Aviso({ tom, children }: { tom: 'alerta' | 'info'; children: ReactNode }) {
  const cor =
    tom === 'alerta' ? 'bg-warning-subtle text-warning-strong' : 'bg-info-subtle text-info-strong';
  const Icone = tom === 'alerta' ? AlertTriangle : Info;
  return (
    <p className={`flex items-start gap-2 rounded-xl p-3 text-sm ${cor}`}>
      <Icone className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

function Vazio({ texto }: { texto: string }) {
  return (
    <p className="flex items-center gap-2 rounded-xl bg-success-subtle p-4 font-semibold text-success-strong">
      <Check className="h-5 w-5" />
      {texto}
    </p>
  );
}

function Produto({ linha: l }: { linha: LinhaAcerto }) {
  return (
    <span className="min-w-0">
      <span className="block font-semibold">{l.codigo_auxiliar}</span>
      <span className="block truncate text-sm text-muted-foreground">
        {l.nome_produto}
        {l.cor ? ` · ${l.cor}` : ''}
      </span>
      <span className="block text-xs text-muted-foreground tabular-nums">
        ERP {fmt(l.erp)} · deveria ter {fmt(l.esperado)}
      </span>
    </span>
  );
}

function LinhaSobra({
  linha: l,
  destino,
  onEscolher,
}: {
  linha: LinhaAcerto;
  destino: DestinoPeca;
  onEscolher: (d: DestinoPeca) => void;
}) {
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <span className="flex min-w-0 items-center gap-4">
        <span className="w-12 shrink-0 text-center text-2xl font-extrabold tabular-nums text-destructive-strong">
          {fmt(l.diferenca)}
        </span>
        <Produto linha={l} />
      </span>
      <span
        role="group"
        aria-label={`O que aconteceu com ${l.codigo_auxiliar}`}
        className="flex shrink-0 gap-1.5"
      >
        {DESTINOS.map((d) => (
          <Button
            key={d}
            variant={destino === d ? 'default' : 'outline'}
            aria-pressed={destino === d}
            onClick={() => onEscolher(d)}
            className="min-w-[5.5rem]"
          >
            {ROTULO_DESTINO[d]}
          </Button>
        ))}
      </span>
    </li>
  );
}

function MostrarMais({
  vistos,
  total,
  onMais,
}: {
  vistos: number;
  total: number;
  onMais: () => void;
}) {
  if (vistos >= total) return null;
  return (
    <div className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
      <span className="tabular-nums">
        Mostrando {fmt(vistos)} de {fmt(total)} produtos. A planilha leva todos.
      </span>
      <Button variant="outline" onClick={onMais}>
        Mostrar mais
      </Button>
    </div>
  );
}
