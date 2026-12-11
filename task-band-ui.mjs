import { taskBand } from './task-band.mjs?v=20261211-activity-sheet';

export function renderTaskBand(section, list, document, { isBusy, onOpen }) {
  const band = taskBand(document);
  list.replaceChildren();
  section.hidden = !band.tasks.length && !band.exams.length;
  for (const [kind, items] of [['task', band.tasks], ['exam', band.exams]]) {
    for (const item of items) {
      const exam = kind === 'exam';
      const cell = globalThis.document.createElement('li');
      cell.className = `task-band-cell task-band-${kind}`;
      cell.dataset[exam ? 'examId' : 'taskId'] = item.id;
      const control = globalThis.document.createElement('button');
      control.type = 'button';
      control.id = `task-band-${kind}-${encodeURIComponent(item.id)}`;
      control.classList.add('task-band-tile');
      if (!item.prepared) control.classList.add('task-not-ready');
      control.disabled = isBusy();
      control.textContent = item.label;
      const status = item.prepared ? (exam ? 'Preparado' : 'Preparada') : 'Por preparar';
      control.title = `${exam ? 'Examen' : 'Tarea'} ${item.label} · ${item.title} · ${status}`;
      control.setAttribute('aria-label', control.title);
      control.setAttribute('aria-haspopup', 'dialog');
      control.setAttribute('aria-controls', 'registry-dialog');
      control.addEventListener('click', () => { if (!isBusy()) onOpen(item.id, control.id); });
      cell.append(control);
      list.append(cell);
    }
  }
}
