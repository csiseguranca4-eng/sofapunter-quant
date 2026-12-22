import { calcularProtocoloMensal } from './utils/gestaoSniperEngine.js';

export const BANCA_OPERACIONAL = 12.77;
/** Alternativa rápida: 300 → stake 2% = US$ 6,00 */
export const BANCA_ALTERNATIVA = 300;
export const CORTE_BANCA_MS = Date.parse('2026-11-28T03:00:00.000Z');
export const STAKE_PADRAO = 1;
export const INICIO_METODO = '2026-11-28';
export const CORTE_REGISTRO_MS = Date.parse('2026-11-28T03:00:00.000Z');

export const FASES_CDB = [
  { fase: 1, banca: 69.16, stake: 4, meta: 34.58 },
  { fase: 2, banca: 103.74, stake: 4.5, meta: 69.16 },
  { fase: 3, banca: 138.32, stake: 6, meta: 138.32 },
  { fase: 4, banca: 207.48, stake: 9, meta: 207.48 },
  { fase: 5, banca: 276.64, stake: 12, meta: null }
];

export function lerSaldoCdb() {
  try {
    if (localStorage.getItem('sp_cdb_corte') !== INICIO_METODO) {
      localStorage.setItem('sp_cdb_saldo', '0');
      localStorage.setItem('sp_cdb_corte', INICIO_METODO);
      return 0;
    }
    const salvo = Number(localStorage.getItem('sp_cdb_saldo'));
    if (Number.isFinite(salvo) && salvo >= 0) return Math.round(salvo * 100) / 100;
  } catch {
    /* o navegador pode bloquear o storage */
  }
  return 0;
}

export function faseAtual(saldoCdb) {
  const saldo = Math.max(0, Number(saldoCdb) || 0);
  let inicio = 0;
  for (const fase of FASES_CDB) {
    if (fase.meta == null) {
      return { ...fase, inicio, progresso: 1, noFase: Math.max(0, saldo - inicio) };
    }
    if (saldo < inicio + fase.meta) {
      const noFase = Math.max(0, saldo - inicio);
      return { ...fase, inicio, progresso: noFase / fase.meta, noFase };
    }
    inicio += fase.meta;
  }
  const ultima = FASES_CDB[FASES_CDB.length - 1];
  return { ...ultima, inicio, progresso: 1, noFase: Math.max(0, saldo - inicio) };
}

export function reais(valor, comSinal = false) {
  const numero = Number(valor) || 0;
  const absoluto = Math.abs(numero).toFixed(2).replace('.', ',');
  if (!comSinal) return `${numero < 0 ? '-' : ''}US$ ${absoluto}`;
  const sinal = numero > 0 ? '+' : numero < 0 ? '-' : '';
  return `${sinal}US$ ${absoluto}`;
}

export function textoResultadoStake(lucro, stake) {
  const ganho = Number(lucro) || 0;
  const base = Number(stake);
  const valor = reais(ganho, true);
  if (!(base > 0)) return valor;
  const percentual = (ganho / base) * 100;
  const texto = `${percentual > 0 ? '+' : ''}${percentual.toFixed(1).replace('.', ',')}%`;
  return `${valor} (${texto})`;
}

export function agruparDias(linhas, monthKey) {
  const mapa = new Map();
  (Array.isArray(linhas) ? linhas : []).forEach((linha) => {
    const dia = String(linha?.date || '');
    if (!dia.startsWith(`${monthKey}-`)) return;
    const atual = mapa.get(dia) || { lucro: 0, entradas: 0, fechadas: 0 };
    atual.entradas += 1;
    const status = String(linha.status || '').toUpperCase();
    if (status === 'GREEN' || status === 'RED' || status === 'CASHOUT') {
      atual.lucro = Math.round((atual.lucro + (Number(linha.lucro) || 0)) * 100) / 100;
      atual.fechadas += 1;
    }
    mapa.set(dia, atual);
  });
  return mapa;
}

export const APORTE_PROTOCOLO = 22;
export const META_PROTOCOLO = 5000;
const CHAVE_APORTES = 'sp_protocolo_aportes';
const CHAVE_CORTE_BANCA = 'sp_banca_corte';

export function normalizarAporte(item) {
  const valor = Math.round((Number(item?.valor) || 0) * 100) / 100;
  const em = String(item?.em || item?.created_at || '');
  const dataBruta = String(item?.data || em).slice(0, 10);
  const data = /^\d{4}-\d{2}-\d{2}$/.test(dataBruta) ? dataBruta : '';
  const mesFonte = String(item?.mes || data).slice(0, 7);
  const mes = /^\d{4}-\d{2}$/.test(mesFonte) ? mesFonte : '';
  if (!(valor > 0) || !mes) return null;
  return {
    id: String(item?.id || `aporte_${mes}_${em || valor}`),
    mes,
    valor,
    em,
    nota: String(item?.nota || '').trim(),
    data
  };
}

function lerAportesSalvos() {
  try {
    const lista = JSON.parse(localStorage.getItem(CHAVE_APORTES) || '[]');
    if (!Array.isArray(lista)) return [];
    return lista.map(normalizarAporte).filter(Boolean);
  } catch {
    return [];
  }
}

export function gravarAportes(lista) {
  const limpa = (Array.isArray(lista) ? lista : []).map(normalizarAporte).filter(Boolean);
  try {
    localStorage.setItem(CHAVE_APORTES, JSON.stringify(limpa));
  } catch {
    /* o navegador pode bloquear o storage */
  }
  return limpa;
}

export function combinarAportes(nuvem, locais) {
  const base = (Array.isArray(nuvem) ? nuvem : []).map(normalizarAporte).filter(Boolean);
  const extras = (Array.isArray(locais) ? locais : []).map(normalizarAporte).filter(Boolean).filter((item) => {
    if (base.some((outro) => String(outro.id) === String(item.id))) return false;
    return !base.some((outro) => (
      outro.mes === item.mes
      && outro.nota === item.nota
      && Math.abs(outro.valor - item.valor) < 0.001
    ));
  });
  return [...base, ...extras].sort((a, b) => String(b.em).localeCompare(String(a.em)) || String(b.id).localeCompare(String(a.id)));
}

export function sincronizarBancaLayback() {
  try {
    if (localStorage.getItem(CHAVE_CORTE_BANCA) === String(BANCA_OPERACIONAL)) return;
    const lista = lerAportesSalvos().filter((item) => Math.abs(item.valor - 35) > 0.001);
    localStorage.setItem(CHAVE_APORTES, JSON.stringify(lista));
    localStorage.setItem('sp_current_bank', String(BANCA_OPERACIONAL));
    localStorage.setItem(CHAVE_CORTE_BANCA, String(BANCA_OPERACIONAL));
  } catch {
    /* o navegador pode bloquear o storage */
  }
}

export function calcularStakeDoMes(bancaInicialDoMes) {
  const regra = calcularProtocoloMensal(bancaInicialDoMes);
  return {
    fase: regra.fase,
    percentual: regra.percentual,
    stake: regra.stakeCongelada,
    risco80: regra.riscoRealCorte80
  };
}

export function lerAportes() {
  sincronizarBancaLayback();
  return lerAportesSalvos();
}

export function registrarAporteProtocolo(mes, valor = APORTE_PROTOCOLO) {
  const chave = String(mes || '');
  const lista = lerAportes();
  const quantia = Math.round((Number(valor) || APORTE_PROTOCOLO) * 100) / 100;
  if (!/^\d{4}-\d{2}$/.test(chave) || !(quantia > 0) || lista.some((item) => item.mes === chave)) return lista;
  const salva = [...lista, {
    id: `aporte_${chave}_${Date.now()}`,
    mes: chave,
    valor: quantia,
    nota: 'Aporte condicionado CDB',
    em: new Date().toISOString(),
    data: new Date().toISOString().slice(0, 10)
  }];
  gravarAportes(salva);
  return salva;
}

export function resumoDoDia(linhas, dia) {
  const doDia = (Array.isArray(linhas) ? linhas : []).filter((linha) => linha.date === dia);
  const lucro = doDia.reduce((total, linha) => {
    const status = String(linha.status || '').toUpperCase();
    if (status !== 'GREEN' && status !== 'RED' && status !== 'CASHOUT') return total;
    return total + (Number(linha.lucro) || 0);
  }, 0);
  return {
    entradas: doDia.length,
    lucro: Math.round(lucro * 100) / 100,
    stop: false
  };
}
