#!/usr/bin/env bash
# Canonical operator entrypoint. Compatibility name delegates to the same launcher.
set -Eeuo pipefail
exec bash "$(dirname "$0")/kali-whatsapp-smoke.sh" "$@"
