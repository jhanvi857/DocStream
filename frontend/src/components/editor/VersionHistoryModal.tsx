"use client";

import React, { useState, useEffect, useMemo } from "react";
import { X, RotateCcw, Check, RefreshCw, Clock } from "lucide-react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { reconstructDocumentVersion } from "@/lib/api";

export interface HistorySessionEntry {
  userName: string;
  opType: "insert" | "delete";
  text: string;
  count: number;
  time: string;
  timestamp: number;
  isNewline?: boolean;
  lastOpId?: string;
}

interface VersionHistoryModalProps {
  docId: string;
  docTitle: string;
  entries: HistorySessionEntry[];
  currentPlainText: string;
  userRole: "owner" | "editor" | "viewer";
  onClose: () => void;
  onReload: () => void;
  onRestoreVersion: (reconstructedContent: string) => void;
}

const easeCurve = [0.22, 1, 0.36, 1] as const;

export default function VersionHistoryModal({
  docId,
  docTitle,
  entries,
  currentPlainText,
  userRole,
  onClose,
  onReload,
  onRestoreVersion,
}: VersionHistoryModalProps) {
  const shouldReduceMotion = useReducedMotion();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [restoredIndex, setRestoredIndex] = useState<number | null>(null);
  const [confirmingIndex, setConfirmingIndex] = useState<number | null>(null);
  const [reconstructState, setReconstructState] = useState<{
    opId: string;
    text: string | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const groupedByDay = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const yesterdayStart = todayStart - 86400000;

    const groups: Array<{ label: string; items: Array<HistorySessionEntry & { flatIndex: number }> }> = [
      { label: "Today", items: [] },
      { label: "Yesterday", items: [] },
      { label: "Earlier", items: [] },
    ];

    entries.forEach((entry, idx) => {
      const ts = entry.timestamp || 0;
      const itemWithIdx = { ...entry, flatIndex: idx };
      if (ts >= todayStart || ts === 0) {
        groups[0].items.push(itemWithIdx);
      } else if (ts >= yesterdayStart) {
        groups[1].items.push(itemWithIdx);
      } else {
        groups[2].items.push(itemWithIdx);
      }
    });

    return groups.filter((g) => g.items.length > 0);
  }, [entries]);

  const selectedEntry = entries[selectedIndex] || null;
  const currentOpId = selectedEntry?.lastOpId ?? null;
  const isReconstructing = Boolean(currentOpId && reconstructState?.opId !== currentOpId);
  const reconstructedText = currentOpId && reconstructState?.opId === currentOpId ? reconstructState.text : null;
  const reconstructError = currentOpId && reconstructState?.opId === currentOpId ? reconstructState.error : null;

  useEffect(() => {
    if (!currentOpId) return;

    let cancelled = false;
    reconstructDocumentVersion(docId, currentOpId)
      .then((res) => {
        if (!cancelled) {
          setReconstructState({ opId: currentOpId, text: res.content, error: null });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setReconstructState({
            opId: currentOpId,
            text: null,
            error: err instanceof Error ? err.message : "Failed to reconstruct version",
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [docId, currentOpId]);

  const handleSelectEntry = (idx: number) => {
    setSelectedIndex(idx);
    setConfirmingIndex(null);
  };

  const handleRestore = async (idx: number) => {
    const entry = entries[idx];
    if (!entry || !entry.lastOpId) return;

    if (confirmingIndex !== idx) {
      setConfirmingIndex(idx);
      return;
    }

    setConfirmingIndex(null);
    try {
      const content =
        idx === selectedIndex && reconstructedText !== null
          ? reconstructedText
          : (await reconstructDocumentVersion(docId, entry.lastOpId)).content;
      onRestoreVersion(content);
      setRestoredIndex(idx);
      window.setTimeout(() => {
        setRestoredIndex(null);
      }, 2000);
    } catch (err) {
      setReconstructState({
        opId: entry.lastOpId,
        text: null,
        error: err instanceof Error ? err.message : "Failed to restore version",
      });
    }
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby="version-history-title"
      initial={shouldReduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2, ease: easeCurve }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 backdrop-blur-xs p-4"
    >
      <motion.div
        initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
        transition={{ duration: 0.25, ease: easeCurve }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl h-[min(82vh,640px)] rounded-2xl border border-border bg-canvas text-ink shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-6 py-4 shrink-0">
          <div className="flex items-center gap-3">
            <h2 id="version-history-title" className="text-xl font-serif-display text-ink">
              Version history
            </h2>
            <button
              type="button"
              onClick={onReload}
              aria-label="Refresh version history"
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-paper px-2.5 py-1 text-[11px] font-medium text-muted hover:text-ink hover:bg-linen transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Refresh</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close version history"
            className="rounded-lg p-1.5 text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Body: Left Timeline + Right Preview Pane */}
        <div className="flex-1 grid grid-cols-1 md:grid-cols-12 min-h-0">
          {/* Left Timeline */}
          <div className="md:col-span-5 border-b md:border-b-0 md:border-r border-border overflow-y-auto p-5 bg-paper/40">
            {groupedByDay.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center py-10 px-4">
                <Clock className="h-6 w-6 text-muted mb-2" />
                <p className="text-sm font-medium text-ink">No edit history yet</p>
                <p className="text-xs text-muted mt-1">
                  Changes you and your collaborators make will appear here as a timeline.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                {groupedByDay.map((group) => (
                  <div key={group.label}>
                    <h3 className="text-xs font-semibold text-ink mb-3 px-1">
                      {group.label}
                    </h3>
                    <div className="relative pl-4 border-l border-border space-y-2.5">
                      {group.items.map((item, idx) => {
                        const isSelected = item.flatIndex === selectedIndex;
                        const isRestored = restoredIndex === item.flatIndex;
                        return (
                          <motion.div
                            key={`${item.timestamp}-${item.flatIndex}`}
                            initial={shouldReduceMotion ? false : { opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{
                              delay: shouldReduceMotion ? 0 : Math.min(idx * 0.03, 0.25),
                              duration: 0.2,
                              ease: easeCurve,
                            }}
                            className="relative"
                          >
                            {/* Timeline Dot */}
                            <span
                              aria-hidden="true"
                              className={`absolute -left-[21px] top-3.5 h-2.5 w-2.5 rounded-full border-2 border-canvas transition-colors ${
                                isSelected ? "bg-terracotta scale-110" : "bg-border"
                              }`}
                            />

                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() => handleSelectEntry(item.flatIndex)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  handleSelectEntry(item.flatIndex);
                                }
                              }}
                              className={`w-full text-left rounded-xl border p-3 transition-colors cursor-pointer ${
                                isSelected
                                  ? "bg-canvas border-terracotta/40 shadow-xs"
                                  : "bg-transparent border-transparent hover:bg-canvas/70 hover:border-border"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-ink">
                                    {item.time}
                                  </div>
                                  <div className="text-[11px] text-muted mt-0.5 truncate">
                                    Edited by {item.userName}
                                  </div>
                                </div>

                                {isSelected && userRole !== "viewer" && item.lastOpId && (
                                  <motion.button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleRestore(item.flatIndex);
                                    }}
                                    whileHover={shouldReduceMotion ? undefined : { y: -1 }}
                                    whileTap={shouldReduceMotion ? undefined : { scale: 0.98 }}
                                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors shrink-0 cursor-pointer ${
                                      isRestored
                                        ? "bg-sage text-white"
                                        : confirmingIndex === item.flatIndex
                                          ? "bg-amber-600 hover:bg-amber-700 text-white"
                                          : "bg-terracotta hover:bg-terracotta-hover text-white"
                                    }`}
                                  >
                                    {isRestored ? (
                                      <>
                                        <Check className="h-3 w-3" />
                                        <span>Restored</span>
                                      </>
                                    ) : confirmingIndex === item.flatIndex ? (
                                      <>
                                        <RotateCcw className="h-3 w-3" />
                                        <span>Confirm?</span>
                                      </>
                                    ) : (
                                      <>
                                        <RotateCcw className="h-3 w-3" />
                                        <span>Restore</span>
                                      </>
                                    )}
                                  </motion.button>
                                )}
                              </div>
                            </div>
                          </motion.div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right Preview Pane */}
          <div className="md:col-span-7 bg-paper/70 p-6 overflow-y-auto flex flex-col">
            <AnimatePresence mode="wait">
              <motion.div
                key={selectedEntry ? `${selectedEntry.timestamp}-${selectedIndex}` : "empty-preview"}
                initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18, ease: easeCurve }}
                className="flex-1 rounded-2xl border border-border bg-canvas shadow-sm p-6 sm:p-8 flex flex-col"
              >
                <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-terracotta mb-2">
                  {selectedEntry ? `SNAPSHOT · ${selectedEntry.time}` : "CURRENT DOCUMENT"}
                </div>
                <h4 className="font-serif-display text-2xl text-ink mb-4">
                  {docTitle || "Untitled document"}
                </h4>

                {selectedEntry ? (
                  <div className="space-y-4 flex-1">
                    <div className="rounded-xl bg-paper border border-border p-4">
                      <div className="text-[11px] font-medium text-muted mb-2">
                        {selectedEntry.opType === "insert"
                          ? `Added by ${selectedEntry.userName}`
                          : `Removed ${selectedEntry.count} character${selectedEntry.count > 1 ? "s" : ""} by ${selectedEntry.userName}`}
                      </div>
                      {selectedEntry.opType === "insert" && selectedEntry.text ? (
                        <p className="font-serif-body text-sm text-ink leading-relaxed whitespace-pre-wrap break-words">
                          {selectedEntry.text}
                        </p>
                      ) : (
                        <p className="text-xs text-muted italic">
                          Character deletion recorded at {selectedEntry.time}.
                        </p>
                      )}
                    </div>

                    {selectedEntry.lastOpId && (
                      <div>
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted mb-1.5">
                          Full document at this point
                        </div>
                        {isReconstructing ? (
                          <p className="text-xs text-muted italic">Reconstructing snapshot...</p>
                        ) : reconstructError ? (
                          <p className="text-xs text-red-600">{reconstructError}</p>
                        ) : reconstructedText !== null ? (
                          <p className="font-serif-body text-xs text-ink leading-relaxed max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-paper/50 p-3">
                            {reconstructedText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || "(Empty document)"}
                          </p>
                        ) : null}
                      </div>
                    )}

                    {currentPlainText && (
                      <div>
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted mb-1.5">
                          Current document excerpt
                        </div>
                        <p className="font-serif-body text-xs text-muted leading-relaxed line-clamp-6 whitespace-pre-wrap">
                          {currentPlainText}
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="font-serif-body text-sm text-muted leading-relaxed whitespace-pre-wrap">
                    {currentPlainText || "This document is currently empty."}
                  </p>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
