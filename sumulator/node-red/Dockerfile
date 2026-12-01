FROM nodered/node-red:4.1.18-22
USER root
WORKDIR /data
COPY --chown=1000:1000 package.json /data/package.json
RUN npm install --omit=dev --no-audit --no-fund \
    && mkdir -p /data/public/vendor /data/state /data/landing \
    && cp /data/node_modules/cytoscape/dist/cytoscape.min.js /data/public/vendor/cytoscape.min.js \
    && chown -R 1000:1000 /data
COPY --chown=1000:1000 vendor/bootstrap/ /data/public/vendor/bootstrap/
COPY --chown=1000:1000 dashboard/ /data/dashboard/
COPY --chown=1000:1000 settings.js flows.json /data/
COPY --chown=1000:1000 lib/ /data/lib/
USER node-red
WORKDIR /usr/src/node-red
