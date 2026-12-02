-- Make jcode436@gmail.com an admin when the account already exists
INSERT INTO public.user_roles (user_id, role)
SELECT id, 'admin'::app_role
FROM auth.users
WHERE email = 'jcode436@gmail.com'
ON CONFLICT (user_id, role) DO NOTHING;

-- Assign the role automatically if this account is created later
CREATE OR REPLACE FUNCTION public.assign_jcode436_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF lower(NEW.email) = 'jcode436@gmail.com' THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'admin'::app_role)
    ON CONFLICT (user_id, role) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS assign_jcode436_admin_trigger ON auth.users;
CREATE TRIGGER assign_jcode436_admin_trigger
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.assign_jcode436_admin();
