import React, { useState, useRef } from 'react';
import { useUI } from '../context/UIContext';

type ImportFormat = 'obsidian' | 'notion' | 'roam' | 'markdown';
type ExportFormat = 'obsidian' | 'graph-json' | 'graph-svg' | 'json' | 'markdown';

interface ImportResult {
  imported: number;
  skipped: number;
  errors: string[];
}

const IMPORT_FORMATS: { id: ImportFormat; label: string; icon: string; hint: string }[] = [
  { id: 'obsidian', label: 'Obsidian', icon: '🔮', hint: 'ZIP of your Obsidian vault folder' },
  { id: 'notion', label: 'Notion', icon: '◼', hint: 'Notion HTML/MD export ZIP' },
  { id: 'roam', label: 'Roam Research', icon: '🌀', hint: 'Roam JSON export file' },
  { id: 'markdown', label: 'Markdown', icon: '📝', hint: 'ZIP of .md files or single .md' },
];

const EXPORT_FORMATS: { id: ExportFormat; label: string; icon: string; desc: string; ext: string }[] = [
  { id: 'obsidian', label: 'Obsidian Vault', icon: '🔮', desc: 'Full vault ZIP with YAML frontmatter & backlinks', ext: 'zip' },
  { id: 'graph-json', label: 'Graph JSON', icon: '🕸', desc: 'Knowledge graph as machine-readable JSON', ext: 'json' },
  { id: 'graph-svg', label: 'Graph SVG', icon: '🎨', desc: 'Static knowledge graph visualization', ext: 'svg' },
  { id: 'json', label: 'All Notes JSON', icon: '📦', desc: 'Raw JSON export of all notes', ext: 'json' },
  { id: 'markdown', label: 'Markdown ZIP', icon: '📝', desc: 'Plain Markdown files in a ZIP archive', ext: 'zip' },
];

const ImportExportPage: React.FC = () => {
  const { showToast } = useUI();
  const fileRef = useRef<HTMLInputElement>(null);

  const [activeTab, setActiveTab] = useState<'import' | 'export'>('import');
  const [selectedImport, setSelectedImport] = useState<ImportFormat>('obsidian');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [exportingId, setExportingId] = useState<ExportFormat | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFileDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) void runImport(file);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void runImport(file);
  };

  const runImport = async (file: File) => {
    setImporting(true);
    setImportResult(null);
    const formData = new FormData();
    formData.append('file', file);

    const endpointMap: Record<ImportFormat, string> = {
      obsidian: '/api/interop/import/obsidian',
      notion: '/api/interop/import/notion',
      roam: '/api/interop/import/roam',
      markdown: '/api/interop/import/markdown',
    };

    try {
      const res = await fetch(endpointMap[selectedImport], { method: 'POST', body: formData });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setImportResult(data);
      showToast(`✓ Imported ${data.imported} notes`, 'success');
    } catch (err: any) {
      showToast(`Import failed: ${err.message}`, 'error');
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const runExport = async (fmt: ExportFormat) => {
    setExportingId(fmt);
    const urlMap: Record<ExportFormat, string> = {
      obsidian: '/api/interop/export/obsidian',
      'graph-json': '/api/interop/export/graph/json',
      'graph-svg': '/api/interop/export/graph/svg',
      json: '/api/notes?format=json&limit=10000',
      markdown: '/api/export/markdown',
    };
    const extMap = Object.fromEntries(EXPORT_FORMATS.map(f => [f.id, f.ext]));
    const nameMap: Record<ExportFormat, string> = {
      obsidian: 'second_brain_obsidian',
      'graph-json': 'knowledge_graph',
      'graph-svg': 'knowledge_graph',
      json: 'second_brain_notes',
      markdown: 'second_brain_markdown',
    };

    try {
      const res = await fetch(urlMap[fmt]);
      if (!res.ok) throw new Error(await res.text());
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${nameMap[fmt]}_${new Date().toISOString().slice(0, 10)}.${extMap[fmt]}`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Export downloaded', 'success');
    } catch (err: any) {
      showToast(`Export failed: ${err.message}`, 'error');
    } finally {
      setExportingId(null);
    }
  };

  return (
    <div className="import-export-page">
      <div className="ie-header">
        <h1>🔄 Import & Export</h1>
        <p>Move your knowledge freely between tools.</p>
      </div>

      <div className="ie-tabs">
        {(['import', 'export'] as const).map(t => (
          <button
            key={t}
            className={`ie-tab ${activeTab === t ? 'active' : ''}`}
            onClick={() => setActiveTab(t)}
          >
            {t === 'import' ? '📥 Import' : '📤 Export'}
          </button>
        ))}
      </div>

      {activeTab === 'import' && (
        <div className="ie-panel">
          <div className="ie-format-grid">
            {IMPORT_FORMATS.map(f => (
              <button
                key={f.id}
                className={`format-card ${selectedImport === f.id ? 'selected' : ''}`}
                onClick={() => setSelectedImport(f.id)}
              >
                <span className="format-icon">{f.icon}</span>
                <span className="format-label">{f.label}</span>
                <span className="format-hint">{f.hint}</span>
              </button>
            ))}
          </div>

          <label htmlFor="import-file-input" style={{ display: 'none' }}>Import File</label>
          <input id="import-file-input" ref={fileRef} type="file" hidden accept=".zip,.json,.md" onChange={handleFileSelect} />
          <button
            type="button"
            className={`drop-zone ${dragOver ? 'drag-over' : ''} ${importing ? 'loading' : ''}`}
            onDragOver={e => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleFileDrop}
            onClick={() => fileRef.current?.click()}
          >
            {importing ? (
              <span className="drop-loading"><span className="spinner" /><span>Importing…</span></span>
            ) : (
              <>
                <span className="drop-icon" style={{ display: 'block' }}>📂</span>
                <span className="drop-text" style={{ display: 'block' }}>Drop file here or <span className="drop-link">browse</span></span>
                <span className="drop-sub" style={{ display: 'block' }}>{IMPORT_FORMATS.find(f => f.id === selectedImport)?.hint}</span>
              </>
            )}
          </button>

          {importResult && (
            <div className="import-result">
              <div className="result-stat success">✓ {importResult.imported} imported</div>
              {importResult.skipped > 0 && <div className="result-stat warn">⚠ {importResult.skipped} skipped</div>}
              {importResult.errors.length > 0 && (
                <details className="result-errors">
                  <summary>{importResult.errors.length} errors</summary>
                  <ul>{importResult.errors.slice(0, 10).map((e, i) => <li key={i}>{e}</li>)}</ul>
                </details>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'export' && (
        <div className="ie-panel">
          <p className="ie-sub">Choose a format to download your entire knowledge base.</p>
          <div className="export-grid">
            {EXPORT_FORMATS.map(f => (
              <div key={f.id} className="export-card">
                <div className="export-card-left">
                  <span className="export-icon">{f.icon}</span>
                  <div>
                    <div className="export-label">{f.label}</div>
                    <div className="export-desc">{f.desc}</div>
                  </div>
                </div>
                <button
                  className="btn-export"
                  onClick={() => runExport(f.id)}
                  disabled={exportingId !== null}
                >
                  {exportingId === f.id ? <span className="spinner-sm" /> : '↓'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <style>{`
        .import-export-page { max-width: 780px; margin: 0 auto; padding: 0.5rem 0; }
        .ie-header h1 { font-family: var(--font-serif); font-size: 2.25rem; font-weight: 400; margin-bottom: .35rem; }
        .ie-header p  { color: var(--on-surface-variant); margin-bottom: 1.5rem; }
        .ie-tabs      { display: flex; gap: .5rem; margin-bottom: 1.5rem; }
        .ie-tab       { padding: .45rem 1.2rem; border-radius: var(--radius-full); border: 1px solid var(--outline-variant);
                        background: var(--surface-container); color: var(--on-surface-variant);
                        font-size: .8125rem; font-weight: 600; cursor: pointer; transition: all 150ms; }
        .ie-tab.active { background: var(--primary); color: var(--on-primary); border-color: var(--primary); }
        .ie-panel     { display: flex; flex-direction: column; gap: 1.25rem; }
        .ie-sub       { color: var(--on-surface-variant); font-size: .875rem; }

        .ie-format-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: .75rem; }
        .format-card    { display: flex; flex-direction: column; align-items: flex-start; gap: .2rem;
                          padding: .95rem 1.1rem; border-radius: var(--radius-lg); border: 1px solid var(--outline-variant);
                          background: var(--surface-container); cursor: pointer; transition: border-color 150ms, background 150ms;
                          text-align: left; }
        .format-card:hover, .format-card.selected { border-color: var(--primary); }
        .format-card.selected { background: var(--primary-container); }
        .format-icon  { font-size: 1.25rem; }
        .format-label { font-weight: 600; font-size: .9rem; color: var(--on-surface); }
        .format-hint  { font-size: .75rem; color: var(--on-surface-dim); }

        .drop-zone    { width: 100%; border: 2px dashed var(--outline); border-radius: var(--radius-xl);
                        padding: 3rem 2rem; text-align: center; cursor: pointer;
                        background: var(--surface-container-lowest); font: inherit; color: inherit;
                        transition: border-color 200ms, background 200ms; }
        .drop-zone:hover, .drop-zone.drag-over { border-color: var(--primary); background: var(--primary-container); }
        .drop-zone.loading { cursor: default; pointer-events: none; }
        .drop-loading { display: flex; align-items: center; justify-content: center; gap: .75rem; font-size: .9375rem; }
        .drop-icon    { font-size: 2.5rem; margin-bottom: .5rem; }
        .drop-text    { font-size: 1rem; font-weight: 600; color: var(--on-surface); }
        .drop-link    { color: var(--primary); }
        .drop-sub     { font-size: .8125rem; color: var(--on-surface-dim); margin-top: .25rem; }

        .spinner      { width: 20px; height: 20px; border: 2px solid var(--primary-dim);
                        border-top-color: var(--primary); border-radius: 50%;
                        animation: spin 600ms linear infinite; }
        .spinner-sm   { display: inline-block; width: 14px; height: 14px; border: 2px solid var(--primary-dim);
                        border-top-color: var(--on-primary); border-radius: 50%; animation: spin 600ms linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }

        .import-result { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
        .result-stat   { padding: .35rem .875rem; border-radius: 999px; font-size: .8125rem; font-weight: 600; }
        .result-stat.success { background: var(--secondary-container); color: var(--on-secondary-container); border: 1px solid var(--secondary-dim); }
        .result-stat.warn    { background: var(--tertiary-container); color: var(--tertiary); border: 1px solid var(--outline-variant); }
        .result-errors { font-size: .8125rem; color: var(--on-surface-variant); }
        .result-errors ul { margin: .35rem 0 0 1rem; }

        .export-grid  { display: flex; flex-direction: column; gap: .75rem; }
        .export-card  { display: flex; align-items: center; justify-content: space-between;
                        padding: 1rem 1.25rem; border-radius: var(--radius-lg); border: 1px solid var(--outline-variant);
                        background: var(--surface-container); transition: border-color 150ms; box-shadow: var(--shadow-ambient); }
        .export-card:hover { border-color: var(--primary); }
        .export-card-left { display: flex; align-items: center; gap: .875rem; }
        .export-icon  { font-size: 1.375rem; }
        .export-label { font-weight: 600; font-size: .9375rem; color: var(--on-surface); }
        .export-desc  { font-size: .8125rem; color: var(--on-surface-dim); margin-top: .15rem; }
        .btn-export   { width: 38px; height: 38px; border-radius: var(--radius-md); border: 1px solid var(--outline);
                        background: var(--surface-container-high); color: var(--primary);
                        font-size: 1rem; font-weight: 700; cursor: pointer; display: flex;
                        align-items: center; justify-content: center; transition: background 150ms, color 150ms; }
        .btn-export:hover { background: var(--primary); color: var(--on-primary); }
        .btn-export:disabled { opacity: .5; cursor: not-allowed; }
      `}</style>
    </div>
  );
};

export default ImportExportPage;
