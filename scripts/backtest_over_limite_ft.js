/**
 * Backtest local do Over Limite no jogo inteiro.
 * Não chama a API-Football. Lê só cache_backtest_todas_ligas.json.
 *
 *   node scripts/backtest_over_limite_ft.js
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARQUIVO_BASE = path.join(RAIZ, 'scripts', 'cache_backtest_todas_ligas.json');

const STAKE = 4;
const RED = -4;
const GREEN = Number((STAKE * 0.22 * 0.95).toFixed(2));
const EQUILIBRIO = (Math.abs(RED) / (Math.abs(RED) + GREEN)) * 100;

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

function placarFinal(gols) {
  return placarAte(gols, Number.POSITIVE_INFINITY);
}

function amostra(historico) {
  const tamanho = Math.min(10, historico.length);
  if (tamanho < 8) return null;
  return historico.slice(-tamanho);
}

function passaBase(historico) {
  const recente = amostra(historico);
  if (!recente) return false;
  const falhas = recente.filter((jogo) => !jogo.marcou).length;
  const zeros = recente.filter((jogo) => jogo.zero).length;
  return falhas <= 2 && zeros <= 1;
}

function passaTeto15(historico) {
  const recente = amostra(historico);
  if (!recente) return false;
  const comPrimeiroGol = recente.filter((jogo) => jogo.tevePrimeiroGol);
  if (!comPrimeiroGol.length) return false;
  const passou = comPrimeiroGol.filter((jogo) => jogo.passouDeUm).length;
  return passou / comPrimeiroGol.length >= 0.8;
}

function passaTeto25(historico) {
  const recente = amostra(historico);
  if (!recente) return false;
  const btts = recente.filter((jogo) => jogo.btts);
  if (!btts.length) return false;
  const over = btts.filter((jogo) => jogo.over25).length;
  return over / btts.length >= 0.85;
}

function classificar(casa, fora) {
  if (!passaBase(casa) || !passaBase(fora)) return null;
  if (!passaTeto15(casa) || !passaTeto15(fora)) return 'TETO_05';
  if (!passaTeto25(casa) || !passaTeto25(fora)) return 'TETO_15';
  return 'TETO_25_BTTS';
}

function umAZero(placar) {
  return (placar.casa === 1 && placar.fora === 0) || (placar.casa === 0 && placar.fora === 1);
}

function doisAZero(placar) {
  return (placar.casa === 2 && placar.fora === 0) || (placar.casa === 0 && placar.fora === 2);
}

function decidirEntrada(jogo) {
  const em60 = placarAte(jogo.gols, 60);
  if (em60.total === 0) {
    const ft = placarFinal(jogo.gols);
    const green = ft.total >= 1;
    return { tipo: 'entrada', degrau: 'Over 0.5 FT', green };
  }

  const em65 = placarAte(jogo.gols, 65);
  if (jogo.teto !== 'TETO_05' && umAZero(em65)) {
    const ft = placarFinal(jogo.gols);
    const green = ft.total >= 2;
    return { tipo: 'entrada', degrau: 'Over 1.5 FT', green };
  }
  if (jogo.teto !== 'TETO_05' && doisAZero(em65)) {
    return { tipo: 'aborto' };
  }

  const em68 = placarAte(jogo.gols, 68);
  if (jogo.teto === 'TETO_25_BTTS' && em68.casa === 1 && em68.fora === 1) {
    const ft = placarFinal(jogo.gols);
    const green = ft.total >= 3;
    return { tipo: 'entrada', degrau: 'Over 2.5 FT no 1x1', green };
  }
  return { tipo: 'sem-gatilho' };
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
  const apostado = total * STAKE;
  return {
    total,
    greens,
    reds: total - greens,
    taxa: total ? (greens / total) * 100 : 0,
    lucro,
    roi: apostado ? (lucro / apostado) * 100 : 0,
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

function linhaResumo(titulo, resumo) {
  console.log(`\n${titulo}`);
  console.log(`  Entradas: ${resumo.total}`);
  console.log(`  Greens: ${resumo.greens} | Reds: ${resumo.reds} | Taxa de acerto: ${pct(resumo.taxa)} | Equilíbrio: ${pct(EQUILIBRIO)}`);
  console.log(`  Lucro líquido: ${dinheiro(resumo.lucro)} | ROI: ${pct(resumo.roi)}`);
  console.log(`  Drawdown máximo: ${dinheiro(-resumo.drawdown)} | Maior sequência de reds: ${resumo.maiorSequencia}`);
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

function simular() {
  const base = lerJson(ARQUIVO_BASE);
  const brutos = jogosDe(base);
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
    const ft = placarFinal(gols);
    preparados.push({
      id: jogo.id,
      data: jogo.data || '',
      liga: jogo.liga || `Liga ${jogo.ligaId}`,
      ligaId: Number(jogo.ligaId),
      casaId: Number(jogo.casaId),
      foraId: Number(jogo.foraId),
      pontos: pontosCorridos(jogo),
      gols,
      ft
    });
  }
  preparados.sort((a, b) => String(a.data).localeCompare(String(b.data)) || Number(a.id) - Number(b.id));

  const historico = new Map();
  const chave = (ligaId, timeId) => `${ligaId}:${timeId}`;
  const aprovados = [];
  let analisados = 0;
  let semAmostra = 0;
  const tetos = { TETO_05: 0, TETO_15: 0, TETO_25_BTTS: 0 };
  for (const jogo of preparados) {
    const casa = historico.get(chave(jogo.ligaId, jogo.casaId)) || [];
    const fora = historico.get(chave(jogo.ligaId, jogo.foraId)) || [];
    if (jogo.pontos) {
      analisados += 1;
      if (casa.length < 8 || fora.length < 8) semAmostra += 1;
      else {
        const teto = classificar(casa, fora);
        if (teto) {
          tetos[teto] += 1;
          aprovados.push({ ...jogo, teto });
        }
      }
    }
    const registro = {
      zero: jogo.ft.total === 0,
      tevePrimeiroGol: jogo.ft.total > 0,
      passouDeUm: jogo.ft.total >= 2,
      btts: jogo.ft.casa > 0 && jogo.ft.fora > 0,
      over25: jogo.ft.total >= 3
    };
    historico.set(chave(jogo.ligaId, jogo.casaId), [...casa, { ...registro, marcou: jogo.ft.casa > 0 }]);
    historico.set(chave(jogo.ligaId, jogo.foraId), [...fora, { ...registro, marcou: jogo.ft.fora > 0 }]);
  }

  const entradas = [];
  let abortos = 0;
  let semGatilho = 0;
  for (const jogo of aprovados) {
    const decisao = decidirEntrada(jogo);
    if (decisao.tipo === 'aborto') {
      abortos += 1;
      continue;
    }
    if (decisao.tipo !== 'entrada') {
      semGatilho += 1;
      continue;
    }
    entradas.push({
      liga: jogo.liga,
      degrau: decisao.degrau,
      green: decisao.green,
      lucro: decisao.green ? GREEN : RED
    });
  }

  const pontos = preparados.filter((jogo) => jogo.pontos).length;
  console.log('Backtest Over Limite — jogo inteiro');
  console.log('Fonte: scripts/cache_backtest_todas_ligas.json. Requisições à API-Football: 0.');
  console.log(`Jogos na base: ${brutos.length}.`);
  console.log(`Jogos válidos com timeline de gols e lado de cada gol: ${preparados.length}.`);
  console.log(`Sem timeline de gols: ${semPlacar}. Sem lado do gol ou id do time: ${semLado}.`);
  console.log(`Ligas de pontos corridos: ${pontos}. Copas, eliminatórias e amistosos foram excluídos.`);
  console.log(`Jogos analisados: ${analisados}.`);
  console.log(`Sem 8 jogos anteriores de cada time na mesma liga: ${semAmostra}.`);
  console.log(`Filtro base TETO_05: ${aprovados.length} jogos.`);
  console.log(`  Só Over 0.5 FT: ${tetos.TETO_05}.`);
  console.log(`  Teto Over 1.5 FT: ${tetos.TETO_15}.`);
  console.log(`  Teto Over 2.5 FT no 1x1: ${tetos.TETO_25_BTTS}.`);
  console.log(`Entradas: ${entradas.length}. Sem gatilho de placar: ${semGatilho}. Abortados em 2x0 ou 0x2 até os 65': ${abortos}.`);
  console.log(`Stake US$ 4,00. Odd 1,22. Green ${dinheiro(GREEN)}. Red ${dinheiro(RED)}. Comissão de 5% só no lucro.`);

  linhaResumo('Consolidado', resumir(entradas));
  for (const degrau of ['Over 0.5 FT', 'Over 1.5 FT', 'Over 2.5 FT no 1x1']) {
    linhaResumo(degrau, resumir(entradas.filter((entrada) => entrada.degrau === degrau)));
  }

  const ligas = extremos(ranking(entradas));
  console.log('\nRanking por ROI no consolidado. A liga precisa de pelo menos 5 entradas. Melhores e piores não se repetem.');
  imprimirRanking('5 melhores ligas', ligas.melhores);
  imprimirRanking('5 piores ligas', ligas.piores);
}

simular();
