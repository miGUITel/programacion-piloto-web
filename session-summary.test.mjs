import test from 'node:test';
import assert from 'node:assert/strict';
import { unitSessionSummaries } from './session-summary.mjs';
import { planningSnapshot } from './replanning.mjs';

function example() {
  const part = (id, title, refs = [], planned = '') => ({id, title, planned, taskRefs:refs});
  const lesson = (number, date, parts) => ({id:'s'+number, number, date, state:'',
    activities:parts.map((p,i) => ({...p, start:'09:' + String(i*15).padStart(2,'0'), end:'09:' + (i+1)*15}))});
  const sessions = [
    lesson(1, '2099-01-05', [part('a','I. Fundamentos'),part('b','Práctica',['t'])]),
    lesson(2, '2099-01-07', [part('c','II. Práctica guiada',['t']),part('d','Cierre',['t'])]),
    lesson(3, '2099-01-12', [part('e','III. Revisión en clase',['t'],'Dedicar 10–15 minutos.'),
      part('f','IV. Ideas nuevas'), part('g','V. Tarea siguiente',['u'])])
  ];
  return { schemaVersion:3, module:{code:'LM'}, unit:{code:'UT01',id:'LM-UT01'}, sessions, tasks:[
    { id:'t', title:'Ensayo', code:'0101', approved:true, type:'task', presentation:{sessionId:'s1', activityId:'b'},
      task:{ dueOn:'2099-01-09', correctBy:'2099-01-10' } },
    { id:'u', title:'Propuesta', code:'0102', approved:true, type:'task', presentation:{sessionId:'s3', activityId:'g'} }
  ] };
}

test('summary is a read-only projection of all portions, including reviews before the topic', () => {
  const doc = example();
  doc.sessions[2].activities[0].observations = 'Corregida y entregada. Revisión en clase.';
  doc.sessions[2].importantNotice = 'Pendiente';
  doc.tasks[0].extra = { unchanged:true };
  const old = structuredClone(doc);
  const rows = unitSessionSummaries(doc);
  assert.deepEqual(doc, old);
  assert.deepEqual([...rows.get('s2').items.keys()], ['t']);
  assert.deepEqual([...rows.get('s3').items.keys()], ['u']);
  assert.deepEqual(rows.get('s3').reviews,[{index:0,label:'Revisión 0101 · 10–15 min'}]);
  assert.equal(rows.get('s3').explanation.title,'Ideas nuevas');
  assert.equal(rows.get('s3').explanation.index,1);
  assert.equal(rows.get('s2').deadlines[0].due,'2099-01-09');
  assert.equal(rows.get('s2').deadlines[0].corrected,false);
  assert.equal(rows.get('s3').deadlines.length,0);
  assert.deepEqual(unitSessionSummaries(doc),rows);
});

test('delivery uses the official date and correction requires its own flag', () => {
  const doc = example();
  doc.sessions[0].activities[1].planned='Entrega el 05/01. Revisión futura.';
  doc.sessions[0].activities[1].progress=2;
  doc.sessions[0].state='Impartida';
  doc.tasks[0].task.dueOn='2099-01-12';
  doc.tasks[0].task.corrected=true;
  doc.tasks[1].task = {correctBy:'2099-01-12',publishedOn:'2099-01-12'};
  const rows = unitSessionSummaries(doc);
  assert.equal(rows.get('s1').deadlines.length,0);
  assert.equal(rows.get('s2').deadlines.length,0);
  assert.deepEqual(rows.get('s3').deadlines.map(m=>[m.code,m.due,m.corrected]),[['0101','2099-01-12',true]]);
  delete doc.tasks[0].task.dueOn;
  const next = unitSessionSummaries(doc);
  assert.deepEqual(next.get('s2').deadlines.map(m=>[m.due,m.corrected]),[['',true]]);
});

test('approved history describes the absorbed lesson without moving its content or duplicating a due date', () => {
  const doc=example();
  doc.sessions[1].state='Cancelada';
  const snapshot=planningSnapshot(doc);
  doc.planningChanges=[{id:'one',affectedUnitIds:[doc.unit.id],approvedOn:'2099-01-07',reason:'Example',
    beforeSessions:snapshot,afterSessions:snapshot,addedSessionIds:[],resolutions:[
      {sessionId:'s2', sourceDate:'2099-01-07', outcome:'absorbed', targets:[{unitId:doc.unit.id, sessionId:'s3'}]}]}];
  const rows=unitSessionSummaries(doc);
  assert.match(rows.get('s2').history,/Absorbida en S3/);
  assert.equal(rows.get('s2').items.size,0);
  assert.equal(rows.get('s2').deadlines.length,0);
  assert.equal(rows.get('s1').deadlines[0].due,'2099-01-09');
  doc.sessions[2].state = doc.sessions[0].state = 'Cancelada';
  assert.ok([...unitSessionSummaries(doc).values()].every(r=>!r.deadlines.length));
});

test('explicit links survive reordered arrays, a shifted period, and several exams in one portion', () => {
  const doc=example();
  doc.sessions.reverse();
  const first=doc.sessions[0], activity=first.activities[2];
  for (const id of ['ex1','rec']) {
    doc.tasks.push({id,code:id,title:'Misma prueba',type:'exam',approved:true,presentation:{sessionId:first.id,activityId:activity.id}});
    activity.taskRefs.push(id);
  }
  const rows=unitSessionSummaries(doc);
  assert.deepEqual([...rows.keys()],['s1','s2','s3']);
  assert.deepEqual([...rows.get('s3').items.keys()],['u','ex1','rec']);
  assert.equal(rows.get('s2').deadlines.length,1);
  assert.equal(doc.sessions[0].id,'s3');
});

test('no links from similar names or ambiguous IDs, and a cross-unit reference keeps its owner', () => {
  const doc=example();
  doc.sessions[1].activities=[{id:'h', title:'Tarea 0101 · Ensayo',taskRefs:['foreign','absent']}];
  const entry={path:'LM/UT02.json'};
  const other={module:doc.module, unit:{id:'LM-UT02'}, tasks:[{id:'foreign',code:'0101',title:'Ensayo',type:'task'}]};
  const linked=unitSessionSummaries(doc,[{entry,document:other}]).get('s2');
  assert.deepEqual([...linked.items.keys()],['foreign']);
  assert.equal(linked.items.get('foreign').entry,entry);
  const duplicate={...other,unit:{id:'LM-UT03'}};
  assert.equal(unitSessionSummaries(doc,[{entry,document:other},{document:duplicate}]).get('s2').items.size,0);
});

test('postponement, actual presentation and continuation remain distinct', () => {
  const doc=example();
  const task=doc.tasks[0];
  task.presentationHistory=[{presentation:task.presentation}];
  task.presentation={sessionId:'s3'};
  task.taskPresented=true;
  task.task.presentedSessionId='s2';
  const rows=unitSessionSummaries(doc);
  assert.equal(rows.get('s1').items.get('t').status,'postponed');
  assert.equal(rows.get('s2').items.get('t').status,'presented');
  assert.equal(rows.get('s3').items.get('t').status,'planned');
});

test('legacy portion tracking is never migrated, never mixed with an official list', () => {
  const doc=example();
  doc.schemaVersion=2;
  delete doc.tasks;
  const a=doc.sessions[0].activities[1];
  a.eventType='task';
  a.task={dueOn:'2099-01-12',corrected:true};
  const before=structuredClone(doc);
  const legacy=unitSessionSummaries(doc);
  assert.deepEqual(legacy.get('s3').deadlines.map(m=>[m.code,m.corrected,m.task]),[['Práctica',true,null]]);
  assert.deepEqual(doc,before);
  doc.tasks=[];
  assert.equal(unitSessionSummaries(doc).get('s3').deadlines.length,0);
});

test('free text can describe a review or a topic without identifying a task', () => {
  const doc=example();
  doc.sessions[0].activities=[{id:'a',title:'I. Cuaderno 1 · Tipos y valores',
    planned:'Devolver el feedback del control: explicar los errores.'}];
  doc.tasks=[];
  const row=unitSessionSummaries(doc).get('s1');
  assert.equal(row.explanation.title,'Tipos y valores');
  assert.equal(row.reviews[0].label,'Feedback del control');
  assert.equal(row.items.size,0);
  assert.deepEqual(row.deadlines,[]);
});
