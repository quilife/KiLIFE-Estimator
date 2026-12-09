import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronsLeft,
  ChevronsRight,
  Edit3,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Layers,
  ListChecks,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  defaultSheetName,
  parsePageRangeSpec,
  resolvePageScale,
} from '../engine/planGeometry';
import type {
  PlanDocument,
  PlanSheetPage,
  PlanTakeoffState,
} from '../types/estimator';
import {
  APPLE_REDUCED_TRANSITION,
  APPLE_SPRING_DEFAULT,
} from '../utils/applePhysics';
import type { LoadedPlanAsset } from '../utils/planStorage';
import { AppleChevron, AppleDisclosure } from './ApplePrimitives';

interface PlanPagesSidebarProps {
  state: PlanTakeoffState;
  sheets: PlanSheetPage[];
  activeSheetId: string | null;
  collapsed: boolean;
  fullscreen?: boolean;
  onToggleCollapse: () => void;
  onSelectSheet: (sheet: PlanSheetPage) => void;
  onAttachFiles: () => void;
  onRemoveSheet: (sheetId: string) => void;
  onRenameSheet: (sheetId: string, name: string) => void;
  onMoveSheet: (sheetId: string, dir: -1 | 1) => void;
  onSetSheetFolder: (sheetId: string, folder: string | undefined) => void;
  onCreateFolder: (folderName: string) => void;
  onDeleteFolder: (folderName: string) => void;
  onOpenPagePickerForDoc: (doc: PlanDocument) => void;
}

export const PlanPagesSidebar: React.FC<PlanPagesSidebarProps> = ({
  state,
  sheets,
  activeSheetId,
  collapsed,
  fullscreen = false,
  onToggleCollapse,
  onSelectSheet,
  onAttachFiles,
  onRemoveSheet,
  onRenameSheet,
  onMoveSheet,
  onSetSheetFolder,
  onCreateFolder,
  onDeleteFolder,
  onOpenPagePickerForDoc,
}) => {
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [closedFolders, setClosedFolders] = useState<Set<string>>(new Set());

  const activeSheet = useMemo(
    () => sheets.find((s) => s.id === activeSheetId) ?? null,
    [sheets, activeSheetId]
  );

  const activeDoc = useMemo(
    () =>
      activeSheet
        ? state.documents.find((d) => d.id === activeSheet.planId) ?? null
        : state.documents[0] ?? null,
    [activeSheet, state.documents]
  );

  // Count shapes per `planId:page` for compact badge indicators
  const shapeCountByPage = useMemo(() => {
    const map = new Map<string, number>();
    for (const label of state.labels) {
      for (const sh of label.shapes) {
        const key = `${sh.planId}:${sh.page}`;
        map.set(key, (map.get(key) ?? 0) + 1);
      }
    }
    return map;
  }, [state.labels]);

  // All folder names (explicitly created + any referenced by sheets)
  const allFolders = useMemo(() => {
    const set = new Set<string>(state.folders ?? []);
    for (const sh of sheets) {
      if (sh.folder?.trim()) set.add(sh.folder.trim());
    }
    return Array.from(set);
  }, [state.folders, sheets]);

  const sheetPosById = useMemo(() => {
    const map = new Map<string, number>();
    sheets.forEach((s, i) => map.set(s.id, i + 1));
    return map;
  }, [sheets]);

  const filteredSheets = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sheets;
    return sheets.filter((sh) => {
      const docName = state.documents.find((d) => d.id === sh.planId)?.name ?? '';
      const pos = sheetPosById.get(sh.id) ?? sh.page;
      return (
        sh.name.toLowerCase().includes(q) ||
        (sh.folder ?? '').toLowerCase().includes(q) ||
        docName.toLowerCase().includes(q) ||
        `page ${pos}`.includes(q) ||
        `${pos}/${sheets.length}`.includes(q) ||
        `page ${sh.page}`.includes(q)
      );
    });
  }, [sheets, search, state.documents, sheetPosById]);

  const ungroupedSheets = useMemo(
    () => filteredSheets.filter((s) => !s.folder?.trim()),
    [filteredSheets]
  );

  const startRename = (sh: PlanSheetPage) => {
    setEditingId(sh.id);
    setEditDraft(sh.name);
  };

  const commitRename = () => {
    if (editingId && editDraft.trim()) {
      onRenameSheet(editingId, editDraft.trim());
    }
    setEditingId(null);
  };

  const toggleFolder = (folderName: string) => {
    setClosedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderName)) next.delete(folderName);
      else next.add(folderName);
      return next;
    });
  };

  // Collapsed compact rail (PlanSwift `«` toggle)
  if (collapsed) {
    return (
      <aside className="apple-card flex flex-row items-center justify-between gap-2 rounded-2xl p-2 lg:w-11 lg:flex-col lg:justify-start lg:py-3">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="btn-press flex h-8 w-8 items-center justify-center rounded-xl bg-[#F2F2F7] text-[#1D1D1F] hover:bg-[#EEF5FF] hover:text-[#0071E3]"
          title="Expand Pages Panel"
          aria-label="Expand Pages Panel"
        >
          <ChevronsRight className="h-4 w-4" />
        </button>
        <span className="rounded-full bg-[#0071E3]/12 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#0071E3]">
          {sheets.length}
        </span>
        <button
          type="button"
          onClick={onAttachFiles}
          className="btn-press flex h-8 w-8 items-center justify-center rounded-xl bg-[#0071E3] text-white hover:bg-[#0062C4]"
          title="Add PDF / Image Pages"
        >
          <FilePlus2 className="h-4 w-4" />
        </button>
        <span
          className="hidden select-none text-[10px] font-semibold uppercase tracking-widest text-[#86868B] lg:mt-2 lg:block"
          style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
        >
          Pages
        </span>
      </aside>
    );
  }

  const renderSheetRow = (sh: PlanSheetPage) => {
    const isActive = sh.id === activeSheetId;
    const isEditing = editingId === sh.id;
    const key = `${sh.planId}:${sh.page}`;
    const hasScale = Boolean(resolvePageScale(state.scales, sh.planId, sh.page));
    const shapeCount = shapeCountByPage.get(key) ?? 0;
    const pos = sheetPosById.get(sh.id) ?? 1;
    const posLabel = sheets.length > 1 ? `Page ${pos}/${sheets.length}` : `Page ${pos}`;

    return (
      <div
        key={sh.id}
        className={`group flex items-center gap-1.5 rounded-xl px-2 py-1.5 transition-colors ${
          isActive
            ? 'bg-[#EEF5FF] ring-1 ring-[#0071E3]/30'
            : 'hover:bg-[#F5F5F7]'
        }`}
      >
        <span
          className={`flex h-4 min-w-[18px] shrink-0 items-center justify-center rounded px-1 font-mono-num text-[9.5px] font-bold ${
            isActive
              ? 'bg-[#0071E3] text-white'
              : 'bg-black/[0.06] text-[#6E6E73]'
          }`}
          title={posLabel}
        >
          {pos}
        </span>

        {isEditing ? (
          <input
            type="text"
            value={editDraft}
            autoFocus
            onChange={(e) => setEditDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename();
              if (e.key === 'Escape') setEditingId(null);
            }}
            className="apple-input min-w-0 flex-1 rounded-lg px-2 py-0.5 text-xs font-semibold"
          />
        ) : (
          <button
            type="button"
            onClick={() => onSelectSheet(sh)}
            onDoubleClick={() => startRename(sh)}
            title={`${posLabel} — ${sh.name} (double-click to rename)`}
            className="min-w-0 flex-1 text-left"
          >
            <div
              className={`truncate text-xs ${
                isActive ? 'font-bold text-[#0071E3]' : 'font-medium text-[#1D1D1F]'
              }`}
            >
              {sh.name}
            </div>
          </button>
        )}

        {/* Scale Dot + Shape Count */}
        {!isEditing && (
          <div className="flex shrink-0 items-center gap-1">
            {hasScale && (
              <span
                className="h-1.5 w-1.5 rounded-full bg-[#1D8348]"
                title="Page scale calibrated"
              />
            )}
            {shapeCount > 0 && (
              <span
                className="rounded-full bg-[#0071E3]/12 px-1.5 py-[1px] font-mono-num text-[9.5px] font-bold text-[#0071E3]"
                title={`${shapeCount} traced shape(s) on this page`}
              >
                {shapeCount}
              </span>
            )}
            {/* Quick actions (visible on active sheet, hover, or keyboard focus) */}
            <div
              className={`items-center gap-0.5 transition-opacity ${
                isActive
                  ? 'flex opacity-80 hover:opacity-100'
                  : 'flex opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
              }`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  startRename(sh);
                }}
                className="btn-press rounded p-0.5 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
                title="Rename page"
              >
                <Edit3 className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveSheet(sh.id);
                }}
                className="btn-press rounded p-0.5 text-[#86868B] hover:bg-[#FF3B30]/12 hover:text-[#D70015]"
                title="Remove page (Ctrl+Z to undo)"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className="apple-card flex w-full shrink-0 flex-col overflow-hidden rounded-2xl lg:w-[258px]">
      {/* PlanSwift-style Pages Header + Collapse Button */}
      <div className="flex items-center justify-between border-b border-black/[0.06] bg-[#FAFAFC] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Layers className="h-3.5 w-3.5 text-[#0071E3]" />
          <span className="apple-headline text-xs font-semibold text-[#1D1D1F]">
            Pages &amp; Sheets
          </span>
          <span className="rounded-full bg-black/[0.06] px-1.5 py-[1px] font-mono-num text-[10px] font-semibold text-[#515154]">
            {sheets.length}
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="btn-press rounded-lg p-1 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F]"
          title="Collapse Pages panel"
          aria-label="Collapse Pages panel"
        >
          <ChevronsLeft className="h-4 w-4" />
        </button>
      </div>

      {/* PlanSwift Action Strip (+ Pages, + Folder, Pick PDF Pages, Up/Down, Remove) */}
      <div className="flex flex-wrap items-center gap-1 border-b border-black/[0.06] bg-white px-2.5 py-2">
        <button
          type="button"
          onClick={onAttachFiles}
          className="btn-press inline-flex items-center gap-1 rounded-lg bg-[#0071E3] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#0062C4]"
          title="Add PDF or image plan pages"
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          Add
        </button>

        <button
          type="button"
          onClick={() => setAddingFolder((v) => !v)}
          className={`btn-press rounded-lg p-1.5 transition-colors ${
            addingFolder
              ? 'bg-[#EEF5FF] text-[#0071E3]'
              : 'bg-[#F2F2F7] text-[#515154] hover:bg-black/[0.08] hover:text-[#1D1D1F]'
          }`}
          title="New folder (e.g. Structural, Architectural)"
        >
          <FolderPlus className="h-3.5 w-3.5" />
        </button>

        {activeDoc && activeDoc.pages > 1 && (
          <button
            type="button"
            onClick={() => onOpenPagePickerForDoc(activeDoc)}
            className="btn-press rounded-lg bg-[#F2F2F7] p-1.5 text-[#515154] hover:bg-[#EEF5FF] hover:text-[#0071E3]"
            title={`Pick / restore pages from "${activeDoc.name}" (${activeDoc.pages} total)`}
          >
            <ListChecks className="h-3.5 w-3.5" />
          </button>
        )}

        <div className="ml-auto flex items-center gap-0.5">
          <button
            type="button"
            disabled={!activeSheet}
            onClick={() => activeSheet && onMoveSheet(activeSheet.id, -1)}
            className="btn-press rounded-lg p-1 text-[#515154] hover:bg-[#F2F2F7] disabled:opacity-30"
            title="Move selected page up"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!activeSheet}
            onClick={() => activeSheet && onMoveSheet(activeSheet.id, 1)}
            className="btn-press rounded-lg p-1 text-[#515154] hover:bg-[#F2F2F7] disabled:opacity-30"
            title="Move selected page down"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!activeSheet}
            onClick={() => activeSheet && onRemoveSheet(activeSheet.id)}
            className="btn-press rounded-lg p-1 text-[#86868B] hover:bg-[#FF3B30]/12 hover:text-[#D70015] disabled:opacity-30"
            title="Remove selected page"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Inline New Folder Creator */}
      <AppleDisclosure isOpen={addingFolder}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const clean = newFolderName.trim();
            if (clean) {
              onCreateFolder(clean);
              setNewFolderName('');
              setAddingFolder(false);
            }
          }}
          className="flex items-center gap-1.5 border-b border-black/[0.06] bg-[#F7F7FA] px-2.5 py-2"
        >
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Folder name (e.g. Structural)"
            className="apple-input min-w-0 flex-1 rounded-lg px-2 py-1 text-xs"
          />
          <button
            type="submit"
            className="btn-press rounded-lg bg-[#0071E3] p-1.5 text-white hover:bg-[#0062C4]"
            title="Create folder"
          >
            <Check className="h-3.5 w-3.5" />
          </button>
        </form>
      </AppleDisclosure>

      {/* Search Bar (PlanSwift-style quick filter) */}
      <div className="border-b border-black/[0.05] px-2.5 py-2">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#86868B]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search pages..."
            className="apple-input w-full rounded-full bg-[#F5F5F7] py-1 pl-8 pr-7 text-xs focus:bg-white"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="btn-press absolute right-2 rounded-full p-0.5 text-[#86868B] hover:bg-black/[0.08] hover:text-[#1D1D1F]"
              aria-label="Clear search"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Pages Tree List */}
      <div
        className={`flex-1 space-y-1.5 overflow-y-auto p-2 ${
          fullscreen ? 'min-h-0' : 'max-h-[58vh] min-h-[220px]'
        }`}
      >
        {sheets.length === 0 ? (
          <div className="rounded-xl bg-[#F5F5F7] px-3 py-6 text-center text-xs text-[#6E6E73]">
            <p className="font-medium text-[#1D1D1F]">No plan pages yet</p>
            <p className="mt-1 text-[11px]">
              Click <strong>Add</strong> above to import PDFs or images, then pick only the pages you need.
            </p>
          </div>
        ) : filteredSheets.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-[#86868B]">
            No pages matching &quot;{search}&quot;
          </div>
        ) : (
          <>
            {/* Folder Groups */}
            {allFolders.map((folderName) => {
              const folderSheets = filteredSheets.filter(
                (s) => (s.folder ?? '').trim() === folderName
              );
              if (search.trim() && folderSheets.length === 0) return null;
              const isOpen = !closedFolders.has(folderName);

              return (
                <div key={folderName} className="space-y-0.5">
                  <div className="group flex items-center justify-between gap-1 rounded-lg px-1.5 py-1 hover:bg-[#F5F5F7]">
                    <button
                      type="button"
                      onClick={() => toggleFolder(folderName)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      <AppleChevron isOpen={isOpen} className="h-3 w-3 text-[#86868B]" />
                      {isOpen ? (
                        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#D95D08]" />
                      ) : (
                        <Folder className="h-3.5 w-3.5 shrink-0 text-[#D95D08]" />
                      )}
                      <span className="truncate text-[11.5px] font-semibold text-[#1D1D1F]">
                        {folderName}
                      </span>
                      <span className="font-mono-num text-[10px] text-[#86868B]">
                        ({folderSheets.length})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteFolder(folderName)}
                      className="btn-press hidden rounded p-0.5 text-[#86868B] hover:bg-[#FF3B30]/12 hover:text-[#D70015] group-hover:block"
                      title="Delete folder (keeps pages ungrouped)"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                  <AppleDisclosure isOpen={isOpen}>
                    <div className="ml-3 space-y-0.5 border-l border-black/[0.07] pl-2">
                      {folderSheets.length === 0 ? (
                        <div className="px-2 py-1 text-[10.5px] italic text-[#86868B]">
                          Empty folder
                        </div>
                      ) : (
                        folderSheets.map(renderSheetRow)
                      )}
                    </div>
                  </AppleDisclosure>
                </div>
              );
            })}

            {/* Ungrouped Sheets */}
            {ungroupedSheets.length > 0 && (
              <div className="space-y-0.5">
                {allFolders.length > 0 && (
                  <div className="apple-caption px-2 pt-1 text-[9.5px] font-semibold uppercase text-[#86868B]">
                    Ungrouped ({ungroupedSheets.length})
                  </div>
                )}
                {ungroupedSheets.map(renderSheetRow)}
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer: Move Active Sheet to Folder */}
      {activeSheet && allFolders.length > 0 && (
        <div className="border-t border-black/[0.06] bg-[#FAFAFC] px-2.5 py-2">
          <label className="flex items-center gap-1.5">
            <span className="shrink-0 text-[10px] font-semibold text-[#6E6E73]">Folder:</span>
            <select
              value={activeSheet.folder ?? ''}
              onChange={(e) =>
                onSetSheetFolder(activeSheet.id, e.target.value || undefined)
              }
              className="apple-input min-w-0 flex-1 rounded-lg px-2 py-1 text-[11px] font-medium"
            >
              <option value="">Ungrouped</option>
              {allFolders.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </aside>
  );
};

// ── Multi-Page PDF Picker Modal (choose which pages of a PDF to include / exclude) ──

interface PdfPagePickerModalProps {
  open: boolean;
  doc: PlanDocument | null;
  asset: LoadedPlanAsset | undefined;
  existingPages: number[];
  folders: string[];
  onCancel: () => void;
  onConfirm: (selectedPages: number[], folder?: string) => void;
}

const PageThumbCard: React.FC<{
  pageNum: number;
  selected: boolean;
  asset: LoadedPlanAsset | undefined;
  onToggle: () => void;
}> = ({ pageNum, selected, asset, onToggle }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    if (!asset || asset.kind !== 'pdf' || !canvasRef.current) return;
    // Render lightweight thumbnails for first 36 pages automatically
    if (pageNum > 36) return;
    let cancelled = false;

    (async () => {
      try {
        const pg = await asset.pdfDoc.getPage(pageNum);
        if (cancelled) return;
        const vp1 = pg.getViewport({ scale: 1 });
        const scale = Math.min(180 / Math.max(1, vp1.width), 130 / Math.max(1, vp1.height));
        const vp = pg.getViewport({ scale });
        const c = canvasRef.current;
        if (!c || cancelled) return;
        c.width = Math.max(1, Math.floor(vp.width));
        c.height = Math.max(1, Math.floor(vp.height));
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        await pg.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
        if (!cancelled) setRendered(true);
      } catch {
        // Non-fatal; fallback badge remains visible
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [asset, pageNum]);

  return (
    <button
      type="button"
      onClick={onToggle}
      className={`btn-press group relative flex flex-col items-center overflow-hidden rounded-xl p-2 text-left transition-all ${
        selected
          ? 'bg-[#EEF5FF] ring-2 ring-[#0071E3]'
          : 'bg-[#F5F5F7] opacity-70 ring-1 ring-black/[0.06] hover:opacity-100'
      }`}
    >
      <div className="relative flex h-24 w-full items-center justify-center overflow-hidden rounded-lg bg-white ring-1 ring-black/[0.06]">
        {pageNum <= 36 ? (
          <canvas
            ref={canvasRef}
            className={`max-h-full max-w-full object-contain transition-opacity ${
              rendered ? 'opacity-100' : 'opacity-0'
            }`}
          />
        ) : (
          <FileText className="h-7 w-7 text-[#AEAEB2]" />
        )}
        <span
          className={`absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full text-white transition-colors ${
            selected ? 'bg-[#0071E3]' : 'bg-black/20'
          }`}
        >
          {selected && <Check className="h-3 w-3" />}
        </span>
      </div>
      <div className="mt-1.5 w-full truncate text-center font-mono-num text-[11px] font-semibold text-[#1D1D1F]">
        Page {pageNum}
      </div>
    </button>
  );
};

export const PdfPagePickerModal: React.FC<PdfPagePickerModalProps> = ({
  open,
  doc,
  asset,
  existingPages,
  folders,
  onCancel,
  onConfirm,
}) => {
  const prefersReduced = useReducedMotion();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [rangeText, setRangeText] = useState('');
  const [folder, setFolder] = useState('');

  useEffect(() => {
    if (!open || !doc) return;
    if (existingPages.length > 0) {
      setSelected(new Set(existingPages));
    } else {
      setSelected(new Set(Array.from({ length: doc.pages }, (_, i) => i + 1)));
    }
    setRangeText('');
    setFolder('');
  }, [open, doc, existingPages]);

  const togglePage = (p: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  };

  return (
    <AnimatePresence>
      {open && doc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Select PDF pages to include"
          className="no-print fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onCancel}
            className="fixed inset-0 bg-black/35 backdrop-blur-[4px]"
          />

          <motion.div
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.985 }}
            transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_DEFAULT}
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-[24px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.3)] ring-1 ring-black/[0.06]"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-black/[0.06] px-5 py-4">
              <div className="min-w-0">
                <h3 className="apple-title truncate text-[17px] font-semibold text-[#1D1D1F]">
                  Select Pages — {doc.name}
                </h3>
                <p className="mt-0.5 text-xs text-[#6E6E73]">
                  Pick only the structural / architectural sheets you want to work on ({selected.size} of {doc.pages} selected). You can always add or remove pages later.
                </p>
              </div>
              <button
                type="button"
                onClick={onCancel}
                className="btn-press flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-[#6E6E73] hover:bg-black/[0.1] hover:text-[#1D1D1F]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Selection Helpers */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-[#FAFAFC] px-5 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setSelected(new Set(Array.from({ length: doc.pages }, (_, i) => i + 1)))
                  }
                  className="btn-press rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#0071E3] ring-1 ring-black/[0.08] hover:bg-[#EEF5FF]"
                >
                  Select All ({doc.pages})
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(new Set())}
                  className="btn-press rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#515154] ring-1 ring-black/[0.08] hover:bg-[#F5F5F7]"
                >
                  Clear All
                </button>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const parsed = parsePageRangeSpec(rangeText, doc.pages);
                    if (parsed.length > 0) setSelected(new Set(parsed));
                  }}
                  className="inline-flex items-center gap-1"
                >
                  <input
                    type="text"
                    value={rangeText}
                    onChange={(e) => setRangeText(e.target.value)}
                    placeholder="Range: 1-4, 7, 10"
                    className="apple-input w-36 rounded-full px-3 py-1 font-mono-num text-xs"
                  />
                  <button
                    type="submit"
                    className="btn-press rounded-full bg-[#1D1D1F] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-black"
                  >
                    Apply
                  </button>
                </form>
              </div>

              <label className="inline-flex items-center gap-1.5 text-xs">
                <span className="text-[#6E6E73]">Folder:</span>
                <input
                  type="text"
                  list="plan-folder-suggestions"
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                  placeholder="Optional (e.g. Structural)"
                  className="apple-input w-40 rounded-full px-3 py-1 text-xs"
                />
                <datalist id="plan-folder-suggestions">
                  {Array.from(
                    new Set(['Architectural', 'Structural', 'Civil / Site', ...folders])
                  ).map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
              </label>
            </div>

            {/* Thumbnail Grid */}
            <div className="grid grid-cols-2 gap-2.5 overflow-y-auto p-5 sm:grid-cols-4 md:grid-cols-5">
              {Array.from({ length: doc.pages }, (_, i) => i + 1).map((pg) => (
                <PageThumbCard
                  key={pg}
                  pageNum={pg}
                  selected={selected.has(pg)}
                  asset={asset}
                  onToggle={() => togglePage(pg)}
                />
              ))}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] bg-[#FAFAFC] px-5 py-3.5">
              <span className="text-xs text-[#6E6E73]">
                Default names: <span className="font-mono-num text-[#1D1D1F]">{defaultSheetName(doc, 1)}</span> (double-click any page later to rename)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onCancel}
                  className="btn-press rounded-full bg-[#F2F2F7] px-4 py-2 text-xs font-semibold text-[#515154] hover:bg-black/[0.08]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={selected.size === 0}
                  onClick={() =>
                    onConfirm(
                      Array.from(selected).sort((a, b) => a - b),
                      folder.trim() || undefined
                    )
                  }
                  className="btn-press rounded-full bg-[#0071E3] px-5 py-2 text-xs font-semibold text-white shadow-[0_2px_8px_rgba(0,113,227,0.3)] hover:bg-[#0062C4] disabled:opacity-45"
                >
                  Keep {selected.size} Page{selected.size === 1 ? '' : 's'}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
