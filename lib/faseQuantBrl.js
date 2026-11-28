/** Nova temporada Quant / Método F em Real (BRL) — vigência a partir de 28/11/2026. */

export const MOEDA = 'R$';
export const BANCA_INICIAL_BRL = 100;
/** Troque para 300 se quiser stake alvo de R$ 6,00 (2%). */
export const BANCA_ALTERNATIVA_BRL = 300;
export const INICIO_FASE_BRL = '2026-11-28';
export const CORTE_FASE_BRL_MS = Date.parse('2026-11-28T03:00:00.000Z');
export const STAKE_METODO_F = 2;
export const ODD_METODO_F = 2.3;
export const PERCENTUAL_STAKE = 0.02;

export function stakeDoisPorCento(banca) {
  const base = Number(banca);
  if (!Number.isFinite(base) || base <= 0) return STAKE_METODO_F;
  return Number((base * PERCENTUAL_STAKE).toFixed(2));
}

export function lucroGreenMetodoF(stake = STAKE_METODO_F, odd = ODD_METODO_F) {
  const s = Number(stake) || STAKE_METODO_F;
  const o = Number(odd) || ODD_METODO_F;
  return Number((s * (o - 1)).toFixed(2));
}

export function lucroRedMetodoF(stake = STAKE_METODO_F) {
  return -Math.abs(Number(stake) || STAKE_METODO_F);
}

export function formatarBrl(valor, comSinal = false) {
  const numero = Number(valor) || 0;
  const absoluto = Math.abs(numero).toFixed(2).replace('.', ',');
  if (!comSinal) return `${numero < 0 ? '-' : ''}${MOEDA} ${absoluto}`;
  const sinal = numero > 0 ? '+' : numero < 0 ? '-' : '';
  return `${sinal}${MOEDA} ${absoluto}`;
}

export function entradaNaFaseBrl(item) {
  if (!item) return false;
  const em = Date.parse(item.em || item.registradoEm || '');
  if (Number.isFinite(em) && em > 0) return em >= CORTE_FASE_BRL_MS;
  const dia = String(item.date || item.data || item.created_at || '').slice(0, 10);
  return Boolean(dia) && dia >= INICIO_FASE_BRL;
}

export function apostaPlanilhaNaFase(aposta) {
  const ts = Number(aposta?.timestamp) || Date.parse(aposta?.createdAt || aposta?.date || '');
  if (Number.isFinite(ts) && ts > 0) return ts >= CORTE_FASE_BRL_MS;
  const dia = String(aposta?.date || '').slice(0, 10);
  return Boolean(dia) && dia >= INICIO_FASE_BRL;
}

export function calcularStreaksMetodoF(entradas) {
  const fechadas = (Array.isArray(entradas) ? entradas : [])
    .filter((item) => item?.metodo === 'F' && entradaNaFaseBrl(item))
    .filter((item) => item.status === 'green' || item.status === 'red')
    .sort((a, b) => String(a.em || '').localeCompare(String(b.em || '')));

  let maxGreen = 0;
  let maxRed = 0;
  let seqGreen = 0;
  let seqRed = 0;

  for (const item of fechadas) {
    if (item.status === 'green') {
      seqGreen += 1;
      seqRed = 0;
      maxGreen = Math.max(maxGreen, seqGreen);
    } else {
      seqRed += 1;
      seqGreen = 0;
      maxRed = Math.max(maxRed, seqRed);
    }
  }

  return { maxSequenciaGreen: maxGreen, maxSequenciaRed: maxRed };
}

export function filtrarEntradasFaseBrlMetodoF(entradas) {
  return (Array.isArray(entradas) ? entradas : []).filter(
    (item) => item?.metodo !== 'F' || entradaNaFaseBrl(item)
  );
}