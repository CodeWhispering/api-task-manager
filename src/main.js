import '@fontsource/bricolage-grotesque/latin-400';
import '@fontsource/bricolage-grotesque/latin-500';
import '@fontsource/bricolage-grotesque/latin-700';
import '@fontsource/ibm-plex-mono/latin-400';
import './style.css';

import { ApiError, createClient } from './lib/client.js';
import { PRIORITY_LABEL, VIEW_TITLES, describeParsed, dueLabel, longToday, parseTagInput } from './lib/format.js';

const $ = (s) => document.querySelector(s);
const TOKEN_KEY = 'pauta-api:token';

const state = {
  view: 'today',
  project: undefined, // undefined = todos, 'inbox' ou id
  q: '',
  today: '',
  projects: [],
  inbox: { open: 0 },
  tasks: [],
  selected: null, // { task, etag }
  token: sessionStorage.getItem(TOKEN_KEY) ?? '',
};

const log = [];
const client = createClient({
  getToken: () => state.token,
  onLog: (entry) => {
    log.unshift({ ...entry, at: new Date() });
    log.length = Math.min(log.length, 12);
    renderLog();
  },
});

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function notice(message) {
  $('#notice').textContent = message ?? '';
  $('#notice').hidden = !message;
}

/** Requisição que pede o token quando a API responde 401. */
async function api(method, path, options) {
  try {
    return await client.request(method, path, options);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await askToken(error.code === 'invalid_token' && state.token ? 'Token inválido.' : '');
      return client.request(method, path, options);
    }
    throw error;
  }
}

// Várias requisições podem receber 401 ao mesmo tempo: todas esperam o mesmo pedido de token.
let tokenRequest = null;
function askToken(message) {
  if (tokenRequest) return tokenRequest;
  const dialog = $('#token-dialog');
  $('#token-error').textContent = message;
  $('#token-input').value = '';
  tokenRequest = new Promise((resolve) => {
    $('#token-form').onsubmit = () => {
      state.token = $('#token-input').value.trim();
      sessionStorage.setItem(TOKEN_KEY, state.token);
      dialog.removeAttribute('open');
      tokenRequest = null;
      resolve();
    };
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
  });
  return tokenRequest;
}

// ---------------------------------------------------------------- registro

function renderLog() {
  $('#log').replaceChildren(
    ...log.map((e) => {
      const li = el('li', `log__item log__item--${e.status >= 400 || e.status === 0 ? 'err' : 'ok'}`);
      li.append(el('span', 'log__method', e.method), el('span', 'log__path', e.path), el('span', 'log__status', e.status ? String(e.status) : 'erro'), el('span', 'log__ms', `${e.ms} ms`));
      return li;
    }),
  );
}

// ---------------------------------------------------------------- barra lateral

function projectName(id) {
  if (id === null) return 'Caixa de entrada';
  return state.projects.find((p) => p.id === id)?.name ?? `Projeto ${id}`;
}

function renderSidebar(stats) {
  for (const node of document.querySelectorAll('[data-count]')) {
    const n = stats.views[node.dataset.count];
    node.textContent = n ? String(n) : '';
  }
  for (const b of document.querySelectorAll('[data-view]')) {
    b.toggleAttribute('aria-current', state.project === undefined && b.dataset.view === state.view);
  }
  const item = (key, label, color, count) => {
    const b = el('button', 'project');
    b.type = 'button';
    b.dataset.project = String(key);
    b.append(el('span', `dot dot--${color}`), el('span', 'project__name', label), el('span', 'count', count ? String(count) : ''));
    if (String(state.project) === String(key)) b.setAttribute('aria-current', 'true');
    b.addEventListener('click', () => selectProject(key));
    return b;
  };
  $('#projects').replaceChildren(item('inbox', 'Caixa de entrada', 'inbox', state.inbox.open), ...state.projects.map((p) => item(p.id, p.name, p.color, p.counts.open)));

  // Barras de concluídas por dia (uma série, rótulos diretos).
  const days = stats.completedLast7Days;
  const max = Math.max(1, ...days.map((d) => d.completed));
  $('#bars').setAttribute('aria-label', days.map((d) => `${d.date.slice(8)}/${d.date.slice(5, 7)}: ${d.completed}`).join(', '));
  $('#bars').replaceChildren(
    ...days.map((d) => {
      const col = el('div', 'bar');
      const fill = el('span', 'bar__fill');
      fill.style.height = `${(d.completed / max) * 100}%`;
      col.title = `${d.date.split('-').reverse().join('/')}: ${d.completed} concluída(s)`;
      col.append(el('span', 'bar__value', d.completed ? String(d.completed) : ''), fill, el('span', 'bar__day', d.date.slice(8)));
      return col;
    }),
  );
}

async function refreshSidebar() {
  const [{ data: stats }, { data: projects }] = await Promise.all([api('GET', '/api/stats'), api('GET', '/api/projects')]);
  state.today = stats.today;
  state.projects = projects.projects;
  state.inbox = projects.inbox;
  renderSidebar(stats);
  fillProjectSelect();
}

function selectProject(key) {
  state.project = key;
  state.view = 'open';
  loadTasks();
  refreshSidebar();
}

for (const b of document.querySelectorAll('[data-view]')) {
  b.addEventListener('click', () => {
    state.view = b.dataset.view;
    state.project = undefined;
    loadTasks();
    refreshSidebar();
  });
}

$('#project-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = $('#project-name').value.trim();
  if (!name) return;
  try {
    const { data } = await api('POST', '/api/projects', { body: { name, color: ['teal', 'violet', 'orange', 'blue', 'pink', 'green'][state.projects.length % 6] } });
    $('#project-name').value = '';
    $('#project-error').textContent = '';
    await refreshSidebar();
    selectProject(data.id);
  } catch (error) {
    $('#project-error').textContent = error.details?.fields?.name ?? error.message;
  }
});

// ---------------------------------------------------------------- lista

function heading() {
  if (state.project === undefined) return VIEW_TITLES[state.view];
  return state.project === 'inbox' ? 'Caixa de entrada' : projectName(state.project);
}

function taskItem(t) {
  const li = el('li', `task priority--${t.priority}${t.done ? ' is-done' : ''}${t.overdue ? ' is-overdue' : ''}`);
  li.dataset.id = String(t.id);
  const check = el('input');
  check.type = 'checkbox';
  check.checked = t.done;
  check.setAttribute('aria-label', `${t.done ? 'Reabrir' : 'Concluir'} “${t.title}”`);
  check.addEventListener('change', () => toggleDone(t, check.checked));

  const body = el('button', 'task__body');
  body.type = 'button';
  body.append(el('span', 'task__title', t.title));
  const meta = el('span', 'task__meta');
  if (t.due) meta.append(el('span', `due${t.overdue ? ' due--late' : ''}`, dueLabel(t.due, state.today)));
  meta.append(el('span', `prio prio--${t.priority}`, PRIORITY_LABEL[t.priority]));
  if (state.project === undefined) meta.append(el('span', 'task__project', projectName(t.projectId)));
  for (const tag of t.tags) meta.append(el('span', 'task__tag', `#${tag}`));
  body.append(meta);
  body.addEventListener('click', () => openDetail(t.id));

  const move = el('span', 'task__move');
  if (!t.done && (state.project !== undefined || state.view === 'open')) {
    for (const [dir, label] of [['up', '↑'], ['down', '↓']]) {
      const b = el('button', 'icon-btn', label);
      b.type = 'button';
      b.setAttribute('aria-label', `Mover “${t.title}” para ${dir === 'up' ? 'cima' : 'baixo'}`);
      b.addEventListener('click', () => moveTask(t, dir));
      move.append(b);
    }
  }
  li.append(check, body, move);
  return li;
}

async function loadTasks() {
  const params = new URLSearchParams({ view: state.project === undefined ? state.view : 'open', limit: '100' });
  if (state.project !== undefined) {
    params.set('project', String(state.project));
    params.set('sort', 'position');
  }
  if (state.q) params.set('q', state.q);
  try {
    const { data } = await api('GET', `/api/tasks?${params}`);
    state.today = data.today;
    state.tasks = data.data;
    notice('');
    $('#title').textContent = heading();
    $('#subtitle').textContent = `${longToday(data.today)} · ${data.total} ${data.total === 1 ? 'tarefa' : 'tarefas'}${state.q ? ` para “${state.q}”` : ''}`;
    $('#tasks').replaceChildren(...data.data.map(taskItem));
    $('#empty').hidden = data.total > 0;
    $('#empty').textContent = state.q ? 'Nada encontrado.' : state.view === 'done' ? 'Nenhuma tarefa concluída ainda.' : 'Nada por aqui. Use o campo acima para adicionar.';
    $('#clear-done').hidden = !(state.view === 'done' && state.project === undefined && data.total > 0);
    document.title = `${heading()} — Pauta API`;
  } catch (error) {
    notice(error.message);
  }
}

async function toggleDone(t, done) {
  try {
    await api('PATCH', `/api/tasks/${t.id}`, { body: { done }, headers: { 'If-Match': `"${t.version}"` } });
  } catch (error) {
    notice(error.status === 412 ? 'Essa tarefa mudou em outro lugar. A lista foi atualizada.' : error.message);
  }
  await Promise.all([loadTasks(), refreshSidebar()]);
}

async function moveTask(t, direction) {
  await api('POST', `/api/tasks/${t.id}/move`, { body: { direction } });
  loadTasks();
}

$('#clear-done').addEventListener('click', async () => {
  const { data } = await api('DELETE', '/api/tasks?done=true');
  await Promise.all([loadTasks(), refreshSidebar()]);
  notice(`${data.deleted} ${data.deleted === 1 ? 'tarefa concluída removida' : 'tarefas concluídas removidas'}.`);
});

let searchTimer = 0;
$('#search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = $('#search').value.trim();
    loadTasks();
  }, 250);
});

// ---------------------------------------------------------------- cadastro rápido

let previewTimer = 0;
$('#quick-input').addEventListener('input', () => {
  clearTimeout(previewTimer);
  $('#quick-error').textContent = '';
  const text = $('#quick-input').value;
  if (!text.trim()) {
    $('#quick-preview').textContent = '';
    return;
  }
  previewTimer = setTimeout(async () => {
    const { data } = await api('POST', '/api/tasks/preview', { body: { text } });
    if ($('#quick-input').value === text) $('#quick-preview').textContent = data.parsed.title ? `Vai criar: ${describeParsed(data.parsed, data.today)}` : '';
  }, 300);
});

$('#quick-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  clearTimeout(previewTimer);
  const text = $('#quick-input').value;
  if (!text.trim()) return;
  const projectId = typeof state.project === 'number' ? state.project : null;
  try {
    await api('POST', '/api/tasks/quick', { body: { text, projectId } });
    $('#quick-input').value = '';
    $('#quick-preview').textContent = '';
    await Promise.all([loadTasks(), refreshSidebar()]);
  } catch (error) {
    $('#quick-error').textContent = error.details?.fields?.text ?? error.message;
  }
});

// ---------------------------------------------------------------- detalhe / edição

function fillProjectSelect() {
  const select = $('#e-project');
  const current = select.value;
  select.replaceChildren(Object.assign(el('option', '', 'Caixa de entrada'), { value: '' }), ...state.projects.map((p) => Object.assign(el('option', '', p.name), { value: String(p.id) })));
  select.value = current;
}

function fillForm(task) {
  $('#e-title').value = task.title;
  $('#e-notes').value = task.notes;
  $('#e-due').value = task.due ?? '';
  $('#e-priority').value = task.priority;
  $('#e-project').value = task.projectId === null ? '' : String(task.projectId);
  $('#e-tags').value = task.tags.join(', ');
  $('#e-meta').textContent = `#${task.id} · versão ${task.version} · criada ${task.createdAt.slice(0, 10).split('-').reverse().join('/')}`;
}

async function openDetail(id) {
  const { data, etag } = await api('GET', `/api/tasks/${id}`);
  state.selected = { task: data, etag };
  fillForm(data);
  $('#conflict').hidden = true;
  for (const n of document.querySelectorAll('#edit-form .field-error')) n.textContent = '';
  $('#detail').hidden = false;
  for (const li of document.querySelectorAll('.task')) li.classList.toggle('is-selected', li.dataset.id === String(id));
  $('#e-title').focus();
}

function closeDetail() {
  $('#detail').hidden = true;
  state.selected = null;
  for (const li of document.querySelectorAll('.task')) li.classList.remove('is-selected');
}

$('#close-detail').addEventListener('click', closeDetail);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#detail').hidden) closeDetail();
});

$('#edit-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!state.selected) return;
  const body = {
    title: $('#e-title').value,
    notes: $('#e-notes').value,
    due: $('#e-due').value || null,
    priority: $('#e-priority').value,
    projectId: $('#e-project').value ? Number($('#e-project').value) : null,
    tags: parseTagInput($('#e-tags').value),
  };
  for (const n of document.querySelectorAll('#edit-form .field-error')) n.textContent = '';
  try {
    const { data, etag } = await api('PATCH', `/api/tasks/${state.selected.task.id}`, { body, headers: { 'If-Match': state.selected.etag } });
    state.selected = { task: data, etag };
    fillForm(data);
    $('#conflict').hidden = true;
    await Promise.all([loadTasks(), refreshSidebar()]);
  } catch (error) {
    if (error.status === 412) {
      // Outra aba/pessoa salvou antes: mostra a versão atual e deixa decidir.
      const current = error.details.current;
      state.selected = { task: current, etag: `"${current.version}"` };
      $('#conflict').hidden = false;
      $('#conflict').textContent = `Esta tarefa foi alterada em outro lugar (agora: “${current.title}”, versão ${current.version}). Seus dados continuam no formulário: salve de novo para sobrescrever.`;
      $('#e-meta').textContent = `#${current.id} · versão ${current.version}`;
    } else if (error.details?.fields) {
      for (const [field, message] of Object.entries(error.details.fields)) {
        const node = document.querySelector(`#edit-form [data-for="${field}"]`);
        if (node) node.textContent = message;
      }
    } else notice(error.message);
  }
});

$('#delete-task').addEventListener('click', async () => {
  if (!state.selected) return;
  await api('DELETE', `/api/tasks/${state.selected.task.id}`);
  closeDetail();
  await Promise.all([loadTasks(), refreshSidebar()]);
});

// ---------------------------------------------------------------- início

async function start() {
  try {
    await refreshSidebar();
    await loadTasks();
    $('#app').dataset.state = 'ready';
  } catch (error) {
    $('#app').dataset.state = 'error';
    notice(error.message);
  }
}

start();
