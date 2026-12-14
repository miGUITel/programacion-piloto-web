import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskRegistryUI } from './task-registry-ui.mjs';
import { moduleTasks } from './module-views.mjs';
import { ConflictError, UnknownSaveError, planFixture } from './test-support/editor-plan.mjs';

// A small DOM double exercises real form handlers without a browser or credentials.
function setup() {
  const previous = { document: globalThis.document, window: globalThis.window };
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, { value: '', checked: false, open: false, disabled: false, listeners: {},
      addEventListener(type, handler) { this.listeners[type] = handler; },
      setCustomValidity() {}, reportValidity() { return !this.required || Boolean(this.value); },
      showModal() { this.open = true; }, close() { this.open = false; } });
    return elements.get(id);
  }
  globalThis.document = { getElementById: element };
  globalThis.window = { confirm: () => true };
  const entry = { moduleCode: 'LM', unitCode: 'UT02', unitId: 'LM-UT02', path: 'LM/UT02.json' };
  let remote = { document: planFixture(), sha: 'v1' }, busy = false, error = null, readError = false, blockedCalls = 0, writes = 0, savedCalls = 0, restored = 0;
  let active = { path: entry.path, sha: remote.sha, savedDocument: structuredClone(remote.document), draft: structuredClone(remote.document) };
  const row = moduleTasks([{ entry, document: remote.document }])[0];
  const store = { load: async () => { if (readError) throw new Error('read failed'); return structuredClone(remote); }, save: async (doc, sha) => {
    writes++; assert.equal(sha, remote.sha); if (error) throw error;
    remote = { document: structuredClone(doc), sha: 'v' + (writes + 1) }; return structuredClone(remote);
  } };
  const ui = createTaskRegistryUI({ isBusy: () => busy, setBusy: value => busy = value, canOpen: () => true,
    onChange() {}, onStateChange() {}, unitStore: () => store, getActive: () => active,
    onBlocked() { blockedCalls++; active.blocked = true; },
    onSaved(task, result, prepared) { savedCalls++; if (task.entry.path === active.path) active = { ...active, sha: result.sha, savedDocument: result.document, draft: prepared.unitDraft }; },
    capturePosition: () => ({ test: true }), restorePosition() { restored++; } });
  ui.connect('synthetic');
  return { ui, row, el: element, get active() { return active; }, get remote() { return remote; },
    get writes() { return writes; }, get savedCalls() { return savedCalls; }, get blockedCalls() { return blockedCalls; }, get restored() { return restored; },
    error(value) { error = value; }, readError(value) { readError = value; },
    async submit() { await element('registry-form').listeners.submit({ preventDefault() {} }); },
    cleanup() { globalThis.document = previous.document; globalThis.window = previous.window; } };
}

test('task form saves separately, rebases the active draft, then closes without losing the return position', async () => {
  const h = setup();
  try {
    h.active.draft.sessions[0].activities[0].observations = 'Keep pending';
    await h.ui.open(h.row, 'presented', true);
    assert.equal(h.el('registry-dialog').open, true);
    assert.ok(h.el('registry-dueOn').value); assert.equal(h.el('registry-dueOn').value, h.el('registry-presentedOn').value);
    await h.submit();
    assert.equal(h.writes, 1); assert.equal(h.savedCalls, 1);
    assert.notEqual(h.remote.document.sessions[0].activities[0].observations, 'Keep pending');
    assert.equal(h.active.draft.sessions[0].activities[0].observations, 'Keep pending');
    assert.equal(h.active.draft.tasks[0].taskPresented, true);
    assert.equal(h.ui.hasPending(), false); assert.equal(h.el('registry-save').disabled, true);
    assert.equal(h.ui.isOpen(), false); assert.equal(h.restored, 1);
  } finally { h.cleanup(); }
});

test('task form allows edits in another source despite pending notes or a blocked Unit draft', async () => {
  const h = setup();
  try {
    h.active.path = 'SR/UT03.json'; h.active.blocked = true;
    const before = structuredClone(h.active);
    await h.ui.open(h.row, 'corrected', true); await h.submit();
    assert.equal(h.writes, 1); assert.deepEqual(h.active, before);
  } finally { h.cleanup(); }
});

test('a same-field local conflict sends nothing and preserves both form and Unit values', async () => {
  const h = setup();
  try {
    h.active.draft.tasks[0].task.dueOn = '2026-11-01';
    await h.ui.open(h.row); h.el('registry-dueOn').value = '2026-11-02'; await h.submit();
    assert.equal(h.writes, 0); assert.equal(h.ui.hasPending(), true);
    assert.match(h.el('registry-message').textContent, /dos cambios distintos/);
    assert.equal(h.active.draft.tasks[0].task.dueOn, '2026-11-01');
    assert.equal(h.el('registry-dueOn').value, '2026-11-02');
  } finally { h.cleanup(); }
});

test('remote conflict and uncertain responses block resubmit and preserve both drafts even if rereading fails', async () => {
  for (const error of [new ConflictError(), new UnknownSaveError('synthetic')]) {
    const h = setup();
    try {
      h.active.draft.sessions[0].activities[0].observations = 'pending note';
      h.error(error); await h.ui.open(h.row, 'corrected', true); await h.submit();
      assert.equal(h.writes, 1); assert.equal(h.savedCalls, 0); assert.equal(h.blockedCalls, 1);
      assert.equal(h.ui.isOpen(), true); assert.equal(h.el('registry-save').disabled, true); assert.equal(h.el('registry-corrected').checked, true);
      assert.equal(h.active.draft.sessions[0].activities[0].observations, 'pending note');
      await h.submit(); assert.equal(h.writes, 1);
      h.readError(true); await h.el('registry-reload').listeners.click();
      assert.equal(h.el('registry-corrected').checked, true); assert.equal(h.ui.hasPending(), true);
      assert.equal(h.el('registry-save').disabled, true);
    } finally { h.cleanup(); }
  }
});

test('cancel keeps or discards only the task form and never changes the Unit draft', async () => {
  const h = setup();
  try {
    const before = structuredClone(h.active);
    await h.ui.open(h.row, 'corrected', true);
    globalThis.window.confirm = () => false; h.el('registry-close').listeners.click();
    assert.equal(h.ui.isOpen(), true); assert.equal(h.ui.hasPending(), true);
    globalThis.window.confirm = () => true; h.el('registry-close').listeners.click();
    assert.equal(h.ui.isOpen(), false); assert.deepEqual(h.active, before); assert.equal(h.writes, 0);
  } finally { h.cleanup(); }
});
