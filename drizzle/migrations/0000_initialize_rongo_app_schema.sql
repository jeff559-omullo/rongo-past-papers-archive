CREATE TYPE public.app_role AS ENUM ('admin', 'user');

CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL DEFAULT 'user',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
GRANT USAGE ON TYPE public.app_role TO authenticated, service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.papers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  course_id text NOT NULL,
  course_name text NOT NULL,
  course_code text NOT NULL,
  year integer NOT NULL CHECK (year BETWEEN 1 AND 4),
  exam_type text NOT NULL CHECK (exam_type IN ('mid-semester', 'end-semester', 'cat', 'assignment')),
  academic_year text NOT NULL,
  semester integer NOT NULL CHECK (semester IN (1, 2)),
  file_name text NOT NULL,
  file_url text NOT NULL,
  uploaded_by uuid NOT NULL,
  upload_date timestamptz NOT NULL DEFAULT now(),
  download_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_notes text
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.papers TO authenticated;
GRANT ALL ON public.papers TO service_role;
ALTER TABLE public.papers ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.user_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  amount numeric(10,2) NOT NULL DEFAULT 50.00,
  currency varchar(3) NOT NULL DEFAULT 'KES',
  payment_method varchar(20) NOT NULL DEFAULT 'mpesa',
  transaction_id varchar(100),
  phone_number varchar(15),
  status varchar(20) NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '4 months')
);
GRANT SELECT, INSERT ON public.user_payments TO authenticated;
GRANT ALL ON public.user_payments TO service_role;
ALTER TABLE public.user_payments ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.mpesa_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.user_payments(id) ON DELETE RESTRICT,
  merchant_request_id varchar(100),
  checkout_request_id varchar(100),
  result_code integer,
  result_desc text,
  amount numeric(10,2),
  mpesa_receipt_number varchar(100),
  phone_number varchar(15),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.mpesa_transactions TO authenticated;
GRANT ALL ON public.mpesa_transactions TO service_role;
ALTER TABLE public.mpesa_transactions ENABLE ROW LEVEL SECURITY;

CREATE INDEX papers_status_upload_date_idx ON public.papers (status, upload_date DESC);
CREATE INDEX papers_uploaded_by_idx ON public.papers (uploaded_by);
CREATE INDEX user_payments_user_status_expiry_idx ON public.user_payments (user_id, status, expires_at DESC);
CREATE INDEX mpesa_transactions_payment_id_idx ON public.mpesa_transactions (payment_id);

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role
  );
$$;
REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_admin(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_role(_user_id, 'admin'::public.app_role);
$$;
REVOKE ALL ON FUNCTION public.is_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.user_has_access(user_uuid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    user_uuid = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_payments
      WHERE user_id = user_uuid
        AND status = 'completed'
        AND expires_at > now()
    ),
    false
  );
$$;
REVOKE ALL ON FUNCTION public.user_has_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_has_access(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'user'::public.app_role);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO service_role;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();

CREATE POLICY "Users and admins can view roles"
ON public.user_roles FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin((SELECT auth.uid()))));

CREATE POLICY "Users can view approved papers"
ON public.papers FOR SELECT TO authenticated
USING (status = 'approved' OR uploaded_by = (SELECT auth.uid()) OR (SELECT public.is_admin((SELECT auth.uid()))));

CREATE POLICY "Only admins can upload papers"
ON public.papers FOR INSERT TO authenticated
WITH CHECK ((SELECT public.is_admin((SELECT auth.uid()))));

CREATE POLICY "Admins and owners can update pending papers"
ON public.papers FOR UPDATE TO authenticated
USING ((SELECT public.is_admin((SELECT auth.uid()))) OR (uploaded_by = (SELECT auth.uid()) AND status = 'pending'))
WITH CHECK ((SELECT public.is_admin((SELECT auth.uid()))) OR (uploaded_by = (SELECT auth.uid()) AND status = 'pending'));

CREATE POLICY "Admins can delete papers"
ON public.papers FOR DELETE TO authenticated
USING ((SELECT public.is_admin((SELECT auth.uid()))));

CREATE POLICY "Users can view their own payments and admins can view all"
ON public.user_payments FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin((SELECT auth.uid()))));

CREATE POLICY "Users can create pending payments at the configured price"
ON public.user_payments FOR INSERT TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND amount = 50.00
  AND currency = 'KES'
  AND payment_method = 'mpesa'
  AND status = 'pending'
  AND expires_at >= now()
  AND expires_at <= now() + interval '4 months'
);

CREATE POLICY "Users and admins can view related payment transactions"
ON public.mpesa_transactions FOR SELECT TO authenticated
USING (
  (SELECT public.is_admin((SELECT auth.uid())))
  OR EXISTS (
    SELECT 1 FROM public.user_payments AS payment
    WHERE payment.id = payment_id
      AND payment.user_id = (SELECT auth.uid())
  )
);

CREATE POLICY "Premium users and admins can view paper files"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'papers'
  AND (
    (SELECT public.is_admin((SELECT auth.uid())))
    OR (SELECT public.user_has_access((SELECT auth.uid())))
  )
);

CREATE POLICY "Admins can upload paper files"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'papers' AND (SELECT public.is_admin((SELECT auth.uid()))));

CREATE POLICY "Admins can update paper files"
ON storage.objects FOR UPDATE TO authenticated
USING (bucket_id = 'papers' AND (SELECT public.is_admin((SELECT auth.uid()))))
WITH CHECK (bucket_id = 'papers' AND (SELECT public.is_admin((SELECT auth.uid()))));

CREATE POLICY "Admins can delete paper files"
ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'papers' AND (SELECT public.is_admin((SELECT auth.uid()))));