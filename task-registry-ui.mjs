import { TaskRegistryStore } from './general-notes.mjs?v=20261208-mo-progress';
import { taskDateFields, taskDetails } from './module-views.mjs?v=20261208-mo-progress';
import { TaskEditError, taskEditTarget, taskEditSnapshot, assertTaskRead, assertSessionTaskDraft, prepareTaskSave, saveTaskDocument } from './task-edit.mjs?v=20261213-unified-sheet';
import { taskLinkLabel, taskLinkTypes, taskLinkValues } from './task-links.mjs?v=20261128-rf44';
import { resourceTypes } from './resources.mjs?v=20261109-common-preparation';
import { createResourceIcon, resourceGroup } from './row-resources-ui.mjs?v=20261213-exam-moodle';
import { presentationDefaults } from './task-cycle.mjs?v=20261208-mo-progress';
import { examSchedulingChoices, taskHeading, taskPostponementSessions } from './task-plan.mjs?v=20261208-rf42';
import { sessionDisplayLabel } from './replanning.mjs?v=20261109-common-preparation';
import { prepareTaskReadinessSave, PreparationError } from './preparation.mjs?v=20261213-rf25';
import { prepareActivitySheetSave } from './activity-sheet-edit.mjs?v=20261213-exam-moodle';
import { saveErrorFeedback, isValidDate } from './core.mjs?v=20261208-mo-progress';

const $ = id => document.getElementById(id);
const formatDate = date => date.split('-').reverse().join('/');
const describeSession = (document, session, date = session.date) => `${sessionDisplayLabel(document, session)} · ${formatDate(date)}`;

export function renderRegistryResources(container, resources, moduleCode, link) {
  const controls = resources.map(resource => {
    const kind = resource.type === 'moodle' ? taskLinkLabel('moodle', resource.location?.url)
      : resource.type === 'exam' && resource.examPart ? (resource.examPart === 'test' ? 'Test' : 'Práctico')
        : resourceTypes[resource.type];
    const label = `${kind} · ${resource.title}`;
    const control = link(resource, moduleCode, '');
    const icon = resourceGroup(resource);
    control.classList.add('resource-icon');
    control.setAttribute('aria-label', label);
    control.title = label;
    control.dataset.resourceGroup = icon;
    control.append(createResourceIcon(icon));
    return control;
  });
  container.replaceChildren(...controls);
  container.hidden = !controls.length;
}

/** One independent editor for official, legacy and historic tasks. */
export function createTaskRegistryUI({ isBusy, setBusy, canOpen, onChange, onStateChange, unitStore, getActive, onSaved, onBlocked, capturePosition, restorePosition, makeResourceLink, getPreparationRecords = () => [], itemEditor, beginRemoval, isPreparationItemOpen = () => false, makeExamAction = () => null, makeTaskNotesActions, openTaskNotes }) {
  let token = null, current = null, loaded = null, blocked = false, sourceStore = null, position = null;
  let sessionContext = null;
  const stores = new Map(), records = new Map(); let failures = [];
  const linksSection = $('registry-links');
  const resourcesSection = $('registry-resources');
  const markPrepared = $('registry-mark-prepared');
  const markPreparedLabel = $('registry-mark-prepared-label');
  const activityActions = $('registry-activity-actions');
  const editSheet = $('registry-edit-sheet');
  const noteActions = $('registry-task-notes');
  const linkInputs = new Map(taskLinkTypes.map(type => [type, $('registry-link-' + type)]).filter(([, input]) => input));
  const postponing = () => sessionContext?.action === 'postpone';
  const schedulingExam = () => sessionContext?.action === 'schedule-exam';
  const planningOnly = () => postponing() || schedulingExam();
  const recording = () => sessionContext?.action === 'add' || sessionContext?.action === 'present';
  const inspecting = () => sessionContext?.action === 'inspect';
  const trackingReadOnly = () => planningOnly() || inspecting();
  const canEditLinks = () => Boolean(current && !sessionContext && current.type !== 'exam' && linksSection && linkInputs.size === taskLinkTypes.length);
  function readTracking() {
    const values = Object.fromEntries(taskDateFields.map(field => [field, $('registry-' + field).value]));
    values.presented = $('registry-presented').checked;
    values.corrected = $('registry-corrected').checked;
    if (canEditLinks()) values.links = Object.fromEntries([...linkInputs].map(([type, input]) => [type, input.value.trim()]));
    return values;
  }
  function readForm() {
    if (inspecting()) return {};
    if (schedulingExam()) {
      const { action, sessionId } = sessionContext;
      return { sessionPresentation: { action, sessionId } };
    }
    if (postponing()) {
      const { action, sessionId } = sessionContext;
      const to = $('registry-postponement').value;
      return to === '' ? {} : { sessionPresentation: { action, sessionId, toSessionId: to === 'undated' ? null : to.slice('session:'.length) } };
    }
    const values = readTracking();
    if (recording()) {
      const { action, sessionId } = sessionContext;
      values.sessionPresentation = { action, sessionId };
    }
    return values;
  }
  const target = () => loaded && current ? taskEditTarget(loaded.document, current) : null;
  const canMarkPrepared = () => Boolean(target() && (current.officialTaskId || current.registryTaskId));
  const session = () => loaded?.document.sessions?.find(item => item.id === sessionContext?.sessionId);
  function savedForm() {
    const details = taskDetails(target());
    return canEditLinks() ? { ...details, links: taskLinkValues(loaded.document, target()) } : details;
  }
  const changed = () => JSON.stringify(readForm()) !== JSON.stringify(postponing() || inspecting() ? {} : savedForm());
  const pending = () => Boolean(loaded && (blocked || changed()));
  const canSwitchEditor = () => Boolean(loaded && !isBusy() && !blocked && !planningOnly() && !isPreparationItemOpen());
  function message(value = '', kind = '') { $('registry-message').textContent = value; $('registry-message').className = 'message ' + kind; $('registry-message').hidden = !value; }
  function availability() {
    if (isPreparationItemOpen()) return;
    markPreparedLabel.hidden = !canMarkPrepared();
    markPrepared.disabled = isBusy() || blocked || markPreparedLabel.hidden;
    activityActions.hidden = !itemEditor || !current?.officialTaskId || !(position?.sessionControlId || position?.bandControlId) || planningOnly();
    editSheet.disabled = !canSwitchEditor();
    if (makeTaskNotesActions) for (const button of noteActions.querySelectorAll('button')) button.disabled = !canSwitchEditor();
    $('registry-save').disabled = isBusy() || blocked || !loaded || !changed();
    $('registry-postpone').disabled = isBusy() || blocked;
    $('registry-return-presentation').disabled = isBusy() || blocked;
    $('registry-reload').disabled = isBusy() || !loaded;
    $('registry-close').disabled = isBusy();
    $('registry-download').disabled = isBusy() || !loaded;
    const disabled = isBusy() || blocked || trackingReadOnly();
    const required = !trackingReadOnly() && $('registry-presented').checked && !taskDetails(target()).presented;
    taskDateFields.forEach(field => { $('registry-' + field).required = required; $('registry-' + field).disabled = disabled; });
    for (const id of ['registry-presented', 'registry-corrected']) $(id).disabled = disabled || recording();
    $('registry-postponement').disabled = isBusy() || blocked || !postponing();
    for (const input of linkInputs.values()) input.disabled = isBusy() || blocked || !canEditLinks();
  }
  function storeFor(code) {
    if (!stores.has(code)) stores.set(code, new TaskRegistryStore({ token, moduleCode: code }));
    return stores.get(code);
  }
  function fill() {
    const details = savedForm();
    fillTracking(details);
    if (linksSection) linksSection.hidden = !canEditLinks();
    for (const [type, input] of linkInputs) input.value = details.links?.[type] ?? '';
    renderResources();
  }
  function renderResources() {
    if (!resourcesSection || !makeResourceLink) return;
    const refs = new Set(target()?.resourceRefs ?? []);
    const resources = (loaded.document.resources ?? []).filter(resource => refs.has(resource.id));
    renderRegistryResources(resourcesSection, resources, current.entry.moduleCode, makeResourceLink);
  }
  function fillTracking(details) {
    taskDateFields.forEach(field => { $('registry-' + field).value = details[field]; $('registry-' + field).setCustomValidity(''); });
    $('registry-presented').checked = details.presented; $('registry-corrected').checked = details.corrected;
  }
  function showPreparationNote(note) {
    const text = typeof note === 'string' ? note.trim() : '';
    $('registry-preparation-note-text').textContent = text;
    $('registry-preparation-note').hidden = !text;
  }
  function showContextSummary() {
    const document = loaded.document;
    const item = target();
    const exam = item.type === 'exam';
    const describe = (session, date) => describeSession(document, session, date);
    const planned = document.sessions?.find(session => session.id === item.presentation?.sessionId);
    const actual = document.sessions?.find(session => session.id === item.task?.presentedSessionId);
    const source = session();
    const summary = [];
    if (planned) summary.push(`${exam ? 'Previsto' : 'Prevista'} en ${describe(planned)}`);
    else if (current.officialTaskId || sessionContext || item.presentationHistory?.length) summary.push('Sin fecha prevista');
    if (schedulingExam() && source) summary.push(`Programar en ${describe(source)}`);
    else if (recording() && source) summary.push(`Registrar desde ${describe(source)}`);
    else if (item.taskPresented && actual) summary.push(`Presentada en ${describe(actual, isValidDate(item.task.presentedOn) ? item.task.presentedOn : actual.date)}`);
    else if ((item.type || 'task') === 'task' && item.taskPresented && item.task?.presentedOn) summary.push(`Presentada el ${formatDate(item.task.presentedOn)}`);
    const history = Array.isArray(item.presentationHistory) ? item.presentationHistory : [];
    const previous = history.findLast(entry => source && entry?.presentation?.sessionId === source.id) ?? history.at(-1);
    if (isValidDate(previous?.date)) {
      const original = document.sessions?.find(session => session.id === previous.presentation?.sessionId);
      summary.push(`Aplazada desde ${original ? describe(original, previous.date) : formatDate(previous.date)}`);
    }
    $('registry-session-context').textContent = summary.join(' · ');
    $('registry-session-context').hidden = !summary.length;
    showPreparationNote(item.preparationNote);
    markPrepared.checked = item.preparation === 'ready';
    const caption = exam ? 'Preparado' : 'Preparada';
    markPrepared.setAttribute?.('aria-label', caption);
    if (markPreparedLabel.lastElementChild) markPreparedLabel.lastElementChild.textContent = caption;
  }
  function showTaskNotesActions(item) {
    if (!makeTaskNotesActions || !openTaskNotes || !current.officialTaskId) return;
    const row = { ...current, code: item.code, title: item.title, type: item.type, teachingNotes: item.teachingNotes };
    noteActions.replaceChildren(makeTaskNotesActions(row, mode => switchEditor((task, previous) => openTaskNotes(task, mode, previous))));
  }
  function showSessionContext() {
    const document = loaded.document;
    const item = target();
    const source = session();
    const exam = current.type === 'exam';
    const presented = exam ? 'Presentado' : 'Presentada';
    const corrected = exam ? 'Corregido' : 'Corregida';
    const saveLabel = exam ? 'Guardar examen' : 'Guardar tarea';
    $('registry-presented-date-label').textContent = presented;
    $('registry-presented-label').textContent = presented;
    $('registry-corrected-label').textContent = corrected;
    showContextSummary();
    $('registry-postponement-field').hidden = !postponing();
    $('registry-dates').hidden = trackingReadOnly();
    $('registry-checks').hidden = trackingReadOnly() || recording();
    $('registry-postpone').hidden = sessionContext?.action !== 'present';
    $('registry-return-presentation').hidden = !postponing();
    $('registry-tracking-title').hidden = true;
    $('registry-save').hidden = inspecting();
    const help = schedulingExam() ? 'Confirma la sesión prevista del examen. El aviso al alumnado se registra por separado.'
      : postponing() ? '¿No se presentó en esta sesión? Elige otra fecha o déjala pendiente.'
      : inspecting() ? 'Consulta la sesión prevista y el historial de la tarea.'
      : sessionContext?.action === 'review' && item.taskPresented ? `Para rectificar, revisa las marcas ${presented} y ${corrected} y guarda la ficha.`
        : sessionContext ? '' : exam ? 'Guardar examen aplica el seguimiento de esta ficha.' : 'Guardar tarea aplica el seguimiento y los enlaces de esta ficha.';
    $('registry-help').textContent = [help, 'Las notas pendientes de Unidad se conservan.'].filter(Boolean).join(' ');
    $('registry-save').textContent = schedulingExam() ? 'Guardar programación' : postponing() ? 'Guardar aplazamiento' : saveLabel;
    $('registry-postponement').value = '';
    if (postponing() && source) {
      const select = $('registry-postponement');
      const options = [['', 'Elige qué hacer'], ['undated', 'Pendiente de nueva fecha'],
        ...taskPostponementSessions(document, source).map(session => ['session:' + session.id, describeSession(document, session)])];
      select.replaceChildren(...options.map(([value, label]) => {
        const option = globalThis.document.createElement('option'); option.value = value; option.textContent = label; return option;
      }));
    }
  }
  function defaults() {
    if ($('registry-presented').checked && !taskDetails(target()).presented) {
      const date = session()?.date;
      const values = presentationDefaults(target(), date);
      if (recording() && date) values.presentedOn = date;
      for (const field of taskDateFields) if (!$('registry-' + field).value) $('registry-' + field).value = values[field];
    }
    availability(); onStateChange();
  }
  function hasQuickDraft() {
    if (!recording()) return changed();
    const item = target(), date = session()?.date, saved = taskDetails(item);
    const baseline = saved.presented ? saved : {
      ...presentationDefaults(item, date), ...(date ? { presentedOn: date } : {}), presented: true, corrected: saved.corrected,
    };
    return Object.entries(readTracking()).some(([field, value]) => value !== baseline[field]);
  }
  function switchEditor(openEditor) {
    if (!canSwitchEditor() || activityActions.hidden) return;
    if (hasQuickDraft() && !window.confirm('Hay cambios sin guardar en el seguimiento. ¿Quieres descartarlos para abrir el otro editor?')) return;
    const task = current, previous = position;
    clear();
    onStateChange();
    restorePosition(previous);
    return openEditor(task, previous);
  }
  function close() {
    if (isBusy() || isPreparationItemOpen() || (pending() && !window.confirm('Hay cambios sin guardar en esta tarea. ¿Descartarlos y cerrar?'))) return;
    const previous = position; clear(); onStateChange(); restorePosition(previous);
  }
  function clear() {
    current = null; loaded = null; blocked = false; sourceStore = null; position = null;
    sessionContext = null;
    if (!isPreparationItemOpen()) $('registry-dialog').close();
    activityActions.hidden = true;
    noteActions.replaceChildren?.();
    $('registry-title').textContent = '';
    showPreparationNote();
    taskDateFields.forEach(field => { $('registry-' + field).value = ''; });
    if (linksSection) linksSection.hidden = true;
    if (makeResourceLink && resourcesSection) { resourcesSection.replaceChildren(); resourcesSection.hidden = true; }
    for (const input of linkInputs.values()) input.value = '';
    $('registry-presented').checked = false; $('registry-corrected').checked = false; message();
  }
  function remember(task, result) {
    if (task.registryTaskId) records.set(task.entry.moduleCode, { entry: { moduleCode: task.entry.moduleCode, path: task.entry.path }, document: result.document, registry: true });
  }
  async function open(task, action, value, reloading = false, focusLink, origin = null) {
    if (isBusy() || !token || isPreparationItemOpen() || (!reloading && ($('registry-dialog').open || !canOpen(task)))) return;
    if (!reloading) position = capturePosition(origin);
    let opened = false;
    setBusy(true);
    try {
      const candidate = task.registryTaskId ? storeFor(task.entry.moduleCode) : unitStore(task.entry);
      const result = await candidate.load();
      const active = getActive();
      assertTaskRead(result, task, active);
      const fromSession = origin?.sessionId ? origin : null;
      assertSessionTaskDraft(result, task, fromSession, active);
      if (origin?.action === 'schedule-exam') {
        const session = result.document.sessions.find(session => session.id === origin.sessionId);
        if (!examSchedulingChoices(session, result.document).some(exam => exam.id === task.officialTaskId)) {
          throw new TaskEditError('TASK_SESSION_STALE', 'El examen o la sesión ya no están disponibles para programar. Revisa la unidad.');
        }
      }
      sourceStore = candidate;
      loaded = result; current = task; sessionContext = fromSession; blocked = false; fill();
      $('registry-recovery-actions').hidden = false;
      remember(task, result);
      const item = target(); $('registry-title').textContent = taskHeading(task.entry.moduleCode, item.code || task.code, item.title || task.title);
      showTaskNotesActions(item);
      if ($('registry-followup')) $('registry-followup').textContent = '';
      const followup = makeExamAction(task); if (followup) $('registry-followup')?.append(followup);
      if (action) $(action === 'presented' ? 'registry-presented' : 'registry-corrected').checked = value;
      if (recording() || postponing()) {
        $('registry-presented').checked = true;
        $('registry-presentedOn').value = '';
      }
      showSessionContext();
      defaults(); message();
      if (active?.path === task.entry.path) {
        const localItem = taskEditTarget(active.draft, task);
        const localTracking = JSON.stringify(taskDetails(localItem)) !== JSON.stringify(taskDetails(item));
        const localLinks = canEditLinks() && JSON.stringify(taskLinkValues(active.draft, localItem)) !== JSON.stringify(taskLinkValues(result.document, item));
        if (localTracking || localLinks) {
          message('Esta tarea también tiene cambios pendientes en Unidad. Aquí se muestra lo guardado en GitHub; no se sustituirán esos cambios silenciosamente.', 'warning');
        }
      }
      if (!$('registry-dialog').open) $('registry-dialog').showModal();
      opened = true;
    } catch (error) {
      if (error.code === 'TASK_UNIT_STALE') onBlocked(task, error);
      const text = error instanceof TaskEditError ? error.message : 'No se ha podido leer la tarea. No se ha cambiado ningún dato. Se conserva cualquier borrador anterior.';
      if (reloading) message(text, 'error'); else { onChange(text, 'error'); restorePosition(position); }
    }
    finally {
      setBusy(false); availability(); onStateChange();
      if (opened && canEditLinks()) linkInputs.get(focusLink)?.focus?.();
      if (opened && sessionContext) $(schedulingExam() || inspecting() ? 'registry-close' : postponing() ? 'registry-postponement' : recording() ? 'registry-dueOn' : 'registry-presented').focus?.();
    }
  }
  function showSaveError(error) {
    if (error instanceof TaskEditError || error instanceof PreparationError) {
      message(error.message, 'warning');
      blocked = ['TASK_UNIT_STALE', 'PREPARATION_STALE'].includes(error.code);
    } else {
      const feedback = saveErrorFeedback(error);
      blocked = feedback.requiresReload || error.code === 'HTTP_422';
      message(feedback.message + ' [' + feedback.code + ']', feedback.kind);
    }
    if (blocked) onBlocked(current, error);
  }
  markPrepared.addEventListener('change', async () => {
    if (isPreparationItemOpen() || isBusy() || blocked || !canMarkPrepared()) return;
    const ready = markPrepared.checked;
    let confirmed = false;
    setBusy(true);
    try {
      const read = await sourceStore.load();
      if (read.sha !== loaded.sha) {
        throw new PreparationError('PREPARATION_STALE', 'El documento ha cambiado desde que abriste la ficha. Revisa la versión antes de guardar la preparación.');
      }
      const prepared = current.registryTaskId ? { document: structuredClone(read.document), unitDraft: null }
        : prepareTaskReadinessSave(read, current.entry, current.officialTaskId, getActive(), getPreparationRecords(), ready);
      if (current.registryTaskId) taskEditTarget(prepared.document, current).preparation = ready ? 'ready' : 'draft';
      const result = await saveTaskDocument(sourceStore, prepared, current, read.sha);
      onSaved(current, result, prepared);
      loaded = result;
      remember(current, result);
      showContextSummary();
      onChange();
      message(ready ? 'Preparación confirmada.' : 'Preparación retirada.', 'success');
      confirmed = true;
    } catch (error) {
      markPrepared.checked = target().preparation === 'ready';
      showSaveError(error);
    }
    finally {
      setBusy(false); availability(); onStateChange();
      if (confirmed) markPrepared.focus?.({ preventScroll: true });
    }
  });
  async function edit(task, focusLink, returnPosition) {
    if ((!task.officialTaskId && !task.registryTaskId) || !itemEditor) return open(task, undefined, undefined, false, focusLink);
    if (isBusy() || !token || $('registry-dialog').open || !canOpen(task)) return;
    const previousPosition = returnPosition ?? capturePosition();
    let read, candidate;
    setBusy(true);
    try {
      candidate = task.registryTaskId ? storeFor(task.entry.moduleCode) : unitStore(task.entry);
      read = await candidate.load();
      assertTaskRead(read, task, getActive());
    } catch (error) {
      read = null;
      if (error.code === 'TASK_UNIT_STALE') onBlocked(task, error);
      onChange(error instanceof TaskEditError ? error.message : 'No se ha podido leer la ficha.', 'error');
    } finally { setBusy(false); }
    if (!read) {
      restorePosition(previousPosition);
      return;
    }
    const base = read;
    const item = taskEditTarget(base.document, task);
    itemEditor.open({
      entry: task.entry, document: base.document, item, focusLink,
      onReturn: () => restorePosition(previousPosition),
      beginRemoval: task.officialTaskId && beginRemoval ? () => beginRemoval(task) : null,
      apply: async input => {
        setBusy(true);
        try {
          const prepared = prepareActivitySheetSave(base, task, input, getActive(), getPreparationRecords());
          const result = await saveTaskDocument(candidate, prepared, task, base.sha);
          remember(task, result);
          onSaved(task, result, prepared);
          onChange('Ficha guardada y confirmada.');
        } catch (error) {
          if (['TASK_UNIT_STALE', 'PREPARATION_STALE'].includes(error.code) || saveErrorFeedback(error).requiresReload) onBlocked(task, error);
          throw error;
        } finally { setBusy(false); }
      },
    });
  }
  $('registry-form').addEventListener('submit', async event => {
    event.preventDefault(); if (isPreparationItemOpen() || !loaded || isBusy() || blocked || !changed()) return;
    for (const field of planningOnly() ? [] : taskDateFields) {
      const input = $('registry-' + field); input.setCustomValidity(input.value && !isValidDate(input.value) ? 'Indica una fecha válida.' : '');
      if (!input.reportValidity()) return;
    }
    let confirmed = false;
    setBusy(true);
    try {
      const prepared = prepareTaskSave(loaded, current, readForm(), getActive());
      const result = await saveTaskDocument(sourceStore, prepared, current, loaded.sha);
      onSaved(current, result, prepared);
      loaded = result; remember(current, result);
      const success = schedulingExam() ? 'Examen programado y confirmado.'
        : postponing() ? 'Aplazamiento guardado y confirmado.'
          : current.type === 'exam' ? 'Examen guardado y confirmado en GitHub.' : 'Tarea guardada y confirmada en GitHub.';
      sessionContext = null; fill(); showSessionContext(); onChange(success); confirmed = true;
    } catch (error) { showSaveError(error); }
    finally { setBusy(false); availability(); onStateChange(); if (confirmed) close(); }
  });
  $('registry-reload').addEventListener('click', async () => {
    if (!current || isBusy() || (pending() && !window.confirm('Descarga el borrador si quieres conservarlo. ¿Descartarlo y leer la versión actual de GitHub?'))) return;
    await open(current, undefined, undefined, true, undefined, sessionContext);
  });
  $('registry-download').addEventListener('click', () => {
    if (!loaded || isBusy()) return;
    let doc;
    try { doc = taskEditSnapshot(loaded, current, readForm()).document; }
    catch (error) { message(error.message, 'warning'); return; }
    const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2) + '\n'], { type: 'application/json;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = current.entry.moduleCode + '-' + (current.registryTaskId ? 'tareas' : current.entry.unitCode) + '-borrador-tarea.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('registry-close').addEventListener('click', close);
  editSheet.addEventListener('click', () => switchEditor((task, previous) => edit(task, undefined, previous)));
  $('registry-dialog').addEventListener('cancel', event => { if (!isPreparationItemOpen()) { event.preventDefault(); close(); } });
  $('registry-postpone').addEventListener('click', () => {
    if (isBusy() || blocked || sessionContext?.action !== 'present') return;
    const date = session()?.date;
    const baseline = presentationDefaults(target(), date);
    if (date) baseline.presentedOn = date;
    if (taskDateFields.some(field => $('registry-' + field).value !== baseline[field])
      && !window.confirm('Has editado las fechas de presentación. ¿Quieres descartarlas y aplazar la tarea?')) return;
    fillTracking({ ...baseline, presented: true, corrected: taskDetails(target()).corrected });
    sessionContext = { ...sessionContext, action: 'postpone' };
    showSessionContext(); availability(); onStateChange(); $('registry-postponement').focus();
  });
  $('registry-return-presentation').addEventListener('click', () => {
    if (isBusy() || blocked || !postponing()) return;
    sessionContext = { ...sessionContext, action: 'present' };
    showSessionContext(); availability(); onStateChange(); $('registry-dueOn').focus();
  });
  $('registry-presented').addEventListener('change', defaults);
  $('registry-postponement')?.addEventListener('change', () => { availability(); onStateChange(); });
  for (const field of [...taskDateFields.map(field => 'registry-' + field), 'registry-corrected']) $(field).addEventListener('input', () => { $(field).setCustomValidity(''); availability(); onStateChange(); });
  for (const input of linkInputs.values()) input.addEventListener('input', () => { availability(); onStateChange(); });
  return { connect(value) { token = value; }, disconnect() { clear(); token = null; stores.clear(); records.clear(); failures = []; },
    isOpen: () => $('registry-dialog').open, hasPending: pending, open, edit, availability,
    openFromUnit(task, origin) { return open(task, undefined, undefined, false, undefined, origin); },
    openLink(task, type) { if (linkInputs.has(type)) return edit(task, type); },
    records: () => [...records.values()], failures: () => failures,
    acceptExternal(task, result) { remember(task, result); },
    async load(catalog) {
      records.clear(); failures = [];
      await Promise.all(catalog.modules.filter(module => module.taskRegistry).map(async module => {
        try { const result = await storeFor(module.code).load(); records.set(module.code, { entry: { moduleCode: module.code, path: module.taskRegistry }, document: result.document, registry: true }); }
        catch { failures.push(module.code); }
      }));
    }
  };
}
