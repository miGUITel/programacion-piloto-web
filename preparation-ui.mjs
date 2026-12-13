import { preparationMaterials, materialLabels, preparationValues, preparationSummary, preparationSnapshot, assertPreparationRead, PreparationError } from './preparation.mjs?v=20261213-rf25';
import { renderSessionResourceBand } from './session-band-ui.mjs?v=20261208-mo-progress';
import { taskPreparationGroups, taskAdditionIssue, createPreparationTask, taskRemovalIssue, taskType, updatePreparationNote } from './preparation-tasks.mjs?v=20261213-rf25';
import { saveErrorFeedback } from './core.mjs?v=20261208-mo-progress';
import { removalImpact, removalWarning, taskLinks } from './preparation-links.mjs?v=20261109-common-preparation';
import { savePreparationWithLinks } from './preparation-save.mjs?v=20261213-rf25';
import { isCommonTeachingResource, materialPreparationState, resourceIsPrepared, resourcePreparationGroup, resourceTypes } from './resources.mjs?v=20261213-unified-sheet';
import { editedTaskLinks, prepareActivitySheetSave, prepareMaterialSheetSave, updateSheetResource, updateSheetTask } from './activity-sheet-edit.mjs?v=20261213-exam-moodle';
import { saveTaskDocument, TaskEditError } from './task-edit.mjs?v=20261213-unified-sheet';
import { taskLinkResource, taskLinkTypes } from './task-links.mjs?v=20261128-rf44';
import { resourcePreparationImpact } from './preparation-resources.mjs?v=20261213-unified-sheet';
import { sessionDisplayLabel } from './replanning.mjs?v=20261109-common-preparation';
import { canScheduleExam } from './task-plan.mjs?v=20261208-rf42';
const $ = id => document.getElementById(id);
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const el = (tag, css = '', text) => { const item = document.createElement(tag); item.className = css; if (text !== undefined) item.textContent = text; return item; };
const button = (label, run) => {
  const control = el('button', 'button button-small', label);
  control.type = 'button'; control.addEventListener('click', run);
  return control;
};
const upsert = (items, item) => {
  const index = items.findIndex(value => value.id === item.id);
  if (index < 0) items.push(item); else items[index] = item;
};
const examPartOptions = [['', 'Sin asignar'], ['test', 'Test (T)'], ['practical', 'Práctico (P)'], ['both', 'Test y práctico (T/P)']];
const preparationCounts = summary => `${summary.materials}/4 grupos resueltos · ${summary.sessions}/${summary.total} sesiones activas preparadas`;

export function preparationBadge(document, onClick, records = []) {
  const summary = preparationSummary(document, records);
  const badge = el('button', 'preparation-badge preparation-' + summary.state, summary.label);
  badge.type = 'button'; badge.title = `${preparationCounts(summary)}${summary.excluded ? ' · '+summary.excluded+' cancelada/s o reprogramada/s fuera del cómputo' : ''}${summary.detail ? ' · '+summary.detail : ''}`;
  badge.setAttribute('aria-label', `${document.module.code} · ${document.unit.code}: ${summary.label}. ${summary.detail ? summary.detail + '. ' : ''}Editar preparación`);
  badge.addEventListener('click', onClick); return badge;
}

export function createPreparationUI({ getState, getActive, unitStore, isBusy, setBusy, canOpen, onSaved, onBlocked, onStateChange, onMessage, onRetry, onOpenUnit, itemEditor,
  getPreparationRecords, additionIssue = () => '', removalIssue = () => '', makeTaskNotesActions = () => null }) {
  let loaded = null, entry = null, sourceStore = null, blocked = false, values = null, position = null;
  const confirmations = new Map();
  const records = () => getState().records ?? [];
  const savedRecords = getPreparationRecords ?? records;
  function blockRemovalTargets() {
    const targets = [entry,...records().filter(record => record.entry.path !== entry.path && record.document.module.code === entry.moduleCode
      && (values.removals ?? []).some(id=>taskLinks(record.document,id).length)).map(record=>record.entry)];
    for (const target of targets) onBlocked(target);
  }
  const editingItem = () => itemEditor.isOpen();
  const changed = () => Boolean(loaded && !equal(values, preparationValues(loaded.document)));
  const pending = () => Boolean(loaded && (blocked || changed() || itemEditor.hasPending()));
  function message(text = '', kind = '') { $('preparation-message').textContent = text; $('preparation-message').className = 'message ' + kind; $('preparation-message').hidden = !text; }
  function availability() {
    const disabled = isBusy() || blocked || editingItem();
    $('preparation-save').disabled = disabled || !changed();
    $('preparation-close').disabled = isBusy() || editingItem();
    $('preparation-add-item').disabled = disabled || !loaded;
    $('preparation-reload').disabled = isBusy() || !loaded || editingItem();
    $('preparation-download').disabled = isBusy() || !loaded || editingItem();
    $('preparation-fields').querySelectorAll('select,input,button').forEach(item => { item.disabled = disabled; });
    $('preparation-refresh').disabled = isBusy();
    document.querySelectorAll('.preparation-badge').forEach(item => { item.disabled = isBusy(); });
  }
  function preview(snapshot) {
    if (!loaded) return;
    const records = getState().records ?? [];
    snapshot ??= preparationSnapshot(loaded.document, values, records);
    const summary = preparationSummary(snapshot, records);
    $('preparation-result').textContent = summary.label;
    $('preparation-result').className = 'preparation-badge preparation-' + summary.state;
    $('preparation-detail').textContent = `${preparationCounts(summary)}${summary.excluded ? ' · '+summary.excluded+' cancelada/s o reprogramada/s fuera del cómputo' : ''}${summary.total ? '' : ' · Falta planificar las sesiones'}${summary.detail ? ' · '+summary.detail : ''}`;
    const exceptions = $('preparation-common-exceptions');
    if (exceptions) exceptions.hidden = !snapshot.unit.commonResourceRefs?.length;
    renderSessionResourceBand($('preparation-session-band'), snapshot, { records });
    for (const key of ['ppt', 'web']) {
      const input = $('preparation-material-state-' + key);
      if (input) input.value = materialPreparationState(snapshot, key);
    }
    for (const key of ['tasks', 'exam']) {
      const group = summary.groups[key];
      const text = group.state === 'No aplica' ? group.state : `${group.ready}/${group.total} ${key === 'tasks' ? 'preparadas' : 'preparados'} · ${group.state === 'Sin mirar' ? 'Pendiente' : group.state}`;
      $('preparation-total-' + key).textContent = text;
      $('preparation-material-' + key).textContent = text;
    }
    availability(); onStateChange();
  }
  function renderTaskLists(snapshot) {
    const root = $('preparation-task-lists'); root.replaceChildren();
    const groups = taskPreparationGroups(snapshot);
    const issue = taskAdditionIssue(snapshot) || additionIssue(entry);
    for (const [key, type, name] of [['tasks', 'task', 'Tareas'], ['exam', 'exam', 'Exámenes']]) {
      const group = el('fieldset', 'preparation-task-group'); group.append(el('legend', '', name));
      const count = el('p', 'scope-note'); count.id = 'preparation-total-' + key; group.append(count);
      for (const task of groups[key].items) {
        const row = el('div', 'preparation-task'), label = el('label', 'preparation-task-label'), input = el('input'); input.type = 'checkbox'; input.checked = task.preparation === 'ready';
        input.dataset.preparationTaskId = task.id;
        input.setAttribute('aria-label', `${type === 'task' ? 'Preparada' : 'Preparado'}: ${task.code} · ${task.title}`);
        input.addEventListener('change', () => {
          const added = values.additions.find(item => item.id === task.id);
          if (added) added.preparation = input.checked ? 'ready' : 'draft'; else values.tasks[task.id] = input.checked ? 'ready' : 'draft';
          preview();
        });
        const text = el('span'); text.append(el('strong', '', `${task.code} · ${task.title}`));
        const session = snapshot.sessions.find(session => session.id === task.presentation?.sessionId);
        text.append(el('span', 'scope-note', `${session ? `Presentación prevista: S${session.number} · ${session.date}` : 'Sin sesión de presentación asignada'}${values.additions.some(item => item.id === task.id) ? ' · Nuevo, sin guardar' : ''}`));
        label.append(input, text); row.append(label);
        if (!values.additions.some(item => item.id === task.id)) {
          const notes = makeTaskNotesActions({ entry, officialTaskId: task.id, code: task.code, title: task.title, type: task.type, teachingNotes: task.teachingNotes });
          if (notes) row.append(notes);
        }
        if (type === 'exam') {
          const partLabel = el('label', 'preparation-exam-part', 'Parte del examen'), select = el('select');
          select.setAttribute('aria-label', `Parte del examen ${task.code} · ${task.title}`);
          for (const [value, title] of examPartOptions) { const option = el('option', '', title); option.value = value; select.append(option); }
          select.value = task.examPart ?? '';
          select.addEventListener('change', () => {
            const added = values.additions.find(item => item.id === task.id);
            if (added) { if (select.value) added.examPart = select.value; else delete added.examPart; }
            else values.examParts[task.id] = select.value;
            preview();
          });
          partLabel.append(select); row.append(partLabel);
        }
        const edit = button('Editar', () => openItem({ id: task.id, origin: edit }));
        edit.id = 'preparation-edit-task-' + task.id;
        edit.setAttribute('aria-label', `Editar ${type === 'task' ? 'tarea' : 'examen'} ${task.code} · ${task.title}`);
        const remove = button('Eliminar', () => {
          if (isBusy() || blocked || editingItem()) return;
          try { removeTask(task); } catch (error) { message(error.message, 'warning'); }
        });
        remove.className += ' preparation-remove';
        remove.setAttribute('aria-label', `Eliminar ${type === 'task' ? 'tarea' : 'examen'} ${task.code} · ${task.title}`);
        row.append(edit, remove); group.append(row);
      }
      for (const task of (loaded.document.tasks ?? []).filter(task => values.removals.includes(task.id) && taskType(task) === type)) {
        const row = el('div', 'preparation-task preparation-removed'); row.append(el('span', '', `${task.code} · ${task.title} · Se eliminará al guardar`));
        const undo = el('button', 'button button-small', 'Deshacer'); undo.type = 'button'; undo.setAttribute('aria-label', `Deshacer eliminación de ${task.code} · ${task.title}`);
        undo.addEventListener('click', () => {
          if (isBusy() || blocked) return;
          const next = { ...values, materials: { ...values.materials }, removals: values.removals.filter(id => id !== task.id) };
          if (next.materials[key] === 'No aplica') next.materials[key] = loaded.document.unit.resourcePreparation?.[key] ?? '';
          try { setValues(next, 'Eliminación deshecha.'); confirmations.delete(task.id); }
          catch (error) { message(error.message, 'warning'); }
        });
        row.append(undo); group.append(row);
      }
      if (!groups[key].total) {
        const label = el('label', '', name), select = el('select');
        select.setAttribute('aria-label', `Aplicación de ${name.toLowerCase()}`);
        for (const [value, title] of [['Sin mirar', 'Pendiente de revisar'], ['No aplica', 'No aplica']]) {
          const option = el('option', '', title); option.value = value; select.append(option);
        }
        select.value = values.materials[key] === 'No aplica' ? 'No aplica' : 'Sin mirar';
        select.addEventListener('change', () => { values.materials[key] = select.value; preview(); });
        label.append(select); group.append(label);
      }
      root.append(group);
    }
    if (issue) root.append(el('p', 'message warning', issue));
  }
  function commonMaterials(snapshot) {
    const fieldset = el('fieldset'); fieldset.append(el('legend', '', 'Materiales comunes'));
    const resources = (snapshot.resources ?? []).filter(isCommonTeachingResource);
    if (!resources.length) {
      fieldset.append(el('p', 'scope-note', 'Usa + para añadir una PPT, Web o apuntes comunes a las sesiones.'));
      return fieldset;
    }
    fieldset.append(el('p', 'scope-note', 'Los materiales seleccionados se aplican a las sesiones de la unidad, salvo las excepciones que marques.'));
    function checkbox(text, checked, change) {
      const label = el('label', 'preparation-session'), input = el('input');
      input.type = 'checkbox'; input.checked = checked;
      input.addEventListener('change', () => { change(input.checked); preview(); });
      label.append(input, el('span', '', text)); return label;
    }
    for (const resource of resources) fieldset.append(checkbox(resource.title, snapshot.unit.commonResourceRefs?.includes(resource.id), checked => {
      values.commonResourceRefs = checked ? [...values.commonResourceRefs, resource.id] : values.commonResourceRefs.filter(id => id !== resource.id);
    }));
    const exceptions = el('details'); exceptions.id = 'preparation-common-exceptions';
    exceptions.append(el('summary', '', 'Sesiones que no usan materiales comunes'));
    for (const session of snapshot.sessions) exceptions.append(checkbox(`${sessionDisplayLabel(snapshot, session, records())} · ${session.activities[0]?.title ?? session.date}`, values.commonResourceExceptions.includes(session.id), checked => {
      values.commonResourceExceptions = checked ? [...values.commonResourceExceptions, session.id] : values.commonResourceExceptions.filter(id => id !== session.id);
    }));
    fieldset.append(exceptions); return fieldset;
  }
  function renderResources(snapshot) {
    const root = $('preparation-resources');
    root.replaceChildren(el('legend', '', 'Recursos de la UT'));
    for (const resource of snapshot.resources ?? []) {
      const row = el('div', 'preparation-task');
      const edit = button('Editar', () => openItem({ id: resource.id, material: true, origin: edit }));
      edit.id = 'preparation-edit-resource-' + resource.id;
      edit.setAttribute('aria-label', `Editar recurso ${resource.title}`);
      const label = el('span', '', resource.title);
      label.append(el('span', 'scope-note', `${resourceTypes[resource.type]}${resourceIsPrepared(snapshot, resource) ? ' · Preparado' : ''}`));
      row.append(label, edit); root.append(row);
    }
    for (const resource of (loaded.document.resources ?? []).filter(item => values.resourceRemovals.includes(item.id))) {
      const row = el('div', 'preparation-task preparation-removed');
      const undo = button('Deshacer', () => {
        try {
          setValues({ ...values, resourceRemovals: values.resourceRemovals.filter(id => id !== resource.id) }, 'Eliminación deshecha.');
        } catch (error) { message(error.message, 'warning'); }
      });
      undo.setAttribute('aria-label', `Deshacer eliminación de ${resource.title}`);
      row.append(el('span', '', `${resource.title} · Se eliminará al guardar`), undo); root.append(row);
    }
    root.hidden = !snapshot.resources?.length && !values.resourceRemovals.length;
  }
  function refreshLists(snapshot = preparationSnapshot(loaded.document, values, records())) {
    const common = $('preparation-common-materials');
    const exceptionsOpen = $('preparation-common-exceptions')?.open;
    common.replaceChildren(commonMaterials(snapshot));
    if (exceptionsOpen && $('preparation-common-exceptions')) $('preparation-common-exceptions').open = true;
    renderTaskLists(snapshot);
    renderResources(snapshot);
    preview(snapshot);
  }
  function setValues(next, feedback) {
    const snapshot = preparationSnapshot(loaded.document, next, records());
    values = next;
    refreshLists(snapshot);
    message(feedback);
  }
  function stageTaskEdit(next, task, fields) {
    const added = next.additions.find(item => item.id === task.id);
    if (added) { Object.assign(added, fields); return; }
    const before = loaded.document.tasks.find(item => item.id === task.id);
    const edit = { id: task.id, code: task.code, title: task.title, ...next.taskEdits.find(item => item.id === task.id), ...fields };
    if (equal(edit.resourceRefs, before.resourceRefs ?? [])) delete edit.resourceRefs;
    if (edit.code === before.code && edit.title === before.title && !Object.hasOwn(edit, 'resourceRefs')) {
      next.taskEdits = next.taskEdits.filter(item => item.id !== task.id);
    } else upsert(next.taskEdits, edit);
  }
  function stageResourceRefs(next, snapshot, task, refs) {
    if (equal(task.resourceRefs ?? [], refs)) return;
    const addition = next.additions.find(item => item.id === task.id);
    const edit = next.taskEdits.find(item => item.id === task.id);
    const pendingLinks = addition?.linkIds ?? {};
    for (const type of taskLinkTypes) {
      if (!Object.hasOwn(addition?.links ?? {}, type)) continue;
      const link = taskLinkResource(snapshot, task, type);
      if (link && !refs.includes(link.id)) delete addition.links[type];
    }
    refs = refs.filter(id => !Object.values(pendingLinks).includes(id));
    const previous = addition?.resourceRefs ?? edit?.resourceRefs
      ?? loaded.document.tasks?.find(item => item.id === task.id)?.resourceRefs ?? [];
    const selected = new Set(refs);
    // Keep associations to resources whose removal can still be undone.
    const keep = previous.filter(id => selected.delete(id) || next.resourceRemovals.includes(id));
    stageTaskEdit(next, task, { resourceRefs: [...keep, ...selected] });
  }
  function stageTask(next, snapshot, item, input) {
    const added = next.additions.find(task => task.id === item?.id);
    if (position?.examSessionId && input.type === 'exam' && input.sessionId
      && !canScheduleExam(snapshot.sessions.find(session => session.id === input.sessionId))) {
      throw new Error('Elige una sesión vigente por impartir para programar este examen.');
    }
    if (!item) {
      const issue = additionIssue(entry);
      if (issue) throw new Error(issue);
      const task = createPreparationTask(snapshot, input, `${entry.unitId}-item-${crypto.randomUUID()}`);
      task.preparation = input.preparation;
      if (input.resourceIds.length) task.resourceRefs = input.resourceIds;
      if (input.tracking) task.tracking = input.tracking;
      const links = editedTaskLinks(snapshot, null, input.links);
      if (Object.keys(links).length) {
        task.links = links;
        task.linkIds = Object.fromEntries(taskLinkTypes.map(type => [type, crypto.randomUUID()]));
      }
      next.additions.push(task);
      return;
    }
    const updated = structuredClone(item);
    updateSheetTask(snapshot, updated, { ...input, prepared: input.prepared ?? input.preparation === 'ready' }, { isNew: true });
    Object.assign(added, { code: updated.code, title: updated.title, type: input.type, preparation: input.preparation });
    updatePreparationNote(added, updated.preparationNote ?? '');
    if (input.tracking) added.tracking = input.tracking;
    stageResourceRefs(next, snapshot, item, input.resourceIds);
    const links = editedTaskLinks(snapshot, item, input.links);
    if (Object.keys(links).length) {
      Object.assign(added.links ??= {}, links);
      added.linkIds ??= Object.fromEntries(taskLinkTypes.map(type => [type, crypto.randomUUID()]));
    }
    if (input.type === 'exam' && added.links) delete added.links.assignment;
    if (!Object.keys(added.links ?? {}).length) { delete added.links; delete added.linkIds; }
    if (input.examPart) added.examPart = input.examPart; else delete added.examPart;
    if (input.sessionId) added.presentation = { sessionId: input.sessionId }; else delete added.presentation;
  }
  function stageResource(next, snapshot, item, input) {
    const resource = updateSheetResource(snapshot, item, input, item?.id ?? `resource-${crypto.randomUUID()}`);
    const group = resourcePreparationGroup(resource);
    if (next.resetMaterialGroups.includes(group)) {
      for (const candidate of snapshot.resources ?? []) if (resourcePreparationGroup(candidate) === group) {
        upsert(next.resourceChanges, candidate);
      }
      next.resetMaterialGroups = next.resetMaterialGroups.filter(key => key !== group);
    }
    const original = loaded.document.resources?.find(resource => resource.id === item?.id);
    if (equal(resource, original)) next.resourceChanges = next.resourceChanges.filter(item => item.id !== resource.id);
    else upsert(next.resourceChanges, resource);
    if (isCommonTeachingResource(resource) && input.common !== next.commonResourceRefs.includes(resource.id)) {
      next.commonResourceRefs = input.common ? [...next.commonResourceRefs, resource.id] : next.commonResourceRefs.filter(id => id !== resource.id);
    }
    for (const task of snapshot.tasks ?? []) {
      const refs = task.resourceRefs ?? [], selected = input.taskIds.includes(task.id);
      if (selected !== refs.includes(resource.id)) stageResourceRefs(next, snapshot, task, selected ? [...refs, resource.id] : refs.filter(id => id !== resource.id));
    }
  }
  function removeTask(task) {
    const added = values.additions.some(item => item.id === task.id);
    const issue = added ? '' : taskRemovalIssue(loaded.document, task.id) || removalIssue(entry, task.id);
    if (issue) throw new Error(issue);
    const warning = added ? `¿Retirar «${task.title}» del borrador?` : removalWarning(loaded.document, task, records());
    if (!window.confirm(warning)) return false;
    const next = structuredClone(values);
    if (added) next.additions = next.additions.filter(item => item.id !== task.id);
    else next.removals.push(task.id);
    setValues(next, added ? 'Elemento nuevo retirado del borrador.' : 'Eliminación pendiente. Puedes deshacerla o confirmarla con Guardar preparación.');
    if (!added) confirmations.set(task.id, removalImpact(loaded.document, task.id, records()));
    return true;
  }
  function removeResource(snapshot, resource) {
    const { tasks, sessions } = resourcePreparationImpact(snapshot, resource.id, records());
    const affected = [
      tasks.length ? `Tareas o exámenes asociados: ${tasks.join(', ')}.` : '',
      sessions.length ? `Sesiones afectadas: ${sessions.join(', ')}.` : '',
    ].filter(Boolean);
    if (!window.confirm([`¿Retirar «${resource.title}» y sus vínculos de la UT?`, ...affected, 'El archivo o enlace de destino se conserva.'].join('\n'))) return false;
    const next = structuredClone(values);
    const saved = loaded.document.resources?.some(item => item.id === resource.id);
    if (saved) next.resourceRemovals.push(resource.id);
    else {
      next.resourceChanges = next.resourceChanges.filter(item => item.id !== resource.id);
      next.commonResourceRefs = next.commonResourceRefs.filter(id => id !== resource.id);
      for (const task of snapshot.tasks ?? []) if (task.resourceRefs?.includes(resource.id)) {
        stageResourceRefs(next, snapshot, task, task.resourceRefs.filter(id => id !== resource.id));
      }
    }
    setValues(next, saved ? 'Eliminación pendiente. Puedes deshacerla o confirmarla con Guardar preparación.' : 'Recurso nuevo retirado del borrador.');
    return true;
  }
  function openItem({ id, material = false, sessionId, origin } = {}) {
    if (!loaded || isBusy() || blocked || editingItem()) return;
    const snapshot = preparationSnapshot(loaded.document, values, records());
    const item = (material ? snapshot.resources : snapshot.tasks)?.find(item => item.id === id);
    if (id && !item) return;
    const stored = (material ? loaded.document.resources : loaded.document.tasks)?.find(item => item.id === id);
    const separateSave = Boolean(stored);
    const sheetDocument = separateSave ? loaded.document : snapshot;
    const sheetItem = stored ?? item;
    itemEditor.open({
      entry, item: sheetItem, material, sessionId, origin, document: sheetDocument,
      isNew: values.additions.some(task => task.id === id),
      staged: !separateSave,
      apply(input, resource) {
        if (separateSave) return saveItem(stored, material, input);
        const next = structuredClone(values);
        if (resource) stageResource(next, snapshot, item, input); else stageTask(next, snapshot, item, input);
        setValues(next, 'Cambios aplicados al borrador. Pulsa Guardar preparación para confirmarlos.');
      },
      remove: item ? () => material ? removeResource(snapshot, item) : removeTask(item) : null,
    });
  }
  async function saveItem(item, material, input) {
    const before = loaded;
    setBusy(true);
    try {
      const active = getActive();
      const recordList = savedRecords();
      const target = { entry, officialTaskId: item.id };
      const prepared = material ? prepareMaterialSheetSave(before, entry, item.id, input, active, recordList)
        : prepareActivitySheetSave(before, target, input, active, recordList);
      const next = structuredClone(values);
      const original = preparationValues(before.document);
      const saved = preparationValues(prepared.document);
      if (material) {
        const resource = prepared.document.resources.find(resource => resource.id === item.id);
        const pending = next.resourceChanges.find(candidate => candidate.id === item.id);
        if (pending && !equal(resource, item) && !equal(resource, pending)) {
          throw new PreparationError('PREPARATION_LOCAL_CONFLICT', 'Este recurso tiene cambios pendientes en Preparación. Guarda ese borrador antes de cambiarlo también en la ficha.');
        }
        if (pending && equal(resource, pending)) next.resourceChanges = next.resourceChanges.filter(candidate => candidate.id !== item.id);
        if (next.resetMaterialGroups.includes(resourcePreparationGroup(resource)) && resource.preparation !== item.preparation) {
          throw new PreparationError('PREPARATION_LOCAL_CONFLICT', 'El grupo de este recurso tiene una preparación pendiente de guardar. Confírmala antes de cambiar la marca individual.');
        }
        const selected = saved.commonResourceRefs.includes(item.id), wasCommon = original.commonResourceRefs.includes(item.id);
        if (selected !== wasCommon && next.commonResourceRefs.includes(item.id) === wasCommon) {
          next.commonResourceRefs = next.commonResourceRefs.filter(id => id !== item.id);
          if (selected) next.commonResourceRefs.push(item.id);
        }
      } else {
        for (const key of ['tasks', 'examParts']) {
          const prior = original[key][item.id], local = next[key][item.id], updated = saved[key][item.id];
          if (prior === updated) continue;
          if (local !== prior && local !== updated) throw new PreparationError('PREPARATION_LOCAL_CONFLICT', 'Esta actividad tiene otro cambio pendiente en Preparación. Guarda o revisa ese borrador antes de guardar la ficha.');
          if (Object.hasOwn(saved[key], item.id)) next[key][item.id] = updated; else delete next[key][item.id];
        }
        const task = prepared.document.tasks.find(task => task.id === item.id);
        const edit = next.taskEdits.find(edit => edit.id === item.id);
        if (edit) {
          for (const field of ['code', 'title', 'resourceRefs']) {
            if (!Object.hasOwn(edit, field)) continue;
            if (equal(edit[field], item[field])) {
              if (Object.hasOwn(task, field)) edit[field] = structuredClone(task[field]); else delete edit[field];
            } else if (!equal(task[field], item[field]) && !equal(edit[field], task[field])) {
              throw new PreparationError('PREPARATION_LOCAL_CONFLICT', 'Esta actividad tiene otros vínculos o datos pendientes en Preparación. Revisa ambos cambios antes de guardar.');
            }
          }
        }
      }
      for (const key of preparationMaterials) if (next.materials[key] === original.materials[key]) next.materials[key] = saved.materials[key];
      preparationSnapshot(prepared.document, next, records());
      const result = await saveTaskDocument(sourceStore, prepared, target, before.sha);
      onSaved(entry, result, prepared);
      loaded = result;
      values = next;
      refreshLists();
      message('Ficha guardada. Los demás cambios pendientes de Preparación conservan su propio guardado.');
    } catch (error) {
      const feedback = saveErrorFeedback(error);
      if (feedback.requiresReload || ['PREPARATION_STALE', 'TASK_UNIT_STALE', 'HTTP_422'].includes(error.code)) {
        blocked = true;
        onBlocked(entry);
      }
      throw error;
    } finally { setBusy(false); }
  }
  function fill() {
    confirmations.clear();
    values = preparationValues(loaded.document);
    const fields = $('preparation-fields'); fields.replaceChildren();
    const materials = el('fieldset', 'preparation-materials'); materials.append(el('legend', '', 'Materiales'));
    for (const key of preparationMaterials) {
      if (['tasks', 'exam'].includes(key)) {
        const summary = el('div', 'preparation-material-summary'); summary.append(el('strong', '', materialLabels[key]));
        const count = el('p', 'scope-note'); count.id = 'preparation-material-' + key; summary.append(count); materials.append(summary); continue;
      }
      const label = el('label', '', materialLabels[key]), select = el('select'); select.setAttribute('aria-label', materialLabels[key]);
      for (const [value, title] of [['', 'Sin marcar'], ['Sin mirar', 'Sin mirar'], ['En proceso', 'En proceso'], ['Listo', 'Listo']]) {
        const option = el('option', '', title); option.value = value; select.append(option);
      }
      select.id = 'preparation-material-state-' + key;
      select.value = values.materials[key]; select.addEventListener('change', () => {
        values.materials[key] = select.value;
        if ((loaded.document.resources ?? []).some(resource => resourcePreparationGroup(resource) === key && resource.preparation !== undefined)
          || values.resourceChanges.some(resource => resourcePreparationGroup(resource) === key && resource.preparation !== undefined)) {
          if (!values.resetMaterialGroups.includes(key)) values.resetMaterialGroups.push(key);
        }
        preview();
      });
      label.append(select); materials.append(label);
    }
    const common = el('div'); common.id = 'preparation-common-materials';
    fields.append(materials, common);
    const tasks = el('div', 'preparation-task-lists'); tasks.id = 'preparation-task-lists';
    const sessions = el('fieldset', 'preparation-sessions'); sessions.append(el('legend', '', 'Sesiones'));
    if (!loaded.document.sessions.length) sessions.append(el('p', 'scope-note', 'Esta UT todavía no tiene sesiones.'));
    sessions.append(el('p','scope-note','Indicador automático por recursos. Color aclarado: falta preparación o vincular recursos.'));
    const scroll=el('div','unit-bands');scroll.tabIndex=0;scroll.setAttribute('role','region');scroll.setAttribute('aria-label','Preparación automática de sesiones; desliza para ver todas');
    const band=el('ol','session-band');band.id='preparation-session-band';scroll.append(band);sessions.append(scroll);
    const resources = el('fieldset'); resources.id = 'preparation-resources';
    fields.append(sessions, tasks, resources);
    refreshLists();
  }
  async function open(target, { reloading = false, taskId, examSessionId, focusId, removeTaskId } = {}) {
    if (isBusy() || (!reloading && ($('preparation-dialog').open || !canOpen()))) return;
    if (!reloading) position = { x: window.scrollX, y: window.scrollY, focus: document.activeElement, focusId, examSessionId };
    setBusy(true);
    try {
      const candidate = unitStore(target), result = await candidate.load();
      assertPreparationRead(result, target, getActive());
      loaded = result; entry = target; sourceStore = candidate; blocked = false;
      $('preparation-title').textContent = `${entry.moduleCode} · ${entry.unitCode} · ${result.document.unit.title}`;
      fill(); message(); if (!$('preparation-dialog').open) $('preparation-dialog').showModal();
    } catch (error) {
      if (error.code === 'PREPARATION_STALE') onBlocked(target);
      const text = error instanceof PreparationError ? error.message : 'No se ha podido leer la preparación. Se conservan las notas y cualquier borrador anterior.';
      if (reloading) message(text, 'error'); else onMessage(text, 'error');
    } finally { setBusy(false); availability(); onStateChange(); }
    if (removeTaskId && loaded && $('preparation-dialog').open && !blocked) {
      const task = loaded.document.tasks?.find(task => task.id === removeTaskId);
      if (task) {
        try { if (!removeTask(task)) close(); }
        catch (error) { message(error.message, 'warning'); }
      }
    }
    if (taskId && $('preparation-dialog').open) {
      [...$('preparation-task-lists').querySelectorAll('[data-preparation-task-id]')]
        .find(input => input.dataset.preparationTaskId === taskId)?.focus();
    }
    if (examSessionId && $('preparation-dialog').open && !blocked) {
      const active = getActive();
      const current = active?.path === entry.path ? active.draft : loaded.document;
      if (!canScheduleExam(current.sessions.find(session => session.id === examSessionId))) {
        message('Elige una sesión vigente por impartir para programar un examen.', 'warning');
        return;
      }
      const issue = taskAdditionIssue(loaded.document) || additionIssue(entry);
      if (issue) message(issue, 'warning');
      else openItem({ sessionId: examSessionId, origin: $('preparation-add-item') });
    }
  }
  function clear() { loaded = null; entry = null; values = null; sourceStore = null; blocked = false; itemEditor.clear(); $('preparation-dialog').close(); $('preparation-fields').replaceChildren(); $('preparation-title').textContent = ''; $('preparation-result').textContent = ''; $('preparation-detail').textContent = ''; message(); }
  function close() {
    if (isBusy() || editingItem() || (pending() && !window.confirm('Hay cambios de preparación sin guardar. ¿Descartarlos y cerrar?'))) return;
    clear(); onStateChange(); render();
    const focus = position?.focus?.isConnected ? position.focus : position?.focusId && $(position.focusId);
    focus?.focus({ preventScroll: true });
    if (position) window.scrollTo({ left: position.x, top: position.y, behavior: 'instant' }); position = null;
  }
  $('preparation-form').addEventListener('submit', async event => {
    event.preventDefault(); if (isBusy() || blocked || editingItem() || !changed()) return;
    let confirmed = false;
    setBusy(true);
    try {
      const active = getActive();
      const sessions = active?.path === entry.path ? active.draft.sessions : loaded.document.sessions;
      for (const addition of values.additions) {
        if (position?.examSessionId && addition.type === 'exam' && addition.presentation
          && !canScheduleExam(sessions.find(session => session.id === addition.presentation.sessionId))) {
          throw new PreparationError('PREPARATION_LOCAL_CONFLICT', 'La sesión seleccionada para el nuevo examen ya no está disponible. Conserva el borrador y revisa la unidad.');
        }
      }
      for (const id of values.removals) { const issue = removalIssue(entry, id); if (issue) throw new PreparationError('PREPARATION_LOCAL_CONFLICT', issue); }
      const saved = await savePreparationWithLinks({loaded,entry,values,active,records:records(),confirmations,store:sourceStore,unitStore});
      const {prepared,result} = saved;
      for (const item of saved.related) onSaved(item.entry,item.result,item.prepared);
      onSaved(entry, result, prepared); loaded = result; blocked = false; fill();
      render(); onMessage('Preparación guardada y confirmada en GitHub.'); confirmed = true;
    } catch (error) {
      if (error instanceof PreparationError || error instanceof TaskEditError) { message(error.message, 'warning'); if (error.code === 'PREPARATION_STALE') { blocked = true; blockRemovalTargets(); } }
      else { const feedback = saveErrorFeedback(error); blocked = feedback.requiresReload || error.code === 'HTTP_422'; if (blocked) blockRemovalTargets(); message(feedback.message + ' [' + feedback.code + ']', feedback.kind); }
    } finally { setBusy(false); availability(); onStateChange(); if (confirmed) close(); }
  });
  $('preparation-add-item').addEventListener('click', event => openItem({ origin: event.currentTarget }));
  $('preparation-close').addEventListener('click', close);
  $('preparation-dialog').addEventListener('cancel', event => { event.preventDefault(); close(); });
  $('preparation-reload').addEventListener('click', async () => { if (!entry || isBusy() || (pending() && !window.confirm('Descarga el borrador si quieres conservarlo. ¿Descartarlo y revisar GitHub?'))) return; await open(entry, { reloading: true }); });
  $('preparation-download').addEventListener('click', () => {
    if (!loaded || isBusy()) return;
    const data = { moduleCode: entry.moduleCode, unitCode: entry.unitCode, path: entry.path, baseSha: loaded.sha, preparation: values };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json;charset=utf-8' }));
    const link = el('a'); link.href = url; link.download = `${entry.moduleCode}-${entry.unitCode}-borrador-preparacion.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  function render() {
    const { catalog, records, activeEntry, draft, ready } = getState();
    const badge = $('unit-preparation'); badge.replaceChildren();
    if (draft) badge.append(preparationBadge(draft, () => open(activeEntry), records));
    const list = $('preparation-list'); list.replaceChildren(); if (!catalog) return;
    const filter = $('preparation-module'), previous = filter.value; filter.replaceChildren();
    for (const [value, title] of [['', 'Todos los módulos'], ...catalog.modules.map(module => [module.code, module.code])]) { const option = el('option', '', title); option.value = value; filter.append(option); }
    if (catalog.modules.some(module => module.code === previous)) filter.value = previous;
    const byPath = new Map(records.map(record => [record.entry.path, record]));
    const counts = { pending: 0, draft: 0, 'exam-pending': 0, ready: 0, unavailable: 0 }; let visible = 0, total = 0;
    for (const module of catalog.modules) for (const unit of module.units) {
      if (filter.value && filter.value !== module.code) continue;
      total++; const record = byPath.get(unit.path), summary = record ? preparationSummary(record.document, records) : null;
      const state = summary?.state ?? 'unavailable'; counts[state]++;
      if ($('preparation-status').value && $('preparation-status').value !== state) continue;
      visible++; const row = el('div', 'preparation-row');
      const link = el('a', 'preparation-unit-link', `${module.code} · ${unit.code}`); link.href = '#unit-view';
      link.setAttribute('aria-label', `Abrir sesiones de ${module.code} · ${unit.code}`);
      link.addEventListener('click', event => { event.preventDefault(); if (!isBusy()) onOpenUnit(unit.path); });
      row.append(link, el('span', 'preparation-unit-title', record?.document.unit.title ?? unit.title));
      if (record) {
        row.append(el('span', 'scope-note', `${preparationCounts(summary)}${summary.detail ? ' · ' + summary.detail : ''}`));
        row.append(preparationBadge(record.document, () => open(record.entry), records));
      } else row.append(el('span', 'preparation-unavailable', ready ? 'No se ha podido consultar' : 'Cargando…'));
      list.append(row);
    }
    if (!visible) list.append(el('p', 'empty-sessions', 'No hay unidades con estos filtros.'));
    $('preparation-count').textContent = `${visible}/${total} · ${counts.ready} preparadas · ${counts['exam-pending']} con examen pendiente · ${counts.draft} en preparación · ${counts.pending} pendientes${counts.unavailable ? ` · ${counts.unavailable} sin leer` : ''}`;
    $('preparation-scope').textContent = ready ? 'Preparación calculada desde materiales, tareas y exámenes; las sesiones se deducen de sus recursos asociados.' : 'Leyendo las unidades del catálogo…';
    availability();
  }
  for (const id of ['preparation-module', 'preparation-status']) $(id).addEventListener('change', render);
  $('preparation-refresh').addEventListener('click', onRetry);
  return { open, render, availability, hasPending: pending, isOpen: () => $('preparation-dialog').open,
    taskNotesIssue(read, task) {
      if (!loaded || !entry || entry.path !== task.entry.path || !$('preparation-dialog').open) return '';
      if (blocked || loaded.sha !== read.sha || !equal(loaded.document, read.document)) return 'La preparación y las notas de la tarea tienen versiones distintas. Conserva ambos borradores y revisa la preparación antes de guardar.';
      return '';
    },
    acceptTaskNotes(task, result, baseDocument) {
      if (!loaded || !entry || entry.path !== task.entry.path || !$('preparation-dialog').open) return;
      if (!equal(loaded.document, baseDocument)) throw Error('El borrador de preparación necesita conciliar sus notas. Se conserva íntegro.');
      loaded = { ...result, document: structuredClone(result.document) };
      refreshLists();
    },
    clear() { clear(); position = null; $('unit-preparation').replaceChildren(); $('preparation-list').replaceChildren(); $('preparation-module').replaceChildren(); $('preparation-status').value = ''; $('preparation-count').textContent = ''; $('preparation-scope').textContent = ''; } };
}
