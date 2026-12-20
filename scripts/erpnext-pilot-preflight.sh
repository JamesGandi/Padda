#!/usr/bin/env bash
set -euo pipefail

failures=0

check() {
  local label="$1"
  shift
  if "$@" >/dev/null 2>&1; then
    printf 'PASS  %s\n' "$label"
  else
    printf 'FAIL  %s\n' "$label"
    failures=$((failures + 1))
  fi
}

printf 'Padda ERPNext pilot host preflight\n'
printf '%s\n' 'This check does not install software, start containers, or change system settings.'
printf '\n'

check "Git is installed" command -v git

if command -v docker >/dev/null 2>&1; then
  printf 'INFO  Docker runtime detected\n'
  check "Docker daemon is reachable" docker info
  check "Docker Compose v2 is available" docker compose version
  check "Docker Buildx is available" docker buildx version
elif command -v podman >/dev/null 2>&1; then
  printf 'INFO  Podman runtime detected\n'
  check "Podman is operational" podman info
  check "Podman Compose is available" podman compose version
else
  printf 'FAIL  Docker or Podman must be installed\n'
  failures=$((failures + 1))
fi

printf '\n'
if (( failures > 0 )); then
  printf 'Preflight failed: %s check(s) need attention.\n' "$failures"
  exit 1
fi

printf 'Preflight passed. This only confirms host prerequisites; it does not prove ERPNext is installed or operational.\n'
