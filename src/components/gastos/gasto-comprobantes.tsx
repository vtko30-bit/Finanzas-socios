"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Comprobante = {
  name: string;
  path: string;
  size: number;
  url: string;
};

type Props = {
  gastoId: string;
  fecha: string;
  nombreDestino: string;
  descripcion: string;
  canWrite: boolean;
};

function formatSize(bytes: number): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function monthLabel(fecha: string): string {
  const d = new Date(`${fecha.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return "ese mes";
  return d.toLocaleDateString("es-CL", { month: "long", year: "numeric" });
}

export function GastoComprobantes({
  gastoId,
  fecha,
  nombreDestino,
  descripcion,
  canWrite,
}: Props) {
  const [items, setItems] = useState<Comprobante[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [msg, setMsg] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const proveedor = (nombreDestino || descripcion || "este proveedor").trim();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/gastos/comprobantes?transactionId=${encodeURIComponent(gastoId)}`,
      );
      const data = (await res.json().catch(() => ({}))) as {
        comprobantes?: Comprobante[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "No se pudieron cargar");
      setItems(data.comprobantes ?? []);
      setMsg("");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "No se pudieron cargar");
    } finally {
      setLoading(false);
    }
  }, [gastoId]);

  useEffect(() => {
    void load();
  }, [load]);

  const onPick = async (file: File | null) => {
    if (!file) return;
    setBusy(true);
    setMsg("");
    try {
      const form = new FormData();
      form.set("transactionId", gastoId);
      form.set("file", file);
      const res = await fetch("/api/gastos/comprobantes", {
        method: "POST",
        body: form,
      });
      const data = (await res.json().catch(() => ({}))) as {
        comprobantes?: Comprobante[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "No se pudo adjuntar");
      setItems(data.comprobantes ?? []);
      setMsg("Comprobante adjuntado.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "No se pudo adjuntar");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const onRemove = async (item: Comprobante) => {
    if (!window.confirm(`¿Quitar "${item.name}"?`)) return;
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/gastos/comprobantes", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId: gastoId, path: item.path }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        comprobantes?: Comprobante[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "No se pudo quitar");
      setItems(data.comprobantes ?? []);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "No se pudo quitar");
    } finally {
      setBusy(false);
    }
  };

  const onDownloadMonth = async () => {
    setDownloading(true);
    setMsg("");
    try {
      const res = await fetch(
        `/api/gastos/comprobantes/descargar-mes?transactionId=${encodeURIComponent(gastoId)}`,
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Sin comprobantes en ese mes");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const ym = fecha.slice(0, 7);
      a.href = url;
      a.download = `comprobantes-${ym}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "No se pudo descargar");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-slate-900">Comprobantes</h4>
        <span className="text-xs text-slate-500">PDF o foto · máx. 10 MB</span>
      </div>

      {loading ? (
        <p className="mt-2 text-xs text-slate-500">Cargando…</p>
      ) : items.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">Sin comprobantes adjuntos.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {items.map((item) => (
            <li
              key={item.path}
              className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-100 bg-slate-50 px-2 py-1.5 text-xs"
            >
              <span className="min-w-0 break-all text-slate-800">
                {item.name}
                {item.size ? (
                  <span className="text-slate-400"> · {formatSize(item.size)}</span>
                ) : null}
              </span>
              <span className="flex shrink-0 gap-1">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded border border-sky-700 bg-sky-50 px-2 py-1 text-sky-900 hover:bg-sky-100"
                >
                  Ver
                </a>
                {canWrite ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onRemove(item)}
                    className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                  >
                    Quitar
                  </button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {canWrite ? (
          <>
            <input
              ref={inputRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => void onPick(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              disabled={busy || loading}
              onClick={() => inputRef.current?.click()}
              className="rounded border border-[#d45500] bg-[#fbe7d8] px-2.5 py-1.5 text-xs font-medium text-[#9a3f00] hover:bg-[#f6d7bf] disabled:opacity-50"
            >
              {busy ? "Guardando…" : "Adjuntar comprobante"}
            </button>
          </>
        ) : null}
        <button
          type="button"
          disabled={downloading || loading}
          onClick={() => void onDownloadMonth()}
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs hover:bg-slate-100 disabled:opacity-50"
          title="Descarga juntos los comprobantes de este proveedor en el mes del gasto"
        >
          {downloading
            ? "Preparando…"
            : `Descargar ${proveedor} · ${monthLabel(fecha)}`}
        </button>
      </div>

      {msg ? <p className="mt-2 text-xs text-slate-600">{msg}</p> : null}
    </div>
  );
}
