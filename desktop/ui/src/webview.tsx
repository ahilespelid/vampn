// Встроенная страница (заставка) - обычный iframe.
// @ts-nocheck
import {forwardRef, useEffect, useImperativeHandle, useMemo, useRef} from 'react';

// Страница может сообщить о себе раньше, чем React подпишется (так бывает на Mac): слушаем с самого начала,
// а сообщения, которые ещё некому отдать, ждут своего окна. Иначе небо считается неготовым и не слышит команд.
const takers = new Set();
let waiting = [];
window.addEventListener('message', e => {
  if (e.data?.rnWebView === undefined) return;
  const m = {source: e.source, data: e.data.rnWebView};
  if (![...takers].some(take => take(m))) waiting = [...waiting.slice(-19), m];
});

export const WebView = forwardRef(function WebView({source, onMessage}, ref) {
  const frame = useRef(null);
  const handler = useRef(onMessage);
  handler.current = onMessage;
  useImperativeHandle(ref, () => ({injectJavaScript: js => frame.current?.contentWindow?.eval(js)}));
  useEffect(() => {
    const take = m => {
      if (!m.source || m.source !== frame.current?.contentWindow) return false;
      handler.current?.({nativeEvent: {data: m.data}});
      return true;
    };
    takers.add(take);
    waiting = waiting.filter(m => !take(m));
    return () => takers.delete(take);
  }, []);
  // мышь над приложением заменяет наклон телефона, а крылан видит, где она
  useEffect(() => {
    const move = e => {
      if (e.pointerType === 'mouse') {
        frame.current?.contentWindow?.vampnSky?.({pointer: [e.clientX, e.clientY], aim: [(e.clientX / innerWidth - 0.5) * 2, (e.clientY / innerHeight - 0.5) * 2]});
      }
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, []);
  const html = useMemo(() => {
    const bridge = '<script>window.ReactNativeWebView={postMessage:function(d){parent.postMessage({rnWebView:d},"*")}}</script>';
    return /<head[^>]*>/i.test(source.html) ? source.html.replace(/<head[^>]*>/i, m => m + bridge) : bridge + source.html;
  }, [source.html]);
  return <iframe ref={frame} title="intro" allow="accelerometer; gyroscope; autoplay" srcDoc={html} style={{border: 0, width: '100%', height: '100%'}} />;
});
