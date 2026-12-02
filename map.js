const $ = id => document.getElementById(id);
const viewport = $('viewport');
const canvas = $('lines');
const cards = $('cards');
const query = $('query');
const results = $('results');
const detail = $('detail');
const sidebar = $('sidebar');
const cardPreview = $('card-preview');
const slider = $('playback-slider');
const codingMode = location.pathname !== '/library/';
const projectPrefix = /^\/p\/[^/]+(?=\/)/.exec(location.pathname)?.[0] ?? '';
const params = new URLSearchParams(location.search);
const hasTimeline = Boolean(projectPrefix);
const classifyMode = null; // 分类视图是按项目定制的，本包不带
let cutoff = params.get('asof') ?? '';
const dayMs = 86_400_000;
const dayEvents = new Map();
let firstDay;
let lastDay;
let playbackTimer;
let changes = new Set();
let changePaths = new Set();
const labels = {root:'总览', group:'分支', project:'项目', article:'文章', document:'文档',
  design:'设计', image:'图片', video:'视频', audio:'音频', page:'网页', archive:'压缩包',
  module:'模块', task:'任务', decision:'设计决策', requirement:'用户需求', repo:'参考链接',
  section:'项目信息', people:'人员目录', person:'人员资料', meeting:'会议', resources:'项目资料索引', history:'研发记录'};
const states = {todo:'待做', doing:'进行中', done:'完成', discarded:'已废弃'};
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
const number = new Intl.NumberFormat('zh-CN');
const mobile = matchMedia('(max-width: 840px)');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let nodes = new Map();
let children = new Map();
let totals = new Map();
let index;
let current = 'root';
let activeKey = 'root';
let previewKey;
let previewRequest;
let panelReturn;
let panelMode = 'node';
const expansionOverrides = new Map();
let revision = 0;
let view = {x: 0, y: 0, scale: 1};
let layout;
let branchMotion;
let drag;
let suppressCanvasClick = false;
let pendingCardClick;
const newNodes = new Set();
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
const cardKeyOf = id => nodes.get(id)?.cardParent ?? id;
const canvasChildren = id => kids(id).filter(node => !node.cardParent);
const rowsInCard = id => childrenInScope(id).filter(node => node.cardParent === id);
const relatedTo = id => {
  if (index?.classification || index?.organized) return [];
  const node = nodes.get(id);
  return node?.kind === 'person' ? [] : (node?.related ?? []).map(target => nodes.get(target))
    .filter(Boolean);
};
const hasBranches = id => canvasChildren(id).some(inTimeScope) || relatedTo(id).some(inTimeScope);
const api = (action, id) => `${projectPrefix}/api/${codingMode ? 'coding-' : ''}${action}?id=${encodeURIComponent(id)}`;
const heading = record => record.seq ? `${record.seq} · ${record.title}` : record.title;

function pathOf(id, original = false) {
  const list = [];
  for (let node = nodes.get(id); node; node = nodes.get(original ? node.originalParent ?? node.parent : node.parent)) {
    list.unshift(node);
  }
  return list;
}

const historical = () => hasTimeline && Boolean(cutoff);
const dayKey = day => new Date(day * dayMs).toISOString().slice(0, 10);

function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const day = Date.parse(`${value}T00:00:00Z`) / dayMs;
  return Number.isInteger(day) && dayKey(day) === value ? day : NaN;
}

const dated = node => Number.isInteger(parseDay(node.date));
const inTimeScope = node => !historical() || (node.organized
  ? kids(node.id).some(inTimeScope) : !dated(node) || node.date <= cutoff);
const isDiscarded = node => node.state === 'discarded'
  && (!historical() || (node.discardedOn && node.discardedOn <= cutoff));
const laneOf = node => pathOf(node.id)[1];
const isChanged = id => changes.has(id) || changePaths.has(id);

function mainlineFor(id) {
  const path = pathOf(id, true);
  const isCore = node => node.weight === 'core' && node.state !== 'discarded';
  return path.slice(0, -1).findLast(isCore) ?? path.find(isCore);
}

function indexPlayback() {
  if (!hasTimeline) return;
  dayEvents.clear();
  function addEvent(node, date, kind) {
    const day = parseDay(date);
    if (!Number.isInteger(day)) return;
    if (!dayEvents.has(day)) dayEvents.set(day, []);
    dayEvents.get(day).push({node, kind});
  }
  for (const node of nodes.values()) {
    addEvent(node, node.date, 'added');
    if (node.state === 'discarded') addEvent(node, node.discardedOn, 'discarded');
  }
  const days = [...dayEvents.keys()];
  firstDay = days.length ? Math.min(...days) : undefined;
  lastDay = days.length ? Math.max(...days) : undefined;
  $('playback').hidden = !days.length;
  document.querySelector('.workspace').classList.toggle('has-playback', Boolean(days.length));
  if (cutoff && !(parseDay(cutoff) >= firstDay && parseDay(cutoff) <= lastDay)) cutoff = '';
  if (!days.length) return;
  slider.min = firstDay;
  slider.max = lastDay + 1;
  $('record-days').replaceChildren(...days.map(day => new Option(dayKey(day), day)));
  $('playback-start').textContent = dayKey(firstDay);
  $('playback-end').textContent = '现在';
  updatePlayback();
}

function summarizeDay(events) {
  const retired = events.filter(event => event.kind === 'discarded').length;
  const added = events.length - retired;
  return [added && `${added} 条新记录`, retired && `${retired} 项已废弃`].filter(Boolean).join(' · ') || '没有新记录';
}

function updatePlayback() {
  if (!hasTimeline) return;
  const day = historical() ? parseDay(cutoff) : lastDay + 1;
  const events = dayEvents.get(day) ?? [];
  changes = new Set(events.map(({node}) => node.id));
  changePaths = new Set(events.flatMap(({node}) => pathOf(node.id).slice(0, -1).map(parent => parent.id)));
  slider.value = day;
  slider.setAttribute('aria-valuetext', cutoff || '现在');
  const stamp = $('playback-date');
  stamp.textContent = cutoff || '现在';
  $('playback-prev').disabled = day <= firstDay;
  $('playback-next').disabled = day > lastDay;
  $('playback-now').hidden = !historical();
  $('playback-diff').toggleAttribute('data-has-changes', events.length > 0);
  $('playback-diff').textContent = historical()
    ? `相比 ${dayKey(day - 1).slice(5).replace('-', '/')} · ${summarizeDay(events)}`
    : '实时地图';
}

function updatePlaybackUrl() {
  const url = new URL(location.href);
  url.searchParams.delete('view');
  if (cutoff) url.searchParams.set('asof', cutoff);
  else url.searchParams.delete('asof');
  history.replaceState(null, '', url);
}

function pausePlayback() {
  clearInterval(playbackTimer);
  playbackTimer = undefined;
  $('playback-toggle').textContent = '播放';
}

function showDay(day) {
  if (!Number.isInteger(day) || firstDay === undefined || day < firstDay || day > lastDay + 1) return;
  cutoff = day > lastDay ? '' : dayKey(day);
  if (cutoff) setFollow(false);
  closeSearch();
  updatePlaybackUrl();
  updatePlayback();
  renderStatus();
  renderLiveUpdates();
  renderDiscardedControl();
  closePanel(false);
  select('root', {open: false, frame: false, manual: false});
}

function togglePlayback() {
  if (playbackTimer) return pausePlayback();
  if (firstDay === undefined) return;
  if (!historical() || parseDay(cutoff) === lastDay) showDay(firstDay);
  if (parseDay(cutoff) >= lastDay) return;
  $('playback-toggle').textContent = '暂停';
  playbackTimer = setInterval(() => {
    const next = parseDay(cutoff) + 1;
    showDay(next);
    if (next >= lastDay) pausePlayback();
  }, 950);
}

function childrenInScope(id) {
  const direct = kids(id);
  if (!historical()) return direct;
  const eligible = direct.filter(inTimeScope);
  const changed = node => isChanged(node.id);
  return [...eligible.filter(changed), ...eligible.filter(node => !changed(node))];
}

const isExpanded = id => id === 'root' || (expansionOverrides.get(id) ?? codingMode);

function describe(record) {
  if (record.kind === 'person') return record.role || record.summary || '岗位待补充';
  if (record.summary) return record.summary;
  if (record.kind === 'group') {
    if (record.organized) return `${number.format(childrenInScope(record.id).length)} 项`;
    return `${number.format(totals.get(record.id) ?? kids(record.id).length)} 项资料`;
  }
  return record.status || labels[record.kind];
}

const isGap = node => node.state !== 'done' && node.state !== 'discarded' && (node.gap
  || (node.weight === 'core' && node.state === 'todo' && !node.summary && !kids(node.id).length && !node.described));
const unfinishedCore = node => node.weight === 'core' && node.state !== 'done' && node.state !== 'discarded';

function taskMeta(node) {
  if (isDiscarded(node)) return states.discarded;
  if (historical()) {
    if (node.id === 'root') return '';
    if (changes.has(node.id)) return node.state === 'done' ? '当天新增 · 完成记录' : '当天新增 · 记录';
    if (changePaths.has(node.id)) return '当天有变化';
    if (!dated(node)) return node.preview ? '' : '日期未注明';
    return node.state === 'done' ? '完成记录' : '';
  }
  return [node.id === index.live?.current ? 'AI 正在这里' : states[node.state], weights[node.weight],
    isGap(node) ? '待细化' : ''].filter(Boolean).join(' · ');
}

function setFollow(enabled) {
  following = enabled;
  $('follow').setAttribute('aria-pressed', String(enabled));
}

function renderLiveUpdates() {
  const notice = $('live-updates');
  notice.hidden = historical() || newNodes.size === 0;
  if (notice.hidden) return;
  const next = nodes.get(newNodes.values().next().value);
  const label = `新增 ${newNodes.size} 条记录 · ${heading(next)}`;
  $('live-updates-label').textContent = label;
  notice.title = label;
}

const discardedPlans = () => [...nodes.values()].filter(node => isDiscarded(node) && inTimeScope(node));

function renderDiscardedControl() {
  const control = $('discarded-plans');
  const count = discardedPlans().length;
  control.hidden = !count;
  if (count) control.textContent = `已废弃 · ${count}`;
}

function locateLiveUpdate() {
  const id = newNodes.values().next().value;
  if (!id || historical()) return;
  newNodes.delete(id);
  renderLiveUpdates();
  select(id, {preview: true});
}

function setIndex(data) {
  if (codingMode && index) {
    for (const node of data.nodes) {
      if (node.id !== 'root' && !node.preview && !nodes.has(node.id)) newNodes.add(node.id);
    }
  }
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
  if (codingMode) {
    if (projectPrefix) document.title = `${data.live.project} · AI 工作地图`;
    liveTrail = new Set(pathOf(data.live.current).map(node => node.id));
    $('project-files').hidden = !data.nodes.some(node => node.kind === 'resources');
    indexPlayback();
    for (const id of newNodes) if (!nodes.has(id)) newNodes.delete(id);
    renderLiveUpdates();
    renderDiscardedControl();
  }
  renderStatus();
}

function renderStatus() {
  const warning = index.warnings.length ? ` · ${index.warnings.length} 条来源提示` : '';
  const source = $('source-label');
  if (historical()) {
    $('status').textContent = `历史回放 · ${cutoff}${warning}`;
    source.textContent = '按已有日期记录';
  } else if (codingMode) {
    const trail = pathOf(index.live.current);
    const position = trail.length ? trail.slice(trail.length > 1 ? 1 : 0).map(heading).join(' › ') : '等待 AI 报位';
    $('status').textContent = `${index.live.demo ? '示例 · ' : ''}AI 位置 ${position}${warning}`;
    source.textContent = '本机实时同步';
  } else {
    $('status').textContent = `${number.format(totals.get('root'))} 项资料 · ${index.sources.length} 个来源${warning}`;
  }
}

function setTransform() {
  $('world').style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  $('scale').textContent = `${Math.round(view.scale * 100)}%`;
  drawLines();
  positionPreview();
}

function boundsOf(entries) {
  const bounds = {left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity};
  for (const {x, y, width, height} of entries) {
    bounds.left = Math.min(bounds.left, x - width / 2);
    bounds.right = Math.max(bounds.right, x + width / 2);
    bounds.top = Math.min(bounds.top, y - height / 2);
    bounds.bottom = Math.max(bounds.bottom, y + height / 2);
  }
  return bounds;
}

function fit(bounds = layout?.bounds) {
  if (!bounds) return;
  const pad = mobile.matches ? 14 : 30;
  const width = viewport.clientWidth;
  const height = Math.max(1, viewport.clientHeight - 45);
  const {left, right, top, bottom} = bounds;
  view.scale = Math.max(.01, Math.min(1.13, (width - 2 * pad) / (right - left),
    (height - 2 * pad) / (bottom - top)));
  view.x = width / 2 - (left + right) * view.scale / 2;
  view.y = height / 2 - (top + bottom) * view.scale / 2;
  setTransform();
}

function fitOverview() {
  const entries = [...layout.entries.values()];
  const changed = entries.filter(entry => isChanged(entry.key));
  const main = entries.filter(entry => !entry.parent || entry.parent.key === 'root');
  fit(boundsOf(changed.length ? changed : main));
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
    const crumb = button(heading(node), () => select(node.id, {preview: sidebar.hidden}));
    if (node.id === current) crumb.setAttribute('aria-current', 'location');
    nav.append(crumb);
  }
}

function packColumn(column) {
  let nextY = -Infinity;
  for (const entry of column) {
    entry.y = Math.max(entry.desiredY, nextY);
    nextY = entry.y + 101;
  }
  const last = column.at(-1);
  if (!last) return;
  const shift = (last.y - last.desiredY) / 2;
  for (const entry of column) entry.y -= shift;
}

function collectLayout(vertical) {
  const root = {key: 'root', node: nodes.get('root'), color: palette[0],
    x: 0, y: 0, depth: 0, width: 208, height: 92};
  const entries = new Map([[root.key, root]]);
  function branch(key, node, parent, fields = {}) {
    return {key, node, parent, side: parent.side, color: parent.color, depth: parent.depth + 1,
      width: 214, height: 81, ...fields};
  }

  const main = canvasChildren('root');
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
      if (entry.alias || !isExpanded(entry.key)) continue;
      const direct = canvasChildren(entry.key);
      const related = relatedTo(entry.key);
      const sub = direct.map(node => branch(node.id, node, entry));
      for (const node of related) {
        sub.push(branch(`related:${JSON.stringify([entry.key, node.id])}`, node, entry, {alias: true}));
      }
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
      packColumn(column);
      return column;
    });
  }
  // Reserve the same positions on every day, then hide records after the date being viewed.
  if (historical()) {
    for (const [key, entry] of entries) {
      if (entry.parent && (!entries.has(entry.parent.key) || !inTimeScope(entry.node))) entries.delete(key);
    }
  }
  return {entries, bounds: boundsOf(entries.values()), vertical};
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
  const entries = branchMotion ? [...layout.entries.values(), ...branchMotion.exiting] : layout.entries.values();
  const positions = branchMotion?.positions;
  for (const entry of entries) {
    const {parent, side} = entry;
    if (!parent) continue;
    const {x, y, opacity = 1} = positions?.get(entry.key) ?? entry;
    const origin = positions?.get(parent.key) ?? layout.entries.get(parent.key) ?? parent;
    ctx.globalAlpha = Math.min(opacity, origin.opacity ?? 1);
    const end = x - side * entry.width / 2;
    const onTrail = !historical() && !entry.alias && liveTrail.has(entry.key);
    const changed = !entry.alias && isChanged(entry.key);
    ctx.strokeStyle = isDiscarded(entry.node) ? '#a5adb0' : changed ? '#13837b' : onTrail ? '#bc8c33' : entry.color[1];
    ctx.lineWidth = changed || onTrail ? 3 : 2;
    ctx.setLineDash(entry.alias ? [5, 4] : []);
    ctx.beginPath();
    if (layout.vertical && parent.key === 'root') {
      const start = origin.x + side * 4;
      ctx.moveTo(start, origin.y + parent.height / 2);
      ctx.lineTo(start, y - 4);
      ctx.quadraticCurveTo(start, y, end, y);
    } else {
      const start = origin.x + side * parent.width / 2;
      const mid = (start + end) / 2;
      ctx.moveTo(start, origin.y);
      ctx.bezierCurveTo(mid, origin.y, mid, y, end, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function cancelCardClick() {
  if (!pendingCardClick) return;
  clearTimeout(pendingCardClick.timer);
  pendingCardClick = undefined;
}

function clickCard(event, entry) {
  const {node, key} = entry;
  const rapidRepeat = event.detail > 0 && pendingCardClick?.key === key;
  cancelCardClick();
  if (rapidRepeat) {
    select(node.id, {key, open: true, expand: false});
    return;
  }
  const previewCard = () => {
    if (previewKey === key) closePreview();
    else select(node.id, {key, preview: true});
  };
  if (event.detail === 0) return previewCard();

  // Wait briefly so a double-click can open details without first changing the branch.
  const timer = setTimeout(() => {
    pendingCardClick = undefined;
    if (!cardByKey(key)) return;
    if (key !== 'root' && !entry.alias && hasBranches(node.id)) select(node.id, {key, toggle: true});
    else previewCard();
  }, 300);
  pendingCardClick = {key, timer};
}

function renderCard(entry) {
  const {node, key, x, y, width, height, color} = entry;
  const variant = key === 'root' ? 'center' : '';
  const el = button('', event => clickCard(event, entry), `card ${variant}`);
  el.dataset.key = key;
  el.style.left = `${x - width / 2}px`;
  el.style.top = `${y - height / 2}px`;
  el.style.setProperty('--tint', color[0]);
  el.style.setProperty('--edge', color[1]);
  el.style.setProperty('--ink', color[2]);
  el.title = heading(node);
  el.setAttribute('aria-pressed', String(key === activeKey));
  el.setAttribute('aria-haspopup', 'dialog');
  el.setAttribute('aria-controls', 'card-preview');
  el.setAttribute('aria-expanded', String(previewKey === key));
  const rows = entry.alias ? [] : rowsInCard(node.id);
  const liveId = index.live?.current;
  const liveRow = !historical() && rows.find(row => row.id === liveId);
  const rowsChanged = rows.some(row => changes.has(row.id));
  if (isDiscarded(node)) el.dataset.discarded = '';
  if (!historical() && liveTrail.has(key)) el.dataset.live = key === cardKeyOf(liveId) ? 'current' : 'path';
  if (changes.has(key)) el.dataset.dayChange = 'new';
  else if (rowsChanged) el.dataset.dayChange = 'records';
  else if (key !== 'root' && changePaths.has(key)) el.dataset.dayChange = 'branch';
  if (codingMode && !historical() && isGap(node)) el.dataset.gap = '';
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
  const meta = liveRow ? `AI 正在这里 · ${heading(liveRow)}` : codingMode ? taskMeta(node) : '';
  const subtitle = rows.length ? `${number.format(rows.length)} 条记录` :
    entry.alias && node.kind !== 'person' ? `关联 · ${labels[node.kind]}` : describe(node);
  text.append(element('small', meta || subtitle, meta ? 'task-meta' : ''));
  if (rows.length && meta) text.append(element('small', subtitle, 'card-record-count'));
  el.append(symbol, text);
  if (!historical() && !entry.alias && (newNodes.has(node.id) || rows.some(row => newNodes.has(row.id)))) {
    el.append(element('span', '新增', 'card-new-label'));
  }
  if (key !== 'root' && !entry.alias && hasBranches(node.id)) {
    const open = isExpanded(node.id);
    el.classList.add('has-expander');
    const expander = button(open ? '−' : '+', () => select(node.id, {key, toggle: true}), 'expander');
    expander.dataset.key = `expander:${key}`;
    expander.setAttribute('aria-label', `${open ? '收起' : '展开'}「${heading(node)}」的分支`);
    expander.setAttribute('aria-expanded', String(open));
    expander.title = open ? '收起分支' : '展开分支';
    expander.style.left = `${x + width / 2 - 1}px`;
    expander.style.top = `${y - height / 2 + 1}px`;
    expander.style.height = `${height - 2}px`;
    expander.style.setProperty('--edge', color[1]);
    expander.style.setProperty('--ink', color[2]);
    const fragment = document.createDocumentFragment();
    fragment.append(el, expander);
    return fragment;
  }
  return el;
}

function stopBranchMotion() {
  if (!branchMotion) return;
  cancelAnimationFrame(branchMotion.frame);
  branchMotion.exitLayer?.remove();
  for (const {controls} of branchMotion.tracks) {
    for (const el of controls) {
      el.style.removeProperty('translate');
      el.style.removeProperty('opacity');
    }
  }
  branchMotion = undefined;
}

function branchSequence(entries, duration, gap) {
  const levels = new Map();
  for (const entry of entries) {
    if (!levels.has(entry.depth)) levels.set(entry.depth, []);
    levels.get(entry.depth).push(entry);
  }
  let start = 0;
  return [...levels.values()].flatMap(level => {
    const step = Math.min(42, 115 / Math.max(1, level.length - 1));
    const items = level.map((entry, i) => ({entry, duration, delay: start + i * step}));
    start += duration + (level.length - 1) * step + gap;
    return items;
  });
}

function animateBranch(before, oldControls) {
  const added = [...layout.entries.values()].filter(entry => !before.has(entry.key));
  const exiting = [...before.values()].filter(entry => !layout.entries.has(entry.key)).reverse();
  if (!added.length && !exiting.length) return;

  const newControls = new Map(Array.from(cards.children, el => [el.dataset.key, el]));
  const tracks = [];
  const controlsOf = (controls, key) => [controls.get(key), controls.get(`expander:${key}`)].filter(Boolean);
  const nearParent = entry => ({x: entry.x - entry.side * 56,
    y: entry.y + Math.max(-38, Math.min(38, (entry.parent.y - entry.y) * .18)), opacity: 0});
  for (const phase of branchSequence(added, 320, 40)) {
    const {entry} = phase;
    tracks.push({...phase, from: nearParent(entry), to: entry,
      controls: controlsOf(newControls, entry.key)});
  }
  let exitLayer;
  let settleDelay = 0;
  if (exiting.length) {
    exitLayer = element('div', null, 'branch-exits');
    exitLayer.inert = true;
    exitLayer.setAttribute('aria-hidden', 'true');
    for (const phase of branchSequence(exiting, 410, 65)) {
      const {entry} = phase;
      const controls = controlsOf(oldControls, entry.key);
      exitLayer.append(...controls);
      tracks.push({...phase, from: entry, to: nearParent(entry), controls});
      settleDelay = phase.delay + phase.duration;
    }
    $('world').append(exitLayer);
  }
  for (const entry of layout.entries.values()) {
    const from = before.get(entry.key);
    if (from && (from.x !== entry.x || from.y !== entry.y)) {
      tracks.push({entry, from, to: entry, duration: 260, delay: settleDelay, controls: controlsOf(newControls, entry.key)});
    }
  }

  const motion = {tracks, exiting, exitLayer, positions: new Map(), frame: 0};
  branchMotion = motion;
  const start = performance.now();
  const end = Math.max(...tracks.map(track => track.delay + track.duration));
  function tick(now) {
    const elapsed = now - start;
    if (elapsed >= end || reduceMotion.matches) {
      stopBranchMotion();
      drawLines();
      return;
    }
    for (const {entry, from, to, duration, delay, controls} of tracks) {
      const progress = Math.max(0, Math.min(1, (elapsed - delay) / duration));
      const eased = progress * progress * (3 - 2 * progress);
      const x = from.x + (to.x - from.x) * eased;
      const y = from.y + (to.y - from.y) * eased;
      const opacity = (from.opacity ?? 1) + ((to.opacity ?? 1) - (from.opacity ?? 1)) * eased;
      const position = motion.positions.get(entry.key);
      if (position && position.x === x && position.y === y && position.opacity === opacity) continue;
      motion.positions.set(entry.key, {x, y, opacity});
      for (const el of controls) {
        el.style.translate = `${x - entry.x}px ${y - entry.y}px`;
        el.style.opacity = opacity;
      }
    }
    drawLines();
    motion.frame = requestAnimationFrame(tick);
  }
  tick(start);
}

function renderMap(anchorKey, animateToggle = false) {
  stopBranchMotion();
  const before = animateToggle && !reduceMotion.matches ? layout?.entries : null;
  const oldControls = before && new Map(Array.from(cards.children, el => [el.dataset.key, el]));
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
  if (before) animateBranch(before, oldControls);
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

function cardByKey(key) {
  return cards.querySelector(`.card[data-key="${CSS.escape(key)}"]`);
}

function closePreview(restoreFocus = true) {
  if (previewKey === undefined) return;
  const anchor = cardByKey(previewKey);
  previewKey = undefined;
  previewRequest = undefined;
  cardPreview.hidden = true;
  anchor?.setAttribute('aria-expanded', 'false');
  if (restoreFocus) anchor?.focus({preventScroll: true});
}

function positionPreview() {
  if (previewKey === undefined) return;
  const anchor = cardByKey(previewKey)?.getBoundingClientRect();
  const frame = viewport.getBoundingClientRect();
  if (!anchor || anchor.right <= frame.left || anchor.left >= frame.right ||
    anchor.bottom <= frame.top || anchor.top >= frame.bottom) {
    closePreview(false);
    return;
  }
  const gap = 10;
  const {offsetWidth: width, offsetHeight: height} = cardPreview;
  const left = anchor.left - frame.left;
  const right = anchor.right - frame.left;
  const top = anchor.top - frame.top;
  const bottom = anchor.bottom - frame.top;
  let x = left;
  let y = bottom + gap;
  if (frame.width - right >= width + 2 * gap) {
    x = right + gap;
    y = top;
  } else if (left >= width + 2 * gap) {
    x = left - width - gap;
    y = top;
  } else if (frame.height - bottom < height + gap && top >= height + gap) {
    y = top - height - gap;
  }
  cardPreview.style.left = `${Math.max(gap, Math.min(x, frame.width - width - gap))}px`;
  cardPreview.style.top = `${Math.max(gap, Math.min(y, frame.height - height - gap))}px`;
}

function previewText(id, value) {
  const field = $(id);
  field.textContent = value || '';
  field.hidden = !value;
}

const recordContext = node => [node.date, taskMeta(node) || labels[node.kind]].filter(Boolean).join(' · ');

function renderPreviewRows(id) {
  const list = $('card-preview-records');
  const rows = rowsInCard(id);
  list.replaceChildren();
  list.hidden = !rows.length;
  if (!rows.length) return;
  list.append(element('p', `${number.format(rows.length)} 条记录`, 'preview-record-count'));
  const liveId = historical() ? null : index.live?.current;
  const liveRow = rows.find(node => node.id === liveId);
  const sample = liveRow ? [liveRow, ...rows.filter(node => node !== liveRow)] : rows;
  for (const row of sample.slice(0, 3)) {
    const entry = button(heading(row), () => select(row.id, {open: true, frame: false}), 'preview-record');
    entry.append(element('small', recordContext(row)));
    list.append(entry);
  }
}

function showPreview(record, key, focus = true) {
  const anchor = cardByKey(key);
  if (!anchor) return;
  previewKey = key;
  $('card-preview-title').textContent = heading(record);
  const meta = [labels[record.kind], record.date, record.extension?.toUpperCase(),
    codingMode ? taskMeta(record) : record.status]
    .filter(Boolean).join(' · ');
  const summary = String(record.summary || record.role || '').trim();
  const parents = pathOf(record.id).slice(1, -1).map(heading);
  $('card-preview-path').title = parents.join(' › ');
  previewText('card-preview-meta', meta);
  previewText('card-preview-path', parents.length ? `所属分支 · ${parents.at(-1)}` : '');
  previewText('card-preview-summary', summary);
  renderPreviewRows(record.id);
  anchor.setAttribute('aria-expanded', 'true');
  cardPreview.hidden = false;
  positionPreview();
  if (cardPreview.hidden) return;
  if (focus) $('preview-detail').focus({preventScroll: true});
  if (summary || record.preview || record.kind === 'root') return;

  const request = fetchJSON(api('detail', record.id));
  previewRequest = request;
  request.then(data => {
    if (previewRequest !== request) return;
    const text = data.note || data.completion?.output || data.description || data.responsibilities?.[0];
    const excerpt = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
    previewText('card-preview-summary', excerpt.length > 160 ? excerpt.slice(0, 159) + '…' : excerpt);
    positionPreview();
  }, () => {
    if (previewRequest === request) previewRequest = undefined;
  });
}

function renderPanel(request) {
  if (panelMode === 'node') return renderDetail(nodes.get(current), request);
  revision++;
  const plans = discardedPlans();
  $('panel-label').textContent = '历史方案';
  detail.replaceChildren(element('h1', `已废弃 · ${plans.length}`));
  for (const node of plans) {
    const locate = button(heading(node), () => select(node.id, {preview: true}), 'item');
    const parent = pathOf(node.id).at(-2);
    const context = [node.discardedOn, parent?.title].filter(Boolean).join(' · ');
    if (context) locate.append(element('small', context));
    detail.append(locate);
  }
  detail.scrollTop = 0;
}

function showPanel(mode = 'node') {
  const record = nodes.get(current);
  if (!record) return;
  const request = previewRequest;
  panelMode = mode;
  if (sidebar.hidden) {
    panelReturn = previewKey === undefined ? document.activeElement : cardByKey(previewKey);
    closePreview(false);
    sidebar.hidden = false;
    $('close-detail').focus({preventScroll: true});
  }
  renderPanel(request);
}

function closePanel(restoreFocus = true) {
  if (sidebar.hidden) return;
  revision++;
  sidebar.hidden = true;
  if (restoreFocus) (panelReturn?.isConnected ? panelReturn : cardByKey(activeKey))?.focus({preventScroll: true});
  panelReturn = undefined;
}

function select(id, {remember = true, open = false, preview = false, key = cardKeyOf(id), toggle = false, expand = true,
  frame = true, manual = true} = {}) {
  const record = nodes.get(id);
  if (!record || !inTimeScope(record)) return;
  cancelCardClick();
  closePreview(false);
  if (preview || toggle) closePanel(false);
  if (codingMode && manual) {
    setFollow(false);
    if (playbackTimer) pausePlayback();
  }
  current = id;
  activeKey = key;
  let opened = false;
  if (key === cardKeyOf(id)) {
    for (const step of pathOf(id).slice(1)) {
      if (!isExpanded(step.parent)) expansionOverrides.set(step.parent, true);
    }
    if ((toggle || expand) && id !== 'root' && hasBranches(id)) {
      const wasOpen = isExpanded(id);
      const openBranch = !toggle || !wasOpen;
      opened = openBranch && !wasOpen;
      if (openBranch === codingMode) expansionOverrides.delete(id);
      else expansionOverrides.set(id, openBranch);
    }
  }
  if (remember) {
    const hash = id === 'root' ? location.pathname + location.search : `#${encodeURIComponent(id)}`;
    if (id === 'root' ? location.hash : location.hash !== hash) history.replaceState(null, '', hash);
  }
  renderTrail();
  const first = !layout;
  renderMap(key, toggle);
  if (first) fitOverview();
  if (frame && (!first || id !== 'root')) reveal(key, opened);
  if (open || !sidebar.hidden) showPanel();
  if (preview) showPreview(record, key);
}

function centerCard(key) {
  const entry = layout?.entries.get(key);
  if (!entry) return;
  const scale = Math.max(.8, view.scale);
  view = {x: viewport.clientWidth / 2 - entry.x * scale, y: viewport.clientHeight / 2 - entry.y * scale, scale};
  setTransform();
}

function focusLiveNode() {
  const id = index?.live.current;
  if (!nodes.has(id)) return;
  closePanel(false);
  select(id, {remember: false, expand: false, frame: false, manual: false});
  centerCard(cardKeyOf(id));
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
    if (historical()) {
      const today = dayEvents.get(parseDay(cutoff)) ?? [];
      const history = [...nodes.values()].filter(node => dated(node) && inTimeScope(node))
        .sort((a, b) => b.date.localeCompare(a.date));
      detail.append(element('p', `截至 ${cutoff} · ${history.length} 条有日期的记录`, 'muted'),
        element('h2', `相比前一天 · ${summarizeDay(today)}`));
      if (today.length) detail.append(...Array.from(new Set(today.map(({node}) => node)), node => item(node, taskMeta(node))));
      else if (history.length) detail.append(element('h2', '最近已有的记录'),
        ...history.slice(0, 5).map(node => item(node, node.date)));
      return;
    }
    if (index.classification) detail.append(element('p', index.classification.description, 'muted'));
    const values = [...nodes.values()];
    const core = values.filter(unfinishedCore);
    const gaps = values.filter(isGap);
    const live = nodes.get(index.live.current);
    if (live) {
      const target = (hasTimeline ? mainlineFor(live.id) : pathOf(live.id).reverse().find(unfinishedCore)) ?? core[0];
      detail.append(element('h2', 'AI 当前位置'), item(live, pathOf(live.id, hasTimeline).slice(1, -1).map(heading).join(' › ')));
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
  detail.append(element('p', '从项目进入资料，顺着关联查看原稿、配图和文章。也可以直接搜索文件名。', 'muted'));
  const stats = element('div', null, 'stats');
  const values = [...nodes.values()];
  for (const [label, count] of [
    ['项目', values.filter(n => n.kind === 'project').length],
    ['文章与草稿', values.filter(n => n.kind === 'article').length],
    ['本地文件', values.filter(n => n.extension).length],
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
  const evidence = (record.evidence ?? []).map(id => nodes.get(id)).filter(node => node && inTimeScope(node));
  if (evidence.length) {
    block.append(element('h2', '完成依据'), ...evidence.map(node => item(node)));
  }
  detail.append(block);
  if (data.note) detail.append(collapsible('原节点记录', [element('p', data.note)]));
  return new Set(evidence.map(node => node.id));
}

function renderTimeConnections(record) {
  if (!hasTimeline || record.preview) return;
  const parents = pathOf(record.id, true).slice(1, -1).filter(inTimeScope);
  if (parents.length) {
    const parent = parents.at(-1);
    detail.append(element('h2', '项目里的位置'), item(parent, parents.slice(0, -1).map(heading).join(' › ')));
  }
  if (!dated(record)) return;
  const lane = laneOf(record);
  const events = [...nodes.values()].filter(node => dated(node) && inTimeScope(node) && laneOf(node) === lane)
    .sort((a, b) => a.date.localeCompare(b.date));
  const previous = events.findLast(node => node.date < record.date);
  const next = events.find(node => node.date > record.date);
  if (!previous && !next) return;
  detail.append(element('h2', '同分类的前后记录'));
  if (previous) detail.append(item(previous, `较早 · ${previous.date}`));
  if (next) detail.append(item(next, `较晚 · ${next.date}`));
}

async function renderDetail(record, previewData) {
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
  const archived = isDiscarded(record);
  const progress = archived ? states.discarded
    : historical() ? (dated(record) && record.state === 'done' ? '完成记录' : '') : states[record.state];
  const tags = [record.status, record.date, record.extension?.toUpperCase(),
    progress, archived && record.discardedOn && `废弃于 ${record.discardedOn}`,
    !archived && weights[record.weight], codingMode && !historical() && isGap(record) && '待细化'].filter(Boolean);
  if (tags.length) {
    const meta = element('div', null, 'meta');
    meta.append(...tags.map(tag => element('span', tag)));
    detail.append(meta);
  }
  if (record.href) {
    detail.append(link(codingMode ? '打开链接 ↗' : '查看官网原文 ↗', record.href, 'primary'));
    if (codingMode) detail.append(element('code', record.href, 'location'));
  }
  if (historical() && !dated(record) && !record.preview) {
    detail.append(element('p', '日期未注明 · 参照资料', 'muted'));
  }
  const live = codingMode && !historical() && nodes.get(index.live.current);
  const target = live && (hasTimeline ? mainlineFor(live.id) : pathOf(live.id).reverse().find(unfinishedCore));
  if (live && record.id === live.id && target && target.id !== live.id) {
    detail.append(button('定位到上级主线', () => select(target.id), 'secondary'));
  }
  if (codingMode && !historical() && (unfinishedCore(record) || (hasTimeline && target?.id === record.id))) {
    detail.append(button('复制指令给 AI', async event => {
      const control = event.currentTarget;
      const trail = pathOf(record.id, hasTimeline).map(heading).join(' › ');
      try {
        await navigator.clipboard.writeText(`先暂停当前细节，回到「${trail}」。先在工作地图报位，然后继续完成这条主线。`);
        control.textContent = '指令已复制';
      } catch {
        control.textContent = '请复制上方路径';
      }
    }, 'primary'));
  }
  if (hasTimeline && target?.id === record.id) {
    const pending = [...nodes.values()].filter(node => unfinishedCore(node) && node.id !== record.id
      && pathOf(node.id, true).includes(record));
    if (pending.length) detail.append(element('h2', '这条主线下的待办'), ...pending.map(node => item(node, taskMeta(node))));
  }
  const rows = rowsInCard(record.id);
  if (rows.length) {
    detail.append(element('h2', `记录 · ${number.format(rows.length)}`),
      ...rows.map(node => item(node, recordContext(node))));
  }
  const sub = childrenInScope(record.id).filter(node => !node.cardParent);
  if (sub.length) {
    detail.append(element('h2', `${record.kind === 'people' ? '参与人员' : '分支'} · ${sub.length}`),
      ...sub.map(node => item(node)));
  } else if (record.kind === 'group' && !rows.length) {
    detail.append(element('p', '这里暂时没有已索引的文件。', 'muted'));
  } else if (record.kind === 'people') {
    detail.append(element('p', '暂未添加人员。', 'muted'));
  }
  let actions;
  if (record.extension) actions = preview(record, detail);
  if (record.preview) return;
  const loading = element('p', '正在读取详情…', 'muted');
  detail.append(loading);
  try {
    const data = await (previewData ?? fetchJSON(api('detail', record.id)));
    if (version !== revision) return;
    loading.remove();
    let proof = new Set();
    if (record.kind === 'person') renderPerson(data);
    else if (codingMode && (record.state === 'done' || (record.state === 'discarded' && data.completion))) {
      proof = renderCompletion(data);
    }
    else if (data.note) detail.append(element('p', data.note));
    renderTimeConnections(record);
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
    const related = data.related.filter(id => !proof.has(id) && nodes.has(id) && inTimeScope(nodes.get(id)));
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
  select(node.id, {preview: true});
}

function search() {
  const terms = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return closeSearch();
  matches = [...nodes.values()].flatMap(node => {
    if (!inTimeScope(node)) return [];
    const title = heading(node).toLowerCase();
    const archivedLabel = isDiscarded(node) ? states.discarded : '';
    const fields = [title, node.role, node.summary, node.location, node.source, node.id, node.aliases, labels[node.kind], archivedLabel]
      .join(' ').toLowerCase();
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
  if (!event.target.closest('.card')) cancelCardClick();
  if (!cardPreview.contains(event.target) && !event.target.closest('.card')) closePreview(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    cancelCardClick();
    if (!results.hidden) {
      query.focus();
      closeSearch();
    } else if (!cardPreview.hidden) closePreview();
    else if (!sidebar.hidden) closePanel();
    else return;
    event.preventDefault();
    return;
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
  if (event.button !== 0 || !event.isPrimary || drag) return;
  suppressCanvasClick = false;
  drag = {id: event.pointerId, startX: event.clientX, startY: event.clientY, x: view.x, y: view.y, moved: false};
});
window.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  const dx = event.clientX - drag.startX;
  const dy = event.clientY - drag.startY;
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    suppressCanvasClick = true;
    cancelCardClick();
    closePreview(false);
    if (playbackTimer) pausePlayback();
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add('dragging');
  }
  view.x = drag.x + dx;
  view.y = drag.y + dy;
  setTransform();
});

function endPan(event) {
  if (drag?.id !== event.pointerId) return;
  drag = null;
  viewport.classList.remove('dragging');
}

window.addEventListener('pointerup', endPan);
window.addEventListener('pointercancel', endPan);
viewport.addEventListener('lostpointercapture', event => {
  if (event.target === viewport) endPan(event);
});
viewport.addEventListener('dragstart', event => event.preventDefault());
viewport.addEventListener('click', event => {
  if (!suppressCanvasClick || event.detail === 0) return;
  suppressCanvasClick = false;
  event.preventDefault();
  event.stopPropagation();
}, true);
$('smaller').onclick = () => zoom(1 / 1.18);
$('larger').onclick = () => zoom(1.18);
$('fit').onclick = () => fit();
$('locate-live-update').onclick = locateLiveUpdate;
$('preview-detail').onclick = () => showPanel();
$('discarded-plans').onclick = () => showPanel('discarded');
$('close-detail').onclick = () => closePanel();
document.querySelector('.brand').onclick = event => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !index) return;
  event.preventDefault();
  closePanel(false);
  select('root');
};
let viewportWidth = viewport.clientWidth;
let viewportHeight = viewport.clientHeight;
new ResizeObserver(() => {
  const width = viewport.clientWidth;
  const height = viewport.clientHeight;
  const deltaX = (width - viewportWidth) / 2;
  const deltaY = (height - viewportHeight) / 2;
  viewportWidth = width;
  viewportHeight = height;
  if (!layout) return;
  view.x += deltaX;
  view.y += deltaY;
  if (layout.vertical !== (width < 640)) {
    renderMap(activeKey);
    if (following && current === index.live?.current) centerCard(activeKey);
    else if (current === 'root') fitOverview();
    else reveal(activeKey);
  } else setTransform();
}).observe(viewport);

function idFromHash() {
  try {
    return decodeURIComponent(location.hash.slice(1)) || 'root';
  } catch {
    return 'root';
  }
}

window.addEventListener('hashchange', () => {
  const record = nodes.get(idFromHash());
  if (nodes.size) {
    const id = record && inTimeScope(record) ? record.id : 'root';
    select(id, {remember: false, preview: id !== 'root'});
  }
});

function paintRefresh() {
  for (const id of expansionOverrides.keys()) if (!nodes.has(id)) expansionOverrides.delete(id);
  const wasPreviewing = previewKey !== undefined;
  const record = nodes.get(current);
  const key = cardKeyOf(current);
  const moved = !activeKey.startsWith('related:') && activeKey !== key;
  if (moved && following && current === index.live?.current) return focusLiveNode();
  renderMap(activeKey);
  if (!moved && record && inTimeScope(record) && layout.entries.has(activeKey)) {
    renderTrail();
    if (!sidebar.hidden) renderPanel();
    else if (wasPreviewing && previewKey !== undefined) showPreview(record, activeKey, false);
  } else {
    const id = record && inTimeScope(record) ? current : 'root';
    select(id, {preview: wasPreviewing && id !== 'root', frame: moved, manual: false});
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
    if (hasTimeline) {
      const pickDay = day => {
        pausePlayback();
        showDay(day);
      };
      slider.oninput = () => pickDay(slider.valueAsNumber);
      $('playback-toggle').onclick = togglePlayback;
      $('playback-prev').onclick = () => pickDay(slider.valueAsNumber - 1);
      $('playback-next').onclick = () => pickDay(slider.valueAsNumber + 1);
      $('playback-now').onclick = () => pickDay(lastDay + 1);
    }
    query.placeholder = '搜索模块、需求或设计…';
    setFollow(following);
    $('follow').onclick = () => {
      if (historical()) {
        pausePlayback();
        showDay(lastDay + 1);
      }
      setFollow(!following);
      if (following) focusLiveNode();
    };
    $('overview').onclick = () => select('root', {open: true});
    $('project-files').onclick = () => {
      const resources = [...nodes.values()].find(node => node.kind === 'resources');
      if (resources) select(resources.id, {open: true});
    };
    return;
  }
  document.title = '资料导图';
  $('brand').href = '/library/';
  $('brand-icon').textContent = '资';
  $('brand-title').textContent = '资料';
  $('brand-subtitle').textContent = '索引';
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
    const query = classifyMode ? `?classify=${encodeURIComponent(classifyMode)}` : '';
    const data = await fetchJSON(`${projectPrefix}/api/coding${query}`);
    if (branchMotion) return;
    const signature = JSON.stringify(data);
    if (signature === liveSignature) return;
    liveSignature = signature;
    const first = !index;
    const moved = data.live.current !== index?.live.current;
    setIndex(data);
    if (first) {
      if (historical() || ((index.live.demo || hasTimeline) && !location.hash)) setFollow(false);
      const route = nodes.get(idFromHash());
      const target = route && inTimeScope(route) ? route.id : 'root';
      if (following && nodes.has(index.live.current)) focusLiveNode();
      else select(target, {preview: target !== 'root', remember: false, manual: false});
    } else if (following && moved && index.live.current) {
      focusLiveNode();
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
    const target = nodes.has(id) ? id : 'root';
    select(target, {remember: false, preview: target !== 'root'});
  } catch (error) {
    $('status').textContent = `读取失败 · ${error.message}`;
    detail.append(element('p', '请检查本地服务是否在运行，然后刷新浏览器。'));
  }
}
