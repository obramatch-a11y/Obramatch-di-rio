# Chat da obra (executante ↔ avaliador) — 2026-11-28

Substitui o chat por relatório (mesmo dia). O chat passa a ser uma conversa da obra, sempre acessível, com vínculo opcional a um relatório.

## Regras
- Cada executante tem a sua conversa dentro da obra. Avaliadores e gestores entram em qualquer conversa; o executante só na dele (403 nas demais).
- A mensagem pode vincular um relatório da obra (rdoId). O avaliador vincula qualquer um; o executante só os próprios. O vínculo abre o relatório.
- Não depende do estado do relatório: continua aberto depois da validação.
- Texto até 2000 caracteres; áudio até 2 min (~520 KB, 24 kbps). Sem transcrição.
- Aviso push genérico ao outro lado. Mensagens não são editadas nem apagadas.

## Dados
`om_central_empresas/{cid}/obras/{wid}/chat/{uid}` (resumo da conversa: nome, última mensagem, autor) e `.../mensagens/{ts13-hex8}` (autor, texto ou áudio, rdoId, rdoLabel).

## Ações (scope=central)
GET `list_chat_threads`, `list_chat_messages`, `get_chat_audio`; POST `send_chat_message`. Código: `api/_lib/centralChat.ts`. UI: `src/components/ChatObra.tsx` (cópia idêntica no app).

## Onde aparece
- Web: botão verde na tela de relatórios da obra (Central). Abrindo um relatório, o chat vem vinculado a ele e o avaliador tem “Falar com o autor”.
- App: botão verde na tela inicial (obras de empresa; escolhe a obra se houver mais de uma) e na tela de relatórios da obra.

## Limites
- Retorna as 200 mensagens mais recentes de cada conversa.
- Contador de não lidas é local ao aparelho.
- Gravação de áudio depende do microfone liberado no navegador/WebView; testado só em navegador simulado (tela e envio de texto), não em aparelho real.
