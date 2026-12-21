"use client";

import React, { useState, useEffect, useMemo } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  Search,
  FileText,
  Plus,
  Download,
  History,
  Share2,
  Sun,
  X,
  CornerDownLeft,
} from "lucide-react";
import { suggestTitles } from "@/lib/api";

export interface PaletteDocument {
  id: string;
  title: string;
}

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  documents: PaletteDocument[];
  onSelectDoc: (id: string) => void;
  onCreateDoc?: () => void;
  onExportMarkdown?: () => void;
  onExportPDF?: () => void;
  onOpenHistory?: () => void;
  onOpenShare?: () => void;
  onToggleTheme?: () => void;
}

const easeCurve = [0.22, 1, 0.36, 1] as const;

export default function CommandPalette({
  isOpen,
  onClose,
  documents,
  onSelectDoc,
  onCreateDoc,
  onExportMarkdown,
  onExportPDF,
  onOpenHistory,
  onOpenShare,
  onToggleTheme,
}: CommandPaletteProps) {
  const shouldReduceMotion = useReducedMotion();
  const [query, setQuery] = useState("");
  const [trieResults, setTrieResults] = useState<PaletteDocument[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  // Query backend Trie (/suggest/titles) with 120ms debounce
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (!trimmed) return;

    const timer = window.setTimeout(async () => {
      try {
        const res = await suggestTitles(trimmed);
        if (Array.isArray(res)) {
          setTrieResults(res.map((r) => ({ id: r.doc_id, title: r.title })));
        }
      } catch {
        setTrieResults([]);
      }
    }, 120);

    return () => window.clearTimeout(timer);
  }, [query, isOpen]);

  const mergedItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const items: Array<{
      id: string;
      label: string;
      hint: string;
      kind: "action" | "doc";
      icon: React.ComponentType<{ className?: string }>;
      onRun: () => void;
    }> = [];

    if (onCreateDoc) {
      items.push({
        id: "act-new",
        label: "New document",
        hint: "Create",
        kind: "action",
        icon: Plus,
        onRun: () => {
          onClose();
          onCreateDoc();
        },
      });
    }
    if (onExportMarkdown) {
      items.push({
        id: "act-md",
        label: "Export as Markdown (.md)",
        hint: "Export",
        kind: "action",
        icon: Download,
        onRun: () => {
          onClose();
          onExportMarkdown();
        },
      });
    }
    if (onExportPDF) {
      items.push({
        id: "act-pdf",
        label: "Export as PDF (Print)",
        hint: "Export",
        kind: "action",
        icon: Download,
        onRun: () => {
          onClose();
          onExportPDF();
        },
      });
    }
    if (onOpenHistory) {
      items.push({
        id: "act-history",
        label: "Open Version History",
        hint: "Modal",
        kind: "action",
        icon: History,
        onRun: () => {
          onClose();
          onOpenHistory();
        },
      });
    }
    if (onOpenShare) {
      items.push({
        id: "act-share",
        label: "Share document",
        hint: "Modal",
        kind: "action",
        icon: Share2,
        onRun: () => {
          onClose();
          onOpenShare();
        },
      });
    }
    if (onToggleTheme) {
      items.push({
        id: "act-theme",
        label: "Switch light / warm-dark theme",
        hint: "Theme",
        kind: "action",
        icon: Sun,
        onRun: () => {
          onClose();
          onToggleTheme();
        },
      });
    }

    const filteredActions = q
      ? items.filter((it) => it.label.toLowerCase().includes(q))
      : items;

    // Combine Trie results + local documents (deduplicated)
    const seenIds = new Set<string>();
    const docItems: typeof items = [];

    const addDoc = (d: PaletteDocument, sourceHint: string) => {
      if (!d.id || seenIds.has(d.id)) return;
      seenIds.add(d.id);
      docItems.push({
        id: `doc-${d.id}`,
        label: d.title || "Untitled document",
        hint: sourceHint,
        kind: "doc",
        icon: FileText,
        onRun: () => {
          onClose();
          onSelectDoc(d.id);
        },
      });
    };

    trieResults.forEach((d) => addDoc(d, "Trie Match"));
    documents
      .filter((d) => !q || d.title.toLowerCase().includes(q))
      .slice(0, 6)
      .forEach((d) => addDoc(d, "Document"));

    return [...filteredActions, ...docItems];
  }, [
    query,
    trieResults,
    documents,
    onCreateDoc,
    onExportMarkdown,
    onExportPDF,
    onOpenHistory,
    onOpenShare,
    onToggleTheme,
    onClose,
    onSelectDoc,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (mergedItems.length ? (i + 1) % mergedItems.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) =>
          mergedItems.length ? (i - 1 + mergedItems.length) % mergedItems.length : 0
        );
      } else if (e.key === "Enter" && mergedItems[activeIndex]) {
        e.preventDefault();
        mergedItems[activeIndex].onRun();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, mergedItems, activeIndex, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
          initial={shouldReduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: easeCurve }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-start justify-center bg-ink/45 backdrop-blur-xs pt-[14vh] px-4"
        >
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.96, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -6 }}
            transition={{ duration: 0.2, ease: easeCurve }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-border bg-canvas text-ink shadow-2xl overflow-hidden"
          >
            {/* Search Input */}
            <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
              <Search className="h-4 w-4 text-muted shrink-0" />
              <input
                type="text"
                autoFocus
                placeholder="Search documents or run a command..."
                value={query}
                onChange={(e) => {
                  const val = e.target.value;
                  setQuery(val);
                  setActiveIndex(0);
                  if (!val.trim()) setTrieResults([]);
                }}
                className="flex-1 bg-transparent text-sm text-ink outline-hidden placeholder:text-muted"
              />
              <button
                type="button"
                onClick={onClose}
                aria-label="Close command palette"
                className="p-1 rounded-md text-muted hover:bg-linen hover:text-ink cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Results List */}
            <div className="max-h-80 overflow-y-auto p-2 space-y-0.5">
              {mergedItems.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted">No matching commands or documents.</p>
              ) : (
                mergedItems.map((item, idx) => {
                  const Icon = item.icon;
                  const isActive = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={item.onRun}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left text-xs transition-colors cursor-pointer ${
                        isActive ? "bg-linen text-ink font-semibold" : "text-ink/90 hover:bg-paper"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon className={`h-4 w-4 shrink-0 ${isActive ? "text-terracotta" : "text-muted"}`} />
                        <span className="truncate">{item.label}</span>
                      </div>
                      <span className="text-[10px] font-mono text-muted shrink-0 ml-2 flex items-center gap-1">
                        {item.hint}
                        {isActive && <CornerDownLeft className="h-3 w-3 text-terracotta" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
