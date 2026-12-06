# FigBot

Bot de WhatsApp que transforma foto em figurinha. Feito com Baileys e Sharp, sem navegador, para caber no free tier da Silly Development (256 MB de RAM).

## Como usar

Mande no privado:

- `!menu` mostra as categorias. O número ou `!menu jogos` abre uma delas
- foto com a legenda `!fig` vira figurinha inteira (`fit`)
- vídeo com `!fig` vira figurinha animada de até 15 segundos. Se for mais longo, o bot corta e usa o começo. O som desse trecho vai junto
- `!fig` com um link de foto, vídeo ou GIF do X (`x.com` ou `twitter.com`) baixa o arquivo, faz a figurinha em `fit` e apaga o arquivo logo em seguida. Vídeo com som vira figurinha com áudio. Um post com várias fotos vira uma figurinha por foto
- `!fig` com um link de post ou reel do Instagram (`instagram.com/p`, `/reel`, `/reels` ou `/tv`) baixa o arquivo original do post, sem a marca d'água dos sites de download. Carrossel vira uma figurinha por item. Vídeo com som sai com áudio. Foto com música no Instagram sai só com a imagem: o Instagram não libera a faixa sem sessão
- responder uma foto ou vídeo com `!fig` também funciona
- `!fig fill` preenche o quadrado cortando as bordas
- `!fig stretch` estica a imagem
- `!fig top` corta pela parte de cima e `!fig bottom` pela de baixo
- `!emoji` seguido de dois emojis junta os dois numa figurinha
- `!baixar` com um link de post ou reel do X ou do Instagram manda o vídeo original como vídeo, com som, na melhor versão que cabe no limite de 16 MB. Até 2 minutos. Foto sai como foto; carrossel vai até 10 itens. Gasta uma figurinha do dia
- `!tomp3` responde um vídeo ou áudio e devolve o som
- `!tomp4` responde uma figurinha animada ou GIF e devolve o vídeo
- sem modo, foto e link usam `fit`; vídeo enviado no WhatsApp usa `fill`
- `!tts seu texto` vira uma mensagem de voz (Fish Audio, modelo gratuito S2.1 Pro)
- `!resto` mostra quantas figurinhas e áudios ainda restam hoje
- `1`, `2`, `3`, `4` e `5` repetem as opções do menu

## VIP

O número admin fica em `ADMIN_NUMBERS` no `.env`. Só esses números podem cadastrar VIP pelo chat. A cota do VIP substitui o limite padrão e vale no mesmo dia.

- `!vip 5511999998888 50` dá 50 figurinhas por dia (os áudios continuam no limite padrão)
- `!vip 5511999998888 50 30` dá 50 figurinhas e 30 áudios por dia
- responder a mensagem da pessoa com `!vip 50` também funciona
- `!tirarvip 5511999998888` volta a pessoa ao limite normal
- `!vips` lista os VIPs cadastrados
- `!anunciar seu texto` manda a novidade no privado de quem já usou o bot, em lotes de 5, com pausa entre as mensagens
- `!anunciar-parar` interrompe o anúncio que está saindo

A lista fica no MySQL quando `DATABASE_URL` existe. Sem banco, fica em `data/vips.json`.

No grupo, basta usar o comando. Não precisa mencionar o bot.

## Voz (Fish Audio)

O comando `!tts` usa a API da Fish Audio com o modelo `s2.1-pro-free`, que funciona sem crédito na conta.

1. Crie a conta em [fish.audio](https://fish.audio) e clique em **Get Started → Get your API key**.
2. Copie a chave: ela aparece uma única vez.
3. No servidor, crie um arquivo `.env` na raiz do projeto (pelo File manager ou SFTP) com esta linha:

```
FISH_API_KEY=sua_chave_aqui
```

O painel da Silly Development só expõe os campos listados no `sillydev.conf` (`MAIN_FILE`, `NODE_ARGS`, pacotes npm). Por isso o bot lê um `.env` na raiz do projeto, que já está no `.gitignore` e não vai para o GitHub. O `.env` é lido no início do `index.js`; variáveis já definidas no ambiente têm prioridade.

Sem `FISH_API_KEY`, o bot continua funcionando e só avisa no chat que a voz está desligada.

Como funciona:

- `!tts bom dia a todos` responde com uma mensagem de voz, gravada no formato que o WhatsApp espera (OGG/Opus).
- O texto depois do comando é falado inteiro, com quebras de linha preservadas.
- O MP3 da Fish Audio é convertido pelo FFmpeg, o mesmo já usado nas figurinhas animadas.
- Áudio e figurinha dividem a mesma fila, para não sobrecarregar o servidor.
- A voz padrão é a da conta. Para escolher outra, publique uma voz na Fish Audio e coloque o id dela em `FISH_VOICE_ID`.

## Proteção contra ban

- 15 figurinhas por dia, por número
- 10 segundos entre uma figurinha e outra
- 10 áudios por dia por número, independente das figurinhas
- texto de voz limitado a 300 caracteres
- no máximo 16 MB por arquivo
- vídeos entram numa fila e só um é convertido por vez
- figurinha animada fica limitada a 500 KB. Se não couber, a qualidade baixa até caber. O vídeo é apagado assim que a figurinha fica pronta
- mensagem sem comando é ignorada
- espera 0,8 segundo antes de cada resposta

Com `DATABASE_URL` configurada, a cota e a sessão do WhatsApp ficam no MySQL. Assim, um restart não zera o limite nem pede outro QR. Sem essa variável, a sessão fica só na memória do processo: cada start pede o QR de novo.

## Sessão do WhatsApp (tabela `wa_auth`)

- Cada chave do Baileys ocupa uma linha com id curto (`a` para os creds, `s.` para sessões, `l.` para o mapa LID/telefone). A gravação é uma UPSERT, então a mesma chave nunca duplica linha.
- O que só o bot usa (`sender-key-memory`, `device-list`) fica na memória e não vai para o banco.
- Ao conectar, o bot apaga sozinho as sobras: chaves no formato antigo, linhas com dado vazio (`{}`, `""`) e o `object Object` que a versão antiga gravava. O teto por conexão é `AUTH_CLEAN_LIMIT` (padrão 5000). Por isso o painel deixou de ser necessária: nada depende de apagar de 50 em 50.
- Se a sessão for deslogada (celular trocado ou "Aparelhos conectados" limpo do lado do WhatsApp), o bot apaga a sessão salva e reinicia para mostrar o QR de novo, sem mexer no banco à mão.

## Deploy

O `sillydev.conf` já aponta para Node.js 25 e `index.js`. Se a instalação cair por instabilidade da rede, o `index.js` tenta novamente até quatro vezes antes de abrir o bot.

1. Faça o deploy da branch `main`.
2. Abra o console do painel.
3. Escaneie o QR code com WhatsApp, em Aparelhos conectados.

O QR aparece sozinho quando não há sessão salva. Não existe mais pasta `session/` para limpar.

## Ajustes

Estas variáveis são opcionais e vão no arquivo `.env` na raiz do projeto, uma por linha (`NOME=valor`):

- `DAILY_LIMIT` padrão `15`
- `ADMIN_NUMBERS` números do admin, só dígitos, separados por vírgula. Ex: `5511999998888,5511888887777`
- `COOLDOWN_SECONDS` padrão `10`
- `MAX_MEDIA_MB` padrão `16`
- `MAX_VIDEO_SECONDS` padrão `15`
- `DOWNLOAD_MAX_SECONDS` duração máxima do `!baixar`, em segundos. Padrão `120`
- `DATABASE_URL` conexão MySQL para sessão e cota diária
- `AUTH_CLEAN_LIMIT` quantas linhas antigas da sessão o bot apaga por conexão (padrão `5000`)
- `FISH_API_KEY` chave da Fish Audio (sem ela o `!tts` fica desligado)
- `FISH_VOICE_ID` id da voz a usar; vazio usa a voz padrão da conta
- `FISH_MODEL` padrão `s2.1-pro-free` (só troque se tiver crédito na conta)
- `TTS_MAX_CHARS` padrão `300`
- `TTS_DAILY_LIMIT` padrão `10` áudios por pessoa por dia
- `TTS_COOLDOWN_SECONDS` padrão `10`
- `TTS_TIMEOUT_MS` padrão `90000`
- `PREFIX` padrão `!`
