import { assertPreparationRead, PreparationError, updatePreparationGroup, updateUnitPreparation } from './preparation.mjs?v=20261213-rf25';
import { assertTaskRead, patchTaskLinks, taskEditTarget, taskTypeChangeIssue, updatePlannedTaskSession,
  mergeTaskFollowup, updateTaskFollowup, updateTaskIdentity } from './task-edit.mjs?v=20261213-unified-sheet';
import { taskDetails } from './module-views.mjs?v=20261208-mo-progress';
import { validateDocument, validateTaskRegistry } from './core.mjs?v=20261208-mo-progress';
import { resourceFromInput, resourceIsPrepared, isCommonTeachingResource } from './resources.mjs?v=20261213-unified-sheet';
import { taskType, updatePreparationNote } from './preparation-tasks.mjs?v=20261213-rf25';
import { removalImpact } from './preparation-links.mjs?v=20261109-common-preparation';
import { taskLinkValues } from './task-links.mjs?v=20261128-rf44';

const equal = (before, after) => JSON.stringify(before) === JSON.stringify(after);
function onlyPreparationNoteChanged(before, after) {
  const { preparationNote: beforeNote, ...beforeFields } = before;
  const { preparationNote: afterNote, ...afterFields } = after;
  return afterNote !== beforeNote && equal(afterFields, beforeFields);
}
function conflict() {
  throw new PreparationError('PREPARATION_LOCAL_CONFLICT', 'Hay dos cambios distintos en la ficha y en el borrador de Unidad. Revisa ambos borradores antes de guardar.');
}

export function editedTaskLinks(document, task, proposed) {
  const displayed = taskLinkValues(document, task);
  return Object.fromEntries(Object.entries(proposed ?? {}).filter(([type, value]) =>
    (typeof value === 'string' ? value.trim() : value) !== displayed[type]
  ));
}

function mergeFields(before, after, local, keys = new Set([...Object.keys(before), ...Object.keys(after)])) {
  for (const key of keys) {
    if (equal(before[key], after[key]) || equal(local[key], after[key])) continue;
    if (!equal(local[key], before[key])) conflict();
    if (Object.hasOwn(after, key)) local[key] = structuredClone(after[key]); else delete local[key];
  }
}

function rebaseDetails(before, after, local) {
  mergeTaskFollowup(before, after, local);
  mergeFields(before, after, local, ['code', 'title', 'type', 'examPart', 'preparation', 'preparationNote', 'presentation', 'resourceRefs']);
}

function readiness(item, ready, previousReady) {
  if (ready !== previousReady) item.preparation = ready ? 'ready' : 'draft';
}

function changeType(document, task, input) {
  const { type, resourceIds = task.resourceRefs ?? [] } = input;
  const issue = taskTypeChangeIssue(task, type);
  if (issue) throw new PreparationError('PREPARATION_INVALID', issue);
  const incompatible = type === 'exam' ? 'assignment' : 'exam';
  if (document.resources?.some(resource => resource.type === incompatible && resourceIds.includes(resource.id))) {
    throw new PreparationError('PREPARATION_INVALID', 'Revisa los recursos asociados y desmarca los que correspondan al tipo anterior.');
  }
  task.type = type;
}

export function updateSheetTask(document, task, input, { isNew = false } = {}) {
  const oldType = taskType(task);
  const { type, code, title } = input;
  Object.assign(task, updateTaskIdentity(document, task, type, code, title));
  if (type !== oldType) changeType(document, task, input);
  if (input.examPart && type === 'exam') task.examPart = input.examPart;
  else delete task.examPart;
  readiness(task, input.prepared, task.preparation === 'ready');
  updatePreparationNote(task, input.preparationNote);
  if (input.resourceIds && !equal(task.resourceRefs ?? [], input.resourceIds)) task.resourceRefs = [...input.resourceIds];
  if (document.unit && !isNew) updatePlannedTaskSession(document, task, input.sessionId);
  if (input.tracking) updateTaskFollowup(task, input.tracking);
}

function verify(document, entry, historical) {
  const errors = historical ? validateTaskRegistry(document, entry.moduleCode) : validateDocument(document, entry);
  if (errors.length) throw new PreparationError('PREPARATION_INVALID', errors[0]);
}

function rebaseTask(before, task, local, document, draft) {
  if (!local) conflict();
  if (before.type !== task.type && taskTypeChangeIssue(local, task.type)) conflict();
  if (!equal(before.presentation, task.presentation)) {
    if (!equal(taskDetails(before), taskDetails(local)) || before.task?.presentedSessionId !== local.task?.presentedSessionId) conflict();
    const savedSession = document.sessions.find(session => session.id === task.presentation?.sessionId);
    if (savedSession) {
      const localSession = draft.sessions.find(session => session.id === savedSession.id);
      if (!localSession || localSession.date !== savedSession.date || localSession.state !== savedSession.state) conflict();
    }
  }
  rebaseDetails(before, task, local);
}

export function prepareActivitySheetSave(loaded, row, input, active, records = []) {
  assertTaskRead(loaded, row, active);
  const previous = loaded.document;
  const document = structuredClone(previous);
  const unitDraft = active?.path === row.entry.path ? structuredClone(active.draft) : null;
  const before = taskEditTarget(previous, row), task = taskEditTarget(document, row);
  const local = unitDraft ? taskEditTarget(unitDraft, row) : null;
  if (unitDraft && !local) conflict();
  updateSheetTask(document, task, input);
  const changedType = taskType(task) !== taskType(before);
  if (document.unit && changedType && removalImpact(previous, task.id, records).some(link => link.unitId !== document.unit.id)) {
    throw new PreparationError('PREPARATION_INVALID', 'Esta actividad continúa en otra UT. Revisa esas sesiones antes de cambiar su tipo.');
  }
  if (local) rebaseTask(before, task, local, document, unitDraft);

  // Compare with the fields filled on opening the sheet, before applying the selection.
  patchTaskLinks(document, task, editedTaskLinks(previous, before, input.links), unitDraft, local);
  if (document.unit) {
    const groups = new Set([taskType(before), taskType(task)].map(type => type === 'exam' ? 'exam' : 'tasks'));
    if (task.preparation !== before.preparation || task.type !== before.type) {
      for (const group of groups) {
        updatePreparationGroup(document, group);
        if (unitDraft) updatePreparationGroup(unitDraft, group);
      }
    }
    if (!onlyPreparationNoteChanged(before, task) || !equal(document.resources, previous.resources)) {
      refreshPreparation(document, unitDraft, previous, records);
    }
  }
  verify(document, row.entry, Boolean(row.registryTaskId));
  return { document, unitDraft };
}

export function updateSheetResource(document, item, input, id) {
  const preparation = input.prepared ? 'ready' : 'draft';
  const updated = resourceFromInput({
    ...input, preparation: item && resourceIsPrepared(document, item) === input.prepared ? undefined : preparation,
  }, id, item, { allowMissingDestination: true });
  updatePreparationNote(updated, input.preparationNote);
  return updated;
}

export function prepareMaterialSheetSave(loaded, entry, id, input, active, records = []) {
  assertPreparationRead(loaded, entry, active);
  const previous = loaded.document;
  const document = structuredClone(previous);
  const unitDraft = active?.path === entry.path ? structuredClone(active.draft) : null;
  const resource = previous.resources?.find(item => item.id === id);
  if (!resource) throw new PreparationError('PREPARATION_MISSING', 'El recurso ya no está en la lista de la unidad.');
  const updated = updateSheetResource(document, resource, input, id);
  const wasCommon = Boolean(previous.unit.commonResourceRefs?.includes(id));
  const isCommon = Boolean(input.common && isCommonTeachingResource(updated));
  const apply = candidate => {
    const current = candidate.resources?.find(item => item.id === id);
    if (!current) conflict();
    mergeFields(resource, updated, current);
    const common = candidate.unit.commonResourceRefs ?? [];
    if ((!isCommonTeachingResource(updated) || wasCommon !== isCommon) && isCommon !== common.includes(id)) {
      const next = isCommon ? [...common, id] : common.filter(ref => ref !== id);
      if (next.length) candidate.unit.commonResourceRefs = next; else delete candidate.unit.commonResourceRefs;
    }
    for (const task of candidate.tasks ?? []) {
      const taskBefore = previous.tasks?.find(item => item.id === task.id);
      if (!taskBefore) continue;
      const linked = Boolean(taskBefore.resourceRefs?.includes(id)), selected = input.taskIds.includes(task.id);
      if (linked === selected || Boolean(task.resourceRefs?.includes(id)) === selected) continue;
      task.resourceRefs = selected ? [...(task.resourceRefs ?? []), id] : task.resourceRefs.filter(ref => ref !== id);
    }
  };
  apply(document);
  if (unitDraft) apply(unitDraft);
  if (!onlyPreparationNoteChanged(resource, updated)
    || !equal(previous.unit.commonResourceRefs, document.unit.commonResourceRefs)
    || !equal(previous.tasks, document.tasks)) {
    refreshPreparation(document, unitDraft, previous, records);
  }
  verify(document, entry, false);
  return { document, unitDraft };
}

function refreshPreparation(document, unitDraft, previous, records) {
  updateUnitPreparation(document, records);
  if (!unitDraft) return;
  for (const [index, saved] of (document.tasks ?? []).entries()) {
    const old = previous.tasks[index];
    if (saved.approved === old.approved) continue;
    const local = unitDraft.tasks.find(task => task.id === saved.id);
    if (local) mergeFields({ approved: old.approved }, { approved: saved.approved }, local);
  }
  updateUnitPreparation(unitDraft, records);
}
