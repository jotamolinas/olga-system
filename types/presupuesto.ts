// ============================================================================
// MÓDULO NOTARIAL O.L.G.A. - PRESUPUESTOS Y FACTURACIÓN (PARTE 1)
// Definiciones de Tipos, Interfaces y Estados Base React
// ============================================================================

export type CondicionVenta = 'Contado' | 'Crédito';
export type TipoComprobante = 'Presupuesto' | 'Factura';
export type TipoIvaNotarial = 'exenta' | '5' | '10';
export type GrupoPresupuesto = 'tasas_judiciales' | 'gastos_administrativos' | 'honorarios';

export type CategoriaTasaReembolso = 
  | 'judicial' 
  | 'hipoteca' 
  | 'municipal' 
  | 'especial' 
  | 'automotor' 
  | 'otro';

/**
 * 1. DATOS DEL ENCABEZADO
 * Contiene la información fiscal, identificación del cliente y concepto de la operación notarial.
 */
export interface EncabezadoFacturaPresupuesto {
  tipoComprobante: TipoComprobante;
  numeroComprobante: string;         // Ej: "001-001-0000452" o "PRES-2026-0089"
  timbrado: string;                  // Timbrado fiscal SET/DNIT (Ej: "16894321")
  fechaEmision: string;              // Formato YYYY-MM-DD
  fechaVencimientoValidez: string;   // Vencimiento de timbrado o validez de presupuesto
  condicionVenta: CondicionVenta;
  clienteNombre: string;             // Razón social o nombres y apellidos completos
  clienteRucCI: string;              // Cédula o RUC con dígito verificador
  clienteTelefono: string;
  clienteDireccion: string;
  clienteEmail?: string;
  conceptoGeneral: string;           // Ej: "Escritura de Transferencia de Inmueble e Hipoteca"
  localidad: string;                 // Ej: "Asunción", "Ciudad del Este"
}

/**
 * 1.1 CONFIGURACIÓN DINÁMICA DE MEMBRETE INSTITUCIONAL (MULTI-USUARIO)
 * Permite que cada escribano/notario configure de forma independiente sus datos institucionales.
 */
export interface MembreteEscribaniaConfig {
  nombreNotario: string;           // Nombre y Apellido del Notario / Escribano Público
  registroNotarial: string;        // Número de Registro Notarial (Ej. Reg. Nº 1.292)
  nombreEscribania?: string;       // Nombre de la escribanía o firma (Ej. Escribanía Molinas & Asociados)
  direccion: string;               // Dirección comercial / sede
  ciudad?: string;                 // Ciudad de la sede notarial
  telefono: string;                // Teléfono de contacto
  email: string;                   // Correo electrónico institucional
  ruc: string;                     // RUC de la escribanía / notario
  timbradoNumero: string;          // Nº de Timbrado SET/DNIT
  timbradoVigenciaInicio: string;  // Inicio de Vigencia (YYYY-MM-DD)
  timbradoVigenciaFin: string;     // Fin de Vigencia (YYYY-MM-DD)
  logoUrl?: string | null;         // Logo o insignia notarial
  membreteConfigurado?: boolean;   // Indica si el usuario guardó explícitamente su membrete
}

export const MEMBRETE_DEFAULT: MembreteEscribaniaConfig = {
  nombreNotario: '',
  registroNotarial: '',
  nombreEscribania: '',
  direccion: '',
  ciudad: '',
  telefono: '',
  email: '',
  ruc: '',
  timbradoNumero: '',
  timbradoVigenciaInicio: '',
  timbradoVigenciaFin: '',
  logoUrl: null,
  membreteConfigurado: false,
};

const VALORES_EJEMPLO_LEGACY = new Set([
  'Esc. Sandra Molinas',
  'Sandra Molinas',
  'Reg. Nº 1.292',
  '1292',
  'Reg. 1292',
  'Registro Notarial N° 742 - Asunción',
  'Escribanía Notarial Sandra Molinas & Asociados',
  'Escribanía Pública Molinas & Asociados',
  'Escribanía Molinas',
  'Escribanía Notarial Titular',
  'Escribanía Notarial',
  'Escribanía Pública',
  'Escribanía Titular',
  'Mi Escribanía',
  'Avda. Carlos Antonio López 450 c/ Colón, Asunción',
  'Avda. Carlos Antonio López 450, Asunción',
  'Avda. Carlos Antonio López 450',
  'Asunción, República del Paraguay',
  '+595 21 445 000 / +595 981 123 456',
  '+595 21 445 000',
  '+595 21 000-000',
  '+595 981 123 456',
  'contacto@escribaniamolinas.com.py',
  'notaria@olgatech.com.py',
  '80012345-6',
  '80012345',
  '80098765-4',
  '80098765',
  '16894321',
  '2026-01-01',
  '2026-12-31',
]);

export const limpiarValorEjemplo = (val?: string | null): string => {
  if (!val) return '';
  const trimmed = String(val).trim();
  return VALORES_EJEMPLO_LEGACY.has(trimmed) ? '' : trimmed;
};

export const getMembreteStorageKey = (userId?: string | null): string => {
  if (userId && String(userId).trim().length > 0) {
    return `olga_escribania_membrete_${String(userId).trim()}`;
  }
  return 'olga_escribania_membrete_default';
};

export const cargarMembreteUsuario = (userId?: string | null): MembreteEscribaniaConfig => {
  try {
    const key = getMembreteStorageKey(userId);
    const data = localStorage.getItem(key);
    if (data) {
      const parsed = JSON.parse(data);
      if (!parsed.membreteConfigurado) {
        return MEMBRETE_DEFAULT;
      }
      return {
        ...MEMBRETE_DEFAULT,
        ...parsed,
        nombreNotario: limpiarValorEjemplo(parsed.nombreNotario),
        registroNotarial: limpiarValorEjemplo(parsed.registroNotarial),
        nombreEscribania: limpiarValorEjemplo(parsed.nombreEscribania),
        direccion: limpiarValorEjemplo(parsed.direccion),
        ciudad: limpiarValorEjemplo(parsed.ciudad),
        telefono: limpiarValorEjemplo(parsed.telefono),
        email: limpiarValorEjemplo(parsed.email),
        ruc: limpiarValorEjemplo(parsed.ruc),
        timbradoNumero: limpiarValorEjemplo(parsed.timbradoNumero),
        timbradoVigenciaInicio: limpiarValorEjemplo(parsed.timbradoVigenciaInicio),
        timbradoVigenciaFin: limpiarValorEjemplo(parsed.timbradoVigenciaFin),
        membreteConfigurado: true,
      };
    }
  } catch (err) {
    console.warn('Error al cargar membrete de escribanía:', err);
  }
  return MEMBRETE_DEFAULT;
};

export const guardarMembreteUsuario = (
  config: MembreteEscribaniaConfig,
  userId?: string | null
): void => {
  try {
    const key = getMembreteStorageKey(userId);
    localStorage.setItem(key, JSON.stringify(config));
    // Sincronización reactiva inmediata entre pestañas/vistas
    window.dispatchEvent(
      new CustomEvent('olga_escribania_updated', {
        detail: { userId: userId || 'default', config },
      })
    );
  } catch (err) {
    console.error('Error al guardar membrete de escribanía:', err);
  }
};

/**
 * 2. ESTRUCTURA PARA GRUPO 1: TASAS JUDICIALES (`tasas_judiciales`)
 * Desembolsos oficiales efectuados por el notario por cuenta y orden del cliente.
 * Suelen ser no computables para IVA o exentos según la normativa notarial paraguaya.
 */
export interface ItemTasaReembolso {
  id: string;
  grupo?: GrupoPresupuesto;          // Explícito: 'tasas_judiciales'
  categoria: CategoriaTasaReembolso;
  descripcion: string;
  monto: number;
  tipoIva: TipoIvaNotarial;
  activo: boolean;                   // Permite incluir/excluir en el cálculo y visualización
  numeroComprobantePago?: string;    // Nro de recibo o boleta de pago judicial/municipal
  observacion?: string;
}

export type CategoriaServicioNotarial = 'honorario' | 'gasto';
export type TipoDescuentoHonorarios = 'porcentaje' | 'monto';

export interface ConfigDescuentoHonorarios {
  tipo: TipoDescuentoHonorarios;
  valor: number;
}

/**
 * 3. ESTRUCTURA PARA GRUPOS 2 Y 3: GASTOS ADMINISTRATIVOS (`gastos_administrativos`) Y HONORARIOS (`honorarios`)
 * Cada ítem persiste y se renderiza estrictamente según su `grupo` explícito.
 */
export interface ItemServicioHonorario {
  id: string;
  grupo?: GrupoPresupuesto;          // Explícito: 'gastos_administrativos' | 'honorarios'
  codigoConcepto?: string;           // Código de referencia (ej: 'HON-ESC', 'CERT-DOM')
  categoriaServicio?: CategoriaServicioNotarial; // 'honorario' (descontable) vs 'gasto' (no descontable)
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  tipoIva: TipoIvaNotarial;
  montoExento: number;
  montoIva5: number;
  montoIva10: number;
  total: number;
  activo: boolean;                   // Habilitar o deshabilitar cada ítem individualmente
  esPersonalizado?: boolean;         // true si es un renglón dinámico agregado por el usuario
}

/**
 * 4. RESUMEN DE TOTALES Y LIQUIDACIÓN TRIBUTARIA POR LOS 3 GRUPOS
 */
export interface LiquidacionPresupuestoFactura {
  subtotalTasasReembolso: number;            // Grupo 1: Tasas Judiciales (Exentas)
  subtotalGastosAdministrativos: number;     // Grupo 2: Gastos Administrativos
  subtotalHonorariosBruto: number;           // Grupo 3: Honorarios (Bruto)
  descuentoAplicado: number;                 // Descuento aplicable únicamente sobre Honorarios
  honorariosNetos: number;                   // Grupo 3: Honorarios (Neto)
  subtotalGastosMaterialesServicios: number; // Alias compatible (= subtotalGastosAdministrativos)
  subtotalGastosMaterialesTasas: number;     // Tasas + Gastos Administrativos
  gastosExentas: number;
  gastos5: number;
  gastos10: number;
  iva5Gastos: number;
  iva10Gastos: number;
  totalIvaGastos: number;
  honorariosExentasNeto: number;
  honorarios5Neto: number;
  honorarios10Neto: number;
  iva5Honorarios: number;
  iva10Honorarios: number;
  totalIvaHonorarios: number;
  subtotalServiciosExentas: number;          // Exentas de Gastos + Honorarios Netos
  subtotalServicios5: number;                // Gravadas 5% de Gastos + Honorarios Netos
  subtotalServicios10: number;               // Gravadas 10% de Gastos + Honorarios Netos
  totalVentaServicios: number;               // Gastos Administrativos + Honorarios Netos
  iva5: number;
  iva10: number;
  totalIvaLiquidado: number;
  totalGeneralOperacion: number;             // Grupo 1 + Grupo 2 + Grupo 3 (Neto)
  totalLetras: string;
}

/**
 * 5. ESTADO GLOBAL COMPLETO DEL MÓDULO
 */
export interface EstadoModuloPresupuestoFactura {
  encabezado: EncabezadoFacturaPresupuesto;
  tasasReembolso: ItemTasaReembolso[];
  gastosAdministrativos?: ItemServicioHonorario[];
  honorarios?: ItemServicioHonorario[];
  serviciosHonorarios: ItemServicioHonorario[];
  observacionesGenerales: string;
}

// ============================================================================
// CONSTANTES OFICIALES DE REFERENCIA 2026 — ESCRIBANÍA (PARAGUAY)
// ============================================================================

/** Jornal Mínimo 2026 (Decreto P.E. N.º 6225/2026) */
export const JORNAL_MINIMO_2026 = 117077;

/** Ley 1307/87 — Base de cálculo sobre Jornal Mínimo 2026 */
export const LEY_1307_87_VALORES_2026 = {
  gastosAdminCapital: JORNAL_MINIMO_2026 * 5,  // 585.385 Gs. (5 jornales)
  gastosAdminInterior: JORNAL_MINIMO_2026 * 6, // 702.462 Gs. (6 jornales)
  certificacionFirma: JORNAL_MINIMO_2026 * 3,  // 351.231 Gs. (3 jornales)
  tramiteInscripcion: JORNAL_MINIMO_2026 * 2,  // 234.154 Gs. (2 jornales)
} as const;

/** Registro Unificado Nacional (RUN — Ley N.º 7424/2025 y Guía SIJ Oct/2026) */
export const TASA_INSCRIPCION_RUN_ALICUOTA = 0.0085; // 0,85% sobre max(operación, valor fiscal)

/** Materiales Notariales CSJ (Res. CSJ 381/2026) */
export const MATERIALES_NOTARIALES_CSJ_2026 = {
  hojaProtocoloUnitario: 2100,
  hojaProtocoloCuadernillo10: 21000,
  hojaSeguridadUnitario: 3900,
  hojaSeguridadCuadernillo10: 39000,
  libroRegistroFirmas: 70000,
} as const;

/**
 * Clasifica si un ítem corresponde a Honorarios Profesionales (`honorarios`)
 * o a Gastos Administrativos (`gastos_administrativos`).
 * Respeta SIEMPRE el campo explícito `grupo` antes de cualquier heurística legacy.
 */
export const esItemHonorarioProfesional = (item: ItemServicioHonorario): boolean => {
  if (item.grupo === 'honorarios') return true;
  if (item.grupo === 'gastos_administrativos' || item.grupo === 'tasas_judiciales') return false;
  if (item.categoriaServicio === 'honorario') return true;
  if (item.categoriaServicio === 'gasto') return false;

  const id = String(item.id || '').toLowerCase();
  const cod = String(item.codigoConcepto || '').toUpperCase();
  const desc = String(item.descripcion || '').toLowerCase();

  if (
    id === 'srv-honorarios-prof' ||
    id === 'srv-cert-firmas' ||
    id.startsWith('srv-honorario-') ||
    cod === 'HON-PROF' ||
    cod === 'HON-CERT' ||
    cod === 'HON-IA'
  ) {
    return true;
  }

  if (
    id.startsWith('srv-gastos') ||
    id.startsWith('srv-gasto-') ||
    id.startsWith('srv-mat-') ||
    id.startsWith('srv-cert-dom') ||
    id.startsWith('srv-cert-anot') ||
    id.startsWith('srv-cert-vig') ||
    id.startsWith('srv-fiscalizacion') ||
    id.startsWith('srv-catastral') ||
    id.startsWith('srv-registro') ||
    id.startsWith('srv-inscripcion') ||
    id.startsWith('srv-gestion') ||
    id.startsWith('srv-ande') ||
    id.startsWith('srv-expedicion') ||
    cod.startsWith('GAST') ||
    cod.startsWith('MAT-') ||
    cod.startsWith('RUN-') ||
    cod.startsWith('SNC') ||
    cod.startsWith('DGRP') ||
    cod.startsWith('INSC') ||
    cod.startsWith('CERT-') ||
    cod.startsWith('GEST') ||
    cod.startsWith('SERV-PUB') ||
    cod.startsWith('EXP-')
  ) {
    return false;
  }

  if (
    desc.includes('gasto') ||
    desc.includes('hoja de protocolo') ||
    desc.includes('hoja de seguridad') ||
    desc.includes('libro de registro') ||
    desc.includes('sellado notarial') ||
    desc.includes('formulario') ||
    desc.includes('fiscalización') ||
    desc.includes('fiscalizacion') ||
    desc.includes('trámite de inscripción') ||
    desc.includes('tramite de inscripcion') ||
    desc.includes('certificado único') ||
    desc.includes('certificado unico') ||
    desc.includes('certificado catastral') ||
    desc.includes('certificado de') ||
    desc.includes('diligenciamiento') ||
    desc.includes('tasa ') ||
    desc.includes('tasas ') ||
    desc.includes('impuesto') ||
    desc.includes('constancia') ||
    desc.includes('expedición') ||
    desc.includes('expedicion')
  ) {
    return false;
  }

  if (desc.includes('honorario') || desc.includes('certificación de firma') || desc.includes('certificacion de firma')) {
    return true;
  }

  return false;
};

/**
 * Normaliza un ítem asegurando su `grupo` explícito e importes coherentes.
 */
export const normalizarItemConGrupo = (
  item: ItemServicioHonorario,
  grupoForzado: 'gastos_administrativos' | 'honorarios'
): ItemServicioHonorario => {
  const cantidad = Math.max(1, Number(item.cantidad) || 1);
  const precioUnitario = Math.max(0, Number(item.precioUnitario) || 0);
  const total = cantidad * precioUnitario;
  const tipoIva: TipoIvaNotarial =
    item.tipoIva === 'exenta' ? 'exenta' : item.tipoIva === '5' ? '5' : '10';
  return {
    ...item,
    grupo: grupoForzado,
    categoriaServicio: grupoForzado === 'honorarios' ? 'honorario' : 'gasto',
    cantidad,
    precioUnitario,
    tipoIva,
    total,
    montoExento: tipoIva === 'exenta' ? total : 0,
    montoIva5: tipoIva === '5' ? total : 0,
    montoIva10: tipoIva === '10' ? total : 0,
    activo: Boolean(item.activo),
  };
};

/**
 * Particiona de forma determinista ítems legacy (`servicios`) o ya separados
 * en los dos arreglos independientes: `gastosAdministrativos` y `honorarios`,
 * sin duplicar IDs ni mezclar filas entre secciones.
 */
export const particionarServiciosPorGrupo = (
  serviciosLegacy?: ItemServicioHonorario[] | null,
  gastosGuardados?: ItemServicioHonorario[] | null,
  honorariosGuardados?: ItemServicioHonorario[] | null
): {
  gastosAdministrativos: ItemServicioHonorario[];
  honorarios: ItemServicioHonorario[];
} => {
  const gastos: ItemServicioHonorario[] = [];
  const honorarios: ItemServicioHonorario[] = [];
  const idsUsados = new Set<string>();

  const tieneSeparados = Array.isArray(gastosGuardados) || Array.isArray(honorariosGuardados);

  if (tieneSeparados) {
    if (Array.isArray(honorariosGuardados)) {
      honorariosGuardados.forEach((item) => {
        if (!item || !item.id || idsUsados.has(item.id)) return;
        if (item.grupo && item.grupo !== 'honorarios') return;
        idsUsados.add(item.id);
        honorarios.push(normalizarItemConGrupo(item, 'honorarios'));
      });
    }
    if (Array.isArray(gastosGuardados)) {
      gastosGuardados.forEach((item) => {
        if (!item || !item.id || idsUsados.has(item.id)) return;
        if (item.grupo && item.grupo !== 'gastos_administrativos') return;
        idsUsados.add(item.id);
        gastos.push(normalizarItemConGrupo(item, 'gastos_administrativos'));
      });
    }
    return { gastosAdministrativos: gastos, honorarios };
  }

  if (Array.isArray(serviciosLegacy)) {
    serviciosLegacy.forEach((item) => {
      if (!item || !item.id || idsUsados.has(item.id)) return;
      idsUsados.add(item.id);
      if (esItemHonorarioProfesional(item)) {
        honorarios.push(normalizarItemConGrupo(item, 'honorarios'));
      } else {
        gastos.push(normalizarItemConGrupo(item, 'gastos_administrativos'));
      }
    });
  }

  return { gastosAdministrativos: gastos, honorarios };
};

/**
 * Calcula el siguiente número correlativo PRES-XXXX a partir de presupuestos guardados.
 */
export const calcularSiguienteNumeroPresupuesto = (
  presupuestos: Array<{ numeroComprobante?: string | null }>
): string => {
  let maxNum = 0;
  if (Array.isArray(presupuestos)) {
    presupuestos.forEach((p) => {
      const raw = String(p?.numeroComprobante || '').trim();
      const match = /^PRES-(\d+)$/i.exec(raw);
      if (match) {
        const parsed = parseInt(match[1], 10);
        if (Number.isFinite(parsed) && parsed > maxNum) {
          maxNum = parsed;
        }
      }
    });
  }
  return `PRES-${String(maxNum + 1).padStart(4, '0')}`;
};

// ============================================================================
// LEYENDA DE VALIDEZ Y VARIACIÓN OFICIAL (ESCRIBANÍA)
// ============================================================================

export const OBSERVACIONES_ESCRIBANIA_DEFAULT =
  'Validez del presupuesto: 30 días a partir de la fecha de emisión. Los importes correspondientes a Tasas Judiciales, Gastos Administrativos, Aranceles del RUN, Impuestos Municipales y Honorarios están sujetos a variación según la cotización del Dólar, el Jornal Mínimo vigente y el Avalúo Fiscal oficial.';

export const OBSERVACIONES_ESCRIBANIA_LEGACY_DEFAULTS = new Set([
  'Validez del presupuesto: 30 días a partir de la fecha de emisión. Los importes correspondientes a Tasas Judiciales, Aranceles del RUN e Impuestos Municipales se basan en las liquidaciones oficiales vigentes (Normativa 2026) y están sujetos a variaciones tributarias.',
  'Validez del presupuesto: 30 días a partir de la fecha de emisión. Los montos de tasas judiciales y registros quedan sujetos a variaciones arancelarias oficiales.',
]);

// ============================================================================
// VALORES INICIALES POR DEFECTO PARA ESCRIBANÍA (PARAGUAY 2026) — 3 GRUPOS
// ============================================================================

/** GRUPO 1: TASAS JUDICIALES (`tasas_judiciales`) */
export const ITEMS_TASAS_REEMBOLSO_BASE: ItemTasaReembolso[] = [
  {
    id: 'tasa-jud-venta',
    grupo: 'tasas_judiciales',
    categoria: 'judicial',
    descripcion: 'Tasas Judiciales de Venta',
    monto: 0,
    tipoIva: 'exenta',
    activo: false,
  },
  {
    id: 'tasa-jud-prenda',
    grupo: 'tasas_judiciales',
    categoria: 'hipoteca',
    descripcion: 'Tasas Judiciales de Prenda',
    monto: 0,
    tipoIva: 'exenta',
    activo: false,
  },
  {
    id: 'tasa-jud-hipoteca',
    grupo: 'tasas_judiciales',
    categoria: 'hipoteca',
    descripcion: 'Tasas Judiciales de Hipoteca',
    monto: 0,
    tipoIva: 'exenta',
    activo: false,
  },
  {
    id: 'tasa-imp-asuncion',
    grupo: 'tasas_judiciales',
    categoria: 'municipal',
    descripcion: 'Tasas Impuesto a la Transferencia (Mun. Asunción)',
    monto: 0,
    tipoIva: 'exenta',
    activo: false,
  },
  {
    id: 'tasa-imp-opaci',
    grupo: 'tasas_judiciales',
    categoria: 'municipal',
    descripcion: 'Tasas Impuesto a la Transferencia (OPACI)',
    monto: 0,
    tipoIva: 'exenta',
    activo: false,
  },
  {
    id: 'tasa-aut-roggio',
    grupo: 'tasas_judiciales',
    categoria: 'automotor',
    descripcion: 'Tasas de Registro del Automotor',
    monto: 0,
    tipoIva: 'exenta',
    activo: false,
  },
  {
    id: 'tasa-especiales',
    grupo: 'tasas_judiciales',
    categoria: 'especial',
    descripcion: 'Tasas Especiales',
    monto: 0,
    tipoIva: 'exenta',
    activo: false,
  },
];

/** GRUPO 2: GASTOS ADMINISTRATIVOS (`gastos_administrativos`) */
export const ITEMS_GASTOS_ADMINISTRATIVOS_BASE: ItemServicioHonorario[] = [
  {
    id: 'srv-gastos-adm',
    grupo: 'gastos_administrativos',
    codigoConcepto: 'GAST-ADM',
    categoriaServicio: 'gasto',
    descripcion: 'Gastos Administrativos',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
  {
    id: 'srv-cert-catastral',
    grupo: 'gastos_administrativos',
    codigoConcepto: 'CERT-CAT',
    categoriaServicio: 'gasto',
    descripcion: 'Certificado Catastral-Registral',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
  {
    id: 'srv-cert-anotaciones',
    grupo: 'gastos_administrativos',
    codigoConcepto: 'CERT-ANOT',
    categoriaServicio: 'gasto',
    descripcion: 'Certificado de Anotaciones Personales - Interdicción',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
  {
    id: 'srv-cert-vigencia',
    grupo: 'gastos_administrativos',
    codigoConcepto: 'CERT-VIG',
    categoriaServicio: 'gasto',
    descripcion: 'Certificado de Vigencia (Poder / Capitulación / SD / AI)',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
  {
    id: 'srv-cert-municipal',
    grupo: 'gastos_administrativos',
    codigoConcepto: 'CERT-MUN',
    categoriaServicio: 'gasto',
    descripcion: 'Certificado Municipal (Asunción)',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
  {
    id: 'srv-ande-essap',
    grupo: 'gastos_administrativos',
    codigoConcepto: 'SERV-PUB',
    categoriaServicio: 'gasto',
    descripcion: 'Certificado ANDE / ESSAP (Asunción)',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
  {
    id: 'srv-expedicion-copias',
    grupo: 'gastos_administrativos',
    codigoConcepto: 'EXP-COP',
    categoriaServicio: 'gasto',
    descripcion: 'Expedición de Copia',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
  {
    id: 'srv-inscripcion-tasa',
    grupo: 'gastos_administrativos',
    codigoConcepto: 'INSC-REG',
    categoriaServicio: 'gasto',
    descripcion: 'Inscripción',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
];

/** GRUPO 3: HONORARIOS (`honorarios`) */
export const ITEMS_HONORARIOS_BASE: ItemServicioHonorario[] = [
  {
    id: 'srv-honorarios-prof',
    grupo: 'honorarios',
    codigoConcepto: 'HON-PROF',
    categoriaServicio: 'honorario',
    descripcion: 'Honorarios Profesionales Notariales (Ley 879/81)',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
  {
    id: 'srv-cert-firmas',
    grupo: 'honorarios',
    codigoConcepto: 'HON-CERT',
    categoriaServicio: 'honorario',
    descripcion: 'Certificación de firma (Ley 1307/87 - 3 jornales 2026)',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
];

/** Combinación compatible para consumidores legacy */
export const ITEMS_SERVICIOS_HONORARIOS_BASE: ItemServicioHonorario[] = [
  ...ITEMS_GASTOS_ADMINISTRATIVOS_BASE,
  ...ITEMS_HONORARIOS_BASE,
];

// ============================================================================
// VALORES INICIALES POR DEFECTO PARA ABOGADOS / ESTUDIOS JURÍDICOS (PARAGUAY)
// ============================================================================

export const ITEMS_TASAS_ABOGADO_BASE: ItemTasaReembolso[] = [
  {
    id: 'tasa-abog-csj',
    grupo: 'tasas_judiciales',
    categoria: 'judicial',
    descripcion: 'Tasas Judiciales CSJ',
    monto: 0,
    tipoIva: 'exenta',
    activo: false,
  },
  {
    id: 'tasa-abog-notif',
    grupo: 'tasas_judiciales',
    categoria: 'judicial',
    descripcion: 'Gastos de Notificación y Diligenciamiento',
    monto: 0,
    tipoIva: 'exenta',
    activo: false,
  },
  {
    id: 'tasa-abog-reg',
    grupo: 'tasas_judiciales',
    categoria: 'especial',
    descripcion: 'Informes / Certificados Registrales y Anotaciones (DGRP)',
    monto: 0,
    tipoIva: 'exenta',
    activo: false,
  },
  {
    id: 'tasa-abog-otro',
    grupo: 'tasas_judiciales',
    categoria: 'otro',
    descripcion: 'Otras Tasas Judiciales o Gastos Oficiales de Causa',
    monto: 0,
    tipoIva: 'exenta',
    activo: false,
  },
];

export const ITEMS_SERVICIOS_ABOGADO_BASE: ItemServicioHonorario[] = [
  {
    id: 'srv-abog-hon',
    grupo: 'honorarios',
    codigoConcepto: 'HON-PROF',
    categoriaServicio: 'honorario',
    descripcion: 'Honorarios Profesionales',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
  {
    id: 'srv-abog-patrocinio',
    grupo: 'honorarios',
    codigoConcepto: 'PAT-JUD',
    categoriaServicio: 'honorario',
    descripcion: 'Patrocinio / Representación Procesal',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
  {
    id: 'srv-abog-escritos',
    grupo: 'honorarios',
    codigoConcepto: 'RED-ESC',
    categoriaServicio: 'honorario',
    descripcion: 'Redacción de Escritos/Contratos',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
  {
    id: 'srv-abog-consulta',
    grupo: 'honorarios',
    codigoConcepto: 'CONS-JUR',
    categoriaServicio: 'honorario',
    descripcion: 'Consulta Jurídica y Estudio de Antecedentes',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
  {
    id: 'srv-abog-audiencias',
    grupo: 'honorarios',
    codigoConcepto: 'AUD-PROC',
    categoriaServicio: 'honorario',
    descripcion: 'Asistencia a Audiencias y Diligencias Judiciales',
    cantidad: 1,
    precioUnitario: 0,
    tipoIva: '10',
    montoExento: 0,
    montoIva5: 0,
    montoIva10: 0,
    total: 0,
    activo: false,
  },
];

export const ENCABEZADO_INICIAL: EncabezadoFacturaPresupuesto = {
  tipoComprobante: 'Presupuesto',
  numeroComprobante: 'PRES-0001',
  timbrado: '',
  fechaEmision: new Date().toISOString().slice(0, 10),
  fechaVencimientoValidez: '',
  condicionVenta: 'Contado',
  clienteNombre: '',
  clienteRucCI: '',
  clienteTelefono: '',
  clienteDireccion: '',
  clienteEmail: '',
  conceptoGeneral: '',
  localidad: 'Asunción',
};

export const ESTADO_INICIAL_PRESUPUESTO_FACTURA: EstadoModuloPresupuestoFactura = {
  encabezado: ENCABEZADO_INICIAL,
  tasasReembolso: ITEMS_TASAS_REEMBOLSO_BASE,
  gastosAdministrativos: ITEMS_GASTOS_ADMINISTRATIVOS_BASE,
  honorarios: ITEMS_HONORARIOS_BASE,
  serviciosHonorarios: ITEMS_SERVICIOS_HONORARIOS_BASE,
  observacionesGenerales: OBSERVACIONES_ESCRIBANIA_DEFAULT,
};

/**
 * Función utilitaria de cálculo estricto por los 3 grupos independientes:
 * 1) Tasas Judiciales (`tasas_judiciales`)
 * 2) Gastos Administrativos (`gastos_administrativos`)
 * 3) Honorarios (`honorarios`)
 * El parámetro opcional `descuentoHonorarios` aplica EXCLUSIVAMENTE sobre el Grupo 3 (`honorarios`).
 */
export function calcularLiquidacionPresupuesto3Grupos(
  tasasJudiciales: ItemTasaReembolso[],
  gastosAdministrativos: ItemServicioHonorario[],
  honorarios: ItemServicioHonorario[],
  descuentoHonorarios?: ConfigDescuentoHonorarios
): LiquidacionPresupuestoFactura {
  // GRUPO 1: Tasas Judiciales (exentas de IVA, nunca reciben descuento)
  const subtotalTasasReembolso = (Array.isArray(tasasJudiciales) ? tasasJudiciales : [])
    .filter((t) => t && t.activo && (!t.grupo || t.grupo === 'tasas_judiciales'))
    .reduce((sum, t) => sum + (Number(t.monto) || 0), 0);

  // GRUPO 2: Gastos Administrativos (sin descuento, con desglose de IVA propio)
  let gastosExentas = 0;
  let gastos5 = 0;
  let gastos10 = 0;

  (Array.isArray(gastosAdministrativos) ? gastosAdministrativos : []).forEach((item) => {
    if (!item || !item.activo) return;
    if (item.grupo && item.grupo !== 'gastos_administrativos') return;
    const subtotalItem = (Number(item.cantidad) || 1) * (Number(item.precioUnitario) || 0);
    if (item.tipoIva === 'exenta') {
      gastosExentas += subtotalItem;
    } else if (item.tipoIva === '5') {
      gastos5 += subtotalItem;
    } else {
      gastos10 += subtotalItem;
    }
  });

  const subtotalGastosAdministrativos = gastosExentas + gastos5 + gastos10;

  // GRUPO 3: Honorarios (con descuento opcional y desglose de IVA propio)
  let honorariosExentas = 0;
  let honorarios5 = 0;
  let honorarios10 = 0;

  (Array.isArray(honorarios) ? honorarios : []).forEach((item) => {
    if (!item || !item.activo) return;
    if (item.grupo && item.grupo !== 'honorarios') return;
    const subtotalItem = (Number(item.cantidad) || 1) * (Number(item.precioUnitario) || 0);
    if (item.tipoIva === 'exenta') {
      honorariosExentas += subtotalItem;
    } else if (item.tipoIva === '5') {
      honorarios5 += subtotalItem;
    } else {
      honorarios10 += subtotalItem;
    }
  });

  const subtotalHonorariosBruto = honorariosExentas + honorarios5 + honorarios10;

  let descuentoAplicado = 0;
  if (descuentoHonorarios && Number(descuentoHonorarios.valor) > 0 && subtotalHonorariosBruto > 0) {
    const val = Number(descuentoHonorarios.valor) || 0;
    if (descuentoHonorarios.tipo === 'porcentaje') {
      const pct = Math.min(100, Math.max(0, val));
      descuentoAplicado = Math.round((subtotalHonorariosBruto * pct) / 100);
    } else {
      descuentoAplicado = Math.min(subtotalHonorariosBruto, Math.max(0, Math.round(val)));
    }
  }

  const honorariosNetos = Math.max(0, subtotalHonorariosBruto - descuentoAplicado);

  let honorariosExentasNeto = honorariosExentas;
  let honorarios5Neto = honorarios5;
  let honorarios10Neto = honorarios10;

  if (descuentoAplicado > 0 && subtotalHonorariosBruto > 0) {
    const factorNeto = honorariosNetos / subtotalHonorariosBruto;
    honorariosExentasNeto = Math.round(honorariosExentas * factorNeto);
    honorarios5Neto = Math.round(honorarios5 * factorNeto);
    honorarios10Neto = Math.max(0, honorariosNetos - honorariosExentasNeto - honorarios5Neto);
  }

  // Desglose IVA por grupo (régimen paraguayo: precio con IVA incluido)
  const iva5Gastos = Math.round(gastos5 / 21);
  const iva10Gastos = Math.round(gastos10 / 11);
  const totalIvaGastos = iva5Gastos + iva10Gastos;

  const iva5Honorarios = Math.round(honorarios5Neto / 21);
  const iva10Honorarios = Math.round(honorarios10Neto / 11);
  const totalIvaHonorarios = iva5Honorarios + iva10Honorarios;

  const subtotalServiciosExentas = gastosExentas + honorariosExentasNeto;
  const subtotalServicios5 = gastos5 + honorarios5Neto;
  const subtotalServicios10 = gastos10 + honorarios10Neto;

  const totalVentaServicios = subtotalGastosAdministrativos + honorariosNetos;
  const subtotalGastosMaterialesServicios = subtotalGastosAdministrativos;
  const subtotalGastosMaterialesTasas = subtotalTasasReembolso + subtotalGastosAdministrativos;

  const iva5 = Math.round(subtotalServicios5 / 21);
  const iva10 = Math.round(subtotalServicios10 / 11);
  const totalIvaLiquidado = iva5 + iva10;

  // Total General = Grupo 1 (Tasas Judiciales) + Grupo 2 (Gastos Administrativos) + Grupo 3 (Honorarios Netos)
  const totalGeneralOperacion = subtotalTasasReembolso + subtotalGastosAdministrativos + honorariosNetos;

  return {
    subtotalTasasReembolso,
    subtotalGastosAdministrativos,
    subtotalHonorariosBruto,
    descuentoAplicado,
    honorariosNetos,
    subtotalGastosMaterialesServicios,
    subtotalGastosMaterialesTasas,
    gastosExentas,
    gastos5,
    gastos10,
    iva5Gastos,
    iva10Gastos,
    totalIvaGastos,
    honorariosExentasNeto,
    honorarios5Neto,
    honorarios10Neto,
    iva5Honorarios,
    iva10Honorarios,
    totalIvaHonorarios,
    subtotalServiciosExentas,
    subtotalServicios5,
    subtotalServicios10,
    totalVentaServicios,
    iva5,
    iva10,
    totalIvaLiquidado,
    totalGeneralOperacion,
    totalLetras: '',
  };
}

/**
 * Función utilitaria compatible que particiona un arreglo combinado `servicios`
 * en los 3 grupos y delega a `calcularLiquidacionPresupuesto3Grupos`.
 */
export function calcularLiquidacionPresupuesto(
  tasas: ItemTasaReembolso[],
  servicios: ItemServicioHonorario[],
  descuentoHonorarios?: ConfigDescuentoHonorarios
): LiquidacionPresupuestoFactura {
  const { gastosAdministrativos, honorarios } = particionarServiciosPorGrupo(servicios);
  return calcularLiquidacionPresupuesto3Grupos(
    tasas,
    gastosAdministrativos,
    honorarios,
    descuentoHonorarios
  );
}

/**
 * Plantilla Personalizada de Tarifas, Honorarios y Tasas Guardada por el Usuario
 */
export interface PlantillaPresupuesto {
  id: string;
  userId: string;
  nombre: string;
  descripcion?: string;
  tasas: ItemTasaReembolso[];
  gastosAdministrativos?: ItemServicioHonorario[];
  honorarios?: ItemServicioHonorario[];
  servicios: ItemServicioHonorario[];
  observaciones?: string;
  montoEstimadoTotal?: number;
  creadoEn?: string;
}

/**
 * Payload de precarga desde Presupuestos hacia Facturación y Cobranzas
 * (sin llamadas a SIFEN desde Presupuestos)
 */
export interface PresupuestoToFacturaSifenPayload {
  modo: 'factura_sifen';
  key: string;
  presupuestoNumero?: string;
  presupuestoConcepto?: string;
  cliente: {
    rucCi: string;
    razonSocial: string;
    direccion: string;
    telefono: string;
    email: string;
  };
  condicionVenta?: CondicionVenta;
  items: {
    codigo: string;
    descripcion: string;
    cantidad: number;
    precioUnitario: number;
    iva: 10 | 5 | 0;
  }[];
}

export interface PresupuestoToReciboTasasPayload {
  modo: 'recibo_tasas';
  key: string;
  presupuestoNumero?: string;
  presupuestoConcepto?: string;
  cliente: {
    rucCi: string;
    razonSocial: string;
    direccion: string;
    telefono: string;
    email: string;
  };
  montoTotalTasas: number;
  detalleTasas: string;
}

export type PresupuestoToCobranzasPayload =
  | PresupuestoToFacturaSifenPayload
  | PresupuestoToReciboTasasPayload;

