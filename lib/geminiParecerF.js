const MODELO_F = 'gemini-2.5-flash';
const MODELOS_RESERVA = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-flash-lite'];

function cabecalhos(token) {
  return {
    'Content-Type': 'application/json',
    'x-goog-api-key': String(token || '').trim()
  };
}

function duasLinhas(texto) {
  return String(texto || '')
    .replace(/```[\s\S]*?```/g, '')
    .split(/\n+/)
    .map((linha) => linha.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 2)
    .join('\n');
}

function parecerLocal(contexto) {
  const ritmo = Number(contexto?.xgTotal) >= 2 ? 'alto' : Number(contexto?.xgTotal) >= 1.5 ? 'moderado' : 'contido';
  const linha1 = `Ritmo ${ritmo} (${Number(contexto?.xgTotal || 0).toFixed(2)} xG, ${contexto?.chutesTotal || 0} chutes no alvo) nos ${contexto?.minuto || '—'}'.`;
  const linha2 = contexto?.zerado
    ? 'Tendência de gol tardio: pressão acumulada favorece Over 0.5 no fecho se o jogo não fechar.'
  : 'Em 1x1, o histórico de volume sugere abertura nos minutos finais — vigiar reação após o equilíbrio.';
  return `${linha1}\n${linha2}`;
}

export async function parecerTecnicoMetodoF(contexto) {
  const token = String(process.env.GEMINI_API_KEY || '').trim();
  const prompt = [
    'Você é analista de futebol ao vivo. Responda em português do Brasil, exatamente 2 linhas curtas (sem título, sem markdown).',
    `Partida: ${contexto.casa} x ${contexto.fora} | ${contexto.placar} aos ${contexto.minuto}'.`,
    `xG total: ${contexto.xgTotal} | Chutes no alvo: ${contexto.chutesTotal} | Escanteios: ${contexto.escanteios} | Cartões vermelhos: ${contexto.vermelhos}.`,
    'Linha 1: avalie o ritmo/ofensividade da partida agora.',
    'Linha 2: tendência de gol nos minutos finais (75–84) para o mercado Over sugerido.'
  ].join('\n');

  if (!token) return parecerLocal(contexto);

  for (const model of MODELOS_RESERVA) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const response = await fetch(url, {
        method: 'POST',
        headers: cabecalhos(token),
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
      });
      const data = await response.json().catch(() => null);
      const texto = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (response.ok && texto && String(texto).trim()) {
        const linhas = duasLinhas(texto);
        if (linhas) return linhas;
      }
    } catch (erro) {
      console.warn(`[MÉTODO F] Gemini (${model}): ${erro?.message || erro}`);
    }
  }
  return parecerLocal(contexto);
}

export { MODELO_F };