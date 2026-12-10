#!/usr/bin/env bash
# Publishes the staged site (.deploy/site from scripts/stage.mjs) to the storage account's
# $web container: changed assets first, then changed pages, then the service worker, then release.json last, so release.json only
# names this commit once everything is up. Then it waits until the live site reports the
# commit and removes files that are no longer part of the site, never one in the model store (seg-models/: filled
# by scripts/deploy-models.sh before this runs, content-addressed, only ever added to).
# Needs: `az login` done, AZURE_STORAGE_ACCOUNT, SITE_URL. Usage: scripts/deploy.sh <commit-sha>
set -euo pipefail
sha="${1:?commit sha}"
account="${AZURE_STORAGE_ACCOUNT:?set AZURE_STORAGE_ACCOUNT}"
site="${SITE_URL:?set SITE_URL}"; site="${site%/}"
out=.deploy/site

# The deploy identity can also write the old site's account. Only ever touch a thunderhead* account.
[[ "$account" =~ ^thunderhead[a-z0-9]{0,13}$ ]] || { echo "refusing to deploy to storage account '$account'" >&2; exit 1; }
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "not a full commit sha: $sha" >&2; exit 1; }
[[ -f "$out/index.html" && -f .deploy/release.json ]] || { echo "run scripts/stage.mjs first" >&2; exit 1; }
grep -q "\"commit\":\"$sha\"" .deploy/release.json || { echo "staged release is not $sha" >&2; exit 1; }
[[ ! -e "$out/seg-models" ]] || { echo "the release must not carry the model store (seg-models/)" >&2; exit 1; }

az_blob() { az storage blob "$@" --account-name "$account" --auth-mode login --only-show-errors; }

# The model files this release names must be in the store before any page that asks for them goes up.
if [[ -f .deploy/seg-models.json ]]; then
  az_blob list --container-name '$web' --prefix seg-models/ --num-results '*' \
    --query '[].{n:name,l:properties.contentLength}' --output json > .deploy/store-live.json
  node scripts/seg-store.mjs --verify .deploy/store-live.json || { echo "run scripts/deploy-models.sh first" >&2; exit 1; }
fi

[[ -f .deploy/types.txt ]] || { echo "run scripts/stage.mjs first (no types.txt)" >&2; exit 1; }
# Only files whose bytes or content type differ from the live copy go up (scripts/changed.mjs
# compares Content-MD5). --split keeps release manifests out of the mid-batch upload, separates
# content-hashed immutable assets, and lists files >= 4 MiB for single uploads with --content-md5
# so Azure stores their Content-MD5 permanently and later deploys skip them.
if ! az_blob list --container-name '$web' --num-results '*' \
    --query '[].{n:name,m:properties.contentSettings.contentMd5,t:properties.contentSettings.contentType}' \
    --output json > .deploy/live.json; then
  echo "::warning::could not compare with the live site; uploading every file"
  echo '[]' > .deploy/live.json
fi
node scripts/changed.mjs .deploy/live.json "$out" .deploy/changed --split

# One kind of file at a time, each with its exact content type (stage.mjs wrote the list, pages
# last), so pages never point at assets that are not up yet and nothing relies on type guessing.
upload_dir() {
  local dir="$1" cc="$2"
  [[ -d "$dir" ]] || return 0
  while IFS=$'\t' read -r ext type; do
    [[ -n "$ext" ]] || continue
    [[ -n "$(find "$dir" -type f -name "*.$ext" -print -quit)" ]] || continue
    az_blob upload-batch --destination '$web' --source "$dir" --pattern "*.$ext" \
      --overwrite --content-type "$type" --content-cache-control "$cc" --output none
  done < .deploy/types.txt
}
upload_dir .deploy/changed 'no-cache'
upload_dir .deploy/changed-immutable 'public, max-age=31536000, immutable'

# Multi-block blobs (>= 4 MiB): single-blob upload with --content-md5 so Azure stores Content-MD5.
if [[ -s .deploy/changed-large.tsv ]]; then
  while IFS=$'\t' read -r path type cc md5; do
    [[ -n "$path" ]] || continue
    az_blob upload --container-name '$web' --name "$path" --file "$out/$path" \
      --overwrite --content-type "$type" --content-cache-control "$cc" --content-md5 "$md5" --output none
  done < .deploy/changed-large.tsv
fi

# Release manifests and the service worker go up strictly LAST once every asset and page they name is live,
# so a phone never observes a torn release mid-deploy.
if [[ -f "$out/config.js" ]]; then
  az_blob upload --container-name '$web' --name config.js --file "$out/config.js" \
    --overwrite --content-type 'text/javascript; charset=utf-8' --content-cache-control 'no-cache' --output none
fi
if [[ -f "$out/lab/offline.json" ]]; then
  az_blob upload --container-name '$web' --name lab/offline.json --file "$out/lab/offline.json" \
    --overwrite --content-type 'application/json' --content-cache-control 'no-cache' --output none
fi
az_blob upload --container-name '$web' --name precache.json --file "$out/precache.json" \
  --overwrite --content-type 'application/json' --content-cache-control 'no-cache' --output none
az_blob upload --container-name '$web' --name sw.js --file "$out/sw.js" \
  --overwrite --content-type 'text/javascript; charset=utf-8' --content-cache-control 'no-cache' --output none
az_blob upload --container-name '$web' --name release.json --file .deploy/release.json \
  --overwrite --content-type 'application/json' --content-cache-control 'no-cache' --output none

live=no
for attempt in 1 2 3 4 5 6 7 8 9 10; do
  body="$(curl -fsS --max-time 10 -H 'Cache-Control: no-cache' "$site/release.json?t=$attempt" || true)"
  if [[ "$body" == *"\"commit\":\"$sha\""* ]]; then live=yes; break; fi
  sleep 3
done
[[ "$live" == yes ]] || { echo "the live site does not report $sha" >&2; exit 1; }
echo "live: $sha"

# Remove blobs that are not in this build (blob soft delete keeps them 7 days), except the model store's: an older
# release still names its own models there, and a rollback to it must find them without fetching or uploading.
# A cleanup problem is only a warning: it never fails or rolls back a good deploy.
{ (cd "$out" && find . -type f | sed 's|^\./||'); echo release.json; } | LC_ALL=C sort > .deploy/keep.txt
if az_blob list --container-name '$web' --num-results '*' --query '[].name' --output tsv | LC_ALL=C sort > .deploy/live.txt; then
  LC_ALL=C comm -23 .deploy/live.txt .deploy/keep.txt | { grep -v '^seg-models/' || true; } > .deploy/stale.txt
  count="$(wc -l < .deploy/stale.txt)"
  live_count="$(wc -l < .deploy/live.txt)"
  if (( count > 500 || (live_count > 100 && count * 2 > live_count) )); then
    echo "::warning::not removing $count of $live_count live files (safety limit: >500 or >50%); check the \$web container by hand"
  else
    while IFS= read -r name; do
      [[ -n "$name" ]] || continue
      echo "remove: $name"
      az_blob delete --container-name '$web' --name "$name" --output none || echo "::warning::could not remove $name"
    done < .deploy/stale.txt
  fi
else
  echo "::warning::could not list \$web; skipped cleanup"
fi
