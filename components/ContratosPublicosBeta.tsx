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
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  Building2,
  Calculator,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Info,
  Landmark,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  Plus,
  Printer,
  QrCode,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { auth, db } from '../services/auth';
import { redactarEscritoConIA } from '../services/gemini';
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

interface ContratosPublicosBetaProps {
  currentUser: User | null;
  userData?: any;
  workspaceId?: string;
  personas?: Persona[];
  onNavigateEscritos?: () => void;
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
      badgeClass: 'bg-slate-50 text-slate-700 border-slate-200',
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
      badgeClass: 'bg-slate-50 text-slate-700 border-slate-200',
      dotClass: 'bg-emerald-500',
    };
  }

  if (dias >= 30) {
    return {
      estado: 'amarillo',
      diasRestantes: dias,
      etiqueta: 'Por vencer',
      detalleDias: `${dias} días`,
      badgeClass: 'bg-slate-50 text-slate-700 border-slate-200',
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
      badgeClass: 'bg-slate-50 text-slate-700 border-slate-200',
      dotClass: 'bg-red-500',
    };
  }

  return {
    estado: 'rojo',
    diasRestantes: dias,
    etiqueta: 'Por vencer',
    detalleDias: dias === 0 ? 'hoy' : `${dias} ${dias === 1 ? 'día' : 'días'}`,
    badgeClass: 'bg-slate-50 text-slate-700 border-slate-200',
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
  const { workspaceId: hookWorkspaceId, workspaceData } = useWorkspace(currentUser, userData);
  const authUid = auth?.currentUser?.uid || currentUser?.uid || '';
  const effectiveWorkspaceId = workspaceIdProp || hookWorkspaceId || userData?.tenant_id || authUid;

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
  const [expandedEjecucionIds, setExpandedEjecucionIds] = useState<Record<string, boolean>>({});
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

  // Filtros
  const [busqueda, setBusqueda] = useState<string>('');
  const [filtroSemaforo, setFiltroSemaforo] = useState<'todos' | SemaforoEstado>('todos');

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
        setFeedbackMsg(`Contrato "${numeroClean}" actualizado correctamente.`);
      } else {
        await addDoc(collection(db, 'contratos_sector_publico'), {
          ...payloadBase,
          userId: uidActual,
          workspaceId: effectiveWorkspaceId || uidActual,
          createdAt: serverTimestamp(),
        });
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
        const aviso = 'Primero vinculá tu WhatsApp escaneando el código QR en Configuración.';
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
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
        reader.readAsDataURL(file);
      });

      const base64Data = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      if (!base64Data) {
        throw new Error('El archivo seleccionado está vacío o dañado.');
      }

      const mimeType =
        file.type ||
        (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

      const extractionPrompt = `Analiza el contrato, orden de compra o resolución de adjudicación adjunta (contratación pública de Paraguay / DNCP) y extrae los campos en formato JSON PURO.
Devuelve ÚNICAMENTE un objeto JSON válido, sin texto adicional, sin explicaciones y sin bloques de código markdown (\`\`\`).
Usa exactamente estas claves:
{
  "proveedor": "Nombre o razón social del proveedor adjudicado",
  "rucProveedor": "RUC del proveedor con dígito verificador si figura",
  "numeroContrato": "Número de contrato, orden de compra o ID de adjudicación",
  "montoAdjudicado": 0,
  "fechaInicio": "YYYY-MM-DD o vacío si no figura",
  "fechaVencimiento": "YYYY-MM-DD o vacío si no figura",
  "codigoPac": "ID PAC o ID de llamado DNCP si figura",
  "modalidad": "Una de: LPN, Concurso de Ofertas, Menor Cuantía, Convenio Marco, Locación, Contratación Directa, Excepción, Otro, o vacío",
  "rubro": "Objeto o descripción breve del rubro contratado"
}
Reglas:
- montoAdjudicado debe ser un número entero en guaraníes (sin puntos ni símbolos, ejemplo: 150000000).
- Las fechas deben estar en formato YYYY-MM-DD o "".
- Si algún dato no está visible en el documento, devuelve "" (o 0 para montoAdjudicado).`;

      const aiText = await redactarEscritoConIA(extractionPrompt, undefined, [
        { data: base64Data, mimeType, name: file.name },
      ]);

      const cleaned = aiText
        .replace(/```json\s*/gi, '')
        .replace(/```/g, '')
        .trim();
      const firstBrace = cleaned.indexOf('{');
      const lastBrace = cleaned.lastIndexOf('}');
      if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
        throw new Error('La IA no devolvió una estructura JSON válida para este documento.');
      }

      const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;

      let camposCompletados = 0;
      if (typeof parsed.proveedor === 'string' && parsed.proveedor.trim()) {
        setProveedor(parsed.proveedor.trim());
        camposCompletados += 1;
      }
      if (typeof parsed.rucProveedor === 'string' && parsed.rucProveedor.trim()) {
        setRucProveedor(parsed.rucProveedor.trim());
        setDncpFormStatus(null);
        camposCompletados += 1;
      }
      if (typeof parsed.numeroContrato === 'string' && parsed.numeroContrato.trim()) {
        setNumeroContrato(parsed.numeroContrato.trim());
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
        setFechaVencimiento(parsed.fechaVencimiento.trim());
        camposCompletados += 1;
      }
      if (parsed.codigoPac !== undefined && parsed.codigoPac !== null && String(parsed.codigoPac).trim()) {
        setCodigoPac(String(parsed.codigoPac).trim());
        camposCompletados += 1;
      }
      if (typeof parsed.modalidad === 'string' && parsed.modalidad.trim()) {
        const modMapped = mapModalidadDncp(parsed.modalidad);
        if (modMapped) {
          setModalidad(modMapped);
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
        <div className={`${compact ? 'p-2.5' : 'p-3'} bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 shadow-2xs`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                <span>Pendiente de conexión con API DNCP</span>
              </span>
              <span className="text-[10px] font-mono font-semibold text-slate-500">
                RUC {status.rucConsultado}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-slate-600 p-0.5 rounded transition-colors cursor-pointer shrink-0"
              title="Cerrar estado DNCP"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-slate-600 leading-snug">
            {status.motivo || 'No se pudo obtener respuesta de la API DNCP en este momento.'}
          </p>
        </div>
      );
    }

    const cardClasses =
      status.tipo === 'habilitado_rupe'
        ? 'bg-emerald-50/80 border-emerald-200'
        : status.tipo === 'no_rupe'
          ? 'bg-amber-50/85 border-amber-300'
          : 'bg-red-50/80 border-red-200';

    const badgeClasses =
      status.tipo === 'habilitado_rupe'
        ? 'bg-emerald-600 text-white'
        : status.tipo === 'no_rupe'
          ? 'bg-amber-600 text-white'
          : 'bg-red-600 text-white';

    const textClasses =
      status.tipo === 'habilitado_rupe'
        ? 'text-emerald-950'
        : status.tipo === 'no_rupe'
          ? 'text-amber-950'
          : 'text-red-950';

    const borderMetaClasses =
      status.tipo === 'habilitado_rupe'
        ? 'border-emerald-200/80 text-emerald-900'
        : status.tipo === 'no_rupe'
          ? 'border-amber-200 text-amber-900'
          : 'border-red-200/80 text-red-900';

    return (
      <div className={`${compact ? 'p-2.5' : 'p-3'} rounded-xl border space-y-1.5 shadow-2xs ${cardClasses}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider ${badgeClasses}`}>
              {status.tipo === 'habilitado_rupe' ? (
                <CheckCircle2 className="w-3 h-3 shrink-0" />
              ) : status.tipo === 'no_rupe' ? (
                <AlertTriangle className="w-3 h-3 shrink-0" />
              ) : (
                <ShieldAlert className="w-3 h-3 shrink-0" />
              )}
              <span>{status.estadoTexto}</span>
            </span>
            <span className="text-[10px] font-mono font-bold text-slate-600">
              RUC {status.rucConsultado}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-0.5 rounded transition-colors cursor-pointer shrink-0"
            title="Cerrar estado DNCP"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {status.razonSocial && (
          <p className="text-[11px] font-bold text-slate-900 leading-tight">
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
                <span className="font-bold uppercase tracking-wider opacity-75 block">Resolución</span>
                <span className="font-mono font-bold">{status.resolucion}</span>
              </div>
            )}
            {status.vigencia && (
              <div>
                <span className="font-bold uppercase tracking-wider opacity-75 block">Vigencia</span>
                <span className="font-mono font-bold">{status.vigencia}</span>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Tarjeta Superior Unificada: Título + Métricas KPI */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex items-start gap-3.5 pb-3.5 border-b border-slate-100">
          <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0 shadow-sm">
            <ClipboardList className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                Mis Contratos (UOC)
              </h2>
              <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                SECTOR PÚBLICO - UOC
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Control de contratos adjudicados, llamados mínimos, adendas y semáforo de vencimientos para{' '}
              <span className="font-semibold text-slate-700">{institucionNombre}</span>.
            </p>
          </div>
        </div>

        {/* Fila de 3 Métricas dentro de la misma tarjeta */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                CONTRATOS ACTIVOS
              </span>
              <span className="w-7 h-7 rounded-lg bg-white border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-3.5 h-3.5" />
              </span>
            </div>
            <p className="text-2xl font-extrabold text-slate-900 mt-1.5 leading-none">{kpis.activos}</p>
            <p className="text-[11px] text-slate-500 mt-1.5">
              De {contratos.length} {contratos.length === 1 ? 'contrato registrado' : 'contratos registrados'}
            </p>
          </div>

          <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                POR VENCER (&lt; 60 DÍAS)
              </span>
              <span className="w-7 h-7 rounded-lg bg-white border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-3.5 h-3.5" />
              </span>
            </div>
            <p className="text-2xl font-extrabold text-slate-900 mt-1.5 leading-none">{kpis.porVencer60}</p>
            <p className="text-[11px] text-slate-500 mt-1.5">
              {kpis.urgentes30 > 0
                ? `${kpis.urgentes30} en alerta roja (< 30 días o vencido)`
                : 'Sin alertas críticas menores a 30 días'}
            </p>
          </div>

          <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                MONTO TOTAL ADJUDICADO (GS.)
              </span>
              <span className="w-7 h-7 rounded-lg bg-white border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                <Building2 className="w-3.5 h-3.5" />
              </span>
            </div>
            <p className="text-2xl font-extrabold text-slate-900 mt-1.5 leading-none truncate">
              {formatGs(kpis.montoTotal)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1.5">
              Suma acumulada de contratos cargados
            </p>
          </div>
        </div>
      </div>

      {/* Barra Horizontal de Herramientas (inmediatamente debajo de la tarjeta unificada, pegada al formulario y buscador) */}
      <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => (mostrarFormulario && !editingId ? setMostrarFormulario(false) : handleAbrirNuevo())}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            {mostrarFormulario && !editingId ? (
              <>
                <X className="w-4 h-4" />
                Cerrar Formulario
              </>
            ) : (
              <>
                <Plus className="w-4 h-4" />
                Nuevo Contrato
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setMostrarInformeMensual(true)}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-4 h-4 text-slate-500" />
            Exportar Informe Mensual
          </button>

          {onNavigateEscritos && (
            <button
              type="button"
              onClick={() => onNavigateEscritos()}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-slate-500" />
              Redactar Nota / Adenda
            </button>
          )}
        </div>

        <span className="text-[11px] text-slate-500 font-medium">
          {contratos.length} {contratos.length === 1 ? 'contrato en tablero' : 'contratos en tablero'}
        </span>
      </div>

      {/* Banners de estado */}
      {feedbackMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-xs font-semibold flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {feedbackMsg}
          </span>
          <button
            type="button"
            onClick={() => setFeedbackMsg('')}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {firestoreError && (
        <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl px-4 py-3 text-xs font-semibold flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            {firestoreError}
          </span>
          <button
            type="button"
            onClick={() => setFirestoreError('')}
            className="text-red-700 hover:text-red-900 cursor-pointer"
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
          className="scroll-mt-4 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {editingId ? 'Editar Contrato Adjudicado' : 'Registrar Nuevo Contrato'}
              </h3>
              <p className="text-[11px] text-slate-500">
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
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-400 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
                title="Subir contrato u orden de compra en PDF o imagen para autocompletar con IA"
              >
                {importingPdfIa ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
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
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                title="Cancelar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {importPdfStatus && (
            <div
              className={`rounded-xl px-3 py-2 text-xs font-semibold flex items-center justify-between gap-2 border ${
                importPdfStatus.tipo === 'ok'
                  ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              <span className="flex items-center gap-2">
                {importPdfStatus.tipo === 'ok' ? (
                  <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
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
            <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-3 py-2 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-[11px] font-bold text-slate-700">
                    Proveedor / Empresa *
                  </label>
                  {proveedoresDirectorio.length > 0 && (
                    <span className="text-[10px] text-slate-500">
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
                    className="mb-1.5 w-full box-border border border-slate-200 rounded-xl px-3 py-1.5 text-[11px] font-medium text-slate-700 bg-white focus:border-slate-400 outline-none cursor-pointer"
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
                  className="w-full box-border border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
                  required
                />
                <datalist id="uoc-proveedores-sugeridos">
                  {proveedoresSugeridos.map((nom) => (
                    <option key={nom} value={nom} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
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
                    className="flex-1 min-w-[140px] box-border border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono font-bold text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
                  />
                  <button
                    type="button"
                    disabled={loadingDncpForm}
                    onClick={() => void handleVerificarDncpForm()}
                    className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors shadow-xs shrink-0 cursor-pointer"
                    title="Verificar estado del proveedor en la DNCP"
                  >
                    {loadingDncpForm ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Landmark className="w-3.5 h-3.5" />
                    )}
                    <span>Verificar DNCP</span>
                  </button>
                </div>

                {loadingDncpForm && (
                  <div className="mt-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center gap-2 text-[11px] font-bold text-slate-700 animate-pulse">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 shrink-0" />
                    <span>Consultando estado en DNCP...</span>
                  </div>
                )}

                {dncpFormFeedback && !loadingDncpForm && (
                  <p className="mt-2 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border bg-amber-50 text-amber-900 border-amber-200 leading-tight">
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
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Rubro / Objeto *
              </label>
              <select
                value={rubroSelect}
                onChange={(e) => setRubroSelect(e.target.value as RubroContratoPublico)}
                className="w-full box-border border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none cursor-pointer"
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
                  className="mt-2 w-full box-border border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
                />
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Tipo de Llamado *
              </label>
              <select
                value={tipoLlamado}
                onChange={(e) => setTipoLlamado(e.target.value as TipoLlamadoPublico)}
                className="w-full box-border border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none cursor-pointer"
              >
                {TIPOS_LLAMADO.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                N.º de Contrato / ID DNCP *
              </label>
              <input
                type="text"
                value={numeroContrato}
                onChange={(e) => setNumeroContrato(e.target.value)}
                placeholder="Ej: Contrato N.º 12/2026 — ID DNCP 451820"
                className="w-full box-border border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Monto Adjudicado (Gs.) *
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={montoInput}
                onChange={(e) => setMontoInput(formatMontoInput(e.target.value))}
                placeholder="Ej: 150.000.000"
                className="w-full box-border border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Fecha de Inicio *
                </label>
                <input
                  type="date"
                  value={fechaInicio}
                  onChange={(e) => setFechaInicio(e.target.value)}
                  className="w-full box-border border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Fecha de Vencimiento *
                </label>
                <input
                  type="date"
                  value={fechaVencimiento}
                  onChange={(e) => setFechaVencimiento(e.target.value)}
                  className="w-full box-border border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
                  required
                />
              </div>
            </div>
          </div>

          {/* Datos Técnicos UOC / DNCP (Opcionales) */}
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Datos Técnicos UOC / DNCP (Opcionales)
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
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
                    className="flex-1 min-w-0 box-border border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none font-mono"
                  />
                  <button
                    type="button"
                    disabled={loadingDncpLlamado}
                    onClick={() => void handleBuscarDncpLlamado()}
                    className="px-2.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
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
                  <p className="mt-1.5 text-[11px] font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded-lg px-2.5 py-1.5">
                    {dncpLlamadoFeedback}
                  </p>
                )}

                {dncpLlamadoResults.length > 0 && (
                  <div className="mt-2 border border-slate-200 rounded-xl bg-white shadow-sm max-h-56 overflow-y-auto divide-y divide-slate-100">
                    <div className="px-2.5 py-1.5 bg-slate-50 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      <span>Seleccioná un llamado DNCP</span>
                      <button
                        type="button"
                        onClick={() => setDncpLlamadoResults([])}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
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
                          className="w-full text-left px-2.5 py-2 hover:bg-emerald-50/70 transition-colors cursor-pointer space-y-0.5"
                        >
                          <p className="text-[11px] font-bold text-slate-900 line-clamp-2 leading-snug">
                            {llTitulo}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-600">
                            {llPac && <span className="font-mono font-semibold">ID: {llPac}</span>}
                            {llMod && <span>• {llMod}</span>}
                            {llMonto > 0 && (
                              <span className="font-bold text-emerald-700">
                                • {formatGs(llMonto)}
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
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Modalidad de Contratación
                </label>
                <select
                  value={modalidad}
                  onChange={(e) => setModalidad(e.target.value)}
                  className="w-full box-border border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none cursor-pointer"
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
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Objeto del Gasto / Partida
                </label>
                <input
                  type="text"
                  value={objetoGasto}
                  onChange={(e) => setObjetoGasto(e.target.value)}
                  placeholder="Ej: 231, 251, 350, 537"
                  className="w-full box-border border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Administrador de Contrato
                </label>
                <input
                  type="text"
                  value={administradorContrato}
                  onChange={(e) => setAdministradorContrato(e.target.value)}
                  placeholder="Ej: Lic. Marcos Benítez"
                  className="w-full box-border border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Tipo de Monto Contractual
                </label>
                <select
                  value={tipoMonto}
                  onChange={(e) => setTipoMonto(e.target.value as TipoMontoContrato | '')}
                  className="w-full box-border border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none cursor-pointer"
                >
                  <option value="">Sin especificar</option>
                  <option value="Cerrado">Cerrado</option>
                  <option value="Abierto">Abierto</option>
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-[11px] font-bold text-slate-700">
                    Vencimiento Garantía (+30d post-contrato)
                  </label>
                  {fechaVencimiento && (
                    <button
                      type="button"
                      onClick={() => setFechaVencimientoGarantia(addDaysToIsoDate(fechaVencimiento, 30))}
                      className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      Calcular +30d
                    </button>
                  )}
                </div>
                <input
                  type="date"
                  value={fechaVencimientoGarantia}
                  onChange={(e) => setFechaVencimientoGarantia(e.target.value)}
                  className="w-full box-border border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
                />
              </div>
            </div>

            {tipoMonto === 'Abierto' && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-600 flex items-start gap-2">
                <Info className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                <span>
                  <strong className="text-slate-700">Contrato Abierto (Ley N.º 7021/2022):</strong> recordar tope de ampliación/modificación del <strong className="text-slate-700">20%</strong> y vigencia de la Garantía de Fiel Cumplimiento por <strong className="text-slate-700">+30 días</strong> posteriores al vencimiento contractual.
                </span>
              </div>
            )}
          </div>

          {editingId && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Ejecuciones / Órdenes Cargadas ({editingOrdenesEjecucion.length})
                </p>
                <span className="text-[11px] font-semibold text-slate-700">
                  Total ejecutado:{' '}
                  <strong>
                    {formatGs(
                      editingOrdenesEjecucion.reduce((acc, o) => acc + (Number(o.monto) || 0), 0)
                    )}
                  </strong>
                </span>
              </div>
              {editingOrdenesEjecucion.length === 0 ? (
                <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                  Este contrato aún no tiene órdenes o facturas de ejecución registradas.
                </p>
              ) : (
                <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 bg-slate-50/60">
                  {editingOrdenesEjecucion.map((ord) => (
                    <div
                      key={ord.id}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-[11px]"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{ord.concepto}</p>
                        <p className="text-[10px] text-slate-500">
                          N.º {ord.numeroFacturaOrden || '—'} • {formatFechaDisplay(ord.fecha)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-bold text-slate-900 tabular-nums">
                          {formatGs(ord.monto)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingOrdenesEjecucion((prev) =>
                              prev.filter((item) => item.id !== ord.id)
                            )
                          }
                          className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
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
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Observaciones / Estado de Adendas
            </label>
            <textarea
              rows={2}
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
              placeholder="Ej: Sin adendas activas. Saldo ejecutado al 65%. Iniciar nuevo llamado con 60 días de anticipación."
              className="w-full box-border border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none resize-y"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setMostrarFormulario(false);
              }}
              className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando}
              className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer"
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

      {/* Barra de Búsqueda y Filtros por Semáforo */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por proveedor, contrato, ID PAC, modalidad, objeto de gasto o rubro..."
            className="w-full box-border pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
          />
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setFiltroSemaforo('todos')}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
              filtroSemaforo === 'todos'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            Todos ({contratos.length})
          </button>
          <button
            type="button"
            onClick={() => setFiltroSemaforo('verde')}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
              filtroSemaforo === 'verde'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            &gt; 60 días
          </button>
          <button
            type="button"
            onClick={() => setFiltroSemaforo('amarillo')}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
              filtroSemaforo === 'amarillo'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-amber-500" />
            30–60 días
          </button>
          <button
            type="button"
            onClick={() => setFiltroSemaforo('rojo')}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
              filtroSemaforo === 'rojo'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-red-500" />
            Urgente (&lt; 30 días)
          </button>
        </div>
      </div>

      {/* Listado de Contratos */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-500">
          Cargando contratos UOC...
        </div>
      ) : contratosFiltrados.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
          <ClipboardList className="w-10 h-10 text-slate-300 mx-auto" />
          <div>
            <p className="text-sm font-bold text-slate-800">
              {contratos.length === 0
                ? 'Aún no hay contratos cargados'
                : 'Ningún contrato coincide con los filtros aplicados'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {contratos.length === 0
                ? 'Haz clic en "Nuevo Contrato" para registrar tu primer llamado o licitación con seguimiento de vencimientos.'
                : 'Prueba limpiando la búsqueda o seleccionando otro estado del semáforo.'}
            </p>
          </div>
          {contratos.length === 0 && (
            <button
              type="button"
              onClick={handleAbrirNuevo}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Cargar Primer Contrato
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {contratosFiltrados.map((c) => {
            const sem = calcularSemaforo(c.fechaVencimiento);

            return (
              <div
                key={c.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm hover:border-slate-300 transition-colors"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  {/* Info Principal */}
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold border ${sem.badgeClass}`}
                      >
                        <span className={`w-2 h-2 rounded-full ${sem.dotClass}`} />
                        {sem.etiqueta} · {sem.detalleDias}
                      </span>

                      <span className="text-[11px] text-slate-600 font-medium">
                        {[
                          c.rubro,
                          c.tipoLlamado,
                          c.modalidad || '',
                          c.codigoPac ? `PAC: ${c.codigoPac}` : '',
                          c.objetoGasto ? `Obj. ${c.objetoGasto}` : '',
                          c.tipoMonto ? `Monto ${c.tipoMonto}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3 pt-0.5 flex-wrap">
                      <h4 className="text-base font-bold text-slate-900 truncate">
                        {c.proveedor}
                      </h4>
                      {c.rucProveedor && (
                        <span className="text-xs font-mono font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                          RUC: {c.rucProveedor}
                        </span>
                      )}
                      <span className="text-xs font-mono font-medium text-slate-500">
                        {c.numeroContrato}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600 pt-0.5">
                      <span className="font-bold text-slate-900">
                        {formatGs(c.montoAdjudicado)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        Inicio: <strong className="text-slate-800">{formatFechaDisplay(c.fechaInicio)}</strong>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        Vencimiento: <strong className="text-slate-800">{formatFechaDisplay(c.fechaVencimiento)}</strong>
                      </span>
                      {c.fechaVencimientoGarantia && (
                        <span className="inline-flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5 text-slate-400" />
                          Garantía F.C.: <strong className="text-slate-800">{formatFechaDisplay(c.fechaVencimientoGarantia)}</strong>
                        </span>
                      )}
                      {c.administradorContrato && (
                        <span className="inline-flex items-center gap-1">
                          <UserCheck className="w-3.5 h-3.5 text-slate-400" />
                          Admin.: <strong className="text-slate-800">{c.administradorContrato}</strong>
                        </span>
                      )}
                    </div>

                    {c.tipoMonto === 'Abierto' && (
                      <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 mt-1.5 flex items-start gap-1.5">
                        <Info className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                        <span>
                          <strong className="text-slate-700">Contrato Abierto:</strong> recordar tope legal de modificación del 20% y vigencia de Garantía de Fiel Cumplimiento +30 días post-contrato.
                        </span>
                      </div>
                    )}

                    {c.observaciones && (
                      <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 mt-1.5">
                        <span className="font-semibold text-slate-700">Obs. / Adendas:</span> {c.observaciones}
                      </p>
                    )}
                  </div>

                  {/* Acciones */}
                  <div className="flex items-center gap-2 flex-wrap shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleVerificarDncpContrato(c)}
                      disabled={Boolean(dncpCardLoading[c.id])}
                      className="px-2.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                      title={
                        c.rucProveedor
                          ? `Verificar RUC ${c.rucProveedor} en DNCP`
                          : 'Verificar estado del proveedor en DNCP'
                      }
                    >
                      {dncpCardLoading[c.id] ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Landmark className="w-3.5 h-3.5" />
                      )}
                      <span>Verificar DNCP</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleClickWhatsApp(c, sem)}
                      disabled={checkingWaContractId === c.id}
                      className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      title={
                        !isWhatsAppEnabled
                          ? 'Módulo WhatsApp Institucional no habilitado — Ver opciones de activación'
                          : waSessionConnected === false
                            ? 'Vincular WhatsApp con código QR para enviar alertas'
                            : 'Enviar alerta por WhatsApp'
                      }
                    >
                      {checkingWaContractId === c.id ? (
                        <Loader2 className="w-3.5 h-3.5 text-slate-500 animate-spin" />
                      ) : (
                        <MessageCircle className="w-3.5 h-3.5 text-slate-500" />
                      )}
                      WhatsApp
                    </button>

                    <button
                      type="button"
                      onClick={() => handleEditarContrato(c)}
                      className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-slate-500" />
                      Editar
                    </button>

                    {confirmDeleteId === c.id ? (
                      <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2 py-1">
                        <button
                          type="button"
                          onClick={() => handleEliminarContrato(c.id)}
                          className="px-2 py-1 rounded-lg bg-white hover:bg-red-50 text-red-700 border border-red-200 text-[11px] font-semibold cursor-pointer"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded-lg text-slate-600 hover:bg-slate-100 text-[11px] font-semibold cursor-pointer"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(c.id)}
                        className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-red-700 hover:border-red-200 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Eliminar
                      </button>
                    )}
                  </div>
                </div>

                {/* Banner de estado DNCP dentro de la tarjeta */}
                {dncpCardErrors[c.id] && (
                  <div className="mt-3 p-2.5 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between gap-2 text-[11px] font-semibold text-amber-900">
                    <span className="flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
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
                      className="text-amber-700 hover:text-amber-900 p-0.5 rounded cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {dncpCardResults[c.id] && (
                  <div className="mt-3">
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

                {/* Control de Consumo y Calculadora de Adenda (Tope 20%) */}
                {(() => {
                  const ordenes = c.ordenesEjecucion || [];
                  const montoAdjudicadoVal = Number(c.montoAdjudicado) || 0;
                  const montoEjecutado = ordenes.reduce((acc, o) => acc + (Number(o.monto) || 0), 0);
                  const porcentajeEjecutado =
                    montoAdjudicadoVal > 0 ? (montoEjecutado / montoAdjudicadoVal) * 100 : 0;
                  const porcentajeBarra = Math.min(100, Math.max(0, porcentajeEjecutado));
                  const saldoDisponible = Math.max(0, montoAdjudicadoVal - montoEjecutado);
                  const topeAdenda20 = Math.round(montoAdjudicadoVal * 0.2);
                  const alerta80 = montoAdjudicadoVal > 0 && porcentajeEjecutado >= 80;
                  const isExpanded = Boolean(expandedEjecucionIds[c.id]);
                  const draft = getOrdenDraft(c.id);

                  return (
                    <div className="mt-3 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedEjecucionIds((prev) => ({
                            ...prev,
                            [c.id]: !prev[c.id],
                          }))
                        }
                        className="w-full flex items-center justify-between gap-2 text-left py-1 px-2 rounded-xl hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <Calculator className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                          <span className="text-xs font-bold text-slate-800">
                            Ejecución y Adendas
                          </span>
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                            {ordenes.length}{' '}
                            {ordenes.length === 1 ? 'orden/factura' : 'órdenes/facturas'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                              alerta80
                                ? 'bg-amber-50 text-amber-800 border-amber-300'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {porcentajeEjecutado.toFixed(1)}% ejecutado
                          </span>
                          {alerta80 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-red-50 text-red-700 border border-red-200">
                              <AlertTriangle className="w-3 h-3" />
                              Consumo ≥ 80%
                            </span>
                          )}
                        </div>
                        <span className="text-slate-500 inline-flex items-center gap-1 text-[11px] font-semibold shrink-0">
                          <span>{isExpanded ? 'Ocultar' : 'Gestionar'}</span>
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="mt-2.5 p-3.5 bg-slate-50/80 border border-slate-200 rounded-xl space-y-3.5">
                          {/* Barra de progreso en tiempo real + Saldo Disponible */}
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="font-bold text-slate-800">
                                Ejecutado: {formatGs(montoEjecutado)}{' '}
                                <span className="font-semibold text-slate-500">
                                  ({porcentajeEjecutado.toFixed(1)}%)
                                </span>
                              </span>
                              <span className="font-bold text-slate-900">
                                Saldo Disponible: {formatGs(saldoDisponible)}
                              </span>
                            </div>
                            <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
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

                          {/* Calculadora de Adenda Ley 7021/22 (Tope 20%) */}
                          <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="space-y-0.5">
                              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                                Calculadora de Adenda Ley 7021/22 (Tope 20%)
                              </p>
                              <p className="text-[11px] text-slate-500">
                                Monto máximo ampliable sobre {formatGs(montoAdjudicadoVal)} (total máximo con adenda:{' '}
                                <strong className="text-slate-700">
                                  {formatGs(montoAdjudicadoVal + topeAdenda20)}
                                </strong>
                                )
                              </p>
                            </div>
                            <div className="sm:text-right shrink-0">
                              <span className="text-[10px] font-semibold text-slate-500 block">
                                Tope Máximo Ampliable (20%)
                              </span>
                              <span className="text-sm font-extrabold text-slate-900 tabular-nums">
                                {formatGs(topeAdenda20)}
                              </span>
                            </div>
                          </div>

                          {/* Alerta >= 80% + Botón WhatsApp */}
                          {alerta80 && (
                            <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                              <div className="flex items-start gap-2 text-xs text-amber-950">
                                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                                <div>
                                  <p className="font-bold">
                                    Alerta de Consumo ({porcentajeEjecutado.toFixed(1)}% ejecutado)
                                  </p>
                                  <p className="text-[11px] text-amber-900">
                                    El contrato alcanzó o superó el 80% de ejecución. Se recomienda iniciar gestión de Adenda (hasta {formatGs(topeAdenda20)}) o preparar nuevo llamado.
                                  </p>
                                </div>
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
                                className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                              >
                                {checkingWaContractId === c.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <MessageCircle className="w-3.5 h-3.5" />
                                )}
                                <span>Alertar Adenda por WhatsApp</span>
                              </button>
                            </div>
                          )}

                          {/* Formulario de Registro de Orden de Compra / Factura */}
                          <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2.5">
                            <p className="text-[11px] font-bold text-slate-700">
                              Registrar Orden de Compra / Trabajo o Factura Ejecutada
                            </p>
                            {ordenErrorByContrato[c.id] && (
                              <p className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                                {ordenErrorByContrato[c.id]}
                              </p>
                            )}
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 items-end">
                              <div className="lg:col-span-2">
                                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                  Concepto *
                                </label>
                                <input
                                  type="text"
                                  value={draft.concepto}
                                  onChange={(e) =>
                                    updateOrdenDraft(c.id, { concepto: e.target.value })
                                  }
                                  placeholder="Ej: Provisión mes de octubre / Repuestos"
                                  className="w-full box-border border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                  N.º Factura / Orden *
                                </label>
                                <input
                                  type="text"
                                  value={draft.numeroFacturaOrden}
                                  onChange={(e) =>
                                    updateOrdenDraft(c.id, { numeroFacturaOrden: e.target.value })
                                  }
                                  placeholder="Ej: 001-001-0004521"
                                  className="w-full box-border border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                  Fecha *
                                </label>
                                <input
                                  type="date"
                                  value={draft.fecha}
                                  onChange={(e) =>
                                    updateOrdenDraft(c.id, { fecha: e.target.value })
                                  }
                                  className="w-full box-border border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
                                />
                              </div>
                              <div className="flex items-end gap-1.5">
                                <div className="flex-1 min-w-0">
                                  <label className="block text-[10px] font-bold text-slate-600 mb-1">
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
                                    placeholder="Ej: 15.000.000"
                                    className="w-full box-border border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none"
                                  />
                                </div>
                                <button
                                  type="button"
                                  disabled={savingOrdenContratoId === c.id}
                                  onClick={() => void handleAgregarOrdenEjecucion(c)}
                                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer h-[30px]"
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

                          {/* Listado de órdenes / facturas ejecutadas */}
                          {ordenes.length === 0 ? (
                            <p className="text-[11px] text-slate-500 text-center py-2">
                              Aún no hay órdenes de compra ni facturas registradas para este contrato.
                            </p>
                          ) : (
                            <div className="overflow-x-auto bg-white border border-slate-200 rounded-xl">
                              <table className="w-full text-left border-collapse text-xs">
                                <thead>
                                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                                    <th className="py-2 px-3 font-bold">Fecha</th>
                                    <th className="py-2 px-3 font-bold">N.º Factura / Orden</th>
                                    <th className="py-2 px-3 font-bold">Concepto</th>
                                    <th className="py-2 px-3 font-bold text-right">Monto (Gs.)</th>
                                    <th className="py-2 px-2 font-bold text-center w-12">Acción</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {ordenes.map((ord) => (
                                    <tr key={ord.id} className="hover:bg-slate-50/70">
                                      <td className="py-2 px-3 whitespace-nowrap text-slate-600">
                                        {formatFechaDisplay(ord.fecha)}
                                      </td>
                                      <td className="py-2 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                                        {ord.numeroFacturaOrden}
                                      </td>
                                      <td className="py-2 px-3 text-slate-800">{ord.concepto}</td>
                                      <td className="py-2 px-3 text-right font-bold text-slate-900 whitespace-nowrap tabular-nums">
                                        {formatGs(ord.monto)}
                                      </td>
                                      <td className="py-2 px-2 text-center">
                                        <button
                                          type="button"
                                          disabled={savingOrdenContratoId === c.id}
                                          onClick={() => void handleEliminarOrdenEjecucion(c, ord.id)}
                                          className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer disabled:opacity-50"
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
                    </div>
                  );
                })()}
              </div>
            );
          })}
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

          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
            {/* Barra de Controles del Modal (No se imprime) */}
            <div className="uoc-no-print px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Informe Mensual de Contratos Vigentes (UOC)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Incluye foliado automático (Foja 01 de XX) y trazabilidad digital con QR para Contraloría y Auditoría Interna.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => setInformeModo('mes')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      informeModo === 'mes'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Por Mes / Año
                  </button>
                  <button
                    type="button"
                    onClick={() => setInformeModo('activos')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      informeModo === 'activos'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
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
                    className="border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white outline-none focus:border-slate-400"
                  />
                )}

                <button
                  type="button"
                  onClick={() => {
                    void handleDescargarInformeMensualPdf();
                  }}
                  disabled={isExportingInformePdf}
                  className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  {isExportingInformePdf ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  Descargar PDF
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void handleImprimirInformeMensual();
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Printer className="w-4 h-4" />
                  Imprimir / Guardar PDF
                </button>

                <button
                  type="button"
                  onClick={() => setMostrarInformeMensual(false)}
                  className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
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
    </div>
  );
};
