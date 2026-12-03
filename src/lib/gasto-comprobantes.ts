import { NextResponse } from "next/server";
import { getUserOrganization } from "@/lib/organization";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const GASTO_COMPROBANTES_BUCKET = "gasto-comprobantes";
export const GASTO_COMPROBANTE_MAX_BYTES = 10 * 1024 * 1024;

export const GASTO_COMPROBANTE_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

export type GastoComprobanteTx = {
  id: string;
  date: string;
  amount: number;
  counterparty: string;
  description: string;
};

export type GastoComprobanteItem = {
  name: string;
  path: string;
  size: number;
  updatedAt: string | null;
  url: string;
};

export function sanitizeComprobanteFileName(name: string): string {
  const base = String(name || "comprobante")
    .split(/[\\/]/)
    .pop()!
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return base || "comprobante";
}

export function comprobanteMimeType(fileName: string, declared?: string): string | null {
  const declaredNorm = String(declared || "").trim().toLowerCase();
  if ((GASTO_COMPROBANTE_MIME_TYPES as readonly string[]).includes(declaredNorm)) {
    return declaredNorm;
  }
  const ext = String(fileName || "").split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? null;
}

export function comprobantePrefix(organizationId: string, transactionId: string): string {
  return `${organizationId}/${transactionId}`;
}

export function comprobanteDisplayName(storageName: string): string {
  return storageName.replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, "");
}

export function normalizeProveedorKey(value: string): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

export async function ensureGastoComprobantesBucket(
  admin: ReturnType<typeof createAdminClient>,
): Promise<void> {
  const { data, error } = await admin.storage.getBucket(GASTO_COMPROBANTES_BUCKET);
  if (data && !error) return;
  const { error: createError } = await admin.storage.createBucket(
    GASTO_COMPROBANTES_BUCKET,
    {
      public: false,
      fileSizeLimit: GASTO_COMPROBANTE_MAX_BYTES,
      allowedMimeTypes: [...GASTO_COMPROBANTE_MIME_TYPES],
    },
  );
  // Otro request pudo crearla al mismo tiempo.
  if (createError && !/already exists/i.test(createError.message)) {
    throw new Error(createError.message);
  }
}

export async function requireGastoMember(): Promise<
  | { member: { organization_id: string; role: string }; admin: ReturnType<typeof createAdminClient> }
  | { response: NextResponse }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { response: NextResponse.json({ error: "No autenticado" }, { status: 401 }) };
  }
  const member = await getUserOrganization(supabase, user.id);
  if (!member) {
    return { response: NextResponse.json({ error: "Sin organización" }, { status: 403 }) };
  }
  return {
    member: {
      organization_id: String(member.organization_id),
      role: String(member.role || ""),
    },
    admin: createAdminClient(),
  };
}

export function isGastoOwner(member: { role: string }): boolean {
  return member.role === "owner";
}

export async function getGastoTransaction(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  transactionId: string,
): Promise<GastoComprobanteTx | null> {
  const { data, error } = await admin
    .from("transactions")
    .select("id, date, amount, counterparty, description")
    .eq("organization_id", organizationId)
    .eq("id", transactionId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    id: String(data.id),
    date: String(data.date || "").slice(0, 10),
    amount: Number(data.amount) || 0,
    counterparty: String(data.counterparty || "").trim(),
    description: String(data.description || "").trim(),
  };
}

export async function listGastoComprobantes(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  transactionId: string,
): Promise<GastoComprobanteItem[]> {
  await ensureGastoComprobantesBucket(admin);
  const prefix = comprobantePrefix(organizationId, transactionId);
  const { data, error } = await admin.storage
    .from(GASTO_COMPROBANTES_BUCKET)
    .list(prefix, { limit: 100, sortBy: { column: "created_at", order: "asc" } });
  if (error) throw new Error(error.message);

  const items: GastoComprobanteItem[] = [];
  for (const obj of data ?? []) {
    if (!obj.name || obj.id == null) continue;
    const path = `${prefix}/${obj.name}`;
    const { data: signed, error: signedError } = await admin.storage
      .from(GASTO_COMPROBANTES_BUCKET)
      .createSignedUrl(path, 60 * 60);
    if (signedError || !signed?.signedUrl) continue;
    const meta = (obj.metadata ?? {}) as { size?: number };
    items.push({
      name: comprobanteDisplayName(obj.name),
      path,
      size: Number(meta.size) || 0,
      updatedAt: obj.updated_at ?? obj.created_at ?? null,
      url: signed.signedUrl,
    });
  }
  return items;
}