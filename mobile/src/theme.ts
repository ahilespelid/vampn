import {createContext, useContext} from 'react';
import {Platform, type TextStyle} from 'react-native';

import {getNativeVampnSsh} from '../specs/NativeVampnSsh';

export type ThemeMode = 'auto' | 'light' | 'dark';

export type AppTheme = {
  dark: boolean;
  bg: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  muted: string;
  border: string;
  signal: string;
  /** Красный для текста и значков на фоне темы: на тёмном светлее, чтобы читался. */
  signalSoft: string;
  signalText: string;
  ok: string;
  /** VPN включён, ключ на связи: тёплое золото в тон глазам крылана. ok остаётся зелёным для проверок и отметок «готово». */
  live: string;
  /** Цвет глаз крылана: закреплённое и выбранное. */
  gold: string;
  /** Нить: линии под полями, рамки выбранного. */
  goldLine: string;
  button: string;
  buttonText: string;
  backdrop: string;
  radius: {m: number; l: number; card: number; hero: number; button: number};
  font: {sans: string; mono: string; display: string};
  /** Файлы шрифтов support есть в этой сборке (в Expo Go их нет). */
  fontsBundled: boolean;
};

export type FontKind = 'sans' | 'mono' | 'display';
export type FontWeight = '400' | '600' | '700';

// Шрифты лежат файлами в нативных ресурсах: IBM Plex Sans/Mono (текст), Doto (крупные цифры из точек, как шар):
// Android android/app/src/main/assets/fonts, iOS ios/vampn/Fonts (+ UIAppFonts в Info.plist).
// Имя файла и PostScript-имя шрифта совпадают, поэтому одно и то же имя работает на обеих платформах.
// В Expo Go этих ресурсов нет, там остаются системные шрифты с тем же характером (моноширинный для подписей).
// Признак настоящей сборки: в ней есть собственный нативный модуль приложения.
const FONTS_BUNDLED = getNativeVampnSsh() !== null;

const bundledFamilies: Record<FontKind, Record<FontWeight, string>> = {
  sans: {'400': 'IBMPlexSans-Regular', '600': 'IBMPlexSans-SemiBold', '700': 'IBMPlexSans-Bold'},
  mono: {'400': 'IBMPlexMono-Regular', '600': 'IBMPlexMono-SemiBold', '700': 'IBMPlexMono-Bold'},
  display: {'400': 'Doto-Bold', '600': 'Doto-Bold', '700': 'Doto-Bold'},
};

const fonts = FONTS_BUNDLED
  ? {sans: bundledFamilies.sans['400'], mono: bundledFamilies.mono['400'], display: bundledFamilies.display['400']}
  : Platform.select({
      ios: {sans: 'System', mono: 'Menlo', display: 'Menlo'},
      default: {sans: 'sans-serif', mono: 'monospace', display: 'monospace'},
    })!;

/**
 * Шрифт нужного начертания. С файлами шрифтов вес задаётся именем семейства, а не fontWeight: на Android со своим шрифтом
 * fontWeight ищет файл «<имя>_bold» и при его отсутствии подменяет шрифт системным. Без файлов (Expo Go) работает fontWeight.
 */
export function fontStyle(theme: AppTheme, kind: FontKind, weight: FontWeight = '400'): TextStyle {
  if (theme.fontsBundled) {
    return {fontFamily: bundledFamilies[kind][weight]};
  }
  return weight === '400' ? {fontFamily: theme.font[kind]} : {fontFamily: theme.font[kind], fontWeight: weight};
}

// m: поля ввода и плашки; card: карточки; hero: главная карточка; button: кнопки; l: переключатели и шторки.
const radius = {m: 12, l: 24, card: 22, hero: 24, button: 16};

export const lightTheme: AppTheme = {
  dark: false,
  bg: '#f3eef0',
  surface: '#fffafb',
  surfaceAlt: '#eadfe3',
  text: '#1b0710',
  muted: '#6d5860',
  border: '#d9c8cf',
  signal: '#c01f40',
  signalSoft: '#a81835',
  signalText: '#ffffff',
  ok: '#1a7f45',
  live: '#8f5a10',
  gold: '#8a5a14',
  goldLine: '#c98a99',
  button: '#c01f40',
  buttonText: '#ffffff',
  backdrop: 'rgba(27, 7, 16, 0.45)',
  radius,
  font: fonts,
  fontsBundled: FONTS_BUNDLED,
};

/** Ночь vampn: почти чёрное небо, вино, кровь и лунный текст - те же цвета, что у живого шара. */
export const darkTheme: AppTheme = {
  dark: true,
  bg: '#07020a',
  surface: '#1b0710',
  surfaceAlt: '#2c0f1b',
  text: '#f8ead2',
  muted: '#b9a59c',
  border: '#4a2430',
  signal: '#e0284a',
  signalSoft: '#ff8f9f',
  signalText: '#fff1e2',
  ok: '#46c08a',
  live: '#f2b65c',
  gold: '#f5c542',
  goldLine: '#8b3346',
  button: '#e0284a',
  buttonText: '#fff1e2',
  backdrop: 'rgba(3, 1, 3, 0.75)',
  radius,
  font: fonts,
  fontsBundled: FONTS_BUNDLED,
};

/**
 * Оформление: по умолчанию ночь, как на сайте vampn (и «как в системе» с тёмной системой); светлую можно выбрать явно.
 * С 20.12.2026 «как в системе» при светлой системе тоже ночь: у vampn один стиль, светлая - только по выбору.
 */
export function resolveTheme(mode: ThemeMode, _systemDark: boolean): AppTheme {
  return mode === 'light' ? lightTheme : darkTheme;
}

export const ThemeContext = createContext<AppTheme>(lightTheme);

export function useTheme(): AppTheme {
  return useContext(ThemeContext);
}
