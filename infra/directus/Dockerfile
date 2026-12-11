# Directus with the ka-publish hook baked in. Not used by the default staging deploy (Workers Builds has no Docker,
# so services/cms pulls docker.io/directus/directus:12.7.0 and loads the hook from R2). Use this image once a
# pipeline with Docker can push to registry.cloudflare.com, then point services/cms/wrangler.toml `image` at it.
# Build from the repository root:  docker build -f infra/directus/Dockerfile -t quizman-cms:12.7.0 .
FROM directus/directus:12.7.0@sha256:f197911d949a37d882f781b0381955b851c86625435014cd67bdaf3eabcff2a7

# The hook has no build step and no dependencies of its own (package.json "path": "src/index.js").
COPY --chown=node:node infra/directus/extensions/ka-publish /directus/extensions/ka-publish
# Table and dashboard definitions the hook applies on start (src/setup.js).
COPY --chown=node:node infra/directus/schema /directus/extensions/ka-publish/schema

ENV TELEMETRY=false \
    WEBSOCKETS_ENABLED=false \
    EXTENSIONS_AUTO_RELOAD=false
EXPOSE 8055
