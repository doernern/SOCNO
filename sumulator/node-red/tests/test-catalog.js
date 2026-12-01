'use strict';
const assert = require('node:assert/strict');
const { createSimulator, NS } = require('../lib/simulator');
const svc = createSimulator({ fusekiUrl: process.env.SOCNO_TEST_FUSEKI || 'http://127.0.0.1:3337/socno' });

async function run() {
  const state = await svc.getState();
  assert.ok(state.catalog.groups.NetworkNode.includes('RouterNode'));
  assert.ok(state.catalog.groups.Platform.includes('BenthicLander'));
  const item = async id => (await svc.getState()).entities.find(e => e.id === id);
  const vehicle = { type:'Vehicle', label:'Catalog test vehicle', properties:{
    supportsOperatingDomain:['UnderwaterDomain'], supportsControlMode:['AutonomousControlMode']
  }};
  const partial = await svc.previewEntity(vehicle);
  assert.ok(partial.types.includes('AutonomousVehicle') && partial.types.includes('UnderwaterVehicle'));
  assert.ok(!partial.types.includes('AUV'));
  const result = await svc.addEntity({...vehicle, extraTypes:['RobotVehicle','UnmannedVehicle']});
  assert.ok(result.types.includes('AUV'));
  let saved = await item(result.id);
  assert.equal(saved.type,'AUV');
  const edit = {...vehicle, id:saved.id, revision:saved.catalog.revision, label:'Surface test vehicle',
    properties:{supportsOperatingDomain:['SurfaceDomain'],supportsControlMode:['ManualControlMode']} };
  await svc.editEntity(edit);
  await assert.rejects(svc.editEntity(edit),e => e.status === 409);
  saved = await item(result.id);
  assert.ok(saved.types.includes('SurfaceVehicle') && !saved.types.includes('AUV'));
  const node = await svc.addEntity({type:'NetworkNode',label:'Catalog test router', properties:{hasNetworkRole:['RouterRole','RelayRole']}});
  assert.ok(node.types.includes('RouterNode') && node.types.includes('RelayNode'));
  const dependency = await svc.addDependency({label:'Catalog test dependency', dependent:node.id, required:saved.id, type:'PhysicalAttachment',mandatory:true});
  for (const id of [saved.id,node.id]) await assert.rejects(svc.deleteEntity({id,confirmed:true}),e=>e.status===409);
  await svc.removeReference({id:saved.id,subject:dependency.id,predicate:NS+'requiredEntity',object:saved.id,confirmed:true});
  await svc.addRelation({relation:'hasNetworkNode', subject:saved.id, object:node.id});
  await assert.rejects(svc.deleteEntity({id:saved.id,confirmed:true}),e=>e.status===409);
  const ref = {id:node.id,subject:saved.id,predicate:NS+'hasNetworkNode',object:node.id};
  await assert.rejects(svc.removeReference(ref));
  await svc.removeReference({...ref,confirmed:true});
  for (const id of [node.id,saved.id]) {
    await assert.rejects(svc.deleteEntity({id}),e=>e.status===400);
    await svc.deleteEntity({id,confirmed:true});
    assert.equal(await item(id),undefined);
  }
  const endpoints = {source:NS+'Sim_Sensor_A',target:NS+'Sim_Sink'};
  const link = await svc.addEntity({type:'CommunicationLink',label:'Endpoint test link',...endpoints});
  const flow = await svc.addEntity({type:'DataFlow',label:'Endpoint test flow',...endpoints});
  await svc.addRoute({flow:flow.id,label:'Endpoint test route',priority:1,links:[link.id]});
  const changedSource=NS+'Sim_BenchRouter';
  const linkRecord=await item(link.id);
  await svc.editEntity({id:link.id,type:'CommunicationLink',label:'Edited link',description:'Edited comment',
    revision:linkRecord.catalog.revision,source:changedSource,target:endpoints.target,
    networks:[NS+'Sim_Bench',NS+'Sim_Network'],cable:NS+'Sim_BenchCable'});
  const persisted=await item(link.id);
  assert.equal(persisted.source,changedSource);
  assert.equal(persisted.target,endpoints.target);
  assert.equal(persisted.description,'Edited comment');
  assert.equal(persisted.cable,NS+'Sim_BenchCable');
  assert.deepEqual(persisted.catalog.networks,[NS+'Sim_Bench',NS+'Sim_Network']);
  const flowRecord=await item(flow.id);
  await svc.editEntity({id:flow.id,type:'DataFlow',label:'Edited flow',description:'',
    revision:flowRecord.catalog.revision,source:changedSource,target:endpoints.target});
  const updatedFlow=(await svc.getState()).flows.find(f=>f.id===flow.id);
  assert.equal(updatedFlow.source,changedSource);
  assert.equal(updatedFlow.description,'');
  assert.ok(updatedFlow.routes[0].endpointsMatch);
  for (const record of [persisted,updatedFlow]) {
    const draft={id:record.id,type:record.type,label:record.label,description:record.description,
      cable:record.cable,networks:record.catalog.networks,revision:record.catalog.revision};
    await svc.editEntity({...draft,source:'',target:record.target});
    const partial=await item(record.id);
    assert.equal(partial.source,null);
    assert.equal(partial.target,record.target);
    await svc.editEntity({...draft,revision:partial.catalog.revision,source:'',target:''});
    const cleared=await item(record.id);
    assert.equal(cleared.source,null);
    assert.equal(cleared.target,null);
  }
  assert.equal((await svc.getState()).flows.find(f=>f.id===flow.id).status,'unreachable');
  const medium=await svc.addEntity({type:'OpticalFiberMedium',label:'Test fiber'});
  const optical={type:'UnderwaterOpticalFiberCommunicationChannel',label:'Restricted channel'};
  const copper=await svc.addEntity({type:'CopperConductorMedium',label:'Test copper'});
  await assert.rejects(svc.addEntity({...optical,mediaRelations:{usesCommunicationMedium:[copper.id]}}),{status:400});
  const opticalChannel=await svc.addEntity({...optical,mediaRelations:{usesCommunicationMedium:[medium.id]}});
  await assert.rejects(svc.addRelation({relation:'usesCommunicationMedium',subject:opticalChannel.id,object:copper.id}),{status:400});
  await assert.rejects(svc.addEntity({type:'AcousticCommunicationTechnology',label:'Wrong channel',
    mediaRelations:{usesCommunicationChannelType:[opticalChannel.id]}}),{status:400});
  assert.ok(state.catalog.classDefinitions.CommunicationNetwork.some(line=>line.includes('hasNode')));
  assert.ok(state.catalog.classDefinitions.HybridUnderwaterCommunicationTechnology.some(line=>line.includes('min 2 CommunicationChannel')));
  const channel=await svc.addEntity({type:'WiredCommunicationChannel',label:'Test channel',
    mediaRelations:{usesCommunicationMedium:[medium.id]}});
  const technology=await svc.addEntity({type:'CommunicationTechnology',label:'Test technology',
    mediaRelations:{usesCommunicationChannelType:[channel.id]}});
  assert.ok((await item(technology.id)).types.includes('FiberOpticCommunicationTechnology'));
  await svc.editEntity({id:channel.id,revision:(await item(channel.id)).catalog.revision,type:'WiredCommunicationChannel',
    label:'Test channel',mediaRelations:{usesCommunicationMedium:[]}});
  const remaining=(await item(technology.id)).types;
  assert.ok(remaining.includes('WiredCommunicationTechnology'));
  assert.ok(!remaining.includes('FiberOpticCommunicationTechnology'));
  console.log('Catalog inference, editing, stale edits, confirmed deletion and reference checks passed.');
}
run().catch(e => { console.error(e); process.exitCode = 1; });
