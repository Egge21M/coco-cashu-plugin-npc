import { appendFileSync } from "node:fs";

const { RC_BASE_VERSION, NPM_DIST_TAG, GITHUB_SHA, GITHUB_OUTPUT } = process.env;
if (!/^\d+\.\d+\.\d+$/.test(RC_BASE_VERSION)) {
  throw new Error("Expected a stable base version for the plugin prerelease");
}
if (!NPM_DIST_TAG || !/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(NPM_DIST_TAG) || NPM_DIST_TAG === "latest") {
  throw new Error("Expected a prerelease npm dist-tag");
}

async function metadata(path) {
  const response = await fetch(`https://registry.npmjs.org/${path}`);
  if (!response.ok) throw new Error(`npm registry returned ${response.status} for ${path}`);
  return response.json();
}

const [core, plugin] = await Promise.all([
  metadata("@cashu%2Fcoco-core/nightly"),
  metadata("coco-cashu-plugin-npc"),
]);
const published = plugin.versions[plugin["dist-tags"][NPM_DIST_TAG]];
const alreadyPublished = published?.gitHead === GITHUB_SHA &&
  published.version.startsWith(`${RC_BASE_VERSION}-rc.`) &&
  published.peerDependencies?.["@cashu/coco-core"] === core.version;

console.log(`Core nightly ${core.version}, plugin commit ${GITHUB_SHA}, already published: ${alreadyPublished}`);
appendFileSync(GITHUB_OUTPUT, `core=${core.version}\npublish=${!alreadyPublished}\n`);
