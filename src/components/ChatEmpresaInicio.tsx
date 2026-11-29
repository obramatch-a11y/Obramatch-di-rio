import { useEffect, useMemo, useState } from 'react';
import ChatObra, { type RelatorioVinculavel } from './ChatObra';
import { criarApiChatObra, listarRdosDaCentral, type ObraDaEmpresa } from '../lib/central';

const VERDE = '#1f9d55';

/** Botão de chat sempre visível na tela inicial: escolhe a obra da empresa (se houver mais de uma) e abre a conversa. */
export default function ChatEmpresaInicio({ obras, meuUid }: { obras: ObraDaEmpresa[]; meuUid: string }) {
  const [escolhendo, setEscolhendo] = useState(false);
  const [obra, setObra] = useState<ObraDaEmpresa | null>(null);
  const [relatorios, setRelatorios] = useState<RelatorioVinculavel[]>([]);
  const api = useMemo(() => (obra ? criarApiChatObra(obra.empresaId, obra.obraId) : null), [obra]);

  useEffect(() => {
    if (!obra) { setRelatorios([]); return; }
    const c = new AbortController();
    listarRdosDaCentral(obra.empresaId, obra.obraId, c.signal)
      .then((l) => setRelatorios(l.map((r) => ({ id: r.id, label: `RDO ${(r.data ?? '').split('-').reverse().join('/')}${r.submittedByName ? ` · ${r.submittedByName}` : ''}`.trim() }))))
      .catch(() => undefined);
    return () => c.abort();
  }, [obra]);

  if (obras.length === 0 || !meuUid) return null;

  return (
    <>
      <button type="button" aria-label="Abrir conversa com o engenheiro"
        onClick={() => { if (obras.length === 1) setObra(obras[0]); else setEscolhendo(true); }}
        style={{ position: 'fixed', right: 16, bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))', zIndex: 60, width: 58, height: 58, borderRadius: '50%', border: 0, background: VERDE, color: '#fff', boxShadow: '0 6px 18px rgba(0,0,0,.28)', cursor: 'pointer', display: 'grid', placeItems: 'center' }}>
        <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5.1-1.3A10 10 0 1 0 12 2zm5.2 13.9c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.5-3.9-4.7-4.1-.1-.2-1.1-1.5-1.1-2.8s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .5l-.4.6-.4.4c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.1 1 2.1 1.3 2.4 1.5.3.1.4.1.6-.1l.8-1c.2-.3.4-.2.6-.1l2 .9c.3.1.5.2.5.3.1.2.1.7-.1 1.4z" /></svg>
      </button>

      {escolhendo && (
        <div role="dialog" aria-label="Escolher obra" style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(15,23,42,.45)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          onClick={(e) => { if (e.target === e.currentTarget) setEscolhendo(false); }}>
          <div style={{ width: '100%', maxWidth: 560, background: '#fff', borderRadius: '18px 18px 0 0', padding: 16, display: 'grid', gap: 8 }}>
            <strong>Conversar sobre qual obra?</strong>
            {obras.map((o) => (
              <button key={`${o.empresaId}:${o.obraId}`} type="button" onClick={() => { setEscolhendo(false); setObra(o); }}
                style={{ textAlign: 'left', border: '1px solid #e2e8f0', background: '#f8fafc', borderRadius: 12, padding: 12, font: 'inherit', cursor: 'pointer' }}>
                <strong>{o.obraNome}</strong><br /><small>{o.empresaNome}</small>
              </button>
            ))}
            <button type="button" onClick={() => setEscolhendo(false)} style={{ border: 0, background: 'transparent', color: '#475569', padding: 8, cursor: 'pointer' }}>Cancelar</button>
          </div>
        </div>
      )}

      {obra && api && (
        <ChatObra api={api} meuUid={meuUid} semBotao aoFechar={() => setObra(null)}
          chaveLocal={`${obra.empresaId}:${obra.obraId}`} titulo={obra.obraNome} relatorios={relatorios} />
      )}
    </>
  );
}
