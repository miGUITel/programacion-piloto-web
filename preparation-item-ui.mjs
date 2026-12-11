import { locationInput, resourceTypes } from './resources.mjs?v=20261211-preparation-items';
import { taskType } from './preparation-tasks.mjs?v=20261211-preparation-items';
import { canScheduleExam } from './task-plan.mjs?v=20261208-rf42';
import { renderRegistryResources } from './task-registry-ui.mjs?v=20261211-preparation-items';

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
  let context = null, initial = null;
  const dialog = $('registry-dialog'), form = $('registry-form');
  const fields = $('registry-preparation-fields');
  const type = $('preparation-new-type');
  const readyLabel = $('preparation-new-ready-label');
  const errorMessage = $('registry-preparation-error');
  const input = id => $('preparation-new-' + id);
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
    const identity = { type: type.value === 'exam-resource' ? 'exam' : type.value, title: input('title').value };
    if (!resourceKind(type.value)) return {
      ...identity, code: input('code').value, sessionId: input('session').value,
      examPart: input('exam-part').value, preparation: input('ready').checked ? 'ready' : 'draft',
      resourceIds: selectedIds('registry-preparation-links', context.item?.resourceRefs ?? []),
    };
    return {
      ...identity, examPart: input('exam-part').value, locationKind: input('location-kind').value,
      location: input('location').value, public: input('public').checked, audience: input('audience').value,
      description: input('description').value, version: input('version').value, common: input('common').checked,
      taskIds: [...$('registry-preparation-owners').querySelectorAll('input:checked')].map(control => control.value),
    };
  }
  const isOpen = () => Boolean(context);
  const dirty = () => isOpen() && JSON.stringify(read()) !== initial;
  function showFields() {
    const material = resourceKind(type.value), exam = type.value === 'exam';
    const github = input('location-kind').value === 'github';
    const common = ['presentation', 'web', 'notes'].includes(type.value);
    $('registry-preparation-activity').hidden = material;
    $('registry-preparation-material').hidden = !material;
    const tip = $('registry-preparation-recovery-tip');
    tip.hidden = !exam || Boolean(context.item);
    if (tip.hidden) input('code').removeAttribute('aria-describedby'); else input('code').setAttribute('aria-describedby', tip.id);
    readyLabel.textContent = exam ? 'Preparado' : 'Preparada';
    $('registry-preparation-exam-part').hidden = !exam && type.value !== 'exam-resource';
    $('registry-preparation-session').hidden = material || Boolean(context.item && !context.isNew);
    $('registry-preparation-owners').hidden = !material || !(context.document.tasks?.length);
    $('registry-preparation-links').hidden = material || !(context.document.resources?.length);
    $('registry-preparation-common').hidden = !material || !common;
    $('registry-preparation-public').hidden = !material || input('location-kind').value !== 'https';
    $('registry-preparation-location-label').textContent = github ? 'Ruta o enlace privado de GitHub (.md)'
      : input('location-kind').value === 'workspace' ? 'Ruta relativa del archivo' : 'Enlace HTTPS';
    input('audience').disabled = github;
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
    const origin = context.origin;
    clear();
    onStateChange();
    const target = origin?.isConnected ? origin : $(origin?.id) ?? $('preparation-add-item');
    target.focus({ preventScroll: true });
  }
  function close() {
    if (isBusy() || !context || dirty() && !window.confirm('¿Descartar los cambios de esta ficha? El borrador de Preparación se conserva.')) return;
    finish();
  }
  function clear() {
    if (!context) return;
    context = null; initial = null;
    dialog.close();
    fields.hidden = true;
    $('registry-resources').replaceChildren(); $('registry-resources').hidden = true;
    showError();
  }
  function open(options) {
    if (isBusy() || context || dialog.open) return;
    context = options;
    const { entry, item, material, sessionId, document: unit } = options;
    const itemType = material && item?.type === 'exam' ? 'exam-resource' : item && (material ? item.type : taskType(item));
    const firstType = itemType || (sessionId ? 'exam' : 'task');
    select(type, typeOptions, firstType);
    type.disabled = Boolean(item || sessionId);
    const sessions = sessionId ? unit.sessions.filter(canScheduleExam) : unit.sessions;
    select(input('session'), [['', 'Sin sesión asignada'], ...sessions
      .map(session => [session.id, `S${session.number} · ${session.date}`])], sessionId ?? item?.presentation?.sessionId ?? '');
    input('title').value = item?.title ?? '';
    input('code').value = item?.code ?? '';
    setExamParts(item?.examPart ?? '');
    input('ready').checked = item?.preparation === 'ready';
    input('location-kind').value = item?.location?.kind ?? 'https';
    input('location').value = locationInput(item?.location);
    input('public').checked = item?.location?.public === true;
    input('audience').value = item ? item.audience ?? '' : 'both';
    input('description').value = item?.description ?? '';
    input('version').value = item?.version ?? '';
    input('common').checked = (unit.unit.commonResourceRefs ?? []).includes(item?.id);
    choices('registry-preparation-links', (unit.resources ?? []).map(resource => [resource.id, resource.title]), item?.resourceRefs ?? [], 'Recursos asociados');
    choices('registry-preparation-owners', (unit.tasks ?? []).map(task => [task.id, `${task.code} · ${task.title}`]),
      (unit.tasks ?? []).filter(task => task.resourceRefs?.includes(item?.id)).map(task => task.id), 'Tareas o exámenes asociados');
    $('registry-title').textContent = item ? [entry.moduleCode, entry.unitCode, item.code, item.title].filter(Boolean).join(' · ')
      : `${entry.moduleCode} · ${entry.unitCode} · ${sessionId ? 'Nuevo examen' : 'Añadir recurso'}`;
    $('registry-help').textContent = 'Aplica los cambios al borrador y confírmalos con Guardar preparación.';
    $('registry-session-context').textContent = options.detail ?? '';
    $('registry-session-context').hidden = !options.detail;
    $('registry-followup').replaceChildren();
    for (const id of ['registry-dates', 'registry-checks', 'registry-links', 'registry-postponement-field', 'registry-postpone',
      'registry-return-presentation', 'registry-message', 'registry-recovery-actions']) $(id).hidden = true;
    $('registry-preparation-delete').hidden = !item;
    $('registry-save').hidden = false;
    $('registry-save').textContent = item ? 'Aplicar cambios' : 'Añadir al borrador';
    showResources(entry, item, material, unit);
    fields.hidden = false;
    showFields();
    initial = JSON.stringify(read());
    availability();
    dialog.showModal();
    (sessionId ? input('code') : item ? input('title') : type).focus();
    onStateChange();
  }
  function availability() {
    if (!context) return;
    for (const control of fields.querySelectorAll('input, select, textarea')) control.disabled = isBusy();
    for (const control of form.querySelectorAll('#registry-dates input, #registry-checks input, #registry-links input, #registry-postponement')) control.disabled = true;
    type.disabled = isBusy() || Boolean(context.item || context.sessionId);
    input('audience').disabled = isBusy() || input('location-kind').value === 'github';
    $('registry-save').disabled = isBusy() || !dirty();
    $('registry-preparation-delete').disabled = isBusy();
    $('registry-close').disabled = isBusy();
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
    if (type.value === 'guide') input('location-kind').value = 'github';
    showFields(); availability(); onStateChange();
  });
  form.addEventListener('submit', event => {
    if (!context) return;
    event.preventDefault();
    if (isBusy() || !dirty()) return;
    try { context.apply(read(), resourceKind(type.value)); finish(); }
    catch (error) { showError(error.message); }
  });
  $('registry-preparation-delete').addEventListener('click', () => {
    if (!context || isBusy()) return;
    try { if (context.remove()) finish(); }
    catch (error) { showError(error.message); }
  });
  $('registry-close').addEventListener('click', close);
  dialog.addEventListener('cancel', event => { if (context) { event.preventDefault(); close(); } });
  return { open, clear, availability, hasPending: dirty, isOpen };
}
