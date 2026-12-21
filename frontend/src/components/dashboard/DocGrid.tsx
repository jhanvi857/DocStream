"use client";

import React, { useState } from "react";
import { FileText, MoreHorizontal, Star, Trash, Edit3, Share2, EyeOff, Globe } from "lucide-react";
import AssetImage from "../landing/AssetImage";
import { detectCategory, pickCover } from "@/lib/genreCovers";

export interface Collaborator {
  name: string;
  avatar: string;
  color: string;
}

export interface DocumentItem {
  id: string;
  title: string;
  lastEdited: string;
  collaborators: Collaborator[];
  isShared: boolean;
  isFavorite: boolean;
  category: "mydocs" | "shared" | "favorites" | "trash";
  content: string;
  owner_id?: string;
}

interface DocGridProps {
  documents: DocumentItem[];
  onSelectDoc: (id: string) => void;
  onToggleFavorite: (id: string, e: React.MouseEvent) => void;
  onToggleShared: (id: string, e: React.MouseEvent) => void;
  onDeleteDoc: (id: string, e: React.MouseEvent) => void;
  onRenameDoc: (id: string, newTitle: string) => void;
}

export default function DocGrid({
  documents,
  onSelectDoc,
  onToggleFavorite,
  onToggleShared,
  onDeleteDoc,
  onRenameDoc,
}: DocGridProps) {
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const handleRenameSubmit = (id: string, e: React.FormEvent) => {
    e.preventDefault();
    if (renameValue.trim()) {
      onRenameDoc(id, renameValue.trim());
      setEditingId(null);
    }
  };

  const startRenaming = (doc: DocumentItem, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(doc.id);
    setRenameValue(doc.title);
    setActiveMenuId(null);
  };

  return (
    <div className="w-full select-none">
      {documents.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center bg-canvas border border-dashed border-border rounded-2xl">
          <div className="h-11 w-11 rounded-full bg-linen flex items-center justify-center text-muted mb-3">
            <FileText className="h-5 w-5" />
          </div>
          <h3 className="text-sm font-semibold text-ink mb-1">No documents found</h3>
          <p className="text-xs text-muted max-w-xs">
            Create a new document or adjust your search to get started.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {documents.map((doc) => {
            const isMenuOpen = activeMenuId === doc.id;
            const isEditing = editingId === doc.id;
            const cover = pickCover(detectCategory(doc.title), doc.id);

            return (
              <div
                key={doc.id}
                onClick={() => !isEditing && onSelectDoc(doc.id)}
                className={`group relative flex flex-col justify-between rounded-2xl border bg-canvas p-3 shadow-xs transition-all duration-200 cursor-pointer ${
                  doc.category === "trash"
                    ? "border-border opacity-75 hover:shadow-md"
                    : "border-border hover:-translate-y-1 hover:shadow-lg hover:border-terracotta/30"
                }`}
              >
                {/* Cover Image */}
                <div className="relative h-28 w-full rounded-xl overflow-hidden bg-linen mb-3">
                  <AssetImage
                    src={cover.src}
                    alt={doc.title}
                    variant={cover.variant}
                    className="w-full h-full transition-transform duration-500 group-hover:scale-105"
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink/30 via-transparent to-transparent" />

                  {/* Top-right Quick Actions */}
                  <div className="absolute top-2 right-2 flex items-center gap-1">
                    {doc.category !== "trash" && (
                      <button
                        type="button"
                        onClick={(e) => onToggleFavorite(doc.id, e)}
                        aria-label={doc.isFavorite ? "Remove from favorites" : "Add to favorites"}
                        title={doc.isFavorite ? "Remove from favorites" : "Add to favorites"}
                        className={`rounded-lg p-1.5 backdrop-blur-xs shadow-xs transition-colors cursor-pointer ${
                          doc.isFavorite
                            ? "bg-canvas/95 text-terracotta"
                            : "bg-canvas/85 text-ink/75 hover:bg-canvas hover:text-terracotta"
                        }`}
                      >
                        <Star className={`h-3.5 w-3.5 ${doc.isFavorite ? "fill-current" : ""}`} />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={(e) => onDeleteDoc(doc.id, e)}
                      aria-label={doc.category === "trash" ? "Delete permanently" : "Move to trash"}
                      title={doc.category === "trash" ? "Delete forever" : "Move to trash"}
                      className="rounded-lg p-1.5 bg-canvas/85 text-ink/75 backdrop-blur-xs shadow-xs hover:bg-canvas hover:text-danger transition-colors cursor-pointer"
                    >
                      <Trash className="h-3.5 w-3.5" />
                    </button>

                    <div className="relative">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveMenuId(isMenuOpen ? null : doc.id);
                        }}
                        aria-label="Document options"
                        className="rounded-lg p-1.5 bg-canvas/85 text-ink/75 backdrop-blur-xs shadow-xs hover:bg-canvas hover:text-ink transition-colors cursor-pointer"
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" />
                      </button>

                      {isMenuOpen && (
                        <>
                          <div
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveMenuId(null);
                            }}
                            className="fixed inset-0 z-10"
                          />
                          <div className="absolute right-0 mt-1 w-40 rounded-xl border border-border bg-canvas p-1 shadow-xl z-20">
                            {doc.category !== "trash" && (
                              <>
                                <button
                                  type="button"
                                  onClick={(e) => startRenaming(doc, e)}
                                  className="w-full flex items-center gap-2 px-3 py-2 text-xs text-ink hover:bg-paper rounded-lg cursor-pointer"
                                >
                                  <Edit3 className="h-3.5 w-3.5 text-muted" />
                                  <span>Rename</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    setActiveMenuId(null);
                                    onToggleShared(doc.id, e);
                                  }}
                                  className="w-full flex items-center gap-2 px-3 py-2 text-xs text-ink hover:bg-paper rounded-lg cursor-pointer"
                                >
                                  {doc.isShared ? (
                                    <EyeOff className="h-3.5 w-3.5 text-muted" />
                                  ) : (
                                    <Share2 className="h-3.5 w-3.5 text-muted" />
                                  )}
                                  <span>{doc.isShared ? "Make Private" : "Share"}</span>
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                setActiveMenuId(null);
                                onDeleteDoc(doc.id, e);
                              }}
                              className="w-full flex items-center gap-2 px-3 py-2 text-xs text-danger hover:bg-danger/10 rounded-lg cursor-pointer"
                            >
                              <Trash className="h-3.5 w-3.5" />
                              <span>{doc.category === "trash" ? "Delete Forever" : "Move to Trash"}</span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Title & Timestamp */}
                <div className="px-1 pb-1">
                  {isEditing ? (
                    <form
                      onSubmit={(e) => handleRenameSubmit(doc.id, e)}
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        className="w-full border border-terracotta/50 rounded-lg px-2 py-1 text-xs text-ink focus:outline-hidden"
                        autoFocus
                      />
                      <button
                        type="submit"
                        className="bg-terracotta text-white px-2.5 py-1 rounded-lg text-[10px] font-semibold hover:bg-terracotta-hover cursor-pointer"
                      >
                        Save
                      </button>
                    </form>
                  ) : (
                    <h3 className="text-sm font-semibold text-ink truncate leading-snug group-hover:text-terracotta transition-colors">
                      {doc.title}
                    </h3>
                  )}

                  <div className="flex items-center justify-between mt-1.5">
                    <p className="text-[11px] text-muted truncate">
                      Edited {doc.lastEdited}
                    </p>
                    {doc.isShared ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-terracotta shrink-0">
                        <Globe className="h-2.5 w-2.5" /> Shared
                      </span>
                    ) : (
                      <span className="text-[10px] font-mono text-muted/80 shrink-0">
                        {cover.label}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
