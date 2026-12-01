export type TipoPersona = 'física' | 'jurídica';
export type TipoDocumento = 'CI' | 'RUC';
export type TipoNegociacion = 'entrega_refuerzo_cuota' | 'cuotas_corridas' | 'cuotas_refuerzos' | 'entrega_cuotas';
export type TipoCronogramaItem = 'cuota' | 'refuerzo';

export interface Persona {
  id: string;
  tipo_persona: TipoPersona;
  nombre: string;
  apellido?: string; // Solo personas físicas
  nombre_o_razon_social?: string;
  tipo_documento: TipoDocumento;
  nro_documento: string; // Debe ser único en el sistema
  documento_numero?: string;
  telefono: string;
  email: string;
  domicilio: string;
  representante_id?: string; // ID de otra persona (física) que actúa como representante legal
  representanteLegal?: string; // "No aplica" (Física) o "Sin Asignar" / "Asignado" (Jurídica)
  responsable?: string | null; // Responsable asignado explícitamente o null
  userId?: string;
  ownedByWorkspace?: string;
  creator_id?: string;
  createdBy?: string;
  creator_name?: string;
  creator_role?: string;
  created_at?: string;
  fechaCreacion?: any;
  fechaActualizacion?: any;
  origen?: 'MANUAL' | 'DNIT' | 'Presupuesto' | string;
  notas_notariales?: string;
}

export interface PaymentScheduleItem {
  id: string;
  pagare_id: string;
  tipo: TipoCronogramaItem;
  fecha_pag: string; // YYYY-MM-DD
  monto: number;
  numero_cuota: string; // e.g. "1", "2", "R1", "R2"
  estado?: 'cobrado' | 'pendiente';
  pagado?: boolean;
  fecha_cobro?: string;
  texto_personalizado?: string;
  textoPersonalizado?: string;
  textoCuerpo?: string;
  contenido?: string;
  ciudad?: string;
  ciudadEmision?: string;
  ciudad_emision?: string;
  tasaInteres?: string;
  tasa_interes?: string;
  interesPersonalizado?: string;
}

export interface Pagare {
  status?: string;
  anuladoAt?: string;
  id: string;
  correlativo: number; // Auto Incremental
  certificado_firmas_nro: string; // 9 digitos
  tipo_negociacion: TipoNegociacion;
  moneda: string; // Código de moneda p.ej. PYG, USD
  valor_total: number;
  frecuencia_id: string;
  fecha_primer_pago: string; // YYYY-MM-DD
  tasaInteres?: string;
  tasa_interes?: string;
  interesPersonalizado?: string;
  ciudad?: string;
  ciudad_emision?: string;
  ciudadEmision?: string;
  fechaLugarEmision?: string;
  clausulaPenal?: string;
  moraAutomatica?: string;
  dispensaProtesto?: string;
  texto_personalizado?: string;
  textoPersonalizado?: string;
  textoCuerpo?: string;
  contenido?: string;
  textosCuotas?: string[] | { [key: string]: string };

  // Entrega inicial (solo si tipo_negociacion incluye entrega)
  entrega_inicial: number;
  fecha_entrega_inicial: string; // YYYY-MM-DD
  concepto_entrega_inicial: string;

  // Personas involucradas
  acreedor_id?: string;
  acreedor_nombre_raw?: string;
  acreedor_documento_raw?: string;
  acreedor_domicilio_raw?: string;
  acreedor_origen?: 'MANUAL' | 'DNIT';
  
  deudor_id?: string;
  deudor_nombre_raw?: string;
  deudor_documento_raw?: string;
  deudor_domicilio_raw?: string;
  deudor_origen?: 'MANUAL' | 'DNIT';

  codeudor1_id?: string;
  codeudor1_nombre_raw?: string;
  codeudor1_documento_raw?: string;
  codeudor1_domicilio_raw?: string;
  codeudor1_origen?: 'MANUAL' | 'DNIT';

  codeudor2_id?: string;
  codeudor2_nombre_raw?: string;
  codeudor2_documento_raw?: string;
  codeudor2_domicilio_raw?: string;
  codeudor2_origen?: 'MANUAL' | 'DNIT';

  // Cronograma de pagos
  cronograma: PaymentScheduleItem[];

  // Estado
  estado?: 'Pendiente' | 'Cobrado' | 'Vencido' | 'Anulado';

  // Metadatos
  created_at: string;
  userId?: string;
  creator_id?: string;
  createdBy?: string;
  creator_name?: string;
  fechaCreacion?: any;
  creator_role?: 'admin' | 'usuario' | 'operador' | 'titular' | string;
}

export interface KnowledgeDoc {
  id: string;
  name: string;
  type: string;
  size: number;
  uploadedAt: string;
  content: string;
  storageUrl?: string; // Firebase storage download URL
  userId?: string;
}

export interface EscribaniaConfig {
  nombre: string;
  nro_registro: string; // Matrícula o identificador oficial
  direccion: string;
  ciudad?: string;
  localidad: string;
  telefono: string;
  email: string;
  sitio_web?: string;
  logoUrl?: string; // Opcional, data URI o link
}

export interface MonedaConfig {
  codigo: string; // p.ej. PYG
  nombre: string; // Guaraníes
  simbolo: string; // Gs.
  activa: boolean;
  orden: number;
}

export interface FrecuenciaConfig {
  id: string;
  nombre: string; // Mensual, Semanal, etc.
  intervalo_dias: number; // 30, 7, etc.
  descripcion: string; // Ayuda contextual
  activa: boolean;
  orden: number;
}

export interface PDFConfig {
  mostrar_pie: boolean;
  contenido_pie: string;
}

export interface GlobalConfig {
  escribania: EscribaniaConfig;
  monedas: MonedaConfig[];
  frecuencias: FrecuenciaConfig[];
  anio_serie: number;
  pdf: PDFConfig;
}

export function formatCurrencyValue(value: number | string | undefined | null, moneda: string = 'PYG'): string {
  if (value === undefined || value === null) return '0';
  const numValue = typeof value === 'string' ? parseFloat(value) : value;
  if (isNaN(numValue)) return '0';

  if (moneda === 'PYG') {
    return new Intl.NumberFormat('es-PY', { minimumFractionDigits: 0 }).format(numValue);
  } else if (moneda === 'BRL') {
    return new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(numValue);
  } else {
    return new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(numValue);
  }
}

/**
 * Función notarial estricta para formato limpio de Documentos de Identidad (Cédulas y RUC).
 * - Elimina por completo los puntos de separación de miles en los números enteros (ej. '1.234.567' -> '1234567').
 * - Mantiene de forma limpia y estructurada los RUCs con su número base seguido de un guion y su dígito verificador (ej. '80012345-6' o '80.012.345-6' -> '80012345-6'), sin puntos intermedios en ninguna parte.
 */
export function formatDocClean(doc: string | number | null | undefined): string {
  if (doc === null || doc === undefined) return '';
  const str = String(doc).trim();
  if (!str) return '';

  if (str.includes('-')) {
    const parts = str.split('-');
    const base = parts[0].replace(/[^0-9]/g, '');
    const dv = parts.slice(1).join('').replace(/[^0-9a-zA-Z]/g, '');
    return dv ? `${base}-${dv}` : base;
  }

  return str.replace(/\./g, '').trim();
}

export type TipoJuicioExpediente =
  | 'Ordinario'
  | 'Ejecutivo'
  | 'Laboral'
  | 'Niñez y Adolescencia'
  | 'Penal'
  | 'Sucesorio'
  | 'Otro';

export type RolParteExpediente = 'Demandado' | 'Actor / Demandante' | 'Tercero';

export type EstadoExpediente =
  | 'En trámite'
  | 'Pendiente de contestación'
  | 'Período probatorio'
  | 'Autos para sentencia'
  | 'Finalizado';

export type TipoPlazoProcesal = 'plazo_legal' | 'impulso';

export interface PlazoProcesal {
  id: string;
  titulo: string;
  fechaVencimiento: string; // YYYY-MM-DD
  diasPlazo: number;
  completado: boolean;
  completadoEn?: string | null;
  tipo: TipoPlazoProcesal;
}

export interface ExpedienteAnalisisIA {
  caratula?: string;
  nroExpediente?: string;
  anio?: string;
  juzgado?: string;
  tipoJuicio?: TipoJuicioExpediente;
  rolParteSugerido?: RolParteExpediente;
  resumenHechos: string;
  fundamentoCPC?: string;
  plazoPrincipal?: {
    titulo: string;
    diasPlazo: number;
    fechaVencimiento: string;
    tipo: TipoPlazoProcesal;
  } | null;
  impulsosSugeridos?: Array<{
    titulo: string;
    diasPlazo: number;
    fechaVencimiento: string;
    tipo: TipoPlazoProcesal;
  }>;
  analizadoAt?: string;
  archivoNombre?: string;
}

export type OrigenDocumentoExpediente = 'Adversa' | 'Propia' | 'Juzgado' | 'General';

export interface ExpedienteDocumentoMemoria {
  id: string;
  archivoNombre: string;
  tipoActo?: string;
  parteOrigen?: OrigenDocumentoExpediente;
  resumenHechos: string;
  fundamentoCPC?: string;
  analizadoAt: string;
}

export type FueroExpediente =
  | 'Civil'
  | 'Penal'
  | 'Laboral'
  | 'Niñez'
  | 'Contencioso';

export type TipoActuacionExpediente =
  | 'Demanda'
  | 'Contestación'
  | 'Providencia'
  | 'Sentencia'
  | 'Carpeta Fiscal'
  | 'ESCRITO PROPIO'
  | 'Otro';

export interface RadiografiaPlazoSugerido {
  aplicaPlazo: boolean;
  dias?: number;
  descripcion?: string;
  titulo: string;
  diasPlazo: number;
  tipoComputo: 'habiles' | 'corridos';
  fechaVencimiento: string; // YYYY-MM-DD
  fundamentoLegal: string;
}

export interface RadiografiaActuacionIA {
  tipoActuacion?: TipoActuacionExpediente;
  fechaNotificacion?: string; // YYYY-MM-DD
  notaResumen?: string;
  resumenEjecutivo: string;
  puntosFuertes?: string[];
  puntosFortaleza: string[];
  falenciasContraparte: string[];
  plazoSugerido: RadiografiaPlazoSugerido | null;
  generadaAt: string;
}

export interface ActuacionExpediente {
  id: string;
  expedienteId: string;
  userId: string;
  ownedByWorkspace?: string;
  tipoActuacion: TipoActuacionExpediente;
  fechaNotificacion: string; // YYYY-MM-DD
  nota?: string;
  notaResumen?: string;
  archivoNombre: string;
  archivoTipo?: string;
  archivoSize?: number;
  archivoUrl?: string;
  storagePath?: string;
  almacenamiento: 'firebase_storage' | 'firestore_ref' | 'referencia';
  escritoId?: string;
  escritoTexto?: string;
  radiografiaIA?: RadiografiaActuacionIA | null;
  estadoAnalisis?: 'analizando' | 'pendiente' | 'completado' | 'error';
  errorAnalisis?: string;
  radiografiaEstado?: 'pendiente' | 'completada' | 'error';
  radiografiaError?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ChatExpedienteMessage {
  id: string;
  expedienteId: string;
  userId: string;
  ownedByWorkspace?: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface Expediente {
  id: string;
  userId: string;
  ownedByWorkspace: string;
  caratula: string;
  nroExpediente: string;
  anio: string;
  juzgado: string;
  fuero?: FueroExpediente;
  tipoJuicio: TipoJuicioExpediente;
  rolParte: RolParteExpediente;
  estado: EstadoExpediente;
  plazos: PlazoProcesal[];
  ultimoAnalisisIA?: ExpedienteAnalisisIA | null;
  historialDocumentos?: ExpedienteDocumentoMemoria[];
  notas?: string;
  clienteNombre?: string;
  clienteId?: string;
  createdAt: string;
  updatedAt: string;
  creator_id?: string;
  creator_name?: string;
  anulado?: boolean;
  eliminado?: boolean;
}


