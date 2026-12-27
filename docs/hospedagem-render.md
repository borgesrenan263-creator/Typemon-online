# Hospedar o Typemon Online grátis no Render

Guia passo a passo para pôr o backend do Typemon Online (servidor **Galático**)
online sem gastar dinheiro, usando:

- **Render Free** — corre o servidor Node.js (`server/`), com HTTPS incluído.
- **Neon Free** — banco de dados Postgres persistente, onde ficam contas,
  personagens, inventário, carteira, supremos, leilões, VIP/Fundador e, desde
  a 0.21.0, presença, chat moderado, PvP, trocas e Market entre jogadores.

> **Porquê dois serviços?** No plano grátis do Render o disco é temporário
> (filesystem efémero): tudo o que o servidor guardar em ficheiros locais —
> incluindo um banco SQLite — **é apagado** a cada restart ou deploy. E o
> Postgres grátis do próprio Render **expira ao fim de 30 dias**. Por isso os
> dados vivem num Postgres externo persistente (Neon), ligado ao Render pela
> variável `DATABASE_URL`. O servidor já está preparado: com `DATABASE_URL`
> usa Postgres; sem ela, usa SQLite local (só para desenvolvimento).

**Limites honestos do grátis (lê antes de começar):**

- O serviço **dorme após ~15 minutos** sem pedidos. O primeiro jogador a
  seguir espera **~1 minuto** até o servidor acordar (cold start) — o login
  pode parecer "pendurado" nesse primeiro pedido. Não é online instantâneo.
- **750 horas/mês** de serviço grátis no Render (chega para um servidor
  sempre acordado em meses normais, mas dormir ajuda a poupar).
- Sem disco persistente no Render: nada de ficheiros locais (os dados estão
  no Neon, por isso não se perdem).
- Neon Free tem cotas próprias (armazenamento limitado (confirmar a cota atual do plano) e horas de computação
  mensais; o banco também "adormece" e acorda em segundos). Para o início do
  jogo chega; se crescer, é aí que um plano pago entraria.
- Pagamentos continuam **desativados** (VIP/Fundador em pré-lançamento): este
  guia não ativa Pix, checkout nem qualquer cobrança.

Nenhum passo deste guia gasta dinheiro nem pede cartão nos planos grátis
descritos. Se algum ecrã pedir cartão, para e confirma que escolheste o
plano **Free**.

---

## Passo 1 — Criar o banco Postgres grátis (Neon)

1. Vai a **neon.tech** e cria conta grátis (pode ser com GitHub/Google).
2. Cria um projeto novo (ex.: nome `typemon-online`). Região: escolhe uma na
   Europa (ex.: Frankfurt) para ficar perto de Portugal.
3. No painel do projeto, procura **Connection string** / **Connect**.
4. Copia a connection string completa. Tem este aspeto (exemplo fictício):

   ```
   postgresql://utilizador:senha@ep-xxxx.eu-central-1.aws.neon.tech/neondb?sslmode=require
   ```

5. Guarda-a num sítio seguro (gestor de senhas). **Nunca** a coles no código,
   no GitHub, em prints públicos ou no cliente do jogo — quem tiver esta
   string tem acesso total ao banco.

> Alternativa: o Postgres do próprio Render (New → Postgres, plano Free)
> funciona com o mesmo `DATABASE_URL`, mas **expira em 30 dias** e os dados
> são apagados se não fizeres upgrade. Serve para testar, não para lançar.

## Passo 2 — Pôr o código no GitHub

O Render faz deploy a partir de um repositório Git. O repositório privado
**`borgesrenan263-creator/typemon-online`** já foi criado por Renan (vazio,
sem branch `main` ainda). O push inicial deve conter **só a pasta limpa de
deploy do backend** preparada em `deploy/typemon-online-repo/`:

- `render.yaml` na **raiz** do repositório (Blueprint, `rootDir: server`);
- `server/` com `package.json`, `package-lock.json`, `src/`, `test/`,
  `README.md` e `.env.example` (sem valores reais);
- `docs/hospedagem-render.md` (este guia) e `.gitignore`.

Nunca subir: `.env`, bancos `.db` locais, `server/data/`, `node_modules`,
chaves/keystores, o projeto Godot inteiro nem builds/APK. O `.gitignore`
incluído já exclui segredos, bancos locais e dependências. Branch: `main`.

## Passo 3 — Criar o serviço no Render (Blueprint)

1. Vai a **render.com** e cria conta grátis (pode ser com GitHub — facilita
   ligar o repositório).
2. No painel: **New → Blueprint**.
3. Liga a conta GitHub e escolhe o repositório do Typemon.
4. O Render lê o `render.yaml` da raiz e propõe criar o Web Service
   `typemon-online-server` (plano **Free**, Node, `rootDir: server`,
   healthcheck `/health`). Confirma que o plano diz **Free**.
5. O Render vai pedir as variáveis marcadas como secretas:
   - **`DATABASE_URL`** — cola a connection string do Neon (Passo 1).
   - **`ALLOWED_ORIGINS`** — opcional; podes deixar vazio (a app móvel não
     precisa). Se um dia houver versão web, lista aqui as origens dela,
     separadas por vírgulas.
   - `ADMIN_TOKEN` é **gerado automaticamente** pelo Render. Depois do
     deploy, copia-o do painel (Environment) e guarda-o: é a chave dos
     endpoints de administração. Não o partilhes nem o ponhas no jogo.
6. Clica **Apply / Deploy** e espera o build terminar (instala dependências
   com `npm ci` e arranca com `npm start`). A primeira vez demora uns
   minutos.

> Sem Blueprint também dá: **New → Web Service**, escolhe o repositório,
> Runtime **Node**, Root Directory `server`, Build Command
> `npm ci --omit=dev`, Start Command `npm start`, plano **Free**, e define
> manualmente as variáveis `NODE_ENV=production`, `DATABASE_URL`,
> `ADMIN_TOKEN` (valor longo aleatório) e `TYPEMON_SERVER_NAME=Galático`.
> O Blueprint faz isto tudo sozinho — preferido.

## Passo 4 — Testar se está vivo

1. No painel do Render, copia o URL público do serviço. Tem este aspeto:
   `https://typemon-online-server.onrender.com` (o nome pode variar).
2. Abre no navegador: `https://<o-teu-servico>.onrender.com/health`
3. Deve responder JSON parecido com:

   ```json
   {"status":"ok","version":"0.21.0","server_id":"galatico","server_name":"Galático","database":"postgres", ...}
   ```

   `"database":"postgres"` confirma que está ligado ao Neon. Se o serviço
   estava a dormir, esta primeira abertura pode demorar ~1 minuto — é o
   cold start normal do plano grátis.
4. Testa também `https://<o-teu-servico>.onrender.com/api/servers` — deve
   listar o **Galático** e os planetas "em breve" (Mercúrio…Netuno).

Se `/health` der erro 503 ou o deploy falhar, vê os **Logs** no painel do
Render. Causas típicas: `DATABASE_URL` mal colada (falta o
`?sslmode=require` ou ficou um espaço), ou variável em falta. Os logs nunca
mostram a `DATABASE_URL` nem senhas — só o tipo de banco.

## Passo 5 — Ligar o jogo ao servidor

1. Abre o Typemon Online.
2. Toca em **Servidor (opcional)** no ecrã de login/cadastro e, no campo que abre,, cola o URL completo com
   HTTPS, sem barra no fim:

   ```
   https://<o-teu-servico>.onrender.com
   ```

3. Cria conta / faz login e cria um personagem no **Galático**. Fecha e
   reabre o jogo: a conta e o personagem têm de continuar lá (estão no
   Neon, não no telemóvel nem no disco do Render).
4. Testa o online no jogo: Menu → Social → **Online Galático** deve mostrar
   "● online" com latência, a tua presença, chat, PvP, trocas e Market.
   Na primeira vez, usa **Importar save local** (uma vez, com tetos) se
   quiseres trazer o progresso deste aparelho. Sem URL colada, o jogo fica
   em modo local honesto — nunca mostra jogadores fictícios.
5. Avisa os jogadores do cold start: se ninguém jogar durante ~15 minutos,
   o primeiro login pode demorar ~1 minuto. Tentar outra vez também ajuda
   (o segundo pedido já encontra o servidor acordado).

## Atualizar o servidor

- Cada `git push` para o ramo ligado faz **deploy automático** no Render.
  As migrações do banco são idempotentes (`CREATE TABLE IF NOT EXISTS`):
  arrancar uma versão nova cria tabelas novas sem apagar dados.
- Para forçar: painel do Render → serviço → **Manual Deploy**.
- Variáveis de ambiente mudam-se em **Environment**; guardar faz redeploy.

## Backup dos dados

- Os dados vivem no Neon: usa as opções de backup/restore do painel do Neon
  dentro das cotas do plano grátis, e/ou exporta de vez em quando com
  `pg_dump` usando a connection string (guarda o ficheiro em sítio seguro —
  contém e-mails e hashes de senha).
- Antes de qualquer mudança grande, faz um export. O Render Free não guarda
  nada por ti.

## Voltar ao modo local (desenvolvimento)

No teu computador, sem `DATABASE_URL`, o servidor usa SQLite local:

```sh
cd server
npm install   # só na primeira vez
npm start     # http://127.0.0.1:8787, banco em server/data/typemon.db
```

No jogo, aponta o campo Servidor para `http://127.0.0.1:8787` (ou o IP do PC
na rede local, com `HOST=0.0.0.0`). Contas locais e contas online são bancos
separados — não se misturam.

> Nunca definas `TYPEMON_ALLOW_SQLITE=1` no Render: essa variável existe só
> para simular produção localmente. No Render, sem `DATABASE_URL` o servidor
> recusa arrancar de propósito, para nunca perder dados em silêncio.

## Problemas comuns

| Sintoma | Causa provável / solução |
| --- | --- |
| Primeiro login demora ~1 min | Cold start: serviço dormiu após 15 min. Normal no free. |
| Deploy falha: "DATABASE_URL em falta" | Variável não definida no Render (Environment). Cola a string do Neon. |
| `/health` 503 | Banco inacessível: confirma a connection string e `?sslmode=require`; vê os Logs. |
| Dados "desaparecem" | Estavas em SQLite local ou no Postgres Free do Render expirado (30 dias). Usa Neon. |
| Login falha só no telemóvel | URL no campo Servidor sem `https://` ou com barra/espaço a mais. |
| Build falha no `npm ci` | `server/package-lock.json` não foi commitado. Commita e faz push. |
