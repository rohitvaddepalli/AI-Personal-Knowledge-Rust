import { CSSProperties, ComponentType, useEffect, useState } from 'react';
import { rehypeSanitizeHtml, sanitizeUrl } from '../lib/sanitize';

type MarkdownModule = typeof import('@uiw/react-md-editor');

let markdownModulePromise: Promise<MarkdownModule> | null = null;

function loadMarkdownModule() {
  if (!markdownModulePromise) {
    markdownModulePromise = import('@uiw/react-md-editor');
  }

  return markdownModulePromise;
}

function useMarkdownModule() {
  const [module, setModule] = useState<MarkdownModule | null>(null);

  useEffect(() => {
    let cancelled = false;

    loadMarkdownModule()
      .then((loadedModule) => {
        if (!cancelled) {
          setModule(loadedModule);
        }
      })
      .catch(console.error);

    return () => {
      cancelled = true;
    };
  }, []);

  return module;
}

function isRehypeAttrsPlugin(entry: unknown): boolean {
  if (!Array.isArray(entry) || entry.length < 2) {
    return false;
  }
  const opts = entry[1];
  return typeof opts === 'object' && opts !== null && (opts as { properties?: unknown }).properties === 'attr';
}

function isRehypeRewritePlugin(entry: unknown): boolean {
  if (!Array.isArray(entry) || entry.length < 2) {
    return false;
  }
  const opts = entry[1];
  return typeof opts === 'object' && opts !== null && 'rewrite' in opts;
}

function hardenRehypePlugins(plugins: any[], allowHtml: boolean): any[] {
  // @uiw/react-markdown-preview puts rehypeRaw at index 1 and appends a duplicate when skipHtml=false.
  const rawPluginRef = plugins.length > 1 && !Array.isArray(plugins[1]) ? plugins[1] : null;
  const rewriteIdx = plugins.findIndex(isRehypeRewritePlugin);
  const filtered: any[] = [];
  let insertedSanitizer = false;

  for (let i = 0; i < plugins.length; i += 1) {
    const entry = plugins[i];
    if (isRehypeAttrsPlugin(entry)) {
      continue;
    }
    // Drop rehypeRaw entirely when raw HTML is disabled, or drop the trailing duplicate after rehypeRewrite.
    if (rawPluginRef && entry === rawPluginRef && (!allowHtml || (rewriteIdx !== -1 && i > rewriteIdx))) {
      continue;
    }
    if (i === rewriteIdx && !insertedSanitizer) {
      filtered.push(rehypeSanitizeHtml);
      insertedSanitizer = true;
    }
    filtered.push(entry);
  }

  if (!insertedSanitizer) {
    filtered.push(rehypeSanitizeHtml);
  }

  return filtered;
}

interface MarkdownEditorProps {
  value: string;
  onChange: (value?: string) => void;
  height?: number;
  previewOptions?: Record<string, unknown>;
}

const HARDENED_PREVIEW_OPTIONS = {
  skipHtml: true,
  urlTransform: (url: string, key: string) =>
    sanitizeUrl(url, { allowDataImage: key === 'src' }),
  pluginsFilter: (type: 'rehype' | 'remark', plugins: any[]) =>
    type === 'rehype' ? hardenRehypePlugins(plugins, false) : plugins,
};

export function MarkdownEditor({ value, onChange, height = 500 }: MarkdownEditorProps) {
  const module = useMarkdownModule();

  if (!module) {
    return (
      <textarea
        className="textarea"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        style={{ minHeight: `${height}px`, resize: 'vertical' }}
      />
    );
  }

  const Editor = module.default as ComponentType<MarkdownEditorProps>;

  return (
    <Editor
      value={value}
      onChange={onChange}
      height={height}
      previewOptions={HARDENED_PREVIEW_OPTIONS}
    />
  );
}

interface MarkdownPreviewProps {
  source: string;
  skipHtml?: boolean;
  style?: CSSProperties;
  fallbackClassName?: string;
}

export function MarkdownPreview({
  source,
  skipHtml = true,
  style,
  fallbackClassName,
}: MarkdownPreviewProps) {
  const module = useMarkdownModule();

  if (!module) {
    return (
      <div className={fallbackClassName} style={style}>
        {source}
      </div>
    );
  }

  const Preview = module.default.Markdown as ComponentType<any>;
  const allowHtml = !skipHtml;

  return (
    <Preview
      source={source}
      skipHtml={skipHtml}
      urlTransform={(url: string, key: string) =>
        sanitizeUrl(url, { allowDataImage: key === 'src' })
      }
      pluginsFilter={(type: 'rehype' | 'remark', plugins: any[]) =>
        type === 'rehype' ? hardenRehypePlugins(plugins, allowHtml) : plugins
      }
      style={style}
    />
  );
}
