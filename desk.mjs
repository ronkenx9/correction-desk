import {resolve} from 'node:path';
import {DeskError} from './lib/case.mjs';
import {defaultDir} from './lib/live.mjs';
import {operator,usage} from './lib/operator.mjs';

const [cmd,...args] = process.argv.slice(2);
const op = operator(resolve(process.env.DESK_DIR || defaultDir));
const commands = {approve:op.approve,publish:op.publish,'adopt-locator':op.adoptLocator,prepare:op.prepare,pay:op.pay,reconcile:op.reconcile,'adopt-tx':op.adoptTx,verify:op.verify};

try {
  if (!Object.hasOwn(commands,cmd)) throw new DeskError(usage,400);
  console.log(JSON.stringify(await commands[cmd](...args),null,2));
} catch (e) {
  console.error(e.code==='EEXIST' ? 'An existing record or attempt prevents repeating this action. Reconcile first.' :
    e instanceof DeskError ? e.message :
    e.cmd || e.stderr ? 'An adapter did not confirm the operation. Check network, balances and dependencies. Do not retry a write blindly; reconcile first.' : e.message);
  process.exitCode=1;
}
