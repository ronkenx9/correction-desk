# Correction Desk — Arc Testnet Payment & Verification CLI

Isolated Node.js CLI for preparing, signing with a machine-local disposable wallet, submitting once, reconciling, and independently verifying USDC Memo payments on **Arc Testnet** (`chainId = 5042002`).

## Network & Contracts

- **Network:** Arc Testnet (`chainId = 5042002`, `0x4cef52`)
- **RPC:** `https://rpc.testnet.arc.io` (override with `ARC_RPC_URL`)
- **Memo contract:** `0x5294E9927c3306DcBaDb03fe70b92e01cCede505`
- **USDC ERC-20 contract (6 decimals):** `0x3600000000000000000000000000000000000000`
- **Native USDC gas/balance (18 decimals):** same underlying USDC balance; never sum native and ERC-20 balances.
- **No-signup faucet:** `https://faucet.circle.com/` (select **Arc Testnet** + **USDC**, 20 test USDC per address every 2 hours).

## Security & Key Storage

- Disposable `payer` and `payee` keys are generated locally and stored only in `~/.correction-desk-arc/desk.sqlite` (mode `0700`, override directory with `ARC_STATE_DIR`).
- Keys are never written to the repository, never logged to stdout/stderr, and never used by `verify`.
- `pay` refuses to run without `--approve <MEMOID>` matching the prepared canonical locator digest.

## Input Schemas

### `LOCATOR.json`

Fixed-order canonical UTF-8 JSON encoding is used for `memoData` and `memoId = keccak256(memoData)`:

```json
{
  "network": "testnet",
  "publicationId": "0x...",
  "collection": "corrections",
  "entryId": 1,
  "revision": 0,
  "blobObjectId": "0x...",
  "blobId": "...",
  "sha256": "<64 lowercase hex chars, no 0x>"
}
```

### `TERMS.json`

```json
{
  "jobId": "TG-103",
  "payer": "0x...",
  "payee": "0x...",
  "amountMicroUsdc": "250000"
}
```

## CLI Contract

Run from `arc/`:

- `node cli.mjs wallet`
  Returns `{ payer, payee }`.
- `node cli.mjs preflight`
  Verifies `eth_chainId === 5042002`, contract code at `Memo` and `USDC`, block number, payer native & ERC-20 balances, fee data, and faucet status.
- `node cli.mjs prepare LOCATOR.json TERMS.json`
  Returns `{ chainId, jobId, payer, payee, amountMicroUsdc, memoContract, usdcContract, memoId, memoData, callDataHash, intentHash }`.
- `node cli.mjs pay LOCATOR.json TERMS.json --approve MEMOID`
  Claims `(jobId, intent, txHash, nonce)` in SQLite before broadcasting once. Reconciles if already attempted; refuses if `jobId` was previously claimed with different terms or locator.
- `node cli.mjs reconcile LOCATOR.json TERMS.json`
  Returns `{ status: "unpaid" | "paid" | "pending" | "unknown_or_dropped" | "failed_on_chain", ... }`.
- `node cli.mjs verify LOCATOR.json TERMS.json TXHASH`
  External read-only verification (no wallet/SQLite access). Verifies committed success, `Memo` event (`sender`, `target`, `callDataHash`, `memoId`, `memo`), and exactly one ERC-20 `Transfer` on `0x3600...0000` matching `payer`, `payee`, and `amountMicroUsdc`.

## Tests

```bash
cd arc
npm test
```
