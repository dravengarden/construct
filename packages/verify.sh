#!/usr/bin/env bash
# Invoked by just verify-format inside the pinned repository shell.
set -euo pipefail
cd "$(dirname "$0")"
bun install --frozen-lockfile --registry=https://registry.npmjs.org
bun run typecheck
bun run test:unit
