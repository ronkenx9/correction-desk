import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {DeskError} from './lib/case.mjs';
import {rehearsal} from './lib/rehearsal.mjs';
import {liveReader} from './lib/live.mjs';

const assets = new Map([
  ['/', ['public/index.html','text/html; charset=utf-8']],
  ['/app.js',['public/app.js','text/javascript; charset=utf-8']],
  ['/style.css',['public/style.css','text/css; charset=utf-8']],
  ['/fixtures/tideglass-v1.json',['fixtures/tideglass-v1.json','application/json']],
  ['/fixtures/tideglass-v2.json',['fixtures/tideglass-v2.json','application/json']]
]);

export function serve(desk, publicHost, embedder) {
  const origins = host => host === publicHost ? [`https://${host}`] : [`http://${host}`, ...(publicHost ? [`https://${publicHost}`] : [])];
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',`default-src 'self'; frame-ancestors ${embedder ?? "'none'"}; object-src 'none'; base-uri 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'`);
    const json = (code,data)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(data))};
    try {
      const path = new URL(req.url, 'http://desk').pathname;
      if (req.method === 'GET' && path === '/healthz') {res.writeHead(200,{'Content-Type':'text/plain'}); return res.end('ok\n');}
      const host = req.headers.host ?? '';
      if (host !== publicHost && !/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host)) throw new DeskError('Loopback host required.',403);
      if (req.method === 'GET' && assets.has(path)) {
        const [file,type] = assets.get(path);
        const bytes = await readFile(new URL(file,import.meta.url));
        res.writeHead(200,{'Content-Type':type}); return res.end(bytes);
      }
      if (path === '/api/case' && req.method === 'GET') return json(200,desk.peek ? desk.peek() : await desk.read());
      if (path === '/api/action' && req.method === 'POST') {
        if (req.headers.origin && !origins(host).includes(req.headers.origin)) throw new DeskError('Origin mismatch.',403);
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new DeskError('JSON required.',415);
        let body = '';
        for await (const chunk of req) {body += chunk;if (body.length > 2048) throw new DeskError('Request too large.',413);}
        let command;
        try {command = JSON.parse(body);} catch {throw new DeskError('Invalid JSON.',400);}
        if (!command || typeof command !== 'object' || Array.isArray(command)) throw new DeskError('Invalid command.',400);
        return json(200,await desk.action(command));
      }
      json(404,{error:'Not found.'});
    } catch (e) {json(e instanceof DeskError ? e.status : 500,{error:e instanceof DeskError ? e.message : 'Request failed; no new proof is available.'})}
  });
}

export function settings(env) {
  const mode = env.DESK_MODE || 'rehearsal';
  if (!['rehearsal','testnet'].includes(mode)) throw new Error('DESK_MODE must be rehearsal or testnet.');
  const publicHost = env.DESK_PUBLIC_HOST || env.SPACE_HOST || env.RENDER_EXTERNAL_HOSTNAME || undefined;
  const bind = env.DESK_BIND || '127.0.0.1';
  if (mode !== 'testnet' && (publicHost || bind !== '127.0.0.1')) throw new Error('A public host or a non-loopback bind is only allowed with DESK_MODE=testnet, which is read-only.');
  if (bind !== '127.0.0.1' && !publicHost) throw new Error('DESK_BIND needs DESK_PUBLIC_HOST: the server answers only for a named host.');
  return {mode, publicHost, bind, port: Number(env.PORT ?? 3817)};
}

export function embedder(env, publicHost) {
  return publicHost && publicHost === env.SPACE_HOST ? 'https://huggingface.co' : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {mode, publicHost, bind, port} = settings(process.env);
  const dir = process.env.DESK_DIR || fileURLToPath(new URL('./.desk',import.meta.url));
  const desk = mode === 'testnet' ? liveReader(dir) : rehearsal(dir);
  const server = serve(desk, publicHost, embedder(process.env, publicHost));
  server.listen(port,bind,()=>console.log(`Correction Desk · ${mode} · ${publicHost ? `https://${publicHost} (listening on ${bind}:${server.address().port})` : `http://127.0.0.1:${server.address().port}`}`));
  if (mode === 'testnet') desk.peek();
  for (const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>server.close(()=>process.exit(0)));
}
