import type { ActivityState } from './types.ts';

export interface WorkspaceSummary {
  id: number;
  name: string;
  path: string;
  sessions: number;
  lastActiveAt: number;
}

export interface WorkspaceAgent {
  name: string;
  source: 'claude' | 'codex';
  description?: string;
  model?: string;
}

export interface WorkspaceDetail extends WorkspaceSummary {
  states: Partial<Record<ActivityState, number>>;
  agents?: WorkspaceAgent[];
  skills?: string[];
  rules?: Partial<Record<'AGENTS.md' | 'CLAUDE.md' | 'GEMINI.md', number>>;
  todos?: { open: number; done: number };
  hooks?: number;
  aiState?: {
    active?: number;
    goals?: { done: number; total: number };
    decisions?: number;
  };
}
