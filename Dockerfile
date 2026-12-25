FROM rclone/rclone:1.76.1 AS rclone

FROM node:26-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY src ./src
COPY public ./public
COPY index.html tsconfig*.json vite.config.ts ./
RUN npm run build && npm prune --omit=dev

FROM node:26-alpine
WORKDIR /app
COPY --from=rclone /usr/local/bin/rclone /usr/local/bin/rclone
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY third-party-licenses/rclone/LICENSE /usr/share/licenses/rclone/LICENSE
COPY src/components/evangelion/LICENSE /usr/share/licenses/rcommander/evangelion-ui/LICENSE
COPY THIRD-PARTY-NOTICES.md /usr/share/licenses/rcommander/THIRD-PARTY-NOTICES.md
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 RCMD_DATA=/data RCLONE_CONFIG=/config/rclone.conf
RUN mkdir /data /config && chown node:node /data /config
WORKDIR /local
USER node
EXPOSE 8787
CMD ["node", "/app/dist/server/server.js"]
