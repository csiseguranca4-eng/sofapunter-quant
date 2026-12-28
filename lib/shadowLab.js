import fs from 'fs';
import { createRequire } from 'module';
import { supabase } from './supabase.js';

const require = createRequire(import.meta.url);
const { deveIgnorarPartida } = require('../services/filtroLigas.js');

export const TABELA_SHADOW = 'shadow_lab';
export const MERCADO_SENTINELA = '__shadow_lab__';
const ARQUIVO_SHADOW = 'logs/shadow_audit.json';

let tabelaAusente = false;
let avisoTabela = false;

export function entradaValida(item) {
  return Boolean(item && (item.metodo === 'F' || item.metodo === 'B' || item.metodo === 'U' || item.metodo === 'U28' || item.metodo === 'L' || item.metodo === 'S1' || item.metodo === 'S2') && item.id);
}

export const STAKE_U = 4;
export const ODD_FALLBACK_U = 1.34;
export const ODD_FALLBACK_U28 = 1.56;
export const PERDA_U = -4;

export function ligaBloqueadaShadowU(liga) {
  const nome = String(liga || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (nome === 'cup' || nome === 'cups') return true;
  if (nome.includes('tercera division rfef')) return true;
  if (/\bserie d\b/.test(nome)) return true;
  if (/\biii liga\b/.test(nome)) return true;
  return false;
}

export function oddEntradaShadowU(valor) {
  const odd = Number(valor);
  if (!Number.isFinite(odd) || odd < 1.28 || odd > 2.10) return ODD_FALLBACK_U;
  return Number(odd.toFixed(2));
}

export function lucroGreenShadowU(odd) {
  return Number((STAKE_U * (oddEntradaShadowU(odd) - 1)).toFixed(2));
}

export function qualificaShadowU(jogo, pressao) {
  const minuto = Number(jogo?.minuto);
  const status = String(jogo?.status || '').toUpperCase();
  if (minuto < 34 || minuto > 36 || (status !== '1H' && status !== 'LIVE')) return false;
  if (Number(jogo?.golsCasa) !== 0 || Number(jogo?.golsFora) !== 0) return false;
  if (ligaBloqueadaShadowU(jogo?.liga)) return false;
  const xg = Number(pressao?.xgTotal);
  const noAlvo = Number(pressao?.chutesTotal);
  if (!Number.isFinite(xg) || !Number.isFinite(noAlvo)) return false;
  return xg >= 0.01 && xg <= 0.45 && noAlvo <= 1;
}

export function resultadoShadowU(_golsEntrada, golsCasa, golsFora, odd) {
  const zerado = Number(golsCasa) === 0 && Number(golsFora) === 0;
  const usada = oddEntradaShadowU(odd);
  return {
    status: zerado ? 'green' : 'red',
    lucro: zerado ? lucroGreenShadowU(usada) : PERDA_U,
    odd: usada
  };
}

function oddSimuladaU(item) {
  if (item?.oddFonte === 'ao-vivo') return false;
  const odd = Number(item?.odd);
  if (!Number.isFinite(odd)) return true;
  return Math.abs(odd - 1.28) < 0.001 || Math.abs(odd - 1.5) < 0.001;
}

export function calibrarEntradaU(item) {
  if (!item || item.metodo !== 'U') return item;
  const simulada = oddSimuladaU(item);
  const odd = simulada ? ODD_FALLBACK_U : oddEntradaShadowU(item.odd);
  const oddFonte = simulada ? 'fallback' : (item.oddFonte === 'ao-vivo' ? 'ao-vivo' : 'fallback');
  let lucro = item.lucro;
  if (item.status === 'green') lucro = lucroGreenShadowU(odd);
  else if (item.status === 'red') lucro = PERDA_U;
  return { ...item, odd, oddFonte, stake: STAKE_U, lucro };
}

export function entradaUCalibrada(item) {
  if (!item || item.metodo !== 'U') return false;
  const minuto = Number(item.minuto);
  if (minuto < 34 || minuto > 36) return false;
  if (String(item.placar || '').replace(/\s/g, '').toLowerCase() !== '0x0') return false;
  if (ligaBloqueadaShadowU(item.liga)) return false;
  const xg = Number(item.xg);
  const noAlvo = Number(item.noAlvo);
  if (!Number.isFinite(xg) || !Number.isFinite(noAlvo)) return false;
  if (!(xg >= 0.01 && xg <= 0.45 && noAlvo <= 1)) return false;
  if (oddSimuladaU(item)) return false;
  const odd = Number(item.odd);
  if (!Number.isFinite(odd) || odd < 1.28 || odd > 2.10) return false;
  if (item.status === 'green') return Math.abs(Number(item.lucro) - lucroGreenShadowU(odd)) < 0.001;
  if (item.status === 'red') return Number(item.lucro) === PERDA_U;
  return !item.status || item.status === 'aberta';
}

export function semAmostraAntigaU(entradas) {
  return (entradas || [])
    .map((item) => (item?.metodo === 'U' ? calibrarEntradaU(item) : item))
    .filter((item) => item?.metodo !== 'U' || entradaUCalibrada(item));
}

export function oddEntradaShadowU28(valor) {
  const odd = Number(valor);
  if (!Number.isFinite(odd) || odd < 1.3 || odd > 1.9) return ODD_FALLBACK_U28;
  return Number(odd.toFixed(2));
}

export function lucroGreenShadowU28(odd) {
  return Number((STAKE_U * (oddEntradaShadowU28(odd) - 1)).toFixed(2));
}

function primeiroTempo(status, minuto) {
  const curto = String(status || '').toUpperCase();
  if (curto === '1H') return true;
  return curto === 'LIVE' && Number(minuto) <= 45;
}

export function qualificaShadowU28(jogo, pressao) {
  const minuto = Number(jogo?.minuto);
  if (!primeiroTempo(jogo?.status, minuto) || minuto < 26 || minuto > 30) return false;
  if (Number(jogo?.golsCasa) !== 0 || Number(jogo?.golsFora) !== 0) return false;
  if (ligaBloqueadaShadowU(jogo?.liga)) return false;
  const xg = Number(pressao?.xgTotal);
  const noAlvo = Number(pressao?.chutesTotal);
  if (!Number.isFinite(xg) || !Number.isFinite(noAlvo)) return false;
  return (xg > 0 || noAlvo > 0) && xg <= 0.35 && noAlvo <= 1;
}

export function resultadoShadowU28(_golsEntrada, golsCasa, golsFora, odd) {
  const zerado = Number(golsCasa) === 0 && Number(golsFora) === 0;
  const usada = oddEntradaShadowU28(odd);
  return {
    status: zerado ? 'green' : 'red',
    lucro: zerado ? lucroGreenShadowU28(usada) : PERDA_U,
    odd: usada
  };
}

export const RESPONSABILIDADE_L = 1;
export const COMISSAO_L = 0.95;
export const ODD_FALLBACK_L = { A: 14, B: 11 };
const IDS_AMISTOSO_L = new Set([10, 667]);
const IDS_SUPER_OVER_L = new Set([88]);

function rotuloShadow(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function ligaSuperOver(nome, pais) {
  if (/\b(eredivisie|eliteserien|allsvenskan|veikkausliiga|jupiler|superligaen)\b/.test(nome)) return true;
  const lugar = rotuloShadow(pais);
  if (lugar === 'austria' && /\bbundesliga\b/.test(nome)) return true;
  if ((lugar === 'switzerland' || lugar === 'suica') && /\bsuper league\b/.test(nome)) return true;
  if ((lugar === 'denmark' || lugar === 'dinamarca') && /superliga/.test(nome)) return true;
  if ((lugar === 'belgium' || lugar === 'belgica') && /\bpro league\b/.test(nome)) return true;
  return false;
}

export function ligaBloqueadaShadowL(jogo) {
  const id = Number(jogo?.idLiga ?? jogo?.ligaId);
  if (IDS_AMISTOSO_L.has(id) || IDS_SUPER_OVER_L.has(id)) return true;
  const nome = rotuloShadow(jogo?.liga || jogo?.league);
  if (/\b(friendlies|friendly|amistosos|amistoso)\b/.test(nome)) return true;
  if (ligaSuperOver(nome, jogo?.pais || jogo?.country)) return true;
  if (deveIgnorarPartida(jogo?.liga || jogo?.league, jogo?.casa, jogo?.fora)) return true;
  if (ligaBloqueadaShadowU(nome)) return true;
  if (/national league|non league|liga alef|gfa league/.test(nome)) return true;
  return false;
}

export function favoritoLayGoleada(odds) {
  const casa = Number(odds?.oddHome);
  const fora = Number(odds?.oddAway);
  if (!(casa > 1) || !(fora > 1) || casa === fora) return null;
  const lado = casa < fora ? 'casa' : 'fora';
  const odd = lado === 'casa' ? casa : fora;
  if (odd < 1.45 || odd > 1.85) return null;
  return { lado, odd: Number(odd.toFixed(2)) };
}

function faseLay(status, minuto) {
  const curto = String(status || '').toUpperCase();
  const min = Number(minuto);
  if (curto === '1H' || curto === 'HT' || curto === '2H') return curto;
  if (curto === 'LIVE') return min <= 45 ? '1H' : '2H';
  return curto;
}

export function janelaEntradaShadowL(jogo) {
  if (ligaBloqueadaShadowL(jogo)) return null;
  const minuto = Number(jogo?.minuto);
  if (!Number.isFinite(minuto)) return null;
  const fase = faseLay(jogo?.status, minuto);
  const casa = Number(jogo?.golsCasa);
  const fora = Number(jogo?.golsFora);
  if (fase === '1H' && minuto >= 10 && minuto <= 20 && casa === 0 && fora === 0) return 'A';
  const umZero = (casa === 1 && fora === 0) || (casa === 0 && fora === 1);
  if (!umZero) return null;
  if (fase === '1H' && minuto >= 25 && minuto <= 40) return 'B';
  if (fase === '2H' && minuto >= 50 && minuto <= 60) return 'B';
  return null;
}

export function interesseAmostraShadowL(jogo) {
  if (janelaEntradaShadowL(jogo)) return true;
  if (ligaBloqueadaShadowL(jogo)) return false;
  const minuto = Number(jogo?.minuto);
  if (!Number.isFinite(minuto)) return false;
  const fase = faseLay(jogo?.status, minuto);
  const casa = Number(jogo?.golsCasa);
  const fora = Number(jogo?.golsFora);
  const umZero = (casa === 1 && fora === 0) || (casa === 0 && fora === 1);
  if (!umZero) return false;
  if ((fase === '1H' || fase === 'HT') && minuto >= 15 && minuto <= 45) return true;
  if (fase === '2H' && minuto >= 45 && minuto < 50) return true;
  return false;
}

export function semGolNosUltimos10(trilha, minuto) {
  const agora = Number(minuto);
  const desde = Number(trilha?.vistoDesde);
  if (!Number.isFinite(agora) || !Number.isFinite(desde)) return false;
  if (trilha.ultimoGolMinuto == null) return agora - desde >= 10;
  return agora - Number(trilha.ultimoGolMinuto) >= 10;
}

export function chutesFavoritoUltimos10(amostras, minuto) {
  const agora = Number(minuto);
  if (!Number.isFinite(agora)) return null;
  const lista = (Array.isArray(amostras) ? amostras : [])
    .filter((item) => Number.isFinite(Number(item?.minuto)) && Number.isFinite(Number(item?.chutes)))
    .sort((a, b) => Number(a.minuto) - Number(b.minuto));
  let atual = null;
  let base = null;
  for (const item of lista) {
    if (Number(item.minuto) <= agora) atual = item;
    if (Number(item.minuto) <= agora - 10) base = item;
  }
  if (!atual || !base || atual === base) return null;
  if (Number(atual.minuto) < agora - 3) return null;
  if (Number(atual.minuto) - Number(base.minuto) < 8) return null;
  return Math.max(0, Number(atual.chutes) - Number(base.chutes));
}

export function qualificaShadowL(jogo, pressao, contexto) {
  const opcao = janelaEntradaShadowL(jogo);
  const favorito = contexto?.favorito;
  if (!opcao || !favorito?.lado) return null;
  const xg = Number(pressao?.xgTotal);
  const chutesFav = Number(pressao?.lado?.[favorito.lado]?.chutes);
  if (!Number.isFinite(xg) || !Number.isFinite(chutesFav)) return null;
  if (opcao === 'A') {
    if (!(xg > 0 || chutesFav > 0)) return null;
    if (xg > 0.45 || chutesFav > 2) return null;
    return { opcao, lado: favorito.lado, oddFavorito: favorito.odd, xg, chutesFavorito: chutesFav };
  }
  const casa = Number(jogo?.golsCasa);
  const fora = Number(jogo?.golsFora);
  const naFrente = (favorito.lado === 'casa' && casa === 1 && fora === 0)
    || (favorito.lado === 'fora' && fora === 1 && casa === 0);
  if (!naFrente) return null;
  if (!semGolNosUltimos10(contexto?.trilha, jogo?.minuto)) return null;
  const delta = chutesFavoritoUltimos10(contexto?.trilha?.amostras, jogo?.minuto);
  if (delta == null || delta > 1) return null;
  return { opcao, lado: favorito.lado, oddFavorito: favorito.odd, xg, chutesFavorito: chutesFav };
}

export function lucroGreenShadowL(odd) {
  const usada = Number(odd);
  if (!(usada > 1)) return 0;
  return Number(((RESPONSABILIDADE_L / (usada - 1)) * COMISSAO_L).toFixed(2));
}

export function oddLayEntradaShadowL(valor, opcao) {
  const lida = Number(valor);
  const fallback = opcao === 'B' ? ODD_FALLBACK_L.B : ODD_FALLBACK_L.A;
  if (!Number.isFinite(lida) || lida < 3 || lida > 80) return { odd: fallback, fonte: 'fallback' };
  return { odd: Number(lida.toFixed(2)), fonte: 'feed' };
}

export function golsFavoritoShadowL(lado, casa, fora) {
  return lado === 'fora' ? Number(fora) : Number(casa);
}

export function favoritoAbriu2x0(lado, casa, fora) {
  const favorito = golsFavoritoShadowL(lado, casa, fora);
  const outro = lado === 'fora' ? Number(casa) : Number(fora);
  return favorito >= 2 && outro === 0;
}

export function resultadoShadowL(lado, casa, fora, odd) {
  const gols = golsFavoritoShadowL(lado, casa, fora);
  const red = gols >= 4;
  return {
    status: red ? 'red' : 'green',
    lucro: red ? -RESPONSABILIDADE_L : lucroGreenShadowL(odd),
    golsFavorito: gols
  };
}

function lerPlacarValor(texto) {
  const match = String(texto || '').match(/(\d+)\s*[:\-]\s*(\d+)/);
  if (!match) return null;
  return { casa: Number(match[1]), fora: Number(match[2]) };
}

function selecaoAnyOther(texto, lado) {
  const rotulo = String(texto || '').toLowerCase();
  if (lado === 'casa') return /any other home|home any other|other home/.test(rotulo);
  return /any other away|away any other|other away/.test(rotulo);
}

function mercadoPlacarCheio(nome) {
  const rotulo = String(nome || '');
  if (/first half|1st half|half time|intervalo|1º tempo|primeiro tempo/i.test(rotulo)) return false;
  return /correct score|exact score|placar exato|final score/i.test(rotulo);
}

function oddCombinada(odds) {
  let implicita = 0;
  for (const odd of odds) {
    if (!(odd > 1)) continue;
    implicita += 1 / odd;
  }
  if (!(implicita > 0) || implicita >= 0.95) return null;
  const justa = 1 / implicita;
  if (justa < 3 || justa > 80) return null;
  return Number(justa.toFixed(2));
}

export function oddLayGoleadaDe(corpo, lado) {
  const livros = Array.isArray(corpo?.response?.[0]?.bookmakers) ? corpo.response[0].bookmakers : [];
  for (const livro of livros) {
    const apostas = Array.isArray(livro?.bets) ? livro.bets : [];
    for (const aposta of apostas) {
      if (!mercadoPlacarCheio(aposta?.name)) continue;
      const valores = Array.isArray(aposta.values) ? aposta.values : [];
      for (const valor of valores) {
        if (!selecaoAnyOther(valor?.value, lado)) continue;
        const odd = Number(valor?.odd);
        if (odd >= 3 && odd <= 80) return Number(odd.toFixed(2));
      }
    }
  }
  for (const livro of livros) {
    const apostas = Array.isArray(livro?.bets) ? livro.bets : [];
    for (const aposta of apostas) {
      if (!mercadoPlacarCheio(aposta?.name)) continue;
      const valores = Array.isArray(aposta.values) ? aposta.values : [];
      const golpes = [];
      for (const valor of valores) {
        const placar = lerPlacarValor(valor?.value);
        const odd = Number(valor?.odd);
        if (!placar || !(odd > 1)) continue;
        const golsFavorito = lado === 'fora' ? placar.fora : placar.casa;
        if (golsFavorito >= 4) golpes.push(odd);
      }
      const combinada = oddCombinada(golpes);
      if (combinada) return combinada;
    }
  }
  return null;
}

export const STAKE_S1 = 1;
export const ODD_FALLBACK_S1 = 1.85;
export const STAKE_S2 = 1;
export const ODD_FALLBACK_S2 = 1.38;

function segundoTempoShadow(status) {
  const curto = String(status || '').toUpperCase();
  return curto === '2H' || curto === 'LIVE';
}

function placarShadowS1(casa, fora) {
  return (casa === 0 && fora === 0)
    || (casa === 1 && fora === 1)
    || (casa === 1 && fora === 0)
    || (casa === 0 && fora === 1);
}

function placarShadowS2(casa, fora) {
  return (casa === 0 && fora === 0)
    || (casa === 1 && fora === 0)
    || (casa === 0 && fora === 1);
}

function oddUsadaShadowS(valor, fallback) {
  const odd = Number(valor);
  if (!Number.isFinite(odd) || odd <= 1) return fallback;
  return Number(odd.toFixed(2));
}

export function qualificaShadowS1(jogo, pressao) {
  const minuto = Number(jogo?.minuto);
  if (!segundoTempoShadow(jogo?.status) || minuto < 60 || minuto > 72) return false;
  const casa = Number(jogo?.golsCasa);
  const fora = Number(jogo?.golsFora);
  if (!placarShadowS1(casa, fora)) return false;
  const xg = Number(pressao?.xgTotal);
  const chutes = Number(pressao?.chutesTotal);
  const escanteios = Number(pressao?.escanteiosTotal);
  const vermelhos = Number(pressao?.vermelhosTotal);
  if (!Number.isFinite(xg) || !Number.isFinite(chutes) || !Number.isFinite(escanteios) || !Number.isFinite(vermelhos)) return false;
  return xg >= 1.65 && chutes >= 6 && escanteios >= 6 && vermelhos === 0;
}

export function resultadoShadowS1(golsEntrada, golsCasa, golsFora, odd) {
  const green = (Number(golsCasa) + Number(golsFora)) > Number(golsEntrada);
  const usada = oddUsadaShadowS(odd, ODD_FALLBACK_S1);
  return {
    status: green ? 'green' : 'red',
    lucro: green ? Number((STAKE_S1 * (usada - 1)).toFixed(2)) : -STAKE_S1,
    odd: usada
  };
}

export function qualificaShadowS2(jogo, pressao) {
  const minuto = Number(jogo?.minuto);
  if (!segundoTempoShadow(jogo?.status) || minuto < 62 || minuto > 70) return false;
  const casa = Number(jogo?.golsCasa);
  const fora = Number(jogo?.golsFora);
  if (!placarShadowS2(casa, fora)) return false;
  if (ligaBloqueadaShadowL(jogo)) return false;
  const xg = Number(pressao?.xgTotal);
  const chutes = Number(pressao?.chutesTotal);
  const escanteios = Number(pressao?.escanteiosTotal);
  if (!Number.isFinite(xg) || !Number.isFinite(chutes) || !Number.isFinite(escanteios)) return false;
  return xg <= 0.85 && chutes <= 3 && escanteios <= 5;
}

export function resultadoShadowS2(golsEntrada, golsCasa, golsFora, odd) {
  const green = (Number(golsCasa) + Number(golsFora)) <= Number(golsEntrada) + 1;
  const usada = oddUsadaShadowS(odd, ODD_FALLBACK_S2);
  return {
    status: green ? 'green' : 'red',
    lucro: green ? Number((STAKE_S2 * (usada - 1)).toFixed(2)) : -STAKE_S2,
    odd: usada
  };
}

export function mesclarEntradas(listas) {
  const mapa = new Map();
  for (const lista of listas) {
    for (const item of lista || []) {
      if (!entradaValida(item)) continue;
      const anterior = mapa.get(String(item.id));
      if (!anterior) {
        mapa.set(String(item.id), item);
        continue;
      }
      const anteriorFechado = anterior.status && anterior.status !== 'aberta';
      const novoAberto = !item.status || item.status === 'aberta';
      if (anteriorFechado && novoAberto) continue;
      mapa.set(String(item.id), { ...anterior, ...item, em: anterior.em || item.em });
    }
  }
  return [...mapa.values()];
}

function lerArquivo() {
  try {
    const livro = JSON.parse(fs.readFileSync(ARQUIVO_SHADOW, 'utf8'));
    return semAmostraAntigaU(Array.isArray(livro?.entradas) ? livro.entradas.filter(entradaValida) : []);
  } catch {
    return [];
  }
}

function entradaDaLinha(row) {
  const base = row?.entrada && typeof row.entrada === 'object' ? row.entrada : {};
  return {
    ...base,
    id: base.id || row.id,
    metodo: base.metodo || row.metodo,
    fixtureId: base.fixtureId ?? row.fixture_id,
    liga: base.liga || row.liga || '',
    casa: base.casa || row.casa || '',
    fora: base.fora || row.fora || '',
    minuto: base.minuto ?? row.minuto,
    placar: base.placar || row.placar || '',
    gols: base.gols ?? row.gols,
    xg: base.xg ?? row.xg,
    noAlvo: base.noAlvo ?? row.no_alvo,
    stake: base.stake ?? row.stake,
    odd: base.odd ?? row.odd,
    status: base.status || row.status || 'aberta',
    lucro: base.lucro ?? row.lucro,
    placarFinal: base.placarFinal || row.placar_final || null,
    golIntervalo: base.golIntervalo ?? row.gol_intervalo,
    placarIntervalo: base.placarIntervalo || row.placar_intervalo || null,
    em: base.em || row.em
  };
}

function linhaDaEntrada(item) {
  return {
    id: String(item.id),
    metodo: item.metodo,
    fixture_id: Number(item.fixtureId) || null,
    liga: item.liga || null,
    casa: item.casa || null,
    fora: item.fora || null,
    minuto: item.minuto ?? null,
    placar: item.placar || null,
    gols: item.gols ?? null,
    xg: item.xg ?? null,
    no_alvo: item.noAlvo ?? null,
    stake: item.stake ?? null,
    odd: item.odd ?? null,
    status: item.status || 'aberta',
    lucro: item.lucro ?? null,
    placar_final: item.placarFinal || null,
    gol_intervalo: item.golIntervalo ?? null,
    placar_intervalo: item.placarIntervalo || null,
    entrada: item,
    em: item.em || new Date().toISOString(),
    atualizado_em: new Date().toISOString()
  };
}

function tabelaFaltando(error) {
  const texto = `${error?.code || ''} ${error?.message || ''}`;
  return error?.code === 'PGRST205' || /could not find the table|schema cache/i.test(texto);
}

async function lerTabela() {
  if (tabelaAusente) return [];
  const { data, error } = await supabase.from(TABELA_SHADOW).select('*').limit(2000);
  if (error) {
    if (tabelaFaltando(error)) {
      tabelaAusente = true;
      if (!avisoTabela) {
        avisoTabela = true;
        console.warn('[SHADOW] tabela shadow_lab ausente. Rode supabase/shadow_lab.sql no SQL Editor. A auditoria segue em apostas (__shadow_lab__) até a tabela existir.');
      }
    } else {
      console.warn(`[SHADOW] leitura: ${error.message}`);
    }
    return [];
  }
  return (data || []).map(entradaDaLinha).filter(entradaValida);
}

async function lerSentinela() {
  const { data, error } = await supabase
    .from('apostas')
    .select('metricas_resumo')
    .eq('mercado', MERCADO_SENTINELA)
    .limit(1);
  if (error) {
    console.warn(`[SHADOW] sentinela: ${error.message}`);
    return [];
  }
  const bruto = data?.[0]?.metricas_resumo;
  let pacote = bruto;
  if (typeof bruto === 'string') {
    try { pacote = JSON.parse(bruto); } catch { return []; }
  }
  return Array.isArray(pacote?.entradas) ? pacote.entradas.filter(entradaValida) : [];
}

let avisoRls = false;

async function gravarTabela(entradas) {
  if (tabelaAusente || !entradas.length) return tabelaAusente ? false : true;
  const { error } = await supabase.from(TABELA_SHADOW).upsert(entradas.map(linhaDaEntrada), { onConflict: 'id' });
  if (!error) return true;
  if (tabelaFaltando(error)) {
    tabelaAusente = true;
    if (!avisoTabela) {
      avisoTabela = true;
      console.warn('[SHADOW] tabela shadow_lab ausente. Rode supabase/shadow_lab.sql no SQL Editor. A auditoria segue em apostas (__shadow_lab__) até a tabela existir.');
    }
    return false;
  }
  if (error.code === '42501') {
    if (!avisoRls) {
      avisoRls = true;
      console.warn('[SHADOW] shadow_lab recusou a gravação (RLS). O livro segue na sentinela __shadow_lab__, a mesma origem lida pelo card.');
    }
    return false;
  }
  console.warn(`[SHADOW] upsert: ${error.message}`);
  return false;
}

async function gravarSentinela(entradas) {
  const metricas = { entradas };
  const existente = await supabase.from('apostas').select('id').eq('mercado', MERCADO_SENTINELA).limit(1);
  if (existente.error) throw new Error(existente.error.message);
  if (existente.data?.[0]?.id != null) {
    const atualizado = await supabase
      .from('apostas')
      .update({ metricas_resumo: metricas, updated_at: new Date().toISOString() })
      .eq('id', existente.data[0].id);
    if (atualizado.error) throw new Error(atualizado.error.message);
    return;
  }
  const corpo = {
    jogo: MERCADO_SENTINELA,
    mercado: MERCADO_SENTINELA,
    status: 'PENDENTE',
    metricas_resumo: metricas
  };
  let ultimo = 'Não foi possível gravar a auditoria shadow.';
  for (let tentativa = 0; tentativa < 5; tentativa += 1) {
    const criado = await supabase.from('apostas').insert(corpo);
    if (!criado.error) return;
    ultimo = criado.error.message || ultimo;
    const citada = String(ultimo).match(/'([^']+)'/);
    const coluna = citada ? citada[1] : '';
    if (!coluna || !Object.prototype.hasOwnProperty.call(corpo, coluna)) break;
    delete corpo[coluna];
  }
  throw new Error(ultimo);
}

export function ehSentinelaShadow(linha) {
  const mercado = String(linha?.mercado || linha?.market || linha?.marketType || '');
  const jogo = String(linha?.jogo || linha?.match || '');
  return mercado === MERCADO_SENTINELA || jogo === MERCADO_SENTINELA;
}

export async function lerEntradasShadow() {
  const [nuvem, sentinela] = await Promise.all([lerTabela(), lerSentinela()]);
  const disco = lerArquivo();
  const bruto = mesclarEntradas([disco, sentinela, nuvem]);
  const entradas = semAmostraAntigaU(bruto);
  const amostraSuja = bruto.some((item) => item?.metodo === 'U' && !entradaUCalibrada(item));
  if (amostraSuja || entradas.length !== bruto.length) await salvarEntradasShadow(entradas);
  return entradas;
}

export async function salvarEntradasShadow(entradas) {
  const lista = semAmostraAntigaU(mesclarEntradas([entradas]));
  const naTabela = await gravarTabela(lista);
  try {
    await gravarSentinela(lista);
  } catch (erro) {
    if (!naTabela) throw erro;
    console.warn(`[SHADOW] sentinela: ${erro.message}`);
  }
  return lista;
}
