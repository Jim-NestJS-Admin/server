FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY nest-cli.json tsconfig*.json ./
COPY src ./src
RUN pnpm build && mkdir -p private && find src -type f ! -name '*.menu.json' -delete
RUN CI=true pnpm prune --prod
# 保留一次性迁移实现，移除开发命令入口。
RUN rm -f dist/scripts/jim.js dist/scripts/codegen.js dist/scripts/codegen-mcp.js dist/scripts/export-openapi.js dist/scripts/review-workflow.js dist/scripts/plugin-cli.js
# 严格 umask 导出的归档只对构建用户可读，运行用户需要读取版本和菜单。
RUN chmod 0644 package.json && chmod -R a+rX src/modules \
    && touch dist/.production && find dist -type f \( -name '*.map' -o -name '*.d.ts' \) -delete

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/src/modules ./src/modules
COPY --from=build --chown=node:node /app/private ./private
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
