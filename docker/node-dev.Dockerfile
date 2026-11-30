# Development image for the API server. Source is bind-mounted; node_modules live in a volume.
FROM node:24-bookworm-slim
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
COPY docker/server-entrypoint.sh /usr/local/bin/server-entrypoint.sh
RUN chmod +x /usr/local/bin/server-entrypoint.sh
ENTRYPOINT ["server-entrypoint.sh"]
