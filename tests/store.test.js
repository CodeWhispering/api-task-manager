import { describe, expect, it } from 'vitest';
import { createTaskStore, todayIn, validateProjectInput, validateTaskInput } from '../server/tasks.js';

// Quinta-feira, 3/12/2026, 10h em Brasília
const NOW = () => new Date('2026-12-03T13:00:00Z');
const fresh = () => createTaskStore(':memory:', { now: NOW });

describe('validação', () => {
  it('completa padrões na criação', () => {
    expect(validateTaskInput({ title: '  Pagar   boleto ', tags: ['#Casa', 'casa', 'Contas'] })).toEqual({
      title: 'Pagar boleto', notes: '', due: null, priority: 'medium', tags: ['casa', 'contas'], projectId: null,
    });
  });

  it('aponta cada campo inválido e campos desconhecidos', () => {
    try {
      validateTaskInput({ title: '', due: '2026-02-30', priority: 'urgente', tags: 'x', projectId: 'a', done: 'sim', cor: 1 });
      throw new Error('deveria falhar');
    } catch (e) {
      expect(e.status).toBe(422);
      expect(Object.keys(e.details.fields).sort()).toEqual(['_unknown', 'done', 'due', 'priority', 'projectId', 'tags', 'title']);
    }
    expect(() => validateTaskInput({}, { partial: true })).toThrow();
    expect(validateTaskInput({ due: null }, { partial: true })).toEqual({ due: null });
    expect(() => validateProjectInput({ name: 'X', color: 'gold' })).toThrow();
  });

  it('hoje no fuso configurado', () => {
    expect(todayIn('America/Sao_Paulo', new Date('2026-12-04T02:00:00Z'))).toBe('2026-12-03');
    expect(todayIn('Asia/Tokyo', new Date('2026-12-04T02:00:00Z'))).toBe('2026-12-04');
  });
});

describe('tarefas', () => {
  it('cria, lista por visão e marca atrasadas', () => {
    const s = fresh();
    s.createTask({ title: 'Atrasada', due: '2026-12-01', priority: 'low' });
    s.createTask({ title: 'Hoje urgente', due: '2026-12-03', priority: 'high' });
    s.createTask({ title: 'Semana que vem', due: '2026-12-09' });
    s.createTask({ title: 'Longe', due: '2027-01-20' });
    s.createTask({ title: 'Sem data' });
    s.createTask({ title: 'Já feita', done: true });
    const titles = (view) => s.listTasks({ view }).data.map((t) => t.title);
    expect(titles('today')).toEqual(['Atrasada', 'Hoje urgente']);
    expect(titles('overdue')).toEqual(['Atrasada']);
    expect(titles('upcoming')).toEqual(['Semana que vem']);
    expect(titles('nodate')).toEqual(['Sem data']);
    expect(titles('open')).toEqual(['Atrasada', 'Hoje urgente', 'Semana que vem', 'Longe', 'Sem data']);
    expect(titles('done')).toEqual(['Já feita']);
    expect(s.listTasks({ view: 'open', sort: 'priority' }).data[0].title).toBe('Hoje urgente');
    expect(s.getTask(1)).toMatchObject({ overdue: true, version: 1, projectId: null, position: 1 });
    expect(s.getTask(6)).toMatchObject({ done: true, completedAt: '2026-12-03T13:00:00.000Z' });
  });

  it('busca sem acentos e filtra por etiqueta e prioridade', () => {
    const s = fresh();
    s.createTask({ title: 'Ligar para o Banco', notes: 'Pedir extrato', tags: ['finanças'] });
    s.createTask({ title: 'Estudar programação', priority: 'high', tags: ['estudo'] });
    expect(s.listTasks({ q: 'programacao' }).data.map((t) => t.id)).toEqual([2]);
    expect(s.listTasks({ q: 'EXTRATO' }).total).toBe(1);
    expect(s.listTasks({ q: 'finan' }).total).toBe(1);
    expect(s.listTasks({ tag: '#Estudo' }).total).toBe(1);
    expect(s.listTasks({ priority: 'high' }).total).toBe(1);
  });

  it('cadastro rápido reaproveita o parser do app Pauta', () => {
    const s = fresh();
    const { task, parsed } = s.quickAdd('Pagar internet amanhã !alta #casa #contas');
    expect(parsed).toEqual({ title: 'Pagar internet', due: '2026-12-04', priority: 'high', tags: ['casa', 'contas'] });
    expect(task).toMatchObject({ title: 'Pagar internet', due: '2026-12-04', priority: 'high', tags: ['casa', 'contas'] });
    expect(s.quickAdd('Revisar contrato sexta').task.due).toBe('2026-12-04');
    expect(() => s.quickAdd('amanhã #casa')).toThrow();
    expect(() => s.quickAdd('   ')).toThrow();
  });

  it('atualiza com controle de versão e registra conclusão', () => {
    const s = fresh();
    const t = s.createTask({ title: 'Original' });
    const v2 = s.updateTask(t.id, { title: 'Editada' }, { expectedVersion: 1 });
    expect(v2).toMatchObject({ title: 'Editada', version: 2 });
    try {
      s.updateTask(t.id, { title: 'Conflito' }, { expectedVersion: 1 });
      throw new Error('deveria falhar');
    } catch (e) {
      expect(e.status).toBe(412);
      expect(e.details.current.title).toBe('Editada');
    }
    const done = s.updateTask(t.id, { done: true });
    expect(done.completedAt).toBe('2026-12-03T13:00:00.000Z');
    expect(s.updateTask(t.id, { done: false }).completedAt).toBeNull();
    expect(s.updateTask(t.id, { tags: ['a'], due: '2026-12-10' })).toMatchObject({ tags: ['a'], due: '2026-12-10', title: 'Editada' });
    expect(() => s.updateTask(99, { title: 'x' })).toThrow(/não encontrada/);
    expect(() => s.updateTask(t.id, { projectId: 42 })).toThrow();
  });

  it('reordena dentro do projeto e limpa concluídas', () => {
    const s = fresh();
    ['A', 'B', 'C'].forEach((title) => s.createTask({ title }));
    expect(s.moveTask(3, 'up').moved).toBe(true);
    expect(s.listTasks({ sort: 'position' }).data.map((t) => t.title)).toEqual(['A', 'C', 'B']);
    expect(s.moveTask(1, 'up').moved).toBe(false);
    expect(() => s.moveTask(1, 'left')).toThrow();
    s.updateTask(1, { done: true });
    s.updateTask(2, { done: true });
    expect(s.clearDone()).toBe(2);
    expect(s.listTasks({ view: 'all' }).total).toBe(1);
  });
});

describe('projetos', () => {
  it('cria, impede nome repetido, conta tarefas, arquiva e apaga', () => {
    const s = fresh();
    const p = s.createProject({ name: 'Portfólio', color: 'teal' });
    expect(() => s.createProject({ name: 'portfolio' })).toThrow(/Já existe/);
    s.createTask({ title: 'Lote 6', projectId: p.id, due: '2026-12-01' });
    s.createTask({ title: 'Lote 7', projectId: p.id });
    s.createTask({ title: 'Na caixa de entrada' });
    expect(s.listProjects()[0]).toMatchObject({ name: 'Portfólio', counts: { open: 2, done: 0, overdue: 1 } });
    expect(s.inboxCounts()).toEqual({ open: 1, done: 0, overdue: 0 });
    expect(s.listTasks({ project: p.id }).total).toBe(2);
    expect(s.listTasks({ project: 'inbox' }).total).toBe(1);
    s.updateProject(p.id, { archived: true });
    expect(s.listProjects()).toHaveLength(0);
    expect(s.listProjects({ includeArchived: true })).toHaveLength(1);
    expect(s.deleteProject(p.id)).toEqual({ moved: 2, deleted: 0 });
    expect(s.listTasks({ project: 'inbox', sort: 'position' }).data.map((t) => [t.title, t.position])).toEqual([['Na caixa de entrada', 1], ['Lote 6', 2], ['Lote 7', 3]]);
    const q = s.createProject({ name: 'Temporário' });
    s.createTask({ title: 'Some junto', projectId: q.id });
    expect(s.deleteProject(q.id, { deleteTasks: true })).toEqual({ moved: 0, deleted: 1 });
  });
});

describe('estatísticas, exportação e importação', () => {
  it('estatísticas por visão, prioridade e últimos 7 dias', () => {
    const s = fresh();
    s.createTask({ title: 'A', due: '2026-12-01', priority: 'high' });
    s.createTask({ title: 'B', done: true });
    const st = s.stats();
    expect(st.views).toMatchObject({ today: 1, overdue: 1, open: 1, done: 1, all: 2 });
    expect(st.openByPriority).toEqual({ high: 1, medium: 0, low: 0 });
    expect(st.completedLast7Days).toHaveLength(7);
    expect(st.completedLast7Days.at(-1)).toEqual({ date: '2026-12-03', completed: 1 });
  });

  it('importa a exportação do app Pauta (v1) e faz o ciclo completo com a v2', () => {
    const s = fresh();
    const v1 = {
      format: 'pauta-tarefas',
      version: 1,
      exportedAt: '2026-11-30T10:00:00.000Z',
      tasks: [
        { id: 'a1', title: 'Do navegador', due: '2026-12-05', priority: 'high', tags: ['Casa'], done: false, createdAt: '2026-11-20T10:00:00.000Z', order: 1 },
        { id: 'a2', title: 'Feita no navegador', done: true, completedAt: '2026-11-29T15:00:00.000Z', order: 2 },
        { id: 'a3', title: '' },
        { id: 'a4', title: 'Prioridade estranha', priority: 'urgentíssima', due: 'ontem' },
      ],
    };
    expect(s.importData(v1)).toEqual({ imported: 3, skipped: 1, projectsCreated: 0 });
    expect(s.getTask(1)).toMatchObject({ title: 'Do navegador', tags: ['casa'], createdAt: '2026-11-20T10:00:00.000Z' });
    expect(s.getTask(2)).toMatchObject({ done: true, completedAt: '2026-11-29T15:00:00.000Z' });
    expect(s.getTask(3)).toMatchObject({ priority: 'medium', due: null });

    const p = s.createProject({ name: 'Casa', color: 'green' });
    s.updateTask(1, { projectId: p.id });
    const exported = s.exportAll();
    expect(exported).toMatchObject({ format: 'pauta-tarefas', version: 2 });
    const other = fresh();
    expect(other.importData(exported)).toEqual({ imported: 3, skipped: 0, projectsCreated: 1 });
    expect(other.listTasks({ project: 1 }).data.map((t) => t.title)).toEqual(['Do navegador']);
    expect(() => other.importData({ format: 'outro', tasks: [] })).toThrow(/pauta-tarefas/);
    expect(() => other.importData({ format: 'pauta-tarefas', version: 9, tasks: [] })).toThrow(/Versão/);
  });
});
