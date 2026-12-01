// ============================================================
// Worker Dashboard v5 — 任务状态管理
// ============================================================

import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type { Task, TaskStatus } from '@types/index';

interface TaskState {
  pending: Task[];
  processing: Task[];
  done: Task[];
  selectedTask: Task | null;

  setTaskBoard: (data: { pending: Task[]; processing: Task[]; done: Task[] }) => void;
  addTask: (task: Task) => void;
  updateTask: (taskId: string, updates: Partial<Task>) => void;
  moveTask: (taskId: string, from: TaskStatus, to: TaskStatus) => void;
  removeTask: (taskId: string) => void;
  selectTask: (task: Task | null) => void;
}

export const useTaskStore = create<TaskState>()(
  immer((set) => ({
    pending: [],
    processing: [],
    done: [],
    selectedTask: null,

    setTaskBoard: (data) =>
      set((state) => {
        state.pending = data.pending;
        state.processing = data.processing;
        state.done = data.done;
      }),

    addTask: (task) =>
      set((state) => {
        const list = state[task.status as keyof Pick<TaskState, 'pending' | 'processing' | 'done'>] as Task[];
        if (!list.find((t) => t.id === task.id)) {
          list.push(task);
        }
      }),

    updateTask: (taskId, updates) =>
      set((state) => {
        for (const key of ['pending', 'processing', 'done'] as const) {
          const idx = state[key].findIndex((t) => t.id === taskId);
          if (idx !== -1) {
            Object.assign(state[key][idx], updates);
            // 如果状态变更，移动任务
            if (updates.status && updates.status !== key) {
              const task = state[key][idx];
              state[key].splice(idx, 1);
              (state[updates.status as keyof typeof state] as Task[]).push(task);
            }
            break;
          }
        }
      }),

    moveTask: (taskId, from, to) =>
      set((state) => {
        const fromList = state[from] as Task[];
        const idx = fromList.findIndex((t) => t.id === taskId);
        if (idx === -1) return;
        const [task] = fromList.splice(idx, 1);
        task.status = to;
        (state[to] as Task[]).push(task);
      }),

    removeTask: (taskId) =>
      set((state) => {
        for (const key of ['pending', 'processing', 'done'] as const) {
          const idx = state[key].findIndex((t) => t.id === taskId);
          if (idx !== -1) {
            state[key].splice(idx, 1);
            break;
          }
        }
      }),

    selectTask: (task) =>
      set((state) => {
        state.selectedTask = task;
      }),
  })),
);
