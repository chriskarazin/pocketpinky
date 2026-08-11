"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
    User,
    CreditCard,
    MessageCircle,
    Activity,
    LogOut,
    Zap,
    History,
    ShieldCheck,
    ArrowUpRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { createClient } from "@/lib/supabase/client";
import { motion } from "framer-motion";

const PACKS = [
    { id: "user-500", label: "500 Messages", price: "$50" },
    { id: "user-1000", label: "1000 Messages", price: "$80" },
];

export default function AccountPage() {
    const router = useRouter();
    const [loading, setLoading] = useState(true);
    const [user, setUser] = useState<any>(null);
    const [profile, setProfile] = useState<any>(null);
    const [isCheckingOut, setIsCheckingOut] = useState(false);
    const [confirmDialog, setConfirmDialog] = useState<{
        isOpen: boolean;
        title: string;
        description: string;
        onConfirm: () => void;
        confirmText?: string;
        showCancel?: boolean;
        isDestructive?: boolean;
    }>({ isOpen: false, title: "", description: "", onConfirm: () => { } });

    useEffect(() => {
        const supabase = createClient();
        if (!supabase) return;

        let profileChannel: any = null;

        const setupUser = async () => {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) {
                router.push("/");
                return;
            }
            setUser(session.user);
            const { data } = await supabase
                .from("profiles")
                .select("*")
                .eq("id", session.user.id)
                .maybeSingle();

            if (data) {
                setProfile(data);
            }
            setLoading(false);
            profileChannel = supabase
                .channel(`profile-${session.user.id}`)
                .on(
                    'postgres_changes',
                    {
                        event: 'UPDATE',
                        schema: 'public',
                        table: 'profiles',
                        filter: `id=eq.${session.user.id}`
                    },
                    (payload: any) => {
                        setProfile((prev: any) => ({ ...prev, ...payload.new }));
                    }
                )
                .subscribe();
        };

        setupUser();

        return () => {
            if (profileChannel) {
                supabase.removeChannel(profileChannel);
            }
        };
    }, [router]);

    const handleSignOut = async () => {
        const supabase = createClient();
        if (supabase) await supabase.auth.signOut();
        router.push("/");
    };

    // Same call the pricing page makes — /api/checkout hands back a Stripe session URL.
    const handleCheckout = async (productId: string) => {
        if (!user) return;
        setIsCheckingOut(true);
        try {
            const res = await fetch("/api/checkout", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ productId, userId: user.id, userEmail: user.email }),
            });
            const data = await res.json();
            if (data.url) {
                window.location.href = data.url;
                return;
            }
            console.error("Checkout error:", data.error);
            setConfirmDialog({
                isOpen: true,
                title: "Couldn't start checkout",
                description: "Something went wrong on the way to the payment page. Please try again in a moment.",
                confirmText: "OK",
                showCancel: false,
                onConfirm: () => { },
            });
        } catch (err) {
            console.error("Checkout error:", err);
            setConfirmDialog({
                isOpen: true,
                title: "Couldn't start checkout",
                description: "Something went wrong on the way to the payment page. Please try again in a moment.",
                confirmText: "OK",
                showCancel: false,
                onConfirm: () => { },
            });
        } finally {
            setIsCheckingOut(false);
        }
    };

    const handleCancelSubscription = () => {
        setConfirmDialog({
            isOpen: true,
            title: "Cancel Subscription?",
            description: "Your Premium access ends immediately and any remaining message credits are cleared. You can resubscribe at any time.",
            isDestructive: true,
            confirmText: "Cancel Subscription",
            onConfirm: async () => {
                setIsCheckingOut(true);
                try {
                    const res = await fetch("/api/cancel-subscription", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                    });
                    const data = await res.json();
                    if (!data.success) throw new Error(data.error || "Cancellation failed");

                    // Mirror the local card immediately; the profiles realtime subscription above
                    // will confirm it, and the webchat listens for this event to drop the tier.
                    setProfile((prev) => ({
                        ...prev,
                        plan: "free",
                        subscription_status: "canceled",
                        subscription_end: null,
                        cancel_at_period_end: false,
                        message_credits: 0,
                    }));
                    window.dispatchEvent(new CustomEvent("pinky-tier-changed", { detail: { tier: "free" } }));
                    setConfirmDialog({
                        isOpen: true,
                        title: "Subscription Cancelled",
                        description: data.message,
                        confirmText: "OK",
                        showCancel: false,
                        onConfirm: () => { },
                    });
                } catch (err) {
                    console.error("Cancellation error:", err);
                    setConfirmDialog({
                        isOpen: true,
                        title: "Cancellation Failed",
                        description: "We couldn't cancel the subscription. Please try again, or contact support if it keeps failing.",
                        confirmText: "OK",
                        showCancel: false,
                        onConfirm: () => { },
                    });
                } finally {
                    setIsCheckingOut(false);
                }
            },
        });
    };

    if (loading) {
        return (
            <div className="min-h-screen bg-[hsl(var(--cream))] flex items-center justify-center">
                <div className="w-12 h-12 rounded-full border-4 border-[hsl(var(--pink-accent))]/20 border-t-[hsl(var(--gold))] animate-spin" />
            </div>
        );
    }

    const planLabels: Record<string, string> = {
        "free": "Free Trial",
        "user-500": "500 Message Pack",
        "user-1000": "1000 Message Pack",
        "premium": "Premium Monthly",
        "ultra_premium": "Ultra Premium (Lifetime)",
        "testing": "Testing Account",
    };

    const getStatusDisplay = (): { text: string; color: string; bg: string; expired?: boolean } => {
        const plan = profile?.plan || "free";
        const status = profile?.subscription_status || "active";
        const end = profile?.subscription_end;
        const createdAt = profile?.created_at;

        if (plan === "free") {
            if (createdAt) {
                const trialEnd = new Date(createdAt);
                trialEnd.setDate(trialEnd.getDate() + 7);
                const now = new Date();
                if (now > trialEnd) return { text: "Trial Expired", color: "text-red-500", bg: "bg-red-50", expired: true };
                const daysLeft = Math.ceil((trialEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
                return { text: `${daysLeft} days left`, color: "text-blue-500", bg: "bg-blue-50" };
            }
            return { text: "Free Trial", color: "text-blue-500", bg: "bg-blue-50" };
        }
        if (plan === "ultra_premium") return { text: "Lifetime", color: "text-[hsl(var(--gold))]", bg: "bg-[hsl(var(--gold))]/10" };

        if (end) {
            const now = new Date();
            const expiry = new Date(end);
            if (now > expiry) return { text: "Expired", color: "text-red-500", bg: "bg-red-50", expired: true };
        }

        if (status === "active") return { text: "Active", color: "text-emerald-500", bg: "bg-emerald-50" };
        if (status === "canceled") return { text: "Canceled", color: "text-orange-500", bg: "bg-orange-50" };
        return { text: "Active", color: "text-emerald-500", bg: "bg-emerald-50" };
    };

    const statusDisplay = getStatusDisplay();

    // Calculate real active days
    const activeDays = profile?.created_at
        ? Math.max(1, Math.ceil((new Date().getTime() - new Date(profile.created_at).getTime()) / (1000 * 60 * 60 * 24)))
        : 1;

    const isPremium = profile?.plan && (profile.plan.includes('premium') || profile.plan.includes('user-'));
    const isUltra = profile?.plan === 'ultra_premium';

    // Daily Limit Logic
    const getDailyLimit = () => {
        if (isUltra || profile?.plan === 'testing') return Infinity;
        if (isPremium) return 20;
        return 10;
    };

    const dailyLimit = getDailyLimit();
    const dailyCount = profile?.daily_message_count || 0;

    const plan: string = profile?.plan || "free";
    // Only a live Stripe subscription can be cancelled — packs are one-off payments and
    // `ultra_premium` is lifetime.
    const hasCancellableSubscription = plan === "premium" && profile?.subscription_status !== "canceled";
    // Message packs top up an existing subscription, so they follow the same rule as the
    // pricing page: subscribers only.
    const canBuyPacks = plan === "premium" || plan === "ultra_premium" || plan.startsWith("user-");
    const showUpgrade = !canBuyPacks && plan !== "testing";
    const renewalDate = profile?.subscription_end
        ? new Date(profile.subscription_end).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })
        : null;

    return (
        <main className="min-h-screen bg-[hsl(var(--cream))] pt-20 pb-20">
            {/* Header / Hero Section - Balanced with Gradient */}
            <div className="bg-gradient-to-br from-white via-[hsl(var(--cream))] to-[hsl(var(--pink-accent))]/10 border-b border-[hsl(var(--divider))] pt-12 pb-12 mb-10 shadow-sm">
                <div className="max-w-6xl mx-auto px-6">
                    <div className="flex flex-col md:flex-row items-center justify-between gap-8">
                        <div className="flex items-center gap-6">
                            <div className="relative group">
                                <div className="w-20 h-20 md:w-24 md:h-24 rounded-[2rem] bg-pink-gradient p-0.5 shadow-soft transition-transform group-hover:scale-105 duration-500">
                                    <div className="w-full h-full rounded-[1.9rem] bg-white flex items-center justify-center">
                                        <User className="w-10 h-10 text-[hsl(var(--pink-accent))]" />
                                    </div>
                                </div>
                                <div className="absolute -bottom-1 -right-1 w-8 h-8 bg-white rounded-full border border-[hsl(var(--divider))] flex items-center justify-center shadow-sm">
                                    <ShieldCheck className="w-4 h-4 text-[hsl(var(--gold))]" />
                                </div>
                            </div>
                            <div className="space-y-1 text-center md:text-left">
                                <h1 className="font-serif text-3xl md:text-4xl text-[hsl(var(--charcoal))]">{profile?.full_name || "User Profile"}</h1>
                                <p className="text-[hsl(var(--text-muted))] text-sm font-medium">{user?.email}</p>
                                <div className="flex items-center gap-2 mt-2 justify-center md:justify-start">
                                    <span className={`px-3 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-widest ${statusDisplay.bg} ${statusDisplay.color} border border-current/10 shadow-sm`}>
                                        {statusDisplay.text}
                                    </span>
                                    <span className="text-[10px] text-[hsl(var(--text-muted))] font-bold uppercase tracking-widest px-2 py-0.5 bg-white/50 rounded-full border border-[hsl(var(--divider))] shadow-sm backdrop-blur-sm">
                                        Member Since {profile?.created_at ? new Date(profile.created_at).getFullYear() : "2024"}
                                    </span>
                                </div>
                            </div>
                        </div>
                        <div className="flex items-center gap-3">
                            <Button variant="ghost" onClick={handleSignOut} className="h-11 px-6 rounded-xl text-[hsl(var(--text-muted))] hover:text-red-600 hover:bg-red-50 font-bold text-xs uppercase tracking-widest transition-colors">
                                <LogOut size={14} className="mr-2" /> Log Out
                            </Button>
                        </div>
                    </div>
                </div>
            </div>

            <div className="max-w-6xl mx-auto px-6">
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                    {/* Left Column: Stats & Plan */}
                    <div className="lg:col-span-2 space-y-8">
                        {/* Stats Row */}
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                            {[
                                {
                                    label: "Daily Messages",
                                    value: `${dailyCount}/${dailyLimit === Infinity ? "∞" : dailyLimit}`,
                                    icon: Zap,
                                    color: "text-amber-500",
                                    bg: "bg-amber-50"
                                },
                                {
                                    label: "Credits Purchased",
                                    value: profile?.message_credits
                                        ? `${Math.max(0, profile.message_credits - (profile.credits_used || 0))} / ${profile.message_credits}`
                                        : "0",
                                    icon: CreditCard,
                                    color: "text-pink-500",
                                    bg: "bg-pink-50"
                                },
                                {
                                    label: "Total Msgs",
                                    value: profile?.total_messages || 0,
                                    icon: MessageCircle,
                                    color: "text-blue-500",
                                    bg: "bg-blue-50"
                                },
                                {
                                    label: "Active Days",
                                    value: activeDays,
                                    icon: Activity,
                                    color: "text-emerald-500",
                                    bg: "bg-emerald-50"
                                }
                            ].map((stat, i) => (
                                <motion.div
                                    key={i}
                                    initial={{ opacity: 0, y: 10 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: i * 0.1 }}
                                    className="bg-white p-5 rounded-3xl border border-[hsl(var(--divider))] shadow-soft hover:shadow-card transition-all group"
                                >
                                    <div className={`w-9 h-9 rounded-xl ${stat.bg} ${stat.color} flex items-center justify-center mb-3 group-hover:scale-110 transition-transform`}>
                                        <stat.icon size={18} />
                                    </div>
                                    <p className="text-[9px] font-bold text-[hsl(var(--text-muted))] uppercase tracking-widest mb-1">{stat.label}</p>
                                    <div className="flex items-end justify-between">
                                        <h3 className="text-xl font-bold text-[hsl(var(--charcoal))] truncate">{stat.value}</h3>
                                        <ArrowUpRight size={12} className="text-[hsl(var(--divider))] group-hover:text-[hsl(var(--pink-accent))] transition-colors" />
                                    </div>
                                </motion.div>
                            ))}
                        </div>

                        {/* Subscription Card - Highlighted but clean */}
                        <div className="bg-[hsl(var(--charcoal))] text-white rounded-[2.5rem] p-8 md:p-10 shadow-card relative overflow-hidden group">
                            <div className="relative z-10 flex flex-col md:flex-row justify-between items-start md:items-center gap-8">
                                <div className="space-y-4 min-w-0">
                                    <div className="flex items-center gap-2">
                                        <div className="p-2 bg-white/10 rounded-lg backdrop-blur-sm">
                                            <ShieldCheck size={18} className="text-[hsl(var(--gold))]" />
                                        </div>
                                        <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-[hsl(var(--gold))]">Current Protection</span>
                                    </div>
                                    <h2 className="font-serif text-3xl md:text-5xl">{planLabels[profile?.plan] || "Free Trial"}</h2>
                                    <p className="text-gray-400 text-sm max-w-sm leading-relaxed">
                                        You have <span className="text-white font-bold">{profile?.message_credits || 0} message credits</span> remaining.{" "}
                                        {!isPremium && "Upgrade to Premium for unlimited vettings and advanced detection."}
                                        {isPremium && profile?.plan === 'premium' && "Your subscription is active. Thank you for being a Premium member!"}
                                        {isPremium && profile?.plan === 'ultra_premium' && "You have lifetime access to all Pink Pill features."}
                                    </p>
                                    {renewalDate && (
                                        <p className="text-[11px] uppercase tracking-widest font-bold text-gray-500">
                                            {profile?.cancel_at_period_end
                                                ? `Access ends ${renewalDate}`
                                                : statusDisplay.expired
                                                    ? `Expired ${renewalDate}`
                                                    : `Renews ${renewalDate}`}
                                        </p>
                                    )}
                                </div>

                                {/* Actions. An expired trial has nothing else to do here, so the
                                    upgrade button is the loudest thing on the page. */}
                                <div className="w-full md:w-[280px] md:shrink-0 space-y-3">
                                    {showUpgrade && (
                                        <>
                                            {statusDisplay.expired && (
                                                <p className="text-xs font-semibold text-red-300 leading-snug">
                                                    Your trial has ended — upgrade to keep chatting.
                                                </p>
                                            )}
                                            {/* Two stacked lines: the label and the price together are
                                                wider than this column, and the Button base sets
                                                `whitespace-nowrap`, so a single line gets clipped by the
                                                card's `overflow-hidden`. */}
                                            <Button
                                                onClick={() => handleCheckout("premium")}
                                                disabled={isCheckingOut}
                                                className={`w-full flex-col gap-0.5 px-4 rounded-2xl font-bold uppercase tracking-wider transition-all ${statusDisplay.expired
                                                    ? "h-16 bg-[hsl(var(--gold))] text-[hsl(var(--charcoal))] hover:bg-[hsl(var(--gold))]/90 shadow-lg"
                                                    : "h-14 bg-white text-[hsl(var(--charcoal))] hover:bg-white/90"}`}
                                            >
                                                <span className="text-xs">
                                                    {isCheckingOut ? "Please wait..." : "Upgrade to Premium"}
                                                </span>
                                                {!isCheckingOut && (
                                                    <span className="text-[10px] font-semibold normal-case tracking-normal opacity-70">
                                                        $24.97 per month
                                                    </span>
                                                )}
                                            </Button>
                                        </>
                                    )}

                                    {canBuyPacks && (
                                        <div className="space-y-2">
                                            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">Top up messages</p>
                                            {PACKS.map((pack) => (
                                                <Button
                                                    key={pack.id}
                                                    onClick={() => handleCheckout(pack.id)}
                                                    disabled={isCheckingOut}
                                                    className="w-full h-11 justify-between px-4 rounded-2xl bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold uppercase tracking-wider border border-white/10"
                                                >
                                                    <span>{pack.label}</span>
                                                    <span className="text-[hsl(var(--gold))]">{pack.price}</span>
                                                </Button>
                                            ))}
                                        </div>
                                    )}

                                    {hasCancellableSubscription && (
                                        <Button
                                            variant="ghost"
                                            onClick={handleCancelSubscription}
                                            disabled={isCheckingOut}
                                            className="w-full h-10 rounded-2xl text-[10px] font-bold uppercase tracking-wider text-gray-400 hover:text-red-300 hover:bg-white/5"
                                        >
                                            Cancel Subscription
                                        </Button>
                                    )}
                                </div>
                            </div>
                            {/* Decorative background element */}
                            <div className="absolute -right-10 -bottom-10 w-48 h-48 bg-pink-accent/10 rounded-full blur-[60px] group-hover:bg-pink-accent/20 transition-all duration-700" />
                        </div>
                    </div>

                    {/* Right Column: Activity & Account */}
                    <div className="space-y-8">
                        {/* Activity Feed */}
                        <div className="bg-white rounded-[2rem] border border-[hsl(var(--divider))] shadow-soft overflow-hidden">
                            <div className="px-8 py-6 border-b border-[hsl(var(--divider))] flex justify-between items-center">
                                <h3 className="font-serif text-xl text-[hsl(var(--charcoal))]">Account Milestones</h3>
                                <History size={16} className="text-[hsl(var(--gold))]" />
                            </div>
                            <div className="p-4 space-y-1">
                                {[
                                    {
                                        event: "Last Message",
                                        detail: profile?.last_message_at ? `Sent on ${new Date(profile.last_message_at).toLocaleDateString()}` : "No messages sent yet",
                                        date: profile?.last_message_at ? "Recent" : "N/A",
                                        color: "text-emerald-500"
                                    },
                                    {
                                        event: "Last Login",
                                        detail: profile?.last_sign_in ? `Active at ${new Date(profile.last_sign_in).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : "First session active",
                                        date: profile?.last_sign_in ? "Today" : "Just now",
                                        color: "text-blue-500"
                                    },
                                    {
                                        event: "Account Created",
                                        detail: `Joined the Pink Pill community`,
                                        date: profile?.created_at ? new Date(profile.created_at).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : "Recently",
                                        color: "text-amber-500"
                                    },
                                ].map((item, i) => (
                                    <div key={i} className="flex items-center gap-4 p-4 rounded-2xl hover:bg-gray-50 transition-all group cursor-pointer">
                                        <div className={`w-2 h-2 rounded-full ${item.color.replace('text', 'bg')} flex-shrink-0 group-hover:scale-125 transition-transform`} />
                                        <div className="flex-1 min-w-0">
                                            <p className="text-sm font-bold text-[hsl(var(--charcoal))] truncate">{item.event}</p>
                                            <p className="text-[10px] text-[hsl(var(--text-muted))] truncate font-medium">{item.detail}</p>
                                        </div>
                                        <p className="text-[9px] font-bold text-[hsl(var(--text-muted))] uppercase whitespace-nowrap">{item.date}</p>
                                    </div>
                                ))}
                            </div>
                            <div className="px-8 py-4 bg-gray-50 text-center">
                                <p className="text-[10px] text-[hsl(var(--text-muted))] font-medium">Activity is logged in real-time to ensure your vetting clarity.</p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <ConfirmDialog
                isOpen={confirmDialog.isOpen}
                onClose={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
                onConfirm={confirmDialog.onConfirm}
                title={confirmDialog.title}
                description={confirmDialog.description}
                confirmText={confirmDialog.confirmText}
                showCancel={confirmDialog.showCancel}
                isDestructive={confirmDialog.isDestructive}
            />
        </main>
    );
}
