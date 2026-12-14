import test from 'node:test';
import assert from 'node:assert/strict';
import { createResourcesUI } from './resources-ui.mjs';
import { renderPrivateMarkdown } from './private-markdown.mjs';
import { ConflictError, UnknownSaveError, planFixture } from './test-support/editor-plan.mjs';
function setup() {
  const previous={document:globalThis.document,window:globalThis.window},elements=new Map();
  function node(tag='',text='') {return {tag,textContent:text,value:'',hidden:false,checked:false,disabled:false,open:false,children:[],listeners:{},
    append(...nodes){this.children.push(...nodes);},replaceChildren(...nodes){this.children=nodes;},setAttribute(key,value){this[key]=value;},addEventListener(type,fn){this.listeners[type]=fn;},focus(){},showModal(){this.open=true;},close(){this.open=false;},
    querySelectorAll(selector){const all=[];function walk(parent){for(const child of parent.children){if(selector==='input:checked'&&child.tag==='input'&&child.checked)all.push(child);walk(child);}}walk(this);return all;}};}
  const el=id=>{if(!elements.has(id))elements.set(id,node());return elements.get(id);};
  globalThis.document={getElementById:el,createElement:node,createTextNode:text=>node('#text',text)};globalThis.window={scrollX:0,scrollY:200,confirm:()=>true,scrollTo(){}};
  el('resource-form').hidden=true;
  const entry={moduleCode:'LM',unitCode:'UT02',unitId:'LM-UT02',path:'LM/UT02.json'};
  let remote={document:planFixture(),sha:'v1'},active={path:entry.path,sha:'v1',savedDocument:structuredClone(remote.document),draft:structuredClone(remote.document)},busy=false,error=null,writes=0,blocked=0,moduleWrites=0;
  let moduleRemote={document:{schemaVersion:1,kind:'module-resources',moduleCode:'LM',resources:[]},sha:null}, privateMissing=false;
  const source={load:async()=>structuredClone(remote),save:async(document,sha)=>{writes++;if(error)throw error;assert.equal(sha,remote.sha);remote={document:structuredClone(document),sha:'v'+(writes+1)};return structuredClone(remote);}};
  const moduleSource={load:async()=>structuredClone(moduleRemote),save:async(document,sha)=>{moduleWrites++;assert.equal(sha,moduleRemote.sha);moduleRemote={document:structuredClone(document),sha:'m'+moduleWrites};return structuredClone(moduleRemote);}};
  const ui=createResourcesUI({getState:()=>({entry,document:active.draft}),getActive:()=>active,getConnection:()=>({forModuleResources:()=>moduleSource,loadPrivateResource:async()=>{if(privateMissing)throw Error();return {content:'# Objetivos\n\n**Docente**\n<script>literal</script>',sha:'private1'};}}),unitStore:()=>source,isBusy:()=>busy,setBusy:value=>{busy=value;},canOpen:()=>true,onStateChange(){},onMessage(){},onBlocked(){blocked++;active.blocked=true;},onSaved(entry,result,prepared){active={...active,savedDocument:result.document,draft:prepared.unitDraft,sha:result.sha};}});
  function buttons(root,text){const found=[];function walk(n){if(n.tag==='button'&&n.textContent===text)found.push(n);n.children.forEach(walk);}walk(root);return found;}
  const click=async id=>el(id).listeners.click?.();
  const add=async(type='assignment',title='Enunciado',location='https://example.org/tarea.html')=>{await click('resource-add');el('resource-title').value=title;el('resource-type').value=type;el('resource-location-kind').value=type==='guide'?'github':'https';el('resource-location').value=location;await click('resource-apply');};
  return {ui,el,node,buttons,click,add,get active(){return active;},get remote(){return remote;},get writes(){return writes;},get blocked(){return blocked;},get moduleRemote(){return moduleRemote;},get moduleWrites(){return moduleWrites;},error:value=>error=value,missing:value=>privateMissing=value,save:()=>el('resources-save-form').listeners.submit({preventDefault(){}}),cleanup(){Object.assign(globalThis,previous);}};
}
test('resource UI adds and associates references, saves independently, closes on confirmation and preserves pending notes',async()=>{
  const h=setup();try{
    h.active.draft.sessions[0].activities[0].observations='Nota local';await h.ui.open();await h.click('resource-add');h.el('resource-title').value='Enunciado de prueba';h.el('resource-location').value='https://example.org/tarea.html';h.el('resource-task-options').children[0].children[0].checked=true;await h.click('resource-apply');assert(h.ui.hasPending());await h.save();
    assert.equal(h.writes,1);assert.equal(h.ui.isOpen(),false);assert.equal(h.remote.document.resources[0].title,'Enunciado de prueba');assert.deepEqual(h.remote.document.tasks[0].resourceRefs,[h.remote.document.resources[0].id]);assert.equal(h.active.draft.sessions[0].activities[0].observations,'Nota local');assert.notEqual(h.remote.document.sessions[0].activities[0].observations,'Nota local');
    await h.ui.open();assert.equal(h.ui.hasPending(),false);await h.click('resource-add');h.el('resource-title').value='Sin guardar';await h.click('resources-cancel');assert.equal(h.writes,1);assert.equal(h.ui.isOpen(),false);
  }finally{h.cleanup();}
});
test('resource UI edits, removes, undoes before saving and persists removal without deleting original files',async()=>{
  const h=setup();try{
    await h.ui.open();await h.add();await h.save();await h.ui.open();h.buttons(h.el('resources-editor-list'),'Editar')[0].listeners.click();h.el('resource-title').value='Renombrado';await h.click('resource-apply');await h.save();assert.equal(h.remote.document.resources[0].title,'Renombrado');
    await h.ui.open();h.buttons(h.el('resources-editor-list'),'Eliminar')[0].listeners.click();h.buttons(h.el('resources-editor-list'),'Deshacer')[0].listeners.click();assert.equal(h.ui.hasPending(),false);h.buttons(h.el('resources-editor-list'),'Eliminar')[0].listeners.click();await h.save();assert.deepEqual(h.remote.document.resources,[]);assert.equal(h.writes,3);
  }finally{h.cleanup();}
});
test('conflicts and uncertain writes retain resource and Unit drafts and block resending',async()=>{
  for(const error of [new ConflictError(),new UnknownSaveError('lost')]){const h=setup();try{h.active.draft.unit.notes='Pendiente';await h.ui.open();await h.add();h.error(error);await h.save();assert.equal(h.writes,1);assert(h.ui.isOpen());assert(h.ui.hasPending());assert.equal(h.blocked,1);assert.equal(h.active.draft.unit.notes,'Pendiente');await h.save();assert.equal(h.writes,1);assert.equal(h.el('resources-download').hidden,false);}finally{h.cleanup();}}
});
test('editing preserves unknown location metadata and unspecified audience; undo restores association order exactly',async()=>{
  const h=setup();try{
    const resources=['first','middle','last'].map(id=>({id,type:'assignment',title:id,location:{kind:'https',url:`https://example.org/${id}`,extension:{keep:0}}}));
    for(const doc of [h.remote.document,h.active.savedDocument,h.active.draft]) {doc.resources=structuredClone(resources);doc.tasks[0].resourceRefs=['first','middle','last'];}
    await h.ui.open();h.buttons(h.el('resources-editor-list'),'Eliminar')[1].listeners.click();h.buttons(h.el('resources-editor-list'),'Deshacer')[0].listeners.click();assert.equal(h.ui.hasPending(),false);
    h.buttons(h.el('resources-editor-list'),'Editar')[1].listeners.click();h.el('resource-title').value='Edited';await h.click('resource-apply');await h.save();
    assert.deepEqual(h.remote.document.resources[1].location.extension,{keep:0});assert.equal(Object.hasOwn(h.remote.document.resources[1],'audience'),false);assert.deepEqual(h.remote.document.tasks[0].resourceRefs,['first','middle','last']);
  }finally{h.cleanup();}
});
test('common PPT and Web save in the module registry without writing the active unit',async()=>{
  const h=setup();try{h.active.draft.unit.notes='Pendiente';await h.ui.open('module');await h.add('web','Web del módulo','https://example.org/module/');await h.save();assert.equal(h.writes,0);assert.equal(h.moduleWrites,1);assert.equal(h.moduleRemote.document.resources[0].type,'web');assert.equal(h.active.draft.unit.notes,'Pendiente');await h.ui.loadModule('LM');h.ui.render();assert.equal(h.ui.isOpen(),false);}finally{h.cleanup();}
});
test('private Markdown opens in the app, clears after close or failed read and never creates executable HTML',async()=>{
  const h=setup();try{const resource={title:'Ficha docente',location:{kind:'github',repository:'miGUITel/programacion-piloto-datos',path:'LM/fichas/0201.md'}};await h.ui.openPrivate(resource);assert(h.el('resource-private-dialog').open);assert(h.el('resource-private-content').children.some(n=>n.tag==='h2'));await h.click('resource-private-close');assert.deepEqual(h.el('resource-private-content').children,[]);assert.equal(h.el('resources-manage').disabled,false);assert.equal(h.el('resources-module-manage').disabled,false);h.missing(true);await h.ui.openPrivate(resource);assert.deepEqual(h.el('resource-private-content').children,[]);assert.match(h.el('resource-private-message').textContent,/No se ha podido leer/);
    const root=h.node('article');renderPrivateMarkdown(root,'# Título\n\n<script>alert(1)</script>\n\n[mal](javascript:alert) [bien](https://example.org/)\n\n```\n<img onerror=bad>\n```');const all=[];function walk(n){all.push(n);n.children.forEach(walk);}walk(root);assert(!all.some(n=>['script','img','iframe'].includes(n.tag)));assert.equal(all.filter(n=>n.tag==='a').length,1);assert.equal(all.find(n=>n.tag==='a').rel,'noopener noreferrer');h.ui.clear();assert.deepEqual(h.el('resource-private-content').children,[]);
  }finally{h.cleanup();}
});

test('exam part editor adds an accessible selector, changes parts and preserves IDs, unknown fields and independent notes',async()=>{
 const h=setup();try{
  const exam={id:'existing-exam-resource',title:'Recurso sin pistas',type:'exam',examPart:'test',extension:{keep:true},location:{kind:'https',url:'https://example.org/exam',extra:{keep:0}}};
  for(const doc of [h.remote.document,h.active.savedDocument,h.active.draft]) {doc.resources=[structuredClone(exam)];doc.tasks[0].resourceRefs=[exam.id];}
  h.active.draft.sessions[0].activities[0].observations='Notas sin guardar';
  await h.ui.open();h.buttons(h.el('resources-editor-list'),'Editar')[0].listeners.click();
  const field=h.el('resource-form').children.find(n=>n.children.some(c=>c.id==='resource-exam-part')), select=field.children.find(c=>c.id==='resource-exam-part');
  assert.equal(field.textContent,'Parte del examen');assert.equal(field.htmlFor,select.id);assert.equal(field.hidden,false);assert.equal(select.value,'test');
  assert.deepEqual(select.children.map(n=>[n.value,n.textContent]),[['','Sin especificar'],['test','Test'],['practical','Práctico']]);
  select.value='practical';await h.click('resource-apply');await h.save();
  assert.equal(h.remote.document.resources[0].examPart,'practical');assert.equal(h.remote.document.resources[0].id,exam.id);assert.deepEqual(h.remote.document.resources[0].extension,{keep:true});assert.deepEqual(h.remote.document.resources[0].location.extra,{keep:0});
  assert.equal(h.active.draft.sessions[0].activities[0].observations,'Notas sin guardar');assert.notEqual(h.remote.document.sessions[0].activities[0].observations,'Notas sin guardar');
  assert.deepEqual(h.remote.document.tasks[0].resourceRefs,[exam.id]);
  await h.ui.open();h.buttons(h.el('resources-editor-list'),'Editar')[0].listeners.click();select.value='';await h.click('resource-apply');await h.save();
  assert.equal(Object.hasOwn(h.remote.document.resources[0],'examPart'),false);
  await h.ui.open();h.buttons(h.el('resources-editor-list'),'Editar')[0].listeners.click();select.value='test';h.el('resource-type').value='assignment';h.el('resource-type').listeners.change();
  assert.equal(field.hidden,true);assert.equal(select.value,'');await h.click('resource-apply');await h.save();
  assert.equal(h.remote.document.resources[0].type,'assignment');assert.equal(Object.hasOwn(h.remote.document.resources[0],'examPart'),false);
  await h.ui.open();h.buttons(h.el('resources-editor-list'),'Editar')[0].listeners.click();h.el('resource-type').value='exam';h.el('resource-type').listeners.change();assert.equal(field.hidden,false);assert.equal(select.value,'');await h.click('resource-apply');await h.save();
  assert.equal(Object.hasOwn(h.remote.document.resources[0],'examPart'),false);assert.equal(h.remote.document.resources[0].title,'Recurso sin pistas');
 }finally{h.cleanup();}
});
