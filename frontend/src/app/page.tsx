/* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */
"use client";


import React, { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import WatchDemoModal from "@/components/landing/WatchDemoModal";
import Sidebar from "@/components/dashboard/Sidebar";
import Header from "@/components/dashboard/Header";
import DocGrid, { DocumentItem } from "@/components/dashboard/DocGrid";
import EditorPreview from "@/components/editor/EditorPreview";
import CommandPalette from "@/components/dashboard/CommandPalette";
import AssetImage from "@/components/landing/AssetImage";
import { detectCategory, pickCover } from "@/lib/genreCovers";
import { ArrowRight } from "lucide-react";

const LandingPage = dynamic(() => import("@/components/landing/LandingPage"), {
  ssr: true,
});
import { 
  getAccessToken, 
  getUserID, 
  getEmail,
  getDocuments, 
  createDocument, 
  updateDocumentTitle, 
  deleteDocument, 
  shareDocument 
} from "@/lib/api";

export default function Home() {
  const router = useRouter();
  const [activeView, setActiveView] = useState<"landing" | "dashboard" | "editor" | "loading">("loading");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState("mydocs");
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [watchDemoOpen, setWatchDemoOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  // Cmd+K / Ctrl+K shortcut on Dashboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (activeView === "dashboard" && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeView]);
  
  // Dynamic documents state
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [loading, setLoading] = useState(false);

  // Initialize view state based on query params and auth status on mount
  useEffect(() => {
    const token = getAccessToken();
    const urlParams = new URLSearchParams(window.location.search);
    const hasDocQuery = urlParams.has("doc");

    if (hasDocQuery) {
      setActiveView("loading");
    } else if (token) {
      setIsAuthenticated(true);
      setActiveView("dashboard");
    } else {
      setIsAuthenticated(false);
      setActiveView("landing");
    }
  }, []);

  // Authentication route guard
  useEffect(() => {
    const token = getAccessToken();
    const urlParams = new URLSearchParams(window.location.search);
    const hasDocQuery = urlParams.has("doc");

    if (token) {
      setIsAuthenticated(true);
    } else {
      setIsAuthenticated(false);
      if (activeView !== "landing" && activeView !== "loading" && !hasDocQuery) {
        router.push("/login");
      }
    }
  }, [activeView, router]);

  // Load shared document (?doc=DOC_ID) on mount
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const docId = urlParams.get("doc");
    if (docId) {
      let active = true;
      const timer = setTimeout(() => {
        if (active) {
          setActiveView(current => {
            if (current === "loading") {
              alert("Connection timed out. Please try again.");
              return "landing";
            }
            return current;
          });
        }
      }, 10000); // 10 second timeout

      const fetchSharedDoc = async () => {
        try {
          const { getDocument } = await import("@/lib/api");
          const docData = await getDocument(docId);
          if (!active) return;
          clearTimeout(timer);
          const docItem: DocumentItem = {
            id: docData.id,
            title: docData.title,
            lastEdited: new Date(docData.updated_at).toLocaleDateString() + " " + new Date(docData.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            collaborators: [],
            isShared: docData.public_sharing_enabled,
            isFavorite: false,
            category: "shared",
            content: typeof docData.content === "string" ? docData.content : JSON.stringify(docData.content),
            owner_id: docData.owner_id
          };
          setDocuments([docItem]);
          setSelectedDocId(docId);
          setActiveView("editor");
        } catch (err) {
          if (!active) return;
          clearTimeout(timer);
          console.error("Failed to load shared document on mount", err);
          const token = getAccessToken();
          
          const errMsg = err instanceof Error ? err.message.toLowerCase() : "";
          if (errMsg.includes("forbidden") || errMsg.includes("permission") || errMsg.includes("unauthorized") || errMsg.includes("401") || errMsg.includes("403")) {
            alert("This document is private. Please sign in to request access.");
            router.push("/login" + window.location.search);
          } else {
            alert("Failed to load the document. It may have been deleted, or you may not have an active connection.");
            setActiveView(token ? "dashboard" : "landing");
          }
        }
      };
      fetchSharedDoc();
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }
  }, []);

  // Load documents from the backend
  const fetchDocs = async () => {
    setLoading(true);
    try {
      const apiDocs = await getDocuments();
      const currentUserID = getUserID();

      const mapped = apiDocs.map((doc) => {
        // Read local overrides for favorites and trash bins
        const favs = JSON.parse(localStorage.getItem("docstream_favs") || "[]");
        const trashed = JSON.parse(localStorage.getItem("docstream_trash") || "[]");

        const isFavorite = favs.includes(doc.id);
        const isTrash = trashed.includes(doc.id);

        let parsedContent = "";
        try {
          if (doc.content) {
            if (typeof doc.content === "string") {
              parsedContent = doc.content;
            } else {
              parsedContent = JSON.stringify(doc.content);
            }
          }
        } catch {
          // Fallback
        }

        const isShared = doc.owner_id !== currentUserID;

        return {
          id: doc.id,
          title: doc.title,
          lastEdited: new Date(doc.updated_at).toLocaleDateString() + " " + new Date(doc.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          collaborators: [], // Populated live when opening the editor WS session
          isShared: isShared,
          isFavorite: isFavorite,
          category: isTrash ? "trash" : (isShared ? "shared" : "mydocs"),
          content: parsedContent,
          owner_id: doc.owner_id
        } as DocumentItem;
      });
      
      setDocuments(mapped);
    } catch (err) {
      console.error("Failed to fetch documents", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAuthenticated && activeView === "dashboard") {
      fetchDocs();
    }
  }, [isAuthenticated, activeView]);

  // Document management handlers
  const handleSelectDoc = (id: string) => {
    setSelectedDocId(id);
    setActiveView("editor");
  };

  const handleToggleFavorite = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const favs = JSON.parse(localStorage.getItem("docstream_favs") || "[]");
    let newFavs;
    if (favs.includes(id)) {
      newFavs = favs.filter((fid: string) => fid !== id);
    } else {
      newFavs = [...favs, id];
    }
    localStorage.setItem("docstream_favs", JSON.stringify(newFavs));

    setDocuments(prev =>
      prev.map(doc => (doc.id === id ? { ...doc, isFavorite: !doc.isFavorite } : doc))
    );
  };

  const handleToggleShared = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const doc = documents.find(d => d.id === id);
    if (!doc) return;

    if (doc.isShared && doc.owner_id !== getUserID()) {
      alert("Only the document owner can configure sharing permissions.");
      return;
    }

    const email = prompt("Enter the email address of the collaborator you want to invite:");
    if (email && email.trim()) {
      try {
        await shareDocument(id, email.trim(), "editor");
        alert(`Document successfully shared with ${email}!`);
        setDocuments(prev =>
          prev.map(d => (d.id === id ? { ...d, isShared: true } : d))
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : "unknown error";
        alert(`Failed to share document: ${msg}`);
      }
    }
  };

  const handleDeleteDoc = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const docToDelete = documents.find(d => d.id === id);
    if (!docToDelete) return;

    if (docToDelete.category === "trash") {
      // Permanent Delete on server
      const confirmDelete = confirm("Are you sure you want to permanently delete this document? This action cannot be undone.");
      if (!confirmDelete) return;

      try {
        await deleteDocument(id);
        const trashed = JSON.parse(localStorage.getItem("docstream_trash") || "[]");
        localStorage.setItem("docstream_trash", JSON.stringify(trashed.filter((tid: string) => tid !== id)));
        setDocuments(prev => prev.filter(doc => doc.id !== id));
        if (selectedDocId === id) setSelectedDocId(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "unknown error";
        alert(`Failed to delete document: ${msg}`);
      }
    } else {
      // Send to local Trash
      const trashed = JSON.parse(localStorage.getItem("docstream_trash") || "[]");
      if (!trashed.includes(id)) {
        localStorage.setItem("docstream_trash", JSON.stringify([...trashed, id]));
      }
      setDocuments(prev =>
        prev.map(doc => (doc.id === id ? { ...doc, category: "trash", isFavorite: false } : doc))
      );
    }
  };

  const handleRenameDoc = async (id: string, newTitle: string) => {
    try {
      await updateDocumentTitle(id, newTitle);
      setDocuments(prev =>
        prev.map(doc => (doc.id === id ? { ...doc, title: newTitle, lastEdited: "Just now" } : doc))
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown error";
      alert(`Failed to rename document: ${msg}`);
    }
  };

  const handleCreateDoc = async () => {
    try {
      const newDoc = await createDocument(`Untitled Document ${documents.length + 1}`);
      const newDocItem: DocumentItem = {
        id: newDoc.id,
        title: newDoc.title,
        lastEdited: "Just now",
        collaborators: [],
        isShared: false,
        isFavorite: false,
        category: "mydocs",
        content: ""
      };

      setDocuments([newDocItem, ...documents]);
      setSelectedDocId(newDoc.id);
      setActiveView("editor");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown error";
      alert(`Failed to create document: ${msg}`);
    }
  };

  const handleUpdateContent = (id: string, newContent: string) => {
    setDocuments(prev =>
      prev.map(doc => (doc.id === id ? { ...doc, content: newContent } : doc))
    );
  };

  const titleSaveTimersRef = React.useRef<Record<string, number>>({});

  const handleUpdateTitle = (id: string, newTitle: string) => {
    setDocuments(prev =>
      prev.map(doc => (doc.id === id ? { ...doc, title: newTitle, lastEdited: "Just now" } : doc))
    );

    const existingTimer = titleSaveTimersRef.current[id];
    if (existingTimer) {
      window.clearTimeout(existingTimer);
    }

    const trimmed = newTitle.trim();
    if (!trimmed) return;

    titleSaveTimersRef.current[id] = window.setTimeout(async () => {
      delete titleSaveTimersRef.current[id];
      try {
        await updateDocumentTitle(id, trimmed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "unknown error";
        alert(`Failed to save document title: ${msg}`);
      }
    }, 450);
  };

  // Filter logic based on active tab in Sidebar and Search queries
  const getFilteredDocs = () => {
    return documents.filter(doc => {
      // Match Search query
      const matchesSearch = doc.title.toLowerCase().includes(searchQuery.toLowerCase()) || 
                            doc.content.toLowerCase().includes(searchQuery.toLowerCase());
      
      if (!matchesSearch) return false;

      // Match Category tab
      if (activeTab === "favorites") {
        return doc.isFavorite && doc.category !== "trash";
      }
      if (activeTab === "trash") {
        return doc.category === "trash";
      }
      if (activeTab === "shared") {
        return doc.isShared && doc.category !== "trash";
      }
      // "mydocs" shows all non-trashed documents
      return doc.category !== "trash";
    });
  };

  const filteredDocs = getFilteredDocs();
  const selectedDoc = documents.find(d => d.id === selectedDocId);

  // Tab counts
  const myDocsCount = documents.filter(d => d.category !== "trash").length;
  const sharedCount = documents.filter(d => d.isShared && d.category !== "trash").length;
  const favoritesCount = documents.filter(d => d.isFavorite && d.category !== "trash").length;
  const trashCount = documents.filter(d => d.category === "trash").length;

  // Calculate real storage used (size of all document contents + titles in bytes)
  const storageUsedBytes = documents.reduce((acc, doc) => {
    const contentSize = doc.content ? doc.content.length : 0;
    const titleSize = doc.title ? doc.title.length : 0;
    return acc + contentSize + titleSize;
  }, 0);

  return (
    <div className="min-h-screen flex flex-col bg-paper">
      
      {/* 0. LOADING VIEW (Skeleton shimmer, no spinner) */}
      {activeView === "loading" && (
        <div className="flex-1 flex flex-col items-center justify-center p-8 bg-paper">
          <div className="w-full max-w-[720px] rounded-2xl border border-border bg-canvas p-10 space-y-5 shadow-xs">
            <div className="h-3 w-36 rounded skeleton-shimmer" />
            <div className="h-8 w-2/3 rounded-lg skeleton-shimmer" />
            <div className="h-4 w-full rounded skeleton-shimmer mt-6" />
            <div className="h-4 w-5/6 rounded skeleton-shimmer" />
            <div className="h-4 w-3/4 rounded skeleton-shimmer" />
          </div>
        </div>
      )}

      {/* 1. LANDING PAGE VIEW */}
      {activeView === "landing" && (
        <>
          <LandingPage
            isAuthenticated={isAuthenticated}
            onGoToDashboard={() => setActiveView("dashboard")}
            onGetStarted={() => {
              if (isAuthenticated) {
                setActiveView("dashboard");
              } else {
                router.push("/signup");
              }
            }}
            onWatchDemo={() => setWatchDemoOpen(true)}
          />
          <WatchDemoModal
            isOpen={watchDemoOpen}
            onClose={() => setWatchDemoOpen(false)}
            onAction={() => {
              setWatchDemoOpen(false);
              if (isAuthenticated) {
                setActiveView("dashboard");
              } else {
                router.push("/signup");
              }
            }}
            isAuthenticated={isAuthenticated}
          />
        </>
      )}

      {/* 2. DASHBOARD VIEW */}
      {activeView === "dashboard" && (
        <div className="flex flex-1 flex-row bg-paper text-ink min-h-screen">
          <Sidebar
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            myDocsCount={myDocsCount}
            sharedCount={sharedCount}
            favoritesCount={favoritesCount}
            trashCount={trashCount}
            isOpen={sidebarOpen}
            onClose={() => setSidebarOpen(false)}
            storageUsedBytes={storageUsedBytes}
            onCreateDoc={handleCreateDoc}
            onSelectCollection={(q) => setSearchQuery(q)}
          />

          <div className="flex-1 flex flex-col min-h-screen min-w-0">
            <Header
              onMenuToggle={() => setSidebarOpen(!sidebarOpen)}
              onCreateDoc={handleCreateDoc}
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              onGoHome={() => setActiveView("landing")}
            />

            {/* Dashboard Content Container */}
            <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 overflow-y-auto max-w-6xl w-full mx-auto">
              {/* Greeting Banner + Continue Writing (on My Documents home) */}
              {activeTab === "mydocs" && !searchQuery && (
                <section className="mb-8">
                  <div
                    className="relative rounded-3xl border border-[#DCEBFF] p-6 sm:p-8 overflow-hidden shadow-xs"
                    style={{
                      background:
                        "linear-gradient(135deg, #EAF2FF 0%, #F5F9FF 55%, #FFFFFF 100%)",
                    }}
                  >
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
                      <div className="md:col-span-8 space-y-5">
                        <div>
                          <h1 className="font-sans font-bold text-3xl sm:text-4xl text-ink tracking-tight">
                            {(() => {
                              const hr = new Date().getHours();
                              const part = hr < 12 ? "morning" : hr < 17 ? "afternoon" : "evening";
                              const rawName = (getEmail() || "there").split("@")[0];
                              const name = rawName.charAt(0).toUpperCase() + rawName.slice(1);
                              return `Good ${part}, ${name}.`;
                            })()}
                          </h1>
                          <p className="text-xs sm:text-sm text-muted mt-1.5">
                            Let&apos;s turn your thoughts into something amazing today.
                          </p>
                        </div>

                        {/* Continue writing featured card */}
                        {!loading && filteredDocs.length > 0 && (() => {
                          const latest = filteredDocs[0];
                          const latestCover = pickCover(detectCategory(latest.title), latest.id);
                          return (
                            <button
                              type="button"
                              onClick={() => handleSelectDoc(latest.id)}
                              className="w-full max-w-md flex items-center justify-between gap-4 rounded-xl border border-border bg-paper/70 hover:bg-paper p-3 text-left transition-all hover:border-terracotta/40 hover:shadow-xs cursor-pointer group"
                            >
                              <div className="flex items-center gap-3.5 min-w-0">
                                <div className="h-12 w-12 rounded-lg overflow-hidden border border-border shrink-0">
                                  <AssetImage
                                    src={latestCover.src}
                                    alt={latest.title}
                                    variant={latestCover.variant}
                                    className="w-full h-full"
                                  />
                                </div>
                                <div className="min-w-0">
                                  <div className="text-[10px] font-mono uppercase tracking-wider text-terracotta">
                                    Continue writing
                                  </div>
                                  <div className="font-sans font-semibold text-base text-ink truncate mt-0.5">
                                    {latest.title}
                                  </div>
                                  <div className="text-[11px] text-muted truncate">
                                    Edited {latest.lastEdited}
                                  </div>
                                </div>
                              </div>
                              <ArrowRight className="h-4 w-4 text-muted group-hover:text-terracotta group-hover:translate-x-0.5 transition-all shrink-0 mr-1" />
                            </button>
                          );
                        })()}
                      </div>

                      {/* Right Decorative Arch */}
                      <div className="hidden md:flex md:col-span-4 justify-end">
                        <div className="w-40 h-44 rounded-t-full overflow-hidden border border-border shadow-sm">
                          <AssetImage
                            src="/assets/hero-arch.jpg"
                            alt="Workspace arch"
                            variant="arch"
                            className="w-full h-full"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {/* Section Header */}
              <div className="flex items-center justify-between mb-5">
                <div>
                  <h2 className="font-sans font-bold tracking-tight text-2xl text-ink">
                    {activeTab === "mydocs" && (searchQuery ? "Search results" : "Recent documents")}
                    {activeTab === "shared" && "Shared with me"}
                    {activeTab === "favorites" && "Favorites"}
                    {activeTab === "trash" && "Trash"}
                  </h2>
                  {activeTab !== "mydocs" && (
                    <p className="text-xs text-muted mt-0.5">
                      {activeTab === "shared" && "Documents shared with you or your collaborators."}
                      {activeTab === "favorites" && "Starred documents for quick access."}
                      {activeTab === "trash" && "Archived documents. Deleting here removes them permanently."}
                    </p>
                  )}
                </div>

                <span className="text-xs font-medium text-muted">
                  {loading ? "Loading..." : `${filteredDocs.length} ${filteredDocs.length === 1 ? "document" : "documents"}`}
                </span>
              </div>

              {/* Skeleton shimmer loading or DocGrid */}
              {loading ? (
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="rounded-2xl border border-border bg-canvas p-3 space-y-3">
                      <div className="h-28 w-full rounded-xl skeleton-shimmer" />
                      <div className="h-4 w-3/4 rounded skeleton-shimmer" />
                      <div className="h-3 w-1/2 rounded skeleton-shimmer" />
                    </div>
                  ))}
                </div>
              ) : (
                <DocGrid
                  documents={filteredDocs}
                  onSelectDoc={handleSelectDoc}
                  onToggleFavorite={handleToggleFavorite}
                  onToggleShared={handleToggleShared}
                  onDeleteDoc={handleDeleteDoc}
                  onRenameDoc={handleRenameDoc}
                />
              )}
            </main>
          </div>

          <CommandPalette
            isOpen={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
            documents={documents}
            onSelectDoc={handleSelectDoc}
            onCreateDoc={handleCreateDoc}
          />
        </div>
      )}

      {/* 3. EDITOR VIEW */}
      {activeView === "editor" && selectedDoc && (
        <EditorPreview
          key={selectedDoc.id}
          document={selectedDoc}
          onBack={() => {
            if (getAccessToken()) {
              setActiveView("dashboard");
              fetchDocs(); // Refresh documents grid
            } else {
              if (typeof window !== "undefined") {
                window.history.replaceState({}, "", "/");
              }
              setActiveView("landing");
            }
          }}
          onUpdateContent={handleUpdateContent}
          onUpdateTitle={handleUpdateTitle}
          onToggleFavorite={handleToggleFavorite}
          onToggleShared={handleToggleShared}
        />
      )}

    </div>
  );
}
