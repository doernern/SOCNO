'use strict';

// SOCNO simulator engine. Runs in the Node-RED runtime, not in a separate web app.
// The ontology is imported unchanged; all readings/writes use SOCNO's existing IRIs.
const { classify, compileCatalog, dimensions } = require('./catalog');
const INFERENCE_GRAPH = 'urn:socno:catalog-inference';
const { randomUUID, createHash } = require('node:crypto');

const NS = 'https://www.w3id.org/SOCNO#';
const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const XSD = 'http://www.w3.org/2001/XMLSchema#';
const INSTANCE_GRAPH = 'urn:socno:instances';
const EXAMPLE_GRAPH = 'urn:socno:example';
const EVENT_BASELINE = 'urn:socno:event-baseline';
const SIM_GRAPH = 'urn:socno:simulation';
const G = (iri) => `<${iri}>`;
const iri = (name) => G(NS + name);
const term = (iriOrName) => G(iriOrName.startsWith('https://') || iriOrName.startsWith('urn:') ? iriOrName : NS + iriOrName);
const literal = (value) => JSON.stringify(String(value));
const display = (id) => id && id.startsWith(NS) ? id.slice(NS.length) : id;
const iriKey = (uri) => display(uri) || '';
const isSocno = (str) => typeof str === 'string' && str.startsWith(NS);
const now = () => new Date().toISOString();
const uid = (prefix) => NS + `Sim_${prefix}_${randomUUID().slice(0, 10)}`;

const TYPES = new Set([
  'CableSegment', 'PhysicalTermination', 'SensorNode', 'GatewayNode', 'NetworkNode',
  'AUV', 'ROV', 'Vehicle', 'Buoy', 'CommunicationNetwork', 'CommunicationLink', 'DataFlow'
]);
const TYPES_VIEW = [
  'CableSegment', 'SensorNode', 'GatewayNode', 'NetworkNode', 'CommunicationLink',
  'DataFlow', 'CommunicationRoute', 'AUV', 'ROV', 'Vehicle', 'Buoy',
  'CommunicationNetwork', 'PhysicalTermination', 'NetworkDependency'
];
const NODE_TYPES = new Set(['SensorNode', 'GatewayNode', 'NetworkNode']);
const PLATFORM_TYPES = new Set(['Platform', 'AUV', 'ROV', 'Vehicle', 'Buoy']);
const ELEMENT_TYPES = new Set([...TYPES, 'CommunicationRoute', 'NetworkDependency']);
const DEP_TYPES = new Set(['PhysicalAttachment', 'PowerSupply', 'ControlDependency', 'DataTransport']);
const catalogClass = (schema,type) => Object.values(schema.groups).some(types => types.includes(type));
const RELATIONS = [
  'usesCommunicationTechnology','usesNetworkTechnology','usesCommunicationChannelType','usesCommunicationMedium',
  'hasNode','hasLink','hasNetworkNode','hasPhysicalTermination'
];
const EVENT_RESULT='urn:socno:simulator:event-result';
const EVENTS = {
  CableCut: { types: ['CableSegment'], operational: 'Failed' },
  PhysicalDamage: { types: ['CableSegment', 'CommunicationLink', 'SensorNode', 'GatewayNode', 'NetworkNode', 'AUV', 'ROV', 'Vehicle', 'Buoy', 'Platform'], operational: 'Failed' },
  Intrusion: { types: ['SensorNode', 'GatewayNode', 'NetworkNode', 'AUV', 'ROV', 'Vehicle', 'Buoy', 'CommunicationLink', 'Platform'], security: 'SuspectedCompromise' },
  LinkDisruption: { types: ['CommunicationLink'], operational: 'Failed' },
  NodeFailure: { types: ['SensorNode', 'GatewayNode', 'NetworkNode'], operational: 'Failed' },
  UnusualBehavior: { types: ['CableSegment','CommunicationLink',...NODE_TYPES,...PLATFORM_TYPES], none: true }
};

class ClientError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function modelFromBindings(bindings) {
  const subjects = new Map();
  for (const row of bindings) {
    const s = row.s?.value, p = row.p?.value, o = row.o;
    if (!s || !p || !o) continue;
    if (!subjects.has(s)) subjects.set(s, new Map());
    const predicates = subjects.get(s);
    if (!predicates.has(p)) predicates.set(p, []);
    predicates.get(p).push(o);
  }
  return subjects;
}

function values(model, subject, predicate) {
  return model.get(subject)?.get(predicate.startsWith('http') ? predicate : NS + predicate) || [];
}
function first(model, subject, predicate, fallback = null) {
  return values(model, subject, predicate)[0]?.value || fallback;
}
function all(model, subject, predicate) {
  return values(model, subject, predicate).map((o) => o.value);
}
function classNames(model, subject) {
  return all(model, subject, RDF + 'type').filter(isSocno).map(display);
}
function hasType(model, subject, types) {
  return classNames(model, subject).some((t) => types.includes(t));
}
function labelOf(model, subject) {
  const named = preferredText(model, subject, RDFS + 'label');
  return named || display(subject);
}
function preferredText(model, subject, predicate) {
  const texts = values(model, subject, predicate);
  return (texts.find(o => /^en(?:-|$)/i.test(o['xml:lang'])) || texts.find(o => !o['xml:lang']) || texts[0])?.value || '';
}
function commentOf(model, subject) {
  return preferredText(model, subject, RDFS + 'comment');
}
function statusOf(model, subject) {
  return display(first(model, subject, 'hasOperationalState', NS + 'UnknownCondition'));
}
function securityOf(model, subject) {
  return display(first(model, subject, 'hasSecurityState', NS + 'UnknownSecurityState'));
}
function usableState(s) {
  return s === 'Operational' || s === 'Degraded';
}
function chooseType(types) {
  return TYPES_VIEW.find((t) => types.includes(t)) || types[0] || 'Entity';
}

// The analysis assumes the simulated topology is complete (closed-world).
// Graph reachability is directed and independent of configured DataFlow routes.
function analyze(model, options = {}) {
  const typed = [...model.keys()].filter((s) => classNames(model, s).length > 0 && isSocno(s));
  const entities = typed.filter((s) => (model.catalog?.has(s) || classNames(model, s).some((t) => ELEMENT_TYPES.has(t)))).map((id) => {
    const types = classNames(model, id);
    return {
      id, key: display(id), label: labelOf(model, id), description: commentOf(model, id),
      type: model.catalog?.get(id)?.primary || chooseType(types), types,
      catalog: model.catalog?.get(id), references: model.references?.get(id) || [],
      status: statusOf(model, id), security: securityOf(model, id),
      operatingDomains: all(model, id, 'supportsOperatingDomain').map(display),
      node: first(model, id, 'hasNetworkNode'),
      source: first(model, id, 'linkSourceNode') || first(model, id, 'flowSourceNode'),
      target: first(model, id, 'linkTargetNode') || first(model, id, 'flowTargetNode'),
      cable: first(model, id, 'carriedByCableSegment')
    };
  });
  const entityMap = new Map(entities.map((e) => [e.id, e]));
  const relations = entities.flatMap(({ id }) => RELATIONS.flatMap(relation =>
    all(model, id, relation).map(object => ({ subject: id, relation, object }))
  ));
  const ofType = (type) => entities.filter((e) => e.types.includes(type));
  const nodes = entities.filter((e) => e.types.some((t) => NODE_TYPES.has(t)));
  const cables = ofType('CableSegment');
  const networks = ofType('CommunicationNetwork');
  const vehicles = entities.filter((e) => e.types.some((t) => PLATFORM_TYPES.has(t)));
  const dependencies = ofType('NetworkDependency').map((e) => ({
    ...e, dependent: first(model, e.id, 'dependentEntity'),
    required: first(model, e.id, 'requiredEntity'),
    dependencyType: display(first(model, e.id, 'dependencyType')),
    mandatory: first(model, e.id, 'isMandatory') === 'true'
  }));
  const unavailable = new Set(entities.filter((e) => e.status === 'Failed' || e.status === 'UnknownCondition')
    .filter(e => !e.types.some(t => ['CommunicationMedium','CommunicationChannel','CommunicationTechnology'].includes(t)))
    .filter((e) => !['DataFlow', 'CommunicationRoute', 'CommunicationNetwork', 'NetworkDependency', 'PhysicalTermination'].includes(e.type))
    .map((e) => e.id));
  const dependencyAffected = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const dep of dependencies) {
      if (dep.mandatory && unavailable.has(dep.required) && !unavailable.has(dep.dependent)) {
        unavailable.add(dep.dependent);
        dependencyAffected.add(dep.dependent);
        changed = true;
      }
    }
  }

  const links = ofType('CommunicationLink').map((e) => {
    const reason = [];
    if (unavailable.has(e.id) || !usableState(e.status)) reason.push('link state');
    if (!e.source || !entityMap.has(e.source) || unavailable.has(e.source)) reason.push('source node');
    if (!e.target || !entityMap.has(e.target) || unavailable.has(e.target)) reason.push('target node');
    if (e.cable && (!entityMap.has(e.cable) || unavailable.has(e.cable))) reason.push('cable failure');
    return { ...e, available: reason.length === 0, reasons: reason };
  });
  const linkMap = new Map(links.map((e) => [e.id, e]));
  const routes = ofType('CommunicationRoute').map((e) => {
    const hops = all(model, e.id, 'hasRouteHop').map((hop) => ({
      hop, index: Number(first(model, hop, 'hopIndex', 0)), link: first(model, hop, 'hopLink')
    })).sort((a, b) => a.index - b.index);
    const priority = Number(first(model, e.id, 'routePriority', 99));
    const linksInRoute = hops.map((hop) => linkMap.get(hop.link)).filter(Boolean);
    const validOrder = hops.length > 0 && hops.every((hop, i) => hop.index === i + 1 && linkMap.has(hop.link));
    const connected = validOrder && linksInRoute.every((link, i) => i === 0 || linksInRoute[i - 1].target === link.source);
    const available = connected && linksInRoute.every((link) => link.available);
    return {
      ...e, priority, hops: hops.map((h) => ({ index: h.index, link: h.link })),
      available, validOrder, connected,
      brokenLinks: linksInRoute.filter((l) => !l.available).map((l) => l.id)
    };
  });
  const routeMap = new Map(routes.map((r) => [r.id, r]));
  const flows = ofType('DataFlow').map((e) => {
    const source = first(model, e.id, 'flowSourceNode');
    const target = first(model, e.id, 'flowTargetNode');
    const candidateRoutes = all(model, e.id, 'hasCandidateRoute').map((id) => routeMap.get(id)).filter(Boolean)
      .map((r) => {
        const orderedLinks = r.hops.map((h) => linkMap.get(h.link));
        const endpointsMatch = orderedLinks.length > 0 && orderedLinks[0]?.source === source
          && orderedLinks[orderedLinks.length - 1]?.target === target;
        return { ...r, available: r.available && endpointsMatch, endpointsMatch };
      }).sort((a, b) => a.priority - b.priority || a.label.localeCompare(b.label));
    const active = candidateRoutes.find((r) => r.available);
    const primary = candidateRoutes[0];
    const status = !active ? 'unreachable' : (primary?.id === active.id ? 'primary' : 'backup');
    return {
      ...e, source, target, status, routes: candidateRoutes,
      activeRoute: active?.id || null,
      activeLinkIds: active?.hops.map((h) => h.link) || []
    };
  });

  const adjacency = new Map();
  for (const l of links.filter((e) => e.available)) {
    if (!adjacency.has(l.source)) adjacency.set(l.source, []);
    adjacency.get(l.source).push(l.target);
  }
  function canReach(source, target) {
    if (!source || !target || unavailable.has(source) || unavailable.has(target)) return false;
    if (source === target) return true;
    const visited = new Set([source]);
    const queue = [source];
    while (queue.length) {
      const n = queue.shift();
      for (const next of adjacency.get(n) || []) {
        if (next === target) return true;
        if (!visited.has(next)) { visited.add(next); queue.push(next); }
      }
    }
    return false;
  }
  const targets = [...new Set(flows.map((f) => f.target).filter(Boolean))];
  const reachable = nodes.flatMap((node) => targets.map((target) => ({
    source: node.id, target, reachable: canReach(node.id, target)
  })));
  const unreachableNodes = [...new Set(reachable.filter((r) => !r.reachable).map((r) => r.source))];

  const eventTarget = options.eventTarget || null;
  const immediatelyAffected = new Set(eventTarget ? [eventTarget] : []);
  const directlyAffectedLinks = new Set();
  if (eventTarget) {
    for (const l of links) {
      if (l.id === eventTarget || l.cable === eventTarget || l.source === eventTarget || l.target === eventTarget) {
        directlyAffectedLinks.add(l.id);
        immediatelyAffected.add(l.id);
      }
    }
  }
  for (const d of dependencyAffected) if (eventTarget) immediatelyAffected.add(d);
  for (const f of flows) {
    if (eventTarget && f.routes.some((r) => r.hops.some((h) => directlyAffectedLinks.has(h.link)))) {
      immediatelyAffected.add(f.id);
    }
  }
  const impactedFlows = flows.filter((f) => immediatelyAffected.has(f.id));
  // Only attribute a disconnected source node to the event if its configured flow uses an affected link.
  for (const f of impactedFlows) if (f.status === 'unreachable' && f.source) immediatelyAffected.add(f.source);
  const demoCable = cables.find((c) => c.key === 'Sim_Cable_C1');
  const counts = {
    nodes: nodes.length, links: links.length, cables: cables.length, flows: flows.length,
    activeLinks: links.filter((l) => l.available).length,
    disconnectedFlows: flows.filter((f) => f.status === 'unreachable').length,
    reroutedFlows: flows.filter((f) => f.status === 'backup').length,
    unreachableNodes: unreachableNodes.length
  };
  return {
    entities, nodes, links, cables, networks, vehicles, dependencies, relations, routes, flows,
    reachability: reachable, unreachableNodes, dependencyAffected: [...dependencyAffected],
    directlyAffectedLinks: [...directlyAffectedLinks], impactedFlows: impactedFlows.map((f) => f.id),
    affectedEntities: [...immediatelyAffected], counts,
    demoCableId: demoCable?.id || null
  };
}

function extractHistory(model) {
  const events = [];
  const alerts = [];
  for (const id of model.keys()) {
    if (hasType(model, id, ['SimulatedEvent'])) events.push({
      id, label: labelOf(model, id), description: commentOf(model, id),
      type: display(first(model, id, 'eventType')), target: first(model, id, 'eventTarget'),
      timestamp: first(model, id, 'eventAt'),
      result: JSON.parse(model.get(id).get(EVENT_RESULT)?.[0]?.value || 'null'),
      operational: display(first(model, id, 'simulatedResultState')),
      security: display(first(model, id, 'simulatedSecurityState'))
    });
    if (hasType(model, id, ['DetectionAlert'])) alerts.push({
      id, label: labelOf(model, id),
      target: first(model, id, 'alertForEntity'), timestamp: first(model, id, 'alertRaisedAt')
    });
  }
  events.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
  alerts.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
  return { events, alerts };
}

function createSimulator({ fusekiUrl }) {
  const base = String(fusekiUrl).replace(/\/$/, '');
  let mutation = Promise.resolve();
  const queueMutation = (fn) => {
    const next = mutation.then(fn, fn);
    mutation = next.catch(() => {});
    return next;
  };

  async function request(path, body, accept) {
    const response = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': path === '/query' ? 'application/sparql-query' : 'application/sparql-update',
        Accept: accept || '*/*' },
      body,
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      const errorBody = (await response.text()).slice(0, 450);
      throw new Error(`Fuseki HTTP ${response.status}: ${errorBody}`);
    }
    return path === '/query' ? response.json() : null;
  }
  const ask = (sparql) => request('/query', sparql, 'application/sparql-results+json');
  const update = (sparql) => request('/update', sparql);
  let schemaCache, schemaTime = 0;
  async function catalogSchema() {
    if (!schemaCache || Date.now() - schemaTime > 60000) {
      const response = await ask('SELECT ?s ?p ?o WHERE { GRAPH <urn:socno:ontology> { ?s ?p ?o } }');
      schemaCache = compileCatalog(modelFromBindings(response.results.bindings));
      schemaTime = Date.now();
    }
    return schemaCache;
  }
  async function readModel() {
    const q = `SELECT ?g ?s ?p ?o WHERE {
      VALUES ?g { ${G(INSTANCE_GRAPH)} ${G(SIM_GRAPH)} ${G(INFERENCE_GRAPH)} }
      GRAPH ?g { ?s ?p ?o }
    }`;
    const [response, schema] = await Promise.all([ask(q), catalogSchema()]);
    const rows = response.results.bindings;
    const inferred = modelFromBindings(rows.filter(row => row.g.value === INFERENCE_GRAPH));
    const data = rows.filter(row => row.g.value !== INFERENCE_GRAPH);
    const model = modelFromBindings(data);
    model.catalog = new Map();
    model.references = new Map();
    model.schema = schema;
    const memberships = new Map();
    const routeForHop = new Map();
    for (const r of data) {
      if ([NS+'hasNode', NS+'hasLink'].includes(r.p.value)) {
        if (!memberships.has(r.o.value)) memberships.set(r.o.value, []);
        memberships.get(r.o.value).push(r.s.value);
      }
      if (r.p.value === NS+'hasRouteHop') routeForHop.set(r.o.value, r.s.value);
    }
    // Classify referenced media before channels, and channels before technologies.
    const mediaRoots=['CommunicationMedium','CommunicationChannel','CommunicationTechnology'];
    const layers=Array.from({length:mediaRoots.length+1},()=>[]);
    for (const id of model.keys()) {
      const types=classNames(model,id);
      const rank=mediaRoots.findIndex(root=>types.some(t=>schema.groups[root].includes(t)));
      layers[rank<0 ? mediaRoots.length : rank].push(id);
    }
    for (const id of layers.flat()) {
      const generated = new Set(classNames(inferred, id));
      const storedTypes = classNames(model,id);
      const asserted = storedTypes.filter(t => !generated.has(t));
      if (!asserted.some(t => TYPES.has(t) || catalogClass(schema,t))) continue;
      const properties = Object.fromEntries(Object.keys(dimensions).map(p => [p, all(model,id,p).map(display)]));
      const witnesses = {};
      for (const p of ['hasControlSystem','hasNetworkNode','usesCommunicationMedium','usesCommunicationChannelType']) {
        witnesses[p] = all(model,id,p).flatMap(other => classNames(model,other).flatMap(t => schema.ancestry[t] || [t]));
      }
      const types = classify(schema, asserted, properties, witnesses);
      const managed = types.filter(t => catalogClass(schema,t) || TYPES.has(t));
      const networks = (memberships.get(id) || []).sort();
      const mediaRelations=Object.fromEntries(['usesCommunicationMedium','usesCommunicationChannelType'].map(p=>[p,all(model,id,p).sort()]));
      const revision = createHash('sha256').update(JSON.stringify([asserted.slice().sort(), ...Object.values(properties).map(v => v.slice().sort()),
        labelOf(model,id), commentOf(model,id), networks, mediaRelations, ...['carriedByCableSegment','linkSourceNode','linkTargetNode','flowSourceNode','flowTargetNode'].map(p => all(model,id,p).sort())])).digest('hex');
      model.catalog.set(id, { storedTypes, asserted: asserted.sort((a,b) => types.indexOf(a)-types.indexOf(b)), properties, networks, revision, witnesses, mediaRelations, primary: managed[0] });
      // Keep non-SOCNO types and supply the current closure to existing simulator callers.
      const external = values(model,id,RDF+'type').filter(v => !isSocno(v.value));
      model.get(id).set(RDF+'type', [...external, ...types.map(t => ({ type:'uri', value:NS+t }))]);
    }
    for (const row of data) {
      const subject = row.s.value, object = row.o.value;
      if (!['uri','bnode'].includes(row.o.type) || !model.has(object)) continue;
      const ref = { subject, predicate: row.p.value, object, graph: row.g.value, subjectLabel: labelOf(model,subject), objectLabel: labelOf(model,object) };
      if (ref.predicate === NS+'hopLink' && routeForHop.has(subject)) ref.routeLabel = labelOf(model,routeForHop.get(subject));
      for (const id of new Set([subject,object])) {
        if (!model.references.has(id)) model.references.set(id, []);
        model.references.get(id).push(ref);
      }
    }
    return model;
  }
  async function getState() {
    const model = await readModel();
    const inherited = {};
    for (const [name,parents] of Object.entries(model.schema.ancestry)) {
      if (!parents.includes('Platform') && !parents.includes('NetworkNode')) continue;
      const properties = {};
      for (const parent of parents) {
        for (const rule of model.schema.classes[parent]?.necessary || []) {
          if (rule.value) (properties[rule.property] ||= []).push(rule.value);
        }
      }
      inherited[name] = properties;
    }
    const history = extractHistory(model);
    const latestTarget = history.events[0]?.target || null;
    return { ...analyze(model, { eventTarget: latestTarget }), ...history,
      catalog: { groups: model.schema.groups, classDefinitions:model.schema.classDefinitions, propertyRanges:model.schema.propertyRanges, mediaTargets:model.schema.mediaTargets, choices: model.schema.choices, inherited, vehicles: model.schema.groups.Platform.filter(t => model.schema.ancestry[t].includes('Vehicle')) },
      domains: model.schema.choices.supportsOperatingDomain, eventTypes: Object.keys(EVENTS),
      eventTargetTypes: Object.fromEntries(Object.entries(EVENTS).map(([type,rule])=>[type,rule.types])),
      ontologyNamespace: NS,
      analysisNote: 'Directed graph reachability and predefined route selection; no QoS, geolocation or independent attack detection.' };
  }

  function requireEntity(model, id, allowedTypes = null) {
    if (!isSocno(id) || !model.has(id)) throw new ClientError('Unknown SOCNO entity.');
    if (allowedTypes && !hasType(model, id, allowedTypes)) {
      throw new ClientError(`Selected entity has the wrong type (expected: ${allowedTypes.join(', ')}).`);
    }
    return id;
  }
  const cleanName = (x, name) => {
    if (typeof x !== 'string' || !x.trim() || x.length > 120) throw new ClientError(`${name} is required (max. 120 characters).`);
    return x.trim();
  };
  const description = (x) => typeof x === 'string' && x.trim() ? x.trim().slice(0, 800) : 'Created in the SOCNO Node-RED simulator.';
  function hasElementType(model, subject, type) {
    return type === 'NetworkNode' ? hasType(model, subject, [...NODE_TYPES])
      : type === 'Vehicle' ? hasType(model, subject, [...PLATFORM_TYPES])
        : hasType(model, subject, [type]);
  }
  function activeRouteUpdate(analysis) {
    const inserts = analysis.flows.filter((f) => f.activeRoute)
      .map((f) => `${G(f.id)} ${iri('hasActiveRoute')} ${G(f.activeRoute)} .`);
    return `DELETE WHERE { GRAPH ${G(INSTANCE_GRAPH)} { ?f ${iri('hasActiveRoute')} ?r } };\n` +
      (inserts.length ? `INSERT DATA { GRAPH ${G(INSTANCE_GRAPH)} { ${inserts.join('\n')} } }` : '');
  }
  async function recalculate(model) {
    const result = analyze(model);
    await update(activeRouteUpdate(result));
    return result;
  }

  function assessmentTriples(result,eventId,stamp) {
      const impactId = uid('Impact');
      const triples = [
        `${G(impactId)} a ${iri('ImpactAssessment')}; ${G(RDFS + 'label')} ${literal('Impact analysis')}; ${G(RDFS + 'comment')} ${literal('Computed topology consequences for one simulated event.')}; ${iri('impactForEvent')} ${G(eventId)}; ${iri('impactAssessedAt')} ${literal(stamp)}^^${G(XSD + 'dateTime')} .`
      ];
      for (const affected of result.affectedEntities) triples.push(`${G(impactId)} ${iri('affectedEntity')} ${G(affected)} .`);
      for (const r of result.reachability) {
        const assessmentId = uid('Reach');
        triples.push(`${G(assessmentId)} a ${iri('ReachabilityAssessment')};
          ${G(RDFS + 'label')} ${literal('Reachability assessment')};
          ${G(RDFS + 'comment')} ${literal('Directed reachability calculated after a simulated event.')};
          ${iri('reachabilityForEvent')} ${G(eventId)};
          ${iri('assessmentSource')} ${G(r.source)};
          ${iri('assessmentTarget')} ${G(r.target)};
          ${iri('hasReachabilityStatus')} ${iri(r.reachable ? 'Reachable' : 'Unreachable')};
          ${iri('assessedAt')} ${literal(stamp)}^^${G(XSD + 'dateTime')} .`);
      }
      // These alerts reflect an observed loss of a configured flow, not cyber intrusion detection.
      for (const f of result.flows.filter((f) => f.status === 'unreachable')) {
        const alert = uid('Alert');
        triples.push(`${G(alert)} a ${iri('DetectionAlert')}; ${G(RDFS + 'label')} ${literal('Flow unreachable (topology rule)')}; ${G(RDFS + 'comment')} ${literal('Rule-based topology alert, calculated from simulated state; not independent attack detection.')}; ${iri('alertForEntity')} ${G(f.id)}; ${iri('alertRaisedAt')} ${literal(stamp)}^^${G(XSD + 'dateTime')} .`);
      }
      return triples;
  }

  function catalogInput(payload, schema, witnesses = {}) {
    const type = payload.type;
    const family = Object.keys(schema.groups).find(root => schema.groups[root].includes(type));
    if (!family && !TYPES.has(type)) throw new ClientError('Unsupported catalog class.');
    const extras = payload.extraTypes || [];
    if (!Array.isArray(extras) || extras.some(t => !family || !schema.groups[family].includes(t))) throw new ClientError('Invalid additional class.');
    const asserted = [...new Set([type, ...extras])];
    const properties = {};
    for (const [p, choices] of Object.entries(schema.choices)) {
      const fallback = p === 'supportsOperatingDomain' && (payload.domain || type === 'Buoy') ? [payload.domain || 'SurfaceDomain'] : [];
      const selected = payload.properties?.[p] ?? fallback;
      if (!Array.isArray(selected) || selected.some(v => !choices.includes(v))) throw new ClientError('Invalid value for ' + p + '.');
      if (selected.length && (p === 'hasNetworkRole' ? family !== 'NetworkNode' : family !== 'Platform')) throw new ClientError('Property does not apply to this class: ' + p);
      if (p === 'supportsControlMode' && selected.length && !asserted.some(t => schema.ancestry[t]?.includes('Vehicle'))) throw new ClientError('Control modes apply to vehicles.');
      properties[p] = [...new Set(selected)];
    }
    const types = classify(schema, asserted, properties, witnesses);
    return { type, asserted, properties, types };
  }
  async function previewEntity(payload) {
    const schema = await catalogSchema();
    return { types: catalogInput(payload, schema, payload.witnesses).types.filter(t => catalogClass(schema,t)) };
  }
  function saveEntity(payload, editing) {
    return queueMutation(async () => {
      const model = await readModel();
      const id = editing ? requireEntity(model, payload.id) : uid(payload.type);
      const previous = model.catalog.get(id);
      if (editing && (!previous || previous.revision !== payload.revision)) throw new ClientError('This instance changed. Reopen it before saving.',409);
      const witnesses={...previous?.witnesses};
      const mediaRelations={};
      for (const property of ['usesCommunicationMedium','usesCommunicationChannelType']) {
        const ids=payload.mediaRelations?.[property];
        if (ids===undefined) continue;
        if (!Array.isArray(ids)) throw new ClientError('Choose valid related instances.');
        const types=[payload.type,...(Array.isArray(payload.extraTypes) ? payload.extraTypes : [])];
        if (!ids.length && !model.schema.mediaTargets[payload.type]?.[property]) continue;
        mediaRelations[property]=[...new Set(ids.map(other=>validateMediaTarget(model,types,property,other)))];
        witnesses[property]=mediaRelations[property].flatMap(id=>classNames(model,id));
      }
      const draft = catalogInput(payload, model.schema, witnesses);
      const { type, asserted, properties, types } = draft;
      if (editing && !previous.asserted.includes(type) && !Object.keys(model.schema.groups).some(root => types.includes(root) && classNames(model,id).includes(root))) throw new ClientError('Choose a class within the existing concept.');
      const label = cleanName(payload.label, 'Label');
      const subject = G(id);
      const triples = [], changes = [];
      const put = (p, value) => triples.push(`${subject} ${G(p)} ${value} .`);
      const remove = (predicate, value='?old') => changes.push(`DELETE WHERE { GRAPH ${G(INSTANCE_GRAPH)} { ${subject} ${G(predicate)} ${value} } }`);
      for (const t of types) put(RDF+'type', iri(t));
      if (editing) {
        for (const t of previous.storedTypes) {
          if (!previous.asserted.includes(t) || catalogClass(model.schema,t) || TYPES.has(t)) remove(RDF+'type', iri(t));
        }
        changes.push(`DELETE WHERE { GRAPH ${G(INFERENCE_GRAPH)} { ${subject} ?p ?o } }`);
      }
      for (const [p, value] of [[RDFS+'label',label],[RDFS+'comment',editing ? String(payload.description ?? '').trim().slice(0,800) : description(payload.description)]]) {
        if (editing && (p === RDFS+'label' ? labelOf(model,id) === label : commentOf(model,id) === (payload.description || ''))) continue;
        if (editing) changes.push(`DELETE { GRAPH ${G(INSTANCE_GRAPH)} { ${subject} ${G(p)} ?text } } WHERE { GRAPH ${G(INSTANCE_GRAPH)} { ${subject} ${G(p)} ?text FILTER(LANG(?text) = "" || LANGMATCHES(LANG(?text), "en")) } }`);
        if (value) put(p,literal(value)+'@en');
      }
      for (const [p, values] of Object.entries(properties)) {
        if (editing) remove(NS+p);
        for (const v of values) put(NS+p,iri(v));
      }
      if (!editing && (types.includes('Platform') || types.includes('NetworkNode') || ['CableSegment','CommunicationLink'].includes(type))) {
        put(NS+'hasOperationalState',iri('Operational'));
        put(NS+'hasSecurityState',iri('NoCompromiseKnown'));
      }
      if (types.includes('NetworkNode') || type === 'CommunicationLink') {
        const networks = payload.networks ?? (payload.network ? [payload.network] : []);
        if (!Array.isArray(networks)) throw new ClientError('Choose valid networks.');
        const predicate = iri(type === 'CommunicationLink' ? 'hasLink' : 'hasNode');
        if (editing) changes.push(`DELETE WHERE { GRAPH ${G(INSTANCE_GRAPH)} { ?network ${predicate} ${subject} } }`);
        for (const network of new Set(networks)) {
          requireEntity(model,network,['CommunicationNetwork']);
          triples.push(`${G(network)} ${predicate} ${subject} .`);
        }
      }
      if (type === 'CommunicationLink' || type === 'DataFlow') {
        const endpoint = side => {
          const value = payload[side];
          if (editing && (value === '' || value === null)) return null;
          return requireEntity(model,value,[...NODE_TYPES]);
        };
        const source = endpoint('source');
        const target = endpoint('target');
        if (source && source === target) throw new ClientError('Source and target cannot be identical.');
        const stem = type === 'DataFlow' ? 'flow' : 'link';
        if (editing) {
          for (const suffix of ['SourceNode','TargetNode']) remove(NS+stem+suffix);
        }
        if (source) put(NS+stem+'SourceNode',G(source));
        if (target) put(NS+stem+'TargetNode',G(target));
        if (type === 'CommunicationLink') {
          if (editing) remove(NS+'carriedByCableSegment');
          if (payload.cable) put(NS+'carriedByCableSegment',G(requireEntity(model,payload.cable,['CableSegment'])));
        }
      }
      for (const [p,ids] of Object.entries(mediaRelations)) {
        if (editing) remove(NS+p);
        for (const other of ids) put(NS+p,G(other));
      }
      const inferred = types.filter(t => !asserted.includes(t)).map(t => `${subject} a ${iri(t)} .`);
      changes.push(`INSERT DATA { GRAPH ${G(INSTANCE_GRAPH)} { ${triples.join('\n')} } GRAPH ${G(INFERENCE_GRAPH)} { ${inferred.join('\n')} } }`);
      await update(changes.join(';\n'));
      const fresh=await readModel();
      if (['CommunicationMedium','CommunicationChannel','CommunicationTechnology'].some(root=>types.includes(root))) await syncMediaTypes(fresh);
      await recalculate(fresh);
      return { id, label, type, types };
    });
  }
  const addEntity = (payload = {}) => saveEntity(payload,false);
  const editEntity = (payload = {}) => saveEntity(payload,true);

  async function syncMediaTypes(model) {
    for (const [id,item] of model.catalog) {
      if (['CommunicationChannel','CommunicationTechnology'].some(root=>model.schema.groups[root].includes(item.primary))) await syncCatalogTypes(model,id);
    }
  }

  async function syncCatalogTypes(model,id) {
    const item = model.catalog.get(id);
    if (!item) return;
    const before = item.storedTypes.filter(t => !item.asserted.includes(t));
    const after = classNames(model,id).filter(t => !item.asserted.includes(t));
    const changed = [];
    for (const [operation,types] of [['DELETE',before.filter(t => !after.includes(t))], ['INSERT',after.filter(t => !before.includes(t))]]) {
      if (!types.length) continue;
      const triples = types.map(t => `${G(id)} a ${iri(t)} .`).join('\n');
      changed.push(`${operation} DATA { GRAPH ${G(INSTANCE_GRAPH)} { ${triples} } GRAPH ${G(INFERENCE_GRAPH)} { ${triples} } }`);
    }
    if (changed.length) await update(changed.join(';\n'));
  }

  function deleteEntity(payload = {}) {
    return queueMutation(async () => {
      const model = await readModel();
      const id = requireEntity(model,payload.id);
      if (!model.catalog.has(id)) throw new ClientError('Select a catalog instance.');
      if (payload.confirmed !== true) throw new ClientError('Confirm deletion first.');
      if (payload.revision && model.catalog.get(id).revision !== payload.revision) throw new ClientError('This instance changed. Review it before deleting.',409);
      if (model.references.get(id)?.length) throw new ClientError('Remove the listed references before deleting this instance.',409);
      // Recheck references in the same Fuseki write transaction as the deletion.
      const s = G(id);
      await update(`DELETE { GRAPH ${G(INSTANCE_GRAPH)} { ${s} ?p ?o } GRAPH ${G(INFERENCE_GRAPH)} { ${s} ?ip ?io } }
        WHERE { GRAPH ${G(INSTANCE_GRAPH)} { ${s} ?p ?o }
          OPTIONAL { GRAPH ${G(INFERENCE_GRAPH)} { ${s} ?ip ?io } }
          FILTER NOT EXISTS { GRAPH ?g { ?other ?rel ${s} } FILTER (?g != ${G(EXAMPLE_GRAPH)}) }
          FILTER NOT EXISTS { GRAPH ${G(INSTANCE_GRAPH)} { ${s} ?rel ?other } VALUES ?data { ${G(INSTANCE_GRAPH)} ${G(SIM_GRAPH)} } GRAPH ?data { ?other ?q ?v } }
        }`);
      if ((await readModel()).has(id)) throw new ClientError('A reference still exists. Refresh the catalog before deleting.',409);
      return { id };
    });
  }
  function removeReference(payload = {}) {
    return queueMutation(async () => {
      if (payload.confirmed !== true) throw new ClientError('Confirm removal of the reference first.');
      const model = await readModel();
      const id = requireEntity(model,payload.id);
      const ref = model.references.get(id)?.find(r => r.subject === payload.subject && r.object === payload.object && r.predicate === payload.predicate && r.graph === INSTANCE_GRAPH);
      if (!model.catalog.has(id) || !ref) throw new ClientError('Reference not found.',409);
      const p = display(ref.predicate);
      const graph = G(INSTANCE_GRAPH);
      const changes = [], records = [], ownerLinks = [];
      const removeRecord = record => records.push(record);
      if (['requiredEntity','dependentEntity'].includes(p) && hasType(model,ref.subject,['NetworkDependency'])) {
        if ((model.references.get(ref.subject) || []).some(r => r.object === ref.subject)) throw new ClientError('The dependency itself is referenced.',409);
        removeRecord(ref.subject);
      } else if (['hopLink','hasCandidateRoute','hasActiveRoute'].includes(p)) {
        const routes = p === 'hopLink' ? (model.references.get(ref.subject) || []).filter(r => r.object === ref.subject && r.predicate === NS+'hasRouteHop').map(r => r.subject) : [ref.object];
        if (routes.length !== 1 || !hasType(model,routes[0],['CommunicationRoute'])) throw new ClientError('Resolve the shared or missing route first.',409);
        const route = routes[0];
        const owners = (model.references.get(route) || []).filter(r => r.object === route);
        if (owners.some(r => r.graph !== INSTANCE_GRAPH || !['hasActiveRoute','hasCandidateRoute'].includes(display(r.predicate))) || new Set(owners.map(r => r.subject)).size > 1) throw new ClientError('This route has other references.',409);
        for (const hop of all(model,route,'hasRouteHop')) {
          if (!hasType(model,hop,['RouteHop']) || (model.references.get(hop) || []).some(r => r.object === hop && (r.subject !== route || r.predicate !== NS+'hasRouteHop'))) throw new ClientError('A route hop has other references.',409);
          removeRecord(hop);
        }
        ownerLinks.push(...owners);
        removeRecord(route);
      } else {
        const endpoints = ['flowSourceNode','flowTargetNode','linkSourceNode','linkTargetNode'];
        if (![...RELATIONS,'carriedByCableSegment', ...endpoints].includes(p)) throw new ClientError('Remove this reference in its owning graph first.',409);
        if (endpoints.includes(p) && (model.references.get(ref.subject) || []).some(r => ['hopLink','hasCandidateRoute'].includes(display(r.predicate)))) throw new ClientError('Remove the configured routes before disconnecting an endpoint.',409);
        changes.push(`DELETE DATA { GRAPH ${graph} { ${G(ref.subject)} ${G(ref.predicate)} ${G(ref.object)} } }`);
      }
      if (records.length) {
        const owned = records.map(G).join(', ');
        const allowedOwner = (s,p,o) => ownerLinks.map(r => `(${s} = ${G(r.subject)} && ${p} = ${G(r.predicate)} && ${o} = ${G(r.object)})`).join(' || ') || 'false';
        changes.push(`DELETE { GRAPH ${graph} { ?s ?p ?o } } WHERE {
          GRAPH ${graph} { ?s ?p ?o FILTER(?s IN (${owned}) || ${allowedOwner('?s','?p','?o')}) }
          FILTER NOT EXISTS { GRAPH ?g { ?from ?rel ?record }
            FILTER(?g != ${G(EXAMPLE_GRAPH)} && ?record IN (${owned}) && !(?g = ${graph} && (?from IN (${owned}) || ${allowedOwner('?from','?rel','?record')}))) }
        }`);
      }
      await update(changes.join(';\n'));
      const fresh = await readModel();
      if (records.some(record => fresh.has(record))) throw new ClientError('Another record still refers to this dependency or route.',409);
      if (['usesCommunicationMedium','usesCommunicationChannelType'].includes(p)) await syncMediaTypes(fresh);
      if (p === 'hasNetworkNode') await syncCatalogTypes(fresh,ref.subject);
      await recalculate(fresh);
      return { id };
    });
  }

  function replaceEnglishLabel(id, graph=INSTANCE_GRAPH, property='label') {
    const triple = `${G(id)} ${G(RDFS+property)} ?label`;
    return `DELETE { GRAPH ${G(graph)} { ${triple} } } WHERE { GRAPH ${G(graph)} { ${triple} FILTER (lang(?label) = "" || langMatches(lang(?label), "en")) } }`;
  }

  async function addRoute(payload = {}) {
    return queueMutation(async () => {
      const model = await readModel();
      const flow = requireEntity(model, payload.flow, ['DataFlow']);
      const name = cleanName(payload.label, 'Route label');
      const linkIds = Array.isArray(payload.links) ? payload.links : [];
      if (linkIds.length < 1 || linkIds.length > 30) throw new ClientError('Choose 1 to 30 ordered communication links.');
      for (const id of linkIds) requireEntity(model, id, ['CommunicationLink']);
      let current = first(model, flow, 'flowSourceNode');
      for (const link of linkIds) {
        if (first(model, link, 'linkSourceNode') !== current) {
          throw new ClientError('Ordered links must connect exactly, starting at the flow source.');
        }
        current = first(model, link, 'linkTargetNode');
      }
      if (current !== first(model, flow, 'flowTargetNode')) throw new ClientError('Last link must reach the flow target.');
      const priority = Number(payload.priority ?? 10);
      if (!Number.isInteger(priority) || priority < 1 || priority > 999) throw new ClientError('Priority must be an integer between 1 and 999.');
      const routeId = payload.id ? requireEntity(model,payload.id,['CommunicationRoute']) : uid('Route');
      const graph = G(INSTANCE_GRAPH);
      const changes = [], triples = [];
      const oldHops = all(model,routeId,'hasRouteHop').sort((a,b)=>Number(first(model,a,'hopIndex'))-Number(first(model,b,'hopIndex')));
      if (payload.id) {
        const owners = model.references.get(routeId) || [];
        if (!all(model,flow,'hasCandidateRoute').includes(routeId) || owners.some(r=>r.object===routeId && r.predicate===NS+'hasCandidateRoute' && r.subject!==flow)) throw new ClientError('This flow must be the sole owner of the route.',409);
        const current = {label:labelOf(model,routeId),priority:Number(first(model,routeId,'routePriority',99)),links:oldHops.map(h=>first(model,h,'hopLink'))};
        if (!payload.original || current.label!==payload.original.label || current.priority!==payload.original.priority || JSON.stringify(current.links)!==JSON.stringify(payload.original.links)) throw new ClientError('The route changed. Reload it before saving.',409);
        for (const [index,hop] of oldHops.entries()) {
          if ((model.references.get(hop)||[]).some(r=>r.object===hop && (r.subject!==routeId || r.predicate!==NS+'hasRouteHop'))) throw new ClientError('A route hop has other references.',409);
          if(index<linkIds.length) {
            for (const predicate of ['hopLink','hopIndex']) {
              changes.push(`DELETE WHERE { GRAPH ${graph} { ${G(hop)} ${iri(predicate)} ?old } }`);
            }
          } else {
            changes.push(`DELETE DATA { GRAPH ${graph} { ${G(routeId)} ${iri('hasRouteHop')} ${G(hop)} } }`,`DELETE WHERE { GRAPH ${graph} { ${G(hop)} ?p ?o } }`);
          }
        }
        changes.push(`DELETE WHERE { GRAPH ${graph} { ${G(routeId)} ${iri('routePriority')} ?old } }`, replaceEnglishLabel(routeId));
      } else {
        triples.push(`${G(routeId)} a ${iri('CommunicationRoute')}; ${G(RDFS+'comment')} ${literal(description(payload.description))}@en .`,
          `${G(flow)} ${iri('hasCandidateRoute')} ${G(routeId)} .`);
      }
      triples.push(`${G(routeId)} ${G(RDFS+'label')} ${literal(name)}@en; ${iri('routePriority')} "${priority}"^^${G(XSD+'positiveInteger')} .`);
      linkIds.forEach((link,index)=>{
        const hop=oldHops[index] || uid('Hop');
        triples.push(`${G(routeId)} ${iri('hasRouteHop')} ${G(hop)} .`);
        triples.push(`${G(hop)} a ${iri('RouteHop')}; ${iri('hopIndex')} "${index+1}"^^${G(XSD+'positiveInteger')}; ${iri('hopLink')} ${G(link)} .`);
      });
      changes.push(`INSERT DATA { GRAPH ${graph} { ${triples.join('\n')} } }`);
      await update(changes.join(';\n'));
      await recalculate(await readModel());
      return { id: routeId, label: name, flow };
    });
  }

  async function addDependency(payload = {}) {
    return queueMutation(async () => {
      const model = await readModel();
      const dependent = requireEntity(model, payload.dependent);
      const required = requireEntity(model, payload.required);
      if (dependent === required) throw new ClientError('An entity cannot depend on itself.');
      const type = String(payload.type || 'PhysicalAttachment');
      if (!DEP_TYPES.has(type)) throw new ClientError('Unknown dependency type.');
      const name = cleanName(payload.label, 'Dependency label');
      const existing = payload.id ? requireEntity(model,payload.id,['NetworkDependency']) : null;
      if(existing) {
        if(first(model,existing,'dependentEntity')!==dependent || first(model,existing,'requiredEntity')!==required) throw new ClientError('The dependency endpoints changed.',409);
        if (!payload.original || payload.original.label!==labelOf(model,existing) || payload.original.type!==display(first(model,existing,'dependencyType')) || payload.original.mandatory!==(first(model,existing,'isMandatory')==='true')) throw new ClientError('The dependency changed. Select it again before saving.',409);
        const subject=G(existing), graph=G(INSTANCE_GRAPH);
        await update([replaceEnglishLabel(existing),...['dependencyType','isMandatory'].map(p=>`DELETE WHERE { GRAPH ${graph} { ${subject} ${iri(p)} ?old } }`),
          `INSERT DATA { GRAPH ${graph} { ${subject} ${G(RDFS+'label')} ${literal(name)}@en; ${iri('dependencyType')} ${iri(type)}; ${iri('isMandatory')} "${Boolean(payload.mandatory)}"^^${G(XSD+'boolean')} } }`].join(';\n'));
        await recalculate(await readModel());
        return {id:existing,label:name};
      }
      if(payload.ifAbsent) {
        const match=Array.from(model.keys()).find(id=>hasType(model,id,['NetworkDependency']) && first(model,id,'dependentEntity')===dependent && first(model,id,'requiredEntity')===required && first(model,id,'dependencyType')===NS+type);
        if(match) return {id:match,label:labelOf(model,match)};
      }
      const id = uid('Dependency');
      const query = `INSERT DATA { GRAPH ${G(INSTANCE_GRAPH)} {
        ${G(id)} a ${iri('NetworkDependency')};
          ${G(RDFS + 'label')} ${literal(name)}@en;
          ${G(RDFS + 'comment')} ${literal(description(payload.description))}@en;
          ${iri('dependentEntity')} ${G(dependent)};
          ${iri('requiredEntity')} ${G(required)};
          ${iri('dependencyType')} ${iri(type)};
          ${iri('isMandatory')} "${Boolean(payload.mandatory)}"^^${G(XSD + 'boolean')} .
      } }`;
      await update(query);
      await recalculate(await readModel());
      return { id, label: name };
    });
  }

  function validateMediaTarget(model,types,property,id) {
    const rule=model.schema.propertyRanges[property];
    const target=requireEntity(model,id,[rule.range]);
    const eligible=types.map(t=>model.schema.mediaTargets[t]?.[property]).filter(Boolean);
    if (!model.catalog.has(target) || !eligible.length || !eligible.every(group=>hasType(model,target,group))) {
      throw new ClientError('Choose an existing instance matching the ontology restrictions for '+property+'.');
    }
    return target;
  }

  async function addRelation(payload = {}) {
    return queueMutation(async () => {
      const model = await readModel();
      const relation = String(payload.relation || '');
      const rule = RELATIONS.includes(relation) && model.schema.propertyRanges[relation];
      if (!rule?.domain || !rule.range) throw new ClientError('Unsupported relationship.');
      const subject = requireEntity(model, payload.subject, [rule.domain]);
      const object = ['usesCommunicationMedium','usesCommunicationChannelType'].includes(relation)
        ? validateMediaTarget(model,model.catalog.get(subject)?.asserted || [],relation,payload.object)
        : requireEntity(model, payload.object, [rule.range]);
      await update(`INSERT DATA { GRAPH ${G(INSTANCE_GRAPH)} { ${G(subject)} ${iri(relation)} ${G(object)} . } }`);
      if (['usesCommunicationMedium','usesCommunicationChannelType'].includes(relation)) await syncMediaTypes(await readModel());
      if (relation === 'hasNetworkNode') await syncCatalogTypes(await readModel(),subject);
      return { subject, relation, object };
    });
  }

  const stateFields = [
    {effect:'operational', predicate:'hasOperationalState', legacy:'Operational'},
    {effect:'security', predicate:'hasSecurityState', legacy:'NoCompromiseKnown'}
  ];

  function applyEventState(model, target, predicate, value) {
    const entity = model.get(target);
    if (entity) entity.set(NS+predicate, value ? [{type:'uri', value}] : []);
  }

  function existingEvent(history,payload) {
    const old=history.find(ev=>ev.id===payload.id);
    if (!old || !payload.original || ['type','target','description'].some(k=>old[k]!==payload.original[k])) throw new ClientError('This event changed. Select it again.',409);
    return old;
  }

  async function deleteEvent(payload = {}) {
    if (!payload.id || payload.confirmed!==true) throw new ClientError('Select an event and confirm its deletion.');
    return queueMutation(async () => {
      const model=await readModel();
      const history=extractHistory(model).events.reverse();
      const old=existingEvent(history,payload);
      const sg=G(SIM_GRAPH), event=G(old.id), injected=iri('runHasInjectedEvent');
      const changes=[
        `DELETE { GRAPH ${sg} { ?run ?p ?o } } WHERE { GRAPH ${sg} { ?run a ${iri('SimulationRun')}; ${injected} ${event}; ?p ?o . FILTER NOT EXISTS { ?run ${injected} ?other FILTER (?other != ${event}) } } }`,
        `DELETE WHERE { GRAPH ${sg} { ?run ${injected} ${event} } }`,
        `DELETE WHERE { GRAPH ${sg} { ${event} ?p ?o } }`
      ];
      await persistTimeline(model,history,old,null,changes,[]);
      return {id:old.id,deleted:true};
    });
  }

  async function addEvent(payload = {}) {
    return queueMutation(async () => {
      const model = await readModel();
      const target = requireEntity(model,payload.target);
      const type = String(payload.type || '');
      const history = extractHistory(model).events.reverse();
      const old = payload.id && existingEvent(history,payload);
      const sameTarget=old && old.type===type && old.target===target;
      if (!Object.hasOwn(EVENTS,type) || (!sameTarget && !EVENTS[type].types.some(t=>hasElementType(model,target,t)))) throw new ClientError('Choose a compatible event type and target.');
      const id = old ? old.id : uid('Event');
      const stamp = old ? old.timestamp : new Date(Math.max(Date.now(),Date.parse(history.at(-1)?.timestamp || '1970-01-01')+1)).toISOString();
      const comment = String(payload.description ?? ('Manually triggered on '+labelOf(model,target))).trim().slice(0,800);
      const sg=G(SIM_GRAPH);
      const changes=[], records=[];
      if (old) {
        changes.push(replaceEnglishLabel(id, SIM_GRAPH, 'comment'));
        if (comment) records.push(`${G(id)} ${G(RDFS+'comment')} ${literal(comment)}@en .`);
        if (old.type===type && old.target===target) {
          if (records.length) changes.push(`INSERT DATA { GRAPH ${sg} { ${records.join('\n')} } }`);
          await update(changes.join(';\n'));
          return {id,type,target,timestamp:stamp};
        }
        changes.push(replaceEnglishLabel(id,SIM_GRAPH));
        for (const p of ['eventType','eventTarget','simulatedResultState','simulatedSecurityState']) changes.push(`DELETE WHERE { GRAPH ${sg} { ${G(id)} ${iri(p)} ?v } }`);
      } else {
        records.push(`${G(uid('Run'))} a ${iri('SimulationRun')}; ${G(RDFS+'label')} "SOCNO simulation run"@en; ${G(RDFS+'comment')} "Manually triggered simulation run."@en; ${iri('runHasInjectedEvent')} ${G(id)} .`);
        records.push(`${G(id)} a ${iri('SimulatedEvent')}; ${iri('eventAt')} ${literal(stamp)}^^${G(XSD+'dateTime')} .`);
        if (comment) records.push(`${G(id)} ${G(RDFS+'comment')} ${literal(comment)}@en .`);
      }
      records.push(`${G(id)} ${G(RDFS+'label')} ${literal(type)}@en; ${iri('eventType')} ${iri(type)}; ${iri('eventTarget')} ${G(target)} .`);
      const rule=EVENTS[type];
      if (rule.operational) records.push(`${G(id)} ${iri('simulatedResultState')} ${iri(rule.operational)} .`);
      if (rule.security) records.push(`${G(id)} ${iri('simulatedSecurityState')} ${iri(rule.security)} .`);

      const changed={id,type,target,timestamp:stamp};
      const result=await persistTimeline(model,history,old,changed,changes,records);
      return {...changed,analysis:{...result.counts,affected:result.affectedEntities}};
    });
  }

  async function persistTimeline(model,history,old,changed,changes,records) {
    const sg=G(SIM_GRAPH), live=G(INSTANCE_GRAPH), base=G(EVENT_BASELINE);
    const baselineRows=await ask(`SELECT ?s ?p ?o WHERE { GRAPH ${base} { ?s ?p ?o } }`);
    const baseline=modelFromBindings(baselineRows.results.bindings);
    const start=old ? history.indexOf(old) : 0;
    const timeline=old ? history.slice() : [];
    timeline.splice(start,old ? 1 : 0,...(changed ? [changed] : []));
    const affected=new Map();
    for (const ev of [...(old ? history : []), ...(changed ? [changed] : [])]) {
      for (const field of stateFields) {
        if (!EVENTS[ev.type]?.[field.effect] || !model.has(ev.target)) continue;
        const key=ev.target+'|'+field.predicate;
        if (affected.has(key)) continue;
        affected.set(key,{target:ev.target,...field});
        const captured=first(baseline,ev.target,field.predicate);
        // Older events predate snapshots. Use the simulator reset state for those fields.
        const hadEffect=history.some(h=>h.target===ev.target && EVENTS[h.type]?.[field.effect]);
        const before=captured || (hadEffect ? NS+field.legacy : first(model,ev.target,field.predicate) || RDF+'nil');
        if (!captured) changes.push(`INSERT DATA { GRAPH ${base} { ${G(ev.target)} ${iri(field.predicate)} ${G(before)} } }`);
        if (old) applyEventState(model,ev.target,field.predicate,before===RDF+'nil' ? null : before);
      }
    }
    if (old) {
      const replaced=new Set(history.slice(start).map(e=>e.id));
      const derived=[...model.keys()].filter(i=>replaced.has(first(model,i,'impactForEvent')));
      const times=new Set(derived.map(i=>first(model,i,'impactAssessedAt')));
      for (const i of model.keys()) {
        const linkedEvents = all(model, i, 'reachabilityForEvent');
        // Assessments from older scenarios can be matched by their timestamp.
        const reach = hasType(model, i, ['ReachabilityAssessment']) &&
          (linkedEvents.length
            ? linkedEvents.some(event => replaced.has(event))
            : times.has(first(model, i, 'assessedAt', '-')));
        const alert=hasType(model,i,['DetectionAlert']) && times.has(first(model,i,'alertRaisedAt','-'));
        if (reach || alert) derived.push(i);
      }
      if (derived.length) changes.push(`DELETE { GRAPH ${sg} { ?s ?p ?o } } WHERE { VALUES ?s { ${derived.map(G).join(' ')} } GRAPH ${sg} { ?s ?p ?o } }`);
    }
    let result;
    for (const [index,ev] of timeline.entries()) {
      const rule=EVENTS[ev.type];
      const before=index>=start ? (result || analyze(model)) : null;
      const field=stateFields.find(f=>rule?.[f.effect]);
      const previous=field ? display(first(model,ev.target,field.predicate)) : null;
      for (const field of stateFields) {
        const value=EVENTS[ev.type]?.[field.effect];
        if (value) applyEventState(model,ev.target,field.predicate,NS+value);
      }
      if (index>=start) {
        result=analyze(model,{eventTarget:ev.target});
        const prior=new Map(before.flows.map(f=>[f.id,f]));
        const flows=[];
        for (const flow of result.flows) {
          const prev=prior.get(flow.id);
          const lost=flow.routes.filter(r=>!r.available && prev.routes.some(p=>p.id===r.id && p.available)).map(r=>r.label);
          if (prev.activeRoute!==flow.activeRoute || lost.length) {
            flows.push({id:flow.id,label:flow.label,status:flow.status,route:flow.routes.find(r=>r.id===flow.activeRoute)?.label,lost});
          }
        }
        const snapshot={targetLabel:labelOf(model,ev.target),property:field?.predicate,previous,value:field && rule[field.effect],flows};
        if (old) changes.push(`DELETE WHERE { GRAPH ${sg} { ${G(ev.id)} ${G(EVENT_RESULT)} ?old } }`);
        records.push(`${G(ev.id)} ${G(EVENT_RESULT)} ${literal(JSON.stringify(snapshot))} .`);
        records.push(...assessmentTriples(result,ev.id,ev.timestamp));
      }
    }
    for (const field of affected.values()) {
      const subject=G(field.target), predicate=iri(field.predicate), value=first(model,field.target,field.predicate);
      changes.push(`DELETE WHERE { GRAPH ${live} { ${subject} ${predicate} ?old } }`);
      if (value) changes.push(`INSERT DATA { GRAPH ${live} { ${subject} ${predicate} ${G(value)} } }`);
      if (old && !timeline.some(e=>e.target===field.target && EVENTS[e.type]?.[field.effect])) changes.push(`DELETE WHERE { GRAPH ${base} { ${subject} ${predicate} ?old } }`);
    }
    result ||= analyze(model);
    if (records.length) changes.push(`INSERT DATA { GRAPH ${sg} { ${records.join('\n')} } }`);
    changes.push(activeRouteUpdate(result));
    await update(changes.join(';\n'));
    return result;
  }

  async function reset() {
    return queueMutation(async () => {
      await update(`CLEAR SILENT GRAPH ${G(SIM_GRAPH)};
        CLEAR SILENT GRAPH ${G(EVENT_BASELINE)};
        DELETE { GRAPH ${G(INSTANCE_GRAPH)} { ?a ${iri('hasOperationalState')} ?old } }
        INSERT { GRAPH ${G(INSTANCE_GRAPH)} { ?a ${iri('hasOperationalState')} ${iri('Operational')} } }
        WHERE { GRAPH ${G(INSTANCE_GRAPH)} { ?a ${iri('hasOperationalState')} ?old } };
        DELETE { GRAPH ${G(INSTANCE_GRAPH)} { ?a ${iri('hasSecurityState')} ?sec } }
        INSERT { GRAPH ${G(INSTANCE_GRAPH)} { ?a ${iri('hasSecurityState')} ${iri('NoCompromiseKnown')} } }
        WHERE { GRAPH ${G(INSTANCE_GRAPH)} { ?a ${iri('hasSecurityState')} ?sec } }`);
      await recalculate(await readModel());
      return { reset: true, note: 'Simulation events removed; instance topology retained; statuses set to operational.' };
    });
  }

  function restoreExample(payload = {}) {
    if (payload.confirmed !== true) throw new ClientError('Confirm replacement of the live knowledge graph first.');
    return queueMutation(async () => {
      const example = G(EXAMPLE_GRAPH);
      const present = await ask(`ASK { GRAPH ${example} { ?s ?p ?o } }`);
      if (!present.boolean) throw new ClientError('The example knowledge graph is empty. Run fuseki-init to load it.',409);
      await update(`COPY GRAPH ${example} TO GRAPH ${G(INSTANCE_GRAPH)};
        CLEAR SILENT GRAPH ${G(SIM_GRAPH)};
        CLEAR SILENT GRAPH ${G(EVENT_BASELINE)};
        CLEAR SILENT GRAPH ${G(INFERENCE_GRAPH)}`);
      return { restored: true };
    });
  }

  const scenarioGraphs = [INSTANCE_GRAPH, SIM_GRAPH, INFERENCE_GRAPH, EVENT_BASELINE];
  const scenarioId = 'urn:socno:scenario-file';
  async function exportScenario() {
    const {Writer, DataFactory: rdf} = require('n3');
    const data = await ask(`SELECT ?g ?s ?p ?o WHERE { VALUES ?g { ${scenarioGraphs.map(G).join(' ')} } GRAPH ?g { ?s ?p ?o } }`);
    const writer = new Writer({format:'TriG', prefixes:{socno:NS}});
    writer.addQuad(rdf.namedNode(scenarioId), rdf.namedNode(RDF+'type'), rdf.namedNode(scenarioId+':v1'));
    function term(binding) {
      if (binding.type === 'uri') return rdf.namedNode(binding.value);
      if (binding.type === 'bnode') return rdf.blankNode(binding.value);
      return rdf.literal(binding.value, binding['xml:lang'] || (binding.datatype && rdf.namedNode(binding.datatype)));
    }
    for (const row of data.results.bindings) writer.addQuad(term(row.s),term(row.p),term(row.o),term(row.g));
    return {trig:await new Promise((resolve,reject)=>writer.end((err,text)=>err ? reject(err) : resolve(text)))};
  }

  function importScenario(payload = {}) {
    if (payload.confirmed !== true || typeof payload.trig !== 'string') throw new ClientError('Choose a scenario file and confirm replacement.');
    const {Parser, Writer, DataFactory:rdf} = require('n3');
    const graphs = new Map(scenarioGraphs.map(g=>[g,[]]));
    let manifest = false;
    try {
      for (const q of new Parser({format:'TriG'}).parse(payload.trig)) {
        if (q.graph.termType === 'DefaultGraph' && q.subject.value === scenarioId && q.predicate.value === RDF+'type' && q.object.value === scenarioId+':v1') {
          manifest = true;
          continue;
        }
        const triples = graphs.get(q.graph.value);
        if (!triples || q.graph.termType !== 'NamedNode') throw Error('Unexpected scenario graph.');
        for (const t of [q.subject,q.predicate,q.object,q.object.datatype].filter(Boolean)) {
          if (t.termType === 'NamedNode' && (!/^[a-z][a-z0-9+.-]*:/i.test(t.value) || /[<>\s"{}|^\x60\\]/u.test(t.value))) throw Error('Invalid absolute IRI.');
          if (!['NamedNode','BlankNode','Literal'].includes(t.termType)) throw Error('Unsupported RDF term.');
        }
        if (q.predicate.value === EVENT_RESULT) JSON.parse(q.object.value);
        triples.push(rdf.quad(q.subject,q.predicate,q.object));
      }
      if (!manifest) throw Error('Missing SOCNO scenario format marker.');
    } catch (err) { throw new ClientError('Invalid scenario file: '+err.message); }
    const writer = new Writer({format:'N-Triples'});
    const blocks = [...graphs].map(([name,triples])=>`GRAPH ${G(name)} { ${writer.quadsToString(triples)} }`);
    return queueMutation(async()=>{
      // Fuseki commits this entire update in one transaction, including empty graphs.
      await update([...scenarioGraphs.map(g=>'CLEAR SILENT GRAPH '+G(g)), 'INSERT DATA { '+blocks.join('\n')+' }'].join(';\n'));
      return {imported:true};
    });
  }

  async function health() {
    const response = await ask(`ASK { GRAPH <urn:socno:ontology> { <https://www.w3id.org/SOCNO> a <http://www.w3.org/2002/07/owl#Ontology> } }`);
    return { ok: Boolean(response.boolean), fuseki: 'connected', ontologyLoaded: Boolean(response.boolean) };
  }
  return { getState, addEntity, editEntity, deleteEntity, previewEntity, removeReference, addRoute, addDependency, addRelation, addEvent, deleteEvent, reset, restoreExample, exportScenario, importScenario, health };
}

module.exports = { NS, INSTANCE_GRAPH, SIM_GRAPH, EVENTS, TYPES, modelFromBindings, analyze, extractHistory, createSimulator, ClientError };
