#!/usr/bin/env python3
"""Minimal rdflib-backed HTTP SPARQL endpoint for integration tests (not used in Docker)."""
import json
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from rdflib import Dataset, URIRef

root = Path(__file__).resolve().parents[2]
dataset = Dataset()
dataset.graph(URIRef('urn:socno:ontology')).parse(root / 'node-red/ontology/SOCNO.ttl', format='turtle')
dataset.graph(URIRef('urn:socno:example')).parse(root / 'demo/demo.ttl', format='turtle')
dataset.graph(URIRef('urn:socno:instances')).parse(root / 'demo/demo.ttl', format='turtle')

class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        data = self.rfile.read(int(self.headers.get('Content-Length', '0'))).decode('utf-8')
        try:
            if self.path.endswith('/query'):
                result = dataset.query(data)
                out = result.serialize(format='json')
                if isinstance(out, str): out = out.encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/sparql-results+json')
                self.send_header('Content-Length', str(len(out)))
                self.end_headers()
                self.wfile.write(out)
            elif self.path.endswith('/update'):
                dataset.update(data)
                self.send_response(204); self.end_headers()
            else:
                self.send_error(404)
        except Exception as ex:
            print('Mock SPARQL failure:', data, repr(ex), file=sys.stderr)
            self.send_error(500, str(ex))

    def log_message(self, *args): pass

print('Mock Fuseki ready on 127.0.0.1:3337', flush=True)
HTTPServer(('127.0.0.1', 3337), Handler).serve_forever()
