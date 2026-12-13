import { sessionDisplayLabel, sessionPlanningLabel } from './replanning.mjs?v=20261109-common-preparation';
import { unitLabel } from './unit-tools.mjs?v=20261208-mo-progress';
import { weekdayOverview, moduleTasks, filterTasks } from './module-views.mjs?v=20261213-exam-moodle';
import { dayLetters, dayNames, commonCoursePath } from './common-course.mjs?v=20261109-common-preparation';
import { renderCommonCourse } from './common-course-ui.mjs?v=20261109-common-preparation';
import { eventTypes } from './teaching.mjs?v=20261109-common-preparation';
import { taskStates } from './task-cycle.mjs?v=20261208-mo-progress';
import { hasTaskPlan, taskHeading } from './task-plan.mjs?v=20261109-common-preparation';
import { preparationBadge } from './preparation-ui.mjs?v=20261213-exam-moodle';
import { createCoursePlanView } from './course-plan-ui.mjs?v=20261208-mo-progress';

const $ = id => document.getElementById(id);
const moduleSections = ['sessions', 'course-plan', 'timetable', 'calendar', 'evaluations'];
function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function option(value, text) { const item = el('option', '', text); item.value = value; return item; }
function fillSelect(select, choices, previous) {
  select.replaceChildren(...choices.map(([value, text]) => option(value, text)));
  if (choices.some(([value]) => value === previous)) select.value = previous;
}
function shortDate(date) { return date ? `${date.slice(8)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : '—'; }
const examDateFormat = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' });
function plannedExamDateLabel(date) {
  if (!date) return el('span', 'task-exam-date', 'Sin fecha prevista');
  const label = el('time', 'task-exam-date', `Examen · ${examDateFormat.format(new Date(`${date}T12:00:00Z`))}`);
  label.dateTime = date;
  label.title = `Fecha prevista del examen: ${shortDate(date)}`;
  return label;
}
function monthName(month) {
  return new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(month + '-15T12:00:00Z'));
}

export function createModuleViews({ getState, onOpen, onEdit, onCorrected, onPresented, onRetry, onPreparation, planStatus, onShift, makeTaskNotesActions = () => null, makeTaskLinkActions = () => null, makeFollowupMarker = () => null }) {
  let filterModule = '';
  let section = 'sessions', common = null, commonError = '', commonLoading = false, commonAttempted = false;
  let commonConnection = null, commonKey = '', generation = 0;
  let overviewDays = [];
  const coursePlan = createCoursePlanView({
    root: $('module-course-plan'), onOpen,
    onCancellation: (document, date) => onShift?.({ document }, { sourceDate: date }),
    onRefreshCommon: () => readCommon(),
  });

  function resizeOverview() {
    const grid = $('module-grid'), header = grid.querySelector('.overview-weekdays');
    if (!header || !overviewDays.length) return;
    const width = header.getBoundingClientRect().width;
    if (!width) return;
    const minimum = 64;
    const cycles = Math.max(1, Math.min(10, Math.floor(width / (minimum * overviewDays.length))));
    grid.dataset.cycles = String(cycles);
    header.replaceChildren();
    for (let i = 0; i < cycles; i++) for (const day of overviewDays) {
      const label = el('span', '', dayLetters[day]); label.title = dayNames[day]; header.append(label);
    }
  }
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resizeOverview) : null;
  observer?.observe($('module-grid'));

  async function readCommon() {
    const state = getState();
    if (!state.connection || commonLoading) return;
    commonAttempted = true; commonLoading = true; common = null; commonError = '';
    const request = ++generation, connection = state.connection;
    render();
    try {
      const result = await connection.loadCommon(state.catalog);
      if (request !== generation || getState().connection !== connection) return;
      common = result.document;
    } catch {
      if (request !== generation) return;
      commonError = 'No se han podido leer los datos comunes. Comprueba el acceso y pulsa Actualizar consulta. Las sesiones y notas se conservan.';
    } finally {
      if (request === generation) { commonLoading = false; render(); }
    }
  }

  function renderCommonSection(module, busy) {
    for (const name of moduleSections) {
      $('module-tab-' + name).setAttribute('aria-pressed', String(section === name));
      $('module-tab-' + name).disabled = busy;
    }
    $('module-sessions-panel').hidden = section !== 'sessions';
    $('module-course-plan').hidden = section !== 'course-plan';
    $('module-common-panel').hidden = section === 'sessions' || section === 'course-plan';
    $('common-scope').hidden = section === 'calendar';
    $('common-scope').disabled = busy;
    $('common-refresh').disabled = busy || commonLoading;
    $('common-message').textContent = commonLoading ? 'Leyendo los datos comunes…' : commonError;
    $('common-message').className = `message${commonError ? ' error' : ''}`;
    $('common-message').hidden = !commonLoading && !commonError;
    if (!$('module-common-panel').hidden) renderCommonCourse($('common-content'), common, section, module.code, $('common-scope').value === 'all');
  }

  function renderOverview(module, records, today, activePath) {
    const state = getState(), previous = $('overview-month').value;
    const showSessionHistory = $('module-show-session-history').checked;
    const model = weekdayOverview(module, records, common, previous, { complete: state.ready && !state.failures?.length && !state.errors?.length, showSessionHistory });
    $('overview-history-legend').hidden = !showSessionHistory;
    const months = [...new Set([...model.months, ...(previous ? [previous] : [])])].sort();
    fillSelect($('overview-month'), [['', 'Todas las fechas'], ...months.map(month => [month, monthName(month)])], previous);
    const grid = $('module-grid'); grid.replaceChildren();
    grid.dataset.days = String(model.days.length || 1); overviewDays = model.days;
    const header = el('div', 'overview-row overview-head');
    header.append(el('span', 'overview-label', 'UT'), el('div', 'overview-weekdays'));
    grid.append(header);
    for (const row of model.rows) {
      const tr = el('div', 'overview-row'), label = el('div', 'overview-label');
      tr.dataset.unitId = row.unit.id;
      const title = el('button', 'unit-link', unitLabel(row.unit));
      title.type = 'button'; title.title = title.textContent;
      title.addEventListener('click', () => onOpen(row.unit.path));
      const heading = el('div', 'overview-unit-heading');
      heading.append(title);
      const marker = makeFollowupMarker(row.record, row.unit);
      if (marker) heading.append(marker);
      label.append(heading);
      if (row.record) {
        const status = el('span', 'overview-unit-status');
        status.append(preparationBadge(row.record.document, () => onPreparation(row.record.entry), state.allRecords ?? records));
        if (planStatus) {
          const signals = planStatus(row.record.document);
          const icon = signals.querySelector('.plan-summary');
          if (icon) icon.textContent = '↪';
          if (signals.children.length) status.append(signals);
        }
        label.append(status);
      }
      if (row.unit.path === activePath) label.append(el('span', 'overview-active', 'Abierta'));
      if (!row.record) label.append(el('span', 'overview-unavailable', 'Sin datos · reintenta Actualizar'));
      if (row.shiftIssue) label.append(el('span', 'overview-shift-note', row.shiftIssue));
      tr.append(label);
      const content = el('div', 'overview-content'), strip = el('div', 'overview-strip');
      let previousMonth = '', previousYear = '';
      function ghostCell(cell) {
        const grouped = cell.kind === 'trace-group', td = el('div', grouped ? 'overview-shift-group' : 'overview-slot');
        const button = el('button', 'overview-shift-gap'); button.type = 'button'; button.dataset.originalDate = cell.date;
        const names = cell.shifts.map(m => sessionDisplayLabel(row.record.document, m.before, records));
        button.append(el('span', 'overview-ghost-label', grouped ? `${cell.dates.length} posiciones anteriores · ver traza` : names.length ? `Antes ${names.join(', ')}` : 'Hueco'));
        button.append(el('span', 'overview-cell-date', grouped ? `${shortDate(cell.date)}–${shortDate(cell.through)}` : `${dayLetters[cell.weekday]} ${Number(cell.date.slice(8))}/${cell.date.slice(5, 7)}`));
        const moves = cell.shifts.map(m => `${sessionDisplayLabel(row.record.document, m.before, records)}: ${shortDate(m.before.date)} → ${shortDate(m.after.date)}`).join('; ');
        button.title = `${grouped ? 'Tramo histórico agrupado' : 'Posición anterior al último ajuste aprobado'} · ${moves || 'Separación de calendario por el desplazamiento'} · ${cell.change.reason} · No indica margen disponible`;
        button.setAttribute('aria-label', button.title); button.setAttribute('aria-haspopup', 'dialog');
        button.addEventListener('click', () => onShift?.(row.record, { sourceDate: cell.date, changeId: cell.change.id }));
        td.append(button); return td;
      }
      function sessionCell(cell) {
        const td = el('div', `overview-slot${cell.date === today ? ' is-today' : ''}`);
        const month = cell.date.slice(0, 7), year = cell.date.slice(0, 4);
        const monthText = month !== previousMonth ? ' ' + new Intl.DateTimeFormat('es-ES', { month: 'short', timeZone: 'UTC' }).format(new Date(cell.date + 'T12:00:00Z')).replace('.', '') : '';
        const yearText = previousYear && year !== previousYear ? ' ' + year.slice(2) : '';
        const dateText = `${dayLetters[cell.weekday]} ${Number(cell.date.slice(8))}${monthText}${yearText}`;
        previousMonth = month; previousYear = year;
        for (const session of cell.sessions) {
          const types = eventTypes(session, row.record.document);
          const button = el('button', `overview-session band-day${types.includes('task') ? ' has-task' : ''}${types.includes('exam') ? ' has-exam' : ''}${['Cancelada', 'Reprogramada'].includes(session.state) ? ' excluded-session' : ''}${session.date < today ? ' elapsed-session' : ''}`);
          button.type = 'button'; button.dataset.sessionId = session.id; button.dataset.weekday = String(cell.weekday);
          const displayLabel = sessionDisplayLabel(row.record.document, session, records);
          button.append(el('strong', 'overview-number', displayLabel));
          button.append(el('span', 'overview-cell-date', dateText));
          const shift = cell.shifts?.find(m => m.after.id === session.id);
          const description = `${row.unit.code} · ${displayLabel} · ${shortDate(session.date)} · ${session.activities[0].start} · ${session.activities[0].title}${types.length ? ' · ' + types.map(type => type === 'task' ? 'Tarea' : 'Examen').join(' y ') : ''}${session.state ? ' · ' + sessionPlanningLabel(row.record.document, session, records) : ''}${shift ? ' · Antes: ' + shortDate(shift.before.date) : ''}`;
          button.title = description; button.setAttribute('aria-label', description);
          button.addEventListener('click', () => onOpen(row.unit.path, session.id)); td.append(button);
        }
        return td;
      }
      row.slots.forEach(cell => {
        if (cell) strip.append(cell.kind === 'trace-gap' || cell.kind === 'trace-group' ? ghostCell(cell) : sessionCell(cell));
        else { const empty = el('span', 'overview-gap'); empty.setAttribute('aria-hidden', 'true'); strip.append(empty); }
      });
      content.append(strip);
      if (row.exceptions.length) {
        const exceptions = el('div', 'overview-exceptions'); exceptions.append(el('span', 'scope-note', 'Otros días registrados'));
        row.exceptions.forEach(cell => exceptions.append(cell.kind === 'trace-gap' ? ghostCell(cell) : sessionCell(cell))); content.append(exceptions);
      }
      tr.append(content); grid.append(tr);
    }
    $('overview-empty').hidden = model.dates.length > 0;
    if (grid.querySelector('.overview-shift-gap')) $('module-scope').textContent += ' Punteado gris: posiciones anteriores al último ajuste; no es margen disponible.';
    resizeOverview();
  }

  function capturePosition() {
    const rows = [...$('tasks-list').querySelectorAll('[data-task-key]')];
    const anchor = rows.find(row => row.getBoundingClientRect().bottom > 0);
    const focused = document.activeElement;
    return { x: window.scrollX, y: window.scrollY, anchor: anchor?.dataset.taskKey, top: anchor?.getBoundingClientRect().top,
      focusKey: focused?.closest('[data-task-key]')?.dataset.taskKey, action: focused?.dataset.taskAction };
  }
  function restorePosition(position, focus = true) {
    if (!position) return;
    const rows = [...$('tasks-list').querySelectorAll('[data-task-key]')];
    const anchor = rows.find(row => row.dataset.taskKey === position.anchor);
    if (focus && position.focusKey) {
      const row = rows.find(row => row.dataset.taskKey === position.focusKey);
      const control = [...(row?.querySelectorAll('[data-task-action]') ?? [])].find(control => control.dataset.taskAction === position.action);
      (control ?? $('tasks-status')).focus({ preventScroll: true });
    }
    window.scrollTo({ left: position.x, top: anchor ? window.scrollY + anchor.getBoundingClientRect().top - position.top : position.y, behavior: 'instant' });
  }

  function render() {
    const { module, records, allRecords, taskRecords, registryFailures, integrityIssues = [], catalog, failures, allFailures, errors, ready, today, activePath, busy } = getState();
    if (!module) return;
    const state = getState();
    const key = `${commonCoursePath(catalog)}:${catalog.presentation?.source?.sha256 || ''}`;
    if (commonConnection !== state.connection || commonKey !== key) {
      generation++; common = null; commonError = ''; commonLoading = false; commonAttempted = false;
      commonConnection = state.connection; commonKey = key;
    }
    if (state.view === 'module' && state.connection && !commonAttempted) void readCommon();
    if (filterModule !== module.code) {
      $('overview-month').value = '';
      filterModule = module.code;
    }
    const missing = (failures.length ? ` No se han podido leer: ${failures.join(', ')}.` : '')
      + (errors?.length ? ' Hay fechas o estados incompatibles en sesiones compartidas: revisa la planificación.' : '');
    const scope = `${module.code} · ${records.length}/${module.units.length} UT.${missing}${!ready ? ' Cargando otras unidades…' : ''}${commonError ? ' Horario común sin leer: alineación según los días registrados.' : ''}`;
    $('module-scope').textContent = scope;
    const total = catalog.modules.reduce((count, item) => count + item.units.length, 0);
    const historical = taskRecords.filter(record => record.registry).reduce((count, record) => count + record.document.tasks.length, 0);
    $('tasks-scope').textContent = `${allRecords.length}/${total} UT leídas · ${historical} tareas/exámenes históricos sin sesiones importadas.${!ready ? ' Cargando…' : ''}${allFailures.length ? ` Lista incompleta: no se han podido leer ${allFailures.map(entry => entry.moduleCode + ' · ' + entry.unitCode).join(', ')}.` : ''}`;
    renderOverview(module, records, today, activePath);
    renderCommonSection(module, busy);
    if (state.view === 'module' && section === 'course-plan') {
      const savedRecords = records.map(record => record.entry.path === activePath && state.savedDocument ? { ...record, document: state.savedDocument } : record);
      coursePlan.render({ ...state, records: savedRecords, common, commonError });
    } else coursePlan.leave();

    fillSelect($('tasks-module'), [['', 'Todos'], ...catalog.modules.map(item => [item.code, item.code])], $('tasks-module').value);
    const tasks = moduleTasks(taskRecords, undefined, today);
    const unitMap = new Map(catalog.modules.flatMap(item => item.units.map(unit => [`${item.code}:${unit.code}`, `${item.code} · ${unit.code}`])));
    tasks.forEach(task => unitMap.set(`${task.entry.moduleCode}:${task.entry.unitCode}`, `${task.entry.moduleCode} · ${task.entry.unitCode}`));
    const units = [...unitMap].filter(([key]) => !$('tasks-module').value || key.startsWith($('tasks-module').value + ':'));
    fillSelect($('tasks-unit'), [['', 'Todas'], ...units], $('tasks-unit').value);
    if (registryFailures.length) $('tasks-scope').textContent += ` No se han podido leer las tareas históricas de ${registryFailures.join(', ')}.`;
    if (integrityIssues.length) $('tasks-scope').textContent += ` ${integrityIssues.length} incidencias de identidad o referencias: requieren revisar la conciliación.`;
    const visible = filterTasks(tasks, { moduleCode: $('tasks-module').value, unitPath: $('tasks-unit').value, status: $('tasks-status').value });
    $('tasks-count').textContent = `${visible.length}/${tasks.length}`;
    $('tasks-count').setAttribute('aria-label', `${visible.length} de ${tasks.length} tareas`);
    const drafts = allRecords.filter(record => hasTaskPlan(record.document) && record.document.unit.preparation !== 'ready' && record.document.schemaVersion !== 3);
    if (drafts.length) $('tasks-scope').textContent += ` ${drafts.length} UT sin preparación confirmada: sus nuevas tareas aparecerán al darlas por preparadas en el proyecto; se conserva el seguimiento previo.`;
    const due = tasks.filter(task => task.status === 'to-correct').length;
    $('view-tasks').textContent = `Ta · ${due}${allFailures.length || registryFailures.length ? ' !' : ''}`;
    $('view-tasks').setAttribute('aria-label', `Tareas de todos los módulos${due ? ` · ${due} por corregir` : ''}${allFailures.length || registryFailures.length ? ' · Lista incompleta' : ''}`);
    const list = $('tasks-list'); list.replaceChildren();
    for (const task of visible) {
      const overdue = task.status === 'to-correct';
      const heading = taskHeading(task.entry.moduleCode, task.code, task.title);
      const isExam = task.type === 'exam';
      const date = isExam ? `Fecha prevista: ${shortDate(task.plannedExamDate)}` : shortDate(task.date);
      const row = el('article', `task-row task-compact${isExam ? ' is-exam' : ''}${task.corrected ? ' is-corrected' : overdue ? ' is-overdue' : task.presented ? ' is-presented' : ''}`); row.setAttribute('aria-label', heading);
      row.title = `${isExam ? 'Examen' : 'Tarea'} · ${taskStates[task.status]} · ${task.entry.moduleCode} · ${task.entry.unitCode}${task.registryTaskId ? ' · Registro histórico sin sesiones importadas' : task.unassigned ? ' · Sin sesión asignada' : ' · Sesión ' + task.number} · ${date} · Entrega: ${shortDate(task.dueOn)}${task.state ? ' · ' + task.state : ''}`;
      row.dataset.taskKey = task.key;
      const title = el('div', 'task-name');
      const source = el('span', 'task-source', `${task.entry.moduleCode} · ${task.code || 'Sin código'} ·`);
      source.title = task.code ? `Módulo ${task.entry.moduleCode} · ${task.type === 'exam' ? 'Examen' : 'Tarea'} ${task.code}` : 'Equivalencia y código oficial pendientes de confirmar; se conserva el título anterior.';
      const name = el('strong', '', task.title); name.title = task.title;
      title.append(source, name, el('span', 'visually-hidden', taskStates[task.status]));
      if (isExam) title.append(plannedExamDateLabel(task.plannedExamDate));
      const taskLinks = makeTaskLinkActions(task);
      if (taskLinks) title.append(taskLinks);
      if (task.unassigned) { const missing = el('span', 'task-missing-dates', '◷'); missing.title = 'Sin sesión de presentación asignada'; missing.setAttribute('aria-label', missing.title); title.append(missing); }
      if (task.missingDates) { const missing = el('span', 'task-missing-dates', '!'); missing.title = 'Tarea presentada con fechas pendientes de completar'; missing.setAttribute('aria-label', missing.title); title.append(missing); }
      row.append(title);
      for (const [letter, selected, date, label, action] of [
        ['P', task.presented, task.presentedOn, 'Presentada', onPresented],
        ['C', task.corrected, task.correctBy, 'Corregida', onCorrected]
      ]) {
        const control = el('div', 'task-inline-control');
        const confirmation = el('label', 'task-toggle'); const checkbox = el('input'); checkbox.type = 'checkbox'; checkbox.checked = selected;
        checkbox.setAttribute('aria-label', `${label}: ${task.entry.moduleCode} · ${task.entry.unitCode} · ${task.title}`);
        confirmation.title = `${label} · ${taskStates[task.status]}`;
        checkbox.dataset.taskAction = letter;
        checkbox.addEventListener('change', () => { const checked = checkbox.checked; checkbox.checked = selected; action(task, checked); });
        const symbol = el('span', '', letter); symbol.setAttribute('aria-hidden', 'true'); confirmation.append(checkbox, symbol);
        const value = el('time', 'task-inline-date', date ? `${date.slice(8)}/${date.slice(5, 7)}` : '—'); if (date) value.dateTime = date;
        value.title = `${letter === 'P' ? 'Fecha de presentación' : 'Fecha de aviso de corrección'}: ${shortDate(date)}`;
        value.setAttribute('aria-label', value.title); control.append(confirmation, value); row.append(control);
      }
      const edit = el('button', 'button button-small task-edit', '✎'); edit.type = 'button';
      edit.title = isExam ? 'Editar examen' : 'Editar tarea';
      edit.setAttribute('aria-label', `${edit.title} de ${task.entry.moduleCode} · ${task.entry.unitCode}${task.number === null ? '' : ', sesión ' + task.number}: ${task.title}`);
      edit.dataset.taskAction = 'edit';
      edit.addEventListener('click', () => onEdit(task));
      const actions = el('div', 'task-row-actions'), notes = makeTaskNotesActions(task);
      if (notes) actions.append(notes); actions.append(edit); row.append(actions); list.append(row);
    }
    if (!visible.length) list.append(el('p', 'empty-sessions', tasks.length ? 'No hay tareas con estos filtros.' : 'No hay tareas disponibles en los documentos leídos. Las nuevas aparecerán al cerrar su UT en el proyecto.'));
    if (busy) for (const root of [$('module-view'), $('tasks-view')]) root.querySelectorAll('button,select,input').forEach(element => { element.disabled = true; });
  }

  ['overview-month', 'common-scope', 'tasks-module', 'tasks-unit', 'tasks-status'].forEach(id => $(id).addEventListener('change', render));
  for (const name of moduleSections) $('module-tab-' + name).addEventListener('click', () => { section = name; render(); });
  $('common-refresh').addEventListener('click', readCommon);
  $('retry-tasks').addEventListener('click', onRetry);
  return { render, capturePosition, restorePosition, enterTasks(moduleCode, unitCode = '') {
    render();
    $('tasks-module').value = moduleCode;
    $('tasks-unit').value = '';
    render();
    $('tasks-unit').value = unitCode ? `${moduleCode}:${unitCode}` : '';
    render();
  }, clear() {
    generation++; common = null; commonError = ''; commonLoading = false; commonAttempted = false; commonConnection = null; commonKey = ''; section = 'sessions';
    coursePlan.clear();
    $('common-content').replaceChildren(); $('common-message').textContent = ''; $('common-message').hidden = true;
    $('common-scope').value = 'module';
    filterModule = ''; $('module-grid').replaceChildren(); $('tasks-list').replaceChildren();
    for (const id of ['module-scope', 'tasks-scope', 'tasks-count']) $(id).textContent = '';
    for (const id of ['overview-month', 'tasks-module', 'tasks-unit']) $(id).replaceChildren();
    $('tasks-status').value = 'all';
    $('view-tasks').textContent = 'Ta · 0'; $('view-tasks').setAttribute('aria-label', 'Tareas de todos los módulos');
  } };
}
