"use client";

import React, { useState } from "react";
import Image from "next/image";

type FallbackVariant = "arch" | "feather" | "mountain" | "leaf" | "plant" | "grain";

interface AssetImageProps {
  src: string;
  alt: string;
  variant: FallbackVariant;
  className?: string;
  imgClassName?: string;
  priority?: boolean;
  sizes?: string;
}

export default function AssetImage({
  src,
  alt,
  variant,
  className = "",
  imgClassName = "object-cover",
  priority = false,
  sizes = "(max-width: 768px) 100vw, 50vw",
}: AssetImageProps) {
  const [failed, setFailed] = useState(false);

  if (!failed) {
    return (
      <div className={`relative overflow-hidden ${className}`}>
        <Image
          src={src}
          alt={alt}
          fill
          sizes={sizes}
          priority={priority}
          loading={priority ? "eager" : "lazy"}
          onError={() => setFailed(true)}
          className={imgClassName}
        />
      </div>
    );
  }

  return (
    <div
      aria-label={alt}
      role="img"
      className={`relative overflow-hidden ${className}`}
    >
      {/* Rich layered radial gradients + blur + grain + soft inner shadow */}
      {variant === "arch" && (
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_22%,rgba(217,196,174,0.45)_0%,rgba(128,104,88,0.40)_42%,rgba(37,48,42,0.95)_100%)] shadow-[inset_0_0_50px_rgba(37,48,42,0.6)]">
          <div className="absolute inset-0 bg-grain opacity-60" />
          <svg
            viewBox="0 0 320 420"
            className="absolute inset-0 h-full w-full opacity-35"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M0 310 Q90 250 175 290 T320 270 L320 420 L0 420 Z"
              fill="rgba(26,15,13,0.65)"
            />
            <path
              d="M0 350 Q120 300 220 340 T320 325 L320 420 L0 420 Z"
              fill="rgba(26,15,13,0.85)"
            />
            <circle cx="160" cy="125" r="46" fill="rgba(243,233,228,0.28)" />
          </svg>
        </div>
      )}

      {variant === "mountain" && (
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_60%_25%,rgba(217,196,174,0.45)_0%,rgba(128,104,88,0.35)_48%,rgba(37,37,34,0.88)_100%)] shadow-[inset_0_0_40px_rgba(37,48,42,0.45)]">
          <div className="absolute inset-0 bg-grain opacity-50" />
          <svg
            viewBox="0 0 320 360"
            className="absolute inset-0 h-full w-full opacity-40"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M0 280 L85 180 L155 245 L235 160 L320 260 L320 360 L0 360 Z"
              fill="rgba(26,15,13,0.55)"
            />
            <path
              d="M0 315 L110 230 L195 290 L275 215 L320 295 L320 360 L0 360 Z"
              fill="rgba(26,15,13,0.8)"
            />
          </svg>
        </div>
      )}

      {variant === "feather" && (
        <div className="absolute inset-0 flex items-center justify-center">
          <svg
            viewBox="0 0 180 260"
            className="h-full w-full drop-shadow-[0_18px_28px_rgba(0,0,0,0.45)]"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="featherGrad" x1="20" y1="20" x2="150" y2="240" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#EFEBE0" stopOpacity="0.92" />
                <stop offset="50%" stopColor="#E8A598" stopOpacity="0.82" />
                <stop offset="100%" stopColor="#E0A458" stopOpacity="0.9" />
              </linearGradient>
            </defs>
            <path
              d="M142 18C96 30 56 76 46 138C42 162 46 184 56 202L26 244L34 250L64 208C86 196 112 170 128 134C144 98 150 56 142 18Z"
              fill="url(#featherGrad)"
            />
            <path
              d="M138 24C110 88 78 154 32 246"
              stroke="#2A1814"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeOpacity="0.55"
            />
          </svg>
        </div>
      )}

      {(variant === "leaf" || variant === "plant") && (
        <div className="absolute inset-0 flex items-center justify-center">
          <svg
            viewBox="0 0 160 160"
            className="h-full w-full opacity-75"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="leafGrad" x1="10" y1="10" x2="150" y2="150" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#E0A458" stopOpacity="0.55" />
                <stop offset="100%" stopColor="#E8A598" stopOpacity="0.22" />
              </linearGradient>
            </defs>
            <path
              d="M140 16C84 22 40 62 32 118C74 114 118 84 140 16Z"
              fill="url(#leafGrad)"
            />
            <path
              d="M108 78C74 88 46 110 28 142C62 140 94 118 108 78Z"
              fill="url(#leafGrad)"
            />
          </svg>
        </div>
      )}

      {variant === "grain" && (
        <div className="absolute inset-0 bg-grain opacity-70" />
      )}
    </div>
  );
}
