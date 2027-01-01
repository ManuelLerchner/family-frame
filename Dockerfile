FROM node:24-alpine
# Converts videos for old tablets.
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY package.json package-lock.json ./
# The orientation worker needs one of the runtime's many builds.
RUN npm ci --omit=dev && npm cache clean --force \
  && find node_modules/onnxruntime-web/dist -type f ! -name 'ort.wasm.bundle.min.mjs' ! -name 'ort-wasm-simd-threaded.wasm' -delete
# Created first, or ADD would give the folder the file's mode and nobody could open it.
RUN mkdir models
# Recognises photos lying on their side. MIT, github.com/duartebarbosadev/deep-image-orientation-detection
ADD --chmod=644 --checksum=sha256:cffe911c1dff47fbfbbd90110aaab9c07134645c460d35b3ae8832079bea91ba \
  https://github.com/duartebarbosadev/deep-image-orientation-detection/releases/download/v2/orientation_model_v2_0.9882.onnx models/orientation.onnx
COPY src src
COPY public public
COPY demo demo
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 STORAGE_DIR=/storage
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO /dev/null http://127.0.0.1:3000/ || exit 1
CMD ["node", "--env-file-if-exists=.env", "src/server.js"]
