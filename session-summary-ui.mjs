import { summaryDate } from './session-summary.mjs?v=20261214-rf45';

const labels = ['Sesión', 'Qué explicar', 'Qué se trabaja en clase', 'Entregas y revisiones'];
const icons = {
  due: 'M6 3v4m9-4v4M3 9h15m0 1V5H3v14h6m12-3a5 5 0 1 1-10 0 5 5 0 0 1 10 0m-5-3v3l2 1',
  review: 'M3 4h13v10H8l-5 4zm15 4h3v13l-4-4h-6v-1',
  done: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0m-13 0 3 3 5-6'
};
function node(tag, name, text) {
  const el = document.createElement(tag);
  el.className = name;
  if (text) el.textContent = text;
  return el;
}
function line(name, text) {
  const el = node('span', name, text);
  el.title = text;
  return el;
}
function eventLine(kind, text, hint, action) {
  const el = node(action ? 'button' : 'span', 'summary-event is-' + kind);
  if (action) {
    el.type = 'button';
    el.setAttribute('aria-haspopup', 'dialog');
    el.addEventListener('click', action);
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', icons[kind]);
  svg.append(path);
  el.append(svg, node('span', '', text));
  el.title = hint;
  return el;
}

export function summaryHeader() {
  const header = node('div', 'summary-header');
  header.setAttribute('aria-hidden', 'true');
  for (const label of labels) header.append(node('span', '', label));
  return header;
}

function cell(labelIndex, name) {
  const box = node('div', 'summary-cell summary-' + name);
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', labels[labelIndex]);
  if (labelIndex) box.append(node('span', 'summary-mobile-label', labels[labelIndex]));
  return box;
}

// Reuse the original controls, including presentation, exam announcements and the + menu.
// A task worked on over several portions gets a single shortcut, not a second presentation.
function workContent(row, controls, referenceButton) {
  const work = node('div', 'summary-contents summary-work-list');
  const buttons = new Map([...controls.querySelectorAll('[data-summary-task]')].map(b => [b.dataset.summaryTask, b]));
  if (row.history) {
    work.append(line('summary-history-text', row.history));
  } else {
    const sharedWork = new Map();
    for (const [id, item] of row.items) {
      const shortcut = buttons.get(id) ?? referenceButton(item);
      if (!item.status && sharedWork.has(item.index)) {
        sharedWork.get(item.index).before(shortcut);
        continue;
      }
      const entry = node('div', 'summary-item');
      entry.append(shortcut);
      const code = item.task.code || '';
      const repeated = code && item.title?.startsWith(code) && /^[ ·:–-]/.test(item.title.slice(code.length));
      const caption = item.status ? item.task.title : (repeated ? item.title.slice(code.length).replace(/^[ ·:–-]+/, '') : item.title) || item.task.title;
      const description = line('summary-caption', caption);
      if (!item.status) sharedWork.set(item.index, description);
      entry.append(description);
      work.append(entry);
    }
    if (row.work && row.items.size <= 1) {
      const hasTask = row.items.size > 0;
      if (!hasTask) work.append(line('summary-caption', row.work.title));
      if (row.work.detail) work.append(line('summary-detail', row.work.detail));
    }
    if (!work.childElementCount) work.append(line('summary-empty', '—'));
  }
  const add = controls.querySelector('.session-add-item');
  const firstItem = work.querySelector('.summary-item') ?? work.firstElementChild;
  if (add && firstItem && !row.history) firstItem.after(add);
  if (!row.history && controls.childElementCount) work.append(controls);
  return work;
}

export function renderSummaryRow(top, row, { toggle, dateTile, state, title, controls, notice, planSignal,
  actions, resources, referenceButton, openActivity, openDeadline, index }) {
  top.classList.add('session-summary');
  top.classList.toggle('is-history', Boolean(row.history));
  const when = cell(0, 'when'), topic = cell(1, 'topic'), work = cell(2, 'work'), tracking = cell(3, 'tracking');
  when.append(toggle, dateTile, state);
  const text = node('div', 'summary-contents');
  text.append(title);
  if (row.explanation?.detail && row.explanation.detail !== row.explanation.title) {
    text.append(line('summary-detail', row.explanation.detail));
  }
  if (notice) text.append(notice);
  topic.append(text, resources.topic);
  const contents = workContent(row, controls, referenceButton);
  if (planSignal) contents.prepend(planSignal);
  work.append(contents, resources.work);
  const events = node('div', 'summary-events');
  for (const review of row.reviews) {
    const button = eventLine('review', review.label, 'Revisión prevista en clase · Ver la porción', () => openActivity(review.index, button.id));
    button.id = 'summary-review-' + review.index + '-' + index;
    events.append(button);
  }
  for (const { code, task, due, corrected, exam } of row.deadlines) {
    function milestone(kind, label, hint) {
      const button = eventLine(kind, label, hint, task && (() => openDeadline(task, button.id)));
      if (task) button.id = 'summary-' + kind + '-' + encodeURIComponent(task.id) + '-' + index;
      events.append(button);
    }
    if (due) milestone('due', 'Entrega ' + code + ' · ' + summaryDate(due), 'Plazo de entrega · ' + due + ' · ' + (task?.title || code));
    if (corrected) milestone('done', (exam ? 'Corregido' : 'Corregida') + ' · ' + code, 'Corrección confirmada · ' + (task?.title || code));
  }
  if (!events.childElementCount) events.append(line('summary-empty', '—'));
  tracking.append(events, actions);
  top.append(when, topic, work, tracking);
}
