import { commonSessionResourceRefs, isCommonTeachingResource, validateResources } from './resources.mjs?v=20261211-preparation-items';

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const uses = (item, id) => item.resourceRefs?.includes(id);

function sessionUse(document, session, id, taskIds) {
  const taskUses = item => item.taskRefs?.some(ref => taskIds.has(ref));
  return commonSessionResourceRefs(document, session).includes(id) || uses(session, id)
    || session.activities.some(activity => uses(activity, id) || taskUses(activity))
    || document.tasks?.some(task => taskIds.has(task.id) && task.presentation?.sessionId === session.id);
}

export function resourcePreparationImpact(document, id, records = []) {
  const owners = (document.tasks ?? []).filter(task => uses(task, id));
  const taskIds = new Set(owners.map(task => task.id));
  const sessions = document.sessions.filter(session => sessionUse(document, session, id, taskIds)).map(session => ({ document, session }));
  for (const record of records) {
    const other = record.document ?? record;
    if (other.unit?.id === document.unit.id || other.module?.code !== document.module.code) continue;
    for (const session of other.sessions) if (session.activities.some(activity => activity.taskRefs?.some(ref => taskIds.has(ref)))) sessions.push({ document: other, session });
  }
  return { tasks: owners.map(task => `${task.code} · ${task.title}`),
    sessions: sessions.map(({ document, session }) => `${document.unit.code} · S${session.number} · ${session.date}`) };
}

function resourceReferences(document, id) {
  return {
    common: document.unit.commonResourceRefs?.includes(id) ?? false,
    unit: Boolean(uses(document.unit, id)),
    tasks: (document.tasks ?? []).filter(task => uses(task, id)).map(task => task.id),
    sessions: document.sessions.filter(session => uses(session, id)).map(session => session.id),
    activities: document.sessions.flatMap(session => session.activities.filter(activity => uses(activity, id)).map(activity => activity.id)),
  };
}

function detachResources(document, ids) {
  const removed = new Set(ids);
  const targets = [document.unit, ...(document.tasks ?? []), ...document.sessions.flatMap(session => [session, ...session.activities])];
  for (const target of targets) if (target.resourceRefs?.some(id => removed.has(id))) {
    target.resourceRefs = target.resourceRefs.filter(id => !removed.has(id));
  }
}

function resourceChanges(document, changes, removals) {
  const byId = new Map((document.resources ?? []).map(item => [item.id, item]));
  for (const item of changes) byId.set(item.id, structuredClone(item));
  for (const id of removals) byId.delete(id);
  document.resources = [...byId.values()];
  detachResources(document, removals);
}

export function applyPreparationResources(document, values, commonRefs, fail) {
  const changes = values.resourceChanges ?? [];
  const removals = values.resourceRemovals ?? [];
  const editedTasks = (values.taskEdits ?? []).filter(task => Object.hasOwn(task, 'resourceRefs')).concat(values.additions ?? []);
  if (!changes.length && !removals.length && !editedTasks.some(task => task.resourceRefs?.length)) return commonRefs;
  if (validateResources(changes).length || new Set(removals).size !== removals.length
    || removals.some(id => !document.resources?.some(item => item.id === id))) {
    fail('PREPARATION_INVALID', 'Revisa la lista de recursos que vas a guardar.');
  }
  if (changes.length || removals.length) resourceChanges(document, changes, removals);
  const existing = new Set((document.resources ?? []).map(resource => resource.id));
  for (const edited of editedTasks) {
    const task = document.tasks?.find(item => item.id === edited.id);
    if (task?.resourceRefs?.some(id => !existing.has(id))) {
      fail('PREPARATION_INVALID', 'Una de las referencias de la actividad ya no está en Recursos.');
    }
  }
  return commonRefs.filter(id => !removals.includes(id) && !changes.some(item => item.id === id && !isCommonTeachingResource(item)));
}

export function mergePreparationResources(draft, before, after, values, fail) {
  const changes = values.resourceChanges ?? [];
  const removals = values.resourceRemovals ?? [];
  const ids = new Set([...changes.map(item => item.id), ...removals]);
  if (!ids.size) return;
  const conflict = () => fail('PREPARATION_LOCAL_CONFLICT', 'Este recurso o sus vínculos tienen otros cambios pendientes en Unidad. Revisa ambos borradores antes de guardar.');
  for (const id of ids) {
    const original = before.resources?.find(item => item.id === id);
    const saved = after.resources?.find(item => item.id === id);
    const local = draft.resources?.find(item => item.id === id);
    if (!equal(local, original) && !equal(local, saved)) conflict();
    if (removals.includes(id)) {
      if (!equal(resourceReferences(draft, id), resourceReferences(before, id))
        && !equal(resourceReferences(draft, id), resourceReferences(after, id))) conflict();
    } else if (saved && !isCommonTeachingResource(saved)
      && draft.unit.commonResourceRefs?.includes(id) && !before.unit.commonResourceRefs?.includes(id)) conflict();
  }
  resourceChanges(draft, changes.map(item => after.resources.find(resource => resource.id === item.id) ?? item), removals);
}
