#!/usr/bin/env bash
set -euo pipefail

# Bootstrap development against Coco PR #681 until its plugin API ships on npm.
commit=ae92a7b5da10edf4c32022b85a61f090d5d19aa0
source_dir=$(mktemp -d)
trap 'rm -rf "$source_dir"' EXIT
package_dir=.cache/coco-core
mkdir -p "$package_dir"
git -C "$source_dir" init --quiet
git -C "$source_dir" fetch --quiet --depth=1 https://github.com/cashubtc/coco.git "$commit"
git -C "$source_dir" checkout --quiet --detach "$commit"
(
  cd "$source_dir"
  bun install --frozen-lockfile --ignore-scripts
  cd packages/core
  bun run build
)
cp -R "$source_dir/packages/core/dist" "$package_dir/"
cp "$source_dir/packages/core/package.json" "$package_dir/"
(cd "$package_dir" && npm pkg delete devDependencies)
