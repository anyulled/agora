import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { AgoraThemePreference } from '../../bootstrap';
import { readLocalStorage, writeLocalStorage } from '../../lib/utils';

export type ResolvedTheme = 'light' | 'dark';

export interface ThemeContextValue {
  theme: AgoraThemePreference;
  resolvedTheme: ResolvedTheme;
  setTheme: (next: AgoraThemePreference) => void;
}

const STORAGE_KEY = 'agora-theme';

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'system',
  resolvedTheme: 'light',
  setTheme: () => {},
});

function detectSystemDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readInitialPreference(defaultTheme: AgoraThemePreference): AgoraThemePreference {
  const stored = readLocalStorage(STORAGE_KEY);
  if (stored === 'light' || stored === 'dark' || stored === 'system') {
    return stored;
  }
  return defaultTheme;
}

export function ThemeProvider({
  children,
  defaultTheme = 'system',
}: {
  children: ReactNode;
  defaultTheme?: AgoraThemePreference;
}) {
  const [theme, setThemeState] = useState<AgoraThemePreference>(() =>
    readInitialPreference(defaultTheme),
  );
  const [systemDark, setSystemDark] = useState<boolean>(() => detectSystemDark());

  useEffect(() => {
    setThemeState(readInitialPreference(defaultTheme));
    setSystemDark(detectSystemDark());
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = (event: MediaQueryListEvent) => {
      setSystemDark(event.matches);
    };
    mq.addEventListener('change', listener);
    return () => mq.removeEventListener('change', listener);
  }, [defaultTheme]);

  const resolvedTheme: ResolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedTheme === 'dark');
    root.dataset.theme = theme;
    root.style.colorScheme = resolvedTheme;
  }, [theme, resolvedTheme]);

  const setTheme = useCallback((next: AgoraThemePreference) => {
    setThemeState(next);
    writeLocalStorage(STORAGE_KEY, next);
  }, []);

  const value = useMemo(
    () => ({ theme, resolvedTheme, setTheme }),
    [theme, resolvedTheme, setTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
