// utils/scheduleStore.ts
// Persistent store for Spider's scheduled automation tasks.
//
// Each schedule = { name, task, intervalMinutes, tabId?, lastRunAt?, nextRunAt? }
// Stored in chrome.storage.local under 'spider.schedules'.
// chrome.alarms drives execution — the alarm name equals the schedule name.

const STORE_KEY = 'spider.schedules';

export interface ScheduledTask {
  name:             string;   // unique alarm name (snake_case)
  task:             string;   // the automation task text
  intervalMinutes:  number;   // how often to run
  tabId?:           number;   // tab to run on (optional — uses active tab if absent)
  createdAt:        number;   // epoch ms
  lastRunAt?:       number;   // epoch ms of most recent execution
  lastResult?:      string;   // summary from the last finish event
}

// ── Persistence helpers ───────────────────────────────────────────────────────

async function load(): Promise<Record<string, ScheduledTask>> {
  try {
    const res = await chrome.storage.local.get(STORE_KEY);
    return (res[STORE_KEY] as Record<string, ScheduledTask> | undefined) ?? {};
  } catch {
    return {};
  }
}

async function save(schedules: Record<string, ScheduledTask>): Promise<void> {
  await chrome.storage.local.set({ [STORE_KEY]: schedules });
}

// ── Public API ────────────────────────────────────────────────────────────────

export const scheduleStore = {
  /** Return all scheduled tasks as an array. */
  async getAll(): Promise<ScheduledTask[]> {
    const map = await load();
    return Object.values(map);
  },

  /** Return a single scheduled task by name. */
  async get(name: string): Promise<ScheduledTask | null> {
    const map = await load();
    return map[name] ?? null;
  },

  /** Create or overwrite a schedule entry and register a chrome.alarm. */
  async add(task: ScheduledTask): Promise<void> {
    const map = await load();
    map[task.name] = task;
    await save(map);

    // Register (or replace) the chrome alarm
    chrome.alarms.create(alarmName(task.name), {
      delayInMinutes: task.intervalMinutes,      // first fire
      periodInMinutes: task.intervalMinutes,     // recurring
    });
  },

  /** Remove a schedule and cancel its alarm. */
  async remove(name: string): Promise<boolean> {
    const map = await load();
    if (!map[name]) return false;
    delete map[name];
    await save(map);
    chrome.alarms.clear(alarmName(name));
    return true;
  },

  /** Update last-run info after an execution. */
  async recordRun(name: string, result: string): Promise<void> {
    const map = await load();
    if (map[name]) {
      map[name].lastRunAt = Date.now();
      map[name].lastResult = result.slice(0, 200);
      await save(map);
    }
  },

  /** Return true if an alarm name belongs to a Spider schedule. */
  isSpiderAlarm(alarmName: string): boolean {
    return alarmName.startsWith('spider.schedule.');
  },

  /** Extract the schedule name from an alarm name. */
  scheduleNameFromAlarm(name: string): string {
    return name.replace(/^spider\.schedule\./, '');
  },
};

function alarmName(name: string): string {
  return `spider.schedule.${name}`;
}
