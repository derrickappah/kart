-- Allow direct DB admin sessions (e.g. Supabase Dashboard Table Editor / SQL Editor)
-- where auth.role() and auth.uid() are NULL, while still blocking non-admin
-- PostgREST (anon/authenticated) clients from modifying restricted profile fields.

CREATE OR REPLACE FUNCTION public.check_profile_update_restrictions()
RETURNS TRIGGER AS $$
BEGIN
  -- Allow service_role requests, direct DB admin sessions (no PostgREST JWT role),
  -- or authenticated admin users.
  IF auth.role() = 'service_role'
     OR (current_user IN ('postgres', 'supabase_admin') AND COALESCE(auth.role(), '') NOT IN ('anon', 'authenticated'))
     OR EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = auth.uid()
       AND is_admin = true
     ) THEN
    RETURN NEW;
  END IF;

  -- Prevent non-admins from modifying is_admin
  IF NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
    RAISE EXCEPTION 'Cannot modify is_admin field';
  END IF;

  -- Prevent non-admins from modifying banned
  IF NEW.banned IS DISTINCT FROM OLD.banned THEN
    RAISE EXCEPTION 'Cannot modify banned field';
  END IF;

  -- Prevent non-admins from modifying is_verified
  IF NEW.is_verified IS DISTINCT FROM OLD.is_verified THEN
    RAISE EXCEPTION 'Cannot modify is_verified field';
  END IF;

  -- Prevent non-admins from modifying verification_status to anything other than 'Pending'
  IF NEW.verification_status IS DISTINCT FROM OLD.verification_status THEN
    IF NEW.verification_status IS DISTINCT FROM 'Pending' THEN
      RAISE EXCEPTION 'Cannot modify verification_status to %', NEW.verification_status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
