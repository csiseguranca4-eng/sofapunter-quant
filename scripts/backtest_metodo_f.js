/**
 * Backtest local do Método F — Tiro Curto 75'–90'+.
 * Não chama a API-Football. Lê só cache_backtest_todas_ligas.json.
 *
 * A regra viva está em qualificaShadowF (liveMonitor.js):
 * 2º tempo, minuto 75–77, placar 0x0 ou 1x1, xG total >= 1,5 e chutes no alvo >= 5.
 * lib/shadowLab.js e quantEngine.js não acrescentam filtro pré-jogo de forma dos times.
 *
 *   node scripts/backtest_metodo_f.js
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARQUIVO_BASE = path.join(RAIZ, 'scripts', 'cache_backtest_todas_ligas.json');

const STAKE = 4;
const RED = -4;
const XG_MIN = 1.5;
const CHUTES_MIN = 5;
const GREEN = {
  m75: Number((STAKE * (2.05 - 1) * 0.95).toFixed(2)),
  m80: Number((STAKE * (2.55 - 1) * 0.95).toFixed(2))
};

const COPAS = new Set([2, 3, 5, 10, 11, 13, 32, 34, 45, 48, 66, 73, 96, 130, 137, 143, 529, 848]);
const PONTOS = new Set([39, 40, 61, 62, 71, 72, 78, 79, 88, 94, 128, 135, 136, 140, 141, 197, 203, 239, 253, 262, 265]);

function lerJson(arquivo) {
  return JSON.parse(fs.readFileSync(arquivo, 'utf8'));
}

function jogosDe(bruto) {
  const jogos = bruto?.jogos;
  if (Array.isArray(jogos)) return jogos;
  if (jogos && typeof jogos === 'object') return Object.values(jogos);
  return [];
}

function nomeLiga(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function pontosCorridos(jogo) {
  const id = Number(jogo?.ligaId);
  if (COPAS.has(id)) return false;
  if (PONTOS.has(id)) return true;
  const nome = nomeLiga(jogo?.liga);
  if (/friendly|amistoso|cup|copa|taca|pokal|coupe|champions|europa league|conference|libertadores|sudamericana|sul-americana|nations league|qualification|eliminat|world cup|replay/.test(nome)) {
    return false;
  }
  return /league|liga|serie|bundesliga|eredivisie|ligue|premier|championship|primeira|brasileir|super lig/.test(nome);
}

function golsValidos(gols) {
  if (!Array.isArray(gols)) return null;
  const lista = [];
  for (const gol of gols) {
    const minuto = Number(gol?.minuto);
    if (!Number.isFinite(minuto)) return null;
    const lado = gol?.lado === 'casa' || gol?.lado === 'fora' ? gol.lado : null;
    const extra = Number(gol?.extra);
    lista.push({ minuto, extra: Number.isFinite(extra) ? extra : 0, lado });
  }
  return lista.sort((a, b) => a.minuto - b.minuto || a.extra - b.extra);
}

function ocorreuAte(gol, minuto) {
  if (gol.minuto < minuto) return true;
  return gol.minuto === minuto && !(gol.extra > 0);
}

function placarAte(gols, minuto) {
  let casa = 0;
  let fora = 0;
  for (const gol of gols) {
    if (!ocorreuAte(gol, minuto)) continue;
    if (gol.lado === 'casa') casa += 1;
    else if (gol.lado === 'fora') fora += 1;
  }
  return { casa, fora, total: casa + fora };
}

function rotuloEmpate(placar) {
  if (placar.casa === 0 && placar.fora === 0) return '0x0';
  if (placar.casa === 1 && placar.fora === 1) return '1x1';
  return null;
}

function numero(valor) {
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

function pressaoFinal(jogo) {
  const stats = jogo?.estatisticas;
  const xg = numero(stats?.xg);
  let chutes = numero(stats?.noAlvo);
  if (chutes == null && jogo?.lados?.casa && jogo?.lados?.fora) {
    const casa = numero(jogo.lados.casa.noAlvo);
    const fora = numero(jogo.lados.fora.noAlvo);
    if (casa != null && fora != null) chutes = casa + fora;
  }
  return { xg, chutes };
}

function passaPressao(pressao) {
  return pressao.xg != null && pressao.chutes != null && pressao.xg >= XG_MIN && pressao.chutes >= CHUTES_MIN;
}

function resumir(entradas) {
  let lucro = 0;
  let pico = 0;
  let drawdown = 0;
  let sequencia = 0;
  let maiorSequencia = 0;
  let greens = 0;
  for (const entrada of entradas) {
    lucro = Number((lucro + entrada.lucro).toFixed(2));
    if (entrada.green) {
      greens += 1;
      sequencia = 0;
    } else {
      sequencia += 1;
      maiorSequencia = Math.max(maiorSequencia, sequencia);
    }
    pico = Math.max(pico, lucro);
    drawdown = Math.max(drawdown, Number((pico - lucro).toFixed(2)));
  }
  const total = entradas.length;
  return {
    total,
    greens,
    reds: total - greens,
    taxa: total ? (greens / total) * 100 : 0,
    lucro,
    roi: total ? (lucro / (total * STAKE)) * 100 : 0,
    maiorSequencia,
    drawdown
  };
}

function dinheiro(valor) {
  const n = Number(valor) || 0;
  const sinal = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sinal}US$ ${Math.abs(n).toFixed(2).replace('.', ',')}`;
}

function pct(valor) {
  return `${Number(valor).toFixed(1).replace('.', ',')}%`;
}

function equilibrio(green) {
  return (Math.abs(RED) / (Math.abs(RED) + green)) * 100;
}

function linhaResumo(titulo, resumo, green) {
  console.log(`\n${titulo}`);
  console.log(`  Entradas: ${resumo.total}`);
  console.log(`  Greens: ${resumo.greens} | Reds: ${resumo.reds} | Taxa de acerto: ${pct(resumo.taxa)} | Equilíbrio: ${pct(equilibrio(green))}`);
  console.log(`  Lucro líquido: ${dinheiro(resumo.lucro)} | ROI: ${pct(resumo.roi)}`);
  console.log(`  Maior sequência de reds: ${resumo.maiorSequencia} | Drawdown máximo: ${dinheiro(-resumo.drawdown)}`);
}

function ranking(entradas) {
  const porLiga = new Map();
  for (const entrada of entradas) {
    const atual = porLiga.get(entrada.liga) || [];
    atual.push(entrada);
    porLiga.set(entrada.liga, atual);
  }
  return [...porLiga.entries()]
    .map(([liga, lista]) => ({ liga, ...resumir(lista) }))
    .filter((linha) => linha.total >= 5)
    .sort((a, b) => b.roi - a.roi || b.total - a.total);
}

function imprimirRanking(titulo, linhas) {
  console.log(`\n${titulo}`);
  if (!linhas.length) {
    console.log('  Nenhuma liga chegou a 5 entradas.');
    return;
  }
  linhas.forEach((linha, indice) => {
    console.log(
      `  ${indice + 1}. ${linha.liga} | ${linha.total} entradas | ${linha.greens}G/${linha.reds}R | acerto ${pct(linha.taxa)} | lucro ${dinheiro(linha.lucro)} | ROI ${pct(linha.roi)} | drawdown ${dinheiro(-linha.drawdown)} | reds seguidos ${linha.maiorSequencia}`
    );
  });
}

function extremos(linhas) {
  if (linhas.length <= 5) {
    const meio = Math.ceil(linhas.length / 2);
    return {
      melhores: linhas.slice(0, meio),
      piores: [...linhas].reverse().slice(0, linhas.length - meio)
    };
  }
  const melhores = linhas.slice(0, 5);
  const piores = [...linhas].reverse().filter((linha) => !melhores.includes(linha)).slice(0, 5);
  return { melhores, piores };
}

function montarEntrada(jogo, minuto, greenUnidade) {
  const noMinuto = placarAte(jogo.gols, minuto);
  const placar = rotuloEmpate(noMinuto);
  if (!placar) return null;
  const ft = placarAte(jogo.gols, Number.POSITIVE_INFINITY);
  const green = ft.total > noMinuto.total;
  return {
    liga: jogo.liga,
    placar,
    green,
    lucro: green ? greenUnidade : RED
  };
}

function simular() {
  const brutos = jogosDe(lerJson(ARQUIVO_BASE));
  const preparados = [];
  let semPlacar = 0;
  let semLado = 0;
  for (const jogo of brutos) {
    const gols = golsValidos(jogo.gols);
    if (!gols) {
      semPlacar += 1;
      continue;
    }
    if (gols.some((gol) => !gol.lado) || jogo.casaId == null || jogo.foraId == null) {
      semLado += 1;
      continue;
    }
    if (!pontosCorridos(jogo)) continue;
    preparados.push({
      id: jogo.id,
      data: jogo.data || '',
      liga: jogo.liga || `Liga ${jogo.ligaId}`,
      ligaId: Number(jogo.ligaId),
      gols,
      pressao: pressaoFinal(jogo)
    });
  }
  preparados.sort((a, b) => String(a.data).localeCompare(String(b.data)) || Number(a.id) - Number(b.id));

  let empate75 = 0;
  let semEstatistica = 0;
  let abaixoDaPressao = 0;
  const candidatos = [];
  for (const jogo of preparados) {
    const aos75 = placarAte(jogo.gols, 75);
    if (!rotuloEmpate(aos75)) continue;
    empate75 += 1;
    if (jogo.pressao.xg == null || jogo.pressao.chutes == null) {
      semEstatistica += 1;
      continue;
    }
    if (!passaPressao(jogo.pressao)) {
      abaixoDaPressao += 1;
      continue;
    }
    candidatos.push(jogo);
  }

  const cenarioA = candidatos.map((jogo) => montarEntrada(jogo, 75, GREEN.m75)).filter(Boolean);
  const soPlacar = preparados
    .filter((jogo) => rotuloEmpate(placarAte(jogo.gols, 75)))
    .map((jogo) => montarEntrada(jogo, 75, GREEN.m75));
  const aos80 = candidatos.map((jogo) => montarEntrada(jogo, 80, GREEN.m80)).filter(Boolean);

  console.log('Backtest Método F — Tiro Curto 75\'–90\'+');
  console.log('Fonte: scripts/cache_backtest_todas_ligas.json. Requisições à API-Football: 0.');
  console.log('Regra do projeto: 0x0 ou 1x1, xG total >= 1,50 e chutes no alvo >= 5. Sem filtro pré-jogo de forma dos times.');
  console.log('O cache guarda xG e chutes do apito final, não o retrato dos 75\'. Jogo abaixo da barra no final também estava abaixo aos 75\'. Jogo acima pode ter cruzado a barra só depois do gol tardio.');
  console.log(`Jogos na base: ${brutos.length}. Sem timeline: ${semPlacar}. Sem lado do gol ou id do time: ${semLado}.`);
  console.log(`Jogos analisados (pontos corridos, com timeline): ${preparados.length}.`);
  console.log(`Empate 0x0 ou 1x1 aos 75': ${empate75}.`);
  console.log(`Sem xG ou chutes no cache: ${semEstatistica}. Abaixo de xG 1,50 ou de 5 chutes no alvo: ${abaixoDaPressao}.`);
  console.log(`Entradas do Método F aos 75': ${cenarioA.length}.`);
  console.log(`Aos 80' o placar segue 0x0 ou 1x1 em ${aos80.length} dessas entradas. As duas janelas são relógios alternativos, não duas stakes no mesmo jogo.`);
  console.log(`Stake US$ 4,00. Aos 75', odd 2,05, green ${dinheiro(GREEN.m75)}. Aos 80', odd 2,55, green ${dinheiro(GREEN.m80)}. Red ${dinheiro(RED)}.`);

  linhaResumo('Cenário A — Método F aos 75\' (odd 2,05)', resumir(cenarioA), GREEN.m75);
  linhaResumo("  0x0 aos 75'", resumir(cenarioA.filter((entrada) => entrada.placar === '0x0')), GREEN.m75);
  linhaResumo("  1x1 aos 75'", resumir(cenarioA.filter((entrada) => entrada.placar === '1x1')), GREEN.m75);

  console.log('\nCenário B — mesma pressão, entrada adiada para os 80\' (odd 2,55). Sai quem tomou gol entre 75\' e 80\'.');
  linhaResumo('Aos 80\', 0x0 e 1x1 juntos', resumir(aos80), GREEN.m80);
  linhaResumo("  0x0 aos 80'", resumir(aos80.filter((entrada) => entrada.placar === '0x0')), GREEN.m80);
  linhaResumo("  1x1 aos 80'", resumir(aos80.filter((entrada) => entrada.placar === '1x1')), GREEN.m80);

  linhaResumo('Leitura só do placar aos 75\', sem xG e sem chutes', resumir(soPlacar), GREEN.m75);

  const ligas = extremos(ranking(cenarioA));
  console.log('\nRanking por ROI no Cenário A. A liga precisa de pelo menos 5 entradas. Melhores e piores não se repetem.');
  imprimirRanking('5 melhores ligas', ligas.melhores);
  imprimirRanking('5 piores ligas', ligas.piores);
}

simular();
