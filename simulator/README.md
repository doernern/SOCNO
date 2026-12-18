# SOCNO-S Simulator

SOCNO-S is a browser-based simulator for maritime and underwater communication networks described with the [SOCNO ontology](../ontology/SOCNO.ttl). It lets you edit network topologies, configure data routes, and examine how simulated events affect connectivity. A fictional example network is available on first startup.

## Getting started

Install Docker with Compose V2. The first build downloads dependencies and requires internet access. Ports 1880 and 3030 must be available on the host.

Start the stack from the repository root.

```sh
cd simulator
docker compose up --build -d
```

Open the simulator dashboard once the services are running. The stack binds to localhost and is intended for local use.

| Service | Address |
| --- | --- |
| Simulator dashboard | <http://127.0.0.1:1880/dashboard/simulator> |
| Node-RED editor | <http://127.0.0.1:1880/red/> |
| Fuseki SPARQL endpoint | <http://127.0.0.1:3030/socno/query> |

Run `docker compose down` from the `simulator` directory to stop the stack. Docker volumes retain the RDF data and saved Node-RED flows.

## Example scenario

On a fresh installation, the demo includes two data flows that share **Cable C1 – shared trunk**. The cable carries two directed communication links. Run a cable-cut event to see how each flow responds.

1. Open **Simulation** and select **Cable cut**.
2. Select **Cable C1 – shared trunk** as the target and click **Run simulation**.
3. Open **Impact** to inspect route availability and directed reachability.

| Flow | Before the event | After the cable cut |
| --- | --- | --- |
| Flow A | Uses its primary route over C1 | Switches to the backup route via the relay buoy |
| Flow B | Uses its primary route over C1 | Loses its only route. Sensor B can no longer reach the shore sink. |

**Reset simulation** clears event history and assessments and resets asset states while retaining the topology. **Restore example KG** replaces the current instances with the bundled example and clears the simulation history. Use **Export scenario** first if you want to keep your current scenario.

## Modelling and simulation

Use **Instances** to create and edit platforms, network nodes, physical assets, directed links, and dependencies. For each data flow, define the source, destination, and candidate routes as ordered sequences of links. The simulator prefers available routes with lower numerical priority values.

The engine evaluates link availability from the configured topology, cable segments, asset states, and mandatory dependencies. It computes directed reachability independently of the routes configured for a particular flow. Operators supply events, and the simulator records their effects on routes and connectivity. Operational and security states are tracked separately. A suspected intrusion event updates the security state, and rule-based alerts report when configured flows become unreachable.

## RDF data and evaluation

The browser dashboard and simulation engine run in Node-RED. Apache Jena Fuseki stores the knowledge graph in named graphs.

| Named graph | Contents |
| --- | --- |
| `urn:socno:ontology` | Bundled SOCNO ontology |
| `urn:socno:instances` | Editable topology, route configuration, and current asset states |
| `urn:socno:simulation` | Events, reachability and impact assessments, and alerts |

The [SPARQL evaluation notebooks](../evaluation/) query the running Fuseki instance. Run the setup cell and then the queries for the module you want to evaluate. Use **Export scenario** and **Import scenario** to transfer scenario data, including event history, between installations as TriG.

Startup seeds the ontology graph when it is empty. To load the bundled ontology into an existing installation, run the following command from the `simulator` directory. It replaces the ontology graph with the bundled Turtle file.

```sh
curl -fsS -X PUT -H 'Content-Type: text/turtle' \
  --data-binary @node-red/ontology/SOCNO.ttl \
  'http://127.0.0.1:3030/socno/data?graph=urn%3Asocno%3Aontology'
```

## Checks

Check the running stack from the `simulator` directory. The health endpoint reports Fuseki connectivity and ontology availability.

```sh
docker compose ps --all
curl -fsS http://127.0.0.1:1880/api/socno/health
```

If startup fails, inspect the service logs with `docker compose logs --tail=100 fuseki fuseki-init node-red`.

Use Node.js to run the topology analysis tests.

```sh
node --test node-red/tests/test-analysis.js
```
