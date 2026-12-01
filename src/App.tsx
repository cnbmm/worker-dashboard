// ============================================================
// Worker Dashboard v5 — 应用入口
// ============================================================

import React, { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'tdesign-react';
import { AppRouter } from './router';
import { useAppStore } from '@stores/app-store';
import { useSettingsStore } from '@stores/settings-store';
import { initApi } from '@services/api';
import { useTheme } from '@hooks/use-theme';
import 'tdesign-react/es/style/index.css';
import './styles/global.css';

// React Query 客户端配置
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 2,
      staleTime: 5000,
      refetchOnWindowFocus: true,
    },
  },
});

const AppInitializer: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const init = useAppStore((s) => s.init);
  const setRoster = useAppStore((s) => s.setRoster);
  const setTrustLevels = useAppStore((s) => s.setTrustLevels);
  const initialized = useAppStore((s) => s.initialized);
  const [settingsReady, setSettingsReady] = React.useState(
    () => useSettingsStore.persist.hasHydrated(),
  );

  useEffect(() => {
    if (useSettingsStore.persist.hasHydrated()) {
      setSettingsReady(true);
      return;
    }
    return useSettingsStore.persist.onFinishHydration(() => setSettingsReady(true));
  }, []);

  useEffect(() => {
    if (!settingsReady || initialized) return;

    initApi.init()
        .then((res) => {
          if (res.success && res.data) {
            init(res.data);
          }
        })
        .catch(console.error);

      // 并行加载花名册
      initApi.meta()
        .then((res) => {
          if (res.success && res.data) {
            setRoster(res.data.roster);
            // P-07: 信任等级定义（L0~L3 描述）供身份徽章展示
            setTrustLevels(res.data.trustLevels || {});
          }
        })
        .catch(console.error);
  }, [init, setRoster, setTrustLevels, initialized, settingsReady]);

  if (!settingsReady) {
    return null;
  }

  return <>{children}</>;
};

const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { theme } = useTheme();

  useEffect(() => {
    document.documentElement.setAttribute('theme-mode', theme);
    document.body.setAttribute('theme-mode', theme);
  }, [theme]);

  return <>{children}</>;
};

const App: React.FC = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <ConfigProvider>
        <ThemeProvider>
          <AppInitializer>
            <AppRouter />
          </AppInitializer>
        </ThemeProvider>
      </ConfigProvider>
    </QueryClientProvider>
  );
};

export default App;
