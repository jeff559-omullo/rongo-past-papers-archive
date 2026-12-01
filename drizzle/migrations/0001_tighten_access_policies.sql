DROP POLICY "Users and admins can view roles" ON public.user_roles;
CREATE POLICY "Users can view own role"
ON public.user_roles FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

DROP POLICY "Users can view approved papers" ON public.papers;
CREATE POLICY "Users can view approved papers"
ON public.papers FOR SELECT TO authenticated
USING (
  status = 'approved'
  OR uploaded_by = (SELECT auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.user_roles AS roles
    WHERE roles.user_id = (SELECT auth.uid())
      AND roles.role = 'admin'::public.app_role
  )
);

DROP POLICY "Only admins can upload papers" ON public.papers;
CREATE POLICY "Only admins can upload papers"
ON public.papers FOR INSERT TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.user_roles AS roles
    WHERE roles.user_id = (SELECT auth.uid())
      AND roles.role = 'admin'::public.app_role
  )
);

DROP POLICY "Admins and owners can update pending papers" ON public.papers;
CREATE POLICY "Admins and owners can update pending papers"
ON public.papers FOR UPDATE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.user_roles AS roles
    WHERE roles.user_id = (SELECT auth.uid())
      AND roles.role = 'admin'::public.app_role
  )
  OR (uploaded_by = (SELECT auth.uid()) AND status = 'pending')
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.user_roles AS roles
    WHERE roles.user_id = (SELECT auth.uid())
      AND roles.role = 'admin'::public.app_role
  )
  OR (uploaded_by = (SELECT auth.uid()) AND status = 'pending')
);

DROP POLICY "Admins can delete papers" ON public.papers;
CREATE POLICY "Admins can delete papers"
ON public.papers FOR DELETE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.user_roles AS roles
    WHERE roles.user_id = (SELECT auth.uid())
      AND roles.role = 'admin'::public.app_role
  )
);

DROP POLICY "Users can view their own payments and admins can view all" ON public.user_payments;
CREATE POLICY "Users can view their own payments and admins can view all"
ON public.user_payments FOR SELECT TO authenticated
USING (
  user_id = (SELECT auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.user_roles AS roles
    WHERE roles.user_id = (SELECT auth.uid())
      AND roles.role = 'admin'::public.app_role
  )
);

DROP POLICY "Users and admins can view related payment transactions" ON public.mpesa_transactions;
CREATE POLICY "Users and admins can view related payment transactions"
ON public.mpesa_transactions FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.user_roles AS roles
    WHERE roles.user_id = (SELECT auth.uid())
      AND roles.role = 'admin'::public.app_role
  )
  OR EXISTS (
    SELECT 1 FROM public.user_payments AS payment
    WHERE payment.id = mpesa_transactions.payment_id
      AND payment.user_id = (SELECT auth.uid())
  )
);

DROP POLICY "Premium users and admins can view paper files" ON storage.objects;
CREATE POLICY "Premium users and admins can view paper files"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'papers'
  AND (
    EXISTS (
      SELECT 1 FROM public.user_roles AS roles
      WHERE roles.user_id = (SELECT auth.uid())
        AND roles.role = 'admin'::public.app_role
    )
    OR EXISTS (
      SELECT 1 FROM public.user_payments AS payment
      WHERE payment.user_id = (SELECT auth.uid())
        AND payment.status = 'completed'
        AND payment.expires_at > now()
    )
  )
);

DROP POLICY "Admins can upload paper files" ON storage.objects;
CREATE POLICY "Admins can upload paper files"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'papers'
  AND EXISTS (
    SELECT 1 FROM public.user_roles AS roles
    WHERE roles.user_id = (SELECT auth.uid())
      AND roles.role = 'admin'::public.app_role
  )
);

DROP POLICY "Admins can update paper files" ON storage.objects;
CREATE POLICY "Admins can update paper files"
ON storage.objects FOR UPDATE TO authenticated
USING (
  bucket_id = 'papers'
  AND EXISTS (
    SELECT 1 FROM public.user_roles AS roles
    WHERE roles.user_id = (SELECT auth.uid())
      AND roles.role = 'admin'::public.app_role
  )
)
WITH CHECK (
  bucket_id = 'papers'
  AND EXISTS (
    SELECT 1 FROM public.user_roles AS roles
    WHERE roles.user_id = (SELECT auth.uid())
      AND roles.role = 'admin'::public.app_role
  )
);

DROP POLICY "Admins can delete paper files" ON storage.objects;
CREATE POLICY "Admins can delete paper files"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'papers'
  AND EXISTS (
    SELECT 1 FROM public.user_roles AS roles
    WHERE roles.user_id = (SELECT auth.uid())
      AND roles.role = 'admin'::public.app_role
  )
);