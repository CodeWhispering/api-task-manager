![Pauta API — API REST de tarefas](.github/banner.png)

# Pauta API — API REST de tarefas

[![Testes](https://github.com/CodeWhispering/api-task-manager/actions/workflows/testes.yml/badge.svg)](https://github.com/CodeWhispering/api-task-manager/actions/workflows/testes.yml)

API REST de tarefas em **Node.js** com o **SQLite embutido do Node** (`node:sqlite`), sem dependências no servidor: projetos, prazos, prioridades, etiquetas, **cadastro rápido em linguagem natural**, **controle de concorrência com ETag/If-Match**, estatísticas, exportação e importação. Vem com um **console web** que usa só a API e mostra cada requisição feita.

> **Nível 2 da série Pauta.** O [task-manager](https://github.com/CodeWhispering/task-manager) (nível 1) guardava tudo no navegador. Aqui o mesmo cadastro rápido roda no servidor, os dados ficam num banco e o arquivo exportado pelo app antigo pode ser importado. O nível 3 (#96) vai adicionar colaboração.

![Console da Pauta API](screenshots/desktop.png)

## O problema

Um gerenciador de tarefas só no navegador não acompanha você para o celular nem para outro computador, e não deixa outros sistemas criarem tarefas (um bot, um formulário, um script). Uma API resolve isso, mas abre um problema novo: **duas pessoas ou abas editando a mesma tarefa** ao mesmo tempo, e a última apaga a alteração da outra sem ninguém perceber. Esta API usa versões e `If-Match` para recusar a gravação desatualizada e devolver a versão atual.

## Funcionalidades

**Tarefas**
- CRUD completo com validação por campo (422), campos desconhecidos rejeitados e prazos como data (`AAAA-MM-DD`), sem problema de fuso
- **Cadastro rápido**: `POST /api/tasks/quick` com `"Pagar internet amanhã !alta #casa"` cria a tarefa com prazo, prioridade e etiquetas. `POST /api/tasks/preview` mostra o que seria entendido, sem salvar.
- **Visões**: hoje (inclui atrasadas), próximos 7 dias, atrasadas, sem data, abertas, concluídas e todas, calculadas no fuso configurado (`TIME_ZONE`)
- Busca sem acentos no título, notas e etiquetas; filtros por projeto, etiqueta e prioridade; ordenação inteligente (prazo → prioridade → posição), por prazo, por prioridade, por criação ou manual
- **ETag** em cada tarefa, `If-None-Match` → **304** e `If-Match` → **412** com a versão atual no corpo do erro
- Reordenação dentro do projeto (`/move` up/down), data de conclusão automática e limpeza das concluídas (exige `?done=true`)

**Projetos**
- Nome único (sem diferenciar maiúsculas e acentos), cor, arquivamento e contagens (abertas, concluídas, atrasadas), mais a **caixa de entrada** para tarefas sem projeto
- Ao apagar um projeto, as tarefas vão para a caixa de entrada (ou são apagadas junto, com `?tasks=delete`)

**Integração e operação**
- **Estatísticas**: totais por visão, abertas por prioridade e concluídas por dia nos últimos 7 dias
- **Exportação** (`pauta-tarefas` v2, com projetos) e **importação** da v2 e da **v1 exportada pelo app task-manager**: tarefas inválidas são puladas e contadas, e tudo roda numa transação
- **OpenAPI 3.1** em `/api/openapi.json`
- **Token opcional** (`API_TOKEN`, Bearer, comparado em tempo constante), limite de requisições, CORS configurável e cabeçalhos de segurança
- SQLite com migrações versionadas, chaves estrangeiras, índices e transações aninhadas (SAVEPOINT); consultas sempre parametrizadas

**Console web**: visões e projetos com contagens, cadastro rápido com pré-visualização enquanto digita, edição num painel lateral com tratamento do conflito 412, conclusão por caixa de seleção, reordenação, busca, gráfico das concluídas na semana, pedido do token quando a API exige e um **painel com as últimas requisições** (método, rota, status e tempo).

## Endpoints

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/tasks?view=&project=&tag=&priority=&q=&sort=&page=&limit=` | Lista (total em `X-Total-Count`) |
| POST | `/api/tasks` | Cria (201, `Location`, `ETag`) |
| POST | `/api/tasks/quick` · `/api/tasks/preview` | Cadastro rápido · pré-visualização |
| GET | `/api/tasks/:id` | Uma tarefa (`ETag`; `If-None-Match` → 304) |
| PATCH | `/api/tasks/:id` | Altera campos (`If-Match` → 412 se desatualizada) |
| DELETE | `/api/tasks/:id` · `/api/tasks?done=true` | Remove · limpa concluídas |
| POST | `/api/tasks/:id/move` | `{ "direction": "up" \| "down" }` |
| GET / POST | `/api/projects` | Projetos com contagens · cria |
| GET / PATCH / DELETE | `/api/projects/:id` | Lê · altera (nome, cor, arquivado) · remove |
| GET | `/api/tags` · `/api/stats` | Etiquetas · estatísticas |
| GET / POST | `/api/export` · `/api/import` | Backup em JSON |
| GET | `/api/health` · `/api/openapi.json` | Públicos |

Fluxo de concorrência:

```bash
curl -i http://localhost:3007/api/tasks/1
# ETag: "3"

curl -X PATCH http://localhost:3007/api/tasks/1 \
  -H 'Content-Type: application/json' -H 'If-Match: "3"' \
  -d '{"done": true}'
# 200 e ETag: "4" — ou 412 version_conflict, com a tarefa atual em error.details.current
```

Cadastro rápido:

```bash
curl -X POST http://localhost:3007/api/tasks/quick \
  -H 'Content-Type: application/json' \
  -d '{"text": "Ligar para o banco sexta !1 #financas"}'
# { "task": { "title": "Ligar para o banco", "due": "2026-12-04", "priority": "high", "tags": ["financas"], ... },
#   "parsed": { ... } }
```

Erros: `{ "error": { "code", "message", "details" } }`, com códigos como `validation_failed`, `version_conflict`, `invalid_if_match`, `task_not_found`, `project_not_found`, `duplicate_project`, `confirmation_required`, `invalid_import`, `missing_token`, `invalid_token`, `rate_limited`.

## Tecnologias

- **Node.js 22.13+**: `node:http`, `node:sqlite` e `node:crypto`, sem dependências de produção no servidor
- **JavaScript (ES Modules)** + **Vite** no console
- **Vitest** (com jsdom); fontes Bricolage Grotesque e IBM Plex Mono via `@fontsource`
- Parser do cadastro rápido reaproveitado do projeto task-manager (`server/shared/`)

## Configuração

Copie `.env.example` para `.env`:

| Variável | Padrão | Descrição |
|---|---|---|
| `PORT` / `HOST` | `3007` / `127.0.0.1` | Endereço da API |
| `DATABASE_FILE` | `data/tasks.db` | Banco SQLite (criado automaticamente) |
| `API_TOKEN` | vazio | Token Bearer exigido em todas as rotas (mínimo de 16 caracteres). Vazio = aberta, só para uso local. Com `HOST` fora do seu computador, o servidor não sobe sem ele |
| `TIME_ZONE` | `America/Sao_Paulo` | Fuso de "hoje", "atrasadas" e do cadastro rápido |
| `CORS_ORIGINS` | vazio | Origens liberadas no navegador |
| `RATE_LIMIT` / `TRUST_PROXY` | `120` / `false` | Limite por minuto e uso atrás de proxy reverso |

Gere um token com `node -e "console.log(crypto.randomBytes(24).toString('base64url'))"`. A pasta `data/` e o `.env` estão no `.gitignore`.

## Instalação e execução

> **No Windows:** dois cliques em `iniciar.bat` instalam as dependências (só na primeira vez) e abrem o projeto.

Requisitos: **Node.js 22.13+** e npm. Funciona no Windows, Linux e macOS.

```bash
git clone https://github.com/CodeWhispering/api-task-manager.git
cd api-task-manager
npm install
npm run dev      # API (3007) + console (5173) — abra http://localhost:5173
```

Produção:

```bash
npm run build
npm start        # API e console em http://localhost:3007
```

## Estrutura

```
api-task-manager/
├── server/
│   ├── index.js       # .env, fuso, banco e servidor
│   ├── app.js         # Rotas, token, ETag/If-Match, exportação e importação
│   ├── tasks.js       # Repositório SQLite: tarefas, projetos, visões, estatísticas, importação
│   ├── db.js          # Migrações e transações aninhadas
│   ├── openapi.js     # Especificação OpenAPI 3.1
│   ├── http.js        # Roteador, JSON, CORS, limite de requisições, estáticos
│   └── shared/        # Cadastro rápido e datas (do projeto task-manager)
├── src/               # Console web
└── tests/             # Vitest
```

## Testes

```bash
npm test
```

35 testes:

- repositório com data fixa: visões, atrasadas, busca sem acentos, cadastro rápido, versões e 412, conclusão, reordenação, projetos (nome repetido, arquivamento, remoção movendo ou apagando tarefas), estatísticas, importação da v1 do app e ciclo completo de exportação e importação v2
- API real em porta aleatória: token, 201/204/304/400/404/409/412/422, `ETag`/`If-Match`, filtros, paginação, cadastro rápido, projetos, exportação e importação
- infraestrutura HTTP compartilhada
- console em jsdom contra a API real (num processo separado, com data fixa): pedido do token, painel de requisições, cadastro rápido com pré-visualização, projeto novo, **conflito de versão resolvido pela interface**, conclusão, limpeza e busca

## Capturas de tela

| Projeto com o painel de edição | Mobile |
|---|---|
| ![Projeto](screenshots/project.png) | ![Mobile](screenshots/mobile.png) |

> Tarefas e projetos das capturas são dados de demonstração, criados pelo teste automatizado com a data fixada em 03/12/2026.

## Projetos relacionados

A mesma ideia (o app de tarefas "Pauta") cresceu em três etapas, cada uma mostrando uma camada diferente:

- [#16 Gerenciador de tarefas](https://github.com/CodeWhispering/task-manager): só no navegador: interface, cadastro rápido em linguagem natural e dados guardados no próprio navegador.
- **#28 API de tarefas (este):** o back-end: API REST com SQLite e proteção contra duas edições ao mesmo tempo (ETag/If-Match).
- [#96 Pauta para equipes: tarefas multiusuário](https://github.com/CodeWhispering/team-task-manager): o produto multiusuário: equipes, papéis, atualização ao vivo e junção de edições simultâneas campo a campo.

## Licença

MIT
