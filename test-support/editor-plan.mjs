import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Node treats different cache queries as different modules. Simulate errors from
// the same store as the app so the editors exercise their real instanceof checks.
const app = new URL('../app.mjs', import.meta.url);
const corePath = readFileSync(app, 'utf8').match(/from\s+['"](\.\/core\.mjs(?:\?[^'"]*)?)['"]/)?.[1];
assert.ok(corePath, 'Could not locate the store used by Cuaderno');
const core = await import(new URL(corePath, app));
export const { ConflictError, UnknownSaveError } = core;

// A fresh synthetic v2 plan for each editor, independent of the browser QA server.
export function planFixture() {
  const states = ['', 'Impartida', 'Reprogramada', 'Cancelada', '', 'Impartida', 'Reprogramada', ''];
  const periods = [['08:00', '08:25'], ['08:25', '08:50'], ['08:55', '09:10'], ['09:10', '09:30']];
  const sessions = states.map((state, index) => {
    const number = index + 1;
    const id = 'session-' + number;
    return {
      id, number, state, date: '2099-01-' + String(2 * number).padStart(2, '0'),
      activities: periods.map(([start, end], part) => ({
        id: id + '-part-' + part, kind: part ? 'Actividad' : 'Cabecera', start, end,
        title: 'Porción ' + part, planned: 'Texto de prueba\nSegunda línea',
        observations: '', improvements: '', realized: '', pending: '',
        calendar: { uid: id + '-' + part + '@synthetic.invalid' }, extra: { preserve: true }
      }))
    };
  });
  // Keep the older per-activity tracking alongside the official list.
  Object.assign(sessions[0].activities[1], { eventType: 'task', task: { dueOn: sessions[1].date } });
  sessions.at(-1).activities[0].eventType = 'exam';
  const document = {
    schemaVersion: 2, pilot: true, module: { code: 'LM', name: 'Módulo de prueba' },
    unit: { id: 'LM-UT02', code: 'UT02', title: 'Unidad de prueba', preparation: 'ready' },
    provenance: { archivePath: '_archive/synthetic.json', sha256: '0'.repeat(64) },
    sessions,
    tasks: [
      { id: 't1', code: '0201', title: 'Primera tarea', task: { publishedOn: '2026-01-01', unknown: 'conservar' },
        presentation: { sessionId: sessions[0].id, activityId: sessions[0].activities[1].id } },
      { id: 't2', code: '0202', title: 'Segunda tarea',
        presentation: { sessionId: sessions[0].id, activityId: sessions[0].activities[2].id } },
      { id: 't3', code: '0203', title: 'Tercera tarea', task: { dueOn: '2099-01-20' },
        presentation: { sessionId: sessions[2].id } }
    ]
  };
  assert.deepEqual(core.validateDocument(document), []);
  return document;
}
