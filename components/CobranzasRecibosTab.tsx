import React, { useState, useEffect, useMemo, useRef } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  addDoc,
  getDocs,
  query,
  where,
  limit,
  doc,
  updateDoc,
  deleteDoc,
  getDoc,
  setDoc,
  serverTimestamp,
  arrayUnion,
} from 'firebase/firestore';
import { jsPDF } from 'jspdf';
import {
  Receipt,
  Search,
  Check,
  X,
  Printer,
  Download,
  MessageCircle,
  Trash2,
  Loader2,
  UserSearch,
  Building2,
  CreditCard,
  Banknote,
  Landmark,
  FileCheck2,
  Eye,
  EyeOff,
  RotateCcw,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Link2,
  Plus,
  FileText,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react';
import { auth, db } from '../services/auth';
import { useWorkspace } from '../hooks/useWorkspace';
import {
  consultarRUC as consultarRucLocalService,
  formatearRUCConDV,
  calcularDVParaguay,
} from '../services/dnitService';
import { downloadPdfFromBase64, sanitizePdfFileName } from '../services/pdfExport';
import { WhatsAppSendModal } from './WhatsAppSendModal';
import {
  FacturaElectronicaSifenPanel,
  FacturaPrefillFromRecibos,
  FacturaSifenRecord,
  SifenEstadoCuenta,
  normalizeSifenEstado,
  buildFullSifenPdfUrl,
  buildWhatsappFacturaHref,
  formatGs,
  DNIT_CONSULTA_BASE,
} from './FacturaElectronicaSifenPanel';
import { Persona, Expediente, GlobalConfig, formatDocClean } from '../types';
import { PresupuestoToCobranzasPayload } from '../types/presupuesto';

export type MonedaRecibo = 'PYG' | 'USD' | 'BRL';
export type MedioPagoRecibo = 'Efectivo' | 'Transferencia' | 'Cheque' | 'Depósito';
export type ModalidadPagoRecibo = '' | 'parcial' | 'total';
export type EstadoCuentaFactura = '' | 'parcial' | 'cancelada';
export type EstadoFacturacionRecibo =
  | 'pendiente_facturar'
  | 'facturado'
  | 'abono_credito'
  | 'reembolso_tasas';

export interface MembreteSnapshot {
  nombre: string;
  ruc: string;
  registro: string;
  direccion: string;
  telefono: string;
  email: string;
  logoUrl: string;
}

export interface ReciboOlga {
  id: string;
  numero: number;
  numeroFormateado: string;
  fecha: string; // YYYY-MM-DD
  moneda: MonedaRecibo;
  pagadorId?: string | null;
  pagadorNombre: string;
  pagadorDocumento: string;
  pagadorTelefono?: string;
  pagadorEmail?: string;
  pagadorDireccion?: string;
  monto: number;
  montoLetras: string;
  saldoPendiente: number | null;
  medioPago: MedioPagoRecibo;
  referenciaPago?: string;
  concepto: string;
  conceptoOpciones?: string[];
  facturaCreditoNro?: string;
  facturaCreditoTotal?: number | null;
  acumuladoPagadoFactura?: number | null;
  estadoCuenta?: EstadoCuentaFactura;
  modalidadPago?: ModalidadPagoRecibo;
  vinculoTipo?: 'expediente' | 'contrato' | null;
  vinculoId?: string | null;
  vinculoLabel?: string | null;
  incluirMembrete: boolean;
  membreteSnapshot: MembreteSnapshot;
  estado: 'emitido' | 'anulado';
  estadoFacturacion?: EstadoFacturacionRecibo;
  soloReembolsoTasas?: boolean;
  facturaId?: string | null;
  facturaNumero?: string;
  facturaCdc?: string;
  anuladoAt?: string | null;
  anuladoPor?: string | null;
  motivoAnulacion?: string | null;
  userId: string;
  ownedByWorkspace: string;
  workspaceId: string;
  creator_id: string;
  creator_name: string;
  creator_role?: string;
  fechaCreacion: string;
  createdAt?: any;
}

const VALID_ESTADOS_FACTURACION: ReadonlySet<string> = new Set([
  'pendiente_facturar',
  'facturado',
  'abono_credito',
  'reembolso_tasas',
]);

function resolveEstadoFacturacion(recibo: {
  estadoFacturacion?: string;
  soloReembolsoTasas?: boolean;
  facturaCreditoNro?: string;
  facturaId?: string | null;
  facturaNumero?: string;
  facturaCdc?: string;
}): EstadoFacturacionRecibo {
  if (recibo.estadoFacturacion && VALID_ESTADOS_FACTURACION.has(recibo.estadoFacturacion)) {
    return recibo.estadoFacturacion as EstadoFacturacionRecibo;
  }
  if (recibo.soloReembolsoTasas) return 'reembolso_tasas';
  if (recibo.facturaCreditoNro && recibo.facturaCreditoNro.trim()) return 'abono_credito';
  if (recibo.facturaId || (recibo.facturaNumero && recibo.facturaNumero.trim()) || (recibo.facturaCdc && recibo.facturaCdc.trim())) {
    return 'facturado';
  }
  return 'pendiente_facturar';
}

function normalizeClientIdentityKey(documento?: string, nombre?: string): string {
  const docClean = String(documento || '')
    .split('-')[0]
    .replace(/[^\dA-Za-z]/g, '')
    .trim()
    .toLowerCase();
  if (docClean.length >= 4) return `doc:${docClean}`;
  const nomClean = String(nombre || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return nomClean ? `nom:${nomClean}` : '';
}

export interface CobranzasRecibosTabProps {
  currentUser?: any;
  userData?: any;
  customBranding?: any;
  config?: GlobalConfig;
  personas?: Persona[];
  expedientes?: Expediente[];
  logoInstitucional?: string | null;
  canUseWhatsApp?: boolean;
  esPlanFull?: boolean;
  isSuperAdmin?: boolean;
  presupuestoPrefill?: PresupuestoToCobranzasPayload | null;
  onConsumePresupuestoPrefill?: () => void;
}

interface ContratoVinculable {
  id: string;
  label: string;
  proveedor?: string;
}

interface PerfilCopyConfig {
  subtitulo: string;
  etiquetaPagador: string;
  placeholderPagador: string;
  etiquetaRegistro: string;
  presetsTalonario: string[];
  chipsConcepto: string[];
}

interface MonedaMeta {
  codigo: MonedaRecibo;
  simbolo: string;
  etiquetaCorta: string;
  nombre: string;
  decimales: number;
  placeholder: string;
}

const MONEDAS_CONFIG: Record<MonedaRecibo, MonedaMeta> = {
  PYG: {
    codigo: 'PYG',
    simbolo: 'Gs.',
    etiquetaCorta: 'Gs.',
    nombre: 'Guaraníes',
    decimales: 0,
    placeholder: '1.500.000',
  },
  USD: {
    codigo: 'USD',
    simbolo: 'U$',
    etiquetaCorta: 'U$',
    nombre: 'Dólares (USD)',
    decimales: 2,
    placeholder: '1.250,00',
  },
  BRL: {
    codigo: 'BRL',
    simbolo: 'R$',
    etiquetaCorta: 'R$',
    nombre: 'Reales (BRL)',
    decimales: 2,
    placeholder: '2.500,00',
  },
};

const MONEDAS_ORDEN: MonedaRecibo[] = ['PYG', 'USD', 'BRL'];

const CONSULTAR_RUC_ENDPOINT = 'https://us-central1-nipponguay.cloudfunctions.net/consultarRUC';

const MEDIOS_PAGO: { id: MedioPagoRecibo; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'Efectivo', label: 'Efectivo', icon: Banknote },
  { id: 'Transferencia', label: 'Transferencia', icon: Landmark },
  { id: 'Cheque', label: 'Cheque', icon: FileCheck2 },
  { id: 'Depósito', label: 'Depósito', icon: CreditCard },
];

const getPerfilCopy = (tipoPerfilRaw?: string): PerfilCopyConfig => {
  const tipo = String(tipoPerfilRaw || '').trim().toLowerCase();
  if (tipo === 'abogado') {
    return {
      subtitulo: 'Emisión de recibos de honorarios, gastos judiciales y control de cobranzas del estudio.',
      etiquetaPagador: 'Cliente / Representado',
      placeholderPagador: 'Nombre completo o razón social del cliente',
      etiquetaRegistro: 'Matrícula',
      presetsTalonario: ['Honorarios', 'Gastos Judiciales'],
      chipsConcepto: [
        'Honorarios Profesionales',
        'Gastos Judiciales y Tasas',
        'Adelanto de Gastos',
        'Cuota de Convenio',
        'Cancelación de Saldo',
      ],
    };
  }
  if (tipo === 'playero') {
    return {
      subtitulo: 'Registro de entregas iniciales, cuotas, refuerzos y comprobantes de cobro automotor.',
      etiquetaPagador: 'Comprador / Cliente',
      placeholderPagador: 'Nombre o razón social del comprador',
      etiquetaRegistro: 'RUC',
      presetsTalonario: ['Entrega / Cuota', 'Transferencia'],
      chipsConcepto: [
        'Entrega Inicial de Vehículo',
        'Pago de Cuota Mensual',
        'Refuerzo de Pago',
        'Gastos de Transferencia',
        'Cancelación Total',
      ],
    };
  }
  if (tipo === 'inmobiliario') {
    return {
      subtitulo: 'Recibos de alquileres, señas de reserva, comisiones y cobranzas inmobiliarias.',
      etiquetaPagador: 'Inquilino / Comprador',
      placeholderPagador: 'Nombre o razón social del pagador',
      etiquetaRegistro: 'RUC',
      presetsTalonario: ['Alquiler', 'Seña / Comisión'],
      chipsConcepto: [
        'Alquiler Mensual',
        'Seña de Reserva',
        'Comisión Inmobiliaria',
        'Entrega Inicial',
        'Expensas y Gastos',
      ],
    };
  }
  if (tipo === 'contador') {
    return {
      subtitulo: 'Recibos de honorarios contables, asesoría impositiva y trámites administrativos.',
      etiquetaPagador: 'Cliente / Contribuyente',
      placeholderPagador: 'Nombre o razón social del contribuyente',
      etiquetaRegistro: 'RUC / Reg.',
      presetsTalonario: ['Honorarios', 'Trámites DNIT/IPS'],
      chipsConcepto: [
        'Honorarios Contables Mensuales',
        'Asesoría Impositiva',
        'Elaboración de Balances',
        'Trámites DNIT / IPS',
        'Cancelación de Saldo',
      ],
    };
  }
  if (tipo === 'sector_publico_beta' || tipo === 'ministerio_publico') {
    return {
      subtitulo: 'Comprobantes de cobro, pagos recibidos y constancias administrativas de tesorería.',
      etiquetaPagador: 'Pagador / Interviniente',
      placeholderPagador: 'Nombre completo o razón social',
      etiquetaRegistro: 'Institución',
      presetsTalonario: ['Aranceles / Tasas', 'Reembolso'],
      chipsConcepto: [
        'Pago de Arancel / Tasa',
        'Entrega a Cuenta',
        'Reembolso de Gastos',
        'Pago de Cuota',
        'Cancelación de Saldo',
      ],
    };
  }
  return {
    subtitulo: 'Emisión ágil de recibos de dinero, honorarios notariales, tasas y seguimiento de saldos.',
    etiquetaPagador: 'Cliente / Otorgante',
    placeholderPagador: 'Nombre completo o razón social del otorgante',
    etiquetaRegistro: 'Reg. Notarial',
    presetsTalonario: ['Honorarios', 'Tasas / Gastos'],
    chipsConcepto: [
      'Honorarios Profesionales',
      'Gastos Registrales y Tasas RUN',
      'Certificación de Firmas',
      'Seña / Entrega Escritura',
      'Cancelación de Saldo',
    ],
  };
};

// ============================================================================
// Conversión de montos a letras en 3 monedas (Guaraníes, Dólares, Reales)
// ============================================================================
const UNIDADES = [
  '',
  'UN',
  'DOS',
  'TRES',
  'CUATRO',
  'CINCO',
  'SEIS',
  'SIETE',
  'OCHO',
  'NUEVE',
  'DIEZ',
  'ONCE',
  'DOCE',
  'TRECE',
  'CATORCE',
  'QUINCE',
  'DIECISÉIS',
  'DIECISIETE',
  'DIECIOCHO',
  'DIECINUEVE',
  'VEINTE',
  'VEINTIÚN',
  'VEINTIDÓS',
  'VEINTITRÉS',
  'VEINTICUATRO',
  'VEINTICINCO',
  'VEINTISÉIS',
  'VEINTISIETE',
  'VEINTIOCHO',
  'VEINTINUEVE',
];

const DECENAS = [
  '',
  'DIEZ',
  'VEINTE',
  'TREINTA',
  'CUARENTA',
  'CINCUENTA',
  'SESENTA',
  'SETENTA',
  'OCHENTA',
  'NOVENTA',
];

const CENTENAS = [
  '',
  'CIENTO',
  'DOSCIENTOS',
  'TRESCIENTOS',
  'CUATROCIENTOS',
  'QUINIENTOS',
  'SEISCIENTOS',
  'SETECIENTOS',
  'OCHOCIENTOS',
  'NOVECIENTOS',
];

const convertirGrupo = (n: number): string => {
  if (n === 0) return '';
  if (n === 100) return 'CIEN';
  const c = Math.floor(n / 100);
  const resto = n % 100;
  let texto = c > 0 ? CENTENAS[c] : '';
  if (resto > 0) {
    if (texto) texto += ' ';
    if (resto < 30) {
      texto += UNIDADES[resto];
    } else {
      const d = Math.floor(resto / 10);
      const u = resto % 10;
      texto += DECENAS[d];
      if (u > 0) texto += ` Y ${UNIDADES[u]}`;
    }
  }
  return texto;
};

const enteroALetras = (entero: number): { texto: string; exactoMillones: boolean } => {
  if (entero === 0) return { texto: 'CERO', exactoMillones: false };

  const partes: string[] = [];
  const milesMillones = Math.floor(entero / 1_000_000_000);
  const millones = Math.floor((entero % 1_000_000_000) / 1_000_000);
  const miles = Math.floor((entero % 1_000_000) / 1_000);
  const unidades = entero % 1_000;

  if (milesMillones > 0) {
    partes.push(milesMillones === 1 ? 'MIL' : `${convertirGrupo(milesMillones)} MIL`);
    if (millones === 0) {
      partes.push('MILLONES');
    }
  }

  if (millones > 0) {
    if (millones === 1 && milesMillones === 0) {
      partes.push('UN MILLÓN');
    } else {
      partes.push(`${convertirGrupo(millones)} MILLONES`);
    }
  }

  if (miles > 0) {
    partes.push(miles === 1 ? 'MIL' : `${convertirGrupo(miles)} MIL`);
  }

  if (unidades > 0) {
    let grp = convertirGrupo(unidades);
    if (unidades === 1) grp = 'UNO';
    partes.push(grp);
  }

  const texto = partes.join(' ').replace(/\s+/g, ' ').trim();
  const exactoMillones = (milesMillones > 0 || millones > 0) && miles === 0 && unidades === 0;
  return { texto, exactoMillones };
};

export const numeroAMonedaLetras = (monto: number, moneda: MonedaRecibo = 'PYG'): string => {
  const abs = Math.abs(Number(monto) || 0);
  const entero = Math.floor(abs + 1e-9);
  const centavos = moneda === 'PYG' ? 0 : Math.round((abs - entero) * 100);

  if (entero === 0 && centavos === 0) {
    if (moneda === 'USD') return 'DÓLARES ESTADOUNIDENSES CERO';
    if (moneda === 'BRL') return 'REALES CERO';
    return 'GUARANÍES CERO';
  }

  if (entero > 999_999_999_999) {
    return `${MONEDAS_CONFIG[moneda].nombre.toUpperCase()} ${formatMonto(abs, moneda)}`;
  }

  const { texto, exactoMillones } = enteroALetras(entero);
  const centavosTexto = centavos > 0 ? ` CON ${String(centavos).padStart(2, '0')}/100` : '';

  if (moneda === 'USD') {
    if (entero === 1 && centavos === 0) return 'UN DÓLAR ESTADOUNIDENSE';
    return exactoMillones && centavos === 0
      ? `${texto} DE DÓLARES ESTADOUNIDENSES`
      : `DÓLARES ESTADOUNIDENSES ${texto}${centavosTexto}`;
  }

  if (moneda === 'BRL') {
    if (entero === 1 && centavos === 0) return 'UN REAL';
    return exactoMillones && centavos === 0
      ? `${texto} DE REALES`
      : `REALES ${texto}${centavosTexto}`;
  }

  return exactoMillones ? `${texto} DE GUARANÍES` : `GUARANÍES ${texto}`;
};

const formatMonto = (value: number | null | undefined, moneda: MonedaRecibo = 'PYG'): string => {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return moneda === 'PYG' ? '0' : '0,00';
  if (moneda === 'PYG') {
    return new Intl.NumberFormat('es-PY', { maximumFractionDigits: 0 }).format(Math.round(num));
  }
  return new Intl.NumberFormat('es-PY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
};

const formatMontoConSimbolo = (value: number | null | undefined, moneda: MonedaRecibo = 'PYG'): string => {
  return `${MONEDAS_CONFIG[moneda].simbolo} ${formatMonto(value, moneda)}`;
};

const parseMontoInput = (raw: string, moneda: MonedaRecibo): number => {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 0;

  if (moneda === 'PYG') {
    const digits = trimmed.replace(/\D/g, '');
    if (!digits) return 0;
    const parsed = parseInt(digits, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  // Para USD / BRL aceptar formato paraguayo (1.250,50) o decimal con punto (1250.50)
  const clean = trimmed.replace(/[^\d.,]/g, '');
  if (!clean) return 0;

  const lastComma = clean.lastIndexOf(',');
  const lastDot = clean.lastIndexOf('.');

  let normalized = clean;
  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) {
      // 1.250,50 -> 1250.50
      normalized = clean.replace(/\./g, '').replace(',', '.');
    } else {
      // 1,250.50 -> 1250.50
      normalized = clean.replace(/,/g, '');
    }
  } else if (lastComma > -1) {
    const afterComma = clean.slice(lastComma + 1);
    if (afterComma.length <= 2) {
      normalized = clean.replace(',', '.');
    } else {
      normalized = clean.replace(/,/g, '');
    }
  } else if (lastDot > -1) {
    const parts = clean.split('.');
    if (parts.length === 2 && parts[1].length <= 2) {
      normalized = clean;
    } else {
      normalized = clean.replace(/\./g, '');
    }
  }

  const parsed = parseFloat(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 100) / 100;
};

const getFechaPartes = (isoDate: string): { dia: string; mes: string; anio: string } => {
  const parts = String(isoDate || '').split('-');
  if (parts.length === 3) {
    return {
      dia: parts[2].padStart(2, '0'),
      mes: parts[1].padStart(2, '0'),
      anio: parts[0],
    };
  }
  const now = new Date();
  return {
    dia: String(now.getDate()).padStart(2, '0'),
    mes: String(now.getMonth() + 1).padStart(2, '0'),
    anio: String(now.getFullYear()),
  };
};

const formatFechaLargaPY = (isoDate: string): string => {
  if (!isoDate) return '';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const meses = [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
  ];
  const anio = parseInt(parts[0], 10);
  const mesIdx = parseInt(parts[1], 10) - 1;
  const dia = parseInt(parts[2], 10);
  if (!Number.isFinite(anio) || mesIdx < 0 || mesIdx > 11 || !Number.isFinite(dia)) return isoDate;
  return `${dia} de ${meses[mesIdx]} de ${anio}`;
};

const getTodayIso = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const escapeHtml = (str: string): string => {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const formatNumeroRecibo = (num: number, fechaIso?: string): string => {
  const anio = (fechaIso || getTodayIso()).slice(0, 4) || String(new Date().getFullYear());
  return `REC-${anio}-${String(Math.max(1, num)).padStart(4, '0')}`;
};

// Dividir texto en dos renglones equilibrados para la banda de monto en letras
const dividirEnDosRenglones = (texto: string, maxLinea1 = 56): [string, string] => {
  const limpio = String(texto || '').trim();
  if (limpio.length <= maxLinea1) return [limpio, ''];
  const corte = limpio.lastIndexOf(' ', maxLinea1);
  if (corte <= 10) return [limpio.slice(0, maxLinea1), limpio.slice(maxLinea1).trim()];
  return [limpio.slice(0, corte).trim(), limpio.slice(corte + 1).trim()];
};

// Construir lista de opciones visibles en la banda "En concepto de" del talonario
const buildOpcionesConceptoDisplay = (recibo: ReciboOlga, presetsPerfil: string[]) => {
  const seleccionadas = new Set(recibo.conceptoOpciones || []);
  const items: { label: string; checked: boolean }[] = [];

  for (const p of presetsPerfil) {
    items.push({ label: p, checked: seleccionadas.has(p) });
  }

  const factLabel = recibo.facturaCreditoNro
    ? `Factura a Crédito Nº ${recibo.facturaCreditoNro}`
    : 'Factura a Crédito Nº/S';
  items.push({
    label: factLabel,
    checked: seleccionadas.has('Factura a Crédito') || Boolean(recibo.facturaCreditoNro),
  });

  items.push({
    label: 'Pago Parcial',
    checked: recibo.modalidadPago === 'parcial' || seleccionadas.has('Pago Parcial'),
  });
  items.push({
    label: 'Pago Total',
    checked: recibo.modalidadPago === 'total' || seleccionadas.has('Pago Total'),
  });
  items.push({
    label: 'Otros',
    checked: seleccionadas.has('Otros'),
  });

  return items;
};

const roundMoney = (value: number, moneda: MonedaRecibo): number => {
  if (!Number.isFinite(value)) return 0;
  if (moneda === 'PYG') return Math.round(value);
  return Math.round(value * 100) / 100;
};

const esFacturaCancelada = (recibo: ReciboOlga): boolean => {
  if (recibo.estadoCuenta === 'cancelada') return true;
  return Boolean(
    recibo.facturaCreditoNro &&
      recibo.facturaCreditoTotal !== null &&
      recibo.facturaCreditoTotal !== undefined &&
      recibo.facturaCreditoTotal > 0 &&
      (recibo.saldoPendiente === null || recibo.saldoPendiente === undefined || recibo.saldoPendiente <= 0)
  );
};

const formatSaldoComprobante = (recibo: ReciboOlga): string => {
  const moneda: MonedaRecibo = recibo.moneda || 'PYG';
  const tieneSaldo =
    recibo.saldoPendiente !== null &&
    recibo.saldoPendiente !== undefined &&
    recibo.saldoPendiente > 0;
  if (tieneSaldo) {
    return formatMontoConSimbolo(recibo.saldoPendiente, moneda);
  }
  if (esFacturaCancelada(recibo)) {
    return `CANCELADA · ${formatMontoConSimbolo(0, moneda)}`;
  }
  return '—';
};

// ============================================================================
// Generación de PDF tipo Talonario Clásico Paraguayo (jsPDF)
// ============================================================================
const buildReciboPdf = (
  recibo: ReciboOlga,
  presetsPerfil: string[],
  incluirMembreteOverride?: boolean
): { fileBase64: string; fileName: string } => {
  const showMembrete =
    typeof incluirMembreteOverride === 'boolean' ? incluirMembreteOverride : recibo.incluirMembrete;
  const moneda: MonedaRecibo = recibo.moneda || 'PYG';
  const fechaPartes = getFechaPartes(recibo.fecha);

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const boxX = 12;
  const boxY = 14;
  const boxW = pageWidth - 24; // 186mm
  const boxH = 136; // Formato clásico media hoja / talonario profesional
  const pad = 7;
  const innerX = boxX + pad;
  const innerW = boxW - pad * 2; // 172mm

  // Marco exterior limpio (hairline sobrio)
  pdf.setDrawColor(51, 65, 85);
  pdf.setLineWidth(0.45);
  pdf.roundedRect(boxX, boxY, boxW, boxH, 2, 2);

  // ==========================================================================
  // 1. ENCABEZADO TIPO TALONARIO (Izquierda: Membrete opcional | Derecha: Título + 3 Monedas + Nº)
  // ==========================================================================
  const headerTop = boxY + 5;
  const headerHeight = 29;
  const leftColW = 104;
  const rightColX = innerX + leftColW + 4;
  const rightColW = innerW - leftColW - 4; // 64mm

  if (showMembrete) {
    const m = recibo.membreteSnapshot;
    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.25);
    pdf.roundedRect(innerX, headerTop, leftColW, headerHeight, 1.5, 1.5);

    const hasLogo = Boolean(m?.logoUrl && m.logoUrl.startsWith('data:image/'));
    let txtX = innerX + 3.5;
    if (hasLogo) {
      try {
        const format = m.logoUrl.includes('image/png') ? 'PNG' : 'JPEG';
        pdf.addImage(m.logoUrl, format, innerX + 3, headerTop + 4, 18, 18);
        txtX = innerX + 23.5;
      } catch {
        txtX = innerX + 3.5;
      }
    }

    const availW = innerX + leftColW - txtX - 2.5;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10.5);
    pdf.setTextColor(15, 23, 42);
    const nombreLines = pdf.splitTextToSize(m?.nombre || 'Estudio / Workspace', availW).slice(0, 2);
    pdf.text(nombreLines, txtX, headerTop + 6.5);

    let metaY = headerTop + 6.5 + nombreLines.length * 4.2 + 0.8;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(71, 85, 105);

    const line1 = [m?.ruc ? `RUC: ${m.ruc}` : '', m?.registro || ''].filter(Boolean).join('  ·  ');
    if (line1) {
      pdf.text(pdf.splitTextToSize(line1, availW)[0], txtX, metaY);
      metaY += 3.8;
    }
    if (m?.direccion) {
      pdf.text(pdf.splitTextToSize(m.direccion, availW)[0], txtX, metaY);
      metaY += 3.8;
    }
    const line3 = [m?.telefono ? `Tel: ${m.telefono}` : '', m?.email || ''].filter(Boolean).join('  ·  ');
    if (line3) {
      pdf.text(pdf.splitTextToSize(line3, availW)[0], txtX, metaY);
    }
  }
  // Si showMembrete === false, dejamos el área izquierda (leftColW x headerHeight) completamente limpia para papel preimpreso.

  // Bloque Derecho: RECIBO DE DINERO + 3 Monedas (Gs. | U$ | R$) + Nº Correlativo
  pdf.setDrawColor(148, 163, 184);
  pdf.setLineWidth(0.3);
  pdf.roundedRect(rightColX, headerTop, rightColW, headerHeight, 1.5, 1.5);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text('RECIBO DE DINERO', rightColX + rightColW / 2, headerTop + 6.2, { align: 'center' });

  // Indicadores visuales de las 3 monedas (Gs. / U$ / R$)
  const currY = headerTop + 9;
  const currGap = 2;
  const currW = (rightColW - 6 - currGap * 2) / 3;
  MONEDAS_ORDEN.forEach((code, idx) => {
    const cx = rightColX + 3 + idx * (currW + currGap);
    const isSel = code === moneda;
    if (isSel) {
      pdf.setFillColor(15, 23, 42);
      pdf.setDrawColor(15, 23, 42);
      pdf.roundedRect(cx, currY, currW, 6.5, 1, 1, 'FD');
      pdf.setTextColor(255, 255, 255);
    } else {
      pdf.setFillColor(248, 250, 252);
      pdf.setDrawColor(203, 213, 225);
      pdf.roundedRect(cx, currY, currW, 6.5, 1, 1, 'FD');
      pdf.setTextColor(100, 116, 139);
    }
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    const label = isSel ? `X  ${MONEDAS_CONFIG[code].etiquetaCorta}` : MONEDAS_CONFIG[code].etiquetaCorta;
    pdf.text(label, cx + currW / 2, currY + 4.4, { align: 'center' });
  });

  // Número correlativo destacado
  pdf.setDrawColor(226, 232, 240);
  pdf.line(rightColX + 3, headerTop + 18, rightColX + rightColW - 3, headerTop + 18);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`Nº ${recibo.numeroFormateado}`, rightColX + rightColW / 2, headerTop + 24.8, { align: 'center' });

  // Línea separadora bajo el encabezado
  let y = headerTop + headerHeight + 4;
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.3);
  pdf.line(innerX, y, innerX + innerW, y);
  y += 4;

  // ==========================================================================
  // 2. FILA SUPERIOR: DÍA | MES | AÑO (Izquierda) + Recibí (mos) de / RUC / Cantidad (Derecha)
  // ==========================================================================
  const dateBoxW = 38;
  const dateBoxH = 22;
  const colWDate = dateBoxW / 3;

  // Bloques DÍA | MES | AÑO
  pdf.setDrawColor(148, 163, 184);
  pdf.setLineWidth(0.3);
  pdf.roundedRect(innerX, y, dateBoxW, dateBoxH, 1.2, 1.2);
  pdf.setFillColor(248, 250, 252);
  pdf.rect(innerX, y, dateBoxW, 6.5, 'F');
  pdf.line(innerX, y + 6.5, innerX + dateBoxW, y + 6.5);
  pdf.line(innerX + colWDate, y, innerX + colWDate, y + dateBoxH);
  pdf.line(innerX + colWDate * 2, y, innerX + colWDate * 2, y + dateBoxH);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(6.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text('DÍA', innerX + colWDate * 0.5, y + 4.4, { align: 'center' });
  pdf.text('MES', innerX + colWDate * 1.5, y + 4.4, { align: 'center' });
  pdf.text('AÑO', innerX + colWDate * 2.5, y + 4.4, { align: 'center' });

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(fechaPartes.dia, innerX + colWDate * 0.5, y + 16, { align: 'center' });
  pdf.text(fechaPartes.mes, innerX + colWDate * 1.5, y + 16, { align: 'center' });
  pdf.text(fechaPartes.anio, innerX + colWDate * 2.5, y + 16, { align: 'center' });

  // Derecha: Recibí (mos) de / RUC-CI / La cantidad de
  const infoX = innerX + dateBoxW + 5;
  const infoW = innerW - dateBoxW - 5;

  // Línea 1: Recibí (mos) de
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  pdf.setTextColor(71, 85, 105);
  pdf.text('Recibí (mos) de:', infoX, y + 4.5);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.8);
  pdf.setTextColor(15, 23, 42);
  pdf.text(pdf.splitTextToSize(recibo.pagadorNombre || '-', infoW - 28)[0], infoX + 27, y + 4.5);
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.25);
  pdf.line(infoX + 26, y + 6.2, infoX + infoW, y + 6.2);

  // Línea 2: RUC / C.I. Nº  y  La cantidad de (importe numérico destacado)
  const rucY = y + 12.2;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  pdf.setTextColor(71, 85, 105);
  pdf.text('RUC / C.I. Nº:', infoX, rucY);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(recibo.pagadorDocumento || '—', infoX + 23, rucY);
  pdf.line(infoX + 22, rucY + 1.6, infoX + 66, rucY + 1.6);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  pdf.setTextColor(71, 85, 105);
  pdf.text('La cantidad de:', infoX + 69, rucY);
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(148, 163, 184);
  pdf.roundedRect(infoX + 94, rucY - 4.4, infoW - 94, 6.8, 1, 1, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(formatMontoConSimbolo(recibo.monto, moneda), infoX + infoW - 2.5, rucY + 0.4, { align: 'right' });

  // Línea 3: Forma de pago
  const mpY = y + 20;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  pdf.text('Forma de pago:', infoX, mpY);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.8);
  pdf.setTextColor(30, 41, 59);
  const mpText = `${recibo.medioPago}${recibo.referenciaPago ? ` — ${recibo.referenciaPago}` : ''}`;
  pdf.text(pdf.splitTextToSize(mpText, infoW - 26)[0], infoX + 25, mpY);
  pdf.setDrawColor(226, 232, 240);
  pdf.line(infoX + 24, mpY + 1.6, infoX + infoW, mpY + 1.6);

  y += dateBoxH + 5;

  // ==========================================================================
  // 3. BANDA DE MONTO EN LETRAS (2 RENGLONES DELIMITADOS)
  // ==========================================================================
  const letrasTexto = recibo.montoLetras || numeroAMonedaLetras(recibo.monto, moneda);
  const [lineaLetras1, lineaLetras2] = dividirEnDosRenglones(letrasTexto, 70);

  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.25);
  pdf.roundedRect(innerX, y, innerW, 15.5, 1.2, 1.2, 'FD');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  pdf.text('Son:', innerX + 3, y + 5.6);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.2);
  pdf.setTextColor(15, 23, 42);
  pdf.text(lineaLetras1, innerX + 13, y + 5.6);
  pdf.setDrawColor(203, 213, 225);
  pdf.line(innerX + 12, y + 7.2, innerX + innerW - 3, y + 7.2);

  pdf.text(lineaLetras2 || '', innerX + 3, y + 12.6);
  pdf.line(innerX + 3, y + 14.1, innerX + innerW - 3, y + 14.1);

  y += 19.5;

  // ==========================================================================
  // 4. SECCIÓN "EN CONCEPTO DE:" (Opciones marcables + líneas limpias)
  // ==========================================================================
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  pdf.setTextColor(71, 85, 105);
  pdf.text('En concepto de:', innerX, y + 3);

  const opcionesDisplay = buildOpcionesConceptoDisplay(recibo, presetsPerfil);
  let optX = innerX + 27;
  let optY = y + 3;
  pdf.setFontSize(7.5);

  for (const op of opcionesDisplay) {
    const labelW = pdf.getTextWidth(op.label) + 7.5;
    if (optX + labelW > innerX + innerW) {
      optX = innerX + 27;
      optY += 5.2;
    }
    pdf.setDrawColor(100, 116, 139);
    pdf.setLineWidth(0.25);
    pdf.rect(optX, optY - 2.6, 3, 3);
    if (op.checked) {
      pdf.setFont('helvetica', 'bold');
      pdf.setTextColor(15, 23, 42);
      pdf.text('X', optX + 0.65, optY - 0.1);
    }
    pdf.setFont('helvetica', op.checked ? 'bold' : 'normal');
    pdf.setTextColor(op.checked ? 15 : 71, op.checked ? 23 : 85, op.checked ? 42 : 105);
    pdf.text(op.label, optX + 4.2, optY);
    optX += labelW + 2;
  }

  y = optY + 5.5;

  // Dos líneas limpias para el texto libre de concepto + vínculo opcional
  const conceptoFull = [
    recibo.concepto || '',
    recibo.vinculoLabel
      ? `(${recibo.vinculoTipo === 'contrato' ? 'Contrato' : 'Expediente'}: ${recibo.vinculoLabel})`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  const conceptoLines = pdf.splitTextToSize(conceptoFull, innerW - 4).slice(0, 2);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.2);
  pdf.setTextColor(15, 23, 42);
  pdf.text(conceptoLines[0] || '', innerX + 1, y);
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.25);
  pdf.line(innerX, y + 1.6, innerX + innerW, y + 1.6);

  y += 7;
  pdf.text(conceptoLines[1] || '', innerX + 1, y);
  pdf.line(innerX, y + 1.6, innerX + innerW, y + 1.6);

  // ==========================================================================
  // 5. PIE DE COMPROBANTE: Saldo (Izquierda) + Firma Autorizada (Derecha)
  // ==========================================================================
  const footerY = boxY + boxH - 12;

  // Izquierda: Saldo
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text('Saldo:', innerX, footerY);

  const saldoDisplay = formatSaldoComprobante(recibo);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(saldoDisplay, innerX + 14, footerY);
  pdf.setDrawColor(148, 163, 184);
  pdf.setLineWidth(0.25);
  pdf.line(innerX + 13, footerY + 1.6, innerX + 68, footerY + 1.6);

  // Derecha: Firma Autorizada sobre línea limpia
  const sigStartX = innerX + innerW - 64;
  const sigEndX = innerX + innerW;
  pdf.setDrawColor(100, 116, 139);
  pdf.setLineWidth(0.3);
  pdf.line(sigStartX, footerY - 1, sigEndX, footerY - 1);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  pdf.text('Firma Autorizada', (sigStartX + sigEndX) / 2, footerY + 3.5, { align: 'center' });

  // Sello ANULADO si aplica
  if (recibo.estado === 'anulado') {
    pdf.setTextColor(220, 38, 38);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(34);
    pdf.text('ANULADO', pageWidth / 2, boxY + boxH / 2 + 6, { align: 'center', angle: 22 });
    if (recibo.motivoAnulacion) {
      pdf.setFontSize(7.5);
      pdf.text(`Motivo: ${recibo.motivoAnulacion.slice(0, 70)}`, pageWidth / 2, boxY + boxH - 3, {
        align: 'center',
      });
    }
  }

  const dataUri = pdf.output('datauristring');
  const fileBase64 = dataUri.includes(',') ? dataUri.split(',')[1] : dataUri;
  const safeName = sanitizePdfFileName(`Recibo_${recibo.numeroFormateado}_${recibo.pagadorNombre.slice(0, 30)}`);
  return { fileBase64, fileName: safeName };
};

// ============================================================================
// Impresión limpia del comprobante (window.open con fallback a iframe oculto)
// ============================================================================
const buildHtmlFromSourceComprobante = (
  sourceEl: HTMLElement,
  titulo: string
): string => {
  const headStyles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
    .map((node) => {
      if (node.tagName === 'LINK') {
        const linkEl = node as HTMLLinkElement;
        return linkEl.href ? `<link rel="stylesheet" href="${escapeHtml(linkEl.href)}" />` : '';
      }
      return `<style>${node.textContent || ''}</style>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(titulo)}</title>
  ${headStyles}
  <style>
    @page { size: 210mm 297mm portrait; margin: 14mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      color: #0f172a !important;
    }
    .print-sheet-wrapper {
      width: 182mm;
      max-width: 100%;
      margin: 0 auto;
      padding: 0;
      background: #ffffff;
    }
    #recibo-comprobante-print {
      width: 100% !important;
      box-shadow: none !important;
    }
    @media print {
      html, body { background: #ffffff !important; }
      .print-sheet-wrapper { width: 100%; margin: 0; }
    }
  </style>
</head>
<body>
  <div class="print-sheet-wrapper">${sourceEl.outerHTML}</div>
</body>
</html>`;
};

const printReciboDocument = (
  recibo: ReciboOlga,
  presetsPerfil: string[],
  incluirMembreteOverride?: boolean,
  sourceElementId?: string
) => {
  const showMembrete =
    typeof incluirMembreteOverride === 'boolean' ? incluirMembreteOverride : recibo.incluirMembrete;
  const m = recibo.membreteSnapshot;
  const moneda: MonedaRecibo = recibo.moneda || 'PYG';
  const fechaPartes = getFechaPartes(recibo.fecha);
  const letrasTexto = recibo.montoLetras || numeroAMonedaLetras(recibo.monto, moneda);
  const [lineaLetras1, lineaLetras2] = dividirEnDosRenglones(letrasTexto, 66);
  const opciones = buildOpcionesConceptoDisplay(recibo, presetsPerfil);
  const saldoDisplay = formatSaldoComprobante(recibo);
  const conceptoFull = [
    recibo.concepto || '',
    recibo.vinculoLabel
      ? `(${recibo.vinculoTipo === 'contrato' ? 'Contrato' : 'Expediente'}: ${recibo.vinculoLabel})`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  const [concL1, concL2] = dividirEnDosRenglones(conceptoFull, 78);

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Recibo ${escapeHtml(recibo.numeroFormateado)}</title>
  <style>
    @page { size: 210mm 297mm portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
      color: #0f172a;
      background: #ffffff;
    }
    .talonario {
      width: 182mm;
      border: 0.45mm solid #334155;
      border-radius: 2mm;
      padding: 6mm 7mm;
      position: relative;
      overflow: hidden;
    }
    .top-grid {
      display: flex;
      justify-content: space-between;
      align-items: stretch;
      gap: 4mm;
      padding-bottom: 4mm;
      border-bottom: 0.3mm solid #cbd5e1;
      margin-bottom: 4.5mm;
    }
    .membrete-col {
      flex: 1;
      min-height: 28mm;
      border: 0.25mm solid #cbd5e1;
      border-radius: 1.5mm;
      padding: 3mm 3.5mm;
      display: flex;
      align-items: center;
      gap: 3.5mm;
    }
    .membrete-col.oculto {
      border: none;
      padding: 0;
    }
    .membrete-logo {
      width: 16mm;
      height: 16mm;
      object-fit: contain;
      flex-shrink: 0;
    }
    .membrete-nombre { font-size: 11pt; font-weight: 700; margin: 0 0 1mm 0; line-height: 1.2; }
    .membrete-meta { font-size: 7.8pt; color: #475569; margin: 0.4mm 0; line-height: 1.3; }
    .titulo-col {
      width: 64mm;
      flex-shrink: 0;
      border: 0.3mm solid #94a3b8;
      border-radius: 1.5mm;
      padding: 2.5mm 3mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      text-align: center;
    }
    .titulo-recibo { font-size: 10.5pt; font-weight: 800; letter-spacing: 0.5px; margin: 0; }
    .monedas-row {
      display: flex;
      gap: 1.8mm;
      margin: 2mm 0;
    }
    .moneda-box {
      flex: 1;
      border: 0.25mm solid #cbd5e1;
      background: #f8fafc;
      color: #64748b;
      border-radius: 1mm;
      padding: 1.2mm 0;
      font-size: 8pt;
      font-weight: 700;
      font-family: monospace;
    }
    .moneda-box.activa {
      background: #0f172a;
      border-color: #0f172a;
      color: #ffffff;
    }
    .nro-correlativo {
      border-top: 0.25mm solid #e2e8f0;
      padding-top: 1.6mm;
      font-size: 11pt;
      font-weight: 800;
      font-family: monospace;
      letter-spacing: 0.4px;
    }
    .body-top {
      display: flex;
      gap: 4.5mm;
      align-items: stretch;
      margin-bottom: 4.5mm;
    }
    .fecha-grid {
      width: 38mm;
      flex-shrink: 0;
      border: 0.3mm solid #94a3b8;
      border-radius: 1.2mm;
      display: grid;
      grid-template-columns: 1fr 1fr 1.2fr;
      overflow: hidden;
    }
    .fecha-cell {
      border-right: 0.25mm solid #cbd5e1;
      display: flex;
      flex-direction: column;
      text-align: center;
    }
    .fecha-cell:last-child { border-right: none; }
    .fecha-head {
      background: #f8fafc;
      border-bottom: 0.25mm solid #cbd5e1;
      font-size: 6.5pt;
      font-weight: 700;
      color: #475569;
      padding: 1.2mm 0;
    }
    .fecha-val {
      flex: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 10.5pt;
      font-weight: 700;
      font-family: monospace;
      padding: 2mm 0;
    }
    .datos-col {
      flex: 1;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 2mm;
    }
    .field-line {
      display: flex;
      align-items: baseline;
      gap: 2mm;
      font-size: 9pt;
    }
    .field-lbl {
      font-size: 8pt;
      font-weight: 700;
      color: #475569;
      white-space: nowrap;
    }
    .field-val {
      flex: 1;
      border-bottom: 0.25mm solid #cbd5e1;
      padding-bottom: 0.5mm;
      font-weight: 700;
      min-height: 4.5mm;
    }
    .field-val.regular { font-weight: 400; }
    .split-line {
      display: flex;
      align-items: center;
      gap: 3mm;
    }
    .amount-pill {
      background: #f8fafc;
      border: 0.3mm solid #94a3b8;
      border-radius: 1mm;
      padding: 1mm 3mm;
      font-size: 10.5pt;
      font-weight: 800;
      font-family: monospace;
      white-space: nowrap;
    }
    .letras-band {
      background: #f8fafc;
      border: 0.25mm solid #cbd5e1;
      border-radius: 1.2mm;
      padding: 2.5mm 3.5mm;
      margin-bottom: 4.5mm;
    }
    .letras-row {
      display: flex;
      align-items: baseline;
      gap: 2mm;
      border-bottom: 0.25mm solid #cbd5e1;
      min-height: 5.8mm;
      padding-top: 0.8mm;
      font-size: 9pt;
      font-weight: 700;
    }
    .letras-row:last-child { margin-top: 1.2mm; }
    .concepto-block { margin-bottom: 8mm; }
    .concepto-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 2.2mm 4mm;
      margin-bottom: 3mm;
    }
    .check-item {
      display: inline-flex;
      align-items: center;
      gap: 1.3mm;
      font-size: 7.8pt;
      color: #475569;
    }
    .check-item.checked { color: #0f172a; font-weight: 700; }
    .check-box {
      width: 3.1mm;
      height: 3.1mm;
      border: 0.25mm solid #64748b;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 7pt;
      font-weight: 800;
      line-height: 1;
    }
    .ruled-line {
      border-bottom: 0.25mm solid #cbd5e1;
      min-height: 6mm;
      padding: 1mm 0.5mm 0.6mm;
      font-size: 9pt;
    }
    .footer-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      padding-top: 8mm;
      gap: 14mm;
    }
    .saldo-col {
      display: flex;
      align-items: baseline;
      gap: 2mm;
      width: 66mm;
    }
    .saldo-val {
      flex: 1;
      border-bottom: 0.25mm solid #94a3b8;
      padding-bottom: 0.6mm;
      font-family: monospace;
      font-size: 9.8pt;
      font-weight: 700;
    }
    .firma-col {
      width: 64mm;
      text-align: center;
    }
    .firma-line {
      border-top: 0.3mm solid #64748b;
      padding-top: 1.5mm;
      font-size: 8pt;
      color: #475569;
    }
    .anulado-stamp {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-18deg);
      font-size: 36pt;
      font-weight: 800;
      color: rgba(220, 38, 38, 0.22);
      border: 1.2mm solid rgba(220, 38, 38, 0.32);
      padding: 2mm 10mm;
      border-radius: 2mm;
      letter-spacing: 3px;
      pointer-events: none;
    }
  </style>
</head>
<body>
  <div class="talonario">
    ${recibo.estado === 'anulado' ? '<div class="anulado-stamp">ANULADO</div>' : ''}
    <div class="top-grid">
      ${
        showMembrete
          ? `<div class="membrete-col">
              ${m?.logoUrl ? `<img class="membrete-logo" src="${escapeHtml(m.logoUrl)}" alt="Logo" />` : ''}
              <div>
                <p class="membrete-nombre">${escapeHtml(m?.nombre || 'Estudio / Workspace')}</p>
                ${m?.ruc || m?.registro ? `<p class="membrete-meta">${escapeHtml([m?.ruc ? `RUC: ${m.ruc}` : '', m?.registro || ''].filter(Boolean).join(' · '))}</p>` : ''}
                ${m?.direccion ? `<p class="membrete-meta">${escapeHtml(m.direccion)}</p>` : ''}
                ${m?.telefono || m?.email ? `<p class="membrete-meta">${escapeHtml([m?.telefono ? `Tel: ${m.telefono}` : '', m?.email || ''].filter(Boolean).join(' · '))}</p>` : ''}
              </div>
            </div>`
          : `<div class="membrete-col oculto"></div>`
      }
      <div class="titulo-col">
        <p class="titulo-recibo">RECIBO DE DINERO</p>
        <div class="monedas-row">
          ${MONEDAS_ORDEN.map(
            (c) =>
              `<div class="moneda-box ${c === moneda ? 'activa' : ''}">${c === moneda ? '✓ ' : ''}${escapeHtml(
                MONEDAS_CONFIG[c].etiquetaCorta
              )}</div>`
          ).join('')}
        </div>
        <div class="nro-correlativo">Nº ${escapeHtml(recibo.numeroFormateado)}</div>
      </div>
    </div>

    <div class="body-top">
      <div class="fecha-grid">
        <div class="fecha-cell">
          <div class="fecha-head">DÍA</div>
          <div class="fecha-val">${escapeHtml(fechaPartes.dia)}</div>
        </div>
        <div class="fecha-cell">
          <div class="fecha-head">MES</div>
          <div class="fecha-val">${escapeHtml(fechaPartes.mes)}</div>
        </div>
        <div class="fecha-cell">
          <div class="fecha-head">AÑO</div>
          <div class="fecha-val">${escapeHtml(fechaPartes.anio)}</div>
        </div>
      </div>

      <div class="datos-col">
        <div class="field-line">
          <span class="field-lbl">Recibí (mos) de:</span>
          <span class="field-val">${escapeHtml(recibo.pagadorNombre)}</span>
        </div>
        <div class="split-line">
          <div class="field-line" style="flex:1;">
            <span class="field-lbl">RUC / C.I. Nº:</span>
            <span class="field-val regular">${escapeHtml(recibo.pagadorDocumento || '—')}</span>
          </div>
          <div class="field-line" style="flex-shrink:0;">
            <span class="field-lbl">La cantidad de:</span>
            <span class="amount-pill">${escapeHtml(formatMontoConSimbolo(recibo.monto, moneda))}</span>
          </div>
        </div>
        <div class="field-line">
          <span class="field-lbl">Forma de pago:</span>
          <span class="field-val regular">${escapeHtml(recibo.medioPago)}${recibo.referenciaPago ? ` — ${escapeHtml(recibo.referenciaPago)}` : ''}</span>
        </div>
      </div>
    </div>

    <div class="letras-band">
      <div class="letras-row">
        <span class="field-lbl">Son:</span>
        <span>${escapeHtml(lineaLetras1)}</span>
      </div>
      <div class="letras-row">
        <span>${escapeHtml(lineaLetras2)}</span>
      </div>
    </div>

    <div class="concepto-block">
      <div class="concepto-head">
        <span class="field-lbl">En concepto de:</span>
        ${opciones
          .map(
            (op) =>
              `<span class="check-item ${op.checked ? 'checked' : ''}"><span class="check-box">${
                op.checked ? 'X' : ''
              }</span>${escapeHtml(op.label)}</span>`
          )
          .join('')}
      </div>
      <div class="ruled-line">${escapeHtml(concL1)}</div>
      <div class="ruled-line">${escapeHtml(concL2)}</div>
    </div>

    <div class="footer-row">
      <div class="saldo-col">
        <span class="field-lbl">Saldo:</span>
        <span class="saldo-val">${escapeHtml(saldoDisplay)}</span>
      </div>
      <div class="firma-col">
        <div class="firma-line">Firma Autorizada</div>
      </div>
    </div>
  </div>
</body>
</html>`;

  const sourceEl = sourceElementId ? document.getElementById(sourceElementId) : null;
  const printHtml = sourceEl
    ? buildHtmlFromSourceComprobante(sourceEl, `Recibo ${recibo.numeroFormateado}`)
    : html;

  let popup: Window | null = null;
  try {
    popup = window.open('', '_blank', 'width=940,height=740');
  } catch {
    popup = null;
  }

  if (popup && !popup.closed) {
    popup.document.open();
    popup.document.write(printHtml);
    popup.document.close();

    setTimeout(() => {
      try {
        popup?.focus();
        popup?.print();
      } catch (err) {
        console.error('Error ejecutando print() en ventana nueva:', err);
      }
    }, 350);
    return;
  }

  // Fallback automático a iframe oculto si el navegador bloqueó el popup
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  if (!win) {
    document.body.removeChild(iframe);
    return;
  }

  win.document.open();
  win.document.write(printHtml);
  win.document.close();

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 600);
  };

  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      cleanup();
    }
  }, 300);
};

// ============================================================================
// Subcomponente compartido: Vista de Comprobante tipo Talonario Clásico Paraguayo
// ============================================================================
interface ReciboTalonarioViewProps {
  recibo: ReciboOlga;
  incluirMembrete: boolean;
  presetsPerfil: string[];
  compact?: boolean;
}

const ReciboTalonarioView: React.FC<ReciboTalonarioViewProps> = ({
  recibo,
  incluirMembrete,
  presetsPerfil,
  compact = false,
}) => {
  const moneda: MonedaRecibo = recibo.moneda || 'PYG';
  const fechaPartes = getFechaPartes(recibo.fecha);
  const m = recibo.membreteSnapshot;
  const letras = recibo.montoLetras || numeroAMonedaLetras(recibo.monto, moneda);
  const [letras1, letras2] = dividirEnDosRenglones(letras, compact ? 48 : 66);
  const opciones = buildOpcionesConceptoDisplay(recibo, presetsPerfil);
  const saldoDisplay = formatSaldoComprobante(recibo);
  const canceladaBadge = esFacturaCancelada(recibo) && (!recibo.saldoPendiente || recibo.saldoPendiente <= 0);
  const conceptoFull = [
    recibo.concepto || '',
    recibo.vinculoLabel
      ? `(${recibo.vinculoTipo === 'contrato' ? 'Contrato' : 'Expediente'}: ${recibo.vinculoLabel})`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  const [conc1, conc2] = dividirEnDosRenglones(conceptoFull, compact ? 54 : 76);

  return (
    <div
      className={`bg-white text-slate-900 border border-slate-400 rounded-lg relative overflow-hidden ${
        compact ? 'p-4 space-y-3.5' : 'p-6 space-y-4'
      }`}
    >
      {recibo.estado === 'anulado' && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
          <span className="text-4xl font-extrabold tracking-widest text-red-600/20 border-4 border-red-600/25 px-6 py-2 rounded-lg -rotate-12">
            ANULADO
          </span>
        </div>
      )}

      {/* 1. Encabezado Talonario: Izquierda Membrete (opcional) | Derecha RECIBO DE DINERO + 3 Monedas + Nº */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pb-3.5 border-b border-slate-300 items-stretch">
        <div className="sm:col-span-7 flex">
          {incluirMembrete ? (
            <div className="w-full min-h-[82px] border border-slate-200 rounded-md p-2.5 flex items-center gap-2.5 bg-white">
              {m?.logoUrl ? (
                <img
                  src={m.logoUrl}
                  alt="Logo"
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded object-contain shrink-0"
                />
              ) : (
                <div className="w-10 h-10 rounded bg-slate-100 text-slate-500 flex items-center justify-center shrink-0">
                  <Building2 className="w-5 h-5" />
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-xs font-bold text-slate-900 leading-tight truncate">
                  {m?.nombre || 'Estudio / Workspace'}
                </p>
                {(m?.ruc || m?.registro) && (
                  <p className="text-[10px] text-slate-600 truncate">
                    {[m?.ruc ? `RUC: ${m.ruc}` : '', m?.registro || ''].filter(Boolean).join(' · ')}
                  </p>
                )}
                {m?.direccion && (
                  <p className="text-[10px] text-slate-500 truncate">{m.direccion}</p>
                )}
                {(m?.telefono || m?.email) && (
                  <p className="text-[10px] text-slate-500 truncate">
                    {[m?.telefono ? `Tel: ${m.telefono}` : '', m?.email || ''].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div
              className="w-full min-h-[82px]"
              aria-label="Espacio reservado para membrete preimpreso"
            />
          )}
        </div>

        <div className="sm:col-span-5 border border-slate-300 rounded-md p-2.5 flex flex-col justify-between text-center bg-white">
          <p className="text-[11px] font-extrabold tracking-wider text-slate-900">
            RECIBO DE DINERO
          </p>

          {/* Indicadores de las 3 monedas (Gs. / U$ / R$) */}
          <div className="grid grid-cols-3 gap-1 my-1.5">
            {MONEDAS_ORDEN.map((code) => {
              const activa = code === moneda;
              return (
                <div
                  key={code}
                  className={`py-1 px-1 rounded text-[10px] font-mono font-bold border transition-colors ${
                    activa
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-400 border-slate-200'
                  }`}
                >
                  {activa ? `✓ ${MONEDAS_CONFIG[code].etiquetaCorta}` : MONEDAS_CONFIG[code].etiquetaCorta}
                </div>
              );
            })}
          </div>

          <p className="pt-1 border-t border-slate-200 text-xs font-mono font-extrabold tabular-nums text-slate-900">
            Nº {recibo.numeroFormateado}
          </p>
        </div>
      </div>

      {/* 2. Cuerpo Superior: DÍA | MES | AÑO (Izquierda) + Recibí (mos) de / RUC / Cantidad (Derecha) */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch">
        <div className="sm:col-span-4 border border-slate-300 rounded-md overflow-hidden grid grid-cols-3 text-center">
          <div className="border-r border-slate-200 flex flex-col">
            <span className="bg-slate-50 border-b border-slate-200 text-[9px] font-bold text-slate-500 py-1">
              DÍA
            </span>
            <span className="flex-1 flex items-center justify-center font-mono font-bold tabular-nums text-sm py-2 text-slate-900">
              {fechaPartes.dia}
            </span>
          </div>
          <div className="border-r border-slate-200 flex flex-col">
            <span className="bg-slate-50 border-b border-slate-200 text-[9px] font-bold text-slate-500 py-1">
              MES
            </span>
            <span className="flex-1 flex items-center justify-center font-mono font-bold tabular-nums text-sm py-2 text-slate-900">
              {fechaPartes.mes}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="bg-slate-50 border-b border-slate-200 text-[9px] font-bold text-slate-500 py-1">
              AÑO
            </span>
            <span className="flex-1 flex items-center justify-center font-mono font-bold tabular-nums text-sm py-2 text-slate-900">
              {fechaPartes.anio}
            </span>
          </div>
        </div>

        <div className="sm:col-span-8 flex flex-col justify-between gap-2 text-xs">
          <div className="flex items-baseline gap-2">
            <span className="text-[11px] font-bold text-slate-600 whitespace-nowrap">
              Recibí (mos) de:
            </span>
            <span className="flex-1 border-b border-slate-300 pb-0.5 font-bold text-slate-900 truncate">
              {recibo.pagadorNombre}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-baseline gap-1.5 min-w-0 flex-1">
              <span className="text-[11px] font-bold text-slate-600 whitespace-nowrap">
                RUC / C.I. Nº:
              </span>
              <span className="flex-1 border-b border-slate-300 pb-0.5 font-mono text-slate-800 truncate">
                {recibo.pagadorDocumento || '—'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[11px] font-bold text-slate-600 whitespace-nowrap">
                La cantidad de:
              </span>
              <span className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 font-mono font-extrabold tabular-nums text-slate-900">
                {formatMontoConSimbolo(recibo.monto, moneda)}
              </span>
            </div>
          </div>

          <div className="flex items-baseline gap-2">
            <span className="text-[11px] font-bold text-slate-600 whitespace-nowrap">
              Forma de pago:
            </span>
            <span className="flex-1 border-b border-slate-200 pb-0.5 text-[11px] text-slate-700 truncate">
              {recibo.medioPago}
              {recibo.referenciaPago ? ` — ${recibo.referenciaPago}` : ''}
            </span>
          </div>
        </div>
      </div>

      {/* 3. Banda de Monto en Letras en 2 renglones bien delimitados */}
      <div className="bg-slate-50/80 border border-slate-200 rounded-md px-3 py-2 space-y-1.5">
        <div className="flex items-baseline gap-2 border-b border-slate-300 pb-1 min-h-[22px]">
          <span className="text-[11px] font-bold text-slate-600 shrink-0">Son:</span>
          <span className="text-xs font-bold text-slate-900 break-words">{letras1}</span>
        </div>
        <div className="border-b border-slate-300 pb-1 min-h-[22px] text-xs font-bold text-slate-900 break-words">
          {letras2 || '\u00A0'}
        </div>
      </div>

      {/* 4. Sección En concepto de: opciones marcables + líneas limpias */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="text-[11px] font-bold text-slate-600">En concepto de:</span>
          {opciones.map((op) => (
            <span
              key={op.label}
              className={`inline-flex items-center gap-1 text-[10px] ${
                op.checked ? 'font-bold text-slate-900' : 'text-slate-500'
              }`}
            >
              <span
                className={`w-3.5 h-3.5 border rounded-[2px] inline-flex items-center justify-center text-[9px] font-extrabold leading-none ${
                  op.checked
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-400 bg-white text-transparent'
                }`}
              >
                {op.checked ? 'X' : ''}
              </span>
              <span>{op.label}</span>
            </span>
          ))}
        </div>

        <div className="space-y-1.5 pt-0.5">
          <div className="border-b border-slate-300 pb-1 min-h-[22px] text-xs text-slate-800 break-words">
            {conc1 || '\u00A0'}
          </div>
          <div className="border-b border-slate-300 pb-1 min-h-[22px] text-xs text-slate-800 break-words">
            {conc2 || '\u00A0'}
          </div>
        </div>
      </div>

      {/* 5. Pie del comprobante: Saldo (Izquierda) + Firma Autorizada (Derecha) */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 pt-7">
        <div className="flex items-baseline gap-2 sm:w-64">
          <span className="text-[11px] font-bold text-slate-600 whitespace-nowrap">Saldo:</span>
          <span
            className={`flex-1 border-b border-slate-400 pb-0.5 font-mono text-xs font-bold tabular-nums ${
              canceladaBadge ? 'text-emerald-700' : 'text-slate-900'
            }`}
          >
            {saldoDisplay}
          </span>
        </div>

        <div className="sm:w-52 text-center pt-4 sm:pt-0">
          <div className="border-t border-slate-500 pt-1 text-[11px] font-medium text-slate-600">
            Firma Autorizada
          </div>
        </div>
      </div>

      {recibo.estado === 'anulado' && recibo.motivoAnulacion && (
        <p className="text-[11px] text-red-700 pt-1">
          <strong>Motivo de anulación:</strong> {recibo.motivoAnulacion}
        </p>
      )}
    </div>
  );
};

// ============================================================================
// Componente Principal: CobranzasRecibosTab
// ============================================================================
export const CobranzasRecibosTab: React.FC<CobranzasRecibosTabProps> = ({
  currentUser,
  userData,
  customBranding,
  config,
  personas = [],
  expedientes = [],
  logoInstitucional,
  canUseWhatsApp: canUseWhatsAppProp,
  isSuperAdmin = false,
  presupuestoPrefill,
  onConsumePresupuestoPrefill,
}) => {
  // 1. Resolución transversal de Auth + Workspace (Titular y Operador)
  const [authUser, setAuthUser] = useState<User | null>(() => auth?.currentUser || null);
  const [perfilDoc, setPerfilDoc] = useState<any>(null);
  const effectiveUser = currentUser || authUser;
  const effectiveProfile = userData || perfilDoc;

  const { workspaceId, workspaceName, workspaceData, isOperador } = useWorkspace(effectiveUser, effectiveProfile);
  const targetWorkspaceId = workspaceId || effectiveUser?.uid || auth?.currentUser?.uid || '';

  const tipoPerfilRaw =
    effectiveProfile?.tipoPerfil ||
    effectiveProfile?.tipodeperfil ||
    workspaceData?.tipoPerfil ||
    workspaceData?.tipodeperfil ||
    '';
  const perfilCopy = useMemo(() => getPerfilCopy(tipoPerfilRaw), [tipoPerfilRaw]);

  const whatsappActivo = useMemo(() => {
    if (typeof canUseWhatsAppProp === 'boolean') return canUseWhatsAppProp;
    return Boolean(
      effectiveProfile?.whatsappEnabled === true || workspaceData?.whatsappEnabled === true
    );
  }, [canUseWhatsAppProp, effectiveProfile?.whatsappEnabled, workspaceData?.whatsappEnabled]);

  // Membrete consolidado del workspace
  const membreteWorkspace = useMemo<MembreteSnapshot>(() => {
    const nombre = String(
      customBranding?.nombreInstitucion ||
        workspaceData?.razonSocial ||
        effectiveProfile?.razonSocial ||
        workspaceData?.nombreComercial ||
        effectiveProfile?.nombreComercial ||
        workspaceName ||
        config?.escribania?.nombre ||
        effectiveProfile?.nombre ||
        'Mi Estudio'
    ).trim();
    const ruc = String(
      customBranding?.ruc || workspaceData?.ruc || effectiveProfile?.ruc || ''
    ).trim();
    const regRaw = String(
      customBranding?.registroNotarial ||
        workspaceData?.registroNotarial ||
        effectiveProfile?.registroNotarial ||
        workspaceData?.matriculaAbogado ||
        effectiveProfile?.matriculaAbogado ||
        workspaceData?.matricula ||
        effectiveProfile?.matricula ||
        config?.escribania?.nro_registro ||
        ''
    ).trim();
    const registro = regRaw
      ? regRaw.toLowerCase().includes('reg') || regRaw.toLowerCase().includes('mat')
        ? regRaw
        : `${perfilCopy.etiquetaRegistro}: ${regRaw}`
      : '';
    const direccion = String(
      customBranding?.direccion ||
        workspaceData?.direccion ||
        effectiveProfile?.direccion ||
        config?.escribania?.direccion ||
        ''
    ).trim();
    const telefono = String(
      customBranding?.telefono ||
        workspaceData?.telefono ||
        effectiveProfile?.telefono ||
        config?.escribania?.telefono ||
        ''
    ).trim();
    const email = String(
      customBranding?.email ||
        workspaceData?.email ||
        effectiveProfile?.email ||
        config?.escribania?.email ||
        ''
    ).trim();
    const logoUrl = String(
      logoInstitucional ||
        customBranding?.logoUrl ||
        workspaceData?.logoUrl ||
        effectiveProfile?.logoUrl ||
        config?.escribania?.logoUrl ||
        ''
    ).trim();

    return { nombre, ruc, registro, direccion, telefono, email, logoUrl };
  }, [
    customBranding,
    workspaceData,
    effectiveProfile,
    workspaceName,
    config,
    logoInstitucional,
    perfilCopy.etiquetaRegistro,
  ]);

  // 2. Estado de datos Firestore y pestaña activa (Recibo de Dinero por defecto / Factura Electrónica SIFEN)
  const [activeSubTab, setActiveSubTab] = useState<'factura_sifen' | 'recibo'>('recibo');
  const [recibos, setRecibos] = useState<ReciboOlga[]>([]);
  const [loadingRecibos, setLoadingRecibos] = useState<boolean>(true);
  const [recibosError, setRecibosError] = useState<string | null>(null);
  const [facturasSifen, setFacturasSifen] = useState<FacturaSifenRecord[]>([]);
  const [loadingFacturasSifen, setLoadingFacturasSifen] = useState<boolean>(false);
  const [filtroTipoHistorial, setFiltroTipoHistorial] = useState<
    'todos' | 'facturas' | 'recibos' | 'pendientes_facturar' | 'creditos_saldo'
  >('todos');
  const [facturaPrefill, setFacturaPrefill] = useState<FacturaPrefillFromRecibos | null>(null);
  const [presupuestoBanner, setPresupuestoBanner] = useState<{
    modo: 'factura_sifen' | 'recibo_tasas';
    referencia: string;
  } | null>(null);
  const [sifenResetNonce, setSifenResetNonce] = useState<number>(0);
  const [selectedReciboIds, setSelectedReciboIds] = useState<string[]>([]);
  const [selectionWarning, setSelectionWarning] = useState<string | null>(null);
  const [localPersonas, setLocalPersonas] = useState<Persona[]>([]);
  const [contratosVinculables, setContratosVinculables] = useState<ContratoVinculable[]>([]);

  const effectiveSifenEstado = useMemo<SifenEstadoCuenta>(() => {
    const rawEstado =
      workspaceData?.sifenEstado ??
      effectiveProfile?.sifenEstado ??
      userData?.sifenEstado;
    return normalizeSifenEstado(rawEstado);
  }, [workspaceData?.sifenEstado, effectiveProfile?.sifenEstado, userData?.sifenEstado]);

  const emisorRucSifen = useMemo(() => {
    return String(
      workspaceData?.ruc ||
        workspaceData?.empresaRuc ||
        effectiveProfile?.ruc ||
        effectiveProfile?.empresaRuc ||
        customBranding?.ruc ||
        membreteWorkspace.ruc ||
        ''
    ).trim();
  }, [workspaceData, effectiveProfile, customBranding, membreteWorkspace.ruc]);

  const personasDisponibles = useMemo(
    () => (Array.isArray(personas) && personas.length > 0 ? personas : localPersonas),
    [personas, localPersonas]
  );

  // 3. Estado del formulario de emisión
  const [moneda, setMoneda] = useState<MonedaRecibo>('PYG');
  const [fecha, setFecha] = useState<string>(() => getTodayIso());
  const [pagadorId, setPagadorId] = useState<string | null>(null);
  const [pagadorDocumento, setPagadorDocumento] = useState<string>('');
  const [pagadorNombre, setPagadorNombre] = useState<string>('');
  const [pagadorTelefono, setPagadorTelefono] = useState<string>('');
  const [pagadorEmail, setPagadorEmail] = useState<string>('');
  const [pagadorDireccion, setPagadorDireccion] = useState<string>('');

  const [montoRaw, setMontoRaw] = useState<string>('');
  const [montoLetras, setMontoLetras] = useState<string>('');
  const [montoLetrasManual, setMontoLetrasManual] = useState<boolean>(false);
  const [saldoRaw, setSaldoRaw] = useState<string>('');
  const [medioPago, setMedioPago] = useState<MedioPagoRecibo>('Efectivo');
  const [referenciaPago, setReferenciaPago] = useState<string>('');
  const [concepto, setConcepto] = useState<string>('');
  const [conceptoOpciones, setConceptoOpciones] = useState<string[]>([]);
  const [origenDeuda, setOrigenDeuda] = useState<'contado' | 'factura_credito'>('contado');
  const [modoFacturaCredito, setModoFacturaCredito] = useState<'existente' | 'nueva'>('nueva');
  const [facturaCreditoNro, setFacturaCreditoNro] = useState<string>('');
  const [facturaCreditoTotalRaw, setFacturaCreditoTotalRaw] = useState<string>('');
  const [facturaSifenSeleccionadaId, setFacturaSifenSeleccionadaId] = useState<string>('');
  const [soloReembolsoTasas, setSoloReembolsoTasas] = useState<boolean>(false);
  const [modalidadPago, setModalidadPago] = useState<ModalidadPagoRecibo>('');
  const [vinculoSeleccionado, setVinculoSeleccionado] = useState<string>('');

  // Interruptor Membrete ('quita y pone')
  const [incluirMembrete, setIncluirMembrete] = useState<boolean>(true);

  // Directorio + Consulta RUC
  const [busquedaDirectorio, setBusquedaDirectorio] = useState<string>('');
  const [mostrarDropdownDirectorio, setMostrarDropdownDirectorio] = useState<boolean>(false);
  const [consultandoRuc, setConsultandoRuc] = useState<boolean>(false);
  const [rucFeedback, setRucFeedback] = useState<{ tipo: 'ok' | 'info' | 'error'; texto: string } | null>(null);

  // Guardado y feedback
  const [guardandoRecibo, setGuardandoRecibo] = useState<boolean>(false);
  const [formFeedback, setFormFeedback] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);
  const [ultimoReciboEmitido, setUltimoReciboEmitido] = useState<ReciboOlga | null>(null);

  // Filtros del historial
  const [busquedaHistorial, setBusquedaHistorial] = useState<string>('');
  const [filtroEstado, setFiltroEstado] = useState<'todos' | 'emitido' | 'anulado'>('todos');
  const [filtroMedio, setFiltroMedio] = useState<'todos' | MedioPagoRecibo>('todos');
  const [filtroMoneda, setFiltroMoneda] = useState<'todas' | MonedaRecibo>('todas');

  // Modales
  const [reciboSeleccionado, setReciboSeleccionado] = useState<ReciboOlga | null>(null);
  const [modalMembreteToggle, setModalMembreteToggle] = useState<boolean>(true);
  const [guardandoModal, setGuardandoModal] = useState<boolean>(false);
  const [reciboParaEliminar, setReciboParaEliminar] = useState<ReciboOlga | null>(null);
  const [eliminando, setEliminando] = useState<boolean>(false);
  const [waPayload, setWaPayload] = useState<{
    isOpen: boolean;
    phone: string;
    message: string;
    title: string;
    fileBase64: string;
    fileName: string;
  } | null>(null);

  const historialSectionRef = useRef<HTMLDivElement | null>(null);
  const formTopRef = useRef<HTMLDivElement | null>(null);

  // Escuchar sesión Firebase si no fue inyectada por props
  useEffect(() => {
    if (!auth) return;
    const unsub = onAuthStateChanged(auth, (u) => {
      setAuthUser(u);
    });
    return () => unsub();
  }, []);

  // Cargar perfil propio si se monta sin userData
  useEffect(() => {
    const uid = authUser?.uid;
    if (userData || !uid || !db) return;
    let active = true;
    const fetchProfile = async () => {
      try {
        const snap = await getDoc(doc(db, 'users', uid));
        if (active && snap.exists()) {
          setPerfilDoc(snap.data());
        }
      } catch {
        // Silencioso
      }
    };
    void fetchProfile();
    return () => {
      active = false;
    };
  }, [authUser?.uid, userData]);

  // Cargar preferencia de Membrete por usuario/workspace
  useEffect(() => {
    if (!targetWorkspaceId) return;
    const storageKey = `olga_recibos_membrete_${targetWorkspaceId}`;
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === 'false') setIncluirMembrete(false);
      else if (saved === 'true') setIncluirMembrete(true);
    } catch {
      // Ignorar
    }

    let active = true;
    const loadRemotePref = async () => {
      if (!db) return;
      try {
        const prefSnap = await getDoc(doc(db, 'users', targetWorkspaceId, 'notarial_config', 'recibos_prefs'));
        if (active && prefSnap.exists()) {
          const val = prefSnap.data()?.incluirMembrete;
          if (typeof val === 'boolean') {
            setIncluirMembrete(val);
            try {
              localStorage.setItem(storageKey, String(val));
            } catch {
              // Ignorar
            }
          }
        }
      } catch {
        // Respaldo local
      }
    };
    void loadRemotePref();
    return () => {
      active = false;
    };
  }, [targetWorkspaceId]);

  const handleToggleMembrete = (nuevoValor: boolean) => {
    setIncluirMembrete(nuevoValor);
    if (!targetWorkspaceId) return;
    try {
      localStorage.setItem(`olga_recibos_membrete_${targetWorkspaceId}`, String(nuevoValor));
    } catch {
      // Ignorar
    }
    if (db) {
      setDoc(
        doc(db, 'users', targetWorkspaceId, 'notarial_config', 'recibos_prefs'),
        { incluirMembrete: nuevoValor, updatedAt: serverTimestamp() },
        { merge: true }
      ).catch(() => {
        // Respaldo local ya guardado
      });
    }
  };

  // Cargar recibos desde Firestore (`recibos_olga`)
  const cargarRecibos = async (wsId: string) => {
    if (!wsId || !db) {
      setLoadingRecibos(false);
      return;
    }
    setLoadingRecibos(true);
    setRecibosError(null);
    try {
      const q = query(
        collection(db, 'recibos_olga'),
        where('workspaceId', '==', wsId),
        limit(300)
      );
      const snap = await getDocs(q);
      const list: ReciboOlga[] = snap.docs.map((d) => {
        const raw = d.data() as any;
        const numero = typeof raw.numero === 'number' ? raw.numero : 0;
        const fechaDoc = String(raw.fecha || getTodayIso());
        const monedaDoc: MonedaRecibo =
          raw.moneda === 'USD' || raw.moneda === 'BRL' || raw.moneda === 'PYG' ? raw.moneda : 'PYG';
        const montoNum = Number(raw.monto || 0);
        return {
          id: d.id,
          numero,
          numeroFormateado: String(raw.numeroFormateado || formatNumeroRecibo(numero || 1, fechaDoc)),
          fecha: fechaDoc,
          moneda: monedaDoc,
          pagadorId: raw.pagadorId || null,
          pagadorNombre: String(raw.pagadorNombre || ''),
          pagadorDocumento: String(raw.pagadorDocumento || ''),
          pagadorTelefono: String(raw.pagadorTelefono || ''),
          pagadorEmail: String(raw.pagadorEmail || ''),
          pagadorDireccion: String(raw.pagadorDireccion || ''),
          monto: montoNum,
          montoLetras: String(raw.montoLetras || numeroAMonedaLetras(montoNum, monedaDoc)),
          saldoPendiente:
            raw.saldoPendiente === null || raw.saldoPendiente === undefined
              ? null
              : Number(raw.saldoPendiente),
          medioPago: (raw.medioPago as MedioPagoRecibo) || 'Efectivo',
          referenciaPago: String(raw.referenciaPago || ''),
          concepto: String(raw.concepto || ''),
          conceptoOpciones: Array.isArray(raw.conceptoOpciones) ? raw.conceptoOpciones : [],
          facturaCreditoNro: String(raw.facturaCreditoNro || ''),
          facturaCreditoTotal:
            raw.facturaCreditoTotal === null || raw.facturaCreditoTotal === undefined
              ? null
              : Number(raw.facturaCreditoTotal),
          acumuladoPagadoFactura:
            raw.acumuladoPagadoFactura === null || raw.acumuladoPagadoFactura === undefined
              ? null
              : Number(raw.acumuladoPagadoFactura),
          estadoCuenta:
            raw.estadoCuenta === 'parcial' || raw.estadoCuenta === 'cancelada' ? raw.estadoCuenta : '',
          modalidadPago:
            raw.modalidadPago === 'parcial' || raw.modalidadPago === 'total' ? raw.modalidadPago : '',
          vinculoTipo: raw.vinculoTipo || null,
          vinculoId: raw.vinculoId || null,
          vinculoLabel: raw.vinculoLabel || null,
          incluirMembrete: typeof raw.incluirMembrete === 'boolean' ? raw.incluirMembrete : true,
          membreteSnapshot: raw.membreteSnapshot || membreteWorkspace,
          estado: raw.estado === 'anulado' ? 'anulado' : 'emitido',
          estadoFacturacion: resolveEstadoFacturacion({
            estadoFacturacion: raw.estadoFacturacion,
            soloReembolsoTasas: Boolean(raw.soloReembolsoTasas),
            facturaCreditoNro: String(raw.facturaCreditoNro || ''),
            facturaId: raw.facturaId || null,
            facturaNumero: String(raw.facturaNumero || ''),
            facturaCdc: String(raw.facturaCdc || ''),
          }),
          soloReembolsoTasas: Boolean(raw.soloReembolsoTasas),
          facturaId: raw.facturaId || null,
          facturaNumero: String(raw.facturaNumero || ''),
          facturaCdc: String(raw.facturaCdc || ''),
          anuladoAt: raw.anuladoAt || null,
          anuladoPor: raw.anuladoPor || null,
          motivoAnulacion: raw.motivoAnulacion || null,
          userId: String(raw.userId || wsId),
          ownedByWorkspace: String(raw.ownedByWorkspace || wsId),
          workspaceId: String(raw.workspaceId || wsId),
          creator_id: String(raw.creator_id || ''),
          creator_name: String(raw.creator_name || ''),
          creator_role: String(raw.creator_role || ''),
          fechaCreacion: String(raw.fechaCreacion || ''),
          createdAt: raw.createdAt,
        };
      });
      list.sort((a, b) => {
        if (b.numero !== a.numero) return b.numero - a.numero;
        return String(b.fechaCreacion).localeCompare(String(a.fechaCreacion));
      });
      setRecibos(list);
    } catch (err: any) {
      console.error('Error cargando recibos_olga:', err);
      setRecibosError('No se pudo cargar el historial de recibos. Verificá tu conexión e intentá nuevamente.');
    } finally {
      setLoadingRecibos(false);
    }
  };

  // Cargar facturas electrónicas SIFEN desde la subcolección del workspace (`users/{wsId}/facturas_sifen`)
  const cargarFacturasSifen = async (wsId: string) => {
    if (!wsId || !db) {
      setLoadingFacturasSifen(false);
      return;
    }
    setLoadingFacturasSifen(true);
    try {
      const qFac = query(collection(db, 'users', wsId, 'facturas_sifen'), limit(200));
      const snap = await getDocs(qFac);
      const list: FacturaSifenRecord[] = snap.docs.map((d) => {
        const raw = d.data() as any;
        const monedaDoc =
          raw.moneda === 'USD' || raw.moneda === 'BRL' || raw.moneda === 'PYG' ? raw.moneda : 'PYG';
        return {
          id: d.id,
          cdc: String(raw.cdc || ''),
          numeroDocumento: String(raw.numeroDocumento || ''),
          protocolo: String(raw.protocolo || ''),
          estadoSifen: String(raw.estadoSifen || 'Aprobado'),
          fechaEmision: String(raw.fechaEmision || ''),
          cliente: {
            contribuyente: Boolean(raw.cliente?.contribuyente),
            ruc: raw.cliente?.ruc ? String(raw.cliente.ruc) : undefined,
            documentoTipo: Number(raw.cliente?.documentoTipo || 1),
            documentoNumero: String(raw.cliente?.documentoNumero || ''),
            razonSocial: String(raw.cliente?.razonSocial || 'Cliente'),
            direccion: String(raw.cliente?.direccion || ''),
            telefono: String(raw.cliente?.telefono || ''),
            email: String(raw.cliente?.email || ''),
          },
          items: Array.isArray(raw.items) ? raw.items : [],
          condicionVenta: raw.condicionVenta === 'Crédito' ? 'Crédito' : 'Contado',
          medioPago: String(raw.medioPago || ''),
          moneda: monedaDoc,
          totalGeneral: Number(raw.totalGeneral || 0),
          saldoPendiente: Number(raw.saldoPendiente ?? 0),
          recibosVinculados: Array.isArray(raw.recibosVinculados) ? raw.recibosVinculados : [],
          enlaceDescargaPdf: String(raw.enlaceDescargaPdf || ''),
          workspaceId: String(raw.workspaceId || wsId),
          creator_id: String(raw.creator_id || ''),
          creator_name: String(raw.creator_name || ''),
          createdAt: raw.createdAt,
        };
      });
      list.sort((a, b) => String(b.fechaEmision).localeCompare(String(a.fechaEmision)));
      setFacturasSifen(list);
    } catch (err) {
      console.error('Error cargando facturas_sifen:', err);
    } finally {
      setLoadingFacturasSifen(false);
    }
  };

  useEffect(() => {
    if (!targetWorkspaceId) return;
    void cargarRecibos(targetWorkspaceId);
    void cargarFacturasSifen(targetWorkspaceId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetWorkspaceId]);

  // Fallback directorio personas
  useEffect(() => {
    if ((personas && personas.length > 0) || !targetWorkspaceId || !db) return;
    let active = true;
    const loadDirectory = async () => {
      try {
        const q = query(
          collection(db, 'directorio_personas'),
          where('ownedByWorkspace', '==', targetWorkspaceId),
          limit(200)
        );
        const snap = await getDocs(q);
        if (!active) return;
        const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as Persona));
        setLocalPersonas(rows);
      } catch {
        // Silencioso
      }
    };
    void loadDirectory();
    return () => {
      active = false;
    };
  }, [personas, targetWorkspaceId]);

  // Contratos vinculables UOC
  useEffect(() => {
    if (!targetWorkspaceId || !db) return;
    const tipoNorm = String(tipoPerfilRaw || '').trim().toLowerCase();
    if (tipoNorm !== 'sector_publico_beta') {
      setContratosVinculables([]);
      return;
    }
    let active = true;
    const loadContracts = async () => {
      try {
        const q = query(
          collection(db, 'contratos_sector_publico'),
          where('userId', '==', targetWorkspaceId),
          limit(100)
        );
        const snap = await getDocs(q);
        if (!active) return;
        const items: ContratoVinculable[] = snap.docs.map((d) => {
          const data = d.data() as any;
          const idPac = data.idPac || data.nroContrato || d.id.slice(0, 6);
          const prov = data.proveedorNombre || data.proveedor || data.objeto || 'Contrato UOC';
          return {
            id: d.id,
            label: `${idPac} — ${String(prov).slice(0, 50)}`,
            proveedor: String(data.proveedorNombre || data.proveedor || ''),
          };
        });
        setContratosVinculables(items);
      } catch {
        // Silencioso
      }
    };
    void loadContracts();
    return () => {
      active = false;
    };
  }, [targetWorkspaceId, tipoPerfilRaw]);

  const proximoNumero = useMemo(() => {
    if (recibos.length === 0) return 1;
    const maxNum = recibos.reduce((acc, r) => (r.numero > acc ? r.numero : acc), 0);
    return maxNum + 1;
  }, [recibos]);

  const proximoNumeroFormateado = useMemo(
    () => formatNumeroRecibo(proximoNumero, fecha),
    [proximoNumero, fecha]
  );

  // Agrupación de Facturas a Crédito a partir de recibos_olga (solo recibos no anulados)
  const resumenFacturasPorNro = useMemo(() => {
    interface ResumenFacturaCredito {
      key: string;
      facturaCreditoNro: string;
      moneda: MonedaRecibo;
      totalFactura: number;
      pagadoAnterior: number;
      saldoRestante: number;
      cantidadPagos: number;
      pagadorId: string | null;
      pagadorNombre: string;
      pagadorDocumento: string;
      pagadorTelefono: string;
      pagadorEmail: string;
      pagadorDireccion: string;
      ultimaFecha: string;
    }

    const map = new Map<string, ResumenFacturaCredito>();
    for (const r of recibos) {
      if (r.estado === 'anulado') continue;
      const nro = (r.facturaCreditoNro || '').trim();
      if (!nro) continue;
      const key = nro.toUpperCase();
      const mon: MonedaRecibo = r.moneda || 'PYG';
      const totalRec = r.facturaCreditoTotal && r.facturaCreditoTotal > 0 ? Number(r.facturaCreditoTotal) : 0;
      const montoRec = Number(r.monto || 0);
      const saldoRec = r.saldoPendiente && r.saldoPendiente > 0 ? Number(r.saldoPendiente) : 0;

      const prev = map.get(key);
      if (!prev) {
        const totalInicial = totalRec > 0 ? totalRec : saldoRec > 0 ? roundMoney(montoRec + saldoRec, mon) : 0;
        map.set(key, {
          key,
          facturaCreditoNro: nro,
          moneda: mon,
          totalFactura: totalInicial,
          pagadoAnterior: roundMoney(montoRec, mon),
          saldoRestante: totalInicial > 0 ? Math.max(0, roundMoney(totalInicial - montoRec, mon)) : saldoRec,
          cantidadPagos: 1,
          pagadorId: r.pagadorId || null,
          pagadorNombre: r.pagadorNombre || '',
          pagadorDocumento: r.pagadorDocumento || '',
          pagadorTelefono: r.pagadorTelefono || '',
          pagadorEmail: r.pagadorEmail || '',
          pagadorDireccion: r.pagadorDireccion || '',
          ultimaFecha: r.fecha || '',
        });
      } else {
        const nuevoPagado = roundMoney(prev.pagadoAnterior + montoRec, prev.moneda);
        const nuevoTotal = Math.max(prev.totalFactura, totalRec);
        const nuevoSaldo =
          nuevoTotal > 0 ? Math.max(0, roundMoney(nuevoTotal - nuevoPagado, prev.moneda)) : prev.saldoRestante;
        map.set(key, {
          ...prev,
          totalFactura: nuevoTotal,
          pagadoAnterior: nuevoPagado,
          saldoRestante: nuevoSaldo,
          cantidadPagos: prev.cantidadPagos + 1,
        });
      }
    }
    return map;
  }, [recibos]);

  const facturasCreditoAbiertas = useMemo(() => {
    return Array.from(resumenFacturasPorNro.values()).filter(
      (f) => f.totalFactura > 0 && f.saldoRestante > 0
    );
  }, [resumenFacturasPorNro]);

  // Facturas Electrónicas SIFEN a crédito con saldo pendiente > 0 (priorizando las del cliente activo)
  const facturasSifenConSaldo = useMemo(() => {
    return facturasSifen.filter((f) => Number(f.saldoPendiente || 0) > 0);
  }, [facturasSifen]);

  const clienteActivoKey = useMemo(
    () => normalizeClientIdentityKey(pagadorDocumento, pagadorNombre),
    [pagadorDocumento, pagadorNombre]
  );

  const { facturasSifenClienteConSaldo, facturasSifenOtrasConSaldo } = useMemo(() => {
    if (!clienteActivoKey) {
      return {
        facturasSifenClienteConSaldo: facturasSifenConSaldo,
        facturasSifenOtrasConSaldo: [] as FacturaSifenRecord[],
      };
    }
    const delCliente: FacturaSifenRecord[] = [];
    const otras: FacturaSifenRecord[] = [];
    for (const f of facturasSifenConSaldo) {
      const fKey = normalizeClientIdentityKey(
        f.cliente.ruc || f.cliente.documentoNumero,
        f.cliente.razonSocial
      );
      if (fKey && fKey === clienteActivoKey) delCliente.push(f);
      else otras.push(f);
    }
    return {
      facturasSifenClienteConSaldo: delCliente,
      facturasSifenOtrasConSaldo: otras,
    };
  }, [facturasSifenConSaldo, clienteActivoKey]);

  const facturaSifenSeleccionada = useMemo(
    () => facturasSifen.find((f) => f.id === facturaSifenSeleccionadaId) || null,
    [facturasSifen, facturaSifenSeleccionadaId]
  );

  // Montos parseados según la moneda activa
  const montoNumerico = useMemo(() => parseMontoInput(montoRaw, moneda), [montoRaw, moneda]);
  const facturaCreditoTotalNumerico = useMemo(
    () => (facturaCreditoTotalRaw.trim() ? parseMontoInput(facturaCreditoTotalRaw, moneda) : 0),
    [facturaCreditoTotalRaw, moneda]
  );

  // Cálculo automático en vivo de prorrateo y saldo pendiente para Factura a Crédito
  const calculoFacturaCredito = useMemo(() => {
    if (origenDeuda !== 'factura_credito') return null;
    const nroClean = facturaCreditoNro.trim();
    const pagoActual = montoNumerico;

    if (facturaSifenSeleccionada) {
      const totalFactura = Number(facturaSifenSeleccionada.totalGeneral || 0);
      const saldoAntesDeEstePago = Math.max(
        0,
        roundMoney(Number(facturaSifenSeleccionada.saldoPendiente || 0), moneda)
      );
      const pagadoAnteriormente = Math.max(
        0,
        roundMoney(totalFactura - saldoAntesDeEstePago, moneda)
      );
      const nuevoSaldo = Math.max(0, roundMoney(saldoAntesDeEstePago - pagoActual, moneda));
      const excedeSaldo =
        totalFactura > 0 && pagoActual > saldoAntesDeEstePago + (moneda === 'PYG' ? 0 : 0.005);
      const excedente = excedeSaldo ? roundMoney(pagoActual - saldoAntesDeEstePago, moneda) : 0;
      const acumuladoPagado = roundMoney(pagadoAnteriormente + pagoActual, moneda);
      const estadoCuenta: EstadoCuentaFactura =
        totalFactura > 0 ? (nuevoSaldo <= 0 ? 'cancelada' : 'parcial') : '';

      return {
        nroClean: nroClean || facturaSifenSeleccionada.numeroDocumento || '',
        existente: undefined,
        cantidadPagosPrevios: facturaSifenSeleccionada.recibosVinculados.length,
        totalFactura,
        pagadoAnteriormente,
        saldoAntesDeEstePago,
        pagoActual,
        nuevoSaldo,
        excedeSaldo,
        excedente,
        acumuladoPagado,
        estadoCuenta,
      };
    }

    const existente = nroClean ? resumenFacturasPorNro.get(nroClean.toUpperCase()) : undefined;
    const totalFactura =
      facturaCreditoTotalNumerico > 0 ? facturaCreditoTotalNumerico : existente?.totalFactura || 0;
    const pagadoAnteriormente = existente ? existente.pagadoAnterior : 0;
    const saldoAntesDeEstePago = Math.max(0, roundMoney(totalFactura - pagadoAnteriormente, moneda));
    const nuevoSaldo = Math.max(0, roundMoney(totalFactura - pagadoAnteriormente - pagoActual, moneda));
    const excedeSaldo = totalFactura > 0 && pagoActual > saldoAntesDeEstePago + (moneda === 'PYG' ? 0 : 0.005);
    const excedente = excedeSaldo ? roundMoney(pagoActual - saldoAntesDeEstePago, moneda) : 0;
    const acumuladoPagado = roundMoney(pagadoAnteriormente + pagoActual, moneda);
    const estadoCuenta: EstadoCuentaFactura =
      totalFactura > 0 ? (nuevoSaldo <= 0 ? 'cancelada' : 'parcial') : '';

    return {
      nroClean,
      existente,
      cantidadPagosPrevios: existente?.cantidadPagos || 0,
      totalFactura,
      pagadoAnteriormente,
      saldoAntesDeEstePago,
      pagoActual,
      nuevoSaldo,
      excedeSaldo,
      excedente,
      acumuladoPagado,
      estadoCuenta,
    };
  }, [
    origenDeuda,
    facturaCreditoNro,
    facturaCreditoTotalNumerico,
    facturaSifenSeleccionada,
    resumenFacturasPorNro,
    montoNumerico,
    moneda,
  ]);

  const saldoNumerico = useMemo(() => {
    if (origenDeuda === 'factura_credito' && calculoFacturaCredito && calculoFacturaCredito.totalFactura > 0) {
      return calculoFacturaCredito.nuevoSaldo;
    }
    return saldoRaw.trim() ? parseMontoInput(saldoRaw, moneda) : null;
  }, [origenDeuda, calculoFacturaCredito, saldoRaw, moneda]);

  const modalidadPagoEfectiva: ModalidadPagoRecibo = useMemo(() => {
    if (modalidadPago) return modalidadPago;
    if (
      origenDeuda === 'factura_credito' &&
      calculoFacturaCredito &&
      calculoFacturaCredito.totalFactura > 0 &&
      montoNumerico > 0
    ) {
      return calculoFacturaCredito.nuevoSaldo <= 0 ? 'total' : 'parcial';
    }
    return '';
  }, [modalidadPago, origenDeuda, calculoFacturaCredito, montoNumerico]);

  // Cambio de moneda con reformateo automático de importes y letras
  const handleCambiarMoneda = (nuevaMoneda: MonedaRecibo) => {
    if (nuevaMoneda === moneda) return;
    const montoActual = parseMontoInput(montoRaw, moneda);
    const saldoActual = saldoRaw.trim() ? parseMontoInput(saldoRaw, moneda) : 0;
    const totalFacturaActual = facturaCreditoTotalRaw.trim()
      ? parseMontoInput(facturaCreditoTotalRaw, moneda)
      : 0;

    setMoneda(nuevaMoneda);
    setMontoRaw(montoActual > 0 ? formatMonto(montoActual, nuevaMoneda) : '');
    setSaldoRaw(saldoActual > 0 ? formatMonto(saldoActual, nuevaMoneda) : '');
    setFacturaCreditoTotalRaw(totalFacturaActual > 0 ? formatMonto(totalFacturaActual, nuevaMoneda) : '');
    setMontoLetrasManual(false);
    setMontoLetras(montoActual > 0 ? numeroAMonedaLetras(montoActual, nuevaMoneda) : '');
  };

  const handleSeleccionarOrigenDeuda = (nuevoOrigen: 'contado' | 'factura_credito') => {
    setOrigenDeuda(nuevoOrigen);
    if (nuevoOrigen === 'factura_credito') {
      setSoloReembolsoTasas(false);
      setModoFacturaCredito(facturasCreditoAbiertas.length > 0 ? 'existente' : 'nueva');
      setConceptoOpciones((prev) =>
        prev.includes('Factura a Crédito') ? prev : [...prev, 'Factura a Crédito']
      );
    } else {
      setFacturaSifenSeleccionadaId('');
      setFacturaCreditoNro('');
      setFacturaCreditoTotalRaw('');
      setConceptoOpciones((prev) => prev.filter((item) => item !== 'Factura a Crédito'));
    }
  };

  const handleSeleccionarFacturaSifenCredito = (facturaId: string) => {
    setFacturaSifenSeleccionadaId(facturaId);
    if (!facturaId) {
      setFacturaCreditoNro('');
      setFacturaCreditoTotalRaw('');
      return;
    }
    const found = facturasSifen.find((f) => f.id === facturaId);
    if (!found) return;

    if (found.moneda !== moneda) {
      const montoActual = parseMontoInput(montoRaw, moneda);
      setMoneda(found.moneda);
      setMontoRaw(montoActual > 0 ? formatMonto(montoActual, found.moneda) : '');
      setMontoLetrasManual(false);
      setMontoLetras(montoActual > 0 ? numeroAMonedaLetras(montoActual, found.moneda) : '');
    }

    const nroLabel = found.numeroDocumento || (found.cdc ? `CDC-${found.cdc.slice(-8)}` : found.id);
    setFacturaCreditoNro(nroLabel);
    setFacturaCreditoTotalRaw(formatMonto(found.totalGeneral, found.moneda));
    setSoloReembolsoTasas(false);
    setConceptoOpciones((prev) =>
      prev.includes('Factura a Crédito') ? prev : [...prev, 'Factura a Crédito']
    );

    if (!pagadorNombre.trim() && found.cliente.razonSocial) {
      setPagadorId(null);
      setPagadorNombre(found.cliente.razonSocial);
      setPagadorDocumento(found.cliente.ruc || found.cliente.documentoNumero || '');
      setPagadorTelefono(found.cliente.telefono || '');
      setPagadorEmail(found.cliente.email || '');
      setPagadorDireccion(found.cliente.direccion || '');
    }
  };

  const handleSeleccionarFacturaAbierta = (keySeleccionada: string) => {
    setFacturaSifenSeleccionadaId('');
    if (!keySeleccionada) {
      setFacturaCreditoNro('');
      setFacturaCreditoTotalRaw('');
      return;
    }
    const found = resumenFacturasPorNro.get(keySeleccionada);
    if (!found) return;

    if (found.moneda !== moneda) {
      const montoActual = parseMontoInput(montoRaw, moneda);
      setMoneda(found.moneda);
      setMontoRaw(montoActual > 0 ? formatMonto(montoActual, found.moneda) : '');
      setMontoLetrasManual(false);
      setMontoLetras(montoActual > 0 ? numeroAMonedaLetras(montoActual, found.moneda) : '');
    }

    setFacturaCreditoNro(found.facturaCreditoNro);
    setFacturaCreditoTotalRaw(formatMonto(found.totalFactura, found.moneda));
    setConceptoOpciones((prev) =>
      prev.includes('Factura a Crédito') ? prev : [...prev, 'Factura a Crédito']
    );

    if (!pagadorNombre.trim() && found.pagadorNombre) {
      setPagadorId(found.pagadorId);
      setPagadorNombre(found.pagadorNombre);
      setPagadorDocumento(found.pagadorDocumento);
      setPagadorTelefono(found.pagadorTelefono);
      setPagadorEmail(found.pagadorEmail);
      setPagadorDireccion(found.pagadorDireccion);
    }
  };

  const handleFacturaTotalChange = (value: string) => {
    if (moneda === 'PYG') {
      const num = parseMontoInput(value, 'PYG');
      setFacturaCreditoTotalRaw(num > 0 ? formatMonto(num, 'PYG') : '');
      return;
    }
    setFacturaCreditoTotalRaw(value.replace(/[^\d.,]/g, ''));
  };

  const handleFacturaTotalBlur = () => {
    if (moneda !== 'PYG' && facturaCreditoTotalRaw.trim()) {
      const num = parseMontoInput(facturaCreditoTotalRaw, moneda);
      setFacturaCreditoTotalRaw(num > 0 ? formatMonto(num, moneda) : '');
    }
  };

  const handleCobrarSaldoRestante = () => {
    if (!calculoFacturaCredito || calculoFacturaCredito.saldoAntesDeEstePago <= 0) return;
    const restante = calculoFacturaCredito.saldoAntesDeEstePago;
    setMontoRaw(formatMonto(restante, moneda));
    setMontoLetrasManual(false);
    setMontoLetras(numeroAMonedaLetras(restante, moneda));
  };

  const handleMontoChange = (value: string) => {
    if (moneda === 'PYG') {
      const num = parseMontoInput(value, 'PYG');
      setMontoRaw(num > 0 ? formatMonto(num, 'PYG') : '');
      if (!montoLetrasManual) {
        setMontoLetras(num > 0 ? numeroAMonedaLetras(num, 'PYG') : '');
      }
      return;
    }

    // Permitir escritura natural con decimales en USD / BRL
    const sanitized = value.replace(/[^\d.,]/g, '');
    setMontoRaw(sanitized);
    const num = parseMontoInput(sanitized, moneda);
    if (!montoLetrasManual) {
      setMontoLetras(num > 0 ? numeroAMonedaLetras(num, moneda) : '');
    }
  };

  const handleMontoBlur = () => {
    if (moneda !== 'PYG' && montoRaw.trim()) {
      const num = parseMontoInput(montoRaw, moneda);
      setMontoRaw(num > 0 ? formatMonto(num, moneda) : '');
    }
  };

  const handleSaldoChange = (value: string) => {
    if (moneda === 'PYG') {
      const num = parseMontoInput(value, 'PYG');
      setSaldoRaw(num > 0 ? formatMonto(num, 'PYG') : '');
      return;
    }
    setSaldoRaw(value.replace(/[^\d.,]/g, ''));
  };

  const handleSaldoBlur = () => {
    if (moneda !== 'PYG' && saldoRaw.trim()) {
      const num = parseMontoInput(saldoRaw, moneda);
      setSaldoRaw(num > 0 ? formatMonto(num, moneda) : '');
    }
  };

  const handleToggleOpcionConcepto = (opcion: string) => {
    setConceptoOpciones((prev) =>
      prev.includes(opcion) ? prev.filter((item) => item !== opcion) : [...prev, opcion]
    );
  };

  // Filtrado del directorio de personas
  const personasFiltradas = useMemo(() => {
    const term = busquedaDirectorio.trim().toLowerCase();
    if (!term) return personasDisponibles.slice(0, 8);
    return personasDisponibles
      .filter((p) => {
        const nombreCompleto = `${p.nombre || ''} ${p.apellido || ''} ${p.nombre_o_razon_social || ''}`.toLowerCase();
        const docStr = String(p.nro_documento || p.documento_numero || '').toLowerCase();
        return nombreCompleto.includes(term) || docStr.includes(term);
      })
      .slice(0, 8);
  }, [personasDisponibles, busquedaDirectorio]);

  const handleSeleccionarPersona = (p: Persona) => {
    const nombreCompleto =
      `${p.nombre || ''} ${p.apellido || ''}`.trim() || p.nombre_o_razon_social || '';
    setPagadorId(p.id || null);
    setPagadorNombre(nombreCompleto);
    setPagadorDocumento(formatDocClean(p.nro_documento || p.documento_numero || ''));
    setPagadorTelefono(String(p.telefono || '').trim());
    setPagadorEmail(String(p.email || '').trim());
    setPagadorDireccion(String(p.domicilio || '').trim());
    setBusquedaDirectorio('');
    setMostrarDropdownDirectorio(false);
    setRucFeedback({ tipo: 'ok', texto: `Datos cargados desde tu directorio (${nombreCompleto}).` });
  };

  // ============================================================================
  // Consulta rápida de RUC contra Cloud Function externa + fallback local seguro
  // ============================================================================
  const handleConsultarRUC = async () => {
    const rawDoc = pagadorDocumento.trim();
    if (!rawDoc || rawDoc.replace(/\D/g, '').length < 3) {
      setRucFeedback({ tipo: 'info', texto: 'Ingresá al menos 3 dígitos de RUC o C.I. para consultar.' });
      return;
    }

    const cleanBase = rawDoc.split('-')[0].replace(/[^0-9a-zA-Z]/g, '');
    if (!cleanBase) return;

    setConsultandoRuc(true);
    setRucFeedback(null);

    const aplicarResultado = (
      nombre: string,
      rucFormateado: string,
      telefono?: string,
      email?: string,
      direccion?: string,
      origenLabel = 'DNIT'
    ) => {
      setPagadorNombre(nombre);
      if (rucFormateado) setPagadorDocumento(rucFormateado);
      if (telefono) setPagadorTelefono(telefono);
      if (email) setPagadorEmail(email);
      if (direccion) setPagadorDireccion(direccion);
      setRucFeedback({
        tipo: 'ok',
        texto: `Encontrado (${origenLabel}): ${nombre}`,
      });
    };

    try {
      const matchLocal = personasDisponibles.find((p) => {
        const pBase = String(p.nro_documento || p.documento_numero || '')
          .replace(/\./g, '')
          .split('-')[0]
          .trim()
          .toLowerCase();
        return pBase && pBase === cleanBase.toLowerCase();
      });

      let encontrado = false;
      const parseEndpointBody = (rawText: string) => {
        const trimmed = rawText.trim();
        if (!trimmed || /^<!doctype|^<html/i.test(trimmed)) return null;

        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          try {
            const parsed = JSON.parse(trimmed);
            const node = parsed?.result || parsed?.data || (Array.isArray(parsed) ? parsed[0] : parsed);
            if (!node || typeof node !== 'object') return null;
            const nombre = String(
              node.nombre_o_razon_social ||
                node.razonSocial ||
                node.razon_social ||
                node.nombre ||
                node.denominacion ||
                node.contribuyente ||
                ''
            ).trim();
            if (!nombre) return null;
            const dv =
              node.dv !== undefined && node.dv !== null && String(node.dv).trim() !== ''
                ? String(node.dv).trim()
                : String(calcularDVParaguay(cleanBase));
            const rucRes =
              node.ruc && String(node.ruc).includes('-')
                ? formatDocClean(String(node.ruc))
                : `${cleanBase}-${dv}`;
            return {
              nombre,
              ruc: rucRes,
              telefono: String(node.telefono || node.celular || '').trim(),
              email: String(node.email || node.correo || '').trim(),
              direccion: String(node.direccion || node.domicilio || '').trim(),
            };
          } catch {
            return null;
          }
        }

        const lower = trimmed.toLowerCase();
        if (
          lower.includes('no encontrado') ||
          lower.includes('not found') ||
          lower.includes('error') ||
          trimmed.length < 3 ||
          trimmed.length > 220
        ) {
          return null;
        }
        const parts = trimmed.split('|').map((s) => s.trim()).filter(Boolean);
        const nombreTexto = parts.length >= 2 ? parts[1] : trimmed;
        const rucTexto =
          parts.length >= 2 && /\d/.test(parts[0]) ? formatDocClean(parts[0]) : formatearRUCConDV(cleanBase);
        return { nombre: nombreTexto, ruc: rucTexto, telefono: '', email: '', direccion: '' };
      };

      const fetchWithTimeout = async (url: string, init?: RequestInit) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          return await fetch(url, { ...init, signal: controller.signal });
        } finally {
          clearTimeout(timer);
        }
      };

      try {
        const resGet = await fetchWithTimeout(
          `${CONSULTAR_RUC_ENDPOINT}?ruc=${encodeURIComponent(cleanBase)}`
        );
        if (resGet.ok) {
          const textGet = await resGet.text();
          const parsedGet = parseEndpointBody(textGet);
          if (parsedGet) {
            aplicarResultado(
              parsedGet.nombre,
              parsedGet.ruc,
              parsedGet.telefono || matchLocal?.telefono,
              parsedGet.email || matchLocal?.email,
              parsedGet.direccion || matchLocal?.domicilio,
              'DNIT'
            );
            encontrado = true;
          }
        }
      } catch {
        // Fallback a POST
      }

      if (!encontrado) {
        try {
          const resPost = await fetchWithTimeout(CONSULTAR_RUC_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ruc: cleanBase,
              documento_numero: cleanBase,
              data: { ruc: cleanBase, documento_numero: cleanBase },
            }),
          });
          if (resPost.ok) {
            const textPost = await resPost.text();
            const parsedPost = parseEndpointBody(textPost);
            if (parsedPost) {
              aplicarResultado(
                parsedPost.nombre,
                parsedPost.ruc,
                parsedPost.telefono || matchLocal?.telefono,
                parsedPost.email || matchLocal?.email,
                parsedPost.direccion || matchLocal?.domicilio,
                'DNIT'
              );
              encontrado = true;
            }
          }
        } catch {
          // Continuar a fallbacks locales
        }
      }

      if (!encontrado && matchLocal) {
        handleSeleccionarPersona(matchLocal);
        encontrado = true;
      }

      if (!encontrado) {
        const localServiceRes = await consultarRucLocalService(rawDoc).catch(() => null);
        if (localServiceRes?.nombre) {
          aplicarResultado(
            localServiceRes.nombre,
            localServiceRes.ruc,
            localServiceRes.telefono,
            localServiceRes.email,
            localServiceRes.direccion,
            localServiceRes.origen
          );
          encontrado = true;
        }
      }

      if (!encontrado) {
        setRucFeedback({
          tipo: 'info',
          texto: 'No se encontró en padrón RUC. Podés cargar el nombre manualmente y emitir el recibo sin restricciones.',
        });
      }
    } catch {
      setRucFeedback({
        tipo: 'info',
        texto: 'Sin respuesta del servicio RUC en este momento. Podés completar los datos manualmente.',
      });
    } finally {
      setConsultandoRuc(false);
    }
  };

  const handleAplicarChipConcepto = (chip: string) => {
    setConcepto((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return chip;
      if (trimmed.toLowerCase().includes(chip.toLowerCase())) return trimmed;
      return `${trimmed} — ${chip}`;
    });
  };

  const opcionesVinculo = useMemo(() => {
    const items: { value: string; tipo: 'expediente' | 'contrato'; id: string; label: string }[] = [];
    if (Array.isArray(expedientes)) {
      for (const exp of expedientes) {
        const lbl = [exp.nroExpediente ? `Exp. ${exp.nroExpediente}` : '', exp.caratula || 'Expediente']
          .filter(Boolean)
          .join(' — ');
        items.push({ value: `expediente:${exp.id}`, tipo: 'expediente', id: exp.id, label: lbl });
      }
    }
    for (const c of contratosVinculables) {
      items.push({ value: `contrato:${c.id}`, tipo: 'contrato', id: c.id, label: c.label });
    }
    return items;
  }, [expedientes, contratosVinculables]);

  const vinculoActual = useMemo(
    () => opcionesVinculo.find((v) => v.value === vinculoSeleccionado) || null,
    [opcionesVinculo, vinculoSeleccionado]
  );

  // Recibo en vivo para la vista previa talonario
  const previewRecibo = useMemo<ReciboOlga>(() => {
    const letrasFinal =
      montoLetras.trim() ||
      (montoNumerico > 0 ? numeroAMonedaLetras(montoNumerico, moneda) : numeroAMonedaLetras(0, moneda));
    const conceptoAutoPreview =
      concepto.trim() ||
      (origenDeuda === 'factura_credito' && facturaCreditoNro.trim()
        ? `${
            calculoFacturaCredito?.estadoCuenta === 'cancelada'
              ? 'Cancelación'
              : 'Pago parcial'
          } Factura a Crédito Nº ${facturaCreditoNro.trim()}`
        : '');

    return {
      id: 'preview',
      numero: proximoNumero,
      numeroFormateado: proximoNumeroFormateado,
      fecha,
      moneda,
      pagadorId,
      pagadorNombre: pagadorNombre.trim() || 'Nombre del pagador...',
      pagadorDocumento: pagadorDocumento.trim(),
      pagadorTelefono: pagadorTelefono.trim(),
      pagadorEmail: pagadorEmail.trim(),
      pagadorDireccion: pagadorDireccion.trim(),
      monto: montoNumerico,
      montoLetras: letrasFinal,
      saldoPendiente: saldoNumerico,
      medioPago,
      referenciaPago: referenciaPago.trim(),
      concepto: conceptoAutoPreview,
      conceptoOpciones,
      facturaCreditoNro: facturaCreditoNro.trim(),
      facturaCreditoTotal:
        origenDeuda === 'factura_credito' && calculoFacturaCredito && calculoFacturaCredito.totalFactura > 0
          ? calculoFacturaCredito.totalFactura
          : null,
      acumuladoPagadoFactura:
        origenDeuda === 'factura_credito' && calculoFacturaCredito && calculoFacturaCredito.totalFactura > 0
          ? calculoFacturaCredito.acumuladoPagado
          : null,
      estadoCuenta:
        origenDeuda === 'factura_credito' && calculoFacturaCredito
          ? calculoFacturaCredito.estadoCuenta
          : '',
      modalidadPago: modalidadPagoEfectiva,
      vinculoTipo: vinculoActual?.tipo || null,
      vinculoId: vinculoActual?.id || null,
      vinculoLabel: vinculoActual?.label || null,
      incluirMembrete,
      membreteSnapshot: membreteWorkspace,
      estado: 'emitido',
      userId: targetWorkspaceId,
      ownedByWorkspace: targetWorkspaceId,
      workspaceId: targetWorkspaceId,
      creator_id: effectiveUser?.uid || '',
      creator_name: effectiveUser?.displayName || effectiveProfile?.nombre || effectiveUser?.email || 'Usuario',
      fechaCreacion: new Date().toISOString(),
    };
  }, [
    montoNumerico,
    montoLetras,
    moneda,
    proximoNumero,
    proximoNumeroFormateado,
    fecha,
    pagadorId,
    pagadorNombre,
    pagadorDocumento,
    pagadorTelefono,
    pagadorEmail,
    pagadorDireccion,
    saldoNumerico,
    medioPago,
    referenciaPago,
    concepto,
    conceptoOpciones,
    origenDeuda,
    facturaCreditoNro,
    calculoFacturaCredito,
    modalidadPagoEfectiva,
    vinculoActual,
    incluirMembrete,
    membreteWorkspace,
    targetWorkspaceId,
    effectiveUser,
    effectiveProfile,
  ]);

  const handleLimpiarFormulario = () => {
    setFecha(getTodayIso());
    setPagadorId(null);
    setPagadorDocumento('');
    setPagadorNombre('');
    setPagadorTelefono('');
    setPagadorEmail('');
    setPagadorDireccion('');
    setMontoRaw('');
    setMontoLetras('');
    setMontoLetrasManual(false);
    setSaldoRaw('');
    setMedioPago('Efectivo');
    setReferenciaPago('');
    setConcepto('');
    setConceptoOpciones([]);
    setOrigenDeuda('contado');
    setModoFacturaCredito('nueva');
    setFacturaCreditoNro('');
    setFacturaCreditoTotalRaw('');
    setFacturaSifenSeleccionadaId('');
    setSoloReembolsoTasas(false);
    setModalidadPago('');
    setVinculoSeleccionado('');
    setRucFeedback(null);
    setFormFeedback(null);
    setPresupuestoBanner(null);
  };

  // Precarga controlada al navegar desde el módulo de Presupuestos
  useEffect(() => {
    if (!presupuestoPrefill) return;

    const referencia = [
      presupuestoPrefill.presupuestoNumero,
      presupuestoPrefill.presupuestoConcepto,
    ]
      .filter((part): part is string => Boolean(part && part.trim()))
      .join(' · ');

    if (presupuestoPrefill.modo === 'factura_sifen') {
      setActiveSubTab('factura_sifen');
      setFacturaPrefill({
        key: presupuestoPrefill.key,
        reciboIds: [],
        reciboNumeros: [],
        clienteDocumento: presupuestoPrefill.cliente.rucCi || '',
        clienteNombre: presupuestoPrefill.cliente.razonSocial || '',
        clienteDireccion: presupuestoPrefill.cliente.direccion || '',
        clienteTelefono: presupuestoPrefill.cliente.telefono || '',
        clienteEmail: presupuestoPrefill.cliente.email || '',
        condicionVenta: presupuestoPrefill.condicionVenta || 'Contado',
        moneda: 'PYG',
        items: presupuestoPrefill.items,
      });
      setPresupuestoBanner({
        modo: 'factura_sifen',
        referencia,
      });
    } else if (presupuestoPrefill.modo === 'recibo_tasas') {
      const montoTasas = Math.max(0, Math.round(presupuestoPrefill.montoTotalTasas || 0));
      setActiveSubTab('recibo');
      setMoneda('PYG');
      setFecha(getTodayIso());
      setPagadorId(null);
      setPagadorDocumento(presupuestoPrefill.cliente.rucCi || '');
      setPagadorNombre(presupuestoPrefill.cliente.razonSocial || '');
      setPagadorDireccion(presupuestoPrefill.cliente.direccion || '');
      setPagadorTelefono(presupuestoPrefill.cliente.telefono || '');
      setPagadorEmail(presupuestoPrefill.cliente.email || '');
      setOrigenDeuda('contado');
      setModoFacturaCredito('nueva');
      setFacturaSifenSeleccionadaId('');
      setFacturaCreditoNro('');
      setFacturaCreditoTotalRaw('');
      setMontoRaw(montoTasas > 0 ? formatMonto(montoTasas, 'PYG') : '');
      setMontoLetrasManual(false);
      setMontoLetras(montoTasas > 0 ? numeroAMonedaLetras(montoTasas, 'PYG') : '');
      setSaldoRaw('');
      setConcepto(presupuestoPrefill.detalleTasas || '');
      setConceptoOpciones([]);
      setModalidadPago('');
      setSoloReembolsoTasas(true);
      setRucFeedback(null);
      setFormFeedback(null);
      setPresupuestoBanner({
        modo: 'recibo_tasas',
        referencia,
      });
    }

    onConsumePresupuestoPrefill?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presupuestoPrefill?.key]);

  const handleDescartarPresupuestoPrefill = () => {
    if (presupuestoBanner?.modo === 'factura_sifen') {
      setFacturaPrefill(null);
      setSifenResetNonce((prev) => prev + 1);
    } else if (presupuestoBanner?.modo === 'recibo_tasas') {
      handleLimpiarFormulario();
    }
    setPresupuestoBanner(null);
  };

  // ============================================================================
  // Guardar Recibo en Firestore (`recibos_olga`)
  // ============================================================================
  const handleEmitirRecibo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guardandoRecibo) return;

    setFormFeedback(null);

    if (!targetWorkspaceId) {
      setFormFeedback({ tipo: 'error', texto: 'No se pudo identificar tu espacio de trabajo. Recargá la sesión.' });
      return;
    }
    if (!pagadorNombre.trim()) {
      setFormFeedback({ tipo: 'error', texto: `Completá el nombre de ${perfilCopy.etiquetaPagador.toLowerCase()}.` });
      return;
    }
    if (montoNumerico <= 0) {
      setFormFeedback({
        tipo: 'error',
        texto: `Ingresá un monto válido mayor a ${formatMontoConSimbolo(0, moneda)}.`,
      });
      return;
    }

    const esFacturaCredito = origenDeuda === 'factura_credito';
    if (esFacturaCredito) {
      if (!facturaCreditoNro.trim()) {
        setFormFeedback({
          tipo: 'error',
          texto: 'Ingresá o seleccioná el N° de Factura a Crédito para vincular este cobro.',
        });
        return;
      }
      if (!calculoFacturaCredito || calculoFacturaCredito.totalFactura <= 0) {
        setFormFeedback({
          tipo: 'error',
          texto: 'Ingresá el Monto Total de la Factura a Crédito para calcular el saldo automáticamente.',
        });
        return;
      }
    }

    if (!concepto.trim() && conceptoOpciones.length === 0 && !modalidadPagoEfectiva && !facturaCreditoNro.trim()) {
      setFormFeedback({
        tipo: 'error',
        texto: 'Indicá el concepto del cobro o marcá al menos una opción de concepto.',
      });
      return;
    }

    setGuardandoRecibo(true);
    try {
      const numeroAsignado = proximoNumero;
      const numeroFormateado = formatNumeroRecibo(numeroAsignado, fecha);
      const fechaCreacionIso = new Date().toISOString();
      const creatorId = String(effectiveUser?.uid || auth?.currentUser?.uid || targetWorkspaceId);
      const creatorName = String(
        effectiveUser?.displayName ||
          effectiveProfile?.nombre ||
          effectiveProfile?.razonSocial ||
          effectiveUser?.email ||
          'Usuario O.L.G.A.'
      ).trim();
      const creatorRole = isOperador ? 'operador' : String(effectiveProfile?.role || effectiveProfile?.rol || 'titular');
      const letrasFinal = montoLetras.trim() || numeroAMonedaLetras(montoNumerico, moneda);

      const nroFacturaFinal = facturaCreditoNro.trim();
      const totalFacturaFinal =
        esFacturaCredito && calculoFacturaCredito ? calculoFacturaCredito.totalFactura : null;
      const acumuladoPagadoFinal =
        esFacturaCredito && calculoFacturaCredito ? calculoFacturaCredito.acumuladoPagado : null;
      const estadoCuentaFinal: EstadoCuentaFactura =
        esFacturaCredito && calculoFacturaCredito ? calculoFacturaCredito.estadoCuenta : '';
      const saldoPendienteFinal =
        esFacturaCredito && calculoFacturaCredito
          ? calculoFacturaCredito.nuevoSaldo
          : saldoNumerico !== null && saldoNumerico > 0
            ? saldoNumerico
            : null;
      const opcionesFinales =
        esFacturaCredito && !conceptoOpciones.includes('Factura a Crédito')
          ? [...conceptoOpciones, 'Factura a Crédito']
          : conceptoOpciones;

      const conceptoFinal =
        concepto.trim() ||
        (esFacturaCredito && nroFacturaFinal
          ? [
              ...opcionesFinales.filter((o) => o !== 'Factura a Crédito'),
              `${
                estadoCuentaFinal === 'cancelada' ? 'Cancelación' : 'Pago parcial'
              } Factura a Crédito Nº ${nroFacturaFinal}`,
            ]
              .filter(Boolean)
              .join(' · ')
          : [
              ...opcionesFinales,
              nroFacturaFinal ? `Factura a Crédito Nº ${nroFacturaFinal}` : '',
              modalidadPagoEfectiva === 'parcial'
                ? 'Pago Parcial'
                : modalidadPagoEfectiva === 'total'
                  ? 'Pago Total'
                  : '',
            ]
              .filter(Boolean)
              .join(' · '));

      const estadoFacturacionAsignado: EstadoFacturacionRecibo = soloReembolsoTasas
        ? 'reembolso_tasas'
        : esFacturaCredito || Boolean(nroFacturaFinal)
          ? 'abono_credito'
          : 'pendiente_facturar';

      const facturaVinculadaSifen = esFacturaCredito ? facturaSifenSeleccionada : null;

      const payloadFirestore = {
        numero: numeroAsignado,
        numeroFormateado,
        fecha,
        moneda,
        pagadorId: pagadorId || null,
        pagadorNombre: pagadorNombre.trim(),
        pagadorDocumento: formatDocClean(pagadorDocumento.trim()),
        pagadorTelefono: pagadorTelefono.trim(),
        pagadorEmail: pagadorEmail.trim(),
        pagadorDireccion: pagadorDireccion.trim(),
        monto: montoNumerico,
        montoLetras: letrasFinal,
        saldoPendiente: saldoPendienteFinal,
        medioPago,
        referenciaPago: referenciaPago.trim(),
        concepto: conceptoFinal,
        conceptoOpciones: opcionesFinales,
        facturaCreditoNro: nroFacturaFinal,
        facturaCreditoTotal: totalFacturaFinal,
        acumuladoPagadoFactura: acumuladoPagadoFinal,
        estadoCuenta: estadoCuentaFinal,
        modalidadPago: modalidadPagoEfectiva,
        vinculoTipo: vinculoActual?.tipo || null,
        vinculoId: vinculoActual?.id || null,
        vinculoLabel: vinculoActual?.label || null,
        incluirMembrete,
        membreteSnapshot: membreteWorkspace,
        estado: 'emitido' as const,
        estadoFacturacion: estadoFacturacionAsignado,
        soloReembolsoTasas,
        facturaId: facturaVinculadaSifen ? facturaVinculadaSifen.id : null,
        facturaNumero: facturaVinculadaSifen
          ? facturaVinculadaSifen.numeroDocumento || nroFacturaFinal
          : '',
        facturaCdc: facturaVinculadaSifen ? facturaVinculadaSifen.cdc || '' : '',
        anuladoAt: null,
        anuladoPor: null,
        motivoAnulacion: null,
        userId: targetWorkspaceId,
        ownedByWorkspace: targetWorkspaceId,
        workspaceId: targetWorkspaceId,
        creator_id: creatorId,
        creator_name: creatorName,
        creator_role: creatorRole,
        fechaCreacion: fechaCreacionIso,
        createdAt: serverTimestamp(),
      };

      const docRef = await addDoc(collection(db, 'recibos_olga'), payloadFirestore);

      // Si el recibo abona una Factura Electrónica SIFEN a Crédito, descontar su saldoPendiente y vincular recibo
      if (facturaVinculadaSifen && db) {
        const nuevoSaldoSifen = Math.max(
          0,
          roundMoney(Number(facturaVinculadaSifen.saldoPendiente || 0) - montoNumerico, moneda)
        );
        try {
          await updateDoc(
            doc(db, 'users', targetWorkspaceId, 'facturas_sifen', facturaVinculadaSifen.id),
            {
              saldoPendiente: nuevoSaldoSifen,
              recibosVinculados: arrayUnion(docRef.id),
            }
          );
          setFacturasSifen((prev) =>
            prev.map((f) =>
              f.id === facturaVinculadaSifen.id
                ? {
                    ...f,
                    saldoPendiente: nuevoSaldoSifen,
                    recibosVinculados: f.recibosVinculados.includes(docRef.id)
                      ? f.recibosVinculados
                      : [...f.recibosVinculados, docRef.id],
                  }
                : f
            )
          );
        } catch (sifenErr) {
          console.error('Recibo guardado pero error al descontar saldo en facturas_sifen:', sifenErr);
        }
      }

      const creado: ReciboOlga = {
        id: docRef.id,
        ...payloadFirestore,
      };

      setRecibos((prev) => [creado, ...prev]);
      setUltimoReciboEmitido(creado);
      setReciboSeleccionado(creado);
      setModalMembreteToggle(creado.incluirMembrete);
      setFormFeedback({
        tipo: 'ok',
        texto: facturaVinculadaSifen
          ? `Recibo ${numeroFormateado} emitido y descontado del saldo de la Factura SIFEN ${facturaVinculadaSifen.numeroDocumento || nroFacturaFinal}.`
          : `Recibo ${numeroFormateado} emitido y guardado correctamente.`,
      });

      setPagadorId(null);
      setPagadorDocumento('');
      setPagadorNombre('');
      setPagadorTelefono('');
      setPagadorEmail('');
      setPagadorDireccion('');
      setMontoRaw('');
      setMontoLetras('');
      setMontoLetrasManual(false);
      setSaldoRaw('');
      setReferenciaPago('');
      setConcepto('');
      setConceptoOpciones([]);
      setOrigenDeuda('contado');
      setModoFacturaCredito('nueva');
      setFacturaCreditoNro('');
      setFacturaCreditoTotalRaw('');
      setFacturaSifenSeleccionadaId('');
      setSoloReembolsoTasas(false);
      setModalidadPago('');
      setVinculoSeleccionado('');
      setRucFeedback(null);
      setPresupuestoBanner(null);
    } catch (err: any) {
      console.error('Error guardando recibo en recibos_olga:', err);
      setFormFeedback({
        tipo: 'error',
        texto: 'No se pudo guardar el recibo en Firestore. Verificá tu conexión e intentá nuevamente.',
      });
    } finally {
      setGuardandoRecibo(false);
    }
  };

  // ============================================================================
  // Eliminar Recibo de Firestore (recibos_olga)
  // ============================================================================
  const handleConfirmarEliminacion = async () => {
    if (!reciboParaEliminar || eliminando) return;
    setEliminando(true);
    try {
      const idEliminar = reciboParaEliminar.id;
      const numeroEliminado = reciboParaEliminar.numeroFormateado;
      await deleteDoc(doc(db, 'recibos_olga', idEliminar));

      setRecibos((prev) => prev.filter((r) => r.id !== idEliminar));
      if (reciboSeleccionado?.id === idEliminar) {
        setReciboSeleccionado(null);
      }
      if (ultimoReciboEmitido?.id === idEliminar) {
        setUltimoReciboEmitido(null);
      }
      setReciboParaEliminar(null);
      setFormFeedback({
        tipo: 'ok',
        texto: `Recibo ${numeroEliminado} eliminado del historial.`,
      });
    } catch (err) {
      console.error('Error eliminando recibo de recibos_olga:', err);
      setFormFeedback({ tipo: 'error', texto: 'No se pudo eliminar el recibo en este momento.' });
    } finally {
      setEliminando(false);
    }
  };

  const handleGuardarYCerrarModal = async () => {
    if (!reciboSeleccionado || guardandoModal) {
      setReciboSeleccionado(null);
      return;
    }

    if (modalMembreteToggle !== reciboSeleccionado.incluirMembrete) {
      setGuardandoModal(true);
      try {
        await updateDoc(doc(db, 'recibos_olga', reciboSeleccionado.id), {
          incluirMembrete: modalMembreteToggle,
          updatedAt: serverTimestamp(),
        });
        setRecibos((prev) =>
          prev.map((r) =>
            r.id === reciboSeleccionado.id ? { ...r, incluirMembrete: modalMembreteToggle } : r
          )
        );
        if (ultimoReciboEmitido?.id === reciboSeleccionado.id) {
          setUltimoReciboEmitido((prev) =>
            prev ? { ...prev, incluirMembrete: modalMembreteToggle } : null
          );
        }
      } catch (err) {
        console.error('Error actualizando membrete del recibo:', err);
      } finally {
        setGuardandoModal(false);
      }
    }

    setReciboSeleccionado(null);
  };

  // ============================================================================
  // PDF, Impresión y WhatsApp
  // ============================================================================
  const handleDescargarPdf = (recibo: ReciboOlga, membreteOverride?: boolean) => {
    const { fileBase64, fileName } = buildReciboPdf(recibo, perfilCopy.presetsTalonario, membreteOverride);
    downloadPdfFromBase64(fileBase64, fileName);
  };

  const handleImprimir = (
    recibo: ReciboOlga,
    membreteOverride?: boolean,
    sourceElementId?: string
  ) => {
    printReciboDocument(recibo, perfilCopy.presetsTalonario, membreteOverride, sourceElementId);
  };

  const handleAbrirWhatsApp = (recibo: ReciboOlga, membreteOverride?: boolean) => {
    const { fileBase64, fileName } = buildReciboPdf(recibo, perfilCopy.presetsTalonario, membreteOverride);
    const mon = recibo.moneda || 'PYG';
    const saldoTxt =
      recibo.saldoPendiente && recibo.saldoPendiente > 0
        ? `\n• Saldo pendiente: ${formatMontoConSimbolo(recibo.saldoPendiente, mon)}`
        : esFacturaCancelada(recibo)
          ? `\n• Estado de cuenta: CANCELADA (${formatMontoConSimbolo(0, mon)})`
          : '';
    const mensaje = [
      `Hola ${recibo.pagadorNombre},`,
      `Te enviamos tu *Recibo de Dinero Nº ${recibo.numeroFormateado}* emitido por *${recibo.membreteSnapshot?.nombre || membreteWorkspace.nombre}*.`,
      '',
      `• Fecha: ${formatFechaLargaPY(recibo.fecha)}`,
      `• Monto recibido: *${formatMontoConSimbolo(recibo.monto, mon)}*`,
      `• Medio de pago: ${recibo.medioPago}${recibo.referenciaPago ? ` (${recibo.referenciaPago})` : ''}`,
      `• Concepto: ${recibo.concepto}${saldoTxt}`,
      '',
      'Adjuntamos el comprobante en PDF. ¡Muchas gracias!',
    ].join('\n');

    setWaPayload({
      isOpen: true,
      phone: recibo.pagadorTelefono || '',
      message: mensaje,
      title: `Recibo ${recibo.numeroFormateado} — ${recibo.pagadorNombre}`,
      fileBase64,
      fileName,
    });
  };

  // ============================================================================
  // Conciliación: Facturar uno o varios recibos pendientes en SIFEN
  // ============================================================================
  const handleFacturarRecibosEnSifen = (recibosList: ReciboOlga[]) => {
    const elegibles = recibosList.filter(
      (r) => r.estado === 'emitido' && resolveEstadoFacturacion(r) === 'pendiente_facturar'
    );
    if (elegibles.length === 0) return;

    const base = elegibles[0];
    const prefillItems = elegibles.map((r, idx) => ({
      codigo: `REC-${String(r.numero || idx + 1).padStart(3, '0')}`,
      descripcion: r.concepto?.trim()
        ? `${r.concepto.trim()} (Recibo ${r.numeroFormateado})`
        : `Cobro según Recibo ${r.numeroFormateado}`,
      cantidad: 1,
      precioUnitario: Number(r.monto || 0),
      iva: 10 as const,
    }));

    setFacturaPrefill({
      key: `${Date.now()}-${elegibles.map((r) => r.id).join('_')}`,
      reciboIds: elegibles.map((r) => r.id),
      reciboNumeros: elegibles.map((r) => r.numeroFormateado),
      clienteDocumento: base.pagadorDocumento || '',
      clienteNombre: base.pagadorNombre || '',
      clienteDireccion: base.pagadorDireccion || '',
      clienteTelefono: base.pagadorTelefono || '',
      clienteEmail: base.pagadorEmail || '',
      moneda: base.moneda || 'PYG',
      items: prefillItems,
    });
    setSelectionWarning(null);
    setReciboSeleccionado(null);
    setActiveSubTab('factura_sifen');
    window.setTimeout(() => {
      formTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const selectedRecibosList = useMemo(() => {
    if (selectedReciboIds.length === 0) return [];
    const idSet = new Set(selectedReciboIds);
    return recibos.filter(
      (r) =>
        idSet.has(r.id) &&
        r.estado === 'emitido' &&
        resolveEstadoFacturacion(r) === 'pendiente_facturar'
    );
  }, [recibos, selectedReciboIds]);

  const selectedClientKey = useMemo(() => {
    if (selectedRecibosList.length === 0) return '';
    return normalizeClientIdentityKey(
      selectedRecibosList[0].pagadorDocumento,
      selectedRecibosList[0].pagadorNombre
    );
  }, [selectedRecibosList]);

  const handleToggleSelectRecibo = (recibo: ReciboOlga) => {
    if (recibo.estado !== 'emitido' || resolveEstadoFacturacion(recibo) !== 'pendiente_facturar') {
      return;
    }
    if (selectedReciboIds.includes(recibo.id)) {
      setSelectedReciboIds((prev) => prev.filter((id) => id !== recibo.id));
      setSelectionWarning(null);
      return;
    }

    if (selectedRecibosList.length > 0) {
      const targetKey = normalizeClientIdentityKey(recibo.pagadorDocumento, recibo.pagadorNombre);
      if (selectedClientKey && targetKey && targetKey !== selectedClientKey) {
        setSelectionWarning(
          `Solo podés agrupar recibos pendientes del mismo cliente (${selectedRecibosList[0].pagadorNombre}) en una misma factura SIFEN.`
        );
        return;
      }
      const baseMoneda = selectedRecibosList[0].moneda || 'PYG';
      if ((recibo.moneda || 'PYG') !== baseMoneda) {
        setSelectionWarning(
          `Los recibos agrupados deben estar en la misma moneda (${MONEDAS_CONFIG[baseMoneda].nombre}).`
        );
        return;
      }
    }

    setSelectionWarning(null);
    setSelectedReciboIds((prev) => [...prev, recibo.id]);
  };

  // ============================================================================
  // KPIs separados por moneda (sin mezclar Gs. con U$ ni R$)
  // ============================================================================
  const kpis = useMemo(() => {
    const mesActual = getTodayIso().slice(0, 7);
    const mesPorMoneda: Record<MonedaRecibo, number> = { PYG: 0, USD: 0, BRL: 0 };
    const totalPorMoneda: Record<MonedaRecibo, number> = { PYG: 0, USD: 0, BRL: 0 };
    const saldoPorMoneda: Record<MonedaRecibo, number> = { PYG: 0, USD: 0, BRL: 0 };
    let emitidosCount = 0;
    let recibosSinFacturaCount = 0;
    let creditosConSaldoCount = 0;

    for (const r of recibos) {
      if (r.estado === 'emitido') {
        const m: MonedaRecibo = r.moneda || 'PYG';
        emitidosCount++;
        if (resolveEstadoFacturacion(r) === 'pendiente_facturar') {
          recibosSinFacturaCount++;
        }
        totalPorMoneda[m] += Number(r.monto || 0);
        if (String(r.fecha || '').startsWith(mesActual)) {
          mesPorMoneda[m] += Number(r.monto || 0);
        }
        // Para recibos sin factura a crédito vinculada, sumar su saldo directo
        const tieneFacturaAgrupada = Boolean(
          r.facturaCreditoNro?.trim() && resumenFacturasPorNro.has(r.facturaCreditoNro.trim().toUpperCase())
        );
        if (!tieneFacturaAgrupada && r.saldoPendiente && r.saldoPendiente > 0) {
          saldoPorMoneda[m] += Number(r.saldoPendiente);
        }
      }
    }

    // Para facturas a crédito agrupadas, sumar una sola vez el saldo real vigente de cada factura
    const sifenByNro = new Map<string, FacturaSifenRecord>();
    for (const f of facturasSifen) {
      if (f.saldoPendiente > 0) {
        creditosConSaldoCount++;
      }
      if (f.numeroDocumento) {
        sifenByNro.set(f.numeroDocumento.trim().toUpperCase(), f);
      }
    }

    for (const fact of resumenFacturasPorNro.values()) {
      // Si ya existe en facturasSifen con saldo gestionado allí, evitamos duplicar
      if (sifenByNro.has(fact.key)) continue;
      if (fact.saldoRestante > 0) {
        saldoPorMoneda[fact.moneda] += fact.saldoRestante;
      }
    }

    for (const f of facturasSifen) {
      if (f.saldoPendiente > 0) {
        saldoPorMoneda[f.moneda] += Number(f.saldoPendiente || 0);
      }
    }

    return {
      mesPorMoneda,
      totalPorMoneda,
      saldoPorMoneda,
      emitidosCount,
      recibosSinFacturaCount,
      creditosConSaldoCount,
    };
  }, [recibos, resumenFacturasPorNro, facturasSifen]);

  const formatSubMonedas = (map: Record<MonedaRecibo, number>) => {
    const extras: string[] = [];
    if (map.USD > 0) extras.push(formatMontoConSimbolo(map.USD, 'USD'));
    if (map.BRL > 0) extras.push(formatMontoConSimbolo(map.BRL, 'BRL'));
    return extras.join(' · ');
  };

  const recibosFiltrados = useMemo(() => {
    const term = busquedaHistorial.trim().toLowerCase();
    return recibos.filter((r) => {
      if (filtroEstado !== 'todos' && r.estado !== filtroEstado) return false;
      if (filtroMedio !== 'todos' && r.medioPago !== filtroMedio) return false;
      if (filtroMoneda !== 'todas' && (r.moneda || 'PYG') !== filtroMoneda) return false;
      if (!term) return true;
      return (
        r.numeroFormateado.toLowerCase().includes(term) ||
        r.pagadorNombre.toLowerCase().includes(term) ||
        r.pagadorDocumento.toLowerCase().includes(term) ||
        r.concepto.toLowerCase().includes(term) ||
        (r.referenciaPago || '').toLowerCase().includes(term) ||
        (r.facturaCreditoNro || '').toLowerCase().includes(term) ||
        (r.facturaNumero || '').toLowerCase().includes(term) ||
        (r.vinculoLabel || '').toLowerCase().includes(term)
      );
    });
  }, [recibos, busquedaHistorial, filtroEstado, filtroMedio, filtroMoneda]);

  const facturasSifenFiltradas = useMemo(() => {
    const term = busquedaHistorial.trim().toLowerCase();
    return facturasSifen.filter((f) => {
      if (filtroMoneda !== 'todas' && f.moneda !== filtroMoneda) return false;
      if (filtroEstado === 'anulado') return false;
      if (!term) return true;
      const itemsText = f.items.map((it) => it.descripcion || '').join(' ').toLowerCase();
      return (
        f.numeroDocumento.toLowerCase().includes(term) ||
        f.cdc.toLowerCase().includes(term) ||
        f.cliente.razonSocial.toLowerCase().includes(term) ||
        (f.cliente.ruc || '').toLowerCase().includes(term) ||
        f.cliente.documentoNumero.toLowerCase().includes(term) ||
        f.condicionVenta.toLowerCase().includes(term) ||
        itemsText.includes(term)
      );
    });
  }, [facturasSifen, busquedaHistorial, filtroMoneda, filtroEstado]);

  const historialUnificado = useMemo(() => {
    const entries: Array<
      | { kind: 'factura'; sortKey: string; factura: FacturaSifenRecord }
      | { kind: 'recibo'; sortKey: string; recibo: ReciboOlga }
    > = [];

    if (
      filtroTipoHistorial === 'todos' ||
      filtroTipoHistorial === 'facturas' ||
      filtroTipoHistorial === 'creditos_saldo'
    ) {
      for (const factura of facturasSifenFiltradas) {
        if (filtroTipoHistorial === 'creditos_saldo' && Number(factura.saldoPendiente || 0) <= 0) {
          continue;
        }
        entries.push({
          kind: 'factura',
          sortKey: factura.fechaEmision || '',
          factura,
        });
      }
    }

    if (
      filtroTipoHistorial === 'todos' ||
      filtroTipoHistorial === 'recibos' ||
      filtroTipoHistorial === 'pendientes_facturar'
    ) {
      for (const recibo of recibosFiltrados) {
        if (
          filtroTipoHistorial === 'pendientes_facturar' &&
          (recibo.estado !== 'emitido' ||
            resolveEstadoFacturacion(recibo) !== 'pendiente_facturar')
        ) {
          continue;
        }
        entries.push({
          kind: 'recibo',
          sortKey: recibo.fechaCreacion || `${recibo.fecha}T00:00:00.000Z`,
          recibo,
        });
      }
    }

    entries.sort((a, b) => String(b.sortKey).localeCompare(String(a.sortKey)));
    return entries;
  }, [filtroTipoHistorial, facturasSifenFiltradas, recibosFiltrados]);

  const monedaMetaActiva = MONEDAS_CONFIG[moneda];

  return (
    <div className="space-y-6 text-slate-900 dark:text-slate-100">
      {/* Cabecera del Módulo */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-center shrink-0">
              <Receipt className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                Cobranzas y Recibos
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {perfilCopy.subtitulo}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => handleToggleMembrete(!incluirMembrete)}
            className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              incluirMembrete
                ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                : 'bg-white dark:bg-[#121824] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
            title="Activar u ocultar el membrete del estudio en vista previa, impresión y PDF"
          >
            {incluirMembrete ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>Membrete: {incluirMembrete ? 'Activo' : 'Oculto'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              historialSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121824] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Historial ({recibos.length + facturasSifen.length})</span>
          </button>
        </div>
      </div>

      {/* Franja compacta de KPIs en una sola grilla horizontal equilibrada */}
      {(() => {
        const mostrarKpiSinFactura =
          kpis.recibosSinFacturaCount > 0 || effectiveSifenEstado === 'prod';
        return (
          <div
            className={`grid grid-cols-2 ${
              mostrarKpiSinFactura ? 'lg:grid-cols-5' : 'lg:grid-cols-4'
            } gap-2.5`}
          >
            <div className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                Cobrado este mes
              </p>
              <p className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5 leading-tight">
                {formatMontoConSimbolo(kpis.mesPorMoneda.PYG, 'PYG')}
              </p>
              {formatSubMonedas(kpis.mesPorMoneda) && (
                <p className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {formatSubMonedas(kpis.mesPorMoneda)}
                </p>
              )}
            </div>

            <div className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                Total cobrado emitido
              </p>
              <p className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5 leading-tight">
                {formatMontoConSimbolo(kpis.totalPorMoneda.PYG, 'PYG')}
              </p>
              {formatSubMonedas(kpis.totalPorMoneda) && (
                <p className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {formatSubMonedas(kpis.totalPorMoneda)}
                </p>
              )}
            </div>

            <div className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                Recibos vigentes
              </p>
              <p className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5 leading-tight">
                {kpis.emitidosCount}
              </p>
            </div>

            <div className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                Saldos pendientes
              </p>
              <p className="text-base sm:text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-0.5 leading-tight">
                {formatMontoConSimbolo(kpis.saldoPorMoneda.PYG, 'PYG')}
              </p>
              {formatSubMonedas(kpis.saldoPorMoneda) && (
                <p className="text-[10px] font-mono tabular-nums text-amber-700/80 dark:text-amber-400/80 mt-0.5 truncate">
                  {formatSubMonedas(kpis.saldoPorMoneda)}
                </p>
              )}
            </div>

            {mostrarKpiSinFactura && (
              <button
                type="button"
                onClick={() => {
                  setFiltroTipoHistorial('pendientes_facturar');
                  setFiltroEstado('emitido');
                  historialSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className={`col-span-2 lg:col-span-1 text-left rounded-xl px-3.5 py-2.5 border transition-colors cursor-pointer ${
                  kpis.recibosSinFacturaCount > 0
                    ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/45 hover:bg-amber-100/70 dark:hover:bg-amber-500/20'
                    : 'bg-white dark:bg-[#121824] border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
                title="Ver recibos pendientes de facturar en SIFEN"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <p
                    className={`text-[11px] font-semibold truncate ${
                      kpis.recibosSinFacturaCount > 0
                        ? 'text-amber-900 dark:text-amber-200'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Recibos sin factura
                  </p>
                  {kpis.recibosSinFacturaCount > 0 && (
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  )}
                </div>
                <div className="flex items-baseline justify-between gap-2 mt-0.5">
                  <p
                    className={`text-base sm:text-lg font-bold font-mono tabular-nums leading-tight ${
                      kpis.recibosSinFacturaCount > 0
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {kpis.recibosSinFacturaCount}
                  </p>
                  <span
                    className={`text-[10px] truncate ${
                      kpis.recibosSinFacturaCount > 0
                        ? 'text-amber-800/90 dark:text-amber-300/90 font-medium'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {kpis.recibosSinFacturaCount > 0 ? 'Ver pendientes' : 'Conciliados'}
                  </span>
                </div>
              </button>
            )}
          </div>
        );
      })()}

      {/* Banner de recibo recién emitido */}
      {ultimoReciboEmitido && formFeedback?.tipo === 'ok' && (
        <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                {formFeedback.texto}
              </p>
              <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5 truncate">
                {ultimoReciboEmitido.pagadorNombre} ·{' '}
                {formatMontoConSimbolo(ultimoReciboEmitido.monto, ultimoReciboEmitido.moneda || 'PYG')} ·{' '}
                {ultimoReciboEmitido.medioPago}
                {resolveEstadoFacturacion(ultimoReciboEmitido) === 'pendiente_facturar'
                  ? ' · Pendiente de facturar en SIFEN'
                  : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {ultimoReciboEmitido.estado === 'emitido' &&
              resolveEstadoFacturacion(ultimoReciboEmitido) === 'pendiente_facturar' && (
                <button
                  type="button"
                  onClick={() => handleFacturarRecibosEnSifen([ultimoReciboEmitido])}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Emitir Factura SIFEN ahora</span>
                </button>
              )}
            <button
              type="button"
              onClick={() => handleImprimir(ultimoReciboEmitido)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-500/40 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-emerald-100/50 transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir</span>
            </button>
            <button
              type="button"
              onClick={() => handleDescargarPdf(ultimoReciboEmitido)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-500/40 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-emerald-100/50 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Descargar PDF</span>
            </button>
            {whatsappActivo && (
              <button
                type="button"
                onClick={() => handleAbrirWhatsApp(ultimoReciboEmitido)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setUltimoReciboEmitido(null)}
              className="p-1.5 rounded-lg text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 cursor-pointer"
              aria-label="Cerrar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Selector de Pestañas Principal: Recibo de Dinero (protagonista) / Factura Electrónica (SIFEN) */}
      <div
        ref={formTopRef}
        className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 dark:border-slate-800 pb-3"
      >
        <div
          role="tablist"
          aria-label="Tipo de comprobante a emitir"
          className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'recibo'}
            onClick={() => setActiveSubTab('recibo')}
            className={`inline-flex items-center gap-2 px-4 sm:px-5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
              activeSubTab === 'recibo'
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>Recibo de Dinero</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'factura_sifen'}
            onClick={() => setActiveSubTab('factura_sifen')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              activeSubTab === 'factura_sifen'
                ? 'bg-slate-900 text-white dark:bg-emerald-600 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Factura Electrónica (SIFEN)</span>
            {effectiveSifenEstado !== 'prod' && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold tracking-wide ${
                  activeSubTab === 'factura_sifen'
                    ? 'bg-white/15 text-white border border-white/25'
                    : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-300/60 dark:border-slate-700'
                }`}
              >
                Activar
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Aviso discreto cuando los datos fueron precargados desde Presupuestos */}
      {presupuestoBanner &&
        !(
          activeSubTab === 'factura_sifen' &&
          effectiveSifenEstado !== 'prod' &&
          !(isSuperAdmin && effectiveSifenEstado === 'test')
        ) && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-slate-100/90 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="font-semibold text-slate-900 dark:text-white">
              Datos precargados desde Presupuesto
            </span>
            {presupuestoBanner.referencia && (
              <span className="text-slate-500 dark:text-slate-400 truncate">
                · {presupuestoBanner.referencia}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => handleDescartarPresupuestoPrefill()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            <span>Descartar</span>
          </button>
        </div>
      )}

      {/* Pestaña 2: Factura Electrónica (SIFEN) */}
      {activeSubTab === 'factura_sifen' && (
        <FacturaElectronicaSifenPanel
          emisorRuc={emisorRucSifen}
          emisorNombre={membreteWorkspace.nombre}
          emisorDireccion={membreteWorkspace.direccion}
          emisorTelefono={membreteWorkspace.telefono}
          emisorEmail={membreteWorkspace.email}
          emisorActividadEconomica={String(
            workspaceData?.actividadEconomica ||
              effectiveProfile?.actividadEconomica ||
              ''
          ).trim()}
          targetWorkspaceId={targetWorkspaceId}
          creatorId={effectiveUser?.uid || auth?.currentUser?.uid || ''}
          creatorName={
            String(
              effectiveProfile?.nombre ||
                effectiveUser?.displayName ||
                effectiveUser?.email ||
                'Usuario'
            ).trim()
          }
          etiquetaPagador={perfilCopy.etiquetaPagador}
          placeholderPagador={perfilCopy.placeholderPagador}
          personasDisponibles={personasDisponibles}
          prefillFromRecibos={facturaPrefill}
          resetNonce={sifenResetNonce}
          sifenEstado={effectiveSifenEstado}
          isSuperAdmin={isSuperAdmin}
          onClearPrefill={() => {
            setFacturaPrefill(null);
            setPresupuestoBanner(null);
          }}
          onFacturaEmitida={(nuevaFactura, linkedIds) => {
            setFacturasSifen((prev) => [nuevaFactura, ...prev]);
            if (linkedIds.length > 0) {
              const linkedSet = new Set(linkedIds);
              setRecibos((prev) =>
                prev.map((rec) =>
                  linkedSet.has(rec.id)
                    ? {
                        ...rec,
                        estadoFacturacion: 'facturado',
                        facturaId: nuevaFactura.id,
                        facturaNumero: nuevaFactura.numeroDocumento || '',
                        facturaCdc: nuevaFactura.cdc || '',
                      }
                    : rec
                )
              );
              setSelectedReciboIds((prev) => prev.filter((id) => !linkedSet.has(id)));
              setUltimoReciboEmitido((prev) =>
                prev && linkedSet.has(prev.id)
                  ? {
                      ...prev,
                      estadoFacturacion: 'facturado',
                      facturaId: nuevaFactura.id,
                      facturaNumero: nuevaFactura.numeroDocumento || '',
                      facturaCdc: nuevaFactura.cdc || '',
                    }
                  : prev
              );
            }
            setFacturaPrefill(null);
            setPresupuestoBanner(null);
          }}
        />
      )}

      {/* Pestaña 2: Zona Principal de Recibo de Dinero (100% intacta: Formulario Ágil + Vista Previa Talonario en Vivo) */}
      {activeSubTab === 'recibo' && (
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Columna Izquierda: Formulario */}
        <form
          onSubmit={handleEmitirRecibo}
          className="xl:col-span-6 bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5"
        >
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Emitir nuevo recibo
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                Correlativo automático: {proximoNumeroFormateado}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleLimpiarFormulario()}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Limpiar</span>
            </button>
          </div>

          {/* 1. Datos del Pagador: Directorio + Consulta RUC */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                1. {perfilCopy.etiquetaPagador}
              </label>

              <div className="relative w-full sm:w-64">
                <div className="relative">
                  <UserSearch className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={busquedaDirectorio}
                    onFocus={() => setMostrarDropdownDirectorio(true)}
                    onBlur={() => setTimeout(() => setMostrarDropdownDirectorio(false), 180)}
                    onChange={(e) => {
                      setBusquedaDirectorio(e.target.value);
                      setMostrarDropdownDirectorio(true);
                    }}
                    placeholder={`Buscar en directorio (${personasDisponibles.length})...`}
                    className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                  />
                </div>
                {mostrarDropdownDirectorio && personasFiltradas.length > 0 && (
                  <div className="absolute right-0 mt-1 w-full sm:w-80 bg-white dark:bg-[#161E2E] border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg z-30 max-h-60 overflow-y-auto py-1">
                    {personasFiltradas.map((p) => {
                      const fullName =
                        `${p.nombre || ''} ${p.apellido || ''}`.trim() || p.nombre_o_razon_social || 'Sin nombre';
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSeleccionarPersona(p);
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {fullName}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                              {formatDocClean(p.nro_documento || p.documento_numero || 'Sin doc.')}
                              {p.telefono ? ` · ${p.telefono}` : ''}
                            </p>
                          </div>
                          <Plus className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-7">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  RUC o Cédula de Identidad
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={pagadorDocumento}
                    onChange={(e) => setPagadorDocumento(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleConsultarRUC();
                      }
                    }}
                    placeholder="Ej: 80012345-6 o 2173790"
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                  />
                  <button
                    type="button"
                    disabled={consultandoRuc}
                    onClick={() => void handleConsultarRUC()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    {consultandoRuc ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    <span>Consultar RUC</span>
                  </button>
                </div>
              </div>

              <div className="sm:col-span-5">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Fecha de cobro
                </label>
                <input
                  type="date"
                  value={fecha}
                  onChange={(e) => setFecha(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>
            </div>

            {rucFeedback && (
              <p
                className={`text-xs flex items-center gap-1.5 ${
                  rucFeedback.tipo === 'ok'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : rucFeedback.tipo === 'error'
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {rucFeedback.tipo === 'ok' ? (
                  <Check className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{rucFeedback.texto}</span>
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-7">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Nombre o Razón Social *
                </label>
                <input
                  type="text"
                  value={pagadorNombre}
                  onChange={(e) => setPagadorNombre(e.target.value)}
                  placeholder={perfilCopy.placeholderPagador}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Teléfono / WhatsApp (opcional)
                </label>
                <input
                  type="tel"
                  value={pagadorTelefono}
                  onChange={(e) => setPagadorTelefono(e.target.value)}
                  placeholder="0981 123 456"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>
            </div>
          </div>

          <hr className="border-slate-100 dark:border-slate-800" />

          {/* 2. Selector de 3 Monedas + Importe + Letras + Medio de Pago */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                2. Moneda, Monto y Medio de Pago
              </label>

              {/* Selector claro de 3 monedas */}
              <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                {MONEDAS_ORDEN.map((code) => {
                  const meta = MONEDAS_CONFIG[code];
                  const activa = moneda === code;
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() => handleCambiarMoneda(code)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        activa
                          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {meta.simbolo} {code === 'PYG' ? 'Guaraníes' : code === 'USD' ? 'USD' : 'BRL'}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bloque opcional: Origen de deuda (Contado vs Factura a Crédito con prorrateo automático) */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F17]/80 p-3.5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Origen de deuda / Cuenta por cobrar (opcional)
                  </span>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Controlá pagos parciales y saldo automático sobre una Factura a Crédito.
                  </p>
                </div>
                <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleSeleccionarOrigenDeuda('contado')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      origenDeuda === 'contado'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Pago al contado
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSeleccionarOrigenDeuda('factura_credito')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      origenDeuda === 'factura_credito'
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Factura a Crédito
                  </button>
                </div>
              </div>

              {origenDeuda === 'factura_credito' && (
                <div className="space-y-3 pt-2 border-t border-slate-200/80 dark:border-slate-800">
                  {/* Selector directo de Facturas Electrónicas SIFEN a Crédito con saldo pendiente */}
                  {facturasSifenConSaldo.length > 0 && (
                    <div className="rounded-lg border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-500/10 p-3 space-y-2">
                      <label className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-900 dark:text-emerald-200">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>
                          Vincular a Factura Electrónica SIFEN a Crédito ({facturasSifenConSaldo.length} con saldo)
                        </span>
                      </label>
                      <select
                        value={facturaSifenSeleccionadaId}
                        onChange={(e) => handleSeleccionarFacturaSifenCredito(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-500/40 bg-white dark:bg-[#121824] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25"
                      >
                        <option value="">
                          {clienteActivoKey && facturasSifenClienteConSaldo.length > 0
                            ? `Elegí una factura SIFEN de ${pagadorNombre || 'este cliente'}...`
                            : 'Seleccionar Factura SIFEN a crédito (descuenta saldo automáticamente)...'}
                        </option>
                        {clienteActivoKey && facturasSifenClienteConSaldo.length > 0 ? (
                          <>
                            <optgroup label="Del cliente seleccionado">
                              {facturasSifenClienteConSaldo.map((f) => (
                                <option key={f.id} value={f.id}>
                                  SIFEN Nº {f.numeroDocumento || (f.cdc ? `CDC …${f.cdc.slice(-8)}` : f.id)} ·{' '}
                                  {f.cliente.razonSocial} · Total: {formatGs(f.totalGeneral, f.moneda)} · Saldo:{' '}
                                  {formatGs(f.saldoPendiente, f.moneda)}
                                </option>
                              ))}
                            </optgroup>
                            {facturasSifenOtrasConSaldo.length > 0 && (
                              <optgroup label="Otras facturas SIFEN con saldo pendiente">
                                {facturasSifenOtrasConSaldo.map((f) => (
                                  <option key={f.id} value={f.id}>
                                    SIFEN Nº {f.numeroDocumento || (f.cdc ? `CDC …${f.cdc.slice(-8)}` : f.id)} ·{' '}
                                    {f.cliente.razonSocial} · Saldo: {formatGs(f.saldoPendiente, f.moneda)}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                          </>
                        ) : (
                          facturasSifenConSaldo.map((f) => (
                            <option key={f.id} value={f.id}>
                              SIFEN Nº {f.numeroDocumento || (f.cdc ? `CDC …${f.cdc.slice(-8)}` : f.id)} ·{' '}
                              {f.cliente.razonSocial} · Total: {formatGs(f.totalGeneral, f.moneda)} · Saldo:{' '}
                              {formatGs(f.saldoPendiente, f.moneda)}
                            </option>
                          ))
                        )}
                      </select>
                      {facturaSifenSeleccionada && (
                        <p className="text-[11px] text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Al guardar este recibo se descontará automáticamente el monto del saldo pendiente de esta factura SIFEN y quedará marcado como <strong>Abono crédito</strong>.
                          </span>
                        </p>
                      )}
                    </div>
                  )}

                  {!facturaSifenSeleccionadaId && facturasCreditoAbiertas.length > 0 && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setModoFacturaCredito('existente')}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                          modoFacturaCredito === 'existente'
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                            : 'bg-white dark:bg-[#121824] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        Factura abierta ({facturasCreditoAbiertas.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setModoFacturaCredito('nueva');
                          setFacturaCreditoNro('');
                          setFacturaCreditoTotalRaw('');
                        }}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                          modoFacturaCredito === 'nueva'
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                            : 'bg-white dark:bg-[#121824] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        + Nueva factura a crédito
                      </button>
                    </div>
                  )}

                  {!facturaSifenSeleccionadaId &&
                  modoFacturaCredito === 'existente' &&
                  facturasCreditoAbiertas.length > 0 ? (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                        Seleccionar Factura a Crédito con saldo pendiente
                      </label>
                      <select
                        value={facturaCreditoNro ? facturaCreditoNro.trim().toUpperCase() : ''}
                        onChange={(e) => handleSeleccionarFacturaAbierta(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121824] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                      >
                        <option value="">Elegí una factura abierta...</option>
                        {facturasCreditoAbiertas.map((fact) => (
                          <option key={fact.key} value={fact.key}>
                            Factura Nº {fact.facturaCreditoNro} · {fact.pagadorNombre || 'Sin pagador'} · Total:{' '}
                            {formatMontoConSimbolo(fact.totalFactura, fact.moneda)} · Saldo:{' '}
                            {formatMontoConSimbolo(fact.saldoRestante, fact.moneda)}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : !facturaSifenSeleccionadaId ? (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-6">
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Nº de Factura a Crédito *
                        </label>
                        <input
                          type="text"
                          value={facturaCreditoNro}
                          onChange={(e) => {
                            const val = e.target.value;
                            setFacturaCreditoNro(val);
                            const match = resumenFacturasPorNro.get(val.trim().toUpperCase());
                            if (match && match.totalFactura > 0 && !facturaCreditoTotalRaw.trim()) {
                              setFacturaCreditoTotalRaw(formatMonto(match.totalFactura, moneda));
                            }
                          }}
                          placeholder="Ej: 001-001-123456789"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121824] text-xs font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                        />
                      </div>
                      <div className="sm:col-span-6">
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Monto Total de la Factura ({monedaMetaActiva.simbolo}) *
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400 font-mono">
                            {monedaMetaActiva.simbolo}
                          </span>
                          <input
                            type="text"
                            inputMode={moneda === 'PYG' ? 'numeric' : 'decimal'}
                            value={facturaCreditoTotalRaw}
                            onChange={(e) => handleFacturaTotalChange(e.target.value)}
                            onBlur={handleFacturaTotalBlur}
                            placeholder={monedaMetaActiva.placeholder}
                            className="w-full pl-11 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121824] text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                          />
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {/* Resumen en vivo del prorrateo y estado de cuenta */}
                  {calculoFacturaCredito && calculoFacturaCredito.totalFactura > 0 && (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#121824] p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          Prorrateo automático · Factura Nº {calculoFacturaCredito.nroClean || '—'}
                        </span>
                        {calculoFacturaCredito.saldoAntesDeEstePago > 0 && (
                          <button
                            type="button"
                            onClick={handleCobrarSaldoRestante}
                            className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 underline hover:text-slate-950 dark:hover:text-white cursor-pointer"
                          >
                            Cobrar saldo restante ({formatMontoConSimbolo(calculoFacturaCredito.saldoAntesDeEstePago, moneda)})
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                        <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 border border-slate-100 dark:border-slate-800">
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">Total factura</p>
                          <p className="font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                            {formatMontoConSimbolo(calculoFacturaCredito.totalFactura, moneda)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 border border-slate-100 dark:border-slate-800">
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            Pagado antes{calculoFacturaCredito.cantidadPagosPrevios > 0 ? ` (${calculoFacturaCredito.cantidadPagosPrevios})` : ''}
                          </p>
                          <p className="font-mono font-bold tabular-nums text-slate-700 dark:text-slate-200 mt-0.5">
                            {formatMontoConSimbolo(calculoFacturaCredito.pagadoAnteriormente, moneda)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 border border-slate-100 dark:border-slate-800">
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">Pago actual</p>
                          <p className="font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                            {formatMontoConSimbolo(calculoFacturaCredito.pagoActual, moneda)}
                          </p>
                        </div>
                        <div
                          className={`rounded-lg px-2.5 py-2 border ${
                            calculoFacturaCredito.nuevoSaldo <= 0 && calculoFacturaCredito.pagoActual > 0
                              ? 'bg-emerald-50/80 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30'
                              : 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30'
                          }`}
                        >
                          <p className="text-[10px] text-slate-600 dark:text-slate-300">Nuevo saldo</p>
                          <p
                            className={`font-mono font-bold tabular-nums mt-0.5 ${
                              calculoFacturaCredito.nuevoSaldo <= 0 && calculoFacturaCredito.pagoActual > 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {calculoFacturaCredito.nuevoSaldo <= 0 && calculoFacturaCredito.pagoActual > 0
                              ? 'CANCELADA'
                              : formatMontoConSimbolo(calculoFacturaCredito.nuevoSaldo, moneda)}
                          </p>
                        </div>
                      </div>

                      {calculoFacturaCredito.excedeSaldo && (
                        <div className="p-2.5 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-300">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>
                            El pago ingresado ({formatMontoConSimbolo(calculoFacturaCredito.pagoActual, moneda)}) supera
                            el saldo restante de la factura (
                            {formatMontoConSimbolo(calculoFacturaCredito.saldoAntesDeEstePago, moneda)}) por{' '}
                            <strong>{formatMontoConSimbolo(calculoFacturaCredito.excedente, moneda)}</strong>.
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-7">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Monto recibido ({monedaMetaActiva.nombre}) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500 font-mono">
                    {monedaMetaActiva.simbolo}
                  </span>
                  <input
                    type="text"
                    inputMode={moneda === 'PYG' ? 'numeric' : 'decimal'}
                    value={montoRaw}
                    onChange={(e) => handleMontoChange(e.target.value)}
                    onBlur={handleMontoBlur}
                    placeholder={monedaMetaActiva.placeholder}
                    required
                    className="w-full pl-11 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                  />
                </div>
              </div>

              <div className="sm:col-span-5">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  {origenDeuda === 'factura_credito' && calculoFacturaCredito && calculoFacturaCredito.totalFactura > 0
                    ? 'Saldo pendiente (automático)'
                    : 'Saldo pendiente (opcional)'}
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400 font-mono">
                    {monedaMetaActiva.simbolo}
                  </span>
                  {origenDeuda === 'factura_credito' &&
                  calculoFacturaCredito &&
                  calculoFacturaCredito.totalFactura > 0 ? (
                    <input
                      type="text"
                      readOnly
                      value={formatMonto(calculoFacturaCredito.nuevoSaldo, moneda)}
                      className="w-full pl-11 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/70 text-sm font-bold font-mono tabular-nums text-slate-800 dark:text-slate-100 focus:outline-none cursor-default"
                    />
                  ) : (
                    <input
                      type="text"
                      inputMode={moneda === 'PYG' ? 'numeric' : 'decimal'}
                      value={saldoRaw}
                      onChange={(e) => handleSaldoChange(e.target.value)}
                      onBlur={handleSaldoBlur}
                      placeholder={moneda === 'PYG' ? '0' : '0,00'}
                      className="w-full pl-11 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm font-mono tabular-nums text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                    />
                  )}
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Monto en letras ({monedaMetaActiva.nombre} — editable)
                </label>
                {montoLetrasManual && montoNumerico > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMontoLetrasManual(false);
                      setMontoLetras(numeroAMonedaLetras(montoNumerico, moneda));
                    }}
                    className="text-[11px] font-medium text-slate-600 dark:text-slate-300 underline hover:text-slate-900 cursor-pointer"
                  >
                    Recalcular automáticamente
                  </button>
                )}
              </div>
              <input
                type="text"
                value={montoLetras}
                onChange={(e) => {
                  setMontoLetrasManual(true);
                  setMontoLetras(e.target.value);
                }}
                placeholder={
                  moneda === 'USD'
                    ? 'DÓLARES ESTADOUNIDENSES...'
                    : moneda === 'BRL'
                      ? 'REALES...'
                      : 'GUARANÍES...'
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>

            <div>
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Medio de pago
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {MEDIOS_PAGO.map((mp) => {
                  const Icon = mp.icon;
                  const active = medioPago === mp.id;
                  return (
                    <button
                      key={mp.id}
                      type="button"
                      onClick={() => setMedioPago(mp.id)}
                      className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                          : 'bg-white dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{mp.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {medioPago !== 'Efectivo' && (
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Referencia de {medioPago.toLowerCase()} (Banco / Nº comprobante o cheque)
                </label>
                <input
                  type="text"
                  value={referenciaPago}
                  onChange={(e) => setReferenciaPago(e.target.value)}
                  placeholder={
                    medioPago === 'Cheque'
                      ? 'Ej: Banco Itaú · Cheque Nº 0045123'
                      : 'Ej: Banco Continental · Op. Nº 981244'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>
            )}
          </div>

          <hr className="border-slate-100 dark:border-slate-800" />

          {/* 3. En concepto de: Opciones marcables del talonario + Chips + Texto libre */}
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              3. En concepto de (casillas del comprobante y detalle)
            </label>

            {/* Opciones marcables tipo talonario */}
            <div className="flex flex-wrap items-center gap-2">
              {[...perfilCopy.presetsTalonario, 'Factura a Crédito', 'Otros'].map((op) => {
                const checked = conceptoOpciones.includes(op);
                return (
                  <button
                    key={op}
                    type="button"
                    onClick={() => handleToggleOpcionConcepto(op)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      checked
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                        : 'bg-white dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="font-mono text-[10px] font-bold">{checked ? '[✓]' : '[ ]'}</span>
                    <span>{op === 'Factura a Crédito' ? 'Factura a Crédito Nº/S' : op}</span>
                  </button>
                );
              })}

              {/* Pago Parcial / Pago Total */}
              <button
                type="button"
                onClick={() => setModalidadPago((prev) => (prev === 'parcial' ? '' : 'parcial'))}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  modalidadPagoEfectiva === 'parcial'
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                    : 'bg-white dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span className="font-mono text-[10px] font-bold">
                  {modalidadPagoEfectiva === 'parcial' ? '[✓]' : '[ ]'}
                </span>
                <span>Pago Parcial</span>
              </button>

              <button
                type="button"
                onClick={() => setModalidadPago((prev) => (prev === 'total' ? '' : 'total'))}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  modalidadPagoEfectiva === 'total'
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                    : 'bg-white dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span className="font-mono text-[10px] font-bold">
                  {modalidadPagoEfectiva === 'total' ? '[✓]' : '[ ]'}
                </span>
                <span>Pago Total</span>
              </button>
            </div>

            {conceptoOpciones.includes('Factura a Crédito') && origenDeuda !== 'factura_credito' && (
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Número(s) de Factura a Crédito
                </label>
                <input
                  type="text"
                  value={facturaCreditoNro}
                  onChange={(e) => setFacturaCreditoNro(e.target.value)}
                  placeholder="Ej: 001-001-0001452"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>
            )}

            {/* Chips rápidos de texto */}
            <div className="flex flex-wrap gap-1.5">
              {perfilCopy.chipsConcepto.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => handleAplicarChipConcepto(chip)}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                >
                  + {chip}
                </button>
              ))}
            </div>

            <textarea
              rows={2}
              value={concepto}
              onChange={(e) => setConcepto(e.target.value)}
              placeholder="Detalle adicional que aparecerá en las líneas de concepto del recibo..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 resize-y"
            />

            {opcionesVinculo.length > 0 && (
              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Vincular a expediente o contrato (opcional)</span>
                </label>
                <select
                  value={vinculoSeleccionado}
                  onChange={(e) => setVinculoSeleccionado(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                >
                  <option value="">Sin vínculo específico</option>
                  {opcionesVinculo.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Casilla de conciliación fiscal: Reembolso de tasas / gastos de terceros */}
            <label
              className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs transition-colors ${
                origenDeuda === 'factura_credito'
                  ? 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 opacity-60 cursor-not-allowed'
                  : soloReembolsoTasas
                    ? 'border-slate-400 dark:border-slate-600 bg-slate-100/80 dark:bg-slate-800/70 cursor-pointer'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0B0F17]/70 hover:bg-slate-100/60 dark:hover:bg-slate-800/40 cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={soloReembolsoTasas}
                disabled={origenDeuda === 'factura_credito'}
                onChange={(e) => setSoloReembolsoTasas(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-slate-900 focus:ring-slate-900/20 cursor-pointer disabled:cursor-not-allowed"
              />
              <div className="min-w-0">
                <span className="font-semibold text-slate-800 dark:text-slate-200 block">
                  Solo reembolso de tasas / gastos de terceros (no requiere factura)
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                  {origenDeuda === 'factura_credito'
                    ? 'Este cobro está vinculado a una Factura a Crédito (se registrará como Abono crédito).'
                    : soloReembolsoTasas
                      ? 'Se registrará como Reembolso de tasas y no sumará a la alerta de recibos sin factura.'
                      : 'Si lo dejás desmarcado, el recibo quedará marcado como Pendiente de facturar en SIFEN.'}
                </span>
              </div>
            </label>
          </div>

          {formFeedback?.tipo === 'error' && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 flex items-center gap-2 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formFeedback.texto}</span>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="submit"
              disabled={guardandoRecibo}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {guardandoRecibo ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Guardando recibo...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Emitir y Guardar Recibo</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Columna Derecha: Vista Previa en Vivo (Formato Talonario Paraguayo) */}
        <div className="xl:col-span-6 bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Vista previa — Formato Talonario
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {incluirMembrete
                  ? 'Con membrete institucional · '
                  : 'Sin membrete (espacio libre para preimpreso) · '}
                Moneda activa: {monedaMetaActiva.nombre}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleToggleMembrete(!incluirMembrete)}
              className="text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white underline cursor-pointer whitespace-nowrap"
            >
              {incluirMembrete ? 'Ocultar membrete' : 'Mostrar membrete'}
            </button>
          </div>

          <ReciboTalonarioView
            recibo={previewRecibo}
            incluirMembrete={incluirMembrete}
            presetsPerfil={perfilCopy.presetsTalonario}
            compact
          />
        </div>
      </div>
      )}

      {/* Historial Filtrable y Buscable de Facturas SIFEN y Recibos */}
      <div
        ref={historialSectionRef}
        className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
      >
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Historial de facturación y cobranzas
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Mostrando {historialUnificado.length} de {recibos.length + facturasSifen.length} comprobantes ({facturasSifen.length} facturas SIFEN · {recibos.length} recibos).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Filtro de tipo: Todos | Facturas SIFEN | Recibos | Pendientes de facturar | Créditos con saldo */}
            <div className="inline-flex flex-wrap items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 gap-0.5">
              {(
                [
                  { id: 'todos', label: 'Todos', badge: 0 },
                  { id: 'facturas', label: 'Facturas SIFEN', badge: 0 },
                  { id: 'recibos', label: 'Recibos', badge: 0 },
                  {
                    id: 'pendientes_facturar',
                    label: 'Pendientes de facturar',
                    badge: kpis.recibosSinFacturaCount,
                  },
                  {
                    id: 'creditos_saldo',
                    label: 'Créditos con saldo',
                    badge: kpis.creditosConSaldoCount,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFiltroTipoHistorial(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    filtroTipoHistorial === tab.id
                      ? tab.id === 'pendientes_facturar'
                        ? 'bg-amber-500 text-slate-950 shadow-xs'
                        : 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.badge > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold ${
                        filtroTipoHistorial === tab.id
                          ? 'bg-black/15 text-current'
                          : 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>

            <div className="relative flex-1 sm:flex-initial sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={busquedaHistorial}
                onChange={(e) => setBusquedaHistorial(e.target.value)}
                placeholder="Buscar Nº, CDC, cliente, RUC..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>

            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              {(['todos', 'emitido', 'anulado'] as const).map((est) => (
                <button
                  key={est}
                  type="button"
                  onClick={() => setFiltroEstado(est)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    filtroEstado === est
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {est === 'todos' ? 'Todos' : est === 'emitido' ? 'Emitidos' : 'Anulados'}
                </button>
              ))}
            </div>

            <select
              value={filtroMoneda}
              onChange={(e) => setFiltroMoneda(e.target.value as any)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs text-slate-700 dark:text-slate-300"
              aria-label="Filtrar por moneda"
            >
              <option value="todas">Todas las monedas</option>
              <option value="PYG">Guaraníes (Gs.)</option>
              <option value="USD">Dólares (U$)</option>
              <option value="BRL">Reales (R$)</option>
            </select>

            <select
              value={filtroMedio}
              onChange={(e) => setFiltroMedio(e.target.value as any)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs text-slate-700 dark:text-slate-300"
              aria-label="Filtrar por medio de pago"
            >
              <option value="todos">Todos los medios</option>
              {MEDIOS_PAGO.map((mp) => (
                <option key={mp.id} value={mp.id}>
                  {mp.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                if (targetWorkspaceId) {
                  void cargarRecibos(targetWorkspaceId);
                  void cargarFacturasSifen(targetWorkspaceId);
                }
              }}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              title="Actualizar listado"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingRecibos || loadingFacturasSifen ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Barra contextual para agrupar y facturar múltiples recibos seleccionados */}
        {(selectedRecibosList.length > 0 || selectionWarning) && (
          <div className="px-5 py-3 border-b border-amber-200 dark:border-amber-500/30 bg-amber-50/90 dark:bg-amber-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
            <div className="min-w-0 space-y-0.5">
              {selectedRecibosList.length > 0 && (
                <p className="font-semibold text-amber-950 dark:text-amber-200">
                  {selectedRecibosList.length}{' '}
                  {selectedRecibosList.length === 1 ? 'recibo seleccionado' : 'recibos seleccionados'} de{' '}
                  <strong>{selectedRecibosList[0].pagadorNombre}</strong> · Total:{' '}
                  <span className="font-mono">
                    {formatMontoConSimbolo(
                      selectedRecibosList.reduce((acc, rec) => acc + Number(rec.monto || 0), 0),
                      selectedRecibosList[0].moneda || 'PYG'
                    )}
                  </span>
                </p>
              )}
              {selectionWarning && (
                <p className="text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{selectionWarning}</span>
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {selectedRecibosList.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleFacturarRecibosEnSifen(selectedRecibosList)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Facturar seleccionados ({selectedRecibosList.length})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedReciboIds([]);
                  setSelectionWarning(null);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 text-xs font-semibold cursor-pointer"
              >
                Limpiar selección
              </button>
            </div>
          </div>
        )}

        {recibosError ? (
          <div className="p-8 text-center space-y-2">
            <AlertCircle className="w-6 h-6 text-red-500 mx-auto" />
            <p className="text-sm text-slate-700 dark:text-slate-300">{recibosError}</p>
            <button
              type="button"
              onClick={() => {
                if (targetWorkspaceId) {
                  void cargarRecibos(targetWorkspaceId);
                  void cargarFacturasSifen(targetWorkspaceId);
                }
              }}
              className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
            >
              Reintentar
            </button>
          </div>
        ) : loadingRecibos && loadingFacturasSifen ? (
          <div className="p-8 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Cargando comprobantes...</span>
          </div>
        ) : historialUnificado.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <Receipt className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {recibos.length + facturasSifen.length === 0
                ? 'Todavía no emitiste ningún comprobante en este espacio de trabajo.'
                : 'No hay comprobantes que coincidan con el filtro actual.'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {recibos.length + facturasSifen.length === 0
                ? 'Completá el formulario superior para emitir tu primera Factura Electrónica o Recibo.'
                : 'Probá limpiar la búsqueda o cambiar el tipo de comprobante seleccionado.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Comprobante</th>
                  <th className="py-3 px-4">Cliente / Pagador</th>
                  <th className="py-3 px-4">Detalle y Condición</th>
                  <th className="py-3 px-4 text-right">Importe</th>
                  <th className="py-3 px-4">Estado</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {historialUnificado.map((entry) => {
                  if (entry.kind === 'factura') {
                    const f = entry.factura;
                    const fechaCorta = f.fechaEmision ? f.fechaEmision.slice(0, 10) : '—';
                    const primerItem = f.items[0]?.descripcion || 'Factura Electrónica SIFEN';
                    const cantExtra = f.items.length > 1 ? ` (+${f.items.length - 1} más)` : '';
                    const pdfLink = f.enlaceDescargaPdf ? buildFullSifenPdfUrl(f.enlaceDescargaPdf) : '';
                    const dnitLink = f.cdc
                      ? `${DNIT_CONSULTA_BASE}?cdc=${encodeURIComponent(f.cdc)}`
                      : DNIT_CONSULTA_BASE;
                    const waHref = buildWhatsappFacturaHref({
                      emisorNombre: membreteWorkspace.nombre,
                      clienteNombre: f.cliente.razonSocial,
                      clienteTelefono: f.cliente.telefono,
                      numeroDocumento: f.numeroDocumento,
                      cdc: f.cdc,
                      totalGeneral: f.totalGeneral,
                      moneda: f.moneda,
                      condicionVenta: f.condicionVenta,
                    });

                    return (
                      <tr
                        key={`fac-${f.id}`}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <td className="py-3 px-4 whitespace-nowrap align-top">
                          <div className="flex items-center gap-1.5">
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                              SIFEN
                            </span>
                            <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                              {f.numeroDocumento || (f.cdc ? `CDC …${f.cdc.slice(-8)}` : 'Factura')}
                            </p>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                            {fechaCorta}
                          </p>
                        </td>
                        <td className="py-3 px-4 align-top max-w-[230px]">
                          <p className="font-semibold text-slate-900 dark:text-white truncate">
                            {f.cliente.razonSocial}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                            {[f.cliente.ruc || f.cliente.documentoNumero || 'Sin RUC/CI', f.cliente.telefono]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </td>
                        <td className="py-3 px-4 align-top max-w-[280px]">
                          <p className="text-slate-800 dark:text-slate-200 line-clamp-1">
                            {primerItem}
                            {cantExtra}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                            {f.condicionVenta}
                            {f.medioPago && f.condicionVenta === 'Contado' ? ` · ${f.medioPago}` : ''}
                            {f.protocolo ? ` · Prot. ${f.protocolo}` : ''}
                          </p>
                          {f.cdc && (
                            <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate mt-0.5">
                              CDC: {f.cdc}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap align-top">
                          <p className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                            {formatGs(f.totalGeneral, f.moneda)}
                          </p>
                          {f.saldoPendiente > 0 ? (
                            <p className="text-[11px] font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                              Saldo: {formatGs(f.saldoPendiente, f.moneda)}
                            </p>
                          ) : (
                            <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                              {f.condicionVenta === 'Crédito' ? 'Cancelada' : 'Contado'}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap align-top">
                          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            {f.estadoSifen || 'Aprobado · 0260'}
                          </span>
                          <p className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[130px]">
                            {f.creator_name || 'Workspace'}
                          </p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-right align-top">
                          <div className="inline-flex items-center justify-end gap-1">
                            {pdfLink && (
                              <a
                                href={pdfLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Ver / Descargar KuDE PDF"
                              >
                                <FileText className="w-4 h-4" />
                              </a>
                            )}
                            <a
                              href={dnitLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Consultar comprobante en DNIT"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </a>
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10"
                              title="Enviar factura por WhatsApp"
                            >
                              <MessageCircle className="w-4 h-4" />
                            </a>
                          </div>
                        </td>
                      </tr>
                    );
                  }

                  const r = entry.recibo;
                  const isAnulado = r.estado === 'anulado';
                  const mon: MonedaRecibo = r.moneda || 'PYG';
                  const estadoFact = resolveEstadoFacturacion(r);
                  const canSelectForInvoice = !isAnulado && estadoFact === 'pendiente_facturar';
                  const isSelected = selectedReciboIds.includes(r.id);
                  const rowClientKey = normalizeClientIdentityKey(r.pagadorDocumento, r.pagadorNombre);
                  const blockedByOtherClient =
                    canSelectForInvoice &&
                    !isSelected &&
                    selectedRecibosList.length > 0 &&
                    ((Boolean(selectedClientKey) &&
                      Boolean(rowClientKey) &&
                      rowClientKey !== selectedClientKey) ||
                      (selectedRecibosList[0].moneda || 'PYG') !== mon);
                  const facturaRefBadge =
                    r.facturaNumero?.trim() ||
                    (r.facturaCdc ? `CDC …${r.facturaCdc.slice(-6)}` : 'SIFEN');

                  return (
                    <tr
                      key={`rec-${r.id}`}
                      className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors ${
                        isAnulado
                          ? 'opacity-65'
                          : isSelected
                            ? 'bg-amber-50/60 dark:bg-amber-500/10'
                            : ''
                      }`}
                    >
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <div className="flex items-start gap-2">
                          {canSelectForInvoice && (
                            <input
                              type="checkbox"
                              checked={isSelected}
                              disabled={blockedByOtherClient}
                              onChange={() => handleToggleSelectRecibo(r)}
                              title={
                                blockedByOtherClient
                                  ? `Solo podés agrupar recibos del mismo cliente y moneda (${selectedRecibosList[0]?.pagadorNombre})`
                                  : 'Seleccionar para agrupar en una Factura SIFEN'
                              }
                              aria-label={`Seleccionar recibo ${r.numeroFormateado} para facturar`}
                              className="mt-0.5 h-3.5 w-3.5 rounded border-amber-400 dark:border-amber-500/60 text-amber-600 focus:ring-amber-500/30 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0"
                            />
                          )}
                          <div>
                            <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                              {r.numeroFormateado}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                              {r.fecha}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 align-top max-w-[230px]">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">
                          {r.pagadorNombre}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                          {[r.pagadorDocumento || 'Sin RUC/CI', r.pagadorTelefono].filter(Boolean).join(' · ')}
                        </p>
                      </td>
                      <td className="py-3 px-4 align-top max-w-[280px]">
                        <p className="text-slate-800 dark:text-slate-200 line-clamp-2">{r.concepto}</p>
                        {r.facturaCreditoNro && (
                          <p className="text-[11px] font-medium text-slate-700 dark:text-slate-300 mt-0.5 truncate">
                            Factura Nº {r.facturaCreditoNro}
                            {r.facturaCreditoTotal && r.facturaCreditoTotal > 0
                              ? ` · Total: ${formatMontoConSimbolo(r.facturaCreditoTotal, mon)}`
                              : ''}
                          </p>
                        )}
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {r.medioPago}
                          {r.referenciaPago ? ` · ${r.referenciaPago}` : ''}
                          {r.vinculoLabel ? ` · ${r.vinculoLabel}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap align-top">
                        <p
                          className={`font-mono font-bold tabular-nums ${
                            isAnulado
                              ? 'line-through text-slate-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {formatMontoConSimbolo(r.monto, mon)}
                        </p>
                        {!isAnulado && esFacturaCancelada(r) && (!r.saldoPendiente || r.saldoPendiente <= 0) ? (
                          <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                            Cancelada
                          </p>
                        ) : (
                          r.saldoPendiente !== null &&
                          r.saldoPendiente > 0 &&
                          !isAnulado && (
                            <p className="text-[11px] font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                              Saldo: {formatMontoConSimbolo(r.saldoPendiente, mon)}
                            </p>
                          )
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        {isAnulado ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-red-500/15 border border-red-500/30 text-[11px] font-semibold text-red-600 dark:text-red-400">
                            Anulado
                          </span>
                        ) : estadoFact === 'facturado' ? (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
                            title={r.facturaCdc ? `CDC: ${r.facturaCdc}` : undefined}
                          >
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                            <span>Facturado · {facturaRefBadge}</span>
                          </span>
                        ) : estadoFact === 'abono_credito' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-blue-500/15 border border-blue-500/30 text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                            Abono crédito
                          </span>
                        ) : estadoFact === 'reembolso_tasas' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-500/15 border border-slate-400/30 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Reembolso tasas
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                            Pendiente facturar
                          </span>
                        )}
                        <p className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[150px]">
                          {r.creator_name || 'Workspace'}
                        </p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-right align-top">
                        <div className="inline-flex items-center justify-end gap-1">
                          {!isAnulado && estadoFact === 'pendiente_facturar' && (
                            <button
                              type="button"
                              onClick={() => handleFacturarRecibosEnSifen([r])}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-900 dark:text-amber-200 text-[11px] font-bold transition-colors cursor-pointer mr-1"
                              title="Emitir Factura Electrónica SIFEN desde este recibo"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              <span>Facturar en SIFEN</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setReciboSeleccionado(r);
                              setModalMembreteToggle(r.incluirMembrete);
                            }}
                            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="Ver comprobante"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleImprimir(r)}
                            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="Imprimir"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDescargarPdf(r)}
                            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="Descargar PDF"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                          {whatsappActivo && !isAnulado && (
                            <button
                              type="button"
                              onClick={() => handleAbrirWhatsApp(r)}
                              className="p-1.5 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 cursor-pointer"
                              title="Enviar por WhatsApp"
                            >
                              <MessageCircle className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setReciboParaEliminar(r)}
                            className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                            title="Eliminar recibo"
                            aria-label="Eliminar recibo"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal de Vista Previa e Impresión de un Recibo Guardado */}
      {reciboSeleccionado && (
        <div
          className="fixed inset-0 z-[140] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!guardandoModal) setReciboSeleccionado(null);
          }}
        >
          <div
            className="w-full max-w-3xl bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Recibo {reciboSeleccionado.numeroFormateado}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {reciboSeleccionado.pagadorNombre} · {MONEDAS_CONFIG[reciboSeleccionado.moneda || 'PYG'].nombre} ·{' '}
                  {reciboSeleccionado.estado === 'anulado' ? 'ANULADO' : 'Emitido'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setModalMembreteToggle((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {modalMembreteToggle ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  <span>Membrete: {modalMembreteToggle ? 'Activo' : 'Oculto'}</span>
                </button>
                <button
                  type="button"
                  disabled={guardandoModal}
                  onClick={() => setReciboSeleccionado(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                  aria-label="Cerrar"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto bg-slate-50 dark:bg-[#0B0F17]">
              <div id="recibo-comprobante-print">
                <ReciboTalonarioView
                  recibo={reciboSeleccionado}
                  incluirMembrete={modalMembreteToggle}
                  presetsPerfil={perfilCopy.presetsTalonario}
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 flex-wrap">
              {reciboSeleccionado.estado === 'emitido' &&
                resolveEstadoFacturacion(reciboSeleccionado) === 'pendiente_facturar' && (
                  <button
                    type="button"
                    onClick={() => handleFacturarRecibosEnSifen([reciboSeleccionado])}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer mr-auto"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Emitir Factura SIFEN ahora</span>
                  </button>
                )}
              <button
                type="button"
                onClick={() =>
                  handleImprimir(reciboSeleccionado, modalMembreteToggle, 'recibo-comprobante-print')
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir</span>
              </button>
              <button
                type="button"
                onClick={() => handleDescargarPdf(reciboSeleccionado, modalMembreteToggle)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Descargar PDF</span>
              </button>
              {whatsappActivo && reciboSeleccionado.estado !== 'anulado' && (
                <button
                  type="button"
                  onClick={() => handleAbrirWhatsApp(reciboSeleccionado, modalMembreteToggle)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Enviar por WhatsApp</span>
                </button>
              )}
              <button
                type="button"
                disabled={guardandoModal}
                onClick={() => void handleGuardarYCerrarModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {guardandoModal ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>Guardar / Cerrar</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmación de Eliminación */}
      {reciboParaEliminar && (
        <div
          className="fixed inset-0 z-[145] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!eliminando) setReciboParaEliminar(null);
          }}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-700 rounded-2xl p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Eliminar recibo {reciboParaEliminar.numeroFormateado}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Esta acción eliminará permanentemente el comprobante de {reciboParaEliminar.pagadorNombre} ({formatMontoConSimbolo(reciboParaEliminar.monto, reciboParaEliminar.moneda || 'PYG')}) del historial.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={eliminando}
                onClick={() => setReciboParaEliminar(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={eliminando}
                onClick={() => void handleConfirmarEliminacion()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {eliminando && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Eliminar recibo</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Envío Directo por WhatsApp */}
      {waPayload && (
        <WhatsAppSendModal
          isOpen={waPayload.isOpen}
          onClose={() => setWaPayload(null)}
          workspaceId={targetWorkspaceId}
          defaultPhone={waPayload.phone}
          defaultMessage={waPayload.message}
          documentTitle={waPayload.title}
          fileBase64={waPayload.fileBase64}
          fileName={waPayload.fileName}
          mimetype="application/pdf"
        />
      )}
    </div>
  );
};

export default CobranzasRecibosTab;
