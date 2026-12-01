// ============================================================
// Worker Dashboard v5 — 业务组件: RosterRowActions（行内 踢出/恢复/删除）
// 用途: Issue #5 范围 3（kick-member 软删 + restore-member 恢复）+ 范围 2（删除）
//
// 防呆设计（对抗式自查 1：无密钥点击）
//   每次点击先校验 getStoredApiSecret()，缺失即提示并 return，不发请求。
// 防呆设计（对抗式自查 2：双击重复提交）
//   Popconfirm 需二次点击才 confirm，且 confirm 期间按钮 loading/disabled；
//   即便绕过 UI，mutation 的 isPending 为共享态，提交中再点直接丢弃。
// 防呆设计（对抗式自查 3：boss 行删除）
//   两层：① 按钮不渲染（isProtectedRole）；② handleDelete 内 isProtectedRole
//   再拦一道 —— 即使未来有人把按钮接错行，也绝不会派出 org-delete-member 请求。
// ============================================================

import React from 'react';
import { Button, Popconfirm, Space, MessagePlugin } from 'tdesign-react';
import { useRosterMutation, isProtectedRole, describeRosterError } from '@hooks/use-roster';
import { getStoredApiSecret } from '@stores/settings-store';
import type { RosterAction } from '@hooks/use-roster';
import type { Worker } from '@types/index';

interface RosterRowActionsProps {
  worker: Worker;
  onDone?: () => void;
}

/** 无密钥统一拦截：三处入口共用同一文案，避免各写一份漂移 */
function guardSecret(): boolean {
  if (getStoredApiSecret()) return true;
  MessagePlugin.warning('该操作需要管理员权限：请先在「系统管理 → 系统设置」配置 API Secret');
  return false;
}

export const RosterRowActions: React.FC<RosterRowActionsProps> = ({ worker, onDone }) => {
  const mutation = useRosterMutation();
  const busy = mutation.isPending;
  const protectedRow = isProtectedRole(worker.role);
  const offline = worker.status === 'offline';

  const run = async (action: RosterAction, reason?: string) => {
    if (!guardSecret()) return;
    // 防御 3（硬门槛）：保护行绝不派发删除请求，即使调用方绕过按钮渲染
    if (action === 'delete' && isProtectedRole(worker.role)) {
      MessagePlugin.error(`${worker.name} 为保护角色（${worker.role}），不可删除`);
      return;
    }
    if (busy) return;

    try {
      await mutation.mutateAsync({ action, id: worker.id, reason });
      const verb =
        action === 'delete' ? '已删除' : action === 'kick' ? '已踢出' : '已恢复';
      MessagePlugin.success(`${verb} ${worker.name}`);
      onDone?.();
    } catch (e) {
      MessagePlugin.error(describeRosterError(e));
    }
  };

  return (
    <Space size={4}>
      {offline ? (
        <Button
          size="small"
          variant="text"
          theme="success"
          loading={busy}
          onClick={() => run('restore')}
        >
          恢复
        </Button>
      ) : (
        <Popconfirm
          theme="warning"
          content={`踢出 ${worker.name}？将置为离线并保留记录，可随时恢复`}
          onConfirm={() => run('kick', '界面手动踢出')}
        >
          <Button size="small" variant="text" theme="warning" disabled={busy} loading={busy}>
            踢出
          </Button>
        </Popconfirm>
      )}

      {/* 保护角色（boss/owner）：不渲染删除入口 —— 第二层在 run() 内 */}
      {!protectedRow && (
        <Popconfirm
          theme="danger"
          content={`彻底删除 ${worker.name}？该操作不可撤销，删除后需重新添加`}
          onConfirm={() => run('delete')}
        >
          <Button size="small" variant="text" theme="danger" disabled={busy} loading={busy}>
            删除
          </Button>
        </Popconfirm>
      )}
    </Space>
  );
};
