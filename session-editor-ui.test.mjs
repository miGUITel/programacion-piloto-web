import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionEditorUI, bindSessionEditRow } from './session-editor-ui.mjs';
import { ConflictError, UnknownSaveError, planFixture } from './test-support/editor-plan.mjs';

function setup() {
  const previous = { document: globalThis.document, window: globalThis.window }, elements = new Map();
  function node(tag = '') {
    return { tag, value: '', disabled: false, open: false, children: [], listeners: {}, classList: { add() {} },
      set id(value) { elements.set(value, this); }, focus() {}, scrollIntoView() {},
      append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; },
      setAttribute(key, value) { this[key] = value; }, addEventListener(type, fn) { this.listeners[type] = fn; },
      setCustomValidity(text) { this.invalid = text; }, reportValidity() { return !this.invalid; },
      showModal() { this.open = true; }, close() { this.open = false; } };
  }
  const el = id => { if (!elements.has(id)) elements.set(id, node()); return elements.get(id); };
  globalThis.document = { getElementById: el, createElement: node };
  globalThis.window = { scrollX: 0, scrollY: 250, getSelection: () => '', confirm: () => true };
  const entry = { path: 'LM/UT02.json', moduleCode: 'LM', unitCode: 'UT02', unitId: 'LM-UT02' };
  let remote = { document: planFixture(), sha: 'v1' }, active = { path: entry.path, sha: remote.sha, savedDocument: structuredClone(remote.document), draft: structuredClone(remote.document) };
  let busy = false, error, readError = false, writes = 0, blockedCalls = 0, returns = 0;
  const store = { async load() { if (readError) throw new Error('Read failed'); return structuredClone(remote); },
    async save(document, sha) { writes++; assert.equal(sha, remote.sha); if (error) throw error; remote = { document: structuredClone(document), sha: `v${writes + 1}` }; return structuredClone(remote); } };
  const ui = createSessionEditorUI({ isBusy: () => busy, setBusy: value => { busy = value; }, canOpen: () => true,
    unitStore: () => store, getActive: () => active, onStateChange() {}, onMessage() {}, onReturn() { returns++; },
    onBlocked() { blockedCalls++; active.blocked = true; }, onSaved(entry, result, prepared) { active = { ...active, savedDocument: result.document, sha: result.sha, draft: prepared.unitDraft }; } });
  return { el, node, ui, get active() { return active; }, get remote() { return remote; }, get writes() { return writes; }, get blockedCalls() { return blockedCalls; }, get returns() { return returns; },
    error(value) { error = value; }, readError(value) { readError = value; },
    open: () => ui.open(entry, remote.document.sessions[0].id),
    change(id, value) { el(id).value = value; el(id).listeners.input(); },
    submit: () => el('session-editor-form').listeners.submit({ preventDefault() {} }),
    close: () => el('session-editor-cancel').listeners.click(), cleanup() { Object.assign(globalThis, previous); } };
}
test('independent form confirms titles and multiline descriptions, keeps notes pending and supports reopening', async () => {
  const h = setup();
  try {
    h.active.draft.sessions[0].activities[0].observations = 'Pendiente local';
    await h.open(); h.change('session-text-title-0', 'Título <literal>'); h.change('session-text-planned-0', 'Línea 1\nLínea 2');
    await h.submit(); assert.equal(h.writes, 1); assert.equal(h.ui.hasPending(), false);
    assert.equal(h.active.draft.sessions[0].activities[0].observations, 'Pendiente local');
    assert.notEqual(h.remote.document.sessions[0].activities[0].observations, 'Pendiente local');
    assert.equal(h.remote.document.sessions[0].activities[0].planned, 'Línea 1\nLínea 2');
    assert.equal(h.ui.isOpen(), false); assert.equal(h.returns, 1);
    await h.submit(); assert.equal(h.writes, 1);
    await h.open(); assert.equal(h.el('session-text-title-0').value, 'Título <literal>');
    assert.equal(h.el('session-text-planned-0').value, 'Línea 1\nLínea 2');
  } finally { h.cleanup(); }
});
test('cancel, empty title and failed initial read never write or discard Unit notes', async () => {
  const h = setup();
  try {
    h.readError(true); await h.open(); assert.equal(h.ui.isOpen(), false); h.readError(false);
    const before = structuredClone(h.active); await h.open(); h.change('session-text-title-0', '  '); await h.submit(); assert.equal(h.writes, 0);
    h.change('session-text-title-0', 'Cambio'); globalThis.window.confirm = () => false; h.close(); assert.equal(h.ui.hasPending(), true);
    globalThis.window.confirm = () => true; h.close(); assert.equal(h.ui.isOpen(), false); assert.equal(h.writes, 0); assert.deepEqual(h.active, before); assert.equal(h.returns, 1);
  } finally { h.cleanup(); }
});
test('conflict and uncertain result preserve both drafts and block every resubmit', async () => {
  for (const error of [new ConflictError(), new UnknownSaveError('test')]) {
    const h = setup();
    try {
      h.active.draft.sessions[0].activities[0].observations = 'Nota'; await h.open(); h.change('session-text-title-0', 'Conservar'); h.error(error);
      await h.submit(); await h.submit(); assert.equal(h.writes, 1); assert.equal(h.blockedCalls, 1);
      assert.equal(h.el('session-text-title-0').value, 'Conservar'); assert.equal(h.active.draft.sessions[0].activities[0].observations, 'Nota');
      assert.equal(h.ui.isOpen(), true); assert.equal(h.ui.hasPending(), true); assert.equal(h.el('session-editor-save').disabled, true); assert.equal(h.el('session-editor-download').hidden, false);
    } finally { h.cleanup(); }
  }
});
test('free row opens once; controls, labels, selection and other mouse buttons keep their action', () => {
  const h = setup();
  try {
    const row = h.node(); let opens = 0; bindSessionEditRow(row, () => opens++);
    const click = target => row.listeners.click({ target, button: 0 });
    click({ closest: () => null }); assert.equal(opens, 1);
    for (const tag of ['button', 'input', 'select', 'label', 'a', 'textarea', 'summary']) {
      click({ closest: selector => { assert.ok(selector.includes(tag)); return {}; } });
    }
    globalThis.window.getSelection = () => 'Texto seleccionado'; click({ closest: () => null }); assert.equal(opens, 1);
    globalThis.window.getSelection = () => ''; row.listeners.click({ target: { closest: () => null }, button: 2 }); assert.equal(opens, 1);
  } finally { h.cleanup(); }
});
