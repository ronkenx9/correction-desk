# Correction Desk — Morse / Walrus Testnet Storage

Standalone Sui/Walrus testnet publisher and independent read-only verifier for Correction Desk.

## Dependencies

Pinned matched SDK set in `package.json`:
- `@arcadiasystems/morse-sdk@0.11.0`
- `@mysten/sui@2.38.0`
- `@mysten/walrus@1.2.37`
- `@mysten/seal@1.5.2`

Install from `storage/`:

```bash
npm install --ignore-scripts
```

## Keys & State (Machine-Local Only)

- **Verifier (`verify`)**: requires **no** private key, **no** signer, and **no** local config file. Safe for cold judge verification.
- **Publisher (`publish`), `faucet`, `get-wal`, and `preflight`**: read a Sui Ed25519 secret key in Bech32 `suiprivkey1...` format (or a 32-byte key accepted by `KeypairAdapter.fromSecretKey`) from `MORSE_PRIVATE_KEY` or `~/.local/state/correction-desk/testnet.key` (override with `--key-file`). Never commit keys or publication state files.
- Publication state (`publicationId`, `ownerCapId`, `publisherCapId`, `collection`) is cached locally at `~/.local/state/correction-desk/testnet-publication.json` on first publish (override with `--state-file` or `--new-publication`).

## Fresh Operator Setup (Testnet)

1. **Generate a disposable machine-local key** (writes `suiprivkey1...` with `0600` permissions, refuses to overwrite an existing key, never prints the secret):
   ```bash
   node cli.mjs keygen
   ```
2. **Request disposable test SUI** via the PoW faucet (`https://faucet.testnet.sui.io`), or use `https://faucet.sui.io/` in a browser for the printed address:
   ```bash
   node cli.mjs faucet
   ```
3. **Exchange some SUI for WAL** (keep most SUI for gas; `1 MIST = 1 FROST` on the testnet `wal_exchange`):
   ```bash
   node cli.mjs get-wal --mist 20000000
   ```
4. **Preflight** balances and storage cost before publishing:
   ```bash
   node cli.mjs preflight --bytes 321 --epochs 53
   ```

## Locator Schema

```json
{
  "network": "testnet",
  "publicationId": "0x...",
  "collection": "corrections",
  "entryId": 0,
  "revision": 0,
  "blobObjectId": "0x...",
  "blobId": "...",
  "sha256": "<64-char lowercase hex without 0x>"
}
```

## CLI Contract

Run from `storage/` (or `node storage/cli.mjs ...` from the repository root):

### 1. `keygen` / `faucet` / `get-wal`

- `node cli.mjs keygen [--key-file <path>]` → emits `{ address, keyFile, created }`.
- `node cli.mjs faucet [--address <0x...>] [--key-file <path>]` → emits `{ network, host, address, status, amountMist, digest }`.
- `node cli.mjs get-wal --mist <n> [--key-file <path>] [--rpc-url <url>]` → emits `{ network, address, exchangedMist, digest, gasUsedMist }`.

### 2. `preflight`

Checks Sui testnet chain ID (`69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD`), SUI and WAL balances, current Walrus epoch, and estimated storage cost.

```bash
node cli.mjs preflight [--bytes <n>] [--epochs <n>] [--key-file <path>] [--rpc-url <url>]
```

### 3. `publish`

Publishes a JSON fixture to Morse + Walrus testnet (creating a publication and `blob`-mode `corrections` collection on first run) and emits the **locator JSON** on stdout. Diagnostic metadata (`digest`, `gasUsedMist`, `publicHead`, `draftHead`) is written to stderr. **Publishing output is not itself verification proof.**

- `--epochs` defaults to `5` and is capped at **53** epochs ahead on Walrus testnet.
- Morse's standard `add_entry_to_collection` path requires `deletable: true` on the Walrus `Blob` object; published entries are **deletable**, not permanent archival.

```bash
node cli.mjs publish <fixture.json> [--collection corrections] [--entry-name <name>] [--epochs 53] [--out <locator.json>]
```

### 4. `verify`

Independently verifies a local fixture against a pinned Morse revision and live Walrus storage on Sui testnet:
1. Validates locator schema (`network === "testnet"`, nonnegative integer `entryId`/`revision`, 64-char lowercase `sha256`).
2. Checks local `<fixture.json>` SHA-256 matches `locator.sha256`.
3. Asserts Sui RPC chain identifier matches Sui Testnet.
4. Reads the Morse `Entry` and pinned `revision` index via `RpcPublicationReader`, verifying `blobRef.blobObjectId === locator.blobObjectId` and unencrypted public access.
5. Reads the Walrus `Blob` object and `systemState` on Sui, verifying `blob_id === locator.blobId`, `certified_epoch !== null`, and `storage.end_epoch > currentEpoch`.
6. Fetches raw bytes directly from Walrus storage nodes (without an aggregator) and verifies byte-for-byte equality and SHA-256 match.

Success (exit `0`, stdout):
```json
{
  "verified": true,
  "locator": { ... },
  "certification": {
    "certifiedEpoch": 608,
    "currentEpoch": 608,
    "endEpoch": 661,
    "deletable": true
  },
  "bytes": 321,
  "author": "0x...",
  "publicHead": 0
}
```

Failure (exit `1`, stderr):
```json
{
  "verified": false,
  "code": "LOCAL_HASH_MISMATCH | WRONG_CHAIN | REVISION_NOT_FOUND | BLOB_OBJECT_MISMATCH | BLOB_ID_MISMATCH | BLOB_UNCERTIFIED | BLOB_EXPIRED | REMOTE_HASH_MISMATCH | ...",
  "error": "..."
}
```

Report verified storage as certified, retrieved, and rented until `endEpoch` unless deleted.

`WALRUS_READ=aggregator` makes step 6 fetch the bytes from a public aggregator (`WALRUS_AGGREGATOR`, default `https://aggregator.walrus-testnet.walrus.space`) instead of the storage nodes. Steps 1 to 5 are unchanged, so certification and the paid term still come from Sui. It is a weaker read, meant for hosts with very little CPU, where the direct read proved unreliable; the output says which was used in `readVia`. `WALRUS_NODE_TIMEOUT_MS` sets the per-request timeout for the direct read (default 30000).

## Tests

```bash
npm test
```
