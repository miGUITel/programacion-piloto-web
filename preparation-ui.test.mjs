import test from 'node:test';
import assert from 'node:assert/strict';
import { createPreparationUI } from './preparation-ui.mjs';
import { createPreparationItemUI } from './preparation-item-ui.mjs';
import { ConflictError, UnknownSaveError, planFixture } from './test-support/editor-plan.mjs';

function setup(options = {}) {
  const previous = { document: globalThis.document, window: globalThis.window }, elements = new Map();
  function node(tag = '') {
    return { tag, dataset:{}, value: '', disabled: false, open: false, children: [], listeners: {},
      set id(value) { elements.set(value, this); }, focus() {}, scrollIntoView() {},
      removeAttribute(key) { delete this[key]; }, setCustomValidity(message) { this.invalid = message; },
      append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children = items; },
      setAttribute(key, value) { this[key] = value; }, addEventListener(type, fn) { this.listeners[type] = fn; },
      showModal() { this.open = true; }, close() { this.open = false; },
      querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; },
      querySelectorAll(selector) {
        const tags = selector.split(',').map(tag => tag.trim());
        return this.children.flatMap(child => {
          if (typeof child !== 'object') return [];
          const matches = tags.includes(child.tag) || (tags.includes('input:checked') && child.tag === 'input' && child.checked);
          return [...(matches ? [child] : []), ...child.querySelectorAll(selector)];
        });
      }
    };
  }
  const el = id => { if (!elements.has(id)) elements.set(id, node()); return elements.get(id); };
  el('registry-preparation-material').append(node('details'));
  globalThis.document = { getElementById: el, createElement: node, createTextNode: text => text, querySelectorAll: () => [] };
  globalThis.window = { scrollX: 0, scrollY: 0, confirm: () => true, scrollTo() {} };
  const entry = { path: 'LM/UT02.json', moduleCode: 'LM', unitCode: 'UT02', unitId: 'LM-UT02' };
  let remote = { document: planFixture(), sha: 'v1' }, busy = false, writes = 0, error = null, readError = false, blocked = 0;
  let active = { path: entry.path, sha: remote.sha, savedDocument: structuredClone(remote.document), draft: structuredClone(remote.document) };
  const store = { async load() { if (readError) throw new Error('Read failed'); return structuredClone(remote); },
    async save(document, sha) { writes++; assert.equal(sha, remote.sha); if (error) throw error; remote = { document: structuredClone(document), sha: 'v' + (writes + 1) }; return structuredClone(remote); } };
  const itemEditor = createPreparationItemUI({ isBusy: () => busy, onStateChange() { ui.availability(); } });
  const ui = createPreparationUI({ itemEditor, getState: () => ({ catalog: null }), getActive: () => active, unitStore: () => store,
    isBusy: () => busy, setBusy: value => busy = value, canOpen: () => true, onStateChange() {}, onMessage() {}, onRetry() {},
    onBlocked() { blocked++; active.blocked = true; }, onSaved(target, result, prepared) { if (active.path === target.path) active = { ...active, sha: result.sha, savedDocument: result.document, draft: prepared.unitDraft }; }, ...options });
  return { el, ui, entry, get remote() { return remote; }, get active() { return active; }, get writes() { return writes; }, get blocked() { return blocked; },
    error(value) { error = value; }, readError(value) { readError = value; },
    startItem(type, code, title) {
      const add = el('preparation-add-item');
      assert.equal(add.disabled, false);
      add.listeners.click({ currentTarget: add });
      assert.equal(el('registry-dialog').open, true);
      const selector = el('preparation-new-type');
      assert.ok(selector.children.some(option => option.value === type));
      selector.value = type;
      selector.listeners.change();
      el('preparation-new-code').value = code;
      el('preparation-new-title').value = title;
      el('registry-form').listeners.input();
    },
    applyItem() {
      assert.equal(el('registry-save').disabled, false);
      return el('registry-form').listeners.submit({ preventDefault() {} });
    },
    change(value = 'Listo') { const select = el('preparation-fields').querySelectorAll('select')[0]; select.value = value; select.listeners.change(); },
    submit: () => el('preparation-form').listeners.submit({ preventDefault() {} }),
    cleanup() { Object.assign(globalThis, previous); } };
}

test('deletion can be cancelled or undone and only reaches storage on Save preparation', async () => {
  const h = setup();
  try {
    h.active.draft.sessions[0].activities[0].observations = 'Conservar'; await h.ui.open(h.entry);
    const remove = () => h.el('preparation-task-lists').querySelectorAll('button').find(b => b.textContent === 'Eliminar').listeners.click();
    globalThis.window.confirm = () => false; remove(); assert.equal(h.ui.hasPending(), false);
    globalThis.window.confirm = () => true; remove(); assert.equal(h.writes, 0); assert.equal(h.remote.document.tasks.length, 3);
    h.el('preparation-task-lists').querySelectorAll('button').find(b => b.textContent === 'Deshacer').listeners.click(); assert.equal(h.ui.hasPending(), false);
    remove(); await h.submit(); assert.equal(h.writes, 1); assert.equal(h.remote.document.tasks.length, 2); assert.equal(h.active.draft.tasks.length, 2);
    assert.equal(h.active.draft.sessions[0].activities[0].observations, 'Conservar'); assert.equal(h.ui.hasPending(), false);
  } finally { h.cleanup(); }
});

test('linked removal warns about sessions, cancels or undoes cleanly, then keeps pending notes on save', async () => {
  const h = setup();
  try {
    const id=h.remote.document.tasks[0].id,sessionCount=h.remote.document.sessions.length;
    for(const doc of [h.remote.document,h.active.savedDocument,h.active.draft]) {
      doc.sessions[0].activities[0].taskRefs=[id];doc.sessions[1].activities[0].taskRefs=[id];
    }
    h.active.draft.sessions[0].activities[0].observations='Nota pendiente';
    await h.ui.open(h.entry);
    const remove=()=>h.el('preparation-task-lists').querySelectorAll('button').find(b=>b['aria-label']?.includes('Eliminar tarea '+h.remote.document.tasks[0].code)).listeners.click();
    let warning='';globalThis.window.confirm=text=>{warning=text;return false;};remove();
    assert.match(warning,/S1/);assert.match(warning,/S2/);assert.match(warning,/notas y recursos/);assert.equal(h.ui.hasPending(),false);
    globalThis.window.confirm=()=>true;remove();assert.equal(h.writes,0);
    h.el('preparation-task-lists').querySelectorAll('button').find(b=>b.textContent==='Deshacer').listeners.click();assert.equal(h.ui.hasPending(),false);
    remove();await h.submit();assert.equal(h.writes,1);
    assert.ok(!h.remote.document.tasks.some(t=>t.id===id));
    assert.ok(!h.remote.document.sessions.some(s=>s.activities.some(a=>a.taskRefs?.includes(id))));
    assert.equal(h.active.draft.sessions[0].activities[0].observations,'Nota pendiente');
    assert.notEqual(h.remote.document.sessions[0].activities[0].observations,'Nota pendiente');
    assert.equal(h.remote.document.sessions.length,sessionCount);
  } finally { h.cleanup(); }
});

test('deleting an unsaved addition cancels it without creating a persistent change', async () => {
  const h = setup();
  try {
    await h.ui.open(h.entry);
    h.startItem('exam', '02', 'Ficticio');
    await h.applyItem();
    assert.equal(h.el('registry-dialog').open, false);
    assert.equal(h.ui.hasPending(), true);
    assert.equal(h.writes, 0);
    h.el('preparation-task-lists').querySelectorAll('button').find(b => b['aria-label']?.includes('Eliminar examen 02')).listeners.click();
    assert.equal(h.ui.hasPending(), false); await h.submit(); assert.equal(h.writes, 0);
  } finally { h.cleanup(); }
});

test('failed deletions keep the pending removal and notes and block blind retries', async () => {
  for (const error of [new ConflictError(), new UnknownSaveError('synthetic')]) {
    const h = setup();
    try {
      h.active.draft.sessions[0].activities[0].observations = 'Conservar'; await h.ui.open(h.entry);
      h.el('preparation-task-lists').querySelectorAll('button').find(b => b.textContent === 'Eliminar').listeners.click();
      h.error(error); await h.submit(); await h.submit();
      assert.equal(h.writes, 1); assert.equal(h.ui.hasPending(), true); assert.equal(h.remote.document.tasks.length, 3);
      assert.equal(h.active.draft.sessions[0].activities[0].observations, 'Conservar');
      assert.ok(h.el('preparation-task-lists').querySelectorAll('button').some(b => b.textContent === 'Deshacer'));
    } finally { h.cleanup(); }
  }
});

test('cross-unit references are checked both when deleting and immediately before saving', async () => {
  let issue = 'Vínculo en otra UT'; const h = setup({ removalIssue: () => issue });
  try {
    await h.ui.open(h.entry); const remove = () => h.el('preparation-task-lists').querySelectorAll('button').find(b => b.textContent === 'Eliminar').listeners.click();
    remove(); assert.equal(h.ui.hasPending(), false); assert.match(h.el('preparation-message').textContent, /Vínculo/);
    issue = ''; remove(); issue = 'Revisar vínculo'; await h.submit(); assert.equal(h.writes, 0); assert.equal(h.ui.hasPending(), true);
  } finally { h.cleanup(); }
});

test('preparation form saves independently and preserves pending notes in the active Unit', async () => {
  const h = setup();
  try {
    h.active.draft.sessions[0].activities[0].observations = 'Nota pendiente';
    await h.ui.open(h.entry); h.change(); await h.submit();
    assert.equal(h.writes, 1); assert.equal(h.ui.hasPending(), false);
    assert.equal(h.el('preparation-save').disabled, true);
    assert.equal(h.active.draft.sessions[0].activities[0].observations, 'Nota pendiente');
    assert.notEqual(h.remote.document.sessions[0].activities[0].observations, 'Nota pendiente');
    assert.equal(h.remote.document.unit.resourcePreparation.ppt, 'Listo');
    assert.equal(h.ui.isOpen(), false);
  } finally { h.cleanup(); }
});

test('adding to the preparation form stays local until saved and keeps notes and task tracking pending', async () => {
  const h = setup();
  try {
    h.active.draft.sessions[0].activities[0].observations = 'Conservar nota';
    h.active.draft.tasks[0].task.dueOn = '2099-01-17';
    const savedTracking = structuredClone(h.remote.document.tasks[0].task);
    await h.ui.open(h.entry);
    h.startItem('task', '0299', 'Nueva <tarea>');
    assert.equal(h.ui.hasPending(), true); assert.equal(h.el('preparation-save').disabled, true);
    await h.submit(); assert.equal(h.writes, 0);
    await h.applyItem();
    assert.equal(h.el('registry-dialog').open, false);
    assert.equal(h.el('registry-preparation-fields').hidden, true); assert.equal(h.writes, 0);
    assert.equal(h.el('preparation-save').disabled, false); await h.submit();
    assert.equal(h.remote.document.tasks.at(-1).title, 'Nueva <tarea>'); assert.equal(h.remote.document.tasks.at(-1).approved, true);
    assert.equal(h.remote.document.tasks.at(-1).preparation, 'draft'); assert.equal(h.remote.document.tasks.at(-1).presentation, undefined);
    assert.equal(h.active.draft.tasks[0].task.dueOn, '2099-01-17');
    assert.deepEqual(h.remote.document.tasks[0].task, savedTracking);
    assert.equal(h.active.draft.sessions[0].activities[0].observations, 'Conservar nota'); assert.notEqual(h.remote.document.sessions[0].activities[0].observations, 'Conservar nota');
  } finally { h.cleanup(); }
});

test('cancelled additions and duplicate codes never create a task, and uncertain saves keep added elements', async () => {
  const h = setup();
  try {
    await h.ui.open(h.entry); const initial = h.remote.document.tasks.length;
    h.startItem('task', h.remote.document.tasks[0].code, 'Duplicada');
    await h.applyItem();
    assert.match(h.el('registry-preparation-error').textContent, /Ya existe/);
    assert.equal(h.el('registry-dialog').open, true);
    h.el('registry-close').listeners.click();
    assert.equal(h.ui.hasPending(), false); assert.equal(h.remote.document.tasks.length, initial);
    assert.equal(h.writes, 0);
    h.startItem('task', '0299', 'Conservar nueva');
    await h.applyItem();
    h.error(new UnknownSaveError('synthetic')); await h.submit();
    assert.equal(h.writes, 1); assert.equal(h.ui.hasPending(), true); assert.equal(h.el('preparation-save').disabled, true);
    assert.equal(h.el('preparation-task-lists').querySelectorAll('input').length, initial + 1);
    await h.submit(); assert.equal(h.writes, 1); assert.equal(h.remote.document.tasks.length, initial);
  } finally { h.cleanup(); }
});

test('preparation form can save another unit without changing the active unit or its notes', async () => {
  const h = setup();
  try {
    h.active.path = 'SR/UT03.json'; h.active.blocked = true; const before = structuredClone(h.active);
    await h.ui.open(h.entry); h.change(); await h.submit();
    assert.equal(h.writes, 1); assert.deepEqual(h.active, before);
  } finally { h.cleanup(); }
});

test('conflict and uncertain save retain both drafts and block resend even when reread fails', async () => {
  for (const error of [new ConflictError(), new UnknownSaveError('synthetic')]) {
    const h = setup();
    try {
      h.active.draft.sessions[0].activities[0].observations = 'Conservar';
      h.error(error); await h.ui.open(h.entry); h.change(); await h.submit();
      assert.equal(h.ui.isOpen(), true); assert.equal(h.writes, 1); assert.equal(h.blocked, 1); assert.equal(h.ui.hasPending(), true);
      assert.equal(h.el('preparation-save').disabled, true); await h.submit(); assert.equal(h.writes, 1);
      h.readError(true); await h.el('preparation-reload').listeners.click();
      assert.equal(h.ui.hasPending(), true); assert.equal(h.el('preparation-fields').querySelectorAll('select')[0].value, 'Listo');
      assert.equal(h.active.draft.sessions[0].activities[0].observations, 'Conservar');
      assert.equal(h.el('preparation-save').disabled, true);
    } finally { h.cleanup(); }
  }
});

test('closing preparation can keep or discard its own marks without saving or changing Unit', async () => {
  const h = setup();
  try {
    const before = structuredClone(h.active); await h.ui.open(h.entry); h.change();
    globalThis.window.confirm = () => false; h.el('preparation-close').listeners.click(); assert.equal(h.ui.isOpen(), true);
    globalThis.window.confirm = () => true; h.el('preparation-close').listeners.click();
    assert.equal(h.ui.isOpen(), false); assert.equal(h.ui.hasPending(), false); assert.equal(h.writes, 0); assert.deepEqual(h.active, before);
  } finally { h.cleanup(); }
});
