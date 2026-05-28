# Spider Beta v1

Transparent AI browser automation and extraction for Chrome.

Spider is a Chrome extension that turns a browser page into a shared workspace for an AI assistant. The goal is to help users read pages, understand web tasks, extract useful information, and automate browser workflows while keeping the process visible, explainable, and controllable.

This document is written as a GitHub-ready product and technical overview. It is meant for people who have not seen the project before and need to understand what Spider is, what it does, how it works, what language and tools it uses, and what is still in beta.

## Current Status

Spider is currently in Beta v1.

This means:

- The main extension structure is working.
- The side panel experience exists.
- Chat, Automate, and Extract surfaces exist.
- Browser automation is implemented through a visible task loop.
- Final reports and continuation behavior are being improved.
- Some advanced features, especially learning and long-running automation reliability, are still in testing.

Spider is not positioned as a fully polished production assistant yet. It is a working MVP and beta product focused on proving one main idea:

> AI browser automation should not behave like a black box. The user should be able to see what the assistant planned, what it tried, what worked, what failed, and what should happen next.

## Creator

Developer: Ansh Majumdar  
GitHub: https://github.com/anshmajumdar121  
LinkedIn: https://www.linkedin.com/in/ansh-majumdar-939654350/

## Product Idea

Most AI tools either answer questions in chat or automate actions without giving enough context. That creates a trust problem. If an AI clicks buttons, fills forms, changes code, or submits something, the user needs to know what happened.

Spider is designed around transparency.

Instead of only saying "Task complete", Spider should explain:

- What the user asked for
- What Spider understood
- What plan it followed
- What page actions it performed
- What evidence it found
- What was successfully completed
- What could not be verified
- Whether the task should be continued, retried, or repeated

This makes Spider feel less like a generic chatbot and more like an accountable AI coworker inside the browser.

## Main Use Cases

Spider is designed for browser-based work where the user wants help with tasks such as:

- Understanding the current webpage
- Reading and summarizing page content
- Extracting links, contacts, leads, tables, or structured data
- Completing simple browser workflows
- Solving browser-based coding challenges
- Reading instructions and editing web-based code editors
- Running or checking visible results on coding platforms
- Continuing unfinished automation tasks
- Getting a clear final work summary after an automation run

Spider works best for tasks where the browser page is the workspace.

## Core Product Philosophy

Spider follows a task-first model.

The intended task flow is:

```text
Goal -> Observe -> Plan -> Act -> Verify -> Report -> Continue if needed
```

The important difference is that Spider should not only act. It should explain its work.

The product is built around these principles:

1. The assistant should think in tasks, not only chat turns.
2. The assistant should show visible progress.
3. The browser page should be treated as a shared workspace.
4. The final answer should describe what was actually done.
5. The assistant should not claim success without evidence.
6. Long tasks should be continuable instead of simply failing.
7. Sensitive or high-risk actions should be handled carefully.
8. The user should remain in control.

## Features

### 1. Chat Tab

The Chat tab is for page-aware conversation.

The user can ask questions such as:

- "What is this page about?"
- "Make a table from this page."
- "Find the contact information."
- "Summarize this page."
- "Explain the challenge."

The Chat tab can use page context when a scan is available. It responds in a structured Spider format with sections such as:

- Spider Sense
- Web Trace
- Next Move

Recent improvements include rendering markdown tables as real tables in the UI instead of showing raw pipe-table text.

Example:

```markdown
| Section | Details |
|---|---|
| Title | Power Calculator |
| Platform | Edabit |
```

Spider now renders this as a styled table inside the chat response.

### 2. Automate Tab

The Automate tab is for multi-step browser tasks.

The user gives a task in plain language, for example:

```text
Solve this coding challenge.
```

Spider then observes the page, plans actions, and executes browser steps. The UI shows:

- Last frame screenshot
- Current task
- Plan summary
- Step feed
- Tool progress
- Result card
- Final completion brief

The goal is not to hide the automation. The goal is to make the automation visible and understandable.

### 3. Extract Tab

The Extract tab is for structured data extraction.

It is intended for workflows such as:

- Extract contacts
- Extract links
- Extract page data
- Build lead lists
- Convert page content into structured formats

The Extract tab is separate from Automate because extraction is usually a read-focused task, while automation may involve clicking, typing, navigating, editing, and verifying.

### 4. Transparent Final Reports

Spider has a structured final report system.

Instead of only showing:

```text
Task complete
```

Spider tries to show:

- Task requested
- What Spider tried
- What worked
- What failed or could not be verified
- Current state
- Suggested next step
- Whether the next action should be Continue, Retry, or Repeat

This is one of the main differentiators of the product.

### 5. Continue, Retry, and Repeat

Spider separates three different post-run actions:

Continue:

- Used when the task is incomplete.
- The user wants Spider to keep working from the current page state.
- Useful for long workflows or maximum planning-cycle stops.

Retry:

- Used when the task failed.
- The user wants to run the task again because something went wrong.
- Useful for planning timeouts, model errors, or page failures.

Repeat:

- Used when the task completed.
- The user wants to perform the same task again.
- Useful for recurring workflows.

This distinction matters because "continue" and "repeat" are not the same product behavior.

### 6. Trust Spine

Spider includes an early trust-spine system.

The trust spine is the internal structure that helps Spider answer:

- What is the user trying to do?
- What has Spider already done?
- Which steps were verified?
- Which steps were uncertain?
- Which steps failed?
- What evidence exists?
- Why did the task stop?
- What should the user do next?

The current implementation includes fields such as:

- risk tier
- verification status
- evidence note
- final report status
- evidence summary
- post-run action

This is still evolving, but it is the foundation for making Spider more accountable.

### 7. Step Verification

Spider distinguishes between a tool action and a verified outcome.

For example:

- A click may execute successfully.
- But the page may not change.
- Therefore the click is not necessarily a verified success.

Spider uses step verification states:

- verified
- uncertain
- failed
- skipped
- pending

This prevents the assistant from being overly optimistic.

### 8. Risk Classification

Spider includes a deterministic risk classifier.

Actions can be classified as:

- low risk
- medium risk
- high risk

High-risk actions include things such as:

- password fields
- payments
- deletion
- publishing
- deployment
- irreversible actions

The long-term goal is for Spider to pause and ask for user confirmation before sensitive or destructive actions.

### 9. Coding Challenge Support

Spider has special handling for browser-based coding challenges.

It can detect coding platforms such as:

- Edabit
- LeetCode
- HackerRank
- Codewars
- CodeSignal
- Coderbyte
- Exercism
- Replit
- StackBlitz
- CodeSandbox
- github.dev

For coding challenge pages, Spider tries to follow a stricter lifecycle:

1. Read the problem instructions.
2. Inspect the existing code.
3. Write or edit the solution.
4. Run or check tests.
5. Read visible errors or output.
6. Repair if needed.
7. Submit only after visible evidence.
8. Explain the result.

Coding tasks also receive longer planning timeouts because they often require more context and reasoning.

### 10. Learning System

Spider contains a Learning section in beta/testing phase.

The learning system is intended to track automation traces and improve future behavior through local or synced policies.

Current learning-related concepts include:

- run traces
- failure categories
- tool rules
- policy versions
- local trace storage
- offline learning cycle

This feature is marked as Beta or Testing Phase because learning systems need careful privacy handling, reliability testing, and user control.

## Technology Stack

Spider is built as a Chrome MV3 extension.

Main stack:

| Area | Technology |
|---|---|
| Language | TypeScript |
| UI Framework | React 18 |
| Build Tool | Vite |
| Extension Packaging | CRXJS |
| Styling | Tailwind CSS |
| Animation | Framer Motion |
| Icons | Lucide React plus custom Spider mark |
| Browser Platform | Chrome Extension Manifest V3 |
| Automation Layer | Chrome APIs, Content Scripts, Chrome DevTools Protocol helpers |
| LLM Interface | OpenAI-compatible chat completion endpoints |
| Storage | Chrome storage and IndexedDB-style local state patterns |
| Validation | TypeScript compiler |

## Languages Used

The project mainly uses:

- TypeScript for extension logic, UI components, agent loop, stores, and browser tools
- TSX for React components
- CSS and Tailwind classes for visual design
- JSON for manifest and package configuration
- JavaScript or MJS for small scripts

The product itself is not built in Python, Java, C++, or native desktop languages. It is a browser extension built using the web platform.

## Chrome Extension Architecture

Spider uses Manifest V3.

The extension is split into multiple execution areas:

### Background Service Worker

Location:

```text
src/background/
```

Responsibilities:

- central runtime coordination
- settings
- chat streaming
- automation lifecycle
- agent event bridge
- scheduled tasks
- learning trace handling
- communication with side panel

The background service worker is the central hub of the extension.

### Side Panel React App

Location:

```text
src/sidepanel/
```

Responsibilities:

- main user interface
- Chat tab
- Automate tab
- Extract tab
- Settings panel
- final report cards
- step feed
- browser frame preview

The side panel is where the user interacts with Spider.

### Content Scripts

Location:

```text
src/content/
```

Responsibilities:

- interact with the current webpage
- support DOM actions
- highlight or inspect elements
- provide fallback behavior when deeper browser automation is unavailable

### Agent Engine

Location:

```text
src/agent/
```

Responsibilities:

- observe the page
- build an action plan
- execute browser actions
- verify results
- track evidence
- generate final reports
- classify risk
- handle planning cycles
- continue or retry workflows

The agent engine is the heart of Spider's automation system.

### LLM Layer

Location:

```text
src/llm/
```

Responsibilities:

- provider configuration
- model calls
- streaming chat
- tool schemas
- prompt building
- compatibility handling for different providers

Spider is designed to work with OpenAI-compatible providers rather than being locked to only one model provider.

### Learning Layer

Location:

```text
src/learning/
```

Responsibilities:

- trace storage
- policy storage
- offline learning
- sync client concepts
- reward and failure categories

This area is explicitly beta/testing.

## Project Structure

```text
spider-v4-phase2b/
├── public/
│   ├── manifest.json
│   └── icons/
├── scripts/
│   └── generate-spider-icons.mjs
├── src/
│   ├── agent/
│   ├── background/
│   ├── content/
│   ├── extract/
│   ├── hooks/
│   ├── learning/
│   ├── llm/
│   ├── mcp/
│   ├── selectors/
│   ├── shared/
│   ├── sidepanel/
│   ├── types/
│   └── utils/
├── docs/
├── package.json
├── tailwind.config.js
├── tsconfig.json
└── vite.config.ts
```

## Important Source Areas

| File or Folder | Purpose |
|---|---|
| `src/sidepanel/App.tsx` | Main side panel shell and tab navigation |
| `src/sidepanel/components/MessageBubble.tsx` | Chat message rendering and creator/about card |
| `src/sidepanel/components/RunBundle.tsx` | Automation run card, final report footer, Continue/Retry/Repeat |
| `src/sidepanel/components/StepFeed.tsx` | Compact automation step timeline |
| `src/sidepanel/components/Settings.tsx` | Provider connection and learning controls |
| `src/agent/loop.ts` | Main automation loop |
| `src/agent/finalReport.ts` | Final report generation |
| `src/agent/riskClassifier.ts` | Action risk classification |
| `src/agent/stepVerifier.ts` | Step outcome verification |
| `src/agent/playbooks.ts` | Task playbook selection |
| `src/utils/automateStore.ts` | Persisted automation run state |
| `src/shared/attribution.ts` | Locked creator attribution source |
| `public/manifest.json` | Chrome extension manifest |

## How Automation Works

At a high level, the automation loop works like this:

1. User enters a task in the Automate tab.
2. Spider starts a run and attaches to the active tab.
3. Spider observes the page through snapshots, visible text, and screenshots.
4. Spider selects a playbook based on the task and page context.
5. Spider asks the model to create a plan.
6. Spider executes planned tool calls through browser automation.
7. Spider records tool results.
8. Spider verifies steps where possible.
9. Spider updates the UI timeline.
10. Spider generates a final report.
11. The user gets Continue, Retry, or Repeat based on the outcome.

This is the intended loop:

```text
Observe page
  -> Select playbook
  -> Ask model for plan
  -> Execute action batch
  -> Verify step outcomes
  -> Update evidence
  -> Re-plan if needed
  -> Finish with report
```

## Playbooks

Spider uses task playbooks to guide behavior.

Current playbook categories include:

- coding challenge
- form fill
- page research
- shopping task
- navigation task
- drawing or art task
- generic browser task

Playbooks exist because different tasks need different success criteria.

For example:

- A research task may only need the page content to be read.
- A coding challenge needs code to be edited and tests checked.
- A form task may need sensitive submit confirmation.
- A drawing task needs visual verification.

## Evidence and Reports

Spider uses evidence signals to avoid false success claims.

Examples of evidence:

- problem statement was read
- code was written
- tests were run
- tests passed on page
- form was submitted
- page confirmed success
- navigation happened
- step was verified

The final report is built from the task outcome, tool history, and evidence summary.

Report statuses:

- completed
- incomplete
- failed
- stopped

Post-run actions:

- continue
- retry
- repeat

## UI Design Direction

Spider uses a warm amber visual identity with a yellow spider mark.

The current design language includes:

- dark glass-like panels
- amber accent color
- compact operational cards
- visible timeline rows
- monospaced metadata labels
- product-grade sans typography
- beta tags for unfinished areas

Recent branding updates:

- The heading font was changed from a decorative serif to a more professional sans style.
- The extension version label now uses Beta v1.
- The extension icon now uses the yellow Spider logo.
- The Learning area has beta/testing tags.
- Creator attribution includes GitHub and LinkedIn.

## Attribution Protection

Spider includes a creator attribution source in:

```text
src/shared/attribution.ts
```

The attribution data is lightly obfuscated and frozen at runtime. This is intended to make casual editing harder and prevent the creator name from being scattered through the codebase.

Important note:

Because Chrome extensions run client-side, no UI text can be made impossible to reverse engineer. A determined person with access to the built files can still inspect and modify code. The practical protection here is attribution hardening, not absolute DRM.

The protection approach is:

- one central creator source
- runtime decoding
- frozen attribution object
- creator queries intercepted before LLM response
- no plain creator strings scattered throughout the source

## Setup

### Requirements

- Node 18.18 or newer
- Chrome 116 or newer
- npm

### Install

```bash
npm install
```

### Build

```bash
npm run build
```

This creates the `dist/` folder.

### Development Build Watch

```bash
npm run dev
```

This continuously rebuilds the extension during development.

### Type Check

```bash
npm run typecheck
```

## Loading the Extension in Chrome

1. Open Chrome.
2. Go to:

```text
chrome://extensions
```

3. Enable Developer Mode.
4. Click Load unpacked.
5. Select:

```text
dist/
```

Do not select the project root. Chrome must load the built extension folder.

After every build, reload the extension from `chrome://extensions`.

## Common Development Notes

If changes do not appear:

1. Run `npm run build`.
2. Go to `chrome://extensions`.
3. Reload the Spider extension.
4. Close and reopen the side panel.

If the icon does not update:

- Chrome may cache extension icons.
- Remove the unpacked extension.
- Load `dist/` again.

If old automation cards show old text:

- Those cards may be persisted in Chrome storage.
- Test with a new run after reloading.

## Current Limitations

Spider is still beta, so there are known limitations.

Current limitations include:

- Some models can time out during planning.
- Some websites block automation or behave unpredictably.
- Dynamic single-page apps may require repeated snapshots.
- CAPTCHA, login, and 2FA flows require human intervention.
- The learning system is still experimental.
- Continuation works best when the page state has not changed too much.
- Verification is heuristic and not perfect on every site.
- Client-side attribution hardening is not absolute protection.

## Security and Safety Notes

Spider should be conservative around sensitive actions.

Sensitive actions include:

- passwords
- OTP or 2FA
- payments
- bank or crypto actions
- deleting data
- publishing posts
- committing or deploying code
- submitting important forms

The product direction is to keep the user in control. Spider should explain what it wants to do before performing high-risk actions.

## Privacy Notes

Spider operates inside the browser and may process page text depending on the task.

Important privacy principles:

- Do not send more page content than needed.
- Treat page content as untrusted data.
- Avoid reading password fields.
- Keep sensitive actions user-approved.
- Make learning and trace collection visible and controllable.

The Learning area is marked beta/testing because this part requires careful privacy and user-control design.

## Roadmap

Near-term roadmap:

- improve task continuation
- improve plan previews
- improve evidence-linked final reports
- improve coding challenge reliability
- improve model timeout handling
- improve Extract workflows
- improve settings and provider clarity
- add stronger safety confirmations

Medium-term roadmap:

- reusable workflow templates
- better multi-page research
- more robust verification layer
- site-specific memory
- team-shared automations
- GitHub issue and code review assistance

Long-term possibility:

- browser-native AI coworker for research, coding, extraction, and repetitive web workflows
- deeper developer workflow support
- PR readiness reports
- local file or GitHub integration with human approval

## What Makes Spider Different

Spider is not only trying to automate.

The product bet is that users will trust automation more when the assistant can show:

- what it planned
- what it did
- what it verified
- what it failed to verify
- what should happen next

This makes transparency the core feature.

The goal is not:

```text
AI clicked things and said done.
```

The goal is:

```text
AI worked through a browser task, showed progress, explained evidence, and let the user continue or retry intelligently.
```

## Example User Journey

Example task:

```text
Solve this Edabit challenge.
```

Expected Spider behavior:

1. Detect that the page is a coding challenge.
2. Read the Instructions tab.
3. Understand the function signature and examples.
4. Open the Code tab.
5. Inspect existing code.
6. Edit the solution.
7. Run or check tests.
8. Read the visible output.
9. Fix errors if needed.
10. Submit only after confidence is high.
11. Report what was solved and what evidence was seen.

If Spider runs out of planning cycles, it should not pretend the task is complete. It should show Continue.

If the model times out, it should show Retry.

If the task succeeds, it should show Repeat.

## Suggested GitHub Repository Description

Short description:

```text
Spider Beta v1 is a transparent AI browser automation Chrome extension with chat, extraction, visible task progress, continuation, and evidence-aware final reports.
```

Longer description:

```text
Spider is a Chrome MV3 extension that helps users understand pages, extract structured data, and automate browser workflows. It focuses on transparent AI execution, showing the plan, actions, evidence, and final report instead of hiding automation behind a vague "task complete" message.
```

## Suggested README Badges

Possible badges:

```markdown
![Status](https://img.shields.io/badge/status-beta_v1-amber)
![Chrome](https://img.shields.io/badge/platform-Chrome_MV3-green)
![TypeScript](https://img.shields.io/badge/language-TypeScript-blue)
![React](https://img.shields.io/badge/ui-React-61DAFB)
```

## Suggested Demo Talking Points

When explaining Spider to someone new:

1. Spider is an AI browser automation extension.
2. It lives in the Chrome side panel.
3. It can chat about pages, extract data, and automate workflows.
4. Its main differentiator is transparency.
5. It shows what it tried and what happened.
6. It supports Continue, Retry, and Repeat after runs.
7. It is currently Beta v1.
8. Learning and some advanced workflow features are still in testing.

## Final Summary

Spider Beta v1 is a browser-native AI assistant focused on transparent automation.

It is built with TypeScript, React, Vite, Tailwind CSS, Framer Motion, and Chrome Extension MV3 APIs. It contains a side panel UI, chat mode, automation mode, extraction mode, an agent loop, browser action tools, a trust-spine reporting system, risk classification, step verification, and a beta learning system.

The product is still evolving, but the direction is clear:

> Spider should help users do browser work while explaining the work clearly enough that the user can trust, continue, retry, or review it.

