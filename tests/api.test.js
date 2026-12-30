import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTasksServer, parseIfMatch } from '../server/app.js';
import { createTaskStore } from '../server/tasks.js';

const TOKEN = 'token-de-teste-com-24-caracteres';
const store = createTaskStore(':memory:', { now: () => new Date('2026-12-03T13:00:00Z') });
const server = createTasksServer({ store, apiToken: TOKEN, rateLimit: { limit: 10_000, windowMs: 60_000 } });
let base;

async function call(method, path, { body, token = TOKEN, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : await res.text() };
}

beforeAll(() => new Promise((r) => server.listen(0, '127.0.0.1', () => r((base = `http://127.0.0.1:${server.address().port}`)))));
afterAll(() => new Promise((r) => server.close(r)));

describe('autenticação', () => {
  it('health e openapi são públicos; o resto exige o token', async () => {
    expect((await call('GET', '/api/health', { token: '' })).body).toEqual({ status: 'ok', today: '2026-12-03', auth: true });
    expect((await call('GET', '/api/openapi.json', { token: '' })).body.openapi).toBe('3.1.0');
    expect((await call('GET', '/api/tasks', { token: '' })).body.error.code).toBe('missing_token');
    expect((await call('GET', '/api/tasks', { token: 'errado' })).body.error.code).toBe('invalid_token');
    expect((await call('GET', '/api/tasks')).status).toBe(200);
  });
});

describe('tarefas', () => {
  it('cria com 201, Location e ETag; valida com 422', async () => {
    const r = await call('POST', '/api/tasks', { body: { title: 'Escrever README', due: '2026-12-04', tags: ['Portfolio'] } });
    expect(r.status).toBe(201);
    expect(r.headers.get('location')).toBe(`/api/tasks/${r.body.id}`);
    expect(r.headers.get('etag')).toBe('"1"');
    const bad = await call('POST', '/api/tasks', { body: { title: '', priority: 'x' } });
    expect(bad.status).toBe(422);
    expect(Object.keys(bad.body.error.details.fields)).toEqual(['title', 'priority']);
  });

  it('cadastro rápido e pré-visualização', async () => {
    const preview = await call('POST', '/api/tasks/preview', { body: { text: 'Ligar para o banco sexta !1 #financas' } });
    expect(preview.body).toEqual({ today: '2026-12-03', parsed: { title: 'Ligar para o banco', due: '2026-12-04', priority: 'high', tags: ['financas'] } });
    const quick = await call('POST', '/api/tasks/quick', { body: { text: 'Ligar para o banco sexta !1 #financas' } });
    expect(quick.status).toBe(201);
    expect(quick.body.task).toMatchObject({ title: 'Ligar para o banco', priority: 'high' });
    expect((await call('POST', '/api/tasks/quick', { body: { text: '#só-etiqueta' } })).status).toBe(422);
    expect((await call('POST', '/api/tasks/quick', { body: { text: 'x', projectId: 'a' } })).status).toBe(422);
  });

  it('ETag, If-None-Match (304) e If-Match (412)', async () => {
    const id = (await call('POST', '/api/tasks', { body: { title: 'Concorrência' } })).body.id;
    const first = await call('GET', `/api/tasks/${id}`);
    expect(first.headers.get('etag')).toBe('"1"');
    expect((await call('GET', `/api/tasks/${id}`, { headers: { 'If-None-Match': '"1"' } })).status).toBe(304);
    const ok = await call('PATCH', `/api/tasks/${id}`, { body: { priority: 'high' }, headers: { 'If-Match': '"1"' } });
    expect(ok.headers.get('etag')).toBe('"2"');
    const stale = await call('PATCH', `/api/tasks/${id}`, { body: { priority: 'low' }, headers: { 'If-Match': '"1"' } });
    expect(stale.status).toBe(412);
    expect(stale.body.error.details.current.priority).toBe('high');
    expect((await call('PATCH', `/api/tasks/${id}`, { body: { done: true }, headers: { 'If-Match': 'qualquer' } })).status).toBe(400);
    expect((await call('PATCH', `/api/tasks/${id}`, { body: { done: true } })).body.done).toBe(true);
    expect(parseIfMatch('W/"7"')).toBe(7);
    expect(parseIfMatch(undefined)).toBeUndefined();
  });

  it('lista com filtros, paginação e X-Total-Count; valida parâmetros', async () => {
    const r = await call('GET', '/api/tasks?view=all&limit=2');
    expect(r.body).toMatchObject({ page: 1, limit: 2, today: '2026-12-03' });
    expect(r.headers.get('x-total-count')).toBe(String(r.body.total));
    expect((await call('GET', '/api/tasks?q=README')).body.total).toBe(1);
    for (const q of ['view=ontem', 'sort=x', 'priority=urgente', 'project=abc', 'limit=1000']) {
      expect((await call('GET', `/api/tasks?${q}`)).status, q).toBe(400);
    }
  });

  it('move, apaga e limpa concluídas com confirmação', async () => {
    const a = (await call('POST', '/api/tasks', { body: { title: 'Primeira' } })).body;
    const b = (await call('POST', '/api/tasks', { body: { title: 'Segunda' } })).body;
    expect((await call('POST', `/api/tasks/${b.id}/move`, { body: { direction: 'up' } })).body.moved).toBe(true);
    expect((await call('GET', `/api/tasks/${a.id}`)).body.position).toBe(b.position);
    expect((await call('DELETE', `/api/tasks/${a.id}`)).status).toBe(204);
    expect((await call('DELETE', `/api/tasks/${a.id}`)).status).toBe(404);
    expect((await call('DELETE', '/api/tasks')).body.error.code).toBe('confirmation_required');
    expect((await call('DELETE', '/api/tasks?done=true')).body.deleted).toBeGreaterThan(0);
  });
});

describe('projetos e utilitários', () => {
  it('CRUD de projetos com 409 e remoção movendo tarefas', async () => {
    const p = await call('POST', '/api/projects', { body: { name: 'Faculdade', color: 'violet' } });
    expect(p.status).toBe(201);
    expect((await call('POST', '/api/projects', { body: { name: 'faculdade' } })).status).toBe(409);
    await call('POST', '/api/tasks', { body: { title: 'Trabalho de redes', projectId: p.body.id } });
    expect((await call('POST', '/api/tasks', { body: { title: 'x', projectId: 999 } })).body.error.details.fields.projectId).toBe('Projeto 999 não existe.');
    const list = (await call('GET', '/api/projects')).body;
    expect(list.projects[0]).toMatchObject({ name: 'Faculdade', counts: { open: 1 } });
    expect(list.inbox.open).toBeGreaterThan(0);
    expect((await call('PATCH', `/api/projects/${p.body.id}`, { body: { color: 'blue' } })).body.color).toBe('blue');
    expect((await call('DELETE', `/api/projects/${p.body.id}?tasks=nada`)).status).toBe(400);
    expect((await call('DELETE', `/api/projects/${p.body.id}`)).body).toEqual({ moved: 1, deleted: 0 });
    expect((await call('GET', `/api/projects/${p.body.id}`)).status).toBe(404);
  });

  it('etiquetas, estatísticas, exportação e importação', async () => {
    expect((await call('GET', '/api/tags')).body.tags.map((t) => t.tag)).toContain('portfolio');
    expect((await call('GET', '/api/stats')).body.views.all).toBeGreaterThan(0);
    const exp = await call('GET', '/api/export');
    expect(exp.headers.get('content-disposition')).toBe('attachment; filename="pauta-2026-12-03.json"');
    const imp = await call('POST', '/api/import', { body: { format: 'pauta-tarefas', version: 1, tasks: [{ id: 'x', title: 'Importada' }] } });
    expect(imp.body).toEqual({ imported: 1, skipped: 0, projectsCreated: 0 });
    expect((await call('POST', '/api/import', { body: { format: 'nada', tasks: [] } })).status).toBe(422);
  });

  it('sem API_TOKEN a API fica aberta', async () => {
    const s = createTasksServer({ store: createTaskStore(':memory:') });
    const b = await new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
    expect((await fetch(`${b}/api/tasks`)).status).toBe(200);
    await new Promise((r) => s.close(r));
  });
});
