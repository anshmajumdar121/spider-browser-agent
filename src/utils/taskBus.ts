// src/utils/taskBus.ts
// Cross-tab event bus for Chat → Automate task handoff.
//
// Why not just use React state?
// App.tsx sets automateTask + switches tab. When AgentTab is ALREADY mounted the
// prefillTask prop change is ignored because the useEffect dependency doesn't
// re-fire if the value is the same string.  When the tab switch is animated via
// AnimatePresence the timing is also fragile.
//
// The bus persists the task in chrome.storage.local so AutomateTab can pop it
// on mount even if the Chat signal arrived before the component existed, AND
// broadcasts a runtime message for the case where the tab is already open.

export interface PendingTask {
  id:      string;
  task:    string;
  source:  'chat' | 'user';
  sentAt:  number;
}

export const taskBus = {
  /** Called by App when routing a task from Chat to Automate. */
  async pushTask(task: string, source: PendingTask['source'] = 'chat'): Promise<void> {
    const pending: PendingTask = {
      id:     crypto.randomUUID(),
      task,
      source,
      sentAt: Date.now(),
    };
    await chrome.storage.local.set({ pending_automate_task: pending });
    // Also broadcast synchronously for the already-open-tab case
    chrome.runtime
      .sendMessage({ type: 'TASK_PUSHED_TO_AUTOMATE', task: pending })
      .catch(() => {/* no listener yet — storage pop covers it */});
  },

  /** Consume the pending task (removes it so it's only acted on once).
   *
   * Tasks older than 60 s are discarded — they indicate a Chat→Automate handoff
   * that happened in a previous session. Without this TTL a stale task stored
   * days ago would silently auto-launch the next time the panel opens.
   */
  async popTask(): Promise<PendingTask | null> {
    const result = await chrome.storage.local.get('pending_automate_task');
    const task = result.pending_automate_task as PendingTask | undefined;
    if (task) {
      await chrome.storage.local.remove('pending_automate_task');
      const ageMs = Date.now() - (task.sentAt ?? 0);
      if (ageMs > 60_000) return null;   // expired — discard silently
      return task;
    }
    return null;
  },

  /** Non-destructive peek — leaves the task in storage. */
  async peekTask(): Promise<PendingTask | null> {
    const result = await chrome.storage.local.get('pending_automate_task');
    return (result.pending_automate_task as PendingTask | undefined) ?? null;
  },
};
