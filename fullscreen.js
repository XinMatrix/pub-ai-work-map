const button = document.getElementById('toggle-fullscreen');
const expandedClass = 'expanded-view';

function updateLabel() {
  const native = Boolean(document.fullscreenElement);
  const expanded = document.body.classList.contains(expandedClass);
  button.textContent = native ? '退出全屏' : expanded ? '退出扩展' : '全屏';
  button.title = native || expanded ? '按 Esc 退出' : '全屏查看';
}

async function toggleFullscreen() {
  button.disabled = true;
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    if (document.body.classList.contains(expandedClass)) {
      document.body.classList.remove(expandedClass);
      return;
    }
    if (document.fullscreenEnabled) {
      try {
        await document.documentElement.requestFullscreen();
        return;
      } catch {
        // A host may block native fullscreen for an embedded page.
      }
    }
    document.body.classList.add(expandedClass);
  } finally {
    button.disabled = false;
    updateLabel();
  }
}

button.addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', updateLabel);
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !document.body.classList.contains(expandedClass)) return;
  if (event.defaultPrevented || document.querySelector('#sidebar:not([hidden]), #card-preview:not([hidden])')) return;
  document.body.classList.remove(expandedClass);
  updateLabel();
  button.focus();
});
