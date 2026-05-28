# Spider — The Transparent Open Source Browser Agent for Chrome

> **An open source AI browser agent that shows you every step, verifies every action, and delivers a clear final report — instead of just saying "done."**

[![Status](https://img.shields.io/badge/status-Beta_v1-f59e0b?style=flat-square)](https://github.com/anshmajumdar121/spider-browser-agent)
[![Chrome MV3](https://img.shields.io/badge/platform-Chrome_MV3-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/mv3/)
[![TypeScript](https://img.shields.io/badge/language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/ui-React_18-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](LICENSE)
[![BYOK](https://img.shields.io/badge/BYOK-11_providers-a855f7?style=flat-square)](#supported-llm-providers)

---

**Spider** is a free, open source Chrome extension browser agent. It lives in the Chrome side panel and helps you automate browser workflows, extract structured data, and understand any webpage — using your own LLM API key with 11 supported providers including OpenAI, Claude, Gemini, Groq, and local models via Ollama or LM Studio.

The key difference from every other AI browser automation tool: **Spider shows its work.** You see the plan before it runs, every action as it happens, a verification result per step, and a structured final report at the end. No black box. No vague "task complete."

> **Beta v1 Notice:** Core features are working and the extension is usable today. Continuation reliability, coding challenge flows, and the learning system are actively being improved. A stable production release is coming soon.

---

## Why Spider

Most AI browser agents either run invisibly or give you no way to verify what actually happened. If an agent clicks a button, fills a form, or submits something on your behalf, you deserve to know:

- What it understood from your request
- What plan it followed
- What actions it actually executed
- What it verified on the page
- What it could not confirm
- What you should do next

Spider is built around that principle. Transparency is not a secondary feature — it is the entire product.

---

## Comparison

| Feature | Spider | Nanobrowser | Browser-Use | Skyvern |
|---|---|---|---|---|
| Type | Chrome Extension | Chrome Extension | Python library | Cloud service |
| Install | Load unpacked | Web Store | `pip install` | Docker / SaaS |
| Transparent step feed | ✅ | ❌ | ❌ | Partial |
| Per-step verification | ✅ | ❌ | ❌ | ❌ |
| Structured final report | ✅ | ❌ | ❌ | Partial |
| Continue / Retry / Repeat | ✅ | ❌ | ❌ | ❌ |
| Risk classification | ✅ | ❌ | ❌ | ❌ |
| BYOK (bring your own key) | ✅ 11 providers | ✅ | ✅ | ❌ |
| Local model support | ✅ Ollama + LM Studio | Partial | ✅ | ❌ |
| No server required | ✅ | ✅ | ❌ | ❌ |
| Open source | ✅ | ✅ | ✅ | ✅ |

---

## Features

### Chat Tab — Page-aware conversation

Ask questions about any open page. Spider reads the current page content and responds in a structured format with **Spider Sense**, **Web Trace**, and **Next Move** sections. Tables and structured data render properly — not as raw pipe text.

Example prompts:
- `What is this page about?`
- `Find all contact information on this page.`
- `Make a table from the pricing section.`
- `Summarize the key points.`

---

### Automate Tab — Transparent multi-step browser tasks

Give Spider a task in plain language. It observes the page, selects a playbook, builds a plan, executes browser actions, and verifies each step. The UI shows:

- Live screenshot of the current browser frame
- Active task description and plan summary
- Step-by-step action feed with per-step verification status
- Tool call progress indicators
- Structured final report card
- Continue, Retry, or Repeat action buttons

Example tasks:
- `Solve this LeetCode challenge.`
- `Fill out the contact form with my details.`
- `Find the pricing table and extract it as structured data.`
- `Navigate to the docs section and summarize the getting started guide.`

---

### Extract Tab — Structured data extraction

Dedicated extraction mode for read-focused workflows. Extract contacts, links, leads, tables, and structured page content. Separate from Automate because extraction does not require clicking, typing, or navigation.

---

### Transparent Final Reports

Every automation run ends with a structured breakdown:

```
Task requested       →  what you asked
What Spider tried    →  actions taken
What worked          →  verified outcomes  
What failed          →  unverified or failed steps
Current state        →  where the page is now
Suggested next step  →  what you should do
Post-run action      →  Continue / Retry / Repeat
```

---

### Step Verification

Spider distinguishes between an action *executing* and an action *succeeding*. A click can fire without the page responding. Each step is recorded as:

| Status | Meaning |
|---|---|
| `verified` | Outcome confirmed on the page |
| `uncertain` | Action ran, outcome unclear |
| `failed` | Action failed or produced an error |
| `skipped` | Step was bypassed |
| `pending` | Not yet executed |

---

### Risk Classification

Actions are classified as **low**, **medium**, or **high** risk. High-risk actions — passwords, payments, deletions, form submissions, publishing, deployments — are flagged. The roadmap includes mandatory user confirmation before any high-risk action runs.

---

### Continue, Retry, Repeat

Three distinct post-run behaviors, because "continue" and "retry" are not the same thing:

- **Continue** — task is incomplete, keep working from current page state
- **Retry** — task failed due to timeout or error, run it again cleanly
- **Repeat** — task succeeded, run the same task again (recurring workflows)

---

### Coding Challenge Support

Spider has specialized handling for browser-based coding platforms with a stricter lifecycle: read instructions → inspect existing code → write solution → run tests → read output → fix errors → submit only with visible evidence of success.

Supported platforms: Edabit · LeetCode · HackerRank · Codewars · CodeSignal · Coderbyte · Exercism · Replit · StackBlitz · CodeSandbox · github.dev

---

## Supported LLM Providers

Spider works with any OpenAI-compatible endpoint. No vendor lock-in. Bring your own key.

| Provider | Free Tier | Notes |
|---|---|---|
| **OpenRouter** | ✅ 10+ free models | OAuth login, 200+ models including DeepSeek R1, Gemini Flash |
| **Groq** | ✅ | Fastest open-model inference available |
| **Google AI Studio** | ✅ | Gemini 2.0 Flash, 1.5 Pro — vision capable |
| **NVIDIA NIM** | ✅ Free credits | GPU-accelerated, includes vision models |
| **FreeModel.dev** | ✅ | Free Claude + GPT access, no billing required |
| **OpenAI** | Paid | GPT-4o, GPT-4o Mini |
| **Microsoft Azure AI** | Paid | Kimi K2.6, Phi-4, DeepSeek R1, Llama 3.1 405B |
| **Together AI** | Paid | Llama, Mixtral, Gemma |
| **Amazon Bedrock** | Paid | Claude, Nova, Llama via AWS |
| **LM Studio** | ✅ Local | No API key — run models fully on your machine |
| **Ollama** | ✅ Local | `ollama serve` — full offline operation, no data leaves your device |

---

## Architecture

Spider uses Chrome Manifest V3 and is split into four execution contexts:

```
src/
├── agent/          ← automation loop, planner, step verifier, risk classifier,
│                     final report generator, playbook selector, CDP bridge
├── background/     ← service worker — central runtime, event bridge, scheduling
├── sidepanel/      ← React 18 UI — Chat, Automate, Extract tabs + all components
├── content/        ← content scripts — DOM interaction, element inspection, overlays
├── llm/            ← provider config, model calls, streaming, tool schemas, prompts
├── extract/        ← field extraction, pattern detection, markdown conversion
├── selectors/      ← element fingerprinting and relocating across page changes
├── learning/       ← [Beta] trace storage, offline learning, policy store
├── shared/         ← types, messages, DB helpers
└── utils/          ← automate store, task bus, result formatter
```

### Automation loop

```
User gives task
  → Attach to active tab
  → Observe page (DOM snapshot + screenshot + visible text)
  → Select playbook  (coding / form / research / navigation / extract / generic)
  → Ask model to build plan
  → Execute action batch via browser tools
  → Verify each step outcome
  → Update evidence log
  → Re-plan if needed
  → Generate structured final report
  → Show Continue / Retry / Repeat
```

---

## Tech Stack

| Area | Technology |
|---|---|
| Language | TypeScript 5 |
| UI Framework | React 18 |
| Build Tool | Vite 5 + CRXJS |
| Styling | Tailwind CSS 3 |
| Animation | Framer Motion 11 |
| Icons | Lucide React |
| Extension Platform | Chrome MV3 |
| Browser Automation | Chrome DevTools Protocol + Chrome APIs |
| LLM Interface | OpenAI-compatible chat completions |
| Storage | Chrome Storage + IndexedDB |

---

## Setup

### Requirements

- Node 18.18 or newer
- Chrome 116 or newer
- npm
- An API key from any supported provider (or Ollama running locally — completely free)

### Install and Build

```bash
git clone https://github.com/anshmajumdar121/spider-browser-agent.git
cd spider-browser-agent
npm install
npm run build
```

### Load in Chrome

1. Open Chrome and go to `chrome://extensions`
2. Enable **Developer Mode** (toggle, top right)
3. Click **Load unpacked**
4. Select the `dist/` folder — not the project root

After every rebuild, click the reload icon next to Spider in `chrome://extensions`, then close and reopen the side panel.

### Development watch mode

```bash
npm run dev
```

Rebuilds automatically on every file save.

### Type check

```bash
npm run typecheck
```

---

## Quick Start

1. Load the extension and open any webpage in Chrome
2. Click the Spider icon to open the side panel
3. Go to **Settings** → connect a provider (OpenRouter recommended — one OAuth login, 10+ free models, no billing)
4. Open the **Chat** tab and ask something about the current page
5. Open the **Automate** tab and give Spider a task

---

## Project Structure

```
spider-browser-agent/
├── public/
│   ├── manifest.json              ← Chrome extension manifest (MV3)
│   └── icons/
├── src/
│   ├── agent/
│   │   ├── loop.ts                ← Main automation loop
│   │   ├── finalReport.ts         ← Structured final report generation
│   │   ├── riskClassifier.ts      ← Action risk classification
│   │   ├── stepVerifier.ts        ← Per-step outcome verification
│   │   └── playbooks.ts           ← Task playbook selection
│   ├── background/index.ts        ← Service worker, central event hub
│   ├── sidepanel/
│   │   ├── App.tsx                ← Side panel shell and tab navigation
│   │   └── components/
│   │       ├── RunBundle.tsx      ← Automation run card + Continue/Retry/Repeat
│   │       ├── StepFeed.tsx       ← Step action timeline
│   │       └── MessageBubble.tsx  ← Chat message rendering
│   ├── content/                   ← DOM interaction scripts
│   ├── llm/
│   │   ├── providers.ts           ← All 11 provider configurations
│   │   └── client.ts
│   ├── extract/                   ← Data extraction engine
│   └── learning/                  ← [Beta] Trace and policy storage
├── package.json
├── vite.config.ts
└── tsconfig.json
```

---

## Common Development Notes

**Changes not appearing after editing source:**
1. Run `npm run build`
2. Go to `chrome://extensions` and click the reload icon on Spider
3. Close and reopen the side panel

**Extension icon not updating:**
Remove the unpacked extension from `chrome://extensions`, then load `dist/` again. Chrome caches extension icons aggressively.

**Old automation cards showing stale text:**
Old runs are persisted in Chrome storage. Start a fresh run after reloading.

---

## Current Limitations (Beta v1)

- Some models time out during complex planning phases
- Dynamic single-page apps may need multiple observation snapshots before the agent has enough context
- CAPTCHA, 2FA, and login flows require human intervention
- Continuation works best when page state has not changed significantly between runs
- Step verification is heuristic — not every site provides clean success signals
- The learning system is experimental and off by default
- Some coding platforms handle test execution in ways that are hard to verify automatically

---

## Roadmap

**Near-term**
- Improved task continuation across page changes
- Plan preview before execution starts
- More reliable coding challenge completion
- Stronger model timeout handling
- Extract workflow improvements

**Medium-term**
- Reusable saved workflow templates
- Multi-page research flows
- Site-specific memory
- Mandatory pre-confirmation for high-risk actions
- Team-shared automation library

**Long-term**
- GitHub issue and code review assistance
- PR readiness reports
- Local file + GitHub integration with human approval
- Full browser-native AI coworker for research, coding, and repetitive web workflows

---

## Security and Privacy

Spider operates entirely inside your browser. Your API keys are stored in Chrome's local storage and never leave your device. Page content is sent to your chosen LLM provider only when you run a task, and only the content needed for that task.

Spider avoids reading password fields and is designed to pause before high-risk actions. Full security and privacy notes are in [docs/SPIDER_BETA_V1_OVERVIEW.md](docs/SPIDER_BETA_V1_OVERVIEW.md).

---

## Contributing

Spider is open source and contributions are welcome. The codebase is TypeScript throughout — no Python, no native code, no server required.

If you find a bug, open an issue with:
- The page URL (if shareable)
- The task you gave Spider
- The step or output where it went wrong

---

## Creator

Built by **Ansh Majumdar**

- GitHub: [@anshmajumdar121](https://github.com/anshmajumdar121)
- LinkedIn: [ansh-majumdar-939654350](https://www.linkedin.com/in/ansh-majumdar-939654350/)

---

## License

MIT — free to use, fork, and build on.

---

*Spider Beta v1 — transparent open source AI browser agent for Chrome. See the plan. See every step. Trust the result.*
