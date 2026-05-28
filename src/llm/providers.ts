// llm/providers.ts
// Pre-baked provider configurations the user can pick from.
// Adding a new provider is one entry in this array — nothing else changes.

import type { Provider } from '../shared/types';

export const PROVIDERS: Provider[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'openai/gpt-4o-mini',
    modelPresets: [
      'openai/gpt-4o-mini',
      'openai/gpt-4o',
      'anthropic/claude-3-5-sonnet',
      'anthropic/claude-3-haiku',
      'google/gemini-flash-1.5',
      'meta-llama/llama-3.1-8b-instruct:free',
      'mistralai/mistral-7b-instruct:free',
    ],
    auth: 'bearer',
    hint: 'Get a free key at openrouter.ai — access 200+ models with one key.',
  },
  {
    id: 'groq',
    label: 'Groq',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'llama-3.3-70b-versatile',
    modelPresets: [
      'llama-3.3-70b-versatile',
      'llama-3.1-8b-instant',
      'mixtral-8x7b-32768',
      'gemma2-9b-it',
    ],
    auth: 'bearer',
    hint: 'Free tier at console.groq.com — fast inference on open models.',
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
    defaultModel: 'meta/llama-3.3-70b-instruct',
    modelPresets: [
      // Text models
      'meta/llama-3.3-70b-instruct',
      'meta/llama-3.1-8b-instruct',
      'mistralai/mistral-7b-instruct-v0.3',
      'google/gemma-2-9b-it',
      // Vision-capable models (can see browser screenshots)
      'nvidia/llama-3.2-11b-vision-instruct',
      'microsoft/phi-3-vision-128k-instruct',
      'adept/fuyu-8b',
    ],
    auth: 'bearer',
    hint: 'Free credits at build.nvidia.com — GPU-accelerated inference.',
  },
  {
    id: 'google',
    label: 'Google AI Studio',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    defaultModel: 'gemini-2.0-flash',
    modelPresets: [
      'gemini-2.0-flash',
      'gemini-1.5-flash',
      'gemini-1.5-pro',
    ],
    auth: 'bearer',
    hint: 'Free API key at aistudio.google.com — Gemini models.',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    modelPresets: ['gpt-4o-mini', 'gpt-4o', 'gpt-4-turbo', 'gpt-3.5-turbo'],
    auth: 'bearer',
    hint: 'platform.openai.com → API keys',
  },
  {
    id: 'azure',
    label: 'Microsoft Azure AI',
    // User's endpoint varies per resource — they paste it in setup.
    // Format: https://{resource}.services.ai.azure.com/models/chat/completions?api-version=2024-05-01-preview
    endpoint: '',
    defaultModel: 'Kimi-K2.6',
    modelPresets: [
      'Kimi-K2.6',
      'Phi-4',
      'Phi-3.5-MoE-instruct',
      'Mistral-large-2411',
      'Llama-3.3-70B-Instruct',
      'DeepSeek-R1',
      'Meta-Llama-3.1-405B-Instruct',
      'gpt-4o',
      'gpt-4o-mini',
    ],
    auth: 'bearer',
    hint: 'Azure AI Foundry → your deployment → copy endpoint URL + API key.',
  },
  {
    id: 'together',
    label: 'Together AI',
    endpoint: 'https://api.together.xyz/v1/chat/completions',
    defaultModel: 'meta-llama/Llama-3-8b-chat-hf',
    modelPresets: [
      'meta-llama/Llama-3-8b-chat-hf',
      'meta-llama/Llama-3-70b-chat-hf',
      'mistralai/Mixtral-8x7B-Instruct-v0.1',
      'google/gemma-2-9b-it',
    ],
    auth: 'bearer',
    hint: 'api.together.ai → Settings → API Keys',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (local)',
    endpoint: 'http://localhost:1234/v1/chat/completions',
    defaultModel: 'local-model',
    modelPresets: [],
    auth: 'bearer',
    hint: 'Start a local server in LM Studio, then paste any model name.',
  },
  {
    id: 'ollama',
    label: 'Ollama (local)',
    endpoint: 'http://localhost:11434/v1/chat/completions',
    defaultModel: 'llama3',
    modelPresets: ['llama3', 'mistral', 'gemma2', 'phi3', 'qwen2'],
    auth: 'bearer',
    hint: 'Run `ollama serve` locally. No API key needed — leave blank.',
  },
  {
    id: 'freemodel',
    label: 'FreeModel.dev',
    endpoint: 'https://api.freemodel.dev/v1/chat/completions',
    defaultModel: 'claude-sonnet-4-5',
    modelPresets: [
      // Claude family (Anthropic) — free via FreeModel
      'claude-t0',
      'claude-opus-4-5',
      'claude-sonnet-4-5',
      'claude-haiku-3-5',
      // OpenAI family — free via FreeModel
      'gpt-4.1',
      'gpt-4.1-mini',
      'gpt-4o',
      'gpt-4o-mini',
      'gpt-4-turbo',
      // Other popular models
      'o3-mini',
      'o1-mini',
    ],
    auth: 'bearer',
    hint: 'Free API at freemodel.dev — Claude + OpenAI models, no billing required.',
  },
  {
    id: 'bedrock',
    label: 'Amazon Bedrock',
    // User sets their own regional endpoint via an OpenAI-compatible proxy
    // (Bedrock Access Gateway or LiteLLM). Format:
    //   https://bedrock-gateway.{your-domain}/v1/chat/completions
    endpoint: '',
    defaultModel: 'anthropic.claude-3-5-sonnet-20241022-v2:0',
    modelPresets: [
      // Anthropic Claude via Bedrock
      'anthropic.claude-opus-4-0',
      'anthropic.claude-sonnet-4-5',
      'anthropic.claude-3-5-sonnet-20241022-v2:0',
      'anthropic.claude-3-5-haiku-20241022-v1:0',
      // Amazon Nova
      'amazon.nova-pro-v1:0',
      'amazon.nova-lite-v1:0',
      'amazon.nova-micro-v1:0',
      // Meta Llama via Bedrock
      'meta.llama3-1-70b-instruct-v1:0',
      'meta.llama3-1-8b-instruct-v1:0',
      // Mistral via Bedrock
      'mistral.mistral-large-2402-v1:0',
      'mistral.mixtral-8x7b-instruct-v0-1',
    ],
    auth: 'bearer',
    hint: 'Requires Bedrock Access Gateway or LiteLLM proxy. Paste your gateway URL + API key.',
  },
  {
    id: 'custom',
    label: 'Custom endpoint',
    endpoint: '',
    defaultModel: '',
    modelPresets: [],
    auth: 'bearer',
    hint: 'Any OpenAI-compatible /v1/chat/completions endpoint.',
  },
];

export interface QuickProvider {
  id: string;
  label: string;
  tagline: string;
  signupUrl: string;
  endpoint: string;           // fixed URL, or '' when user must supply their own
  endpointPlaceholder?: string; // shown as placeholder when authType === 'endpoint+key'
  defaultModel: string;
  freeModels: Array<{ id: string; label: string }>;
  color: { from: string; to: string };
  authType: 'oauth' | 'api-key' | 'endpoint+key'; // 'endpoint+key' = user pastes both URL and key
}

export const QUICK_PROVIDERS: QuickProvider[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    tagline: 'One-click login, 10+ free models',
    signupUrl: 'https://openrouter.ai',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    freeModels: [
      { id: 'meta-llama/llama-3.3-70b-instruct:free', label: 'Llama 3.3 70B' },
      { id: 'deepseek/deepseek-r1:free', label: 'DeepSeek R1' },
      { id: 'google/gemini-2.0-flash-exp:free', label: 'Gemini 2.0 Flash' },
      { id: 'mistralai/mistral-7b-instruct:free', label: 'Mistral 7B' },
    ],
    color: { from: '#6d28d9', to: '#7c3aed' },
    authType: 'oauth',
  },
  {
    id: 'groq',
    label: 'Groq',
    tagline: 'Blazing fast, free tier included',
    signupUrl: 'https://console.groq.com/keys',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'llama-3.3-70b-versatile',
    freeModels: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B' },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B' },
      { id: 'mixtral-8x7b-32768', label: 'Mixtral 8x7B' },
      { id: 'gemma2-9b-it', label: 'Gemma 2 9B' },
    ],
    color: { from: '#f97316', to: '#ea580c' },
    authType: 'api-key',
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    tagline: 'Free credits, GPU-powered inference',
    signupUrl: 'https://build.nvidia.com',
    endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
    defaultModel: 'meta/llama-3.3-70b-instruct',
    freeModels: [
      // Text-only models
      { id: 'meta/llama-3.3-70b-instruct',          label: 'Llama 3.3 70B' },
      { id: 'meta/llama-3.1-8b-instruct',           label: 'Llama 3.1 8B (fast)' },
      { id: 'mistralai/mistral-7b-instruct-v0.3',   label: 'Mistral 7B' },
      // Vision-capable models — can read browser screenshots
      { id: 'nvidia/llama-3.2-11b-vision-instruct', label: 'Llama 3.2 11B Vision 👁️' },
      { id: 'microsoft/phi-3-vision-128k-instruct', label: 'Phi-3 Vision 👁️' },
    ],
    color: { from: '#16a34a', to: '#15803d' },
    authType: 'api-key',
  },
  {
    id: 'google',
    label: 'Google AI Studio',
    tagline: 'Free Gemini API access + vision',
    signupUrl: 'https://aistudio.google.com/apikey',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    defaultModel: 'gemini-2.0-flash',
    freeModels: [
      { id: 'gemini-2.0-flash',   label: 'Gemini 2.0 Flash 👁️' },
      { id: 'gemini-1.5-flash',   label: 'Gemini 1.5 Flash 👁️' },
      { id: 'gemini-1.5-pro',     label: 'Gemini 1.5 Pro 👁️' },
    ],
    color: { from: '#2563eb', to: '#1d4ed8' },
    authType: 'api-key',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    tagline: 'GPT-4o — best vision + reasoning',
    signupUrl: 'https://platform.openai.com/api-keys',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    freeModels: [
      { id: 'gpt-4o-mini', label: 'GPT-4o Mini 👁️ (cheapest)' },
      { id: 'gpt-4o',      label: 'GPT-4o 👁️ (best vision)' },
    ],
    color: { from: '#059669', to: '#047857' },
    authType: 'api-key',
  },
  {
    id: 'azure',
    label: 'Microsoft Azure AI',
    tagline: 'Kimi K2.6, Phi-4, DeepSeek & more',
    signupUrl: 'https://ai.azure.com',
    // Endpoint is user-specific — left empty; user pastes their own.
    endpoint: '',
    endpointPlaceholder:
      'https://{resource}.services.ai.azure.com/models/chat/completions?api-version=2024-05-01-preview',
    defaultModel: 'Kimi-K2.6',
    freeModels: [
      { id: 'Kimi-K2.6',                   label: 'Kimi K2.6 — Moonshot (default)' },
      { id: 'Phi-4',                        label: 'Phi-4 — Microsoft, compact' },
      { id: 'Phi-3.5-MoE-instruct',         label: 'Phi-3.5 MoE — fast & efficient' },
      { id: 'Mistral-large-2411',           label: 'Mistral Large 2411' },
      { id: 'Llama-3.3-70B-Instruct',       label: 'Llama 3.3 70B' },
      { id: 'DeepSeek-R1',                  label: 'DeepSeek R1 — reasoning' },
      { id: 'Meta-Llama-3.1-405B-Instruct', label: 'Llama 3.1 405B — most capable' },
    ],
    color: { from: '#0078d4', to: '#005ba1' },
    authType: 'endpoint+key',
  },
  {
    id: 'freemodel',
    label: 'FreeModel.dev',
    tagline: 'Free Claude + GPT, no billing',
    signupUrl: 'https://freemodel.dev',
    endpoint: 'https://api.freemodel.dev/v1/chat/completions',
    defaultModel: 'claude-sonnet-4-5',
    freeModels: [
      { id: 'claude-t0',         label: 'Claude T0 (free tier) 👁️' },
      { id: 'claude-opus-4-5',   label: 'Claude Opus 4.5 👁️' },
      { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5 👁️ (default)' },
      { id: 'claude-haiku-3-5',  label: 'Claude Haiku 3.5 👁️ (fast)' },
      { id: 'gpt-4.1',           label: 'GPT-4.1 👁️' },
      { id: 'gpt-4.1-mini',      label: 'GPT-4.1 Mini 👁️ (fast)' },
      { id: 'gpt-4o',            label: 'GPT-4o 👁️' },
      { id: 'gpt-4o-mini',       label: 'GPT-4o Mini 👁️' },
      { id: 'o3-mini',           label: 'o3-mini (reasoning)' },
    ],
    color: { from: '#7c3aed', to: '#5b21b6' },
    authType: 'api-key',
  },
  {
    id: 'bedrock',
    label: 'Amazon Bedrock',
    tagline: 'Claude, Nova, Llama via AWS',
    signupUrl: 'https://aws.amazon.com/bedrock/',
    endpoint: '',
    endpointPlaceholder: 'https://your-bedrock-gateway.example.com/v1/chat/completions',
    defaultModel: 'anthropic.claude-3-5-sonnet-20241022-v2:0',
    freeModels: [
      { id: 'anthropic.claude-opus-4-0',                   label: 'Claude Opus 4 👁️' },
      { id: 'anthropic.claude-sonnet-4-5',                 label: 'Claude Sonnet 4.5 👁️' },
      { id: 'anthropic.claude-3-5-sonnet-20241022-v2:0',   label: 'Claude 3.5 Sonnet v2 👁️' },
      { id: 'anthropic.claude-3-5-haiku-20241022-v1:0',    label: 'Claude 3.5 Haiku 👁️ (fast)' },
      { id: 'amazon.nova-pro-v1:0',                        label: 'Amazon Nova Pro 👁️' },
      { id: 'amazon.nova-lite-v1:0',                       label: 'Amazon Nova Lite' },
      { id: 'meta.llama3-1-70b-instruct-v1:0',             label: 'Llama 3.1 70B' },
      { id: 'mistral.mistral-large-2402-v1:0',             label: 'Mistral Large' },
    ],
    color: { from: '#f59e0b', to: '#d97706' },
    authType: 'endpoint+key',
  },
];

export function getProvider(id: string): Provider {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[PROVIDERS.length - 1];
}
