FROM eclipse-temurin:21-jre-jammy
ARG JENA_VERSION=6.2.0
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && curl -fsSL --retry 3 "https://archive.apache.org/dist/jena/binaries/apache-jena-fuseki-${JENA_VERSION}.tar.gz" -o /tmp/fuseki.tgz \
    && mkdir -p /opt/fuseki /fuseki/databases \
    && tar xzf /tmp/fuseki.tgz --strip-components=1 -C /opt/fuseki \
    && rm /tmp/fuseki.tgz
COPY docker-entrypoint.sh /usr/local/bin/socno-fuseki-entrypoint.sh
RUN chmod 755 /usr/local/bin/socno-fuseki-entrypoint.sh
WORKDIR /opt/fuseki
EXPOSE 3030
ENTRYPOINT ["/usr/local/bin/socno-fuseki-entrypoint.sh"]
CMD ["--tdb2", "--loc=/fuseki/databases/socno", "--update", "/socno"]
