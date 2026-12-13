import { taskDetails, taskTarget } from './module-views.mjs?v=20261208-mo-progress';
import { UnknownSaveError, isValidDate } from './core.mjs?v=20261208-mo-progress';
import { taskLinkResource, taskLinkTypes, validateTaskLinkUrl } from './task-links.mjs?v=20261128-rf44';
import { examSchedulingChoices, taskPresentationChoices, taskPostponementSessions } from './task-plan.mjs?v=20261208-rf42';
import { excludedSession } from './replanning.mjs?v=20261109-common-preparation';
import { preparationTaskIdentity, taskType } from './preparation-tasks.mjs?v=20261211-preparation-items';

/** A task transaction owns its source/version; it never saves the Unit draft. */
export class TaskEditError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fail = (code, message) => { throw new TaskEditError(code, message); };

export function taskEditTarget(document, row) {
  const id = row.officialTaskId || row.registryTaskId;
  if (id) return document.tasks?.find(task => task.id === id);
  if (Array.isArray(document.tasks)) return null; // An old row cannot bypass a newly reconciled official list.
  // Indices are display positions, not identity: a fresh read may reorder rows.
  const session = document.sessions?.find(session => session.id === row.sessionId);
  const index = session?.activities.findIndex(activity => activity.id === row.activityId) ?? -1;
  if (index < 0) return null;
  const target = taskTarget(session, row.sessionOnly ? 0 : index);
  return row.sessionOnly ? target === session ? target : null : target === session?.activities[index] ? target : null;
}

export function assertTaskRead(loaded, row, active) {
  if (!loaded?.sha || !taskEditTarget(loaded.document, row)) {
    fail('TASK_MISSING', 'La tarea ya no está en su documento de origen. Actualiza la lista antes de continuar.');
  }
  if (active?.path === row.entry.path && (active.blocked || active.sha !== loaded.sha || !equal(active.savedDocument, loaded.document))) {
    fail('TASK_UNIT_STALE', 'La unidad abierta y GitHub tienen versiones distintas o un guardado pendiente de comprobar. Conserva su borrador y revisa la unidad antes de editar esta tarea. No se ha enviado ningún cambio.');
  }
}

function patchDetails(target, patch) {
  for (const [field, value] of Object.entries(patch)) {
    if (field === 'presented') {
      if (value) target.taskPresented = true;
      else {
        delete target.taskPresented;
        delete target.task?.presentedSessionId;
        if (target.task && !Object.keys(target.task).length) delete target.task;
      }
    } else {
      target.task = { ...target.task };
      if (value) target.task[field] = value; else delete target.task[field];
      if (!Object.keys(target.task).length) delete target.task;
    }
  }
}

export function updateTaskIdentity(document, target, type, code, title) {
  const historical = !document.unit;
  const format = historical ? { schemaVersion: document.schemaVersion === 2 ? 3 : 1, tasks: [target] } : document;
  const identity = preparationTaskIdentity(format, { type, code, title }, target.id);
  if (document.tasks.some(task => task.id !== target.id && task.unitCode === target.unitCode
    && task.code === identity.code && (!historical && document.schemaVersion !== 3 || taskType(task) === type))) {
    fail('TASK_IDENTITY', 'Ya existe un elemento con ese código en la unidad.');
  }
  return identity;
}

export function taskTypeChangeIssue(target, type) {
  if (type === taskType(target)) return '';
  if (target.announcement) return 'Este examen tiene un aviso registrado. Revísalo antes de cambiar su tipo.';
  if (target.taskPresented || target.task?.presentedSessionId || target.task?.corrected || target.presentationHistory?.length) {
    return 'Esta actividad ya tiene presentación, corrección o aplazamientos registrados. Revisa su historial antes de cambiar el tipo.';
  }
  return '';
}

export function updateTaskFollowup(target, values) {
  const before = taskDetails(target);
  const patch = Object.fromEntries(Object.keys(before).filter(field => Object.hasOwn(values, field) && values[field] !== before[field]).map(field => [field, values[field]]));
  const dates = ['presentedOn', 'dueOn', 'correctBy'];
  if (dates.some(field => patch[field] && !isValidDate(patch[field]))) fail('TASK_SESSION_DATES', 'Indica fechas válidas para el seguimiento.');
  if (patch.presented === true && !dates.every(field => isValidDate(values[field]))) fail('TASK_SESSION_DATES', 'Confirma las fechas de presentación, entrega y corrección.');
  patchDetails(target, patch);
}

export function mergeTaskFollowup(before, after, local) {
  const patch = {};
  const prior = taskDetails(before), next = taskDetails(after), existing = taskDetails(local);
  for (const field of Object.keys(prior)) {
    if (prior[field] === next[field]) continue;
    if (existing[field] !== prior[field] && existing[field] !== next[field]) fail('TASK_LOCAL_CONFLICT', 'Hay dos cambios distintos en el seguimiento de esta tarea. Revisa ambos borradores.');
    patch[field] = next[field];
  }
  if (patch.presented === false && local.task?.presentedSessionId !== before.task?.presentedSessionId
    && local.task?.presentedSessionId !== undefined) fail('TASK_LOCAL_CONFLICT', 'La sesión real ha cambiado en el borrador de Unidad. Revisa ambos borradores.');
  patchDetails(local, patch);
}

export function updatePlannedTaskSession(document, task, sessionId) {
  if (sessionId === (task.presentation?.sessionId ?? '')) return;
  if (task.taskPresented || task.task?.corrected || task.task?.presentedSessionId) fail('TASK_SESSION_STALE', 'Revisa el seguimiento registrado antes de cambiar la sesión prevista.');
  if (sessionId) {
    const session = document.sessions.find(item => item.id === sessionId);
    if (!session || excludedSession(session) || session.state === 'Impartida') fail('TASK_SESSION_STALE', 'Selecciona una sesión vigente por impartir.');
    const { activityId, ...metadata } = task.presentation ?? {};
    task.presentation = { ...metadata, sessionId };
  } else delete task.presentation;
}

function patchSessionPresentation(document, target, row, values) {
  const command = values.sessionPresentation;
  if (!command) return;
  const { action, sessionId, toSessionId } = command;
  const session = document.sessions?.find(item => item.id === sessionId);
  if (!row.officialTaskId || !session) {
    fail('TASK_SESSION_STALE', 'La tarea o la sesión ya no coincide con la selección. Actualiza la unidad.');
  }
  if (action === 'schedule-exam') {
    if (!examSchedulingChoices(session, document).some(exam => exam.id === target.id)) {
      fail('TASK_SESSION_STALE', 'Elige un examen sin sesión asignada y una sesión vigente por impartir.');
    }
    target.presentation = { sessionId };
    return;
  }
  if (target.type === 'exam') fail('TASK_SESSION_STALE', 'Usa la ficha de programación de este examen.');
  if (action === 'postpone') {
    if (target.taskPresented || target.task?.corrected || target.presentation?.sessionId !== sessionId) {
      fail('TASK_SESSION_STALE', 'Revisa la presentación guardada antes de aplazar esta tarea.');
    }
    if (toSessionId !== null && !taskPostponementSessions(document, session).some(item => item.id === toSessionId)) {
      fail('TASK_SESSION_STALE', 'Elige una sesión posterior vigente de esta UT o deja la tarea pendiente de fecha.');
    }
    if (target.presentationHistory !== undefined && !Array.isArray(target.presentationHistory)) {
      fail('TASK_SESSION_STALE', 'Revisa el historial de esta tarea antes de aplazarla.');
    }
    (target.presentationHistory ??= []).push({ presentation: target.presentation, date: session.date });
    if (toSessionId === null) delete target.presentation;
    else {
      const { activityId, ...presentation } = target.presentation;
      target.presentation = { ...presentation, sessionId: toSessionId };
    }
    return;
  }
  if ((action !== 'add' && action !== 'present') || !taskPresentationChoices(session, document, action).some(task => task.id === target.id)) {
    fail('TASK_SESSION_STALE', 'Revisa la sesión y la preparación de la tarea antes de registrar su presentación.');
  }
  if (values.presented !== true || ![values.presentedOn, values.dueOn, values.correctBy].every(isValidDate)) {
    fail('TASK_SESSION_DATES', 'Confirma las fechas de presentación, entrega y corrección.');
  }
  (target.task ??= {}).presentedSessionId = sessionId;
}

export function assertSessionTaskDraft(loaded, row, command, active) {
  if (!command || active?.path !== row.entry.path) return;
  const saved = taskEditTarget(loaded.document, row);
  const local = taskEditTarget(active.draft, row);
  if (!saved || !local || !equal(taskDetails(saved), taskDetails(local)) || !equal(saved.presentation, local.presentation)
    || !equal(saved.presentationHistory, local.presentationHistory) || saved.task?.presentedSessionId !== local.task?.presentedSessionId) {
    fail('TASK_LOCAL_CONFLICT', 'Esta tarea tiene seguimiento pendiente en Unidad. Guarda o revisa ese borrador para continuar.');
  }
  for (const id of [command.sessionId, command.toSessionId].filter(Boolean)) {
    const before = loaded.document.sessions.find(session => session.id === id);
    const after = active.draft.sessions.find(session => session.id === id);
    if (!before || !after || before.date !== after.date) {
      fail('TASK_LOCAL_CONFLICT', 'La fecha de la sesión ha cambiado en el borrador de Unidad. Revisa ambos borradores antes de continuar.');
    }
  }
}

function resourceShared(document, target, id) {
  const owners = [document.unit, ...(document.tasks ?? []),
    ...(document.sessions ?? []).flatMap(session => [session, ...(session.activities ?? [])])];
  return owners.some(owner => owner !== target && owner?.resourceRefs?.includes(id));
}

function updateTaskReference(target, previousId, nextId) {
  const refs = target.resourceRefs ?? [];
  const updated = previousId ? refs.map(id => id === previousId ? nextId : id) : [...refs, nextId];
  target.resourceRefs = [...new Set(updated.filter(Boolean))];
}

function addLinkResource(document, target, resource, previousId, next) {
  const old = document.resources?.find(item => item.id === resource.id);
  if (old) old.location = { ...old.location, url: next };
  else (document.resources ??= []).push(structuredClone(resource));
  updateTaskReference(target, previousId, resource.id);
}

export function patchTaskLinks(document, target, values, unitDraft, local, linkIds = {}) {
  if (!values) return;
  for (const type of taskLinkTypes) {
    if (!Object.hasOwn(values, type)) continue;
    const previous = taskLinkResource(document, target, type);
    const id = previous?.id;
    const before = previous?.location.url.trim() ?? '';
    const input = values[type];
    if (!validateTaskLinkUrl(input, previous)) fail('TASK_LINK_INVALID', 'Introduce un enlace HTTPS válido, sin datos de inicio de sesión. Los enlaces de OneDrive requieren confirmación desde Recursos.');
    const next = input.trim();
    if (next === before) continue;
    if ((document.resources !== undefined && !Array.isArray(document.resources))
      || (unitDraft?.resources !== undefined && !Array.isArray(unitDraft.resources))
      || (target.resourceRefs !== undefined && !Array.isArray(target.resourceRefs))
      || (local?.resourceRefs !== undefined && !Array.isArray(local.resourceRefs))) {
      fail('TASK_LINK_INVALID', 'Revisa los recursos vinculados a esta tarea antes de editar el enlace.');
    }

    const localLink = local ? taskLinkResource(unitDraft, local, type) : null;
    const localUrl = localLink?.location.url.trim() ?? '';
    if (local && (localLink?.id !== id || (localUrl !== before && localUrl !== next))) {
      fail('TASK_LOCAL_CONFLICT', 'Hay dos cambios distintos en un enlace de esta tarea. Revisa ambos borradores antes de guardar.');
    }
    if (!next) {
      updateTaskReference(target, id, null);
      if (local) updateTaskReference(local, id, null);
      continue;
    }

    const shared = id && (resourceShared(document, target, id) || (local && resourceShared(unitDraft, local, id)));
    const audience = previous?.audience ?? (type === 'assignment' ? 'both' : 'teacher');
    const reusable = !previous && (document.resources ?? []).find(resource => resource.type === type
      && resource.audience === audience && resource.location?.kind === 'https' && resource.location.url === next
      && (!local || equal(unitDraft.resources?.find(item => item.id === resource.id), resource)));
    const resource = reusable || {
      ...previous,
      id: id && !shared ? id : linkIds[type] ?? crypto.randomUUID(),
      title: previous?.title ?? (type === 'assignment' ? 'Enunciado' : 'Aula Virtual'),
      type, audience,
      location: { ...previous?.location, kind: 'https', url: next }
    };
    addLinkResource(document, target, resource, id, next);
    if (local) addLinkResource(unitDraft, local, resource, id, next);
  }
}

export function taskEditSnapshot(loaded, row, values, { unitDraft, local } = {}) {
  const target = taskEditTarget(loaded.document, row);
  if (!target) fail('TASK_MISSING', 'La tarea ya no está en su documento de origen.');
  const before = taskDetails(target);
  const planningOnly = ['postpone', 'schedule-exam'].includes(values.sessionPresentation?.action);
  const patch = planningOnly ? {} : Object.fromEntries(Object.keys(before).filter(field => Object.hasOwn(values, field) && values[field] !== before[field]).map(field => [field, values[field]]));
  const document = structuredClone(loaded.document);
  const changedTarget = taskEditTarget(document, row);
  patchSessionPresentation(document, changedTarget, row, values);
  patchDetails(changedTarget, patch);
  if (!planningOnly) patchTaskLinks(document, changedTarget, values.links, unitDraft, local);
  return { document, patch, before };
}

export function prepareTaskSave(loaded, row, values, active) {
  assertTaskRead(loaded, row, active);
  assertSessionTaskDraft(loaded, row, values.sessionPresentation, active);
  const unitDraft = active?.path === row.entry.path ? structuredClone(active.draft) : null;
  const local = unitDraft ? taskEditTarget(unitDraft, row) : null;
  if (unitDraft && !local) fail('TASK_LOCAL_CONFLICT', 'El borrador de Unidad ha cambiado esta tarea. Revisa allí sus cambios antes de guardar desde Tareas. Ambos borradores se conservan.');
  const { document } = taskEditSnapshot(loaded, row, values, { unitDraft, local });
  if (local) {
    const original = taskEditTarget(loaded.document, row);
    const changed = taskEditTarget(document, row);
    if (values.sessionPresentation) {
      patchSessionPresentation(unitDraft, local, row, values);
    }
    mergeTaskFollowup(original, changed, local);
  }
  return { document, unitDraft };
}

export async function saveTaskDocument(store, prepared, row, sha) {
  const written = await store.save(prepared.document, sha);
  // RegistryStore already rereads and verifies the committed version itself.
  if (row.registryTaskId) return written;
  let confirmed;
  try { confirmed = await store.load(); } catch { throw new UnknownSaveError('verification-failed'); }
  if (confirmed.sha !== written.sha || !equal(confirmed.document, prepared.document)) {
    throw new UnknownSaveError('verification-differs');
  }
  return { ...confirmed, commitSha: written.commitSha };
}
