# Play Store — preparação local 0.35.0 (sem publicar)

Pacote de documentos/assets para a Fase 10. **Nada foi submetido**:
sem conta de programador Google, sem keystore de release, sem AAB de
loja e sem publicação. Tudo isso exige decisão e login do Renan.
Arte, nomes e textos originais; Prismas virtuais; sem dinheiro real.

## Assets prontos nesta pasta
- `icon-512.png` — ícone da loja 512×512 (original, do branding).
- `feature-graphic-1024x500.png` — feature graphic original
  (espécies estágio 3 + título, sem texto de preço/promoção).
- `screenshots/` — 12 screenshots landscape 1560×720 do jogo real
  (mundo/história, retratos, batalha, online Galático, beta, Typelog,
  floresta, céu). Rever em aparelho real antes de submeter e, se a
  loja pedir, gerar também 7"/10" tablet a partir das mesmas cenas.

## Ficha da loja (rascunho PT-PT/PT-BR)
- **Título** (≤30): `Typemon Online`
- **Descrição curta** (≤80): `Capture 180 Typemon, explore 6 biomas e batalhe com o seu parceiro prisma.`
- **Descrição completa** (rascunho):
  > Typemon Online é um RPG de captura original para telemóvel.
  > Explore Neo Brisa Serena e 6 biomas vivos — floresta, praia,
  > caverna, vulcão, neve e céu — capture 180 Typemon em 60 famílias
  > (normais e shiny, ranks D–SSS), evolua o seu parceiro, vença 6
  > ginásios e a Campeã Prisma, suba a Torre Prisma e complete o
  > Typelog. Jornada de estreia 1.0-beta com 8 marcos guiados, história com capítulos, missões diárias/semanais e Rota Viva
  > semanal sem FOMO, caça automática segura, Market e leilão com Prismas
  > virtuais, e online Galático (mundo habitado com treinadores reais no mapa,
  > presença, chat moderado, PvP
  > amigável, trocas, Market, clãs de jogadores reais com chat de clã
  > moderado e ranked online opt-in sem moeda em jogo) quando o servidor
  > estiver ligado. Menu pensado para uma mão, áudio vivo por bioma,
  > legendas visuais, alto contraste, modos para daltonismo, texto
  > escalável e qualidade automática para poupar bateria.
  > Arte, código e textos 100% originais. Prismas são moeda virtual;
  > sem compras com dinheiro real nesta versão.
- **Categoria**: Jogos → RPG (alternativa: Aventura).
- **Tags**: captura de monstros, RPG, exploração, batalha por turnos.
- **E-mail de contacto**: [a definir pelo Renan]
- **URL de privacidade**: [publicar `docs/privacidade-beta-0.22.md`
  revisto num URL estável — obrigatório na Play Console]

## Classificação etária (questionário IARC, rascunho de respostas)
- Violência: batalhas por turnos fantasiosas, sem sangue/gore,
  sem violência realista — "violência leve/fantasiosa".
- Sexualidade/nudez: nenhuma. Linguagem: nenhuma no jogo; chat entre
  jogadores moderado (links recusados, palavrões mascarados,
  denúncia/bloqueio/mute) — declarar "interação entre utilizadores".
- Apostas: nenhuma; leilão/Market só com moeda virtual sem valor real,
  sem loot boxes pagas. Compras: **sem compras reais** nesta versão
  (declarar de novo se VIP/Fundador forem vendidos um dia).
- Medo/terror: biomas de sombra/caverna leves, sem horror.
- Partilha de localização: não (presença só cidade/bioma no servidor).
- Expectativa honesta: PEGI 7 / Everyone 10+ por batalhas fantasiosas
  e interação online — **a classificação final é da IARC/loja**, não nossa.

## Segurança de dados (Data safety, rascunho)
- Recolhe/partilha: conta online opcional (utilizador, e-mail,
  personagem/estado de jogo, mensagens de chat) só se o jogador ligar
  a um servidor; feedback/telemetria **não** são recolhidos pelo
  programador (ficam no aparelho; telemetria desligada por padrão e
  só contadores agregados locais).
- Encriptação em trânsito: HTTPS quando houver servidor hospedado.
- Apagamento: no jogo (dados locais) e na conta do servidor
  (exportar/apagar em Conta → Beta fechado → Os meus dados).
- Sem publicidade, sem SDKs de tracking, sem venda de dados.

## Checklist Fase 10 (depende do Renan)
- [ ] Conta de programador Google Play (taxa única, login do Renan).
- [ ] Keystore de **release** própria, guardada pelo Renan com backup
      (a debug atual NÃO serve para a loja; trocar assinatura impede
      atualizar por cima do APK de teste — planear migração/save).
- [ ] AAB assinado (export Godot Android com gradle/AAB) + Play App Signing.
- [ ] Hospedar backend (Render/Neon) e colar URL; testar 2 aparelhos.
- [ ] Publicar política de privacidade final em URL estável.
- [ ] Rever ficha/classificação/data-safety na Play Console.
- [ ] Teste fechado na Play (grupo pequeno) antes de produção.
- [ ] Playtest em aparelho real: 60 fps, bateria, vibração, uma-mão.
- [ ] Decisão expressa sobre monetização (hoje: desativada).


> Estado 0.35.0 (2026-12-27): live v0.34.0 às 20:19 WET (pagamentos desativados); redeploy 0.35.0 após o push. Kit Play local pronto; conta/keystore/publicação são do Renan. Moeda oficial futura BRL/R$ (referência); sem compras reais.


## Novidade 0.33.0 — Suporte GM + anúncios

Painel GM seguro no servidor (RBAC/auditoria), anúncios in-game e
tickets de suporte no jogo (Conta → Suporte GM). Captura nova de
suporte em `screenshots/`. Nada publicado; conta de programador,
keystore de release e publicação são do Renan. Sem compras com
dinheiro real; preços de referência em R$ (BRL).

## Novidade 0.35.0 — Recompensas + ledger Prisma

Calendário de login de 30 dias (dia 30: Lendário rank S + 10
Prismas = VIP 7 dias dentro do jogo), presença ativa anti-AFK e voto
com Catchboll, ledger Prisma em dupla entrada com reconciliação e
relatórios BRL de referência no painel GM. Sem compras reais;
Fundador só R$ 100 no checkout oficial futuro, sem dias grátis e sem
compra por Prismas. versionCode 38, save v25 aditivo.

## Novidade 0.35.0 — Pagamentos desenhados (sem compras reais)

Loja R$ em breve no jogo (catálogo BRL: Prismas, VIP R$ 10/7d e
R$ 30/30d, Fundador R$ 100) com pagamentos desativados e botões de
compra desativados; desenho sandbox/mock de ordens/webhook/
reembolso/reconciliação testado localmente, sem provedor, contas ou
chaves reais. Para a ficha/classificação continua: **sem compras
reais nesta versão**, sem loot boxes pagas; declarar de novo e rever
políticas da loja antes de qualquer ativação futura. Captura nova
da loja em `screenshots/`. versionCode 38, save v25 aditivo.
