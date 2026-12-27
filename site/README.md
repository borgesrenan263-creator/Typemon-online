# Página oficial do Typemon Online (0.29.0)

Landing estática pronta para hospedar (sem build, sem dependências):
`index.html` + `privacidade.html` + `termos.html` + `styles.css` +
`app.js` + `config.js` + `assets/` (capa/ícone/capturas originais).

## Ligar depois do deploy (Renan)

1. Publicar esta pasta num alojamento estático HTTPS (ex.: Render Static
   Site pelo `render.yaml`, ou o alojamento da build web).
2. Em `config.js`, preencher só o que existir de verdade:
   - `gameUrl` — endereço da versão web jogável;
   - `apiUrl` — URL pública do backend Galático (liga o estado ao vivo);
   - `topidleGameId` — id depois do cadastro no TopIdle;
   - `apkUrl` — link do APK, se publicado.
   Vazio = botão desativado com explicação. **Nunca segredos aqui.**
3. SEO/social: em `index.html`, trocar `og:image`/`twitter:image` para
   URL absoluto e acrescentar `og:url` + `canonical` do domínio oficial;
   criar `sitemap.xml` absoluto e referenciá-lo no `robots.txt`.
4. Verificação de domínio do TopIdle: seguir o método do painel
   (DNS/meta/e-mail do domínio) — a meta pode entrar no `<head>` do
   `index.html` quando o painel a fornecer.
5. Headers: `_headers` cobre Netlify/Cloudflare Pages; no Render,
   configurar os mesmos headers no painel/Blueprint se disponível.

## Validar localmente

```sh
python3 tools/check_site.py          # links/assets/meta/config
python3 -m http.server 8060 --directory site
# abrir http://127.0.0.1:8060
```

Sem rastreio, sem cookies, sem dinheiro real. Prismas são virtuais.
