import test from 'node:test';
import assert from 'node:assert/strict';
import { taskBand, taskBandLabel } from './task-band.mjs';

const lesson = (id, code, extra = {}) => ({ id, code, title: id, type: 'task', approved: true, ...extra });
const exam = (id, code, extra = {}) => lesson(id, code, { type: 'exam', ...extra });
const unit = tasks => ({ schemaVersion: 3, unit: {}, tasks });

test('task tiles shorten the existing code and keep the order and identity of the list', () => {
  const first = lesson('t1', '0201', { preparation: 'ready' });
  const third = lesson('t3', '0203');
  const document = unit([third, first, { ...first }]);
  assert.deepEqual(taskBand(document).tasks, [
    { id: 't3', label: '03', title: 't3', prepared: false },
    { id: 't1', label: '01', title: 't1', prepared: true },
  ]);
  assert.equal(document.tasks[1].code, '0201');
  assert.deepEqual(['1', '99', 'T1', '123', ''].map(taskBandLabel), ['01', '99', 'T1', '123', 'Sin código']);
});

test('each official exam has one tile with its stored code, independent of parts and resources', () => {
  const document = unit([
    exam('exam-one', '02ex', { examPart: 'both', preparation: 'ready', resourceRefs: ['test', 'practical'] }),
    exam('second-exam', 'EX2', { examPart: 'test', preparation: 'draft' }),
    exam('recovery', 'R1'),
  ]);
  document.resources = [{ id: 'test', type: 'exam', examPart: 'test' }, { id: 'practical', type: 'exam', examPart: 'practical' }];
  const before = structuredClone(document);
  assert.deepEqual(taskBand(document).exams.map(item => [item.id, item.label, item.prepared]), [
    ['exam-one', '02ex', true], ['second-exam', 'EX2', false], ['recovery', 'R1', false],
  ]);
  assert.deepEqual(document, before);
});

test('the official visibility rules still apply and empty units have no stand-in exams', () => {
  const document = unit([lesson('pending', '0101', { approved: false }), exam('old-tracking', '01ex', { approved: false, task: { corrected: true } })]);
  assert.deepEqual(taskBand(document).tasks, []);
  assert.deepEqual(taskBand(document).exams.map(item => item.label), ['01ex']);
  const legacy = { schemaVersion: 2, unit: { preparation: 'ready' }, tasks: [{ id: 'old', code: '0105', title: 'Anterior' }] };
  assert.deepEqual(taskBand(legacy).tasks.map(item => item.label), ['05']);
  legacy.unit.preparation = 'draft';
  for (const empty of [null, legacy, { sessions: [{ activities: [{ eventType: 'exam' }] }] }]) {
    assert.deepEqual(taskBand(empty), { tasks: [], exams: [] });
  }
});
