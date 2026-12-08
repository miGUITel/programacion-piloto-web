import { approvedChanges, excludedSession, planningLimit, teachingDates } from './replanning.mjs?v=20261109-common-preparation';

export const coursePlanReference = Object.freeze({
  course: '2026-2027',
  date: '2026-11-15',
  commit: 'c8f823c71e83edbe324b5f80865607197d04b580',
  detailPath: '_archive/course-plans/2026-11-15.json',
});

const DAY = 86400000;
const time = date => Date.parse(date + 'T00:00:00Z');
const offset = (start, end) => (time(end) - time(start)) / DAY;
const monthCodes = ['E', 'F', 'M', 'A', 'My', 'Jn', 'Jl', 'Ag', 'S', 'O', 'N', 'D'];
const monthNames = new Intl.DateTimeFormat('es-ES', { month: 'short', timeZone: 'UTC' });
const inCourse = (date, start, end) => typeof date === 'string' && date >= start && date <= end;
const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(time(date))
  && new Date(time(date)).toISOString().slice(0, 10) === date;

export function coursePlanDetails(value) {
  const { course, date, commit } = coursePlanReference;
  if (value?.schemaVersion !== 1 || value.course !== course || value.date !== date || value.baseCommit !== commit
    || !Array.isArray(value.units)) return null;
  const units = new Map();
  for (const unit of value.units) {
    if (!/^(?:ED|SR)-UT\d{2}$/.test(unit?.unitId) || units.has(unit.unitId)
      || !['archived', 'reconstructed'].includes(unit.kind) || !Array.isArray(unit.sessions) || !unit.sessions.length
      || unit.sessions.some(session => !validDate(session?.date) || !Number.isInteger(session.minutes) || session.minutes <= 0
        || (unit.kind === 'archived' && (typeof session.id !== 'string' || !session.id)))
      || new Set(unit.sessions.map(session => session.date)).size !== unit.sessions.length) return null;
    units.set(unit.unitId, unit);
  }
  return units;
}

export function compactClosure(before, after) {
  const day = date => Number(date.slice(8));
  const short = date => date ? day(date) + monthCodes[Number(date.slice(5, 7)) - 1] : '—';
  if (!before || !after || before === after) return short(after ?? before);
  return `${before.slice(0, 7) === after.slice(0, 7) ? day(before) : short(before)} → ${short(after)}`;
}

function timeline(common) {
  const { startsOn: start, endsOn: courseEnd } = common.course;
  const length = offset(start, courseEnd) + 1;
  const months = [], weekends = [];
  for (let i = 0; i < length; i++) {
    const date = new Date(time(start) + i * DAY);
    if (i === 0 || date.getUTCDate() === 1) months.push({ start: i, label: monthNames.format(date).replace('.', '') });
    const weekday = date.getUTCDay();
    if (weekday === 6 || (i === 0 && weekday === 0)) weekends.push({ start: i, end: Math.min(i + (weekday === 6 ? 2 : 1), length) });
  }
  const holidays = common.calendar.nonTeaching.filter(item => item.from <= courseEnd && item.through >= start).map(item => ({
    start: Math.max(0, offset(start, item.from)),
    end: Math.min(length, offset(start, item.through) + 1),
    title: item.title,
  }));
  const area = (from, through) => {
    const first = Math.max(0, offset(start, from)), last = Math.min(length, offset(start, through) + 1);
    return first < last ? { start: first, end: last } : null;
  };
  return { start, courseEnd, length, months, weekends, holidays, area, point: date => offset(start, date) + 0.5 };
}

function sessionPlan(document) {
  const sessions = document.sessions;
  const active = sessions.filter(session => !excludedSession(session)).sort((a, b) => a.date.localeCompare(b.date));
  const window = document.unit.planningWindow;
  const planned = validDate(window?.startOn) && validDate(window?.endOn)
    && window.startOn <= window.endOn ? window : null;
  if (!sessions.length) return {
    active, start: planned?.startOn, end: planned?.endOn, provisional: Boolean(planned), partial: false,
  };
  const dates = sessions.map(session => session.date).sort();
  const end = active.at(-1)?.date;
  const endUnconfirmed = Boolean(planned && planned.endOn > dates.at(-1));
  return {
    active, start: active[0]?.date, end, endUnconfirmed, cancelledOnly: !active.length, provisional: false,
    partial: Boolean(planned && (planned.startOn < dates[0] || endUnconfirmed)),
  };
}

function referencePlan(reference) {
  const detail = reference.detail;
  if (!detail) return reference.document ? sessionPlan(reference.document) : null;
  const active = [...detail.sessions].sort((a, b) => a.date.localeCompare(b.date));
  return {
    active, start: active[0].date, end: active.at(-1).date, kind: detail.kind,
    provisional: false, partial: false,
  };
}

const clockMinutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
function sessionMinutes(sessions) {
  if (!sessions.every(session => Number.isInteger(session.minutes) || session.activities?.length)) return null;
  return sessions.reduce((sum, session) => sum + (session.minutes ?? session.activities.reduce(
    (total, activity) => total + clockMinutes(activity.end) - clockMinutes(activity.start), 0)), 0);
}

function timelineChanges(document, plan, before) {
  const liveDates = new Set(plan.active.map(session => session.date));
  const trace = approvedChanges(document);
  const resolvedCancellations = new Set(trace.flatMap(change => change.resolutions.map(r => `${r.sessionId}:${r.sourceDate}`)));
  const recoveries = new Set(trace.flatMap(change => change.resolutions.flatMap(r =>
    r.outcome === 'added' ? r.targets.filter(t => t.unitId === document.unit.id).map(t => t.sessionId) : [],
  )));
  const cancelled = new Map();
  for (const session of document.sessions) {
    if (session.state !== 'Cancelada' && !(excludedSession(session) && resolvedCancellations.has(`${session.id}:${session.date}`))) continue;
    cancelled.set(session.date, { date: session.date, interrupts: !liveDates.has(session.date) });
  }
  const added = [], removed = [];
  if (before?.active.length && before.active.every(session => session.id) && !before.partial && !plan.partial && !plan.provisional) {
    const previousIds = new Set(before.active.map(session => session.id));
    const currentIds = new Set(plan.active.map(session => session.id));
    const gained = plan.active.filter(session => !previousIds.has(session.id) && !recoveries.has(session.id));
    const lost = before.active.filter(session => !currentIds.has(session.id));
    const difference = plan.active.length - before.active.length;
    // When both sets change, mark only the net change if the corresponding
    // dates can be identified. Recovered and cancelled classes have their own mark.
    if (difference > 0 && gained.length === difference) added.push(...gained);
    const withdrawn = lost.filter(session => !cancelled.has(session.date));
    if (difference < 0 && withdrawn.length === -difference) removed.push(...withdrawn);
  }
  return { cancelled: [...cancelled.values()].sort((a, b) => a.date.localeCompare(b.date)), added, removed };
}

function currentSegments(plan, cancellations, scale, today, reserve) {
  if (!plan.start || !plan.end) return [];
  if (plan.provisional) {
    const range = scale.area(plan.start, plan.end);
    return range ? [{ ...range, from: plan.start, through: plan.end, status: 'pending' }] : [];
  }
  const days = new Map();
  for (const mark of cancellations) if (mark.interrupts) days.set(mark.date, 'gap');
  for (const session of plan.active) {
    const delivered = !reserve && session.state === 'Impartida' && session.date <= today;
    const status = delivered ? 'delivered' : 'pending';
    const previous = days.get(session.date);
    days.set(session.date, previous && previous !== status ? 'mixed' : status);
  }
  const ranges = [];
  let segment = null;
  for (const [date, status] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    if (status === 'gap') {
      segment = null;
    } else if (status === 'mixed') {
      ranges.push({ from: date, through: date, status: 'pending' }, { from: date, through: date, status: 'delivered' });
      segment = null;
    } else if (segment?.status === status) {
      segment.through = date;
    } else {
      segment = { from: date, through: date, status };
      ranges.push(segment);
    }
  }
  return ranges.flatMap(part => {
    const range = scale.area(part.from, part.through);
    return range ? [{ ...range, ...part }] : [];
  });
}

/** Project only recorded dates and identities. The graph also works with a partial reference. */
export function buildCoursePlan({ module, records, reference, common, today }) {
  const scale = timeline(common);
  const current = new Map(records.map(record => [record.document.unit.id, record]));
  const original = new Map((reference ?? []).map(record => [record.unit.id, record]));
  const listed = new Set(module.units.map(unit => unit.id));
  const units = [...module.units, ...(reference ?? []).map(record => record.unit).filter(unit => !listed.has(unit.id))];
  const group = common.modules.find(item => item.code === module.code)?.group;
  let limit, classDates = [];
  try { limit = planningLimit(common, module.code); } catch { /* The calendar can still be displayed. */ }
  if (group && common.timetable.effectiveFrom <= scale.courseEnd) {
    try { classDates = teachingDates(common, module.code, common.timetable.effectiveFrom, scale.courseEnd).map(item => item.date); }
    catch { /* Leave the teaching-day calculation empty if the timetable is incompatible. */ }
  }
  const classIndex = new Map(classDates.map((date, index) => [date, index]));
  const inRange = date => inCourse(date, scale.start, scale.courseEnd);

  const rows = units.map(unit => {
    const document = current.get(unit.id)?.document, originalRecord = original.get(unit.id);
    const before = originalRecord ? referencePlan(originalRecord) : null;
    const plan = document ? sessionPlan(document) : null;
    const changes = document ? timelineChanges(document, plan, before) : { cancelled: [], added: [], removed: [] };
    // B99 is the existing unassigned reserve block in the module's catalogue.
    const reserve = unit.code === 'B99';
    const comparable = !reserve && Boolean(before?.end && plan?.end && !before.provisional && !before.endUnconfirmed && !plan.provisional && !plan.endUnconfirmed);
    let shift = null;
    if (comparable && before.end === plan.end) shift = 0;
    else if (comparable && classIndex.has(before.end) && classIndex.has(plan.end)) {
      shift = classIndex.get(plan.end) - classIndex.get(before.end);
    }
    // IDE retains a lesson left unassigned, although both scheduled spans are known.
    const hasUnassignedLoad = [originalRecord?.document, document].some(d =>
      Array.isArray(d?.unit.deferredPlanning) && d.unit.deferredPlanning.some(item => item?.status === 'unassigned'));
    const load = !reserve && before?.active.length && plan && !before.partial && !plan.partial && !plan.provisional && !hasUnassignedLoad && document.sessions.length
      ? plan.active.length - before.active.length : null;
    const baseMinutes = load === null ? null : sessionMinutes(before.active);
    const planMinutes = load === null ? null : sessionMinutes(plan.active);
    const periods = baseMinutes !== null && planMinutes !== null
      ? [baseMinutes / common.course.periodMinutes, planMinutes / common.course.periodMinutes] : null;
    const closed = Boolean(!reserve && !hasUnassignedLoad && plan?.active.length && !plan.partial
      && plan.end <= today && plan.active.every(session => session.state === 'Impartida'));
    const flags = [];
    if (!listed.has(unit.id)) flags.push('Fuera del catálogo vigente');
    else if (!document) flags.push('UT sin leer');
    if (reference && !originalRecord && document) flags.push('Añadida después de la referencia');
    else if (originalRecord && !originalRecord.document) flags.push('Referencia sin leer');
    if (before?.provisional) flags.push('Referencia provisional');
    if (before?.kind === 'reconstructed') flags.push('Referencia reconstruida');
    if (hasUnassignedLoad && before?.kind === 'archived') flags.push('Carga por conciliar');
    if (plan?.provisional) flags.push('Intervalo vigente provisional');
    if (plan?.cancelledOnly) flags.push('Sin sesiones vigentes');
    if (before?.partial || plan?.partial) flags.push('Detalle de sesiones incompleto');
    if (reserve) flags.push('Reserva lectiva');
    const cancelled = changes.cancelled.filter(item => inRange(item.date));
    return {
      unit, document, before, plan, reserve, flags, shift, load, periods, closed, comparable,
      cancelled,
      added: reserve ? [] : changes.added.filter(item => inRange(item.date)),
      removed: reserve ? [] : changes.removed.filter(item => inRange(item.date)),
      segments: plan ? currentSegments(plan, cancelled, scale, today, reserve) : [],
    };
  }).sort((a, b) => Number(a.reserve) - Number(b.reserve) ||
    (a.before?.start ?? a.plan?.start ?? '9999').localeCompare(b.before?.start ?? b.plan?.start ?? '9999') ||
    a.unit.code.localeCompare(b.unit.code, 'es', { numeric: true }));

  const teachingRows = rows.filter(row => listed.has(row.unit.id));
  const complete = teachingRows.length > 0 && teachingRows.every(row => row.plan && !row.plan.provisional
    && !row.plan.endUnconfirmed && (row.plan.cancelledOnly || inRange(row.plan.end)));
  const scheduledEnd = complete ? teachingRows.map(row => row.plan.end).filter(Boolean).sort().at(-1) : null;
  const planEnd = complete ? teachingRows.filter(row => !row.reserve).map(row => row.plan.end).filter(Boolean).sort().at(-1) : null;
  const marginDates = scheduledEnd && limit && classIndex.has(scheduledEnd)
    ? classDates.filter(date => date > (scheduledEnd < limit ? scheduledEnd : limit) && date <= (scheduledEnd < limit ? limit : scheduledEnd))
    : null;
  const margin = marginDates && { days: scheduledEnd > limit ? -marginDates.length : marginDates.length, dates: marginDates };
  return { ...scale, rows, group, limit, today: inRange(today) ? today : null, planEnd, scheduledEnd, margin };
}
