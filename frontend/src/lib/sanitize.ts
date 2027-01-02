const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i;

function stripControlAndWhitespace(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code > 0x20 && code !== 0x7f) {
      out += input[i];
    }
  }
  return out;
}

export interface SanitizeUrlOptions {
  allowDataImage?: boolean;
}

/**
 * Validate and sanitize a URL for use in href/src attributes.
 * Returns an empty string for unsafe protocols such as javascript:, vbscript:, or data:text/html.
 */
export function sanitizeUrl(rawUrl: string, options: SanitizeUrlOptions = {}): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return '';
  }

  const normalized = stripControlAndWhitespace(trimmed);
  if (!normalized) {
    return '';
  }

  // Block protocol-relative URLs (//evil.example, \\evil.example, /\evil.example) to avoid external navigation.
  if (
    normalized.startsWith('//') ||
    normalized.startsWith('\\\\') ||
    normalized.startsWith('/\\') ||
    normalized.startsWith('\\/')
  ) {
    return '';
  }

  if (
    normalized.startsWith('/') ||
    normalized.startsWith('./') ||
    normalized.startsWith('../') ||
    normalized.startsWith('#') ||
    normalized.startsWith('?')
  ) {
    return trimmed;
  }

  const colonIdx = normalized.indexOf(':');
  const queryIdx = normalized.indexOf('?');
  const hashIdx = normalized.indexOf('#');
  const slashIdx = normalized.indexOf('/');

  const hasScheme =
    colonIdx !== -1 &&
    (slashIdx === -1 || colonIdx < slashIdx) &&
    (queryIdx === -1 || colonIdx < queryIdx) &&
    (hashIdx === -1 || colonIdx < hashIdx);

  if (!hasScheme) {
    return trimmed;
  }

  const scheme = normalized.slice(0, colonIdx + 1).toLowerCase();
  if (SAFE_PROTOCOLS.has(scheme)) {
    return trimmed;
  }

  if (options.allowDataImage && scheme === 'data:' && SAFE_DATA_IMAGE_RE.test(normalized)) {
    return trimmed;
  }

  return '';
}

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  value?: string;
}

const DROP_WITH_CHILDREN_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'svg',
  'math',
  'template',
  'textarea',
  'title',
  'noscript',
  'noembed',
  'xmp',
]);

const ALLOWED_HTML_TAGS = new Set([
  'p',
  'br',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'ins',
  'mark',
  'sub',
  'sup',
  'small',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'a',
  'img',
  'div',
  'span',
  'details',
  'summary',
  'input',
  'label',
  'kbd',
  'abbr',
  'cite',
  'q',
]);

const ALLOWED_ATTRS_BY_LOWER_KEY: Record<string, string> = {
  title: 'title',
  alt: 'alt',
  width: 'width',
  height: 'height',
  classname: 'className',
  class: 'className',
  colspan: 'colSpan',
  rowspan: 'rowSpan',
  align: 'align',
  start: 'start',
  open: 'open',
  datatype: 'dataType',
  'data-type': 'dataType',
  datachecked: 'dataChecked',
  'data-checked': 'dataChecked',
  ariahidden: 'ariaHidden',
  'aria-hidden': 'ariaHidden',
  arialabel: 'ariaLabel',
  'aria-label': 'ariaLabel',
};

const SAFE_CLASS_TOKEN_RE = /^[A-Za-z0-9_-]+$/;

function sanitizeClassTokens(value: unknown): string[] | undefined {
  const rawTokens = Array.isArray(value)
    ? value.map((item) => String(item))
    : typeof value === 'string'
      ? value.split(/\s+/)
      : [];

  const safe = rawTokens.filter((tok) => tok.length > 0 && SAFE_CLASS_TOKEN_RE.test(tok));
  return safe.length > 0 ? safe : undefined;
}

function sanitizeElementProperties(
  tagName: string,
  props: Record<string, unknown> | undefined
): Record<string, unknown> | null {
  if (!props) {
    return tagName === 'input' ? null : {};
  }

  if (tagName === 'input') {
    const inputType = String(props.type ?? '').toLowerCase();
    if (inputType !== 'checkbox') {
      return null;
    }
    const safeInput: Record<string, unknown> = { type: 'checkbox' };
    if (props.checked !== undefined && props.checked !== false) {
      safeInput.checked = Boolean(props.checked);
    }
    if (props.disabled !== undefined && props.disabled !== false) {
      safeInput.disabled = Boolean(props.disabled);
    }
    const cls = sanitizeClassTokens(props.className ?? props.class);
    if (cls) {
      safeInput.className = cls;
    }
    return safeInput;
  }

  const next: Record<string, unknown> = {};

  for (const [rawKey, rawVal] of Object.entries(props)) {
    const lowerKey = rawKey.toLowerCase();

    if (lowerKey.startsWith('on') || lowerKey === 'style' || lowerKey === 'id' || lowerKey === 'name') {
      continue;
    }

    if (tagName === 'a' && lowerKey === 'href') {
      const safeHref = sanitizeUrl(String(rawVal ?? ''));
      if (safeHref) {
        next.href = safeHref;
        const lowerSafe = safeHref.toLowerCase();
        if (lowerSafe.startsWith('http://') || lowerSafe.startsWith('https://')) {
          next.rel = ['noopener', 'noreferrer'];
        }
      }
      continue;
    }

    if (tagName === 'a' && lowerKey === 'target') {
      if (String(rawVal) === '_blank') {
        next.target = '_blank';
        next.rel = ['noopener', 'noreferrer'];
      }
      continue;
    }

    if (tagName === 'img' && lowerKey === 'src') {
      const safeSrc = sanitizeUrl(String(rawVal ?? ''), { allowDataImage: true });
      if (safeSrc) {
        next.src = safeSrc;
      }
      continue;
    }

    const mappedKey = ALLOWED_ATTRS_BY_LOWER_KEY[lowerKey];
    if (!mappedKey) {
      continue;
    }

    if (mappedKey === 'className') {
      const cls = sanitizeClassTokens(rawVal);
      if (cls) {
        next.className = cls;
      }
      continue;
    }

    if (typeof rawVal === 'string' || typeof rawVal === 'number' || typeof rawVal === 'boolean') {
      next[mappedKey] = rawVal;
    }
  }

  return next;
}

function sanitizeChildren(nodes: HastNode[] | undefined): HastNode[] {
  if (!nodes || nodes.length === 0) {
    return [];
  }

  const out: HastNode[] = [];
  for (const node of nodes) {
    if (node.type === 'text') {
      out.push(node);
      continue;
    }

    if (node.type !== 'element' || !node.tagName) {
      continue;
    }

    const tag = node.tagName.toLowerCase();
    if (DROP_WITH_CHILDREN_TAGS.has(tag) || !ALLOWED_HTML_TAGS.has(tag)) {
      continue;
    }

    const safeProps = sanitizeElementProperties(tag, node.properties);
    if (safeProps === null) {
      continue;
    }

    out.push({
      ...node,
      tagName: tag,
      properties: safeProps,
      children: sanitizeChildren(node.children),
    });
  }
  return out;
}

/**
 * Rehype plugin that strips dangerous HTML elements, event handlers, and unsafe URLs from HAST trees.
 */
export function rehypeSanitizeHtml() {
  return (tree: HastNode) => {
    tree.children = sanitizeChildren(tree.children);
  };
}
