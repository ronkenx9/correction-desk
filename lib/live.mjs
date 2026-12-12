import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdirSync, readFileSync, writeFileSync, existsSync, linkSync, unlinkSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {caseId, initial, checkFingerprint, fingerprint, correctedFile, DeskError} from './case.mjs';

const run = promisify(execFile);
export const fixture = fileURLToPath(correctedFile);
export const defaultDir = fileURLToPath(new URL('../.desk',import.meta.url));
export function publicRecord(dir, name) {
  try {return JSON.parse(readFileSync(join(dir, name+'.json'),'utf8'));}
  catch(e) {if(e.code === 'ENOENT') return null; throw e;}
}
export function pin(dir, name, value) {
  mkdirSync(dir,{recursive:true,mode:0o700});
  const target = join(dir,name+'.json'), temp = join(dir,'.'+randomUUID());
  writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
  try {linkSync(temp,target);} finally {unlinkSync(temp);}
}
export async function adapter(which, args) {
  const cwd = fileURLToPath(new URL(`../${which}/`,import.meta.url));
  const {stdout} = await run(process.execPath,['cli.mjs',...args],{cwd,timeout:which==='storage'?900000:180000,maxBuffer:1048576});
  return JSON.parse(stdout);
}
export function validateTerms(terms) {
  if (terms?.jobId !== caseId || terms.amountMicroUsdc !== '250000' ||
      ![terms.payer,terms.payee].every(s=>typeof s === 'string' && /^0x[0-9a-fA-F]{40}$/.test(s) && !/^0x0+$/.test(s)) ||
      terms.payer.toLowerCase() === terms.payee.toLowerCase()) throw new DeskError('Invalid correction payment terms.');
}
export function approvedTerms(dir) {
  const a = publicRecord(dir,'approval'), terms = publicRecord(dir,'terms');
  validateTerms(terms);
  if (!a || a.sha256 !== fingerprint || ['jobId','amountMicroUsdc','payer','payee'].some(k=>a.terms?.[k]!==terms[k])) throw new DeskError('No matching editor approval on file.');
  return terms;
}
export async function verifyStorage(dir, invoke = adapter) {
  dir = resolve(dir);
  const selected = publicRecord(dir,'locator');
  if (!selected || selected.network !== 'testnet' || selected.collection !== 'corrections') throw new DeskError('No matching testnet locator pinned.');
  checkFingerprint(selected.sha256);
  const v = await invoke('storage',['verify',fixture,join(dir,'locator.json')]);
  if (!v.verified || Object.keys(selected).some(k=>v.locator?.[k]!==selected[k])) throw new DeskError('The storage verifier did not confirm the pinned locator.');
  const c=v.certification;
  if (!c || [c.certifiedEpoch,c.currentEpoch,c.endEpoch].some(n=>n == null || !/^\d+$/.test(String(n))) ||
    BigInt(c.certifiedEpoch)>BigInt(c.currentEpoch) || BigInt(c.currentEpoch)>=BigInt(c.endEpoch)) throw new DeskError('Certification or retention could not be verified.');
  const viaAggregator = v.readVia === 'aggregator';
  return {status:'verified',detail:'Pinned Morse revision matched the fixture bytes. Certification and paid term checked on Sui testnet.' +
    (viaAggregator ? ' On this host the bytes came through a public aggregator, which shows they are retrievable but is a weaker read than asking the storage nodes directly; run the verifier locally for the direct read.' : ''),
    ...selected, ...c, retrieved:true, readVia: viaAggregator ? 'public aggregator' : 'storage nodes, directly'};
}
export function liveReader(dir, invoke = adapter, minInterval = 10000) {
  dir = resolve(dir);
  let cached, verification;
  async function verify() {
    const state = initial('testnet');
    const terms = publicRecord(dir,'terms');
    if (terms) {try {state.terms = approvedTerms(dir); state.approved=true;} catch { /* No matching local sign-off. */ }}
    const locator = publicRecord(dir,'locator');
    const tx = publicRecord(dir,'transaction');
    const [storage,payment] = await Promise.allSettled([
      locator ? verifyStorage(dir,invoke) : state.storage,
      (async ()=>{
        if (!tx && !existsSync(join(dir,'payment-attempt.json'))) return state.payment;
        if (!tx?.txHash || !locator || !terms) return {status:'pending',detail:'Submission outcome unknown. Reconcile the existing journal; do not pay again.'};
        validateTerms(terms); checkFingerprint(locator.sha256);
        let receipt;
        try {receipt=await invoke('arc',['verify',join(dir,'locator.json'),join(dir,'terms.json'),tx.txHash]);}
        catch(e) {
          if (/failed on-chain/.test(String(e.stderr))) return {status:'failed',txHash:tx.txHash,detail:'The recorded transaction reverted on Arc Testnet, so no transfer happened. The attempt record blocks an automatic retry; an operator must review it.'};
          throw e;
        }
        if (receipt.status !== 'verified' || receipt.txHash?.toLowerCase()!==tx.txHash.toLowerCase()) throw new DeskError('Receipt mismatch.');
        return {...receipt,status:'paid',detail:'Arc Testnet receipt verified against the selected locator, payer, contributor and 250000 micro-USDC.'};
      })()
    ]);
    state.storage = storage.status === 'fulfilled' ? storage.value : {status:'unavailable',detail:'Could not verify the pinned revision, bytes, certification or current retention. Do not pay.'};
    state.payment = payment.status === 'fulfilled' ? payment.value : {status:'pending',txHash:tx?.txHash,detail:'Receipt could not be confirmed. Do not submit another payment.'};
    state.checkedAt = new Date().toISOString(); cached = state; return state;
  }
  const refresh = () => cached && Date.now()-Date.parse(cached.checkedAt) < minInterval ? cached : verification ??= verify().finally(()=>{verification=undefined;});
  function recorded() {
    const state = initial('testnet');
    const locator = publicRecord(dir,'locator'), tx = publicRecord(dir,'transaction');
    if (publicRecord(dir,'terms')) {try {state.terms = approvedTerms(dir); state.approved=true;} catch { /* No matching local sign-off. */ }}
    state.checking = true;
    state.storage = {status:'pending',detail:'Live check in progress. The locator below is the recorded one and has not been re-verified yet.',...locator};
    if (tx?.txHash) state.payment = {status:'pending',txHash:tx.txHash,detail:'Live check in progress. The transaction below is the recorded one and has not been re-verified yet.'};
    return state;
  }
  const peek = () => {
    if (cached) return cached;
    Promise.resolve(refresh()).catch(()=>{});
    return recorded();
  };
  return {peek,read:()=>cached ?? refresh(),action:({action,sha256})=>{
    checkFingerprint(sha256);
    if (action !== 'verify') throw new DeskError('Testnet is read-only here. Use the local operator CLI.',403);
    return refresh();
  }};
}
