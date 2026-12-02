# SOCNO Simulator

A local development environment for evaluating the P0 functions of SOCNO(8). The simulator loads the supplied ontology under its original namespace, `https://www.w3id.org/SOCNO#`, and seeds a small fictional network with a shared physical cable and a redundant communication path.

## Start

Install Docker Engine or Docker Desktop with Compose V2. The first build needs internet access for the Docker images, Apache Jena Fuseki 6.2.0 and the Node-RED npm packages. Ports 1880 and 3030 must be free on the host.

```sh
# From the repository root
cd simulator
cp .env.example .env
# Optionally set NODE_RED_CREDENTIAL_SECRET in .env
docker compose up --build -d
docker compose ps --all
```

| Service | Local address |
| --- | --- |
| Simulator dashboard | http://127.0.0.1:1880/ or http://127.0.0.1:1880/dashboard/simulator |
| Node-RED editor | http://127.0.0.1:1880/red/ |
| Fuseki SPARQL query endpoint | http://127.0.0.1:3030/socno/query |

The `fuseki-init` job exits with code 0 when the ontology and instance graphs are ready. Read startup messages with `docker compose logs -f fuseki fuseki-init node-red`. Use `docker compose down` to stop the services and retain the data volumes.

The stack binds to loopback and the editor and API accept local requests without authentication. For remote access, place the services behind an authenticated TLS reverse proxy.

## Using the simulator

Open the [flow editor](http://127.0.0.1:1880/red/) to inspect the **Reload dashboard files → Load template, script and style → SOCNO Simulator UI** flow and edit the HTTP/function nodes. The dashboard markup, Vue component and stylesheet are separate files in `node-red/dashboard/`. Compose mounts that directory read-only into Node-RED. Edit the project files and click the inject button on **Reload dashboard files** to update the dashboard. The same node runs on startup. Deploy edits to the flow itself from Node-RED. Open the [dashboard](http://127.0.0.1:1880/dashboard/simulator). The simulator engine is maintained in `node-red/lib/simulator.js`.

In **Instances → Relationships**, choose **Communication link endpoints** or **Data flow endpoints**, select the instance, then edit both columns and choose **Save endpoints**. In the Catalog, a channel can reference media, and a technology can reference channels. Every catalog concept displays its subclass and equivalence axioms from the loaded ontology. For medium and channel assignments, the editor proposes existing instances that satisfy the property range and can witness the most specific inherited restrictions for the selected class. This is an authoring filter for OWL existential restrictions. The class definition and inferred classes show how these choices satisfy SOCNO subclass and equivalence axioms. For example, a wired channel using an optical fiber medium qualifies as an optical fiber communication channel.


- **Highlight network** emphasizes nodes and links assigned through `hasNode` and `hasLink`. Other elements stay visible at reduced opacity. The inspector lists every network membership. **Technologies, channels & media** toggles the complete communication stack.
- **Export scenario** downloads a Turtle-family TriG dataset containing live instances, catalog inferences, event history and the event replay baseline. **Import scenario** replaces these four graphs from a SOCNO export after confirmation. The installed ontology and example graph are shared across scenarios.
- **Impact** explains the active route, broken hops and directed reachability for each source?destination pair. The latest event lists the routes lost during that event.
- **Topology** shows directed communication links. Use **Highlight flow** to trace the active route with moving green dashes. Available alternatives appear in yellow. On a disconnected path, unavailable links appear in red and usable links in grey. Shared links take the color of the active path first, then an available alternative. Reduced-motion preferences keep the highlight static. Toggle **Cables, platforms & dependencies** to show the physical infrastructure and supporting relationships. Event labels identify the directly targeted node, cable or link. Red marks a failure event, purple a suspected intrusion and amber an observation. A label lists every event type recorded for that target. Select the target to see its event history, the recorded cause of its operational state and, for an unavailable link, the affected component. The cable inspector lists its logical links and dependent flows. The platform filter uses `supportsOperatingDomain`, for example `UnderwaterDomain`.
- **Instances → Catalog** reads the NetworkNode and Platform class hierarchies from the loaded ontology. Search for a class, or start with Network Node or Vehicle. Select network roles, operating domains and supported control modes to preview the inferred classes. Additional asserted classes supply known characteristics such as Unmanned Vehicle. The inventory includes instances of subclasses.
- **Edit instance** opens the existing record with its label, description, classification properties and applicable network, cable or endpoint assignments. Saving updates the same IRI. Select an assigned source or target node again to clear it. Each endpoint can be cleared independently when editing a link or flow. For example, changing Router Role to Relay Role reclassifies a network node. A vehicle with Underwater Domain and Autonomous Control Mode qualifies as Underwater Vehicle and Autonomous Vehicle. An AUV additionally requires UUV membership, which follows from Underwater Vehicle, Robot Vehicle and Unmanned Vehicle.
- **Delete instance** requires confirmation. Expand the reference list to inspect incoming and outgoing connections, including route hops, dependencies and event history. Disconnect a relationship, remove a dependency or remove a configured route as an explicit confirmed action. Simulation history can be cleared using Reset simulation.
- **Instances → Network** opens the editable topology. Connected catalog instances appear automatically. Drag an unused instance onto the canvas or click it in the palette. Selecting an instance opens its catalog details. Each mode shows its own connections. In either graph, scroll to zoom at the pointer, drag to pan, or Shift-scroll to move horizontally. In fullscreen, the topology inspector or the current workspace editor floats over the canvas and can be collapsed. In fullscreen, **Use in simulation** opens the event editor with the inspected target selected. **Topology** returns to the inspector in fullscreen. Move instances to arrange the diagram. Positions are saved in this browser. In Route mode, select a data flow and follow the highlighted directed links to its destination. Choose a saved candidate to edit its hops, label or priority. Lower numeric priorities are preferred. Link and Flow each accept two network nodes, a label and a description. Links also support network memberships and an optional cable segment. Select an existing link or flow on the canvas, its edge, or its entry in the editor dropdown to edit it in place.
- **Instances → Relationships** lets you select an RDF property and a source instance. Check or uncheck compatible targets to update the graph. Existing connections appear first. In the Network editor, choose Relationship and select the same endpoints, or select a saved edge.
- **Instances → Dependencies** uses the same checkboxes for each dependency type. A mandatory dependency propagates unavailability from the required instance to the dependent instance. An optional dependency records the association. You can edit the label, type and mandatory flag in either the Dependencies tab or the Network editor.
- **Simulation** displays the network beside the event editor. Choose an event type, select a compatible target on the canvas, and run the event. Select an entry in Event history to edit it and view its recorded result. The result lists the direct state change, flows that changed active route, and flows that lost a candidate route. Earlier events that predate these snapshots remain accessible with their recorded target. Changes to its type or target recalculate it and subsequent events against the current topology in chronological order. The event keeps its original time and identifier. Select **Delete event** to remove an incorrect entry and recalculate later events from the saved baseline. Select **New event** to start another simulation.
- **Impact** shows flow status, candidate routes, affected entities, unreachable nodes and rule-based topology alerts. Expand a flow’s candidate routes to see their priorities, availability and ordered communication links.
- **Reset simulation** removes simulated events and assessments and resets operational and security states. The knowledge graph retains the modeled instances, connections and routes.
- **Restore example KG** replaces the live instance graph with the saved example and clears simulation history and catalog inference after confirmation.

For events created before state snapshots were introduced, replay uses the simulator’s reset value for the affected field if its earlier value is unknown.

### Expected results for the C1 demo

| Observation | Baseline | After the cable failure |
| --- | --- | --- |
| Available links | 26 | 24 |
| Flow A, camera to shore | Primary route over C1 | Backup via the relay buoy |
| Flow B, hydrophone to shore | Primary route over C1 | Disconnected |
| Sensor B to shore | Reachable | Unreachable |

Two directed links depend on C1. A cable failure changes its operational state. An intrusion event sets the security state to `SuspectedCompromise` and connectivity is evaluated independently. Unusual behaviour records an observation without changing the operational state or confirming an attack.

The coastal mooring observatory provides an independent two-stage scenario. A **Cable cut** on **Coastal shore cable** moves **Coastal CTD telemetry** to its surface path. **Physical damage** to **Coastal relay buoy** then makes the flow unreachable through its mandatory hosting dependency. Delete the cable cut from history to restore the wired path while retaining the buoy failure.

The continental margin transect adds a fourth network with three instruments, two offshore corridors and a shared landing router. The vent chemistry flow has routes of six, six and nine hops. Cut the Western trunk cable to switch to the eastern backup, then damage the Offshore telemetry buoy to interrupt that backup as well.

## Architecture and storage

```text
Browser → Node-RED Dashboard 2.0 (Vue ui-template and locally served Cytoscape.js)
        → Node-RED HTTP In and Function nodes
        → /data/lib/simulator.js (SPARQL and directed graph analysis)
        → Apache Jena Fuseki 6.2.0 (persistent TDB2 store)
```

The dashboard and simulation engine run inside Node-RED. The browser loads Cytoscape from the simulator image. The path analysis is implemented in JavaScript.

| Named graph | Contents |
| --- | --- |
| `urn:socno:ontology` | Original SOCNO(8) schema triples, seeded on first startup |
| `urn:socno:example` | Baseline instance triples from `demo/demo.ttl`, used when restoring the example |
| `urn:socno:instances` | Demo network, user-created instances and their states |
| `urn:socno:catalog-inference` | Provenance of RDF types derived by the catalog and materialized in the instance graph |
| `urn:socno:event-baseline` | Original state values used when replaying edited events |
| `urn:socno:simulation` | Simulation runs, events, reachability and impact assessments, and alerts |

The `fuseki_data` volume stores the knowledge graph. The `node_red_state` volume stores editor flows under `/data/state/flows.json`. On first startup Node-RED seeds that file from the bundled flow. On upgrade it updates the dashboard widget when its template matches a known earlier release. A customized dashboard can be updated by merging the loader nodes and widget in the editor.

## Project files

| Path | Purpose |
| --- | --- |
| `docker-compose.yml`, `.env.example` | Services and local environment |
| `node-red/ontology/SOCNO.ttl` | Original SOCNO(8) ontology |
| `demo/demo.ttl` | Fictional instances and redundancy scenario |
| `fuseki/Dockerfile`, `fuseki/docker-entrypoint.sh`, `fuseki/init.sh` | Build Fuseki, prepare its data directory and seed missing graphs |
| `node-red/Dockerfile`, `node-red/package.json`, `node-red/settings.js` | Runtime, FlowFuse Dashboard and Cytoscape configuration |
| `node-red/flows.json`, `node-red/dashboard/simulator.html` | Importable flow and dashboard markup (with sibling simulator.js and simulator.css files) |
| `node-red/lib/simulator.js` | SPARQL operations, graph analysis, events and REST actions |
| `node-red/tests/`, `tools/validate.py`, `scripts/smoke-test.sh` | Offline, integration and live checks |
| `tools/build-flows.py` | Regenerate the flow after editing the dashboard |

## REST API

The Node-RED HTTP In nodes serve the API under `http://127.0.0.1:1880/api/socno`. Write requests modify the local knowledge graph.

| Method | Endpoint | Operation |
| --- | --- | --- |
| GET | `/health` | Check Fuseki connectivity and ontology availability |
| GET | `/state` | Read topology, relationships, resources, flow analysis, alerts and event history |
| POST | `/entities` | Create an instance with asserted classes, label, comment, properties and optional assignments |
| POST | `/catalog/preview` | Preview catalog classification for selected properties and classes |
| POST | `/catalog/update` | Edit an instance by IRI and revision |
| POST | `/catalog/delete` | Delete a confirmed, unreferenced catalog instance |
| POST | `/catalog/unlink` | Explicitly remove a confirmed reference shown in the catalog |
| POST | `/relations` | Connect existing instances with a supported SOCNO property |
| POST | `/routes` | Create or edit an ordered candidate route for a data flow |
| POST | `/dependencies` | Create or edit an explicit dependency |
| POST | `/events` | Record an event, or update one using its `id` and original type, target and comment |
| POST | `/restore-example` | Restore the example dataset with `{"confirmed":true}` |
| POST | `/events/delete` | Delete one event using its `id`, original type, target and comment, and `confirmed: true`. Recalculate subsequent effects. |
| GET | `/scenario/export` | Return a TriG scenario in the `trig` field |
| POST | `/scenario/import` | Replace scenario graphs from `trig` with `confirmed: true` |
| POST | `/reset` | Reset statuses and clear simulation history and assessments |

```sh
curl -sS http://localhost:1880/api/socno/health

curl -sS -X POST http://localhost:1880/api/socno/events \
  -H 'Content-Type: application/json' \
  -d '{"type":"CableCut","target":"https://www.w3id.org/SOCNO#Sim_Cable_C1"}'

curl -sS -X POST http://localhost:1880/api/socno/reset \
  -H 'Content-Type: application/json' -d '{}'
```

## Local checks

The offline checks require Python 3 with `rdflib` and Node.js 18 or later.

```sh
python tools/validate.py
node --test node-red/tests/test-analysis.js
# Optional integration run against a temporary rdflib store
python node-red/tests/mock-fuseki.py &
node node-red/tests/test-api.js
node node-red/tests/test-catalog.js
```

The integration test writes to the temporary mock store. The live smoke test, `sh scripts/smoke-test.sh`, injects an event into a running stack and resets its simulation afterwards.

## Updating the ontology or dashboard

To replace only the ontology graph in an existing Fuseki store after editing the Turtle file, run the following command.

```sh
curl -fsS -X PUT -H 'Content-Type: text/turtle' \
  --data-binary @node-red/ontology/SOCNO.ttl \
  'http://localhost:3030/socno/data?graph=urn%3Asocno%3Aontology'
```

To regenerate a changed flow or widget loader, run `python tools/build-flows.py` followed by `docker compose up --build -d`. For a customized, persisted flow, merge the file loader nodes and widget in the Node-RED editor. To deliberately replace **all saved editor flows** with the version in the image, use the following commands.

```sh
docker compose exec node-red sh -c 'cp /data/flows.json /data/state/flows.json'
docker compose restart node-red
```

To restore the demo data, choose **Restore example KG** in the dashboard and confirm. The operation copies `urn:socno:example` into `urn:socno:instances` and clears simulation and inference data. Node-RED keeps its saved editor flows.

## Ontology coverage and deferred simulation work

The bundled SOCNO schema defines six incident types. The event editor supports all six. Cable cuts, physical damage, link disruptions and node failures set the operational state to failed. Intrusion sets a security flag. Unusual behavior records an observation. The engine evaluates directed reachability, ordered candidate routes, cable support and mandatory dependencies after an event.

| Ontology area | What the simulator currently leaves out |
| --- | --- |
| Interfaces and terminations | `CommunicationInterface`, `Transmitter`, `Receiver`, `Transceiver` and `Modem` have no independent behavior. A cable can have terminations, but `terminationAtInterface`, `hasTransmittingInterface` and `hasReceivingInterface` do not participate in the link availability calculation. |
| Communication media, channels and technologies | The catalog includes communication media, channels and technologies with their ontology subclasses. Use Network ? Relationship to connect a link or network to its technology, a technology to its channel, and a channel to its medium. The Simulation canvas shows operational targets; media, channels and technologies remain available in Instances. The engine does not evaluate compatibility among them, or derive link behavior from `usesCommunicationMedium`, `usesCommunicationChannelType` or `usesCommunicationTechnology`. |
| Communication systems and network composition | `CommunicationSystem` and its subsystems, technology-specific network subclasses, and `CommunicationEcosystem` have no system-level behavior. Network memberships can be edited. Cross-network communication requires explicit directed links, independently of `connectsNetwork`, `hasNetwork` or `usesNetworkTechnology`. |
| Roles and observations | Roles can classify a node. The engine does not execute role-specific aggregation, forwarding or actuation. Network-specific roles through `NetworkRoleAssignment` and observation properties such as `transmitsObservation`, `aggregatesObservation` and `forwardsObservation` have no simulation rules. |
| Vehicles, control and operations | Platform subclasses, domains and supported control modes are catalog characteristics. The engine does not execute `VehicleOperation`, change the active mode or domain during an operation, or model the behavior of a `ControlStation`, `Controller` or `HumanOperator`. |
| Collections and swarms | `PlatformCollection`, `Swarm` and `BionicSwarm` membership does not produce collective movement, coordination, or automatic failure propagation. |
| Dependencies | All four dependency types use the same mandatory/optional availability rule. For example, a `PowerSupply` dependency does not model available power, and a `ControlDependency` does not simulate control commands. |
| State transitions and evidence | Events do not produce `Degraded`, `UnknownCondition`, `ConfirmedCompromise` or `UnknownSecurityState`. Existing degraded links remain usable. Unknown operational condition is treated as unavailable for modeled assets. Reachability results are binary and never produce `UnknownReachability`. Alerts report unreachable flows. There is no independent detector or alert-driven impact assessment through `impactForAlert`. |

## Modeling and evaluation scope

- The operator supplies ground-truth events. Alerts record connectivity losses following simulated state changes. Independent intrusion detection is outside the model.
- The algorithm treats the instantiated topology as complete and computes directed paths. This closed-world assumption applies to simulation. Missing RDF triples do not entail OWL conclusions.
- A physical `CableSegment` can carry multiple directed `CommunicationLink` instances. Instantiate both layers.
- A `DataFlow` can use its configured `CommunicationRoute` instances. The breadth-first reachability calculation considers the directed network independently.
- Resource filtering uses operating domains. Position, distance, resource availability, capability and inspection rankings are outside the filter.
- Flows represent logical paths. The simulator excludes packet traffic, bandwidth, latency, delay, BER, link-quality metrics and SHACL validation.
- The environment is designed for local development. Multiuser access control, transactions spanning several SPARQL update requests, and complex fault correlation are outside its scope.

## Troubleshooting

- For service state and startup logs, use `docker compose ps --all` and `docker compose logs --tail=100 fuseki fuseki-init node-red`.
- If initialization fails, inspect `docker compose logs fuseki-init`, the Turtle syntax and the service connectivity.
- For a blank dashboard, open the editor under `/red/` and check the ui-template and FlowFuse Dashboard installation. Check the browser console for errors loading `/assets/vendor/cytoscape.min.js`.
- The initial build downloads the Apache distribution and npm dependencies. Docker Engine and Compose V2 must be installed locally.
- For `Directory does not exist: /fuseki/databases/socno`, use the supplied Fuseki Dockerfile and entrypoint. The named volume mounts over the image directory, and Fuseki 6.2.0 expects its TDB2 directory to exist before startup. The entrypoint creates the directory on each run. Rebuild with `docker compose up --build -d` and check the service logs. To create the directory once on an older installation, run the following commands.

```sh
docker compose run --rm --no-deps --entrypoint sh fuseki -c 'mkdir -p /fuseki/databases/socno'
docker compose up -d
```
