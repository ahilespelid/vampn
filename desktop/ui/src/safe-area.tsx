// @ts-nocheck
export const SafeAreaProvider = ({children}) => children;
export const SafeAreaView = ({children}) => children;
const insets = {top: 10, right: 0, bottom: 8, left: 0};
export const useSafeAreaInsets = () => insets;
