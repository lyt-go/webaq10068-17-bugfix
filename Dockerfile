# 生产镜像：发布管线构建 + 公开站点/内部值班台分端口运行。
# 公开站点 5173；内部值班台 5174（compose 里只绑回环，不对外公开）。

FROM node:20-alpine AS build
WORKDIR /srv/web
COPY frontend/package.json frontend/package-lock.json ./frontend/
RUN cd frontend && npm ci --no-audit --no-fund
COPY frontend ./frontend
COPY ops ./ops
# 用发布管线产出一次带调试资料的发布：公开资产与 .map 在此分离
RUN node ops/release.mjs --version docker --debug

FROM node:20-alpine
WORKDIR /srv/web
COPY --from=build /srv/web/var ./var
COPY ops ./ops
ENV PUBLIC_HOST=0.0.0.0 INTERNAL_HOST=0.0.0.0
EXPOSE 5173 5174
CMD ["sh", "-c", "node ops/public-server.mjs & node ops/internal-server.mjs"]
