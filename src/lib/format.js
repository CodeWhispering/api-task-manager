/** Formatação de prazos e rótulos em português. */
export const PRIORITY_LABEL = { high: 'Alta', medium: 'Média', low: 'Baixa' };
export const VIEW_TITLES = { today: 'Hoje', upcoming: 'Próximos 7 dias', overdue: 'Atrasadas', open: 'Todas abertas', done: 'Concluídas' };

const DAY = 86_400_000;
const utc = (iso) => Date.parse(`${iso}T12:00:00Z`);
const weekdayShort = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' });
const longDate = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** Rótulo do prazo relativo a hoje: "Hoje", "Amanhã", "Atrasada há 2 dias", "sex., 5/12". */
export function dueLabel(due, today) {
  if (!due) return '';
  const diff = Math.round((utc(due) - utc(today)) / DAY);
  if (diff === 0) return 'Hoje';
  if (diff === 1) return 'Amanhã';
  if (diff === -1) return 'Atrasada desde ontem';
  if (diff < 0) return `Atrasada há ${-diff} dias`;
  if (diff < 7) return weekdayShort.format(new Date(utc(due))).replace('.,', ',');
  return due.split('-').reverse().slice(0, 2).join('/') + (due.slice(0, 4) !== today.slice(0, 4) ? `/${due.slice(0, 4)}` : '');
}

export function longToday(today) {
  const s = longDate.format(new Date(utc(today)));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Descrição do que o cadastro rápido entendeu. */
export function describeParsed(parsed, today) {
  if (!parsed?.title) return '';
  const parts = [`“${parsed.title}”`];
  if (parsed.due) parts.push(`prazo ${dueLabel(parsed.due, today).toLowerCase()} (${parsed.due.split('-').reverse().join('/')})`);
  if (parsed.priority) parts.push(`prioridade ${PRIORITY_LABEL[parsed.priority].toLowerCase()}`);
  if (parsed.tags.length) parts.push(parsed.tags.map((t) => `#${t}`).join(' '));
  return parts.join(' · ');
}

export function parseTagInput(text) {
  return String(text ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}
