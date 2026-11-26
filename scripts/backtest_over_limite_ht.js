/**
 * Backtest local do Over Limite no 1º tempo.
 * Não chama a API-Football. Lê só os caches de ligas já gravados.
 *
 *   node scripts/backtest_over_limite_ht.js
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARQUIVO_BASE = path.join(RAIZ, 'scripts', 'cache_backtest_todas_ligas.json');
const COMPLEMENTOS = [
  path.join(RAIZ, 'scripts', 'cache_backtest_100.json'),
  path.join(RAIZ, 'scripts', 'cache_backtest_empatados.json'),
  path.join(RAIZ, 'scripts', 'cache_backtest_zebra.json')
];

const STAKE = 4;
const RED = -4;
const GREEN = {
  inicio: Number((STAKE * 0.22 * 0.95).toFixed(2)),
  minuto15: Number((STAKE * 0.38 * 0.95).toFixed(2)),
  over15: Number((STAKE * 1.1 * 0.95).toFixed(2))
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
    lista.push({ minuto, lado });
  }
  return lista.sort((a, b) => a.minuto - b.minuto);
}

function mesclar(base, extra) {
  if (!extra) return base;
  if (!base) return extra;
  const golsBase = golsValidos(base.gols);
  const golsExtra = golsValidos(extra.gols);
  return {
    ...base,
    ...extra,
    liga: base.liga || extra.liga,
    ligaId: base.ligaId || extra.ligaId,
    casaId: base.casaId ?? extra.casaId,
    foraId: base.foraId ?? extra.foraId,
    gols: golsBase || golsExtra || base.gols || extra.gols
  };
}

function carregar() {
  const base = lerJson(ARQUIVO_BASE);
  const mapa = new Map();
  for (const jogo of jogosDe(base)) {
    if (jogo?.id == null) continue;
    mapa.set(String(jogo.id), jogo);
  }
  const idsBase = mapa.size;
  let completados = 0;
  let foraDaBase = 0;
  for (const arquivo of COMPLEMENTOS) {
    for (const jogo of jogosDe(lerJson(arquivo))) {
      if (jogo?.id == null) continue;
      const chave = String(jogo.id);
      if (!mapa.has(chave)) {
        foraDaBase += 1;
        continue;
      }
      const antes = golsValidos(mapa.get(chave).gols);
      const junto = mesclar(mapa.get(chave), jogo);
      if (!antes && golsValidos(junto.gols)) completados += 1;
      mapa.set(chave, junto);
    }
  }
  return { jogos: [...mapa.values()], idsBase, completados, foraDaBase };
}

function placar(gols, limite) {
  let casa = 0;
  let fora = 0;
  for (const gol of gols) {
    if (limite != null && gol.minuto > limite) continue;
    if (gol.lado === 'casa') casa += 1;
    else if (gol.lado === 'fora') fora += 1;
  }
  return { casa, fora, total: casa + fora };
}

function taxa(acertos, total) {
  if (!total) return 0;
  return acertos / total;
}

function janela(historico, tamanho) {
  if (historico.length < tamanho) return null;
  return historico.slice(-tamanho);
}

function passaAtaque(historico) {
  const tamanho = Math.min(10, historico.length);
  if (tamanho < 8) return false;
  const recente = historico.slice(-tamanho);
  const marcou = recente.filter((jogo) => jogo.marcou).length;
  return taxa(marcou, recente.length) >= 0.75;
}

function passaVolumeHt(historico) {
  const recente = janela(historico, 8);
  if (!recente) return false;
  const overs = recente.filter((jogo) => jogo.golsHt >= 1).length;
  return taxa(overs, recente.length) >= 0.75;
}

function passaOver15(historico) {
  const recente = janela(historico, 8);
  if (!recente) return false;
  const overs = recente.filter((jogo) => jogo.golsHt >= 2).length;
  return taxa(overs, recente.length) >= 0.5;
}

function primeiroGol(gols) {
  return gols.length ? gols[0].minuto : null;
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

function equilibrio(green) {
  return (Math.abs(RED) / (Math.abs(RED) + green)) * 100;
}

function linhaResumo(titulo, resumo, green) {
  console.log(`\n${titulo}`);
  console.log(`  Jogos: ${resumo.total}`);
  console.log(`  Greens: ${resumo.greens} | Reds: ${resumo.reds} | Taxa de acerto: ${pct(resumo.taxa)}`);
  console.log(`  Lucro líquido: ${dinheiro(resumo.lucro)} | ROI: ${pct(resumo.roi)}`);
  console.log(`  Maior sequência de reds: ${resumo.maiorSequencia} | Drawdown financeiro: ${dinheiro(-resumo.drawdown)}`);
  console.log(`  Acerto de equilíbrio nesta odd: ${pct(equilibrio(green))}`);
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
    console.log('  Nenhuma liga chegou a 5 jogos filtrados.');
    return;
  }
  linhas.forEach((linha, indice) => {
    console.log(
      `  ${indice + 1}. ${linha.liga} | ${linha.total} jogos | ${linha.greens}G/${linha.reds}R | acerto ${pct(linha.taxa)} | lucro ${dinheiro(linha.lucro)} | ROI ${pct(linha.roi)} | reds seguidos ${linha.maiorSequencia}`
    );
  });
}

function simular() {
  const carga = carregar();
  const preparados = [];
  let semPlacar = 0;
  let semLado = 0;
  for (const jogo of carga.jogos) {
    const gols = golsValidos(jogo.gols);
    if (!gols) {
      semPlacar += 1;
      continue;
    }
    if (gols.some((gol) => !gol.lado) || jogo.casaId == null || jogo.foraId == null) {
      semLado += 1;
      continue;
    }
    const ht = placar(gols, 45);
    const ft = placar(gols, null);
    preparados.push({
      id: jogo.id,
      data: jogo.data || '',
      liga: jogo.liga || `Liga ${jogo.ligaId}`,
      ligaId: Number(jogo.ligaId),
      casaId: Number(jogo.casaId),
      foraId: Number(jogo.foraId),
      pontos: pontosCorridos(jogo),
      golsHt: ht.total,
      golsCasa: ft.casa,
      golsFora: ft.fora,
      primeiroGol: primeiroGol(gols)
    });
  }
  preparados.sort((a, b) => String(a.data).localeCompare(String(b.data)) || Number(a.id) - Number(b.id));

  const historico = new Map();
  const chave = (ligaId, timeId) => `${ligaId}:${timeId}`;
  const filtrados = [];
  let analisados = 0;
  let semAmostra = 0;
  for (const jogo of preparados) {
    const casa = historico.get(chave(jogo.ligaId, jogo.casaId)) || [];
    const fora = historico.get(chave(jogo.ligaId, jogo.foraId)) || [];
    if (jogo.pontos) {
      analisados += 1;
      if (casa.length < 8 || fora.length < 8) semAmostra += 1;
      else if (passaAtaque(casa) && passaAtaque(fora) && passaVolumeHt(casa) && passaVolumeHt(fora)) {
        filtrados.push({
          ...jogo,
          escada: passaOver15(casa) && passaOver15(fora)
        });
      }
    }
    const registroCasa = { marcou: jogo.golsCasa > 0, golsHt: jogo.golsHt };
    const registroFora = { marcou: jogo.golsFora > 0, golsHt: jogo.golsHt };
    historico.set(chave(jogo.ligaId, jogo.casaId), [...casa, registroCasa]);
    historico.set(chave(jogo.ligaId, jogo.foraId), [...fora, registroFora]);
  }

  const cenario1 = filtrados.map((jogo) => ({
    liga: jogo.liga,
    green: jogo.golsHt >= 1,
    lucro: jogo.golsHt >= 1 ? GREEN.inicio : RED
  }));
  const elegiveis15 = filtrados.filter((jogo) => jogo.primeiroGol == null || jogo.primeiroGol > 15);
  const cenario2 = elegiveis15.map((jogo) => ({
    liga: jogo.liga,
    green: jogo.golsHt >= 1,
    lucro: jogo.golsHt >= 1 ? GREEN.minuto15 : RED
  }));
  const escada = filtrados.filter((jogo) => jogo.escada);
  const cenario3 = escada.map((jogo) => ({
    liga: jogo.liga,
    green: jogo.golsHt >= 2,
    lucro: jogo.golsHt >= 2 ? GREEN.over15 : RED
  }));

  const validos = preparados.length;
  const pontos = preparados.filter((jogo) => jogo.pontos).length;
  console.log('Backtest Over Limite — somente 1º tempo');
  console.log('Fonte: caches locais. Requisições à API-Football: 0.');
  console.log(`Base de ligas: ${carga.idsBase} jogos em cache_backtest_todas_ligas.json.`);
  console.log(`Timelines completadas por outros caches, no mesmo jogo: ${carga.completados}.`);
  console.log(`Jogos só dos caches de sniper, zebra ou empatados ficaram de fora: ${carga.foraDaBase}. Esses recortes já nascem filtrados e enviesariam o HT.`);
  console.log(`Jogos válidos com placar de HT e FT: ${validos}.`);
  console.log(`Sem timeline de gols: ${semPlacar}. Sem lado do gol ou id do time: ${semLado}.`);
  console.log(`Ligas de pontos corridos: ${pontos}. Copas, eliminatórias e amistosos foram excluídos.`);
  console.log(`Jogos analisados (pontos corridos, com HT e FT): ${analisados}.`);
  console.log(`Sem 8 jogos anteriores de cada time na mesma liga: ${semAmostra}.`);
  console.log(`Jogos filtrados pelo método (ataque >= 75% nos últimos 8 a 10 e Over 0.5 HT >= 75% nos últimos 8): ${filtrados.length}.`);
  console.log(`Cenário 2 só entra se o placar segue 0x0 aos 15'. Ficaram de fora ${filtrados.length - elegiveis15.length} jogos que já tinham gol.`);
  console.log(`Cenário 3 exige também Over 1.5 HT em pelo menos 50% dos últimos 8 de cada time: ${escada.length} jogos.`);

  linhaResumo("Cenário 1 — entrada no início (odd 1,22 | green +US$ 0,84 | red -US$ 4,00)", resumir(cenario1), GREEN.inicio);
  linhaResumo("Cenário 2 — entrada aos 15' ainda em 0x0 (odd 1,38 | green +US$ 1,44 | red -US$ 4,00)", resumir(cenario2), GREEN.minuto15);
  linhaResumo("Cenário 3 — escada Over 1.5 HT (odd 2,10 | green +US$ 4,18 | red -US$ 4,00)", resumir(cenario3), GREEN.over15);

  const extremos = (linhas) => {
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
  };
  const ligas1 = extremos(ranking(cenario1));
  const ligas2 = extremos(ranking(cenario2));
  const ligas3 = extremos(ranking(cenario3));
  console.log('\nRanking por ROI. A liga precisa de pelo menos 5 jogos filtrados. Melhores e piores não se repetem.');
  imprimirRanking('5 melhores ligas — cenário 1', ligas1.melhores);
  imprimirRanking('5 piores ligas — cenário 1', ligas1.piores);
  imprimirRanking('5 melhores ligas — cenário 2', ligas2.melhores);
  imprimirRanking('5 piores ligas — cenário 2', ligas2.piores);
  imprimirRanking('5 melhores ligas — cenário 3', ligas3.melhores);
  imprimirRanking('5 piores ligas — cenário 3', ligas3.piores);
}

simular();
