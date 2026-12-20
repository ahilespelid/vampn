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
  /** Золото vampn (как на сайте): заголовки, метки, выбранное, рамки важного. */
  gold: string;
  /** Золото для рамок и тонких линий. */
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

// Шрифты лежат файлами в нативных ресурсах: IBM Plex Sans/Mono (текст), Cormorant Garamond (заголовки, как на сайте vampn):
// Android android/app/src/main/assets/fonts, iOS ios/vampn/Fonts (+ UIAppFonts в Info.plist).
// Имя файла и PostScript-имя шрифта совпадают, поэтому одно и то же имя работает на обеих платформах.
// В Expo Go этих ресурсов нет, там остаются системные шрифты с тем же характером (моноширинный для подписей).
// Признак настоящей сборки: в ней есть собственный нативный модуль приложения.
const FONTS_BUNDLED = getNativeVampnSsh() !== null;

const bundledFamilies: Record<FontKind, Record<FontWeight, string>> = {
  sans: {'400': 'IBMPlexSans-Regular', '600': 'IBMPlexSans-SemiBold', '700': 'IBMPlexSans-Bold'},
  mono: {'400': 'IBMPlexMono-Regular', '600': 'IBMPlexMono-SemiBold', '700': 'IBMPlexMono-Bold'},
  display: {'400': 'CormorantGaramond-Medium', '600': 'CormorantGaramond-SemiBold', '700': 'CormorantGaramond-Bold'},
};

const fonts = FONTS_BUNDLED
  ? {sans: bundledFamilies.sans['400'], mono: bundledFamilies.mono['400'], display: bundledFamilies.display['400']}
  : Platform.select({
      ios: {sans: 'System', mono: 'Menlo', display: 'Georgia'},
      default: {sans: 'sans-serif', mono: 'monospace', display: 'serif'},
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
  bg: '#f4f4f2',
  surface: '#ffffff',
  surfaceAlt: '#e8e8e4',
  text: '#111111',
  muted: '#62625f',
  border: '#dcdcd7',
  signal: '#b81a35',
  signalSoft: '#b81a35',
  signalText: '#ffffff',
  ok: '#1f8f4e',
  gold: '#8a5a14',
  goldLine: 'rgba(138, 90, 20, 0.28)',
  button: '#b81a35',
  buttonText: '#ffffff',
  backdrop: 'rgba(0, 0, 0, 0.4)',
  radius,
  font: fonts,
  fontsBundled: FONTS_BUNDLED,
};

/** Ночь vampn - как на сайте: тёмно-кровавый фон, слоновая кость, золото и кровь. */
export const darkTheme: AppTheme = {
  dark: true,
  bg: '#07020a',
  surface: 'rgba(22, 6, 11, 0.88)',
  surfaceAlt: 'rgba(52, 12, 22, 0.75)',
  text: '#efe3cf',
  muted: 'rgba(240, 220, 205, 0.62)',
  border: 'rgba(212, 175, 55, 0.18)',
  signal: '#c41e3a',
  signalSoft: '#ff6b81',
  signalText: '#ffffff',
  ok: '#3fae7a',
  gold: '#f3d98c',
  goldLine: 'rgba(212, 175, 55, 0.45)',
  button: '#c41e3a',
  buttonText: '#ffffff',
  backdrop: 'rgba(3, 1, 3, 0.72)',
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
