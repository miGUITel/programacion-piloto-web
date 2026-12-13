import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareActivitySheetSave, prepareMaterialSheetSave, updateSheetResource } from './activity-sheet-edit.mjs?v=20261213-exam-moodle';
import { prepareTaskReadinessSave, preparationValues, preparePreparationSave } from './preparation.mjs?v=20261213-rf25';
import { sessionPreparation } from './session-preparation.mjs?v=20261213-unified-sheet';
import { taskLinkValues } from './task-links.mjs?v=20261213-exam-moodle';
import { moduleTasks } from './module-views.mjs?v=20261213-exam-moodle';

const entry = { moduleCode: 'LM', unitCode: 'UT02', unitId: 'LM-UT02', path: 'LM/UT02.json' };
const row = { entry, officialTaskId: 'task' };
function fixture() {
  const session = (number, date, resourceRefs = []) => ({
    id: 's' + number, number, date, state: '', resourceRefs,
    activities: [{ id: 'a' + number, kind: 'Cabecera', title: 'Sesión', planned: '', observations: '',
      improvements: '', realized: '', pending: '', start: '09:00', end: '10:00' }],
  });
  return {
    schemaVersion: 3, pilot: true, module: { code: 'LM', name: 'Lenguajes' },
    unit: { id: entry.unitId, code: entry.unitCode, title: 'Prueba', resourcePreparation: { ppt: 'Listo', web: 'Listo' } },
    provenance: { archivePath: '_archive/synthetic.json', sha256: '0'.repeat(64) },
    sessions: [session(1, '2099-01-05', ['ppt']), session(2, '2099-01-07', ['web'])],
    tasks: [
      { id: 'task', type: 'task', code: '0201', title: 'Tarea', approved: true, preparation: 'draft',
        resourceRefs: ['assignment'], presentation: { sessionId: 's1', activityId: 'a1' } },
      { id: 'exam', type: 'exam', code: '02ex', title: 'Examen', approved: true, preparation: 'draft',
        presentation: { sessionId: 's2' } },
    ],
    resources: [
      { id: 'assignment', type: 'assignment', title: 'Enunciado', location: { kind: 'https', url: 'https://example.org/a' } },
      { id: 'ppt', type: 'presentation', title: 'PPT', location: { kind: 'https', url: 'https://example.org/p' } },
      { id: 'web', type: 'web', title: 'Apuntes', location: { kind: 'https', url: 'https://example.org/w' } },
    ],
  };
}
const active = document => ({ path: entry.path, sha: 'v1', savedDocument: document, draft: structuredClone(document) });
const itemInput = {
  type: 'task', code: '0201', title: 'Tarea', prepared: false, examPart: '',
  sessionId: 's1', resourceIds: ['assignment'],
  tracking: { presentedOn: '', dueOn: '', correctBy: '', presented: false, corrected: false },
};
const preparationNote = 'He añadido preguntas más sencillas.\nHe reducido las prácticas.';
const moodleExamUrl = 'https://campus.example.org/mod/quiz/view.php?id=42';

test('one activity save merges its dates and identity while keeping other pending edits', () => {
  const document = fixture(), current = active(document);
  current.draft.sessions[0].activities[0].observations = 'Borrador de Unidad';
  current.draft.tasks[0].task = { correctBy: '2099-01-22' };
  const input = { ...itemInput, title: 'Título confirmado', prepared: true,
    tracking: { ...itemInput.tracking, dueOn: '2099-01-18' }, links: { assignment: 'https://example.org/nuevo' } };
  const { document: saved, unitDraft } = prepareActivitySheetSave({ document, sha: 'v1' }, row, input, current);
  assert.equal(saved.tasks[0].id, 'task');
  assert.equal(saved.tasks[0].title, input.title);
  assert.equal(saved.tasks[0].preparation, 'ready');
  assert.deepEqual(saved.tasks[0].presentation, document.tasks[0].presentation);
  assert.deepEqual(saved.tasks[0].task, { dueOn: '2099-01-18' });
  assert.deepEqual(unitDraft.tasks[0].task, { correctBy: '2099-01-22', dueOn: '2099-01-18' });
  assert.equal(unitDraft.sessions[0].activities[0].observations, 'Borrador de Unidad');
  const linkId = saved.tasks[0].resourceRefs[0];
  assert.equal(unitDraft.resources.find(resource => resource.id === linkId).location.url, input.links.assignment);
  assert.equal(saved.sessions[0].activities[0].observations, '');
  current.draft.tasks[0].task.dueOn = '2099-01-19';
  assert.throws(() => prepareActivitySheetSave({ document, sha: 'v1' }, row, input, current), /dos cambios distintos/);
});

test('changing only associated resources keeps the exact selection and the original links', () => {
  const document = fixture();
  document.resources.push({ id: 'moodle', title: 'Entrega', type: 'moodle', location: { kind: 'https', url: 'https://example.org/entrega' } });
  document.tasks[0].resourceRefs = ['assignment', 'moodle', 'web'];
  document.tasks[1].resourceRefs = ['assignment', 'moodle'];
  const current = active(document);
  current.draft.sessions[0].activities[0].observations = 'Nota de Unidad sin guardar';
  const detached = prepareActivitySheetSave({ document, sha: 'v1' }, row, {
    ...itemInput, resourceIds: ['web'], links: taskLinkValues(document, document.tasks[0]),
  }, current);

  assert.deepEqual(detached.document.tasks[0].resourceRefs, ['web']);
  assert.deepEqual(detached.unitDraft.tasks[0].resourceRefs, ['web']);
  assert.deepEqual(detached.document.tasks[1].resourceRefs, ['assignment', 'moodle']);
  assert.deepEqual(detached.document.resources, document.resources);
  assert.equal(detached.unitDraft.sessions[0].activities[0].observations, 'Nota de Unidad sin guardar');

  const reattached = prepareActivitySheetSave({ document: detached.document, sha: 'v2' }, row, {
    ...itemInput, resourceIds: ['web', 'assignment', 'moodle'],
    links: taskLinkValues(detached.document, detached.document.tasks[0]),
  });
  assert.deepEqual(reattached.document.tasks[0].resourceRefs, ['web', 'assignment', 'moodle']);
  assert.deepEqual(reattached.document.resources, document.resources);
  assert.deepEqual(taskLinkValues(reattached.document, reattached.document.tasks[0]), {
    assignment: 'https://example.org/a', moodle: 'https://example.org/entrega',
  });
});

test('changing the assignment URL and deselecting Moodle in the same save applies both edits', () => {
  const document = fixture();
  document.resources.push({ id: 'moodle', title: 'Entrega', type: 'moodle', location: { kind: 'https', url: 'https://example.org/entrega' } });
  document.tasks[0].resourceRefs.push('moodle');
  const { document: saved } = prepareActivitySheetSave({ document, sha: 'v1' }, row, {
    ...itemInput, resourceIds: ['assignment'],
    links: { ...taskLinkValues(document, document.tasks[0]), assignment: 'https://example.org/revisado' },
  });
  assert.deepEqual(saved.tasks[0].resourceRefs, ['assignment']);
  assert.deepEqual(taskLinkValues(saved, saved.tasks[0]), { assignment: 'https://example.org/revisado', moodle: '' });
  assert.deepEqual(saved.resources.find(item => item.id === 'moodle'), document.resources.find(item => item.id === 'moodle'));
});

test('adding or removing an exam link updates the Ta shortcut and leaves the Unit note in its draft', () => {
  const document = fixture(), current = active(document);
  const exam = document.tasks[1], examRow = { entry, officialTaskId: exam.id };
  const input = { ...itemInput, type: 'exam', code: exam.code, title: exam.title, sessionId: 's2', resourceIds: [] };
  current.draft.sessions[0].activities[0].observations = 'Borrador de Unidad';

  const saved = prepareActivitySheetSave({ document, sha: 'v1' }, examRow,
    { ...input, links: { moodle: moodleExamUrl } }, current);
  const item = saved.document.tasks[1], [resourceId] = item.resourceRefs;
  const resource = saved.document.resources.find(candidate => candidate.id === resourceId);
  assert.deepEqual(item, { ...exam, resourceRefs: [resourceId] });
  assert.equal(resource.type, 'moodle');
  assert.equal(resource.location.url, moodleExamUrl);
  assert.deepEqual(saved.document.tasks[0], document.tasks[0]);
  assert.deepEqual(saved.document.sessions, document.sessions);
  assert.equal(saved.unitDraft.sessions[0].activities[0].observations, 'Borrador de Unidad');
  assert.deepEqual(saved.unitDraft.tasks[1], item);
  assert.deepEqual(moduleTasks([{ entry, document: saved.document }], 'LM', '2099-01-05')
    .find(candidate => candidate.officialTaskId === exam.id).linkResources, { moodle: resource });

  const cleared = prepareActivitySheetSave({ document: saved.document, sha: 'v2' }, examRow,
    { ...input, resourceIds: [resourceId], links: { moodle: '' } });
  assert.equal(taskLinkValues(cleared.document, cleared.document.tasks[1]).moodle, '');
  assert.deepEqual(cleared.document.resources, saved.document.resources);
});

test('an exam can be created with a Moodle link in the preparation draft', () => {
  const document = fixture(), current = active(document);
  const values = preparationValues(document);
  values.additions.push({ id: 'new-exam', code: '02R1', title: 'Recuperación', type: 'exam', preparation: 'draft',
    presentation: { sessionId: 's1' }, links: { moodle: moodleExamUrl }, linkIds: { moodle: 'recovery-moodle' } });
  const saved = preparePreparationSave({ document, sha: 'v1' }, entry, values, current);
  for (const candidate of [saved.document, saved.unitDraft]) {
    const exam = candidate.tasks.find(item => item.id === 'new-exam');
    assert.deepEqual(exam.resourceRefs, ['recovery-moodle']);
    assert.equal(taskLinkValues(candidate, exam).moodle, moodleExamUrl);
  }
});

test('type and planned session edits preserve identity and require review of existing associations', () => {
  const document = fixture(), loaded = { document, sha: 'v1' };
  const input = { ...itemInput, type: 'exam', code: '02te', examPart: 'test', sessionId: 's2' };
  assert.throws(() => prepareActivitySheetSave(loaded, row, input), /recursos asociados/);
  input.resourceIds = [];
  const { document: saved } = prepareActivitySheetSave(loaded, row, input);
  assert.deepEqual(saved.tasks[0].presentation, { sessionId: 's2' });
  assert.equal(saved.tasks[0].type, 'exam');
  assert.equal(saved.tasks[0].examPart, 'test');
  assert.equal(saved.tasks[0].id, document.tasks[0].id);
  document.tasks[0].taskPresented = true;
  assert.throws(() => prepareActivitySheetSave(loaded, row, input), /presentación, corrección o aplazamientos/);
});

test('exams and individual materials have independent, reversible preparation', () => {
  const document = fixture(), current = active(document);
  current.draft.sessions[0].activities[0].pending = 'Nota';
  const readyExam = prepareTaskReadinessSave({ document, sha: 'v1' }, entry, 'exam', current);
  assert.deepEqual(readyExam.document.tasks[1], { ...document.tasks[1], preparation: 'ready' });
  assert.equal(readyExam.unitDraft.sessions[0].activities[0].pending, 'Nota');
  const input = { type: 'presentation', title: 'PPT', prepared: false, common: false,
    locationKind: 'https', location: 'https://example.org/p', taskIds: [] };
  const { document: changed, unitDraft } = prepareMaterialSheetSave({ document, sha: 'v1' }, entry, 'ppt', input, current);
  assert.equal(changed.resources.find(resource => resource.id === 'ppt').preparation, 'draft');
  assert.ok(sessionPreparation(changed, changed.sessions[0]).missing.some(item => item.label === 'PPT'));
  assert.equal(unitDraft.sessions[0].activities[0].pending, 'Nota');
  const values = preparationValues(changed);
  values.resetMaterialGroups.push('ppt'); values.materials.ppt = 'Listo';
  const rebased = preparePreparationSave({ document: changed, sha: 'v2' }, entry, values, {
    ...current, sha: 'v2', savedDocument: changed, draft: unitDraft,
  });
  assert.equal(rebased.document.resources.find(resource => resource.id === 'ppt').preparation, undefined);
  assert.equal(rebased.unitDraft.resources.find(resource => resource.id === 'ppt').preparation, undefined);
});

test('a new task and its generated links reach the saved document and the Unit draft together', () => {
  const document = fixture(), current = active(document);
  const values = preparationValues(document);
  values.additions.push({
    id: 'new-task', title: 'Nueva', code: '0202', type: 'task', preparation: 'ready',
    links: { assignment: 'https://example.org/nueva' }, linkIds: { assignment: 'new-link' },
    tracking: { dueOn: '2099-01-12' },
    preparationNote,
  });
  const prepared = preparePreparationSave({ document, sha: 'v1' }, entry, values, current);
  for (const candidate of [prepared.document, prepared.unitDraft]) {
    assert.deepEqual(candidate.tasks.at(-1).resourceRefs, ['new-link']);
    assert.equal(candidate.resources.find(item => item.id === 'new-link').location.url, 'https://example.org/nueva');
    assert.deepEqual(candidate.tasks.at(-1).task, { dueOn: '2099-01-12' });
    assert.equal(candidate.tasks.at(-1).preparationNote, preparationNote);
  }
});

test('a preparation note belongs to its task or exam and preserves Unit drafts and teaching notes', () => {
  for (const [index, input] of [[0, itemInput],
    [1, { ...itemInput, type: 'exam', code: '02ex', title: 'Examen', sessionId: 's2', resourceIds: [] }]]) {
    const document = fixture(), current = active(document);
    const item = document.tasks[index];
    item.teachingNotes = { feedback: 'Feedback guardado' };
    current.draft.tasks[index].teachingNotes = { feedback: 'Feedback pendiente' };
    current.draft.sessions[0].activities[0].observations = 'Observación pendiente';
    const target = { entry, officialTaskId: item.id };
    const expected = structuredClone(document);
    expected.tasks[index].preparationNote = preparationNote;
    const saved = prepareActivitySheetSave({ document, sha: 'v1' }, target, { ...input, preparationNote }, current);
    assert.deepEqual(saved.document, expected);
    assert.equal(saved.unitDraft.tasks[index].preparationNote, preparationNote);
    assert.equal(saved.unitDraft.tasks[index].teachingNotes.feedback, 'Feedback pendiente');
    assert.equal(saved.unitDraft.sessions[0].activities[0].observations, 'Observación pendiente');
    const cleared = prepareActivitySheetSave({ document: saved.document, sha: 'v2' }, target, { ...input, preparationNote: '' });
    assert.deepEqual(cleared.document, document);
    current.draft.tasks[index].preparationNote = 'Otro borrador';
    assert.throws(() => prepareActivitySheetSave({ document, sha: 'v1' }, target, { ...input, preparationNote }, current), /dos cambios distintos/);
  }
});

test('historical results retain their ID and format when adding a preparation note', () => {
  const task = { id: 'old-exam', unitCode: 'UT02', type: 'exam', code: '02ex', title: 'Examen anterior' };
  const document = { schemaVersion: 1, moduleCode: 'LM', tasks: [task] };
  const target = { entry: { moduleCode: 'LM', path: 'LM/tasks.json' }, registryTaskId: task.id };
  const saved = prepareActivitySheetSave({ document, sha: 'v1' }, target, {
    type: 'exam', code: task.code, title: task.title, prepared: false, preparationNote,
  });
  assert.deepEqual(saved.document, { ...document, tasks: [{ ...task, preparationNote }] });
  assert.equal(saved.unitDraft, null);
});

test('an exam in a historical registry can add and deselect its Moodle link without changing the format', () => {
  const exam = { id: 'historic-exam', unitCode: 'UT02', type: 'exam', code: '02ex', title: 'Examen anterior' };
  const document = { schemaVersion: 1, moduleCode: 'LM', tasks: [exam] };
  const target = { entry: { moduleCode: 'LM', path: 'LM/tasks.json' }, registryTaskId: exam.id };
  const input = { type: 'exam', code: exam.code, title: exam.title, prepared: false, links: { moodle: moodleExamUrl } };
  const saved = prepareActivitySheetSave({ document, sha: 'v1' }, target, input);
  const [resource] = saved.document.resources;
  assert.deepEqual(saved.document, { ...document, tasks: [{ ...exam, resourceRefs: [resource.id] }], resources: [resource] });
  assert.deepEqual(moduleTasks([{ entry: target.entry, document: saved.document, registry: true }], 'LM', '2099-01-05')
    .find(candidate => candidate.registryTaskId === exam.id).linkResources, { moodle: resource });
  const detached = prepareActivitySheetSave({ document: saved.document, sha: 'v2' }, target, { ...input, resourceIds: [] });
  assert.equal(taskLinkValues(detached.document, detached.document.tasks[0]).moodle, '');
  assert.deepEqual(detached.document.resources, [resource]);
});

test('a material note is independent of its description and retained on creation and removal of the note', () => {
  const document = fixture(), material = document.resources.find(item => item.id === 'ppt');
  material.description = 'Uso didáctico de la PPT';
  const current = active(document);
  current.draft.sessions[0].activities[0].observations = 'Observación pendiente';
  const input = {
    type: material.type, title: material.title, prepared: true, locationKind: 'https',
    location: material.location.url, description: material.description, common: false, taskIds: [],
  };
  const changes = prepareMaterialSheetSave({ document, sha: 'v1' }, entry, material.id, { ...input, preparationNote }, current);
  const expected = structuredClone(document), expectedMaterial = expected.resources.find(item => item.id === material.id);
  expectedMaterial.preparationNote = preparationNote;
  assert.deepEqual(changes.document, expected);
  assert.equal(changes.unitDraft.resources.find(item => item.id === material.id).preparationNote, preparationNote);
  assert.equal(changes.unitDraft.sessions[0].activities[0].observations, 'Observación pendiente');
  const cleared = prepareMaterialSheetSave({ document: changes.document, sha: 'v2' }, entry, material.id, { ...input, preparationNote: '' });
  assert.deepEqual(cleared.document, document);
  const values = preparationValues(document);
  values.resourceChanges.push(updateSheetResource(document, undefined, { ...input, title: 'PPT nueva', preparationNote }, 'new-ppt'));
  const saved = preparePreparationSave({ document, sha: 'v1' }, entry, values, current);
  assert.equal(saved.document.resources.at(-1).preparationNote, preparationNote);
  assert.equal(saved.unitDraft.resources.at(-1).preparationNote, preparationNote);
});
