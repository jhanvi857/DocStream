"use client";

import React, { useState } from "react";
import { Search, Bell, Plus, Menu, Globe, LogOut } from "lucide-react";
import { getEmail, logout } from "@/lib/api";
import DocStreamLogo from "../DocStreamLogo";

interface HeaderProps {
  onMenuToggle: () => void;
  onCreateDoc: () => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  onGoHome: () => void;
}

export default function Header({
  onMenuToggle,
  onCreateDoc,
  searchQuery,
  setSearchQuery,
  onGoHome,
}: HeaderProps) {
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);

  const notifications: Array<{ id: number; text: string; time: string; read: boolean }> = [];

  const email = getEmail() || "you@company.com";
  const initials = email.substring(0, 2).toUpperCase();

  const handleSignOut = () => {
    logout();
    if (typeof window !== "undefined") {
      window.location.href = "/";
    }
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b border-border bg-paper/90 backdrop-blur-md px-4 sm:px-8 select-none">
      {/* Left: Mobile hamburger & brand */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onMenuToggle}
          aria-label="Open workspace menu"
          className="rounded-lg p-1.5 text-muted hover:bg-linen hover:text-ink lg:hidden cursor-pointer"
        >
          <Menu className="h-5 w-5" />
        </button>

        <button
          type="button"
          onClick={onGoHome}
          className="flex items-center gap-2 cursor-pointer lg:hidden"
        >
          <DocStreamLogo size="sm" />
        </button>
      </div>

      {/* Center/Left: Search Documents */}
      <div className="mx-2 sm:mx-0 flex max-w-md flex-1 items-center gap-2 rounded-xl bg-linen/70 border border-border px-3 py-2 focus-within:border-terracotta focus-within:bg-canvas transition-colors">
        <Search className="h-4 w-4 text-muted shrink-0" />
        <input
          type="text"
          placeholder="Search documents..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full bg-transparent text-xs text-ink outline-hidden placeholder:text-muted"
        />
        {searchQuery ? (
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            className="text-[10px] font-medium text-muted hover:text-ink cursor-pointer"
          >
            Clear
          </button>
        ) : (
          <kbd className="hidden sm:inline-block font-mono text-[10px] text-muted bg-canvas px-1.5 py-0.5 rounded border border-border">
            ⌘ K
          </kbd>
        )}
      </div>

      {/* Right: Mobile Create, Notifications, Avatar */}
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onCreateDoc}
          aria-label="Create new document"
          className="lg:hidden inline-flex items-center gap-1 rounded-full bg-[#2F7CF6] hover:bg-[#2563EB] text-white px-3.5 py-1.5 text-xs font-semibold shadow-xs cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">New</span>
        </button>

        {/* Notifications */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setShowNotifications(!showNotifications);
              setShowProfileMenu(false);
            }}
            aria-label="Notifications"
            className={`relative rounded-xl p-2 text-muted hover:bg-linen hover:text-ink transition-colors cursor-pointer ${showNotifications ? "bg-linen text-ink" : ""
              }`}
          >
            <Bell className="h-4 w-4" />
            <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-terracotta" />
          </button>

          {showNotifications && (
            <div className="absolute right-0 mt-2 w-72 rounded-xl border border-border bg-canvas p-2 shadow-xl z-50">
              <div className="flex items-center justify-between border-b border-border px-3 py-2">
                <span className="text-xs font-semibold text-ink">Notifications</span>
              </div>
              <div className="divide-y divide-border">
                {notifications.length === 0 ? (
                  <p className="p-4 text-center text-[11px] text-muted">No new notifications</p>
                ) : (
                  notifications.map((n) => (
                    <div key={n.id} className="p-2.5 hover:bg-paper rounded-lg flex flex-col gap-0.5">
                      <p className={`text-[11px] leading-snug ${n.read ? "text-muted" : "text-ink font-medium"}`}>
                        {n.text}
                      </p>
                      <span className="text-[10px] text-muted">{n.time}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* User Avatar */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setShowProfileMenu(!showProfileMenu);
              setShowNotifications(false);
            }}
            aria-label="Account menu"
            className="flex items-center rounded-full ring-2 ring-border hover:ring-terracotta/50 transition-all p-0.5 cursor-pointer"
          >
            <div className="h-7 w-7 rounded-full bg-[#2F7CF6] text-white font-semibold text-[10px] flex items-center justify-center leading-none select-none shadow-2xs">
              {initials}
            </div>
          </button>

          {showProfileMenu && (
            <div className="absolute right-0 mt-2 w-52 rounded-xl border border-border bg-canvas p-1.5 shadow-xl z-50">
              <div className="px-3 py-2 border-b border-border mb-1">
                <p className="text-xs font-semibold text-ink">{email.split("@")[0]}</p>
                <p className="text-[10px] text-muted truncate">{email}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowProfileMenu(false);
                  onGoHome();
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-muted hover:bg-paper hover:text-ink rounded-lg transition-colors cursor-pointer"
              >
                <Globe className="h-3.5 w-3.5" />
                <span>Go to Landing Page</span>
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-danger hover:bg-danger/10 rounded-lg transition-colors border-t border-border mt-1 pt-2 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
