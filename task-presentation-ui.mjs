const $ = id => document.getElementById(id);
import { presentationDefaults } from './task-cycle.mjs?v=20261109-common-preparation';

/** A modal draft only. Nothing changes until every required date is confirmed. */
export function createTaskPresentationUI({ onConfirm, onClose }) {
  let pending = null;
  let inputs = [];
  function clear() {
    pending = null; inputs = [];
    $('presentation-items').replaceChildren();
    $('presentation-error').textContent = '';
    $('presentation-dialog').close();
  }
  function close() { const focusId = pending?.focusId; clear(); onClose(focusId); }
  $('presentation-cancel').addEventListener('click', close);
  $('presentation-dialog').addEventListener('cancel', event => { event.preventDefault(); close(); });
  $('presentation-form').addEventListener('submit', event => {
    event.preventDefault();
    if (!pending || !$('presentation-form').reportValidity()) return;
    const values = inputs.map(item => ({ id: item.id, presentedOn: item.presented.value, dueOn: item.due.value, correctBy: item.notice.value }));
    if (!onConfirm(pending, values)) { $('presentation-error').textContent = 'La tarea ha cambiado o alguna fecha no es válida. Cancela y revisa la sesión.'; return; }
    close();
  });
  return { isOpen: () => $('presentation-dialog').open, clear,
    open(context, targets, session) {
      if (!targets.length) return;
      clear(); pending = context;
      inputs = targets.map(target => {
        const section = document.createElement('section'); section.className = 'presentation-item';
        const heading = document.createElement('h3');
        heading.textContent = target === session ? session.activities[0].title : target.title; section.append(heading);
        const controls = document.createElement('div'); controls.className = 'task-date-inputs';
        function dateInput(text, value) {
          const label = document.createElement('label'); label.textContent = text;
          const input = document.createElement('input'); input.type = 'date'; input.required = true; input.value = value || '';
          label.append(input); controls.append(label); return input;
        }
        const defaults = presentationDefaults(target);
        const presented = dateInput('Presentada', defaults.presentedOn);
        const due = dateInput('Entrega', defaults.dueOn);
        const notice = dateInput('Corregir', defaults.correctBy);
        section.append(controls); $('presentation-items').append(section);
        return { id: target.id, presented, due, notice };
      });
      $('presentation-dialog').showModal(); inputs[0].due.focus();
    }
  };
}

export function chooseSessionItem({ title, help = '', tasks = [], itemLabel = 'Tarea', actions = [], focusId, onChoose }) {
  const dialog = $('session-task-dialog');
  const form = $('session-task-form');
  const select = $('session-task-select');
  const cancel = $('session-task-cancel');
  const actionList = $('session-task-actions');
  $('session-task-title').textContent = title;
  $('session-task-help').textContent = help;
  $('session-task-help').hidden = !help;
  $('session-task-label').textContent = itemLabel;
  $('session-task-choice').hidden = !tasks.length;
  select.disabled = !tasks.length;
  $('session-task-continue').hidden = !tasks.length;
  cancel.textContent = tasks.length || actions.length ? 'Cancelar' : 'Cerrar';
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = `Elige ${itemLabel === 'Examen' ? 'un examen' : 'una tarea'}`;
  select.replaceChildren(empty);
  for (const task of tasks) {
    const option = document.createElement('option');
    option.value = task.id;
    option.textContent = `${task.code || 'Sin código'} · ${task.title}`;
    select.append(option);
  }
  if (tasks.length === 1) select.value = tasks[0].id;
  function close() {
    dialog.close();
    actionList.replaceChildren();
    form.onsubmit = null;
    cancel.onclick = null;
    dialog.oncancel = null;
    $(focusId)?.focus({ preventScroll: true });
  }
  actionList.hidden = !actions.length;
  for (const { label, run } of actions) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'button'; button.textContent = label;
    button.addEventListener('click', () => { close(); void run(); });
    actionList.append(button);
  }
  cancel.onclick = close;
  dialog.oncancel = event => { event.preventDefault(); close(); };
  form.onsubmit = event => {
    event.preventDefault();
    const task = tasks.find(item => item.id === select.value);
    if (!task) return;
    close();
    void onChoose(task);
  };
  dialog.showModal();
  (tasks.length ? select : actionList.firstElementChild ?? cancel).focus();
}
