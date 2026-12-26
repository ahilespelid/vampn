// @ts-nocheck
import './fetch';
import {Component, useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import App from '../../../mobile/App';
import {call, tell} from './host';

const files = import.meta.glob('../../../mobile/android/app/src/main/assets/fonts/{Cormorant,IBMPlex,Doto}*.ttf', {eager: true, query: '?inline', import: 'default'});
const css = Object.entries(files).map(([file, url]) => `@font-face{font-family:"${file.split('/').pop().replace('.ttf', '')}";src:url("${url}")}`);
document.head.append(Object.assign(document.createElement('style'), {textContent: css.join('')}));

// это программа, а не страница: без меню браузера, печати, перезагрузки и увеличения
window.addEventListener('contextmenu', e => {
  if (!e.target.closest?.('input,textarea')) e.preventDefault();
});
window.addEventListener(
  'keydown',
  e => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === 'F5' || (ctrl && ['KeyR', 'KeyP', 'KeyS', 'KeyF', 'KeyG', 'Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract'].includes(e.code))) e.preventDefault();
  },
  true,
);
// На Mac сочетания ⌘V, ⌘C, ⌘X и ⌘A даёт меню «Правка», а у vampn его нет: делаем их сами
if (/Mac/.test(navigator.platform)) {
  window.addEventListener(
    'keydown',
    async e => {
      const field = e.target.closest?.('input,textarea');
      if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !['KeyV', 'KeyC', 'KeyX', 'KeyA'].includes(e.code)) return;
      const picked = field ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0) : String(getSelection() ?? '');
      if (!field && e.code !== 'KeyC') return;
      e.preventDefault();
      if (e.code === 'KeyA') field.select();
      else if (e.code === 'KeyV') {
        const text = await call('paste').catch(() => '');
        if (text && document.activeElement === field) document.execCommand('insertText', false, text);
      } else if (picked && field?.type !== 'password') {
        tell('copy', {text: picked});
        if (e.code === 'KeyX') document.execCommand('delete');
      }
    },
    true,
  );
}
window.addEventListener('wheel', e => e.ctrlKey && e.preventDefault(), {passive: false});
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => e.preventDefault());

/** Экран нарисован - программа перестаёт ждать; упал - откроет прежнее окно. */
class Guard extends Component {
  state = {bad: false};
  static getDerivedStateFromError() {
    return {bad: true};
  }
  componentDidCatch(e) {
    tell('failed', {text: String(e?.stack ?? e).slice(0, 2000)});
  }
  render() {
    return this.state.bad ? null : this.props.children;
  }
}
function Shown() {
  useEffect(() => tell('shown'), []);
  return null;
}

createRoot(document.getElementById('root')).render(
  <Guard>
    <App />
    <Shown />
  </Guard>,
);
