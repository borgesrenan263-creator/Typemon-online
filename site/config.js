// Configuração pública da página oficial do Typemon Online (0.28.0).
// Backend oficial LIVE desde 2026-12-27 (Render+Neon). Restante: preencher
// SÓ depois do deploy/cadastro reais do Renan. Vazio = botão
// desativado com explicação honesta; nenhum URL é inventado.
// Nunca colocar segredos aqui (DATABASE_URL, ADMIN_TOKEN, webhook): isto
// é código público servido ao navegador.
window.TYPEMON_CONFIG = {
  // Endereço da versão web jogável (ex.: a página do jogo no alojamento).
  gameUrl: "",
  // URL pública do backend Galático (Render), sem barra final.
  apiUrl: "https://typemon-online-server.onrender.com",
  // Id do jogo no TopIdle, depois do cadastro (ex.: "typemon-online-a1b2c3").
  topidleGameId: "",
  // Link do APK Android, se/quando for publicado pelo Renan.
  apkUrl: "",
};
