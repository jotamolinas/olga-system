import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Bot,
  Briefcase,
  Building2,
  Calendar,
  CalendarClock,
  Car,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  DollarSign,
  FileText,
  Loader2,
  MessageCircle,
  PieChartIcon,
  Scale,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { db } from '../services/auth';
import { Expediente, Pagare, Persona, PlazoProcesal, formatCurrencyValue } from '../types';
import { ParteSecretariaMode } from './ParteSecretariaModal';
import {
  formatAbogadoWhatsAppDisplay,
  formatSecretariaScheduleSummary,
  sanitizeFrecuenciaDias,
  sanitizeHoraEnvio,
  SecretariaReminderSchedule,
} from '../services/secretariaOlga';

export type StandardProfileType =
  | 'abogado'
  | 'contador'
  | 'inmobiliario'
  | 'playero'
  | 'ministerio_publico';

interface PagareAlertRow {
  pagare: Pagare;
  status: 'vencido' | 'proximo';
  diffDays: number;
  dueDate: Date;
  dueDateRaw: string | null;
  deudorNombre: string;
}

interface WhatsAppActivityRow {
  id: string;
  pushName: string;
  phone: string;
  jid: string | null;
  messagesCount: number;
  timestampMs: number;
  delaySeconds: number;
}

interface LegalDeadlineRow {
  expediente: Expediente;
  plazo: PlazoProcesal;
  diasRestantes: number | null;
}

interface ChartEntry {
  name: string;
  value: number;
  color: string;
}

export interface StandardProfileDashboardProps {
  profileType: StandardProfileType;
  isSectorPublicoUoc?: boolean;
  rawName: string;
  esPlanFull?: boolean;
  isWhatsAppEnabled: boolean;
  activeUid: string;
  activeWorkspaceId: string;
  pagares: Pagare[];
  personas: Persona[];
  escritos: any[];
  pagareAlertItems: PagareAlertRow[];
  pagaresVencidosCount: number;
  pagaresProximosCount: number;
  chartData: ChartEntry[];
  fiscalChartData: ChartEntry[];
  waActivities: WhatsAppActivityRow[];
  waPendingThreadsCount: number;
  isLoadingWaMonitor: boolean;
  waMonitorError: string | null;
  onNavigateTab?: (tab: 'pagares' | 'whatsapp' | 'escritos' | 'personas' | 'expedientes') => void;
  onOpenDocument?: (
    text: string,
    docId?: string,
    tipo?: string,
    categoria?: string,
    tipoHoja?: 'blanca' | 'protocolo',
    includeHeader?: boolean
  ) => void;
  onOpenOverlay: (overlay: 'pagares' | 'personas' | 'escritos' | 'valor' | 'vencimientos' | 'vencidos') => void;
  onEditPagare: (id: string) => void;
  onSendPagareWhatsApp: (pagare: Pagare) => void;
  // Props exclusivos de Abogado
  ownExpedientes?: Expediente[];
  activeLegalExpedientes?: Expediente[];
  upcomingLegalDeadlines?: LegalDeadlineRow[];
  criticalLegalDeadlines?: LegalDeadlineRow[];
  warningLegalDeadlines?: LegalDeadlineRow[];
  completedLegalDeadlines?: Array<{ expediente: Expediente; plazo: PlazoProcesal }>;
  draftingPlazoKey?: string | null;
  legalDraftError?: string | null;
  onDismissLegalDraftError?: () => void;
  onOpenExpediente?: (expedienteId?: string) => void;
  onRedactarPlazo?: (exp: Expediente, plazo: PlazoProcesal) => void;
  onOpenParteModal?: (target: {
    expediente: Expediente | null;
    plazo?: PlazoProcesal | null;
    isScheduledTrigger?: boolean;
    mode?: ParteSecretariaMode;
  }) => void;
  onOpenLegalKpiModal?: (category: 'activas' | 'criticos' | 'proximos' | 'cumplidas') => void;
  secretariaSchedule?: SecretariaReminderSchedule;
  scheduleDraft?: SecretariaReminderSchedule;
  setScheduleDraft?: React.Dispatch<React.SetStateAction<SecretariaReminderSchedule>>;
  showLegalScheduleEditor?: boolean;
  setShowLegalScheduleEditor?: React.Dispatch<React.SetStateAction<boolean>>;
  isSavingLegalSchedule?: boolean;
  legalScheduleFeedback?: string | null;
  legalWaPhone?: string;
  onToggleSecretariaActivo?: () => void;
  onSaveLegalSchedule?: () => void;
}

const SmoothCountUp: React.FC<{ end: number; duration?: number }> = ({ end, duration = 900 }) => {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let rafId = 0;
    let startTime: number | null = null;
    const animate = (timestamp: number) => {
      if (!startTime) startTime = timestamp;
      const progress = Math.min((timestamp - startTime) / duration, 1);
      const easeProgress = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      setCount(Math.floor(easeProgress * end));
      if (progress < 1) {
        rafId = requestAnimationFrame(animate);
      } else {
        setCount(end);
      }
    };
    rafId = requestAnimationFrame(animate);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [end, duration]);

  return <span>{count}</span>;
};

const formatDateShort = (isoDate?: string): string => {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return isoDate || 'Sin fecha';
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

const getLegalDaysLabel = (dias: number | null): string => {
  if (dias === null) return 'Sin fecha';
  if (dias < 0) return `Vencido hace ${Math.abs(dias)}d`;
  if (dias === 0) return 'Vence HOY';
  if (dias === 1) return 'Vence MAÑANA';
  return `En ${dias} días`;
};

const calcIsoDiffDays = (isoDate?: string): number | null => {
  if (!isoDate) return null;
  const trimmed = String(isoDate).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (!match) return null;
  const due = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  due.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
};

const docMatchesKeywords = (docItem: any, regex: RegExp): boolean => {
  const haystack = `${docItem?.categoria || ''} ${docItem?.tipo || ''} ${String(docItem?.texto || '').slice(0, 260)}`;
  return regex.test(haystack);
};

interface CustomDetailModalState {
  title: string;
  subtitle: string;
  kind: 'escritos' | 'pagares' | 'vehiculos' | 'contratos';
  items: any[];
}

export const StandardProfileDashboard: React.FC<StandardProfileDashboardProps> = ({
  profileType,
  isSectorPublicoUoc = false,
  rawName,
  esPlanFull,
  isWhatsAppEnabled,
  activeUid,
  activeWorkspaceId,
  pagares,
  personas,
  escritos,
  pagareAlertItems,
  pagaresVencidosCount,
  pagaresProximosCount,
  chartData,
  fiscalChartData,
  waActivities,
  waPendingThreadsCount,
  isLoadingWaMonitor,
  waMonitorError,
  onNavigateTab,
  onOpenDocument,
  onOpenOverlay,
  onEditPagare,
  onSendPagareWhatsApp,
  activeLegalExpedientes = [],
  upcomingLegalDeadlines = [],
  criticalLegalDeadlines = [],
  warningLegalDeadlines = [],
  completedLegalDeadlines = [],
  draftingPlazoKey,
  legalDraftError,
  onDismissLegalDraftError,
  onOpenExpediente,
  onRedactarPlazo,
  onOpenParteModal,
  onOpenLegalKpiModal,
  secretariaSchedule,
  scheduleDraft,
  setScheduleDraft,
  showLegalScheduleEditor,
  setShowLegalScheduleEditor,
  isSavingLegalSchedule,
  legalScheduleFeedback,
  legalWaPhone,
  onToggleSecretariaActivo,
  onSaveLegalSchedule,
}) => {
  const [playeroCotizaciones, setPlayeroCotizaciones] = useState<any[]>([]);
  const [uocContratos, setUocContratos] = useState<any[]>([]);
  const [customModal, setCustomModal] = useState<CustomDetailModalState | null>(null);

  // Suscripción real a cotizaciones_playero exclusivamente para Playa de Autos
  useEffect(() => {
    if (profileType !== 'playero' || !activeUid) {
      setPlayeroCotizaciones([]);
      return;
    }
    const q = query(collection(db, 'cotizaciones_playero'), where('userId', '==', activeUid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        rows.sort((a: any, b: any) => (Number(b.correlativo) || 0) - (Number(a.correlativo) || 0));
        setPlayeroCotizaciones(rows);
      },
      (err) => {
        console.warn('[StandardProfileDashboard] Error leyendo cotizaciones_playero:', err);
      }
    );
    return () => unsub();
  }, [profileType, activeUid]);

  // Suscripción real a contratos_sector_publico exclusivamente para Ministerio Público / UOC
  useEffect(() => {
    if (profileType !== 'ministerio_publico') {
      setUocContratos([]);
      return;
    }
    const targetOwner = activeWorkspaceId || activeUid;
    if (!targetOwner) {
      setUocContratos([]);
      return;
    }
    const q = query(collection(db, 'contratos_sector_publico'), where('userId', '==', targetOwner));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setUocContratos(rows);
      },
      (err) => {
        console.warn('[StandardProfileDashboard] Error leyendo contratos_sector_publico:', err);
      }
    );
    return () => unsub();
  }, [profileType, activeWorkspaceId, activeUid]);

  const dispatchAppTab = (tab: string) => {
    if (tab === 'cotizador' || tab === 'contratos_uoc') {
      window.dispatchEvent(new CustomEvent('olga_navigate_tab', { detail: { tab } }));
      return;
    }
    onNavigateTab?.(tab as 'pagares' | 'whatsapp' | 'escritos' | 'personas' | 'expedientes');
  };

  // --- Cálculos reales por perfil ---
  const contadorDnitDocs = useMemo(
    () =>
      escritos.filter((d) =>
        docMatchesKeywords(d, /(dnit|iva|ire|irp|idu|tribut|impuesto|declarac|fiscal|ruc|vencimiento)/i)
      ),
    [escritos]
  );

  const contadorPendientesPagares = useMemo(
    () =>
      pagares.filter(
        (p) =>
          p.status !== 'anulado' &&
          (p as any).estado !== 'Anulado' &&
          p.status !== 'cobrado' &&
          (p as any).estado !== 'Cobrado'
      ),
    [pagares]
  );

  const inmobPropiedadesDocs = useMemo(
    () =>
      escritos.filter((d) =>
        docMatchesKeywords(d, /(inmueble|propiedad|finca|padr[oó]n|lote|terreno|departamento|casa|fracci|transferencia de inmueble)/i)
      ),
    [escritos]
  );

  const inmobContratosDocs = useMemo(
    () =>
      escritos.filter((d) =>
        docMatchesKeywords(d, /(contrato|alquiler|arrendamiento|locaci|compraventa|reserva|se[nñ]a|contratos privados)/i)
      ),
    [escritos]
  );

  const inmobCobrosPagares = useMemo(
    () => pagares.filter((p) => p.status !== 'anulado' && (p as any).estado !== 'Anulado'),
    [pagares]
  );

  const playeroVehiculos = useMemo(() => {
    const map = new Map<string, any>();
    playeroCotizaciones.forEach((cot: any) => {
      const v = cot?.vehiculo || {};
      const chasis = String(v.chasisChapa || '').trim().toLowerCase();
      const label = [v.marca, v.modelo, v.anio].filter(Boolean).join(' ').trim();
      const key = chasis || label.toLowerCase() || cot.id;
      if (!map.has(key)) {
        map.set(key, {
          id: cot.id,
          marca: v.marca || 'Vehículo',
          modelo: v.modelo || '',
          anio: v.anio || '',
          color: v.color || '',
          chasisChapa: v.chasisChapa || '',
          precioVehiculo: cot?.financiacion?.precioVehiculo || 0,
          moneda: cot?.moneda || 'PYG',
          cliente: cot?.cliente?.nombre || '',
          fecha: cot?.fecha || '',
        });
      }
    });
    return Array.from(map.values());
  }, [playeroCotizaciones]);

  const playeroVentasDocs = useMemo(
    () =>
      escritos.filter((d) =>
        docMatchesKeywords(d, /(compraventa|venta|traspaso|entrega|se[nñ]a|automotor|veh[ií]culo|rodado)/i)
      ),
    [escritos]
  );

  const playeroCuotasPendientesCount = useMemo(() => {
    let total = 0;
    pagares.forEach((p) => {
      if (p.status === 'anulado' || (p as any).estado === 'Anulado') return;
      if (p.status === 'cobrado' || (p as any).estado === 'Cobrado') return;
      if (Array.isArray(p.cronograma) && p.cronograma.length > 0) {
        total += p.cronograma.filter((c: any) => c.estado !== 'cobrado' && c.pagado !== true).length;
      } else {
        total += 1;
      }
    });
    return total;
  }, [pagares]);

  const mpContratosDocs = useMemo(
    () =>
      escritos.filter((d) =>
        docMatchesKeywords(d, /(contrato|adenda|convenio|recepci[oó]n|orden|bienes y servicios)/i)
      ),
    [escritos]
  );

  const mpDictamenesDocs = useMemo(
    () =>
      escritos.filter((d) =>
        docMatchesKeywords(d, /(dictamen|dict[aá]men|resoluci|imputaci|requerimiento|acusaci|fiscal|memo|memorando|informe)/i)
      ),
    [escritos]
  );

  const uocCriticalContracts = useMemo(() => {
    return uocContratos
      .map((c: any) => {
        const diff = calcIsoDiffDays(c.fechaVencimiento);
        return { contrato: c, diffDays: diff };
      })
      .filter((row) => row.diffDays !== null && row.diffDays <= 30)
      .sort((a, b) => (a.diffDays ?? 999) - (b.diffDays ?? 999));
  }, [uocContratos]);

  const uocActiveContracts = useMemo(() => {
    return uocContratos.filter((c: any) => {
      const diff = calcIsoDiffDays(c.fechaVencimiento);
      return diff === null || diff >= 0;
    });
  }, [uocContratos]);

  // --- Clases visuales exactas de la plantilla Escribano ---
  const cardSurfaceCls = esPlanFull
    ? 'bg-[#F4F4F0]/80 dark:bg-[#12141C]/80 backdrop-blur-xl border border-amber-200/40 dark:border-amber-500/30 shadow-[0_8px_32px_0_rgba(0,0,0,0.06)]'
    : 'bg-white dark:bg-[#121824]/90 border border-slate-100 dark:border-slate-800/80 shadow-sm';

  const notifSurfaceCls = esPlanFull
    ? 'bg-[#F4F4F0]/85 dark:bg-[#12141C]/85 backdrop-blur-xl border-amber-200/40 dark:border-amber-500/30 shadow-xs'
    : 'bg-white dark:bg-[#121824]/90 border-slate-100 dark:border-slate-800/80 shadow-xs';

  // --- Configuración de Encabezado ---
  const headerMeta = useMemo(() => {
    const hasRealName =
      rawName &&
      rawName !== 'Mi Escribanía' &&
      rawName !== 'Escribanía Titular' &&
      rawName !== 'Estudio Jurídico' &&
      rawName !== 'Ministerio Público' &&
      rawName !== '.';

    switch (profileType) {
      case 'abogado':
        return {
          icon: <Briefcase className="w-5 h-5" />,
          subtitle: hasRealName ? `Estudio Jurídico · Panel Legal de ${rawName}` : 'Estudio Jurídico · Panel Legal',
          primaryBtn: { label: 'Ir a Expedientes', icon: <Briefcase className="w-3.5 h-3.5" />, onClick: () => dispatchAppTab('expedientes') },
          secondaryBtn: { label: 'Redactar Escrito', icon: <Sparkles className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />, onClick: () => dispatchAppTab('escritos') },
        };
      case 'contador':
        return {
          icon: <FileText className="w-5 h-5" />,
          subtitle: hasRealName ? `Estudio Contable · Gestión fiscal de ${rawName}` : 'Estudio Contable · Gestión fiscal',
          primaryBtn: { label: 'Redactar Escrito', icon: <FileText className="w-3.5 h-3.5" />, onClick: () => dispatchAppTab('escritos') },
          secondaryBtn: { label: 'Clientes', icon: <Users className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />, onClick: () => dispatchAppTab('personas') },
        };
      case 'inmobiliario':
        return {
          icon: <Building2 className="w-5 h-5" />,
          subtitle: hasRealName ? `Inmobiliaria · Gestión comercial de ${rawName}` : 'Inmobiliaria · Gestión comercial',
          primaryBtn: { label: 'Nuevo Contrato', icon: <FileText className="w-3.5 h-3.5" />, onClick: () => dispatchAppTab('escritos') },
          secondaryBtn: { label: 'Cobros / Pagarés', icon: <DollarSign className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />, onClick: () => dispatchAppTab('pagares') },
        };
      case 'playero':
        return {
          icon: <Car className="w-5 h-5" />,
          subtitle: hasRealName ? `Playa de Vehículos · Resumen operativo de ${rawName}` : 'Playa de Vehículos · Resumen operativo',
          primaryBtn: { label: 'Ir al Cotizador', icon: <Car className="w-3.5 h-3.5" />, onClick: () => dispatchAppTab('cotizador') },
          secondaryBtn: { label: 'Gestión de Escritos', icon: <FileText className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />, onClick: () => dispatchAppTab('escritos') },
        };
      case 'ministerio_publico':
        return {
          icon: <Scale className="w-5 h-5" />,
          subtitle: hasRealName
            ? `${isSectorPublicoUoc ? 'Sector Público / UOC' : 'Ministerio Público'} · Panel de ${rawName}`
            : `${isSectorPublicoUoc ? 'Sector Público / UOC' : 'Ministerio Público'} · Panel de Gestión`,
          primaryBtn: { label: 'Gestión de Escritos', icon: <FileText className="w-3.5 h-3.5" />, onClick: () => dispatchAppTab('escritos') },
          secondaryBtn: isSectorPublicoUoc
            ? { label: 'Contratos UOC', icon: <Briefcase className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />, onClick: () => dispatchAppTab('contratos_uoc') }
            : { label: 'Intervinientes', icon: <Users className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />, onClick: () => dispatchAppTab('personas') },
        };
    }
  }, [profileType, isSectorPublicoUoc, rawName]);

  // --- Configuración de las 4 Tarjetas KPI (exacta jerarquía de Escribano) ---
  interface KpiCardConfig {
    label: string;
    value: number;
    icon: React.ReactNode;
    iconBoxCls: string;
    onClick: () => void;
  }

  const kpiCards: KpiCardConfig[] = useMemo(() => {
    const blueCls =
      'w-12 h-12 bg-blue-50 dark:bg-blue-950/60 text-blue-500 dark:text-blue-400 rounded-2xl flex items-center justify-center shadow-inner transition-transform duration-300 group-hover:scale-110 group-hover:bg-blue-500 group-hover:text-white';
    const emeraldCls =
      'w-12 h-12 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-500 dark:text-emerald-400 rounded-2xl flex items-center justify-center shadow-inner transition-transform duration-300 group-hover:scale-110 group-hover:bg-emerald-500 group-hover:text-white';
    const amberCls =
      'w-12 h-12 bg-amber-50 dark:bg-amber-950/60 text-amber-500 dark:text-amber-400 rounded-2xl flex items-center justify-center shadow-inner transition-transform duration-300 group-hover:scale-110 group-hover:bg-amber-500 group-hover:text-white';
    const indigoCls =
      'w-12 h-12 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-500 dark:text-indigo-400 rounded-2xl flex items-center justify-center shadow-inner transition-transform duration-300 group-hover:scale-110 group-hover:bg-indigo-500 group-hover:text-white';

    switch (profileType) {
      case 'abogado':
        return [
          {
            label: 'Causas Activas',
            value: activeLegalExpedientes.length,
            icon: <Scale className="w-6 h-6" />,
            iconBoxCls: blueCls,
            onClick: () => onOpenLegalKpiModal?.('activas'),
          },
          {
            label: 'Plazos Críticos',
            value: criticalLegalDeadlines.length,
            icon: <AlertTriangle className="w-6 h-6" />,
            iconBoxCls: emeraldCls,
            onClick: () => onOpenLegalKpiModal?.('criticos'),
          },
          {
            label: 'Próximos Vencimientos',
            value: warningLegalDeadlines.length,
            icon: <CalendarClock className="w-6 h-6" />,
            iconBoxCls: amberCls,
            onClick: () => onOpenLegalKpiModal?.('proximos'),
          },
          {
            label: 'Escritos Guardados',
            value: escritos.length,
            icon: <FileText className="w-6 h-6" />,
            iconBoxCls: indigoCls,
            onClick: () => onOpenOverlay('escritos'),
          },
        ];

      case 'contador':
        return [
          {
            label: 'Clientes',
            value: personas.length,
            icon: <Users className="w-6 h-6" />,
            iconBoxCls: blueCls,
            onClick: () => onOpenOverlay('personas'),
          },
          {
            label: 'Vencimientos DNIT',
            value: contadorDnitDocs.length,
            icon: <CalendarClock className="w-6 h-6" />,
            iconBoxCls: emeraldCls,
            onClick: () =>
              setCustomModal({
                title: 'Vencimientos y Declaraciones DNIT',
                subtitle: `${contadorDnitDocs.length} registros tributarios`,
                kind: 'escritos',
                items: contadorDnitDocs,
              }),
          },
          {
            label: 'Pendientes',
            value: contadorPendientesPagares.length,
            icon: <Clock className="w-6 h-6" />,
            iconBoxCls: amberCls,
            onClick: () =>
              setCustomModal({
                title: 'Obligaciones y Cobros Pendientes',
                subtitle: `${contadorPendientesPagares.length} registros pendientes`,
                kind: 'pagares',
                items: contadorPendientesPagares,
              }),
          },
          {
            label: 'Reportes',
            value: escritos.length,
            icon: <FileText className="w-6 h-6" />,
            iconBoxCls: indigoCls,
            onClick: () => onOpenOverlay('escritos'),
          },
        ];

      case 'inmobiliario':
        return [
          {
            label: 'Propiedades',
            value: inmobPropiedadesDocs.length,
            icon: <Building2 className="w-6 h-6" />,
            iconBoxCls: blueCls,
            onClick: () =>
              setCustomModal({
                title: 'Propiedades e Inmuebles',
                subtitle: `${inmobPropiedadesDocs.length} fichas y transferencias registradas`,
                kind: 'escritos',
                items: inmobPropiedadesDocs,
              }),
          },
          {
            label: 'Contratos Activos',
            value: inmobContratosDocs.length,
            icon: <FileText className="w-6 h-6" />,
            iconBoxCls: emeraldCls,
            onClick: () =>
              setCustomModal({
                title: 'Contratos Inmobiliarios Activos',
                subtitle: `${inmobContratosDocs.length} contratos registrados`,
                kind: 'escritos',
                items: inmobContratosDocs,
              }),
          },
          {
            label: 'Cobros',
            value: inmobCobrosPagares.length,
            icon: <DollarSign className="w-6 h-6" />,
            iconBoxCls: amberCls,
            onClick: () => onOpenOverlay('pagares'),
          },
          {
            label: 'Leads',
            value: personas.length,
            icon: <Users className="w-6 h-6" />,
            iconBoxCls: indigoCls,
            onClick: () => onOpenOverlay('personas'),
          },
        ];

      case 'playero':
        return [
          {
            label: 'Stock Vehículos',
            value: playeroVehiculos.length,
            icon: <Car className="w-6 h-6" />,
            iconBoxCls: blueCls,
            onClick: () =>
              setCustomModal({
                title: 'Stock de Vehículos Cotizados',
                subtitle: `${playeroVehiculos.length} unidades registradas en cotizaciones`,
                kind: 'vehiculos',
                items: playeroVehiculos,
              }),
          },
          {
            label: 'Ventas',
            value: playeroVentasDocs.length,
            icon: <CheckCircle2 className="w-6 h-6" />,
            iconBoxCls: emeraldCls,
            onClick: () =>
              setCustomModal({
                title: 'Ventas y Entregas Registradas',
                subtitle: `${playeroVentasDocs.length} boletos, entregas o señas`,
                kind: 'escritos',
                items: playeroVentasDocs,
              }),
          },
          {
            label: 'Cuotas',
            value: playeroCuotasPendientesCount,
            icon: <Clock className="w-6 h-6" />,
            iconBoxCls: amberCls,
            onClick: () => onOpenOverlay('pagares'),
          },
          {
            label: 'Leads',
            value: personas.length,
            icon: <Users className="w-6 h-6" />,
            iconBoxCls: indigoCls,
            onClick: () => onOpenOverlay('personas'),
          },
        ];

      case 'ministerio_publico': {
        const procesosItems = uocActiveContracts.length > 0 ? uocActiveContracts : escritos;
        const procesosKind = uocActiveContracts.length > 0 ? 'contratos' : 'escritos';
        const contratosItems = uocContratos.length > 0 ? uocContratos : mpContratosDocs;
        const contratosKind = uocContratos.length > 0 ? 'contratos' : 'escritos';

        return [
          {
            label: 'Procesos Activos',
            value: procesosItems.length,
            icon: <Scale className="w-6 h-6" />,
            iconBoxCls: blueCls,
            onClick: () =>
              setCustomModal({
                title: 'Procesos Activos',
                subtitle: `${procesosItems.length} actuaciones o procesos vigentes`,
                kind: procesosKind,
                items: procesosItems,
              }),
          },
          {
            label: 'Plazos Críticos',
            value: uocCriticalContracts.length,
            icon: <AlertTriangle className="w-6 h-6" />,
            iconBoxCls: emeraldCls,
            onClick: () =>
              setCustomModal({
                title: 'Plazos Críticos (≤ 30 días)',
                subtitle: `${uocCriticalContracts.length} vencimientos próximos o vencidos`,
                kind: 'contratos',
                items: uocCriticalContracts.map((r) => r.contrato),
              }),
          },
          {
            label: 'Contratos',
            value: contratosItems.length,
            icon: <Briefcase className="w-6 h-6" />,
            iconBoxCls: amberCls,
            onClick: () =>
              setCustomModal({
                title: 'Contratos Registrados',
                subtitle: `${contratosItems.length} contratos registrados`,
                kind: contratosKind,
                items: contratosItems,
              }),
          },
          {
            label: 'Dictámenes',
            value: mpDictamenesDocs.length,
            icon: <FileText className="w-6 h-6" />,
            iconBoxCls: indigoCls,
            onClick: () =>
              setCustomModal({
                title: 'Dictámenes y Actuaciones',
                subtitle: `${mpDictamenesDocs.length} dictámenes, resoluciones y notas`,
                kind: 'escritos',
                items: mpDictamenesDocs,
              }),
          },
        ];
      }
    }
  }, [
    profileType,
    activeLegalExpedientes.length,
    criticalLegalDeadlines.length,
    warningLegalDeadlines.length,
    escritos,
    personas.length,
    contadorDnitDocs,
    contadorPendientesPagares,
    inmobPropiedadesDocs,
    inmobContratosDocs,
    inmobCobrosPagares.length,
    playeroVehiculos,
    playeroVentasDocs,
    playeroCuotasPendientesCount,
    uocActiveContracts,
    uocCriticalContracts,
    uocContratos,
    mpContratosDocs,
    mpDictamenesDocs,
    onOpenLegalKpiModal,
    onOpenOverlay,
  ]);

  // --- Datos reales para Gráfico Donut (Resumen 30 días) ---
  const donutMeta = useMemo(() => {
    if (profileType === 'abogado') {
      const alDiaCount = Math.max(
        0,
        upcomingLegalDeadlines.length - criticalLegalDeadlines.length - warningLegalDeadlines.length
      );
      return {
        title: 'Estado de Causas y Plazos',
        description:
          'Distribución operativa de plazos procesales vigentes, vencimientos próximos y actuaciones cumplidas.',
        data: [
          { name: 'Críticos (≤ 3d)', value: criticalLegalDeadlines.length, color: '#ef4444' },
          { name: 'Próximos (4–7d)', value: warningLegalDeadlines.length, color: '#f59e0b' },
          { name: 'Al día (> 7d)', value: alDiaCount, color: '#3b82f6' },
          { name: 'Cumplidas', value: completedLegalDeadlines.length, color: '#10b981' },
        ],
      };
    }

    if (profileType === 'ministerio_publico') {
      return {
        title: 'Gestión Fiscal y Procesos',
        description:
          'Distribución de escritos, dictámenes, contratos y actuaciones registradas en los últimos 30 días.',
        data: fiscalChartData,
      };
    }

    const pagaresTotal = chartData.reduce((acc, item) => acc + item.value, 0);
    if (pagaresTotal === 0 && fiscalChartData.length > 0) {
      return {
        title: 'Resumen Operativo (30 días)',
        description:
          'Distribución de documentos y actuaciones registradas en los últimos 30 días según su categoría.',
        data: fiscalChartData,
      };
    }

    return {
      title:
        profileType === 'playero'
          ? 'Estado de Cuotas (30 días)'
          : profileType === 'inmobiliario'
            ? 'Estado de Cobros (30 días)'
            : 'Estado de Vencimientos (30 días)',
      description:
        'Distribución de registros de los últimos 30 días según su estado operativo (Pendiente, Cobrado, Vencido, Anulado).',
      data: chartData,
    };
  }, [
    profileType,
    upcomingLegalDeadlines.length,
    criticalLegalDeadlines.length,
    warningLegalDeadlines.length,
    completedLegalDeadlines.length,
    fiscalChartData,
    chartData,
  ]);

  const donutTotalValue = useMemo(
    () => donutMeta.data.reduce((sum, item) => sum + (Number(item.value) || 0), 0),
    [donutMeta.data]
  );

  // --- Notificaciones: determinar pills y columnas ---
  const showRightNotifColumn = isWhatsAppEnabled || profileType === 'abogado';

  return (
    <>
      <div className="w-full flex flex-col gap-4 md:gap-5">
      {/* 1. ENCABEZADO COMPACTO (ESTRUCTURA EXACTA ESCRIBANO) */}
      <div className="bg-white dark:bg-[#121824]/90 border border-slate-200 dark:border-slate-800 rounded-xl px-5 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg p-2 shrink-0">
            {headerMeta.icon}
          </div>
          <div className="min-w-0">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight truncate">
              Tablero Principal
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {headerMeta.subtitle}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={headerMeta.secondaryBtn.onClick}
            className="h-9 px-3.5 text-xs font-medium rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {headerMeta.secondaryBtn.icon}
            <span>{headerMeta.secondaryBtn.label}</span>
          </button>
          <button
            type="button"
            onClick={headerMeta.primaryBtn.onClick}
            className="h-9 px-3.5 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {headerMeta.primaryBtn.icon}
            <span>{headerMeta.primaryBtn.label}</span>
          </button>
        </div>
      </div>

      {/* 2. CENTRO DE NOTIFICACIONES COMPACTO (PLANTILLA ESCRIBANO) */}
      <section className={`rounded-2xl border p-4 transition-all ${notifSurfaceCls}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 border-b border-slate-100 dark:border-slate-800/80">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-slate-900 dark:bg-slate-800 text-amber-400 flex items-center justify-center shrink-0">
              <Bell className="w-3.5 h-3.5" />
            </div>
            <h3 className="text-sm font-extrabold font-serif text-slate-900 dark:text-slate-100">
              Centro de Notificaciones
            </h3>
          </div>

          {profileType === 'abogado' ? (
            (criticalLegalDeadlines.length > 0 || warningLegalDeadlines.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                {criticalLegalDeadlines.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
                    {criticalLegalDeadlines.length} crítico{criticalLegalDeadlines.length > 1 ? 's' : ''}
                  </span>
                )}
                {warningLegalDeadlines.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    {warningLegalDeadlines.length} próximo{warningLegalDeadlines.length > 1 ? 's' : ''} (7d)
                  </span>
                )}
              </div>
            )
          ) : profileType === 'ministerio_publico' ? (
            uocCriticalContracts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                  {uocCriticalContracts.length} plazo{uocCriticalContracts.length > 1 ? 's' : ''} crítico{uocCriticalContracts.length > 1 ? 's' : ''}
                </span>
              </div>
            )
          ) : (
            pagareAlertItems.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                {pagaresVencidosCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
                    {pagaresVencidosCount} vencido{pagaresVencidosCount > 1 ? 's' : ''}
                  </span>
                )}
                {pagaresProximosCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    {pagaresProximosCount} por vencer (5d)
                  </span>
                )}
              </div>
            )
          )}
        </div>

        <div className={`grid grid-cols-1 ${showRightNotifColumn ? 'lg:grid-cols-2' : ''} gap-3`}>
          {/* Columna Izquierda: Alertas compactas */}
          <div className="rounded-xl border border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-[#0B0F17]/60 p-3 flex flex-col justify-center">
            {profileType === 'abogado' ? (
              <>
                {legalDraftError && (
                  <div className="mb-2 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-rose-700 dark:text-rose-300 font-semibold">
                    <span className="truncate">{legalDraftError}</span>
                    <button
                      type="button"
                      onClick={() => onDismissLegalDraftError?.()}
                      className="p-0.5 rounded hover:bg-rose-100 dark:hover:bg-rose-900/50 cursor-pointer shrink-0"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}

                {upcomingLegalDeadlines.length === 0 ? (
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span className="truncate">Sin plazos procesales próximos a vencer</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => dispatchAppTab('expedientes')}
                      className="text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <span>Ver todos</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span className="text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                          Alertas de Plazos ({upcomingLegalDeadlines.length})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => dispatchAppTab('expedientes')}
                        className="text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>Ver todos</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                      {upcomingLegalDeadlines.slice(0, 8).map(({ expediente, plazo, diasRestantes }) => {
                        const isCritical = diasRestantes !== null && diasRestantes <= 3;
                        const isWarning = diasRestantes !== null && diasRestantes > 3 && diasRestantes <= 7;
                        const rowKey = `${expediente.id}::${plazo.id}`;
                        const isDraftingThis = draftingPlazoKey === rowKey;

                        return (
                          <div
                            key={rowKey}
                            className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#121824] px-2.5 py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 text-[10px] font-bold">
                                <span
                                  className={`px-1.5 py-0.5 uppercase rounded border whitespace-nowrap ${
                                    isCritical
                                      ? 'bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 border-red-300 dark:border-red-800'
                                      : isWarning
                                        ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                                  }`}
                                >
                                  {getLegalDaysLabel(diasRestantes)}
                                </span>
                                <span className="text-slate-400 font-mono">{formatDateShort(plazo.fechaVencimiento)}</span>
                              </div>
                              <p className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                                {plazo.titulo}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {expediente.caratula}
                              </p>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => onOpenExpediente?.(expediente.id)}
                                className="px-2 py-1 rounded-md text-[10px] font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                Abrir
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(draftingPlazoKey)}
                                onClick={() => onRedactarPlazo?.(expediente, plazo)}
                                className="px-2 py-1 rounded-md text-[10px] font-bold bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 text-white inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                              >
                                {isDraftingThis ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                <span>Escrito IA</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            ) : profileType === 'ministerio_publico' ? (
              uocCriticalContracts.length === 0 ? (
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span className="truncate">Sin vencimientos críticos registrados</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => dispatchAppTab(isSectorPublicoUoc ? 'contratos_uoc' : 'escritos')}
                    className="text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <span>Ver todos</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span className="text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                        Alertas de Contratos y Plazos
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => dispatchAppTab(isSectorPublicoUoc ? 'contratos_uoc' : 'escritos')}
                      className="text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>Ver todos</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {uocCriticalContracts.map(({ contrato, diffDays }) => (
                      <div
                        key={contrato.id}
                        className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#121824] px-2.5 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1 text-xs">
                          <span className="font-bold text-slate-900 dark:text-slate-100 truncate block">
                            {contrato.proveedor || contrato.numeroContrato || 'Contrato'}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Nº {contrato.numeroContrato || 'S/N'} · {getLegalDaysLabel(diffDays)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => dispatchAppTab(isSectorPublicoUoc ? 'contratos_uoc' : 'escritos')}
                          className="px-2 py-1 rounded-md text-[10px] font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
                        >
                          Revisar
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )
            ) : pagareAlertItems.length === 0 ? (
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    {profileType === 'playero'
                      ? 'Sin cuotas o pagarés próximos a vencer'
                      : profileType === 'inmobiliario'
                        ? 'Sin cobros o pagarés próximos a vencer'
                        : 'Sin vencimientos de cobro próximos'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => dispatchAppTab('pagares')}
                  className="text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <span>Ver todos</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      {profileType === 'playero'
                        ? 'Alertas de Cuotas y Pagarés'
                        : profileType === 'inmobiliario'
                          ? 'Alertas de Cobros'
                          : 'Alertas de Vencimientos'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => dispatchAppTab('pagares')}
                    className="text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Ver todos</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>

                <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                  {pagareAlertItems.map((item) => {
                    const { pagare, status, diffDays, dueDate, deudorNombre } = item;
                    const correlativoStr = String(pagare.correlativo || 'S/N').padStart(4, '0');
                    const monCode = (pagare.moneda || 'PYG').toUpperCase();
                    const monPrefix = monCode === 'USD' ? 'US$' : monCode === 'BRL' ? 'R$' : 'Gs.';
                    const montoFmt = `${monPrefix} ${formatCurrencyValue(
                      pagare.valor_total || (pagare as any).monto || 0,
                      monCode
                    )}`;
                    const fechaFmt = dueDate.toLocaleDateString('es-PY', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                    });
                    const absDays = Math.abs(diffDays);
                    const badgeText =
                      status === 'vencido'
                        ? absDays === 1
                          ? 'Vencido 1d'
                          : `Vencido ${absDays}d`
                        : diffDays === 0
                          ? 'Vence hoy'
                          : diffDays === 1
                            ? 'Vence en 1d'
                            : `Vence en ${diffDays}d`;

                    return (
                      <div
                        key={pagare.id}
                        className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#121824] px-2.5 py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-black uppercase rounded border whitespace-nowrap ${
                              status === 'vencido'
                                ? 'bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 border-red-300 dark:border-red-800'
                                : 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                            }`}
                          >
                            {badgeText}
                          </span>
                          <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                            {deudorNombre}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            Nº {correlativoStr} ·{' '}
                            <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">{montoFmt}</span>{' '}
                            · {fechaFmt}
                          </span>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => (onNavigateTab ? onNavigateTab('pagares') : onEditPagare(pagare.id))}
                            className="px-2 py-1 rounded-md text-[10px] font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            Ir a Pagarés
                          </button>

                          {isWhatsAppEnabled && (
                            <button
                              type="button"
                              onClick={() => onSendPagareWhatsApp(pagare)}
                              className="px-2 py-1 rounded-md text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <MessageCircle className="w-3 h-3" />
                              <span>Recordar</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Columna Derecha: WhatsApp & Secretaría O.L.G.A. Compacta */}
          {showRightNotifColumn && (
            <div className="rounded-xl border border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-[#0B0F17]/60 p-3 flex flex-col justify-center space-y-2.5">
              {profileType === 'abogado' && secretariaSchedule && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={secretariaSchedule.recordatorioActivo}
                        onClick={() => onToggleSecretariaActivo?.()}
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border transition-colors cursor-pointer shrink-0 ${
                          secretariaSchedule.recordatorioActivo
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-slate-300 dark:border-slate-700'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            secretariaSchedule.recordatorioActivo ? 'bg-emerald-600' : 'bg-slate-400'
                          }`}
                        />
                        <span>{secretariaSchedule.recordatorioActivo ? 'Secretaría ON' : 'Secretaría OFF'}</span>
                      </button>
                      <span className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        {formatSecretariaScheduleSummary(secretariaSchedule)}
                        {legalWaPhone ? ` · ${formatAbogadoWhatsAppDisplay(legalWaPhone)}` : ''}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenParteModal?.({
                            expediente: upcomingLegalDeadlines[0]?.expediente || activeLegalExpedientes[0] || null,
                            plazo: upcomingLegalDeadlines[0]?.plazo || null,
                            isScheduledTrigger: false,
                            mode: 'urgente',
                          })
                        }
                        className="px-2 py-1 rounded-lg bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
                        <span>Urgente</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenParteModal?.({
                            expediente: upcomingLegalDeadlines[0]?.expediente || activeLegalExpedientes[0] || null,
                            plazo: upcomingLegalDeadlines[0]?.plazo || null,
                            isScheduledTrigger: false,
                            mode: 'general',
                          })
                        }
                        className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <MessageCircle className="w-3 h-3" />
                        <span>Parte WA</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (setScheduleDraft && secretariaSchedule) setScheduleDraft(secretariaSchedule);
                          setShowLegalScheduleEditor?.((prev) => !prev);
                        }}
                        className="px-2 py-1 rounded-lg bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Calendar className="w-3 h-3" />
                        <span>{showLegalScheduleEditor ? 'Cerrar' : 'Programar'}</span>
                      </button>
                    </div>
                  </div>

                  {legalScheduleFeedback && (
                    <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      {legalScheduleFeedback}
                    </p>
                  )}

                  {showLegalScheduleEditor && scheduleDraft && setScheduleDraft && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141E] p-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div>
                        <label className="block text-[9px] font-black uppercase text-slate-500 mb-1">Cada días</label>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          value={scheduleDraft.frecuenciaDias}
                          onChange={(e) =>
                            setScheduleDraft((prev) => ({
                              ...prev,
                              frecuenciaDias: sanitizeFrecuenciaDias(e.target.value),
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1 text-xs font-bold text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black uppercase text-slate-500 mb-1">Hora</label>
                        <input
                          type="time"
                          value={scheduleDraft.horaEnvio}
                          onChange={(e) =>
                            setScheduleDraft((prev) => ({
                              ...prev,
                              horaEnvio: sanitizeHoraEnvio(e.target.value),
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1 text-xs font-bold text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="flex flex-col justify-center gap-1 text-[11px] text-slate-700 dark:text-slate-300">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={scheduleDraft.incluirSabado}
                            onChange={(e) =>
                              setScheduleDraft((prev) => ({ ...prev, incluirSabado: e.target.checked }))
                            }
                          />
                          <span>Sábados</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={scheduleDraft.incluirDomingo}
                            onChange={(e) =>
                              setScheduleDraft((prev) => ({ ...prev, incluirDomingo: e.target.checked }))
                            }
                          />
                          <span>Domingos</span>
                        </label>
                      </div>
                      <div className="flex items-end">
                        <button
                          type="button"
                          disabled={isSavingLegalSchedule}
                          onClick={() => onSaveLegalSchedule?.()}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          {isSavingLegalSchedule ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                          <span>Guardar</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {isWhatsAppEnabled && (
                <div className={profileType === 'abogado' ? 'pt-2 border-t border-slate-200/70 dark:border-slate-800/80 space-y-2' : 'space-y-2'}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <Bot className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                        {waPendingThreadsCount === 0
                          ? 'Sin chats pendientes'
                          : `${waPendingThreadsCount} ${
                              waPendingThreadsCount === 1
                                ? 'chat pendiente por revisar'
                                : 'chats pendientes por revisar'
                            }`}
                      </span>
                      {isLoadingWaMonitor && <Loader2 className="w-3 h-3 text-emerald-600 animate-spin shrink-0" />}
                    </div>

                    <button
                      type="button"
                      onClick={() => onNavigateTab?.('whatsapp')}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <span>Abrir Bandeja</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>

                  {waActivities.length > 0 ? (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
                      {waActivities.slice(0, 5).map((act) => {
                        const horaFmt = (() => {
                          try {
                            return new Intl.DateTimeFormat('es-PY', {
                              hour: '2-digit',
                              minute: '2-digit',
                              day: '2-digit',
                              month: '2-digit',
                            }).format(new Date(act.timestampMs));
                          } catch {
                            return '';
                          }
                        })();

                        return (
                          <div
                            key={act.id}
                            className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#121824] px-2.5 py-1.5 flex items-center justify-between gap-2"
                          >
                            <p className="text-[11px] text-slate-700 dark:text-slate-200 truncate">
                              <span className="font-bold">O.L.G.A.</span> respondió a{' '}
                              <span className="font-bold text-slate-900 dark:text-white">{act.pushName}</span> ({act.messagesCount}{' '}
                              {act.messagesCount === 1 ? 'msj' : 'msjs'})
                              {horaFmt ? ` · ${horaFmt}` : ''}
                            </p>
                            <button
                              type="button"
                              onClick={() => onNavigateTab?.('whatsapp')}
                              className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-emerald-950/60 dark:hover:text-emerald-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Revisar
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {waMonitorError ? waMonitorError : 'Sin respuestas automáticas recientes en ausencia.'}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 3. FILA DE 4 TARJETAS KPI (COMPACTA, MISMA ESTÉTICA ESCRIBANO) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-5">
        {kpiCards.map((card) => (
          <div
            key={card.label}
            className={`group relative rounded-[1.75rem] p-5 flex flex-col gap-3 overflow-hidden transition-all duration-300 hover:shadow-lg hover:-translate-y-1 ${cardSurfaceCls}`}
          >
            <div className={card.iconBoxCls}>{card.icon}</div>
            <div>
              <p className="text-xs font-black uppercase tracking-widest text-slate-400 mb-0.5">
                {card.label}
              </p>
              <p className="text-3xl font-black text-slate-800 dark:text-white">
                <SmoothCountUp end={card.value} />
              </p>
            </div>
            <div className="absolute inset-0 bg-slate-900/5 dark:bg-slate-950/40 backdrop-blur-[2px] opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-center justify-center">
              <button
                type="button"
                onClick={card.onClick}
                className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700 shadow-xl px-5 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center gap-2 translate-y-4 group-hover:translate-y-0 transition-transform duration-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Ver Detalles <ChevronRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* 4. RESUMEN OPERATIVO COMPACTO + ACCESO DIRECTO A ESCRITOS */}
      <div className={`rounded-3xl p-5 flex flex-col gap-4 ${cardSurfaceCls}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl flex items-center justify-center shrink-0">
              <PieChartIcon className="w-4 h-4" />
            </div>
            <h3 className="text-base font-extrabold text-slate-800 dark:text-white tracking-tight truncate">
              {donutMeta.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => dispatchAppTab('escritos')}
            className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <span>Ir a Escritos</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex flex-col md:flex-row md:items-center gap-5">
          <div className="flex flex-col flex-1 min-w-0 gap-3">
            <p className="text-slate-500 dark:text-slate-400 text-xs leading-relaxed max-w-lg">
              {donutMeta.description}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
              {donutMeta.data.map((entry) => (
                <div
                  key={entry.name}
                  className="flex items-center gap-2.5 rounded-xl bg-slate-50/70 dark:bg-[#0B0F17]/50 border border-slate-100 dark:border-slate-800/80 px-3 py-1.5"
                >
                  <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: entry.color }} />
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200 flex-1 truncate">
                    {entry.name}
                  </span>
                  <span className="text-xs font-black text-slate-900 dark:text-white tabular-nums">{entry.value}</span>
                </div>
              ))}
              {donutMeta.data.length === 0 && (
                <p className="text-xs font-semibold text-slate-400 sm:col-span-2">
                  Aún no hay registros suficientes en los últimos 30 días.
                </p>
              )}
            </div>
          </div>

          <div className="h-[175px] w-full md:w-[230px] shrink-0">
            {donutTotalValue > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={donutMeta.data}
                    cx="50%"
                    cy="50%"
                    innerRadius={44}
                    outerRadius={70}
                    paddingAngle={4}
                    dataKey="value"
                    stroke="none"
                  >
                    {donutMeta.data.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      borderRadius: '14px',
                      border: 'none',
                      boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
                    }}
                    itemStyle={{ color: '#0f172a', fontWeight: 'bold' }}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full w-full rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 flex flex-col items-center justify-center text-center p-4">
                <PieChartIcon className="w-7 h-7 text-slate-300 dark:text-slate-700 mb-1.5" />
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  Sin movimientos en los últimos 30 días
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
      </div>

      {/* Modal de Detalle para métricas segmentadas de perfiles no-Escribano */}
      {customModal && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/50 dark:bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setCustomModal(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[85vh] rounded-3xl bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base md:text-lg font-black font-serif text-slate-900 dark:text-white">
                  {customModal.title}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{customModal.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setCustomModal(null)}
                className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-2.5 flex-1">
              {customModal.items.length === 0 ? (
                <p className="text-sm text-slate-400 text-center py-8 font-semibold">
                  No hay registros en esta categoría todavía.
                </p>
              ) : (
                customModal.items.map((item: any, idx: number) => {
                  if (customModal.kind === 'vehiculos') {
                    return (
                      <div
                        key={item.id || idx}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {[item.marca, item.modelo, item.anio].filter(Boolean).join(' ')}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                            {[
                              item.chasisChapa ? `Chapa/Chasis: ${item.chasisChapa}` : null,
                              item.cliente ? `Cliente: ${item.cliente}` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'Unidad cotizada'}
                          </p>
                        </div>
                        <span className="text-xs font-black text-slate-800 dark:text-slate-200 shrink-0">
                          {item.moneda === 'USD' ? 'US$ ' : 'Gs. '}
                          {formatCurrencyValue(Number(item.precioVehiculo) || 0, item.moneda || 'PYG')}
                        </span>
                      </div>
                    );
                  }

                  if (customModal.kind === 'contratos') {
                    return (
                      <div
                        key={item.id || idx}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {item.proveedor || item.numeroContrato || 'Contrato'}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                            Nº {item.numeroContrato || 'S/N'} · Vence: {formatDateShort(item.fechaVencimiento)}
                          </p>
                        </div>
                        <span className="text-xs font-black text-slate-800 dark:text-slate-200 shrink-0">
                          Gs. {formatCurrencyValue(Number(item.montoAdjudicado) || 0, 'PYG')}
                        </span>
                      </div>
                    );
                  }

                  if (customModal.kind === 'pagares') {
                    return (
                      <div
                        key={item.id || idx}
                        onClick={() => {
                          setCustomModal(null);
                          if (item.id) onEditPagare(item.id);
                        }}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 flex items-center justify-between gap-3 cursor-pointer hover:border-slate-300 dark:hover:border-slate-700"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            Pagaré Nº {item.correlativo || String(item.id || '').slice(0, 6)} · {item.deudor_nombre_raw || 'Deudor'}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Vencimiento: {item.fecha_primer_pago || 'No definida'}
                          </p>
                        </div>
                        <span className="text-xs font-black text-emerald-600 dark:text-emerald-400 shrink-0">
                          {formatCurrencyValue(Number(item.valor_total) || 0, item.moneda || 'PYG')}
                        </span>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={item.id || idx}
                      onClick={() => {
                        setCustomModal(null);
                        if (item.texto) {
                          onOpenDocument?.(
                            item.texto,
                            item.id,
                            item.tipo || 'Escrito',
                            item.categoria || 'General',
                            'blanca',
                            true
                          );
                        }
                      }}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 flex items-center justify-between gap-3 cursor-pointer hover:border-slate-300 dark:hover:border-slate-700"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {item.tipo || 'Documento'}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {item.categoria || 'General'} · {item.texto ? String(item.texto).slice(0, 90) : ''}
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-bold text-slate-700 dark:text-slate-200 shrink-0">
                        Abrir
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex justify-end bg-slate-50/70 dark:bg-slate-900/40">
              <button
                type="button"
                onClick={() => {
                  const targetTab =
                    customModal.kind === 'vehiculos'
                      ? 'cotizador'
                      : customModal.kind === 'contratos'
                        ? isSectorPublicoUoc
                          ? 'contratos_uoc'
                          : 'escritos'
                        : customModal.kind === 'pagares'
                          ? 'pagares'
                          : 'escritos';
                  setCustomModal(null);
                  dispatchAppTab(targetTab);
                }}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white dark:text-slate-950 text-white text-xs font-bold cursor-pointer transition-colors"
              >
                {customModal.kind === 'vehiculos'
                  ? 'Ir al Cotizador'
                  : customModal.kind === 'contratos' && isSectorPublicoUoc
                    ? 'Ir a Contratos UOC'
                    : customModal.kind === 'pagares'
                      ? 'Ir a Pagarés'
                      : 'Ir a Gestión de Escritos'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
