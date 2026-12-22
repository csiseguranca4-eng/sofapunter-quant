import { useMemo, useState } from 'react';
import { LIGAS_RANKING } from './rankingLigas.js';
import { dentroDoPeriodo, hojeSaoPaulo, montarPerformance, normalizarMetodo } from './metodosEntrada.js';

const PERIODOS = [
  ['mes', 'Mês Atual'],
  ['3m', 'Últimos 3 Meses'],
  ['ano', 'Ano Completo'],
  ['historico', 'Todo o Histórico']
];

const FILTROS = [
  ['todos', 'Todos os Métodos'],
  ['validados', 'Métodos Validados (A+ e A)'],
  ['manuais', 'Entradas Manuais']
];

const FAIXAS_ODD = [
  { id: '1.80-2.19', rotulo: '1.80 – 2.19', min: 1.80, max: 2.199 },
  { id: '2.20-2.49', rotulo: '2.20 – 2.49', min: 2.20, max: 2.499 },
  { id: '2.50-2.89', rotulo: '2.50 – 2.89', min: 2.50, max: 2.899 },
  { id: '2.90+', rotulo: '2.90 ou mais', min: 2.90, max: 999 }
];

function dinheiro(valor) {
  const n = Number(valor) || 0;
  const sinal = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sinal}US$ ${Math.abs(n).toFixed(2).replace('.', ',')}`;
}

function percentual(valor) {
  if (valor == null || !Number.isFinite(Number(valor))) return '—';
  const n = Number(valor);
  const sinal = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sinal}${Math.abs(n).toFixed(1).replace('.', ',')}%`;
}

function classeStatus(status) {
  if (status === 'Lucrativa') return 'bg-[#00c853]/15 text-[#00c853]';
  if (status === 'Atenção') return 'bg-red-500/15 text-red-300';
  return 'bg-yellow-500/15 text-yellow-200';
}

function classeRoi(valor) {
  if (valor == null || !Number.isFinite(Number(valor))) return 'text-gray-400';
  return Number(valor) >= 0 ? 'text-[#00c853]' : 'text-red-400';
}

function lucroEntrada(aposta) {
  const direto = Number(aposta?.realProfit ?? aposta?.lucro);
  if (Number.isFinite(direto)) return direto;
  const st = String(aposta?.status || '').toUpperCase();
  const stake = Number(aposta?.stake) || 0;
  const odd = Number(aposta?.odd) || 0;
  if (st === 'GREEN') return stake * Math.max(0, odd - 1);
  if (st === 'RED') return -stake;
  return 0;
}

function classificarPlacarEntrada(aposta) {
  const texto = `${aposta?.mercado || ''} ${aposta?.market || ''} ${aposta?.placar || ''}`.toLowerCase();
  if (texto.includes('0.5') || texto.includes('0x0')) return '0x0 (Over 0.5)';
  if (texto.includes('2.5') || texto.includes('1x1')) return '1x1 (Over 2.5)';
  return 'Outros / Não marcado';
}

function passaFiltroMetodo(aposta, filtro) {
  const metodo = normalizarMetodo(aposta?.metodo);
  if (filtro === 'validados') return metodo === 'A+' || metodo === 'A';
  if (filtro === 'manuais') return metodo === 'MANUAL';
  return true;
}

function chaveMercado(aposta) {
  const bruto = String(aposta?.mercado || aposta?.market || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!bruto) return { chave: '', nome: 'Não informado' };
  return { chave: bruto.toLocaleLowerCase('pt-BR'), nome: bruto };
}

function resumirGrupo(grupo) {
  const jogos = grupo.length;
  const greens = grupo.filter((a) => String(a?.status || '').toUpperCase() === 'GREEN').length;
  const stops = grupo.filter((a) => String(a?.status || '').toUpperCase() === 'CASHOUT').length;
  const reds = grupo.filter((a) => String(a?.status || '').toUpperCase() === 'RED').length;
  const apostado = grupo.reduce((s, a) => s + (Number(a?.stake) || 0), 0);
  const lucro = grupo.reduce((s, a) => s + lucroEntrada(a), 0);
  const roiReal = apostado > 0 ? (lucro / apostado) * 100 : null;
  const taxaAcerto = jogos > 0 ? (greens / jogos) * 100 : null;
  const oddsValidas = grupo.map((a) => Number(a?.odd)).filter((o) => Number.isFinite(o) && o > 1);
  const oddMedia = oddsValidas.length > 0
    ? oddsValidas.reduce((s, o) => s + o, 0) / oddsValidas.length
    : null;
  const breakeven = oddMedia ? (100 / oddMedia) : null;
  return { jogos, greens, stops, reds, apostado, lucro, roiReal, taxaAcerto, oddMedia, breakeven };
}

export default function PerformanceLigas({ apostas }) {
  const [periodo, setPeriodo] = useState('mes');
  const [filtro, setFiltro] = useState('todos');
  const hoje = hojeSaoPaulo();
  const painel = useMemo(
    () => montarPerformance(apostas, LIGAS_RANKING, { periodo, filtro, hoje }),
    [apostas, periodo, filtro, hoje]
  );

  const raioX = useMemo(() => {
    const finalizadas = (Array.isArray(apostas) ? apostas : []).filter((a) => {
      const st = String(a?.status || '').toUpperCase();
      if (st !== 'GREEN' && st !== 'RED' && st !== 'CASHOUT') return false;
      return dentroDoPeriodo(a, periodo, hoje);
    });

    const faixas = FAIXAS_ODD.map((f) => {
      const grupo = finalizadas.filter((a) => {
        const odd = Number(a?.odd);
        return Number.isFinite(odd) && odd >= f.min && odd <= f.max;
      });
      return { ...f, ...resumirGrupo(grupo) };
    });

    const cenarios = ['0x0 (Over 0.5)', '1x1 (Over 2.5)', 'Outros / Não marcado']
      .map((nome) => ({
        nome,
        ...resumirGrupo(finalizadas.filter((a) => classificarPlacarEntrada(a) === nome))
      }))
      .filter((c) => c.jogos > 0);

    return { faixas, cenarios };
  }, [apostas, periodo, hoje]);

  const porMercado = useMemo(() => {
    const finalizadas = (Array.isArray(apostas) ? apostas : []).filter((a) => {
      const st = String(a?.status || '').toUpperCase();
      if (st !== 'GREEN' && st !== 'RED' && st !== 'CASHOUT') return false;
      return dentroDoPeriodo(a, periodo, hoje) && passaFiltroMetodo(a, filtro);
    });

    const grupos = new Map();
    for (const aposta of finalizadas) {
      const { chave, nome } = chaveMercado(aposta);
      if (!grupos.has(chave)) grupos.set(chave, { chave, nome, itens: [] });
      grupos.get(chave).itens.push(aposta);
    }

    return [...grupos.values()]
      .map((grupo) => ({ chave: grupo.chave, nome: grupo.nome, ...resumirGrupo(grupo.itens) }))
      .sort((a, b) => b.lucro - a.lucro || a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [apostas, periodo, filtro, hoje]);

  return (
    <div className="mt-5 space-y-4">
      <div>
        <h3 className="text-sm font-bold text-white">Performance & Ligas</h3>
        <p className="text-xs text-gray-400 mt-1">
          Entradas finalizadas da planilha, comparadas com o ROI histórico do backtest 56'–80'.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {PERIODOS.map(([id, rotulo]) => (
          <button
            key={id}
            type="button"
            onClick={() => setPeriodo(id)}
            className={`min-h-[42px] rounded-lg px-3 text-xs font-bold ${periodo === id ? 'bg-[#00c853] text-black' : 'bg-[#161b22] text-gray-300 border border-gray-800'}`}
          >
            {rotulo}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {FILTROS.map(([id, rotulo]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFiltro(id)}
            className={`min-h-[42px] rounded-lg px-3 text-xs font-bold ${filtro === id ? 'bg-[#00c853] text-black' : 'bg-[#161b22] text-gray-300 border border-gray-800'}`}
          >
            {rotulo}
          </button>
        ))}
      </div>

      <section className="bg-[#161b22] border border-gray-800 rounded-xl p-4">
        <h4 className="text-sm font-bold text-white">Desempenho real por método</h4>
        <p className="text-[11px] text-gray-500 mt-1">Método U (Under 0.5 HT 35') fica separado do Método F e do Abafa Final. A linha aparece mesmo sem jogo lançado.</p>
        {painel.metodos.length === 0 ? (
          <p className="text-xs text-gray-500 mt-4">Nenhuma entrada finalizada neste período.</p>
        ) : (
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-left text-xs min-w-[760px]">
              <thead>
                <tr className="border-b border-gray-800 text-gray-400">
                  <th className="pb-2 pr-3 font-medium">Método</th>
                  <th className="pb-2 pr-3 font-medium text-right">Jogos</th>
                  <th className="pb-2 pr-3 font-medium text-right">Greens</th>
                  <th className="pb-2 pr-3 font-medium text-right">Cashouts/Stops</th>
                  <th className="pb-2 pr-3 font-medium text-right">Reds</th>
                  <th className="pb-2 pr-3 font-medium text-right">Acerto</th>
                  <th className="pb-2 pr-3 font-medium text-right">Apostado</th>
                  <th className="pb-2 pr-3 font-medium text-right">Lucro líquido</th>
                  <th className="pb-2 font-medium text-right">ROI real</th>
                </tr>
              </thead>
              <tbody>
                {painel.metodos.map((linha) => (
                  <tr key={linha.id || 'sem'} className="border-b border-gray-800/70 text-gray-200">
                    <td className="py-2.5 pr-3 font-semibold text-white">{linha.nome}</td>
                    <td className="py-2.5 pr-3 text-right">{linha.jogos}</td>
                    <td className="py-2.5 pr-3 text-right text-[#00c853]">{linha.greens}</td>
                    <td className="py-2.5 pr-3 text-right text-yellow-300">{linha.stops}</td>
                    <td className="py-2.5 pr-3 text-right text-red-300">{linha.reds}</td>
                    <td className="py-2.5 pr-3 text-right">{linha.taxaAcerto == null ? '—' : `${linha.taxaAcerto.toFixed(1).replace('.', ',')}%`}</td>
                    <td className="py-2.5 pr-3 text-right">US$ {linha.apostado.toFixed(2).replace('.', ',')}</td>
                    <td className={`py-2.5 pr-3 text-right font-semibold ${classeRoi(linha.lucro)}`}>{dinheiro(linha.lucro)}</td>
                    <td className={`py-2.5 text-right font-semibold ${classeRoi(linha.roiReal)}`}>{percentual(linha.roiReal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-[#161b22] border border-gray-800 rounded-xl p-4">
        <h4 className="text-sm font-bold text-white">Desempenho real por mercado</h4>
        <p className="text-[11px] text-gray-500 mt-1">
          Agrupa as entradas finalizadas pelo mercado digitado. Back Favorito, Lay Zebra e Lay Favorito aparecem em linhas separadas.
        </p>
        {porMercado.length === 0 ? (
          <p className="text-xs text-gray-500 mt-4">Nenhuma entrada finalizada neste período.</p>
        ) : (
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-left text-xs min-w-[860px]">
              <thead>
                <tr className="border-b border-gray-800 text-gray-400">
                  <th className="pb-2 pr-3 font-medium">Mercado</th>
                  <th className="pb-2 pr-3 font-medium text-right">Jogos</th>
                  <th className="pb-2 pr-3 font-medium text-right">Greens</th>
                  <th className="pb-2 pr-3 font-medium text-right">Cashouts/Stops</th>
                  <th className="pb-2 pr-3 font-medium text-right">Reds</th>
                  <th className="pb-2 pr-3 font-medium text-right">Acerto</th>
                  <th className="pb-2 pr-3 font-medium text-right">Odd média</th>
                  <th className="pb-2 pr-3 font-medium text-right">Apostado</th>
                  <th className="pb-2 pr-3 font-medium text-right">Lucro líquido</th>
                  <th className="pb-2 font-medium text-right">ROI real</th>
                </tr>
              </thead>
              <tbody>
                {porMercado.map((linha) => (
                  <tr key={linha.chave || 'nao-informado'} className="border-b border-gray-800/70 text-gray-200">
                    <td className="py-2.5 pr-3 font-semibold text-white">{linha.nome}</td>
                    <td className="py-2.5 pr-3 text-right">{linha.jogos}</td>
                    <td className="py-2.5 pr-3 text-right text-[#00c853]">{linha.greens}</td>
                    <td className="py-2.5 pr-3 text-right text-yellow-300">{linha.stops}</td>
                    <td className="py-2.5 pr-3 text-right text-red-300">{linha.reds}</td>
                    <td className="py-2.5 pr-3 text-right">{linha.taxaAcerto == null ? '—' : `${linha.taxaAcerto.toFixed(1).replace('.', ',')}%`}</td>
                    <td className="py-2.5 pr-3 text-right text-gray-300">{linha.oddMedia == null ? '—' : linha.oddMedia.toFixed(2).replace('.', ',')}</td>
                    <td className="py-2.5 pr-3 text-right">US$ {linha.apostado.toFixed(2).replace('.', ',')}</td>
                    <td className={`py-2.5 pr-3 text-right font-semibold ${classeRoi(linha.lucro)}`}>{dinheiro(linha.lucro)}</td>
                    <td className={`py-2.5 text-right font-semibold ${classeRoi(linha.roiReal)}`}>{percentual(linha.roiReal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-[#161b22] border border-gray-800 rounded-xl p-4">
        <h4 className="text-sm font-bold text-white">Desempenho real por liga</h4>
        <p className="text-[11px] text-gray-500 mt-1">
          Lucrativa: 5 jogos ou mais e ROI real de pelo menos 8%. Atenção: ROI real negativo, ou liga aprovada no backtest que ainda não chegou a 8% no livro real.
        </p>
        {painel.ligas.length === 0 ? (
          <p className="text-xs text-gray-500 mt-4">Nenhuma liga com entrada finalizada neste período.</p>
        ) : (
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-left text-xs min-w-[720px]">
              <thead>
                <tr className="border-b border-gray-800 text-gray-400">
                  <th className="pb-2 pr-3 font-medium">Liga</th>
                  <th className="pb-2 pr-3 font-medium text-right">Jogos reais</th>
                  <th className="pb-2 pr-3 font-medium text-right">Greens</th>
                  <th className="pb-2 pr-3 font-medium text-right">Stops/Reds</th>
                  <th className="pb-2 pr-3 font-medium text-right">Lucro real</th>
                  <th className="pb-2 pr-3 font-medium text-right">ROI real</th>
                  <th className="pb-2 pr-3 font-medium text-right">ROI histórico</th>
                  <th className="pb-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {painel.ligas.map((linha) => (
                  <tr key={linha.nome} className="border-b border-gray-800/70 text-gray-200">
                    <td className="py-2.5 pr-3 font-semibold text-white">{linha.nome}</td>
                    <td className="py-2.5 pr-3 text-right">{linha.jogos}</td>
                    <td className="py-2.5 pr-3 text-right text-[#00c853]">{linha.greens}</td>
                    <td className="py-2.5 pr-3 text-right">{linha.stops + linha.reds}</td>
                    <td className={`py-2.5 pr-3 text-right font-semibold ${classeRoi(linha.lucro)}`}>{dinheiro(linha.lucro)}</td>
                    <td className={`py-2.5 pr-3 text-right font-semibold ${classeRoi(linha.roiReal)}`}>{percentual(linha.roiReal)}</td>
                    <td className="py-2.5 pr-3 text-right text-gray-300">{percentual(linha.roiHistorico)}</td>
                    <td className="py-2.5">
                      <span className={`inline-flex rounded px-2 py-0.5 text-[10px] font-bold ${classeStatus(linha.status)}`}>{linha.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-[#161b22] border border-gray-800 rounded-xl p-4">
        <h4 className="text-sm font-bold text-white">Desempenho por faixa de odd</h4>
        <p className="text-[11px] text-gray-500 mt-1">
          Identifica qual faixa de odd gera lucro líquido e compara seu acerto real com o mínimo necessário (Breakeven).
        </p>
        <div className="overflow-x-auto mt-3">
          <table className="w-full text-left text-xs min-w-[760px]">
            <thead>
              <tr className="border-b border-gray-800 text-gray-400">
                <th className="pb-2 pr-3 font-medium">Faixa de Odd</th>
                <th className="pb-2 pr-3 font-medium text-right">Jogos</th>
                <th className="pb-2 pr-3 font-medium text-right">Greens</th>
                <th className="pb-2 pr-3 font-medium text-right">Reds</th>
                <th className="pb-2 pr-3 font-medium text-right">Acerto real</th>
                <th className="pb-2 pr-3 font-medium text-right">Mín. p/ empatar</th>
                <th className="pb-2 pr-3 font-medium text-right">Apostado</th>
                <th className="pb-2 pr-3 font-medium text-right">Lucro líquido</th>
                <th className="pb-2 font-medium text-right">ROI real</th>
              </tr>
            </thead>
            <tbody>
              {raioX.faixas.map((f) => (
                <tr key={f.id} className="border-b border-gray-800/70 text-gray-200">
                  <td className="py-2.5 pr-3 font-semibold text-white">{f.rotulo}</td>
                  <td className="py-2.5 pr-3 text-right">{f.jogos}</td>
                  <td className="py-2.5 pr-3 text-right text-[#00c853]">{f.greens}</td>
                  <td className="py-2.5 pr-3 text-right text-red-300">{f.reds}</td>
                  <td className="py-2.5 pr-3 text-right">{f.taxaAcerto == null ? '—' : `${f.taxaAcerto.toFixed(1).replace('.', ',')}%`}</td>
                  <td className="py-2.5 pr-3 text-right text-gray-400">{f.breakeven == null ? '—' : `${f.breakeven.toFixed(1).replace('.', ',')}%`}</td>
                  <td className="py-2.5 pr-3 text-right">US$ {f.apostado.toFixed(2).replace('.', ',')}</td>
                  <td className={`py-2.5 pr-3 text-right font-semibold ${classeRoi(f.lucro)}`}>{dinheiro(f.lucro)}</td>
                  <td className={`py-2.5 text-right font-semibold ${classeRoi(f.roiReal)}`}>{percentual(f.roiReal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-[#161b22] border border-gray-800 rounded-xl p-4">
        <h4 className="text-sm font-bold text-white">Desempenho por cenário: 0x0 vs 1x1</h4>
        <p className="text-[11px] text-gray-500 mt-1">
          Para separar automaticamente, registre o mercado como <strong className="text-gray-300">Over 0.5</strong> (quando entrar no 0x0) ou <strong className="text-gray-300">Over 2.5</strong> (quando entrar no 1x1).
        </p>
        {raioX.cenarios.length === 0 ? (
          <p className="text-xs text-gray-500 mt-4">Nenhuma entrada finalizada neste período.</p>
        ) : (
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-left text-xs min-w-[720px]">
              <thead>
                <tr className="border-b border-gray-800 text-gray-400">
                  <th className="pb-2 pr-3 font-medium">Cenário / Mercado</th>
                  <th className="pb-2 pr-3 font-medium text-right">Jogos</th>
                  <th className="pb-2 pr-3 font-medium text-right">Greens</th>
                  <th className="pb-2 pr-3 font-medium text-right">Reds</th>
                  <th className="pb-2 pr-3 font-medium text-right">Acerto</th>
                  <th className="pb-2 pr-3 font-medium text-right">Odd média</th>
                  <th className="pb-2 pr-3 font-medium text-right">Apostado</th>
                  <th className="pb-2 pr-3 font-medium text-right">Lucro líquido</th>
                  <th className="pb-2 font-medium text-right">ROI real</th>
                </tr>
              </thead>
              <tbody>
                {raioX.cenarios.map((c) => (
                  <tr key={c.nome} className="border-b border-gray-800/70 text-gray-200">
                    <td className="py-2.5 pr-3 font-semibold text-white">{c.nome}</td>
                    <td className="py-2.5 pr-3 text-right">{c.jogos}</td>
                    <td className="py-2.5 pr-3 text-right text-[#00c853]">{c.greens}</td>
                    <td className="py-2.5 pr-3 text-right text-red-300">{c.reds}</td>
                    <td className="py-2.5 pr-3 text-right">{c.taxaAcerto == null ? '—' : `${c.taxaAcerto.toFixed(1).replace('.', ',')}%`}</td>
                    <td className="py-2.5 pr-3 text-right text-gray-300">{c.oddMedia == null ? '—' : c.oddMedia.toFixed(2).replace('.', ',')}</td>
                    <td className="py-2.5 pr-3 text-right">US$ {c.apostado.toFixed(2).replace('.', ',')}</td>
                    <td className={`py-2.5 pr-3 text-right font-semibold ${classeRoi(c.lucro)}`}>{dinheiro(c.lucro)}</td>
                    <td className={`py-2.5 text-right font-semibold ${classeRoi(c.roiReal)}`}>{percentual(c.roiReal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}