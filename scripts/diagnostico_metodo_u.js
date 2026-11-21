/**
 * Relatório dos Métodos U finalizados em public.shadow_lab.
 *
 *   node --env-file=.env scripts/diagnostico_metodo_u.js
 */

import { supabase } from '../lib/supabase.js';

const STAKE = 4;
const PAGINA = 1000;

function numero(valor) {
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

function entradaDe(linha) {
  const bruto = linha?.entrada;
  if (bruto && typeof bruto === 'object') return bruto;
  if (typeof bruto === 'string') {
    try { return JSON.parse(bruto); } catch { return {}; }
  }
  return {};
}

function normalizar(linha) {
  const entrada = entradaDe(linha);
  const status = String(entrada.status || linha.status || '').trim().toLowerCase();
  const xg = numero(entrada.xg ?? linha.xg);
  const noAlvo = numero(entrada.noAlvo ?? linha.noAlvo ?? linha.no_alvo);
  const minuto = numero(entrada.minuto ?? linha.minuto);
  const placar = String(entrada.placar || linha.placar || '').trim().toLowerCase().replace(/\s+/g, '');
  const lucroSalvo = numero(entrada.lucro ?? linha.lucro);
  const lucro = lucroSalvo != null ? lucroSalvo : (status === 'green' ? 0.48 : status === 'red' ? -4 : null);
  return {
    id: String(entrada.id || linha.id || ''),
    liga: String(entrada.liga || linha.liga || 'Sem liga').trim() || 'Sem liga',
    status,
    xg,
    noAlvo,
    minuto,
    placar: placar.replace('-', 'x').replace(':', 'x'),
    lucro: lucro == null ? 0 : lucro,
    green: status === 'green'
  };
}

async function lerSentinela() {
  const { data, error } = await supabase
    .from('apostas')
    .select('metricas_resumo')
    .eq('mercado', '__shadow_lab__')
    .limit(1);
  if (error) throw new Error(error.message);
  const bruto = data?.[0]?.metricas_resumo;
  const pacote = typeof bruto === 'string' ? JSON.parse(bruto) : bruto;
  const entradas = Array.isArray(pacote?.entradas) ? pacote.entradas : [];
  return entradas.filter((item) => item?.metodo === 'U');
}

async function lerFinalizados() {
  const linhas = [];
  let inicio = 0;
  while (true) {
    const { data, error } = await supabase
      .from('shadow_lab')
      .select('*')
      .eq('metodo', 'U')
      .in('status', ['green', 'red'])
      .order('id', { ascending: true })
      .range(inicio, inicio + PAGINA - 1);
    if (error) throw new Error(error.message);
    const pagina = Array.isArray(data) ? data : [];
    linhas.push(...pagina);
    if (pagina.length < PAGINA) break;
    inicio += PAGINA;
  }
  return linhas.map(normalizar).filter((item) => item.green || item.status === 'red');
}

function resumo(jogos) {
  const total = jogos.length;
  const greens = jogos.filter((jogo) => jogo.green).length;
  const reds = total - greens;
  const lucro = jogos.reduce((soma, jogo) => soma + jogo.lucro, 0);
  const apostado = total * STAKE;
  return {
    total,
    greens,
    reds,
    taxa: total ? (greens / total) * 100 : 0,
    lucro,
    roi: apostado ? (lucro / apostado) * 100 : 0
  };
}

function dinheiro(valor) {
  const n = Number(valor) || 0;
  const sinal = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sinal}US$ ${Math.abs(n).toFixed(2).replace('.', ',')}`;
}

function percentual(valor) {
  return `${(Number(valor) || 0).toFixed(1).replace('.', ',')}%`;
}

function imprimirBloco(titulo, jogos, comRoi) {
  const item = resumo(jogos);
  console.log(`\n${titulo}`);
  console.log(`  Entradas: ${item.total}`);
  console.log(`  Greens: ${item.greens}`);
  console.log(`  Reds: ${item.reds}`);
  console.log(`  Taxa de acerto: ${percentual(item.taxa)}`);
  console.log(`  Lucro virtual: ${dinheiro(item.lucro)}`);
  if (comRoi) console.log(`  ROI: ${percentual(item.roi)}`);
}

function imprimirGrupo(rotulo, jogos) {
  const item = resumo(jogos);
  console.log(`  ${rotulo}: ${item.total} entradas | ${item.greens} greens | ${item.reds} reds | acerto ${percentual(item.taxa)} | lucro ${dinheiro(item.lucro)}`);
}

function ranking(jogos, campo) {
  const mapa = new Map();
  for (const jogo of jogos) {
    const atual = mapa.get(jogo.liga) || { liga: jogo.liga, greens: 0, reds: 0 };
    if (jogo.green) atual.greens += 1;
    else atual.reds += 1;
    mapa.set(jogo.liga, atual);
  }
  return [...mapa.values()]
    .sort((a, b) => b[campo] - a[campo] || b.greens + b.reds - (a.greens + a.reds) || a.liga.localeCompare(b.liga))
    .slice(0, 5);
}

function imprimirRanking(titulo, lista, campo) {
  console.log(`\n${titulo}`);
  if (!lista.length || lista.every((item) => item[campo] === 0)) {
    console.log('  Nenhuma liga com esse resultado.');
    return;
  }
  lista.forEach((item, indice) => {
    const total = item.greens + item.reds;
    const taxa = total ? (item.greens / total) * 100 : 0;
    console.log(`  ${indice + 1}. ${item.liga} | ${item.reds} reds | ${item.greens} greens | ${total} entradas | acerto ${percentual(taxa)}`);
  });
}

let origem = 'public.shadow_lab';
let jogos = await lerFinalizados();
if (!jogos.length) {
  origem = 'apostas.__shadow_lab__ (shadow_lab sem linhas finalizadas de U)';
  jogos = (await lerSentinela()).map(normalizar).filter((item) => item.green || item.status === 'red');
}
const geral = resumo(jogos);
const semEstatistica = jogos.filter((jogo) => jogo.xg === 0 && jogo.noAlvo === 0);
const comTelemetria = jogos.filter((jogo) => (jogo.xg != null && jogo.xg > 0) || (jogo.noAlvo != null && jogo.noAlvo > 0));
const fora = jogos.length - semEstatistica.length - comTelemetria.length;

console.log('Diagnóstico Método U');
console.log(`Origem: ${origem}`);
console.log(`Registros finalizados lidos: ${jogos.length}`);
imprimirBloco('1. Visão geral', jogos, true);

console.log('\n2. Quebra por telemetria');
imprimirGrupo('Grupo 1 — sem estatística (xG = 0 e no alvo = 0)', semEstatistica);
imprimirGrupo('Grupo 2 — telemetria ativa (xG > 0 ou no alvo > 0)', comTelemetria);
if (fora) console.log(`  Fora dos dois grupos: ${fora}`);

console.log('\n3. Quebra por placar na entrada');
for (const placar of ['0x0', '1x0', '0x1']) {
  imprimirGrupo(placar, jogos.filter((jogo) => jogo.placar === placar));
}
const outrosPlacares = jogos.filter((jogo) => !['0x0', '1x0', '0x1'].includes(jogo.placar));
if (outrosPlacares.length) imprimirGrupo('Outros placares', outrosPlacares);

console.log('\n4. Quebra por minuto de entrada');
for (const minuto of [34, 35, 36]) {
  imprimirGrupo(`${minuto}'`, jogos.filter((jogo) => jogo.minuto === minuto));
}
const outrosMinutos = jogos.filter((jogo) => ![34, 35, 36].includes(jogo.minuto));
if (outrosMinutos.length) imprimirGrupo('Outros minutos', outrosMinutos);

imprimirRanking('5. Top 5 ligas com mais reds', ranking(jogos, 'reds'), 'reds');
imprimirRanking('5. Top 5 ligas com mais greens', ranking(jogos, 'greens'), 'greens');

console.log(`\nConferência: ${geral.greens} greens + ${geral.reds} reds = ${geral.total}. Lucro ${dinheiro(geral.lucro)}. ROI ${percentual(geral.roi)}.`);
