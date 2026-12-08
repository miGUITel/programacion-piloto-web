/** Official tasks are explicitly authored, never inferred from session or portion titles. */
import { chronologicalSessionRows, excludedSession } from './replanning.mjs?v=20261109-common-preparation';

export const hasTaskPlan = document => Array.isArray(document?.tasks);
export const visiblePlanTasks = document => !hasTaskPlan(document) ? [] : document.tasks.filter(task =>
  (typeof task.approved === 'boolean' ? task.approved : document.schemaVersion !== 3 && document.unit.preparation === 'ready') || task.taskPresented === true || task.task?.corrected === true);
export const plannedSessionTasks = (session, document) => !hasTaskPlan(document) ? [] : document.tasks.filter(task => task.presentation?.sessionId === session.id);
export const visibleSessionTasks = (session, document) => visiblePlanTasks(document).filter(task => task.presentation?.sessionId === session.id);

function actualTaskSession(task) {
  return task.type !== 'exam' && task.taskPresented === true ? task.task?.presentedSessionId : undefined;
}

export function sessionTaskItems(session, document) {
  return (document.tasks ?? []).flatMap(task => {
    if (actualTaskSession(task) === session.id) return [{ task, status: 'presented' }];
    if (task.presentation?.sessionId === session.id) return [{ task, status: 'planned' }];
    if (Array.isArray(task.presentationHistory) && task.presentationHistory.some(item => item?.presentation?.sessionId === session.id)) {
      return [{ task, status: 'postponed' }];
    }
    return [];
  });
}

export function taskPresentationChoices(session, document, action) {
  if (action === 'manage') return sessionTaskItems(session, document)
    .filter(({ task, status }) => task.type !== 'exam' && status !== 'postponed').map(({ task }) => task);
  if (!['add', 'present'].includes(action) || excludedSession(session)) return [];
  return visiblePlanTasks(document).filter(task => task.type !== 'exam' && !task.taskPresented && !task.task?.corrected && (action === 'add'
    ? task.preparation === 'ready' && task.presentation?.sessionId !== session.id
    : task.presentation?.sessionId === session.id));
}

export function taskPostponementSessions(document, source) {
  const startsAfter = session => session.date > source.date || (session.date === source.date && session.activities[0].start > source.activities[0].start);
  return chronologicalSessionRows(document.sessions).map(({ session }) => session)
    .filter(session => startsAfter(session) && !excludedSession(session) && session.state !== 'Impartida');
}

export function canScheduleExam(session) {
  return Boolean(session && !excludedSession(session) && session.state !== 'Impartida');
}

export function examSchedulingChoices(session, document) {
  if (!canScheduleExam(session)) return [];
  return visiblePlanTasks(document).filter(task => task.type === 'exam' && !Object.hasOwn(task, 'presentation')
    && task.taskPresented !== true && task.task?.corrected !== true);
}

export function taskHeading(moduleCode, code, title) {
  return `${moduleCode} · ${code || 'Sin código'} · ${title}`;
}
