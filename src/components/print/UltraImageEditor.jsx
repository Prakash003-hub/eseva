/**
 * Ultra Image Editing – Symbol Print Workspace
 * Complete mobile-first & desktop-responsive document scanning and page-wise image editor:
 * - Page thumbnails (Add Gallery/Camera, Replace, Duplicate, Delete, Drag & Arrow Reorder)
 * - Auto Edge, Perspective, Skew, Blur & Quality Detection
 * - 4-Corner Interactive Perspective Crop + Rotation + De-Skew
 * - Modes: Original, Color, Grayscale, Black & White (Adaptive), Document Enhance
 * - Basic + Expandable Advanced Adjustments (Exposure, Shadows, Highlights, Gamma, Sharpness, Noise, Bg Cleanup)
 * - Per-page Undo/Redo + Compare Original + Optional Bulk Editing + IndexedDB Autosave status
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ImagePlus,
  Crop,
  RotateCw,
  RotateCcw,
  FlipHorizontal,
  FlipVertical,
  Sparkles,
  Sliders,
  Layers,
  Undo2,
  Redo2,
  Eye,
  RefreshCw,
  Trash2,
  Copy,
  ArrowLeft,
  ArrowRight,
  ZoomIn,
  ZoomOut,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  CheckCircle2,
  Maximize2,
  Wand2,
  CheckSquare
} from 'lucide-react';
import {
  createDefaultEditState,
  renderProcessedImage,
  canvasToDataUrl
} from '../../utils/imageEditor';

const DEFAULT_CORNERS = {
  tl: { x: 0.02, y: 0.02 },
  tr: { x: 0.98, y: 0.02 },
  br: { x: 0.98, y: 0.98 },
  bl: { x: 0.02, y: 0.98 }
};

const MODES = [
  { id: 'none', label: 'Original', desc: 'Natural colors' },
  { id: 'color', label: 'Color', desc: 'Vivid crisp ink' },
  { id: 'grayscale', label: 'Grayscale', desc: 'Clean neutral gray' },
  { id: 'bw', label: 'Black & White', desc: 'Adaptive high-contrast' },
  { id: 'doc_enhance', label: 'Doc Enhance', desc: 'Shadow removal & clean white' }
];

function cloneState(s) {
  return JSON.parse(JSON.stringify(s || createDefaultEditState()));
}

export default function UltraImageEditor({
  pages = [],
  onPagesChange,
  onOpenCamera,
  onAddGalleryFiles,
  onOpenLayout,
  onGenerateAndContinue,
  isGeneratingPdf = false,
  autosaveStatus = 'Saved locally',
  layoutLabel = '1 per page • A4'
}) {
  const [activeId, setActiveId] = useState(() => pages[0]?.id || null);
  const [activeTool, setActiveTool] = useState('modes'); // 'crop' | 'rotate' | 'modes' | 'adjust' | 'bulk'
  const [showAdvancedSliders, setShowAdvancedSliders] = useState(false);
  const [showQualityPanel, setShowQualityPanel] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [isComparingOriginal, setIsComparingOriginal] = useState(false);
  const [selectedBulkIds, setSelectedBulkIds] = useState(new Set());
  const [dragIndex, setDragIndex] = useState(null);

  // Per-page preview cache & undo/redo stacks (kept cleanly in refs/state keyed by page ID)
  const [previewMap, setPreviewMap] = useState({}); // { [id]: dataUrl }
  const [isRenderingActive, setIsRenderingActive] = useState(false);
  const historyRef = useRef({}); // { [id]: { past: [], future: [] } }
  const renderTimerRef = useRef(null);
  const cropStageRef = useRef(null);
  const draggingCornerRef = useRef(null);

  // Sync activeId if pages list changes (e.g. deletion or addition)
  useEffect(() => {
    if (pages.length === 0) {
      setActiveId(null);
      return;
    }
    if (!activeId || !pages.some((p) => p.id === activeId)) {
      setActiveId(pages[0].id);
    }
  }, [pages, activeId]);

  const activeIndex = useMemo(
    () => Math.max(0, pages.findIndex((p) => p.id === activeId)),
    [pages, activeId]
  );
  const activePage = pages[activeIndex] || null;
  const activeEditState = useMemo(
    () => ({ ...createDefaultEditState(), ...(activePage?.editState || {}) }),
    [activePage]
  );

  // Render active page preview via Web Worker whenever its editState changes (debounced 40ms for silky sliders)
  useEffect(() => {
    if (!activePage) return;
    const source = activePage.originalUrl || activePage.previewUrl;
    if (!source) return;

    if (renderTimerRef.current) clearTimeout(renderTimerRef.current);
    let cancelled = false;

    renderTimerRef.current = setTimeout(async () => {
      setIsRenderingActive(true);
      try {
        const canvas = await renderProcessedImage(source, activePage.editState || {}, { maxDim: 1100 });
        if (cancelled) return;
        const url = canvasToDataUrl(canvas, 'image/jpeg', 0.88);
        setPreviewMap((prev) => ({ ...prev, [activePage.id]: url }));
      } catch (err) {
        console.warn('[UltraEditor Preview Error]:', err);
      } finally {
        if (!cancelled) setIsRenderingActive(false);
      }
    }, 35);

    return () => {
      cancelled = true;
      if (renderTimerRef.current) clearTimeout(renderTimerRef.current);
    };
  }, [activePage?.id, activePage?.originalUrl, activePage?.editState]);

  // Also pre-render lightweight thumbnails for any newly added pages without previewMap entries
  useEffect(() => {
    let cancelled = false;
    const renderMissingThumbs = async () => {
      for (const page of pages) {
        if (cancelled) break;
        if (previewMap[page.id]) continue;
        const src = page.originalUrl || page.previewUrl;
        if (!src) continue;
        try {
          const c = await renderProcessedImage(src, page.editState || {}, { maxDim: 420 });
          if (cancelled) break;
          const u = canvasToDataUrl(c, 'image/jpeg', 0.82);
          setPreviewMap((prev) => (prev[page.id] ? prev : { ...prev, [page.id]: u }));
        } catch {
          // ignore
        }
      }
    };
    renderMissingThumbs();
    return () => {
      cancelled = true;
    };
  }, [pages]);

  // --- NON-DESTRUCTIVE PAGE MUTATION WITH PER-PAGE UNDO/REDO ---
  const commitPageEdit = (pageId, updater, recordHistory = true) => {
    onPagesChange(
      pages.map((p) => {
        if (p.id !== pageId) return p;
        const prevState = cloneState(p.editState);
        const nextState = typeof updater === 'function' ? updater(prevState) : { ...prevState, ...updater };

        if (recordHistory) {
          const stack = historyRef.current[pageId] || { past: [], future: [] };
          stack.past = [...stack.past.slice(-24), prevState];
          stack.future = [];
          historyRef.current[pageId] = stack;
        }
        return { ...p, editState: nextState };
      })
    );
  };

  const handleUndo = () => {
    if (!activePage) return;
    const stack = historyRef.current[activePage.id];
    if (!stack || stack.past.length === 0) return;
    const prev = stack.past[stack.past.length - 1];
    stack.past = stack.past.slice(0, -1);
    stack.future = [cloneState(activePage.editState), ...stack.future];
    commitPageEdit(activePage.id, prev, false);
  };

  const handleRedo = () => {
    if (!activePage) return;
    const stack = historyRef.current[activePage.id];
    if (!stack || stack.future.length === 0) return;
    const next = stack.future[0];
    stack.future = stack.future.slice(1);
    stack.past = [...stack.past, cloneState(activePage.editState)];
    commitPageEdit(activePage.id, next, false);
  };

  const handleResetActivePage = () => {
    if (!activePage) return;
    commitPageEdit(activePage.id, createDefaultEditState(), true);
  };

  const canUndo = Boolean(activePage && historyRef.current[activePage.id]?.past?.length > 0);
  const canRedo = Boolean(activePage && historyRef.current[activePage.id]?.future?.length > 0);

  // --- PAGE COLLECTION ACTIONS ---
  const handleDuplicatePage = (page) => {
    const newId = `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const copy = {
      ...page,
      id: newId,
      name: `${page.name.replace(/\.[^/.]+$/, '')}_copy.jpg`,
      editState: cloneState(page.editState)
    };
    const idx = pages.findIndex((p) => p.id === page.id);
    const next = [...pages];
    next.splice(idx + 1, 0, copy);
    onPagesChange(next);
    setActiveId(newId);
  };

  const handleDeletePage = (id) => {
    if (pages.length <= 1) {
      if (!window.confirm('Remove the last page and return to upload options?')) return;
    }
    const next = pages.filter((p) => p.id !== id);
    onPagesChange(next);
    setSelectedBulkIds((prev) => {
      const c = new Set(prev);
      c.delete(id);
      return c;
    });
  };

  const handleMovePage = (fromIdx, toIdx) => {
    if (toIdx < 0 || toIdx >= pages.length || fromIdx === toIdx) return;
    const next = [...pages];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onPagesChange(next);
  };

  const handleReplaceActivePage = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activePage) return;

    const previewUrl = URL.createObjectURL(file);
    const updated = pages.map((p) =>
      p.id === activePage.id
        ? {
            ...p,
            file,
            originalBlob: file,
            name: file.name,
            size: (file.size / 1024).toFixed(1) + ' KB',
            previewUrl,
            originalUrl: previewUrl,
            editState: createDefaultEditState(),
            analysis: null
          }
        : p
    );
    setPreviewMap((prev) => {
      const copy = { ...prev };
      delete copy[activePage.id];
      return copy;
    });
    onPagesChange(updated);
  };

  // --- BULK ACTIONS ---
  const applyBulkChanges = (targetAll = false, customPatch = null) => {
    if (!activePage) return;
    const targets = targetAll
      ? new Set(pages.map((p) => p.id))
      : selectedBulkIds;
    if (targets.size === 0) {
      alert('Select one or more pages first or click "Apply to All Pages".');
      return;
    }

    const patch = customPatch || {
      filter: activeEditState.filter,
      brightness: activeEditState.brightness,
      contrast: activeEditState.contrast,
      saturation: activeEditState.saturation,
      exposure: activeEditState.exposure,
      shadows: activeEditState.shadows,
      highlights: activeEditState.highlights,
      gamma: activeEditState.gamma,
      sharpness: activeEditState.sharpness,
      noiseReduction: activeEditState.noiseReduction,
      backgroundCleanup: activeEditState.backgroundCleanup
    };

    const next = pages.map((p) => {
      if (!targets.has(p.id)) return p;
      const updatedState = { ...createDefaultEditState(), ...p.editState, ...patch };
      return { ...p, editState: updatedState };
    });

    // Clear thumbnail cache for modified pages so previews refresh cleanly
    setPreviewMap((prev) => {
      const copy = { ...prev };
      targets.forEach((id) => delete copy[id]);
      return copy;
    });

    onPagesChange(next);
  };

  const handleBulkRotate = (degrees, targetAll = false) => {
    const targets = targetAll ? new Set(pages.map((p) => p.id)) : selectedBulkIds;
    if (targets.size === 0) {
      alert('Select pages or choose All Pages.');
      return;
    }
    const next = pages.map((p) => {
      if (!targets.has(p.id)) return p;
      const curr = p.editState?.rotation || 0;
      return {
        ...p,
        editState: { ...createDefaultEditState(), ...p.editState, rotation: (curr + degrees + 360) % 360 }
      };
    });
    setPreviewMap((prev) => {
      const copy = { ...prev };
      targets.forEach((id) => delete copy[id]);
      return copy;
    });
    onPagesChange(next);
  };

  // --- 4-CORNER PERSPECTIVE CROP DRAG HANDLERS ---
  const activeCorners = activeEditState.corners || activePage?.analysis?.corners || DEFAULT_CORNERS;

  const updateCornerFromPointer = (cornerKey, clientX, clientY) => {
    const container = cropStageRef.current;
    if (!container || !activePage) return;
    const rect = container.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const nx = Math.max(0.01, Math.min(0.99, (clientX - rect.left) / rect.width));
    const ny = Math.max(0.01, Math.min(0.99, (clientY - rect.top) / rect.height));

    const nextCorners = {
      ...activeCorners,
      [cornerKey]: { x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) }
    };
    commitPageEdit(activePage.id, { corners: nextCorners }, false);
  };

  const handleCornerPointerDown = (cornerKey, e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!activePage) return;
    // Snapshot state once on drag start for Undo
    const stack = historyRef.current[activePage.id] || { past: [], future: [] };
    stack.past = [...stack.past.slice(-24), cloneState(activePage.editState)];
    stack.future = [];
    historyRef.current[activePage.id] = stack;

    draggingCornerRef.current = cornerKey;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    updateCornerFromPointer(cornerKey, e.clientX, e.clientY);
  };

  const handleCornerPointerMove = (e) => {
    if (!draggingCornerRef.current) return;
    e.preventDefault();
    updateCornerFromPointer(draggingCornerRef.current, e.clientX, e.clientY);
  };

  const handleCornerPointerUp = () => {
    draggingCornerRef.current = null;
  };

  // --- QUALITY VALIDATION SUMMARY ---
  const qualitySummary = useMemo(() => {
    const warnings = [];
    pages.forEach((p, idx) => {
      if (p.analysis?.warnings?.length) {
        warnings.push({ pageNumber: idx + 1, id: p.id, name: p.name, items: p.analysis.warnings });
      }
    });
    return warnings;
  }, [pages]);

  if (!activePage) return null;

  const activePreviewSrc = isComparingOriginal
    ? (activePage.originalUrl || activePage.previewUrl)
    : (previewMap[activePage.id] || activePage.originalUrl || activePage.previewUrl);

  const sliderRow = (label, key, min, max, step = 1, unit = '', defaultVal = 0) => (
    <div key={key} style={{ marginBottom: '10px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.73rem', fontWeight: 700, color: '#334155', marginBottom: '2px' }}>
        <span>{label}</span>
        <span style={{ fontFamily: 'monospace', color: Number(activeEditState[key]) !== defaultVal ? '#059669' : '#64748b' }}>
          {activeEditState[key]}{unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={activeEditState[key] ?? defaultVal}
        onChange={(e) => {
          const val = step < 1 ? parseFloat(e.target.value) : parseInt(e.target.value, 10);
          commitPageEdit(activePage.id, { [key]: val }, false);
        }}
        style={{ width: '100%', accentColor: '#10b981', cursor: 'pointer' }}
      />
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', paddingBottom: '74px' }}>

      {/* TOP WORKSPACE HEADER */}
      <div
        style={{
          background: '#ffffff',
          borderRadius: '16px',
          border: '1.5px solid #e2e8f0',
          padding: '12px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          boxShadow: '0 2px 10px rgba(0,0,0,0.03)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#0f172a' }}>
                Ultra Scanner Studio
              </h3>
              <span style={{ fontSize: '0.7rem', fontWeight: 800, background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', padding: '2px 8px', borderRadius: '999px' }}>
                Page {activeIndex + 1} / {pages.length}
              </span>
              {activePage.analysis && (
                <button
                  type="button"
                  onClick={() => setShowQualityPanel((v) => !v)}
                  style={{
                    fontSize: '0.68rem',
                    fontWeight: 800,
                    background: activePage.analysis.qualityStatus === 'good' ? '#f0fdf4' : '#fffbeb',
                    color: activePage.analysis.qualityStatus === 'good' ? '#15803d' : '#b45309',
                    border: activePage.analysis.qualityStatus === 'good' ? '1px solid #bbf7d0' : '1px solid #fde68a',
                    padding: '2px 8px',
                    borderRadius: '999px',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px'
                  }}
                >
                  {activePage.analysis.qualityStatus === 'good' ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
                  <span>{activePage.analysis.qualityLabel}</span>
                </button>
              )}
            </div>
            <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: '2px' }}>
              {activePage.name} • {activePage.analysis?.origWidth || activePage.width || '—'}×{activePage.analysis?.origHeight || activePage.height || '—'}px • {autosaveStatus}
            </div>
          </div>
        </div>

        {/* Top Quick Utility Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={!canUndo}
            onClick={handleUndo}
            title="Undo"
            style={{
              padding: '6px 10px',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              cursor: canUndo ? 'pointer' : 'not-allowed',
              opacity: canUndo ? 1 : 0.45,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '0.75rem',
              fontWeight: 700
            }}
          >
            <Undo2 size={14} /> Undo
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={handleRedo}
            title="Redo"
            style={{
              padding: '6px 10px',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              cursor: canRedo ? 'pointer' : 'not-allowed',
              opacity: canRedo ? 1 : 0.45,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '0.75rem',
              fontWeight: 700
            }}
          >
            <Redo2 size={14} /> Redo
          </button>

          <button
            type="button"
            onPointerDown={() => setIsComparingOriginal(true)}
            onPointerUp={() => setIsComparingOriginal(false)}
            onPointerLeave={() => setIsComparingOriginal(false)}
            onClick={() => setIsComparingOriginal((v) => !v)}
            title="Hold or tap to compare with original"
            style={{
              padding: '6px 10px',
              borderRadius: '8px',
              border: isComparingOriginal ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
              background: isComparingOriginal ? '#eff6ff' : '#ffffff',
              color: isComparingOriginal ? '#1d4ed8' : '#334155',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '0.75rem',
              fontWeight: 700
            }}
          >
            <Eye size={14} /> {isComparingOriginal ? 'Original' : 'Compare'}
          </button>

          <button
            type="button"
            onClick={handleResetActivePage}
            title="Reset active page edits"
            style={{
              padding: '6px 10px',
              borderRadius: '8px',
              border: '1px solid #fecaca',
              background: '#fef2f2',
              color: '#dc2626',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '0.75rem',
              fontWeight: 700
            }}
          >
            <RefreshCw size={13} /> Reset
          </button>

          <button
            type="button"
            onClick={onOpenLayout}
            style={{
              padding: '7px 12px',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              background: '#f8fafc',
              color: '#334155',
              cursor: 'pointer',
              fontSize: '0.76rem',
              fontWeight: 700
            }}
          >
            Layout: {layoutLabel}
          </button>

          <button
            type="button"
            disabled={isGeneratingPdf || pages.length === 0}
            onClick={onGenerateAndContinue}
            style={{
              background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
              color: '#ffffff',
              border: 'none',
              padding: '8px 16px',
              borderRadius: '10px',
              fontWeight: 800,
              fontSize: '0.82rem',
              cursor: isGeneratingPdf ? 'wait' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: '0 4px 12px rgba(16, 185, 129, 0.28)'
            }}
          >
            {isGeneratingPdf ? 'Building PDF...' : 'Complete & Continue'} <ArrowRight size={15} />
          </button>
        </div>
      </div>

      {/* QUALITY VALIDATION ALERT BAR (Optional Expandable Details) */}
      {(showQualityPanel || qualitySummary.length > 0) && (
        <div
          style={{
            background: qualitySummary.length > 0 ? '#fffbeb' : '#f0fdf4',
            border: qualitySummary.length > 0 ? '1px solid #fde68a' : '1px solid #bbf7d0',
            borderRadius: '12px',
            padding: '10px 14px',
            fontSize: '0.76rem',
            color: qualitySummary.length > 0 ? '#92400e' : '#166534',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap'
          }}
        >
          <div>
            <strong>
              {qualitySummary.length > 0
                ? `Quality Check (${qualitySummary.length} page notice${qualitySummary.length > 1 ? 's' : ''}):`
                : 'All pages look sharp and ready for high-quality A4 print!'}
            </strong>
            {qualitySummary.length > 0 && (
              <div style={{ marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                {qualitySummary.map((w) => (
                  <span key={w.id}>
                    • <strong>Page #{w.pageNumber}:</strong> {w.items.join(' • ')}
                  </span>
                ))}
              </div>
            )}
          </div>
          {activePage.analysis?.warnings?.length > 0 && activeEditState.filter === 'none' && (
            <button
              type="button"
              onClick={() => commitPageEdit(activePage.id, { filter: 'doc_enhance', backgroundCleanup: 75, sharpness: 25 })}
              style={{
                background: '#10b981',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                padding: '6px 12px',
                fontSize: '0.74rem',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px'
              }}
            >
              <Wand2 size={13} /> Auto Fix Readability
            </button>
          )}
        </div>
      )}

      {/* MAIN WORKSPACE SPLIT: LARGE PREVIEW + TOOLS */}
      <div className="ultra-editor-grid">

        {/* LEFT / TOP: LARGE DOCUMENT PREVIEW & PERSPECTIVE CROP STAGE */}
        <div
          style={{
            background: '#0f172a',
            borderRadius: '18px',
            border: '1.5px solid #1e293b',
            padding: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            minHeight: '360px',
            position: 'relative',
            overflow: 'hidden'
          }}
        >
          {/* Floating Preview Top Bar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', zIndex: 3 }}>
            <span
              style={{
                fontSize: '0.72rem',
                fontWeight: 700,
                color: '#cbd5e1',
                background: 'rgba(255,255,255,0.08)',
                padding: '4px 10px',
                borderRadius: '999px'
              }}
            >
              {activeTool === 'crop'
                ? 'Drag 4 corners to align document edges'
                : isComparingOriginal
                  ? 'Viewing Original Image'
                  : `Mode: ${MODES.find((m) => m.id === activeEditState.filter)?.label || 'Custom'}`}
            </span>

            {activeTool !== 'crop' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
                  style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none', borderRadius: '6px', width: '28px', height: '28px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  title="Zoom Out"
                >
                  <ZoomOut size={14} />
                </button>
                <span style={{ color: '#e2e8f0', fontSize: '0.72rem', fontWeight: 700, minWidth: '40px', textAlign: 'center' }}>
                  {Math.round(zoomLevel * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                  style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none', borderRadius: '6px', width: '28px', height: '28px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  title="Zoom In"
                >
                  <ZoomIn size={14} />
                </button>
              </div>
            )}
          </div>

          {/* Center Preview Canvas */}
          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'auto',
              minHeight: '300px',
              maxHeight: '520px',
              position: 'relative'
            }}
          >
            {activeTool === 'crop' ? (
              <div
                ref={cropStageRef}
                onPointerMove={handleCornerPointerMove}
                onPointerUp={handleCornerPointerUp}
                onPointerCancel={handleCornerPointerUp}
                style={{
                  position: 'relative',
                  display: 'inline-block',
                  userSelect: 'none',
                  touchAction: 'none',
                  maxWidth: '100%',
                  maxHeight: '460px'
                }}
              >
                <img
                  src={activePage.originalUrl || activePage.previewUrl}
                  alt={activePage.name}
                  style={{
                    display: 'block',
                    maxWidth: '100%',
                    maxHeight: '460px',
                    width: 'auto',
                    height: 'auto',
                    borderRadius: '6px',
                    pointerEvents: 'none'
                  }}
                />
                {/* SVG Quadrilateral Overlay */}
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
                >
                  <polygon
                    points={`${activeCorners.tl.x * 100},${activeCorners.tl.y * 100} ${activeCorners.tr.x * 100},${activeCorners.tr.y * 100} ${activeCorners.br.x * 100},${activeCorners.br.y * 100} ${activeCorners.bl.x * 100},${activeCorners.bl.y * 100}`}
                    fill="rgba(16, 185, 129, 0.16)"
                    stroke="#34d399"
                    strokeWidth="0.9"
                  />
                </svg>

                {/* 4 Draggable Corner Handles */}
                {(['tl', 'tr', 'br', 'bl']).map((key) => {
                  const pt = activeCorners[key];
                  return (
                    <div
                      key={key}
                      onPointerDown={(e) => handleCornerPointerDown(key, e)}
                      style={{
                        position: 'absolute',
                        left: `${pt.x * 100}%`,
                        top: `${pt.y * 100}%`,
                        transform: 'translate(-50%, -50%)',
                        width: '28px',
                        height: '28px',
                        borderRadius: '50%',
                        background: '#10b981',
                        border: '3px solid #ffffff',
                        boxShadow: '0 2px 10px rgba(0,0,0,0.45)',
                        cursor: 'grab',
                        touchAction: 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 5
                      }}
                      title={`Drag ${key.toUpperCase()} corner`}
                    >
                      <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#ffffff' }} />
                    </div>
                  );
                })}
              </div>
            ) : (
              <img
                src={activePreviewSrc}
                alt={activePage.name}
                style={{
                  maxHeight: zoomLevel === 1 ? '460px' : 'none',
                  maxWidth: zoomLevel === 1 ? '100%' : 'none',
                  width: zoomLevel === 1 ? 'auto' : `${zoomLevel * 100}%`,
                  objectFit: 'contain',
                  borderRadius: '6px',
                  boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
                  transition: 'opacity 0.12s ease',
                  opacity: isRenderingActive ? 0.78 : 1,
                  pointerEvents: 'none'
                }}
              />
            )}

            {isRenderingActive && (
              <div
                style={{
                  position: 'absolute',
                  bottom: '10px',
                  right: '10px',
                  background: 'rgba(15, 23, 42, 0.85)',
                  color: '#34d399',
                  padding: '4px 10px',
                  borderRadius: '999px',
                  fontSize: '0.7rem',
                  fontWeight: 700,
                  border: '1px solid rgba(52, 211, 153, 0.4)'
                }}
              >
                Processing...
              </div>
            )}
          </div>
        </div>

        {/* RIGHT / BOTTOM: SIMPLE TOOLBAR & EXPANDABLE ADVANCED CONTROLS */}
        <div
          style={{
            background: '#ffffff',
            borderRadius: '18px',
            border: '1.5px solid #e2e8f0',
            padding: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}
        >
          {/* Tool Tabs */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '6px' }}>
            {[
              { id: 'crop', label: 'Crop', icon: Crop },
              { id: 'rotate', label: 'Rotate', icon: RotateCw },
              { id: 'modes', label: 'Modes', icon: Sparkles },
              { id: 'adjust', label: 'Adjust', icon: Sliders },
              { id: 'bulk', label: 'Bulk', icon: Layers }
            ].map((tab) => {
              const IconComp = tab.icon;
              const isActive = activeTool === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTool(tab.id)}
                  style={{
                    padding: '8px 4px',
                    borderRadius: '10px',
                    border: isActive ? '1.5px solid #10b981' : '1px solid #e2e8f0',
                    background: isActive ? '#ecfdf5' : '#f8fafc',
                    color: isActive ? '#047857' : '#475569',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '3px',
                    fontSize: '0.7rem',
                    fontWeight: 800
                  }}
                >
                  <IconComp size={16} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* TOOL 1: CROP & PERSPECTIVE */}
          {activeTool === 'crop' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ fontSize: '0.78rem', color: '#475569', lineHeight: 1.4 }}>
                Drag the 4 green corners over the document edges to remove desk/background clutter and fix perspective tilt.
              </div>
              {activePage.analysis?.perspectiveSkew > 4 && (
                <div style={{ fontSize: '0.72rem', color: '#0369a1', background: '#eff6ff', padding: '6px 10px', borderRadius: '8px', fontWeight: 700 }}>
                  Detected perspective skew: {activePage.analysis.perspectiveSkew}%
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    const detected = activePage.analysis?.corners || DEFAULT_CORNERS;
                    commitPageEdit(activePage.id, { corners: detected }, true);
                  }}
                  style={{
                    padding: '9px 10px',
                    borderRadius: '10px',
                    border: '1px solid #a7f3d0',
                    background: '#ecfdf5',
                    color: '#047857',
                    fontWeight: 800,
                    fontSize: '0.76rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px'
                  }}
                >
                  <Wand2 size={14} /> Auto-Detect Edges
                </button>
                <button
                  type="button"
                  onClick={() => commitPageEdit(activePage.id, { corners: null, crop: null }, true)}
                  style={{
                    padding: '9px 10px',
                    borderRadius: '10px',
                    border: '1px solid #cbd5e1',
                    background: '#f8fafc',
                    color: '#334155',
                    fontWeight: 700,
                    fontSize: '0.76rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px'
                  }}
                >
                  <Maximize2 size={14} /> Full Frame
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!activeEditState.corners) {
                    commitPageEdit(activePage.id, { corners: activeCorners }, true);
                  }
                  setActiveTool('modes');
                }}
                style={{
                  width: '100%',
                  padding: '10px',
                  borderRadius: '10px',
                  border: 'none',
                  background: '#10b981',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: '0.82rem',
                  cursor: 'pointer'
                }}
              >
                Apply Perspective Crop ✓
              </button>
            </div>
          )}

          {/* TOOL 2: ROTATE, FLIP & DE-SKEW */}
          {activeTool === 'rotate' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => commitPageEdit(activePage.id, (s) => ({ ...s, rotation: ((s.rotation || 0) - 90 + 360) % 360 }))}
                  style={{ padding: '9px 6px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#f8fafc', fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
                >
                  <RotateCcw size={14} /> Left 90°
                </button>
                <button
                  type="button"
                  onClick={() => commitPageEdit(activePage.id, (s) => ({ ...s, rotation: ((s.rotation || 0) + 90) % 360 }))}
                  style={{ padding: '9px 6px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#f8fafc', fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
                >
                  <RotateCw size={14} /> Right 90°
                </button>
                <button
                  type="button"
                  onClick={() => commitPageEdit(activePage.id, (s) => ({ ...s, rotation: ((s.rotation || 0) + 180) % 360 }))}
                  style={{ padding: '9px 6px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#f8fafc', fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer' }}
                >
                  180°
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => commitPageEdit(activePage.id, (s) => ({ ...s, flipH: !s.flipH }))}
                  style={{
                    padding: '8px',
                    borderRadius: '10px',
                    border: activeEditState.flipH ? '1.5px solid #10b981' : '1px solid #cbd5e1',
                    background: activeEditState.flipH ? '#ecfdf5' : '#f8fafc',
                    fontWeight: 700,
                    fontSize: '0.75rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px'
                  }}
                >
                  <FlipHorizontal size={14} /> Flip Horizontal
                </button>
                <button
                  type="button"
                  onClick={() => commitPageEdit(activePage.id, (s) => ({ ...s, flipV: !s.flipV }))}
                  style={{
                    padding: '8px',
                    borderRadius: '10px',
                    border: activeEditState.flipV ? '1.5px solid #10b981' : '1px solid #cbd5e1',
                    background: activeEditState.flipV ? '#ecfdf5' : '#f8fafc',
                    fontWeight: 700,
                    fontSize: '0.75rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px'
                  }}
                >
                  <FlipVertical size={14} /> Flip Vertical
                </button>
              </div>

              <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '10px' }}>
                {sliderRow('Fine De-Skew / Straighten', 'fineAngle', -15, 15, 0.5, '°', 0)}
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      const autoAngle = activePage.analysis?.skewAngle || 0;
                      commitPageEdit(activePage.id, { fineAngle: autoAngle }, true);
                    }}
                    style={{ flex: 1, padding: '8px', borderRadius: '8px', border: '1px solid #a7f3d0', background: '#ecfdf5', color: '#047857', fontWeight: 700, fontSize: '0.74rem', cursor: 'pointer' }}
                  >
                    Auto De-Skew ({activePage.analysis?.skewAngle || 0}°)
                  </button>
                  <button
                    type="button"
                    onClick={() => commitPageEdit(activePage.id, { fineAngle: 0 }, true)}
                    style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 700, fontSize: '0.74rem', cursor: 'pointer' }}
                  >
                    0°
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TOOL 3: DOCUMENT MODES */}
          {activeTool === 'modes' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {MODES.map((m) => {
                const isSelected = activeEditState.filter === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      const extraPatch = m.id === 'doc_enhance' && activeEditState.backgroundCleanup === 0
                        ? { filter: m.id, backgroundCleanup: 75, sharpness: Math.max(activeEditState.sharpness || 0, 20) }
                        : { filter: m.id };
                      commitPageEdit(activePage.id, extraPatch, true);
                    }}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '12px',
                      border: isSelected ? '2px solid #10b981' : '1px solid #e2e8f0',
                      background: isSelected ? '#f0fdf4' : '#ffffff',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      textAlign: 'left'
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '0.84rem', fontWeight: 800, color: isSelected ? '#047857' : '#0f172a' }}>
                        {m.label}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: '#64748b' }}>{m.desc}</div>
                    </div>
                    {isSelected && <CheckCircle2 size={18} style={{ color: '#10b981' }} />}
                  </button>
                );
              })}
            </div>
          )}

          {/* TOOL 4: BASIC & EXPANDABLE ADVANCED ENHANCE */}
          {activeTool === 'adjust' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {/* Group 1: Core Adjustments */}
              <div style={{ fontSize: '0.74rem', fontWeight: 800, color: '#0f172a', marginBottom: '4px' }}>
                Basic Tone
              </div>
              {sliderRow('Brightness', 'brightness', 50, 170, 1, '%', 100)}
              {sliderRow('Contrast', 'contrast', 50, 180, 1, '%', 100)}
              {sliderRow('Saturation', 'saturation', 0, 200, 1, '%', 100)}

              {/* Expandable Advanced Group */}
              <button
                type="button"
                onClick={() => setShowAdvancedSliders((v) => !v)}
                style={{
                  marginTop: '6px',
                  padding: '8px 10px',
                  borderRadius: '10px',
                  border: '1px solid #e2e8f0',
                  background: '#f8fafc',
                  color: '#1e293b',
                  fontSize: '0.76rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between'
                }}
              >
                <span>Advanced Controls (Exposure, Gamma, Cleanup)</span>
                {showAdvancedSliders ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>

              {showAdvancedSliders && (
                <div style={{ paddingTop: '8px', borderTop: '1px solid #f1f5f9' }}>
                  {sliderRow('Exposure', 'exposure', -60, 60, 1, '', 0)}
                  {sliderRow('Shadows Recovery', 'shadows', -50, 80, 1, '', 0)}
                  {sliderRow('Highlights Control', 'highlights', -80, 50, 1, '', 0)}
                  {sliderRow('Gamma', 'gamma', 0.5, 2.0, 0.05, '', 1.0)}
                  {sliderRow('Sharpness', 'sharpness', 0, 100, 1, '%', 0)}
                  {sliderRow('Noise Reduction', 'noiseReduction', 0, 100, 1, '%', 0)}
                  {sliderRow('Background Cleanup', 'backgroundCleanup', 0, 100, 1, '%', 0)}
                </div>
              )}
            </div>
          )}

          {/* TOOL 5: BULK EDITING */}
          {activeTool === 'bulk' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '0.76rem', fontWeight: 800, color: '#0f172a' }}>
                  {selectedBulkIds.size} of {pages.length} selected
                </span>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => setSelectedBulkIds(new Set(pages.map((p) => p.id)))}
                    style={{ fontSize: '0.7rem', fontWeight: 700, padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedBulkIds(new Set())}
                    style={{ fontSize: '0.7rem', fontWeight: 700, padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}
                  >
                    Clear
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => applyBulkChanges(false)}
                style={{ padding: '9px 12px', borderRadius: '10px', border: '1px solid #a7f3d0', background: '#ecfdf5', color: '#047857', fontWeight: 800, fontSize: '0.76rem', cursor: 'pointer' }}
              >
                Apply Current Page Style to Selected ({selectedBulkIds.size})
              </button>
              <button
                type="button"
                onClick={() => applyBulkChanges(true)}
                style={{ padding: '9px 12px', borderRadius: '10px', border: '1px solid #10b981', background: '#10b981', color: '#ffffff', fontWeight: 800, fontSize: '0.76rem', cursor: 'pointer' }}
              >
                Apply Current Page Style to All ({pages.length})
              </button>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', borderTop: '1px solid #f1f5f9', paddingTop: '8px' }}>
                <button
                  type="button"
                  onClick={() => handleBulkRotate(90, selectedBulkIds.size === 0)}
                  style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#f8fafc', fontWeight: 700, fontSize: '0.73rem', cursor: 'pointer' }}
                >
                  Rotate +90° ({selectedBulkIds.size || 'All'})
                </button>
                <button
                  type="button"
                  onClick={() => applyBulkChanges(selectedBulkIds.size === 0, { filter: 'doc_enhance', backgroundCleanup: 75, sharpness: 20 })}
                  style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#f8fafc', fontWeight: 700, fontSize: '0.73rem', cursor: 'pointer' }}
                >
                  Doc Enhance ({selectedBulkIds.size || 'All'})
                </button>
                <button
                  type="button"
                  onClick={() => applyBulkChanges(selectedBulkIds.size === 0, { filter: 'bw', backgroundCleanup: 0 })}
                  style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#f8fafc', fontWeight: 700, fontSize: '0.73rem', cursor: 'pointer' }}
                >
                  B&W Doc ({selectedBulkIds.size || 'All'})
                </button>
                <button
                  type="button"
                  onClick={() => applyBulkChanges(selectedBulkIds.size === 0, createDefaultEditState())}
                  style={{ padding: '8px', borderRadius: '8px', border: '1px solid #fecaca', background: '#fef2f2', color: '#dc2626', fontWeight: 700, fontSize: '0.73rem', cursor: 'pointer' }}
                >
                  Reset ({selectedBulkIds.size || 'All'})
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* PAGE-WISE MANAGEMENT & THUMBNAIL STRIP */}
      <div
        style={{
          background: '#ffffff',
          borderRadius: '18px',
          border: '1.5px solid #e2e8f0',
          padding: '14px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.86rem', fontWeight: 800, color: '#0f172a' }}>
              Pages ({pages.length})
            </span>
            <span style={{ fontSize: '0.72rem', color: '#64748b' }}>
              Drag or use arrows to reorder PDF page sequence
            </span>
          </div>

          {/* Add / Manage Active Page Buttons */}
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <label
              style={{
                background: '#ecfdf5',
                color: '#047857',
                border: '1px solid #a7f3d0',
                padding: '6px 11px',
                borderRadius: '8px',
                fontWeight: 700,
                fontSize: '0.75rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px'
              }}
            >
              <ImagePlus size={14} /> Add Gallery
              <input
                type="file"
                multiple
                accept="image/png,image/jpeg,image/jpg,image/webp"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  e.target.value = '';
                  if (files.length && onAddGalleryFiles) onAddGalleryFiles(files);
                }}
                style={{ display: 'none' }}
              />
            </label>

            <button
              type="button"
              onClick={onOpenCamera}
              style={{
                background: '#eff6ff',
                color: '#1d4ed8',
                border: '1px solid #bfdbfe',
                padding: '6px 11px',
                borderRadius: '8px',
                fontWeight: 700,
                fontSize: '0.75rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px'
              }}
            >
              <Camera size={14} /> Scan Camera
            </button>

            <label
              style={{
                background: '#f8fafc',
                color: '#334155',
                border: '1px solid #cbd5e1',
                padding: '6px 10px',
                borderRadius: '8px',
                fontWeight: 700,
                fontSize: '0.75rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}
              title="Replace active page image"
            >
              <RefreshCw size={13} /> Replace
              <input
                type="file"
                accept="image/png,image/jpeg,image/jpg,image/webp"
                onChange={handleReplaceActivePage}
                style={{ display: 'none' }}
              />
            </label>

            <button
              type="button"
              onClick={() => handleDuplicatePage(activePage)}
              style={{
                background: '#f8fafc',
                color: '#334155',
                border: '1px solid #cbd5e1',
                padding: '6px 10px',
                borderRadius: '8px',
                fontWeight: 700,
                fontSize: '0.75rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}
              title="Duplicate active page"
            >
              <Copy size={13} /> Duplicate
            </button>
          </div>
        </div>

        {/* Horizontal Thumbnail Strip */}
        <div style={{ display: 'flex', gap: '10px', overflowX: 'auto', paddingBottom: '6px' }}>
          {pages.map((page, idx) => {
            const isSelected = page.id === activePage.id;
            const isBulkChecked = selectedBulkIds.has(page.id);
            const hasWarning = page.analysis?.warnings?.length > 0;
            const thumbSrc = previewMap[page.id] || page.originalUrl || page.previewUrl;

            return (
              <div
                key={page.id}
                draggable
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragIndex !== null && dragIndex !== idx) {
                    handleMovePage(dragIndex, idx);
                  }
                  setDragIndex(null);
                }}
                onClick={() => setActiveId(page.id)}
                style={{
                  width: '106px',
                  flexShrink: 0,
                  borderRadius: '12px',
                  border: isSelected ? '2.5px solid #10b981' : '1.5px solid #e2e8f0',
                  background: isSelected ? '#f0fdf4' : '#f8fafc',
                  overflow: 'hidden',
                  cursor: 'pointer',
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  boxShadow: isSelected ? '0 4px 12px rgba(16, 185, 129, 0.18)' : 'none'
                }}
              >
                {/* Top corner selection & delete */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    position: 'absolute',
                    top: '4px',
                    left: '4px',
                    right: '4px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    zIndex: 2
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      const next = new Set(selectedBulkIds);
                      if (next.has(page.id)) next.delete(page.id);
                      else next.add(page.id);
                      setSelectedBulkIds(next);
                    }}
                    title="Select for Bulk Edit"
                    style={{
                      width: '20px',
                      height: '20px',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e1',
                      background: isBulkChecked ? '#10b981' : 'rgba(255,255,255,0.9)',
                      color: isBulkChecked ? '#fff' : '#64748b',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      padding: 0
                    }}
                  >
                    <CheckSquare size={11} />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeletePage(page.id)}
                    title="Delete page"
                    style={{
                      width: '20px',
                      height: '20px',
                      borderRadius: '50%',
                      border: 'none',
                      background: 'rgba(239, 68, 68, 0.9)',
                      color: '#fff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      padding: 0
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>

                {/* Thumbnail Image */}
                <div style={{ height: '98px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#ffffff', padding: '4px' }}>
                  <img
                    src={thumbSrc}
                    alt={`Page ${idx + 1}`}
                    style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain', pointerEvents: 'none' }}
                  />
                </div>

                {/* Page Number + Reorder Arrows */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    padding: '4px 6px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderTop: '1px solid #e2e8f0',
                    background: '#ffffff'
                  }}
                >
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => handleMovePage(idx, idx - 1)}
                    style={{ border: 'none', background: 'transparent', cursor: idx === 0 ? 'not-allowed' : 'pointer', opacity: idx === 0 ? 0.35 : 1, padding: '2px', color: '#475569' }}
                    title="Move Left"
                  >
                    <ArrowLeft size={12} />
                  </button>

                  <span style={{ fontSize: '0.68rem', fontWeight: 800, color: isSelected ? '#047857' : '#334155', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                    #{idx + 1}
                    {hasWarning && <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#f59e0b', display: 'inline-block' }} title="Quality notice" />}
                  </span>

                  <button
                    type="button"
                    disabled={idx === pages.length - 1}
                    onClick={() => handleMovePage(idx, idx + 1)}
                    style={{ border: 'none', background: 'transparent', cursor: idx === pages.length - 1 ? 'not-allowed' : 'pointer', opacity: idx === pages.length - 1 ? 0.35 : 1, padding: '2px', color: '#475569' }}
                    title="Move Right"
                  >
                    <ArrowRight size={12} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* STICKY MOBILE BOTTOM ACTION BAR */}
      <div className="ultra-mobile-sticky-bar">
        <button
          type="button"
          onClick={onOpenLayout}
          style={{
            padding: '10px 14px',
            borderRadius: '10px',
            border: '1px solid #cbd5e1',
            background: '#f8fafc',
            color: '#334155',
            fontWeight: 700,
            fontSize: '0.78rem',
            cursor: 'pointer'
          }}
        >
          Layout
        </button>

        <button
          type="button"
          disabled={isGeneratingPdf}
          onClick={onGenerateAndContinue}
          style={{
            flex: 1,
            background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
            color: '#ffffff',
            border: 'none',
            padding: '11px 16px',
            borderRadius: '12px',
            fontWeight: 800,
            fontSize: '0.86rem',
            cursor: isGeneratingPdf ? 'wait' : 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)'
          }}
        >
          {isGeneratingPdf ? 'Generating PDF...' : `Generate PDF & Continue (${pages.length})`} <ArrowRight size={16} />
        </button>
      </div>
    </div>
  );
}
