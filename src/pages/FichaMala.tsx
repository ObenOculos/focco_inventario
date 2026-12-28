/**
 * A mala de um representante — tudo o que o gerente faz com ela, numa página.
 *
 * Três passos no topo, na ordem do mês: Contar → Conferir e aprovar → Repor. Os dois
 * últimos são também as abas: clicar no passo mostra o trabalho dele logo abaixo. O passo
 * da vez ganha o selo "Agora", e a página já abre nele.
 *
 * Substitui o caminho antigo, que tinha uma porta por etapa (painel lateral da Central,
 * Conferência, Comparar Inventários, janela de Reposição). Para quem usa pouco sistema,
 * "clico na pessoa e vejo tudo dela" é o que dá para aprender sem treinamento.
 */
import { useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { differenceInCalendarDays, format } from 'date-fns';
import { ArrowLeft, Check, MessageCircle, PackageSearch } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { PageLoader } from '@/components/PageLoader';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { XmlPorReposicaoTab } from '@/components/XmlPorReposicaoTab';
import { ConferirContagem } from '@/components/mala/ConferirContagem';
import { useInventariosOpcoesQuery } from '@/hooks/useCompararInventariosQuery';
import { ehRecorteXml } from '@/lib/xmlConferencia';
import { useVendedoresQuery } from '@/hooks/useVendedoresQuery';
import { DIAS_ATENCAO, DIAS_VENCIDA, linkPedirContagem } from '@/lib/centralEstoque';

type Aba = 'conferir' | 'repor';
type Estado = 'feito' | 'agora' | 'depois';

const dia = (iso: string) => format(new Date(iso), 'dd/MM');

export default function FichaMala() {
  const { codigo = '' } = useParams<{ codigo: string }>();
  const [searchParams, setSearchParams] = useSearchParams();

  const { data: opcoes = [], isLoading: carregandoOpcoes } = useInventariosOpcoesQuery();
  const { data: vendedores } = useVendedoresQuery();

  /** Contagens deste representante, a mais recente primeiro (a consulta já vem assim). */
  const contagens = useMemo(
    () => opcoes.filter((o) => o.codigo_vendedor === codigo),
    [opcoes, codigo]
  );
  const vendedor = vendedores?.find((v) => v.codigo_vendedor === codigo) ?? null;
  const nome = vendedor?.nome ?? contagens[0]?.nome_vendedor ?? `Vendedor ${codigo}`;
  const whatsapp = vendedor ? linkPedirContagem(vendedor.telefone, vendedor.nome) : null;

  const ultima = contagens[0] ?? null;
  const aguardando =
    contagens.find((c) => c.status === 'pendente' || c.status === 'revisao') ?? null;
  const aprovada = contagens.find((c) => c.status === 'aprovado') ?? null;
  const dias = ultima
    ? differenceInCalendarDays(new Date(), new Date(ultima.data_inventario))
    : null;

  // ── Os três passos ──────────────────────────────────────────────────────────
  const contarFeito = !!aguardando || (dias !== null && dias <= DIAS_VENCIDA);
  const conferirFeito = !aguardando && !!aprovada;
  const estado = (feito: boolean, anterioresFeitos: boolean): Estado =>
    feito ? 'feito' : anterioresFeitos ? 'agora' : 'depois';
  const passos = {
    contar: estado(contarFeito, true),
    conferir: estado(conferirFeito, contarFeito),
    // Repor não "termina": todo mês tem venda nova. Fica "agora" quando o resto está em dia.
    repor: estado(false, contarFeito && conferirFeito),
  };

  const abaPedida = searchParams.get('aba');
  const aba: Aba =
    abaPedida === 'repor' || abaPedida === 'conferir'
      ? abaPedida
      : passos.repor === 'agora'
        ? 'repor'
        : 'conferir';
  const irPara = (nova: Aba, inventario?: string) => {
    const p = new URLSearchParams(searchParams);
    p.set('aba', nova);
    if (inventario) p.set('inventario', inventario);
    p.delete('xml');
    setSearchParams(p, { replace: true });
  };

  const pedida = searchParams.get('inventario');
  /** `?xml=falta`: vindo de Contagens, já abre o diálogo do XML neste recorte. */
  const xmlPedido = searchParams.get('xml');

  if (carregandoOpcoes) return <PageLoader />;

  const textoContar = aguardando
    ? `Contou em ${dia(aguardando.data_inventario)}`
    : dias === null
      ? 'Ainda não contou a mala no app'
      : dias === 0
        ? 'Contou hoje'
        : `Contou há ${dias} ${dias === 1 ? 'dia' : 'dias'}`;
  const contagemVelha = !aguardando && dias !== null && dias > DIAS_ATENCAO;

  return (
    <AppLayout>
      <div className="space-y-6">
        <div>
          <Button variant="ghost" size="sm" asChild className="-ml-2">
            <Link to="/central?empresa=focco&aba=malas">
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              Visão geral
            </Link>
          </Button>
        </div>

        <PageHeader title={nome} description="Conferir a contagem e repor a mala." />

        {/* Os passos do mês. O 2 e o 3 são também as abas. */}
        <nav aria-label="Passos da mala" className="grid gap-2.5 md:grid-cols-3">
          <Passo
            numero={1}
            titulo="Contar"
            texto={textoContar}
            estado={passos.contar}
            atencao={contagemVelha || dias === null}
          >
            {!aguardando &&
              (whatsapp ? (
                <Button
                  variant={passos.contar === 'agora' ? 'default' : 'outline'}
                  size="sm"
                  asChild
                >
                  <a href={whatsapp} target="_blank" rel="noreferrer">
                    <MessageCircle className="mr-1.5 h-4 w-4" />
                    Pedir contagem
                  </a>
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">Sem telefone cadastrado</span>
              ))}
          </Passo>
          <Passo
            numero={2}
            titulo="Conferir e aprovar"
            texto={
              aguardando
                ? aguardando.status === 'revisao'
                  ? `Devolvida para recontar (${dia(aguardando.data_inventario)})`
                  : `Contagem de ${dia(aguardando.data_inventario)} esperando você`
                : aprovada
                  ? `Aprovada a de ${dia(aprovada.data_inventario)}`
                  : 'Nada para conferir ainda'
            }
            estado={passos.conferir}
            selecionado={aba === 'conferir'}
            onClick={() => irPara('conferir')}
          />
          <Passo
            numero={3}
            titulo="Repor"
            texto={
              aprovada ? 'Monte o pedido pela venda do mês' : 'Precisa de uma contagem aprovada'
            }
            estado={passos.repor}
            selecionado={aba === 'repor'}
            onClick={() => irPara('repor')}
          />
        </nav>

        {contagens.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
              <PackageSearch className="h-11 w-11 text-muted-foreground/50" />
              <p className="text-sm text-muted-foreground">
                {nome} ainda não contou a mala. Peça a contagem no passo 1.
              </p>
            </CardContent>
          </Card>
        ) : aba === 'conferir' ? (
          <ConferirContagem
            // Outra mala, outra conta: sem a chave, "somar vendas de" vazaria de uma para a outra.
            key={codigo}
            codigo={codigo}
            nome={nome}
            telefone={vendedor?.telefone ?? null}
            contagens={contagens}
            inventarioInicial={pedida}
            xmlInicial={ehRecorteXml(xmlPedido) ? xmlPedido : null}
            onAprovada={() => irPara('repor')}
            onContagem={(id) => id !== pedida && irPara('conferir', id)}
          />
        ) : aprovada ? (
          <>
            {aguardando && (
              <Alert variant="warning">
                <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                  <span>
                    Há uma contagem nova de {dia(aguardando.data_inventario)} esperando aprovação. O
                    pedido abaixo usa a última aprovada, de {dia(aprovada.data_inventario)}.
                  </span>
                  <Button variant="outline" size="sm" onClick={() => irPara('conferir')}>
                    Conferir a nova
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            {/* `key`: trocar a contagem aprovada recomeça o pedido do zero. */}
            <XmlPorReposicaoTab key={aprovada.id} inventarioInicial={aprovada.id} />
          </>
        ) : (
          <Alert variant="info">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
              <span>Para repor, primeiro aprove uma contagem: ela é o que a mala tem hoje.</span>
              <Button variant="outline" size="sm" onClick={() => irPara('conferir')}>
                Conferir e aprovar
              </Button>
            </AlertDescription>
          </Alert>
        )}
      </div>
    </AppLayout>
  );
}

function Passo({
  numero,
  titulo,
  texto,
  estado,
  atencao,
  selecionado,
  onClick,
  children,
}: {
  numero: number;
  titulo: string;
  texto: string;
  estado: Estado;
  atencao?: boolean;
  /** Passo que é aba: está à mostra embaixo. */
  selecionado?: boolean;
  onClick?: () => void;
  children?: React.ReactNode;
}) {
  const agora = estado === 'agora';
  const conteudo = (
    <>
      <span
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
          estado === 'feito'
            ? atencao
              ? 'bg-warning text-warning-foreground'
              : 'bg-success text-success-foreground'
            : agora
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted text-muted-foreground'
        }`}
        aria-hidden="true"
      >
        {estado === 'feito' ? <Check className="h-4 w-4" /> : numero}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 font-semibold leading-tight">
          {titulo}
          {agora && (
            <span className="rounded-md bg-primary px-1.5 py-0.5 text-2xs font-bold uppercase text-primary-foreground">
              Agora
            </span>
          )}
          <span className="sr-only">
            {estado === 'feito' ? ' (feito)' : agora ? '' : ' (depois)'}
          </span>
        </span>
        <span
          className={`mt-0.5 block text-xs ${atencao ? 'text-warning-strong' : 'text-muted-foreground'}`}
        >
          {texto}
        </span>
      </span>
    </>
  );

  const moldura = `flex items-center gap-3 rounded-2xl border bg-card p-3.5 text-left ${
    selecionado ? 'border-2 border-primary bg-primary/5' : 'border-border/80'
  }`;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={selecionado}
        className={`${moldura} transition-colors hover:border-primary/50`}
      >
        {conteudo}
      </button>
    );
  }
  return (
    <div className={moldura}>
      {conteudo}
      {children && <span className="shrink-0">{children}</span>}
    </div>
  );
}
