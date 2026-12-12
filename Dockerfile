FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY storage/package.json storage/package-lock.json storage/
COPY arc/package.json arc/package-lock.json arc/
RUN npm --prefix storage ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm --prefix arc ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm cache clean --force
COPY package.json server.mjs desk.mjs ./
COPY lib lib
COPY public public
COPY fixtures fixtures
COPY evidence evidence
COPY storage storage
COPY arc arc
ENV DESK_MODE=testnet DESK_DIR=/app/evidence/testnet DESK_BIND=0.0.0.0 PORT=10000 WALRUS_READ=aggregator
USER node
EXPOSE 10000
CMD ["node", "server.mjs"]
