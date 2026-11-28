import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareTaskSave, taskEditSnapshot, TaskEditError } from './task-edit.mjs';
import { taskLinkLabel, taskLinkResource, taskLinkValues, validateTaskLinkUrl } from './task-links.mjs';
import { validateResources } from './resources.mjs';

const assignment = 'https://example.org/enunciado.html';
const grading = 'https://campus.example.org/mod/assign/view.php?id=123&action=grading';
const row = { entry: { path: 'LM/UT02.json' }, officialTaskId: 'task-a' };

function unit() {
  return {
    unit: { id: 'LM-UT02' },
    sessions: [{ id: 's1', activities: [{ id: 'a1', observations: 'Original' }] }],
    tasks: [{ id: 'task-a', title: 'Una tarea', type: 'task', resourceRefs: ['local'], task: { dueOn: '2026-11-30' } },
      { id: 'task-b', title: 'Otra tarea', type: 'task' }],
    resources: [{ id: 'local', title: 'Guía local', type: 'assignment', location: { kind: 'workspace', path: 'material.md' } }]
  };
}

test('adds both links against the same task while preserving independently pending Unit notes and unrelated resources', () => {
  const document = unit();
  const draft = structuredClone(document);
  draft.sessions[0].activities[0].observations = 'Pendiente de guardar';
  const prepared = prepareTaskSave({ document, sha: 'sha' }, row, { links: { assignment, moodle: grading } },
    { path: row.entry.path, sha: 'sha', savedDocument: document, draft });
  assert.deepEqual(taskLinkValues(prepared.document, prepared.document.tasks[0]), { assignment, moodle: grading });
  assert.deepEqual(prepared.document.tasks[0].resourceRefs, prepared.unitDraft.tasks[0].resourceRefs);
  assert.deepEqual(prepared.document.resources, prepared.unitDraft.resources);
  assert.deepEqual(validateResources(prepared.document.resources), []);
  assert.deepEqual(prepared.document.tasks[0].task, document.tasks[0].task);
  assert.deepEqual(prepared.document.resources[0], document.resources[0]);
  assert.equal(prepared.document.sessions[0].activities[0].observations, 'Original');
  assert.equal(prepared.unitDraft.sessions[0].activities[0].observations, 'Pendiente de guardar');
  assert.deepEqual(document.tasks[0].resourceRefs, ['local']);
});

test('shared link changes and removal never change the other task or the local document association', () => {
  const document = unit();
  const first = taskEditSnapshot({ document }, row, { links: { assignment } }).document;
  const originalId = taskLinkResource(first, first.tasks[0], 'assignment').id;
  first.tasks[1].resourceRefs = [originalId];
  const replacement = 'https://example.org/otro.html';
  const second = taskEditSnapshot({ document: first }, row, { links: { assignment: replacement } }).document;
  const newResource = taskLinkResource(second, second.tasks[0], 'assignment');
  assert.notEqual(newResource.id, originalId);
  assert.equal(newResource.location.url, replacement);
  assert.equal(taskLinkResource(second, second.tasks[1], 'assignment').location.url, assignment);
  const third = taskEditSnapshot({ document: second }, row, { links: { assignment: '' } }).document;
  assert.deepEqual(third.tasks[0].resourceRefs, ['local']);
  assert.equal(taskLinkResource(third, third.tasks[0], 'assignment'), null);
  assert.equal(taskLinkResource(third, third.tasks[1], 'assignment').location.url, assignment);
});

test('changing a link in both edit contexts to different destinations requires review', () => {
  const document = taskEditSnapshot({ document: unit() }, row, { links: { assignment } }).document;
  const draft = structuredClone(document);
  const resource = taskLinkResource(draft, draft.tasks[0], 'assignment');
  resource.location.url = 'https://example.org/cambio-local.html';
  assert.throws(() => prepareTaskSave({ document, sha: 'sha' }, row, { links: { assignment: 'https://example.org/cambio-desde-ta.html' } },
    { path: row.entry.path, sha: 'sha', savedDocument: document, draft }),
  error => error instanceof TaskEditError && error.code === 'TASK_LOCAL_CONFLICT');
  assert.equal(resource.location.url, 'https://example.org/cambio-local.html');
});

test('validates hyperlinks and identifies a Moodle grading table without guessing a destination', () => {
  assert.ok(validateTaskLinkUrl(grading));
  assert.ok(!validateTaskLinkUrl('javascript:alert(1)'));
  assert.ok(!validateTaskLinkUrl('https:example.org/tarea'));
  assert.ok(!validateTaskLinkUrl('https:///example.org/tarea'));
  assert.ok(!validateTaskLinkUrl(String.raw`https://example.org\tarea`));
  assert.ok(!validateTaskLinkUrl('https://usuario:clave@example.org/'));
  assert.ok(!validateTaskLinkUrl(`${grading}&sesskey=secreto`));
  assert.equal(taskLinkLabel('moodle', grading), 'Corregir en Aula Virtual');
  assert.equal(taskLinkLabel('moodle', 'https://campus.example.org/mod/assign/view.php?id=123'), 'Abrir en Aula Virtual');
  assert.throws(() => taskEditSnapshot({ document: unit() }, row, { links: { moodle: `${grading}&sesskey=secreto` } }),
    error => error instanceof TaskEditError && error.code === 'TASK_LINK_INVALID');
});
