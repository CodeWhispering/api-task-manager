// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createClient } from '../src/lib/client.js';
import { describeParsed, dueLabel, longToday, parseTagInput } from '../src/lib/format.js';
import { spawnTestServer } from './helpers/spawn-server.js';

const TOKEN = 'token-de-teste-com-24-caracteres';
const nodeFetch = globalThis.fetch;
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
let server;
let base;

const direct = async (method, p, body) => {
  const res = await nodeFetch(base + p, { method, headers: { Authorization: `Bearer ${TOKEN}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return res.status === 204 ? null : res.json();
};

describe('formatação', () => {
  it('prazos relativos, data longa e descrição do cadastro rápido', () => {
    expect(dueLabel('2026-12-03', '2026-12-03')).toBe('Hoje');
    expect(dueLabel('2026-12-04', '2026-12-03')).toBe('Amanhã');
    expect(dueLabel('2026-12-02', '2026-12-03')).toBe('Atrasada desde ontem');
    expect(dueLabel('2026-11-28', '2026-12-03')).toBe('Atrasada há 5 dias');
    expect(dueLabel('2026-12-07', '2026-12-03')).toBe('seg, 07/12');
    expect(dueLabel('2026-12-20', '2026-12-03')).toBe('20/12');
    expect(dueLabel('2027-01-20', '2026-12-03')).toBe('20/01/2027');
    expect(longToday('2026-12-03')).toBe('Quinta-feira, 3 de dezembro');
    expect(describeParsed({ title: 'Pagar', due: '2026-12-04', priority: 'high', tags: ['casa'] }, '2026-12-03')).toBe('“Pagar” · prazo amanhã (04/12/2026) · prioridade alta · #casa');
    expect(parseTagInput('a, b ,,c')).toEqual(['a', 'b', 'c']);
  });

  it('o cliente registra cada requisição e traduz erros', async () => {
    const logs = [];
    const client = createClient({ fetchImpl: async () => new Response('{"error":{"code":"x","message":"Falhou"}}', { status: 422 }), onLog: (e) => logs.push(e) });
    await expect(client.request('GET', '/api/x')).rejects.toMatchObject({ status: 422, message: 'Falhou' });
    expect(logs[0]).toMatchObject({ method: 'GET', path: '/api/x', status: 422 });
  });
});

describe('console', () => {
  beforeAll(async () => {
    server = await spawnTestServer(path.resolve(__dirname, 'helpers/test-server.mjs'), { API_TOKEN: TOKEN, NOW: '2026-12-03T13:00:00Z' });
    base = server.base;
    await direct('POST', '/api/tasks', { title: 'Tarefa atrasada', due: '2026-12-01', priority: 'high' });
    globalThis.fetch = (p, init) => nodeFetch(base + p, init);
    document.documentElement.innerHTML = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
    await import('../src/main.js');
    // O servidor exige token: a interface pede.
    await vi.waitFor(() => expect($('#token-dialog').hasAttribute('open')).toBe(true));
    $('#token-input').value = TOKEN;
    $('#token-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect($('#app').dataset.state).toBe('ready'), { timeout: 4000 });
  });
  afterAll(() => server?.stop());

  it('abre em "Hoje" com a atrasada e registra as requisições', () => {
    expect(sessionStorage.getItem('pauta-api:token')).toBe(TOKEN);
    expect($('#title').textContent).toBe('Hoje');
    expect($('#subtitle').textContent).toBe('Quinta-feira, 3 de dezembro · 1 tarefa');
    expect($('.task .due').textContent).toBe('Atrasada há 2 dias');
    expect($('[data-count="overdue"]').textContent).toBe('1');
    expect($$('#log .log__item').some((li) => li.textContent.includes('401'))).toBe(true);
    expect($('#log .log__item').textContent).toMatch(/^GET\/api\/tasks\?view=today&limit=100200\d+ ms$/);
  });

  it('cadastro rápido com pré-visualização', async () => {
    $('#quick-input').value = 'Pagar internet amanhã !alta #casa';
    $('#quick-input').dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect($('#quick-preview').textContent).toBe('Vai criar: “Pagar internet” · prazo amanhã (04/12/2026) · prioridade alta · #casa'));
    $('#quick-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect($('#quick-input').value).toBe(''));
    $('[data-view="upcoming"]').click();
    await vi.waitFor(() => expect($$('.task__title').map((t) => t.textContent)).toEqual(['Pagar internet']));
    $('#quick-input').value = '#so-etiqueta';
    $('#quick-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect($('#quick-error').textContent).toMatch(/Faltou o que fazer/));
  });

  it('cria projeto e adiciona tarefa nele', async () => {
    $('#project-name').value = 'Portfólio';
    $('#project-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect($('#title').textContent).toBe('Portfólio'));
    $('#quick-input').value = 'Gravar vídeo do lote #youtube';
    $('#quick-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect($$('.task__title').map((t) => t.textContent)).toEqual(['Gravar vídeo do lote']));
    expect($('.project[aria-current] .count').textContent).toBe('1');
    $('#project-name').value = 'portfolio';
    $('#project-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect($('#project-error').textContent).toBe('Já existe um projeto com esse nome.'));
  });

  it('edita no painel e trata conflito de versão (412)', async () => {
    $('.task__body').click();
    await vi.waitFor(() => expect($('#detail').hidden).toBe(false));
    expect($('#e-title').value).toBe('Gravar vídeo do lote');
    const id = Number($('.task').dataset.id);
    // Outra "pessoa" altera a tarefa direto pela API:
    await direct('PATCH', `/api/tasks/${id}`, { notes: 'mudado por fora' });
    $('#e-priority').value = 'high';
    $('#edit-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect($('#conflict').hidden).toBe(false));
    expect($('#conflict').textContent).toContain('versão 2');
    $('#edit-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect($('#e-meta').textContent).toContain('versão 3'));
    expect((await direct('GET', `/api/tasks/${id}`)).priority).toBe('high');
    $('#e-title').value = '';
    $('#edit-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect($('#edit-form [data-for="title"]').textContent).toBe('Escreva o que precisa ser feito.'));
  });

  it('conclui pela caixa de seleção e limpa concluídas', async () => {
    const check = $('.task input[type="checkbox"]');
    check.checked = true;
    check.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect($('#empty').hidden).toBe(false));
    $('[data-view="done"]').click();
    await vi.waitFor(() => expect($$('.task.is-done')).toHaveLength(1));
    expect($('.bar:last-child .bar__value').textContent).toBe('1');
    $('#clear-done').click();
    await vi.waitFor(() => expect($('#notice').textContent).toBe('1 tarefa concluída removida.'));
  });

  it('busca', async () => {
    $('[data-view="open"]').click();
    $('#search').value = 'INTERNET';
    $('#search').dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect($('#subtitle').textContent).toContain('1 tarefa para “INTERNET”'));
  });
});
