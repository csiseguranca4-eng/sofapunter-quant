import fs from 'fs';
import path from 'path';
import { mesmaAposta } from './assinaturaAposta.js';

const ARQUIVO = path.resolve('./apostas_excluidas.json');
const LIMITE = 500;

function lerItens() {
  try {
    const bruto = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'));
    return Array.isArray(bruto?.itens) ? bruto.itens.filter((item) => item && typeof item === 'object') : [];
  } catch (_) {
    return [];
  }
}

function gravarItens(itens) {
  const lista = itens.slice(-LIMITE);
  fs.writeFileSync(ARQUIVO, JSON.stringify({ itens: lista }, null, 2));
}

export function snapshotExclusao(linha) {
  if (!linha || typeof linha !== 'object') return null;
  const jogo = String(linha.jogo || linha.match || linha.partida || '').trim();
  const mercado = String(linha.mercado || linha.market || '').trim();
  const id = String(linha.id ?? linha.bet_id ?? '').trim();
  if (!jogo && !mercado && !id) return null;
  return {
    id,
    jogo,
    mercado,
    odd: linha.odd ?? null,
    stake: linha.stake ?? null,
    fixture_id: linha.fixture_id ?? linha.fixtureId ?? null
  };
}

export function apostaExcluida(linha) {
  const itens = lerItens();
  return itens.some((item) => mesmaAposta(item, linha));
}

export function lembrarExclusao(linha) {
  const snapshot = snapshotExclusao(linha);
  if (!snapshot) return;
  const itens = lerItens().filter((item) => !mesmaAposta(item, snapshot));
  itens.push(snapshot);
  gravarItens(itens);
}

export function esquecerExclusao(linha) {
  const itens = lerItens();
  const restantes = itens.filter((item) => !mesmaAposta(item, linha));
  if (restantes.length === itens.length) return;
  gravarItens(restantes);
}
