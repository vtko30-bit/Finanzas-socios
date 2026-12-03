-- Respaldo privado por gasto (comprobantes de transferencia, boletas, etc.).
-- Los archivos viven en Storage; la app los lista por organization_id/transaction_id.

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'gasto-comprobantes',
  'gasto-comprobantes',
  false,
  10485760,
  array['application/pdf', 'image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
