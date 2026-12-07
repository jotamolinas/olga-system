import React, { useEffect, useMemo, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  deleteObject,
  getBlob,
  getDownloadURL,
  ref as storageRef,
  uploadBytes,
} from 'firebase/storage';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Building2,
  Calculator,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Landmark,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  Paperclip,
  Plus,
  Printer,
  QrCode,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { auth, db, storage } from '../services/auth';
import { limpiarLatexJuridico, redactarEscritoConIA } from '../services/gemini';
import {
  applyUocAuditOverlayToPdf,
  buildUocAuditMetadata,
  resolveUocUsuarioEmisor,
  UOC_LEY_6822_SIGNATURE_NOTE,
  UocAuditMetadata,
} from '../services/uocAuditPdf';
import { useWorkspace } from '../hooks/useWorkspace';
import { Persona } from '../types';
import { cargarMembreteUsuario } from '../types/presupuesto';
import { WhatsAppSendModal } from './WhatsAppSendModal';
import { VoiceDocumentButton } from './VoiceDocumentButton';

const MAX_DIRECT_IMPORT_BYTES = Math.floor(2.5 * 1024 * 1024);
const MAX_PDF_PARSE_BYTES = 25 * 1024 * 1024;
const MAX_EXTRACTED_CONTRACT_PDF_CHARS = 36000;
const MIN_SELECTABLE_CONTRACT_CHARS = 100;

const readFileAsDataUrlClient = (file: File): Promise<string> =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });

const extractContractPdfTextClient = async (
  file: File
): Promise<{ text: string; rawCharCount: number }> => {
  const arrayBuffer = await file.arrayBuffer();
  const pdfjsLib = await import('pdfjs-dist');
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
  } catch {
    pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.mjs`;
  }

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdf = await loadingTask.promise;
  let accumulated = '';
  let rawCharCount = 0;

  try {
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      try {
        const textContent = await page.getTextContent();
        const pageText = textContent.items
          .map((item: any) => (typeof item?.str === 'string' ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (pageText) {
          rawCharCount += pageText.length;
          accumulated += `[Página ${pageNum}] ${pageText}\n\n`;
        }
      } finally {
        try {
          page.cleanup();
        } catch {
          // Ignorar error de limpieza de página PDF
        }
      }
      if (accumulated.length >= MAX_EXTRACTED_CONTRACT_PDF_CHARS) {
        accumulated = accumulated.slice(0, MAX_EXTRACTED_CONTRACT_PDF_CHARS);
        break;
      }
    }
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // Ignorar error al destruir tarea PDF
    }
  }

  return {
    text: accumulated.slice(0, MAX_EXTRACTED_CONTRACT_PDF_CHARS).trim(),
    rawCharCount,
  };
};

const compressImageFileForIa = async (
  file: File
): Promise<{ base64Data: string; mimeType: string }> => {
  if (file.size <= MAX_DIRECT_IMPORT_BYTES) {
    const dataUrl = await readFileAsDataUrlClient(file);
    const base64Data = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    if (!base64Data) {
      throw new Error('La imagen seleccionada está vacía o dañada.');
    }
    const fallbackMime = file.name.toLowerCase().endsWith('.png')
      ? 'image/png'
      : file.name.toLowerCase().endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';
    return { base64Data, mimeType: file.type || fallbackMime };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo procesar la imagen seleccionada.'));
      el.src = objectUrl;
    });

    const attempts = [
      { maxSide: 1800, quality: 0.82 },
      { maxSide: 1350, quality: 0.72 },
    ];

    for (const attempt of attempts) {
      const scale = Math.min(1, attempt.maxSide / Math.max(img.width, img.height, 1));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('No se pudo comprimir la imagen en este navegador.');
      }
      ctx.drawImage(img, 0, 0, width, height);
      const jpegUrl = canvas.toDataURL('image/jpeg', attempt.quality);
      const base64Data = jpegUrl.includes(',') ? jpegUrl.split(',')[1] : jpegUrl;
      const estimatedBytes = Math.ceil((base64Data.length * 3) / 4);
      if (base64Data && estimatedBytes <= MAX_DIRECT_IMPORT_BYTES) {
        return { base64Data, mimeType: 'image/jpeg' };
      }
    }

    throw new Error(
      'La imagen supera los 2.5 MB incluso tras comprimirla. Subí una foto más liviana o recortada.'
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

export type RubroContratoPublico =
  | 'Taller Mecánico'
  | 'Cubiertas'
  | 'Seguros de Vehículos'
  | 'Insumos de Limpieza'
  | 'Alimentos'
  | 'Bienes y Servicios'
  | 'Otro';

export type TipoLlamadoPublico =
  | 'Llamado Mínimo Inicial'
  | 'Licitación Anual'
  | 'Plurianual';

export type ModalidadContratacionPublica =
  | 'LPN'
  | 'Concurso de Ofertas'
  | 'Menor Cuantía'
  | 'Convenio Marco'
  | 'Locación'
  | 'Contratación Directa'
  | 'Excepción'
  | 'Otro';

export type TipoMontoContrato = 'Cerrado' | 'Abierto';

export interface OrdenEjecucionContrato {
  id: string;
  concepto: string;
  numeroFacturaOrden: string;
  fecha: string;
  monto: number;
}

export type CategoriaLegajoContrato =
  | 'CDP'
  | 'Factura / KuDE'
  | 'Nota de Remisión'
  | 'Orden de Recepción'
  | 'Memo / Solicitud'
  | 'Escrito / Memo UOC'
  | 'Dictamen Jurídico'
  | 'Constancia Proveedor (IPS/REPSE/CCT)'
  | 'Adenda'
  | 'Borrador IA'
  | 'Otro';

const CATEGORIAS_LEGAJO_CONTRATO: CategoriaLegajoContrato[] = [
  'CDP',
  'Factura / KuDE',
  'Nota de Remisión',
  'Orden de Recepción',
  'Memo / Solicitud',
  'Escrito / Memo UOC',
  'Dictamen Jurídico',
  'Constancia Proveedor (IPS/REPSE/CCT)',
  'Adenda',
  'Borrador IA',
  'Otro',
];

export interface DocumentoLegajoContrato {
  id: string;
  contratoId: string;
  escritoDocId?: string;
  nombre: string;
  categoria: CategoriaLegajoContrato | string;
  nota: string;
  url: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  fechaSubida: string;
  createdAtMs: number;
  textoResumen?: string;
}

interface UocChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAtIso: string;
}

interface ActiveLegajoChatContext {
  docId: string;
  nombre: string;
  categoria: string;
  fechaSubida?: string;
  nota?: string;
  extractedText?: string;
  analysisSummary?: string;
  attachment?: { data: string; mimeType: string; name?: string };
}

const UOC_CHAT_QUICK_SUGGESTIONS: { label: string; prompt: string }[] = [
  {
    label: 'Adenda 20%',
    prompt:
      'Redacta un proyecto de Convenio Modificatorio / Adenda Contractual de ampliación de monto (hasta el 20%) y/o plazo conforme al Art. 67 de la Ley N.º 7021/2022 y Decreto N.º 2264/2024.',
  },
  {
    label: 'Memo a Finanzas / CDP',
    prompt:
      'Redacta un Memorando formal de la UOC dirigido a la Dirección de Administración y Finanzas solicitando la emisión o verificación del Certificado de Disponibilidad Presupuestaria (CDP) para este contrato.',
  },
  {
    label: 'Pase a Jurídica',
    prompt:
      'Redacta una nota o memorando de remisión y pase a la Asesoría Jurídica para dictamen legal sobre este contrato y los documentos obrantes en el legajo.',
  },
  {
    label: 'Acta de Recepción',
    prompt:
      'Redacta un Acta de Recepción Definitiva e Informe de Conformidad suscripta por el Administrador de Contrato conforme a la Ley N.º 7021/2022 y Decreto N.º 2264/2024.',
  },
  {
    label: 'Auditar Legajo',
    prompt:
      'Revisa los datos del contrato, su saldo y los documentos cargados en el legajo e indícame qué recaudos o constancias faltan (CDP, factura KuDE, nota de remisión, orden de recepción, constancias IPS/REPSE/CCT o garantía vigente) antes del pago o cierre.',
  },
];

const MAX_LEGAJO_FILE_BYTES = 20 * 1024 * 1024;

const formatBytesCompact = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const sanitizeStorageFileName = (rawName: string): string => {
  const base = rawName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (base || 'documento').slice(0, 80);
};

const compressImageToWebpBlob = async (
  file: File
): Promise<{ blob: Blob; mimeType: string; ext: string }> => {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo procesar la imagen para compresión.'));
      el.src = objectUrl;
    });

    const maxSide = 1920;
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: file, mimeType: file.type || 'image/jpeg', ext: 'jpg' };
    }
    ctx.drawImage(img, 0, 0, width, height);

    const webpBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.82);
    });

    if (webpBlob && webpBlob.size > 0 && webpBlob.type === 'image/webp') {
      return { blob: webpBlob, mimeType: 'image/webp', ext: 'webp' };
    }

    const jpegBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82);
    });
    if (jpegBlob && jpegBlob.size > 0) {
      return { blob: jpegBlob, mimeType: 'image/jpeg', ext: 'jpg' };
    }

    return { blob: file, mimeType: file.type || 'image/jpeg', ext: 'jpg' };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

export interface SemaforoPrePagoContrato {
  rucValidado?: string;
  dncpStatus?: DncpProveedorResult | null;
  sifenVerificada: boolean;
  facturaNumero: string;
  ordenIdVinculada?: string;
  cctMarcado: boolean;
  cctVencimiento: string;
  ipsRepseActaVerificada: boolean;
  updatedAtIso?: string;
}

export interface ContratoPublicoRecord {
  id: string;
  userId: string;
  workspaceId?: string;
  proveedor: string;
  rucProveedor?: string;
  rubro: string;
  tipoLlamado: TipoLlamadoPublico;
  numeroContrato: string;
  montoAdjudicado: number;
  fechaInicio: string;
  fechaVencimiento: string;
  observaciones: string;
  codigoPac?: string;
  modalidad?: ModalidadContratacionPublica | string;
  objetoGasto?: string;
  administradorContrato?: string;
  tipoMonto?: TipoMontoContrato | '';
  fechaVencimientoGarantia?: string;
  ordenesEjecucion?: OrdenEjecucionContrato[];
  documentosLegajo?: DocumentoLegajoContrato[];
  semaforoPrePago?: SemaforoPrePagoContrato;
  createdAt?: any;
  updatedAt?: any;
}

interface DncpProveedorResult {
  tipo: 'habilitado_rupe' | 'no_rupe' | 'inhabilitado' | 'pendiente';
  estadoTexto: string;
  rucConsultado: string;
  motivo: string;
  resolucion?: string;
  vigencia?: string;
  razonSocial?: string;
}

export interface UocContractAiDraftPayload {
  contratoId: string;
  proveedor: string;
  rucProveedor?: string;
  numeroContrato: string;
  codigoPac?: string;
  summaryText: string;
  initialDraftContent?: string;
  initialDraftTitle?: string;
  initialEscritoDocId?: string;
}

interface ContratosPublicosBetaProps {
  currentUser: User | null;
  userData?: any;
  workspaceId?: string;
  personas?: Persona[];
  onNavigateEscritos?: (contractContext?: UocContractAiDraftPayload) => void;
  canUseWhatsApp?: boolean;
}

const RUBROS_DISPONIBLES: RubroContratoPublico[] = [
  'Taller Mecánico',
  'Cubiertas',
  'Seguros de Vehículos',
  'Insumos de Limpieza',
  'Alimentos',
  'Bienes y Servicios',
  'Otro',
];

const TIPOS_LLAMADO: TipoLlamadoPublico[] = [
  'Llamado Mínimo Inicial',
  'Licitación Anual',
  'Plurianual',
];

const MODALIDADES_CONTRATACION: ModalidadContratacionPublica[] = [
  'LPN',
  'Concurso de Ofertas',
  'Menor Cuantía',
  'Convenio Marco',
  'Locación',
  'Contratación Directa',
  'Excepción',
  'Otro',
];

const addDaysToIsoDate = (isoDate: string, days: number): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((isoDate || '').trim());
  if (!m) return '';
  const d = new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
  if (isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${y}-${mo}-${da}`;
};

const formatMesAnioLabel = (mesAnio: string): string => {
  const m = /^(\d{4})-(\d{2})$/.exec((mesAnio || '').trim());
  if (!m) return mesAnio;
  const meses = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
  ];
  const idx = parseInt(m[2], 10) - 1;
  return `${meses[idx] || m[2]} ${m[1]}`;
};

const formatGs = (value: number): string => {
  const safe = Number.isFinite(value) ? value : 0;
  return `Gs. ${new Intl.NumberFormat('es-PY', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(safe))}`;
};

const formatMontoInput = (raw: string): string => {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  const num = parseInt(digits, 10);
  return Number.isFinite(num) ? num.toLocaleString('es-PY') : '';
};

const parseMontoInput = (raw: string): number => {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return 0;
  const parsed = parseInt(digits, 10);
  return Number.isFinite(parsed) ? parsed : 0;
};

const parseIsoLocalMidnight = (isoDate: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((isoDate || '').trim());
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10) - 1;
  const day = parseInt(m[3], 10);
  const d = new Date(year, month, day, 0, 0, 0, 0);
  return isNaN(d.getTime()) ? null : d;
};

const formatFechaDisplay = (isoDate: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((isoDate || '').trim());
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return isoDate || '—';
};

type SemaforoEstado = 'verde' | 'amarillo' | 'rojo';

interface SemaforoInfo {
  estado: SemaforoEstado;
  diasRestantes: number | null;
  etiqueta: string;
  detalleDias: string;
  badgeClass: string;
  dotClass: string;
}

const calcularSemaforo = (fechaVencimiento: string): SemaforoInfo => {
  const target = parseIsoLocalMidnight(fechaVencimiento);
  if (!target) {
    return {
      estado: 'amarillo',
      diasRestantes: null,
      etiqueta: 'Sin fecha',
      detalleDias: 'No definida',
      badgeClass: 'bg-slate-50 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700',
      dotClass: 'bg-slate-400',
    };
  }

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const diffMs = target.getTime() - today.getTime();
  const dias = Math.round(diffMs / (1000 * 60 * 60 * 24));

  if (dias > 60) {
    return {
      estado: 'verde',
      diasRestantes: dias,
      etiqueta: 'Vigente',
      detalleDias: `${dias} días`,
      badgeClass: 'bg-slate-50 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700',
      dotClass: 'bg-emerald-500',
    };
  }

  if (dias >= 30) {
    return {
      estado: 'amarillo',
      diasRestantes: dias,
      etiqueta: 'Por vencer',
      detalleDias: `${dias} días`,
      badgeClass: 'bg-slate-50 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700',
      dotClass: 'bg-amber-500',
    };
  }

  if (dias < 0) {
    const absDias = Math.abs(dias);
    return {
      estado: 'rojo',
      diasRestantes: dias,
      etiqueta: 'Vencido',
      detalleDias: `hace ${absDias} ${absDias === 1 ? 'día' : 'días'}`,
      badgeClass: 'bg-slate-50 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700',
      dotClass: 'bg-red-500',
    };
  }

  return {
    estado: 'rojo',
    diasRestantes: dias,
    etiqueta: 'Por vencer',
    detalleDias: dias === 0 ? 'hoy' : `${dias} ${dias === 1 ? 'día' : 'días'}`,
    badgeClass: 'bg-slate-50 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700',
    dotClass: 'bg-red-500',
  };
};

const consultarProveedorDncp = async (rucRaw: string): Promise<DncpProveedorResult> => {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(
      `https://olga-dncp-api-933976114072.us-central1.run.app/api/dncp/proveedor?ruc=${encodeURIComponent(rucRaw)}`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        signal: controller.signal,
      }
    );

    const contentType = response.headers.get('content-type') || '';
    if (!response.ok || !contentType.includes('application/json')) {
      return {
        tipo: 'pendiente',
        estadoTexto: 'Pendiente de conexión con API DNCP',
        rucConsultado: rucRaw,
        motivo: 'No se pudo obtener respuesta de la API DNCP en este momento.',
      };
    }

    const data = await response.json();
    if (!data || typeof data !== 'object' || (data.error && typeof data.habilitado !== 'boolean')) {
      return {
        tipo: 'pendiente',
        estadoTexto: 'Pendiente de conexión con API DNCP',
        rucConsultado: rucRaw,
        motivo: 'No se pudo obtener respuesta de la API DNCP en este momento.',
      };
    }

    let tipo: 'habilitado_rupe' | 'no_rupe' | 'inhabilitado' = 'habilitado_rupe';
    let defaultEstadoTexto = 'Inscripto y Habilitado en RUPE';
    let defaultMotivo = 'Proveedor inscripto en el RUPE y habilitado para contratar sin sanciones vigentes.';

    if (data.habilitado === false) {
      tipo = 'inhabilitado';
      defaultEstadoTexto = 'Inhabilitado / Sancionado';
      defaultMotivo = 'Proveedor con sanción o inhabilitación vigente en la DNCP.';
    } else if (data.habilitado === true && data.inscriptoRupe === false) {
      tipo = 'no_rupe';
      defaultEstadoTexto = 'No inscripto en RUPE - Sin sanciones';
      defaultMotivo = 'No registra sanciones, pero no figura inscripto en el RUPE.';
    } else if (data.habilitado === true && data.inscriptoRupe === true) {
      tipo = 'habilitado_rupe';
      defaultEstadoTexto = 'Inscripto y Habilitado en RUPE';
    } else {
      const esInhabilitadoFallback = /INHABILITAD|SANCIONAD|SUSPENDID|BLOQUEAD/.test(
        String(data.estado || '').toUpperCase()
      );
      tipo = esInhabilitadoFallback ? 'inhabilitado' : 'habilitado_rupe';
      defaultEstadoTexto = esInhabilitadoFallback
        ? 'Inhabilitado / Sancionado'
        : 'Inscripto y Habilitado en RUPE';
    }

    const estadoTexto = String(data.estado || defaultEstadoTexto).trim();
    const motivoRes = String(data.motivo ?? defaultMotivo).trim();
    const resolucionRes = String(data.resolucion || data.nroResolucion || data.numero_resolucion || '').trim();
    const vigenciaRes = String(data.vigencia || data.fechaVigencia || data.fecha_vigencia || '').trim();
    const razonSocialRes = String(data.razonSocial || data.razon_social || data.nombre || '').trim();

    return {
      tipo,
      estadoTexto,
      rucConsultado: String(data.ruc || rucRaw).trim(),
      motivo: motivoRes || defaultMotivo,
      resolucion: resolucionRes || undefined,
      vigencia: vigenciaRes || undefined,
      razonSocial: razonSocialRes || undefined,
    };
  } catch {
    return {
      tipo: 'pendiente',
      estadoTexto: 'Pendiente de conexión con API DNCP',
      rucConsultado: rucRaw,
      motivo: 'No se pudo obtener respuesta de la API DNCP en este momento.',
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
};

interface DncpLlamadoItem {
  id?: string | number;
  idLlamado?: string | number;
  codigoPac?: string | number;
  ocid?: string;
  titulo?: string;
  nombre?: string;
  title?: string;
  modalidad?: string;
  tipoProcedimiento?: string;
  tipo_procedimiento?: string;
  procurementMethodDetails?: string;
  procurementMethod?: string;
  convocante?: string;
  entidadConvocante?: string;
  estado?: string;
  montoReferencial?: number | string | null;
  monto?: number | string | null;
  valorEstimado?: number | string | null;
  [key: string]: any;
}

const normalizarTextoBasico = (val: string): string =>
  val
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

const mapModalidadDncp = (rawModalidad: string): ModalidadContratacionPublica | '' => {
  const norm = normalizarTextoBasico(rawModalidad);
  if (!norm) return '';
  if (norm.includes('lpn') || norm.includes('licitacion publica nacional')) return 'LPN';
  if (norm.includes('concurso de ofertas') || norm.includes('concurso')) return 'Concurso de Ofertas';
  if (norm.includes('menor cuantia')) return 'Menor Cuantía';
  if (norm.includes('convenio marco')) return 'Convenio Marco';
  if (norm.includes('locacion')) return 'Locación';
  if (norm.includes('contratacion directa') || norm.includes('directa')) return 'Contratación Directa';
  if (norm.includes('excepcion')) return 'Excepción';
  return 'Otro';
};

const extractMontoNumero = (raw: unknown): number => {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[^\d.,]/g, '').trim();
    if (!cleaned) return 0;
    // Si tiene punto de miles o coma decimal, quedarnos con la parte entera
    const digits = raw.replace(/\D/g, '');
    const parsed = parseInt(digits, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

export const ContratosPublicosBeta: React.FC<ContratosPublicosBetaProps> = ({
  currentUser,
  userData,
  workspaceId: workspaceIdProp,
  personas = [],
  onNavigateEscritos,
  canUseWhatsApp,
}) => {
  const { workspaceId: hookWorkspaceId, workspaceData, isOperador } = useWorkspace(currentUser, userData);
  const authUid = auth?.currentUser?.uid || currentUser?.uid || '';
  const effectiveWorkspaceId = workspaceIdProp || hookWorkspaceId || userData?.tenant_id || userData?.tenantId || authUid;

  const isWhatsAppEnabled = useMemo(() => {
    if (typeof canUseWhatsApp === 'boolean') return canUseWhatsApp;
    if (typeof userData?.whatsappEnabled === 'boolean') return userData.whatsappEnabled;
    if (typeof workspaceData?.whatsappEnabled === 'boolean') return workspaceData.whatsappEnabled;
    return false;
  }, [canUseWhatsApp, userData?.whatsappEnabled, workspaceData?.whatsappEnabled]);

  const institucionNombre = useMemo(() => {
    const src = { ...(userData || {}), ...(workspaceData || {}) };
    const candidates = [
      src.razonSocial,
      src.nombreInstitucion,
      src.nombreComercial,
      src.nombre,
    ];
    for (const c of candidates) {
      const s = String(c || '').trim();
      if (s && s !== '---' && s !== 'Mi Escribanía') return s;
    }
    return 'Unidad Operativa de Contratación (UOC)';
  }, [userData, workspaceData]);

  const perfilInstitucionalInforme = useMemo(() => {
    const membrete = cargarMembreteUsuario(effectiveWorkspaceId || authUid);
    const src = { ...(userData || {}), ...(workspaceData || {}) };
    const pick = (...vals: Array<any>) => {
      for (const v of vals) {
        const s = String(v || '').trim();
        if (s && s !== '---' && s !== 'Mi Escribanía') return s;
      }
      return '';
    };
    return {
      institucion:
        pick(
          src.razonSocial,
          src.nombreInstitucion,
          src.nombreComercial,
          membrete.nombreEscribania,
          src.nombre
        ) || 'Ministerio de la Niñez y la Adolescencia (MINNA)',
      dependencia:
        pick(src.registroNotarial, membrete.registroNotarial) ||
        'Unidad Operativa de Contrataciones (UOC)',
      responsable: pick(src.nombreTitular, membrete.nombreNotario),
      ruc: pick(src.ruc, membrete.ruc),
      direccion: pick(src.direccion, src.domicilio, membrete.direccion),
      ciudad: pick(src.ciudad, membrete.ciudad) || 'Asunción',
      telefono: pick(src.telefono, src.whatsapp, membrete.telefono),
      email: pick(src.email, src.correo, membrete.email),
      logoUrl: src.logo_institucional || src.logoUrl || membrete.logoUrl || null,
    };
  }, [userData, workspaceData, effectiveWorkspaceId, authUid]);

  const [contratos, setContratos] = useState<ContratoPublicoRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [firestoreError, setFirestoreError] = useState<string>('');

  // Formulario rápido de Alta / Edición
  const formContratoRef = React.useRef<HTMLFormElement | null>(null);
  const [mostrarFormulario, setMostrarFormulario] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingOrdenesEjecucion, setEditingOrdenesEjecucion] = useState<OrdenEjecucionContrato[]>([]);
  const [proveedor, setProveedor] = useState<string>('');
  const [rucProveedor, setRucProveedor] = useState<string>('');
  const [rubroSelect, setRubroSelect] = useState<RubroContratoPublico>('Taller Mecánico');
  const [rubroOtro, setRubroOtro] = useState<string>('');
  const [tipoLlamado, setTipoLlamado] = useState<TipoLlamadoPublico>('Llamado Mínimo Inicial');
  const [numeroContrato, setNumeroContrato] = useState<string>('');
  const [montoInput, setMontoInput] = useState<string>('');
  const [fechaInicio, setFechaInicio] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [fechaVencimiento, setFechaVencimiento] = useState<string>('');
  const [observaciones, setObservaciones] = useState<string>('');
  const [codigoPac, setCodigoPac] = useState<string>('');
  const [modalidad, setModalidad] = useState<string>('');
  const [objetoGasto, setObjetoGasto] = useState<string>('');
  const [administradorContrato, setAdministradorContrato] = useState<string>('');
  const [tipoMonto, setTipoMonto] = useState<TipoMontoContrato | ''>('');
  const [fechaVencimientoGarantia, setFechaVencimientoGarantia] = useState<string>('');

  const [guardando, setGuardando] = useState<boolean>(false);
  const [formError, setFormError] = useState<string>('');
  const [feedbackMsg, setFeedbackMsg] = useState<string>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Verificación DNCP (Formulario y Tarjetas)
  const [loadingDncpForm, setLoadingDncpForm] = useState<boolean>(false);
  const [dncpFormFeedback, setDncpFormFeedback] = useState<string | null>(null);
  const [dncpFormStatus, setDncpFormStatus] = useState<DncpProveedorResult | null>(null);
  const [dncpCardLoading, setDncpCardLoading] = useState<Record<string, boolean>>({});
  const [dncpCardResults, setDncpCardResults] = useState<Record<string, DncpProveedorResult>>({});
  const [dncpCardErrors, setDncpCardErrors] = useState<Record<string, string>>({});

  // Carga Mágica PDF/Imagen (IA)
  const pdfImportInputRef = React.useRef<HTMLInputElement | null>(null);
  const [importingPdfIa, setImportingPdfIa] = useState<boolean>(false);
  const [importPdfStatus, setImportPdfStatus] = useState<{ tipo: 'ok' | 'error'; mensaje: string } | null>(null);

  // Autocompletar DNCP por ID / Título
  const [loadingDncpLlamado, setLoadingDncpLlamado] = useState<boolean>(false);
  const [dncpLlamadoResults, setDncpLlamadoResults] = useState<DncpLlamadoItem[]>([]);
  const [dncpLlamadoFeedback, setDncpLlamadoFeedback] = useState<string | null>(null);

  // Control de Consumo y Calculadora de Adenda (Tope 20%)
  const [ordenDrafts, setOrdenDrafts] = useState<
    Record<string, { concepto: string; numeroFacturaOrden: string; fecha: string; monto: string }>
  >({});
  const [savingOrdenContratoId, setSavingOrdenContratoId] = useState<string | null>(null);
  const [ordenErrorByContrato, setOrdenErrorByContrato] = useState<Record<string, string>>({});

  // Modal de Exportar Informe Mensual
  const [mostrarInformeMensual, setMostrarInformeMensual] = useState<boolean>(false);
  const [informeModo, setInformeModo] = useState<'mes' | 'activos'>('mes');
  const [informeMesAnio, setInformeMesAnio] = useState<string>(() =>
    new Date().toISOString().slice(0, 7)
  );
  const [informeAuditMeta, setInformeAuditMeta] = useState<UocAuditMetadata | null>(null);
  const [isExportingInformePdf, setIsExportingInformePdf] = useState<boolean>(false);

  // Filtros, Paginación de Cartera y Modo Expandido (Izquierda: Ficha + 3 Pestañas | Derecha: Chat IA UOC)
  const CARTERA_PAGE_SIZE = 12;
  const [busqueda, setBusqueda] = useState<string>('');
  const [filtroSemaforo, setFiltroSemaforo] = useState<'todos' | SemaforoEstado>('todos');
  const [paginaCartera, setPaginaCartera] = useState<number>(1);
  const [selectedContratoId, setSelectedContratoId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'legajo' | 'ejecucion' | 'semaforo'>('legajo');
  const detailPaneRef = React.useRef<HTMLDivElement | null>(null);

  // Semáforo Pre-Pago Anti-Rechazo (vinculado a cada contrato)
  const [semaforoLocalByContrato, setSemaforoLocalByContrato] = useState<
    Record<string, SemaforoPrePagoContrato>
  >({});
  const [semaforoDncpLoadingId, setSemaforoDncpLoadingId] = useState<string | null>(null);
  const [semaforoDncpFeedbackByContrato, setSemaforoDncpFeedbackByContrato] = useState<
    Record<string, string>
  >({});
  const [uocWaReclamoModal, setUocWaReclamoModal] = useState<{
    message: string;
    phone: string;
    copied: boolean;
  } | null>(null);

  // Legajo y Documentos del Contrato Seleccionado (Firebase Storage + metadatos en el contrato)
  const [legajoError, setLegajoError] = useState<string | null>(null);
  const [showLegajoUploadPanel, setShowLegajoUploadPanel] = useState<boolean>(false);
  const [legajoFile, setLegajoFile] = useState<File | null>(null);
  const [legajoCategoria, setLegajoCategoria] = useState<CategoriaLegajoContrato>('CDP');
  const [legajoNota, setLegajoNota] = useState<string>('');
  const [uploadingLegajo, setUploadingLegajo] = useState<boolean>(false);
  const [deletingLegajoDocId, setDeletingLegajoDocId] = useState<string | null>(null);
  const [confirmDeleteLegajoDocId, setConfirmDeleteLegajoDocId] = useState<string | null>(null);
  const [filtroCategoriaLegajo, setFiltroCategoriaLegajo] = useState<string>('Todas');
  const legajoFileInputRef = React.useRef<HTMLInputElement | null>(null);

  // Asistente IA UOC fijo en columna derecha (memoria aislada por contrato)
  const [uocChatByContrato, setUocChatByContrato] = useState<Record<string, UocChatMessage[]>>({});
  const [activeLegajoDocByContrato, setActiveLegajoDocByContrato] = useState<
    Record<string, ActiveLegajoChatContext | null>
  >({});
  const [analyzingLegajoDocId, setAnalyzingLegajoDocId] = useState<string | null>(null);
  const [savingUocMsgId, setSavingUocMsgId] = useState<string | null>(null);
  const [savedUocMsgIds, setSavedUocMsgIds] = useState<Record<string, boolean>>({});
  const [uocChatInput, setUocChatInput] = useState<string>('');
  const [sendingUocChat, setSendingUocChat] = useState<boolean>(false);
  const [uocChatError, setUocChatError] = useState<string | null>(null);
  const [confirmClearUocChat, setConfirmClearUocChat] = useState<boolean>(false);
  const [copiedUocMsgId, setCopiedUocMsgId] = useState<string | null>(null);
  const uocChatScrollRef = React.useRef<HTMLDivElement | null>(null);
  const uocChatInputRef = React.useRef<HTMLTextAreaElement | null>(null);

  // Estado de WhatsApp (QR vinculado / Modal de envío / Modal de activación)
  const [waSessionConnected, setWaSessionConnected] = useState<boolean | null>(null);
  const [checkingWaContractId, setCheckingWaContractId] = useState<string | null>(null);
  const [waSendModalData, setWaSendModalData] = useState<{
    documentTitle: string;
    defaultMessage: string;
    defaultPhone: string;
  } | null>(null);
  const [showWaUpgradeModal, setShowWaUpgradeModal] = useState<boolean>(false);

  const checkWhatsAppQrConnected = async (): Promise<boolean> => {
    const ws = String(effectiveWorkspaceId || '').trim();
    if (!ws || !/^[a-zA-Z0-9_-]{4,128}$/.test(ws)) {
      setWaSessionConnected(false);
      return false;
    }
    try {
      const headers: Record<string, string> = {};
      const user = auth?.currentUser;
      if (user) {
        const token = await user.getIdToken();
        if (token) headers['Authorization'] = `Bearer ${token}`;
      }
      const res = await fetch(`/api/whatsapp/status/${encodeURIComponent(ws)}`, {
        method: 'GET',
        headers,
      });
      if (!res.ok) {
        setWaSessionConnected(false);
        return false;
      }
      const data = await res.json().catch(() => ({}));
      const connected = data?.status === 'connected';
      setWaSessionConnected(connected);
      return connected;
    } catch {
      setWaSessionConnected(false);
      return false;
    }
  };

  useEffect(() => {
    if (!isWhatsAppEnabled || !effectiveWorkspaceId) {
      setWaSessionConnected(false);
      return;
    }
    let cancelled = false;
    const ws = String(effectiveWorkspaceId).trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(ws)) {
      setWaSessionConnected(false);
      return;
    }
    (async () => {
      try {
        const headers: Record<string, string> = {};
        const user = auth?.currentUser;
        if (user) {
          const token = await user.getIdToken();
          if (token) headers['Authorization'] = `Bearer ${token}`;
        }
        const res = await fetch(`/api/whatsapp/status/${encodeURIComponent(ws)}`, {
          method: 'GET',
          headers,
        });
        if (!cancelled) {
          if (!res.ok) {
            setWaSessionConnected(false);
          } else {
            const data = await res.json().catch(() => ({}));
            setWaSessionConnected(data?.status === 'connected');
          }
        }
      } catch {
        if (!cancelled) setWaSessionConnected(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isWhatsAppEnabled, effectiveWorkspaceId]);

  useEffect(() => {
    if (!effectiveWorkspaceId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setFirestoreError('');

    const q = query(
      collection(db, 'contratos_sector_publico'),
      where('userId', '==', effectiveWorkspaceId)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list: ContratoPublicoRecord[] = snapshot.docs.map((docSnap) => {
          const d = docSnap.data() as any;
          return {
            id: docSnap.id,
            userId: String(d.userId || ''),
            workspaceId: d.workspaceId ? String(d.workspaceId) : undefined,
            proveedor: String(d.proveedor || ''),
            rucProveedor: d.rucProveedor ? String(d.rucProveedor) : '',
            rubro: String(d.rubro || 'Bienes y Servicios'),
            tipoLlamado: TIPOS_LLAMADO.includes(d.tipoLlamado)
              ? d.tipoLlamado
              : 'Llamado Mínimo Inicial',
            numeroContrato: String(d.numeroContrato || ''),
            montoAdjudicado: Number(d.montoAdjudicado) || 0,
            fechaInicio: String(d.fechaInicio || ''),
            fechaVencimiento: String(d.fechaVencimiento || ''),
            observaciones: String(d.observaciones || ''),
            codigoPac: d.codigoPac ? String(d.codigoPac) : '',
            modalidad: d.modalidad ? String(d.modalidad) : '',
            objetoGasto: d.objetoGasto ? String(d.objetoGasto) : '',
            administradorContrato: d.administradorContrato ? String(d.administradorContrato) : '',
            tipoMonto:
              d.tipoMonto === 'Cerrado' || d.tipoMonto === 'Abierto' ? d.tipoMonto : '',
            fechaVencimientoGarantia: d.fechaVencimientoGarantia
              ? String(d.fechaVencimientoGarantia)
              : '',
            ordenesEjecucion: Array.isArray(d.ordenesEjecucion)
              ? d.ordenesEjecucion
                  .filter((o: any) => o && typeof o === 'object')
                  .map((o: any, idx: number) => ({
                    id: String(o.id || `ord-${idx}`),
                    concepto: String(o.concepto || ''),
                    numeroFacturaOrden: String(o.numeroFacturaOrden || ''),
                    fecha: String(o.fecha || ''),
                    monto: Number(o.monto) || 0,
                  }))
              : Array.isArray(d.ejecuciones)
                ? d.ejecuciones
                    .filter((o: any) => o && typeof o === 'object')
                    .map((o: any, idx: number) => ({
                      id: String(o.id || `ord-${idx}`),
                      concepto: String(o.concepto || ''),
                      numeroFacturaOrden: String(o.numeroFacturaOrden || ''),
                      fecha: String(o.fecha || ''),
                      monto: Number(o.monto) || 0,
                    }))
                : [],
            documentosLegajo: Array.isArray(d.documentosLegajo)
              ? d.documentosLegajo
                  .filter((docItem: any) => docItem && typeof docItem === 'object')
                  .map((docItem: any, idx: number) => ({
                    id: String(docItem.id || `leg-${idx}`),
                    contratoId: String(docItem.contratoId || docSnap.id),
                    nombre: String(docItem.nombre || 'Documento'),
                    categoria: String(docItem.categoria || 'Otro'),
                    nota: String(docItem.nota || ''),
                    url: String(docItem.url || ''),
                    storagePath: String(docItem.storagePath || ''),
                    mimeType: String(docItem.mimeType || 'application/octet-stream'),
                    sizeBytes: Number(docItem.sizeBytes) || 0,
                    fechaSubida: String(docItem.fechaSubida || ''),
                    createdAtMs: Number(docItem.createdAtMs) || 0,
                    textoResumen:
                      typeof docItem.textoResumen === 'string' ? docItem.textoResumen : '',
                  }))
                  .sort((a: DocumentoLegajoContrato, b: DocumentoLegajoContrato) => b.createdAtMs - a.createdAtMs)
              : [],
            semaforoPrePago:
              d.semaforoPrePago && typeof d.semaforoPrePago === 'object'
                ? {
                    rucValidado:
                      typeof d.semaforoPrePago.rucValidado === 'string'
                        ? d.semaforoPrePago.rucValidado
                        : undefined,
                    dncpStatus:
                      d.semaforoPrePago.dncpStatus && typeof d.semaforoPrePago.dncpStatus === 'object'
                        ? {
                            tipo: d.semaforoPrePago.dncpStatus.tipo || 'pendiente',
                            estadoTexto: String(d.semaforoPrePago.dncpStatus.estadoTexto || ''),
                            rucConsultado: String(d.semaforoPrePago.dncpStatus.rucConsultado || ''),
                            motivo: String(d.semaforoPrePago.dncpStatus.motivo || ''),
                            resolucion: d.semaforoPrePago.dncpStatus.resolucion
                              ? String(d.semaforoPrePago.dncpStatus.resolucion)
                              : undefined,
                            vigencia: d.semaforoPrePago.dncpStatus.vigencia
                              ? String(d.semaforoPrePago.dncpStatus.vigencia)
                              : undefined,
                            razonSocial: d.semaforoPrePago.dncpStatus.razonSocial
                              ? String(d.semaforoPrePago.dncpStatus.razonSocial)
                              : undefined,
                          }
                        : null,
                    sifenVerificada: Boolean(d.semaforoPrePago.sifenVerificada),
                    facturaNumero: String(d.semaforoPrePago.facturaNumero || ''),
                    ordenIdVinculada:
                      typeof d.semaforoPrePago.ordenIdVinculada === 'string'
                        ? d.semaforoPrePago.ordenIdVinculada
                        : undefined,
                    cctMarcado: Boolean(d.semaforoPrePago.cctMarcado),
                    cctVencimiento: String(d.semaforoPrePago.cctVencimiento || ''),
                    ipsRepseActaVerificada: Boolean(d.semaforoPrePago.ipsRepseActaVerificada),
                    updatedAtIso:
                      typeof d.semaforoPrePago.updatedAtIso === 'string'
                        ? d.semaforoPrePago.updatedAtIso
                        : undefined,
                  }
                : undefined,
            createdAt: d.createdAt,
            updatedAt: d.updatedAt,
          };
        });

        list.sort((a, b) => {
          const da = a.fechaVencimiento || '9999-12-31';
          const dbVal = b.fechaVencimiento || '9999-12-31';
          if (da !== dbVal) return da.localeCompare(dbVal);
          return a.proveedor.localeCompare(b.proveedor);
        });

        setContratos(list);
        setLoading(false);
      },
      (err) => {
        console.error('Error al cargar contratos_sector_publico:', err);
        setFirestoreError('No se pudo sincronizar la lista de contratos. Verifique su conexión.');
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [effectiveWorkspaceId]);

  const resetForm = () => {
    setEditingId(null);
    setEditingOrdenesEjecucion([]);
    setProveedor('');
    setRucProveedor('');
    setRubroSelect('Taller Mecánico');
    setRubroOtro('');
    setTipoLlamado('Llamado Mínimo Inicial');
    setNumeroContrato('');
    setMontoInput('');
    setFechaInicio(new Date().toISOString().slice(0, 10));
    setFechaVencimiento('');
    setObservaciones('');
    setCodigoPac('');
    setModalidad('');
    setObjetoGasto('');
    setAdministradorContrato('');
    setTipoMonto('');
    setFechaVencimientoGarantia('');
    setFormError('');
    setDncpFormStatus(null);
    setDncpFormFeedback(null);
    setLoadingDncpForm(false);
    setImportPdfStatus(null);
    setDncpLlamadoResults([]);
    setDncpLlamadoFeedback(null);
    setLoadingDncpLlamado(false);
  };

  const handleAbrirNuevo = () => {
    resetForm();
    setMostrarFormulario(true);
  };

  const handleEditarContrato = (c: ContratoPublicoRecord) => {
    setEditingId(c.id);
    setEditingOrdenesEjecucion(
      Array.isArray(c.ordenesEjecucion) ? c.ordenesEjecucion.map((o) => ({ ...o })) : []
    );
    setProveedor(c.proveedor || '');
    setRucProveedor(c.rucProveedor || '');
    if ((RUBROS_DISPONIBLES as string[]).includes(c.rubro) && c.rubro !== 'Otro') {
      setRubroSelect(c.rubro as RubroContratoPublico);
      setRubroOtro('');
    } else {
      setRubroSelect('Otro');
      setRubroOtro(c.rubro === 'Otro' ? '' : c.rubro || '');
    }
    setTipoLlamado(c.tipoLlamado || 'Llamado Mínimo Inicial');
    setNumeroContrato(c.numeroContrato || '');
    setMontoInput(
      Number(c.montoAdjudicado) > 0
        ? Math.round(Number(c.montoAdjudicado)).toLocaleString('es-PY')
        : ''
    );
    setFechaInicio(c.fechaInicio || '');
    setFechaVencimiento(c.fechaVencimiento || '');
    setObservaciones(c.observaciones || '');
    setCodigoPac(c.codigoPac || '');
    setModalidad(c.modalidad || '');
    setObjetoGasto(c.objetoGasto || '');
    setAdministradorContrato(c.administradorContrato || '');
    setTipoMonto(c.tipoMonto || '');
    setFechaVencimientoGarantia(c.fechaVencimientoGarantia || '');
    setFormError('');
    setDncpFormStatus(null);
    setDncpFormFeedback(null);
    setLoadingDncpForm(false);
    setImportPdfStatus(null);
    setDncpLlamadoResults([]);
    setDncpLlamadoFeedback(null);
    setLoadingDncpLlamado(false);
    setMostrarFormulario(true);

    requestAnimationFrame(() => {
      setTimeout(() => {
        if (formContratoRef.current) {
          formContratoRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
          try {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } catch {
            // Ignorar si no aplica
          }
        }
      }, 60);
    });
  };

  const handleGuardarContrato = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const uidActual = auth?.currentUser?.uid;
    if (!uidActual) {
      setFormError('Sesión no autenticada. Inicia sesión nuevamente para guardar.');
      return;
    }

    const proveedorClean = proveedor.trim();
    const rubroFinal =
      rubroSelect === 'Otro' ? rubroOtro.trim() || 'Otro' : rubroSelect;
    const numeroClean = numeroContrato.trim();
    const montoNum = parseMontoInput(montoInput);

    if (!proveedorClean) {
      setFormError('Ingresa el nombre del Proveedor / Empresa.');
      return;
    }
    if (!numeroClean) {
      setFormError('Ingresa el N.º de Contrato o ID DNCP.');
      return;
    }
    if (!fechaInicio || !fechaVencimiento) {
      setFormError('Completa la Fecha de Inicio y la Fecha de Vencimiento.');
      return;
    }
    if (fechaVencimiento < fechaInicio) {
      setFormError('La Fecha de Vencimiento no puede ser anterior a la Fecha de Inicio.');
      return;
    }

    setGuardando(true);
    try {
      const payloadBase = {
        proveedor: proveedorClean,
        rucProveedor: rucProveedor.trim(),
        rubro: rubroFinal,
        tipoLlamado,
        numeroContrato: numeroClean,
        montoAdjudicado: montoNum,
        fechaInicio,
        fechaVencimiento,
        observaciones: observaciones.trim(),
        codigoPac: codigoPac.trim(),
        modalidad: modalidad.trim(),
        objetoGasto: objetoGasto.trim(),
        administradorContrato: administradorContrato.trim(),
        tipoMonto: tipoMonto || '',
        fechaVencimientoGarantia: fechaVencimientoGarantia.trim(),
        updatedAt: serverTimestamp(),
      };

      if (editingId) {
        await updateDoc(doc(db, 'contratos_sector_publico', editingId), {
          ...payloadBase,
          ordenesEjecucion: editingOrdenesEjecucion,
        });
        setSelectedContratoId(editingId);
        setFeedbackMsg(`Contrato "${numeroClean}" actualizado correctamente.`);
      } else {
        const createdRef = await addDoc(collection(db, 'contratos_sector_publico'), {
          ...payloadBase,
          userId: uidActual,
          workspaceId: effectiveWorkspaceId || uidActual,
          createdAt: serverTimestamp(),
        });
        setSelectedContratoId(createdRef.id);
        setFeedbackMsg(`Contrato "${numeroClean}" registrado en el tablero UOC.`);
      }

      resetForm();
      setMostrarFormulario(false);
      setTimeout(() => setFeedbackMsg(''), 4000);
    } catch (err) {
      console.error('Error guardando contrato público:', err);
      setFormError('No se pudo guardar el contrato en Firestore. Intenta nuevamente.');
    } finally {
      setGuardando(false);
    }
  };

  const handleEliminarContrato = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'contratos_sector_publico', id));
      setConfirmDeleteId(null);
      setSelectedContratoId((prev) => (prev === id ? null : prev));
      setFeedbackMsg('Contrato eliminado del registro.');
      setTimeout(() => setFeedbackMsg(''), 3500);
    } catch (err) {
      console.error('Error eliminando contrato:', err);
      setFirestoreError('No se pudo eliminar el contrato. Verifica tus permisos.');
    }
  };

  const kpis = useMemo(() => {
    let activos = 0;
    let porVencer60 = 0;
    let urgentes30 = 0;
    let montoTotal = 0;

    for (const c of contratos) {
      montoTotal += Number(c.montoAdjudicado) || 0;
      const sem = calcularSemaforo(c.fechaVencimiento);
      if (sem.diasRestantes === null || sem.diasRestantes >= 0) {
        activos += 1;
      }
      if (sem.diasRestantes !== null && sem.diasRestantes >= 0 && sem.diasRestantes <= 60) {
        porVencer60 += 1;
      }
      if (sem.estado === 'rojo') {
        urgentes30 += 1;
      }
    }

    return { activos, porVencer60, urgentes30, montoTotal };
  }, [contratos]);

  const contratosFiltrados = useMemo(() => {
    const qNorm = busqueda.trim().toLowerCase();
    return contratos.filter((c) => {
      const sem = calcularSemaforo(c.fechaVencimiento);
      if (filtroSemaforo !== 'todos' && sem.estado !== filtroSemaforo) {
        return false;
      }
      if (!qNorm) return true;
      return (
        c.proveedor.toLowerCase().includes(qNorm) ||
        (c.rucProveedor || '').toLowerCase().includes(qNorm) ||
        c.numeroContrato.toLowerCase().includes(qNorm) ||
        c.rubro.toLowerCase().includes(qNorm) ||
        c.tipoLlamado.toLowerCase().includes(qNorm) ||
        c.observaciones.toLowerCase().includes(qNorm) ||
        (c.codigoPac || '').toLowerCase().includes(qNorm) ||
        (c.modalidad || '').toLowerCase().includes(qNorm) ||
        (c.objetoGasto || '').toLowerCase().includes(qNorm) ||
        (c.administradorContrato || '').toLowerCase().includes(qNorm)
      );
    });
  }, [contratos, busqueda, filtroSemaforo]);

  const selectedContrato = useMemo(() => {
    if (!selectedContratoId) return null;
    return contratos.find((c) => c.id === selectedContratoId) || null;
  }, [contratos, selectedContratoId]);

  const totalPaginasCartera = Math.max(1, Math.ceil(contratosFiltrados.length / CARTERA_PAGE_SIZE));
  const paginaActualCartera = Math.min(Math.max(1, paginaCartera), totalPaginasCartera);
  const contratosPaginados = useMemo(() => {
    const start = (paginaActualCartera - 1) * CARTERA_PAGE_SIZE;
    return contratosFiltrados.slice(start, start + CARTERA_PAGE_SIZE);
  }, [contratosFiltrados, paginaActualCartera]);

  const activeSelectedContratoId = selectedContrato?.id || null;

  const legajoDocs = useMemo<DocumentoLegajoContrato[]>(() => {
    const raw = selectedContrato?.documentosLegajo;
    if (!Array.isArray(raw) || raw.length === 0) return [];
    return [...raw].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  }, [selectedContrato]);

  useEffect(() => {
    setShowLegajoUploadPanel(false);
    setLegajoFile(null);
    setLegajoNota('');
    setConfirmDeleteLegajoDocId(null);
    setFiltroCategoriaLegajo('Todas');
    setLegajoError(null);
    setUocChatInput('');
    setUocChatError(null);
    setConfirmClearUocChat(false);

    if (!activeSelectedContratoId) return;
    try {
      const storageKey = `olga_uoc_chat_${effectiveWorkspaceId || 'default'}_${activeSelectedContratoId}`;
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setUocChatByContrato((prev) =>
            prev[activeSelectedContratoId] ? prev : { ...prev, [activeSelectedContratoId]: parsed }
          );
        }
      }
    } catch {
      // Ignorar errores de localStorage
    }
  }, [activeSelectedContratoId, effectiveWorkspaceId]);

  const activeUocChatMessages = useMemo<UocChatMessage[]>(() => {
    if (!activeSelectedContratoId) return [];
    return uocChatByContrato[activeSelectedContratoId] || [];
  }, [activeSelectedContratoId, uocChatByContrato]);

  useEffect(() => {
    if (uocChatScrollRef.current && activeUocChatMessages.length > 0) {
      uocChatScrollRef.current.scrollTop = uocChatScrollRef.current.scrollHeight;
    }
  }, [activeUocChatMessages.length]);

  const persistUocChatMessages = (contratoId: string, messages: UocChatMessage[]) => {
    setUocChatByContrato((prev) => ({ ...prev, [contratoId]: messages }));
    try {
      const storageKey = `olga_uoc_chat_${effectiveWorkspaceId || 'default'}_${contratoId}`;
      localStorage.setItem(storageKey, JSON.stringify(messages.slice(-30)));
    } catch {
      // Ignorar cuota de localStorage
    }
  };

  const resetLegajoUpload = () => {
    setShowLegajoUploadPanel(false);
    setLegajoFile(null);
    setLegajoNota('');
    setLegajoError(null);
    if (legajoFileInputRef.current) {
      legajoFileInputRef.current.value = '';
    }
  };

  const handleTriggerLegajoFilePicker = () => {
    if (uploadingLegajo) return;
    setLegajoError(null);
    if (legajoFileInputRef.current) {
      legajoFileInputRef.current.value = '';
      legajoFileInputRef.current.click();
    }
  };

  const handleLegajoFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLegajoError(null);

    const lower = file.name.toLowerCase();
    const isAllowed =
      file.type === 'application/pdf' ||
      file.type.startsWith('image/') ||
      file.type === 'application/msword' ||
      file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      file.type === 'application/vnd.ms-excel' ||
      file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      /\.(pdf|jpe?g|png|webp|docx?|xlsx?)$/i.test(lower);

    if (!isAllowed) {
      setLegajoError(
        'Formato no admitido. Seleccioná PDF, imagen (JPG, PNG, WebP), Word (.doc/.docx) o Excel (.xls/.xlsx).'
      );
      return;
    }

    if (file.size > MAX_LEGAJO_FILE_BYTES) {
      setLegajoError('El archivo supera el límite máximo de 20 MB.');
      return;
    }

    setLegajoFile(file);
    setShowLegajoUploadPanel(true);
  };

  const handleUploadLegajoDoc = async (contrato: ContratoPublicoRecord) => {
    const uidActual = auth?.currentUser?.uid || currentUser?.uid || '';
    if (!uidActual) {
      setLegajoError('Sesión no activa. Recargá la página e intentá nuevamente.');
      return;
    }
    if (!legajoFile) {
      setLegajoError('Seleccioná un archivo antes de subirlo al legajo.');
      return;
    }

    setUploadingLegajo(true);
    setLegajoError(null);
    try {
      const lower = legajoFile.name.toLowerCase();
      const isImage =
        legajoFile.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(lower);
      const isPdf = legajoFile.type === 'application/pdf' || lower.endsWith('.pdf');

      let uploadPayload: Blob = legajoFile;
      let contentType = legajoFile.type || 'application/octet-stream';
      let displayName = legajoFile.name;
      let storageFileName = sanitizeStorageFileName(legajoFile.name);
      let textoResumen = '';

      if (isImage) {
        const compressed = await compressImageToWebpBlob(legajoFile);
        uploadPayload = compressed.blob;
        contentType = compressed.mimeType;
        const baseWithoutExt = legajoFile.name.replace(/\.[^.]+$/, '') || 'imagen';
        displayName = `${baseWithoutExt}.${compressed.ext}`;
        storageFileName = `${sanitizeStorageFileName(baseWithoutExt)}.${compressed.ext}`;
      } else {
        if (!legajoFile.type) {
          if (isPdf) contentType = 'application/pdf';
          else if (lower.endsWith('.docx'))
            contentType =
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
          else if (lower.endsWith('.doc')) contentType = 'application/msword';
          else if (lower.endsWith('.xlsx'))
            contentType =
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
          else if (lower.endsWith('.xls')) contentType = 'application/vnd.ms-excel';
        }
        if (isPdf && legajoFile.size <= MAX_PDF_PARSE_BYTES) {
          try {
            const pdfExtracted = await extractContractPdfTextClient(legajoFile);
            if (pdfExtracted.text) {
              textoResumen = pdfExtracted.text.slice(0, 3500);
            }
          } catch {
            textoResumen = '';
          }
        } else if (lower.endsWith('.docx')) {
          try {
            const mammothMod = await import('mammoth');
            const arrayBuffer = await legajoFile.arrayBuffer();
            const docRes = await mammothMod.extractRawText({ arrayBuffer });
            if (docRes?.value && docRes.value.trim()) {
              textoResumen = docRes.value.replace(/\s+/g, ' ').trim().slice(0, 3500);
            }
          } catch {
            textoResumen = '';
          }
        }
      }

      const wsSegment = sanitizeStorageFileName(effectiveWorkspaceId || uidActual);
      const nowMs = Date.now();
      const pathStorage = `uoc_legajos/${wsSegment}/${contrato.id}/${nowMs}_${storageFileName}`;
      const fileRef = storageRef(storage, pathStorage);

      await uploadBytes(fileRef, uploadPayload, { contentType });
      const downloadUrl = await getDownloadURL(fileRef);

      const todayIso = new Date().toISOString().slice(0, 10);
      const newDocItem: DocumentoLegajoContrato = {
        id: `leg_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
        contratoId: contrato.id,
        nombre: displayName,
        categoria: legajoCategoria,
        nota: legajoNota.trim().slice(0, 240),
        url: downloadUrl,
        storagePath: pathStorage,
        mimeType: contentType,
        sizeBytes: uploadPayload.size || legajoFile.size || 0,
        fechaSubida: todayIso,
        createdAtMs: nowMs,
        textoResumen,
      };

      const existingDocs = Array.isArray(contrato.documentosLegajo)
        ? contrato.documentosLegajo
        : [];
      const updatedDocs = [newDocItem, ...existingDocs];

      await updateDoc(doc(db, 'contratos_sector_publico', contrato.id), {
        documentosLegajo: updatedDocs,
        updatedAt: serverTimestamp(),
      });

      resetLegajoUpload();
      setFeedbackMsg(`Documento "${displayName}" guardado en el legajo del contrato.`);
      setTimeout(() => setFeedbackMsg(''), 3500);
    } catch (err: any) {
      console.error('Error subiendo documento al legajo UOC:', err);
      setLegajoError(
        err?.message || 'No se pudo subir el documento al legajo. Verificá tu conexión e intentá nuevamente.'
      );
    } finally {
      setUploadingLegajo(false);
    }
  };

  const handleDeleteLegajoDoc = async (
    contrato: ContratoPublicoRecord,
    docItem: DocumentoLegajoContrato
  ) => {
    setDeletingLegajoDocId(docItem.id);
    setLegajoError(null);
    try {
      if (docItem.storagePath) {
        try {
          await deleteObject(storageRef(storage, docItem.storagePath));
        } catch (storageErr: any) {
          if (storageErr?.code !== 'storage/object-not-found') {
            console.warn('Aviso eliminando archivo en Storage:', storageErr);
          }
        }
      }
      const remaining = (contrato.documentosLegajo || []).filter((d) => d.id !== docItem.id);
      await updateDoc(doc(db, 'contratos_sector_publico', contrato.id), {
        documentosLegajo: remaining,
        updatedAt: serverTimestamp(),
      });
      setConfirmDeleteLegajoDocId(null);
      setFeedbackMsg(`Documento "${docItem.nombre}" eliminado del legajo.`);
      setTimeout(() => setFeedbackMsg(''), 3500);
    } catch (err) {
      console.error('Error eliminando documento del legajo:', err);
      setLegajoError('No se pudo eliminar el documento. Verificá tus permisos.');
    } finally {
      setDeletingLegajoDocId(null);
    }
  };

  const handleCopyUocChatText = async (msgId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedUocMsgId(msgId);
      setTimeout(() => {
        setCopiedUocMsgId((prev) => (prev === msgId ? null : prev));
      }, 2200);
    } catch {
      // Ignorar si clipboard no está disponible
    }
  };

  const handleClearUocChat = (contratoId: string) => {
    persistUocChatMessages(contratoId, []);
    setActiveLegajoDocByContrato((prev) => ({ ...prev, [contratoId]: null }));
    setConfirmClearUocChat(false);
    setUocChatError(null);
  };

  const getDiasHastaVencimientoCct = (isoDate: string): number | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((isoDate || '').trim());
    if (!m) return null;
    const target = new Date(
      parseInt(m[1], 10),
      parseInt(m[2], 10) - 1,
      parseInt(m[3], 10),
      0,
      0,
      0,
      0
    );
    if (isNaN(target.getTime())) return null;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  };

  const resolvePhoneProveedorByRucOrName = (rucStr: string, razonSocialStr?: string): string => {
    const cleanRuc = (rucStr || '').trim().toLowerCase();
    const cleanName = (razonSocialStr || '').trim().toLowerCase();
    const matched = (personas || []).find((p) => {
      const pDoc = String(p.nro_documento || p.documento_numero || '').trim().toLowerCase();
      const pName = String(
        p.nombre_o_razon_social || [p.nombre, p.apellido].filter(Boolean).join(' ')
      )
        .trim()
        .toLowerCase();
      if (
        cleanRuc &&
        pDoc &&
        (pDoc === cleanRuc || pDoc.replace(/\D/g, '') === cleanRuc.replace(/\D/g, ''))
      ) {
        return true;
      }
      if (
        cleanName &&
        pName &&
        (pName === cleanName || pName.includes(cleanName) || cleanName.includes(pName))
      ) {
        return true;
      }
      return false;
    });
    return String(matched?.telefono || '').trim();
  };

  const getSemaforoPrePagoForContrato = (c: ContratoPublicoRecord): SemaforoPrePagoContrato => {
    const localState = semaforoLocalByContrato[c.id];
    const saved = localState || c.semaforoPrePago;
    const ordenes = c.ordenesEjecucion || [];
    const ultimaOrdenConFactura = [...ordenes]
      .reverse()
      .find((o) => String(o.numeroFacturaOrden || '').trim().length > 0);

    const rucDefault =
      saved?.rucValidado !== undefined ? saved.rucValidado : String(c.rucProveedor || '').trim();
    const dncpStatusDefault =
      saved?.dncpStatus !== undefined ? saved.dncpStatus : dncpCardResults[c.id] || null;
    const facturaDefault =
      saved?.facturaNumero !== undefined
        ? saved.facturaNumero
        : ultimaOrdenConFactura?.numeroFacturaOrden || '';
    const ordenIdDefault =
      saved?.ordenIdVinculada !== undefined
        ? saved.ordenIdVinculada
        : ultimaOrdenConFactura?.id || '';

    return {
      rucValidado: rucDefault,
      dncpStatus: dncpStatusDefault,
      sifenVerificada: Boolean(saved?.sifenVerificada),
      facturaNumero: facturaDefault,
      ordenIdVinculada: ordenIdDefault,
      cctMarcado: Boolean(saved?.cctMarcado),
      cctVencimiento: String(saved?.cctVencimiento || ''),
      ipsRepseActaVerificada: Boolean(saved?.ipsRepseActaVerificada),
      updatedAtIso: saved?.updatedAtIso,
    };
  };

  const evaluateSemaforoPrePago = (semData: SemaforoPrePagoContrato) => {
    const diasCct = getDiasHastaVencimientoCct(semData.cctVencimiento);
    const cctVencido = diasCct !== null && diasCct < 0;
    const cctProximoVencer = diasCct !== null && diasCct >= 0 && diasCct < 7;

    const control1SinObservacion = Boolean(
      semData.dncpStatus && semData.dncpStatus.tipo === 'habilitado_rupe'
    );
    const control1ConObservacion = Boolean(
      semData.dncpStatus && semData.dncpStatus.tipo === 'no_rupe'
    );
    const control1Ok = control1SinObservacion || control1ConObservacion;
    const control2Ok = Boolean(semData.sifenVerificada && semData.facturaNumero.trim().length > 0);
    const control3Ok = Boolean(
      semData.cctMarcado && semData.cctVencimiento.trim().length > 0 && !cctVencido
    );
    const control4Ok = Boolean(semData.ipsRepseActaVerificada);

    const totalAprobados =
      (control1Ok ? 1 : 0) +
      (control2Ok ? 1 : 0) +
      (control3Ok ? 1 : 0) +
      (control4Ok ? 1 : 0);
    const expedienteListo = totalAprobados === 4;
    const expedienteListoConObservacion = expedienteListo && control1ConObservacion;
    const expedienteListoSinObservacion = expedienteListo && !control1ConObservacion;

    const faltantes: string[] = [];
    if (!control1SinObservacion) {
      if (semData.dncpStatus?.tipo === 'inhabilitado') {
        faltantes.push(
          `Regularizar situación en DNCP / RUPE (estado actual: ${semData.dncpStatus.estadoTexto})`
        );
      } else if (semData.dncpStatus?.tipo === 'no_rupe') {
        faltantes.push('Inscripción y habilitación vigente en el RUPE (DNCP)');
      } else {
        faltantes.push(
          'Validación de Estado DNCP / RUPE Habilitado (confirmar RUC habilitado en RUPE)'
        );
      }
    }
    if (!control2Ok) {
      if (semData.sifenVerificada && !semData.facturaNumero.trim()) {
        faltantes.push('Número de Factura Electrónica KuDE / SIFEN');
      } else {
        faltantes.push('Factura Electrónica KuDE / SIFEN verificada y N.º de factura');
      }
    }
    if (!control3Ok) {
      if (cctVencido) {
        faltantes.push(
          `Certificado de Cumplimiento Tributario (CCT) renovado (el presentado venció el ${formatFechaDisplay(
            semData.cctVencimiento
          )})`
        );
      } else {
        faltantes.push('Certificado de Cumplimiento Tributario (CCT) vigente con fecha de vencimiento');
      }
    }
    if (!control4Ok) {
      faltantes.push('Constancia IPS / REPSE vigente y Acta de Conformidad firmada');
    }

    return {
      diasCct,
      cctVencido,
      cctProximoVencer,
      control1Ok,
      control1SinObservacion,
      control1ConObservacion,
      control2Ok,
      control3Ok,
      control4Ok,
      totalAprobados,
      expedienteListo,
      expedienteListoSinObservacion,
      expedienteListoConObservacion,
      faltantes,
    };
  };

  const persistSemaforoPrePago = async (
    contratoId: string,
    nextData: SemaforoPrePagoContrato
  ) => {
    const cleanPayload: SemaforoPrePagoContrato = {
      rucValidado: String(nextData.rucValidado || '').trim(),
      dncpStatus: nextData.dncpStatus
        ? {
            tipo: nextData.dncpStatus.tipo,
            estadoTexto: nextData.dncpStatus.estadoTexto,
            rucConsultado: nextData.dncpStatus.rucConsultado,
            motivo: nextData.dncpStatus.motivo,
            ...(nextData.dncpStatus.resolucion ? { resolucion: nextData.dncpStatus.resolucion } : {}),
            ...(nextData.dncpStatus.vigencia ? { vigencia: nextData.dncpStatus.vigencia } : {}),
            ...(nextData.dncpStatus.razonSocial ? { razonSocial: nextData.dncpStatus.razonSocial } : {}),
          }
        : null,
      sifenVerificada: Boolean(nextData.sifenVerificada),
      facturaNumero: String(nextData.facturaNumero || ''),
      ordenIdVinculada: String(nextData.ordenIdVinculada || ''),
      cctMarcado: Boolean(nextData.cctMarcado),
      cctVencimiento: String(nextData.cctVencimiento || ''),
      ipsRepseActaVerificada: Boolean(nextData.ipsRepseActaVerificada),
      updatedAtIso: new Date().toISOString(),
    };

    setSemaforoLocalByContrato((prev) => ({
      ...prev,
      [contratoId]: cleanPayload,
    }));

    try {
      await updateDoc(doc(db, 'contratos_sector_publico', contratoId), {
        semaforoPrePago: cleanPayload,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.error('Error guardando Semáforo Pre-Pago UOC:', err);
    }
  };

  const handleValidarDncpSemaforo = async (c: ContratoPublicoRecord) => {
    const semActual = getSemaforoPrePagoForContrato(c);
    const rucRaw = String(semActual.rucValidado || c.rucProveedor || '').trim();
    if (!rucRaw || rucRaw.length < 3) {
      setSemaforoDncpFeedbackByContrato((prev) => ({
        ...prev,
        [c.id]: 'Ingresá un RUC válido para validar el proveedor en la DNCP.',
      }));
      return;
    }

    setSemaforoDncpLoadingId(c.id);
    setSemaforoDncpFeedbackByContrato((prev) => {
      const next = { ...prev };
      delete next[c.id];
      return next;
    });

    try {
      const result = await consultarProveedorDncp(rucRaw);
      setDncpCardResults((prev) => ({ ...prev, [c.id]: result }));
      await persistSemaforoPrePago(c.id, {
        ...semActual,
        rucValidado: rucRaw,
        dncpStatus: result,
      });
    } finally {
      setSemaforoDncpLoadingId(null);
    }
  };

  const handleReclamarFaltantesPrePago = async (
    c: ContratoPublicoRecord,
    semData: SemaforoPrePagoContrato,
    faltantes: string[]
  ) => {
    if (faltantes.length === 0) return;

    const rucStr = String(semData.rucValidado || c.rucProveedor || '').trim();
    const proveedorLabel = c.proveedor
      ? `${c.proveedor}${rucStr ? ` (RUC: ${rucStr})` : ''}`
      : semData.dncpStatus?.razonSocial || (rucStr ? `RUC ${rucStr}` : 'Proveedor');
    const defaultPhone =
      resolvePhoneProveedorByRucOrName(rucStr, c.proveedor || semData.dncpStatus?.razonSocial) ||
      resolveProveedorPhone(c.proveedor);

    const message = [
      `Estimado/a ${proveedorLabel}:`,
      `Desde la Unidad Operativa de Contrataciones (UOC) de *${institucionNombre}*, en relación al contrato *${c.numeroContrato}* (${c.rubro}), le informamos que para dar curso a su solicitud de pago necesitamos regularizar o remitir únicamente la siguiente documentación pendiente o vencida:`,
      '',
      ...faltantes.map((item) => `• ${item}`),
      '',
      semData.facturaNumero.trim() ? `Referencia Factura N.º: ${semData.facturaNumero.trim()}` : '',
      'Agradecemos remitir los respaldos actualizados a la brevedad para evitar demoras o rechazo del expediente de pago.',
    ]
      .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
      .join('\n');

    if (isWhatsAppEnabled && effectiveWorkspaceId) {
      const connected = await checkWhatsAppQrConnected();
      if (connected) {
        setWaSendModalData({
          documentTitle: `Reclamo Pre-Pago UOC · ${c.proveedor || c.numeroContrato}`,
          defaultMessage: message,
          defaultPhone,
        });
        return;
      }
    }

    setUocWaReclamoModal({
      message,
      phone: defaultPhone,
      copied: false,
    });
  };

  const buildSemaforoResumenParaChat = (contrato: ContratoPublicoRecord): string => {
    const semData = getSemaforoPrePagoForContrato(contrato);
    const semEval = evaluateSemaforoPrePago(semData);
    return `Estado Semáforo Pre-Pago: ${
      semEval.expedienteListoSinObservacion
        ? '4/4 COMPLETADO — LISTO PARA TESORERÍA'
        : semEval.expedienteListoConObservacion
          ? '4/4 VERIFICADOS (CON OBSERVACIÓN DNCP/RUPE)'
          : `INCOMPLETO (${semEval.totalAprobados}/4)`
    } | DNCP/RUPE: ${
      semEval.control1SinObservacion
        ? 'Aprobado'
        : semEval.control1ConObservacion
          ? `Verificado con observación (${semData.dncpStatus?.estadoTexto || 'No inscripto en RUPE - sin sanciones'})`
          : semData.dncpStatus?.estadoTexto || 'Pendiente'
    } | SIFEN Factura: ${
      semEval.control2Ok ? `Verificada (${semData.facturaNumero})` : 'Pendiente'
    } | CCT: ${
      semEval.control3Ok
        ? `Vigente hasta ${formatFechaDisplay(semData.cctVencimiento)}`
        : semEval.cctVencido
          ? `VENCIDO (${formatFechaDisplay(semData.cctVencimiento)})`
          : 'Pendiente'
    } | IPS/REPSE/Acta: ${semEval.control4Ok ? 'Verificado' : 'Pendiente'}`;
  };

  const compressImageBlobMax2Mb = async (
    blob: Blob,
    fileName: string
  ): Promise<{ data: string; mimeType: string; name: string }> => {
    const MAX_2MB = 2 * 1024 * 1024;
    const rawMime = (blob.type || '').toLowerCase();
    const isSupportedMime =
      rawMime === 'image/jpeg' || rawMime === 'image/png' || rawMime === 'image/webp';

    if (blob.size <= MAX_2MB && isSupportedMime) {
      const file = new File([blob], fileName, { type: rawMime });
      const dataUrl = await readFileAsDataUrlClient(file);
      const base64Data = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      if (base64Data) {
        return { data: base64Data, mimeType: rawMime, name: fileName };
      }
    }

    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('No se pudo procesar la imagen del legajo.'));
        el.src = objectUrl;
      });

      const attempts = [
        { maxSide: 1650, quality: 0.82 },
        { maxSide: 1300, quality: 0.72 },
        { maxSide: 980, quality: 0.64 },
      ];

      for (const attempt of attempts) {
        const scale = Math.min(1, attempt.maxSide / Math.max(img.width, img.height, 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('No se pudo comprimir la imagen en este navegador.');
        }
        ctx.drawImage(img, 0, 0, width, height);
        const jpegUrl = canvas.toDataURL('image/jpeg', attempt.quality);
        const base64Data = jpegUrl.includes(',') ? jpegUrl.split(',')[1] : jpegUrl;
        const estimatedBytes = Math.ceil((base64Data.length * 3) / 4);
        if (base64Data && estimatedBytes <= MAX_2MB) {
          return { data: base64Data, mimeType: 'image/jpeg', name: fileName };
        }
      }

      throw new Error('La imagen supera los 2 MB incluso tras comprimirla.');
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const fetchLegajoDocumentBlob = async (docItem: DocumentoLegajoContrato): Promise<Blob> => {
    if (docItem.storagePath) {
      try {
        return await getBlob(storageRef(storage, docItem.storagePath));
      } catch (storageErr) {
        console.warn('Aviso descargando vía Storage SDK, intentando URL directa:', storageErr);
      }
    }
    if (docItem.url) {
      const resp = await fetch(docItem.url);
      if (resp.ok) {
        return await resp.blob();
      }
    }
    throw new Error('No se pudo descargar el archivo del legajo para analizarlo.');
  };

  const handleAnalizarDocLegajo = async (
    contrato: ContratoPublicoRecord,
    docItem: DocumentoLegajoContrato
  ) => {
    if (sendingUocChat || analyzingLegajoDocId) return;

    setAnalyzingLegajoDocId(docItem.id);
    setUocChatError(null);
    setLegajoError(null);

    try {
      const lower = (docItem.nombre || '').toLowerCase();
      const mime = (docItem.mimeType || '').toLowerCase();
      const isImage = mime.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(lower);
      const isPdf = mime === 'application/pdf' || lower.endsWith('.pdf');
      const isDocx =
        mime.includes('wordprocessingml') || lower.endsWith('.docx');
      const isPlainText = mime.startsWith('text/') || /\.(txt|csv)$/i.test(lower);

      let extractedText = (docItem.textoResumen || '').trim();
      let attachment: { data: string; mimeType: string; name?: string } | undefined;
      let freshlyExtractedToPersist = '';

      if (isImage) {
        const blob = await fetchLegajoDocumentBlob(docItem);
        attachment = await compressImageBlobMax2Mb(blob, docItem.nombre);
      } else if (extractedText.length < 40) {
        try {
          const blob = await fetchLegajoDocumentBlob(docItem);
          if (isPdf) {
            const pdfFile = new File([blob], docItem.nombre, { type: 'application/pdf' });
            const parsedPdf = await extractContractPdfTextClient(pdfFile);
            if (parsedPdf.text && parsedPdf.text.trim().length >= 30) {
              extractedText = parsedPdf.text.trim();
              freshlyExtractedToPersist = extractedText.slice(0, 3500);
            } else if (blob.size <= 2 * 1024 * 1024) {
              const dataUrl = await readFileAsDataUrlClient(pdfFile);
              const base64Data = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
              if (base64Data) {
                attachment = {
                  data: base64Data,
                  mimeType: 'application/pdf',
                  name: docItem.nombre,
                };
              }
            }
          } else if (isDocx) {
            const mammothMod = await import('mammoth');
            const arrayBuffer = await blob.arrayBuffer();
            const docRes = await mammothMod.extractRawText({ arrayBuffer });
            if (docRes?.value && docRes.value.trim()) {
              extractedText = docRes.value.replace(/\s+/g, ' ').trim().slice(0, 12000);
              freshlyExtractedToPersist = extractedText.slice(0, 3500);
            }
          } else if (isPlainText) {
            const txt = await blob.text();
            if (txt.trim()) {
              extractedText = txt.trim().slice(0, 12000);
              freshlyExtractedToPersist = extractedText.slice(0, 3500);
            }
          }
        } catch (extractErr) {
          console.warn('Aviso extrayendo contenido del documento del legajo:', extractErr);
        }
      }

      const activeContextBase: ActiveLegajoChatContext = {
        docId: docItem.id,
        nombre: docItem.nombre,
        categoria: docItem.categoria,
        fechaSubida: docItem.fechaSubida,
        nota: docItem.nota,
        extractedText: extractedText ? extractedText.slice(0, 14000) : undefined,
        attachment,
      };

      setActiveLegajoDocByContrato((prev) => ({
        ...prev,
        [contrato.id]: activeContextBase,
      }));

      // Registrar mensaje del usuario en el Asistente IA UOC (columna derecha)
      const userMsg: UocChatMessage = {
        id: `uoc_u_${Date.now()}`,
        role: 'user',
        content: `✨ Analizar documento del legajo: [${docItem.categoria}] ${docItem.nombre}`,
        createdAtIso: new Date().toISOString(),
      };
      const prevMessages = uocChatByContrato[contrato.id] || [];
      const nextWithUser = [...prevMessages, userMsg];
      persistUocChatMessages(contrato.id, nextWithUser);
      setSendingUocChat(true);

      const payloadResumen = buildContractAiDraftPayload(contrato);
      const semaforoResumen = buildSemaforoResumenParaChat(contrato);

      const docTextBlock = extractedText
        ? `CONTENIDO EXTRAÍDO DEL DOCUMENTO "${docItem.nombre}":\n"""\n${extractedText.slice(0, 14000)}\n"""`
        : attachment
          ? `ARCHIVO ADJUNTO VISUALMENTE PARA LECTURA DIRECTA: "${docItem.nombre}" (${docItem.categoria}). Analizá minuciosamente todos los datos visibles en el archivo adjunto.`
          : `METADATOS DEL DOCUMENTO (sin texto extraíble en cliente): Nombre "${docItem.nombre}", Categoría "${docItem.categoria}", Nota "${docItem.nota || 'Sin nota'}". Indicá las verificaciones técnicas UOC clave que corresponden a este tipo de documento frente al contrato.`;

      const promptAnalisis = `Actúa como O.L.G.A., Asistente Técnico Senior de Unidad Operativa de Contrataciones (UOC) del Sector Público de Paraguay, experto en Ley N.º 7021/2022 y Decreto N.º 2264/2024.
Responde en texto plano limpio (sin etiquetas HTML ni formato LaTeX) con estructura ejecutiva clara.
Regla estricta: cruzá los datos reales del documento con los datos del contrato provistos abajo; si un dato falta o no coincide, señálalo explícitamente sin inventar cifras ni fechas.

DATOS DEL CONTRATO SELECCIONADO:
${payloadResumen.summaryText}

CONTROL SEMÁFORO PRE-PAGO (TESORERÍA):
${semaforoResumen}

DOCUMENTO DEL LEGAJO A ANALIZAR:
- Archivo: ${docItem.nombre}
- Categoría: ${docItem.categoria}
- Fecha de carga: ${docItem.fechaSubida ? formatFechaDisplay(docItem.fechaSubida) : 'Sin fecha'}
${docItem.nota ? `- Nota registrada: ${docItem.nota}` : ''}

${docTextBlock}

TAREA SOLICITADA:
Realizá un Análisis Técnico UOC completo de este documento cruzado con el contrato, organizando tu respuesta en:
1. SÍNTESIS DEL DOCUMENTO (tipo de respaldo, fechas, números de comprobante/resolución/CDP, montos y RUC detectados).
2. CRUCE CON EL CONTRATO Y SALDO (verificación de coherencia en RUC del proveedor, N.º de contrato/ID PAC, vigencia contractual, monto frente al saldo disponible y tope del 20%).
3. OBSERVACIONES, RIESGOS O FALTANTES (posibles causales de rechazo en Tesorería, vencimientos, incongruencias o respaldos complementarios faltantes).
4. ACCIÓN RECOMENDADA PARA LA UOC (próximo paso sugerido: Memo a Finanzas/CDP, Pase a Jurídica, Adenda 20%, Acta de Recepción o reclamo al proveedor).`;

      const rawReply = await redactarEscritoConIA(
        promptAnalisis,
        undefined,
        attachment ? [attachment] : undefined
      );
      const cleanReply = limpiarLatexJuridico(rawReply || '').trim();
      if (!cleanReply) {
        throw new Error('El asistente no devolvió un análisis para este documento. Intentá nuevamente.');
      }

      const aiMsg: UocChatMessage = {
        id: `uoc_a_${Date.now()}`,
        role: 'assistant',
        content: cleanReply,
        createdAtIso: new Date().toISOString(),
      };
      persistUocChatMessages(contrato.id, [...nextWithUser, aiMsg]);

      setActiveLegajoDocByContrato((prev) => ({
        ...prev,
        [contrato.id]: {
          ...activeContextBase,
          analysisSummary: cleanReply.slice(0, 3200),
        },
      }));

      // Si extrajimos texto de un PDF/DOCX que aún no tenía textoResumen en Firestore, cachearlo silenciosamente
      if (freshlyExtractedToPersist) {
        const existingDocs = Array.isArray(contrato.documentosLegajo)
          ? contrato.documentosLegajo
          : [];
        const updatedDocs = existingDocs.map((d) =>
          d.id === docItem.id ? { ...d, textoResumen: freshlyExtractedToPersist } : d
        );
        updateDoc(doc(db, 'contratos_sector_publico', contrato.id), {
          documentosLegajo: updatedDocs,
          updatedAt: serverTimestamp(),
        }).catch(() => {
          // Ignorar fallo silencioso al cachear resumen
        });
      }
    } catch (err: any) {
      console.warn('Aviso analizando documento del legajo con IA:', err);
      setUocChatError(
        err?.message || 'No se pudo analizar el documento con IA. Verificá tu conexión e intentá nuevamente.'
      );
    } finally {
      setAnalyzingLegajoDocId(null);
      setSendingUocChat(false);
    }
  };

  const inferBorradorMetaParaLegajo = (
    rawContent: string,
    contrato: ContratoPublicoRecord
  ): { title: string; categoria: CategoriaLegajoContrato } => {
    const cleanLines = rawContent
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.replace(/^[#*\-\s•]+/, '').replace(/\*\*/g, '').trim())
      .filter((l) => l.length >= 4);

    const sampleUpper = rawContent.slice(0, 600).toUpperCase();
    const isMemoOrSolicitud =
      /\b(MEMORANDO|MEMORANDUM|MEMO\b|NOTA\s+UOC|SOLICITUD|PASE\s+A\s+ASESOR|REMISI[ÓO]N|CDP)\b/.test(
        sampleUpper
      );

    let title = '';
    const skipPrefixRe = /^(claro|aqu[ií]|a continuaci[óo]n|perfecto|te presento|adjunto|con gusto)/i;
    for (const line of cleanLines.slice(0, 6)) {
      if (skipPrefixRe.test(line)) continue;
      if (line.length >= 6 && line.length <= 85) {
        title = line.replace(/[:.;]+$/, '').trim();
        break;
      }
    }

    if (!title) {
      if (/ADENDA|CONVENIO\s+MODIFICATORIO/.test(sampleUpper)) {
        title = `Proyecto Adenda 20% - ${contrato.numeroContrato}`;
      } else if (/ACTA\s+DE\s+RECEPCI[ÓO]N/.test(sampleUpper)) {
        title = `Acta de Recepción - ${contrato.numeroContrato}`;
      } else if (/ASESOR[IÍ]A\s+JUR[IÍ]DICA|DICTAMEN/.test(sampleUpper)) {
        title = `Pase a Asesoría Jurídica - ${contrato.numeroContrato}`;
      } else if (/CDP|DISPONIBILIDAD\s+PRESUPUESTARIA|FINANZAS/.test(sampleUpper)) {
        title = `Memo a Finanzas CDP - ${contrato.numeroContrato}`;
      } else if (/AN[ÁA]LISIS\s+T[ÉE]CNICO|S[IÍ]NTESIS\s+DEL\s+DOCUMENTO/.test(sampleUpper)) {
        title = `Análisis Técnico UOC - ${contrato.numeroContrato}`;
      } else {
        title = `Borrador UOC - ${contrato.numeroContrato}`;
      }
    }

    return {
      title: title.slice(0, 72),
      categoria: isMemoOrSolicitud ? 'Memo / Solicitud' : 'Borrador IA',
    };
  };

  const buildBorradorIaPdfBlob = (
    title: string,
    rawContent: string,
    contrato: ContratoPublicoRecord,
    todayIso: string
  ): Blob => {
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = pdf.internal.pageSize.getWidth(); // 210mm
    const pageHeight = pdf.internal.pageSize.getHeight(); // 297mm
    const marginX = 18;
    const contentW = pageWidth - marginX * 2;
    const topMargin = 16;
    const maxContentY = pageHeight - 20;

    let cursorY = topMargin;

    // Membrete institucional
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      'REPÚBLICA DEL PARAGUAY • GESTIÓN DE CONTRATACIONES PÚBLICAS (LEY N.º 7021/2022)',
      marginX,
      cursorY
    );
    cursorY += 4.5;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11.5);
    pdf.setTextColor(15, 23, 42);
    const instLines = pdf.splitTextToSize(
      perfilInstitucionalInforme.institucion.toUpperCase(),
      contentW
    );
    pdf.text(instLines, marginX, cursorY);
    cursorY += Math.max(1, instLines.length) * 4.8;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(51, 65, 85);
    pdf.text(perfilInstitucionalInforme.dependencia, marginX, cursorY);
    cursorY += 3.8;

    const subInfo = [
      perfilInstitucionalInforme.ruc ? `RUC: ${perfilInstitucionalInforme.ruc}` : '',
      perfilInstitucionalInforme.direccion,
      perfilInstitucionalInforme.telefono ? `Tel.: ${perfilInstitucionalInforme.telefono}` : '',
      perfilInstitucionalInforme.ciudad,
    ]
      .filter(Boolean)
      .join('  •  ');
    if (subInfo) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.5);
      pdf.setTextColor(100, 116, 139);
      const subLines = pdf.splitTextToSize(subInfo, contentW);
      pdf.text(subLines, marginX, cursorY);
      cursorY += Math.max(1, subLines.length) * 3.5;
    }

    cursorY += 1.5;
    pdf.setDrawColor(15, 23, 42);
    pdf.setLineWidth(0.5);
    pdf.line(marginX, cursorY, pageWidth - marginX, cursorY);
    cursorY += 5;

    // Referencia contractual
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.2);
    pdf.setTextColor(71, 85, 105);
    const refLine = `Contrato: ${contrato.numeroContrato}  •  Proveedor: ${contrato.proveedor}${
      contrato.rucProveedor ? ` (RUC: ${contrato.rucProveedor})` : ''
    }  •  Fecha: ${formatFechaDisplay(todayIso)}`;
    const refWrapped = pdf.splitTextToSize(refLine, contentW);
    pdf.text(refWrapped, marginX, cursorY);
    cursorY += Math.max(1, refWrapped.length) * 4 + 3;

    // Título del borrador
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.setTextColor(15, 23, 42);
    const titleWrapped = pdf.splitTextToSize(title.toUpperCase(), contentW);
    pdf.text(titleWrapped, marginX, cursorY);
    cursorY += Math.max(1, titleWrapped.length) * 5 + 3;

    // Cuerpo del texto limpio (sin Markdown residual)
    const cleanBody = rawContent
      .replace(/\r\n/g, '\n')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/^#{1,4}\s+/gm, '')
      .trim();

    const paragraphs = cleanBody.split('\n');
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(10);
    pdf.setTextColor(30, 41, 59);

    for (const para of paragraphs) {
      const trimmed = para.trim();
      if (!trimmed) {
        cursorY += 3;
        if (cursorY > maxContentY) {
          pdf.addPage();
          cursorY = topMargin;
        }
        continue;
      }

      const isSectionHeading =
        /^(?:\d+\.\s+)?[A-ZÁÉÍÓÚÑ0-9\s/().-]{5,80}:?$/.test(trimmed) && trimmed.length <= 80;
      if (isSectionHeading) {
        pdf.setFont('helvetica', 'bold');
      } else {
        pdf.setFont('helvetica', 'normal');
      }

      const wrappedLines = pdf.splitTextToSize(trimmed, contentW);
      for (const line of wrappedLines) {
        if (cursorY > maxContentY) {
          pdf.addPage();
          cursorY = topMargin;
        }
        pdf.text(line, marginX, cursorY);
        cursorY += 4.7;
      }
      cursorY += 1.2;
    }

    // Pie de página en todas las hojas
    const totalPages = pdf.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      pdf.setPage(i);
      pdf.setDrawColor(203, 213, 225);
      pdf.setLineWidth(0.25);
      pdf.line(marginX, pageHeight - 14, pageWidth - marginX, pageHeight - 14);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.5);
      pdf.setTextColor(100, 116, 139);
      pdf.text(
        `Asistente IA UOC • ${perfilInstitucionalInforme.institucion}`,
        marginX,
        pageHeight - 9.5
      );
      pdf.text(`Página ${i} de ${totalPages}`, pageWidth - marginX, pageHeight - 9.5, {
        align: 'right',
      });
    }

    return pdf.output('blob');
  };

  const handleGuardarBorradorIAEnLegajo = async (
    contrato: ContratoPublicoRecord,
    msg: UocChatMessage
  ) => {
    if (savingUocMsgId) return;
    const uidActual = auth?.currentUser?.uid || currentUser?.uid || '';
    if (!uidActual) {
      setUocChatError('Sesión no activa. Recargá la página e intentá nuevamente.');
      return;
    }

    setSavingUocMsgId(msg.id);
    setUocChatError(null);
    try {
      const todayIso = new Date().toISOString().slice(0, 10);
      const { title, categoria } = inferBorradorMetaParaLegajo(msg.content, contrato);
      const pdfBlob = buildBorradorIaPdfBlob(title, msg.content, contrato, todayIso);

      const wsSegment = sanitizeStorageFileName(effectiveWorkspaceId || uidActual);
      const nowMs = Date.now();
      const baseSafe = sanitizeStorageFileName(`${title}_${todayIso}`);
      const storageFileName = `${baseSafe}.pdf`;
      const pathStorage = `uoc_legajos/${wsSegment}/${contrato.id}/${nowMs}_${storageFileName}`;
      const fileRef = storageRef(storage, pathStorage);

      await uploadBytes(fileRef, pdfBlob, { contentType: 'application/pdf' });
      const downloadUrl = await getDownloadURL(fileRef);

      const displayName = `${title} (${formatFechaDisplay(todayIso)}).pdf`;
      const newDocItem: DocumentoLegajoContrato = {
        id: `leg_ia_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
        contratoId: contrato.id,
        nombre: displayName,
        categoria,
        nota: `Generado con Asistente IA UOC el ${formatFechaDisplay(todayIso)}`,
        url: downloadUrl,
        storagePath: pathStorage,
        mimeType: 'application/pdf',
        sizeBytes: pdfBlob.size || 0,
        fechaSubida: todayIso,
        createdAtMs: nowMs,
        textoResumen: msg.content.replace(/\s+/g, ' ').trim().slice(0, 3500),
      };

      const existingDocs = Array.isArray(contrato.documentosLegajo)
        ? contrato.documentosLegajo
        : [];
      const updatedDocs = [newDocItem, ...existingDocs];

      await updateDoc(doc(db, 'contratos_sector_publico', contrato.id), {
        documentosLegajo: updatedDocs,
        updatedAt: serverTimestamp(),
      });

      setSavedUocMsgIds((prev) => ({ ...prev, [msg.id]: true }));
      setFeedbackMsg(`Borrador "${title}" guardado como PDF en el Legajo del contrato.`);
      setTimeout(() => setFeedbackMsg(''), 3800);
    } catch (err: any) {
      console.error('Error guardando borrador IA en legajo UOC:', err);
      setUocChatError(
        err?.message || 'No se pudo guardar el borrador PDF en el legajo. Intentá nuevamente.'
      );
    } finally {
      setSavingUocMsgId(null);
    }
  };

  const handleAbrirBorradorIAEnEditor = (
    contrato: ContratoPublicoRecord,
    msg: UocChatMessage
  ) => {
    if (!onNavigateEscritos) return;
    const { title } = inferBorradorMetaParaLegajo(msg.content, contrato);
    const basePayload = buildContractAiDraftPayload(contrato);
    onNavigateEscritos({
      ...basePayload,
      initialDraftContent: msg.content,
      initialDraftTitle: title,
    });
  };

  const handleSendUocChat = async (
    contrato: ContratoPublicoRecord,
    overridePrompt?: string
  ) => {
    const cleanPrompt = (overridePrompt !== undefined ? overridePrompt : uocChatInput).trim();
    if (!cleanPrompt || sendingUocChat) return;

    const nowIso = new Date().toISOString();
    const userMsg: UocChatMessage = {
      id: `uoc_u_${Date.now()}`,
      role: 'user',
      content: cleanPrompt,
      createdAtIso: nowIso,
    };

    const prevMessages = uocChatByContrato[contrato.id] || [];
    const nextWithUser = [...prevMessages, userMsg];
    persistUocChatMessages(contrato.id, nextWithUser);
    if (overridePrompt === undefined) {
      setUocChatInput('');
    }
    setUocChatError(null);
    setSendingUocChat(true);

    try {
      const payloadResumen = buildContractAiDraftPayload(contrato);
      const docs = contrato.documentosLegajo || [];
      const semaforoResumen = buildSemaforoResumenParaChat(contrato);
      const activeDoc = activeLegajoDocByContrato[contrato.id] || null;

      const legajoTexto =
        docs.length > 0
          ? docs
              .map((d, idx) => {
                const header = `  ${idx + 1}. [${d.categoria}] ${d.nombre} (${
                  d.fechaSubida ? formatFechaDisplay(d.fechaSubida) : 'Sin fecha'
                })${d.nota ? ` — Nota: ${d.nota}` : ''}`;
                if (d.textoResumen && d.textoResumen.trim()) {
                  return `${header}\n     Extracto del contenido: ${d.textoResumen.slice(0, 1200)}`;
                }
                return header;
              })
              .join('\n')
          : '  - Aún no se cargaron archivos en la Carpeta Digital / Legajo de este contrato.';

      const activeDocSection = activeDoc
        ? `\n\nDOCUMENTO ACTIVO EN CONTEXTO (SELECCIONADO DEL LEGAJO PARA ESTA CONVERSACIÓN):
- Archivo: ${activeDoc.nombre}
- Categoría: ${activeDoc.categoria}${
            activeDoc.fechaSubida ? `\n- Fecha de carga: ${formatFechaDisplay(activeDoc.fechaSubida)}` : ''
          }${activeDoc.nota ? `\n- Nota: ${activeDoc.nota}` : ''}${
            activeDoc.extractedText
              ? `\n- Texto completo / extracto del documento:\n"""\n${activeDoc.extractedText.slice(0, 10000)}\n"""`
              : ''
          }${
            activeDoc.analysisSummary
              ? `\n- Análisis técnico UOC previo del documento:\n"""\n${activeDoc.analysisSummary.slice(0, 2800)}\n"""`
              : ''
          }
IMPORTANTE: Basá tu respuesta o borrador tanto en los datos del contrato como en los datos y observaciones de este DOCUMENTO ACTIVO EN CONTEXTO.`
        : '';

      const recentHistoryText = prevMessages
        .slice(-6)
        .map((m) => `${m.role === 'user' ? 'Usuario UOC' : 'Asistente UOC'}: ${m.content.slice(0, 1200)}`)
        .join('\n\n');

      const promptCompleto = `Actúa como O.L.G.A., Asistente Técnico Senior de Unidad Operativa de Contrataciones (UOC) del Sector Público de Paraguay, experto en Ley N.º 7021/2022 y Decreto N.º 2264/2024.
Responde con precisión administrativa, terminología paraguaya y texto plano limpio (sin etiquetas HTML ni formato LaTeX).
Regla estricta: utiliza únicamente los datos del contrato, semáforo pre-pago y legajo provistos abajo; si falta un dato, indicalo entre [CORCHETES] sin inventar cifras ni fechas.

DATOS DEL CONTRATO SELECCIONADO:
${payloadResumen.summaryText}

CONTROL SEMÁFORO PRE-PAGO (TESORERÍA):
${semaforoResumen}

DOCUMENTOS CARGADOS EN EL LEGAJO DIGITAL (${docs.length}):
${legajoTexto}${activeDocSection}${
        recentHistoryText ? `\n\nHISTORIAL RECIENTE DE ESTA CONSULTA:\n${recentHistoryText}` : ''
      }

CONSULTA / REQUERIMIENTO DEL USUARIO UOC:
${cleanPrompt}`;

      const attachmentsForFollowUp =
        activeDoc?.attachment && !activeDoc.extractedText && !activeDoc.analysisSummary
          ? [activeDoc.attachment]
          : undefined;

      const rawReply = await redactarEscritoConIA(
        promptCompleto,
        undefined,
        attachmentsForFollowUp
      );
      const cleanReply = limpiarLatexJuridico(rawReply || '').trim();
      if (!cleanReply) {
        throw new Error('El asistente no devolvió una respuesta. Intentá nuevamente.');
      }

      const aiMsg: UocChatMessage = {
        id: `uoc_a_${Date.now()}`,
        role: 'assistant',
        content: cleanReply,
        createdAtIso: new Date().toISOString(),
      };
      persistUocChatMessages(contrato.id, [...nextWithUser, aiMsg]);
    } catch (err: any) {
      console.warn('Aviso en Asistente IA UOC:', err);
      setUocChatError(
        err?.message || 'No se pudo obtener respuesta del Asistente IA UOC. Intentá nuevamente.'
      );
    } finally {
      setSendingUocChat(false);
    }
  };

  const buildContractAiDraftPayload = (c: ContratoPublicoRecord): UocContractAiDraftPayload => {
    const ordenes = c.ordenesEjecucion || [];
    const montoAdj = Number(c.montoAdjudicado) || 0;
    const montoEjec = ordenes.reduce((acc, o) => acc + (Number(o.monto) || 0), 0);
    const pctEjec = montoAdj > 0 ? (montoEjec / montoAdj) * 100 : 0;
    const saldoDisp = Math.max(0, montoAdj - montoEjec);
    const tope20 = Math.round(montoAdj * 0.2);

    const ordenesTexto =
      ordenes.length > 0
        ? ordenes
            .map(
              (o, i) =>
                `  ${i + 1}. ${formatFechaDisplay(o.fecha)} | Factura/Orden: ${o.numeroFacturaOrden || '—'} | ${o.concepto || 'Sin concepto'} | ${formatGs(Number(o.monto) || 0)}`
            )
            .join('\n')
        : '  - Sin órdenes ni facturas cargadas hasta la fecha.';

    const summaryText = [
      `Institución / Entidad Contratante: ${institucionNombre}`,
      `Proveedor Adjudicado: ${c.proveedor}${c.rucProveedor ? ` (RUC: ${c.rucProveedor})` : ''}`,
      `N.º de Contrato / ID DNCP: ${c.numeroContrato}`,
      `ID PAC / Llamado: ${c.codigoPac || 'No especificado'}`,
      `Rubro / Objeto: ${c.rubro}`,
      `Modalidad / Tipo de Llamado: ${[c.modalidad, c.tipoLlamado].filter(Boolean).join(' — ')}`,
      `Objeto del Gasto: ${c.objetoGasto || 'No especificado'}`,
      `Tipo de Monto Contractual: ${c.tipoMonto || 'No especificado'}`,
      `Administrador del Contrato: ${c.administradorContrato || 'No especificado'}`,
      `Vigencia: Inicio ${formatFechaDisplay(c.fechaInicio)} · Vencimiento ${formatFechaDisplay(c.fechaVencimiento)}`,
      `Vencimiento Garantía de Fiel Cumplimiento: ${c.fechaVencimientoGarantia ? formatFechaDisplay(c.fechaVencimientoGarantia) : 'No definida'}`,
      `Monto Total Adjudicado: ${formatGs(montoAdj)}`,
      `Monto Ejecutado Acumulado: ${formatGs(montoEjec)} (${pctEjec.toFixed(1)}%)`,
      `Saldo Disponible del Contrato: ${formatGs(saldoDisp)}`,
      `Tope Máximo de Ampliación / Adenda 20% (Ley N.º 7021/2022): ${formatGs(tope20)} (Total máximo con adenda: ${formatGs(montoAdj + tope20)})`,
      c.observaciones ? `Observaciones / Adendas Previas: ${c.observaciones}` : '',
      `Órdenes de Compra / Facturas Ejecutadas (${ordenes.length}):\n${ordenesTexto}`,
    ]
      .filter(Boolean)
      .join('\n');

    return {
      contratoId: c.id,
      proveedor: c.proveedor,
      rucProveedor: c.rucProveedor || '',
      numeroContrato: c.numeroContrato,
      codigoPac: c.codigoPac || '',
      summaryText,
    };
  };

  const handleRedactarConIAContrato = (contratoTarget?: ContratoPublicoRecord | null) => {
    if (!onNavigateEscritos) return;
    const target = contratoTarget || selectedContrato || contratos[0] || null;
    if (!target) {
      onNavigateEscritos(undefined);
      return;
    }
    onNavigateEscritos(buildContractAiDraftPayload(target));
  };

  const contratosInforme = useMemo(() => {
    if (informeModo === 'activos') {
      return contratos.filter((c) => {
        const sem = calcularSemaforo(c.fechaVencimiento);
        return sem.diasRestantes === null || sem.diasRestantes >= 0;
      });
    }
    const ym = (informeMesAnio || '').trim();
    if (!ym) return contratos;
    return contratos.filter((c) => {
      const iniYm = (c.fechaInicio || '').slice(0, 7);
      const venYm = (c.fechaVencimiento || '').slice(0, 7);
      const afterStart = !iniYm || iniYm <= ym;
      const beforeEnd = !venYm || venYm >= ym;
      return afterStart && beforeEnd;
    });
  }, [contratos, informeModo, informeMesAnio]);

  const totalMontoInforme = useMemo(
    () => contratosInforme.reduce((acc, c) => acc + (Number(c.montoAdjudicado) || 0), 0),
    [contratosInforme]
  );

  const usuarioEmisorInforme = useMemo(
    () =>
      resolveUocUsuarioEmisor(currentUser, userData, workspaceData, {
        nombre: perfilInstitucionalInforme.responsable,
      }),
    [currentUser, userData, workspaceData, perfilInstitucionalInforme.responsable]
  );

  const periodoInformeLabel = useMemo(
    () =>
      informeModo === 'activos'
        ? 'Todos los contratos activos'
        : formatMesAnioLabel(informeMesAnio),
    [informeModo, informeMesAnio]
  );

  useEffect(() => {
    if (!mostrarInformeMensual) {
      setInformeAuditMeta(null);
      return;
    }
    let cancelled = false;
    const resumen = [
      periodoInformeLabel,
      `Contratos:${contratosInforme.length}`,
      `TotalGs:${totalMontoInforme}`,
      ...contratosInforme
        .slice(0, 40)
        .map((c) => `${c.numeroContrato}|${c.proveedor}|${c.montoAdjudicado}`),
    ].join(';');

    void buildUocAuditMetadata({
      institucion: perfilInstitucionalInforme.institucion,
      usuarioEmisor: usuarioEmisorInforme,
      documentoTitulo: `Informe Mensual de Contratos (${periodoInformeLabel})`,
      contenidoResumen: resumen,
    }).then((meta) => {
      if (!cancelled) {
        setInformeAuditMeta(meta);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    mostrarInformeMensual,
    periodoInformeLabel,
    contratosInforme,
    totalMontoInforme,
    perfilInstitucionalInforme.institucion,
    usuarioEmisorInforme,
  ]);

  const handleImprimirInformeMensual = async () => {
    const resumen = [
      periodoInformeLabel,
      `Contratos:${contratosInforme.length}`,
      `TotalGs:${totalMontoInforme}`,
      ...contratosInforme
        .slice(0, 40)
        .map((c) => `${c.numeroContrato}|${c.proveedor}|${c.montoAdjudicado}`),
    ].join(';');

    const freshMeta = await buildUocAuditMetadata({
      institucion: perfilInstitucionalInforme.institucion,
      usuarioEmisor: usuarioEmisorInforme,
      documentoTitulo: `Informe Mensual de Contratos (${periodoInformeLabel})`,
      contenidoResumen: resumen,
    });
    setInformeAuditMeta(freshMeta);
    await new Promise((resolve) => setTimeout(resolve, 90));
    window.print();
  };

  const handleDescargarInformeMensualPdf = async () => {
    if (isExportingInformePdf) return;
    setIsExportingInformePdf(true);
    try {
      const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const pageWidth = pdf.internal.pageSize.getWidth(); // 297
      const pageHeight = pdf.internal.pageSize.getHeight(); // 210
      const marginX = 14;
      const contentW = pageWidth - marginX * 2; // 269mm
      const topSafeY = 16; // Espacio libre para encabezado institucional + Foja XX de YY
      const maxContentY = pageHeight - 25; // Espacio libre para pie Contraloría / QR

      let cursorY = topSafeY;

      // Encabezado Institucional (Foja 01)
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.5);
      pdf.setTextColor(100, 116, 139);
      pdf.text(
        'REPÚBLICA DEL PARAGUAY • GESTIÓN DE CONTRATACIONES PÚBLICAS (LEY N.º 7021/2022)',
        marginX,
        cursorY
      );
      cursorY += 4.5;

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(11.5);
      pdf.setTextColor(15, 23, 42);
      const instLines = pdf.splitTextToSize(
        perfilInstitucionalInforme.institucion.toUpperCase(),
        185
      );
      pdf.text(instLines, marginX, cursorY);

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(9.5);
      pdf.text('INFORME MENSUAL DE CONTRATOS', pageWidth - marginX, cursorY, { align: 'right' });

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(51, 65, 85);
      pdf.text(`Período: ${periodoInformeLabel}`, pageWidth - marginX, cursorY + 4.3, {
        align: 'right',
      });
      pdf.setFontSize(7.2);
      pdf.setTextColor(100, 116, 139);
      pdf.text(
        `Emisión: ${formatFechaDisplay(new Date().toISOString().slice(0, 10))} • ${perfilInstitucionalInforme.ciudad}`,
        pageWidth - marginX,
        cursorY + 8.2,
        { align: 'right' }
      );

      cursorY += Math.max(1, instLines.length) * 4.6;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.5);
      pdf.setTextColor(51, 65, 85);
      pdf.text(perfilInstitucionalInforme.dependencia, marginX, cursorY);
      cursorY += 4;

      const subInfo = [
        perfilInstitucionalInforme.ruc ? `RUC: ${perfilInstitucionalInforme.ruc}` : '',
        perfilInstitucionalInforme.direccion,
        perfilInstitucionalInforme.telefono ? `Tel.: ${perfilInstitucionalInforme.telefono}` : '',
      ]
        .filter(Boolean)
        .join('  •  ');
      if (subInfo) {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(7.2);
        pdf.setTextColor(100, 116, 139);
        pdf.text(subInfo, marginX, cursorY);
        cursorY += 4;
      }

      cursorY = Math.max(cursorY + 1, topSafeY + 16);
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.6);
      pdf.line(marginX, cursorY, pageWidth - marginX, cursorY);
      cursorY += 4.5;

      // Columnas (suma = 269mm)
      const cols = [
        { key: 'pac', label: 'ID PAC', w: 25, align: 'left' as const },
        { key: 'rubro', label: 'Denominación / Rubro', w: 48, align: 'left' as const },
        { key: 'contrato', label: 'N.º Contrato', w: 32, align: 'left' as const },
        { key: 'monto', label: 'Monto (Gs.)', w: 32, align: 'right' as const },
        { key: 'proveedor', label: 'Proveedor', w: 52, align: 'left' as const },
        { key: 'obj', label: 'Obj. Gasto', w: 22, align: 'left' as const },
        { key: 'mod', label: 'Modalidad', w: 34, align: 'left' as const },
        { key: 'venc', label: 'Vencimiento', w: 24, align: 'center' as const },
      ];

      const drawTableHeader = () => {
        const hdrH = 7.5;
        pdf.setFillColor(241, 245, 249);
        pdf.setDrawColor(203, 213, 225);
        pdf.setLineWidth(0.25);
        pdf.rect(marginX, cursorY, contentW, hdrH, 'FD');

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(7.4);
        pdf.setTextColor(30, 41, 59);

        let x = marginX;
        for (const col of cols) {
          if (x > marginX) {
            pdf.line(x, cursorY, x, cursorY + hdrH);
          }
          const tx =
            col.align === 'right'
              ? x + col.w - 2
              : col.align === 'center'
                ? x + col.w / 2
                : x + 2;
          pdf.text(col.label, tx, cursorY + 5, {
            align: col.align === 'left' ? undefined : col.align,
          });
          x += col.w;
        }
        cursorY += hdrH;
      };

      drawTableHeader();

      if (contratosInforme.length === 0) {
        const emptyH = 12;
        pdf.setDrawColor(203, 213, 225);
        pdf.rect(marginX, cursorY, contentW, emptyH, 'D');
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.setTextColor(100, 116, 139);
        pdf.text(
          'No existen contratos registrados para el criterio seleccionado.',
          marginX + contentW / 2,
          cursorY + 7.5,
          { align: 'center' }
        );
        cursorY += emptyH;
      } else {
        for (const c of contratosInforme) {
          pdf.setFont('helvetica', 'normal');
          pdf.setFontSize(7.2);

          const cellLines: string[][] = [
            pdf.splitTextToSize(c.codigoPac || '—', cols[0].w - 3.5),
            pdf.splitTextToSize(
              c.tipoMonto ? `${c.rubro}\n(Monto ${c.tipoMonto})` : c.rubro || '—',
              cols[1].w - 3.5
            ),
            pdf.splitTextToSize(c.numeroContrato || '—', cols[2].w - 3.5),
            [formatGs(c.montoAdjudicado)],
            pdf.splitTextToSize(c.proveedor || '—', cols[4].w - 3.5),
            pdf.splitTextToSize(c.objetoGasto || '—', cols[5].w - 3.5),
            pdf.splitTextToSize(c.modalidad || c.tipoLlamado || '—', cols[6].w - 3.5),
            [formatFechaDisplay(c.fechaVencimiento)],
          ];

          const maxLines = Math.max(1, ...cellLines.map((l) => l.length));
          const rowH = Math.max(7.2, maxLines * 3.6 + 3.2);

          if (cursorY + rowH > maxContentY) {
            pdf.addPage();
            cursorY = topSafeY;
            drawTableHeader();
          }

          pdf.setDrawColor(203, 213, 225);
          pdf.setLineWidth(0.2);
          pdf.rect(marginX, cursorY, contentW, rowH, 'D');

          let x = marginX;
          cellLines.forEach((lines, idx) => {
            const col = cols[idx];
            if (x > marginX) {
              pdf.line(x, cursorY, x, cursorY + rowH);
            }
            pdf.setFont('helvetica', idx === 1 || idx === 3 ? 'bold' : 'normal');
            pdf.setFontSize(7.1);
            pdf.setTextColor(15, 23, 42);

            const tx =
              col.align === 'right'
                ? x + col.w - 2
                : col.align === 'center'
                  ? x + col.w / 2
                  : x + 2;
            lines.forEach((line, lIdx) => {
              pdf.text(line, tx, cursorY + 4.3 + lIdx * 3.6, {
                align: col.align === 'left' ? undefined : col.align,
              });
            });
            x += col.w;
          });

          cursorY += rowH;
        }
      }

      // Fila Total General
      const totalH = 8.2;
      if (cursorY + totalH > maxContentY) {
        pdf.addPage();
        cursorY = topSafeY;
      }
      pdf.setFillColor(241, 245, 249);
      pdf.setDrawColor(148, 163, 184);
      pdf.setLineWidth(0.35);
      pdf.rect(marginX, cursorY, contentW, totalH, 'FD');

      const spanLeftW = cols[0].w + cols[1].w + cols[2].w;
      pdf.line(marginX + spanLeftW, cursorY, marginX + spanLeftW, cursorY + totalH);
      pdf.line(
        marginX + spanLeftW + cols[3].w,
        cursorY,
        marginX + spanLeftW + cols[3].w,
        cursorY + totalH
      );

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.6);
      pdf.setTextColor(15, 23, 42);
      pdf.text(
        `TOTAL GENERAL (${contratosInforme.length} ${contratosInforme.length === 1 ? 'contrato' : 'contratos'}):`,
        marginX + spanLeftW - 2,
        cursorY + 5.3,
        { align: 'right' }
      );
      pdf.text(
        formatGs(totalMontoInforme),
        marginX + spanLeftW + cols[3].w - 2,
        cursorY + 5.3,
        { align: 'right' }
      );
      cursorY += totalH + 14;

      // Bloque de Suscripción Legal (Última Foja)
      const sigBoxH = 34;
      if (cursorY + sigBoxH > maxContentY) {
        pdf.addPage();
        cursorY = topSafeY + 2;
      }

      pdf.setFillColor(248, 250, 252);
      pdf.setDrawColor(148, 163, 184);
      pdf.setLineWidth(0.35);
      pdf.roundedRect(marginX, cursorY, contentW, sigBoxH, 2, 2, 'FD');

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.2);
      pdf.setTextColor(51, 65, 85);
      pdf.text('BLOQUE DE SUSCRIPCIÓN LEGAL — CONTROL UOC', pageWidth / 2, cursorY + 4.8, {
        align: 'center',
      });

      const sigLineY = cursorY + 17.5;
      const leftSigX = marginX + contentW * 0.25;
      const rightSigX = marginX + contentW * 0.75;
      pdf.setDrawColor(51, 65, 85);
      pdf.setLineWidth(0.35);
      pdf.line(leftSigX - 42, sigLineY, leftSigX + 42, sigLineY);
      pdf.line(rightSigX - 42, sigLineY, rightSigX + 42, sigLineY);

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.2);
      pdf.setTextColor(15, 23, 42);
      pdf.text('Responsable UOC', leftSigX, sigLineY + 4, { align: 'center' });
      pdf.text('Autoridad Competente', rightSigX, sigLineY + 4, { align: 'center' });

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(6.6);
      pdf.setTextColor(71, 85, 105);
      pdf.text(
        `${perfilInstitucionalInforme.responsable || perfilInstitucionalInforme.dependencia} • Firma, Sello y Aclaración`,
        leftSigX,
        sigLineY + 7.6,
        { align: 'center' }
      );
      pdf.text(
        `${perfilInstitucionalInforme.institucion} • Firma, Sello y Aclaración`,
        rightSigX,
        sigLineY + 7.6,
        { align: 'center' }
      );

      pdf.setDrawColor(203, 213, 225);
      pdf.setLineWidth(0.25);
      pdf.line(marginX + 6, cursorY + 27.5, pageWidth - marginX - 6, cursorY + 27.5);

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(6.6);
      pdf.setTextColor(71, 85, 105);
      pdf.text(UOC_LEY_6822_SIGNATURE_NOTE, pageWidth / 2, cursorY + 31.4, {
        align: 'center',
      });

      // Aplicar foliado Foja XX de YY y pie de trazabilidad Contraloría + QR en TODAS las páginas
      const resumenPayload = [
        periodoInformeLabel,
        `Contratos:${contratosInforme.length}`,
        `TotalGs:${totalMontoInforme}`,
        ...contratosInforme
          .slice(0, 40)
          .map((c) => `${c.numeroContrato}|${c.proveedor}|${c.montoAdjudicado}`),
      ].join(';');

      const audit = await applyUocAuditOverlayToPdf(pdf, {
        institucion: perfilInstitucionalInforme.institucion,
        usuarioEmisor: usuarioEmisorInforme,
        documentoTitulo: `Informe Mensual de Contratos (${periodoInformeLabel})`,
        contenidoResumen: resumenPayload,
      });
      setInformeAuditMeta(audit);

      const safePeriod = (informeModo === 'activos' ? 'Activos' : informeMesAnio || 'Periodo').replace(
        /[^a-zA-Z0-9_-]/g,
        '_'
      );
      pdf.save(`Informe_Mensual_UOC_${safePeriod}.pdf`);
    } catch (err) {
      console.error('Error al generar PDF del Informe Mensual UOC:', err);
    } finally {
      setIsExportingInformePdf(false);
    }
  };

  const buildWhatsAppAlertText = (c: ContratoPublicoRecord, sem: SemaforoInfo): string => {
    const estadoTexto =
      sem.estado === 'rojo'
        ? `URGENTE (${sem.detalleDias})`
        : sem.estado === 'amarillo'
          ? `ATENCIÓN: Iniciar Adenda / Nuevo Llamado (${sem.detalleDias})`
          : `Vigente (${sem.detalleDias})`;

    const lines = [
      `*ALERTA DE VENCIMIENTO DE CONTRATO (UOC)*`,
      `Institución: ${institucionNombre}`,
      `Proveedor: ${c.proveedor}${c.rucProveedor ? ` (RUC: ${c.rucProveedor})` : ''}`,
      `Rubro: ${c.rubro}`,
      c.codigoPac ? `ID PAC / Llamado: ${c.codigoPac}` : '',
      c.modalidad ? `Modalidad: ${c.modalidad}` : `Tipo de Llamado: ${c.tipoLlamado}`,
      c.objetoGasto ? `Objeto del Gasto: ${c.objetoGasto}` : '',
      `N.º Contrato / ID DNCP: ${c.numeroContrato}`,
      c.tipoMonto ? `Tipo de Monto: ${c.tipoMonto}` : '',
      `Monto Adjudicado: ${formatGs(c.montoAdjudicado)}`,
      `Vencimiento Contrato: ${formatFechaDisplay(c.fechaVencimiento)}`,
      c.fechaVencimientoGarantia
        ? `Vencimiento Garantía: ${formatFechaDisplay(c.fechaVencimientoGarantia)}`
        : '',
      c.administradorContrato ? `Admin. Contrato: ${c.administradorContrato}` : '',
      `Estado: ${estadoTexto}`,
      c.observaciones ? `Obs./Adendas: ${c.observaciones}` : '',
    ].filter(Boolean);

    return lines.join('\n');
  };

  const resolveProveedorPhone = (proveedorNombre: string): string => {
    const target = proveedorNombre.trim().toLowerCase();
    if (!target) return '';
    const match = personas.find((p) => {
      const fullName = String(
        p.nombre_o_razon_social || [p.nombre, p.apellido].filter(Boolean).join(' ')
      )
        .trim()
        .toLowerCase();
      return fullName === target || fullName.includes(target) || target.includes(fullName);
    });
    return String(match?.telefono || '').trim();
  };

  const handleClickWhatsApp = async (
    c: ContratoPublicoRecord,
    sem: SemaforoInfo,
    customAlert?: { titleSuffix?: string; customMessage?: string }
  ) => {
    if (!isWhatsAppEnabled) {
      setShowWaUpgradeModal(true);
      return;
    }

    if (checkingWaContractId) return;
    setCheckingWaContractId(c.id);
    try {
      const connected = await checkWhatsAppQrConnected();
      if (!connected) {
        const aviso = isOperador
          ? 'La línea de WhatsApp del estudio aún no está vinculada. Solicitá al titular que escanee el código QR desde su cuenta.'
          : 'Primero vinculá tu WhatsApp escaneando el código QR en Configuración.';
        try {
          sessionStorage.setItem('olga_wa_qr_notice', aviso);
        } catch {
          // Ignorar restricciones de storage
        }
        setFeedbackMsg(aviso);
        window.dispatchEvent(new CustomEvent('olga_wa_qr_notice', { detail: aviso }));
        window.dispatchEvent(new CustomEvent('olga_navigate_tab', { detail: { tab: 'whatsapp' } }));
        return;
      }

      setWaSendModalData({
        documentTitle: customAlert?.titleSuffix
          ? `${customAlert.titleSuffix} · ${c.numeroContrato || c.proveedor}`
          : `Alerta UOC · ${c.numeroContrato || c.proveedor}`,
        defaultMessage: customAlert?.customMessage || buildWhatsAppAlertText(c, sem),
        defaultPhone: resolveProveedorPhone(c.proveedor),
      });
    } finally {
      setCheckingWaContractId(null);
    }
  };

  const buildAdendaWhatsAppText = (
    c: ContratoPublicoRecord,
    montoEjecutado: number,
    porcentajeEjecutado: number,
    saldoDisponible: number,
    topeAdenda20: number
  ): string => {
    const lines = [
      `*ALERTA DE CONSUMO Y ADENDA LEY 7021/22 (UOC)*`,
      `Institución: ${institucionNombre}`,
      `Proveedor: ${c.proveedor}${c.rucProveedor ? ` (RUC: ${c.rucProveedor})` : ''}`,
      `N.º Contrato / ID DNCP: ${c.numeroContrato}`,
      c.codigoPac ? `ID PAC / Llamado: ${c.codigoPac}` : '',
      `Rubro: ${c.rubro}`,
      `Monto Adjudicado: ${formatGs(c.montoAdjudicado)}`,
      `Monto Ejecutado: ${formatGs(montoEjecutado)} (${porcentajeEjecutado.toFixed(1)}%)`,
      `Saldo Disponible: ${formatGs(saldoDisponible)}`,
      `Tope Ampliación / Adenda 20% (Ley 7021/22): ${formatGs(topeAdenda20)}`,
      `Acción sugerida: El consumo alcanzó o superó el 80%. Evaluar tramitación de Adenda hasta el 20% o inicio de nuevo llamado.`,
    ].filter(Boolean);
    return lines.join('\n');
  };

  const proveedoresDirectorio = useMemo(() => {
    let fuente: Persona[] = Array.isArray(personas) ? personas : [];
    if (fuente.length === 0 && effectiveWorkspaceId) {
      try {
        const raw = localStorage.getItem(`olga_directorio_personas_${effectiveWorkspaceId}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) fuente = parsed;
        }
      } catch {
        // Ignorar errores de localStorage
      }
    }
    const map = new Map<string, { id: string; nombre: string; ruc: string }>();
    fuente.forEach((p, idx) => {
      if (!p) return;
      const nombre = String(
        p.nombre_o_razon_social || [p.nombre, p.apellido].filter(Boolean).join(' ')
      ).trim();
      if (!nombre) return;
      const ruc = String(p.nro_documento || p.documento_numero || '').trim();
      const key = `${nombre.toLowerCase()}__${ruc.toLowerCase()}`;
      if (!map.has(key)) {
        map.set(key, {
          id: String(p.id || `dir-${idx}`),
          nombre,
          ruc,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [personas, effectiveWorkspaceId]);

  const proveedoresSugeridos = useMemo(() => {
    const set = new Set<string>();
    proveedoresDirectorio.forEach((p) => {
      if (p.nombre) set.add(p.nombre);
    });
    contratos.forEach((c) => {
      if (c.proveedor) set.add(c.proveedor);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [proveedoresDirectorio, contratos]);

  const handleVerificarDncpForm = async () => {
    const rucRaw = rucProveedor.trim();
    if (!rucRaw || rucRaw.length < 3) {
      setDncpFormFeedback('Ingrese un RUC del proveedor para verificar en la DNCP.');
      setTimeout(() => setDncpFormFeedback(null), 3500);
      return;
    }
    setLoadingDncpForm(true);
    setDncpFormFeedback(null);
    const result = await consultarProveedorDncp(rucRaw);
    setDncpFormStatus(result);
    setLoadingDncpForm(false);
  };

  const handleVerificarDncpContrato = async (c: ContratoPublicoRecord) => {
    const rucRaw = String(c.rucProveedor || '').trim();
    if (!rucRaw || rucRaw.length < 3) {
      setDncpCardErrors((prev) => ({
        ...prev,
        [c.id]: 'Este contrato no tiene RUC del proveedor cargado. Editalo para ingresar el RUC y verificar en DNCP.',
      }));
      return;
    }
    setDncpCardErrors((prev) => {
      const next = { ...prev };
      delete next[c.id];
      return next;
    });
    setDncpCardLoading((prev) => ({ ...prev, [c.id]: true }));
    try {
      const result = await consultarProveedorDncp(rucRaw);
      setDncpCardResults((prev) => ({ ...prev, [c.id]: result }));
    } finally {
      setDncpCardLoading((prev) => ({ ...prev, [c.id]: false }));
    }
  };

  const applyRubroFromText = (rawRubro: string) => {
    const clean = rawRubro.trim();
    if (!clean) return;
    const norm = normalizarTextoBasico(clean);
    const matched = RUBROS_DISPONIBLES.find(
      (r) => r !== 'Otro' && (normalizarTextoBasico(r) === norm || norm.includes(normalizarTextoBasico(r)))
    );
    if (matched) {
      setRubroSelect(matched);
      setRubroOtro('');
    } else {
      setRubroSelect('Otro');
      setRubroOtro(clean);
    }
  };

  const handleImportPdfIaChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportingPdfIa(true);
    setImportPdfStatus(null);
    setFormError('');

    try {
      const lowerName = file.name.toLowerCase();
      const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');
      const isImage =
        file.type.startsWith('image/') ||
        lowerName.endsWith('.jpg') ||
        lowerName.endsWith('.jpeg') ||
        lowerName.endsWith('.png') ||
        lowerName.endsWith('.webp');

      if (!isPdf && !isImage) {
        throw new Error('Formato no admitido. Selecciona un archivo PDF o una imagen JPG, PNG o WEBP.');
      }

      const extractionPrompt = `Analiza el contrato, orden de compra o resolución de adjudicación (contratación pública de Paraguay / DNCP) y extrae los campos en formato JSON PURO.
Devuelve ÚNICAMENTE un objeto JSON válido, sin texto adicional, sin explicaciones y sin bloques de código markdown (\`\`\`).
Usa exactamente estas claves:
{
  "proveedor": "Nombre o razón social del proveedor adjudicado",
  "rucProveedor": "RUC del proveedor con dígito verificador si figura",
  "numeroContrato": "Número de contrato, orden de compra o ID de adjudicación explícito (o vacío si no figura)",
  "montoAdjudicado": 0,
  "fechaInicio": "YYYY-MM-DD o vacío si no figura",
  "fechaVencimiento": "YYYY-MM-DD o vacío si no figura",
  "codigoPac": "ID PAC o ID de llamado DNCP si figura",
  "modalidad": "Una de: LPN, Concurso de Ofertas, Menor Cuantía, Convenio Marco, Locación, Contratación Directa, Excepción, Otro, o vacío",
  "objetoGasto": "Código numérico de Objeto del Gasto / Partida presupuestaria (ej: 250, 211, 350, incluso si aparece junto al rubro), o vacío",
  "tipoMonto": "Una de: Cerrado, Abierto, o vacío si no figura",
  "rubro": "Objeto o descripción breve del rubro contratado"
}
Reglas:
- montoAdjudicado debe ser un número entero en guaraníes (sin puntos ni símbolos, ejemplo: 150000000).
- Las fechas deben estar en formato YYYY-MM-DD o "".
- Para objetoGasto, extrae solo el código numérico de 3 dígitos de la partida/objeto del gasto (ej: "250", "211", o separados por coma "211, 250") aunque aparezca pegado al nombre del rubro (ej: "250 - Alquileres" o "OG 211").
- Para tipoMonto, devuelve "Cerrado" si el documento menciona Monto Cerrado / Contrato Cerrado / Precio Fijo, o "Abierto" si menciona Monto Abierto / Contrato Abierto / Suministro Abierto / Cantidad Mínima y Máxima; si no se especifica, devuelve "".
- Si algún dato no está visible en el documento, devuelve "" (o 0 para montoAdjudicado).`;

      let aiText = '';

      if (isPdf) {
        if (file.size > MAX_PDF_PARSE_BYTES) {
          throw new Error(
            'El PDF supera el límite máximo soportado de 25 MB. Subí únicamente la carátula o las primeras hojas del contrato.'
          );
        }

        let extractedText = '';
        let rawCharCount = 0;
        try {
          const pdfResult = await extractContractPdfTextClient(file);
          extractedText = pdfResult.text;
          rawCharCount = pdfResult.rawCharCount;
        } catch {
          extractedText = '';
          rawCharCount = 0;
        }

        if (rawCharCount >= MIN_SELECTABLE_CONTRACT_CHARS && extractedText.length > 0) {
          const promptWithExtractedText = `${extractionPrompt}\n\nTEXTO EXTRAÍDO DEL DOCUMENTO (${file.name}):\n"""\n${extractedText}\n"""`;
          aiText = await redactarEscritoConIA(promptWithExtractedText);
        } else {
          if (file.size > MAX_DIRECT_IMPORT_BYTES) {
            throw new Error(
              'Este PDF escaneado supera los 2.5 MB sin texto seleccionable. Comprimilo a menos de 2.5 MB o subí únicamente la carátula / primera hoja del contrato.'
            );
          }
          const dataUrl = await readFileAsDataUrlClient(file);
          const base64Data = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
          if (!base64Data) {
            throw new Error('El archivo PDF seleccionado está vacío o dañado.');
          }
          aiText = await redactarEscritoConIA(extractionPrompt, undefined, [
            { data: base64Data, mimeType: 'application/pdf', name: file.name },
          ]);
        }
      } else {
        const compressed = await compressImageFileForIa(file);
        aiText = await redactarEscritoConIA(extractionPrompt, undefined, [
          { data: compressed.base64Data, mimeType: compressed.mimeType, name: file.name },
        ]);
      }

      const trimmedAi = String(aiText || '').trim();
      if (!trimmedAi || trimmedAi.startsWith('<') || /<!doctype|<html/i.test(trimmedAi)) {
        throw new Error(
          'El servidor devolvió una respuesta temporal inesperada. Esperá unos segundos e intentá nuevamente.'
        );
      }

      const cleaned = trimmedAi
        .replace(/```json\s*/gi, '')
        .replace(/```/g, '')
        .trim();
      const firstBrace = cleaned.indexOf('{');
      const lastBrace = cleaned.lastIndexOf('}');
      if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
        throw new Error('La IA no devolvió una estructura JSON válida para este documento.');
      }

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
      } catch {
        throw new Error(
          'La IA no devolvió un formato JSON válido para este documento. Verificá que el archivo sea legible e intentá nuevamente.'
        );
      }

      let camposCompletados = 0;
      const codigoPacRaw =
        parsed.codigoPac !== undefined && parsed.codigoPac !== null
          ? String(parsed.codigoPac).trim()
          : '';
      const numeroContratoRaw =
        typeof parsed.numeroContrato === 'string' ? parsed.numeroContrato.trim() : '';

      if (typeof parsed.proveedor === 'string' && parsed.proveedor.trim()) {
        setProveedor(parsed.proveedor.trim());
        camposCompletados += 1;
      }
      if (typeof parsed.rucProveedor === 'string' && parsed.rucProveedor.trim()) {
        setRucProveedor(parsed.rucProveedor.trim());
        setDncpFormStatus(null);
        camposCompletados += 1;
      }
      if (numeroContratoRaw) {
        setNumeroContrato(numeroContratoRaw);
        camposCompletados += 1;
      } else if (codigoPacRaw) {
        const fallbackContrato = /^id\s*pac\b/i.test(codigoPacRaw)
          ? codigoPacRaw
          : `ID PAC ${codigoPacRaw}`;
        setNumeroContrato(fallbackContrato);
        camposCompletados += 1;
      }
      const montoExtraido = extractMontoNumero(parsed.montoAdjudicado);
      if (montoExtraido > 0) {
        setMontoInput(montoExtraido.toLocaleString('es-PY'));
        camposCompletados += 1;
      }
      if (
        typeof parsed.fechaInicio === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(parsed.fechaInicio.trim())
      ) {
        setFechaInicio(parsed.fechaInicio.trim());
        camposCompletados += 1;
      }
      if (
        typeof parsed.fechaVencimiento === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(parsed.fechaVencimiento.trim())
      ) {
        const fechaVenClean = parsed.fechaVencimiento.trim();
        setFechaVencimiento(fechaVenClean);
        camposCompletados += 1;
        const garantiaAuto = addDaysToIsoDate(fechaVenClean, 30);
        if (garantiaAuto) {
          setFechaVencimientoGarantia(garantiaAuto);
          camposCompletados += 1;
        }
      }
      if (codigoPacRaw) {
        setCodigoPac(codigoPacRaw);
        camposCompletados += 1;
      }
      if (typeof parsed.modalidad === 'string' && parsed.modalidad.trim()) {
        const modMapped = mapModalidadDncp(parsed.modalidad);
        if (modMapped) {
          setModalidad(modMapped);
          camposCompletados += 1;
        }
      }
      const rawObjetoGasto =
        parsed.objetoGasto !== undefined && parsed.objetoGasto !== null
          ? String(parsed.objetoGasto).trim()
          : '';
      const extractCodigosObjetoGasto = (source: string): string => {
        if (!source) return '';
        const matches = source.match(/\b\d{3}\b/g);
        if (matches && matches.length > 0) {
          return Array.from(new Set(matches)).join(', ');
        }
        return '';
      };
      let objetoGastoExtraido = extractCodigosObjetoGasto(rawObjetoGasto) || rawObjetoGasto;
      if (!objetoGastoExtraido && typeof parsed.rubro === 'string' && parsed.rubro.trim()) {
        const rubroText = parsed.rubro.trim();
        const matchRubroOg =
          /(?:objeto\s+del\s+gasto|o\.?\s*g\.?|partida(?:\s+presupuestaria)?|rubro)\s*[:#-]?\s*(\d{3})\b/i.exec(
            rubroText
          ) || /^\s*(\d{3})\s*[-–:/]/.exec(rubroText);
        if (matchRubroOg?.[1]) {
          objetoGastoExtraido = matchRubroOg[1];
        }
      }
      if (objetoGastoExtraido) {
        setObjetoGasto(objetoGastoExtraido);
        camposCompletados += 1;
      }
      if (typeof parsed.tipoMonto === 'string' && parsed.tipoMonto.trim()) {
        const tipoMontoNorm = normalizarTextoBasico(parsed.tipoMonto);
        if (tipoMontoNorm.includes('abierto')) {
          setTipoMonto('Abierto');
          camposCompletados += 1;
        } else if (tipoMontoNorm.includes('cerrado')) {
          setTipoMonto('Cerrado');
          camposCompletados += 1;
        }
      }
      if (typeof parsed.rubro === 'string' && parsed.rubro.trim()) {
        applyRubroFromText(parsed.rubro);
        camposCompletados += 1;
      }

      setImportPdfStatus({
        tipo: 'ok',
        mensaje:
          camposCompletados > 0
            ? `Documento analizado con IA (${camposCompletados} campos autocompletados). Revisa y ajusta los datos antes de guardar.`
            : 'El documento fue analizado, pero no se detectaron campos contractuales claros. Completa manualmente.',
      });
    } catch (err: any) {
      console.error('Error importando contrato PDF con IA:', err);
      setImportPdfStatus({
        tipo: 'error',
        mensaje:
          err?.message || 'No se pudo analizar el contrato con IA. Verifica el archivo e intenta nuevamente.',
      });
    } finally {
      setImportingPdfIa(false);
    }
  };

  const fetchDncpLlamados = async (queryValue: string): Promise<DncpLlamadoItem[]> => {
    const valor = queryValue.trim();
    const url = `https://olga-dncp-api-933976114072.us-central1.run.app/api/dncp/llamados?titulo=${encodeURIComponent(
      valor
    )}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 404) {
        return [];
      }
      const rawMsg =
        typeof data?.mensaje === 'string'
          ? data.mensaje
          : typeof data?.message === 'string'
            ? data.message
            : typeof data?.error === 'string'
              ? data.error
              : '';
      const cleanMsg =
        rawMsg && !rawMsg.trim().startsWith('{') && !rawMsg.trim().startsWith('[')
          ? rawMsg.trim()
          : 'No se pudo consultar el registro público de la DNCP en este momento.';
      throw new Error(cleanMsg);
    }
    const lista: DncpLlamadoItem[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.llamados)
        ? data.llamados
        : Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data?.results)
            ? data.results
            : Array.isArray(data?.data)
              ? data.data
              : [];
    return lista;
  };

  const handleBuscarDncpLlamado = async () => {
    const queryText = codigoPac.trim();
    if (!queryText) {
      setDncpLlamadoFeedback('Ingresa un ID PAC, ID Llamado o palabra clave del título para buscar en DNCP.');
      setDncpLlamadoResults([]);
      return;
    }

    setLoadingDncpLlamado(true);
    setDncpLlamadoFeedback(null);
    setDncpLlamadoResults([]);

    try {
      const lista = await fetchDncpLlamados(queryText);

      if (lista.length === 0) {
        setDncpLlamadoFeedback('No se encontró ese ID o llamado en el registro público de la DNCP');
      } else if (lista.length === 1) {
        handleSelectDncpLlamado(lista[0]);
      } else {
        setDncpLlamadoResults(lista.slice(0, 8));
      }
    } catch (err: any) {
      console.error('Error consultando llamados DNCP:', err);
      const errMsg = typeof err?.message === 'string' ? err.message.trim() : '';
      const isJsonLike = errMsg.startsWith('{') || errMsg.startsWith('[');
      setDncpLlamadoFeedback(
        errMsg && !isJsonLike
          ? errMsg
          : 'No se pudo conectar con el registro público de la DNCP en este momento.'
      );
    } finally {
      setLoadingDncpLlamado(false);
    }
  };

  const handleSelectDncpLlamado = (llamado: DncpLlamadoItem) => {
    const tituloLlamado = String(
      llamado.titulo ||
        llamado.descripcion ||
        llamado.nombre ||
        llamado.title ||
        llamado.tender?.title ||
        ''
    ).trim();
    const modalidadLlamado = String(
      llamado.modalidad ||
        llamado.tipoProcedimiento ||
        llamado.tipo_procedimiento ||
        llamado.procurementMethodDetails ||
        llamado.procurementMethod ||
        llamado.tender?.procurementMethodDetails ||
        ''
    ).trim();
    const montoRaw =
      llamado.montoAdjudicado ??
      llamado.montoReferencial ??
      llamado.monto ??
      llamado.valorEstimado ??
      llamado.value?.amount ??
      llamado.tender?.value?.amount ??
      null;
    const pacCode = String(
      llamado.codigoPac || llamado.idLlamado || llamado.id || llamado.ocid || llamado.tender?.id || ''
    ).trim();

    if (tituloLlamado) {
      applyRubroFromText(tituloLlamado);
    }
    if (modalidadLlamado) {
      const modMapped = mapModalidadDncp(modalidadLlamado);
      if (modMapped) setModalidad(modMapped);
    }
    const montoVal = extractMontoNumero(montoRaw);
    if (montoVal > 0) {
      setMontoInput(montoVal.toLocaleString('es-PY'));
    }
    if (pacCode) {
      setCodigoPac(pacCode);
    }

    setDncpLlamadoResults([]);
    setDncpLlamadoFeedback(
      `Datos cargados desde DNCP${pacCode ? ` (${pacCode})` : ''}.`
    );
  };

  const getOrdenDraft = (contratoId: string) =>
    ordenDrafts[contratoId] || {
      concepto: '',
      numeroFacturaOrden: '',
      fecha: new Date().toISOString().slice(0, 10),
      monto: '',
    };

  const updateOrdenDraft = (
    contratoId: string,
    patch: Partial<{ concepto: string; numeroFacturaOrden: string; fecha: string; monto: string }>
  ) => {
    setOrdenDrafts((prev) => ({
      ...prev,
      [contratoId]: {
        ...getOrdenDraft(contratoId),
        ...patch,
      },
    }));
  };

  const handleAgregarOrdenEjecucion = async (c: ContratoPublicoRecord) => {
    const draft = getOrdenDraft(c.id);
    const conceptoClean = draft.concepto.trim();
    const facturaClean = draft.numeroFacturaOrden.trim();
    const fechaClean = draft.fecha.trim();
    const montoNum = parseMontoInput(draft.monto);

    if (!conceptoClean) {
      setOrdenErrorByContrato((prev) => ({
        ...prev,
        [c.id]: 'Ingresa el concepto de la orden de compra o factura.',
      }));
      return;
    }
    if (!facturaClean) {
      setOrdenErrorByContrato((prev) => ({
        ...prev,
        [c.id]: 'Ingresa el N.º de factura u orden.',
      }));
      return;
    }
    if (!fechaClean) {
      setOrdenErrorByContrato((prev) => ({
        ...prev,
        [c.id]: 'Selecciona la fecha de ejecución.',
      }));
      return;
    }
    if (montoNum <= 0) {
      setOrdenErrorByContrato((prev) => ({
        ...prev,
        [c.id]: 'Ingresa un monto válido en Gs. mayor a 0.',
      }));
      return;
    }

    setOrdenErrorByContrato((prev) => {
      const next = { ...prev };
      delete next[c.id];
      return next;
    });
    setSavingOrdenContratoId(c.id);

    try {
      const nuevaOrden: OrdenEjecucionContrato = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        concepto: conceptoClean,
        numeroFacturaOrden: facturaClean,
        fecha: fechaClean,
        monto: montoNum,
      };
      const nextList = [...(c.ordenesEjecucion || []), nuevaOrden];
      await updateDoc(doc(db, 'contratos_sector_publico', c.id), {
        ordenesEjecucion: nextList,
        updatedAt: serverTimestamp(),
      });
      if (editingId === c.id) {
        setEditingOrdenesEjecucion(nextList);
      }
      setOrdenDrafts((prev) => ({
        ...prev,
        [c.id]: {
          concepto: '',
          numeroFacturaOrden: '',
          fecha: new Date().toISOString().slice(0, 10),
          monto: '',
        },
      }));
    } catch (err) {
      console.error('Error registrando orden de ejecución:', err);
      setOrdenErrorByContrato((prev) => ({
        ...prev,
        [c.id]: 'No se pudo guardar la orden en Firestore. Intenta nuevamente.',
      }));
    } finally {
      setSavingOrdenContratoId(null);
    }
  };

  const handleEliminarOrdenEjecucion = async (c: ContratoPublicoRecord, ordenId: string) => {
    setSavingOrdenContratoId(c.id);
    setOrdenErrorByContrato((prev) => {
      const next = { ...prev };
      delete next[c.id];
      return next;
    });
    try {
      const nextList = (c.ordenesEjecucion || []).filter((o) => o.id !== ordenId);
      await updateDoc(doc(db, 'contratos_sector_publico', c.id), {
        ordenesEjecucion: nextList,
        updatedAt: serverTimestamp(),
      });
      if (editingId === c.id) {
        setEditingOrdenesEjecucion(nextList);
      }
    } catch (err) {
      console.error('Error eliminando orden de ejecución:', err);
      setOrdenErrorByContrato((prev) => ({
        ...prev,
        [c.id]: 'No se pudo eliminar la orden de ejecución.',
      }));
    } finally {
      setSavingOrdenContratoId(null);
    }
  };

  const renderDncpStatusBanner = (
    status: DncpProveedorResult,
    onClose: () => void,
    compact: boolean = false
  ) => {
    if (status.tipo === 'pendiente') {
      return (
        <div className={`${compact ? 'p-2.5' : 'p-3'} bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 rounded-xl space-y-1.5`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">
                <Clock className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Pendiente de conexión con API DNCP</span>
              </span>
              <span className="text-[10px] font-mono font-medium text-slate-500 dark:text-slate-400">
                RUC {status.rucConsultado}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5 rounded transition-colors cursor-pointer shrink-0"
              title="Cerrar estado DNCP"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
            {status.motivo || 'No se pudo obtener respuesta de la API DNCP en este momento.'}
          </p>
        </div>
      );
    }

    const cardClasses =
      status.tipo === 'habilitado_rupe'
        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60'
        : status.tipo === 'no_rupe'
          ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800/60'
          : 'bg-red-50/70 dark:bg-red-950/30 border-red-200 dark:border-red-800/60';

    const badgeClasses =
      status.tipo === 'habilitado_rupe'
        ? 'bg-emerald-600 text-white'
        : status.tipo === 'no_rupe'
          ? 'bg-amber-600 text-white'
          : 'bg-red-600 text-white';

    const textClasses =
      status.tipo === 'habilitado_rupe'
        ? 'text-emerald-950 dark:text-emerald-200'
        : status.tipo === 'no_rupe'
          ? 'text-amber-950 dark:text-amber-200'
          : 'text-red-950 dark:text-red-200';

    const borderMetaClasses =
      status.tipo === 'habilitado_rupe'
        ? 'border-emerald-200/80 dark:border-emerald-800/50 text-emerald-900 dark:text-emerald-200'
        : status.tipo === 'no_rupe'
          ? 'border-amber-200 dark:border-amber-800/50 text-amber-900 dark:text-amber-200'
          : 'border-red-200/80 dark:border-red-800/50 text-red-900 dark:text-red-200';

    return (
      <div className={`${compact ? 'p-2.5' : 'p-3'} rounded-xl border space-y-1.5 ${cardClasses}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${badgeClasses}`}>
              {status.tipo === 'habilitado_rupe' ? (
                <CheckCircle2 className="w-3 h-3 shrink-0" />
              ) : status.tipo === 'no_rupe' ? (
                <AlertTriangle className="w-3 h-3 shrink-0" />
              ) : (
                <ShieldAlert className="w-3 h-3 shrink-0" />
              )}
              <span>{status.estadoTexto}</span>
            </span>
            <span className="text-[10px] font-mono font-semibold text-slate-600 dark:text-slate-300">
              RUC {status.rucConsultado}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-0.5 rounded transition-colors cursor-pointer shrink-0"
            title="Cerrar estado DNCP"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {status.razonSocial && (
          <p className="text-[11px] font-semibold text-slate-900 dark:text-white leading-tight">
            {status.razonSocial}
          </p>
        )}

        <p className={`text-[11px] leading-snug ${textClasses}`}>
          {status.motivo}
        </p>

        {(status.resolucion || status.vigencia) && (
          <div className={`grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1.5 border-t text-[10px] ${borderMetaClasses}`}>
            {status.resolucion && (
              <div>
                <span className="font-semibold uppercase tracking-wider opacity-75 block">Resolución</span>
                <span className="font-mono font-semibold">{status.resolucion}</span>
              </div>
            )}
            {status.vigencia && (
              <div>
                <span className="font-semibold uppercase tracking-wider opacity-75 block">Vigencia</span>
                <span className="font-mono font-semibold">{status.vigencia}</span>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="w-full box-border flex flex-col gap-4 animate-fade-in pb-10">
      {/* Cabecera: Vista Cartera (KPIs + Acciones) vs Modo Expandido (← Volver a Contratos) */}
      {!selectedContrato ? (
        <>
          <div className="bg-white dark:bg-[#121824]/95 border border-slate-200 dark:border-slate-800 rounded-xl px-5 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-3 flex-wrap">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white tracking-tight truncate">
                  Contratos Públicos (UOC)
                </h2>
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                  {kpis.activos} {kpis.activos === 1 ? 'activo' : 'activos'} · {contratos.length} total
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {institucionNombre} · Seguimiento de contratos, adendas Ley N.º 7021/22 y vencimientos
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setMostrarInformeMensual(true)}
                className="h-9 px-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>Exportar Informe Mensual</span>
              </button>

              {onNavigateEscritos && (
                <button
                  type="button"
                  onClick={() => handleRedactarConIAContrato(null)}
                  className="h-9 px-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  title="Abrir asistente de redacción UOC"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Redactar Nota / Adenda</span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  mostrarFormulario && !editingId ? setMostrarFormulario(false) : handleAbrirNuevo()
                }
                className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-950 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {mostrarFormulario && !editingId ? (
                  <>
                    <X className="w-3.5 h-3.5" />
                    <span>Cerrar Formulario</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5" />
                    <span>Nuevo Contrato</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Fila Compacta de 3 KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white dark:bg-[#121824]/95 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Contratos Activos
                </p>
                <p className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 leading-none tabular-nums">
                  {kpis.activos}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  De {contratos.length}{' '}
                  {contratos.length === 1 ? 'contrato registrado' : 'contratos registrados'}
                </p>
              </div>
              <span className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </span>
            </div>

            <div className="bg-white dark:bg-[#121824]/95 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Por Vencer (&lt; 60 días)
                </p>
                <p className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 leading-none tabular-nums">
                  {kpis.porVencer60}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  {kpis.urgentes30 > 0
                    ? `${kpis.urgentes30} en alerta roja (< 30d o vencido)`
                    : 'Sin alertas críticas < 30 días'}
                </p>
              </div>
              <span className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </span>
            </div>

            <div className="bg-white dark:bg-[#121824]/95 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Monto Total Adjudicado
                </p>
                <p className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 leading-none truncate tabular-nums">
                  {formatGs(kpis.montoTotal)}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Cartera contractual acumulada
                </p>
              </div>
              <span className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4" />
              </span>
            </div>
          </div>
        </>
      ) : (
        /* Cabecera del Modo Expandido del Contrato */
        <div className="bg-white dark:bg-[#121824]/95 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                setSelectedContratoId(null);
                setConfirmDeleteId(null);
                setMostrarFormulario(false);
              }}
              className="h-9 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-950 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Volver a Contratos</span>
            </button>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
                {selectedContrato.proveedor}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono">
                {selectedContrato.numeroContrato}
                {selectedContrato.rucProveedor ? ` · RUC ${selectedContrato.rucProveedor}` : ''}
                {selectedContrato.rubro ? ` · ${selectedContrato.rubro}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMostrarInformeMensual(true)}
              className="h-8 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>Informe Mensual</span>
            </button>
            {onNavigateEscritos && (
              <button
                type="button"
                onClick={() => handleRedactarConIAContrato(selectedContrato)}
                className="h-8 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>Redactar Nota / Adenda</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Banners de estado */}
      {feedbackMsg && (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200 rounded-xl px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            {feedbackMsg}
          </span>
          <button
            type="button"
            onClick={() => setFeedbackMsg('')}
            className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {firestoreError && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-200 rounded-xl px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            {firestoreError}
          </span>
          <button
            type="button"
            onClick={() => setFirestoreError('')}
            className="text-red-700 dark:text-red-300 hover:text-red-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Formulario rápido de Alta / Edición */}
      {mostrarFormulario && (
        <form
          ref={formContratoRef}
          onSubmit={handleGuardarContrato}
          className="scroll-mt-4 bg-white dark:bg-[#121824]/95 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {editingId ? 'Editar Contrato Adjudicado' : 'Registrar Nuevo Contrato'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Completa los datos del llamado, proveedor y vigencia para activar el control automático de vencimientos.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={pdfImportInputRef}
                type="file"
                accept=".pdf,image/jpeg,image/png,image/webp"
                onChange={(e) => void handleImportPdfIaChange(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={importingPdfIa}
                onClick={() => pdfImportInputRef.current?.click()}
                className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-950 text-xs font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer whitespace-nowrap"
                title="Subir contrato u orden de compra en PDF o imagen para autocompletar con IA"
              >
                {importingPdfIa ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-white dark:text-slate-950 shrink-0" />
                )}
                <span>
                  {importingPdfIa
                    ? 'Analizando documento...'
                    : 'Importar desde Contrato / Orden PDF (IA)'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setMostrarFormulario(false);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                title="Cancelar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {importPdfStatus && (
            <div
              className={`rounded-lg px-3 py-2 text-xs font-medium flex items-center justify-between gap-2 border ${
                importPdfStatus.tipo === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200'
                  : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/60 text-red-700 dark:text-red-200'
              }`}
            >
              <span className="flex items-center gap-2">
                {importPdfStatus.tipo === 'ok' ? (
                  <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                )}
                <span>{importPdfStatus.mensaje}</span>
              </span>
              <button
                type="button"
                onClick={() => setImportPdfStatus(null)}
                className="p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {formError && (
            <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-red-700 dark:text-red-200 rounded-lg px-3 py-2 text-xs font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Proveedor / Empresa *
                  </label>
                  {proveedoresDirectorio.length > 0 && (
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {proveedoresDirectorio.length} en directorio
                    </span>
                  )}
                </div>
                {proveedoresDirectorio.length > 0 && (
                  <select
                    value=""
                    onChange={(e) => {
                      const selected = proveedoresDirectorio.find((p) => p.id === e.target.value);
                      if (selected) {
                        setProveedor(selected.nombre);
                        setRucProveedor(selected.ruc);
                        setDncpFormStatus(null);
                        setDncpFormFeedback(null);
                      }
                    }}
                    className="mb-1.5 w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none cursor-pointer"
                  >
                    <option value="">-- Seleccionar proveedor del directorio (autocompletar) --</option>
                    {proveedoresDirectorio.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nombre}{p.ruc ? ` (RUC: ${p.ruc})` : ''}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  list="uoc-proveedores-sugeridos"
                  value={proveedor}
                  onChange={(e) => {
                    const val = e.target.value;
                    setProveedor(val);
                    const norm = val.trim().toLowerCase();
                    if (norm) {
                      const exact = proveedoresDirectorio.find((p) => p.nombre.toLowerCase() === norm);
                      if (exact && exact.ruc) {
                        setRucProveedor(exact.ruc);
                        setDncpFormStatus(null);
                      }
                    }
                  }}
                  placeholder="Ej: Kilcopar S.A."
                  className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none"
                  required
                />
                <datalist id="uoc-proveedores-sugeridos">
                  {proveedoresSugeridos.map((nom) => (
                    <option key={nom} value={nom} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  RUC del Proveedor
                </label>
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                  <input
                    type="text"
                    value={rucProveedor}
                    onChange={(e) => {
                      setRucProveedor(e.target.value);
                      if (dncpFormStatus) setDncpFormStatus(null);
                    }}
                    placeholder="Ej: 80012345-6"
                    className="flex-1 min-w-[140px] box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none"
                  />
                  <button
                    type="button"
                    disabled={loadingDncpForm}
                    onClick={() => void handleVerificarDncpForm()}
                    className="h-8 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer whitespace-nowrap"
                    title="Verificar estado del proveedor en la DNCP"
                  >
                    {loadingDncpForm ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Landmark className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    )}
                    <span>Verificar DNCP</span>
                  </button>
                </div>

                {loadingDncpForm && (
                  <div className="mt-2 p-2.5 bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 rounded-lg flex items-center gap-2 text-[11px] font-medium text-slate-700 dark:text-slate-200">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Consultando estado en DNCP...</span>
                  </div>
                )}

                {dncpFormFeedback && !loadingDncpForm && (
                  <p className="mt-2 text-[11px] font-medium px-2.5 py-1.5 rounded-lg border bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border-amber-200 dark:border-amber-800/60 leading-tight">
                    {dncpFormFeedback}
                  </p>
                )}

                {dncpFormStatus && !loadingDncpForm && (
                  <div className="mt-2">
                    {renderDncpStatusBanner(dncpFormStatus, () => setDncpFormStatus(null))}
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Rubro / Objeto *
              </label>
              <select
                value={rubroSelect}
                onChange={(e) => setRubroSelect(e.target.value as RubroContratoPublico)}
                className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none cursor-pointer"
              >
                {RUBROS_DISPONIBLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              {rubroSelect === 'Otro' && (
                <input
                  type="text"
                  value={rubroOtro}
                  onChange={(e) => setRubroOtro(e.target.value)}
                  placeholder="Especificar rubro u objeto..."
                  className="mt-2 w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none"
                />
              )}
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Tipo de Llamado *
              </label>
              <select
                value={tipoLlamado}
                onChange={(e) => setTipoLlamado(e.target.value as TipoLlamadoPublico)}
                className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none cursor-pointer"
              >
                {TIPOS_LLAMADO.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                N.º de Contrato / ID DNCP *
              </label>
              <input
                type="text"
                value={numeroContrato}
                onChange={(e) => setNumeroContrato(e.target.value)}
                placeholder="Ej: Contrato N.º 12/2026 — ID DNCP 451820"
                className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Monto Adjudicado (Gs.) *
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={montoInput}
                onChange={(e) => setMontoInput(formatMontoInput(e.target.value))}
                placeholder="Ej: 150.000.000"
                className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none tabular-nums"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Fecha de Inicio *
                </label>
                <input
                  type="date"
                  value={fechaInicio}
                  onChange={(e) => setFechaInicio(e.target.value)}
                  className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Fecha de Vencimiento *
                </label>
                <input
                  type="date"
                  value={fechaVencimiento}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setFechaVencimiento(nextVal);
                    if (/^\d{4}-\d{2}-\d{2}$/.test(nextVal)) {
                      const garantiaAuto = addDaysToIsoDate(nextVal, 30);
                      if (garantiaAuto) {
                        setFechaVencimientoGarantia(garantiaAuto);
                      }
                    }
                  }}
                  className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none"
                  required
                />
              </div>
            </div>
          </div>

          {/* Datos Técnicos UOC / DNCP (Opcionales) */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Datos Técnicos UOC / DNCP (Opcionales)
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  ID PAC / ID Llamado
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={codigoPac}
                    onChange={(e) => {
                      setCodigoPac(e.target.value);
                      if (dncpLlamadoFeedback) setDncpLlamadoFeedback(null);
                    }}
                    placeholder="Ej: 492689 o palabra clave"
                    className="flex-1 min-w-0 box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none font-mono"
                  />
                  <button
                    type="button"
                    disabled={loadingDncpLlamado}
                    onClick={() => void handleBuscarDncpLlamado()}
                    className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-800 dark:text-slate-100 text-[11px] font-medium inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer whitespace-nowrap"
                    title="Buscar llamado en la DNCP por ID o título y autocompletar datos"
                  >
                    {loadingDncpLlamado ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    <span>Traer de DNCP</span>
                  </button>
                </div>

                {dncpLlamadoFeedback && (
                  <p className="mt-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5">
                    {dncpLlamadoFeedback}
                  </p>
                )}

                {dncpLlamadoResults.length > 0 && (
                  <div className="mt-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    <div className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800/90 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <span>Seleccioná un llamado DNCP</span>
                      <button
                        type="button"
                        onClick={() => setDncpLlamadoResults([])}
                        className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {dncpLlamadoResults.map((ll, idx) => {
                      const llTitulo = String(
                        ll.titulo || ll.nombre || ll.title || ll.tender?.title || 'Sin título'
                      ).trim();
                      const llPac = String(
                        ll.codigoPac || ll.idLlamado || ll.id || ll.ocid || ''
                      ).trim();
                      const llMod = String(
                        ll.modalidad || ll.tipoProcedimiento || ll.procurementMethodDetails || ''
                      ).trim();
                      const llMonto = extractMontoNumero(
                        ll.montoAdjudicado ?? ll.montoReferencial ?? ll.monto ?? ll.valorEstimado
                      );
                      return (
                        <button
                          key={`${llPac || 'll'}-${idx}`}
                          type="button"
                          onClick={() => handleSelectDncpLlamado(ll)}
                          className="w-full text-left px-2.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer space-y-0.5"
                        >
                          <p className="text-[11px] font-semibold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                            {llTitulo}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-600 dark:text-slate-400">
                            {llPac && <span className="font-mono font-medium">ID: {llPac}</span>}
                            {llMod && <span>· {llMod}</span>}
                            {llMonto > 0 && (
                              <span className="font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                                · {formatGs(llMonto)}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Modalidad de Contratación
                </label>
                <select
                  value={modalidad}
                  onChange={(e) => setModalidad(e.target.value)}
                  className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none cursor-pointer"
                >
                  <option value="">Sin especificar</option>
                  {MODALIDADES_CONTRATACION.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Objeto del Gasto / Partida
                </label>
                <input
                  type="text"
                  value={objetoGasto}
                  onChange={(e) => setObjetoGasto(e.target.value)}
                  placeholder="Ej: 231, 251, 350, 537"
                  className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Administrador de Contrato
                </label>
                <input
                  type="text"
                  value={administradorContrato}
                  onChange={(e) => setAdministradorContrato(e.target.value)}
                  placeholder="Ej: Lic. Marcos Benítez"
                  className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tipo de Monto Contractual
                </label>
                <select
                  value={tipoMonto}
                  onChange={(e) => setTipoMonto(e.target.value as TipoMontoContrato | '')}
                  className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none cursor-pointer"
                >
                  <option value="">Sin especificar</option>
                  <option value="Cerrado">Cerrado</option>
                  <option value="Abierto">Abierto</option>
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Vencimiento Garantía (+30d post-contrato)
                  </label>
                  {fechaVencimiento && (
                    <button
                      type="button"
                      onClick={() => setFechaVencimientoGarantia(addDaysToIsoDate(fechaVencimiento, 30))}
                      className="text-[10px] font-semibold text-slate-700 dark:text-slate-300 underline cursor-pointer"
                    >
                      Calcular +30d
                    </button>
                  )}
                </div>
                <input
                  type="date"
                  value={fechaVencimientoGarantia}
                  onChange={(e) => setFechaVencimientoGarantia(e.target.value)}
                  className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none"
                />
              </div>
            </div>

            {tipoMonto === 'Abierto' && (
              <div className="bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2">
                <Info className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
                <span>
                  <strong className="text-slate-800 dark:text-white">Contrato Abierto (Ley N.º 7021/2022):</strong> recordar tope de ampliación/modificación del <strong className="text-slate-800 dark:text-white">20%</strong> y vigencia de la Garantía de Fiel Cumplimiento por <strong className="text-slate-800 dark:text-white">+30 días</strong> posteriores al vencimiento contractual.
                </span>
              </div>
            )}
          </div>

          {editingId && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  Ejecuciones / Órdenes Cargadas ({editingOrdenesEjecucion.length})
                </p>
                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                  Total ejecutado:{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {formatGs(
                      editingOrdenesEjecucion.reduce((acc, o) => acc + (Number(o.monto) || 0), 0)
                    )}
                  </strong>
                </span>
              </div>
              {editingOrdenesEjecucion.length === 0 ? (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2">
                  Este contrato aún no tiene órdenes o facturas de ejecución registradas.
                </p>
              ) : (
                <div className="max-h-40 overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-lg divide-y divide-slate-100 dark:divide-slate-800 bg-slate-50/60 dark:bg-slate-900/60">
                  {editingOrdenesEjecucion.map((ord) => (
                    <div
                      key={ord.id}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-[11px]"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">{ord.concepto}</p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          N.º {ord.numeroFacturaOrden || '—'} · {formatFechaDisplay(ord.fecha)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                          {formatGs(ord.monto)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingOrdenesEjecucion((prev) =>
                              prev.filter((item) => item.id !== ord.id)
                            )
                          }
                          className="p-1 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                          title="Quitar ejecución del contrato"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Observaciones / Estado de Adendas
            </label>
            <textarea
              rows={2}
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
              placeholder="Ej: Sin adendas activas. Saldo ejecutado al 65%. Iniciar nuevo llamado con 60 días de anticipación."
              className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none resize-y"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setMostrarFormulario(false);
              }}
              className="h-9 px-4 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando}
              className="h-9 px-5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-950 text-xs font-medium transition-colors cursor-pointer"
            >
              {guardando
                ? 'Guardando...'
                : editingId
                  ? 'Guardar Cambios'
                  : 'Registrar Contrato'}
            </button>
          </div>
        </form>
      )}

      {/* Vista Principal: Cartera Compacta Paginada vs Modo Expandido de 2 Columnas */}
      {!selectedContrato ? (
        <>
          {/* Barra de Búsqueda y Filtros por Semáforo */}
          <div className="bg-white dark:bg-[#121824]/95 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={busqueda}
                onChange={(e) => {
                  setBusqueda(e.target.value);
                  setPaginaCartera(1);
                }}
                placeholder="Buscar por proveedor, contrato, ID PAC, modalidad, obj. gasto o rubro..."
                className="w-full box-border h-9 pl-9 pr-3 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 outline-none"
              />
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setFiltroSemaforo('todos');
                  setPaginaCartera(1);
                }}
                className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                  filtroSemaforo === 'todos'
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-950 dark:border-slate-100'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                Todos ({contratos.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setFiltroSemaforo('verde');
                  setPaginaCartera(1);
                }}
                className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                  filtroSemaforo === 'verde'
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-950 dark:border-slate-100'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>&gt; 60 días</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFiltroSemaforo('amarillo');
                  setPaginaCartera(1);
                }}
                className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                  filtroSemaforo === 'amarillo'
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-950 dark:border-slate-100'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                <span>30–60 días</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFiltroSemaforo('rojo');
                  setPaginaCartera(1);
                }}
                className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                  filtroSemaforo === 'rojo'
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-950 dark:border-slate-100'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-red-500" />
                <span>Urgente (&lt; 30d)</span>
              </button>
            </div>
          </div>

          {loading ? (
            <div className="bg-white dark:bg-[#121824]/95 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Cargando contratos UOC...
            </div>
          ) : contratosFiltrados.length === 0 ? (
            <div className="bg-white dark:bg-[#121824]/95 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
              <ClipboardList className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {contratos.length === 0
                    ? 'Aún no hay contratos cargados'
                    : 'Ningún contrato coincide con los filtros aplicados'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {contratos.length === 0
                    ? 'Haz clic en "Nuevo Contrato" para registrar tu primer llamado o licitación con seguimiento de vencimientos.'
                    : 'Prueba limpiando la búsqueda o seleccionando otro estado del semáforo.'}
                </p>
              </div>
              {contratos.length === 0 && (
                <button
                  type="button"
                  onClick={handleAbrirNuevo}
                  className="h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-950 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Cargar Primer Contrato</span>
                </button>
              )}
            </div>
          ) : (
            <div className="bg-white dark:bg-[#121824]/95 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/60">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Cartera de Contratos
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    · Hacé clic en un contrato para abrir legajo, ejecución, semáforo pre-pago y asistente IA
                  </span>
                </div>
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                  Mostrando {(paginaActualCartera - 1) * CARTERA_PAGE_SIZE + 1}–
                  {Math.min(paginaActualCartera * CARTERA_PAGE_SIZE, contratosFiltrados.length)} de{' '}
                  {contratosFiltrados.length}
                </span>
              </div>

              {/* Grilla Compacta de Tarjetas (sin scroll infinito, lista para +100 contratos) */}
              <div className="p-3.5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 max-h-[560px] overflow-y-auto">
                {contratosPaginados.map((c) => {
                  const sem = calcularSemaforo(c.fechaVencimiento);
                  const ordenes = c.ordenesEjecucion || [];
                  const docsCount = Array.isArray(c.documentosLegajo) ? c.documentosLegajo.length : 0;
                  const montoAdj = Number(c.montoAdjudicado) || 0;
                  const montoEjec = ordenes.reduce((acc, o) => acc + (Number(o.monto) || 0), 0);
                  const pctEjec = montoAdj > 0 ? (montoEjec / montoAdj) * 100 : 0;
                  const pctBarra = Math.min(100, Math.max(0, pctEjec));
                  const alerta80 = montoAdj > 0 && pctEjec >= 80;
                  const semPrePagoEval = evaluateSemaforoPrePago(getSemaforoPrePagoForContrato(c));

                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSelectedContratoId(c.id);
                        setDetailTab('legajo');
                        setConfirmDeleteId(null);
                      }}
                      className="group text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/50 hover:bg-white dark:hover:bg-slate-800/80 hover:border-slate-300 dark:hover:border-slate-600 p-3 transition-all cursor-pointer flex flex-col justify-between gap-2"
                    >
                      <div className="space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-white line-clamp-1 group-hover:text-slate-950 dark:group-hover:text-white">
                            {c.proveedor}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0 tabular-nums">
                            <span className={`w-2 h-2 rounded-full ${sem.dotClass}`} />
                            <span>{sem.detalleDias}</span>
                          </span>
                        </div>

                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          <span className="font-mono text-slate-700 dark:text-slate-300">
                            {c.numeroContrato}
                          </span>
                          {c.rubro ? ` · ${c.rubro}` : ''}
                          {c.codigoPac ? ` · PAC ${c.codigoPac}` : ''}
                        </p>
                      </div>

                      <div className="space-y-1.5 pt-1 border-t border-slate-200/70 dark:border-slate-800/90">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-white tabular-nums">
                            {formatGs(montoAdj)}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border tabular-nums ${
                              semPrePagoEval.expedienteListoSinObservacion
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70'
                                : semPrePagoEval.expedienteListoConObservacion
                                  ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/70'
                                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                            title={
                              semPrePagoEval.expedienteListoConObservacion
                                ? '4/4 verificados con observación DNCP/RUPE'
                                : 'Controles verificados del Semáforo Pre-Pago'
                            }
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                semPrePagoEval.expedienteListoSinObservacion
                                  ? 'bg-emerald-500'
                                  : 'bg-amber-500'
                              }`}
                            />
                            Pre-Pago {semPrePagoEval.totalAprobados}/4
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 bg-slate-200 dark:bg-slate-700/80 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 ${
                                pctEjec >= 100
                                  ? 'bg-red-500'
                                  : alerta80
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                              }`}
                              style={{ width: `${pctBarra}%` }}
                            />
                          </div>
                          <span
                            className={`text-[10px] font-medium tabular-nums whitespace-nowrap shrink-0 ${
                              alerta80
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {pctEjec.toFixed(0)}% · {docsCount} {docsCount === 1 ? 'doc' : 'docs'}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Pie de Paginación */}
              {totalPaginasCartera > 1 && (
                <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/60 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Página {paginaActualCartera} de {totalPaginasCartera}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={paginaActualCartera <= 1}
                      onClick={() => setPaginaCartera((p) => Math.max(1, p - 1))}
                      className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Anterior</span>
                    </button>
                    <button
                      type="button"
                      disabled={paginaActualCartera >= totalPaginasCartera}
                      onClick={() =>
                        setPaginaCartera((p) => Math.min(totalPaginasCartera, p + 1))
                      }
                      className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <span>Siguiente</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        /* MODO EXPANDIDO DEL CONTRATO: 2 Columnas Completas (Izquierda: Ficha + 3 Pestañas | Derecha: Asistente IA UOC Fijo) */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* COLUMNA IZQUIERDA (6 cols): Ficha del Contrato + Legajo / Ejecución / Semáforo Pre-Pago */}
          <div className="lg:col-span-6 space-y-4 min-w-0">
            {(() => {
              const c = selectedContrato;
              const sem = calcularSemaforo(c.fechaVencimiento);
              const ordenes = c.ordenesEjecucion || [];
              const montoAdjudicadoVal = Number(c.montoAdjudicado) || 0;
              const montoEjecutado = ordenes.reduce((acc, o) => acc + (Number(o.monto) || 0), 0);
              const porcentajeEjecutado =
                montoAdjudicadoVal > 0 ? (montoEjecutado / montoAdjudicadoVal) * 100 : 0;
              const porcentajeBarra = Math.min(100, Math.max(0, porcentajeEjecutado));
              const saldoDisponible = Math.max(0, montoAdjudicadoVal - montoEjecutado);
              const topeAdenda20 = Math.round(montoAdjudicadoVal * 0.2);
              const alerta80 = montoAdjudicadoVal > 0 && porcentajeEjecutado >= 80;
              const draft = getOrdenDraft(c.id);
              const categoriasPresentes = Array.from(
                new Set(legajoDocs.map((d) => d.categoria).filter(Boolean))
              );
              const docsFiltrados =
                filtroCategoriaLegajo === 'Todas'
                  ? legajoDocs
                  : legajoDocs.filter((d) => d.categoria === filtroCategoriaLegajo);
              const semPrePagoData = getSemaforoPrePagoForContrato(c);
              const semPrePagoEval = evaluateSemaforoPrePago(semPrePagoData);
              const docsConstanciasLegajoCount = legajoDocs.filter(
                (d) =>
                  d.categoria === 'Constancia Proveedor (IPS/REPSE/CCT)' ||
                  d.categoria === 'Orden de Recepción'
              ).length;

              return (
                <div
                  ref={detailPaneRef}
                  className="bg-white dark:bg-[#121824]/95 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-800"
                >
                  {/* Cabecera Compacta del Contrato Activo */}
                  <div className="p-4 space-y-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border ${sem.badgeClass}`}
                        >
                          <span className={`w-2 h-2 rounded-full ${sem.dotClass}`} />
                          <span>{sem.etiqueta} · {sem.detalleDias}</span>
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {[c.rubro, c.modalidad || c.tipoLlamado, c.tipoMonto ? `Monto ${c.tipoMonto}` : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </div>

                      <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white tracking-tight">
                        {c.proveedor}
                      </h3>

                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                        {c.numeroContrato}
                        {c.rucProveedor ? ` · RUC ${c.rucProveedor}` : ''}
                      </p>
                    </div>

                    {/* Acciones Secundarias Limpias */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleVerificarDncpContrato(c)}
                        disabled={Boolean(dncpCardLoading[c.id])}
                        className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-700 dark:text-slate-200 text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                        title={
                          c.rucProveedor
                            ? `Verificar RUC ${c.rucProveedor} en DNCP`
                            : 'Verificar estado del proveedor en DNCP'
                        }
                      >
                        {dncpCardLoading[c.id] ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Landmark className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        )}
                        <span>DNCP</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleClickWhatsApp(c, sem)}
                        disabled={checkingWaContractId === c.id}
                        className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        {checkingWaContractId === c.id ? (
                          <Loader2 className="w-3.5 h-3.5 text-slate-500 animate-spin" />
                        ) : (
                          <MessageCircle className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                        )}
                        <span>WhatsApp</span>
                      </button>

                      {onNavigateEscritos && (
                        <button
                          type="button"
                          onClick={() => handleRedactarConIAContrato(c)}
                          className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                          title="Abrir editor completo de Gestión de Escritos con este contrato"
                        >
                          <FileText className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                          <span>Editor Escritos</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleEditarContrato(c)}
                        className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                        <span>Editar</span>
                      </button>

                      {confirmDeleteId === c.id ? (
                        <div className="inline-flex items-center gap-1 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-0.5 h-7">
                          <button
                            type="button"
                            onClick={() => handleEliminarContrato(c.id)}
                            className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 hover:bg-red-50 dark:hover:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/60 text-[10px] font-medium cursor-pointer"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-1.5 py-0.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-[10px] font-medium cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(c.id)}
                          className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/30 text-slate-600 dark:text-slate-300 hover:text-red-700 dark:hover:text-red-300 hover:border-red-200 dark:hover:border-red-800/60 text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Eliminar</span>
                        </button>
                      )}
                    </div>

                    {/* Estado DNCP del Contrato */}
                    {dncpCardErrors[c.id] && (
                      <div className="p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-lg flex items-center justify-between gap-2 text-[11px] font-medium text-amber-900 dark:text-amber-200">
                        <span className="flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                          <span>{dncpCardErrors[c.id]}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDncpCardErrors((prev) => {
                              const next = { ...prev };
                              delete next[c.id];
                              return next;
                            })
                          }
                          className="text-amber-700 dark:text-amber-300 hover:text-amber-900 p-0.5 rounded cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {dncpCardResults[c.id] && (
                      <div>
                        {renderDncpStatusBanner(
                          dncpCardResults[c.id],
                          () =>
                            setDncpCardResults((prev) => {
                              const next = { ...prev };
                              delete next[c.id];
                              return next;
                            }),
                          true
                        )}
                      </div>
                    )}

                    {/* Ficha Técnica Compacta (2x2) */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-slate-50/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 rounded-lg px-2.5 py-2">
                        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                          Adjudicado · Ejec. {porcentajeEjecutado.toFixed(0)}%
                        </span>
                        <span className="text-xs font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5 block">
                          {formatGs(montoAdjudicadoVal)}
                        </span>
                      </div>

                      <div className="bg-slate-50/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 rounded-lg px-2.5 py-2">
                        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                          Inicio / Vencimiento
                        </span>
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200 tabular-nums mt-0.5 block">
                          {formatFechaDisplay(c.fechaInicio)} → {formatFechaDisplay(c.fechaVencimiento)}
                        </span>
                      </div>

                      <div className="bg-slate-50/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 rounded-lg px-2.5 py-2">
                        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                          Garantía F.C. (+30d)
                        </span>
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200 tabular-nums mt-0.5 block">
                          {c.fechaVencimientoGarantia ? formatFechaDisplay(c.fechaVencimientoGarantia) : 'No definida'}
                        </span>
                      </div>

                      <div className="bg-slate-50/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 rounded-lg px-2.5 py-2">
                        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                          PAC / Obj. Gasto
                        </span>
                        <span className="text-xs font-mono font-medium text-slate-800 dark:text-slate-200 mt-0.5 block truncate">
                          {[c.codigoPac || '—', c.objetoGasto || ''].filter(Boolean).join(' · ')}
                        </span>
                      </div>
                    </div>

                    {(c.administradorContrato || c.observaciones) && (
                      <div className="space-y-1 text-[11px]">
                        {c.administradorContrato && (
                          <p className="text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                            <UserCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>
                              Adm. Contrato:{' '}
                              <strong className="text-slate-800 dark:text-white font-medium">
                                {c.administradorContrato}
                              </strong>
                            </span>
                          </p>
                        )}
                        {c.observaciones && (
                          <p className="text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5">
                            <span className="font-semibold text-slate-800 dark:text-slate-100">
                              Obs.:
                            </span>{' '}
                            {c.observaciones}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Tres Pestañas en Columna Izquierda: Legajo y Documentos | Ejecución y Adendas | Semáforo Pre-Pago */}
                  <div className="px-4 bg-white dark:bg-[#121824] flex items-center gap-4 overflow-x-auto border-b border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setDetailTab('legajo')}
                      className={`py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        detailTab === 'legajo'
                          ? 'border-slate-900 dark:border-white text-slate-900 dark:text-white'
                          : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                      <span>Legajo y Documentos</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-medium tabular-nums text-slate-600 dark:text-slate-300">
                        {legajoDocs.length}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDetailTab('ejecucion')}
                      className={`py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        detailTab === 'ejecucion'
                          ? 'border-slate-900 dark:border-white text-slate-900 dark:text-white'
                          : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <Calculator className="w-3.5 h-3.5 shrink-0" />
                      <span>Ejecución y Adendas</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-medium tabular-nums text-slate-600 dark:text-slate-300">
                        {ordenes.length}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDetailTab('semaforo')}
                      className={`py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        detailTab === 'semaforo'
                          ? 'border-slate-900 dark:border-white text-slate-900 dark:text-white'
                          : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {semPrePagoEval.expedienteListoSinObservacion ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : semPrePagoEval.expedienteListoConObservacion ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      ) : (
                        <ShieldAlert className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                      )}
                      <span>Semáforo Pre-Pago</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold tabular-nums ${
                          semPrePagoEval.expedienteListoSinObservacion
                            ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                            : semPrePagoEval.expedienteListoConObservacion
                              ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                              : 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {semPrePagoEval.totalAprobados}/4
                      </span>
                    </button>
                  </div>

                  {/* Pestaña Principal Izquierda: Carpeta Digital / Legajo y Documentos */}
                  {detailTab === 'legajo' && (
                    <div className="p-4 bg-slate-50/50 dark:bg-slate-900/40 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                            Carpeta Digital / Legajo
                          </h4>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            CDP, Facturas KuDE, Remisiones, Actas, Constancias y Adendas.
                          </p>
                        </div>

                        <input
                          ref={legajoFileInputRef}
                          type="file"
                          accept=".pdf,image/jpeg,image/png,image/webp,.doc,.docx,.xls,.xlsx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                          onChange={handleLegajoFileSelect}
                          className="hidden"
                        />

                        <button
                          type="button"
                          disabled={uploadingLegajo}
                          onClick={handleTriggerLegajoFilePicker}
                          className="h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-950 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Subir Documento</span>
                        </button>
                      </div>

                      {legajoError && (
                        <div className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-lg flex items-center justify-between gap-2 text-[11px] font-medium text-red-700 dark:text-red-200">
                          <span className="flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{legajoError}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setLegajoError(null)}
                            className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {showLegajoUploadPanel && legajoFile && (
                        <div className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-700 rounded-lg p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                              Adjuntar archivo al legajo
                            </p>
                            <button
                              type="button"
                              disabled={uploadingLegajo}
                              onClick={resetLegajoUpload}
                              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer disabled:opacity-50"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-2 p-2 bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 rounded-lg">
                            <div className="flex items-center gap-2 min-w-0">
                              <Paperclip className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                                  {legajoFile.name}
                                </p>
                                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {formatBytesCompact(legajoFile.size)}
                                  {legajoFile.type.startsWith('image/')
                                    ? ' · Se optimizará a WebP'
                                    : ''}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={uploadingLegajo}
                              onClick={handleTriggerLegajoFilePicker}
                              className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline underline-offset-2 disabled:opacity-50 cursor-pointer shrink-0 whitespace-nowrap"
                            >
                              Cambiar archivo
                            </button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Categoría *
                              </label>
                              <select
                                value={legajoCategoria}
                                onChange={(e) =>
                                  setLegajoCategoria(e.target.value as CategoriaLegajoContrato)
                                }
                                className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 outline-none cursor-pointer"
                              >
                                {CATEGORIAS_LEGAJO_CONTRATO.map((cat) => (
                                  <option key={cat} value={cat}>
                                    {cat}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[10px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Nota breve (opcional)
                              </label>
                              <input
                                type="text"
                                value={legajoNota}
                                onChange={(e) => setLegajoNota(e.target.value)}
                                maxLength={240}
                                placeholder="Ej: CDP N.º 142 · Verificado"
                                className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 outline-none"
                              />
                            </div>
                          </div>

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={uploadingLegajo}
                              onClick={resetLegajoUpload}
                              className="h-7 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={uploadingLegajo || !legajoFile}
                              onClick={() => void handleUploadLegajoDoc(c)}
                              className="h-7 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-950 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              {uploadingLegajo ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Upload className="w-3.5 h-3.5" />
                              )}
                              <span>{uploadingLegajo ? 'Subiendo...' : 'Guardar en Legajo'}</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {categoriasPresentes.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setFiltroCategoriaLegajo('Todas')}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors cursor-pointer ${
                              filtroCategoriaLegajo === 'Todas'
                                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            Todas ({legajoDocs.length})
                          </button>
                          {categoriasPresentes.map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setFiltroCategoriaLegajo(cat)}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors cursor-pointer ${
                                filtroCategoriaLegajo === cat
                                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {cat}
                            </button>
                          ))}
                        </div>
                      )}

                      {docsFiltrados.length === 0 ? (
                        <div className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-lg py-6 px-4 text-center space-y-1.5">
                          <FolderOpen className="w-6 h-6 text-slate-300 dark:text-slate-600 mx-auto" />
                          <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                            {legajoDocs.length === 0
                              ? 'Aún no hay documentos cargados en el legajo de este contrato.'
                              : 'No hay documentos en la categoría seleccionada.'}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Usá &ldquo;+ Subir Documento&rdquo; para adjuntar CDP, KuDE, remisiones, actas o constancias.
                          </p>
                        </div>
                      ) : (
                        <div className="max-h-72 overflow-y-auto bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800/80">
                          {docsFiltrados.map((item) => {
                            const isImg = item.mimeType.startsWith('image/');
                            const isSheet =
                              item.mimeType.includes('spreadsheet') ||
                              item.mimeType.includes('excel') ||
                              /\.(xlsx?|csv)$/i.test(item.nombre);
                            const isAnalyzingThis = analyzingLegajoDocId === item.id;
                            const isInActiveChatContext =
                              activeLegajoDocByContrato[c.id]?.docId === item.id;

                            return (
                              <div
                                key={item.id}
                                className={`p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors ${
                                  isInActiveChatContext
                                    ? 'bg-slate-100/80 dark:bg-slate-800/60'
                                    : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                                }`}
                              >
                                <div className="flex items-start gap-2 min-w-0">
                                  <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                                    {isImg ? (
                                      <ImageIcon className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                                    ) : isSheet ? (
                                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                    ) : (
                                      <FileText className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                                    )}
                                  </div>
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                                        {item.categoria}
                                      </span>
                                      {isInActiveChatContext && (
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 text-[9px] font-semibold">
                                          <Sparkles className="w-2.5 h-2.5" />
                                          En contexto IA
                                        </span>
                                      )}
                                      <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                        {item.fechaSubida ? formatFechaDisplay(item.fechaSubida) : '—'}
                                        {item.sizeBytes > 0 ? ` · ${formatBytesCompact(item.sizeBytes)}` : ''}
                                      </span>
                                    </div>
                                    <p
                                      className="text-xs font-medium text-slate-900 dark:text-white truncate"
                                      title={item.nombre}
                                    >
                                      {item.nombre}
                                    </p>
                                    {item.nota && (
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                        {item.nota}
                                      </p>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1 shrink-0 sm:justify-end">
                                  <button
                                    type="button"
                                    disabled={sendingUocChat || analyzingLegajoDocId !== null}
                                    onClick={() => void handleAnalizarDocLegajo(c, item)}
                                    className={`h-7 px-2 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap border ${
                                      isInActiveChatContext
                                        ? 'bg-slate-900 hover:bg-slate-800 text-white border-slate-900 dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 dark:border-slate-100'
                                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100'
                                    }`}
                                    title="Analizar este documento con el Asistente IA UOC y mantenerlo en contexto"
                                  >
                                    {isAnalyzingThis ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Sparkles className="w-3.5 h-3.5" />
                                    )}
                                    <span>{isAnalyzingThis ? 'Analizando...' : 'Analizar'}</span>
                                  </button>

                                  {item.escritoDocId && onNavigateEscritos && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onNavigateEscritos({
                                          ...buildContractAiDraftPayload(c),
                                          initialEscritoDocId: item.escritoDocId,
                                        })
                                      }
                                      className="h-7 px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                                      title="Abrir y editar este escrito en el Editor de Escritos"
                                    >
                                      <Edit3 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                                      <span>Editar</span>
                                    </button>
                                  )}

                                  {item.url && (
                                    <a
                                      href={item.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="h-7 px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                                      title="Ver o descargar documento PDF"
                                    >
                                      <Eye className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                                      <span>Ver</span>
                                    </a>
                                  )}

                                  {confirmDeleteLegajoDocId === item.id ? (
                                    <div className="inline-flex items-center gap-1 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-0.5 h-7">
                                      <button
                                        type="button"
                                        disabled={deletingLegajoDocId === item.id}
                                        onClick={() => void handleDeleteLegajoDoc(c, item)}
                                        className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 hover:bg-red-50 dark:hover:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/60 text-[10px] font-medium cursor-pointer disabled:opacity-50"
                                      >
                                        {deletingLegajoDocId === item.id ? '...' : 'Confirmar'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={deletingLegajoDocId === item.id}
                                        onClick={() => setConfirmDeleteLegajoDocId(null)}
                                        className="px-1.5 py-0.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-[10px] font-medium cursor-pointer"
                                      >
                                        Cancelar
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteLegajoDocId(item.id)}
                                      className="h-7 px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/30 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-300 hover:border-red-200 dark:hover:border-red-800/60 text-[11px] font-medium inline-flex items-center transition-colors cursor-pointer"
                                      title="Eliminar documento del legajo"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Pestaña Secundaria Izquierda: Ejecución y Adendas (20%) + Órdenes/Facturas */}
                  {detailTab === 'ejecucion' && (
                    <div className="p-4 bg-slate-50/50 dark:bg-slate-900/40 space-y-3">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                            Ejecutado: {formatGs(montoEjecutado)}{' '}
                            <span className="font-medium text-slate-500 dark:text-slate-400">
                              ({porcentajeEjecutado.toFixed(1)}%)
                            </span>
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                            Saldo: {formatGs(saldoDisponible)}
                          </span>
                        </div>
                        <div className="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${
                              porcentajeEjecutado >= 100
                                ? 'bg-red-600'
                                : alerta80
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-600'
                            }`}
                            style={{ width: `${porcentajeBarra}%` }}
                          />
                        </div>
                      </div>

                      <div className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                            Calculadora de Adenda (Tope 20%)
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            Total máx. con adenda:{' '}
                            <strong className="text-slate-800 dark:text-slate-200">
                              {formatGs(montoAdjudicadoVal + topeAdenda20)}
                            </strong>
                          </p>
                        </div>
                        <div className="sm:text-right shrink-0">
                          <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 block">
                            Ampliable (20%)
                          </span>
                          <span className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                            {formatGs(topeAdenda20)}
                          </span>
                        </div>
                      </div>

                      {alerta80 && (
                        <div className="bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-800/70 rounded-lg p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-start gap-2 text-[11px] text-amber-950 dark:text-amber-100">
                            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                            <span>
                              <strong>Alerta {porcentajeEjecutado.toFixed(1)}%:</strong> evaluar Adenda hasta {formatGs(topeAdenda20)} o nuevo llamado.
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={checkingWaContractId === c.id}
                            onClick={() =>
                              void handleClickWhatsApp(c, sem, {
                                titleSuffix: 'Alerta Adenda 80% UOC',
                                customMessage: buildAdendaWhatsAppText(
                                  c,
                                  montoEjecutado,
                                  porcentajeEjecutado,
                                  saldoDisponible,
                                  topeAdenda20
                                ),
                              })
                            }
                            className="h-7 px-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-[11px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors whitespace-nowrap"
                          >
                            {checkingWaContractId === c.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <MessageCircle className="w-3 h-3" />
                            )}
                            <span>Alertar WA</span>
                          </button>
                        </div>
                      )}

                      {/* Registrar Orden de Compra / Factura Ejecutada (2 filas equilibradas) */}
                      <div className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
                        <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          Registrar Orden de Compra / Trabajo o Factura Ejecutada
                        </p>
                        {ordenErrorByContrato[c.id] && (
                          <p className="text-[11px] font-medium text-red-700 dark:text-red-200 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-lg px-2.5 py-1.5">
                            {ordenErrorByContrato[c.id]}
                          </p>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                          <div className="sm:col-span-7">
                            <label className="block text-[10px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Concepto *
                            </label>
                            <input
                              type="text"
                              value={draft.concepto}
                              onChange={(e) =>
                                updateOrdenDraft(c.id, { concepto: e.target.value })
                              }
                              placeholder="Ej: Provisión mes octubre"
                              className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 outline-none"
                            />
                          </div>
                          <div className="sm:col-span-5">
                            <label className="block text-[10px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              N.º Factura / Orden *
                            </label>
                            <input
                              type="text"
                              value={draft.numeroFacturaOrden}
                              onChange={(e) =>
                                updateOrdenDraft(c.id, { numeroFacturaOrden: e.target.value })
                              }
                              placeholder="001-001-0004521"
                              className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 outline-none"
                            />
                          </div>

                          <div className="sm:col-span-4">
                            <label className="block text-[10px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Fecha *
                            </label>
                            <input
                              type="date"
                              value={draft.fecha}
                              onChange={(e) =>
                                updateOrdenDraft(c.id, { fecha: e.target.value })
                              }
                              className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 outline-none"
                            />
                          </div>
                          <div className="sm:col-span-5">
                            <label className="block text-[10px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Monto (Gs.) *
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={draft.monto}
                              onChange={(e) =>
                                updateOrdenDraft(c.id, {
                                  monto: formatMontoInput(e.target.value),
                                })
                              }
                              placeholder="15.000.000"
                              className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 outline-none tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <button
                              type="button"
                              disabled={savingOrdenContratoId === c.id}
                              onClick={() => void handleAgregarOrdenEjecucion(c)}
                              className="w-full h-[32px] px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-950 text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                              title="Agregar orden ejecutada"
                            >
                              {savingOrdenContratoId === c.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Plus className="w-3.5 h-3.5" />
                              )}
                              <span>Agregar</span>
                            </button>
                          </div>
                        </div>
                      </div>

                      {ordenes.length === 0 ? (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center py-2">
                          Aún no hay órdenes de compra ni facturas registradas para este contrato.
                        </p>
                      ) : (
                        <div className="max-h-56 overflow-y-auto overflow-x-auto bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-lg">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900">
                              <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                <th className="py-2 px-2.5 font-semibold">Fecha</th>
                                <th className="py-2 px-2.5 font-semibold">N.º Factura</th>
                                <th className="py-2 px-2.5 font-semibold">Concepto</th>
                                <th className="py-2 px-2.5 font-semibold text-right">Monto</th>
                                <th className="py-2 px-2 font-semibold text-center w-10"></th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                              {ordenes.map((ord) => (
                                <tr key={ord.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                                  <td className="py-2 px-2.5 whitespace-nowrap text-slate-600 dark:text-slate-300 tabular-nums">
                                    {formatFechaDisplay(ord.fecha)}
                                  </td>
                                  <td className="py-2 px-2.5 font-mono font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                    {ord.numeroFacturaOrden}
                                  </td>
                                  <td className="py-2 px-2.5 text-slate-800 dark:text-slate-200">
                                    {ord.concepto}
                                  </td>
                                  <td className="py-2 px-2.5 text-right font-semibold text-slate-900 dark:text-white whitespace-nowrap tabular-nums">
                                    {formatGs(ord.monto)}
                                  </td>
                                  <td className="py-2 px-2 text-center">
                                    <button
                                      type="button"
                                      disabled={savingOrdenContratoId === c.id}
                                      onClick={() => void handleEliminarOrdenEjecucion(c, ord.id)}
                                      className="p-1 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer disabled:opacity-50"
                                      title="Eliminar orden/factura"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Pestaña 3: Semáforo Pre-Pago Anti-Rechazo (Vinculado al RUC y Órdenes del Contrato) */}
                  {detailTab === 'semaforo' && (
                    <div className="p-4 bg-slate-50/50 dark:bg-slate-900/40 space-y-3">
                      {/* Cabecera del Semáforo Pre-Pago */}
                      <div className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div
                              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                                semPrePagoEval.expedienteListoSinObservacion
                                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                                  : semPrePagoEval.expedienteListoConObservacion
                                    ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                                    : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                              }`}
                            >
                              {semPrePagoEval.expedienteListo ? (
                                <ShieldCheck className="w-4 h-4" />
                              ) : (
                                <ShieldAlert className="w-4 h-4" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                                Semáforo Pre-Pago Anti-Rechazo (Control UOC)
                              </h4>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                Control obligatorio antes de remitir el legajo a Tesorería ({semPrePagoEval.totalAprobados}/4 verificados
                                {semPrePagoEval.control1ConObservacion ? ' · observación en DNCP/RUPE' : ''}).
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wide border ${
                              semPrePagoEval.expedienteListoSinObservacion
                                ? 'bg-emerald-600 text-white border-emerald-700'
                                : semPrePagoEval.expedienteListoConObservacion
                                  ? 'bg-amber-500 dark:bg-amber-600 text-white border-amber-600 dark:border-amber-700'
                                  : 'bg-red-600 text-white border-red-700'
                            }`}
                          >
                            {semPrePagoEval.expedienteListoSinObservacion ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {semPrePagoEval.expedienteListoSinObservacion
                                ? '4/4 COMPLETADO — LISTO PARA TESORERÍA'
                                : semPrePagoEval.expedienteListoConObservacion
                                  ? '4/4 VERIFICADOS (CON OBSERVACIÓN DNCP/RUPE)'
                                  : 'INCOMPLETO · RIESGO DE RECHAZO'}
                            </span>
                          </span>

                          <button
                            type="button"
                            disabled={semPrePagoEval.faltantes.length === 0}
                            onClick={() =>
                              void handleReclamarFaltantesPrePago(
                                c,
                                semPrePagoData,
                                semPrePagoEval.faltantes
                              )
                            }
                            className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 dark:disabled:text-slate-500 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                          >
                            <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>Reclamar faltantes por WhatsApp</span>
                          </button>
                        </div>
                      </div>

                      {/* 4 Controles Obligatorios vinculados al Contrato */}
                      <div className="space-y-2.5">
                        {/* 1. Estado DNCP / RUPE Habilitado (RUC vinculado automáticamente) */}
                        <div
                          className={`rounded-xl border p-3 space-y-2 ${
                            semPrePagoEval.control1SinObservacion
                              ? 'bg-emerald-50/40 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/70'
                              : semPrePagoEval.control1ConObservacion
                                ? 'bg-amber-50/50 dark:bg-amber-950/25 border-amber-300 dark:border-amber-800/70'
                                : 'bg-white dark:bg-[#121824] border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                                  semPrePagoEval.control1SinObservacion
                                    ? 'bg-emerald-600 text-white'
                                    : semPrePagoEval.control1ConObservacion
                                      ? 'bg-amber-500 text-white'
                                      : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                1
                              </span>
                              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                                Estado DNCP / RUPE Habilitado
                              </span>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0 ${
                                semPrePagoEval.control1SinObservacion
                                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                  : semPrePagoEval.control1ConObservacion
                                    ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                                    : 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800/70'
                              }`}
                            >
                              {semPrePagoEval.control1SinObservacion
                                ? 'Aprobado'
                                : semPrePagoEval.control1ConObservacion
                                  ? 'Verificado con observación'
                                  : semPrePagoData.dncpStatus?.tipo === 'inhabilitado'
                                    ? 'Inhabilitado'
                                    : 'Pendiente'}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={semPrePagoData.rucValidado || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSemaforoLocalByContrato((prev) => ({
                                  ...prev,
                                  [c.id]: {
                                    ...semPrePagoData,
                                    rucValidado: val,
                                    dncpStatus: null,
                                  },
                                }));
                                if (semaforoDncpFeedbackByContrato[c.id]) {
                                  setSemaforoDncpFeedbackByContrato((prev) => {
                                    const next = { ...prev };
                                    delete next[c.id];
                                    return next;
                                  });
                                }
                              }}
                              onBlur={() =>
                                void persistSemaforoPrePago(c.id, getSemaforoPrePagoForContrato(c))
                              }
                              placeholder="RUC del proveedor (Ej: 80012345-6)"
                              className="flex-1 min-w-0 box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 outline-none"
                            />
                            <button
                              type="button"
                              disabled={semaforoDncpLoadingId === c.id}
                              onClick={() => void handleValidarDncpSemaforo(c)}
                              className="h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-950 text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                            >
                              {semaforoDncpLoadingId === c.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Landmark className="w-3.5 h-3.5" />
                              )}
                              <span>Validar ahora</span>
                            </button>
                          </div>

                          {semaforoDncpFeedbackByContrato[c.id] && (
                            <p className="text-[11px] font-medium text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-lg px-2.5 py-1.5">
                              {semaforoDncpFeedbackByContrato[c.id]}
                            </p>
                          )}

                          {semPrePagoData.dncpStatus && (
                            <div
                              className={`rounded-lg border p-2.5 space-y-1 text-[11px] ${
                                semPrePagoData.dncpStatus.tipo === 'habilitado_rupe'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-950 dark:text-emerald-100'
                                  : semPrePagoData.dncpStatus.tipo === 'no_rupe'
                                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800/70 text-amber-950 dark:text-amber-100'
                                    : semPrePagoData.dncpStatus.tipo === 'inhabilitado'
                                      ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-950 dark:text-red-100'
                                      : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    semPrePagoData.dncpStatus.tipo === 'habilitado_rupe'
                                      ? 'bg-emerald-600 text-white'
                                      : semPrePagoData.dncpStatus.tipo === 'no_rupe'
                                        ? 'bg-amber-600 text-white'
                                        : semPrePagoData.dncpStatus.tipo === 'inhabilitado'
                                          ? 'bg-red-600 text-white'
                                          : 'bg-slate-600 text-white'
                                  }`}
                                >
                                  {semPrePagoData.dncpStatus.estadoTexto}
                                </span>
                                <span className="font-mono text-[10px] font-semibold">
                                  RUC {semPrePagoData.dncpStatus.rucConsultado}
                                </span>
                              </div>
                              {semPrePagoData.dncpStatus.razonSocial && (
                                <p className="font-semibold">{semPrePagoData.dncpStatus.razonSocial}</p>
                              )}
                              <p className="leading-snug opacity-90">{semPrePagoData.dncpStatus.motivo}</p>
                            </div>
                          )}
                        </div>

                        {/* 2. Factura Electrónica KuDE / SIFEN verificada (vinculada a Órdenes del Contrato) */}
                        <div
                          className={`rounded-xl border p-3 space-y-2 ${
                            semPrePagoEval.control2Ok
                              ? 'bg-emerald-50/40 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/70'
                              : 'bg-white dark:bg-[#121824] border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                                  semPrePagoEval.control2Ok
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                2
                              </span>
                              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                                Factura Electrónica KuDE / SIFEN verificada
                              </span>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={semPrePagoData.sifenVerificada}
                              onClick={() =>
                                void persistSemaforoPrePago(c.id, {
                                  ...semPrePagoData,
                                  sifenVerificada: !semPrePagoData.sifenVerificada,
                                })
                              }
                              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ${
                                semPrePagoData.sifenVerificada
                                  ? 'bg-emerald-600'
                                  : 'bg-slate-300 dark:bg-slate-700'
                              }`}
                              title="Marcar KuDE / SIFEN como verificada"
                            >
                              <span
                                className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 ${
                                  semPrePagoData.sifenVerificada ? 'translate-x-6' : 'translate-x-1'
                                }`}
                              />
                            </button>
                          </div>

                          {ordenes.length > 0 && (
                            <div>
                              <label className="block text-[10px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Vincular con orden / factura registrada del contrato ({ordenes.length})
                              </label>
                              <select
                                value={semPrePagoData.ordenIdVinculada || ''}
                                onChange={(e) => {
                                  const selectedOrdId = e.target.value;
                                  const ordMatch = ordenes.find((o) => o.id === selectedOrdId);
                                  void persistSemaforoPrePago(c.id, {
                                    ...semPrePagoData,
                                    ordenIdVinculada: selectedOrdId,
                                    facturaNumero: ordMatch
                                      ? ordMatch.numeroFacturaOrden || semPrePagoData.facturaNumero
                                      : semPrePagoData.facturaNumero,
                                  });
                                }}
                                className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 outline-none cursor-pointer"
                              >
                                <option value="">Seleccionar orden / factura del contrato...</option>
                                {ordenes.map((o) => (
                                  <option key={o.id} value={o.id}>
                                    {o.numeroFacturaOrden || 'Sin N.º'} · {o.concepto} ({formatGs(o.monto)})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <div>
                            <label className="block text-[10px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              N.º de Factura Electrónica *
                            </label>
                            <input
                              type="text"
                              value={semPrePagoData.facturaNumero}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSemaforoLocalByContrato((prev) => ({
                                  ...prev,
                                  [c.id]: {
                                    ...semPrePagoData,
                                    facturaNumero: val,
                                  },
                                }));
                              }}
                              onBlur={() =>
                                void persistSemaforoPrePago(c.id, getSemaforoPrePagoForContrato(c))
                              }
                              placeholder="Ej: 001-001-0004521"
                              className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 outline-none"
                            />
                          </div>

                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {semPrePagoEval.control2Ok
                              ? `Comprobante ${semPrePagoData.facturaNumero.trim()} verificado en SIFEN.`
                              : semPrePagoData.sifenVerificada && !semPrePagoData.facturaNumero.trim()
                                ? 'Ingresá o vinculá el N.º de factura electrónica para completar este control.'
                                : 'Activá el control tras validar el KuDE y su CDC en el portal SIFEN.'}
                          </p>
                        </div>

                        {/* 3. Certificado de Cumplimiento Tributario (CCT) vigente */}
                        <div
                          className={`rounded-xl border p-3 space-y-2 ${
                            semPrePagoEval.cctVencido
                              ? 'bg-red-50/60 dark:bg-red-950/30 border-red-300 dark:border-red-800'
                              : semPrePagoEval.control3Ok
                                ? 'bg-emerald-50/40 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/70'
                                : 'bg-white dark:bg-[#121824] border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                                  semPrePagoEval.cctVencido
                                    ? 'bg-red-600 text-white'
                                    : semPrePagoEval.control3Ok
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                3
                              </span>
                              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                                Certificado de Cumplimiento Tributario (CCT) vigente
                              </span>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={semPrePagoData.cctMarcado}
                              onClick={() =>
                                void persistSemaforoPrePago(c.id, {
                                  ...semPrePagoData,
                                  cctMarcado: !semPrePagoData.cctMarcado,
                                })
                              }
                              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ${
                                semPrePagoData.cctMarcado
                                  ? 'bg-emerald-600'
                                  : 'bg-slate-300 dark:bg-slate-700'
                              }`}
                              title="Marcar CCT como verificado"
                            >
                              <span
                                className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 ${
                                  semPrePagoData.cctMarcado ? 'translate-x-6' : 'translate-x-1'
                                }`}
                              />
                            </button>
                          </div>

                          <div>
                            <label className="block text-[10px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Fecha de vencimiento del CCT *
                            </label>
                            <input
                              type="date"
                              value={semPrePagoData.cctVencimiento}
                              onChange={(e) =>
                                void persistSemaforoPrePago(c.id, {
                                  ...semPrePagoData,
                                  cctVencimiento: e.target.value,
                                })
                              }
                              className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 outline-none"
                            />
                          </div>

                          {semPrePagoEval.cctVencido && (
                            <div className="flex items-center gap-1.5 bg-red-100 dark:bg-red-950/60 border border-red-300 dark:border-red-800 text-red-900 dark:text-red-200 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold">
                              <AlertTriangle className="w-3.5 h-3.5 text-red-700 dark:text-red-400 shrink-0" />
                              <span>
                                ALERTA: CCT VENCIDO hace {Math.abs(semPrePagoEval.diasCct as number)}{' '}
                                {Math.abs(semPrePagoEval.diasCct as number) === 1 ? 'día' : 'días'} (
                                {formatFechaDisplay(semPrePagoData.cctVencimiento)}). Rechazo seguro en Tesorería.
                              </span>
                            </div>
                          )}

                          {semPrePagoEval.cctProximoVencer && (
                            <div className="flex items-center gap-1.5 bg-amber-100 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-200 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold">
                              <Clock className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
                              <span>
                                ALERTA: El CCT vence{' '}
                                {semPrePagoEval.diasCct === 0
                                  ? 'HOY'
                                  : `en ${semPrePagoEval.diasCct} ${
                                      semPrePagoEval.diasCct === 1 ? 'día' : 'días'
                                    }`}{' '}
                                (&lt; 7 días). Solicitar renovación preventiva al proveedor.
                              </span>
                            </div>
                          )}

                          {!semPrePagoEval.cctVencido && !semPrePagoEval.cctProximoVencer && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {semPrePagoEval.control3Ok
                                ? `CCT vigente hasta el ${formatFechaDisplay(semPrePagoData.cctVencimiento)} (${semPrePagoEval.diasCct} días restantes).`
                                : 'Activá el control y cargá la fecha de vencimiento del CCT DNIT.'}
                            </p>
                          )}
                        </div>

                        {/* 4. Constancia IPS / REPSE y Acta de Conformidad firmada */}
                        <div
                          className={`rounded-xl border p-3 space-y-2 ${
                            semPrePagoEval.control4Ok
                              ? 'bg-emerald-50/40 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/70'
                              : 'bg-white dark:bg-[#121824] border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                                  semPrePagoEval.control4Ok
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                4
                              </span>
                              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                                Constancia IPS / REPSE y Acta de Conformidad firmada
                              </span>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={semPrePagoData.ipsRepseActaVerificada}
                              onClick={() =>
                                void persistSemaforoPrePago(c.id, {
                                  ...semPrePagoData,
                                  ipsRepseActaVerificada: !semPrePagoData.ipsRepseActaVerificada,
                                })
                              }
                              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ${
                                semPrePagoData.ipsRepseActaVerificada
                                  ? 'bg-emerald-600'
                                  : 'bg-slate-300 dark:bg-slate-700'
                              }`}
                              title="Marcar Constancia IPS / REPSE y Acta de Conformidad como verificadas"
                            >
                              <span
                                className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 ${
                                  semPrePagoData.ipsRepseActaVerificada
                                    ? 'translate-x-6'
                                    : 'translate-x-1'
                                }`}
                              />
                            </button>
                          </div>

                          <div className="bg-slate-50/90 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 rounded-lg p-2.5 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                            <p className="font-semibold text-slate-800 dark:text-slate-200">
                              Checklist del legajo adjunto ({docsConstanciasLegajoCount}{' '}
                              {docsConstanciasLegajoCount === 1 ? 'constancia/acta' : 'constancias/actas'} cargadas en Legajo):
                            </p>
                            <p>• Constancia vigente de no adeudar aportes al IPS.</p>
                            <p>• Constancia de cumplimiento laboral / REPSE (MTESS).</p>
                            <p>• Acta de Recepción / Conformidad suscripta por el Administrador de Contrato.</p>
                          </div>

                          <p className="text-[11px]">
                            {semPrePagoEval.control4Ok ? (
                              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                Documentación previsional, laboral y de conformidad verificada.
                              </span>
                            ) : (
                              <span className="text-slate-500 dark:text-slate-400">
                                Pendiente confirmar IPS, REPSE y Acta de Conformidad firmada.
                              </span>
                            )}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* COLUMNA DERECHA (6 cols): Asistente IA UOC Fijo en Pantalla (estilo Abogado) */}
          {selectedContrato && (() => {
            const c = selectedContrato;
            const chatMessages = activeUocChatMessages;

            return (
              <section className="lg:col-span-6 lg:sticky lg:top-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121824]/95 p-4 flex flex-col gap-3 min-h-[540px] max-h-[760px]">
                {/* Header del Chat IA UOC */}
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800/90 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                      <Bot className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h5 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100 truncate">
                        Asistente IA UOC
                      </h5>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {c.proveedor} · {c.numeroContrato} · {legajoDocs.length}{' '}
                        {legajoDocs.length === 1 ? 'doc' : 'docs'} en legajo
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <VoiceDocumentButton
                      modulo="contratos"
                      rubro="Sector Público UOC"
                      contexto={buildContractAiDraftPayload(c).summaryText}
                      contextType="contrato"
                      mode="draft"
                      compact
                      label="Dictar Borrador"
                      title="Dictar por voz para redactar un memo, nota, adenda o acta UOC con los datos de este contrato"
                      contextTitle={`${c.proveedor} · ${c.numeroContrato}`}
                      disabled={sendingUocChat}
                      onResult={(res) => {
                        const nowIso = new Date().toISOString();
                        const userMsg: UocChatMessage = {
                          id: `uoc_u_${Date.now()}`,
                          role: 'user',
                          content: `[Dictado por voz] ${res.transcript}`,
                          createdAtIso: nowIso,
                        };
                        const aiMsg: UocChatMessage = {
                          id: `uoc_a_${Date.now() + 1}`,
                          role: 'assistant',
                          content: res.documentText || res.processedText || res.transcript,
                          createdAtIso: new Date().toISOString(),
                        };
                        const prevMsgs = uocChatByContrato[c.id] || [];
                        persistUocChatMessages(c.id, [...prevMsgs, userMsg, aiMsg]);
                        setUocChatError(null);
                      }}
                      onError={(msg) => setUocChatError(msg)}
                    />
                    <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-medium text-slate-700 dark:text-slate-300">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                      <span>Ley 7021/2022</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setConfirmClearUocChat((prev) => !prev)}
                      disabled={sendingUocChat || chatMessages.length === 0}
                      className="px-2 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 dark:bg-slate-900 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-300 text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                      title="Limpiar historial del chat de este contrato"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Limpiar</span>
                    </button>
                  </div>
                </div>

                {confirmClearUocChat && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-800 dark:text-slate-200 shrink-0">
                    <span className="font-medium">¿Vaciar el historial del chat para este contrato?</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmClearUocChat(false)}
                        className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 text-[11px] font-medium cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleClearUocChat(c.id)}
                        className="px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-950 text-[11px] font-semibold cursor-pointer"
                      >
                        Confirmar
                      </button>
                    </div>
                  </div>
                )}

                {/* Banda discreta de contexto vinculado en segundo plano */}
                <div className="space-y-1.5 shrink-0">
                  <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 flex items-center justify-between gap-2">
                    <span className="truncate">
                      Contexto en segundo plano: ficha del contrato, saldo/adenda 20%, órdenes y{' '}
                      <strong className="text-slate-800 dark:text-slate-200 font-medium">
                        {legajoDocs.length} {legajoDocs.length === 1 ? 'documento' : 'documentos'} del legajo
                      </strong>
                      .
                    </span>
                  </div>

                  {activeLegajoDocByContrato[c.id] && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-slate-900/5 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 text-[11px] text-slate-800 dark:text-slate-200 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <Sparkles className="w-3.5 h-3.5 text-slate-700 dark:text-slate-200 shrink-0" />
                        <span className="truncate">
                          Documento activo:{' '}
                          <strong className="font-semibold">
                            [{activeLegajoDocByContrato[c.id]?.categoria}] {activeLegajoDocByContrato[c.id]?.nombre}
                          </strong>
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setActiveLegajoDocByContrato((prev) => ({ ...prev, [c.id]: null }))
                        }
                        className="p-0.5 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer shrink-0"
                        title="Quitar documento del contexto activo"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {uocChatError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 dark:border-red-800/80 dark:bg-red-950/50 px-3 py-2 flex items-start justify-between gap-2 text-xs text-red-700 dark:text-red-200 shrink-0">
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span className="break-words">{uocChatError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setUocChatError(null)}
                      className="p-0.5 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Historial de Mensajes del Contrato */}
                <div
                  ref={uocChatScrollRef}
                  className="flex-1 overflow-y-auto space-y-3 pr-1 min-h-[240px]"
                >
                  {chatMessages.length === 0 ? (
                    <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center px-4 py-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
                      <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center mb-2.5">
                        <Sparkles className="w-4 h-4" />
                      </div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Asistente Técnico UOC del Contrato
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 max-w-sm leading-relaxed">
                        Consultá sobre vencimientos, saldo, tocá &ldquo;Analizar&rdquo; en cualquier archivo del legajo o elegí una sugerencia abajo para redactar notas, memos, adendas (20%) o actas de recepción.
                      </p>
                    </div>
                  ) : (
                    chatMessages.map((msg) => {
                      const isUser = msg.role === 'user';
                      const isCopied = copiedUocMsgId === msg.id;
                      const isSavingPdf = savingUocMsgId === msg.id;
                      const isSavedInLegajo = Boolean(savedUocMsgIds[msg.id]);

                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                        >
                          <div
                            className={`max-w-[94%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed border ${
                              isUser
                                ? 'bg-slate-900 border-slate-900 text-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100'
                                : 'bg-slate-50 border-slate-200 text-slate-800 dark:bg-slate-900/90 dark:border-slate-800 dark:text-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                              <span
                                className={`text-[10px] font-bold uppercase tracking-wider ${
                                  isUser
                                    ? 'text-slate-300 dark:text-slate-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {isUser ? 'UOC' : 'O.L.G.A. Asistente UOC'}
                              </span>
                            </div>

                            <div className="whitespace-pre-wrap break-words">{msg.content}</div>

                            {!isUser && (
                              <div className="mt-2.5 pt-2 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isSavingPdf || savingUocMsgId !== null}
                                  onClick={() => void handleGuardarBorradorIAEnLegajo(c, msg)}
                                  className={`px-2 py-1 rounded-md text-[10px] font-medium inline-flex items-center gap-1 border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                    isSavedInLegajo
                                      ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-slate-900 hover:bg-slate-800 text-white border-slate-900 dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 dark:border-slate-100'
                                  }`}
                                  title="Generar PDF con membrete institucional y guardar en el Legajo de este contrato"
                                >
                                  {isSavingPdf ? (
                                    <>
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                      <span>Guardando PDF...</span>
                                    </>
                                  ) : isSavedInLegajo ? (
                                    <>
                                      <Check className="w-3 h-3" />
                                      <span>Guardado en Legajo</span>
                                    </>
                                  ) : (
                                    <>
                                      <FolderOpen className="w-3 h-3" />
                                      <span>Guardar en Legajo</span>
                                    </>
                                  )}
                                </button>

                                {onNavigateEscritos && (
                                  <button
                                    type="button"
                                    onClick={() => handleAbrirBorradorIAEnEditor(c, msg)}
                                    className="px-2 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-[#121824] dark:hover:bg-slate-800 dark:border-slate-700 text-[10px] font-medium dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
                                    title="Abrir este borrador directamente en el Editor de Escritos"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    <span>Abrir en Editor</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => void handleCopyUocChatText(msg.id, msg.content)}
                                  className="px-2 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-[#121824] dark:hover:bg-slate-800 dark:border-slate-700 text-[10px] font-medium dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
                                  title="Copiar texto al portapapeles"
                                >
                                  {isCopied ? (
                                    <>
                                      <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                      <span className="text-emerald-700 dark:text-emerald-300">Copiado</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" />
                                      <span>Copiar</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}

                  {sendingUocChat && (
                    <div className="flex items-start">
                      <div className="rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 inline-flex items-center gap-2">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-600 dark:text-slate-300" />
                        <span>Analizando contrato y legajo UOC (Ley N.º 7021/2022)...</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Botones Rápidos de Sugerencias (Autocompletado) + Input Vacío al Inicio */}
                <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800/80 space-y-2 shrink-0">
                  <div className="flex flex-wrap gap-1.5">
                    {UOC_CHAT_QUICK_SUGGESTIONS.map((sug) => (
                      <button
                        key={sug.label}
                        type="button"
                        disabled={sendingUocChat}
                        onClick={() => {
                          setUocChatInput(sug.prompt);
                          uocChatInputRef.current?.focus();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800 dark:border-slate-700 text-[11px] font-medium dark:text-slate-200 cursor-pointer transition-colors disabled:opacity-50"
                      >
                        {sug.label}
                      </button>
                    ))}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSendUocChat(c);
                    }}
                    className="flex items-end gap-2"
                  >
                    <VoiceDocumentButton
                      modulo="contratos"
                      rubro="Sector Público UOC"
                      contexto={buildContractAiDraftPayload(c).summaryText}
                      contextType="contrato"
                      mode="transcribe"
                      compact
                      allowFileFallback
                      title="Dictar consulta o instrucción por voz al Asistente IA UOC"
                      contextTitle={`${c.proveedor} · ${c.numeroContrato}`}
                      disabled={sendingUocChat}
                      onResult={(res) => {
                        const dictated = (res.transcript || res.documentText || '').trim();
                        if (dictated) {
                          void handleSendUocChat(c, dictated);
                        }
                      }}
                      onError={(msg) => setUocChatError(msg)}
                    />
                    <textarea
                      ref={uocChatInputRef}
                      rows={2}
                      value={uocChatInput}
                      onChange={(e) => setUocChatInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSendUocChat(c);
                        }
                      }}
                      placeholder="Consultá, dictá por voz o elegí una sugerencia arriba..."
                      className="flex-1 box-border rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/90 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 outline-none resize-none leading-relaxed"
                    />
                    <button
                      type="submit"
                      disabled={sendingUocChat || !uocChatInput.trim()}
                      className="h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white disabled:opacity-45 text-white dark:text-slate-950 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0"
                    >
                      {sendingUocChat ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>Enviar</span>
                    </button>
                  </form>
                </div>
              </section>
            );
          })()}
        </div>
      )}

      {/* Modal de Exportación e Impresión de Informe Mensual */}
      {mostrarInformeMensual && (
        <div className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 md:p-6 overflow-y-auto uoc-informe-overlay">
          <style>{`
            @media print {
              @page {
                size: 297mm 210mm;
                margin: 18mm 12mm 14mm 12mm;
                @top-left {
                  content: "CONTROL DOCUMENTAL UOC • ${perfilInstitucionalInforme.institucion.replace(/"/g, "'").toUpperCase()}";
                  font-family: 'Segoe UI', Arial, sans-serif;
                  font-size: 7.5pt;
                  color: #64748b;
                  vertical-align: bottom;
                  padding-bottom: 3mm;
                }
                @top-right {
                  content: "Foja " counter(page, decimal-leading-zero) " de " counter(pages, decimal-leading-zero);
                  font-family: 'Segoe UI', Arial, sans-serif;
                  font-size: 8.5pt;
                  font-weight: 700;
                  color: #0f172a;
                  vertical-align: bottom;
                  padding-bottom: 3mm;
                }
              }
              body * {
                visibility: hidden !important;
              }
              #uoc-informe-mensual-print,
              #uoc-informe-mensual-print * {
                visibility: visible !important;
              }
              #uoc-informe-mensual-print {
                position: absolute !important;
                left: 0 !important;
                top: 0 !important;
                width: 100% !important;
                height: auto !important;
                overflow: visible !important;
                padding: 0 !important;
                margin: 0 !important;
                background: #ffffff !important;
                color: #0f172a !important;
                box-shadow: none !important;
              }
              .uoc-no-print {
                display: none !important;
              }
              .uoc-official-watermark {
                display: block !important;
                position: fixed !important;
                top: 50% !important;
                left: 50% !important;
                transform: translate(-50%, -50%) rotate(-35deg) !important;
                font-family: 'Segoe UI', Arial, sans-serif !important;
                font-size: 26pt !important;
                font-weight: 800 !important;
                letter-spacing: 0.14em !important;
                color: #475569 !important;
                opacity: 0.08 !important;
                white-space: nowrap !important;
                pointer-events: none !important;
                z-index: 0 !important;
                user-select: none !important;
              }
              table.uoc-print-shell {
                position: relative !important;
                z-index: 1 !important;
                width: 100% !important;
                border-collapse: collapse !important;
                border: none !important;
                break-inside: auto !important;
                page-break-inside: auto !important;
              }
              table.uoc-print-shell > thead.uoc-print-thead {
                display: table-header-group !important;
              }
              table.uoc-print-shell > tfoot.uoc-print-tfoot {
                display: table-footer-group !important;
              }
              table.uoc-print-shell > thead.uoc-print-thead > tr > th,
              table.uoc-print-shell > tbody > tr > td,
              table.uoc-print-shell > tfoot.uoc-print-tfoot > tr > td {
                border: none !important;
                padding: 0 !important;
                background: transparent !important;
              }
            }
          `}</style>

          <div className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
            {/* Barra de Controles del Modal (No se imprime) */}
            <div className="uoc-no-print px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Informe Mensual de Contratos Vigentes (UOC)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Incluye foliado automático (Foja 01 de XX) y trazabilidad digital con QR para Contraloría y Auditoría Interna.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => setInformeModo('mes')}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      informeModo === 'mes'
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Por Mes / Año
                  </button>
                  <button
                    type="button"
                    onClick={() => setInformeModo('activos')}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      informeModo === 'activos'
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Todos los Activos
                  </button>
                </div>

                {informeModo === 'mes' && (
                  <input
                    type="month"
                    value={informeMesAnio}
                    onChange={(e) => setInformeMesAnio(e.target.value)}
                    className="h-8 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 outline-none focus:border-slate-400"
                  />
                )}

                <button
                  type="button"
                  onClick={() => {
                    void handleDescargarInformeMensualPdf();
                  }}
                  disabled={isExportingInformePdf}
                  className="h-8 px-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {isExportingInformePdf ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  )}
                  <span>Descargar PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void handleImprimirInformeMensual();
                  }}
                  className="h-8 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-950 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Imprimir / Guardar PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => setMostrarInformeMensual(false)}
                  className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 inline-flex items-center justify-center cursor-pointer"
                  title="Cerrar"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Área Imprimible */}
            <div className="overflow-y-auto p-5 md:p-8 bg-white">
              <div id="uoc-informe-mensual-print" className="text-slate-900 relative">
                <div className="uoc-official-watermark hidden print:block">
                  DOCUMENTO OFICIAL CONTROLADO - UOC
                </div>
                <table className="uoc-print-shell w-full border-collapse">
                  <thead className="uoc-print-thead hidden print:table-header-group">
                    <tr>
                      <th>
                        <div className="flex items-center justify-between border-b border-slate-300 pb-1.5 mb-3 text-[10px] text-slate-500 font-semibold">
                          <span>
                            CONTROL DOCUMENTAL UOC • {perfilInstitucionalInforme.institucion.toUpperCase()}
                          </span>
                          <span className="font-mono text-slate-700">
                            Integridad: {informeAuditMeta?.hashIntegridad || 'GENERANDO...'}
                          </span>
                        </div>
                      </th>
                    </tr>
                  </thead>

                  <tbody>
                    <tr>
                      <td>
                        <div className="space-y-6">
                          {/* Encabezado Institucional */}
                          <div className="border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row items-center justify-between gap-4">
                            <div className="flex items-center gap-4">
                              {perfilInstitucionalInforme.logoUrl && (
                                <img
                                  src={perfilInstitucionalInforme.logoUrl}
                                  alt={perfilInstitucionalInforme.institucion}
                                  className="h-14 w-auto object-contain"
                                />
                              )}
                              <div>
                                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                  República del Paraguay • Gestión de Contrataciones Públicas (Ley N.º 7021/2022)
                                </p>
                                <h1 className="text-base md:text-lg font-extrabold uppercase tracking-tight text-slate-900">
                                  {perfilInstitucionalInforme.institucion}
                                </h1>
                                <p className="text-xs font-semibold text-slate-700">
                                  {perfilInstitucionalInforme.dependencia}
                                </p>
                                {(perfilInstitucionalInforme.ruc ||
                                  perfilInstitucionalInforme.direccion ||
                                  perfilInstitucionalInforme.telefono) && (
                                  <p className="text-[11px] text-slate-500 mt-0.5">
                                    {[
                                      perfilInstitucionalInforme.ruc ? `RUC: ${perfilInstitucionalInforme.ruc}` : '',
                                      perfilInstitucionalInforme.direccion,
                                      perfilInstitucionalInforme.telefono ? `Tel.: ${perfilInstitucionalInforme.telefono}` : '',
                                    ]
                                      .filter(Boolean)
                                      .join('  •  ')}
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="text-left sm:text-right shrink-0">
                              <span className="uoc-no-print inline-block mb-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-[10px] font-bold text-slate-800">
                                Foliado automático: Foja 01 de XX
                              </span>
                              <p className="text-xs font-extrabold uppercase text-slate-900">
                                Informe Mensual de Contratos
                              </p>
                              <p className="text-xs font-semibold text-slate-700 mt-0.5">
                                Período: {periodoInformeLabel}
                              </p>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                Emisión: {formatFechaDisplay(new Date().toISOString().slice(0, 10))} • {perfilInstitucionalInforme.ciudad}
                              </p>
                            </div>
                          </div>

                          {/* Tabla del Informe */}
                          <div className="overflow-x-auto">
                            <table className="w-full border-collapse text-xs">
                              <thead>
                                <tr className="bg-slate-100 text-slate-800 border-y border-slate-300">
                                  <th className="py-2 px-2.5 text-left font-bold border border-slate-300">ID PAC</th>
                                  <th className="py-2 px-2.5 text-left font-bold border border-slate-300">Denominación / Rubro</th>
                                  <th className="py-2 px-2.5 text-left font-bold border border-slate-300">N.º Contrato</th>
                                  <th className="py-2 px-2.5 text-right font-bold border border-slate-300">Monto (Gs.)</th>
                                  <th className="py-2 px-2.5 text-left font-bold border border-slate-300">Proveedor</th>
                                  <th className="py-2 px-2.5 text-left font-bold border border-slate-300">Obj. Gasto</th>
                                  <th className="py-2 px-2.5 text-left font-bold border border-slate-300">Modalidad</th>
                                  <th className="py-2 px-2.5 text-center font-bold border border-slate-300">Vencimiento</th>
                                </tr>
                              </thead>
                              <tbody>
                                {contratosInforme.length === 0 ? (
                                  <tr>
                                    <td
                                      colSpan={8}
                                      className="py-8 px-4 text-center text-slate-500 border border-slate-300"
                                    >
                                      No existen contratos registrados para el criterio seleccionado.
                                    </td>
                                  </tr>
                                ) : (
                                  contratosInforme.map((c) => (
                                    <tr key={c.id} className="hover:bg-slate-50">
                                      <td className="py-2 px-2.5 border border-slate-300 font-mono text-[11px]">
                                        {c.codigoPac || '—'}
                                      </td>
                                      <td className="py-2 px-2.5 border border-slate-300">
                                        <span className="font-semibold text-slate-900 block">{c.rubro}</span>
                                        {c.tipoMonto && (
                                          <span className="text-[10px] text-slate-500">
                                            Monto {c.tipoMonto}
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-2 px-2.5 border border-slate-300 font-mono text-[11px]">
                                        {c.numeroContrato}
                                      </td>
                                      <td className="py-2 px-2.5 border border-slate-300 text-right font-bold whitespace-nowrap tabular-nums">
                                        {formatGs(c.montoAdjudicado)}
                                      </td>
                                      <td className="py-2 px-2.5 border border-slate-300 font-medium">
                                        {c.proveedor}
                                      </td>
                                      <td className="py-2 px-2.5 border border-slate-300 font-mono text-[11px]">
                                        {c.objetoGasto || '—'}
                                      </td>
                                      <td className="py-2 px-2.5 border border-slate-300">
                                        {c.modalidad || c.tipoLlamado || '—'}
                                      </td>
                                      <td className="py-2 px-2.5 border border-slate-300 text-center whitespace-nowrap">
                                        {formatFechaDisplay(c.fechaVencimiento)}
                                      </td>
                                    </tr>
                                  ))
                                )}
                              </tbody>
                              <tfoot>
                                <tr className="bg-slate-100 font-extrabold border-t-2 border-slate-400">
                                  <td colSpan={3} className="py-2.5 px-2.5 border border-slate-300 text-right uppercase text-[11px]">
                                    Total General ({contratosInforme.length}{' '}
                                    {contratosInforme.length === 1 ? 'contrato' : 'contratos'}):
                                  </td>
                                  <td className="py-2.5 px-2.5 border border-slate-300 text-right whitespace-nowrap tabular-nums">
                                    {formatGs(totalMontoInforme)}
                                  </td>
                                  <td colSpan={4} className="py-2.5 px-2.5 border border-slate-300" />
                                </tr>
                              </tfoot>
                            </table>
                          </div>

                          {/* Bloque de Suscripción Legal (Última Foja) */}
                          <div className="mt-8 border border-slate-400 rounded-lg bg-slate-50/70 px-6 py-5 break-inside-avoid">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-600 text-center mb-8">
                              BLOQUE DE SUSCRIPCIÓN LEGAL — CONTROL UOC
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-10">
                              <div className="text-center space-y-1">
                                <div className="border-t border-slate-700 w-64 mx-auto pt-2 text-xs font-bold text-slate-900">
                                  Responsable UOC
                                </div>
                                <p className="text-[11px] text-slate-500">
                                  {perfilInstitucionalInforme.responsable || perfilInstitucionalInforme.dependencia} • Firma, Sello y Aclaración
                                </p>
                              </div>

                              <div className="text-center space-y-1">
                                <div className="border-t border-slate-700 w-64 mx-auto pt-2 text-xs font-bold text-slate-900">
                                  Autoridad Competente
                                </div>
                                <p className="text-[11px] text-slate-500">
                                  {perfilInstitucionalInforme.institucion} • Firma, Sello y Aclaración
                                </p>
                              </div>
                            </div>
                            <p className="mt-4 pt-2.5 border-t border-dashed border-slate-300 text-[10px] text-slate-600 text-center">
                              {UOC_LEY_6822_SIGNATURE_NOTE}
                            </p>
                          </div>
                        </div>
                      </td>
                    </tr>
                  </tbody>

                  <tfoot className="uoc-print-tfoot">
                    <tr>
                      <td>
                        <div className="mt-4 pt-2.5 border-t border-slate-400 flex items-center justify-between gap-4 text-slate-800">
                          <div className="space-y-0.5 text-[10px] leading-tight">
                            <p className="font-extrabold uppercase tracking-wide text-slate-900">
                              TRAZABILIDAD CONTRALORÍA Y AUDITORÍA INTERNA — {perfilInstitucionalInforme.institucion}
                            </p>
                            <p className="text-slate-700">
                              Usuario emisor: <strong>{informeAuditMeta?.usuarioEmisor || usuarioEmisorInforme}</strong>
                              {'  •  '}
                              Fecha y hora de generación:{' '}
                              <strong>{informeAuditMeta?.fechaHoraGeneracion || 'Calculando...'}</strong>
                            </p>
                            <p className="font-mono text-slate-900 font-bold">
                              {informeAuditMeta?.hashIntegridad || 'SHA-256: Calculando...'}
                            </p>
                            <p className="text-[9px] text-slate-500">
                              Verificación digital mediante código QR • Documento sujeto a control de Contraloría y Auditoría Interna
                            </p>
                          </div>

                          {informeAuditMeta?.qrDataUrl && (
                            <div className="shrink-0 flex flex-col items-center">
                              <img
                                src={informeAuditMeta.qrDataUrl}
                                alt="QR de verificación UOC"
                                className="w-14 h-14 border border-slate-300 bg-white p-0.5"
                              />
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Modal de Envío Directo por WhatsApp (Habilitado y QR conectado) */}
      {isWhatsAppEnabled && waSendModalData && (
        <WhatsAppSendModal
          isOpen={true}
          onClose={() => setWaSendModalData(null)}
          workspaceId={effectiveWorkspaceId}
          defaultPhone={waSendModalData.defaultPhone}
          defaultMessage={waSendModalData.defaultMessage}
          documentTitle={waSendModalData.documentTitle}
        />
      )}

      {/* Modal de Oferta / Activación de Módulo WhatsApp (Cuando whatsappEnabled es false) */}
      {showWaUpgradeModal && (
        <div
          className="fixed inset-0 z-[130] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowWaUpgradeModal(false)}
        >
          <div
            className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-7 text-center shadow-2xl relative"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowWaUpgradeModal(false)}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mx-auto mb-4">
              <Lock className="w-7 h-7 text-amber-400" />
            </div>

            <h3 className="text-lg font-bold text-white mb-2">
              Módulo WhatsApp IA no contratado
            </h3>
            <p className="text-slate-300 text-xs sm:text-sm leading-relaxed mb-4">
              El módulo de <strong className="text-white">WhatsApp Institucional e IA</strong> no está habilitado para tu cuenta. Actualizá tu plan o solicitá su activación para vincular tu número con código QR y enviar alertas automáticas de vencimientos y legajos.
            </p>

            <div className="bg-slate-800/70 border border-slate-700/80 rounded-2xl p-3.5 text-left space-y-2 mb-5 text-xs text-slate-300">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Vinculación directa de tu línea institucional por código QR</span>
              </div>
              <div className="flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Envío directo de alertas UOC y PDFs sin salir de O.L.G.A.</span>
              </div>
            </div>

            <div className="flex flex-col gap-2.5">
              <a
                href={`https://wa.me/595983440021?text=${encodeURIComponent(
                  `Hola equipo de O.L.G.A., solicito la activación del módulo WhatsApp Institucional e IA para ${institucionNombre}.`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white text-xs font-bold rounded-xl transition-all shadow-lg shadow-emerald-900/40 inline-flex items-center justify-center gap-2"
              >
                <ExternalLink className="w-4 h-4" />
                Solicitar Activación por WhatsApp
              </a>
              <a
                href={`mailto:soporte@olgatech.com.py?subject=${encodeURIComponent(
                  `Activación Módulo WhatsApp Institucional - ${institucionNombre}`
                )}`}
                className="w-full px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl border border-slate-700 transition-colors inline-flex items-center justify-center gap-2"
              >
                <Mail className="w-4 h-4" />
                Contactar por Correo (soporte@olgatech.com.py)
              </a>
              <button
                type="button"
                onClick={() => setShowWaUpgradeModal(false)}
                className="w-full py-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de respaldo para Reclamo Pre-Pago por WhatsApp (cuando no hay QR vinculado) */}
      {uocWaReclamoModal && (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm print:hidden"
          onClick={() => setUocWaReclamoModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121824] text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <MessageCircle className="w-5 h-5 text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-sm font-bold truncate">
                    Reclamar Documentación Faltante por WhatsApp
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    Mensaje generado únicamente con los controles pendientes o vencidos del contrato.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setUocWaReclamoModal(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Teléfono del proveedor (opcional para WhatsApp Web)
                </label>
                <input
                  type="text"
                  value={uocWaReclamoModal.phone}
                  onChange={(e) =>
                    setUocWaReclamoModal((prev) =>
                      prev ? { ...prev, phone: e.target.value } : null
                    )
                  }
                  placeholder="Ej: 595981123456"
                  className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Mensaje al proveedor
                </label>
                <textarea
                  rows={8}
                  value={uocWaReclamoModal.message}
                  onChange={(e) =>
                    setUocWaReclamoModal((prev) =>
                      prev ? { ...prev, message: e.target.value, copied: false } : null
                    )
                  }
                  className="w-full box-border border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-900 focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 outline-none resize-y"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(uocWaReclamoModal.message).catch(() => undefined);
                    setUocWaReclamoModal((prev) => (prev ? { ...prev, copied: true } : null));
                  }}
                  className="h-9 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {uocWaReclamoModal.copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  )}
                  <span>{uocWaReclamoModal.copied ? 'Copiado' : 'Copiar mensaje'}</span>
                </button>

                <a
                  href={`https://wa.me/${uocWaReclamoModal.phone.replace(/\D/g, '')}?text=${encodeURIComponent(
                    uocWaReclamoModal.message
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Abrir en WhatsApp</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
