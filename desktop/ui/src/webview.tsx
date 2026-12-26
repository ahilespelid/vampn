// Встроенная страница (заставка) - обычный iframe.
// @ts-nocheck
import {forwardRef, useEffect, useImperativeHandle, useMemo, useRef} from 'react';

export const WebView = forwardRef(function WebView({source, onMessage}, ref) {
  const frame = useRef(null);
  const handler = useRef(onMessage);
  handler.current = onMessage;
  useImperativeHandle(ref, () => ({injectJavaScript: js => frame.current?.contentWindow?.eval(js)}));
  useEffect(() => {
    const listen = e => {
      if (e.source === frame.current?.contentWindow && e.data?.rnWebView !== undefined) {
        handler.current?.({nativeEvent: {data: e.data.rnWebView}});
      }
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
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
