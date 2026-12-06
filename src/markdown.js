// Lightweight XSS-safe Markdown Renderer supporting headings, bold, italic, code, lists, and tables
function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInline(text) {
  const BR_TOKEN = '\u0000BR\u0000';
  let out = escapeHtml(String(text || '').replace(/<br\s*\/?>/gi, BR_TOKEN));
  out = out.replace(/`([^`]+)`/g, '<code class="md-code">$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  out = out.replace(new RegExp(BR_TOKEN, 'g'), '<br>');
  return out;
}

export function renderMarkdown(raw) {
  if (!raw) return '';
  // Preserve already-rendered HTML blocks such as action result cards (.acr-box)
  const acrIdx = raw.indexOf('<div class="acr-box">');
  let mdPart = raw;
  let tailHtml = '';
  if (acrIdx !== -1) {
    mdPart = raw.slice(0, acrIdx);
    tailHtml = raw.slice(acrIdx);
  }

  const lines = mdPart.split('\n');
  let html = '';
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trimEnd();

    // Fenced Code Block (```lang ... ```)
    if (/^\s*```/.test(line)) {
      i++;
      const codeLines = [];
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        codeLines.push(escapeHtml(lines[i]));
        i++;
      }
      if (i < lines.length) i++;
      html += `<div class="md-pre-wrap"><pre class="md-pre"><code>${codeLines.join('\n')}</code></pre></div>`;
      continue;
    }

    // Markdown Table: header | ... | followed by | --- | --- |
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\s*\|?[\s\-:|]+\|\s*$/.test(lines[i + 1])) {
      const headers = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => renderInline(c.trim()));
      i += 2;
      let rowsHtml = '';
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cols = lines[i].trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => renderInline(c.trim()));
        rowsHtml += `<tr>${cols.map((c) => `<td>${c}</td>`).join('')}</tr>`;
        i++;
      }
      html += `<div class="md-table-wrap"><table class="md-table"><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
      continue;
    }

    // Horizontal rule
    if (/^\s*[-*_]{3,}\s*$/.test(line)) {
      html += '<hr class="md-hr">';
      i++;
      continue;
    }

    // Blockquote
    if (/^\s*>\s+/.test(line)) {
      html += `<div class="md-quote">${renderInline(line.replace(/^\s*>\s+/, ''))}</div>`;
      i++;
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      html += `<div class="md-h">${renderInline(hMatch[2])}</div>`;
      i++;
      continue;
    }

    // Bullet / Numbered list
    if (/^\s*[-*•]\s+/.test(line)) {
      let items = '';
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items += `<li>${renderInline(lines[i].replace(/^\s*[-*•]\s+/, ''))}</li>`;
        i++;
      }
      html += `<ul class="md-list">${items}</ul>`;
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      let items = '';
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items += `<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`;
        i++;
      }
      html += `<ol class="md-list">${items}</ol>`;
      continue;
    }

    if (line.trim() === '') {
      html += '<div style="height:5px;"></div>';
    } else {
      html += `<p class="md-p">${renderInline(line)}</p>`;
    }
    i++;
  }

  return html + tailHtml;
}
