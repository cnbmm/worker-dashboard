import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import platform from '../../config/platform.json';

export const DEFAULT_API_BASE =
  import.meta.env.VITE_API_BASE ||
  `${platform.urls.workerDashboardGateway}/worker-dashboard`;

export const DEFAULT_ORCHESTRATOR_BASE =
  import.meta.env.VITE_ORCHESTRATOR_BASE ||
  platform.urls.orchestrator ||
  '/orchestrator-api';

interface SettingsState {
  apiSecret: string;
  /** F1(v2): 选配只读凭证 —— 用于读 CNB 只读接口（如 Issue 楼镜像 `/issues/8/comments`）
   *  该接口非匿名可读（无凭证 401），故需可选 Bearer Token；仅走 Authorization 头，不落 URL。
   *  对齐 apiSecret 既有模式：系统管理页输入 + localStorage 持久化。
   *  自动合并 PR / 分级审批闸复用同一字段读 PR 列表/状态检查/评审（执行合并需写权限）；
   *  Issue 楼镜像与 Issue 自动收口共用同一凭证字段。 */
  cnbToken: string;
  /** CNB 跟踪仓库（格式 组织/仓库），与 cnbToken 成对使用；
   *  Issue 自动收口 / 自动合并 PR 共用；留空 = 未配置，功能只出提示不动作。 */
  cnbRepo: string;
  apiBase: string;
  orchestratorBase: string;
  setApiSecret: (value: string) => void;
  setCnbToken: (value: string) => void;
  /** 规范写法的仓库 setter，与 setCnBRepo 等价（保留 main 侧旧名以兼容既有调用方） */
  setCnbRepo: (value: string) => void;
  /** main 侧（自动合并 PR / 审批闸）沿用的大小写写法，勿删——既有调用方仍在使用 */
  setCnBRepo: (value: string) => void;
  setApiBase: (value: string) => void;
  setOrchestratorBase: (value: string) => void;
  saveSettings: (payload: {
    apiSecret?: string;
    cnbToken?: string;
    cnbRepo?: string;
    apiBase?: string;
    orchestratorBase?: string;
  }) => void;
}

const STORAGE_KEY = 'worker-dashboard-settings';

interface SettingsSnapshot {
  apiSecret: string;
  cnbToken: string;
  cnbRepo: string;
  apiBase: string;
  orchestratorBase: string;
}

function readPersistedSnapshot(): SettingsSnapshot | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: { state?: Partial<SettingsSnapshot> } = JSON.parse(raw);
    if (!parsed.state) return null;
    return {
      apiSecret: parsed.state.apiSecret || '',
      cnbToken: parsed.state.cnbToken || '',
      cnbRepo: parsed.state.cnbRepo || '',
      apiBase: parsed.state.apiBase || DEFAULT_API_BASE,
      orchestratorBase: parsed.state.orchestratorBase || DEFAULT_ORCHESTRATOR_BASE,
    };
  } catch {
    return null;
  }
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      apiSecret: '',
      cnbToken: '',
      cnbRepo: '',
      apiBase: DEFAULT_API_BASE,
      orchestratorBase: DEFAULT_ORCHESTRATOR_BASE,
      setApiSecret: (apiSecret) => set({ apiSecret }),
      setCnbToken: (cnbToken) => set({ cnbToken }),
      setCnbRepo: (cnbRepo) => set({ cnbRepo }),
      setCnBRepo: (cnbRepo) => set({ cnbRepo }),
      setApiBase: (apiBase) => set({ apiBase }),
      setOrchestratorBase: (orchestratorBase) => set({ orchestratorBase }),
      saveSettings: ({ apiSecret, cnbToken, cnbRepo, apiBase, orchestratorBase }) => {
        const next = {
          apiSecret: (apiSecret ?? get().apiSecret).trim(),
          cnbToken: (cnbToken ?? get().cnbToken).trim(),
          cnbRepo: (cnbRepo ?? get().cnbRepo).trim().replace(/^\/+|\/+$/g, ''),
          apiBase: (apiBase ?? get().apiBase).trim().replace(/\/$/, '') || DEFAULT_API_BASE,
          orchestratorBase:
            (orchestratorBase ?? get().orchestratorBase).trim().replace(/\/$/, '') ||
            DEFAULT_ORCHESTRATOR_BASE,
        };
        set(next);
      },
    }),
    {
      name: STORAGE_KEY,
      partialize: (state) => ({
        apiSecret: state.apiSecret,
        cnbToken: state.cnbToken,
        cnbRepo: state.cnbRepo,
        apiBase: state.apiBase,
        orchestratorBase: state.orchestratorBase,
      }),
    },
  ),
);

/** 兼容旧版 localStorage 键名 */
export function migrateLegacySettings() {
  const legacySecret = localStorage.getItem('api_secret');
  const legacyBase = localStorage.getItem('api_base');
  if (!legacySecret && !legacyBase) return;

  const current = useSettingsStore.getState();
  useSettingsStore.getState().saveSettings({
    apiSecret: legacySecret || current.apiSecret,
    apiBase: legacyBase || current.apiBase,
  });

  localStorage.removeItem('api_secret');
  localStorage.removeItem('api_base');
}

export function getStoredApiSecret(): string {
  const snapshot = readPersistedSnapshot();
  if (snapshot?.apiSecret) return snapshot.apiSecret;
  return useSettingsStore.getState().apiSecret || import.meta.env.VITE_API_SECRET || '';
}

/** F1(v2): 读取选配 CNB 凭证（CNB Token）——供 Issue 楼镜像只读接口、自动合并 PR 闸门、
 *  分级审批闸与 Issue 自动收口使用；优先取持久化快照，回退内存态与环境变量。 */
export function getStoredCnbToken(): string {
  const snapshot = readPersistedSnapshot();
  if (snapshot?.cnbToken) return snapshot.cnbToken;
  return useSettingsStore.getState().cnbToken || (import.meta.env.VITE_CNB_TOKEN as string) || '';
}

/** CNB 跟踪仓库（组织/仓库）；缺省回退环境变量，不做硬编码。
 *  供 Issue 自动收口与自动合并 PR 闸门共用。 */
export function getStoredCnbRepo(): string {
  const snapshot = readPersistedSnapshot();
  const repo = snapshot?.cnbRepo || useSettingsStore.getState().cnbRepo || '';
  return (repo || (import.meta.env.VITE_CNB_REPO as string) || '').replace(/\/$/, '');
}

/** main 侧（自动合并 PR）沿用的旧名别名，勿删——既有调用方仍在使用 */
export function getStoredCnBRepo(): string {
  return getStoredCnbRepo();
}

export function getStoredApiBase(): string {
  const snapshot = readPersistedSnapshot();
  const base = snapshot?.apiBase || useSettingsStore.getState().apiBase || DEFAULT_API_BASE;
  return base.replace(/\/$/, '');
}

export function getStoredOrchestratorBase(): string {
  const snapshot = readPersistedSnapshot();
  const base =
    snapshot?.orchestratorBase ||
    useSettingsStore.getState().orchestratorBase ||
    DEFAULT_ORCHESTRATOR_BASE;
  return base.replace(/\/$/, '');
}
