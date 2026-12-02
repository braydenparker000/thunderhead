#!/usr/bin/env bash
# Fills the site's model store before a release goes up: the AI masks' networks, ONNX Runtime Web and the best
# quality's networks, each at /seg-models/<sha256>.<ext> (seg/nets.js `storeName`). It lists what the store already
# has (one listing, by prefix), fetches only the files this release names that it lacks (scripts/seg-store.mjs: from
# this checkout's copy or the pinned upstream, size and SHA-256 checked), uploads those, and checks the store then has
# every file. A release that changes no model fetches and uploads nothing, so an upstream outage cannot fail it.
# Nothing here, in deploy.sh or in a rollback ever replaces or removes a file under seg-models/: a name is its content.
# Needs: `az login` done, AZURE_STORAGE_ACCOUNT. Usage: scripts/deploy-models.sh
set -euo pipefail
account="${AZURE_STORAGE_ACCOUNT:?set AZURE_STORAGE_ACCOUNT}"
[[ "$account" =~ ^thunderhead[a-z0-9]{0,13}$ ]] || { echo "refusing to deploy to storage account '$account'" >&2; exit 1; }

az_blob() { az storage blob "$@" --account-name "$account" --auth-mode login --only-show-errors; }
listing() { az_blob list --container-name '$web' --prefix seg-models/ --num-results '*' \
  --query '[].{n:name,l:properties.contentLength}' --output json; }

mkdir -p .deploy
rm -rf .deploy/store
listing > .deploy/store-live.json
node scripts/seg-store.mjs .deploy/store-live.json .deploy/store
shopt -s nullglob
for f in .deploy/store/*; do
  name="seg-models/$(basename "$f")"
  # Content-addressed: the bytes behind a name never change, so a phone and the CDN may keep them for good.
  az_blob upload --container-name '$web' --name "$name" --file "$f" --overwrite \
    --content-type 'application/octet-stream' --content-cache-control 'public, max-age=31536000, immutable' --output none
  echo "uploaded: $name"
done
listing > .deploy/store-live.json
node scripts/seg-store.mjs --verify .deploy/store-live.json
rm -rf .deploy/store
