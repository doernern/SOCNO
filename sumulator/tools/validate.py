#!/usr/bin/env python3
"""Offline validation: parse source Turtle, assert existing terms and demo references.
Also creates a compact JSON fixture from the actual user-provided RDF instance data.
"""
import json
from pathlib import Path
from rdflib import Graph, URIRef
from rdflib.namespace import RDF, RDFS, OWL

base = Path(__file__).resolve().parents[1]
ontology = Graph().parse(base / 'node-red/ontology/SOCNO.ttl', format='turtle')
instances = Graph().parse(base / 'demo/demo.ttl', format='turtle')
ns = 'https://www.w3id.org/SOCNO#'
needed = ['CableSegment', 'CommunicationLink', 'CommunicationNetwork', 'DataFlow', 'CommunicationRoute',
          'RouteHop', 'NetworkNode', 'SensorNode', 'GatewayNode', 'Vehicle', 'Buoy', 'AUV', 'ROV',
          'hasLink', 'hasNode', 'hasNetworkNode', 'supportsOperatingDomain', 'carriedByCableSegment',
          'linkSourceNode', 'linkTargetNode', 'hasOperationalState', 'hasSecurityState',
          'hasCandidateRoute', 'hasActiveRoute', 'routePriority', 'hasRouteHop', 'hopLink', 'hopIndex',
          'NetworkDependency', 'SimulationRun', 'SimulatedEvent', 'ImpactAssessment', 'DetectionAlert',
          'ReachabilityAssessment', 'assessmentSource', 'assessmentTarget', 'eventAt', 'eventTarget']
for name in needed:
    assert (URIRef(ns + name), RDF.type, None) in ontology, f'Missing from uploaded ontology: {name}'
assert len(ontology) > 2000 and len(instances) > 100
for _, predicate, obj in instances:
    if str(predicate).startswith(ns):
        assert (predicate, RDF.type, None) in ontology, f'Undeclared property in demo: {predicate}'
    if str(predicate) == str(RDF.type) and str(obj).startswith(ns):
        assert (obj, RDF.type, None) in ontology, f'Undeclared type in demo: {obj}'

bindings = []
for s, p, o in instances:
    def rdf_binding(node):
        if isinstance(node, URIRef):
            return {'type': 'uri', 'value': str(node)}
        return {'type': 'literal', 'value': str(node), 'datatype': str(node.datatype) if node.datatype else None}
    bindings.append({'s': rdf_binding(s), 'p': rdf_binding(p), 'o': rdf_binding(o)})
(base / 'node-red/tests/demo-bindings.json').write_text(json.dumps(bindings, ensure_ascii=False), encoding='utf-8')
print(f'OK: original ontology ({len(ontology)} triples), demo ({len(instances)} triples); {len(needed)} terms verified.')
