/**
 * Sobe a API real com banco em memória para os testes de interface (jsdom).
 * Roda em processo separado porque o ambiente jsdom não carrega node:sqlite.
 * NOW (opcional) fixa a data; escreve a porta na saída padrão.
 */
process.emitWarning = () => {};
const { createTaskStore } = await import('../../server/tasks.js');
const { createTasksServer } = await import('../../server/app.js');

const now = process.env.NOW ? () => new Date(process.env.NOW) : undefined;
const store = createTaskStore(':memory:', { now });
const server = createTasksServer({ store, apiToken: process.env.API_TOKEN ?? '', rateLimit: { limit: 10_000, windowMs: 60_000 } });
server.listen(Number(process.env.PORT ?? 0), '127.0.0.1', () => console.log(`PORT=${server.address().port}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
