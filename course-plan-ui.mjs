import { buildCoursePlan, compactClosure, coursePlanReference } from './course-plan.mjs?v=20261208-mo-progress';
import { unitLabel } from './unit-tools.mjs?v=20261208-mo-progress';

const el = (tag, className = '', value) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
};
const fullDate = new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeZone: 'UTC' });
const displayDate = date => fullDate.format(new Date(date + 'T12:00:00Z'));
const axisDate = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const displayAxisDate = date => axisDate.format(new Date(date + 'T12:00:00Z'));
const periodsFormat = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const rangeLabel = (label, start, end) => start === end
  ? `${label} · ${displayDate(start)}`
  : `${label} · ${displayDate(start)} – ${displayDate(end)}`;
const signed = value => value === null ? '—' : value < 0 ? `−${-value}` : value > 0 ? `+${value}` : '0';

function positioned(parent, model, className, { start, end = start }, label) {
  const item = el('span', className);
  item.style.left = `${100 * start / model.length}%`;
  if (end > start) item.style.width = `${100 * (end - start) / model.length}%`;
  if (label) item.title = label;
  item.setAttribute('aria-hidden', 'true');
  parent.append(item);
  return item;
}

function addScale(track, model) {
  for (const range of model.weekends) positioned(track, model, 'course-plan-weekend', range);
  for (const range of model.holidays) positioned(track, model, 'course-plan-holiday', range, range.title);
  for (const month of model.months.slice(1)) positioned(track, model, 'course-plan-month-line', month);
  if (model.today) positioned(track, model, 'course-plan-today-line', { start: model.point(model.today) }, displayDate(model.today));
  if (model.limit && model.limit >= model.start && model.limit <= model.courseEnd) {
    positioned(track, model, 'course-plan-limit-line', { start: model.point(model.limit) }, displayDate(model.limit));
  }
}

function addMarker(track, model, date, style, text, label, action) {
  const mark = el(action ? 'button' : 'span', `course-plan-mark ${style}`, text);
  mark.style.left = `${100 * model.point(date) / model.length}%`;
  mark.title = label;
  if (action) {
    mark.type = 'button';
    mark.setAttribute('aria-label', label);
    mark.setAttribute('aria-haspopup', 'dialog');
    mark.addEventListener('click', action);
  } else mark.setAttribute('aria-hidden', 'true');
  track.append(mark);
}

function paintRow(track, model, row, onCancellation) {
  const { before, plan } = row;
  const rowDescription = el('span', 'course-plan-sr-only');
  const referenceType = before?.provisional ? 'Referencia provisional' : before?.kind === 'reconstructed' ? 'Referencia reconstruida' : 'Referencia';
  const pendingType = row.reserve ? 'Reserva lectiva' : plan?.provisional ? 'Previsión provisional' : 'Plan pendiente';
  const segmentLabel = segment => rangeLabel(segment.status === 'delivered' ? 'Impartido' : pendingType, segment.from, segment.through);
  rowDescription.textContent = [
    before?.start && rangeLabel(referenceType, before.start, before.end),
    ...row.segments.map(segmentLabel),
    row.cancelled.length && `Cancelaciones · ${row.cancelled.map(item => displayDate(item.date)).join(', ')}`,
  ].filter(Boolean).join('. ') || 'Sin fechas registradas';
  track.append(rowDescription);
  const baselineSpan = before?.start && model.area(before.start, before.end);
  if (baselineSpan) {
    positioned(track, model, `course-plan-reference${before.provisional || before.partial ? ' is-provisional' : ''}`,
      baselineSpan, rangeLabel(referenceType, before.start, before.end));
  }
  for (const segment of row.segments) {
    const fill = segment.status === 'delivered' ? 'course-plan-delivered' : 'course-plan-pending';
    positioned(track, model, `course-plan-current ${fill}${plan.provisional ? ' is-provisional' : ''}${row.reserve ? ' is-reserve' : ''}`,
      segment, segmentLabel(segment));
  }
  const onScale = date => date && date >= model.start && date <= model.courseEnd;
  const lastDelivered = row.segments.findLast(segment => segment.status === 'delivered')?.through;
  if (!row.reserve && row.comparable && before.end !== plan.end && onScale(before.end) && onScale(plan.end)) {
    positioned(track, model, `course-plan-close-change${plan.end < before.end ? ' is-earlier' : ''}`,
      { start: model.point(before.end < plan.end ? before.end : plan.end), end: model.point(before.end < plan.end ? plan.end : before.end) });
    addMarker(track, model, before.end, 'course-plan-before-end', '', `Cierre de referencia · ${displayDate(before.end)}`);
  }
  if (!row.reserve && onScale(plan?.end) && !plan.provisional && !plan.endUnconfirmed) {
    addMarker(track, model, plan.end, `course-plan-current-end${row.closed ? ' is-closed' : ''}`,
      '', `Cierre ${row.closed ? 'real' : 'previsto'} · ${displayDate(plan.end)}`);
  }
  if (!row.closed && onScale(lastDelivered)) {
    addMarker(track, model, lastDelivered, 'course-plan-current-end is-delivered', '', `Última clase impartida · ${displayDate(lastDelivered)}`);
  }
  for (const session of row.added) {
    addMarker(track, model, session.date, 'course-plan-added', '+', `Sesión añadida · ${displayDate(session.date)}`);
  }
  for (const session of row.removed) {
    addMarker(track, model, session.date, 'course-plan-removed', '−', `Sesión retirada · ${displayDate(session.date)}`);
  }
  const groups = [];
  for (const item of row.cancelled) {
    const position = model.point(item.date), last = groups.at(-1);
    positioned(track, model, 'course-plan-cancel-tick', { start: position });
    if (last && position - model.point(last.at(-1).date) <= 11) last.push(item);
    else groups.push([item]);
  }
  for (const group of groups) {
    const date = group[Math.floor((group.length - 1) / 2)].date;
    const many = group.length > 1;
    const label = `${many ? 'Clases canceladas' : 'Clase cancelada'} · ${row.unit.code} · ${group.map(item => displayDate(item.date)).join(' · ')}`;
    addMarker(track, model, date, 'course-plan-cancelled', many ? `${group.length} canceladas` : compactClosure(null, date),
      label, () => onCancellation(row.document, date));
  }
}

function valueCell(value, description, colors = {}) {
  const tone = value > 0 ? colors.plus : value < 0 ? colors.minus : null;
  const cell = el('td', tone ? `course-plan-value ${tone}` : 'course-plan-value');
  cell.append(el('span', 'course-plan-sr-only', description));
  const visible = el('span', '', signed(value));
  visible.setAttribute('aria-hidden', 'true');
  cell.title = description; cell.append(visible);
  return cell;
}

function closureCell(row) {
  const { before, plan } = row;
  const cell = el('td', `course-plan-closure${row.closed ? ' is-closed' : ''}`);
  const start = before?.end && !before.endUnconfirmed ? before.end : null, end = plan?.end && !plan.endUnconfirmed ? plan.end : null;
  const endType = row.closed ? 'Cierre real' : plan?.provisional ? 'Previsión provisional' : 'Cierre previsto';
  const details = [
    start && `Referencia${before.provisional ? ' provisional' : ''} · ${displayDate(start)}`,
    end && `${endType} · ${displayDate(end)}`,
  ].filter(Boolean).join('. ') || 'Cierre por determinar';
  cell.title = details;
  cell.append(el('span', 'course-plan-sr-only', details));
  const closure = start && !end ? `${compactClosure(start, null)} → —` : compactClosure(start, end);
  const value = el('span', '', row.reserve ? '—' : closure);
  value.setAttribute('aria-hidden', 'true'); cell.append(value);
  return cell;
}

function timelineTable(model, onOpen, onCancellation) {
  const table = el('table', 'course-plan-table');
  table.setAttribute('aria-label', 'Calendario del curso. Desfase en días de clase y carga en sesiones.');
  const head = el('thead'), heading = el('tr');
  const th = (label, className = '') => { const item = el('th', className, label); item.scope = 'col'; return item; };
  const axis = th('', 'course-plan-axis');
  const timeline = el('div', 'course-plan-track');
  timeline.append(el('span', 'course-plan-sr-only', rangeLabel('Fechas del curso', model.start, model.courseEnd)));
  model.months.forEach((month, i) => {
    const label = positioned(timeline, model, 'course-plan-month',
      { start: month.start, end: model.months[i + 1]?.start ?? model.length });
    label.textContent = month.label;
  });
  if (model.today) {
    positioned(timeline, model, 'course-plan-axis-today', { start: model.point(model.today) }, displayDate(model.today)).textContent =
      `Hoy · ${displayAxisDate(model.today)}`;
  }
  if (model.limit && model.limit >= model.start && model.limit <= model.courseEnd) {
    positioned(timeline, model, 'course-plan-axis-limit', { start: model.point(model.limit) }, displayDate(model.limit)).textContent =
      `Tope · ${displayAxisDate(model.limit)}`;
  }
  axis.append(timeline);
  heading.append(th('Unidad', 'course-plan-unit'), axis, th('Cierre', 'course-plan-closure'), th('Desfase', 'course-plan-value'), th('Carga', 'course-plan-value'));
  head.append(heading); table.append(head);

  const body = el('tbody');
  for (const row of model.rows) {
    const tr = el('tr');
    tr.dataset.unitId = row.unit.id;
    const label = el('th', 'course-plan-unit');
    label.scope = 'row';
    const title = el(row.document ? 'button' : 'span', 'course-plan-unit-label', row.unit.title);
    title.prepend(el('strong', '', row.unit.code));
    title.title = unitLabel(row.unit);
    if (row.document) { title.type = 'button'; title.addEventListener('click', () => onOpen(row.unit.path)); }
    label.append(title);
    if (row.flags.length) label.append(el('small', 'course-plan-note', row.flags.join(' · ')));
    const cell = el('td', 'course-plan-axis'), track = el('div', 'course-plan-track');
    addScale(track, model); paintRow(track, model, row, onCancellation);
    cell.append(track);
    const shiftLabel = row.shift === null ? 'Desfase en días de clase por determinar' : `Desfase · ${signed(row.shift)} días de clase`;
    const periods = row.periods ? ` · ${row.periods.map(value => periodsFormat.format(value)).join(' → ')} periodos lectivos` : '';
    const loadLabel = row.load === null ? 'Variación de carga en sesiones por determinar'
      : `Carga · ${row.before.active.length} → ${row.plan.active.length} sesiones (${signed(row.load)})${periods}`;
    tr.append(label, cell, closureCell(row),
      valueCell(row.shift, shiftLabel, { plus: 'is-late', minus: 'is-earlier' }),
      valueCell(row.load, loadLabel, { plus: 'is-added', minus: 'is-removed' }));
    body.append(tr);
  }
  table.append(body);
  if (model.margin?.days > 0) {
    const foot = el('tfoot'), tr = el('tr');
    const label = el('th', 'course-plan-unit', 'Margen hasta el tope'); label.scope = 'row';
    const cell = el('td', 'course-plan-axis'), track = el('div', 'course-plan-track');
    addScale(track, model);
    positioned(track, model, 'course-plan-margin-line', { start: model.point(model.scheduledEnd), end: model.point(model.limit) });
    for (const date of model.margin.dates) positioned(track, model, 'course-plan-margin-dot', { start: model.point(date) }, displayDate(date));
    cell.append(track);
    const summary = el('td', 'course-plan-margin', `${model.margin.days} ${model.margin.days === 1 ? 'día de clase' : 'días de clase'}`);
    summary.colSpan = 3; summary.title = model.margin.dates.map(displayDate).join(' · ');
    tr.append(label, cell, summary); foot.append(tr); table.append(foot);
  }
  return table;
}

/** The reference lives in the private repository. Cache only for the open connection. */
export function createCoursePlanView({ root, onOpen, onCancellation, onRefreshCommon }) {
  let connection = null, cache = new Map(), latest = null;
  const scrollByModule = new Map();
  function clear() { connection = null; cache = new Map(); latest = null; scrollByModule.clear(); root.replaceChildren(); }

  async function loadReference(state) {
    const code = state.module.code, requestCache = cache;
    const entry = { loading: true };
    requestCache.set(code, entry);
    try { entry.records = await state.connection.loadCoursePlanReference(code); }
    catch { entry.error = true; }
    finally {
      entry.loading = false;
      if (requestCache === cache && latest?.module.code === code) render(latest);
    }
  }

  function render(state) {
    if (connection !== state.connection) clear();
    connection = state.connection;
    latest = state;
    const { common, module, records, today, busy } = state;
    if (!common) {
      const notice = el('p', 'scope-note', state.commonError ? 'El calendario común sigue sin leerse.' : 'Leyendo el calendario común…');
      root.replaceChildren(notice);
      if (state.commonError) {
        const retry = el('button', 'button button-small', 'Actualizar consulta');
        retry.type = 'button'; retry.disabled = busy; retry.addEventListener('click', onRefreshCommon);
        root.append(retry);
      }
      return;
    }
    const usesReference = common.course.id === coursePlanReference.course;
    const original = cache.get(module.code);
    if (usesReference && !original && connection) void loadReference(state);
    const model = buildCoursePlan({ module, records, reference: original?.records, common, today });
    const header = el('div', 'course-plan-heading'), title = el('div');
    const course = common.course.id.replace('-', '–');
    title.append(el('h2', '', 'Calendario del curso'), el('p', 'scope-note', [module.code, model.group, course].filter(Boolean).join(' · ')));
    header.append(title);
    const summary = el('div', 'course-plan-summary');
    if (model.planEnd) summary.append(el('span', '', `Fin del plan ${compactClosure(null, model.planEnd)}`));
    if (model.scheduledEnd && model.planEnd && model.scheduledEnd > model.planEnd) {
      summary.append(el('span', '', `Reserva hasta ${compactClosure(null, model.scheduledEnd)}`));
    }
    if (model.limit) summary.append(el('span', '', `Tope ${compactClosure(null, model.limit)}`));
    if (model.margin?.days < 0) summary.append(el('strong', 'is-late', `Tope excedido · ${-model.margin.days} días de clase`));
    else if (model.margin?.days === 0) summary.append(el('strong', '', 'Sin margen'));
    if (summary.childElementCount) header.append(summary);

    const legend = el('div', 'course-plan-legend');
    legend.append(el('span', 'course-plan-range', rangeLabel('Curso', model.start, model.courseEnd)));
    for (const [style, symbol, label] of [['reference', '', `Referencia · ${displayAxisDate(coursePlanReference.date)}`],
      ['delivered', '', 'Impartido'], ['pending', '', 'Plan pendiente'], ['change', '', 'Cambio del cierre'],
      ['added', '+', 'Sesión añadida'], ['removed', '−', 'Sesión retirada'], ['cancelled', '', 'Clase cancelada'], ['holiday', '', 'Día no lectivo']]) {
      if (style === 'reference' && !usesReference) continue;
      const key = el('span', 'course-plan-key');
      const mark = el('i', `key-${style}`, symbol); mark.setAttribute('aria-hidden', 'true');
      key.append(mark, el('span', '', label)); legend.append(key);
    }
    const notes = el('div', 'course-plan-notes');
    notes.append(el('span', '', 'Desfase en días de clase · Carga en sesiones · Cierre real en verde'));
    if (model.limit && !model.margin) notes.append(el('span', '', 'Margen por determinar'));
    if (!usesReference) notes.append(el('span', '', 'Este curso no tiene una referencia de cierre registrada.'));
    else if (!original || original.loading) notes.append(el('span', '', `Leyendo la programación del ${displayDate(coursePlanReference.date)}…`));
    else if (original.error || original.records.some(record => !record.document || record.detailUnavailable)) {
      notes.append(el('span', '', 'Lectura incompleta de la referencia.'));
      const retry = el('button', 'button button-small', 'Reintentar referencia');
      retry.type = 'button'; retry.addEventListener('click', () => { void loadReference(state); render(state); });
      notes.append(retry);
    }
    const mobileMetrics = el('button', 'button button-small course-plan-metrics-shortcut', 'Ver Cierre, Desfase y Carga');
    mobileMetrics.type = 'button';
    const scroll = el('div', 'course-plan-scroll');
    scroll.tabIndex = 0; scroll.setAttribute('role', 'region'); scroll.setAttribute('aria-label', 'Calendario del curso con desplazamiento horizontal');
    scroll.append(timelineTable(model, onOpen, onCancellation));
    mobileMetrics.onclick = () => {
      scroll.scrollLeft = scroll.scrollWidth;
      scroll.focus({ preventScroll: true });
    };
    mobileMetrics.disabled = busy;
    if (busy) [scroll, notes].forEach(part => part.querySelectorAll('button').forEach(button => { button.disabled = true; }));
    const oldScroll = root.querySelector('.course-plan-scroll');
    const hadFocus = oldScroll?.contains(document.activeElement) || document.activeElement?.classList.contains('course-plan-metrics-shortcut');
    root.replaceChildren(header, mobileMetrics, legend, scroll, notes);
    scroll.scrollLeft = scrollByModule.get(module.code) ?? 0;
    scroll.addEventListener('scroll', () => scrollByModule.set(module.code, scroll.scrollLeft), { passive: true });
    if (hadFocus) scroll.focus({ preventScroll: true });
  }
  return { render, clear, leave() { latest = null; } };
}
