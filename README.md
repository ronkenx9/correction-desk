---
title: Correction Desk
emoji: 🧾
colorFrom: gray
colorTo: green
sdk: docker
app_port: 7860
pinned: false
license: mit
short_description: Paid data correction, checked on Walrus and Arc testnets
---

# Correction Desk

An editor reviews one contributor correction to a small public dataset, approves the exact bytes, and pays for that revision. The payment names the revision's fingerprint, so anyone can check which bytes were paid for.

Everything here is a hackathon demo on **testnets** with a **synthetic** dataset. The premise that editors need to identify and pay for an exact corrected revision is a hypothesis; no editor was interviewed.

![The testnet view: a verified stored revision beside a verified payment](docs/img/testnet-evidence.png)

An 87-second captioned screen recording is in [docs/demo.mp4](docs/demo.mp4).

## What a judge can check in a minute

1. `fixtures/tideglass-v1.json` says trip TG-103 leaves at 09:40, takes 18 minutes and arrives at **10:58**.
2. `fixtures/tideglass-v2.json` is the contributor's correction: **09:58**. One cell differs.
3. The SHA-256 of the corrected file is `a3a76ab3f99faeddfc3ad12b39ad9da4de7466c78f0c70be83647ab52cf15d15` (`sha256sum fixtures/tideglass-v2.json`).
4. The desk shows the diff, the editor's approval, and two separate records: the stored revision and the payment.

## Run it

Node 24 or newer. The desk itself has no dependencies.

```bash
git clone https://github.com/ronkenx9/correction-desk && cd correction-desk
npm test          # desk tests; storage/ and arc/ have their own
npm start         # http://127.0.0.1:3817, rehearsal mode
```

**Rehearsal mode** is the default. It simulates storage and payment locally so the whole flow, both failure paths and the retry can be clicked through offline. Nothing is uploaded and no funds move; the page says so on every screen. State lives in `.desk/rehearsal.sqlite` and survives a restart.

**Testnet mode** reads real records and never signs anything from the browser:

```bash
(cd storage && npm ci) && (cd arc && npm ci)
npm run verify:testnet    # prints both records as JSON
npm run start:testnet     # the same, in the page
```

Both read the public records in `evidence/testnet/`: one revision published on 11 December 2026 and the one payment made for it. The page opens at once with the recorded IDs marked as checking, then shows what the two verifiers confirm, about ten seconds later on a laptop. No wallet is needed or created. Signing was done by an operator from a terminal with `desk.mjs` (below).

The IDs, the transaction hash and a way to check them without this code are in [docs/EVIDENCE.md](docs/EVIDENCE.md).

## What each record proves

| Record | Where | What it shows | What it does not show |
|---|---|---|---|
| Revision | Morse entry on Sui testnet, bytes on Walrus testnet | A pinned revision whose bytes hash to the fingerprint; its certified epoch and paid-until epoch | That the correction is true, or that the bytes stay available. Morse entries use deletable blobs and testnets are wiped |
| Payment | Arc testnet USDC transfer through Arc's Memo contract | Payer, contributor, 250000 micro-USDC, and a memo whose ID is the hash of the revision locator | That the editor is a person, or that the contributor wrote the fix |

The two chains do not know about each other. There is **no bridge, escrow, refund or dispute process**. The desk refuses to prepare a payment until the stored revision verifies, and that ordering is enforced by this software, not by either chain.

Storage is reported separately from payment on purpose: a paid revision can later expire or be deleted, and the page will then show "paid" beside "unavailable".

## Operator flow (testnet)

```bash
node desk.mjs approve <sha256> <payer> <payee>   # editor signs off on the exact bytes and terms
node desk.mjs publish                            # Morse/Walrus write, then read-back verification
node desk.mjs prepare                            # prints the memo ID for review; moves nothing
node desk.mjs pay <memoId>                       # one transfer; requires the reviewed memo ID
node desk.mjs reconcile                          # after a timeout: look up the outcome, never re-send
node desk.mjs verify                             # both records, read-only
```

`adopt-locator FILE` and `adopt-tx TXHASH` pin a record that already exists on chain, after verifying it.

`evidence/testnet` is already paid, so `publish` and `pay` refuse there. To repeat the writes, set `DESK_DIR` to a new empty directory and fund fresh wallets as described in [docs/DEPLOY.md](docs/DEPLOY.md).

Wallets are disposable testnet keys kept outside the repository by the `arc/` and `storage/` tools, unencrypted, readable only by the owner. Do not reuse them for anything of value.

## Failure behaviour

| Situation | What the desk does |
|---|---|
| Storage write or verification fails | Storage shows failed or unavailable. Payment stays unpaid and `pay` is refused |
| Revision expired, deleted or network reset | Storage shows unavailable. An existing payment still shows as paid |
| Signer rejects or submission errors before broadcast | Payment shows failed; nothing moved |
| Submission times out | An attempt record remains. The page shows pending and says not to pay again; `reconcile` looks up the outcome |
| `pay` run twice | The second run is refused: one attempt record per approved revision, written atomically before signing |
| Bytes change after approval | Every action carries the fingerprint and is refused on mismatch |

A memo is not an on-chain uniqueness lock. Someone else can send a second real transfer with the same memo; the desk only guarantees that *it* does not.

## Hosting the read-only view

The `Dockerfile` runs the testnet view and nothing else: no wallet, no write path, a read-only filesystem is enough. It fetches the stored bytes through a public aggregator rather than from storage nodes directly, and the page labels that. The YAML header at the top of this file is the configuration for a Hugging Face Docker Space. Steps are in [docs/DEPLOY.md](docs/DEPLOY.md).

## Layout

```
fixtures/   original and corrected dataset (synthetic)
evidence/   public records of the recorded testnet run (no keys)
public/     the page (plain HTML, CSS, JS)
server.mjs  loopback-only HTTP server
desk.mjs    operator CLI for testnet writes
lib/        case data, rehearsal state, live verification
storage/    Morse/Walrus publish and verify
arc/        Arc USDC memo payment and receipt verification
test/       desk tests
docs/       evidence, deployment notes, submission draft, recording
Dockerfile  read-only testnet view as a container (a Hugging Face Docker Space)
```

## Licence

MIT. See [LICENSE](LICENSE).
