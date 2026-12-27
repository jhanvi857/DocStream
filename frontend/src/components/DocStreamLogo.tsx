"use client";

import React from "react";

interface DocStreamLogoProps {
  size?: "sm" | "md";
  showText?: boolean;
  className?: string;
}

export default function DocStreamLogo({
  size = "md",
  showText = true,
  className = "",
}: DocStreamLogoProps) {
  const boxClass = size === "sm" ? "w-7 h-7 rounded-lg" : "w-8 h-8 rounded-xl";
  const iconSize = size === "sm" ? 14 : 16;
  const textClass =
    size === "sm"
      ? "font-semibold text-[15px] tracking-tight text-[#0F172A]"
      : "font-semibold text-[16px] tracking-tight text-[#0F172A]";

  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <span
        className={`${boxClass} bg-gradient-to-br from-[#3B82F6] to-[#1D4ED8] text-white flex items-center justify-center shadow-xs shrink-0`}
      >
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M14 3v5h5"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M9 12h6M9 16h4"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </svg>
      </span>
      {showText && <span className={textClass}>DocStream</span>}
    </span>
  );
}
