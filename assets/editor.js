// 曲ファイルのエディタ。コードと区切り棒をボタンで入力し、プレビューを見ながら書く。
// できた文字はコピーして GitHub に貼る（新しい曲は GitHub の新規作成画面を中身入りで開ける）。
import { parseSong, parseChord } from './parser.js';

const TEMPLATE = `# 曲名
artist:
key:   capo: 0

## Intro
| `;

// ボタンの並び。type: root=根音, mod=コードの続き, op=記号や操作
const KEYS = [
  [['C', 'root'], ['D', 'root'], ['E', 'root'], ['F', 'root'], ['G', 'root'], ['A', 'root'], ['B', 'root']],
  [['#', 'mod'], ['b', 'mod'], ['m', 'mod'], ['7', 'mod'], ['M7', 'mod'], ['sus4', 'mod'], ['/', 'mod']],
  [['m7', 'mod'], ['add9', 'mod'], ['dim', 'mod'], ['aug', 'mod'], ['6', 'mod'], ['9', 'mod'], ['%', 'op']],
  [['|', 'op', '区切り'], ['newline', 'op', '改行'], ['x2', 'op'], ['section', 'op', '他の見出し'], ['note', 'op', 'メモ'], ['back', 'op', '⌫']],
];

// よく使うセクション名。押すとその見出しと次の小節の行が入る
const SECTIONS = ['Intro', 'Verse', 'Prechorus', 'Chorus', 'Bridge', 'Interlude', 'Solo', 'Riff', 'Outro', 'Ending'];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function showEditor({ main, id, text, repoUrl, store, render }) {
  const draftKey = `draft:${id ?? '(new)'}`;
  const draft = store.get(draftKey, null);
  const initial = draft ?? text ?? TEMPLATE;

  main.innerHTML = `
    <div class="editor">
      ${draft !== null && text !== null && draft !== text ? '<p class="ed-info">下書きを開いています。<button type="button" class="ed-link" data-act="revert">GitHub の内容に戻す</button></p>' : ''}
      <textarea class="ed-text" spellcheck="false" autocapitalize="off" autocomplete="off" inputmode="none" aria-label="曲ファイル">${esc(initial)}</textarea>
      <div class="ed-pad" role="group" aria-label="コード入力">
        <div class="ed-sections">${SECTIONS.map((name) => `<button type="button" class="ed-sec" data-key="${name}" data-type="sec">${name}</button>`).join('')}</div>
        ${KEYS.map((row) => `<div class="ed-row">${row.map(([k, type, label]) => `<button type="button" class="ed-key ed-${type}" data-key="${esc(k)}" data-type="${type}">${esc(label ?? k)}</button>`).join('')}</div>`).join('')}
        <div class="ed-row">
          <button type="button" class="ed-key ed-op" data-act="keyboard" aria-pressed="false">⌨ 文字入力</button>
        </div>
      </div>
      <div class="ed-out">
        ${
          id
            ? `<button type="button" data-act="copy-open">コピーして GitHub で開く</button>
               <p class="ed-help">GitHub の編集画面で、中身を全部選んで貼り付け、「Commit changes」を押してください。</p>`
            : `<label class="ed-file">ファイル名 <span>songs/</span><input type="text" class="ed-filename" placeholder="artist-title" autocapitalize="off" spellcheck="false"><span>.md</span></label>
               <button type="button" data-act="new">GitHub で新しいファイルとして作る</button>
               <p class="ed-help">中身が入った状態で GitHub の新規作成画面が開きます。「Commit changes」を押せば追加されます。</p>`
        }
        <div class="ed-buttons">
          <button type="button" data-act="copy">コピー</button>
          <button type="button" data-act="clear">下書きを消す</button>
        </div>
        <p class="ed-status" aria-live="polite"></p>
      </div>
      <h2 class="ed-preview-title">プレビュー</h2>
      <div class="ed-warn"></div>
      <div class="ed-preview"></div>
    </div>`;

  const ta = main.querySelector('.ed-text');
  const preview = main.querySelector('.ed-preview');
  const warn = main.querySelector('.ed-warn');
  const status = main.querySelector('.ed-status');
  const filename = main.querySelector('.ed-filename');
  if (filename) filename.value = store.get('draft:(new):filename', '');

  // ---- プレビュー ----
  let timer = null;
  const refresh = () => {
    const song = parseSong(ta.value);
    const { html, after } = render(song, refresh);
    preview.innerHTML = html;
    after();
    const unknown = new Set();
    for (const s of song.sections) {
      for (const item of s.items) {
        for (const bar of item.bars ?? []) {
          for (const c of bar.chords ?? []) if (!parseChord(c.replace(/^\((.+)\)$/, '$1')) && !/^(N\.?C\.?|-|\/|\.)$/i.test(c)) unknown.add(c);
        }
      }
    }
    warn.textContent = unknown.size ? `コードとして読めない記号: ${[...unknown].join(' ')}` : '';
  };
  const changed = () => {
    store.set(draftKey, ta.value);
    clearTimeout(timer);
    timer = setTimeout(refresh, 150);
  };
  ta.addEventListener('input', changed);
  refresh();

  // ---- ボタン入力 ----
  const insert = (str) => {
    const { selectionStart: a, selectionEnd: b, value } = ta;
    ta.value = value.slice(0, a) + str + value.slice(b);
    ta.selectionStart = ta.selectionEnd = a + str.length;
    changed();
  };
  const before = () => ta.value.slice(0, ta.selectionStart);

  const press = (key, type) => {
    const prev = before();
    const last = prev.slice(-1);
    if (type === 'root') {
      // 前がコードの途中（文字の直後）なら空白を入れて次のコードにする。"/" の後は分数コードの低音
      insert((last && !/[\s|/]/.test(last) ? ' ' : '') + key);
    } else if (type === 'mod') {
      insert(key);
    } else if (key === '%') {
      insert((last && !/\s/.test(last) ? ' ' : '') + '% ');
    } else if (key === '|') {
      // 行頭なら "| "、それ以外は " | "
      const lineStart = prev.lastIndexOf('\n') + 1;
      if (prev.slice(lineStart).trim() === '') insert('| ');
      else insert(/\s$/.test(prev) ? '| ' : ' | ');
    } else if (key === 'newline') {
      const line = prev.slice(prev.lastIndexOf('\n') + 1);
      // 小節の行を閉じてから次の行を始める
      const close = line.trim().startsWith('|') && !/(\||[xX×]\d+)\s*$/.test(line) ? ' |' : '';
      insert(close + '\n| ');
    } else if (key === 'x2') {
      insert(/\s$/.test(prev) ? 'x2' : ' x2');
    } else if (type === 'sec') {
      // 書きかけの小節の行を閉じ、空行をあけて見出しを入れ、次の小節の行を始める
      const line = prev.slice(prev.lastIndexOf('\n') + 1);
      const trimmed = line.trim();
      const close = trimmed.startsWith('|') && trimmed !== '|' && !/(\||[xX×]\d+)\s*$/.test(line) ? ' |' : '';
      // 中身のない "| " だけの行は見出しに置き換える
      if (trimmed === '|') ta.selectionStart = ta.selectionStart - line.length;
      const head = before().replace(/\s*$/, '');
      const gap = head ? '\n\n' : '';
      ta.selectionStart = head.length;
      insert(close + gap + `## ${key}\n| `);
    } else if (key === 'section') {
      insert('\n\n## ');
      keyboard(true); // セクション名は文字で入力する
    } else if (key === 'note') {
      insert('\n> ');
      keyboard(true);
    } else if (key === 'back') {
      const { selectionStart: a, selectionEnd: b } = ta;
      if (a !== b) insert('');
      else if (a > 0) {
        // 空白と区切りは "| " のようにまとめて消す
        const m = prev.match(/( ?\| ?|\s+|.)$/u);
        ta.selectionStart = a - m[0].length;
        insert('');
      }
    }
  };

  // 文字入力（スマホのキーボード）の切り替え。ボタンで入力している間はキーボードを出さない
  const kbBtn = main.querySelector('[data-act="keyboard"]');
  const keyboard = (on) => {
    ta.inputMode = on ? 'text' : 'none';
    kbBtn.setAttribute('aria-pressed', String(on));
    ta.blur();
    ta.focus();
  };

  const pad = main.querySelector('.ed-pad');
  // ボタンを押してもテキスト欄のカーソル位置を失わないようにする
  pad.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) e.preventDefault();
  });
  pad.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.act === 'keyboard') keyboard(ta.inputMode === 'none');
    else press(btn.dataset.key, btn.dataset.type);
    if (document.activeElement !== ta) ta.focus();
  });

  // ---- 書き出し ----
  const say = (msg) => {
    status.textContent = msg;
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ta.value);
      say('コピーしました');
      return true;
    } catch {
      ta.select();
      say('コピーできませんでした。テキスト欄を全部選択したので、手動でコピーしてください');
      return false;
    }
  };
  filename?.addEventListener('input', () => store.set('draft:(new):filename', filename.value));

  main.querySelector('.ed-out').addEventListener('click', async (e) => {
    const act = e.target.closest('button')?.dataset.act;
    if (act === 'copy') copy();
    else if (act === 'copy-open') {
      await copy();
      window.open(`${repoUrl}/edit/main/songs/${encodeURIComponent(id)}.md`, '_blank', 'noopener');
    } else if (act === 'new') {
      const name = filename.value.trim().replace(/\.md$/, '');
      if (!name) {
        say('ファイル名を入れてください（英数字とハイフン推奨。例: artist-title）');
        filename.focus();
        return;
      }
      const url = `${repoUrl}/new/main/songs?filename=${encodeURIComponent(name + '.md')}&value=${encodeURIComponent(ta.value.replace(/\s*$/, '\n'))}`;
      window.open(url, '_blank', 'noopener');
    } else if (act === 'clear') {
      if (!confirm('下書きを消して、最初の状態に戻しますか？')) return;
      store.set(draftKey, null);
      ta.value = text ?? TEMPLATE;
      refresh();
      say('下書きを消しました');
    }
  });
  main.querySelector('[data-act="revert"]')?.addEventListener('click', (e) => {
    ta.value = text;
    store.set(draftKey, null);
    e.target.closest('.ed-info').remove();
    refresh();
  });

  ta.focus();
  ta.selectionStart = ta.selectionEnd = ta.value.length;
}
