import {describe, it, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {fingerprint, caseId} from '../lib/case.mjs';
import {operator} from '../lib/operator.mjs';
import {publicRecord} from '../lib/live.mjs';

const payer = '0x1111111111111111111111111111111111111111';
const payee = '0x2222222222222222222222222222222222222222';
const memoId = '0x' + 'cd'.repeat(32);
const txHash = '0x' + 'ef'.repeat(32);
const locator = {network:'testnet',publicationId:'0xpub',collection:'corrections',entryId:1,revision:0,blobObjectId:'0xobj',blobId:'blob-1',sha256:fingerprint};
const dirs = [];
const tempDir = () => {const d = mkdtempSync(join(tmpdir(),'desk-op-')); dirs.push(d); return d;};
afterEach(() => {while (dirs.length) rmSync(dirs.pop(),{recursive:true,force:true});});

function chain(overrides = {}) {
  const calls = [];
  const state = {epoch:101, endEpoch:110, storageDown:false, pay:async()=>({status:'paid',txHash}), ...overrides};
  const invoke = async (which,args) => {
    calls.push(which+' '+args[0]);
    if (which === 'storage' && args[0] === 'publish') return state.publish ? state.publish() : locator;
    if (which === 'storage') {
      if (state.storageDown) throw new Error('storage nodes unreachable');
      return {verified:true,locator,certification:{certifiedEpoch:100,currentEpoch:state.epoch,endEpoch:state.endEpoch,deletable:true}};
    }
    if (args[0] === 'prepare') return {memoId,chainId:5042002,jobId:caseId,payer,payee,amountMicroUsdc:'250000'};
    if (args[0] === 'pay') return state.pay();
    if (args[0] === 'reconcile') return state.reconcile();
    if (args[0] === 'verify') {
      if (state.reverted) throw Object.assign(new Error('exit 1'),{stderr:'{"error":"Transaction failed on-chain with status 0"}'});
      return {status:'verified',txHash:args[3],chainId:5042002,blockNumber:'9',memoLogIndex:1,transferLogIndex:0,amountMicroUsdc:'250000'};
    }
    throw new Error('unexpected '+which+' '+args[0]);
  };
  return {calls,state,invoke,count:name=>calls.filter(c=>c===name).length};
}

describe('operator ordering', () => {
  it('refuses publish and pay before the editor approves the exact bytes', async () => {
    const c = chain(), op = operator(tempDir(),c.invoke);
    await assert.rejects(op.publish(),/Invalid correction payment terms/);
    await assert.rejects(op.pay(memoId),/Invalid correction payment terms/);
    assert.throws(()=>op.approve('0'.repeat(64),payer,payee),/selected revision has changed/);
    assert.throws(()=>op.approve(fingerprint,payer,payer),/Invalid correction payment terms/);
    assert.deepEqual(c.calls,[]);
  });

  it('refuses to change payee or payer after terms are pinned', () => {
    const op = operator(tempDir(),chain().invoke);
    op.approve(fingerprint,payer,payee);
    op.approve(fingerprint,payer,payee);
    assert.throws(()=>op.approve(fingerprint,payer,'0x3333333333333333333333333333333333333333'),/Other terms are already pinned/);
  });

  it('leaves the revision unpaid when storage is not verified', async () => {
    const dir = tempDir(), c = chain({storageDown:true}), op = operator(dir,c.invoke);
    op.approve(fingerprint,payer,payee);
    await assert.rejects(op.pay(memoId),/No matching testnet locator pinned/);
    await assert.rejects(op.publish(),/storage nodes unreachable/);
    await assert.rejects(op.pay(memoId),/storage nodes unreachable/);
    assert.equal(c.count('arc pay'),0);
    const view = await op.verify();
    assert.equal(view.storage.status,'unavailable');
    assert.equal(view.payment.status,'unpaid');
    await assert.rejects(op.publish(),/Locator already pinned/);
    assert.equal(c.count('storage publish'),1);
  });

  it('refuses payment once the paid storage term has ended', async () => {
    const c = chain({epoch:110}), op = operator(tempDir(),c.invoke);
    op.approve(fingerprint,payer,payee);
    await assert.rejects(op.publish(),/Certification or retention could not be verified/);
    await assert.rejects(op.pay(memoId),/Certification or retention could not be verified/);
    assert.equal(c.count('arc pay'),0);
  });

  it('requires the reviewed memo ID before signing', async () => {
    const dir = tempDir(), c = chain(), op = operator(dir,c.invoke);
    op.approve(fingerprint,payer,payee);
    await op.publish();
    assert.equal((await op.prepare()).memoId,memoId);
    await assert.rejects(op.pay(),/exact memo ID/);
    await assert.rejects(op.pay('0x'+'00'.repeat(32)),/exact memo ID/);
    assert.equal(c.count('arc pay'),0);
    assert.equal(publicRecord(dir,'payment-attempt'),null);
  });
});

describe('no duplicate payouts', () => {
  it('pays once and refuses a second run', async () => {
    const dir = tempDir(), c = chain(), op = operator(dir,c.invoke);
    op.approve(fingerprint,payer,payee);
    await op.publish();
    assert.equal((await op.pay(memoId)).status,'paid');
    await assert.rejects(op.pay(memoId),/already pinned/);
    assert.equal(c.count('arc pay'),1);
    const view = await op.verify();
    assert.equal(view.payment.status,'paid');
    assert.equal(view.payment.txHash,txHash);
    assert.equal(view.storage.status,'verified');
  });

  it('does not resend after a timeout; reconcile finds the original transfer', async () => {
    const dir = tempDir();
    const c = chain({pay:async()=>{throw new Error('socket hang up');},reconcile:async()=>({status:'paid',txHash})});
    const op = operator(dir,c.invoke);
    op.approve(fingerprint,payer,payee);
    await op.publish();
    await assert.rejects(op.pay(memoId),/socket hang up/);
    assert.equal((await op.verify()).payment.status,'pending');
    await assert.rejects(op.pay(memoId),e=>e.code==='EEXIST');
    await assert.rejects(operator(dir,c.invoke).pay(memoId),e=>e.code==='EEXIST');
    assert.equal(c.count('arc pay'),1);
    assert.equal((await op.reconcile()).status,'paid');
    assert.deepEqual(publicRecord(dir,'transaction'),{txHash});
    assert.equal((await op.verify()).payment.status,'paid');
  });

  it('two operators racing produce one signing call', async () => {
    const dir = tempDir(), c = chain();
    operator(dir,c.invoke).approve(fingerprint,payer,payee);
    await operator(dir,c.invoke).publish();
    const results = await Promise.allSettled([operator(dir,c.invoke).pay(memoId),operator(dir,c.invoke).pay(memoId)]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.equal(c.count('arc pay'),1);
  });

  it('shows a reverted transaction as failed and still blocks an automatic retry', async () => {
    const dir = tempDir(), c = chain({pay:async()=>({status:'failed_on_chain',txHash})});
    const op = operator(dir,c.invoke);
    op.approve(fingerprint,payer,payee);
    await op.publish();
    await op.pay(memoId);
    c.state.reverted = true;
    assert.equal((await op.verify()).payment.status,'failed');
    await assert.rejects(op.pay(memoId),/already pinned/);
    assert.equal(c.count('arc pay'),1);
  });
});

describe('storage and payment are reported separately', () => {
  it('keeps a verified payment visible after the stored revision becomes unavailable', async () => {
    const dir = tempDir(), c = chain(), op = operator(dir,c.invoke);
    op.approve(fingerprint,payer,payee);
    await op.publish();
    await op.pay(memoId);
    c.state.epoch = 110;
    const view = await op.verify();
    assert.equal(view.storage.status,'unavailable');
    assert.equal(view.payment.status,'paid');
  });

  it('adopts an existing locator or transaction only after verifying it', async () => {
    const dir = tempDir(), c = chain(), op = operator(dir,c.invoke);
    op.approve(fingerprint,payer,payee);
    const file = join(dir,'incoming.json');
    writeFileSync(file,JSON.stringify({...locator,sha256:'0'.repeat(64)}));
    await assert.rejects(op.adoptLocator(file),/selected revision has changed/);
    writeFileSync(file,JSON.stringify(locator));
    assert.equal((await op.adoptLocator(file)).status,'verified');
    c.state.reverted = true;
    await assert.rejects(op.adoptTx(txHash));
    assert.equal(publicRecord(dir,'transaction'),null);
    c.state.reverted = false;
    assert.equal((await op.adoptTx(txHash)).status,'verified');
    assert.equal((await op.verify()).payment.status,'paid');
  });
});

describe('desk.mjs CLI', () => {
  const cli = fileURLToPath(new URL('../desk.mjs',import.meta.url));
  it('prints usage for unknown commands and approves from the command line', () => {
    const dir = tempDir(), env = {...process.env,DESK_DIR:dir};
    const bad = spawnSync(process.execPath,[cli,'nonsense'],{env,encoding:'utf8'});
    assert.equal(bad.status,1);
    assert.match(bad.stderr,/Commands: approve/);
    const out = JSON.parse(execFileSync(process.execPath,[cli,'approve',fingerprint,payer,payee],{env,encoding:'utf8'}));
    assert.equal(out.approved,true);
    assert.equal(out.terms.amountMicroUsdc,'250000');
    const wrong = spawnSync(process.execPath,[cli,'approve','f'.repeat(64),payer,payee],{env,encoding:'utf8'});
    assert.equal(wrong.status,1);
  });
});
