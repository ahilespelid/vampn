// Экраны мобильного приложения (mobile/App.tsx и mobile/src, без копий) одной страницей для окна программы на компьютере.
// Итог - ../src/Vampn.App/Ui/index.html: всё внутри одного файла, потому что окно открывает его с диска (file://).
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const mobile = path.resolve(here, '../../mobile');
const src = name => path.resolve(here, 'src', name);
const own = name => path.resolve(here, 'node_modules', name);
const extensions = ['.web.tsx', '.web.ts', '.web.js', '.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];

/** Скрипт кладётся в саму страницу обычным <script>: модули с диска браузер не загружает. */
const oneFile = {
  name: 'vampn-one-file',
  enforce: 'post',
  generateBundle(_, bundle) {
    const page = Object.values(bundle).find(f => f.fileName.endsWith('.html'));
    const code = Object.values(bundle).filter(f => f.type === 'chunk').map(f => f.code);
    if (code.length !== 1) throw new Error(`Ожидался один скрипт, получилось ${code.length}`);
    // внутри скрипта не должно встретиться то, что закроет или переключит разбор <script>
    const safe = code[0].replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
    page.source = String(page.source)
      .replace(/<script[^>]*src=[^>]*><\/script>/g, '')
      .replace(/<link[^>]*modulepreload[^>]*>/g, '')
      .replace('</body>', () => `<script>${safe}</script></body>`);
    for (const [name, f] of Object.entries(bundle)) if (f !== page) delete bundle[name];
  },
};

export default defineConfig({
  root: here,
  plugins: [react(), oneFile],
  define: {__DEV__: 'false', global: 'globalThis'},
  resolve: {
    extensions,
    alias: [
      {find: /^react-native$/, replacement: src('react-native.ts')},
      {find: /^react-native-safe-area-context$/, replacement: src('safe-area.tsx')},
      {find: /^@react-native-async-storage\/async-storage$/, replacement: src('storage.ts')},
      {find: /^@react-native-clipboard\/clipboard$/, replacement: src('clipboard.ts')},
      {find: /^react-native-keychain$/, replacement: src('keychain.ts')},
      {find: /^react-native-image-picker$/, replacement: src('image-picker.ts')},
      {find: /^react-native-camera-kit$/, replacement: src('camera.tsx')},
      {find: /^react-native-webview$/, replacement: src('webview.tsx')},
      {find: /^react-native-svg$/, replacement: own('react-native-svg/lib/module/ReactNativeSVG.web.js')},
      {find: /^@react-native\/assets-registry\/registry$/, replacement: src('assets-registry.ts')},
      {find: /^react$/, replacement: own('react/index.js')},
      {find: /^react\/(jsx-runtime|jsx-dev-runtime)$/, replacement: own('react') + '/$1.js'},
      {find: /^react-dom$/, replacement: own('react-dom/index.js')},
      {find: /^qrcode-generator$/, replacement: path.resolve(mobile, 'node_modules/qrcode-generator')},
    ],
  },
  build: {
    outDir: path.resolve(here, '../src/Vampn.App/Ui'),
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    chunkSizeWarningLimit: 10000,
    modulePreload: false,
    rolldownOptions: {output: {format: 'iife', codeSplitting: false}},
  },
});
