INSERT INTO public.user_roles (user_id, role)
SELECT id, 'admin'::public.app_role
FROM public.profiles
WHERE id = 'b44c4de1-5e66-4736-84b2-14da60ee95ed'::uuid
ON CONFLICT (user_id, role) DO NOTHING;
