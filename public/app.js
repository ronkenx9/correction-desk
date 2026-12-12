"use strict";
const $ = id => document.getElementById(id);
const element = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
let record, view = "diff", busy = false, action = "", stale = false;
const demo = () => record?.mode === "rehearsal";

function renderLedger() {
  const {source, corrected} = record;
  const head = element("thead"), headRow = element("tr"), body = element("tbody");
  let edits = [];
  for (const label of corrected.columns) {
    const th = element("th", label);
    th.scope = "col";
    headRow.append(th);
  }
  head.append(headRow);
  corrected.rows.forEach((row, r) => {
    const tr = element("tr");
    row.forEach((value, c) => {
      const original = source.rows[r]?.[c], td = element("td");
      if (original !== value) {
        edits.push({row, c, value, original});
        tr.className = "edited";
        if (view === "diff") td.append(element("del", original), element("ins", value));
        else td.append(element(view === "source" ? "del" : "ins", view === "source" ? original : value));
      } else td.textContent = value;
      tr.append(td);
    });
    body.append(tr);
  });
  $("ledger").replaceChildren(head, body);
  $("ledger").setAttribute("aria-label", `Trip ledger: ${view}`);
  const first = edits[0];
  if (first) {
    $("old-time").textContent = first.original;
    $("new-time").textContent = first.value;
    $("change-label").textContent = `${first.row[0]} / ${corrected.columns[first.c]} / ${edits.length} ${edits.length === 1 ? "cell" : "cells"} changed`;
    $("calculation").textContent = `${first.row[1]} departure + ${first.row[2]} min crossing = ${first.value}`;
  }
  document.querySelectorAll("[data-view]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
}

const evidenceFields = [
  ["certifiedEpoch","Certification epoch"], ["currentEpoch","Current epoch"], ["endEpoch","End epoch"],
  ["retrieved","Bytes retrieved"], ["readVia","Bytes read from"], ["deletable","Deletable"], ["publicationId","Publication ID"],
  ["collectionId","Collection ID"], ["entryId","Morse entry"], ["revision","Revision"], ["digest","Sui digest"],
  ["blobId","Walrus blob ID"], ["blobObjectId","Sui blob object"], ["retrievedSha256","Retrieved SHA-256"],
  ["collection","Collection"], ["chainId","Chain ID"], ["payee","Payee"], ["recipient","Payee"], ["payer","Payer"], ["amount","Amount"],
  ["amountMicroUsdc","Amount (micro-USDC)"], ["memoLogIndex","Memo log index"], ["transferLogIndex","USDC transfer log index"], ["feeNativeWei","Gas fee (native wei, separate from payout)"], ["payouts","Payouts recorded"],
  ["receiptHash","Receipt hash"], ["hash","Receipt hash"], ["txHash","Transaction hash"], ["transactionHash","Transaction hash"],
  ["blockNumber","Block"], ["logIndex","Log index"], ["memoId","Memo ID"], ["sha256","SHA-256"]
];
function proof(title, proof, kind) {
  const node = element("article", undefined, "proof-card"), head = element("div", undefined, "proof-head");
  const stateBadge = element("span", record.checking ? "checking" : proof.status, "proof-state");
  stateBadge.dataset.status = String(proof.status || "").toLowerCase();
  head.append(element("h3", title), stateBadge);
  node.append(head, element("p", proof.detail || "No detail available."));
  const dl = element("dl"), seen = new Set();
  for (const [key, label] of evidenceFields) {
    if (seen.has(label)) continue;
    const v = proof[key] ?? proof.receipt?.[key] ?? proof.locator?.[key];
    if (v === undefined || v === null || v === "" || typeof v === "object") continue;
    seen.add(label);
    dl.append(element("dt", label), element("dd", typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)));
  }
  if (dl.children.length) node.append(dl);
  const hash = proof.txHash ?? proof.transactionHash ?? proof.receiptHash ?? proof.hash ?? proof.receipt?.transactionHash;
  const explorerHref = proof.explorerUrl || (!demo() && kind === "payment" && /^0x[0-9a-f]{64}$/i.test(hash) ? `https://explorer.testnet.arc.io/tx/${hash}` : "");
  const links = explorerHref ? [["Inspect Arc testnet transaction ↗", explorerHref]] : [];
  if (!demo() && kind === "storage") {
    if (/^0x[0-9a-f]{64}$/i.test(proof.blobObjectId)) links.push(["Open the Sui blob object ↗", `https://suiscan.xyz/testnet/object/${proof.blobObjectId}`]);
    if (/^[A-Za-z0-9_-]{20,64}$/.test(proof.blobId)) links.push(["Fetch the bytes from a public aggregator ↗", `https://aggregator.walrus-testnet.walrus.space/v1/blobs/${proof.blobId}`]);
  }
  for (const [label, href] of links) {
    const a = element("a", label);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    node.append(a);
  }
  if (links.length > 1) node.append(element("small", "An aggregator response shows the bytes are retrievable now. It does not show certification or the paid term; those are read from Sui above."));
  return node;
}

function render() {
  const s = record, stored = s.storage.status === "verified", paid = s.payment.status === "paid";
  action = !s.approved ? "approve" : !stored ? "store" : !paid && s.payment.status !== "pending" ? "pay" : "";
  $("mode").textContent = demo() ? "Rehearsal mode" : "Testnet · read only";
  $("mode").classList.toggle("live", !demo());
  $("case-id").textContent = s.caseId ? `Case · ${s.caseId}` : "01 / 01";
  $("title").textContent = s.title;
  $("description").textContent = s.description;
  $("note").textContent = s.note;
  $("fingerprint").textContent = s.sha256;
  $("context").textContent = demo() ? "Local rehearsal. Steps are simulated; no upload or transfer takes place." : s.checking ? "Checking both testnet records now. This takes a few seconds on a laptop and a few minutes on a small shared host; the page updates by itself." : "Read-only testnet evidence. The operator uses the local CLI to approve, store or pay.";
  $("proof-context").textContent = demo() ? "Simulated records only. Neither a storage certificate nor an onchain payment is claimed." : `Recheck the pinned storage revision and the Arc USDC receipt separately. Neither network guarantees the other.${s.checkedAt ? ` Last checked ${s.checkedAt.replace("T"," ").slice(0,19)} UTC.` : ""}`;
  const stages = [
    ["approve", "Approve correction", s.approved ? "Approved for this fingerprint" : "Editor's decision required", s.approved],
    ["store", "Store revision", `Morse / Walrus · ${s.checking ? "checking" : s.storage.status}`, stored],
    ["pay", "Pay contributor", `Arc · ${s.amount ?? "0.25"}${String(s.amount).toLowerCase().includes("usdc") ? "" : " test USDC"} · ${s.checking ? "checking" : s.payment.status}`, paid]
  ];
  $("steps").replaceChildren(...stages.map(([id,title,detail,done], i) => {
    const li = element("li", undefined, `step ${done ? "done" : action === id ? "active" : ""}`), text = element("div");
    text.append(element("strong",title),element("small",detail));
    li.append(element("span", done ? "✓" : `0${i + 1}`, "step-index"), text);
    return li;
  }));
  $("lab").hidden = !demo();
  $("next").hidden = !demo() || !action || stale;
  $("next").textContent = {approve:"Approve correction →", store:"Store revision →", pay:"Pay contributor →"}[action] || "";
  $("verify").classList.toggle("primary", !demo() || !action || stale);
  $("verify").textContent = stale ? "Reload case state" : "Recheck evidence";
  ["next","verify","reset","fault"].forEach(id => $(id).disabled = busy);
  $("proofs").replaceChildren(proof("Morse / Walrus", s.storage, "storage"), proof("Arc USDC", s.payment, "payment"));
  renderLedger();
  $("loading").hidden = true; $("reload").hidden = true; $("workbench").hidden = false;
}

async function request(url, options) {
  const res = await fetch(url, {cache:"no-store", ...options});
  let body;
  try { body = await res.json(); } catch { throw new Error(`Case service returned HTTP ${res.status} without a case record.`); }
  if (!res.ok) throw new Error(typeof body.error === "string" ? body.error : `Request failed (HTTP ${res.status}).`);
  if (!["testnet","rehearsal"].includes(body.mode) || !body.storage || !body.payment || !body.source || !body.corrected || !body.sha256) throw new Error("The case service returned an incomplete record.");
  return body;
}
function feedback(message, error = false) {
  $("feedback").textContent = message;
  $("feedback").classList.toggle("error", error);
}
let poll;
async function load() {
  clearTimeout(poll);
  try {
    const next = await request("/api/case");
    if (!busy) { record = next; stale = false; render(); }
    if (next.checking) poll = setTimeout(load, 4000);
  } catch (e) {
    $("loading").textContent = `Case unavailable. ${e.message}`;
    $("loading").hidden = false; $("reload").hidden = false; $("workbench").hidden = true;
  }
}
async function run(which) {
  if (busy || !record || (!demo() && which !== "verify")) return;
  if (stale) { await load(); return; }
  if (which === "reset" && !window.confirm("Reset this rehearsal and clear its simulated approvals, storage and payment records?")) return;
  const payload = {action:which, sha256:record.sha256};
  if (demo() && ((which === "store" && $("fault").value === "storage") || (which === "pay" && $("fault").value === "payment"))) {
    payload.fault = $("fault").value;
    $("fault").value = "";
  }
  busy = true; render();
  feedback(({approve:"Approving revision…",store:"Checking storage…",pay:"Processing payment…",verify:"Rechecking both records…",reset:"Resetting rehearsal…"})[which]);
  try {
    record = await request("/api/action", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
    if (which === "reset") { view = "diff"; $("fault").value = ""; }
    const failed = which === "store" ? record.storage.status === "failed" && record.storage.detail : which === "pay" ? record.payment.status === "failed" && record.payment.detail : "";
    feedback(failed || ({approve:"Approval recorded.",store:"Storage check returned.",pay:"Payment check returned.",verify:"Recheck complete. See the current evidence below.",reset:"Rehearsal reset."})[which], Boolean(failed));
  } catch (e) {
    let message = e.message;
    try { record = await request("/api/case"); } catch { stale = true; message += " Current state could not be refreshed; reload before retrying."; }
    feedback(message, true);
  } finally { busy = false; render(); }
}

document.querySelectorAll("[data-view]").forEach(b => b.addEventListener("click", () => { view = b.dataset.view; renderLedger(); }));
$("next").addEventListener("click", () => run(action));
$("verify").addEventListener("click", () => run("verify"));
$("reset").addEventListener("click", () => run("reset"));
$("reload").addEventListener("click", load);
load();
