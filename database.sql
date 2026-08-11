-- Pocket Pinky — schema for the `public` schema.
--
-- Regenerated 2026-08-11 against the live project. The previous version of this file was stale:
-- it was missing 10 columns the app reads and declared a `trial_end_date` column that does not
-- exist in production, which misled the launch investigation.
--
-- PROVENANCE — read before trusting a line of this:
--   * Column names, types and defaults below were read from the live database (PostgREST's
--     OpenAPI description of the exposed schema) and are accurate as of 2026-08-11.
--   * `profiles` is the ONLY table exposed in the public schema.
--   * NOT NULL and UNIQUE constraints, indexes, RLS policies and function bodies are NOT
--     readable through that endpoint. Everything below the table definition is carried forward
--     from the previous version of this file and is UNVERIFIED against production — see the
--     note above `handle_new_user`, which is known to differ.

CREATE TABLE IF NOT EXISTS public.profiles (
  id                     UUID REFERENCES auth.users ON DELETE CASCADE PRIMARY KEY,

  -- Identity
  email                  TEXT,
  full_name              TEXT,
  phone                  TEXT,
  auth_provider          TEXT,
  provider               TEXT,          -- second provider column; both exist in production
  email_verified         BOOLEAN,

  -- Billing
  plan                   TEXT,          -- 'free' | 'premium' | 'ultra_premium' | 'user-500' | 'user-1000' | 'testing'
  subscription_status    TEXT,          -- 'active' | 'canceled'
  subscription_end       TIMESTAMPTZ,
  cancel_at_period_end   BOOLEAN DEFAULT FALSE,
  stripe_customer_id     TEXT,
  stripe_subscription_id TEXT,

  -- Usage
  message_credits        INTEGER DEFAULT 0,
  credits_used           INTEGER DEFAULT 0,
  daily_message_count    INTEGER DEFAULT 0,
  total_messages         INTEGER DEFAULT 0,
  last_message_at        TIMESTAMPTZ,

  -- Timestamps
  last_sign_in           TIMESTAMPTZ,
  created_at             TIMESTAMPTZ,
  updated_at             TIMESTAMPTZ
);

-- NOTE: there is no `trial_end_date` column. The 7-day trial is computed in the app from
-- `created_at` (see src/app/(with-header)/account/page.tsx), not stored.

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
CREATE POLICY "Users can view their own profile"
ON public.profiles FOR SELECT
USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
CREATE POLICY "Users can update their own profile"
ON public.profiles FOR UPDATE
USING (auth.uid() = id);

-- UNVERIFIED, AND KNOWN TO DIFFER FROM PRODUCTION.
-- The previous version of this function inserted into `trial_end_date`. That column does not
-- exist, so in production that INSERT would raise — and `EXCEPTION WHEN OTHERS THEN RETURN NEW`
-- would swallow it, leaving the new user with no profile row. Every one of the 28 live users
-- does have a profile row, so the deployed function cannot be the one that was in this file.
-- What follows is the corrected version. Diff it against the live definition in the Supabase
-- SQL editor before running it anywhere:
--   SELECT prosrc FROM pg_proc WHERE proname = 'handle_new_user';
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- Basic cleanup
  DELETE FROM public.profiles WHERE id = NEW.id OR email = NEW.email;

  INSERT INTO public.profiles (
    id,
    email,
    full_name,
    plan,
    subscription_status,
    created_at,
    updated_at,
    auth_provider
  )
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', 'User'),
    'free',
    NULL,
    NOW(),
    NOW(),
    NEW.app_metadata->>'provider'
  );

  RETURN NEW;
-- Swallowing every exception is why a broken INSERT here fails silently rather than failing the
-- signup. Keep that in mind if profiles ever go missing again.
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_profiles_updated_at ON public.profiles;
CREATE TRIGGER set_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
