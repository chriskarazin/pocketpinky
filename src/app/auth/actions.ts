"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import type { User } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import { headers } from "next/headers";
import { EMAIL_LOGO_BASE64 } from "./email-logo";

const COLORS = {
    cream: "#FFFCF9",
    charcoal: "#2D2A27",
    pink: "#D4737A",
    wine: "#8B3A4C",
    gold: "#C9A55C",
    divider: "#EDE8E3",
    textMuted: "#9B9590",
};

// Attached inline as cid:logo. The bytes are compiled into the bundle (see ./email-logo), so
// sending an email never depends on a network fetch or on reading from the filesystem.
const logoAttachments = [
    { filename: "pinky.png", content: Buffer.from(EMAIL_LOGO_BASE64, "base64"), cid: "logo" },
];

const emailWrapper = (content: string) => `
    <div style="background-color: ${COLORS.cream}; padding: 40px 20px; font-family: 'Montserrat', Helvetica, Arial, sans-serif; color: ${COLORS.charcoal}; line-height: 1.6;">
        <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid ${COLORS.divider}; border-radius: 8px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.05);">
            <div style="padding: 40px; text-align: center; border-bottom: 1px solid ${COLORS.divider};">
                <img src="cid:logo" alt="Pinky Pill" style="width: 80px; height: auto; margin-bottom: 20px;" />
                <h1 style="font-family: 'Cormorant Garamond', Georgia, serif; font-size: 28px; margin: 0; letter-spacing: 2px; text-transform: uppercase;">Pinky Pill</h1>
                <p style="font-size: 10px; color: ${COLORS.pink}; margin-top: 5px; letter-spacing: 1px; font-weight: bold;">YOUR AI BIG SISTER FOR DATING CLARITY</p>
            </div>
            <div style="padding: 40px;">
                ${content}
            </div>
            <div style="padding: 30px; background-color: #fafafa; border-top: 1px solid ${COLORS.divider}; text-align: center;">
                <p style="font-size: 11px; color: ${COLORS.textMuted}; margin: 0;">
                    &copy; ${new Date().getFullYear()} Pinky Pill. All rights reserved.
                </p>
                <p style="font-size: 10px; color: ${COLORS.textMuted}; margin-top: 10px;">
                    Stay sharp. Trust Pinky.
                </p>
            </div>
        </div>
    </div>
`;

const createBrevoTransporter = () => {
    return nodemailer.createTransport({
        host: "smtp-relay.brevo.com",
        port: 587,
        secure: false,
        auth: {
            user: process.env.BREVO_SMTP_USER,
            pass: process.env.BREVO_SMTP_KEY,
        },
    });
};

const getOrigin = async () => {
    const headersList = await headers();
    const host = headersList.get("host") || "";
    const protocol = host.includes("localhost") ? "http" : "https";
    return `${protocol}://${host}`;
};

const requireBrevoCredentials = () => {
    if (!process.env.BREVO_SMTP_KEY || !process.env.BREVO_SMTP_USER) {
        throw new Error('Brevo SMTP credentials not configured (BREVO_SMTP_USER & BREVO_SMTP_KEY)');
    }
};

/** The confirmation email body, shared by first signup and by every resend. */
const confirmationEmailBody = (confirmLink: string, intro: string) => emailWrapper(`
    <h2 style="font-family: 'Cormorant Garamond', Georgia, serif; font-size: 24px; color: ${COLORS.charcoal}; margin-top: 0;">Welcome to clarity.</h2>
    <p style="font-size: 15px; color: #4a4a4a; margin-bottom: 25px;">
        ${intro}
    </p>
    <div style="text-align: center; margin: 35px 0;">
        <a href="${confirmLink}" style="display: inline-block; background-color: ${COLORS.charcoal}; color: ${COLORS.cream}; padding: 18px 36px; text-decoration: none; border-radius: 2px; font-weight: 600; font-size: 13px; text-transform: uppercase; letter-spacing: 2px; transition: all 0.3s;">
            Activate Account
        </a>
    </div>
    <p style="font-size: 13px; color: ${COLORS.textMuted}; text-align: center;">
        If the button above doesn't work, copy and paste this link:<br/>
        <a href="${confirmLink}" style="color: ${COLORS.pink}; word-break: break-all; text-decoration: none;">${confirmLink}</a>
    </p>
`);

export async function handleSignUp({
    email,
    password,
    name,
}: {
    email: string;
    password: string;
    name?: string;
}) {
    console.log('[Signup] Starting signup process for:', email);
    try {
        const supabase = createAdminClient();
        const origin = await getOrigin();
        // Create the account and mint its confirmation link in a single call.
        //
        // generateLink({ type: "signup" }) creates the user as unconfirmed if they don't exist, and
        // refreshes the link if they exist but never confirmed. Doing it in one step (rather than
        // createUser followed by generateLink) means a later failure can no longer leave behind an
        // orphaned unconfirmed account that is permanently stuck on "User already registered" —
        // such a user can now simply sign up again and get a fresh link.
        const { data, error: linkError } = await supabase.auth.admin.generateLink({
            type: "signup",
            email,
            password,
            options: {
                data: { full_name: name || undefined },
                redirectTo: `${origin}/auth/callback`,
            },
        });

        if (linkError) {
            console.error('[Signup] Link generation error:', linkError);
            throw linkError;
        }

        const token_hash = data?.properties?.hashed_token;
        if (!token_hash) {
            throw new Error('Failed to generate confirmation token');
        }

        console.log('[Signup] Account provisioned:', data?.user?.id);

        const confirmLink = `${origin}/auth/callback?token_hash=${token_hash}&type=signup`;

        requireBrevoCredentials();

        const transporter = createBrevoTransporter();

        const sendResult = await transporter.sendMail({
            from: {
                name: "Pinky Pill",
                address: process.env.BREVO_FROM_EMAIL || "noreply@pinkypill.com"
            },
            to: email,
            subject: "Confirm your signup | Pinky Pill",
            html: confirmationEmailBody(
                confirmLink,
                "Thank you for joining Pinky Pill. You're one step away from spotting patterns and getting the verdicts you deserve.",
            ),
            attachments: logoAttachments,
        });

        console.log('[Signup] Confirmation email sent successfully:', sendResult);

        // Name the address back to the user: it is the fastest way for them to catch a typo,
        // and telling them about spam up front saves a support round-trip.
        return {
            success: true,
            message: `We sent a confirmation link to ${email}. It can take a minute to arrive — if it isn't there, check your spam or junk folder.`,
        };
    } catch (err: unknown) {
        console.error('[Signup] Error occurred:', err);
        const errorMessage = err instanceof Error ? err.message : "Something went wrong.";
        return { success: false, error: errorMessage };
    }
}

/**
 * Supabase's admin API has no lookup-by-email, so page through the user list until we hit it.
 * Mirrors the pagination in `/api/admin/users`.
 */
async function findUserByEmail(supabase: ReturnType<typeof createAdminClient>, email: string) {
    const perPage = 1000;
    for (let page = 1; ; page++) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
        if (error) throw error;
        // Cast: the success/error union types `users` as `User[] | []`, which collapses the
        // callback parameter to `never`.
        const users = data.users as User[];
        const match = users.find((u) => u.email?.toLowerCase() === email);
        if (match) return match;
        if (data.users.length < perPage) return null;
    }
}

// Soft abuse guard only. On serverless this map lives per instance and resets on a cold start,
// so it blunts repeated clicks rather than acting as a real rate limiter.
const RESEND_COOLDOWN_MS = 60_000;
const lastResendAt = new Map<string, number>();

/**
 * Re-sends a confirmation link to an account that was created but never confirmed — the
 * self-recovery path for a confirmation email that was quarantined, bounced or simply lost.
 *
 * Deliberately does NOT touch the account: no `createUser`, and no `generateLink({ type: "signup" })`
 * either, because that variant requires a password and would overwrite the one the user already set.
 * A `magiclink` link is minted instead; GoTrue confirms an unconfirmed user when it is verified, so
 * the user lands confirmed *and* signed in.
 */
export async function handleResendConfirmation(email: string) {
    const address = email.trim().toLowerCase();
    // Same reply whether or not the address is registered, so this can't be used to enumerate users.
    const genericMessage = `If ${address} has an unconfirmed account, a new confirmation link is on its way. It can take a minute — check your spam or junk folder too.`;

    try {
        if (!address) {
            return { success: false, error: "Enter your email address first." };
        }

        const previous = lastResendAt.get(address);
        if (previous && Date.now() - previous < RESEND_COOLDOWN_MS) {
            return { success: true, message: genericMessage };
        }
        lastResendAt.set(address, Date.now());

        const supabase = createAdminClient();
        const user = await findUserByEmail(supabase, address);

        if (!user) {
            console.log('[Resend] No account for address, replying generically');
            return { success: true, message: genericMessage };
        }

        if (user.email_confirmed_at) {
            console.log('[Resend] Account already confirmed:', user.id);
            return {
                success: true,
                message: "This account is already confirmed. Log in as normal, or use Forgot Password if you can't remember it.",
            };
        }

        const origin = await getOrigin();
        const { data, error: linkError } = await supabase.auth.admin.generateLink({
            type: "magiclink",
            email: address,
            options: { redirectTo: `${origin}/auth/callback` },
        });

        if (linkError) {
            console.error('[Resend] Link generation error:', linkError);
            throw linkError;
        }

        const token_hash = data?.properties?.hashed_token;
        if (!token_hash) {
            throw new Error('Failed to generate confirmation token');
        }

        const confirmLink = `${origin}/auth/callback?token_hash=${token_hash}&type=magiclink&next=/account`;

        requireBrevoCredentials();

        const transporter = createBrevoTransporter();

        await transporter.sendMail({
            from: {
                name: "Pinky Pill",
                address: process.env.BREVO_FROM_EMAIL || "noreply@pinkypill.com"
            },
            to: address,
            subject: "Your new confirmation link | Pinky Pill",
            html: confirmationEmailBody(
                confirmLink,
                "Here's a fresh link to activate your Pinky Pill account. It replaces the one from your signup email, so use this one.",
            ),
            attachments: logoAttachments,
        });

        console.log('[Resend] Confirmation email re-sent for:', user.id);

        return {
            success: true,
            message: `A new confirmation link is on its way to ${address}. It can take a minute — check your spam or junk folder too.`,
        };
    } catch (err: unknown) {
        // Let the user try again immediately if the send itself failed.
        lastResendAt.delete(address);
        console.error('[Resend] Error occurred:', err);
        const errorMessage = err instanceof Error ? err.message : "Something went wrong.";
        return { success: false, error: errorMessage };
    }
}

export async function sendPaymentConfirmationEmail(email: string, productId: string = "premium") {
    try {
        if (!process.env.BREVO_SMTP_KEY || !process.env.BREVO_SMTP_USER) {
            throw new Error('Brevo SMTP credentials not configured');
        }

        const PRODUCT_TEMPLATES: Record<string, { subject: string, title: string, body: string, features: string[] }> = {
            premium: {
                subject: "Welcome to Premium | Pinky Pill",
                title: "Access Granted.",
                body: "Your Premium subscription is now active. You have full access to Pinky Pill's vetting modes.",
                features: ["Ask unlimited questions", "Access all vetting modes", "Get instant verdicts on patterns"]
            },
            patterns: {
                subject: "Your 49 Patterns Guide | Pinky Pill",
                title: "Master the Patterns.",
                body: "Thank you for purchasing the 49 Patterns Field Guide. Your digital copy is ready for exploration.",
                features: ["Comprehensive pattern breakdown", "Red flag spotting techniques", "Real-world examples", "Updated monthly insights"]
            },
            swirling: {
                subject: "Your Swirling Success Guide | Pinky Pill",
                title: "Expertise Awaits.",
                body: "Thank you for purchasing the Swirling Success Guide. You're now equipped with IR expertise.",
                features: ["Interpersonal relationship strategies", "Communication blueprints", "Psychology-backed insights", "Actionable success steps"]
            },
            bundle: {
                subject: "Your Ultimate Guide Bundle | Pinky Pill",
                title: "The Full Arsenal.",
                body: "You've unlocked both the 49 Patterns and Swirling Success guides. Your journey to clarity starts now.",
                features: ["49 Patterns Field Guide", "Swirling Success Guide", "Bonus integration strategies", "Lifetime updates"]
            }
        };

        const template = PRODUCT_TEMPLATES[productId] || PRODUCT_TEMPLATES.premium;
        const transporter = createBrevoTransporter();

        // Without a fallback this CTA renders as href="undefined" in a paying customer's receipt
        // whenever the env var is missing. The Stripe webhook that triggers this email posts to our
        // own domain, so the request host is a safe second choice.
        const appUrl = process.env.NEXT_PUBLIC_APP_URL || (await getOrigin().catch(() => ""));
        if (!appUrl) {
            console.warn('[PaymentEmail] No NEXT_PUBLIC_APP_URL and no request host — CTA link will be empty');
        }

        const mailOptions = {
            from: {
                name: "Pinky Pill",
                address: process.env.BREVO_FROM_EMAIL || "noreply@pinkypill.com"
            },
            to: email,
            subject: template.subject,
            html: emailWrapper(`
                <h2 style="font-family: 'Cormorant Garamond', Georgia, serif; font-size: 24px; color: ${COLORS.charcoal}; margin-top: 0;">${template.title}</h2>
                <p style="font-size: 15px; color: #4a4a4a; margin-bottom: 25px;">
                    ${template.body}
                </p>
                <div style="text-align: center; margin: 35px 0;">
                    <a href="${appUrl}" style="display: inline-block; background-color: ${COLORS.charcoal}; color: ${COLORS.cream}; padding: 18px 36px; text-decoration: none; border-radius: 2px; font-weight: 600; font-size: 13px; text-transform: uppercase; letter-spacing: 2px; transition: all 0.3s;">
                        ${productId === 'premium' ? 'Start Chatting' : 'Start Reading'}
                    </a>
                </div>
                <p style="font-size: 14px; color: #4a4a4a;">
                    What's included in your purchase:
                    <ul style="text-align: left; display: inline-block; margin-top: 10px;">
                        ${template.features.map(f => `<li>${f}</li>`).join('')}
                    </ul>
                </p>
                <p style="font-size: 13px; color: ${COLORS.textMuted}; text-align: center; margin-top: 30px;">
                    Stay sharp. Trust Pinky.
                </p>
            `),
            attachments: logoAttachments,
        };

        const result = await transporter.sendMail(mailOptions);
        return { success: true };
    } catch (err: unknown) {
        console.error('[PaymentEmail] Error sending confirmation email:', err);
        const errorMessage = err instanceof Error ? err.message : "Unknown error occurred";
        return { success: false, error: errorMessage };
    }
}

export async function handleResetPassword(email: string) {
    try {
        const supabase = createAdminClient();
        const origin = await getOrigin();
        const { data, error: linkError } = await supabase.auth.admin.generateLink({
            type: "recovery",
            email,
            options: {
                redirectTo: `${origin}/auth/callback?next=/auth/reset-password`,
            },
        });

        if (linkError) {
            console.error('Link generation error:', linkError);
            throw linkError;
        }

        const token_hash = data?.properties?.hashed_token;
        if (!token_hash) {
            throw new Error('Failed to generate recovery token');
        }

        const confirmLink = `${origin}/auth/callback?token_hash=${token_hash}&type=recovery&next=/auth/reset-password`;

        console.log('Token hash flow used for recovery');
        console.log('Recovery link generated successfully');
        if (!process.env.BREVO_SMTP_KEY || !process.env.BREVO_SMTP_USER) {
            throw new Error('Brevo SMTP credentials not configured');
        }

        const transporter = createBrevoTransporter();

        const mailOptions = {
            from: {
                name: "Pinky Pill",
                address: process.env.BREVO_FROM_EMAIL || "noreply@pinkypill.com" // Set your verified sender email
            },
            to: email,
            subject: "Reset your password | Pinky Pill",
            html: emailWrapper(`
                <h2 style="font-family: 'Cormorant Garamond', Georgia, serif; font-size: 24px; color: ${COLORS.charcoal}; margin-top: 0;">Access Request</h2>
                <p style="font-size: 15px; color: #4a4a4a; margin-bottom: 25px;">
                    We received a request to reset your password. If you didn't initiate this, you can safely ignore this email.
                </p>
                <div style="text-align: center; margin: 35px 0;">
                    <a href="${confirmLink}" style="display: inline-block; background-color: ${COLORS.charcoal}; color: ${COLORS.cream}; padding: 18px 36px; text-decoration: none; border-radius: 2px; font-weight: 600; font-size: 13px; text-transform: uppercase; letter-spacing: 2px; transition: all 0.3s;">
                        Reset Password
                    </a>
                </div>
                <p style="font-size: 13px; color: ${COLORS.textMuted}; text-align: center;">
                    If the button above doesn't work, copy and paste this link:<br/>
                    <a href="${confirmLink}" style="color: ${COLORS.pink}; word-break: break-all; text-decoration: none;">${confirmLink}</a>
                </p>
            `),
            attachments: logoAttachments,
        };

        const sendResult = await transporter.sendMail(mailOptions);
        console.log('Brevo response:', sendResult);

        return { success: true, message: "Check your email for the password reset link." };
    } catch (err: unknown) {
        console.error('Reset password error:', err);
        const errorMessage = err instanceof Error ? err.message : "Something went wrong.";
        return { success: false, error: errorMessage };
    }
}