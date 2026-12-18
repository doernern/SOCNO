'use strict';
const assert = require('node:assert/strict');
const {createSimulator, NS, SIM_GRAPH} = require('../lib/simulator.js');
const fusekiUrl = (process.env.SOCNO_TEST_FUSEKI || 'http://127.0.0.1:3337/socno').replace(/\/$/, '');
const svc = createSimulator({ fusekiUrl });
(async () => {
  const health = await svc.health();
  assert.equal(health.ok, true);
  const initial = await svc.getState();
  assert.equal(initial.counts.disconnectedFlows, 0);
  const event = await svc.addEvent({type: 'CableCut', target: NS + 'Sim_Cable_C1'});
  assert.equal(event.analysis.disconnectedFlows, 1);
  const reachability = await fetch(fusekiUrl + '/query', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/sparql-query',
      Accept: 'application/sparql-results+json'
    },
    body: `PREFIX socno: <${NS}>
      ASK { GRAPH <${SIM_GRAPH}> {
        ?assessment a socno:ReachabilityAssessment ;
          socno:reachabilityForEvent <${event.id}> ;
          socno:assessmentSource socno:Sim_Sensor_B ;
          socno:assessmentTarget socno:Sim_Sink ;
          socno:hasReachabilityStatus socno:Unreachable .
      } }`
  });
  assert.equal(reachability.ok, true);
  assert.equal((await reachability.json()).boolean, true);
  const state = await svc.getState();
  assert.equal(state.counts.reroutedFlows, 1);
  assert.equal(state.events.length, 1);
  const result=state.events[0].result;
  assert.equal(result.previous,'Operational');
  assert.equal(result.value,'Failed');
  assert.deepEqual(Object.fromEntries(result.flows.map(f=>[f.id,f.status])),{
    [NS+'Sim_Flow_A']:'backup',[NS+'Sim_Flow_B']:'unreachable'});
  for (const key of ['Sim_Flow_A','Sim_Network','Sim_CoastalWetEnd','Sim_CoastalFiberMedium']) {
    await assert.rejects(svc.addEvent({type:'UnusualBehavior',target:NS+key}),{status:400});
  }
  assert.ok(state.affectedEntities.includes(NS + 'Sim_Flow_B'));
  assert.ok(state.alerts.some(a => a.target === NS + 'Sim_Flow_B'));
  await svc.reset();
  assert.equal((await svc.getState()).counts.disconnectedFlows, 0);
  const node = await svc.addEntity({type:'GatewayNode',label:'Additional gateway',network: NS+'Sim_Network'});
  assert.ok(node.id.startsWith(NS));
  const newLink = await svc.addEntity({type:'CommunicationLink',label:'Extra Link',source:NS+'Sim_Sensor_B',target:node.id});
  const link2 = await svc.addEntity({type:'CommunicationLink',label:'Extra Link 2',source:node.id,target:NS+'Sim_Sink'});
  const route = await svc.addRoute({flow: NS+'Sim_Flow_B', label:'Flow B alternate', priority:2, links:[newLink.id,link2.id]});
  const after = await svc.getState();
  assert.equal(after.flows.find(f=>f.key==='Sim_Flow_B').routes.length, 2);
  const original = {label:route.label, priority:2, links:[newLink.id,link2.id]};
  const edit = {...original, original, id:route.id, flow:NS+'Sim_Flow_B', priority:3, label:'Updated alternate'};
  await assert.rejects(svc.addRoute({...edit, links:[link2.id]}), /flow source/);
  assert.equal((await svc.addRoute(edit)).id, route.id);
  await assert.rejects(svc.addRoute(edit), /route changed/);
  const updated = (await svc.getState()).flows.find(f=>f.id===edit.flow).routes.find(r=>r.id===route.id);
  assert.equal(updated.priority, 3);
  assert.equal(updated.label, edit.label);
  assert.deepEqual(updated.hops.map(h=>h.link),original.links);
  const originalAfterEdit = {label:edit.label,priority:edit.priority,links:edit.links};
  const shortened = {...edit,original:originalAfterEdit,links:[NS+'Sim_Link_B_S']};
  await svc.addRoute(shortened);
  const single = (await svc.getState()).flows.find(f=>f.id===edit.flow).routes.find(r=>r.id===route.id);
  assert.deepEqual(single.hops.map(h=>[h.index,h.link]), [[1,shortened.links[0]]]);
  await svc.addRoute({...edit,original:{...originalAfterEdit,links:shortened.links}});
  const cut = await svc.addEvent({type: 'CableCut', target: NS + 'Sim_Cable_C1'});
  assert.equal(cut.analysis.disconnectedFlows, 0);
  assert.equal(cut.analysis.reroutedFlows, 2);
  const membership = await svc.addRelation({relation:'hasNode', subject:NS+'Sim_Network',object:node.id});
  assert.equal(membership.relation, 'hasNode');
  const dep = await svc.addDependency({label:'Gateway dependency',dependent:node.id,required:NS+'Sim_Buoy',type:'PhysicalAttachment',mandatory:true});
  assert.ok(dep.id.startsWith(NS));
  const depEdit = {id:dep.id, label:'Optional supply', dependent:node.id, required:NS+'Sim_Buoy',
    type:'PowerSupply', mandatory:false, original:{label:dep.label,type:'PhysicalAttachment',mandatory:true}};
  assert.equal((await svc.addDependency(depEdit)).id, dep.id);
  await assert.rejects(svc.addDependency(depEdit), /dependency changed/);
  const same = await svc.addDependency({dependent:node.id,required:NS+'Sim_Buoy',type:'PowerSupply',label:'Duplicate',ifAbsent:true});
  assert.equal(same.id,dep.id);
  const updatedDep = (await svc.getState()).dependencies.find(d=>d.id===dep.id);
  assert.equal(updatedDep.label,depEdit.label);
  assert.equal(updatedDep.mandatory,false);
  assert.equal(updatedDep.dependencyType,depEdit.type);
  const cable = NS+'Sim_BenchCable', router = NS+'Sim_BenchRouter';
  const incident = await svc.addEvent({type:'CableCut',target:cable,description:'First test'});
  const later = await svc.addEvent({type:'CableCut',target:cable,description:'Second test'});
  const editEvent = {id:incident.id,type:'NodeFailure',target:router,description:'Updated',
    original:{type:'CableCut',target:cable,description:'First test'}};
  const changed = await svc.addEvent(editEvent);
  assert.equal(changed.id,incident.id);
  assert.equal(changed.timestamp,incident.timestamp);
  await assert.rejects(svc.addEvent(editEvent),e=>e.status===409);
  const replayed=await svc.getState();
  assert.equal(replayed.entities.find(e=>e.id===cable).status,'Failed');
  assert.equal(replayed.entities.find(e=>e.id===router).status,'Failed');
  await svc.addEvent({id:later.id,type:'UnusualBehavior',target:router,description:'Observation',
    original:{type:'CableCut',target:cable,description:'Second test'}});
  const restored=await svc.getState();
  assert.equal(restored.entities.find(e=>e.id===cable).status,'Operational');
  assert.equal(restored.entities.find(e=>e.id===router).status,'Failed');
  assert.equal(restored.events.find(e=>e.id===incident.id).description,'Updated');
  const deletion={id:incident.id,original:editEvent,confirmed:true};
  await assert.rejects(svc.deleteEvent({...deletion,confirmed:false}),e=>e.status===400);
  await assert.rejects(svc.deleteEvent({...deletion,original:editEvent.original}),e=>e.status===409);
  await svc.deleteEvent(deletion);
  const afterDelete=await svc.getState();
  assert.equal(afterDelete.events.length,restored.events.length-1);
  assert.equal(afterDelete.entities.find(e=>e.id===router).status,'Operational');
  assert.ok(afterDelete.events.some(e=>e.id===later.id && e.timestamp===later.timestamp));
  assert.equal(afterDelete.events.some(e=>e.id===incident.id),false);
  assert.equal(afterDelete.alerts.some(a=>a.timestamp===incident.timestamp),false);
  for (const ev of afterDelete.events) await svc.deleteEvent({id:ev.id,original:ev,confirmed:true});
  const empty=await svc.getState();
  assert.equal(empty.events.length,0);
  assert.equal(empty.alerts.length,0);
  assert.equal(empty.counts.disconnectedFlows,0);
  assert.equal(empty.counts.reroutedFlows,0);
  console.log('Integration: health, simulation, reset, instance creation, routes, dependencies, and backup rerouting OK.');
})().catch(e => { console.error(e); process.exit(1) });
