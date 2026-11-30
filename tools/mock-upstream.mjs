// Test-only fake of the Anthropic /v1/messages streaming API (for checking the UI without the real relay).
import http from 'node:http';
http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
    const last = JSON.parse(b || '{}').messages?.at(-1)?.content;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const ev = (t, d) => res.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
    ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', content: [] } });
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    let i = 0; const parts = ['Mock reply to: ', String(last), '\n\n', '**Streaming works.**'];
    const t = setInterval(() => { if (i < parts.length) ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: parts[i++] } }); else { clearInterval(t); ev('content_block_stop', { index: 0 }); ev('message_delta', { delta: { stop_reason: 'end_turn' } }); ev('message_stop', {}); res.end(); } }, 150);
  });
}).listen(4010, '127.0.0.1');
