# coco-cashu-plugin-npc

`coco-cashu-plugin-npc` integrates one or more NPubCash accounts with
`@cashu/coco-core`. It syncs paid quotes from NPC servers, imports them as
coco mint quotes, and redeems them through the host's mint operations API.

- Polls NPC for paid quotes since a per-account persisted timestamp
- Optionally listens for realtime websocket updates per account
- Groups quotes by `mintUrl` before importing and redeeming them through coco
- Exposes an account-aware `npc` extension API for account management, username
  management, quote inspection, and manual sync

## Installation

```bash
bun add coco-cashu-plugin-npc
```

Install the required peer dependencies in the host app as well:

```bash
bun add @cashu/coco-core@^2.0.0 typescript
```

This package uses `npubcash-sdk` internally for NPC API access and JWT auth.

Upgrading from v2? See [Migrating To v3](docs/migrating-to-v3.md).

### Coco v3 nightlies

Plugin 3.x supports stable Coco Core 2.x. The plugin 4.x prerelease targets
the plugin context introduced in [Coco PR #681](https://github.com/cashubtc/coco/pull/681).
Once a compatible core nightly is published, install the exact peer declared
by the matching plugin nightly. Resolve the plugin tag once so both versions
stay paired if npm tags move during installation.

```bash
plugin_version=$(npm view coco-cashu-plugin-npc@nightly version)
core_version=$(npm view "coco-cashu-plugin-npc@$plugin_version" 'peerDependencies.@cashu/coco-core')
bun add --exact "coco-cashu-plugin-npc@$plugin_version" "@cashu/coco-core@$core_version"
```

The publish workflow checks the current core nightly hourly and on plugin
`master` pushes. It publishes a 4.x prerelease under `nightly` after the
typecheck, real-manager integration tests, and package build pass. It skips a
plugin commit and core version already published together.

## Quick Start

```ts
import { NPCPlugin, MemorySinceStore } from "coco-cashu-plugin-npc";

const plugin = new NPCPlugin({
  defaultBaseUrl: "https://npubx.cash",
  syncIntervalMs: 25_000,
  useWebsocket: true,
});

// manager.use(plugin)

const account = await manager.ext.npc.addAccount({
  id: "wallet-main",
  signer,
  sinceStore: new MemorySinceStore(0),
});

await account.sync();
```

The host calls `onInit()` during plugin registration and `onReady()` when
services are ready. The plugin registers `manager.ext.npc` immediately, even
with zero accounts. Accounts can then sync from interval timers, websocket
notifications, or manual account-level `sync()` calls.

## Configuration

`NPCPlugin` accepts plugin-level defaults:

```ts
interface NPCPluginOptions {
  defaultBaseUrl?: string;
  accountStore?: NPCAccountStore;
  sinceStoreFactory?: NPCSinceStoreFactory;
  syncIntervalMs?: number;
  useWebsocket?: boolean;
  logger?: Logger;
}
```

- `defaultBaseUrl`: NPC server URL used when an account does not provide one
- `accountStore`: optional host-owned store for account metadata
- `sinceStoreFactory`: optional factory for per-account `SinceStore` instances
- `syncIntervalMs`: default polling interval in milliseconds; omit to disable interval syncing
- `useWebsocket`: default websocket setting for new account runtimes
- `logger`: optional logger used by the plugin and derived child loggers

`NPCPluginOptions` no longer accepts a signer or a single `sinceStore`. Signers
and explicit stores are supplied per account.

## Extension API

When the plugin is initialized it registers the root `npc` extension on the
host. The root extension manages accounts:

```ts
const npc = manager.ext.npc;

const account = await npc.addAccount({
  id: "wallet-main",
  signer,
  baseUrl: "https://npubx.cash",
  syncIntervalMs: 60_000,
  useWebsocket: true,
});

await npc.syncAll();

const sameAccount = npc.getAccount("wallet-main");
await sameAccount?.getInfo();
```

Available root methods:

- `addAccount(options)`: create or return an account runtime
- `removeAccount(accountId)`: stop and remove an account runtime
- `getAccount(accountId)`: return one account API if registered
- `listAccounts()`: list registered accounts, including stopped accounts
- `getStatus()`: summarize registry and runtime state
- `syncAll()`: run all account syncs concurrently
- `shutdownAccount(accountId)`: shut down one account runtime without removing it

Each account exposes the operations that were global in v2:

```ts
await account.getInfo();
await account.getQuotesSince(0);
await account.sync();

const result = await account.setUsername("alice", true);
if (!result.success) {
  console.log(result.pr);
}
```

Available account methods:

- `getInfo()`: fetch authenticated NPC account metadata
- `setUsername(username, attemptPayment?)`: set the NPC username and optionally handle the payment-required flow through coco
- `getQuotesSince(sinceUnix)`: inspect raw NPC quotes without importing them into coco
- `sync()`: manually trigger this account's quote sync pipeline
- `start()`: start this account's timer and websocket behavior
- `stop()`: stop this account's timer and websocket behavior
- `getStatus()`: inspect this account runtime state

The old root methods `manager.ext.npc.getInfo()`,
`manager.ext.npc.setUsername()`, `manager.ext.npc.getQuotesSince()`, and
`manager.ext.npc.sync()` were removed in v3. Use the account returned by
`addAccount()` or `manager.ext.npc.getAccount(id)`.

## Accounts And Persistence

Account ids are host-defined. The plugin does not derive ids from signers, even
when a signer can expose a public key.

```ts
await manager.ext.npc.addAccount({
  id: "wallet-main",
  signer,
  baseUrl: "https://npubx.cash",
  sinceStore,
  autoStart: true,
});
```

`addAccount()` is idempotent when the incoming configuration matches the
registered account: account id, resolved base URL, signer reference, explicit
`SinceStore` reference, interval setting, websocket setting, and `autoStart`
setting. Reusing an id with different configuration throws; remove the account
before re-adding it.

Each account resolves its `SinceStore` in this order:

1. `AddNPCAccountOptions.sinceStore`
2. plugin `sinceStoreFactory(accountId, baseUrl)`
3. a new in-memory `MemorySinceStore(0)`

`NPCAccountStore` persists account metadata only. It does not persist signer
material, and the plugin does not automatically activate stored records. Hosts
must reconstruct signer material and call `addAccount()` for the accounts they
want active.

## Sync Behavior

Each account sync cycle:

1. Reads the last processed timestamp from that account's `SinceStore`
2. Fetches paid quotes from NPC with `getQuotesSince(since)`
3. Filters out already-processed timestamps, invalid quotes, and invalid mint URLs
4. Groups valid quotes by `mintUrl`
5. Adds each mint as trusted and forwards transformed quotes to coco
6. Advances `since` to the highest contiguous `paidAt` watermark with no unresolved failures

Important behaviors:

- overlapping sync requests are serialized per account
- `syncAll()` runs accounts concurrently
- interval polling rearms after the current account sync finishes
- websocket failures are cleaned up before reconnect attempts are scheduled
- account `stop()` closes its websocket and stops polling. Use `start()` to resume.
  Disposing the Coco session shuts down all accounts
- already-tracked quotes are skipped safely on retry. A legacy `init` operation
  holds the cursor until Coco recovery removes it and the account sync retries
- `since` only advances to a safe watermark before the first unresolved failure

## Public Exports

The package exports:

```ts
export * from "./plugins/NPCPlugin";
export * from "./sync/sinceStore";
export * from "./types";
export * from "./PluginApi";
```

## Development

While the new plugin API is awaiting release, build the pinned Coco PR locally
before installing dependencies. CI uses the same commit for its preview tarball.

```bash
bun run build:core-preview
bun install --frozen-lockfile
bun run typecheck
bun test
bun run build
```
