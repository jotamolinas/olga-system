import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellOff,
  Check,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  Mail,
  Megaphone,
  MessageCircle,
  Sparkles,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { db } from '../services/auth';
import {
  exportContactsToCsv,
  extractPrimerNombre,
  isValidEmail,
  parseEmailsFromCsv,
  type ParsedEmailContact,
} from '../utils/notificationsCsv';
import { WhatsAppBroadcastTab } from './WhatsAppBroadcastTab';

export type CampaignSegment = 'all' | 'plan_full' | 'active' | 'trial' | 'expired' | 'cortesia';
export type AnnouncementType = 'informativo' | 'importante' | 'novedad' | 'mantenimiento' | 'promocion';
export type CenterTab = 'interna' | 'email' | 'whatsapp';

export interface AnnouncementViewer {
  uid: string;
  nombre: string;
  email: string;
  vistoEn: string;
}

export interface AnnouncementHistoryItem {
  announcementId: string;
  title: string;
  message: string;
  type: AnnouncementType;
  targetSegment: CampaignSegment;
  targetCount?: number;
  sentAt: string;
}

export interface GlobalAnnouncementDoc {
  active: boolean;
  announcementId?: string;
  title: string;
  message: string;
  type: AnnouncementType;
  targetSegment: CampaignSegment;
  vistoPor?: AnnouncementViewer[];
  historialReciente?: AnnouncementHistoryItem[];
  updatedAt?: unknown;
}

export interface NotificationRecipientUser {
  id: string;
  email: string;
  telefono: string;
  nombre: string;
  displayName?: string;
  razonSocial: string;
  plan: string;
  estadoSuscripcion: 'activo' | 'prueba' | 'pendiente' | 'vencido';
  categoriaCuenta: 'cliente' | 'cortesia' | 'equipo';
  raw?: Record<string, unknown>;
}

export const SEGMENT_OPTIONS: { id: CampaignSegment; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'plan_full', label: 'Plan Full' },
  { id: 'active', label: 'Clientes Activos' },
  { id: 'trial', label: 'Solo Prueba / Gratis' },
  { id: 'expired', label: 'Vencidos' },
  { id: 'cortesia', label: 'Cortesía / Equipo' },
];

export const ANNOUNCEMENT_TYPE_LABELS: Record<AnnouncementType, string> = {
  informativo: 'Informativo',
  importante: 'Urgente / Vencimiento',
  novedad: 'Novedad',
  mantenimiento: 'Mantenimiento',
  promocion: 'Promoción',
};

const INTERNAL_BANNER_TYPES: {
  id: AnnouncementType;
  label: string;
  badgeText: string;
  activeCls: string;
  defaultTitle: string;
  defaultMessage: string;
}[] = [
  {
    id: 'informativo',
    label: 'Informativo',
    badgeText: 'Informativo',
    activeCls: 'bg-slate-200/15 border-slate-300/50 text-white',
    defaultTitle: 'Aviso informativo de O.L.G.A.',
    defaultMessage:
      'Les compartimos una actualización operativa en su consola O.L.G.A. Todos sus comprobantes, pagarés y documentos continúan disponibles con normalidad.',
  },
  {
    id: 'novedad',
    label: 'Novedad',
    badgeText: 'Novedad',
    activeCls: 'bg-blue-500/20 border-blue-400/55 text-blue-100',
    defaultTitle: 'Nueva mejora disponible en tu consola O.L.G.A.',
    defaultMessage:
      'Ya se encuentra habilitada una nueva actualización en tu plataforma para agilizar la gestión diaria de tu negocio o estudio. Ingresá al módulo correspondiente para probarla hoy.',
  },
  {
    id: 'importante',
    label: 'Urgente / Vencimiento',
    badgeText: 'Importante',
    activeCls: 'bg-amber-500/20 border-amber-400/55 text-amber-100',
    defaultTitle: 'Recordatorio urgente de renovación y continuidad de tu plan',
    defaultMessage:
      'Te pedimos verificar la vigencia de tu suscripción en el módulo de Configuración para evitar interrupciones en tus módulos habilitados. Si ya realizaste el pago, adjuntá tu comprobante para la aprobación inmediata.',
  },
];

const EMAIL_CAMPAIGN_TEMPLATES: {
  id: string;
  label: string;
  asunto: string;
  cuerpo: string;
}[] = [
  {
    id: 'novedades',
    label: 'Novedades y Actualizaciones',
    asunto: 'Novedades en O.L.G.A. — Nuevas mejoras para tu negocio o estudio',
    cuerpo:
      'Hola,\n\nTe saluda el equipo de O.L.G.A.\n\nQueremos contarte que lanzamos nuevas mejoras en Facturación Electrónica SIFEN, Cobranzas y Recibos, Pagaré Fácil, gestión de documentos y asistencia con IA para agilizar el trabajo diario de tu negocio o estudio.\n\nIngresá hoy a tu consola en https://olgatech.com.py para probar las últimas funciones.\n\nAnte cualquier consulta, respondé directamente a este correo.\n\nSaludos cordiales,\nEquipo O.L.G.A.\nsoporte@olgatech.com.py',
  },
  {
    id: 'rescate_vencidos',
    label: 'Rescate de Vencidos',
    asunto: 'Reactivá tu cuenta en O.L.G.A. con un beneficio especial',
    cuerpo:
      'Hola,\n\nTe escribimos desde el equipo de O.L.G.A.\n\nVimos que tu período de acceso finalizó recientemente y todos tus registros, clientes y documentos continúan resguardados. Queremos invitarte a reactivar tu cuenta esta semana con una condición preferencial para que retomes Facturación Electrónica SIFEN, Cobranzas y Recibos, Pagaré Fácil y asistencia con IA en tu negocio o estudio.\n\nRespondé a este correo indicándonos el plan de tu interés y te lo habilitamos al instante.\n\nSaludos cordiales,\nEquipo O.L.G.A.\nsoporte@olgatech.com.py',
  },
  {
    id: 'cierre_prueba',
    label: 'Cierre de Prueba',
    asunto: 'Últimos días de prueba en O.L.G.A. — Activá tu plan con beneficio',
    cuerpo:
      'Hola,\n\nEsperamos que estés aprovechando tu prueba gratuita en O.L.G.A.\n\nAntes de que finalice tu período de evaluación, queremos ofrecerte un beneficio de bienvenida para activar Plan Básico, Pro o Full hoy mismo y seguir operando Cobranzas y Recibos, Pagaré Fácil, documentos, Facturación Electrónica SIFEN y asistencia con IA en tu negocio o estudio sin pausas.\n\nRespondé a este correo y te compartimos los datos de activación.\n\nSaludos cordiales,\nEquipo O.L.G.A.\nsoporte@olgatech.com.py',
  },
  {
    id: 'promo_upgrade',
    label: 'Promo Upgrade',
    asunto: 'Potenciá tu negocio o estudio con Facturación SIFEN, Pagaré Fácil e IA en O.L.G.A.',
    cuerpo:
      'Hola,\n\nGracias por formar parte de O.L.G.A.\n\nTenemos una promoción exclusiva de upgrade al Plan Empresa / Plan Full para que desbloquees más capacidad de Facturación Electrónica SIFEN, Cobranzas y Recibos, Pagaré Fácil, generación de documentos y asistencia con IA para todo tu negocio o estudio con tarifa preferencial.\n\nRespondé a este correo si querés que actualicemos tu plan hoy mismo.\n\nSaludos cordiales,\nEquipo O.L.G.A.\nsoporte@olgatech.com.py',
  },
];

const cleanResidualPlaceholders = (text: string): string =>
  text
    .replace(/\{[^{}]*\}/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([!?,.:;])/g, '$1')
    .replace(/([¡¿])[ \t]+/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .trim();

const formatEmailTextForRecipients = (
  rawText: string,
  recipients: ParsedEmailContact[]
): string => {
  if (!rawText) return '';
  let result = rawText;

  if (recipients.length === 1) {
    const onlyRecipient = recipients[0];
    const resolvedName = (onlyRecipient.primerNombre || onlyRecipient.nombre || '').trim() || 'colega';
    result = result
      .replace(/\{\s*primer_nombre\s*\}/gi, resolvedName)
      .replace(/\{\s*nombre\s*\}/gi, (onlyRecipient.nombre || resolvedName).trim());
  } else {
    result = result
      .replace(/¡\s*Hola\s*\{\s*(?:primer_)?nombre\s*\}\s*!/gi, '¡Hola!')
      .replace(/\bHola\s*\{\s*(?:primer_)?nombre\s*\}\s*([!,.:]?)/gi, (_m, punct: string) => `Hola${punct || ''}`)
      .replace(/\{\s*(?:primer_)?nombre\s*\}/gi, 'colega');
  }

  return cleanResidualPlaceholders(result);
};

interface NotificationsCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  registeredUsers: NotificationRecipientUser[];
  liveAnnouncement: GlobalAnnouncementDoc | null;
  announcementHistory: AnnouncementHistoryItem[];
  formatWhatsAppNumber: (tel: string) => string;
  onShowToast: (kind: 'ok' | 'err', text: string) => void;
}

export const NotificationsCenterModal: React.FC<NotificationsCenterModalProps> = ({
  isOpen,
  onClose,
  registeredUsers,
  liveAnnouncement,
  announcementHistory,
  formatWhatsAppNumber,
  onShowToast,
}) => {
  const [activeTab, setActiveTab] = useState<CenterTab>('interna');

  // --- ESTADO PESTAÑA 1: NOTIFICACIÓN INTERNA ---
  const [internalSegment, setInternalSegment] = useState<CampaignSegment>('all');
  const [announcementType, setAnnouncementType] = useState<AnnouncementType>('informativo');
  const [announcementTitle, setAnnouncementTitle] = useState<string>(
    INTERNAL_BANNER_TYPES[0].defaultTitle
  );
  const [announcementMessage, setAnnouncementMessage] = useState<string>(
    INTERNAL_BANNER_TYPES[0].defaultMessage
  );
  const [publishingAnnouncement, setPublishingAnnouncement] = useState<boolean>(false);
  const [announcementFeedback, setAnnouncementFeedback] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [showViewersList, setShowViewersList] = useState<boolean>(false);
  const [showHistoryList, setShowHistoryList] = useState<boolean>(false);

  // --- ESTADO PESTAÑA 2: EMAIL ---
  const [emailSourceMode, setEmailSourceMode] = useState<'olga' | 'csv'>('olga');
  const [emailSegment, setEmailSegment] = useState<CampaignSegment>('all');
  const [emailCsvFileName, setEmailCsvFileName] = useState<string>('');
  const [emailCsvContacts, setEmailCsvContacts] = useState<ParsedEmailContact[]>([]);
  const [emailCsvStats, setEmailCsvStats] = useState<{
    totalRows: number;
    duplicatesRemoved: number;
    invalidCount: number;
  } | null>(null);
  const [emailCsvError, setEmailCsvError] = useState<string | null>(null);
  const emailFileInputRef = useRef<HTMLInputElement | null>(null);

  const [emailSubject, setEmailSubject] = useState<string>(EMAIL_CAMPAIGN_TEMPLATES[0].asunto);
  const [emailBody, setEmailBody] = useState<string>(EMAIL_CAMPAIGN_TEMPLATES[0].cuerpo);
  const [emailsCopiedCount, setEmailsCopiedCount] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setAnnouncementFeedback(null);

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  const filterUsersBySegment = useCallback(
    (segment: CampaignSegment): NotificationRecipientUser[] => {
      switch (segment) {
        case 'plan_full':
          return registeredUsers.filter(
            (u) =>
              String(u.plan || '').toLowerCase().includes('full') &&
              u.estadoSuscripcion !== 'vencido'
          );
        case 'active':
          return registeredUsers.filter(
            (u) => u.categoriaCuenta === 'cliente' && u.estadoSuscripcion === 'activo'
          );
        case 'trial':
          return registeredUsers.filter(
            (u) => u.categoriaCuenta === 'cliente' && u.estadoSuscripcion === 'prueba'
          );
        case 'expired':
          return registeredUsers.filter((u) => u.estadoSuscripcion === 'vencido');
        case 'cortesia':
          return registeredUsers.filter(
            (u) => u.categoriaCuenta === 'cortesia' || u.categoriaCuenta === 'equipo'
          );
        case 'all':
        default:
          return registeredUsers;
      }
    },
    [registeredUsers]
  );

  const segmentCounts = useMemo<Record<CampaignSegment, number>>(
    () => ({
      all: registeredUsers.length,
      plan_full: filterUsersBySegment('plan_full').length,
      active: filterUsersBySegment('active').length,
      trial: filterUsersBySegment('trial').length,
      expired: filterUsersBySegment('expired').length,
      cortesia: filterUsersBySegment('cortesia').length,
    }),
    [registeredUsers.length, filterUsersBySegment]
  );

  // Destinatarios Email desde Usuarios O.L.G.A.
  const olgaEmailContacts = useMemo<ParsedEmailContact[]>(() => {
    const users = filterUsersBySegment(emailSegment);
    const seen = new Set<string>();
    const list: ParsedEmailContact[] = [];

    users.forEach((u) => {
      const mail = (u.email || '').trim();
      const key = mail.toLowerCase();
      if (!isValidEmail(mail) || seen.has(key)) return;
      seen.add(key);

      const nombre = (u.nombre || u.displayName || u.razonSocial || mail.split('@')[0]).trim();
      list.push({
        id: u.id,
        nombre,
        primerNombre: extractPrimerNombre(nombre),
        email: mail,
        telefono: (u.telefono || '').trim(),
        plan: u.plan || 'Prueba Gratuita',
        estado: u.estadoSuscripcion || 'activo',
      });
    });

    return list;
  }, [filterUsersBySegment, emailSegment]);

  // Todos los contactos del segmento actual (para exportar CSV completo del segmento en O.L.G.A.)
  const olgaSegmentExportRows = useMemo(() => {
    const users = filterUsersBySegment(emailSegment);
    return users.map((u) => ({
      nombre: (u.nombre || u.displayName || u.razonSocial || '').trim(),
      email: (u.email || '').trim(),
      telefono: (u.telefono || '').trim(),
      plan: u.plan || 'Prueba Gratuita',
      estado: u.estadoSuscripcion || 'activo',
    }));
  }, [filterUsersBySegment, emailSegment]);

  const activeEmailContacts = emailSourceMode === 'olga' ? olgaEmailContacts : emailCsvContacts;
  const activeEmailList = useMemo(
    () => activeEmailContacts.map((c) => c.email),
    [activeEmailContacts]
  );

  // --- ACCIONES PESTAÑA 1: NOTIFICACIÓN INTERNA ---
  const handlePublicarAviso = async () => {
    const cleanTitle = announcementTitle.trim();
    const cleanMessage = announcementMessage.trim();
    if (!cleanTitle || !cleanMessage) {
      const msg = 'Ingresá un título y un mensaje antes de publicar el aviso.';
      setAnnouncementFeedback({ kind: 'err', text: msg });
      onShowToast('err', msg);
      return;
    }

    setPublishingAnnouncement(true);
    setAnnouncementFeedback(null);
    const segmentLabel =
      SEGMENT_OPTIONS.find((s) => s.id === internalSegment)?.label || internalSegment;
    const targetCount = segmentCounts[internalSegment] ?? 0;
    const announcementId = String(Date.now());
    const newEntry: AnnouncementHistoryItem = {
      announcementId,
      title: cleanTitle,
      message: cleanMessage,
      type: announcementType,
      targetSegment: internalSegment,
      targetCount,
      sentAt: new Date().toISOString(),
    };
    const nextHistory = [
      newEntry,
      ...announcementHistory.filter((item) => item.announcementId !== announcementId),
    ].slice(0, 10);

    try {
      await setDoc(doc(db, 'system_config', 'global_announcement'), {
        active: true,
        announcementId,
        title: cleanTitle,
        message: cleanMessage,
        type: announcementType,
        targetSegment: internalSegment,
        vistoPor: [],
        historialReciente: nextHistory,
        updatedAt: serverTimestamp(),
      });
      setShowViewersList(false);
      const okMsg = `Aviso publicado en plataforma para ${targetCount} ${
        targetCount === 1 ? 'usuario' : 'usuarios'
      } (${segmentLabel}).`;
      setAnnouncementFeedback({ kind: 'ok', text: okMsg });
      onShowToast('ok', okMsg);
    } catch (err: unknown) {
      console.error('Error al publicar aviso global:', err);
      const errMsg =
        err instanceof Error && err.message
          ? err.message
          : 'No se pudo publicar la notificación en Firestore.';
      setAnnouncementFeedback({ kind: 'err', text: errMsg });
      onShowToast('err', errMsg);
    } finally {
      setPublishingAnnouncement(false);
    }
  };

  const handleDesactivarAviso = async () => {
    setPublishingAnnouncement(true);
    setAnnouncementFeedback(null);
    try {
      await setDoc(
        doc(db, 'system_config', 'global_announcement'),
        {
          active: false,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setShowViewersList(false);
      const okMsg = 'Aviso activo desactivado correctamente.';
      setAnnouncementFeedback({ kind: 'ok', text: okMsg });
      onShowToast('ok', okMsg);
    } catch (err: unknown) {
      console.error('Error al desactivar aviso global:', err);
      const errMsg =
        err instanceof Error && err.message ? err.message : 'No se pudo desactivar el aviso.';
      setAnnouncementFeedback({ kind: 'err', text: errMsg });
      onShowToast('err', errMsg);
    } finally {
      setPublishingAnnouncement(false);
    }
  };

  // --- ACCIONES PESTAÑA 2: EMAIL ---
  const handleEmailCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setEmailCsvError(null);

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = typeof reader.result === 'string' ? reader.result : '';
        const parsed = parseEmailsFromCsv(text);
        setEmailCsvFileName(file.name);
        setEmailCsvContacts(parsed.contacts);
        setEmailCsvStats({
          totalRows: parsed.totalRows,
          duplicatesRemoved: parsed.duplicatesRemoved,
          invalidCount: parsed.invalidCount,
        });

        if (parsed.contacts.length === 0) {
          setEmailCsvError(
            'No se encontraron correos válidos en el CSV. Verificá que exista una columna email o correo.'
          );
        } else {
          onShowToast('ok', `CSV cargado: ${parsed.contacts.length} emails válidos únicos.`);
        }
      } catch (err) {
        console.error('Error parseando CSV Email:', err);
        setEmailCsvError('No se pudo leer el archivo CSV seleccionado.');
      }
    };
    reader.onerror = () => {
      setEmailCsvError('Ocurrió un error al leer el archivo CSV.');
    };
    reader.readAsText(file, 'UTF-8');
    e.target.value = '';
  };

  const handleClearEmailCsv = () => {
    setEmailCsvFileName('');
    setEmailCsvContacts([]);
    setEmailCsvStats(null);
    setEmailCsvError(null);
  };

  const handleExportEmailStep1Csv = () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    if (emailSourceMode === 'olga') {
      if (olgaSegmentExportRows.length === 0) {
        onShowToast('err', 'No hay usuarios en el segmento elegido para exportar.');
        return;
      }
      exportContactsToCsv(
        olgaSegmentExportRows,
        `olga_audiencia_${emailSegment}_${dateStamp}.csv`
      );
      onShowToast('ok', `CSV exportado con ${olgaSegmentExportRows.length} contactos.`);
    } else {
      if (emailCsvContacts.length === 0) {
        onShowToast('err', 'Subí primero un CSV con contactos válidos para exportar.');
        return;
      }
      exportContactsToCsv(
        emailCsvContacts.map((c) => ({
          nombre: c.nombre,
          email: c.email,
          telefono: c.telefono,
          plan: c.plan,
          estado: c.estado,
        })),
        `olga_destinatarios_email_csv_${dateStamp}.csv`
      );
      onShowToast('ok', `CSV exportado con ${emailCsvContacts.length} destinatarios.`);
    }
  };

  const handleExportEmailRecipientsOnlyCsv = () => {
    if (activeEmailContacts.length === 0) {
      onShowToast('err', 'No hay destinatarios con email válido para exportar.');
      return;
    }
    const dateStamp = new Date().toISOString().slice(0, 10);
    exportContactsToCsv(
      activeEmailContacts.map((c) => ({
        nombre: c.nombre,
        email: c.email,
        telefono: c.telefono,
        plan: c.plan,
        estado: c.estado,
      })),
      `olga_destinatarios_email_${emailSourceMode === 'olga' ? emailSegment : 'csv'}_${dateStamp}.csv`
    );
    onShowToast('ok', `CSV de destinatarios descargado (${activeEmailContacts.length} emails).`);
  };

  const handleCopyEmailList = async () => {
    if (activeEmailList.length === 0) return;
    const textToCopy = activeEmailList.join(', ');
    try {
      await navigator.clipboard.writeText(textToCopy);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = textToCopy;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setEmailsCopiedCount(activeEmailList.length);
    onShowToast('ok', `${activeEmailList.length} emails copiados al portapapeles.`);
    window.setTimeout(() => setEmailsCopiedCount(null), 3000);
  };

  if (!isOpen) return null;

  // Gmail CCO href
  const gmailFinalSubject = formatEmailTextForRecipients(emailSubject, activeEmailContacts);
  const gmailFinalBody = formatEmailTextForRecipients(emailBody, activeEmailContacts);
  const gmailReady =
    activeEmailList.length > 0 && Boolean(gmailFinalSubject) && Boolean(gmailFinalBody);
  const gmailBccHref = gmailReady
    ? `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(
        'soporte@olgatech.com.py'
      )}&bcc=${encodeURIComponent(activeEmailList.join(','))}&su=${encodeURIComponent(
        gmailFinalSubject
      )}&body=${encodeURIComponent(gmailFinalBody)}`
    : '#';

  // Estilos de vista previa en vivo idénticos al banner real en App.tsx
  const previewIsUrgente = announcementType === 'importante' || announcementType === 'mantenimiento';
  const previewIsInformativo = announcementType === 'informativo';
  const previewContainerCls = previewIsUrgente
    ? 'bg-amber-50 border-amber-300 text-amber-950'
    : previewIsInformativo
      ? 'bg-slate-50 border-slate-300 text-slate-900'
      : 'bg-gradient-to-r from-blue-50 via-indigo-50 to-amber-50/60 border-blue-200 text-slate-900';
  const previewIconCls = previewIsUrgente
    ? 'bg-amber-100 text-amber-700'
    : previewIsInformativo
      ? 'bg-slate-200/80 text-slate-700'
      : 'bg-blue-100 text-blue-700';
  const previewBadgeCls = previewIsUrgente
    ? 'bg-amber-200/70 text-amber-900'
    : previewIsInformativo
      ? 'bg-slate-200 text-slate-800'
      : 'bg-blue-100 text-blue-800';
  const previewBadgeLabel = previewIsUrgente
    ? 'Importante'
    : previewIsInformativo
      ? 'Informativo'
      : 'Novedad';

  return (
    <div className="fixed inset-0 z-[60] bg-[#09090b] text-gray-200 flex flex-col overflow-hidden animate-in fade-in duration-150">
      {/* BARRA SUPERIOR AMPLIA */}
      <header className="shrink-0 bg-[#121214] border-b border-white/10 px-4 sm:px-6 lg:px-8 py-3.5">
        <div className="max-w-6xl mx-auto flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => onClose()}
                className="h-9 px-3 rounded-xl bg-white/5 hover:bg-white/10 text-gray-200 hover:text-white border border-white/10 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Volver al Monitor</span>
              </button>

              <div className="h-5 w-px bg-white/10 hidden sm:block shrink-0" />

              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-purple-500/15 border border-purple-500/30 text-purple-300 flex items-center justify-center shrink-0">
                  <Megaphone className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm sm:text-base font-bold text-white truncate">
                      Centro de Notificaciones
                    </h2>
                    {liveAnnouncement?.active && (
                      <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        Banner activo
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-gray-400 truncate">
                    Elegí el canal y seguí los 3 pasos: 1. Audiencia → 2. Mensaje → 3. Acción.
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onClose()}
              className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white border border-white/10 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              title="Cerrar (ESC)"
              aria-label="Cerrar Centro de Notificaciones"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 3 PESTAÑAS PRINCIPALES DE CANALES */}
          <nav
            aria-label="Canales del Centro de Notificaciones"
            className="grid grid-cols-3 gap-2 bg-[#09090b] border border-white/10 rounded-2xl p-1.5"
          >
            <button
              type="button"
              onClick={() => setActiveTab('interna')}
              className={`min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-[13px] font-bold transition-all flex items-center justify-center gap-2 cursor-pointer border ${
                activeTab === 'interna'
                  ? 'bg-purple-600/25 border-purple-500/50 text-white shadow-sm'
                  : 'border-transparent text-gray-400 hover:text-gray-200 hover:bg-white/[0.03]'
              }`}
            >
              <Bell className={`w-4 h-4 shrink-0 ${activeTab === 'interna' ? 'text-purple-300' : 'text-gray-500'}`} />
              <span className="truncate">Notificación Interna</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('email')}
              className={`min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-[13px] font-bold transition-all flex items-center justify-center gap-2 cursor-pointer border ${
                activeTab === 'email'
                  ? 'bg-blue-600/25 border-blue-500/50 text-white shadow-sm'
                  : 'border-transparent text-gray-400 hover:text-gray-200 hover:bg-white/[0.03]'
              }`}
            >
              <Mail className={`w-4 h-4 shrink-0 ${activeTab === 'email' ? 'text-blue-300' : 'text-gray-500'}`} />
              <span className="truncate">Email</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('whatsapp')}
              className={`min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-[13px] font-bold transition-all flex items-center justify-center gap-2 cursor-pointer border ${
                activeTab === 'whatsapp'
                  ? 'bg-emerald-600/25 border-emerald-500/50 text-white shadow-sm'
                  : 'border-transparent text-gray-400 hover:text-gray-200 hover:bg-white/[0.03]'
              }`}
            >
              <MessageCircle
                className={`w-4 h-4 shrink-0 ${activeTab === 'whatsapp' ? 'text-emerald-300' : 'text-gray-500'}`}
              />
              <span className="truncate">WhatsApp (Difusión Masiva)</span>
            </button>
          </nav>
        </div>
      </header>

      {/* CUERPO AMPLIO CON SCROLL NATURAL */}
      <main className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="max-w-6xl mx-auto pb-12">
          {/* ================================================================ */}
          {/* PESTAÑA 1: NOTIFICACIÓN INTERNA                                  */}
          {/* ================================================================ */}
          {activeTab === 'interna' && (
            <div className="space-y-6">
              {/* Estado del aviso activo actualmente */}
              {liveAnnouncement?.active &&
                (() => {
                  const rawViewers = Array.isArray(liveAnnouncement.vistoPor)
                    ? liveAnnouncement.vistoPor
                    : [];
                  const uniqueViewersMap = new Map<string, AnnouncementViewer>();
                  rawViewers.forEach((v) => {
                    if (v && v.uid) uniqueViewersMap.set(v.uid, v);
                  });
                  const uniqueViewers = Array.from(uniqueViewersMap.values());
                  const totalObjetivo = segmentCounts[liveAnnouncement.targetSegment] ?? 0;

                  return (
                    <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300 bg-emerald-500/20 px-2.5 py-0.5 rounded-full border border-emerald-500/30">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                              Aviso publicado actualmente
                            </span>
                            <span className="text-[11px] text-gray-300 font-mono">
                              {ANNOUNCEMENT_TYPE_LABELS[liveAnnouncement.type] ||
                                liveAnnouncement.type}{' '}
                              •{' '}
                              {SEGMENT_OPTIONS.find((s) => s.id === liveAnnouncement.targetSegment)
                                ?.label || liveAnnouncement.targetSegment}
                            </span>
                          </div>
                          <p className="text-sm font-bold text-white break-words">
                            {liveAnnouncement.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-200 bg-emerald-500/15 border border-emerald-500/25 px-2.5 py-1 rounded-lg">
                              <Eye className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <span>
                                Visto por <strong>{uniqueViewers.length}</strong> de{' '}
                                <strong>{totalObjetivo}</strong> usuarios
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowViewersList((prev) => !prev)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-200 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
                            >
                              <span>Ver quiénes lo vieron</span>
                              {showViewersList ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleDesactivarAviso()}
                          disabled={publishingAnnouncement}
                          className="min-h-[38px] px-3.5 py-2 rounded-xl bg-red-600/25 hover:bg-red-600/40 disabled:opacity-50 text-red-200 border border-red-500/40 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 self-start sm:self-center"
                        >
                          <BellOff className="w-3.5 h-3.5" />
                          <span>Desactivar aviso activo</span>
                        </button>
                      </div>

                      {showViewersList && (
                        <div className="bg-[#09090b]/90 border border-white/10 rounded-xl p-3 max-h-44 overflow-y-auto scrollbar-thin scrollbar-thumb-gray-800">
                          {uniqueViewers.length === 0 ? (
                            <p className="text-xs text-gray-400 text-center py-2">
                              Todavía ningún usuario del segmento ha visualizado este aviso.
                            </p>
                          ) : (
                            <div className="divide-y divide-white/5">
                              {uniqueViewers.map((viewer) => {
                                let horaFmt = '';
                                if (viewer.vistoEn) {
                                  const dt = new Date(viewer.vistoEn);
                                  if (!isNaN(dt.getTime())) {
                                    horaFmt = dt.toLocaleString('es-PY', {
                                      day: '2-digit',
                                      month: '2-digit',
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    });
                                  }
                                }
                                return (
                                  <div
                                    key={viewer.uid}
                                    className="py-1.5 px-1 flex items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <p className="font-semibold text-gray-200 truncate">
                                        {viewer.nombre || viewer.email || viewer.uid}
                                      </p>
                                      {viewer.email && (
                                        <p className="text-[11px] text-gray-500 truncate">
                                          {viewer.email}
                                        </p>
                                      )}
                                    </div>
                                    <span className="text-[11px] font-mono text-emerald-300 shrink-0">
                                      {horaFmt || 'Visto'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

              {/* PASO 1: AUDIENCIA O.L.G.A. */}
              <section className="bg-[#121214] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-full bg-purple-500/20 border border-purple-500/40 text-purple-300 text-xs font-bold flex items-center justify-center shrink-0">
                      1
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-white">Audiencia O.L.G.A.</h3>
                      <p className="text-[11px] text-gray-400">
                        Elegí qué segmento de usuarios verá el banner dentro de su consola.
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-mono text-purple-300 bg-purple-500/10 border border-purple-500/25 px-2.5 py-1 rounded-lg">
                    {segmentCounts[internalSegment] ?? 0} usuarios alcanzados
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
                  {SEGMENT_OPTIONS.map((seg) => {
                    const isSelected = internalSegment === seg.id;
                    const count = segmentCounts[seg.id] ?? 0;
                    return (
                      <button
                        key={seg.id}
                        type="button"
                        onClick={() => setInternalSegment(seg.id)}
                        className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center justify-between sm:justify-start gap-2 border ${
                          isSelected
                            ? 'bg-purple-600/25 border-purple-500/55 text-white shadow-sm'
                            : 'bg-[#09090b] border-white/10 text-gray-400 hover:text-white hover:border-white/20'
                        }`}
                      >
                        <span className="truncate">{seg.label}</span>
                        <span
                          className={`text-[11px] font-mono px-1.5 py-0.5 rounded-md shrink-0 ${
                            isSelected
                              ? 'bg-purple-500/35 text-purple-100'
                              : 'bg-white/5 text-gray-400'
                          }`}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* PASO 2: CONTENIDO DEL AVISO + VISTA PREVIA EN VIVO */}
              <section className="bg-[#121214] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex items-center gap-2.5 border-b border-white/10 pb-3.5">
                  <span className="w-6 h-6 rounded-full bg-purple-500/20 border border-purple-500/40 text-purple-300 text-xs font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-white">Contenido del aviso</h3>
                    <p className="text-[11px] text-gray-400">
                      Definí el tipo, título y mensaje. A la derecha ves la vista previa real del banner.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  {/* Editor */}
                  <div className="lg:col-span-7 space-y-4">
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2">
                        Tipo de aviso
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {INTERNAL_BANNER_TYPES.map((t) => {
                          const isSelected = announcementType === t.id;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => {
                                setAnnouncementType(t.id);
                                setAnnouncementTitle(t.defaultTitle);
                                setAnnouncementMessage(t.defaultMessage);
                                setAnnouncementFeedback(null);
                              }}
                              className={`min-h-[40px] px-3 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer text-center ${
                                isSelected
                                  ? t.activeCls
                                  : 'bg-[#09090b] border-white/10 text-gray-400 hover:text-white hover:border-white/20'
                              }`}
                            >
                              {t.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-1.5">
                        Título
                      </label>
                      <input
                        type="text"
                        value={announcementTitle}
                        onChange={(e) => setAnnouncementTitle(e.target.value)}
                        placeholder="Ej: Nueva actualización disponible en O.L.G.A."
                        className="w-full min-h-[42px] bg-[#09090b] border border-white/10 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white placeholder-gray-500 focus:outline-none focus:border-purple-500 transition-colors"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-1.5">
                        Mensaje
                      </label>
                      <textarea
                        rows={5}
                        value={announcementMessage}
                        onChange={(e) => setAnnouncementMessage(e.target.value)}
                        placeholder="Escribí el mensaje claro que verán los usuarios del segmento..."
                        className="w-full bg-[#09090b] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-purple-500 transition-colors resize-y leading-relaxed"
                      />
                    </div>
                  </div>

                  {/* Vista previa en vivo del banner en consola */}
                  <div className="lg:col-span-5 flex flex-col">
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2">
                      Vista previa en vivo — Consola del usuario
                    </label>
                    <div className="flex-1 rounded-2xl border border-white/10 bg-[#f8fafc] overflow-hidden flex flex-col shadow-lg">
                      {/* Barra simulada de la consola O.L.G.A. */}
                      <div className="bg-white border-b border-slate-200 px-3.5 py-2 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-slate-300" />
                          <span className="text-[11px] font-bold text-slate-700 tracking-tight">
                            O.L.G.A. • Consola de Trabajo
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400 font-mono">
                          {SEGMENT_OPTIONS.find((s) => s.id === internalSegment)?.label}
                        </span>
                      </div>

                      {/* Banner exacto tal como lo renderiza App.tsx */}
                      <div className="p-4 flex-1 flex flex-col justify-start gap-3">
                        <div
                          className={`border rounded-2xl p-3.5 flex items-start justify-between gap-3 shadow-sm ${previewContainerCls}`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div className={`p-2 rounded-xl shrink-0 mt-0.5 ${previewIconCls}`}>
                              {previewIsUrgente ? (
                                <AlertTriangle className="w-4 h-4" />
                              ) : previewIsInformativo ? (
                                <Bell className="w-4 h-4" />
                              ) : (
                                <Megaphone className="w-4 h-4" />
                              )}
                            </div>
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full ${previewBadgeCls}`}
                                >
                                  {previewBadgeLabel}
                                </span>
                                <p className="text-xs font-bold leading-snug break-words">
                                  {announcementTitle.trim() || 'Título del aviso...'}
                                </p>
                              </div>
                              <p className="text-[11px] leading-relaxed opacity-90 whitespace-pre-line break-words">
                                {announcementMessage.trim() ||
                                  'Acá aparecerá el cuerpo del mensaje del banner.'}
                              </p>
                            </div>
                          </div>
                          <span className="p-1 rounded-lg opacity-50 shrink-0">
                            <X className="w-3.5 h-3.5" />
                          </span>
                        </div>

                        {/* Esqueleto sutil de la consola debajo del banner */}
                        <div className="grid grid-cols-3 gap-2 opacity-45 pt-1">
                          <div className="h-12 rounded-xl bg-slate-200/80 border border-slate-300/60" />
                          <div className="h-12 rounded-xl bg-slate-200/80 border border-slate-300/60" />
                          <div className="h-12 rounded-xl bg-slate-200/80 border border-slate-300/60" />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* PASO 3: ACCIÓN */}
              <section className="bg-[#121214] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-full bg-purple-500/20 border border-purple-500/40 text-purple-300 text-xs font-bold flex items-center justify-center shrink-0">
                      3
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-white">Publicar o desactivar</h3>
                      <p className="text-[11px] text-gray-400">
                        El banner se actualiza en tiempo real en la consola de los usuarios del segmento elegido.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    {liveAnnouncement?.active && (
                      <button
                        type="button"
                        onClick={() => handleDesactivarAviso()}
                        disabled={publishingAnnouncement}
                        className="min-h-[42px] px-4 py-2 rounded-xl bg-red-600/20 hover:bg-red-600/35 disabled:opacity-50 text-red-200 border border-red-500/35 text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        <BellOff className="w-4 h-4" />
                        <span>Desactivar aviso activo</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handlePublicarAviso()}
                      disabled={
                        publishingAnnouncement ||
                        !announcementTitle.trim() ||
                        !announcementMessage.trim()
                      }
                      className="min-h-[42px] px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold shadow-lg shadow-purple-950/50 inline-flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <Megaphone className="w-4 h-4" />
                      <span>
                        {publishingAnnouncement
                          ? 'Publicando...'
                          : 'Publicar aviso en plataforma'}
                      </span>
                    </button>
                  </div>
                </div>

                {announcementFeedback && (
                  <div
                    className={`rounded-xl px-3.5 py-2.5 text-xs border flex items-center gap-2 ${
                      announcementFeedback.kind === 'ok'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-red-500/10 border-red-500/30 text-red-300'
                    }`}
                  >
                    {announcementFeedback.kind === 'ok' ? (
                      <CheckCircle className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{announcementFeedback.text}</span>
                  </div>
                )}

                {announcementHistory.length > 0 && (
                  <div className="pt-3 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => setShowHistoryList((prev) => !prev)}
                      className="text-xs font-semibold text-gray-400 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>Historial de avisos recientes ({announcementHistory.length})</span>
                      {showHistoryList ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>

                    {showHistoryList && (
                      <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-60 overflow-y-auto pr-1">
                        {announcementHistory.map((item) => {
                          const segLabel =
                            SEGMENT_OPTIONS.find((s) => s.id === item.targetSegment)?.label ||
                            item.targetSegment;
                          const typeLabel = ANNOUNCEMENT_TYPE_LABELS[item.type] || item.type;
                          const sentDate = item.sentAt ? new Date(item.sentAt) : null;
                          const dateStr =
                            sentDate && !isNaN(sentDate.getTime())
                              ? sentDate.toLocaleString('es-PY', {
                                  day: '2-digit',
                                  month: '2-digit',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : '';
                          return (
                            <div
                              key={item.announcementId}
                              className="p-3 rounded-xl bg-[#09090b] border border-white/10 space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-purple-300">
                                  {typeLabel}
                                </span>
                                <span className="text-[10px] text-gray-500 font-mono">
                                  {dateStr}
                                </span>
                              </div>
                              <p className="text-xs font-semibold text-white break-words">
                                {item.title}
                              </p>
                              {item.message && (
                                <p className="text-[11px] text-gray-400 line-clamp-2 break-words">
                                  {item.message}
                                </p>
                              )}
                              <p className="text-[10px] text-gray-500 font-mono">
                                Audiencia: {segLabel}
                                {typeof item.targetCount === 'number'
                                  ? ` (${item.targetCount})`
                                  : ''}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ================================================================ */}
          {/* PESTAÑA 2: EMAIL                                                 */}
          {/* ================================================================ */}
          {activeTab === 'email' && (
            <div className="space-y-6">
              {/* PASO 1: ORIGEN DE DESTINATARIOS + EXPORTAR CSV */}
              <section className="bg-[#121214] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-full bg-blue-500/20 border border-blue-500/40 text-blue-300 text-xs font-bold flex items-center justify-center shrink-0">
                      1
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-white">Origen de destinatarios</h3>
                      <p className="text-[11px] text-gray-400">
                        Seleccioná un segmento de O.L.G.A. o cargá una lista externa en formato CSV.
                      </p>
                    </div>
                  </div>

                  {/* Botón Exportar CSV siempre visible en Paso 1 */}
                  <button
                    type="button"
                    onClick={() => handleExportEmailStep1Csv()}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-gray-200 border border-white/10 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
                  >
                    <Download className="w-3.5 h-3.5 text-blue-400" />
                    <span>Exportar CSV</span>
                  </button>
                </div>

                {/* Switch 2 botones */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setEmailSourceMode('olga')}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-3 ${
                      emailSourceMode === 'olga'
                        ? 'bg-blue-500/15 border-blue-500/50 text-white shadow-sm'
                        : 'bg-[#09090b] border-white/10 text-gray-400 hover:border-white/20 hover:text-gray-200'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                          emailSourceMode === 'olga'
                            ? 'bg-blue-500/25 text-blue-300'
                            : 'bg-white/5 text-gray-400'
                        }`}
                      >
                        <Users className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">Usuarios de O.L.G.A.</p>
                        <p className="text-[11px] text-gray-400 truncate">
                          {olgaEmailContacts.length} con email válido en el segmento elegido
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-mono px-2 py-0.5 rounded-md shrink-0 ${
                        emailSourceMode === 'olga'
                          ? 'bg-blue-500/25 text-blue-200'
                          : 'bg-white/5 text-gray-400'
                      }`}
                    >
                      {olgaEmailContacts.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setEmailSourceMode('csv')}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-3 ${
                      emailSourceMode === 'csv'
                        ? 'bg-blue-500/15 border-blue-500/50 text-white shadow-sm'
                        : 'bg-[#09090b] border-white/10 text-gray-400 hover:border-white/20 hover:text-gray-200'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                          emailSourceMode === 'csv'
                            ? 'bg-blue-500/25 text-blue-300'
                            : 'bg-white/5 text-gray-400'
                        }`}
                      >
                        <FileSpreadsheet className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">Subir CSV externo</p>
                        <p className="text-[11px] text-gray-400 truncate">
                          {emailCsvContacts.length > 0
                            ? `${emailCsvContacts.length} emails válidos (${emailCsvFileName})`
                            : 'Detecta email/correo y nombre automáticamente'}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-mono px-2 py-0.5 rounded-md shrink-0 ${
                        emailSourceMode === 'csv'
                          ? 'bg-blue-500/25 text-blue-200'
                          : 'bg-white/5 text-gray-400'
                      }`}
                    >
                      {emailCsvContacts.length}
                    </span>
                  </button>
                </div>

                {/* Contenido dinámico del Paso 1 de Email */}
                {emailSourceMode === 'olga' ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
                      {SEGMENT_OPTIONS.map((seg) => {
                        const isSelected = emailSegment === seg.id;
                        const count = segmentCounts[seg.id] ?? 0;
                        return (
                          <button
                            key={seg.id}
                            type="button"
                            onClick={() => setEmailSegment(seg.id)}
                            className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center justify-between sm:justify-start gap-2 border ${
                              isSelected
                                ? 'bg-blue-500/20 border-blue-500/50 text-white'
                                : 'bg-[#09090b] border-white/10 text-gray-400 hover:text-white hover:border-white/20'
                            }`}
                          >
                            <span className="truncate">{seg.label}</span>
                            <span
                              className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md shrink-0 ${
                                isSelected
                                  ? 'bg-blue-500/30 text-blue-100'
                                  : 'bg-white/5 text-gray-400'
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
                        <Mail className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        <span>
                          <strong className="text-white">{olgaEmailContacts.length}</strong>{' '}
                          {olgaEmailContacts.length === 1
                            ? 'contacto con email válido'
                            : 'contactos con email válido'}{' '}
                          en{' '}
                          <strong className="text-blue-300">
                            {SEGMENT_OPTIONS.find((s) => s.id === emailSegment)?.label}
                          </strong>
                          .
                        </span>
                      </span>
                      <span className="text-[11px] text-gray-500 font-mono">
                        Sin duplicados • Listo para CCO
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <input
                      ref={emailFileInputRef}
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleEmailCsvUpload}
                      className="hidden"
                    />

                    {emailCsvContacts.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => emailFileInputRef.current?.click()}
                        className="w-full border border-dashed border-blue-500/35 hover:border-blue-400/60 bg-blue-500/[0.04] hover:bg-blue-500/[0.08] rounded-2xl p-6 text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-2"
                      >
                        <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-300 flex items-center justify-center">
                          <Upload className="w-5 h-5" />
                        </div>
                        <p className="text-xs sm:text-sm font-bold text-white">
                          Hacé clic para subir un archivo .CSV con correos
                        </p>
                        <p className="text-[11px] text-gray-400 max-w-lg">
                          Detecta automáticamente columnas <code className="text-blue-300">email</code> (o{' '}
                          <code className="text-blue-300">correo</code>) y{' '}
                          <code className="text-blue-300">nombre</code> /{' '}
                          <code className="text-blue-300">primer_nombre</code>, limpiando duplicados.
                        </p>
                      </button>
                    ) : (
                      <div className="bg-[#09090b] border border-blue-500/30 rounded-2xl p-3.5 space-y-2.5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-300 flex items-center justify-center shrink-0">
                              <FileSpreadsheet className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-white truncate">
                                {emailCsvFileName}
                              </p>
                              <p className="text-[11px] text-blue-300">
                                {emailCsvContacts.length} emails válidos extraídos
                                {emailCsvStats && emailCsvStats.duplicatesRemoved > 0
                                  ? ` • ${emailCsvStats.duplicatesRemoved} duplicados eliminados`
                                  : ''}
                                {emailCsvStats && emailCsvStats.invalidCount > 0
                                  ? ` • ${emailCsvStats.invalidCount} filas sin email válido`
                                  : ''}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => emailFileInputRef.current?.click()}
                              className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-200 border border-white/10 text-[11px] font-semibold cursor-pointer"
                            >
                              Cambiar CSV
                            </button>
                            <button
                              type="button"
                              onClick={() => handleClearEmailCsv()}
                              className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-300 border border-red-500/20 cursor-pointer"
                              title="Quitar CSV"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-white/5 flex flex-wrap gap-1.5">
                          {emailCsvContacts.slice(0, 6).map((c) => (
                            <span
                              key={c.id}
                              className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-white/5 text-gray-300 border border-white/5"
                            >
                              {c.email}
                            </span>
                          ))}
                          {emailCsvContacts.length > 6 && (
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-300">
                              +{emailCsvContacts.length - 6} más
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {emailCsvError && (
                      <div className="rounded-xl px-3.5 py-2.5 text-xs bg-red-500/10 border border-red-500/30 text-red-200 flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                        <span>{emailCsvError}</span>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* PASO 2: PLANTILLAS Y REDACCIÓN (SOLO EMAIL) */}
              <section className="bg-[#121214] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex items-center gap-2.5 border-b border-white/10 pb-3.5">
                  <span className="w-6 h-6 rounded-full bg-blue-500/20 border border-blue-500/40 text-blue-300 text-xs font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-white">Plantillas y redacción</h3>
                    <p className="text-[11px] text-gray-400">
                      Elegí una plantilla rápida o redactá el asunto y cuerpo del correo electrónico.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2">
                    Plantillas rápidas de Email
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {EMAIL_CAMPAIGN_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => {
                          setEmailSubject(tpl.asunto);
                          setEmailBody(tpl.cuerpo);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-[#09090b] hover:bg-blue-500/10 border border-white/10 hover:border-blue-500/40 text-[11px] font-semibold text-gray-200 transition-colors cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Sparkles className="w-3 h-3 text-blue-400 shrink-0" />
                        <span>{tpl.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3.5">
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-1.5">
                      Asunto
                    </label>
                    <input
                      type="text"
                      value={emailSubject}
                      onChange={(e) => setEmailSubject(e.target.value)}
                      placeholder="Asunto del correo electrónico..."
                      className="w-full min-h-[42px] bg-[#09090b] border border-white/10 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-1.5">
                      Cuerpo del correo
                    </label>
                    <textarea
                      rows={8}
                      value={emailBody}
                      onChange={(e) => setEmailBody(e.target.value)}
                      placeholder="Redactá el cuerpo del correo electrónico..."
                      className="w-full bg-[#09090b] border border-white/10 rounded-xl px-3.5 py-3 text-xs sm:text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500 transition-colors resize-y leading-relaxed"
                    />
                  </div>
                </div>
              </section>

              {/* PASO 3: ACCIONES DE EMAIL */}
              <section className="bg-[#121214] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-full bg-blue-500/20 border border-blue-500/40 text-blue-300 text-xs font-bold flex items-center justify-center shrink-0">
                      3
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        Acciones ({activeEmailList.length}{' '}
                        {activeEmailList.length === 1 ? 'destinatario' : 'destinatarios'})
                      </h3>
                      <p className="text-[11px] text-gray-400">
                        Abrí el borrador directo en Gmail con copia oculta (CCO), copiá los correos o descargá el CSV.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      disabled={activeEmailList.length === 0}
                      onClick={() => handleCopyEmailList()}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed text-gray-200 border border-white/10 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      {emailsCopiedCount !== null ? (
                        <>
                          <Check className="w-4 h-4 text-emerald-400" />
                          <span className="text-emerald-300">
                            ¡{emailsCopiedCount} emails copiados!
                          </span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4" />
                          <span>Copiar lista de emails</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={activeEmailContacts.length === 0}
                      onClick={() => handleExportEmailRecipientsOnlyCsv()}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed text-gray-200 border border-white/10 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Download className="w-4 h-4 text-blue-400" />
                      <span>Exportar CSV de destinatarios</span>
                    </button>

                    <a
                      href={gmailBccHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-disabled={!gmailReady}
                      onClick={(e) => {
                        if (!gmailReady) {
                          e.preventDefault();
                          onShowToast(
                            'err',
                            'Verificá que haya al menos un email válido, asunto y cuerpo.'
                          );
                        }
                      }}
                      className={`min-h-[42px] px-5 py-2 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors border ${
                        gmailReady
                          ? 'bg-blue-600 hover:bg-blue-500 text-white border-blue-400/40 shadow-lg shadow-blue-950/50 cursor-pointer'
                          : 'bg-white/5 text-gray-500 border-white/10 cursor-not-allowed opacity-55'
                      }`}
                    >
                      <Mail className="w-4 h-4" />
                      <span>Abrir en Gmail (CCO)</span>
                    </a>
                  </div>
                </div>
                <p className="text-[11px] text-gray-400 text-left lg:text-right">
                  Se envía con copia oculta (Cco) para proteger la privacidad de tus clientes
                </p>
              </section>
            </div>
          )}

          {/* ================================================================ */}
          {/* PESTAÑA 3: WHATSAPP (DIFUSIÓN MASIVA)                            */}
          {/* ================================================================ */}
          {activeTab === 'whatsapp' && (
            <WhatsAppBroadcastTab
              registeredUsers={registeredUsers}
              segmentOptions={SEGMENT_OPTIONS}
              segmentCounts={segmentCounts}
              filterUsersBySegment={filterUsersBySegment}
              formatWhatsAppNumber={formatWhatsAppNumber}
              onShowToast={onShowToast}
            />
          )}
        </div>
      </main>
    </div>
  );
};
