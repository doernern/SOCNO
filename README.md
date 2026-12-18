# SOCNO - Smart Ocean Communication Network Ontology

[![Format](https://img.shields.io/badge/Format-JSON_LD-blue.svg)](https://doernern.github.io/SOCNO/ontology/documentation/ontology.jsonld) [![Format](https://img.shields.io/badge/Format-RDF/XML-blue.svg)](https://doernern.github.io/SOCNO/ontology/documentation/ontology.owl) [![Format](https://img.shields.io/badge/Format-N_Triples-blue.svg)](https://doernern.github.io/SOCNO/ontology/documentation/ontology.nt) [![Format](https://img.shields.io/badge/Format-TTL-blue.svg)](https://doernern.github.io/SOCNO/ontology/documentation/ontology.ttl)

SOCNO is an OWL ontology for describing maritime and underwater communication networks. It connects physical platforms and infrastructure to logical network nodes, communication links, and data flows. It also provides vocabulary for recording operational and security states and assessing how simulated events affect network reachability.

## Key Features

* **Platforms and vehicle operations.** Describe vessels, buoys, underwater vehicles, and their operating domains, control systems, and control modes.
* **Network topology and roles.** Represent communication networks and ecosystems, directed links, and roles that nodes perform in specific networks.
* **Communication systems and technologies.** Describe hosted systems, their interfaces, and the technologies, channels, and media they use.
* **Physical infrastructure and dependencies.** Relate logical links to cable segments and terminations, and record which assets depend on power, physical attachment, data transport, or control.
* **Data flows and routing.** Specify sources and destinations, candidate and active routes, and the ordered hops and priorities of each route.
* **States, events, and impact.** Model operational and security states separately, and record simulated events, reachability assessments, alerts, and affected entities.
* **Sensor observations.** Reuse SOSA and SSN to describe observations and systems, and represent how nodes transmit, receive, forward, or aggregate observations.

## SOCNO-S simulation framework

SOCNO-S provides a browser interface for editing network topologies, configuring routes, and exploring how simulated events affect connectivity and route selection. It stores the RDF knowledge graph in Apache Jena Fuseki. [Setup and test instructions](simulator/README.md).

## Documentation

An Ontology Specification Draft was automatically generated with the help of the WIDOCO wizard.

[![Documentation](https://img.shields.io/badge/Documentation-Ontology_Specification_Draft-blue.svg)](https://www.w3id.org/SOCNO/)

## Visualization

[![Visualize with](https://img.shields.io/badge/Visualize_with-WebVowl-blue.svg)](https://doernern.github.io/SOCNO/ontology/documentation/webvowl/index.html#)

## How to cite
If you want to use this ontology in your own research, please cite as:
```

```
If you are using a BiBTex-file, you can copy the following:
```

```

## License
All resources are licensed under Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International.

[![License](https://img.shields.io/badge/License-https://creativecommons.org/licenses/by_nc_sa/4.0/-blue.svg)](https://creativecommons.org/licenses/by-nc-sa/4.0/)
