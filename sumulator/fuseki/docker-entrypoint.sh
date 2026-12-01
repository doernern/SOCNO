#!/bin/sh
# The named Docker volume masks directories created during the image build.
# Fuseki 6.2.0 requires its TDB2 --loc directory to exist *before* startup.
set -eu

DATA_DIR=/fuseki/databases/socno
mkdir -p "$DATA_DIR"
echo "[SOCNO] Fuseki TDB2 data directory ready: $DATA_DIR"
exec /opt/fuseki/fuseki-server "$@"
