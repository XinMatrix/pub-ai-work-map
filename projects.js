const list = document.getElementById('project-list');
const count = document.getElementById('project-count');
const updated = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
});
let rendered;

function text(tag, content, className) {
  const node = document.createElement(tag);
  node.textContent = content;
  if (className) node.className = className;
  return node;
}

function render(project) {
  const row = document.createElement('li');
  const link = document.createElement(project.unavailable ? 'div' : 'a');
  link.className = 'project-link';
  if (!project.unavailable) link.href = project.href;
  const top = document.createElement('header');
  top.append(text('h2', project.title || project.slug));
  if (!project.unavailable) top.append(text('span', '↗', 'project-open'));
  const current = project.unavailable ? '地图暂不可读'
    : project.current ? `${project.state === 'doing' ? 'AI 定位' : '最近定位'} · ${project.current}` : '暂无报位';
  const bottom = document.createElement('footer');
  const date = new Date(project.updatedAt);
  if (!project.unavailable) {
    const stamp = Number.isFinite(date.valueOf()) ? ` · ${updated.format(date)}更新` : '';
    bottom.append(text('span', `${project.completed} 个完成节点${stamp}`));
  }
  link.append(top, text('code', project.href), text('p', current), bottom);
  row.append(link);
  return row;
}

async function refresh() {
  try {
    const response = await fetch('/api/projects');
    if (!response.ok) throw new Error('读取失败');
    const projects = await response.json();
    const signature = JSON.stringify(projects);
    if (signature !== rendered) {
      const active = document.activeElement.closest('.project-link');
      const focusedHref = active?.getAttribute('href');
      const rows = projects.map(render);
      list.replaceChildren(...rows);
      if (focusedHref) {
        [...list.querySelectorAll('a')].find(link => link.getAttribute('href') === focusedHref)?.focus();
      }
      rendered = signature;
    }
    count.textContent = projects.length ? `${projects.length} 个已接入项目` : '用 Codex 工作地图 skill 接入第一个项目，即可在这里打开。';
  } catch {
    count.textContent = '暂时无法读取已接入项目。';
  } finally {
    setTimeout(refresh, 3500);
  }
}

refresh();
