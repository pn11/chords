import { parseSong, isChord, unwrapOptional, chordsInSong, transposeChord, transposeKey, keyUsesFlats } from './parser.js';
import { loadChordDb, findShapes, diagramSvg, fretsLabel, chordId } from './chords.js';
import { tabSvg } from './tab.js';
import { showEditor } from './editor.js';

const SONG_CACHE = 'songs';
const REPO_URL = 'https://github.com/pn11/chords';
const SCROLL_SPEEDS = [8, 12, 16, 22, 30, 40, 55, 75, 100]; // px/秒
const FONT_MIN = 14;
const FONT_MAX = 72;

const $ = (sel) => document.querySelector(sel);
const main = $('#main');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* プライベートモードなど */
    }
  },
};

let songIndex = null;
let current = null; // { file, song, transpose }
const chordDbReady = loadChordDb('data/guitar-chords.json').catch(() => {});

// ---------- 曲一覧 ----------

async function loadIndex() {
  if (songIndex) return songIndex;
  const res = await fetch('songs.json', { cache: 'no-cache' });
  songIndex = await res.json();
  songIndex.sort((a, b) => a.title.localeCompare(b.title, 'ja'));
  precacheSongs(songIndex);
  return songIndex;
}

// オフラインで開けるように、全曲をキャッシュしておく
async function precacheSongs(list) {
  if (!('caches' in window) || !navigator.serviceWorker?.controller) return;
  try {
    const cache = await caches.open(SONG_CACHE);
    await cache.addAll(list.map((s) => s.file));
  } catch {
    /* オフライン時などは次回に任せる */
  }
}

const normalize = (s) => (s ?? '').normalize('NFKC').toLowerCase();

async function showList() {
  stopScroll();
  setChrome({ title: 'Chords', back: false, toolbar: false });
  main.innerHTML = '<p class="empty">読み込み中…</p>';
  let list;
  try {
    list = await loadIndex();
  } catch {
    main.innerHTML = '<p class="empty">曲一覧を読み込めませんでした。</p>';
    return;
  }
  const query = sessionStorage.getItem('query') ?? '';
  main.innerHTML = `
    <input class="search" type="search" placeholder="曲名・アーティスト・キーで検索" value="${esc(query)}" aria-label="検索">
    <a class="new-song" href="edit">＋ 新しい曲を書く</a>
    <ul class="song-list"></ul>
    ${sourceLink(REPO_URL, 'ソースコード（GitHub）')}`;
  const input = main.querySelector('.search');
  const ul = main.querySelector('.song-list');
  const render = () => {
    const words = normalize(input.value).split(/\s+/).filter(Boolean);
    const hits = list.filter((s) => {
      const hay = normalize(`${s.title} ${s.artist} ${s.key} ${s.file}`);
      return words.every((w) => hay.includes(w));
    });
    ul.innerHTML = hits.length
      ? hits
          .map(
            (s) => `<li><a href="song/${encodeURIComponent(songId(s.file))}">
              <span class="title">${esc(s.title)}${s.artist ? `<span class="artist">${esc(s.artist)}</span>` : ''}</span>
              <span class="key">${s.key ? `key: ${esc(s.key)}` : ''}${s.capo && s.capo !== '0' ? ` capo: ${esc(s.capo)}` : ''}</span>
            </a></li>`,
          )
          .join('')
      : '<li class="empty">見つかりませんでした</li>';
  };
  input.addEventListener('input', () => {
    sessionStorage.setItem('query', input.value);
    render();
  });
  render();
}

const sourceLink = (url, label) =>
  `<p class="source-link"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a></p>`;

const songId = (file) => file.replace(/^songs\//, '').replace(/\.md$/, '');

// ---------- 曲の表示 ----------

async function showSong(id) {
  stopScroll();
  const file = `songs/${id}.md`;
  setChrome({ title: '', back: true, toolbar: true });
  main.innerHTML = '<p class="empty">読み込み中…</p>';
  let text;
  try {
    const res = await fetch(file, { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    text = await res.text();
  } catch {
    main.innerHTML = '<p class="empty">曲を読み込めませんでした。</p>';
    return;
  }
  const song = parseSong(text);
  current = { file, song, transpose: store.get(`transpose:${file}`, 0), rerender: renderSong };
  document.title = `${song.title || id} - Chords`;
  $('#page-title').textContent = song.title || id;
  window.scrollTo(0, 0);
  await chordDbReady;
  renderSong();
}

function chordNamer() {
  const { song, transpose } = current;
  const key = song.meta.key;
  const flats = transpose && key ? keyUsesFlats(transposeKey(key, transpose)) : null;
  return (name) => transposeChord(name, transpose, flats);
}

function renderSong() {
  const { song, transpose } = current;
  const name = chordNamer();
  const meta = Object.entries(song.meta)
    .map(([k, v]) => {
      if (k === 'key' && transpose) {
        return `<span>key: <b class="changed">${esc(transposeKey(v, transpose))}</b>（元 ${esc(v)}）</span>`;
      }
      return `<span>${esc(k)}: <b>${esc(v)}</b></span>`;
    })
    .join('');

  const chords = chordsInSong(song);
  const known = chords.filter((orig) => isKnown(name(orig)));
  const strip = chords
    .filter((orig) => !isKnown(name(orig)))
    .map((orig) => {
      const shape = shapesFor(orig)[0];
      return `<div class="chord-card">
        <button data-chord="${esc(orig)}">
          <div class="name">${esc(name(orig))}</div>
          ${shape ? diagramSvg(shape) : '<div class="none">押さえ方なし</div>'}
        </button>
        <button class="mark-known" data-known="${esc(orig)}">覚えた</button>
      </div>`;
    })
    .join('');
  const knownList = known.length
    ? `<div class="known-chords">覚えたコード ${known
        .map((orig) => `<button data-chord="${esc(orig)}">${esc(name(orig))}</button>`)
        .join('')}</div>`
    : '';

  const sections = renderSections(song, name);

  main.innerHTML = `
    ${meta ? `<div class="song-meta">${meta}</div>` : ''}
    ${strip ? `<div class="chord-strip">${strip}</div>` : ''}
    ${knownList}
    ${sections}
    <p class="source-link"><a href="edit/${encodeURIComponent(songId(current.file))}">この曲をエディタで編集</a></p>
    ${sourceLink(`${REPO_URL}/blob/main/${current.file.split('/').map(encodeURIComponent).join('/')}`, 'この曲のファイル（GitHub）')}`;

  fitBeats();
  const value = $('#tr-value');
  value.textContent = `${transpose > 0 ? '+' : ''}${transpose}`;
  value.classList.toggle('changed', transpose !== 0);
}

/** セクション（小節グリッド・メモ・タブ譜）の HTML。曲の表示とエディタのプレビューで使う */
function renderSections(song, name) {
  const ctx = { prev: null }; // % の小節のために、直前の小節を覚えておく
  // 小節の幅を曲全体でそろえるため、列の数と繰り返しの列は曲全体で決める
  const rows = song.sections.flatMap((s) => s.items.filter((i) => i.type === 'row'));
  const cols = Math.min(maxCols(), Math.max(1, ...rows.map((r) => r.bars.length)));
  const repeatCol = rows.some((r) => r.repeat > 1);
  return song.sections
    .map((section) => {
      const body = section.items
        .map((item) =>
          item.type === 'note'
            ? `<div class="note">${esc(item.text)}</div>`
            : item.type === 'tab'
              ? `<div class="tab">${tabSvg(item.lines)}</div>`
              : renderRow(item, cols, repeatCol, name, ctx),
        )
        .join('');
      return `<section class="section">${section.name ? `<h2>${esc(section.name)}</h2>` : ''}${body}</section>`;
    })
    .join('');
}

// コードが小節に入りきらないときは、その小節だけ文字を小さくする（「…」で切らない）。
// 複数のコードがあってそれでも入らなければ折り返す。
function fitBeats() {
  for (const bar of main.querySelectorAll('.bar')) {
    const beats = [...bar.querySelectorAll('.beat')];
    if (!beats.length) continue;
    bar.classList.remove('loose', 'wrap');
    bar.style.removeProperty('--fit');
    const overflowing = () => beatsOverflow(bar, beats);
    // 1つだけのコードは折り返せないので、もっと小さくしてでも全部見せる
    const min = beats.length > 1 ? 0.65 : 0.4;
    shrink(bar, overflowing, 0.9, min);
    if (overflowing() && beats.length > 1) {
      // 複数のコードは、元の大きさに戻して折り返す（入りきるまで小さくする）
      bar.classList.add('loose');
      bar.style.removeProperty('--fit');
      shrink(bar, overflowing, 0.9, 0.4);
    }
    // それでも入らない長いコード名（"F#m7b5/E" など）は途中で折り返し、さらに小さくする
    if (overflowing()) {
      bar.classList.add('wrap');
      shrink(bar, overflowing, Math.min(0.9, parseFloat(bar.style.getPropertyValue('--fit')) || 1), 0.25);
    }
  }
}

function shrink(bar, overflowing, from, min) {
  for (let scale = from; overflowing() && scale >= min - 0.001; scale -= 0.05) bar.style.setProperty('--fit', scale.toFixed(2));
}

// 文字が小節（拍）の中に収まっているか。scrollWidth は Safari のボタンだと当てにならないので、
// コード名の <span> の実際の大きさを拍・小節の枠と比べる
function beatsOverflow(bar, beats) {
  const box = bar.getBoundingClientRect();
  return beats.some((beat) => {
    const text = beat.firstElementChild;
    if (!text) return false;
    const st = getComputedStyle(beat);
    const r = beat.getBoundingClientRect();
    const left = r.left + parseFloat(st.paddingLeft);
    const right = Math.min(r.right - parseFloat(st.paddingRight), box.right - 1.5);
    return [...text.getClientRects()].some((t) => t.left < left - 0.5 || t.right > right - 0.5 || t.bottom > box.bottom - 1 || t.top < box.top + 1);
  });
}

// 1行に並べる小節数の上限。長い行は折り返す（スマホでは4小節）
const maxCols = () => (window.innerWidth < 600 ? 4 : 8);

let resizeTimer = null;
let lastMaxCols = maxCols();
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!current) return;
    if (maxCols() !== lastMaxCols) current.rerender();
    else fitBeats();
    lastMaxCols = maxCols();
  }, 150);
});

function renderRow(row, cols, repeatCol, name, ctx) {
  const cells = row.bars.map((bar) => {
    // % は直前の小節のコードをそのまま書く
    if (bar.simile) bar = { chords: ctx.prev ?? [] };
    ctx.prev = bar.chords;
    const beats = bar.chords.length
      ? bar.chords
          .map((c) => {
            const inner = unwrapOptional(c); // (D/F#) は括弧付きのまま表示する
            if (!isChord(inner)) return `<div class="beat text"><span>${esc(c)}</span></div>`;
            const shown = inner === c ? name(c) : `(${name(inner)})`;
            return `<button class="beat${inner === c ? '' : ' optional'}" data-chord="${esc(inner)}"><span>${esc(shown)}</span></button>`;
          })
          .join('')
      : '<div class="beat"></div>';
    return `<div class="bar">${beats}</div>`;
  });
  // cols を超える行は折り返し、繰り返しの印は最後の段にだけ付ける
  const lines = [];
  for (let i = 0; i < cells.length; i += cols) lines.push(cells.slice(i, i + cols));
  return lines
    .map((line, i) => {
      const lastLine = i === lines.length - 1;
      while (line.length < cols) line.push('<div class="bar pad"></div>');
      if (repeatCol) line.push(lastLine && row.repeat > 1 ? `<div class="repeat">×${row.repeat}</div>` : '<div></div>');
      return `<div class="row${repeatCol ? ' has-repeat' : ''}${lastLine ? '' : ' wrapped'}" style="--cols:${cols}">${line.join('')}</div>`;
    })
    .join('');
}

function shapesFor(orig) {
  const { song, transpose } = current;
  return findShapes(chordNamer()(orig), { defs: song.defs, original: orig, transpose });
}

// ---------- 覚えたコード ----------
// 覚えたコードは一覧のダイヤグラムを出さず、名前だけ並べる。全曲共通で、この端末に記録する。
// 移調後の名前で判定するので、移調して覚えていないコードになれば押さえ方が出る。

let knownChords = new Set(store.get('knownChords', []));

const isKnown = (shown) => knownChords.has(chordId(shown));

function setKnown(shown, value) {
  if (value) knownChords.add(chordId(shown));
  else knownChords.delete(chordId(shown));
  store.set('knownChords', [...knownChords]);
}

// ---------- コードのポップアップ ----------

const dialog = $('#chord-dialog');
let dlgShapes = [];
let dlgIndex = 0;
let dlgChord = null;

function openChord(orig) {
  dlgChord = orig;
  $('#dlg-name').textContent = chordNamer()(orig);
  dlgShapes = shapesFor(orig);
  dlgIndex = 0;
  renderDialog();
  dialog.showModal();
}

$('#dlg-known').addEventListener('click', () => {
  const shown = chordNamer()(dlgChord);
  setKnown(shown, !isKnown(shown));
  renderDialog();
  current.rerender();
});

function renderDialog() {
  const shape = dlgShapes[dlgIndex];
  $('#dlg-body').innerHTML = shape
    ? `${diagramSvg(shape)}<div class="frets">${fretsLabel(shape.frets)}</div>`
    : '<div class="none">押さえ方が見つかりません。<br>曲ファイルに「コード名 = x32010」の形で書けます。</div>';
  const known = isKnown(chordNamer()(dlgChord));
  const knownBtn = $('#dlg-known');
  knownBtn.textContent = known ? '✓ 覚えた（押さえ方を一覧に戻す）' : '覚えた（一覧に押さえ方を出さない）';
  knownBtn.setAttribute('aria-pressed', String(known));
  const many = dlgShapes.length > 1;
  $('.dlg-nav').hidden = !many;
  $('#dlg-count').textContent = many ? `${dlgIndex + 1} / ${dlgShapes.length}` : '';
}

$('#dlg-prev').addEventListener('click', () => {
  dlgIndex = (dlgIndex - 1 + dlgShapes.length) % dlgShapes.length;
  renderDialog();
});
$('#dlg-next').addEventListener('click', () => {
  dlgIndex = (dlgIndex + 1) % dlgShapes.length;
  renderDialog();
});
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) dialog.close(); // 背景をタップで閉じる
});

main.addEventListener('click', (e) => {
  const mark = e.target.closest('[data-known]');
  if (mark) {
    setKnown(chordNamer()(mark.dataset.known), true);
    current.rerender();
    return;
  }
  const el = e.target.closest('[data-chord]');
  if (el) openChord(el.dataset.chord);
});

// ---------- 文字サイズ ----------

function applyFontSize() {
  const size = store.get('fontSize', null);
  if (size) document.documentElement.style.setProperty('--chord-size', `${size}px`);
}

function changeFontSize(delta) {
  const now = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--chord-size'));
  const size = Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(now * (delta > 0 ? 1.15 : 1 / 1.15))));
  store.set('fontSize', size);
  applyFontSize();
  if (current) fitBeats();
}

// ---------- 自動スクロール ----------

let scrollFrame = null;
let scrollLast = 0;
let scrollCarry = 0;
let speedIndex = store.get('scrollSpeed', 3);

function scrollStep(t) {
  const dt = scrollLast ? (t - scrollLast) / 1000 : 0;
  scrollLast = t;
  scrollCarry += SCROLL_SPEEDS[speedIndex] * dt;
  const px = Math.floor(scrollCarry);
  if (px > 0) {
    scrollCarry -= px;
    window.scrollBy(0, px);
  }
  const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
  if (atBottom) {
    stopScroll();
    return;
  }
  scrollFrame = requestAnimationFrame(scrollStep);
}

function startScroll() {
  scrollLast = 0;
  scrollCarry = 0;
  scrollFrame = requestAnimationFrame(scrollStep);
  updateScrollButton();
  updateWakeLock();
}

function stopScroll() {
  if (scrollFrame) cancelAnimationFrame(scrollFrame);
  scrollFrame = null;
  updateScrollButton();
  updateWakeLock();
}

function updateScrollButton() {
  const btn = $('#sc-toggle');
  btn.setAttribute('aria-pressed', String(Boolean(scrollFrame)));
  btn.textContent = scrollFrame ? `⏸ ${speedIndex + 1}` : '▶';
}

function changeSpeed(delta) {
  speedIndex = Math.min(SCROLL_SPEEDS.length - 1, Math.max(0, speedIndex + delta));
  store.set('scrollSpeed', speedIndex);
  updateScrollButton();
}

// ---------- 画面の消灯を防ぐ ----------

let wakeWanted = false;
let wakeLock = null;

async function updateWakeLock() {
  const want = wakeWanted || Boolean(scrollFrame); // 自動スクロール中も消灯しない
  if (!('wakeLock' in navigator)) return;
  if (want && !wakeLock && document.visibilityState === 'visible') {
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
      });
    } catch {
      wakeLock = null;
    }
  } else if (!want && wakeLock) {
    await wakeLock.release();
    wakeLock = null;
  }
}

document.addEventListener('visibilitychange', updateWakeLock);
if (!('wakeLock' in navigator)) $('#wake').hidden = true;

// ---------- ツールバー ----------

$('#toolbar').addEventListener('click', (e) => {
  const act = e.target.closest('button')?.dataset.act;
  if (!act) return;
  switch (act) {
    case 'tr-up':
    case 'tr-down': {
      if (!current) return;
      let t = current.transpose + (act === 'tr-up' ? 1 : -1);
      if (t > 6) t -= 12;
      if (t < -6) t += 12;
      current.transpose = t;
      store.set(`transpose:${current.file}`, t);
      renderSong();
      break;
    }
    case 'fs-up':
      changeFontSize(1);
      break;
    case 'fs-down':
      changeFontSize(-1);
      break;
    case 'sc-toggle':
      if (scrollFrame) stopScroll();
      else startScroll();
      break;
    case 'sc-faster':
      changeSpeed(1);
      break;
    case 'sc-slower':
      changeSpeed(-1);
      break;
    case 'wake':
      wakeWanted = !wakeWanted;
      $('#wake').setAttribute('aria-pressed', String(wakeWanted));
      updateWakeLock();
      break;
  }
});

// ---------- エディタ ----------

async function showEditorPage(id) {
  stopScroll();
  setChrome({ title: id ? '編集' : '新しい曲', back: true, toolbar: false });
  let text = null;
  if (id) {
    try {
      const res = await fetch(`songs/${id}.md`, { cache: 'no-cache' });
      if (res.ok) text = await res.text();
    } catch {
      /* オフラインなら下書きか空から */
    }
  }
  await chordDbReady;
  showEditor({
    main,
    id,
    text,
    repoUrl: REPO_URL,
    store,
    render(song, refresh) {
      // プレビューのコードもタップで押さえ方を出せるようにする
      current = { file: null, song, transpose: 0, rerender: refresh };
      const html = renderSections(song, (c) => c);
      return { html, after: fitBeats };
    },
  });
}

// ---------- ルーティング ----------

function setChrome({ title, back, toolbar }) {
  $('#page-title').textContent = title;
  if (title) document.title = title;
  $('#back').hidden = !back;
  $('#toolbar').hidden = !toolbar;
  if (!toolbar) current = null;
}

// ---------- ルーティング（History API） ----------
// サイトの根元（<base>）からの相対パスで画面を決める: "" → 曲一覧、"song/<曲>" → 曲

const basePath = new URL(document.baseURI).pathname;

function route() {
  // 以前の #/song/<曲> 形式の URL は新しい形に読み替える
  const old = location.hash.match(/^#\/song\/(.+)$/);
  if (old) history.replaceState(null, '', `${basePath}song/${old[1]}`);
  else if (location.hash === '#/') history.replaceState(null, '', basePath);

  const rest = location.pathname.slice(basePath.length);
  const m = rest.match(/^song\/([^/]+)$/);
  const ed = rest.match(/^edit(?:\/([^/]+))?$/);
  if (m) showSong(decodeURIComponent(m[1]));
  else if (ed) showEditorPage(ed[1] ? decodeURIComponent(ed[1]) : null);
  else showList();
}

// サイト内のリンクはページを読み直さずに切り替える
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a || a.target || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const url = new URL(a.href);
  if (url.origin !== location.origin || !url.pathname.startsWith(basePath)) return;
  e.preventDefault();
  if (url.href !== location.href) history.pushState(null, '', url.href);
  route();
});

window.addEventListener('popstate', route);
applyFontSize();
route();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(() => {
    // 初回はまだ制御下にないので、制御が始まってから曲をキャッシュする
    navigator.serviceWorker.addEventListener('controllerchange', () => songIndex && precacheSongs(songIndex));
  });
}
