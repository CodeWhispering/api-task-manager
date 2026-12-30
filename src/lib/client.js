/**
 * Cliente da API de tarefas com registro das requisições (para o painel "Requisições")
 * e token opcional.
 */
export class ApiError extends Error {
  constructor(message, { status = 0, code = 'network', details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function createClient({ fetchImpl = (...a) => globalThis.fetch(...a), getToken = () => '', onLog = () => {}, now = () => performance.now() } = {}) {
  async function request(method, path, { body, headers = {} } = {}) {
    const h = { Accept: 'application/json', ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (getToken()) h.Authorization = `Bearer ${getToken()}`;
    const started = now();
    let res;
    try {
      res = await fetchImpl(path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    } catch {
      onLog({ method, path, status: 0, ms: Math.round(now() - started) });
      throw new ApiError('Não foi possível falar com a API. Ela está rodando?');
    }
    onLog({ method, path, status: res.status, ms: Math.round(now() - started) });
    if (res.status === 204) return { data: null, etag: null };
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(data?.error?.message ?? `Erro ${res.status}.`, { status: res.status, code: data?.error?.code, details: data?.error?.details });
    return { data, etag: res.headers.get('etag') };
  }
  return { request };
}
