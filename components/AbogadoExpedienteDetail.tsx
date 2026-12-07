import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  FileText,
  FolderLock,
  FolderOpen,
  Gavel,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  Radio,
  RefreshCw,
  RotateCcw,
  Scale,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytes,
} from 'firebase/storage';
import {
  ActuacionExpediente,
  ChatExpedienteMessage,
  Expediente,
  FueroExpediente,
  PlazoProcesal,
  RadiografiaActuacionIA,
  TipoActuacionExpediente,
  TipoPlazoProcesal,
} from '../types';
import { auth, db, storage } from '../services/auth';
import {
  asistirEdicionEscritoExpedienteIA,
  consultarChatExpedienteIA,
  generarRadiografiaActuacionIA,
} from '../services/gemini';
import { incrementarUsoIA } from '../services/firestore';
import { VoiceDocumentButton } from './VoiceDocumentButton';

export const FUEROS_EXPEDIENTE: FueroExpediente[] = [
  'Civil',
  'Penal',
  'Laboral',
  'Niñez',
  'Contencioso',
];

export const TIPOS_ACTUACION: TipoActuacionExpediente[] = [
  'Demanda',
  'Contestación',
  'Providencia',
  'Sentencia',
  'Carpeta Fiscal',
  'ESCRITO PROPIO',
  'Otro',
];

export const resolveFueroExpediente = (exp: Partial<Expediente>): FueroExpediente => {
  if (exp.fuero && FUEROS_EXPEDIENTE.includes(exp.fuero)) {
    return exp.fuero;
  }
  const juzgadoNorm = String(exp.juzgado || '').toLowerCase();
  const tipo = String(exp.tipoJuicio || '').toLowerCase();
  if (juzgadoNorm.includes('contencioso') || juzgadoNorm.includes('cuentas')) {
    return 'Contencioso';
  }
  if (tipo.includes('penal') || juzgadoNorm.includes('penal') || juzgadoNorm.includes('fiscal')) {
    return 'Penal';
  }
  if (tipo.includes('laboral') || juzgadoNorm.includes('laboral')) {
    return 'Laboral';
  }
  if (tipo.includes('niñez') || tipo.includes('ninez') || juzgadoNorm.includes('niñez') || juzgadoNorm.includes('ninez')) {
    return 'Niñez';
  }
  return 'Civil';
};

const isGhostOrMockId = (id: string): boolean =>
  /^(mock-|demo-|sample-|draft-)/i.test(String(id || '').trim());

const formatFileSize = (bytes?: number): string => {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const sanitizeFileName = (name: string): string =>
  String(name || 'actuacion')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .slice(0, 80);

const readFileAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });

const MAX_DIRECT_ANALYSIS_BYTES = Math.floor(2.5 * 1024 * 1024);
const MAX_EXTENSIVE_PDF_BYTES = 25 * 1024 * 1024;
const MAX_EXTRACTED_PDF_CHARS = 120000;
const MIN_SELECTABLE_TEXT_CHARS = 100;
const SCANNED_HEAVY_PDF_MSG =
  'Este PDF pesado es un escaneo de imágenes sin texto seleccionable. Comprimilo a menos de 2.5 MB o subí las fojas clave para analizarlo.';
const MAX_DIRECT_ANALYSIS_MSG =
  'El archivo supera el límite de análisis directo (máx. 2.5 MB). Comprimí el archivo o subí las fojas clave.';
const MAX_EXTENSIVE_PDF_MSG =
  'El PDF supera el límite máximo soportado de 25 MB. Dividilo en tomos menores o subí las fojas clave.';

const extractPdfTextClient = async (
  source: File | ArrayBuffer
): Promise<{ text: string; rawCharCount: number }> => {
  const arrayBuffer = source instanceof File ? await source.arrayBuffer() : source;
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
        } catch {}
      }
      if (accumulated.length >= MAX_EXTRACTED_PDF_CHARS) {
        accumulated = accumulated.slice(0, MAX_EXTRACTED_PDF_CHARS);
        break;
      }
    }
  } finally {
    try {
      await loadingTask.destroy();
    } catch {}
  }

  return {
    text: accumulated.slice(0, MAX_EXTRACTED_PDF_CHARS).trim(),
    rawCharCount,
  };
};

const getTodayIso = (): string => {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Asuncion',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {}
  return new Date().toISOString().slice(0, 10);
};

const getTipoActuacionBadgeCls = (tipo: TipoActuacionExpediente): string => {
  switch (tipo) {
    case 'Demanda':
      return 'bg-slate-100 text-slate-800 border-slate-200 dark:bg-sky-950/80 dark:text-sky-300 dark:border-sky-800/80';
    case 'Contestación':
      return 'bg-slate-100 text-slate-800 border-slate-200 dark:bg-indigo-950/80 dark:text-indigo-300 dark:border-indigo-800/80';
    case 'Providencia':
      return 'bg-slate-100 text-slate-800 border-slate-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800/70';
    case 'Sentencia':
      return 'bg-slate-100 text-slate-800 border-slate-200 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800/80';
    case 'Carpeta Fiscal':
      return 'bg-slate-100 text-slate-800 border-slate-200 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-800/80';
    case 'ESCRITO PROPIO':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800/80';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
};

const logFirestoreOperationError = (
  error: unknown,
  operationType: 'list' | 'create' | 'delete' | 'update',
  path: string
) => {
  const errObj = error as any;
  console.error('[BovedaActuaciones] Firestore error:', {
    error: errObj?.message || String(error),
    code: errObj?.code || 'unknown',
    operationType,
    path,
    uid: auth?.currentUser?.uid || null,
  });
};

type SemaforoLevel = 'rojo' | 'ambar' | 'verde';

interface RadarPlazoItem {
  id: string;
  titulo: string;
  fechaVencimiento: string;
  diasPlazo: number;
  diasRestantes: number | null;
  semaforo: SemaforoLevel;
  source: 'cronograma' | 'boveda_ia';
  fundamento?: string;
  plazoObj: PlazoProcesal;
}

const getSemaforoForDays = (dias: number | null): SemaforoLevel => {
  if (dias !== null && dias <= 3) return 'rojo';
  if (dias !== null && dias <= 7) return 'ambar';
  return 'verde';
};

interface SavedEscritoExpediente {
  id: string;
  tipo: string;
  texto: string;
  categoria?: string;
  caratula?: string;
  expedienteId?: string;
  createdAt?: string;
  creator_name?: string;
  estado?: 'borrador' | 'presentado' | string;
  fechaPresentacion?: string;
}

const renderInlineBold = (lineText: string, keyPrefix: string): React.ReactNode[] => {
  const cleaned = lineText.replace(/__([^_]+)__/g, '**$1**');
  const parts = cleaned.split(/(\*\*[^*]+\*\*)/g);
  return parts
    .filter((part) => part.length > 0)
    .map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={`${keyPrefix}-b-${idx}`} className="font-bold text-slate-900 dark:text-slate-50">
            {part.slice(2, -2)}
          </strong>
        );
      }
      return (
        <React.Fragment key={`${keyPrefix}-t-${idx}`}>
          {part.replace(/\*\*/g, '')}
        </React.Fragment>
      );
    });
};

const renderCleanChatContent = (content: string): React.ReactNode => {
  const normalized = String(content || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  return (
    <div className="space-y-1.5 text-[11.5px] leading-relaxed break-words">
      {lines.map((rawLine, idx) => {
        const trimmed = rawLine.trim();
        if (!trimmed) {
          return <div key={`sp-${idx}`} className="h-1" />;
        }
        if (/^[-*_]{3,}$/.test(trimmed)) {
          return <hr key={`hr-${idx}`} className="border-slate-200 dark:border-slate-800 my-1.5" />;
        }
        const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
        if (headingMatch) {
          return (
            <p key={`hd-${idx}`} className="font-bold text-slate-900 dark:text-slate-100 pt-1">
              {renderInlineBold(headingMatch[1], `hd-${idx}`)}
            </p>
          );
        }
        const bulletMatch = rawLine.match(/^\s*[-*•]\s+(.+)$/);
        if (bulletMatch) {
          return (
            <div key={`bl-${idx}`} className="flex items-start gap-2 pl-1">
              <span className="text-slate-400 select-none mt-[1px]">•</span>
              <span className="flex-1">{renderInlineBold(bulletMatch[1], `bl-${idx}`)}</span>
            </div>
          );
        }
        return (
          <p key={`ln-${idx}`} className="whitespace-pre-wrap">
            {renderInlineBold(rawLine, `ln-${idx}`)}
          </p>
        );
      })}
    </div>
  );
};

const cleanDraftForEditor = (rawText: string): string => {
  let text = String(rawText || '').replace(/\r\n/g, '\n').trim();

  // Quitar bloques de código Markdown si existieran
  text = text.replace(/^```[a-zA-Z]*\n?/gm, '').replace(/```$/gm, '');

  // Quitar líneas separadoras decorativas
  const lines = text.split('\n');

  // Quitar encabezados conversacionales de apertura de la IA
  const introPattern =
    /^(claro|por supuesto|aquí tienes|aquí te presento|a continuación|con base en|según las actuaciones|basándome en|de acuerdo con|perfecto|entendido|te comparto|presento a continuación|este es (un|el) borrador)/i;
  while (lines.length > 1) {
    const first = lines[0].trim();
    if (!first || /^[-*_]{3,}$/.test(first)) {
      lines.shift();
      continue;
    }
    if (introPattern.test(first) && first.length < 260) {
      lines.shift();
      continue;
    }
    break;
  }

  // Quitar cierres conversacionales o notas finales de la IA
  const outroPattern =
    /^(nota(\s+importante)?\s*:|observaci[oó]n\s*:|aclaraci[oó]n\s*:|recordatorio\s*:|espero que|si necesit[aá]s|si dese[aá]s|¿dese[aá]s|¿quer[eé]s|avisame|estoy a tu disposici[oó]n)/i;
  while (lines.length > 1) {
    const last = lines[lines.length - 1].trim();
    if (!last || /^[-*_]{3,}$/.test(last)) {
      lines.pop();
      continue;
    }
    if (outroPattern.test(last) && last.length < 320) {
      lines.pop();
      continue;
    }
    break;
  }

  text = lines
    .map((line) => {
      let l = line;
      l = l.replace(/^\s*#{1,6}\s+/, '');
      l = l.replace(/__([^_]+)__/g, '$1');
      l = l.replace(/\*\*([^*]+)\*\*/g, '$1');
      l = l.replace(/\*\*/g, '');
      l = l.replace(/^\s*\*\s+/, '- ');
      return l;
    })
    .join('\n');

  return text.replace(/\n{3,}/g, '\n\n').trim();
};

const inferEscritoTitle = (rawText: string): string => {
  const sample = String(rawText || '').slice(0, 800);
  if (/contestaci[oó]n/i.test(sample)) return 'Borrador - Contestación de Demanda';
  if (/recurso|apelaci[oó]n|reposici[oó]n/i.test(sample)) return 'Borrador - Recurso Procesal';
  if (/impulso|urgimiento|pronto despacho/i.test(sample)) return 'Borrador - Escrito de Impulso';
  if (/ofrecimiento de prueba|apertura a prueba/i.test(sample)) return 'Borrador - Ofrecimiento de Pruebas';
  if (/alegato/i.test(sample)) return 'Borrador - Alegatos';
  return 'Borrador - Contestación / Impulso';
};

const escapeHtmlSafe = (value: string): string =>
  String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const buildPrintableLegalHtml = (
  titulo: string,
  cuerpo: string,
  caratula: string,
  nroExp: string
): string => {
  const safeTitle = escapeHtmlSafe(titulo || 'Escrito Judicial');
  const safeCaratula = escapeHtmlSafe(caratula || '');
  const safeNro = escapeHtmlSafe(nroExp || '');
  const paragraphs = String(cuerpo || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((ln) => {
      const trimmed = ln.trim();
      if (!trimmed) return '<p class="spacer">&nbsp;</p>';
      return `<p>${escapeHtmlSafe(ln)}</p>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="es" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head>
<meta charset="UTF-8" />
<title>${safeTitle}</title>
<style>
  @page { size: 216mm 330mm portrait; margin: 25mm 25mm 25mm 35mm; }
  body {
    font-family: "Times New Roman", Times, serif;
    font-size: 12pt;
    line-height: 1.5;
    color: #111827;
    margin: 0;
    padding: 0;
  }
  .meta {
    font-size: 9.5pt;
    color: #4b5563;
    border-bottom: 1px solid #d1d5db;
    padding-bottom: 6pt;
    margin-bottom: 14pt;
  }
  p {
    margin: 0 0 8pt 0;
    text-align: justify;
  }
  p.spacer {
    margin: 0 0 6pt 0;
  }
</style>
</head>
<body>
  ${
    safeCaratula || safeNro
      ? `<div class="meta"><strong>${safeTitle}</strong>${
          safeCaratula ? ` — ${safeCaratula}` : ''
        }${safeNro ? ` (Expte. N.º ${safeNro})` : ''}</div>`
      : ''
  }
  ${paragraphs}
</body>
</html>`;
};

interface AbogadoExpedienteDetailProps {
  expediente: Expediente;
  resolvedExpedienteId: string;
  uid: string;
  workspaceId: string;
  isSoftBlocked: boolean;
  draftingKey: string | null;
  togglingPlazos: Record<string, boolean>;
  onRedactarConIA: (exp: Expediente, modo: 'contestacion' | 'impulso', plazo?: PlazoProcesal) => void;
  onOpenParteModal: (exp: Expediente, plazo?: PlazoProcesal | null) => void;
  onTogglePlazoCompletado: (exp: Expediente, plazoId: string) => void;
  onAddPlazoInline: (
    exp: Expediente,
    payload: {
      titulo: string;
      fechaVencimiento: string;
      diasPlazo: number;
      tipo: TipoPlazoProcesal;
    }
  ) => Promise<boolean>;
  onDeletePlazoInline: (exp: Expediente, plazoId: string) => void;
  onUpdateFuero: (exp: Expediente, fuero: FueroExpediente) => Promise<void>;
  onEditExpediente?: (exp: Expediente) => void;
  onDeleteExpediente?: (exp: Expediente) => void;
  onCloseExpediente?: () => void;
  formatDateShort: (iso?: string | null) => string;
  calcDaysUntil: (iso?: string) => number | null;
  getDeadlineBadgeStyle: (dias: number | null, completado: boolean) => string;
  getDaysLabel: (dias: number | null, completado: boolean) => string;
  onToastSuccess: (msg: string) => void;
}

export const AbogadoExpedienteDetail: React.FC<AbogadoExpedienteDetailProps> = ({
  expediente,
  resolvedExpedienteId,
  uid,
  workspaceId,
  isSoftBlocked,
  draftingKey,
  togglingPlazos,
  onRedactarConIA,
  onOpenParteModal,
  onTogglePlazoCompletado,
  onAddPlazoInline,
  onDeletePlazoInline,
  onUpdateFuero,
  onEditExpediente,
  onDeleteExpediente,
  onCloseExpediente,
  formatDateShort,
  calcDaysUntil,
  getDeadlineBadgeStyle,
  getDaysLabel,
  onToastSuccess,
}) => {
  const effectiveExpId = String(resolvedExpedienteId || expediente.id).trim();
  const effectiveFuero = resolveFueroExpediente(expediente);

  // Estado Bóveda de Actuaciones (Firestore subcollection: expedientes/{expedienteId}/actuaciones)
  const [actuaciones, setActuaciones] = useState<ActuacionExpediente[]>([]);
  const [loadingActuaciones, setLoadingActuaciones] = useState<boolean>(true);
  const [bovedaError, setBovedaError] = useState<string | null>(null);
  const [bovedaWarning, setBovedaWarning] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState<boolean>(true);

  // Carga directa en 1 clic + seguimiento anti-bucle de análisis IA activo
  const [isUploadingActuacion, setIsUploadingActuacion] = useState<boolean>(false);
  const [activeAnalyzingIds, setActiveAnalyzingIds] = useState<Record<string, boolean>>({});
  const [extractingTextIds, setExtractingTextIds] = useState<Record<string, boolean>>({});
  const inFlightIdsRef = useRef<Set<string>>(new Set());
  const autoRecoveredHungRef = useRef<Set<string>>(new Set());
  const [confirmDeleteActId, setConfirmDeleteActId] = useState<string | null>(null);
  const [deletingActId, setDeletingActId] = useState<string | null>(null);

  // Edición manual en tarjetas ya analizadas
  const [editingActId, setEditingActId] = useState<string | null>(null);
  const [editTipoActuacion, setEditTipoActuacion] = useState<TipoActuacionExpediente>('Otro');
  const [editFechaNotificacion, setEditFechaNotificacion] = useState<string>(() => getTodayIso());
  const [editNotaResumen, setEditNotaResumen] = useState<string>('');
  const [savingEditActId, setSavingEditActId] = useState<string | null>(null);

  // Radiografía Jurídica IA expandible por actuación
  const [expandedRadiografias, setExpandedRadiografias] = useState<Record<string, boolean>>({});
  const [retryingRadId, setRetryingRadId] = useState<string | null>(null);
  const [addingRadPlazoId, setAddingRadPlazoId] = useState<string | null>(null);
  const sessionFileCacheRef = useRef<Record<string, { base64: string; mimeType: string; fileName: string }>>({});
  const sessionExtractedTextCacheRef = useRef<Record<string, string>>({});
  const sessionRawFileCacheRef = useRef<Record<string, File>>({});

  // Chat IA del Expediente (Memoria Aislada en Firestore: expedientes/{expedienteId}/chat)
  const [chatMessages, setChatMessages] = useState<ChatExpedienteMessage[]>([]);
  const [loadingChat, setLoadingChat] = useState<boolean>(true);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState<string>('');
  const [sendingChat, setSendingChat] = useState<boolean>(false);
  const [resumingCaso, setResumingCaso] = useState<boolean>(false);
  const [confirmClearChat, setConfirmClearChat] = useState<boolean>(false);
  const [clearingChat, setClearingChat] = useState<boolean>(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const prevChatCountRef = useRef<number>(0);

  // Modal Editor 'Editar y Guardar en Expediente' + Escritos guardados vinculados al expediente
  const [savedEscritos, setSavedEscritos] = useState<SavedEscritoExpediente[]>([]);
  const [showSavedEscritosPanel, setShowSavedEscritosPanel] = useState<boolean>(false);
  const [lastSavedBanner, setLastSavedBanner] = useState<{ id: string; titulo: string } | null>(null);
  const [escritoModalOpen, setEscritoModalOpen] = useState<boolean>(false);
  const [editingEscritoId, setEditingEscritoId] = useState<string | null>(null);
  const [escritoTitulo, setEscritoTitulo] = useState<string>('');
  const [escritoTexto, setEscritoTexto] = useState<string>('');
  const [savingEscrito, setSavingEscrito] = useState<boolean>(false);
  const [markingJudisoftId, setMarkingJudisoftId] = useState<string | null>(null);
  const [escritoModalError, setEscritoModalError] = useState<string | null>(null);
  const [showExportMenu, setShowExportMenu] = useState<boolean>(false);
  const [aiEditInstruction, setAiEditInstruction] = useState<string>('');
  const [isAssistingEscrito, setIsAssistingEscrito] = useState<boolean>(false);
  const [previousEscritoTexto, setPreviousEscritoTexto] = useState<string | null>(null);
  const savedEscritosSectionRef = useRef<HTMLElement>(null);

  // Cambio rápido de Fuero y secciones colapsables al pie (cerradas por defecto)
  const [savingFuero, setSavingFuero] = useState<boolean>(false);
  const [showEscritosSection, setShowEscritosSection] = useState<boolean>(false);
  const [addingPlazoOpen, setAddingPlazoOpen] = useState<boolean>(false);
  const [newPlazoTitulo, setNewPlazoTitulo] = useState<string>('');
  const [newPlazoFecha, setNewPlazoFecha] = useState<string>(() => getTodayIso());
  const [newPlazoTipo, setNewPlazoTipo] = useState<TipoPlazoProcesal>('plazo_legal');
  const [showPlazosSection, setShowPlazosSection] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Suscripción en tiempo real a expedientes/{expedienteId}/actuaciones
  useEffect(() => {
    setBovedaError(null);
    if (!effectiveExpId || isGhostOrMockId(effectiveExpId)) {
      setActuaciones([]);
      setLoadingActuaciones(false);
      return;
    }
    if (!auth?.currentUser?.uid) {
      setActuaciones([]);
      setLoadingActuaciones(false);
      return;
    }

    setLoadingActuaciones(true);
    const subColPath = `expedientes/${effectiveExpId}/actuaciones`;
    const subColRef = collection(db, 'expedientes', effectiveExpId, 'actuaciones');

    const unsub = onSnapshot(
      subColRef,
      (snapshot) => {
        const list: ActuacionExpediente[] = snapshot.docs.map((docSnap) => {
          const d = docSnap.data() as any;
          const rawTipo = String(d?.tipoActuacion || 'Otro').trim();
          const validTipo = (TIPOS_ACTUACION.includes(rawTipo as TipoActuacionExpediente)
            ? rawTipo
            : 'Otro') as TipoActuacionExpediente;

          const rawRad = d?.radiografiaIA && typeof d.radiografiaIA === 'object' ? d.radiografiaIA : null;
          const rawPuntos = rawRad
            ? Array.isArray(rawRad.puntosFuertes)
              ? rawRad.puntosFuertes
              : Array.isArray(rawRad.puntosFortaleza)
                ? rawRad.puntosFortaleza
                : []
            : [];
          const mappedPuntos = rawPuntos.map((x: unknown) => String(x || '')).filter(Boolean);

          const radiografiaIA: RadiografiaActuacionIA | null = rawRad
            ? {
                tipoActuacion: TIPOS_ACTUACION.includes(rawRad.tipoActuacion)
                  ? rawRad.tipoActuacion
                  : validTipo,
                fechaNotificacion: rawRad.fechaNotificacion
                  ? String(rawRad.fechaNotificacion).slice(0, 10)
                  : undefined,
                notaResumen: rawRad.notaResumen ? String(rawRad.notaResumen) : undefined,
                resumenEjecutivo: String(rawRad.resumenEjecutivo || ''),
                puntosFuertes: mappedPuntos,
                puntosFortaleza: mappedPuntos,
                falenciasContraparte: Array.isArray(rawRad.falenciasContraparte)
                  ? rawRad.falenciasContraparte.map((x: unknown) => String(x || '')).filter(Boolean)
                  : [],
                plazoSugerido:
                  rawRad.plazoSugerido && typeof rawRad.plazoSugerido === 'object'
                    ? {
                        aplicaPlazo: Boolean(rawRad.plazoSugerido.aplicaPlazo),
                        dias: Number(rawRad.plazoSugerido.dias ?? rawRad.plazoSugerido.diasPlazo) || 0,
                        descripcion: String(
                          rawRad.plazoSugerido.descripcion || rawRad.plazoSugerido.titulo || ''
                        ),
                        titulo: String(
                          rawRad.plazoSugerido.titulo || rawRad.plazoSugerido.descripcion || ''
                        ),
                        diasPlazo: Number(rawRad.plazoSugerido.diasPlazo ?? rawRad.plazoSugerido.dias) || 0,
                        tipoComputo:
                          rawRad.plazoSugerido.tipoComputo === 'corridos' ? 'corridos' : 'habiles',
                        fechaVencimiento: String(rawRad.plazoSugerido.fechaVencimiento || '').slice(0, 10),
                        fundamentoLegal: String(rawRad.plazoSugerido.fundamentoLegal || ''),
                      }
                    : null,
                generadaAt: String(rawRad.generadaAt || ''),
              }
            : null;

          const rawEstado = String(d?.estadoAnalisis || d?.radiografiaEstado || '').toLowerCase();
          const estadoAnalisis: ActuacionExpediente['estadoAnalisis'] =
            rawEstado === 'error'
              ? 'error'
              : rawEstado === 'completado' || rawEstado === 'completada' || radiografiaIA
                ? 'completado'
                : rawEstado === 'analizando' || rawEstado === 'pendiente'
                  ? 'analizando'
                  : 'completado';

          const errMsg = String(d?.errorAnalisis || d?.radiografiaError || '').trim();

          return {
            id: docSnap.id,
            expedienteId: String(d?.expedienteId || effectiveExpId),
            userId: String(d?.userId || ''),
            ownedByWorkspace: d?.ownedByWorkspace ? String(d.ownedByWorkspace) : '',
            tipoActuacion: validTipo,
            fechaNotificacion:
              String(d?.fechaNotificacion || '').slice(0, 10) ||
              String(d?.createdAt || '').slice(0, 10) ||
              getTodayIso(),
            nota: d?.nota ? String(d.nota) : '',
            notaResumen: d?.notaResumen
              ? String(d.notaResumen)
              : d?.nota
                ? String(d.nota)
                : radiografiaIA?.notaResumen || '',
            archivoNombre: String(d?.archivoNombre || 'Documento'),
            archivoTipo: d?.archivoTipo ? String(d.archivoTipo) : '',
            archivoSize: Number.isFinite(Number(d?.archivoSize)) ? Number(d.archivoSize) : undefined,
            archivoUrl: d?.archivoUrl ? String(d.archivoUrl) : '',
            storagePath: d?.storagePath ? String(d.storagePath) : '',
            almacenamiento:
              d?.almacenamiento === 'firebase_storage' || d?.almacenamiento === 'firestore_ref'
                ? d.almacenamiento
                : 'referencia',
            escritoId: d?.escritoId ? String(d.escritoId) : undefined,
            escritoTexto: d?.escritoTexto ? String(d.escritoTexto) : undefined,
            radiografiaIA,
            estadoAnalisis,
            errorAnalisis: errMsg || undefined,
            radiografiaEstado:
              estadoAnalisis === 'error'
                ? 'error'
                : estadoAnalisis === 'completado'
                  ? 'completada'
                  : 'pendiente',
            radiografiaError: errMsg || undefined,
            createdAt:
              typeof d?.createdAt === 'string'
                ? d.createdAt
                : d?.createdAt?.toDate
                  ? d.createdAt.toDate().toISOString()
                  : new Date().toISOString(),
            updatedAt: d?.updatedAt ? String(d.updatedAt) : undefined,
          };
        });
        setActuaciones(list);
        setLoadingActuaciones(false);
      },
      (error) => {
        logFirestoreOperationError(error, 'list', subColPath);
        setLoadingActuaciones(false);
        const code = String((error as any)?.code || '').toLowerCase();
        if (code.includes('permission')) {
          setBovedaError('Sin permisos de Firestore para leer las actuaciones de este expediente.');
        } else {
          setBovedaError('No se pudieron cargar las actuaciones desde Firestore.');
        }
      }
    );

    return () => {
      try {
        unsub();
      } catch {}
    };
  }, [effectiveExpId]);

  // Suscripción en tiempo real al Chat aislado de ESTE expediente: expedientes/{expedienteId}/chat
  useEffect(() => {
    setChatError(null);
    setConfirmClearChat(false);
    prevChatCountRef.current = 0;

    if (!effectiveExpId || isGhostOrMockId(effectiveExpId) || !auth?.currentUser?.uid) {
      setChatMessages([]);
      setLoadingChat(false);
      return;
    }

    setLoadingChat(true);
    const chatColPath = `expedientes/${effectiveExpId}/chat`;
    const chatColRef = collection(db, 'expedientes', effectiveExpId, 'chat');

    const unsub = onSnapshot(
      chatColRef,
      (snapshot) => {
        const msgs: ChatExpedienteMessage[] = snapshot.docs
          .map((docSnap) => {
            const d = docSnap.data() as any;
            const role: 'user' | 'assistant' = d?.role === 'assistant' ? 'assistant' : 'user';
            const createdAt =
              typeof d?.createdAt === 'string'
                ? d.createdAt
                : d?.createdAt?.toDate
                  ? d.createdAt.toDate().toISOString()
                  : new Date().toISOString();
            return {
              id: docSnap.id,
              expedienteId: String(d?.expedienteId || effectiveExpId),
              userId: String(d?.userId || ''),
              ownedByWorkspace: d?.ownedByWorkspace ? String(d.ownedByWorkspace) : '',
              role,
              content: String(d?.content || ''),
              createdAt,
            };
          })
          .filter((m) => m.content.trim().length > 0);

        msgs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        setChatMessages(msgs);
        setLoadingChat(false);
      },
      (error) => {
        logFirestoreOperationError(error, 'list', chatColPath);
        setLoadingChat(false);
        const code = String((error as any)?.code || '').toLowerCase();
        if (code.includes('permission')) {
          setChatError('Sin permisos de Firestore para leer el chat de este expediente.');
        } else {
          setChatError('No se pudo cargar el historial del chat de este expediente.');
        }
      }
    );

    return () => {
      try {
        unsub();
      } catch {}
    };
  }, [effectiveExpId]);

  useEffect(() => {
    if (chatMessages.length > prevChatCountRef.current && chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
    prevChatCountRef.current = chatMessages.length;
  }, [chatMessages.length]);

  // Suscripción en tiempo real a escritos guardados en Gestión de Escritos (documentos_olga) vinculados a este expediente
  useEffect(() => {
    const ownerId = String(workspaceId || auth?.currentUser?.uid || uid || '').trim();
    if (!effectiveExpId || isGhostOrMockId(effectiveExpId) || !ownerId || !auth?.currentUser?.uid) {
      setSavedEscritos([]);
      return;
    }

    const q = query(collection(db, 'documentos_olga'), where('userId', '==', ownerId));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const list: SavedEscritoExpediente[] = [];
        snapshot.forEach((docSnap) => {
          const d = docSnap.data() as any;
          if (d?.eliminado === true) return;
          if (String(d?.expedienteId || '').trim() !== effectiveExpId) return;
          const createdIso =
            typeof d?.createdAt === 'string'
              ? d.createdAt
              : d?.fechaCreacion?.toDate
                ? d.fechaCreacion.toDate().toISOString()
                : '';
          const normalizedEstado =
            String(d?.estado || '').trim().toLowerCase() === 'presentado'
              ? 'presentado'
              : 'borrador';
          const fechaPresIso =
            typeof d?.fechaPresentacion === 'string'
              ? d.fechaPresentacion
              : d?.fechaPresentacion?.toDate
                ? d.fechaPresentacion.toDate().toISOString()
                : '';
          list.push({
            id: docSnap.id,
            tipo: String(d?.tipo || 'Escrito sin título'),
            texto: String(d?.texto || ''),
            categoria: d?.categoria ? String(d.categoria) : 'Expedientes',
            caratula: d?.caratula ? String(d.caratula) : expediente.caratula,
            expedienteId: effectiveExpId,
            createdAt: createdIso,
            creator_name: d?.creator_name ? String(d.creator_name) : undefined,
            estado: normalizedEstado,
            fechaPresentacion: fechaPresIso || undefined,
          });
        });
        list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        setSavedEscritos(list);
      },
      (err) => {
        console.warn('[ChatExpediente] Error al leer escritos vinculados en documentos_olga:', err);
      }
    );

    return () => {
      try {
        unsub();
      } catch {}
    };
  }, [effectiveExpId, workspaceId, uid, expediente.caratula]);

  const sortedActuaciones = useMemo(() => {
    const copy = [...actuaciones];
    copy.sort((a, b) => {
      const dateA = `${a.fechaNotificacion || '0000-00-00'}|${a.createdAt || ''}`;
      const dateB = `${b.fechaNotificacion || '0000-00-00'}|${b.createdAt || ''}`;
      return sortAsc ? dateA.localeCompare(dateB) : dateB.localeCompare(dateA);
    });
    return copy;
  }, [actuaciones, sortAsc]);

  const voiceExpedienteContextSummary = useMemo(() => {
    const headerLines = [
      `Carátula: ${expediente.caratula || 'Sin carátula'}`,
      expediente.nroExpediente
        ? `Expediente N.º: ${expediente.nroExpediente}${expediente.anio ? `/${expediente.anio}` : ''}`
        : '',
      `Fuero: ${effectiveFuero}`,
      expediente.juzgado ? `Juzgado: ${expediente.juzgado}` : '',
      expediente.tipoJuicio ? `Tipo de juicio: ${expediente.tipoJuicio}` : '',
      expediente.rolParte ? `Rol de nuestra parte: ${expediente.rolParte}` : '',
      expediente.estado ? `Estado: ${expediente.estado}` : '',
    ].filter(Boolean);

    const actuacionesLines = sortedActuaciones.slice(-8).map((a, idx) => {
      const resumen = a.radiografiaIA?.resumenEjecutivo || a.notaResumen || a.nota || '';
      return `${idx + 1}. [${a.tipoActuacion}] (${a.fechaNotificacion || 'Sin fecha'}) ${a.archivoNombre}${resumen ? `: ${resumen.slice(0, 350)}` : ''}`;
    });

    return [
      headerLines.join('\n'),
      actuacionesLines.length > 0 ? `Actuaciones en Bóveda:\n${actuacionesLines.join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  }, [expediente, effectiveFuero, sortedActuaciones]);

  // Plazos pendientes del cronograma principal
  const pendingPlazos = useMemo(
    () =>
      (Array.isArray(expediente.plazos) ? expediente.plazos : [])
        .filter((p) => !p.completado)
        .sort(
          (a, b) =>
            (calcDaysUntil(a.fechaVencimiento) ?? 9999) -
            (calcDaysUntil(b.fechaVencimiento) ?? 9999)
        ),
    [expediente.plazos, calcDaysUntil]
  );

  // Radar de Plazos Procesales conectado al Cronograma + Radiografías IA de la Bóveda
  const radarItems = useMemo<RadarPlazoItem[]>(() => {
    const list: RadarPlazoItem[] = [];
    const existingSignatures = new Set<string>();

    (Array.isArray(expediente.plazos) ? expediente.plazos : []).forEach((p) => {
      existingSignatures.add(
        `${String(p.titulo || '').trim().toLowerCase()}|${String(p.fechaVencimiento || '').slice(0, 10)}`
      );
      if (p.completado) return;
      const diasRest = calcDaysUntil(p.fechaVencimiento);
      list.push({
        id: p.id,
        titulo: p.titulo,
        fechaVencimiento: p.fechaVencimiento,
        diasPlazo: p.diasPlazo,
        diasRestantes: diasRest,
        semaforo: getSemaforoForDays(diasRest),
        source: 'cronograma',
        plazoObj: p,
      });
    });

    actuaciones.forEach((act) => {
      const sug = act.radiografiaIA?.plazoSugerido;
      if (!sug || !sug.aplicaPlazo || !sug.fechaVencimiento) return;
      const sig = `${String(sug.titulo || '').trim().toLowerCase()}|${sug.fechaVencimiento.slice(0, 10)}`;
      if (existingSignatures.has(sig)) return;
      existingSignatures.add(sig);

      const diasRest = calcDaysUntil(sug.fechaVencimiento);
      const syntheticId = `rad-${act.id}`;
      list.push({
        id: syntheticId,
        titulo: sug.titulo,
        fechaVencimiento: sug.fechaVencimiento,
        diasPlazo: sug.diasPlazo,
        diasRestantes: diasRest,
        semaforo: getSemaforoForDays(diasRest),
        source: 'boveda_ia',
        fundamento: sug.fundamentoLegal,
        plazoObj: {
          id: syntheticId,
          titulo: sug.titulo,
          fechaVencimiento: sug.fechaVencimiento,
          diasPlazo: sug.diasPlazo,
          completado: false,
          completadoEn: null,
          tipo: 'plazo_legal',
        },
      });
    });

    list.sort((a, b) => (a.diasRestantes ?? 9999) - (b.diasRestantes ?? 9999));
    return list;
  }, [expediente.plazos, actuaciones, calcDaysUntil]);

  const radarCounts = useMemo(() => {
    let rojo = 0;
    let ambar = 0;
    let verde = 0;
    radarItems.forEach((item) => {
      if (item.semaforo === 'rojo') rojo += 1;
      else if (item.semaforo === 'ambar') ambar += 1;
      else verde += 1;
    });
    return { rojo, ambar, verde };
  }, [radarItems]);

  const topRadarItem = radarItems[0] || null;
  const radarSemaforo: SemaforoLevel =
    radarCounts.rojo > 0 ? 'rojo' : radarCounts.ambar > 0 ? 'ambar' : 'verde';

  const nextPlazo = pendingPlazos[0] || topRadarItem?.plazoObj || null;

  // Recuperación automática de actuaciones que hayan quedado colgadas en sesiones previas
  useEffect(() => {
    if (!effectiveExpId || isGhostOrMockId(effectiveExpId) || !actuaciones.length) return;
    actuaciones.forEach((act) => {
      const isHungState =
        (act.estadoAnalisis === 'analizando' ||
          act.estadoAnalisis === 'pendiente' ||
          act.radiografiaEstado === 'pendiente') &&
        !act.radiografiaIA;

      if (
        isHungState &&
        !inFlightIdsRef.current.has(act.id) &&
        !autoRecoveredHungRef.current.has(act.id)
      ) {
        autoRecoveredHungRef.current.add(act.id);
        const recoveredMsg =
          'El análisis IA anterior quedó interrumpido o superó el tiempo límite (45s). Puedes reintentar.';
        void updateDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', act.id), {
          estadoAnalisis: 'error',
          radiografiaEstado: 'error',
          errorAnalisis: recoveredMsg,
          radiografiaError: recoveredMsg,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
    });
  }, [actuaciones, effectiveExpId]);

  const triggerDirectUpload = () => {
    if (isSoftBlocked || isUploadingActuacion) return;
    setBovedaError(null);
    setBovedaWarning(null);
    fileInputRef.current?.click();
  };

  // Abrir PDF / Imagen en nueva pestaña (Blob URL para base64, window.open directo para Storage URL)
  const handleVerActuacion = (act: ActuacionExpediente) => {
    setBovedaError(null);
    setBovedaWarning(null);
    const url = String(act.archivoUrl || '').trim();
    if (!url) {
      if (act.escritoId) {
        const linked = savedEscritos.find((s) => s.id === act.escritoId);
        if (linked) {
          handleOpenSavedEscrito(linked);
          return;
        }
      }
      const inlineText = act.escritoTexto || act.radiografiaIA?.resumenEjecutivo || '';
      if (act.tipoActuacion === 'ESCRITO PROPIO' && inlineText.trim()) {
        const html = buildPrintableLegalHtml(
          act.archivoNombre || 'Escrito Propio',
          inlineText,
          expediente.caratula || '',
          expediente.nroExpediente
            ? `${expediente.nroExpediente}${expediente.anio ? `/${expediente.anio}` : ''}`
            : ''
        );
        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        const blobUrl = URL.createObjectURL(blob);
        window.open(blobUrl, '_blank', 'noopener,noreferrer');
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        return;
      }
      setBovedaWarning(
        `La actuación "${act.archivoNombre}" está registrada como referencia documental sin archivo binario adjunto.`
      );
      return;
    }

    if (url.startsWith('data:')) {
      try {
        const commaIdx = url.indexOf(',');
        const header = commaIdx >= 0 ? url.slice(0, commaIdx) : '';
        const base64Data = commaIdx >= 0 ? url.slice(commaIdx + 1) : '';
        const mimeMatch = header.match(/data:([^;]+);/i);
        const mime = mimeMatch ? mimeMatch[1] : act.archivoTipo || 'application/pdf';
        const binaryStr = window.atob(base64Data);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
          bytes[i] = binaryStr.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: mime });
        const blobUrl = URL.createObjectURL(blob);
        window.open(blobUrl, '_blank', 'noopener,noreferrer');
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        return;
      } catch (err) {
        console.warn('[BovedaActuaciones] Error abriendo Blob en nueva pestaña:', err);
        setBovedaError('No se pudo abrir el archivo en una nueva pestaña.');
        return;
      }
    }

    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const runRadiografiaForActuacion = async (params: {
    actId: string;
    fileBase64?: string;
    fileUrl?: string;
    extractedText?: string;
    mimeType: string;
    fileName: string;
    tipoActuacionHint?: TipoActuacionExpediente;
    fechaNotificacionHint?: string;
    notaHint?: string;
    activeUid: string;
  }) => {
    const { actId, fileBase64, fileUrl, extractedText, mimeType, fileName, activeUid } = params;
    const docRef = doc(db, 'expedientes', effectiveExpId, 'actuaciones', actId);
    const MAX_ANALYSIS_MS = 45000;

    inFlightIdsRef.current.add(actId);
    setActiveAnalyzingIds((prev) => ({ ...prev, [actId]: true }));

    let safetyTimer: ReturnType<typeof setTimeout> | null = null;

    try {
      const geminiCall = generarRadiografiaActuacionIA({
        fileBase64,
        fileUrl,
        extractedText,
        mimeType,
        fileName,
        fuero: effectiveFuero,
        tipoActuacion: params.tipoActuacionHint,
        fechaNotificacion: params.fechaNotificacionHint,
        rolParte: expediente.rolParte,
        caratula: expediente.caratula,
        nota: params.notaHint,
        timeoutMs: MAX_ANALYSIS_MS,
      });

      const hardTimeout = new Promise<never>((_, reject) => {
        safetyTimer = setTimeout(() => {
          reject(new Error('Tiempo de espera agotado (45s). Gemini no respondió dentro del límite permitido.'));
        }, MAX_ANALYSIS_MS);
      });

      const rad = await Promise.race([geminiCall, hardTimeout]);

      const detectedTipo = TIPOS_ACTUACION.includes(rad.tipoActuacion)
        ? rad.tipoActuacion
        : 'Otro';
      const detectedFecha = /^\d{4}-\d{2}-\d{2}$/.test(String(rad.fechaNotificacion || ''))
        ? String(rad.fechaNotificacion).slice(0, 10)
        : getTodayIso();
      const detectedNotaResumen = String(rad.notaResumen || '').trim() || `${detectedTipo} analizada`;

      const radiografiaPayload: RadiografiaActuacionIA = {
        tipoActuacion: detectedTipo,
        fechaNotificacion: detectedFecha,
        notaResumen: detectedNotaResumen,
        resumenEjecutivo: rad.resumenEjecutivo,
        puntosFuertes: rad.puntosFuertes || rad.puntosFortaleza || [],
        puntosFortaleza: rad.puntosFuertes || rad.puntosFortaleza || [],
        falenciasContraparte: rad.falenciasContraparte || [],
        plazoSugerido: rad.plazoSugerido
          ? {
              aplicaPlazo: rad.plazoSugerido.aplicaPlazo,
              dias: rad.plazoSugerido.dias ?? rad.plazoSugerido.diasPlazo,
              descripcion: rad.plazoSugerido.descripcion ?? rad.plazoSugerido.titulo,
              titulo: rad.plazoSugerido.titulo || rad.plazoSugerido.descripcion,
              diasPlazo: rad.plazoSugerido.diasPlazo ?? rad.plazoSugerido.dias,
              tipoComputo: rad.plazoSugerido.tipoComputo,
              fechaVencimiento: rad.plazoSugerido.fechaVencimiento,
              fundamentoLegal: rad.plazoSugerido.fundamentoLegal,
            }
          : null,
        generadaAt: rad.generadaAt || new Date().toISOString(),
      };

      await updateDoc(docRef, {
        tipoActuacion: detectedTipo,
        fechaNotificacion: detectedFecha,
        notaResumen: detectedNotaResumen,
        nota: detectedNotaResumen,
        radiografiaIA: radiografiaPayload,
        estadoAnalisis: 'completado',
        radiografiaEstado: 'completada',
        errorAnalisis: '',
        radiografiaError: '',
        updatedAt: new Date().toISOString(),
      });

      void incrementarUsoIA(activeUid);
      setExpandedRadiografias((prev) => ({ ...prev, [actId]: true }));
      onToastSuccess(
        radiografiaPayload.plazoSugerido?.aplicaPlazo
          ? `${detectedTipo} analizada: plazo de ${radiografiaPayload.plazoSugerido.diasPlazo} días conectado al Radar.`
          : `${detectedTipo} analizada y completada automáticamente con Gemini IA.`
      );

      // Aviso automático proactivo en el Chat IA del expediente
      if (!isGhostOrMockId(effectiveExpId) && activeUid) {
        try {
          const sug = radiografiaPayload.plazoSugerido;
          const plazoLinea =
            sug && sug.aplicaPlazo && sug.fechaVencimiento
              ? `**Plazo procesal (${effectiveFuero}):** ${sug.diasPlazo ?? sug.dias ?? 0} días ${sug.tipoComputo === 'corridos' ? 'corridos' : 'hábiles'} — ${sug.descripcion || sug.titulo}. Vence el **${formatDateShort(sug.fechaVencimiento)}**${sug.fundamentoLegal ? ` (${sug.fundamentoLegal})` : ''}.`
              : `**Plazo procesal (${effectiveFuero}):** Sin plazo perentorio automático detectado en esta actuación.`;

          const falenciasList = (radiografiaPayload.falenciasContraparte || []).filter(Boolean).slice(0, 3);
          const falenciasBloque =
            falenciasList.length > 0
              ? `**Principales falencias encontradas:**\n${falenciasList.map((f) => `- ${f}`).join('\n')}`
              : '**Principales falencias encontradas:** Sin falencias procesales relevantes detectadas en este documento.';

          const proximoPaso =
            sug && sug.aplicaPlazo && sug.fechaVencimiento
              ? `Agendar el plazo en el Cronograma y preparar ${
                  detectedTipo === 'Demanda'
                    ? 'la contestación o excepciones pertinentes'
                    : detectedTipo === 'Sentencia'
                      ? 'el análisis de aclaratoria o recurso de apelación'
                      : detectedTipo === 'Providencia'
                        ? 'el escrito de cumplimiento, impulso o reposición pertinente'
                        : 'el escrito procesal correspondiente'
                } antes del ${formatDateShort(sug.fechaVencimiento)}. Si querés, pedime "Redactar borrador de escrito".`
              : `Revisar la síntesis en la Bóveda${
                  falenciasList.length > 0 ? ' para capitalizar las falencias detectadas' : ''
                } y definir si corresponde impulsar el trámite o cargar nuevas constancias.`;

          const autoChatContent = [
            `**Actuación incorporada a la Bóveda:** ${detectedTipo} (${fileName}) · Notificación: ${formatDateShort(detectedFecha)}`,
            detectedNotaResumen ? `**Síntesis:** ${detectedNotaResumen}` : '',
            plazoLinea,
            falenciasBloque,
            `**Próximo paso recomendado:** ${proximoPaso}`,
          ]
            .filter(Boolean)
            .join('\n\n');

          const autoMsgId = `msg-auto-${actId}-${Date.now()}`;
          const autoMsgPayload: ChatExpedienteMessage = {
            id: autoMsgId,
            expedienteId: effectiveExpId,
            userId: activeUid,
            ownedByWorkspace: String(workspaceId || expediente.ownedByWorkspace || activeUid),
            role: 'assistant',
            content: autoChatContent,
            createdAt: new Date().toISOString(),
          };

          await setDoc(doc(db, 'expedientes', effectiveExpId, 'chat', autoMsgId), {
            ...autoMsgPayload,
            createdAtServer: serverTimestamp(),
          });
        } catch (autoChatErr) {
          logFirestoreOperationError(autoChatErr, 'create', `expedientes/${effectiveExpId}/chat`);
        }
      }
    } catch (radErr: any) {
      const errMsg =
        typeof radErr?.message === 'string' && radErr.message.trim()
          ? radErr.message.trim()
          : 'Error desconocido al analizar el documento con Gemini.';
      console.warn('[BovedaActuaciones] Error en análisis IA:', radErr);
      try {
        await updateDoc(docRef, {
          estadoAnalisis: 'error',
          radiografiaEstado: 'error',
          errorAnalisis: errMsg,
          radiografiaError: errMsg,
          updatedAt: new Date().toISOString(),
        });
      } catch (fsErr) {
        logFirestoreOperationError(fsErr, 'update', `expedientes/${effectiveExpId}/actuaciones/${actId}`);
      }
    } finally {
      if (safetyTimer) {
        clearTimeout(safetyTimer);
      }
      inFlightIdsRef.current.delete(actId);
      setActiveAnalyzingIds((prev) => {
        const next = { ...prev };
        delete next[actId];
        return next;
      });
    }
  };

  const handleRetryRadiografia = async (act: ActuacionExpediente) => {
    if (isSoftBlocked || retryingRadId || activeAnalyzingIds[act.id] || extractingTextIds[act.id]) return;
    const activeUid = String(auth?.currentUser?.uid || uid || '').trim();
    if (!activeUid) {
      setBovedaError('Sesión no activa. Inicia sesión nuevamente para reintentar el análisis.');
      return;
    }

    const isPdf =
      String(act.archivoTipo || '').toLowerCase() === 'application/pdf' ||
      String(act.archivoNombre || '').toLowerCase().endsWith('.pdf');
    const actSize = Number(act.archivoSize || 0);
    const isExtensivePdfRetry =
      isPdf && actSize > MAX_DIRECT_ANALYSIS_BYTES && actSize <= MAX_EXTENSIVE_PDF_BYTES;
    const exceedsSupported = isPdf
      ? actSize > MAX_EXTENSIVE_PDF_BYTES
      : actSize > MAX_DIRECT_ANALYSIS_BYTES;

    if (exceedsSupported) {
      const errLimitMsg = isPdf ? MAX_EXTENSIVE_PDF_MSG : MAX_DIRECT_ANALYSIS_MSG;
      try {
        await updateDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', act.id), {
          estadoAnalisis: 'error',
          radiografiaEstado: 'error',
          errorAnalisis: errLimitMsg,
          radiografiaError: errLimitMsg,
          updatedAt: new Date().toISOString(),
        });
      } catch {}
      return;
    }

    if (isExtensivePdfRetry) {
      let cachedText = sessionExtractedTextCacheRef.current[act.id] || '';
      const rawFile = sessionRawFileCacheRef.current[act.id];
      const remoteUrl = act.archivoUrl?.startsWith('https://') ? act.archivoUrl : '';

      if (!cachedText && !rawFile && !remoteUrl) {
        setBovedaWarning(
          'Este PDF extenso no tiene archivo en Storage ni copia en sesión. Subilo nuevamente para extraer su texto.'
        );
        return;
      }

      setRetryingRadId(act.id);
      inFlightIdsRef.current.add(act.id);
      setActiveAnalyzingIds((prev) => ({ ...prev, [act.id]: true }));
      try {
        await updateDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', act.id), {
          estadoAnalisis: 'analizando',
          radiografiaEstado: 'pendiente',
          errorAnalisis: '',
          radiografiaError: '',
          updatedAt: new Date().toISOString(),
        });

        if (!cachedText) {
          setExtractingTextIds((prev) => ({ ...prev, [act.id]: true }));
          let extractionSource: File | ArrayBuffer;
          if (rawFile) {
            extractionSource = rawFile;
          } else {
            const dlResp = await fetch(remoteUrl);
            if (!dlResp.ok) {
              throw new Error(`No se pudo descargar el PDF desde Storage (HTTP ${dlResp.status}).`);
            }
            extractionSource = await dlResp.arrayBuffer();
          }

          const { text, rawCharCount } = await extractPdfTextClient(extractionSource);
          setExtractingTextIds((prev) => {
            const next = { ...prev };
            delete next[act.id];
            return next;
          });

          if (rawCharCount < MIN_SELECTABLE_TEXT_CHARS) {
            await updateDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', act.id), {
              estadoAnalisis: 'error',
              radiografiaEstado: 'error',
              errorAnalisis: SCANNED_HEAVY_PDF_MSG,
              radiografiaError: SCANNED_HEAVY_PDF_MSG,
              updatedAt: new Date().toISOString(),
            });
            setBovedaWarning(SCANNED_HEAVY_PDF_MSG);
            return;
          }
          cachedText = text;
          sessionExtractedTextCacheRef.current[act.id] = cachedText;
        }

        await runRadiografiaForActuacion({
          actId: act.id,
          extractedText: cachedText,
          mimeType: 'application/pdf',
          fileName: act.archivoNombre,
          tipoActuacionHint: act.tipoActuacion !== 'Otro' ? act.tipoActuacion : undefined,
          fechaNotificacionHint: act.fechaNotificacion,
          notaHint: act.notaResumen || act.nota,
          activeUid,
        });
      } catch (err: any) {
        const errMsg = err?.message || 'No se pudo reintentar el análisis del PDF extenso.';
        try {
          await updateDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', act.id), {
            estadoAnalisis: 'error',
            radiografiaEstado: 'error',
            errorAnalisis: errMsg,
            radiografiaError: errMsg,
            updatedAt: new Date().toISOString(),
          });
        } catch {}
      } finally {
        setExtractingTextIds((prev) => {
          const next = { ...prev };
          delete next[act.id];
          return next;
        });
        inFlightIdsRef.current.delete(act.id);
        setActiveAnalyzingIds((prev) => {
          const next = { ...prev };
          delete next[act.id];
          return next;
        });
        setRetryingRadId(null);
      }
      return;
    }

    let cached = sessionFileCacheRef.current[act.id];
    if (!cached && act.archivoUrl?.startsWith('data:')) {
      const commaIdx = act.archivoUrl.indexOf(',');
      const header = commaIdx >= 0 ? act.archivoUrl.slice(0, commaIdx) : '';
      const base64 = commaIdx >= 0 ? act.archivoUrl.slice(commaIdx + 1) : '';
      const mimeMatch = header.match(/data:([^;]+);/i);
      cached = {
        base64,
        mimeType: mimeMatch ? mimeMatch[1] : act.archivoTipo || 'application/pdf',
        fileName: act.archivoNombre,
      };
    }

    const remoteUrl = !cached && act.archivoUrl?.startsWith('https://') ? act.archivoUrl : undefined;

    if (!cached && !remoteUrl) {
      setBovedaWarning(
        'Esta actuación no tiene un archivo PDF o imagen adjunto recuperable. Carga nuevamente el archivo para analizarlo.'
      );
      return;
    }

    setRetryingRadId(act.id);
    try {
      inFlightIdsRef.current.add(act.id);
      setActiveAnalyzingIds((prev) => ({ ...prev, [act.id]: true }));
      await updateDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', act.id), {
        estadoAnalisis: 'analizando',
        radiografiaEstado: 'pendiente',
        errorAnalisis: '',
        radiografiaError: '',
        updatedAt: new Date().toISOString(),
      });
      await runRadiografiaForActuacion({
        actId: act.id,
        fileBase64: cached?.base64,
        fileUrl: remoteUrl,
        mimeType: cached?.mimeType || act.archivoTipo || 'application/pdf',
        fileName: cached?.fileName || act.archivoNombre,
        tipoActuacionHint: act.tipoActuacion !== 'Otro' ? act.tipoActuacion : undefined,
        fechaNotificacionHint: act.fechaNotificacion,
        notaHint: act.notaResumen || act.nota,
        activeUid,
      });
    } catch (err: any) {
      const errMsg = err?.message || 'No se pudo reintentar el análisis IA.';
      try {
        await updateDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', act.id), {
          estadoAnalisis: 'error',
          radiografiaEstado: 'error',
          errorAnalisis: errMsg,
          radiografiaError: errMsg,
          updatedAt: new Date().toISOString(),
        });
      } catch {}
    } finally {
      inFlightIdsRef.current.delete(act.id);
      setActiveAnalyzingIds((prev) => {
        const next = { ...prev };
        delete next[act.id];
        return next;
      });
      setRetryingRadId(null);
    }
  };

  // Carga directa en 1 clic: apenas selecciona el archivo, guarda en Firestore y dispara Gemini
  const handleDirectFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileToProcess = e.target.files?.[0] || null;
    e.target.value = '';
    if (!fileToProcess || isSoftBlocked || isUploadingActuacion) return;

    setBovedaError(null);
    setBovedaWarning(null);

    if (isGhostOrMockId(effectiveExpId)) {
      setBovedaError('Guarda primero el expediente en Firestore antes de cargar actuaciones.');
      return;
    }
    const activeUid = String(auth?.currentUser?.uid || uid || '').trim();
    if (!activeUid) {
      setBovedaError('Sesión no activa. Inicia sesión nuevamente para subir actuaciones.');
      return;
    }

    const mimeForIA =
      fileToProcess.type ||
      (fileToProcess.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
    const isPdf =
      mimeForIA.toLowerCase() === 'application/pdf' ||
      fileToProcess.name.toLowerCase().endsWith('.pdf');
    const isDirectWithinLimit = fileToProcess.size <= MAX_DIRECT_ANALYSIS_BYTES;
    const isExtensivePdf =
      isPdf &&
      fileToProcess.size > MAX_DIRECT_ANALYSIS_BYTES &&
      fileToProcess.size <= MAX_EXTENSIVE_PDF_BYTES;
    const exceedsMaxSupported = isPdf
      ? fileToProcess.size > MAX_EXTENSIVE_PDF_BYTES
      : fileToProcess.size > MAX_DIRECT_ANALYSIS_BYTES;
    const oversizeMsg = isPdf ? MAX_EXTENSIVE_PDF_MSG : MAX_DIRECT_ANALYSIS_MSG;

    setIsUploadingActuacion(true);
    const actId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const safeName = sanitizeFileName(fileToProcess.name);
    const pathStorage = `expedientes/${effectiveExpId}/actuaciones/${actId}_${safeName}`;
    const docPath = `expedientes/${effectiveExpId}/actuaciones/${actId}`;
    const todayIso = getTodayIso();

    try {
      let inlineFallbackUrl = '';
      let base64ForIA = '';

      if (isDirectWithinLimit) {
        const dataUrlFull = await readFileAsDataUrl(fileToProcess);
        base64ForIA = dataUrlFull.includes(',') ? dataUrlFull.split(',')[1] : dataUrlFull;
        sessionFileCacheRef.current[actId] = {
          base64: base64ForIA,
          mimeType: mimeForIA,
          fileName: fileToProcess.name,
        };
        if (fileToProcess.size <= 450 * 1024) {
          inlineFallbackUrl = dataUrlFull;
        }
        // Marcar en vuelo ANTES de escribir en Firestore para evitar falsos bloqueos
        inFlightIdsRef.current.add(actId);
        setActiveAnalyzingIds((prev) => ({ ...prev, [actId]: true }));
      } else if (isExtensivePdf) {
        sessionRawFileCacheRef.current[actId] = fileToProcess;
        inFlightIdsRef.current.add(actId);
        setActiveAnalyzingIds((prev) => ({ ...prev, [actId]: true }));
        setExtractingTextIds((prev) => ({ ...prev, [actId]: true }));
      }

      const initialAlmacenamiento: ActuacionExpediente['almacenamiento'] = inlineFallbackUrl
        ? 'firestore_ref'
        : 'referencia';

      const nowIso = new Date().toISOString();
      const payload: ActuacionExpediente = {
        id: actId,
        expedienteId: effectiveExpId,
        userId: activeUid,
        ownedByWorkspace: String(workspaceId || expediente.ownedByWorkspace || activeUid),
        tipoActuacion: 'Otro',
        fechaNotificacion: todayIso,
        nota: '',
        notaResumen: '',
        archivoNombre: fileToProcess.name,
        archivoTipo: mimeForIA,
        archivoSize: fileToProcess.size,
        archivoUrl: inlineFallbackUrl,
        storagePath: '',
        almacenamiento: initialAlmacenamiento,
        radiografiaIA: null,
        estadoAnalisis: exceedsMaxSupported ? 'error' : 'analizando',
        radiografiaEstado: exceedsMaxSupported ? 'error' : 'pendiente',
        errorAnalisis: exceedsMaxSupported ? oversizeMsg : '',
        radiografiaError: exceedsMaxSupported ? oversizeMsg : '',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await setDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', actId), {
        ...payload,
        createdAtServer: serverTimestamp(),
      });

      // Subida a Storage en paralelo sin colgar la extracción ni el análisis IA
      const storageTimeoutMs = isExtensivePdf ? 25000 : 12000;
      const uploadStorageAsync = async () => {
        let storageTimer: ReturnType<typeof setTimeout> | null = null;
        try {
          const fileRef = storageRef(storage, pathStorage);
          const uploadPromise = (async () => {
            await uploadBytes(fileRef, fileToProcess, { contentType: mimeForIA });
            return await getDownloadURL(fileRef);
          })();
          const timeoutPromise = new Promise<never>((_, reject) => {
            storageTimer = setTimeout(
              () => reject(new Error(`Storage timeout (${Math.round(storageTimeoutMs / 1000)}s)`)),
              storageTimeoutMs
            );
          });
          const downloadUrl = await Promise.race([uploadPromise, timeoutPromise]);
          await updateDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', actId), {
            archivoUrl: downloadUrl,
            storagePath: pathStorage,
            almacenamiento: 'firebase_storage',
            updatedAt: new Date().toISOString(),
          });
        } catch (storageErr) {
          console.warn('[BovedaActuaciones] Storage no disponible/lento, se mantiene referencia local:', storageErr);
        } finally {
          if (storageTimer) clearTimeout(storageTimer);
        }
      };

      void uploadStorageAsync();

      if (exceedsMaxSupported) {
        setBovedaWarning(oversizeMsg);
        return;
      }

      if (isExtensivePdf) {
        onToastSuccess(`"${fileToProcess.name}" guardado. Extrayendo texto de carpeta extensa...`);

        void (async () => {
          try {
            const { text, rawCharCount } = await extractPdfTextClient(fileToProcess);

            setExtractingTextIds((prev) => {
              const next = { ...prev };
              delete next[actId];
              return next;
            });

            if (rawCharCount < MIN_SELECTABLE_TEXT_CHARS) {
              inFlightIdsRef.current.delete(actId);
              setActiveAnalyzingIds((prev) => {
                const next = { ...prev };
                delete next[actId];
                return next;
              });
              await updateDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', actId), {
                estadoAnalisis: 'error',
                radiografiaEstado: 'error',
                errorAnalisis: SCANNED_HEAVY_PDF_MSG,
                radiografiaError: SCANNED_HEAVY_PDF_MSG,
                updatedAt: new Date().toISOString(),
              });
              setBovedaWarning(SCANNED_HEAVY_PDF_MSG);
              return;
            }

            sessionExtractedTextCacheRef.current[actId] = text;
            await runRadiografiaForActuacion({
              actId,
              extractedText: text,
              mimeType: mimeForIA,
              fileName: fileToProcess.name,
              activeUid,
            });
          } catch (extractErr: any) {
            const extractMsg =
              typeof extractErr?.message === 'string' && extractErr.message.trim()
                ? extractErr.message.trim()
                : 'No se pudo leer o extraer el texto del PDF extenso en el navegador.';
            setExtractingTextIds((prev) => {
              const next = { ...prev };
              delete next[actId];
              return next;
            });
            inFlightIdsRef.current.delete(actId);
            setActiveAnalyzingIds((prev) => {
              const next = { ...prev };
              delete next[actId];
              return next;
            });
            try {
              await updateDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', actId), {
                estadoAnalisis: 'error',
                radiografiaEstado: 'error',
                errorAnalisis: extractMsg,
                radiografiaError: extractMsg,
                updatedAt: new Date().toISOString(),
              });
            } catch (fsErr) {
              logFirestoreOperationError(fsErr, 'update', docPath);
            }
          }
        })();
        return;
      }

      onToastSuccess(`"${fileToProcess.name}" guardado. Analizando con Gemini IA...`);

      // Dispara el análisis IA multimodal directo (imágenes y PDFs hasta 2.5 MB)
      void runRadiografiaForActuacion({
        actId,
        fileBase64: base64ForIA,
        mimeType: mimeForIA,
        fileName: fileToProcess.name,
        activeUid,
      });
    } catch (err: any) {
      inFlightIdsRef.current.delete(actId);
      setExtractingTextIds((prev) => {
        const next = { ...prev };
        delete next[actId];
        return next;
      });
      setActiveAnalyzingIds((prev) => {
        const next = { ...prev };
        delete next[actId];
        return next;
      });
      logFirestoreOperationError(err, 'create', docPath);
      setBovedaError(err?.message || 'No se pudo guardar la actuación en Firestore.');
    } finally {
      setIsUploadingActuacion(false);
    }
  };

  // Envío de consulta en el Chat IA aislado del expediente
  const handleSendChatMessage = async (customPrompt?: string) => {
    const textToSend = (customPrompt !== undefined ? customPrompt : chatInput).trim();
    if (!textToSend || sendingChat || resumingCaso || isSoftBlocked) return;

    if (isGhostOrMockId(effectiveExpId)) {
      setChatError('Guarda primero el expediente en Firestore antes de usar el Chat IA.');
      return;
    }
    const activeUid = String(auth?.currentUser?.uid || uid || '').trim();
    if (!activeUid) {
      setChatError('Sesión no activa. Inicia sesión nuevamente para consultar el Chat IA.');
      return;
    }

    if (customPrompt === undefined) {
      setChatInput('');
    }
    setChatError(null);
    setSendingChat(true);

    const userMsgId = `msg-u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const userNowIso = new Date().toISOString();
    const userMsgPayload: ChatExpedienteMessage = {
      id: userMsgId,
      expedienteId: effectiveExpId,
      userId: activeUid,
      ownedByWorkspace: String(workspaceId || expediente.ownedByWorkspace || activeUid),
      role: 'user',
      content: textToSend,
      createdAt: userNowIso,
    };

    try {
      await setDoc(doc(db, 'expedientes', effectiveExpId, 'chat', userMsgId), {
        ...userMsgPayload,
        createdAtServer: serverTimestamp(),
      });
    } catch (fsUserErr: any) {
      logFirestoreOperationError(fsUserErr, 'create', `expedientes/${effectiveExpId}/chat`);
      setChatError(fsUserErr?.message || 'No se pudo guardar el mensaje en el historial del expediente.');
      setSendingChat(false);
      return;
    }

    try {
      const last10History = chatMessages.slice(-10).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const actuacionesContext = sortedActuaciones.map((a) => ({
        tipoActuacion: a.tipoActuacion,
        fechaNotificacion: a.fechaNotificacion,
        archivoNombre: a.archivoNombre,
        notaResumen: a.notaResumen || a.nota || '',
        resumenEjecutivo: a.radiografiaIA?.resumenEjecutivo || '',
        puntosFuertes: a.radiografiaIA?.puntosFuertes || a.radiografiaIA?.puntosFortaleza || [],
        falenciasContraparte: a.radiografiaIA?.falenciasContraparte || [],
        plazoSugerido: a.radiografiaIA?.plazoSugerido
          ? {
              aplicaPlazo: a.radiografiaIA.plazoSugerido.aplicaPlazo,
              dias: a.radiografiaIA.plazoSugerido.dias ?? a.radiografiaIA.plazoSugerido.diasPlazo,
              descripcion:
                a.radiografiaIA.plazoSugerido.descripcion || a.radiografiaIA.plazoSugerido.titulo,
              fechaVencimiento: a.radiografiaIA.plazoSugerido.fechaVencimiento,
              fundamentoLegal: a.radiografiaIA.plazoSugerido.fundamentoLegal,
            }
          : null,
      }));

      const aiReply = await consultarChatExpedienteIA({
        expediente: {
          id: effectiveExpId,
          caratula: expediente.caratula,
          nroExpediente: expediente.nroExpediente,
          anio: expediente.anio,
          fuero: effectiveFuero,
          juzgado: expediente.juzgado,
          tipoJuicio: expediente.tipoJuicio,
          rolParte: expediente.rolParte,
          estado: expediente.estado,
        },
        actuaciones: actuacionesContext,
        historialChat: last10History,
        pregunta: textToSend,
        timeoutMs: 45000,
      });

      const aiMsgId = `msg-a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const aiNowIso = new Date().toISOString();
      const aiMsgPayload: ChatExpedienteMessage = {
        id: aiMsgId,
        expedienteId: effectiveExpId,
        userId: activeUid,
        ownedByWorkspace: String(workspaceId || expediente.ownedByWorkspace || activeUid),
        role: 'assistant',
        content: aiReply,
        createdAt: aiNowIso,
      };

      try {
        await setDoc(doc(db, 'expedientes', effectiveExpId, 'chat', aiMsgId), {
          ...aiMsgPayload,
          createdAtServer: serverTimestamp(),
        });
      } catch (fsAiErr: any) {
        logFirestoreOperationError(fsAiErr, 'create', `expedientes/${effectiveExpId}/chat`);
        setChatError(fsAiErr?.message || 'No se pudo guardar la respuesta del asistente en el historial.');
        return;
      }

      void incrementarUsoIA(activeUid);
    } catch (err: any) {
      console.warn('[ChatExpedienteIA] Error al consultar asistente jurídico:', err?.message || err);
      setChatError(err?.message || 'No se pudo obtener respuesta del Chat IA del expediente.');
    } finally {
      setSendingChat(false);
    }
  };

  // Retomar caso de forma proactiva: la IA resume dónde quedamos, pregunta el estado actual y lista documentos necesarios
  const handleRetomarCaso = async () => {
    if (resumingCaso || sendingChat || clearingChat || isSoftBlocked) return;

    if (isGhostOrMockId(effectiveExpId)) {
      setChatError('Guarda primero el expediente en Firestore antes de usar el Chat IA.');
      return;
    }
    const activeUid = String(auth?.currentUser?.uid || uid || '').trim();
    if (!activeUid) {
      setChatError('Sesión no activa. Inicia sesión nuevamente para retomar el caso con la IA.');
      return;
    }

    setChatError(null);
    setResumingCaso(true);

    try {
      const last10History = chatMessages.slice(-10).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const actuacionesContext = sortedActuaciones.map((a) => ({
        tipoActuacion: a.tipoActuacion,
        fechaNotificacion: a.fechaNotificacion,
        archivoNombre: a.archivoNombre,
        notaResumen: a.notaResumen || a.nota || '',
        resumenEjecutivo: a.radiografiaIA?.resumenEjecutivo || '',
        puntosFuertes: a.radiografiaIA?.puntosFuertes || a.radiografiaIA?.puntosFortaleza || [],
        falenciasContraparte: a.radiografiaIA?.falenciasContraparte || [],
        plazoSugerido: a.radiografiaIA?.plazoSugerido
          ? {
              aplicaPlazo: a.radiografiaIA.plazoSugerido.aplicaPlazo,
              dias: a.radiografiaIA.plazoSugerido.dias ?? a.radiografiaIA.plazoSugerido.diasPlazo,
              descripcion:
                a.radiografiaIA.plazoSugerido.descripcion || a.radiografiaIA.plazoSugerido.titulo,
              fechaVencimiento: a.radiografiaIA.plazoSugerido.fechaVencimiento,
              fundamentoLegal: a.radiografiaIA.plazoSugerido.fundamentoLegal,
            }
          : null,
      }));

      const resumePrompt = [
        'Toma la iniciativa como O.L.G.A. LITIGANTE IA para que el abogado retome este expediente de inmediato.',
        'Responde de forma breve, directa y estructurada EXCLUSIVAMENTE en estos 3 puntos concretos:',
        '1. **(a) Resumen exacto de dónde quedamos:** síntesis precisa del estado actual del caso según la carátula, todas las radiografías cargadas en la Bóveda y los últimos mensajes del chat (si la Bóveda está vacía, indícalo expresamente).',
        '2. **(b) Pregunta directa sobre el estado actual del trámite:** formula 1 o 2 preguntas concretas y directas al abogado para confirmar la situación procesal actual (ej. si ya se notificó, si venció el traslado, si se contestó o si subió a Cámara).',
        '3. **(c) Documentos necesarios para el próximo escrito:** lista exacta y concreta de los documentos o actuaciones (PDF o imagen) que necesitás que el abogado suba a la Bóveda para redactar el próximo escrito según el CPC/CPP del Paraguay.',
      ].join('\n');

      const aiReply = await consultarChatExpedienteIA({
        expediente: {
          id: effectiveExpId,
          caratula: expediente.caratula,
          nroExpediente: expediente.nroExpediente,
          anio: expediente.anio,
          fuero: effectiveFuero,
          juzgado: expediente.juzgado,
          tipoJuicio: expediente.tipoJuicio,
          rolParte: expediente.rolParte,
          estado: expediente.estado,
        },
        actuaciones: actuacionesContext,
        historialChat: last10History,
        pregunta: resumePrompt,
        timeoutMs: 45000,
      });

      const aiMsgId = `msg-resume-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const aiMsgPayload: ChatExpedienteMessage = {
        id: aiMsgId,
        expedienteId: effectiveExpId,
        userId: activeUid,
        ownedByWorkspace: String(workspaceId || expediente.ownedByWorkspace || activeUid),
        role: 'assistant',
        content: aiReply,
        createdAt: new Date().toISOString(),
      };

      try {
        await setDoc(doc(db, 'expedientes', effectiveExpId, 'chat', aiMsgId), {
          ...aiMsgPayload,
          createdAtServer: serverTimestamp(),
        });
      } catch (fsErr: any) {
        logFirestoreOperationError(fsErr, 'create', `expedientes/${effectiveExpId}/chat`);
        setChatError(fsErr?.message || 'No se pudo guardar el resumen en el historial del expediente.');
        return;
      }

      void incrementarUsoIA(activeUid);
    } catch (err: any) {
      console.warn('[ChatExpedienteIA] Error al retomar caso:', err?.message || err);
      setChatError(err?.message || 'No se pudo retomar el caso con el Chat IA del expediente.');
    } finally {
      setResumingCaso(false);
    }
  };

  // Limpiar todo el historial del Chat IA aislado de ESTE expediente en Firestore y estado local
  const handleClearChat = async () => {
    if (clearingChat || sendingChat || isSoftBlocked) return;

    if (isGhostOrMockId(effectiveExpId)) {
      setChatMessages([]);
      prevChatCountRef.current = 0;
      setConfirmClearChat(false);
      setChatError(null);
      return;
    }

    const activeUid = String(auth?.currentUser?.uid || uid || '').trim();
    if (!activeUid) {
      setChatError('Sesión no activa. Inicia sesión nuevamente para limpiar el chat.');
      setConfirmClearChat(false);
      return;
    }

    setClearingChat(true);
    setChatError(null);
    const chatColPath = `expedientes/${effectiveExpId}/chat`;

    try {
      const chatColRef = collection(db, 'expedientes', effectiveExpId, 'chat');
      const snap = await getDocs(chatColRef);

      if (!snap.empty) {
        const docs = snap.docs;
        const CHUNK_SIZE = 450;
        for (let i = 0; i < docs.length; i += CHUNK_SIZE) {
          const batch = writeBatch(db);
          const slice = docs.slice(i, i + CHUNK_SIZE);
          slice.forEach((docSnap) => {
            batch.delete(docSnap.ref);
          });
          await batch.commit();
        }
      }

      setChatMessages([]);
      prevChatCountRef.current = 0;
      setConfirmClearChat(false);
      onToastSuccess('Historial del chat eliminado. Listo para una nueva conversación.');
    } catch (err: any) {
      logFirestoreOperationError(err, 'delete', chatColPath);
      setChatError(err?.message || 'No se pudo limpiar el historial del chat.');
    } finally {
      setClearingChat(false);
    }
  };

  const handleCopyChatText = async (msgId: string, content: string) => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(content);
      } else {
        const ta = document.createElement('textarea');
        ta.value = content;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedMsgId(msgId);
      onToastSuccess('Texto copiado al portapapeles.');
      window.setTimeout(() => {
        setCopiedMsgId((prev) => (prev === msgId ? null : prev));
      }, 2000);
    } catch {
      setChatError('No se pudo copiar automáticamente al portapapeles.');
    }
  };

  const handleOpenEscritoEditorFromChat = (rawContent: string) => {
    const cleanedBody = cleanDraftForEditor(rawContent);
    setEditingEscritoId(null);
    setEscritoTitulo(inferEscritoTitle(cleanedBody));
    setEscritoTexto(cleanedBody);
    setPreviousEscritoTexto(null);
    setAiEditInstruction('');
    setEscritoModalError(null);
    setShowExportMenu(false);
    setEscritoModalOpen(true);
  };

  const handleOpenSavedEscrito = (docItem: SavedEscritoExpediente) => {
    setEditingEscritoId(docItem.id);
    setEscritoTitulo(docItem.tipo || 'Escrito Judicial');
    setEscritoTexto(docItem.texto || '');
    setPreviousEscritoTexto(null);
    setAiEditInstruction('');
    setEscritoModalError(null);
    setShowExportMenu(false);
    setEscritoModalOpen(true);
  };

  const handleAplicarEdicionIA = async (customInstruction?: string) => {
    if (isAssistingEscrito) return;
    const instruccion = (customInstruction ?? aiEditInstruction).trim();
    if (!instruccion) {
      setEscritoModalError('Escribí una instrucción o tocá uno de los chips rápidos para ajustar el escrito.');
      return;
    }
    if (!escritoTexto.trim()) {
      setEscritoModalError('El cuerpo del escrito está vacío. Escribí o pegá un texto base primero.');
      return;
    }

    setIsAssistingEscrito(true);
    setEscritoModalError(null);
    const snapshotBeforeEdit = escritoTexto;

    try {
      const actuacionesContext = sortedActuaciones.map((a) => ({
        tipoActuacion: a.tipoActuacion,
        fechaNotificacion: a.fechaNotificacion,
        archivoNombre: a.archivoNombre,
        notaResumen: a.notaResumen || a.nota || '',
        resumenEjecutivo: a.radiografiaIA?.resumenEjecutivo || '',
      }));

      const revisedRaw = await asistirEdicionEscritoExpedienteIA({
        expediente: {
          id: effectiveExpId,
          caratula: expediente.caratula,
          nroExpediente: expediente.nroExpediente,
          anio: expediente.anio,
          fuero: effectiveFuero,
          juzgado: expediente.juzgado,
          tipoJuicio: expediente.tipoJuicio,
          rolParte: expediente.rolParte,
          estado: expediente.estado,
        },
        actuaciones: actuacionesContext,
        tituloActual: escritoTitulo.trim() || 'Escrito Judicial',
        textoActual: snapshotBeforeEdit,
        instruccion,
        timeoutMs: 45000,
      });

      const cleanedRevised = cleanDraftForEditor(revisedRaw);
      const finalOutput = (cleanedRevised || revisedRaw || '').trim();
      if (!finalOutput) {
        setEscritoModalError('La IA no devolvió contenido para actualizar el escrito.');
        return;
      }

      // Si el candado de dominio jurídico rechazó una instrucción fuera de tema, mostrar aviso sin borrar el escrito del textarea
      if (/^solo estoy habilitado para asistir en materia jur[ií]dica/i.test(finalOutput)) {
        setEscritoModalError(finalOutput);
        if (!customInstruction) {
          setAiEditInstruction('');
        }
        return;
      }

      setPreviousEscritoTexto(snapshotBeforeEdit);
      setEscritoTexto(finalOutput);
      if (!customInstruction) {
        setAiEditInstruction('');
      }
      const activeUid = auth?.currentUser?.uid || uid;
      if (activeUid) {
        void incrementarUsoIA(activeUid);
      }
      onToastSuccess('Escrito ajustado por O.L.G.A. IA. Podés deshacer si querés volver atrás.');
    } catch (err: any) {
      setEscritoModalError(err?.message || 'No se pudo aplicar el ajuste con IA en este momento.');
    } finally {
      setIsAssistingEscrito(false);
    }
  };

  const handleUndoLastAiEdit = () => {
    if (previousEscritoTexto === null) return;
    setEscritoTexto(previousEscritoTexto);
    setPreviousEscritoTexto(null);
    onToastSuccess('Se restauró la versión anterior del escrito.');
  };

  const currentModalEscrito = useMemo(
    () => (editingEscritoId ? savedEscritos.find((s) => s.id === editingEscritoId) || null : null),
    [editingEscritoId, savedEscritos]
  );
  const isCurrentModalPresentado = currentModalEscrito?.estado === 'presentado';

  const handleSaveEscritoEnExpediente = async () => {
    if (isSoftBlocked || savingEscrito || markingJudisoftId) return;
    const cleanTitle = escritoTitulo.trim() || 'Borrador - Contestación / Impulso';
    const cleanBody = escritoTexto.trim();
    if (!cleanBody) {
      setEscritoModalError('El contenido del escrito no puede estar vacío.');
      return;
    }

    const activeUid = auth?.currentUser?.uid || uid;
    if (!activeUid) {
      setEscritoModalError('Sesión no autenticada para guardar en Firestore.');
      return;
    }

    const ownerUserId = String(workspaceId || activeUid).trim();
    const creatorName =
      auth?.currentUser?.displayName ||
      auth?.currentUser?.email?.split('@')[0] ||
      'Abogado';

    setSavingEscrito(true);
    setEscritoModalError(null);

    try {
      let savedId = editingEscritoId || '';
      if (editingEscritoId) {
        await updateDoc(doc(db, 'documentos_olga', editingEscritoId), {
          tipo: cleanTitle,
          texto: cleanBody,
          expedienteId: effectiveExpId,
          caratula: expediente.caratula || '',
          nroExpediente: expediente.nroExpediente || '',
          fuero: effectiveFuero,
          updatedAt: new Date().toISOString(),
        });
      } else {
        const docRef = await addDoc(collection(db, 'documentos_olga'), {
          tipo: cleanTitle,
          texto: cleanBody,
          categoria: 'Expedientes',
          expedienteId: effectiveExpId,
          caratula: expediente.caratula || '',
          nroExpediente: expediente.nroExpediente || '',
          fuero: effectiveFuero,
          estado: 'borrador',
          tipoHoja: 'blanca',
          tipoPapel: 'blanco',
          modoImpresion: 'simple',
          includeHeader: true,
          userId: ownerUserId,
          ownedByWorkspace: String(workspaceId || expediente.ownedByWorkspace || ownerUserId),
          creator_id: activeUid,
          createdBy: activeUid,
          creator_name: creatorName,
          creator_role: 'titular',
          createdAt: new Date().toISOString(),
          fechaCreacion: serverTimestamp(),
        });
        savedId = docRef.id;
      }

      setEscritoModalOpen(false);
      setEditingEscritoId(null);
      setShowExportMenu(false);
      setLastSavedBanner({ id: savedId, titulo: cleanTitle });
      setShowSavedEscritosPanel(true);
      onToastSuccess(`Escrito "${cleanTitle}" guardado en Gestión de Escritos y vinculado al expediente.`);
    } catch (err: any) {
      logFirestoreOperationError(err, editingEscritoId ? 'update' : 'create', 'documentos_olga');
      setEscritoModalError(err?.message || 'No se pudo guardar el escrito en Gestión de Escritos.');
    } finally {
      setSavingEscrito(false);
    }
  };

  const handleMarcarPresentadoEnJudisoft = async (options: {
    fromModal?: boolean;
    docItem?: SavedEscritoExpediente;
  }) => {
    if (isSoftBlocked || savingEscrito || markingJudisoftId) return;

    const fromModal = Boolean(options.fromModal);
    const docItem = options.docItem;

    if (isGhostOrMockId(effectiveExpId)) {
      const msg = 'Guarda primero el expediente en Firestore antes de registrar actuaciones.';
      if (fromModal) setEscritoModalError(msg);
      else setBovedaError(msg);
      return;
    }

    const activeUid = String(auth?.currentUser?.uid || uid || '').trim();
    if (!activeUid) {
      const msg = 'Sesión no autenticada para incorporar el escrito al expediente.';
      if (fromModal) setEscritoModalError(msg);
      else setBovedaError(msg);
      return;
    }

    let targetId = fromModal ? editingEscritoId || '' : docItem?.id || '';
    const cleanTitle = fromModal
      ? escritoTitulo.trim() || 'Borrador - Contestación / Impulso'
      : String(docItem?.tipo || 'Escrito Judicial').trim();
    const cleanBody = fromModal ? escritoTexto.trim() : String(docItem?.texto || '').trim();

    if (fromModal && !cleanBody) {
      setEscritoModalError('El contenido del escrito no puede estar vacío.');
      return;
    }
    if ((fromModal && isCurrentModalPresentado) || (!fromModal && docItem?.estado === 'presentado')) {
      return;
    }

    const ownerUserId = String(workspaceId || activeUid).trim();
    const ownedByWorkspace = String(workspaceId || expediente.ownedByWorkspace || ownerUserId);
    const creatorName =
      auth?.currentUser?.displayName ||
      auth?.currentUser?.email?.split('@')[0] ||
      'Abogado';

    const loadingKey = targetId || '__modal__';
    setMarkingJudisoftId(loadingKey);
    if (fromModal) setEscritoModalError(null);
    else setBovedaError(null);

    const nowIso = new Date().toISOString();
    const todayIso = getTodayIso();

    try {
      if (targetId) {
        await updateDoc(doc(db, 'documentos_olga', targetId), {
          ...(fromModal ? { tipo: cleanTitle, texto: cleanBody } : {}),
          expedienteId: effectiveExpId,
          caratula: expediente.caratula || '',
          nroExpediente: expediente.nroExpediente || '',
          fuero: effectiveFuero,
          estado: 'presentado',
          fechaPresentacion: nowIso,
          updatedAt: nowIso,
        });
      } else {
        const docRef = await addDoc(collection(db, 'documentos_olga'), {
          tipo: cleanTitle,
          texto: cleanBody,
          categoria: 'Expedientes',
          expedienteId: effectiveExpId,
          caratula: expediente.caratula || '',
          nroExpediente: expediente.nroExpediente || '',
          fuero: effectiveFuero,
          estado: 'presentado',
          fechaPresentacion: nowIso,
          tipoHoja: 'blanca',
          tipoPapel: 'blanco',
          modoImpresion: 'simple',
          includeHeader: true,
          userId: ownerUserId,
          ownedByWorkspace,
          creator_id: activeUid,
          createdBy: activeUid,
          creator_name: creatorName,
          creator_role: 'titular',
          createdAt: nowIso,
          updatedAt: nowIso,
          fechaCreacion: serverTimestamp(),
        });
        targetId = docRef.id;
      }

      const safeBody = cleanBody.slice(0, 60000);
      const previewLine = cleanBody.replace(/\s+/g, ' ').trim().slice(0, 180);
      const shortSummary = previewLine
        ? `Incorporado al Expediente (${formatDateShort(todayIso)}): ${previewLine}${cleanBody.length > 180 ? '...' : ''}`
        : `Escrito propio "${cleanTitle}" incorporado al expediente el ${formatDateShort(todayIso)}.`;

      const radiografiaPayload: RadiografiaActuacionIA = {
        tipoActuacion: 'ESCRITO PROPIO',
        fechaNotificacion: todayIso,
        notaResumen: shortSummary,
        resumenEjecutivo: safeBody
          ? `Escrito propio "${cleanTitle}" incorporado al expediente el ${formatDateShort(todayIso)}.\n\n${safeBody}`
          : shortSummary,
        puntosFuertes: [
          `Escrito propio "${cleanTitle}" incorporado formalmente al expediente el ${formatDateShort(todayIso)}.`,
        ],
        puntosFortaleza: [
          `Escrito propio "${cleanTitle}" incorporado formalmente al expediente el ${formatDateShort(todayIso)}.`,
        ],
        falenciasContraparte: [],
        plazoSugerido: null,
        generadaAt: nowIso,
      };

      const actId = `act-escrito-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      await setDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', actId), {
        id: actId,
        expedienteId: effectiveExpId,
        userId: activeUid,
        ownedByWorkspace,
        tipoActuacion: 'ESCRITO PROPIO',
        fechaNotificacion: todayIso,
        nota: shortSummary,
        notaResumen: shortSummary,
        archivoNombre: cleanTitle,
        archivoTipo: 'text/plain',
        archivoUrl: '',
        storagePath: '',
        almacenamiento: 'referencia',
        escritoId: targetId,
        escritoTexto: safeBody,
        radiografiaIA: radiografiaPayload,
        estadoAnalisis: 'completado',
        radiografiaEstado: 'completada',
        errorAnalisis: '',
        radiografiaError: '',
        createdAt: nowIso,
        updatedAt: nowIso,
        createdAtServer: serverTimestamp(),
      });

      const chatMsgId = `msg-judisoft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const chatNotice: ChatExpedienteMessage = {
        id: chatMsgId,
        expedienteId: effectiveExpId,
        userId: activeUid,
        ownedByWorkspace,
        role: 'assistant',
        content: `Se incorporó a la Bóveda el escrito propio ${cleanTitle} como Incorporado al Expediente.`,
        createdAt: nowIso,
      };

      try {
        await setDoc(doc(db, 'expedientes', effectiveExpId, 'chat', chatMsgId), {
          ...chatNotice,
          createdAtServer: serverTimestamp(),
        });
      } catch (chatErr) {
        logFirestoreOperationError(chatErr, 'create', `expedientes/${effectiveExpId}/chat`);
      }

      if (fromModal) {
        setEscritoModalOpen(false);
        setEditingEscritoId(null);
        setShowExportMenu(false);
      }

      onToastSuccess(`Se incorporó "${cleanTitle}" a la Bóveda de Actuaciones.`);
    } catch (err: any) {
      logFirestoreOperationError(err, 'create', `expedientes/${effectiveExpId}/actuaciones`);
      const errMsg = err?.message || 'No se pudo incorporar el escrito al expediente.';
      if (fromModal) setEscritoModalError(errMsg);
      else setBovedaError(errMsg);
    } finally {
      setMarkingJudisoftId(null);
    }
  };

  const handleDownloadWordDoc = () => {
    const cleanTitle = escritoTitulo.trim() || 'Escrito_Judicial';
    const html = buildPrintableLegalHtml(
      cleanTitle,
      escritoTexto,
      expediente.caratula || '',
      expediente.nroExpediente ? `${expediente.nroExpediente}${expediente.anio ? `/${expediente.anio}` : ''}` : ''
    );
    const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${sanitizeFileName(cleanTitle)}.doc`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 15000);
    setShowExportMenu(false);
    onToastSuccess(`Archivo "${sanitizeFileName(cleanTitle)}.doc" descargado.`);
  };

  const handlePrintEscritoModal = () => {
    const cleanTitle = escritoTitulo.trim() || 'Escrito Judicial';
    const html = buildPrintableLegalHtml(
      cleanTitle,
      escritoTexto,
      expediente.caratula || '',
      expediente.nroExpediente ? `${expediente.nroExpediente}${expediente.anio ? `/${expediente.anio}` : ''}` : ''
    );
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.srcdoc = html;
    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        setEscritoModalError('No se pudo abrir el diálogo de impresión. Probá descargar en formato .doc.');
      }
      window.setTimeout(() => {
        try {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        } catch {}
      }, 60000);
    };
    document.body.appendChild(iframe);
    setShowExportMenu(false);
  };

  const handleStartEditActuacion = (act: ActuacionExpediente) => {
    setEditingActId(act.id);
    setEditTipoActuacion(act.tipoActuacion);
    setEditFechaNotificacion((act.fechaNotificacion || getTodayIso()).slice(0, 10));
    setEditNotaResumen(act.notaResumen || act.nota || '');
  };

  const handleSaveEditActuacion = async (act: ActuacionExpediente) => {
    if (isSoftBlocked || savingEditActId) return;
    const cleanFecha = /^\d{4}-\d{2}-\d{2}$/.test(editFechaNotificacion)
      ? editFechaNotificacion
      : getTodayIso();
    const cleanNota = editNotaResumen.trim();
    setSavingEditActId(act.id);
    setBovedaError(null);
    try {
      await updateDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', act.id), {
        tipoActuacion: editTipoActuacion,
        fechaNotificacion: cleanFecha,
        notaResumen: cleanNota,
        nota: cleanNota,
        updatedAt: new Date().toISOString(),
      });
      setEditingActId(null);
      onToastSuccess('Datos de la actuación actualizados en Firestore.');
    } catch (err: any) {
      logFirestoreOperationError(err, 'update', `expedientes/${effectiveExpId}/actuaciones/${act.id}`);
      setBovedaError(err?.message || 'No se pudieron guardar los cambios en Firestore.');
    } finally {
      setSavingEditActId(null);
    }
  };

  const handleDeleteActuacion = async (act: ActuacionExpediente) => {
    if (isSoftBlocked || deletingActId) return;
    setDeletingActId(act.id);
    setBovedaError(null);
    const docPath = `expedientes/${effectiveExpId}/actuaciones/${act.id}`;
    try {
      await deleteDoc(doc(db, 'expedientes', effectiveExpId, 'actuaciones', act.id));
      if (act.storagePath) {
        try {
          await deleteObject(storageRef(storage, act.storagePath));
        } catch (storageDelErr) {
          console.warn('[BovedaActuaciones] No se pudo borrar objeto en Storage (ignorado):', storageDelErr);
        }
      }
      delete sessionFileCacheRef.current[act.id];
      setConfirmDeleteActId(null);
      onToastSuccess('Actuación eliminada de la bóveda.');
    } catch (err: any) {
      logFirestoreOperationError(err, 'delete', docPath);
      setBovedaError(err?.message || 'No se pudo eliminar la actuación.');
    } finally {
      setDeletingActId(null);
    }
  };

  const handleScheduleRadiografiaPlazo = async (act: ActuacionExpediente) => {
    const sug = act.radiografiaIA?.plazoSugerido;
    if (!sug || !sug.aplicaPlazo || !sug.fechaVencimiento || isSoftBlocked) return;
    setAddingRadPlazoId(act.id);
    try {
      await onAddPlazoInline(expediente, {
        titulo: sug.fundamentoLegal ? `${sug.titulo} (${sug.fundamentoLegal})` : sug.titulo,
        fechaVencimiento: sug.fechaVencimiento,
        diasPlazo: Math.max(1, Number(sug.diasPlazo) || 5),
        tipo: 'plazo_legal',
      });
    } finally {
      setAddingRadPlazoId(null);
    }
  };

  const getExpedienteNextKey = `${expediente.id}-impulso-${nextPlazo?.id || 'general'}`;
  const isImageAct = (act: ActuacionExpediente) =>
    String(act.archivoTipo || '').startsWith('image/') ||
    /\.(png|jpe?g|webp|gif)$/i.test(act.archivoNombre || '');

  return (
    <div className="bg-slate-50 dark:bg-[#0b0d11] text-slate-900 dark:text-slate-100 p-4 md:p-5 space-y-4">
      {/* 1. BARRA SUPERIOR ÚNICA: Carátula + Fuero + Radar de Plazos a la derecha */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12161f] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs dark:shadow-none">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-700/80 text-[11px] font-mono font-bold text-slate-800 dark:text-slate-200">
                {expediente.nroExpediente
                  ? `Expte. N.º ${expediente.nroExpediente}${expediente.anio ? `/${expediente.anio}` : ''}`
                  : 'Sin N.º asignado'}
              </span>

              {/* Selector / Badge de Fuero */}
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 text-[11px] font-bold text-slate-700 dark:text-slate-200">
                <Scale className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                <span className="text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-wider">Fuero:</span>
                <select
                  value={effectiveFuero}
                  disabled={isSoftBlocked || savingFuero}
                  onChange={(e) => {
                    const nextFuero = e.target.value as FueroExpediente;
                    setSavingFuero(true);
                    void onUpdateFuero(expediente, nextFuero).finally(() => setSavingFuero(false));
                  }}
                  className="bg-transparent text-slate-900 dark:text-slate-100 font-bold outline-none cursor-pointer pr-1"
                  aria-label="Fuero del expediente"
                >
                  {FUEROS_EXPEDIENTE.map((f) => (
                    <option key={f} value={f} className="bg-white dark:bg-[#12161f] text-slate-900 dark:text-slate-100">
                      {f}
                    </option>
                  ))}
                </select>
              </label>

              {expediente.juzgado && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 max-w-full">
                  <Gavel className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                  <span className="truncate font-medium text-slate-900 dark:text-slate-200">
                    {expediente.juzgado}
                  </span>
                </span>
              )}
            </div>

            {(onEditExpediente || onDeleteExpediente || onCloseExpediente) && (
              <div className="flex items-center gap-1 shrink-0">
                {onEditExpediente && (
                  <button
                    type="button"
                    onClick={() => onEditExpediente(expediente)}
                    className="p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer transition-colors"
                    title="Editar datos del expediente"
                    aria-label="Editar expediente"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
                {onDeleteExpediente && (
                  <button
                    type="button"
                    onClick={() => onDeleteExpediente(expediente)}
                    className="p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 cursor-pointer transition-colors"
                    title="Eliminar expediente"
                    aria-label="Eliminar expediente"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                {onCloseExpediente && (
                  <button
                    type="button"
                    onClick={onCloseExpediente}
                    className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                    title="Volver al listado de expedientes"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                    <span>Contraer</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <h4 className="text-base md:text-lg font-serif font-bold text-slate-900 dark:text-slate-50 leading-snug">
            {expediente.caratula}
          </h4>
        </div>

        {/* Radar de Plazos Procesales con Semáforo (Verde/Ámbar/Rojo) + Botón Rápido WhatsApp */}
        <div
          className={`lg:w-[340px] shrink-0 rounded-xl border px-3.5 py-3 flex flex-col gap-2 ${
            radarSemaforo === 'rojo'
              ? 'border-slate-200 bg-slate-50 dark:border-rose-800/80 dark:bg-rose-950/20'
              : radarSemaforo === 'ambar'
                ? 'border-slate-200 bg-slate-50 dark:border-amber-700/70 dark:bg-amber-950/15'
                : 'border-slate-200 bg-slate-50 dark:border-emerald-800/60 dark:bg-[#0b0d11]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
              <Radio
                className={`w-3.5 h-3.5 ${
                  radarSemaforo === 'rojo'
                    ? 'text-rose-600 dark:text-rose-400'
                    : radarSemaforo === 'ambar'
                      ? 'text-amber-500 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                }`}
              />
              <span>Radar de Plazos Procesales</span>
            </span>

            {/* Semáforo de 3 estados (Verde / Ámbar / Rojo) */}
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-800">
              <span
                className={`w-2 h-2 rounded-full ${
                  radarSemaforo === 'verde' ? 'bg-emerald-600 dark:bg-emerald-400' : 'bg-slate-200 dark:bg-emerald-950'
                }`}
                title="Verde: en término"
              />
              <span
                className={`w-2 h-2 rounded-full ${
                  radarSemaforo === 'ambar' ? 'bg-amber-500 dark:bg-amber-400' : 'bg-slate-200 dark:bg-amber-950'
                }`}
                title="Ámbar: próximo (4-7 días)"
              />
              <span
                className={`w-2 h-2 rounded-full ${
                  radarSemaforo === 'rojo' ? 'bg-rose-600 dark:bg-rose-500' : 'bg-slate-200 dark:bg-rose-950'
                }`}
                title="Rojo: crítico (<= 3 días o vencido)"
              />
              <span
                className={`text-[9px] font-black uppercase tracking-wider ml-0.5 ${
                  radarSemaforo === 'rojo'
                    ? 'text-rose-700 dark:text-rose-300'
                    : radarSemaforo === 'ambar'
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {radarSemaforo === 'rojo'
                  ? 'Crítico'
                  : radarSemaforo === 'ambar'
                    ? 'Próximo'
                    : radarItems.length > 0
                      ? 'En término'
                      : 'Sin críticos'}
              </span>
            </div>
          </div>

          {topRadarItem ? (
            <div className="space-y-1">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate" title={topRadarItem.titulo}>
                {topRadarItem.titulo}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span
                  className={`font-mono font-bold ${
                    topRadarItem.semaforo === 'rojo'
                      ? 'text-rose-700 dark:text-rose-300'
                      : topRadarItem.semaforo === 'ambar'
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {getDaysLabel(topRadarItem.diasRestantes, false)} · {formatDateShort(topRadarItem.fechaVencimiento)}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-transparent text-[9px] font-bold uppercase text-slate-600 dark:text-slate-300">
                  {topRadarItem.source === 'boveda_ia' ? 'IA Bóveda' : 'Cronograma'}
                </span>
              </div>
              {topRadarItem.fundamento && (
                <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{topRadarItem.fundamento}</p>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Sin plazos críticos ni vencimientos pendientes</p>
          )}

          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200 dark:border-slate-800/80">
            <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
              {radarItems.length > 0
                ? `${radarItems.length} activo${radarItems.length > 1 ? 's' : ''}`
                : 'Control activo'}
            </span>
            <button
              type="button"
              onClick={() => onOpenParteModal(expediente, topRadarItem?.plazoObj || null)}
              className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 shrink-0" />
              <MessageCircle className="w-3 h-3 text-slate-500 dark:text-slate-400" />
              <span>Avisar por WhatsApp</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. PANTALLA DIVIDIDA EN 2 COLUMNAS EN ESCRITORIO */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        {/* COLUMNA IZQUIERDA: Bóveda de Actuaciones (Firestore) */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12161f] p-4 flex flex-col gap-3.5 shadow-xs dark:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-slate-200 dark:border-slate-800/90">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                <FolderLock className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h5 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <span>Bóveda de Actuaciones</span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-mono">
                    {actuaciones.length}
                  </span>
                </h5>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Cargá aquí los siguientes PDFs o fotos de este caso para Radiografía IA
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {actuaciones.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSortAsc((prev) => !prev)}
                  className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 dark:bg-[#0b0d11] dark:hover:bg-slate-900 dark:border-slate-800 text-[11px] font-semibold dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
                  title="Cambiar orden cronológico"
                >
                  <ArrowUpDown className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                  <span>{sortAsc ? 'Cronológico ↑' : 'Recientes ↓'}</span>
                </button>
              )}

              {/* Selector oculto directo en 1 clic */}
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                onChange={(e) => void handleDirectFileSelected(e)}
                className="hidden"
              />

              <VoiceDocumentButton
                modulo="expedientes"
                rubro="Abogado"
                contexto={voiceExpedienteContextSummary}
                contextType="expediente"
                mode="draft"
                esAbogado={true}
                label="Dictar Escrito"
                title="Dictar por voz para redactar un borrador de escrito o actuación con contexto de este expediente"
                contextTitle={expediente.caratula}
                disabled={isSoftBlocked}
                onResult={(res) => {
                  const drafted = cleanDraftForEditor(res.documentText || res.processedText || res.transcript);
                  if (!drafted) return;
                  setEditingEscritoId(null);
                  setEscritoTitulo(inferEscritoTitle(drafted));
                  setEscritoTexto(drafted);
                  setPreviousEscritoTexto(null);
                  setAiEditInstruction('');
                  setEscritoModalError(null);
                  setShowExportMenu(false);
                  setEscritoModalOpen(true);
                  const activeUid = String(auth?.currentUser?.uid || uid || '').trim();
                  if (activeUid) void incrementarUsoIA(activeUid);
                  onToastSuccess('Borrador redactado desde tu dictado de voz. Puedes revisarlo y guardarlo en el expediente.');
                }}
                onError={(msg) => setBovedaError(msg)}
              />

              <button
                type="button"
                disabled={isSoftBlocked || isUploadingActuacion}
                onClick={triggerDirectUpload}
                title="Subir los siguientes PDFs o fotos de este mismo expediente"
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
              >
                {isUploadingActuacion && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {isUploadingActuacion ? 'Cargando archivo...' : '+ Subir documento a este caso'}
                </span>
              </button>
            </div>
          </div>

          {bovedaError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-800/80 dark:bg-rose-950/50 px-3 py-2 flex items-start justify-between gap-2 text-xs text-rose-800 dark:text-rose-200">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <span>{bovedaError}</span>
              </div>
              <button
                type="button"
                onClick={() => setBovedaError(null)}
                className="text-rose-600 hover:text-rose-900 dark:text-rose-300 dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {bovedaWarning && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-800/70 dark:bg-amber-950/40 px-3 py-2 flex items-start justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
              <span>{bovedaWarning}</span>
              <button
                type="button"
                onClick={() => setBovedaWarning(null)}
                className="text-amber-700 hover:text-amber-950 dark:text-amber-300 dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Listado cronológico de actuaciones */}
          <div className="flex-1 space-y-2.5 max-h-[520px] overflow-y-auto pr-0.5">
            {loadingActuaciones ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Cargando actuaciones de la bóveda...</span>
              </div>
            ) : sortedActuaciones.length === 0 ? (
              <button
                type="button"
                disabled={isSoftBlocked || isUploadingActuacion}
                onClick={triggerDirectUpload}
                className="w-full rounded-xl border border-dashed border-slate-300 hover:border-slate-400 bg-slate-50 hover:bg-slate-100/70 dark:border-slate-700 dark:hover:border-slate-500 dark:bg-[#0b0d11]/80 dark:hover:bg-[#10141d] py-10 px-4 text-center space-y-1.5 cursor-pointer transition-colors disabled:opacity-50"
              >
                <Paperclip className="w-5 h-5 text-slate-500 dark:text-slate-400 mx-auto" />
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-200">
                  Aún no hay actuaciones cargadas en este expediente
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Haz clic aquí para elegir un PDF o imagen y analizarlo automáticamente con Gemini IA.
                </p>
              </button>
            ) : (
              sortedActuaciones.map((act) => {
                const isConfirming = confirmDeleteActId === act.id;
                const isDeletingThis = deletingActId === act.id;
                const isEditingThis = editingActId === act.id;
                const isSavingEditThis = savingEditActId === act.id;
                const rad = act.radiografiaIA;
                const isExtractingText = Boolean(extractingTextIds[act.id]);
                const isActAnalyzing = Boolean(activeAnalyzingIds[act.id]) || isExtractingText;
                const isActAnalyzed =
                  !isActAnalyzing &&
                  (act.estadoAnalisis === 'completado' ||
                    act.radiografiaEstado === 'completada' ||
                    Boolean(rad));
                const isActError =
                  !isActAnalyzing &&
                  (act.estadoAnalisis === 'error' ||
                    act.radiografiaEstado === 'error' ||
                    ((act.estadoAnalisis === 'analizando' ||
                      act.estadoAnalisis === 'pendiente' ||
                      act.radiografiaEstado === 'pendiente') &&
                      !rad));
                const exactErrorMsg =
                  act.errorAnalisis ||
                  act.radiografiaError ||
                  'El análisis anterior quedó interrumpido o superó el tiempo máximo (45s).';

                const isRadExpanded = Boolean(expandedRadiografias[act.id]);
                const sug = rad?.plazoSugerido;
                const sugDays = sug?.aplicaPlazo && sug.fechaVencimiento ? calcDaysUntil(sug.fechaVencimiento) : null;
                const sugSemaforo = getSemaforoForDays(sugDays);
                const puntosList = rad?.puntosFuertes?.length ? rad.puntosFuertes : rad?.puntosFortaleza || [];
                const alreadyInCronograma =
                  Boolean(sug?.aplicaPlazo && sug.fechaVencimiento) &&
                  (expediente.plazos || []).some(
                    (p) =>
                      String(p.fechaVencimiento || '').slice(0, 10) ===
                        String(sug?.fechaVencimiento || '').slice(0, 10) &&
                      String(p.titulo || '').toLowerCase().includes(String(sug?.titulo || '').toLowerCase().slice(0, 18))
                  );
                const displayNota = act.notaResumen || act.nota || '';

                return (
                  <div
                    key={act.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b0d11] overflow-hidden hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                  >
                    <div className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-black uppercase tracking-wider ${getTipoActuacionBadgeCls(
                              act.tipoActuacion
                            )}`}
                          >
                            {isExtractingText ? 'Extrayendo PDF...' : isActAnalyzing ? 'Clasificando IA...' : act.tipoActuacion}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            Notif.: {formatDateShort(act.fechaNotificacion)}
                          </span>
                          {act.archivoSize ? (
                            <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                              {formatFileSize(act.archivoSize)}
                            </span>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 min-w-0">
                          {isImageAct(act) ? (
                            <ImageIcon className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                          ) : (
                            <FileText className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                          )}
                          <span className="truncate">{act.archivoNombre}</span>
                        </div>

                        {displayNota && (
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug break-words">
                            {displayNota}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          onClick={() => handleVerActuacion(act)}
                          className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-100 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                          title="Abrir actuación en nueva pestaña"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Ver</span>
                        </button>

                        {isActAnalyzed && !isSoftBlocked && (
                          <button
                            type="button"
                            onClick={() =>
                              isEditingThis ? setEditingActId(null) : handleStartEditActuacion(act)
                            }
                            className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                              isEditingThis
                                ? 'bg-slate-900 border-slate-900 text-white dark:bg-slate-700 dark:border-slate-500 dark:text-white'
                                : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700 dark:bg-[#12161f] dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200'
                            }`}
                            title="Editar tipo, fecha y resumen"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Editar</span>
                          </button>
                        )}

                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => void handleDeleteActuacion(act)}
                              className="px-2 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-rose-700 dark:hover:bg-rose-600 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              {isDeletingThis ? '...' : 'Confirmar'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteActId(null)}
                              className="px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 dark:bg-slate-800 dark:border-transparent dark:text-slate-300 text-[11px] font-semibold cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isSoftBlocked}
                            onClick={() => setConfirmDeleteActId(act.id)}
                            className="p-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-200 text-slate-400 hover:text-rose-600 dark:bg-[#12161f] dark:hover:bg-rose-950/60 dark:border-slate-800 dark:hover:border-rose-800/70 dark:text-slate-400 dark:hover:text-rose-300 transition-colors cursor-pointer disabled:opacity-50"
                            title="Eliminar actuación"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Editor inline manual de tipoActuacion, fechaNotificacion y notaResumen */}
                    {isEditingThis && (
                      <div className="px-3 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12161f] space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                              Tipo de Actuación
                            </label>
                            <select
                              value={editTipoActuacion}
                              onChange={(e) => setEditTipoActuacion(e.target.value as TipoActuacionExpediente)}
                              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-slate-400 dark:focus:border-slate-500"
                            >
                              {TIPOS_ACTUACION.map((t) => (
                                <option key={t} value={t} className="bg-white dark:bg-[#12161f]">
                                  {t}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                              Fecha de Notificación
                            </label>
                            <input
                              type="date"
                              value={editFechaNotificacion}
                              onChange={(e) => setEditFechaNotificacion(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-slate-400 dark:focus:border-slate-500"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                            Nota / Resumen Breve
                          </label>
                          <input
                            type="text"
                            value={editNotaResumen}
                            onChange={(e) => setEditNotaResumen(e.target.value)}
                            placeholder="Descripción corta de la actuación"
                            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none focus:border-slate-400 dark:focus:border-slate-500"
                          />
                        </div>

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingActId(null)}
                            className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-transparent dark:text-slate-300 text-[11px] font-semibold cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={isSavingEditThis}
                            onClick={() => void handleSaveEditActuacion(act)}
                            className="px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            {isSavingEditThis ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Check className="w-3 h-3" />
                            )}
                            <span>Guardar cambios</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Barra de Radiografía Jurídica IA debajo de cada actuación */}
                    {isActAnalyzing && (
                      <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#10141c] flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-600 dark:text-amber-400 shrink-0" />
                        <span>
                          {isExtractingText
                            ? 'Extrayendo texto de carpeta extensa...'
                            : `Analizando actuación con Gemini IA (${effectiveFuero} · máx. 45s)...`}
                        </span>
                      </div>
                    )}

                    {isActError && (() => {
                      const isScannedHeavyWarning = exactErrorMsg === SCANNED_HEAVY_PDF_MSG;
                      return (
                        <div
                          className={`px-3 py-2.5 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] ${
                            isScannedHeavyWarning
                              ? 'border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/25 text-amber-900 dark:text-amber-200'
                              : 'border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/25 text-rose-800 dark:text-rose-200'
                          }`}
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <AlertTriangle
                              className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                isScannedHeavyWarning
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            />
                            <span className="break-words">{exactErrorMsg}</span>
                          </div>
                          {!isScannedHeavyWarning && (
                            <button
                              type="button"
                              disabled={retryingRadId === act.id || isSoftBlocked}
                              onClick={() => void handleRetryRadiografia(act)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 self-end sm:self-center"
                            >
                              {retryingRadId === act.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3 h-3" />
                              )}
                              <span>Reintentar análisis IA</span>
                            </button>
                          )}
                        </div>
                      );
                    })()}

                    {rad && (
                      <div className="border-t border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#10141c]">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedRadiografias((prev) => ({ ...prev, [act.id]: !prev[act.id] }))
                          }
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-[#141925] transition-colors cursor-pointer"
                        >
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <Sparkles className="w-3.5 h-3.5 text-slate-600 dark:text-amber-400 shrink-0" />
                            <span className="text-[11px] font-black uppercase tracking-wider text-slate-800 dark:text-slate-200">
                              Radiografía Jurídica IA
                            </span>
                            {sug?.aplicaPlazo && sug.fechaVencimiento && (
                              <span
                                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-bold border bg-slate-50 border-slate-200 dark:border-opacity-80 ${
                                  sugSemaforo === 'rojo'
                                    ? 'text-rose-700 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-800/80'
                                    : sugSemaforo === 'ambar'
                                      ? 'text-amber-700 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-700/80'
                                      : 'text-emerald-700 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800/80'
                                }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    sugSemaforo === 'rojo'
                                      ? 'bg-rose-600'
                                      : sugSemaforo === 'ambar'
                                        ? 'bg-amber-500'
                                        : 'bg-emerald-600'
                                  }`}
                                />
                                <span>Plazo {sug.dias ?? sug.diasPlazo}d · {formatDateShort(sug.fechaVencimiento)}</span>
                              </span>
                            )}
                          </div>
                          {isRadExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                        </button>

                        {isRadExpanded && (
                          <div className="px-3 pb-3 pt-2 border-t border-slate-200 dark:border-slate-800/70 space-y-2.5 text-xs">
                            {/* (a) Resumen ejecutivo */}
                            <div className="rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-800/90 p-2.5">
                              <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                                Resumen Ejecutivo
                              </p>
                              <p className="text-[11px] text-slate-800 dark:text-slate-200 leading-relaxed">
                                {rad.resumenEjecutivo}
                              </p>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                              {/* (b) Puntos fuertes */}
                              <div className="rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-emerald-900/50 p-2.5">
                                <p className="text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1 mb-1">
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  <span>Puntos Fuertes</span>
                                </p>
                                {puntosList.length === 0 ? (
                                  <p className="text-[11px] text-slate-500">Sin observaciones.</p>
                                ) : (
                                  <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300 list-disc pl-4">
                                    {puntosList.map((pt, i) => (
                                      <li key={i}>{pt}</li>
                                    ))}
                                  </ul>
                                )}
                              </div>

                              {/* (c) Falencias o puntos débiles de la contraparte */}
                              <div className="rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-rose-900/50 p-2.5">
                                <p className="text-[10px] font-black uppercase tracking-wider text-rose-700 dark:text-rose-400 flex items-center gap-1 mb-1">
                                  <ShieldAlert className="w-3.5 h-3.5" />
                                  <span>Falencias / Puntos Débiles</span>
                                </p>
                                {rad.falenciasContraparte.length === 0 ? (
                                  <p className="text-[11px] text-slate-500">Sin falencias detectadas.</p>
                                ) : (
                                  <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300 list-disc pl-4">
                                    {rad.falenciasContraparte.map((fal, i) => (
                                      <li key={i}>{fal}</li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            </div>

                            {/* (d) Plazo procesal sugerido según fuero en Paraguay */}
                            {sug && sug.aplicaPlazo && sug.fechaVencimiento ? (
                              <div className="rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-700/80 p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div className="min-w-0 space-y-0.5">
                                  <p className="text-[10px] font-black uppercase tracking-wider text-slate-700 dark:text-amber-300">
                                    Plazo Procesal Sugerido ({effectiveFuero} · {sug.dias ?? sug.diasPlazo} días {sug.tipoComputo === 'corridos' ? 'corridos' : 'hábiles'})
                                  </p>
                                  <p className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                    {sug.descripcion || sug.titulo}
                                  </p>
                                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                    Vencimiento estimado: {formatDateShort(sug.fechaVencimiento)} ({getDaysLabel(sugDays, false)})
                                    {sug.fundamentoLegal ? ` · ${sug.fundamentoLegal}` : ''}
                                  </p>
                                </div>

                                {!alreadyInCronograma && !isSoftBlocked && (
                                  <button
                                    type="button"
                                    disabled={addingRadPlazoId === act.id}
                                    onClick={() => void handleScheduleRadiografiaPlazo(act)}
                                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                                  >
                                    {addingRadPlazoId === act.id ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Plus className="w-3 h-3" />
                                    )}
                                    <span>Pasar al Cronograma</span>
                                  </button>
                                )}
                              </div>
                            ) : (
                              <div className="rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                Sin plazo procesal con vencimiento perentorio detectado en esta actuación.
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* COLUMNA DERECHA: Chat IA del Expediente (Memoria Aislada) */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12161f] p-4 flex flex-col gap-3 min-h-[420px] max-h-[640px] shadow-xs dark:shadow-none">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800/90 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h5 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-slate-100 truncate">
                  Chat IA del Expediente
                </h5>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Memoria aislada · {effectiveFuero} · {actuaciones.length} actuación(es) en Bóveda
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
              {savedEscritos.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowSavedEscritosPanel((prev) => !prev)}
                  className={`px-2 py-0.5 rounded border text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    showSavedEscritosPanel
                      ? 'bg-slate-900 border-slate-900 text-white dark:bg-slate-800 dark:border-slate-600 dark:text-white'
                      : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700 dark:bg-[#0b0d11] dark:hover:bg-slate-900 dark:border-slate-700 dark:text-slate-200'
                  }`}
                  title="Ver escritos guardados vinculados a este expediente"
                >
                  <FolderOpen className="w-3 h-3 text-slate-500 dark:text-amber-400" />
                  <span>Escritos ({savedEscritos.length})</span>
                </button>
              )}
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-emerald-900/70 text-[10px] font-mono text-slate-700 dark:text-emerald-300 shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                <span>Memoria Aislada</span>
              </span>
              <button
                type="button"
                onClick={() => void handleRetomarCaso()}
                disabled={resumingCaso || sendingChat || clearingChat || isSoftBlocked}
                className="px-2 py-0.5 rounded bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 dark:bg-[#0b0d11] dark:hover:bg-slate-900 dark:border-slate-700 dark:text-slate-200 text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                title="Pedir a O.L.G.A. un resumen para retomar el caso, estado actual y documentos faltantes"
              >
                {resumingCaso ? (
                  <Loader2 className="w-3 h-3 animate-spin text-slate-500 dark:text-slate-400" />
                ) : (
                  <RotateCcw className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                )}
                <span>{resumingCaso ? 'Retomando...' : 'Retomar caso'}</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearChat((prev) => !prev)}
                disabled={clearingChat || sendingChat || resumingCaso || isSoftBlocked || chatMessages.length === 0}
                className="px-2 py-0.5 rounded bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 dark:bg-[#0b0d11] dark:hover:bg-slate-900 dark:border-slate-700 dark:text-slate-200 text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                title="Limpiar historial del chat de este expediente"
              >
                <Trash2 className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                <span>Limpiar chat</span>
              </button>
            </div>
          </div>

          {confirmClearChat && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#0b0d11] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-800 dark:text-slate-200 shrink-0">
              <span className="font-medium">
                ¿Vaciar todo el historial de este chat? Esta acción no se puede deshacer.
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmClearChat(false)}
                  disabled={clearingChat}
                  className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-[#12161f] dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void handleClearChat()}
                  disabled={clearingChat}
                  className="px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {clearingChat ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Trash2 className="w-3 h-3" />
                  )}
                  <span>{clearingChat ? 'Limpiando...' : 'Confirmar'}</span>
                </button>
              </div>
            </div>
          )}

          {lastSavedBanner && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 dark:border-emerald-800/80 dark:bg-emerald-950/35 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-800 dark:text-emerald-200 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="truncate">
                  Guardado en Gestión de Escritos (O.L.G.A.):{' '}
                  <strong className="text-slate-900 dark:text-white">{lastSavedBanner.titulo}</strong>
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowSavedEscritosPanel(true)}
                  className="px-2 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-emerald-900/70 dark:hover:bg-emerald-800 dark:border-transparent dark:text-emerald-100 text-[11px] font-bold cursor-pointer"
                >
                  Vista rápida ({savedEscritos.length})
                </button>
                <button
                  type="button"
                  onClick={() => setLastSavedBanner(null)}
                  className="text-slate-500 hover:text-slate-900 dark:text-emerald-300 dark:hover:text-white cursor-pointer"
                  aria-label="Cerrar aviso"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {showSavedEscritosPanel && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#0b0d11] p-2.5 space-y-2 shrink-0 max-h-40 overflow-y-auto">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                  <FolderOpen className="w-3.5 h-3.5 text-slate-500 dark:text-amber-400" />
                  <span>Escritos Guardados del Caso ({savedEscritos.length})</span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowSavedEscritosPanel(false)}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  aria-label="Ocultar escritos guardados"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {savedEscritos.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  Todavía no hay escritos guardados vinculados a este expediente.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {savedEscritos.map((docItem) => {
                    const isPresentado = docItem.estado === 'presentado';
                    const isMarkingThis = markingJudisoftId === docItem.id;
                    return (
                      <div
                        key={docItem.id}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12161f] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-bold text-slate-900 dark:text-slate-100 truncate">
                            {docItem.tipo}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {docItem.createdAt ? formatDateShort(docItem.createdAt) : 'Guardado en Gestión de Escritos'}
                            {docItem.categoria ? ` · ${docItem.categoria}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isPresentado ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/70 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              <span>Incorporado al Expediente</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={isSoftBlocked || Boolean(markingJudisoftId)}
                              onClick={() => void handleMarcarPresentadoEnJudisoft({ docItem })}
                              className="px-2 py-1 rounded bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-[#0b0d11] dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200 text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                              title="Incorporar escrito automáticamente a la Bóveda de Actuaciones del expediente"
                            >
                              {isMarkingThis ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Send className="w-3 h-3" />
                              )}
                              <span>{isMarkingThis ? 'Incorporando...' : 'Incorporar al Expediente'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenSavedEscrito(docItem)}
                            className="px-2 py-1 rounded bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 text-[10px] font-bold dark:text-slate-100 shrink-0 cursor-pointer"
                          >
                            Abrir / Ver
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {chatError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-800/80 dark:bg-rose-950/50 px-3 py-2 flex items-start justify-between gap-2 text-xs text-rose-800 dark:text-rose-200 shrink-0">
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <span className="break-words">{chatError}</span>
              </div>
              <button
                type="button"
                onClick={() => setChatError(null)}
                className="text-rose-600 hover:text-rose-900 dark:text-rose-300 dark:hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Historial de mensajes del expediente */}
          <div
            ref={chatScrollRef}
            className="flex-1 overflow-y-auto space-y-3 pr-1 min-h-[180px]"
          >
            {loadingChat ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Cargando historial aislado del expediente...</span>
              </div>
            ) : chatMessages.length === 0 ? (
              <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center px-4 py-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0b0d11]/60">
                <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#12161f] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center mb-2.5">
                  <Sparkles className="w-4 h-4" />
                </div>
                <p className="text-xs font-bold text-slate-900 dark:text-slate-200">
                  Asistente Litigante Exclusivo del Expediente
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 max-w-sm leading-relaxed">
                  Consultá sobre falencias, plazos, estrategia o pedí un borrador de escrito. La IA responde únicamente con base en la Bóveda de este expediente.
                </p>
              </div>
            ) : (
              chatMessages.map((msg) => {
                const isUser = msg.role === 'user';
                const isCopied = copiedMsgId === msg.id;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed border ${
                        isUser
                          ? 'bg-slate-900 border-slate-900 text-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100'
                          : 'bg-slate-50 border-slate-200 text-slate-800 dark:bg-[#0b0d11] dark:border-slate-800 dark:text-slate-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                        <span
                          className={`text-[10px] font-black uppercase tracking-wider ${
                            isUser ? 'text-slate-300 dark:text-slate-400' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {isUser ? 'Abogado' : 'O.L.G.A. Litigante IA'}
                        </span>
                        {!isUser && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleCopyChatText(msg.id, msg.content)}
                              className="px-2 py-0.5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-[#12161f] dark:hover:bg-slate-800 dark:border-slate-700/80 text-[10px] font-bold dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
                              title="Copiar respuesta al portapapeles"
                            >
                              {isCopied ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                  <span className="text-emerald-700 dark:text-emerald-300">Copiado</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copiar texto</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => handleOpenEscritoEditorFromChat(msg.content)}
                              className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-900 text-white dark:bg-slate-100 dark:hover:bg-white dark:border-slate-200 text-[10px] font-bold dark:text-slate-950 inline-flex items-center gap-1 cursor-pointer transition-colors"
                              title="Editar texto limpio y guardar en el expediente"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Editar y Guardar en Expediente</span>
                            </button>
                          </div>
                        )}
                      </div>
                      {renderCleanChatContent(msg.content)}

                      {!isUser && (
                        <div className="mt-2.5 pt-2 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyChatText(msg.id, msg.content)}
                            className="px-2 py-0.5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-[#12161f] dark:hover:bg-slate-800 dark:border-slate-700/80 text-[10px] font-bold dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
                            title="Copiar respuesta al portapapeles"
                          >
                            {isCopied ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                <span className="text-emerald-700 dark:text-emerald-300">Copiado</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copiar texto</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenEscritoEditorFromChat(msg.content)}
                            className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-900 text-white dark:bg-slate-100 dark:hover:bg-white dark:border-slate-200 text-[10px] font-bold dark:text-slate-950 inline-flex items-center gap-1 cursor-pointer transition-colors"
                            title="Editar texto limpio y guardar en el expediente"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Editar y Guardar en Expediente</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {(sendingChat || resumingCaso) && (
              <div className="flex items-start">
                <div className="rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-600 dark:text-amber-400" />
                  <span>
                    {resumingCaso
                      ? 'Retomando el caso y revisando actuaciones de la Bóveda...'
                      : 'Analizando actuaciones del expediente (CPC/CPP Paraguay)...'}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* 4 botones de acción rápida encima del input */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800/80 space-y-2 shrink-0">
            <div className="flex flex-wrap gap-1.5">
              {[
                {
                  label: 'Analizar falencias',
                  prompt:
                    'Analiza las falencias, omisiones probatorias, contradicciones o vicios procesales detectados exclusivamente en las actuaciones cargadas de este expediente.',
                },
                {
                  label: 'Próximo plazo y paso',
                  prompt:
                    'Indica cuál es el próximo plazo procesal vigente, su vencimiento y el siguiente paso procesal concreto según el fuero y las actuaciones cargadas en este expediente.',
                },
                {
                  label: 'Estrategia procesal',
                  prompt:
                    'Propone una estrategia procesal concreta para nuestra parte basada exclusivamente en la carátula, el fuero y las actuaciones cargadas en este expediente conforme al CPC/CPP del Paraguay.',
                },
                {
                  label: 'Redactar borrador de escrito',
                  prompt:
                    'Redacta un borrador formal de escrito judicial adecuado al estado actual y a la última actuación de este expediente según el derecho procesal paraguayo, señalando expresamente si falta algún dato o actuación.',
                },
              ].map((action) => (
                <button
                  key={action.label}
                  type="button"
                  disabled={sendingChat || resumingCaso || isSoftBlocked}
                  onClick={() => void handleSendChatMessage(action.prompt)}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-[#0b0d11] dark:hover:bg-slate-800 dark:border-slate-700/80 text-[11px] font-semibold dark:text-slate-200 cursor-pointer transition-colors disabled:opacity-50"
                >
                  {action.label}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendChatMessage();
              }}
              className="flex items-center gap-2"
            >
              <VoiceDocumentButton
                modulo="expedientes"
                rubro="Abogado"
                contexto={voiceExpedienteContextSummary}
                contextType="expediente"
                mode="transcribe"
                esAbogado={true}
                compact
                allowFileFallback
                title="Dictar consulta o solicitud de escrito por voz al asistente del expediente"
                contextTitle={expediente.caratula}
                disabled={sendingChat || resumingCaso || isSoftBlocked}
                onResult={(res) => {
                  const dictated = (res.transcript || res.documentText || '').trim();
                  if (dictated) {
                    void handleSendChatMessage(dictated);
                  }
                }}
                onError={(msg) => setChatError(msg)}
              />
              <input
                type="text"
                value={chatInput}
                disabled={sendingChat || resumingCaso || isSoftBlocked}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Consulta o dicta una actuación sobre este expediente..."
                className="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none focus:border-slate-400 dark:focus:border-slate-500 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={sendingChat || resumingCaso || isSoftBlocked || !chatInput.trim()}
                className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 shrink-0"
              >
                {sendingChat ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Enviar</span>
              </button>
            </form>
          </div>
        </section>
      </div>

      {/* SECCIÓN COLAPSABLE AL PIE: Escritos Guardados (Cerrada por defecto) */}
      <section
        ref={savedEscritosSectionRef}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12161f] px-4 py-3 shadow-xs dark:shadow-none"
      >
        <button
          type="button"
          onClick={() => setShowEscritosSection((prev) => !prev)}
          className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2 min-w-0">
            <FolderOpen className="w-4 h-4 text-slate-500 dark:text-amber-400 shrink-0" />
            <span className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-slate-100 truncate">
              Escritos Guardados ({savedEscritos.length})
            </span>
          </div>
          {showEscritosSection ? (
            <ChevronUp className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
          )}
        </button>

        {showEscritosSection && (
          <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            {savedEscritos.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b0d11]/60 px-3.5 py-3 text-[11px] text-slate-500 dark:text-slate-400">
                Aún no hay escritos guardados para este expediente. Usá <strong className="text-slate-900 dark:text-slate-200">Editar y Guardar en Expediente</strong> en cualquier respuesta del Chat IA para crear y vincular el primero.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {savedEscritos.map((docItem) => {
                  const isPresentado = docItem.estado === 'presentado';
                  const isMarkingThis = markingJudisoftId === docItem.id;
                  return (
                    <div
                      key={docItem.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b0d11] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <FileText className="w-3.5 h-3.5 text-slate-500 dark:text-amber-400 shrink-0" />
                          <p className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                            {docItem.tipo}
                          </p>
                        </div>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {docItem.createdAt ? formatDateShort(docItem.createdAt) : 'Reciente'}
                          {docItem.categoria ? ` · ${docItem.categoria}` : ''}
                          {isPresentado && docItem.fechaPresentacion
                            ? ` · Incorporado ${formatDateShort(docItem.fechaPresentacion)}`
                            : ''}
                          {!isPresentado && docItem.texto
                            ? ` · ${docItem.texto.slice(0, 55).replace(/\s+/g, ' ')}...`
                            : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0 self-end sm:self-center">
                        {isPresentado ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/70 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Incorporado al Expediente</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isSoftBlocked || Boolean(markingJudisoftId)}
                            onClick={() => void handleMarcarPresentadoEnJudisoft({ docItem })}
                            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-[#12161f] dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                            title="Incorporar automáticamente este escrito a la Bóveda de Actuaciones del expediente"
                          >
                            {isMarkingThis ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Send className="w-3 h-3" />
                            )}
                            <span>{isMarkingThis ? 'Incorporando...' : 'Incorporar al Expediente'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isSoftBlocked}
                          onClick={() => handleOpenSavedEscrito(docItem)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors disabled:opacity-50 ${
                            isPresentado
                              ? 'bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-100'
                              : 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950'
                          }`}
                          title={
                            isPresentado
                              ? 'Abrir escrito para ver o volver a descargar'
                              : 'Reabrir escrito en el editor con Asistente IA activo'
                          }
                        >
                          {isPresentado ? (
                            <Eye className="w-3 h-3" />
                          ) : (
                            <Sparkles className="w-3 h-3 text-slate-300 dark:text-amber-600" />
                          )}
                          <span>Abrir / Ver</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* SECCIÓN COLAPSABLE AL PIE: Cronograma de Plazos (Cerrada por defecto) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12161f] px-4 py-3 shadow-xs dark:shadow-none">
        <button
          type="button"
          onClick={() => setShowPlazosSection((prev) => !prev)}
          className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CalendarClock className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
            <span className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-slate-100 truncate">
              Cronograma de Plazos ({(expediente.plazos || []).length})
            </span>
          </div>
          {showPlazosSection ? (
            <ChevronUp className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
          )}
        </button>

        {showPlazosSection && (
          <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex justify-end">
              <button
                type="button"
                disabled={isSoftBlocked}
                onClick={() => {
                  setAddingPlazoOpen((prev) => !prev);
                  setNewPlazoTitulo('');
                  setNewPlazoFecha(getTodayIso());
                  setNewPlazoTipo('plazo_legal');
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 dark:bg-[#0b0d11] dark:hover:bg-slate-900 dark:border-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Agregar Plazo / Impulso</span>
              </button>
            </div>

            {addingPlazoOpen && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b0d11] p-3 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <div className="sm:col-span-5">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                    Actuación / Título del Plazo
                  </label>
                  <input
                    type="text"
                    value={newPlazoTitulo}
                    onChange={(e) => setNewPlazoTitulo(e.target.value)}
                    placeholder="Ej: Contestar demanda / Ofrecer pruebas"
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#12161f] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-slate-400"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                    Fecha Vencimiento
                  </label>
                  <input
                    type="date"
                    value={newPlazoFecha}
                    onChange={(e) => setNewPlazoFecha(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#12161f] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-slate-400"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                    Tipo
                  </label>
                  <select
                    value={newPlazoTipo}
                    onChange={(e) => setNewPlazoTipo(e.target.value as TipoPlazoProcesal)}
                    className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-[#12161f] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-slate-400"
                  >
                    <option value="plazo_legal">Plazo Legal</option>
                    <option value="impulso">Impulso</option>
                  </select>
                </div>
                <div className="sm:col-span-2 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      void onAddPlazoInline(expediente, {
                        titulo: newPlazoTitulo,
                        fechaVencimiento: newPlazoFecha,
                        diasPlazo: 5,
                        tipo: newPlazoTipo,
                      }).then((ok) => {
                        if (ok) {
                          setAddingPlazoOpen(false);
                          setNewPlazoTitulo('');
                        }
                      });
                    }}
                    className="flex-1 py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 text-xs font-bold cursor-pointer"
                  >
                    Guardar
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddingPlazoOpen(false)}
                    className="p-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-500 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {(expediente.plazos || []).length === 0 ? (
              <p className="text-xs text-slate-500 italic py-1">
                Aún no hay plazos ni impulsos cargados en este expediente.
              </p>
            ) : (
              <div className="space-y-2">
                {[...(expediente.plazos || [])]
                  .sort((a, b) => {
                    if (a.completado !== b.completado) return a.completado ? 1 : -1;
                    return String(a.fechaVencimiento).localeCompare(String(b.fechaVencimiento));
                  })
                  .map((plazo) => {
                    const dias = calcDaysUntil(plazo.fechaVencimiento);
                    const stepDraftKey = `${expediente.id}-impulso-${plazo.id}`;
                    return (
                      <div
                        key={plazo.id}
                        className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          plazo.completado
                            ? 'bg-slate-50/70 dark:bg-[#0b0d11]/60 border-slate-200/80 dark:border-slate-800/80 opacity-70'
                            : 'bg-white dark:bg-[#0b0d11] border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <button
                            type="button"
                            disabled={Boolean(togglingPlazos[`${expediente.id}::${plazo.id}`])}
                            onClick={() => onTogglePlazoCompletado(expediente, plazo.id)}
                            className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-60 ${
                              plazo.completado
                                ? 'bg-slate-900 border-slate-900 text-white dark:bg-emerald-700 dark:border-emerald-600'
                                : 'border-slate-300 bg-white hover:border-slate-500 dark:border-slate-600 dark:bg-[#12161f] dark:hover:border-slate-400'
                            }`}
                            title={plazo.completado ? 'Reabrir plazo' : 'Marcar como completado'}
                          >
                            {plazo.completado && <Check className="w-3.5 h-3.5" />}
                          </button>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase border ${getDeadlineBadgeStyle(
                                  dias,
                                  plazo.completado
                                )}`}
                              >
                                {getDaysLabel(dias, plazo.completado)}
                              </span>
                              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                {formatDateShort(plazo.fechaVencimiento)}
                              </span>
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-slate-100 text-slate-600 border border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                {plazo.tipo === 'impulso' ? 'Impulso' : 'Plazo Legal'}
                              </span>
                            </div>
                            <p
                              className={`text-xs font-semibold mt-1 ${
                                plazo.completado
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {plazo.titulo}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                          <button
                            type="button"
                            onClick={() => onOpenParteModal(expediente, plazo)}
                            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 dark:bg-[#12161f] dark:hover:bg-slate-900 dark:border-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                            title="Generar parte Secretaría O.L.G.A. por WhatsApp"
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 shrink-0" />
                            <MessageCircle className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                            <span>Parte WA</span>
                          </button>
                          {!plazo.completado && (
                            <button
                              type="button"
                              disabled={draftingKey === stepDraftKey}
                              onClick={() => onRedactarConIA(expediente, 'impulso', plazo)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-800 dark:hover:bg-slate-700 dark:border dark:border-slate-700 dark:text-slate-100 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              {draftingKey === stepDraftKey ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Sparkles className="w-3 h-3 text-slate-300 dark:text-amber-300" />
                              )}
                              <span>Redactar Impulso IA</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeletePlazoInline(expediente, plazo.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:text-slate-500 dark:hover:text-rose-400 dark:hover:bg-rose-950/40 cursor-pointer"
                            title="Eliminar plazo"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Modal Editor de Escrito Judicial (Modo Claro por defecto + Negro Mate en dark:) */}
      {escritoModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 dark:bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#12161f] text-slate-900 dark:text-slate-100 shadow-2xl flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h4 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-slate-700 dark:text-amber-400 shrink-0" />
                  <span className="truncate">
                    {editingEscritoId ? 'Editar Escrito del Expediente' : 'Editar y Guardar en Expediente'}
                  </span>
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  Vinculado a: {expediente.caratula}
                  {expediente.nroExpediente ? ` · Expte. N.º ${expediente.nroExpediente}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEscritoModalOpen(false);
                  setShowExportMenu(false);
                }}
                className="p-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-500 hover:text-slate-900 dark:bg-[#0b0d11] dark:hover:bg-slate-800 dark:border-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                aria-label="Cerrar editor"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              {escritoModalError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/80 dark:bg-rose-950/50 px-3 py-2 flex items-center gap-2 text-xs dark:text-rose-200">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>{escritoModalError}</span>
                </div>
              )}

              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                  Título del Escrito
                </label>
                <input
                  type="text"
                  value={escritoTitulo}
                  onChange={(e) => setEscritoTitulo(e.target.value)}
                  placeholder="Ej: Borrador - Contestación / Impulso"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none focus:border-slate-400 dark:focus:border-slate-500"
                />
              </div>

              {/* Barra integrada: Asistente de Edición IA en vivo */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-700/90 bg-slate-50/80 dark:bg-[#0b0d11] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-slate-700 dark:text-amber-400 shrink-0" />
                    <span className="text-[11px] font-black uppercase tracking-wider text-slate-800 dark:text-slate-200">
                      Asistente de Edición IA
                    </span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 hidden sm:inline">
                      · Ajustes en vivo con contexto del expediente ({effectiveFuero})
                    </span>
                  </div>

                  {previousEscritoTexto !== null && (
                    <button
                      type="button"
                      disabled={isAssistingEscrito}
                      onClick={() => handleUndoLastAiEdit()}
                      className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-amber-950/60 dark:hover:bg-amber-900/70 dark:border-amber-700/70 text-[10px] font-bold dark:text-amber-200 inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                      title="Restaurar el texto previo al último cambio de la IA"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Deshacer último cambio IA</span>
                    </button>
                  )}
                </div>

                {/* 3 chips rápidos */}
                <div className="flex flex-wrap gap-1.5">
                  {[
                    {
                      label: 'Hacer más formal',
                      instruction:
                        'Reescribe y eleva el rigor forense, la sobriedad y el estilo procesal paraguayo del escrito, haciéndolo más formal y técnico sin alterar hechos ni datos del expediente.',
                    },
                    {
                      label: 'Reforzar fundamentos legales',
                      instruction:
                        'Refuerza el capítulo de Derecho y la argumentación jurídica citando los artículos pertinentes del Código Procesal Civil / Penal del Paraguay y normativa aplicable al fuero del expediente, sin inventar hechos ni pruebas.',
                    },
                    {
                      label: 'Pulir petitorio',
                      instruction:
                        'Reformula y ordena el Petitorio en puntos numerados claros, precisos y procesalmente completos conforme a la práctica judicial paraguaya.',
                    },
                  ].map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      disabled={isAssistingEscrito || isSoftBlocked}
                      onClick={() => void handleAplicarEdicionIA(chip.instruction)}
                      className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700 dark:bg-[#12161f] dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <Sparkles className="w-3 h-3 text-slate-500 dark:text-amber-400" />
                      <span>{chip.label}</span>
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <VoiceDocumentButton
                    modulo="expedientes"
                    rubro="Abogado"
                    contexto={voiceExpedienteContextSummary}
                    contextType="expediente"
                    mode={escritoTexto.trim() ? 'update' : 'draft'}
                    esAbogado={true}
                    compact
                    label="Dictar"
                    title="Dictar por voz para redactar o actualizar este escrito judicial con contexto del expediente"
                    contextTitle={`${expediente.caratula} — ${escritoTitulo || 'Escrito Judicial'}`}
                    currentText={escritoTexto}
                    disabled={isAssistingEscrito || isSoftBlocked}
                    onResult={(res) => {
                      const updatedText = cleanDraftForEditor(res.documentText || res.processedText || res.transcript);
                      if (!updatedText) return;
                      setPreviousEscritoTexto(escritoTexto);
                      setEscritoTexto(updatedText);
                      setEscritoModalError(null);
                      const activeUid = String(auth?.currentUser?.uid || uid || '').trim();
                      if (activeUid) void incrementarUsoIA(activeUid);
                      onToastSuccess('Escrito actualizado desde tu dictado de voz.');
                    }}
                    onError={(msg) => setEscritoModalError(msg)}
                  />
                  <input
                    type="text"
                    value={aiEditInstruction}
                    disabled={isAssistingEscrito || isSoftBlocked}
                    onChange={(e) => setAiEditInstruction(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAplicarEdicionIA();
                      }
                    }}
                    placeholder="Pedile a O.L.G.A. un ajuste o dictalo por voz..."
                    className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-[#12161f] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none focus:border-slate-400 dark:focus:border-slate-500 disabled:opacity-50"
                  />
                  <button
                    type="button"
                    disabled={isAssistingEscrito || isSoftBlocked || !aiEditInstruction.trim()}
                    onClick={() => void handleAplicarEdicionIA()}
                    className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors disabled:opacity-50"
                  >
                    {isAssistingEscrito ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{isAssistingEscrito ? 'Ajustando...' : 'Aplicar IA'}</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                  Cuerpo del Escrito (Editable)
                </label>
                <textarea
                  value={escritoTexto}
                  onChange={(e) => setEscritoTexto(e.target.value)}
                  disabled={isAssistingEscrito}
                  rows={14}
                  placeholder="Ajustá el escrito antes de guardarlo en Gestión de Escritos o exportarlo..."
                  className="w-full px-4 py-3 rounded-xl bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-700 text-xs leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none focus:border-slate-400 dark:focus:border-slate-500 resize-y min-h-[240px] disabled:opacity-60"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0b0d11]/90 rounded-b-2xl flex flex-wrap items-center justify-end gap-2.5 shrink-0">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowExportMenu((prev) => !prev)}
                  className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300" />
                  <span>Descargar .doc / Imprimir</span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                </button>

                {showExportMenu && (
                  <div className="absolute right-0 bottom-full mb-2 w-52 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#12161f] shadow-2xl p-1.5 space-y-1 z-10">
                    <button
                      type="button"
                      onClick={() => handleDownloadWordDoc()}
                      className="w-full px-3 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-left text-xs font-semibold text-slate-700 dark:text-slate-100 inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-slate-700 dark:text-amber-400" />
                      <span>Descargar Word (.doc)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePrintEscritoModal()}
                      className="w-full px-3 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-left text-xs font-semibold text-slate-700 dark:text-slate-100 inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300" />
                      <span>Imprimir / Guardar PDF</span>
                    </button>
                  </div>
                )}
              </div>

              {isCurrentModalPresentado ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/70 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Incorporado al Expediente</span>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={savingEscrito || Boolean(markingJudisoftId) || isSoftBlocked}
                  onClick={() => void handleMarcarPresentadoEnJudisoft({ fromModal: true })}
                  className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
                  title="Incorporar escrito automáticamente a la Bóveda de Actuaciones del expediente"
                >
                  {markingJudisoftId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-500 dark:text-slate-300" />
                  ) : (
                    <Send className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                  )}
                  <span>{markingJudisoftId ? 'Incorporando...' : 'Incorporar al Expediente'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={savingEscrito || Boolean(markingJudisoftId) || isSoftBlocked}
                onClick={() => void handleSaveEscritoEnExpediente()}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
              >
                {savingEscrito ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>
                  {savingEscrito
                    ? 'Guardando...'
                    : editingEscritoId
                      ? 'Actualizar en Expediente'
                      : 'Guardar en Expediente'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
