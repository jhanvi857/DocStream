"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Play,
  Users,
  History,
  Sparkles,
  Palette,
  MessageSquare,
  Zap,
  Image as ImageIcon,
  Command,
  Download,
} from "lucide-react";
import AssetImage from "./AssetImage";
import FeatureMiniDemo from "./FeatureMiniDemo";

interface LandingPageProps {
  isAuthenticated: boolean;
  onGoToDashboard: () => void;
  onGetStarted: () => void;
  onWatchDemo: () => void;
}

const FEATURES = [
  {
    id: "collab",
    num: "01",
    title: "Real-time Collaboration",
    description:
      "Write together in the same document with conflict-free CRDT sync. Every keystroke merges cleanly across browsers.",
    icon: Users,
    accent: "#78816D",
  },
  {
    id: "history",
    num: "02",
    title: "Version History",
    description:
      "Browse a grouped Today and Yesterday timeline of edits, preview snapshots, and restore any point in one click.",
    icon: History,
    accent: "#B7791F",
  },
  {
    id: "presence",
    num: "03",
    title: "Presence",
    description:
      "See live colored collaborator cursors, an animated online avatar stack, and inline comment discussions.",
    icon: Sparkles,
    accent: "#5B7B9A",
  },
  {
    id: "themes",
    num: "04",
    title: "Themes",
    description:
      "Switch smoothly between warm cream paper and low-glare evening tones tailored for long-form writing.",
    icon: Palette,
    accent: "#E0A458",
  },
];

// Clean 8s loop state machine for dual-cursor typing ("Together, we write " + "a better tomorrow.")
const ALEX_TARGET = "Together, we write ";
const RIYA_TARGET = "a better tomorrow.";

export default function LandingPage({
  isAuthenticated,
  onGoToDashboard,
  onGetStarted,
  onWatchDemo,
}: LandingPageProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  const previewCardRef = useRef<HTMLDivElement>(null);
  const keyFeaturesBandRef = useRef<HTMLElement>(null);
  const featuresPinRef = useRef<HTMLElement>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const ctaRef = useRef<HTMLElement>(null);
  const ctaSpotlightRef = useRef<HTMLDivElement>(null);
  const magneticBtnRef = useRef<HTMLButtonElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lenisRef = useRef<any>(null);

  const [scrolled, setScrolled] = useState(false);
  const [activeFeature, setActiveFeature] = useState(0);
  const [showCommentBubble, setShowCommentBubble] = useState(false);
  const [typingTick, setTypingTick] = useState(0);

  const reducedMotion = useSyncExternalStore(
    (onStoreChange) => {
      if (typeof window === "undefined") return () => { };
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      mq.addEventListener("change", onStoreChange);
      return () => mq.removeEventListener("change", onStoreChange);
    },
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false
  );

  // Navbar scroll threshold (80px)
  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 80);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Comment bubble after 1.5s & 8s-loop typing state machine (80 ticks * 100ms = 8000ms)
  useEffect(() => {
    const bubbleTimer = window.setTimeout(() => {
      setShowCommentBubble(true);
    }, reducedMotion ? 0 : 1500);

    if (reducedMotion) {
      return () => window.clearTimeout(bubbleTimer);
    }

    const interval = window.setInterval(() => {
      setTypingTick((t) => (t + 1) % 80);
    }, 100);

    return () => {
      window.clearTimeout(bubbleTimer);
      window.clearInterval(interval);
    };
  }, [reducedMotion]);

  // Dynamic import of Lenis + GSAP + ScrollTrigger ONLY on landing route
  useEffect(() => {
    if (typeof window === "undefined" || reducedMotion) return;
    const isMobile = window.innerWidth < 768;

    let ctx: { revert: () => void } | null = null;
    let rafId = 0;
    let destroyed = false;

    const initAnimations = async () => {
      const [{ default: Lenis }, gsapModule, scrollTriggerModule] = await Promise.all([
        import("lenis"),
        import("gsap"),
        import("gsap/ScrollTrigger"),
      ]);
      if (destroyed) return;

      const gsap = gsapModule.default;
      const ScrollTrigger = scrollTriggerModule.ScrollTrigger;
      gsap.registerPlugin(ScrollTrigger);

      const lenis = new Lenis({ lerp: 0.1, smoothWheel: true });
      lenisRef.current = lenis;
      lenis.on("scroll", ScrollTrigger.update);

      const raf = (time: number) => {
        lenis.raf(time);
        rafId = requestAnimationFrame(raf);
      };
      rafId = requestAnimationFrame(raf);

      ctx = gsap.context(() => {
        // Hero word-by-word reveal
        gsap.from(".hero-word", {
          y: 24,
          opacity: 0,
          duration: 0.7,
          stagger: 0.08,
          ease: "power3.out",
          clearProps: "transform",
        });

        gsap.from(".hero-italic-word", {
          y: 24,
          opacity: 0,
          duration: 0.8,
          delay: 0.34,
          ease: "power3.out",
          clearProps: "transform",
        });

        gsap.from(".hero-sub-reveal", {
          y: 16,
          opacity: 0,
          duration: 0.65,
          delay: 0.42,
          stagger: 0.08,
          ease: "power3.out",
          clearProps: "transform",
        });

        // "5 online" avatars pop-in spring
        gsap.from(".online-avatar-pop", {
          scale: 0.4,
          opacity: 0,
          duration: 0.5,
          delay: 0.55,
          stagger: 0.06,
          ease: "back.out(1.7)",
        });

        if (!isMobile) {
          // Preview card rises & straightens from tilt on scroll
          if (previewCardRef.current) {
            gsap.fromTo(
              previewCardRef.current,
              { rotateX: 8, rotateY: -5, rotateZ: -2, y: 0 },
              {
                rotateX: 0,
                rotateY: 0,
                rotateZ: 0,
                y: -22,
                ease: "none",
                scrollTrigger: {
                  trigger: previewCardRef.current,
                  start: "top 85%",
                  end: "bottom 25%",
                  scrub: true,
                },
              }
            );
          }

          // Pinned Features scroll scene (no dead space below)
          if (featuresPinRef.current) {
            ScrollTrigger.create({
              trigger: featuresPinRef.current,
              start: "top top",
              end: "+=1200",
              pin: true,
              scrub: 0.4,
              onUpdate: (self) => {
                const idx = Math.min(
                  FEATURES.length - 1,
                  Math.floor(self.progress * FEATURES.length)
                );
                setActiveFeature(idx);
              },
            });
          }

          // Workspace dual-arch parallax
          if (workspaceRef.current) {
            gsap.to(".ws-arch-slow", {
              y: -34,
              ease: "none",
              scrollTrigger: {
                trigger: workspaceRef.current,
                start: "top bottom",
                end: "bottom top",
                scrub: true,
              },
            });
            gsap.to(".ws-arch-fast", {
              y: -68,
              ease: "none",
              scrollTrigger: {
                trigger: workspaceRef.current,
                start: "top bottom",
                end: "bottom top",
                scrub: true,
              },
            });
          }
        }

        // Section headings reveal line by line
        gsap.from(".ws-line-reveal", {
          y: 20,
          opacity: 0,
          duration: 0.65,
          stagger: 0.1,
          ease: "power3.out",
          scrollTrigger: {
            trigger: workspaceRef.current,
            start: "top 78%",
            once: true,
          },
        });

        // Final CTA scale-up reveal + pill stagger
        if (ctaRef.current) {
          gsap.from(".cta-scale-reveal", {
            scale: 0.96,
            opacity: 0,
            duration: 0.65,
            ease: "power3.out",
            scrollTrigger: {
              trigger: ctaRef.current,
              start: "top 82%",
              once: true,
            },
          });
          gsap.from(".cta-pill-reveal", {
            y: 16,
            opacity: 0,
            duration: 0.55,
            stagger: 0.08,
            delay: 0.15,
            ease: "power3.out",
            scrollTrigger: {
              trigger: ctaRef.current,
              start: "top 80%",
              once: true,
            },
          });
        }
      }, rootRef);
    };

    initAnimations();

    return () => {
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (ctx) ctx.revert();
      if (lenisRef.current) {
        lenisRef.current.destroy();
        lenisRef.current = null;
      }
    };
  }, [reducedMotion]);

  // Desktop mouse parallax placeholder (hero background is static)
  const handleHeroMouseMove = () => { };

  const handleMagneticMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (reducedMotion || !magneticBtnRef.current || window.innerWidth < 768) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = (e.clientX - (rect.left + rect.width / 2)) * 0.16;
    const dy = (e.clientY - (rect.top + rect.height / 2)) * 0.2;
    magneticBtnRef.current.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
  };

  const handleMagneticLeave = () => {
    if (magneticBtnRef.current) {
      magneticBtnRef.current.style.transform = "translate3d(0px, 0px, 0)";
    }
  };

  const handleCtaSpotlightMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (reducedMotion || !ctaSpotlightRef.current || window.innerWidth < 768) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left - 180;
    const y = e.clientY - rect.top - 180;
    ctaSpotlightRef.current.style.opacity = "1";
    ctaSpotlightRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  };

  const handleCtaSpotlightLeave = () => {
    if (ctaSpotlightRef.current) {
      ctaSpotlightRef.current.style.opacity = "0";
    }
  };

  const scrollToAnchor = (e: React.MouseEvent<HTMLAnchorElement>, target: string) => {
    e.preventDefault();
    if (lenisRef.current) {
      lenisRef.current.scrollTo(target, { offset: -64 });
    } else {
      document.querySelector(target)?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" });
    }
  };

  // Typing state machine:
  // Ticks 0..22: Alex types "Together, we write "
  // Ticks 12..34: Riya types "a better tomorrow." (overlaps smoothly without colliding)
  // Ticks 35..79: Complete merged sentence holds cleanly until 8s loop resets
  const alexCount = reducedMotion ? ALEX_TARGET.length : Math.min(ALEX_TARGET.length, typingTick);
  const riyaCount = reducedMotion
    ? RIYA_TARGET.length
    : Math.min(RIYA_TARGET.length, Math.max(0, typingTick - 10));
  const alexText = ALEX_TARGET.slice(0, alexCount);
  const riyaText = RIYA_TARGET.slice(0, riyaCount);
  const isMergedComplete = alexCount === ALEX_TARGET.length && riyaCount === RIYA_TARGET.length;

  const currentFeature = FEATURES[activeFeature];

  // Adaptive navbar classes
  const navBarStyle = !scrolled
    ? "bg-transparent py-5 text-[#111827]"
    : "bg-white/85 backdrop-blur-md border-b border-[#E5E7EB] py-3 text-[#111827]";

  const navLinkMuted = "text-[#6B7280] hover:text-[#111827]";

  return (
    <div
      ref={rootRef}
      className="min-h-screen flex flex-col bg-[#FFFFFF] text-[#111827] selection:bg-[#7A2E3A]/20 selection:text-[#111827] overflow-x-hidden"
    >
      {/* 1. NAVBAR */}
      <header className={`fixed top-0 inset-x-0 z-50 transition-all duration-300 ${navBarStyle}`}>
        <div className="mx-auto max-w-[1380px] px-5 sm:px-8 lg:px-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-7">
            <button
              type="button"
              onClick={() =>
                lenisRef.current
                  ? lenisRef.current.scrollTo(0)
                  : window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" })
              }
              className="flex items-center gap-2.5 cursor-pointer shrink-0"
            >
              <div className="h-7 w-7 rounded-lg bg-[#7A2E3A] flex items-center justify-center shadow-xs">
                <svg
                  className="h-4 w-4 text-white"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 19l7-7 3 3-7 7-3-3z" />
                  <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
                </svg>
              </div>
              <span className="font-sans font-bold text-xl tracking-tight text-[#111827]">DocStream</span>
            </button>

            <nav aria-label="Primary" className={`hidden md:flex items-center gap-6 text-md font-medium ${navLinkMuted}`}>
              <a href="#features" onClick={(e) => scrollToAnchor(e, "#features")} className="transition-colors">
                Product
              </a>
              <a href="#workspace" onClick={(e) => scrollToAnchor(e, "#workspace")} className="transition-colors">
                Solutions
              </a>
              <a href="#key-features" onClick={(e) => scrollToAnchor(e, "#key-features")} className="transition-colors">
                Resources
              </a>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {isAuthenticated ? (
              <button
                type="button"
                onClick={onGoToDashboard}
                className="rounded-full bg-[#7A2E3A] hover:bg-[#7A0226] text-white px-5 py-2 text-md font-semibold transition-colors cursor-pointer"
              >
                Dashboard
              </button>
            ) : (
              <>
                <Link
                  href="/login"
                  className="rounded-full px-4 py-2 text-md font-medium transition-colors border border-[#E5E7EB] text-[#111827] hover:bg-[#FAFBFC]"
                >
                  Sign in
                </Link>
                <Link
                  href="/signup"
                  className="rounded-full bg-[#7A2E3A] hover:bg-[#7A0226] text-white px-4 sm:px-5 py-2 text-md font-semibold transition-colors shadow-sm"
                >
                  Get started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* 2. HERO (White #FFFFFF, full screen height on desktop & mobile) */}
      <section
        ref={heroRef}
        onMouseMove={handleHeroMouseMove}
        className="relative overflow-hidden min-h-screen flex items-center pt-24 pb-16 sm:pt-28 sm:pb-20 bg-[#FFFFFF] text-[#111827]"
      >
        {/* Faint 1px grid in right half, faded at edges, hidden <=768px */}
        <div
          aria-hidden="true"
          className="pointer-events-none hidden min-[769px]:block absolute inset-y-0 right-0 w-1/2 z-0"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(17,24,39,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(17,24,39,0.06) 1px, transparent 1px)",
            backgroundSize: "48px 48px",
            maskImage:
              "radial-gradient(ellipse 85% 80% at 60% 50%, black 40%, transparent 100%)",
            WebkitMaskImage:
              "radial-gradient(ellipse 85% 80% at 60% 50%, black 40%, transparent 100%)",
          }}
        />

        {/* Shape 2: Bottom-right green circle (#33443A), tucked under modal bottom-right & cropped by hero bottom */}
        {/* <div
          aria-hidden="true"
          className="pointer-events-none absolute z-[1] rounded-full bg-[#33443A] w-[180px] h-[180px] -bottom-[90px] right-[8%] min-[769px]:w-[380px] min-[769px]:h-[380px] min-[769px]:-bottom-[185px] min-[769px]:right-[6%]"
        /> */}

        {/* Shape 3: Terracotta block (#C8623F), partly behind modal top-right & extending to viewport right edge */}
        {/* <div
          aria-hidden="true"
          className="pointer-events-none absolute z-[1] bg-[#C8623F] w-[110px] h-[75px] bottom-[260px] right-0 min-[769px]:right-[70px] min-[769px]:w-[220px] min-[769px]:h-[150px] min-[769px]:bottom-auto min-[769px]:top-[29%]" /> */}

        <div className="relative z-10 mx-auto w-full max-w-[1380px] px-5 sm:px-8 lg:px-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* Left Copy */}
            <div className="lg:col-span-6">
              <h1 className="font-sans font-bold text-5xl sm:text-6xl lg:text-[4.5rem] xl:text-[5rem] leading-[1.02] tracking-[-0.03em] text-[#111827]">
                <span className="hero-word block">Collaborate. Create. </span>
                <span className="hero-italic-word block text-[#7A2E3A]">
                  together.
                </span>
              </h1>

              <p className="hero-sub-reveal mt-6 text-base sm:text-lg text-[#6B7280] max-w-lg leading-relaxed">
                A beautiful, collaborative workspace for writing, planning and creating.
              </p>

              <div className="hero-sub-reveal mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={onGetStarted}
                  className="inline-flex items-center gap-2 rounded-full bg-[#7A2E3A] hover:bg-[#7A0226] text-white px-6 py-3 text-sm font-semibold shadow-lg shadow-[#7A2E3A]/20 transition-all hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer"
                >
                  <span>{isAuthenticated ? "Open workspace" : "Start writing"}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={onWatchDemo}
                  className="inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-[#FAFBFC] hover:bg-[#F3F4F6] text-[#111827] px-6 py-3 text-sm font-medium transition-all hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Watch demo</span>
                </button>
              </div>
            </div>

            {/* Right: Tilted Floating Collaborative Preview Card (above the fold) */}
            <div className="lg:col-span-6 flex justify-center lg:justify-end" style={{ perspective: "1200px" }}>
              <div className="relative w-full max-w-[640px]">
                {/* Shape 1: Top primary circle (#7A2E3A), anchored behind top-left/center of modal, only top dome peeks out */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute z-0 rounded-full bg-[#7A2E3A] w-[180px] h-[180px] -top-[44px] left-[14%] min-[769px]:w-[340px] min-[769px]:h-[340px] min-[769px]:-top-[86px] min-[769px]:left-[14%]"
                />
                {/* Shape 2: Bottom primary circle (#7A2E3A), exact same shape anchored behind bottom-right of modal */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute z-0 rounded-full bg-[#7A2E3A] w-[180px] h-[180px] -bottom-[44px] right-[10%] min-[769px]:w-[340px] min-[769px]:h-[340px] min-[769px]:-bottom-[86px] min-[769px]:right-[10%]"
                />
                <div
                  ref={previewCardRef}
                  className="relative z-10 w-full rounded-2xl border border-[#E2DED4] bg-white text-[#252522] shadow-[0_32px_90px_rgba(0,0,0,0.55)] p-4 sm:p-6"
                >
                  {/* Window Top Bar */}
                  <div className="flex items-center justify-between border-b border-[#E2DED4] pb-3 mb-4 gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="h-2.5 w-2.5 rounded-full bg-[#D9D4CB]" />
                        <span className="h-2.5 w-2.5 rounded-full bg-[#D9D4CB]" />
                        <span className="h-2.5 w-2.5 rounded-full bg-[#D9D4CB]" />
                      </div>
                      <span className="text-[11px] font-medium text-[#6B6860] truncate">
                        The Future of Collaborative Work
                      </span>
                    </div>

                    {/* "5 online" circular avatar stack */}
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="flex items-center -space-x-2">
                        {[
                          { init: "AL", bg: "#78816D" },
                          { init: "RS", bg: "#B7791F" },
                          { init: "DK", bg: "#5B7B9A" },
                          { init: "MJ", bg: "#845A7A" },
                          { init: "TN", bg: "#4E8080" },
                        ].map((av) => (
                          <div
                            key={av.init}
                            className="online-avatar-pop h-6 w-6 rounded-full text-white text-[9px] font-semibold flex items-center justify-center leading-none ring-2 ring-white select-none shrink-0"
                            style={{ backgroundColor: av.bg }}
                          >
                            {av.init}
                          </div>
                        ))}
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-[10px] font-medium text-[#252522] border border-[#4FA39A]/35 bg-[#4FA39A]/10 rounded-full px-2 py-0.5 whitespace-nowrap">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#4FA39A]" />
                        5 online
                      </span>
                      <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-medium text-[#4FA39A] whitespace-nowrap">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#4FA39A]" />
                        Saved
                      </span>
                    </div>
                  </div>

                  {/* Inner Document Content + Premium Canyon Image */}
                  <div className="space-y-3.5">
                    <h2 className="font-serif-display text-2xl sm:text-[1.75rem] leading-tight text-[#252522]">
                      The Future of
                      <br />
                      Collaborative Work
                    </h2>

                    {/* Fixed-height clean typing state machine */}
                    <div className="font-serif-body text-sm text-[#6B6860] leading-relaxed min-h-[2.25rem] flex items-center">
                      <p className="w-full break-words">
                        <span className="text-[#252522]">{alexText}</span>
                        {!isMergedComplete && alexCount > 0 && (
                          <span className="relative inline-block align-middle mx-0.5">
                            <span className="inline-block h-4 w-0.5 bg-[#78816D] align-middle" />
                            <span className="absolute -top-4 left-0 rounded px-1 py-0.2 bg-[#78816D] text-white font-sans text-[9px] font-medium whitespace-nowrap">
                              Alex
                            </span>
                          </span>
                        )}
                        <span className="text-[#252522]">{riyaText}</span>
                        {riyaCount > 0 && (
                          <span className="relative inline-block align-middle mx-0.5">
                            <span className="inline-block h-4 w-0.5 bg-[#B7791F] align-middle" />
                            <span className="absolute -top-4 left-0 rounded px-1 py-0.2 bg-[#B7791F] text-white font-sans text-[9px] font-medium whitespace-nowrap">
                              Riya
                            </span>
                          </span>
                        )}
                      </p>
                    </div>

                    {/* Premium Atmospheric Canyon Cover Image */}
                    <div className="relative h-44 sm:h-52 w-full rounded-xl overflow-hidden border border-[#E2DED4] shadow-xs">
                      <AssetImage
                        src="/assets/cover-dusk.jpg"
                        alt="Golden hour canyon landscape"
                        variant="mountain"
                        priority
                        imgClassName="object-cover saturate-[0.72] contrast-[1.03]"
                        className="w-full h-full"
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#25302A]/45 via-transparent to-transparent" />
                      <span className="pointer-events-none absolute bottom-2.5 left-3 rounded-md bg-white/90 backdrop-blur-xs px-2 py-0.5 text-[10px] font-mono text-[#252522]">
                        CLOUDWEAVE S3 · SIGNED BLOCK
                      </span>
                    </div>
                  </div>

                  {/* Comment bubble sliding in after 1.5s */}
                  <div
                    className={`mt-3 sm:mt-0 sm:absolute sm:-right-4 sm:top-24 flex items-start gap-2.5 sm:max-w-[215px] rounded-xl border border-[#E2DED4] bg-white p-3 shadow-xl transition-all duration-500 z-20 ${showCommentBubble
                      ? "opacity-100 translate-y-0"
                      : "opacity-0 translate-y-3 pointer-events-none"
                      }`}
                  >
                    <div className="h-6 w-6 rounded-full bg-[#E0A458] text-[#25302A] flex items-center justify-center shrink-0 mt-0.5">
                      <MessageSquare className="h-3 w-3" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-[#252522]">This looks great!</div>
                      <div className="text-[10px] text-[#6B6860]">Riya · 2m ago</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FEATURES (#FAFBFC secondary contrast band with #FFFFFF cards) */}
      <div className="bg-[#FAFBFC] text-[#111827] relative z-10">
        {/* 3. FEATURES (Pinned scroll scene on desktop, compact height with real mini-demos) */}
        <section
          id="features"
          ref={featuresPinRef}
          className="min-h-screen lg:h-screen py-16 lg:py-0 flex items-center border-y border-[#E5E7EB]"
        >
          <div className="mx-auto max-w-6xl w-full px-4 sm:px-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
              <div>
                <h2 className="font-sans font-bold tracking-tight text-3xl sm:text-4xl text-[#111827] mt-1">
                  Designed for calm collaboration
                </h2>
              </div>

              <div className="flex items-center gap-3">
                <span className="font-mono text-xs font-semibold text-[#7A2E3A]">
                  {currentFeature.num} / 0{FEATURES.length}
                </span>
                <div className="w-28 h-1.5 rounded-full bg-[#E5E7EB] overflow-hidden">
                  <div
                    className="h-full bg-[#7A2E3A] transition-all duration-300"
                    style={{ width: `${((activeFeature + 1) / FEATURES.length) * 100}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
              {/* Left Tabs */}
              <div className="lg:col-span-5 flex flex-col justify-between gap-2.5">
                {FEATURES.map((feat, idx) => {
                  const isActive = idx === activeFeature;
                  const Icon = feat.icon;
                  return (
                    <button
                      key={feat.id}
                      type="button"
                      onClick={() => setActiveFeature(idx)}
                      className={`w-full text-left rounded-2xl p-4 border transition-all duration-200 cursor-pointer ${isActive
                        ? "bg-[#FFFFFF] border-[#7A2E3A]/45 shadow-[0_8px_24px_rgba(17,24,39,0.06)]"
                        : "bg-[#FFFFFF]/60 border-[#E5E7EB] hover:bg-[#FFFFFF]"
                        }`}
                    >
                      <div className="flex items-start gap-3.5">
                        <div
                          className={`mt-0.5 h-9 w-9 rounded-xl flex items-center justify-center shrink-0 transition-colors duration-200 ${isActive
                            ? "bg-[#7A2E3A] text-white shadow-xs"
                            : "bg-[#FAFBFC] border border-[#E5E7EB] text-[#6B7280]"
                            }`}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] text-[#7A2E3A] font-semibold">
                              {feat.num}
                            </span>
                            <span className="font-sans font-semibold text-lg text-[#111827] leading-snug">
                              {feat.title}
                            </span>
                          </div>
                          <p className="text-xs text-[#6B7280] leading-relaxed mt-1">
                            {feat.description}
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Right Interactive Mini-Demo Card */}
              <div className="lg:col-span-7 rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5 sm:p-6 shadow-sm flex flex-col justify-between">
                <div className="mb-4">
                  <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#7A2E3A]">
                    {currentFeature.num} · {currentFeature.title}
                  </div>
                  <p className="text-xs sm:text-sm text-[#6B7280] mt-1">
                    {currentFeature.description}
                  </p>
                </div>
                <FeatureMiniDemo activeId={currentFeature.id} reducedMotion={reducedMotion} />
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* 4. WORKSPACE (White #FFFFFF main background, #FAFBFC right panel) */}
      <section id="workspace" ref={workspaceRef} className="relative overflow-hidden py-20 sm:py-24 flex items-center bg-[#FFFFFF] text-[#111827]">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-5 space-y-4">
            <h2 className="ws-line-reveal font-sans font-bold tracking-tight text-4xl sm:text-5xl leading-[1.08] text-[#111827]">
              A workspace
              <br />
              built for ideas.
            </h2>
            <p className="ws-line-reveal text-sm sm:text-base text-[#6B7280] leading-relaxed max-w-sm">
              Write, collaborate and organize with ease. Thoughtful typography, quiet margins, and instant sync keep everyone aligned.
            </p>
            <div className="ws-line-reveal pt-2">
              <a
                href="#key-features"
                onClick={(e) => scrollToAnchor(e, "#key-features")}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#7A2E3A] hover:text-[#7A0226] transition-colors"
              >
                <span>Explore features</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>

          {/* One arch frame (hero-arch.jpg) + rounded-rectangle frame (cover-mountain.jpg) + floating card */}
          <div className="lg:col-span-7 relative h-80 sm:h-96 rounded-2xl overflow-hidden bg-[#FAFBFC] border border-[#E5E7EB] p-6">
            <div className="ws-arch-slow absolute -bottom-8 left-6 sm:left-10 w-44 sm:w-56 h-64 sm:h-76 rounded-2xl border border-[#E5E7EB] overflow-hidden shadow-md">
              <AssetImage
                src="/assets/cover-mountain.jpg"
                alt="Mountain landscape inside workspace frame"
                variant="mountain"
                imgClassName="object-cover saturate-[0.72] contrast-[1.03]"
                className="w-full h-full"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111827]/45 via-transparent to-transparent" />
            </div>

            <div className="ws-arch-fast absolute top-6 right-6 sm:right-12 w-40 sm:w-52 h-60 sm:h-72 rounded-t-full border border-[#E5E7EB] overflow-hidden shadow-lg">
              <AssetImage
                src="/assets/cover-silk.jpg"
                alt="Architectural arch inside workspace panel"
                variant="arch"
                imgClassName="object-cover saturate-[0.72] contrast-[1.03]"
                className="w-full h-full"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111827]/45 via-transparent to-transparent" />
            </div>

            <div className="relative z-10 h-full flex items-end justify-start pointer-events-none">
              <div className="rounded-xl bg-white/95 backdrop-blur-xs border border-[#E5E7EB] px-5 py-3.5 shadow-md">
                <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#7A2E3A]">
                  CALM WORKSPACE
                </div>
                <div className="font-sans font-semibold tracking-tight text-lg text-[#111827] mt-0.5">
                  Write. Collaborate. Belong.
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* KEY FEATURES GRID (#FAFBFC secondary band, #FFFFFF cards) */}
      <section id="key-features" ref={keyFeaturesBandRef} className="py-20 sm:py-24 bg-[#FAFBFC] text-[#111827] border-y border-[#E5E7EB]">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl mb-12">
            <span className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#7A2E3A]">
              Key Features
            </span>
            <h2 className="font-sans font-bold tracking-tight text-3xl sm:text-5xl text-[#111827] mt-2">
              Everything built for real collaboration
            </h2>
            <p className="mt-3 text-sm sm:text-base text-[#6B7280]">
              From conflict-free CRDT editing to signed CloudWeave image blocks, every feature is wired end-to-end.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[
              {
                title: "Conflict-free CRDT Sync",
                desc: "Character-level sequence CRDT with WebSockets and Redis pub/sub keeps multi-user edits in sync without locks.",
                icon: Zap,
              },
              {
                title: "CloudWeave Image Blocks",
                desc: "Drag-drop, paste, or /image upload stored as atomic CRDT blocks with resize handles, captions, and signed URLs.",
                icon: ImageIcon,
              },
              {
                title: "Live Document Styles",
                desc: "6 curated themes, 4 font families, and page widths persisted to Postgres and synced live across collaborators.",
                icon: Palette,
              },
              {
                title: "Version History & Restore",
                desc: "Append-only operation log grouped by Today and Yesterday with snapshot previews and one-click restore.",
                icon: History,
              },
              {
                title: "⌘K Trie Search & @Mentions",
                desc: "Instant prefix autocomplete for document titles and collaborator @mentions powered by an in-memory Trie.",
                icon: Command,
              },
              {
                title: "Export, Templates & Threads",
                desc: "One-click Markdown and PDF export, category templates, rich slash blocks, and resolvable comment threads.",
                icon: Download,
              },
            ].map((kf) => {
              const Icon = kf.icon;
              return (
                <div
                  key={kf.title}
                  className="group rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-6 shadow-xs transition-all duration-300 hover:-translate-y-1 hover:border-[#7A2E3A]/40"
                >
                  <div className="h-10 w-10 rounded-xl flex items-center justify-center bg-[#7A2E3A]/10 border border-[#7A2E3A]/20 text-[#7A2E3A] group-hover:bg-[#7A2E3A] group-hover:text-white group-hover:border-[#7A2E3A] transition-colors mb-4 shadow-xs">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="font-sans font-semibold tracking-tight text-xl text-[#111827] mb-2">{kf.title}</h3>
                  <p className="text-xs text-[#6B7280] leading-relaxed">{kf.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 6. FINAL CTA (White #FFFFFF outer band, #FAFBFC card with #7A2E3A primary CTA) */}
      <section ref={ctaRef} className="px-4 sm:px-6 pt-20 pb-20 bg-[#FFFFFF]">
        <div
          onMouseMove={handleCtaSpotlightMove}
          onMouseLeave={handleCtaSpotlightLeave}
          className="cta-scale-reveal relative mx-auto max-w-5xl rounded-3xl border border-[#E5E7EB] bg-[#FAFBFC] overflow-hidden px-6 py-16 sm:py-20 text-center shadow-sm"
        >
          {/* Interactive cursor spotlight (desktop only) */}
          <div
            ref={ctaSpotlightRef}
            aria-hidden="true"
            className="pointer-events-none hidden md:block absolute top-0 left-0 h-[360px] w-[360px] rounded-full bg-[radial-gradient(circle,rgba(147,3,46,0.10)_0%,rgba(147,3,46,0.04)_45%,transparent_70%)] blur-xl opacity-0 transition-opacity duration-300"
          />

          <div className="relative z-10 max-w-3xl mx-auto">
            <div className="cta-pill-reveal inline-flex items-center gap-2 rounded-full border border-[#7A2E3A]/25 bg-white px-4 py-1.5 text-[10px] font-mono uppercase tracking-[0.14em] text-[#7A2E3A] mb-5">
              <Sparkles className="h-3 w-3" />
              <span>CRDT Sync · WebSockets · CloudWeave S3</span>
            </div>

            <h2 className="font-sans font-bold tracking-tight text-4xl sm:text-5xl lg:text-6xl text-[#111827] leading-[1.08]">
              Ready to start writing?
            </h2>

            <p className="mt-4 text-sm sm:text-base text-[#6B7280] max-w-2xl mx-auto leading-relaxed">
              Create a document in seconds, collaborate live with conflict-free CRDT sync, embed permission-gated CloudWeave images, and export cleanly to Markdown or PDF.
            </p>

            {/* 3 Descriptive Capability Cards */}
            <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-left">
              {[
                {
                  title: "Conflict-free CRDT",
                  desc: "Every keystroke and image block merges across browsers without locking.",
                },
                {
                  title: "Live Style & Presence",
                  desc: "Sync document themes, fonts, colored cursors, and @mentions in real time.",
                },
                {
                  title: "Signed Image Security",
                  desc: "5MB CloudWeave uploads protected by document permissions and signed URLs.",
                },
              ].map((item) => (
                <div
                  key={item.title}
                  className="cta-pill-reveal rounded-2xl border border-[#E5E7EB] bg-white p-4 transition-colors hover:border-[#7A2E3A]/40"
                >
                  <div className="text-xs font-semibold text-[#111827]">{item.title}</div>
                  <p className="text-[11px] text-[#6B7280] mt-1 leading-relaxed">{item.desc}</p>
                </div>
              ))}
            </div>

            <div className="mt-9 flex flex-wrap items-center justify-center gap-3.5">
              <button
                ref={magneticBtnRef}
                type="button"
                onClick={onGetStarted}
                onMouseMove={handleMagneticMove}
                onMouseLeave={handleMagneticLeave}
                className="inline-flex items-center gap-2 rounded-full bg-[#7A2E3A] hover:bg-[#7A0226] text-white px-7 py-3.5 text-xs font-semibold shadow-lg shadow-[#7A2E3A]/20 transition-transform duration-200 cursor-pointer"
              >
                <span>{isAuthenticated ? "Go to Dashboard" : "Create your account"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={onWatchDemo}
                className="inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] text-[#111827] px-6 py-3.5 text-xs font-medium transition-colors cursor-pointer"
              >
                <Play className="h-3 w-3 fill-current" />
                <span>Watch demo</span>
              </button>
            </div>

            <p className="mt-7 font-sans font-medium text-lg sm:text-xl text-[#7A2E3A]">
              Write. Collaborate. Belong.
            </p>
          </div>
        </div>
      </section>

      {/* 7. FOOTER (#FAFBFC secondary surface) */}
      <footer className="relative overflow-hidden border-t border-[#E5E7EB] bg-[#FAFBFC] py-16 text-[#6B7280]">
        <div className="relative mx-auto w-full max-w-6xl px-4 sm:px-6 grid grid-cols-1 md:grid-cols-12 gap-10">
          <div className="md:col-span-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-lg bg-[#7A2E3A] flex items-center justify-center shadow-xs">
                <svg
                  className="h-4 w-4 text-white"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 19l7-7 3 3-7 7-3-3z" />
                  <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
                </svg>
              </div>
              <span className="font-sans font-bold tracking-tight text-xl text-[#111827]">DocStream</span>
            </div>
            <p className="text-xs text-[#6B7280] max-w-xs leading-relaxed">
              A calm, real-time collaborative document workspace built for writing, planning, and thinking together.
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-[#E5E7EB] bg-white px-3 py-1 text-[10px] font-mono text-[#6B7280]">
                CRDT · WebSockets · CloudWeave S3
              </span>
            </div>
          </div>

          <div className="md:col-span-2 space-y-3 text-xs">
            <div className="font-semibold text-[#111827] tracking-wide">Product</div>
            <ul className="space-y-2 text-[#6B7280]">
              <li>
                <a href="#features" onClick={(e) => scrollToAnchor(e, "#features")} className="hover:text-[#111827] transition-colors">
                  Features
                </a>
              </li>
              <li>
                <a href="#workspace" onClick={(e) => scrollToAnchor(e, "#workspace")} className="hover:text-[#111827] transition-colors">
                  Workspace
                </a>
              </li>
              <li>
                <a href="#key-features" onClick={(e) => scrollToAnchor(e, "#key-features")} className="hover:text-[#111827] transition-colors">
                  Key Features
                </a>
              </li>
            </ul>
          </div>

          <div className="md:col-span-2 space-y-3 text-xs">
            <div className="font-semibold text-[#111827] tracking-wide">Resources</div>
            <ul className="space-y-2 text-[#6B7280]">
              <li>
                <button type="button" onClick={onWatchDemo} className="hover:text-[#111827] transition-colors cursor-pointer">
                  Watch demo
                </button>
              </li>
              <li>
                <Link href="/login" className="hover:text-[#111827] transition-colors">
                  Sign in
                </Link>
              </li>
              <li>
                <Link href="/signup" className="hover:text-[#111827] transition-colors">
                  Get started
                </Link>
              </li>
            </ul>
          </div>

          <div className="md:col-span-3 space-y-3 text-xs">
            <div className="font-semibold text-[#111827] tracking-wide">Company</div>
            <ul className="space-y-2 text-[#6B7280]">
              <li>
                <a href="#workspace" onClick={(e) => scrollToAnchor(e, "#workspace")} className="hover:text-[#111827] transition-colors">
                  About DocStream
                </a>
              </li>
              <li>
                <a href="#key-features" onClick={(e) => scrollToAnchor(e, "#key-features")} className="hover:text-[#111827] transition-colors">
                  Permissions &amp; Signed URLs
                </a>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() =>
                    lenisRef.current
                      ? lenisRef.current.scrollTo(0)
                      : window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" })
                  }
                  className="text-[#7A2E3A] hover:text-[#7A0226] transition-colors cursor-pointer"
                >
                  Back to top ↑
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="relative mx-auto w-full max-w-6xl px-4 sm:px-6 mt-12 pt-6 border-t border-[#E5E7EB] text-[11px] text-[#6B7280] flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>© {new Date().getFullYear()} DocStream. All rights reserved.</span>
          <span className="font-sans font-medium text-sm text-[#7A2E3A]">Write. Collaborate. Belong.</span>
        </div>
      </footer>
    </div>
  );
}
