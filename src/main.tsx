import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { migrateLegacySettings, useSettingsStore } from '@stores/settings-store';

migrateLegacySettings();
useSettingsStore.persist.rehydrate();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
