'use strict';

const { loadConfig } = require('./config');
const { createApp, VERSION } = require('./app');
const { redactSecrets } = require('./db');

// Logs estruturados (JSON, uma linha por evento) sem segredos: nunca
// DATABASE_URL, senhas ou tokens — só método/caminho/status/duração e
// metadados de arranque seguros (host, porta, tipo de banco).
function log(level, message) {
  console.log(JSON.stringify({
    ts: new Date().toISOString(),
    level,
    service: 'typemon-server',
    message: redactSecrets(message),
  }));
}

let config;
try {
  config = loadConfig({
    logger: (line) => log(line.startsWith('error ') ? 'error' : 'info', line),
  });
} catch (err) {
  log('error', `Configuração inválida: ${err.message}`);
  process.exit(1);
}

const app = createApp(config);

app.listen().then((address) => {
  log('info', `Typemon Online backend ${VERSION} (${config.nodeEnv}) em http://${address.address}:${address.port}`);
  log('info', config.databaseUrl
    ? 'Banco: Postgres via DATABASE_URL (persistente)'
    : `Banco: SQLite local em ${config.databasePath}${config.isProduction ? ' (ATENÇÃO: efémero em produção)' : ''}`);
  log('info', `Servidor: ${config.serverName} (${config.serverId}); healthcheck: GET /health`);
  log('info', `Admin: ${config.adminToken ? 'ativado (token definido)' : 'desativado (defina ADMIN_TOKEN para ativar)'}`);
}).catch((err) => {
  log('error', `Falha ao arrancar: ${err.message}`);
  process.exit(1);
});

// Encerramento gracioso (Render envia SIGTERM em deploy/restart/sleep):
// para de aceitar pedidos, fecha ligações e o pool do banco.
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('info', `${signal}: a encerrar...`);
  app.close().then(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
