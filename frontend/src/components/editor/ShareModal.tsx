"use client";

import React, { useState, useEffect } from "react";
import { X, Globe, Lock, Copy, Check, UserPlus, ShieldAlert } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { shareDocument, shareDocumentPublic, getDocumentCollaborators, getUserID, getEmail, Document, Collaborator } from "@/lib/api";

interface LiveCollaborator {
  userID: string;
  userName: string;
  color: string;
}

interface ShareModalProps {
  document: Document;
  collaborators?: LiveCollaborator[];
  onClose: () => void;
  onUpdateDocument: (updatedDoc: Document) => void;
}

const easeCurve = [0.22, 1, 0.36, 1] as const;

export default function ShareModal({
  document: doc,
  collaborators = [],
  onClose,
  onUpdateDocument,
}: ShareModalProps) {
  const shouldReduceMotion = useReducedMotion();
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"editor" | "viewer">("editor");
  const [publicEnabled, setPublicEnabled] = useState(doc.public_sharing_enabled);
  const [publicRole, setPublicRole] = useState<"editor" | "viewer">(
    (doc.public_sharing_role as "editor" | "viewer") || "viewer"
  );
  const [persistedCollaborators, setPersistedCollaborators] = useState<Collaborator[]>([]);
  const [loadingCollaborators, setLoadingCollaborators] = useState(true);

  const [loadingInvite, setLoadingInvite] = useState(false);
  const [loadingPublic, setLoadingPublic] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const shareUrl = typeof window !== "undefined" ? `${window.location.origin}/?doc=${doc.id}` : "";
  const currentUserID = getUserID();
  const currentEmail = getEmail();
  const isOwner = currentUserID && doc.owner_id === currentUserID;

  // Load persisted collaborators from database so they survive refreshes and server restarts
  useEffect(() => {
    let cancelled = false;
    const loadCollaborators = async () => {
      setLoadingCollaborators(true);
      try {
        const list = await getDocumentCollaborators(doc.id);
        if (!cancelled) {
          setPersistedCollaborators(Array.isArray(list) ? list : []);
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : "Failed to load collaborators";
          setErrorMessage(msg);
        }
      } finally {
        if (!cancelled) {
          setLoadingCollaborators(false);
        }
      }
    };
    void loadCollaborators();
    return () => {
      cancelled = true;
    };
  }, [doc.id]);

  // Escape key closes modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (successMessage || errorMessage) {
      const timer = setTimeout(() => {
        setSuccessMessage("");
        setErrorMessage("");
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [successMessage, errorMessage]);

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = inviteEmail.trim();
    if (!email) return;

    setLoadingInvite(true);
    setErrorMessage("");
    setSuccessMessage("");

    try {
      const res = await shareDocument(doc.id, email, inviteRole);
      setSuccessMessage(res.message || `Access granted to ${email}.`);
      setInviteEmail("");
      const updatedList = await getDocumentCollaborators(doc.id);
      setPersistedCollaborators(Array.isArray(updatedList) ? updatedList : []);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to invite collaborator";
      setErrorMessage(msg);
    } finally {
      setLoadingInvite(false);
    }
  };

  const handlePublicSharingChange = async (enabled: boolean, role: "editor" | "viewer") => {
    setLoadingPublic(true);
    setErrorMessage("");
    setSuccessMessage("");

    try {
      await shareDocumentPublic(doc.id, enabled, role);

      const updatedDoc: Document = {
        ...doc,
        public_sharing_enabled: enabled,
        public_sharing_role: role,
      };
      onUpdateDocument(updatedDoc);

      setPublicEnabled(enabled);
      setPublicRole(role);
      setSuccessMessage("Link access settings updated.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to update general access settings";
      setErrorMessage(msg);
    } finally {
      setLoadingPublic(false);
    }
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Build real collaborator list (persisted DB collaborators + live session collaborators)
  const realCollaboratorRows: Array<{ id: string; label: string; initials: string; role: "Owner" | "Editor" | "Viewer"; color: string }> = [];
  const seenUserIDs = new Set<string>();

  const formatLabelAndInitials = (emailOrName: string, isCurrentUser: boolean) => {
    const clean = emailOrName.trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean);
    if (!clean || isUuid) {
      return {
        label: isCurrentUser ? "You" : "Collaborator",
        initials: isCurrentUser ? "YO" : "CO",
      };
    }
    const base = clean.includes("@") ? clean.split("@")[0] : clean;
    const initials = (base.slice(0, 2) || "CO").toUpperCase();
    return {
      label: isCurrentUser ? `${clean} (You)` : clean,
      initials,
    };
  };

  persistedCollaborators.forEach((c) => {
    seenUserIDs.add(c.user_id);
    const isSelf = Boolean(currentUserID && c.user_id === currentUserID);
    const { label, initials } = formatLabelAndInitials(c.email, isSelf);
    realCollaboratorRows.push({
      id: c.user_id,
      label,
      initials,
      role: c.role === "owner" ? "Owner" : c.role === "editor" ? "Editor" : "Viewer",
      color: c.role === "owner" ? "#2F7CF6" : c.role === "editor" ? "#78816D" : "#5B7B9A",
    });
  });

  if (realCollaboratorRows.length === 0 && !loadingCollaborators) {
    realCollaboratorRows.push({
      id: doc.owner_id || "owner",
      label: isOwner ? `${currentEmail || "You"} (You)` : "Document Owner",
      initials: isOwner && currentEmail ? currentEmail.substring(0, 2).toUpperCase() : "OW",
      role: "Owner",
      color: "#2F7CF6",
    });
  }

  collaborators.forEach((c) => {
    if (seenUserIDs.has(c.userID)) return;
    seenUserIDs.add(c.userID);
    const isSelf = Boolean(currentUserID && c.userID === currentUserID);
    const display = c.userName || "Collaborator";
    const { label, initials } = formatLabelAndInitials(display, isSelf);
    realCollaboratorRows.push({
      id: c.userID,
      label,
      initials,
      role: "Editor",
      color: c.color || "#78816D",
    });
  });

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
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
        className="w-full max-w-lg rounded-2xl border border-border bg-canvas text-ink shadow-2xl p-6 relative flex flex-col gap-5"
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-border pb-4">
          <div>
            <h2 id="share-modal-title" className="text-xl font-serif-display text-ink">
              Share this document
            </h2>
            <p className="text-xs text-muted mt-0.5 truncate max-w-sm">
              {doc.title || "Untitled document"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="rounded-lg p-1.5 text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Alerts */}
        {errorMessage && (
          <div className="flex items-center gap-2 rounded-xl bg-danger/10 border border-danger/20 px-3.5 py-2.5 text-xs text-danger">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}
        {successMessage && (
          <div className="flex items-center gap-2 rounded-xl bg-sage/15 border border-sage/30 px-3.5 py-2.5 text-xs text-sage-text font-medium">
            <Check className="h-4 w-4 shrink-0" />
            <span>{successMessage}</span>
          </div>
        )}

        {/* Copy Link + Full-width Access Dropdown (matches Image 2) */}
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2">
            <div className="flex-1 overflow-hidden rounded-lg border border-border bg-paper px-3 py-2 text-xs text-muted font-mono truncate select-all">
              {shareUrl}
            </div>
            <motion.button
              type="button"
              onClick={handleCopyLink}
              whileHover={shouldReduceMotion ? undefined : { y: -1 }}
              whileTap={shouldReduceMotion ? undefined : { scale: 0.98 }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-terracotta hover:bg-terracotta-hover text-white px-3.5 py-2 text-xs font-semibold transition-colors shrink-0 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy link</span>
                </>
              )}
            </motion.button>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-paper/60 px-3 py-2">
            <div className="flex items-center gap-2 text-xs text-ink min-w-0">
              {publicEnabled ? (
                <Globe className="h-3.5 w-3.5 text-terracotta shrink-0" />
              ) : (
                <Lock className="h-3.5 w-3.5 text-muted shrink-0" />
              )}
              <span className="truncate">
                {publicEnabled
                  ? `Anyone with the link can ${publicRole === "editor" ? "edit" : "view"}`
                  : "Restricted — only invited people"}
              </span>
            </div>
            <select
              aria-label="General access setting"
              value={publicEnabled ? publicRole : "restricted"}
              disabled={loadingPublic}
              onChange={(e) => {
                const val = e.target.value;
                if (val === "restricted") {
                  handlePublicSharingChange(false, "viewer");
                } else {
                  handlePublicSharingChange(true, val as "editor" | "viewer");
                }
              }}
              className="rounded-lg border border-border bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/15 cursor-pointer shrink-0"
            >
              <option value="restricted">Restricted</option>
              <option value="viewer">Anyone can view</option>
              <option value="editor">Anyone can edit</option>
            </select>
          </div>
        </div>

        {/* Invite Collaborators */}
        <div className="flex flex-col gap-2">
          <label htmlFor="share-invite-email" className="text-xs font-semibold text-ink">
            Invite collaborators
          </label>
          <form onSubmit={handleSendInvite} className="flex flex-wrap sm:flex-nowrap gap-2">
            <div className="flex-1 flex items-center gap-2 rounded-xl bg-paper border border-border px-3 py-2 focus-within:border-terracotta focus-within:ring-2 focus-within:ring-terracotta/15 focus-within:bg-canvas transition-colors">
              <UserPlus className="h-4 w-4 text-muted shrink-0" />
              <input
                id="share-invite-email"
                type="email"
                placeholder="Enter email address..."
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                className="w-full bg-transparent text-xs text-ink outline-hidden placeholder:text-muted"
              />
            </div>

            <select
              aria-label="Collaborator role"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as "editor" | "viewer")}
              className="rounded-xl border border-border bg-canvas px-3 py-2 text-xs font-medium text-ink focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/15 cursor-pointer"
            >
              <option value="editor">Editor</option>
              <option value="viewer">Viewer</option>
            </select>

            <motion.button
              type="submit"
              disabled={loadingInvite || !inviteEmail.trim()}
              whileHover={shouldReduceMotion ? undefined : { y: -1 }}
              whileTap={shouldReduceMotion ? undefined : { scale: 0.98 }}
              className="rounded-xl bg-terracotta hover:bg-terracotta-hover disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold transition-colors cursor-pointer"
            >
              {loadingInvite ? "Inviting..." : "Invite"}
            </motion.button>
          </form>
        </div>

        {/* Collaborators List */}
        <div className="flex flex-col gap-2">
          <span className="text-xs font-semibold text-ink">Collaborators</span>
          <div className="divide-y divide-border rounded-xl border border-border bg-paper/40 max-h-44 overflow-y-auto">
            {realCollaboratorRows.map((person) => (
              <div key={person.id} className="flex items-center justify-between px-3.5 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="h-7 w-7 rounded-full text-white text-[10px] font-semibold flex items-center justify-center shrink-0 select-none"
                    style={{ backgroundColor: person.color }}
                  >
                    {person.initials}
                  </div>
                  <span className="text-xs font-medium text-ink truncate">{person.label}</span>
                </div>
                <span
                  className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full shrink-0 ${
                    person.role === "Owner"
                      ? "bg-terracotta/12 text-terracotta"
                      : person.role === "Editor"
                      ? "bg-sage/15 text-sage-text"
                      : "bg-linen text-muted"
                  }`}
                >
                  {person.role}
                </span>
              </div>
            ))}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
