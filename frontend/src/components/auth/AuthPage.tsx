"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, LockKeyhole, Mail, Sparkles, AlertCircle, Loader2 } from "lucide-react";
import { login, register } from "@/lib/api";

type AuthMode = "login" | "signup";

interface AuthPageProps {
  mode: AuthMode;
}

const copy = {
  login: {
    title: "Sign in to your DocStream workspace",
    primaryCta: "Sign in",
    switchLabel: "Need an account?",
    switchCta: "Create one",
    switchHref: "/signup",
  },
  signup: {
    title: "Create your DocStream account",
    primaryCta: "Create workspace",
    switchLabel: "Already have an account?",
    switchCta: "Sign in",
    switchHref: "/login",
  },
} satisfies Record<
  AuthMode,
  {
    title: string;
    primaryCta: string;
    switchLabel: string;
    switchCta: string;
    switchHref: string;
  }
>;

export default function AuthPage({ mode }: AuthPageProps) {
  const router = useRouter();
  const content = copy[mode];
  const isLogin = mode === "login";

  // Form states
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) {
      setError("Please fill in all required fields.");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      if (isLogin) {
        await login(email.trim(), password.trim());
      } else {
        await register(email.trim(), password.trim());
      }
      
      // Redirect to home (which will route to the authenticated dashboard view)
      router.push("/" + window.location.search);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : "An authentication error occurred.";
      setError(errorMsg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="relative min-h-screen overflow-hidden bg-white text-[#0F172A] font-sans antialiased">
      <div
        className="absolute inset-0 -z-20"
        style={{
          background:
            "linear-gradient(180deg, #98C5FA 0%, #CBE2FE 36%, #FAF3EC 74%, #FFFFFF 100%)",
        }}
      />
      <div className="pointer-events-none absolute -top-24 left-1/4 -z-10 h-[280px] w-[480px] rounded-full bg-white/35 blur-3xl" />

      <div className="mx-auto flex min-h-screen max-w-3xl items-center justify-center px-6 py-8 lg:px-8">
        <section className="w-full max-w-md rounded-3xl border border-white/90 bg-white/92 p-6 shadow-[0_28px_70px_-15px_rgba(15,23,42,0.14)] backdrop-blur-xl sm:p-8">
          <div className="mb-8">
            <Link href="/" className="inline-flex items-center gap-2 text-xs font-semibold text-[#2F7CF6] hover:text-[#2563EB]">
              <span>← Back to DocStream</span>
            </Link>
            <h2 className="mt-3 text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[#0F172A]">
              {content.title}
            </h2>
          </div>

          {error && (
            <div className="mb-6 flex items-start gap-3 rounded-2xl bg-rose-50 border border-rose-100 p-4 text-xs font-semibold text-rose-600 animate-fade-in">
              <AlertCircle className="h-4.5 w-4.5 shrink-0 text-rose-500" />
              <p>{error}</p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            {!isLogin && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5 text-sm font-medium text-slate-700">
                  <span className="block">First name</span>
                  <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 py-2.5 transition-colors focus-within:border-[#2F7CF6] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2F7CF6]/15">
                    <Sparkles className="h-4 w-4 shrink-0 text-slate-400" />
                    <input
                      type="text"
                      name="firstName"
                      placeholder="Sarah"
                      className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
                    />
                  </div>
                </label>
                <label className="block space-y-1.5 text-sm font-medium text-slate-700">
                  <span className="block">Workspace name</span>
                  <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 py-2.5 transition-colors focus-within:border-[#2F7CF6] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2F7CF6]/15">
                    <Sparkles className="h-4 w-4 shrink-0 text-slate-400" />
                    <input
                      type="text"
                      name="workspace"
                      placeholder="Northstar Studio"
                      className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
                    />
                  </div>
                </label>
              </div>
            )}

            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              <span className="block">Email address</span>
              <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-[#FAFBFC] px-3.5 py-2.5 transition-colors focus-within:border-[#93032E] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#93032E]/15">
                <Mail className="h-4 w-4 shrink-0 text-slate-400" />
                <input
                  type="email"
                  name="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
                />
              </div>
            </label>

            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              <span className="block">Password</span>
              <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-[#FAFBFC] px-3.5 py-2.5 transition-colors focus-within:border-[#93032E] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#93032E]/15">
                <LockKeyhole className="h-4 w-4 shrink-0 text-slate-400" />
                <input
                  type="password"
                  name="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isLogin ? "Enter your password" : "Create a secure password"}
                  className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
                />
              </div>
            </label>

            <button
              type="submit"
              disabled={loading}
              className="group inline-flex w-full items-center justify-center gap-2 rounded-full mt-2 bg-[#2F7CF6] px-5 py-3 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(47,124,246,0.28)] transition-all hover:bg-[#2563EB] disabled:opacity-75 disabled:cursor-not-allowed cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Processing...</span>
                </>
              ) : (
                <>
                  <span>{content.primaryCta}</span>
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </>
              )}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-500">
            {content.switchLabel}{" "}
            <Link href={content.switchHref} className="font-semibold text-crimson hover:text-crimson-hover">
              {content.switchCta}
            </Link>
          </p>
        </section>
      </div>
    </main>
  );
}