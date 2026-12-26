// @ts-nocheck
import './fetch';
import {Component, useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import App from '../../../mobile/App';
import {tell} from './host';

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
