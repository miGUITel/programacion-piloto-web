// RF 45. A disposable projection of a UT. Never write summaries into the source document.
import { chronologicalSessionRows, excludedSession, resolutionFor, sessionDisplayLabel, sessionPlanningLabel } from './replanning.mjs?v=20261109-common-preparation';
import { isValidDate } from './core.mjs?v=20261208-mo-progress';
import { hasTaskPlan, sessionTaskItems, visiblePlanTasks } from './task-plan.mjs?v=20261208-rf42-ficha';
import { taskTarget } from './module-views.mjs?v=20261213-exam-moodle';

const compact = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const heading = value => compact(value).replace(/^[IVXLCDM]+\.\s+/i, '');
const firstSentence = value => compact(value).split(/(?<=[.!?])\s+|;\s*/)[0];
const shortDate = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const summaryDate = date => shortDate.format(new Date(date + 'T12:00:00Z')).replace('.', '');

// Only the plan, never feedback notes or student progress, can announce a class review.
// Text can describe a review but can never identify a task, set a date or confirm a result.
function reviewText(title, plan, linked) {
  const feedback = plan.match(/^(?:devolver|dar|comentar)\s+(?:el\s+)?(feedback[^:.;]*)/i);
  if (feedback) return 'F' + feedback[1].slice(1);
  const review = /^(?:revisión\b|corrección (?:en (?:clase|grupo)|conjunta)|revisar (?:en clase|las entregas|las soluciones)\b)/i;
  const fromTitle = review.test(title) || /·\s*(?:revisión\b|corregir y consolidar\b)/i.test(title);
  if (!fromTitle && !review.test(plan)) return '';
  const duration = plan.match(/\b\d{1,2}(?:\s*[-–]\s*\d{1,2})?\s*min(?:utos?)?\b/i)?.[0];
  const single = linked.length === 1 && linked[0].task.code;
  const label = single ? 'Revisión ' + single
    : fromTitle ? title : title && /^revisar las soluciones/i.test(plan) ? 'Revisión · ' + title : plan.split(/[.:;]/)[0];
  return duration && !label.includes(duration) ? label + ' · ' + duration.replace(/minutos?/i, 'min') : label;
}

function historyText(doc, session, records) {
  const label = sessionPlanningLabel(doc, session, records).split(' · ').slice(1).join(' · ');
  const resolution = resolutionFor(doc, session, records);
  if (!resolution?.confirmed || !resolution.targets.length) return label;
  const names = resolution.targets.map(t => {
    const target = records.find(r => r.document.unit.id === t.unitId).document;
    const dest = target.sessions.find(s => s.id === t.sessionId);
    const unit = target.unit.id === doc.unit.id ? '' : target.unit.code + ' · ';
    return unit + sessionDisplayLabel(target, dest, records) + ' · ' + summaryDate(dest.date);
  });
  return label + ' en ' + names.join(', ');
}

function taskIndex(records) {
  const byId = new Map();
  for (const { document, entry } of records) {
    for (const task of document.tasks ?? []) {
      // Ignore ambiguous references, even when both titles or codes happen to agree.
      byId.set(task.id, byId.has(task.id) ? null : { task, entry });
    }
  }
  return byId;
}

// A portion can explain a topic as part of a practical exercise. Reuse its heading
// without treating a number, a keyword or a resource name as an official identity.
function topicOf(part) {
  if (part.exam) return '';
  const embedded = part.title.match(/(?:cuaderno|control|ejercicio|práctica)\s+\d+\s*[·:–-]\s*(.+)$/i);
  if (embedded) return embedded[1].split(' + ')[0];
  if (!part.work || !part.linked) return '';
  const clean = part.title.replace(/^(?:tarea\s+)?\d{4}(?:\s*[·:–-]\s*|\s+)/i, '')
    .replace(/^(?:[Cc]ompletar|[Rr]epasar)\s+(?=[A-ZÁÉÍÓÚ]{2})/, '');
  if (/^(?:práctica|ejercicio|tarea|examen|cuaderno|control|recuperación|continuación|cierre|pruebas|registro|retomar|probar|terminar|verificar|comprobar|instalar|comparar|entregar|completar|crear|resolver|aplicar)\b/i.test(clean)) return '';
  return clean;
}

function explanationFor(parts) {
  const topics = parts.filter(p => !p.work).map(p => ({ ...p, subject: p.title }));
  const embedded = parts.filter(p => p.work).map(p => ({ ...p, subject: topicOf(p) })).filter(p => p.subject);
  const first = topics[0];
  // Avoid a housekeeping note or a generic wrap-up when a concrete topic is available.
  const generic = /^(?:\d{4}\s|repaso y cierre|ensayo y dudas|avisos?\b)/i;
  const focus = embedded.find(p => !/^(?:repaso|consolidación|recuperar|práctica|reto|integrar|probar|verificar|afinar|pruebas)\b/i.test(p.subject));
  const main = first && !generic.test(first.subject) ? first : focus ?? first ?? embedded[0];
  if (!main) return null;
  const other = (main.work ? embedded : topics).find(p => p.subject && p.subject !== main.subject && !generic.test(p.subject));
  return { index: main.index, title: main.subject || firstSentence(main.plan),
    detail: other?.subject || firstSentence(main.plan) };
}

function summarizeSession(doc, session, records, byId) {
  const row = { explanation: null, work: null, items: new Map(), reviews: [], deadlines: [] };
  if (excludedSession(session)) {
    row.history = historyText(doc, session, records);
    return row;
  }
  const scheduled = sessionTaskItems(session, doc);
  const official = hasTaskPlan(doc);
  const parts = [];
  for (const [index, a] of session.activities.entries()) {
    const title = heading(a.title), plan = heading(a.planned);
    const linked = (Array.isArray(a.taskRefs) ? a.taskRefs : []).map(id => byId.get(id)).filter(Boolean);
    const review = reviewText(title, plan, linked);
    if (review && !row.reviews.some(r => r.label === review)) row.reviews.push({ label: review, index });
    const planned = scheduled.filter(({ task, status }) => status !== 'postponed' && task.presentation?.activityId === a.id);
    // A reference used only for review is not a new presentation or a continuation.
    const pureReview = review && !planned.length && !/feedback| e inicio | y práctica/i.test(review + ' ' + title);
    if (pureReview) continue;
    const work = Boolean(linked.length || planned.length || a.eventType === 'exam' || (!official && a.eventType === 'task')
      || /^(?:tarea|examen|práctica|trabajo|control|cuaderno|ejercicio|taller|laboratorio|reto)\b/i.test(title));
    const exam = a.eventType === 'exam' || [...linked, ...planned].some(({ task }) => task.type === 'exam')
      || /^examen\b/i.test(title);
    for (const item of [...linked, ...planned]) {
      if (!row.items.has(item.task.id)) row.items.set(item.task.id, { ...item, index, title });
    }
    parts.push({ index, title, plan, work, exam, linked: linked.length > 0 });
  }
  for (const item of scheduled) {
    const id = item.task.id;
    row.items.set(id, { ...row.items.get(id), ...item });
  }
  row.explanation = explanationFor(parts);
  const practice = parts.filter(p => p.work);
  const example = practice.find(p => p.index !== row.explanation?.index && !/recuperaciones/i.test(p.title)) ?? practice[0];
  if (example) {
    const other = !row.items.size && practice.find(p => /^control\b/i.test(p.title) && p !== example);
    row.work = { index: example.index, title: example.title, detail: other?.title || firstSentence(example.plan) };
  }
  return row;
}

function milestones(doc) {
  if (hasTaskPlan(doc)) return visiblePlanTasks(doc).map(task => ({
    task, code: task.code || task.title, sessionId: task.task?.presentedSessionId || task.presentation?.sessionId
  }));
  // Old formats have their own distinct tracking targets, with no official task ID.
  return doc.sessions.flatMap(session => session.activities.flatMap((activity, i) => {
    const task = taskTarget(session, i);
    return task ? [{ task, code: heading(activity.title) || 'Tarea', sessionId: session.id }] : [];
  }));
}

export function unitSessionSummaries(doc, records = []) {
  const sources = [{ document: doc, entry: records.find(r => r.document.unit.id === doc.unit.id)?.entry },
    ...records.filter(r => r.document.module.code === doc.module.code && r.document.unit.id !== doc.unit.id)];
  const byId = taskIndex(sources);
  const ordered = chronologicalSessionRows(doc.sessions).map(r => r.session);
  const rows = new Map(ordered.map(s => [s.id, summarizeSession(doc, s, sources, byId)]));
  const active = ordered.filter(s => !excludedSession(s));
  for (const { task, code, sessionId } of milestones(doc)) {
    const due = isValidDate(task.task?.dueOn) ? task.task.dueOn : '';
    const corrected = task.task?.corrected === true;
    if (!due && !corrected) continue;
    // Keep the exact due date even between classes. A cancelled row never owns a deadline.
    const linked = s => s.id === sessionId || rows.get(s.id).items.has(task.id);
    const anchor = due
      ? active.findLast(s => s.date === due && linked(s)) ?? active.findLast(s => s.date <= due) ?? active[0]
      : active.findLast(linked);
    if (anchor) rows.get(anchor.id).deadlines.push({ code, due, corrected, exam: task.type === 'exam',
      task: hasTaskPlan(doc) ? task : null });
  }
  for (const row of rows.values()) row.deadlines.sort((a, b) => a.due.localeCompare(b.due));
  return rows;
}
