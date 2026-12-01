'use strict';

// Compile the named parents and conjunctive class definitions from the loaded SOCNO schema.
const NS = 'https://www.w3id.org/SOCNO#';
const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const OWL = 'http://www.w3.org/2002/07/owl#';
const local = iri => iri?.startsWith(NS) ? iri.slice(NS.length) : null;
const dimensions = { hasNetworkRole: 'NetworkRole', supportsOperatingDomain: 'OperatingDomain', supportsControlMode: 'ControlMode' };

function compileCatalog(model) {
  const objects = (s, p) => (model.get(s)?.get(p) || []).map(o => o.value);
  const classes = {};
  const propertyRanges = {};
  const classDefinitions = {};
  function expression(term) {
    if (local(term)) return local(term);
    for (const [operator,joiner] of [['intersectionOf',' AND '],['unionOf',' OR ']]) {
      let cell=objects(term,OWL+operator)[0];
      if (!cell) continue;
      const parts=[], seen=new Set();
      while (cell && cell!==RDF+'nil' && !seen.has(cell)) {
        seen.add(cell);
        parts.push(expression(objects(cell,RDF+'first')[0]));
        cell=objects(cell,RDF+'rest')[0];
      }
      return '('+parts.join(joiner)+')';
    }
    const property=local(objects(term,OWL+'onProperty')[0]);
    for (const [key,label] of [['someValuesFrom','some'],['allValuesFrom','only'],['hasValue','value'],
      ['minQualifiedCardinality','min'],['qualifiedCardinality','exactly'],['maxQualifiedCardinality','max']]) {
      const value=objects(term,OWL+key)[0];
      if (property && value!==undefined) return [property,label,local(value)||value,local(objects(term,OWL+'onClass')[0])].filter(Boolean).join(' ');
    }
    return term;
  }
  const choices = Object.fromEntries(Object.keys(dimensions).map(p => [p, []]));
  function condition(term) {
    if (local(term)) return { type: local(term) };
    const property = local(objects(term, OWL + 'onProperty')[0]);
    const value = local(objects(term, OWL + 'hasValue')[0]);
    const some = local(objects(term, OWL + 'someValuesFrom')[0]);
    return property && (value || some) ? { property, value, some } : null;
  }
  for (const [s] of model) {
    const name = local(s);
    if (!name) continue;
    const types = objects(s, RDF + 'type');
    for (const [p, range] of Object.entries(dimensions)) {
      if (types.includes(NS + range)) choices[p].push(name);
    }
    if (types.includes(OWL+'ObjectProperty')) {
      propertyRanges[name]={domain:local(objects(s,RDFS+'domain')[0]),range:local(objects(s,RDFS+'range')[0])};
    }
    if (!types.includes(OWL + 'Class')) continue;
    classDefinitions[name]=['subClassOf','equivalentClass'].flatMap(key=>
      objects(s,(key==='subClassOf' ? RDFS : OWL)+key).map(term=>(key==='subClassOf' ? 'rdfs:' : 'owl:')+key+' · '+expression(term)));
    const necessary = objects(s, RDFS + 'subClassOf').map(condition).filter(Boolean);
    const parents = [...necessary];
    const definitions = [];
    for (const eq of objects(s, OWL + 'equivalentClass')) {
      let cell = objects(eq, OWL + 'intersectionOf')[0];
      const parts = [], seen = new Set();
      while (cell && cell !== RDF + 'nil' && !seen.has(cell)) {
        seen.add(cell);
        parts.push(condition(objects(cell, RDF + 'first')[0]));
        cell = objects(cell, RDF + 'rest')[0];
      }
      if (cell === RDF + 'nil' && parts.length) {
        if (parts.every(Boolean)) definitions.push(parts);
        necessary.push(...parts.filter(Boolean));
      }
    }
    classes[name] = { necessary, definitions, parents };
  }
  const ancestry = {};
  function parents(type, visited = new Set()) {
    if (visited.has(type)) return visited;
    visited.add(type);
    for (const c of classes[type]?.necessary || []) if (c.type) parents(c.type, visited);
    return visited;
  }
  for (const type of Object.keys(classes)) ancestry[type] = [...parents(type)];
  const groups = {};
  for (const root of ['NetworkNode', 'Platform', 'CommunicationMedium', 'CommunicationChannel', 'CommunicationTechnology']) {
    groups[root] = Object.keys(classes).filter(t => ancestry[t].includes(root)).sort();
    groups[root] = [root, ...groups[root].filter(t => t !== root)];
  }
  const mediaTargets={};
  for (const [name,parents] of Object.entries(ancestry)) {
    mediaTargets[name]={};
    for (const p of ['usesCommunicationMedium','usesCommunicationChannelType']) {
      const rule=propertyRanges[p];
      if (!rule?.range || !parents.includes(rule.domain)) continue;
      const fillers=[...new Set(parents.flatMap(t=>classes[t]?.necessary || [])
        .filter(c=>c.property===p && c.some).map(c=>c.some))];
      mediaTargets[name][p]=fillers.length ? fillers.filter(t=>!fillers.some(u=>u!==t && ancestry[u]?.includes(t))) : [rule.range];
    }
  }
  const relevant = [...new Set(Object.values(groups).flat().flatMap(t => ancestry[t]))];
  for (const options of Object.values(choices)) options.sort();
  return { groups, choices, classDefinitions, propertyRanges, mediaTargets, classes: Object.fromEntries(relevant.map(t => [t, classes[t]])), ancestry };
}

// Subclass axioms run down to necessary facts. Only equivalences also run in reverse.
// An existential restriction needs a typed witness or an entailed existential.
function classify(schema, asserted, properties, witnesses = {}) {
  const types = new Set(asserted);
  const facts = new Set(), exists = new Set();
  for (const [p, values] of Object.entries(properties)) for (const v of values) facts.add(p + ':' + v);
  for (const [p, values] of Object.entries(witnesses)) for (const v of values) exists.add(p + ':' + v);
  let size;
  do {
    size = types.size + facts.size + exists.size;
    for (const [name, rule] of Object.entries(schema.classes)) {
      if (!rule) continue;
      if (types.has(name)) {
        for (const c of rule.necessary) {
          if (c.type) types.add(c.type);
          else if (c.value) facts.add(c.property + ':' + c.value);
          else exists.add(c.property + ':' + c.some);
        }
      } else if (rule.definitions.some(parts => parts.every(c => c.type ? types.has(c.type)
        : c.value ? facts.has(c.property + ':' + c.value) : exists.has(c.property + ':' + c.some)))) types.add(name);
    }
  } while (size !== types.size + facts.size + exists.size);
  return [...types].sort((a,b) => (schema.ancestry[b]?.length || 0) - (schema.ancestry[a]?.length || 0) || a.localeCompare(b));
}

module.exports = { compileCatalog, classify, dimensions };
