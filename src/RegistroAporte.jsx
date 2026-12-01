import { useState } from 'react';
import { reais } from './metodoBanca.js';

function dataAporte(item) {
  const iso = String(item?.data || item?.em || '').slice(0, 10);
  const partes = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return partes ? `${partes[3]}/${partes[2]}/${partes[1]}` : '—';
}

export default function RegistroAporte({ aportes = [], onConfirmar, onExcluir }) {
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState('');
  const [nota, setNota] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState('');
  const [listaAberta, setListaAberta] = useState(false);
  const lista = Array.isArray(aportes) ? aportes : [];

  const avisarFalha = (mensagem) => {
    const texto = mensagem || 'Não foi possível gravar o aporte na banca.';
    setErro(texto);
    window.alert(texto);
  };

  const confirmar = async (event) => {
    event.preventDefault();
    const quantia = Number(String(valor).replace(',', '.'));
    if (!Number.isFinite(quantia) || !(quantia > 0)) {
      avisarFalha('Informe um valor maior que zero.');
      return;
    }
    setSalvando('salvar');
    setErro('');
    let resultado;
    try {
      resultado = await onConfirmar({ valor: quantia, nota: nota.trim() });
    } catch (erroGravacao) {
      resultado = { ok: false, message: erroGravacao?.message || 'Não foi possível gravar o aporte na banca.' };
    }
    setSalvando('');
    if (!resultado?.ok) {
      avisarFalha(resultado?.message);
      return;
    }
    setValor('');
    setNota('');
    setAberto(false);
    setListaAberta(true);
  };

  const excluir = async (item) => {
    if (!window.confirm(`Excluir o aporte de ${reais(item.valor)}?`)) return;
    setSalvando(String(item.id));
    setErro('');
    const resultado = await onExcluir(item);
    setSalvando('');
    if (!resultado?.ok) setErro(resultado?.message || 'Não foi possível excluir o aporte.');
  };

  return (
    <section className="bg-[#161b22] border border-gray-800 rounded-xl p-4 mb-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white">Aportes na banca</h3>
          <p className="text-[11px] text-gray-400 mt-1">Depósito livre em R$. Entra no saldo e fica fora do ROI das apostas.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setAberto((atual) => !atual);
            setErro('');
          }}
          className="min-h-[42px] rounded-lg bg-[#00c853] px-3 text-sm font-bold text-black"
        >
          + Registrar Aporte na Banca
        </button>
      </div>
      {aberto ? (
        <form onSubmit={confirmar} className="mt-3 grid grid-cols-1 sm:grid-cols-[140px_1fr_auto] gap-2 items-end">
          <label className="block text-[11px] text-gray-400">
            Valor (R$)
            <input
              inputMode="decimal"
              aria-label="Valor do aporte"
              value={valor}
              onChange={(event) => setValor(event.target.value)}
              placeholder="40.00"
              className="mt-1 w-full min-h-[42px] bg-[#0d1117] border border-gray-700 rounded-lg px-3 text-sm text-white outline-none"
            />
          </label>
          <label className="block text-[11px] text-gray-400">
            Observação
            <input
              aria-label="Observação do aporte"
              value={nota}
              onChange={(event) => setNota(event.target.value)}
              placeholder="Rendimento CDB Inter - Dez/2026"
              className="mt-1 w-full min-h-[42px] bg-[#0d1117] border border-gray-700 rounded-lg px-3 text-sm text-white outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={salvando === 'salvar'}
            className="min-h-[42px] rounded-lg bg-emerald-400 px-3 text-sm font-bold text-slate-950 disabled:opacity-60"
          >
            {salvando === 'salvar' ? 'Salvando...' : 'Confirmar Aporte'}
          </button>
        </form>
      ) : null}
      {erro ? <p className="text-xs text-red-400 mt-2">{erro}</p> : null}
      <details className="mt-3" open={listaAberta} onToggle={(event) => setListaAberta(event.currentTarget.open)}>
        <summary className="cursor-pointer text-xs font-semibold text-sky-300">Aportes Realizados ({lista.length})</summary>
        {lista.length === 0 ? (
          <p className="text-xs text-gray-500 mt-2">Nenhum aporte registrado.</p>
        ) : (
          <div className="overflow-x-auto mt-2">
            <table className="w-full min-w-[460px] text-left text-xs">
              <thead>
                <tr className="text-gray-400 border-b border-gray-800">
                  <th className="py-2 pr-3 font-medium">Data</th>
                  <th className="py-2 pr-3 font-medium text-right">Valor R$</th>
                  <th className="py-2 pr-3 font-medium">Origem/Nota</th>
                  <th className="py-2 font-medium text-right">Ação</th>
                </tr>
              </thead>
              <tbody>
                {lista.map((item) => (
                  <tr key={item.id} className="border-b border-gray-800/70 text-gray-200">
                    <td className="py-2 pr-3">{dataAporte(item)}</td>
                    <td className="py-2 pr-3 text-right text-emerald-300 font-semibold">{reais(item.valor)}</td>
                    <td className="py-2 pr-3">{item.nota || 'Aporte manual'}</td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        disabled={salvando === String(item.id)}
                        onClick={() => excluir(item)}
                        className="min-h-[32px] rounded px-2 text-[11px] font-bold text-red-300 hover:text-red-200 disabled:opacity-60"
                      >
                        Excluir
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </section>
  );
}
