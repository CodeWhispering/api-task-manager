/**
 * Repositório de projetos e tarefas sobre SQLite.
 * Regras de negócio, validação e consultas ficam aqui; o HTTP fica em app.js.
 */
import { HttpError } from './http.js';
import { openDatabase, transaction } from './db.js';
import { addDays, isValidISODate } from './shared/dates.js';
import { PRIORITIES, parseQuickAdd } from './shared/parse.js';

export const LIMITS = { title: 140, notes: 2000, tags: 8, tag: 30, projectName: 60 };
export const VIEWS = ['today', 'upcoming', 'overdue', 'nodate', 'open', 'done', 'all'];
export const SORTS = ['smart', 'due', 'priority', 'created', 'position'];
export const COLORS = ['slate', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'violet', 'pink'];

const MIGRATIONS = [
  `CREATE TABLE projects (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     name_norm TEXT NOT NULL UNIQUE,
     color TEXT NOT NULL DEFAULT 'slate',
     archived INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE tasks (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
     title TEXT NOT NULL,
     notes TEXT NOT NULL DEFAULT '',
     due TEXT,
     priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
     done INTEGER NOT NULL DEFAULT 0,
     completed_at TEXT,
     position INTEGER NOT NULL,
     version INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE task_tags (
     task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     tag TEXT NOT NULL,
     PRIMARY KEY (task_id, tag)
   );
   CREATE INDEX tasks_due ON tasks(done, due);
   CREATE INDEX tasks_project ON tasks(project_id, position);
   CREATE INDEX task_tags_tag ON task_tags(tag);`,
];

const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export function normalizeTags(tags) {
  const out = [];
  for (const raw of tags) {
    const tag = String(raw).trim().replace(/^#/, '').toLowerCase().slice(0, LIMITS.tag);
    if (/^[\p{L}\p{N}_-]+$/u.test(tag) && !out.includes(tag)) out.push(tag);
  }
  return out;
}

const fail = (fields) => {
  throw new HttpError(422, 'validation_failed', 'Dados inválidos.', { fields });
};

/**
 * Valida campos de tarefa (criação completa ou PATCH parcial).
 * @returns {object} campos limpos, só os enviados (em PATCH) ou com padrões (na criação)
 */
export function validateTaskInput(input, { partial = false } = {}) {
  const errors = {};
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(input, k);
  const allowed = ['title', 'notes', 'due', 'priority', 'tags', 'projectId', 'done'];
  const unknown = Object.keys(input).filter((k) => !allowed.includes(k));
  if (unknown.length) errors._unknown = `Campos desconhecidos: ${unknown.join(', ')}.`;

  if (!partial || has('title')) {
    const title = typeof input.title === 'string' ? input.title.replace(/\s+/g, ' ').trim() : '';
    if (!title) errors.title = 'Escreva o que precisa ser feito.';
    else if (title.length > LIMITS.title) errors.title = `Use até ${LIMITS.title} caracteres.`;
    else out.title = title;
  }
  if (has('notes') || !partial) {
    const notes = input.notes ?? '';
    if (typeof notes !== 'string') errors.notes = 'As notas devem ser texto.';
    else if (notes.length > LIMITS.notes) errors.notes = `Use até ${LIMITS.notes} caracteres nas notas.`;
    else out.notes = notes.trim();
  }
  if (has('due') || !partial) {
    const due = input.due ?? null;
    if (due !== null && !isValidISODate(due)) errors.due = 'Use uma data válida no formato AAAA-MM-DD ou null.';
    else out.due = due;
  }
  if (has('priority') || !partial) {
    const priority = input.priority ?? 'medium';
    if (!PRIORITIES.includes(priority)) errors.priority = 'Prioridade deve ser high, medium ou low.';
    else out.priority = priority;
  }
  if (has('tags') || !partial) {
    const tags = input.tags ?? [];
    if (!Array.isArray(tags) || tags.some((t) => typeof t !== 'string')) errors.tags = 'Etiquetas devem ser uma lista de textos.';
    else {
      const clean = normalizeTags(tags);
      if (clean.length > LIMITS.tags) errors.tags = `Use até ${LIMITS.tags} etiquetas.`;
      else out.tags = clean;
    }
  }
  if (has('projectId') || !partial) {
    const projectId = input.projectId ?? null;
    if (projectId !== null && !(Number.isInteger(projectId) && projectId > 0)) errors.projectId = 'projectId deve ser um id de projeto ou null (caixa de entrada).';
    else out.projectId = projectId;
  }
  if (has('done')) {
    if (typeof input.done !== 'boolean') errors.done = 'done deve ser true ou false.';
    else out.done = input.done;
  }
  if (partial && !Object.keys(out).length && !Object.keys(errors).length) errors._empty = 'Envie ao menos um campo para alterar.';
  if (Object.keys(errors).length) fail(errors);
  return out;
}

export function validateProjectInput(input, { partial = false } = {}) {
  const errors = {};
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(input, k);
  const unknown = Object.keys(input).filter((k) => !['name', 'color', 'archived'].includes(k));
  if (unknown.length) errors._unknown = `Campos desconhecidos: ${unknown.join(', ')}.`;
  if (!partial || has('name')) {
    const name = typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim() : '';
    if (!name) errors.name = 'Dê um nome ao projeto.';
    else if (name.length > LIMITS.projectName) errors.name = `Use até ${LIMITS.projectName} caracteres.`;
    else out.name = name;
  }
  if (has('color') || !partial) {
    const color = input.color ?? 'slate';
    if (!COLORS.includes(color)) errors.color = `Cor deve ser uma de: ${COLORS.join(', ')}.`;
    else out.color = color;
  }
  if (has('archived')) {
    if (typeof input.archived !== 'boolean') errors.archived = 'archived deve ser true ou false.';
    else out.archived = input.archived;
  }
  if (partial && !Object.keys(out).length && !Object.keys(errors).length) errors._empty = 'Envie ao menos um campo para alterar.';
  if (Object.keys(errors).length) fail(errors);
  return out;
}

/** Data de hoje num fuso (padrão: Brasília), no formato AAAA-MM-DD. */
export function todayIn(timeZone, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function createTaskStore(file = ':memory:', { now = () => new Date(), timeZone = 'America/Sao_Paulo' } = {}) {
  const db = openDatabase(file, MIGRATIONS);
  const stamp = () => now().toISOString();
  const today = () => todayIn(timeZone, now());

  const tagsOf = db.prepare('SELECT tag FROM task_tags WHERE task_id = ? ORDER BY tag');
  const taskRow = db.prepare('SELECT * FROM tasks WHERE id = ?');
  const projectRow = db.prepare('SELECT * FROM projects WHERE id = ?');
  const insertTag = db.prepare('INSERT INTO task_tags (task_id, tag) VALUES (?, ?)');

  function presentTask(row, t = today()) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      notes: row.notes,
      due: row.due,
      priority: row.priority,
      tags: tagsOf.all(row.id).map((r) => r.tag),
      done: row.done === 1,
      completedAt: row.completed_at,
      projectId: row.project_id,
      position: row.position,
      overdue: row.done === 0 && row.due !== null && row.due < t,
      version: row.version,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function presentProject(row) {
    return { id: row.id, name: row.name, color: row.color, archived: row.archived === 1, createdAt: row.created_at, updatedAt: row.updated_at };
  }

  function requireProject(id) {
    if (id === null) return;
    if (!projectRow.get(id)) fail({ projectId: `Projeto ${id} não existe.` });
  }

  function nextPosition(projectId) {
    const row =
      projectId === null
        ? db.prepare('SELECT MAX(position) AS m FROM tasks WHERE project_id IS NULL').get()
        : db.prepare('SELECT MAX(position) AS m FROM tasks WHERE project_id = ?').get(projectId);
    return (row.m ?? 0) + 1;
  }

  function setTags(taskId, tags) {
    db.prepare('DELETE FROM task_tags WHERE task_id = ?').run(taskId);
    for (const tag of tags) insertTag.run(taskId, tag);
  }

  function projectConflict(error) {
    if (/UNIQUE constraint failed: projects\.name_norm/.test(error.message)) return new HttpError(409, 'duplicate_project', 'Já existe um projeto com esse nome.');
    return error;
  }

  // ------------------------------------------------------------ filtros de listagem

  function buildWhere({ view = 'open', project, tag, q, priority } = {}, t = today()) {
    const c = [];
    const p = [];
    const views = {
      today: ['done = 0 AND due IS NOT NULL AND due <= ?', [t]],
      upcoming: ['done = 0 AND due > ? AND due <= ?', [t, addDays(t, 7)]],
      overdue: ['done = 0 AND due < ?', [t]],
      nodate: ['done = 0 AND due IS NULL', []],
      open: ['done = 0', []],
      done: ['done = 1', []],
      all: ['1 = 1', []],
    };
    const [sql, params] = views[view];
    c.push(sql);
    p.push(...params);
    if (project === 'inbox') c.push('project_id IS NULL');
    else if (project !== undefined && project !== null) {
      c.push('project_id = ?');
      p.push(project);
    }
    if (tag) {
      c.push('id IN (SELECT task_id FROM task_tags WHERE tag = ?)');
      p.push(normalizeTags([tag])[0] ?? '');
    }
    if (priority) {
      c.push('priority = ?');
      p.push(priority);
    }
    if (q) {
      // Busca sem acentos feita em JS, sobre os ids que passam nos outros filtros.
      return { sql: `WHERE ${c.join(' AND ')}`, params: p, text: fold(q) };
    }
    return { sql: `WHERE ${c.join(' AND ')}`, params: p, text: '' };
  }

  const ORDER = {
    smart: "CASE WHEN due IS NULL THEN 1 ELSE 0 END, due, CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, position",
    due: 'CASE WHEN due IS NULL THEN 1 ELSE 0 END, due, position',
    priority: "CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, CASE WHEN due IS NULL THEN 1 ELSE 0 END, due, position",
    created: 'created_at DESC, id DESC',
    position: 'project_id, position',
  };

  const store = {
    db,
    today,

    // ---------------------------------------------------------- tarefas

    listTasks({ page = 1, limit = 50, sort = 'smart', ...filters } = {}) {
      const t = today();
      const w = buildWhere(filters, t);
      const order = filters.view === 'done' && sort === 'smart' ? 'completed_at DESC, id DESC' : ORDER[sort];
      let rows = db.prepare(`SELECT * FROM tasks ${w.sql} ORDER BY ${order}`).all(...w.params);
      if (w.text) {
        rows = rows.filter((r) => fold(`${r.title} ${r.notes}`).includes(w.text) || tagsOf.all(r.id).some((x) => x.tag.includes(w.text)));
      }
      const total = rows.length;
      const data = rows.slice((page - 1) * limit, page * limit).map((r) => presentTask(r, t));
      return { data, page, limit, total, pages: Math.max(1, Math.ceil(total / limit)), today: t };
    },

    getTask(id) {
      return presentTask(taskRow.get(id));
    },

    createTask(input) {
      const f = validateTaskInput(input);
      requireProject(f.projectId);
      return transaction(db, () => {
        const ts = stamp();
        const done = f.done === true;
        const { lastInsertRowid } = db
          .prepare('INSERT INTO tasks (project_id, title, notes, due, priority, done, completed_at, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(f.projectId, f.title, f.notes, f.due, f.priority, done ? 1 : 0, done ? ts : null, nextPosition(f.projectId), ts, ts);
        setTags(Number(lastInsertRowid), f.tags);
        return store.getTask(Number(lastInsertRowid));
      });
    },

    /** Cadastro rápido em linguagem natural ("Pagar internet amanhã !alta #casa"). */
    quickAdd(text, { projectId = null } = {}) {
      if (typeof text !== 'string' || !text.trim()) fail({ text: 'Escreva a tarefa.' });
      if (text.length > 300) fail({ text: 'Texto longo demais (máximo de 300 caracteres).' });
      const parsed = parseQuickAdd(text, today());
      if (!parsed.title) fail({ text: 'Faltou o que fazer: o texto só tinha data, prioridade ou etiquetas.' });
      const task = store.createTask({ title: parsed.title, due: parsed.due, priority: parsed.priority ?? 'medium', tags: parsed.tags, projectId });
      return { task, parsed };
    },

    /**
     * Atualiza campos. `expectedVersion` implementa o controle otimista (If-Match):
     * se outra pessoa alterou a tarefa antes, devolve 412 com a versão atual.
     */
    updateTask(id, input, { expectedVersion } = {}) {
      const row = taskRow.get(id);
      if (!row) throw new HttpError(404, 'task_not_found', 'Tarefa não encontrada.');
      if (expectedVersion !== undefined && expectedVersion !== row.version) {
        throw new HttpError(412, 'version_conflict', 'A tarefa foi alterada por outra pessoa. Recarregue antes de salvar.', { current: presentTask(row) });
      }
      const f = validateTaskInput(input, { partial: true });
      if (f.projectId !== undefined) requireProject(f.projectId);
      return transaction(db, () => {
        const ts = stamp();
        const next = {
          title: f.title ?? row.title,
          notes: f.notes ?? row.notes,
          due: f.due !== undefined ? f.due : row.due,
          priority: f.priority ?? row.priority,
          done: f.done !== undefined ? (f.done ? 1 : 0) : row.done,
          projectId: f.projectId !== undefined ? f.projectId : row.project_id,
        };
        const completedAt = next.done ? (row.done ? row.completed_at : ts) : null;
        const position = next.projectId !== row.project_id ? nextPosition(next.projectId) : row.position;
        db.prepare(
          'UPDATE tasks SET title = ?, notes = ?, due = ?, priority = ?, done = ?, completed_at = ?, project_id = ?, position = ?, version = version + 1, updated_at = ? WHERE id = ?',
        ).run(next.title, next.notes, next.due, next.priority, next.done, completedAt, next.projectId, position, ts, id);
        if (f.tags) setTags(id, f.tags);
        return store.getTask(id);
      });
    },

    deleteTask(id) {
      return db.prepare('DELETE FROM tasks WHERE id = ?').run(id).changes > 0;
    },

    /** Remove todas as concluídas (de um projeto, da caixa de entrada ou de tudo). */
    clearDone(project) {
      if (project === 'inbox') return db.prepare('DELETE FROM tasks WHERE done = 1 AND project_id IS NULL').run().changes;
      if (project) return db.prepare('DELETE FROM tasks WHERE done = 1 AND project_id = ?').run(project).changes;
      return db.prepare('DELETE FROM tasks WHERE done = 1').run().changes;
    },

    /** Sobe ou desce a tarefa entre as abertas do mesmo projeto (troca de posição com a vizinha). */
    moveTask(id, direction) {
      const row = taskRow.get(id);
      if (!row) throw new HttpError(404, 'task_not_found', 'Tarefa não encontrada.');
      if (!['up', 'down'].includes(direction)) fail({ direction: 'Use "up" ou "down".' });
      const scope = row.project_id === null ? 'project_id IS NULL' : 'project_id = ?';
      const args = row.project_id === null ? [] : [row.project_id];
      const neighbor = db
        .prepare(`SELECT * FROM tasks WHERE ${scope} AND done = 0 AND position ${direction === 'up' ? '<' : '>'} ? ORDER BY position ${direction === 'up' ? 'DESC' : 'ASC'} LIMIT 1`)
        .get(...args, row.position);
      if (!neighbor) return { task: presentTask(row), moved: false };
      transaction(db, () => {
        const ts = stamp();
        const upd = db.prepare('UPDATE tasks SET position = ?, version = version + 1, updated_at = ? WHERE id = ?');
        upd.run(neighbor.position, ts, row.id);
        upd.run(row.position, ts, neighbor.id);
      });
      return { task: store.getTask(id), moved: true };
    },

    tags() {
      return db
        .prepare('SELECT tag, COUNT(*) AS total, SUM(CASE WHEN t.done = 0 THEN 1 ELSE 0 END) AS open FROM task_tags JOIN tasks t ON t.id = task_id GROUP BY tag ORDER BY open DESC, tag')
        .all()
        .map((r) => ({ tag: r.tag, open: r.open, total: r.total }));
    },

    stats() {
      const t = today();
      const count = (view) => db.prepare(`SELECT COUNT(*) AS n FROM tasks ${buildWhere({ view }, t).sql}`).get(...buildWhere({ view }, t).params).n;
      const views = Object.fromEntries(VIEWS.map((v) => [v, count(v)]));
      const byPriority = Object.fromEntries(PRIORITIES.map((p) => [p, db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE done = 0 AND priority = ?').get(p).n]));
      const days = [];
      for (let i = 6; i >= 0; i -= 1) {
        const day = addDays(t, -i);
        // completed_at é UTC; compara pelo dia no fuso configurado
        const done = db
          .prepare('SELECT completed_at FROM tasks WHERE completed_at IS NOT NULL AND completed_at >= ?')
          .all(new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString())
          .filter((r) => todayIn(timeZone, new Date(r.completed_at)) === day).length;
        days.push({ date: day, completed: done });
      }
      return { today: t, views, openByPriority: byPriority, completedLast7Days: days };
    },

    // ---------------------------------------------------------- projetos

    listProjects({ includeArchived = false } = {}) {
      const t = today();
      return db
        .prepare(
          `SELECT p.*,
             SUM(CASE WHEN t.done = 0 THEN 1 ELSE 0 END) AS open,
             SUM(CASE WHEN t.done = 1 THEN 1 ELSE 0 END) AS done,
             SUM(CASE WHEN t.done = 0 AND t.due < ? THEN 1 ELSE 0 END) AS overdue
           FROM projects p LEFT JOIN tasks t ON t.project_id = p.id
           ${includeArchived ? '' : 'WHERE p.archived = 0'}
           GROUP BY p.id ORDER BY p.archived, p.name_norm`,
        )
        .all(t)
        .map((r) => ({ ...presentProject(r), counts: { open: r.open ?? 0, done: r.done ?? 0, overdue: r.overdue ?? 0 } }));
    },

    inboxCounts() {
      const t = today();
      const r = db
        .prepare('SELECT SUM(CASE WHEN done = 0 THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN done = 1 THEN 1 ELSE 0 END) AS done, SUM(CASE WHEN done = 0 AND due < ? THEN 1 ELSE 0 END) AS overdue FROM tasks WHERE project_id IS NULL')
        .get(t);
      return { open: r.open ?? 0, done: r.done ?? 0, overdue: r.overdue ?? 0 };
    },

    getProject(id) {
      const row = projectRow.get(id);
      return row ? presentProject(row) : null;
    },

    createProject(input) {
      const f = validateProjectInput(input);
      const ts = stamp();
      try {
        const { lastInsertRowid } = db.prepare('INSERT INTO projects (name, name_norm, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(f.name, fold(f.name), f.color, ts, ts);
        return store.getProject(Number(lastInsertRowid));
      } catch (error) {
        throw projectConflict(error);
      }
    },

    updateProject(id, input) {
      const row = projectRow.get(id);
      if (!row) throw new HttpError(404, 'project_not_found', 'Projeto não encontrado.');
      const f = validateProjectInput(input, { partial: true });
      const name = f.name ?? row.name;
      try {
        db.prepare('UPDATE projects SET name = ?, name_norm = ?, color = ?, archived = ?, updated_at = ? WHERE id = ?').run(
          name,
          fold(name),
          f.color ?? row.color,
          f.archived !== undefined ? (f.archived ? 1 : 0) : row.archived,
          stamp(),
          id,
        );
      } catch (error) {
        throw projectConflict(error);
      }
      return store.getProject(id);
    },

    /** Apaga o projeto. As tarefas vão para a caixa de entrada, ou são apagadas juntas se pedido. */
    deleteProject(id, { deleteTasks = false } = {}) {
      if (!projectRow.get(id)) throw new HttpError(404, 'project_not_found', 'Projeto não encontrado.');
      return transaction(db, () => {
        let moved = 0;
        let deleted = 0;
        if (deleteTasks) deleted = db.prepare('DELETE FROM tasks WHERE project_id = ?').run(id).changes;
        else {
          let pos = nextPosition(null);
          for (const t of db.prepare('SELECT id FROM tasks WHERE project_id = ? ORDER BY position').all(id)) {
            db.prepare('UPDATE tasks SET project_id = NULL, position = ?, version = version + 1, updated_at = ? WHERE id = ?').run(pos++, stamp(), t.id);
            moved += 1;
          }
        }
        db.prepare('DELETE FROM projects WHERE id = ?').run(id);
        return { moved, deleted };
      });
    },

    // ---------------------------------------------------------- exportação e importação

    exportAll() {
      const projects = store.listProjects({ includeArchived: true }).map(({ counts, ...p }) => p);
      const tasks = db.prepare('SELECT * FROM tasks ORDER BY project_id, position').all().map((r) => presentTask(r));
      return { format: 'pauta-tarefas', version: 2, exportedAt: stamp(), projects, tasks };
    },

    /**
     * Importa um arquivo "pauta-tarefas": versão 1 (exportado pelo app task-manager,
     * só tarefas) ou versão 2 (desta API, com projetos). Tarefas inválidas são ignoradas e contadas.
     */
    importData(data, { projectId = null } = {}) {
      if (!data || data.format !== 'pauta-tarefas' || !Array.isArray(data.tasks)) {
        throw new HttpError(422, 'invalid_import', 'O arquivo não é uma exportação "pauta-tarefas".');
      }
      if (![1, 2].includes(data.version)) throw new HttpError(422, 'invalid_import', `Versão ${data.version} do arquivo não é suportada.`);
      if (data.tasks.length > 5000) throw new HttpError(413, 'payload_too_large', 'No máximo 5.000 tarefas por importação.');
      requireProject(projectId);
      return transaction(db, () => {
        const projectMap = new Map();
        let projectsCreated = 0;
        if (data.version === 2 && Array.isArray(data.projects)) {
          for (const p of data.projects) {
            let input;
            try {
              input = validateProjectInput({ name: p?.name, color: COLORS.includes(p?.color) ? p.color : 'slate' });
            } catch {
              continue;
            }
            const existing = db.prepare('SELECT id FROM projects WHERE name_norm = ?').get(fold(input.name));
            if (existing) projectMap.set(p.id, existing.id);
            else {
              projectMap.set(p.id, store.createProject(input).id);
              projectsCreated += 1;
            }
          }
        }
        let imported = 0;
        let skipped = 0;
        for (const raw of data.tasks) {
          try {
            const target = data.version === 2 && raw?.projectId != null ? (projectMap.get(raw.projectId) ?? projectId) : projectId;
            const task = store.createTask({
              title: typeof raw?.title === 'string' ? raw.title.slice(0, LIMITS.title) : '',
              notes: typeof raw?.notes === 'string' ? raw.notes.slice(0, LIMITS.notes) : '',
              due: isValidISODate(raw?.due) ? raw.due : null,
              priority: PRIORITIES.includes(raw?.priority) ? raw.priority : 'medium',
              tags: Array.isArray(raw?.tags) ? normalizeTags(raw.tags.filter((x) => typeof x === 'string')).slice(0, LIMITS.tags) : [],
              projectId: target,
              done: raw?.done === true,
            });
            if (raw?.done === true && typeof raw.completedAt === 'string' && !Number.isNaN(Date.parse(raw.completedAt))) {
              db.prepare('UPDATE tasks SET completed_at = ? WHERE id = ?').run(new Date(raw.completedAt).toISOString(), task.id);
            }
            if (typeof raw?.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt)) && Date.parse(raw.createdAt) > 0) {
              db.prepare('UPDATE tasks SET created_at = ? WHERE id = ?').run(new Date(raw.createdAt).toISOString(), task.id);
            }
            imported += 1;
          } catch {
            skipped += 1;
          }
        }
        return { imported, skipped, projectsCreated };
      });
    },

    close() {
      db.close();
    },
  };
  return store;
}
