// Forwards to the relay and logs request headers (token redacted) + a body summary, to see what the CLI sends.
import http from 'node:http'; import fs from 'node:fs';
const T = process.env.ANTHROPIC_BASE_URL_REAL;
http.createServer((req, res) => {
  const c = []; req.on('data', (d) => c.push(d)); req.on('end', async () => {
    const body = Buffer.concat(c);
    const h = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, /auth|api-key|token/i.test(k) ? '<redacted>' : v]));
    let j = null; try { j = JSON.parse(body.toString()); } catch {}
    if (/messages/.test(req.url)) fs.writeFileSync('logs/sniff-body.json', body);
    const sys = j?.system; 
    fs.appendFileSync('logs/sniff.log', JSON.stringify({ method: req.method, url: req.url, headers: h, body_keys: j && Object.keys(j), model: j?.model, max_tokens: j?.max_tokens, stream: j?.stream, thinking: j?.thinking, metadata: j?.metadata, system_head: typeof sys === 'string' ? sys.slice(0, 300) : sys?.map?.((s) => (s.text || '').slice(0, 200)), tools: j?.tools?.length, msg0: String(JSON.stringify(j?.messages?.[0])).slice(0, 200) }, null, 1) + '\n----\n');
    const fh = { ...req.headers }; delete fh.host; delete fh['content-length'];
    const up = await fetch(T + req.url, { method: req.method, headers: fh, body: body.length ? body : undefined });
    const rh = Object.fromEntries(up.headers); delete rh['content-encoding']; delete rh['content-length']; delete rh['transfer-encoding'];
    res.writeHead(up.status, rh); if (up.body) for await (const x of up.body) res.write(x); res.end();
  });
}).listen(4020, '127.0.0.1');
