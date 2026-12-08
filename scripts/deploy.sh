#!/usr/bin/env bash
# =============================================================================
#  FinTrack ERP - simple deployment (test server: hassan-dev)
# =============================================================================
#  1) Fetch Repo & Reset Commit  - get the latest code (or a chosen commit)
#  2) Build Application          - ./build.sh --prod, fix owner, restart
#  3) Full Deployment            - 1 + 2
#  4) Exit
#
#  Usage (on the server, as root):
#    chmod +x scripts/deploy.sh
#    ./scripts/deploy.sh
#
#  Never touches .env, uploads/ or certs/ (they are not in git).
# =============================================================================

set -uo pipefail

# ----------------------------- settings --------------------------------------
APP_DIR="${APP_DIR:-/var/www/ISPbillingApp}"   # git clone on the server
BRANCH="${BRANCH:-main}"
SERVICE="${SERVICE:-ispbilling}"              # systemd service name
APP_USER="${APP_USER:-ispbilling}"            # user the service runs as
PORT="${PORT:-8091}"                          # port set in the service file
BINARY="fintrack-erp"
# -----------------------------------------------------------------------------

line() { echo "============================================"; }
ok()   { echo -e "\e[32mOK\e[0m $*"; }
fail() { echo -e "\e[31mERROR\e[0m $*"; }
info() { echo -e "\e[36m>>\e[0m $*"; }
# Exit cleanly if the terminal closes instead of looping on empty input.
ask()  { if ! IFS= read -r -p "$2" "$1"; then echo; exit 0; fi; }
pause() { local _p; echo; ask _p "Press Enter to continue..."; }

if [ "$(id -u)" -ne 0 ]; then
  fail "Run as root (sudo ./scripts/deploy.sh)."
  exit 1
fi

cd "$APP_DIR" || { fail "Folder $APP_DIR not found."; exit 1; }
[ -d .git ] || { fail "$APP_DIR is not a git clone."; exit 1; }

fetch_and_reset() {
  info "Fetching origin/$BRANCH ..."
  git fetch origin "$BRANCH" || { fail "git fetch failed."; return 1; }

  echo
  echo "Current : $(git log -1 --oneline)"
  echo "Latest commits on origin/$BRANCH:"
  git log --oneline -10 "origin/$BRANCH"
  echo

  local target
  ask target "Commit to deploy (Enter = latest): "
  target="${target:-origin/$BRANCH}"
  git rev-parse --verify --quiet "$target^{commit}" >/dev/null || { fail "Unknown commit: $target"; return 1; }

  # Only tracked files are reset; .env, uploads/, certs/ stay as they are.
  git reset --hard "$target" || { fail "git reset failed."; return 1; }
  ok "Code is now at: $(git log -1 --oneline)"
}

build_app() {
  # Stop first so the running program file can be replaced.
  info "Stopping $SERVICE ..."
  systemctl stop "$SERVICE"

  info "Building (./build.sh --prod) - this takes a few minutes ..."
  if ! bash ./build.sh --prod; then
    fail "Build failed - starting the previous version again."
    systemctl start "$SERVICE"
    return 1
  fi

  # The service runs as $APP_USER, so it must own the program file.
  chown "$APP_USER:$APP_USER" "$BINARY" && chmod 750 "$BINARY"
  mkdir -p uploads certs
  chown -R "$APP_USER:$APP_USER" uploads certs

  info "Starting $SERVICE ..."
  systemctl start "$SERVICE"

  local i
  for i in $(seq 1 15); do
    if curl -sk "https://127.0.0.1:$PORT/health" | grep -q '"ok"'; then
      ok "App is running on port $PORT ($(git log -1 --oneline))"
      return 0
    fi
    sleep 2
  done
  fail "App did not answer on port $PORT. Last log lines:"
  journalctl -u "$SERVICE" -n 20 --no-pager
  return 1
}

while true; do
  clear
  line
  echo "        FINTRACK ERP DEPLOYMENT (TEST)"
  line
  echo "Folder : $APP_DIR"
  echo "Commit : $(git log -1 --oneline)"
  echo "Service: $SERVICE ($(systemctl is-active "$SERVICE"))"
  line
  echo "1) Fetch Repo & Reset Commit"
  echo "2) Build Application (./build.sh --prod)"
  echo "3) Full Deployment"
  echo "4) Exit"
  line
  ask choice "Select an option [1-4]: "
  case "$choice" in
    1) fetch_and_reset; pause ;;
    2) build_app; pause ;;
    3) fetch_and_reset && build_app; pause ;;
    4) exit 0 ;;
    *) echo "Invalid option"; sleep 1 ;;
  esac
done
