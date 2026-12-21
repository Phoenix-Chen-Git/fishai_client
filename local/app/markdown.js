// All message text is escaped, including raw HTML and unfinished code fences.
// Only links with explicit safe schemes are made interactive.
const escape = value => String(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c]);

function inline(line, depth = 0) {
  if (depth > 3) return escape(line);
  const tokens = /\\([\\*_`~[\]])|`([^`]+)`|\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)|(\*\*|__|~~|\*|_)(?=\S)(.+?)\5/gi;
  let html = '', cursor = 0;
  for (const m of line.matchAll(tokens)) {
    html += escape(line.slice(cursor, m.index));
    const [, literal, code, label, url, style, body] = m;
    if (literal) html += escape(literal);
    else if (code) html += '<code>' + escape(code) + '</code>';
    else if (url) html += `<a href="${escape(url)}" rel="noopener noreferrer" target="_blank">${escape(label)}</a>`;
    else if (style.startsWith('_') && /\w/.test(line[m.index - 1] || '')) html += escape(m[0]);
    else {
      const tag = style === '~~' ? 'del' : style.length === 2 ? 'strong' : 'em';
      html += `<${tag}>${inline(body, depth + 1)}</${tag}>`;
    }
    cursor = m.index + m[0].length;
  }
  return html + escape(line.slice(cursor));
}

const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(s => s.trim().replace(/\\\|/g, '|'));
const list = /^\s*([-+*]|\d+[.)])\s+(.+)/;
const fence = /^ {0,3}(`{3,}|~{3,})\s*([^\s]*)/;

export function markdown(source, copy = '复制', depth = 0) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const html = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) html.push('<p>' + paragraph.map(s => inline(s)).join('<br>') + '</p>');
    paragraph = [];
  };
  for (let i = 0; i < lines.length;) {
    const line = lines[i++];
    const start = line.match(fence);
    const heading = line.match(/^ {0,3}(#{1,6})\s+(.+)/);
    const item = line.match(list);
    if (!line.trim()) flush();
    else if (start) {
      flush();
      const code = [];
      const end = new RegExp('^ {0,3}' + start[1][0] + '{' + start[1].length + ',}\\s*$');
      while (i < lines.length && !end.test(lines[i])) code.push(lines[i++]);
      i++;
      html.push(`<div class="code-block"><div><span>${escape(start[2])}</span><button data-copy-code>${escape(copy)}</button></div><pre><code>${escape(code.join('\n'))}</code></pre></div>`);
    } else if (heading) {
      flush();
      const tag = 'h' + heading[1].length;
      html.push(`<${tag}>${inline(heading[2])}</${tag}>`);
    } else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flush();
      html.push('<hr>');
    } else if (depth < 5 && /^\s*>/.test(line)) {
      flush();
      const quote = [line];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++]);
      const nested = quote.map(x => x.replace(/^\s*> ?/, '')).join('\n');
      html.push('<blockquote>' + markdown(nested, copy, depth + 1) + '</blockquote>');
    } else if (item) {
      flush();
      const tag = /^\d/.test(item[1]) ? 'ol' : 'ul';
      const num = tag === 'ol' ? ` start="${parseInt(item[1], 10)}"` : '';
      html.push(`<${tag}${num}><li>${inline(item[2])}</li>`);
      while (i < lines.length) {
        const next = lines[i].match(list);
        if (!next || /^\d/.test(next[1]) !== (tag === 'ol')) break;
        html.push('<li>' + inline(next[2]) + '</li>');
        i++;
      }
      html.push(`</${tag}>`);
    } else if (line.includes('|') && lines[i]?.includes('|') && cells(lines[i]).every(x => /^:?-{3,}:?$/.test(x))) {
      flush();
      const row = (value, tag) => '<tr>' + cells(value).map(x => `<${tag}>${inline(x)}</${tag}>`).join('') + '</tr>';
      html.push('<div class="table-wrap"><table><thead>' + row(line, 'th') + '</thead><tbody>');
      i++;
      while (i < lines.length && lines[i].includes('|')) html.push(row(lines[i++], 'td'));
      html.push('</tbody></table></div>');
    } else paragraph.push(line);
  }
  flush();
  return html.join('');
}
