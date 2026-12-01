#!/bin/sh
# Fetch or update Path of Building PoE2 (MIT licensed) into vendor/.
# The planner runs its calc engine headless; nothing from it is committed to this repo.
# Pin a version with POB_REF=<tag or commit>; default is the latest on the default branch.
set -e
DIR="vendor/PathOfBuilding-PoE2"
REPO="https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2.git"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch --depth 1 origin "${POB_REF:-HEAD}"
  git -C "$DIR" checkout --detach FETCH_HEAD
else
  mkdir -p vendor
  git clone --depth 1 ${POB_REF:+--branch "$POB_REF"} "$REPO" "$DIR"
fi
echo "PoB PoE2 at $(git -C "$DIR" log -1 --format='%h %cd' --date=short)"
command -v luajit >/dev/null || echo "Note: install LuaJIT (apt install luajit / brew install luajit) to run the engine."
