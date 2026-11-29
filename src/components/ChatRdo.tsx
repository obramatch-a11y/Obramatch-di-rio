import { useCallback, useEffect, useRef, useState } from 'react';

export interface MensagemChat {
  id: string; authorUid: string; authorName: string; kind: 'text' | 'audio';
  text: string; audioSeconds: number; createdAt: string;
}
export interface ApiChatRdo {
  listar: (signal?: AbortSignal) => Promise<{ messages: MensagemChat[]; open: boolean }>;
  enviarTexto: (texto: string) => Promise<MensagemChat>;
  enviarAudio: (dataUrl: string, segundos: number) => Promise<MensagemChat>;
  baixarAudio: (mensagemId: string) => Promise<string>;
}

const MAX_SEGUNDOS = 120;
const VERDE = '#1f9d55';

function formatarHora(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hoje = new Date().toDateString() === d.toDateString();
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return hoje ? hora : `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hora}`;
}
function mmss(s: number) { return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function lerComoDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Não foi possível ler o áudio.'));
    r.readAsDataURL(blob);
  });
}
function escolherFormato(): string {
  const candidatos = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
  return candidatos.find(t => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(t)) ?? '';
}

function Audio_({ msg, baixar }: { msg: MensagemChat; baixar: (id: string) => Promise<string> }) {
  const [src, setSrc] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  async function carregar() {
    setCarregando(true); setErro('');
    try { setSrc(await baixar(msg.id)); } catch (e) { setErro(e instanceof Error ? e.message : 'Falha ao carregar o áudio.'); }
    finally { setCarregando(false); }
  }
  if (src) return <audio controls autoPlay src={src} style={{ width: 220, maxWidth: '100%' }} />;
  return (
    <div>
      <button type="button" onClick={() => void carregar()} disabled={carregando} aria-label="Ouvir áudio"
        style={{ display: 'flex', alignItems: 'center', gap: 8, border: 0, background: 'transparent', cursor: 'pointer', padding: 0, font: 'inherit', color: 'inherit' }}>
        <span style={{ width: 34, height: 34, borderRadius: '50%', background: VERDE, color: '#fff', display: 'grid', placeItems: 'center' }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
        </span>
        <span style={{ fontWeight: 600 }}>{carregando ? 'Carregando…' : `Áudio ${msg.audioSeconds ? mmss(msg.audioSeconds) : ''}`}</span>
      </button>
      {erro && <small style={{ color: '#b42318' }}>{erro}</small>}
    </div>
  );
}

/**
 * Chat do RDO (avaliador ↔ executante): texto e áudio gravado, sem transcrição.
 * O mesmo componente vale para a web e para o app; cada lado entrega a sua `api`.
 */
export default function ChatRdo({ api, meuUid, chaveLocal, titulo = 'Conversa sobre este relatório' }: { api: ApiChatRdo; meuUid: string; chaveLocal: string; titulo?: string }) {
  const chaveVisto = `chat-rdo-visto:${chaveLocal}`;
  const [aberto, setAberto] = useState(false);
  const [mensagens, setMensagens] = useState<MensagemChat[]>([]);
  const [ativo, setAtivo] = useState(true);
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const [naoLidas, setNaoLidas] = useState(0);
  const fimRef = useRef<HTMLDivElement>(null);
  const gravadorRef = useRef<MediaRecorder | null>(null);
  const pedacosRef = useRef<Blob[]>([]);
  const timerRef = useRef<number>();
  const cancelarRef = useRef(false);
  const inicioRef = useRef(0);

  const atualizar = useCallback(async (signal?: AbortSignal) => {
    try {
      const r = await api.listar(signal);
      setMensagens(r.messages); setAtivo(r.open);
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setErro(e instanceof Error ? e.message : 'Não foi possível carregar a conversa.');
    }
  }, [api]);

  // Carrega ao abrir a tela e confere novidades de tempos em tempos (mais rápido com o chat aberto).
  useEffect(() => {
    const ctrl = new AbortController();
    void atualizar(ctrl.signal);
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void atualizar(); }, aberto ? 6000 : 45000);
    return () => { ctrl.abort(); window.clearInterval(t); };
  }, [atualizar, aberto]);

  useEffect(() => {
    let visto = '';
    try { visto = localStorage.getItem(chaveVisto) ?? ''; } catch { /* sem armazenamento */ }
    if (aberto) {
      const ultima = mensagens[mensagens.length - 1]?.id;
      if (ultima) { try { localStorage.setItem(chaveVisto, ultima); } catch { /* ignora */ } }
      setNaoLidas(0);
      fimRef.current?.scrollIntoView({ block: 'end' });
    } else {
      setNaoLidas(mensagens.filter(m => m.authorUid !== meuUid && m.id > visto).length);
    }
  }, [mensagens, aberto, chaveVisto, meuUid]);

  useEffect(() => () => { window.clearInterval(timerRef.current); gravadorRef.current?.stream.getTracks().forEach(t => t.stop()); }, []);

  async function enviarTexto() {
    const t = texto.trim();
    if (!t || enviando) return;
    setEnviando(true); setErro('');
    try { const m = await api.enviarTexto(t); setTexto(''); setMensagens(l => [...l, m]); }
    catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível enviar.'); }
    finally { setEnviando(false); }
  }

  async function iniciarGravacao() {
    setErro('');
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setErro('Este aparelho não permite gravar áudio aqui.'); return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const formato = escolherFormato();
      const gravador = new MediaRecorder(stream, { ...(formato ? { mimeType: formato } : {}), audioBitsPerSecond: 24000 });
      pedacosRef.current = []; cancelarRef.current = false;
      gravador.ondataavailable = e => { if (e.data.size) pedacosRef.current.push(e.data); };
      gravador.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        window.clearInterval(timerRef.current);
        setGravando(false);
        if (cancelarRef.current) return;
        const duracao = Math.max(1, Math.round((Date.now() - inicioRef.current) / 1000));
        void enviarAudio(new Blob(pedacosRef.current, { type: gravador.mimeType || formato || 'audio/webm' }), duracao);
      };
      gravadorRef.current = gravador;
      inicioRef.current = Date.now();
      gravador.start();
      setSegundos(0); setGravando(true);
      timerRef.current = window.setInterval(() => {
        const s = Math.round((Date.now() - inicioRef.current) / 1000);
        setSegundos(s);
        if (s >= MAX_SEGUNDOS) gravador.stop();
      }, 500);
    } catch {
      setErro('Permita o uso do microfone para gravar áudio.');
    }
  }
  function pararGravacao(cancelar: boolean) { cancelarRef.current = cancelar; gravadorRef.current?.stop(); }

  async function enviarAudio(blob: Blob, duracao: number) {
    setEnviando(true); setErro('');
    try {
      const dataUrl = await lerComoDataUrl(blob);
      const m = await api.enviarAudio(dataUrl, Math.min(duracao, MAX_SEGUNDOS));
      setMensagens(l => [...l, m]);
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível enviar o áudio.'); }
    finally { setEnviando(false); }
  }

  return (
    <>
      <button type="button" onClick={() => setAberto(true)} aria-label="Abrir conversa do relatório"
        style={{ position: 'fixed', right: 16, bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))', zIndex: 60, width: 56, height: 56, borderRadius: '50%', border: 0, background: VERDE, color: '#fff', boxShadow: '0 6px 18px rgba(0,0,0,.28)', cursor: 'pointer', display: 'grid', placeItems: 'center' }}>
        <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5.1-1.3A10 10 0 1 0 12 2zm5.2 13.9c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.5-3.9-4.7-4.1-.1-.2-1.1-1.5-1.1-2.8s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .5l-.4.6-.4.4c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.1 1 2.1 1.3 2.4 1.5.3.1.4.1.6-.1l.8-1c.2-.3.4-.2.6-.1l2 .9c.3.1.5.2.5.3.1.2.1.7-.1 1.4z" /></svg>
        {naoLidas > 0 && <span style={{ position: 'absolute', top: -2, right: -2, minWidth: 20, height: 20, padding: '0 5px', borderRadius: 10, background: '#e5484d', color: '#fff', fontSize: 12, fontWeight: 700, display: 'grid', placeItems: 'center' }}>{naoLidas > 9 ? '9+' : naoLidas}</span>}
      </button>

      {aberto && (
        <div role="dialog" aria-label={titulo} style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(15,23,42,.45)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          onClick={e => { if (e.target === e.currentTarget && !gravando) setAberto(false); }}>
          <div style={{ width: '100%', maxWidth: 560, height: 'min(82vh, 640px)', background: '#f5f7fb', borderRadius: '18px 18px 0 0', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 -8px 30px rgba(0,0,0,.25)' }}>
            <header style={{ background: VERDE, color: '#fff', padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <strong style={{ fontSize: 16 }}>{titulo}</strong>
              <button type="button" onClick={() => { if (!gravando) setAberto(false); }} aria-label="Fechar conversa" style={{ border: 0, background: 'transparent', color: '#fff', fontSize: 26, lineHeight: 1, cursor: 'pointer' }}>×</button>
            </header>
            <div style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {mensagens.length === 0 && <p style={{ margin: 'auto', color: '#5d6678', textAlign: 'center', padding: 16 }}>Nenhuma mensagem ainda. Tire dúvidas sobre o relatório por aqui, por texto ou áudio.</p>}
              {mensagens.map(m => {
                const minha = m.authorUid === meuUid;
                return (
                  <div key={m.id} style={{ alignSelf: minha ? 'flex-end' : 'flex-start', maxWidth: '82%', background: minha ? '#d9fdd3' : '#fff', color: '#0f172a', borderRadius: 12, padding: '8px 10px', boxShadow: '0 1px 2px rgba(0,0,0,.12)' }}>
                    {!minha && <div style={{ fontSize: 12, fontWeight: 700, color: '#1d4ed8', marginBottom: 2 }}>{m.authorName || 'Participante'}</div>}
                    {m.kind === 'audio' ? <Audio_ msg={m} baixar={api.baixarAudio} /> : <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.text}</div>}
                    <div style={{ fontSize: 11, color: '#64748b', textAlign: 'right', marginTop: 2 }}>{formatarHora(m.createdAt)}</div>
                  </div>
                );
              })}
              <div ref={fimRef} />
            </div>
            {erro && <div role="alert" style={{ background: '#fee4e2', color: '#b42318', padding: '6px 12px', fontSize: 13 }}>{erro}</div>}
            {!ativo ? (
              <div style={{ padding: 14, background: '#eef1f6', color: '#475569', textAlign: 'center', fontSize: 14 }}>Conversa encerrada: o relatório já foi validado.</div>
            ) : gravando ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, background: '#fff', borderTop: '1px solid #e2e8f0' }}>
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#e5484d' }} aria-hidden="true" />
                <strong style={{ flex: 1 }}>Gravando {mmss(segundos)}</strong>
                <button type="button" onClick={() => pararGravacao(true)} style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: 10, padding: '10px 14px', cursor: 'pointer' }}>Cancelar</button>
                <button type="button" onClick={() => pararGravacao(false)} style={{ border: 0, background: VERDE, color: '#fff', borderRadius: 10, padding: '10px 16px', fontWeight: 700, cursor: 'pointer' }}>Enviar</button>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, padding: 10, background: '#fff', borderTop: '1px solid #e2e8f0' }}>
                <textarea value={texto} onChange={e => setTexto(e.target.value.slice(0, 2000))} rows={1} placeholder="Escreva uma mensagem" aria-label="Mensagem"
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(min-width: 700px)').matches) { e.preventDefault(); void enviarTexto(); } }}
                  style={{ flex: 1, resize: 'none', maxHeight: 110, border: '1px solid #cbd5e1', borderRadius: 18, padding: '10px 14px', font: 'inherit', fontSize: 16 }} />
                {texto.trim() ? (
                  <button type="button" onClick={() => void enviarTexto()} disabled={enviando} aria-label="Enviar mensagem"
                    style={{ width: 44, height: 44, borderRadius: '50%', border: 0, background: VERDE, color: '#fff', cursor: 'pointer', display: 'grid', placeItems: 'center' }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2 21l21-9L2 3v7l15 2-15 2z" /></svg>
                  </button>
                ) : (
                  <button type="button" onClick={() => void iniciarGravacao()} disabled={enviando} aria-label="Gravar áudio"
                    style={{ width: 44, height: 44, borderRadius: '50%', border: 0, background: VERDE, color: '#fff', cursor: 'pointer', display: 'grid', placeItems: 'center' }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11z" /></svg>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
