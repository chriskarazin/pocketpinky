"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { Eye, EyeOff, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { createClient } from "@/lib/supabase/client";
import { handleSignUp, handleResetPassword, handleResendConfirmation } from "@/app/auth/actions";

const MIN_PASSWORD_LENGTH = 8;
const PASSWORD_HAS_UPPERCASE = /[A-Z]/;
const PASSWORD_HAS_SPECIAL = /[^A-Za-z0-9]/;
const RESEND_COOLDOWN_SECONDS = 60;

/**
 * Supabase rejects a login on an unconfirmed account with the `email_not_confirmed` code. The raw
 * message ("Email not confirmed") tells the user nothing about what to do next, so it is swapped for
 * actionable copy plus a resend button.
 */
function isUnconfirmedAccountError(err: unknown) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "email_not_confirmed") return true;
    const message = err instanceof Error ? err.message : "";
    return /email not confirmed/i.test(message);
}

function checkPasswordRequirements(password: string) {
    return {
        length: password.length >= MIN_PASSWORD_LENGTH,
        uppercase: PASSWORD_HAS_UPPERCASE.test(password),
        special: PASSWORD_HAS_SPECIAL.test(password),
        all:
            password.length >= MIN_PASSWORD_LENGTH &&
            PASSWORD_HAS_UPPERCASE.test(password) &&
            PASSWORD_HAS_SPECIAL.test(password),
    };
}

interface AuthModalProps {
    isOpen: boolean;
    onClose: () => void;
    initialMode?: "login" | "signup" | "forgot-password";
}

export const AuthModal = ({ isOpen, onClose, initialMode = "login" }: AuthModalProps) => {
    const router = useRouter();
    const [mode, setMode] = useState<"login" | "signup" | "forgot-password">(initialMode);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [message, setMessage] = useState<string | null>(null);
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);
    const [form, setForm] = useState({
        name: "",
        email: "",
        password: "",
        confirmPassword: "",
    });
    const [resetEmailSent, setResetEmailSent] = useState(false);
    const [needsConfirmation, setNeedsConfirmation] = useState(false);
    const [resending, setResending] = useState(false);
    const [resendCooldown, setResendCooldown] = useState(0);
    useEffect(() => {
        if (!isOpen) return;
        setMode(initialMode);
        setError(null);
        setMessage(null);
        setResetEmailSent(false);
        setNeedsConfirmation(false);
        setResendCooldown(0);
    }, [isOpen, initialMode]);

    // The resend prompt belongs to one failed login on one address — drop it when the user
    // switches to signup or password reset.
    useEffect(() => {
        setNeedsConfirmation(false);
    }, [mode]);

    useEffect(() => {
        if (resendCooldown <= 0) return;
        const timer = setTimeout(() => setResendCooldown((s) => s - 1), 1000);
        return () => clearTimeout(timer);
    }, [resendCooldown]);

    const passwordRequirements = checkPasswordRequirements(form.password);
    const passwordsMatch =
        form.confirmPassword.length === 0
            ? null
            : form.password === form.confirmPassword;

    const isSignup = mode === "signup";
    const isForgotPassword = (mode as string) === "forgot-password";

    const signupFormValid =
        form.email.trim() &&
        passwordRequirements.all &&
        form.password === form.confirmPassword &&
        form.confirmPassword.length > 0;

    const supabase = createClient();

    async function handleResend() {
        setResending(true);
        setError(null);
        setMessage(null);
        try {
            const result = await handleResendConfirmation(form.email);
            if (!result.success) {
                throw new Error(result.error);
            }
            setMessage(result.message || null);
            setResendCooldown(RESEND_COOLDOWN_SECONDS);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : "Couldn't send the email. Try again in a moment.");
        } finally {
            setResending(false);
        }
    }

    async function handleSubmit(e: React.FormEvent) {
        e.preventDefault();
        setError(null);
        setMessage(null);
        setNeedsConfirmation(false);
        if (!supabase) {
            setError("Auth is not configured.");
            return;
        }
        setLoading(true);

        try {
            if (isForgotPassword) {
                const result = await handleResetPassword(form.email);
                if (!result.success) {
                    throw new Error(result.error);
                }
                setResetEmailSent(true);
                setMessage(result.message || "Check your email for the password reset link.");
            } else if (isSignup) {
                const result = await handleSignUp({
                    email: form.email,
                    password: form.password,
                    name: form.name,
                });

                if (!result.success) {
                    throw new Error(result.error);
                }

                setMessage(result.message || "Check your email for the confirmation link.");
            } else {
                // --- Check admin credentials FIRST (before hitting Supabase) ---
                const adminRes = await fetch("/api/admin/auth", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ email: form.email, password: form.password }),
                });
                const adminData = await adminRes.json();

                if (adminData.isAdmin) {
                    onClose();
                    router.push("/admin");
                    return;
                }

                // --- Normal user: proceed with Supabase login ---
                const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
                    email: form.email,
                    password: form.password,
                });
                if (signInError) {
                    if (isUnconfirmedAccountError(signInError)) {
                        setNeedsConfirmation(true);
                        setError(
                            `Your account isn't confirmed yet. We emailed a link to ${form.email} when you signed up — check your inbox and your spam folder, or send yourself a new one below.`
                        );
                        return;
                    }
                    throw signInError;
                }

                // Send the user somewhere that visibly confirms they are logged in, rather than
                // reloading the homepage and leaving them to guess whether it worked.
                onClose();
                toast.success("Welcome back.", {
                    description: `Signed in as ${signInData.user?.email ?? form.email}`,
                });
                router.push("/account");
                router.refresh();
            }
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : "Something went wrong.");
        } finally {
            setLoading(false);
        }
    }

    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <DialogContent
                onInteractOutside={(e) => e.preventDefault()}
                onEscapeKeyDown={(e) => e.preventDefault()}
                className="bg-[hsl(var(--cream))] border-[hsl(var(--divider))] sm:max-w-[450px] p-0 overflow-hidden"
            >
                <div className="p-5">
                    <DialogHeader className="mb-3">
                        <DialogTitle className="font-serif text-xl text-[hsl(var(--charcoal))] text-center">
                            {isSignup ? "Create account" : isForgotPassword ? "Reset Password" : "Welcome back"}
                        </DialogTitle>
                        <DialogDescription className="text-[10px] text-[hsl(var(--text-muted))] text-center">
                            {isSignup ? "Sign up to start your journey." : isForgotPassword ? "Enter your email to receive a password reset link." : "Sign in to access your coaching sessions."}
                        </DialogDescription>
                    </DialogHeader>

                    <AnimatePresence mode="wait">
                        <motion.div
                            key={mode}
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -10 }}
                            transition={{ duration: 0.2 }}
                        >
                            {error && (
                                <div className="mb-4 p-3 bg-red-50 border border-red-100 rounded text-xs text-red-600">
                                    {error}
                                    {needsConfirmation && (
                                        <Button
                                            type="button"
                                            onClick={handleResend}
                                            disabled={resending || resendCooldown > 0}
                                            className="w-full mt-3 h-9 text-[11px] uppercase tracking-wider font-semibold bg-[hsl(var(--charcoal))] text-[hsl(var(--cream))] hover:bg-[hsl(var(--wine))]"
                                        >
                                            {resending
                                                ? "Sending..."
                                                : resendCooldown > 0
                                                    ? `Resend in ${resendCooldown}s`
                                                    : "Resend confirmation email"}
                                        </Button>
                                    )}
                                </div>
                            )}
                            {message && (
                                <div className="mb-4 p-3 bg-[hsl(var(--pink-soft))] border border-[hsl(var(--pink-accent))]/20 rounded text-xs text-[hsl(var(--wine))]">
                                    {message}
                                </div>
                            )}

                            <form onSubmit={handleSubmit} className="space-y-3">
                                {isSignup && (
                                    <div className="space-y-1">
                                        <Label htmlFor="modal-name" className="text-[11px] uppercase tracking-wider font-semibold text-[hsl(var(--text-muted))]">Name</Label>
                                        <Input
                                            id="modal-name"
                                            placeholder="Your name"
                                            value={form.name}
                                            onChange={(e) => setForm({ ...form, name: e.target.value })}
                                            className="bg-white border-[hsl(var(--divider))] h-9 text-sm"
                                        />
                                    </div>
                                )}
                                <div className="space-y-1">
                                    <Label htmlFor="modal-email" className="text-[11px] uppercase tracking-wider font-semibold text-[hsl(var(--text-muted))]">Email</Label>
                                    <Input
                                        id="modal-email"
                                        type="email"
                                        placeholder="you@example.com"
                                        required
                                        value={form.email}
                                        onChange={(e) => {
                                            setForm({ ...form, email: e.target.value });
                                            setNeedsConfirmation(false);
                                        }}
                                        className="bg-white border-[hsl(var(--divider))] h-9 text-sm"
                                    />
                                </div>
                                {!isForgotPassword && (
                                    <div className="space-y-1">
                                        <Label htmlFor="modal-password" className="text-[11px] uppercase tracking-wider font-semibold text-[hsl(var(--text-muted))]">Password</Label>
                                        <div className="relative">
                                            <Input
                                                id="modal-password"
                                                type={showPassword ? "text" : "password"}
                                                placeholder="••••••••"
                                                required
                                                value={form.password}
                                                onChange={(e) => setForm({ ...form, password: e.target.value })}
                                                className="bg-white border-[hsl(var(--divider))] pr-10 h-9 text-sm"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowPassword(!showPassword)}
                                                className="absolute right-3 top-1/2 -translate-y-1/2 text-[hsl(var(--text-muted))]"
                                            >
                                                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                            </button>
                                        </div>
                                        {isSignup && (
                                            <ul className="text-[9px] flex gap-3 mt-1.5 px-1">
                                                <li className={`flex items-center gap-1 ${passwordRequirements.length ? "text-green-600" : "text-[hsl(var(--text-muted))]"}`}>
                                                    <div className={`w-1.5 h-1.5 rounded-full ${passwordRequirements.length ? "bg-green-600" : "bg-[hsl(var(--divider))]"}`} /> 8+ chars
                                                </li>
                                                <li className={`flex items-center gap-1 ${passwordRequirements.uppercase ? "text-green-600" : "text-[hsl(var(--text-muted))]"}`}>
                                                    <div className={`w-1.5 h-1.5 rounded-full ${passwordRequirements.uppercase ? "bg-green-600" : "bg-[hsl(var(--divider))]"}`} /> Capital
                                                </li>
                                                <li className={`flex items-center gap-1 ${passwordRequirements.special ? "text-green-600" : "text-[hsl(var(--text-muted))]"}`}>
                                                    <div className={`w-1.5 h-1.5 rounded-full ${passwordRequirements.special ? "bg-green-600" : "bg-[hsl(var(--divider))]"}`} /> Special
                                                </li>
                                            </ul>
                                        )}
                                    </div>
                                )}

                                {isSignup && (
                                    <div className="space-y-1">
                                        <Label htmlFor="modal-confirm" className="text-[11px] uppercase tracking-wider font-semibold text-[hsl(var(--text-muted))]">Confirm Password</Label>
                                        <div className="relative">
                                            <Input
                                                id="modal-confirm"
                                                type={showConfirmPassword ? "text" : "password"}
                                                placeholder="••••••••"
                                                required
                                                value={form.confirmPassword}
                                                onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                                                className="bg-white border-[hsl(var(--divider))] pr-10 h-9 text-sm"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                                                className="absolute right-3 top-1/2 -translate-y-1/2 text-[hsl(var(--text-muted))]"
                                            >
                                                {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                            </button>
                                        </div>
                                        {form.confirmPassword.length > 0 && !passwordsMatch && (
                                            <p className="text-[10px] text-red-500">Passwords don&apos;t match</p>
                                        )}
                                    </div>
                                )}

                                {isForgotPassword ? (
                                    <Button
                                        type="submit"
                                        disabled={loading || !form.email.trim()}
                                        className="w-full btn-primary py-2 h-10 mt-2"
                                    >
                                        {loading ? "Please wait..." : "Send Reset Link"}
                                    </Button>
                                ) : (
                                    <Button
                                        type="submit"
                                        disabled={loading || (isSignup && !signupFormValid)}
                                        className="w-full btn-primary py-2 h-10 mt-2"
                                    >
                                        {loading ? "Please wait..." : (isSignup ? "Sign up" : "Log in")}
                                    </Button>
                                )}
                            </form>

                            <div className="mt-5 text-center text-[13px] text-[hsl(var(--text-secondary))]">
                                {isForgotPassword ? (
                                    <button
                                        onClick={() => setMode("login")}
                                        className="text-[hsl(var(--pink-accent))] font-semibold hover:underline"
                                    >
                                        Back to Log in
                                    </button>
                                ) : (
                                    <>
                                        {isSignup ? "Already have an account?" : "Don't have an account?"}{" "}
                                        <button
                                            onClick={() => setMode(isSignup ? "login" : "signup")}
                                            className="text-[hsl(var(--pink-accent))] font-semibold hover:underline"
                                        >
                                            {isSignup ? "Log in" : "Sign up"}
                                        </button>
                                        {!isSignup && (
                                            <div className="mt-2">
                                                <button
                                                    onClick={() => setMode("forgot-password")}
                                                    className="text-[hsl(var(--text-muted))] hover:text-[hsl(var(--pink-accent))] transition-colors"
                                                >
                                                    Forgot Password?
                                                </button>
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        </motion.div>
                    </AnimatePresence>
                </div>
            </DialogContent>
        </Dialog>
    );
};
