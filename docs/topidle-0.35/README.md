# Kit de listagem TopIdle — Typemon Online 0.35.0

Preparado em 2026-12-27 para o Renan cadastrar o jogo no TopIdle quando o
endereço oficial estiver online. **Nada foi publicado, nenhuma conta foi
criada e nenhum plano foi pago.** O TopIdle é um ranking/diretório: não
hospeda o jogo — a página do jogo aponta para o endereço oficial
(versão web + backend Galático).

Fontes oficiais consultadas em 2026-12-27:

- Integração e API (recompensa por voto): https://topidle.com/integracao.html
  (página indica última atualização em 17 de outubro de 2026)
- Como colocar o jogo no ranking: https://topidle.com/como-rankear
- Termos de Uso: https://topidle.com/termos.html

## URL oficial do backend

- Backend Galático LIVE: https://typemon-online-server.onrender.com
  (`GET /health`, `GET /api/status`, webhook
  `POST /api/webhooks/topidle` — registar no TopIdle só com domínio
  oficial/subdomínio verificado, HTTPS 443, sem query/redirects).
- Site público: configurável em `site/config.js` (`apiUrl` já oficial;
  `gameUrl`/`topidleGameId`/`apkUrl` só após deploy/cadastro reais).

## Título

**Typemon Online — Coleciona, Batalha e Evolui**

Nome curto (se o formulário pedir só o nome): **Typemon Online**

## Descrição curta (uma frase)

RPG de coleção original com 180 espécies: explora Neo Brisa Serena e 6
biomas, captura e evolui Typemons, vence ginásios, a Torre Prisma e a
Temporada mensal — no navegador e no telemóvel, sem dinheiro real.

## Descrição longa (PT)

**Typemon Online** é um RPG de coleção 100% original, feito em português,
onde és um treinador na cidade de Neo Brisa Serena e nos biomas à volta:
Floresta Prisma, Praia Prisma, Ilhas do Céu, Vulcão Cinzento, Caverna de
Cristal e Neve Eterna.

- **180 espécies em 60 famílias**, cada uma com arte pintada própria,
  versão shiny, animação, raridade, ranks, natureza e habilidade.
- **Captura e batalha por turnos** com Catchbolls, iscas, itens, clima de
  batalha, golpes supremos e combinações de tipos.
- **Progressão completa**: 6 ginásios, rival, campeão, Torre Prisma,
  missões, Typelog (catálogo vivo) e títulos.
- **Jornada de estreia 1.0-beta**: 8 marcos guiados a partir do
  progresso real (professor, primeira captura, equipa de 3, primeiro
  ginásio, explorar, Rota Viva, conta Galático, mundo habitado),
  tutorial pulável e auditoria uma-mão/acessibilidade no jogo.
- **Mundo habitado**: treinadores reais no mapa com nome/atividade
  (posição consentida, sem jogadores fictícios), convites PvP/troca
  no mapa e balões de chat contextual.
- **Temporada Prisma mensal**: biomas em destaque, missões da temporada,
  decoração da cidade e coleção temporária — sem FOMO: recompensa
  completa por reclamar é entregue automaticamente na virada.
- **Objetivos semanais calmos, conquistas e coleções** com marcos
  permanentes e tutorial guiado pulável — retenção sem FOMO.
- **Rota Viva Prisma semanal**: um bioma em destaque por semana com
  NPC guia original, presente, 3 missões calmas, coleção permanente
  do bioma e diário de campo — recompensas completas entregues
  automaticamente na virada, sem FOMO.
- **Suporte GM**: anúncios in-game e tickets no jogo; painel GM seguro no servidor.
- **Clã online real + ranked seguro**: clãs de jogadores reais com
  chat moderado, liderança e pontos da semana da comunidade; leaderboard
  ranked só com opt-in, sem Prismas em jogo e anti-farm por par. Clã e
  liga locais contra NPCs nomeados continuam offline.
- **Online Galático** (quando o servidor está no ar): conta, presença,
  chat, PvP amigável, trocas, Market, leilão, clãs e ranked entre
  jogadores reais — tudo com moeda virtual do jogo, sem jogadores
  fictícios.
- **Sem dinheiro real**: Prismas são moeda virtual; não há compras nem
  vendas com dinheiro real. Votar no TopIdle dá um bónus virtual
  (5 Prismas + 1 Isca Prisma + 2 Catchboll Rara) e nunca é condição para jogar.
- **Acessível e leve**: menu de uma mão, daltonismo, alto contraste,
  reduzir efeitos, legendas de som, qualidade adaptativa e save local
  que sobrevive a atualizações.

Joga no navegador ou instala o APK Android. O progresso local fica no
teu aparelho; a conta Galático sincroniza o online quando disponível.

## Categoria recomendada

O formulário do TopIdle deve ser confirmado no cadastro (a taxonomia
pode mudar). Recomendação, por ordem:

1. **RPG / MMORPG** — é a natureza do jogo (mundo, batalhas, progressão,
   online Galático) e onde os jogadores de rankings procuram este género.
2. **Coleção** (se existir como categoria própria) — captura/coleção de
   180 espécies é o coração do jogo; se só der para escolher uma, RPG
   descreve melhor a experiência completa.
3. A página oficial de integração usa `"Poke"` como exemplo de categoria
   no endpoint público; se essa categoria existir no cadastro, é
   provavelmente a prateleira onde este público já procura — confirmar
   no formulário e escolher a mais específica disponível sem prometer
   afiliação com nenhuma franquia (o Typemon é original).

## Tags sugeridas

rpg, mmorpg, coleção, captura, monstros, batalha por turnos, evolução,
shiny, navegador, android, português, gratuito, temporada, ranked, clã,
mundo aberto, pixel-pintado (arte pintada), sem pay-to-win

## Capa e screenshots (nesta pasta)

- `capa-1024x500.png` — arte de capa (feature graphic 1024×500).
- `icon-512.png` — ícone 512×512.
- `screenshots/01-cidade-temporada-prisma.png` — cidade decorada na
  Temporada da Brisa, bandeira do clã e parceiro redesenhado.
- `screenshots/02-batalha-praia.png` — batalha na Praia Prisma.
- `screenshots/03-temporada-missoes.png` — missões da Temporada Prisma.
- `screenshots/04-ranked-local.png` — liga ranked local (NPC).
- `screenshots/05-floresta.png` — Floresta Prisma.
- `screenshots/06-online-galatico.png` — hub online Galático.
- `screenshots/07-typelog-180-especies.png` — Typelog/catálogo.

Se o TopIdle pedir outros tamanhos, gerar a partir destas imagens sem
esticar (recortar do centro) e manter os textos legíveis.

## Recompensa por voto (já implementada, aguarda cadastro)

Conforme https://topidle.com/integracao.html:

- Backend: `POST /api/webhooks/topidle` valida a assinatura
  HMAC-SHA256 (`X-TopIdle-Signature`, timestamp com tolerância de 300s),
  ignora `eventId` já pago (responde 409), não credita `vote.test`,
  responde 404 sem gravar quando o jogador não existe (o TopIdle
  reentrega com o mesmo `eventId` após correção) e 503 enquanto o
  segredo não estiver configurado.
- Prêmio 100% virtual: **5 Prismas virtuais + 1× Isca Prisma + 2× Catchboll Rara**
  (configurável por `TOPIDLE_REWARD_*`), entregue como recompensa
  pendente do servidor e reclamável no jogo em Social → Votar no
  TopIdle. Sem dinheiro real, sem Pix.
- Cliente: botão configurável em Social → Votar no TopIdle. Depois do
  cadastro, cola o id do jogo (ou o URL da página) e o botão abre
  `https://topidle.com/jogo/<id>?votar=1&playerIdentifier=<character_id>`.
  Sem id cadastrado o botão fica desativado — nenhum URL inventado.
- Intervalo entre votos é definido pelo TopIdle/plano (página oficial:
  24h no grátis); o jogo não fixa número e usa o `nextVoteAt` devolvido.
- A integração é grátis em qualquer plano e não altera a posição no
  ranking; a recompensa é bónus, nunca pedágio para jogar.

## O que falta (decisões do Renan)

1. Hospedar o jogo (Render + Neon + versão web) — ver
   `checklist-lancamento.md` nesta pasta.
2. Ter um endereço oficial do jogo e comprovar o controlo do domínio
   (DNS, meta tag ou e-mail do domínio) para verificar o jogo no
   TopIdle e ligar a recompensa por voto.
3. Cadastrar o jogo no TopIdle (grátis), confirmar a categoria e colar
   capa/screenshots/textos deste kit.
4. Configurar a recompensa no painel TopIdle (modo `playerIdentifier`),
   copiar o segredo do webhook para o Render e registar o endereço do
   webhook no domínio oficial/subdomínio.
5. Colar o id do jogo no cliente (Social → Votar no TopIdle) e testar
   com um voto próprio antes de divulgar.


> Estado 0.35.0 (2026-12-27): backend oficial LIVE v0.34.0 às 20:19 WET (redeploy 0.34 entrou, Postgres, pagamentos desativados, online 0, TopIdle ainda sem cadastro); falta push+redeploy da 0.35.0 (confirmar /health 0.35.0 + payments_design no /api/status), site público, cadastro TopIdle e voto de teste. Nada cadastrado/pago aqui.



## Novidade 0.33.0 — Suporte GM + anúncios (texto para a listagem)

Equipa GM (concierge) com painel seguro no servidor: moderação com
motivo, recompensas virtuais auditadas e anúncios in-game. No jogo,
Conta → Suporte GM abre tickets e lê respostas. Moeda oficial futura:
Real brasileiro (R$/BRL) — VIP R$ 10/7 dias, R$ 30/30 dias, Fundador
R$ 100, só referência; dinheiro real continua desligado, sem Pix/
checkout. Capturas novas de suporte em `screenshots/` (dados de
exemplo injetados só para a UI). Votar continua bónus opcional:
5 Prismas virtuais + 1× Isca Prisma + 2× Catchboll Rara.

## Novidade 0.35.0 — Recompensas + ledger Prisma (texto para a listagem)

Calendário de login de 30 dias sem reset por falhar dias: Catchboll
comum → rara → épica, moedas crescentes e, no dia 30, 1 Typemon
Lendário rank S + 10 Prismas — exatamente o preço do VIP de 7 dias
dentro do jogo. Presença ativa (15–240 min, anti-AFK) e voto também
dão Catchboll: votar passa a dar 5 Prismas virtuais + 1× Isca Prisma
+ 2× Catchboll Rara, reclamável uma vez por voto. Cada Prisma
move-se num ledger em dupla entrada com escrow, taxas e
reconciliação auditada. Dinheiro real continua desligado.

## Novidade 0.35.0 — Loja R$ em breve (texto para a listagem)

Catálogo BRL desenhado (pacotes de Prismas, VIP R$ 10/7 dias e
R$ 30/30 dias, Fundador R$ 100) mostrado no jogo como "em breve —
pagamentos desativados": nenhum botão cobra dinheiro real, Pix ou
cartão. Ordens, webhook assinado, reembolso/chargeback e
reconciliação foram desenhados e testados só em sandbox/mock local.
Hoje, sem dinheiro: VIP de 7 dias por 10 Prismas virtuais ganhos a
jogar e VIP teste grátis de 1 dia (1x por conta); Fundador sem dias
grátis e sem compra por Prismas. Sem loot box paga, sem cash-out e
sem promessa de ganho. Captura nova da loja em `screenshots/`.
