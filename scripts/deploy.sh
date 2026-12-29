#!/usr/bin/env bash
#
# Deploy Print Pixel on the server.
#
#   bash /www/wwwroot/printpixel/scripts/deploy.sh
#
# Safe to re-run: every step is idempotent, and the script stops at the first
# failure WITHOUT restarting the app, so a bad build leaves the version that
# is already serving in place.
#
# Overridable with environment variables. The defaults are guesses about a
# server nobody has described yet: check them before the first run.
#   APP_DIR          where the checkout lives      (/www/wwwroot/printpixel)
#   BRANCH           branch to deploy              (main)
#   PORT             port the app listens on       (3000)
#   PM2_NAME         pm2 process name              (printpixel)
#   SERVICE_NAME     systemd unit name, if no pm2  (printpixel)
#   DEPLOY_RESET=1   throw away local changes instead of refusing to deploy
#   DEPLOY_BOOTSTRAP=1   create the first OWNER admin account (first deploy only)
#   SKIP_RESTART=1   build and verify, but leave the running process alone

set -Eeuo pipefail

APP_DIR="${APP_DIR:-/www/wwwroot/printpixel}"
BRANCH="${BRANCH:-main}"
PORT="${PORT:-3000}"
PM2_NAME="${PM2_NAME:-printpixel}"
SERVICE_NAME="${SERVICE_NAME:-printpixel}"

step() { printf '\n==> %s\n' "$1"; }
die() { printf '\nDEPLOY FAILED: %s\n' "$1" >&2; exit 1; }

trap 'printf "\nDEPLOY FAILED on line %s. The app was not restarted.\n" "$LINENO" >&2' ERR

# --------------------------------------------------------------- environment

# A control panel's "run script" box often has a bare PATH, so node can be
# invisible even though it is installed. Find it before anything else.
if ! command -v npm >/dev/null 2>&1; then
  for candidate in /www/server/nodejs/*/bin /usr/local/node/bin /usr/local/bin; do
    if [ -x "$candidate/npm" ]; then
      PATH="$candidate:$PATH"
      export PATH
      break
    fi
  done
fi
command -v npm >/dev/null 2>&1 ||
  die "npm is not on PATH. Add your Node bin directory to PATH at the top of this script."

cd "$APP_DIR" || die "$APP_DIR does not exist."
git rev-parse --git-dir >/dev/null 2>&1 || die "$APP_DIR is not a git checkout."

# .env is gitignored on purpose -- it holds the database password and the
# session signing key. Nothing runs without it, and failing here is much
# clearer than failing three steps later inside Prisma.
[ -f .env ] ||
  die ".env is missing in $APP_DIR. Copy .env.example and fill in DATABASE_*, SESSION_SECRET and SITE_URL. It must never be committed."

step "node $(node --version), npm $(npm --version), branch $BRANCH"

# ------------------------------------------------------------------ the code

step "Updating the checkout"
if [ -n "$(git status --porcelain)" ]; then
  if [ "${DEPLOY_RESET:-0}" = "1" ]; then
    echo "DEPLOY_RESET=1 -- discarding these local changes:"
    git status --short
    git reset --hard
    git clean -fd
  else
    git status --short
    die "The checkout has local changes (listed above). Commit, stash or discard them, or re-run with DEPLOY_RESET=1 to throw them away and match the remote exactly."
  fi
fi

git fetch origin "$BRANCH"
git checkout "$BRANCH"
# --ff-only on purpose: a server should never invent a merge commit. If this
# refuses, the checkout has commits the remote does not, and somebody needs
# to look at it rather than have a script paper over it.
git merge --ff-only "origin/$BRANCH" ||
  die "Cannot fast-forward to origin/$BRANCH -- this checkout has diverged from the remote. Inspect it with: git log --oneline --graph origin/$BRANCH..HEAD"

echo "Now at: $(git log -1 --format='%h %s')"

# ----------------------------------------------------------- dependencies

# --include=dev is deliberate. The build needs typescript, tailwind and the
# Prisma CLI, which are all devDependencies, so NODE_ENV must not be
# "production" here or npm would skip them. Production-ness belongs on the
# process that serves the app, not on the install that builds it.
step "Installing dependencies"
NODE_ENV=development npm ci --include=dev

# --------------------------------------------------------------- the database

# migrate deploy only applies migrations that are already committed. It never
# creates one and never resets, so it cannot destroy data the way
# `migrate dev` can. Run it BEFORE the build: the build prerenders pages that
# read the database, so the schema has to be current first.
step "Applying database migrations"
npm run db:deploy

# First deploy only. db:bootstrap only ever adds, and does nothing at all once
# an admin exists -- but it needs SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in
# .env, and you should remove the password from .env once the owner exists
# rather than leave a standing admin credential there. So this is opt-in.
if [ "${DEPLOY_BOOTSTRAP:-0}" = "1" ]; then
  step "Creating the owner account"
  npm run db:bootstrap
fi

# Admin-uploaded images live here and are served by the /media route, not from
# public/. Gitignored, so it has to exist on the server -- and it must survive
# deploys, so nothing in this script ever removes it.
mkdir -p storage

# ----------------------------------------------------------------- the build

# `npm run build` runs `prisma generate` first: src/generated/ is gitignored,
# so a fresh checkout has no Prisma client until it is generated.
step "Building"
npm run build

# ------------------------------------------------------------------ preflight

# Facts about the environment that no test or type can catch: an unset
# variable, a migration on disk but not in the repo, a database with no owner,
# the mail sink still pointed at the log. Exits non-zero on anything blocking,
# which stops the deploy here -- before the restart, so the old version keeps
# serving while you fix it.
step "Preflight checks"
npm run preflight

# -------------------------------------------------------------------- restart

if [ "${SKIP_RESTART:-0}" = "1" ]; then
  step "SKIP_RESTART=1 -- built and verified, leaving the running process alone"
  exit 0
fi

step "Restarting the app"
if command -v pm2 >/dev/null 2>&1; then
  if pm2 describe "$PM2_NAME" >/dev/null 2>&1; then
    pm2 restart "$PM2_NAME" --update-env
  else
    echo "No pm2 process named $PM2_NAME yet -- starting one."
    PORT="$PORT" NODE_ENV=production pm2 start npm --name "$PM2_NAME" -- start
    pm2 save
  fi
elif systemctl list-unit-files "$SERVICE_NAME.service" >/dev/null 2>&1 &&
  systemctl cat "$SERVICE_NAME.service" >/dev/null 2>&1; then
  systemctl restart "$SERVICE_NAME"
else
  echo "Neither pm2 nor a $SERVICE_NAME systemd unit was found."
  echo "The new build is in place but nothing was restarted -- restart the app"
  echo "however your panel starts it (it serves with: npm start)."
  exit 0
fi

# --------------------------------------------------------------- health check

step "Waiting for the app to answer on port $PORT"
code=""
for _ in $(seq 1 30); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/" || true)"
  if [ "$code" = "200" ]; then
    break
  fi
  sleep 1
done

if [ "$code" != "200" ]; then
  die "The app is not answering 200 on http://127.0.0.1:$PORT/ (last response: ${code:-none}). The build succeeded, so this is the running process -- check its logs: pm2 logs $PM2_NAME --lines 50"
fi

trap - ERR
printf '\nDeployed. %s is serving %s on port %s.\n\n' "$BRANCH" "$(git log -1 --format='%h')" "$PORT"
