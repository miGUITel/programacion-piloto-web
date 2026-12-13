/** RF 28: preparation is derived from resources, never manual session checks. */
import { sessionPreparation } from './session-preparation.mjs?v=20261213-unified-sheet';
import { taskPreparationGroups, createPreparationTask, preparationTaskIdentity, taskRemovalIssue, taskType } from './preparation-tasks.mjs?v=20261211-preparation-items';
import { detachTaskLinks, sameTaskLinks } from './preparation-links.mjs?v=20261109-common-preparation';
import { applyPreparationResources, mergePreparationResources } from './preparation-resources.mjs?v=20261213-unified-sheet';
import { materialPreparationState, resourcePreparationGroup, validateCommonPreparationResources } from './resources.mjs?v=20261213-unified-sheet';
import { sessionDisplayLabel } from './replanning.mjs?v=20261109-common-preparation';
import { patchTaskLinks, updateTaskFollowup } from './task-edit.mjs?v=20261213-unified-sheet';
export const preparationMaterials = ['ppt', 'web', 'tasks', 'exam'];
export const preparationLabels = { pending: 'Pendiente', draft: 'En preparación', 'exam-pending': 'Examen pendiente', ready: 'Preparada' };
export const materialLabels = { ppt: 'PPT', web: 'Web', tasks: 'Tareas', exam: 'Examen' };
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export class PreparationError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new PreparationError(code, message); };

export function preparationValues(document) {
  return { materials: Object.fromEntries(preparationMaterials.map(key => [key, document.unit.resourcePreparation?.[key] ?? ''])),
    commonResourceRefs: [...(document.unit.commonResourceRefs ?? [])],
    commonResourceExceptions: document.sessions.filter(session => session.useCommonResources === false).map(session => session.id),
    examParts: Object.fromEntries((document.tasks ?? []).filter(task => task.type === 'exam').map(task => [task.id, task.examPart ?? ''])),
    tasks: Object.fromEntries((document.tasks ?? []).map(task => [task.id, task.preparation ?? ''])),
    additions: [], removals: [], taskEdits: [], resourceChanges: [], resourceRemovals: [], resetMaterialGroups: [] };
}

export function preparationSummary(document, records = []) {
  const groups = taskPreparationGroups(document);
  const complete = state => state === 'Listo' || state === 'No aplica';
  const materialStates = preparationMaterials.map(key => [key, groups[key]?.state ?? materialPreparationState(document, key)]);
  const materials = materialStates.filter(([, state]) => complete(state)).length;
  const sessionDetails = document.sessions.map(session => sessionPreparation(document, session, records));
  const activeSessions = sessionDetails.filter(session => !session.excluded);
  const sessions = activeSessions.filter(session => session.ready).length;
  const total = activeSessions.length;
  const excluded = sessionDetails.length - total;
  const unlinked = activeSessions.filter(session => !session.known).length;
  const teachingReady = ['ppt','web'].every(key => materialPreparationState(document, key) === 'Listo')
    && complete(groups.tasks.state) && total > 0 && !unlinked
    && activeSessions.every(session => session.dependencies.every(item => item.kind === 'exam' || item.ready));
  const examMissing = groups.exam.items.filter(task => task.preparation !== 'ready');
  const state = materials === 4 && total > 0 && sessions === total ? 'ready'
    : teachingReady && groups.exam.total > 0 && (examMissing.length || sessionDetails.some(session => session.missing.some(item => item.kind === 'exam'))) ? 'exam-pending'
    : materialStates.some(([, state]) => state === 'Listo') || groups.tasks.ready > 0 || groups.exam.ready > 0
      || (document.resources ?? []).some(resource => resourcePreparationGroup(resource) && resource.preparation === 'ready')
      || sessionDetails.some(session => session.dependencies.some(item => item.ready)) ? 'draft' : 'pending';
  const blockers = [];
  if (unlinked) {
    const labels = document.sessions.filter((_, index) => !sessionDetails[index].known && !sessionDetails[index].excluded)
      .map(session => sessionDisplayLabel(document, session, records));
    blockers.push(`${labels.slice(0, 3).join(', ')}${labels.length > 3 ? ` y ${labels.length - 3} más` : ''} sin recursos vinculados`);
  }
  const pendingMaterials = materialStates.filter(([, state]) => !complete(state)).map(([key]) => materialLabels[key]);
  if (pendingMaterials.length) blockers.push(`Falta revisar ${pendingMaterials.join(', ')}`);
  const pendingSessions = document.sessions.filter((_, index) => sessionDetails[index].known && sessionDetails[index].missing.length);
  if (pendingSessions.length && state !== 'exam-pending') {
    const labels = pendingSessions.map(session => sessionDisplayLabel(document, session, records));
    blockers.push(`${labels.slice(0, 3).join(', ')}${labels.length > 3 ? ` y ${labels.length - 3} más` : ''} con recursos pendientes`);
  }
  const detail = state === 'exam-pending' ? 'Falta preparar: ' + [...new Set([
    ...examMissing.map(task => `Examen ${task.code} · ${task.title}`),
    ...sessionDetails.flatMap(session => session.missing.filter(item => item.kind === 'exam').map(item => item.label)),
  ])].join('; ') : blockers.join(' · ');
  return { state, label: preparationLabels[state], materials, sessions, total, excluded, groups, sessionDetails, unlinked, detail };
}

export function assertPreparationRead(loaded, entry, active) {
  if (!loaded?.sha || loaded.document?.unit?.id !== entry.unitId) fail('PREPARATION_MISSING', 'La unidad ya no coincide con su documento. Actualiza la lista.');
  if (active?.path === entry.path && (active.blocked || active.sha !== loaded.sha || !equal(active.savedDocument, loaded.document))) {
    fail('PREPARATION_STALE', 'La unidad abierta y GitHub tienen versiones distintas o un guardado pendiente de comprobar. Conserva sus notas y revisa la unidad antes de guardar preparación.');
  }
}

export function preparationSnapshot(document, values, records = []) {
  const result = structuredClone(document);
  const original = preparationValues(document);
  for (const key of ['ppt', 'web']) {
    const value = values.materials[key];
    if (!['', 'Sin mirar', 'En proceso', 'Listo'].includes(value)) fail('PREPARATION_INVALID', 'Revisa el estado de los materiales.');
    if (value === original.materials[key]) continue;
    result.unit.resourcePreparation ??= {};
    if (value) result.unit.resourcePreparation[key] = value; else delete result.unit.resourcePreparation[key];
  }
  if (result.unit.resourcePreparation && !Object.keys(result.unit.resourcePreparation).length) delete result.unit.resourcePreparation;
  const selectedCommonRefs = values.commonResourceRefs ?? original.commonResourceRefs;
  const exceptions = values.commonResourceExceptions ?? original.commonResourceExceptions;
  if (!Array.isArray(selectedCommonRefs) || !Array.isArray(exceptions) || new Set(exceptions).size !== exceptions.length
    || exceptions.some(id => !result.sessions.some(session => session.id === id))) fail('PREPARATION_INVALID', 'Revisa los materiales comunes y sus excepciones.');
  for (const session of result.sessions) {
    if (exceptions.includes(session.id)) session.useCommonResources = false;
    else if (session.useCommonResources === false) delete session.useCommonResources;
  }
  if (!equal(Object.keys(values.tasks).sort(), (document.tasks ?? []).map(task => task.id).sort())) fail('PREPARATION_INVALID', 'La lista de tareas ha cambiado. Revisa la unidad.');
  const examParts = values.examParts ?? original.examParts;
  if (!equal(Object.keys(examParts).sort(), Object.keys(original.examParts).sort())) fail('PREPARATION_INVALID', 'La lista de exámenes ha cambiado. Revisa la unidad.');
  for (const task of result.tasks ?? []) {
    const value = values.tasks[task.id];
    if (!['', 'draft', 'ready'].includes(value)) fail('PREPARATION_INVALID', 'Revisa la preparación de las tareas.');
    if (value === original.tasks[task.id]) continue;
    if (value) task.preparation = value; else delete task.preparation;
  }
  for (const task of result.tasks ?? []) if (task.type === 'exam') {
    const value = examParts[task.id];
    if (!['', 'test', 'practical', 'both'].includes(value)) fail('PREPARATION_INVALID', 'Revisa la parte de cada examen.');
    if (value === original.examParts[task.id]) continue;
    if (value) task.examPart = value; else delete task.examPart;
  }
  const taskEdits = values.taskEdits ?? [];
  if (new Set(taskEdits.map(edit => edit.id)).size !== taskEdits.length
    || taskEdits.some(edit => !document.tasks?.some(task => task.id === edit.id))) {
    fail('PREPARATION_INVALID', 'Revisa los elementos seleccionados para editar.');
  }
  try {
    for (const edit of taskEdits) {
      const task = result.tasks.find(task => task.id === edit.id);
      Object.assign(task, preparationTaskIdentity(document, { ...edit, type: taskType(task) }, edit.id));
      if (Object.hasOwn(edit, 'resourceRefs')) task.resourceRefs = [...edit.resourceRefs];
    }
  } catch (error) { fail('PREPARATION_INVALID', error.message); }
  const removals = values.removals ?? [];
  if (!Array.isArray(removals) || new Set(removals).size !== removals.length || removals.some(id => !document.tasks?.some(task => task.id === id))) fail('PREPARATION_INVALID', 'Revisa los elementos seleccionados para eliminar.');
  for (const id of removals) {
    const issue = taskRemovalIssue(document, id); if (issue) fail('PREPARATION_INVALID', issue);
  }
  // Keep an empty official list: removing it would reactivate historical session markers.
  if (removals.length) {
    detachTaskLinks(result, removals);
    result.tasks = result.tasks.filter(task => !removals.includes(task.id));
  }
  for (const addition of values.additions) {
    if (document.tasks?.some(task => task.id === addition.id)) fail('PREPARATION_INVALID', 'Una nueva tarea no puede reutilizar una identidad anterior.');
    let task;
    try { task = createPreparationTask(result, { ...addition, sessionId: addition.presentation?.sessionId }, addition.id); }
    catch (error) { fail('PREPARATION_INVALID', error.message); }
    if (!['draft', 'ready'].includes(addition.preparation)) fail('PREPARATION_INVALID', 'Revisa la preparación del nuevo elemento.');
    task.preparation = addition.preparation;
    if (addition.resourceRefs?.length) task.resourceRefs = [...addition.resourceRefs];
    if (addition.tracking) updateTaskFollowup(task, addition.tracking);
    (result.tasks ??= []).push(task);
  }
  if (taskEdits.length) {
    const taskCodes = (result.tasks ?? []).map(task => document.schemaVersion === 3 ? JSON.stringify([task.type, task.code]) : task.code);
    if (new Set(taskCodes).size !== taskCodes.length) fail('PREPARATION_INVALID', 'Ya existe un elemento con ese código. Revisa la lista.');
  }
  const commonRefs = applyPreparationResources(result, values, selectedCommonRefs, fail);
  for (const resource of result.resources ?? []) {
    if (values.resetMaterialGroups?.includes(resourcePreparationGroup(resource))) delete resource.preparation;
  }
  if (!equal(commonRefs, original.commonResourceRefs)) {
    if (commonRefs.length) result.unit.commonResourceRefs = [...commonRefs]; else delete result.unit.commonResourceRefs;
  }
  const resourceErrors = [];
  validateCommonPreparationResources(result, resourceErrors);
  if (resourceErrors.length) fail('PREPARATION_INVALID', 'Revisa los materiales comunes seleccionados.');
  applyStagedTaskLinks(result, values);
  for (const key of ['tasks', 'exam']) updatePreparationGroup(result, key, (values.materials[key] ?? original.materials[key]) === 'No aplica');
  updateUnitPreparation(result, records, true);
  return result;
}

export function updatePreparationGroup(document, key, noAplica = document.unit.resourcePreparation?.[key] === 'No aplica') {
  if (noAplica) (document.unit.resourcePreparation ??= {})[key] = 'No aplica';
  else if (document.unit.resourcePreparation?.[key] === 'No aplica') document.unit.resourcePreparation[key] = 'Sin mirar';
  const group = taskPreparationGroups(document)[key];
  if (group.total || Object.hasOwn(document.unit.resourcePreparation ?? {}, key)) (document.unit.resourcePreparation ??= {})[key] = group.state;
}

export function updateUnitPreparation(document, records, persistLegacyVisibility = false) {
  const state = preparationSummary(document, records).state;
  const before = document.unit.preparation;
  const value = state === 'pending' ? undefined : state === 'ready' ? 'ready' : 'draft';
  // An old unit's implicit approval depends on its previously stored readiness.
  if (document.schemaVersion !== 3 && (persistLegacyVisibility || (before === 'ready') !== (value === 'ready'))) {
    for (const task of document.tasks ?? []) if (typeof task.approved !== 'boolean') task.approved = before === 'ready';
  }
  if (value) document.unit.preparation = value;
  else delete document.unit.preparation;
}

function mergePreparationField(target, before, after, key) {
  if (equal(before?.[key], after?.[key])) return;
  if (!equal(target[key], before?.[key]) && !equal(target[key], after?.[key])) fail('PREPARATION_LOCAL_CONFLICT', 'Hay dos cambios distintos en el mismo dato de preparación. Revisa ambos borradores; no se ha enviado ninguno.');
  if (Object.hasOwn(after, key)) target[key] = structuredClone(after[key]); else delete target[key];
}

export function prepareTaskReadinessSave(loaded, entry, id, active, records = [], ready = true) {
  assertPreparationRead(loaded, entry, active);
  const original = loaded.document;
  const document = structuredClone(original);
  const item = document.tasks?.find(item => item.id === id);
  if (!item) fail('PREPARATION_MISSING', 'El elemento ya no está en la lista de la unidad.');
  const before = original.tasks.find(item => item.id === id);
  const unitDraft = active?.path === entry.path ? structuredClone(active.draft) : null;
  if ((item.preparation === 'ready') === ready) return { document, unitDraft };
  item.preparation = ready ? 'ready' : 'draft';
  const group = taskType(item) === 'exam' ? 'exam' : 'tasks';
  updatePreparationGroup(document, group);
  updateUnitPreparation(document, records);

  if (!unitDraft) return { document, unitDraft };
  const local = unitDraft.tasks?.find(item => item.id === id);
  if (!local || local.type !== item.type) fail('PREPARATION_LOCAL_CONFLICT', 'El elemento ha cambiado en el borrador de Unidad. Revisa ese borrador antes de guardar su preparación.');
  mergePreparationField(local, before, item, 'preparation');
  for (const [index, saved] of (document.tasks ?? []).entries()) {
    const previous = original.tasks[index];
    if (saved.approved === previous.approved) continue;
    const target = unitDraft.tasks.find(item => item.id === saved.id);
    if (target) mergePreparationField(target, previous, saved, 'approved');
  }
  updatePreparationGroup(unitDraft, group);
  updateUnitPreparation(unitDraft, records);
  return { document, unitDraft };
}

export function preparePreparationSave(loaded, entry, values, active, records = []) {
  assertPreparationRead(loaded, entry, active);
  const document = preparationSnapshot(loaded.document, values, records);
  let unitDraft = null;
  if (active?.path === entry.path) {
    unitDraft = structuredClone(active.draft);
    const before = loaded.document;
    // Sources are a single logical transaction; local notes and task tracking stay pending.
    const withoutExamParts = value => { const { examParts, ...rest } = preparationValues(value); return rest; };
    const localValues = withoutExamParts(unitDraft), beforeValues = withoutExamParts(before);
    if (!equal(localValues, beforeValues) && !equal(localValues, withoutExamParts(document))) fail('PREPARATION_LOCAL_CONFLICT', 'La preparación también tiene cambios locales en Unidad. Revisa ambos borradores antes de guardar.');
    for (const id of values.removals ?? []) {
      const original = before.tasks.find(task => task.id === id), local = unitDraft.tasks?.find(task => task.id === id);
      if ((local && !equal(local, original)) || !sameTaskLinks(before, unitDraft, id)) fail('PREPARATION_LOCAL_CONFLICT', 'El elemento que quieres eliminar tiene cambios o vínculos pendientes en Unidad. Revisa su borrador antes de eliminarlo; no se ha enviado ningún cambio.');
    }
    mergePreparationResources(unitDraft, before, document, values, fail);
    for (const resource of document.resources ?? []) {
      if (!values.resetMaterialGroups?.includes(resourcePreparationGroup(resource))) continue;
      const previous = before.resources?.find(item => item.id === resource.id);
      const local = unitDraft.resources?.find(item => item.id === resource.id);
      if (local && previous) mergePreparationField(local, previous, resource, 'preparation');
    }
    if (values.removals?.length) {
      detachTaskLinks(unitDraft, values.removals);
      unitDraft.tasks = (unitDraft.tasks ?? []).filter(task => !values.removals.includes(task.id));
    }
    mergePreparationField(unitDraft.unit, before.unit, document.unit, 'resourcePreparation');
    mergePreparationField(unitDraft.unit, before.unit, document.unit, 'preparation');
    mergePreparationField(unitDraft.unit, before.unit, document.unit, 'commonResourceRefs');
    for (const [index, session] of document.sessions.entries()) {
      const previous = before.sessions[index];
      if (session.useCommonResources === previous.useCommonResources) continue;
      const target = unitDraft.sessions.find(item => item.id === session.id);
      if (!target) fail('PREPARATION_LOCAL_CONFLICT', 'Una sesión con cambios de materiales comunes ya no está en el borrador de Unidad.');
      mergePreparationField(target, previous, session, 'useCommonResources');
    }
    for (const task of document.tasks ?? []) {
      const original = before.tasks?.find(item => item.id === task.id);
      const target = unitDraft.tasks?.find(item => item.id === task.id);
      if (!original) {
        if (target && !equal(target, task)) fail('PREPARATION_LOCAL_CONFLICT', 'El borrador de Unidad contiene otro elemento con esa identidad. Conserva ambos borradores.');
        if (!target) (unitDraft.tasks ??= []).push(structuredClone(task));
        continue;
      }
      const fields = ['approved', 'preparation', 'examPart', 'code', 'title'];
      const remainingRefs = original.resourceRefs?.filter(id => !values.resourceRemovals?.includes(id));
      const changedRefs = !equal(remainingRefs, task.resourceRefs);
      if (!target && (changedRefs || fields.some(key => !equal(original[key], task[key])))) fail('PREPARATION_LOCAL_CONFLICT', 'La lista de tareas ha cambiado en el borrador de Unidad. Revisa antes de guardar.');
      if (target) {
        for (const key of fields) mergePreparationField(target, original, task, key);
        if (changedRefs) mergePreparationField(target, { resourceRefs: remainingRefs }, task, 'resourceRefs');
      }
    }
  }
  if (unitDraft) {
    const newRefs = new Set(values.additions.flatMap(addition => document.tasks.find(task => task.id === addition.id)?.resourceRefs ?? []));
    const originalResources = new Set((loaded.document.resources ?? []).map(resource => resource.id));
    for (const resource of document.resources ?? []) if (newRefs.has(resource.id) && !originalResources.has(resource.id)) {
      const local = unitDraft.resources?.find(item => item.id === resource.id);
      if (local && !equal(local, resource)) fail('PREPARATION_LOCAL_CONFLICT', 'Existe un recurso diferente con la misma identidad en Unidad.');
      if (!local) (unitDraft.resources ??= []).push(structuredClone(resource));
    }
  }
  return { document, unitDraft };
}

function applyStagedTaskLinks(document, values) {
  for (const edit of values.additions) {
    const task = document.tasks?.find(task => task.id === edit.id);
    if (!edit.links || !task) continue;
    patchTaskLinks(document, task, edit.links, undefined, undefined, edit.linkIds);
  }
}
