/**
 * Clave estable para comparar exclusiones (minúsculas, sin acentos, trim).
 * Debe coincidir con lo que el usuario escribe al agregar una categoría excluida.
 */
export function normalizeCategoriaExclusionKey(label: string): string {
  return (label || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Guion / "Sin categoría" de planilla: no cuenta como categoría real. */
export function esConceptoPlaceholder(texto: string | null | undefined): boolean {
  const t = String(texto ?? "").trim();
  if (!t) return true;
  if (t === "-" || t === "—" || t === "–") return true;
  if (/^sin categor[ií]a$/i.test(t)) return true;
  if (/^pendiente de definir$/i.test(t) || /^por clasificar$/i.test(t)) return true;
  return false;
}

/**
 * Etiqueta de categoría como en detalle Gastos/Ventas: texto de planilla si hay,
 * si no la etiqueta del catálogo enlazado.
 */
export function categoriaMostradaDesdeRawTx(raw: {
  concepto?: string | null;
  concept_catalog?: { label?: string | null } | null;
}): string {
  const planilla = String(raw.concepto ?? "").trim();
  if (planilla && !esConceptoPlaceholder(planilla)) return planilla;
  const cat = raw.concept_catalog;
  if (cat && typeof cat === "object" && cat.label != null) {
    const label = String(cat.label).trim();
    if (label && !esConceptoPlaceholder(label)) return label;
  }
  return "";
}
