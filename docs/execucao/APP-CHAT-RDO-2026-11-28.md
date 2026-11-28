# Chat do RDO no app (2026-11-28)

Mesmo componente da web (`src/components/ChatRdo.tsx`) montado em `RelatoriosEmpresa.tsx`. O servidor está na Landing (ver CHAT-RDO-AVALIADOR-EXECUTANTE-2026-11-28.md lá). O app abre duas vezes para atualizar (PWA).

Botão verde (estilo WhatsApp) na tela do relatório da Central. Abre um painel de conversa com texto e áudio gravado. Sem transcrição.

## Regras
- Só conversa quem pode ler aquele RDO: o autor (executante) e os avaliadores/gestores da obra. Quem não tem acesso à obra recebe 403.
- Chat aberto enquanto o RDO está `submitted` ou `needs_correction`. Depois de validado vira somente leitura (envio recusado com 409, leitura continua).
- RDO `finalized_without_review` (autor sem revisor) não mostra chat.
- Texto até 2000 caracteres. Áudio até 2 min / ~520 KB (24 kbps), formatos webm/ogg/mp4/mpeg/aac/wav.
- Notificação push genérica ao outro participante (sem conteúdo da mensagem). Melhor esforço.

## Dados
`om_central_empresas/{cid}/obras/{wid}/rdos/{rdoId}/mensagens/{ts13-hex8}`: authorUid, authorName, kind, text, audioDataUrl, audioSeconds, createdAt. O id ordena por tempo. A lista não carrega o áudio; ele é baixado ao tocar (`get_rdo_message_audio`).

## Ações (scope=central)
GET `list_rdo_messages`, GET `get_rdo_message_audio`, POST `send_rdo_message`. Código em `api/_lib/centralChat.ts`; UI em `src/components/ChatRdo.tsx` (cópia idêntica no app).

## Limites conhecidos
- Mensagens não podem ser apagadas nem editadas (registro).
- Sem confirmação de leitura; o contador de não lidas é local ao aparelho.
- Gravação de áudio depende do navegador/WebView permitir microfone; não testado em aparelho real nesta entrega.
- Sem limite de quantidade de mensagens por RDO além do tamanho de cada uma.
