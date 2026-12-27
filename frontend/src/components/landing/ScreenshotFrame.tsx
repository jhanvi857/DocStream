"use client";

import React, { useState } from "react";

interface ScreenshotFrameProps {
  src: string;
  alt: string;
  className?: string;
  imgClassName?: string;
  fallback: React.ReactNode;
}

/**
 * Renders a real screenshot from /assets/screenshots/* when available,
 * and gracefully falls back to a crisp UI preview if the file hasn't been added yet.
 */
export default function ScreenshotFrame({
  src,
  alt,
  className = "",
  imgClassName = "w-full h-full object-contain",
  fallback,
}: ScreenshotFrameProps) {
  const [hasError, setHasError] = useState(false);

  if (hasError) {
    return <div className={className}>{fallback}</div>;
  }

  return (
    <div className={className}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        className={imgClassName}
        onError={() => setHasError(true)}
      />
    </div>
  );
}
