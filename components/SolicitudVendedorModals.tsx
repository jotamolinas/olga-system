import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  MessageCircle,
  Pencil,
  Save,
  Trash2,
  X
} from 'lucide-react';
import type { SolicitudVendedorSifen } from './SuperAdminOnboarding';

export interface EditSolicitudPayload {
  ruc: string;
  razonSocial: string;
  ambiente: 'test' | 'prod';
  timbradoNumero: string;
  timbradoFecha: string;
  correo: string;
  telefono: string;
  direccion: string;
  notasVendedor: string;
}

export function buildResumenVendedorSolicitud(sol: SolicitudVendedorSifen, origin: string): string {
  const enlace = `${origin}/onboarding/sifen?token=${encodeURIComponent(sol.token)}`;
  const clienteLabel = sol.razonSocial || 'Pendiente';
  const rucLabel = sol.ruc || 'Pendiente';
  const ambienteLabel = sol.ambiente === 'prod' ? 'Producción (PROD)' : 'Homologación / Test (TEST)';
  const timbradoLabel = sol.timbradoNumero
    ? `${sol.timbradoNumero}${sol.timbradoFecha ? ` (desde ${sol.timbradoFecha})` : ''}`
    : 'Pendiente';

  const faltantes: string[] = [];
  if (!sol.ruc) faltantes.push('RUC con DV');
  if (!sol.razonSocial) faltantes.push('Razón Social');
  if (!sol.timbradoNumero) faltantes.push('Número de Timbrado');
  if (!sol.timbradoFecha) faltantes.push('Fecha de inicio de Timbrado');
  if (!sol.csc) faltantes.push('Código CSC');
  const tieneCert = Boolean(
    sol.certificadoNombre ||
      sol.certificadoStoragePath ||
      sol.certificadoDownloadUrl ||
      sol.certificadoBase64Fallback
  );
  if (!tieneCert) faltantes.push('Certificado digital (.p12 / .pfx)');
  if (!sol.claveCertificado) faltantes.push('Clave del certificado (.p12)');
  if (!sol.correo) faltantes.push('Correo del contribuyente');
  if (!sol.direccion) faltantes.push('Dirección fiscal');

  const bloqueFaltantes =
    faltantes.length > 0
      ? faltantes.map((item) => `• ${item}`).join('\n')
      : '• Todos los datos principales ya están cargados (listo para revisión).';

  const notasLine = sol.notas || sol.vendedorNombre;

  const lines = [
    '*O.L.G.A. SIFEN — Datos para continuar carga de cliente*',
    '',
    `*Cliente / Razón Social:* ${clienteLabel}`,
    `*RUC:* ${rucLabel}`,
    `*Ambiente:* ${ambienteLabel}`,
    `*Timbrado:* ${timbradoLabel}`,
    ...(sol.telefono ? [`*Teléfono:* ${sol.telefono}`] : []),
    ...(sol.correo ? [`*Correo:* ${sol.correo}`] : []),
    ...(notasLine ? [`*Notas / Vendedor:* ${notasLine}`] : []),
    '',
    '*Pendiente por completar:*',
    bloqueFaltantes,
    '',
    '*Enlace directo para continuar la carga:*',
    enlace
  ];

  return lines.join('\n');
}

interface EditSolicitudModalProps {
  solicitud: SolicitudVendedorSifen;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (solicitud: SolicitudVendedorSifen, payload: EditSolicitudPayload) => Promise<void>;
}

export const EditSolicitudModal: React.FC<EditSolicitudModalProps> = ({
  solicitud,
  saving,
  error,
  onClose,
  onSave
}) => {
  const [form, setForm] = useState<EditSolicitudPayload>({
    ruc: solicitud.ruc,
    razonSocial: solicitud.razonSocial,
    ambiente: solicitud.ambiente,
    timbradoNumero: solicitud.timbradoNumero,
    timbradoFecha: solicitud.timbradoFecha,
    correo: solicitud.correo,
    telefono: solicitud.telefono,
    direccion: solicitud.direccion,
    notasVendedor: solicitud.notas || solicitud.vendedorNombre || ''
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [saving, onClose]);

  const vendorUrl = `/onboarding/sifen?token=${encodeURIComponent(solicitud.token)}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSave(solicitud, form);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="bg-[#0B1120] border border-gray-800 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-gray-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm md:text-base font-bold text-white flex items-center gap-2">
              <Pencil className="w-4 h-4 text-blue-400 shrink-0" />
              <span>Editar solicitud SIFEN</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              Token: <span className="font-mono text-slate-300">{solicitud.token}</span> · Estado:{' '}
              <span className="font-mono text-amber-300">{solicitud.estado}</span>
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => onClose()}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            aria-label="Cerrar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col flex-1 min-h-0">
          <div className="p-5 overflow-y-auto space-y-4 text-xs">
            {error && (
              <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200 text-xs">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  RUC (con DV)
                </label>
                <input
                  type="text"
                  value={form.ruc}
                  onChange={(e) => setForm((prev) => ({ ...prev, ruc: e.target.value }))}
                  placeholder="Ej: 80001234-5"
                  className="w-full h-9 px-3 rounded-lg bg-slate-950 border border-gray-800 text-white placeholder-slate-500 font-mono text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Ambiente SIFEN
                </label>
                <select
                  value={form.ambiente}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      ambiente: e.target.value === 'prod' ? 'prod' : 'test'
                    }))
                  }
                  className="w-full h-9 px-3 rounded-lg bg-slate-950 border border-gray-800 text-white text-xs focus:outline-none focus:border-blue-500"
                >
                  <option value="test">Test / Homologación (test)</option>
                  <option value="prod">Producción (prod)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                Razón Social
              </label>
              <input
                type="text"
                value={form.razonSocial}
                onChange={(e) => setForm((prev) => ({ ...prev, razonSocial: e.target.value }))}
                placeholder="Ej: MARTINEZ VARELA RICARDO GABRIEL"
                className="w-full h-9 px-3 rounded-lg bg-slate-950 border border-gray-800 text-white placeholder-slate-500 text-xs focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Número de Timbrado
                </label>
                <input
                  type="text"
                  value={form.timbradoNumero}
                  onChange={(e) => setForm((prev) => ({ ...prev, timbradoNumero: e.target.value }))}
                  placeholder="Ej: 17654321"
                  className="w-full h-9 px-3 rounded-lg bg-slate-950 border border-gray-800 text-white placeholder-slate-500 font-mono text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Fecha de Timbrado
                </label>
                <input
                  type="date"
                  value={form.timbradoFecha}
                  onChange={(e) => setForm((prev) => ({ ...prev, timbradoFecha: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg bg-slate-950 border border-gray-800 text-white font-mono text-xs focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Correo electrónico
                </label>
                <input
                  type="email"
                  value={form.correo}
                  onChange={(e) => setForm((prev) => ({ ...prev, correo: e.target.value }))}
                  placeholder="cliente@empresa.com.py"
                  className="w-full h-9 px-3 rounded-lg bg-slate-950 border border-gray-800 text-white placeholder-slate-500 text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Teléfono
                </label>
                <input
                  type="text"
                  value={form.telefono}
                  onChange={(e) => setForm((prev) => ({ ...prev, telefono: e.target.value }))}
                  placeholder="Ej: 0981 123 456"
                  className="w-full h-9 px-3 rounded-lg bg-slate-950 border border-gray-800 text-white placeholder-slate-500 text-xs focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                Dirección
              </label>
              <input
                type="text"
                value={form.direccion}
                onChange={(e) => setForm((prev) => ({ ...prev, direccion: e.target.value }))}
                placeholder="Ej: Av. España 1234, Asunción"
                className="w-full h-9 px-3 rounded-lg bg-slate-950 border border-gray-800 text-white placeholder-slate-500 text-xs focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                Notas / Vendedor asignado <span className="text-slate-500 font-normal">(opcional)</span>
              </label>
              <textarea
                rows={2}
                value={form.notasVendedor}
                onChange={(e) => setForm((prev) => ({ ...prev, notasVendedor: e.target.value }))}
                placeholder="Ej: Carlos Gómez — falta certificado .p12 del contador"
                className="w-full p-3 rounded-lg bg-slate-950 border border-gray-800 text-white placeholder-slate-500 text-xs focus:outline-none focus:border-blue-500 resize-y"
              />
            </div>
          </div>

          {/* Footer */}
          <div className="px-5 py-3.5 border-t border-gray-800 bg-slate-950/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <a
              href={vendorUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-300 hover:text-indigo-200 transition-colors"
            >
              <span>Abrir formulario de vendedor ↗</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => onClose()}
                className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-gray-700 text-slate-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Guardar cambios</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

interface ShareVendorModalProps {
  solicitud: SolicitudVendedorSifen;
  initialText: string;
  copiedRecently: boolean;
  onCopy: (text: string) => Promise<void>;
  onClose: () => void;
}

export const ShareVendorModal: React.FC<ShareVendorModalProps> = ({
  solicitud,
  initialText,
  copiedRecently,
  onCopy,
  onClose
}) => {
  const [resumenText, setResumenText] = useState(initialText);

  useEffect(() => {
    setResumenText(initialText);
  }, [initialText]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(resumenText)}`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => onClose()}
    >
      <div
        className="bg-[#0B1120] border border-gray-800 rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-gray-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm md:text-base font-bold text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Pasar datos al vendedor</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              {solicitud.razonSocial || solicitud.ruc || solicitud.token}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onClose()}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            aria-label="Cerrar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 overflow-y-auto">
          <p className="text-xs text-slate-400">
            Resumen estructurado listo para enviar al vendedor y que continúe la carga desde el enlace seguro. Podés ajustarlo antes de copiar o enviar por WhatsApp.
          </p>
          <textarea
            rows={12}
            value={resumenText}
            onChange={(e) => setResumenText(e.target.value)}
            className="w-full p-3.5 rounded-xl bg-slate-950 border border-gray-800 text-slate-100 font-mono text-[11px] leading-relaxed focus:outline-none focus:border-emerald-500 resize-y"
          />
        </div>

        <div className="px-5 py-3.5 border-t border-gray-800 bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onClose()}
            className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-gray-700 text-slate-300 text-xs font-semibold cursor-pointer"
          >
            Cerrar
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void onCopy(resumenText)}
              className="h-9 px-3.5 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-400/40 text-indigo-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {copiedRecently ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedRecently ? 'Resumen copiado' : 'Copiar resumen'}</span>
            </button>

            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>Enviar por WhatsApp</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};

interface DeleteSolicitudModalProps {
  solicitud: SolicitudVendedorSifen;
  deleting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (solicitud: SolicitudVendedorSifen) => Promise<void>;
}

export const DeleteSolicitudModal: React.FC<DeleteSolicitudModalProps> = ({
  solicitud,
  deleting,
  error,
  onClose,
  onConfirm
}) => {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [deleting, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => {
        if (!deleting) onClose();
      }}
    >
      <div
        className="bg-[#0B1120] border border-rose-500/35 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-gray-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4 text-rose-400" />
            </div>
            <h3 className="text-sm font-bold text-white">Eliminar solicitud SIFEN</h3>
          </div>
          <button
            type="button"
            disabled={deleting}
            onClick={() => onClose()}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            aria-label="Cerrar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs">
          <p className="text-slate-200 leading-relaxed">
            ¿Seguro que querés eliminar esta solicitud de onboarding? Esta acción no se puede deshacer.
          </p>

          <div className="p-3 rounded-xl bg-slate-950/80 border border-gray-800 space-y-1">
            <p className="text-slate-400">
              Cliente:{' '}
              <strong className="text-white">
                {solicitud.razonSocial || '(Sin razón social)'}
                {solicitud.ruc ? ` · ${solicitud.ruc}` : ''}
              </strong>
            </p>
            <p className="text-slate-400">
              Token: <span className="font-mono text-slate-200">{solicitud.token}</span>
            </p>
            <p className="text-slate-400">
              Estado actual: <span className="font-mono text-amber-300">{solicitud.estado}</span>
            </p>
          </div>

          <p className="text-[11px] text-slate-400 bg-slate-900/70 border border-gray-800 rounded-lg p-2.5 leading-relaxed">
            Solo se eliminará este borrador/solicitud de{' '}
            <code className="text-slate-200 font-mono">sifen_onboarding_solicitudes</code> (y su certificado temporal si no está en uso).{' '}
            <strong className="text-emerald-300">No afecta a ninguna empresa ya activa</strong> en SIFEN.
          </p>

          {error && (
            <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200 text-xs">
              {error}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-gray-800 bg-slate-950/60 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={deleting}
            onClick={() => onClose()}
            className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-gray-700 text-slate-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => void onConfirm(solicitud)}
            className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            <span>Eliminar solicitud</span>
          </button>
        </div>
      </div>
    </div>
  );
};
