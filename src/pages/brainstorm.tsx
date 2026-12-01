// ============================================================
// Worker Dashboard v5 — 页面: 头脑风暴
// ============================================================

import React from 'react';
import { BrainstormPanel } from '@components/business/brainstorm-panel';

export const BrainstormPage: React.FC = () => {
  return (
    <div>
      <h2 style={{ margin: '0 0 16px 0', fontSize: 20 }}>头脑风暴</h2>
      <BrainstormPanel />
    </div>
  );
};
