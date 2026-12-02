function textoChave(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+vs\.?\s+/g, ' x ')
    .replace(/\s+/g, ' ')
    .trim();
}

function numeroInformado(valor) {
  if (valor == null || valor === '') return null;
  const numero = Number(valor);
  return Number.isFinite(numero) ? Math.round(numero * 100) / 100 : null;
}

function numerosCompativeis(a, b) {
  if (a == null || b == null) return true;
  return a === b;
}

export function fixtureDaAposta(linha) {
  const valor = linha?.fixture_id ?? linha?.fixtureId;
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

export function mesmaAposta(a, b) {
  if (!a || !b) return false;
  const idA = String(a.id ?? a.bet_id ?? '').trim();
  const idB = String(b.id ?? b.bet_id ?? '').trim();
  if (idA && idB && idA === idB) return true;
  const mercadoA = textoChave(a.mercado || a.market);
  const mercadoB = textoChave(b.mercado || b.market);
  if (!mercadoA || mercadoA !== mercadoB) return false;
  if (!numerosCompativeis(numeroInformado(a.odd), numeroInformado(b.odd))) return false;
  if (!numerosCompativeis(numeroInformado(a.stake), numeroInformado(b.stake))) return false;
  const fixtureA = fixtureDaAposta(a);
  const fixtureB = fixtureDaAposta(b);
  if (fixtureA && fixtureB) return fixtureA === fixtureB;
  const jogoA = textoChave(a.jogo || a.match || a.partida);
  const jogoB = textoChave(b.jogo || b.match || b.partida);
  return Boolean(jogoA && jogoA === jogoB);
}
