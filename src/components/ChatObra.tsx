import { useCallback, useEffect, useRef, useState } from 'react';

export interface MensagemChat {
  id: string; authorUid: string; authorName: string; kind: 'text' | 'audio';
  text: string; audioSeconds: number; rdoId: string; rdoLabel: string; createdAt: string;
}
export interface ConversaChat { uid: string; name: string; lastAt: string; lastKind: string; lastText: string; lastAuthorUid: string }
export interface RelatorioVinculavel { id: string; label: string }
export interface ApiChatObra {
  conversas: (signal?: AbortSignal) => Promise<{ moderator: boolean; threads: ConversaChat[] }>;
  listar: (conversa: string, signal?: AbortSignal) => Promise<MensagemChat[]>;
  enviarTexto: (conversa: string, texto: string, rdoId?: string) => Promise<MensagemChat>;
  enviarAudio: (conversa: string, dataUrl: string, segundos: number, rdoId?: string) => Promise<MensagemChat>;
  baixarAudio: (conversa: string, mensagemId: string) => Promise<string>;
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
function lerVisto(chave: string) { try { return localStorage.getItem(chave) ?? ''; } catch { return ''; } }
function gravarVisto(chave: string, valor: string) { try { localStorage.setItem(chave, valor); } catch { /* sem armazenamento */ } }

function Reproduzir({ msg, baixar }: { msg: MensagemChat; baixar: () => Promise<string> }) {
  const [src, setSrc] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  async function carregar() {
    setCarregando(true); setErro('');
    try { setSrc(await baixar()); } catch (e) { setErro(e instanceof Error ? e.message : 'Falha ao carregar o áudio.'); }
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

interface Props {
  api: ApiChatObra;
  meuUid: string;
  /** Identifica a obra para guardar o que já foi visto neste aparelho. */
  chaveLocal: string;
  titulo?: string;
  /** Relatórios que podem ser vinculados à mensagem. */
  relatorios?: RelatorioVinculavel[];
  /** Relatório que já vem vinculado (ex.: aberto na tela). `autorUid` permite o avaliador falar direto com o autor. */
  relatorioAtual?: (RelatorioVinculavel & { autorUid?: string; autorNome?: string }) | null;
  onAbrirRelatorio?: (rdoId: string) => void;
  /** Para uso dentro de outro painel: sem o botão flutuante e já aberto. */
  semBotao?: boolean;
  aoFechar?: () => void;
}

/**
 * Chat da obra (executante ↔ avaliador): texto e áudio gravado, sem transcrição, com
 * vínculo opcional a um relatório. O mesmo componente vale para a web e para o app.
 */
export default function ChatObra({ api, meuUid, chaveLocal, titulo = 'Conversa da obra', relatorios = [], relatorioAtual = null, onAbrirRelatorio, semBotao = false, aoFechar }: Props) {
  const chaveVisto = `chat-obra-visto:${chaveLocal}`;
  const [aberto, setAberto] = useState(semBotao);
  const [moderador, setModerador] = useState(false);
  const [conversas, setConversas] = useState<ConversaChat[]>([]);
  const [conversa, setConversa] = useState<string>('');
  const [nomeConversa, setNomeConversa] = useState('');
  const [mensagens, setMensagens] = useState<MensagemChat[]>([]);
  const [texto, setTexto] = useState('');
  const [vinculo, setVinculo] = useState<RelatorioVinculavel | null>(null);
  const [escolhendo, setEscolhendo] = useState(false);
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

  function fechar() { if (gravando) return; setAberto(false); aoFechar?.(); }

  const carregarConversas = useCallback(async (signal?: AbortSignal) => {
    try {
      const r = await api.conversas(signal);
      setModerador(r.moderator); setConversas(r.threads);
      if (!r.moderator) setConversa(meuUid);
      const visto = lerVisto(chaveVisto);
      setNaoLidas(r.threads.filter(t => t.lastAuthorUid && t.lastAuthorUid !== meuUid && t.lastAt > visto).length);
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setErro(e instanceof Error ? e.message : 'Não foi possível carregar as conversas.');
    }
  }, [api, chaveVisto, meuUid]);

  // Confere novidades: devagar com o painel fechado, rápido com a conversa aberta.
  useEffect(() => {
    const ctrl = new AbortController();
    void carregarConversas(ctrl.signal);
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void carregarConversas(); }, aberto ? 15000 : 45000);
    return () => { ctrl.abort(); window.clearInterval(t); };
  }, [carregarConversas, aberto]);

  // Ao abrir: já vem vinculado ao relatório da tela e, se for avaliador, na conversa do autor dele.
  useEffect(() => {
    if (!aberto) return;
    setVinculo(relatorioAtual ? { id: relatorioAtual.id, label: relatorioAtual.label } : null);
    if (relatorioAtual?.autorUid && relatorioAtual.autorUid !== meuUid) { setConversa(relatorioAtual.autorUid); setNomeConversa(relatorioAtual.autorNome ?? ''); }
    else if (!moderador) setConversa(meuUid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, relatorioAtual?.id]);

  const carregarMensagens = useCallback(async (signal?: AbortSignal) => {
    if (!conversa) return;
    try { setMensagens(await api.listar(conversa, signal)); setErro(''); }
    catch (e) { if ((e as Error)?.name !== 'AbortError') setErro(e instanceof Error ? e.message : 'Não foi possível carregar a conversa.'); }
  }, [api, conversa]);

  useEffect(() => {
    if (!aberto || !conversa) return;
    const ctrl = new AbortController();
    setMensagens([]);
    void carregarMensagens(ctrl.signal);
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void carregarMensagens(); }, 6000);
    return () => { ctrl.abort(); window.clearInterval(t); };
  }, [aberto, conversa, carregarMensagens]);

  useEffect(() => {
    if (aberto && conversa) {
      const ultima = [...conversas.map(c => c.lastAt), ...mensagens.map(m => m.createdAt)].sort().pop();
      if (ultima) gravarVisto(chaveVisto, ultima);
      setNaoLidas(0);
      fimRef.current?.scrollIntoView({ block: 'end' });
    }
  }, [mensagens, aberto, conversa, conversas, chaveVisto]);

  useEffect(() => () => { window.clearInterval(timerRef.current); gravadorRef.current?.stream.getTracks().forEach(t => t.stop()); }, []);

  async function enviarTexto() {
    const t = texto.trim();
    if (!t || enviando || !conversa) return;
    setEnviando(true); setErro('');
    try { const m = await api.enviarTexto(conversa, t, vinculo?.id); setTexto(''); setVinculo(null); setMensagens(l => [...l, m]); void carregarConversas(); }
    catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível enviar.'); }
    finally { setEnviando(false); }
  }

  async function enviarAudio(blob: Blob, duracao: number) {
    if (!conversa) return;
    setEnviando(true); setErro('');
    try {
      const m = await api.enviarAudio(conversa, await lerComoDataUrl(blob), Math.min(duracao, MAX_SEGUNDOS), vinculo?.id);
      setVinculo(null); setMensagens(l => [...l, m]); void carregarConversas();
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível enviar o áudio.'); }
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
    } catch { setErro('Permita o uso do microfone para gravar áudio.'); }
  }
  function pararGravacao(cancelar: boolean) { cancelarRef.current = cancelar; gravadorRef.current?.stop(); }

  const naLista = moderador && !conversa;
  const botao = { width: 44, height: 44, borderRadius: '50%', border: 0, background: VERDE, color: '#fff', cursor: 'pointer', display: 'grid', placeItems: 'center' } as const;

  return (
    <>
      {!semBotao && (
        <button type="button" onClick={() => setAberto(true)} aria-label="Abrir conversa da obra"
          style={{ position: 'fixed', right: 16, bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))', zIndex: 60, width: 58, height: 58, borderRadius: '50%', border: 0, background: VERDE, color: '#fff', boxShadow: '0 6px 18px rgba(0,0,0,.28)', cursor: 'pointer', display: 'grid', placeItems: 'center' }}>
          <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5.1-1.3A10 10 0 1 0 12 2zm5.2 13.9c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.5-3.9-4.7-4.1-.1-.2-1.1-1.5-1.1-2.8s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .5l-.4.6-.4.4c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.1 1 2.1 1.3 2.4 1.5.3.1.4.1.6-.1l.8-1c.2-.3.4-.2.6-.1l2 .9c.3.1.5.2.5.3.1.2.1.7-.1 1.4z" /></svg>
          {naoLidas > 0 && <span style={{ position: 'absolute', top: -2, right: -2, minWidth: 20, height: 20, padding: '0 5px', borderRadius: 10, background: '#e5484d', color: '#fff', fontSize: 12, fontWeight: 700, display: 'grid', placeItems: 'center' }}>{naoLidas > 9 ? '9+' : naoLidas}</span>}
        </button>
      )}

      {aberto && (
        <div role="dialog" aria-label={titulo} style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(15,23,42,.45)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          onClick={e => { if (e.target === e.currentTarget) fechar(); }}>
          <div style={{ width: '100%', maxWidth: 560, height: 'min(84vh, 660px)', background: '#f5f7fb', borderRadius: '18px 18px 0 0', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 -8px 30px rgba(0,0,0,.25)' }}>
            <header style={{ background: VERDE, color: '#fff', padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 8 }}>
              {moderador && conversa && <button type="button" onClick={() => { if (!gravando) { setConversa(''); setNomeConversa(''); } }} aria-label="Voltar para as conversas" style={{ border: 0, background: 'transparent', color: '#fff', fontSize: 22, cursor: 'pointer' }}>←</button>}
              <strong style={{ flex: 1, fontSize: 16 }}>{moderador && conversa ? (nomeConversa || conversas.find(c => c.uid === conversa)?.name || 'Executante') : titulo}</strong>
              <button type="button" onClick={fechar} aria-label="Fechar conversa" style={{ border: 0, background: 'transparent', color: '#fff', fontSize: 26, lineHeight: 1, cursor: 'pointer' }}>×</button>
            </header>

            {naLista ? (
              <div style={{ flex: 1, overflowY: 'auto', padding: 10, display: 'grid', gap: 8, alignContent: 'start' }}>
                {relatorioAtual?.autorUid && relatorioAtual.autorUid !== meuUid && (
                  <button type="button" onClick={() => { setConversa(relatorioAtual.autorUid!); setNomeConversa(relatorioAtual.autorNome ?? ''); }}
                    style={{ textAlign: 'left', border: `2px solid ${VERDE}`, background: '#fff', borderRadius: 12, padding: 12, cursor: 'pointer', font: 'inherit' }}>
                    <strong>Falar com {relatorioAtual.autorNome || 'o autor'}</strong><br /><small>Sobre {relatorioAtual.label}</small>
                  </button>
                )}
                {conversas.length === 0 && !relatorioAtual?.autorUid && <p style={{ color: '#5d6678', textAlign: 'center', padding: 16 }}>Nenhuma conversa ainda. O executante pode escrever a qualquer momento, ou abra um relatório e toque em “Falar com o autor”.</p>}
                {conversas.filter(c => c.lastAt).map(c => (
                  <button key={c.uid} type="button" onClick={() => { setConversa(c.uid); setNomeConversa(c.name); }}
                    style={{ textAlign: 'left', border: '1px solid #e2e8f0', background: '#fff', borderRadius: 12, padding: 12, cursor: 'pointer', font: 'inherit', display: 'grid', gap: 2 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><strong>{c.name || 'Executante'}</strong><small style={{ color: '#64748b' }}>{formatarHora(c.lastAt)}</small></span>
                    <small style={{ color: '#475569' }}>{c.lastKind === 'audio' ? '🎤 Áudio' : c.lastText}</small>
                  </button>
                ))}
              </div>
            ) : (
              <>
                <div style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {mensagens.length === 0 && <p style={{ margin: 'auto', color: '#5d6678', textAlign: 'center', padding: 16 }}>Nenhuma mensagem ainda. Tire dúvidas por aqui, por texto ou áudio. Se for sobre um relatório, toque em “Vincular relatório”.</p>}
                  {mensagens.map(m => {
                    const minha = m.authorUid === meuUid;
                    return (
                      <div key={m.id} style={{ alignSelf: minha ? 'flex-end' : 'flex-start', maxWidth: '84%', background: minha ? '#d9fdd3' : '#fff', color: '#0f172a', borderRadius: 12, padding: '8px 10px', boxShadow: '0 1px 2px rgba(0,0,0,.12)' }}>
                        {!minha && <div style={{ fontSize: 12, fontWeight: 700, color: '#1d4ed8', marginBottom: 2 }}>{m.authorName || 'Participante'}</div>}
                        {m.rdoId && (
                          <button type="button" disabled={!onAbrirRelatorio} onClick={() => { onAbrirRelatorio?.(m.rdoId); fechar(); }}
                            style={{ display: 'block', border: 0, borderLeft: '3px solid #1d4ed8', background: '#eef2ff', color: '#1d4ed8', borderRadius: 6, padding: '4px 8px', marginBottom: 4, font: 'inherit', fontSize: 12, fontWeight: 700, cursor: onAbrirRelatorio ? 'pointer' : 'default', textAlign: 'left' }}>
                            📄 {m.rdoLabel || 'Relatório'}{onAbrirRelatorio ? ' · abrir' : ''}
                          </button>
                        )}
                        {m.kind === 'audio' ? <Reproduzir msg={m} baixar={() => api.baixarAudio(conversa, m.id)} /> : <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.text}</div>}
                        <div style={{ fontSize: 11, color: '#64748b', textAlign: 'right', marginTop: 2 }}>{formatarHora(m.createdAt)}</div>
                      </div>
                    );
                  })}
                  <div ref={fimRef} />
                </div>
                {erro && <div role="alert" style={{ background: '#fee4e2', color: '#b42318', padding: '6px 12px', fontSize: 13 }}>{erro}</div>}
                {escolhendo && (
                  <div style={{ background: '#fff', borderTop: '1px solid #e2e8f0', maxHeight: 180, overflowY: 'auto' }}>
                    {relatorios.length === 0 && <p style={{ margin: 0, padding: 12, color: '#64748b', fontSize: 14 }}>Nenhum relatório para vincular.</p>}
                    {relatorios.map(r => (
                      <button key={r.id} type="button" onClick={() => { setVinculo(r); setEscolhendo(false); }}
                        style={{ display: 'block', width: '100%', textAlign: 'left', border: 0, borderBottom: '1px solid #eef2f6', background: 'transparent', padding: '10px 14px', font: 'inherit', cursor: 'pointer' }}>📄 {r.label}</button>
                    ))}
                  </div>
                )}
                {gravando ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, background: '#fff', borderTop: '1px solid #e2e8f0' }}>
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#e5484d' }} aria-hidden="true" />
                    <strong style={{ flex: 1 }}>Gravando {mmss(segundos)}</strong>
                    <button type="button" onClick={() => pararGravacao(true)} style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: 10, padding: '10px 14px', cursor: 'pointer' }}>Cancelar</button>
                    <button type="button" onClick={() => pararGravacao(false)} style={{ border: 0, background: VERDE, color: '#fff', borderRadius: 10, padding: '10px 16px', fontWeight: 700, cursor: 'pointer' }}>Enviar</button>
                  </div>
                ) : (
                  <div style={{ background: '#fff', borderTop: '1px solid #e2e8f0', padding: 10, display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      {vinculo ? (
                        <span style={{ background: '#eef2ff', color: '#1d4ed8', borderRadius: 14, padding: '4px 10px', fontSize: 13, fontWeight: 700 }}>
                          📄 {vinculo.label} <button type="button" onClick={() => setVinculo(null)} aria-label="Remover vínculo" style={{ border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 16, padding: '0 0 0 4px' }}>×</button>
                        </span>
                      ) : (
                        <button type="button" onClick={() => setEscolhendo(v => !v)} style={{ border: '1px dashed #94a3b8', background: 'transparent', color: '#475569', borderRadius: 14, padding: '4px 10px', fontSize: 13, cursor: 'pointer' }}>📎 Vincular relatório</button>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
                      <textarea value={texto} onChange={e => setTexto(e.target.value.slice(0, 2000))} rows={1} placeholder="Escreva uma mensagem" aria-label="Mensagem"
                        style={{ flex: 1, resize: 'none', maxHeight: 110, border: '1px solid #cbd5e1', borderRadius: 18, padding: '10px 14px', font: 'inherit', fontSize: 16 }} />
                      {texto.trim() ? (
                        <button type="button" onClick={() => void enviarTexto()} disabled={enviando} aria-label="Enviar mensagem" style={botao}>
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2 21l21-9L2 3v7l15 2-15 2z" /></svg>
                        </button>
                      ) : (
                        <button type="button" onClick={() => void iniciarGravacao()} disabled={enviando} aria-label="Gravar áudio" style={botao}>
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11z" /></svg>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
