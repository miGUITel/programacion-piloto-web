import { locationInput, resourceIsPrepared, resourceTypes } from './resources.mjs?v=20261213-unified-sheet';
import { taskType } from './preparation-tasks.mjs?v=20261211-preparation-items';
import { canScheduleExam } from './task-plan.mjs?v=20261208-rf42';
import { taskDateFields, taskDetails } from './module-views.mjs?v=20261208-mo-progress';
import { taskLinkTypes, taskLinkTypesFor, taskLinkValues } from './task-links.mjs?v=20261213-exam-moodle';
import { presentationDefaults } from './task-cycle.mjs?v=20261208-mo-progress';
import { renderRegistryResources } from './task-registry-ui.mjs?v=20261213-quick-note';
import { saveErrorFeedback } from './core.mjs?v=20261208-mo-progress';

const $ = id => document.getElementById(id);
const typeOptions = [['task', 'Tarea'], ['exam', 'Examen'], ['presentation', 'PPT'],
  ['web', 'Apuntes web'], ['notes', 'Apuntes'], ['other', 'Otro recurso'],
  ...Object.entries(resourceTypes).filter(([type]) => !['exam', 'presentation', 'web', 'notes', 'other'].includes(type)),
  ['exam-resource', 'Material del examen']];
const resourceKind = type => type !== 'task' && type !== 'exam';
const select = (control, options, value) => {
  control.replaceChildren(...options.map(([key, label]) => {
    const option = document.createElement('option');
    option.value = key; option.textContent = label;
    return option;
  }));
  control.value = value;
};

export function createPreparationItemUI({ isBusy, makeResourceLink, onStateChange }) {
  let context = null, initial = null, saving = false, blocked = false;
  const dialog = $('registry-dialog'), form = $('registry-form');
  const fields = $('registry-preparation-fields');
  const associations = $('registry-preparation-associations');
  const type = $('preparation-new-type');
  const readyLabel = $('preparation-new-ready-label');
  const errorMessage = $('registry-preparation-error');
  const input = id => $('preparation-new-' + id);
  const trackingControls = ['registry-presented', 'registry-corrected', ...taskDateFields.map(field => 'registry-' + field)];
  const linkControls = new Map(taskLinkTypes.map(key => [key, $('registry-link-' + key)]));
  const showTracking = () => !resourceKind(type.value);
  const editableLinkTypes = () => showTracking() ? taskLinkTypesFor(type.value) : [];
  const ready = () => input('ready').checked;
  function showError(text = '') {
    errorMessage.textContent = text;
    errorMessage.hidden = !text;
  }
  const selectedIds = (root, initialIds) => {
    const controls = [...$(root).querySelectorAll('input')];
    const byId = new Map(controls.map(control => [control.value, control.checked]));
    const kept = initialIds.filter(id => byId.get(id) !== false);
    return [...kept, ...controls.filter(control => control.checked && !initialIds.includes(control.value)).map(control => control.value)];
  };
  function read() {
    const identity = {
      type: type.value === 'exam-resource' ? 'exam' : type.value,
      title: input('title').value, preparationNote: input('note').value,
    };
    if (!resourceKind(type.value)) return {
      ...identity, code: input('code').value, sessionId: input('session').value,
      examPart: input('exam-part').value, prepared: ready(), preparation: ready() ? 'ready' : 'draft',
      resourceIds: selectedIds('registry-preparation-links', context.item?.resourceRefs ?? []),
      tracking: {
        ...Object.fromEntries(taskDateFields.map(field => [field, $('registry-' + field).value])),
        presented: $('registry-presented').checked, corrected: $('registry-corrected').checked,
      },
      links: Object.fromEntries(editableLinkTypes().map(key => [key, linkControls.get(key).value.trim()])),
    };
    return {
      ...identity, prepared: ready(), examPart: input('exam-part').value, locationKind: input('location-kind').value,
      location: input('location').value, public: input('public').checked, audience: input('audience').value,
      description: input('description').value, version: input('version').value, common: input('common').checked,
      taskIds: [...$('registry-preparation-owners').querySelectorAll('input:checked')].map(control => control.value),
    };
  }
  const isOpen = () => Boolean(context);
  const dirty = () => isOpen() && JSON.stringify(read()) !== initial;
  function downloadDraft() {
    const { entry, item } = context;
    const data = { document: entry.path, id: item?.id, changes: read() };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url; link.download = `${entry.moduleCode}-${entry.unitCode}-borrador-ficha.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function showFields() {
    const material = resourceKind(type.value), exam = type.value === 'exam';
    const github = input('location-kind').value === 'github';
    const common = ['presentation', 'web', 'notes'].includes(type.value);
    $('registry-preparation-activity').hidden = material;
    $('registry-preparation-material').hidden = !material;
    const tip = $('registry-preparation-recovery-tip');
    tip.hidden = !exam || Boolean(context.item);
    if (tip.hidden) input('code').removeAttribute('aria-describedby'); else input('code').setAttribute('aria-describedby', tip.id);
    readyLabel.textContent = material || exam ? 'Preparado' : 'Preparada';
    $('registry-preparation-exam-part').hidden = !exam && type.value !== 'exam-resource';
    $('registry-preparation-session').hidden = material || !context.document.unit;
    $('registry-preparation-owners').hidden = !material || !(context.document.tasks?.length);
    $('registry-preparation-links').hidden = material || !(context.document.resources?.length);
    associations.hidden = $('registry-preparation-owners').hidden && $('registry-preparation-links').hidden;
    $('registry-preparation-common').hidden = !material || !common;
    $('registry-preparation-public').hidden = !material || input('location-kind').value !== 'https';
    $('registry-preparation-location-label').textContent = github ? 'Ruta o enlace privado de GitHub (.md)'
      : input('location-kind').value === 'workspace' ? 'Ruta relativa del archivo' : 'Enlace HTTPS';
    for (const id of ['registry-tracking-title', 'registry-dates', 'registry-checks']) $(id).hidden = material;
    const linkTypes = editableLinkTypes();
    $('registry-links').hidden = !linkTypes.length;
    $('registry-link-assignment-field').hidden = !linkTypes.includes('assignment');
    const presented = exam ? 'Presentado' : 'Presentada';
    $('registry-presented-date-label').textContent = presented;
    $('registry-presented-label').textContent = presented;
    $('registry-corrected-label').textContent = exam ? 'Corregido' : 'Corregida';
    const changedType = context.item && !material && type.value !== taskType(context.item);
    const hint = $('registry-preparation-type-help');
    hint.hidden = !changedType;
    hint.textContent = changedType && type.value === 'task' && context.item.examPart
      ? 'Revisa los recursos y la sesión prevista. Al convertirlo en tarea se retirará la clasificación Test o Práctico.'
      : 'Revisa los recursos asociados y la sesión prevista.';
  }
  function choices(id, items, selected, title) {
    const root = $(id);
    root.replaceChildren();
    const legend = document.createElement('legend'); legend.textContent = title; root.append(legend);
    for (const [key, name] of items) {
      const label = document.createElement('label');
      label.className = 'registry-preparation-choice';
      const control = document.createElement('input');
      control.type = 'checkbox'; control.value = key; control.checked = selected.includes(key);
      label.append(control, document.createTextNode(name)); root.append(label);
    }
  }
  function showResources(entry, item, material, document) {
    const refs = new Set(item?.resourceRefs ?? []);
    const resources = material ? (item ? [item] : []) : (document.resources ?? []).filter(resource => refs.has(resource.id));
    renderRegistryResources($('registry-resources'), resources, entry.moduleCode, makeResourceLink);
  }
  function finish() {
    const { origin, onReturn } = context;
    clear();
    onStateChange();
    if (onReturn) onReturn();
    else {
      const target = origin?.isConnected ? origin : $(origin?.id) ?? $('preparation-add-item');
      target.focus({ preventScroll: true });
    }
  }
  function close() {
    if (isBusy() || saving || !context || dirty() && !window.confirm('¿Descartar los cambios de esta ficha?')) return;
    finish();
  }
  function clear() {
    if (!context) return;
    context = null; initial = null; blocked = false;
    dialog.close();
    fields.hidden = true;
    input('note').value = '';
    $('registry-link-assignment-field').hidden = false;
    associations.hidden = true;
    $('registry-preparation-delete').hidden = true;
    $('registry-sheet-download').hidden = true;
    $('registry-resources').replaceChildren(); $('registry-resources').hidden = true;
    showError();
  }
  function open(options) {
    if (isBusy() || context || dialog.open) return;
    context = options;
    const { entry, item, material, sessionId, document: unit } = options;
    const itemType = material && item?.type === 'exam' ? 'exam-resource' : item && (material ? item.type : taskType(item));
    const firstType = itemType || (sessionId ? 'exam' : 'task');
    select(type, !item ? typeOptions : typeOptions.filter(([value]) => resourceKind(value) === Boolean(material)), firstType);
    const sessions = (unit.sessions ?? []).filter(session => canScheduleExam(session) || item?.presentation?.sessionId === session.id);
    select(input('session'), [['', 'Sin sesión asignada'], ...sessions
      .map(session => [session.id, `S${session.number} · ${session.date}`])], sessionId ?? item?.presentation?.sessionId ?? '');
    input('title').value = item?.title ?? '';
    input('code').value = item?.code ?? '';
    setExamParts(item?.examPart ?? '');
    input('ready').checked = material ? Boolean(item && resourceIsPrepared(unit, item)) : item?.preparation === 'ready';
    input('note').value = item?.preparationNote ?? '';
    input('location-kind').value = item?.location?.kind ?? 'https';
    input('location').value = locationInput(item?.location);
    input('public').checked = item?.location?.public === true;
    input('audience').value = item ? item.audience ?? '' : 'both';
    input('description').value = item?.description ?? '';
    input('version').value = item?.version ?? '';
    input('common').checked = (unit.unit?.commonResourceRefs ?? []).includes(item?.id);
    choices('registry-preparation-links', (unit.resources ?? []).map(resource => [resource.id, resource.title]), item?.resourceRefs ?? [], 'Recursos asociados');
    choices('registry-preparation-owners', (unit.tasks ?? []).map(task => [task.id, `${task.code} · ${task.title}`]),
      (unit.tasks ?? []).filter(task => task.resourceRefs?.includes(item?.id)).map(task => task.id), 'Tareas o exámenes asociados');
    $('registry-title').textContent = item ? [entry.moduleCode, entry.unitCode, item.code, item.title].filter(Boolean).join(' · ')
      : `${entry.moduleCode} · ${entry.unitCode} · ${sessionId ? 'Nuevo examen' : 'Añadir recurso'}`;
    $('registry-help').textContent = options.staged ? 'Confirma estos cambios con Guardar preparación.' : 'Las notas y los demás borradores conservan su propio guardado.';
    $('registry-session-context').textContent = '';
    $('registry-session-context').hidden = true;
    $('registry-followup').replaceChildren();
    for (const id of ['registry-mark-prepared-label', 'registry-activity-actions', 'registry-postponement-field', 'registry-postpone',
      'registry-return-presentation', 'registry-message', 'registry-recovery-actions']) $(id).hidden = true;
    $('registry-preparation-delete').hidden = !(options.remove || options.beginRemoval);
    $('registry-save').hidden = false;
    $('registry-save').textContent = options.staged ? item ? 'Aplicar cambios' : 'Añadir al borrador' : 'Guardar ficha';
    $('registry-preparation-material').querySelector('details').open = false;
    const tracking = taskDetails(item);
    for (const field of taskDateFields) {
      const control = $('registry-' + field);
      control.setCustomValidity('');
      control.value = tracking[field];
    }
    $('registry-presented').checked = tracking.presented;
    $('registry-corrected').checked = tracking.corrected;
    const links = taskLinkValues(unit, item);
    for (const [key, control] of linkControls) control.value = links[key];
    showResources(entry, item, material, unit);
    fields.hidden = false;
    showFields();
    initial = JSON.stringify(read());
    availability();
    dialog.showModal();
    const focusLink = editableLinkTypes().includes(options.focusLink) ? linkControls.get(options.focusLink) : null;
    (focusLink ?? (sessionId ? input('code') : item ? input('title') : type)).focus();
    onStateChange();
  }
  function availability() {
    if (!context) return;
    const disabled = isBusy() || saving || blocked;
    for (const control of fields.querySelectorAll('input, select, textarea')) control.disabled = disabled;
    for (const control of associations.querySelectorAll('input')) control.disabled = disabled;
    for (const id of trackingControls) $(id).disabled = disabled || !showTracking();
    const linkTypes = editableLinkTypes();
    for (const [key, control] of linkControls) control.disabled = disabled || !linkTypes.includes(key);
    $('registry-postponement').disabled = true;
    const requiresDates = showTracking() && $('registry-presented').checked && !taskDetails(context.item).presented;
    for (const field of taskDateFields) $('registry-' + field).required = requiresDates;
    type.disabled = disabled || Boolean(context.sessionId && !context.item);
    input('audience').disabled = disabled || input('location-kind').value === 'github';
    $('registry-save').disabled = disabled || !dirty();
    $('registry-sheet-download').hidden = !blocked;
    $('registry-sheet-download').disabled = isBusy() || saving;
    $('registry-preparation-delete').disabled = disabled;
    $('registry-close').disabled = isBusy() || saving;
  }
  function setExamParts(value) {
    const parts = [['', 'Sin especificar'], ['test', 'Test'], ['practical', 'Práctico']];
    if (type.value === 'exam') parts.push(['both', 'Test y práctico']);
    select(input('exam-part'), parts, value);
  }
  form.addEventListener('input', () => {
    if (!context) return;
    showError();
    showFields(); availability(); onStateChange();
  });
  type.addEventListener('change', () => {
    if (!context) return;
    setExamParts('');
    if (!context.item && type.value === 'guide') input('location-kind').value = 'github';
    showFields(); availability(); onStateChange();
  });
  $('registry-presented').addEventListener('change', () => {
    if (!context || !showTracking() || !$('registry-presented').checked || taskDetails(context.item).presented) return;
    const defaults = presentationDefaults(context.item ?? {});
    for (const field of taskDateFields) if (!$('registry-' + field).value) $('registry-' + field).value = defaults[field];
    availability(); onStateChange();
  });
  form.addEventListener('submit', async event => {
    if (!context) return;
    event.preventDefault();
    if (isBusy() || saving || blocked || !dirty()) return;
    saving = true;
    availability();
    try { await context.apply(read(), resourceKind(type.value)); finish(); }
    catch (error) {
      const feedback = saveErrorFeedback(error);
      blocked = feedback.requiresReload || ['PREPARATION_STALE', 'TASK_UNIT_STALE', 'HTTP_422'].includes(error.code);
      showError(blocked && feedback.requiresReload ? feedback.message : error.message);
    } finally { saving = false; availability(); onStateChange(); }
  });
  $('registry-preparation-delete').addEventListener('click', () => {
    if (!context || isBusy() || saving || blocked || !(context.remove || context.beginRemoval)) return;
    if (dirty() && !window.confirm('¿Descartar los cambios de esta ficha antes de retirar el elemento?')) return;
    try {
      if (context.beginRemoval) {
        const begin = context.beginRemoval;
        finish();
        begin();
      } else if (context.remove()) finish();
    }
    catch (error) { showError(error.message); }
  });
  $('registry-sheet-download').addEventListener('click', () => { if (context && !isBusy()) downloadDraft(); });
  $('registry-close').addEventListener('click', close);
  dialog.addEventListener('cancel', event => { if (context) { event.preventDefault(); close(); } });
  return { open, clear, availability, hasPending: () => dirty() || blocked, isOpen };
}
