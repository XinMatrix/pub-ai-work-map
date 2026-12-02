const $ = id => document.getElementById(id);
const viewport = $('viewport');
const canvas = $('lines');
const cards = $('cards');
const query = $('query');
const results = $('results');
const detail = $('detail');
const codingMode = location.pathname !== '/library/';
const projectPrefix = /^\/p\/[^/]+(?=\/)/.exec(location.pathname)?.[0] ?? '';
const labels = {root:'总览', group:'分支', project:'项目', article:'文章', document:'文档',
  design:'设计', image:'图片', video:'视频', audio:'音频', page:'网页', archive:'压缩包',
  module:'模块', task:'任务', decision:'设计决策', requirement:'用户需求', repo:'参考链接',
  section:'项目信息', people:'人员目录', person:'人员资料', meeting:'会议', resources:'项目资料索引', history:'研发记录'};
const states = {todo:'待做', doing:'进行中', done:'完成'};
const weights = {core:'主线', opt:'优化'};
const imageTypes = new Set(['png', 'jpg', 'jpeg', 'svg', 'gif', 'webp', 'avif', 'bmp']);
const marks = {root:'X', group:'↳', project:'项', article:'文', document:'档', design:'设',
  image:'图', video:'播', audio:'声', page:'页', archive:'包',
  module:'模', task:'务', decision:'决', requirement:'需', repo:'链',
  section:'项', people:'人', person:'人', meeting:'会', resources:'录', history:'历'};
const palette = [
  ['#ebf4e9','#b7d1b9','#37694e'], ['#e8f1f3','#b2d3dc','#2e6371'],
  ['#f7f1e3','#dfcb9d','#83612e'], ['#eeeef8','#c9c9e3','#565980'],
  ['#f8eee8','#e1bfae','#8c5846'], ['#eaf3ec','#b9d2c3','#3c6b58'],
];
const pageSize = 8;
const number = new Intl.NumberFormat('zh-CN');
const mobile = matchMedia('(max-width: 840px)');
let nodes = new Map();
let children = new Map();
let totals = new Map();
let index;
let current = 'root';
let activeKey = 'root';
const expanded = new Set(['root']);
const visibleCounts = new Map();
let revision = 0;
let view = {x: 0, y: 0, scale: 1};
let layout;
let drag;
let matches = [];
let following = codingMode && !location.hash;
let liveTrail = new Set();
let liveSignature;

function element(tag, value, className) {
  const el = document.createElement(tag);
  if (value != null) el.textContent = value;
  if (className) el.className = className;
  return el;
}

function button(value, action, className) {
  const el = element('button', value, className);
  el.type = 'button';
  el.onclick = action;
  return el;
}

function link(value, href, className) {
  const el = element('a', value, className);
  el.href = href;
  el.target = '_blank';
  el.rel = 'noopener noreferrer';
  return el;
}

async function fetchJSON(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? '读取失败');
  return data;
}

const kids = id => children.get(id) ?? [];
const relatedTo = id => {
  const node = nodes.get(id);
  return node?.kind === 'person' ? [] : (node?.related ?? []).map(target => nodes.get(target)).filter(Boolean);
};
const hasBranches = id => kids(id).length > 0 || relatedTo(id).length > 0;
const visibleCount = id => visibleCounts.get(id) ?? pageSize;
const api = (action, id) => `${projectPrefix}/api/${codingMode ? 'coding-' : ''}${action}?id=${encodeURIComponent(id)}`;
const heading = record => record.seq ? `${record.seq} · ${record.title}` : record.title;

function pathOf(id) {
  const list = [];
  for (let node = nodes.get(id); node; node = nodes.get(node.parent)) list.unshift(node);
  return list;
}

function describe(record) {
  if (record.kind === 'person') return record.role || record.summary || '岗位待补充';
  if (record.summary) return record.summary;
  if (record.kind === 'group') return `${number.format(totals.get(record.id))} 项资料`;
  return record.status || labels[record.kind];
}

const isGap = node => node.state !== 'done' && (node.gap
  || (node.weight === 'core' && node.state === 'todo' && !node.summary && !kids(node.id).length && !node.described));
const unfinishedCore = node => node.weight === 'core' && node.state !== 'done';

function taskMeta(node) {
  return [node.id === index.live?.current ? 'AI 正在这里' : states[node.state], weights[node.weight],
    isGap(node) ? '待细化' : ''].filter(Boolean).join(' · ');
}

function setFollow(enabled) {
  following = enabled;
  $('follow').setAttribute('aria-pressed', String(enabled));
}

function setIndex(data) {
  index = data;
  nodes = new Map(data.nodes.map(node => [node.id, node]));
  children = new Map();
  totals = new Map();
  for (const node of nodes.values()) {
    if (!children.has(node.parent)) children.set(node.parent, []);
    children.get(node.parent).push(node);
  }
  for (const group of children.values()) {
    if (group.every(node => node.seq)) group.sort((a, b) => Number(b.seq) - Number(a.seq));
  }
  const count = id => {
    const node = nodes.get(id);
    const sum = ['group', 'root'].includes(node.kind)
      ? kids(id).reduce((total, child) => total + count(child.id), 0) : 1;
    totals.set(id, sum);
    return sum;
  };
  count('root');
  const warning = data.warnings.length ? ` · ${data.warnings.length} 条来源提示` : '';
  if (codingMode) {
    if (projectPrefix) document.title = `${data.live.project} · AI 工作地图`;
    const trail = pathOf(data.live.current);
    liveTrail = new Set(trail.map(node => node.id));
    $('project-files').hidden = !data.nodes.some(node => node.kind === 'resources');
    const position = trail.length ? trail.slice(trail.length > 1 ? 1 : 0).map(heading).join(' › ') : '等待 AI 报位';
    $('status').textContent = `${data.live.demo ? '示例 · ' : ''}AI 位置 ${position}${warning}`;
  } else {
    $('status').textContent = `${number.format(totals.get('root'))} 项资料 · ${data.sources.length} 个来源${warning}`;
  }
}

function setTransform() {
  $('world').style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  $('scale').textContent = `${Math.round(view.scale * 100)}%`;
  drawLines();
}

function fit() {
  if (!layout) return;
  const pad = mobile.matches ? 14 : 30;
  const width = viewport.clientWidth;
  const height = Math.max(1, viewport.clientHeight - 45);
  const {left, right, top, bottom} = layout.bounds;
  view.scale = Math.max(.01, Math.min(1.13, (width - 2 * pad) / (right - left),
    (height - 2 * pad) / (bottom - top)));
  view.x = width / 2 - (left + right) * view.scale / 2;
  view.y = height / 2 - (top + bottom) * view.scale / 2;
  setTransform();
}

function zoom(factor, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
  const scale = Math.min(2.5, Math.max(.01, view.scale * factor));
  const ratio = scale / view.scale;
  view = {x: x - (x - view.x) * ratio, y: y - (y - view.y) * ratio, scale};
  setTransform();
}

function renderTrail() {
  const nav = $('trail');
  nav.replaceChildren();
  const path = pathOf(current);
  for (const [i, node] of path.entries()) {
    if (i) nav.append(element('span', '›'));
    const crumb = button(heading(node), () => select(node.id));
    if (node.id === current) crumb.setAttribute('aria-current', 'location');
    nav.append(crumb);
  }
}

function collectLayout(vertical) {
  const root = {key: 'root', node: nodes.get('root'), color: palette[0],
    x: 0, y: 0, width: 208, height: 92};
  const entries = new Map([[root.key, root]]);
  function branch(key, node, parent, fields = {}) {
    return {key, node, parent, side: parent.side, color: parent.color,
      width: 214, height: 81, ...fields};
  }

  const main = kids('root');
  let level = main.map((node, i) => {
    const right = i % 2;
    const count = Math.floor((main.length + (right ? 0 : 1)) / 2);
    const side = right ? 1 : -1;
    return branch(node.id, node, root, {side, color: palette[i % palette.length],
      x: side * (vertical ? 118 : 280),
      y: vertical ? 124 + Math.floor(i / 2) * 105 : (Math.floor(i / 2) - (count - 1) / 2) * 117});
  });
  while (level.length) {
    const pending = [];
    for (const entry of level) {
      entries.set(entry.key, entry);
      if (entry.alias || entry.more || !expanded.has(entry.key)) continue;
      const direct = kids(entry.key);
      const related = relatedTo(entry.key);
      const count = visibleCount(entry.key);
      const sub = direct.slice(0, count).map(node => branch(node.id, node, entry));
      for (const node of related.slice(0, Math.max(0, count - direct.length))) {
        sub.push(branch(`related:${JSON.stringify([entry.key, node.id])}`, node, entry, {alias: true}));
      }
      const remaining = direct.length + related.length - count;
      if (remaining > 0) sub.push(branch(`more:${entry.key}`, entry.node, entry, {more: remaining, height: 48}));
      for (const [i, child] of sub.entries()) {
        child.x = entry.x + entry.side * 280;
        child.desiredY = entry.y + (i - (sub.length - 1) / 2) * 101;
        pending.push(child);
      }
    }
    // Pack each column independently, keeping siblings in order and main branches fixed.
    level = [-1, 1].flatMap(side => {
      const column = pending.filter(entry => entry.side === side)
        .sort((a, b) => a.parent.y - b.parent.y || a.desiredY - b.desiredY);
      let nextY = -Infinity;
      for (const entry of column) {
        entry.y = Math.max(entry.desiredY, nextY);
        nextY = entry.y + 101;
      }
      if (column.length) {
        const last = column.at(-1);
        const shift = (last.y - last.desiredY) / 2;
        for (const entry of column) entry.y -= shift;
      }
      return column;
    });
  }
  const bounds = {left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity};
  for (const {x, y, width, height} of entries.values()) {
    bounds.left = Math.min(bounds.left, x - width / 2);
    bounds.right = Math.max(bounds.right, x + width / 2);
    bounds.top = Math.min(bounds.top, y - height / 2);
    bounds.bottom = Math.max(bounds.bottom, y + height / 2);
  }
  return {entries, bounds, vertical};
}

function drawLines() {
  if (!layout) return;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const width = Math.round(viewport.clientWidth * ratio);
  const height = Math.round(viewport.clientHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const scale = ratio * view.scale;
  ctx.setTransform(scale, 0, 0, scale, ratio * view.x, ratio * view.y);
  ctx.lineWidth = 2;
  for (const entry of layout.entries.values()) {
    const {parent, x, y, side} = entry;
    if (!parent) continue;
    const end = x - side * entry.width / 2;
    const onTrail = !entry.alias && !entry.more && liveTrail.has(entry.key);
    ctx.strokeStyle = onTrail ? '#bc8c33' : entry.color[1];
    ctx.lineWidth = onTrail ? 3 : 2;
    ctx.setLineDash(entry.alias ? [5, 4] : []);
    ctx.beginPath();
    if (layout.vertical && parent.key === 'root') {
      const start = side * 4;
      ctx.moveTo(start, parent.height / 2);
      ctx.lineTo(start, y - 4);
      ctx.quadraticCurveTo(start, y, end, y);
    } else {
      const start = parent.x + side * parent.width / 2;
      const mid = (start + end) / 2;
      ctx.moveTo(start, parent.y);
      ctx.bezierCurveTo(mid, parent.y, mid, y, end, y);
    }
    ctx.stroke();
  }
}

function renderCard(entry) {
  const {node, key, x, y, width, height, color} = entry;
  const variant = key === 'root' ? 'center' : entry.more ? 'more-card' : '';
  const el = button('', () => {
    if (entry.more) return showMore(entry.parent.key, key);
    if (key === 'root' && current === 'root' && mobile.matches) return showPanel();
    select(node.id, {key, toggle: !entry.alias && key !== 'root'});
  }, `card ${variant}`);
  el.dataset.key = key;
  el.style.left = `${x - width / 2}px`;
  el.style.top = `${y - height / 2}px`;
  el.style.setProperty('--tint', color[0]);
  el.style.setProperty('--edge', color[1]);
  el.style.setProperty('--ink', color[2]);
  if (entry.more) {
    el.textContent = `再展开 ${Math.min(entry.more, pageSize)} 项（剩余 ${entry.more}）`;
    return el;
  }
  el.title = heading(node);
  el.setAttribute('aria-pressed', String(key === activeKey));
  if (liveTrail.has(key)) el.dataset.live = key === index.live.current ? 'current' : 'path';
  if (codingMode && isGap(node)) el.dataset.gap = '';
  const symbol = element('span', marks[node.kind] ?? '·', 'mark');
  symbol.setAttribute('aria-hidden', 'true');
  if (imageTypes.has(node.extension)) {
    const thumb = element('img', null, 'card-thumbnail');
    thumb.src = api('file', node.id);
    thumb.alt = '';
    thumb.loading = 'lazy';
    thumb.addEventListener('error', () => thumb.remove());
    symbol.append(thumb);
  }
  const text = element('span');
  text.append(element('strong', heading(node)));
  const meta = codingMode ? taskMeta(node) : '';
  const subtitle = entry.alias && node.kind !== 'person' ? `关联 · ${labels[node.kind]}` : describe(node);
  text.append(element('small', meta || subtitle, meta ? 'task-meta' : ''));
  el.append(symbol, text);
  if (key !== 'root' && !entry.alias && hasBranches(node.id)) {
    const open = expanded.has(node.id);
    el.setAttribute('aria-expanded', String(open));
    const indicator = element('span', open ? '−' : '+', 'expander');
    indicator.setAttribute('aria-hidden', 'true');
    el.append(indicator);
  }
  return el;
}

function renderMap(anchorKey) {
  const previous = layout?.entries.get(anchorKey);
  const focused = cards.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  layout = collectLayout(viewport.clientWidth < 640);
  cards.replaceChildren(...[...layout.entries.values()].map(renderCard));
  const anchor = layout.entries.get(anchorKey);
  if (previous && anchor) {
    view.x += (previous.x - anchor.x) * view.scale;
    view.y += (previous.y - anchor.y) * view.scale;
  }
  setTransform();
  if (focused) {
    const restored = cards.querySelector(`[data-key="${CSS.escape(focused)}"]`)
      ?? cards.querySelector(`[data-key="${CSS.escape(activeKey)}"]`);
    restored?.focus({preventScroll: true});
  }
}

function reveal(key, withChild = false) {
  const entry = layout.entries.get(key);
  if (!entry) return;
  const nearest = withChild && [...layout.entries.values()].filter(item => item.parent === entry)
    .sort((a, b) => Math.abs(a.y - entry.y) - Math.abs(b.y - entry.y))[0];
  const pad = 16;
  const width = viewport.clientWidth;
  const height = Math.max(1, viewport.clientHeight - 45);
  if (view.scale < .55) zoom(.55 / view.scale);
  if (nearest && !layout.vertical && view.scale <= 1.13) {
    const {left, right, top, bottom} = layout.bounds;
    const scale = Math.min(view.scale, (width - pad * 2) / (right - left),
      (height - pad * 2) / (bottom - top));
    if (scale >= .72) {
      view.x = Math.max(pad - left * scale, Math.min(width - pad - right * scale, view.x));
      view.y = Math.max(pad - top * scale, Math.min(height - pad - bottom * scale, view.y));
      view.scale = scale;
      setTransform();
      return;
    }
  }
  if (nearest && layout.vertical && view.scale <= 1.13) {
    const span = Math.abs(nearest.x - entry.x) + (nearest.width + entry.width) / 2;
    const scale = (width - pad * 2) / span;
    if (scale >= .55 && scale < view.scale) zoom(scale / view.scale);
  }
  function offset(axis, size, length) {
    let start = entry[axis] - entry[size] / 2;
    let end = entry[axis] + entry[size] / 2;
    if (nearest) {
      const min = Math.min(start, nearest[axis] - nearest[size] / 2);
      const max = Math.max(end, nearest[axis] + nearest[size] / 2);
      if ((max - min) * view.scale <= length - pad * 2) {
        start = min;
        end = max;
      }
    }
    if ((end - start) * view.scale > length - pad * 2) return length / 2 - entry[axis] * view.scale;
    const low = pad - start * view.scale;
    const high = length - pad - end * view.scale;
    return Math.max(low, Math.min(high, view[axis]));
  }
  view.x = offset('x', 'width', width);
  view.y = offset('y', 'height', height);
  setTransform();
}

function showMore(id, anchorKey = id) {
  const next = visibleCount(id);
  expanded.add(id);
  visibleCounts.set(id, next + pageSize);
  renderMap(anchorKey);
  const firstNew = [...layout.entries.values()].filter(entry => entry.parent?.key === id)[next];
  if (firstNew) reveal(firstNew.key);
  if (current === id) renderDetail(nodes.get(id));
}

function showPanel() {
  if (mobile.matches) $('sidebar').classList.add('open');
}

function select(id, {remember = true, open = true, key = id, toggle = false, frame = true, manual = true} = {}) {
  const record = nodes.get(id);
  if (!record) return;
  if (codingMode && manual) setFollow(false);
  current = id;
  activeKey = key;
  let opened = false;
  if (key === id) {
    for (const step of pathOf(id).slice(1)) {
      expanded.add(step.parent);
      const position = kids(step.parent).indexOf(step);
      if (position >= visibleCount(step.parent)) {
        visibleCounts.set(step.parent, (Math.floor(position / pageSize) + 1) * pageSize);
      }
    }
    if (id !== 'root' && hasBranches(id)) {
      if (toggle && expanded.has(id)) expanded.delete(id);
      else {
        opened = !expanded.has(id);
        expanded.add(id);
      }
    }
  }
  if (remember) {
    const hash = id === 'root' ? location.pathname : `#${encodeURIComponent(id)}`;
    if (id === 'root' ? location.hash : location.hash !== hash) history.replaceState(null, '', hash);
  }
  const first = !layout;
  renderTrail();
  renderMap(key);
  if (first) fit();
  // 首次进入（含带 #节点 打开）已经 fit 过全图，不再额外偏移，
  // 否则会把树顶到左上角、剩下大半张画布空着。
  if (frame && !first) reveal(key, opened);
  renderDetail(record);
  if (open && !['group', 'root'].includes(record.kind)) showPanel();
  else if (open) $('sidebar').classList.remove('open');
}

function item(node, context = '') {
  const el = button(heading(node), () => select(node.id), 'item');
  el.append(element('small', context || describe(node)));
  return el;
}

function collapsible(title, content) {
  const wrapper = element('details');
  const body = element('div');
  body.append(...content);
  wrapper.append(element('summary', title), body);
  return wrapper;
}

function rootDetail() {
  if (codingMode) {
    const values = [...nodes.values()];
    const core = values.filter(unfinishedCore);
    const gaps = values.filter(isGap);
    const live = nodes.get(index.live.current);
    if (live) {
      const target = pathOf(live.id).reverse().find(unfinishedCore) ?? core[0];
      detail.append(element('h2', 'AI 当前位置'), item(live, pathOf(live.id).slice(1, -1).map(heading).join(' › ')));
      if (target) detail.append(button('定位到主线', () => select(target.id), 'primary'));
    }
    for (const [name, list, empty] of [
      ['未完成主线', core, '已标记的主线均已完成。'],
      ['待细化', gaps, '暂无标记或明显缺少细节的主线节点。'],
    ]) {
      detail.append(element('h2', `${name} · ${list.length}`));
      if (!list.length) detail.append(element('p', empty, 'muted'));
      for (const node of list) detail.append(item(node, pathOf(node.id).slice(1, -1).map(heading).join(' › ')));
    }
    if (index.warnings.length) {
      detail.append(collapsible(`来源提示 · ${index.warnings.length}`,
        index.warnings.map(warning => element('p', warning, 'muted'))));
    }
    return;
  }
  detail.append(element('p', '从一个地方找回散落的文件。这里只存位置和索引，原件留在原地；点开一条就回到原件。', 'muted'));
  const stats = element('div', null, 'stats');
  const values = [...nodes.values()];
  for (const [label, count] of [
    ['文件', values.filter(n => n.extension).length],
    ['来源', index.sources.length],
    ['分组', values.filter(n => ['root', 'group'].includes(n.kind)).length],
  ]) {
    const cell = element('div');
    cell.append(element('strong', number.format(count)), element('small', label));
    stats.append(cell);
  }
  detail.append(stats, collapsible(`资料来源 · ${index.sources.length}`, index.sources.map(source => {
    const row = element('div');
    row.append(element('h3', source.title + (source.total == null ? '' : ` · ${source.total}`)),
      element('code', source.path, 'location'));
    return row;
  })));
  if (index.warnings.length) {
    detail.append(collapsible(`来源提示 · ${index.warnings.length}`,
      index.warnings.map(warning => element('p', warning, 'muted'))));
  }
}

function preview(record, target) {
  const file = api('file', record.id);
  const image = imageTypes.has(record.extension);
  const media = {mp4: 'video', webm: 'video', mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', flac: 'audio'};
  if (image) {
    const img = element('img', null, 'preview');
    img.src = file;
    img.alt = record.title;
    img.addEventListener('error', () => img.replaceWith(element('p', '预览加载失败，请刷新资料或打开原件。', 'muted')));
    target.append(img);
  }
  if (media[record.extension]) {
    const player = element(media[record.extension], null, 'preview');
    player.controls = true;
    player.preload = 'none';
    player.src = file;
    player.addEventListener('error', () => player.replaceWith(element('p', '浏览器无法播放该文件，请打开原件。', 'muted')));
    target.append(player);
  }
  const bar = element('div', null, 'detail-actions');
  if (image || record.extension === 'pdf') bar.append(link('打开预览 ↗', file, 'primary'));
  const download = link('下载原件', `${file}&download=1`, image || record.extension === 'pdf' ? 'secondary' : 'primary');
  download.download = '';
  bar.append(download);
  target.append(bar);
  return bar;
}

function renderPerson(data) {
  detail.append(element('h2', '联系方式'));
  if (data.contacts?.length) {
    const contacts = element('dl', null, 'profile-contacts');
    for (const [label, value] of data.contacts) {
      contacts.append(element('dt', label), element('dd', value));
    }
    detail.append(contacts);
  } else {
    detail.append(element('p', '待补充', 'muted'));
  }
  detail.append(element('h2', '项目职责'));
  if (data.responsibilities?.length) {
    const list = element('ul', null, 'profile-responsibilities');
    for (const value of data.responsibilities) list.append(element('li', value));
    detail.append(list);
  }
  if (data.note) detail.append(element('p', data.note));
  if (!data.responsibilities?.length && !data.note) {
    detail.append(element('p', '待补充', 'muted'));
  }
}

function renderCompletion(data) {
  if (!data.completion) {
    if (data.note) detail.append(element('h2', '完成说明'), element('p', data.note));
    return new Set();
  }
  const record = data.completion;
  const block = element('section', null, 'completion-record');
  const fields = [
    ['当时的输入', record.input],
    ['实际输出', record.output],
    ['完成说明', record.verification],
    ['验收边界', record.limitations],
  ];
  for (const [label, value] of fields) {
    if (value) block.append(element('h2', label), element('p', value));
  }
  const evidence = (record.evidence ?? []).map(id => nodes.get(id)).filter(Boolean);
  if (evidence.length) {
    block.append(element('h2', '完成依据'), ...evidence.map(node => item(node)));
  }
  detail.append(block);
  if (data.note) detail.append(collapsible('原节点记录', [element('p', data.note)]));
  return new Set(evidence.map(node => node.id));
}

async function renderDetail(record) {
  const version = ++revision;
  $('panel-label').textContent = labels[record.kind] ?? '节点';
  detail.replaceChildren(element('h1', heading(record)));
  detail.scrollTop = 0;
  if (record.kind === 'root') return rootDetail();
  if (record.kind === 'person') {
    detail.append(element('p', describe(record), 'profile-role'));
    if (index.live?.demo) detail.append(element('p', '模拟资料', 'muted'));
  } else if (record.summary) {
    detail.append(element('p', record.summary, 'muted'));
  }
  const tags = [record.status, record.date, record.extension?.toUpperCase(),
    states[record.state], weights[record.weight], codingMode && isGap(record) && '待细化'].filter(Boolean);
  if (tags.length) {
    const meta = element('div', null, 'meta');
    meta.append(...tags.map(tag => element('span', tag)));
    detail.append(meta);
  }
  if (record.href) {
    detail.append(link(codingMode ? '打开链接 ↗' : '查看官网原文 ↗', record.href, 'primary'));
    if (codingMode) detail.append(element('code', record.href, 'location'));
  }
  if (codingMode && record.id === index.live.current && !unfinishedCore(record)) {
    const target = pathOf(record.id).reverse().find(unfinishedCore);
    if (target) detail.append(button('定位到上级主线', () => select(target.id), 'secondary'));
  }
  if (codingMode && unfinishedCore(record)) {
    detail.append(button('复制指令给 AI', async event => {
      const target = event.currentTarget;
      const trail = pathOf(record.id).map(heading).join(' › ');
      try {
        await navigator.clipboard.writeText(`先暂停当前细节，回到「${trail}」。先在工作地图报位，然后继续完成这条主线。`);
        target.textContent = '指令已复制';
      } catch {
        target.textContent = '请复制上方路径';
      }
    }, 'primary'));
  }
  const sub = kids(record.id);
  if (sub.length) {
    detail.append(element('h2', `${record.kind === 'people' ? '参与人员' : '分支'} · ${sub.length}`),
      ...sub.slice(0, visibleCount(record.id)).map(node => item(node)));
    if (sub.length > visibleCount(record.id)) {
      detail.append(button('显示更多分支', () => showMore(record.id), 'secondary'));
    }
  } else if (record.kind === 'group') {
    detail.append(element('p', '这里暂时没有已索引的文件。', 'muted'));
  } else if (record.kind === 'people') {
    detail.append(element('p', '暂未添加人员。', 'muted'));
  }
  let actions;
  if (record.extension) actions = preview(record, detail);
  const loading = element('p', '正在读取详情…', 'muted');
  detail.append(loading);
  try {
    const data = await fetchJSON(api('detail', record.id));
    if (version !== revision) return;
    loading.remove();
    let proof = new Set();
    if (record.kind === 'person') renderPerson(data);
    else if (codingMode && record.state === 'done') proof = renderCompletion(data);
    else if (data.note) detail.append(element('p', data.note));
    if (data.path) {
      detail.append(element('code', data.path, 'location'));
      if (actions) actions.append(button('复制原件路径', async event => {
        const el = event.currentTarget;
        try {
          await navigator.clipboard.writeText(data.path);
          el.textContent = '路径已复制';
        } catch {
          el.textContent = '请选中下方路径复制';
        }
      }, 'secondary'));
    }
    const related = data.related.filter(id => !proof.has(id));
    if (related.length) {
      detail.append(element('h2', `${record.kind === 'person' ? '关联事项' : '关联资料'} · ${related.length}`));
      for (const id of related) {
        const node = nodes.get(id);
        if (node) detail.append(item(node, node.source || labels[node.kind]));
      }
    }
    if (data.text != null) {
      detail.append(element('h2', '文本预览'), element('pre', data.text));
      if (data.truncated) detail.append(element('p', '已显示开头 128 KB。', 'muted'));
    }
    if (data.description && data.description !== record.summary) detail.append(element('p', data.description));
    if (data.recent) detail.append(collapsible('最近进展', [element('p', data.recent)]));
    if (data.blocks?.length) detail.append(collapsible('展开正文', data.blocks.flatMap(block => [
      block.heading && element('h3', block.heading), block.text && element('p', block.text),
      block.caption && element('p', block.caption, 'muted'),
    ].filter(Boolean))));
  } catch (error) {
    if (version === revision) loading.textContent = error.message;
  }
}

function closeSearch() {
  results.hidden = true;
  query.setAttribute('aria-expanded', 'false');
}

function pickSearch(node) {
  query.value = '';
  closeSearch();
  select(node.id);
  cards.querySelector('[aria-pressed="true"]')?.focus({preventScroll: true});
}

function search() {
  const terms = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return closeSearch();
  matches = [...nodes.values()].flatMap(node => {
    const title = heading(node).toLowerCase();
    const fields = [title, node.role, node.summary, node.location, node.source, node.id, node.aliases, labels[node.kind]].join(' ').toLowerCase();
    if (!terms.every(term => fields.includes(term))) return [];
    let score = terms.reduce((sum, term) => sum + (title.startsWith(term) ? 8 : title.includes(term) ? 4 : 1), 0);
    if (terms.join(' ') === node.seq) score += 40;
    if (node.kind === 'project' || node.kind === 'article') score += 2;
    return [{node, score}];
  }).sort((a, b) => b.score - a.score);
  results.replaceChildren(...matches.slice(0, 12).map(({node}) => {
    const el = button(heading(node), () => pickSearch(node), 'result');
    el.append(element('small', pathOf(node.id).slice(1, -1).map(n => n.title).join(' › ') || labels[node.kind]));
    return el;
  }));
  if (!matches.length) results.append(element('div', '没有找到匹配资料', 'result muted'));
  if (matches.length > 12) results.append(element('div', `共 ${matches.length} 项，可加关键词缩小范围`, 'result muted'));
  results.hidden = false;
  query.setAttribute('aria-expanded', 'true');
}

query.addEventListener('input', search);
query.addEventListener('focus', search);
query.addEventListener('keydown', event => {
  if (event.isComposing || results.hidden) return;
  if (event.key === 'Enter' && matches.length) {
    event.preventDefault();
    pickSearch(matches[0].node);
  }
  if (event.key === 'ArrowDown' && matches.length) {
    event.preventDefault();
    results.querySelector('button')?.focus();
  }
});
results.addEventListener('keydown', event => {
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
  event.preventDefault();
  const list = [...results.querySelectorAll('button')];
  const i = list.indexOf(document.activeElement);
  const target = i + (event.key === 'ArrowDown' ? 1 : -1);
  if (target < 0) query.focus();
  else list[Math.min(target, list.length - 1)]?.focus();
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.search')) closeSearch();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (!results.hidden) {
      query.focus();
      closeSearch();
    } else $('sidebar').classList.remove('open');
  }
  if (event.key === '/' && !event.target.closest('input, textarea, [contenteditable]')) {
    event.preventDefault();
    query.focus();
  }
});

viewport.addEventListener('wheel', event => {
  event.preventDefault();
  const rect = viewport.getBoundingClientRect();
  zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12, event.clientX - rect.left, event.clientY - rect.top);
}, {passive: false});
viewport.addEventListener('pointerdown', event => {
  if (event.button !== 0 || event.target.closest('button')) return;
  drag = {id: event.pointerId, x: event.clientX - view.x, y: event.clientY - view.y};
  viewport.setPointerCapture(event.pointerId);
  viewport.classList.add('dragging');
});
viewport.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  view.x = event.clientX - drag.x;
  view.y = event.clientY - drag.y;
  setTransform();
});
viewport.addEventListener('lostpointercapture', () => {
  drag = null;
  viewport.classList.remove('dragging');
});
$('smaller').onclick = () => zoom(1 / 1.18);
$('larger').onclick = () => zoom(1.18);
$('fit').onclick = fit;
$('show-detail').onclick = showPanel;
$('close-detail').onclick = () => $('sidebar').classList.remove('open');
document.querySelector('.brand').onclick = event => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !layout) return;
  event.preventDefault();
  select('root');
};
let settled = false;
new ResizeObserver(() => {
  if (!layout) return;
  if (layout.vertical !== (viewport.clientWidth < 640)) {
    renderMap(activeKey);
    // 首次布局（宽度从 0 变成真实值）要按全图铺开，不能只 reveal 当前节点——
    // 那会把整棵树顶到左上角，剩下大半张画布空着。
    if (!settled || expanded.size === 1) fit();
    else reveal(activeKey);
  } else drawLines();
  settled = true;
}).observe(viewport);

function idFromHash() {
  try {
    return decodeURIComponent(location.hash.slice(1)) || 'root';
  } catch {
    return 'root';
  }
}

window.addEventListener('hashchange', () => {
  if (nodes.size) select(nodes.has(idFromHash()) ? idFromHash() : 'root', {remember: false});
});

function paintRefresh() {
  for (const id of expanded) if (!nodes.has(id)) expanded.delete(id);
  for (const id of visibleCounts.keys()) if (!nodes.has(id)) visibleCounts.delete(id);
  renderMap(activeKey);
  if (layout.entries.has(activeKey)) {
    renderTrail();
    renderDetail(nodes.get(current));
  } else {
    select(nodes.has(current) ? current : 'root', {open: false, frame: false, manual: false});
  }
}

$('refresh').onclick = async () => {
  $('refresh').disabled = true;
  $('status').textContent = '正在刷新资料…';
  try {
    setIndex(await fetchJSON('/api/refresh', {method: 'POST'}));
    paintRefresh();
  } catch (error) {
    $('status').textContent = `刷新失败 · ${error.message}`;
  } finally {
    $('refresh').disabled = false;
  }
};

function configureMode() {
  document.body.classList.toggle('coding', codingMode);
  if (codingMode) {
    $('brand').href = `${projectPrefix}/`;
    query.placeholder = '搜索模块、需求或设计…';
    setFollow(following);
    $('follow').onclick = () => {
      setFollow(!following);
      if (following && index?.live.current) {
        select(index.live.current, {open: false, remember: false, manual: false});
      }
    };
    $('overview').onclick = () => {
      select('root');
      showPanel();
    };
    $('project-files').onclick = () => {
      const resources = [...nodes.values()].find(node => node.kind === 'resources');
      if (resources) {
        select(resources.id);
        showPanel();
      }
    };
    return;
  }
  const rootName = [...nodes.values()].find(node => node.kind === 'root')?.title ?? '资料';
  document.title = `${rootName} · 资料索引`;
  $('brand').href = '/library/';
  $('brand-icon').textContent = rootName.slice(0, 1);
  $('brand-title').textContent = rootName;
  $('brand-subtitle').textContent = '资料索引';
  $('mode-switch').href = '/';
  $('mode-switch').hidden = false;
  $('source-label').textContent = '本机索引';
  $('follow').hidden = true;
  $('overview').hidden = true;
  $('project-files').hidden = true;
  $('refresh').hidden = false;
}

async function readLive() {
  try {
    const data = await fetchJSON(`${projectPrefix}/api/coding`);
    const signature = JSON.stringify(data);
    if (signature === liveSignature) return;
    liveSignature = signature;
    const first = !index;
    const moved = data.live.current !== index?.live.current;
    setIndex(data);
    if (first) {
      if (index.live.demo && !location.hash) setFollow(false);
      const route = idFromHash();
      const target = following ? index.live.current : nodes.has(route) ? route : null;
      select(target ?? 'root', {open: false, remember: false, manual: false});
    } else if (following && moved && index.live.current) {
      select(index.live.current, {open: false, remember: false, manual: false});
    } else {
      paintRefresh();
    }
  } catch (error) {
    liveSignature = undefined;
    $('status').textContent = `同步失败 · ${error.message} · 正在重试`;
  } finally {
    setTimeout(readLive, 1200);
  }
}

configureMode();
if (codingMode) {
  await readLive();
} else {
  try {
    setIndex(await fetchJSON('/api/catalog'));
    const id = idFromHash();
    select(nodes.has(id) ? id : 'root', {remember: false, open: id !== 'root'});
  } catch (error) {
    $('status').textContent = `读取失败 · ${error.message}`;
    detail.append(element('p', '请检查本地服务是否在运行，然后刷新浏览器。'));
  }
}
