import { useEffect, useRef, useState, useMemo } from 'react';
import ForceGraph2D from 'react-force-graph-2d';
import { useNavigate } from 'react-router-dom';
import { Plus, Minus, RotateCcw, Download, ArrowRight, Sparkles, Network } from 'lucide-react';
import { apiUrl } from '../lib/api';

function readThemePalette() {
  const styles = getComputedStyle(document.documentElement);
  const get = (key: string, fallback: string) => styles.getPropertyValue(key).trim() || fallback;
  const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
  return {
    primary: get('--primary', isDark ? '#EC7442' : '#C2410C'),
    secondary: get('--secondary', isDark ? '#34D3B7' : '#0F766E'),
    label: get('--on-surface', isDark ? '#F2EDE4' : '#1B1917'),
    labelMuted: get('--on-surface-variant', isDark ? '#BDB5A8' : '#4F4940'),
    linkColor: isDark ? 'rgba(236, 116, 66, 0.34)' : 'rgba(194, 65, 12, 0.28)',
    halo: isDark ? 'rgba(236, 116, 66, 0.22)' : 'rgba(194, 65, 12, 0.16)',
    core: isDark ? '#0E0D0C' : '#FCFBF8',
  };
}

export default function KnowledgeGraph() {
  const [data, setData] = useState({ nodes: [], links: [] });
  const [dimensions, setDimensions] = useState({ width: 800, height: 600 });
  const [selectedNode, setSelectedNode] = useState<any>(null);
  const [filter, setFilter] = useState('all');
  const [palette, setPalette] = useState(() => readThemePalette());
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<any>(null);
  const lowResourceMode = localStorage.getItem('sb_low_resource_mode') === '1';

  // Keep canvas palette synced with light/dark theme switches
  useEffect(() => {
    const sync = () => setPalette(readThemePalette());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  const filteredData = useMemo(() => {
    if (filter === 'all') return data;
    const filteredNodes = data.nodes.filter((n: any) => {
      if (filter === 'ai') return n.group === 'ai';
      if (filter === 'manual') return n.group !== 'ai';
      if (filter === 'tag') return n.tags && n.tags.length > 0;
      return true;
    });
    const nodeIds = new Set(filteredNodes.map((n: any) => n.id));
    const filteredLinks = data.links.filter((l: any) => {
      const srcId = typeof l.source === 'object' ? l.source?.id : l.source;
      const tgtId = typeof l.target === 'object' ? l.target?.id : l.target;
      return nodeIds.has(srcId) && nodeIds.has(tgtId);
    });
    return { nodes: filteredNodes, links: filteredLinks };
  }, [data, filter]);

  const getConnectionCount = (nodeId: string) => {
    return filteredData.links.filter((l: any) =>
      (typeof l.source === 'object' ? l.source?.id : l.source) === nodeId ||
      (typeof l.target === 'object' ? l.target?.id : l.target) === nodeId
    ).length;
  };

  useEffect(() => {
    fetch(apiUrl('/api/graph'))
      .then((res) => (res.ok ? res.json() : { nodes: [], links: [] }))
      .then(setData)
      .catch(console.error);
  }, []);

  const renderData = useMemo(() => {
    if (!lowResourceMode) return filteredData;
    const nodes = filteredData.nodes.slice(0, 120);
    const nodeIds = new Set(nodes.map((node: any) => node.id));
    const links = filteredData.links.filter((link: any) => {
      const srcId = typeof link.source === 'object' ? link.source?.id : link.source;
      const tgtId = typeof link.target === 'object' ? link.target?.id : link.target;
      return nodeIds.has(srcId) && nodeIds.has(tgtId);
    }).slice(0, 220);
    return { nodes, links };
  }, [filteredData, lowResourceMode]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let frameId = 0;
    const syncDimensions = () => {
      frameId = 0;
      const nextWidth = container.offsetWidth;
      const nextHeight = container.offsetHeight;
      setDimensions((current) => {
        if (current.width === nextWidth && current.height === nextHeight) return current;
        return { width: nextWidth, height: nextHeight };
      });
    };
    const scheduleSync = () => { if (frameId) return; frameId = window.requestAnimationFrame(syncDimensions); };
    scheduleSync();
    const resizeObserver = new ResizeObserver(scheduleSync);
    resizeObserver.observe(container);
    return () => { resizeObserver.disconnect(); if (frameId) window.cancelAnimationFrame(frameId); };
  }, []);

  const handleZoom = (dir: 'in' | 'out' | 'reset') => {
    if (!graphRef.current) return;
    const g = graphRef.current;
    if (dir === 'reset') { g.zoomToFit(400); return; }
    const currentZoom = g.zoom();
    g.zoom(dir === 'in' ? currentZoom * 1.3 : currentZoom * 0.7, 300);
  };

  const filters = [
    { key: 'all', label: 'All Nodes', accent: false },
    { key: 'tag', label: 'Tagged', accent: false },
    { key: 'ai', label: 'AI Links', accent: true },
    { key: 'manual', label: 'Manual Entries', accent: false },
  ];

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', padding: '20px 28px 24px', overflow: 'hidden' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, flexShrink: 0, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <span className="label-xs" style={{ color: 'var(--secondary)', display: 'block', marginBottom: 2 }}>
            Semantic Constellation
          </span>
          <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: '2rem', fontWeight: 400, lineHeight: 1 }}>
            Knowledge Graph
          </h1>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', maxWidth: '100%' }}>
          <div style={{ display: 'flex', gap: 4, background: 'var(--surface-container)', padding: 4, borderRadius: 'var(--radius-full)', border: '1px solid var(--outline-variant)', overflowX: 'auto', flexWrap: 'nowrap', maxWidth: '100%' }}>
            {filters.map((f) => {
              const active = filter === f.key;
              return (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(f.key)}
                  style={{
                    padding: '5px 12px',
                    borderRadius: 'var(--radius-full)',
                    border: 'none',
                    background: active
                      ? (f.accent ? 'var(--secondary-container)' : 'var(--primary-container)')
                      : 'transparent',
                    color: active
                      ? (f.accent ? 'var(--on-secondary-container)' : 'var(--on-primary-container)')
                      : 'var(--on-surface-variant)',
                    fontSize: '0.72rem',
                    fontWeight: active ? 600 : 500,
                    cursor: 'pointer',
                    transition: 'all 160ms',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  {f.accent && <Sparkles size={11} />}
                  {f.label}
                </button>
              );
            })}
          </div>

          <span className="kbd-chip" style={{ padding: '6px 10px', fontSize: '0.6875rem' }}>
            {renderData.nodes.length} nodes · {renderData.links.length} links
          </span>
        </div>
      </div>

      {/* Main Split */}
      <div className="nv-graph-layout">
        {/* Canvas */}
        <div
          ref={containerRef}
          className="nv-bento-card nv-graph-canvas"
          style={{
            flex: 1,
            overflow: 'hidden',
            background: 'var(--surface-container-lowest)',
            position: 'relative',
          }}
        >
          {renderData.nodes.length === 0 ? (
            <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, padding: '32px 68px 32px 24px', textAlign: 'center' }}>
              <Network size={28} style={{ color: 'var(--on-surface-dim)', opacity: 0.6 }} />
              <div style={{ fontWeight: 600, fontSize: '0.9375rem' }}>No connections to display yet</div>
              <p style={{ fontSize: '0.8125rem', color: 'var(--on-surface-dim)', maxWidth: 340 }}>
                Create notes and connect them with <code className="mono">[[wikilinks]]</code> to watch your constellation form.
              </p>
            </div>
          ) : (
            dimensions.width > 0 && (
              <ForceGraph2D
                ref={graphRef}
                width={dimensions.width}
                height={dimensions.height}
                graphData={renderData}
                autoPauseRedraw
                cooldownTicks={lowResourceMode ? 30 : 80}
                cooldownTime={lowResourceMode ? 1200 : 2500}
                d3AlphaDecay={lowResourceMode ? 0.18 : 0.08}
                nodeLabel="name"
                nodeVal="val"
                linkDirectionalArrowLength={3.5}
                linkDirectionalArrowRelPos={1}
                onNodeClick={(node: any) => setSelectedNode(node)}
                nodeCanvasObject={(node: any, ctx, globalScale) => {
                  if (typeof node.x !== 'number' || typeof node.y !== 'number') return;
                  const x = node.x;
                  const y = node.y;
                  const size = (node.val || 4) * 1.5;
                  const isSelected = selectedNode?.id === node.id;
                  const isAI = node.group === 'ai';

                  if (isSelected) {
                    ctx.beginPath();
                    ctx.arc(x, y, size + 7, 0, 2 * Math.PI);
                    ctx.fillStyle = palette.halo;
                    ctx.fill();
                  }

                  ctx.beginPath();
                  ctx.arc(x, y, size, 0, 2 * Math.PI);
                  ctx.fillStyle = isAI ? palette.secondary : palette.primary;
                  ctx.fill();

                  if (isSelected) {
                    ctx.beginPath();
                    ctx.arc(x, y, size * 0.36, 0, 2 * Math.PI);
                    ctx.fillStyle = palette.core;
                    ctx.fill();
                  }

                  if (globalScale > 1.15 || isSelected) {
                    ctx.font = `${isSelected ? 600 : 500} ${11 / globalScale}px "Public Sans", sans-serif`;
                    ctx.fillStyle = isSelected ? palette.label : palette.labelMuted;
                    ctx.textAlign = 'center';
                    ctx.fillText(node.name || '', x, y + size + 11 / globalScale);
                  }
                }}
                linkColor={() => palette.linkColor}
                linkWidth={1.4}
              />
            )
          )}

          {/* Floating Zoom Glass Dock */}
          <div
            className="glass-panel"
            style={{
              position: 'absolute',
              top: 14,
              right: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              padding: 6,
              borderRadius: 'var(--radius-lg)',
            }}
          >
            {[
              { icon: <Plus size={15} />, label: 'Zoom in', action: () => handleZoom('in') },
              { icon: <Minus size={15} />, label: 'Zoom out', action: () => handleZoom('out') },
              { icon: <RotateCcw size={15} />, label: 'Fit graph', action: () => handleZoom('reset') },
            ].map((ctrl) => (
              <button
                key={ctrl.label}
                type="button"
                aria-label={ctrl.label}
                title={ctrl.label}
                onClick={ctrl.action}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 'var(--radius-md)',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--on-surface-variant)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transition: 'background 160ms, color 160ms',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'var(--surface-variant)';
                  e.currentTarget.style.color = 'var(--on-surface)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.color = 'var(--on-surface-variant)';
                }}
              >
                {ctrl.icon}
              </button>
            ))}
            <div style={{ height: 1, background: 'var(--outline-variant)', margin: '2px 4px' }} />
            <button
              type="button"
              aria-label="Export PNG"
              title="Export graph as PNG"
              onClick={() => {
                const canvas = containerRef.current?.querySelector('canvas');
                if (!canvas) return;
                const link = document.createElement('a');
                link.download = 'knowledge-graph.png';
                link.href = canvas.toDataURL('image/png');
                link.click();
              }}
              style={{
                width: 32,
                height: 32,
                borderRadius: 'var(--radius-md)',
                background: 'transparent',
                border: 'none',
                color: 'var(--on-surface-variant)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Download size={15} />
            </button>
          </div>
        </div>

        {/* Inspector Rail */}
        <aside className="nv-graph-rail">
          {selectedNode && (
            <div className="animate-fade-in nv-bento-card" style={{ padding: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <span className="label-xs" style={{ color: 'var(--primary)' }}>Active Node</span>
                <span className="mono" style={{ fontSize: '0.625rem', color: 'var(--secondary)' }}>
                  {getConnectionCount(selectedNode.id)} links
                </span>
              </div>

              <h3 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.4rem', fontWeight: 400, marginBottom: 8, lineHeight: 1.15 }}>
                {selectedNode.name || 'Unnamed Node'}
              </h3>

              <p style={{ fontSize: '0.8125rem', color: 'var(--on-surface-variant)', lineHeight: 1.5, marginBottom: 14 }}>
                {selectedNode.description || 'Explore connected concepts across your vault.'}
              </p>

              {selectedNode.tags && Array.isArray(selectedNode.tags) && selectedNode.tags.length > 0 && (
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 14 }}>
                  {selectedNode.tags.map((t: string) => (
                    <span key={t} className="tag" style={{ fontSize: '0.625rem' }}>#{t}</span>
                  ))}
                </div>
              )}

              <button
                type="button"
                className="btn"
                onClick={() => navigate(`/notes/${selectedNode.id}`)}
                style={{ width: '100%', fontSize: '0.75rem' }}
              >
                Open Note <ArrowRight size={13} />
              </button>
            </div>
          )}

          <div
            className="nv-bento-card"
            style={{
              padding: 18,
              background: 'var(--secondary-container)',
              borderColor: 'var(--secondary-dim)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8, color: 'var(--on-secondary-container)' }}>
              <Sparkles size={14} />
              <span style={{ fontWeight: 600, fontSize: '0.84375rem' }}>Neural Insight</span>
            </div>
            <p style={{ fontSize: '0.8rem', color: 'var(--on-surface-variant)', lineHeight: 1.55, marginBottom: 14 }}>
              Zoom into clusters to spot bridges between distant topics.
              {lowResourceMode ? ' Lightweight mode is active.' : ''}
            </p>
            <button type="button" className="btn-secondary" onClick={() => navigate('/inbox')} style={{ width: '100%', fontSize: '0.75rem' }}>
              Review Suggested Links
            </button>
          </div>

          <div className="nv-bento-card" style={{ padding: 14 }}>
            <span className="label-xs" style={{ marginBottom: 10, display: 'block' }}>Legend</span>
            {[
              { color: palette.primary, label: 'Manual Entry' },
              { color: palette.secondary, label: 'AI Suggested' },
              { line: 'solid', label: 'Strong Link' },
              { line: 'dashed', label: 'Weak Reference' },
            ].map((item, i) => (
              <div
                key={i}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  padding: '5px 0',
                  fontSize: '0.75rem',
                  color: 'var(--on-surface-variant)',
                }}
              >
                {item.color ? (
                  <div style={{ width: 9, height: 9, borderRadius: '50%', background: item.color, flexShrink: 0 }} />
                ) : (
                  <div
                    style={{
                      width: 16,
                      height: 0,
                      borderTop: item.line === 'dashed' ? '1.5px dashed var(--on-surface-dim)' : '1.5px solid var(--on-surface-variant)',
                      flexShrink: 0,
                    }}
                  />
                )}
                {item.label}
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
