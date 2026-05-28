// llm/openRouterAuth.ts
// OpenRouter OAuth PKCE flow for Chrome extensions.
//
// Flow:
//   1. Generate a PKCE code_verifier + code_challenge (SHA-256)
//   2. Open chrome.identity.launchWebAuthFlow to openrouter.ai/auth
//   3. OpenRouter redirects to our callback URL with ?code=...
//   4. Exchange code + verifier for an API key via POST /api/v1/auth/keys
//   5. Fetch /api/v1/models to find best available free model
//   6. Return { apiKey, model }
//
// Docs: https://openrouter.ai/docs/oauth-pkce

export interface OAuthResult {
  apiKey: string;
  model: string;
  modelOptions: ModelOption[];
}

export interface ModelOption {
  id: string;
  label: string;
  contextLength: number;
  isFree: boolean;
}

// Curated free models we surface in the picker after login.
// These are the most capable free models on OpenRouter as of 2026.
export const CURATED_FREE_MODELS: ModelOption[] = [
  // Vision-capable models (can see browser screenshots — marked with 👁️)
  {
    id: 'google/gemini-2.0-flash-exp:free',
    label: 'Gemini 2.0 Flash 👁️ — Best free vision (free)',
    contextLength: 1048576,
    isFree: true,
  },
  {
    id: 'meta-llama/llama-3.2-11b-vision-instruct:free',
    label: 'Llama 3.2 11B Vision 👁️ — Meta vision model (free)',
    contextLength: 131072,
    isFree: true,
  },
  // Text-only models (fast reasoning, no screenshots)
  {
    id: 'meta-llama/llama-3.3-70b-instruct:free',
    label: 'Llama 3.3 70B — Fast & capable (free)',
    contextLength: 131072,
    isFree: true,
  },
  {
    id: 'deepseek/deepseek-r1:free',
    label: 'DeepSeek R1 — Reasoning model (free)',
    contextLength: 163840,
    isFree: true,
  },
  {
    id: 'mistralai/mistral-7b-instruct:free',
    label: 'Mistral 7B — Lightweight (free)',
    contextLength: 32768,
    isFree: true,
  },
];

// Default best free model — Gemini 2.0 Flash is the strongest free vision model
// on OpenRouter: it can see browser screenshots AND reason about them.
const DEFAULT_FREE_MODEL = CURATED_FREE_MODELS[0].id;

const OPENROUTER_AUTH_URL = 'https://openrouter.ai/auth';
const OPENROUTER_KEY_URL  = 'https://openrouter.ai/api/v1/auth/keys';

// Chrome extensions must use this exact redirect URI format.
// chrome.identity.getRedirectURL() returns the correct value for the current extension.
function getCallbackUrl(): string {
  return chrome.identity.getRedirectURL('openrouter');
}

// ── PKCE helpers ─────────────────────────────────────────────────────────────

function generateCodeVerifier(): string {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return base64url(array);
}

async function generateCodeChallenge(verifier: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64url(new Uint8Array(digest));
}

function base64url(buffer: Uint8Array): string {
  let str = '';
  for (const byte of buffer) str += String.fromCharCode(byte);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ── Main OAuth flow ───────────────────────────────────────────────────────────

/**
 * Launch the OpenRouter OAuth flow.
 * Resolves with { apiKey, model, modelOptions } on success.
 * Throws with a user-friendly message on failure.
 */
export async function connectOpenRouter(): Promise<OAuthResult> {
  const codeVerifier  = generateCodeVerifier();
  const codeChallenge = await generateCodeChallenge(codeVerifier);
  const callbackUrl   = getCallbackUrl();

  // Build the auth URL.
  const authUrl = new URL(OPENROUTER_AUTH_URL);
  authUrl.searchParams.set('callback_url',    callbackUrl);
  authUrl.searchParams.set('code_challenge',  codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  // Step 1: open the browser auth flow.
  let responseUrl: string | undefined;
  try {
    responseUrl = await chrome.identity.launchWebAuthFlow({
      url:        authUrl.toString(),
      interactive: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('cancelled') || msg.includes('user')) {
      throw new Error('Login cancelled.');
    }
    throw new Error(`Could not open OpenRouter login: ${msg}`);
  }

  if (!responseUrl) {
    throw new Error('OpenRouter login did not return a response. Please try again.');
  }

  // Step 2: extract the code from the redirect URL.
  const redirected = new URL(responseUrl);
  const code = redirected.searchParams.get('code');
  if (!code) {
    throw new Error('OpenRouter did not return an auth code. Please try again.');
  }

  // Step 3: exchange code + verifier for an API key.
  const keyResponse = await fetch(OPENROUTER_KEY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, code_verifier: codeVerifier }),
  });

  if (!keyResponse.ok) {
    // OpenRouter returns errors as { error: { message, type, code } } — an object, not a string.
    // We must handle both formats to avoid the "[object Object]" display bug.
    let detail = `HTTP ${keyResponse.status} ${keyResponse.statusText}`;
    try {
      const body = await keyResponse.json() as {
        error?: string | { message?: string; type?: string; code?: string | number };
      };
      if (body.error) {
        if (typeof body.error === 'string') {
          detail = body.error;
        } else {
          detail = body.error.message ?? body.error.type ?? JSON.stringify(body.error);
        }
      }
    } catch { /* JSON parse failed — keep the HTTP status detail */ }
    throw new Error(`OpenRouter key exchange failed: ${detail}`);
  }

  const keyData = await keyResponse.json() as { key?: string; data?: { key?: string } };
  // OpenRouter may wrap the key inside a "data" envelope depending on API version.
  const apiKey = keyData.key ?? keyData.data?.key;
  if (!apiKey) {
    throw new Error('OpenRouter returned an empty key. Please try again.');
  }

  // Step 4: fetch available free models to surface in the picker.
  // We use the curated list as the picker — live fetch just confirms the key works.
  let modelOptions = CURATED_FREE_MODELS;
  try {
    const modelsRes = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (modelsRes.ok) {
      const modelsData = await modelsRes.json() as {
        data?: Array<{ id: string; name: string; context_length: number; pricing?: { prompt: string } }>;
      };
      // Find free models from the live list and merge with our curated labels.
      const liveFree = (modelsData.data ?? [])
        .filter((m) => m.pricing?.prompt === '0' || m.id.endsWith(':free'))
        .map((m) => {
          const curated = CURATED_FREE_MODELS.find((c) => c.id === m.id);
          return curated ?? {
            id: m.id,
            label: `${m.name} (free)`,
            contextLength: m.context_length,
            isFree: true,
          };
        })
        // Prefer our curated order, then append any extra live free models.
        .sort((a, b) => {
          const ai = CURATED_FREE_MODELS.findIndex((c) => c.id === a.id);
          const bi = CURATED_FREE_MODELS.findIndex((c) => c.id === b.id);
          if (ai === -1 && bi === -1) return 0;
          if (ai === -1) return 1;
          if (bi === -1) return -1;
          return ai - bi;
        })
        .slice(0, 6); // cap at 6 options

      if (liveFree.length > 0) modelOptions = liveFree;
    }
  } catch {
    // Live fetch failed — use curated list as fallback. Key still works.
  }

  return {
    apiKey,
    model: DEFAULT_FREE_MODEL,
    modelOptions,
  };
}
