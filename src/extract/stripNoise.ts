// extract/stripNoise.ts
// Strips noise from HTML before sending to the LLM.
// Runs in the content script context (has access to document, window.getComputedStyle).

const REMOVE_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME']);

const AD_CLASS_RE = /ad-|ads-|advert|banner|sponsor|tracking|cookie-|popup|modal|overlay/i;

/**
 * Clone the given element and remove noisy / irrelevant DOM subtrees.
 * Returns the cleaned clone — the original is never mutated.
 */
export function stripNoise(root: Element): Element {
  const clone = root.cloneNode(true) as Element;

  // 1. Remove unwanted tags
  for (const tag of REMOVE_TAGS) {
    const els = clone.querySelectorAll(tag);
    for (let i = els.length - 1; i >= 0; i--) {
      els[i].remove();
    }
  }

  // 2. Remove HTML comments (walk childNodes recursively)
  removeComments(clone);

  // 3. Remove hidden elements and ad/tracker elements
  // We need to walk the original tree in parallel to use getComputedStyle,
  // since the clone isn't in the DOM. Build a set of paths to remove.
  const pathsToRemove = collectHiddenPaths(root);
  removePaths(clone, pathsToRemove);

  // 4. Remove elements with aria-hidden="true"
  const ariaHidden = clone.querySelectorAll('[aria-hidden="true"]');
  for (let i = ariaHidden.length - 1; i >= 0; i--) {
    ariaHidden[i].remove();
  }

  // 5. Remove ad/tracker class elements from the clone
  removeAdElements(clone);

  return clone;
}

/** Recursively remove comment nodes. */
function removeComments(node: Node): void {
  const toRemove: Node[] = [];
  for (let i = 0; i < node.childNodes.length; i++) {
    const child = node.childNodes[i];
    if (child.nodeType === Node.COMMENT_NODE) {
      toRemove.push(child);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      removeComments(child);
    }
  }
  for (const n of toRemove) {
    n.parentNode?.removeChild(n);
  }
}

/**
 * Walk the original (in-DOM) tree and collect index-paths of elements
 * that are hidden via computed style or inline style.
 */
function collectHiddenPaths(root: Element): number[][] {
  const paths: number[][] = [];

  function walk(el: Element, path: number[]): void {
    // Check computed style
    let hidden = false;
    try {
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') {
        hidden = true;
      }
    } catch {
      // Fallback: check inline style
      const style = el.getAttribute('style') ?? '';
      if (/display\s*:\s*none/i.test(style) || /visibility\s*:\s*hidden/i.test(style)) {
        hidden = true;
      }
    }

    if (hidden) {
      paths.push([...path]);
      return; // don't need to walk children — they'll be removed with parent
    }

    // Walk children
    const children = el.children;
    for (let i = 0; i < children.length; i++) {
      walk(children[i], [...path, i]);
    }
  }

  const children = root.children;
  for (let i = 0; i < children.length; i++) {
    walk(children[i], [i]);
  }

  return paths;
}

/** Remove elements at the given index-paths from the clone. */
function removePaths(clone: Element, paths: number[][]): void {
  // Process deepest paths first so index shifting doesn't affect shallower removals
  paths.sort((a, b) => b.length - a.length);

  for (const path of paths) {
    let node: Element | null = clone;
    for (let i = 0; i < path.length - 1; i++) {
      node = node?.children[path[i]] as Element | null;
      if (!node) break;
    }
    if (node) {
      const target = node.children[path[path.length - 1]];
      target?.remove();
    }
  }
}

/** Remove elements whose class list matches the ad/tracker regex. */
function removeAdElements(el: Element): void {
  // Collect first, then remove (avoid mutating while iterating)
  const toRemove: Element[] = [];

  function walk(node: Element): void {
    const cls = node.className;
    if (typeof cls === 'string' && AD_CLASS_RE.test(cls)) {
      toRemove.push(node);
      return; // children will be removed with parent
    }
    // Also check id
    const id = node.id;
    if (id && AD_CLASS_RE.test(id)) {
      toRemove.push(node);
      return;
    }
    for (let i = 0; i < node.children.length; i++) {
      walk(node.children[i]);
    }
  }

  walk(el);
  for (const n of toRemove) {
    n.remove();
  }
}
