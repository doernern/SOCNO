'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fixture = require('./demo-bindings.json');
const { modelFromBindings, analyze, NS } = require('../lib/simulator.js');

function baseline() { return modelFromBindings(fixture); }
function state(model, entityName, status) {
  const id = NS + entityName;
  model.get(id).set(NS + 'hasOperationalState', [{type: 'uri', value: NS + status}]);
}
function flow(result, name) { return result.flows.find(f => f.key === name); }

test('Baseline: all four networks use their primary paths', () => {
  const result = analyze(baseline());
  assert.equal(result.counts.nodes, 20);
  assert.equal(result.counts.links, 26);
  assert.equal(result.counts.cables, 6);
  assert.equal(result.counts.disconnectedFlows, 0);
  assert.equal(result.counts.reroutedFlows, 0);
  assert.equal(result.unreachableNodes.length, 0);
  assert.equal(flow(result, 'Sim_Flow_A').status, 'primary');
  assert.equal(flow(result, 'Sim_Flow_B').status, 'primary');
  const nodeIds = new Set(result.nodes.map(n=>n.id));
  for (const item of [...result.links,...result.flows]) {
    assert.ok(nodeIds.has(item.source) && nodeIds.has(item.target),item.label+' needs two existing endpoints');
    assert.notEqual(item.source,item.target);
  }
  assert.equal(flow(result,'Sim_BenchFlow').status,'primary');
});

test('Cable cut: two logical links fail; A has a backup, B is disconnected', () => {
  const model = baseline();
  state(model, 'Sim_Cable_C1', 'Failed');
  const result = analyze(model, {eventTarget: NS + 'Sim_Cable_C1'});
  assert.equal(result.counts.activeLinks, 24);
  assert.equal(result.counts.reroutedFlows, 1);
  assert.equal(result.counts.disconnectedFlows, 1);
  assert.equal(flow(result, 'Sim_Flow_A').status, 'backup');
  assert.equal(flow(result, 'Sim_Flow_B').status, 'unreachable');
  assert.ok(result.unreachableNodes.includes(NS + 'Sim_Sensor_B'));
  assert.ok(!result.unreachableNodes.includes(NS + 'Sim_Sensor_A'));
  assert.ok(result.affectedEntities.includes(NS + 'Sim_Flow_A'));
  assert.ok(result.affectedEntities.includes(NS + 'Sim_Flow_B'));
  assert.ok(result.affectedEntities.includes(NS + 'Sim_Sensor_B'));
  assert.deepEqual(new Set(result.directlyAffectedLinks), new Set([NS + 'Sim_Link_G_S', NS + 'Sim_Link_B_S']));
});

test('The coastal flow switches paths on a cable cut and loses its backup when the buoy fails', () => {
  const model=baseline();
  state(model,'Sim_CoastalCable','Failed');
  assert.equal(flow(analyze(model),'Sim_MooringFlow').status,'backup');
  state(model,'Sim_CoastalBuoy','Failed');
  assert.equal(flow(analyze(model),'Sim_MooringFlow').status,'unreachable');
});

test('Compromise flag alone does not interrupt data routes', () => {
  const model = baseline();
  model.get(NS + 'Sim_Gateway').set(NS + 'hasSecurityState', [{type: 'uri', value: NS + 'SuspectedCompromise'}]);
  assert.equal(analyze(model).counts.disconnectedFlows, 0);
});

test('Relay buoy failure propagates mandatory physical hosting dependency', () => {
  const model = baseline();
  state(model, 'Sim_Buoy', 'Failed');
  const result = analyze(model, {eventTarget: NS + 'Sim_Buoy'});
  assert.ok(result.dependencyAffected.includes(NS + 'Sim_Relay'));
  assert.equal(result.counts.reroutedFlows, 0);
  assert.equal(flow(result, 'Sim_Flow_A').status, 'primary');
});

test('Physical cable is distinct from the CableMedium type', () => {
  assert.equal(analyze(baseline()).cables[0].type, 'CableSegment');
  assert.equal(analyze(baseline()).links.filter(l => l.cable && !l.key.startsWith('Sim_Transect')).length, 4);
});

test('Transect switches corridors after a western cut and loses telemetry if the offshore relay fails', () => {
  const model=baseline();
  const chemistry=()=>flow(analyze(model),'Sim_TransectChemFlow');
  assert.deepEqual(chemistry().routes.map(r=>r.hops.length),[6,6,9]);
  assert.ok(chemistry().routes.every(r=>r.available));
  state(model,'Sim_TransectWestCable','Failed');
  assert.equal(chemistry().status,'backup');
  state(model,'Sim_TransectRelayBuoy','Failed');
  assert.equal(chemistry().status,'unreachable');
});

test('Topology highlights the unavailable hop of each candidate path and preserves usable shared hops', async () => {
  const { default: dashboard } = await import('../dashboard/simulator.js');
  const model = baseline();
  const initial = analyze(model);
  const targets = new Set([...initial.links, ...initial.nodes, ...initial.cables, ...initial.vehicles].map(e => e.key));
  for (const target of targets) {
    const scenario = new Map(model);
    scenario.set(NS + target, new Map(model.get(NS + target)));
    state(scenario, target, 'Failed');
    const result = analyze(scenario);
    const linkById = new Map(result.links.map(l => [l.id, l]));
    for (const flow of result.flows) {
      const {pathLinks, pathNodes} = dashboard.methods.topologyPaths.call({linkById}, flow);
      for (const link of result.links) {
        const candidates = flow.routes.filter(r => r.hops.some(h => h.link === link.id));
        let expected;
        if (candidates.length) {
          if (!link.available) expected = 'disconnected';
          else if (flow.activeLinkIds.includes(link.id)) expected = 'active';
          else if (candidates.some(r => r.available)) expected = 'alternative';
          else expected = 'inactive';
        }
        assert.equal(pathLinks.get(link.id), expected, [target, flow.label, link.label].join(' / '));
      }
      assert.ok(![...pathNodes.values()].includes('disconnected'), 'Route failure must not mark endpoints as failed');
    }
  }
});
