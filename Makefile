.PHONY: dev build lint lint-fix format test test-run check e2e verify fix clean help

# Fail a pipeline when any command in it fails (so `npm ... | tail` keeps npm's exit code)
# (SHELL with flags, since macOS GNU Make 3.81 has no .SHELLFLAGS)
SHELL := /bin/bash -o pipefail

# Configuration
TAIL_LINES ?= 10
VERBOSE ?= 0

# Helper to run commands with controlled output
# Usage: $(call run,command,success_message)
define run
	@if [ "$(VERBOSE)" = "1" ]; then \
		$(1); \
	else \
		OUTPUT=$$($(1) 2>&1); \
		EXIT_CODE=$$?; \
		if [ $$EXIT_CODE -ne 0 ]; then \
			echo "$$OUTPUT" | tail -n 20; \
			exit $$EXIT_CODE; \
		else \
			echo "$$OUTPUT" | tail -n $(TAIL_LINES); \
			if [ -n "$(2)" ]; then echo "$(2)"; fi; \
		fi; \
	fi
endef

# Development (interactive - no suppression)
dev:
	npm run dev

# Build
build:
	$(call run,npm run build,✓ Build complete)

# Linting
lint:
	$(call run,npm run lint,✓ Lint passed)

lint-fix:
	$(call run,npm run lint:fix,✓ Lint fixes applied)

# Formatting - with proper summary
format:
	@OUTPUT=$$(npm run format 2>&1) || { echo "$$OUTPUT" | tail -n 20; exit 1; }; \
	echo "$$OUTPUT" | grep -E '\.(js|ts|jsx|tsx|json|css|md)' | tail -n $(TAIL_LINES); \
	echo "✓ Format complete"

# Testing
test-run:
	$(call run,npm run test:run)

test:
	npm run test

# Combined commands with proper error handling
check:
	@echo "→ Linting..."
	$(call run,npm run lint)
	@echo "→ Testing..."
	$(call run,npm run test:run,✓ All checks passed)

# Browser scenarios: the real dev server and UI in Chromium (see playwright.config.ts)
e2e:
	$(call run,npx playwright test,✓ Browser scenarios passed)

# The full check before a change is done: static checks, unit tests, build, browser scenarios,
# and the diff report against main (scripts/verify-report.mjs). See docs/verification.md.
verify:
	@$(MAKE) --no-print-directory check && \
	echo "→ Format check..." && npm run format:check 2>&1 | tail -n 1 && \
	echo "→ Building..." && $(MAKE) --no-print-directory build TAIL_LINES=1 && \
	echo "→ Browser scenarios..." && $(MAKE) --no-print-directory e2e TAIL_LINES=2 && \
	echo "→ Diff report..." && node scripts/verify-report.mjs

fix:
	@echo "→ Formatting..."; \
	npm run format 2>&1 | tail -n 3 && \
	echo "→ Fixing lint issues..." && \
	npm run lint:fix 2>&1 | tail -n 3 && \
	echo "✓ All fixes applied"

# Clean
clean:
	@rm -rf dist dist-server dist-site node_modules/.cache .eslintcache
	@echo "✓ Cleaned"

# Help (auto-generated from comments would be better, but keeping simple)
help:
	@echo "Usage: make [target] [VERBOSE=1] [TAIL_LINES=N]"
	@echo ""
	@echo "Targets:"
	@echo "  dev       Start development server (interactive)"
	@echo "  build     Build for production"
	@echo "  lint      Run ESLint"
	@echo "  lint-fix  Run ESLint with auto-fix"
	@echo "  format    Run Prettier"
	@echo "  test      Run tests (watch mode)"
	@echo "  test-run  Run tests once"
	@echo "  check     Run lint + tests"
	@echo "  e2e       Run the browser scenarios (Playwright)"
	@echo "  verify    Run everything before a change is done (docs/verification.md)"
	@echo "  fix       Run format + lint-fix"
	@echo "  clean     Remove build artifacts"
	@echo ""
	@echo "Options:"
	@echo "  VERBOSE=1      Show full output"
	@echo "  TAIL_LINES=N   Lines to show (default: 10)"
