import {existsSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {caseId,fingerprint,checkFingerprint,DeskError} from './case.mjs';
import {adapter,approvedTerms,fixture,liveReader,pin,publicRecord,validateTerms,verifyStorage} from './live.mjs';

export const usage = 'Commands: approve SHA256 PAYER PAYEE | publish | adopt-locator FILE | prepare | pay MEMOID | reconcile | adopt-tx TXHASH | verify';

export function operator(dir, invoke = adapter) {
  dir = resolve(dir);
  const locfile=join(dir,'locator.json'), termsfile=join(dir,'terms.json');
  const ready = async () => {approvedTerms(dir); return verifyStorage(dir,invoke);};
  return {
    approve(digest,payer,payee) {
      checkFingerprint(digest);
      const terms = {jobId:caseId,payer,payee,amountMicroUsdc:'250000'};
      validateTerms(terms);
      const existing = publicRecord(dir,'terms');
      if (existing && JSON.stringify(existing)!==JSON.stringify(terms)) throw new DeskError('Other terms are already pinned.');
      if (!existing) pin(dir,'terms',terms);
      if (!publicRecord(dir,'approval')) pin(dir,'approval',{sha256:fingerprint,terms,approvedAt:new Date().toISOString()});
      return {approved:true,sha256:fingerprint,terms};
    },
    async publish() {
      approvedTerms(dir);
      if (existsSync(locfile)) throw new DeskError('Locator already pinned. Verify instead.');
      pin(dir,'publish-attempt',{sha256:fingerprint,at:new Date().toISOString()});
      const result=await invoke('storage',['publish',fixture]);
      pin(dir,'locator',result.locator ?? result);
      return verifyStorage(dir,invoke);
    },
    async adoptLocator(file) {
      approvedTerms(dir);
      if (!file) throw new DeskError('Locator file required.',400);
      const locator = JSON.parse(readFileSync(file,'utf8'));
      checkFingerprint(locator.sha256);
      const v=await invoke('storage',['verify',fixture,resolve(file)]);
      if (!v.verified || v.locator?.sha256 !== fingerprint) throw new DeskError('Storage verification failed.');
      pin(dir,'locator',v.locator);
      return verifyStorage(dir,invoke);
    },
    async prepare() {
      await ready();
      return invoke('arc',['prepare',locfile,termsfile]);
    },
    async pay(memoId) {
      await ready();
      const prep = await invoke('arc',['prepare',locfile,termsfile]);
      if (!prep.memoId || memoId!==prep.memoId) throw new DeskError('Review the prepared payment and pass its exact memo ID.');
      if (publicRecord(dir,'transaction')) throw new DeskError('A transaction is already pinned. Verify instead.');
      pin(dir,'payment-attempt',{memoId:prep.memoId,at:new Date().toISOString()});
      const receipt=await invoke('arc',['pay',locfile,termsfile,'--approve',memoId]);
      if (receipt.txHash) pin(dir,'transaction',{txHash:receipt.txHash});
      return receipt;
    },
    async reconcile() {
      approvedTerms(dir);
      const r=await invoke('arc',['reconcile',locfile,termsfile]);
      if (r.txHash && !publicRecord(dir,'transaction')) pin(dir,'transaction',{txHash:r.txHash});
      return r;
    },
    async adoptTx(txHash) {
      approvedTerms(dir);
      const receipt=await invoke('arc',['verify',locfile,termsfile,txHash]);
      if (receipt.status!=='verified') throw new DeskError('Receipt unconfirmed.');
      if (!publicRecord(dir,'transaction')) pin(dir,'transaction',{txHash:receipt.txHash});
      return receipt;
    },
    verify: () => liveReader(dir,invoke).read()
  };
}
