# 0.23.0 — Temporada Prisma + Redesenho das Espécies Fracas

Sprint contínuo 9 (2026-12-27), a partir da 0.22.0. Save v13 aditivo,
APK code 26, mesmo package/assinatura, instala por cima mantendo o save.
Sem publicar, sem dinheiro real, sem contas externas. Inclui ainda a
preparação de lançamento TopIdle pedida pelo Renan (kit + checklist em
`docs/topidle-0.23/`, integração de voto no backend/cliente), sem
cadastrar nada nem inventar URL.

## 1. Redesenho das espécies fracas (notas honestas da 0.20)

Pipeline reproduzível: `tools/redesign_species_v230.py` (folhas pintadas
originais em `tools/art_sheets_v230/`, recorte chroma/despill reutilizando
o pipeline da 0.20, normalização por estágio, shiny por matiz +
cintilações, animação de 8 frames por deformação suave). IDs e save
preservados; só a arte das 8 espécies mudou. Métricas em
`docs/auditoria-redesenho-0.23.json`; antes/depois/shiny/silhueta em
`build/screenshots/contact-0.23/redesenho-antes-depois.png`.

| Espécie | Problema 0.20 | Redesenho 0.23 |
|---|---|---|
| estrel2 Estrelina | patas de caranguejo | estrela de 5 braços com coroa de coral |
| estrel3 Estrelossal | lia-se caranguejo | estrela soberana dourada, coral/pérolas, fitas teal |
| cinza Cinzalume | monte de cinza com olho, quebrava a evolução | fénix bebé a nascer de ovo de brasa (continuidade para cinza2/3) |
| cristal2 Cristalide | casulo sem rosto | casulo de cristal com rosto adormecido e asas violeta |
| relam3 Relamossal | massa de tempestade retangular | dragão de tempestade em espiral com vazio no meio |
| sal Salume | cubo assumido | gota de sal cristalina orgânica |
| glac Glacime | cubo assumido | iceberg bebé orgânico com crista de gelo |
| crist3 Cristaracna | massa roxa pouco legível | aranha cristal soberana, 8 pernas legíveis |

Notas honestas: o rosto do estrel3 é algo humanoide/regal (aceitável —
outras espécies também têm traços humanoides); a franja magenta medida
do crist3 (0,261) é sobretudo o roxo legítimo do cristal, como já
acontecia na família crist na auditoria 0.20.

## 2. Temporada Prisma (local, sem FOMO)

`project/scripts/season_system.gd` (`TypemonSeason`), página em
Jogar → Temporada Prisma.

- 4 temas mensais em rotação pelo mês civil: **Brisa** (Praia/Céu),
  **Verdante** (Floresta/Praia), **Ígnea** (Vulcão/Caverna) e
  **Glacial** (Neve/Caverna). Cada tema: 2 biomas e 6 famílias em
  destaque, clima, decoração, NPC decorador com fala e presente
  1×/temporada.
- 8 missões por temporada com progresso derivado das estatísticas reais
  menos a baseline do início da temporada (capturas, vitórias, coleção
  em destaque, evoluções, ranked). Recompensas em moedas/Prismas
  virtuais/itens existentes, claim idempotente.
- **Sem FOMO**: na virada de temporada, recompensas completas por
  reclamar são entregues automaticamente; meses saltados não acumulam
  dívida; relógio recuado mantém a temporada guardada sem reset nem
  duplicação; histórico das últimas 12 temporadas. Nada da coleção
  desaparece no fim — a coleção temporária é só um destaque.
- Decoração cosmética selecionável (padrão, lanternas reforçadas,
  festões, minimalista) visível na praça e nos biomas em destaque:
  festões com bandeirinhas, lanternas com brilho, símbolo da temporada
  por forma (não só cor), arcos de luz e partículas do clima sazonal.
  Só visual; culling por vista; reduzir efeitos/minimalista cortam
  partículas; cores passam pelo filtro de daltonismo/alto contraste.

## 3. Clã local honesto

Social → Clã local. Nome (≥3 letras), emblema, cor da bandeira e lema;
5 companheiros **NPC explicitamente locais** (Maré, Flora, Brasa,
Aurora, Rian Vento) — nunca apresentados como jogadores reais nem como
guildas online. Contribuição derivada do jogo real desde a fundação
(capturas/vitórias/evoluções/ranked/POIs), níveis 1–10, bandeira do clã
hasteada na praça por nível (recompensa idempotente, sem poder de
batalha). Nome/emblema/lema ficam prontos a migrar se um dia houver
guildas no backend.

## 4. Ranked local contra NPCs

Social → Ranked local. Rating inicial 1000 (piso 600, teto 2400), Elo
suave K=24 com vitória mínima +6 e derrota máxima −4; fugir é
desistência suave. Escalões Bronze/Prata/Ouro/Platina/Diamante/Prisma
com recompensa 1× por escalão por temporada. 8 treinadores NPC
originais nomeados, adversário por proximidade de rating. Sem captura,
sem Prismas em jogo, perder não tira itens nem progresso. Histórico das
últimas 20 partidas, sequência e melhor rating.

## 5. TopIdle preparado (sem publicar)

Social → Votar no TopIdle + backend `POST /api/webhooks/topidle`,
conforme a documentação oficial (https://topidle.com/integracao.html,
consultada em 2026-12-27):

- Webhook assinado HMAC-SHA256 com timestamp (tolerância 300s),
  `eventId` idempotente (duplicado → 409), `vote.test` não credita,
  jogador desconhecido → 404 sem gravar (reentrega com o mesmo
  `eventId`), sem segredo configurado → 503.
- Prêmio virtual: 5 Prismas virtuais + 1× Isca Prisma como recompensa
  pendente do servidor, reclamável no cliente. Sem dinheiro real.
- Botão votar configurável: só abre depois de o Renan cadastrar o jogo
  e colar o id; sem id, estado vazio honesto e botão desativado.
- Kit de listagem (título, descrições PT, categoria, tags, capa e
  screenshots) e checklist Render+Neon+web+TopIdle em
  `docs/topidle-0.23/`. O TopIdle é ranking/diretório, não hospedagem:
  exige endereço oficial do jogo e verificação de domínio.

## 6. Auditoria tela/fluxo desta versão

- Menu uma-mão: Temporada em Jogar; Clã/Ranked/Votar em Social, com
  botões nomeados estáveis para testes e alvos grandes.
- Estados vazios/erro: clã por fundar, ranked sem histórico, votar sem
  cadastro/offline/sem recompensas, missão incompleta, id TopIdle
  inválido, time desmaiado no ranked.
- Catchboll agora visivelmente desativada em batalhas com treinador
  (ginásio/torre/rival/campeão/ranked), com tooltip — antes só recusava
  ao tocar.
- Sons com legendas nos claims (missão/presente/bandeira/escalão/voto) e
  som de erro nas recusas.
- Acessibilidade: símbolo da temporada por forma+cor, cores pelo filtro
  de daltonismo, decoração minimalista/reduzir efeitos, textos com
  estado também por símbolo (●/◐/○), não só cor.
- Performance: decoração sazonal é desenho vetorial com culling, sem
  texturas novas; arte redesenhada mantém 384×384/1536×192 e import
  lossy da 0.22.

## 7. Limitações honestas

- Temporada/clã/ranked são locais neste aparelho; clãs e ranked online
  reais continuam a depender do backend hospedado.
- TopIdle ainda não está ligado: falta hospedar o jogo, endereço
  oficial/verificação de domínio, cadastro e segredo do webhook —
  tudo decisões/contas do Renan (ver checklist).
- Playtest em aparelho real continua pendente.
