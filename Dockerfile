FROM node:24-alpine
# Converts videos for old tablets.
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src src
COPY public public
COPY demo demo
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 STORAGE_DIR=/storage
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO /dev/null http://127.0.0.1:3000/ || exit 1
CMD ["node", "--env-file-if-exists=.env", "src/server.js"]
