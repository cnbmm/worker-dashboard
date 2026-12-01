// ============================================================
// Worker Dashboard v5 — 业务组件: BrainstormPanel
// 用途: 话题池 + 多工人轮次讨论 + 结论聚合
// ============================================================

import React from 'react';
import {
  Card,
  Table,
  Button,
  Space,
  Input,
  Tag,
  Dialog,
  Loading,
  MessagePlugin,
  Empty,
} from 'tdesign-react';
import { AddIcon, PlayCircleIcon } from 'tdesign-icons-react';
import { brainstormApi, type BrainstormSession, type BrainstormTopic } from '@services/brainstorm-api';
import { formatDateTime } from '@utils/format';

export const BrainstormPanel: React.FC = () => {
  const [topics, setTopics] = React.useState<BrainstormTopic[]>([]);
  const [sessions, setSessions] = React.useState<BrainstormSession[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [running, setRunning] = React.useState(false);
  const [newTopic, setNewTopic] = React.useState('');
  const [selectedSession, setSelectedSession] = React.useState<BrainstormSession | null>(null);
  const [detailVisible, setDetailVisible] = React.useState(false);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    try {
      const [t, s] = await Promise.all([
        brainstormApi.listTopics(),
        brainstormApi.listSessions(15),
      ]);
      setTopics(t.topics);
      setSessions(s.sessions);
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAddTopic = async () => {
    const title = newTopic.trim();
    if (!title) return;
    try {
      await brainstormApi.addTopic(title);
      setNewTopic('');
      MessagePlugin.success('话题已加入话题池');
      await loadData();
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '添加失败');
    }
  };

  const handleRun = async (topic: BrainstormTopic) => {
    setRunning(true);
    try {
      MessagePlugin.info('头脑风暴进行中，工人正在集思广益…');
      const res = await brainstormApi.run({
        topicId: topic.id,
        title: topic.title,
        rounds: 1,
        broadcast: true,
      });
      MessagePlugin.success('头脑风暴完成，结论已广播到群聊');
      setSelectedSession(res.session);
      setDetailVisible(true);
      await loadData();
    } catch (e: unknown) {
      MessagePlugin.error(e instanceof Error ? e.message : '执行失败');
    } finally {
      setRunning(false);
    }
  };

  const topicColumns = [
    { colKey: 'title', title: '话题', ellipsis: true },
    {
      colKey: 'status',
      title: '状态',
      width: 90,
      cell: ({ row }: { row: BrainstormTopic }) => (
        <Tag size="small" variant="light" theme={row.status === 'discussed' ? 'success' : 'primary'}>
          {row.status === 'discussed' ? '已讨论' : row.status === 'pending' ? '待讨论' : row.status}
        </Tag>
      ),
    },
    { colKey: 'proposer', title: '提出者', width: 90 },
    {
      colKey: 'actions',
      title: '操作',
      width: 120,
      cell: ({ row }: { row: BrainstormTopic }) => (
        <Button
          size="small"
          theme="primary"
          icon={<PlayCircleIcon />}
          loading={running}
          disabled={row.status === 'discussed'}
          onClick={() => handleRun(row)}
        >
          开始
        </Button>
      ),
    },
  ];

  const sessionColumns = [
    { colKey: 'topicTitle', title: '话题', ellipsis: true },
    {
      colKey: 'status',
      title: '状态',
      width: 90,
      cell: ({ row }: { row: BrainstormSession }) => (
        <Tag
          size="small"
          theme={row.status === 'completed' ? 'success' : row.status === 'failed' ? 'danger' : 'warning'}
        >
          {row.status}
        </Tag>
      ),
    },
    {
      colKey: 'participants',
      title: '参与人数',
      width: 90,
      cell: ({ row }: { row: BrainstormSession }) => row.participants.length,
    },
    {
      colKey: 'createdAt',
      title: '时间',
      width: 160,
      cell: ({ row }: { row: BrainstormSession }) => formatDateTime(row.createdAt),
    },
    {
      colKey: 'actions',
      title: '详情',
      width: 80,
      cell: ({ row }: { row: BrainstormSession }) => (
        <Button
          size="small"
          variant="text"
          onClick={() => {
            setSelectedSession(row);
            setDetailVisible(true);
          }}
        >
          查看
        </Button>
      ),
    },
  ];

  if (loading && topics.length === 0) {
    return <Loading text="加载话题池..." />;
  }

  return (
    <div>
      <Card title="话题池" bordered style={{ marginBottom: 16 }}>
        <Space style={{ marginBottom: 16, width: '100%' }}>
          <Input
            value={newTopic}
            onChange={setNewTopic}
            placeholder="输入讨论话题，或在群聊中用 [话题] 前缀提交"
            style={{ width: 400 }}
            onEnter={handleAddTopic}
          />
          <Button theme="primary" icon={<AddIcon />} onClick={handleAddTopic}>
            添加话题
          </Button>
          <Button variant="outline" onClick={loadData}>
            刷新
          </Button>
        </Space>
        <Table
          data={topics}
          columns={topicColumns}
          rowKey="id"
          size="small"
          stripe
          empty={<Empty description="话题池为空，添加第一个话题吧" />}
        />
      </Card>

      <Card title="讨论记录" bordered>
        <Table
          data={sessions}
          columns={sessionColumns}
          rowKey="id"
          size="small"
          stripe
          empty={<Empty description="暂无头脑风暴记录" />}
        />
      </Card>

      <Dialog
        visible={detailVisible}
        header={selectedSession?.topicTitle || '讨论详情'}
        onClose={() => setDetailVisible(false)}
        width={720}
        footer={null}
      >
        {selectedSession && (
          <div>
            {selectedSession.conclusion && (
              <div style={{ marginBottom: 16, padding: 12, background: 'var(--td-bg-color-secondarycontainer)', borderRadius: 8 }}>
                <div style={{ fontWeight: 600, marginBottom: 8 }}>结论</div>
                <p style={{ margin: '0 0 8px' }}>{selectedSession.conclusion.summary}</p>
                <div style={{ fontSize: 13 }}>
                  <strong>要点：</strong>
                  {selectedSession.conclusion.keyPoints.map((p, i) => (
                    <div key={i}>• {p}</div>
                  ))}
                  <strong style={{ display: 'block', marginTop: 8 }}>行动项：</strong>
                  {selectedSession.conclusion.actionItems.map((a, i) => (
                    <div key={i}>• {a}</div>
                  ))}
                </div>
              </div>
            )}

            <div style={{ fontWeight: 600, marginBottom: 8 }}>工人发言</div>
            {selectedSession.contributions.map((c, i) => (
              <div
                key={i}
                style={{
                  marginBottom: 12,
                  paddingBottom: 12,
                  borderBottom: '1px solid var(--td-border-level-1-color)',
                }}
              >
                <Tag size="small" theme="primary" variant="light" style={{ marginBottom: 4 }}>
                  {c.workerName} · 第{c.round}轮
                </Tag>
                <div style={{ fontSize: 14, lineHeight: 1.6 }}>{c.content}</div>
              </div>
            ))}
          </div>
        )}
      </Dialog>
    </div>
  );
};
