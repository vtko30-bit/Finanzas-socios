import JSZip from "jszip";
import { NextResponse } from "next/server";
import {
  GASTO_COMPROBANTES_BUCKET,
  getGastoTransaction,
  listGastoComprobantes,
  normalizeProveedorKey,
  requireGastoMember,
  sanitizeComprobanteFileName,
} from "@/lib/gasto-comprobantes";

function monthRange(dateIso: string): { desde: string; hasta: string; ym: string } {
  const ym = dateIso.slice(0, 7);
  const [y, m] = ym.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
  return {
    ym,
    desde: `${ym}-01`,
    hasta: `${ym}-${String(lastDay).padStart(2, "0")}`,
  };
}

function uniqueName(used: Set<string>, name: string): string {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let i = 2;
  while (used.has(`${base}-${i}${ext}`)) i += 1;
  const next = `${base}-${i}${ext}`;
  used.add(next);
  return next;
}

export async function GET(request: Request) {
  try {
    const auth = await requireGastoMember();
    if ("response" in auth) return auth.response;

    const transactionId = new URL(request.url).searchParams.get("transactionId")?.trim() ?? "";
    if (!transactionId) {
      return NextResponse.json({ error: "Falta el gasto" }, { status: 400 });
    }

    const baseTx = await getGastoTransaction(
      auth.admin,
      auth.member.organization_id,
      transactionId,
    );
    if (!baseTx) return NextResponse.json({ error: "Gasto no encontrado" }, { status: 404 });

    const proveedor = (baseTx.counterparty || baseTx.description || "").trim();
    const proveedorKey = normalizeProveedorKey(proveedor);
    const { desde, hasta, ym } = monthRange(baseTx.date);

    const { data: rows, error } = await auth.admin
      .from("transactions")
      .select("id, date, counterparty, description")
      .eq("organization_id", auth.member.organization_id)
      .gte("date", desde)
      .lte("date", hasta)
      .order("date", { ascending: true });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const matches = (rows ?? []).filter((r) => {
      if (!proveedorKey) return String(r.id) === transactionId;
      const key = normalizeProveedorKey(
        String(r.counterparty || r.description || ""),
      );
      return key === proveedorKey;
    });
    // Si no hay nombre destino, al menos el gasto actual.
    const targets = matches.length > 0 ? matches : (rows ?? []).filter((r) => String(r.id) === transactionId);

    const zip = new JSZip();
    const used = new Set<string>();
    let count = 0;

    for (const row of targets) {
      const txId = String(row.id);
      const comprobantes = await listGastoComprobantes(
        auth.admin,
        auth.member.organization_id,
        txId,
      );
      for (const item of comprobantes) {
        const { data: blob, error: dlError } = await auth.admin.storage
          .from(GASTO_COMPROBANTES_BUCKET)
          .download(item.path);
        if (dlError || !blob) continue;
        const fecha = String(row.date || "").slice(0, 10);
        const fileName = uniqueName(
          used,
          sanitizeComprobanteFileName(`${fecha}-${item.name}`),
        );
        zip.file(fileName, Buffer.from(await blob.arrayBuffer()));
        count += 1;
      }
    }

    if (count === 0) {
      return NextResponse.json(
        { error: "Este proveedor no tiene comprobantes adjuntos en ese mes" },
        { status: 404 },
      );
    }

    const content = await zip.generateAsync({ type: "nodebuffer" });
    const label = sanitizeComprobanteFileName(proveedor || "proveedor").replace(/\.[^.]+$/, "");
    const fileName = `comprobantes-${label || "proveedor"}-${ym}.zip`;
    return new NextResponse(new Uint8Array(content), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "No se pudieron descargar los comprobantes" },
      { status: 500 },
    );
  }
}
