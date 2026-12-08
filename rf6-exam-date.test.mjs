import test from 'node:test';
import assert from 'node:assert/strict';
import { moduleTasks } from './module-views.mjs';
import { prepareTaskSave } from './task-edit.mjs';
import { moduleTimeline, setExamAnnouncement } from './teaching.mjs';

const entry = { moduleCode: 'LM', unitCode: 'UT02', path: 'LM/UT02.json' };

test('the exam date follows the current session without replacing the announcement or follow-up dates', () => {
  const original = { id: 'session-a', number: 1, date: '2026-12-03', state: '', activities: [{ id: 'activity-a' }] };
  const replacement = { id: 'session-b', number: 2, date: '2026-12-10', state: '', activities: [{ id: 'activity-b' }] };
  const target = {
    id: 'synthetic-exam', type: 'exam', title: 'Examen de prueba', approved: true,
    presentation: { sessionId: original.id }, announcement: { examDate: original.date },
    task: { presentedOn: '2026-11-30', dueOn: '2026-12-11', correctBy: '2026-12-17' }
  };
  const document = { schemaVersion: 3, module: { code: entry.moduleCode }, unit: { title: 'Unidad de prueba' },
    sessions: [original, replacement], tasks: [target] };
  const examRow = () => moduleTasks([{ entry, document }])[0];
  const before = examRow();
  assert.equal(before.plannedExamDate, '2026-12-03');

  original.state = 'Reprogramada';
  assert.equal(examRow().plannedExamDate, undefined);
  target.presentation.sessionId = replacement.id;
  const after = examRow();
  assert.equal(after.plannedExamDate, '2026-12-10');
  assert.equal(after.key, before.key);
  assert.equal(target.announcement.examDate, '2026-12-03');
  assert.deepEqual([after.presentedOn, after.dueOn, after.correctBy], Object.values(target.task));

  delete target.presentation;
  assert.equal(examRow().plannedExamDate, undefined);
});

test('a historic exam without a linked session never displays its presentation date as the planned date', () => {
  const record = { entry, registry: true, document: {
    schemaVersion: 2, moduleCode: entry.moduleCode, tasks: [{
      id: 'synthetic-historic-exam', unitCode: entry.unitCode, type: 'exam', title: 'Examen histórico de prueba', approved: true,
      taskPresented: true, task: { presentedOn: '2026-11-24' }
    }]
  } };
  const [row] = moduleTasks([record]);
  assert.equal(row.presentedOn, '2026-11-24');
  assert.equal(row.plannedExamDate, undefined);
});

test('assigns an undated official exam without changing Unit notes, exam tracking or manual marks', () => {
  const session = { id: 's1', date: '2099-01-21', eventTypes: [], activities: [{ start: '08:00', end: '09:00', observations: '' }] };
  const exam = { id: 'exam', code: '02ex', title: 'Control de prueba', type: 'exam', approved: true,
    preparation: 'draft', announcement: { examDate: '2099-01-18' }, task: { dueOn: '2099-01-21' } };
  for (const schemaVersion of [2, 3]) {
    const document = { schemaVersion, module: { code: 'LM' }, unit: {}, sessions: [session], tasks: [exam] };
    const row = { entry, officialTaskId: exam.id };
    const draft = structuredClone(document);
    draft.sessions[0].activities[0].observations = 'Pendiente';
    const values = { sessionPresentation: { action: 'schedule-exam', sessionId: session.id } };
    const active = { path: entry.path, sha: 'base', savedDocument: document, draft };
    const result = prepareTaskSave({ document, sha: 'base' }, row, values, active);
    const assigned = { ...exam, presentation: { sessionId: session.id } };
    assert.deepEqual(result.document, { ...document, tasks: [assigned] });
    assert.deepEqual(result.unitDraft, { ...draft, tasks: [assigned] });
    const loadedAgain = { document: result.document, sha: 'confirmed' };
    assert.throws(() => prepareTaskSave(loadedAgain, row, values), { code: 'TASK_SESSION_STALE' });
    const [notice] = moduleTimeline([{ entry, document: result.document }], 'LM').exams;
    assert.equal(notice.officialTaskId, exam.id);
    assert.equal(notice.announced, false);
    assert.equal(setExamAnnouncement(result.document, notice, true), true);
    assert.equal(result.document.tasks[0].announcement.examDate, session.date);
    assert.deepEqual(result.document.sessions[0].eventTypes, []);
    draft.sessions[0].state = 'Impartida';
    assert.throws(() => prepareTaskSave({ document, sha: 'base' }, row, values, active), { code: 'TASK_SESSION_STALE' });
  }
});
