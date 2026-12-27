# Privacidade / RGPD — rascunho do beta fechado (0.22.0)

> **Rascunho para rever antes de qualquer publicação.** Não é
> aconselhamento jurídico. Preencher os campos `[entre parênteses]`,
> confirmar com quem aconselhar o Renan e publicar a versão final num
> URL estável antes de submeter à Play Store (a loja exige URL).
> O mesmo texto (resumido) está no jogo em Conta → Beta fechado →
> Privacidade, RGPD e telemetria (`TypemonBeta.privacy_sections()`).

## 1. Quem trata os dados
Responsável: [nome do Renan / projeto Typemon Online] ·
Contacto para privacidade: [e-mail a definir].

## 2. O que fica só neste aparelho
O progresso (personagem, Typemon, moedas e Prismas virtuais, missões,
definições, feedback do beta) é guardado localmente no aparelho.
Sem conta online, nada disto sai do aparelho. O save tem checksum e
backups rotativos locais; exportações ficam em `user://exports/` e na
área de transferência apenas quando o jogador as pede.

## 3. Conta online (opcional)
Se ligar a um servidor hospedado pelo responsável (ex.: Render/Neon
com o login do Renan), a conta guarda utilizador, e-mail, personagem e
estado de jogo no servidor, para presença, chat moderado, PvP amigável,
trocas e Market entre jogadores. A palavra-passe é guardada com hash
seguro (scrypt/PBKDF2, nunca em texto puro), os tokens de sessão são
guardados com hash e as sessões podem ser revogadas (logout,
logout-all, mudar palavra-passe, ban). Localização de presença é
grosseira (cidade/bioma, sem coordenadas).

## 4. Telemetria mínima (só com consentimento)
Desligada por padrão. Se ligar, regista apenas contadores agregados
neste aparelho (sessões, capturas, batalhas vencidas, ginásios,
evoluções, feedbacks, erros ao guardar, qualidade baixa automática,
andares da torre, ligações online) e o dia do último registo — sem
nome, e-mail, localização, texto livre ou identificadores. Desligar
apaga os contadores na hora. Nada é enviado automaticamente; só sai
se o jogador exportar e partilhar.

## 5. Feedback do beta
Guardado neste aparelho e só partilhado se o jogador o exportar/copiar
e enviar. E-mails e links escritos no texto são mascarados ao guardar.
Não escrever dados pessoais no feedback.

## 6. Os seus direitos (RGPD)
- **Acesso/portabilidade**: Conta → Beta fechado → Os meus dados
  (inventário + exportação JSON local; com servidor ligado, exportação
  dos dados do servidor via `GET /api/me/data-export`).
- **Apagamento**: apagar feedback/telemetria, apagar todos os dados
  locais do personagem e, com servidor ligado, apagar a conta do
  servidor (palavra-passe + confirmação; anonimização de nome/e-mail/
  save/chat/sessões, registos de economia/auditoria pseudonimizados).
- **Correção/oposição**: pelo contacto acima [e-mail a definir].
- Retenção: dados locais até o jogador apagar/desinstalar; dados do
  servidor até apagamento da conta ou [prazo a definir] de inatividade.

## 7. Crianças e segurança
Beta fechado para testadores convidados. Menores de 16 anos devem usar
com conhecimento de um adulto responsável [confirmar idade mínima da
classificação final]. Nunca partilhar a palavra-passe; a equipa nunca
a pede. Chat moderado com denúncia/bloqueio/mute.

## 8. Dinheiro real
Não há compras com dinheiro real nesta versão: Prismas são moeda
virtual de jogo e a compra real está desativada (pagamentos 501 no
servidor). Nenhum dado de pagamento é recolhido. VIP/Fundador são
pré-lançamento sem venda.

## 9. Partilha e subprocessadores
Sem venda de dados, sem publicidade, sem SDKs de tracking. Se o
backend for hospedado, os subprocessadores serão os escolhidos pelo
Renan (ex.: Render para a API, Neon para Postgres) — listar aqui os
finais antes de publicar: [a preencher após deploy].

## 10. Alterações
Se este texto mudar de forma importante, a nova versão aparece no jogo
antes de qualquer nova recolha. Versão do rascunho: 0.22.0-beta.

## Termos do beta fechado (resumo no jogo)
Versão de teste para grupo pequeno de convidados; pode ter bugs e
ajustes de balanceamento; progresso local preservado entre versões
sempre que possível (exportar backup por segurança). Sem batota/forja/
assédio; contas podem ser suspensas no servidor por abuso com auditoria.
Prismas/itens do beta são virtuais, sem valor monetário. Ao enviar
feedback exportado, o testador autoriza o uso das ideias para melhorar
o jogo, sem dados pessoais nem conteúdo de terceiros.
