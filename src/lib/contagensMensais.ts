/**
 * Total das contagens mês a mês — o "balanço do mês" que o Fábio pediu no topo da tela de
 * contagens (2026-12-04).
 *
 * Duas regras, cada uma evitando um número inflado:
 *
 *  - **Só contagem aprovada.** A não aprovada ainda pode ser corrigida ou devolvida; é a
 *    aprovação que fecha o balanço (mesma regra da Central).
 *  - **Uma contagem por mala por mês — a última.** Recontar no mesmo mês é refazer a
 *    mesma foto, não ter o dobro de peças. Somar as duas dobrava a mala no gráfico.
 */

export interface ContagemDoMes {
  id: string;
  codigo_vendedor: string;
  data_inventario: string;
  status: string;
  total_unidades: number;
  valor_total: number;
}

export interface TotalDoMes {
  /** `AAAA-MM` */
  mes: string;
  unidades: number;
  valor: number;
  malas: number;
}

export function totaisMesAMes(
  contagens: ContagemDoMes[],
  vendedor: string | null,
  meses = 12,
  hoje: Date = new Date()
): TotalDoMes[] {
  const ultimaPorMalaMes = new Map<string, ContagemDoMes>();
  for (const c of contagens) {
    if (c.status !== 'aprovado') continue;
    if (vendedor && c.codigo_vendedor !== vendedor) continue;
    const chave = `${c.data_inventario.slice(0, 7)}|${c.codigo_vendedor}`;
    const atual = ultimaPorMalaMes.get(chave);
    if (!atual || c.data_inventario > atual.data_inventario) ultimaPorMalaMes.set(chave, c);
  }

  // Os N meses até o atual, inclusive os vazios: mês sem contagem é informação ("ninguém
  // fechou balanço em julho"), e pular a barra esconderia justamente isso.
  const serie: TotalDoMes[] = [];
  for (let i = meses - 1; i >= 0; i--) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
    const mes = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    serie.push({ mes, unidades: 0, valor: 0, malas: 0 });
  }
  const porMes = new Map(serie.map((t) => [t.mes, t]));
  for (const [chave, c] of ultimaPorMalaMes) {
    const t = porMes.get(chave.split('|')[0]);
    if (!t) continue;
    t.unidades += c.total_unidades;
    t.valor += c.valor_total;
    t.malas += 1;
  }
  return serie;
}
