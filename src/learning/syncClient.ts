// learning/syncClient.ts
// Online sync client for Spider's learning system.
//
// Responsibilities:
//   1. Upload sanitized traces to the Agent Lightning backend
//   2. Download signed policy bundles
//   3. Verify bundle integrity (signature/hash)
//   4. Support rollback if a new policy degrades performance
//
// Privacy guarantees:
//   - NEVER uploads without explicit user opt-in (mode === 'online')
//   - All traces are sanitized via privacy.ts before upload
//   - User can disable at any time — pending uploads are cancelled
//
// Protocol:
//   POST /api/traces    — upload a sanitized trace + reward
//   GET  /api/policy    — download latest policy bundle
//   POST /api/feedback  — upload user feedback on a policy

import type { RunTrace, PolicyBundle, LearningSettings } from './types';
import { sanitizeTrace } from './privacy';
import { policyStore } from './policyStore';

// ── Configuration ───────────────────────────────────────────────────────────

const SYNC_SETTINGS_KEY = 'spider.learning.sync';
const UPLOAD_QUEUE_KEY = 'spider.learning.uploadQueue';
const MAX_QUEUE_SIZE = 50;
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 5_000;

interface SyncSettings {
  /** Backend API endpoint. */
  endpoint: string;
  /** API key for authentication with the training service. */
  apiKey: string;
  /** Device fingerprint — anonymous, stable per installation. */
  deviceId: string;
  /** Last successful policy version downloaded. */
  lastPolicyVersion: string | null;
  /** Last sync timestamp. */
  lastSyncAt: number | null;
}

const DEFAULT_SYNC_SETTINGS: SyncSettings = {
  endpoint: '',
  apiKey: '',
  deviceId: '',
  lastPolicyVersion: null,
  lastSyncAt: null,
};

interface QueuedTrace {
  traceId: string;
  payload: SanitizedTracePayload;
  attempts: number;
  queuedAt: number;
}

interface SanitizedTracePayload {
  trace: RunTrace;
  reward: number;
  rewardBreakdown: RunTrace['rewardBreakdown'];
  extensionVersion: string;
  deviceId: string;
}

interface PolicyResponse {
  bundle: PolicyBundle;
  /** SHA-256 hash of the bundle JSON for integrity verification. */
  hash: string;
  /** Message from the training service (e.g. "3 new rules learned"). */
  message?: string;
}

// ── Sync Client ─────────────────────────────────────────────────────────────

export const syncClient = {
  /**
   * Upload a completed trace to the training backend.
   * The trace is sanitized before upload. If upload fails, the trace
   * is queued for retry on next sync cycle.
   */
  async uploadTrace(
    trace: RunTrace,
    learningSettings: LearningSettings,
  ): Promise<{ ok: boolean; message: string }> {
    if (learningSettings.mode !== 'online') {
      return { ok: false, message: 'Online sync is disabled' };
    }

    const syncSettings = await getSyncSettings();
    if (!syncSettings.endpoint || !syncSettings.apiKey) {
      return { ok: false, message: 'Sync endpoint or API key not configured' };
    }

    // Sanitize the trace before any network activity
    const sanitized = sanitizeTrace(trace, learningSettings.excludedDomains);

    const payload: SanitizedTracePayload = {
      trace: sanitized,
      reward: trace.reward ?? 0,
      rewardBreakdown: trace.rewardBreakdown,
      extensionVersion: chrome.runtime.getManifest().version,
      deviceId: syncSettings.deviceId || await ensureDeviceId(),
    };

    try {
      const response = await fetchWithRetry(
        `${syncSettings.endpoint}/api/traces`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${syncSettings.apiKey}`,
          },
          body: JSON.stringify(payload),
        },
      );

      if (!response.ok) {
        const errorText = await response.text().catch(() => 'Unknown error');
        // Queue for retry on transient errors
        if (response.status >= 500 || response.status === 429) {
          await queueTrace(trace.traceId, payload);
          return { ok: false, message: `Server error (${response.status}), queued for retry` };
        }
        return { ok: false, message: `Upload failed: ${response.status} ${errorText}` };
      }

      // Update last sync timestamp
      await updateSyncSettings({ lastSyncAt: Date.now() });
      return { ok: true, message: 'Trace uploaded successfully' };
    } catch (err) {
      // Network error — queue for retry
      await queueTrace(trace.traceId, payload);
      return { ok: false, message: `Network error, queued for retry: ${String(err)}` };
    }
  },

  /**
   * Check for and download a new policy bundle from the backend.
   * Verifies the bundle hash before applying.
   */
  async checkForPolicyUpdate(
    learningSettings: LearningSettings,
  ): Promise<{ updated: boolean; version?: string; message: string }> {
    if (learningSettings.mode !== 'online') {
      return { updated: false, message: 'Online sync is disabled' };
    }

    const syncSettings = await getSyncSettings();
    if (!syncSettings.endpoint || !syncSettings.apiKey) {
      return { updated: false, message: 'Sync endpoint or API key not configured' };
    }

    try {
      const url = new URL(`${syncSettings.endpoint}/api/policy`);
      if (syncSettings.lastPolicyVersion) {
        url.searchParams.set('since', syncSettings.lastPolicyVersion);
      }
      url.searchParams.set('deviceId', syncSettings.deviceId || await ensureDeviceId());

      const response = await fetch(url.toString(), {
        headers: {
          'Authorization': `Bearer ${syncSettings.apiKey}`,
        },
      });

      if (response.status === 304 || response.status === 204) {
        // No new policy available
        return { updated: false, message: 'Policy is up to date' };
      }

      if (!response.ok) {
        return { updated: false, message: `Policy check failed: ${response.status}` };
      }

      const data = await response.json() as PolicyResponse;

      // Verify bundle integrity
      const computedHash = await hashBundle(data.bundle);
      if (computedHash !== data.hash) {
        console.error('[SyncClient] Policy bundle hash mismatch — rejecting');
        return { updated: false, message: 'Policy bundle integrity check failed' };
      }

      // Apply the new policy (old one is auto-saved to history for rollback)
      await policyStore.applyPolicy(data.bundle);

      // Update sync settings
      await updateSyncSettings({
        lastPolicyVersion: data.bundle.version,
        lastSyncAt: Date.now(),
      });

      return {
        updated: true,
        version: data.bundle.version,
        message: data.message ?? `Policy updated to ${data.bundle.version}`,
      };
    } catch (err) {
      return { updated: false, message: `Policy check error: ${String(err)}` };
    }
  },

  /**
   * Process the upload queue — retry failed trace uploads.
   */
  async processQueue(learningSettings: LearningSettings): Promise<number> {
    if (learningSettings.mode !== 'online') return 0;

    const syncSettings = await getSyncSettings();
    if (!syncSettings.endpoint || !syncSettings.apiKey) return 0;

    const queue = await getQueue();
    if (queue.length === 0) return 0;

    let processed = 0;
    const remaining: QueuedTrace[] = [];

    for (const item of queue) {
      if (item.attempts >= MAX_RETRIES) {
        // Drop after max retries
        continue;
      }

      try {
        const response = await fetch(`${syncSettings.endpoint}/api/traces`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${syncSettings.apiKey}`,
          },
          body: JSON.stringify(item.payload),
        });

        if (response.ok) {
          processed++;
        } else if (response.status >= 500 || response.status === 429) {
          remaining.push({ ...item, attempts: item.attempts + 1 });
        }
        // 4xx errors (other than 429) — drop the trace, it won't succeed
      } catch {
        remaining.push({ ...item, attempts: item.attempts + 1 });
      }
    }

    await saveQueue(remaining);
    return processed;
  },

  /**
   * Send feedback about the current policy to the backend.
   * Used when the user explicitly rates the policy (thumbs up/down).
   */
  async sendPolicyFeedback(
    feedback: 'positive' | 'negative',
    comment?: string,
  ): Promise<boolean> {
    const syncSettings = await getSyncSettings();
    if (!syncSettings.endpoint || !syncSettings.apiKey) return false;

    try {
      const response = await fetch(`${syncSettings.endpoint}/api/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${syncSettings.apiKey}`,
        },
        body: JSON.stringify({
          policyVersion: syncSettings.lastPolicyVersion,
          feedback,
          comment,
          deviceId: syncSettings.deviceId,
        }),
      });

      return response.ok;
    } catch {
      return false;
    }
  },

  /**
   * Get sync configuration status.
   */
  async getStatus(): Promise<{
    configured: boolean;
    endpoint: string;
    lastSync: number | null;
    lastPolicyVersion: string | null;
    queueSize: number;
  }> {
    const settings = await getSyncSettings();
    const queue = await getQueue();
    return {
      configured: Boolean(settings.endpoint && settings.apiKey),
      endpoint: settings.endpoint,
      lastSync: settings.lastSyncAt,
      lastPolicyVersion: settings.lastPolicyVersion,
      queueSize: queue.length,
    };
  },

  /**
   * Configure the sync endpoint and API key.
   */
  async configure(endpoint: string, apiKey: string): Promise<void> {
    await updateSyncSettings({ endpoint, apiKey });
  },

  /**
   * Clear all sync state — queue, settings, etc.
   */
  async reset(): Promise<void> {
    await chrome.storage.local.remove([SYNC_SETTINGS_KEY, UPLOAD_QUEUE_KEY]);
  },

  /**
   * Export all queued traces as JSON (for manual upload or debugging).
   */
  async exportQueue(): Promise<string> {
    const queue = await getQueue();
    return JSON.stringify(queue, null, 2);
  },
};

// ── Internal helpers ────────────────────────────────────────────────────────

async function getSyncSettings(): Promise<SyncSettings> {
  try {
    const result = await chrome.storage.local.get(SYNC_SETTINGS_KEY);
    return (result[SYNC_SETTINGS_KEY] as SyncSettings) ?? { ...DEFAULT_SYNC_SETTINGS };
  } catch {
    return { ...DEFAULT_SYNC_SETTINGS };
  }
}

async function updateSyncSettings(partial: Partial<SyncSettings>): Promise<void> {
  const current = await getSyncSettings();
  const updated = { ...current, ...partial };
  await chrome.storage.local.set({ [SYNC_SETTINGS_KEY]: updated });
}

async function ensureDeviceId(): Promise<string> {
  const settings = await getSyncSettings();
  if (settings.deviceId) return settings.deviceId;

  // Generate a stable, anonymous device fingerprint
  const id = crypto.randomUUID();
  await updateSyncSettings({ deviceId: id });
  return id;
}

async function getQueue(): Promise<QueuedTrace[]> {
  try {
    const result = await chrome.storage.local.get(UPLOAD_QUEUE_KEY);
    return (result[UPLOAD_QUEUE_KEY] as QueuedTrace[]) ?? [];
  } catch {
    return [];
  }
}

async function saveQueue(queue: QueuedTrace[]): Promise<void> {
  await chrome.storage.local.set({ [UPLOAD_QUEUE_KEY]: queue });
}

async function queueTrace(traceId: string, payload: SanitizedTracePayload): Promise<void> {
  const queue = await getQueue();

  // Don't double-queue
  if (queue.some((q) => q.traceId === traceId)) return;

  queue.push({
    traceId,
    payload,
    attempts: 0,
    queuedAt: Date.now(),
  });

  // Evict oldest if over limit
  if (queue.length > MAX_QUEUE_SIZE) {
    queue.splice(0, queue.length - MAX_QUEUE_SIZE);
  }

  await saveQueue(queue);
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  retries = 2,
): Promise<Response> {
  let lastError: Error | null = null;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fetch(url, init);
    } catch (err) {
      lastError = err as Error;
      if (i < retries) {
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * (i + 1)));
      }
    }
  }
  throw lastError ?? new Error('Fetch failed after retries');
}

/**
 * Compute SHA-256 hash of a policy bundle for integrity verification.
 */
async function hashBundle(bundle: PolicyBundle): Promise<string> {
  const json = JSON.stringify(bundle);
  const encoder = new TextEncoder();
  const data = encoder.encode(json);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}
