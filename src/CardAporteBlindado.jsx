import { useMemo, useState } from 'react';
import { BANCA_OPERACIONAL, reais } from './metodoBanca.js';
import { simularTrajetoria5k } from './utils/gestaoSniperEngine.js';

export default function CardAporteBlindado({
  bancaAtual = BANCA_OPERACIONAL
}) {
  const [aporteMensalTexto, setAporteMensalTexto] = useState('0');
  const [jurosTexto, setJurosTexto] = useState('8');
  const aporteMensal = Number(String(aporteMensalTexto).replace(',', '.'));
  const jurosPercentual = Number(String(jurosTexto).replace(',', '.'));
  const trajetoria = useMemo(
    () => simularTrajetoria5k(bancaAtual, {
      aporteMensal: Number.isFinite(aporteMensal) ? aporteMensal : 0,
      taxaMensal: Number.isFinite(jurosPercentual) ? jurosPercentual / 100 : 0.08
    }),
    [bancaAtual, aporteMensal, jurosPercentual]
  );
  const jurosRotulo = Number.isFinite(jurosPercentual)
    ? `${jurosPercentual}`.replace('.', ',')
    : '8';

  return (
    <section className="space-y-3">
      <article className="bg-slate-950 border border-slate-800 rounded-xl p-4">
        <div className="flex flex-col gap-3">
          <div>
            <h3 className="text-sm font-bold text-white">
              Simulador Rumo aos R$ 5.000
              {trajetoria.totalMeses > 0 ? ` · ${trajetoria.totalMeses} meses` : ''}
            </h3>
            <p className="text-[11px] text-slate-400 mt-1">
              Parte da banca atual de {reais(bancaAtual)}. O mês 1 soma essa banca com o aporte digitado, sem juros. O crescimento de +{jurosRotulo}% começa no mês 2.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="block text-[11px] text-slate-400">
              Aporte mensal estimado (R$)
              <input
                inputMode="decimal"
                aria-label="Aporte mensal estimado (R$)"
                value={aporteMensalTexto}
                onChange={(event) => setAporteMensalTexto(event.target.value)}
                placeholder="0"
                className="mt-1 w-full min-h-[42px] bg-slate-900 border border-slate-700 rounded-lg px-3 text-sm text-white outline-none"
              />
            </label>
            <label className="block text-[11px] text-slate-400">
              Meta de juros mensal (%)
              <input
                inputMode="decimal"
                aria-label="Meta de juros mensal (%)"
                value={jurosTexto}
                onChange={(event) => setJurosTexto(event.target.value)}
                placeholder="8"
                className="mt-1 w-full min-h-[42px] bg-slate-900 border border-slate-700 rounded-lg px-3 text-sm text-white outline-none"
              />
            </label>
          </div>
        </div>
        {trajetoria.semProgresso ? (
          <p className="text-xs text-amber-300 mt-3">Com esses juros e esse aporte a banca não chega em R$ 5.000.</p>
        ) : trajetoria.totalMeses == null ? (
          <p className="text-xs text-slate-400 mt-3">Sem banca positiva para projetar.</p>
        ) : trajetoria.totalMeses === 0 ? (
          <p className="text-xs text-emerald-300 mt-3">A banca já passou de R$ 5.000.</p>
        ) : (
          <div className="overflow-auto mt-3 max-h-[420px]">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="sticky top-0 bg-slate-950">
                <tr className="text-slate-400 border-b border-slate-800">
                  <th className="py-2 pr-3 font-semibold">Marco</th>
                  <th className="py-2 pr-3 font-semibold text-right">Banca Projetada</th>
                  <th className="py-2 pr-3 font-semibold text-right">Stake do mês</th>
                  <th className="py-2 font-semibold text-right">Lucro +{jurosRotulo}%</th>
                </tr>
              </thead>
              <tbody>
                {trajetoria.marcos.map((linha) => {
                  const final = linha.mes === trajetoria.totalMeses;
                  return (
                    <tr key={linha.mes} className={`border-b border-slate-800/80 ${final ? 'bg-emerald-500/10' : ''}`}>
                      <td className="py-2.5 pr-3 font-semibold text-white">{linha.marco}{final ? ' · Meta' : ''}</td>
                      <td className="py-2.5 pr-3 text-right text-emerald-300 font-bold">{reais(linha.banca)}</td>
                      <td className="py-2.5 pr-3 text-right text-sky-300">{reais(linha.stake)}</td>
                      <td className="py-2.5 text-right text-slate-200">{reais(linha.lucroMensal, true)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </article>
    </section>
  );
}
