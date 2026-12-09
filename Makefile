.PHONY: install frontend build release serve-public serve-internal verify

install:
	cd frontend && npm ci
	cd ops && npm ci

frontend:
	cd frontend && npm run dev

build:
	cd frontend && npm run build

# 发布：make release VERSION=v1（默认带调试资料；DEBUG=0 普通构建；DEFER=1 资料暂缓入库）
release:
	cd ops && node release.mjs --version $(VERSION) $(if $(filter 0,$(DEBUG)),--no-debug,--debug) $(if $(filter 1,$(DEFER)),--defer-materials,)

serve-public:
	cd ops && node public-server.mjs

serve-internal:
	cd ops && node internal-server.mjs

verify:
	cd ops && node verify.mjs
