module.exports = {
  root: true,
  ignorePatterns: ['android/awg-tunnel/build/'],
  extends: '@react-native',
  rules: {
    // Стили зависят от темы (светлая/тёмная), поэтому собираются прямо в разметке.
    'react-native/no-inline-styles': 'off',
  },
};
