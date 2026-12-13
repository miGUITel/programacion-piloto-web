/** Individual preparation belongs to each official task, independently of its follow-up. */
export const taskType = task => task.type || 'task';

export function updatePreparationNote(item, note) {
  if (note === undefined || note === item.preparationNote) return;
  if (typeof note !== 'string') throw new Error('La nota de preparación debe ser texto.');
  if (note.trim()) item.preparationNote = note;
  else delete item.preparationNote;
}

export function taskRemovalIssue(document, id) {
  return document.tasks?.some(task => task.id === id) ? '' : 'El elemento ya no está en la lista oficial. Actualiza la preparación antes de eliminarlo.';
}
export function taskPreparationGroups(document) {
  return Object.fromEntries([['tasks', 'task'], ['exam', 'exam']].map(([key, type]) => {
    const items = (document.tasks ?? []).filter(task => taskType(task) === type);
    const ready = items.filter(task => task.preparation === 'ready').length;
    const state = !items.length && document.unit.resourcePreparation?.[key] === 'No aplica' ? 'No aplica'
      : items.length && ready === items.length ? 'Listo' : ready ? 'En proceso' : 'Sin mirar';
    return [key, { items, ready, total: items.length, state }];
  }));
}

export function taskAdditionIssue(document) {
  if (Array.isArray(document.tasks)) return '';
  const legacy = item => ['task', 'exam'].includes(item.eventType) || ['task', 'exam'].includes(item.kind)
    || item.eventTypes?.some(type => ['task', 'exam'].includes(type))
    || Object.hasOwn(item, 'taskPresented') || Object.hasOwn(item, 'task') || Object.hasOwn(item, 'examAnnouncedFor');
  return document.sessions.some(session => legacy(session) || session.activities.some(legacy))
    ? 'Esta UT conserva tareas o exámenes en sus sesiones. Hay que conciliar esa lista antes de añadir elementos oficiales, para conservar su seguimiento.' : '';
}

export function preparationTaskIdentity(document, input, id) {
  const previous = document.tasks?.find(task => task.id === id);
  const code = input.code === previous?.code ? input.code : input.code?.trim();
  const title = input.title === previous?.title ? input.title : input.title?.trim();
  const type = input.type;
  if (!['task', 'exam'].includes(type) || !code || /[\r\n]/.test(code) || !title) throw new Error('Indica tipo, código oficial y título.');
  if (document.schemaVersion !== 3 && !(type === 'exam' ? /^\d{2}(?:\d{2}|te|ex|ia)?$/ : /^\d{4}$/).test(code)) throw new Error(type === 'exam' ? 'El código de examen debe tener dos o cuatro cifras, o dos cifras seguidas de te, ex o ia.' : 'El código de tarea debe tener cuatro cifras en esta UT.');
  return { code, title };
}

export function createPreparationTask(document, input, id) {
  const issue = taskAdditionIssue(document); if (issue) throw new Error(issue);
  const { code, title } = preparationTaskIdentity(document, input, id), type = input.type;
  if ((document.tasks ?? []).some(task => task.code === code && (document.schemaVersion !== 3 || taskType(task) === type))) throw new Error('Ya existe un elemento con ese código. Revisa la lista.');
  const ids = [document.unit.id, ...document.sessions.flatMap(session => [session.id, ...session.activities.map(activity => activity.id)]), ...(document.tasks ?? []).map(task => task.id)];
  if (typeof id !== 'string' || !id.trim() || ids.includes(id)) throw new Error('No se ha podido crear una identidad nueva. Vuelve a añadir el elemento.');
  const task = { id, code, title, type, approved: true, preparation: 'draft' };
  updatePreparationNote(task, input.preparationNote);
  if (input.examPart) {
    if (type !== 'exam' || !['test', 'practical', 'both'].includes(input.examPart)) throw new Error('La parte del examen debe ser Test, Práctico o Test y práctico.');
    task.examPart = input.examPart;
  }
  if (input.sessionId) {
    if (!document.sessions.some(session => session.id === input.sessionId)) throw new Error('Selecciona una sesión de esta UT o deja la presentación sin asignar.');
    task.presentation = { sessionId: input.sessionId };
  }
  return task;
}
