#!/usr/bin/env bash
set -euo pipefail
# Use existing native tools only; no apt/npm installation or migration.
node --check r85-start.cjs
node --check r85-preflight.cjs
node r85-preflight.cjs

