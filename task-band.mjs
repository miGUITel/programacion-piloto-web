import { visiblePlanTasks } from './task-plan.mjs?v=20261109-common-preparation';

export function taskBandLabel(code) {
  const value = String(code ?? '');
  if (/^\d{4}$/.test(value)) return value.slice(-2);
  if (/^\d{1,2}$/.test(value)) return value.padStart(2, '0');
  return value || 'Sin código';
}

export function taskBand(document) {
  const tasks = [], exams = [];
  const seen = new Set();
  for (const task of visiblePlanTasks(document)) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    const exam = task.type === 'exam';
    const label = exam ? task.code || 'Sin código' : taskBandLabel(task.code);
    (exam ? exams : tasks).push({ id: task.id, title: task.title, label, prepared: task.preparation === 'ready' });
  }
  return { tasks, exams };
}
