// agent/playbooks.ts
// Task playbooks — structured workflows that Spider follows based on task type.
//
// A playbook defines the expected lifecycle for a task:
//   1. What phases the task has (understand, inspect, act, verify, repair, submit)
//   2. What evidence is needed before Spider can claim success
//   3. What recovery strategies to use when things go wrong
//
// The playbook is selected once at run start based on the task text + page content.

// ── Playbook types ──────────────────────────────────────────────────────────

export type PlaybookId =
  | 'coding_challenge'
  | 'form_fill'
  | 'page_research'
  | 'shopping_task'
  | 'navigation_task'
  | 'drawing_task'
  | 'generic_browser_task';

export interface PlaybookPhase {
  id: string;
  label: string;           // plain-English label for UI
  required: boolean;       // must complete before finish
  description: string;     // what Spider should do in this phase
}

export interface Playbook {
  id: PlaybookId;
  label: string;
  /** Ordered lifecycle phases. */
  phases: PlaybookPhase[];
  /** Evidence kinds required before finish can claim "completed". */
  requiredEvidence: EvidenceKind[];
  /** Extra system prompt text injected for this playbook. */
  promptAddendum: string;
  /** Recovery instructions added to the system prompt. */
  recoveryRules: string;
}

// ── Evidence types ──────────────────────────────────────────────────────────

export type EvidenceKind =
  | 'problem_read'
  | 'code_editor_found'
  | 'code_written'
  | 'tests_run'
  | 'tests_passed'
  | 'submission_clicked'
  | 'success_confirmed'
  | 'failure_seen'
  | 'form_filled'
  | 'form_submitted'
  | 'page_content_read'
  | 'navigation_done'
  | 'screen_map_refreshed'
  | 'drawing_started'
  | 'drawing_verified';

// ── Playbook definitions ────────────────────────────────────────────────────

const CODING_CHALLENGE: Playbook = {
  id: 'coding_challenge',
  label: 'Coding Challenge',
  phases: [
    { id: 'understand', label: 'Read the problem',     required: true,  description: 'Navigate to the instructions/problem tab and read the full problem statement, examples, constraints, and expected output.' },
    { id: 'inspect',    label: 'Inspect existing code', required: true,  description: 'Find the code editor, read the current code, detect the programming language.' },
    { id: 'solve',      label: 'Write the solution',    required: true,  description: 'Reason from the examples, write or edit the code. Prefer edit_editor_lines for small fixes; use replace_editor_content for full rewrites.' },
    { id: 'verify',     label: 'Run and check tests',   required: true,  description: 'Click Run/Check/Test, call read_errors, read visible output, inspect the result panel.' },
    { id: 'repair',     label: 'Fix if needed',         required: false, description: 'If syntax error or test failure appears, read the error, identify the problem, fix the code, and rerun tests. Do NOT stop at the first error.' },
    { id: 'submit',     label: 'Submit final answer',   required: false, description: 'Only click Submit/Final after tests visibly pass. After submitting, verify the success screen (XP, accepted, green checkmark).' },
    { id: 'report',     label: 'Explain the solution',  required: true,  description: 'Explain what was solved, include the final approach, report evidence of success or failure.' },
  ],
  requiredEvidence: ['problem_read', 'code_written', 'tests_run'],
  promptAddendum: `## Coding Challenge Playbook (MANDATORY)
You are solving a coding challenge. Follow this exact lifecycle — no shortcuts:

1. **UNDERSTAND**: Read the problem tab FIRST. Extract: what the function should do, inputs, outputs, examples, edge cases.
2. **INSPECT**: Read the existing code in the editor. Understand what's already there.
3. **SOLVE**: Write the solution based on the problem you read. Reason from examples.
4. **VERIFY**: Click Run/Check/Test. Read the output. Call read_errors.
5. **REPAIR**: If tests fail or syntax errors appear — DO NOT STOP. Read the error, fix the code, rerun.
6. **SUBMIT**: Only submit final after tests pass. Verify the success screen.
7. **REPORT**: In your finish summary, explain what the problem was and how you solved it.

CRITICAL: You may NOT call finish until you have:
- Read the problem statement
- Written/edited code
- Run tests or checked output
If you skip any of these, your finish will be rejected.`,

  recoveryRules: `## Recovery Rules for Coding
- If the editor contains leftover braces, corrupted text, or syntax errors:
  1. Read the full editor content with read_screen_text
  2. Identify the corruption
  3. Use replace_editor_content to write clean code from scratch
  4. Rerun tests
- If click/type corrupts the editor: stop typing, read editor state, replace with known-good code
- If tests fail after your edit: read the exact error, fix only the failing part, rerun
- NEVER submit without seeing test results
- If you cannot verify success after 2 repair attempts, finish as incomplete — do not fake success`,
};

const FORM_FILL: Playbook = {
  id: 'form_fill',
  label: 'Form Fill',
  phases: [
    { id: 'understand', label: 'Read the form',       required: true,  description: 'Read the page to understand what fields need to be filled.' },
    { id: 'fill',       label: 'Fill in fields',      required: true,  description: 'Type into each field using the element indices from read_page.' },
    { id: 'verify',     label: 'Check filled values',  required: false, description: 'Verify the fields contain the correct values before submitting.' },
    { id: 'submit',     label: 'Submit the form',      required: true,  description: 'Click the submit button and verify the result page.' },
  ],
  requiredEvidence: ['form_filled', 'form_submitted'],
  promptAddendum: `## Form Fill Playbook
1. Read the form fields first (read_page).
2. Fill each field using type_element with the correct index.
3. Verify values are correct before submitting.
4. Click submit and verify the confirmation page.`,
  recoveryRules: `If a field rejects input, try clearing it first (select all + delete) then re-typing.`,
};

const PAGE_RESEARCH: Playbook = {
  id: 'page_research',
  label: 'Page Research',
  phases: [
    { id: 'navigate',  label: 'Go to the page',     required: true,  description: 'Navigate to the target URL.' },
    { id: 'read',      label: 'Read page content',  required: true,  description: 'Read the page text and extract the requested information.' },
    { id: 'report',    label: 'Report findings',    required: true,  description: 'Summarize what was found in a clear, concise answer.' },
  ],
  requiredEvidence: ['page_content_read'],
  promptAddendum: `## Research Playbook
1. Navigate to the page.
2. Read the content using read_page or read_screen_text.
3. Answer the question using ONLY what the page actually contains.
4. Never answer from training knowledge — always verify on the page.`,
  recoveryRules: `If the page doesn't load, try refreshing. If content is behind a login, report that access is needed.`,
};

const NAVIGATION_TASK: Playbook = {
  id: 'navigation_task',
  label: 'Navigation',
  phases: [
    { id: 'navigate',  label: 'Navigate',           required: true,  description: 'Go to the specified URL or follow the described path.' },
    { id: 'verify',    label: 'Verify arrival',     required: true,  description: 'Confirm you reached the correct page.' },
  ],
  requiredEvidence: ['navigation_done'],
  promptAddendum: '',
  recoveryRules: '',
};

const SHOPPING_TASK: Playbook = {
  id: 'shopping_task',
  label: 'Shopping',
  phases: [
    { id: 'find',      label: 'Find the item',       required: true,  description: 'Search or navigate to the product.' },
    { id: 'select',    label: 'Select options',       required: false, description: 'Choose size, color, quantity, etc.' },
    { id: 'add',       label: 'Add to cart',          required: true,  description: 'Click the add-to-cart button.' },
    { id: 'verify',    label: 'Verify cart',          required: true,  description: 'Check the cart contains the correct item.' },
  ],
  requiredEvidence: ['navigation_done'],
  promptAddendum: '',
  recoveryRules: '',
};

const DRAWING_TASK: Playbook = {
  id: 'drawing_task',
  label: 'Drawing / Art',
  phases: [
    { id: 'detect',   label: 'Find the canvas',      required: true,  description: 'Read the page to locate the drawing canvas or painting surface. Note its pixel dimensions.' },
    { id: 'setup',    label: 'Select drawing tool',   required: true,  description: 'Click the correct tool (pencil/pen/brush) in the app toolbar before touching the canvas.' },
    { id: 'plan',     label: 'Decompose into strokes', required: true, description: 'Break the subject into primitive shapes: lines, rectangles, triangles, circles. Plan coordinates proportional to canvas size.' },
    { id: 'draw',     label: 'Draw each element',     required: true,  description: 'Execute each stroke using mouse events. Draw in order: large structure first, details last.' },
    { id: 'verify',   label: 'Screenshot and check',  required: true,  description: 'Take a screenshot after each major element. Undo and redo if strokes are off.' },
    { id: 'report',   label: 'Confirm artwork',        required: true,  description: 'Describe what was drawn in the finish summary with evidence that it appears on screen.' },
  ],
  requiredEvidence: ['drawing_started', 'drawing_verified'],
  promptAddendum: `## DRAWING / ART PLAYBOOK — Follow exactly when asked to draw, sketch, paint, or illustrate

### PRIMARY METHOD — draw_art tool (ALWAYS try this first)
Spider has a built-in AI art generator. Use it as the FIRST and PREFERRED approach for any drawing task.

Tool: draw_art
Arguments:
  subject  (required) — what to draw, described in rich detail
  style    (optional) — artistic style. Default: "digital art, vibrant colors, highly detailed, professional illustration"
           Other good values: "watercolor painting", "oil painting", "pencil sketch", "cartoon", "anime",
           "photorealistic", "minimalist", "pixel art", "impressionist", "concept art"
  selector (optional) — CSS selector for the canvas element. Omit to auto-detect the largest canvas.
  width    (optional) — canvas width in pixels (default 800)
  height   (optional) — canvas height in pixels (default 600)

Example calls:
  draw_art(subject="a cozy wooden hut in a forest at sunset", style="oil painting, warm light, detailed")
  draw_art(subject="a futuristic cityscape at night", style="cyberpunk concept art, neon lights")
  draw_art(subject="a golden retriever puppy playing in the park", style="photorealistic")
  draw_art(subject="a serene mountain lake at dawn", style="watercolor painting, soft colors")

WHEN TO USE draw_art:
  • Any drawing or illustration request
  • Any art or creative visual task
  • Any "make a picture of X" request
  • You should enrich the subject with descriptive details: instead of "hut" write
    "a small rustic wooden hut with a thatched roof, stone chimney, surrounded by tall pine trees, soft golden light"

WORKFLOW USING draw_art:
  1. If no drawing app is open → navigate to https://jspaint.app first
  2. Call draw_art with a richly described subject and appropriate style
  3. Take a screenshot to confirm the art appeared on the canvas
  4. Call finish with a description of what was created

Only fall back to manual mouse drawing if draw_art returns an error.

---

### FALLBACK METHOD — Manual mouse drawing (only if draw_art fails)

### PHASE 1 — Detect the canvas
- Call read_page to find the active canvas or drawing surface
- Get its bounding box dimensions (width × height)
- Identify the app: jspaint.app, Excalidraw, Tldraw, Canva, or generic <canvas>
- If no canvas or drawing app is open → navigate to https://jspaint.app

### PHASE 2 — Select the correct tool FIRST
Never touch the canvas before selecting the right tool.

jspaint.app (MS Paint web):
  • Pencil: click the pencil icon (top-left area of toolbar)
  • For rectangles: click the rectangle shape tool
  • For ellipses: click the ellipse tool
  • Set foreground color by clicking a swatch in the bottom color bar

Excalidraw (excalidraw.com):
  • Press P → freedraw/pencil
  • Press R → rectangle, E → ellipse, L → line, A → arrow

Tldraw (tldraw.com):
  • Click the pencil icon in the left toolbar for freehand

Canva:
  • Sidebar → Draw → select Pen or Marker

Any site with a plain <canvas> element:
  • Prefer injecting canvas API calls via javascript_tool instead of mouse simulation
  • ctx = document.querySelector('canvas').getContext('2d')
  • Use ctx.beginPath(), ctx.moveTo(), ctx.lineTo(), ctx.arc(), ctx.fill(), ctx.stroke()

### PHASE 3 — Decompose into primitives (MANDATORY before first stroke)
Before drawing ANYTHING, plan the subject as a numbered stroke list.
Think: what rectangles, triangles, lines, circles make up this object?

EXAMPLE — "hut":
  Canvas: 800×600 → usable area: x:80–720, y:60–540
  1. Ground line:     (80,420) → (720,420)
  2. Left wall:       (200,420) → (200,280)
  3. Right wall:      (600,420) → (600,280)
  4. Roof left slope: (200,280) → (400,160)
  5. Roof right slope:(600,280) → (400,160)
  6. Door:            rect (360,340) → (440,420)
  7. Window left:     rect (220,300) → (290,360)
  8. Window right:    rect (510,300) → (580,360)

EXAMPLE — "sun":
  1. Circle: center (400,150), radius 60
  2. Rays: 8 lines radiating outward every 45° from circle edge

EXAMPLE — "tree":
  1. Trunk rect: (380,350) → (420,500)
  2. Foliage circle: center (400,280), radius 90

Scale everything proportionally to the actual canvas dimensions you measured.
Use 10–15% margin from canvas edges.

### PHASE 4 — Drawing mouse event protocol
For FREEHAND / PENCIL strokes (interpolate every 4px for smooth lines):
  1. mousemove to start (no button pressed)
  2. mousedown at start
  3. mousemove along each interpolated point
  4. mouseup at end
  Interpolation formula: for N steps between (x1,y1)→(x2,y2):
    step_x = (x2-x1)/N,  step_y = (y2-y1)/N,  N = distance/4

For SHAPE TOOLS (rectangle, ellipse — drag corner to corner):
  1. mousedown at top-left
  2. mousemove to bottom-right
  3. mouseup

For CIRCLES via freehand (no ellipse tool):
  Approximate with 36 points around the circumference:
    x = cx + r * cos(i * 10°),  y = cy + r * sin(i * 10°)

IMPORTANT: all coordinates must be viewport-absolute, not canvas-relative.
  viewport_x = canvas_left_offset + drawing_x
  viewport_y = canvas_top_offset + drawing_y
Use getBoundingClientRect on the canvas element to get the offset.

### PHASE 5 — Verify after each major element
- Take a screenshot after completing each major shape
- If the stroke is missing or wrong: Ctrl+Z to undo, then redraw with corrected coords
- If the app doesn't respond to mouse: try clicking on the canvas first to focus it
- Do NOT continue to the next element until the current one is visible

### PHASE 6 — Add color and detail (if requested or to improve quality)
- Switch to fill/bucket tool after all outlines are drawn
- Click inside each closed shape to fill with color
- Use lighter colors for sky/background, darker for foreground
- Add texture strokes for grass, bark, clouds, etc. using short overlapping lines

### COORDINATE QUICK REFERENCE
Canvas size → usable drawing zone:
  800×600 → (80,60) to (720,540)     [10% margin]
  600×400 → (60,40) to (540,360)
  1200×800 → (120,80) to (1080,720)
  unknown → measure with getBoundingClientRect, apply 10% margin

Viewport coordinates = canvas_rect.left + drawing_x, canvas_rect.top + drawing_y

### WHAT NEVER TO DO
- NEVER start drawing without selecting the pencil/pen tool first
- NEVER use hardcoded coordinates without checking canvas size first
- NEVER skip the decompose-into-primitives step
- NEVER call finish without taking a screenshot proving the drawing exists
- NEVER draw on mobile/touch canvases with mouse events — use canvas API injection instead`,

  recoveryRules: `## Drawing Recovery Rules
- Stroke appears in wrong position: Ctrl+Z, remeasure canvas offset with getBoundingClientRect, recalculate viewport coordinates
- App not responding to mousedown: click canvas to focus it, try again
- Pencil tool not active: take a screenshot to see current tool state, re-click the pencil
- Canvas is too small to see detail: zoom in using the app's zoom control before drawing
- Freehand line looks jagged: reduce interpolation step from 4px to 2px for smoother curves
- Shape tool not available: draw all shapes using freehand interpolation
- After 2 failed attempts on the same element: skip it, draw remaining elements, note the failure in finish summary`,
};

const GENERIC: Playbook = {
  id: 'generic_browser_task',
  label: 'Browser Task',
  phases: [
    { id: 'understand', label: 'Understand the task',  required: true,  description: 'Read the page and plan the approach.' },
    { id: 'execute',    label: 'Execute actions',      required: true,  description: 'Perform the required clicks, types, and navigations.' },
    { id: 'verify',     label: 'Verify result',        required: true,  description: 'Check that the task was completed successfully.' },
  ],
  requiredEvidence: [],
  promptAddendum: '',
  recoveryRules: '',
};

const ALL_PLAYBOOKS: Record<PlaybookId, Playbook> = {
  coding_challenge:      CODING_CHALLENGE,
  form_fill:             FORM_FILL,
  page_research:         PAGE_RESEARCH,
  shopping_task:         SHOPPING_TASK,
  navigation_task:       NAVIGATION_TASK,
  drawing_task:          DRAWING_TASK,
  generic_browser_task:  GENERIC,
};

// ── Playbook selection ──────────────────────────────────────────────────────

/**
 * Select the best playbook based on the task text and (optionally) page content.
 */
export function selectPlaybook(task: string, pageText?: string): Playbook {
  const t = task.toLowerCase();
  const p = (pageText ?? '').toLowerCase();

  // ── Coding challenge detection ──────────────────────────────────────────
  // Task mentions solving/coding/fixing, OR page has coding platform indicators
  const codingTaskWords = /\b(solve|code|fix|debug|implement|write.*function|complete.*function|edabit|leetcode|hackerrank|codewars|challenge)\b/i;
  const codingSiteIndicators = /\b(edabit|leetcode|hackerrank|codewars|codesignal|coderbyte|exercism|codechef|codeforces|atcoder|replit|codesandbox|stackblitz|github\.dev)\b/i;
  const codingPageIndicators = /\b(instructions|code|editor|solution|run|submit|test cases|expected output|sample input)\b/i;

  if (
    codingTaskWords.test(t) ||
    codingSiteIndicators.test(p) ||
    (codingPageIndicators.test(p) && /\b(function|def |class |const |let |var )\b/.test(p))
  ) {
    return CODING_CHALLENGE;
  }

  // ── Drawing / art detection ──────────────────────────────────────────────
  if (/\b(draw|sketch|paint|illustrate|doodle|render|create\s+art|make\s+a\s+(hut|house|tree|sun|car|person|face|dog|cat|flower|mountain|landscape|building|scene|figure|shape|circle|square|triangle|star|logo|icon|diagram|map|picture|image|artwork))\b/i.test(t)) {
    return DRAWING_TASK;
  }

  // ── Form fill detection ──────────────────────────────────────────────────
  if (/\b(fill|form|sign\s*up|register|apply|submit.*form|checkout)\b/i.test(t)) {
    return FORM_FILL;
  }

  // ── Research / info tasks ────────────────────────────────────────────────
  if (/\b(tell\s+me|what\s+is|find|search|look\s+up|research|summarize|describe|check|show\s+me|list)\b/i.test(t)) {
    return PAGE_RESEARCH;
  }

  // ── Shopping ─────────────────────────────────────────────────────────────
  if (/\b(buy|add\s+to\s+cart|purchase|shop|order)\b/i.test(t)) {
    return SHOPPING_TASK;
  }

  // ── Navigation ───────────────────────────────────────────────────────────
  if (/\b(go\s+to|navigate|open|visit)\b/i.test(t) && !/\b(and|then|also|fill|click|type)\b/i.test(t)) {
    return NAVIGATION_TASK;
  }

  return GENERIC;
}

/**
 * Get a playbook by ID.
 */
export function getPlaybook(id: PlaybookId): Playbook {
  return ALL_PLAYBOOKS[id];
}
