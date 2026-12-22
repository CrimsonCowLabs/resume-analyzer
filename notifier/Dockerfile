FROM node:24-slim
LABEL org.opencontainers.image.source=https://github.com/CrimsonCowLabs/resume-analyzer
WORKDIR /notifier
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3001 \
    DATA_DIR=/data
# The only place the notifier keeps data. A new volume takes on this ownership.
RUN mkdir /data && chown node:node /data
VOLUME /data
COPY . .
USER node
EXPOSE 3001
# Only connects, because every request counts as a failed visit.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=1s \
  CMD ["node", "-e", "require('node:net').connect(process.env.PORT, '127.0.0.1').on('connect', () => process.exit(0)).on('error', () => process.exit(1))"]
CMD ["node", "server.ts"]
