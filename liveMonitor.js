/**
- Monitor ao vivo de Over 1.5 e Over 2.5.
- 1º tempo: 20, 30, 35 e 40 (±1 min). 2º tempo: 46, 48 (se o intervalo atrasar), 55, 57, 59, 61, 63 e 65.
 */

import dns from 'node:dns';
dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
dns.setDefaultResultOrder('ipv4first');

import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { supabase as supabaseApostas } from './lib/supabase.js';
import { buscarLinhaIdentica } from './lib/apostasSupabase.js';
import { apostaExcluida } from './lib/apostasExcluidas.js';
import { entradaUCalibrada, favoritoAbriu2x0, favoritoLayGoleada, janelaEntradaShadowL, lerEntradasShadow, ligaBloqueadaShadowU, ODD_FALLBACK_S1, ODD_FALLBACK_S2, ODD_FALLBACK_U, oddEntradaShadowU, oddEntradaShadowU28, oddLayEntradaShadowL, oddLayGoleadaDe, qualificaShadowL, qualificaShadowS1, qualificaShadowS2, qualificaShadowU, qualificaShadowU28, RESPONSABILIDADE_L, resultadoShadowL, resultadoShadowS1, resultadoShadowS2, resultadoShadowU, resultadoShadowU28, salvarEntradasShadow, STAKE_S1, STAKE_S2 } from './lib/shadowLab.js';
import {
  BANCA_INICIAL_BRL,
  STAKE_METODO_F,
  ODD_METODO_F,
  lucroGreenMetodoF,
  lucroRedMetodoF,
  formatarBrl,
  stakeDoisPorCento
} from './lib/faseQuantBrl.js';
import { parecerTecnicoMetodoF } from './lib/geminiParecerF.js';
import { createClient } from '@supabase/supabase-js';
import { LIGAS_OFICIAIS } from './ligasOficiais.js';
const getLaybackMarketData = async () => null;
const { deveIgnorarPartida } = createRequire(import.meta.url)('./services/filtroLigas.js');

const TABELA_APOSTAS = 'apostas';
const ARQUIVO_SEM_API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'layback_sem_api.json');
const chavesSemApi = new Set();
const avisadosLayback = new Set();

function chaveSemApi(aposta) {
  const limpar = (valor) => String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+vs\.?\s+/g, ' x ')
    .replace(/\s+/g, ' ')
    .trim();
  const jogo = limpar(aposta?.match || aposta?.jogo || aposta?.partida);
  const mercado = limpar(aposta?.market || aposta?.mercado);
  if (!jogo || !mercado) return '';
  return `${jogo}|${mercado}`;
}

function carregarChavesSemApi() {
  try {
    const bruto = JSON.parse(fs.readFileSync(ARQUIVO_SEM_API, 'utf8'));
    (Array.isArray(bruto) ? bruto : []).forEach((item) => {
      if (typeof item === 'string' && item) chavesSemApi.add(item);
    });
  } catch {
    /* o arquivo nasce na primeira entrada manual da LayBack */
  }
}

export function marcarSemApi(aposta) {
  const chave = chaveSemApi(aposta);
  if (!chave) return;
  carregarChavesSemApi();
  chavesSemApi.add(chave);
  fs.writeFileSync(ARQUIVO_SEM_API, JSON.stringify([...chavesSemApi], null, 2));
}

export function apostaSemApi(aposta) {
  if (aposta?.semApi === true || aposta?.sem_api === true) return true;
  const chave = chaveSemApi(aposta);
  return chave !== '' && chavesSemApi.has(chave);
}

carregarChavesSemApi();
const ARQUIVO_LIVE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'public', 'live_status.json');
const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
const supabaseKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();

let supabaseIndisponivelAte = 0;

function pausarSupabase() {
  supabaseIndisponivelAte = Date.now() + 60000;
}

async function fetchSupabase(entrada, opcoes = {}) {
  if (Date.now() < supabaseIndisponivelAte) {
    return new Response(JSON.stringify({ message: 'ETIMEDOUT', code: 'fetch_failed' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  const controlador = new AbortController();
  const timer = setTimeout(() => controlador.abort(), 4000);
  if (opcoes.signal) {
    if (opcoes.signal.aborted) controlador.abort();
    else opcoes.signal.addEventListener('abort', () => controlador.abort(), { once: true });
  }
  try {
    return await fetch(entrada, { ...opcoes, signal: controlador.signal });
  } catch (erro) {
    pausarSupabase();
    const causa = erro?.name === 'AbortError' ? 'ETIMEDOUT' : (erro?.cause?.message || erro?.message || 'fetch failed');
    return new Response(JSON.stringify({ message: causa, code: 'fetch_failed' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  } finally {
    clearTimeout(timer);
  }
}

const supabase = (supabaseUrl.startsWith('http') && supabaseKey)
  ? createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchSupabase }
    })
  : null;

function clienteApostas() {
  if (Date.now() < supabaseIndisponivelAte) return null;
  return supabase || supabaseApostas;
}

function falhaDeRede(mensagem) {
  return /ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|fetch failed|fetch_failed|getaddrinfo|sem rede/i.test(String(mensagem || ''));
}

function gravarEstadoLocal(watch, snapshot, marco, decisao) {
  const casa = Number(snapshot?.golsCasa) || 0;
  const fora = Number(snapshot?.golsFora) || 0;
  const status = watch.flag_jogo_esfriou
    ? 'JOGO_ESFRIOU'
    : (decisao?.statusMonitoramento || (MARCOS_2T.includes(marco) ? `MONITORANDO_${marco}` : 'MONITORANDO'));
  const metricas = metricasDoSnapshot(snapshot);
  let atual = { jogos: [] };
  try {
    atual = JSON.parse(fs.readFileSync(ARQUIVO_LIVE, 'utf8'));
  } catch (_) { /* o ficheiro nasce na primeira falha de rede */ }
  const jogos = Array.isArray(atual.jogos) ? atual.jogos : [];
  const linha = {
    id: watch.nuvemId ?? null,
    partida: watch.match,
    fixture_id: watch.fixtureId ?? null,
    minuto_atual: marco,
    placar: `${casa}-${fora}`,
    status_monitoramento: status,
    metricas_resumo: metricas,
    pontosPressao: Array.isArray(watch.pontosPressao) ? watch.pontosPressao : [],
    flag_jogo_esfriou: watch.flag_jogo_esfriou === true,
    updated_at: new Date().toISOString()
  };
  const indice = jogos.findIndex((item) => (
    (linha.fixture_id != null && String(item.fixture_id) === String(linha.fixture_id))
    || item.partida === linha.partida
  ));
  if (indice >= 0) jogos[indice] = linha;
  else jogos.push(linha);
  fs.mkdirSync(path.dirname(ARQUIVO_LIVE), { recursive: true });
  fs.writeFileSync(ARQUIVO_LIVE, JSON.stringify({ updated_at: linha.updated_at, jogos }, null, 2));
}

const MARCOS_1T = [20, 30, 35, 40];
const MARCOS_HT = [46, 48];
const MARCOS_2T = [55, 57, 59, 61, 63, 65];
const MARCOS_ATIVOS = MARCOS_2T;
const INTERVALO_HT_MIN = 15;

function textoMercado(aposta) {
  return `${aposta?.market || ''} ${aposta?.marketType || ''} ${aposta?.tipo || ''} ${aposta?.mercado || ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function linhaDeGols(aposta, linha) {
  const texto = textoMercado(aposta).toLowerCase();
  const numero = String(linha).replace('.', '[.,]');
  return new RegExp(`(?:over|acima\\s+de|acima)\\s*${numero}(?!\\d)`, 'i').test(texto);
}

export function ehEntradaOver15(aposta) {
  return linhaDeGols(aposta, '1.5');
}

export function ehEntradaOver25(aposta) {
  return linhaDeGols(aposta, '2.5');
}

export function ehEntradaMonitorada(aposta) {
  return ehEntradaOver15(aposta) || ehEntradaOver25(aposta);
}

export function rotuloMercadoMonitorado(aposta) {
  if (ehEntradaOver25(aposta)) return 'Over 2.5';
  if (ehEntradaOver15(aposta)) return 'Over 1.5';
  return 'Over';
}

export function partidaDaAposta(aposta) {
  const partes = String(aposta?.match || '').split(/\s+x\s+/i);
  if (partes.length < 2) return null;
  return { home: partes[0].trim(), away: partes.slice(1).join(' x ').trim() };
}

function partidaIgnorada(aposta) {
  const times = partidaDaAposta(aposta);
  return deveIgnorarPartida(
    aposta?.league || aposta?.liga || '',
    times?.home || aposta?.home || '',
    times?.away || aposta?.away || ''
  );
}

function confrontoIgnorado(jogo) {
  return deveIgnorarPartida(jogo?.league || jogo?.liga || '', jogo?.home, jogo?.away);
}

function normalizarNome(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(fc|cf|sc|ac|as|ec|cd|ud|fk|sk|afc|cfc)\b/g, '')
    .replace(/\b(women|woman|feminino|feminina|ladies|lady|femenino|femenina|frau|frauen)\b/g, '')
    .replace(/\bcologne\b/g, 'koln')
    .replace(/\bcolonia\b/g, 'koln')
    .replace(/\bkoeln\b/g, 'koln')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function nomesCompativeis(a, b) {
  const esquerda = normalizarNome(a);
  const direita = normalizarNome(b);
  if (!esquerda || !direita) return false;
  if (esquerda === direita || esquerda.includes(direita) || direita.includes(esquerda)) return true;
  const chaves = (nome) => nome.split(' ').filter((parte) => parte.length >= 4);
  const tokensA = chaves(esquerda);
  const tokensB = chaves(direita);
  if (!tokensA.length || !tokensB.length) return false;
  return tokensA.some((token) => tokensB.some((outro) => outro.includes(token) || token.includes(outro)));
}

export function fixtureValido(id) {
  return fixtureIdParaColuna(id) != null;
}

export function idLinhaSupabase(id) {
  const texto = String(id ?? '').trim();
  if (!/^\d+$/.test(texto)) return null;
  const numero = Number(texto);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

export function fixtureIdParaColuna(valor) {
  if (typeof valor === 'number') {
    return Number.isSafeInteger(valor) && valor > 0 ? valor : null;
  }
  const texto = String(valor ?? '').trim();
  if (!texto || /[a-z]/i.test(texto)) return null;
  const digitos = texto.replace(/\D/g, '');
  if (!digitos || digitos !== texto) return null;
  const numero = Number(digitos);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

const cacheFixturesDia = new Map();
const CACHE_DIA_MS = 5 * 60 * 1000;

export function dataConsultaFixture(aposta, agoraMs = Date.now()) {
  const local = String(aposta?.date || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(local)) return local;
  const criado = Date.parse(aposta?.createdAt || aposta?.created_at || '');
  if (Number.isFinite(criado)) return diaEmSaoPaulo(criado);
  return diaEmSaoPaulo(agoraMs);
}

export async function listarFixturesComCache(data, listarDia, agoraMs = Date.now(), opcoes = {}) {
  const chave = String(data || '');
  const salvo = cacheFixturesDia.get(chave);
  if (!opcoes.ignorarCache && salvo && agoraMs - salvo.em < CACHE_DIA_MS) return salvo.jogos;
  const jogos = await listarDia(chave);
  const lista = Array.isArray(jogos) ? jogos : [];
  cacheFixturesDia.set(chave, { em: agoraMs, jogos: lista });
  return lista;
}

export function localizarFixture(jogos, mandante, visitante) {
  const candidatos = (Array.isArray(jogos) ? jogos : []).filter((jogo) => (
    nomesCompativeis(jogo?.home, mandante) && nomesCompativeis(jogo?.away, visitante)
  ));
  return candidatos.find((jogo) => !fixtureEncerrado(jogo?.status)) || candidatos[0] || null;
}

export async function garantirFixtureId(aposta, dependencias) {
  const times = partidaDaAposta(aposta);
  if (deveIgnorarPartida(aposta?.league || aposta?.liga || '', times?.home || '', times?.away || '')) return null;
  const fixtureInformado = fixtureIdParaColuna(aposta?.fixtureId || aposta?.fixture_id);
  if (fixtureInformado != null) {
    return { fixtureId: fixtureInformado, kickoff: aposta.kickoff || null };
  }
  const listarDia = dependencias?.listarDia;
  if (!times || typeof listarDia !== 'function') return null;
  const agoraMs = dependencias.agora ? dependencias.agora() : Date.now();
  const datas = [dataConsultaFixture(aposta, agoraMs)];
  const hoje = diaEmSaoPaulo(agoraMs);
  if (!datas.includes(hoje)) datas.push(hoje);
  let jogo = null;
  for (const data of datas) {
    let jogos = [];
    try {
      jogos = (await listarFixturesComCache(data, listarDia, agoraMs)).filter((jogo) => !confrontoIgnorado(jogo));
    } catch (erro) {
      console.log('[CARPINA] Erro na API-Football ao listar os jogos do dia:', erro.message);
      continue;
    }
    jogo = localizarFixture(jogos, times.home, times.away);
    if (jogo && preJogoAtrasado(jogo, agoraMs)) {
      try {
        const frescos = (await listarFixturesComCache(data, listarDia, agoraMs, { ignorarCache: true })).filter((item) => !confrontoIgnorado(item));
        jogo = localizarFixture(frescos, times.home, times.away) || jogo;
      } catch (erro) {
        console.log('[CARPINA] Erro na API-Football ao atualizar o jogo atrasado:', erro.message);
      }
    }
    if (jogo && statusEmAndamento(jogo)) break;
  }
  if (!statusEmAndamento(jogo) && typeof dependencias.listarAoVivo === 'function') {
    try {
      const aoVivo = (await dependencias.listarAoVivo()).filter((item) => !confrontoIgnorado(item));
      const fresco = localizarFixture(aoVivo, times.home, times.away);
      if (fresco && statusEmAndamento(fresco)) jogo = fresco;
    } catch (erro) {
      console.log('[CARPINA] Erro na API-Football ao listar os jogos ao vivo:', erro.message);
    }
  }
  if (!fixtureValido(jogo?.fixtureId)) return null;
  const idNuvem = idLinhaSupabase(aposta.nuvemId ?? aposta.id);
  if (idNuvem != null && typeof dependencias.gravarFixture === 'function') {
    await dependencias.gravarFixture(idNuvem, jogo.fixtureId);
  }
  console.log(`[CARPINA AUTO-LINK] Jogo "${times.home} x ${times.away}" vinculado com sucesso ao fixture ID ${jogo.fixtureId}`);
  return { fixtureId: Number(jogo.fixtureId), kickoff: jogo.kickoff || null };
}

export function minutoPeloKickoff(kickoffMs, agoraMs) {
  const minuto = (agoraMs - kickoffMs) / 60000;
  if (!Number.isFinite(minuto)) return null;
  if (minuto < 47) return minuto;
  if (minuto < 47 + INTERVALO_HT_MIN) return 45;
  return 45 + (minuto - (47 + INTERVALO_HT_MIN));
}

export function minutoDoAcompanhamento(watch, agoraMs) {
  if (watch?.ancora?.em && Number.isFinite(watch.ancora.elapsed)) {
    const desde = (agoraMs - watch.ancora.em) / 60000;
    if (watch.ancora.status === 'HT') {
      if (desde < INTERVALO_HT_MIN) return 45;
      return 45 + (desde - INTERVALO_HT_MIN);
    }
    return watch.ancora.elapsed + Math.max(0, desde);
  }
  if (!watch?.kickoff) return null;
  return minutoPeloKickoff(new Date(watch.kickoff).getTime(), agoraMs);
}

export function fixtureEncerrado(status) {
  const texto = String(status || '').toUpperCase();
  if (!texto) return false;
  if (texto.includes('MATCH FINISHED')) return true;
  if (/CANCEL|ABANDON/.test(texto)) return true;
  return /(^|[^A-Z])(FT|AET|PEN|CANC|ABD)([^A-Z]|$)/.test(texto);
}

export function acompanhamentoEncerrado(minuto, elapsed) {
  if (Number.isFinite(minuto) && minuto >= 72) return true;
  if (Number.isFinite(Number(elapsed)) && Number(elapsed) > 71) return true;
  return false;
}

function diaEmSaoPaulo(ms) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(ms));
}

export function diaDaAposta(aposta, watch) {
  const kickoff = watch?.kickoff ? Date.parse(watch.kickoff) : NaN;
  if (Number.isFinite(kickoff)) return diaEmSaoPaulo(kickoff);
  const local = String(aposta?.date || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(local)) return local;
  const criado = Date.parse(aposta?.createdAt || aposta?.created_at || '');
  if (Number.isFinite(criado)) return diaEmSaoPaulo(criado);
  return null;
}

export function statusCurto(snapshot) {
  const direto = String(snapshot?.statusShort || '').trim().toUpperCase();
  if (direto) return direto;
  return String(snapshot?.status || '').trim().toUpperCase().split(/\s+/)[0] || '';
}

export function horaDoKickoff(iso) {
  const data = new Date(iso || '');
  if (Number.isNaN(data.getTime())) return null;
  return data.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo'
  });
}

const STATUS_EM_ANDAMENTO = new Set(['1H', '2H', 'HT', 'LIVE', 'ET', 'BT', 'INT', 'P']);

export function statusEmAndamento(snapshot) {
  return STATUS_EM_ANDAMENTO.has(statusCurto(snapshot));
}

function timestampInicioApi(snapshot) {
  const bruto = Number(snapshot?.timestamp ?? snapshot?.fixture?.timestamp);
  if (Number.isFinite(bruto) && bruto > 0) return bruto > 1e12 ? bruto : bruto * 1000;
  const iso = Date.parse(snapshot?.kickoff || '');
  return Number.isFinite(iso) ? iso : null;
}

export function preJogoAtrasado(snapshot, agoraMs = Date.now()) {
  const curto = statusCurto(snapshot);
  if (curto && curto !== 'NS' && curto !== 'TBD') return false;
  const kickoff = Date.parse(snapshot?.kickoff || '');
  return Number.isFinite(kickoff) && agoraMs >= kickoff;
}

export function snapshotDoFeed1win(jogo, agoraMs = Date.now()) {
  if (!jogo?.aoVivo) return null;
  const kickoffMs = Date.parse(jogo.kickoff || '');
  if (!Number.isFinite(kickoffMs) || agoraMs < kickoffMs) return null;
  const minutoBruto = (agoraMs - kickoffMs) / 60000;
  let statusShort = '1H';
  let elapsed = minutoBruto;
  if (minutoBruto >= 47 && minutoBruto < 47 + INTERVALO_HT_MIN) {
    statusShort = 'HT';
    elapsed = 45;
  } else if (minutoBruto >= 47 + INTERVALO_HT_MIN) {
    statusShort = '2H';
    elapsed = 45 + (minutoBruto - (47 + INTERVALO_HT_MIN));
  }
  return {
    fixtureId: null,
    status: statusShort,
    statusShort,
    elapsed: Math.floor(elapsed),
    kickoff: new Date(kickoffMs).toISOString(),
    home: jogo.home || '',
    away: jogo.away || '',
    homeAttacks1win: jogo.homeAttacks ?? null,
    awayAttacks1win: jogo.awayAttacks ?? null,
    homeDangerousAttacks: jogo.homeDangerous ?? null,
    awayDangerousAttacks: jogo.awayDangerous ?? null,
    homeMomentum: jogo.homeMomentum ?? null,
    awayMomentum: jogo.awayMomentum ?? null,
    golsCasa: null,
    golsFora: null,
    placarConhecido: false,
    fonte: '1win'
  };
}

export function linhaRelogio(match, snapshot) {
  const curto = statusCurto(snapshot);
  const hora = horaDoKickoff(snapshot?.kickoff);
  if (curto === 'NS' && hora) {
    return `Monitorando jogo: ${match} | Minuto atual na API: Pré-jogo (Inicia às ${hora}) | Status: Silêncio até 20'`;
  }
  if (['1H', 'HT', '2H', 'ET', 'BT', 'LIVE', 'INT', 'P'].includes(curto)) {
    const minuto = Number(snapshot?.elapsed);
    const texto = Number.isFinite(minuto) ? `${minuto}'` : 'sem cronômetro';
    return `Monitorando jogo: ${match} | Minuto atual na API: ${texto} | Status: Em andamento`;
  }
  return `Monitorando jogo: ${match} | Minuto atual na API: Pré-jogo | Status: Aguardando Início (NS)`;
}

const MARCOS_RELOGIO = new Set([20, 30, 35, 40, 46, 55, 60]);

export function apostaAnteriorAHoje(aposta, watch, hoje) {
  const dia = diaDaAposta(aposta, watch);
  return Boolean(dia && hoje && dia < hoje);
}

export function marcoDevido(minuto, feitos, precisaRetry48) {
  if (!Number.isFinite(minuto) || minuto >= 72) return null;
  const feitosSet = feitos instanceof Set ? feitos : new Set(feitos || []);
  if (minuto < MARCOS_HT[0]) {
    for (const marco of MARCOS_1T) {
      if (minuto >= marco - 1 && minuto < marco + 2 && !feitosSet.has(marco)) return marco;
    }
    return null;
  }
  if (minuto < 48) return feitosSet.has(46) ? null : 46;
  if (minuto < 55) {
    if (minuto >= 48 && minuto < 50 && !feitosSet.has(48)) return 48;
    if (precisaRetry48 && minuto >= 48 && minuto < 50 && !feitosSet.has(48)) return 48;
    return null;
  }
  for (const marco of MARCOS_ATIVOS) {
    if (minuto >= marco && minuto < marco + 2 && !feitosSet.has(marco)) return marco;
  }
  if (minuto >= 70 && minuto < 72 && !feitosSet.has(70)) return 70;
  return null;
}

function textoIntervalo(totalXg, totalShotsOnTarget) {
  return `🚨 OVER CARPINA 2.5 [INTERVALO]: Jogo Frio identificado (0x0, xG: ${totalXg}, Chutes no Gol: ${totalShotsOnTarget}). Recomendado CASH OUT imediato no intervalo.`;
}

export function decidirCarpina(snapshot, marco, mercado) {
  const golsCasa = Number(snapshot?.golsCasa);
  const golsFora = Number(snapshot?.golsFora);
  const casa = Number.isFinite(golsCasa) ? golsCasa : 0;
  const fora = Number.isFinite(golsFora) ? golsFora : 0;
  const totalGols = casa + fora;
  const elapsed = Number(snapshot?.elapsed);
  const minuto = Number.isFinite(elapsed) ? elapsed : marco;
  const status = String(snapshot?.status || '');
  const over15 = ehEntradaOver15({ market: mercado }) && !ehEntradaOver25({ market: mercado });

  if (over15 && totalGols >= 2) {
    return { acao: 'green', encerrar: true, statusMonitoramento: 'GREEN_TOTAL', mensagem: '✅ GREEN CONFIRMADO NO OVER 1.5!' };
  }

  if (totalGols >= 3) {
    return { acao: 'green', encerrar: true, statusMonitoramento: 'GREEN_TOTAL', mensagem: '✅ GREEN CONFIRMADO NO OVER 2.5!' };
  }

  if (MARCOS_1T.includes(marco)) {
    return decidirPrimeiroTempo(snapshot, casa, fora, totalGols, marco);
  }

  const auditoriaIntervalo = marco === 46 || marco === 48;
  if (auditoriaIntervalo && status !== 'HT') {
    return { acao: 'retry-intervalo', encerrar: false, mensagem: null };
  }

  if (auditoriaIntervalo && status === 'HT') {
    if (casa === 0 && fora === 0) {
      const homeXg = Number(snapshot?.homeXg);
      const awayXg = Number(snapshot?.awayXg);
      const homeShots = Number(snapshot?.homeShotsOnTarget);
      const awayShots = Number(snapshot?.awayShotsOnTarget);
      const dadosCompletos = [homeXg, awayXg, homeShots, awayShots].every(Number.isFinite);
      if (dadosCompletos) {
        const totalXg = Number((homeXg + awayXg).toFixed(2));
        const totalShotsOnTarget = homeShots + awayShots;
        if (totalXg < 0.8 && totalShotsOnTarget <= 2) {
          const mensagem = over15
            ? `🚨 OVER CARPINA 1.5 [INTERVALO]: Jogo Frio identificado (0x0, xG: ${totalXg}, Chutes no Gol: ${totalShotsOnTarget}). Recomendado CASH OUT imediato no intervalo.`
            : textoIntervalo(totalXg, totalShotsOnTarget);
          return { acao: 'cashout-intervalo', encerrar: true, statusMonitoramento: 'STOP_LOSS_RECOMENDADO', mensagem };
        }
      }
    }
    return { acao: 'manter', encerrar: false, mensagem: null };
  }

  if (minuto >= 60 && casa === 0 && fora === 0) {
    return {
      acao: 'stop-60',
      encerrar: true,
      statusMonitoramento: 'STOP_LOSS_RECOMENDADO',
      mensagem: over15
        ? '🛑 OVER CARPINA 1.5 [60 MINUTOS]: Partida segue 0x0. SAÍDA MANDATÓRIA (Stop-Loss). Encerrar aposta agora para resgatar valor residual.'
        : '🛑 OVER CARPINA 2.5 [60 MINUTOS]: Partida segue 0x0. SAÍDA MANDATÓRIA (Stop-Loss). Encerrar aposta agora para resgatar valor residual.'
    };
  }

  if (minuto >= 65 && totalGols === 1 && ((casa === 1 && fora === 0) || (casa === 0 && fora === 1))) {
    return {
      acao: 'stop-65',
      encerrar: true,
      statusMonitoramento: 'STOP_LOSS_RECOMENDADO',
      mensagem: over15
        ? '💰 OVER CARPINA 1.5 [65 MINUTOS - LIMITE MÁXIMO]: Placar 1 gol no minuto 65. SAÍDA MANDATÓRIA. Momento de maior liquidez para resgate (35% a 45% da stake). Não segurar além deste minuto!'
        : '💰 OVER CARPINA 2.5 [65 MINUTOS - LIMITE MÁXIMO]: Placar 1 gol no minuto 65. SAÍDA MANDATÓRIA. Momento de maior liquidez para resgate (35% a 45% da stake). Não segurar além deste minuto!'
    };
  }

  if (marco === 70 || minuto >= 70) {
    return { acao: 'encerrar-70', encerrar: true, statusMonitoramento: 'ENCERRADO_70', mensagem: null };
  }
  return {
    acao: 'seguir',
    encerrar: false,
    mensagem: null,
    statusMonitoramento: MARCOS_2T.includes(marco) ? `MONITORANDO_${marco}` : 'MONITORANDO'
  };
}

function decidirPrimeiroTempo(snapshot, casa, fora, totalGols, marco) {
  const homeXg = Number(snapshot?.homeXg);
  const awayXg = Number(snapshot?.awayXg);
  const homeShots = Number(snapshot?.homeShotsOnTarget);
  const awayShots = Number(snapshot?.awayShotsOnTarget);
  const xgTotal = [homeXg, awayXg].every(Number.isFinite) ? homeXg + awayXg : null;
  const chutes = [homeShots, awayShots].every(Number.isFinite) ? homeShots + awayShots : null;
  const risco_stoploss = marco === 20 && riscoStopLossPrecoce(snapshot, minutoParaRisco(snapshot, marco));
  if (risco_stoploss) {
    return {
      acao: 'stop-loss-1t',
      encerrar: false,
      risco_stoploss: true,
      statusMonitoramento: 'STOP_LOSS_RECOMENDADO',
      mensagem: "Ritmo baixo aos 20'-25' (0x0, xG baixo). Encerrar posição (-20% a -25% de perda controlada)."
    };
  }
  if (totalGols >= 1) {
    return {
      acao: 'take-profit-1t',
      encerrar: false,
      statusMonitoramento: 'TAKE_PROFIT_PRONTO',
      mensagem: 'Gol no 1T! Sugestão: Cashout defensivo (+20% a +30%) ou manter se xG > 1.2'
    };
  }
  if (casa === 0 && fora === 0 && xgTotal != null && xgTotal < 0.35 && chutes != null && chutes <= 1) {
    return {
      acao: 'stop-loss-1t',
      encerrar: false,
      statusMonitoramento: 'STOP_LOSS_RECOMENDADO',
      mensagem: "Ritmo baixo aos 20'-25' (0x0, xG baixo). Encerrar posição (-20% a -25% de perda controlada)."
    };
  }
  return {
    acao: 'pressao-1t',
    encerrar: false,
    statusMonitoramento: 'PRESSAO_ALTA_1T',
    mensagem: "0x0 com volume alto. Manter posição até 30'."
  };
}

function metricasDoSnapshot(snapshot) {
  const homeXg = Number(snapshot?.homeXg);
  const awayXg = Number(snapshot?.awayXg);
  const homeShots = Number(snapshot?.homeShotsOnTarget);
  const awayShots = Number(snapshot?.awayShotsOnTarget);
  const xg = [homeXg, awayXg].every(Number.isFinite) ? Number((homeXg + awayXg).toFixed(2)) : null;
  const chutes = [homeShots, awayShots].every(Number.isFinite) ? homeShots + awayShots : null;
  const cantosCasa = Number(snapshot?.homeCorners);
  const cantosFora = Number(snapshot?.awayCorners);
  const cantos = [cantosCasa, cantosFora].every(Number.isFinite) ? cantosCasa + cantosFora : null;
  const pressaoCasa = calcularIndicePressao({ rematesAlvo: Number.isFinite(homeShots) ? homeShots : 0, cantos: Number.isFinite(cantosCasa) ? cantosCasa : 0 });
  const pressaoFora = calcularIndicePressao({ rematesAlvo: Number.isFinite(awayShots) ? awayShots : 0, cantos: Number.isFinite(cantosFora) ? cantosFora : 0 });
  return { xg, chutes_alvo: chutes, cantos, pressao_relativa: Number((pressaoCasa - pressaoFora).toFixed(2)) };
}

function valorOuTraco(valor, casas) {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return '—';
  return casas == null ? String(numero) : numero.toFixed(casas);
}

function classificacaoRitmo(decisao) {
  if (decisao?.acao === 'green' || decisao?.statusMonitoramento === 'GREEN_TOTAL') return 'GREEN';
  if (decisao?.acao === 'take-profit-1t') return 'Gol no jogo — pressão ofensiva';
  if (decisao?.acao === 'stop-loss-1t') return 'Ritmo baixo';
  if (decisao?.acao === 'pressao-1t') return 'Pressão alta';
  return 'Em leitura';
}

export function mensagemRadar1T({ minuto, mandante, visitante, golsCasa, golsFora, mercado, snapshot, decisao }) {
  const xgCasa = Number(snapshot?.homeXg);
  const xgFora = Number(snapshot?.awayXg);
  const xgTotal = [xgCasa, xgFora].every(Number.isFinite) ? (xgCasa + xgFora).toFixed(2) : '—';
  return [
    `📊 RADAR SOFAPUNTER [MINUTO ${minuto}']`,
    `⚽ Partida: ${mandante} ${golsCasa} x ${golsFora} ${visitante}`,
    `🎯 Mercado Monitorado: ${mercado}`,
    `📈 xG Acumulado: ${xgTotal} (${valorOuTraco(xgCasa, 2)} vs ${valorOuTraco(xgFora, 2)})`,
    `🎯 Chutes no Alvo: ${valorOuTraco(snapshot?.homeShotsOnTarget)} vs ${valorOuTraco(snapshot?.awayShotsOnTarget)}`,
    `🚩 Escanteios: ${valorOuTraco(snapshot?.homeCorners)} vs ${valorOuTraco(snapshot?.awayCorners)}`,
    `⚡ Ritmo/Pressão: ${classificacaoRitmo(decisao)}`
  ].join('\n');
}

function chaveNotificacao(fixtureId, minuto) {
  return `notified_${fixtureId}_${minuto}`;
}

const notificacoesServidor = new Set();

export function reservarAvisoUnico(fixtureId, minuto, partida = '') {
  const idNumerico = fixtureId != null && String(fixtureId).trim() !== '' && String(fixtureId) !== 'null'
    ? String(fixtureId)
    : (normalizarNome(partida) || 'sem-fixture');
  const chave = chaveNotificacao(idNumerico, minuto);
  if (notificacoesServidor.has(chave)) return false;
  notificacoesServidor.add(chave);
  return true;
}

function bloquearTelegram(watch, motivo) {
  if (!(watch.bloqueiosTelegram instanceof Set)) watch.bloqueiosTelegram = new Set();
  if (watch.bloqueiosTelegram.has(motivo)) return;
  watch.bloqueiosTelegram.add(motivo);
  console.log(`[CARPINA] Telegram bloqueado: ${watch.match || 'partida'} — ${motivo}`);
}

export function riscoStopLossPrecoce(snapshot, minuto) {
  const minutoNum = Number(minuto);
  if (!Number.isFinite(minutoNum) || minutoNum < 20 || minutoNum > 25) return false;
  const casa = Number(snapshot?.golsCasa) || 0;
  const fora = Number(snapshot?.golsFora) || 0;
  if ((casa + fora) !== 0) return false;
  const homeXg = Number(snapshot?.homeXg);
  const awayXg = Number(snapshot?.awayXg);
  const homeShots = Number(snapshot?.homeShotsOnTarget);
  const awayShots = Number(snapshot?.awayShotsOnTarget);
  if (![homeXg, awayXg, homeShots, awayShots].every(Number.isFinite)) return false;
  const xG_total = homeXg + awayXg;
  const chutesNoAlvoTotal = homeShots + awayShots;
  return xG_total < 0.40 && chutesNoAlvoTotal <= 1;
}

export function minutoParaRisco(snapshot, marco) {
  const elapsed = Number(snapshot?.elapsed);
  if (marco === 20) {
    if (!Number.isFinite(elapsed)) return 20;
    if (elapsed >= 19 && elapsed < 20) return 20;
    return elapsed;
  }
  return Number.isFinite(elapsed) ? elapsed : marco;
}

function totaisOfensivos(snapshot) {
  const homeXg = Number(snapshot?.homeXg);
  const awayXg = Number(snapshot?.awayXg);
  const homeShots = Number(snapshot?.homeShotsOnTarget);
  const awayShots = Number(snapshot?.awayShotsOnTarget);
  return {
    xG_total: [homeXg, awayXg].every(Number.isFinite) ? (homeXg + awayXg).toFixed(2) : '—',
    chutesAlvoTotal: [homeShots, awayShots].every(Number.isFinite) ? String(homeShots + awayShots) : '—'
  };
}

const PARECER_STOP_LOCAL = [
  'O Over 1.5 e o Over 2.5 correm risco real de não bater neste volume.',
  'Stop-loss preventivo recomendado para encerrar e salvar a banca residual.'
].join('\n');

export function mensagemStopLoss20({ mandante, visitante, mercado, xG_total, chutesAlvoTotal, parecerGeminiStopLoss }) {
  return [
    "⚠️ ALERTA STOP-LOSS PREVENTIVO [MINUTO 20']",
    `⚽ Partida: ${mandante} 0 x 0 ${visitante}`,
    `🎯 Mercado: ${mercado}`,
    `📉 xG Acumulado: ${xG_total} | Chutes no Alvo: ${chutesAlvoTotal}`,
    `🚨 Parecer da I.A.: ${parecerGeminiStopLoss}`,
    "🔴 Recomendação Carpina: Saída defensiva sugerida se não houver finalização até os 30'."
  ].join('\n');
}

function dataDoRegistro(item) {
  const dataRegistro = item?.data || item?.created_at || new Date().toISOString();
  return dataRegistro;
}

function normalizarApostaNuvem(linha) {
  if (!linha) return null;
  const dataRegistro = dataDoRegistro(linha);
  const dia = String(dataRegistro).slice(0, 10);
  return {
    id: String(linha.id),
    nuvemId: linha.id,
    localBetId: null,
    match: linha.jogo || linha.partida || linha.evento || '',
    market: linha.mercado || '',
    odd: Number(linha.odd),
    stake: Number(linha.stake),
    status: String(linha.status || '').toUpperCase(),
    fixtureId: linha.fixture_id || null,
    date: /^\d{4}-\d{2}-\d{2}$/.test(dia) ? dia : null,
    createdAt: dataRegistro
  };
}

const COLUNAS_APOSTAS = 'id, jogo, mercado, odd, status, lucro, created_at';

function colunaAusente(erro) {
  const mensagem = String(erro?.message || erro || '');
  return /column .+ does not exist/i.test(mensagem)
    || /could not find the '.+' column/i.test(mensagem);
}

function erroColunaLucro(erro) {
  return colunaAusente(erro) && /lucro/i.test(String(erro?.message || erro || ''));
}

function statusSemLucro(status) {
  const normal = String(status || '').trim().toUpperCase();
  if (normal === 'GREEN') return 'green';
  if (normal === 'RED') return 'red';
  return String(status || '').trim();
}

async function consultarApostas(cliente, aplicarFiltro) {
  const tentar = async (colunas, ordenar) => {
    let consulta = aplicarFiltro(cliente.from(TABELA_APOSTAS).select(colunas));
    if (ordenar) consulta = consulta.order(ordenar, { ascending: false });
    return consulta;
  };

  let resultado = await tentar(COLUNAS_APOSTAS, 'created_at');
  if (resultado.error && colunaAusente(resultado.error) && /created_at/i.test(resultado.error.message)) {
    resultado = await tentar(COLUNAS_APOSTAS, 'id');
  }
  if (resultado.error && colunaAusente(resultado.error)) {
    console.log('[CARPINA] Coluna ausente na consulta; a ler todas as colunas:', resultado.error.message);
    resultado = await tentar('*', 'id');
    if (resultado.error && colunaAusente(resultado.error)) {
      resultado = await tentar('*', null);
    }
  }
  return resultado;
}

async function listarPendentesOver25(ehOver25) {
  const cliente = clienteApostas();
  if (!cliente) throw new Error('Supabase indisponível.');
  const { data, error } = await consultarApostas(
    cliente,
    (consulta) => consulta.eq('status', 'PENDENTE')
  );
  if (error) throw new Error(error.message);
  return (data || [])
    .map(normalizarApostaNuvem)
    .filter((aposta) => aposta && String(aposta.status || '').toUpperCase() === 'PENDENTE' && ehOver25(aposta));
}

async function garantirApostaPendente(aposta) {
  if (apostaExcluida(aposta)) {
    const erro = new Error('Aposta excluída da planilha.');
    erro.code = 'APOSTA_EXCLUIDA';
    throw erro;
  }
  const cliente = clienteApostas();
  if (!cliente) throw new Error('Supabase indisponível.');
  const existente = await buscarLinhaIdentica(cliente, aposta);
  if (existente?.id != null) return existente.id;
  const payload = {
    jogo: aposta.match,
    mercado: aposta.market,
    odd: Number(aposta.odd) || null,
    status: 'PENDENTE'
  };
  const liga = String(aposta.league || aposta.liga || '').trim();
  if (liga) {
    payload.league = liga;
    payload.liga = liga;
  }
  let ultimo = null;
  for (let tentativa = 0; tentativa < 4; tentativa += 1) {
    const resultado = await cliente.from(TABELA_APOSTAS).insert(payload).select('id').single();
    if (!resultado.error) return resultado.data.id;
    ultimo = resultado.error;
    const citada = String(ultimo.message || '').match(/'([^']+)'/);
    const coluna = citada ? citada[1] : '';
    if (!coluna || !Object.prototype.hasOwnProperty.call(payload, coluna)) break;
    delete payload[coluna];
  }
  throw new Error(ultimo?.message || 'INSERT recusado');
}

async function gravarFixture(id, fixtureId) {
  const cliente = clienteApostas();
  if (!cliente) return;
  const idLinha = idLinhaSupabase(id);
  const fixture = fixtureIdParaColuna(fixtureId);
  if (idLinha == null) {
    console.log(`[CARPINA] fixture_id não gravado: "${id}" não é a chave bigint de apostas.`);
    return;
  }
  if (fixture == null) {
    console.log(`[CARPINA] fixture_id ignorado (id sintético ou inválido): ${fixtureId}`);
    return;
  }
  let resultado = await cliente.from(TABELA_APOSTAS).update({
    fixture_id: fixture,
    updated_at: new Date().toISOString()
  }).eq('id', idLinha);
  if (resultado.error && colunaAusente(resultado.error)) {
    resultado = await cliente.from(TABELA_APOSTAS).update({ fixture_id: fixture }).eq('id', idLinha);
  }
  if (resultado.error) throw new Error(resultado.error.message);
}

async function encerrarApostaNuvem(id, { status, lucro }) {
  const cliente = clienteApostas();
  if (!cliente) return;
  const idLinha = idLinhaSupabase(id);
  const lucroNumero = Number(lucro);
  const lucroValido = Number.isFinite(lucroNumero) ? Number(lucroNumero.toFixed(2)) : null;
  if (idLinha == null) {
    console.log(`[CARPINA] Encerramento não enviado: "${id}" não é a chave bigint de apostas. Lucro local: ${lucroValido ?? 'n/d'}.`);
    return;
  }
  const payload = { status, updated_at: new Date().toISOString() };
  if (String(status).toUpperCase() === 'PENDENTE') payload.lucro = null;
  else if (lucroValido != null) payload.lucro = lucroValido;
  let resultado = await cliente.from(TABELA_APOSTAS).update(payload).eq('id', idLinha);
  if (resultado.error && (erroColunaLucro(resultado.error) || (payload.lucro !== undefined && colunaAusente(resultado.error)))) {
    const statusEnvio = statusSemLucro(status);
    console.log(`[CARPINA] Coluna lucro ausente em apostas. Lucro ${lucroValido ?? 'n/d'} registado só no log. Status enviado: ${statusEnvio}.`);
    resultado = await cliente.from(TABELA_APOSTAS).update({ status: statusEnvio }).eq('id', idLinha);
  }
  if (resultado.error) throw new Error(resultado.error.message);
}

async function gravarMarcoNoSupabase(watch, snapshot, marco, decisao) {
  const cliente = clienteApostas();
  if (!cliente) {
    gravarEstadoLocal(watch, snapshot, marco, decisao);
    return;
  }
  const casa = Number(snapshot?.golsCasa) || 0;
  const fora = Number(snapshot?.golsFora) || 0;
  const status = decisao?.statusMonitoramento || (MARCOS_2T.includes(marco) ? `MONITORANDO_${marco}` : 'MONITORANDO');
  const metricas = metricasDoSnapshot(snapshot);
  const agoraIso = new Date().toISOString();
  const fixtureNumerico = fixtureIdParaColuna(watch.fixtureId);
  const linha = {
    fixture_id: fixtureNumerico,
    minute: marco,
    minuto_atual: marco,
    placar: `${casa}-${fora}`,
    status_monitoramento: status,
    metricas_resumo: metricas,
    relative_pressure: metricas.pressao_relativa,
    home_shots_on_target: Number(snapshot?.homeShotsOnTarget) || 0,
    away_shots_on_target: Number(snapshot?.awayShotsOnTarget) || 0,
    updated_at: agoraIso
  };
  let gravou = false;
  if (fixtureNumerico != null) {
    const { error } = await cliente.from('match_timeline').upsert(linha, { onConflict: 'fixture_id,minute' });
    if (error && falhaDeRede(error.message)) {
      pausarSupabase();
      gravarEstadoLocal(watch, snapshot, marco, decisao);
      return;
    }
    if (error) {
      const inserido = await cliente.from('match_timeline').insert(linha);
      if (inserido.error && falhaDeRede(inserido.error.message)) {
        pausarSupabase();
        gravarEstadoLocal(watch, snapshot, marco, decisao);
        return;
      }
      if (!inserido.error) gravou = true;
    } else {
      gravou = true;
    }
  }
  const patch = {
    minuto_atual: marco,
    placar: `${casa}-${fora}`,
    status_monitoramento: status,
    metricas_resumo: metricas,
    updated_at: agoraIso
  };
  const idLinha = idLinhaSupabase(watch.nuvemId);
  const consulta = idLinha != null
    ? cliente.from(TABELA_APOSTAS).update(patch).eq('id', idLinha)
    : cliente.from(TABELA_APOSTAS).update(patch).eq('jogo', watch.match).eq('status', 'PENDENTE');
  const atualizado = await consulta;
  if (atualizado.error && falhaDeRede(atualizado.error.message)) {
    pausarSupabase();
    gravarEstadoLocal(watch, snapshot, marco, decisao);
    return;
  }
  if (atualizado.error) console.log('[Monitor 2.5] apostas não atualizou:', atualizado.error.message);
  else gravou = true;
  if (gravou) console.log("📡 [Monitor 2.5] Marco " + marco + "' atualizado no Supabase.");
}

async function gravarStatusAoVivo(watch, snapshot) {
  if (!statusEmAndamento(snapshot)) return;
  const minuto = Number(snapshot.elapsed);
  const casa = Number(snapshot.golsCasa);
  const fora = Number(snapshot.golsFora);
  const placarConhecido = snapshot.placarConhecido !== false && Number.isFinite(casa) && Number.isFinite(fora);
  const curto = statusCurto(snapshot);
  const assinatura = `${curto}|${Number.isFinite(minuto) ? Math.floor(minuto) : ''}|${placarConhecido ? `${casa}-${fora}` : ''}`;
  if (watch.ultimaAssinaturaNuvem === assinatura) return;
  const patch = {
    minuto_atual: Number.isFinite(minuto) ? Math.floor(minuto) : null,
    status_monitoramento: curto
  };
  if (placarConhecido) patch.placar = `${casa}-${fora}`;
  const cliente = clienteApostas();
  if (!cliente) {
    watch.ultimaAssinaturaNuvem = assinatura;
    return;
  }
  const idLinha = idLinhaSupabase(watch.nuvemId);
  const consulta = idLinha != null
    ? cliente.from(TABELA_APOSTAS).update(patch).eq('id', idLinha)
    : cliente.from(TABELA_APOSTAS).update(patch).eq('jogo', watch.match).eq('status', 'PENDENTE');
  const atualizado = await consulta;
  if (atualizado.error && falhaDeRede(atualizado.error.message)) pausarSupabase();
  else if (atualizado.error) console.log('[CARPINA] Status ao vivo não gravou:', atualizado.error.message);
  watch.ultimaAssinaturaNuvem = assinatura;
  const textoMinuto = Number.isFinite(minuto) ? `${Math.floor(minuto)}'` : 'sem cronômetro';
  console.log(`[CARPINA] ${watch.match} em andamento: ${curto} ${textoMinuto}`);
}

function lerJson(arquivo, fallback) {
  try {
    return JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  } catch (_) {
    return fallback;
  }
}

function gravarJson(arquivo, dados) {
  fs.writeFileSync(arquivo, JSON.stringify(dados, null, 2));
}

function lucroGreen(aposta) {
  const stake = Number(Number(aposta.stake).toFixed(2)) || 0;
  const odd = Number(aposta.odd) || 0;
  const profit = Number(((stake * odd) - stake).toFixed(2));
  return { stake, odd, profit, returnedAmount: stake * odd };
}

export function iniciarMonitorCarpina(opcoes) {
  const arquivoBets = opcoes.arquivoBets;
  const arquivoEstado = opcoes.arquivoEstado || path.resolve(path.dirname(arquivoBets), 'carpina_monitor.json');
  const consultarFixture = opcoes.consultarFixture;
  const listarDia = opcoes.listarDia;
  const resolverFixture = opcoes.garantirFixtureId || garantirFixtureId;
  const enviarTelegram = opcoes.enviarTelegram;
  const pedirParecerStopLoss = opcoes.pedirParecerStopLoss;
  const agora = opcoes.agora || (() => Date.now());
  const intervaloMs = opcoes.intervaloMs || 15000;
  const listarAoVivo = opcoes.listarAoVivo;
  const consultar1winAoVivo = opcoes.consultar1winAoVivo;
  const watches = new Map();
  const fixturesBloqueados = new Set();
  let timer = null;
  let cicloEmAndamento = false;
  let cacheAoVivoCiclo = null;
  let cache1winCiclo = null;

  const lerAoVivo = async () => {
    if (cacheAoVivoCiclo) return cacheAoVivoCiclo;
    if (typeof listarAoVivo !== 'function') return [];
    try {
      const lista = await listarAoVivo();
      cacheAoVivoCiclo = Array.isArray(lista) ? lista : [];
    } catch (erro) {
      cacheAoVivoCiclo = [];
      throw erro;
    }
    return cacheAoVivoCiclo;
  };

  const ler1win = async () => {
    if (cache1winCiclo) return cache1winCiclo;
    if (typeof consultar1winAoVivo !== 'function') return [];
    try {
      const lista = await consultar1winAoVivo();
      cache1winCiclo = Array.isArray(lista) ? lista : [];
    } catch (erro) {
      cache1winCiclo = [];
      throw erro;
    }
    return cache1winCiclo;
  };

  const persistir = () => {
    const saida = {};
    for (const [id, watch] of watches) {
      saida[id] = {
        ...watch,
        feitos: [...(watch.feitos || [])],
        notificados: [...(watch.notificados || [])]
      };
    }
    gravarJson(arquivoEstado, { fixturesBloqueados: [...fixturesBloqueados], watches: saida });
  };

  const carregarEstado = () => {
    const salvo = lerJson(arquivoEstado, { watches: {} });
    for (const id of salvo.fixturesBloqueados || []) fixturesBloqueados.add(String(id));
    for (const [id, watch] of Object.entries(salvo.watches || {})) {
      const atual = {
        ...watch,
        feitos: new Set(watch.feitos || []),
        notificados: new Set(watch.notificados || [])
      };
      for (const chave of atual.notificados) notificacoesServidor.add(chave);
      if (atual.encerrado && atual.fixtureId != null) fixturesBloqueados.add(String(atual.fixtureId));
      watches.set(id, atual);
    }
  };

  const bloquearFixture = (watch) => {
    if (watch?.fixtureId == null) return;
    fixturesBloqueados.add(String(watch.fixtureId));
  };

  const gravarGreenLocal = (betId, financeiro) => {
    const banco = lerJson(arquivoBets, { bets: [], bankroll: 335 });
    const aposta = (banco.bets || []).find((item) => item.id === betId);
    if (!aposta || String(aposta.status).toUpperCase() !== 'PENDING') return false;
    aposta.status = 'GREEN';
    aposta.returnedAmount = financeiro.returnedAmount;
    aposta.realProfit = financeiro.profit;
    banco.bankroll = Number((Number(banco.bankroll || 0) + financeiro.profit).toFixed(2));
    gravarJson(arquivoBets, banco);
    return true;
  };

  const registrarGreen = async (watch) => {
    const financeiro = lucroGreen({ stake: watch.stake, odd: watch.odd });
    if (watch.nuvemId != null) {
      await encerrarApostaNuvem(watch.nuvemId, { status: 'GREEN', lucro: financeiro.profit });
    }
    if (watch.betId) gravarGreenLocal(watch.betId, financeiro);
  };

  const registrarStopLoss = async (watch) => {
    if (watch.nuvemId == null) return;
    await encerrarApostaNuvem(watch.nuvemId, { status: 'STOP_LOSS', lucro: null });
  };

  const encerrar = (watch, motivo) => {
    watch.encerrado = true;
    watch.motivo = motivo;
    console.log(`📴 [CARPINA] ${watch.match} encerrado (${motivo}).`);
  };

  const sincronizar = async () => {
    const banco = lerJson(arquivoBets, { bets: [] });
    const locais = (banco.bets || []).filter((aposta) => String(aposta.status).toUpperCase() === 'PENDING' && ehEntradaMonitorada(aposta));
    let pendentes = [];
    let nuvemOk = false;
    try {
      pendentes = await listarPendentesOver25(ehEntradaMonitorada);
      nuvemOk = true;
    } catch (erro) {
      if (!falhaDeRede(erro.message) && !/indisponível/i.test(erro.message)) {
        console.log('[CARPINA] Leitura no Supabase indisponível:', erro.message);
      }
      pausarSupabase();
      pendentes = locais.map((aposta) => ({
        id: String(aposta.id),
        nuvemId: null,
        localBetId: String(aposta.id),
        match: aposta.match,
        market: aposta.market,
        league: aposta.league || null,
        date: aposta.date || null,
        odd: Number(aposta.odd),
        stake: Number(aposta.stake),
        status: 'PENDENTE',
        fixtureId: null
      }));
    }
    if (nuvemOk) {
      const chavePartida = (aposta) => `${String(aposta.match || '').trim().toLowerCase()}|${String(aposta.market || '').trim().toLowerCase()}`;
      const fechadas = (banco.bets || []).filter((aposta) => {
        const status = String(aposta.status || '').toUpperCase();
        return ehEntradaMonitorada(aposta) && (status === 'GREEN' || status === 'RED' || status === 'CASHOUT');
      });
      const aindaPendentes = [];
      for (const aposta of pendentes) {
        const local = fechadas.find((item) => chavePartida(item) === chavePartida(aposta));
        if (!local) {
          aindaPendentes.push(aposta);
          continue;
        }
        try {
          await encerrarApostaNuvem(aposta.nuvemId ?? aposta.id, {
            status: String(local.status).toUpperCase(),
            lucro: Number(local.realProfit)
          });
          const watch = watches.get(aposta.id);
          if (watch && !watch.encerrado) encerrar(watch, String(local.status).toLowerCase());
          bloquearFixture(watch);
          console.log(`[CARPINA] ${aposta.match} saiu da fila: ${local.status} já está na planilha.`);
        } catch (erro) {
          console.log('[CARPINA] Não foi possível gravar o status da planilha no Supabase:', erro.message);
          aindaPendentes.push(aposta);
        }
      }
      pendentes = aindaPendentes;
      for (const aposta of locais) {
        const ja = pendentes.find((item) => chavePartida(item) === chavePartida({ match: aposta.match, market: aposta.market }));
        if (ja) {
          ja.localBetId = String(aposta.id);
          ja.league = ja.league || aposta.league || null;
          ja.gameLink = ja.gameLink || aposta.gameLink || null;
          if (aposta.date) ja.date = aposta.date;
          continue;
        }
        if (partidaIgnorada(aposta)) {
          console.log(`[CARPINA] Partida ignorada (base ou liga sem scout): ${aposta.match}`);
          continue;
        }
        try {
          const novoId = await garantirApostaPendente(aposta);
          pendentes.push({
            id: String(novoId),
            nuvemId: novoId,
            localBetId: String(aposta.id),
            match: aposta.match,
            market: aposta.market,
            league: aposta.league || null,
            date: aposta.date || null,
            odd: Number(aposta.odd),
            stake: Number(aposta.stake),
            status: 'PENDENTE',
            fixtureId: null
          });
        } catch (erro) {
          if (erro?.code === 'APOSTA_EXCLUIDA') {
            console.log(`[CARPINA] ${aposta.match} não recriada: exclusão definitiva.`);
            continue;
          }
          console.log('[CARPINA] INSERT no Supabase recusado:', erro.message);
          pendentes.push({
            id: String(aposta.id),
            nuvemId: null,
            localBetId: String(aposta.id),
            match: aposta.match,
            market: aposta.market,
            league: aposta.league || null,
            date: aposta.date || null,
            odd: Number(aposta.odd),
            stake: Number(aposta.stake),
            status: 'PENDENTE',
            fixtureId: null
          });
        }
      }
    }
    pendentes = pendentes.filter((aposta) => {
      if (!partidaIgnorada(aposta)) return true;
      const watch = watches.get(aposta.id);
      if (watch && !watch.encerrado) encerrar(watch, 'liga-ignorada');
      console.log(`[CARPINA] Partida ignorada (base ou liga sem scout): ${aposta.match}`);
      return false;
    });
    const hoje = diaEmSaoPaulo(agora());
    pendentes = pendentes.filter((aposta) => {
      const watch = watches.get(aposta.id);
      if (!apostaAnteriorAHoje(aposta, watch, hoje)) return true;
      if (watch && !watch.encerrado) encerrar(watch, 'data-anterior');
      bloquearFixture(watch);
      return false;
    });
    const idsPendentes = new Set(pendentes.map((aposta) => aposta.id));

    for (const [id, watch] of watches) {
      if (!idsPendentes.has(id) && watch && !watch.encerrado) encerrar(watch, 'encerrada');
    }

    for (const aposta of pendentes) {
      if (apostaSemApi(aposta)) {
        const existente = watches.get(aposta.id);
        if (existente && !existente.encerrado) encerrar(existente, 'layback');
        else if (!avisadosLayback.has(aposta.id)) {
          avisadosLayback.add(aposta.id);
          console.log(`[CARPINA] ${aposta.match} na LayBack: sem consulta à API-Football.`);
        }
        continue;
      }
      const times = partidaDaAposta(aposta);
      if (!times) continue;
      const atual = watches.get(aposta.id) || {
        betId: aposta.localBetId || null,
        nuvemId: aposta.nuvemId ?? null,
        match: aposta.match,
        market: aposta.market || '',
        fixtureId: aposta.fixtureId || null,
        stake: Number(aposta.stake) || 0,
        odd: Number(aposta.odd) || 0,
        kickoff: null,
        feitos: new Set(),
        precisaRetry48: false,
        encerrado: false,
        ancora: null,
        notificados: new Set()
      };
      atual.betId = aposta.localBetId || atual.betId || null;
      atual.nuvemId = aposta.nuvemId ?? atual.nuvemId ?? null;
      atual.match = aposta.match;
      atual.market = aposta.market || atual.market || '';
      atual.league = aposta.league || atual.league || null;
      if (!(atual.notificados instanceof Set)) atual.notificados = new Set(atual.notificados || []);
      atual.stake = Number(aposta.stake) || atual.stake || 0;
      atual.odd = Number(aposta.odd) || atual.odd || 0;
      atual.gameLink = aposta.gameLink || atual.gameLink || null;
      if (!fixtureValido(atual.fixtureId) && fixtureValido(aposta.fixtureId) && !fixturesBloqueados.has(String(aposta.fixtureId))) {
        atual.fixtureId = Number(aposta.fixtureId);
      }
      if (!fixtureValido(atual.fixtureId)) {
        try {
          const vinculo = await resolverFixture(
            { ...aposta, fixtureId: atual.fixtureId },
            { listarDia, listarAoVivo: lerAoVivo, gravarFixture, agora }
          );
          if (vinculo && !fixturesBloqueados.has(String(vinculo.fixtureId))) {
            atual.fixtureId = vinculo.fixtureId;
            atual.kickoff = atual.kickoff || vinculo.kickoff;
          }
        } catch (erro) {
          console.log('[CARPINA] fixture_id não gravado na nuvem:', erro.message);
        }
      }
      const minuto = minutoDoAcompanhamento(atual, agora());
      const estourouMinuto = acompanhamentoEncerrado(minuto, atual.ancora?.elapsed);
      const fixtureBloqueado = atual.fixtureId != null && fixturesBloqueados.has(String(atual.fixtureId));
      if (estourouMinuto || fixtureBloqueado) {
        if (!atual.encerrado) encerrar(atual, estourouMinuto ? 'apos-70' : 'fixture-encerrado');
        bloquearFixture(atual);
      }
      watches.set(aposta.id, atual);
    }
    const ativos = pendentes.filter((aposta) => {
      const watch = watches.get(aposta.id);
      return watch && !watch.encerrado;
    });
    console.log(`Consultando Supabase... ${ativos.length} apostas PENDENTES encontradas.`);
    persistir();
  };

  const processarWatch = async (watch) => {
    if (watch.encerrado) return;
    if (apostaSemApi(watch)) {
      encerrar(watch, 'layback');
      return;
    }
    const times = partidaDaAposta({ match: watch.match });
    if (deveIgnorarPartida(watch.league, times?.home, times?.away)) {
      bloquearTelegram(watch, 'liga ou categoria bloqueada pelo filtro de base/amador');
      encerrar(watch, 'liga-ignorada');
      console.log(`[CARPINA] Partida ignorada (base ou liga sem scout): ${watch.match}`);
      return;
    }
    if (watch.fixtureId != null && fixturesBloqueados.has(String(watch.fixtureId))) {
      bloquearTelegram(watch, `fixture ${watch.fixtureId} bloqueado (já encerrado)`);
      encerrar(watch, 'fixture-encerrado');
      return;
    }
    const agoraMs = agora();
    const inicioCacheMs = Number(watch.inicioTimestampMs);
    if (fixtureValido(watch.fixtureId) && Number.isFinite(inicioCacheMs) && agoraMs < inicioCacheMs - (5 * 60 * 1000)) {
      console.log(linhaRelogio(watch.match, { statusShort: 'NS', kickoff: new Date(inicioCacheMs).toISOString() }));
      return;
    }
    let snapshot = null;
    try {
      const lista = (await lerAoVivo()).filter((jogo) => !confrontoIgnorado(jogo));
      const porId = fixtureValido(watch.fixtureId)
        ? lista.find((jogo) => Number(jogo.fixtureId) === Number(watch.fixtureId))
        : null;
      const porNome = !porId && times ? localizarFixture(lista, times.home, times.away) : null;
      const fresco = porId || (porNome && statusEmAndamento(porNome) ? porNome : null);
      if (fresco && !fixturesBloqueados.has(String(fresco.fixtureId))) {
        snapshot = { ...fresco, placarConhecido: true };
        watch.fixtureId = fresco.fixtureId;
        watch.kickoff = watch.kickoff || fresco.kickoff;
        if (watch.nuvemId != null && porNome && !porId) {
          try {
            await gravarFixture(watch.nuvemId, fresco.fixtureId);
          } catch (erro) {
            console.log('[CARPINA] fixture_id não gravado na nuvem:', erro.message);
          }
        }
      }
    } catch (erro) {
      console.log('[CARPINA] Erro na API-Football ao listar os jogos ao vivo:', erro.message);
    }
    const agoraConsulta = Date.now();
    const podeConsultarId = !snapshot
      && fixtureValido(watch.fixtureId)
      && agoraConsulta - (Number(watch.consultaIdEm) || 0) >= 120000;
    if (podeConsultarId) {
      watch.consultaIdEm = agoraConsulta;
      try {
        snapshot = await consultarFixture(watch.fixtureId);
      } catch (erro) {
        console.log(`[CARPINA] Erro na API-Football ao consultar o fixture ${watch.fixtureId}:`, erro.message);
      }
    }
    if (!statusEmAndamento(snapshot) && !fixtureEncerrado(snapshot?.status)) {
      try {
        const jogos = (await ler1win()).filter((jogo) => !confrontoIgnorado(jogo));
        const idLink = String(watch.gameLink || '').match(/(\d{5,})/)?.[1];
        const porId = idLink ? jogos.find((jogo) => String(jogo.id) === idLink) : null;
        const porNome = times
          ? jogos.find((jogo) => nomesCompativeis(jogo.home, times.home) && nomesCompativeis(jogo.away, times.away))
          : null;
        const feed = snapshotDoFeed1win(porId || porNome, agoraMs);
        if (feed) {
          const casa = Number(snapshot?.golsCasa);
          const fora = Number(snapshot?.golsFora);
          snapshot = {
            ...(snapshot || {}),
            ...feed,
            fixtureId: snapshot?.fixtureId || watch.fixtureId || null,
            golsCasa: Number.isFinite(casa) ? casa : null,
            golsFora: Number.isFinite(fora) ? fora : null,
            placarConhecido: false,
            fonte: '1win'
          };
          watch.kickoff = feed.kickoff;
        }
      } catch (erro) {
        console.log('[CARPINA] Feed ao vivo da 1win indisponível:', erro.message);
      }
    }
    if (!snapshot) {
      console.log(linhaRelogio(watch.match, null));
      bloquearTelegram(watch, 'sem snapshot da API-Football nem do feed ao vivo');
      return;
    }
    console.log(linhaRelogio(watch.match, snapshot));
    const curto = statusCurto(snapshot);
    if (curto === 'NS' || curto === 'TBD' || curto === 'PST') {
      watch.kickoff = watch.kickoff || snapshot.kickoff;
      if (curto === 'NS') {
        const inicio = timestampInicioApi(snapshot);
        if (Number.isFinite(inicio)) watch.inicioTimestampMs = inicio;
      }
      bloquearTelegram(watch, `status ${curto}: partida ainda não começou`);
      return;
    }
    watch.inicioTimestampMs = null;
    if (fixtureEncerrado(snapshot.status)) {
      bloquearFixture(watch);
      const gols = (Number(snapshot.golsCasa) || 0) + (Number(snapshot.golsFora) || 0);
      const limiteGreen = ehEntradaOver15({ market: watch.market }) && !ehEntradaOver25({ market: watch.market }) ? 2 : 3;
      const textoGreen = limiteGreen === 2
        ? '✅ GREEN CONFIRMADO NO OVER 1.5!'
        : '✅ GREEN CONFIRMADO NO OVER 2.5!';
      if (gols >= limiteGreen) {
        try {
          await enviarTelegram(`${watch.match}\n${textoGreen}`);
          await registrarGreen(watch);
        } catch (erro) {
          console.log('[CARPINA] Jogo finalizado sem gravar o GREEN:', erro.message);
        }
      } else {
        bloquearTelegram(watch, `jogo encerrado com ${gols} golo(s), abaixo do limite do mercado`);
      }
      encerrar(watch, 'ft');
      return;
    }
    watch.kickoff = watch.kickoff || snapshot.kickoff;
    let minuto = Number(snapshot.elapsed);
    if (curto === 'HT' && !(minuto >= 46)) minuto = 46;
    if (!Number.isFinite(minuto)) minuto = minutoDoAcompanhamento(watch, agora());
    if (acompanhamentoEncerrado(minuto, snapshot.elapsed)) {
      bloquearTelegram(watch, `minuto ${Number.isFinite(minuto) ? Math.floor(minuto) : '—'} passou de 70; monitoramento encerrado`);
      bloquearFixture(watch);
      encerrar(watch, 'apos-70');
      return;
    }
    if (!(watch.feitos instanceof Set)) watch.feitos = new Set(watch.feitos || []);
    const marcoJanela = marcoDevido(minuto, watch.feitos, watch.precisaRetry48);
    const minutoInteiro = Number.isFinite(Number(snapshot.elapsed)) ? Math.floor(Number(snapshot.elapsed)) : null;
    const marcoRelogio = minutoInteiro != null && MARCOS_RELOGIO.has(minutoInteiro) && !watch.feitos.has(minutoInteiro)
      ? minutoInteiro
      : null;
    const marco = marcoJanela ?? marcoRelogio;
    watch.ancora = {
      elapsed: Number.isFinite(snapshot.elapsed) ? snapshot.elapsed : minuto,
      status: snapshot.status,
      em: agora()
    };
    if (statusEmAndamento(snapshot)) {
      try {
        await gravarStatusAoVivo(watch, snapshot);
      } catch (erro) {
        console.log('[CARPINA] Status ao vivo não gravou:', erro.message);
      }
    }
    if (statusEmAndamento(snapshot) && scoutVazio(snapshot)) {
      try {
        const jogos = (await ler1win()).filter((jogo) => !confrontoIgnorado(jogo));
        const idLink = String(watch.gameLink || '').match(/(\d{5,})/)?.[1];
        const porId = idLink ? jogos.find((jogo) => String(jogo.id) === idLink) : null;
        const porNome = times
          ? jogos.find((jogo) => nomesCompativeis(jogo.home, times.home) && nomesCompativeis(jogo.away, times.away))
          : null;
        snapshot = aplicarFallback1win(snapshot, porId || porNome);
      } catch (erro) {
        console.log('[CARPINA] Fallback de pressão da 1win indisponível:', erro.message);
      }
    }
    if (Number.isFinite(minuto) && snapshot.placarConhecido !== false) {
      registrarPontoPressao(watch, snapshot, minuto);
      const minutoGrafico = Math.floor(minuto);
      gravarEstadoLocal(watch, snapshot, minutoGrafico, null);
      if (!watch.flag_jogo_esfriou && jogoEsfriou(watch.amostras, minuto)) {
        watch.flag_jogo_esfriou = true;
        const nomes = times || partidaDaAposta({ match: watch.match });
        const textoFrio = mensagemJogoEsfriou({
          minuto: minutoGrafico,
          timeCasa: nomes?.home || snapshot.home || 'Mandante',
          golsCasa: Number(snapshot.golsCasa) || 0,
          golsFora: Number(snapshot.golsFora) || 0,
          timeFora: nomes?.away || snapshot.away || 'Visitante',
          mercado: rotuloMercadoMonitorado({ market: watch.market })
        });
        try {
          await enviarTelegram(textoFrio);
          console.log(`📣 [CARPINA] ${watch.match}: jogo esfriou ${minutoGrafico}'`);
        } catch (erro) {
          watch.flag_jogo_esfriou = false;
          console.log('[CARPINA] Alerta de jogo esfriado não enviado:', erro.message);
        }
        gravarEstadoLocal(watch, snapshot, minutoGrafico, { statusMonitoramento: 'JOGO_ESFRIOU' });
      }
    }
    const placarDesconhecido = snapshot.placarConhecido === false;
    if (marco == null) {
      const textoMinuto = Number.isFinite(minuto) ? `${Math.floor(minuto)}'` : 'sem cronômetro';
      bloquearTelegram(watch, `minuto ${textoMinuto} fora das janelas 20/30/35/40 ou marco já processado`);
      return;
    }
    if (placarDesconhecido && !MARCOS_1T.includes(marco)) {
      bloquearTelegram(watch, `placar desconhecido no marco ${marco}; o radar de 1T é o único aviso sem placar`);
      return;
    }
    watch.feitos.add(marco);
    if (marcoRelogio != null) watch.feitos.add(marcoRelogio);
    const decisao = placarDesconhecido
      ? { acao: 'seguir', encerrar: false, mensagem: null, statusMonitoramento: 'MONITORANDO' }
      : decidirCarpina(snapshot, marco, watch.market);
    if (placarDesconhecido) {
      console.log(`[CARPINA] ${watch.match}: placar desconhecido aos ${marco}'. Radar de 1T segue sem inventar 0x0.`);
    } else {
      try {
        await gravarMarcoNoSupabase(watch, snapshot, marco, decisao);
      } catch (erro) {
        console.log('[Monitor 2.5] Falha ao gravar o marco:', erro.message);
      }
    }
    if (marco === 46 && snapshot.status !== 'HT') watch.precisaRetry48 = true;
    if (!(watch.notificados instanceof Set)) watch.notificados = new Set(watch.notificados || []);
    const chaveAviso = chaveNotificacao(watch.fixtureId, marco);
    const aviso1T = MARCOS_1T.includes(marco);
    if (aviso1T) {
      const primeiraVez = reservarAvisoUnico(watch.fixtureId, marco, watch.match);
      watch.notificados.add(chaveAviso);
      if (!primeiraVez) {
        bloquearTelegram(watch, `aviso dos ${marco}' já reservado para ${watch.fixtureId || watch.match}`);
      }
      if (primeiraVez) {
        const times = partidaDaAposta({ match: watch.match });
        const mandante = times?.home || snapshot.home || 'Mandante';
        const visitante = times?.away || snapshot.away || 'Visitante';
        const mercado = rotuloMercadoMonitorado({ market: watch.market });
        let texto;
        if (decisao.risco_stoploss) {
          const totais = totaisOfensivos(snapshot);
          let parecerGeminiStopLoss = PARECER_STOP_LOCAL;
          if (typeof pedirParecerStopLoss === 'function') {
            try {
              const parecer = await pedirParecerStopLoss({ xG: totais.xG_total, chutes: totais.chutesAlvoTotal });
              if (String(parecer || '').trim()) parecerGeminiStopLoss = String(parecer).trim();
            } catch (erro) {
              console.log('[CARPINA] Parecer de stop-loss indisponível:', erro.message);
            }
          }
          texto = mensagemStopLoss20({
            mandante,
            visitante,
            mercado,
            xG_total: totais.xG_total,
            chutesAlvoTotal: totais.chutesAlvoTotal,
            parecerGeminiStopLoss
          });
        } else {
          texto = mensagemRadar1T({
            minuto: marco,
            mandante,
            visitante,
            golsCasa: placarDesconhecido ? '—' : (Number(snapshot.golsCasa) || 0),
            golsFora: placarDesconhecido ? '—' : (Number(snapshot.golsFora) || 0),
            mercado,
            snapshot,
            decisao
          });
        }
        try {
          await enviarTelegram(texto);
          console.log(`📣 [CARPINA] ${watch.match}: ${decisao.risco_stoploss ? 'stop-loss 20' : 'radar'} ${marco}'`);
        } catch (erro) {
          console.log('[CARPINA] Telegram não enviado:', erro.message);
        }
      }
    } else if (!aviso1T && decisao.mensagem) {
      const texto = `${watch.match}\n${decisao.mensagem}`;
      try {
        await enviarTelegram(texto);
        console.log(`📣 [CARPINA] ${watch.match}: ${decisao.acao}`);
      } catch (erro) {
        console.log('[CARPINA] Telegram não enviado:', erro.message);
      }
    } else if (!aviso1T && MARCOS_TERMOMETRO.has(marco)) {
      const nomes = times || partidaDaAposta({ match: watch.match });
      const favoravel = termometroFavoravel(snapshot, watch.amostras, marco, watch.market);
      const texto = mensagemTermometro({
        minuto: marco,
        timeCasa: nomes?.home || snapshot.home || 'Mandante',
        golsCasa: Number(snapshot.golsCasa) || 0,
        golsFora: Number(snapshot.golsFora) || 0,
        timeFora: nomes?.away || snapshot.away || 'Visitante',
        mercado: rotuloMercadoMonitorado({ market: watch.market }),
        favoravel
      });
      try {
        await enviarTelegram(texto);
        console.log(`📣 [CARPINA] ${watch.match}: termômetro ${marco}'`);
      } catch (erro) {
        console.log('[CARPINA] Termômetro não enviado:', erro.message);
      }
    } else {
      bloquearTelegram(watch, `marco ${marco} sem mensagem de radar, cashout ou termômetro`);
    }
    try {
      if (!placarDesconhecido && decisao.acao === 'green') await registrarGreen(watch);
      if (!placarDesconhecido && (decisao.acao === 'cashout-intervalo' || decisao.acao === 'stop-60' || decisao.acao === 'stop-65')) {
        await registrarStopLoss(watch);
      }
    } catch (erro) {
      console.log('[CARPINA] Gravação no Supabase falhou:', erro.message);
    }
    if (decisao.encerrar) {
      bloquearFixture(watch);
      encerrar(watch, decisao.acao);
    }
  };

  const ciclo = async () => {
    if (cicloEmAndamento) return;
    cicloEmAndamento = true;
    cacheAoVivoCiclo = null;
    cache1winCiclo = null;
    try {
      await sincronizar();
      for (const watch of watches.values()) {
        await processarWatch(watch);
      }
      persistir();
    } catch (erro) {
      console.log('[CARPINA] Ciclo interrompido:', erro.message);
    } finally {
      cicloEmAndamento = false;
    }
  };

  carregarEstado();
  timer = setInterval(() => {
    ciclo();
  }, intervaloMs);
  ciclo();
  console.log('🟢 [CARPINA] Monitor Over 1.5 e Over 2.5 ativo. Consultas em 20, 30, 35, 40, 46, 48 e 55–65.');

  return {
    parar() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    sincronizar,
    watches
  };
}

/**
- Módulo Quant: Cálculo do Índice de Pressão (PI)
 */
function calcularIndicePressao(stats) {
  const rematesAlvo = stats.rematesAlvo || 0;
  const rematesFora = stats.rematesFora || 0;
  const cantos = stats.cantos || 0;
  const ataquesPerigosos = stats.ataquesPerigosos || 0;

  return (rematesAlvo * 3.0) + (rematesFora * 1.5) + (cantos * 2.0) + (ataquesPerigosos * 0.4);
}

function numeroFinito(valor) {
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : null;
}

function somaFinita(esquerda, direita) {
  if (esquerda == null && direita == null) return null;
  return (esquerda || 0) + (direita || 0);
}

export function indicePressaoLado(snapshot, lado) {
  const casa = lado === 'casa';
  const rematesAlvo = numeroFinito(casa ? snapshot?.homeShotsOnTarget : snapshot?.awayShotsOnTarget);
  const rematesFora = numeroFinito(casa ? snapshot?.homeShotsOffTarget : snapshot?.awayShotsOffTarget);
  const cantos = numeroFinito(casa ? snapshot?.homeCorners : snapshot?.awayCorners);
  const ataques = numeroFinito(casa ? snapshot?.homeDangerousAttacks : snapshot?.awayDangerousAttacks);
  const posse = numeroFinito(casa ? snapshot?.homePossession : snapshot?.awayPossession);
  const xg = numeroFinito(casa ? snapshot?.homeXg : snapshot?.awayXg);
  const ataques1win = numeroFinito(casa ? snapshot?.homeAttacks1win : snapshot?.awayAttacks1win);
  const momentum = numeroFinito(casa ? snapshot?.homeMomentum : snapshot?.awayMomentum);
  const temScout = [rematesAlvo, rematesFora, cantos, ataques, posse, xg].some((valor) => valor != null);
  if (!temScout) {
    if (ataques1win == null && momentum == null) return null;
    return Math.round((ataques1win || 0) * 0.4 + (momentum || 0));
  }
  const base = calcularIndicePressao({
    rematesAlvo: rematesAlvo || 0,
    rematesFora: rematesFora || 0,
    cantos: cantos || 0,
    ataquesPerigosos: ataques || 0
  });
  return Math.round(base + (posse || 0) * 0.2 + (xg || 0) * 10);
}

export function registrarPontoPressao(watch, snapshot, minuto) {
  const minutoInteiro = Math.floor(Number(minuto));
  if (!Number.isFinite(minutoInteiro) || minutoInteiro < 0) return Array.isArray(watch.pontosPressao) ? watch.pontosPressao : [];
  const chutes = somaFinita(numeroFinito(snapshot?.homeShotsOnTarget), numeroFinito(snapshot?.awayShotsOnTarget));
  const xgCasa = numeroFinito(snapshot?.homeXg);
  const xgFora = numeroFinito(snapshot?.awayXg);
  const xg = somaFinita(xgCasa, xgFora);
  const cantos = somaFinita(numeroFinito(snapshot?.homeCorners), numeroFinito(snapshot?.awayCorners));
  const casaAcum = indicePressaoLado(snapshot, 'casa');
  const foraAcum = indicePressaoLado(snapshot, 'fora');
  if (!Array.isArray(watch.amostras)) watch.amostras = [];
  const anterior = [...watch.amostras].reverse().find((item) => item.minuto < minutoInteiro) || null;
  const taxa = (atual, chave) => {
    if (atual == null || !anterior || anterior[chave] == null) return 0;
    return Math.max(0, Math.round(atual - anterior[chave]));
  };
  const amostra = {
    minuto: minutoInteiro,
    chutes,
    xg,
    cantos,
    casaAcum,
    foraAcum,
    casa: taxa(casaAcum, 'casaAcum'),
    fora: taxa(foraAcum, 'foraAcum')
  };
  const indice = watch.amostras.findIndex((item) => item.minuto === minutoInteiro);
  if (indice >= 0) watch.amostras[indice] = amostra;
  else watch.amostras.push(amostra);
  watch.amostras.sort((a, b) => a.minuto - b.minuto);
  if (watch.amostras.length > 100) watch.amostras = watch.amostras.slice(-100);
  watch.pontosPressao = watch.amostras.map((item) => ({ minuto: item.minuto, casa: item.casa, fora: item.fora }));
  return watch.pontosPressao;
}

export function jogoEsfriou(amostras, minutoAtual) {
  const minuto = Math.floor(Number(minutoAtual));
  if (!(minuto >= 46 && minuto <= 65)) return false;
  const serie = (Array.isArray(amostras) ? amostras : [])
    .filter((item) => item && minuto - item.minuto <= 12 && item.minuto <= minuto)
    .sort((a, b) => a.minuto - b.minuto);
  if (serie.length < 2) return false;
  const fim = serie[serie.length - 1];
  const inicio = serie.find((item) => fim.minuto - item.minuto >= 10) || null;
  if (!inicio) return false;
  const campos = [inicio.chutes, fim.chutes, inicio.xg, fim.xg, inicio.cantos, fim.cantos];
  if (!campos.every((valor) => Number.isFinite(Number(valor)))) return false;
  const deltaChutes = Number(fim.chutes) - Number(inicio.chutes);
  const deltaXg = Number(fim.xg) - Number(inicio.xg);
  const deltaCantos = Number(fim.cantos) - Number(inicio.cantos);
  return deltaChutes <= 0 && deltaXg < 0.08 && deltaCantos <= 0;
}

export function termometroFavoravel(snapshot, amostras, minuto, mercado) {
  if (jogoEsfriou(amostras, minuto)) return false;
  const serie = (Array.isArray(amostras) ? amostras : [])
    .filter((item) => item && minuto - item.minuto <= 12 && item.minuto <= minuto)
    .sort((a, b) => a.minuto - b.minuto);
  if (serie.length >= 2) {
    const fim = serie[serie.length - 1];
    const inicio = serie[0];
    if ([inicio.chutes, fim.chutes, inicio.xg, fim.xg, inicio.cantos, fim.cantos].every((valor) => Number.isFinite(Number(valor)))) {
      const deltaChutes = Number(fim.chutes) - Number(inicio.chutes);
      const deltaXg = Number(fim.xg) - Number(inicio.xg);
      const deltaCantos = Number(fim.cantos) - Number(inicio.cantos);
      return deltaChutes > 0 || deltaXg >= 0.08 || deltaCantos > 0;
    }
  }
  const gols = (Number(snapshot?.golsCasa) || 0) + (Number(snapshot?.golsFora) || 0);
  const over15 = ehEntradaOver15({ market: mercado }) && !ehEntradaOver25({ market: mercado });
  return over15 ? gols >= 1 : gols >= 2;
}

export function mensagemJogoEsfriou({ minuto, timeCasa, golsCasa, golsFora, timeFora, mercado }) {
  return [
    `⚠️ ALERTA DE SAÍDA / CASHOUT - JOGO ESFRIOU! [Minuto ${minuto}']`,
    `⚽ Partida: ${timeCasa} ${golsCasa} x ${golsFora} ${timeFora}`,
    `🎯 Mercado: ${mercado}`,
    '📉 Motivo: O ritmo despencou. Equipes administrando o placar, sem finalizações recentes e xG travado.',
    '🚨 RECOMENDAÇÃO: Realizar Cashout / Encerrar aposta agora para proteger o saldo residual da banca!'
  ].join('\n');
}

export function mensagemTermometro({ minuto, timeCasa, golsCasa, golsFora, timeFora, mercado, favoravel }) {
  const selo = favoravel ? '🟢 Favorável' : '🔴 Desfavorável';
  const linhas = [
    `📊 OVER CARPINA [${minuto}'] ${selo}`,
    `⚽ Partida: ${timeCasa} ${golsCasa} x ${golsFora} ${timeFora}`,
    `🎯 Mercado: ${mercado}`,
    `🌡️ Termômetro: ${selo}`
  ];
  if (minuto === 65) {
    linhas.push('🔒 Fechamento da posição aos 65 minutos. Encerre a leitura e proteja o saldo residual.');
  }
  if (minuto === 70) {
    linhas.push('🔒 Monitoramento encerrado aos 70 minutos.');
  }
  return linhas.join('\n');
}

const MARCOS_TERMOMETRO = new Set([48, 55, 60, 65, 70]);

function scoutVazio(snapshot) {
  return [
    snapshot?.homeShotsOnTarget,
    snapshot?.awayShotsOnTarget,
    snapshot?.homeXg,
    snapshot?.awayXg,
    snapshot?.homeCorners,
    snapshot?.awayCorners
  ].every((valor) => !Number.isFinite(Number(valor)));
}

function aplicarFallback1win(snapshot, jogo) {
  if (!snapshot || !jogo) return snapshot;
  return {
    ...snapshot,
    homeAttacks1win: snapshot.homeAttacks1win ?? jogo.homeAttacks ?? null,
    awayAttacks1win: snapshot.awayAttacks1win ?? jogo.awayAttacks ?? null,
    homeDangerousAttacks: snapshot.homeDangerousAttacks ?? jogo.homeDangerous ?? null,
    awayDangerousAttacks: snapshot.awayDangerousAttacks ?? jogo.awayDangerous ?? null,
    homeMomentum: snapshot.homeMomentum ?? jogo.homeMomentum ?? null,
    awayMomentum: snapshot.awayMomentum ?? jogo.awayMomentum ?? null
  };
}

/**
- Grava o minuto ao vivo na tabela match_timeline para alimentar o gráfico
 */
export async function registarMinutoLive(fixtureId, minuto, dadosCasa, dadosFora) {
  const fixture = fixtureIdParaColuna(fixtureId);
  if (fixture == null) return;
  try {
    const piCasa = calcularIndicePressao(dadosCasa);
    const piFora = calcularIndicePressao(dadosFora);
    const pressaoRelativa = piCasa - piFora;

    const { error } = await supabase.from('match_timeline').insert({
      fixture_id: fixture,
      minute: minuto,
      home_pressure: piCasa,
      away_pressure: piFora,
      relative_pressure: pressaoRelativa,
      home_shots_on_target: dadosCasa.rematesAlvo || 0,
      away_shots_on_target: dadosFora.rematesAlvo || 0,
      home_corners: dadosCasa.cantos || 0,
      away_corners: dadosFora.cantos || 0,
      home_possession: dadosCasa.posse || 50,
      away_possession: dadosFora.posse || 50
    });

    if (error) console.error('[Supabase Timeline Error]:', error.message);
  } catch (err) {
    console.error('[Erro registarMinutoLive]:', err.message);
  }
}

/**
- Auditoria da Layback para Over 0.5 HT
 */
export async function auditarLaybackOverHT(fixtureId, marketId, minuto, placar) {
  const fixture = fixtureIdParaColuna(fixtureId);
  if (fixture == null || minuto < 12 || minuto > 26 || placar !== '0-0') return;

  const dadosMercado = await getLaybackMarketData(marketId);
  if (!dadosMercado) return;

  const oddOver = dadosMercado.overOdd;
  if (oddOver && oddOver >= 1.65 && oddOver <= 1.98) {
    console.log(`🎯 [SINAL OVER 0.5 HT] Minuto: ${minuto}' | Odd: ${oddOver} | Liq: $${dadosMercado.liquidity}`);
    
    await supabase.from('trade_signals').insert({
      fixture_id: fixture,
      market_type: 'OVER_05_HT',
      minute_triggered: minuto,
      price_triggered: oddOver,
      liquidity_available: dadosMercado.liquidity,
      trigger_reason: 'Assimetria Over 0.5 HT detectada sem stream'
    });
  }
}

const executadoDiretamente = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (executadoDiretamente) {
  const require = createRequire(import.meta.url);
  const { obterFixtureAoVivo, listarFixturesAoVivo, listarFixturesDoDia } = require('./services/apiFootball.js');
  const arquivoBets = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'bets_database.json');
  iniciarMonitorCarpina({
    arquivoBets,
    consultarFixture: obterFixtureAoVivo,
    listarAoVivo: listarFixturesAoVivo,
    listarDia: listarFixturesDoDia,
    enviarTelegram: async (texto) => {
      console.log(`[CARPINA] ${texto}`);
    }
  });
}

/**
- Sniper xG: varredura isolada da sobra da API-Football.
- Não grava na tabela apostas e não altera o monitor principal.
 */
const alertasSniperEnviados = new Set();
const alertasZebraEnviados = new Set();
const alertasAbafaEnviados = new Set();
const alertasMetodoFEnviados = new Set();
const alertasMetodoUEnviados = new Set();
const alertasMetodoS1Enviados = new Set();
const alertasMetodoS2Enviados = new Set();
const alertasMetodoLEnviados = new Set();
const METODO_S2_ATIVO = false;
const alertasFavoritoGolEnviados = new Set();
const LIGAS_SEM_LIQUIDEZ_FAVORITO_GOL = /non league|national league|southern|northern|isthmian|regional|amateur|reserve|reserves|u19|u20|u21|u23|sub-19|sub-20|sub-21|sub-23|youth|women|femin|friendly|amistoso|club friendlies|cup -|npfl|division 3|division 4|3\. liga|4\.|tercera|serie d|serie c2|oberliga/i;
const trilhaPlacarFavorito = new Map();
const golsFavoritoPendentes = new Map();
const BANCA_ALERTA_USD = 12.77;
const STAKE_ALERTA_USD = 1;
const TETO_LIABILITY_USD = 1.5;
const ODD_FAVORITO_PRE_MAX = 1.7;
const cachePressaoU = new Map();
const oddsPreJogoMap = new Map();
const cooldownEstatisticaSniper = new Map();
const TETO_SNIPER_DIA = 6800;
const PISO_COTA_SNIPER = 250;
const PISO_ESTATISTICA_SNIPER = 500;
const COOLDOWN_ESTATISTICA_MS = 240000;
const STAKE_RADAR = 'US$ 4,00';
const consumoSniper = { dia: '', total: 0 };
let saldoRealApi = null;
let avisoTetoSniper = false;
let avisoPisoEstatistica = false;
let sniperEmCurso = false;
let tokenTelegramSniper = '';
let estatisticasConsultadasCiclo = 0;

function diaSniper() {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const ler = (tipo) => partes.find((parte) => parte.type === tipo)?.value || '';
  return `${ler('year')}-${ler('month')}-${ler('day')}`;
}

function relogioBrasilia(agora = new Date()) {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
    hour: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(agora);
  const ler = (tipo) => partes.find((parte) => parte.type === tipo)?.value || '';
  const hora = Number(ler('hour'));
  return {
    domingo: ler('weekday') === 'Sun',
    hora: Number.isFinite(hora) ? hora : null
  };
}

function domingoBrasilia(agora = new Date()) {
  return relogioBrasilia(agora).domingo;
}

function madrugadaBrasilia(agora = new Date()) {
  const { hora } = relogioBrasilia(agora);
  return hora != null && hora >= 1 && hora < 7;
}

function tokenDoTelegramSniper() {
  if (tokenTelegramSniper) return tokenTelegramSniper;
  const doAmbiente = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (doAmbiente) {
    tokenTelegramSniper = doAmbiente;
    return tokenTelegramSniper;
  }
  try {
    const texto = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'server.js'), 'utf8');
    const achado = texto.match(/TELEGRAM_BOT_TOKEN\s*=\s*['"]([^'"]+)['"]/);
    tokenTelegramSniper = achado ? achado[1] : '';
  } catch (_) {
    tokenTelegramSniper = '';
  }
  return tokenTelegramSniper;
}

function placarAbertoSniper(casa, fora) {
  return (casa === 0 && fora === 0)
    || (casa === 1 && fora === 0)
    || (casa === 0 && fora === 1)
    || (casa === 1 && fora === 1);
}

function sniperLiberado(jogo) {
  if (!jogo?.tempo) return false;
  if (jogo.tempo === '2T') {
    const casa = Number(jogo.golsCasa);
    const fora = Number(jogo.golsFora);
    const minuto = Number(jogo.minuto);
    if (casa === 0 && fora === 0) return minuto >= 55 && minuto <= 75;
    if (casa === 1 && fora === 1) return minuto >= 55 && minuto <= 67;
    return false;
  }
  return placarAbertoSniper(jogo.golsCasa, jogo.golsFora);
}

function tempoSniper(status, minuto) {
  const curto = String(status || '').toUpperCase();
  if (curto === '1H' && minuto >= 20 && minuto <= 38) return '1T';
  if (curto === '2H' && minuto >= 55 && minuto <= 75) return '2T';
  return null;
}

function classificarMetodoSniper(jogo, pressao) {
  const minuto = Number(jogo?.minuto);
  const xg = Number(pressao?.xgTotal);
  const noAlvo = Number(pressao?.chutesTotal);
  if (jogo?.tempo === '1T' && minuto >= 22 && minuto <= 35 && xg >= 1.15 && noAlvo >= 5) return 'B';
  const casa = Number(jogo?.golsCasa);
  const fora = Number(jogo?.golsFora);
  if (jogo?.tempo !== '2T' || !(xg >= 1.5) || !(noAlvo >= 5)) return null;
  if (casa === 1 && fora === 1 && minuto >= 55 && minuto <= 67) return 'A+';
  if (casa === 0 && fora === 0 && minuto >= 55 && minuto <= 75) return 'A';
  return null;
}

const ARQUIVO_RANKING_LIGAS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'data', 'ranking_ligas.json');

function mapaRankingLigas() {
  const mapa = new Map();
  try {
    const salvo = JSON.parse(fs.readFileSync(ARQUIVO_RANKING_LIGAS, 'utf8'));
    for (const linha of Array.isArray(salvo?.ranking) ? salvo.ranking : []) {
      const id = Number(linha?.ligaId);
      if (Number.isFinite(id)) mapa.set(id, linha);
    }
  } catch (erro) {
    console.warn(`[SNIPER] ranking de ligas indisponível: ${erro?.message || erro}`);
  }
  return mapa;
}

const rankingLigas = mapaRankingLigas();

function cabecalhoRoiHistorico(linha) {
  const roi = Number(linha?.roiPercentual);
  if (!Number.isFinite(roi)) return '';
  const sinal = roi > 0 ? '+' : '';
  return `🏆 Liga Tier 1 • ROI Histórico: ${sinal}${roi.toFixed(1).replace('.', ',')}%`;
}

function decisaoMetodoRanking(linha, metodo) {
  if (!linha) return { enviar: true, cabecalho: '' };
  if (linha.veredito === 'BLOQUEADA ROI < 8%') return { enviar: false, cabecalho: '' };
  const metodoEmpate = metodo === 'A' || metodo === 'A+';
  if (!metodoEmpate) return { enviar: true, cabecalho: '' };
  if (linha.veredito === 'SEM AMOSTRA' || !Number(linha.jogos)) return { enviar: false, cabecalho: '' };
  if (linha.veredito === 'SELETIVA ROI 8-14%' || Number(linha.jogos) < 10) {
    return { enviar: metodo === 'A+', cabecalho: '' };
  }
  if (linha.veredito === 'APROVADA ROI >= 15%' && Number(linha.jogos) >= 10) {
    return { enviar: true, cabecalho: cabecalhoRoiHistorico(linha) };
  }
  return { enviar: false, cabecalho: '' };
}

function ligaBloqueadaRanking(jogo) {
  return rankingLigas.get(Number(jogo?.idLiga))?.veredito === 'BLOQUEADA ROI < 8%';
}

function textoMetodoSniper(metodo, jogo, pressao, cabecalho = '') {
  const titulo = {
    B: '⚡ MÉTODO B — TÁTICO 1º TEMPO (Over FT)',
    'A+': '🔥💎 MÉTODO A+ — OURO MÁXIMO (1x1 • ROI Histórico +36,9%) 💎🔥',
    A: '🎯 MÉTODO A — EMPATE 0x0 VALIDADO (ROI Histórico +15,2%)'
  }[metodo];
  const protocolo = {
    B: [
      '📋 PROTOCOLO DE EXECUÇÃO (MÉTODO B):',
      '• Mercado: Over Gols FT (Odd alvo: 1.18 – 1.32)',
      '• Gestão: Stake US$ 4,00 | Custo: 0.5 clique',
      '• 🛑 STOP OBRIGATÓRIO: Cashout no intervalo (45\') — NÃO voltar no 2T'
    ],
    'A+': [
      '📋 PROTOCOLO DE EXECUÇÃO (MÉTODO A+):',
      '• Gestão: Stake US$ 4,00 | Custo: 1.0 clique',
      '⚡ Posicionar ordem em 1.50–1.52 logo aos 55\'–60\' para capturar gols entre 61\'–65\' | 🛑 Stop obrigatório aos 80\''
    ],
    A: [
      '📋 PROTOCOLO DE EXECUÇÃO (MÉTODO A):',
      '• Gestão: Stake US$ 4,00 | Custo: 1.0 clique',
      '⚡ Posicionar ordem em 1.50–1.52 logo aos 55\'–60\' para capturar gols entre 61\'–65\' | 🛑 Stop obrigatório aos 80\''
    ]
  }[metodo];
  return [
    ...(cabecalho ? [cabecalho, ''] : []),
    titulo,
    `🏆 Liga: ${jogo.liga}`,
    `⚽ Times: ${jogo.casa} x ${jogo.fora}`,
    `📊 Placar: ${jogo.golsCasa} x ${jogo.golsFora} | Minuto: ${jogo.minuto}'`,
    `🎯 xG total: ${Number(pressao.xgTotal).toFixed(2)} | 🥅 No alvo: ${pressao.chutesTotal}`,
    '',
    ...protocolo
  ].join('\n');
}

function minutoNoIntervalo(status, minuto, inicio, fim, tempos) {
  const curto = String(status || '').toUpperCase();
  return tempos.includes(curto) && minuto >= inicio && minuto <= fim;
}

function ladoFavoritoPerdendo(odds, golsCasa, golsFora) {
  if (!odds) return null;
  if (odds.oddHome <= 1.55 && golsFora === golsCasa + 1) return 'casa';
  if (odds.oddAway <= 1.55 && golsCasa === golsFora + 1) return 'fora';
  return null;
}

function dinheiroUsd(valor) {
  return `US$ ${Math.abs(Number(valor) || 0).toFixed(2).replace('.', ',')}`;
}

function chaveAlertaFavoritoGol(jogo) {
  return `${jogo.id}_${jogo.golsCasa}x${jogo.golsFora}`;
}

function ligaSemLiquidezFavoritoGol(jogo) {
  const rotulo = `${jogo?.liga || ''} ${jogo?.pais || ''}`;
  return LIGAS_SEM_LIQUIDEZ_FAVORITO_GOL.test(rotulo);
}

function pressaoFavoritoGolTemFeed(pressao, sinal) {
  if (!pressao || !sinal?.lado) return false;
  const ladoFav = pressao?.lado?.[sinal.lado] || {};
  const xgFavorito = Number(ladoFav.xg) || 0;
  const chutesAlvoFavorito = Number(ladoFav.chutes) || 0;
  if (!(xgFavorito > 0 || chutesAlvoFavorito > 0)) return false;
  const pressaoZerada = !(Number(pressao.xgTotal) > 0)
    && !(Number(pressao.chutesTotal) > 0)
    && !(Number(pressao.escanteiosTotal) > 0)
    && !(Number(pressao.finalizacoes) > 0);
  return !pressaoZerada;
}

function classificarFavoritoSofreuGol(jogo, odds, placarAnterior = null) {
  if (ligaSemLiquidezFavoritoGol(jogo)) return null;
  const casa = Number(jogo?.golsCasa);
  const fora = Number(jogo?.golsFora);
  if (!Number.isFinite(casa) || !Number.isFinite(fora) || Math.abs(casa - fora) !== 1) return null;
  const oddHome = Number(odds?.oddHome);
  const oddAway = Number(odds?.oddAway);
  if (!(oddHome > 1) || !(oddAway > 1) || oddHome === oddAway) return null;
  let lado = null;
  if (fora === casa + 1 && oddHome < oddAway && oddHome <= ODD_FAVORITO_PRE_MAX) lado = 'casa';
  if (casa === fora + 1 && oddAway < oddHome && oddAway <= ODD_FAVORITO_PRE_MAX) lado = 'fora';
  if (!lado) return null;
  if (placarAnterior) {
    const golsFavAntes = lado === 'casa' ? Number(placarAnterior.casa) : Number(placarAnterior.fora);
    const golsFavAgora = lado === 'casa' ? casa : fora;
    const golsZebraAntes = lado === 'casa' ? Number(placarAnterior.fora) : Number(placarAnterior.casa);
    const golsZebraAgora = lado === 'casa' ? fora : casa;
    if (golsFavAgora !== golsFavAntes) return null;
    if (!(golsZebraAgora > golsZebraAntes)) return null;
  }
  return {
    lado,
    zebra: lado === 'casa' ? 'fora' : 'casa',
    oddFavorito: lado === 'casa' ? oddHome : oddAway,
    oddZebra: lado === 'casa' ? oddAway : oddHome
  };
}

function observarCandidatosFavoritoGol(jogos) {
  const novos = [];
  const confirmados = [];
  const vistos = new Set();
  for (const jogo of jogos || []) {
    vistos.add(jogo.id);
    const casa = Number(jogo.golsCasa);
    const fora = Number(jogo.golsFora);
    const anterior = trilhaPlacarFavorito.get(jogo.id);
    trilhaPlacarFavorito.set(jogo.id, { casa, fora });
    const pendente = golsFavoritoPendentes.get(jogo.id);
    if (pendente) {
      if (casa === pendente.casa && fora === pendente.fora) {
        if (!alertasFavoritoGolEnviados.has(chaveAlertaFavoritoGol(jogo))) confirmados.push(jogo);
      } else {
        golsFavoritoPendentes.delete(jogo.id);
      }
    }
    if (!anterior) continue;
    if (casa === anterior.casa && fora === anterior.fora) continue;
    if (Math.abs(casa - fora) !== 1) continue;
    novos.push({ jogo, anterior });
  }
  if (trilhaPlacarFavorito.size > 500) {
    for (const id of trilhaPlacarFavorito.keys()) {
      if (vistos.has(id)) continue;
      trilhaPlacarFavorito.delete(id);
      golsFavoritoPendentes.delete(id);
      if (trilhaPlacarFavorito.size <= 400) break;
    }
  }
  return { novos, confirmados };
}

function oddsMatchWinnerAoVivoDe(corpo) {
  const oddsLista = Array.isArray(corpo?.response?.[0]?.odds) ? corpo.response[0].odds : [];
  for (const mercado of oddsLista) {
    const nome = String(mercado?.name || '');
    if (!/match winner|fulltime result|^1x2$|vencedor/i.test(nome)) continue;
    if (/half|1st|first|corner|card|booking/i.test(nome)) continue;
    const valores = Array.isArray(mercado?.values) ? mercado.values : [];
    const ler = (...nomes) => {
      const item = valores.find((valor) => nomes.includes(String(valor?.value || '').toLowerCase()));
      if (!item || item.suspended) return null;
      const numero = Number(item.odd);
      return numero > 1 ? Number(numero.toFixed(2)) : null;
    };
    const oddHome = ler('home', '1');
    const oddAway = ler('away', '2');
    if (oddHome && oddAway) return { oddHome, oddAway };
  }
  return null;
}

async function lerOddMatchWinnerAoVivo(jogo) {
  try {
    const corpo = await pedirApiSniper(`/odds/live?fixture=${jogo.id}`, { cacheMs: 60000 });
    return oddsMatchWinnerAoVivoDe(corpo);
  } catch {
    return null;
  }
}

function sugerirMercadoFavoritoGol(jogo, pressao, sinal, oddsAoVivo) {
  const minuto = Number(jogo?.minuto);
  const restante = Number.isFinite(minuto) ? Math.max(0, 90 - minuto) : 0;
  const ladoFav = pressao?.lado?.[sinal.lado] || {};
  const xgFav = Number(ladoFav.xg) || 0;
  const chutesFav = Number(ladoFav.chutes) || 0;
  const oddFavVivo = Number(sinal.lado === 'casa' ? oddsAoVivo?.oddHome : oddsAoVivo?.oddAway);
  const oddZebraVivo = Number(sinal.zebra === 'casa' ? oddsAoVivo?.oddHome : oddsAoVivo?.oddAway);
  const oddLayZebra = oddZebraVivo > 1 ? oddZebraVivo : Number(sinal.oddZebra);
  const liabilityCheia = oddLayZebra > 1 ? Number((STAKE_ALERTA_USD * (oddLayZebra - 1)).toFixed(2)) : null;
  const pressaoBoa = xgFav >= 0.7 || chutesFav >= 3;
  const tempoParaVirada = restante >= 18;
  let stakeLay = STAKE_ALERTA_USD;
  let liabilityLay = liabilityCheia;
  if (liabilityCheia != null && liabilityCheia > TETO_LIABILITY_USD && oddLayZebra > 1) {
    stakeLay = Number((TETO_LIABILITY_USD / (oddLayZebra - 1)).toFixed(2));
    liabilityLay = TETO_LIABILITY_USD;
  }
  const layCabeNaBanca = liabilityLay != null && liabilityLay <= TETO_LIABILITY_USD && stakeLay >= 0.5;
  const mercado = (!tempoParaVirada || !pressaoBoa) && layCabeNaBanca ? 'Lay Zebra' : 'Back Favorito';
  return {
    mercado,
    restante,
    xgFav,
    chutesFav,
    oddFavVivo: oddFavVivo > 1 ? oddFavVivo : null,
    oddLayZebra: oddLayZebra > 1 ? oddLayZebra : null,
    stakeLay,
    liabilityLay,
    layCabeNaBanca,
    pressaoBoa,
    tempoParaVirada
  };
}

function textoAlertaFavoritoGol(jogo, sinal, plano) {
  const nomeFav = sinal.lado === 'casa' ? jogo.casa : jogo.fora;
  const nomeZebra = sinal.zebra === 'casa' ? jogo.casa : jogo.fora;
  const oddFavTxt = plano.oddFavVivo ? plano.oddFavVivo.toFixed(2) : '—';
  const oddLayTxt = plano.oddLayZebra ? plano.oddLayZebra.toFixed(2) : '—';
  const stakeTxt = plano.mercado === 'Lay Zebra' ? plano.stakeLay : STAKE_ALERTA_USD;
  const riscoTxt = plano.mercado === 'Lay Zebra'
    ? dinheiroUsd(plano.liabilityLay)
    : dinheiroUsd(STAKE_ALERTA_USD);
  return [
    '🚨 URGENTE — FAVORITO SOFREU GOL',
    '',
    `🏆 Liga: ${jogo.liga}`,
    `⚽ Times: ${jogo.casa} x ${jogo.fora}`,
    `📊 Placar: ${jogo.golsCasa} x ${jogo.golsFora} | Minuto: ${jogo.minuto}'`,
    `⭐ Favorito pré-jogo: ${nomeFav} (odd ${Number(sinal.oddFavorito).toFixed(2)}) agora 1 gol atrás`,
    `🦓 Zebra na frente: ${nomeZebra} (odd pré ${Number(sinal.oddZebra).toFixed(2)})`,
    `🎯 xG do favorito: ${plano.xgFav.toFixed(2)} | 🥅 No alvo: ${plano.chutesFav}`,
    `⏱️ Tempo restante estimado: ${plano.restante}'`,
    '',
    `📌 Sugestão: ${plano.mercado}`,
    plano.mercado === 'Lay Zebra'
      ? `Odd lay ref. da zebra: ${oddLayTxt}`
      : `Odd back ref. do favorito: ${oddFavTxt}`,
    `💵 Stake: ${dinheiroUsd(stakeTxt)}`,
    plano.mercado === 'Lay Zebra'
      ? `⚠️ Liability (exposição Lay): ${riscoTxt}`
      : `⚠️ Risco do Back (stake): ${riscoTxt}`,
    `🏦 Banca operacional: ${dinheiroUsd(BANCA_ALERTA_USD)} | teto de exposição: ${dinheiroUsd(TETO_LIABILITY_USD)}`,
    'Não aumente a stake. Confirme liquidez e responsabilidade na Exchange antes de entrar.'
  ].join('\n');
}

function guardarOddsPreJogo(jogoId, corpo) {
  const oddsLidas = oddsPreJogoDe(corpo);
  oddsLidas.oddUnder05Ht = oddUnder05HtDe(corpo);
  oddsLidas.layGoleadaCasa = oddLayGoleadaDe(corpo, 'casa');
  oddsLidas.layGoleadaFora = oddLayGoleadaDe(corpo, 'fora');
  oddsPreJogoMap.set(jogoId, oddsLidas);
  return oddsLidas;
}

function oddsPreJogoDe(corpo) {
  const livros = Array.isArray(corpo?.response?.[0]?.bookmakers) ? corpo.response[0].bookmakers : [];
  for (const livro of livros) {
    const apostas = Array.isArray(livro?.bets) ? livro.bets : [];
    const mercado = apostas.find((aposta) => /match winner|vencedor do jogo|^1x2$/i.test(String(aposta?.name || '')));
    if (!mercado) continue;
    const valores = Array.isArray(mercado.values) ? mercado.values : [];
    const ler = (...nomes) => {
      const item = valores.find((valor) => nomes.includes(String(valor?.value || '').toLowerCase()));
      const numero = Number(item?.odd);
      return numero > 1 ? numero : null;
    };
    const oddHome = ler('home', '1');
    const oddAway = ler('away', '2');
    if (oddHome && oddAway) return { oddHome, oddAway, oddUnder05Ht: null };
  }
  return { oddHome: null, oddAway: null, oddUnder05Ht: null };
}

function oddUnder05HtDe(corpo) {
  const livros = Array.isArray(corpo?.response?.[0]?.bookmakers) ? corpo.response[0].bookmakers : [];
  for (const livro of livros) {
    const apostas = Array.isArray(livro?.bets) ? livro.bets : [];
    for (const aposta of apostas) {
      const nome = String(aposta?.name || '');
      const primeiroTempo = /first half|1st half|1º tempo|primeiro tempo/i.test(nome);
      if (!primeiroTempo || !/under|over|goal/i.test(nome)) continue;
      const valores = Array.isArray(aposta.values) ? aposta.values : [];
      const item = valores.find((valor) => /^under\s*0\.5(?:0)?$/i.test(String(valor?.value || '').trim()));
      const odd = Number(item?.odd);
      if (odd >= 1.15 && odd <= 1.8) return Number(odd.toFixed(2));
    }
  }
  return null;
}

function lerNumeroSniper(lista, nomes) {
  const alvos = new Set(nomes.map((nome) => nome.toLowerCase()));
  const item = (Array.isArray(lista) ? lista : []).find((linha) => alvos.has(String(linha?.type || '').toLowerCase()));
  const valor = Number(String(item?.value ?? '').replace('%', '').replace(',', '.').trim());
  return Number.isFinite(valor) ? valor : null;
}

function valorEstatisticaSniper(lista, nomes) {
  const alvos = new Set(nomes.map((nome) => nome.toLowerCase()));
  const item = (Array.isArray(lista) ? lista : []).find((linha) => alvos.has(String(linha?.type || '').toLowerCase()));
  if (!item || item.value == null) return null;
  const bruto = String(item.value).replace('%', '').replace(',', '.').trim();
  if (!bruto) return null;
  const valor = Number(bruto);
  return Number.isFinite(valor) ? valor : null;
}

function xgEstimadoPorChutes(chutesNoAlvo, totalShots) {
  const noAlvo = Number.isFinite(chutesNoAlvo) ? chutesNoAlvo : 0;
  const total = Number.isFinite(totalShots) ? totalShots : noAlvo;
  const foraDoAlvo = Math.max(0, total - noAlvo);
  return (noAlvo * 0.28) + (foraDoAlvo * 0.06);
}

function clienteApiSniper() {
  return createRequire(import.meta.url)('./services/apiFootball.js');
}

function tetoDiarioApi() {
  const teto = Number(process.env.API_FOOTBALL_DAILY_LIMIT || 7500);
  return Number.isFinite(teto) && teto > 0 ? teto : 7500;
}

function lerSaldoRealSniper() {
  const relatorio = clienteApiSniper().relatorioCota();
  const limit = Number(relatorio?.limit);
  const remaining = Number(relatorio?.remaining);
  return {
    limit: Number.isFinite(limit) && limit > 0 ? limit : null,
    remaining: Number.isFinite(remaining) && remaining > 0 ? remaining : null
  };
}

function garantirDiaConsumoSniper() {
  const dia = diaSniper();
  if (consumoSniper.dia === dia) return;
  consumoSniper.dia = dia;
  consumoSniper.total = 0;
  saldoRealApi = null;
  avisoTetoSniper = false;
  avisoPisoEstatistica = false;
}

function sincronizarConsumoSniper() {
  garantirDiaConsumoSniper();
  const remaining = lerSaldoRealSniper().remaining;
  if (remaining == null) return false;
  saldoRealApi = remaining;
  consumoSniper.total = Math.max(0, tetoDiarioApi() - saldoRealApi);
  if (saldoRealApi >= PISO_COTA_SNIPER) avisoTetoSniper = false;
  return true;
}

function saldoValidadoSniper() {
  sincronizarConsumoSniper();
  if (saldoRealApi != null && Number.isFinite(saldoRealApi)) return saldoRealApi;
  return Math.max(0, tetoDiarioApi() - (Number(consumoSniper.total) || 0));
}

function reservarCotaSniper() {
  garantirDiaConsumoSniper();
  const saldo = saldoValidadoSniper();
  if (saldo < PISO_COTA_SNIPER) {
    if (!avisoTetoSniper) {
      avisoTetoSniper = true;
      console.warn(`[SNIPER] Pausa até o reset: saldo real da API-Football em ${saldo} (piso ${PISO_COTA_SNIPER}).`);
    }
    return false;
  }
  if (saldoRealApi == null && consumoSniper.total >= TETO_SNIPER_DIA) {
    if (!avisoTetoSniper) {
      avisoTetoSniper = true;
      console.warn('[SNIPER] Pausa até amanhã: consumo local chegou a 6800 sem header de saldo da API-Football.');
    }
    return false;
  }
  return true;
}

function origemDoPedidoSniper(caminho) {
  const texto = String(caminho || '');
  if (texto.startsWith('/odds')) return 'odds';
  if (texto.startsWith('/fixtures/statistics')) return 'sniper_stats';
  return 'outros';
}

function estatisticaPausadaPorSaldo() {
  const saldo = saldoValidadoSniper();
  if (saldo < PISO_ESTATISTICA_SNIPER) {
    if (!avisoPisoEstatistica) {
      avisoPisoEstatistica = true;
      console.warn(`[SNIPER] Pausa de /fixtures/statistics: saldo real ${saldo} abaixo de ${PISO_ESTATISTICA_SNIPER}.`);
    }
    return true;
  }
  avisoPisoEstatistica = false;
  return false;
}

async function pedirApiSniper(caminho, opcoes = {}) {
  const estatistica = String(caminho || '').startsWith('/fixtures/statistics');
  if (estatistica) {
    if (estatisticaPausadaPorSaldo()) return null;
  } else if (!reservarCotaSniper()) {
    return null;
  }
  try {
    const corpo = await clienteApiSniper().pedir(caminho, {
      origem: origemDoPedidoSniper(caminho),
      cacheMs: Number(opcoes.cacheMs) || 0
    });
    if (!sincronizarConsumoSniper()) consumoSniper.total += 1;
    if (estatistica && corpo) estatisticasConsultadasCiclo += 1;
    return corpo;
  } catch (erro) {
    sincronizarConsumoSniper();
    if (/pausada até o reset/i.test(String(erro?.message || erro))) {
      if (!avisoPisoEstatistica) {
        avisoPisoEstatistica = true;
        console.warn(`[SNIPER] Pausa de /fixtures/statistics: saldo da API-Football abaixo de ${PISO_ESTATISTICA_SNIPER}.`);
      }
      return null;
    }
    throw erro;
  }
}

async function enviarTelegramSniper(texto) {
  const token = tokenDoTelegramSniper();
  if (!token) throw new Error('Telegram sem token.');
  const resposta = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: '@FutStatsLatamOficial',
      text: String(texto || '').slice(0, 4096)
    }),
    signal: AbortSignal.timeout(15000)
  });
  const corpo = await resposta.json().catch(() => null);
  if (!resposta.ok || corpo?.ok === false) {
    throw new Error(corpo?.description || `Telegram ${resposta.status}`);
  }
}

const IDS_SELECOES_ELITE = new Set(
  LIGAS_OFICIAIS
    .filter((liga) => liga.grupo === 'selecoes' && liga.id !== 10)
    .map((liga) => liga.id)
);

const PAISES_TIER1 = new Set([
  'england', 'spain', 'germany', 'italy', 'france', 'netherlands', 'portugal', 'belgium',
  'scotland', 'turkey', 'switzerland', 'austria', 'denmark', 'sweden', 'norway', 'finland',
  'iceland', 'poland', 'greece', 'czech republic', 'romania', 'croatia', 'hungary',
  'slovakia', 'slovenia', 'serbia', 'ukraine', 'bulgaria', 'ireland', 'northern ireland',
  'wales', 'uefa'
]);

function rotuloRadar(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function ligaYouthUefa(liga) {
  const nome = rotuloRadar(liga);
  return nome.includes('uefa') && nome.includes('youth league');
}

function ligaContinentalEuropeia(liga) {
  const nome = rotuloRadar(liga);
  if (nome.includes('champions league')) return true;
  if (nome.includes('europa league')) return true;
  if (nome.includes('conference league')) return true;
  if (nome.includes('uefa') && nome.includes('nations league')) return true;
  if (/\beuro\b/.test(nome) || nome.includes('european championship')) return true;
  if (nome.includes('uefa') && nome.includes('super cup')) return true;
  if (ligaYouthUefa(liga)) return true;
  return false;
}

function femininoEuropeuOuMundial(liga, pais) {
  const nome = rotuloRadar(liga);
  if (!nome.includes('women') && !nome.includes('feminino')) return false;
  const paisNorm = rotuloRadar(pais);
  return paisNorm === 'world' || PAISES_TIER1.has(paisNorm);
}

function selecaoDeElite(jogo) {
  const nome = rotuloRadar(jogo?.liga);
  if (IDS_SELECOES_ELITE.has(Number(jogo?.idLiga))) return true;
  if (nome.includes('uefa') && nome.includes('nations league')) return true;
  if (/\beuro\b/.test(nome) || nome.includes('european championship')) return true;
  if (nome.includes('copa america')) return true;
  if (nome.includes('world cup') && nome.includes('qualification')) {
    return nome.includes('europe') || nome.includes('south america');
  }
  return nome.includes('world cup');
}

function ehTier1(jogo) {
  const nome = rotuloRadar(jogo?.liga);
  if (nome.includes('concacaf') && nome.includes('nations league')) return false;
  if (selecaoDeElite(jogo)) return true;
  if (ligaContinentalEuropeia(jogo?.liga)) return true;
  if (PAISES_TIER1.has(rotuloRadar(jogo?.pais))) return true;
  return femininoEuropeuOuMundial(jogo?.liga, jogo?.pais);
}

function zebraForaDaEuropa(jogo) {
  const curto = String(jogo?.status || '').toUpperCase();
  return (curto === '1H' || curto === 'LIVE') && Number(jogo?.minuto) <= 42;
}

function textoRadar(titulo, jogo, detalhes, leitura) {
  const contexto = ehTier1(jogo)
    ? '🇪🇺🌍 TIER 1 (EUROPA / CHAMPIONS / FEMININO / SELEÇÕES): Ritmo alto e boa liquidez na LayBack. Priorizar Over Gols / Lay conforme sinal.'
    : '🌎 FORA DA EUROPA (FILTRO SNIPER): Zebra achou gol isolado no 1ºT. Validar pressão do favorito no SofaScore antes de entrar.';
  return [
    titulo,
    '',
    `🏆 Liga: ${jogo.liga}`,
    `⚽ Times: ${jogo.casa} x ${jogo.fora}`,
    `📊 Placar: ${jogo.golsCasa} x ${jogo.golsFora} | Minuto: ${jogo.minuto}'`,
    ...detalhes,
    '',
    `Leitura LayBack/Polymarket: ${leitura}`,
    '',
    '🧭 CONTEXTO & PLANO DE AÇÃO',
    contexto,
    '',
    `Stake padrão: ${STAKE_RADAR}`,
    "🛡️ Gestão: Stake US$ 4,00 | Stop Win Dia: +US$ 2,10 (3%) | Corte: 70' se não andar"
  ].join('\n');
}

function blocoDoTime(times, teamId) {
  const bloco = (Array.isArray(times) ? times : []).find((item) => Number(item?.team?.id) === Number(teamId));
  return Array.isArray(bloco?.statistics) ? bloco.statistics : [];
}

function resumoPressao(times, jogo) {
  const casa = blocoDoTime(times, jogo.idCasa);
  const fora = blocoDoTime(times, jogo.idFora);
  const xgCasa = valorEstatisticaSniper(casa, ['expected_goals', 'Expected Goals']);
  const xgFora = valorEstatisticaSniper(fora, ['expected_goals', 'Expected Goals']);
  const chutesCasaBruto = valorEstatisticaSniper(casa, ['Shots on Goal', 'Shots on Target']);
  const chutesForaBruto = valorEstatisticaSniper(fora, ['Shots on Goal', 'Shots on Target']);
  const totaisCasa = valorEstatisticaSniper(casa, ['Total Shots', 'Total shots']);
  const totaisFora = valorEstatisticaSniper(fora, ['Total Shots', 'Total shots']);
  const chutesCasa = chutesCasaBruto || 0;
  const chutesFora = chutesForaBruto || 0;
  const finalizacoes = totaisCasa == null && totaisFora == null
    ? chutesCasa + chutesFora
    : (totaisCasa || 0) + (totaisFora || 0);
  const vermelhos = (lado) => lerNumeroSniper(lado === 'casa' ? casa : fora, ['Red Cards']) || 0;
  const cantosCasa = lerNumeroSniper(casa, ['Corner Kicks', 'Corners', 'Corner kicks']) || 0;
  const cantosFora = lerNumeroSniper(fora, ['Corner Kicks', 'Corners', 'Corner kicks']) || 0;
  const vermelhosCasa = vermelhos('casa');
  const vermelhosFora = vermelhos('fora');
  const xgCasaF = xgCasa == null ? xgEstimadoPorChutes(chutesCasaBruto, totaisCasa) : xgCasa;
  const xgForaF = xgFora == null ? xgEstimadoPorChutes(chutesForaBruto, totaisFora) : xgFora;
  return {
    xgTotal: (xgCasa || 0) + (xgFora || 0),
    xgEstimado: xgCasa == null || xgFora == null,
    xgEstimadoTotal: xgCasaF + xgForaF,
    chutesTotal: chutesCasa + chutesFora,
    finalizacoes,
    escanteiosTotal: cantosCasa + cantosFora,
    vermelhosTotal: vermelhosCasa + vermelhosFora,
    lado: {
      casa: { xg: xgCasa || 0, chutes: chutesCasa, vermelhos: vermelhosCasa, cantos: cantosCasa },
      fora: { xg: xgFora || 0, chutes: chutesFora, vermelhos: vermelhosFora, cantos: cantosFora }
    }
  };
}

function xgParaMetodoF(pressao) {
  if (pressao?.xgEstimado && Number.isFinite(Number(pressao.xgEstimadoTotal))) {
    return Number(pressao.xgEstimadoTotal);
  }
  return Number(pressao?.xgTotal);
}

function jogoAoVivo(bruto) {
  const id = Number(bruto?.fixture?.id);
  const minuto = Number(bruto?.fixture?.status?.elapsed);
  const golsCasa = Number(bruto?.goals?.home);
  const golsFora = Number(bruto?.goals?.away);
  if (!Number.isFinite(id) || !Number.isFinite(minuto) || !Number.isFinite(golsCasa) || !Number.isFinite(golsFora)) return null;
  const casa = bruto?.teams?.home?.name || '';
  const fora = bruto?.teams?.away?.name || '';
  const liga = bruto?.league?.name || '';
  if (!ligaYouthUefa(liga) && deveIgnorarPartida(liga, casa, fora)) return null;
  return {
    id,
    minuto,
    status: bruto?.fixture?.status?.short,
    golsCasa,
    golsFora,
    gols: golsCasa + golsFora,
    casa,
    fora,
    liga,
    idLiga: Number(bruto?.league?.id) || null,
    pais: bruto?.league?.country || '',
    idCasa: bruto?.teams?.home?.id,
    idFora: bruto?.teams?.away?.id,
    tempo: tempoSniper(bruto?.fixture?.status?.short, minuto)
  };
}

const ARQUIVO_SHADOW = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'logs/shadow_audit.json');
const STATUS_FIM = new Set(['FT', 'AET', 'PEN']);
let shadowAudit = null;

function qualificaShadowF(jogo, pressao) {
  return motivosForaMetodoF(jogo, pressao).length === 0;
}

const IDS_PRIORIDADE_F = new Set([253, 94, 197, 128, 140]);
const IDS_LIGAS_OFICIAIS_F = new Set(LIGAS_OFICIAIS.map((liga) => Number(liga.id)));

function ligaPrioritariaMetodoF(jogo) {
  const id = Number(jogo?.idLiga);
  if (IDS_PRIORIDADE_F.has(id)) return true;
  const nome = rotuloRadar(jogo?.liga);
  const pais = rotuloRadar(jogo?.pais);
  if (/\bmls\b/.test(nome) || nome.includes('major league soccer')) return true;
  if (nome.includes('primeira liga') || nome.includes('liga portugal')) return true;
  if (nome.includes('super league') && (pais.includes('greece') || pais.includes('grecia'))) return true;
  if (nome.includes('liga profesional')) return true;
  const laLiga = nome === 'la liga' || nome === 'laliga' || nome.includes('la liga') || nome.includes('laliga');
  return laLiga && !nome.includes('2') && !nome.includes('segunda');
}

const ALIAS_PAIS_TIER1 = new Map([
  ['espana', 'spain'],
  ['espanha', 'spain'],
  ['alemanha', 'germany'],
  ['deutschland', 'germany'],
  ['inglaterra', 'england'],
  ['italia', 'italy'],
  ['franca', 'france'],
  ['holanda', 'netherlands'],
  ['belgica', 'belgium'],
  ['suica', 'switzerland'],
  ['turquia', 'turkey'],
  ['grecia', 'greece'],
  ['escocia', 'scotland'],
  ['portugal', 'portugal']
]);

function paisTier1(pais) {
  const rotulo = rotuloRadar(pais);
  if (PAISES_TIER1.has(rotulo)) return true;
  const alias = ALIAS_PAIS_TIER1.get(rotulo);
  return Boolean(alias && PAISES_TIER1.has(alias));
}

function nomeDeBaseOuAmador(nome) {
  return /\b(u17|u18|u19|u20|u21|u23|youth|juvenil|junior|juniors|amateur|amador|primavera|reserve|reserves|reserva|academy)\b/.test(nome);
}

function copaNacionalTier1(jogo) {
  const liga = jogo?.liga || '';
  if (ligaYouthUefa(liga) || deveIgnorarPartida(liga, jogo?.casa, jogo?.fora)) return false;
  const nome = rotuloRadar(liga);
  if (nomeDeBaseOuAmador(nome)) return false;
  const id = Number(jogo?.idLiga);
  if ([143, 45, 48, 137, 529, 66].includes(id)) return true;
  if (
    nome.includes('copa del rey')
    || nome.includes('dfb pokal')
    || /\bfa cup\b/.test(nome)
    || nome.includes('efl cup')
    || nome.includes('carabao')
    || nome.includes('coppa italia')
    || nome.includes('coupe de france')
  ) return true;
  if (nome === 'cup' || nome === 'cups') return false;
  if (!paisTier1(jogo?.pais) && !ehTier1(jogo)) return false;
  return /\b(copa|pokal|coupe|coppa|taca|cup)\b/.test(nome);
}

function ligaElegivelMetodoF(jogo) {
  const liga = jogo?.liga || '';
  if (!ligaYouthUefa(liga) && (deveIgnorarPartida(liga, jogo?.casa, jogo?.fora) || nomeDeBaseOuAmador(rotuloRadar(liga)))) return false;
  if (copaNacionalTier1(jogo)) return true;
  const id = Number(jogo?.idLiga);
  if (IDS_LIGAS_OFICIAIS_F.has(id)) return true;
  if (ehTier1(jogo)) return true;
  if (ligaEuropaOuBrasil(jogo)) return true;
  return ligaPrioritariaMetodoF(jogo);
}

function ligaElegivelMetodoU(jogo) {
  const liga = jogo?.liga || '';
  if (ligaYouthUefa(liga) || deveIgnorarPartida(liga, jogo?.casa, jogo?.fora) || nomeDeBaseOuAmador(rotuloRadar(liga))) return false;
  if (copaNacionalTier1(jogo)) return true;
  if (ligaBloqueadaShadowU(liga)) return false;
  const id = Number(jogo?.idLiga);
  if (IDS_LIGAS_OFICIAIS_F.has(id)) return true;
  if (ehTier1(jogo)) return true;
  return ligaEuropaOuBrasil(jogo);
}

function candidatoMetodoU(jogo) {
  const status = String(jogo?.status || '').toUpperCase();
  const minuto = Number(jogo?.minuto);
  if (minuto < 34 || minuto > 36 || (status !== '1H' && status !== 'LIVE')) return false;
  if (Number(jogo?.golsCasa) !== 0 || Number(jogo?.golsFora) !== 0) return false;
  return ligaElegivelMetodoU(jogo);
}

function bancaAtualMetodoF() {
  const livro = auditoriaShadow();
  const lucroF = livro.entradas
    .filter((item) => item.metodo === 'F' && item.status !== 'aberta')
    .reduce((soma, item) => soma + (Number(item.lucro) || 0), 0);
  try {
    const arquivo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'bets_database.json');
    const bruto = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    const bancaArquivo = Number(bruto?.bankroll);
    if (Number.isFinite(bancaArquivo) && bancaArquivo > 0) return bancaArquivo;
  } catch {
    /* planilha local opcional */
  }
  return Number((BANCA_INICIAL_BRL + lucroF).toFixed(2));
}

async function minutoUltimoGol(fixtureId) {
  try {
    const corpo = await pedirApiSniper(`/fixtures/events?fixture=${fixtureId}`);
    const eventos = Array.isArray(corpo?.response) ? corpo.response : [];
    const gols = eventos
      .filter((ev) => String(ev?.type || '').toLowerCase() === 'goal')
      .map((ev) => ({
        minuto: Number(ev?.time?.elapsed),
        extra: Number(ev?.time?.extra) || 0
      }))
      .filter((g) => Number.isFinite(g.minuto));
    if (!gols.length) return null;
    const ultimo = gols.reduce((a, b) => (a.minuto + a.extra >= b.minuto + b.extra ? a : b));
    return ultimo.extra ? `${ultimo.minuto}+${ultimo.extra}` : `${ultimo.minuto}`;
  } catch {
    return null;
  }
}

async function textoMetodoF(jogo, pressao, oddAoVivo = null) {
  const zerado = Number(jogo.golsCasa) === 0 && Number(jogo.golsFora) === 0;
  const minuto = Number(jogo.minuto);
  const banca = bancaAtualMetodoF();
  const stake = stakeDoisPorCento(banca);
  const escanteios = Number(pressao?.escanteiosTotal) || 0;
  const vermelhos = Number(pressao?.vermelhosTotal) || 0;
  const umUm = Number(jogo.golsCasa) === 1 && Number(jogo.golsFora) === 1;
  const minutoGol = umUm ? await minutoUltimoGol(jogo.id) : null;
  const xgF = xgParaMetodoF(pressao);
  const xgTexto = Number.isFinite(xgF) ? xgF.toFixed(2) : '0.00';
  const marcaXg = pressao?.xgEstimado ? ' (xG est.)' : '';

  const parecer = await parecerMetodoFComTimeout({
    casa: jogo.casa,
    fora: jogo.fora,
    placar: `${jogo.golsCasa}x${jogo.golsFora}`,
    minuto,
    xgTotal: xgTexto,
    chutesTotal: pressao.chutesTotal,
    escanteios,
    vermelhos,
    zerado
  });

  const linhas = [
    zerado ? '🔥 PRIORIDADE MÁXIMA (0x0)' : 'MÉTODO F (TIRO CURTO)',
    '',
    `🏆 Liga: ${jogo.liga}`,
    `⚽ Times: ${jogo.casa} x ${jogo.fora}`,
    `📊 Placar: ${jogo.golsCasa}x${jogo.golsFora} | Minuto: ${minuto}' (janela 75'–84')`,
    `🎯 xG total: ${xgTexto}${marcaXg} | 🥅 Chutes no alvo: ${pressao.chutesTotal}`,
    `🚩 Escanteios totais: ${escanteios} | 🟥 Cartões vermelhos: ${vermelhos}`
  ];
  if (minutoGol) linhas.push(`⚽ Minuto do último gol: ${minutoGol}'`);
  if (ligaPrioritariaMetodoF(jogo)) linhas.push('Liga prioritária do backtest.');
  const textoOdd = Number.isFinite(Number(oddAoVivo)) ? ` • Odd ref. API: ${Number(oddAoVivo).toFixed(2)}` : '';
  linhas.push(
    '',
    zerado ? `Mercado: Over 0.5 no 0x0, entre 75' e 84'${textoOdd}.` : `Mercado: Over 2.5 no 1x1, entre 75' e 84'${textoOdd}.`,
    `💰 Stake sugerida: ${formatarBrl(stake)} (2% da banca ${formatarBrl(banca)}). Marque o método F na planilha.`
  );
  if (parecer) linhas.push('', '🤖 Parecer técnico (IA):', parecer);
  return linhas.join('\n');
}

async function parecerMetodoFComTimeout(contexto) {
  let timer;
  const limite = new Promise((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[MÉTODO F] Gemini excedeu 4s em ${contexto?.casa} x ${contexto?.fora}. Alerta segue só com os números.`);
      resolve(null);
    }, 4000);
    if (typeof timer.unref === 'function') timer.unref();
  });
  const pedido = parecerTecnicoMetodoF(contexto).then(
    (texto) => {
      const limpo = String(texto || '').trim();
      return limpo || null;
    },
    (erro) => {
      console.warn(`[MÉTODO F] Gemini: ${erro?.message || erro}`);
      return null;
    }
  );
  try {
    return await Promise.race([pedido, limite]);
  } finally {
    clearTimeout(timer);
  }
}

function resultadoShadowF(golsEntrada, golsCasa, golsFora, stake = STAKE_METODO_F, odd = ODD_METODO_F) {
  const green = (Number(golsCasa) + Number(golsFora)) > Number(golsEntrada);
  const oddUsada = Number(odd) > 1 ? Number(odd) : ODD_METODO_F;
  return {
    status: green ? 'green' : 'red',
    lucro: green ? lucroGreenMetodoF(stake, oddUsada) : lucroRedMetodoF(stake)
  };
}

let shadowPronto = Promise.resolve();

function auditoriaShadow() {
  if (shadowAudit) return shadowAudit;
  try {
    const salvo = JSON.parse(fs.readFileSync(ARQUIVO_SHADOW, 'utf8'));
    shadowAudit = Array.isArray(salvo?.entradas) ? salvo : { entradas: [] };
  } catch {
    shadowAudit = { entradas: [] };
  }
  return shadowAudit;
}

function gravarShadow() {
  const livro = auditoriaShadow();
  try {
    fs.mkdirSync(path.dirname(ARQUIVO_SHADOW), { recursive: true });
    fs.writeFileSync(ARQUIVO_SHADOW, JSON.stringify(livro, null, 2));
  } catch (erro) {
    console.warn(`[SHADOW] cache local: ${erro?.message || erro}`);
  }
  const entradas = livro.entradas.slice();
  shadowPronto = shadowPronto
    .then(() => salvarEntradasShadow(entradas))
    .catch((erro) => console.warn(`[SHADOW] nuvem: ${erro?.message || erro}`));
}

shadowPronto = lerEntradasShadow()
  .then((entradas) => {
    if (!entradas.length) return;
    const local = auditoriaShadow().entradas;
    const mapa = new Map(entradas.map((item) => [String(item.id), item]));
    for (const item of local) {
      if (item?.metodo === 'U' && !entradaUCalibrada(item)) continue;
      const anterior = mapa.get(String(item.id));
      const anteriorFechado = anterior && anterior.status && anterior.status !== 'aberta';
      mapa.set(String(item.id), anteriorFechado && item.status === 'aberta' ? anterior : { ...anterior, ...item });
    }
    shadowAudit = { entradas: [...mapa.values()] };
  })
  .catch((erro) => console.warn(`[SHADOW] hidratação: ${erro?.message || erro}`));

export function sombrasEmMemoria() {
  return auditoriaShadow().entradas.slice();
}

function dinheiroShadow(valor) {
  return formatarBrl(valor, valor > 0);
}

function resumoShadow() {
  const entradas = auditoriaShadow().entradas;
  const fechadasF = entradas.filter((item) => item.metodo === 'F' && item.status !== 'aberta');
  const greens = fechadasF.filter((item) => item.status === 'green').length;
  const reds = fechadasF.length - greens;
  const lucro = fechadasF.reduce((soma, item) => soma + Number(item.lucro || 0), 0);
  const apostado = fechadasF.reduce((soma, item) => soma + (Number(item.stake) > 0 ? Number(item.stake) : STAKE_METODO_F), 0);
  const roi = apostado ? (lucro / apostado) * 100 : 0;
  const abertasF = entradas.filter((item) => item.metodo === 'F' && item.status === 'aberta').length;
  console.log(`[SHADOW F] ${greens} green / ${reds} red | lucro ${dinheiroShadow(lucro)} | ROI ${roi.toFixed(1)}% | abertas ${abertasF}`);

  if (fechadasF.length) {
    const porPlacar = ['0x0', '1x1'].map((pl) => {
      const grp = fechadasF.filter((i) => String(i.placar) === pl);
      const g = grp.filter((i) => i.status === 'green').length;
      const r = grp.length - g;
      const lc = grp.reduce((s, i) => s + Number(i.lucro || 0), 0);
      const rotulo = pl === '0x0' ? '0x0 (Over 0.5)' : '1x1 (Over 2.5)';
      return `${rotulo}: ${g}G/${r}R (${dinheiroShadow(lc)})`;
    }).join(' | ');
    console.log(`[SHADOW F • PLACAR] ${porPlacar}`);

    const faixas = [
      { nome: '1.80-2.19', min: 1.80, max: 2.199 },
      { nome: '2.20-2.49', min: 2.20, max: 2.499 },
      { nome: '2.50-2.89', min: 2.50, max: 2.899 },
      { nome: '2.90+', min: 2.90, max: 999 }
    ];
    const porOdd = faixas.map((fx) => {
      const grp = fechadasF.filter((i) => {
        const od = Number(i.odd);
        return Number.isFinite(od) && od >= fx.min && od <= fx.max;
      });
      if (!grp.length) return `${fx.nome}: 0`;
      const g = grp.filter((i) => i.status === 'green').length;
      const r = grp.length - g;
      const lc = grp.reduce((s, i) => s + Number(i.lucro || 0), 0);
      return `${fx.nome}: ${g}G/${r}R (${dinheiroShadow(lc)})`;
    }).join(' | ');
    console.log(`[SHADOW F • ODDS] ${porOdd}`);
  }

  const fechadasB = entradas.filter((item) => item.metodo === 'B' && item.status !== 'aberta');
  const comGol = fechadasB.filter((item) => item.golIntervalo).length;
  const abertasB = entradas.filter((item) => item.metodo === 'B' && item.status === 'aberta').length;
  console.log(`[SHADOW B] ${comGol} com gol no HT / ${fechadasB.length - comGol} sem gol | abertas ${abertasB}`);
  const fechadasU = entradas.filter((item) => item.metodo === 'U' && item.status !== 'aberta');
  const greensU = fechadasU.filter((item) => item.status === 'green').length;
  const lucroU = fechadasU.reduce((soma, item) => soma + Number(item.lucro || 0), 0);
  const apostadoU = fechadasU.length * 4;
  const roiU = apostadoU ? (lucroU / apostadoU) * 100 : 0;
  const abertasU = entradas.filter((item) => item.metodo === 'U' && item.status === 'aberta').length;
  console.log(`[SHADOW U] ${greensU} green / ${fechadasU.length - greensU} red | lucro ${dinheiroShadow(lucroU)} | ROI ${roiU.toFixed(1)}% | abertas ${abertasU}`);
  const fechadasU28 = entradas.filter((item) => item.metodo === 'U28' && item.status !== 'aberta');
  const greensU28 = fechadasU28.filter((item) => item.status === 'green').length;
  const lucroU28 = fechadasU28.reduce((soma, item) => soma + Number(item.lucro || 0), 0);
  const apostadoU28 = fechadasU28.length * 4;
  const roiU28 = apostadoU28 ? (lucroU28 / apostadoU28) * 100 : 0;
  const abertasU28 = entradas.filter((item) => item.metodo === 'U28' && item.status === 'aberta').length;
  console.log(`[SHADOW U28] ${greensU28} green / ${fechadasU28.length - greensU28} red | lucro ${dinheiroShadow(lucroU28)} | ROI ${roiU28.toFixed(1)}% | abertas ${abertasU28}`);
  const fechadasL = entradas.filter((item) => item.metodo === 'L' && item.status !== 'aberta');
  const greensL = fechadasL.filter((item) => item.status === 'green').length;
  const lucroL = fechadasL.reduce((soma, item) => soma + Number(item.lucro || 0), 0);
  const apostadoL = fechadasL.length * RESPONSABILIDADE_L;
  const roiL = apostadoL ? (lucroL / apostadoL) * 100 : 0;
  const abertasL = entradas.filter((item) => item.metodo === 'L' && item.status === 'aberta').length;
  console.log(`[SHADOW L] ${greensL} green / ${fechadasL.length - greensL} red | lucro ${dinheiroShadow(lucroL)} | ROI ${roiL.toFixed(1)}% | abertas ${abertasL}`);
  const fechadasS1 = entradas.filter((item) => item.metodo === 'S1' && item.status !== 'aberta');
  const greensS1 = fechadasS1.filter((item) => item.status === 'green').length;
  const lucroS1 = fechadasS1.reduce((soma, item) => soma + Number(item.lucro || 0), 0);
  const apostadoS1 = fechadasS1.length * STAKE_S1;
  const roiS1 = apostadoS1 ? (lucroS1 / apostadoS1) * 100 : 0;
  const abertasS1 = entradas.filter((item) => item.metodo === 'S1' && item.status === 'aberta').length;
  console.log(`[SHADOW S1] ${greensS1} green / ${fechadasS1.length - greensS1} red | lucro ${dinheiroShadow(lucroS1)} | ROI ${roiS1.toFixed(1)}% | abertas ${abertasS1}`);
  const fechadasS2 = entradas.filter((item) => item.metodo === 'S2' && item.status !== 'aberta');
  const greensS2 = fechadasS2.filter((item) => item.status === 'green').length;
  const lucroS2 = fechadasS2.reduce((soma, item) => soma + Number(item.lucro || 0), 0);
  const apostadoS2 = fechadasS2.length * STAKE_S2;
  const roiS2 = apostadoS2 ? (lucroS2 / apostadoS2) * 100 : 0;
  const abertasS2 = entradas.filter((item) => item.metodo === 'S2' && item.status === 'aberta').length;
  console.log(`[SHADOW S2] ${greensS2} green / ${fechadasS2.length - greensS2} red | lucro ${dinheiroShadow(lucroS2)} | ROI ${roiS2.toFixed(1)}% | abertas ${abertasS2}`);
}

async function lerOddAoVivoMetodoF(jogo) {
  const zerado = Number(jogo.golsCasa) === 0 && Number(jogo.golsFora) === 0;
  const linhaAlvo = zerado ? '0.5' : '2.5';
  try {
    const corpo = await pedirApiSniper(`/odds/live?fixture=${jogo.id}`);
    const oddsLista = Array.isArray(corpo?.response?.[0]?.odds) ? corpo.response[0].odds : [];
    for (const mercado of oddsLista) {
      const nome = String(mercado?.name || '').toLowerCase();
      if (!nome.includes('over/under') && !nome.includes('goals')) continue;
      if (nome.includes('1st') || nome.includes('half') || nome.includes('corner') || nome.includes('card')) continue;
      const valores = Array.isArray(mercado?.values) ? mercado.values : [];
      const item = valores.find((v) => (
        String(v?.value || '').toLowerCase().includes('over')
        && String(v?.handicap || v?.value || '').includes(linhaAlvo)
        && !v?.suspended
      ));
      const odd = Number(item?.odd);
      if (Number.isFinite(odd) && odd >= 1.40 && odd <= 6.00) {
        return { odd: Number(odd.toFixed(2)), fonte: 'ao-vivo' };
      }
    }
  } catch {
    /* fallback para ODD_METODO_F se o feed ao vivo não tiver odd aberta */
  }
  return { odd: ODD_METODO_F, fonte: 'fallback' };
}

function temLinhaMeioGol(texto) {
  return /(^|[^\d])0\.50?(?!\d)/.test(String(texto || '').toLowerCase().replace(',', '.'));
}

function mercadoUnder05HtAoVivo(nome) {
  const texto = String(nome || '').toLowerCase();
  if (/corner|card|booking|shot|yellow|player/.test(texto)) return false;
  const primeiroTempo = /1st half|first half|1st|primeiro tempo|1º tempo|\b1h\b|half-time|halftime/.test(texto);
  if (!primeiroTempo) return false;
  return /under|over|goal|total/.test(texto);
}

function oddUnder05DoValor(item, linhaNoMercado) {
  if (!item || item.suspended) return null;
  const value = String(item.value || '');
  if (!/under/i.test(value)) return null;
  const handicap = item.handicap == null ? '' : String(item.handicap);
  const linhaNoValor = temLinhaMeioGol(value) || temLinhaMeioGol(handicap);
  const outraLinha = /\d/.test(`${value} ${handicap}`) && !linhaNoValor;
  if (!linhaNoValor && !(linhaNoMercado && !outraLinha)) return null;
  const odd = Number(item.odd);
  return Number.isFinite(odd) && odd > 1 ? odd : null;
}

async function lerOddAoVivoMetodoU(jogo) {
  try {
    const corpo = await pedirApiSniper(`/odds/live?fixture=${jogo.id}`, { cacheMs: 60000 });
    const oddsLista = Array.isArray(corpo?.response?.[0]?.odds) ? corpo.response[0].odds : [];
    for (const mercado of oddsLista) {
      if (!mercadoUnder05HtAoVivo(mercado?.name)) continue;
      const linhaNoMercado = temLinhaMeioGol(mercado?.name);
      const valores = Array.isArray(mercado?.values) ? mercado.values : [];
      for (const item of valores) {
        const lida = oddUnder05DoValor(item, linhaNoMercado);
        if (lida == null || lida < 1.28 || lida > 2.10) continue;
        return { odd: Number(lida.toFixed(2)), fonte: 'ao-vivo' };
      }
    }
  } catch {
    /* fallback 1.34 quando o feed ao vivo não tem Under 0.5 do 1º tempo */
  }
  return { odd: ODD_FALLBACK_U, fonte: 'fallback' };
}

function textoMetodoS1(jogo, pressao, oddInfo) {
  const xg = Number(pressao?.xgTotal);
  const chutes = Number(pressao?.chutesTotal);
  const escanteios = Number(pressao?.escanteiosTotal);
  const odd = Number(oddInfo?.odd);
  const oddTexto = Number.isFinite(odd) ? odd.toFixed(2) : ODD_FALLBACK_S1.toFixed(2);
  const origem = oddInfo?.fonte === 'ao-vivo' ? 'ao vivo' : 'fallback';
  const gols = Number(jogo?.golsCasa) + Number(jogo?.golsFora);
  const linha = Number.isFinite(gols) ? (gols + 0.5).toFixed(1) : '0.5';
  return [
    '🔥 S1 — ABAFA REAL (Over +0.5 FT)',
    '',
    `🏆 Liga: ${jogo.liga}`,
    `⚽ Times: ${jogo.casa} x ${jogo.fora}`,
    `📊 Placar: ${jogo.golsCasa} x ${jogo.golsFora} | Minuto: ${jogo.minuto}'`,
    `🎯 xG total: ${Number.isFinite(xg) ? xg.toFixed(2) : '—'} | 🥅 No alvo: ${Number.isFinite(chutes) ? chutes : '—'} | 🚩 Escanteios: ${Number.isFinite(escanteios) ? escanteios : '—'}`,
    `📌 Mercado: Over ${linha} FT`,
    `💰 Odd: ${oddTexto} (${origem})`,
    `💵 Stake: US$ ${STAKE_S1.toFixed(2).replace('.', ',')}`
  ].join('\n');
}

function textoMetodoS2(jogo, pressao, oddInfo) {
  const xg = Number(pressao?.xgTotal);
  const chutes = Number(pressao?.chutesTotal);
  const escanteios = Number(pressao?.escanteiosTotal);
  const odd = Number(oddInfo?.odd);
  const oddTexto = Number.isFinite(odd) ? odd.toFixed(2) : ODD_FALLBACK_S2.toFixed(2);
  const origem = oddInfo?.fonte === 'ao-vivo' ? 'ao vivo' : 'fallback';
  const gols = Number(jogo?.golsCasa) + Number(jogo?.golsFora);
  const linha = Number.isFinite(gols) ? (gols + 1.5).toFixed(1) : '1.5';
  return [
    '🧊 S2 — JOGO MORTO (Under +1.5 FT)',
    '',
    `🏆 Liga: ${jogo.liga}`,
    `⚽ Times: ${jogo.casa} x ${jogo.fora}`,
    `📊 Placar: ${jogo.golsCasa} x ${jogo.golsFora} | Minuto: ${jogo.minuto}'`,
    `🎯 xG total: ${Number.isFinite(xg) ? xg.toFixed(2) : '—'} | 🥅 No alvo: ${Number.isFinite(chutes) ? chutes : '—'} | 🚩 Escanteios: ${Number.isFinite(escanteios) ? escanteios : '—'}`,
    `📌 Mercado: Under ${linha} FT`,
    `💰 Odd: ${oddTexto} (${origem})`,
    `💵 Stake: US$ ${STAKE_S2.toFixed(2).replace('.', ',')}`
  ].join('\n');
}

function textoMetodoU(jogo, pressao, oddInfo) {
  const xg = Number(pressao?.xgTotal);
  const chutes = Number(pressao?.chutesTotal);
  const odd = Number(oddInfo?.odd);
  const oddTexto = Number.isFinite(odd) ? odd.toFixed(2) : ODD_FALLBACK_U.toFixed(2);
  const origem = oddInfo?.fonte === 'ao-vivo' ? 'ao vivo' : 'fallback';
  const minuto = Number(jogo?.minuto);
  const minutoTexto = Number.isFinite(minuto) ? String(minuto) : '34–36';
  return [
    `🧊 MÉTODO U — UNDER 0.5 HT (${minutoTexto}')`,
    '',
    `🏆 Liga: ${jogo.liga}`,
    `⚽ Confronto: ${jogo.casa} x ${jogo.fora}`,
    `📊 Placar: 0x0 (${minutoTexto}')`,
    `🎯 xG total: ${Number.isFinite(xg) ? xg.toFixed(2) : '—'}`,
    `🥅 Chutes no alvo: ${Number.isFinite(chutes) ? chutes : '—'}`,
    `💰 Odd ao vivo: ${oddTexto} (${origem})`
  ].join('\n');
}

function textoMetodoL(jogo, sinal, oddInfo) {
  const nomeFav = sinal.lado === 'casa' ? jogo.casa : jogo.fora;
  const ladoTicklay = sinal.lado === 'casa' ? 'Home' : 'Away';
  const oddLay = Number(oddInfo?.odd);
  const oddLayTexto = Number.isFinite(oddLay) ? oddLay.toFixed(2) : '—';
  const origemLay = oddInfo?.fonte === 'feed' ? 'do feed' : (oddInfo?.fonte || 'do feed');
  return [
    '🛡️ MÉTODO L — LAY GOLEADA FAVORITO',
    '',
    `🏆 Liga: ${jogo.liga}`,
    `⚽ Times: ${jogo.casa} x ${jogo.fora}`,
    `📊 Placar: ${jogo.golsCasa} x ${jogo.golsFora} | Minuto: ${jogo.minuto}'`,
    `⭐ Favorito: ${nomeFav} (odd pré-jogo ${Number(sinal.oddFavorito).toFixed(2)}) | Opção: ${sinal.opcao}`,
    `📌 Mercado na ticklay.com: Placar exato → Lay Any Other ${ladoTicklay} Win`,
    `💰 Odd lay de referência (${origemLay}): ${oddLayTexto}`,
    `💵 Responsabilidade sugerida: ${dinheiroUsd(RESPONSABILIDADE_L)} (banca ${dinheiroUsd(BANCA_ALERTA_USD)} | máx. 3 abertas)`,
    'Confirmar liquidez na coluna CONTRA na ticklay.com. Segurar até FT.'
  ].join('\n');
}

async function pressaoMetodoU(jogo) {
  const corpo = await pedirApiSniper(`/fixtures/statistics?fixture=${jogo.id}`);
  if (!corpo) return null;
  const pressao = resumoPressao(corpo.response, jogo);
  if (pressao) cachePressaoU.set(jogo.id, { em: Date.now(), pressao });
  return pressao || null;
}

async function registrarShadowF(jogo, pressao, oddInfo = null) {
  await shadowPronto;
  if (!qualificaShadowF(jogo, pressao)) return;
  const livro = auditoriaShadow();
  if (livro.entradas.some((item) => item.metodo === 'F' && item.fixtureId === jogo.id)) return;
  const zerado = Number(jogo.golsCasa) === 0 && Number(jogo.golsFora) === 0;
  const leituraOdd = oddInfo || (await lerOddAoVivoMetodoF(jogo));
  livro.entradas.push({
    id: `F-${jogo.id}`,
    metodo: 'F',
    fixtureId: jogo.id,
    liga: jogo.liga,
    casa: jogo.casa,
    fora: jogo.fora,
    minuto: jogo.minuto,
    placar: `${jogo.golsCasa}x${jogo.golsFora}`,
    mercado: zerado ? 'Over 0.5 (0x0)' : 'Over 2.5 (1x1)',
    gols: jogo.golsCasa + jogo.golsFora,
    xg: Number(Number(xgParaMetodoF(pressao)).toFixed(2)),
    noAlvo: Number(pressao.chutesTotal),
    stake: STAKE_METODO_F,
    odd: leituraOdd.odd,
    oddFonte: leituraOdd.fonte,
    status: 'aberta',
    lucro: null,
    placarFinal: null,
    ultimoMinuto: jogo.minuto,
    em: new Date().toISOString()
  });
  gravarShadow();
}

async function registrarShadowB(jogo, pressao) {
  await shadowPronto;
  const livro = auditoriaShadow();
  if (livro.entradas.some((item) => item.metodo === 'B' && item.fixtureId === jogo.id)) return;
  livro.entradas.push({
    id: `B-${jogo.id}`,
    metodo: 'B',
    fixtureId: jogo.id,
    liga: jogo.liga,
    casa: jogo.casa,
    fora: jogo.fora,
    minuto: jogo.minuto,
    placar: `${jogo.golsCasa}x${jogo.golsFora}`,
    gols: jogo.golsCasa + jogo.golsFora,
    xg: Number(Number(pressao.xgTotal).toFixed(2)),
    noAlvo: Number(pressao.chutesTotal),
    stake: 4,
    status: 'aberta',
    golIntervalo: null,
    placarIntervalo: null,
    em: new Date().toISOString()
  });
  gravarShadow();
}

async function registrarShadowU(jogo, pressao, oddInfo = null) {
  await shadowPronto;
  if (!qualificaShadowU(jogo, pressao)) return;
  const livro = auditoriaShadow();
  if (livro.entradas.some((item) => item.metodo === 'U' && item.fixtureId === jogo.id)) return;
  const casa = Number(jogo.golsCasa);
  const fora = Number(jogo.golsFora);
  let odd;
  let fonte;
  if (oddInfo && Number.isFinite(Number(oddInfo.odd))) {
    odd = oddEntradaShadowU(oddInfo.odd);
    fonte = oddInfo.fonte === 'ao-vivo' && odd === Number(Number(oddInfo.odd).toFixed(2)) ? 'ao-vivo' : 'fallback';
  } else {
    const oddPre = oddsPreJogoMap.get(jogo.id)?.oddUnder05Ht;
    odd = oddEntradaShadowU(oddPre);
    fonte = Number.isFinite(Number(oddPre)) && odd === Number(Number(oddPre).toFixed(2)) ? 'ao-vivo' : 'fallback';
  }
  livro.entradas.push({
    id: `U-${jogo.id}`,
    metodo: 'U',
    fixtureId: jogo.id,
    liga: jogo.liga,
    casa: jogo.casa,
    fora: jogo.fora,
    minuto: jogo.minuto,
    placar: `${casa}x${fora}`,
    mercado: 'Under 0.5 HT',
    gols: casa + fora,
    xg: Number(Number(pressao.xgTotal).toFixed(2)),
    noAlvo: Number(pressao.chutesTotal),
    stake: 4,
    odd,
    oddFonte: fonte,
    status: 'aberta',
    lucro: null,
    placarIntervalo: null,
    em: new Date().toISOString()
  });
  gravarShadow();
}

async function registrarShadowU28(jogo, pressao) {
  await shadowPronto;
  if (!qualificaShadowU28(jogo, pressao)) return;
  const livro = auditoriaShadow();
  if (livro.entradas.some((item) => item.metodo === 'U28' && item.fixtureId === jogo.id)) return;
  const casa = Number(jogo.golsCasa);
  const fora = Number(jogo.golsFora);
  const oddAoVivo = oddsPreJogoMap.get(jogo.id)?.oddUnder05Ht;
  const odd = oddEntradaShadowU28(oddAoVivo);
  const oddLida = Number.isFinite(Number(oddAoVivo)) && odd === Number(Number(oddAoVivo).toFixed(2));
  livro.entradas.push({
    id: `U28-${jogo.id}`,
    metodo: 'U28',
    fixtureId: jogo.id,
    liga: jogo.liga,
    casa: jogo.casa,
    fora: jogo.fora,
    minuto: jogo.minuto,
    placar: `${casa}x${fora}`,
    mercado: 'Under 0.5 HT',
    gols: casa + fora,
    xg: Number(Number(pressao.xgTotal).toFixed(2)),
    noAlvo: Number(pressao.chutesTotal),
    stake: 4,
    odd,
    oddFonte: oddLida ? 'ao-vivo' : 'fallback',
    status: 'aberta',
    lucro: null,
    placarIntervalo: null,
    em: new Date().toISOString()
  });
  gravarShadow();
}

const trilhaLayGoleada = new Map();

function observarPlacarLay(jogos) {
  const vistos = new Set();
  for (const jogo of jogos || []) {
    vistos.add(jogo.id);
    let trilha = trilhaLayGoleada.get(jogo.id);
    if (!trilha) {
      trilhaLayGoleada.set(jogo.id, {
        vistoDesde: Number(jogo.minuto),
        golsCasa: Number(jogo.golsCasa),
        golsFora: Number(jogo.golsFora),
        ultimoGolMinuto: null,
        amostras: []
      });
      continue;
    }
    if (Number(jogo.golsCasa) !== trilha.golsCasa || Number(jogo.golsFora) !== trilha.golsFora) {
      trilha.ultimoGolMinuto = Number(jogo.minuto);
      trilha.golsCasa = Number(jogo.golsCasa);
      trilha.golsFora = Number(jogo.golsFora);
    }
  }
  if (trilhaLayGoleada.size <= 500) return;
  for (const id of trilhaLayGoleada.keys()) {
    if (vistos.has(id)) continue;
    trilhaLayGoleada.delete(id);
    if (trilhaLayGoleada.size <= 400) break;
  }
}

function anotarChutesLay(jogo, pressao, favorito) {
  const chutes = Number(pressao?.lado?.[favorito?.lado]?.chutes);
  const trilha = trilhaLayGoleada.get(jogo?.id);
  if (!trilha || !Number.isFinite(chutes)) return;
  const ultima = trilha.amostras[trilha.amostras.length - 1];
  if (ultima && Number(ultima.minuto) === Number(jogo.minuto) && Number(ultima.chutes) === chutes) return;
  trilha.amostras.push({ minuto: Number(jogo.minuto), chutes });
  if (trilha.amostras.length > 30) trilha.amostras.splice(0, trilha.amostras.length - 30);
}

function jaTemShadowL(jogo) {
  return auditoriaShadow().entradas.some((item) => item.metodo === 'L' && item.fixtureId === jogo.id);
}

async function registrarShadowL(jogo, pressao) {
  await shadowPronto;
  const favorito = favoritoLayGoleada(oddsPreJogoMap.get(jogo.id));
  if (!favorito) return;
  anotarChutesLay(jogo, pressao, favorito);
  const livro = auditoriaShadow();
  if (livro.entradas.some((item) => item.metodo === 'L' && item.fixtureId === jogo.id)) return;
  const abertasL = livro.entradas.filter((item) => item.metodo === 'L' && item.status === 'aberta').length;
  if (abertasL >= 3) return;
  const sinal = qualificaShadowL(jogo, pressao, {
    favorito,
    trilha: trilhaLayGoleada.get(jogo.id)
  });
  if (!sinal) return;
  const odds = oddsPreJogoMap.get(jogo.id);
  const lida = sinal.lado === 'casa' ? odds?.layGoleadaCasa : odds?.layGoleadaFora;
  const usada = oddLayEntradaShadowL(lida, sinal.opcao);
  const casa = Number(jogo.golsCasa);
  const fora = Number(jogo.golsFora);
  livro.entradas.push({
    id: `L-${jogo.id}`,
    metodo: 'L',
    fixtureId: jogo.id,
    liga: jogo.liga,
    casa: jogo.casa,
    fora: jogo.fora,
    minuto: jogo.minuto,
    placar: `${casa}x${fora}`,
    opcao: sinal.opcao,
    ladoFavorito: sinal.lado,
    oddFavorito: sinal.oddFavorito,
    mercado: 'Lay Goleada Favorito',
    gols: casa + fora,
    golsFavoritoEntrada: sinal.lado === 'fora' ? fora : casa,
    xg: Number(Number(pressao.xgTotal).toFixed(2)),
    xgFavorito: Number(Number(pressao.lado[sinal.lado].xg).toFixed(2)),
    noAlvo: sinal.chutesFavorito,
    stake: RESPONSABILIDADE_L,
    responsabilidade: RESPONSABILIDADE_L,
    odd: usada.odd,
    oddFonte: usada.fonte,
    status: 'aberta',
    lucro: null,
    placarFinal: null,
    favorito2x0: false,
    minuto2x0: null,
    ultimoMinuto: jogo.minuto,
    em: new Date().toISOString()
  });
  gravarShadow();
  console.log(`[SHADOW L] ${sinal.opcao} ${jogo.casa} x ${jogo.fora} ${jogo.minuto}' odd ${usada.odd} (${usada.fonte})`);
  try {
    await dispararAlerta(
      `L-${jogo.id}`,
      alertasMetodoLEnviados,
      textoMetodoL(jogo, sinal, usada),
      `[MÉTODO L] ${jogo.casa} x ${jogo.fora} ${jogo.minuto}' opção ${sinal.opcao} odd ${usada.odd} (${usada.fonte})`
    );
  } catch (erro) {
    console.warn(`[MÉTODO L] alerta ignorado: ${erro?.message || erro}`);
  }
}

function segundoTempoShadowS(jogo) {
  const status = String(jogo?.status || '').toUpperCase();
  return status === '2H' || status === 'LIVE';
}

function naJanelaShadowS1(jogo) {
  const minuto = Number(jogo?.minuto);
  return segundoTempoShadowS(jogo) && Number.isFinite(minuto) && minuto >= 60 && minuto <= 72;
}

function naJanelaShadowS2(jogo) {
  const minuto = Number(jogo?.minuto);
  return segundoTempoShadowS(jogo) && Number.isFinite(minuto) && minuto >= 62 && minuto <= 70;
}

function jaTemShadowMetodo(jogo, metodo) {
  return auditoriaShadow().entradas.some((item) => item.metodo === metodo && item.fixtureId === jogo.id);
}

function entradaShadowDoJogo(jogo, metodo) {
  return auditoriaShadow().entradas.find((item) => item.metodo === metodo && item.fixtureId === jogo.id) || null;
}

async function pressaoComCacheSniper(jogo) {
  const salvo = cachePressaoU.get(jogo.id);
  const cacheRecente = Boolean(salvo?.pressao) && Date.now() - Number(salvo.em) < COOLDOWN_ESTATISTICA_MS;
  if (cacheRecente) return salvo.pressao;
  if (podeEstatistica(jogo, Date.now())) {
    if (estatisticaPausadaPorSaldo()) return null;
    const corpo = await pedirApiSniper(`/fixtures/statistics?fixture=${jogo.id}`);
    if (!corpo) return null;
    cooldownEstatisticaSniper.set(jogo.id, Date.now());
    const pressao = resumoPressao(corpo.response, jogo);
    if (pressao) cachePressaoU.set(jogo.id, { em: Date.now(), pressao });
    return pressao;
  }
  return salvo?.pressao || null;
}

async function dispararMetodoSniperSeCouber(jogo, pressao) {
  const aberto = sniperLiberado(jogo);
  const tier1 = ehTier1(jogo);
  const metodoBruto = tier1 && aberto ? classificarMetodoSniper(jogo, pressao) : null;
  const politica = metodoBruto
    ? decisaoMetodoRanking(rankingLigas.get(Number(jogo.idLiga)), metodoBruto)
    : { enviar: false, cabecalho: '' };
  const metodo = politica.enviar ? metodoBruto : null;
  if (!metodo) return null;
  const chaveAlerta = `${jogo.id}_${jogo.tempo}`;
  const jaEnviado = alertasSniperEnviados.has(chaveAlerta);
  await dispararAlerta(
    chaveAlerta,
    alertasSniperEnviados,
    textoMetodoSniper(metodo, jogo, pressao, politica.cabecalho),
    `[SNIPER ${metodo}] ${jogo.casa} x ${jogo.fora} ${jogo.minuto}'`
  );
  if (metodo === 'B' && !jaEnviado && alertasSniperEnviados.has(chaveAlerta)) {
    try { await registrarShadowB(jogo, pressao); } catch (erro) {
      console.warn(`[SHADOW] registro B ignorado: ${erro?.message || erro}`);
    }
  }
  return metodo;
}

function linhaMaisGols(gols, extra) {
  return (Number(gols) + extra).toFixed(1);
}

function mercadoGolsFtAoVivo(nome) {
  const texto = String(nome || '').toLowerCase();
  if (/corner|card|booking|shot|yellow|player|1st|first half|half time|intervalo|1º tempo|primeiro tempo/.test(texto)) return false;
  return texto.includes('over/under') || texto.includes('goals') || texto.includes('goal');
}

function oddLinhaDoValor(item, lado, linha) {
  if (!item || item.suspended) return null;
  const value = String(item.value || '').toLowerCase();
  if (!value.includes(lado)) return null;
  const handicap = item.handicap == null ? '' : String(item.handicap);
  const texto = `${value} ${handicap}`.replace(',', '.');
  const linhaEscapada = String(linha).replace('.', '\\.');
  if (!new RegExp(`(^|[^\\d])${linhaEscapada}(?!\\d)`).test(texto)) return null;
  const odd = Number(item.odd);
  return Number.isFinite(odd) && odd > 1 ? Number(odd.toFixed(2)) : null;
}

async function lerOddAoVivoLinha(jogo, lado, linha, fallback) {
  try {
    const corpo = await pedirApiSniper(`/odds/live?fixture=${jogo.id}`, { cacheMs: 60000 });
    const oddsLista = Array.isArray(corpo?.response?.[0]?.odds) ? corpo.response[0].odds : [];
    for (const mercado of oddsLista) {
      if (!mercadoGolsFtAoVivo(mercado?.name)) continue;
      const valores = Array.isArray(mercado?.values) ? mercado.values : [];
      for (const item of valores) {
        const lida = oddLinhaDoValor(item, lado, linha);
        if (lida == null) continue;
        return { odd: lida, fonte: 'ao-vivo' };
      }
    }
  } catch {
    /* fallback quando o feed ao vivo não tem a linha */
  }
  return { odd: fallback, fonte: 'fallback' };
}

async function registrarShadowS1(jogo, pressao) {
  await shadowPronto;
  if (!qualificaShadowS1(jogo, pressao)) return;
  const livro = auditoriaShadow();
  if (livro.entradas.some((item) => item.metodo === 'S1' && item.fixtureId === jogo.id)) return;
  const casa = Number(jogo.golsCasa);
  const fora = Number(jogo.golsFora);
  const gols = casa + fora;
  const leituraOdd = await lerOddAoVivoLinha(jogo, 'over', linhaMaisGols(gols, 0.5), ODD_FALLBACK_S1);
  livro.entradas.push({
    id: `S1-${jogo.id}`,
    metodo: 'S1',
    fixtureId: jogo.id,
    liga: jogo.liga,
    casa: jogo.casa,
    fora: jogo.fora,
    minuto: jogo.minuto,
    placar: `${casa}x${fora}`,
    mercado: 'Over +0.5 FT',
    gols,
    xg: Number(Number(pressao.xgTotal).toFixed(2)),
    noAlvo: Number(pressao.chutesTotal),
    escanteios: Number(pressao.escanteiosTotal),
    vermelhos: Number(pressao.vermelhosTotal),
    stake: STAKE_S1,
    odd: leituraOdd.odd,
    oddFonte: leituraOdd.fonte,
    status: 'aberta',
    lucro: null,
    placarFinal: null,
    ultimoMinuto: jogo.minuto,
    em: new Date().toISOString()
  });
  gravarShadow();
  console.log(`[SHADOW S1] ${jogo.casa} x ${jogo.fora} ${jogo.minuto}' odd ${leituraOdd.odd} (${leituraOdd.fonte})`);
}

async function registrarShadowS2(jogo, pressao) {
  if (!METODO_S2_ATIVO) return;
  await shadowPronto;
  if (!qualificaShadowS2(jogo, pressao)) return;
  const livro = auditoriaShadow();
  if (livro.entradas.some((item) => item.metodo === 'S2' && item.fixtureId === jogo.id)) return;
  const casa = Number(jogo.golsCasa);
  const fora = Number(jogo.golsFora);
  const gols = casa + fora;
  const leituraOdd = await lerOddAoVivoLinha(jogo, 'under', linhaMaisGols(gols, 1.5), ODD_FALLBACK_S2);
  livro.entradas.push({
    id: `S2-${jogo.id}`,
    metodo: 'S2',
    fixtureId: jogo.id,
    liga: jogo.liga,
    casa: jogo.casa,
    fora: jogo.fora,
    minuto: jogo.minuto,
    placar: `${casa}x${fora}`,
    mercado: 'Under +1.5 FT',
    gols,
    xg: Number(Number(pressao.xgTotal).toFixed(2)),
    noAlvo: Number(pressao.chutesTotal),
    escanteios: Number(pressao.escanteiosTotal),
    stake: STAKE_S2,
    odd: leituraOdd.odd,
    oddFonte: leituraOdd.fonte,
    status: 'aberta',
    lucro: null,
    placarFinal: null,
    ultimoMinuto: jogo.minuto,
    em: new Date().toISOString()
  });
  gravarShadow();
  console.log(`[SHADOW S2] ${jogo.casa} x ${jogo.fora} ${jogo.minuto}' odd ${leituraOdd.odd} (${leituraOdd.fonte})`);
}

async function acompanharShadow(jogos) {
  await shadowPronto;
  const livro = auditoriaShadow();
  const abertas = livro.entradas.filter((item) => item.status === 'aberta');
  if (!abertas.length || !Array.isArray(jogos) || !jogos.length) return;
  const porId = new Map(jogos.map((jogo) => [jogo.id, jogo]));
  let fechou = false;
  let mudou = false;
  for (const item of abertas) {
    const aoVivo = porId.get(item.fixtureId);
    if ((item.metodo === 'U' || item.metodo === 'U28') && aoVivo && String(aoVivo.status || '').toUpperCase() === 'HT') {
      const resultado = item.metodo === 'U28'
        ? resultadoShadowU28(item.gols, aoVivo.golsCasa, aoVivo.golsFora, item.odd)
        : resultadoShadowU(item.gols, aoVivo.golsCasa, aoVivo.golsFora, item.odd);
      item.status = resultado.status;
      item.lucro = resultado.lucro;
      item.stake = 4;
      item.placarIntervalo = `${aoVivo.golsCasa}x${aoVivo.golsFora}`;
      item.placarFinal = item.placarIntervalo;
      item.fechadoEm = new Date().toISOString();
      fechou = true;
      continue;
    }
    if (item.metodo === 'B' && aoVivo && String(aoVivo.status || '').toUpperCase() === 'HT') {
      const gols = aoVivo.golsCasa + aoVivo.golsFora;
      item.golIntervalo = gols > item.gols;
      item.status = item.golIntervalo ? 'green' : 'sem-gol';
      item.placarIntervalo = `${aoVivo.golsCasa}x${aoVivo.golsFora}`;
      item.fechadoEm = new Date().toISOString();
      fechou = true;
      continue;
    }
    if (item.metodo === 'L') {
      const casa = aoVivo ? aoVivo.golsCasa : item.ultimoCasa;
      const fora = aoVivo ? aoVivo.golsFora : item.ultimoFora;
      const minuto = aoVivo ? aoVivo.minuto : item.ultimoMinuto;
      if (aoVivo) {
        item.ultimoMinuto = aoVivo.minuto;
        item.ultimoCasa = aoVivo.golsCasa;
        item.ultimoFora = aoVivo.golsFora;
        item.vistoDepois = true;
      }
      if (casa != null && fora != null && favoritoAbriu2x0(item.ladoFavorito, casa, fora) && !item.favorito2x0) {
        item.favorito2x0 = true;
        item.minuto2x0 = minuto ?? null;
        mudou = true;
      }
      const fimAoVivo = aoVivo && STATUS_FIM.has(String(aoVivo.status || '').toUpperCase());
      const saiuNoFim = !aoVivo && item.vistoDepois && Number(item.ultimoMinuto) >= 90 && casa != null && fora != null;
      if (fimAoVivo || saiuNoFim) {
        const resultado = resultadoShadowL(item.ladoFavorito, casa, fora, item.odd);
        item.status = resultado.status;
        item.lucro = resultado.lucro;
        item.stake = RESPONSABILIDADE_L;
        item.responsabilidade = RESPONSABILIDADE_L;
        item.placarFinal = `${casa}x${fora}`;
        item.fechadoEm = new Date().toISOString();
        if (saiuNoFim) item.fonte = 'saiu-do-ao-vivo';
        fechou = true;
      }
      continue;
    }
    if (item.metodo === 'S1' || item.metodo === 'S2') {
      const stakeS = item.metodo === 'S1' ? STAKE_S1 : STAKE_S2;
      const resultadoDe = item.metodo === 'S1' ? resultadoShadowS1 : resultadoShadowS2;
      if (aoVivo) {
        item.ultimoMinuto = aoVivo.minuto;
        item.ultimoCasa = aoVivo.golsCasa;
        item.ultimoFora = aoVivo.golsFora;
        item.vistoDepois = true;
        if (STATUS_FIM.has(String(aoVivo.status || '').toUpperCase())) {
          const resultado = resultadoDe(item.gols, aoVivo.golsCasa, aoVivo.golsFora, item.odd);
          item.status = resultado.status;
          item.lucro = resultado.lucro;
          item.stake = stakeS;
          item.odd = resultado.odd;
          item.placarFinal = `${aoVivo.golsCasa}x${aoVivo.golsFora}`;
          item.fechadoEm = new Date().toISOString();
          fechou = true;
        }
      } else if (item.vistoDepois && Number(item.ultimoMinuto) >= 90) {
        const resultado = resultadoDe(item.gols, item.ultimoCasa, item.ultimoFora, item.odd);
        item.status = resultado.status;
        item.lucro = resultado.lucro;
        item.stake = stakeS;
        item.odd = resultado.odd;
        item.placarFinal = `${item.ultimoCasa}x${item.ultimoFora}`;
        item.fechadoEm = new Date().toISOString();
        item.fonte = 'saiu-do-ao-vivo';
        fechou = true;
      }
      continue;
    }
    if (item.metodo !== 'F') continue;
    if (aoVivo) {
      item.ultimoMinuto = aoVivo.minuto;
      item.ultimoCasa = aoVivo.golsCasa;
      item.ultimoFora = aoVivo.golsFora;
      item.vistoDepois = true;
      if (STATUS_FIM.has(String(aoVivo.status || '').toUpperCase())) {
        const stakeF = Number(item.stake) > 0 ? Number(item.stake) : STAKE_METODO_F;
        const resultado = resultadoShadowF(item.gols, aoVivo.golsCasa, aoVivo.golsFora, stakeF, item.odd);
        item.status = resultado.status;
        item.lucro = resultado.lucro;
        item.stake = stakeF;
        item.placarFinal = `${aoVivo.golsCasa}x${aoVivo.golsFora}`;
        item.fechadoEm = new Date().toISOString();
        fechou = true;
      }
    } else if (item.vistoDepois && Number(item.ultimoMinuto) >= 90) {
      const stakeF = Number(item.stake) > 0 ? Number(item.stake) : STAKE_METODO_F;
      const resultado = resultadoShadowF(item.gols, item.ultimoCasa, item.ultimoFora, stakeF, item.odd);
      item.status = resultado.status;
      item.lucro = resultado.lucro;
      item.stake = stakeF;
      item.placarFinal = `${item.ultimoCasa}x${item.ultimoFora}`;
      item.fechadoEm = new Date().toISOString();
      item.fonte = 'saiu-do-ao-vivo';
      fechou = true;
    }
  }
  if (!fechou && !mudou) return;
  gravarShadow();
  if (fechou) resumoShadow();
}

async function dispararAlerta(chave, conjunto, texto, log) {
  if (conjunto.has(chave)) return;
  conjunto.add(chave);
  try {
    await enviarTelegramSniper(texto);
    console.log(log);
  } catch (erro) {
    conjunto.delete(chave);
    throw erro;
  }
}

const IDS_BRASIL_RADAR = new Set([71, 72, 73]);
const radarExpandido = { dia: '', ids: new Set() };

function ligarRadarDia() {
  const dia = diaSniper();
  if (radarExpandido.dia !== dia) {
    radarExpandido.dia = dia;
    radarExpandido.ids = new Set();
  }
}

function limparRadarEncerrados(idsAoVivo) {
  for (const id of radarExpandido.ids) {
    if (!idsAoVivo.has(id)) radarExpandido.ids.delete(id);
  }
}

function ligaEuropaOuBrasil(jogo) {
  if (IDS_BRASIL_RADAR.has(Number(jogo?.idLiga))) return true;
  if (ehTier1(jogo)) return true;
  const pais = rotuloRadar(jogo?.pais);
  return pais === 'brazil' || pais === 'brasil';
}

function pontuacaoPrioridadeRadar(jogo) {
  const status = String(jogo?.status || '').toUpperCase();
  const minuto = Number(jogo?.minuto);
  const casa = Number(jogo?.golsCasa);
  const fora = Number(jogo?.golsFora);
  const segundo = status === '2H' || (status === 'LIVE' && minuto >= 46);
  const primeiro = status === '1H' || (status === 'LIVE' && minuto <= 45);
  const empate01 = (casa === 0 && fora === 0) || (casa === 1 && fora === 1);
  if (segundo && minuto >= 60 && minuto <= 84 && empate01) return 100;
  if (segundo && minuto >= 50) return 70;
  if (segundo) return 50;
  if (primeiro) return 10;
  return 0;
}

function ligaPrincipalFila(jogo) {
  if (IDS_LIGAS_OFICIAIS_F.has(Number(jogo?.idLiga))) return true;
  if (ehTier1(jogo)) return true;
  return ligaEuropaOuBrasil(jogo);
}

function compararFilaEstatisticas(a, b) {
  const faixaA = ligaPrincipalFila(a) ? 1 : 0;
  const faixaB = ligaPrincipalFila(b) ? 1 : 0;
  if (faixaA !== faixaB) return faixaB - faixaA;
  return pontuacaoPrioridadeRadar(b) - pontuacaoPrioridadeRadar(a);
}

function ordenarFilaEstatisticas(fila) {
  if (fila.length < 2) return fila;
  return fila.slice().sort(compararFilaEstatisticas);
}

function ocuparRadar(jogo) {
  ligarRadarDia();
  radarExpandido.ids.add(jogo.id);
  return true;
}

function placarEmpateMetodoF(jogo) {
  const casa = Number(jogo?.golsCasa);
  const fora = Number(jogo?.golsFora);
  return (casa === 0 && fora === 0) || (casa === 1 && fora === 1);
}

function janelaEstatistica(jogo) {
  const status = String(jogo?.status || '').toUpperCase();
  const minuto = Number(jogo?.minuto);
  if (!Number.isFinite(minuto)) return null;
  const segundoTempo = status === '2H' || status === 'LIVE';
  if (!segundoTempo || minuto < 75 || minuto > 84 || !placarEmpateMetodoF(jogo)) return null;
  return '75-84';
}

function podeEstatistica(jogo, agora) {
  const ultimo = cooldownEstatisticaSniper.get(jogo.id) || 0;
  const minuto = Number(jogo.minuto);
  const janelaF = minuto >= 74 && minuto <= 84;
  return agora - ultimo >= (janelaF ? 55000 : COOLDOWN_ESTATISTICA_MS);
}

function logFiltroDescarte(jogo, motivo, pressao = null, usarXgEstimado = false) {
  const xg = pressao ? (usarXgEstimado ? xgParaMetodoF(pressao) : Number(pressao.xgTotal)) : null;
  const chutes = pressao ? Number(pressao.chutesTotal) : null;
  const xgTexto = Number.isFinite(xg) ? xg.toFixed(2) : '—';
  const chutesTexto = Number.isFinite(chutes) ? String(chutes) : '—';
  console.log(`[FILTRO] ${jogo.casa} x ${jogo.fora} (${jogo.liga}) | min: ${jogo.minuto} | placar: ${jogo.golsCasa}-${jogo.golsFora} | xG: ${xgTexto} | chutes: ${chutesTexto} | motivo: ${motivo}`);
}

function jogoDeLigaMonitorada(jogo) {
  if (IDS_LIGAS_OFICIAIS_F.has(Number(jogo?.idLiga))) return true;
  if (ehTier1(jogo) || paisTier1(jogo?.pais)) return true;
  const nome = rotuloRadar(jogo?.liga);
  return nome.includes('copa del rey')
    || nome.includes('dfb pokal')
    || /\bfa cup\b/.test(nome)
    || nome.includes('efl cup')
    || nome.includes('carabao')
    || nome.includes('coppa italia')
    || nome.includes('coupe de france');
}

function motivoBarreiraLiga(jogo, metodo) {
  if (deveIgnorarPartida(jogo?.liga, jogo?.casa, jogo?.fora) || ligaYouthUefa(jogo?.liga) || nomeDeBaseOuAmador(rotuloRadar(jogo?.liga))) {
    return 'base/amador';
  }
  if (metodo === 'U' && ligaBloqueadaShadowU(jogo?.liga)) return 'liga bloqueada no Método U';
  return 'fora da elegibilidade de liga/Tier 1';
}

function motivosForaMetodoU(jogo, pressao) {
  const motivos = [];
  const status = String(jogo?.status || '').toUpperCase();
  if (status !== '1H' && status !== 'LIVE') motivos.push(`status ${status || '—'} fora do 1º tempo`);
  if (Number(jogo?.golsCasa) !== 0 || Number(jogo?.golsFora) !== 0) motivos.push('placar fora de 0x0');
  if (!pressao) return motivos;
  const xg = Number(pressao.xgTotal);
  const chutes = Number(pressao.chutesTotal);
  if (!Number.isFinite(xg)) motivos.push('xG indisponível');
  else if (xg < 0.01) motivos.push(`xG ${xg.toFixed(2)} < 0.01`);
  else if (xg > 0.45) motivos.push(`xG ${xg.toFixed(2)} > 0.45`);
  if (!Number.isFinite(chutes) || chutes > 1) motivos.push(`chutes ${Number.isFinite(chutes) ? chutes : '—'} > 1`);
  return motivos;
}

function motivosForaMetodoF(jogo, pressao) {
  const motivos = [];
  const status = String(jogo?.status || '').toUpperCase();
  const minuto = Number(jogo?.minuto);
  if (status !== '2H' && status !== 'LIVE') motivos.push(`status ${status || '—'} fora do 2º tempo`);
  if (!Number.isFinite(minuto) || minuto < 75 || minuto > 84) motivos.push(`minuto ${Number.isFinite(minuto) ? minuto : '—'} fora de 75–84`);
  if (!placarEmpateMetodoF(jogo)) motivos.push('placar fora de 0x0/1x1');
  if (!pressao) {
    motivos.push('estatística sem xG e chutes');
    return motivos;
  }
  const xg = xgParaMetodoF(pressao);
  const chutes = Number(pressao.chutesTotal);
  if (!Number.isFinite(xg) || xg < 1.5) motivos.push(`xG ${Number.isFinite(xg) ? xg.toFixed(2) : '—'} < 1.50`);
  if (!Number.isFinite(chutes) || chutes < 5) motivos.push(`chutes ${Number.isFinite(chutes) ? chutes : '—'} < 5`);
  return motivos;
}

function naJanelaMetodoU(jogo) {
  const minuto = Number(jogo?.minuto);
  const status = String(jogo?.status || '').toUpperCase();
  return minuto >= 34 && minuto <= 36 && (status === '1H' || status === 'LIVE');
}

function naJanelaMetodoF(jogo) {
  const minuto = Number(jogo?.minuto);
  const status = String(jogo?.status || '').toUpperCase();
  return (status === '2H' || status === 'LIVE') && minuto >= 75 && minuto <= 84;
}

function registrarDescartesJanela(jogos) {
  for (const jogo of jogos) {
    const minuto = Number(jogo.minuto);
    const janelaU = minuto >= 34 && minuto <= 36;
    const janelaF = naJanelaMetodoF(jogo);
    if (janelaU && !alertasMetodoUEnviados.has(`U-${jogo.id}`) && !ligaElegivelMetodoU(jogo) && jogoDeLigaMonitorada(jogo)) {
      logFiltroDescarte(jogo, motivoBarreiraLiga(jogo, 'U'));
    }
    if (janelaU && !naJanelaMetodoU(jogo) && ligaElegivelMetodoU(jogo) && !alertasMetodoUEnviados.has(`U-${jogo.id}`)) {
      const motivos = motivosForaMetodoU(jogo, null);
      if (motivos.length) logFiltroDescarte(jogo, motivos.join('; '));
    }
    if (janelaF && !alertasMetodoFEnviados.has(jogo.id) && !ligaElegivelMetodoF(jogo) && jogoDeLigaMonitorada(jogo)) {
      logFiltroDescarte(jogo, motivoBarreiraLiga(jogo, 'F'));
    }
  }
}

async function cicloSniperXG() {
  if (sniperEmCurso) return;
  sniperEmCurso = true;
  let qtdFiltrados = 0;
  let varreduraU = 0;
  let elegiveisJanela = 0;
  try {
    estatisticasConsultadasCiclo = 0;
    const api = clienteApiSniper();
    const daRede = !api.aoVivoEmCache();
    if (daRede && !reservarCotaSniper()) return;
    const aoVivo = await api.listarCorpoAoVivo('sniper_live');
    if (daRede && !sincronizarConsumoSniper()) consumoSniper.total += 1;
    if (!aoVivo) return;
    const jogos = (Array.isArray(aoVivo.response) ? aoVivo.response : []).map(jogoAoVivo).filter(Boolean);
    limparRadarEncerrados(new Set(jogos.map((jogo) => jogo.id)));
    observarPlacarLay(jogos);
    const filaFavoritoGol = observarCandidatosFavoritoGol(jogos);
    try { await acompanharShadow(jogos); } catch (erro) {
      console.warn(`[SHADOW] acompanhamento ignorado: ${erro?.message || erro}`);
    }
    for (const item of filaFavoritoGol.novos) {
      try {
        if (!oddsPreJogoMap.has(item.jogo.id)) {
          const corpoOdds = await pedirApiSniper(`/odds?fixture=${item.jogo.id}`);
          if (corpoOdds) guardarOddsPreJogo(item.jogo.id, corpoOdds);
        }
        const sinal = classificarFavoritoSofreuGol(item.jogo, oddsPreJogoMap.get(item.jogo.id), item.anterior);
        if (!sinal && oddsPreJogoMap.has(item.jogo.id)) continue;
        golsFavoritoPendentes.set(item.jogo.id, {
          casa: Number(item.jogo.golsCasa),
          fora: Number(item.jogo.golsFora),
          anterior: item.anterior,
          ...(sinal || {})
        });
        console.log(`[FAVORITO GOL] pendente ${item.jogo.casa} x ${item.jogo.fora} ${item.jogo.golsCasa}x${item.jogo.golsFora} ${item.jogo.minuto}'`);
      } catch (erro) {
        console.warn(`[FAVORITO GOL] leitura inicial: ${erro?.message || erro}`);
      }
    }
    for (const jogo of filaFavoritoGol.confirmados) {
      try {
        const pendente = golsFavoritoPendentes.get(jogo.id);
        if (!pendente) continue;
        if (!oddsPreJogoMap.has(jogo.id)) {
          const corpoOdds = await pedirApiSniper(`/odds?fixture=${jogo.id}`);
          if (corpoOdds) guardarOddsPreJogo(jogo.id, corpoOdds);
        }
        const sinal = classificarFavoritoSofreuGol(jogo, oddsPreJogoMap.get(jogo.id), pendente.anterior) || (pendente.lado ? pendente : null);
        if (!sinal?.lado) {
          if (oddsPreJogoMap.has(jogo.id)) golsFavoritoPendentes.delete(jogo.id);
          continue;
        }
        if (ligaSemLiquidezFavoritoGol(jogo)) {
          golsFavoritoPendentes.delete(jogo.id);
          continue;
        }
        if (estatisticaPausadaPorSaldo()) break;
        const pressao = await pressaoComCacheSniper(jogo);
        if (!pressaoFavoritoGolTemFeed(pressao, sinal)) continue;
        const oddsAoVivo = await lerOddMatchWinnerAoVivo(jogo);
        const plano = sugerirMercadoFavoritoGol(jogo, pressao, sinal, oddsAoVivo);
        await dispararAlerta(
          chaveAlertaFavoritoGol(jogo),
          alertasFavoritoGolEnviados,
          textoAlertaFavoritoGol(jogo, sinal, plano),
          `[FAVORITO GOL] ${jogo.casa} x ${jogo.fora} ${jogo.golsCasa}x${jogo.golsFora} ${jogo.minuto}' → ${plano.mercado}`
        );
        golsFavoritoPendentes.delete(jogo.id);
      } catch (erro) {
        console.warn(`[FAVORITO GOL] ${jogo.casa} x ${jogo.fora}: ${erro?.message || erro}`);
      }
    }
    const agora = Date.now();
    for (const jogo of jogos) {
      if (sniperLiberado(jogo)) qtdFiltrados += 1;
    }
    for (const [id, salvo] of cachePressaoU) {
      if (agora - salvo.em > 10 * 60 * 1000) cachePressaoU.delete(id);
    }
    registrarDescartesJanela(jogos);
    elegiveisJanela = jogos.filter((jogo) => (
      (naJanelaMetodoU(jogo) && ligaElegivelMetodoU(jogo))
      || (naJanelaMetodoF(jogo) && ligaElegivelMetodoF(jogo))
    )).length;
    const filaU = [];
    for (const jogo of jogos) {
      if (!naJanelaMetodoU(jogo) || !ligaElegivelMetodoU(jogo) || alertasMetodoUEnviados.has(`U-${jogo.id}`)) continue;
      filaU.push(jogo);
    }
    for (const jogo of ordenarFilaEstatisticas(filaU)) {
      varreduraU += 1;
      try {
        if (estatisticaPausadaPorSaldo()) break;
        const pressaoU = await pressaoMetodoU(jogo);
        if (!pressaoU) {
          if (estatisticaPausadaPorSaldo()) break;
          logFiltroDescarte(jogo, 'estatística indisponível');
          continue;
        }
        if (!qualificaShadowU(jogo, pressaoU)) {
          const motivos = motivosForaMetodoU(jogo, pressaoU);
          if (motivos.length) logFiltroDescarte(jogo, motivos.join('; '), pressaoU);
          continue;
        }
        const oddU = await lerOddAoVivoMetodoU(jogo);
        try {
          await registrarShadowU(jogo, pressaoU, oddU);
        } catch (erro) {
          console.warn(`[SHADOW] registro U ignorado: ${erro?.message || erro}`);
        }
        await dispararAlerta(
          `U-${jogo.id}`,
          alertasMetodoUEnviados,
          textoMetodoU(jogo, pressaoU, oddU),
          `[MÉTODO U] ${jogo.casa} x ${jogo.fora} ${jogo.minuto}' xG ${Number(pressaoU.xgTotal).toFixed(2)} odd ${oddU.odd} (${oddU.fonte})`
        );
      } catch (erro) {
        console.warn(`[MÉTODO U] ${jogo.casa} x ${jogo.fora}: ${erro?.message || erro}`);
      }
    }
    const filaL = [];
    for (const jogo of jogos) {
      if (!janelaEntradaShadowL(jogo) || jaTemShadowL(jogo)) continue;
      filaL.push(jogo);
    }
    for (const jogo of filaL) {
      try {
        if (!oddsPreJogoMap.has(jogo.id)) {
          const corpoOdds = await pedirApiSniper(`/odds?fixture=${jogo.id}`);
          if (!corpoOdds) continue;
          guardarOddsPreJogo(jogo.id, corpoOdds);
        }
        let pressaoL = null;
        const salvoL = cachePressaoU.get(jogo.id);
        const cacheRecenteL = Boolean(salvoL?.pressao) && Date.now() - Number(salvoL.em) < COOLDOWN_ESTATISTICA_MS;
        if (cacheRecenteL) {
          pressaoL = salvoL.pressao;
        } else if (podeEstatistica(jogo, Date.now())) {
          if (estatisticaPausadaPorSaldo()) break;
          const corpoL = await pedirApiSniper(`/fixtures/statistics?fixture=${jogo.id}`);
          if (!corpoL) {
            if (estatisticaPausadaPorSaldo()) break;
            continue;
          }
          cooldownEstatisticaSniper.set(jogo.id, Date.now());
          pressaoL = resumoPressao(corpoL.response, jogo);
          if (pressaoL) cachePressaoU.set(jogo.id, { em: Date.now(), pressao: pressaoL });
        } else if (salvoL?.pressao) {
          pressaoL = salvoL.pressao;
        }
        if (!pressaoL) continue;
        try { await registrarShadowL(jogo, pressaoL); } catch (erro) {
          console.warn(`[SHADOW] registro L ignorado: ${erro?.message || erro}`);
        }
      } catch (erro) {
        console.warn(`[SHADOW L] ${jogo.casa} x ${jogo.fora}: ${erro?.message || erro}`);
      }
    }
    const filaS = [];
    for (const jogo of jogos) {
      const faltaS1 = naJanelaShadowS1(jogo) && (!jaTemShadowMetodo(jogo, 'S1') || !alertasMetodoS1Enviados.has(`S1-${jogo.id}`));
      const faltaS2 = METODO_S2_ATIVO && naJanelaShadowS2(jogo) && (!jaTemShadowMetodo(jogo, 'S2') || !alertasMetodoS2Enviados.has(`S2-${jogo.id}`));
      if (!faltaS1 && !faltaS2) continue;
      filaS.push(jogo);
    }
    for (const jogo of filaS) {
      try {
        if (estatisticaPausadaPorSaldo()) break;
        const pressaoS = await pressaoComCacheSniper(jogo);
        if (!pressaoS) {
          if (estatisticaPausadaPorSaldo()) break;
          continue;
        }
        try { await registrarShadowS1(jogo, pressaoS); } catch (erro) {
          console.warn(`[SHADOW] registro S1 ignorado: ${erro?.message || erro}`);
        }
        if (METODO_S2_ATIVO) {
          try { await registrarShadowS2(jogo, pressaoS); } catch (erro) {
            console.warn(`[SHADOW] registro S2 ignorado: ${erro?.message || erro}`);
          }
        }
        if (qualificaShadowS1(jogo, pressaoS) && !alertasMetodoS1Enviados.has(`S1-${jogo.id}`)) {
          const entradaS1 = entradaShadowDoJogo(jogo, 'S1');
          await dispararAlerta(
            `S1-${jogo.id}`,
            alertasMetodoS1Enviados,
            textoMetodoS1(jogo, pressaoS, { odd: entradaS1?.odd, fonte: entradaS1?.oddFonte }),
            `[S1] ${jogo.casa} x ${jogo.fora} ${jogo.minuto}' xG ${Number(pressaoS.xgTotal).toFixed(2)}`
          );
        }
        if (METODO_S2_ATIVO && qualificaShadowS2(jogo, pressaoS) && !alertasMetodoS2Enviados.has(`S2-${jogo.id}`)) {
          const entradaS2 = entradaShadowDoJogo(jogo, 'S2');
          await dispararAlerta(
            `S2-${jogo.id}`,
            alertasMetodoS2Enviados,
            textoMetodoS2(jogo, pressaoS, { odd: entradaS2?.odd, fonte: entradaS2?.oddFonte }),
            `[S2] ${jogo.casa} x ${jogo.fora} ${jogo.minuto}' xG ${Number(pressaoS.xgTotal).toFixed(2)}`
          );
        }
      } catch (erro) {
        console.warn(`[SHADOW S] ${jogo.casa} x ${jogo.fora}: ${erro?.message || erro}`);
      }
    }
    const filaSniper = [];
    for (const jogo of jogos) {
      if (!sniperLiberado(jogo) || !ehTier1(jogo)) continue;
      const chaveAlerta = `${jogo.id}_${jogo.tempo}`;
      if (alertasSniperEnviados.has(chaveAlerta)) continue;
      filaSniper.push(jogo);
    }
    for (const jogo of ordenarFilaEstatisticas(filaSniper)) {
      try {
        if (estatisticaPausadaPorSaldo()) break;
        const pressaoSniper = await pressaoComCacheSniper(jogo);
        if (!pressaoSniper) {
          if (estatisticaPausadaPorSaldo()) break;
          continue;
        }
        await dispararMetodoSniperSeCouber(jogo, pressaoSniper);
      } catch (erro) {
        console.warn(`[SNIPER] ${jogo.casa} x ${jogo.fora}: ${erro?.message || erro}`);
      }
    }
    const candidatosRadar = [];
    for (const jogo of jogos) {
      if (!naJanelaMetodoF(jogo) || !ligaElegivelMetodoF(jogo)) continue;
      candidatosRadar.push(jogo);
    }
    candidatosRadar.sort(compararFilaEstatisticas);
    const admitidos = [];
    for (const jogo of candidatosRadar) {
      if (ocuparRadar(jogo)) admitidos.push(jogo);
    }

    const filaStats = admitidos.filter((jogo) => podeEstatistica(jogo, agora));

    for (const jogo of filaStats) {
      let consultouEstatistica = false;
      let pressao = null;
      let disparouF = false;
      let motivoF = '';
      try {
        if (estatisticaPausadaPorSaldo()) break;
        if (!janelaEstatistica(jogo)) {
          logFiltroDescarte(
            jogo,
            placarEmpateMetodoF(jogo) ? 'fora da janela 75–84' : 'placar fora de 0x0/1x1'
          );
          continue;
        }
        const corpo = await pedirApiSniper(`/fixtures/statistics?fixture=${jogo.id}`);
        if (!corpo) {
          if (estatisticaPausadaPorSaldo()) break;
          logFiltroDescarte(jogo, 'estatística indisponível');
          continue;
        }
        consultouEstatistica = true;
        cooldownEstatisticaSniper.set(jogo.id, Date.now());
        pressao = resumoPressao(corpo.response, jogo);
        if (!pressao) {
          motivoF = 'estatística sem xG e chutes';
        } else {
          const motivos = motivosForaMetodoF(jogo, pressao);
          const qualificaF = motivos.length === 0;
          let oddF = { odd: ODD_METODO_F, fonte: 'fallback' };
          if (qualificaF) {
            try {
              const lida = await lerOddAoVivoMetodoF(jogo);
              if (lida && Number(lida.odd) > 1) oddF = lida;
            } catch (erro) {
              console.warn(`[MÉTODO F] odd ao vivo indisponível em ${jogo.casa} x ${jogo.fora}: ${erro?.message || erro}`);
            }
          }
          try { await registrarShadowF(jogo, pressao, qualificaF ? oddF : null); } catch (erro) {
            console.warn(`[SHADOW] registro F ignorado: ${erro?.message || erro}`);
          }
          if (qualificaF) {
            if (alertasMetodoFEnviados.has(jogo.id)) {
              motivoF = 'alerta já enviado neste jogo';
            } else {
              let mensagemF;
              try {
                mensagemF = await textoMetodoF(jogo, pressao, oddF.fonte === 'ao-vivo' ? oddF.odd : null);
              } catch (erro) {
                console.warn(`[MÉTODO F] texto: ${erro?.message || erro}`);
                const xgF = xgParaMetodoF(pressao);
                mensagemF = [
                  'MÉTODO F (TIRO CURTO)',
                  '',
                  `🏆 Liga: ${jogo.liga}`,
                  `⚽ Times: ${jogo.casa} x ${jogo.fora}`,
                  `📊 Placar: ${jogo.golsCasa}x${jogo.golsFora} | Minuto: ${jogo.minuto}' (janela 75'–84')`,
                  `🎯 xG total: ${Number.isFinite(xgF) ? xgF.toFixed(2) : '—'} | 🥅 Chutes no alvo: ${pressao.chutesTotal}`,
                  `Odd ref.: ${oddF.odd} (${oddF.fonte})`
                ].join('\n');
              }
              try {
                await dispararAlerta(
                  jogo.id,
                  alertasMetodoFEnviados,
                  mensagemF,
                  `[MÉTODO F] ${jogo.casa} x ${jogo.fora} ${jogo.minuto}' (odd ${oddF.odd} ${oddF.fonte})`
                );
                disparouF = alertasMetodoFEnviados.has(jogo.id);
                if (!disparouF) motivoF = 'disparo do Método F não confirmado';
              } catch (erro) {
                motivoF = `falha ao disparar alerta: ${erro?.message || erro}`;
              }
            }
          } else {
            motivoF = motivos.join('; ');
          }
          try { await registrarShadowU(jogo, pressao); } catch (erro) {
            console.warn(`[SHADOW] registro U ignorado: ${erro?.message || erro}`);
          }
        try { await registrarShadowU28(jogo, pressao); } catch (erro) {
          console.warn(`[SHADOW] registro U28 ignorado: ${erro?.message || erro}`);
        }
        await dispararMetodoSniperSeCouber(jogo, pressao);
        const tier1 = ehTier1(jogo);
        const lado = ladoFavoritoPerdendo(oddsPreJogoMap.get(jogo.id), jogo.golsCasa, jogo.golsFora);
        const favorito = lado ? pressao.lado[lado] : null;
        const naJanelaZebra = minutoNoIntervalo(jogo.status, jogo.minuto, 10, 65, ['1H', 'HT', '2H', 'LIVE']);
        const zebraLiberada = (tier1 || zebraForaDaEuropa(jogo)) && !ligaBloqueadaRanking(jogo);
        if (zebraLiberada && naJanelaZebra && favorito && favorito.vermelhos === 0 && favorito.xg >= 0.55 && favorito.chutes >= 3) {
          const odd = lado === 'casa' ? oddsPreJogoMap.get(jogo.id).oddHome : oddsPreJogoMap.get(jogo.id).oddAway;
          const nome = lado === 'casa' ? jogo.casa : jogo.fora;
          await dispararAlerta(
            jogo.id,
            alertasZebraEnviados,
            textoRadar('🚨 ZEBRA NA FRENTE', jogo, [
              `⭐ Super favorito: ${nome} (odd pré-jogo ${odd.toFixed(2)}) perdendo por 1 gol`,
              `🎯 xG do favorito: ${favorito.xg.toFixed(2)}`,
              `🥅 Chutes no alvo do favorito: ${favorito.chutes}`,
              '🟥 Cartão vermelho do favorito: não'
            ], 'favorito sem vermelho e com pressão para buscar o empate'),
            `[ZEBRA] ${jogo.casa} x ${jogo.fora} ${jogo.minuto}'`
          );
        }
        if (!ligaBloqueadaRanking(jogo) && tier1 && minutoNoIntervalo(jogo.status, jogo.minuto, 73, 78, ['2H']) && jogo.golsCasa === jogo.golsFora && pressao.xgTotal >= 2.25 && pressao.chutesTotal >= 8) {
          await dispararAlerta(
            jogo.id,
            alertasAbafaEnviados,
            textoRadar('⚡ ABAFA FINAL', jogo, [
              `🎯 xG somado: ${pressao.xgTotal.toFixed(2)}`,
              `🥅 Chutes no alvo: ${pressao.chutesTotal}`
            ], 'pressão máxima por gol nos minutos finais'),
            `[ABAFA] ${jogo.casa} x ${jogo.fora} ${jogo.minuto}'`
          );
        }
        }
      } catch (erro) {
        console.warn(`[SNIPER] ${jogo.casa} x ${jogo.fora}: ${erro?.message || erro}`);
        if (consultouEstatistica && !disparouF && !motivoF) motivoF = `erro no ciclo: ${erro?.message || erro}`;
      }
      if (consultouEstatistica && !disparouF) {
        logFiltroDescarte(jogo, motivoF || 'descartado sem motivo classificado', pressao, true);
      }
    }
  } catch (erro) {
    console.warn(`[SNIPER] ciclo ignorado: ${erro?.message || erro}`);
  } finally {
    sniperEmCurso = false;
    const saldoReal = saldoValidadoSniper();
    const usadasHoje = saldoRealApi != null
      ? Math.max(0, tetoDiarioApi() - saldoRealApi)
      : consumoSniper.total;
    const cota = `${usadasHoje} usadas, saldo ${saldoReal}`;
    const ritmoLive = madrugadaBrasilia() ? '180s' : '60s';
    console.log(`🎯 [SNIPER xG] Varredura concluída | Elegíveis na janela: ${elegiveisJanela} | Estatísticas consultadas: ${estatisticasConsultadasCiclo} | Jogos na janela quente: ${qtdFiltrados} | Radar F ${radarExpandido.ids.size} | Método U 34'–36': ${varreduraU} | Ritmo live: ${ritmoLive} | Cota Sniper hoje: ${cota}`);
  }
}

const INTERVALO_CICLO_MS = 60000;
const INTERVALO_MADRUGADA_MS = 180000;

function intervaloCicloSniper(agora = new Date()) {
  return madrugadaBrasilia(agora) ? INTERVALO_MADRUGADA_MS : INTERVALO_CICLO_MS;
}

function agendarCicloSniper() {
  const timer = setTimeout(() => {
    cicloSniperXG()
      .catch((erro) => {
        console.warn(`[SNIPER] ciclo ignorado: ${erro?.message || erro}`);
      })
      .finally(agendarCicloSniper);
  }, intervaloCicloSniper());
  if (typeof timer.unref === 'function') timer.unref();
}

agendarCicloSniper();