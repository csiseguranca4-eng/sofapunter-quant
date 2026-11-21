/**
 * Varre match_timeline no Supabase, do mais recente para o mais antigo,
 * em páginas de 200 registros (.range), até o Cenário A fechar 100 jogos
 * ou acabarem os registros.
 *
 *   node --env-file=.env scripts/backtest_under_ht.js
 *   node --env-file=.env scripts/backtest_under_ht.js --self-test
 */

import { supabase } from '../lib/supabase.js';

const TABELA = 'match_timeline';
const TAMANHO_LOTE = 200;
const META_CENARIO_A = 100;
const STAKE = 4;
const LUCRO_GREEN = 0.48;
const LUCRO_RED = -4;

function numero(valor) {
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

function placarDe(linha) {
  if (!linha || typeof linha !== 'object') return null;
  const texto = String(linha.placar || linha.score || linha.placar_final || '');
  const casado = texto.match(/(\d+)\s*[-xX:]\s*(\d+)/);
  if (casado) return { casa: Number(casado[1]), fora: Number(casado[2]) };
  const casa = numero(linha.gols_casa ?? linha.golsCasa ?? linha.home_goals ?? linha.goals_home);
  const fora = numero(linha.gols_fora ?? linha.golsFora ?? linha.away_goals ?? linha.goals_away);
  if (casa == null || fora == null) return null;
  return { casa, fora };
}

function metricasDe(linha) {
  const bruto = linha?.metricas_resumo;
  if (bruto && typeof bruto === 'object') return bruto;
  if (typeof bruto === 'string') {
    try { return JSON.parse(bruto); } catch { return {}; }
  }
  return {};
}

function xgDe(linha) {
  const metricas = metricasDe(linha);
  return numero(metricas.xg ?? metricas.xgTotal ?? metricas.xg_total ?? linha?.xg ?? linha?.xg_total);
}

function chutesDe(linha) {
  const metricas = metricasDe(linha);
  const direto = numero(metricas.chutes_alvo ?? metricas.chutesTotal ?? metricas.chutes_no_alvo ?? linha?.chutes_alvo);
  if (direto != null) return direto;
  const casa = numero(linha?.home_shots_on_target);
  const fora = numero(linha?.away_shots_on_target);
  if (casa == null && fora == null) return null;
  return (casa || 0) + (fora || 0);
}

function minutoDe(linha) {
  return numero(linha?.minute ?? linha?.minuto ?? linha?.minuto_atual);
}

function escolherEntrada(linhas) {
  const janela = linhas.filter((linha) => {
    const minuto = minutoDe(linha);
    return minuto != null && minuto >= 34 && minuto <= 36;
  });
  janela.sort((a, b) => Math.abs(minutoDe(a) - 35) - Math.abs(minutoDe(b) - 35) || minutoDe(a) - minutoDe(b));
  return janela[0] || null;
}

function escolherIntervalo(linhas) {
  const fechamento = linhas.filter((linha) => {
    const minuto = minutoDe(linha);
    return minuto != null && minuto >= 45;
  });
  fechamento.sort((a, b) => minutoDe(a) - minutoDe(b));
  return fechamento[0] || null;
}

export function avaliarPartida(linhas, liga = '') {
  const entrada = escolherEntrada(linhas);
  const intervalo = escolherIntervalo(linhas);
  if (!entrada || !intervalo) return null;
  const placarEntrada = placarDe(entrada);
  const placarIntervalo = placarDe(intervalo);
  const xg = xgDe(entrada);
  const chutes = chutesDe(entrada);
  if (!placarEntrada || !placarIntervalo || xg == null || chutes == null) return null;
  const golsEntrada = placarEntrada.casa + placarEntrada.fora;
  const golsIntervalo = placarIntervalo.casa + placarIntervalo.fora;
  const green = golsIntervalo <= golsEntrada;
  return {
    liga: String(liga || 'Sem liga').trim() || 'Sem liga',
    xg,
    chutes,
    placarEntrada: `${placarEntrada.casa}x${placarEntrada.fora}`,
    green,
    lucro: green ? LUCRO_GREEN : LUCRO_RED,
    cenarioA: xg <= 0.45 && chutes <= 2,
    cenarioB: xg <= 0.3 && chutes <= 1,
    cenarioC: placarEntrada.casa === 0 && placarEntrada.fora === 0 && xg <= 0.25 && chutes === 0
  };
}

export function resumoCenario(jogos) {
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

export function rankingLigas(jogos) {
  const mapa = new Map();
  for (const jogo of jogos) {
    const atual = mapa.get(jogo.liga) || [];
    atual.push(jogo);
    mapa.set(jogo.liga, atual);
  }
  return [...mapa.entries()]
    .map(([liga, lista]) => ({ liga, ...resumoCenario(lista) }))
    .sort((a, b) => b.taxa - a.taxa || b.roi - a.roi || b.total - a.total)
    .slice(0, 5);
}

function dinheiro(valor) {
  const n = Number(valor) || 0;
  const sinal = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sinal}US$ ${Math.abs(n).toFixed(2).replace('.', ',')}`;
}

function percentual(valor) {
  return `${(Number(valor) || 0).toFixed(1).replace('.', ',')}%`;
}

function imprimirCenario(titulo, jogos) {
  const resumo = resumoCenario(jogos);
  console.log(`\n${titulo}`);
  console.log(`  Total de jogos: ${resumo.total}`);
  console.log(`  Greens (sem gol até o HT): ${resumo.greens}`);
  console.log(`  Reds (saiu gol até o HT): ${resumo.reds}`);
  console.log(`  Taxa de acerto: ${percentual(resumo.taxa)}`);
  console.log(`  Lucro líquido (stake US$ 4,00): ${dinheiro(resumo.lucro)}`);
  console.log(`  ROI: ${percentual(resumo.roi)}`);
}

function imprimirRanking(jogos) {
  const ranking = rankingLigas(jogos);
  console.log('\nTop 5 ligas do Cenário A (taxa de acerto, depois ROI)');
  if (!ranking.length) {
    console.log('  Sem ligas na amostra.');
    return;
  }
  ranking.forEach((liga, indice) => {
    console.log(`  ${indice + 1}. ${liga.liga} | ${liga.total} jogos | acerto ${percentual(liga.taxa)} | ROI ${percentual(liga.roi)} | lucro ${dinheiro(liga.lucro)}`);
  });
}

async function lerPagina(inicio) {
  const fim = inicio + TAMANHO_LOTE - 1;
  const { data, error } = await supabase
    .from(TABELA)
    .select('*')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(inicio, fim);
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? data : [];
}

async function lerMinutos(ids) {
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from(TABELA)
    .select('*')
    .in('fixture_id', ids)
    .gte('minute', 34)
    .order('minute', { ascending: true });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? data : [];
}

async function lerLigas(ids) {
  const mapa = new Map();
  if (!ids.length) return mapa;
  const { data, error } = await supabase
    .from('apostas')
    .select('fixture_id, liga, jogo')
    .in('fixture_id', ids);
  if (error) return mapa;
  for (const linha of data || []) {
    const id = numero(linha.fixture_id);
    if (id == null || mapa.has(id)) continue;
    mapa.set(id, String(linha.liga || linha.jogo || '').trim());
  }
  return mapa;
}

function agrupar(linhas) {
  const mapa = new Map();
  for (const linha of linhas) {
    const id = numero(linha.fixture_id);
    if (id == null) continue;
    const lista = mapa.get(id) || [];
    lista.push(linha);
    mapa.set(id, lista);
  }
  return mapa;
}

async function varrer() {
  const amostra = [];
  const cenarioA = [];
  const vistos = new Set();
  let inicio = 0;
  let lotes = 0;
  let registros = 0;
  let parada = 'fim dos registros';

  while (cenarioA.length < META_CENARIO_A) {
    const pagina = await lerPagina(inicio);
    if (!pagina.length) break;
    lotes += 1;
    registros += pagina.length;
    inicio += pagina.length;

    const ordem = [];
    for (const linha of pagina) {
      const id = numero(linha.fixture_id);
      if (id == null || vistos.has(id)) continue;
      vistos.add(id);
      ordem.push(id);
    }

    const [minutos, ligas] = await Promise.all([lerMinutos(ordem), lerLigas(ordem)]);
    const porFixture = agrupar(minutos);
    for (const id of ordem) {
      const jogo = avaliarPartida(porFixture.get(id) || [], ligas.get(id));
      if (!jogo) continue;
      amostra.push(jogo);
      if (jogo.cenarioA) {
        cenarioA.push(jogo);
        if (cenarioA.length >= META_CENARIO_A) {
          parada = 'Cenário A atingiu 100 jogos';
          break;
        }
      }
    }
    if (pagina.length < TAMANHO_LOTE) break;
  }

  console.log('Varredura Under HT — Método U');
  console.log(`Tabela: ${TABELA} | páginas .range() de ${TAMANHO_LOTE}`);
  console.log(`Lotes de ${TAMANHO_LOTE}: ${lotes}`);
  console.log(`Registros lidos: ${registros}`);
  console.log(`Partidas varridas: ${vistos.size}`);
  console.log(`Parada: ${parada}`);
  console.log(`Jogos com entrada 34'–36' e fechamento >= 45': ${amostra.length}`);
  imprimirCenario('Cenário A — xG total <= 0,45 e chutes no alvo <= 2 aos 35\'', cenarioA);
  imprimirCenario('Cenário B — xG total <= 0,30 e chutes no alvo <= 1 aos 35\'', amostra.filter((jogo) => jogo.cenarioB));
  imprimirCenario('Cenário C — 0x0 com xG total <= 0,25 e 0 chutes no alvo aos 35\'', amostra.filter((jogo) => jogo.cenarioC));
  imprimirRanking(cenarioA);
}

function selfTest() {
  const entrada = (minuto, casa, fora, xg, chutes) => ({
    minute: minuto,
    placar: `${casa}-${fora}`,
    metricas_resumo: { xg, chutes_alvo: chutes }
  });
  const frio = avaliarPartida([entrada(35, 0, 0, 0.4, 2), entrada(45, 0, 0, 0.5, 3)]);
  if (!frio?.cenarioA || !frio.green || frio.lucro !== 0.48) throw new Error('cenário A green');
  if (frio.cenarioB || frio.cenarioC) throw new Error('A não é B/C');
  const red = avaliarPartida([entrada(34, 0, 0, 0.2, 0), entrada(46, 1, 0, 0.4, 1)], 'Serie A');
  if (!red?.cenarioA || !red.cenarioB || !red.cenarioC || red.green || red.lucro !== -4) throw new Error('cenário C red');
  const parcial = avaliarPartida([entrada(36, 1, 0, 0.3, 1)]);
  if (parcial) throw new Error('sem HT não entra');
  const semXg = avaliarPartida([{ minute: 35, placar: '0-0', home_shots_on_target: 1, away_shots_on_target: 0 }, { minute: 45, placar: '0-0' }]);
  if (semXg) throw new Error('sem xG não qualifica');
  const cem = Array.from({ length: 100 }, (_, i) => ({ liga: i < 60 ? 'A' : 'B', green: i % 2 === 0, lucro: i % 2 === 0 ? 0.48 : -4, cenarioA: true }));
  const resumo = resumoCenario(cem);
  if (resumo.greens !== 50 || resumo.reds !== 50) throw new Error('contagem');
  if (Math.abs(resumo.lucro - (50 * 0.48 + 50 * -4)) > 0.001) throw new Error('lucro');
  if (rankingLigas(cem)[0].liga !== 'A') throw new Error('ranking');
  console.log('self-test ok');
}

if (process.argv.includes('--self-test')) {
  selfTest();
} else {
  varrer().catch((erro) => {
    console.error(erro?.message || erro);
    process.exitCode = 1;
  });
}
