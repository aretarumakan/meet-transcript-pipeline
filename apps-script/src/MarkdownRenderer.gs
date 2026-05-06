/**
 * MarkdownRenderer.gs
 * Vertex の整形結果を、議事録向けの Markdown に整える。
 */

/**
 * meta:    { title, date, course, attendees, meet_url, transcript_doc }
 * vertex:  { cleaned_dialogue, summary, decisions, actions, glossary }
 */
function renderMarkdown_(meta, vertex) {
  const fm = renderFrontMatter_(meta);
  const body = [
    '## 要約',
    String(vertex.summary || '').trim() || '(要約なし)',
    '',
    '## 決定事項',
    renderList_(vertex.decisions),
    '',
    '## アクション',
    renderList_(vertex.actions),
    '',
    '## 用語',
    renderList_(vertex.glossary),
    '',
    '## 発言ログ',
    renderDialogue_(vertex.cleaned_dialogue)
  ].join('\n');
  return fm + '\n' + body + '\n';
}

function renderFrontMatter_(meta) {
  const attendees = Array.isArray(meta.attendees) ? meta.attendees : [];
  const lines = [
    '---',
    'title: ' + yamlScalar_(meta.title || ''),
    'date: ' + yamlScalar_(meta.date || ''),
    'course: ' + yamlScalar_(meta.course || ''),
    'attendees:'
  ];
  if (attendees.length === 0) {
    lines[lines.length - 1] = 'attendees: []';
  } else {
    attendees.forEach(function (a) {
      lines.push('  - ' + yamlScalar_(a));
    });
  }
  lines.push('meet_url: ' + yamlScalar_(meta.meet_url || ''));
  lines.push('transcript_doc: ' + yamlScalar_(meta.transcript_doc || ''));
  lines.push('tags:');
  lines.push('  - lesson');
  lines.push('  - meet');
  lines.push('---');
  return lines.join('\n');
}

function renderList_(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return '- (なし)';
  return arr.map(function (x) { return '- ' + String(x).trim(); }).join('\n');
}

function renderDialogue_(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return '(発言ログなし)';
  return arr.map(function (u) {
    const sp = (u.speaker || '不明').replace(/\*/g, '');
    const tx = String(u.text || '').replace(/\n/g, ' ');
    return '**' + sp + '**：' + tx;
  }).join('\n\n');
}

/**
 * YAML スカラのうち、特殊文字を含むものはダブルクォートで囲む。
 */
function yamlScalar_(s) {
  const v = String(s == null ? '' : s);
  if (/[:#\-\[\]\{\},&\*!\|>'"%@`\n]/.test(v) || /^\s|\s$/.test(v)) {
    return '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  }
  return v;
}
