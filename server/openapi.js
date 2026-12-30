/** Descrição OpenAPI 3.1 (servida em /api/openapi.json). */
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema) => ({ 'application/json': { schema } });
const error = (description) => ({ description, content: json(ref('Error')) });
const id = (name = 'id') => ({ name, in: 'path', required: true, schema: { type: 'integer' } });
const secured = { security: [{ bearer: [] }] };

const Task = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    title: { type: 'string', maxLength: 140 },
    notes: { type: 'string', maxLength: 2000 },
    due: { type: ['string', 'null'], format: 'date' },
    priority: { type: 'string', enum: ['high', 'medium', 'low'] },
    tags: { type: 'array', items: { type: 'string' }, maxItems: 8 },
    done: { type: 'boolean' },
    completedAt: { type: ['string', 'null'], format: 'date-time' },
    projectId: { type: ['integer', 'null'], description: 'null = caixa de entrada' },
    position: { type: 'integer' },
    overdue: { type: 'boolean' },
    version: { type: 'integer', description: 'Também enviada no cabeçalho ETag' },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
};

const TaskInput = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string', maxLength: 140 },
    notes: { type: 'string', maxLength: 2000 },
    due: { type: ['string', 'null'], format: 'date' },
    priority: { type: 'string', enum: ['high', 'medium', 'low'], default: 'medium' },
    tags: { type: 'array', items: { type: 'string' }, maxItems: 8 },
    projectId: { type: ['integer', 'null'] },
    done: { type: 'boolean' },
  },
};

const Project = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    name: { type: 'string', maxLength: 60 },
    color: { type: 'string', enum: ['slate', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'violet', 'pink'] },
    archived: { type: 'boolean' },
    counts: { type: 'object', properties: { open: { type: 'integer' }, done: { type: 'integer' }, overdue: { type: 'integer' } } },
  },
};

const Error = {
  type: 'object',
  properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' }, details: { type: 'object' } } } },
};

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'Pauta — API de tarefas',
    version: '2.0.0',
    description: 'Tarefas com projetos, prazos, prioridades e etiquetas; cadastro rápido em linguagem natural; controle de concorrência com ETag/If-Match.',
    license: { name: 'MIT' },
  },
  servers: [{ url: '/' }],
  components: {
    schemas: { Task, TaskInput, Project, Error },
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'Exigido só quando API_TOKEN está definido no servidor' } },
  },
  paths: {
    '/api/tasks': {
      get: {
        ...secured,
        summary: 'Lista tarefas',
        parameters: [
          { name: 'view', in: 'query', schema: { type: 'string', enum: ['today', 'upcoming', 'overdue', 'nodate', 'open', 'done', 'all'], default: 'open' } },
          { name: 'project', in: 'query', schema: { type: 'string' }, description: 'id do projeto ou "inbox"' },
          { name: 'tag', in: 'query', schema: { type: 'string' } },
          { name: 'priority', in: 'query', schema: { type: 'string', enum: ['high', 'medium', 'low'] } },
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 }, description: 'Busca no título, notas e etiquetas, sem acentos' },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['smart', 'due', 'priority', 'created', 'position'], default: 'smart' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        ],
        responses: { 200: { description: 'Página de tarefas (total em X-Total-Count)' }, 400: error('Parâmetro inválido'), 401: error('Token ausente ou inválido') },
      },
      post: {
        ...secured,
        summary: 'Cria uma tarefa',
        requestBody: { required: true, content: json({ ...TaskInput, required: ['title'] }) },
        responses: { 201: { description: 'Criada (Location e ETag)', content: json(ref('Task')) }, 422: error('Dados inválidos') },
      },
      delete: {
        ...secured,
        summary: 'Remove todas as concluídas',
        parameters: [
          { name: 'done', in: 'query', required: true, schema: { type: 'string', enum: ['true'] } },
          { name: 'project', in: 'query', schema: { type: 'string' } },
        ],
        responses: { 200: { description: '{ deleted }' } },
      },
    },
    '/api/tasks/quick': {
      post: {
        ...secured,
        summary: 'Cadastro rápido: "Pagar internet amanhã !alta #casa"',
        requestBody: { required: true, content: json({ type: 'object', required: ['text'], properties: { text: { type: 'string', maxLength: 300 }, projectId: { type: ['integer', 'null'] } } }) },
        responses: { 201: { description: '{ task, parsed }' }, 422: error('Texto vazio ou só com data/etiquetas') },
      },
    },
    '/api/tasks/preview': {
      post: {
        ...secured,
        summary: 'Mostra o que o cadastro rápido entenderia, sem salvar',
        requestBody: { required: true, content: json({ type: 'object', properties: { text: { type: 'string' } } }) },
        responses: { 200: { description: '{ today, parsed: { title, due, priority, tags } }' } },
      },
    },
    '/api/tasks/{id}': {
      get: { ...secured, summary: 'Uma tarefa (ETag; If-None-Match → 304)', parameters: [id()], responses: { 200: { description: 'Tarefa', content: json(ref('Task')) }, 304: { description: 'Não mudou' }, 404: error('Não encontrada') } },
      patch: {
        ...secured,
        summary: 'Altera campos (envie If-Match para evitar sobrescrever a alteração de outra pessoa)',
        parameters: [id(), { name: 'If-Match', in: 'header', schema: { type: 'string' }, example: '"3"' }],
        requestBody: { required: true, content: json(TaskInput) },
        responses: { 200: { description: 'Atualizada', content: json(ref('Task')) }, 412: error('Versão desatualizada (details.current traz a tarefa atual)'), 422: error('Dados inválidos') },
      },
      delete: { ...secured, summary: 'Remove', parameters: [id()], responses: { 204: { description: 'Removida' }, 404: error('Não encontrada') } },
    },
    '/api/tasks/{id}/move': {
      post: {
        ...secured,
        summary: 'Sobe ou desce na ordem do projeto',
        parameters: [id()],
        requestBody: { required: true, content: json({ type: 'object', properties: { direction: { type: 'string', enum: ['up', 'down'] } } }) },
        responses: { 200: { description: '{ task, moved }' } },
      },
    },
    '/api/projects': {
      get: { ...secured, summary: 'Projetos com contagens (e a caixa de entrada)', parameters: [{ name: 'archived', in: 'query', schema: { type: 'string', enum: ['true'] } }], responses: { 200: { description: '{ inbox, projects }' } } },
      post: { ...secured, summary: 'Cria projeto', requestBody: { required: true, content: json({ type: 'object', required: ['name'], properties: { name: { type: 'string' }, color: { type: 'string' } } }) }, responses: { 201: { description: 'Criado', content: json(ref('Project')) }, 409: error('Nome repetido') } },
    },
    '/api/projects/{id}': {
      get: { ...secured, summary: 'Um projeto', parameters: [id()], responses: { 200: { description: 'Projeto' } } },
      patch: { ...secured, summary: 'Renomeia, muda cor ou arquiva', parameters: [id()], responses: { 200: { description: 'Projeto' } } },
      delete: {
        ...secured,
        summary: 'Remove o projeto (tarefas vão para a caixa de entrada, ou ?tasks=delete)',
        parameters: [id(), { name: 'tasks', in: 'query', schema: { type: 'string', enum: ['inbox', 'delete'] } }],
        responses: { 200: { description: '{ moved, deleted }' } },
      },
    },
    '/api/tags': { get: { ...secured, summary: 'Etiquetas com contagem', responses: { 200: { description: '{ tags }' } } } },
    '/api/stats': { get: { ...secured, summary: 'Totais por visão, por prioridade e concluídas nos últimos 7 dias', responses: { 200: { description: 'Estatísticas' } } } },
    '/api/export': { get: { ...secured, summary: 'Exporta tudo (formato pauta-tarefas v2)', responses: { 200: { description: 'JSON' } } } },
    '/api/import': {
      post: {
        ...secured,
        summary: 'Importa pauta-tarefas v1 (app task-manager) ou v2',
        parameters: [{ name: 'projectId', in: 'query', schema: { type: 'integer' }, description: 'Projeto de destino para tarefas sem projeto' }],
        responses: { 200: { description: '{ imported, skipped, projectsCreated }' }, 422: error('Arquivo inválido') },
      },
    },
    '/api/health': { get: { summary: 'Estado do serviço (público)', responses: { 200: { description: 'ok' } } } },
  },
};
