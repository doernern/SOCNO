#!/bin/sh
set -eu
BASE="http://fuseki:3030/socno"
# Graph Store Protocol separates unchanged ontology, editable instances and event results.
ONT_IRI='urn:socno:ontology'
INST_IRI='urn:socno:instances'
ONTOLOGY='urn%3Asocno%3Aontology'
EXAMPLE_IRI='urn:socno:example'
EXAMPLE='urn%3Asocno%3Aexample'

has_graph() {
  ask="ASK { GRAPH <$1> { ?s ?p ?o } }"
  response="$(curl --retry 10 --retry-connrefused --retry-delay 2 -fsSG \
    --data-urlencode "query=${ask}" -H 'Accept: application/sparql-results+json' \
    "${BASE}/query")" || { echo '[SOCNO] Graph lookup failed.' >&2; exit 1; }
  if echo "$response" | grep -Eq '"boolean"[[:space:]]*:[[:space:]]*true'; then return 0; fi
  if echo "$response" | grep -Eq '"boolean"[[:space:]]*:[[:space:]]*false'; then return 1; fi
  echo '[SOCNO] Unexpected graph lookup response.' >&2
  exit 1
}

if has_graph "$ONT_IRI"; then
  echo '[SOCNO] Ontology graph already present; retaining original triples.'
else
  echo '[SOCNO] Loading unchanged SOCNO(8) ontology...'
  curl -fsS -X PUT -H 'Content-Type: text/turtle' --data-binary @/init/SOCNO.ttl \
    "${BASE}/data?graph=${ONTOLOGY}"
fi

# Refresh the bundled template independently of the editable live graph.
echo '[SOCNO] Updating the example knowledge graph...'
curl -fsS -X PUT -H 'Content-Type: text/turtle' --data-binary @/init/demo.ttl \
  "${BASE}/data?graph=${EXAMPLE}"

if has_graph "$INST_IRI"; then
  echo '[SOCNO] Instance graph already populated; keeping user data.'
else
  echo '[SOCNO] Loading demo instance graph...'
  curl -fsS -H 'Content-Type: application/sparql-update' \
    --data-binary "INSERT { GRAPH <${INST_IRI}> { ?s ?p ?o } } WHERE { GRAPH <${EXAMPLE_IRI}> { ?s ?p ?o } FILTER NOT EXISTS { GRAPH <${INST_IRI}> { ?a ?b ?c } } }" "${BASE}/update"
fi

echo '[SOCNO] Fuseki graphs ready.'
