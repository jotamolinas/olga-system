import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { jsPDF } from 'jspdf';
import {
  AlertCircle,
  Banknote,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  FlaskConical,
  Landmark,
  Link2,
  Loader2,
  MessageCircle,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  UserSearch,
  X,
} from 'lucide-react';
import { db } from '../services/auth';
import {
  calcularDVParaguay,
  consultarRUC as consultarRucLocalService,
  formatearRUCConDV,
} from '../services/dnitService';
import { Persona, formatDocClean } from '../types';

export const SIFEN_API_BASE = 'https://olga-sifen-api-933976114072.us-central1.run.app';
export const SIFEN_EMITIR_ENDPOINT = `${SIFEN_API_BASE}/api/sifen/enviar-set-prueba`;
export const DNIT_CONSULTA_BASE = 'https://ekuatia.set.gov.py/consultas/';

export type SifenEstadoCuenta = 'no_activado' | 'pendiente_config' | 'test' | 'prod';

export const SIFEN_WHATSAPP_ACTIVAR_URL =
  'https://wa.me/595983440021?text=Hola%2C%20quiero%20activar%20la%20Facturaci%C3%B3n%20Electr%C3%B3nica%20SIFEN%20y%20el%20certificado%20CODE100%20en%20mi%20cuenta%20de%20O.L.G.A.';

export const SIFEN_WHATSAPP_CONSULTAR_AVANCE_URL =
  'https://wa.me/595983440021?text=Hola%2C%20quiero%20consultar%20el%20avance%20de%20la%20activaci%C3%B3n%20SIFEN%20y%20el%20certificado%20CODE100%20en%20mi%20cuenta%20de%20O.L.G.A.';

export function normalizeSifenEstado(raw: unknown): SifenEstadoCuenta {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'pendiente_config' || val === 'test' || val === 'prod') {
    return val;
  }
  return 'no_activado';
}

export type CondicionVentaSifen = 'Contado' | 'Crédito';
export type MonedaSifen = 'PYG' | 'USD' | 'BRL';
export type MedioPagoSifen = 'Efectivo' | 'Transferencia' | 'Cheque' | 'Tarjeta';
export type TasaIvaSifen = 10 | 5 | 0;

export interface FacturaSifenItemForm {
  id: string;
  codigo: string;
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  iva: TasaIvaSifen;
}

export interface FacturaSifenRecord {
  id: string;
  cdc: string;
  numeroDocumento: string;
  protocolo: string;
  estadoSifen: string;
  fechaEmision: string;
  cliente: {
    contribuyente: boolean;
    ruc?: string;
    documentoTipo: number;
    documentoNumero: string;
    razonSocial: string;
    direccion: string;
    telefono: string;
    email: string;
  };
  items: {
    codigo: string;
    descripcion: string;
    unidadMedida: number;
    cantidad: number;
    precioUnitario: number;
    ivaTipo: 1 | 3;
    ivaBase: number;
    iva: TasaIvaSifen;
    subtotal: number;
  }[];
  condicionVenta: CondicionVentaSifen;
  medioPago?: string;
  moneda: MonedaSifen;
  totalGeneral: number;
  saldoPendiente: number;
  recibosVinculados: string[];
  enlaceDescargaPdf: string;
  workspaceId: string;
  creator_id?: string;
  creator_name?: string;
  createdAt?: any;
}

export interface FacturaPrefillFromRecibos {
  key: string;
  reciboIds: string[];
  reciboNumeros: string[];
  clienteDocumento: string;
  clienteNombre: string;
  clienteDireccion: string;
  clienteTelefono: string;
  clienteEmail: string;
  condicionVenta?: CondicionVentaSifen;
  moneda: MonedaSifen;
  items: {
    codigo: string;
    descripcion: string;
    cantidad: number;
    precioUnitario: number;
    iva: TasaIvaSifen;
  }[];
}

interface EmisionResultState {
  ok: boolean;
  isMock: boolean;
  codigoRespuesta?: string;
  mensajeRespuesta?: string;
  numeroDocumento?: string;
  cdc?: string;
  protocolo?: string;
  pdfBase64?: string;
  enlaceDescargaPdf?: string;
  mensajeError?: string;
  savedId?: string;
  reconciledReciboNumeros?: string[];
  totalGeneral: number;
  moneda: MonedaSifen;
  clienteNombre: string;
  clienteTelefono: string;
}

export interface FacturaElectronicaSifenPanelProps {
  emisorRuc: string;
  emisorNombre: string;
  targetWorkspaceId: string;
  creatorId: string;
  creatorName: string;
  etiquetaPagador: string;
  placeholderPagador: string;
  personasDisponibles: Persona[];
  prefillFromRecibos?: FacturaPrefillFromRecibos | null;
  resetNonce?: number;
  sifenEstado?: SifenEstadoCuenta;
  isSuperAdmin?: boolean;
  onClearPrefill?: () => void;
  onFacturaEmitida: (factura: FacturaSifenRecord, linkedReciboIds: string[]) => void;
}

const CONSULTAR_RUC_ENDPOINT = 'https://us-central1-nipponguay.cloudfunctions.net/consultarRUC';

const MEDIOS_PAGO_SIFEN: {
  id: MedioPagoSifen;
  label: string;
  sifenTipo: number;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'Efectivo', label: 'Efectivo', sifenTipo: 1, icon: Banknote },
  { id: 'Transferencia', label: 'Transferencia', sifenTipo: 5, icon: Landmark },
  { id: 'Cheque', label: 'Cheque', sifenTipo: 2, icon: FileCheck2 },
  { id: 'Tarjeta', label: 'Tarjeta', sifenTipo: 3, icon: CreditCard },
];

const MONEDA_SIMBOLO: Record<MonedaSifen, string> = {
  PYG: 'Gs.',
  USD: 'U$',
  BRL: 'R$',
};

export function formatGs(value: number, moneda: MonedaSifen = 'PYG'): string {
  const safe = Number.isFinite(value) ? value : 0;
  const decimals = moneda === 'PYG' ? 0 : 2;
  const formatted = new Intl.NumberFormat('es-PY', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(safe);
  return `${MONEDA_SIMBOLO[moneda]} ${formatted}`;
}

export function buildFullSifenPdfUrl(pathRaw: string): string {
  const trimmed = pathRaw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const cleanBase = SIFEN_API_BASE.replace(/\/+$/, '');
  const cleanPath = trimmed.replace(/^\/+/, '');
  return `${cleanBase}/${cleanPath}`;
}

export function base64ToPdfBlobUrl(base64Raw: string): string | null {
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
    console.error('Error convirtiendo pdf_base64 a Blob PDF:', err);
    return null;
  }
}

export function buildWhatsappFacturaHref(params: {
  emisorNombre: string;
  clienteNombre: string;
  clienteTelefono?: string;
  numeroDocumento?: string;
  cdc?: string;
  totalGeneral: number;
  moneda: MonedaSifen;
  condicionVenta?: string;
}): string {
  const cleanPhone = String(params.clienteTelefono || '').replace(/[^\d]/g, '');
  const dnitLink = params.cdc
    ? `${DNIT_CONSULTA_BASE}?cdc=${encodeURIComponent(params.cdc)}`
    : DNIT_CONSULTA_BASE;
  const lines = [
    `Hola ${params.clienteNombre || 'estimado/a cliente'},`,
    `Le remitimos los datos de su *Factura Electrónica (SIFEN)* emitida por *${params.emisorNombre || 'O.L.G.A.'}*:`,
    '',
    ...(params.numeroDocumento ? [`• *Nº de Factura:* ${params.numeroDocumento}`] : []),
    ...(params.condicionVenta ? [`• *Condición:* ${params.condicionVenta}`] : []),
    `• *Total:* ${formatGs(params.totalGeneral, params.moneda)}`,
    ...(params.cdc ? [`• *CDC:* ${params.cdc}`] : []),
    '',
    `Puede verificar la validez de este comprobante en el portal oficial de la DNIT:`,
    dnitLink,
  ];
  const encoded = encodeURIComponent(lines.join('\n'));
  return cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

function createEmptyItem(
  descripcion = '',
  precioUnitario = 0,
  iva: TasaIvaSifen = 10,
  codigo = ''
): FacturaSifenItemForm {
  return {
    id: `it-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    codigo,
    descripcion,
    cantidad: 1,
    precioUnitario,
    iva,
  };
}

function extractSifenEmitResponse(raw: any) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const nested = data.data || data.resultado || data.respuesta || {};
  const transmision = data.transmision || nested.transmision || {};

  const asStr = (val: any): string =>
    val !== undefined && val !== null && String(val).trim() !== '' ? String(val).trim() : '';

  const codigoRespuesta = asStr(
    transmision.codigoRespuesta ??
      transmision.dCodRes ??
      data.codigoRespuesta ??
      data.codigoSifen ??
      data.dCodRes ??
      nested.codigoRespuesta
  );
  const mensajeRespuesta = asStr(
    transmision.mensajeRespuesta ??
      transmision.dMsgRes ??
      data.mensajeRespuesta ??
      data.mensaje ??
      data.dMsgRes ??
      data.error ??
      nested.mensaje
  );
  const errorDetalle = asStr(data.errorDetalle ?? nested.errorDetalle);
  const cdc = asStr(data.cdc ?? transmision.cdc ?? nested.cdc ?? data.dId ?? nested.dId);
  const numeroDocumento = asStr(
    data.numeroDocumento ??
      data.nroDocumento ??
      data.numeroFactura ??
      nested.numeroDocumento ??
      nested.numeroFactura ??
      transmision.numeroDocumento
  );
  const protocolo = asStr(
    transmision.protocolo ??
      transmision.dProtAut ??
      data.protocolo ??
      data.dProtAut ??
      nested.protocolo
  );
  const pdfBase64 = asStr(data.pdf_base64 ?? nested.pdf_base64);
  const enlaceDescargaPdf = asStr(data.enlaceDescargaPdf ?? nested.enlaceDescargaPdf);
  const explicitSuccess = typeof data.success === 'boolean' ? data.success : undefined;

  return {
    explicitSuccess,
    codigoRespuesta,
    mensajeRespuesta,
    errorDetalle,
    cdc,
    numeroDocumento,
    protocolo,
    pdfBase64,
    enlaceDescargaPdf,
  };
}

function buildSampleKudePdfBlobUrl(params: {
  emisorNombre: string;
  emisorRuc: string;
  clienteNombre: string;
  clienteDocumento: string;
  clienteDireccion: string;
  items: { descripcion: string; cantidad: number; precioUnitario: number; iva: TasaIvaSifen }[];
  moneda: MonedaSifen;
}): string {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const m = 14;
  const contentW = pageW - m * 2;

  const emisorTitulo = params.emisorNombre.trim() || 'ESTUDIO / EMPRESA EJEMPLO S.A.';
  const emisorRucStr = params.emisorRuc.trim() || '80000000-0';
  const clienteTitulo = params.clienteNombre.trim() || 'CLIENTE DE EJEMPLO S.A.';
  const clienteDocStr = params.clienteDocumento.trim() || '80012345-6';
  const clienteDirStr = params.clienteDireccion.trim() || 'Asunción, Paraguay';
  const moneda = params.moneda || 'PYG';
  const rows =
    params.items.length > 0 && params.items.some((i) => i.precioUnitario > 0)
      ? params.items.filter((i) => i.descripcion.trim() && i.precioUnitario > 0)
      : [
          {
            descripcion: 'Honorarios Profesionales y Gestión Documental',
            cantidad: 1,
            precioUnitario: 1500000,
            iva: 10 as TasaIvaSifen,
          },
        ];

  const hoy = new Date();
  const fechaStr = `${String(hoy.getDate()).padStart(2, '0')}/${String(hoy.getMonth() + 1).padStart(2, '0')}/${hoy.getFullYear()}`;

  // Banda superior de muestra (sin validez fiscal)
  pdf.setFillColor(241, 245, 249);
  pdf.setDrawColor(203, 213, 225);
  pdf.roundedRect(m, 10, contentW, 8, 1.5, 1.5, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  pdf.text(
    'VISTA PREVIA DE EJEMPLO (KuDE SIFEN) — DOCUMENTO ILUSTRATIVO SIN VALIDEZ FISCAL',
    pageW / 2,
    15.2,
    { align: 'center' }
  );

  // Encabezado Emisor + Timbrado
  const topY = 22;
  const leftW = 112;
  const rightX = m + leftW + 4;
  const rightW = contentW - leftW - 4;

  pdf.setDrawColor(148, 163, 184);
  pdf.setLineWidth(0.35);
  pdf.roundedRect(m, topY, leftW, 30, 2, 2);
  pdf.roundedRect(rightX, topY, rightW, 30, 2, 2);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.setTextColor(15, 23, 42);
  const emisorLines = pdf.splitTextToSize(emisorTitulo, leftW - 8).slice(0, 2);
  pdf.text(emisorLines, m + 4, topY + 8);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text(`RUC: ${emisorRucStr}`, m + 4, topY + 18);
  pdf.text('República del Paraguay · Emisión Electrónica SIFEN v150', m + 4, topY + 23.5);
  pdf.setFontSize(7.5);
  pdf.text('Generado con O.L.G.A. Facturación Electrónica', m + 4, topY + 27.8);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text('KuDE DE FACTURA ELECTRÓNICA', rightX + rightW / 2, topY + 7, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  pdf.text('Timbrado Nº: 12559999 (Ejemplo)', rightX + rightW / 2, topY + 13, { align: 'center' });
  pdf.text(`Fecha Inicio Vigencia: ${fechaStr}`, rightX + rightW / 2, topY + 18, { align: 'center' });
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.setTextColor(5, 150, 105);
  pdf.text('Nº 001-001-0000001', rightX + rightW / 2, topY + 25.5, { align: 'center' });

  // Datos del receptor
  const cliY = topY + 34;
  pdf.setDrawColor(203, 213, 225);
  pdf.roundedRect(m, cliY, contentW, 24, 2, 2);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`Fecha de Emisión: ${fechaStr}`, m + 4, cliY + 6.5);
  pdf.text('Condición de Venta: Contado', m + 95, cliY + 6.5);
  pdf.text(`Moneda: ${moneda}`, m + 150, cliY + 6.5);

  pdf.setFont('helvetica', 'normal');
  pdf.setTextColor(51, 65, 85);
  pdf.text(`Nombre o Razón Social: ${clienteTitulo}`, m + 4, cliY + 13.5);
  pdf.text(`RUC / C.I. Nº: ${clienteDocStr}`, m + 4, cliY + 19.5);
  pdf.text(`Dirección: ${clienteDirStr}`, m + 85, cliY + 19.5);

  // Tabla de ítems
  let tableY = cliY + 29;
  pdf.setFillColor(15, 23, 42);
  pdf.rect(m, tableY, contentW, 8, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(255, 255, 255);
  pdf.text('Descripción', m + 3, tableY + 5.3);
  pdf.text('Cant.', m + 96, tableY + 5.3, { align: 'right' });
  pdf.text('Precio Unit.', m + 125, tableY + 5.3, { align: 'right' });
  pdf.text('Exenta', m + 144, tableY + 5.3, { align: 'right' });
  pdf.text('5%', m + 162, tableY + 5.3, { align: 'right' });
  pdf.text('10%', m + contentW - 3, tableY + 5.3, { align: 'right' });

  tableY += 8;
  let subExenta = 0;
  let sub5 = 0;
  let sub10 = 0;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.2);
  rows.forEach((it, idx) => {
    const qty = it.cantidad > 0 ? it.cantidad : 1;
    const sub = qty * it.precioUnitario;
    if (it.iva === 0) subExenta += sub;
    else if (it.iva === 5) sub5 += sub;
    else sub10 += sub;

    const descLines = pdf.splitTextToSize(it.descripcion, 84).slice(0, 2);
    const rowH = Math.max(8.5, descLines.length * 4.5 + 3);
    if (idx % 2 === 1) {
      pdf.setFillColor(248, 250, 252);
      pdf.rect(m, tableY, contentW, rowH, 'F');
    }
    pdf.setDrawColor(226, 232, 240);
    pdf.rect(m, tableY, contentW, rowH);

    pdf.setTextColor(15, 23, 42);
    pdf.text(descLines, m + 3, tableY + 5.2);
    pdf.text(String(qty), m + 96, tableY + 5.2, { align: 'right' });
    pdf.text(formatGs(it.precioUnitario, moneda), m + 125, tableY + 5.2, { align: 'right' });
    pdf.text(it.iva === 0 ? formatGs(sub, moneda) : '0', m + 144, tableY + 5.2, { align: 'right' });
    pdf.text(it.iva === 5 ? formatGs(sub, moneda) : '0', m + 162, tableY + 5.2, { align: 'right' });
    pdf.text(it.iva === 10 ? formatGs(sub, moneda) : '0', m + contentW - 3, tableY + 5.2, { align: 'right' });
    tableY += rowH;
  });

  const totalGeneral = subExenta + sub5 + sub10;
  const iva5 = Math.round(sub5 / 21);
  const iva10 = Math.round(sub10 / 11);
  const totalIva = iva5 + iva10;

  // Totales
  const totY = tableY + 4;
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(203, 213, 225);
  pdf.roundedRect(m, totY, contentW, 24, 1.5, 1.5, 'FD');

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(51, 65, 85);
  pdf.text(`Subtotal Exenta: ${formatGs(subExenta, moneda)}`, m + 4, totY + 6.5);
  pdf.text(`Subtotal 5%: ${formatGs(sub5, moneda)}`, m + 65, totY + 6.5);
  pdf.text(`Subtotal 10%: ${formatGs(sub10, moneda)}`, m + 125, totY + 6.5);

  pdf.text(`Liquidación IVA 5%: ${formatGs(iva5, moneda)}`, m + 4, totY + 13);
  pdf.text(`IVA 10%: ${formatGs(iva10, moneda)}`, m + 65, totY + 13);
  pdf.text(`Total IVA: ${formatGs(totalIva, moneda)}`, m + 125, totY + 13);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`TOTAL A PAGAR: ${formatGs(totalGeneral, moneda)}`, m + contentW - 4, totY + 20.5, { align: 'right' });

  // Bloque QR oficial simulado + CDC de ejemplo
  const qrY = totY + 30;
  pdf.setDrawColor(148, 163, 184);
  pdf.roundedRect(m, qrY, contentW, 34, 2, 2);

  // Cuadro QR representativo
  const qrX = m + 5;
  const qrTop = qrY + 5;
  const qrSize = 24;
  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(0.5);
  pdf.rect(qrX, qrTop, qrSize, qrSize);
  pdf.setFillColor(15, 23, 42);
  pdf.rect(qrX + 2, qrTop + 2, 6, 6, 'F');
  pdf.rect(qrX + 16, qrTop + 2, 6, 6, 'F');
  pdf.rect(qrX + 2, qrTop + 16, 6, 6, 'F');
  pdf.rect(qrX + 10, qrTop + 10, 4, 4, 'F');
  pdf.rect(qrX + 16, qrTop + 16, 4, 4, 'F');
  pdf.rect(qrX + 10, qrTop + 18, 3, 3, 'F');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text('Consulte la validez de esta Factura Electrónica en ekuatia.set.gov.py/consultas', qrX + 30, qrTop + 6);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  pdf.text('CDC (Ejemplo): 01800000000001001000000122026010110000000001', qrX + 30, qrTop + 12.5);
  pdf.text('Firma Digital: Certificado Digital CODE100 (Paraguay)', qrX + 30, qrTop + 18);
  pdf.setFont('helvetica', 'bold');
  pdf.setTextColor(180, 83, 9);
  pdf.text('EJEMPLO DE DISEÑO EJECUTIVO O.L.G.A. — SIN VALIDEZ FISCAL', qrX + 30, qrTop + 23.5);

  const blob = pdf.output('blob');
  return URL.createObjectURL(blob);
}

export const FacturaElectronicaSifenPanel: React.FC<FacturaElectronicaSifenPanelProps> = ({
  emisorRuc,
  emisorNombre,
  targetWorkspaceId,
  creatorId,
  creatorName,
  etiquetaPagador,
  placeholderPagador,
  personasDisponibles,
  prefillFromRecibos,
  resetNonce,
  sifenEstado = 'no_activado',
  isSuperAdmin = false,
  onClearPrefill,
  onFacturaEmitida,
}) => {
  // Datos del cliente
  const [busquedaDirectorio, setBusquedaDirectorio] = useState('');
  const [mostrarDropdownDirectorio, setMostrarDropdownDirectorio] = useState(false);
  const [clienteDocumento, setClienteDocumento] = useState('');
  const [clienteNombre, setClienteNombre] = useState('');
  const [clienteDireccion, setClienteDireccion] = useState('');
  const [clienteTelefono, setClienteTelefono] = useState('');
  const [clienteEmail, setClienteEmail] = useState('');
  const [consultandoRuc, setConsultandoRuc] = useState(false);
  const [rucFeedback, setRucFeedback] = useState<{ tipo: 'ok' | 'info' | 'error'; texto: string } | null>(null);

  // Condición de venta, moneda y medio de pago
  const [condicionVenta, setCondicionVenta] = useState<CondicionVentaSifen>('Contado');
  const [moneda, setMoneda] = useState<MonedaSifen>('PYG');
  const [medioPago, setMedioPago] = useState<MedioPagoSifen>('Efectivo');

  // Tabla dinámica de ítems
  const [items, setItems] = useState<FacturaSifenItemForm[]>([
    createEmptyItem('Honorarios Profesionales', 0, 10, 'HON-001'),
  ]);

  // Recibos vinculados desde cobranzas para conciliación automática
  const [linkedReciboIds, setLinkedReciboIds] = useState<string[]>([]);
  const [linkedReciboNumeros, setLinkedReciboNumeros] = useState<string[]>([]);

  // Estado de emisión y resultado
  const [emitiendoModo, setEmitiendoModo] = useState<'real' | 'mock' | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [emisionResult, setEmisionResult] = useState<EmisionResultState | null>(null);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const pdfBlobUrlRef = useRef<string | null>(null);

  // Vista previa de ejemplo para el softblock comercial ('no_activado')
  const [generandoEjemploPdf, setGenerandoEjemploPdf] = useState(false);
  const [ejemploPdfUrl, setEjemploPdfUrl] = useState<string | null>(null);
  const ejemploPdfUrlRef = useRef<string | null>(null);

  const limpiarPdfBlobUrl = () => {
    if (pdfBlobUrlRef.current) {
      URL.revokeObjectURL(pdfBlobUrlRef.current);
      pdfBlobUrlRef.current = null;
    }
    setPdfBlobUrl(null);
  };

  const limpiarEjemploPdfUrl = () => {
    if (ejemploPdfUrlRef.current) {
      URL.revokeObjectURL(ejemploPdfUrlRef.current);
      ejemploPdfUrlRef.current = null;
    }
    setEjemploPdfUrl(null);
  };

  useEffect(() => {
    return () => {
      if (pdfBlobUrlRef.current) {
        URL.revokeObjectURL(pdfBlobUrlRef.current);
        pdfBlobUrlRef.current = null;
      }
      if (ejemploPdfUrlRef.current) {
        URL.revokeObjectURL(ejemploPdfUrlRef.current);
        ejemploPdfUrlRef.current = null;
      }
    };
  }, []);

  // Precarga controlada cuando se inicia facturación desde uno o varios recibos pendientes
  useEffect(() => {
    if (!prefillFromRecibos) return;
    limpiarPdfBlobUrl();
    setClienteDocumento(prefillFromRecibos.clienteDocumento || '');
    setClienteNombre(prefillFromRecibos.clienteNombre || '');
    setClienteDireccion(prefillFromRecibos.clienteDireccion || '');
    setClienteTelefono(prefillFromRecibos.clienteTelefono || '');
    setClienteEmail(prefillFromRecibos.clienteEmail || '');
    setCondicionVenta(prefillFromRecibos.condicionVenta || 'Contado');
    setMoneda(prefillFromRecibos.moneda || 'PYG');
    setItems(
      prefillFromRecibos.items.length > 0
        ? prefillFromRecibos.items.map((it, idx) => ({
            id: `prefill-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            codigo: it.codigo || `REC-${String(idx + 1).padStart(3, '0')}`,
            descripcion: it.descripcion,
            cantidad: it.cantidad > 0 ? it.cantidad : 1,
            precioUnitario: it.precioUnitario > 0 ? it.precioUnitario : 0,
            iva: it.iva,
          }))
        : [createEmptyItem('Honorarios Profesionales', 0, 10, 'HON-001')]
    );
    setLinkedReciboIds(prefillFromRecibos.reciboIds || []);
    setLinkedReciboNumeros(prefillFromRecibos.reciboNumeros || []);
    setValidationError(null);
    setEmisionResult(null);
    setRucFeedback(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillFromRecibos?.key]);

  // Reinicio controlado desde el contenedor padre (ej. al descartar precarga de Presupuesto)
  const prevResetNonceRef = useRef<number>(resetNonce || 0);
  useEffect(() => {
    const nextNonce = resetNonce || 0;
    if (nextNonce > prevResetNonceRef.current) {
      prevResetNonceRef.current = nextNonce;
      handleLimpiarFactura();
    } else {
      prevResetNonceRef.current = nextNonce;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetNonce]);

  // Filtro directorio
  const personasFiltradas = useMemo(() => {
    const q = busquedaDirectorio.trim().toLowerCase();
    if (!q) return personasDisponibles.slice(0, 8);
    return personasDisponibles
      .filter((p) => {
        const fullName = `${p.nombre || ''} ${p.apellido || ''}`.trim() || p.nombre_o_razon_social || '';
        const docStr = String(p.nro_documento || p.documento_numero || '');
        return (
          fullName.toLowerCase().includes(q) ||
          docStr.toLowerCase().includes(q) ||
          String(p.telefono || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 10);
  }, [personasDisponibles, busquedaDirectorio]);

  // Cálculos automáticos en vivo (Paraguay IVA incluido)
  const resumenTotales = useMemo(() => {
    let subtotalExenta = 0;
    let subtotal5 = 0;
    let subtotal10 = 0;

    for (const item of items) {
      const qty = Number.isFinite(item.cantidad) && item.cantidad > 0 ? item.cantidad : 0;
      const price = Number.isFinite(item.precioUnitario) && item.precioUnitario > 0 ? item.precioUnitario : 0;
      const lineSub = qty * price;
      if (item.iva === 0) subtotalExenta += lineSub;
      else if (item.iva === 5) subtotal5 += lineSub;
      else subtotal10 += lineSub;
    }

    const totalGeneral = subtotalExenta + subtotal5 + subtotal10;
    const iva5 = moneda === 'PYG' ? Math.round(subtotal5 / 21) : Number((subtotal5 / 21).toFixed(2));
    const iva10 = moneda === 'PYG' ? Math.round(subtotal10 / 11) : Number((subtotal10 / 11).toFixed(2));
    const totalIva = moneda === 'PYG' ? iva5 + iva10 : Number((iva5 + iva10).toFixed(2));

    return {
      subtotalExenta,
      subtotal5,
      subtotal10,
      iva5,
      iva10,
      totalIva,
      totalGeneral,
    };
  }, [items, moneda]);

  const handleSeleccionarPersona = (p: Persona) => {
    const fullName =
      `${p.nombre || ''} ${p.apellido || ''}`.trim() || p.nombre_o_razon_social || '';
    const docNum = formatDocClean(p.nro_documento || p.documento_numero || '');
    setClienteNombre(fullName);
    setClienteDocumento(docNum);
    setClienteTelefono(String(p.telefono || '').trim());
    setClienteEmail(String(p.email || '').trim());
    setClienteDireccion(String(p.domicilio || '').trim());
    setBusquedaDirectorio('');
    setMostrarDropdownDirectorio(false);
    setRucFeedback({ tipo: 'ok', texto: `Cliente cargado desde el directorio (${docNum || 'sin doc.'}).` });
  };

  const handleConsultarRUC = async () => {
    const rawDoc = clienteDocumento.trim();
    if (!rawDoc) {
      setRucFeedback({ tipo: 'info', texto: 'Ingresá un RUC o Cédula de Identidad para consultar.' });
      return;
    }

    const cleanBase = rawDoc.split('-')[0].replace(/[^\dA-Za-z]/g, '').trim();
    if (cleanBase.length < 4) {
      setRucFeedback({ tipo: 'info', texto: 'Ingresá al menos 4 dígitos para consultar en DNIT.' });
      return;
    }

    setConsultandoRuc(true);
    setRucFeedback(null);

    const aplicarResultado = (
      nombre: string,
      rucFmt: string,
      tel?: string,
      mail?: string,
      dir?: string,
      origen = 'DNIT'
    ) => {
      if (nombre) setClienteNombre(nombre);
      if (rucFmt) setClienteDocumento(rucFmt);
      if (tel && !clienteTelefono) setClienteTelefono(tel);
      if (mail && !clienteEmail) setClienteEmail(mail);
      if (dir && !clienteDireccion) setClienteDireccion(dir);
      setRucFeedback({
        tipo: 'ok',
        texto: `Encontrado en ${origen}: ${nombre} (${rucFmt}).`,
      });
    };

    try {
      const matchLocal = personasDisponibles.find((p) => {
        const pDoc = String(p.nro_documento || p.documento_numero || '').trim();
        const pBase = pDoc.split('-')[0].replace(/[^\dA-Za-z]/g, '').toLowerCase();
        return pBase && pBase === cleanBase.toLowerCase();
      });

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
          parts.length >= 2 && /\d/.test(parts[0])
            ? formatDocClean(parts[0])
            : formatearRUCConDV(cleanBase);
        return { nombre: nombreTexto, ruc: rucTexto, telefono: '', email: '', direccion: '' };
      };

      const fetchWithTimeout = async (url: string, init?: RequestInit) => {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 8000);
        try {
          return await fetch(url, { ...init, signal: controller.signal });
        } finally {
          window.clearTimeout(timer);
        }
      };

      let encontrado = false;

      try {
        const resGet = await fetchWithTimeout(
          `${CONSULTAR_RUC_ENDPOINT}?ruc=${encodeURIComponent(cleanBase)}`
        );
        if (resGet.ok) {
          const parsedGet = parseEndpointBody(await resGet.text());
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
            const parsedPost = parseEndpointBody(await resPost.text());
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
          texto: 'No se encontró en padrón RUC. Podés ingresar el nombre o razón social manualmente.',
        });
      }
    } catch {
      setRucFeedback({
        tipo: 'error',
        texto: 'No se pudo consultar el padrón RUC en este momento. Cargá los datos manualmente.',
      });
    } finally {
      setConsultandoRuc(false);
    }
  };

  // Manipulación de filas de ítems
  const agregarFilaPreset = (descripcion: string, iva: TasaIvaSifen = 10, codigoPrefix = 'SRV') => {
    setItems((prev) => [
      ...prev,
      createEmptyItem(descripcion, 0, iva, `${codigoPrefix}-${String(prev.length + 1).padStart(3, '0')}`),
    ]);
  };

  const actualizarItem = (id: string, patch: Partial<FacturaSifenItemForm>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const eliminarItem = (id: string) => {
    setItems((prev) => {
      if (prev.length <= 1) {
        return [createEmptyItem('', 0, 10, 'ITEM-001')];
      }
      return prev.filter((it) => it.id !== id);
    });
  };

  const handleLimpiarFactura = () => {
    limpiarPdfBlobUrl();
    setClienteDocumento('');
    setClienteNombre('');
    setClienteDireccion('');
    setClienteTelefono('');
    setClienteEmail('');
    setRucFeedback(null);
    setCondicionVenta('Contado');
    setMoneda('PYG');
    setMedioPago('Efectivo');
    setItems([createEmptyItem('Honorarios Profesionales', 0, 10, 'HON-001')]);
    setLinkedReciboIds([]);
    setLinkedReciboNumeros([]);
    onClearPrefill?.();
    setValidationError(null);
    setEmisionResult(null);
  };

  const handleDescargarPdfResultado = () => {
    if (!emisionResult) return;
    const rawId = emisionResult.numeroDocumento || emisionResult.cdc || 'sifen';
    const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const fileName = `Factura_${safeId}.pdf`;

    if (pdfBlobUrlRef.current) {
      const a = document.createElement('a');
      a.href = pdfBlobUrlRef.current;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }

    if (emisionResult.pdfBase64) {
      const freshUrl = base64ToPdfBlobUrl(emisionResult.pdfBase64);
      if (freshUrl) {
        pdfBlobUrlRef.current = freshUrl;
        setPdfBlobUrl(freshUrl);
        const a = document.createElement('a');
        a.href = freshUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }
    }

    if (emisionResult.enlaceDescargaPdf) {
      const fullUrl = buildFullSifenPdfUrl(emisionResult.enlaceDescargaPdf);
      const a = document.createElement('a');
      a.href = fullUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  };

  const handleVerEjemploPdf = async () => {
    if (generandoEjemploPdf) return;
    setGenerandoEjemploPdf(true);
    limpiarEjemploPdfUrl();

    const sampleItems =
      items.some((it) => it.descripcion.trim() && it.precioUnitario > 0)
        ? items.filter((it) => it.descripcion.trim() && it.precioUnitario > 0)
        : [
            {
              id: 'sample-1',
              codigo: 'HON-001',
              descripcion: 'Honorarios Profesionales y Gestión Documental',
              cantidad: 1,
              precioUnitario: 1500000,
              iva: 10 as TasaIvaSifen,
            },
          ];

    const sampleClienteNombre = clienteNombre.trim() || 'CLIENTE DE EJEMPLO S.A.';
    const sampleClienteDoc = clienteDocumento.trim() || '80012345-6';
    const sampleClienteDir = clienteDireccion.trim() || 'Asunción, Paraguay';

    try {
      // Si el emisor ya tiene RUC cargado, intentamos obtener la vista previa KuDE mock real primero
      const rucEmisorLimpio = emisorRuc.trim();
      if (rucEmisorLimpio) {
        const totalSample = sampleItems.reduce((acc, it) => acc + it.cantidad * it.precioUnitario, 0);
        const esContribuyente = sampleClienteDoc.includes('-');
        const docNum = sampleClienteDoc.split('-')[0].replace(/[^\d]/g, '') || '80012345';

        try {
          const response = await fetch(SIFEN_EMITIR_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ruc: rucEmisorLimpio,
              mockResponse: true,
              data: {
                moneda,
                condicion: {
                  tipo: 1,
                  entregas: [{ tipo: 1, monto: String(totalSample), moneda }],
                },
                cliente: {
                  contribuyente: esContribuyente,
                  ...(esContribuyente ? { ruc: sampleClienteDoc } : {}),
                  documentoTipo: 1,
                  documentoNumero: docNum,
                  razonSocial: sampleClienteNombre,
                  direccion: sampleClienteDir,
                  telefono: clienteTelefono.trim(),
                  email: clienteEmail.trim(),
                },
                items: sampleItems.map((it, idx) => ({
                  codigo: it.codigo || `ITEM-${String(idx + 1).padStart(3, '0')}`,
                  descripcion: it.descripcion,
                  unidadMedida: 77,
                  cantidad: it.cantidad,
                  precioUnitario: it.precioUnitario,
                  ivaTipo: it.iva === 0 ? 3 : 1,
                  ivaBase: it.iva === 0 ? 0 : 100,
                  iva: it.iva,
                })),
              },
            }),
          });
          if (response.ok) {
            const contentType = response.headers.get('content-type') || '';
            const rawPayload = contentType.includes('application/json')
              ? await response.json()
              : await response.text();
            const parsed = extractSifenEmitResponse(rawPayload);
            if (parsed.pdfBase64) {
              const apiBlobUrl = base64ToPdfBlobUrl(parsed.pdfBase64);
              if (apiBlobUrl) {
                ejemploPdfUrlRef.current = apiBlobUrl;
                setEjemploPdfUrl(apiBlobUrl);
                try {
                  window.open(apiBlobUrl, '_blank', 'noopener,noreferrer');
                } catch {
                  // El usuario podrá abrirlo o descargarlo desde la barra compacta
                }
                return;
              }
            }
          }
        } catch {
          // Continuamos con generación local del PDF KuDE de ejemplo
        }
      }

      // Generación local inmediata del KuDE de ejemplo (garantiza que siempre funcione sin credenciales SIFEN)
      const localUrl = buildSampleKudePdfBlobUrl({
        emisorNombre,
        emisorRuc,
        clienteNombre: sampleClienteNombre,
        clienteDocumento: sampleClienteDoc,
        clienteDireccion: sampleClienteDir,
        items: sampleItems,
        moneda,
      });
      ejemploPdfUrlRef.current = localUrl;
      setEjemploPdfUrl(localUrl);
      try {
        window.open(localUrl, '_blank', 'noopener,noreferrer');
      } catch {
        // El usuario podrá abrirlo o descargarlo desde la barra compacta
      }
    } finally {
      setGenerandoEjemploPdf(false);
    }
  };

  const handleDescargarEjemploPdf = () => {
    if (!ejemploPdfUrlRef.current) return;
    const a = document.createElement('a');
    a.href = ejemploPdfUrlRef.current;
    a.download = 'Ejemplo_Factura_KuDE_OLGA.pdf';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleEmitirFacturaSifen = async (mockResponse: boolean) => {
    setValidationError(null);

    const puedeEmitirReal = sifenEstado === 'prod' || (isSuperAdmin && sifenEstado === 'test');
    if (!mockResponse && !puedeEmitirReal) {
      setValidationError(
        sifenEstado === 'pendiente_config' || sifenEstado === 'test'
          ? 'Tu Facturación Electrónica está en fase de pruebas y aprobación ante la DNIT. Te avisaremos apenas quede habilitada en Producción.'
          : 'Activá la Facturación Electrónica SIFEN en tu cuenta para emitir comprobantes ante la DNIT.'
      );
      return;
    }

    const rucEmisorLimpio = emisorRuc.trim();
    if (!rucEmisorLimpio) {
      setValidationError(
        'Tu espacio de trabajo aún no tiene un RUC emisor configurado para SIFEN. Configuralo en tu perfil o solicitá la vinculación desde el Monitor Central.'
      );
      return;
    }

    const nombreTrim = clienteNombre.trim();
    const docTrim = clienteDocumento.trim();
    if (!nombreTrim) {
      setValidationError('Ingresá la Razón Social o Nombre del cliente antes de emitir.');
      return;
    }
    if (!docTrim) {
      setValidationError('Ingresá el RUC o Cédula de Identidad del cliente antes de emitir.');
      return;
    }

    const itemsValidos = items.filter(
      (it) => it.descripcion.trim().length > 0 && it.cantidad > 0 && it.precioUnitario > 0
    );
    if (itemsValidos.length === 0) {
      setValidationError(
        'Agregá al menos un ítem con descripción, cantidad mayor a 0 y precio unitario mayor a 0.'
      );
      return;
    }

    const totalCalculado = itemsValidos.reduce(
      (acc, it) => acc + it.cantidad * it.precioUnitario,
      0
    );

    const esContribuyente = docTrim.includes('-');
    const documentoNumero = docTrim.split('-')[0].replace(/[^\d]/g, '') || docTrim;
    const medioObj = MEDIOS_PAGO_SIFEN.find((m) => m.id === medioPago) || MEDIOS_PAGO_SIFEN[0];

    const clientePayload = {
      contribuyente: esContribuyente,
      ...(esContribuyente ? { ruc: docTrim } : {}),
      documentoTipo: 1,
      documentoNumero,
      razonSocial: nombreTrim,
      direccion: clienteDireccion.trim() || 'Asunción',
      telefono: clienteTelefono.trim(),
      email: clienteEmail.trim(),
    };

    const itemsPayload = itemsValidos.map((it, idx) => {
      const esExenta = it.iva === 0;
      return {
        codigo: it.codigo.trim() || `ITEM-${String(idx + 1).padStart(3, '0')}`,
        descripcion: it.descripcion.trim(),
        unidadMedida: 77,
        cantidad: Number(it.cantidad),
        precioUnitario: Number(it.precioUnitario),
        ivaTipo: (esExenta ? 3 : 1) as 1 | 3,
        ivaBase: esExenta ? 0 : 100,
        iva: it.iva,
      };
    });

    const condicionPayload =
      condicionVenta === 'Contado'
        ? {
            tipo: 1,
            entregas: [
              {
                tipo: medioObj.sifenTipo,
                monto: String(totalCalculado),
                moneda,
              },
            ],
          }
        : {
            tipo: 2,
            entregas: [],
            credito: {
              tipo: 1,
              plazo: '30 días',
            },
          };

    const requestBody = {
      ruc: rucEmisorLimpio,
      mockResponse,
      data: {
        moneda,
        condicion: condicionPayload,
        cliente: clientePayload,
        items: itemsPayload,
      },
    };

    limpiarPdfBlobUrl();
    setEmisionResult(null);
    setEmitiendoModo(mockResponse ? 'mock' : 'real');

    try {
      const response = await fetch(SIFEN_EMITIR_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
      });

      const contentType = response.headers.get('content-type') || '';
      const rawPayload = contentType.includes('application/json')
        ? await response.json()
        : await response.text();

      const parsed = extractSifenEmitResponse(rawPayload);
      const isApproved =
        parsed.codigoRespuesta === '0260' ||
        parsed.explicitSuccess === true ||
        (response.ok &&
          parsed.explicitSuccess !== false &&
          !parsed.errorDetalle &&
          (!parsed.codigoRespuesta || parsed.codigoRespuesta === '0260'));

      if (parsed.pdfBase64) {
        const blobUrl = base64ToPdfBlobUrl(parsed.pdfBase64);
        if (blobUrl) {
          pdfBlobUrlRef.current = blobUrl;
          setPdfBlobUrl(blobUrl);
        }
      }

      let savedId: string | undefined;
      let reconciledReciboNumeros: string[] = [];

      // Guardar en Firestore en la subcolección del workspace (`users/{wsId}/facturas_sifen`) solo en emisión real aprobada
      if (!mockResponse && isApproved && targetWorkspaceId && db) {
        const idsToReconcile = [...linkedReciboIds];
        const numsToReconcile = [...linkedReciboNumeros];
        try {
          const fechaEmisionIso = new Date().toISOString();
          const estadoSifenLabel = parsed.codigoRespuesta
            ? `Aprobado · ${parsed.codigoRespuesta}`
            : 'Aprobado · 0260';

          const firestorePayload = {
            cdc: parsed.cdc || '',
            numeroDocumento: parsed.numeroDocumento || '',
            protocolo: parsed.protocolo || '',
            estadoSifen: estadoSifenLabel,
            fechaEmision: fechaEmisionIso,
            cliente: clientePayload,
            items: itemsPayload.map((it) => ({
              ...it,
              subtotal: it.cantidad * it.precioUnitario,
            })),
            condicionVenta,
            medioPago: condicionVenta === 'Contado' ? medioPago : 'Crédito',
            moneda,
            totalGeneral: totalCalculado,
            saldoPendiente: condicionVenta === 'Contado' ? 0 : totalCalculado,
            recibosVinculados: idsToReconcile,
            enlaceDescargaPdf: parsed.enlaceDescargaPdf || '',
            workspaceId: targetWorkspaceId,
            creator_id: creatorId,
            creator_name: creatorName,
            createdAt: serverTimestamp(),
          };

          const docRef = await addDoc(
            collection(db, 'users', targetWorkspaceId, 'facturas_sifen'),
            firestorePayload
          );
          savedId = docRef.id;

          if (idsToReconcile.length > 0) {
            try {
              await Promise.all(
                idsToReconcile.map((reciboId) =>
                  updateDoc(doc(db, 'recibos_olga', reciboId), {
                    estadoFacturacion: 'facturado',
                    facturaId: docRef.id,
                    facturaNumero: parsed.numeroDocumento || '',
                    facturaCdc: parsed.cdc || '',
                    updatedAt: serverTimestamp(),
                  })
                )
              );
              reconciledReciboNumeros = numsToReconcile;
            } catch (recErr) {
              console.error('Error actualizando recibos vinculados en recibos_olga:', recErr);
            }
          }

          if (idsToReconcile.length > 0) {
            setLinkedReciboIds([]);
            setLinkedReciboNumeros([]);
            onClearPrefill?.();
          }

          onFacturaEmitida(
            {
              id: docRef.id,
              ...firestorePayload,
            },
            idsToReconcile
          );
        } catch (saveErr) {
          console.error('Factura aprobada en SIFEN pero error al guardar en facturas_sifen:', saveErr);
        }
      }

      setEmisionResult({
        ok: isApproved,
        isMock: mockResponse,
        codigoRespuesta: parsed.codigoRespuesta || (isApproved ? '0260' : undefined),
        mensajeRespuesta: parsed.mensajeRespuesta,
        numeroDocumento: parsed.numeroDocumento,
        cdc: parsed.cdc,
        protocolo: parsed.protocolo,
        pdfBase64: parsed.pdfBase64,
        enlaceDescargaPdf: parsed.enlaceDescargaPdf,
        mensajeError: !isApproved
          ? [parsed.mensajeRespuesta, parsed.errorDetalle]
              .filter(Boolean)
              .join(' — ') ||
            `La API respondió HTTP ${response.status} (${response.statusText}).`
          : undefined,
        savedId,
        reconciledReciboNumeros: reconciledReciboNumeros.length > 0 ? reconciledReciboNumeros : undefined,
        totalGeneral: totalCalculado,
        moneda,
        clienteNombre: nombreTrim,
        clienteTelefono: clienteTelefono.trim(),
      });
    } catch (err: any) {
      setEmisionResult({
        ok: false,
        isMock: mockResponse,
        mensajeError:
          err?.message || 'Error de conexión al comunicarse con olga-sifen-api. Verificá tu red.',
        totalGeneral: totalCalculado,
        moneda,
        clienteNombre: nombreTrim,
        clienteTelefono: clienteTelefono.trim(),
      });
    } finally {
      setEmitiendoModo(null);
    }
  };

  const fullPdfHref =
    pdfBlobUrl ||
    (emisionResult?.enlaceDescargaPdf
      ? buildFullSifenPdfUrl(emisionResult.enlaceDescargaPdf)
      : '');
  const hasPdfDisponible = Boolean(
    pdfBlobUrl || emisionResult?.pdfBase64 || emisionResult?.enlaceDescargaPdf
  );

  const esPendienteOPruebasCliente =
    sifenEstado === 'pendiente_config' || (sifenEstado === 'test' && !isSuperAdmin);
  const esModoTestSuperAdmin = sifenEstado === 'test' && isSuperAdmin;
  const emisionRealBloqueada = !(sifenEstado === 'prod' || esModoTestSuperAdmin);

  // Estado 1: 'no_activado' — Softblock comercial elegante (sin bloquear por plan)
  if (sifenEstado === 'no_activado') {
    const tieneDatosPrecargados =
      Boolean(clienteNombre.trim()) ||
      items.some((it) => it.precioUnitario > 0);

    return (
      <div className="space-y-4">
        <div className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="max-w-2xl mx-auto space-y-6">
            <div className="flex flex-col items-start gap-3">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
                <ShieldCheck className="w-4 h-4" />
                <span>Facturación Electrónica SIFEN v150 · Todos los planes</span>
              </div>

              <h3 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Activá la Facturación Electrónica SIFEN en tu cuenta
              </h3>

              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Disponible en todos los planes de O.L.G.A. Te gestionamos todo de principio a fin:
              </p>
            </div>

            {tieneDatosPrecargados && (
              <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
                <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>
                  Ya detectamos los datos de tu presupuesto/cobro
                  {clienteNombre.trim() ? ` (${clienteNombre.trim()})` : ''}. Podés previsualizar cómo quedaría tu factura KuDE de ejemplo ahora mismo.
                </span>
              </div>
            )}

            <ul className="space-y-3 bg-slate-50/80 dark:bg-[#0B0F17] border border-slate-200/80 dark:border-slate-800 rounded-xl p-4 sm:p-5">
              <li className="flex items-start gap-3 text-sm text-slate-700 dark:text-slate-200">
                <span className="w-5 h-5 rounded-full bg-emerald-100 dark:bg-emerald-500/15 border border-emerald-300 dark:border-emerald-500/40 flex items-center justify-center shrink-0 mt-0.5">
                  <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                </span>
                <span>
                  Gestión y emisión de tu <strong className="font-semibold text-slate-900 dark:text-white">Certificado Digital (CODE100)</strong>.
                </span>
              </li>
              <li className="flex items-start gap-3 text-sm text-slate-700 dark:text-slate-200">
                <span className="w-5 h-5 rounded-full bg-emerald-100 dark:bg-emerald-500/15 border border-emerald-300 dark:border-emerald-500/40 flex items-center justify-center shrink-0 mt-0.5">
                  <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                </span>
                <span>
                  Configuración completa ante la <strong className="font-semibold text-slate-900 dark:text-white">DNIT / Marangatu</strong> y numeración correlativa automática.
                </span>
              </li>
              <li className="flex items-start gap-3 text-sm text-slate-700 dark:text-slate-200">
                <span className="w-5 h-5 rounded-full bg-emerald-100 dark:bg-emerald-500/15 border border-emerald-300 dark:border-emerald-500/40 flex items-center justify-center shrink-0 mt-0.5">
                  <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                </span>
                <span>
                  Factura <strong className="font-semibold text-slate-900 dark:text-white">KuDE PDF</strong> con QR oficial y diseño ejecutivo personalizado.
                </span>
              </li>
            </ul>

            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
              <a
                href={SIFEN_WHATSAPP_ACTIVAR_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="h-11 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>Activar por WhatsApp</span>
              </a>

              <button
                type="button"
                disabled={generandoEjemploPdf}
                onClick={() => void handleVerEjemploPdf()}
                className="h-11 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                {generandoEjemploPdf ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Generando vista previa...</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-4 h-4 shrink-0" />
                    <span>Ver vista previa de ejemplo</span>
                  </>
                )}
              </button>
            </div>

            {ejemploPdfUrl && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-500/10">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Factura de ejemplo lista</span>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={ejemploPdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Abrir PDF</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => handleDescargarEjemploPdf()}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Descargar PDF</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Estado 2: 'pendiente_config' o 'test' (para clientes) — Formulario bloqueado con tarjeta limpia ámbar/azul
  if (esPendienteOPruebasCliente) {
    return (
      <div className="bg-white dark:bg-[#121824] border border-amber-300/80 dark:border-blue-500/35 rounded-2xl p-6 sm:p-8 shadow-sm">
        <div className="max-w-2xl mx-auto space-y-5">
          <div className="flex items-start gap-4">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-amber-100 to-blue-100 dark:from-amber-500/15 dark:to-blue-500/20 border border-amber-300/70 dark:border-blue-500/35 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5 text-amber-700 dark:text-amber-300" />
            </div>
            <div className="space-y-2 min-w-0">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 text-blue-700 dark:text-blue-300 text-[11px] font-semibold">
                <FlaskConical className="w-3.5 h-3.5" />
                <span>Activación SIFEN en curso · Validación DNIT</span>
              </div>
              <h3 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-snug">
                Tu Facturación Electrónica está en fase de pruebas y aprobación ante la DNIT. Te avisaremos apenas quede habilitada en Producción.
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Mientras finalizamos la homologación de tu certificado digital CODE100 y timbrado en Producción, podés seguir emitiendo <strong>Recibos de Dinero</strong> y <strong>Presupuestos</strong> con total normalidad.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1 pl-0 sm:pl-15">
            <a
              href={SIFEN_WHATSAPP_CONSULTAR_AVANCE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>Consultar avance por WhatsApp</span>
            </a>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              +595 983 440021
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Bypass SuperAdmin en modo 'test' (en 'prod' NO se muestra ninguna cinta) */}
      {esModoTestSuperAdmin && (
        <div className="px-4 py-2 rounded-xl bg-amber-50/90 dark:bg-amber-500/10 border border-amber-300/80 dark:border-amber-500/30 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200 font-semibold">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>Modo Pruebas (DNIT Test) — Comprobantes sin validez fiscal</span>
          </div>
          <span className="px-2 py-0.5 rounded bg-amber-200/70 dark:bg-amber-500/20 text-[10px] font-bold uppercase tracking-wide">
            Bypass SuperAdmin
          </span>
        </div>
      )}

      {/* Alerta si falta RUC emisor (solo en prod o bypass test SuperAdmin) */}
      {!emisorRuc.trim() && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/35 flex items-start gap-3 text-xs">
          <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-bold text-amber-900 dark:text-amber-200">
              RUC emisor no configurado en tu espacio de trabajo
            </p>
            <p className="text-amber-800 dark:text-amber-300/90 leading-relaxed">
              Para emitir Facturas Electrónicas (SIFEN) necesitás tener vinculado el RUC de tu empresa o escribanía en tu perfil de O.L.G.A. Contactá al administrador para activar tu emisor SIFEN.
            </p>
          </div>
        </div>
      )}

      {/* Tarjeta principal del formulario SIFEN */}
      <div className="bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-6">
        {/* Encabezado interno */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-slate-100 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Emitir Factura Electrónica (SIFEN)</span>
              </h3>
              {emisorRuc.trim() && (
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-300">
                  Emisor RUC: {emisorRuc}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Emisión de Documento Electrónico (KuDE) conectado a DNIT / SIFEN v150.
            </p>
          </div>

          <button
            type="button"
            onClick={() => handleLimpiarFactura()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors cursor-pointer self-start sm:self-auto"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Limpiar</span>
          </button>
        </div>

        {/* Banner de conciliación con recibos vinculados */}
        {linkedReciboIds.length > 0 && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
            <div className="flex items-start gap-2.5 min-w-0">
              <Link2 className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold text-amber-950 dark:text-amber-200">
                  Conciliando {linkedReciboIds.length === 1 ? '1 recibo pendiente' : `${linkedReciboIds.length} recibos pendientes`}:{' '}
                  <span className="font-mono">{linkedReciboNumeros.join(', ')}</span>
                </p>
                <p className="text-[11px] text-amber-800 dark:text-amber-300/90 mt-0.5">
                  Al aprobarse esta Factura Electrónica en SIFEN, {linkedReciboIds.length === 1 ? 'el recibo pasará' : 'estos recibos pasarán'} automáticamente a estado <strong>Facturado</strong> con su número y CDC.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setLinkedReciboIds([]);
                setLinkedReciboNumeros([]);
                onClearPrefill?.();
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-500/20 text-[11px] font-semibold transition-colors cursor-pointer shrink-0 self-start sm:self-auto"
            >
              <X className="w-3.5 h-3.5" />
              <span>Desvincular</span>
            </button>
          </div>
        )}

        {/* 1. Cliente / Otorgante */}
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              1. {etiquetaPagador}
            </label>

            <div className="relative w-full sm:w-72">
              <div className="relative">
                <UserSearch className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={busquedaDirectorio}
                  onFocus={() => setMostrarDropdownDirectorio(true)}
                  onBlur={() => window.setTimeout(() => setMostrarDropdownDirectorio(false), 180)}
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

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-5">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                RUC o Cédula de Identidad *
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={clienteDocumento}
                  onChange={(e) => setClienteDocumento(e.target.value)}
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

            <div className="md:col-span-7">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Razón Social / Nombre *
              </label>
              <input
                type="text"
                value={clienteNombre}
                onChange={(e) => setClienteNombre(e.target.value)}
                placeholder={placeholderPagador}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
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

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-5">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Dirección
              </label>
              <input
                type="text"
                value={clienteDireccion}
                onChange={(e) => setClienteDireccion(e.target.value)}
                placeholder="Ej: Av. España 1234, Asunción"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Teléfono / WhatsApp
              </label>
              <input
                type="text"
                value={clienteTelefono}
                onChange={(e) => setClienteTelefono(e.target.value)}
                placeholder="Ej: 0981 123 456"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>

            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Correo electrónico <span className="text-slate-400">(opcional)</span>
              </label>
              <input
                type="email"
                value={clienteEmail}
                onChange={(e) => setClienteEmail(e.target.value)}
                placeholder="cliente@correo.com"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
          </div>
        </div>

        {/* 2. Condición de Venta, Moneda y Medio de Pago */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3.5">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            2. Condición de venta y forma de pago
          </p>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-start">
            {/* Condición de Venta */}
            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Condición de Venta
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                {(['Contado', 'Crédito'] as const).map((cond) => (
                  <button
                    key={cond}
                    type="button"
                    onClick={() => setCondicionVenta(cond)}
                    className={`py-1.5 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      condicionVenta === cond
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {cond}
                  </button>
                ))}
              </div>
            </div>

            {/* Moneda */}
            <div className="md:col-span-3">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Moneda
              </label>
              <select
                value={moneda}
                onChange={(e) => setMoneda(e.target.value as MonedaSifen)}
                className="w-full h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              >
                <option value="PYG">PYG — Guaraníes (Gs.)</option>
                <option value="USD">USD — Dólares (U$)</option>
                <option value="BRL">BRL — Reales (R$)</option>
              </select>
            </div>

            {/* Medio de pago (solo Contado) */}
            {condicionVenta === 'Contado' ? (
              <div className="md:col-span-5">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  Medio de pago
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {MEDIOS_PAGO_SIFEN.map((mp) => {
                    const Icon = mp.icon;
                    const active = medioPago === mp.id;
                    return (
                      <button
                        key={mp.id}
                        type="button"
                        onClick={() => setMedioPago(mp.id)}
                        className={`h-[38px] px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                            : 'bg-white dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{mp.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="md:col-span-5 flex items-end h-full">
                <div className="w-full px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300">
                  Operación a <strong>Crédito</strong>: se registrará con saldo pendiente igual al Total General para vincular recibos de pago parcial o total.
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 3. Detalle de Ítems (Tabla Dinámica) */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              3. Ítems de la factura
            </p>

            {/* Botones rápidos */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => agregarFilaPreset('Honorarios Profesionales', 10, 'HON')}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                + Honorarios Profesionales
              </button>
              <button
                type="button"
                onClick={() => agregarFilaPreset('Certificación de Firmas', 10, 'CERT')}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                + Certificación de Firmas
              </button>
              <button
                type="button"
                onClick={() => agregarFilaPreset('Escritura Pública', 10, 'ESC')}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                + Escritura Pública
              </button>
              <button
                type="button"
                onClick={() => agregarFilaPreset('', 10, 'ITEM')}
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>Agregar ítem</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-3 min-w-[230px]">Descripción</th>
                  <th className="py-2.5 px-2.5 w-24 text-right">Cantidad</th>
                  <th className="py-2.5 px-2.5 w-40 text-right">
                    Precio Unitario ({MONEDA_SIMBOLO[moneda]})
                  </th>
                  <th className="py-2.5 px-2.5 w-28">IVA</th>
                  <th className="py-2.5 px-3 w-36 text-right">Subtotal</th>
                  <th className="py-2.5 px-2 w-10 text-center" aria-label="Eliminar" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {items.map((item) => {
                  const subtotal =
                    (Number.isFinite(item.cantidad) ? item.cantidad : 0) *
                    (Number.isFinite(item.precioUnitario) ? item.precioUnitario : 0);
                  return (
                    <tr key={item.id} className="bg-white dark:bg-[#121824]">
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          value={item.descripcion}
                          onChange={(e) => actualizarItem(item.id, { descripcion: e.target.value })}
                          placeholder="Descripción del servicio o concepto..."
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                        />
                      </td>
                      <td className="py-2 px-2.5">
                        <input
                          type="number"
                          min={1}
                          step={1}
                          value={item.cantidad}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value));
                            actualizarItem(item.id, { cantidad: Number.isNaN(val) ? 1 : val });
                          }}
                          className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0B0F17] text-xs font-mono text-right tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                        />
                      </td>
                      <td className="py-2 px-2.5">
                        <input
                          type="number"
                          min={0}
                          step={moneda === 'PYG' ? 1000 : 1}
                          value={item.precioUnitario === 0 ? '' : item.precioUnitario}
                          onChange={(e) => {
                            const parsed = e.target.value === '' ? 0 : Number(e.target.value);
                            actualizarItem(item.id, {
                              precioUnitario: Number.isNaN(parsed) || parsed < 0 ? 0 : parsed,
                            });
                          }}
                          placeholder="0"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0B0F17] text-xs font-mono text-right tabular-nums text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                        />
                      </td>
                      <td className="py-2 px-2.5">
                        <select
                          value={item.iva}
                          onChange={(e) =>
                            actualizarItem(item.id, {
                              iva: Number(e.target.value) as TasaIvaSifen,
                            })
                          }
                          className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0B0F17] text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                        >
                          <option value={10}>10%</option>
                          <option value={5}>5%</option>
                          <option value={0}>Exenta</option>
                        </select>
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                        {formatGs(subtotal, moneda)}
                      </td>
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => eliminarItem(item.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors cursor-pointer"
                          title="Eliminar fila"
                          aria-label="Eliminar fila"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* 4. Resumen Automático en Vivo */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 items-stretch">
          <div className="lg:col-span-7 grid grid-cols-3 gap-2.5">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Subtotal Exenta
              </span>
              <span className="block text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {formatGs(resumenTotales.subtotalExenta, moneda)}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Subtotal 5%
              </span>
              <span className="block text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {formatGs(resumenTotales.subtotal5, moneda)}
              </span>
              <span className="block text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                IVA 5%: {formatGs(resumenTotales.iva5, moneda)}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Subtotal 10%
              </span>
              <span className="block text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {formatGs(resumenTotales.subtotal10, moneda)}
              </span>
              <span className="block text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                IVA 10%: {formatGs(resumenTotales.iva10, moneda)}
              </span>
            </div>
          </div>

          <div className="lg:col-span-5 p-3.5 rounded-xl bg-slate-900 dark:bg-slate-950 border border-slate-800 text-white flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>Liquidación total de IVA</span>
              <span className="font-mono font-semibold tabular-nums">
                {formatGs(resumenTotales.totalIva, moneda)}
              </span>
            </div>
            <div className="pt-2 border-t border-slate-800 flex items-baseline justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                TOTAL GENERAL
              </span>
              <span className="text-xl font-bold font-mono tabular-nums text-emerald-400">
                {formatGs(resumenTotales.totalGeneral, moneda)}
              </span>
            </div>
          </div>
        </div>

        {/* Error de validación */}
        {validationError && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/35 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{validationError}</span>
          </div>
        )}

        {/* Botones de emisión */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={emitiendoModo !== null || !emisorRuc.trim()}
            onClick={() => void handleEmitirFacturaSifen(true)}
            className="h-10 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
          >
            {emitiendoModo === 'mock' ? (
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
            disabled={emitiendoModo !== null || !emisorRuc.trim() || emisionRealBloqueada}
            onClick={() => void handleEmitirFacturaSifen(false)}
            title={
              emisionRealBloqueada
                ? 'Emisión real disponible únicamente cuando SIFEN está habilitado en Producción'
                : undefined
            }
            className="h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {emitiendoModo === 'real' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Emitiendo en SIFEN...</span>
              </>
            ) : (
              <>
                <Send className="w-3.5 h-3.5" />
                <span>Emitir Factura Electrónica (SIFEN)</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Tarjeta de resultado de emisión SIFEN */}
      {emisionResult && (
        <div
          className={`rounded-xl border p-5 space-y-4 ${
            emisionResult.ok
              ? 'bg-emerald-50/90 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-500/40'
              : 'bg-red-50/90 dark:bg-red-950/30 border-red-300 dark:border-red-500/40'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              {emisionResult.ok ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h4
                    className={`text-sm font-bold ${
                      emisionResult.ok
                        ? 'text-emerald-950 dark:text-emerald-100'
                        : 'text-red-950 dark:text-red-100'
                    }`}
                  >
                    {emisionResult.ok
                      ? emisionResult.isMock
                        ? 'Vista previa PDF generada (sin envío a SET)'
                        : `Factura Electrónica Aprobada · ${emisionResult.codigoRespuesta || '0260'}`
                      : 'Rechazo / Error en emisión SIFEN'}
                  </h4>
                  {emisionResult.savedId && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-600/15 border border-emerald-500/35 text-[10px] font-semibold text-emerald-800 dark:text-emerald-200">
                      Guardada en historial
                    </span>
                  )}
                  {emisionResult.reconciledReciboNumeros &&
                    emisionResult.reconciledReciboNumeros.length > 0 && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-semibold">
                        {emisionResult.reconciledReciboNumeros.length}{' '}
                        {emisionResult.reconciledReciboNumeros.length === 1
                          ? 'recibo conciliado'
                          : 'recibos conciliados'}
                      </span>
                    )}
                </div>

                {emisionResult.ok ? (
                  <p className="text-xs text-emerald-800 dark:text-emerald-200/90">
                    {emisionResult.mensajeRespuesta ||
                      (emisionResult.isMock
                        ? 'Representación gráfica KuDE lista para revisar antes de emitir a la DNIT.'
                        : 'Documento electrónico aprobado por la SET y registrado en el workspace.')}
                  </p>
                ) : (
                  <p className="text-xs text-red-800 dark:text-red-200 leading-relaxed">
                    {emisionResult.codigoRespuesta ? `[${emisionResult.codigoRespuesta}] ` : ''}
                    {emisionResult.mensajeError}
                  </p>
                )}
              </div>
            </div>
          </div>

          {emisionResult.ok && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 bg-white/80 dark:bg-black/35 border border-emerald-200 dark:border-emerald-500/25 rounded-xl p-3 text-xs font-mono">
              <div>
                <span className="block text-[10px] font-sans font-semibold uppercase text-slate-500 dark:text-slate-400">
                  Nº de Factura
                </span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {emisionResult.numeroDocumento || '—'}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-sans font-semibold uppercase text-slate-500 dark:text-slate-400">
                  Protocolo
                </span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {emisionResult.protocolo || '—'}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-sans font-semibold uppercase text-slate-500 dark:text-slate-400">
                  CDC
                </span>
                <span className="font-bold text-emerald-700 dark:text-emerald-300 break-all text-[11px]">
                  {emisionResult.cdc || '—'}
                </span>
              </div>
            </div>
          )}

          {hasPdfDisponible && (
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {fullPdfHref && (
                <a
                  href={fullPdfHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-2 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Ver Factura PDF (KuDE)</span>
                </a>
              )}

              <button
                type="button"
                onClick={() => handleDescargarPdfResultado()}
                className="h-10 px-4 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Descargar PDF</span>
              </button>

              <a
                href={buildWhatsappFacturaHref({
                  emisorNombre,
                  clienteNombre: emisionResult.clienteNombre,
                  clienteTelefono: emisionResult.clienteTelefono,
                  numeroDocumento: emisionResult.numeroDocumento,
                  cdc: emisionResult.cdc,
                  totalGeneral: emisionResult.totalGeneral,
                  moneda: emisionResult.moneda,
                  condicionVenta,
                })}
                target="_blank"
                rel="noopener noreferrer"
                className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Enviar por WhatsApp</span>
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default FacturaElectronicaSifenPanel;
