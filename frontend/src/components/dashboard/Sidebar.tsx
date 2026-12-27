"use client";

import React from "react";
import { FileText, Users, Star, Trash2, Plus, HardDrive, Folder, BookOpen, User } from "lucide-react";
import DocStreamLogo from "../DocStreamLogo";

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  favoritesCount: number;
  trashCount: number;
  sharedCount: number;
  myDocsCount: number;
  isOpen: boolean;
  onClose: () => void;
  storageUsedBytes: number;
  onCreateDoc?: () => void;
  onSelectCollection?: (query: string) => void;
}

export default function Sidebar({
  activeTab,
  setActiveTab,
  favoritesCount,
  trashCount,
  sharedCount,
  myDocsCount,
  isOpen,
  onClose,
  storageUsedBytes,
  onCreateDoc,
  onSelectCollection,
}: SidebarProps) {
  const menuItems = [
    { id: "mydocs", label: "My documents", icon: FileText, count: myDocsCount },
    { id: "shared", label: "Shared with me", icon: Users, count: sharedCount },
    { id: "favorites", label: "Favorites", icon: Star, count: favoritesCount },
    { id: "trash", label: "Trash", icon: Trash2, count: trashCount },
  ];

  const formatBytes = (bytes: number, decimals = 1) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    const val = bytes / Math.pow(k, i);
    return `${val.toFixed(dm)} ${sizes[i]}`;
  };

  const limitBytes = 10 * 1024 * 1024;
  const percentage = Math.min((storageUsedBytes / limitBytes) * 100, 100);
  const formattedUsed = formatBytes(storageUsedBytes);
  const formattedLimit = formatBytes(limitBytes);

  return (
    <>
      {/* Mobile Drawer Overlay */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-ink/40 backdrop-blur-xs lg:hidden transition-opacity duration-300"
        />
      )}

      {/* Sidebar Container */}
      <aside
        className={`fixed top-0 bottom-0 left-0 z-40 flex w-60 flex-col border-r border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] px-4 py-5 transition-transform duration-300 ease-in-out lg:translate-x-0 ${isOpen ? "translate-x-0" : "-translate-x-full lg:static lg:flex"
          }`}
      >
        {/* Brand Header */}
        <div className="px-2 pb-5">
          <DocStreamLogo />
        </div>

        {/* Primary "+ New document" CTA */}
        {onCreateDoc && (
          <button
            type="button"
            onClick={() => {
              onCreateDoc();
              onClose();
            }}
            className="w-full flex items-center justify-center gap-2 rounded-full bg-[#2F7CF6] hover:bg-[#2563EB] text-white px-4 py-2.5 text-xs font-semibold shadow-[0_6px_18px_rgba(47,124,246,0.24)] transition-all hover:-translate-y-0.5 active:scale-[0.98] mb-6 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>New document</span>
          </button>
        )}

        {/* Navigation Menu */}
        <div className="space-y-1">
          {menuItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  onClose();
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer ${isActive
                  ? "bg-[#EAF2FF] text-[#1D4ED8] font-semibold border border-[#BFDBFE]/60"
                  : "text-[#64748B] hover:bg-white hover:text-[#0F172A] font-medium"
                  }`}
              >
                <div className="flex items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${isActive ? "text-[#2F7CF6]" : "text-[#64748B]"
                      }`}
                  />
                  <span>{item.label}</span>
                </div>
                {item.count > 0 && (
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${isActive ? "bg-white text-[#1D4ED8]" : "text-[#64748B]"
                      }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Collections */}
        <div className="mt-6 pt-5 border-t border-[#E2E8F0] space-y-1">
          <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
            Collections
          </div>
          {[
            { label: "Research", query: "research", icon: BookOpen },
            { label: "Projects", query: "product", icon: Folder },
            { label: "Personal", query: "personal", icon: User },
          ].map((col) => {
            const ColIcon = col.icon;
            return (
              <button
                key={col.label}
                type="button"
                onClick={() => {
                  setActiveTab("mydocs");
                  onSelectCollection?.(col.query);
                  onClose();
                }}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs font-medium text-[#64748B] hover:bg-white hover:text-[#0F172A] transition-colors cursor-pointer"
              >
                <ColIcon className="h-3.5 w-3.5 text-[#64748B]" />
                <span>{col.label}</span>
              </button>
            );
          })}
        </div>

        {/* Bottom Storage Bar */}
        <div className="border-t border-[#E2E8F0] pt-4 mt-auto">
          <div className="px-1">
            <div className="flex items-center justify-between text-[10px] font-medium text-[#64748B] mb-1.5">
              <span className="flex items-center gap-1">
                <HardDrive className="h-3 w-3" /> Storage
              </span>
              <span className="font-mono">{formattedUsed} / {formattedLimit}</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#E2E8F0] overflow-hidden">
              <div
                className="h-full bg-[#2F7CF6] rounded-full transition-all duration-300"
                style={{ width: `${percentage}%` }}
              />
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
