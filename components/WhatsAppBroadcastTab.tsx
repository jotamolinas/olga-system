import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  Loader2,
  MapPin,
  MessageCircle,
  Pause,
  Phone,
  Play,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { auth, db } from '../services/auth';
import {
  exportContactsToCsv,
  extractPrimerNombre,
  interpolateWhatsAppMessage,
  normalizeParaguayPhone,
  parseWhatsAppFromCsv,
  type ParsedWhatsAppContact,
} from '../utils/notificationsCsv';
import type { CampaignSegment, NotificationRecipientUser } from './NotificationsCenterModal';

export interface WhatsAppBroadcastTabProps {
  registeredUsers: NotificationRecipientUser[];
  segmentOptions: { id: CampaignSegment; label: string }[];
  segmentCounts: Record<CampaignSegment, number>;
  filterUsersBySegment: (segment: CampaignSegment) => NotificationRecipientUser[];
  formatWhatsAppNumber: (tel: string) => string;
  onShowToast: (kind: 'ok' | 'err', text: string) => void;
}

interface CampanaWhatsAppDoc {
  id: string;
  nombre: string;
  estado: 'activa' | 'pausada' | 'completada';
  origen: 'usuarios_olga' | 'csv';
  segmento?: string;
  circunscripcionFiltro?: string;
  archivoCsvNombre?: string;
  mensajePlantilla: string;
  limiteDiario: number;
  horarioInicio: string;
  horarioFin: string;
  zonaHoraria: string;
  pausaMinSeg: number;
  pausaMaxSeg: number;
  totalContactos: number;
  pendientesCount: number;
  enviadosTotal: number;
  enviadosHoy: number;
  fechaConteoHoy?: string;
  erroresCount: number;
  apiEstado?: 'pendiente_chip' | 'conectada';
  createdAtMs: number;
}

interface ColaWhatsAppItemDoc {
  id: string;
  campanaId: string;
  orden: number;
  nombre: string;
  primerNombre: string;
  telefono: string;
  telefonoOriginal: string;
  localidad: string;
  circunscripcion: string;
  mensajePersonalizado: string;
  estado: 'pendiente' | 'enviado' | 'error';
  metodoEnvio?: 'automatico' | 'manual';
  ultimoError?: string;
}

const WHATSAPP_TEMPLATES: {
  id: string;
  label: string;
  defaultCampaignName: string;
  mensaje: string;
}[] = [
  {
    id: 'novedades',
    label: 'Novedades y Actualizaciones',
    defaultCampaignName: 'Novedades y Actualizaciones O.L.G.A.',
    mensaje:
      'Hola {primer_nombre}, ¿cómo estás? Te saluda el equipo de O.L.G.A.\n\nQueremos contarte que sumamos nuevas mejoras en *Facturación Electrónica SIFEN*, *Cobranzas y Recibos*, *Pagaré Fácil*, documentos y asistencia con IA para agilizar la gestión diaria de tu negocio o estudio en {localidad}.\n\nIngresá hoy a https://olgatech.com.py para probarlas. ¿Necesitás ayuda para configurar algún módulo?',
  },
  {
    id: 'rescate_vencidos',
    label: 'Rescate de Vencidos',
    defaultCampaignName: 'Rescate de Vencidos WhatsApp',
    mensaje:
      'Hola {primer_nombre}, ¿cómo estás? Te escribimos del equipo de O.L.G.A.\n\nVimos que tu acceso se pausó recientemente y todos tus registros siguen resguardados. Si querés retomar esta semana en tu negocio o estudio, tenemos un beneficio especial de reactivación para que sigas usando Facturación Electrónica SIFEN, Cobranzas y Recibos, Pagaré Fácil y asistencia con IA.\n\nRespondeme este mensaje y te la habilitamos hoy mismo.',
  },
  {
    id: 'cierre_prueba',
    label: 'Cierre de Prueba',
    defaultCampaignName: 'Cierre de Prueba O.L.G.A.',
    mensaje:
      'Hola {primer_nombre}, ¡esperamos que estés aprovechando tu prueba gratuita en O.L.G.A.!\n\nAntes de que termine tu evaluación, queremos ofrecerte un beneficio de bienvenida para activar tu plan y continuar usando Cobranzas y Recibos, Pagaré Fácil, documentos, Facturación Electrónica SIFEN y asistencia con IA en tu negocio o estudio sin pausas.\n\n¿Te paso las opciones para activarlo hoy?',
  },
  {
    id: 'promo_upgrade',
    label: 'Promo Upgrade',
    defaultCampaignName: 'Promo Upgrade O.L.G.A.',
    mensaje:
      'Hola {primer_nombre}, gracias por elegir O.L.G.A. para tu negocio o estudio.\n\nTenemos una promo especial de upgrade para que desbloquees más capacidad en *Facturación Electrónica SIFEN*, *Cobranzas y Recibos*, *Pagaré Fácil*, documentos y asistencia con IA con tarifa preferencial.\n\nAvisame si querés que te enviemos el detalle.',
  },
  {
    id: 'promo_sifen_code100',
    label: 'Promo SIFEN + CODE100',
    defaultCampaignName: 'Promo SIFEN + CODE100',
    mensaje:
      'Hola {primer_nombre}, ¡esperamos que tengas una excelente jornada en {localidad}!\n\nTe contamos que ya podés activar *Facturación Electrónica SIFEN* directamente dentro de tu consola O.L.G.A., incluyendo la gestión del certificado digital *CODE100* y emisión de KuDE oficial en 1 clic.\n\n¿Querés que te enviemos los requisitos y costos para habilitarlo en tu negocio o estudio?',
  },
  {
    id: 'difusion_escribanias',
    label: 'Difusión Escribanías (CSV)',
    defaultCampaignName: 'Difusión Escribanías + 5 días gratis',
    mensaje:
      'Hola Esc. {primer_nombre}, ¿cómo estás? Te saludamos desde O.L.G.A., la plataforma integral de gestión pensada también para escribanías de {localidad} y todo Paraguay.\n\nCon O.L.G.A. podés generar presupuestos con cálculo Ley 879/81, Pagaré Fácil, Cobranzas y Recibos, documentos con IA y Facturación Electrónica SIFEN desde un solo lugar.\n\nQueremos regalarte *5 días de prueba gratis* sin compromiso para que lo pruebes. ¿Te paso el enlace de acceso?',
  },
];

const VARIABLE_CHIPS = [
  { token: '{primer_nombre}', label: '{primer_nombre}' },
  { token: '{nombre}', label: '{nombre}' },
  { token: '{localidad}', label: '{localidad}' },
];

const getParaguayDateKey = (): string => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Asuncion',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};

const safeTimestampMs = (val: unknown): number => {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && val !== null) {
    const anyVal = val as { toMillis?: () => number; seconds?: number };
    if (typeof anyVal.toMillis === 'function') return anyVal.toMillis();
    if (typeof anyVal.seconds === 'number') return anyVal.seconds * 1000;
  }
  const parsed = new Date(String(val)).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
};

const formatPhoneDisplay = (digits: string): string => {
  if (!digits) return '';
  if (digits.startsWith('595') && digits.length >= 12) {
    return `+${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  }
  return `+${digits}`;
};

export const WhatsAppBroadcastTab: React.FC<WhatsAppBroadcastTabProps> = ({
  segmentOptions,
  segmentCounts,
  filterUsersBySegment,
  formatWhatsAppNumber,
  onShowToast,
}) => {
  // Paso 1: Origen de destinatarios
  const [sourceMode, setSourceMode] = useState<'olga' | 'csv'>('olga');
  const [segment, setSegment] = useState<CampaignSegment>('all');

  // Estado CSV externo
  const [csvFileName, setCsvFileName] = useState<string>('');
  const [csvContacts, setCsvContacts] = useState<ParsedWhatsAppContact[]>([]);
  const [csvCircunscripciones, setCsvCircunscripciones] = useState<string[]>([]);
  const [csvStats, setCsvStats] = useState<{
    totalRows: number;
    duplicatesRemoved: number;
    invalidCount: number;
  } | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [selectedCircunscripcion, setSelectedCircunscripcion] = useState<string>('TODAS');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Paso 2: Mensaje & Vista previa
  const [messageTemplate, setMessageTemplate] = useState<string>(WHATSAPP_TEMPLATES[0].mensaje);
  const [campaignName, setCampaignName] = useState<string>('');
  const messageTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Paso 3: Parámetros anti-bloqueo
  const [limiteDiario, setLimiteDiario] = useState<number>(50);
  const [horarioInicio, setHorarioInicio] = useState<string>('09:00');
  const [horarioFin, setHorarioFin] = useState<string>('17:00');
  const [pausaMinSeg, setPausaMinSeg] = useState<number>(45);
  const [pausaMaxSeg, setPausaMaxSeg] = useState<number>(120);

  // Guardado de campaña en cola Firestore
  const [savingCampaign, setSavingCampaign] = useState<boolean>(false);
  const [savingProgressText, setSavingProgressText] = useState<string>('');
  const [saveFeedback, setSaveFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Mini tablero de seguimiento (Firestore en vivo)
  const [campanas, setCampanas] = useState<CampanaWhatsAppDoc[]>([]);
  const [loadingCampanas, setLoadingCampanas] = useState<boolean>(true);
  const [campanasError, setCampanasError] = useState<string | null>(null);
  const [selectedCampanaId, setSelectedCampanaId] = useState<string>('');
  const [colaItems, setColaItems] = useState<ColaWhatsAppItemDoc[]>([]);
  const [loadingCola, setLoadingCola] = useState<boolean>(false);
  const [togglingPause, setTogglingPause] = useState<boolean>(false);
  const [manualSentLocalIds, setManualSentLocalIds] = useState<string[]>([]);
  const [updatingManualItemId, setUpdatingManualItemId] = useState<string | null>(null);

  // Contactos de Usuarios de O.L.G.A. filtrados con teléfono válido
  const olgaPhoneContacts = useMemo<ParsedWhatsAppContact[]>(() => {
    const users = filterUsersBySegment(segment);
    const seen = new Set<string>();
    const list: ParsedWhatsAppContact[] = [];

    users.forEach((u) => {
      const normalized = normalizeParaguayPhone(formatWhatsAppNumber(u.telefono || '') || u.telefono || '');
      if (!normalized || seen.has(normalized)) return;
      seen.add(normalized);

      const nombreCompleto = (u.nombre || u.displayName || u.razonSocial || 'Cliente').trim();
      const rawObj = (u.raw || {}) as Record<string, unknown>;
      const localidad = String(rawObj.ciudad || rawObj.localidad || '').trim();
      const circunscripcion = String(rawObj.circunscripcion || '').trim();

      list.push({
        id: u.id,
        nombre: nombreCompleto,
        primerNombre: extractPrimerNombre(nombreCompleto),
        telefono: normalized,
        telefonoOriginal: (u.telefono || '').trim() || formatPhoneDisplay(normalized),
        localidad,
        circunscripcion,
        email: u.email || '',
        plan: u.plan || 'Prueba Gratuita',
        estado: u.estadoSuscripcion || 'activo',
      });
    });

    return list;
  }, [filterUsersBySegment, segment, formatWhatsAppNumber]);

  // Contactos CSV filtrados por circunscripción
  const filteredCsvContacts = useMemo<ParsedWhatsAppContact[]>(() => {
    if (selectedCircunscripcion === 'TODAS') return csvContacts;
    return csvContacts.filter((c) => c.circunscripcion === selectedCircunscripcion);
  }, [csvContacts, selectedCircunscripcion]);

  const circunscripcionCounts = useMemo<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    csvContacts.forEach((c) => {
      if (c.circunscripcion) {
        counts[c.circunscripcion] = (counts[c.circunscripcion] || 0) + 1;
      }
    });
    return counts;
  }, [csvContacts]);

  const activeContacts = sourceMode === 'olga' ? olgaPhoneContacts : filteredCsvContacts;
  const firstPreviewContact = activeContacts[0] || {
    id: 'demo',
    nombre: 'María Fernanda González',
    primerNombre: 'María',
    telefono: '595981123456',
    telefonoOriginal: '0981 123 456',
    localidad: 'Asunción',
    circunscripcion: 'Capital',
  };

  const livePreviewMessage = useMemo(
    () => interpolateWhatsAppMessage(messageTemplate, firstPreviewContact),
    [messageTemplate, firstPreviewContact]
  );

  // Suscripción en tiempo real a campañas guardadas
  useEffect(() => {
    setLoadingCampanas(true);
    setCampanasError(null);
    const q = query(collection(db, 'difusion_whatsapp_campanas'), limit(20));

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list: CampanaWhatsAppDoc[] = snap.docs
          .map((d): CampanaWhatsAppDoc => {
            const data = d.data() as Record<string, unknown>;
            const estado: CampanaWhatsAppDoc['estado'] =
              data.estado === 'pausada'
                ? 'pausada'
                : data.estado === 'completada'
                  ? 'completada'
                  : 'activa';
            const origen: CampanaWhatsAppDoc['origen'] =
              data.origen === 'csv' ? 'csv' : 'usuarios_olga';
            const apiEstado: CampanaWhatsAppDoc['apiEstado'] =
              data.apiEstado === 'conectada' ? 'conectada' : 'pendiente_chip';
            return {
              id: d.id,
              nombre: String(data.nombre || 'Campaña WhatsApp'),
              estado,
              origen,
              segmento: data.segmento ? String(data.segmento) : undefined,
              circunscripcionFiltro: data.circunscripcionFiltro
                ? String(data.circunscripcionFiltro)
                : undefined,
              archivoCsvNombre: data.archivoCsvNombre ? String(data.archivoCsvNombre) : undefined,
              mensajePlantilla: String(data.mensajePlantilla || ''),
              limiteDiario: Number(data.limiteDiario) || 50,
              horarioInicio: String(data.horarioInicio || '09:00'),
              horarioFin: String(data.horarioFin || '17:00'),
              zonaHoraria: String(data.zonaHoraria || 'America/Asuncion'),
              pausaMinSeg: Number(data.pausaMinSeg) || 45,
              pausaMaxSeg: Number(data.pausaMaxSeg) || 120,
              totalContactos: Number(data.totalContactos) || 0,
              pendientesCount: Number(data.pendientesCount) || 0,
              enviadosTotal: Number(data.enviadosTotal) || 0,
              enviadosHoy: Number(data.enviadosHoy) || 0,
              fechaConteoHoy: data.fechaConteoHoy ? String(data.fechaConteoHoy) : undefined,
              erroresCount: Number(data.erroresCount) || 0,
              apiEstado,
              createdAtMs: safeTimestampMs(data.createdAt) || safeTimestampMs(data.updatedAt),
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);

        setCampanas(list);
        setLoadingCampanas(false);
      },
      (err) => {
        console.error('Error escuchando difusion_whatsapp_campanas:', err);
        setCampanasError('No se pudo cargar el tablero de campañas desde Firestore.');
        setLoadingCampanas(false);
      }
    );

    return () => unsubscribe();
  }, []);

  // Seleccionar automáticamente la campaña más reciente si no hay una válida seleccionada
  useEffect(() => {
    if (campanas.length === 0) {
      if (selectedCampanaId) setSelectedCampanaId('');
      return;
    }
    const exists = campanas.some((c) => c.id === selectedCampanaId);
    if (!exists) {
      setSelectedCampanaId(campanas[0].id);
    }
  }, [campanas, selectedCampanaId]);

  // Suscripción en tiempo real a la cola de la campaña seleccionada
  useEffect(() => {
    if (!selectedCampanaId) {
      setColaItems([]);
      setLoadingCola(false);
      return;
    }

    setLoadingCola(true);
    const qCola = query(
      collection(db, 'difusion_whatsapp_cola'),
      where('campanaId', '==', selectedCampanaId),
      limit(500)
    );

    const unsubscribe = onSnapshot(
      qCola,
      (snap) => {
        const items: ColaWhatsAppItemDoc[] = snap.docs
          .map((d): ColaWhatsAppItemDoc => {
            const data = d.data() as Record<string, unknown>;
            const estado: ColaWhatsAppItemDoc['estado'] =
              data.estado === 'enviado'
                ? 'enviado'
                : data.estado === 'error'
                  ? 'error'
                  : 'pendiente';
            const metodoEnvio: ColaWhatsAppItemDoc['metodoEnvio'] =
              data.metodoEnvio === 'manual' ? 'manual' : 'automatico';
            return {
              id: d.id,
              campanaId: String(data.campanaId || selectedCampanaId),
              orden: Number(data.orden) || 0,
              nombre: String(data.nombre || 'Contacto'),
              primerNombre: String(data.primerNombre || ''),
              telefono: String(data.telefono || ''),
              telefonoOriginal: String(data.telefonoOriginal || data.telefono || ''),
              localidad: String(data.localidad || ''),
              circunscripcion: String(data.circunscripcion || ''),
              mensajePersonalizado: String(data.mensajePersonalizado || ''),
              estado,
              metodoEnvio,
              ultimoError: data.ultimoError ? String(data.ultimoError) : undefined,
            };
          })
          .sort((a, b) => a.orden - b.orden);

        setColaItems(items);
        setLoadingCola(false);
      },
      (err) => {
        console.error('Error escuchando difusion_whatsapp_cola:', err);
        setLoadingCola(false);
      }
    );

    return () => unsubscribe();
  }, [selectedCampanaId]);

  const activeCampana = useMemo(
    () => campanas.find((c) => c.id === selectedCampanaId) || campanas[0] || null,
    [campanas, selectedCampanaId]
  );

  // Contadores calculados con prioridad en la cola sincronizada si existe
  const dashboardStats = useMemo(() => {
    if (!activeCampana) {
      return {
        pendientes: activeContacts.length,
        enviadosHoy: 0,
        limiteDiario: limiteDiario,
        totalEnviados: 0,
        errores: 0,
      };
    }

    const todayKey = getParaguayDateKey();
    const enviadosHoyVal =
      activeCampana.fechaConteoHoy && activeCampana.fechaConteoHoy !== todayKey
        ? 0
        : activeCampana.enviadosHoy;

    if (colaItems.length > 0 && activeCampana.totalContactos <= 500) {
      const pendientes = colaItems.filter((i) => i.estado === 'pendiente').length;
      const totalEnviados = colaItems.filter((i) => i.estado === 'enviado').length;
      const errores = colaItems.filter((i) => i.estado === 'error').length;
      return {
        pendientes,
        enviadosHoy: Math.max(enviadosHoyVal, 0),
        limiteDiario: activeCampana.limiteDiario || 50,
        totalEnviados,
        errores,
      };
    }

    return {
      pendientes: Math.max(0, activeCampana.pendientesCount),
      enviadosHoy: Math.max(0, enviadosHoyVal),
      limiteDiario: activeCampana.limiteDiario || 50,
      totalEnviados: Math.max(0, activeCampana.enviadosTotal),
      errores: Math.max(0, activeCampana.erroresCount),
    };
  }, [activeCampana, colaItems, activeContacts.length, limiteDiario]);

  const upcomingQueueContacts = useMemo(() => {
    if (activeCampana && colaItems.length > 0) {
      const pending = colaItems.filter((item) => item.estado === 'pendiente');
      const source = pending.length > 0 ? pending : colaItems;
      return source.slice(0, 25);
    }
    return [];
  }, [activeCampana, colaItems]);

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvError(null);

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = typeof reader.result === 'string' ? reader.result : '';
        const parsed = parseWhatsAppFromCsv(text);
        setCsvFileName(file.name);
        setCsvContacts(parsed.contacts);
        setCsvCircunscripciones(parsed.circunscripciones);
        setSelectedCircunscripcion('TODAS');
        setCsvStats({
          totalRows: parsed.totalRows,
          duplicatesRemoved: parsed.duplicatesRemoved,
          invalidCount: parsed.invalidCount,
        });

        if (parsed.contacts.length === 0) {
          setCsvError(
            'No se encontraron celulares válidos. Verificá que el archivo tenga una columna whatsapp_principal, whatsapp o telefono.'
          );
        } else {
          onShowToast(
            'ok',
            `CSV cargado: ${parsed.contacts.length} celulares válidos listos para difusión.`
          );
        }
      } catch (err) {
        console.error('Error parseando CSV WhatsApp:', err);
        setCsvError('No se pudo leer el archivo CSV. Verificá que esté en formato texto UTF-8.');
      }
    };
    reader.onerror = () => {
      setCsvError('Ocurrió un error al leer el archivo seleccionado.');
    };
    reader.readAsText(file, 'UTF-8');
    e.target.value = '';
  };

  const handleClearCsv = () => {
    setCsvFileName('');
    setCsvContacts([]);
    setCsvCircunscripciones([]);
    setCsvStats(null);
    setCsvError(null);
    setSelectedCircunscripcion('TODAS');
  };

  const handleInsertVariable = (token: string) => {
    const textarea = messageTextareaRef.current;
    if (!textarea) {
      setMessageTemplate((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${token}`);
      return;
    }
    const start = textarea.selectionStart ?? messageTemplate.length;
    const end = textarea.selectionEnd ?? messageTemplate.length;
    const nextText = messageTemplate.slice(0, start) + token + messageTemplate.slice(end);
    setMessageTemplate(nextText);
    window.requestAnimationFrame(() => {
      textarea.focus();
      const cursorPos = start + token.length;
      textarea.setSelectionRange(cursorPos, cursorPos);
    });
  };

  const handleExportCsv = () => {
    if (activeContacts.length === 0) {
      onShowToast('err', 'No hay contactos con teléfono válido para exportar en esta audiencia.');
      return;
    }
    const suffix =
      sourceMode === 'olga'
        ? `usuarios_olga_${segment}`
        : selectedCircunscripcion === 'TODAS'
          ? 'csv_whatsapp_todos'
          : `csv_whatsapp_${selectedCircunscripcion.toLowerCase().replace(/\s+/g, '_')}`;

    exportContactsToCsv(
      activeContacts.map((c) => ({
        nombre: c.nombre,
        email: c.email || '',
        telefono: formatPhoneDisplay(c.telefono) || c.telefonoOriginal,
        plan: c.plan || (sourceMode === 'csv' ? 'Externo CSV' : 'O.L.G.A.'),
        estado: c.circunscripcion || c.estado || 'Activo',
      })),
      `olga_whatsapp_${suffix}_${getParaguayDateKey()}.csv`
    );
    onShowToast('ok', `CSV exportado con ${activeContacts.length} contactos.`);
  };

  const handleGuardarCampanaEnCola = async () => {
    const cleanTemplate = messageTemplate.trim();
    if (!cleanTemplate) {
      const msg = 'Escribí el mensaje de WhatsApp antes de guardar la campaña.';
      setSaveFeedback({ kind: 'err', text: msg });
      onShowToast('err', msg);
      return;
    }
    if (activeContacts.length === 0) {
      const msg =
        sourceMode === 'olga'
          ? 'No hay usuarios con teléfono válido en el segmento seleccionado.'
          : 'Subí un archivo CSV con celulares válidos (o ajustá el filtro de circunscripción).';
      setSaveFeedback({ kind: 'err', text: msg });
      onShowToast('err', msg);
      return;
    }

    const safeDailyLimit = Math.max(1, Math.min(500, Math.round(Number(limiteDiario) || 50)));
    const safeMinPause = Math.max(5, Math.min(600, Math.round(Number(pausaMinSeg) || 45)));
    const safeMaxPause = Math.max(safeMinPause, Math.min(900, Math.round(Number(pausaMaxSeg) || 120)));

    const segLabel =
      segmentOptions.find((s) => s.id === segment)?.label || segment;
    const autoName =
      sourceMode === 'olga'
        ? `Difusión O.L.G.A. • ${segLabel}`
        : selectedCircunscripcion === 'TODAS'
          ? `Difusión CSV • ${csvFileName || 'Contactos'}`
          : `Difusión CSV • ${selectedCircunscripcion}`;
    const finalCampaignName = campaignName.trim() || autoName;
    const todayKey = getParaguayDateKey();

    setSavingCampaign(true);
    setSaveFeedback(null);
    setSavingProgressText('Creando campaña en Firestore...');

    try {
      const campanaRef = await addDoc(collection(db, 'difusion_whatsapp_campanas'), {
        nombre: finalCampaignName,
        estado: 'activa',
        origen: sourceMode === 'olga' ? 'usuarios_olga' : 'csv',
        segmento: sourceMode === 'olga' ? segment : 'csv_externo',
        circunscripcionFiltro: sourceMode === 'csv' ? selectedCircunscripcion : '',
        archivoCsvNombre: sourceMode === 'csv' ? csvFileName : '',
        mensajePlantilla: cleanTemplate,
        limiteDiario: safeDailyLimit,
        horarioInicio: horarioInicio || '09:00',
        horarioFin: horarioFin || '17:00',
        zonaHoraria: 'America/Asuncion',
        pausaMinSeg: safeMinPause,
        pausaMaxSeg: safeMaxPause,
        totalContactos: activeContacts.length,
        pendientesCount: activeContacts.length,
        enviadosTotal: 0,
        enviadosHoy: 0,
        fechaConteoHoy: todayKey,
        erroresCount: 0,
        apiEstado: 'pendiente_chip',
        creadoPorUid: auth?.currentUser?.uid || '',
        creadoPorEmail: auth?.currentUser?.email || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const CHUNK_SIZE = 400;
      let written = 0;
      for (let i = 0; i < activeContacts.length; i += CHUNK_SIZE) {
        const chunk = activeContacts.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        chunk.forEach((contact, idx) => {
          const itemRef = doc(collection(db, 'difusion_whatsapp_cola'));
          batch.set(itemRef, {
            campanaId: campanaRef.id,
            orden: i + idx + 1,
            nombre: contact.nombre,
            primerNombre: contact.primerNombre,
            telefono: contact.telefono,
            telefonoOriginal: contact.telefonoOriginal,
            localidad: contact.localidad || '',
            circunscripcion: contact.circunscripcion || '',
            mensajePersonalizado: interpolateWhatsAppMessage(cleanTemplate, contact),
            estado: 'pendiente',
            intentos: 0,
            ultimoError: '',
            enviadoAt: null,
            createdAt: serverTimestamp(),
          });
        });
        await batch.commit();
        written += chunk.length;
        setSavingProgressText(`Encolando ${written} / ${activeContacts.length} contactos...`);
      }

      setSelectedCampanaId(campanaRef.id);
      const okMsg = `Campaña "${finalCampaignName}" guardada en cola con ${activeContacts.length} contactos (${safeDailyLimit}/día).`;
      setSaveFeedback({ kind: 'ok', text: okMsg });
      onShowToast('ok', okMsg);
    } catch (err: unknown) {
      console.error('Error guardando campaña WhatsApp en Firestore:', err);
      const errMsg =
        err instanceof Error && err.message
          ? err.message
          : 'No se pudo guardar la campaña en Firestore.';
      setSaveFeedback({ kind: 'err', text: errMsg });
      onShowToast('err', errMsg);
    } finally {
      setSavingCampaign(false);
      setSavingProgressText('');
    }
  };

  const handleTogglePauseCampana = async () => {
    if (!activeCampana) return;
    const nextState = activeCampana.estado === 'pausada' ? 'activa' : 'pausada';
    setTogglingPause(true);
    try {
      await updateDoc(doc(db, 'difusion_whatsapp_campanas', activeCampana.id), {
        estado: nextState,
        updatedAt: serverTimestamp(),
      });
      onShowToast(
        'ok',
        nextState === 'pausada'
          ? 'Campaña pausada correctamente.'
          : 'Campaña reanudada y lista para envío.'
      );
    } catch (err: unknown) {
      console.error('Error actualizando estado de campaña:', err);
      onShowToast('err', 'No se pudo cambiar el estado de la campaña.');
    } finally {
      setTogglingPause(false);
    }
  };

  const handleMarcarEnviadoManualEnCola = async (item: ColaWhatsAppItemDoc) => {
    if (!activeCampana || item.estado === 'enviado') return;
    setUpdatingManualItemId(item.id);
    try {
      const todayKey = getParaguayDateKey();
      const sameDay = activeCampana.fechaConteoHoy === todayKey;

      await updateDoc(doc(db, 'difusion_whatsapp_cola', item.id), {
        estado: 'enviado',
        metodoEnvio: 'manual',
        enviadoAt: serverTimestamp(),
      });

      await updateDoc(doc(db, 'difusion_whatsapp_campanas', activeCampana.id), {
        pendientesCount: Math.max(0, activeCampana.pendientesCount - 1),
        enviadosTotal: increment(1),
        enviadosHoy: sameDay ? increment(1) : 1,
        fechaConteoHoy: todayKey,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.error('Error marcando contacto manual en cola:', err);
    } finally {
      setUpdatingManualItemId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* PASO 1: ORIGEN DE DESTINATARIOS */}
      <section className="bg-[#121214] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-2.5">
            <span className="w-6 h-6 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center justify-center shrink-0">
              1
            </span>
            <div>
              <h3 className="text-sm font-bold text-white">Origen de destinatarios</h3>
              <p className="text-[11px] text-gray-400">
                Elegí usuarios registrados en O.L.G.A. o subí un padrón CSV externo por circunscripción.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleExportCsv()}
            disabled={activeContacts.length === 0}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed text-gray-200 border border-white/10 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            <span>Exportar CSV ({activeContacts.length})</span>
          </button>
        </div>

        {/* Switch 2 botones: Usuarios O.L.G.A. vs Subir CSV externo */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setSourceMode('olga')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-3 ${
              sourceMode === 'olga'
                ? 'bg-emerald-500/15 border-emerald-500/50 text-white shadow-sm'
                : 'bg-[#09090b] border-white/10 text-gray-400 hover:border-white/20 hover:text-gray-200'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  sourceMode === 'olga'
                    ? 'bg-emerald-500/25 text-emerald-300'
                    : 'bg-white/5 text-gray-400'
                }`}
              >
                <Users className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold truncate">Usuarios de O.L.G.A.</p>
                <p className="text-[11px] text-gray-400 truncate">
                  {olgaPhoneContacts.length} con celular válido en este segmento
                </p>
              </div>
            </div>
            <span
              className={`text-[11px] font-mono px-2 py-0.5 rounded-md shrink-0 ${
                sourceMode === 'olga'
                  ? 'bg-emerald-500/25 text-emerald-200'
                  : 'bg-white/5 text-gray-400'
              }`}
            >
              {olgaPhoneContacts.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSourceMode('csv')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-3 ${
              sourceMode === 'csv'
                ? 'bg-emerald-500/15 border-emerald-500/50 text-white shadow-sm'
                : 'bg-[#09090b] border-white/10 text-gray-400 hover:border-white/20 hover:text-gray-200'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  sourceMode === 'csv'
                    ? 'bg-emerald-500/25 text-emerald-300'
                    : 'bg-white/5 text-gray-400'
                }`}
              >
                <FileSpreadsheet className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold truncate">Subir CSV externo</p>
                <p className="text-[11px] text-gray-400 truncate">
                  {csvContacts.length > 0
                    ? `${filteredCsvContacts.length} celulares listos (${csvFileName})`
                    : 'Ej: escribanos-paraguay-whatsapp-listo.csv'}
                </p>
              </div>
            </div>
            <span
              className={`text-[11px] font-mono px-2 py-0.5 rounded-md shrink-0 ${
                sourceMode === 'csv'
                  ? 'bg-emerald-500/25 text-emerald-200'
                  : 'bg-white/5 text-gray-400'
              }`}
            >
              {filteredCsvContacts.length}
            </span>
          </button>
        </div>

        {/* Contenido dinámico del Paso 1 */}
        {sourceMode === 'olga' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
              {segmentOptions.map((seg) => {
                const isActive = segment === seg.id;
                const count = segmentCounts[seg.id] ?? 0;
                return (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => setSegment(seg.id)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center justify-between sm:justify-start gap-2 border ${
                      isActive
                        ? 'bg-emerald-500/20 border-emerald-500/50 text-white'
                        : 'bg-[#09090b] border-white/10 text-gray-400 hover:text-white hover:border-white/20'
                    }`}
                  >
                    <span className="truncate">{seg.label}</span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md shrink-0 ${
                        isActive ? 'bg-emerald-500/30 text-emerald-100' : 'bg-white/5 text-gray-400'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#09090b] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs">
              <span className="text-gray-300 flex items-center gap-2">
                <Phone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  <strong className="text-white">{olgaPhoneContacts.length}</strong> contactos con teléfono WhatsApp válido en este segmento.
                </span>
              </span>
              <span className="text-[11px] text-gray-500 font-mono">Formato normalizado +595</span>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvUpload}
              className="hidden"
            />

            {csvContacts.length === 0 ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full border border-dashed border-emerald-500/35 hover:border-emerald-400/60 bg-emerald-500/[0.04] hover:bg-emerald-500/[0.08] rounded-2xl p-6 text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-2"
              >
                <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 flex items-center justify-center">
                  <Upload className="w-5 h-5" />
                </div>
                <p className="text-xs sm:text-sm font-bold text-white">
                  Hacé clic para subir un archivo .CSV de contactos
                </p>
                <p className="text-[11px] text-gray-400 max-w-lg">
                  Detecta automáticamente <code className="text-emerald-300">whatsapp_principal</code> (o{' '}
                  <code className="text-emerald-300">telefono</code>/<code className="text-emerald-300">whatsapp</code>),{' '}
                  <code className="text-emerald-300">nombre</code>, <code className="text-emerald-300">primer_nombre</code>,{' '}
                  <code className="text-emerald-300">localidad</code> y <code className="text-emerald-300">circunscripcion</code>.
                </p>
              </button>
            ) : (
              <div className="bg-[#09090b] border border-emerald-500/30 rounded-2xl p-3.5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 flex items-center justify-center shrink-0">
                      <FileSpreadsheet className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{csvFileName}</p>
                      <p className="text-[11px] text-emerald-300">
                        {csvContacts.length} celulares válidos cargados
                        {csvStats && csvStats.duplicatesRemoved > 0
                          ? ` • ${csvStats.duplicatesRemoved} duplicados limpiados`
                          : ''}
                        {csvStats && csvStats.invalidCount > 0
                          ? ` • ${csvStats.invalidCount} sin número válido`
                          : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-200 border border-white/10 text-[11px] font-semibold cursor-pointer"
                    >
                      Cambiar CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => handleClearCsv()}
                      className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-300 border border-red-500/20 cursor-pointer"
                      title="Quitar CSV"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Filtro por circunscripción */}
                {csvCircunscripciones.length > 0 && (
                  <div className="pt-2.5 border-t border-white/10 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
                        <Filter className="w-3 h-3 text-emerald-400" />
                        Filtrar por circunscripción (envío por zonas)
                      </span>
                      <span className="text-[11px] font-mono text-emerald-300">
                        {filteredCsvContacts.length} seleccionados
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
                      <button
                        type="button"
                        onClick={() => setSelectedCircunscripcion('TODAS')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                          selectedCircunscripcion === 'TODAS'
                            ? 'bg-emerald-500/25 border-emerald-400/60 text-white'
                            : 'bg-[#121214] border-white/10 text-gray-400 hover:text-white'
                        }`}
                      >
                        Todas ({csvContacts.length})
                      </button>
                      {csvCircunscripciones.map((circ) => {
                        const isSel = selectedCircunscripcion === circ;
                        return (
                          <button
                            key={circ}
                            type="button"
                            onClick={() => setSelectedCircunscripcion(circ)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                              isSel
                                ? 'bg-emerald-500/25 border-emerald-400/60 text-white'
                                : 'bg-[#121214] border-white/10 text-gray-400 hover:text-white'
                            }`}
                          >
                            {circ} ({circunscripcionCounts[circ] || 0})
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {csvError && (
              <div className="rounded-xl px-3.5 py-2.5 text-xs bg-red-500/10 border border-red-500/30 text-red-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{csvError}</span>
              </div>
            )}
          </div>
        )}
      </section>

      {/* PASO 2: MENSAJE Y VISTA PREVIA EN VIVO */}
      <section className="bg-[#121214] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2.5 border-b border-white/10 pb-3.5">
          <span className="w-6 h-6 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center justify-center shrink-0">
            2
          </span>
          <div>
            <h3 className="text-sm font-bold text-white">Mensaje y Vista Previa</h3>
            <p className="text-[11px] text-gray-400">
              Elegí una plantilla, insertá variables dinámicas y verificá cómo le llegará al primer contacto.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Izquierda: Editor y plantillas */}
          <div className="lg:col-span-7 space-y-3.5">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2">
                Plantillas rápidas de WhatsApp
              </label>
              <div className="flex flex-wrap gap-2">
                {WHATSAPP_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setMessageTemplate(tpl.mensaje);
                      setCampaignName(tpl.defaultCampaignName);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-[#09090b] hover:bg-emerald-500/10 border border-white/10 hover:border-emerald-500/40 text-[11px] font-semibold text-gray-200 transition-colors cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <Sparkles className="w-3 h-3 text-emerald-400 shrink-0" />
                    <span>{tpl.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <label className="text-[10px] font-bold uppercase tracking-widest text-gray-400">
                  Insertar variables clicables
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {VARIABLE_CHIPS.map((chip) => (
                    <button
                      key={chip.token}
                      type="button"
                      onClick={() => handleInsertVariable(chip.token)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[11px] font-mono font-semibold text-emerald-200 transition-colors cursor-pointer"
                    >
                      + {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                ref={messageTextareaRef}
                rows={7}
                value={messageTemplate}
                onChange={(e) => setMessageTemplate(e.target.value)}
                placeholder="Escribí el mensaje para WhatsApp usando {primer_nombre}, {nombre} y {localidad}..."
                className="w-full bg-[#09090b] border border-white/10 rounded-xl px-3.5 py-3 text-xs sm:text-[13px] text-gray-100 placeholder-gray-500 focus:outline-none focus:border-emerald-500 transition-colors resize-y leading-relaxed"
              />
            </div>
          </div>

          {/* Derecha: Vista previa estilo burbuja de WhatsApp */}
          <div className="lg:col-span-5 flex flex-col">
            <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2">
              Vista previa en vivo (primer contacto)
            </label>
            <div className="flex-1 rounded-2xl border border-white/10 overflow-hidden bg-[#0b141a] flex flex-col shadow-lg">
              {/* Cabecera tipo WhatsApp */}
              <div className="bg-[#202c33] px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-white/5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-emerald-600/30 border border-emerald-400/30 text-emerald-200 text-xs font-bold flex items-center justify-center shrink-0">
                    {(firstPreviewContact.nombre || firstPreviewContact.primerNombre || 'E')
                      .charAt(0)
                      .toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">
                      {firstPreviewContact.nombre}
                    </p>
                    <p className="text-[10px] text-gray-300 font-mono truncate">
                      {formatPhoneDisplay(firstPreviewContact.telefono)}
                      {firstPreviewContact.localidad ? ` • ${firstPreviewContact.localidad}` : ''}
                    </p>
                  </div>
                </div>
                {firstPreviewContact.circunscripcion && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-gray-200 shrink-0 inline-flex items-center gap-1">
                    <MapPin className="w-2.5 h-2.5 text-emerald-300" />
                    {firstPreviewContact.circunscripcion}
                  </span>
                )}
              </div>

              {/* Área de chat con burbuja saliente */}
              <div className="p-4 flex-1 flex flex-col justify-end bg-[radial-gradient(circle_at_top_right,rgba(16,185,129,0.06),transparent_55%)]">
                <div className="ml-auto max-w-[94%] bg-[#005c4b] text-[#e9edef] rounded-2xl rounded-tr-sm px-3.5 py-2.5 shadow-md space-y-1.5">
                  <p className="text-xs leading-relaxed whitespace-pre-line break-words">
                    {livePreviewMessage || 'Escribí un mensaje para ver cómo se verá en WhatsApp...'}
                  </p>
                  <div className="flex items-center justify-end gap-1 text-[10px] text-emerald-200/75">
                    <span>09:15</span>
                    <CheckCheck className="w-3.5 h-3.5 text-sky-300" />
                  </div>
                </div>
                {activeContacts.length === 0 && (
                  <p className="text-[10px] text-gray-500 text-center mt-3">
                    Ejemplo ilustrativo. Seleccioná una audiencia o subí un CSV para previsualizar datos reales.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* PASO 3: ENVÍO CONTROLADO (ANTI-BLOQUEO) Y COLA FIRESTORE */}
      <section className="bg-[#121214] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-2.5">
            <span className="w-6 h-6 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center justify-center shrink-0">
              3
            </span>
            <div>
              <h3 className="text-sm font-bold text-white">Envío controlado (anti-bloqueo) y cola Firestore</h3>
              <p className="text-[11px] text-gray-400">
                Guardá la campaña en cola para que el servidor de GCP envíe automáticamente respetando cupos y horarios.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 rounded-lg font-medium self-start sm:self-auto">
            <ShieldCheck className="w-3.5 h-3.5" />
            Protección anti-bloqueo activa
          </span>
        </div>

        {/* Parámetros visibles y simples */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-[#09090b] border border-white/10 rounded-xl p-3 space-y-1.5">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400">
              Nombre de campaña (opcional)
            </label>
            <input
              type="text"
              value={campaignName}
              onChange={(e) => setCampaignName(e.target.value)}
              placeholder="Ej: Difusión Alto Paraná"
              className="w-full h-9 bg-[#121214] border border-white/10 rounded-lg px-2.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="bg-[#09090b] border border-white/10 rounded-xl p-3 space-y-1.5">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400">
              Límite diario (mensajes/día)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={500}
                value={limiteDiario}
                onChange={(e) => setLimiteDiario(Math.max(1, Number(e.target.value) || 50))}
                className="w-full h-9 bg-[#121214] border border-white/10 rounded-lg px-2.5 text-xs font-mono font-bold text-white focus:outline-none focus:border-emerald-500"
              />
              <span className="text-[11px] text-gray-400 shrink-0">/ día</span>
            </div>
          </div>

          <div className="bg-[#09090b] border border-white/10 rounded-xl p-3 space-y-1.5">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 flex items-center gap-1">
              <Clock className="w-3 h-3 text-emerald-400" />
              Horario Paraguay (PYT)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="time"
                value={horarioInicio}
                onChange={(e) => setHorarioInicio(e.target.value)}
                className="w-full h-9 bg-[#121214] border border-white/10 rounded-lg px-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
              />
              <span className="text-[11px] text-gray-500">a</span>
              <input
                type="time"
                value={horarioFin}
                onChange={(e) => setHorarioFin(e.target.value)}
                className="w-full h-9 bg-[#121214] border border-white/10 rounded-lg px-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="bg-[#09090b] border border-white/10 rounded-xl p-3 space-y-1.5">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400">
              Pausa aleatoria (segundos)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={5}
                max={600}
                value={pausaMinSeg}
                onChange={(e) => setPausaMinSeg(Math.max(5, Number(e.target.value) || 45))}
                className="w-full h-9 bg-[#121214] border border-white/10 rounded-lg px-2 text-xs font-mono text-white text-center focus:outline-none focus:border-emerald-500"
              />
              <span className="text-[11px] text-gray-500">a</span>
              <input
                type="number"
                min={10}
                max={900}
                value={pausaMaxSeg}
                onChange={(e) => setPausaMaxSeg(Math.max(10, Number(e.target.value) || 120))}
                className="w-full h-9 bg-[#121214] border border-white/10 rounded-lg px-2 text-xs font-mono text-white text-center focus:outline-none focus:border-emerald-500"
              />
              <span className="text-[11px] text-gray-400 shrink-0">seg</span>
            </div>
          </div>
        </div>

        {/* Botón principal verde */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="text-xs text-gray-400">
            Se encolarán <strong className="text-white">{activeContacts.length}</strong> contactos en{' '}
            <code className="text-emerald-300 font-mono text-[11px]">difusion_whatsapp_cola</code> listos para el worker de GCP.
          </div>

          <button
            type="button"
            disabled={savingCampaign || activeContacts.length === 0 || !messageTemplate.trim()}
            onClick={() => handleGuardarCampanaEnCola()}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold shadow-lg shadow-emerald-950/50 transition-all inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            {savingCampaign ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{savingProgressText || 'Guardando cola...'}</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                <span>Guardar campaña en cola ({limiteDiario}/día)</span>
              </>
            )}
          </button>
        </div>

        {saveFeedback && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs border flex items-center gap-2 ${
              saveFeedback.kind === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                : 'bg-red-500/10 border-red-500/30 text-red-200'
            }`}
          >
            {saveFeedback.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            )}
            <span>{saveFeedback.text}</span>
          </div>
        )}
      </section>

      {/* MINI TABLERO DE SEGUIMIENTO DEBAJO */}
      <section className="bg-[#121214] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-emerald-400" />
                Tablero de Seguimiento — Cola WhatsApp
              </h3>
              {activeCampana?.apiEstado === 'conectada' ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  <Wifi className="w-3 h-3" />
                  API: Conectada
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/35">
                  <WifiOff className="w-3 h-3" />
                  API: Pendiente vincular chip +595
                </span>
              )}
            </div>
            <p className="text-[11px] text-gray-400">
              {activeCampana
                ? `Campaña activa: ${activeCampana.nombre} • Horario ${activeCampana.horarioInicio}–${activeCampana.horarioFin} PY • Pausa ${activeCampana.pausaMinSeg}–${activeCampana.pausaMaxSeg}s`
                : 'Aún no hay campañas en cola en Firestore. Podés guardar una arriba o enviar 1 a 1 abajo.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {campanas.length > 1 && (
              <select
                value={selectedCampanaId}
                onChange={(e) => setSelectedCampanaId(e.target.value)}
                className="h-9 bg-[#09090b] border border-white/10 rounded-xl px-3 text-xs text-gray-200 focus:outline-none focus:border-emerald-500"
              >
                {campanas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre} ({c.pendientesCount} pend.)
                  </option>
                ))}
              </select>
            )}

            {activeCampana && (
              <button
                type="button"
                disabled={togglingPause}
                onClick={() => handleTogglePauseCampana()}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  activeCampana.estado === 'pausada'
                    ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border-emerald-500/40'
                    : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border-amber-500/35'
                }`}
              >
                {activeCampana.estado === 'pausada' ? (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    <span>Reanudar campaña</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    <span>Pausar campaña</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {campanasError && (
          <div className="rounded-xl px-3.5 py-2.5 text-xs bg-red-500/10 border border-red-500/30 text-red-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{campanasError}</span>
          </div>
        )}

        {/* 4 Tarjetas compactas KPI */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-[#09090b] border border-white/10 rounded-xl p-3.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Pendientes</p>
            <p className="text-xl sm:text-2xl font-bold text-amber-300 font-mono mt-1">
              {loadingCampanas ? '...' : dashboardStats.pendientes}
            </p>
            <p className="text-[10px] text-gray-500 mt-0.5">
              {activeCampana?.estado === 'pausada' ? 'Campaña pausada' : 'En espera de envío'}
            </p>
          </div>

          <div className="bg-[#09090b] border border-white/10 rounded-xl p-3.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">
              Enviados hoy / {dashboardStats.limiteDiario}
            </p>
            <p className="text-xl sm:text-2xl font-bold text-emerald-300 font-mono mt-1">
              {loadingCampanas ? '...' : `${dashboardStats.enviadosHoy} / ${dashboardStats.limiteDiario}`}
            </p>
            <p className="text-[10px] text-gray-500 mt-0.5">Cupo diario anti-bloqueo</p>
          </div>

          <div className="bg-[#09090b] border border-white/10 rounded-xl p-3.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Total enviados</p>
            <p className="text-xl sm:text-2xl font-bold text-white font-mono mt-1">
              {loadingCampanas ? '...' : dashboardStats.totalEnviados}
            </p>
            <p className="text-[10px] text-gray-500 mt-0.5">Automáticos y manuales</p>
          </div>

          <div className="bg-[#09090b] border border-white/10 rounded-xl p-3.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Errores</p>
            <p
              className={`text-xl sm:text-2xl font-bold font-mono mt-1 ${
                dashboardStats.errores > 0 ? 'text-red-400' : 'text-gray-300'
              }`}
            >
              {loadingCampanas ? '...' : dashboardStats.errores}
            </p>
            <p className="text-[10px] text-gray-500 mt-0.5">Rebotes o sin WhatsApp</p>
          </div>
        </div>

        {/* Listado de los próximos contactos con envío manual 1 a 1 */}
        <div className="bg-[#09090b] border border-white/10 rounded-xl overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-white">
              {upcomingQueueContacts.length > 0
                ? `Próximos contactos en cola (${upcomingQueueContacts.length})`
                : `Próximos contactos de la audiencia actual (${Math.min(activeContacts.length, 25)} de ${activeContacts.length})`}
            </p>
            <span className="text-[11px] text-gray-400">
              Envío manual 1 a 1 vía <code className="font-mono text-emerald-300">wa.me</code> con mensaje personalizado
            </span>
          </div>

          {loadingCola ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-gray-400">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
              <span>Cargando cola de contactos...</span>
            </div>
          ) : upcomingQueueContacts.length > 0 ? (
            <div className="divide-y divide-white/5 max-h-72 overflow-y-auto scrollbar-thin scrollbar-thumb-gray-800">
              {upcomingQueueContacts.map((item) => {
                const isSent = item.estado === 'enviado';
                const waUrl = `https://wa.me/${item.telefono}?text=${encodeURIComponent(
                  item.mensajePersonalizado
                )}`;
                return (
                  <div
                    key={item.id}
                    className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-white/[0.02]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[10px] font-mono text-gray-500">#{item.orden}</span>
                        <p className="text-xs font-semibold text-gray-100 truncate">{item.nombre}</p>
                        {item.circunscripcion && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-gray-400">
                            {item.circunscripcion}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-gray-500 font-mono mt-0.5 truncate">
                        {formatPhoneDisplay(item.telefono)}
                        {item.localidad ? ` • ${item.localidad}` : ''}
                      </p>
                    </div>

                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        if (!isSent && updatingManualItemId !== item.id) {
                          handleMarcarEnviadoManualEnCola(item);
                        }
                      }}
                      className={`min-h-[34px] px-3 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors shrink-0 border ${
                        isSent
                          ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'
                          : 'bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border-emerald-500/35'
                      }`}
                    >
                      {isSent ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Enviado ✓</span>
                        </>
                      ) : (
                        <>
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Enviar manual 1 a 1</span>
                        </>
                      )}
                    </a>
                  </div>
                );
              })}
            </div>
          ) : activeContacts.length > 0 ? (
            <div className="divide-y divide-white/5 max-h-72 overflow-y-auto scrollbar-thin scrollbar-thumb-gray-800">
              {activeContacts.slice(0, 25).map((contact, idx) => {
                const personalized = interpolateWhatsAppMessage(messageTemplate, contact);
                const waUrl = `https://wa.me/${contact.telefono}?text=${encodeURIComponent(personalized)}`;
                const isSent = manualSentLocalIds.includes(contact.id);
                return (
                  <div
                    key={contact.id}
                    className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-white/[0.02]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[10px] font-mono text-gray-500">#{idx + 1}</span>
                        <p className="text-xs font-semibold text-gray-100 truncate">{contact.nombre}</p>
                        {contact.circunscripcion && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-gray-400">
                            {contact.circunscripcion}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-gray-500 font-mono mt-0.5 truncate">
                        {formatPhoneDisplay(contact.telefono)}
                        {contact.localidad ? ` • ${contact.localidad}` : ''}
                      </p>
                    </div>

                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        if (!messageTemplate.trim()) {
                          e.preventDefault();
                          onShowToast('err', 'Escribí un mensaje antes de abrir WhatsApp.');
                          return;
                        }
                        setManualSentLocalIds((prev) =>
                          prev.includes(contact.id) ? prev : [...prev, contact.id]
                        );
                      }}
                      className={`min-h-[34px] px-3 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors shrink-0 border ${
                        isSent
                          ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'
                          : 'bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border-emerald-500/35'
                      }`}
                    >
                      {isSent ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Enviado ✓</span>
                        </>
                      ) : (
                        <>
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Enviar manual 1 a 1</span>
                        </>
                      )}
                    </a>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-8 px-4 text-center text-xs text-gray-500">
              Seleccioná un segmento con teléfonos o subí un CSV para ver los contactos y probar envíos manuales 1 a 1.
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
