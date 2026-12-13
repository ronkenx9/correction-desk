# Submission draft

Not submitted. For the owner to edit and send.

## Name

Correction Desk

## One line

Pay a contributor for a data correction, with the payment naming the exact bytes that were approved.

## The problem, and how sure we are of it

Public datasets get fixed by outsiders: a wrong time in a timetable, a wrong figure in a table. When an editor accepts a fix and pays a small bounty for it, the payment record and the accepted revision usually live in different places and nothing ties one to the other. Later, nobody can show which version was paid for.

This is a hypothesis. We did not interview editors or data maintainers, and we have no evidence yet that they want this.

## What it does

An editor opens one case: a four-row ferry timetable where one arrival time is wrong. The desk shows the original, the correction and a one-cell diff. The editor approves the exact bytes by their SHA-256 fingerprint. The corrected file is published as a Morse revision on Walrus testnet. Once that revision verifies (pinned revision, matching bytes, certified, inside its paid term), the desk prepares a 0.25 USDC transfer on Arc Testnet through Arc's Memo contract. The memo ID is the hash of the revision's locator. The page then shows storage and payment as two separate records, each rechecked from its own chain.

## What is real

- One Morse revision on Sui and Walrus testnet holding the corrected fixture, certified, with a paid term of 53 epochs.
- One Arc Testnet transaction paying 0.25 test USDC to a second disposable address, carrying a memo that hashes to that revision's locator.
- A read-only verifier for each, runnable by anyone without a wallet. IDs and commands are in `docs/EVIDENCE.md`.

## What is not claimed

- No bridge and no escrow. The two chains do not reference each other's state. The desk's software enforces "verify storage, then pay".
- No judgment of truth. A person decided the correction was right. The chain shows which bytes were accepted and paid for.
- No permanence. Morse entries use deletable blobs, the term ends at epoch 661, and testnets can be reset.
- No real people or money. The dataset is invented, both wallets are disposable, and the funds are faucet tokens.
- No identity. The paying address is not shown to be an editor, nor the receiving address a contributor.

## How Arc is used

USDC is both the payout and the gas token. The payment is a single ERC-20 transfer wrapped by the predeployed Memo contract, so the receipt carries the transfer and the memo together. The verifier checks chain ID, sender, the Memo contract as target, exactly one USDC transfer log for the right parties and amount, and exactly one memo event with the expected ID and data. It ignores the 18-decimal native log so the transfer is not counted twice.

## How Walrus and Morse are used

Morse gives the corrected file a revision with an author and a place in a collection. Walrus holds the bytes. The verifier reads the pinned revision, the blob object's certification and end epoch from Sui, then fetches the bytes from storage nodes and compares them with the fixture.

## Failure handling shown

Storage failure leaves the case unpaid. A rejected signature moves nothing. A timed-out submission is reconciled by looking up the recorded transaction, never by sending again. A second pay is refused by the desk and, separately, by the payment tool's own journal. Expired storage shows as unavailable beside a payment that still shows as paid.

## Try it

```bash
git clone https://github.com/ronkenx9/correction-desk && cd correction-desk
npm test && npm start
```

Then `npm run start:testnet` after installing the two verifier packages. Details in the README.

## Recording

`docs/demo.mp4`, 87 seconds, no audio, captioned. Screen capture of the rehearsal flow with both failure paths, the live testnet view with a recheck, and the terminal check. Sixteen seconds of waiting on the live verifiers are trimmed and marked on screen.

## Final checklist

Links to paste into the form:

| Field | Value |
|---|---|
| Repository | `https://github.com/ronkenx9/correction-desk` |
| Live demo | the Hugging Face Space linked at the top of the README |
| Video | `docs/demo.mp4` in the repository, or an upload of the same file if the form wants a video host link |
| Arc transaction | `https://explorer.testnet.arc.io/tx/0xe493a434bd8d32fd20bd740ee7284d94a17caa39b54e8d5a0f075196e094ac86` |
| Walrus blob object | `https://suiscan.xyz/testnet/object/0xc93317cc952148f835bb4d25afc07e01f236c13595f839c5670f520b4a134c0c` |

Before sending:

- [ ] The repository is public and its README renders with the screenshot.
- [ ] The live demo opens and both cards reach `verified` and `paid`. A free Space goes to sleep after about two days without visits and has to restart on the next one; open it once shortly before judging.
- [ ] `npm run verify:testnet` still reports `verified` and `paid` (a testnet reset would break this; nothing can be done about one).
- [ ] The cutoff time and timezone on 13 December are confirmed.
- [ ] Team, contact and track fields are filled in.
- [ ] The description keeps its limits: testnet only, synthetic data, no bridge, no escrow, hypothesis not validated.
