import { NextResponse } from "next/server";
import { categoriaMostradaDesdeRawTx } from "@/lib/categoria-excluida";
import { familyIdDesdeRawTx } from "@/lib/familia-excluida";
import { omitMirroredExpenseDuplicates } from "@/lib/gastos-dedupe-servicios";
import { origenCanonico } from "@/lib/origen-canonico";
import { esEtiquetaCarpetaBanco } from "@/lib/origen-familia-banco";
import {
  fetchExcludedFamilySets,
  rowMatchesExcludedFamily,
} from "@/lib/org-excluded-families-db";
import { fudoCuentaEnResultado } from "@/lib/fudo-cuenta-en-resultado";
import { esEgresoImportadoConciliadoConCredito } from "@/lib/reconcilable-import-source";
import { createClient } from "@/lib/supabase/server";
import { getUserOrganization } from "@/lib/organization";

const EXPENSE_TYPES = ["expense", "gasto", "egreso"];
const PAGE_SIZE = 1000;

function necesitaConcepto(raw: string) {
  const t = (raw || "").trim().toLowerCase();
  if (!t) return true;
  if (t === "pendiente de definir" || t === "por clasificar") return true;
  if (/^sin categor[ií]a$/i.test(t)) return true;
  if (esEtiquetaCarpetaBanco(raw)) return true;
  return false;
}

function origenMostrado(origenCuenta: string, concepto: string, source: unknown) {
  const origen = (origenCuenta || "").trim();
  if (origen && !/^sin origen$/i.test(origen)) return origen;
  if (esEtiquetaCarpetaBanco(concepto)) return concepto.trim();
  return origen || String(source ?? "").trim() || "";
}

function conceptoLimpio(concepto: string) {
  const t = (concepto || "").trim();
  if (!t || esEtiquetaCarpetaBanco(t)) return "";
  if (t === "-" || t === "—" || t === "–") return "";
  if (/^sin categor[ií]a$/i.test(t)) return "";
  if (/^pendiente de definir$/i.test(t) || /^por clasificar$/i.test(t)) return "";
  return t;
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  }

  const member = await getUserOrganization(supabase, user.id);
  if (!member) {
    return NextResponse.json({ error: "Sin organización" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const soloExcluidos = searchParams.get("soloExcluidos") === "1";
  const incluirFinanciamiento =
    searchParams.get("incluirFinanciamiento") === "1" ||
    searchParams.get("incluirFinanciamiento") === "true";
  const sourceExact = searchParams.get("source")?.trim().toLowerCase() ?? "";

  let excludedFamilyIds: Set<string>;
  let excludedFamilyNames: Set<string>;
  try {
    const sets = await fetchExcludedFamilySets(
      supabase,
      member.organization_id,
    );
    excludedFamilyIds = sets.ids;
    excludedFamilyNames = sets.names;
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Error al cargar exclusiones" },
      { status: 500 },
    );
  }

  // `*` evita error si la migración 0007 aún no está aplicada (columna source_id).
  // Supabase puede limitar resultados por defecto; paginamos para obtener todo el historial.
  const data: Record<string, unknown>[] = [];
  let from = 0;
  while (true) {
    const to = from + PAGE_SIZE - 1;
    let query = supabase
      .from("transactions")
      .select(
        `
        *,
        concept_catalog (
          id,
          label,
          family_id,
          concept_families ( id, name )
        )
      `,
      )
      .eq("organization_id", member.organization_id)
      .in("type", EXPENSE_TYPES)
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (incluirFinanciamiento) {
      query = query.in("flow_kind", ["operativo", "financiamiento"]);
    } else {
      query = query.eq("flow_kind", "operativo");
    }
    if (sourceExact) {
      query = query.eq("source", sourceExact);
    } else {
      // API Banco de Chile desactivada (datos incompletos / sandbox).
      query = query.neq("source", "banco-chile");
    }

    const { data: page, error } = await query;

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const rows = (page ?? []) as Record<string, unknown>[];
    data.push(...rows);
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  const uniqueById = new Map<string, Record<string, unknown>>();
  for (const raw of data ?? []) {
    const tx = raw as { id?: string };
    if (!tx.id) continue;
    if (!uniqueById.has(tx.id)) uniqueById.set(tx.id, raw);
  }

  const merged = Array.from(uniqueById.values()).filter(
    (raw) =>
      !esEgresoImportadoConciliadoConCredito(raw) &&
      fudoCuentaEnResultado(
        (raw as { source?: unknown }).source,
        (raw as { payment_method?: unknown }).payment_method,
      ),
  );
  const deduped =
    sourceExact.length > 0
      ? merged
      : omitMirroredExpenseDuplicates(merged);

  const rows = deduped.map((row) => {
    const sourceRawEarly = String((row as { source?: string }).source ?? "").trim();
    const payRaw = String((row as { payment_method?: string }).payment_method ?? "").trim();
    const extRaw = String((row as { external_ref?: string }).external_ref ?? "").trim();
    const origenCuenta = origenCanonico(
      (row as { origen_cuenta?: string }).origen_cuenta ?? "",
      { source: sourceRawEarly, paymentMethod: payRaw, externalRef: extRaw },
    );
    const conceptoRaw = (row as { concepto?: string }).concepto ?? "";
    const conceptoCol = conceptoLimpio(conceptoRaw);
    const conceptId = (row as { concept_id?: string | null }).concept_id ?? null;
    const cat = row as {
      concept_catalog?: {
        id?: string;
        label?: string;
        family_id?: string | null;
        concept_families?: { id?: string; name?: string } | null;
      } | null;
    };
    const familia =
      cat.concept_catalog?.concept_families?.name?.trim() || null;
    const labelCatalogo = cat.concept_catalog?.label?.trim() || "";
    const conceptoEfectivo = labelCatalogo || conceptoCol;
    const categoriaMostrada = categoriaMostradaDesdeRawTx({
      concepto: conceptoCol,
      concept_catalog: cat.concept_catalog ?? null,
    });
    const familyId = familyIdDesdeRawTx({
      concept_catalog: cat.concept_catalog ?? null,
    });
    const idOrigen = String(
      (row as { source_id?: string }).source_id ?? "",
    ).trim();
    const sourceRaw = sourceRawEarly;
    const createdAt = (row as { created_at?: string | null }).created_at ?? null;
    const importBatchId =
      (row as { import_batch_id?: string | null }).import_batch_id ?? null;
    return {
      fecha: row.date,
      origen: origenMostrado(origenCuenta, conceptoRaw, row.source),
      source: sourceRaw,
      id: row.id,
      /** Momento en que se creó el registro en la app (p. ej. al importar). */
      importadoEn: createdAt,
      /** Lote de importación asociado, si aplica. */
      importBatchId,
      idOrigen,
      nroOperacion: row.external_ref || "",
      nombreDestino: row.counterparty || "",
      descripcion: row.description || "",
      monto: Number(row.amount) || 0,
      concepto: conceptoCol,
      concept_id: conceptId,
      familia,
      necesitaConcepto: necesitaConcepto(conceptoEfectivo),
      categoriaMostrada,
      familyId,
    };
  });

  const filtered = rows.filter((r) => {
    const fid = (r as { familyId?: string | null }).familyId ?? null;
    const famName = (r as { familia?: string | null }).familia ?? null;
    const excl = rowMatchesExcludedFamily(
      fid,
      excludedFamilyIds,
      famName,
      excludedFamilyNames,
    );
    return soloExcluidos ? excl : !excl;
  });

  return NextResponse.json({ rows: filtered });
}
