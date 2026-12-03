import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  comprobanteMimeType,
  comprobantePrefix,
  ensureGastoComprobantesBucket,
  GASTO_COMPROBANTE_MAX_BYTES,
  GASTO_COMPROBANTES_BUCKET,
  getGastoTransaction,
  isGastoOwner,
  listGastoComprobantes,
  requireGastoMember,
  sanitizeComprobanteFileName,
} from "@/lib/gasto-comprobantes";

export async function GET(request: Request) {
  try {
    const auth = await requireGastoMember();
    if ("response" in auth) return auth.response;

    const transactionId = new URL(request.url).searchParams.get("transactionId")?.trim() ?? "";
    if (!transactionId) {
      return NextResponse.json({ error: "Falta el gasto" }, { status: 400 });
    }

    const tx = await getGastoTransaction(auth.admin, auth.member.organization_id, transactionId);
    if (!tx) return NextResponse.json({ error: "Gasto no encontrado" }, { status: 404 });

    const comprobantes = await listGastoComprobantes(
      auth.admin,
      auth.member.organization_id,
      transactionId,
    );
    return NextResponse.json({ comprobantes });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "No se pudieron cargar los comprobantes" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireGastoMember();
    if ("response" in auth) return auth.response;
    if (!isGastoOwner(auth.member)) {
      return NextResponse.json(
        { error: "Solo el administrador puede adjuntar comprobantes" },
        { status: 403 },
      );
    }

    const form = await request.formData();
    const transactionId = String(form.get("transactionId") || "").trim();
    const file = form.get("file");
    if (!transactionId) {
      return NextResponse.json({ error: "Falta el gasto" }, { status: 400 });
    }
    if (!(file instanceof Blob) || file.size === 0) {
      return NextResponse.json({ error: "Elegí un archivo" }, { status: 400 });
    }
    if (file.size > GASTO_COMPROBANTE_MAX_BYTES) {
      return NextResponse.json({ error: "El archivo supera los 10 MB" }, { status: 400 });
    }

    const originalName = file instanceof File && file.name ? file.name : "comprobante";
    const mimeType = comprobanteMimeType(originalName, file.type);
    if (!mimeType) {
      return NextResponse.json(
        { error: "Solo se aceptan PDF o imágenes (PNG, JPG, WebP)" },
        { status: 400 },
      );
    }

    const tx = await getGastoTransaction(auth.admin, auth.member.organization_id, transactionId);
    if (!tx) return NextResponse.json({ error: "Gasto no encontrado" }, { status: 404 });

    await ensureGastoComprobantesBucket(auth.admin);
    const safeName = sanitizeComprobanteFileName(originalName);
    const path = `${comprobantePrefix(auth.member.organization_id, transactionId)}/${randomUUID()}-${safeName}`;
    const buffer = Buffer.from(await file.arrayBuffer());
    const { error } = await auth.admin.storage
      .from(GASTO_COMPROBANTES_BUCKET)
      .upload(path, buffer, { contentType: mimeType, upsert: false });
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const comprobantes = await listGastoComprobantes(
      auth.admin,
      auth.member.organization_id,
      transactionId,
    );
    return NextResponse.json({ ok: true, comprobantes });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "No se pudo adjuntar el comprobante" },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await requireGastoMember();
    if ("response" in auth) return auth.response;
    if (!isGastoOwner(auth.member)) {
      return NextResponse.json(
        { error: "Solo el administrador puede quitar comprobantes" },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      transactionId?: string;
      path?: string;
    };
    const transactionId = String(body.transactionId || "").trim();
    const path = String(body.path || "").trim();
    const prefix = comprobantePrefix(auth.member.organization_id, transactionId);
    if (!transactionId || !path.startsWith(`${prefix}/`)) {
      return NextResponse.json({ error: "Comprobante inválido" }, { status: 400 });
    }

    const tx = await getGastoTransaction(auth.admin, auth.member.organization_id, transactionId);
    if (!tx) return NextResponse.json({ error: "Gasto no encontrado" }, { status: 404 });

    await ensureGastoComprobantesBucket(auth.admin);
    const { error } = await auth.admin.storage
      .from(GASTO_COMPROBANTES_BUCKET)
      .remove([path]);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const comprobantes = await listGastoComprobantes(
      auth.admin,
      auth.member.organization_id,
      transactionId,
    );
    return NextResponse.json({ ok: true, comprobantes });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "No se pudo quitar el comprobante" },
      { status: 500 },
    );
  }
}
