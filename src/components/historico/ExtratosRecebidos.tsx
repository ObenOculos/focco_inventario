import { useState } from 'react';
import { FileText, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useExtratosMalaQuery, type ExtratoEnviado } from '@/hooks/useExtratosMala';
import { imprimirRelatorio } from '@/lib/imprimir';

/**
 * Os extratos da mala que o gerente enviou (ponto 4 do Fábio, 22/12/2026): o vendedor abre,
 * confere com quanto começou, o que recebeu, o que saiu e com quanto deveria terminar.
 *
 * Abre NA TELA, não só em PDF: o vendedor usa celular e é leigo; uma janela de impressão no
 * celular é mais um passo para se perder. O PDF fica num botão para quem quiser guardar.
 *
 * Sem extrato (ou tabela ainda não criada no banco), o quadro não aparece: o Histórico segue
 * como era.
 */

const dia = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const celula = (v: string | number) => (typeof v === 'number' ? v.toLocaleString('pt-BR') : v);

export function ExtratosRecebidos({ codigoVendedor }: { codigoVendedor: string | null }) {
  const q = useExtratosMalaQuery(codigoVendedor);
  const [aberto, setAberto] = useState<ExtratoEnviado | null>(null);

  if (!codigoVendedor || !q.data || q.data.length === 0) return null;

  return (
    <section aria-labelledby="extratos" className="space-y-3">
      <h2 id="extratos" className="text-lg font-bold">
        Extratos da mala
      </h2>
      <div className="space-y-2">
        {q.data.map((e, i) => (
          <Card key={e.id}>
            <CardContent className="flex items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="font-semibold">
                  {dia(e.de)} a {dia(e.ate)}
                  {i === 0 && (
                    <span className="ml-2 rounded-lg bg-info-subtle px-2 py-0.5 text-xs font-medium text-info-strong">
                      Mais recente
                    </span>
                  )}
                </p>
                <p className="text-sm text-muted-foreground tabular-nums">
                  Enviado em {dia(e.created_at)}
                </p>
              </div>
              <Button variant="outline" onClick={() => setAberto(e)}>
                <FileText className="mr-2 h-4 w-4" />
                Abrir
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={aberto !== null} onOpenChange={(v) => !v && setAberto(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          {aberto && (
            <>
              <DialogHeader>
                <DialogTitle>{aberto.conteudo.titulo}</DialogTitle>
                {aberto.conteudo.subtitulo && (
                  <DialogDescription>{aberto.conteudo.subtitulo}</DialogDescription>
                )}
              </DialogHeader>
              <div className="space-y-5">
                {aberto.conteudo.secoes.map((s, i) => {
                  const num = new Set(s.numericas ?? []);
                  const alinhar = (c: number) => (num.has(c) ? 'text-right tabular-nums' : '');
                  return (
                    <div key={i} className="space-y-1.5">
                      {s.titulo && <h3 className="font-semibold">{s.titulo}</h3>}
                      {s.nota && <p className="text-sm text-muted-foreground">{s.nota}</p>}
                      {s.linhas.length > 0 && (
                        <div className="overflow-x-auto rounded-xl border border-border/80">
                          <table className="w-full text-sm">
                            <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                              <tr>
                                {s.colunas.map((c, j) => (
                                  <th
                                    key={j}
                                    className={`px-3 py-2 font-semibold ${alinhar(j) || 'text-left'}`}
                                  >
                                    {c}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {s.linhas.map((l, j) => (
                                <tr key={j} className="border-t border-border/60">
                                  {l.map((v, k) => (
                                    <td key={k} className={`px-3 py-2 ${alinhar(k)}`}>
                                      {celula(v)}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                            {s.total && (
                              <tfoot className="border-t bg-muted/40 font-bold">
                                <tr>
                                  {s.total.map((v, k) => (
                                    <td key={k} className={`px-3 py-2 ${alinhar(k)}`}>
                                      {celula(v)}
                                    </td>
                                  ))}
                                </tr>
                              </tfoot>
                            )}
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
                {aberto.conteudo.rodape?.map((r, i) => (
                  <p key={i} className="text-xs text-muted-foreground">
                    {r}
                  </p>
                ))}
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    if (!imprimirRelatorio(aberto.conteudo))
                      toast.error('O navegador bloqueou a janela. Libere pop-ups para este site.');
                  }}
                >
                  <Printer className="mr-2 h-4 w-4" />
                  Salvar em PDF
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
