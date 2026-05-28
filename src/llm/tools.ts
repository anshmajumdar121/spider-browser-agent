// llm/tools.ts
// OpenAI-compatible tool (function-calling) schemas for the Spider agent.
//
// These schemas are sent verbatim in the `tools` parameter of
// /v1/chat/completions. The model returns structured `tool_calls` that the
// agent loop dispatches via routeTool — no XML parsing, no regex hacks.
//
// Curated set of 10 tools — fewer choices means more reliable behaviour.
// Text-match `click` / `type` / `fill_form` are intentionally absent: indexed
// variants are strictly more reliable.

// ── Types ─────────────────────────────────────────────────────────────────────

/** OpenAI-compatible function/tool definition. */
export interface ChatTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      required?: string[];
      properties: Record<string, JsonSchemaProperty>;
      additionalProperties?: boolean;
    };
  };
}

interface JsonSchemaProperty {
  type: 'string' | 'integer' | 'number' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: string[];
  minimum?: number;
  maximum?: number;
}

/** Shape of an LLM-emitted tool call after JSON parsing. */
export interface ToolCall {
  id:   string;
  type: 'function';
  function: {
    name:      string;
    arguments: string;   // JSON-encoded string per OpenAI spec
  };
}

/** Message role types in the function-calling conversation format. */
export type ToolMessage =
  | { role: 'system';    content: string }
  | { role: 'user';      content: ChatContent }
  | { role: 'assistant'; content?: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool';      tool_call_id: string; content: string };

/** Multi-modal user content (text or text+image for vision-capable models). */
export type ChatContent =
  | string
  | Array<
      | { type: 'text';      text: string }
      | { type: 'image_url'; image_url: { url: string } }
    >;

// ── Tool definitions ──────────────────────────────────────────────────────────

export const BROWSER_TOOLS: ChatTool[] = [
  {
    type: 'function',
    function: {
      name: 'click_element',
      description:
        'Click an interactive element by its [index] number from the most recent page snapshot. ' +
        'Always prefer this over text-based clicking — the index is exact, text matching is fragile. ' +
        'After this click navigates the page, call read_page before clicking again.',
      parameters: {
        type: 'object',
        required: ['index'],
        properties: {
          index: {
            type: 'integer',
            minimum: 1,
            description: 'Index number shown next to the element in read_page output.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'type_element',
      description:
        'Type text into a typeable form field by its [index]. Use for inputs, textareas, and ' +
        'contenteditable fields. Replaces any existing value in the field.',
      parameters: {
        type: 'object',
        required: ['index', 'text'],
        properties: {
          index: {
            type: 'integer',
            minimum: 1,
            description: 'Index number of the typeable field.',
          },
          text: {
            type: 'string',
            description: 'Text to type into the field.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'select_option',
      description:
        'Pick an option from a <select> dropdown by index and the option text/value to choose.',
      parameters: {
        type: 'object',
        required: ['index', 'option'],
        properties: {
          index: {
            type: 'integer',
            minimum: 1,
            description: 'Index number of the dropdown element.',
          },
          option: {
            type: 'string',
            description: 'Visible text or value of the option to select.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'navigate',
      description:
        'Navigate the current tab to a new URL. Use this when the task references a URL ' +
        'directly, or when you need to leave the current page entirely.',
      parameters: {
        type: 'object',
        required: ['url'],
        properties: {
          url: {
            type: 'string',
            description: 'Absolute URL starting with http:// or https://',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'scroll',
      description:
        'Scroll the page (or a specific scrollable container) up or down to reveal more content. ' +
        'Use when the desired element is not in the current viewport. ' +
        'For panels like Gmail inbox, Slack thread, or a side panel that scrolls independently, ' +
        'provide a CSS selector so the scroll targets that container, not the main window.',
      parameters: {
        type: 'object',
        required: ['direction'],
        properties: {
          direction: {
            type: 'string',
            enum: ['up', 'down'],
            description: 'Direction to scroll.',
          },
          amount: {
            type: 'integer',
            minimum: 50,
            maximum: 2000,
            description: 'Pixels to scroll. Default 400 if omitted.',
          },
          selector: {
            type: 'string',
            description:
              'Optional CSS selector of a specific scrollable container to scroll. ' +
              'Omit to scroll the main page. Provide when scrolling an inbox panel, ' +
              'message thread, dropdown list, or any element that scrolls independently.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'press_key',
      description:
        'Press a single keyboard key. Common values: Enter, Tab, Escape, ArrowDown, Backspace.',
      parameters: {
        type: 'object',
        required: ['key'],
        properties: {
          key: {
            type: 'string',
            description: 'DOM key name (Enter, Tab, Escape, ArrowUp, etc.)',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'wait_for',
      description:
        'Wait until specific text appears anywhere on the page. Use after submitting a form ' +
        'or triggering an async load to make sure the new content is rendered before continuing.',
      parameters: {
        type: 'object',
        required: ['target'],
        properties: {
          target: {
            type: 'string',
            description: 'Text snippet to wait for (case-insensitive substring match).',
          },
          timeout: {
            type: 'integer',
            minimum: 1000,
            maximum: 30000,
            description: 'Max milliseconds to wait. Default 8000 if omitted.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'wait_for_element',
      description:
        'Wait until a CSS-selected element reaches a specific state. Use this instead of wait_for ' +
        'when waiting for: a submit button to become enabled, a loading spinner to disappear, ' +
        'a modal to close, or any state change that text alone cannot detect. ' +
        'Examples: wait_for_element("#submit-btn", "enabled") — wait_for_element(".spinner", "hidden")',
      parameters: {
        type: 'object',
        required: ['selector', 'state'],
        properties: {
          selector: {
            type: 'string',
            description: 'CSS selector of the element to watch.',
          },
          state: {
            type: 'string',
            enum: ['visible', 'hidden', 'enabled', 'disabled'],
            description:
              'State to wait for. "visible" = element exists and is displayed. ' +
              '"hidden" = element does not exist or has display:none/visibility:hidden. ' +
              '"enabled" = element exists and is not disabled. ' +
              '"disabled" = element exists and is disabled.',
          },
          timeout: {
            type: 'integer',
            minimum: 500,
            maximum: 30000,
            description: 'Max milliseconds to wait. Default 8000 if omitted.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_page',
      description:
        'Re-snapshot the current page. This refreshes the [index] numbers and paints them on ' +
        'the elements visible to you in the next screenshot. Call this whenever the page has ' +
        'changed (after click, navigate, or wait_for) before using click_element / type_element ' +
        'with a fresh index.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'hover_element',
      description:
        'Move the cursor over an element by its [index] to trigger CSS :hover effects, ' +
        'reveal hidden sub-menus, show tooltips, or activate hover-only UI. ' +
        'Use before click_element when a dropdown or submenu must appear first.',
      parameters: {
        type: 'object',
        required: ['index'],
        properties: {
          index: {
            type: 'integer',
            minimum: 1,
            description: 'Index number of the element to hover over.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'evaluate',
      description:
        'Run JavaScript in the page context and return the result as a string. ' +
        'Use to read computed values, check element state, extract data not visible in the snapshot, ' +
        'or verify that an action had the expected effect. ' +
        'Example: evaluate("document.querySelector(\'.price\').textContent")',
      parameters: {
        type: 'object',
        required: ['expression'],
        properties: {
          expression: {
            type: 'string',
            description: 'JavaScript expression to evaluate. Must return a serialisable value.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'navigate_back',
      description:
        'Navigate the browser back one step in history (equivalent to pressing the Back button). ' +
        'Use when you navigated to the wrong page and need to return to the previous one.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ask',
      description:
        'Pause the agent and ask the user a question. ONLY use this for sensitive information ' +
        'the user must provide directly: passwords, 2FA codes, payment confirmation, or ' +
        'permanent-delete confirmation. Never use for things you can figure out yourself.',
      parameters: {
        type: 'object',
        required: ['question'],
        properties: {
          question: {
            type: 'string',
            description: 'The question to show the user.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish',
      description:
        'Mark the task as complete and stop the agent. ONLY call this AFTER you have actually ' +
        'executed real tools (navigate, click_element, type_element, read_page, etc.) and the ' +
        'task is genuinely done. NEVER call finish on the first turn — that means you fabricated ' +
        'a result without doing the work. NEVER call finish alongside the same action it claims ' +
        'to summarize; act first, then finish on a later turn. The summary must be ONE short ' +
        'sentence (under 20 words) stating what was done, not a description of what was on the page.',
      parameters: {
        type: 'object',
        required: ['summary'],
        properties: {
          summary: {
            type: 'string',
            description: 'One short sentence (<20 words) stating what was actually accomplished.',
          },
        },
        additionalProperties: false,
      },
    },
  },

  // ── Network & cookies ──────────────────────────────────────────────────────

  {
    type: 'function',
    function: {
      name: 'get_network_requests',
      description:
        'List recent XHR and fetch network requests made by the current page. ' +
        'Use this to discover what API endpoints the page is calling, find JSON data sources, ' +
        'or verify that a form submission was sent. Returns URLs, request type, and duration. ' +
        'After finding an interesting endpoint, use evaluate() to fetch it and read the JSON response.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },

  {
    type: 'function',
    function: {
      name: 'get_cookies',
      description:
        'Read all cookies set for the current page. Useful for inspecting session state, ' +
        'checking if a login succeeded (auth cookie present), or reading consent/preference cookies. ' +
        'Cookie values are truncated for display; use evaluate() to read a specific full value.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },

  // ── Tab management ─────────────────────────────────────────────────────────

  {
    type: 'function',
    function: {
      name: 'list_tabs',
      description:
        'List all open browser tabs with their index, title, URL, and tabId. ' +
        'Use this before open_tab or switch_tab to see what is already open. ' +
        'The ★ symbol marks the currently active tab.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },

  {
    type: 'function',
    function: {
      name: 'open_tab',
      description:
        'Open a new browser tab, optionally navigating to a URL. ' +
        'Use when the task requires working in a fresh context without losing the current page.',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: 'URL to navigate to in the new tab. Omit to open a blank tab.',
          },
        },
        additionalProperties: false,
      },
    },
  },

  // ── Scheduling ────────────────────────────────────────────────────────────

  {
    type: 'function',
    function: {
      name: 'schedule_task',
      description:
        'Schedule an automation task to run automatically on a repeating timer — even when the sidepanel is closed. ' +
        'Use this when the user wants Spider to monitor something, check periodically, or repeat an action on a schedule. ' +
        'Examples: "Check Amazon price every hour", "Submit timesheet every Friday", "Monitor stock price every 5 minutes". ' +
        'After scheduling, call finish to confirm to the user.',
      parameters: {
        type: 'object',
        required: ['task', 'interval_minutes'],
        properties: {
          task: {
            type: 'string',
            description: 'The exact task Spider should run each time (same format as a normal task prompt).',
          },
          interval_minutes: {
            type: 'integer',
            minimum: 1,
            description: 'How often to run the task, in minutes. Use 60 for hourly, 1440 for daily, 10080 for weekly.',
          },
        },
        additionalProperties: false,
      },
    },
  },

  {
    type: 'function',
    function: {
      name: 'list_schedules',
      description: 'List all active scheduled tasks — name, frequency, last run time, and task description.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },

  {
    type: 'function',
    function: {
      name: 'cancel_schedule',
      description: 'Cancel and delete a scheduled task by its name. Use list_schedules first to find the name.',
      parameters: {
        type: 'object',
        required: ['name'],
        properties: {
          name: {
            type: 'string',
            description: 'Exact schedule name from list_schedules output.',
          },
        },
        additionalProperties: false,
      },
    },
  },

  {
    type: 'function',
    function: {
      name: 'switch_tab',
      description:
        'Switch to a different browser tab. Identify the target by tabId (from list_tabs), ' +
        'by 1-based index, or by a partial match against its title or URL.',
      parameters: {
        type: 'object',
        properties: {
          tabId: {
            type: 'integer',
            description: 'Exact tabId from list_tabs output.',
          },
          index: {
            type: 'integer',
            minimum: 1,
            description: '1-based position in the list_tabs output.',
          },
          match: {
            type: 'string',
            description: 'Partial match against tab title or URL (case-insensitive).',
          },
        },
        additionalProperties: false,
      },
    },
  },

  // ── Scroll to element ─────────────────────────────────────────────────────

  {
    type: 'function',
    function: {
      name: 'scroll_to_element',
      description:
        'Scroll the page until element [index] is centred in the viewport. ' +
        'Use this when a target element is off-screen and you need it visible before clicking or reading. ' +
        'After scrolling, call read_page to refresh element positions before interacting.',
      parameters: {
        type: 'object',
        required: ['index'],
        properties: {
          index: {
            type: 'integer',
            minimum: 1,
            description: 'Index number from the most recent read_page snapshot.',
          },
        },
        additionalProperties: false,
      },
    },
  },

  // ── Clipboard ─────────────────────────────────────────────────────────────

  {
    type: 'function',
    function: {
      name: 'read_clipboard',
      description:
        'Read the current text content of the system clipboard. ' +
        'Use after the user copies something, or to verify a previous write_clipboard.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },

  {
    type: 'function',
    function: {
      name: 'write_clipboard',
      description:
        'Write text to the system clipboard. Use to prepare content for pasting elsewhere, ' +
        'or to copy extracted data for the user to use after the task.',
      parameters: {
        type: 'object',
        required: ['text'],
        properties: {
          text: {
            type: 'string',
            description: 'Text to copy to clipboard.',
          },
        },
        additionalProperties: false,
      },
    },
  },

  // ── Extract structured data ───────────────────────────────────────────────

  {
    type: 'function',
    function: {
      name: 'extract_data',
      description:
        'Extract structured data from the current page — tables, lists, links, or headings. ' +
        'Returns a clean, readable text summary instead of raw HTML. ' +
        'Use for scraping product data, article lists, search results, pricing tables, navigation links, etc. ' +
        'Much more reliable than parsing evaluate() output manually.',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            enum: ['tables', 'lists', 'links', 'headings', 'all'],
            description: 'What to extract. "all" returns everything. Default: "all".',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'edit_editor_lines',
      description:
        'Surgically edit specific lines in a code editor WITHOUT replacing the entire file. ' +
        'PREFER THIS over replace_editor_content for targeted fixes (e.g. fixing line 5, inserting a missing import, deleting a bad line). ' +
        'Three operations: "replace" (swap lines start..end with new_text), "insert" (add new_text after start_line), "delete" (remove lines start..end). ' +
        'Line numbers are 1-based (line 1 = first line). After editing, Spider auto-reads errors so you see if the fix worked.',
      parameters: {
        type: 'object',
        required: ['start_line', 'new_text'],
        properties: {
          start_line: {
            type: 'number',
            description: 'First line to edit (1-based). For insert, new text goes AFTER this line.',
          },
          end_line: {
            type: 'number',
            description: 'Last line to edit (1-based, inclusive). Defaults to start_line if omitted. Ignored for "insert".',
          },
          new_text: {
            type: 'string',
            description: 'The replacement text (for replace/insert). Can be multiple lines separated by \\n. Ignored for "delete".',
          },
          operation: {
            type: 'string',
            enum: ['replace', 'insert', 'delete'],
            description: 'What to do: "replace" lines start..end with new_text (default), "insert" new_text after start_line, "delete" lines start..end.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'replace_editor_content',
      description:
        'Replace ALL content in a code editor. ONLY use this for full rewrites when most of the code changes. ' +
        'For small fixes (1-10 lines), PREFER edit_editor_lines instead — it is faster and safer. ' +
        'Works with Monaco editor (LeetCode, VS Code web), CodeMirror, and plain text areas. ' +
        'The user will be asked for permission before the existing content is cleared.',
      parameters: {
        type: 'object',
        required: ['index', 'content'],
        properties: {
          index: {
            type: 'number',
            description: 'The [N] element index of the editor from read_page.',
          },
          content: {
            type: 'string',
            description: 'The complete new content to place in the editor. Must be the full replacement text — not a diff or partial update.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_errors',
      description:
        'Read all errors, warnings, and execution output currently visible on the page. ' +
        'Captures: Monaco/CodeMirror editor diagnostics (TypeScript/Python/lint errors with line numbers), ' +
        'LeetCode/HackerRank/Replit execution result panels, console errors injected by Spider, ' +
        'and any DOM elements with error/fail/wrong class names. ' +
        'ALWAYS call this after running or submitting code to check for compilation or runtime errors. ' +
        'If errors are found, analyze them and call replace_editor_content to fix the code.',
      parameters: {
        type: 'object',
        required: [],
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_screen_text',
      description:
        'Read all visible text content from the screen including code editor content, output panels, ' +
        'result areas, and any section of the page that displays text output. ' +
        'More comprehensive than read_page (which only lists interactive elements). ' +
        'Optionally scope to a specific CSS selector (e.g. ".output-panel", ".monaco-editor"). ' +
        'Use this to read what the program output was, what the test results said, ' +
        'or to read the current code in an editor before deciding how to fix it.',
      parameters: {
        type: 'object',
        required: [],
        properties: {
          selector: {
            type: 'string',
            description: 'Optional CSS selector to scope the text reading to a specific element.',
          },
        },
        additionalProperties: false,
      },
    },
  },

  // ── AI Art Generation ──────────────────────────────────────────────────────
  {
    type: 'function',
    function: {
      name: 'draw_art',
      description:
        'Generate professional AI art and paint it directly onto the page\'s canvas. ' +
        'Uses a real image generation model (FLUX/Stable Diffusion via Pollinations.ai) — ' +
        'produces photorealistic, painterly, or stylised images from a text description. ' +
        'Always use this INSTEAD of mouse drawing for any art, illustration, or creative visual task. ' +
        'If no drawing app is open, navigate to https://jspaint.app first, then call draw_art. ' +
        'Enrich the subject with descriptive detail — more detail = better art quality.',
      parameters: {
        type: 'object',
        required: ['subject'],
        properties: {
          subject: {
            type: 'string',
            description:
              'What to draw, described in rich visual detail. ' +
              'Example: "a cozy wooden hut in a snowy forest at dusk, warm light glowing from the windows, pine trees heavy with snow, smoke rising from chimney". ' +
              'Always add scene details, lighting, and mood for better results.',
          },
          style: {
            type: 'string',
            description:
              'Artistic style. Examples: "oil painting", "watercolor", "pencil sketch", ' +
              '"digital art", "photorealistic", "cartoon", "anime", "impressionist", ' +
              '"pixel art", "concept art", "minimalist". Default: professional digital illustration.',
          },
          selector: {
            type: 'string',
            description:
              'CSS selector for the canvas element to draw onto. ' +
              'Omit to auto-detect the largest canvas on the page.',
          },
          width: {
            type: 'integer',
            description: 'Canvas width in pixels (default 800).',
          },
          height: {
            type: 'integer',
            description: 'Canvas height in pixels (default 600).',
          },
        },
        additionalProperties: false,
      },
    },
  },
];

/** Names of all tools that can appear in a tool_call. */
export const TOOL_NAMES = new Set(BROWSER_TOOLS.map((t) => t.function.name));

/**
 * Maps tool names emitted by the LLM (function-calling) to the existing
 * toolRouter dispatch names. The router was originally built around the
 * XML/JSON format which used `waitFor` / `wait_for` interchangeably and had
 * subtle aliases. This map keeps the surface consistent.
 */
export function canonicalToolName(name: string): string {
  switch (name) {
    case 'wait_for':            return 'waitFor';
    case 'wait_for_element':   return 'wait_for_element';
    case 'select_option':       return 'select';
    case 'hover_element':       return 'hover_element';
    case 'navigate_back':       return 'navigate_back';
    // New tools — pass through directly (router handles them)
    case 'get_network_requests': return 'get_network_requests';
    case 'get_cookies':         return 'get_cookies';
    case 'set_cookies':         return 'set_cookies';
    case 'list_tabs':           return 'list_tabs';
    case 'open_tab':            return 'open_tab';
    case 'switch_tab':          return 'switch_tab';
    case 'close_tab':           return 'close_tab';
    case 'schedule_task':       return 'schedule_task';
    case 'list_schedules':      return 'list_schedules';
    case 'cancel_schedule':     return 'cancel_schedule';
    case 'scroll_to_element':   return 'scroll_to_element';
    case 'read_clipboard':      return 'read_clipboard';
    case 'write_clipboard':     return 'write_clipboard';
    case 'extract_data':              return 'extract_data';
    case 'replace_editor_content':    return 'replace_editor_content';
    case 'edit_editor_lines':         return 'edit_editor_lines';
    case 'read_errors':               return 'read_errors';
    case 'read_screen_text':          return 'read_screen_text';
    case 'draw_art':
    case 'generate_art':
    case 'paint_art':                 return 'draw_art';
    default:                          return name;
  }
}
