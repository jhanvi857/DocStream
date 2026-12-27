"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Play,
  Users,
  History,
  Lock,
  Zap,
  Command,
  Download,
  Check,
  Plus,
  Minus,
  Menu,
  X,
  FileText,
  MessageSquare,
  Share2,
  GitBranch,
  Layers,
  Wifi,
  Palette,
  LayoutTemplate,
} from "lucide-react";
import ScreenshotFrame from "./ScreenshotFrame";
import DocStreamLogo from "../DocStreamLogo";

interface LandingPageProps {
  isAuthenticated: boolean;
  onGoToDashboard: () => void;
  onGetStarted: () => void;
  onWatchDemo: () => void;
}

const WORKSPACE_TABS = [
  {
    id: "dashboard",
    label: "Dashboard",
    screenshot: "/assets/screenshots/tab-dashboard.png",
    caption: "Organize every document, collection, and recent draft in one fast command center.",
  },
  {
    id: "editor",
    label: "Live Editor",
    screenshot: "/assets/screenshots/tab-editor.png",
    caption: "Distraction-free writing with live collaborator cursors, outline sidebar, and formatting bar.",
  },
  {
    id: "slash",
    label: "Slash Menu (/)",
    screenshot: "/assets/screenshots/tab-slash-menu.png",
    caption: "Type / anywhere in the editor to insert headings, checklists, 3×3 tables, code blocks, quotes, or images.",
  },
  {
    id: "templates",
    label: "Templates",
    screenshot: "/assets/screenshots/tab-templates.png",
    caption: "Start faster with readymade templates like Meeting Notes, Research Briefs, and Project Specs.",
  },
  {
    id: "history",
    label: "Version History",
    screenshot: "/assets/screenshots/tab-history.png",
    caption: "Preview any snapshot in the History modal and restore past versions in one click.",
  },
  {
    id: "sharing",
    label: "Sharing & Roles",
    screenshot: "/assets/screenshots/tab-sharing.png",
    caption: "Invite teammates as owners, editors, or viewers with instant link and email permissions.",
  },
] as const;

const FAQ_ITEMS = [
  {
    q: "How does DocStream keep edits conflict-free?",
    a: "DocStream uses a custom Conflict-Free Replicated Data Type (CRDT) engine where every character has a globally unique ID and logical clock. Concurrent edits from multiple browsers merge deterministically without locking or overwriting anyone's work.",
  },
  {
    q: "What happens if someone goes offline while typing?",
    a: "Edits are applied optimistically in the browser right away. When the connection returns, the client sends its last-seen clock and replays only the missing operations to converge to the exact same document state.",
  },
  {
    q: "How does Version History work under the hood?",
    a: "Every insert and delete is recorded in an append-only operations log in PostgreSQL, with automatic document snapshots saved every 100 operations. You can browse the timeline and restore any snapshot in a single click.",
  },
  {
    q: "Can I control who can edit vs. view a document?",
    a: "Yes. Every document supports role-based permissions (owner, editor, and viewer) enforced both on the REST API and during WebSocket upgrade.",
  },
  {
    q: "How fast is real-time cursor and text syncing?",
    a: "Operations fan out through an in-memory Go WebSocket hub backed by Redis Pub/Sub, keeping keystroke and cursor updates in the tens-of-milliseconds range across instances.",
  },
  {
    q: "Can I export my documents out of DocStream?",
    a: "Yes. You can export any document cleanly to Markdown, plain text, or printable PDF/HTML formats directly from the editor.",
  },
  {
    q: "Is there a keyboard-first workflow?",
    a: "Press ⌘K (or Ctrl+K) anywhere in the dashboard to jump between documents, create new pages, or switch views without lifting your hands from the keyboard.",
  },
];

export default function LandingPage({
  isAuthenticated,
  onGoToDashboard,
  onGetStarted,
  onWatchDemo,
}: LandingPageProps) {
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<(typeof WORKSPACE_TABS)[number]["id"]>("dashboard");
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 36);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const primaryAction = isAuthenticated ? onGoToDashboard : onGetStarted;
  const currentTab = WORKSPACE_TABS.find((t) => t.id === activeTab) ?? WORKSPACE_TABS[0];

  return (
    <div className="min-h-screen bg-white text-[#0F172A] font-sans antialiased selection:bg-[#2F7CF6]/15 selection:text-[#1D4ED8] overflow-x-hidden">
      {/* ------------------------------------------------------------------ */}
      {/* 1. NAVBAR                                                          */}
      {/* ------------------------------------------------------------------ */}
      <header
        className={`fixed top-0 inset-x-0 z-50 transition-[background-color,border-color,box-shadow] duration-200 ${scrolled
          ? "bg-white/85 backdrop-blur-md border-b border-slate-200/70 shadow-[0_1px_12px_rgba(15,23,42,0.04)]"
          : "bg-white/0 border-b border-transparent"
          }`}
      >
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between">
          {/* Brand */}
          <Link href="/" className="group">
            <DocStreamLogo className="group-hover:opacity-90 transition-opacity" />
          </Link>

          {/* Center Nav */}
          <nav className="hidden md:flex items-center gap-7 text-[13.5px] font-medium text-slate-700">
            <a href="#features" className="hover:text-[#0F172A] transition-colors">
              Features
            </a>
            <a href="#workspace" className="hover:text-[#0F172A] transition-colors">
              Workspace
            </a>
            <a href="#workflow" className="hover:text-[#0F172A] transition-colors">
              How it works
            </a>
            <a href="#capabilities" className="hover:text-[#0F172A] transition-colors">
              Capabilities
            </a>
            <a href="#faq" className="hover:text-[#0F172A] transition-colors">
              FAQ
            </a>
          </nav>

          {/* Right Actions */}
          <div className="hidden md:flex items-center gap-3">
            {!isAuthenticated && (
              <Link
                href="/login"
                className="text-[13.5px] font-medium text-slate-700 hover:text-[#0F172A] px-3 py-1.5 transition-colors"
              >
                Log in
              </Link>
            )}
            <button
              onClick={primaryAction}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0F172A] hover:bg-slate-800 text-white text-[13px] font-medium px-4 py-2 shadow-sm transition-all cursor-pointer"
            >
              <span>{isAuthenticated ? "Open Workspace" : "Get Started"}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Mobile menu toggle */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="md:hidden p-2 rounded-lg text-slate-700 hover:bg-white/60"
            aria-label="Toggle menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-white/95 backdrop-blur-md border-b border-slate-200 px-5 py-4 space-y-3">
            <div className="flex flex-col gap-2.5 text-sm font-medium text-slate-700">
              <a href="#features" onClick={() => setMobileMenuOpen(false)}>Features</a>
              <a href="#workspace" onClick={() => setMobileMenuOpen(false)}>Workspace</a>
              <a href="#workflow" onClick={() => setMobileMenuOpen(false)}>How it works</a>
              <a href="#capabilities" onClick={() => setMobileMenuOpen(false)}>Capabilities</a>
              <a href="#faq" onClick={() => setMobileMenuOpen(false)}>FAQ</a>
            </div>
            <div className="pt-2 flex items-center gap-3 border-t border-slate-100">
              {!isAuthenticated && (
                <Link
                  href="/login"
                  className="flex-1 text-center py-2 rounded-full border border-slate-200 text-sm font-medium text-slate-700"
                >
                  Log in
                </Link>
              )}
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  primaryAction();
                }}
                className="flex-1 py-2 rounded-full bg-[#0F172A] text-white text-sm font-medium"
              >
                {isAuthenticated ? "Open Workspace" : "Get Started"}
              </button>
            </div>
          </div>
        )}
      </header>

      {/* ------------------------------------------------------------------ */}
      {/* 2. HERO SECTION (Sky Blue -> Warm Cream -> White)                  */}
      {/* ------------------------------------------------------------------ */}
      <section
        className="relative pt-28 pb-16 sm:pt-36 sm:pb-24 overflow-hidden"
        style={{
          background:
            "linear-gradient(180deg, #98C5FA 0%, #CBE2FE 40%, #FAF3EC 76%, #FFFFFF 100%)",
        }}
      >
        {/* Subtle atmospheric cloud glows */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/4 w-[520px] h-[280px] rounded-full bg-white/35 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-16 right-[12%] w-[360px] h-[200px] rounded-full bg-white/30 blur-3xl"
        />

        <div className="relative max-w-5xl mx-auto px-5 sm:px-8 text-center">
          {/* Eyebrow Pill */}
          {/* <div className="inline-flex items-center gap-2 rounded-full bg-white/75 backdrop-blur-sm border border-white/90 px-3.5 py-1 text-[12px] font-medium text-slate-700 shadow-xs mb-6">
            <span className="w-1.5 h-1.5 rounded-full bg-[#2F7CF6] animate-pulse" />
            <span>CRDT-Powered Real-Time Document Workspace</span>
          </div> */}

          {/* Main 2-Line Headline */}
          <h1 className="text-[44px] sm:text-[64px] md:text-[72px] font-semibold tracking-[-0.04em] leading-[1.03] text-[#0F172A] max-w-3xl mx-auto">
            Write together,
            <br />
            effortlessly.
          </h1>

          {/* Subtitle */}
          <p className="mt-5 text-[15px] sm:text-[17px] text-slate-600 max-w-xl mx-auto leading-relaxed">
            DocStream keeps every keystroke, cursor, and version in sync across your team with zero
            merge conflicts and instant history.
          </p>

          {/* Dual Pill CTAs */}
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={primaryAction}
              className="inline-flex items-center gap-2 rounded-full bg-[#2F7CF6] hover:bg-[#2563EB] text-white text-[14px] font-medium px-6 py-3 shadow-[0_8px_24px_rgba(47,124,246,0.32)] transition-all cursor-pointer"
            >
              <span>{isAuthenticated ? "Go to Dashboard" : "Start writing now"}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              onClick={onWatchDemo}
              className="inline-flex items-center gap-2 rounded-full bg-white hover:bg-slate-50 text-[#0F172A] border border-slate-200/90 text-[14px] font-medium px-6 py-3 shadow-xs transition-all cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current text-slate-700" />
              <span>Watch live demo</span>
            </button>
          </div>

          {/* Hero App Window */}
          <div className="relative mt-12 sm:mt-14 max-w-4xl mx-auto">
            {/* Floating top-right presence badge */}
            <div className="hidden sm:flex items-center gap-2 absolute -top-5 -right-3 z-20 rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200/80 px-3.5 py-2 shadow-lg">
              <div className="flex -space-x-2">
                <span className="w-6 h-6 rounded-full bg-[#2F7CF6] text-white text-[10px] font-semibold flex items-center justify-center ring-2 ring-white">
                  A
                </span>
                <span className="w-6 h-6 rounded-full bg-[#10B981] text-white text-[10px] font-semibold flex items-center justify-center ring-2 ring-white">
                  R
                </span>
                <span className="w-6 h-6 rounded-full bg-[#F59E0B] text-white text-[10px] font-semibold flex items-center justify-center ring-2 ring-white">
                  M
                </span>
              </div>
              <span className="text-[12px] font-medium text-slate-700">3 editing live</span>
            </div>

            {/* Showcase Frame */}
            <div className="rounded-2xl sm:rounded-[22px] bg-white border border-slate-200/90 shadow-[0_28px_70px_-15px_rgba(15,23,42,0.16)] overflow-hidden text-left">
              {/* Screenshot 1: Hero Editor */}
              <ScreenshotFrame
                src="/assets/screenshots/hero-editor.png"
                alt="DocStream live collaborative editor"
                className="w-full aspect-[2/1] bg-white"
                fallback={
                  <div className="w-full h-full grid grid-cols-12 bg-white">
                    {/* Left Mini Sidebar */}
                    <div className="hidden sm:flex col-span-3 border-r border-slate-100 bg-[#FAFCFF] p-4 flex-col justify-between">
                      <div className="space-y-4">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                          <span>Workspace</span>
                          <span>⌘K</span>
                        </div>
                        <div className="space-y-1 text-[12.5px]">
                          <div className="px-2.5 py-1.5 rounded-lg bg-[#EAF2FF] text-[#1D4ED8] font-medium flex items-center gap-2">
                            <FileText className="w-3.5 h-3.5" />
                            Launch notes
                          </div>
                          <div className="px-2.5 py-1.5 rounded-lg text-slate-600 flex items-center gap-2">
                            <FileText className="w-3.5 h-3.5 text-slate-400" />
                            CRDT Architecture
                          </div>
                          <div className="px-2.5 py-1.5 rounded-lg text-slate-600 flex items-center gap-2">
                            <FileText className="w-3.5 h-3.5 text-slate-400" />
                            Product Roadmap
                          </div>
                          <div className="px-2.5 py-1.5 rounded-lg text-slate-600 flex items-center gap-2">
                            <History className="w-3.5 h-3.5 text-slate-400" />
                            Version History
                          </div>
                        </div>
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                        WebSocket connected
                      </div>
                    </div>

                    {/* Main Document Canvas */}
                    <div className="col-span-12 sm:col-span-9 p-6 sm:p-10 space-y-5">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                        <div className="flex items-center gap-2 text-xs text-slate-400">
                          <span>Docs</span>
                          <span>/</span>
                          <span className="text-slate-600 font-medium">Launch notes</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="px-2.5 py-1 rounded-full bg-slate-100 text-[11px] font-medium text-slate-600">
                            Share
                          </span>
                          <span className="px-2.5 py-1 rounded-full bg-[#2F7CF6] text-[11px] font-medium text-white">
                            Export
                          </span>
                        </div>
                      </div>

                      <div className="space-y-4 max-w-xl">
                        <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
                          Launch notes
                        </h2>
                        <p className="text-sm sm:text-[15px] text-slate-600 leading-relaxed">
                          Real-time sync is now running across every active session with deterministic{" "}
                          <span className="bg-[#EAF2FF] text-[#1D4ED8] px-1 rounded">
                            CRDT conflict resolution
                          </span>
                          <span className="inline-block w-0.5 h-4 bg-[#2F7CF6] align-middle ml-0.5 animate-pulse" />
                          <span className="ml-1 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#2F7CF6] text-white align-middle">
                            Alex
                          </span>{" "}
                          and automatic 100-op snapshots.
                        </p>

                        <div className="pt-2 space-y-2.5">
                          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                            Action items
                          </div>
                          {[
                            { text: "Verify Redis pub/sub multi-instance fan-out", done: true },
                            { text: "Test reconnect replay from snapshot v14", done: true },
                            {
                              text: "Invite design & product leads as editors",
                              done: false,
                              cursor: "Riya",
                            },
                          ].map((item, i) => (
                            <div key={i} className="flex items-center gap-2.5 text-sm text-slate-700">
                              <span
                                className={`w-4 h-4 rounded flex items-center justify-center border ${item.done
                                  ? "bg-[#2F7CF6] border-[#2F7CF6] text-white"
                                  : "border-slate-300 bg-white"
                                  }`}
                              >
                                {item.done && <Check className="w-2.5 h-2.5" />}
                              </span>
                              <span className={item.done ? "line-through text-slate-400" : ""}>
                                {item.text}
                              </span>
                              {item.cursor && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500 text-white">
                                  {item.cursor}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                }
              />
            </div>

            {/* Floating Bottom-Left Callout */}
            <div className="hidden md:block absolute -bottom-5 -left-5 z-20 w-64 rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200/80 p-3.5 shadow-xl text-left">
              <div className="flex items-center gap-2 text-[11px] font-semibold text-[#2F7CF6] uppercase tracking-wider">
                <Zap className="w-3.5 h-3.5" />
                Live CRDT Merge
              </div>
              <p className="mt-1 text-[12px] text-slate-600 leading-snug">
                284 operations synced across 3 browsers with zero conflicts.
              </p>
            </div>
          </div>

          {/* Mini App Dock Below Hero Window */}
          <div className="mt-10 inline-flex items-center gap-2 rounded-2xl bg-white/90 border border-slate-200/80 px-3 py-2 shadow-sm">
            {[
              { icon: FileText, label: "Editor" },
              { icon: Users, label: "Cursors" },
              { icon: History, label: "History" },
              { icon: Share2, label: "Share" },
              { icon: Download, label: "Export" },
            ].map((item) => (
              <div
                key={item.label}
                title={item.label}
                className="w-9 h-9 rounded-xl bg-slate-50 hover:bg-[#EAF2FF] text-slate-600 hover:text-[#2F7CF6] flex items-center justify-center transition-colors"
              >
                <item.icon className="w-4 h-4" />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 3 & 4. SEAMLESS CAPABILITY STRIP -> ROYAL-BLUE STATEMENT BAND      */}
      {/* ------------------------------------------------------------------ */}
      <section
        style={{
          background:
            "linear-gradient(180deg, #FFFFFF 0%, #FFFFFF 16%, #A6CEFC 38%, #4F8FEA 60%, #2563EB 80%, #1E3A8A 100%)",
        }}
      >
        {/* Capability Strip (sits on the white top of the gradient) */}
        <div className="pt-8 pb-20 sm:pb-28">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 flex flex-col md:flex-row items-center justify-between gap-6">
            <p className="text-[12.5px] text-slate-400 font-medium max-w-[200px] text-center md:text-left leading-snug">
              Engineered for fast teams and real-time workflows
            </p>
            <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-4 text-slate-500">
              {[
                { icon: GitBranch, label: "CRDT Core" },
                { icon: Users, label: "Live Cursors" },
                { icon: History, label: "100-Op Snapshots" },
                { icon: Zap, label: "Redis Pub/Sub" },
                { icon: Lock, label: "JWT & Roles" },
                { icon: Download, label: "Clean Export" },
              ].map((item) => (
                <div key={item.label} className="flex items-center gap-2 text-[13px] font-medium">
                  <item.icon className="w-4 h-4 text-slate-400" />
                  <span>{item.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Statement + 4 Stat Cards (sits on the blue fade) */}
        <div className="pb-20 sm:pb-28 text-white">
          <div className="max-w-5xl mx-auto px-5 sm:px-8">
            <p className="text-[12px] font-semibold uppercase tracking-widest text-blue-100/80 mb-4">
              Why DocStream
            </p>
            <h2 className="text-[26px] sm:text-[36px] md:text-[42px] font-medium tracking-[-0.03em] leading-[1.18] max-w-4xl text-white">
              Your team thinks faster than file versions and email threads. DocStream closes the
              gap. Open a doc, and every edit lands cleanly across every screen{" "}
              <span className="text-white/55">instantly.</span>
            </h2>

            <div className="mt-12 grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { value: "< 30ms", label: "Real-time WebSocket sync" },
                { value: "100%", label: "Conflict-free CRDT merges" },
                { value: "100 ops", label: "Automatic snapshot cadence" },
                { value: "1 click", label: "Restore any past version" },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-2xl bg-[#0F172A]/25 backdrop-blur-md border border-white/15 p-6 text-center"
                >
                  <div className="text-3xl sm:text-4xl font-semibold tracking-tight text-white">
                    {stat.value}
                  </div>
                  <div className="mt-2 text-[12.5px] text-blue-100/85">{stat.label}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 5. 3-CARD FEATURE SHOWCASE ("One workspace for all.")              */}
      {/* ------------------------------------------------------------------ */}
      <section id="features" className="py-20 sm:py-28 bg-white">
        <div className="max-w-7xl mx-auto px-5 sm:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
            <div>
              <p className="text-[12px] font-semibold uppercase tracking-widest text-slate-400 mb-2">
                Real-time Core
              </p>
              <h2 className="text-[32px] sm:text-[42px] font-semibold tracking-[-0.03em] leading-[1.1] text-slate-400">
                Write, sync, review.
                <br />
                <span className="text-[#0F172A]">One workspace for all of it.</span>
              </h2>
            </div>
            <p className="text-[14.5px] text-slate-500 max-w-sm leading-relaxed">
              Every part of collaborative writing lives in one fast interface - no juggling tabs,
              duplicate copies, or broken formatting.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            {/* Card 01 (Full-width featured showcase) */}
            <div className="flex flex-col lg:col-span-2">
              <div className="rounded-3xl bg-gradient-to-b from-[#E8F1FF] to-[#F7FAFF] border border-slate-200/80 p-2.5 sm:p-4 overflow-hidden shadow-xs">
                <ScreenshotFrame
                  src="/assets/screenshots/feature-crdt.png"
                  alt="Real-time CRDT editing"
                  className="w-full aspect-[2/1] rounded-2xl overflow-hidden bg-white border border-slate-200/80 shadow-sm"
                  fallback={
                    <div className="w-full h-full p-5 flex flex-col justify-between bg-white">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-[#2F7CF6] bg-[#EAF2FF] px-2.5 py-0.5 rounded-full">
                          CRDT Engine
                        </span>
                        <span className="text-[11px] text-slate-400">clock #412</span>
                      </div>
                      <div className="space-y-2.5 my-auto">
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs text-slate-700">
                          <span className="font-semibold text-[#2F7CF6]">Alex:</span> &ldquo;Ship the
                          new sync engine&rdquo;
                        </div>
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs text-slate-700">
                          <span className="font-semibold text-emerald-600">Riya:</span> &ldquo;with
                          instant reconnects.&rdquo;
                        </div>
                      </div>
                      <div className="text-[11px] text-emerald-600 font-medium flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5" /> Deterministic merge complete
                      </div>
                    </div>
                  }
                />
              </div>
              <div className="mt-4 px-1">
                <div className="text-[11.5px] font-semibold text-slate-400">01</div>
                <h3 className="mt-0.5 text-[16px] font-semibold text-[#0F172A]">
                  Conflict-free CRDT editing
                </h3>
                <p className="mt-1 text-[13.5px] text-slate-500 leading-relaxed">
                  Type simultaneously in the same paragraph. Character-level IDs guarantee every
                  browser converges to the exact same text.
                </p>
              </div>
            </div>

            {/* Card 02: Custom Themes & Typography */}
            <div className="flex flex-col">
              <div className="rounded-3xl bg-gradient-to-b from-[#E8F1FF] to-[#F7FAFF] border border-slate-200/80 p-2.5 sm:p-3.5 overflow-hidden shadow-xs">
                <ScreenshotFrame
                  src="/assets/screenshots/feature-style.png"
                  alt="Custom document themes and typography"
                  className="w-full aspect-[2/1] rounded-2xl overflow-hidden bg-white border border-slate-200/80 shadow-sm"
                  fallback={
                    <div className="w-full h-full p-5 flex flex-col justify-between bg-white">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-[#2F7CF6] bg-[#EAF2FF] px-2.5 py-0.5 rounded-full">
                          Style Drawer
                        </span>
                        <span className="text-[11px] text-slate-400">6 themes · 4 fonts</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 my-auto">
                        {[
                          { name: "Paper", bg: "#FFFFFF", border: "#E2E8F0", dot: "#2F7CF6" },
                          { name: "Midnight", bg: "#18171B", border: "#2D2A33", dot: "#E8A598" },
                          { name: "Sepia", bg: "#F6EFE2", border: "#E2D5C0", dot: "#8A493F" },
                          { name: "Sage", bg: "#F4F6F0", border: "#D9E0CE", dot: "#5A6450" },
                          { name: "Terracotta", bg: "#FBF4F1", border: "#EAD6CF", dot: "#8A493F" },
                          { name: "Mono", bg: "#F7F7F7", border: "#DCDCDC", dot: "#252522" },
                        ].map((theme) => (
                          <div
                            key={theme.name}
                            className="rounded-xl p-2 border text-center"
                            style={{ backgroundColor: theme.bg, borderColor: theme.border }}
                          >
                            <span
                              className="inline-block w-2.5 h-2.5 rounded-full mb-1"
                              style={{ backgroundColor: theme.dot }}
                            />
                            <div
                              className={`text-[10px] font-medium ${theme.name === "Midnight" ? "text-white" : "text-slate-700"
                                }`}
                            >
                              {theme.name}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="text-[11px] text-slate-400">Serif, Sans, Mono & Display</div>
                    </div>
                  }
                />
              </div>
              <div className="mt-4 px-1">
                <div className="text-[11.5px] font-semibold text-slate-400">02</div>
                <h3 className="mt-0.5 text-[16px] font-semibold text-[#0F172A]">
                  Custom color themes & fonts
                </h3>
                <p className="mt-1 text-[13.5px] text-slate-500 leading-relaxed">
                  Switch each document between Paper, Midnight, Sepia, Sage, or Mono with curated
                  typography pairings.
                </p>
              </div>
            </div>

            {/* Card 03: Inline Comments & Discussions */}
            <div className="flex flex-col">
              <div className="rounded-3xl bg-gradient-to-b from-[#E8F1FF] to-[#F7FAFF] border border-slate-200/80 p-2.5 sm:p-3.5 overflow-hidden shadow-xs">
                <ScreenshotFrame
                  src="/assets/screenshots/feature-comments.png"
                  alt="Inline comments and document feedback"
                  className="w-full aspect-[2/1] rounded-2xl overflow-hidden bg-white border border-slate-200/80 shadow-sm"
                  fallback={
                    <div className="w-full h-full p-5 flex flex-col justify-between bg-white">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full">
                          Comments
                        </span>
                        <span className="text-[11px] text-slate-400">2 open threads</span>
                      </div>
                      <div className="space-y-2 my-auto">
                        {[
                          { author: "Alex", text: "Love the new research brief structure!", time: "2m ago" },
                          { author: "Riya", text: "Added action items & exported to PDF.", time: "Just now" },
                        ].map((row) => (
                          <div
                            key={row.author}
                            className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-[11.5px]"
                          >
                            <div className="flex items-center justify-between mb-0.5">
                              <span className="font-semibold text-slate-800">{row.author}</span>
                              <span className="text-[10px] text-slate-400">{row.time}</span>
                            </div>
                            <p className="text-slate-600">{row.text}</p>
                          </div>
                        ))}
                      </div>
                      <div className="text-[11px] text-[#2F7CF6] font-medium">
                        Threaded feedback beside your text
                      </div>
                    </div>
                  }
                />
              </div>
              <div className="mt-4 px-1">
                <div className="text-[11.5px] font-semibold text-slate-400">03</div>
                <h3 className="mt-0.5 text-[16px] font-semibold text-[#0F172A]">
                  Inline comments & review
                </h3>
                <p className="mt-1 text-[13.5px] text-slate-500 leading-relaxed">
                  Discuss ideas in context with a dedicated comments drawer without cluttering the
                  main document.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-10">
            <button
              onClick={primaryAction}
              className="inline-flex items-center gap-2 rounded-full bg-[#0F172A] hover:bg-slate-800 text-white text-[13.5px] font-medium px-5 py-2.5 transition-colors cursor-pointer"
            >
              <span>Explore the workspace</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 6. INTERACTIVE TABBED SHOWCASE ("More than an editor.")            */}
      {/* ------------------------------------------------------------------ */}
      <section id="workspace" className="py-20 sm:py-28 bg-[#FAFCFF] border-y border-slate-100">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 text-center">
          <p className="text-[12px] font-semibold uppercase tracking-widest text-slate-400 mb-2">
            Workspace
          </p>
          <h2 className="text-[32px] sm:text-[44px] font-semibold tracking-[-0.03em] text-[#0F172A]">
            More than an editor.
          </h2>
          <p className="mt-3 text-[15px] text-slate-500 max-w-lg mx-auto">
            Your documents, collaborators, version timeline, and sharing controls organized cleanly
            in one place.
          </p>

          {/* Pill Tabs */}
          <div className="mt-8 inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full bg-white border border-slate-200/80 p-1.5 shadow-xs">
            {WORKSPACE_TABS.map((tab) => {
              const active = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-full px-4 py-1.5 text-[13px] font-medium transition-all cursor-pointer ${active
                    ? "bg-[#0F172A] text-white shadow-xs"
                    : "text-slate-600 hover:text-[#0F172A]"
                    }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Tabbed Showcase Frame */}
          <div className="mt-10 rounded-2xl sm:rounded-[22px] bg-white border border-slate-200/90 shadow-[0_24px_60px_-15px_rgba(15,23,42,0.12)] overflow-hidden text-left">
            <ScreenshotFrame
              src={currentTab.screenshot}
              alt={`DocStream ${currentTab.label} view`}
              className="w-full aspect-[2/1] bg-white"
              fallback={
                <div className="w-full h-full p-6 sm:p-10 bg-gradient-to-br from-white to-[#F5F9FF] flex flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wider text-[#2F7CF6]">
                        {currentTab.label}
                      </div>
                      <h3 className="text-xl sm:text-2xl font-semibold text-slate-900 mt-1">
                        {currentTab.id === "dashboard" && "Good evening, Team"}
                        {currentTab.id === "editor" && "Real-Time CRDT Canvas"}
                        {currentTab.id === "slash" && "Slash Block Menu (/)"}
                        {currentTab.id === "templates" && "Readymade Document Templates"}
                        {currentTab.id === "history" && "History Preview & Restore Modal"}
                        {currentTab.id === "sharing" && "Granular Document Permissions"}
                      </h3>
                    </div>
                    <span className="px-3 py-1.5 rounded-full bg-[#2F7CF6] text-white text-xs font-medium">
                      Live Preview
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 my-auto py-6">
                    {[1, 2, 3].map((card) => (
                      <div
                        key={card}
                        className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs space-y-2"
                      >
                        <div className="w-8 h-8 rounded-lg bg-[#EAF2FF] text-[#2F7CF6] flex items-center justify-center text-xs font-semibold">
                          0{card}
                        </div>
                        <div className="text-sm font-semibold text-slate-800">
                          {currentTab.id === "dashboard" &&
                            ["Q4 Product Spec", "Engineering RFC", "Release Checklist"][card - 1]}
                          {currentTab.id === "editor" &&
                            ["Instant Keystrokes", "Colored Cursors", "Clean Formatting"][card - 1]}
                          {currentTab.id === "slash" &&
                            ["Headings (H1–H3)", "Checklist & Table", "Code & Image Blocks"][card - 1]}
                          {currentTab.id === "templates" &&
                            ["Meeting Notes", "Research Brief", "Project Kickoff"][card - 1]}
                          {currentTab.id === "history" &&
                            ["Snapshot #14 Preview", "Snapshot #13", "One-Click Restore"][card - 1]}
                          {currentTab.id === "sharing" &&
                            ["Owner Access", "Editor Role", "Viewer Link"][card - 1]}
                        </div>
                        <div className="text-xs text-slate-500 leading-relaxed">
                          {currentTab.caption}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="text-xs text-slate-400">
                    Drop your real screenshot at{" "}
                    <code className="text-slate-600 font-mono">{currentTab.screenshot}</code>
                  </div>
                </div>
              }
            />
          </div>

          <p className="mt-5 text-[13.5px] text-slate-500 max-w-md mx-auto">
            {currentTab.caption}
          </p>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 7. 3-STEP WORKFLOW ("One link to start. In sync by default.")      */}
      {/* ------------------------------------------------------------------ */}
      <section id="workflow" className="py-20 sm:py-28 bg-white">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          {/* Left Column */}
          <div className="lg:col-span-5 space-y-6">
            <div>
              <p className="text-[12px] font-semibold uppercase tracking-widest text-slate-400 mb-2">
                How it works
              </p>
              <h2 className="text-[32px] sm:text-[40px] font-semibold tracking-[-0.03em] leading-[1.12] text-[#0F172A]">
                One link to start.
                <br />
                In sync by default.
              </h2>
            </div>

            <div className="space-y-4 pt-2">
              {[
                {
                  icon: GitBranch,
                  title: "Conflict-free CRDT core",
                  desc: "Every character carries a unique ID and logical clock so concurrent edits never collide.",
                },
                {
                  icon: Wifi,
                  title: "Reconnect without data loss",
                  desc: "Clients sync from their last-seen clock and replay only missing operations.",
                },
                {
                  icon: Lock,
                  title: "Authenticated WebSocket rooms",
                  desc: "JWT-verified connections with per-document owner, editor, and viewer roles.",
                },
              ].map((item) => (
                <div key={item.title} className="flex items-start gap-3.5">
                  <div className="w-8 h-8 rounded-xl bg-[#EAF2FF] text-[#2F7CF6] flex items-center justify-center shrink-0 mt-0.5">
                    <item.icon className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-[14.5px] font-semibold text-[#0F172A]">{item.title}</h3>
                    <p className="text-[13px] text-slate-500 leading-relaxed mt-0.5">
                      {item.desc}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <button
              onClick={primaryAction}
              className="inline-flex items-center gap-2 rounded-full bg-[#0F172A] hover:bg-slate-800 text-white text-[13.5px] font-medium px-5 py-2.5 transition-colors cursor-pointer"
            >
              <span>Create a document</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Right Column: 3 Step Cards */}
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[
              {
                step: "1. Pick a template",
                desc: "Start with Meeting Notes, Research Briefs, or a blank canvas.",
                badge: "Templates",
                lines: ["Meeting Notes", "Research Brief", "Blank Document"],
              },
              {
                step: "2. Style & co-write",
                desc: "Customize themes, leave inline comments, and edit live.",
                badge: "Collaborate",
                lines: ["Theme: Paper / Midnight", "2 comments resolved", "Live cursors active"],
              },
              {
                step: "3. Export or restore",
                desc: "Download Markdown/PDF or preview & restore any snapshot.",
                badge: "Ship Ready",
                lines: ["Export Markdown (.md)", "Export PDF (Print)", "Snapshot v14 preview"],
              },
            ].map((card) => (
              <div
                key={card.step}
                className="rounded-3xl bg-[#F4F8FF] border border-slate-200/70 p-4 flex flex-col justify-between"
              >
                <div className="rounded-2xl bg-white border border-slate-200/70 p-4 shadow-xs space-y-3">
                  <span className="inline-block text-[10.5px] font-semibold text-[#2F7CF6] bg-[#EAF2FF] px-2.5 py-0.5 rounded-full">
                    {card.badge}
                  </span>
                  <div className="space-y-1.5">
                    {card.lines.map((line) => (
                      <div
                        key={line}
                        className="text-[11.5px] text-slate-600 bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-100 truncate"
                      >
                        {line}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-4 px-1">
                  <h3 className="text-[14px] font-semibold text-[#0F172A]">{card.step}</h3>
                  <p className="mt-1 text-[12.5px] text-slate-500 leading-relaxed">{card.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 8. 6-CARD BENTO GRID ("Built for your whole team.")                */}
      {/* ------------------------------------------------------------------ */}
      <section id="capabilities" className="py-20 sm:py-28 bg-[#FAFCFF] border-t border-slate-100">
        <div className="max-w-6xl mx-auto px-5 sm:px-8">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <p className="text-[12px] font-semibold uppercase tracking-widest text-slate-400 mb-2">
              Capabilities
            </p>
            <h2 className="text-[32px] sm:text-[42px] font-semibold tracking-[-0.03em] text-slate-400">
              More than writing.{" "}
              <span className="text-[#0F172A]">Built for your whole team.</span>
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[
              {
                title: "Document Color Styles",
                desc: "Per-document Paper, Midnight, Sepia, Sage, Terracotta & Mono themes with font pairings.",
                visual: (
                  <div className="h-44 rounded-2xl bg-[#F4F8FF] border border-slate-200/70 p-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                      <span className="inline-flex items-center gap-1.5 text-[#2F7CF6] font-semibold">
                        <Palette className="w-3.5 h-3.5" /> Theme & Font
                      </span>
                      <span>6 themes · 4 fonts</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { name: "Paper", bg: "#FFFFFF", text: "#0F172A", border: "#CBD5E1" },
                        { name: "Midnight", bg: "#18171B", text: "#FFFFFF", border: "#18171B" },
                        { name: "Sepia", bg: "#F6EFE2", text: "#3A2E21", border: "#E2D5C0" },
                        { name: "Sage", bg: "#F4F6F0", text: "#2B2F26", border: "#D9E0CE" },
                        { name: "Terracotta", bg: "#FBF4F1", text: "#2E1D1A", border: "#EAD6CF" },
                        { name: "Mono", bg: "#F7F7F7", text: "#1A1A1A", border: "#DCDCDC" },
                      ].map((t) => (
                        <div
                          key={t.name}
                          className="rounded-xl py-1.5 px-2 text-center text-[10.5px] font-medium border shadow-2xs"
                          style={{ backgroundColor: t.bg, color: t.text, borderColor: t.border }}
                        >
                          {t.name}
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500">
                      {["Serif", "Sans", "Mono", "Display"].map((f, i) => (
                        <span
                          key={f}
                          className={`px-2 py-0.5 rounded-md border ${i === 3
                              ? "bg-white border-[#2F7CF6] text-[#2F7CF6] font-semibold"
                              : "bg-white/70 border-slate-200/70"
                            }`}
                        >
                          {f}
                        </span>
                      ))}
                    </div>
                  </div>
                ),
              },
              {
                title: "Readymade Templates",
                desc: "Launch faster with structured Meeting Notes, Research Briefs, and Spec templates.",
                visual: (
                  <div className="h-44 rounded-2xl bg-[#F4F8FF] border border-slate-200/70 p-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                      <span className="inline-flex items-center gap-1.5 text-[#2F7CF6] font-semibold">
                        <LayoutTemplate className="w-3.5 h-3.5" /> Templates
                      </span>
                      <span>1-click insert</span>
                    </div>
                    <div className="space-y-1.5">
                      {[
                        { name: "Meeting Notes", sub: "Date, attendees & action items" },
                        { name: "Research Brief", sub: "Abstract, findings & sources" },
                        { name: "Product Spec", sub: "Overview, goals & milestones" },
                      ].map((tpl, i) => (
                        <div
                          key={tpl.name}
                          className={`rounded-xl px-3 py-1.5 border flex items-center justify-between ${i === 0
                              ? "bg-white border-[#2F7CF6]/40 shadow-2xs"
                              : "bg-white/80 border-slate-200/70"
                            }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold text-slate-800 truncate">
                              {tpl.name}
                            </div>
                            <div className="text-[9.5px] text-slate-400 truncate">{tpl.sub}</div>
                          </div>
                          <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                        </div>
                      ))}
                    </div>
                  </div>
                ),
              },
              {
                title: "History Preview Modal",
                desc: "Inspect any historical snapshot side-by-side and restore in a single click.",
                visual: (
                  <div className="h-44 rounded-2xl bg-[#F4F8FF] border border-slate-200/70 p-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                      <span className="inline-flex items-center gap-1.5 text-[#2F7CF6] font-semibold">
                        <History className="w-3.5 h-3.5" /> Version History
                      </span>
                      <span>Today</span>
                    </div>
                    <div className="space-y-2">
                      <div className="rounded-xl bg-white border border-[#2F7CF6]/40 p-2.5 flex items-center justify-between shadow-2xs">
                        <div>
                          <div className="text-[11.5px] font-semibold text-slate-800">
                            06:14 PM · Snapshot #14
                          </div>
                          <div className="text-[10px] text-slate-400">Edited by collaborator</div>
                        </div>
                        <span className="px-2.5 py-1 rounded-full bg-[#2F7CF6] text-white text-[10px] font-semibold">
                          Restore
                        </span>
                      </div>
                      <div className="rounded-xl bg-white/80 border border-slate-200/70 p-2.5 flex items-center justify-between">
                        <div>
                          <div className="text-[11px] font-medium text-slate-700">
                            05:40 PM · Snapshot #13
                          </div>
                          <div className="text-[10px] text-slate-400">100 operations saved</div>
                        </div>
                        <span className="text-[10px] text-slate-400">Preview</span>
                      </div>
                    </div>
                  </div>
                ),
              },
              {
                title: "Inline Comments",
                desc: "Discuss edits in context using the dedicated document comments drawer.",
                visual: (
                  <div className="h-44 rounded-2xl bg-[#F4F8FF] border border-slate-200/70 p-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                      <span className="inline-flex items-center gap-1.5 text-[#2F7CF6] font-semibold">
                        <MessageSquare className="w-3.5 h-3.5" /> Comments
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200/70 text-[10px]">
                        Open (1)
                      </span>
                    </div>
                    <div className="rounded-xl bg-white border border-slate-200/80 p-3 shadow-2xs space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span className="w-5 h-5 rounded-full bg-[#2F7CF6] text-white text-[9px] font-semibold flex items-center justify-center">
                            PA
                          </span>
                          <span className="text-[11px] font-semibold text-slate-800">
                            Team Review
                          </span>
                        </div>
                        <span className="text-[9.5px] text-slate-400">Just now</span>
                      </div>
                      <div className="border-l-2 border-[#2F7CF6] pl-2 text-[10.5px] italic text-slate-500">
                        &ldquo;Is everyone ready?&rdquo;
                      </div>
                      <div className="text-[11px] text-slate-700 font-medium">
                        Yes—ready to ship!
                      </div>
                    </div>
                  </div>
                ),
              },
              {
                title: "One-Click Export",
                desc: "Download clean Markdown (.md) or print-ready PDF documents anytime.",
                visual: (
                  <div className="h-44 rounded-2xl bg-[#F4F8FF] border border-slate-200/70 p-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                      <span className="inline-flex items-center gap-1.5 text-[#2F7CF6] font-semibold">
                        <Layers className="w-3.5 h-3.5" /> Export Document
                      </span>
                      <span>Portable</span>
                    </div>
                    <div className="space-y-2">
                      <div className="rounded-xl bg-white border border-slate-200/80 px-3 py-2.5 flex items-center justify-between shadow-2xs">
                        <div className="flex items-center gap-2">
                          <FileText className="w-3.5 h-3.5 text-[#2F7CF6]" />
                          <span className="text-[11.5px] font-semibold text-slate-800">
                            Markdown (.md)
                          </span>
                        </div>
                        <Download className="w-3.5 h-3.5 text-slate-400" />
                      </div>
                      <div className="rounded-xl bg-white border border-slate-200/80 px-3 py-2.5 flex items-center justify-between shadow-2xs">
                        <div className="flex items-center gap-2">
                          <FileText className="w-3.5 h-3.5 text-emerald-600" />
                          <span className="text-[11.5px] font-semibold text-slate-800">
                            Print-Ready PDF
                          </span>
                        </div>
                        <Download className="w-3.5 h-3.5 text-slate-400" />
                      </div>
                    </div>
                  </div>
                ),
              },
              {
                title: "Slash Block Menu (/)",
                desc: "Type / anywhere to insert headings, checklists, 3×3 tables, code blocks, or images.",
                visual: (
                  <div className="h-44 rounded-2xl bg-[#F4F8FF] border border-slate-200/70 p-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                      <span className="inline-flex items-center gap-1.5 text-[#2F7CF6] font-semibold">
                        <Command className="w-3.5 h-3.5" /> Insert Block
                      </span>
                      <kbd className="text-[10px] font-mono bg-white border border-slate-200/80 text-slate-600 px-1.5 py-0.5 rounded">
                        /
                      </kbd>
                    </div>
                    <div className="rounded-xl bg-white border border-slate-200/80 p-2 shadow-2xs space-y-1">
                      {[
                        { label: "Heading 1", key: "H1", active: true },
                        { label: "Checklist", key: "☑", active: false },
                        { label: "Table (3×3)", key: "⊞", active: false },
                        { label: "Code block", key: "</>", active: false },
                      ].map((row) => (
                        <div
                          key={row.label}
                          className={`rounded-lg px-2.5 py-1 flex items-center justify-between text-[10.5px] ${
                            row.active
                              ? "bg-[#EAF2FF] text-[#1D4ED8] font-semibold"
                              : "text-slate-600"
                          }`}
                        >
                          <span>{row.label}</span>
                          <span className="font-mono text-[9.5px] text-slate-400">{row.key}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ),
              },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-3xl bg-white border border-slate-200/80 p-5 flex flex-col justify-between hover:shadow-md transition-shadow"
              >
                <div className="mb-5">{item.visual}</div>
                <div className="px-1">
                  <h3 className="text-[16px] font-semibold text-[#0F172A]">{item.title}</h3>
                  <p className="mt-1.5 text-[13.5px] text-slate-500 leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 9. FAQ ACCORDION ("Questions, answered.")                          */}
      {/* ------------------------------------------------------------------ */}
      <section id="faq" className="py-20 sm:py-28 bg-white border-t border-slate-100">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12">
          <div className="lg:col-span-4">
            <p className="text-[12px] font-semibold uppercase tracking-widest text-slate-400 mb-2">
              FAQ
            </p>
            <h2 className="text-[32px] sm:text-[38px] font-semibold tracking-[-0.03em] leading-[1.12] text-[#0F172A]">
              Questions,
              <br />
              answered.
            </h2>
            <p className="mt-3 text-[13.5px] text-slate-500 leading-relaxed">
              Everything you need to know about how DocStream syncs, stores, and secures your
              documents.
            </p>
          </div>

          <div className="lg:col-span-8 divide-y divide-slate-200/80 border-t border-b border-slate-200/80">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q} className="py-4">
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full flex items-center justify-between gap-4 text-left py-1 cursor-pointer"
                  >
                    <span className="text-[15px] font-medium text-[#0F172A]">{item.q}</span>
                    <span className="w-6 h-6 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                      {isOpen ? <Minus className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    </span>
                  </button>
                  {isOpen && (
                    <p className="mt-2.5 text-[14px] text-slate-500 leading-relaxed pr-8">
                      {item.a}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 10. BOTTOM CTA BAND (Sky-Blue Gradient)                            */}
      {/* ------------------------------------------------------------------ */}
      <section
        className="py-20 sm:py-24"
        style={{
          background:
            "linear-gradient(180deg, #FFFFFF 0%, #DCEBFF 48%, #B7D7FE 100%)",
        }}
      >
        <div className="max-w-5xl mx-auto px-5 sm:px-8 grid grid-cols-1 md:grid-cols-12 gap-10 items-center">
          <div className="md:col-span-7 space-y-5">
            <p className="text-[12px] font-semibold uppercase tracking-widest text-slate-500">
              Get started
            </p>
            <h2 className="text-[32px] sm:text-[40px] font-semibold tracking-[-0.03em] leading-[1.12] text-[#0F172A]">
              Try DocStream. Write together in real time.
            </h2>
            <ul className="space-y-2 text-[14px] text-slate-700">
              <li className="flex items-center gap-2.5">
                <Check className="w-4 h-4 text-[#2F7CF6]" />
                Conflict-free CRDT sync across browsers
              </li>
              <li className="flex items-center gap-2.5">
                <Check className="w-4 h-4 text-[#2F7CF6]" />
                Full version history & one-click restore
              </li>
              <li className="flex items-center gap-2.5">
                <Check className="w-4 h-4 text-[#2F7CF6]" />
                Instant sharing with owner, editor & viewer roles
              </li>
            </ul>
          </div>

          <div className="md:col-span-5">
            <div className="rounded-3xl bg-white/95 backdrop-blur-md border border-white shadow-[0_24px_60px_-15px_rgba(15,23,42,0.16)] p-7 text-left space-y-5">
              <div className="w-10 h-10 rounded-2xl bg-[#EAF2FF] text-[#2F7CF6] flex items-center justify-center">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-[18px] font-semibold text-[#0F172A]">
                  Your workspace is ready.
                </h3>
                <p className="mt-1 text-[13px] text-slate-500">
                  Create your first collaborative document in seconds.
                </p>
              </div>
              <div className="space-y-2.5">
                <button
                  onClick={primaryAction}
                  className="w-full rounded-full bg-[#2F7CF6] hover:bg-[#2563EB] text-white text-[14px] font-medium py-3 shadow-sm transition-colors cursor-pointer"
                >
                  {isAuthenticated ? "Open Workspace" : "Get Started"}
                </button>
                <button
                  onClick={onWatchDemo}
                  className="w-full rounded-full bg-white hover:bg-slate-50 text-[#0F172A] border border-slate-200 text-[14px] font-medium py-3 transition-colors cursor-pointer"
                >
                  Watch live demo
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 11. FOOTER + OVERSIZED BRAND WORDMARK                              */}
      {/* ------------------------------------------------------------------ */}
      <footer className="bg-[#F8FAFC] border-t border-slate-200/80 pt-14 pb-8 overflow-hidden">
        <div className="max-w-6xl mx-auto px-5 sm:px-8">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-10 border-b border-slate-200/80">
            <div className="flex items-center gap-2.5">
              <DocStreamLogo size="sm" />
              <span className="text-slate-400 text-sm ml-2">
                Real-time collaborative documents.
              </span>
            </div>
            <div className="text-xs text-slate-400">
              Built with Go, CRDTs, Redis & Next.js
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-8 py-10 text-[13px]">
            <div className="space-y-2.5">
              <div className="font-semibold text-[#0F172A]">Product</div>
              <div className="flex flex-col gap-2 text-slate-500">
                <a href="#features" className="hover:text-[#0F172A]">Features</a>
                <a href="#workspace" className="hover:text-[#0F172A]">Workspace</a>
                <a href="#workflow" className="hover:text-[#0F172A]">How it works</a>
                <a href="#faq" className="hover:text-[#0F172A]">FAQ</a>
              </div>
            </div>
            <div className="space-y-2.5">
              <div className="font-semibold text-[#0F172A]">Capabilities</div>
              <div className="flex flex-col gap-2 text-slate-500">
                <a href="#capabilities" className="hover:text-[#0F172A]">Live Cursors</a>
                <a href="#capabilities" className="hover:text-[#0F172A]">CRDT Sync</a>
                <a href="#capabilities" className="hover:text-[#0F172A]">Version History</a>
                <a href="#capabilities" className="hover:text-[#0F172A]">Export</a>
              </div>
            </div>
            <div className="space-y-2.5">
              <div className="font-semibold text-[#0F172A]">Workflows</div>
              <div className="flex flex-col gap-2 text-slate-500">
                <button onClick={primaryAction} className="text-left hover:text-[#0F172A] cursor-pointer">
                  {isAuthenticated ? "Open Workspace" : "Get Started"}
                </button>
                <a href="#workspace" className="hover:text-[#0F172A]">Templates</a>
                <a href="#capabilities" className="hover:text-[#0F172A]">Color Styles</a>
                <button onClick={onWatchDemo} className="text-left hover:text-[#0F172A] cursor-pointer">
                  Live Demo
                </button>
              </div>
            </div>
            <div className="space-y-2.5">
              <div className="font-semibold text-[#0F172A]">Architecture</div>
              <div className="flex flex-col gap-2 text-slate-500">
                <span>WebSocket Hub</span>
                <span>Redis Pub/Sub</span>
                <span>PostgreSQL Ops Log</span>
              </div>
            </div>
          </div>

          {/* Oversized Brand Wordmark */}
          <div className="pt-4 select-none text-center">
            <div className="text-[18vw] sm:text-[13vw] lg:text-[150px] font-bold tracking-[-0.05em] leading-[0.88] text-[#0F172A]">
              DocStream
            </div>
            <p className="mt-6 text-[12px] text-slate-400">
              © {new Date().getFullYear()} DocStream. All rights reserved.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
