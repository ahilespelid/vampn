import {createContext, useContext} from 'react';

/** Что оболочка даёт экранам: открыть вкладку настроек (круг аккаунта в шапке). */
export type Nav = {
  openSettings: () => void;
  openRoutes: (pickKey?: boolean) => void;
  openService: () => void;
  routesChanged: () => void;
};

export const NavContext = createContext<Nav>({
  openSettings: () => undefined,
  openRoutes: () => undefined,
  openService: () => undefined,
  routesChanged: () => undefined,
});

export function useNav(): Nav {
  return useContext(NavContext);
}
