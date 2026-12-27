/* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps, react-hooks/immutability, @typescript-eslint/no-unused-vars */
"use client";

import React, { useEffect, useRef, useState, useMemo, useCallback } from "react";
import {
  ArrowLeft, Bold, Italic, Underline, List, Heading1, Heading2,
  MessageSquare, Star, Lock, Globe, Check, Users, ShieldAlert, Trash2,
  History, PanelLeft, ZoomIn, ZoomOut, Maximize2, Minimize2,
  Undo2, Redo2, Code, X, Image as ImageIcon, AlignLeft, AlignCenter, AlignRight,
  Download, LayoutTemplate, CheckCircle2, Reply, AtSign, Palette
} from "lucide-react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { DocumentItem } from "../dashboard/DocGrid";
import { WS_BASE_URL, getAccessToken, getUserID, getEmail, getDocumentHistory, getDocument, getWordSuggestions, uploadDocumentImage, signDocumentImage, getWSTicket, suggestMentions, selectMention, updateDocumentStyle, getDocumentComments, createDocumentComment, toggleResolveDocumentComment, replyToDocumentComment, deleteDocumentComment, DocumentStyle, Document, HistoryOp, DocumentComment } from "@/lib/api";
import { CRDTDoc, diffAndGenerateOps, Op, CRDTChar, serializeImageBlock, generateUUID, maxCounterFromChars, parseCharCounter } from "@/lib/crdt";
import { DOC_TEMPLATES } from "@/lib/templates";
import { exportDocumentAsMarkdown, exportDocumentAsPDF } from "@/lib/exportDoc";
import CommandPalette from "../dashboard/CommandPalette";
import ShareModal from "./ShareModal";
import VersionHistoryModal from "./VersionHistoryModal";

interface CommentReply {
  id: string;
  author: string;
  avatar: string;
  text: string;
  createdAt: string;
}

interface Comment {
  id: string;
  author: string;
  avatar: string;
  color: string;
  text: string;
  time: string;
  createdAt?: string;
  rangeText?: string;
  resolved?: boolean;
  replies?: CommentReply[];
}

interface EditorPreviewProps {
  document: DocumentItem;
  onBack: () => void;
  onUpdateContent: (id: string, newContent: string) => void;
  onUpdateTitle: (id: string, newTitle: string) => void;
  onToggleFavorite: (id: string, e: React.MouseEvent) => void;
  onToggleShared: (id: string, e: React.MouseEvent) => void;
}

export default function EditorPreview({
  document: doc,
  onBack,
  onUpdateContent,
  onUpdateTitle,
  onToggleFavorite,
  onToggleShared
}: EditorPreviewProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const imageToolbarRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  // CRDT Refs
  const crdtRef = useRef<CRDTDoc>(new CRDTDoc(doc.id));
  const clockRef = useRef(0);
  const userIDRef = useRef("");
  const siteIDRef = useRef<string>(generateUUID().slice(0, 8));
  const localOpIDsRef = useRef<Set<string>>(new Set());
  const outboxRef = useRef<Op[]>([]);
  const outboxRetryTimerRef = useRef<number | null>(null);
  const outboxRetryAttemptRef = useRef(0);

  const getOutboxPrefix = useCallback(() => {
    const actor = getUserID() || "guest";
    return `docstream_outbox:${actor}:${doc.id}:`;
  }, [doc.id]);

  const addOpsToOutbox = useCallback((ops: Op[]) => {
    if (ops.length === 0) return;
    outboxRef.current = [...outboxRef.current, ...ops];
    const prefix = getOutboxPrefix();
    try {
      for (const op of ops) {
        localStorage.setItem(`${prefix}${op.id}`, JSON.stringify(op));
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [getOutboxPrefix]);

  const removeOpFromOutbox = useCallback((opID: string) => {
    outboxRef.current = outboxRef.current.filter((o) => o.id !== opID);
    const prefix = getOutboxPrefix();
    try {
      localStorage.removeItem(`${prefix}${opID}`);
    } catch {
      // Ignore storage errors
    }
  }, [getOutboxPrefix]);
  const signedUrlCacheRef = useRef<Map<string, { url: string; expiresAt: number }>>(new Map());
  const signingInFlightRef = useRef<Map<string, Promise<string | null>>>(new Map());

  const isSignedUrlExpiring = (src: string): boolean => {
    if (!src) return true;
    try {
      const parsed = new URL(src, window.location.origin);
      const exp = Number(parsed.searchParams.get("expires") || "0");
      if (!exp || Number.isNaN(exp)) return true;
      return exp * 1000 <= Date.now() + 5 * 60 * 1000;
    } catch {
      return true;
    }
  };

  const getFreshImageUrl = (imageId: string): Promise<string | null> => {
    const cached = signedUrlCacheRef.current.get(imageId);
    if (cached && cached.expiresAt * 1000 > Date.now() + 60 * 1000) {
      return Promise.resolve(cached.url);
    }
    const existing = signingInFlightRef.current.get(imageId);
    if (existing) return existing;

    const p = signDocumentImage(doc.id, imageId)
      .then((res) => {
        signedUrlCacheRef.current.set(imageId, { url: res.url, expiresAt: res.expires_at });
        return res.url;
      })
      .catch((err) => {
        console.warn("Failed to refresh signed image URL:", err);
        return null;
      })
      .finally(() => {
        signingInFlightRef.current.delete(imageId);
      });

    signingInFlightRef.current.set(imageId, p);
    return p;
  };

  const refreshImageURLsInEditor = () => {
    const root = editorRef.current;
    if (!root) return;
    const figures = root.querySelectorAll('figure[data-crdt-block="image"][data-image-id]');
    figures.forEach((figure) => {
      const imageId = figure.getAttribute("data-image-id");
      const img = figure.querySelector("img");
      if (!imageId || !img) return;

      const cached = signedUrlCacheRef.current.get(imageId);
      if (cached && cached.expiresAt * 1000 > Date.now() + 60 * 1000) {
        if (img.getAttribute("src") !== cached.url) {
          img.src = cached.url;
        }
      } else if (isSignedUrlExpiring(img.getAttribute("src") || "")) {
        void getFreshImageUrl(imageId).then((freshUrl) => {
          if (freshUrl && img.isConnected) {
            img.src = freshUrl;
          }
        });
      }

      if (!img.dataset.retryBound) {
        img.dataset.retryBound = "1";
        img.addEventListener("error", () => {
          signedUrlCacheRef.current.delete(imageId);
          void getFreshImageUrl(imageId).then((freshUrl) => {
            if (freshUrl && img.isConnected && img.src !== freshUrl) {
              img.src = freshUrl;
            }
          });
        });
      }
    });
  };

  const getCanonicalEditorHTML = (el: HTMLElement): string => {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('figure[data-crdt-block="image"][data-src]').forEach((fig) => {
      const canonicalSrc = fig.getAttribute("data-src");
      const img = fig.querySelector("img");
      if (canonicalSrc && img) {
        img.setAttribute("src", canonicalSrc);
        img.removeAttribute("data-retry-bound");
      }
    });
    return clone.innerHTML || "";
  };

  // UI States
  const [title, setTitle] = useState(doc.title);
  const [fullDoc, setFullDoc] = useState<Document | null>(null);
  const [userRole, setUserRole] = useState<"owner" | "editor" | "viewer">("viewer");
  const [showShareModal, setShowShareModal] = useState(false);
  const [showStyleDrawer, setShowStyleDrawer] = useState(false);
  const [docStyle, setDocStyle] = useState<Required<DocumentStyle>>({
    theme: "paper",
    font: "serif",
    width: "normal",
  });
  const [textSize, setTextSize] = useState<"s" | "m" | "l">(() => {
    if (typeof window === "undefined") return "m";
    const saved = localStorage.getItem("docstream_user_text_size");
    return saved === "s" || saved === "l" ? saved : "m";
  });

  useEffect(() => {
    if (!doc.id) return;
    const fetchDocDetails = async () => {
      try {
        const details = await getDocument(doc.id);
        setFullDoc(details);
        if (details.style && typeof details.style === "object") {
          setDocStyle({
            theme: details.style.theme || "paper",
            font: details.style.font || "serif",
            width: details.style.width || "normal",
          });
        }
        if (details.user_role) {
          setUserRole(details.user_role as "owner" | "editor" | "viewer");
        } else {
          const currentUserID = getUserID();
          if (currentUserID && details.owner_id === currentUserID) {
            setUserRole("owner");
          } else {
            setUserRole("viewer");
          }
        }
      } catch (err) {
        console.error("Failed to load document details", err);
      }
    };
    fetchDocDetails();
  }, [doc.id]);
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving">("saved");
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentError, setCommentError] = useState<string>("");
  const [wsError, setWsError] = useState<string>("");
  const [newCommentText, setNewCommentText] = useState("");
  const [selectedText, setSelectedText] = useState("");
  const [activeTab, setActiveTab] = useState<"outline" | "history">("outline");

  // Real-Time States
  const [collaborators, setCollaborators] = useState<Array<{ userID: string; userName: string; color: string; position?: number | null }>>([]);
  const collaboratorsRef = useRef(collaborators);
  useEffect(() => {
    collaboratorsRef.current = collaborators;
  }, [collaborators]);

  const formatUserDisplay = useCallback((userName?: string, fallbackId?: string) => {
    const raw = (userName || fallbackId || "").trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw);
    const displayName = !raw || isUuid ? "Collaborator" : (raw.includes("@") ? raw.split("@")[0] : raw);
    const initials = (displayName.slice(0, 2) || "CO").toUpperCase();
    return { displayName, initials };
  }, []);
  const remoteCursors = useMemo(() => {
    const cursors: Record<string, { name: string; color: string; position: number }> = {};
    collaborators.forEach(c => {
      if (c.position !== undefined && c.position !== null) {
        cursors[c.userID] = {
          name: formatUserDisplay(c.userName, c.userID).displayName,
          color: c.color,
          position: c.position
        };
      }
    });
    return cursors;
  }, [collaborators, formatUserDisplay]);
  const [cursorCoords, setCursorCoords] = useState<Record<string, { top: number; left: number; name: string; color: string }>>({});
  const [historyOps, setHistoryOps] = useState<HistoryOp[]>([]);
  const groupedHistoryOps = useMemo(() => {
    if (!historyOps || historyOps.length === 0) return [];

    // Sort ops chronologically (oldest first) to build activity forward
    const sortedOps = [...historyOps].sort((a, b) => {
      const timeA = new Date(a.createdAt).getTime();
      const timeB = new Date(b.createdAt).getTime();
      const validA = isNaN(timeA) ? 0 : timeA;
      const validB = isNaN(timeB) ? 0 : timeB;
      return validA - validB;
    });

    const grouped: Array<{
      userName: string;
      opType: "insert" | "delete";
      text: string;
      count: number;
      time: string;
      timestamp: number;
      isNewline?: boolean;
      lastOpId?: string;
    }> = [];

    for (const op of sortedOps) {
      if (op.opType === "insert" && !op.char) continue;

      const date = new Date(op.createdAt);
      const timestamp = isNaN(date.getTime()) ? 0 : date.getTime();
      const opTime = isNaN(date.getTime())
        ? "Recently"
        : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

      let displayChar = op.char ? op.char.replace(/&nbsp;/gi, " ").replace(/amp;/gi, "") : "";
      if (displayChar === "\u00A0") displayChar = " ";

      const isNewlineOp = op.char === "\n" || op.char === "\r\n";
      const opTypeNorm = op.opType === "delete" ? "delete" : "insert";
      const rawUser = op.userName || op.userID || "Collaborator";
      const userNameNorm = rawUser.includes("@") ? rawUser.split("@")[0] : rawUser;

      const last = grouped[grouped.length - 1];

      // Session match: same user within 2 minutes (120,000ms) of active editing
      const isSameSession =
        last &&
        last.userName === userNameNorm &&
        Math.abs(timestamp - last.timestamp) < 120000;

      if (isSameSession) {
        last.timestamp = timestamp;
        last.time = opTime;
        if (op.id) last.lastOpId = op.id;

        if (opTypeNorm === "delete") {
          // Absorb typo backspaces into active insertion string if available
          if (last.opType === "insert" && last.text.length > 0) {
            last.text = last.text.slice(0, -1);
            if (last.count > 1) last.count--;
          } else if (last.opType === "delete") {
            last.count++;
          } else {
            grouped.push({
              userName: userNameNorm,
              opType: "delete",
              text: "",
              count: 1,
              time: opTime,
              timestamp,
              lastOpId: op.id,
            });
          }
        } else if (isNewlineOp) {
          if (last.opType === "insert") {
            last.text += "\n";
            last.count++;
          } else {
            grouped.push({
              userName: userNameNorm,
              opType: "insert",
              text: "\n",
              count: 1,
              time: opTime,
              timestamp,
              lastOpId: op.id,
            });
          }
        } else {
          // Character insertion in active session - append full text without breaking multiline entries
          if (last.opType === "insert") {
            last.text += displayChar;
            last.count++;
          } else {
            grouped.push({
              userName: userNameNorm,
              opType: "insert",
              text: displayChar,
              count: 1,
              time: opTime,
              timestamp,
              lastOpId: op.id,
            });
          }
        }
      } else {
        // New editing session
        if (opTypeNorm === "delete") {
          grouped.push({
            userName: userNameNorm,
            opType: "delete",
            text: "",
            count: 1,
            time: opTime,
            timestamp,
            lastOpId: op.id,
          });
        } else {
          grouped.push({
            userName: userNameNorm,
            opType: "insert",
            text: isNewlineOp ? "Newline (↵)" : displayChar,
            count: 1,
            time: opTime,
            timestamp,
            isNewline: isNewlineOp,
            lastOpId: op.id,
          });
        }
      }
    }

    // Filter out HTML tags and fragments, and prune empty insert entries after backspace absorption
    const finalGrouped: typeof grouped = [];
    for (const entry of grouped) {
      if (entry.opType === "insert" && !entry.isNewline) {
        const cleanedText = cleanHistoryText(entry.text);
        if (!cleanedText || cleanedText.trim().length === 0) continue;
        entry.text = cleanedText;
      }
      finalGrouped.push(entry);
    }

    // Reverse array so newest activity sessions appear at the top of the history feed
    return finalGrouped.reverse();
  }, [historyOps]);

  const [wsConnected, setWsConnected] = useState(false);

  // Outline Generation State
  const [headings, setHeadings] = useState<Array<{ id: string; text: string; level: string }>>([]);

  // Presentation-only UI States (Image A restyle & Framer Motion)
  const shouldReduceMotion = useReducedMotion();
  const undoStackRef = useRef<string[]>([]);
  const redoStackRef = useRef<string[]>([]);
  const [zoom, setZoom] = useState(100);
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [mobileOutlineOpen, setMobileOutlineOpen] = useState(false);
  const [showCommentsDrawer, setShowCommentsDrawer] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyPreviewText, setHistoryPreviewText] = useState("");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState("");
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [selectedImage, setSelectedImage] = useState<{
    index: number;
    src: string;
    caption: string;
    width: number;
    align: "left" | "center" | "right";
    top: number;
  } | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [wordCount, setWordCount] = useState(0);
  const [floatingToolbar, setFloatingToolbar] = useState<{ top: number; left: number } | null>(null);
  const [slashMenu, setSlashMenu] = useState<{ top: number; left: number } | null>(null);
  const [showTemplatesMenu, setShowTemplatesMenu] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [commentFilter, setCommentFilter] = useState<"open" | "resolved">("open");
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [mentionMenu, setMentionMenu] = useState<{
    top: number;
    left: number;
    query: string;
    items: string[];
  } | null>(null);
  const mentionTimerRef = useRef<number | null>(null);
  const [activeCursorLabels, setActiveCursorLabels] = useState<Record<string, boolean>>({});
  const cursorIdleTimersRef = useRef<Record<string, number>>({});
  const docCardRef = useRef<HTMLDivElement>(null);

  const CURSOR_PALETTE = ["#78816D", "#B7791F", "#5B7B9A", "#845A7A", "#4E8080"];
  const getCursorColor = useCallback((userId: string) => {
    let hash = 0;
    for (let i = 0; i < userId.length; i++) {
      hash = (hash * 31 + userId.charCodeAt(i)) | 0;
    }
    return CURSOR_PALETTE[Math.abs(hash) % CURSOR_PALETTE.length];
  }, []);

  const readTime = Math.max(1, Math.ceil(wordCount / 200));

  // Recompute word count non-invasively when editor content settles
  const refreshWordCount = useCallback(() => {
    if (!editorRef.current) return;
    const text = (editorRef.current.innerText || "").trim();
    if (!text) {
      setWordCount(0);
      return;
    }
    setWordCount(text.split(/\s+/).filter(Boolean).length);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(refreshWordCount, 120);
    return () => window.clearTimeout(timer);
  }, [fullDoc, saveStatus, refreshWordCount]);

  // Fade out collaborator cursor name labels after 2s of inactivity
  useEffect(() => {
    const timers = cursorIdleTimersRef.current;
    Object.keys(cursorCoords).forEach((uid) => {
      setActiveCursorLabels((prev) => (prev[uid] ? prev : { ...prev, [uid]: true }));
      if (timers[uid]) {
        window.clearTimeout(timers[uid]);
      }
      timers[uid] = window.setTimeout(() => {
        setActiveCursorLabels((prev) => ({ ...prev, [uid]: false }));
      }, 2000);
    });
  }, [cursorCoords]);

  useEffect(() => {
    const timers = cursorIdleTimersRef.current;
    return () => {
      Object.values(timers).forEach((t) => window.clearTimeout(t));
    };
  }, []);

  // Caret Offset calculation functions to prevent caret jump on content update
  const getCaretPosition = (element: HTMLElement): number => {
    let position = 0;
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      const preCaretRange = range.cloneRange();
      preCaretRange.selectNodeContents(element);
      preCaretRange.setEnd(range.endContainer, range.endOffset);
      position = preCaretRange.toString().length;
    }
    return position;
  };

  const setCaretPosition = (element: HTMLElement, offset: number) => {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(true);

    const nodeStack: Node[] = [element];
    let currentOffset = 0;
    let found = false;

    while (nodeStack.length > 0) {
      const node = nodeStack.pop()!;
      if (node.nodeType === Node.TEXT_NODE) {
        const nextOffset = currentOffset + node.textContent!.length;
        if (offset >= currentOffset && offset <= nextOffset) {
          range.setStart(node, offset - currentOffset);
          range.setEnd(node, offset - currentOffset);
          found = true;
          break;
        }
        currentOffset = nextOffset;
      } else {
        let i = node.childNodes.length;
        while (i--) {
          nodeStack.push(node.childNodes[i]);
        }
      }
    }

    if (found) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
  };

  // Get pixel coordinate of caret index relative to the editor container
  const getCaretCoordinates = (element: HTMLElement, offset: number): { top: number; left: number } | null => {
    const selection = window.getSelection();
    if (!selection) return null;
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(true);

    const nodeStack: Node[] = [element];
    let currentOffset = 0;
    let found = false;

    while (nodeStack.length > 0) {
      const node = nodeStack.pop()!;
      if (node.nodeType === Node.TEXT_NODE) {
        const nextOffset = currentOffset + node.textContent!.length;
        if (offset >= currentOffset && offset <= nextOffset) {
          range.setStart(node, offset - currentOffset);
          range.setEnd(node, offset - currentOffset);
          found = true;
          break;
        }
        currentOffset = nextOffset;
      } else {
        let i = node.childNodes.length;
        while (i--) {
          nodeStack.push(node.childNodes[i]);
        }
      }
    }

    if (found) {
      const rects = range.getClientRects();
      const parentRect = element.getBoundingClientRect();
      if (rects && rects.length > 0) {
        return {
          top: rects[0].top - parentRect.top,
          left: rects[0].left - parentRect.left,
        };
      }

      // Fallback for collapsed ranges at the end of text nodes
      const rect = range.getBoundingClientRect();
      if (rect && rect.top > 0) {
        return {
          top: rect.top - parentRect.top,
          left: rect.left - parentRect.left,
        };
      }
    }
    return null;
  };

  // Update table of contents based on heading tags present inside the editor
  const updateOutline = () => {
    if (!editorRef.current) return;
    const headingElements = editorRef.current.querySelectorAll("h1, h2, h3");
    const outlineItems: Array<{ id: string; text: string; level: string }> = [];
    headingElements.forEach((el, index) => {
      // Ensure element has an ID for anchoring
      if (!el.id) {
        el.id = `heading-${index}`;
      }
      outlineItems.push({
        id: el.id,
        text: el.textContent || "",
        level: el.tagName.toLowerCase()
      });
    });
    setHeadings(outlineItems);
  };

  // Connect to the WebSocket room on mount
  useEffect(() => {
    const token = getAccessToken();
    const currentUserID = getUserID();
    userIDRef.current = currentUserID || "";

    if (!doc.id) return;

    // Load persisted per-user, per-document outbox ops so pending edits survive navigation/reload without cross-tab or cross-user overwrite
    try {
      const prefix = getOutboxPrefix();
      const loadedOps: Op[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(prefix)) {
          const raw = localStorage.getItem(key);
          if (raw) {
            const parsed = JSON.parse(raw) as Op;
            if (parsed && parsed.id) {
              loadedOps.push(parsed);
            }
          }
        }
      }
      loadedOps.sort((a, b) => parseCharCounter(a.char_id) - parseCharCounter(b.char_id));
      if (loadedOps.length > 0) {
        outboxRef.current = loadedOps;
        for (const pendingOp of loadedOps) {
          localOpIDsRef.current.add(pendingOp.id);
          clockRef.current = Math.max(clockRef.current, parseCharCounter(pendingOp.char_id));
        }
        setSaveStatus("saving");
      }
    } catch {
      outboxRef.current = [];
    }

    // Load persistent comments from backend database
    const loadComments = async () => {
      try {
        const list = await getDocumentComments(doc.id);
        setComments(
          (Array.isArray(list) ? list : []).map((c: DocumentComment) => ({
            id: c.id,
            author: c.author,
            avatar: c.avatar,
            color: "bg-slate-700",
            text: c.text,
            time: "",
            createdAt: c.createdAt,
            rangeText: c.rangeText || undefined,
            resolved: c.resolved,
            replies: c.replies || [],
          }))
        );
        setCommentError("");
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to load comments";
        setCommentError(msg);
      }
    };
    void loadComments();

    // Connect WebSocket with exponential backoff reconnect
    let unmounted = false;
    let reconnectAttempt = 0;
    let reconnectTimer: number | null = null;

    const connectWS = async () => {
      if (unmounted) return;
      const latestToken = getAccessToken();
      const ticket = latestToken ? await getWSTicket(doc.id) : null;
      if (unmounted) return;
      const wsUrl = `${WS_BASE_URL}/ws/document/${doc.id}${ticket ? "?ticket=" + encodeURIComponent(ticket) : ""}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws || unmounted) return;
        reconnectAttempt = 0;
        outboxRetryAttemptRef.current = 0;
        setWsConnected(true);
        if (latestToken) {
          ws.send(JSON.stringify({
            type: "auth",
            doc_id: doc.id,
            payload: { token: latestToken }
          }));
        }
        // Keep lastSeenClock: 0 (full sync) on connect/reconnect
        ws.send(JSON.stringify({
          type: "sync",
          doc_id: doc.id,
          payload: { lastSeenClock: 0 }
        }));
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.doc_id !== doc.id) return;

          switch (msg.type) {
            case "sync": {
              // Full document loading
              const chars: CRDTChar[] = msg.payload || [];
              crdtRef.current = new CRDTDoc(doc.id, chars);
              clockRef.current = Math.max(clockRef.current, maxCounterFromChars(chars));

              const content = crdtRef.current.toText();
              if (editorRef.current) {
                const initialHtml = formatCRDTToHTML(content) || "<h2>Untitled Document</h2><p>Click here to start editing your new page...</p>";
                editorRef.current.innerHTML = initialHtml;
                undoStackRef.current = [initialHtml];
                redoStackRef.current = [];
                refreshImageURLsInEditor();
                updateOutline();
              }
              break;
            }

            case "sync_complete": {
              const payload = msg.payload || {};
              if (payload.user_id) {
                userIDRef.current = payload.user_id;
              }
              // Reapply and resend any unacknowledged outbox ops after full sync
              if (outboxRef.current.length > 0) {
                outboxRef.current.forEach((pendingOp) => {
                  crdtRef.current.apply(pendingOp);
                  if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({
                      type: "op",
                      doc_id: doc.id,
                      payload: pendingOp
                    }));
                  }
                });
                if (editorRef.current) {
                  const updatedHtml = formatCRDTToHTML(crdtRef.current.toText());
                  if (updatedHtml) {
                    editorRef.current.innerHTML = updatedHtml;
                    refreshImageURLsInEditor();
                    updateOutline();
                  }
                }
                setSaveStatus("saving");
              } else {
                setSaveStatus("saved");
              }
              break;
            }

            case "ack": {
              const ackOpID = msg.payload?.op_id;
              if (ackOpID) {
                outboxRetryAttemptRef.current = 0;
                removeOpFromOutbox(ackOpID);
                if (outboxRef.current.length === 0) {
                  setSaveStatus("saved");
                }
              }
              break;
            }

          case "style_update": {
            const next = msg.payload as DocumentStyle | undefined;
            if (next) {
              setDocStyle((prev) => ({
                theme: next.theme || prev.theme,
                font: next.font || prev.font,
                width: next.width || prev.width,
              }));
            }
            break;
          }

          case "op": {
            // Apply incremental operational change from sibling connection (including other tabs of same user)
            const op: Op = msg.payload;
            if (localOpIDsRef.current.delete(op.id)) return; // Skip this tab's own optimistic op
            clockRef.current = Math.max(clockRef.current, parseCharCounter(op.char_id));

            const senderRaw = collaboratorsRef.current.find(c => c.userID === op.user_id)?.userName || op.user_id;
            const senderName = formatUserDisplay(senderRaw, op.user_id).displayName;

            // Optimistically append to local history ops log
            setHistoryOps(prev => [...prev, {
              opType: op.op_type,
              char: op.char,
              position: 0,
              userID: op.user_id,
              userName: senderName,
              createdAt: op.created_at || new Date().toISOString()
            }]);

            try {
              crdtRef.current.apply(op);
              const content = crdtRef.current.toText();

              if (editorRef.current) {
                // Capture caret position if editor currently has focus
                const hasFocus = document.activeElement === editorRef.current;
                let caretPos = 0;
                if (hasFocus) {
                  caretPos = getCaretPosition(editorRef.current);
                }

                let adjustedCaret = caretPos;
                if (op.op_type === "insert") {
                  const activeChars = crdtRef.current.getActiveChars();
                  const opIdx = activeChars.findIndex(c => c.id === op.char_id);
                  if (opIdx !== -1 && opIdx <= caretPos) {
                    adjustedCaret = caretPos + 1;
                  }
                } else if (op.op_type === "delete") {
                  if (adjustedCaret > 0) {
                    adjustedCaret = Math.max(0, caretPos - 1);
                  }
                }

                editorRef.current.innerHTML = formatCRDTToHTML(content) || "<p></p>";
                refreshImageURLsInEditor();

                if (hasFocus) {
                  setCaretPosition(editorRef.current, adjustedCaret);
                }
                updateOutline();
              }
            } catch (err) {
              console.error("CRDT operation out-of-sync, triggering full resync:", err);
              if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
                wsRef.current.send(JSON.stringify({
                  type: "sync",
                  doc_id: doc.id,
                  payload: { lastSeenClock: 0 }
                }));
              }
            }
            break;
          }

          case "presence": {
            const presence = msg.payload;
            if (presence.user_id === userIDRef.current) return;

            setCollaborators(prev => {
              if (presence.action === "join") {
                const existing = prev.find(c => c.userID === presence.user_id);
                if (existing) {
                  if (presence.user_name && presence.user_name !== existing.userName) {
                    return prev.map(c => c.userID === presence.user_id ? { ...c, userName: presence.user_name } : c);
                  }
                  return prev;
                }
                return [...prev, { userID: presence.user_id, userName: presence.user_name, color: presence.color, position: null }];
              } else {
                return prev.filter(c => c.userID !== presence.user_id);
              }
            });
            break;
          }

          case "cursor": {
            const cursor = msg.payload;
            if (cursor.user_id === userIDRef.current) return;

            setCollaborators(prev => {
              const exists = prev.some(c => c.userID === cursor.user_id);
              if (exists) {
                return prev.map(c => c.userID === cursor.user_id ? {
                  ...c,
                  userName: cursor.user_name || c.userName,
                  position: cursor.position
                } : c);
              } else {
                return [...prev, {
                  userID: cursor.user_id,
                  userName: cursor.user_name,
                  color: cursor.color,
                  position: cursor.position
                }];
              }
            });
            break;
          }

          case "comment_update": {
            const payload = msg.payload as { action?: string; comment?: DocumentComment; comment_id?: string } | undefined;
            if (!payload) break;
            if (payload.action === "delete" && payload.comment_id) {
              setComments(prev => prev.filter(c => c.id !== payload.comment_id));
            } else if ((payload.action === "create" || payload.action === "update") && payload.comment) {
              const incoming = payload.comment;
              const mapped: Comment = {
                id: incoming.id,
                author: incoming.author,
                avatar: incoming.avatar,
                color: "bg-slate-700",
                text: incoming.text,
                time: "",
                createdAt: incoming.createdAt,
                rangeText: incoming.rangeText || undefined,
                resolved: incoming.resolved,
                replies: incoming.replies || [],
              };
              setComments(prev => {
                const exists = prev.some(c => c.id === mapped.id);
                if (exists) {
                  return prev.map(c => (c.id === mapped.id ? mapped : c));
                }
                return [mapped, ...prev];
              });
            }
            break;
          }

          case "error": {
            const errOpID = msg.payload?.op_id;
            const errCode = msg.payload?.code;
            const errMsg = msg.payload?.error || "Sync error occurred";
            console.error("WS Application error:", msg.payload);
            setWsError(errMsg);
            if (errOpID && (errCode === "FORBIDDEN" || errCode === "INVALID" || errCode === "NOT_FOUND")) {
              // Permanent rejection: drop from outbox so it doesn't retry forever
              removeOpFromOutbox(errOpID);
              if (outboxRef.current.length === 0) {
                setSaveStatus("saved");
              }
            } else if (errOpID) {
              // Transient failure (e.g. APPLY_FAILED): keep in outbox and schedule whole-outbox retry with backoff
              setSaveStatus("saving");
              if (outboxRetryTimerRef.current === null && outboxRef.current.length > 0) {
                const delay = Math.min(2000 * Math.pow(2, outboxRetryAttemptRef.current), 15000);
                outboxRetryAttemptRef.current++;
                outboxRetryTimerRef.current = window.setTimeout(() => {
                  outboxRetryTimerRef.current = null;
                  if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
                    outboxRef.current.forEach((pendingOp) => {
                      wsRef.current?.send(JSON.stringify({
                        type: "op",
                        doc_id: doc.id,
                        payload: pendingOp
                      }));
                    });
                  }
                }, delay);
              }
            }
            break;
          }

          default:
            break;
        }
      } catch (err) {
        console.error("Failed to parse websocket message:", err);
      }
    };

    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      setWsConnected(false);
      setCollaborators([]);
      if (!unmounted) {
        const delay = Math.min(1000 * Math.pow(2, reconnectAttempt), 15000);
        reconnectAttempt++;
        reconnectTimer = window.setTimeout(connectWS, delay);
      }
    };

    ws.onerror = (err) => {
      if (wsRef.current !== ws) return;
      console.error("WebSocket connection error:", err);
      setWsConnected(false);
      setCollaborators([]);
    };
    };

    connectWS();

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (outboxRef.current.length > 0) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      unmounted = true;
      window.removeEventListener("beforeunload", handleBeforeUnload);
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (outboxRetryTimerRef.current !== null) {
        window.clearTimeout(outboxRetryTimerRef.current);
        outboxRetryTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setCollaborators([]);
    };
  }, [doc.id]);

  // Handle caret coordinates repositioning whenever cursors update
  useEffect(() => {
    if (!editorRef.current) return;
    const coords: Record<string, { top: number; left: number; name: string; color: string }> = {};
    for (const [uid, info] of Object.entries(remoteCursors)) {
      const coord = getCaretCoordinates(editorRef.current, info.position);
      if (coord) {
        coords[uid] = {
          top: coord.top,
          left: coord.left,
          name: info.name,
          color: info.color
        };
      }
    }
    setCursorCoords(coords);
  }, [remoteCursors, doc.content]);

  // Load document operation audit log from REST API
  const fetchHistoryLog = async () => {
    try {
      const ops = await getDocumentHistory(doc.id, 0, 500);
      setHistoryOps(ops);
    } catch (err) {
      console.error("Failed to load history operations:", err);
    }
  };

  useEffect(() => {
    fetchHistoryLog();
  }, [doc.id]);

  useEffect(() => {
    if (activeTab === "history") {
      fetchHistoryLog();
    }
  }, [activeTab]);

  useEffect(() => {
    setTitle(doc.title);
  }, [doc.title]);

  useEffect(() => {
    setSaveStatus("saved");
    setSelectedText("");
  }, [doc.id]);

  // Autocomplete Suggestion States and Refs
  const [activeSuggestion, setActiveSuggestion] = useState<{
    prefix: string;
    word: string;
    suffix: string;
    top: number;
    left: number;
  } | null>(null);

  const autocompleteTimerRef = useRef<number | null>(null);
  const updateContentTimerRef = useRef<number | null>(null);
  const outlineTimerRef = useRef<number | null>(null);
  const historyTimerRef = useRef<number | null>(null);
  const cursorTimerRef = useRef<number | null>(null);
  const pendingHistoryOpsRef = useRef<HistoryOp[]>([]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      if (autocompleteTimerRef.current !== null) window.clearTimeout(autocompleteTimerRef.current);
      if (updateContentTimerRef.current !== null) window.clearTimeout(updateContentTimerRef.current);
      if (outlineTimerRef.current !== null) window.clearTimeout(outlineTimerRef.current);
      if (historyTimerRef.current !== null) window.clearTimeout(historyTimerRef.current);
      if (cursorTimerRef.current !== null) window.clearTimeout(cursorTimerRef.current);
    };
  }, []);

  const triggerAutocomplete = (caretPos: number) => {
    if (autocompleteTimerRef.current !== null) {
      window.clearTimeout(autocompleteTimerRef.current);
    }

    if (!editorRef.current || userRole === "viewer") {
      setActiveSuggestion(null);
      return;
    }

    autocompleteTimerRef.current = window.setTimeout(async () => {
      try {
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0) {
          setActiveSuggestion(null);
          return;
        }

        const range = selection.getRangeAt(0);
        const preCaretRange = range.cloneRange();
        preCaretRange.selectNodeContents(editorRef.current!);
        preCaretRange.setEnd(range.endContainer, range.endOffset);
        const textBeforeCaret = preCaretRange.toString();

        // Match the last alphanumeric word prefix being typed
        const match = textBeforeCaret.match(/([a-zA-Z0-9_]+)$/);
        if (!match) {
          setActiveSuggestion(null);
          return;
        }

        const prefix = match[1];
        // Minimum prefix length of 2 characters for autocomplete
        if (prefix.length < 2) {
          setActiveSuggestion(null);
          return;
        }

        // Query suggestions from backend
        const suggestions = await getWordSuggestions(doc.id, prefix, 3);
        if (suggestions && suggestions.length > 0) {
          // Take the highest frequency suggestion
          const bestSuggestion = suggestions[0].word;

          // Verify it matches the prefix case-insensitively, and has extra characters to suggest
          if (bestSuggestion.toLowerCase().startsWith(prefix.toLowerCase()) && bestSuggestion.length > prefix.length) {
            const suffix = bestSuggestion.substring(prefix.length);

            // Get coordinates of the caret
            const coord = getCaretCoordinates(editorRef.current!, caretPos);
            if (coord) {
              setActiveSuggestion({
                prefix,
                word: bestSuggestion,
                suffix,
                top: coord.top,
                left: coord.left
              });
              return;
            }
          }
        }
        setActiveSuggestion(null);
      } catch (err) {
        console.error("Autocomplete error:", err);
        setActiveSuggestion(null);
      }
    }, 150); // 150ms debounce
  };

  const acceptSuggestion = () => {
    if (!activeSuggestion || !editorRef.current) return;

    editorRef.current.focus();
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      range.deleteContents();

      const textNode = document.createTextNode(activeSuggestion.suffix);
      range.insertNode(textNode);

      // Move cursor to end of inserted suffix
      range.setStartAfter(textNode);
      range.setEndAfter(textNode);
      selection.removeAllRanges();
      selection.addRange(range);

      // Clear suggestion
      setActiveSuggestion(null);

      // Trigger editor inputs to register changes in CRDT and push via WebSocket
      handleInput();
    }
  };

  const handleUndo = () => {
    if (!editorRef.current || userRole === "viewer") return;
    if (undoStackRef.current.length <= 1) return;
    const current = undoStackRef.current.pop()!;
    redoStackRef.current.push(current);
    const previous = undoStackRef.current[undoStackRef.current.length - 1];
    editorRef.current.innerHTML = previous;
    setCaretPosition(editorRef.current, editorRef.current.innerText.length);
    handleInput(true);
  };

  const handleRedo = () => {
    if (!editorRef.current || userRole === "viewer") return;
    if (redoStackRef.current.length === 0) return;
    const next = redoStackRef.current.pop()!;
    undoStackRef.current.push(next);
    editorRef.current.innerHTML = next;
    setCaretPosition(editorRef.current, editorRef.current.innerText.length);
    handleInput(true);
  };

  useEffect(() => {
    if (!selectedImage) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (imageToolbarRef.current?.contains(target)) return;
      if (target.closest('figure[data-crdt-block="image"]')) return;
      setSelectedImage(null);
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [selectedImage]);

  const exitBlockToParagraph = useCallback((blockEl: HTMLElement, removeIfEmpty = false) => {
    if (!editorRef.current) return;
    const p = document.createElement("p");
    p.innerHTML = "<br>";
    if (removeIfEmpty) {
      blockEl.replaceWith(p);
    } else {
      blockEl.insertAdjacentElement("afterend", p);
    }
    editorRef.current.focus();
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.setStart(p, 0);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    handleInput();
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((k === "z" && e.shiftKey) || k === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
    }

    if (e.key === "Tab" && activeSuggestion) {
      e.preventDefault();
      acceptSuggestion();
      return;
    }

    if (e.key === "Escape") {
      setActiveSuggestion(null);
      setSlashMenu(null);
      setFloatingToolbar(null);
      setSelectedImage(null);
      return;
    }

    if (selectedImage) {
      if (e.key === "Enter") {
        e.preventDefault();
        const figures = editorRef.current?.querySelectorAll('figure[data-crdt-block="image"]');
        const fig = figures?.[selectedImage.index] as HTMLElement | undefined;
        setSelectedImage(null);
        if (fig) {
          exitBlockToParagraph(fig);
        }
        return;
      }
      if (e.key.length === 1 || e.key === "Backspace" || e.key === "Delete") {
        setSelectedImage(null);
      }
    }

    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && editorRef.current) {
      const anchorNode = selection.anchorNode;
      const anchorEl = anchorNode?.nodeType === Node.ELEMENT_NODE
        ? (anchorNode as HTMLElement)
        : anchorNode?.parentElement;

      // 1. Checklist Enter handling: continue checklist on non-empty item, exit to <p> on empty item or Shift+Enter
      const checklistEl = anchorEl?.closest(".crdt-checklist") as HTMLElement | null;
      if (checklistEl && e.key === "Enter") {
        e.preventDefault();
        const spanEl = checklistEl.querySelector("span");
        const itemText = (spanEl?.textContent || checklistEl.textContent || "").replace(/\u200B/g, "").trim();
        if (e.shiftKey || itemText === "") {
          exitBlockToParagraph(checklistEl, itemText === "");
        } else {
          const nextItem = document.createElement("div");
          nextItem.className = "crdt-checklist";
          nextItem.innerHTML = '<label><input type="checkbox" /> <span><br></span></label>';
          checklistEl.insertAdjacentElement("afterend", nextItem);
          const nextSpan = nextItem.querySelector("span");
          if (nextSpan) {
            const range = document.createRange();
            range.setStart(nextSpan, 0);
            range.collapse(true);
            selection.removeAllRanges();
            selection.addRange(range);
          }
          handleInput();
        }
        return;
      }

      // 2. Code block (<pre>) exit handling: Cmd/Ctrl/Shift+Enter, Enter on empty trailing line, or ArrowDown at end
      const preEl = anchorEl?.closest("pre") as HTMLElement | null;
      if (preEl) {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey || e.shiftKey)) {
          e.preventDefault();
          exitBlockToParagraph(preEl);
          return;
        }
        if (e.key === "Enter") {
          const range = selection.getRangeAt(0);
          const postRange = range.cloneRange();
          postRange.selectNodeContents(preEl);
          postRange.setStart(range.endContainer, range.endOffset);
          const afterText = postRange.toString();
          const preText = preEl.textContent || "";
          if (afterText === "" && preText.endsWith("\n")) {
            e.preventDefault();
            preEl.textContent = preText.slice(0, -1);
            exitBlockToParagraph(preEl);
            return;
          }
        }
        if (e.key === "ArrowDown" && !preEl.nextElementSibling) {
          const range = selection.getRangeAt(0);
          const postRange = range.cloneRange();
          postRange.selectNodeContents(preEl);
          postRange.setStart(range.endContainer, range.endOffset);
          if (!postRange.toString().includes("\n")) {
            e.preventDefault();
            exitBlockToParagraph(preEl);
            return;
          }
        }
      }
    }
  };

  const applySlashCommand = (command: string, value: string = "") => {
    if (!editorRef.current) return;
    // Remove the trailing "/" before applying block/format command
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      if (range.startContainer.nodeType === Node.TEXT_NODE && range.startOffset > 0) {
        const textNode = range.startContainer as Text;
        const text = textNode.textContent || "";
        if (text[range.startOffset - 1] === "/") {
          textNode.deleteData(range.startOffset - 1, 1);
          range.setStart(textNode, range.startOffset);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
    }
    setSlashMenu(null);
    applyFormat(command, value);
  };

  const insertImageBlockAtCaret = (htmlBlock: string) => {
    if (!editorRef.current) return;
    const editor = editorRef.current;
    editor.focus();

    const temp = document.createElement("div");
    temp.innerHTML = htmlBlock;
    const nodes = Array.from(temp.childNodes);
    if (nodes.length === 0) return;
    const insertedLastNode = nodes[nodes.length - 1];

    const isBlockInsert =
      insertedLastNode instanceof HTMLElement &&
      (insertedLastNode.tagName === "FIGURE" ||
        insertedLastNode.tagName === "HR" ||
        insertedLastNode.tagName === "TABLE" ||
        insertedLastNode.tagName === "PRE" ||
        insertedLastNode.tagName === "BLOCKQUOTE" ||
        insertedLastNode.classList.contains("crdt-checklist"));

    const selection = window.getSelection();
    if (isBlockInsert && selection && selection.rangeCount > 0 && editor.contains(selection.anchorNode)) {
      let topBlock: Node | null = selection.anchorNode;
      while (topBlock && topBlock.parentNode !== editor) {
        topBlock = topBlock.parentNode;
      }
      if (topBlock && topBlock.parentNode === editor) {
        let anchor: Node = topBlock;
        for (const n of nodes) {
          if (anchor instanceof Element) {
            anchor.insertAdjacentElement("afterend", n as Element);
          } else {
            editor.insertBefore(n, anchor.nextSibling);
          }
          anchor = n;
        }
      } else {
        for (const n of nodes) editor.appendChild(n);
      }
    } else if (selection && selection.rangeCount > 0 && editor.contains(selection.anchorNode)) {
      const range = selection.getRangeAt(0);
      range.deleteContents();
      const frag = document.createDocumentFragment();
      for (const n of nodes) frag.appendChild(n);
      range.insertNode(frag);
    } else {
      for (const n of nodes) editor.appendChild(n);
    }

    const isNonEditableBlock =
      insertedLastNode instanceof HTMLElement &&
      (insertedLastNode.tagName === "FIGURE" ||
        insertedLastNode.tagName === "HR" ||
        insertedLastNode.tagName === "TABLE" ||
        insertedLastNode.tagName === "PRE" ||
        insertedLastNode.getAttribute("contenteditable") === "false");

    if (isNonEditableBlock && insertedLastNode instanceof HTMLElement) {
      const nextEl = insertedLastNode.nextElementSibling;
      const targetParagraph =
        nextEl && nextEl.tagName === "P" ? (nextEl as HTMLElement) : document.createElement("p");
      if (!nextEl || nextEl.tagName !== "P") {
        targetParagraph.innerHTML = "<br>";
        insertedLastNode.insertAdjacentElement("afterend", targetParagraph);
      }
      const placeCaret = () => {
        if (!editorRef.current || !targetParagraph.isConnected) return;
        editorRef.current.focus();
        const sel = window.getSelection();
        if (!sel) return;
        const afterRange = document.createRange();
        afterRange.setStart(targetParagraph, 0);
        afterRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(afterRange);
      };
      placeCaret();
      requestAnimationFrame(placeCaret);
    } else if (selection) {
      const afterRange = document.createRange();
      afterRange.setStartAfter(insertedLastNode);
      afterRange.collapse(true);
      selection.removeAllRanges();
      selection.addRange(afterRange);
    }
    handleInput();
  };

  const handleImageFiles = async (files: FileList | File[]) => {
    if (userRole === "viewer") return;
    const file = files[0];
    if (!file) return;

    const allowed = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);
    if (!allowed.has(file.type)) {
      setImageError("Only PNG, JPG, and WebP images are supported.");
      window.setTimeout(() => setImageError(""), 4000);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setImageError("Image must be 5MB or smaller.");
      window.setTimeout(() => setImageError(""), 4000);
      return;
    }

    setImageError("");
    setUploadingImage(true);
    try {
      const uploaded = await uploadDocumentImage(doc.id, file);
      signedUrlCacheRef.current.set(uploaded.id, { url: uploaded.url, expiresAt: uploaded.expires_at });
      const blockHtml = serializeImageBlock({
        type: "image",
        id: uploaded.id,
        src: uploaded.url,
        caption: "",
        width: 100,
        align: "center",
      });
      insertImageBlockAtCaret(blockHtml);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to upload image";
      setImageError(msg);
      window.setTimeout(() => setImageError(""), 4000);
    } finally {
      setUploadingImage(false);
    }
  };

  const handleEditorDrop = (e: React.DragEvent<HTMLDivElement>) => {
    setIsDraggingImage(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      if (file.type.startsWith("image/")) {
        e.preventDefault();
        void handleImageFiles([file]);
      }
    }
  };

  const handleEditorPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith("image/")) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          void handleImageFiles([file]);
          return;
        }
      }
    }
  };

  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (userRole === "viewer" || !editorRef.current || !docCardRef.current) return;
    const target = e.target as HTMLElement;
    const figure = target.closest('figure[data-crdt-block="image"]') as HTMLElement | null;
    if (!figure) {
      setSelectedImage(null);
      // If user clicked the empty space in editorRef below a non-editable block, ensure a writable <p> exists and focus it
      if (target === editorRef.current) {
        const lastEl = editorRef.current.lastElementChild;
        if (
          lastEl &&
          (lastEl.tagName === "FIGURE" ||
            lastEl.tagName === "PRE" ||
            lastEl.tagName === "TABLE" ||
            lastEl.tagName === "HR")
        ) {
          exitBlockToParagraph(lastEl as HTMLElement);
        }
      }
      return;
    }

    const figures = Array.from(editorRef.current.querySelectorAll('figure[data-crdt-block="image"]'));
    const index = figures.indexOf(figure);
    if (index === -1) return;

    const figRect = figure.getBoundingClientRect();
    const cardRect = docCardRef.current.getBoundingClientRect();
    setSelectedImage({
      index,
      src: figure.getAttribute("data-src") || "",
      caption: figure.getAttribute("data-caption") || "",
      width: parseInt(figure.getAttribute("data-width") || "100", 10) || 100,
      align: (figure.getAttribute("data-align") as "left" | "center" | "right") || "center",
      top: Math.max(12, figRect.top - cardRect.top - 56),
    });
  };

  const updateSelectedImage = (patch: Partial<{ caption: string; width: number; align: "left" | "center" | "right" }>) => {
    if (!selectedImage || !editorRef.current) return;
    const figures = Array.from(editorRef.current.querySelectorAll('figure[data-crdt-block="image"]'));
    const figure = figures[selectedImage.index] as HTMLElement | undefined;
    if (!figure) return;

    const next = { ...selectedImage, ...patch };
    setSelectedImage(next);

    figure.setAttribute("data-caption", next.caption);
    figure.setAttribute("data-width", String(next.width));
    figure.setAttribute("data-align", next.align);
    figure.style.width = `${next.width}%`;
    figure.className = `crdt-image-block crdt-align-${next.align}`;

    const imgEl = figure.querySelector("img");
    if (imgEl) imgEl.alt = next.caption || "Document image";
    const capEl = figure.querySelector("figcaption");
    if (capEl) capEl.textContent = next.caption;

    handleInput();
  };

  const removeSelectedImage = () => {
    if (!selectedImage || !editorRef.current) return;
    const figures = Array.from(editorRef.current.querySelectorAll('figure[data-crdt-block="image"]'));
    const figure = figures[selectedImage.index];
    if (figure) {
      figure.remove();
      setSelectedImage(null);
      handleInput();
    }
  };

  // Handle local text editing - optimized for 60fps native typing speed
  const handleInput = (skipHistory = false) => {
    if (!editorRef.current) return;

    // Instantly clear ghost suggestion when typing
    setActiveSuggestion(null);

    setSaveStatus(prev => (prev === "saving" ? prev : "saving"));

    // Extract HTML content from contenteditable DOM to preserve rich text and block formatting (h1, h2, h3, lists)
    const rawText = getCanonicalEditorHTML(editorRef.current);
    const newText = rawText.replace(/\r\n/g, "\n").replace(/&nbsp;/gi, "\u00A0");
    const oldText = crdtRef.current.toText();

    if (newText === oldText) {
      setSaveStatus("saved");
      return;
    }

    if (!skipHistory) {
      const stack = undoStackRef.current;
      if (stack.length === 0 || stack[stack.length - 1] !== rawText) {
        stack.push(rawText);
        if (stack.length > 100) stack.shift();
        redoStackRef.current = [];
      }
    }

    // Generate local operations via fast character diffing
    const ops = diffAndGenerateOps(
      crdtRef.current,
      oldText,
      newText,
      userIDRef.current,
      () => {
        clockRef.current++;
        return clockRef.current;
      },
      siteIDRef.current
    );

    // Apply locally, persist per-op to outbox, and transmit over WS if connected
    addOpsToOutbox(ops);
    ops.forEach(op => {
      localOpIDsRef.current.add(op.id);
      crdtRef.current.apply(op);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          type: "op",
          doc_id: doc.id,
          payload: op
        }));
      }
    });

    // Throttled history ops flush (flushes accumulated ops to React state every 300ms live)
    const userEmail = getEmail() || "you@company.com";
    const newHistoryEntries: HistoryOp[] = ops.map(op => ({
      opType: op.op_type,
      char: op.char,
      position: 0,
      userID: userIDRef.current,
      userName: userEmail.split("@")[0],
      createdAt: new Date().toISOString()
    }));
    if (newHistoryEntries.length > 0) {
      pendingHistoryOpsRef.current.push(...newHistoryEntries);
      if (historyTimerRef.current === null) {
        historyTimerRef.current = window.setTimeout(() => {
          historyTimerRef.current = null;
          if (pendingHistoryOpsRef.current.length > 0) {
            const batch = [...pendingHistoryOpsRef.current];
            pendingHistoryOpsRef.current = [];
            setHistoryOps(prev => [...prev, ...batch]);
          }
        }, 300);
      }
    }

    // Debounce parent document content update (500ms)
    if (updateContentTimerRef.current !== null) {
      window.clearTimeout(updateContentTimerRef.current);
    }
    updateContentTimerRef.current = window.setTimeout(() => {
      onUpdateContent(doc.id, newText);
    }, 500);

    // Debounce Table of Contents outline update (300ms)
    if (outlineTimerRef.current !== null) {
      window.clearTimeout(outlineTimerRef.current);
    }
    outlineTimerRef.current = window.setTimeout(() => {
      updateOutline();
    }, 300);

    // Trigger saved status timer only when all ops have been acknowledged by the server
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      if (outboxRef.current.length === 0) {
        setSaveStatus("saved");
      }
    }, 600);

    // Broadcast updated cursor offset
    handleCaretUpdate();
  };

  // Broadcast local cursor offset (debounced to avoid WS flooding)
  const handleCaretUpdate = () => {
    if (!editorRef.current) return;
    if (document.activeElement !== editorRef.current) return;

    if (cursorTimerRef.current !== null) {
      window.clearTimeout(cursorTimerRef.current);
    }
    cursorTimerRef.current = window.setTimeout(() => {
      if (!editorRef.current) return;
      const caretPos = getCaretPosition(editorRef.current);
      triggerAutocomplete(caretPos);

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          type: "cursor",
          doc_id: doc.id,
          payload: { position: caretPos }
        }));
      }
    }, 100);
  };

  // Tracking text highlighting for comment threads and floating selection toolbar
  const handleMouseUp = () => {
    const selection = window.getSelection();
    if (selection && selection.toString().trim().length > 0 && selection.rangeCount > 0 && docCardRef.current) {
      setSelectedText(selection.toString().trim());
      if (userRole !== "viewer") {
        const rect = selection.getRangeAt(0).getBoundingClientRect();
        const cardRect = docCardRef.current.getBoundingClientRect();
        if (rect.width > 0) {
          setFloatingToolbar({
            top: Math.max(8, rect.top - cardRect.top - 48),
            left: Math.min(Math.max(16, rect.left - cardRect.left + rect.width / 2 - 120), cardRect.width - 260),
          });
        }
      }
    } else {
      setSelectedText("");
      setFloatingToolbar(null);
    }
    handleCaretUpdate();
  };

  // Cmd+K / Ctrl+K opens Command Palette
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, []);

  const insertRichBlock = (html: string, stripLeadingSlash = false) => {
    if (!editorRef.current) return;
    editorRef.current.focus();
    const selection = window.getSelection();
    if (stripLeadingSlash && selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      if (range.startContainer.nodeType === Node.TEXT_NODE && range.startOffset > 0) {
        const textNode = range.startContainer as Text;
        const text = textNode.textContent || "";
        if (text[range.startOffset - 1] === "/") {
          textNode.deleteData(range.startOffset - 1, 1);
          range.setStart(textNode, range.startOffset);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
    }
    setSlashMenu(null);
    insertImageBlockAtCaret(html);
  };

  const insertMentionAtCaret = (email: string) => {
    if (!editorRef.current) return;
    editorRef.current.focus();
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      if (range.startContainer.nodeType === Node.TEXT_NODE) {
        const textNode = range.startContainer as Text;
        const before = (textNode.textContent || "").slice(0, range.startOffset);
        const atIdx = before.lastIndexOf("@");
        if (atIdx !== -1) {
          textNode.deleteData(atIdx, range.startOffset - atIdx);
          range.setStart(textNode, atIdx);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
    }
    const handleName = email.split("@")[0];
    setMentionMenu(null);
    insertImageBlockAtCaret(`<span class="crdt-mention" contenteditable="false">@${handleName}</span>&nbsp;`);
    void selectMention(doc.id, email).catch(() => {});
  };

  const handleEditorKeyUp = (e: React.KeyboardEvent<HTMLDivElement>) => {
    handleMouseUp();
    if (userRole === "viewer" || !editorRef.current) return;

    if (e.key === "/") {
      const caretPos = getCaretPosition(editorRef.current);
      const coords = getCaretCoordinates(editorRef.current, caretPos);
      if (coords) {
        setSlashMenu({ top: coords.top + 88, left: Math.min(coords.left + 48, 420) });
      }
      setMentionMenu(null);
      return;
    }

    if (e.key === "Escape") {
      setSlashMenu(null);
      setMentionMenu(null);
      return;
    }

    if (e.key === " " || e.key === "Enter") {
      setSlashMenu(null);
      setMentionMenu(null);
      return;
    }

    // Detect @mention query before caret
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      const preRange = range.cloneRange();
      preRange.selectNodeContents(editorRef.current);
      preRange.setEnd(range.endContainer, range.endOffset);
      const beforeText = preRange.toString();
      const mentionMatch = beforeText.match(/(?:^|\s)@([a-zA-Z0-9._-]*)$/);

      if (mentionMatch) {
        const q = mentionMatch[1] || "";
        const caretPos = getCaretPosition(editorRef.current);
        const coords = getCaretCoordinates(editorRef.current, caretPos);
        if (mentionTimerRef.current) window.clearTimeout(mentionTimerRef.current);
        mentionTimerRef.current = window.setTimeout(async () => {
          try {
            const suggestions = await suggestMentions(doc.id, q);
            const fallbackCollabs = collaborators.map((c) => c.userName).filter((n) => n.toLowerCase().includes(q.toLowerCase()));
            const merged = Array.from(new Set([...(suggestions || []), ...fallbackCollabs])).slice(0, 6);
            if (coords && merged.length > 0) {
              setMentionMenu({
                top: coords.top + 88,
                left: Math.min(coords.left + 48, 420),
                query: q,
                items: merged,
              });
            } else {
              setMentionMenu(null);
            }
          } catch {
            setMentionMenu(null);
          }
        }, 120);
      } else {
        setMentionMenu(null);
      }
    }
  };

  // Apply rich-text formatting (h1, h2, h3, bold, italic, underline, list)
  const applyFormat = (command: string, value: string = "") => {
    if (!editorRef.current) return;
    editorRef.current.focus();

    if (command === "formatBlock") {
      const tag = value.toLowerCase().replace(/[<>]/g, ""); // "h1", "h2", "h3", "p"
      
      const selection = window.getSelection();
      let range: Range | null = null;
      if (selection && selection.rangeCount > 0) {
        range = selection.getRangeAt(0);
      }

      // 1. Try standard execCommand formatBlock with browser candidate tags
      let success = false;
      const candidates = [tag.toUpperCase(), `<${tag.toUpperCase()}>`, tag, `<${tag}>` ];
      for (const cand of candidates) {
        try {
          success = window.document.execCommand("formatBlock", false, cand);
          if (success) break;
        } catch {
          // Continue to next candidate
        }
      }

      // 2. Direct DOM Element conversion fallback
      if (!success || range) {
        let container: Node | null = range ? range.commonAncestorContainer : null;
        if (container && container.nodeType === Node.TEXT_NODE) {
          container = container.parentNode;
        }
        
        // Find enclosing block element inside editorRef
        let blockParent = container as HTMLElement | null;
        while (
          blockParent &&
          blockParent !== editorRef.current &&
          !["P", "H1", "H2", "H3", "DIV", "LI"].includes(blockParent.tagName)
        ) {
          blockParent = blockParent.parentElement;
        }

        if (blockParent && blockParent !== editorRef.current) {
          // If already the requested tag, toggle back to "p"
          const targetTag = blockParent.tagName.toLowerCase() === tag ? "p" : tag;
          const newEl = document.createElement(targetTag);
          newEl.innerHTML = blockParent.innerHTML;
          blockParent.parentNode?.replaceChild(newEl, blockParent);

          // Restore selection to the new element
          if (selection) {
            const newRange = document.createRange();
            newRange.selectNodeContents(newEl);
            newRange.collapse(false);
            selection.removeAllRanges();
            selection.addRange(newRange);
          }
        } else {
          // Default: wrap editor content into target tag
          const newEl = document.createElement(tag);
          newEl.innerHTML = editorRef.current.innerHTML || "";
          editorRef.current.innerHTML = "";
          editorRef.current.appendChild(newEl);
        }
      }
    } else {
      window.document.execCommand(command, false, value);
    }

    handleInput();
  };

  // Format comment creation/relative time
  const formatCommentDisplayTime = (c: Comment) => {
    if (c.createdAt) {
      const date = new Date(c.createdAt);
      if (!isNaN(date.getTime())) {
        return date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + " at " + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      }
    }
    return c.time && c.time !== "Just now" ? c.time : "Recently";
  };

  // Handle comments (persisted in Postgres + broadcast over WebSocket)
  const mapApiComment = (c: DocumentComment): Comment => ({
    id: c.id,
    author: c.author,
    avatar: c.avatar,
    color: "bg-slate-700",
    text: c.text,
    time: "",
    createdAt: c.createdAt,
    rangeText: c.rangeText || undefined,
    resolved: c.resolved,
    replies: c.replies || [],
  });

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = newCommentText.trim();
    if (!text) return;

    setCommentError("");
    try {
      const created = await createDocumentComment(doc.id, text, selectedText || undefined);
      const mapped = mapApiComment(created);
      setComments((prev) => (prev.some((c) => c.id === mapped.id) ? prev : [mapped, ...prev]));
      setNewCommentText("");
      setSelectedText("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to post comment";
      setCommentError(msg);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    setCommentError("");
    try {
      await deleteDocumentComment(doc.id, commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to delete comment";
      setCommentError(msg);
    }
  };

  const handleClearAllComments = async () => {
    setCommentError("");
    for (const c of comments) {
      try {
        await deleteDocumentComment(doc.id, c.id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to clear comments";
        setCommentError(msg);
        return;
      }
    }
    setComments([]);
  };

  const handleToggleResolveComment = async (commentId: string) => {
    const target = comments.find((c) => c.id === commentId);
    if (!target) return;
    setCommentError("");
    try {
      const updated = await toggleResolveDocumentComment(doc.id, commentId, !target.resolved);
      const mapped = mapApiComment(updated);
      setComments((prev) => prev.map((c) => (c.id === commentId ? mapped : c)));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to update comment";
      setCommentError(msg);
    }
  };

  const handleAddReply = async (commentId: string) => {
    const text = replyText.trim();
    if (!text) return;
    setCommentError("");
    try {
      const updated = await replyToDocumentComment(doc.id, commentId, text);
      const mapped = mapApiComment(updated);
      setComments((prev) => prev.map((c) => (c.id === commentId ? mapped : c)));
      setReplyText("");
      setReplyingToId(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to add reply";
      setCommentError(msg);
    }
  };

  // Smooth scroll helper for Table of Contents anchors
  const scrollToHeading = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  const updateDocStyle = (patch: Partial<DocumentStyle>) => {
    if (userRole === "viewer") return;
    const nextStyle: Required<DocumentStyle> = {
      ...docStyle,
      ...patch,
    };
    setDocStyle(nextStyle);

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: "style_update",
          doc_id: doc.id,
          payload: nextStyle,
        })
      );
    } else {
      void updateDocumentStyle(doc.id, nextStyle).catch((err) =>
        console.error("Failed to persist document style", err)
      );
    }
  };

  const handleUserTextSizeChange = (size: "s" | "m" | "l") => {
    setTextSize(size);
    if (typeof window !== "undefined") {
      localStorage.setItem("docstream_user_text_size", size);
    }
  };

  const easeCurve = [0.22, 1, 0.36, 1] as const;

  const outlineContent = (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 pt-4 pb-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">
          Outline
        </span>
        <button
          type="button"
          onClick={() => {
            setHistoryPreviewText(editorRef.current?.innerText || "");
            setShowHistoryModal(true);
            fetchHistoryLog();
          }}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted hover:text-ink hover:bg-linen transition-colors cursor-pointer"
        >
          <History className="h-3.5 w-3.5" />
          <span>History</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5">
        {headings.length === 0 ? (
          <p className="text-xs text-muted italic px-2 py-3 leading-relaxed">
            Add headings (H1, H2, H3) to build your document outline.
          </p>
        ) : (
          headings.map((h, idx) => (
            <button
              key={`${h.id}-${idx}`}
              type="button"
              onClick={() => {
                scrollToHeading(h.id);
                setMobileOutlineOpen(false);
              }}
              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer hover:bg-linen/80 truncate ${
                h.level === "h1"
                  ? "text-ink font-semibold"
                  : h.level === "h2"
                  ? "text-ink/85 font-medium pl-5"
                  : "text-muted pl-7 text-[11px]"
              }`}
            >
              {h.text}
            </button>
          ))
        )}
      </div>

      <div className="border-t border-border px-3 py-3 mt-auto">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted mb-2">
          Shortcuts
        </p>
        <div className="text-[11px] text-muted space-y-1">
          <div className="flex justify-between">
            <span>Slash menu</span>
            <kbd className="font-mono text-[10px] bg-linen px-1.5 py-0.5 rounded text-ink">/</kbd>
          </div>
          <div className="flex justify-between">
            <span>Bold / Italic</span>
            <kbd className="font-mono text-[10px] bg-linen px-1.5 py-0.5 rounded text-ink">Ctrl+B / I</kbd>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <motion.div
      initial={shouldReduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15, ease: easeCurve }}
      className="flex flex-1 flex-col bg-paper text-ink min-h-screen transition-colors duration-300"
    >
      {/* Slim Top Bar */}
      <header className="flex h-14 w-full items-center justify-between border-b border-[#E2E8F0] bg-[#F4F8FF]/90 backdrop-blur-sm px-3 sm:px-5 transition-colors duration-300 z-20">
        {/* Left: Back, Mobile Outline Toggle, Breadcrumb */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <motion.button
            type="button"
            onClick={onBack}
            whileHover={shouldReduceMotion ? undefined : { y: -1 }}
            whileTap={shouldReduceMotion ? undefined : { scale: 0.98 }}
            aria-label="Back to documents"
            className="inline-flex items-center justify-center p-2 rounded-lg text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
          </motion.button>

          <button
            type="button"
            onClick={() => setMobileOutlineOpen(true)}
            aria-label="Open document outline"
            className="md:hidden inline-flex items-center justify-center p-2 rounded-lg text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer shrink-0"
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <nav aria-label="Breadcrumb" className="hidden sm:flex items-center gap-1.5 text-xs text-muted min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="hover:text-ink transition-colors cursor-pointer shrink-0"
            >
              My documents
            </button>
            <span aria-hidden="true" className="text-border">/</span>
            <span className="font-medium text-ink truncate max-w-[200px]">
              {title || "Untitled document"}
            </span>
          </nav>
        </div>

        {/* Center/Right: Save Status, Avatar Stack, Theme Toggle, Star, Share */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Save Status with check icon morph */}
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-muted select-none px-2">
            {!wsConnected ? (
              <>
                <span className="h-2 w-2 rounded-full bg-amber animate-pulse" />
                <span className="text-amber font-medium flex items-center gap-1">
                  Connecting <ShieldAlert className="h-3 w-3" />
                </span>
              </>
            ) : saveStatus === "saving" ? (
              <>
                <span className="h-2 w-2 rounded-full bg-terracotta animate-pulse" />
                <span>Saving...</span>
              </>
            ) : (
              <AnimatePresence mode="wait">
                <motion.span
                  key="saved-check"
                  initial={shouldReduceMotion ? false : { scale: 0.7, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.7, opacity: 0 }}
                  transition={{ duration: 0.2, ease: easeCurve }}
                  className="inline-flex items-center gap-1.5 text-[#4FA39A] font-medium"
                >
                  <Check className="h-3.5 w-3.5 text-[#4FA39A]" strokeWidth={2.5} />
                  <span>Saved just now</span>
                </motion.span>
              </AnimatePresence>
            )}
          </div>

          {/* Live Collaborator Avatar Stack */}
          <div className="flex items-center -space-x-2" aria-label="Active collaborators">
            <AnimatePresence initial={false}>
              {collaborators.slice(0, 4).map((c) => {
                const bg = getCursorColor(c.userID);
                const { displayName, initials } = formatUserDisplay(c.userName, c.userID);
                return (
                  <motion.div
                    key={c.userID}
                    initial={shouldReduceMotion ? false : { opacity: 0, x: 10, scale: 0.85 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.8 }}
                    transition={{ duration: 0.2, ease: easeCurve }}
                    title={displayName}
                    className="h-7 w-7 rounded-full text-white font-semibold text-[10px] flex items-center justify-center ring-2 ring-canvas select-none shadow-xs"
                    style={{ backgroundColor: bg }}
                  >
                    {initials}
                  </motion.div>
                );
              })}
            </AnimatePresence>
            {collaborators.length > 4 && (
              <div className="h-7 w-7 rounded-full bg-linen text-ink font-semibold text-[10px] flex items-center justify-center ring-2 ring-canvas select-none">
                +{collaborators.length - 4}
              </div>
            )}
          </div>

          {/* Favorite Toggle */}
          <motion.button
            type="button"
            onClick={(e) => onToggleFavorite(doc.id, e)}
            whileHover={shouldReduceMotion ? undefined : { y: -1 }}
            whileTap={shouldReduceMotion ? undefined : { scale: 0.98 }}
            aria-label={doc.isFavorite ? "Remove from favorites" : "Add to favorites"}
            className={`p-2 rounded-lg border transition-colors cursor-pointer ${
              doc.isFavorite
                ? "text-terracotta bg-linen border-terracotta/30"
                : "text-muted border-transparent hover:bg-linen hover:text-ink"
            }`}
          >
            <Star className={`h-4 w-4 ${doc.isFavorite ? "fill-current" : ""}`} />
          </motion.button>

          {/* Primary Share Button */}
          <motion.button
            type="button"
            onClick={() => setShowShareModal(true)}
            whileHover={shouldReduceMotion ? undefined : { y: -1 }}
            whileTap={shouldReduceMotion ? undefined : { scale: 0.98 }}
            className="inline-flex items-center gap-1.5 rounded-full bg-terracotta hover:bg-terracotta-hover text-white px-4 py-1.5 text-xs font-semibold shadow-xs transition-colors cursor-pointer"
          >
            {doc.isShared ? <Globe className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            <span>Share</span>
          </motion.button>
        </div>
      </header>

      {/* Formatting Toolbar Row */}
      <div
        className={`flex items-center justify-between border-b border-[#E2E8F0] bg-[#F8FAFC]/95 px-3 sm:px-6 py-1.5 transition-colors duration-300 z-10 ${
          userRole === "viewer" ? "pointer-events-none opacity-60" : ""
        }`}
      >
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="p-1.5 rounded-md text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleRedo}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="p-1.5 rounded-md text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <div className="h-4 w-px bg-border mx-1.5" />

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormat("formatBlock", "p")}
            className="px-2 py-1 rounded-md text-xs font-medium text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            Normal
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormat("formatBlock", "h1")}
            title="Heading 1"
            aria-label="Heading 1"
            className="p-1.5 rounded-md text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <Heading1 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormat("formatBlock", "h2")}
            title="Heading 2"
            aria-label="Heading 2"
            className="p-1.5 rounded-md text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <Heading2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormat("formatBlock", "h3")}
            title="Heading 3"
            className="px-1.5 py-1 rounded-md text-xs font-semibold text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            H3
          </button>

          <div className="h-4 w-px bg-border mx-1.5" />

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormat("bold")}
            title="Bold"
            aria-label="Bold"
            className="p-1.5 rounded-md text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormat("italic")}
            title="Italic"
            aria-label="Italic"
            className="p-1.5 rounded-md text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormat("underline")}
            title="Underline"
            aria-label="Underline"
            className="p-1.5 rounded-md text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <Underline className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormat("insertUnorderedList")}
            title="Bulleted List"
            aria-label="Bulleted List"
            className="p-1.5 rounded-md text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <List className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormat("formatBlock", "pre")}
            title="Code Block"
            aria-label="Code Block"
            className="p-1.5 rounded-md text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <Code className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => imageInputRef.current?.click()}
            title="Insert Image (max 5MB)"
            aria-label="Insert Image"
            className="p-1.5 rounded-md text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <ImageIcon className="h-3.5 w-3.5" />
          </button>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                void handleImageFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
        </div>

        <div className="flex items-center gap-1.5 shrink-0 pointer-events-auto relative">
          {/* Templates Dropdown */}
          {userRole !== "viewer" && (
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowTemplatesMenu((p) => !p);
                  setShowExportMenu(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
              >
                <LayoutTemplate className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Templates</span>
              </button>
              {showTemplatesMenu && (
                <div className="absolute right-0 mt-1.5 w-64 rounded-xl border border-border bg-canvas shadow-xl p-1.5 z-40">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
                    Category Templates
                  </div>
                  {DOC_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        setShowTemplatesMenu(false);
                        insertRichBlock(tpl.html, false);
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-paper transition-colors cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-ink">{tpl.label}</div>
                      <div className="text-[10px] text-muted">{tpl.description}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Export Dropdown (Markdown & PDF) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowExportMenu((p) => !p);
                setShowTemplatesMenu(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Export</span>
            </button>
            {showExportMenu && (
              <div className="absolute right-0 mt-1.5 w-48 rounded-xl border border-border bg-canvas shadow-xl p-1.5 z-40">
                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    exportDocumentAsMarkdown(title, editorRef.current?.innerHTML || "");
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg text-xs text-ink hover:bg-paper transition-colors cursor-pointer"
                >
                  Export Markdown (.md)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    exportDocumentAsPDF();
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg text-xs text-ink hover:bg-paper transition-colors cursor-pointer"
                >
                  Export PDF (Print)
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowCommandPalette(true)}
            title="Command Palette (Ctrl+K)"
            className="hidden md:inline-flex items-center gap-1 rounded-md border border-border bg-paper px-2 py-0.5 text-[10px] font-mono text-muted hover:text-ink cursor-pointer"
          >
            ⌘K
          </button>

          <button
            type="button"
            onClick={() => {
              setShowStyleDrawer((prev) => !prev);
              setShowCommentsDrawer(false);
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
              showStyleDrawer ? "bg-linen text-terracotta" : "text-muted hover:bg-linen hover:text-ink"
            }`}
          >
            <Palette className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Style</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setHistoryPreviewText(editorRef.current?.innerText || "");
              setShowHistoryModal(true);
              fetchHistoryLog();
            }}
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <History className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">History</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCommentsDrawer((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
              showCommentsDrawer
                ? "bg-linen text-terracotta"
                : "text-muted hover:bg-linen hover:text-ink"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Comments</span>
            {comments.length > 0 && (
              <span className="rounded-full bg-terracotta/15 text-terracotta px-1.5 py-0.2 text-[10px] font-semibold">
                {comments.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Main Workspace */}
      <div className="flex flex-1 flex-row overflow-hidden relative">
        {/* Desktop Left Outline Sidebar */}
        {!isFocusMode && (
          <aside className="hidden md:flex w-56 flex-col border-r border-[#E2E8F0] bg-[#F8FAFC] transition-colors duration-300 shrink-0">
            {outlineContent}
          </aside>
        )}

        {/* Mobile Outline Drawer */}
        <AnimatePresence>
          {mobileOutlineOpen && (
            <motion.div
              initial={shouldReduceMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 z-40 bg-ink/40 backdrop-blur-xs md:hidden"
              onClick={() => setMobileOutlineOpen(false)}
            >
              <motion.aside
                initial={shouldReduceMotion ? false : { x: "-100%" }}
                animate={{ x: 0 }}
                exit={{ x: "-100%" }}
                transition={{ duration: 0.25, ease: easeCurve }}
                onClick={(e) => e.stopPropagation()}
                className="w-64 h-full bg-canvas border-r border-border shadow-xl flex flex-col"
              >
                <div className="flex items-center justify-between px-3 py-3 border-b border-border">
                  <span className="text-xs font-semibold text-ink">Document Outline</span>
                  <button
                    type="button"
                    onClick={() => setMobileOutlineOpen(false)}
                    aria-label="Close outline"
                    className="p-1 rounded-md text-muted hover:bg-linen hover:text-ink cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto">{outlineContent}</div>
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Center Soft Sky-Slate Canvas + White Document Card (~720px) */}
        <main className="flex-1 overflow-y-auto bg-[#F1F5FB] px-4 sm:px-8 py-8 sm:py-12 flex flex-col items-center">
          <div
            ref={docCardRef}
            data-theme={docStyle.theme}
            data-font={docStyle.font}
            style={{
              maxWidth:
                docStyle.width === "narrow"
                  ? "600px"
                  : docStyle.width === "wide"
                  ? "880px"
                  : "720px",
              fontSize: textSize === "s" ? "14px" : textSize === "l" ? "18px" : "16px",
              transform: zoom !== 100 ? `scale(${zoom / 100})` : undefined,
              transformOrigin: "top center",
            }}
            className="doc-surface print-doc-card w-full border rounded-2xl shadow-[0_8px_30px_rgba(37,37,34,0.06)] px-6 sm:px-14 py-10 sm:py-14 min-h-[74vh] flex flex-col relative"
          >
            {/* Loading Skeleton Shimmer */}
            {!fullDoc && !doc.content && (
              <div className="space-y-4 mb-8" aria-hidden="true">
                <div className="h-3 w-40 rounded skeleton-shimmer" />
                <div className="h-9 w-3/4 rounded-lg skeleton-shimmer" />
                <div className="h-4 w-full rounded skeleton-shimmer mt-6" />
                <div className="h-4 w-5/6 rounded skeleton-shimmer" />
                <div className="h-4 w-2/3 rounded skeleton-shimmer" />
              </div>
            )}

            {/* Small Uppercase Tag + Large Serif Doc Title */}
            <div className="mb-8">
              <div className="doc-tag-accent text-[11px] font-mono uppercase tracking-[0.14em] font-medium mb-2.5 select-none">
                {(doc.category || "WORKSPACE").toUpperCase()} · {readTime} MIN READ
              </div>
              <input
                type="text"
                value={title}
                disabled={userRole === "viewer"}
                onChange={(e) => {
                  const nextTitle = e.target.value;
                  setTitle(nextTitle);
                  setFullDoc((prev) => (prev ? { ...prev, title: nextTitle } : prev));
                  onUpdateTitle(doc.id, nextTitle);
                }}
                aria-label="Document title"
                placeholder="Untitled document"
                className="doc-title-input w-full font-serif-display text-3xl sm:text-[2.5rem] leading-[1.15] bg-transparent border-0 focus:outline-hidden placeholder:opacity-45"
              />
            </div>

            {/* Floating Selection Toolbar */}
            <AnimatePresence>
              {floatingToolbar && userRole !== "viewer" && (
                <motion.div
                  initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.92, y: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.92 }}
                  transition={{ duration: 0.16, ease: easeCurve }}
                  style={{ top: floatingToolbar.top, left: floatingToolbar.left }}
                  className="absolute z-30 flex items-center gap-0.5 rounded-xl border border-border bg-canvas shadow-lg px-1.5 py-1"
                >
                  {[
                    { label: "B", title: "Bold", cmd: "bold", val: "", cls: "font-bold" },
                    { label: "I", title: "Italic", cmd: "italic", val: "", cls: "italic" },
                    { label: "U", title: "Underline", cmd: "underline", val: "", cls: "underline" },
                    { label: "H1", title: "Heading 1", cmd: "formatBlock", val: "h1", cls: "font-semibold" },
                    { label: "H2", title: "Heading 2", cmd: "formatBlock", val: "h2", cls: "font-semibold" },
                  ].map((item, idx) => (
                    <motion.button
                      key={item.title}
                      type="button"
                      initial={shouldReduceMotion ? false : { opacity: 0, y: 2 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: shouldReduceMotion ? 0 : idx * 0.02, duration: 0.14 }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        applyFormat(item.cmd, item.val);
                        setFloatingToolbar(null);
                      }}
                      title={item.title}
                      className={`px-2 py-1 rounded-lg text-xs text-ink hover:bg-linen transition-colors cursor-pointer ${item.cls}`}
                    >
                      {item.label}
                    </motion.button>
                  ))}
                  <div className="h-3.5 w-px bg-border mx-0.5" />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setShowCommentsDrawer(true);
                      setFloatingToolbar(null);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-terracotta hover:bg-linen transition-colors cursor-pointer"
                  >
                    <MessageSquare className="h-3 w-3" />
                    <span>Comment</span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Slash Command Menu */}
            <AnimatePresence>
              {slashMenu && userRole !== "viewer" && (
                <motion.div
                  initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.94, y: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.94 }}
                  transition={{ duration: 0.16, ease: easeCurve }}
                  style={{ top: slashMenu.top, left: slashMenu.left }}
                  className="absolute z-30 w-52 rounded-xl border border-border bg-canvas shadow-xl p-1.5"
                >
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
                    Insert block
                  </div>
                  {[
                    { label: "Heading 1", cmd: "formatBlock", val: "h1", tag: "H1" },
                    { label: "Heading 2", cmd: "formatBlock", val: "h2", tag: "H2" },
                    { label: "Heading 3", cmd: "formatBlock", val: "h3", tag: "H3" },
                    { label: "Bulleted list", cmd: "insertUnorderedList", val: "", tag: "•" },
                    { label: "Checklist", cmd: "__checklist__", val: "", tag: "☑" },
                    { label: "Table (3×3)", cmd: "__table__", val: "", tag: "⊞" },
                    { label: "Code block", cmd: "formatBlock", val: "pre", tag: "</>" },
                    { label: "Quote", cmd: "__quote__", val: "", tag: "❝" },
                    { label: "Divider", cmd: "__divider__", val: "", tag: "—" },
                    { label: "Image", cmd: "__image__", val: "", tag: "IMG" },
                  ].map((item, idx) => (
                    <motion.button
                      key={item.label}
                      type="button"
                      initial={shouldReduceMotion ? false : { opacity: 0, x: -4 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: shouldReduceMotion ? 0 : idx * 0.02, duration: 0.14 }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        if (item.cmd === "__image__") {
                          setSlashMenu(null);
                          imageInputRef.current?.click();
                          return;
                        }
                        if (item.cmd === "__checklist__") {
                          insertRichBlock('<div class="crdt-checklist"><label><input type="checkbox" /> <span>To-do item</span></label></div>', true);
                          return;
                        }
                        if (item.cmd === "__table__") {
                          insertRichBlock('<table><thead><tr><th>Column 1</th><th>Column 2</th><th>Column 3</th></tr></thead><tbody><tr><td>Item 1</td><td>Details</td><td>Status</td></tr><tr><td>Item 2</td><td>Details</td><td>Status</td></tr></tbody></table>', true);
                          return;
                        }
                        if (item.cmd === "__quote__") {
                          insertRichBlock('<blockquote>Write a quote or callout here...</blockquote>', true);
                          return;
                        }
                        if (item.cmd === "__divider__") {
                          insertRichBlock('<hr />', true);
                          return;
                        }
                        applySlashCommand(item.cmd, item.val);
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-ink hover:bg-linen transition-colors cursor-pointer"
                    >
                      <span>{item.label}</span>
                      <span className="font-mono text-[10px] text-muted">{item.tag}</span>
                    </motion.button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>

            {/* @Mentions Popover (Trie-backed) */}
            <AnimatePresence>
              {mentionMenu && userRole !== "viewer" && (
                <motion.div
                  initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.94, y: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.94 }}
                  transition={{ duration: 0.14, ease: easeCurve }}
                  style={{ top: mentionMenu.top, left: mentionMenu.left }}
                  className="absolute z-30 w-56 rounded-xl border border-border bg-canvas shadow-xl p-1.5"
                >
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted flex items-center gap-1">
                    <AtSign className="h-3 w-3" /> Mention collaborator
                  </div>
                  {mentionMenu.items.map((email) => (
                    <button
                      key={email}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insertMentionAtCaret(email)}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-ink hover:bg-linen transition-colors cursor-pointer truncate"
                    >
                      {email}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Upload Status / Error Banner */}
            {(uploadingImage || imageError) && (
              <div
                className={`mb-4 rounded-xl px-3.5 py-2 text-xs font-medium border ${
                  imageError
                    ? "bg-danger/10 border-danger/25 text-danger"
                    : "bg-paper border-border text-muted"
                }`}
              >
                {imageError || "Uploading image to CloudWeave..."}
              </div>
            )}

            {/* Floating Image Block Controls (Resize, Align, Caption, Delete) */}
            <AnimatePresence>
              {selectedImage && userRole !== "viewer" && (
                <motion.div
                  ref={imageToolbarRef}
                  initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.96, y: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.16, ease: easeCurve }}
                  style={{ top: selectedImage.top }}
                  className="absolute left-6 right-6 z-30 rounded-xl border border-border bg-canvas shadow-xl p-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  {/* Resize Presets */}
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] font-mono uppercase text-muted mr-1">Width</span>
                    {[25, 50, 75, 100].map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => updateSelectedImage({ width: w })}
                        className={`px-2 py-1 rounded-md text-[11px] font-mono transition-colors cursor-pointer ${
                          selectedImage.width === w
                            ? "bg-terracotta text-white"
                            : "bg-paper text-ink hover:bg-linen"
                        }`}
                      >
                        {w}%
                      </button>
                    ))}
                  </div>

                  {/* Alignment */}
                  <div className="flex items-center gap-1 border-l border-border pl-2">
                    {[
                      { id: "left" as const, icon: AlignLeft, label: "Align left" },
                      { id: "center" as const, icon: AlignCenter, label: "Align center" },
                      { id: "right" as const, icon: AlignRight, label: "Align right" },
                    ].map((a) => {
                      const Icon = a.icon;
                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => updateSelectedImage({ align: a.id })}
                          aria-label={a.label}
                          className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                            selectedImage.align === a.id
                              ? "bg-terracotta text-white"
                              : "text-muted hover:bg-linen hover:text-ink"
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </button>
                      );
                    })}
                  </div>

                  {/* Caption Input */}
                  <input
                    type="text"
                    placeholder="Add caption..."
                    value={selectedImage.caption}
                    onChange={(e) => updateSelectedImage({ caption: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" || e.key === "Enter") {
                        e.preventDefault();
                        const figures = editorRef.current?.querySelectorAll('figure[data-crdt-block="image"]');
                        const fig = figures?.[selectedImage.index] as HTMLElement | undefined;
                        setSelectedImage(null);
                        if (fig) {
                          exitBlockToParagraph(fig);
                        }
                      }
                    }}
                    className="flex-1 min-w-[140px] rounded-lg border border-border bg-paper px-2.5 py-1 text-xs text-ink outline-hidden focus:border-terracotta"
                  />

                  <button
                    type="button"
                    onClick={removeSelectedImage}
                    aria-label="Remove image"
                    className="p-1.5 rounded-md text-muted hover:bg-danger/10 hover:text-danger transition-colors cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Editor Canvas Container */}
            <div
              ref={editorRef}
              contentEditable={userRole !== "viewer"}
              suppressContentEditableWarning
              spellCheck
              dir="ltr"
              onInput={() => handleInput()}
              onMouseUp={handleMouseUp}
              onKeyUp={handleEditorKeyUp}
              onKeyDown={handleKeyDown}
              onClick={handleEditorClick}
              onDragOver={(e) => {
                if (userRole !== "viewer" && e.dataTransfer?.types?.includes("Files")) {
                  e.preventDefault();
                  setIsDraggingImage(true);
                }
              }}
              onDragLeave={() => setIsDraggingImage(false)}
              onDrop={handleEditorDrop}
              onPaste={handleEditorPaste}
              data-placeholder="Start writing your thoughts here, or type '/' for commands..."
              className={`editor-canvas outline-hidden max-w-none text-base flex-1 min-h-[340px] whitespace-pre-wrap break-words rounded-xl transition-colors ${
                isDraggingImage ? "ring-2 ring-terracotta/50 bg-paper/50" : ""
              }`}
            />

            {/* Real-time Collaborative Cursors Overlay (smooth spring movement + 2s inactivity label fade) */}
            {Object.entries(cursorCoords).map(([uid, c]) => {
              const cursorColor = getCursorColor(uid);
              const isLabelVisible = activeCursorLabels[uid] !== false;
              return (
                <motion.div
                  key={uid}
                  className="absolute top-0 left-0 pointer-events-none z-10"
                  initial={false}
                  animate={{
                    x: c.left + 56,
                    y: c.top + 168,
                  }}
                  transition={
                    shouldReduceMotion
                      ? { duration: 0 }
                      : { type: "spring", stiffness: 380, damping: 32, mass: 0.6 }
                  }
                >
                  <div
                    className="w-0.5 h-5 rounded-full"
                    style={{ backgroundColor: cursorColor }}
                  />
                  <motion.div
                    initial={false}
                    animate={{ opacity: isLabelVisible ? 1 : 0 }}
                    transition={{ duration: 0.2 }}
                    className="absolute -top-5 left-0 text-[10px] font-medium px-1.5 py-0.5 rounded-md text-white whitespace-nowrap shadow-xs select-none"
                    style={{ backgroundColor: cursorColor }}
                  >
                    {c.name.split("@")[0]}
                  </motion.div>
                </motion.div>
              );
            })}

            {/* Local Autocomplete Ghost Suggestion */}
            {activeSuggestion && (
              <span
                className="absolute pointer-events-none text-muted/60 text-base leading-relaxed select-none font-normal z-10 whitespace-pre italic"
                style={{
                  top: `${activeSuggestion.top + 168}px`,
                  left: `${activeSuggestion.left + 56}px`,
                }}
              >
                {activeSuggestion.suffix}
                <span className="ml-1.5 inline-flex items-center gap-0.5 px-1.5 py-px rounded bg-linen text-[9px] font-mono font-medium text-muted border border-border select-none uppercase tracking-wide not-italic">
                  Tab
                </span>
              </span>
            )}
          </div>
        </main>

        {/* Collapsible Style Panel (Craft-style per-doc + per-user controls) */}
        <AnimatePresence>
          {showStyleDrawer && (
            <motion.aside
              initial={shouldReduceMotion ? false : { x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { x: 24, opacity: 0 }}
              transition={{ duration: 0.22, ease: easeCurve }}
              className="w-72 border-l border-border bg-canvas p-4 flex flex-col overflow-y-auto shrink-0 z-20 space-y-6"
            >
              <div className="flex items-center justify-between pb-3 border-b border-border">
                <div>
                  <div className="text-xs font-semibold text-ink">Document Style</div>
                  <div className="text-[10px] text-muted">
                    {userRole === "viewer" ? "Read-only (viewer)" : "Synced live to collaborators"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowStyleDrawer(false)}
                  aria-label="Close style panel"
                  className="p-1 rounded-md text-muted hover:bg-linen hover:text-ink cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* 6 Curated Themes (Per-doc) */}
              <div className={userRole === "viewer" ? "pointer-events-none opacity-60" : ""}>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted mb-2.5">
                  Theme
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: "paper" as const, label: "Paper", bg: "#FFFFFF", fg: "#252522" },
                    { id: "midnight" as const, label: "Midnight", bg: "#18171B", fg: "#F2F0EC" },
                    { id: "sepia" as const, label: "Sepia", bg: "#F6EFE2", fg: "#3A2E21" },
                    { id: "sage" as const, label: "Sage", bg: "#F4F6F0", fg: "#2B2F26" },
                    { id: "terracotta" as const, label: "Terracotta", bg: "#FBF4F1", fg: "#2E1D1A" },
                    { id: "mono" as const, label: "Mono", bg: "#F7F7F7", fg: "#1A1A1A" },
                  ].map((t) => {
                    const active = docStyle.theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => updateDocStyle({ theme: t.id })}
                        className={`rounded-xl border p-2 text-center transition-all cursor-pointer ${
                          active
                            ? "border-terracotta ring-2 ring-terracotta/25"
                            : "border-border hover:border-muted"
                        }`}
                        style={{ backgroundColor: t.bg, color: t.fg }}
                      >
                        <div className="text-[11px] font-semibold">{t.label}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 4 Fonts (Per-doc) */}
              <div className={userRole === "viewer" ? "pointer-events-none opacity-60" : ""}>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted mb-2.5">
                  Typography
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: "serif" as const, label: "Serif", sub: "Lora", cls: "font-serif-body" },
                    { id: "sans" as const, label: "Sans", sub: "DM Sans", cls: "font-sans" },
                    { id: "mono" as const, label: "Mono", sub: "JetBrains", cls: "font-mono" },
                    { id: "display" as const, label: "Display", sub: "DM Serif", cls: "font-serif-display" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => updateDocStyle({ font: f.id })}
                      className={`rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                        docStyle.font === f.id
                          ? "border-terracotta bg-paper text-ink"
                          : "border-border bg-canvas text-muted hover:text-ink"
                      }`}
                    >
                      <div className={`text-sm font-medium ${f.cls}`}>{f.label}</div>
                      <div className="text-[10px] text-muted">{f.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Page Width (Per-doc) */}
              <div className={userRole === "viewer" ? "pointer-events-none opacity-60" : ""}>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted mb-2.5">
                  Page Width
                </div>
                <div className="grid grid-cols-3 gap-1.5 bg-paper p-1 rounded-xl border border-border">
                  {(["narrow", "normal", "wide"] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => updateDocStyle({ width: w })}
                      className={`py-1.5 rounded-lg text-[11px] font-medium capitalize transition-colors cursor-pointer ${
                        docStyle.width === w ? "bg-canvas text-ink shadow-xs" : "text-muted hover:text-ink"
                      }`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>

              {/* Per-User Reading Comfort (localStorage only) */}
              <div className="border-t border-border pt-4 space-y-4">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted mb-2">
                    Your Text Size
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 bg-paper p-1 rounded-xl border border-border">
                    {(["s", "m", "l"] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => handleUserTextSizeChange(sz)}
                        className={`py-1.5 rounded-lg text-xs font-semibold uppercase transition-colors cursor-pointer ${
                          textSize === sz ? "bg-canvas text-ink shadow-xs" : "text-muted hover:text-ink"
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>

        {/* Collapsible Comments Drawer */}
        <AnimatePresence>
          {showCommentsDrawer && (
            <motion.aside
              initial={shouldReduceMotion ? false : { x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { x: 24, opacity: 0 }}
              transition={{ duration: 0.22, ease: easeCurve }}
              className="w-80 border-l border-border bg-canvas p-4 flex flex-col overflow-y-auto shrink-0 z-20"
            >
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-border">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-ink">Comments</span>
                  <span className="text-[11px] text-muted">({comments.length})</span>
                </div>
                <div className="flex items-center gap-2">
                  {comments.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearAllComments}
                      className="text-[11px] font-medium text-muted hover:text-danger transition-colors cursor-pointer"
                    >
                      Clear all
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowCommentsDrawer(false)}
                    aria-label="Close comments"
                    className="p-1 rounded-md text-muted hover:bg-linen hover:text-ink cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Active Collaborators */}
              <div className="mb-5">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted flex items-center gap-1">
                    <Users className="h-3 w-3" /> Active now
                  </span>
                  <span className={`h-2 w-2 rounded-full ${wsConnected ? "bg-sage" : "bg-danger"}`} />
                </div>
                {collaborators.length === 0 ? (
                  <p className="text-xs text-muted italic">Only you are viewing this document.</p>
                ) : (
                  <div className="space-y-1.5">
                    {collaborators.map((c) => {
                      const { displayName, initials } = formatUserDisplay(c.userName, c.userID);
                      return (
                        <div key={c.userID} className="flex items-center gap-2 text-xs">
                          <span
                            className="h-5 w-5 rounded-full text-white text-[9px] font-semibold flex items-center justify-center shrink-0"
                            style={{ backgroundColor: getCursorColor(c.userID) }}
                          >
                            {initials}
                          </span>
                          <span className="text-ink font-medium truncate">{displayName}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {(commentError || wsError) && (
                <div className="mb-3 flex items-center justify-between gap-2 rounded-lg bg-danger/10 border border-danger/20 px-3 py-2 text-xs text-danger">
                  <span className="truncate">{commentError || wsError}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setCommentError("");
                      setWsError("");
                    }}
                    aria-label="Dismiss error"
                    className="text-danger/80 hover:text-danger shrink-0 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* New Comment Form */}
              <form onSubmit={handleAddComment} className="mb-4 bg-paper border border-border rounded-xl p-3 space-y-2">
                {selectedText ? (
                  <div className="bg-canvas border-l-2 border-terracotta px-2 py-1 rounded text-[11px] text-muted flex justify-between items-center">
                    <span className="truncate italic">&quot;{selectedText}&quot;</span>
                    <button
                      type="button"
                      onClick={() => setSelectedText("")}
                      aria-label="Clear quoted text"
                      className="text-muted hover:text-ink ml-1 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ) : (
                  <p className="text-[11px] text-muted">
                    Select text in the document to quote it.
                  </p>
                )}
                <textarea
                  placeholder="Write a comment..."
                  value={newCommentText}
                  onChange={(e) => setNewCommentText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      handleAddComment(e);
                    }
                  }}
                  className="w-full bg-canvas border border-border rounded-lg p-2 text-xs text-ink focus:outline-hidden focus:border-terracotta"
                  rows={2}
                />
                <div className="flex justify-between items-center">
                  <span className="text-[10px] text-muted">Ctrl+Enter to post</span>
                  <button
                    type="submit"
                    disabled={!newCommentText.trim()}
                    className="bg-terracotta hover:bg-terracotta-hover disabled:opacity-50 text-white px-3 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors"
                  >
                    Post
                  </button>
                </div>
              </form>

              {/* Open / Resolved Filter Tabs */}
              <div className="flex items-center gap-1 bg-paper p-1 rounded-lg border border-border mb-3">
                {(["open", "resolved"] as const).map((tab) => {
                  const count = comments.filter((c) => (tab === "resolved" ? c.resolved : !c.resolved)).length;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setCommentFilter(tab)}
                      className={`flex-1 py-1 rounded-md text-[11px] font-medium capitalize transition-colors cursor-pointer ${
                        commentFilter === tab ? "bg-canvas text-ink shadow-xs" : "text-muted hover:text-ink"
                      }`}
                    >
                      {tab} ({count})
                    </button>
                  );
                })}
              </div>

              {/* Comment Threads */}
              <div className="space-y-2.5 flex-1 overflow-y-auto">
                {comments.filter((c) => (commentFilter === "resolved" ? c.resolved : !c.resolved)).length === 0 ? (
                  <div className="text-center py-6 px-3 bg-paper rounded-xl border border-dashed border-border">
                    <MessageSquare className="h-4 w-4 mx-auto mb-1.5 text-muted" />
                    <p className="text-xs font-medium text-ink">
                      {commentFilter === "resolved" ? "No resolved comments" : "No open comments"}
                    </p>
                    <p className="text-[11px] text-muted mt-0.5">
                      Start a conversation with your collaborators.
                    </p>
                  </div>
                ) : (
                  comments
                    .filter((c) => (commentFilter === "resolved" ? c.resolved : !c.resolved))
                    .map((c) => (
                      <div
                        key={c.id}
                        className="p-3 bg-paper border border-border rounded-xl group relative space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <div className="h-5 w-5 rounded-full bg-terracotta text-white font-semibold text-[9px] flex items-center justify-center select-none">
                              {c.avatar}
                            </div>
                            <div>
                              <div className="text-xs font-semibold text-ink leading-none">{c.author}</div>
                              <div className="text-[10px] text-muted mt-0.5">{formatCommentDisplayTime(c)}</div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleToggleResolveComment(c.id)}
                              title={c.resolved ? "Reopen thread" : "Resolve thread"}
                              className="text-muted hover:text-sage-text p-1 rounded cursor-pointer transition-colors"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteComment(c.id)}
                              aria-label="Delete comment"
                              className="opacity-0 group-hover:opacity-100 text-muted hover:text-danger transition-opacity p-1 rounded cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        {c.rangeText && (
                          <div className="bg-canvas border-l-2 border-terracotta/70 text-[11px] text-muted px-2 py-1 rounded truncate italic">
                            &quot;{c.rangeText}&quot;
                          </div>
                        )}
                        <p className="text-xs text-ink/90 leading-relaxed whitespace-pre-wrap">{c.text}</p>

                        {/* Replies */}
                        {c.replies && c.replies.length > 0 && (
                          <div className="pl-3 border-l border-border space-y-2 pt-1">
                            {c.replies.map((r) => (
                              <div key={r.id} className="text-[11px]">
                                <span className="font-semibold text-ink">{r.author}: </span>
                                <span className="text-ink/85">{r.text}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {replyingToId === c.id ? (
                          <div className="flex gap-1.5 pt-1">
                            <input
                              type="text"
                              value={replyText}
                              onChange={(e) => setReplyText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  handleAddReply(c.id);
                                }
                              }}
                              placeholder="Write a reply..."
                              className="flex-1 rounded-lg border border-border bg-canvas px-2 py-1 text-[11px] text-ink outline-hidden focus:border-terracotta"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => handleAddReply(c.id)}
                              className="rounded-lg bg-terracotta text-white px-2.5 py-1 text-[10px] font-semibold cursor-pointer"
                            >
                              Reply
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setReplyingToId(c.id);
                              setReplyText("");
                            }}
                            className="inline-flex items-center gap-1 text-[10px] font-medium text-muted hover:text-ink cursor-pointer"
                          >
                            <Reply className="h-3 w-3" />
                            <span>Reply</span>
                          </button>
                        )}
                      </div>
                    ))
                )}
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>

      {/* Word Count + Zoom Footer */}
      <footer className="flex h-9 w-full items-center justify-between border-t border-border bg-canvas/90 px-4 sm:px-6 text-[11px] text-muted select-none transition-colors duration-300">
        <div className="flex items-center gap-3">
          <span>{wordCount} {wordCount === 1 ? "word" : "words"}</span>
          <span aria-hidden="true">·</span>
          <span>{readTime} min read</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(75, z - 10))}
            aria-label="Zoom out"
            className="p-1 rounded hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="font-mono text-[11px] text-ink min-w-[38px] text-center">{zoom}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(150, z + 10))}
            aria-label="Zoom in"
            className="p-1 rounded hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <div className="h-3.5 w-px bg-border mx-1" />
          <button
            type="button"
            onClick={() => setIsFocusMode((prev) => !prev)}
            aria-label={isFocusMode ? "Exit focus mode" : "Enter focus mode"}
            title={isFocusMode ? "Show outline" : "Focus mode"}
            className="p-1 rounded hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            {isFocusMode ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </footer>

      <AnimatePresence>
        {showShareModal && fullDoc && (
          <ShareModal
            document={fullDoc}
            collaborators={collaborators}
            onClose={() => setShowShareModal(false)}
            onUpdateDocument={(updated) => {
              setFullDoc(updated);
              doc.isShared = updated.public_sharing_enabled;
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showHistoryModal && (
          <VersionHistoryModal
            docId={doc.id}
            docTitle={title}
            entries={groupedHistoryOps}
            currentPlainText={historyPreviewText}
            userRole={userRole}
            onClose={() => setShowHistoryModal(false)}
            onReload={fetchHistoryLog}
            onRestoreVersion={(reconstructedContent) => {
              if (!editorRef.current || userRole === "viewer") return;
              editorRef.current.innerHTML = formatCRDTToHTML(reconstructedContent) || "<p></p>";
              handleInput();
              refreshImageURLsInEditor();
              updateOutline();
            }}
          />
        )}
      </AnimatePresence>
      <CommandPalette
        isOpen={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        documents={[{ id: doc.id, title }]}
        onSelectDoc={() => {}}
        onExportMarkdown={() => exportDocumentAsMarkdown(title, editorRef.current?.innerHTML || "")}
        onExportPDF={() => exportDocumentAsPDF()}
        onOpenHistory={() => {
          setHistoryPreviewText(editorRef.current?.innerText || "");
          setShowHistoryModal(true);
          fetchHistoryLog();
        }}
        onOpenShare={() => setShowShareModal(true)}
      />
    </motion.div>
  );
}

// sanitizeHTML sanitizes input HTML using a strict tag and attribute allowlist.
function sanitizeHTML(html: string): string {
  if (typeof window === "undefined") return "";
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");

  const allowedTags = new Set([
    "p", "br", "b", "strong", "i", "em", "u", "s", "strike",
    "h1", "h2", "h3", "h4", "h5", "h6",
    "ul", "ol", "li", "blockquote", "pre", "code", "a", "span", "div",
    "figure", "img", "figcaption", "hr",
    "table", "thead", "tbody", "tr", "th", "td", "input", "label",
  ]);
  const allowedAttrs = new Set([
    "href", "class", "src", "alt", "style", "contenteditable",
    "draggable", "data-crdt-block", "data-image-id", "data-src",
    "data-caption", "data-width", "data-align", "type", "checked",
  ]);

  const allElements = Array.from(doc.body.querySelectorAll("*"));
  for (const el of allElements) {
    const tag = el.tagName.toLowerCase();
    if (!allowedTags.has(tag)) {
      el.remove();
      continue;
    }

    for (let i = el.attributes.length - 1; i >= 0; i--) {
      const attr = el.attributes[i];
      const attrName = attr.name.toLowerCase();
      if (!allowedAttrs.has(attrName)) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (attrName === "href" || attrName === "src") {
        const val = attr.value.trim().toLowerCase();
        const isSafeUrl =
          val.startsWith("http://") ||
          val.startsWith("https://") ||
          (attrName === "href" && val.startsWith("mailto:")) ||
          val.startsWith("/") ||
          (attrName === "href" && val.startsWith("#"));
        if (!isSafeUrl) {
          el.removeAttribute(attr.name);
        }
      }
    }
  }

  return doc.body.innerHTML;
}

// formatCRDTToHTML formats CRDT text content into safe HTML preserving newlines as <br> tags
function formatCRDTToHTML(text: string): string {
  if (!text) return "";
  if (text.includes("<") && text.includes(">")) {
    return sanitizeHTML(text);
  }
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
  return escaped.replace(/\n/g, "<br>");
}

// cleanHistoryText extracts clean user-typed text from activity log entries using DOMParser and strips tag fragments
function cleanHistoryText(text: string): string {
  if (!text) return "";
  
  let cleaned = text;
  if (cleaned.includes("<") && cleaned.includes(">")) {
    if (typeof window !== "undefined") {
      try {
        const doc = new DOMParser().parseFromString(cleaned, "text/html");
        cleaned = doc.body.textContent || doc.body.innerText || "";
      } catch {
        cleaned = cleaned.replace(/<[^>]*>/g, "");
      }
    } else {
      cleaned = cleaned.replace(/<[^>]*>/g, "");
    }
  } else if (cleaned.includes("<") || cleaned.includes(">")) {
    cleaned = cleaned.replace(/<[^>]*>/g, "").replace(/<[^>]*$/g, "");
  }

  // Strip orphan HTML tag endings like "div>", "/div>", "p>", "span>", "font>", "h1>", "h2>", "h3>", "ul>", "li>"
  cleaned = cleaned
    .replace(/\/?(div|p|span|font|h1|h2|h3|ul|li|ol|br|u|b|i|strong|em)>/gi, "")
    .replace(/<[a-zA-Z0-9/]+/gi, "")
    .trim();

  return cleaned;
}
