"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { Menu, X, LogOut, User } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { User as AuthUser } from "@supabase/supabase-js";
import { AuthModal } from "./AuthModal";

interface BotpressInstance {
  restart?: () => void;
  resetState?: () => void;
  sendEvent?: (event: { type: string; payload?: unknown }) => void;
}

export const Header = () => {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [authModal, setAuthModal] = useState<{ isOpen: boolean; mode: "login" | "signup" }>({
    isOpen: false,
    mode: "login"
  });

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) {
      setUser(null);
      return;
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    supabase.auth.refreshSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
    });

    // Listen for global auth modal triggers
    const handleOpenAuth = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const mode = detail?.mode || "login";
      setAuthModal({ isOpen: true, mode });
    };

    window.addEventListener('open-auth-modal', handleOpenAuth);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('open-auth-modal', handleOpenAuth);
    };
  }, []);

  async function handleSignOut() {
    setIsMenuOpen(false);
    setUser(null);
    const supabase = createClient();
    if (supabase) await supabase.auth.signOut();


    try {
      const bp = (window.botpressWebChat || window.botpressWebchat || window.botpress) as BotpressInstance | undefined;
      if (bp) {
        try {
          localStorage.removeItem('bp:webchat:conversationId');
          localStorage.removeItem('bp:webchat:state');
        } catch {
          // ignore storage errors
        }

        try {
          if (typeof bp.restart === 'function') {
            bp.restart();
          } else if (typeof bp.resetState === 'function') {
            bp.resetState();
          } else {
            if (bp.sendEvent) {
              bp.sendEvent({ type: 'webchat:reset' });
            }
          }
        } catch {
          // ignore reset errors
        }
      }
    } catch {
      // ignore botpress instance access errors
    }

    window.location.href = "/";
  }

  return (
    <>
      <header className="fixed top-0 left-0 right-0 z-50 w-full bg-[hsl(var(--cream))]/95 backdrop-blur-[20px] border-b border-[hsl(var(--divider))] transition-all duration-300">
        <div className="max-w-[1300px] mx-auto px-[5%] py-3 md:py-4">
          <div className="flex items-center justify-between">
            {/* Logo */}
            <Link href="/" className="font-serif text-[1.6rem] font-semibold text-[hsl(var(--charcoal))] tracking-[0.5px]">
              The <span className="text-[hsl(var(--pink-accent))]">Pink Pill</span>
            </Link>

            {/* Desktop Nav */}
            <div className="hidden md:flex items-center gap-12">
              <nav className="flex items-center gap-10">
                <a href="#modes" className="text-[hsl(var(--text-secondary))] text-xs font-semibold tracking-[0.5px] uppercase hover:text-[hsl(var(--pink-accent))] transition-colors">
                  What She Does
                </a>
                <Link href="/guides" className="text-[hsl(var(--text-secondary))] text-xs font-semibold tracking-[0.5px] uppercase hover:text-[hsl(var(--pink-accent))] transition-colors">
                  Guides
                </Link>
              </nav>

              <div className="flex items-center gap-4">
                {user ? (
                  <Link
                    href="/account"
                    className="bg-[hsl(var(--charcoal))] text-[hsl(var(--cream))] px-7 py-3 text-xs font-semibold tracking-[0.5px] uppercase rounded-sm hover:bg-[hsl(var(--wine))] transition-colors"
                  >
                    Account
                  </Link>
                ) : (
                  <>
                    <button
                      onClick={() => setAuthModal({ isOpen: true, mode: "login" })}
                      className="bg-[hsl(var(--charcoal))] text-[hsl(var(--cream))] px-7 py-3 text-xs font-semibold tracking-[0.5px] uppercase rounded-sm hover:bg-[hsl(var(--wine))] transition-colors"
                    >
                      Log In
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Mobile Menu Button */}
            <button
              type="button"
              onClick={() => setIsMenuOpen(!isMenuOpen)}
              className="md:hidden text-[hsl(var(--charcoal))] p-2"
              aria-label={isMenuOpen ? "Close menu" : "Open menu"}
            >
              {isMenuOpen ? <X size={24} /> : <Menu size={24} />}
            </button>
          </div>
        </div>

        {/* Mobile Menu */}
        <AnimatePresence>
          {isMenuOpen && (
            <motion.div
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="absolute top-full left-0 right-0 bg-white border-b border-[hsl(var(--divider))] p-6 flex flex-col gap-6 md:hidden shadow-xl"
            >
              <nav className="flex flex-col gap-5">
                <a
                  href="#modes"
                  onClick={() => setIsMenuOpen(false)}
                  className="text-[hsl(var(--text-secondary))] text-xs font-semibold tracking-[0.5px] uppercase"
                >
                  What She Does
                </a>
                <Link
                  href="/guides"
                  onClick={() => setIsMenuOpen(false)}
                  className="text-[hsl(var(--text-secondary))] text-xs font-semibold tracking-[0.5px] uppercase"
                >
                  Guides
                </Link>
                <div className="pt-2">
                  {user ? (
                    <Link
                      href="/account"
                      onClick={() => setIsMenuOpen(false)}
                      className="w-full block bg-[hsl(var(--charcoal))] text-[hsl(var(--cream))] px-7 py-4 text-xs font-semibold tracking-[0.5px] uppercase rounded-sm text-center"
                    >
                      Account
                    </Link>
                  ) : (
                    <div className="flex flex-col gap-3">
                      <button
                        onClick={() => {
                          setIsMenuOpen(false);
                          setAuthModal({ isOpen: true, mode: "signup" });
                        }}
                        className="w-full bg-[hsl(var(--charcoal))] text-[hsl(var(--cream))] px-7 py-4 text-xs font-semibold tracking-[0.5px] uppercase rounded-sm text-center"
                      >
                        Try Pinky Free
                      </button>
                      <button
                        onClick={() => {
                          setIsMenuOpen(false);
                          setAuthModal({ isOpen: true, mode: "login" });
                        }}
                        className="w-full text-[hsl(var(--charcoal))] px-7 py-4 text-xs font-semibold tracking-[0.5px] uppercase rounded-sm text-center border border-[hsl(var(--divider))]"
                      >
                        Log In
                      </button>
                    </div>
                  )}
                </div>
              </nav>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      <AuthModal
        isOpen={authModal.isOpen}
        onClose={() => setAuthModal({ ...authModal, isOpen: false })}
        initialMode={authModal.mode}
      />
    </>
  );
};

