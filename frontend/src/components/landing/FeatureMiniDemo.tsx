"use client";

import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { RotateCcw, Check } from "lucide-react";

interface FeatureMiniDemoProps {
  activeId: string;
  reducedMotion: boolean;
}

const easeCurve = [0.22, 1, 0.36, 1] as const;

export default function FeatureMiniDemo({ activeId, reducedMotion }: FeatureMiniDemoProps) {
  // 1. Version History mini-demo state
  const [selectedVer, setSelectedVer] = useState(0);
  const [restored, setRestored] = useState(false);

  // 2. Themes mini-demo state
  const [swatch, setSwatch] = useState<"paper" | "linen" | "evening">("paper");

  // 3. Presence mini-demo cursor coordinates
  const [presenceTick, setPresenceTick] = useState(0);
  useEffect(() => {
    if (activeId !== "presence" || reducedMotion) return;
    const id = window.setInterval(() => setPresenceTick((t) => (t + 1) % 3), 1800);
    return () => window.clearInterval(id);
  }, [activeId, reducedMotion]);

  const presenceCoords = [
    [
      { name: "Alex", color: "#78816D", x: 36, y: 34 },
      { name: "Riya", color: "#B7791F", x: 185, y: 78 },
      { name: "Daniel", color: "#5B7B9A", x: 112, y: 122 },
    ],
    [
      { name: "Alex", color: "#78816D", x: 140, y: 40 },
      { name: "Riya", color: "#B7791F", x: 64, y: 92 },
      { name: "Daniel", color: "#5B7B9A", x: 210, y: 108 },
    ],
    [
      { name: "Alex", color: "#78816D", x: 78, y: 66 },
      { name: "Riya", color: "#B7791F", x: 196, y: 42 },
      { name: "Daniel", color: "#5B7B9A", x: 48, y: 116 },
    ],
  ][reducedMotion ? 0 : presenceTick];

  const swatchStyles = {
    paper: { bg: "bg-[#FFFFFF]", card: "bg-[#FAFBFC] border-[#E5E7EB] text-[#111827]", muted: "text-[#6B7280]" },
    linen: { bg: "bg-[#FAFBFC]", card: "bg-[#FFFFFF] border-[#E5E7EB] text-[#111827]", muted: "text-[#6B7280]" },
    evening: { bg: "bg-[#111827]", card: "bg-[#1F2937] border-white/15 text-[#F9FAFB]", muted: "text-[#9CA3AF]" },
  }[swatch];

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={activeId}
        initial={reducedMotion ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
        transition={{ duration: 0.25, ease: easeCurve }}
        className="w-full"
      >
        {/* 01: Real-time Collaboration */}
        {activeId === "collab" && (
          <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-4 sm:p-5">
            <div className="flex items-center justify-between mb-3">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.12em] text-[#4FA39A]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#4FA39A]" />
                CRDT LIVE MERGE
              </span>
              <div className="flex -space-x-1.5">
                <span className="h-5 w-5 rounded-full bg-[#78816D] text-white text-[9px] font-semibold flex items-center justify-center ring-2 ring-[#FAFBFC]">
                  AL
                </span>
                <span className="h-5 w-5 rounded-full bg-[#B7791F] text-white text-[9px] font-semibold flex items-center justify-center ring-2 ring-[#FAFBFC]">
                  RS
                </span>
              </div>
            </div>
            <div className="rounded-lg bg-white border border-[#E5E7EB] p-4 space-y-2.5">
              <div className="font-serif-display text-lg text-[#252522]">
                Architecture Overview
              </div>
              <p className="font-serif-body text-xs sm:text-sm text-[#252522] leading-relaxed">
                Every character carries a unique logical clock{" "}
                <span className="relative inline-flex items-center mx-0.5">
                  <span className="h-3.5 w-0.5 bg-[#78816D]" />
                  <span className="ml-0.5 rounded px-1 py-0.2 bg-[#78816D] text-white font-sans text-[9px] font-medium">
                    Alex
                  </span>
                </span>{" "}
                so concurrent edits merge{" "}
                <span className="relative inline-flex items-center mx-0.5">
                  <span className="h-3.5 w-0.5 bg-[#B7791F]" />
                  <span className="ml-0.5 rounded px-1 py-0.2 bg-[#B7791F] text-white font-sans text-[9px] font-medium">
                    Riya
                  </span>
                </span>{" "}
                without conflict.
              </p>
            </div>
          </div>
        )}

        {/* 02: Version History */}
        {activeId === "history" && (
          <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-4 grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-5 space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Today
              </div>
              {[
                { time: "2:32 PM", author: "Edited by you", snippet: "Finalized Q4 roadmap & CRDT sync notes." },
                { time: "1:18 PM", author: "Edited by Alex", snippet: "Added distributed systems architecture." },
              ].map((item, idx) => (
                <button
                  key={item.time}
                  type="button"
                  onClick={() => {
                    setSelectedVer(idx);
                    setRestored(false);
                  }}
                  className={`w-full text-left rounded-lg border p-2.5 transition-colors cursor-pointer ${selectedVer === idx
                    ? "bg-white border-[#7A2E3A]/45 shadow-xs"
                    : "bg-transparent border-transparent hover:bg-white/60"
                    }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#111827]">{item.time}</span>
                    {selectedVer === idx && (
                      <span
                        onClick={(e) => {
                          e.stopPropagation();
                          setRestored(true);
                        }}
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold text-white ${restored ? "bg-[#78816D]" : "bg-[#7A2E3A]"
                          }`}
                      >
                        {restored ? <Check className="h-2.5 w-2.5" /> : <RotateCcw className="h-2.5 w-2.5" />}
                        {restored ? "Restored" : "Restore"}
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-[#6B7280] mt-0.5">{item.author}</div>
                </button>
              ))}
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280] pt-1">
                Yesterday
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedVer(2);
                  setRestored(false);
                }}
                className={`w-full text-left rounded-lg border p-2.5 transition-colors cursor-pointer ${selectedVer === 2 ? "bg-white border-[#7A2E3A]/45 shadow-xs" : "bg-transparent border-transparent hover:bg-white/60"
                  }`}
              >
                <div className="text-xs font-semibold text-[#111827]">6:42 PM</div>
                <div className="text-[10px] text-[#6B7280]">Initial outline</div>
              </button>
            </div>

            <div className="sm:col-span-7 rounded-lg bg-white border border-[#E5E7EB] p-4 flex flex-col justify-between">
              <div>
                <div className="text-[9px] font-mono uppercase tracking-wider text-[#7A2E3A] mb-1">
                  SNAPSHOT PREVIEW
                </div>
                <div className="font-serif-display text-base text-[#111827] mb-2">
                  Research Notes
                </div>
                <p className="font-serif-body text-xs text-[#6B7280] leading-relaxed">
                  {selectedVer === 0
                    ? "Finalized Q4 roadmap & CRDT sync notes."
                    : selectedVer === 1
                      ? "Added distributed systems architecture."
                      : "Initial outline and section headings."}
                </p>
              </div>
              <div className="text-[10px] text-[#7A2E3A] font-medium mt-4">
                Instant point-in-time recovery
              </div>
            </div>
          </div>
        )}

        {/* 03: Presence */}
        {activeId === "presence" && (
          <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="text-[10px] font-mono uppercase tracking-[0.12em] text-[#7A2E3A]">
                ACTIVE CURSORS
              </span>
              <div className="flex -space-x-1.5">
                {presenceCoords.map((p) => (
                  <span
                    key={p.name}
                    className="h-5 w-5 rounded-full text-white text-[9px] font-semibold flex items-center justify-center ring-2 ring-[#FAFBFC]"
                    style={{ backgroundColor: p.color }}
                  >
                    {p.name.slice(0, 2).toUpperCase()}
                  </span>
                ))}
              </div>
            </div>
            <div className="relative h-40 rounded-lg bg-white border border-[#E5E7EB] p-4 overflow-hidden">
              <div className="space-y-2 opacity-55">
                <div className="h-2.5 w-3/4 rounded bg-[#E5E7EB]" />
                <div className="h-2.5 w-full rounded bg-[#E5E7EB]" />
                <div className="h-2.5 w-5/6 rounded bg-[#E5E7EB]" />
                <div className="h-2.5 w-2/3 rounded bg-[#E5E7EB]" />
              </div>
              {presenceCoords.map((p) => (
                <motion.div
                  key={p.name}
                  animate={{ x: p.x, y: p.y }}
                  transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 260, damping: 24 }}
                  className="absolute top-0 left-0 pointer-events-none"
                >
                  <div className="w-0.5 h-4 rounded-full" style={{ backgroundColor: p.color }} />
                  <div
                    className="mt-0.5 rounded px-1.5 py-0.5 text-[9px] font-medium text-white shadow-xs whitespace-nowrap"
                    style={{ backgroundColor: p.color }}
                  >
                    {p.name}
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        )}

        {/* 04: Themes */}
        {activeId === "themes" && (
          <div className={`rounded-xl border border-[#E5E7EB] p-4 transition-colors duration-300 ${swatchStyles.bg}`}>
            <div className="flex items-center justify-between mb-3">
              <span className={`text-[10px] font-mono uppercase tracking-[0.12em] ${swatchStyles.muted}`}>
                LIVE THEME PREVIEW
              </span>
              <div className="flex items-center gap-2">
                {[
                  { id: "paper" as const, label: "Pure White", hex: "#FFFFFF" },
                  { id: "linen" as const, label: "Soft Gray", hex: "#FAFBFC" },
                  { id: "evening" as const, label: "Evening", hex: "#111827" },
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSwatch(s.id)}
                    aria-label={`Preview ${s.label} theme`}
                    title={s.label}
                    className={`h-5 w-5 rounded-full border transition-transform cursor-pointer ${swatch === s.id ? "ring-2 ring-[#7A2E3A] scale-110 border-white" : "border-[#6B7280]/40"
                      }`}
                    style={{ backgroundColor: s.hex }}
                  />
                ))}
              </div>
            </div>
            <div className={`rounded-lg border p-4 transition-colors duration-300 ${swatchStyles.card}`}>
              <div className="font-serif-display text-lg mb-1.5">
                Designed for every hour
              </div>
              <p className={`font-serif-body text-xs leading-relaxed ${swatchStyles.muted}`}>
                Switch effortlessly between warm cream paper during the day and low-glare evening tones at night.
              </p>
            </div>
          </div>
        )}
      </motion.div>
    </AnimatePresence>
  );
}
