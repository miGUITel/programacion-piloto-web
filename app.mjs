import { createReplanningUI } from './replanning-ui.mjs?v=20261109-common-preparation';
import { createWeeklyScheduleUI } from './weekly-schedule-ui.mjs?v=20261213-unified-sheet';
import { sessionDisplayLabel, chronologicalSessionRows, excludedSession } from './replanning.mjs?v=20261109-common-preparation';
import { createContextMemory, catalogEntries, chooseStartup, resolveRemembered, unitContext, meetingContext, meetingsForDay, madridClock } from './startup-context.mjs?v=20261109-common-preparation';
import { elapsedTiming, timingDescription } from './row-time.mjs?v=20261109-common-preparation';
import { MeetingReader } from './meeting-reader.mjs?v=20261208-mo-progress';
import { createMeetingWorkspace } from './meeting-workspace-ui.mjs?v=20261208-mo-progress';
import { createMeetingWorkUI } from './meeting-work-ui.mjs?v=20261208-mo-progress';
import { createMeetingTaskListUI } from './meeting-task-list-ui.mjs?v=20261109-common-preparation';
import { createResourcesUI } from './resources-ui.mjs?v=20261211-preparation-items';
import { renderSessionResourceBand } from './session-band-ui.mjs?v=20261213-unified-sheet';
import { renderTaskBand } from './task-band-ui.mjs?v=20261211-activity-sheet';
import { validateCatalog, validateDocument, summarize, GithubStore, saveErrorFeedback } from './core.mjs?v=20261208-mo-progress';
import { createSuggestionsUI } from './suggestions-ui.mjs?v=20261109-common-preparation';
import { createGeneralNotesUI } from './general-notes-ui.mjs?v=20261208-mo-progress';
import { orderedUnits, unitLabel, madridToday, presentationPeriods, compactSessionHeaders, globalSessionExpansion, calendarCurrentUnits } from './unit-tools.mjs?v=20261208-mo-progress';
import { sessionRowResources } from './session-resource-defaults.mjs?v=20261109-common-preparation';
import { createResourceIcon, createRowResourcesUI } from './row-resources-ui.mjs?v=20261213-exam-moodle';
import { eventTypes, setSessionEventType, activityEventType, activityEventTypes, taskProgress, sessionTaskTargets, moduleTimeline, unitExamReminders, setExamAnnouncement } from './teaching.mjs?v=20261208-rf42';
import { libraryIntegrity } from './model-v3.mjs?v=20261109-common-preparation';
import { moduleTasks } from './module-views.mjs?v=20261213-exam-moodle';
import { createModuleViews } from './module-views-ui.mjs?v=20261213-exam-moodle';
import { presentationTargets, applyPresentation } from './task-cycle.mjs?v=20261208-mo-progress';
import { canScheduleExam, examSchedulingChoices, hasTaskPlan, sessionTaskItems, taskPresentationChoices } from './task-plan.mjs?v=20261208-rf42-ficha';
import { createTaskPresentationUI, chooseSessionItem } from './task-presentation-ui.mjs?v=20261208-mo-progress';
import { createTaskRegistryUI } from './task-registry-ui.mjs?v=20261213-quick-note';
import { createTaskNotesUI } from './task-notes-ui.mjs?v=20261213-session-sheet';
import { createModuleProfileUI } from './module-profile-ui.mjs?v=20261111-followup';
import { renderUnitInformation, sessionInformationLines } from './unit-information.mjs?v=20261109-common-preparation';
import { createUnitCurriculumUI } from './unit-curriculum-ui.mjs?v=20261111-followup';
import { followupCurriculum, unitFollowupAlerts } from './student-followup.mjs?v=20261113-followup';
import { createStudentFollowupUI } from './student-followup-ui.mjs?v=20261113-ra-overview';
import { createPreparationUI } from './preparation-ui.mjs?v=20261213-exam-moodle';
import { createPreparationItemUI } from './preparation-item-ui.mjs?v=20261213-quick-note';
import { createSessionEditorUI, bindSessionEditRow } from './session-editor-ui.mjs?v=20261208-mo-progress';
import { unitSessionSummaries } from './session-summary.mjs?v=20261214-rf45';
import { summaryHeader, renderSummaryRow } from './session-summary-ui.mjs?v=20261214-rf45';

const $ = (id) => document.getElementById(id);
const fields = ['observations', 'improvements', 'realized', 'pending'];
const stateNames = ['', 'Impartida', 'Reprogramada', 'Cancelada'];
const stateClasses = new Map([['Impartida', 'delivered'], ['Reprogramada', 'rescheduled'], ['Cancelada', 'cancelled']]);
const progressNames = new Map([[0, 'Pendiente'], [1, 'En proceso'], [2, 'Completada']]);
const openSessions = new Set();
const documentStores = new Map();
const moduleDocuments = new Map();
const followupProfiles = new Map();
let followupProfilesRequest = null;
let moduleLoadFailures = [];
let moduleContextReady = false;
let teachingTimeline = { sessions: [], exams: [], errors: [] };
let examReminders = [];
let store = null;
let connection = null;
let catalog = null;
let activeEntry = null;
let openingEntry = null;
let savedDocument = null;
let draft = null;
let originalSha = null;
let busy = false;
let blockedSave = false;
let failedSave = false;
let editorTarget = null;
let lastConfirmedAt = null;
let currentView = 'unit';
const sessionHistoryKey = 'cuaderno.show-session-history';
const sessionViewOptions = $('session-view-options');
const sessionViewKey = 'cuaderno.session-view';
let summaryView = sessionViewOptions.dataset.default === 'summary';
try {
  const preference = localStorage.getItem(sessionViewKey);
  if (preference) summaryView = preference === 'summary';
} catch { /* The switch also works without browser storage. */ }
const sessionHistoryControls = [$('unit-show-session-history'), $('module-show-session-history')];
let showSessionHistory = false;
try { showSessionHistory = localStorage.getItem(sessionHistoryKey) === 'true'; } catch { /* The preference still works for this page. */ }
for (const control of sessionHistoryControls) control.checked = showSessionHistory;
let weeklyCommon = null, weeklyCommonError = '', weeklyLoading = false;
const contextMemory = createContextMemory();
let startupCommon = null, currentMeeting = null, resumeContext = null, selectedSessionId = null, meetingReader = null;
let startingNavigation = false;
const navigationWarnings = new Set();

// Unit draft and independent task transactions share confirmed source snapshots.
function libraryRecords() { return draft ? [...moduleDocuments.values(), { entry: activeEntry, document: draft }] : []; }
function confirmedRecords() {
  return savedDocument ? [...moduleDocuments.values(), { entry: activeEntry, document: savedDocument }] : [];
}
function moduleRecords() { return libraryRecords().filter(record => record.entry.moduleCode === activeEntry?.moduleCode); }
function moduleFailures() { return moduleLoadFailures.filter(entry => entry.moduleCode === activeEntry?.moduleCode).map(entry => entry.unitCode); }
const sessionIsVisible = session => showSessionHistory || !excludedSession(session);
function visibleUnitSessions() {
  return (draft?.sessions ?? []).filter(sessionIsVisible);
}
function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = String(text);
  return el;
}

function copy(value) { return structuredClone(value); }
function text(value) { return typeof value === 'string' ? value : ''; }
function dirty() { return Boolean(draft && JSON.stringify(draft) !== JSON.stringify(savedDocument)); }

function editorDirty() {
  if (!editorTarget || !$('editor').open || !draft) return false;
  const session = draft.sessions[editorTarget.sessionIndex];
  const activity = session.activities[editorTarget.activityIndex];
  return fields.some((field) => $(field).value !== text(activity[field]))
    || (!hasTaskPlan(draft) && $('activity-event-type').value !== (activity.eventType || ''))
    || (editorTarget.editsSessionNotice && $('session-important-notice').value.trim() !== text(session.importantNotice));
}

const meetingWorkOpen = () => Boolean(document.querySelector('#meeting-task-dialog[open],#meeting-minutes-dialog[open]'));
function hasPendingChanges() { return meetingWorkUI.hasPending() || meetingsUI.hasPending() || dirty() || editorDirty() || presentationUI.isOpen() || (registryUI.hasPending() || taskNotesUI.hasPending() || preparationItemUI.hasPending()) || preparationUI.hasPending() || sessionEditorUI.hasPending() || resourcesUI.hasPending(); }

function checked(value, entry = activeEntry) {
  const errors = validateDocument(value, entry ?? undefined);
  if (!Array.isArray(errors) || errors.length) throw new Error('InvalidDocument');
  return value;
}

function message(id, content = '', kind = '') {
  const element = $(id);
  element.textContent = content;
  element.className = `message${id === 'workspace-message' ? ' workspace-message' : ''}${kind ? ` ${kind}` : ''}`;
  element.hidden = !content;
}

function setBusy(value) {
  busy = value;
  document.querySelectorAll('button, input, textarea, select').forEach((element) => { element.disabled = value; });
  updateSaveState();
}

function updateConnectionState() {
  const connected = Boolean(connection && catalog), online = globalThis.navigator?.onLine !== false;
  const label = connected ? online ? 'Sesión conectada con GitHub' : 'Sin red; conserva los borradores' : 'Sin conectar';
  $('connection-label').classList.toggle('is-connected', connected && online);
  $('connection-label').setAttribute('aria-label', label);
  $('connection-status').setAttribute('aria-label', `${label}. Opciones del cuaderno`);
  $('connection-status').setAttribute('aria-disabled', String(busy));
  $('connection-status').title = `${label}. Información, mejoras y desconexión. La escritura se confirma al guardar.`;
  document.querySelector('.app-toolbar').classList.toggle('has-library', Boolean(catalog));
  $('student-followup-summary').disabled = busy || !connected;
}

function updateSaveState() {
  const state = $('save-state'), disk = $('save');
  const independentPending = meetingWorkUI.hasPending() || meetingsUI.hasPending() || (registryUI.hasPending() || taskNotesUI.hasPending()) || preparationUI.hasPending() || sessionEditorUI.hasPending() || resourcesUI.hasPending() || generalNotesUI.hasPending() || suggestionsUI.hasPending();
  const pending = hasPendingChanges() || independentPending;
  const independentError = independentPending && ['meetings-message', 'registry-message', 'preparation-message', 'session-editor-message', 'resources-message', 'general-notes-message', 'suggestion-message']
    .some(id => !$(id).hidden && ($(id).classList.contains('error') || $(id).classList.contains('warning')));
  const error = blockedSave || failedSave || independentError || meetingWorkUI.hasError();
  const status = busy ? 'busy' : error ? 'error' : pending ? 'pending' : draft ? 'clean' : 'empty';
  const description = busy ? 'Operación con GitHub en curso. Espera su confirmación.'
    : error ? 'Hay un guardado fallido o pendiente de revisión. Los borradores se conservan; consulta el aviso.'
    : independentPending ? 'Hay cambios pendientes en una ventana de edición. Usa su botón Guardar o Aplicar al borrador; no se guardan desde este disco.'
    : dirty() ? 'Cambios de Unidad sin guardar. Pulsa el disco para guardarlos en GitHub.'
    : draft ? 'Sin cambios locales pendientes. Versión confirmada mediante lectura de GitHub.' : 'Sin unidad abierta.';
  state.textContent = description;
  disk.dataset.state = status;
  disk.title = description;
  disk.setAttribute('aria-label', dirty() ? `Guardar cambios de Unidad. ${description}` : description);
  disk.setAttribute('aria-busy', String(busy));
  $('workspace-nav').hidden = !draft;
  $('refresh').hidden = !draft || currentView === 'meeting';
  disk.hidden = !draft || currentView === 'meeting';
  $('open-meetings').disabled = busy || !catalog || Boolean(document.querySelector('dialog[open]'));
  $('resume-context').hidden = !catalog || !resumeContext;
  $('resume-context').disabled = busy || Boolean(document.querySelector('dialog[open]'));
  $('meeting-return').hidden = !draft;
  $('meeting-draft-note').hidden = !dirty();
  $('meeting-select').disabled = busy || !$('meeting-select').options.length;
  $('open-suggestions').hidden = !catalog;
  updateConnectionState();
  $('save').disabled = meetingWorkOpen() || busy || !draft || !dirty() || blockedSave || $('editor').open || presentationUI.isOpen() || ((registryUI.isOpen() || taskNotesUI.isOpen()) || preparationUI.isOpen() || sessionEditorUI.isOpen() || resourcesUI.isOpen());
  $('refresh').disabled = meetingWorkOpen() || busy || !draft || $('editor').open || presentationUI.isOpen() || ((registryUI.isOpen() || taskNotesUI.isOpen()) || preparationUI.isOpen() || sessionEditorUI.isOpen() || resourcesUI.isOpen());
  $('disconnect').disabled = busy;
  $('download-draft').disabled = busy || !draft;
  $('recovery-actions').hidden = !(dirty() || blockedSave || failedSave);
  updateGlobalExpansion();
  updateNavigation();
  suggestionsUI.updateAvailability();
  preparationUI.availability();
  sessionEditorUI.availability();
  resourcesUI.availability();
  registryUI.availability();
  preparationItemUI.availability();
  taskNotesUI.availability();
  unitCurriculumUI.updateAvailability();
  $('resume-task-notes').hidden = !taskNotesUI.hasPending();
  $('resume-task-notes').disabled = busy || taskNotesUI.isOpen();
  meetingsUI.availability();
  meetingWorkUI.availability();
  meetingTaskListUI.availability();
  weeklyUI.updatePreparationAlerts();
  if (currentView === 'schedule') weeklyUI.render();
}

function selectedEntry() {
  const module = catalog?.modules.find(item => item.code === $('module-select').value);
  const unit = module?.units.find(item => item.code === $('unit-select').value);
  return unit ? { moduleCode: module.code, unitCode: unit.code, unitId: unit.id, path: unit.path } : null;
}

function navigationBlocked() {
  return meetingWorkOpen() || busy || !connection || hasPendingChanges() || blockedSave || $('editor').open || (registryUI.isOpen() || taskNotesUI.isOpen()) || preparationUI.isOpen() || sessionEditorUI.isOpen() || resourcesUI.isOpen()
    || generalNotesUI.hasPending() || generalNotesUI.isOpen() || $('module-profile-dialog').open || unitCurriculumUI.isOpen() || $('suggestions-dialog').open;
}

function restoreUnitSelection() {
  const entry = openingEntry ?? activeEntry;
  if (currentView === 'meeting' && meetingsUI.spaces().length) { syncMeetingSelection(meetingsUI.location()); return; }
  if (!entry) return;
  $('module-select').value = entry.moduleCode;
  fillUnits(entry.unitCode);
}

function updateNavigation() {
  const editing = meetingWorkOpen() || hasPendingChanges() || $('editor').open || ((registryUI.isOpen() || taskNotesUI.isOpen()) || preparationUI.isOpen() || sessionEditorUI.isOpen() || resourcesUI.isOpen()) || blockedSave || generalNotesUI.hasPending() || generalNotesUI.isOpen();
  const selectedModule = catalog?.modules.find(item => item.code === $('module-select').value);
  const virtual = $('module-select').value.startsWith('@');
  if (virtual) {
    const locked = busy || meetingsUI.hasPending() || Boolean(document.querySelector('dialog[open]')) || (registryUI.hasPending() || taskNotesUI.hasPending()) || preparationUI.hasPending() || sessionEditorUI.hasPending() || resourcesUI.hasPending() || generalNotesUI.hasPending();
    $('module-select').disabled = locked;
    $('unit-select').disabled = locked || !$('unit-select').options.length;
    $('selection-help').textContent = meetingsUI.hasPending() ? 'Guarda o descarta las notas de reunión antes de cambiar de grupo.' : '';
    $('selection-help').hidden = !$('selection-help').textContent;
    generalNotesUI.updateAvailability(); moduleProfileUI.updateAvailability();
    return;
  }
  const selected = selectedEntry();
  $('module-select').disabled = busy || editing || !catalog?.modules.length;
  $('unit-select').disabled = busy || editing || !selectedModule?.units.length;
  let help = '';
  if (blockedSave) help = 'Conserva el borrador y actualiza la unidad abierta para revisar el guardado antes de cambiar de unidad.';
  else if (generalNotesUI.hasPending() || generalNotesUI.isOpen()) help = 'Termina de revisar o guardar las mejoras generales antes de cambiar de unidad.';
  else if ($('editor').open) help = 'Termina de editar y guarda los cambios antes de abrir otra unidad.';
  else if (editing) help = 'Guarda tus cambios antes de abrir otra unidad. El borrador permanece en la unidad abierta.';
  else if (selectedModule && !selectedModule.units.length) help = `${selectedModule.code}: pendiente de incorporar su unidad. No hay planificación disponible en la app todavía.${activeEntry ? ` Sigue abierta ${activeEntry.moduleCode} · ${activeEntry.unitCode}.` : ''}`;
  else if (activeEntry && selected?.path !== activeEntry.path) help = `En pantalla: ${activeEntry.moduleCode} · ${activeEntry.unitCode}.${busy ? ' Abriendo la selección…' : ' Elige una unidad para abrirla.'}`;
  else if (!activeEntry && selected) help = busy ? 'Abriendo la unidad seleccionada…' : 'Elige una unidad para abrirla.';
  $('selection-help').textContent = help;
  $('selection-help').hidden = !help;
  $('selection-help').classList.toggle('visually-hidden', editing && !blockedSave);
  generalNotesUI.updateAvailability();
  moduleProfileUI.updateAvailability();
}

function fillUnits(preferredCode = '') {
  $('library-view').classList.toggle('has-meeting-space', $('module-select').value.startsWith('@'));
  if ($('module-select').value.startsWith('@')) {
    const space = $('module-select').value.slice(1), select = $('unit-select');
    select.replaceChildren();
    const all = node('option', '', 'Todas las reuniones'); all.value = '*'; select.append(all);
    for (const group of meetingsUI.groups().filter(g => g.space === space)) { const option = node('option', '', group.title); option.value = group.id; select.append(option); }
    select.value = [...select.options].some(o => o.value === preferredCode) ? preferredCode : select.options[1]?.value ?? '*';
    updateNavigation(); return;
  }
  const module = catalog?.modules.find(item => item.code === $('module-select').value);
  const select = $('unit-select');
  select.replaceChildren();
  if (!module?.units.length) {
    const option = node('option', '', 'Pendiente de incorporar');
    option.value = '';
    select.append(option);
  } else for (const unit of module.units) {
    const option = node('option', '', unitLabel(unit));
    option.title = unitLabel(unit);
    option.value = unit.code;
    select.append(option);
  }
  if (module?.units.some(unit => unit.code === preferredCode)) select.value = preferredCode;
  updateNavigation();
}

function acceptCatalog(result) {
  const errors = validateCatalog(result.catalog);
  if (errors.length) throw new Error('InvalidCatalog');
  const previousModule = $('module-select').value;
  const previousUnit = $('unit-select').value;
  catalog = copy(result.catalog);
  followupProfiles.clear();
  followupProfilesRequest = null;
  for (const module of catalog.modules) module.units = orderedUnits(module.units);
  const select = $('module-select');
  select.replaceChildren();
  for (const module of catalog.modules) {
    const option = node('option', '', module.code);
    option.title = module.name;
    option.value = module.code;
    select.append(option);
  }
  const preferred = catalog.modules.find(module => module.code === previousModule)
    ?? catalog.modules.find(module => module.units.length) ?? catalog.modules[0];
  select.value = preferred?.code ?? '';
  fillUnits(previousUnit);
  $('library-view').hidden = false;
  $('login-view').hidden = true;
  $('disconnect').hidden = false;
  updateConnectionState();
}

async function loadSelectedDocument(preloaded = null) {
  const entry = selectedEntry();
  if (!entry || !connection || hasPendingChanges() || blockedSave || $('editor').open || generalNotesUI.hasPending() || generalNotesUI.isOpen()) return false;
  if (entry.path === activeEntry?.path) return true;
  openingEntry = entry;
  message('library-message', `Abriendo ${entry.moduleCode} · ${entry.unitCode}…`);
  try {
    const candidate = documentStores.get(entry.path) ?? connection.forDocument(entry);
    documentStores.set(entry.path, candidate);
    const result = preloaded?.get(entry.path) ?? await candidate.load();
    // Do not replace the current document, its SHA or its store until the new read is valid.
    checked(result.document, entry);
    if (typeof result.sha !== 'string' || !result.sha) throw new Error('MissingVersion');
    store = candidate;
    activeEntry = Object.freeze({ ...entry });
    moduleContextReady = false;
    moduleLoadFailures = [];
    moduleDocuments.clear();
    openSessions.clear(); selectedSessionId = null;
    acceptLoaded(result);
    await loadModuleContext(preloaded);
    rememberUnit();
    message('library-message');
    $('unit-title').focus({ preventScroll: true });
    return true;
  } catch {
    openingEntry = null;
    if (activeEntry) restoreUnitSelection();
    else {
      $('unit-select').querySelector('option[value=""]')?.remove();
      const placeholder = node('option', '', 'Elige una unidad para reintentar');
      placeholder.value = ''; placeholder.disabled = true;
      $('unit-select').prepend(placeholder); $('unit-select').value = '';
    }
    message('library-message', `No se ha podido abrir ${entry.moduleCode} · ${entry.unitCode}. Comprueba el acceso, la conexión y el documento. Vuelve a seleccionar la unidad para reintentar.${activeEntry ? ' La unidad anterior y sus datos siguen intactos.' : ''}`, 'error');
    return false;
  } finally {
    openingEntry = null;
  }
}

async function openSelectedUnit() {
  if (navigationBlocked()) { restoreUnitSelection(); return; }
  if (!selectedEntry()) { updateNavigation(); return; }
  setBusy(true);
  let opened = false;
  try { opened = await loadSelectedDocument(); } finally { setBusy(false); }
  if (opened) selectWorkspaceView('unit');
}

async function openCalendarCurrentUnit() {
  if (navigationBlocked()) { restoreUnitSelection(); return; }
  const moduleCode = $('module-select').value;
  const module = catalog.modules.find(item => item.code === moduleCode);
  if (!module) return;
  fillUnits(); message('library-message', 'Consultando la UT vigente por calendario…');
  setBusy(true);
  let selected = null, warning = '';
  try {
    startupCommon = (await connection.loadCommon(catalog)).document;
    const records = await Promise.all(module.units.map(async unit => {
      const entry = { moduleCode, unitCode: unit.code, unitId: unit.id, path: unit.path };
      const candidate = connection.forDocument(entry);
      const result = await candidate.load(); checked(result.document, entry);
      return { entry, document: result.document };
    }));
    const matches = calendarCurrentUnits(records, madridClock().date);
    if (matches.length === 1) selected = matches[0].entry;
    else warning = matches.length ? `Coinciden varias UT vigentes: ${matches.map(record => record.entry.unitCode).join(', ')}. Elige una UT.` : 'No hay una UT vigente por calendario. Elige una UT.';
  } catch { warning = 'No se ha podido comprobar la UT vigente con todos los documentos actuales. Elige una UT para abrirla.'; }
  finally { setBusy(false); }
  if (selected) { $('unit-select').value = selected.unitCode; await openSelectedUnit(); return; }
  const placeholder = node('option', '', 'Elige UT'); placeholder.value = ''; placeholder.disabled = true;
  $('unit-select').prepend(placeholder); $('unit-select').value = '';
  message('library-message', `${warning}${activeEntry ? ` Sigue abierta ${activeEntry.moduleCode} · ${activeEntry.unitCode}.` : ''}`, 'warning');
  updateNavigation();
}

/** Never edit a cached snapshot: load the target UT and its SHA first. */
async function ensureSourceUnit(path) {
  if (busy || !draft || $('editor').open || presentationUI.isOpen() || generalNotesUI.isOpen()) return false;
  if (path !== activeEntry.path) {
    if (hasPendingChanges() || blockedSave || $('editor').open || generalNotesUI.hasPending() || generalNotesUI.isOpen()) {
      message('workspace-message', 'Guarda o revisa los cambios de la unidad abierta antes de abrir otra UT.', 'warning'); return false;
    }
    const module = catalog.modules.find(item => item.units.some(unit => unit.path === path));
    const unit = module?.units.find(item => item.path === path);
    if (!unit) return false;
    setBusy(true);
    try { $('module-select').value = module.code; fillUnits(unit.code); await loadSelectedDocument(); }
    finally { setBusy(false); }
    if (activeEntry.path !== path) return false;
  }
  return true;
}

async function openModuleSource(path, sessionId) {
  if (!await ensureSourceUnit(path)) return;
  const index = sessionId ? draft.sessions.findIndex(session => session.id === sessionId) : -1;
    selectWorkspaceView('unit');
    if (index >= 0) {
      openSessions.add(sessionId); renderSessions(); rememberUnit(sessionId);
      const section = $('sessions').querySelector(`[data-session-index="${index}"]`);
      section?.scrollIntoView({ block: 'start', behavior: 'instant' });
      (section?.querySelector('.session-title') ?? $('unit-show-session-history')).focus({ preventScroll: true });
    }
}

async function openPreparationUnit(path) {
  if (busy || preparationUI.isOpen()) return;
  if (path !== activeEntry?.path && dirty() && !blockedSave) {
    if (!window.confirm('Hay notas o cambios pendientes en la unidad abierta. ¿Guardarlos antes de abrir las sesiones de otra UT? Cancelar conserva el borrador y la vista actual.')) return;
    await save();
    if (dirty() || blockedSave || failedSave) return;
  }
  await openModuleSource(path);
  if (activeEntry?.path === path && currentView === 'unit') $('unit-view').scrollIntoView({ block: 'start', behavior: 'instant' });
}

async function correctTask(task, value) {
  await registryUI.open(task, 'corrected', value);
}

function selectWorkspaceView(view) {
  if (!['unit', 'module', 'tasks', 'preparation', 'schedule'].includes(view) || !draft || busy || document.querySelector('dialog[open]')) return;
  const leavingMeeting = currentView === 'meeting';
  if (view === 'tasks' && currentView !== 'tasks') {
    $('tasks-source').value = leavingMeeting ? 'meetings' : 'academic';
    if (!leavingMeeting) moduleViews.enterTasks(activeEntry.moduleCode, currentView === 'unit' ? activeEntry.unitCode : '');
  }
  setWorkspaceView(view);
  if (view === 'schedule') refreshWeeklySchedule();
  if (view === 'tasks') renderTaskSource(true);
  if (leavingMeeting) {
    if (activeEntry) { $('module-select').value = activeEntry.moduleCode; fillUnits(activeEntry.unitCode); }
    rememberUnit();
  }
}
function setWorkspaceView(view) {
  currentView = view;
  $('workspace').dataset.view = view;
  for (const name of ['unit', 'module', 'tasks', 'preparation', 'meeting', 'schedule']) {
    $(name + '-view').hidden = name !== view;
    $('view-' + name)?.setAttribute('aria-pressed', String(name === view));
  }
  updateGlobalExpansion();
  renderStats();
  if (draft) moduleViews.render();
  preparationUI.render();
  updateSaveState();
}


async function loadModuleContext(preloaded = null) {
  if (!connection || !activeEntry || !catalog) return;
  const entries = catalog.modules.flatMap(module => module.units.filter(unit => unit.path !== activeEntry.path).map(unit => ({ moduleCode: module.code, unitCode: unit.code, unitId: unit.id, path: unit.path })));
  moduleDocuments.clear(); moduleLoadFailures = []; moduleContextReady = false;
  const results = await Promise.allSettled(entries.map(async entry => {
    if (preloaded) { const cached = preloaded.get(entry.path); if (!cached) throw new Error('StartupReadFailed'); return cached; }
    const candidate = documentStores.get(entry.path) ?? connection.forDocument(entry);
    documentStores.set(entry.path, candidate);
    const result = await candidate.load();
    checked(result.document, entry);
    return { entry, document: result.document };
  }));
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') moduleDocuments.set(entries[index].path, result.value);
    else moduleLoadFailures.push(entries[index]);
  });
  moduleContextReady = true;
  await registryUI.load(catalog);
  await Promise.all(catalog.modules.map(module => resourcesUI.loadModule(module.code)));
  renderSessions();
}

async function retryExamContext() {
  if (busy || !draft || $('editor').open || presentationUI.isOpen() || generalNotesUI.isOpen()) return;
  setBusy(true);
  try { await loadModuleContext(); } finally { setBusy(false); }
}

async function refreshPreparationContext() {
  if (busy || !draft || $('editor').open || presentationUI.isOpen() || (registryUI.isOpen() || taskNotesUI.isOpen()) || preparationUI.isOpen() || sessionEditorUI.isOpen() || resourcesUI.isOpen() || generalNotesUI.isOpen() || $('module-profile-dialog').open) return;
  setBusy(true);
  try {
    const result = await store.load();
    if (blockedSave || (dirty() && (result.sha !== originalSha || JSON.stringify(result.document) !== JSON.stringify(savedDocument)))) {
      blockedSave = true;
      message('workspace-message', 'La unidad abierta necesita revisión. Se conservan sus notas pendientes; su etiqueta sigue mostrando el borrador local. Las demás unidades se han consultado de nuevo.', 'warning');
    } else if (!dirty()) acceptLoaded(result);
    await loadModuleContext();
  } catch {
    message('workspace-message', 'No se ha podido actualizar la preparación. Se conservan la vista y las notas pendientes.', 'error');
  } finally { setBusy(false); }
}

async function refreshWeeklySchedule(reloadUnits = false) {
  if (busy || !connection || !draft || document.querySelector('dialog[open]')) return;
  if (reloadUnits) await refreshPreparationContext();
  if (!connection || !draft || busy) return;
  weeklyLoading = true; weeklyCommonError = ''; setBusy(true);
  try { weeklyCommon = (await connection.loadCommon(catalog)).document; }
  catch { weeklyCommon = null; weeklyCommonError = 'No se han podido consultar los datos comunes. Actualiza Horario para reintentar.'; }
  finally { weeklyLoading = false; setBusy(false); }
}

function confirmationTime() {
  return new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' }).format(new Date());
}

function minutesLabel(minutes) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? `${hours} h${remainder ? ` ${remainder} min` : ''}` : `${remainder} min`;
}

function dateInfo(value) {
  const date = new Date(`${value}T12:00:00Z`);
  const today = madridToday();
  const weekday = date.getUTCDay();
  return {
    weekday,
    day: `${['D', 'L', 'M', 'X', 'J', 'V', 'S'][weekday]} ${date.getUTCDate()}`,
    month: new Intl.DateTimeFormat('es-ES', { month: 'short', timeZone: 'UTC' }).format(date).replace('.', ''),
    full: new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date),
    past: value < today,
  };
}

function sessionTime(session) {
  const first = session.activities[0];
  const last = session.activities.at(-1);
  return first && last ? `${first.start}–${last.end}` : '';
}

function noteIcon(field) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  const paths = field === 'improvements' ? ['M9 18h6M10 21h4', 'M8.5 15.5C8.5 13.5 6 12.5 6 9a6 6 0 0 1 12 0c0 3.5-2.5 4.5-2.5 6.5z'] : ['M4 4h16v12H9l-5 4z', 'M8 8h8M8 12h5'];
  for (const value of paths) { const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', value); svg.append(path); }
  return svg;
}

function editButton(sessionIndex, activityIndex, field) {
  const session = draft.sessions[sessionIndex];
  const activity = session.activities[activityIndex];
  const label = field === 'improvements' ? 'Mejoras' : 'Observaciones';
  const button = node('button', `edit-button edit-${field}${text(activity[field]).trim() ? ' has-content' : ''}`);
  button.append(noteIcon(field));
  button.type = 'button';
  button.setAttribute('aria-label', `${label} de la sesión ${sessionDisplayLabel(draft, session, moduleRecords())}, ${activityIndex === 0 ? 'primera porción' : `actividad ${activityIndex + 1}`}: ${activity.title || 'Sin título'}`);
  button.title = field === 'improvements' ? 'Mejoras · Abrir directamente' : 'Observaciones · Anotar y concretar en mejoras, realizado o pendiente';
  button.addEventListener('click', () => openEditor(sessionIndex, activityIndex, field));
  return button;
}

function rowActions(sessionIndex, activityIndex) {
  const actions = node('div', 'row-actions');
  actions.append(editButton(sessionIndex, activityIndex, 'observations'), editButton(sessionIndex, activityIndex, 'improvements'));
  return actions;
}

function notePreviews(activity, className) {
  const notes = node('div', className);
  for (const [field, label, previewClass] of [['observations', 'Obs.', 'notes-strip'], ['improvements', 'Mejoras', 'improvements-strip']]) {
    if (!text(activity[field]).trim()) continue;
    const preview = node('p', previewClass, `${label}: ${activity[field]}`);
    preview.title = activity[field];
    notes.append(preview);
  }
  const secondary = ['realized', 'pending'].filter((field) => text(activity[field]).trim());
  if (secondary.length) {
    const hint = node('span', 'followup-hint', 'Seguimiento');
    hint.title = secondary.map((field) => `${field === 'realized' ? 'Realizado' : 'Pendiente'}: ${activity[field]}`).join('\n');
    notes.append(hint);
  }
  return notes;
}

function makeStateSelect(session, index) {
  const section = node('div', 'session-state');
  const label = node('label', '', 'Estado de la sesión');
  const select = node('select', `state-select ${stateClasses.get(session.state) || ''}`);
  select.id = `session-state-${index}`;
  label.htmlFor = select.id;
  select.setAttribute('aria-label', `Estado de ${sessionDisplayLabel(draft, session, moduleRecords())}`);
  for (const value of stateNames) {
    // A completed replan is published with its trace; retain this old state only for existing history.
    if (value === 'Reprogramada' && session.state !== 'Reprogramada') continue;
    const option = node('option', '', value || 'Sin marcar');
    option.value = value;
    option.selected = session.state === value;
    select.append(option);
  }
  select.addEventListener('change', () => {
    if (busy) return;
    const target = draft.sessions[index], previous = target.state;
    target.state = select.value;
    if (select.value === 'Cancelada' && previous !== 'Cancelada') target.replanningPending = true;
    else if (!excludedSession(target)) delete target.replanningPending;
    select.className = `state-select ${stateClasses.get(select.value) || ''}`;
    failedSave = false;
    renderStats();
    renderSessions();
    $('session-state-' + index)?.focus({ preventScroll: true });
  });
  section.append(label, select);
  return section;
}

function openSessionText(sessionIndex, activityIndex, focusId = `session-text-open-${sessionIndex}-${activityIndex}`) {
  if (busy || !draft) return;
  const session = draft.sessions[sessionIndex];
  sessionEditorUI.open(activeEntry, session.id, session.activities[activityIndex].id, focusId);
}

function sessionTextButton(sessionIndex, activityIndex, title, summary = false) {
  const button = node('button', 'session-text-open', title); button.type = 'button';
  button.id = summary ? `summary-title-${sessionIndex}` : `session-text-open-${sessionIndex}-${activityIndex}`;
  button.title = 'Editar títulos y descripciones de la sesión';
  button.setAttribute('aria-label', `Editar sesión ${sessionDisplayLabel(draft, draft.sessions[sessionIndex], moduleRecords())}, actividad ${activityIndex + 1}: ${title}`);
  button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-controls', 'session-editor-dialog');
  button.addEventListener('click', () => openSessionText(sessionIndex, activityIndex, button.id)); return button;
}

function markTemporalRow(row, label, sessionIndex, activityIndex) {
  row.dataset.timeSession = String(sessionIndex);
  if (activityIndex !== undefined) row.dataset.timeActivity = String(activityIndex);
  label.dataset.timeLabel = label.getAttribute('aria-label') || label.textContent;
  label.append(node('span', 'temporal-status visually-hidden'));
}

function refreshTemporalIndicators() {
  if (!draft) return;
  const clock = madridClock();
  for (const row of $('sessions').querySelectorAll('[data-time-session]')) {
    const session = draft.sessions[Number(row.dataset.timeSession)];
    const activities = row.dataset.timeActivity === undefined ? session?.activities : [session?.activities[Number(row.dataset.timeActivity)]];
    const timing = elapsedTiming(session?.date, activities, clock);
    row.dataset.timeState = timing?.state || 'unknown';
    row.style.setProperty('--time-elapsed', `${((timing?.fraction || 0) * 100).toFixed(2)}%`);
    const label = row.querySelector('[data-time-label]');
    const description = timingDescription(timing);
    const isSession = row.classList.contains('session-top');
    const isToday = isSession && session?.date === clock.date;
    if (isSession) {
      row.classList.toggle('is-today', isToday);
      if (isToday) label.setAttribute('aria-current', 'date');
      else label.removeAttribute('aria-current');
    }
    label.querySelector('.temporal-status').textContent = ` · ${isToday ? 'Hoy · ' : ''}${description}`;
    label.title = `${isToday ? 'Hoy · ' : ''}${label.dataset.timeLabel} · ${description}`;
    if (label.hasAttribute('aria-label')) label.setAttribute('aria-label', label.title);
  }
}

function makeActivity(activity, sessionIndex, activityIndex) {
  const container = node('section', 'activity');
  const type = activityEventType(draft.sessions[sessionIndex], activity, draft);
  if (type) container.classList.add('activity-' + type);
  const markerTypes = activityEventTypes(draft.sessions[sessionIndex], activity, draft);
  const top = node('div', 'activity-top');
  top.dataset.markerTypes = markerTypes.join(' ');
  const time = node('div', 'activity-time', `${activity.start}–${activity.end}`);
  markTemporalRow(top, time, sessionIndex, activityIndex);
  const description = node('div', 'activity-description');
  const title = node('h4', 'activity-title');
  title.append(sessionTextButton(sessionIndex, activityIndex, activity.title || 'Actividad'));
  bindSessionEditRow(top, () => openSessionText(sessionIndex, activityIndex));
  title.title = activity.title || 'Actividad';
  description.append(title);
  if (type === 'task' && !hasTaskPlan(draft)) {
    const id = `task-presented-${sessionIndex}-portion-${activityIndex}-0`;
    description.append(teachingCheckbox('Presentada', id, activity.taskPresented === true, `Tarea presentada y abierta: ${activity.title}`, checked => requestPresentation(sessionIndex, checked, activity.id, id), true));
  }
  if (progressNames.has(activity.progress)) {
    const progress = node('span', `activity-progress progress-${activity.progress}`, progressNames.get(activity.progress));
    progress.title = `Progreso importado: ${progressNames.get(activity.progress)} · Solo lectura`;
    description.append(progress);
  }
  const planned = node('p', 'activity-preview', activity.planned || '');
  planned.title = activity.planned || '';
  top.append(time, description, makeRowResources(draft.sessions[sessionIndex], activity), planned, notePreviews(activity, 'activity-notes-preview'), rowActions(sessionIndex, activityIndex));
  container.append(top);
  return container;
}

function makeRowResources(session, activity) {
  const cell = node('div', 'row-resources');
  cell.setAttribute('aria-label', 'Recursos');
  const linked = sessionRowResources(draft, session, activity, libraryRecords(), resourcesUI.moduleResources(draft.module.code));
  rowResourcesUI.render(cell, linked.resources, draft.module.code, linked.unresolved);
  return cell;
}

function summaryResources(session) {
  const materials = resourcesUI.moduleResources(draft.module.code), records = libraryRecords();
  const topics = new Set(), work = new Set(), unresolved = new Set();
  for (const activity of session.activities) {
    const linked = sessionRowResources(draft, session, activity, records, materials);
    for (const resource of linked.resources) {
      (['presentation', 'notes', 'web'].includes(resource.type) ? topics : work).add(resource);
    }
    for (const ref of linked.unresolved) unresolved.add(ref);
  }
  function icons(group, missing = []) {
    const cell = node('div', 'row-resources');
    rowResourcesUI.render(cell, [...group], draft.module.code, missing);
    return cell;
  }
  return { topic: icons(topics), work: icons(work, [...unresolved]) };
}

function makeTaskNotesActions(task, open = mode => taskNotesUI.open(task, mode)) {
  const actions = node('div', 'task-notes-actions');
  const notes = task.teachingNotes ?? {};
  const exam = task.type === 'exam';
  for (const [mode, field, label, content] of [
    ['feedback', 'observations', 'Feedback al grupo', Boolean(notes.feedback?.trim())],
    ['improvements', 'improvements', exam ? 'Mejoras del examen' : 'Mejoras de la tarea', Boolean(notes.improvements?.length)]
  ]) {
    const button = node('button', `task-note-button${content ? ' has-content' : ''}`);
    button.type = 'button'; button.dataset.taskNotes = mode; button.dataset.taskAction = 'notes-' + mode;
    button.dataset.taskId = task.officialTaskId || task.registryTaskId || task.activityId || task.sessionId;
    button.title = `${label}: ${task.code} · ${task.title}`;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-haspopup', 'dialog');
    button.append(noteIcon(field));
    button.addEventListener('click', () => { if (!busy) open(mode); });
    actions.append(button);
  }
  return actions;
}

function restoreTaskEditorPosition(position) {
  if (position?.bandControlId) {
    window.scrollTo({ left: position.x, top: position.y, behavior: 'instant' });
    const band = $('task-band').closest('.unit-bands');
    band.scrollLeft = position.bandLeft;
    ($(position.bandControlId) ?? band).focus({ preventScroll: true });
    return;
  }
  if (position?.sessionControlId) {
    window.scrollTo({ left: position.x, top: position.y, behavior: 'instant' });
    const index = position.sessionControlId.split('-').at(-1);
    const control = $(position.sessionControlId) ?? $(`session-add-item-${index}`) ?? $(`teaching-task-${index}`) ?? $(`session-text-open-${index}-0`);
    control?.focus({ preventScroll: true });
    return;
  }
  const task = taskNotesUI.current();
  if (preparationUI.isOpen() && task) {
    const id = task.officialTaskId || task.registryTaskId || task.activityId || task.sessionId;
    const button = [...$('preparation-task-lists').querySelectorAll('[data-task-notes]')].find(item => item.dataset.taskId === id);
    if (button) { button.focus({ preventScroll: true }); return; }
  }
  moduleViews.restorePosition(position);
}

function changeTeaching(update, focusId) {
  if (busy || !draft) return;
  update(); failedSave = false;
  renderSessions();
  if (focusId) $(focusId)?.focus({ preventScroll: true });
}

function teachingCheckbox(label, id, selected, help, change, controlled = false) {
  const wrapper = node('label', 'teaching-check');
  const input = node('input'); input.type = 'checkbox'; input.id = id;
  input.checked = selected; input.disabled = busy;
  input.setAttribute('aria-label', help); input.title = help;
  input.addEventListener('change', () => controlled ? change(input.checked) : changeTeaching(() => change(input.checked), id));
  wrapper.title = help; wrapper.append(input, node('span', '', label));
  return wrapper;
}

function requestPresentation(sessionIndex, value, activityId, focusId) {
  if (busy || !draft || $('editor').open || presentationUI.isOpen()) return;
  const session = draft.sessions[sessionIndex];
  if (!value) {
    changeTeaching(() => {
      const targets = sessionTaskTargets(session, draft).filter(target => !activityId || target.id === activityId || target === session);
      targets.forEach(target => { delete target.taskPresented; });
    }, focusId);
    return;
  }
  // Repaint the native checkbox from the unchanged model before opening the modal.
  renderSessions();
  const targets = presentationTargets(session, activityId, draft);
  presentationUI.open({ path: activeEntry.path, sessionId: session.id, focusId }, targets, session);
  updateSaveState();
}

async function presentTask(task, value) {
  await registryUI.open(task, 'presented', value);
}

function officialTaskRow(task, entry) {
  return { entry, officialTaskId: task.id, type: task.type || 'task', code: task.code, title: task.title };
}

function openSessionTask(task, session, action, focusId, entry = activeEntry) {
  return registryUI.openFromUnit(officialTaskRow(task, entry), { action, sessionId: session.id, focusId });
}

function openBandTask(id, focusId) {
  const task = draft?.tasks?.find(item => item.id === id);
  if (busy || !task) return;
  const actual = task.taskPresented ? task.task?.presentedSessionId : undefined;
  const session = draft.sessions.find(item => item.id === (actual || task.presentation?.sessionId));
  if (!session || excludedSession(session)) return registryUI.openFromUnit(officialTaskRow(task, activeEntry), { focusId });
  const canPresent = taskPresentationChoices(session, draft, 'present').some(item => item.id === id);
  return openSessionTask(task, session, canPresent ? 'present' : 'review', focusId);
}

function requestAdditionalTask(session, focusId) {
  const tasks = taskPresentationChoices(session, draft, 'add');
  chooseSessionItem({ tasks, focusId, title: 'Presentar una tarea de la UT',
    help: tasks.length ? 'Elige la tarea para registrar que se presentó en esta sesión.' : 'Esta UT no tiene otra tarea preparada pendiente de presentar.',
    onChoose: task => openSessionTask(task, session, 'add', focusId),
  });
}

function requestSessionExam(session, focusId) {
  if (!canScheduleExam(session)) return;
  const exams = examSchedulingChoices(session, draft);
  chooseSessionItem({ tasks: exams, itemLabel: 'Examen', focusId,
    title: 'Programar examen', help: exams.length ? 'Elige un examen sin sesión asignada.' : 'Esta UT no tiene exámenes disponibles sin sesión asignada.',
    actions: [{ label: 'Crear examen en Preparación', run: () => preparationUI.open(activeEntry, { examSessionId: session.id, focusId }) }],
    onChoose: exam => openSessionTask(exam, session, 'schedule-exam', focusId),
  });
}

function requestSessionItem(session, focusId) {
  if (busy || !draft || document.querySelector('dialog[open]')) return;
  const actions = [];
  if (!excludedSession(session)) {
    actions.push({ label: 'Presentar tarea', run: () => requestAdditionalTask(session, focusId) });
  }
  if (canScheduleExam(session)) actions.push({ label: 'Programar examen', run: () => requestSessionExam(session, focusId) });
  if (actions.length) chooseSessionItem({ title: `${sessionDisplayLabel(draft, session, moduleRecords())} · Tarea o examen`, actions, focusId });
}

function showSessionPreparationWarning(session) {
  return !excludedSession(session) && session.state !== 'Impartida';
}

function markSessionItemPending(control) {
  const warning = node('span', 'session-preparation-warning', '!');
  warning.setAttribute('aria-hidden', 'true');
  control.append(warning);
  control.title += ' · Por preparar';
}

function makeSessionExamCode(task, session, sessionIndex, entry = activeEntry) {
  const label = task?.code ? `Examen ${task.code}` : 'Examen';
  const exam = node(task ? 'button' : 'span', 'session-task-code is-exam', label);
  exam.title = task?.title ? `${task.title} · Previsto` : 'Examen previsto en esta sesión';
  const checkPreparation = showSessionPreparationWarning(session);
  if (!task) {
    if (checkPreparation) {
      exam.append(node('span', 'session-preparation-unlinked', ' Sin vincular'));
      exam.title += ' · Sin vincular';
    }
    return exam;
  }
  exam.type = 'button'; exam.disabled = busy;
  exam.dataset.summaryTask = task.id;
  exam.id = `session-exam-${encodeURIComponent(task.id)}-${sessionIndex}`;
  exam.setAttribute('aria-haspopup', 'dialog');
  if (checkPreparation && task.preparation !== 'ready') markSessionItemPending(exam);
  exam.setAttribute('aria-label', `${label} · ${exam.title}`);
  exam.addEventListener('click', () => openSessionTask(task, session, 'review', exam.id, entry));
  return exam;
}

function makeSessionTaskCode({ task, status }, session, sessionIndex, canPresent) {
  const unlinked = status === 'planned' && task.taskPresented === true && !task.task?.presentedSessionId;
  const presented = status === 'presented' || unlinked;
  const postponed = status === 'postponed';
  const label = task.code ? (summaryView && /^ta/i.test(task.code) ? task.code : 'Ta' + task.code) : 'Tarea sin código';
  const button = node('button', `session-task-code is-task is-${status}`, label + (presented ? ' ✓' : postponed ? ' · Aplazada' : ''));
  button.type = 'button'; button.disabled = busy;
  button.id = `session-task-${encodeURIComponent(task.id)}-${sessionIndex}`;
  button.dataset.summaryTask = task.id;
  button.setAttribute('aria-haspopup', 'dialog');
  const presentedElsewhere = status === 'planned' && !unlinked && task.taskPresented === true;
  const state = presented ? (unlinked ? ' · Presentada, sesión real sin vincular' : ' · Presentada')
    : postponed ? ' · Aplazada' : presentedElsewhere ? ' · Presentada en otra sesión' : '';
  button.title = `${task.title}${state}`;
  if (showSessionPreparationWarning(session) && !postponed && task.preparation !== 'ready') markSessionItemPending(button);
  button.setAttribute('aria-label', `${label} · ${button.title}`);
  const action = canPresent ? 'present' : !postponed && (task.taskPresented || task.task?.corrected) ? 'review' : 'inspect';
  button.addEventListener('click', () => openSessionTask(task, session, action, button.id));
  return button;
}

function makeTeachingControls(session, sessionIndex, items, ownExams) {
  const controls = node('div', 'teaching-controls');
  controls.setAttribute('role', 'group'); controls.setAttribute('aria-label', `Tareas y examen de la sesión ${sessionDisplayLabel(draft, session, moduleRecords())}`);
  const selected = eventTypes(session, draft);
  const official = hasTaskPlan(draft);
  const taskId = `teaching-task-${sessionIndex}`;
  const hasTask = official ? items.some(({ task, status }) => task.type !== 'exam' && status !== 'postponed') : selected.includes('task');
  const sessionExams = teachingTimeline.exams.filter(exam => exam.sessionId === session.id);
  const otherExams = sessionExams.filter(exam => exam.officialTaskId && !ownExams.some(({ task }) => task.id === exam.officialTaskId));
  const hasExam = ownExams.length > 0 || selected.includes('exam') || sessionExams.length > 0;
  const checkPreparation = showSessionPreparationWarning(session);
  const canPresent = new Set(taskPresentationChoices(session, draft, 'present').map(task => task.id));
  for (const item of items) {
    if (item.task.type !== 'exam') controls.append(makeSessionTaskCode(item, session, sessionIndex, canPresent.has(item.task.id)));
  }
  if (!official && hasTask) {
    const help = `Tarea en la sesión ${sessionDisplayLabel(draft, session, moduleRecords())}${checkPreparation ? ' · Sin vincular' : ''}`;
    const control = teachingCheckbox('Tarea', taskId, true, help, checked => setSessionEventType(session, 'task', checked, draft));
    if (checkPreparation) control.append(node('span', 'session-preparation-unlinked', 'Sin vincular'));
    controls.append(control);
  }
  if (!excludedSession(session)) {
    const add = node('button', 'teaching-reset session-add-item', '+');
    add.id = `session-add-item-${sessionIndex}`;
    add.type = 'button'; add.disabled = busy;
    add.title = 'Añadir tarea o examen a esta sesión';
    add.setAttribute('aria-label', add.title);
    add.setAttribute('aria-haspopup', 'dialog');
    add.addEventListener('click', () => requestSessionItem(session, add.id));
    controls.append(add);
  }
  for (const { task } of ownExams) controls.append(makeSessionExamCode(task, session, sessionIndex));
  for (const exam of otherExams) {
    const task = exam.source.document.tasks?.find(item => item.id === exam.officialTaskId);
    controls.append(makeSessionExamCode(task, session, sessionIndex, exam.source.entry));
  }
  if (hasExam && !ownExams.length && !otherExams.length) controls.append(makeSessionExamCode(undefined, session, sessionIndex));
  if (Object.hasOwn(session, 'eventTypes') && (hasTask || hasExam)) {
    const reset = node('button', 'teaching-reset', '↶'); reset.type = 'button';
    reset.title = 'Volver a las marcas automáticas de la planificación'; reset.setAttribute('aria-label', `Restablecer marcas previstas de la sesión ${sessionDisplayLabel(draft, session, moduleRecords())}`);
    reset.addEventListener('click', () => changeTeaching(() => { delete session.eventTypes; }, !official && hasTask ? taskId : `session-text-open-${sessionIndex}-0`));
    controls.append(reset);
  }
  if (!official && hasTask) {
    const progress = taskProgress(session, draft);
    const id = `task-presented-${sessionIndex}`;
    const control = teachingCheckbox(progress.total === 1 ? 'Presentada' : `Presentadas ${progress.presented}/${progress.total}`, id, progress.presented === progress.total, `Todas las tareas presentadas y abiertas para trabajar en la sesión ${sessionDisplayLabel(draft, session, moduleRecords())}`, checked => requestPresentation(sessionIndex, checked, undefined, id), true);
    control.querySelector('input').indeterminate = progress.presented > 0 && progress.presented < progress.total;
    controls.append(control);
  }
  if (!sessionExams.length && selected.includes('exam') && !excludedSession(session)) {
    sessionExams.push({ id: session.id, sessionId: session.id, date: session.date, source: { entry: activeEntry }, announced: session.examAnnouncedFor === session.date });
  }
  for (const [examIndex, exam] of sessionExams.entries()) {
    if (exam.source.entry.path !== activeEntry.path) {
      if (exam.announced) controls.append(node('span', 'teaching-confirmed', 'Avisado ✓'));
      else {
        const action = node('button', 'teaching-reset', `Avisar en ${exam.source.entry.unitCode}`);
        action.type = 'button'; action.disabled = busy;
        action.title = 'El aviso de esta sesión compartida se conserva en la unidad que inicia el examen.';
        action.addEventListener('click', () => markExamReminder(exam)); controls.append(action);
      }
    } else {
      controls.append(teachingCheckbox(exam.code ? `Avisado ${exam.code}` : 'Avisado', `exam-announced-${sessionIndex}${exam.officialTaskId ? '-' + examIndex : ''}`, exam.announced, `Aviso al alumnado del examen${exam.title ? ' ' + exam.title : ''} de la sesión ${sessionDisplayLabel(draft, session, moduleRecords())}, ${dateInfo(session.date).full}`, checked => setExamAnnouncement(draft, exam, checked)));
    }
  }
  return controls;
}

function makeExamReminder(exam) {
  const reminder = node('div', 'exam-reminder');
  reminder.setAttribute('role', 'note');
  const label = `Avisar del examen · ${exam.code ? exam.code + ' ' + exam.title : exam.source.entry.unitCode} · ${dateInfo(exam.date).full}`;
  const details = node('div', 'exam-reminder-text');
  details.append(node('strong', '', label));
  const explanation = exam.shortfall
    ? `Solo hay ${exam.availableBefore} sesiones anteriores disponibles; el aviso se muestra desde la primera.`
    : 'Tres sesiones lectivas antes. Se cuentan las UT disponibles del módulo.';
  details.append(node('span', '', `${exam.changedDate ? 'La fecha ha cambiado: confirma el nuevo aviso. ' : ''}${explanation}`));
  reminder.append(details);
  const action = node('button', 'button button-small', exam.source.entry.path === activeEntry.path ? 'Marcar avisado' : `Marcar avisado en ${exam.source.entry.unitCode}`);
  action.type = 'button'; action.disabled = busy;
  action.setAttribute('aria-label', `Marcar avisado el examen ${exam.code ? exam.code + ' ' + exam.title + ' ' : ''}de ${exam.source.entry.unitCode} del ${exam.date}`);
  action.addEventListener('click', () => markExamReminder(exam));
  reminder.append(action);
  return reminder;
}

async function markExamReminder(exam) {
  if (busy || !draft) return;
  if (exam.source.entry.path !== activeEntry.path) {
    if (hasPendingChanges() || blockedSave || $('editor').open || generalNotesUI.hasPending() || generalNotesUI.isOpen()) {
      message('workspace-message', 'Guarda o revisa el borrador actual antes de abrir la unidad del examen y marcar su aviso.', 'warning'); return;
    }
    setBusy(true);
    try {
      $('module-select').value = exam.source.entry.moduleCode;
      fillUnits(exam.source.entry.unitCode);
      await loadSelectedDocument();
    } finally { setBusy(false); }
    if (activeEntry.path !== exam.source.entry.path) return;
  }
  if (!setExamAnnouncement(copy(draft), exam, true)) {
    message('workspace-message', 'La planificación del examen ha cambiado. Revisa la sesión antes de confirmar el aviso.', 'warning'); return;
  }
  changeTeaching(() => setExamAnnouncement(draft, exam, true));
  message('workspace-message', 'Aviso marcado en el borrador del examen. Pulsa Guardar cambios para conservarlo.');
}

function makeSession(session, sessionIndex, heading, summary) {
  const displayLabel = sessionDisplayLabel(draft, session, moduleRecords());
  const first = session.activities[0];
  const isOpen = openSessions.has(session.id);
  const section = node('article', 'session');
  const types = eventTypes(session, draft);
  const items = sessionTaskItems(session, draft);
  const ownExams = items.filter(({ task, status }) => task.type === 'exam' && status === 'planned');
  if (ownExams.length && !types.includes('exam')) types.push('exam');
  types.forEach(type => section.classList.add('session-' + type));
  section.dataset.sessionIndex = String(sessionIndex);
  const top = node('div', 'session-top');
  top.dataset.markerTypes = types.join(' ');
  const toggle = node('button', 'session-toggle', isOpen ? '−' : '+');
  toggle.type = 'button';
  toggle.setAttribute('aria-label', `${isOpen ? 'Plegar' : 'Abrir'} ${displayLabel}`);
  toggle.setAttribute('aria-expanded', String(isOpen));
  toggle.setAttribute('aria-controls', `session-content-${sessionIndex}`);
  const date = dateInfo(session.date);
  section.dataset.weekday = String(date.weekday);
  const dateTile = node('time', `date-tile${excludedSession(session) ? ' plan-excluded-date' : ''}`);
  dateTile.dateTime = session.date;
  dateTile.title = date.full;
  dateTile.setAttribute('aria-label', `${displayLabel}${heading.periods.length ? ' · Periodos ' + heading.periods.join(', ') : ''} · ${date.full}`);
  const dateLine = node('span', 'session-date-line');
  dateLine.append(node('span', 'date-day', heading.day));
  if (heading.monthLabel) dateLine.append(node('span', 'date-month', heading.monthLabel));
  dateTile.append(node('span', 'session-number-line', heading.sessionLabel.replace(/^S\d+/, displayLabel)), dateLine);
  markTemporalRow(top, dateTile, sessionIndex);
  const description = node('div', 'session-description');
  const title = node('h3', 'session-title');
  const sourceIndex = summary?.explanation?.index ?? 0;
  const caption = summary ? (summary.history ? 'Sesión ' + session.state.toLowerCase() : summary.explanation?.title || '—') : first?.title || 'Sesión';
  const edit = sessionTextButton(sessionIndex, sourceIndex, caption, Boolean(summary));
  title.append(edit);
  bindSessionEditRow(top, () => openSessionText(sessionIndex, sourceIndex, edit.id));
  title.title = caption;
  title.tabIndex = -1;
  const controls = makeTeachingControls(session, sessionIndex, items, ownExams);
  const notice = text(session.importantNotice).trim();
  let noticeButton;
  if (notice) {
    const button = node('button', 'session-important-notice', `Aviso: ${notice}`);
    button.type = 'button';
    button.title = 'Editar aviso importante';
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', 'editor');
    button.addEventListener('click', () => openEditor(sessionIndex, 0, 'importantNotice'));
    noticeButton = button;
  }
  const planSignal = replanningUI.sessionSignal(draft, session);
  const state = makeStateSelect(session, sessionIndex), actions = rowActions(sessionIndex, 0);
  if (summary) {
    renderSummaryRow(top, summary, {
      index: sessionIndex, toggle, dateTile, title, state, actions, controls, planSignal,
      notice: noticeButton, resources: summaryResources(session),
      openActivity: (index, id) => openSessionText(sessionIndex, index, id),
      openDeadline: (task, focusId) => registryUI.openFromUnit(officialTaskRow(task, activeEntry), { focusId }),
      referenceButton: ({ task, entry }) => {
        const exam = task.type === 'exam';
        const label = exam ? 'Examen ' + task.code : (/^ta/i.test(task.code) ? task.code : 'Ta' + task.code);
        const button = node('button', 'session-task-code ' + (exam ? 'is-exam' : 'is-task'), task.code ? label : task.title);
        button.id = 'summary-task-' + encodeURIComponent(task.id) + '-' + sessionIndex;
        button.type = 'button'; button.title = task.title + ' · Trabajo en clase';
        button.setAttribute('aria-haspopup', 'dialog');
        if (showSessionPreparationWarning(session) && task.preparation !== 'ready') markSessionItemPending(button);
        button.setAttribute('aria-label', button.textContent + ' · ' + button.title);
        // A continuation opens the existing record without registering a presentation here.
        button.addEventListener('click', () => registryUI.openFromUnit(officialTaskRow(task, entry), { focusId: button.id }));
        return button;
      }
    });
  } else {
    description.append(title);
    if (controls.childElementCount) description.append(controls);
    if (noticeButton) description.append(noticeButton);
    if (planSignal) description.append(planSignal);
    const planned = node('p', 'planned-preview', first?.planned || '');
    planned.title = first?.planned || '';
    top.append(toggle, dateTile, description, makeRowResources(session, first), planned, notePreviews(first || {}, 'session-notes'), state, actions);
  }
  const body = node('div', 'session-body');
  body.id = `session-content-${sessionIndex}`;
  body.hidden = !isOpen;
  const timing = node('p', 'session-timing', `Sesión ${sessionTime(session)} · ${session.activities.length} ${session.activities.length === 1 ? 'porción' : 'porciones'} · Primera porción ${first.start}–${first.end}${!heading.periods.length ? ' · Periodos sin correspondencia confirmada' : ''}`);
  body.append(timing);
  for (const line of sessionInformationLines(session)) body.append(node('p', 'session-information', line));
  if (session.activities.length === 1) body.append(node('p', 'activities-label', 'Esta sesión tiene una única porción.'));
  if (summary?.history && controls.childElementCount) body.append(controls);
  session.activities.forEach((activity, index) => {
    if (summary || index > 0) body.append(makeActivity(activity, sessionIndex, index));
  });
  toggle.addEventListener('click', () => {
    if (busy) return;
    if (openSessions.has(session.id)) openSessions.delete(session.id); else { openSessions.add(session.id); rememberUnit(session.id); }
    const next = openSessions.has(session.id);
    body.hidden = !next;
    toggle.textContent = next ? '−' : '+';
    toggle.setAttribute('aria-expanded', String(next));
    toggle.setAttribute('aria-label', `${next ? 'Plegar' : 'Abrir'} ${displayLabel}`);
    updateGlobalExpansion();
  });
  section.append(top);
  examReminders.filter(exam => exam.placement === session.id).forEach(exam => section.append(makeExamReminder(exam)));
  section.append(body);
  return section;
}

function renderStats() {
  if (currentView === 'meeting' || currentView === 'schedule') { $('stats').hidden = true; return; }
  if (!draft) return;
  const summary = summarize(draft);
  const stats = $('stats');
  stats.hidden = false;
  stats.setAttribute('aria-label', `Resumen de ${draft.module.code} · ${draft.unit.code}`);
  stats.replaceChildren();
  const records = currentView === 'tasks' ? libraryRecords() : moduleRecords();
  const values = currentView === 'unit'
    ? [[summary.totalSessions, 'sesiones', false], [summary.deliveredSessions, 'impartidas', true], [minutesLabel(summary.totalMinutes), 'previstos', false]]
    : [[records.length, 'UT leídas', false], [new Set(records.flatMap(record => record.document.sessions.map(session => record.entry.moduleCode + ':' + session.id))).size, 'sesiones', false], [moduleTasks(currentView === 'tasks' ? [...records, ...registryUI.records()] : records).length, 'tareas', true]];
  stats.setAttribute('aria-label', currentView === 'unit' ? `Resumen de ${draft.module.code} · ${draft.unit.code}` : currentView === 'tasks' ? 'Resumen de todos los módulos, solo UT leídas' : `Resumen del módulo ${draft.module.code}, solo UT leídas`);
  for (const [value, label, highlight] of values) {
    const item = node('div', 'stat');
    item.append(node('span', `stat-value${highlight ? ' teal' : ''}`, value), node('span', 'stat-label', label));
    stats.append(item);
  }
}

function renderModuleMoodleCourse() {
  const link = $('unit-moodle-course');
  const module = catalog?.modules.find(item => item.code === draft?.module.code);
  const url = module?.moodleCourseUrl;
  if (typeof url !== 'string' || !/^https:\/\/aulavirtual\.murciaeduca\.es\/course\/view\.php\?id=[1-9]\d*$/.test(url)) {
    link.hidden = true;
    link.removeAttribute('href');
    return;
  }
  link.href = url;
  link.title = `Abrir Aula Virtual del módulo ${module.code}`;
  link.setAttribute('aria-label', link.title);
  link.hidden = false;
}

function renderSessions() {
  renderModuleMoodleCourse();
  renderUnitInformation($('unit-information'), draft, $('unit-information-open'));
  replanningUI.render();
  const records = moduleRecords();
  const failures = moduleFailures();
  teachingTimeline = moduleTimeline(records, draft.module.code);
  examReminders = moduleContextReady && !failures.length ? unitExamReminders(teachingTimeline, activeEntry.path) : [];
  const reminders = $('exam-reminders'); reminders.replaceChildren();
  if (failures.length || teachingTimeline.errors.length) {
    const warning = node('div', 'exam-reminder');
    warning.append(node('span', '', failures.length ? `No se han podido consultar ${failures.join(', ')}. Los avisos de examen no están completos.` : 'Hay sesiones compartidas con fechas o estados incompatibles. Revisa la planificación antes de calcular los avisos.'));
    const retry = node('button', 'button button-small', 'Revisar avisos'); retry.type = 'button'; retry.disabled = busy;
    retry.addEventListener('click', retryExamContext); warning.append(retry); reminders.append(warning);
  }
  examReminders.filter(exam => exam.placement === 'top').forEach(exam => reminders.append(makeExamReminder(exam)));
  reminders.hidden = !reminders.childElementCount;
  renderSessionRows();
  renderSessionBand();
  renderFollowupControls();
  moduleViews.render(); renderStats(); preparationUI.render(); resourcesUI.render();
  if (busy) $('workspace').querySelectorAll('button, input, textarea, select').forEach(element => { element.disabled = true; });
  updateSaveState();
}

function renderSessionRows() {
  const container = $('sessions');
  const content = document.createDocumentFragment();
  const rows = chronologicalSessionRows(draft.sessions).filter(({ session }) => sessionIsVisible(session));
  if (!rows.length) content.append(node('p', 'empty-sessions', draft.sessions.length ? 'No hay sesiones vigentes.' : 'Este documento no contiene sesiones.'));
  const headings = compactSessionHeaders(rows.map(row => row.session), presentationPeriods(catalog));
  const warning = $('session-view-message');
  if (summaryView && rows.length) {
    try {
      const summaries = unitSessionSummaries(draft, moduleRecords());
      content.append(summaryHeader());
      rows.forEach(({ session, index }, position) => content.append(makeSession(session, index, headings[position], summaries.get(session.id))));
      warning.hidden = true;
    } catch {
      // If an older document cannot be summarized, the original view remains usable.
      content.replaceChildren();
      summaryView = false;
      warning.textContent = 'No se ha podido mostrar el resumen. Se conserva la vista clásica y el borrador.';
      warning.hidden = false;
    }
  }
  if (!summaryView) rows.forEach(({ session, index }, position) => content.append(makeSession(session, index, headings[position])));
  for (const button of sessionViewOptions.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String((button.dataset.sessionView === 'summary') === summaryView));
  }
  container.classList.toggle('has-summary', summaryView);
  container.replaceChildren(content);
  $('workspace').classList.toggle('has-row-resources', Boolean(container.querySelector('.row-resources:not(.is-empty)')));
  const resourceIcons = Math.max(1, ...[...container.querySelectorAll('.row-resources')].map(cell => cell.querySelectorAll('.resource-icon').length));
  $('workspace').style.setProperty('--row-resource-width', `${resourceIcons * 28 + (resourceIcons - 1) * 3}px`);
  refreshTemporalIndicators();
}

function loadFollowupProfiles() {
  if (!connection || !catalog) return;
  if (followupProfilesRequest) return followupProfilesRequest;
  const reader = connection, source = catalog;
  const missing = source.modules.filter(module => module.profile && !followupProfiles.has(module.code));
  if (!missing.length) return;
  const request = Promise.allSettled(missing.map(module => reader.loadModuleProfile(module))).then(results => {
    if (connection !== reader || catalog !== source) return;
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') followupProfiles.set(missing[index].code, result.value.document);
    });
  }).finally(() => {
    if (followupProfilesRequest === request) followupProfilesRequest = null;
  });
  followupProfilesRequest = request;
  return request;
}

function followupAlerts(document) {
  return unitFollowupAlerts(document, followupProfiles.get(document.module.code), [], studentFollowupUI.count).ra;
}

function renderFollowupControls() {
  if (!draft) return;
  const alerts = followupAlerts(draft);
  const opener = $('unit-curriculum-open');
  const raCount = alerts.length;
  const raTitle = 'RA / CE de esta unidad' + (raCount ? ' · ' + raCount + ' RA con alumnado pendiente' : '');
  opener.textContent = 'RA / CE';
  if (raCount) opener.append(node('span', 'followup-count', raCount));
  opener.title = raTitle;
  opener.setAttribute('aria-label', raTitle);
  renderTaskBand($('task-band-section'), $('task-band'), draft, {
    isBusy: () => busy, onOpen: openBandTask,
  });
}

async function updateFollowupAlerts() {
  const source = catalog, reader = connection;
  function render() {
    if (connection !== reader || catalog !== source || !draft) return;
    renderFollowupControls();
    const scroller = document.querySelector('.compact-module-scroll');
    const left = scroller.scrollLeft, top = scroller.scrollTop;
    moduleViews.render();
    scroller.scrollLeft = left; scroller.scrollTop = top;
  }
  render();
  const profiles = loadFollowupProfiles();
  if (profiles) { await profiles; render(); }
}

function renderSessionBand() {
  const container = $('session-band');
  if (!draft) return;
  const sessions = visibleUnitSessions();
  renderSessionResourceBand(container,draft,{sessions,records:libraryRecords(),busy,onOpen:item=>{
      if (busy) return;
      rememberUnit(item.id);
      const index = draft.sessions.findIndex(session => session.id === item.id);
      const section = $('sessions').querySelector(`[data-session-index="${index}"]`);
      section?.scrollIntoView({ block: 'start', behavior: 'instant' });
      section?.querySelector('.session-title')?.focus({ preventScroll: true });
  }});
  $('session-band-section').hidden = !sessions.length;
}

function render() {
  $('unit-title').textContent = `${draft.module.code} · ${draft.unit.code} ${draft.unit.title}`;
  updateConnectionState();
  $('disconnect').hidden = false;
  $('login-view').hidden = true;
  $('workspace').hidden = false;
  $('loaded-version').textContent = `Versión leída: ${originalSha.slice(0, 8)}`;
  renderStats();
  renderSessions();
}

function acceptLoaded(result) {
  checked(result.document);
  if (typeof result.sha !== 'string' || !result.sha) throw new Error('MissingVersion');
  savedDocument = copy(result.document);
  draft = copy(result.document);
  originalSha = result.sha;
  blockedSave = false;
  failedSave = false;
  lastConfirmedAt = confirmationTime();
  message('workspace-message');
  render();
}


function warnNavigation(content) {
  if (content) navigationWarnings.add(content);
  message('navigation-message', [...navigationWarnings].join(' '), 'warning');
}
function rememberContext(context) {
  if (!catalog || startingNavigation) return;
  const result = contextMemory.write(catalog, context);
  if (result.warning) warnNavigation(result.warning);
}
function rememberUnit(sessionId = selectedSessionId) {
  if (!activeEntry || !draft) return;
  selectedSessionId = draft.sessions.some(s => s.id === sessionId) ? sessionId : null;
  rememberContext(unitContext(activeEntry, selectedSessionId));
}
function focusContextSession(sessionId) {
  const index = draft?.sessions.findIndex(s => s.id === sessionId) ?? -1;
  if (index < 0) return;
  selectedSessionId = sessionId;
  openSessions.add(sessionId); renderSessions();
  const section = $('sessions').querySelector(`[data-session-index="${index}"]`);
  section?.scrollIntoView({ block:'start', behavior:'instant' });
  section?.querySelector('.session-title')?.focus({ preventScroll:true });
  rememberUnit(sessionId);
}
function fillMeetingPicker(on, preferredId = '') {
  $('meeting-date').value = on;
  const meetings = meetingsForDay(startupCommon, on), select = $('meeting-select');
  select.replaceChildren();
  for (const meeting of meetings) {
    const option = node('option', '', `${meeting.start} · ${meeting.title}`);
    option.value = meeting.meetingId; select.append(option);
  }
  if (meetings.some(m => m.meetingId === preferredId)) select.value = preferredId;
  select.disabled = busy || !meetings.length;
  return meetings.find(m => m.meetingId === select.value) ?? null;
}
function appendMeetingSpaces() {
  const select=$('module-select'),previous=select.value;
  select.querySelectorAll('option[data-meeting-space]').forEach(o=>o.remove());
  for(const space of meetingsUI.spaces()){const option=node('option','',space.title);option.value='@'+space.id;option.dataset.meetingSpace='true';select.append(option);}
  if([...select.options].some(o=>o.value===previous))select.value=previous;
}
function syncMeetingSelection(location) {
  appendMeetingSpaces();
  $('module-select').value='@'+location.space;
  fillUnits(location.groupId??'*');
}
async function showMeeting(meeting, initial = false) {
  currentMeeting=meeting;
  fillMeetingPicker(meeting.date,meeting.meetingId);
  return meetingsUI.openScheduled(meeting,initial);
}
async function openMeetings(preferred = null) {
  if(preferred?.recordId) return meetingsUI.openRecord(preferred.recordId);
  if(preferred?.meetingId) {
    if(busy||document.querySelector('dialog[open]'))return;
    setBusy(true);
    try {
      startupCommon=(await connection.loadCommon(catalog)).document;
      const meeting=fillMeetingPicker(preferred.date,preferred.meetingId);
      if(meeting&&meeting.meetingId===preferred.meetingId)await showMeeting(meeting,true);
      else warnNavigation('La convocatoria recordada no coincide con el horario vigente. Consulta su grupo de reuniones.');
    }catch{warnNavigation('No se puede confirmar el horario de esa convocatoria. Puedes consultar las notas desde su grupo.');}
    finally{setBusy(false);}
    return;
  }
  const location=preferred?.type==='meeting-group'?preferred:meetingsUI.location();
  return meetingsUI.openGroup(location.space??'meetings',location.groupId??null);
}
async function resumePreviousContext() {
  if (!catalog || busy || document.querySelector('dialog[open]')) return;
  if (['meeting','meeting-group'].includes(resumeContext?.type)) return openMeetings(resumeContext);
  const previous = resolveRemembered(resumeContext, catalog, startupCommon, meetingsUI.document());
  if (!previous) { warnNavigation('El contexto anterior ya no está disponible. Elige una unidad.'); return; }
  if (draft) {
    if (!await ensureSourceUnit(previous.path)) return;
  } else {
    if (navigationBlocked()) return;
    $('module-select').value = previous.entry.moduleCode; fillUnits(previous.entry.unitCode);
    await openSelectedUnit();
    if (activeEntry?.path !== previous.path) return;
  }
  selectWorkspaceView('unit'); focusContextSession(previous.sessionId); rememberUnit();
}
async function initializeContext() {
  startingNavigation = true;
  const memory = contextMemory.read(catalog);
  resumeContext = memory.context;
  if (memory.warning) warnNavigation(memory.warning);
  const entries = catalogEntries(catalog);
  const [commonResult, records, meetingResult] = await Promise.all([
    connection.loadCommon(catalog).then(r => r.document).catch(() => null),
    Promise.allSettled(entries.map(async entry => {
      const candidate = documentStores.get(entry.path) ?? connection.forDocument(entry);
      documentStores.set(entry.path, candidate);
      const result = await candidate.load(); checked(result.document, entry);
      if (!result.sha) throw new Error('MissingVersion');
      return { entry, document:result.document, sha:result.sha };
    })),
    meetingReader.load(catalog).catch(() => null),
  ]);
  startupCommon = weeklyCommon = commonResult;
  if (meetingResult) { meetingsUI.seed(meetingResult); appendMeetingSpaces(); }
  else warnNavigation('No se ha podido leer el registro de reuniones. Puedes reintentarlo desde Reuniones.');
  const loaded = new Map(), failures = [];
  records.forEach((r,i) => { if (r.status === 'fulfilled') loaded.set(entries[i].path,r.value); else failures.push(entries[i]); });
  const decision = chooseStartup({ catalog, common:startupCommon, records:[...loaded.values()], failures, remembered:resumeContext, meetingDocument:meetingsUI.document() });
  const target = decision.target;
  if (decision.warning) warnNavigation(decision.warning);
  const preferred = target?.type === 'unit' ? loaded.get(target.path) : null;
  const selected = resolveRemembered(resumeContext,catalog,startupCommon,meetingsUI.document());
  const fallback = selected?.type === 'unit' ? loaded.get(selected.path) : null;
  const seed = preferred ?? fallback ?? loaded.get(selectedEntry()?.path) ?? loaded.values().next().value;
  if (seed) {
    $('module-select').value = seed.entry.moduleCode; fillUnits(seed.entry.unitCode);
    await loadSelectedDocument(loaded);
  } else warnNavigation('No se ha podido abrir ninguna UT. Se conservan los selectores para reintentar.');
  startingNavigation = false;
  if(target?.type==='meeting-group'){
    setBusy(false); await meetingsUI.openGroup(target.space,target.groupId);
  } else if(target?.type==='meeting'&&target.recordId){
    setBusy(false); await meetingsUI.openRecord(target.recordId);
  } else if (target?.type === 'meeting') await showMeeting(target.meeting,true);
  else if (draft) {
    setWorkspaceView('unit');
    if (target?.path === activeEntry.path) focusContextSession(target.sessionId);
    rememberUnit();
  }
}

async function connect(event) {
  event.preventDefault();
  if (busy) return;
  let token = $('token').value.trim();
  $('token').value = '';
  if (!token) return;
  try {
    connection = new GithubStore({ token });
    meetingReader = new MeetingReader({ token });
    suggestionsUI.connect(token);
    generalNotesUI.connect(token);
    registryUI.connect(token);
    taskNotesUI.connect(token);
    token = '';
    setBusy(true);
    message('login-message', 'Comprobando acceso y leyendo el catálogo privado…');
    acceptCatalog(await connection.loadCatalog());
    message('login-message');
    await initializeContext();
  } catch (error) {
    token = '';
    store = null;
    connection = null;
    meetingReader?.clear(); meetingReader = null;
    suggestionsUI.disconnect();
    generalNotesUI.disconnect();
    registryUI.disconnect();
    taskNotesUI.disconnect();
    moduleProfileUI.disconnect();
    unitCurriculumUI.clear();
    preparationUI.clear(); sessionEditorUI.clear(); resourcesUI.clear(); rowResourcesUI.clear(); replanningUI.clear();
    documentStores.clear();
    catalog = null;
    activeEntry = null;
    $('library-view').hidden = true;
    $('login-view').hidden = false;
    $('disconnect').hidden = true;
    updateConnectionState();
    const explanations = new Map([
      ['HTTP_401', 'GitHub no acepta el token. Comprueba que lo has copiado completo y que no ha caducado.'],
      ['HTTP_403', 'GitHub ha denegado el acceso. Comprueba los permisos del token; también puede haberse alcanzado un límite temporal de peticiones.'],
      ['HTTP_404', 'GitHub no permite encontrar el catálogo privado. Comprueba que el token tenga acceso a programacion-piloto-datos y permiso Contents.'],
      ['READ_TIMEOUT', 'GitHub ha tardado demasiado en responder. El token se ha retirado del campo; vuelve a introducirlo para reintentar.'],
      ['READ_FAILED', 'El navegador no ha podido conectar con GitHub. Este error no confirma que el token sea incorrecto.'],
      ['INVALID_RESPONSE', 'GitHub ha devuelto una respuesta ilegible. No se ha modificado ningún dato.'],
      ['INVALID_DOCUMENT', 'Se ha leído el archivo, pero su formato no coincide con el esperado por el piloto. No cambies el token: hay que revisar el documento.'],
      ['INVALID_CATALOG', 'Se ha leído el catálogo, pero su formato no es válido. No cambies el token: hay que revisar la lista de unidades.'],
    ]);
    const explanation = explanations.get(error?.code);
    message('login-message', explanation
      ? `${explanation} [${error.code}]`
      : 'No se ha podido abrir el cuaderno por un error interno o una respuesta inesperada. No se ha modificado ningún dato. [CONNECTION_ERROR]', 'error');
  } finally {
    token = ''; startingNavigation = false;
    setBusy(false);
  }
}

function disconnect() {
  if (busy) return;
  if ((hasPendingChanges() || suggestionsUI.hasPending() || generalNotesUI.hasPending()) && !window.confirm('Hay cambios, mejoras o sugerencias sin guardar. Descárgalos si quieres conservarlos. ¿Quieres descartarlos y desconectar?')) return;
  suggestionsUI.disconnect();
  studentFollowupUI.clear(false);
  followupProfiles.clear();
  followupProfilesRequest = null;
  generalNotesUI.disconnect();
  registryUI.disconnect();
  taskNotesUI.disconnect();
  moduleProfileUI.disconnect();
  unitCurriculumUI.clear();
  preparationUI.clear(); sessionEditorUI.clear(); resourcesUI.clear(); rowResourcesUI.clear(); replanningUI.clear();
  presentationUI.clear();
  $('editor').close();
  editorTarget = null;
  store = null;
  connection = null;
  meetingReader?.clear(); meetingReader = null;
  documentStores.clear();
  moduleDocuments.clear(); moduleLoadFailures = []; moduleContextReady = false;
  teachingTimeline = { sessions: [], exams: [], errors: [] }; examReminders = [];
  catalog = null;
  activeEntry = null;
  savedDocument = null;
  draft = null;
  renderModuleMoodleCourse();
  originalSha = null;
  blockedSave = false;
  failedSave = false;
  lastConfirmedAt = null;
  openSessions.clear();
  $('sessions').replaceChildren();
  $('session-band').replaceChildren();
  $('task-band').replaceChildren();$('task-band-section').hidden=true;
  $('unit-information').close(); $('unit-information').hidden = true;
  $('unit-information').querySelector('.unit-information-content').replaceChildren();
  $('unit-information-context').textContent = ''; $('unit-information-open').hidden = true;
  delete $('unit-information').dataset.unitId;
  moduleViews.clear();
  weeklyUI.clear(); weeklyCommon = null; weeklyCommonError = ''; weeklyLoading = false;
  meetingWorkUI.clear(); meetingTaskListUI.clear(); $('tasks-source').value = 'academic'; renderTaskSource();
  $('exam-reminders').replaceChildren(); $('exam-reminders').hidden = true;
  $('stats').replaceChildren();
  $('stats').hidden = true;
  ['unit-title', 'loaded-version', 'editor-title', 'editor-planned', 'editor-time', 'editor-kicker', 'editor-progress'].forEach((id) => { $(id).textContent = ''; });
  $('editor-details').replaceChildren();
  fields.forEach((field) => { $(field).value = ''; });
  currentView = 'unit';
  startupCommon = null; currentMeeting = null; resumeContext = null; selectedSessionId = null;
  navigationWarnings.clear(); message('navigation-message');
  meetingsUI.clear(); $('meeting-select').replaceChildren(); $('meeting-date').value = '';
  $('meeting-view').hidden = true; delete $('workspace').dataset.view;
  for (const name of ['unit', 'module', 'tasks', 'preparation', 'schedule']) {
    $(name + '-view').hidden = name !== 'unit'; $('view-' + name).setAttribute('aria-pressed', String(name === 'unit'));
  }
  updateGlobalExpansion();
  $('token').value = '';
  $('workspace').hidden = true;
  $('library-view').hidden = true;
  $('module-select').replaceChildren();
  $('unit-select').replaceChildren();
  message('library-message');
  $('login-view').hidden = false;
  $('disconnect').hidden = true;
  $('connection-menu').open = false;
  updateConnectionState();
  message('login-message', 'Desconectado. La credencial y el contenido cargado se han retirado de esta página.');
  updateSaveState();
  $('token').focus();
}

async function refresh() {
  if (meetingWorkOpen()) return;
  if (busy || !store || $('editor').open || presentationUI.isOpen() || ((registryUI.isOpen() || taskNotesUI.isOpen()) || preparationUI.isOpen() || sessionEditorUI.isOpen() || resourcesUI.isOpen())) return;
  if (dirty() && !window.confirm('Actualizar descartará el borrador y cargará la versión de GitHub. Descarga primero el borrador si quieres conservarlo. ¿Continuar?')) return;
  setBusy(true);
  message('workspace-message', 'Leyendo de nuevo la versión de GitHub…');
  try {
    acceptLoaded(await store.load());
    await loadModuleContext();
    message('workspace-message', 'Versión actualizada desde GitHub.');
  } catch {
    message('workspace-message', 'No se ha podido actualizar. El contenido y el borrador que tenías permanecen intactos. Comprueba la conexión y vuelve a intentarlo.', 'error');
  } finally {
    setBusy(false);
  }
}

async function save() {
  if (meetingWorkOpen()) return;
  if (busy || !store || !draft || !dirty() || blockedSave || $('editor').open || presentationUI.isOpen() || ((registryUI.isOpen() || taskNotesUI.isOpen()) || preparationUI.isOpen() || sessionEditorUI.isOpen() || resourcesUI.isOpen())) return;
  const errors = validateDocument(draft, activeEntry);
  if (!Array.isArray(errors) || errors.length) {
    failedSave = true;
    message('workspace-message', 'El borrador no supera la validación. No se ha enviado. Puedes descargarlo para revisarlo.', 'error');
    updateSaveState();
    return;
  }
  setBusy(true);
  message('workspace-message', 'Guardando el borrador contra la versión que abriste…');
  try {
    const result = await store.save(copy(draft), originalSha);
    acceptLoaded(result);
    const commit = typeof result.commitSha === 'string' && /^[0-9a-f]{7,64}$/i.test(result.commitSha) ? result.commitSha.slice(0, 8) : '';
    message('workspace-message', `Cambios guardados y confirmados en GitHub.${commit ? ` Revisión ${commit}.` : ''}`);
  } catch (error) {
    failedSave = true;
    const feedback = saveErrorFeedback(error);
    if (feedback.requiresReload) blockedSave = true;
    message('workspace-message', `${feedback.message} [${feedback.code}]`, feedback.kind);
  } finally {
    setBusy(false);
  }
}

function openEditor(sessionIndex, activityIndex, targetField = 'observations') {
  if (busy || !draft || presentationUI.isOpen()) return;
  const session = draft.sessions[sessionIndex];
  const activity = session.activities[activityIndex];
  editorTarget = { sessionIndex, activityIndex, editsSessionNotice: activityIndex === 0 };
  $('editor-kicker').textContent = `SESIÓN ${sessionDisplayLabel(draft, session, moduleRecords())} · ${activityIndex === 0 ? 'PRIMERA PORCIÓN' : 'ACTIVIDAD'}`;
  $('editor-title').textContent = activity.title || 'Actividad';
  $('editor-time').textContent = `${activity.start}–${activity.end} · ${dateInfo(session.date).full}`;
  $('editor-progress').hidden = !progressNames.has(activity.progress);
  $('editor-progress').textContent = progressNames.has(activity.progress) ? `Progreso importado: ${progressNames.get(activity.progress)} · Solo lectura` : '';
  $('editor-planned').textContent = activity.planned || 'Sin descripción prevista.';
  fields.forEach((field) => { $(field).value = text(activity[field]); });
  $('session-notice-field').hidden = !editorTarget.editsSessionNotice;
  $('session-important-notice').value = editorTarget.editsSessionNotice ? text(session.importantNotice) : '';
  $('activity-type-field').hidden = hasTaskPlan(draft);
  $('activity-event-type').value = activity.eventType || '';
  const details = $('editor-details');
  details.replaceChildren();
  for (const [label, value] of [['Unidad', draft.unit.id], ['Sesión', session.id], ['Porción', activity.id], ['Tipo de porción', activity.kind], ['Evento de Calendar', activity.calendar?.uid ?? activity.metadata?.calendarUid], ['Fila de origen', activity.sourceRow]]) {
    if (value !== undefined && value !== null) details.append(node('dt', '', label), node('dd', '', value));
  }
  $('editor').querySelectorAll('details').forEach((element) => { element.open = false; });
  $('editor').showModal();
  $('editor').querySelector('.editor-content').scrollTop = 0;
  const focusFields = { improvements: 'improvements', importantNotice: 'session-important-notice' };
  const target = $(focusFields[targetField] ?? 'observations');
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  updateSaveState();
}

function closeEditor() {
  if (busy) return;
  if (editorDirty() && !window.confirm('Hay texto sin aplicar al borrador. ¿Quieres descartarlo y cerrar?')) return;
  $('editor').close();
  editorTarget = null;
  fields.forEach((field) => { $(field).value = ''; });
  updateSaveState();
}

function applyEditor(event) {
  event.preventDefault();
  if (busy || !editorTarget || !draft) return;
  const session = draft.sessions[editorTarget.sessionIndex];
  const activity = session.activities[editorTarget.activityIndex];
  fields.forEach((field) => { activity[field] = $(field).value; });
  if (editorTarget.editsSessionNotice) {
    const notice = $('session-important-notice').value.trim();
    if (notice) session.importantNotice = notice;
    else delete session.importantNotice;
  }
  if (!hasTaskPlan(draft)) {
    if ($('activity-event-type').value) activity.eventType = $('activity-event-type').value;
    else delete activity.eventType;
  }
  $('editor').close();
  editorTarget = null;
  fields.forEach((field) => { $(field).value = ''; });
  failedSave = false;
  renderSessions();
}

function downloadDraft() {
  if (busy || !draft) return;
  const blob = new Blob([JSON.stringify(draft, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = node('a');
  anchor.href = url;
  anchor.download = `${activeEntry.moduleCode}-${activeEntry.unitCode}-borrador.json`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function updateGlobalExpansion() {
  const button = $('toggle-sessions');
  const state = globalSessionExpansion(visibleUnitSessions(), openSessions);
  button.textContent = state.symbol; button.title = state.label;
  button.setAttribute('aria-label', state.label); button.setAttribute('aria-expanded', String(state.allOpen));
  button.hidden = currentView !== 'unit'; button.disabled = busy || state.disabled;
}

function toggleAllSessions() {
  if (busy || !draft) return;
  const sessions = visibleUnitSessions();
  const state = globalSessionExpansion(sessions, openSessions);
  for (const session of sessions) {
    if (state.allOpen) openSessions.delete(session.id);
    else openSessions.add(session.id);
  }
  renderSessions();
  $('toggle-sessions').focus({ preventScroll: true });
}

$('open-meetings').addEventListener('click', () => openMeetings());
$('resume-context').addEventListener('click', resumePreviousContext);
$('meeting-return').addEventListener('click', () => selectWorkspaceView('unit'));
$('meeting-date').addEventListener('change', async () => {
  if (busy) return;
  const meeting = fillMeetingPicker($('meeting-date').value);
  if (meeting) await showMeeting(meeting);
  else { currentMeeting = null; warnNavigation('No hay una reunión del horario en esta fecha. Las notas guardadas siguen disponibles en su grupo.'); updateSaveState(); }
});
$('meeting-select').addEventListener('change', async () => {
  const meeting = meetingsForDay(startupCommon,$('meeting-date').value).find(m => m.meetingId === $('meeting-select').value);
  if (meeting) await showMeeting(meeting);
});
$('login-form').addEventListener('submit', connect);
$('disconnect').addEventListener('click', disconnect);
$('unit-information-open').addEventListener('click', () => {
  if (!busy && draft && !$('unit-information-open').hidden && !$('unit-information').open) $('unit-information').showModal();
});
for (const id of ['unit-information-close', 'unit-information-hide']) $(id).addEventListener('click', () => $('unit-information').close());
$('unit-information').addEventListener('close', () => {
  if (connection && !$('unit-information-open').hidden) $('unit-information-open').focus({ preventScroll: true });
});
$('connection-status').addEventListener('click', event => { if (busy) event.preventDefault(); });
$('connection-menu').addEventListener('click', event => {
  if (event.target.closest('.toolbar-menu-action') && !event.target.closest('button')?.disabled) $('connection-menu').open = false;
});
document.addEventListener('click', event => { if (!$('connection-menu').contains(event.target)) $('connection-menu').open = false; });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !document.querySelector('dialog[open]') && $('connection-menu').open) {
    $('connection-menu').open = false; $('connection-status').focus();
  }
});
window.addEventListener('online', updateConnectionState);
window.addEventListener('offline', updateConnectionState);
for (const id of ['general-notes-dialog', 'module-profile-dialog']) $(id).addEventListener('close', () => {
  if (catalog && !$('connection-menu').open) $('connection-status').focus({ preventScroll: true });
});
$('module-select').addEventListener('change', async () => {
  if (!$('module-select').value.startsWith('@') && navigationBlocked()) { restoreUnitSelection(); return; }
  if($('module-select').value.startsWith('@')){
    if(busy||meetingsUI.hasPending()||document.querySelector('dialog[open]')){restoreUnitSelection();return;}
    fillUnits();
    await meetingsUI.openGroup($('module-select').value.slice(1),$('unit-select').value==='*'?null:$('unit-select').value);
    return;
  }
  await openCalendarCurrentUnit();
});
$('unit-select').addEventListener('change', async () => {
  if($('module-select').value.startsWith('@')){
    if(busy||meetingsUI.hasPending()||document.querySelector('dialog[open]')){restoreUnitSelection();return;}
    await meetingsUI.openGroup($('module-select').value.slice(1),$('unit-select').value==='*'?null:$('unit-select').value);return;
  }
  if (navigationBlocked()) { restoreUnitSelection(); return; }
  message('library-message'); await openSelectedUnit();
});
$('refresh').addEventListener('click', () => currentView === 'schedule' ? refreshWeeklySchedule(true) : refresh());
$('save').addEventListener('click', save);
// A forward Tab from editable prose prioritises the action, never saves by itself.
document.addEventListener('keydown', event => {
  if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
  const input = event.target;
  if (!(input instanceof HTMLTextAreaElement) || input.readOnly || input.disabled) return;
  const dialog = input.closest('dialog');
  if (dialog && (!dialog.open || !dialog.matches(':modal'))) return;
  let action;
  if (input.closest('#resource-form')) action = $('resource-apply');
  else action = input.closest('form')?.querySelector('button[type="submit"].button-primary');
  if (!action || action.disabled || !action.getClientRects().length) return;
  event.preventDefault(); action.focus();
});
$('download-draft').addEventListener('click', downloadDraft);
$('toggle-sessions').addEventListener('click', toggleAllSessions);
for (const name of ['unit', 'module', 'tasks', 'preparation', 'schedule']) $('view-' + name).addEventListener('click', () => selectWorkspaceView(name));
$('editor-form').addEventListener('submit', applyEditor);
$('editor-form').addEventListener('input', updateSaveState);
$('editor-form').addEventListener('change', updateSaveState);
$('close-editor').addEventListener('click', closeEditor);
$('cancel-editor').addEventListener('click', closeEditor);
$('editor').addEventListener('cancel', (event) => { event.preventDefault(); closeEditor(); });
$('editor').addEventListener('click', (event) => {
  if (event.target !== $('editor')) return;
  const rect = $('editor').getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeEditor();
});
window.addEventListener('beforeunload', (event) => {
  if (!hasPendingChanges() && !suggestionsUI.hasPending() && !generalNotesUI.hasPending() && !busy) return;
  event.preventDefault();
  event.returnValue = '';
});
const presentationUI = createTaskPresentationUI({
  onConfirm(context, values) {
    if (busy || !draft || context.path !== activeEntry.path) return false;
    const session = draft.sessions.find(item => item.id === context.sessionId);
    if (!session || !applyPresentation(session, values, madridToday(), draft)) return false;
    failedSave = false;
    message('workspace-message', 'Presentación y fechas aplicadas al borrador. Pulsa Guardar cambios para conservarlas.');
    return true;
  },
  onClose(focusId) { if (draft) renderSessions(); if (focusId) $(focusId)?.focus({ preventScroll: true }); }
});
const preparationItemUI = createPreparationItemUI({
  isBusy: () => busy, onStateChange: updateSaveState,
  makeResourceLink: (resource, code, label) => rowResourcesUI.link(resource, code, label, null, { ownDestination: true }),
});
const registryUI = createTaskRegistryUI({ isBusy: () => busy, setBusy, onStateChange: updateSaveState,
  isPreparationItemOpen: preparationItemUI.isOpen, itemEditor: preparationItemUI,
  beginRemoval: task => preparationUI.open(task.entry, { removeTaskId: task.officialTaskId }),
  makeResourceLink: (resource, code, label) => rowResourcesUI.link(resource, code, label),
  makeTaskNotesActions,
  openTaskNotes: (task, mode, position) => taskNotesUI.open(task, mode, false, position),
  getPreparationRecords: confirmedRecords,
  canOpen(task) {
    if (libraryIntegrity([...libraryRecords(), ...registryUI.records()]).some(issue => issue.code === 'DUPLICATE_TASK' && issue.moduleCode === task.entry.moduleCode && issue.taskId === (task.officialTaskId || task.registryTaskId))) {
      message('workspace-message', 'Esta tarea aparece en más de un documento. Revisa su conciliación antes de editarla.', 'warning'); return false;
    }
    if ($('editor').open || sessionEditorUI.isOpen() || resourcesUI.isOpen() || preparationUI.isOpen() || presentationUI.isOpen() || generalNotesUI.isOpen() || generalNotesUI.hasPending() || $('suggestions-dialog').open) {
      message('workspace-message', 'Cierra el editor abierto antes de editar otra tarea.', 'warning'); return false;
    }
    return true;
  },
  getActive: () => activeEntry && ({ path: activeEntry.path, sha: originalSha, savedDocument, draft, blocked: blockedSave }),
  unitStore(entry) {
    const candidate = documentStores.get(entry.path) ?? connection.forDocument(entry);
    documentStores.set(entry.path, candidate); return candidate;
  },
  onSaved(task, result, prepared) {
    taskNotesUI.acceptActivitySave(task, result);
    if (task.registryTaskId) return;
    if (task.entry.path === activeEntry?.path) {
      savedDocument = copy(result.document); originalSha = result.sha;
      draft = prepared.unitDraft; failedSave = false; lastConfirmedAt = confirmationTime();
      $('loaded-version').textContent = `Versión leída: ${originalSha.slice(0, 8)}`;
    } else {
      moduleDocuments.set(task.entry.path, { entry: task.entry, document: result.document });
      moduleLoadFailures = moduleLoadFailures.filter(entry => entry.path !== task.entry.path);
    }
  },
  onBlocked(task) {
    if (task.entry.path === activeEntry?.path) {
      blockedSave = true;
      message('workspace-message', 'Revisa la versión de esta unidad antes de guardar. Sus notas pendientes se conservan; puedes descargar el borrador.', 'warning');
    }
  },
  capturePosition(origin) {
    if (!origin?.focusId) return moduleViews.capturePosition();
    const position = { x: window.scrollX, y: window.scrollY };
    return origin.focusId.startsWith('task-band-')
      ? { ...position, bandControlId: origin.focusId, bandLeft: $('task-band').closest('.unit-bands').scrollLeft }
      : { ...position, sessionControlId: origin.focusId };
  },
  restorePosition: restoreTaskEditorPosition,
  onChange(content, kind) {
    const position = moduleViews.capturePosition();
    if (draft) renderSessions();
    moduleViews.restorePosition(position, false);
    if (content) message('workspace-message', content, kind);
  }
});
const taskNotesUI = createTaskNotesUI({
  isBusy: () => busy, setBusy, onStateChange: updateSaveState,
  canOpen(task) {
    if (!connection || libraryIntegrity([...libraryRecords(), ...registryUI.records()]).some(issue => issue.code === 'DUPLICATE_TASK' && issue.moduleCode === task.entry.moduleCode && issue.taskId === (task.officialTaskId || task.registryTaskId))) {
      message('workspace-message', 'Revisa la identidad de la tarea antes de editar sus notas.', 'warning'); return false;
    }
    if ($('editor').open || registryUI.isOpen() || sessionEditorUI.isOpen() || resourcesUI.isOpen() || presentationUI.isOpen() || generalNotesUI.isOpen() || generalNotesUI.hasPending() || $('suggestions-dialog').open || $('module-profile-dialog').open) {
      message('workspace-message', 'Cierra el otro editor antes de abrir las notas de la tarea.', 'warning'); return false;
    }
    return true;
  },
  verifyRead: (loaded, task) => preparationUI.taskNotesIssue(loaded, task),
  getActive: () => activeEntry && ({ path: activeEntry.path, sha: originalSha, savedDocument, draft, blocked: blockedSave }),
  unitStore(entry) { const candidate = documentStores.get(entry.path) ?? connection.forDocument(entry); documentStores.set(entry.path, candidate); return candidate; },
  onSaved(task, result, prepared) {
    preparationUI.acceptTaskNotes(task, result, prepared.baseDocument);
    if (task.registryTaskId) registryUI.acceptExternal(task, result);
    else if (task.entry.path === activeEntry?.path) {
      savedDocument = copy(result.document); originalSha = result.sha; draft = prepared.unitDraft;
      failedSave = false; lastConfirmedAt = confirmationTime();
      $('loaded-version').textContent = `Versión leída: ${originalSha.slice(0, 8)}`;
    } else {
      moduleDocuments.set(task.entry.path, { entry: task.entry, document: result.document });
      moduleLoadFailures = moduleLoadFailures.filter(entry => entry.path !== task.entry.path);
    }
  },
  onBlocked(task) {
    if (task.entry.path === activeEntry?.path) { blockedSave = true; message('workspace-message', 'Conserva las notas de la tarea y el borrador de Unidad. Revisa su versión antes de guardar.', 'warning'); }
  },
  capturePosition: () => moduleViews.capturePosition(), restorePosition: restoreTaskEditorPosition,
  onChange(content, kind) {
    const position = moduleViews.capturePosition(); if (draft) renderSessions(); moduleViews.restorePosition(position, false);
    if (content) message('workspace-message', content, kind);
  }
});
const suggestionsUI = createSuggestionsUI({
  isBusy: () => busy, setBusy, onStateChange: updateSaveState,
  isAcademicEditorOpen: () => $('editor').open || presentationUI.isOpen() || ((registryUI.isOpen() || taskNotesUI.isOpen()) || preparationUI.isOpen() || sessionEditorUI.isOpen() || resourcesUI.isOpen()) || generalNotesUI.isOpen(),
  onSaved({ message: content, url }) {
    message('workspace-message', content);
    const link = node('a', '', 'Ver registro privado en GitHub');
    link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer';
    $('workspace-message').append(document.createTextNode(' '), link);
  },
});
const generalNotesUI = createGeneralNotesUI({
  isBusy: () => busy, setBusy, onStateChange: updateSaveState, improvementIcon: () => noteIcon('improvements'),
  onMessage: (content, kind) => message('workspace-message', content, kind),
  otherEditorOpen: () => $('editor').open || presentationUI.isOpen() || ((registryUI.isOpen() || taskNotesUI.isOpen()) || preparationUI.isOpen() || sessionEditorUI.isOpen() || resourcesUI.isOpen()) || $('suggestions-dialog').open,
  getTarget(scope) {
    if (!connection) return null;
    if (scope === 'unit') return activeEntry && draft && selectedEntry()?.path === activeEntry.path ? { ...activeEntry, title: draft.unit.title } : null;
    const module = catalog?.modules.find(item => item.code === $('module-select').value);
    return module ? { moduleCode: module.code, title: module.name } : null;
  },
});
const moduleProfileUI = createModuleProfileUI({
  makeFollowupAction: (ra, target) => studentFollowupUI.button({ kind: 'ra', module: target.code, ref: ra.code, label: `RA${ra.code}` }),
  isBusy: () => busy, setBusy, getConnection: () => connection,
  getTarget: () => catalog?.modules.find(item => item.code === $('module-select').value),
  getRecords: () => libraryRecords(),
  otherEditorOpen: () => $('editor').open || presentationUI.isOpen() || ((registryUI.isOpen() || taskNotesUI.isOpen()) || preparationUI.isOpen() || sessionEditorUI.isOpen() || resourcesUI.isOpen()) || generalNotesUI.isOpen() || $('suggestions-dialog').open,
});
const studentFollowupUI = createStudentFollowupUI({
  isBusy: () => busy,
  getSelectedModule: () => draft?.module.code || $('module-select').value,
  getContext(moduleCode) { return { course: catalog?.courseId || startupCommon?.course?.id || '', group: startupCommon?.modules?.find(m => m.code === moduleCode)?.group || '' }; },
  getCurriculum() {
    const profiles = loadFollowupProfiles();
    return profiles ? profiles.then(() => followupCurriculum(followupProfiles)) : followupCurriculum(followupProfiles);
  },
  onCountsChange: updateFollowupAlerts,
});
const unitCurriculumUI = createUnitCurriculumUI({
  makeFollowupAction: (ra, target) => ra.code ? studentFollowupUI.button({ kind: 'ra', module: target.module.code, ref: ra.code, label: ra.label }) : null,
  isBusy: () => busy, getConnection: () => connection,
  getTarget() {
    const module = catalog?.modules.find(item => item.code === activeEntry?.moduleCode);
    return connection && module && draft && currentView === 'unit' ? { module, document: draft } : null;
  },
  otherEditorOpen: () => Boolean(document.querySelector('dialog[open]:not(#unit-curriculum-dialog)')),
  onStateChange: updateSaveState,
});
const preparationUI = createPreparationUI({
  makeTaskNotesActions, itemEditor: preparationItemUI, getPreparationRecords: confirmedRecords,
  getState: () => ({ catalog, records: libraryRecords(), activeEntry, draft, ready: moduleContextReady }),
  getActive: () => activeEntry && ({ path: activeEntry.path, sha: originalSha, savedDocument, draft, blocked: blockedSave }),
  unitStore(entry) { const candidate = documentStores.get(entry.path) ?? connection.forDocument(entry); documentStores.set(entry.path, candidate); return candidate; },
  isBusy: () => busy, setBusy, onStateChange: updateSaveState,
  canOpen: () => Boolean(connection) && !sessionEditorUI.isOpen() && !resourcesUI.isOpen() && !$('editor').open && !presentationUI.isOpen() && !(registryUI.isOpen() || taskNotesUI.isOpen()) && !generalNotesUI.isOpen() && !generalNotesUI.hasPending() && !$('suggestions-dialog').open && !$('module-profile-dialog').open,
  onMessage: (content, kind) => message('workspace-message', content, kind),
  onRetry: refreshPreparationContext,
  onOpenUnit: openPreparationUnit,
  additionIssue(entry) {
    if (registryUI.failures().includes(entry.moduleCode)) return 'Falta consultar el registro de tareas del módulo. Actualiza la preparación antes de añadir elementos.';
    const history = registryUI.records().find(record => record.entry.moduleCode === entry.moduleCode);
    return history?.document.tasks.some(task => task.unitCode === entry.unitCode) ? 'Esta UT tiene tareas en el registro histórico. Hay que conciliar su lista antes de añadir elementos oficiales.' : '';
  },
  removalIssue(entry, id) {
    if (!moduleContextReady || moduleLoadFailures.some(item => item.moduleCode === entry.moduleCode) || registryUI.failures().includes(entry.moduleCode)) return 'Falta consultar parte del módulo. Actualiza Preparación antes de eliminar elementos para comprobar sus vínculos.';
    const records = [...libraryRecords(), ...registryUI.records()].filter(record => record.entry.moduleCode === entry.moduleCode);
    if (records.some(record => record.entry.path !== entry.path && record.document.tasks?.some(task => task.id === id))) return 'Este elemento aparece en otro documento. Revisa su conciliación antes de eliminarlo.';
    return '';
  },
  onSaved(entry, result, prepared) {
    taskNotesUI.acceptActivitySave({ entry }, result);
    if (entry.path === activeEntry?.path) {
      savedDocument = copy(result.document); originalSha = result.sha; draft = prepared.unitDraft;
      failedSave = false; lastConfirmedAt = confirmationTime();
      $('loaded-version').textContent = `Versión leída: ${originalSha.slice(0, 8)}`;
    } else {
      moduleDocuments.set(entry.path, { entry, document: result.document });
      moduleLoadFailures = moduleLoadFailures.filter(item => item.path !== entry.path);
    }
    if (draft) renderSessions();
  },
  onBlocked(entry) {
    if (entry.path === activeEntry?.path) { blockedSave = true; message('workspace-message', 'Revisa la versión de esta unidad antes de guardar. Las notas y el borrador de preparación se conservan.', 'warning'); }
  },
});
const sessionEditorUI = createSessionEditorUI({
  getRecords: moduleRecords,
  isBusy: () => busy, setBusy, onStateChange: updateSaveState,
  canOpen: () => Boolean(connection && draft) && !$('editor').open && !presentationUI.isOpen() && !(registryUI.isOpen() || taskNotesUI.isOpen()) && !preparationUI.isOpen() && !generalNotesUI.isOpen() && !generalNotesUI.hasPending() && !$('suggestions-dialog').open && !$('module-profile-dialog').open,
  getActive: () => activeEntry && ({ path: activeEntry.path, sha: originalSha, savedDocument, draft, blocked: blockedSave }),
  unitStore(entry) { const candidate = documentStores.get(entry.path) ?? connection.forDocument(entry); documentStores.set(entry.path, candidate); return candidate; },
  onMessage: (content, kind) => message('workspace-message', content, kind),
  onSaved(entry, result, prepared) {
    savedDocument = copy(result.document); originalSha = result.sha; draft = prepared.unitDraft;
    failedSave = false; lastConfirmedAt = confirmationTime();
    $('loaded-version').textContent = `Versión leída: ${originalSha.slice(0, 8)}`;
    renderSessions();
    message('workspace-message', dirty() ? 'Textos de la sesión guardados. Las demás notas y cambios de Unidad siguen pendientes de guardar.' : 'Textos de la sesión guardados y confirmados en GitHub.');
  },
  onBlocked() { blockedSave = true; message('workspace-message', 'Conserva los textos de la sesión y las notas de Unidad. Revisa su versión antes de volver a guardar.', 'warning'); },
  onReturn(position) {
    if (position?.focusId) $(position.focusId)?.focus({ preventScroll: true });
    if (position) window.scrollTo({ left: position.x, top: position.y, behavior: 'instant' });
  },
});
function canOpenActivityResource(origin) {
  const fromActivity = Boolean(origin?.closest('#registry-dialog'));
  return (!registryUI.isOpen() || fromActivity)
    && (!preparationUI.isOpen() || preparationItemUI.isOpen() && fromActivity);
}
const resourcesUI = createResourcesUI({
  makeResourceLink: (resource, code, label) => rowResourcesUI.link(resource, code, label),
  onModuleResourcesChange: () => { if (draft) renderSessions(); },
  isBusy: () => busy, setBusy, onStateChange: updateSaveState, getConnection: () => connection,
  getState: () => ({ entry: activeEntry, document: draft }),
  getActive: () => activeEntry && ({ path: activeEntry.path, sha: originalSha, savedDocument, draft, blocked: blockedSave }),
  unitStore(entry) { const candidate = documentStores.get(entry.path) ?? connection.forDocument(entry); documentStores.set(entry.path,candidate); return candidate; },
  canOpen: origin => Boolean(connection && draft) && !$('editor').open && !presentationUI.isOpen() && !taskNotesUI.isOpen()
    && canOpenActivityResource(origin) && !sessionEditorUI.isOpen()
    && !generalNotesUI.isOpen() && !generalNotesUI.hasPending() && !$('suggestions-dialog').open && !$('module-profile-dialog').open,
  onMessage: (content,kind) => message('workspace-message',content,kind),
  onSaved(entry,result,prepared) {
    savedDocument = copy(result.document); originalSha = result.sha; draft = prepared.unitDraft;
    failedSave = false; lastConfirmedAt = confirmationTime();
    $('loaded-version').textContent = `Versión leída: ${originalSha.slice(0,8)} · Comprobada a las ${lastConfirmedAt}`;
    renderSessions();
  },
  onBlocked(entry) { if (entry.path === activeEntry?.path) { blockedSave = true; message('workspace-message','Conserva los recursos y las notas pendientes. Revisa la versión antes de guardar otra vez.','warning'); } },
});
const rowResourcesUI = createRowResourcesUI({
  getModuleResources: code => resourcesUI.moduleResources(code),
  isBusy: () => busy,
  canOpen: origin => Boolean(connection && draft)
    && !document.querySelector('dialog[open]:not(.row-resource-picker):not(#registry-dialog):not(#preparation-dialog)')
    && canOpenActivityResource(origin),
  openPrivate: (resource, origin) => resourcesUI.openPrivate(resource, origin),
});
$('unit-moodle-course').append(createResourceIcon('moodle'));
const replanningUI = createReplanningUI({
  isBusy: () => busy,
  getState: () => ({ document: draft, records: moduleRecords(), connection, catalog, complete: moduleContextReady && !moduleFailures().length && !teachingTimeline.errors.length }),
});
const weeklyUI = createWeeklyScheduleUI({
  getState: () => {
    const clock = madridClock();
    return { catalog, common: weeklyCommon, records: libraryRecords(),
      alertRecords: moduleContextReady && savedDocument ? [...moduleDocuments.values(), { entry: activeEntry, document: savedDocument }] : [],
      failures: [...moduleLoadFailures.map(entry => entry.path), ...(blockedSave && activeEntry ? [activeEntry.path] : [])],
      today: clock.date, nowMinute: clock.minute, commonError: weeklyCommonError, loading: weeklyLoading || !moduleContextReady };
  },
  isBusy: () => busy,
  onOpen: (path, sessionId) => openModuleSource(path, sessionId),
  onRefresh: () => refreshWeeklySchedule(true),
  onOpenPreparation: (entry, taskId) => preparationUI.open(entry, { taskId }),
});
const moduleViews = createModuleViews({
  makeTaskNotesActions,
  makeTaskLinkActions: task => rowResourcesUI.taskActions(task, (row, type) => registryUI.openLink(row, type)),
  makeFollowupMarker(record, unit) {
    return record ? studentFollowupUI.unitMarker(unitLabel(unit), followupAlerts(record.document)) : null;
  },
  onShift: (record, focus) => replanningUI.open(record.document, focus),
  planStatus: doc => replanningUI.statusNodes(doc),
  getState: () => ({ module: catalog?.modules.find(item => item.code === activeEntry?.moduleCode), records: moduleRecords(), savedDocument, allRecords: libraryRecords(), taskRecords: [...libraryRecords(), ...registryUI.records()], integrityIssues: libraryIntegrity([...libraryRecords(), ...registryUI.records()]), registryFailures: registryUI.failures(), catalog, failures: moduleFailures(), allFailures: moduleLoadFailures, errors: teachingTimeline.errors, ready: moduleContextReady, today: madridToday(), activePath: activeEntry?.path, busy, connection, view: currentView }),
  onOpen: (path, sessionId) => openModuleSource(path, sessionId),
  onEdit: task => registryUI.edit(task),
  onCorrected: correctTask, onPresented: presentTask, onRetry: retryExamContext,
  onPreparation: entry => preparationUI.open(entry),
});

sessionViewOptions.addEventListener('click', event => {
  const choice = event.target.closest('button')?.dataset.sessionView;
  if (busy || !draft || !choice || summaryView === (choice === 'summary')) return;
  summaryView = choice === 'summary';
  $('session-view-message').hidden = true;
  renderSessionRows();
  try { localStorage.setItem(sessionViewKey, summaryView ? 'summary' : 'classic'); } catch { /* In-memory only. */ }
});

for (const control of sessionHistoryControls) control.addEventListener('change', () => {
  showSessionHistory = control.checked;
  for (const checkbox of sessionHistoryControls) checkbox.checked = showSessionHistory;
  try { localStorage.setItem(sessionHistoryKey, String(showSessionHistory)); } catch { /* Keep the current choice in memory. */ }
  if (draft) renderSessions();
});

$('resume-task-notes').addEventListener('click', () => {
  const task = taskNotesUI.current(); if (!task || busy) return;
  document.querySelector('.connection-menu')?.removeAttribute('open'); taskNotesUI.open(task);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && draft) { refreshTemporalIndicators(); renderSessionBand(); moduleViews.render(); weeklyUI.updatePreparationAlerts(); if (currentView === 'schedule') weeklyUI.render(); } });
const meetingsUI = createMeetingWorkspace({
  getCatalog:()=>catalog,getReader:()=>meetingReader,getCommon:()=>startupCommon,
  loadCommon:async()=>{startupCommon=(await connection.loadCommon(catalog)).document;return startupCommon;},
  isBusy:()=>busy,setBusy,onStateChange:updateSaveState,
  onLocation:syncMeetingSelection,onRemember:rememberContext,
  onShow:()=>{setWorkspaceView('meeting');$('workspace').hidden=false;},
  onWarning:warnNavigation,
  onWorkRender:state=>{ meetingWorkUI.render($('meeting-work-panel'),state); if(state.loaded) meetingTaskListUI.accept(state.loaded); },
});
const meetingWorkUI = createMeetingWorkUI({
  getState:()=>({catalog,reader:meetingReader,...meetingsUI.state()}), isBusy:()=>busy,setBusy,onStateChange:updateSaveState,
  onSaved:result=>{if(!meetingsUI.acceptExternal(result))throw Error('Las notas pendientes requieren revisión. El guardado independiente se ha confirmado; conserva ambos borradores.');meetingTaskListUI.accept(result);},
  onWarning:warnNavigation, onSavedMessage:content=>message('navigation-message',content),
});
const meetingTaskListUI = createMeetingTaskListUI({
  getCatalog:()=>catalog,getReader:()=>meetingReader,isBusy:()=>busy,setBusy,onStateChange:updateSaveState,
  openTask:(id,anchor)=>meetingWorkUI.openTask(id,anchor),
  onLoaded:result=>meetingsUI.acceptExternal(result),
});
function renderTaskSource(load=false){
  const administrative=$('tasks-source').value==='meetings';
  $('academic-task-panel').hidden=administrative;$('meeting-task-panel').hidden=!administrative;
  if(administrative){meetingTaskListUI.render($('meeting-task-panel'));if(load&&connection)void meetingTaskListUI.load();}
}
$('tasks-source').addEventListener('change',()=>{if(!busy&&!meetingWorkOpen())renderTaskSource(true);});
setInterval(() => {
  if (!draft) return;
  refreshTemporalIndicators();
  weeklyUI.updatePreparationAlerts();
  if ($('session-band').dataset.today !== madridToday()) { renderSessionBand(); moduleViews.render(); if (currentView === 'schedule') weeklyUI.render(); }
}, 60000);
updateSaveState();

// Keep scroll targets below the real toolbar height, including its mobile rows.
const appHeader = document.querySelector('.app-header');
const updateHeaderHeight = () => document.documentElement.style.setProperty('--app-header-height', `${Math.ceil(appHeader.getBoundingClientRect().height)}px`);
if (globalThis.ResizeObserver) new ResizeObserver(updateHeaderHeight).observe(appHeader);
window.addEventListener('resize', updateHeaderHeight);
updateHeaderHeight();
