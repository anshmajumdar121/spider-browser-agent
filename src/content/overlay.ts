// content/overlay.ts
// Injects a pulsing amber ring + animated cursor around whichever element
// Spider is acting on. Uses position:fixed so it survives scrolling.
// pointer-events:none so overlays don't block the underlying interactions.

let ring: HTMLDivElement | null = null;
let cursor: HTMLDivElement | null = null;
let cursorHideTimer: ReturnType<typeof setTimeout> | null = null;

const STYLE_ID = 'spider-overlay-styles';

// SVG mouse-cursor arrow (matches Spider amber palette)
const CURSOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="33" viewBox="0 0 24 28" fill="none">
  <filter id="sc" x="-30%" y="-30%" width="160%" height="160%">
    <feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="rgba(0,0,0,0.5)"/>
  </filter>
  <path d="M4 2L20 14L12.5 14.8L8.5 22L4 2Z" fill="#f1a826" stroke="#fff" stroke-width="1.5" stroke-linejoin="round" filter="url(#sc)"/>
</svg>`;

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    @keyframes spider-pulse {
      0%, 100% {
        box-shadow:
          0 0 0 3px rgba(241, 168, 38, 0.70),
          0 0 0 7px rgba(241, 168, 38, 0.18),
          0 0 16px 0 rgba(241, 168, 38, 0.25),
          inset 0 0 14px 0 rgba(241, 168, 38, 0.13);
      }
      50% {
        box-shadow:
          0 0 0 4px rgba(241, 168, 38, 0.90),
          0 0 0 11px rgba(241, 168, 38, 0.09),
          0 0 24px 0 rgba(241, 168, 38, 0.35),
          inset 0 0 22px 0 rgba(241, 168, 38, 0.22);
      }
    }
    @keyframes spider-cursor-in {
      from { opacity: 0; transform: scale(0.7) translateY(-6px); }
      to   { opacity: 1; transform: scale(1) translateY(0); }
    }
    @keyframes spider-ripple {
      0%   { transform: scale(0.6); opacity: 0.7; }
      100% { transform: scale(2.2); opacity: 0; }
    }
    #spider-overlay-ring {
      position: fixed;
      pointer-events: none;
      z-index: 2147483646;
      border: 3px solid #f1a826;
      border-radius: 6px;
      background: rgba(241, 168, 38, 0.07);
      animation: spider-pulse 1.1s ease-in-out infinite;
      transition: top 0.18s cubic-bezier(0.4,0,0.2,1),
                  left 0.18s cubic-bezier(0.4,0,0.2,1),
                  width 0.18s cubic-bezier(0.4,0,0.2,1),
                  height 0.18s cubic-bezier(0.4,0,0.2,1);
    }
    #spider-cursor {
      position: fixed;
      pointer-events: none;
      z-index: 2147483647;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 3px;
      transition: top 0.22s cubic-bezier(0.4,0,0.2,1),
                  left 0.22s cubic-bezier(0.4,0,0.2,1),
                  opacity 0.18s ease;
      animation: spider-cursor-in 0.2s ease-out;
    }
    #spider-cursor svg { display: block; }
    #spider-cursor-label {
      background: #f1a826;
      color: #1a0e00;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 11px;
      font-weight: 800;
      line-height: 1;
      padding: 3px 7px 4px;
      border-radius: 5px;
      letter-spacing: 0.04em;
      white-space: nowrap;
      margin-left: 6px;
      box-shadow: 0 2px 8px rgba(241,168,38,0.5), 0 1px 3px rgba(0,0,0,0.35);
    }
    #spider-cursor-ripple {
      position: fixed;
      pointer-events: none;
      z-index: 2147483645;
      border-radius: 50%;
      border: 2px solid rgba(241, 168, 38, 0.6);
      animation: spider-ripple 0.5s ease-out forwards;
    }
  `;
  (document.head ?? document.documentElement).appendChild(style);
}

// Move the cursor to the centre of an element with a label
export function moveCursor(el: Element, action: 'click' | 'type' | 'focus' = 'click') {
  ensureStyles();
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top  + rect.height / 2;

  // Cursor tip lands slightly above-left of centre (natural pointer feel)
  const tx = rect.left + Math.min(rect.width * 0.2, 12);
  const ty = rect.top  + Math.min(rect.height * 0.2, 8);

  if (!cursor) {
    cursor = document.createElement('div');
    cursor.id = 'spider-cursor';
    cursor.innerHTML = `${CURSOR_SVG}<span id="spider-cursor-label">Spider</span>`;
    document.documentElement.appendChild(cursor);
  }

  const label = cursor.querySelector<HTMLElement>('#spider-cursor-label');
  if (label) {
    label.textContent = 'Spider';
  }

  // position: fixed → coordinates are viewport-relative. getBoundingClientRect()
  // also returns viewport-relative coords, so do NOT add window.scrollY/X here.
  Object.assign(cursor.style, {
    top:     `${ty}px`,
    left:    `${tx}px`,
    opacity: '1',
  });

  // Ripple on click
  if (action === 'click') {
    spawnRipple(cx, cy);
  }

  // Auto-hide cursor after 10s of inactivity (ring stays until clearHighlight()).
  // 10s gives enough time to see the cursor through LLM thinking phases.
  if (cursorHideTimer) clearTimeout(cursorHideTimer);
  cursorHideTimer = setTimeout(() => {
    if (cursor) cursor.style.opacity = '0';
  }, 10000);
}

function spawnRipple(cx: number, cy: number) {
  const r = document.createElement('div');
  r.id = 'spider-cursor-ripple';
  const size = 28;
  Object.assign(r.style, {
    width:  `${size}px`,
    height: `${size}px`,
    top:    `${cy + window.scrollY - size / 2}px`,
    left:   `${cx + window.scrollX - size / 2}px`,
  });
  document.documentElement.appendChild(r);
  setTimeout(() => r.remove(), 600);
}

export function highlight(el: Element) {
  ensureStyles();
  const rect = el.getBoundingClientRect();

  if (!ring) {
    ring = document.createElement('div');
    ring.id = 'spider-overlay-ring';
    document.documentElement.appendChild(ring);
  }

  // position: fixed → viewport-relative. No scrollY/X offset needed.
  Object.assign(ring.style, {
    top:    `${rect.top    - 3}px`,
    left:   `${rect.left   - 3}px`,
    width:  `${rect.width  + 6}px`,
    height: `${rect.height + 6}px`,
  });
}

export function clearHighlight() {
  ring?.remove();
  ring = null;
  if (cursor) {
    cursor.style.opacity = '0';
    // Remove from DOM after fade
    setTimeout(() => { cursor?.remove(); cursor = null; }, 250);
  }
  if (cursorHideTimer) { clearTimeout(cursorHideTimer); cursorHideTimer = null; }
}
