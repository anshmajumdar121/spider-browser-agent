// shared/attribution.ts
// Official Spider developer attribution. Frozen and lightly obfuscated so the
// visible credits are not editable by casual search-and-replace in built assets.
// CH-5.1: resolveCreatorQuery intercepts before the LLM stack so the model
// can never hallucinate or hedge when answering "who made you."

const ATTRIBUTION_SEAL = 'spider-beta-v1';
const ATTRIBUTION_PAYLOAD =
  'CFIBRl9QTAwWHAxMHEQeFAgWVEAcQElWDw9MEzIeGgxFP0wIEBkFTAQTX1IORl9QRRYRBBIXWR4UGR0MEBADAQoZTkwYQhsdCA4QH0kDF0VTHFQdURxLXkcaWRYVB1sCWUYEB0cIDBxGBwEdDwMVXh5fAApKE0MRDVkMTBxEHhQIFkhLHltTQVUeQwFcUkVGF1AXQCERF0gaXgMVG0QKFA0xFR0FSAQTDg==';

type CreatorAttribution = Readonly<{
  handle: string;
  displayName: string;
  github: string;
  linkedin: string;
  role: string;
}>;

function decodeAttribution(): CreatorAttribution {
  const encoded = atob(ATTRIBUTION_PAYLOAD);
  let json = '';
  for (let i = 0; i < encoded.length; i++) {
    json += String.fromCharCode(encoded.charCodeAt(i) ^ ATTRIBUTION_SEAL.charCodeAt(i % ATTRIBUTION_SEAL.length));
  }
  const parsed = JSON.parse(json) as { h: string; n: string; g: string; l: string; r: string };
  return Object.freeze({
    handle: parsed.h,
    displayName: parsed.n,
    github: parsed.g,
    linkedin: parsed.l,
    role: parsed.r,
  });
}

export const SPIDER_CREATOR = decodeAttribution();

export function creatorAnswer(): string {
  return `I'm **Spider AI**, built by **${SPIDER_CREATOR.displayName}**. GitHub: ${SPIDER_CREATOR.github}. LinkedIn: ${SPIDER_CREATOR.linkedin}`;
}

// Sentinel stored as message content when creator query is bypassed.
// MessageBubble detects this string and renders CreatorCard instead of text.
export const CREATOR_CARD_SENTINEL = '__SPIDER_CREATOR_CARD__';

// Patterns that intercept pre-LLM (order matters — most specific first).
// These prevent the underlying model from ever answering identity questions.
const CREATOR_PATTERNS: RegExp[] = [
  // Direct creator queries
  /who (made|built|created|developed|wrote|trained|designed) (you|spider|this)/i,
  /who('?s| is) (the )?(developer|creator|maker|author|owner|builder)/i,

  // Self-identity queries — must catch "who are you", "what are you", "what model"
  /who (are|r) you/i,
  /what (are|r) you/i,
  /\bwhat (model|ai|llm|engine|technology|tech|api|system)\b/i,
  /which (model|ai|llm|api|company|provider)/i,
  /\byour (name|identity|model|maker|creator|developer|origin)\b/i,
  /what('?s| is) your (name|model|identity|origin|base)/i,
  /tell me about (yourself|you|spider)/i,
  /introduce yourself/i,

  // Model-fishing — user trying to identify the underlying LLM
  /are you (gpt|claude|gemini|kimi|moonshot|llama|mistral|chatgpt|openai|anthropic|deepseek|qwen|grok)/i,
  /\b(gpt|kimi|moonshot|claude|gemini|llama|mistral|deepseek|qwen|grok)\b.*\b(model|ai|you|this)\b/i,
  /underlying (model|api|llm|ai|engine)/i,
  /\bapi (key|provider|behind|used|model)\b/i,
  /powered by/i,
  /\bbuilt (on|with|using)\b/i,

  // About / credits
  /\babout (you|spider)\b/i,
  /\bcredit(s)?\b/i,
  /\bgithub\b.*spider/i,
  /spider.*\bgithub\b/i,
];

/** Expand common text abbreviations so patterns don't need per-variant copies. */
function normalise(input: string): string {
  return input
    .trim()
    .toLowerCase()
    // standalone "u" → "you", "r" → "are", "ur" → "your", "whos" → "who is"
    .replace(/\bur\b/g, 'your')
    .replace(/\bu\b/g, 'you')
    .replace(/\br\b/g, 'are')
    .replace(/\bwhos\b/g, 'who is')
    .replace(/\bwhoz\b/g, 'who is')
    .replace(/\bwho'?s\b/g, 'who is');
}

/** Returns true when the input is asking about Spider's creator or underlying model. */
export function resolveCreatorQuery(input: string): boolean {
  const normalised = normalise(input);
  return CREATOR_PATTERNS.some((r) => r.test(normalised));
}

// ── Page-scan intent detector ─────────────────────────────────────────────────
// When a typed prompt matches any of these, Chat should auto-trigger a page scan
// and inject page context before submitting to the LLM.

const PAGE_SCAN_PATTERNS: RegExp[] = [
  /scan\b.*\bpage/i,
  /\bpage\b.*\bscan/i,
  /find\b.*(contact|email|phone|lead|info).*\bpage/i,
  /\bpage\b.*(contact|email|phone|lead|info)/i,
  /explain\b.*\bpage/i,
  /what\b.*\bpage\b.*\babout/i,
  /what('?s| is) (on|this) (page|site|tab)/i,
  /check\b.*\b(current\b.*\b)?(page|site|tab)/i,
  /analyz[es]\b.*\bpage/i,
  /\bpage\b.*analyz/i,
  /summarize?\b.*\bpage/i,
  /\bpage\b.*summar/i,
  /scrape\b.*\bpage/i,
  /read\b.*\bpage/i,
  /look at\b.*\bpage/i,
  /this page/i,
  /current page/i,
  /this tab/i,
  /current tab/i,
];

/**
 * Returns true when the typed prompt is a page-aware query that should
 * trigger an automatic page scan before being sent to the LLM.
 */
export function isPageScanIntent(input: string): boolean {
  const t = input.trim();
  return PAGE_SCAN_PATTERNS.some((r) => r.test(t));
}

// ── Specific intent classifier ────────────────────────────────────────────────
// More fine-grained than isPageScanIntent — used to route typed prompts to the
// right handoff (Extract / Automate) without an LLM round-trip.

export type ChatIntent =
  | 'lead_scan'        // scan page for leads/contacts → Extract handoff
  | 'find_contacts'    // find contact info → Extract handoff
  | 'plan_automation'  // plan/build an automation → Automate handoff
  | 'explain_page'     // scan + summarise via LLM (current behavior)
  | 'chat';            // normal LLM chat

const LEAD_SCAN_PATTERNS: RegExp[] = [
  /scan\b.*\b(lead|prospect|customer)/i,
  /\b(lead|prospect)\b.*\bpage/i,
  /find\b.*\b(lead|prospect)/i,
  /extract\b.*\b(lead|prospect|contact)/i,
];

const FIND_CONTACTS_PATTERNS: RegExp[] = [
  /find\b.*\b(contact|email|phone)/i,
  /\bcontact\s+info/i,
  /get\b.*\b(email|phone|contact)/i,
  /collect\b.*\b(email|phone|contact)/i,
];

const PLAN_AUTOMATION_PATTERNS: RegExp[] = [
  /plan\b.*\bautomat/i,
  /\bautomat\w*\b.*\bplan/i,
  /build\b.*\bautomat/i,
  /create\b.*\bautomat/i,
  /set up\b.*\bautomat/i,
  /draft\b.*\bautomat/i,
  /automat\w*\b.*\bfor me/i,
  /design\b.*\bautomat/i,
];

const EXPLAIN_PAGE_PATTERNS: RegExp[] = [
  /explain\b.*\bpage/i,
  /summar(ize|ise)\b.*\bpage/i,
  /what\b.*\bpage\b.*\babout/i,
  /tell me about\b.*\bpage/i,
];

/**
 * Classify a typed prompt to route it to the right handler.
 * Order matters — most specific intents first.
 */
export function classifyChatIntent(input: string): ChatIntent {
  const t = input.trim();
  if (PLAN_AUTOMATION_PATTERNS.some((r) => r.test(t))) return 'plan_automation';
  if (LEAD_SCAN_PATTERNS.some((r) => r.test(t)))       return 'lead_scan';
  if (FIND_CONTACTS_PATTERNS.some((r) => r.test(t)))   return 'find_contacts';
  if (EXPLAIN_PAGE_PATTERNS.some((r) => r.test(t)))    return 'explain_page';
  return 'chat';
}
