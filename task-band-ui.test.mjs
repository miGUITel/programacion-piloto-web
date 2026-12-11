import test from 'node:test';
import assert from 'node:assert/strict';
import { renderTaskBand } from './task-band-ui.mjs';

function node(tag) {
  const classes = new Set();
  return {
    tag, dataset: {}, children: [], attrs: {}, events: {},
    classList: { add: name => classes.add(name), contains: name => classes.has(name) },
    append(child) { this.children.push(child); },
    replaceChildren() { this.children = []; },
    setAttribute(name, value) { this.attrs[name] = value; },
    addEventListener(name, listener) { this.events[name] = listener; },
  };
}

const activities = [
  { id: 'task', code: '0201', title: 'Ficha HTML', type: 'task', approved: true, preparation: 'ready' },
  { id: 'exam', code: 'EX1', title: 'Control de HTML', type: 'exam', approved: true, examPart: 'both' },
];

function render(tasks, busy = false) {
  const previous = globalThis.document;
  globalThis.document = { createElement: node };
  const section = node('section'), list = node('ol'), opened = [];
  try {
    renderTaskBand(section, list, { schemaVersion: 3, tasks }, {
      isBusy: () => busy,
      onOpen: (...args) => opened.push(args),
    });
  } finally { globalThis.document = previous; }
  return { section, list, opened };
}

test('tiles open the common activity sheet by ID and reflect individual preparation', () => {
  const { section, list, opened } = render(activities);
  assert.equal(section.hidden, false);
  assert.deepEqual(list.children.map(cell => cell.dataset), [{ taskId: 'task' }, { examId: 'exam' }]);
  const [task, exam] = list.children.map(cell => cell.children[0]);
  assert.deepEqual([task.textContent, exam.textContent], ['01', 'EX1']);
  assert.equal(task.classList.contains('task-not-ready'), false);
  assert.equal(exam.classList.contains('task-not-ready'), true);
  assert.match(exam.attrs['aria-label'], /EX1 · Control de HTML · Por preparar/);
  for (const button of [task, exam]) {
    assert.equal(button.attrs['aria-controls'], 'registry-dialog');
    button.events.click();
  }
  assert.deepEqual(opened, [['task', 'task-band-task-task'], ['exam', 'task-band-exam-exam']]);
});

test('the empty band is hidden and controls are blocked while a save is in progress', () => {
  const { section, list } = render([]);
  assert.equal(section.hidden, true);
  assert.equal(list.children.length, 0);
  const busy = render(activities, true);
  for (const cell of busy.list.children) {
    assert.equal(cell.children[0].disabled, true);
    cell.children[0].events.click();
  }
  assert.deepEqual(busy.opened, []);
});
