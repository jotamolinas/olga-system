import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ShieldCheck,
  HelpCircle,
  Copy,
  Check,
  UploadCloud,
  FileCheck,
  Eye,
  EyeOff,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Plus,
  Trash2,
  X,
  Send,
  Briefcase,
  Save,
  Clock,
  Lock,
  MessageCircle,
  ChevronDown,
  ChevronUp,
  ClipboardList
} from 'lucide-react';
import { signInAnonymously } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { auth, db, storage } from '../services/auth';

export interface ActividadEconomicaVendor {
  codigo: string;
  descripcion: string;
}

type HelpFieldKey =
  | 'ruc'
  | 'razonSocial'
  | 'actividadEconomica'
  | 'establecimientoPunto'
  | 'timbrado'
  | 'ambiente'
  | 'csc'
  | 'certificado'
  | 'contactoDireccion';

interface HelpEntry {
  title: string;
  tipRapido: string;
  queEs: string;
  dondeConseguirlo: string;
  ejemplo?: string;
  whatsappText: string;
}

const HELP_CONTENT: Record<HelpFieldKey, HelpEntry> = {
  ruc: {
    title: 'RUC y Razón Social',
    tipRapido:
      'Copialo tal cual de la constancia de RUC (ej. 3917833-1). Pedí foto o PDF de la constancia para validación técnica.',
    queEs: 'El número de identificación fiscal del cliente con su dígito verificador.',
    dondeConseguirlo:
      'Copialo tal cual de la constancia de RUC (ej. 3917833-1). Pedí foto o PDF de la constancia para validación técnica.',
    ejemplo: '3917833-1',
    whatsappText:
      'Hola! Para activar tu facturación electrónica (SIFEN), ¿me pasás por favor foto o PDF de tu constancia de RUC (donde figura el RUC con DV, ej. 3917833-1, y la Razón Social exacta)? ¡Gracias!'
  },
  razonSocial: {
    title: 'RUC y Razón Social',
    tipRapido:
      'Copialo tal cual de la constancia de RUC (ej. 3917833-1). Pedí foto o PDF de la constancia para validación técnica.',
    queEs: 'El nombre legal exacto registrado ante la DNIT.',
    dondeConseguirlo:
      'Copialo tal cual de la constancia de RUC (sin abreviaturas inventadas). Pedí foto o PDF de la constancia para validación técnica.',
    ejemplo: 'MARTINEZ VARELA RICARDO GABRIEL',
    whatsappText:
      'Hola! ¿Me pasás foto o PDF de la constancia de RUC para verificar tu Razón Social exacta tal cual figura ante la DNIT (sin abreviaturas)? ¡Gracias!'
  },
  actividadEconomica: {
    title: 'Actividad económica',
    tipRapido: 'Código de la constancia de RUC (ej. 69108 para notarías).',
    queEs: 'El rubro principal con el que factura el cliente (si no coincide, SIFEN rechaza el envío).',
    dondeConseguirlo:
      'Código de la constancia de RUC (ej. 69108 para notarías). También visible en Marangatu → Perfil del contribuyente → Actividades Económicas.',
    ejemplo: '69108 (Actividades notariales); secundaria opcional 74909.',
    whatsappText:
      'Hola! Para configurar SIFEN necesito el código y nombre de la Actividad Económica que figura en tu constancia de RUC (ej: 69108 para notarías). Si podés enviarme foto o PDF de la constancia, mejor. ¡Gracias!'
  },
  establecimientoPunto: {
    title: 'Establecimiento / Punto de Expedición',
    tipRapido:
      'En Marangatu: Facturación y Timbrado → Solicitudes → Documentos Electrónicos → Administración de establecimientos y puntos de expedición (habitualmente 001 / 001).',
    queEs: 'El código de sucursal y de caja/punto desde donde se emiten los comprobantes.',
    dondeConseguirlo:
      'En Marangatu: Facturación y Timbrado → Solicitudes → Documentos Electrónicos → Administración de establecimientos y puntos de expedición (habitualmente 001 / 001).',
    ejemplo: '001 / 001',
    whatsappText:
      'Hola! ¿Me confirmás tu Establecimiento y Punto de Expedición electrónicos? En Marangatu se ven en Facturación y Timbrado → Solicitudes → Documentos Electrónicos → Administración de establecimientos y puntos de expedición (habitualmente 001 / 001). ¡Gracias!'
  },
  timbrado: {
    title: 'Nº de Timbrado y Vigencia',
    tipRapido:
      '8 dígitos sin guion. Buscalo en Generar timbrado facturador electrónico o en avisos de Marandú (formato AAAA-MM-DD).',
    queEs: 'El número de autorización del talonario electrónico y la fecha de inicio de su vigencia.',
    dondeConseguirlo:
      '8 dígitos sin guion. Buscalo en Generar timbrado facturador electrónico o en avisos de Marandú (formato AAAA-MM-DD).',
    ejemplo: '03917833 · 2026-12-02 (AAAA-MM-DD)',
    whatsappText:
      'Hola! ¿Me pasás por favor el Nº de Timbrado electrónico (8 dígitos sin guion) y su fecha de inicio de vigencia (AAAA-MM-DD)? Lo encontrás en Marangatu → Generar timbrado facturador electrónico o en los avisos del buzón Marandú. ¡Gracias!'
  },
  ambiente: {
    title: 'Ambiente (Test o Producción)',
    tipRapido:
      'Elegí Test si todavía está en etapa de homologación o Producción si ya aprobó pruebas y tiene habilitación fiscal real.',
    queEs: 'Indica si es etapa de pruebas (simulacro) o facturación fiscal real.',
    dondeConseguirlo:
      'Si todavía está homologando, elegí Test; si ya aprobó pruebas y tiene habilitación activa, Producción.',
    whatsappText:
      'Hola! ¿Me confirmás si el contribuyente está actualmente en etapa de homologación (Test) o si ya aprobó pruebas y tiene habilitación activa en Producción? ¡Gracias!'
  },
  csc: {
    title: 'ID CSC y Código CSC',
    tipRapido:
      'En Solicitud y obtención del CSC / buzón Marandú. No pongas el número de acuse/solicitud como ID CSC (suele ser 0001); verificá que el CSC no esté cortado.',
    queEs: 'La clave secreta que valida el QR de la factura electrónica junto con su ID.',
    dondeConseguirlo:
      'En Solicitud y obtención del CSC / buzón Marandú. No pongas el número de acuse/solicitud como ID CSC (suele ser 0001); verificá que el CSC no esté cortado.',
    ejemplo: 'ID CSC: 0001 (NO el número de acuse/solicitud)',
    whatsappText:
      'Hola! ¿Me pasás por favor el ID CSC (suele ser 0001, no el número de acuse/solicitud) y el Código CSC completo? Lo encontrás en Marangatu → Solicitud y obtención del CSC o en el buzón Marandú. Verificá que el código no esté cortado. ¡Gracias!'
  },
  certificado: {
    title: 'Certificado (.p12) y Clave',
    tipRapido:
      'Archivo vigente del prestador (ej. CODE100) y su contraseña. Revisá también Descargas y Spam si el cliente aún no lo ubicó.',
    queEs: 'El archivo digital (.p12 / .pfx) con el que se firman los documentos y su contraseña real de apertura.',
    dondeConseguirlo:
      'Archivo vigente del prestador (ej. CODE100) y su contraseña. Revisá también Descargas y Spam si el cliente aún no lo ubicó. Antes de enviar, probá abrirlo con su clave (no sirve el PIN de 4 dígitos de Marangatu).',
    whatsappText:
      'Hola! Para firmar las facturas electrónicas en SIFEN necesito el archivo vigente del certificado digital (.p12 o .pfx, ej. de CODE100) junto con su contraseña real de apertura. Si no lo encontrás a mano, revisá también tu carpeta de Descargas o la bandeja de Spam. ¡Gracias!'
  },
  contactoDireccion: {
    title: 'Correo de Notificaciones y Dirección',
    tipRapido: 'Correo de contacto del estudio/empresa y la dirección física comercial del emisor.',
    queEs: 'El correo de contacto del estudio/empresa y la dirección física del local.',
    dondeConseguirlo: 'Pedilos al cliente o copialos de su constancia de RUC / ficha de contacto actual.',
    whatsappText:
      'Hola! Para completar los datos fiscales del emisor en SIFEN, ¿me confirmás el correo electrónico de notificaciones y la dirección física del estudio/empresa? ¡Gracias!'
  }
};

const CHECKLIST_PREVIA_CLIENTE: Array<{ titulo: string; detalle: string }> = [
  {
    titulo: 'Constancia de RUC (foto o PDF)',
    detalle: 'Para copiar tal cual el RUC con DV (ej. 3917833-1), la Razón Social y el código de Actividad Económica (ej. 69108).'
  },
  {
    titulo: 'Establecimiento y Punto de Expedición',
    detalle: 'En Marangatu: Facturación y Timbrado → Solicitudes → Documentos Electrónicos → Administración de establecimientos y puntos de expedición (habitualmente 001 / 001).'
  },
  {
    titulo: 'Nº de Timbrado y Fecha de Inicio',
    detalle: '8 dígitos sin guion y fecha de vigencia (AAAA-MM-DD), desde Generar timbrado facturador electrónico o avisos de Marandú.'
  },
  {
    titulo: 'ID CSC y Código CSC completo',
    detalle: 'Desde Solicitud y obtención del CSC / buzón Marandú. El ID suele ser 0001 (no el número de acuse) y el código no debe estar cortado.'
  },
  {
    titulo: 'Certificado digital (.p12 / .pfx) y su contraseña',
    detalle: 'Archivo vigente del prestador (ej. CODE100) + clave real de apertura. Revisar también Descargas y Spam si no aparece.'
  },
  {
    titulo: 'Correo electrónico y dirección fiscal',
    detalle: 'Para notificaciones y encabezado del comprobante.'
  }
];

const WHATSAPP_CHECKLIST_COMPLETO =
  'Hola! Para iniciar tu alta de Facturación Electrónica (SIFEN) en O.L.G.A., ¿me podrías compartir estos datos?\n\n' +
  '1) Foto o PDF de tu Constancia de RUC (RUC con DV, Razón Social y Actividad Económica).\n' +
  '2) Establecimiento y Punto de Expedición electrónicos (habitualmente 001 / 001).\n' +
  '3) Nº de Timbrado electrónico (8 dígitos sin guion) y fecha de inicio de vigencia (AAAA-MM-DD).\n' +
  '4) ID CSC (suele ser 0001, no el nº de acuse) y Código CSC completo (buzón Marandú / Solicitud del CSC).\n' +
  '5) Archivo de certificado digital (.p12 o .pfx, ej. CODE100) y su contraseña real (revisá Descargas y Spam si no lo ubicás).\n' +
  '6) Correo electrónico de notificaciones y dirección física.\n\n' +
  '¡Muchas gracias!';

type PresetRubroId =
  | 'escribania'
  | 'contabilidad'
  | 'inmobiliaria'
  | 'playa_vehiculos'
  | 'personalizado';

const PRESET_ACTIVIDADES: Record<
  Exclude<PresetRubroId, 'personalizado'>,
  {
    label: string;
    primary: ActividadEconomicaVendor;
    options?: ActividadEconomicaVendor[];
    optionalSecondary?: ActividadEconomicaVendor;
  }
> = {
  escribania: {
    label: 'Escribanía / Notarial',
    primary: { codigo: '69108', descripcion: 'Actividades notariales' },
    optionalSecondary: {
      codigo: '74909',
      descripcion: 'Otras actividades profesionales, científicas y técnicas n.c.p.'
    }
  },
  contabilidad: {
    label: 'Contabilidad / Auditoría',
    primary: {
      codigo: '69200',
      descripcion: 'Actividades de contabilidad, teneduría de libros y auditoría; consultoría fiscal'
    }
  },
  inmobiliaria: {
    label: 'Inmobiliaria',
    primary: {
      codigo: '68100',
      descripcion: 'Actividades inmobiliarias realizadas con bienes propios o arrendados'
    },
    options: [
      {
        codigo: '68100',
        descripcion: 'Actividades inmobiliarias realizadas con bienes propios o arrendados'
      },
      {
        codigo: '68200',
        descripcion: 'Actividades inmobiliarias realizadas a cambio de una retribución o por contrata'
      }
    ]
  },
  playa_vehiculos: {
    label: 'Playa de vehículos',
    primary: { codigo: '45101', descripcion: 'Venta de vehículos automotores nuevos' },
    options: [
      { codigo: '45101', descripcion: 'Venta de vehículos automotores nuevos' },
      { codigo: '45102', descripcion: 'Venta de vehículos automotores usados' }
    ]
  }
};

interface VendorFormState {
  vendedorNombre: string;
  ruc: string;
  razonSocial: string;
  establecimiento: string;
  puntoExpedicion: string;
  timbradoNumero: string;
  timbradoFecha: string;
  ambiente: 'test' | 'prod';
  idCsc: string;
  csc: string;
  claveCertificado: string;
  correo: string;
  direccion: string;
  certificadoVerificado: boolean;
  certificadoNombre: string;
  certificadoStoragePath: string;
  certificadoDownloadUrl: string;
}

const INITIAL_FORM_STATE: VendorFormState = {
  vendedorNombre: '',
  ruc: '',
  razonSocial: '',
  establecimiento: '001',
  puntoExpedicion: '001',
  timbradoNumero: '',
  timbradoFecha: '',
  ambiente: 'test',
  idCsc: '0001',
  csc: '',
  claveCertificado: '',
  correo: '',
  direccion: '',
  certificadoVerificado: false,
  certificadoNombre: '',
  certificadoStoragePath: '',
  certificadoDownloadUrl: ''
};

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo del certificado.'));
    reader.readAsDataURL(file);
  });
}

function detectPreset(acts: ActividadEconomicaVendor[]): {
  preset: PresetRubroId;
  incluirSecundariaNotarial: boolean;
} {
  const codes = new Set(acts.map((a) => a.codigo.trim()));
  if (codes.has('69108')) {
    return { preset: 'escribania', incluirSecundariaNotarial: codes.has('74909') };
  }
  if (codes.has('69200')) {
    return { preset: 'contabilidad', incluirSecundariaNotarial: false };
  }
  if (codes.has('68100') || codes.has('68200')) {
    return { preset: 'inmobiliaria', incluirSecundariaNotarial: false };
  }
  if (codes.has('45101') || codes.has('45102')) {
    return { preset: 'playa_vehiculos', incluirSecundariaNotarial: false };
  }
  return { preset: 'personalizado', incluirSecundariaNotarial: false };
}

interface FieldHelpTriggerProps {
  fieldKey: HelpFieldKey;
  onOpenModal: (key: HelpFieldKey) => void;
  copiedKey: string | null;
  onCopyWhatsApp: (key: HelpFieldKey) => void;
}

const FieldHelpTrigger: React.FC<FieldHelpTriggerProps> = ({
  fieldKey,
  onOpenModal,
  copiedKey,
  onCopyWhatsApp
}) => {
  const [hovered, setHovered] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const entry = HELP_CONTENT[fieldKey];

  const handleMouseEnter = () => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setHovered(true);
  };

  const handleMouseLeave = () => {
    closeTimerRef.current = window.setTimeout(() => {
      setHovered(false);
    }, 180);
  };

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const isCopied = copiedKey === fieldKey;

  return (
    <span
      className="relative inline-flex items-center ml-1.5 align-middle"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setHovered(false);
          onOpenModal(fieldKey);
        }}
        aria-label={`Ayuda sobre ${entry.title}`}
        title={`Ver guía para ${entry.title}`}
        className="w-5 h-5 rounded-full bg-blue-500/15 hover:bg-blue-500/30 border border-blue-400/40 text-blue-300 hover:text-white inline-flex items-center justify-center text-[11px] font-bold transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/60"
      >
        ?
      </button>

      {/* Tarjeta flotante en escritorio al pasar el cursor */}
      {hovered && (
        <div
          role="tooltip"
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          className="hidden md:block absolute z-40 left-0 top-full mt-2 w-80 max-w-[calc(100vw-2rem)] p-3.5 rounded-xl bg-[#0F172A] border border-blue-500/40 shadow-2xl text-left normal-case tracking-normal font-normal text-slate-200 animate-fade-in"
        >
          <div className="flex items-start justify-between gap-2 pb-2 mb-2 border-b border-slate-800">
            <span className="font-bold text-xs text-white flex items-center gap-1.5">
              <HelpCircle className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              {entry.title}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setHovered(false);
                onOpenModal(fieldKey);
              }}
              className="text-[10px] text-blue-300 hover:text-blue-200 underline shrink-0 cursor-pointer"
            >
              Ampliar
            </button>
          </div>

          <div className="space-y-2 text-[11px] leading-relaxed">
            <p className="text-slate-100">{entry.tipRapido}</p>
            {entry.ejemplo && (
              <div className="p-2 rounded-lg bg-slate-950/90 border border-slate-800">
                <span className="font-bold text-amber-300 text-[10px] uppercase tracking-wider block">
                  Ejemplo:
                </span>
                <p className="font-mono text-white text-[11px] mt-0.5">{entry.ejemplo}</p>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onCopyWhatsApp(fieldKey);
            }}
            className={`mt-3 w-full py-1.5 px-2.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 border transition-colors cursor-pointer ${
              isCopied
                ? 'bg-emerald-600/25 border-emerald-500/50 text-emerald-200'
                : 'bg-emerald-600/15 hover:bg-emerald-600/30 border-emerald-500/35 text-emerald-300'
            }`}
          >
            {isCopied ? <Check className="w-3.5 h-3.5" /> : <MessageCircle className="w-3.5 h-3.5" />}
            <span>{isCopied ? '¡Mensaje copiado para WhatsApp!' : 'Copiar qué pedir por WhatsApp'}</span>
          </button>
        </div>
      )}
    </span>
  );
};

export const VendorSifenOnboarding: React.FC = () => {
  const [searchParams] = useSearchParams();
  const token = (searchParams.get('token') || '').trim();

  const [formState, setFormState] = useState<VendorFormState>(INITIAL_FORM_STATE);
  const [presetRubro, setPresetRubro] = useState<PresetRubroId>('escribania');
  const [incluirSecundariaNotarial, setIncluirSecundariaNotarial] = useState(false);
  const [actividadesEconomicas, setActividadesEconomicas] = useState<ActividadEconomicaVendor[]>([
    PRESET_ACTIVIDADES.escribania.primary
  ]);
  const [customActCodigo, setCustomActCodigo] = useState('');
  const [customActDescripcion, setCustomActDescripcion] = useState('');

  const [archivoCertificado, setArchivoCertificado] = useState<File | null>(null);
  const [mostrarClaveCert, setMostrarClaveCert] = useState(false);

  const [loadingInitial, setLoadingInitial] = useState(true);
  const [estadoSolicitud, setEstadoSolicitud] = useState<'BORRADOR' | 'EN_PROCESO' | 'APROBADO' | 'RECHAZADO'>('BORRADOR');
  const [firestoreReady, setFirestoreReady] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'local-only'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string>('');

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; title: string; message: string } | null>(null);
  const [editAfterSubmit, setEditAfterSubmit] = useState(false);

  // Modal de ayuda, checklist previo colapsable y feedback de copiado WhatsApp
  const [activeHelpKey, setActiveHelpKey] = useState<HelpFieldKey | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [mostrarChecklistPrevio, setMostrarChecklistPrevio] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const hydratedRef = useRef(false);
  const lastSavedSnapshotRef = useRef<string>('');

  const localDraftKey = token ? `olga_sifen_vendor_draft_${token}` : '';

  // 1. Inicializar sesión segura (solo anónima si no hay sesión) y cargar borrador/solicitud por token
  useEffect(() => {
    let active = true;

    const init = async () => {
      if (!token) {
        if (active) setLoadingInitial(false);
        return;
      }

      // Restaurar respaldo local primero para experiencia instantánea
      let localData: any = null;
      try {
        const raw = localStorage.getItem(localDraftKey);
        if (raw) {
          localData = JSON.parse(raw);
        }
      } catch {
        localData = null;
      }

      if (localData && active) {
        setFormState((prev) => ({ ...prev, ...(localData.formState || {}) }));
        if (Array.isArray(localData.actividadesEconomicas) && localData.actividadesEconomicas.length > 0) {
          setActividadesEconomicas(localData.actividadesEconomicas);
          const detected = detectPreset(localData.actividadesEconomicas);
          setPresetRubro(detected.preset);
          setIncluirSecundariaNotarial(detected.incluirSecundariaNotarial);
        }
      }

      // Autenticación anónima transparente si el vendedor externo no tiene sesión
      let canUseFirestore = Boolean(auth?.currentUser);
      if (!canUseFirestore) {
        try {
          await signInAnonymously(auth);
          canUseFirestore = true;
        } catch (authErr) {
          console.warn('No se pudo iniciar sesión anónima para autoguardado remoto:', authErr);
          canUseFirestore = false;
        }
      }

      if (active) setFirestoreReady(canUseFirestore);

      // Leer documento único de la solicitud por token (sin listar otras empresas)
      if (canUseFirestore) {
        try {
          const snap = await getDoc(doc(db, 'sifen_onboarding_solicitudes', token));
          if (snap.exists() && active) {
            const data = snap.data() as Record<string, any>;
            const remoteEstado = String(data.estado || 'BORRADOR').toUpperCase();
            if (
              remoteEstado === 'EN_PROCESO' ||
              remoteEstado === 'APROBADO' ||
              remoteEstado === 'RECHAZADO'
            ) {
              setEstadoSolicitud(remoteEstado);
            } else {
              setEstadoSolicitud('BORRADOR');
            }

            const mergedForm: VendorFormState = {
              vendedorNombre: String(data.vendedorNombre ?? localData?.formState?.vendedorNombre ?? ''),
              ruc: String(data.ruc ?? localData?.formState?.ruc ?? ''),
              razonSocial: String(data.razonSocial ?? localData?.formState?.razonSocial ?? ''),
              establecimiento: String(data.establecimiento ?? localData?.formState?.establecimiento ?? '001'),
              puntoExpedicion: String(data.puntoExpedicion ?? localData?.formState?.puntoExpedicion ?? '001'),
              timbradoNumero: String(data.timbradoNumero ?? localData?.formState?.timbradoNumero ?? ''),
              timbradoFecha: String(data.timbradoFecha ?? localData?.formState?.timbradoFecha ?? ''),
              ambiente:
                String(data.ambiente ?? localData?.formState?.ambiente ?? 'test').toLowerCase() === 'prod'
                  ? 'prod'
                  : 'test',
              idCsc: String(data.idCsc ?? localData?.formState?.idCsc ?? '0001'),
              csc: String(data.csc ?? localData?.formState?.csc ?? ''),
              claveCertificado: String(data.claveCertificado ?? localData?.formState?.claveCertificado ?? ''),
              correo: String(data.correo ?? localData?.formState?.correo ?? ''),
              direccion: String(data.direccion ?? localData?.formState?.direccion ?? ''),
              certificadoVerificado: Boolean(
                data.certificadoVerificado ?? localData?.formState?.certificadoVerificado ?? false
              ),
              certificadoNombre: String(data.certificadoNombre ?? localData?.formState?.certificadoNombre ?? ''),
              certificadoStoragePath: String(
                data.certificadoStoragePath ?? localData?.formState?.certificadoStoragePath ?? ''
              ),
              certificadoDownloadUrl: String(
                data.certificadoDownloadUrl ?? localData?.formState?.certificadoDownloadUrl ?? ''
              )
            };
            setFormState(mergedForm);

            const remoteActs = Array.isArray(data.actividadesEconomicas)
              ? data.actividadesEconomicas
                  .map((a: any) => ({
                    codigo: String(a?.codigo || '').trim(),
                    descripcion: String(a?.descripcion || '').trim()
                  }))
                  .filter((a: ActividadEconomicaVendor) => a.codigo && a.descripcion)
              : [];

            if (remoteActs.length > 0) {
              setActividadesEconomicas(remoteActs);
              const detected = detectPreset(remoteActs);
              setPresetRubro(detected.preset);
              setIncluirSecundariaNotarial(detected.incluirSecundariaNotarial);
            }
          }
        } catch (readErr) {
          console.warn('Error leyendo borrador SIFEN remoto:', readErr);
        }
      }

      if (active) {
        hydratedRef.current = true;
        setLoadingInitial(false);
      }
    };

    void init();
    return () => {
      active = false;
    };
  }, [token, localDraftKey]);

  // 2. Autoguardado de borrador (localStorage + Firestore con debounce de 1.5s, evitando escrituras innecesarias)
  useEffect(() => {
    if (!token || !hydratedRef.current) return;
    if (estadoSolicitud === 'EN_PROCESO' && !editAfterSubmit) return;
    if (estadoSolicitud === 'APROBADO') return;

    const draftPayload = {
      formState,
      actividadesEconomicas
    };
    const serialized = JSON.stringify(draftPayload);
    if (serialized === lastSavedSnapshotRef.current) return;

    // Guardar en localStorage rápidamente
    try {
      localStorage.setItem(localDraftKey, serialized);
    } catch {
      // Ignore quota errors
    }

    setSaveStatus('saving');

    const timer = window.setTimeout(async () => {
      const nowStr = new Date().toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit' });
      if (!firestoreReady) {
        lastSavedSnapshotRef.current = serialized;
        setSaveStatus('local-only');
        setLastSavedAt(nowStr);
        return;
      }

      try {
        await setDoc(
          doc(db, 'sifen_onboarding_solicitudes', token),
          {
            token,
            estado: estadoSolicitud === 'EN_PROCESO' ? 'EN_PROCESO' : 'BORRADOR',
            vendedorNombre: formState.vendedorNombre.trim(),
            ruc: formState.ruc.trim(),
            razonSocial: formState.razonSocial.trim(),
            establecimiento: formState.establecimiento.trim(),
            puntoExpedicion: formState.puntoExpedicion.trim(),
            timbradoNumero: formState.timbradoNumero.trim(),
            timbradoFecha: formState.timbradoFecha.trim(),
            ambiente: formState.ambiente,
            idCsc: formState.idCsc.trim(),
            csc: formState.csc.trim(),
            claveCertificado: formState.claveCertificado,
            correo: formState.correo.trim(),
            direccion: formState.direccion.trim(),
            certificadoVerificado: formState.certificadoVerificado,
            certificadoNombre: archivoCertificado?.name || formState.certificadoNombre || '',
            certificadoStoragePath: formState.certificadoStoragePath || '',
            certificadoDownloadUrl: formState.certificadoDownloadUrl || '',
            actividadesEconomicas: actividadesEconomicas
              .map((a) => ({ codigo: a.codigo.trim(), descripcion: a.descripcion.trim() }))
              .filter((a) => a.codigo && a.descripcion),
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
        lastSavedSnapshotRef.current = serialized;
        setSaveStatus('saved');
        setLastSavedAt(nowStr);
      } catch (err) {
        console.warn('Error en autoguardado Firestore (respaldo local activo):', err);
        setSaveStatus('local-only');
        setLastSavedAt(nowStr);
      }
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [
    token,
    localDraftKey,
    firestoreReady,
    estadoSolicitud,
    editAfterSubmit,
    formState,
    actividadesEconomicas,
    archivoCertificado
  ]);

  // Helpers de Actividad Económica
  const aplicarPresetRubro = (rubro: PresetRubroId) => {
    setPresetRubro(rubro);
    if (rubro === 'escribania') {
      setIncluirSecundariaNotarial(false);
      setActividadesEconomicas([PRESET_ACTIVIDADES.escribania.primary]);
    } else if (rubro === 'contabilidad') {
      setIncluirSecundariaNotarial(false);
      setActividadesEconomicas([PRESET_ACTIVIDADES.contabilidad.primary]);
    } else if (rubro === 'inmobiliaria') {
      setIncluirSecundariaNotarial(false);
      setActividadesEconomicas(PRESET_ACTIVIDADES.inmobiliaria.options || [PRESET_ACTIVIDADES.inmobiliaria.primary]);
    } else if (rubro === 'playa_vehiculos') {
      setIncluirSecundariaNotarial(false);
      setActividadesEconomicas(
        PRESET_ACTIVIDADES.playa_vehiculos.options || [PRESET_ACTIVIDADES.playa_vehiculos.primary]
      );
    }
  };

  const toggleSecundariaNotarial = (checked: boolean) => {
    setIncluirSecundariaNotarial(checked);
    const base = PRESET_ACTIVIDADES.escribania.primary;
    const sec = PRESET_ACTIVIDADES.escribania.optionalSecondary!;
    setActividadesEconomicas((prev) => {
      const sinSec = prev.filter((a) => a.codigo !== sec.codigo);
      const tieneBase = sinSec.some((a) => a.codigo === base.codigo);
      const next = tieneBase ? sinSec : [base, ...sinSec];
      return checked ? [...next, sec] : next;
    });
  };

  const toggleOpcionPreset = (opcion: ActividadEconomicaVendor) => {
    setActividadesEconomicas((prev) => {
      const existe = prev.some((a) => a.codigo === opcion.codigo);
      if (existe) return prev.filter((a) => a.codigo !== opcion.codigo);
      return [...prev, opcion];
    });
  };

  const agregarActividadManual = () => {
    const codigo = customActCodigo.trim();
    const descripcion = customActDescripcion.trim();
    if (!codigo || !descripcion) {
      setFeedback({
        type: 'error',
        title: 'Actividad económica incompleta',
        message: 'Completá tanto el código como la descripción de la actividad económica.'
      });
      return;
    }
    setActividadesEconomicas((prev) => [...prev.filter((a) => a.codigo !== codigo), { codigo, descripcion }]);
    setCustomActCodigo('');
    setCustomActDescripcion('');
    setFeedback(null);
  };

  const eliminarActividad = (codigo: string) => {
    setActividadesEconomicas((prev) => prev.filter((a) => a.codigo !== codigo));
    if (codigo === '74909') setIncluirSecundariaNotarial(false);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormState((prev) => ({
      ...prev,
      [name]: value
    }));
  };

  const handleSelectFile = (file: File | null) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.p12') && !lower.endsWith('.pfx')) {
      setFeedback({
        type: 'error',
        title: 'Archivo no válido',
        message: 'Adjuntá un certificado digital con extensión .p12 o .pfx.'
      });
      return;
    }
    setArchivoCertificado(file);
    setFormState((prev) => ({
      ...prev,
      certificadoNombre: file.name
    }));
    setFeedback(null);
  };

  const handleCopyWhatsApp = async (key: HelpFieldKey) => {
    const entry = HELP_CONTENT[key];
    const ok = await copyTextSafe(entry.whatsappText);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2400);
    }
  };

  const handleCopyChecklistCompleto = async () => {
    const ok = await copyTextSafe(WHATSAPP_CHECKLIST_COMPLETO);
    if (ok) {
      setCopiedKey('checklist_completo');
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === 'checklist_completo' ? null : prev));
      }, 2400);
    }
  };

  // Validación estricta para habilitar el botón "Solicitar"
  const faltantesObligatorios = useMemo(() => {
    const missing: string[] = [];
    if (!formState.ruc.trim()) missing.push('RUC con DV');
    if (!formState.razonSocial.trim()) missing.push('Razón Social');
    const actsValidas = actividadesEconomicas.filter((a) => a.codigo.trim() && a.descripcion.trim());
    if (actsValidas.length === 0) missing.push('Actividad Económica');
    if (!formState.establecimiento.trim() || !formState.puntoExpedicion.trim()) {
      missing.push('Establecimiento y Punto de Expedición');
    }
    if (!formState.timbradoNumero.trim() || !formState.timbradoFecha.trim()) {
      missing.push('Nº de Timbrado y Fecha de Inicio');
    }
    if (!formState.idCsc.trim() || !formState.csc.trim()) {
      missing.push('ID CSC y Código CSC');
    }
    if (!archivoCertificado && !formState.certificadoNombre.trim()) {
      missing.push('Archivo de Certificado (.p12 / .pfx)');
    }
    if (!formState.claveCertificado.trim()) {
      missing.push('Contraseña del Certificado');
    }
    if (!formState.correo.trim() || !formState.direccion.trim()) {
      missing.push('Correo de Notificaciones y Dirección');
    }
    if (!formState.certificadoVerificado) {
      missing.push('Confirmación "Probé abrir el certificado con esta contraseña"');
    }
    return missing;
  }, [formState, actividadesEconomicas, archivoCertificado]);

  const puedeSolicitar = faltantesObligatorios.length === 0 && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!puedeSolicitar) {
      setFeedback({
        type: 'error',
        title: 'Faltan datos obligatorios',
        message: `Completá los siguientes puntos antes de enviar: ${faltantesObligatorios.join(', ')}.`
      });
      return;
    }

    setSubmitting(true);

    try {
      if (!auth?.currentUser) {
        try {
          await signInAnonymously(auth);
        } catch (authErr) {
          console.warn('Error iniciando sesión anónima al enviar solicitud:', authErr);
        }
      }

      let certStoragePath = formState.certificadoStoragePath || '';
      let certDownloadUrl = formState.certificadoDownloadUrl || '';
      let certBase64Fallback = '';
      const certName = archivoCertificado?.name || formState.certificadoNombre;

      if (archivoCertificado) {
        const safeName = archivoCertificado.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const path = `onboarding_sifen_pendientes/${token}/${Date.now()}_${safeName}`;
        try {
          const fileRef = storageRef(storage, path);
          await uploadBytes(fileRef, archivoCertificado, {
            contentType: archivoCertificado.type || 'application/x-pkcs12'
          });
          certStoragePath = path;
          try {
            certDownloadUrl = await getDownloadURL(fileRef);
          } catch {
            certDownloadUrl = '';
          }
        } catch (storageErr) {
          console.warn('No se pudo subir .p12 a Storage, usando respaldo seguro en solicitud:', storageErr);
          if (archivoCertificado.size <= 350 * 1024) {
            certBase64Fallback = await fileToBase64(archivoCertificado);
          } else {
            throw new Error(
              'El archivo .p12 supera el tamaño permitido para respaldo y Storage rechazó la subida. Contactá al administrador.'
            );
          }
        }
      }

      const actividadesLimpias = actividadesEconomicas
        .map((a) => ({ codigo: a.codigo.trim(), descripcion: a.descripcion.trim() }))
        .filter((a) => a.codigo && a.descripcion);

      const payload: Record<string, any> = {
        token,
        estado: 'EN_PROCESO',
        vendedorNombre: formState.vendedorNombre.trim(),
        ruc: formState.ruc.trim(),
        razonSocial: formState.razonSocial.trim().toUpperCase(),
        actividadesEconomicas: actividadesLimpias,
        establecimiento: formState.establecimiento.trim(),
        puntoExpedicion: formState.puntoExpedicion.trim(),
        timbradoNumero: formState.timbradoNumero.trim(),
        timbradoFecha: formState.timbradoFecha.trim(),
        ambiente: formState.ambiente,
        idCsc: formState.idCsc.trim(),
        csc: formState.csc.trim(),
        claveCertificado: formState.claveCertificado,
        correo: formState.correo.trim(),
        direccion: formState.direccion.trim(),
        certificadoVerificado: true,
        certificadoNombre: certName,
        certificadoStoragePath: certStoragePath,
        certificadoDownloadUrl: certDownloadUrl,
        ...(certBase64Fallback ? { certificadoBase64Fallback: certBase64Fallback } : {}),
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };

      await setDoc(doc(db, 'sifen_onboarding_solicitudes', token), payload, { merge: true });

      const updatedForm: VendorFormState = {
        ...formState,
        certificadoNombre: certName,
        certificadoStoragePath: certStoragePath,
        certificadoDownloadUrl: certDownloadUrl
      };
      setFormState(updatedForm);
      try {
        localStorage.setItem(
          localDraftKey,
          JSON.stringify({ formState: updatedForm, actividadesEconomicas: actividadesLimpias })
        );
      } catch {
        // Ignore
      }

      setEstadoSolicitud('EN_PROCESO');
      setEditAfterSubmit(false);
      setFeedback({
        type: 'success',
        title: '¡Solicitud enviada a revisión!',
        message:
          'Los datos quedaron en estado EN_PROCESO y ya están visibles en el Monitor Central (/consola/admin) para su activación SIFEN.'
      });
    } catch (err: any) {
      console.error('Error enviando solicitud SIFEN:', err);
      setFeedback({
        type: 'error',
        title: 'No se pudo enviar la solicitud',
        message:
          err?.message ||
          'Ocurrió un error al enviar los datos a Firestore. Tus cambios siguen guardados en borrador local.'
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (!token) {
    return (
      <div className="min-h-screen bg-[#070B14] text-slate-200 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#0B1120] border border-gray-800 rounded-2xl p-6 text-center space-y-3 shadow-xl">
          <div className="w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-white">Enlace de carga SIFEN incompleto</h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            Esta pantalla requiere un enlace autorizado con parámetro <code className="font-mono text-blue-300">?token=...</code> generado desde el Monitor Central de O.L.G.A.
          </p>
        </div>
      </div>
    );
  }

  if (loadingInitial) {
    return (
      <div className="min-h-screen bg-[#070B14] text-slate-200 flex items-center justify-center p-4">
        <div className="flex items-center gap-2.5 text-sm text-slate-300">
          <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
          <span>Cargando formulario de alta SIFEN...</span>
        </div>
      </div>
    );
  }

  const activeHelpEntry = activeHelpKey ? HELP_CONTENT[activeHelpKey] : null;

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-200 py-6 px-3 sm:px-6">
      <div className="max-w-4xl mx-auto space-y-5">
        {/* Header externo para vendedores (sin exponer llaves ni otras empresas) */}
        <header className="bg-[#0B1120] border border-gray-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-blue-500/10 text-blue-300 border border-blue-500/25 mb-2">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />
              O.L.G.A. · Carga Externa SIFEN
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Solicitud de Habilitación SIFEN
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Completá los datos fiscales del cliente. Tocá el botón <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-blue-500/20 border border-blue-400/40 text-blue-300 font-bold text-[10px] mx-0.5">?</span> junto a cada campo para ver qué pedir y copiar la consulta por WhatsApp.
            </p>
          </div>

          <div className="flex flex-col items-start sm:items-end gap-1.5 shrink-0">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                estadoSolicitud === 'EN_PROCESO'
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                  : estadoSolicitud === 'APROBADO'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                  : 'bg-slate-900 border-gray-700 text-slate-300'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              Estado: {estadoSolicitud}
            </span>

            <span className="text-[11px] text-slate-400 flex items-center gap-1.5">
              {saveStatus === 'saving' ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin text-blue-400" />
                  <span>Guardando borrador...</span>
                </>
              ) : saveStatus === 'saved' ? (
                <>
                  <Save className="w-3 h-3 text-emerald-400" />
                  <span>Borrador autoguardado · {lastSavedAt}</span>
                </>
              ) : saveStatus === 'local-only' ? (
                <>
                  <Save className="w-3 h-3 text-amber-400" />
                  <span>Borrador guardado en este dispositivo · {lastSavedAt}</span>
                </>
              ) : (
                <span>Autoguardado activo</span>
              )}
            </span>
          </div>
        </header>

        {/* Banner de estado EN_PROCESO / APROBADO */}
        {(estadoSolicitud === 'EN_PROCESO' || estadoSolicitud === 'APROBADO') && !editAfterSubmit && (
          <div
            className={`p-5 rounded-2xl border space-y-3 ${
              estadoSolicitud === 'APROBADO'
                ? 'bg-emerald-950/35 border-emerald-500/40'
                : 'bg-amber-950/30 border-amber-500/40'
            }`}
          >
            <div className="flex items-start gap-3">
              <CheckCircle2
                className={`w-6 h-6 shrink-0 mt-0.5 ${
                  estadoSolicitud === 'APROBADO' ? 'text-emerald-400' : 'text-amber-300'
                }`}
              />
              <div className="flex-1 min-w-0">
                <h2 className="text-base font-bold text-white">
                  {estadoSolicitud === 'APROBADO'
                    ? 'Solicitud Aprobada y Procesada'
                    : 'Solicitud enviada en estado EN_PROCESO'}
                </h2>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  {estadoSolicitud === 'APROBADO'
                    ? 'El equipo de O.L.G.A. ya procesó esta solicitud en el Monitor Central.'
                    : 'Los datos y el certificado del cliente ya fueron recibidos en /consola/admin para la validación y activación SIFEN.'}
                </p>
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs bg-black/30 rounded-xl p-3 border border-white/10">
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">RUC</span>
                    <span className="font-mono font-bold text-white">{formState.ruc}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">Razón Social</span>
                    <span className="font-semibold text-white">{formState.razonSocial}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase">Ambiente / Timbrado</span>
                    <span className="font-mono text-slate-200">
                      {formState.ambiente.toUpperCase()} · {formState.timbradoNumero || '—'}
                    </span>
                  </div>
                </div>
                {estadoSolicitud === 'EN_PROCESO' && (
                  <button
                    type="button"
                    onClick={() => setEditAfterSubmit(true)}
                    className="mt-3 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-gray-700 text-xs font-semibold text-slate-200 cursor-pointer transition-colors"
                  >
                    Corregir o actualizar algún dato enviado
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Notificación de envío o error */}
        {feedback && (
          <div
            className={`p-4 rounded-xl border text-xs flex items-start gap-3 ${
              feedback.type === 'success'
                ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            )}
            <div className="flex-1">
              <p className="font-bold text-white text-sm">{feedback.title}</p>
              <p className="mt-0.5">{feedback.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Bloque colapsable + Formulario principal (visible en borrador o si el vendedor elige corregir) */}
        {(estadoSolicitud === 'BORRADOR' || estadoSolicitud === 'RECHAZADO' || editAfterSubmit) && (
          <>
            <section className="bg-[#0B1120] border border-blue-500/30 rounded-2xl overflow-hidden shadow-sm">
              <button
                type="button"
                onClick={() => setMostrarChecklistPrevio((prev) => !prev)}
                aria-expanded={mostrarChecklistPrevio}
                className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-900/60 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-500/30 text-blue-300 flex items-center justify-center shrink-0">
                    <ClipboardList className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-xs sm:text-sm font-bold text-white">
                      Qué pedirle al cliente antes de empezar
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      Lista rápida de 6 datos clave para evitar idas y vueltas al cargar la solicitud.
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-300 shrink-0">
                  <span>{mostrarChecklistPrevio ? 'Ocultar' : 'Ver lista'}</span>
                  {mostrarChecklistPrevio ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </span>
              </button>

              {mostrarChecklistPrevio && (
                <div className="px-4 sm:px-5 pb-4 pt-2 border-t border-gray-800/80 space-y-3">
                  <ul className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {CHECKLIST_PREVIA_CLIENTE.map((item, idx) => (
                      <li
                        key={item.titulo}
                        className="p-3 rounded-xl bg-slate-950/80 border border-gray-800 flex items-start gap-2.5"
                      >
                        <span className="w-5 h-5 rounded-full bg-blue-500/20 border border-blue-400/40 text-blue-300 text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white">{item.titulo}</p>
                          <p className="text-[11px] text-slate-400 leading-relaxed mt-0.5">{item.detalle}</p>
                        </div>
                      </li>
                    ))}
                  </ul>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                    <p className="text-[11px] text-slate-400">
                      Podés copiar esta lista entera y enviársela al cliente o a su contador por WhatsApp.
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCopyChecklistCompleto()}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold border inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                        copiedKey === 'checklist_completo'
                          ? 'bg-emerald-600/25 border-emerald-500/50 text-emerald-200'
                          : 'bg-emerald-600/15 hover:bg-emerald-600/30 border-emerald-500/35 text-emerald-300'
                      }`}
                    >
                      {copiedKey === 'checklist_completo' ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>¡Lista copiada para WhatsApp!</span>
                        </>
                      ) : (
                        <>
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>Copiar lista completa por WhatsApp</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </section>

            <form
              onSubmit={handleSubmit}
              className="bg-[#0B1120] border border-gray-800 rounded-2xl p-4 sm:p-6 shadow-sm space-y-5"
            >
            {/* Nombre del vendedor (opcional, ayuda a identificar quién cargó) */}
            <div className="pb-4 border-b border-gray-800/80">
              <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
                Nombre del Vendedor / Gestor (opcional)
              </label>
              <input
                type="text"
                name="vendedorNombre"
                value={formState.vendedorNombre}
                onChange={handleInputChange}
                placeholder="Ej: Juan Pérez"
                className="w-full sm:max-w-sm h-10 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* 1. RUC con DV */}
              <div>
                <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                  <span>
                    RUC con DV <span className="text-rose-400">*</span>
                  </span>
                  <FieldHelpTrigger
                    fieldKey="ruc"
                    onOpenModal={setActiveHelpKey}
                    copiedKey={copiedKey}
                    onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                  />
                </label>
                <input
                  type="text"
                  name="ruc"
                  value={formState.ruc}
                  onChange={handleInputChange}
                  placeholder="Ej: 3917833-1"
                  required
                  className="w-full h-10 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>

              {/* 2. Razón Social */}
              <div>
                <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                  <span>
                    Razón Social <span className="text-rose-400">*</span>
                  </span>
                  <FieldHelpTrigger
                    fieldKey="razonSocial"
                    onOpenModal={setActiveHelpKey}
                    copiedKey={copiedKey}
                    onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                  />
                </label>
                <input
                  type="text"
                  name="razonSocial"
                  value={formState.razonSocial}
                  onChange={handleInputChange}
                  placeholder="Ej: MARTINEZ VARELA RICARDO GABRIEL"
                  required
                  className="w-full h-10 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 uppercase"
                />
              </div>

              {/* 3. Actividad Económica (selector con presets + manual) */}
              <div className="md:col-span-2 bg-slate-950/70 border border-gray-800 rounded-xl p-4 space-y-3">
                <label className="flex items-center text-xs font-bold text-white uppercase tracking-wider">
                  <Briefcase className="w-4 h-4 text-indigo-400 mr-2 shrink-0" />
                  <span>
                    Actividad Económica <span className="text-rose-400">*</span>
                  </span>
                  <FieldHelpTrigger
                    fieldKey="actividadEconomica"
                    onOpenModal={setActiveHelpKey}
                    copiedKey={copiedKey}
                    onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                  />
                </label>

                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'escribania', label: 'Escribanía / Notarial', hint: '69108' },
                      { id: 'contabilidad', label: 'Contabilidad / Auditoría', hint: '69200' },
                      { id: 'inmobiliaria', label: 'Inmobiliaria', hint: '68100 / 68200' },
                      { id: 'playa_vehiculos', label: 'Playa de vehículos', hint: '45101 / 45102' },
                      { id: 'personalizado', label: 'Personalizado', hint: 'Manual' }
                    ] as const
                  ).map((item) => {
                    const active = presetRubro === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => aplicarPresetRubro(item.id)}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                          active
                            ? 'bg-indigo-600/25 border-indigo-400/60 text-white'
                            : 'bg-slate-900 border-gray-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span>{item.label}</span>
                        <span className="text-[10px] font-mono opacity-80">({item.hint})</span>
                      </button>
                    );
                  })}
                </div>

                {presetRubro === 'escribania' && (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 bg-slate-900/80 border border-gray-800 rounded-lg px-3 py-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={incluirSecundariaNotarial}
                      onChange={(e) => toggleSecundariaNotarial(e.target.checked)}
                      className="rounded border-gray-700 bg-slate-950 text-indigo-500"
                    />
                    <span>
                      Incluir secundaria opcional <strong className="font-mono text-indigo-300">74909</strong> —{' '}
                      {PRESET_ACTIVIDADES.escribania.optionalSecondary?.descripcion}
                    </span>
                  </label>
                )}

                {(presetRubro === 'inmobiliaria' || presetRubro === 'playa_vehiculos') && (
                  <div className="flex flex-wrap gap-2">
                    {(PRESET_ACTIVIDADES[presetRubro].options || []).map((opt) => {
                      const checked = actividadesEconomicas.some((a) => a.codigo === opt.codigo);
                      return (
                        <label
                          key={opt.codigo}
                          className={`inline-flex items-center gap-2 text-xs rounded-lg px-3 py-1.5 border cursor-pointer ${
                            checked
                              ? 'bg-indigo-950/50 border-indigo-500/40 text-white'
                              : 'bg-slate-900/70 border-gray-800 text-slate-400'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleOpcionPreset(opt)}
                            className="rounded border-gray-700 bg-slate-950 text-indigo-500"
                          />
                          <span className="font-mono font-bold text-indigo-300">{opt.codigo}</span>
                          <span>{opt.descripcion}</span>
                        </label>
                      );
                    })}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <input
                    type="text"
                    value={customActCodigo}
                    onChange={(e) => setCustomActCodigo(e.target.value)}
                    placeholder="Código (ej: 69108)"
                    className="sm:col-span-3 h-9 px-3 text-xs bg-slate-900 border border-gray-800 rounded-lg text-white placeholder-slate-500 font-mono focus:outline-none focus:border-indigo-500"
                  />
                  <input
                    type="text"
                    value={customActDescripcion}
                    onChange={(e) => setCustomActDescripcion(e.target.value)}
                    placeholder="Descripción de actividad manual"
                    className="sm:col-span-7 h-9 px-3 text-xs bg-slate-900 border border-gray-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => agregarActividadManual()}
                    className="sm:col-span-2 h-9 px-3 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-500/40 text-indigo-200 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Agregar</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  {actividadesEconomicas.map((act) => (
                    <div
                      key={act.codigo}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900/90 border border-gray-800 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-mono font-bold text-[11px] shrink-0">
                          {act.codigo}
                        </span>
                        <span className="text-slate-200 truncate">{act.descripcion}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => eliminarActividad(act.codigo)}
                        className="text-slate-500 hover:text-rose-400 p-1 cursor-pointer"
                        title="Quitar actividad"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* 4. Establecimiento y Punto de Expedición */}
              <div>
                <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                  <span>
                    Establecimiento <span className="text-rose-400">*</span>
                  </span>
                  <FieldHelpTrigger
                    fieldKey="establecimientoPunto"
                    onOpenModal={setActiveHelpKey}
                    copiedKey={copiedKey}
                    onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                  />
                </label>
                <input
                  type="text"
                  name="establecimiento"
                  value={formState.establecimiento}
                  onChange={handleInputChange}
                  placeholder="Ej: 001"
                  required
                  className="w-full h-10 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>

              <div>
                <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                  <span>
                    Punto de Expedición <span className="text-rose-400">*</span>
                  </span>
                  <FieldHelpTrigger
                    fieldKey="establecimientoPunto"
                    onOpenModal={setActiveHelpKey}
                    copiedKey={copiedKey}
                    onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                  />
                </label>
                <input
                  type="text"
                  name="puntoExpedicion"
                  value={formState.puntoExpedicion}
                  onChange={handleInputChange}
                  placeholder="Ej: 001"
                  required
                  className="w-full h-10 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>

              {/* 5. Nº de Timbrado y Fecha de Inicio */}
              <div>
                <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                  <span>
                    Nº de Timbrado <span className="text-rose-400">*</span>
                  </span>
                  <FieldHelpTrigger
                    fieldKey="timbrado"
                    onOpenModal={setActiveHelpKey}
                    copiedKey={copiedKey}
                    onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                  />
                </label>
                <input
                  type="text"
                  name="timbradoNumero"
                  value={formState.timbradoNumero}
                  onChange={handleInputChange}
                  placeholder="Ej: 03917833"
                  required
                  className="w-full h-10 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>

              <div>
                <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                  <span>
                    Fecha de Inicio del Timbrado <span className="text-rose-400">*</span>
                  </span>
                  <FieldHelpTrigger
                    fieldKey="timbrado"
                    onOpenModal={setActiveHelpKey}
                    copiedKey={copiedKey}
                    onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                  />
                </label>
                <input
                  type="date"
                  name="timbradoFecha"
                  value={formState.timbradoFecha}
                  onChange={handleInputChange}
                  required
                  className="w-full h-10 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>

              {/* 6. Ambiente (Test o Producción) */}
              <div className="md:col-span-2">
                <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                  <span>
                    Ambiente (Test o Producción) <span className="text-rose-400">*</span>
                  </span>
                  <FieldHelpTrigger
                    fieldKey="ambiente"
                    onOpenModal={setActiveHelpKey}
                    copiedKey={copiedKey}
                    onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                  />
                </label>
                <div className="grid grid-cols-2 gap-3 max-w-md">
                  <button
                    type="button"
                    onClick={() => setFormState((prev) => ({ ...prev, ambiente: 'test' }))}
                    className={`h-10 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                      formState.ambiente === 'test'
                        ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                        : 'bg-slate-950 border-gray-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Test (Homologación)
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormState((prev) => ({ ...prev, ambiente: 'prod' }))}
                    className={`h-10 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                      formState.ambiente === 'prod'
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                        : 'bg-slate-950 border-gray-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Producción (Real)
                  </button>
                </div>
              </div>

              {/* 7. ID CSC y Código CSC */}
              <div>
                <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                  <span>
                    ID CSC <span className="text-rose-400">*</span>
                  </span>
                  <FieldHelpTrigger
                    fieldKey="csc"
                    onOpenModal={setActiveHelpKey}
                    copiedKey={copiedKey}
                    onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                  />
                </label>
                <input
                  type="text"
                  name="idCsc"
                  value={formState.idCsc}
                  onChange={handleInputChange}
                  placeholder="Ej: 0001"
                  required
                  className="w-full h-10 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>

              <div>
                <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                  <span>
                    Código CSC <span className="text-rose-400">*</span>
                  </span>
                  <FieldHelpTrigger
                    fieldKey="csc"
                    onOpenModal={setActiveHelpKey}
                    copiedKey={copiedKey}
                    onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                  />
                </label>
                <input
                  type="text"
                  name="csc"
                  value={formState.csc}
                  onChange={handleInputChange}
                  placeholder="Código CSC de 32 caracteres"
                  required
                  className="w-full h-10 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>

              {/* 8. Archivo de Certificado (.p12 / .pfx) y Contraseña */}
              <div className="md:col-span-2 bg-slate-950/60 border border-gray-800 rounded-xl p-4 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                      <span>
                        Archivo de Certificado (.p12 / .pfx) <span className="text-rose-400">*</span>
                      </span>
                      <FieldHelpTrigger
                        fieldKey="certificado"
                        onOpenModal={setActiveHelpKey}
                        copiedKey={copiedKey}
                        onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                      />
                    </label>

                    <div
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleSelectFile(e.dataTransfer.files?.[0] || null);
                      }}
                      onClick={() => fileInputRef.current?.click()}
                      className={`border border-dashed rounded-lg p-3 text-center cursor-pointer transition-all ${
                        archivoCertificado || formState.certificadoNombre
                          ? 'border-emerald-500/50 bg-emerald-950/20 text-emerald-200'
                          : 'border-gray-700 bg-slate-900/70 text-slate-400 hover:border-blue-500/50'
                      }`}
                    >
                      <input
                        type="file"
                        ref={fileInputRef}
                        onChange={(e) => handleSelectFile(e.target.files?.[0] || null)}
                        accept=".p12,.pfx,application/x-pkcs12"
                        className="hidden"
                      />
                      {archivoCertificado || formState.certificadoNombre ? (
                        <div className="flex items-center justify-between gap-2 text-left">
                          <div className="flex items-center gap-2 min-w-0">
                            <FileCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                            <div className="truncate">
                              <p className="text-xs font-semibold text-white truncate">
                                {archivoCertificado?.name || formState.certificadoNombre}
                              </p>
                              <p className="text-[10px] text-emerald-400">
                                {archivoCertificado
                                  ? `${(archivoCertificado.size / 1024).toFixed(1)} KB · Listo para enviar`
                                  : 'Archivo ya adjuntado previamente'}
                              </p>
                            </div>
                          </div>
                          <span className="text-[11px] underline text-slate-300 shrink-0">Cambiar</span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-center gap-2 py-1">
                          <UploadCloud className="w-5 h-5 text-slate-400" />
                          <span className="text-xs text-slate-300">
                            Arrastrá el archivo .p12 / .pfx o hacé clic aquí
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                      <span>
                        Contraseña del Certificado <span className="text-rose-400">*</span>
                      </span>
                      <FieldHelpTrigger
                        fieldKey="certificado"
                        onOpenModal={setActiveHelpKey}
                        copiedKey={copiedKey}
                        onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                      />
                    </label>
                    <div className="relative">
                      <input
                        type={mostrarClaveCert ? 'text' : 'password'}
                        name="claveCertificado"
                        value={formState.claveCertificado}
                        onChange={handleInputChange}
                        placeholder="Clave real de apertura del .p12"
                        required
                        className="w-full h-10 px-3 pr-10 text-sm bg-slate-900 border border-gray-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setMostrarClaveCert(!mostrarClaveCert)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-1 cursor-pointer"
                      >
                        {mostrarClaveCert ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Casilla obligatoria de verificación del certificado */}
                <label
                  className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
                    formState.certificadoVerificado
                      ? 'bg-emerald-950/30 border-emerald-500/45 text-emerald-100'
                      : 'bg-amber-950/20 border-amber-500/35 text-amber-100'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={formState.certificadoVerificado}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, certificadoVerificado: e.target.checked }))
                    }
                    className="mt-0.5 rounded border-gray-600 bg-slate-950 text-emerald-500 focus:ring-emerald-500"
                  />
                  <span>
                    <strong className="text-white">Probé abrir el certificado con esta contraseña</strong>
                    <span className="block text-[11px] opacity-85 mt-0.5">
                      Requerido para habilitar el envío y evitar rechazos por PIN de Marangatu o clave incorrecta.
                    </span>
                  </span>
                </label>
              </div>

              {/* 9. Correo de Notificaciones y Dirección */}
              <div>
                <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                  <span>
                    Correo de Notificaciones <span className="text-rose-400">*</span>
                  </span>
                  <FieldHelpTrigger
                    fieldKey="contactoDireccion"
                    onOpenModal={setActiveHelpKey}
                    copiedKey={copiedKey}
                    onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                  />
                </label>
                <input
                  type="email"
                  name="correo"
                  value={formState.correo}
                  onChange={handleInputChange}
                  placeholder="contacto@estudio.com"
                  required
                  className="w-full h-10 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="flex items-center text-[11px] font-semibold text-gray-300 uppercase tracking-wider mb-1.5">
                  <span>
                    Dirección <span className="text-rose-400">*</span>
                  </span>
                  <FieldHelpTrigger
                    fieldKey="contactoDireccion"
                    onOpenModal={setActiveHelpKey}
                    copiedKey={copiedKey}
                    onCopyWhatsApp={(k) => void handleCopyWhatsApp(k)}
                  />
                </label>
                <input
                  type="text"
                  name="direccion"
                  value={formState.direccion}
                  onChange={handleInputChange}
                  placeholder="Av. Principal 123, Asunción"
                  required
                  className="w-full h-10 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {/* Resumen de faltantes + Botón Solicitar */}
            <div className="pt-4 border-t border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-[11px] text-slate-400">
                {faltantesObligatorios.length === 0 ? (
                  <span className="text-emerald-300 font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    Todos los campos obligatorios y la verificación del certificado están completos.
                  </span>
                ) : (
                  <span>
                    Pendiente para habilitar <strong>Solicitar</strong> ({faltantesObligatorios.length}):{' '}
                    <span className="text-amber-300">{faltantesObligatorios.slice(0, 3).join(', ')}</span>
                    {faltantesObligatorios.length > 3 ? ` y ${faltantesObligatorios.length - 3} más` : ''}.
                  </span>
                )}
              </div>

              <button
                type="submit"
                disabled={!puedeSolicitar}
                className="h-11 px-6 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm shadow-sm transition-all flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Enviando solicitud...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>Solicitar</span>
                  </>
                )}
              </button>
            </div>
            </form>
          </>
        )}
      </div>

      {/* ================================================================= */}
      {/* MODAL DE AYUDA DETALLADO (AL HACER CLIC EN "?")                   */}
      {/* ================================================================= */}
      {activeHelpKey && activeHelpEntry && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setActiveHelpKey(null)}
        >
          <div
            className="bg-[#0B1120] border border-blue-500/40 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-fade-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-gray-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-blue-500/15 border border-blue-500/30 text-blue-400">
                  <HelpCircle className="w-4 h-4" />
                </div>
                <h3 className="text-sm sm:text-base font-bold text-white">{activeHelpEntry.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveHelpKey(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label="Cerrar ayuda"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs leading-relaxed">
              <div className="p-3 rounded-xl bg-blue-950/30 border border-blue-500/35">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-300 block mb-1">
                  Guía rápida
                </span>
                <p className="text-white">{activeHelpEntry.tipRapido}</p>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/70 border border-gray-800">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300 block mb-1">
                  Qué es
                </span>
                <p className="text-slate-200">{activeHelpEntry.queEs}</p>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/70 border border-gray-800">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-300 block mb-1">
                  Dónde / cómo conseguirlo
                </span>
                <p className="text-slate-100">{activeHelpEntry.dondeConseguirlo}</p>
              </div>

              {activeHelpEntry.ejemplo && (
                <div className="p-3 rounded-xl bg-amber-950/20 border border-amber-500/30">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300 block mb-1">
                    Ejemplo
                  </span>
                  <p className="font-mono text-white text-xs">{activeHelpEntry.ejemplo}</p>
                </div>
              )}

              <div className="p-3 rounded-xl bg-emerald-950/20 border border-emerald-500/25 space-y-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300 block">
                  Mensaje listo para enviar por WhatsApp
                </span>
                <p className="text-[11px] text-slate-300 italic">"{activeHelpEntry.whatsappText}"</p>
                <button
                  type="button"
                  onClick={() => void handleCopyWhatsApp(activeHelpKey)}
                  className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    copiedKey === activeHelpKey
                      ? 'bg-emerald-600 text-white'
                      : 'bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200'
                  }`}
                >
                  {copiedKey === activeHelpKey ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>¡Copiado! Pegalo en WhatsApp</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Copiar qué pedir por WhatsApp</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default VendorSifenOnboarding;
