/**
 * API REST de tarefas (Pauta, nível 2).
 *
 * Tarefas:   GET/POST /api/tasks · POST /api/tasks/quick · POST /api/tasks/preview
 *            GET/PATCH/DELETE /api/tasks/:id (ETag + If-Match) · POST /api/tasks/:id/move
 *            DELETE /api/tasks?done=true  (limpa concluídas)
 * Projetos:  GET/POST /api/projects · PATCH/DELETE /api/projects/:id
 * Outros:    GET /api/tags · GET /api/stats · GET /api/export · POST /api/import
 *            GET /api/health · GET /api/openapi.json (sempre públicos)
 *
 * Com API_TOKEN definido, todas as outras rotas exigem "Authorization: Bearer <token>".
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpError, createHttpServer, createRouter, intParam, readJson, sendJson } from './http.js';
import { openApiSpec } from './openapi.js';
import { parseQuickAdd } from './shared/parse.js';
import { SORTS, VIEWS } from './tasks.js';

const PUBLIC = new Set(['/api/health', '/api/openapi.json']);
const digest = (s) => createHash('sha256').update(String(s)).digest();

export function createAuth(token) {
  const expected = token ? digest(token) : null;
  return (req, pathname) => {
    if (!expected || PUBLIC.has(pathname)) return;
    const header = String(req.headers.authorization ?? '');
    const m = /^Bearer\s+(.+)$/i.exec(header);
    if (!m) throw new HttpError(401, 'missing_token', 'Envie o token no cabeçalho Authorization: Bearer <token>.');
    if (!timingSafeEqual(digest(m[1].trim()), expected)) throw new HttpError(401, 'invalid_token', 'Token inválido.');
  };
}

function parseId(raw, what = 'id') {
  if (!/^\d{1,9}$/.test(String(raw))) throw new HttpError(400, 'invalid_id', `O ${what} deve ser um número inteiro.`);
  return Number(raw);
}

/** If-Match: "3" ou W/"3" → 3. Ausente → undefined. */
export function parseIfMatch(header) {
  if (header === undefined) return undefined;
  const m = /^(?:W\/)?"(\d+)"$/.exec(String(header).trim());
  if (!m) throw new HttpError(400, 'invalid_if_match', 'If-Match deve ser o ETag da tarefa, por exemplo "3".');
  return Number(m[1]);
}

const etag = (task) => `"${task.version}"`;

function listFilters(query) {
  const view = query.get('view') || 'open';
  if (!VIEWS.includes(view)) throw new HttpError(400, 'invalid_parameter', `"view" deve ser um de: ${VIEWS.join(', ')}.`, { parameter: 'view' });
  const sort = query.get('sort') || 'smart';
  if (!SORTS.includes(sort)) throw new HttpError(400, 'invalid_parameter', `"sort" deve ser um de: ${SORTS.join(', ')}.`, { parameter: 'sort' });
  const priority = query.get('priority') || '';
  if (priority && !['high', 'medium', 'low'].includes(priority)) throw new HttpError(400, 'invalid_parameter', '"priority" deve ser high, medium ou low.', { parameter: 'priority' });
  const rawProject = query.get('project');
  const project = rawProject === null || rawProject === '' ? undefined : rawProject === 'inbox' ? 'inbox' : parseId(rawProject, 'project');
  const q = (query.get('q') ?? '').trim();
  if (q.length > 100) throw new HttpError(400, 'invalid_parameter', '"q" pode ter no máximo 100 caracteres.', { parameter: 'q' });
  return { view, sort, priority, project, q, tag: (query.get('tag') ?? '').trim() };
}

export function createTasksServer({ store, apiToken = '', staticDir = null, corsOrigins = [], rateLimit, trustProxy = false, now }) {
  const auth = createAuth(apiToken);
  const guard =
    (handler) =>
    async (ctx) => {
      auth(ctx.req, ctx.url.pathname);
      return handler(ctx);
    };

  const router = createRouter()
    .get('/api/health', ({ res }) => sendJson(res, 200, { status: 'ok', today: store.today(), auth: Boolean(apiToken) }))
    .get('/api/openapi.json', ({ res }) => sendJson(res, 200, openApiSpec, { 'Cache-Control': 'public, max-age=3600' }))

    // ------------------------------------------------------------ tarefas
    .get(
      '/api/tasks',
      guard(({ res, query }) => {
        const page = intParam(query, 'page', { min: 1, max: 10_000, fallback: 1 });
        const limit = intParam(query, 'limit', { min: 1, max: 100, fallback: 50 });
        const result = store.listTasks({ ...listFilters(query), page, limit });
        sendJson(res, 200, result, { 'X-Total-Count': String(result.total) });
      }),
    )
    .post(
      '/api/tasks',
      guard(async ({ req, res }) => {
        const task = store.createTask(await readJson(req));
        sendJson(res, 201, task, { Location: `/api/tasks/${task.id}`, ETag: etag(task) });
      }),
    )
    .delete(
      '/api/tasks',
      guard(({ res, query }) => {
        if (query.get('done') !== 'true') throw new HttpError(400, 'confirmation_required', 'Para limpar as concluídas, use DELETE /api/tasks?done=true.');
        const project = query.get('project');
        const scope = project === null || project === '' ? undefined : project === 'inbox' ? 'inbox' : parseId(project, 'project');
        sendJson(res, 200, { deleted: store.clearDone(scope) });
      }),
    )
    .post(
      '/api/tasks/quick',
      guard(async ({ req, res }) => {
        const body = await readJson(req);
        const projectId = body.projectId ?? null;
        if (projectId !== null && !Number.isInteger(projectId)) throw new HttpError(422, 'validation_failed', 'Dados inválidos.', { fields: { projectId: 'projectId deve ser um número ou null.' } });
        const { task, parsed } = store.quickAdd(body.text, { projectId });
        sendJson(res, 201, { task, parsed }, { Location: `/api/tasks/${task.id}`, ETag: etag(task) });
      }),
    )
    .post(
      '/api/tasks/preview',
      guard(async ({ req, res }) => {
        const { text } = await readJson(req);
        if (typeof text !== 'string' || text.length > 300) throw new HttpError(422, 'validation_failed', 'Dados inválidos.', { fields: { text: 'Envie um texto de até 300 caracteres.' } });
        sendJson(res, 200, { today: store.today(), parsed: parseQuickAdd(text, store.today()) });
      }),
    )
    .get(
      '/api/tasks/:id',
      guard(({ req, res, params }) => {
        const task = store.getTask(parseId(params.id));
        if (!task) throw new HttpError(404, 'task_not_found', 'Tarefa não encontrada.');
        if (req.headers['if-none-match'] === etag(task)) return sendJson(res, 304, undefined, { ETag: etag(task) });
        return sendJson(res, 200, task, { ETag: etag(task) });
      }),
    )
    .patch(
      '/api/tasks/:id',
      guard(async ({ req, res, params }) => {
        const expectedVersion = parseIfMatch(req.headers['if-match']);
        const task = store.updateTask(parseId(params.id), await readJson(req), { expectedVersion });
        sendJson(res, 200, task, { ETag: etag(task) });
      }),
    )
    .delete(
      '/api/tasks/:id',
      guard(({ res, params }) => {
        if (!store.deleteTask(parseId(params.id))) throw new HttpError(404, 'task_not_found', 'Tarefa não encontrada.');
        sendJson(res, 204);
      }),
    )
    .post(
      '/api/tasks/:id/move',
      guard(async ({ req, res, params }) => {
        const { direction } = await readJson(req);
        const { task, moved } = store.moveTask(parseId(params.id), direction);
        sendJson(res, 200, { task, moved }, { ETag: etag(task) });
      }),
    )

    // ------------------------------------------------------------ projetos
    .get(
      '/api/projects',
      guard(({ res, query }) => sendJson(res, 200, { inbox: store.inboxCounts(), projects: store.listProjects({ includeArchived: query.get('archived') === 'true' }) })),
    )
    .post(
      '/api/projects',
      guard(async ({ req, res }) => {
        const project = store.createProject(await readJson(req));
        sendJson(res, 201, project, { Location: `/api/projects/${project.id}` });
      }),
    )
    .get(
      '/api/projects/:id',
      guard(({ res, params }) => {
        const project = store.getProject(parseId(params.id));
        if (!project) throw new HttpError(404, 'project_not_found', 'Projeto não encontrado.');
        sendJson(res, 200, project);
      }),
    )
    .patch('/api/projects/:id', guard(async ({ req, res, params }) => sendJson(res, 200, store.updateProject(parseId(params.id), await readJson(req)))))
    .delete(
      '/api/projects/:id',
      guard(({ res, params, query }) => {
        const mode = query.get('tasks') || 'inbox';
        if (!['inbox', 'delete'].includes(mode)) throw new HttpError(400, 'invalid_parameter', '"tasks" deve ser inbox (padrão) ou delete.', { parameter: 'tasks' });
        sendJson(res, 200, store.deleteProject(parseId(params.id), { deleteTasks: mode === 'delete' }));
      }),
    )

    // ------------------------------------------------------------ outros
    .get('/api/tags', guard(({ res }) => sendJson(res, 200, { tags: store.tags() })))
    .get('/api/stats', guard(({ res }) => sendJson(res, 200, store.stats())))
    .get(
      '/api/export',
      guard(({ res }) => {
        const data = store.exportAll();
        sendJson(res, 200, data, { 'Content-Disposition': `attachment; filename="pauta-${data.exportedAt.slice(0, 10)}.json"` });
      }),
    )
    .post(
      '/api/import',
      guard(async ({ req, res, query }) => {
        const projectId = query.get('projectId') ? parseId(query.get('projectId'), 'projectId') : null;
        sendJson(res, 200, store.importData(await readJson(req, { limit: 2 * 1024 * 1024 }), { projectId }));
      }),
    );

  return createHttpServer({ router, staticDir, corsOrigins, rateLimit, trustProxy, now });
}
