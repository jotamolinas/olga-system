import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  ShieldCheck,
  Building2,
  UploadCloud,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Eye,
  EyeOff,
  FileCheck,
  RefreshCw,
  Server,
  ChevronDown,
  ChevronUp,
  Pencil,
  Play,
  Link2,
  Search,
  X,
  Plus,
  Trash2,
  Rocket,
  FlaskConical,
  Users,
  Briefcase,
  HardDrive,
  Check,
  Unlink,
  Copy,
  ExternalLink,
  Download,
  Inbox,
  MoreVertical,
  Send,
  AlertTriangle,
  FileText,
  Unlock,
  MapPin,
  Phone,
  Hash,
  RotateCcw
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where
} from 'firebase/firestore';
import { deleteObject, ref } from 'firebase/storage';
import { auth, db, storage } from '../services/auth';
import {
  buildResumenVendedorSolicitud,
  DeleteSolicitudModal,
  EditSolicitudModal,
  ShareVendorModal,
  type EditSolicitudPayload
} from './SolicitudVendedorModals';

const SIFEN_API_BASE = 'https://olga-sifen-api-933976114072.us-central1.run.app';
const DEFAULT_TEST_ENDPOINT_PATH = '/api/sifen/enviar-set-prueba';

export interface ActividadEconomicaSifen {
  codigo: string;
  descripcion: string;
}

export interface EmpresaSifenDoc {
  id: string;
  ruc: string;
  razonSocial: string;
  ambiente: 'test' | 'prod';
  timbradoNumero: string;
  timbradoFecha: string;
  idCsc: string;
  csc: string;
  rutaCertificadoStorage: string;
  activo: boolean;
  establecimiento: string;
  puntoExpedicion: string;
  nombreFantasia: string;
  denominacionSucursal: string;
  tipoContribuyente?: number;
  tipoTransaccion?: number;
  numeroCasa: string;
  departamento?: number;
  departamentoDescripcion: string;
  distrito?: number;
  distritoDescripcion: string;
  ciudad?: number;
  ciudadDescripcion: string;
  direccion: string;
  telefono: string;
  correo: string;
  actividadesEconomicas: ActividadEconomicaSifen[];
}

interface ContadorCorrelativoDoc {
  id: string;
  ambiente: string;
  timbradoNumero: string;
  establecimiento: string;
  puntoExpedicion: string;
  ultimoNumero: number;
  numeroFormateado: string;
}

function parseContadorCorrelativoDoc(
  docId: string,
  data: Record<string, any>,
  fallbackEst = '001',
  fallbackPun = '001'
): ContadorCorrelativoDoc {
  const parts = docId.split('_');
  const idAmb = parts[0] && /^(prod|test)$/i.test(parts[0]) ? parts[0].toLowerCase() : '';
  const idTimbrado = parts.length >= 2 && /^\d+$/.test(parts[1]) ? parts[1] : '';
  const idEst = parts.length >= 3 && /^\d{1,3}$/.test(parts[2]) ? parts[2] : '';
  const idPun = parts.length >= 4 && /^\d{1,3}$/.test(parts[3]) ? parts[3] : '';

  const parsedUltimo = parseOptionalNumber(data.ultimoNumero);
  const ultimoNumero =
    parsedUltimo !== undefined && parsedUltimo >= 0 ? Math.floor(parsedUltimo) : 0;

  return {
    id: docId,
    ambiente: String(data.ambiente ?? idAmb ?? '').trim() || '—',
    timbradoNumero:
      String(data.timbradoNumero ?? data.timbrado ?? idTimbrado ?? '').trim() || '—',
    establecimiento: normalizeThreeDigitCode(
      String(data.establecimiento ?? idEst ?? fallbackEst),
      '001'
    ),
    puntoExpedicion: normalizeThreeDigitCode(
      String(data.puntoExpedicion ?? idPun ?? fallbackPun),
      '001'
    ),
    ultimoNumero,
    numeroFormateado:
      String(data.numeroFormateado ?? '').trim() || String(ultimoNumero).padStart(7, '0')
  };
}

interface UsuarioResumen {
  id: string;
  email: string;
  nombre: string;
  ruc: string;
  rol: string;
  sifenEstado?: string;
}

function normalizeRucKey(raw?: string): string {
  return String(raw || '')
    .replace(/\./g, '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();
}

function rucsMatch(a?: string, b?: string): boolean {
  const na = normalizeRucKey(a);
  const nb = normalizeRucKey(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const baseA = na.split('-')[0];
  const baseB = nb.split('-')[0];
  return Boolean(baseA && baseB && baseA.length >= 5 && baseA === baseB);
}

interface SifenTestResult {
  ruc: string;
  razonSocial: string;
  ambiente: 'test' | 'prod';
  endpoint: string;
  ok: boolean;
  statusKind: 'approved' | 'warning' | 'error';
  httpStatus?: number;
  codigo?: string;
  cdc?: string;
  mensaje: string;
  errorDetalle?: string;
  transmisionCodigo?: string;
  transmisionMensaje?: string;
  pdfBase64?: string;
  enlaceDescargaPdf?: string;
  isMockPreview?: boolean;
  rawPayload?: any;
  executedAt: string;
}

export interface SolicitudVendedorSifen {
  id: string;
  token: string;
  estado: 'BORRADOR' | 'EN_PROCESO' | 'APROBADO' | 'RECHAZADO';
  vendedorNombre: string;
  notas: string;
  ruc: string;
  razonSocial: string;
  ambiente: 'test' | 'prod';
  establecimiento: string;
  puntoExpedicion: string;
  timbradoNumero: string;
  timbradoFecha: string;
  idCsc: string;
  csc: string;
  claveCertificado: string;
  correo: string;
  telefono: string;
  direccion: string;
  certificadoVerificado: boolean;
  certificadoNombre: string;
  certificadoStoragePath: string;
  certificadoDownloadUrl: string;
  certificadoBase64Fallback: string;
  actividadesEconomicas: ActividadEconomicaSifen[];
}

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
    shortLabel: string;
    primary: ActividadEconomicaSifen;
    options?: ActividadEconomicaSifen[];
    optionalSecondary?: ActividadEconomicaSifen;
  }
> = {
  escribania: {
    label: 'Escribanía / Notarial',
    shortLabel: '69108 (+ 74909 opc.)',
    primary: {
      codigo: '69108',
      descripcion: 'Actividades notariales'
    },
    optionalSecondary: {
      codigo: '74909',
      descripcion: 'Otras actividades profesionales, científicas y técnicas n.c.p.'
    }
  },
  contabilidad: {
    label: 'Contabilidad / Auditoría',
    shortLabel: '69200',
    primary: {
      codigo: '69200',
      descripcion: 'Actividades de contabilidad, teneduría de libros y auditoría; consultoría fiscal'
    }
  },
  inmobiliaria: {
    label: 'Inmobiliaria',
    shortLabel: '68100 / 68200',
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
    shortLabel: '45101 / 45102',
    primary: {
      codigo: '45101',
      descripcion: 'Venta de vehículos automotores nuevos'
    },
    options: [
      {
        codigo: '45101',
        descripcion: 'Venta de vehículos automotores nuevos'
      },
      {
        codigo: '45102',
        descripcion: 'Venta de vehículos automotores usados'
      }
    ]
  }
};

interface FormState {
  ruc: string;
  razonSocial: string;
  csc: string;
  idCsc: string;
  claveCertificado: string;
  llaveMaestra: string;
  ambiente: 'test' | 'prod';
  activo: boolean;
  // Campos fiscales, sucursal y geográficos SIFEN
  nombreFantasia: string;
  denominacionSucursal: string;
  timbradoNumero?: string;
  timbradoFecha?: string;
  tipoContribuyente: string;
  tipoTransaccion: string;
  numeroCasa: string;
  departamento: string;
  departamentoDescripcion: string;
  distrito: string;
  distritoDescripcion: string;
  ciudad: string;
  ciudadDescripcion: string;
  establecimiento?: string;
  puntoExpedicion?: string;
  direccion?: string;
  telefono?: string;
  correo?: string;
}

function parseOptionalNumber(raw: unknown): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const valor = String(raw).trim();
  if (valor === '') return undefined;
  const n = Number(valor);
  if (Number.isNaN(n) || !Number.isFinite(n)) return undefined;
  return n;
}

function normalizeThreeDigitCode(raw: string | undefined, fallback = '001'): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return fallback;
  return digits.slice(0, 3).padStart(3, '0');
}

function stripUndefinedFields<T extends Record<string, any>>(obj: T): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      clean[key] = value;
    }
  }
  return clean;
}

function getTipoContribuyenteLabel(val?: number): string {
  if (val === 1) return 'Persona Física';
  if (val === 2) return 'Persona Jurídica';
  return '—';
}

function getTipoTransaccionLabel(val?: number): string {
  if (val === 1) return 'Venta de mercadería';
  if (val === 2) return 'Prestación de servicios';
  if (val === 3) return 'Mixto';
  return '—';
}

function buildSifenEmisorExtraFields(state: FormState): Record<string, any> {
  const extra: Record<string, any> = {
    establecimiento: normalizeThreeDigitCode(state.establecimiento, '001'),
    puntoExpedicion: normalizeThreeDigitCode(state.puntoExpedicion, '001'),
    timbradoNumero: (state.timbradoNumero || '').trim(),
    timbradoFecha: (state.timbradoFecha || '').trim(),
    nombreFantasia: (state.nombreFantasia || '').trim(),
    denominacionSucursal: (state.denominacionSucursal || '').trim() || 'Casa Matriz',
    numeroCasa: (state.numeroCasa || '').trim() || '0',
    direccion: (state.direccion || '').trim(),
    telefono: (state.telefono || '').trim(),
    correo: (state.correo || '').trim(),
    departamentoDescripcion: (state.departamentoDescripcion || '').trim().toUpperCase(),
    distritoDescripcion: (state.distritoDescripcion || '').trim().toUpperCase(),
    ciudadDescripcion: (state.ciudadDescripcion || '').trim().toUpperCase()
  };

  const tipoContribuyenteNum = parseOptionalNumber(state.tipoContribuyente);
  if (tipoContribuyenteNum !== undefined) {
    extra.tipoContribuyente = tipoContribuyenteNum;
  }

  const tipoTransaccionNum = parseOptionalNumber(state.tipoTransaccion);
  if (tipoTransaccionNum !== undefined) {
    extra.tipoTransaccion = tipoTransaccionNum;
  }

  const departamentoNum = parseOptionalNumber(state.departamento);
  if (departamentoNum !== undefined) {
    extra.departamento = departamentoNum;
  }

  const distritoNum = parseOptionalNumber(state.distrito);
  if (distritoNum !== undefined) {
    extra.distrito = distritoNum;
  }

  const ciudadNum = parseOptionalNumber(state.ciudad);
  if (ciudadNum !== undefined) {
    extra.ciudad = ciudadNum;
  }

  return stripUndefinedFields(extra);
}

interface NotificationState {
  type: 'success' | 'error';
  title: string;
  message: string;
  details?: any;
}

function normalizeActividadesEconomicas(raw: any): ActividadEconomicaSifen[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const codigo = String(item.codigo ?? item.cActEco ?? item.code ?? '').trim();
      const descripcion = String(item.descripcion ?? item.dDesActEco ?? item.description ?? '').trim();
      if (!codigo && !descripcion) return null;
      return { codigo, descripcion };
    })
    .filter((item): item is ActividadEconomicaSifen => Boolean(item));
}

function detectPresetFromActividades(actividades: ActividadEconomicaSifen[]): {
  preset: PresetRubroId;
  incluirSecundariaNotarial: boolean;
} {
  const codigos = new Set(actividades.map((a) => a.codigo.trim()));
  if (codigos.has('69108')) {
    return { preset: 'escribania', incluirSecundariaNotarial: codigos.has('74909') };
  }
  if (codigos.has('69200')) {
    return { preset: 'contabilidad', incluirSecundariaNotarial: false };
  }
  if (codigos.has('68100') || codigos.has('68200')) {
    return { preset: 'inmobiliaria', incluirSecundariaNotarial: false };
  }
  if (codigos.has('45101') || codigos.has('45102')) {
    return { preset: 'playa_vehiculos', incluirSecundariaNotarial: false };
  }
  return { preset: 'personalizado', incluirSecundariaNotarial: false };
}

function normalizeEmpresaDoc(docId: string, data: Record<string, any>): EmpresaSifenDoc {
  const rawAmb = String(data.ambiente ?? data.entorno ?? 'test').toLowerCase().trim();
  const ambiente: 'test' | 'prod' = rawAmb === 'prod' || rawAmb === 'produccion' ? 'prod' : 'test';

  return {
    id: docId,
    ruc: String(data.ruc || docId || '').trim(),
    razonSocial: String(data.razonSocial || data.razon_social || data.nombre || '').trim(),
    ambiente,
    timbradoNumero: String(data.timbradoNumero ?? data.timbrado ?? data.numeroTimbrado ?? '').trim(),
    timbradoFecha: String(data.timbradoFecha ?? data.fechaTimbrado ?? data.fechaInicioTimbrado ?? '').trim(),
    idCsc: String(data.idCsc ?? data.id_csc ?? '').trim(),
    csc: String(data.csc ?? '').trim(),
    rutaCertificadoStorage: String(
      data.rutaCertificadoStorage ??
        data.certificadoPath ??
        data.rutaCertificado ??
        data.certificadoStoragePath ??
        ''
    ).trim(),
    activo: data.activo === undefined ? true : Boolean(data.activo),
    establecimiento: String(data.establecimiento ?? '001').trim() || '001',
    puntoExpedicion: String(data.puntoExpedicion ?? '001').trim() || '001',
    nombreFantasia: String(data.nombreFantasia ?? '').trim(),
    denominacionSucursal: String(data.denominacionSucursal ?? '').trim() || 'Casa Matriz',
    tipoContribuyente: parseOptionalNumber(data.tipoContribuyente),
    tipoTransaccion: parseOptionalNumber(data.tipoTransaccion),
    numeroCasa: String(data.numeroCasa ?? '0').trim() || '0',
    departamento: parseOptionalNumber(data.departamento),
    departamentoDescripcion: String(data.departamentoDescripcion ?? '').trim().toUpperCase(),
    distrito: parseOptionalNumber(data.distrito),
    distritoDescripcion: String(data.distritoDescripcion ?? '').trim().toUpperCase(),
    ciudad: parseOptionalNumber(data.ciudad),
    ciudadDescripcion: String(data.ciudadDescripcion ?? '').trim().toUpperCase(),
    direccion: String(data.direccion ?? '').trim(),
    telefono: String(data.telefono ?? '').trim(),
    correo: String(data.correo ?? data.email ?? '').trim(),
    actividadesEconomicas: normalizeActividadesEconomicas(data.actividadesEconomicas)
  };
}

function buildFullSifenUrl(base: string, pathRaw: string): string {
  const trimmed = pathRaw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const cleanBase = base.replace(/\/+$/, '');
  const cleanPath = trimmed.replace(/^\/+/, '');
  return `${cleanBase}/${cleanPath}`;
}

function base64ToPdfBlobUrl(base64Raw: string): string | null {
  try {
    const cleaned = base64Raw
      .replace(/^data:application\/pdf;base64,/i, '')
      .replace(/\s+/g, '');
    if (!cleaned) return null;
    const binary = window.atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: 'application/pdf' });
    return URL.createObjectURL(blob);
  } catch (err) {
    console.error('No se pudo convertir pdf_base64 a Blob PDF:', err);
    return null;
  }
}

function formatSifenPayloadForDisplay(payload: any): string {
  if (typeof payload === 'string') return payload;
  try {
    return JSON.stringify(
      payload,
      (key, value) => {
        if (key === 'pdf_base64' && typeof value === 'string' && value.length > 240) {
          const approxKb = Math.round((value.length * 3) / 4 / 1024);
          return `[PDF base64 · ~${approxKb} KB — usar botones Ver/Descargar PDF arriba]`;
        }
        return value;
      },
      2
    );
  } catch {
    return String(payload);
  }
}

function extractSifenFields(data: any): {
  codigo?: string;
  cdc?: string;
  mensaje?: string;
  errorDetalle?: string;
  transmisionCodigo?: string;
  transmisionMensaje?: string;
  pdfBase64?: string;
  enlaceDescargaPdf?: string;
} {
  if (!data || typeof data !== 'object') {
    return { mensaje: typeof data === 'string' ? data : undefined };
  }
  const nested = data.resultado || data.sifen || data.data || data.respuesta || {};
  const transmision = data.transmision || nested.transmision || {};

  const transmisionCodigo =
    transmision.codigoRespuesta ??
    transmision.dCodRes ??
    transmision.codigo ??
    transmision.code;
  const transmisionMensaje =
    transmision.mensajeRespuesta ??
    transmision.dMsgRes ??
    transmision.mensaje ??
    transmision.message;

  const codigo =
    transmisionCodigo ??
    data.codigoSifen ??
    data.dCodRes ??
    data.codigo ??
    data.code ??
    nested.dCodRes ??
    nested.codigoSifen ??
    nested.codigo ??
    nested.code;
  const cdc =
    data.cdc ??
    data.dId ??
    transmision.cdc ??
    nested.cdc ??
    nested.dId ??
    data.de?.cdc ??
    nested.de?.cdc;
  const mensaje =
    data.mensaje ??
    transmisionMensaje ??
    data.dMsgRes ??
    data.error ??
    data.message ??
    nested.dMsgRes ??
    nested.mensaje ??
    nested.error ??
    nested.message;
  const errorDetalle =
    data.errorDetalle ??
    nested.errorDetalle ??
    (typeof data.detalle === 'string' ? data.detalle : undefined);
  const pdfBase64 =
    typeof data.pdf_base64 === 'string'
      ? data.pdf_base64
      : typeof nested.pdf_base64 === 'string'
      ? nested.pdf_base64
      : undefined;
  const enlaceDescargaPdf =
    typeof data.enlaceDescargaPdf === 'string'
      ? data.enlaceDescargaPdf
      : typeof nested.enlaceDescargaPdf === 'string'
      ? nested.enlaceDescargaPdf
      : undefined;

  const asNonEmpty = (val: any): string | undefined =>
    val !== undefined && val !== null && String(val).trim() !== '' ? String(val).trim() : undefined;

  return {
    codigo: asNonEmpty(codigo),
    cdc: asNonEmpty(cdc),
    mensaje: asNonEmpty(mensaje),
    errorDetalle: asNonEmpty(errorDetalle),
    transmisionCodigo: asNonEmpty(transmisionCodigo),
    transmisionMensaje: asNonEmpty(transmisionMensaje),
    pdfBase64: asNonEmpty(pdfBase64),
    enlaceDescargaPdf: asNonEmpty(enlaceDescargaPdf)
  };
}

export const SuperAdminOnboarding: React.FC = () => {
  const [formState, setFormState] = useState<FormState>({
    ruc: '',
    razonSocial: '',
    csc: '',
    idCsc: '0001',
    claveCertificado: '',
    llaveMaestra: '',
    ambiente: 'test',
    activo: true,
    establecimiento: '001',
    puntoExpedicion: '001',
    nombreFantasia: '',
    denominacionSucursal: 'Casa Matriz',
    timbradoNumero: '',
    timbradoFecha: '',
    tipoContribuyente: '1',
    tipoTransaccion: '2',
    numeroCasa: '0',
    departamento: '',
    departamentoDescripcion: '',
    distrito: '',
    distritoDescripcion: '',
    ciudad: '',
    ciudadDescripcion: '',
    direccion: '',
    telefono: '',
    correo: ''
  });

  // Actividad Económica (presets + personalizada)
  const [presetRubro, setPresetRubro] = useState<PresetRubroId>('escribania');
  const [incluirSecundariaNotarial, setIncluirSecundariaNotarial] = useState(false);
  const [actividadesEconomicas, setActividadesEconomicas] = useState<ActividadEconomicaSifen[]>([
    PRESET_ACTIVIDADES.escribania.primary
  ]);
  const [customActCodigo, setCustomActCodigo] = useState('');
  const [customActDescripcion, setCustomActDescripcion] = useState('');

  // Modo edición ("Editar / Pasar a Prod")
  const [editingEmpresa, setEditingEmpresa] = useState<EmpresaSifenDoc | null>(null);

  // Numeración Correlativa (empresas/{ruc}/contadores)
  const [contadores, setContadores] = useState<ContadorCorrelativoDoc[]>([]);
  const [contadorDrafts, setContadorDrafts] = useState<Record<string, string>>({});
  const [loadingContadores, setLoadingContadores] = useState(false);
  const [contadoresError, setContadoresError] = useState<string | null>(null);
  const [contadorConfirmAction, setContadorConfirmAction] = useState<{
    contadorId: string;
    mode: 'save' | 'reset';
    targetValue: number;
  } | null>(null);
  const [savingContadorId, setSavingContadorId] = useState<string | null>(null);
  const [initializingContador, setInitializingContador] = useState(false);

  const [archivoCertificado, setArchivoCertificado] = useState<File | null>(null);
  const [mostrarClaveCertificado, setMostrarClaveCertificado] = useState(false);
  const [mostrarLlaveMaestra, setMostrarLlaveMaestra] = useState(false);
  const [mostrarCamposAvanzados, setMostrarCamposAvanzados] = useState(true);

  const [loading, setLoading] = useState(false);
  const [notification, setNotification] = useState<NotificationState | null>(null);

  // Estado real-time de Empresas SIFEN Cargadas
  const [authReady, setAuthReady] = useState<boolean>(Boolean(auth?.currentUser));
  const [empresas, setEmpresas] = useState<EmpresaSifenDoc[]>([]);
  const [loadingEmpresas, setLoadingEmpresas] = useState(true);
  const [empresasError, setEmpresasError] = useState<string | null>(null);
  const [busquedaEmpresas, setBusquedaEmpresas] = useState('');

  // Usuarios para "Vincular Usuario"
  const [usuarios, setUsuarios] = useState<UsuarioResumen[]>([]);
  const [loadingUsuarios, setLoadingUsuarios] = useState(false);
  const [linkModalEmpresa, setLinkModalEmpresa] = useState<EmpresaSifenDoc | null>(null);
  const [busquedaUsuarios, setBusquedaUsuarios] = useState('');
  const [vinculandoUserId, setVinculandoUserId] = useState<string | null>(null);
  const [linkFeedback, setLinkFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Estado "Ejecutar Test SIFEN"
  const [testModalEmpresa, setTestModalEmpresa] = useState<EmpresaSifenDoc | null>(null);
  const [testEndpointPath, setTestEndpointPath] = useState<string>(DEFAULT_TEST_ENDPOINT_PATH);
  const [testingRuc, setTestingRuc] = useState<string | null>(null);
  const [testingMode, setTestingMode] = useState<'real' | 'mock' | null>(null);
  const [testResult, setTestResult] = useState<SifenTestResult | null>(null);
  const [testPdfBlobUrl, setTestPdfBlobUrl] = useState<string | null>(null);
  const [downloadingTestPdf, setDownloadingTestPdf] = useState(false);

  // Solicitudes externas de vendedores (/onboarding/sifen?token=...)
  const [solicitudesExternas, setSolicitudesExternas] = useState<SolicitudVendedorSifen[]>([]);
  const [loadingSolicitudes, setLoadingSolicitudes] = useState(true);
  const [generandoEnlace, setGenerandoEnlace] = useState(false);
  const [ultimoEnlaceGenerado, setUltimoEnlaceGenerado] = useState<string>('');
  const [enlaceCopiadoId, setEnlaceCopiadoId] = useState<string | null>(null);

  // Menú de 3 puntos y modales de Solicitudes Recibidas
  const [openSolicitudMenuId, setOpenSolicitudMenuId] = useState<string | null>(null);
  const [editModalSolicitud, setEditModalSolicitud] = useState<SolicitudVendedorSifen | null>(null);
  const [savingEditSolicitud, setSavingEditSolicitud] = useState(false);
  const [editSolicitudError, setEditSolicitudError] = useState<string | null>(null);
  const [shareModalSolicitud, setShareModalSolicitud] = useState<SolicitudVendedorSifen | null>(null);
  const [shareModalText, setShareModalText] = useState('');
  const [shareCopiedRecently, setShareCopiedRecently] = useState(false);
  const [deleteModalSolicitud, setDeleteModalSolicitud] = useState<SolicitudVendedorSifen | null>(null);
  const [deletingSolicitud, setDeletingSolicitud] = useState(false);
  const [deleteSolicitudError, setDeleteSolicitudError] = useState<string | null>(null);
  const [solicitudToast, setSolicitudToast] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Estado para desbloqueo automático SIFEN (Prod/Test) y vínculo rápido por correo o UID
  const [approvingProdEmpresaId, setApprovingProdEmpresaId] = useState<string | null>(null);
  const [quickUnlockModal, setQuickUnlockModal] = useState<{
    empresaId: string;
    ruc: string;
    razonSocial: string;
    targetEstado: 'prod' | 'test';
  } | null>(null);
  const [quickUnlockInput, setQuickUnlockInput] = useState<string>('');
  const [quickUnlockLoading, setQuickUnlockLoading] = useState<boolean>(false);
  const [quickUnlockError, setQuickUnlockError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const formSectionRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const testPdfBlobUrlRef = useRef<string | null>(null);

  const limpiarTestPdfBlobUrl = () => {
    if (testPdfBlobUrlRef.current) {
      URL.revokeObjectURL(testPdfBlobUrlRef.current);
      testPdfBlobUrlRef.current = null;
    }
    setTestPdfBlobUrl(null);
  };

  const mostrarToastSolicitud = (type: 'success' | 'error', message: string) => {
    setSolicitudToast({ type, message });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setSolicitudToast(null);
      toastTimerRef.current = null;
    }, 3500);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (testPdfBlobUrlRef.current) {
        URL.revokeObjectURL(testPdfBlobUrlRef.current);
        testPdfBlobUrlRef.current = null;
      }
    };
  }, []);

  // Cerrar menú desplegable de 3 puntos al hacer clic fuera o presionar Escape
  useEffect(() => {
    if (!openSolicitudMenuId) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest('[data-solicitud-menu-root]')) {
        setOpenSolicitudMenuId(null);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenSolicitudMenuId(null);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openSolicitudMenuId]);

  // Escuchar sesión autenticada
  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      setAuthReady(Boolean(user));
    });
    return () => unsubscribeAuth();
  }, []);

  // Suscripción en tiempo real a la colección `empresas`
  useEffect(() => {
    if (!authReady) {
      setLoadingEmpresas(false);
      return;
    }

    setLoadingEmpresas(true);
    setEmpresasError(null);

    const empresasQuery = query(collection(db, 'empresas'), limit(100));
    const unsubscribe = onSnapshot(
      empresasQuery,
      (snapshot) => {
        const list = snapshot.docs
          .map((d) => normalizeEmpresaDoc(d.id, d.data() as Record<string, any>))
          .sort((a, b) => a.razonSocial.localeCompare(b.razonSocial, 'es', { sensitivity: 'base' }));
        setEmpresas(list);
        setLoadingEmpresas(false);
        setEmpresasError(null);
      },
      (error) => {
        console.error('Error leyendo colección empresas en tiempo real:', error);
        setEmpresasError(error.message || 'No se pudo leer la colección empresas de Firestore.');
        setLoadingEmpresas(false);
      }
    );

    return () => unsubscribe();
  }, [authReady]);

  // Suscripción en tiempo real a solicitudes externas de vendedores (`sifen_onboarding_solicitudes`)
  useEffect(() => {
    if (!authReady) {
      setLoadingSolicitudes(false);
      return;
    }

    setLoadingSolicitudes(true);
    const qSolicitudes = query(collection(db, 'sifen_onboarding_solicitudes'), limit(50));
    const unsubscribe = onSnapshot(
      qSolicitudes,
      (snapshot) => {
        const list: SolicitudVendedorSifen[] = snapshot.docs
          .map((d) => {
            const data = d.data() as Record<string, any>;
            const rawEstado = String(data.estado || 'BORRADOR').toUpperCase();
            const estado: SolicitudVendedorSifen['estado'] =
              rawEstado === 'EN_PROCESO' || rawEstado === 'APROBADO' || rawEstado === 'RECHAZADO'
                ? rawEstado
                : 'BORRADOR';
            const ambiente: 'test' | 'prod' =
              String(data.ambiente || 'test').toLowerCase() === 'prod' ? 'prod' : 'test';
            return {
              id: d.id,
              token: String(data.token || d.id),
              estado,
              vendedorNombre: String(data.vendedorNombre || '').trim(),
              notas: String(data.notas ?? data.notasVendedor ?? '').trim(),
              ruc: String(data.ruc || '').trim(),
              razonSocial: String(data.razonSocial || '').trim(),
              ambiente,
              establecimiento: String(data.establecimiento || '001').trim(),
              puntoExpedicion: String(data.puntoExpedicion || '001').trim(),
              timbradoNumero: String(data.timbradoNumero || '').trim(),
              timbradoFecha: String(data.timbradoFecha || '').trim(),
              idCsc: String(data.idCsc || '0001').trim(),
              csc: String(data.csc || '').trim(),
              claveCertificado: String(data.claveCertificado || ''),
              correo: String(data.correo || '').trim(),
              telefono: String(data.telefono || '').trim(),
              direccion: String(data.direccion || '').trim(),
              certificadoVerificado: Boolean(data.certificadoVerificado),
              certificadoNombre: String(data.certificadoNombre || '').trim(),
              certificadoStoragePath: String(data.certificadoStoragePath || '').trim(),
              certificadoDownloadUrl: String(data.certificadoDownloadUrl || '').trim(),
              certificadoBase64Fallback: String(data.certificadoBase64Fallback || ''),
              actividadesEconomicas: normalizeActividadesEconomicas(data.actividadesEconomicas)
            };
          })
          .sort((a, b) => {
            const order: Record<string, number> = { EN_PROCESO: 0, BORRADOR: 1, RECHAZADO: 2, APROBADO: 3 };
            return (order[a.estado] ?? 9) - (order[b.estado] ?? 9);
          });
        setSolicitudesExternas(list);
        setLoadingSolicitudes(false);
      },
      (err) => {
        console.error('Error leyendo sifen_onboarding_solicitudes:', err);
        setLoadingSolicitudes(false);
      }
    );

    return () => unsubscribe();
  }, [authReady]);

  // Cargar usuarios para mostrar vínculos y alimentar el modal "Vincular Usuario"
  const cargarUsuarios = async () => {
    if (!auth?.currentUser) return;
    setLoadingUsuarios(true);
    try {
      const snap = await getDocs(query(collection(db, 'users'), limit(300)));
      const list: UsuarioResumen[] = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, any>;
          return {
            id: d.id,
            email: String(data.email || data.correo || '').trim(),
            nombre: String(data.nombre || data.displayName || data.razonSocial || '').trim(),
            ruc: String(data.ruc || data.empresaRuc || '').trim(),
            rol: String(data.rol || data.role || data.perfil || '').trim(),
            sifenEstado: String(data.sifenEstado || '').trim().toLowerCase()
          };
        })
        .sort((a, b) => (a.email || a.nombre || a.id).localeCompare(b.email || b.nombre || b.id, 'es', { sensitivity: 'base' }));
      setUsuarios(list);
    } catch (err) {
      console.error('Error cargando usuarios:', err);
    } finally {
      setLoadingUsuarios(false);
    }
  };

  useEffect(() => {
    if (!authReady) return;
    void cargarUsuarios();
  }, [authReady]);

  const usuariosPorRuc = useMemo(() => {
    const map = new Map<string, UsuarioResumen[]>();
    for (const emp of empresas) {
      const matched = usuarios.filter((u) => rucsMatch(u.ruc, emp.ruc));
      if (matched.length > 0) {
        map.set(emp.ruc, matched);
      }
    }
    return map;
  }, [usuarios, empresas]);

  const empresasFiltradas = useMemo(() => {
    const term = busquedaEmpresas.trim().toLowerCase();
    if (!term) return empresas;
    return empresas.filter((emp) => {
      const linkedEmails = (usuariosPorRuc.get(emp.ruc) || []).map((u) => u.email.toLowerCase()).join(' ');
      return (
        emp.ruc.toLowerCase().includes(term) ||
        emp.razonSocial.toLowerCase().includes(term) ||
        emp.ambiente.toLowerCase().includes(term) ||
        emp.timbradoNumero.toLowerCase().includes(term) ||
        emp.telefono.toLowerCase().includes(term) ||
        emp.ciudadDescripcion.toLowerCase().includes(term) ||
        emp.departamentoDescripcion.toLowerCase().includes(term) ||
        linkedEmails.includes(term)
      );
    });
  }, [empresas, busquedaEmpresas, usuariosPorRuc]);

  const statsEmpresas = useMemo(() => {
    let prod = 0;
    let test = 0;
    let activas = 0;
    for (const emp of empresas) {
      if (emp.ambiente === 'prod') prod += 1;
      else test += 1;
      if (emp.activo) activas += 1;
    }
    return { total: empresas.length, prod, test, activas };
  }, [empresas]);

  const usuariosFiltradosModal = useMemo(() => {
    const term = busquedaUsuarios.trim().toLowerCase();
    if (!term) return usuarios;
    return usuarios.filter(
      (u) =>
        u.email.toLowerCase().includes(term) ||
        u.nombre.toLowerCase().includes(term) ||
        u.ruc.toLowerCase().includes(term) ||
        u.id.toLowerCase().includes(term)
    );
  }, [usuarios, busquedaUsuarios]);

  // Handlers de Actividad Económica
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

  const toggleOpcionPreset = (opcion: ActividadEconomicaSifen) => {
    setActividadesEconomicas((prev) => {
      const existe = prev.some((a) => a.codigo === opcion.codigo);
      if (existe) {
        return prev.filter((a) => a.codigo !== opcion.codigo);
      }
      return [...prev, opcion];
    });
  };

  const agregarActividadPersonalizada = () => {
    const codigo = customActCodigo.trim();
    const descripcion = customActDescripcion.trim();
    if (!codigo || !descripcion) {
      setNotification({
        type: 'error',
        title: 'Actividad económica incompleta',
        message: 'Ingresá tanto el código (ej: 69108) como la descripción de la actividad económica.'
      });
      return;
    }
    setActividadesEconomicas((prev) => {
      const filtered = prev.filter((a) => a.codigo !== codigo);
      return [...filtered, { codigo, descripcion }];
    });
    setCustomActCodigo('');
    setCustomActDescripcion('');
    setNotification(null);
  };

  const eliminarActividad = (codigo: string) => {
    setActividadesEconomicas((prev) => prev.filter((a) => a.codigo !== codigo));
    if (codigo === '74909') {
      setIncluirSecundariaNotarial(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormState((prev) => ({
      ...prev,
      [name]: value
    }));
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      if (!file.name.toLowerCase().endsWith('.p12') && !file.name.toLowerCase().endsWith('.pfx')) {
        setNotification({
          type: 'error',
          title: 'Formato de archivo inválido',
          message: 'El certificado debe ser un archivo digital con extensión .p12 o .pfx.'
        });
        return;
      }
      setArchivoCertificado(file);
      setNotification(null);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const file = e.dataTransfer.files[0];
      if (!file.name.toLowerCase().endsWith('.p12') && !file.name.toLowerCase().endsWith('.pfx')) {
        setNotification({
          type: 'error',
          title: 'Formato de archivo inválido',
          message: 'El certificado debe ser un archivo digital con extensión .p12 o .pfx.'
        });
        return;
      }
      setArchivoCertificado(file);
      setNotification(null);
    }
  };

  const resetFormulario = (mantenerLlaveMaestra = true) => {
    setEditingEmpresa(null);
    setContadores([]);
    setContadorDrafts({});
    setContadoresError(null);
    setContadorConfirmAction(null);
    setFormState((prev) => ({
      ruc: '',
      razonSocial: '',
      csc: '',
      idCsc: '0001',
      claveCertificado: '',
      llaveMaestra: mantenerLlaveMaestra ? prev.llaveMaestra : '',
      ambiente: 'test',
      activo: true,
      establecimiento: '001',
      puntoExpedicion: '001',
      nombreFantasia: '',
      denominacionSucursal: 'Casa Matriz',
      timbradoNumero: '',
      timbradoFecha: '',
      tipoContribuyente: '1',
      tipoTransaccion: '2',
      numeroCasa: '0',
      departamento: '',
      departamentoDescripcion: '',
      distrito: '',
      distritoDescripcion: '',
      ciudad: '',
      ciudadDescripcion: '',
      direccion: '',
      telefono: '',
      correo: ''
    }));
    setPresetRubro('escribania');
    setIncluirSecundariaNotarial(false);
    setActividadesEconomicas([PRESET_ACTIVIDADES.escribania.primary]);
    setCustomActCodigo('');
    setCustomActDescripcion('');
    setArchivoCertificado(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Cargar subcolección empresas/{ruc}/contadores al editar una empresa
  const cargarContadoresEmpresa = async (
    empresaDocId: string,
    fallbackEst = editingEmpresa?.establecimiento || '001',
    fallbackPun = editingEmpresa?.puntoExpedicion || '001'
  ) => {
    const cleanId = empresaDocId.trim();
    if (!cleanId || !authReady) {
      setContadores([]);
      setContadorDrafts({});
      return;
    }
    setLoadingContadores(true);
    setContadoresError(null);
    setContadorConfirmAction(null);
    try {
      const snap = await getDocs(
        query(collection(db, 'empresas', cleanId, 'contadores'), limit(50))
      );
      const list: ContadorCorrelativoDoc[] = snap.docs.map((d) =>
        parseContadorCorrelativoDoc(d.id, d.data() || {}, fallbackEst, fallbackPun)
      );
      list.sort((a, b) => a.id.localeCompare(b.id, 'es'));
      const drafts: Record<string, string> = {};
      for (const c of list) {
        drafts[c.id] = String(c.ultimoNumero);
      }
      setContadores(list);
      setContadorDrafts(drafts);
    } catch (err: any) {
      console.error('Error cargando contadores correlativos:', err);
      setContadoresError(err?.message || 'No se pudieron leer los contadores de esta empresa.');
    } finally {
      setLoadingContadores(false);
    }
  };

  const editingEmpresaId = editingEmpresa?.id || '';
  const editingEmpresaEst = editingEmpresa?.establecimiento || '001';
  const editingEmpresaPun = editingEmpresa?.puntoExpedicion || '001';
  useEffect(() => {
    if (!editingEmpresaId || !authReady) {
      setContadores([]);
      setContadorDrafts({});
      setContadoresError(null);
      setContadorConfirmAction(null);
      return;
    }
    let active = true;
    const load = async () => {
      setLoadingContadores(true);
      setContadoresError(null);
      setContadorConfirmAction(null);
      try {
        const snap = await getDocs(
          query(collection(db, 'empresas', editingEmpresaId, 'contadores'), limit(50))
        );
        if (!active) return;
        const list: ContadorCorrelativoDoc[] = snap.docs.map((d) =>
          parseContadorCorrelativoDoc(d.id, d.data() || {}, editingEmpresaEst, editingEmpresaPun)
        );
        list.sort((a, b) => a.id.localeCompare(b.id, 'es'));
        const drafts: Record<string, string> = {};
        for (const c of list) {
          drafts[c.id] = String(c.ultimoNumero);
        }
        setContadores(list);
        setContadorDrafts(drafts);
      } catch (err: any) {
        if (!active) return;
        console.error('Error cargando contadores correlativos:', err);
        setContadoresError(err?.message || 'No se pudieron leer los contadores de esta empresa.');
      } finally {
        if (active) setLoadingContadores(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [editingEmpresaId, editingEmpresaEst, editingEmpresaPun, authReady]);

  const solicitarGuardarContador = (contador: ContadorCorrelativoDoc) => {
    const rawDraft = (contadorDrafts[contador.id] ?? String(contador.ultimoNumero)).trim();
    if (rawDraft === '' || !/^\d+$/.test(rawDraft)) {
      setContadoresError('Ingresá un número entero válido mayor o igual a 0.');
      return;
    }
    const parsed = Number(rawDraft);
    if (!Number.isInteger(parsed) || parsed < 0) {
      setContadoresError('El último número debe ser un entero mayor o igual a 0.');
      return;
    }
    setContadoresError(null);
    setContadorConfirmAction({
      contadorId: contador.id,
      mode: 'save',
      targetValue: parsed
    });
  };

  const handleConfirmarActualizacionContador = async (
    contador: ContadorCorrelativoDoc,
    targetValue: number,
    mode: 'save' | 'reset'
  ) => {
    if (!editingEmpresa?.id) return;
    const safeInt = Number.isInteger(targetValue) && targetValue >= 0 ? targetValue : 0;
    const numeroFormateado = String(safeInt).padStart(7, '0');
    setSavingContadorId(contador.id);
    setContadoresError(null);
    try {
      await setDoc(
        doc(db, 'empresas', editingEmpresa.id, 'contadores', contador.id),
        {
          ultimoNumero: safeInt,
          numeroFormateado,
          actualizadoEn: new Date().toISOString()
        },
        { merge: true }
      );
      setContadorConfirmAction(null);
      await cargarContadoresEmpresa(editingEmpresa.id);
      const proxima = `${contador.establecimiento}-${contador.puntoExpedicion}-${String(
        safeInt + 1
      ).padStart(7, '0')}`;
      mostrarToastSolicitud(
        'success',
        mode === 'reset'
          ? `Contador "${contador.id}" reseteado a 0 · Próxima factura: ${proxima}`
          : `Contador "${contador.id}" actualizado a ${safeInt} · Próxima factura: ${proxima}`
      );
    } catch (err: any) {
      console.error('Error actualizando contador correlativo:', err);
      setContadoresError(err?.message || `No se pudo actualizar el contador ${contador.id}.`);
      mostrarToastSolicitud('error', err?.message || 'Error al actualizar el contador.');
    } finally {
      setSavingContadorId(null);
    }
  };

  const handleInicializarContadorActual = async () => {
    if (!editingEmpresa?.id) return;
    const ambiente = formState.ambiente || editingEmpresa.ambiente || 'test';
    const timbradoNumero = (formState.timbradoNumero || editingEmpresa.timbradoNumero || '').trim();
    const establecimiento = normalizeThreeDigitCode(
      formState.establecimiento || editingEmpresa.establecimiento,
      '001'
    );
    const puntoExpedicion = normalizeThreeDigitCode(
      formState.puntoExpedicion || editingEmpresa.puntoExpedicion,
      '001'
    );

    if (!timbradoNumero) {
      setContadoresError(
        'Completá el Nº de Timbrado en el formulario antes de inicializar el contador actual.'
      );
      return;
    }

    const docId = `${ambiente}_${timbradoNumero}_${establecimiento}_${puntoExpedicion}_tipo1`;
    setInitializingContador(true);
    setContadoresError(null);
    try {
      await setDoc(
        doc(db, 'empresas', editingEmpresa.id, 'contadores', docId),
        {
          ambiente,
          timbradoNumero,
          establecimiento,
          puntoExpedicion,
          tipoDocumento: 1,
          ultimoNumero: 0,
          numeroFormateado: '0000000',
          actualizadoEn: new Date().toISOString()
        },
        { merge: true }
      );
      await cargarContadoresEmpresa(editingEmpresa.id);
      mostrarToastSolicitud(
        'success',
        `Contador "${docId}" inicializado en 0 · Próxima factura: ${establecimiento}-${puntoExpedicion}-0000001`
      );
    } catch (err: any) {
      console.error('Error inicializando contador correlativo:', err);
      setContadoresError(err?.message || 'No se pudo inicializar el contador en Firestore.');
      mostrarToastSolicitud('error', err?.message || 'Error al inicializar el contador.');
    } finally {
      setInitializingContador(false);
    }
  };

  // Acción 1: Precargar empresa en el formulario para "Editar / Pasar a Prod"
  const iniciarEdicionEmpresa = (empresa: EmpresaSifenDoc) => {
    setNotification(null);
    setEditingEmpresa(empresa);
    setFormState((prev) => ({
      ...prev,
      ruc: empresa.ruc,
      razonSocial: empresa.razonSocial,
      csc: empresa.csc,
      idCsc: empresa.idCsc || '0001',
      claveCertificado: '',
      ambiente: empresa.ambiente,
      activo: empresa.activo,
      establecimiento: empresa.establecimiento || '001',
      puntoExpedicion: empresa.puntoExpedicion || '001',
      nombreFantasia: empresa.nombreFantasia || '',
      denominacionSucursal: empresa.denominacionSucursal || 'Casa Matriz',
      timbradoNumero: empresa.timbradoNumero || '',
      timbradoFecha: empresa.timbradoFecha || '',
      tipoContribuyente:
        empresa.tipoContribuyente !== undefined ? String(empresa.tipoContribuyente) : '1',
      tipoTransaccion:
        empresa.tipoTransaccion !== undefined ? String(empresa.tipoTransaccion) : '2',
      numeroCasa: empresa.numeroCasa || '0',
      departamento: empresa.departamento !== undefined ? String(empresa.departamento) : '',
      departamentoDescripcion: empresa.departamentoDescripcion || '',
      distrito: empresa.distrito !== undefined ? String(empresa.distrito) : '',
      distritoDescripcion: empresa.distritoDescripcion || '',
      ciudad: empresa.ciudad !== undefined ? String(empresa.ciudad) : '',
      ciudadDescripcion: empresa.ciudadDescripcion || '',
      direccion: empresa.direccion || '',
      telefono: empresa.telefono || '',
      correo: empresa.correo || ''
    }));

    const acts =
      empresa.actividadesEconomicas.length > 0
        ? empresa.actividadesEconomicas
        : [PRESET_ACTIVIDADES.escribania.primary];
    const detected = detectPresetFromActividades(acts);
    setPresetRubro(detected.preset);
    setIncluirSecundariaNotarial(detected.incluirSecundariaNotarial);
    setActividadesEconomicas(acts);

    setArchivoCertificado(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setMostrarCamposAvanzados(true);
    setTimeout(() => {
      formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotification(null);

    const rucTrim = formState.ruc.trim();
    const razonTrim = formState.razonSocial.trim();
    const idCscTrim = formState.idCsc.trim();
    const cscTrim = formState.csc.trim();
    const actividadesLimpias = actividadesEconomicas
      .map((a) => ({ codigo: a.codigo.trim(), descripcion: a.descripcion.trim() }))
      .filter((a) => a.codigo && a.descripcion);

    if (!rucTrim) {
      setNotification({
        type: 'error',
        title: 'Campo Requerido',
        message: 'Por favor, ingrese el RUC del emisor (ej: 80001234-5).'
      });
      return;
    }

    if (!razonTrim) {
      setNotification({
        type: 'error',
        title: 'Campo Requerido',
        message: 'Por favor, ingrese la Razón Social del contribuyente.'
      });
      return;
    }

    // Flujo 1: Edición directa en Firestore cuando se edita una empresa existente SIN reemplazar certificado .p12
    const esEdicionSoloFirestore = Boolean(editingEmpresa && !archivoCertificado);

    if (esEdicionSoloFirestore && editingEmpresa) {
      setLoading(true);
      try {
        const docId = editingEmpresa.id || rucTrim;
        const extraFields = buildSifenEmisorExtraFields(formState);
        // Merge seguro: nunca sobreescribe csc, idCsc, claveCertificado, rutaCertificadoStorage ni actividadesEconomicas
        const updatePayload: Record<string, any> = stripUndefinedFields({
          ruc: rucTrim,
          razonSocial: razonTrim,
          ambiente: formState.ambiente,
          activo: formState.activo,
          ...extraFields,
          actualizadoEn: new Date().toISOString()
        });

        await setDoc(doc(db, 'empresas', docId), updatePayload, { merge: true });

        // Reflejar al instante en la tarjeta sin esperar latencia de red
        const updatedNormalized = normalizeEmpresaDoc(docId, {
          ...editingEmpresa,
          ...updatePayload
        });
        setEmpresas((prev) =>
          prev.map((emp) => (emp.id === docId ? updatedNormalized : emp))
        );

        // Sincronizar automáticamente `sifenEstado` en users/{uid} vinculados por RUC
        const syncRes = await sincronizarSifenEstadoPorRuc(rucTrim, formState.ambiente);

        if (syncRes.matchedCount > 0) {
          if (formState.ambiente === 'prod') {
            mostrarToastSolicitud(
              'success',
              'SIFEN aprobado en Producción · Módulo desbloqueado para el cliente'
            );
          } else {
            mostrarToastSolicitud(
              'success',
              `Empresa pasada a Test · sifenEstado actualizado a 'test' en ${syncRes.matchedCount} cuenta(s)`
            );
          }
        } else {
          abrirModalVinculoRapidoSifen({
            empresaId: docId,
            ruc: rucTrim,
            razonSocial: razonTrim,
            targetEstado: formState.ambiente
          });
        }

        setNotification({
          type: 'success',
          title:
            formState.ambiente === 'prod'
              ? 'SIFEN aprobado en Producción · Módulo desbloqueado'
              : 'Empresa SIFEN actualizada',
          message:
            syncRes.matchedCount > 0
              ? `Se sincronizó empresas/${docId} (${formState.ambiente.toUpperCase()}) y se actualizó sifenEstado='${formState.ambiente}' en ${syncRes.matchedCount} usuario(s) vinculado(s).`
              : `Se sincronizó empresas/${docId} (${formState.ambiente.toUpperCase()}). No se encontró un usuario vinculado por RUC: podés ingresar su correo o UID ahora para desbloquearlo.`,
          details: {
            ruc: rucTrim,
            razonSocial: razonTrim,
            rutaCertificadoStorage: editingEmpresa.rutaCertificadoStorage || 'Sin cambios'
          }
        });
        resetFormulario(true);
      } catch (err: any) {
        console.error('Error actualizando empresa en Firestore:', err);
        setNotification({
          type: 'error',
          title: 'Error al actualizar en Firestore',
          message: err.message || 'No se pudieron guardar los cambios en la colección empresas.'
        });
      } finally {
        setLoading(false);
      }
      return;
    }

    // Flujo 2: Alta nueva o reemplazo de certificado vía olga-sifen-api + merge fiscal/geográfico en Firestore
    if (!idCscTrim) {
      setNotification({
        type: 'error',
        title: 'Campo Requerido',
        message: 'Por favor, ingrese el Identificador de CSC (ej: 0001).'
      });
      return;
    }

    if (actividadesLimpias.length === 0) {
      setNotification({
        type: 'error',
        title: 'Actividad Económica Requerida',
        message: 'Seleccioná al menos un preset o agregá una Actividad Económica (código y descripción).'
      });
      return;
    }

    if (!cscTrim) {
      setNotification({
        type: 'error',
        title: 'Campo Requerido',
        message: 'Por favor, ingrese el Código de Seguridad del Contribuyente (CSC).'
      });
      return;
    }

    if (!formState.claveCertificado.trim()) {
      setNotification({
        type: 'error',
        title: 'Campo Requerido',
        message: 'Por favor, ingrese la contraseña del certificado digital (.p12).'
      });
      return;
    }

    if (!formState.llaveMaestra.trim()) {
      setNotification({
        type: 'error',
        title: 'Campo Requerido',
        message: 'Por favor, ingrese la Llave Maestra (SUPERADMIN_API_KEY).'
      });
      return;
    }

    if (!archivoCertificado) {
      setNotification({
        type: 'error',
        title: 'Archivo Requerido',
        message: 'Debe adjuntar el archivo del certificado digital (.p12).'
      });
      return;
    }

    setLoading(true);

    try {
      const payload = new FormData();
      payload.append('ruc', rucTrim);
      payload.append('razonSocial', razonTrim);
      payload.append('csc', cscTrim);
      payload.append('idCsc', idCscTrim);
      payload.append('claveCertificado', formState.claveCertificado.trim());
      payload.append('ambiente', formState.ambiente);
      payload.append('activo', String(formState.activo));
      payload.append('actividadesEconomicas', JSON.stringify(actividadesLimpias));

      const extraFields = buildSifenEmisorExtraFields(formState);

      payload.append('establecimiento', extraFields.establecimiento);
      payload.append('puntoExpedicion', extraFields.puntoExpedicion);
      payload.append('denominacionSucursal', extraFields.denominacionSucursal);
      payload.append('numeroCasa', extraFields.numeroCasa);
      if (extraFields.nombreFantasia) payload.append('nombreFantasia', extraFields.nombreFantasia);
      if (extraFields.tipoContribuyente !== undefined) {
        payload.append('tipoContribuyente', String(extraFields.tipoContribuyente));
      }
      if (extraFields.tipoTransaccion !== undefined) {
        payload.append('tipoTransaccion', String(extraFields.tipoTransaccion));
      }
      if (extraFields.timbradoNumero) payload.append('timbradoNumero', extraFields.timbradoNumero);
      if (extraFields.timbradoFecha) payload.append('timbradoFecha', extraFields.timbradoFecha);
      if (extraFields.direccion) payload.append('direccion', extraFields.direccion);
      if (extraFields.telefono) payload.append('telefono', extraFields.telefono);
      if (extraFields.correo) payload.append('correo', extraFields.correo);
      if (extraFields.departamento !== undefined) payload.append('departamento', String(extraFields.departamento));
      if (extraFields.departamentoDescripcion) payload.append('departamentoDescripcion', extraFields.departamentoDescripcion);
      if (extraFields.distrito !== undefined) payload.append('distrito', String(extraFields.distrito));
      if (extraFields.distritoDescripcion) payload.append('distritoDescripcion', extraFields.distritoDescripcion);
      if (extraFields.ciudad !== undefined) payload.append('ciudad', String(extraFields.ciudad));
      if (extraFields.ciudadDescripcion) payload.append('ciudadDescripcion', extraFields.ciudadDescripcion);

      payload.append('certificado', archivoCertificado);

      const endpoint = `${SIFEN_API_BASE}/api/admin/onboarding`;

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'x-superadmin-api-key': formState.llaveMaestra.trim()
        },
        body: payload
      });

      const responseData = await response.json();

      if (response.ok && responseData.success) {
        // Persistir inmediatamente los campos fiscales y geográficos nuevos con merge: true
        // sin sobreescribir csc, idCsc, claveCertificado, rutaCertificadoStorage ni actividadesEconomicas
        const docId = String(responseData.inquilino?.id || responseData.inquilino?.ruc || editingEmpresa?.id || rucTrim).trim();
        const firestoreSyncPayload = stripUndefinedFields({
          ...extraFields,
          actualizadoEn: new Date().toISOString()
        });
        try {
          await setDoc(doc(db, 'empresas', docId), firestoreSyncPayload, { merge: true });

          const syncedNormalized = normalizeEmpresaDoc(docId, {
            ...(editingEmpresa || {}),
            ...(responseData.inquilino || {}),
            ruc: rucTrim,
            razonSocial: razonTrim,
            ambiente: formState.ambiente,
            activo: formState.activo,
            actividadesEconomicas: actividadesLimpias,
            ...firestoreSyncPayload
          });
          setEmpresas((prev) => {
            const exists = prev.some((emp) => emp.id === docId);
            if (exists) {
              return prev.map((emp) => (emp.id === docId ? syncedNormalized : emp));
            }
            return [syncedNormalized, ...prev].sort((a, b) =>
              a.razonSocial.localeCompare(b.razonSocial, 'es')
            );
          });
        } catch (syncErr) {
          console.warn('Onboarding OK en Cloud Run, advertencia al sincronizar datos fiscales/geográficos en Firestore:', syncErr);
        }

        // Sincronizar automáticamente `sifenEstado` en el usuario vinculado por RUC
        const syncRes = await sincronizarSifenEstadoPorRuc(rucTrim, formState.ambiente);
        if (syncRes.matchedCount > 0) {
          if (formState.ambiente === 'prod') {
            mostrarToastSolicitud(
              'success',
              'SIFEN aprobado en Producción · Módulo desbloqueado para el cliente'
            );
          } else {
            mostrarToastSolicitud(
              'success',
              `sifenEstado actualizado a 'test' en ${syncRes.matchedCount} usuario(s)`
            );
          }
        } else if (formState.ambiente === 'prod' || editingEmpresa) {
          abrirModalVinculoRapidoSifen({
            empresaId: docId,
            ruc: rucTrim,
            razonSocial: razonTrim,
            targetEstado: formState.ambiente
          });
        }

        setNotification({
          type: 'success',
          title: editingEmpresa ? '¡Empresa y Certificado Actualizados!' : '¡Inquilino Registrado Exitosamente!',
          message:
            responseData.mensaje ||
            `La empresa ${responseData.inquilino?.razonSocial || razonTrim} fue configurada correctamente en el ecosistema SaaS.`,
          details: responseData.inquilino
        });
        resetFormulario(true);
      } else {
        setNotification({
          type: 'error',
          title: 'Error de Onboarding',
          message:
            responseData.mensaje ||
            responseData.error ||
            `Error del servidor (${response.status}): ${response.statusText}`
        });
      }
    } catch (err: any) {
      console.error('Error al enviar onboarding a Cloud Run:', err);
      setNotification({
        type: 'error',
        title: 'Error de Conexión',
        message:
          err.message ||
          'No fue posible conectar con el microservicio SIFEN Cloud Run. Verifique su conexión y vuelva a intentarlo.'
      });
    } finally {
      setLoading(false);
    }
  };

  // Acción 2: Ejecutar Test SIFEN contra olga-sifen-api
  const cerrarModalTestSifen = () => {
    limpiarTestPdfBlobUrl();
    setTestModalEmpresa(null);
    setTestResult(null);
  };

  const abrirModalTestSifen = (empresa: EmpresaSifenDoc) => {
    limpiarTestPdfBlobUrl();
    setTestModalEmpresa(empresa);
    setTestResult(null);
    if (formState.llaveMaestra.trim()) {
      void ejecutarTestSifen(empresa, formState.llaveMaestra.trim(), testEndpointPath);
    }
  };

  const descargarPdfTestSifen = async (result: SifenTestResult) => {
    const fileName = 'factura_prueba.pdf';

    // Prioridad 1: Blob URL generada desde pdf_base64
    if (testPdfBlobUrlRef.current) {
      const a = document.createElement('a');
      a.href = testPdfBlobUrlRef.current;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }

    // Fallback si aún no existe Blob URL pero vino pdf_base64
    if (result.pdfBase64) {
      const freshUrl = base64ToPdfBlobUrl(result.pdfBase64);
      if (freshUrl) {
        testPdfBlobUrlRef.current = freshUrl;
        setTestPdfBlobUrl(freshUrl);
        const a = document.createElement('a');
        a.href = freshUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }
    }

    // Prioridad 2: enlaceDescargaPdf contra olga-sifen-api
    if (result.enlaceDescargaPdf) {
      const fullUrl = buildFullSifenUrl(SIFEN_API_BASE, result.enlaceDescargaPdf);
      setDownloadingTestPdf(true);
      try {
        const headers: Record<string, string> = {};
        if (formState.llaveMaestra.trim()) {
          headers['x-superadmin-api-key'] = formState.llaveMaestra.trim();
        }
        const res = await fetch(fullUrl, { headers });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const tempUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = tempUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(tempUrl), 3000);
      } catch {
        // Fallback seguro si CORS impide descarga por fetch: abrir el enlace directo
        const a = document.createElement('a');
        a.href = fullUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } finally {
        setDownloadingTestPdf(false);
      }
    }
  };

  const ejecutarTestSifen = async (
    empresa: EmpresaSifenDoc,
    apiKeyRaw: string,
    pathRaw: string,
    options?: { mockResponse?: boolean }
  ) => {
    limpiarTestPdfBlobUrl();
    const apiKey = apiKeyRaw.trim();
    const isMock = Boolean(options?.mockResponse);
    const fullUrl = buildFullSifenUrl(SIFEN_API_BASE, pathRaw || DEFAULT_TEST_ENDPOINT_PATH);

    if (!apiKey) {
      setTestResult({
        ruc: empresa.ruc,
        razonSocial: empresa.razonSocial,
        ambiente: empresa.ambiente,
        endpoint: fullUrl,
        ok: false,
        statusKind: 'error',
        isMockPreview: isMock,
        mensaje: 'Ingresá la Llave Maestra (SUPERADMIN_API_KEY) para ejecutar el Test SIFEN.',
        executedAt: new Date().toLocaleTimeString('es-PY')
      });
      return;
    }

    setTestingRuc(empresa.ruc);
    setTestingMode(isMock ? 'mock' : 'real');
    setTestResult(null);

    try {
      const requestBody: Record<string, any> = {
        ruc: empresa.ruc,
        ambiente: empresa.ambiente,
        timbradoNumero: empresa.timbradoNumero || undefined,
        actividadesEconomicas: empresa.actividadesEconomicas
      };
      if (isMock) {
        requestBody.mockResponse = true;
      }

      const response = await fetch(fullUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-superadmin-api-key': apiKey
        },
        body: JSON.stringify(requestBody)
      });

      const contentType = response.headers.get('content-type') || '';
      const rawPayload = contentType.includes('application/json')
        ? await response.json()
        : await response.text();

      const extracted = extractSifenFields(rawPayload);
      const explicitSuccess =
        typeof rawPayload === 'object' && rawPayload !== null ? rawPayload.success : undefined;

      const isApproved =
        extracted.transmisionCodigo === '0260' ||
        explicitSuccess === true ||
        (response.ok && explicitSuccess !== false && !extracted.transmisionCodigo && !extracted.errorDetalle);

      const statusKind: SifenTestResult['statusKind'] = isApproved
        ? 'approved'
        : extracted.transmisionCodigo && extracted.transmisionCodigo !== '0260'
        ? 'warning'
        : 'error';

      if (extracted.pdfBase64) {
        const blobUrl = base64ToPdfBlobUrl(extracted.pdfBase64);
        if (blobUrl) {
          testPdfBlobUrlRef.current = blobUrl;
          setTestPdfBlobUrl(blobUrl);
        }
      }

      setTestResult({
        ruc: empresa.ruc,
        razonSocial: empresa.razonSocial,
        ambiente: empresa.ambiente,
        endpoint: fullUrl,
        ok: isApproved,
        statusKind,
        httpStatus: response.status,
        codigo: extracted.codigo,
        cdc: extracted.cdc,
        mensaje:
          extracted.mensaje ||
          (isApproved
            ? isMock
              ? 'Vista previa PDF generada sin envío a SET.'
              : 'Documento electrónico aprobado por SIFEN.'
            : `El servidor respondió HTTP ${response.status} (${response.statusText}).`),
        errorDetalle: extracted.errorDetalle,
        transmisionCodigo: extracted.transmisionCodigo,
        transmisionMensaje: extracted.transmisionMensaje,
        pdfBase64: extracted.pdfBase64,
        enlaceDescargaPdf: extracted.enlaceDescargaPdf,
        isMockPreview: isMock,
        rawPayload,
        executedAt: new Date().toLocaleTimeString('es-PY')
      });
    } catch (err: any) {
      setTestResult({
        ruc: empresa.ruc,
        razonSocial: empresa.razonSocial,
        ambiente: empresa.ambiente,
        endpoint: fullUrl,
        ok: false,
        statusKind: 'error',
        isMockPreview: isMock,
        mensaje: err?.message || 'Error de red o CORS al invocar olga-sifen-api.',
        rawPayload: { error: err?.message || String(err) },
        executedAt: new Date().toLocaleTimeString('es-PY')
      });
    } finally {
      setTestingRuc(null);
      setTestingMode(null);
    }
  };

  // Sincronización automática de `sifenEstado` en Firestore `users/{uid}` por RUC
  const abrirModalVinculoRapidoSifen = (params: {
    empresaId: string;
    ruc: string;
    razonSocial: string;
    targetEstado: 'prod' | 'test';
  }) => {
    setQuickUnlockModal(params);
    setQuickUnlockInput('');
    setQuickUnlockError(null);
  };

  const sincronizarSifenEstadoPorRuc = async (
    ruc: string,
    targetEstado: 'prod' | 'test'
  ): Promise<{ matchedCount: number; matchedIds: string[] }> => {
    const rucTrim = String(ruc || '').trim();
    if (!rucTrim || !db) return { matchedCount: 0, matchedIds: [] };

    const matchedIdsSet = new Set<string>();
    const discoveredUsers = new Map<string, UsuarioResumen>();

    // 1) Coincidencia en memoria (soporta formatos con/sin puntos o DV)
    for (const u of usuarios) {
      if (rucsMatch(u.ruc, rucTrim)) {
        matchedIdsSet.add(u.id);
        discoveredUsers.set(u.id, u);
      }
    }

    // 2) Consulta directa acotada en Firestore `users` por ruc / empresaRuc
    try {
      const [snapRuc, snapEmpresaRuc] = await Promise.all([
        getDocs(query(collection(db, 'users'), where('ruc', '==', rucTrim), limit(25))),
        getDocs(query(collection(db, 'users'), where('empresaRuc', '==', rucTrim), limit(25)))
      ]);
      for (const snap of [snapRuc, snapEmpresaRuc]) {
        snap.docs.forEach((d) => {
          matchedIdsSet.add(d.id);
          const data = d.data() as Record<string, any>;
          if (!discoveredUsers.has(d.id)) {
            discoveredUsers.set(d.id, {
              id: d.id,
              email: String(data.email || data.correo || '').trim(),
              nombre: String(data.nombre || data.displayName || data.razonSocial || '').trim(),
              ruc: rucTrim,
              rol: String(data.rol || data.role || data.perfil || '').trim(),
              sifenEstado: targetEstado
            });
          }
        });
      }
    } catch (queryErr) {
      console.warn('Advertencia consultando users por RUC para sincronizar sifenEstado:', queryErr);
    }

    const matchedIds = Array.from(matchedIdsSet);
    if (matchedIds.length === 0) {
      return { matchedCount: 0, matchedIds: [] };
    }

    await Promise.all(
      matchedIds.map((uid) =>
        updateDoc(doc(db, 'users', uid), {
          sifenEstado: targetEstado,
          ruc: rucTrim,
          empresaRuc: rucTrim,
          updatedAt: serverTimestamp()
        })
      )
    );

    setUsuarios((prev) => {
      const prevMap = new Map(prev.map((u) => [u.id, u]));
      for (const uid of matchedIds) {
        const existing = prevMap.get(uid) || discoveredUsers.get(uid);
        if (existing) {
          prevMap.set(uid, { ...existing, ruc: rucTrim, sifenEstado: targetEstado });
        }
      }
      return Array.from(prevMap.values()).sort((a, b) =>
        (a.email || a.nombre || a.id).localeCompare(b.email || b.nombre || b.id, 'es', {
          sensitivity: 'base'
        })
      );
    });

    return { matchedCount: matchedIds.length, matchedIds };
  };

  // Botón directo: "Aprobar y desbloquear SIFEN (Prod)"
  const handleAprobarYDesbloquearProd = async (empresa: EmpresaSifenDoc) => {
    if (approvingProdEmpresaId) return;
    const docId = empresa.id || empresa.ruc;
    setApprovingProdEmpresaId(empresa.id);
    try {
      await setDoc(
        doc(db, 'empresas', docId),
        {
          ambiente: 'prod',
          activo: true,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );

      const syncRes = await sincronizarSifenEstadoPorRuc(empresa.ruc, 'prod');
      if (syncRes.matchedCount > 0) {
        mostrarToastSolicitud(
          'success',
          'SIFEN aprobado en Producción · Módulo desbloqueado para el cliente'
        );
      } else {
        abrirModalVinculoRapidoSifen({
          empresaId: docId,
          ruc: empresa.ruc,
          razonSocial: empresa.razonSocial,
          targetEstado: 'prod'
        });
      }
    } catch (err: any) {
      console.error('Error aprobando y desbloqueando SIFEN en Prod:', err);
      mostrarToastSolicitud(
        'error',
        err?.message || 'No se pudo aprobar y desbloquear SIFEN en Producción.'
      );
    } finally {
      setApprovingProdEmpresaId(null);
    }
  };

  // Vínculo rápido manual por correo electrónico o UID cuando no hubo match automático por RUC
  const handleGuardarVinculoRapidoYDesbloquear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickUnlockModal || quickUnlockLoading) return;

    const rawInput = quickUnlockInput.trim();
    if (!rawInput) {
      setQuickUnlockError('Ingresá el correo electrónico o UID del cliente en Firestore.');
      return;
    }

    setQuickUnlockLoading(true);
    setQuickUnlockError(null);

    try {
      let targetUser: UsuarioResumen | null = null;
      const lowerInput = rawInput.toLowerCase();

      if (rawInput.includes('@')) {
        // 1) Buscar en lista ya cargada
        const matchMem = usuarios.find(
          (u) => u.email.trim().toLowerCase() === lowerInput
        );
        if (matchMem) {
          targetUser = matchMem;
        } else {
          // 2) Consulta acotada en Firestore por email / correo
          const [snapEmailLower, snapEmailExact, snapCorreo] = await Promise.all([
            getDocs(query(collection(db, 'users'), where('email', '==', lowerInput), limit(5))),
            rawInput !== lowerInput
              ? getDocs(query(collection(db, 'users'), where('email', '==', rawInput), limit(5)))
              : Promise.resolve({ docs: [] as any[] }),
            getDocs(query(collection(db, 'users'), where('correo', '==', lowerInput), limit(5)))
          ]);
          const foundDoc =
            snapEmailLower.docs[0] || snapEmailExact.docs[0] || snapCorreo.docs[0];
          if (foundDoc) {
            const data = foundDoc.data() as Record<string, any>;
            targetUser = {
              id: foundDoc.id,
              email: String(data.email || data.correo || rawInput).trim(),
              nombre: String(data.nombre || data.displayName || data.razonSocial || '').trim(),
              ruc: String(data.ruc || data.empresaRuc || '').trim(),
              rol: String(data.rol || data.role || data.perfil || '').trim(),
              sifenEstado: String(data.sifenEstado || '').trim().toLowerCase()
            };
          }
        }
      } else {
        // Buscar directamente por UID en users/{uid}
        const directSnap = await getDoc(doc(db, 'users', rawInput));
        if (directSnap.exists()) {
          const data = directSnap.data() as Record<string, any>;
          targetUser = {
            id: directSnap.id,
            email: String(data.email || data.correo || '').trim(),
            nombre: String(data.nombre || data.displayName || data.razonSocial || '').trim(),
            ruc: String(data.ruc || data.empresaRuc || '').trim(),
            rol: String(data.rol || data.role || data.perfil || '').trim(),
            sifenEstado: String(data.sifenEstado || '').trim().toLowerCase()
          };
        }
      }

      if (!targetUser) {
        setQuickUnlockError(
          'No se encontró ningún usuario en Firestore con ese correo o UID. Verificá que el cliente ya haya iniciado sesión en O.L.G.A.'
        );
        return;
      }

      await updateDoc(doc(db, 'users', targetUser.id), {
        ruc: quickUnlockModal.ruc,
        empresaRuc: quickUnlockModal.ruc,
        sifenEstado: quickUnlockModal.targetEstado,
        updatedAt: serverTimestamp()
      });

      const updatedUser: UsuarioResumen = {
        ...targetUser,
        ruc: quickUnlockModal.ruc,
        sifenEstado: quickUnlockModal.targetEstado
      };

      setUsuarios((prev) => {
        const exists = prev.some((u) => u.id === updatedUser.id);
        const next = exists
          ? prev.map((u) => (u.id === updatedUser.id ? updatedUser : u))
          : [...prev, updatedUser];
        return next.sort((a, b) =>
          (a.email || a.nombre || a.id).localeCompare(b.email || b.nombre || b.id, 'es', {
            sensitivity: 'base'
          })
        );
      });

      const wasProd = quickUnlockModal.targetEstado === 'prod';
      setQuickUnlockModal(null);
      setQuickUnlockInput('');
      mostrarToastSolicitud(
        'success',
        wasProd
          ? 'SIFEN aprobado en Producción · Módulo desbloqueado para el cliente'
          : `Cliente vinculado y sifenEstado actualizado a 'test'`
      );
    } catch (err: any) {
      console.error('Error vinculando cliente manualmente para desbloqueo SIFEN:', err);
      setQuickUnlockError(
        err?.message || 'No se pudo actualizar el documento del usuario en Firestore.'
      );
    } finally {
      setQuickUnlockLoading(false);
    }
  };

  // Acción 3: Vincular / Desvincular Usuario en Firestore `users/{uid}`
  const abrirModalVincularUsuario = (empresa: EmpresaSifenDoc) => {
    setLinkModalEmpresa(empresa);
    setBusquedaUsuarios('');
    setLinkFeedback(null);
    if (usuarios.length === 0) {
      void cargarUsuarios();
    }
  };

  const vincularUsuarioAEmpresa = async (usuario: UsuarioResumen, empresa: EmpresaSifenDoc) => {
    setVinculandoUserId(usuario.id);
    setLinkFeedback(null);
    const nextSifenEstado: 'prod' | 'test' = empresa.ambiente === 'prod' ? 'prod' : 'test';
    try {
      await updateDoc(doc(db, 'users', usuario.id), {
        ruc: empresa.ruc,
        empresaRuc: empresa.ruc,
        sifenEstado: nextSifenEstado,
        updatedAt: serverTimestamp()
      });
      setUsuarios((prev) =>
        prev.map((u) =>
          u.id === usuario.id
            ? { ...u, ruc: empresa.ruc, sifenEstado: nextSifenEstado }
            : u
        )
      );
      setLinkFeedback({
        type: 'success',
        text: `Usuario ${usuario.email || usuario.nombre || usuario.id} vinculado al RUC ${empresa.ruc} (sifenEstado: ${nextSifenEstado}).`
      });
      if (nextSifenEstado === 'prod') {
        mostrarToastSolicitud(
          'success',
          'SIFEN aprobado en Producción · Módulo desbloqueado para el cliente'
        );
      }
    } catch (err: any) {
      console.error('Error vinculando usuario a empresa SIFEN:', err);
      setLinkFeedback({
        type: 'error',
        text: err?.message || 'No se pudo actualizar el documento del usuario en Firestore.'
      });
    } finally {
      setVinculandoUserId(null);
    }
  };

  const desvincularUsuarioDeEmpresa = async (usuario: UsuarioResumen) => {
    setVinculandoUserId(usuario.id);
    setLinkFeedback(null);
    try {
      await updateDoc(doc(db, 'users', usuario.id), {
        ruc: '',
        empresaRuc: '',
        updatedAt: serverTimestamp()
      });
      setUsuarios((prev) =>
        prev.map((u) => (u.id === usuario.id ? { ...u, ruc: '' } : u))
      );
      setLinkFeedback({
        type: 'success',
        text: `Se quitó el RUC del usuario ${usuario.email || usuario.nombre || usuario.id}.`
      });
    } catch (err: any) {
      console.error('Error desvinculando usuario:', err);
      setLinkFeedback({
        type: 'error',
        text: err?.message || 'No se pudo desvincular el usuario.'
      });
    } finally {
      setVinculandoUserId(null);
    }
  };

  const generarEnlaceVendedor = async () => {
    setGenerandoEnlace(true);
    try {
      const randomPart = Math.random().toString(36).slice(2, 10);
      const token = `sifen-${Date.now().toString(36)}-${randomPart}`;
      await setDoc(doc(db, 'sifen_onboarding_solicitudes', token), {
        token,
        estado: 'BORRADOR',
        createdBy: auth?.currentUser?.email || auth?.currentUser?.uid || 'superadmin',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      const url = `${window.location.origin}/onboarding/sifen?token=${encodeURIComponent(token)}`;
      setUltimoEnlaceGenerado(url);
      try {
        await navigator.clipboard.writeText(url);
        setEnlaceCopiadoId('latest');
        window.setTimeout(() => setEnlaceCopiadoId((prev) => (prev === 'latest' ? null : prev)), 2400);
      } catch {
        // Ignore clipboard denial
      }
    } catch (err: any) {
      console.error('Error generando enlace externo SIFEN:', err);
      setNotification({
        type: 'error',
        title: 'No se pudo generar el enlace',
        message: err?.message || 'Error al crear la solicitud en Firestore.'
      });
    } finally {
      setGenerandoEnlace(false);
    }
  };

  const copiarEnlaceSolicitud = async (tokenId: string) => {
    const url = `${window.location.origin}/onboarding/sifen?token=${encodeURIComponent(tokenId)}`;
    try {
      await navigator.clipboard.writeText(url);
      setEnlaceCopiadoId(tokenId);
      window.setTimeout(() => setEnlaceCopiadoId((prev) => (prev === tokenId ? null : prev)), 2400);
    } catch {
      // Ignore
    }
  };

  const descargarCertificadoSolicitud = (sol: SolicitudVendedorSifen) => {
    if (sol.certificadoDownloadUrl) {
      const a = document.createElement('a');
      a.href = sol.certificadoDownloadUrl;
      a.download = sol.certificadoNombre || `${sol.ruc || sol.token}.p12`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
      return;
    }
    if (sol.certificadoBase64Fallback) {
      try {
        const binary = window.atob(sol.certificadoBase64Fallback);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: 'application/x-pkcs12' });
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = sol.certificadoNombre || `${sol.ruc || sol.token}.p12`;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
      } catch (err) {
        console.error('No se pudo reconstruir el certificado base64:', err);
      }
    }
  };

  const cargarSolicitudEnFormulario = (sol: SolicitudVendedorSifen) => {
    setEditingEmpresa(null);
    setNotification(null);
    setFormState((prev) => ({
      ...prev,
      ruc: sol.ruc,
      razonSocial: sol.razonSocial,
      csc: sol.csc,
      idCsc: sol.idCsc || '0001',
      claveCertificado: sol.claveCertificado,
      ambiente: sol.ambiente,
      activo: true,
      establecimiento: sol.establecimiento || '001',
      puntoExpedicion: sol.puntoExpedicion || '001',
      nombreFantasia: '',
      denominacionSucursal: 'Casa Matriz',
      timbradoNumero: sol.timbradoNumero,
      timbradoFecha: sol.timbradoFecha,
      tipoContribuyente: '1',
      tipoTransaccion: '2',
      numeroCasa: '0',
      departamento: '',
      departamentoDescripcion: '',
      distrito: '',
      distritoDescripcion: '',
      ciudad: '',
      ciudadDescripcion: '',
      direccion: sol.direccion,
      telefono: sol.telefono || '',
      correo: sol.correo
    }));

    const acts =
      sol.actividadesEconomicas.length > 0
        ? sol.actividadesEconomicas
        : [PRESET_ACTIVIDADES.escribania.primary];
    const detected = detectPresetFromActividades(acts);
    setPresetRubro(detected.preset);
    setIncluirSecundariaNotarial(detected.incluirSecundariaNotarial);
    setActividadesEconomicas(acts);
    setMostrarCamposAvanzados(true);

    // Si existe respaldo base64, precargar automáticamente como File en el input de certificado
    if (sol.certificadoBase64Fallback) {
      try {
        const binary = window.atob(sol.certificadoBase64Fallback);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        const file = new File([bytes], sol.certificadoNombre || `${sol.ruc || 'certificado'}.p12`, {
          type: 'application/x-pkcs12'
        });
        setArchivoCertificado(file);
      } catch {
        setArchivoCertificado(null);
      }
    } else {
      setArchivoCertificado(null);
    }

    setTimeout(() => {
      formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const marcarSolicitudEstado = async (solId: string, nuevoEstado: 'APROBADO' | 'RECHAZADO') => {
    try {
      await updateDoc(doc(db, 'sifen_onboarding_solicitudes', solId), {
        estado: nuevoEstado,
        updatedAt: serverTimestamp()
      });
    } catch (err) {
      console.error('Error actualizando estado de solicitud externa:', err);
    }
  };

  // Acciones del menú ⋮ de Solicitudes Recibidas
  const abrirModalEditarSolicitud = (sol: SolicitudVendedorSifen) => {
    setOpenSolicitudMenuId(null);
    setEditSolicitudError(null);
    setEditModalSolicitud(sol);
  };

  const guardarCambiosSolicitud = async (
    sol: SolicitudVendedorSifen,
    payload: EditSolicitudPayload
  ) => {
    setSavingEditSolicitud(true);
    setEditSolicitudError(null);
    try {
      const notasLimpias = payload.notasVendedor.trim();
      await updateDoc(doc(db, 'sifen_onboarding_solicitudes', sol.id), {
        ruc: payload.ruc.trim(),
        razonSocial: payload.razonSocial.trim(),
        ambiente: payload.ambiente,
        timbradoNumero: payload.timbradoNumero.trim(),
        timbradoFecha: payload.timbradoFecha.trim(),
        correo: payload.correo.trim(),
        telefono: payload.telefono.trim(),
        direccion: payload.direccion.trim(),
        notas: notasLimpias,
        vendedorNombre: notasLimpias,
        updatedAt: serverTimestamp()
      });
      setEditModalSolicitud(null);
      mostrarToastSolicitud('success', `Solicitud ${payload.ruc.trim() || sol.token} actualizada en Firestore.`);
    } catch (err: any) {
      console.error('Error actualizando solicitud en sifen_onboarding_solicitudes:', err);
      setEditSolicitudError(
        err?.message || 'No se pudieron guardar los cambios de la solicitud en Firestore.'
      );
    } finally {
      setSavingEditSolicitud(false);
    }
  };

  const copiarResumenVendedor = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setShareCopiedRecently(true);
      mostrarToastSolicitud('success', 'Resumen para el vendedor copiado al portapapeles.');
      window.setTimeout(() => setShareCopiedRecently(false), 2400);
    } catch {
      mostrarToastSolicitud('error', 'No se pudo copiar automáticamente; podés copiar el texto desde la vista previa.');
    }
  };

  const abrirPasarDatosVendedor = async (sol: SolicitudVendedorSifen) => {
    setOpenSolicitudMenuId(null);
    const resumen = buildResumenVendedorSolicitud(sol, window.location.origin);
    setShareModalText(resumen);
    setShareModalSolicitud(sol);
    await copiarResumenVendedor(resumen);
  };

  const abrirModalEliminarSolicitud = (sol: SolicitudVendedorSifen) => {
    setOpenSolicitudMenuId(null);
    setDeleteSolicitudError(null);
    setDeleteModalSolicitud(sol);
  };

  const confirmarEliminarSolicitud = async (sol: SolicitudVendedorSifen) => {
    setDeletingSolicitud(true);
    setDeleteSolicitudError(null);
    try {
      // Si tenía certificado temporal en Storage y NO está vinculado a una empresa registrada/activa, intentar borrarlo sin bloquear
      const storagePath = sol.certificadoStoragePath.trim();
      if (storagePath) {
        const usadoPorEmpresa = empresas.some(
          (emp) => emp.rutaCertificadoStorage.trim() === storagePath
        );
        if (!usadoPorEmpresa) {
          try {
            await deleteObject(ref(storage, storagePath));
          } catch (storageErr) {
            console.warn(
              'No se pudo eliminar el certificado temporal en Storage (continuando borrado de la solicitud):',
              storageErr
            );
          }
        }
      }

      await deleteDoc(doc(db, 'sifen_onboarding_solicitudes', sol.id));
      setDeleteModalSolicitud(null);
      mostrarToastSolicitud('success', `Solicitud ${sol.ruc || sol.token} eliminada correctamente.`);
    } catch (err: any) {
      console.error('Error eliminando solicitud de sifen_onboarding_solicitudes:', err);
      setDeleteSolicitudError(
        err?.message || 'No se pudo eliminar la solicitud en Firestore. Verificá tu conexión.'
      );
    } finally {
      setDeletingSolicitud(false);
    }
  };

  const solicitudesEnProcesoCount = solicitudesExternas.filter((s) => s.estado === 'EN_PROCESO').length;

  return (
    <div className="p-3 md:p-5 animate-fade-in w-full box-border max-w-6xl mx-auto text-slate-200 space-y-6">
      {/* ================================================================= */}
      {/* SECCIÓN 0: SOLICITUDES EXTERNAS DE VENDEDORES (/onboarding/sifen) */}
      {/* ================================================================= */}
      <section className="bg-[#0B1120] border border-gray-800 rounded-xl p-4 md:p-5 shadow-sm space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-800/80 pb-3.5">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/10 text-amber-300 border border-amber-500/25 mb-1">
              <Inbox className="w-3 h-3" />
              Portal Externo de Vendedores · /onboarding/sifen
            </div>
            <h2 className="text-base md:text-lg font-bold text-white flex items-center gap-2">
              Solicitudes Recibidas
              {solicitudesEnProcesoCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-mono">
                  {solicitudesEnProcesoCount} EN_PROCESO
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Generá enlaces seguros para vendedores (sin exponer llaves ni otras empresas) y recibí sus solicitudes listas para activar.
            </p>
          </div>

          <button
            type="button"
            disabled={generandoEnlace}
            onClick={() => void generarEnlaceVendedor()}
            className="h-9 px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 self-start sm:self-auto"
          >
            {generandoEnlace ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            <span>Generar enlace para vendedor</span>
          </button>
        </div>

        {ultimoEnlaceGenerado && (
          <div className="p-3 rounded-xl bg-indigo-950/35 border border-indigo-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-300 block">
                Enlace listo para enviar al vendedor
              </span>
              <code className="text-slate-100 font-mono text-[11px] break-all">{ultimoEnlaceGenerado}</code>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(ultimoEnlaceGenerado);
                    setEnlaceCopiadoId('latest');
                    window.setTimeout(() => setEnlaceCopiadoId((prev) => (prev === 'latest' ? null : prev)), 2400);
                  } catch {
                    // Ignore
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg bg-indigo-600/30 hover:bg-indigo-600/45 border border-indigo-400/40 text-white font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
              >
                {enlaceCopiadoId === 'latest' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{enlaceCopiadoId === 'latest' ? 'Copiado' : 'Copiar'}</span>
              </button>
              <a
                href={ultimoEnlaceGenerado}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-gray-700 text-slate-200 font-semibold text-[11px] flex items-center gap-1"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Abrir</span>
              </a>
            </div>
          </div>
        )}

        {loadingSolicitudes ? (
          <div className="py-4 text-xs text-slate-400 flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
            <span>Cargando solicitudes externas...</span>
          </div>
        ) : solicitudesExternas.length === 0 ? (
          <p className="text-xs text-slate-500">
            Todavía no hay solicitudes externas registradas. Hacé clic en <strong>Generar enlace para vendedor</strong> para crear la primera.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {solicitudesExternas.map((sol) => (
              <div
                key={sol.id}
                className={`p-3 rounded-xl border text-xs space-y-2 ${
                  sol.estado === 'EN_PROCESO'
                    ? 'bg-amber-950/20 border-amber-500/40'
                    : sol.estado === 'APROBADO'
                    ? 'bg-emerald-950/15 border-emerald-500/25 opacity-80'
                    : 'bg-slate-950/60 border-gray-800'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono font-bold text-white truncate">
                      {sol.ruc || '(Sin RUC aún)'}{' '}
                      <span className="font-sans font-medium text-slate-300">
                        {sol.razonSocial ? `· ${sol.razonSocial}` : ''}
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-400 truncate">
                      Token: <span className="font-mono text-slate-300">{sol.token}</span>
                      {sol.vendedorNombre || sol.notas
                        ? ` · Vendedor: ${sol.vendedorNombre || sol.notas}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 border ${
                        sol.estado === 'EN_PROCESO'
                          ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                          : sol.estado === 'APROBADO'
                          ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                          : 'bg-slate-900 border-gray-700 text-slate-400'
                      }`}
                    >
                      {sol.estado}
                    </span>

                    {/* Menú desplegable de 3 puntos verticales (⋮) */}
                    <div className="relative" data-solicitud-menu-root>
                      <button
                        type="button"
                        aria-label="Opciones de solicitud"
                        aria-haspopup="menu"
                        aria-expanded={openSolicitudMenuId === sol.id}
                        onClick={() =>
                          setOpenSolicitudMenuId((prev) => (prev === sol.id ? null : sol.id))
                        }
                        className={`p-1 rounded-lg border transition-colors cursor-pointer ${
                          openSolicitudMenuId === sol.id
                            ? 'bg-slate-800 border-gray-600 text-white'
                            : 'bg-slate-900/70 hover:bg-slate-800 border-gray-800 hover:border-gray-700 text-slate-400 hover:text-white'
                        }`}
                        title="Más opciones"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>

                      {openSolicitudMenuId === sol.id && (
                        <div
                          role="menu"
                          className="absolute right-0 mt-1.5 w-52 rounded-xl bg-[#0F172A] border border-gray-700/90 shadow-2xl py-1.5 z-30"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => abrirModalEditarSolicitud(sol)}
                            className="w-full px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800/90 hover:text-white flex items-center gap-2 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                            <span>Editar solicitud</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => void abrirPasarDatosVendedor(sol)}
                            className="w-full px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800/90 hover:text-white flex items-center gap-2 transition-colors cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span>Pasar datos al vendedor</span>
                          </button>

                          <div className="my-1 border-t border-gray-800" />

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => abrirModalEliminarSolicitud(sol)}
                            className="w-full px-3 py-2 text-left text-xs text-rose-400 hover:bg-rose-950/50 hover:text-rose-300 flex items-center gap-2 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Eliminar solicitud</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400 font-mono">
                  <span>Amb: <strong className="text-slate-200">{sol.ambiente.toUpperCase()}</strong></span>
                  <span>Timbrado: <strong className="text-slate-200">{sol.timbradoNumero || '—'}</strong></span>
                  <span>Cert: <strong className="text-emerald-300">{sol.certificadoNombre || 'Sin archivo'}</strong></span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void copiarEnlaceSolicitud(sol.token)}
                    className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-gray-700 text-slate-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    {enlaceCopiadoId === sol.token ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{enlaceCopiadoId === sol.token ? 'Copiado' : 'Enlace'}</span>
                  </button>

                  {(sol.certificadoDownloadUrl || sol.certificadoBase64Fallback) && (
                    <button
                      type="button"
                      onClick={() => descargarCertificadoSolicitud(sol)}
                      className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-gray-700 text-emerald-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>.p12</span>
                    </button>
                  )}

                  {sol.ruc && (
                    <button
                      type="button"
                      onClick={() => cargarSolicitudEnFormulario(sol)}
                      className="px-2.5 py-1 rounded-lg bg-blue-600/25 hover:bg-blue-600/40 border border-blue-500/40 text-blue-200 text-[11px] font-semibold cursor-pointer"
                    >
                      Cargar en Onboarding
                    </button>
                  )}

                  {sol.estado === 'EN_PROCESO' && (
                    <button
                      type="button"
                      onClick={() => void marcarSolicitudEstado(sol.id, 'APROBADO')}
                      className="px-2 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 text-emerald-200 text-[11px] font-semibold cursor-pointer"
                    >
                      Marcar Aprobado
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ================================================================= */}
      {/* SECCIÓN 1: EMPRESAS SIFEN CARGADAS (TIEMPO REAL DESDE FIRESTORE) */}
      {/* ================================================================= */}
      <section className="bg-[#0B1120] border border-gray-800 rounded-xl p-4 md:p-5 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-gray-800/80 pb-4">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 mb-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Firestore en tiempo real · colección empresas
            </div>
            <h2 className="text-lg md:text-xl font-bold text-white tracking-tight flex items-center gap-2">
              <Building2 className="w-5 h-5 text-blue-400" />
              Empresas SIFEN Cargadas
            </h2>
            <p className="text-slate-400 text-xs mt-0.5">
              Supervisión de contribuyentes emisores, paso a Producción, prueba de conectividad SIFEN y vínculo con usuarios.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-[11px]">
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-gray-800 text-slate-300 font-semibold">
                Total: <strong className="text-white">{statsEmpresas.total}</strong>
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-emerald-950/50 border border-emerald-500/30 text-emerald-300 font-semibold">
                Prod: <strong>{statsEmpresas.prod}</strong>
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-amber-950/50 border border-amber-500/30 text-amber-300 font-semibold">
                Test: <strong>{statsEmpresas.test}</strong>
              </span>
            </div>

            <div className="relative min-w-[200px] flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={busquedaEmpresas}
                onChange={(e) => setBusquedaEmpresas(e.target.value)}
                placeholder="Buscar RUC, razón social..."
                className="w-full h-9 pl-8 pr-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        {empresasError && (
          <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{empresasError}</span>
          </div>
        )}

        {loadingEmpresas ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
            <span>Cargando empresas SIFEN desde Firestore...</span>
          </div>
        ) : empresasFiltradas.length === 0 ? (
          <div className="py-8 text-center border border-dashed border-gray-800 rounded-xl bg-slate-950/40">
            <Building2 className="w-7 h-7 text-slate-600 mx-auto mb-2" />
            <p className="text-xs font-semibold text-slate-300">
              {empresas.length === 0
                ? 'Todavía no hay empresas cargadas en la colección empresas.'
                : 'Ninguna empresa coincide con tu búsqueda.'}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              Usá el formulario de Onboarding de Inquilinos SaaS más abajo para dar de alta la primera empresa.
            </p>
          </div>
        ) : (
          <>
            {/* Vista Escritorio: Tabla detallada */}
            <div className="hidden lg:block overflow-x-auto rounded-xl border border-gray-800/90">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-950/90 text-[10px] uppercase tracking-wider text-slate-400 border-b border-gray-800">
                    <th className="py-2.5 px-3 font-semibold">RUC / Razón Social</th>
                    <th className="py-2.5 px-3 font-semibold">Ambiente</th>
                    <th className="py-2.5 px-3 font-semibold">Timbrado / Fecha</th>
                    <th className="py-2.5 px-3 font-semibold">ID CSC</th>
                    <th className="py-2.5 px-3 font-semibold">Certificado Storage</th>
                    <th className="py-2.5 px-3 font-semibold">Estado</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/70 bg-slate-950/40">
                  {empresasFiltradas.map((emp) => {
                    const vinculados = usuariosPorRuc.get(emp.ruc) || [];
                    const isEditingThis = editingEmpresa?.id === emp.id;

                    return (
                      <tr
                        key={emp.id}
                        className={`transition-colors ${
                          isEditingThis ? 'bg-blue-950/30' : 'hover:bg-slate-900/50'
                        }`}
                      >
                        <td className="py-3 px-3 align-top max-w-[290px]">
                          <div className="font-mono font-bold text-white text-xs">{emp.ruc}</div>
                          <div className="text-slate-300 font-medium text-xs leading-snug mt-0.5 break-words">
                            {emp.razonSocial || 'Sin razón social'}
                          </div>
                          {(emp.nombreFantasia || emp.denominacionSucursal) && (
                            <div className="text-[10px] text-slate-400 mt-0.5 break-words">
                              {emp.nombreFantasia ? (
                                <span className="text-slate-300">{emp.nombreFantasia}</span>
                              ) : null}
                              {emp.nombreFantasia && emp.denominacionSucursal ? ' · ' : ''}
                              <span className="font-mono text-slate-500">
                                {emp.establecimiento}-{emp.puntoExpedicion}
                              </span>{' '}
                              <span>({emp.denominacionSucursal || 'Casa Matriz'})</span>
                            </div>
                          )}
                          {(emp.tipoContribuyente !== undefined || emp.tipoTransaccion !== undefined) && (
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {emp.tipoContribuyente !== undefined && (
                                <span
                                  title={`tipoContribuyente: ${emp.tipoContribuyente}`}
                                  className="px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/25 text-sky-300 text-[10px] font-medium"
                                >
                                  {emp.tipoContribuyente} · {getTipoContribuyenteLabel(emp.tipoContribuyente)}
                                </span>
                              )}
                              {emp.tipoTransaccion !== undefined && (
                                <span
                                  title={`tipoTransaccion: ${emp.tipoTransaccion}`}
                                  className="px-1.5 py-0.5 rounded bg-violet-500/10 border border-violet-500/25 text-violet-300 text-[10px] font-medium"
                                >
                                  {emp.tipoTransaccion} · {getTipoTransaccionLabel(emp.tipoTransaccion)}
                                </span>
                              )}
                            </div>
                          )}
                          {(emp.telefono || emp.ciudadDescripcion || emp.departamentoDescripcion || emp.distritoDescripcion || emp.numeroCasa !== '0') && (
                            <div className="mt-1.5 space-y-0.5 text-[10px] text-slate-400">
                              {emp.telefono && (
                                <div className="inline-flex items-center gap-1 mr-2">
                                  <Phone className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                                  <span className="font-mono text-slate-300">{emp.telefono}</span>
                                </div>
                              )}
                              {(emp.ciudadDescripcion || emp.distritoDescripcion || emp.departamentoDescripcion || emp.departamento !== undefined || emp.distrito !== undefined || emp.ciudad !== undefined) && (
                                <div className="flex items-start gap-1 leading-tight">
                                  <MapPin className="w-2.5 h-2.5 text-slate-500 shrink-0 mt-0.5" />
                                  <span className="break-words">
                                    {[
                                      emp.ciudadDescripcion
                                        ? `${emp.ciudad !== undefined ? `${emp.ciudad}-` : ''}${emp.ciudadDescripcion}`
                                        : emp.ciudad !== undefined
                                        ? `Ciu ${emp.ciudad}`
                                        : '',
                                      emp.distritoDescripcion
                                        ? `${emp.distrito !== undefined ? `${emp.distrito}-` : ''}${emp.distritoDescripcion}`
                                        : emp.distrito !== undefined
                                        ? `Dist ${emp.distrito}`
                                        : '',
                                      emp.departamentoDescripcion
                                        ? `${emp.departamento !== undefined ? `${emp.departamento}-` : ''}${emp.departamentoDescripcion}`
                                        : emp.departamento !== undefined
                                        ? `Dep ${emp.departamento}`
                                        : ''
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                    {emp.numeroCasa ? ` · Casa Nº ${emp.numeroCasa}` : ''}
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                          {emp.actividadesEconomicas.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {emp.actividadesEconomicas.map((act) => (
                                <span
                                  key={`${emp.id}-${act.codigo}`}
                                  title={`${act.codigo} - ${act.descripcion}`}
                                  className="px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[10px] font-mono"
                                >
                                  {act.codigo}
                                </span>
                              ))}
                            </div>
                          )}
                          {vinculados.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {vinculados.map((u) => (
                                <span
                                  key={u.id}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 text-[10px]"
                                  title={`Usuario vinculado (${u.id}) · sifenEstado: ${u.sifenEstado || 'no_activado'}`}
                                >
                                  <Users className="w-2.5 h-2.5 shrink-0" />
                                  <span className="truncate max-w-[140px]">{u.email || u.nombre || u.id}</span>
                                  {u.sifenEstado === 'prod' && (
                                    <span className="px-1 rounded bg-emerald-500/20 text-emerald-300 font-bold text-[9px] uppercase">
                                      PROD
                                    </span>
                                  )}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          {emp.ambiente === 'prod' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-bold text-[11px]">
                              <Rocket className="w-3 h-3" />
                              Prod
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300 font-bold text-[11px]">
                              <FlaskConical className="w-3 h-3" />
                              Test
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top whitespace-nowrap font-mono text-[11px]">
                          <div className="text-slate-200">{emp.timbradoNumero || '—'}</div>
                          <div className="text-slate-500 text-[10px] mt-0.5">{emp.timbradoFecha || 'Sin fecha'}</div>
                        </td>

                        <td className="py-3 px-3 align-top whitespace-nowrap font-mono text-[11px] text-slate-200">
                          {emp.idCsc || '—'}
                        </td>

                        <td className="py-3 px-3 align-top max-w-[210px]">
                          {emp.rutaCertificadoStorage ? (
                            <div
                              title={emp.rutaCertificadoStorage}
                              className="inline-flex items-center gap-1.5 max-w-full px-2 py-1 rounded bg-slate-900 border border-gray-800 text-[10px] font-mono text-emerald-300"
                            >
                              <HardDrive className="w-3 h-3 shrink-0 text-emerald-400" />
                              <span className="truncate">{emp.rutaCertificadoStorage}</span>
                            </div>
                          ) : (
                            <span className="text-slate-500 text-[11px]">Sin ruta registrada</span>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          {emp.activo ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[11px] font-semibold">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              Activo
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/25 text-rose-300 text-[11px] font-semibold">
                              <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                              Inactivo
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top text-right">
                          <div className="flex flex-col items-end gap-1.5">
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              {!(
                                emp.ambiente === 'prod' &&
                                vinculados.length > 0 &&
                                vinculados.every((u) => u.sifenEstado === 'prod')
                              ) && (
                                <button
                                  type="button"
                                  onClick={() => void handleAprobarYDesbloquearProd(emp)}
                                  disabled={approvingProdEmpresaId === emp.id}
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 border border-emerald-400/40 text-white font-bold text-[11px] flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50"
                                  title="Pasar a Producción en empresas/{ruc} y desbloquear sifenEstado='prod' en la cuenta del cliente"
                                >
                                  {approvingProdEmpresaId === emp.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Unlock className="w-3 h-3" />
                                  )}
                                  <span>Aprobar y desbloquear SIFEN (Prod)</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => iniciarEdicionEmpresa(emp)}
                                className="px-2.5 py-1.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/35 text-blue-200 font-semibold text-[11px] flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                                title="Precargar datos para editar o pasar a Producción"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Editar / Pasar a Prod</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => abrirModalTestSifen(emp)}
                                disabled={testingRuc === emp.ruc}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 text-emerald-200 font-semibold text-[11px] flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50"
                                title="Ejecutar prueba de conexión/emisión contra olga-sifen-api"
                              >
                                {testingRuc === emp.ruc ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Play className="w-3 h-3" />
                                )}
                                <span>Ejecutar Test SIFEN</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => abrirModalVincularUsuario(emp)}
                                className="px-2.5 py-1.5 rounded-lg bg-purple-600/20 hover:bg-purple-600/35 border border-purple-500/35 text-purple-200 font-semibold text-[11px] flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                                title="Vincular este RUC a un usuario en Firestore"
                              >
                                <Link2 className="w-3 h-3" />
                                <span>Vincular Usuario</span>
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Vista Móvil / Tablet: Tarjetas */}
            <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 gap-3">
              {empresasFiltradas.map((emp) => {
                const vinculados = usuariosPorRuc.get(emp.ruc) || [];
                const isEditingThis = editingEmpresa?.id === emp.id;

                return (
                  <div
                    key={emp.id}
                    className={`rounded-xl border p-3.5 space-y-3 transition-colors ${
                      isEditingThis
                        ? 'bg-blue-950/25 border-blue-500/50'
                        : 'bg-slate-950/60 border-gray-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono font-bold text-white text-sm">{emp.ruc}</p>
                        <p className="text-xs text-slate-300 font-medium break-words mt-0.5">
                          {emp.razonSocial || 'Sin razón social'}
                        </p>
                        {(emp.nombreFantasia || emp.denominacionSucursal) && (
                          <p className="text-[10px] text-slate-400 mt-0.5 break-words">
                            {emp.nombreFantasia ? `${emp.nombreFantasia} · ` : ''}
                            <span className="font-mono text-slate-500">
                              {emp.establecimiento}-{emp.puntoExpedicion}
                            </span>{' '}
                            ({emp.denominacionSucursal || 'Casa Matriz'})
                          </p>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {emp.ambiente === 'prod' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-bold text-[10px]">
                            <Rocket className="w-3 h-3" /> Prod
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 font-bold text-[10px]">
                            <FlaskConical className="w-3 h-3" /> Test
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                            emp.activo
                              ? 'bg-emerald-500/10 text-emerald-300'
                              : 'bg-rose-500/10 text-rose-300'
                          }`}
                        >
                          {emp.activo ? 'Activo' : 'Inactivo'}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] bg-black/30 rounded-lg p-2.5 border border-gray-800/80">
                      <div>
                        <span className="text-slate-500 block text-[10px]">Timbrado</span>
                        <span className="font-mono text-slate-200">{emp.timbradoNumero || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[10px]">Fecha Timbrado</span>
                        <span className="font-mono text-slate-200">{emp.timbradoFecha || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[10px]">Contribuyente</span>
                        <span className="text-sky-300">
                          {emp.tipoContribuyente !== undefined
                            ? `${emp.tipoContribuyente} · ${getTipoContribuyenteLabel(emp.tipoContribuyente)}`
                            : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[10px]">Transacción</span>
                        <span className="text-violet-300">
                          {emp.tipoTransaccion !== undefined
                            ? `${emp.tipoTransaccion} · ${getTipoTransaccionLabel(emp.tipoTransaccion)}`
                            : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[10px]">Teléfono</span>
                        <span className="font-mono text-slate-200">{emp.telefono || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[10px]">Casa Nº</span>
                        <span className="font-mono text-slate-200">{emp.numeroCasa || '0'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[10px]">ID CSC</span>
                        <span className="font-mono text-slate-200">{emp.idCsc || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[10px]">Actividades</span>
                        <span className="font-mono text-indigo-300">
                          {emp.actividadesEconomicas.length > 0
                            ? emp.actividadesEconomicas.map((a) => a.codigo).join(', ')
                            : 'Sin asignar'}
                        </span>
                      </div>
                      {(emp.departamento !== undefined ||
                        emp.departamentoDescripcion ||
                        emp.distrito !== undefined ||
                        emp.distritoDescripcion ||
                        emp.ciudad !== undefined ||
                        emp.ciudadDescripcion) && (
                        <div className="col-span-2">
                          <span className="text-slate-500 block text-[10px]">Ubicación SIFEN (Dep / Dist / Ciu)</span>
                          <span className="text-slate-200 text-[10px] break-words">
                            {[
                              emp.departamento !== undefined || emp.departamentoDescripcion
                                ? `Dep ${emp.departamento ?? '—'} (${emp.departamentoDescripcion || '—'})`
                                : '',
                              emp.distrito !== undefined || emp.distritoDescripcion
                                ? `Dist ${emp.distrito ?? '—'} (${emp.distritoDescripcion || '—'})`
                                : '',
                              emp.ciudad !== undefined || emp.ciudadDescripcion
                                ? `Ciu ${emp.ciudad ?? '—'} (${emp.ciudadDescripcion || '—'})`
                                : ''
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </div>
                      )}
                      <div className="col-span-2">
                        <span className="text-slate-500 block text-[10px]">Certificado Storage</span>
                        <span className="font-mono text-[10px] text-emerald-300 break-all">
                          {emp.rutaCertificadoStorage || 'Sin ruta registrada'}
                        </span>
                      </div>
                      {vinculados.length > 0 && (
                        <div className="col-span-2">
                          <span className="text-slate-500 block text-[10px]">Usuarios vinculados</span>
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            {vinculados.map((u) => (
                              <span
                                key={u.id}
                                className="px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 text-[10px]"
                              >
                                {u.email || u.nombre || u.id}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {!(
                        emp.ambiente === 'prod' &&
                        vinculados.length > 0 &&
                        vinculados.every((u) => u.sifenEstado === 'prod')
                      ) && (
                        <button
                          type="button"
                          onClick={() => void handleAprobarYDesbloquearProd(emp)}
                          disabled={approvingProdEmpresaId === emp.id}
                          className="w-full py-2 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 border border-emerald-400/40 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {approvingProdEmpresaId === emp.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Unlock className="w-3.5 h-3.5" />
                          )}
                          <span>Aprobar y desbloquear SIFEN (Prod)</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => iniciarEdicionEmpresa(emp)}
                        className="flex-1 min-w-[130px] py-2 px-2.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/35 text-blue-200 font-semibold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Editar / Prod</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => abrirModalTestSifen(emp)}
                        className="flex-1 min-w-[130px] py-2 px-2.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 text-emerald-200 font-semibold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
                        <span>Test SIFEN</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => abrirModalVincularUsuario(emp)}
                        className="w-full py-2 px-2.5 rounded-lg bg-purple-600/20 hover:bg-purple-600/35 border border-purple-500/35 text-purple-200 font-semibold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Link2 className="w-3 h-3" />
                        <span>Vincular Usuario</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* ================================================================= */}
      {/* SECCIÓN 2: FORMULARIO ONBOARDING DE INQUILINOS SAAS (Y EDICIÓN)   */}
      {/* ================================================================= */}
      <div ref={formSectionRef} className="space-y-4">
        {/* Header Compacto */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-800 pb-4">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-blue-500/10 text-blue-400 border border-blue-500/20 mb-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />
              Superadmin · SIFEN
            </div>
            <h1 className="text-xl md:text-2xl font-bold text-white tracking-tight flex items-center gap-2">
              {editingEmpresa ? 'Editar Empresa SIFEN / Pasar a Producción' : 'Onboarding de Inquilinos SaaS'}
            </h1>
            <p className="text-slate-400 text-xs font-normal mt-0.5">
              {editingEmpresa
                ? 'Modificá ambiente, timbrado, ID CSC, actividades económicas o reemplazá el certificado .p12.'
                : 'Alta de empresas emisoras, guardado seguro de certificados .p12 y sincronización Firestore.'}
            </p>
          </div>
          <div className="flex items-center gap-2 bg-[#0B1120] border border-gray-800 rounded-lg px-3 py-1.5 self-start sm:self-auto text-xs text-slate-400">
            <Server className="w-3.5 h-3.5 text-emerald-400" />
            <span>
              API: <strong className="text-slate-200">olga-sifen-api</strong>
            </span>
          </div>
        </div>

        {/* Banner Modo Edición / Paso rápido a Prod */}
        {editingEmpresa && (
          <div className="p-3.5 rounded-xl bg-blue-950/40 border border-blue-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5">
              <Pencil className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
              <div>
                <p className="font-bold text-white">
                  Editando: <span className="font-mono text-blue-300">{editingEmpresa.ruc}</span> ·{' '}
                  {editingEmpresa.razonSocial}
                </p>
                <p className="text-slate-300 text-[11px] mt-0.5">
                  Podés actualizar Ambiente, Timbrado, ID CSC y Actividades Económicas directamente sin volver a subir el .p12, o adjuntar uno nuevo para reemplazarlo en Storage.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {formState.ambiente !== 'prod' && (
                <button
                  type="button"
                  onClick={() => setFormState((prev) => ({ ...prev, ambiente: 'prod' }))}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  <span>Pasar a Producción</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => resetFormulario(true)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-gray-700 text-slate-300 font-semibold text-xs flex items-center gap-1 cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancelar edición</span>
              </button>
            </div>
          </div>
        )}

        {/* Notificaciones Visuales */}
        {notification && (
          <div
            className={`p-4 rounded-xl border transition-all animate-fade-in text-xs ${
              notification.type === 'success'
                ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200 shadow-sm'
                : 'bg-rose-950/40 border-rose-500/40 text-rose-200 shadow-sm'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`p-1.5 rounded-lg mt-0.5 shrink-0 ${
                  notification.type === 'success'
                    ? 'bg-emerald-500/20 text-emerald-400'
                    : 'bg-rose-500/20 text-rose-400'
                }`}
              >
                {notification.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <AlertCircle className="w-4 h-4" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-bold text-white text-sm">{notification.title}</h3>
                <p className="mt-0.5 opacity-90">{notification.message}</p>

                {notification.details && (
                  <div className="mt-2.5 p-2.5 bg-black/40 rounded-lg border border-white/5 font-mono text-[11px] text-slate-300 grid grid-cols-2 gap-2">
                    <p>
                      <span className="text-slate-500">RUC:</span>{' '}
                      <strong className="text-white">{notification.details.ruc}</strong>
                    </p>
                    <p>
                      <span className="text-slate-500">Razón Social:</span>{' '}
                      <strong className="text-white">{notification.details.razonSocial}</strong>
                    </p>
                    <p className="col-span-2 truncate">
                      <span className="text-slate-500">Storage:</span>{' '}
                      <span className="text-emerald-400">{notification.details.rutaCertificadoStorage}</span>
                    </p>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setNotification(null)}
                className="text-slate-400 hover:text-white font-semibold px-2 py-0.5 shrink-0 cursor-pointer"
              >
                ×
              </button>
            </div>
          </div>
        )}

        {/* Formulario Compacto - Bento Box 2 Columnas */}
        <form
          onSubmit={handleSubmit}
          className="bg-[#0B1120] border border-gray-800 rounded-xl p-4 md:p-5 shadow-sm space-y-5"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Fila 1: RUC y Razón Social */}
            <div>
              <label className="block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                RUC del Emisor <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                name="ruc"
                value={formState.ruc}
                onChange={handleInputChange}
                placeholder="Ej: 80001234-5"
                required
                readOnly={Boolean(editingEmpresa)}
                className={`w-full h-10 py-2 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 transition-colors font-mono ${
                  editingEmpresa ? 'opacity-75 cursor-not-allowed' : ''
                }`}
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                Razón Social <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                name="razonSocial"
                value={formState.razonSocial}
                onChange={handleInputChange}
                placeholder="Ej: MI EMPRESA S.A."
                required
                className="w-full h-10 py-2 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 transition-colors uppercase"
              />
            </div>

            {/* Fila 2: CSC e ID CSC + Ambiente + Estado */}
            <div>
              <label className="block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                Código de Seguridad (CSC){' '}
                {!editingEmpresa && <span className="text-rose-400">*</span>}
              </label>
              <input
                type="text"
                name="csc"
                value={formState.csc}
                onChange={handleInputChange}
                placeholder={
                  editingEmpresa
                    ? 'Dejar igual o ingresar nuevo CSC de Producción'
                    : 'Código provisto por la SET'
                }
                required={!editingEmpresa || Boolean(archivoCertificado)}
                className="w-full h-10 py-2 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 transition-colors font-mono"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                  ID CSC <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  name="idCsc"
                  value={formState.idCsc}
                  onChange={handleInputChange}
                  placeholder="0001"
                  required
                  className="w-full h-10 py-2 px-2.5 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 transition-colors font-mono text-center"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                  Ambiente
                </label>
                <select
                  name="ambiente"
                  value={formState.ambiente}
                  onChange={handleInputChange}
                  className="w-full h-10 py-2 px-2 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white focus:outline-none focus:border-blue-500 transition-colors font-semibold"
                >
                  <option value="test">Test</option>
                  <option value="prod">Prod</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                  Estado
                </label>
                <button
                  type="button"
                  onClick={() => setFormState((prev) => ({ ...prev, activo: !prev.activo }))}
                  className={`w-full h-10 px-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                    formState.activo
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                  }`}
                >
                  {formState.activo ? 'Activo' : 'Inactivo'}
                </button>
              </div>
            </div>

            {/* Fila 3: Selector Rápido de Actividad Económica (SIFEN) */}
            <div className="md:col-span-2 bg-slate-950/70 border border-gray-800 rounded-xl p-3.5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Briefcase className="w-4 h-4 text-indigo-400" />
                  <span className="text-xs font-bold text-white uppercase tracking-wider">
                    Actividad Económica SIFEN <span className="text-rose-400">*</span>
                  </span>
                </div>
                <span className="text-[11px] text-slate-400">
                  Sincroniza <code className="text-indigo-300 font-mono">actividadesEconomicas</code> en{' '}
                  <code className="text-slate-300 font-mono">empresas/{'{ruc}'}</code>
                </span>
              </div>

              {/* Botones de Presets */}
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
                          ? 'bg-indigo-600/25 border-indigo-400/60 text-white shadow-xs'
                          : 'bg-slate-900 border-gray-800 text-slate-400 hover:text-slate-200 hover:border-gray-700'
                      }`}
                    >
                      <span>{item.label}</span>
                      <span className="text-[10px] font-mono opacity-80">({item.hint})</span>
                    </button>
                  );
                })}
              </div>

              {/* Opciones contextuales del preset elegido */}
              {presetRubro === 'escribania' && (
                <label className="inline-flex items-center gap-2 text-xs text-slate-300 bg-slate-900/80 border border-gray-800 rounded-lg px-3 py-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={incluirSecundariaNotarial}
                    onChange={(e) => toggleSecundariaNotarial(e.target.checked)}
                    className="rounded border-gray-700 bg-slate-950 text-indigo-500 focus:ring-indigo-500"
                  />
                  <span>
                    Agregar secundaria opcional <strong className="font-mono text-indigo-300">74909</strong> —{' '}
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
                        className={`inline-flex items-center gap-2 text-xs rounded-lg px-3 py-1.5 border cursor-pointer transition-colors ${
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

              {/* Entrada personalizada (siempre disponible en modo Personalizado o para sumar otra) */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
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
                  placeholder="Descripción de actividad económica personalizada"
                  className="sm:col-span-7 h-9 px-3 text-xs bg-slate-900 border border-gray-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => agregarActividadPersonalizada()}
                  className="sm:col-span-2 h-9 px-3 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-500/40 text-indigo-200 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Agregar</span>
                </button>
              </div>

              {/* Lista activa de actividades que se guardarán */}
              <div className="space-y-1.5">
                {actividadesEconomicas.length === 0 ? (
                  <p className="text-[11px] text-amber-300">
                    Sin actividades seleccionadas. Elegí un preset o agregá una personalizada.
                  </p>
                ) : (
                  actividadesEconomicas.map((act) => (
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
                        className="text-slate-500 hover:text-rose-400 p-1 cursor-pointer shrink-0"
                        title="Quitar actividad"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Fila 4: Contraseña del Certificado y Llave Maestra */}
            <div>
              <label className="block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                Contraseña del Certificado (.p12){' '}
                {(!editingEmpresa || Boolean(archivoCertificado)) && (
                  <span className="text-rose-400">*</span>
                )}
              </label>
              <div className="relative">
                <input
                  type={mostrarClaveCertificado ? 'text' : 'password'}
                  name="claveCertificado"
                  value={formState.claveCertificado}
                  onChange={handleInputChange}
                  placeholder={
                    editingEmpresa && !archivoCertificado
                      ? 'Solo necesaria si reemplazás el .p12'
                      : 'Clave para abrir el .p12'
                  }
                  required={!editingEmpresa || Boolean(archivoCertificado)}
                  className="w-full h-10 py-2 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500 transition-colors pr-10 font-mono"
                />
                <button
                  type="button"
                  onClick={() => setMostrarClaveCertificado(!mostrarClaveCertificado)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 transition-colors p-1 cursor-pointer"
                  title={mostrarClaveCertificado ? 'Ocultar' : 'Mostrar'}
                >
                  {mostrarClaveCertificado ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                Llave Maestra (Superadmin API Key){' '}
                {(!editingEmpresa || Boolean(archivoCertificado)) && (
                  <span className="text-rose-400">*</span>
                )}
              </label>
              <div className="relative">
                <input
                  type={mostrarLlaveMaestra ? 'text' : 'password'}
                  name="llaveMaestra"
                  value={formState.llaveMaestra}
                  onChange={handleInputChange}
                  placeholder="Clave SUPERADMIN_API_KEY (también usada en Test SIFEN)"
                  required={!editingEmpresa || Boolean(archivoCertificado)}
                  className="w-full h-10 py-2 px-3 text-sm bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors pr-10 font-mono"
                />
                <button
                  type="button"
                  onClick={() => setMostrarLlaveMaestra(!mostrarLlaveMaestra)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 transition-colors p-1 cursor-pointer"
                  title={mostrarLlaveMaestra ? 'Ocultar' : 'Mostrar'}
                >
                  {mostrarLlaveMaestra ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Fila 5 (Ancho completo): Archivo de Certificado PKCS#12 */}
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                Archivo de Certificado (.p12 / .pfx){' '}
                {!editingEmpresa ? (
                  <span className="text-rose-400">*</span>
                ) : (
                  <span className="text-slate-500 font-normal normal-case">
                    (Opcional en edición: solo adjuntá si reemplazás el certificado)
                  </span>
                )}
              </label>

              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`border border-dashed rounded-lg p-3 text-center cursor-pointer transition-all ${
                  archivoCertificado
                    ? 'border-emerald-500/50 bg-emerald-950/20 text-emerald-200'
                    : 'border-gray-800 bg-slate-950/60 text-slate-400 hover:border-gray-700'
                }`}
              >
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileChange}
                  accept=".p12,.pfx,application/x-pkcs12"
                  className="hidden"
                />

                {archivoCertificado ? (
                  <div className="flex items-center justify-between px-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                      <div className="text-left truncate">
                        <p className="font-semibold text-xs text-white truncate">{archivoCertificado.name}</p>
                        <p className="text-[10px] text-emerald-400">
                          {(archivoCertificado.size / 1024).toFixed(1)} KB · Certificado cargado
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] text-slate-400 hover:text-white font-medium underline shrink-0 ml-2">
                      Cambiar
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center justify-center gap-2 py-1">
                    <UploadCloud className="w-5 h-5 text-slate-500" />
                    <span className="text-xs font-medium text-slate-300">
                      {editingEmpresa?.rutaCertificadoStorage
                        ? `Actual: ${editingEmpresa.rutaCertificadoStorage} · Clic para reemplazar .p12`
                        : 'Arrastre aquí su archivo .p12 o haga clic para seleccionar'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Campos Fiscales, Contacto y Datos Geográficos SIFEN */}
          <div className="pt-2 border-t border-gray-800/60">
            <button
              type="button"
              onClick={() => setMostrarCamposAvanzados(!mostrarCamposAvanzados)}
              className="text-[11px] font-semibold text-slate-300 hover:text-white transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              {mostrarCamposAvanzados ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              <span>
                {mostrarCamposAvanzados
                  ? 'Ocultar datos fiscales, contacto y ubicación SIFEN'
                  : 'Mostrar datos fiscales, contacto y ubicación SIFEN (Timbrado, Contribuyente, Transacción, Geo)'}
              </span>
            </button>
          </div>

          {mostrarCamposAvanzados && (
            <div className="space-y-4 pt-1 text-xs animate-fade-in">
              {/* Bloque 1: Timbrado, Tipo Contribuyente, Tipo Transacción y Contacto */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                    Nº Timbrado
                  </label>
                  <input
                    type="text"
                    name="timbradoNumero"
                    value={formState.timbradoNumero || ''}
                    onChange={handleInputChange}
                    placeholder="12345678"
                    className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                    Fecha Timbrado (YYYY-MM-DD)
                  </label>
                  <input
                    type="date"
                    name="timbradoFecha"
                    value={formState.timbradoFecha || ''}
                    onChange={handleInputChange}
                    className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                    Tipo Contribuyente (SIFEN)
                  </label>
                  <select
                    name="tipoContribuyente"
                    value={formState.tipoContribuyente}
                    onChange={handleInputChange}
                    className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
                  >
                    <option value="1">1 = Persona Física</option>
                    <option value="2">2 = Persona Jurídica</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                    Tipo Transacción (SIFEN)
                  </label>
                  <select
                    name="tipoTransaccion"
                    value={formState.tipoTransaccion}
                    onChange={handleInputChange}
                    className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
                  >
                    <option value="2">2 = Prestación de servicios</option>
                    <option value="1">1 = Venta de mercadería</option>
                    <option value="3">3 = Mixto</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                    Establecimiento (3 dígitos)
                  </label>
                  <input
                    type="text"
                    name="establecimiento"
                    maxLength={3}
                    inputMode="numeric"
                    value={formState.establecimiento || ''}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        establecimiento: e.target.value.replace(/\D/g, '').slice(0, 3)
                      }))
                    }
                    placeholder="001"
                    className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                    Punto Expedición (3 dígitos)
                  </label>
                  <input
                    type="text"
                    name="puntoExpedicion"
                    maxLength={3}
                    inputMode="numeric"
                    value={formState.puntoExpedicion || ''}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        puntoExpedicion: e.target.value.replace(/\D/g, '').slice(0, 3)
                      }))
                    }
                    placeholder="001"
                    className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                    Número de Casa
                  </label>
                  <input
                    type="text"
                    name="numeroCasa"
                    value={formState.numeroCasa}
                    onChange={handleInputChange}
                    placeholder="0"
                    className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                    Teléfono
                  </label>
                  <input
                    type="text"
                    name="telefono"
                    value={formState.telefono || ''}
                    onChange={handleInputChange}
                    placeholder="0981 000 000"
                    className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                    Nombre de Fantasía
                  </label>
                  <input
                    type="text"
                    name="nombreFantasia"
                    value={formState.nombreFantasia}
                    onChange={handleInputChange}
                    placeholder="Ej: Estudio Notarial / Nombre comercial"
                    className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                    Denominación Sucursal
                  </label>
                  <input
                    type="text"
                    name="denominacionSucursal"
                    value={formState.denominacionSucursal}
                    onChange={handleInputChange}
                    placeholder="Casa Matriz"
                    className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                    Dirección
                  </label>
                  <input
                    type="text"
                    name="direccion"
                    value={formState.direccion || ''}
                    onChange={handleInputChange}
                    placeholder="Av. Principal 123"
                    className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                    Correo Notificaciones
                  </label>
                  <input
                    type="email"
                    name="correo"
                    value={formState.correo || ''}
                    onChange={handleInputChange}
                    placeholder="empresa@correo.com"
                    className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              {/* Bloque 2: Datos Geográficos SIFEN del Emisor */}
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-gray-800/90 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-blue-400" />
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-200">
                      Datos Geográficos SIFEN del Emisor
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-500 font-mono">
                    Códigos numéricos DNIT · Descripciones en MAYÚSCULAS
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                      Departamento (Cód. Numérico)
                    </label>
                    <input
                      type="number"
                      name="departamento"
                      value={formState.departamento}
                      onChange={handleInputChange}
                      placeholder="Ej: 1"
                      className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white font-mono focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                      Departamento Descripción
                    </label>
                    <input
                      type="text"
                      name="departamentoDescripcion"
                      value={formState.departamentoDescripcion}
                      onChange={handleInputChange}
                      placeholder="Ej: CAPITAL"
                      className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white uppercase focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                      Distrito (Cód. Numérico)
                    </label>
                    <input
                      type="number"
                      name="distrito"
                      value={formState.distrito}
                      onChange={handleInputChange}
                      placeholder="Ej: 1"
                      className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white font-mono focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                      Distrito Descripción
                    </label>
                    <input
                      type="text"
                      name="distritoDescripcion"
                      value={formState.distritoDescripcion}
                      onChange={handleInputChange}
                      placeholder="Ej: ASUNCION (DISTRITO)"
                      className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white uppercase focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                      Ciudad (Cód. Numérico)
                    </label>
                    <input
                      type="number"
                      name="ciudad"
                      value={formState.ciudad}
                      onChange={handleInputChange}
                      placeholder="Ej: 1"
                      className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white font-mono focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <label className="block text-[10px] font-medium text-slate-400 uppercase mb-1">
                      Ciudad Descripción
                    </label>
                    <input
                      type="text"
                      name="ciudadDescripcion"
                      value={formState.ciudadDescripcion}
                      onChange={handleInputChange}
                      placeholder="Ej: ASUNCION (DISTRITO)"
                      className="w-full h-9 py-1.5 px-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white uppercase focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Bloque 3 (solo Editar / Prod): Numeración Correlativa (Contadores SIFEN) */}
          {editingEmpresa && (
            <div className="p-3.5 rounded-xl bg-slate-950/80 border border-amber-500/25 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Hash className="w-4 h-4 text-amber-400 shrink-0" />
                  <div>
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-white">
                      Numeración Correlativa (Contadores SIFEN)
                    </h3>
                    <p className="text-[10px] text-slate-400 font-mono">
                      empresas/{editingEmpresa.id}/contadores
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void cargarContadoresEmpresa(editingEmpresa.id)}
                  disabled={loadingContadores}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-gray-700 text-slate-300 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingContadores ? 'animate-spin' : ''}`} />
                  <span>Actualizar</span>
                </button>
              </div>

              {contadoresError && (
                <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200 text-[11px] flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span>{contadoresError}</span>
                </div>
              )}

              {loadingContadores ? (
                <div className="py-4 flex items-center justify-center gap-2 text-slate-400 text-[11px]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                  <span>Leyendo contadores correlativos...</span>
                </div>
              ) : contadores.length === 0 ? (
                <div className="py-3.5 px-3 text-center space-y-2.5 bg-black/25 rounded-lg border border-dashed border-gray-800">
                  <p className="text-[11px] text-slate-400">
                    Aún no hay contadores registrados; se crean automáticamente al emitir o podés inicializar uno abajo.
                  </p>
                  <div className="flex flex-col items-center gap-1.5">
                    <button
                      type="button"
                      disabled={initializingContador}
                      onClick={() => void handleInicializarContadorActual()}
                      className="px-3 py-1.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/35 text-blue-200 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      {initializingContador ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      <span>Inicializar contador actual</span>
                    </button>
                    <span className="text-[10px] font-mono text-slate-500">
                      {`${formState.ambiente || editingEmpresa.ambiente}_${
                        (formState.timbradoNumero || editingEmpresa.timbradoNumero || 'TIMBRADO').trim() ||
                        'TIMBRADO'
                      }_${normalizeThreeDigitCode(
                        formState.establecimiento || editingEmpresa.establecimiento,
                        '001'
                      )}_${normalizeThreeDigitCode(
                        formState.puntoExpedicion || editingEmpresa.puntoExpedicion,
                        '001'
                      )}_tipo1`}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="divide-y divide-gray-800/80 rounded-lg border border-gray-800/90 bg-black/30 overflow-hidden">
                  {contadores.map((cont) => {
                    const draftRaw = contadorDrafts[cont.id] ?? String(cont.ultimoNumero);
                    const draftInt =
                      draftRaw.trim() !== '' && /^\d+$/.test(draftRaw.trim())
                        ? Number(draftRaw.trim())
                        : cont.ultimoNumero;
                    const proximaPreview = `${cont.establecimiento}-${cont.puntoExpedicion}-${String(
                      draftInt + 1
                    ).padStart(7, '0')}`;
                    const isSaving = savingContadorId === cont.id;
                    const activeConfirm =
                      contadorConfirmAction?.contadorId === cont.id ? contadorConfirmAction : null;
                    const confirmNextPreview = activeConfirm
                      ? `${cont.establecimiento}-${cont.puntoExpedicion}-${String(
                          activeConfirm.targetValue + 1
                        ).padStart(7, '0')}`
                      : '';
                    const isProdBadge = cont.ambiente.toLowerCase() === 'prod';

                    return (
                      <div key={cont.id} className="p-3 space-y-2.5">
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                          {/* Info compacta del contador */}
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                  isProdBadge
                                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                                    : 'bg-amber-500/15 text-amber-300 border border-amber-500/35'
                                }`}
                              >
                                {isProdBadge ? 'PROD' : cont.ambiente.toUpperCase()}
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-white break-all">
                                {cont.id}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                              <span>
                                Timbrado:{' '}
                                <strong className="font-mono text-slate-200">
                                  {cont.timbradoNumero}
                                </strong>
                              </span>
                              <span>
                                Est-Pun:{' '}
                                <strong className="font-mono text-slate-200">
                                  {cont.establecimiento}-{cont.puntoExpedicion}
                                </strong>
                              </span>
                              <span className="text-emerald-300/95">
                                Próxima factura:{' '}
                                <strong className="font-mono text-emerald-300">
                                  {proximaPreview}
                                </strong>
                              </span>
                            </div>
                          </div>

                          {/* Input editable + Guardar Nº + Resetear a 0 */}
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <div className="flex items-center gap-1.5">
                              <label
                                htmlFor={`contador-input-${cont.id}`}
                                className="text-[10px] uppercase text-slate-400 font-medium"
                              >
                                Último Nº
                              </label>
                              <input
                                id={`contador-input-${cont.id}`}
                                type="number"
                                min={0}
                                step={1}
                                value={draftRaw}
                                disabled={isSaving}
                                onChange={(e) => {
                                  const cleaned = e.target.value.replace(/[^\d]/g, '');
                                  setContadorDrafts((prev) => ({
                                    ...prev,
                                    [cont.id]: cleaned
                                  }));
                                  if (contadorConfirmAction?.contadorId === cont.id) {
                                    setContadorConfirmAction(null);
                                  }
                                }}
                                className="w-24 h-8 px-2.5 text-xs bg-slate-950 border border-gray-700 rounded-lg text-white font-mono focus:outline-none focus:border-blue-500 disabled:opacity-50"
                              />
                            </div>

                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => solicitarGuardarContador(cont)}
                              className="h-8 px-2.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/35 text-blue-200 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                              title="Guardar el último número correlativo en Firestore"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Guardar Nº</span>
                            </button>

                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => {
                                setContadoresError(null);
                                setContadorConfirmAction({
                                  contadorId: cont.id,
                                  mode: 'reset',
                                  targetValue: 0
                                });
                              }}
                              className="h-8 px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                              title="Reiniciar ultimoNumero a 0 y numeroFormateado a 0000000"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Resetear a 0</span>
                            </button>
                          </div>
                        </div>

                        {/* Confirmación breve inline indicando próxima factura a emitir */}
                        {activeConfirm && (
                          <div className="p-2.5 rounded-lg bg-amber-950/35 border border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                            <div className="text-amber-100 leading-snug">
                              {activeConfirm.mode === 'reset' ? (
                                <>
                                  ¿Confirmás <strong>resetear a 0</strong> el contador{' '}
                                  <span className="font-mono text-white">{cont.id}</span>? Próxima factura a emitir:{' '}
                                  <strong className="font-mono text-emerald-300">
                                    {confirmNextPreview}
                                  </strong>
                                  .
                                </>
                              ) : (
                                <>
                                  ¿Guardar <strong>Último Nº = {activeConfirm.targetValue}</strong> (
                                  <span className="font-mono">
                                    {String(activeConfirm.targetValue).padStart(7, '0')}
                                  </span>
                                  )? Próxima factura a emitir:{' '}
                                  <strong className="font-mono text-emerald-300">
                                    {confirmNextPreview}
                                  </strong>
                                  .
                                </>
                              )}
                            </div>
                            <div className="flex items-center justify-end gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() =>
                                  void handleConfirmarActualizacionContador(
                                    cont,
                                    activeConfirm.targetValue,
                                    activeConfirm.mode
                                  )
                                }
                                className={`px-2.5 py-1.5 rounded-lg text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                                  activeConfirm.mode === 'reset'
                                    ? 'bg-rose-600 hover:bg-rose-500'
                                    : 'bg-emerald-600 hover:bg-emerald-500'
                                }`}
                              >
                                {isSaving ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Check className="w-3 h-3" />
                                )}
                                <span>
                                  {activeConfirm.mode === 'reset' ? 'Sí, resetear a 0' : 'Sí, guardar Nº'}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => setContadorConfirmAction(null)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-gray-700 text-slate-300 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                Cancelar
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Fila de Acciones */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-gray-800/80">
            <button
              type="button"
              onClick={() => resetFormulario(true)}
              disabled={loading}
              className="h-10 px-4 rounded-lg border border-gray-800 text-slate-400 hover:text-white hover:bg-slate-800/60 transition-colors text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {editingEmpresa ? 'Cancelar y limpiar' : 'Limpiar'}
            </button>

            <button
              type="submit"
              disabled={loading}
              className={`h-10 px-6 rounded-lg font-bold text-xs shadow-sm transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                editingEmpresa && formState.ambiente === 'prod'
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  : 'bg-blue-600 hover:bg-blue-500 text-white'
              }`}
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{editingEmpresa ? 'Guardando cambios...' : 'Registrando...'}</span>
                </>
              ) : editingEmpresa ? (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {archivoCertificado
                      ? 'Guardar y Reemplazar Certificado'
                      : formState.ambiente === 'prod'
                      ? 'Guardar Empresa en Producción'
                      : 'Guardar Cambios en Firestore'}
                  </span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>Registrar Inquilino SIFEN</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* ================================================================= */}
      {/* MODAL: EJECUTAR TEST SIFEN                                        */}
      {/* ================================================================= */}
      {testModalEmpresa && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => cerrarModalTestSifen()}
        >
          <div
            className="bg-[#0B1120] border border-gray-800 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-gray-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm md:text-base font-bold text-white flex items-center gap-2">
                  <Play className="w-4 h-4 text-emerald-400" />
                  Ejecutar Test SIFEN
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  <span className="font-mono text-white">{testModalEmpresa.ruc}</span> ·{' '}
                  {testModalEmpresa.razonSocial} ({testModalEmpresa.ambiente.toUpperCase()})
                </p>
              </div>
              <button
                type="button"
                onClick={() => cerrarModalTestSifen()}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label="Cerrar modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">
                    Llave Maestra (x-superadmin-api-key)
                  </label>
                  <input
                    type="password"
                    value={formState.llaveMaestra}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, llaveMaestra: e.target.value }))
                    }
                    placeholder="Ingresá SUPERADMIN_API_KEY"
                    className="w-full h-9 px-3 bg-slate-950 border border-gray-800 rounded-lg text-white font-mono text-xs focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">
                    Ruta en olga-sifen-api
                  </label>
                  <input
                    type="text"
                    value={testEndpointPath}
                    onChange={(e) => setTestEndpointPath(e.target.value)}
                    placeholder="/api/sifen/enviar-set-prueba"
                    className="w-full h-9 px-3 bg-slate-950 border border-gray-800 rounded-lg text-slate-200 font-mono text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <span className="text-[11px] text-slate-500 font-mono truncate">
                  POST {buildFullSifenUrl(SIFEN_API_BASE, testEndpointPath || DEFAULT_TEST_ENDPOINT_PATH)}
                </span>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={testingRuc === testModalEmpresa.ruc}
                    onClick={() =>
                      void ejecutarTestSifen(
                        testModalEmpresa,
                        formState.llaveMaestra,
                        testEndpointPath,
                        { mockResponse: true }
                      )
                    }
                    className="px-3.5 py-2 rounded-lg bg-blue-600/25 hover:bg-blue-600/40 border border-blue-500/45 text-blue-100 font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    {testingRuc === testModalEmpresa.ruc && testingMode === 'mock' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Generando vista previa...</span>
                      </>
                    ) : (
                      <>
                        <FileText className="w-3.5 h-3.5" />
                        <span>Vista previa PDF (sin enviar a SET)</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={testingRuc === testModalEmpresa.ruc}
                    onClick={() =>
                      void ejecutarTestSifen(
                        testModalEmpresa,
                        formState.llaveMaestra,
                        testEndpointPath
                      )
                    }
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    {testingRuc === testModalEmpresa.ruc && testingMode !== 'mock' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Ejecutando...</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>Ejecutar prueba</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {testingRuc === testModalEmpresa.ruc && (
                <div className="p-6 rounded-xl bg-slate-950/70 border border-gray-800 flex items-center justify-center gap-2 text-slate-300">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                  <span>
                    {testingMode === 'mock'
                      ? 'Generando vista previa PDF en olga-sifen-api (sin enviar a SET)...'
                      : 'Consultando a olga-sifen-api y esperando respuesta de SIFEN...'}
                  </span>
                </div>
              )}

              {testResult && (() => {
                const fullPdfHref =
                  testPdfBlobUrl ||
                  (testResult.enlaceDescargaPdf
                    ? buildFullSifenUrl(SIFEN_API_BASE, testResult.enlaceDescargaPdf)
                    : '');
                const hasPdf = Boolean(
                  testPdfBlobUrl || testResult.pdfBase64 || testResult.enlaceDescargaPdf
                );
                const isApproved = testResult.statusKind === 'approved';
                const isWarning = testResult.statusKind === 'warning';

                const cardClasses = isApproved
                  ? 'bg-emerald-950/35 border-emerald-500/45'
                  : isWarning
                  ? 'bg-amber-950/35 border-amber-500/45'
                  : 'bg-rose-950/35 border-rose-500/45';

                const badgeClasses = isApproved
                  ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                  : isWarning
                  ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                  : 'bg-rose-500/20 border-rose-400/40 text-rose-200';

                const statusHeading = testResult.isMockPreview && isApproved
                  ? 'Vista previa PDF lista (sin envío a SET)'
                  : isApproved
                  ? `Aprobado por SIFEN · ${testResult.transmisionCodigo || '0260'}`
                  : isWarning
                  ? `Rechazado por SIFEN · ${testResult.transmisionCodigo}`
                  : 'Error en Test SIFEN';

                return (
                  <div className="space-y-3">
                    {/* Botones grandes para PDF arriba del resultado */}
                    {hasPdf && (
                      <div className="p-3.5 rounded-xl bg-slate-950/90 border border-blue-500/40 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-400/35 flex items-center justify-center shrink-0">
                              <FileText className="w-4 h-4 text-blue-300" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-white">
                                Factura PDF generada (KuDE)
                              </p>
                              <p className="text-[11px] text-slate-400 font-mono truncate">
                                factura_prueba.pdf
                              </p>
                            </div>
                          </div>
                          {testResult.isMockPreview && (
                            <span className="px-2 py-0.5 rounded-md bg-blue-500/15 border border-blue-400/35 text-blue-200 font-mono text-[10px] font-bold shrink-0">
                              MOCK · SIN SET
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {fullPdfHref && (
                            <a
                              href={fullPdfHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="h-11 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors shadow-sm"
                            >
                              <ExternalLink className="w-4 h-4 shrink-0" />
                              <span>Ver Factura PDF</span>
                            </a>
                          )}

                          <button
                            type="button"
                            disabled={downloadingTestPdf}
                            onClick={() => void descargarPdfTestSifen(testResult)}
                            className="h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors shadow-sm"
                          >
                            {downloadingTestPdf ? (
                              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                            ) : (
                              <Download className="w-4 h-4 shrink-0" />
                            )}
                            <span>Descargar PDF</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Tarjeta corta de resumen visual arriba del JSON */}
                    <div className={`rounded-xl border p-4 space-y-3 ${cardClasses}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          {isApproved ? (
                            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                          ) : isWarning ? (
                            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                          ) : (
                            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-bold text-white text-sm">{statusHeading}</p>
                              <span
                                className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold ${badgeClasses}`}
                              >
                                {testResult.isMockPreview && isApproved
                                  ? 'VISTA PREVIA'
                                  : isApproved
                                  ? 'APROBADO'
                                  : isWarning
                                  ? 'RECHAZADO'
                                  : 'ERROR'}
                              </span>
                            </div>

                            {testResult.mensaje && (
                              <p className="text-xs text-slate-200 leading-snug">
                                {testResult.mensaje}
                              </p>
                            )}

                            {!isApproved && testResult.errorDetalle && (
                              <p className="text-[11px] text-rose-200/90 bg-black/30 border border-rose-500/25 rounded-lg px-2.5 py-1.5 leading-snug">
                                <strong className="font-semibold text-rose-300">Detalle: </strong>
                                {testResult.errorDetalle}
                              </p>
                            )}

                            {!isApproved &&
                              (testResult.transmisionCodigo || testResult.transmisionMensaje) && (
                                <p className="text-[11px] text-amber-200/95 bg-black/30 border border-amber-500/25 rounded-lg px-2.5 py-1.5 font-mono leading-snug">
                                  SIFEN [{testResult.transmisionCodigo || '—'}]:{' '}
                                  <span className="font-sans">
                                    {testResult.transmisionMensaje || 'Sin mensaje de transmisión'}
                                  </span>
                                </p>
                              )}
                          </div>
                        </div>

                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {testResult.httpStatus ? `HTTP ${testResult.httpStatus} · ` : ''}
                          {testResult.executedAt}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-black/40 border border-white/10 rounded-lg p-3 font-mono text-[11px]">
                        <div>
                          <span className="text-slate-500 block text-[10px]">Código SIFEN</span>
                          <span className="text-white font-bold">
                            {testResult.transmisionCodigo || testResult.codigo || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[10px]">CDC</span>
                          <span className="text-emerald-300 break-all">{testResult.cdc || '—'}</span>
                        </div>
                      </div>
                    </div>

                    {/* Detalle JSON */}
                    {testResult.rawPayload !== undefined && (
                      <div className="rounded-xl border border-gray-800 bg-slate-950/60 p-3.5">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Detalle de respuesta (JSON)
                        </p>
                        <pre className="p-3 rounded-lg bg-black/60 border border-gray-800 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-56 whitespace-pre-wrap break-words">
                          {formatSifenPayloadForDisplay(testResult.rawPayload)}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: VINCULAR USUARIO A EMPRESA (users/{uid}.ruc)               */}
      {/* ================================================================= */}
      {linkModalEmpresa && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#0B1120] border border-gray-800 rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-5 py-4 border-b border-gray-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm md:text-base font-bold text-white flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-purple-400" />
                  Vincular Usuario a Empresa SIFEN
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  RUC <span className="font-mono font-bold text-white">{linkModalEmpresa.ruc}</span> ·{' '}
                  {linkModalEmpresa.razonSocial}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLinkModalEmpresa(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-gray-800/80 space-y-3">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={busquedaUsuarios}
                    onChange={(e) => setBusquedaUsuarios(e.target.value)}
                    placeholder="Buscar usuario por email (ej: escribano@martinezvarela.com) o nombre..."
                    className="w-full h-9 pl-8 pr-3 text-xs bg-slate-950 border border-gray-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void cargarUsuarios()}
                  disabled={loadingUsuarios}
                  className="h-9 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-gray-800 text-slate-300 text-xs flex items-center gap-1.5 cursor-pointer"
                  title="Recargar usuarios"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingUsuarios ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {linkFeedback && (
                <div
                  className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 ${
                    linkFeedback.type === 'success'
                      ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                      : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                  }`}
                >
                  {linkFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  )}
                  <span>{linkFeedback.text}</span>
                </div>
              )}
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-2">
              {loadingUsuarios ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-purple-400" />
                  <span>Cargando usuarios de Firestore...</span>
                </div>
              ) : usuariosFiltradosModal.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No se encontraron usuarios con ese criterio.
                </p>
              ) : (
                usuariosFiltradosModal.map((u) => {
                  const yaVinculado = u.ruc === linkModalEmpresa.ruc;
                  const busy = vinculandoUserId === u.id;
                  return (
                    <div
                      key={u.id}
                      className={`p-3 rounded-xl border flex items-center justify-between gap-3 text-xs ${
                        yaVinculado
                          ? 'bg-emerald-950/25 border-emerald-500/35'
                          : 'bg-slate-950/60 border-gray-800 hover:border-gray-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">
                          {u.email || '(Sin correo)'}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {u.nombre || 'Sin nombre'}
                          {u.rol ? ` · ${u.rol}` : ''}
                        </p>
                        <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                          RUC actual:{' '}
                          <span className={u.ruc ? 'text-cyan-300' : 'text-slate-500'}>
                            {u.ruc || 'Sin asignar'}
                          </span>
                        </p>
                      </div>

                      <div className="shrink-0">
                        {yaVinculado ? (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-semibold text-[11px]">
                              <Check className="w-3.5 h-3.5" />
                              Vinculado
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void desvincularUsuarioDeEmpresa(u)}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-gray-800 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 cursor-pointer"
                              title="Desvincular RUC de este usuario"
                            >
                              {busy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Unlink className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void vincularUsuarioAEmpresa(u, linkModalEmpresa)}
                            className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-semibold text-[11px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            {busy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Link2 className="w-3.5 h-3.5" />
                            )}
                            <span>Vincular RUC</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODALES DEL MENÚ ⋮ DE SOLICITUDES RECIBIDAS                       */}
      {/* ================================================================= */}
      {editModalSolicitud && (
        <EditSolicitudModal
          solicitud={editModalSolicitud}
          saving={savingEditSolicitud}
          error={editSolicitudError}
          onClose={() => setEditModalSolicitud(null)}
          onSave={guardarCambiosSolicitud}
        />
      )}

      {shareModalSolicitud && (
        <ShareVendorModal
          solicitud={shareModalSolicitud}
          initialText={shareModalText}
          copiedRecently={shareCopiedRecently}
          onCopy={copiarResumenVendedor}
          onClose={() => setShareModalSolicitud(null)}
        />
      )}

      {deleteModalSolicitud && (
        <DeleteSolicitudModal
          solicitud={deleteModalSolicitud}
          deleting={deletingSolicitud}
          error={deleteSolicitudError}
          onClose={() => setDeleteModalSolicitud(null)}
          onConfirm={confirmarEliminarSolicitud}
        />
      )}

      {/* Modal rápido: Vincular correo o UID cuando no se encontró usuario automático por RUC */}
      {quickUnlockModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !quickUnlockLoading && setQuickUnlockModal(null)}
        >
          <div
            className="w-full max-w-md bg-[#0B1120] border border-slate-700 rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                  <Unlock className="w-3.5 h-3.5" />
                  <span>
                    {quickUnlockModal.targetEstado === 'prod'
                      ? 'Vincular y Desbloquear SIFEN (Prod)'
                      : 'Vincular cuenta de cliente (Test)'}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-white">
                  No se encontró un usuario vinculado al RUC {quickUnlockModal.ruc}
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {quickUnlockModal.razonSocial || 'Empresa SIFEN'} ya quedó actualizada en{' '}
                  <strong className="text-slate-200">{quickUnlockModal.targetEstado.toUpperCase()}</strong>. Ingresá el correo o UID del cliente para vincular su RUC y actualizar su <code className="text-emerald-300">sifenEstado</code> ahora mismo.
                </p>
              </div>
              <button
                type="button"
                disabled={quickUnlockLoading}
                onClick={() => setQuickUnlockModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleGuardarVinculoRapidoYDesbloquear} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Correo electrónico o UID del cliente
                </label>
                <input
                  type="text"
                  autoFocus
                  value={quickUnlockInput}
                  onChange={(e) => {
                    setQuickUnlockInput(e.target.value);
                    if (quickUnlockError) setQuickUnlockError(null);
                  }}
                  placeholder="Ej: cliente@estudio.com.py o UID de Firebase"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              {quickUnlockError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{quickUnlockError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={quickUnlockLoading}
                  onClick={() => setQuickUnlockModal(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-slate-300 cursor-pointer"
                >
                  Omitir por ahora
                </button>
                <button
                  type="submit"
                  disabled={quickUnlockLoading}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {quickUnlockLoading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Vinculando...</span>
                    </>
                  ) : (
                    <>
                      <Unlock className="w-3.5 h-3.5" />
                      <span>
                        {quickUnlockModal.targetEstado === 'prod'
                          ? 'Vincular y desbloquear en Prod'
                          : 'Vincular y actualizar a Test'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Toast flotante de confirmación */}
      {solicitudToast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-[60] max-w-sm px-4 py-3 rounded-xl border shadow-2xl text-xs flex items-center gap-2.5 ${
            solicitudToast.type === 'success'
              ? 'bg-[#0B1120] border-emerald-500/45 text-emerald-200'
              : 'bg-[#0B1120] border-rose-500/45 text-rose-200'
          }`}
        >
          {solicitudToast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span className="leading-snug">{solicitudToast.message}</span>
          <button
            type="button"
            onClick={() => setSolicitudToast(null)}
            className="p-0.5 rounded text-slate-400 hover:text-white cursor-pointer ml-1"
            aria-label="Cerrar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

export default SuperAdminOnboarding;
