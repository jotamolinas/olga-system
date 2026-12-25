import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Printer,
  Plus,
  Trash2,
  Save,
  Check,
  RefreshCw,
  FileText,
  User,
  Building,
  CreditCard,
  Calendar,
  AlertCircle,
  CheckCircle2,
  Calculator,
  ArrowLeft,
  Settings,
  Edit3,
  X,
  Mail,
  Phone,
  MapPin,
  Clock,
  Search,
  Sparkles,
  Loader2,
  UserCheck,
  Users,
  FolderOpen,
  MessageCircle,
  Mic,
  MicOff,
  Download,
  FilePlus2,
  ShieldCheck,
  Receipt,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import {
  EncabezadoFacturaPresupuesto,
  GrupoPresupuesto,
  ItemTasaReembolso,
  ItemServicioHonorario,
  TipoComprobante,
  CondicionVenta,
  TipoIvaNotarial,
  CategoriaTasaReembolso,
  TipoDescuentoHonorarios,
  MembreteEscribaniaConfig,
  PresupuestoToCobranzasPayload,
  PresupuestoToFacturaSifenPayload,
  PresupuestoToReciboTasasPayload,
  ENCABEZADO_INICIAL,
  ITEMS_TASAS_REEMBOLSO_BASE,
  ITEMS_GASTOS_ADMINISTRATIVOS_BASE,
  ITEMS_HONORARIOS_BASE,
  ITEMS_TASAS_ABOGADO_BASE,
  ITEMS_SERVICIOS_ABOGADO_BASE,
  LEY_1307_87_VALORES_2026,
  OBSERVACIONES_ESCRIBANIA_DEFAULT,
  OBSERVACIONES_ESCRIBANIA_LEGACY_DEFAULTS,
  esItemHonorarioProfesional,
  normalizarItemConGrupo,
  particionarServiciosPorGrupo,
  calcularSiguienteNumeroPresupuesto,
  calcularLiquidacionPresupuesto,
  calcularLiquidacionPresupuesto3Grupos,
  cargarMembreteUsuario,
  guardarMembreteUsuario,
  MEMBRETE_DEFAULT,
  limpiarValorEjemplo,
} from '../types/presupuesto';
import { Persona, TipoPersona } from '../types';
import { consultarRUC, formatearRUCConDV, calcularDVParaguay } from '../services/dnitService';
import { sonMismaPersona, extraerDocBase } from '../services/personaDedup';
import { syncPersonaToFirestore, fetchPersonasFromFirestore, normalizePersona, incrementarUsoIA } from '../services/firestore';
import { parsePresupuestoConIA } from '../services/gemini';
import { collection, addDoc, serverTimestamp, getDocs, query, where, onSnapshot, doc, updateDoc, deleteDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { db, auth } from '../services/auth';
import { useWorkspace } from '../hooks/useWorkspace';
import { WhatsAppSendModal } from './WhatsAppSendModal';
import { SifenEstadoCuenta, normalizeSifenEstado } from './FacturaElectronicaSifenPanel';
import { generatePresupuestoPdfBase64, downloadPdfFromBase64 } from '../services/pdfExport';

const limpiarParaFirestore = (valor: any): any => {
  if (valor === undefined) return '';
  if (valor === null) return null;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : 0;
  if (typeof valor !== 'object') return valor;
  if (Array.isArray(valor)) {
    return valor.map((item) => limpiarParaFirestore(item));
  }
  const proto = Object.getPrototypeOf(valor);
  if (proto !== Object.prototype && proto !== null) {
    return valor;
  }
  const limpio: Record<string, any> = {};
  for (const [k, v] of Object.entries(valor)) {
    limpio[k] = v === undefined ? '' : limpiarParaFirestore(v);
  }
  return limpio;
};

const obtenerMillisPresupuesto = (p: any): number => {
  const ts = p?.createdAt || p?.creadoEn || p?.updatedAt || p?.actualizadoEn;
  if (!ts) return 0;
  if (typeof ts?.toMillis === 'function') return ts.toMillis();
  if (typeof ts?.seconds === 'number') return ts.seconds * 1000;
  const parsed = new Date(ts).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
};

const STORAGE_KEY_PERSONAS = 'olga_directorio_personas';

interface ModuloPresupuestosProps {
  onVolver?: () => void;
  userId?: string;
  userProfile?: any;
  onIrAConfiguracion?: () => void;
  onEnviarACobranzas?: (payload: PresupuestoToCobranzasPayload) => void;
  escribaniaNombre?: string;
  registroNotarial?: string;
  rucEscribania?: string;
  direccionEscribania?: string;
  telefonoEscribania?: string;
  esPlanFull?: boolean;
  canUseWhatsApp?: boolean;
  isSuperAdmin?: boolean;
  sifenEstadoOverride?: SifenEstadoCuenta | null;
}

export const ModuloPresupuestos: React.FC<ModuloPresupuestosProps> = ({
  onVolver,
  userId,
  userProfile,
  onIrAConfiguracion,
  onEnviarACobranzas,
  escribaniaNombre = '',
  registroNotarial = '',
  rucEscribania = '',
  direccionEscribania = '',
  telefonoEscribania = '',
  esPlanFull,
  canUseWhatsApp,
  isSuperAdmin = false,
  sifenEstadoOverride = null,
}) => {
  const planUsuario = String(userProfile?.planActual || userProfile?.plan || '').toLowerCase().trim();
  const esFull = esPlanFull !== undefined ? esPlanFull : planUsuario.includes('full');
  const esAbogado = String(userProfile?.tipoPerfil || '').toLowerCase().trim() === 'abogado';
  const storageKeyTasas = esAbogado ? 'olga_presupuesto_tasas_abogado' : 'olga_presupuesto_tasas_v3';
  const storageKeyGastos = esAbogado ? 'olga_presupuesto_gastos_abogado' : 'olga_presupuesto_gastos_v3';
  const storageKeyHonorarios = esAbogado ? 'olga_presupuesto_honorarios_abogado' : 'olga_presupuesto_honorarios_v3';
  const legacyStorageKeyTasas = esAbogado ? 'olga_presupuesto_tasas_abogado' : 'olga_presupuesto_tasas_v2';
  const legacyStorageKeyServicios = esAbogado ? 'olga_presupuesto_servicios_abogado' : 'olga_presupuesto_servicios_v2';
  const defaultTasasBase = esAbogado ? ITEMS_TASAS_ABOGADO_BASE : ITEMS_TASAS_REEMBOLSO_BASE;
  const defaultGastosBase = esAbogado ? [] : ITEMS_GASTOS_ADMINISTRATIVOS_BASE;
  const defaultHonorariosBase = esAbogado ? ITEMS_SERVICIOS_ABOGADO_BASE : ITEMS_HONORARIOS_BASE;
  const isWhatsAppEnabled =
    typeof canUseWhatsApp === 'boolean'
      ? canUseWhatsApp
      : userProfile?.whatsappEnabled === true;
  const [modalWhatsAppAbierto, setModalWhatsAppAbierto] = useState(false);
  const [aiPresupuestoTexto, setAiPresupuestoTexto] = useState('');
  const [cargandoAiPresupuesto, setCargandoAiPresupuesto] = useState(false);
  const [escuchandoVozPresupuesto, setEscuchandoVozPresupuesto] = useState(false);
  const [aiPresupuestoError, setAiPresupuestoError] = useState<string | null>(null);
  const aiPresupuestoRecognitionRef = useRef<any>(null);

  const [authUid, setAuthUid] = useState<string>(() => auth?.currentUser?.uid || '');
  useEffect(() => {
    if (!auth) return;
    const unsubAuth = onAuthStateChanged(auth, (user) => {
      setAuthUid(user?.uid || '');
    });
    return () => unsubAuth();
  }, []);

  const { workspaceId: resolvedWorkspaceId, workspaceData } = useWorkspace(auth?.currentUser || userProfile, userProfile);
  const effectiveWorkspaceId = resolvedWorkspaceId || authUid || (userId && userId !== 'default' ? userId : '');
  const sifenEstadoActual: SifenEstadoCuenta =
    sifenEstadoOverride || normalizeSifenEstado(workspaceData?.sifenEstado ?? userProfile?.sifenEstado);
  const sifenEnPruebasCliente =
    sifenEstadoActual === 'pendiente_config' || (sifenEstadoActual === 'test' && !isSuperAdmin);

  const VALORES_FICTICIOS_MEMBRETE = new Set([
    'escribanía notarial titular',
    'escribanía notarial',
    'escribanía pública',
    'escribanía titular',
    'mi escribanía',
    'estudio jurídico',
    'estudio jurídico y abogacía',
    'reg. nº 1.292',
    'registro notarial',
    'matrícula csj',
    'matrícula profesional',
    '80012345-6',
    '16894321',
    '+595 21 000-000',
    'asunción, república del paraguay',
    'sin r.u.c.',
    'sin especificar',
    '---',
  ]);

  const sanitizarDatoReal = (valor: unknown): string => {
    const raw = typeof valor === 'string' || typeof valor === 'number' ? String(valor) : '';
    const clean = limpiarValorEjemplo(raw);
    if (!clean) return '';
    if (VALORES_FICTICIOS_MEMBRETE.has(clean.toLowerCase())) return '';
    return clean;
  };

  const elegirPrimerReal = (...candidatos: unknown[]): string => {
    for (const cand of candidatos) {
      const real = sanitizarDatoReal(cand);
      if (real) return real;
    }
    return '';
  };

  const leerConfigLocalUsuario = (): Record<string, any> | null => {
    try {
      const candidates =
        userId && userId !== 'default'
          ? [`olga_configuracion_institucional_${userId}`]
          : ['olga_configuracion_institucional_default', 'olga_configuracion_institucional'];
      for (const key of candidates) {
        const raw = localStorage.getItem(key);
        if (raw) {
          return JSON.parse(raw);
        }
      }
    } catch {}
    return null;
  };

  const resolverMembreteDesdeFuentes = (
    cargado: MembreteEscribaniaConfig,
    configOverride?: Record<string, any> | null
  ): MembreteEscribaniaConfig => {
    const configLocal = configOverride !== undefined ? configOverride : leerConfigLocalUsuario();
    const isOperador = String(userProfile?.role || userProfile?.rol || '').toLowerCase().trim() === 'operador';
    const perfil = isOperador && workspaceData ? workspaceData : (userProfile || workspaceData || {});

    if (esAbogado) {
      const rawNombreProfesional = elegirPrimerReal(
        cargado.nombreNotario,
        configLocal?.nombreNotario,
        perfil?.nombreTitular,
        perfil?.nombre,
        perfil?.razonSocial,
        perfil?.nombreInstitucion
      );
      const rawNombreEstudio = elegirPrimerReal(
        cargado.nombreEscribania,
        configLocal?.nombreInstitucion,
        perfil?.nombreInstitucion,
        perfil?.razonSocial,
        perfil?.escribania,
        escribaniaNombre
      );
      const rawMatricula = elegirPrimerReal(perfil?.matriculaAbogado, perfil?.matricula);
      const matriculaFormateada = rawMatricula
        ? /matr[ií]cula/i.test(rawMatricula)
          ? rawMatricula
          : `Matrícula CSJ N.º ${rawMatricula}`
        : '';
      const rawRegistro = elegirPrimerReal(
        cargado.registroNotarial,
        configLocal?.registroNotarial,
        matriculaFormateada,
        perfil?.registroNotarial,
        registroNotarial
      );
      const ubicacionPerfil = Array.from(
        new Set(
          [sanitizarDatoReal(perfil?.ciudad), sanitizarDatoReal(perfil?.circunscripcion)].filter(Boolean)
        )
      ).join(', ');
      const rawCiudad = elegirPrimerReal(
        cargado.ciudad,
        configLocal?.ciudad,
        perfil?.ciudad,
        perfil?.circunscripcion
      );
      const rawDireccion = elegirPrimerReal(
        cargado.direccion,
        configLocal?.direccion,
        perfil?.direccion,
        ubicacionPerfil,
        direccionEscribania
      );

      return {
        ...MEMBRETE_DEFAULT,
        ...cargado,
        nombreNotario: rawNombreProfesional || rawNombreEstudio,
        registroNotarial: rawRegistro,
        nombreEscribania: rawNombreEstudio,
        ruc: elegirPrimerReal(cargado.ruc, configLocal?.ruc, perfil?.ruc, rucEscribania),
        direccion: rawDireccion,
        ciudad: rawCiudad,
        telefono: elegirPrimerReal(
          cargado.telefono,
          configLocal?.telefono,
          perfil?.telefono,
          perfil?.phoneNumber,
          telefonoEscribania
        ),
        email: elegirPrimerReal(cargado.email, configLocal?.email, perfil?.email, perfil?.correo),
        timbradoNumero: elegirPrimerReal(
          cargado.timbradoNumero,
          configLocal?.timbradoNumero,
          perfil?.timbradoNumero
        ),
        timbradoVigenciaInicio: elegirPrimerReal(
          cargado.timbradoVigenciaInicio,
          configLocal?.timbradoVigenciaInicio,
          perfil?.timbradoVigenciaInicio
        ),
        timbradoVigenciaFin: elegirPrimerReal(
          cargado.timbradoVigenciaFin,
          configLocal?.timbradoVigenciaFin,
          perfil?.timbradoVigenciaFin
        ),
      };
    }

    const ubicacionNotarial = Array.from(
      new Set(
        [sanitizarDatoReal(perfil?.ciudad), sanitizarDatoReal(perfil?.localidad)].filter(Boolean)
      )
    ).join(', ');

    return {
      ...MEMBRETE_DEFAULT,
      ...cargado,
      nombreNotario: elegirPrimerReal(
        cargado.nombreNotario,
        configLocal?.nombreNotario,
        perfil?.nombreTitular,
        perfil?.nombre,
        perfil?.escribania,
        perfil?.razonSocial,
        perfil?.nombreInstitucion
      ),
      registroNotarial: elegirPrimerReal(
        cargado.registroNotarial,
        configLocal?.registroNotarial,
        perfil?.registroNotarial,
        perfil?.matricula,
        registroNotarial
      ),
      nombreEscribania: elegirPrimerReal(
        cargado.nombreEscribania,
        configLocal?.nombreInstitucion,
        perfil?.nombreInstitucion,
        perfil?.escribania,
        perfil?.razonSocial,
        escribaniaNombre
      ),
      ruc: elegirPrimerReal(cargado.ruc, configLocal?.ruc, perfil?.ruc, rucEscribania),
      direccion: elegirPrimerReal(
        cargado.direccion,
        configLocal?.direccion,
        perfil?.direccion,
        ubicacionNotarial,
        direccionEscribania
      ),
      ciudad: elegirPrimerReal(cargado.ciudad, configLocal?.ciudad, perfil?.ciudad, perfil?.localidad),
      telefono: elegirPrimerReal(
        cargado.telefono,
        configLocal?.telefono,
        perfil?.telefono,
        perfil?.phoneNumber,
        telefonoEscribania
      ),
      email: elegirPrimerReal(cargado.email, configLocal?.email, perfil?.email, perfil?.correo),
      timbradoNumero: elegirPrimerReal(
        cargado.timbradoNumero,
        configLocal?.timbradoNumero,
        perfil?.timbradoNumero
      ),
      timbradoVigenciaInicio: elegirPrimerReal(
        cargado.timbradoVigenciaInicio,
        configLocal?.timbradoVigenciaInicio,
        perfil?.timbradoVigenciaInicio
      ),
      timbradoVigenciaFin: elegirPrimerReal(
        cargado.timbradoVigenciaFin,
        configLocal?.timbradoVigenciaFin,
        perfil?.timbradoVigenciaFin
      ),
    };
  };

  // Estado dinámico del Membrete Institucional (Multi-usuario, solo datos reales)
  const [membrete, setMembrete] = useState<MembreteEscribaniaConfig>(() => {
    const cargado = cargarMembreteUsuario(userId);
    return resolverMembreteDesdeFuentes(cargado);
  });

  // Modal para edición rápida de membrete dentro del módulo de facturación
  const [modalMembreteAbierto, setModalMembreteAbierto] = useState(false);
  // Estados para el Modal de Previsualización e Impresión Notarial Oficial (A4 / Oficio)
  const [modalImpresionAbierto, setModalImpresionAbierto] = useState(false);
  const [formatoPapel, setFormatoPapel] = useState<'a4' | 'oficio'>('a4');
  const [membreteDraft, setMembreteDraft] = useState<MembreteEscribaniaConfig>(membrete);

  // Sincronización reactiva del membrete ante cambios en configuración, perfil o cambio de usuario
  useEffect(() => {
    const cargado = cargarMembreteUsuario(userId);
    const resuelto = resolverMembreteDesdeFuentes(cargado);
    setMembrete(resuelto);
    setMembreteDraft(resuelto);

    const handleActualizacion = (e: any) => {
      const baseNueva = e.detail?.config || cargarMembreteUsuario(userId);
      const configNueva = resolverMembreteDesdeFuentes(baseNueva);
      setMembrete(configNueva);
      setMembreteDraft(configNueva);
    };

    const handleConfigActualizada = (e: any) => {
      const baseNueva = cargarMembreteUsuario(userId);
      const configNueva = resolverMembreteDesdeFuentes(baseNueva, e.detail || null);
      setMembrete(configNueva);
      setMembreteDraft(configNueva);
    };

    window.addEventListener('olga_escribania_updated', handleActualizacion);
    window.addEventListener('olga_config_updated', handleConfigActualizada);
    return () => {
      window.removeEventListener('olga_escribania_updated', handleActualizacion);
      window.removeEventListener('olga_config_updated', handleConfigActualizada);
    };
  }, [
    userId,
    esAbogado,
    userProfile?.nombre,
    userProfile?.nombreTitular,
    userProfile?.razonSocial,
    userProfile?.nombreInstitucion,
    userProfile?.escribania,
    userProfile?.matriculaAbogado,
    userProfile?.matricula,
    userProfile?.registroNotarial,
    userProfile?.ruc,
    userProfile?.telefono,
    userProfile?.phoneNumber,
    userProfile?.direccion,
    userProfile?.ciudad,
    userProfile?.circunscripcion,
    userProfile?.email,
    userProfile?.correo,
    userProfile?.timbradoNumero,
    userProfile?.timbradoVigenciaInicio,
    userProfile?.timbradoVigenciaFin,
    workspaceData?.nombre,
    workspaceData?.nombreTitular,
    workspaceData?.razonSocial,
    workspaceData?.nombreInstitucion,
    workspaceData?.escribania,
    workspaceData?.matriculaAbogado,
    workspaceData?.matricula,
    workspaceData?.registroNotarial,
    workspaceData?.ruc,
    workspaceData?.telefono,
    workspaceData?.direccion,
    workspaceData?.ciudad,
    workspaceData?.circunscripcion,
    workspaceData?.email,
    escribaniaNombre,
    registroNotarial,
    rucEscribania,
    direccionEscribania,
    telefonoEscribania,
  ]);

  // Estado de encabezado
  const [encabezado, setEncabezado] = useState<EncabezadoFacturaPresupuesto>(() => {
    try {
      const guardado = localStorage.getItem('olga_presupuesto_encabezado');
      if (guardado) return JSON.parse(guardado);
    } catch (e) {
      console.warn('Error leyendo encabezado guardado:', e);
    }
    return {
      ...ENCABEZADO_INICIAL,
      timbrado: membrete.timbradoNumero || ENCABEZADO_INICIAL.timbrado,
      fechaVencimientoValidez: membrete.timbradoVigenciaFin || ENCABEZADO_INICIAL.fechaVencimientoValidez,
    };
  });

  const sanitizarTasasEscribania = (lista: ItemTasaReembolso[]): { items: ItemTasaReembolso[]; changed: boolean } => {
    const legacyTasaMap: Record<string, string> = {
      'tasa-jud-1': 'Tasa de Inscripción en el RUN / Tasa Judicial (0,85%)',
      'tasa-hip-1': 'Arancel de Inscripción de Hipoteca / Garantía Real (RUN)',
      'tasa-aut-1': 'Tasa Registro Automotores y Cédula del Automotor (RUN)',
    };

    const existingIds = new Set<string>();
    let changed = false;
    const updated: ItemTasaReembolso[] = [];

    lista.forEach((raw) => {
      if (!raw || !raw.id || existingIds.has(raw.id)) {
        changed = true;
        return;
      }
      if (raw.grupo && raw.grupo !== 'tasas_judiciales') {
        changed = true;
        return;
      }
      existingIds.add(raw.id);
      let t: ItemTasaReembolso = raw.grupo === 'tasas_judiciales' ? raw : { ...raw, grupo: 'tasas_judiciales' };
      if (raw.grupo !== 'tasas_judiciales') changed = true;

      if (
        t.descripcion === 'Tasas de Registro del Automotor - Roggio' ||
        (t.id === 'tasa-aut-roggio' && t.descripcion.includes('Roggio'))
      ) {
        changed = true;
        t = { ...t, descripcion: 'Tasas de Registro del Automotor', grupo: 'tasas_judiciales' };
      } else if (
        !t.activo &&
        Number(t.monto) === 0 &&
        legacyTasaMap[t.id] &&
        t.descripcion !== legacyTasaMap[t.id]
      ) {
        changed = true;
        t = { ...t, descripcion: legacyTasaMap[t.id], grupo: 'tasas_judiciales' };
      }
      updated.push(t);
    });

    const faltantes = ITEMS_TASAS_REEMBOLSO_BASE.filter((base) => !existingIds.has(base.id)).map((b) => ({
      ...b,
      grupo: 'tasas_judiciales' as GrupoPresupuesto,
    }));
    if (faltantes.length > 0) changed = true;
    return { items: changed ? [...updated, ...faltantes] : lista, changed };
  };

  const sanitizarGastosEscribania = (
    lista: ItemServicioHonorario[]
  ): { items: ItemServicioHonorario[]; changed: boolean } => {
    const baseGastosById = new Map(ITEMS_GASTOS_ADMINISTRATIVOS_BASE.map((b) => [b.id, b]));
    const existingIds = new Set<string>();
    let changed = false;
    const migrated: ItemServicioHonorario[] = [];

    lista.forEach((s) => {
      if (!s || !s.id || existingIds.has(s.id)) {
        changed = true;
        return;
      }
      // Nunca permitir ítems de otro grupo dentro de Gastos Administrativos
      if (s.grupo === 'honorarios' || s.grupo === 'tasas_judiciales') {
        changed = true;
        return;
      }
      if (!s.grupo && esItemHonorarioProfesional(s)) {
        changed = true;
        return;
      }
      if (s.id === 'srv-catastral' && !s.activo && Number(s.precioUnitario) === 0) {
        changed = true;
        return;
      }

      existingIds.add(s.id);
      const base = baseGastosById.get(s.id);
      if (base) {
        const esInactivoEnCero = !s.activo && Number(s.precioUnitario) === 0;
        if (
          esInactivoEnCero &&
          (s.descripcion !== base.descripcion ||
            s.grupo !== 'gastos_administrativos' ||
            s.categoriaServicio !== 'gasto')
        ) {
          changed = true;
          migrated.push({ ...base, activo: false, grupo: 'gastos_administrativos', categoriaServicio: 'gasto' });
          return;
        }
      }

      if (s.grupo !== 'gastos_administrativos' || s.categoriaServicio !== 'gasto') {
        changed = true;
        migrated.push(normalizarItemConGrupo(s, 'gastos_administrativos'));
        return;
      }
      migrated.push(s);
    });

    const faltantes = ITEMS_GASTOS_ADMINISTRATIVOS_BASE.filter((b) => !existingIds.has(b.id)).map((b) => ({
      ...b,
      grupo: 'gastos_administrativos' as GrupoPresupuesto,
      categoriaServicio: 'gasto' as const,
    }));
    if (faltantes.length > 0) changed = true;

    return { items: changed ? [...migrated, ...faltantes] : lista, changed };
  };

  const sanitizarHonorariosEscribania = (
    lista: ItemServicioHonorario[]
  ): { items: ItemServicioHonorario[]; changed: boolean } => {
    const baseHonById = new Map(ITEMS_HONORARIOS_BASE.map((b) => [b.id, b]));
    const existingIds = new Set<string>();
    let changed = false;
    const migrated: ItemServicioHonorario[] = [];

    lista.forEach((s) => {
      if (!s || !s.id || existingIds.has(s.id)) {
        changed = true;
        return;
      }
      // Nunca permitir ítems de otro grupo dentro de Honorarios
      if (s.grupo === 'gastos_administrativos' || s.grupo === 'tasas_judiciales') {
        changed = true;
        return;
      }
      if (!s.grupo && !esItemHonorarioProfesional(s)) {
        changed = true;
        return;
      }

      existingIds.add(s.id);

      if (
        s.id === 'srv-cert-firmas' &&
        !s.activo &&
        (Number(s.precioUnitario) === LEY_1307_87_VALORES_2026.certificacionFirma ||
          Number(s.precioUnitario) === 351231 ||
          Number(s.total) === LEY_1307_87_VALORES_2026.certificacionFirma ||
          Number(s.total) === 351231)
      ) {
        changed = true;
        migrated.push({
          ...s,
          grupo: 'honorarios',
          categoriaServicio: 'honorario',
          precioUnitario: 0,
          montoExento: 0,
          montoIva5: 0,
          montoIva10: 0,
          total: 0,
        });
        return;
      }

      const base = baseHonById.get(s.id);
      if (base && !s.activo && Number(s.precioUnitario) === 0) {
        if (s.grupo !== 'honorarios' || s.categoriaServicio !== 'honorario') {
          changed = true;
          migrated.push({ ...base, activo: false, grupo: 'honorarios', categoriaServicio: 'honorario' });
          return;
        }
      }

      if (s.grupo !== 'honorarios' || s.categoriaServicio !== 'honorario') {
        changed = true;
        migrated.push(normalizarItemConGrupo(s, 'honorarios'));
        return;
      }
      migrated.push(s);
    });

    const faltantes = ITEMS_HONORARIOS_BASE.filter((b) => !existingIds.has(b.id)).map((b) => ({
      ...b,
      grupo: 'honorarios' as GrupoPresupuesto,
      categoriaServicio: 'honorario' as const,
    }));
    if (faltantes.length > 0) changed = true;

    return { items: changed ? [...migrated, ...faltantes] : lista, changed };
  };

  // GRUPO 1: Estado independiente de Tasas Judiciales (`tasas_judiciales`)
  const [tasas, setTasas] = useState<ItemTasaReembolso[]>(() => {
    try {
      const guardado = localStorage.getItem(storageKeyTasas) || localStorage.getItem(legacyStorageKeyTasas);
      if (guardado) {
        const parsed = JSON.parse(guardado);
        if (Array.isArray(parsed)) {
          if (esAbogado) {
            return parsed.map((t: ItemTasaReembolso) => ({ ...t, grupo: 'tasas_judiciales' as GrupoPresupuesto }));
          }
          const { items, changed } = sanitizarTasasEscribania(parsed);
          if (changed || !localStorage.getItem(storageKeyTasas)) {
            localStorage.setItem(storageKeyTasas, JSON.stringify(items));
          }
          return items;
        }
      }
    } catch (e) {
      console.warn('Error leyendo tasas judiciales guardadas:', e);
    }
    return defaultTasasBase.map((t) => ({ ...t, grupo: 'tasas_judiciales' as GrupoPresupuesto }));
  });

  // GRUPO 2: Estado independiente de Gastos Administrativos (`gastos_administrativos`)
  const [gastosAdministrativos, setGastosAdministrativos] = useState<ItemServicioHonorario[]>(() => {
    if (esAbogado) return [];
    try {
      const guardado = localStorage.getItem(storageKeyGastos);
      if (guardado) {
        const parsed = JSON.parse(guardado);
        if (Array.isArray(parsed)) {
          const { items, changed } = sanitizarGastosEscribania(parsed);
          if (changed) {
            localStorage.setItem(storageKeyGastos, JSON.stringify(items));
          }
          return items;
        }
      }
      const legacy = localStorage.getItem(legacyStorageKeyServicios);
      if (legacy) {
        const parsedLegacy = JSON.parse(legacy);
        if (Array.isArray(parsedLegacy)) {
          const { gastosAdministrativos: gastosMigrados } = particionarServiciosPorGrupo(parsedLegacy);
          const { items } = sanitizarGastosEscribania(gastosMigrados);
          localStorage.setItem(storageKeyGastos, JSON.stringify(items));
          return items;
        }
      }
    } catch (e) {
      console.warn('Error leyendo gastos administrativos guardados:', e);
    }
    return defaultGastosBase.map((g) => normalizarItemConGrupo(g, 'gastos_administrativos'));
  });

  // GRUPO 3: Estado independiente de Honorarios (`honorarios`)
  const [honorarios, setHonorarios] = useState<ItemServicioHonorario[]>(() => {
    try {
      const guardado = localStorage.getItem(storageKeyHonorarios);
      if (guardado) {
        const parsed = JSON.parse(guardado);
        if (Array.isArray(parsed)) {
          if (esAbogado) {
            return parsed.map((h: ItemServicioHonorario) => normalizarItemConGrupo(h, 'honorarios'));
          }
          const { items, changed } = sanitizarHonorariosEscribania(parsed);
          if (changed) {
            localStorage.setItem(storageKeyHonorarios, JSON.stringify(items));
          }
          return items;
        }
      }
      const legacy = localStorage.getItem(legacyStorageKeyServicios);
      if (legacy) {
        const parsedLegacy = JSON.parse(legacy);
        if (Array.isArray(parsedLegacy)) {
          if (esAbogado) {
            const migrated = parsedLegacy.map((h: ItemServicioHonorario) => normalizarItemConGrupo(h, 'honorarios'));
            localStorage.setItem(storageKeyHonorarios, JSON.stringify(migrated));
            return migrated;
          }
          const { honorarios: honsMigrados } = particionarServiciosPorGrupo(parsedLegacy);
          const { items } = sanitizarHonorariosEscribania(honsMigrados);
          localStorage.setItem(storageKeyHonorarios, JSON.stringify(items));
          return items;
        }
      }
    } catch (e) {
      console.warn('Error leyendo honorarios guardados:', e);
    }
    return defaultHonorariosBase.map((h) => normalizarItemConGrupo(h, 'honorarios'));
  });

  // Observaciones y condiciones de pago (Validez 30 días + variación Dólar, Jornal Mínimo y Avalúo Fiscal)
  const [observaciones, setObservaciones] = useState<string>(() => {
    try {
      const guardado = localStorage.getItem('olga_presupuesto_observaciones');
      if (guardado) {
        if (!esAbogado && OBSERVACIONES_ESCRIBANIA_LEGACY_DEFAULTS.has(guardado.trim())) {
          localStorage.setItem('olga_presupuesto_observaciones', OBSERVACIONES_ESCRIBANIA_DEFAULT);
          return OBSERVACIONES_ESCRIBANIA_DEFAULT;
        }
        return guardado;
      }
    } catch {}
    return esAbogado
      ? 'Validez del presupuesto: 30 días a partir de la fecha de emisión. Los montos correspondientes a Tasas Judiciales CSJ y diligenciamientos quedan sujetos a aranceles oficiales vigentes.'
      : OBSERVACIONES_ESCRIBANIA_DEFAULT;
  });

  // Descuento aplicable ÚNICAMENTE sobre Honorarios Profesionales (exclusivo Escribanía)
  const [descuentoTipo, setDescuentoTipo] = useState<TipoDescuentoHonorarios>(() => {
    if (esAbogado) return 'porcentaje';
    try {
      const guardado = localStorage.getItem('olga_presupuesto_descuento');
      if (guardado) {
        const parsed = JSON.parse(guardado);
        return parsed?.tipo === 'monto' ? 'monto' : 'porcentaje';
      }
    } catch {}
    return 'porcentaje';
  });
  const [descuentoValor, setDescuentoValor] = useState<number>(() => {
    if (esAbogado) return 0;
    try {
      const guardado = localStorage.getItem('olga_presupuesto_descuento');
      if (guardado) {
        const parsed = JSON.parse(guardado);
        return Math.max(0, Number(parsed?.valor) || 0);
      }
    } catch {}
    return 0;
  });

  // Control de edición manual de número de comprobante (para correlativo automático PRES-XXXX en Escribanía)
  const [numeroEditadoManual, setNumeroEditadoManual] = useState<boolean>(false);

  useEffect(() => {
    if (!esAbogado) return;
    try {
      if (!localStorage.getItem('olga_presupuesto_tasas_abogado')) {
        setTasas((prev) =>
          prev.every((t) => !t.activo && Number(t.monto) === 0 && !t.id.startsWith('tasa-abog-'))
            ? ITEMS_TASAS_ABOGADO_BASE.map((t) => ({ ...t, grupo: 'tasas_judiciales' as GrupoPresupuesto }))
            : prev
        );
      }
      if (!localStorage.getItem('olga_presupuesto_honorarios_abogado') && !localStorage.getItem('olga_presupuesto_servicios_abogado')) {
        setHonorarios((prev) =>
          prev.every((s) => !s.activo && Number(s.precioUnitario) === 0 && !s.id.startsWith('srv-abog-'))
            ? ITEMS_SERVICIOS_ABOGADO_BASE.map((s) => normalizarItemConGrupo(s, 'honorarios'))
            : prev
        );
      }
    } catch {}
  }, [esAbogado]);

  // Migración segura y saneamiento estricto por grupo solo para Escribanía (!esAbogado)
  useEffect(() => {
    if (esAbogado) return;

    setTasas((prev) => {
      const { items, changed } = sanitizarTasasEscribania(prev);
      if (changed) {
        try {
          if (localStorage.getItem(storageKeyTasas)) {
            localStorage.setItem(storageKeyTasas, JSON.stringify(items));
          }
        } catch {}
      }
      return changed ? items : prev;
    });

    setGastosAdministrativos((prev) => {
      const { items, changed } = sanitizarGastosEscribania(prev);
      if (changed) {
        try {
          if (localStorage.getItem(storageKeyGastos)) {
            localStorage.setItem(storageKeyGastos, JSON.stringify(items));
          }
        } catch {}
      }
      return changed ? items : prev;
    });

    setHonorarios((prev) => {
      const { items, changed } = sanitizarHonorariosEscribania(prev);
      if (changed) {
        try {
          if (localStorage.getItem(storageKeyHonorarios)) {
            localStorage.setItem(storageKeyHonorarios, JSON.stringify(items));
          }
        } catch {}
      }
      return changed ? items : prev;
    });
  }, [esAbogado, storageKeyTasas, storageKeyGastos, storageKeyHonorarios]);

  useEffect(() => {
    return () => {
      if (aiPresupuestoRecognitionRef.current) {
        try {
          aiPresupuestoRecognitionRef.current.stop();
        } catch {}
        aiPresupuestoRecognitionRef.current = null;
      }
    };
  }, []);

  const [guardadoExito, setGuardadoExito] = useState(false);
  const [guardandoFirestore, setGuardandoFirestore] = useState(false);
  const [guardandoEnDocumentos, setGuardandoEnDocumentos] = useState(false);
  const [guardadoEnDocumentosExito, setGuardadoEnDocumentosExito] = useState(false);
  const [descargandoPdf, setDescargandoPdf] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveToastMessage, setSaveToastMessage] = useState<string | null>(null);
  const [pestañaActiva, setPestañaActiva] = useState<'todo' | 'tasas' | 'gastos' | 'honorarios' | 'resumen'>('todo');

  // Estados para Historial y Gestión de Presupuestos Guardados
  const [presupuestoIdActivo, setPresupuestoIdActivo] = useState<string | null>(null);
  const [modalHistorialAbierto, setModalHistorialAbierto] = useState(false);
  const [presupuestosGuardados, setPresupuestosGuardados] = useState<any[]>([]);
  const [cargandoHistorial, setCargandoHistorial] = useState(false);
  const [modalSobrescribirAbierto, setModalSobrescribirAbierto] = useState(false);

  // Estados para Fichero Notarial y Servicio DNIT (Parte 2)
  const [cargandoDnit, setCargandoDnit] = useState(false);
  const [feedbackDnit, setFeedbackDnit] = useState<{ tipo: 'success' | 'warning' | 'info'; mensaje: string } | null>(null);
  const [origenCliente, setOrigenCliente] = useState<'MANUAL' | 'DNIT' | 'FICHERO'>('MANUAL');
  const [clienteAutoguardado, setClienteAutoguardado] = useState(false);
  const [mostrarSugerenciasFichero, setMostrarSugerenciasFichero] = useState(false);
  const [ficheroPersonas, setFicheroPersonas] = useState<Persona[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_PERSONAS);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  // Preferencia de visualización: Fondo Blanco Notarial o Modo Oscuro (administrado desde Configuraciones)
  const [modoFondoBlanco, setModoFondoBlanco] = useState<boolean>(() => {
    try {
      const storedTheme = localStorage.getItem('olga_theme');
      if (storedTheme) return storedTheme !== 'dark';
      const guardado = localStorage.getItem('olga_facturacion_fondo_blanco');
      if (guardado !== null) return JSON.parse(guardado);
    } catch {}
    return true; // Por defecto Fondo Notarial Blanco
  });

  const refBuscadorCliente = useRef<HTMLDivElement>(null);

  // Sincronización reactiva con la sección de Configuraciones
  useEffect(() => {
    const handleThemeChange = (e: any) => {
      if (e.detail?.modoFondoBlanco !== undefined) {
        setModoFondoBlanco(e.detail.modoFondoBlanco);
      }
    };
    window.addEventListener('olga_theme_changed', handleThemeChange);
    return () => window.removeEventListener('olga_theme_changed', handleThemeChange);
  }, []);

  // Carga y sincronización reactiva del Fichero de Personas desde directorio_personas
  useEffect(() => {
    const effectiveWorkspace = effectiveWorkspaceId || userId || auth?.currentUser?.uid || '';
    if (effectiveWorkspace) {
      fetchPersonasFromFirestore(effectiveWorkspace)
        .then((cloudPersonas) => {
          const norm = cloudPersonas.map((p) => normalizePersona(p, p.id));
          if (norm.length > 0) {
            setFicheroPersonas(norm);
            try {
              localStorage.setItem(`${STORAGE_KEY_PERSONAS}_${effectiveWorkspace}`, JSON.stringify(norm));
            } catch {}
          }
        })
        .catch((err) => console.warn('Error cargando directorio_personas en Presupuestos:', err));
    }

    const sincronizarPersonas = () => {
      if (effectiveWorkspace) {
        fetchPersonasFromFirestore(effectiveWorkspace)
          .then((cloudPersonas) => {
            const norm = cloudPersonas.map((p) => normalizePersona(p, p.id));
            if (norm.length > 0) setFicheroPersonas(norm);
          })
          .catch(() => {});
      }
    };

    window.addEventListener('olga_persona_guardada', sincronizarPersonas);
    window.addEventListener('olga_personas_updated', sincronizarPersonas);
    return () => {
      window.removeEventListener('olga_persona_guardada', sincronizarPersonas);
      window.removeEventListener('olga_personas_updated', sincronizarPersonas);
    };
  }, [effectiveWorkspaceId, userId]);

  // Cerrar lista de sugerencias al hacer clic fuera del buscador
  useEffect(() => {
    const handleClickFuera = (e: MouseEvent) => {
      if (refBuscadorCliente.current && !refBuscadorCliente.current.contains(e.target as Node)) {
        setMostrarSugerenciasFichero(false);
      }
    };
    document.addEventListener('mousedown', handleClickFuera);
    return () => {
      document.removeEventListener('mousedown', handleClickFuera);
    };
  }, []);

  // Filtrado reactivo de clientes guardados en el Fichero
  const personasSugeridas = useMemo(() => {
    const term = (encabezado.clienteNombre ?? '').toString().trim().toLowerCase();
    const docTerm = (encabezado.clienteRucCI ?? '').toString().replace(/[.-]/g, '').toLowerCase().trim();
    const lista = Array.isArray(ficheroPersonas) ? ficheroPersonas : [];
    if (!term && !docTerm) return lista.slice(0, 8);

    return lista
      .filter((p) => {
        if (!p) return false;
        const nom = (p?.nombre ?? '').toString().toLowerCase();
        const ape = (p?.apellido ?? '').toString().toLowerCase();
        const nomRazon = (p?.nombre_o_razon_social ?? '').toString().toLowerCase();
        const completo = `${nom} ${ape}`.trim();
        const docStr = (p?.nro_documento ?? p?.documento_numero ?? '').toString().replace(/[.-]/g, '').toLowerCase();
        return completo.includes(term) || nomRazon.includes(term) || (Boolean(docTerm) && docStr.includes(docTerm));
      })
      .slice(0, 8);
  }, [ficheroPersonas, encabezado.clienteNombre, encabezado.clienteRucCI]);

  // Función de Autoguardado Inteligente y Silencioso en el Fichero de Personas (directorio_personas)
  const autoguardarClienteSilencioso = (datosClienteDirecto?: {
    nombre?: string;
    doc?: string;
    direccion?: string;
    telefono?: string;
    origen?: 'DNIT' | 'FICHERO' | 'MANUAL';
  }) => {
    const nombre = (datosClienteDirecto?.nombre || encabezado.clienteNombre || '').trim();
    const docNum = (datosClienteDirecto?.doc || encabezado.clienteRucCI || '').trim();
    if (!nombre || !docNum) return false;

    try {
      const effectiveWorkspace = effectiveWorkspaceId || userId || auth?.currentUser?.uid || '';
      const uid = auth?.currentUser?.uid || effectiveWorkspace;
      const lista: Persona[] = Array.isArray(ficheroPersonas) ? [...ficheroPersonas] : [];

      const indice = lista.findIndex(
        (p) => sonMismaPersona({ nro_documento: docNum, nombre }, p)
      );

      // Evaluación dinámica según normativa tributaria paraguaya:
      const rucLimpio = docNum.replace(/\D/g, '');
      const tipoPersonaResuelto: TipoPersona = rucLimpio.startsWith('800') ? 'jurídica' : 'física';
      const esJuridica = tipoPersonaResuelto === 'jurídica';

      let personaActualizada: Persona;
      if (indice >= 0) {
        personaActualizada = normalizePersona(
          {
            ...lista[indice],
            tipo_persona: tipoPersonaResuelto,
            nombre: lista[indice].nombre || nombre,
            nombre_o_razon_social: nombre,
            domicilio: datosClienteDirecto?.direccion || encabezado.clienteDireccion || lista[indice].domicilio || '',
            telefono: datosClienteDirecto?.telefono || encabezado.clienteTelefono || lista[indice].telefono || '',
            email: encabezado.clienteEmail || lista[indice].email || '',
            ownedByWorkspace: lista[indice].ownedByWorkspace || effectiveWorkspace,
            userId: lista[indice].userId || uid,
          },
          lista[indice].id
        );
        lista[indice] = personaActualizada;
      } else {
        let nombreFisica = nombre;
        let apellidoFisica = '';

        if (!esJuridica) {
          const partes = nombre.split(/\s+/);
          if (partes.length >= 2) {
            const mid = Math.ceil(partes.length / 2);
            nombreFisica = partes.slice(0, mid).join(' ');
            apellidoFisica = partes.slice(mid).join(' ');
          }
        }

        const nuevoId = `per-not-${Date.now()}`;
        personaActualizada = normalizePersona(
          {
            id: nuevoId,
            tipo_persona: tipoPersonaResuelto,
            nombre: esJuridica ? nombre : nombreFisica,
            apellido: apellidoFisica,
            nombre_o_razon_social: nombre,
            tipo_documento: docNum.includes('-') ? 'RUC' : 'CI',
            nro_documento: docNum,
            documento_numero: docNum,
            telefono: datosClienteDirecto?.telefono || encabezado.clienteTelefono || '',
            email: encabezado.clienteEmail || '',
            domicilio: datosClienteDirecto?.direccion || encabezado.clienteDireccion || '',
            representante_id: '',
            representanteLegal: tipoPersonaResuelto === 'física' ? 'No aplica' : 'Sin Asignar',
            responsable: null,
            origen: (datosClienteDirecto?.origen || origenCliente) === 'DNIT' ? 'DNIT' : 'MANUAL',
            ownedByWorkspace: effectiveWorkspace || uid,
            userId: uid || effectiveWorkspace,
            createdBy: uid || effectiveWorkspace,
            notas_notariales: `Vinculado automáticamente desde ${encabezado.tipoComprobante} Nº ${encabezado.numeroComprobante} - Concepto: ${encabezado.conceptoGeneral || 'Servicios Notariales'} (${encabezado.fechaEmision})`,
          },
          nuevoId
        );
        lista.unshift(personaActualizada);
      }

      if (effectiveWorkspace) {
        localStorage.setItem(`${STORAGE_KEY_PERSONAS}_${effectiveWorkspace}`, JSON.stringify(lista));
      }
      setFicheroPersonas(lista);
      setClienteAutoguardado(true);
      setTimeout(() => setClienteAutoguardado(false), 3000);

      if (effectiveWorkspace || uid) {
        syncPersonaToFirestore(effectiveWorkspace, personaActualizada).catch((err) =>
          console.error('Error sincronizando cliente desde Presupuesto en directorio_personas:', err)
        );
      }

      window.dispatchEvent(
        new CustomEvent('olga_persona_guardada', {
          detail: personaActualizada,
        })
      );
      return true;
    } catch (e) {
      console.warn('Error en autoguardado de cliente:', e);
      return false;
    }
  };

  // Selección rápida de cliente desde el Fichero Local
  const handleSeleccionarPersonaFichero = (persona: Persona) => {
    const nombreCompleto =
      persona.tipo_persona === 'física' && persona.apellido
        ? `${persona.nombre} ${persona.apellido}`.trim()
        : persona.nombre;

    setEncabezado((prev) => ({
      ...prev,
      clienteNombre: nombreCompleto,
      clienteRucCI: persona.nro_documento || prev.clienteRucCI,
      clienteDireccion: persona.domicilio || prev.clienteDireccion,
      clienteTelefono: persona.telefono || prev.clienteTelefono,
      clienteEmail: persona.email || prev.clienteEmail,
    }));
    setOrigenCliente('FICHERO');
    setMostrarSugerenciasFichero(false);
    setFeedbackDnit({
      tipo: 'success',
      mensaje: `Cliente cargado desde el Fichero Notarial: ${nombreCompleto}`,
    });
    setTimeout(() => setFeedbackDnit(null), 3500);
  };

  // Consulta directa al servicio DNIT para autocompletar Razón Social y Dirección
  const handleConsultarDNIT = async () => {
    const doc = (encabezado.clienteRucCI || '').trim();
    if (!doc || doc.length < 4) {
      setFeedbackDnit({
        tipo: 'warning',
        mensaje: 'Ingrese un RUC o Cédula válido (mínimo 4 caracteres) para consultar ante el DNIT / SET.',
      });
      setTimeout(() => setFeedbackDnit(null), 4000);
      return;
    }

    setCargandoDnit(true);
    setFeedbackDnit(null);
    try {
      const res = await consultarRUC(doc);
      if (res && res.nombre_o_razon_social) {
        setEncabezado((prev) => ({
          ...prev,
          clienteNombre: res.nombre_o_razon_social,
          clienteRucCI: res.dv ? `${res.documento_numero}-${res.dv}` : res.documento_numero,
          clienteDireccion: res.direccion || prev.clienteDireccion,
          clienteTelefono: res.telefono || prev.clienteTelefono,
        }));
        setOrigenCliente(res.origen === 'FICHERO' ? 'FICHERO' : 'DNIT');
        setFeedbackDnit({
          tipo: 'success',
          mensaje: `Contribuyente verificado (${res.origen === 'FICHERO' ? 'Fichero Local' : 'Padrón Oficial DNIT / SET'}): ${res.nombre_o_razon_social}`,
        });
        setTimeout(() => setFeedbackDnit(null), 4500);

        // Autoguardado silencioso instantáneo en el Fichero de Personas
        const docFormateado = res.dv ? `${res.documento_numero}-${res.dv}` : res.documento_numero;
        autoguardarClienteSilencioso({
          nombre: res.nombre_o_razon_social,
          doc: docFormateado,
          direccion: res.direccion,
          telefono: res.telefono,
          origen: res.origen === 'FICHERO' ? 'FICHERO' : 'DNIT',
        });
      } else {
        const docFormateado = formatearRUCConDV(doc);
        if (docFormateado) {
          setEncabezado(prev => ({ ...prev, clienteRucCI: docFormateado }));
        }
        setFeedbackDnit({
          tipo: 'warning',
          mensaje: docFormateado 
            ? `Dígito verificador asignado: ${docFormateado}. No figura en el padrón DNIT, complete datos.` 
            : 'Documento no localizado en el padrón de contribuyentes de la DNIT. Puede ingresar los datos manualmente.',
        });
        setTimeout(() => setFeedbackDnit(null), 4000);
      }
    } catch (err) {
      console.warn('Consulta DNIT no completada:', err);
      const docFormateado = formatearRUCConDV(doc);
      if (docFormateado) {
        setEncabezado(prev => ({ ...prev, clienteRucCI: docFormateado }));
      }
      setFeedbackDnit({
        tipo: 'warning',
        mensaje: 'No fue posible conectar con el servicio DNIT. Complete los datos manualmente.',
      });
      setTimeout(() => setFeedbackDnit(null), 3500);
    } finally {
      setCargandoDnit(false);
    }
  };

  // Liquidación tributaria en tiempo real sumando estrictamente los 3 grupos independientes
  const liquidacion = useMemo(
    () =>
      calcularLiquidacionPresupuesto3Grupos(
        tasas,
        gastosAdministrativos,
        honorarios,
        !esAbogado ? { tipo: descuentoTipo, valor: descuentoValor } : undefined
      ),
    [tasas, gastosAdministrativos, honorarios, esAbogado, descuentoTipo, descuentoValor]
  );

  const tasasJudicialesRender = useMemo(
    () => tasas.filter((t) => !t.grupo || t.grupo === 'tasas_judiciales'),
    [tasas]
  );
  const gastosAdministrativosRender = useMemo(
    () => gastosAdministrativos.filter((g) => g.grupo === 'gastos_administrativos'),
    [gastosAdministrativos]
  );
  const honorariosRender = useMemo(
    () => honorarios.filter((h) => h.grupo === 'honorarios'),
    [honorarios]
  );

  const tasasActivasCount = useMemo(
    () => tasasJudicialesRender.filter((t) => t.activo).length,
    [tasasJudicialesRender]
  );
  const gastosActivosCount = useMemo(
    () => gastosAdministrativosRender.filter((g) => g.activo).length,
    [gastosAdministrativosRender]
  );
  const honorariosActivosCount = useMemo(
    () => honorariosRender.filter((h) => h.activo).length,
    [honorariosRender]
  );

  // ============================================================================
  // Accesos directos hacia Facturación y Cobranzas (sin lógica SIFEN aquí)
  // ============================================================================
  const mapIvaPresupuestoASifen = (tipoIva?: string): 10 | 5 | 0 => {
    if (tipoIva === 'exenta') return 0;
    if (tipoIva === '5') return 5;
    return 10;
  };

  const construirPayloadFacturaHonorarios = (origen: {
    numeroComprobante?: string;
    conceptoGeneral?: string;
    condicionVenta?: CondicionVenta;
    clienteNombre?: string;
    clienteRucCI?: string;
    clienteDireccion?: string;
    clienteTelefono?: string;
    clienteEmail?: string;
    servicios: ItemServicioHonorario[];
    descuentoTipo?: TipoDescuentoHonorarios;
    descuentoValor?: number;
  }): PresupuestoToFacturaSifenPayload => {
    const listaServicios = Array.isArray(origen.servicios) ? origen.servicios : [];
    const liqServicios = calcularLiquidacionPresupuesto(
      [],
      listaServicios,
      !esAbogado && origen.descuentoValor && origen.descuentoValor > 0
        ? {
            tipo: origen.descuentoTipo === 'monto' ? 'monto' : 'porcentaje',
            valor: Number(origen.descuentoValor) || 0,
          }
        : undefined
    );
    const aplicarFactorDescuento =
      liqServicios.descuentoAplicado > 0 && liqServicios.subtotalHonorariosBruto > 0
        ? liqServicios.honorariosNetos / liqServicios.subtotalHonorariosBruto
        : 1;

    const itemsGravados = listaServicios
      .filter((s) => s && s.activo && (Number(s.cantidad) || 1) * (Number(s.precioUnitario) || 0) > 0)
      .map((s, idx) => {
        const cant = Math.max(1, Number(s.cantidad) || 1);
        const precioBase = Math.max(0, Number(s.precioUnitario) || 0);
        const esHon = esItemHonorarioProfesional(s);
        const precioFinal =
          esHon && aplicarFactorDescuento < 1
            ? Math.round(precioBase * aplicarFactorDescuento)
            : Math.round(precioBase);
        return {
          codigo: (s.codigoConcepto || `HON-${String(idx + 1).padStart(3, '0')}`).trim(),
          descripcion: String(s.descripcion || 'Honorarios Profesionales').trim(),
          cantidad: cant,
          precioUnitario: precioFinal,
          iva: mapIvaPresupuestoASifen(s.tipoIva),
        };
      });

    return {
      modo: 'factura_sifen',
      key: `pres-fac-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      presupuestoNumero: String(origen.numeroComprobante || '').trim(),
      presupuestoConcepto: String(origen.conceptoGeneral || '').trim(),
      cliente: {
        rucCi: String(origen.clienteRucCI || '').trim(),
        razonSocial: String(origen.clienteNombre || '').trim(),
        direccion: String(origen.clienteDireccion || '').trim(),
        telefono: String(origen.clienteTelefono || '').trim(),
        email: String(origen.clienteEmail || '').trim(),
      },
      condicionVenta: origen.condicionVenta === 'Crédito' ? 'Crédito' : 'Contado',
      items:
        itemsGravados.length > 0
          ? itemsGravados
          : [
              {
                codigo: 'HON-001',
                descripcion:
                  String(origen.conceptoGeneral || '').trim() || 'Honorarios Profesionales',
                cantidad: 1,
                precioUnitario: Math.max(0, Math.round(liqServicios.totalVentaServicios || 0)),
                iva: 10,
              },
            ],
    };
  };

  const construirPayloadReciboTasas = (origen: {
    numeroComprobante?: string;
    conceptoGeneral?: string;
    clienteNombre?: string;
    clienteRucCI?: string;
    clienteDireccion?: string;
    clienteTelefono?: string;
    clienteEmail?: string;
    tasas: ItemTasaReembolso[];
    montoFallback?: number;
  }): PresupuestoToReciboTasasPayload | null => {
    const listaTasas = Array.isArray(origen.tasas) ? origen.tasas : [];
    const tasasActivas = listaTasas.filter((t) => t && t.activo && Number(t.monto || 0) > 0);
    const totalTasas =
      tasasActivas.length > 0
        ? tasasActivas.reduce((acc, t) => acc + (Number(t.monto) || 0), 0)
        : Math.max(0, Number(origen.montoFallback || 0));

    if (totalTasas <= 0) return null;

    const refPres = String(origen.numeroComprobante || '').trim();
    const resumenItems = tasasActivas
      .map((t) => `${String(t.descripcion || 'Tasa oficial').trim()} (Gs. ${Number(t.monto).toLocaleString('es-PY')})`)
      .join('; ');
    const detalleTasas = resumenItems
      ? `Reembolso de tasas y gastos oficiales${refPres ? ` (${refPres})` : ''}: ${resumenItems}`
      : `Reembolso de tasas oficiales y gastos de terceros${refPres ? ` (${refPres})` : ''}`;

    return {
      modo: 'recibo_tasas',
      key: `pres-rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      presupuestoNumero: refPres,
      presupuestoConcepto: String(origen.conceptoGeneral || '').trim(),
      cliente: {
        rucCi: String(origen.clienteRucCI || '').trim(),
        razonSocial: String(origen.clienteNombre || '').trim(),
        direccion: String(origen.clienteDireccion || '').trim(),
        telefono: String(origen.clienteTelefono || '').trim(),
        email: String(origen.clienteEmail || '').trim(),
      },
      montoTotalTasas: Math.round(totalTasas),
      detalleTasas,
    };
  };

  const handleFacturarHonorariosActual = () => {
    if (!onEnviarACobranzas) return;
    const payload = construirPayloadFacturaHonorarios({
      numeroComprobante: encabezado.numeroComprobante,
      conceptoGeneral: encabezado.conceptoGeneral,
      condicionVenta: encabezado.condicionVenta,
      clienteNombre: encabezado.clienteNombre,
      clienteRucCI: encabezado.clienteRucCI,
      clienteDireccion: encabezado.clienteDireccion,
      clienteTelefono: encabezado.clienteTelefono,
      clienteEmail: encabezado.clienteEmail,
      servicios: [...gastosAdministrativosRender, ...honorariosRender],
      descuentoTipo,
      descuentoValor,
    });
    onEnviarACobranzas(payload);
  };

  const handleReciboTasasActual = () => {
    if (!onEnviarACobranzas) return;
    const payload = construirPayloadReciboTasas({
      numeroComprobante: encabezado.numeroComprobante,
      conceptoGeneral: encabezado.conceptoGeneral,
      clienteNombre: encabezado.clienteNombre,
      clienteRucCI: encabezado.clienteRucCI,
      clienteDireccion: encabezado.clienteDireccion,
      clienteTelefono: encabezado.clienteTelefono,
      clienteEmail: encabezado.clienteEmail,
      tasas: tasasJudicialesRender,
      montoFallback: liquidacion.subtotalTasasReembolso,
    });
    if (payload) onEnviarACobranzas(payload);
  };

  const handleFacturarHonorariosGuardado = (p: any) => {
    if (!onEnviarACobranzas) return;
    const { gastosAdministrativos: gastosG, honorarios: honsG } = particionarServiciosPorGrupo(
      Array.isArray(p.servicios) ? p.servicios : [],
      Array.isArray(p.gastosAdministrativos) ? p.gastosAdministrativos : null,
      Array.isArray(p.honorarios) ? p.honorarios : null
    );
    const payload = construirPayloadFacturaHonorarios({
      numeroComprobante: p.numeroComprobante,
      conceptoGeneral: p.conceptoGeneral,
      condicionVenta: p.condicionVenta,
      clienteNombre: p.clienteNombre,
      clienteRucCI: p.clienteRucCI,
      clienteDireccion: p.clienteDireccion,
      clienteTelefono: p.clienteTelefono,
      clienteEmail: p.clienteEmail,
      servicios: [...gastosG, ...honsG],
      descuentoTipo: p.descuentoTipo,
      descuentoValor: p.descuentoValor,
    });
    setModalHistorialAbierto(false);
    onEnviarACobranzas(payload);
  };

  const handleReciboTasasGuardado = (p: any) => {
    if (!onEnviarACobranzas) return;
    const tasasOrigen = Array.isArray(p.tasasJudiciales)
      ? p.tasasJudiciales
      : Array.isArray(p.tasas)
        ? p.tasas
        : [];
    const payload = construirPayloadReciboTasas({
      numeroComprobante: p.numeroComprobante,
      conceptoGeneral: p.conceptoGeneral,
      clienteNombre: p.clienteNombre,
      clienteRucCI: p.clienteRucCI,
      clienteDireccion: p.clienteDireccion,
      clienteTelefono: p.clienteTelefono,
      clienteEmail: p.clienteEmail,
      tasas: tasasOrigen,
      montoFallback: Number(p.liquidacion?.subtotalTasasReembolso ?? p.subtotalTasasReembolso ?? 0),
    });
    if (payload) {
      setModalHistorialAbierto(false);
      onEnviarACobranzas(payload);
    }
  };

  // Manejadores de Encabezado
  const handleActualizarEncabezado = (campo: keyof EncabezadoFacturaPresupuesto, valor: any) => {
    if (campo === 'numeroComprobante' && !esAbogado) {
      setNumeroEditadoManual(true);
    }
    setEncabezado((prev) => ({ ...prev, [campo]: valor }));
  };

  const moverItemEnLista = <T extends { id: string }>(
    lista: T[],
    id: string,
    direccion: 'up' | 'down'
  ): T[] => {
    const idx = lista.findIndex((item) => item.id === id);
    if (idx < 0) return lista;
    const targetIdx = direccion === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= lista.length) return lista;
    const copia = [...lista];
    const [movido] = copia.splice(idx, 1);
    copia.splice(targetIdx, 0, movido);
    return copia;
  };

  // ============================================================================
  // GRUPO 1: Manejadores exclusivos de Tasas Judiciales (`tasas_judiciales`)
  // ============================================================================
  const handleToggleTasa = (id: string) => {
    setTasas((prev) =>
      prev.map((t) => (t.id === id ? { ...t, activo: !t.activo, grupo: 'tasas_judiciales' } : t))
    );
  };

  const handleEditarTasa = (id: string, campo: keyof ItemTasaReembolso, valor: any) => {
    setTasas((prev) =>
      prev.map((t) => {
        if (t.id !== id) return t;
        const montoNumerico = campo === 'monto' ? Math.max(0, Number(valor) || 0) : Number(t.monto) || 0;
        const debeAutoActivar = campo === 'monto' && !t.activo && montoNumerico > 0;
        return {
          ...t,
          [campo]: campo === 'monto' ? montoNumerico : valor,
          grupo: 'tasas_judiciales',
          ...(debeAutoActivar ? { activo: true } : {}),
        };
      })
    );
  };

  const handleAgregarTasa = () => {
    const nuevoId = `tasa-dinamica-${Date.now()}`;
    const nuevaTasa: ItemTasaReembolso = {
      id: nuevoId,
      grupo: 'tasas_judiciales',
      categoria: 'judicial',
      descripcion: !esAbogado
        ? 'Nueva tasa judicial o arancel oficial (RUN / CSJ / Municipal)'
        : 'Nueva tasa o arancel judicial/administrativo',
      monto: 0,
      tipoIva: 'exenta',
      activo: true,
      numeroComprobantePago: '',
      observacion: '',
    };
    setTasas((prev) => [...prev, nuevaTasa]);
  };

  const handleEliminarTasa = (id: string) => {
    setTasas((prev) => prev.filter((t) => t.id !== id));
  };

  const handleReordenarTasa = (id: string, direccion: 'up' | 'down') => {
    setTasas((prev) => moverItemEnLista(prev, id, direccion));
  };

  // ============================================================================
  // GRUPO 2 y GRUPO 3: Manejadores estrictamente independientes
  // ============================================================================
  const gastoUnitarioInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingFocusGastoIdRef = useRef<string | null>(null);
  const honorarioUnitarioInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingFocusHonorarioIdRef = useRef<string | null>(null);

  useEffect(() => {
    const targetId = pendingFocusGastoIdRef.current;
    if (!targetId) return;
    const inputEl = gastoUnitarioInputRefs.current[targetId];
    if (inputEl) {
      pendingFocusGastoIdRef.current = null;
      inputEl.focus();
      inputEl.select();
      inputEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [gastosAdministrativos]);

  useEffect(() => {
    const targetId = pendingFocusHonorarioIdRef.current;
    if (!targetId) return;
    const inputEl = honorarioUnitarioInputRefs.current[targetId];
    if (inputEl) {
      pendingFocusHonorarioIdRef.current = null;
      inputEl.focus();
      inputEl.select();
      inputEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [honorarios]);

  // GRUPO 2: Gastos Administrativos (`gastos_administrativos`)
  const handleToggleGasto = (id: string) => {
    setGastosAdministrativos((prev) =>
      prev.map((g) =>
        g.id === id
          ? { ...g, activo: !g.activo, grupo: 'gastos_administrativos', categoriaServicio: 'gasto' }
          : g
      )
    );
  };

  const handleEditarGasto = (id: string, campo: keyof ItemServicioHonorario, valor: any) => {
    setGastosAdministrativos((prev) =>
      prev.map((g) => {
        if (g.id !== id) return g;
        const actualizado = { ...g, [campo]: valor };
        const cantidad = Math.max(1, Number(campo === 'cantidad' ? valor : actualizado.cantidad) || 1);
        const precioUnitario = Math.max(
          0,
          Number(campo === 'precioUnitario' ? valor : actualizado.precioUnitario) || 0
        );
        const total = cantidad * precioUnitario;
        const tipoIva: TipoIvaNotarial =
          (campo === 'tipoIva' ? valor : actualizado.tipoIva) === 'exenta'
            ? 'exenta'
            : (campo === 'tipoIva' ? valor : actualizado.tipoIva) === '5'
              ? '5'
              : '10';
        const debeAutoActivar = campo === 'precioUnitario' && !g.activo && precioUnitario > 0;

        return {
          ...actualizado,
          grupo: 'gastos_administrativos',
          categoriaServicio: 'gasto',
          ...(debeAutoActivar ? { activo: true } : {}),
          cantidad,
          precioUnitario,
          tipoIva,
          total,
          montoExento: tipoIva === 'exenta' ? total : 0,
          montoIva5: tipoIva === '5' ? total : 0,
          montoIva10: tipoIva === '10' ? total : 0,
        };
      })
    );
  };

  const handleAgregarGasto = () => {
    const nuevoId = `srv-gasto-${Date.now()}`;
    const nuevoGasto: ItemServicioHonorario = {
      id: nuevoId,
      grupo: 'gastos_administrativos',
      codigoConcepto: 'GAST-EXTRA',
      categoriaServicio: 'gasto',
      descripcion: 'Nuevo gasto administrativo o diligenciamiento',
      cantidad: 1,
      precioUnitario: 0,
      tipoIva: '10',
      montoExento: 0,
      montoIva5: 0,
      montoIva10: 0,
      total: 0,
      activo: true,
      esPersonalizado: true,
    };
    pendingFocusGastoIdRef.current = nuevoId;
    setGastosAdministrativos((prev) => [...prev, nuevoGasto]);
  };

  const handleEliminarGasto = (id: string) => {
    setGastosAdministrativos((prev) => prev.filter((g) => g.id !== id));
  };

  const handleReordenarGasto = (id: string, direccion: 'up' | 'down') => {
    setGastosAdministrativos((prev) => moverItemEnLista(prev, id, direccion));
  };

  // GRUPO 3: Honorarios (`honorarios`) — NUNCA toca ni duplica en `gastos_administrativos`
  const handleToggleHonorario = (id: string) => {
    setHonorarios((prev) =>
      prev.map((h) =>
        h.id === id
          ? { ...h, activo: !h.activo, grupo: 'honorarios', categoriaServicio: 'honorario' }
          : h
      )
    );
  };

  const handleEditarHonorario = (id: string, campo: keyof ItemServicioHonorario, valor: any) => {
    setHonorarios((prev) =>
      prev.map((h) => {
        if (h.id !== id) return h;
        const actualizado = { ...h, [campo]: valor };
        const cantidad = Math.max(1, Number(campo === 'cantidad' ? valor : actualizado.cantidad) || 1);
        const precioUnitario = Math.max(
          0,
          Number(campo === 'precioUnitario' ? valor : actualizado.precioUnitario) || 0
        );
        const total = cantidad * precioUnitario;
        const tipoIva: TipoIvaNotarial =
          (campo === 'tipoIva' ? valor : actualizado.tipoIva) === 'exenta'
            ? 'exenta'
            : (campo === 'tipoIva' ? valor : actualizado.tipoIva) === '5'
              ? '5'
              : '10';
        const debeAutoActivar = campo === 'precioUnitario' && !h.activo && precioUnitario > 0;

        return {
          ...actualizado,
          grupo: 'honorarios',
          categoriaServicio: 'honorario',
          ...(debeAutoActivar ? { activo: true } : {}),
          cantidad,
          precioUnitario,
          tipoIva,
          total,
          montoExento: tipoIva === 'exenta' ? total : 0,
          montoIva5: tipoIva === '5' ? total : 0,
          montoIva10: tipoIva === '10' ? total : 0,
        };
      })
    );
  };

  const handleAgregarHonorario = () => {
    const nuevoId = `srv-honorario-${Date.now()}`;
    const nuevoHonorario: ItemServicioHonorario = {
      id: nuevoId,
      grupo: 'honorarios',
      codigoConcepto: !esAbogado ? 'HON-PROF' : 'SERV-EXTRA',
      categoriaServicio: 'honorario',
      descripcion: !esAbogado
        ? 'Honorarios Profesionales Notariales (Ley 879/81)'
        : 'Nuevo concepto de honorario o servicio jurídico',
      cantidad: 1,
      precioUnitario: 0,
      tipoIva: '10',
      montoExento: 0,
      montoIva5: 0,
      montoIva10: 0,
      total: 0,
      activo: true,
      esPersonalizado: true,
    };
    pendingFocusHonorarioIdRef.current = nuevoId;
    setHonorarios((prev) => [...prev, nuevoHonorario]);
  };

  const handleEliminarHonorario = (id: string) => {
    setHonorarios((prev) => prev.filter((h) => h.id !== id));
  };

  const handleReordenarHonorario = (id: string, direccion: 'up' | 'down') => {
    setHonorarios((prev) => moverItemEnLista(prev, id, direccion));
  };

  // Sincronización en tiempo real de Presupuestos Guardados (persiste al recargar y actualiza al guardar)
  useEffect(() => {
    if (!authUid) {
      setPresupuestosGuardados([]);
      return;
    }

    const ownerIds = Array.from(
      new Set([effectiveWorkspaceId, authUid, userId].filter((id): id is string => Boolean(id) && id !== 'default'))
    );
    if (ownerIds.length === 0) return;

    setCargandoHistorial(true);
    const q = ownerIds.length === 1
      ? query(collection(db, 'presupuestos'), where('userId', '==', ownerIds[0]))
      : query(collection(db, 'presupuestos'), where('userId', 'in', ownerIds.slice(0, 10)));

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const lista: any[] = [];
        snap.forEach((docSnap) => {
          lista.push({ id: docSnap.id, ...docSnap.data() });
        });
        lista.sort((a, b) => obtenerMillisPresupuesto(b) - obtenerMillisPresupuesto(a));
        setPresupuestosGuardados(lista);
        setCargandoHistorial(false);
      },
      (err) => {
        console.error('Error en tiempo real al sincronizar presupuestos guardados:', err);
        setCargandoHistorial(false);
      }
    );

    return () => unsubscribe();
  }, [authUid, effectiveWorkspaceId, userId]);

  // Contador correlativo automático (PRES-0001, PRES-0002...) exclusivo Escribanía cuando se inicia un presupuesto nuevo
  useEffect(() => {
    if (esAbogado || presupuestoIdActivo || numeroEditadoManual) return;
    const siguiente = calcularSiguienteNumeroPresupuesto(presupuestosGuardados);
    setEncabezado((prev) => {
      const actual = String(prev.numeroComprobante || '').trim();
      const yaExisteEnGuardados = presupuestosGuardados.some(
        (p) => String(p?.numeroComprobante || '').trim().toUpperCase() === actual.toUpperCase()
      );
      if (!actual || actual.toUpperCase() === 'PRES-0001' || yaExisteEnGuardados) {
        if (actual !== siguiente) {
          return { ...prev, numeroComprobante: siguiente };
        }
      }
      return prev;
    });
  }, [esAbogado, presupuestoIdActivo, numeroEditadoManual, presupuestosGuardados]);

  // Cargar historial de presupuestos guardados desde Firestore
  const fetchPresupuestosGuardados = async () => {
    const currentAuthUid = auth?.currentUser?.uid || authUid;
    if (!currentAuthUid) {
      setPresupuestosGuardados([]);
      return;
    }
    setCargandoHistorial(true);
    try {
      const ownerIds = Array.from(
        new Set([effectiveWorkspaceId, currentAuthUid, userId].filter((id): id is string => Boolean(id) && id !== 'default'))
      );
      if (ownerIds.length === 0) {
        setPresupuestosGuardados([]);
        return;
      }

      const q = ownerIds.length === 1
        ? query(collection(db, 'presupuestos'), where('userId', '==', ownerIds[0]))
        : query(collection(db, 'presupuestos'), where('userId', 'in', ownerIds.slice(0, 10)));

      const snap = await getDocs(q);
      const lista: any[] = [];
      snap.forEach(docSnap => {
        lista.push({ id: docSnap.id, ...docSnap.data() });
      });
      lista.sort((a, b) => obtenerMillisPresupuesto(b) - obtenerMillisPresupuesto(a));
      setPresupuestosGuardados(lista);
    } catch (e: any) {
      console.error('Error al cargar historial de presupuestos:', {
        code: e?.code,
        message: e?.message,
        uid: currentAuthUid,
        error: e,
      });
      setSaveError(`No se pudo cargar la lista de presupuestos guardados: ${e?.message || 'Error de conexión'}`);
    } finally {
      setCargandoHistorial(false);
    }
  };

  // Cargar un presupuesto guardado en el formulario
  const handleCargarPresupuesto = (p: any) => {
    setEncabezado({
      tipoComprobante: p.tipoComprobante || 'Presupuesto',
      numeroComprobante: p.numeroComprobante || '',
      timbrado: p.timbrado || '',
      fechaEmision: p.fechaEmision || new Date().toISOString().split('T')[0],
      fechaVencimientoValidez: p.fechaVencimientoValidez || '',
      condicionVenta: p.condicionVenta || 'Contado',
      clienteNombre: p.clienteNombre || '',
      clienteRucCI: p.clienteRucCI || '',
      clienteTelefono: p.clienteTelefono || '',
      clienteDireccion: p.clienteDireccion || '',
      clienteEmail: p.clienteEmail || '',
      conceptoGeneral: p.conceptoGeneral || '',
      localidad: p.localidad || 'Asunción',
    });

    const tasasCargadas = Array.isArray(p.tasasJudiciales)
      ? p.tasasJudiciales
      : Array.isArray(p.tasas)
        ? p.tasas
        : null;
    if (tasasCargadas) {
      setTasas(
        tasasCargadas.map((t: ItemTasaReembolso) => ({
          ...t,
          grupo: 'tasas_judiciales' as GrupoPresupuesto,
        }))
      );
    }

    if (esAbogado) {
      const honsAbog = Array.isArray(p.honorarios)
        ? p.honorarios
        : Array.isArray(p.servicios)
          ? p.servicios
          : null;
      if (honsAbog) {
        setHonorarios(honsAbog.map((h: ItemServicioHonorario) => normalizarItemConGrupo(h, 'honorarios')));
      }
      setGastosAdministrativos([]);
    } else if (
      Array.isArray(p.gastosAdministrativos) ||
      Array.isArray(p.honorarios) ||
      Array.isArray(p.servicios)
    ) {
      const { gastosAdministrativos: gastosCargados, honorarios: honorariosCargados } =
        particionarServiciosPorGrupo(
          Array.isArray(p.servicios) ? p.servicios : null,
          Array.isArray(p.gastosAdministrativos) ? p.gastosAdministrativos : null,
          Array.isArray(p.honorarios) ? p.honorarios : null
        );
      setGastosAdministrativos(gastosCargados);
      setHonorarios(honorariosCargados);
    }

    if (typeof p.observaciones === 'string') {
      setObservaciones(p.observaciones);
    }
    if (!esAbogado) {
      setDescuentoTipo(p.descuentoTipo === 'monto' ? 'monto' : 'porcentaje');
      setDescuentoValor(Math.max(0, Number(p.descuentoValor) || 0));
      setNumeroEditadoManual(false);
    }

    setSaveError(null);
    setPresupuestoIdActivo(p.id);
    setModalHistorialAbierto(false);
    setGuardadoExito(true);
    setTimeout(() => setGuardadoExito(false), 2500);
  };

  // Eliminar un presupuesto guardado
  const handleEliminarPresupuestoGuardado = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm('¿Está seguro de eliminar este presupuesto guardado?')) return;
    try {
      await deleteDoc(doc(db, 'presupuestos', id));
      setPresupuestosGuardados(prev => prev.filter(item => item.id !== id));
      if (presupuestoIdActivo === id) {
        setPresupuestoIdActivo(null);
      }
      setSaveToastMessage('Presupuesto eliminado correctamente.');
      setTimeout(() => setSaveToastMessage(null), 3000);
    } catch (err: any) {
      console.error('Error al eliminar presupuesto:', {
        code: err?.code,
        message: err?.message,
        id,
        error: err,
      });
      setSaveError(`No se pudo eliminar el presupuesto: ${err?.message || 'Error de permisos o conexión'}`);
    }
  };

  // Guardar presupuesto (con validación de si es edición activa)
  const handleGuardarPresupuesto = () => {
    if (guardandoFirestore) return;
    setSaveError(null);
    if (presupuestoIdActivo) {
      setModalSobrescribirAbierto(true);
    } else {
      ejecutarGuardadoPresupuesto(false);
    }
  };

  // Ejecución real del guardado en Firestore y respaldo local
  const ejecutarGuardadoPresupuesto = async (sobrescribir: boolean) => {
    if (guardandoFirestore) return;
    setModalSobrescribirAbierto(false);
    setSaveError(null);
    setGuardadoExito(false);

    const authenticatedUser = auth?.currentUser;
    if (!authenticatedUser?.uid) {
      const authErrorMsg = 'Debe iniciar sesión con una cuenta autenticada para guardar el presupuesto en Firestore.';
      console.error('Error al guardar presupuesto: usuario no autenticado (auth.currentUser es null).');
      setSaveError(authErrorMsg);
      return;
    }

    setGuardandoFirestore(true);
    try {
      let numeroComprobanteFinal = encabezado.numeroComprobante || '';
      if (!esAbogado && !sobrescribir) {
        const actualTrim = numeroComprobanteFinal.trim();
        const colisiona = presupuestosGuardados.some(
          (p) => String(p?.numeroComprobante || '').trim().toUpperCase() === actualTrim.toUpperCase()
        );
        if (presupuestoIdActivo || !actualTrim || (!numeroEditadoManual && colisiona) || colisiona) {
          numeroComprobanteFinal = calcularSiguienteNumeroPresupuesto(presupuestosGuardados);
          setEncabezado((prev) => ({ ...prev, numeroComprobante: numeroComprobanteFinal }));
          setNumeroEditadoManual(false);
        }
      }

      const encabezadoPersistido = {
        ...encabezado,
        numeroComprobante: numeroComprobanteFinal,
      };

      try {
        localStorage.setItem('olga_presupuesto_encabezado', JSON.stringify(encabezadoPersistido));
        localStorage.setItem(storageKeyTasas, JSON.stringify(tasasJudicialesRender));
        if (!esAbogado) {
          localStorage.setItem(storageKeyGastos, JSON.stringify(gastosAdministrativosRender));
        }
        localStorage.setItem(storageKeyHonorarios, JSON.stringify(honorariosRender));
        localStorage.setItem('olga_presupuesto_observaciones', observaciones ?? '');
        if (!esAbogado) {
          localStorage.setItem(
            'olga_presupuesto_descuento',
            JSON.stringify({ tipo: descuentoTipo, valor: Number(descuentoValor) || 0 })
          );
        }
        autoguardarClienteSilencioso();
      } catch (localErr) {
        console.warn('No se pudo actualizar respaldo localStorage de presupuesto:', localErr);
      }

      const tasasSerializadas = tasasJudicialesRender.map((t) => ({
        id: t.id || `tasa-${Date.now()}`,
        grupo: 'tasas_judiciales' as GrupoPresupuesto,
        categoria: t.categoria || 'otro',
        descripcion: t.descripcion || '',
        monto: Number(t.monto) || 0,
        tipoIva: t.tipoIva || 'exenta',
        activo: Boolean(t.activo),
        numeroComprobantePago: t.numeroComprobantePago || '',
        observacion: t.observacion || '',
      }));

      const serializarServicioPorGrupo = (
        s: ItemServicioHonorario,
        grupoForzado: 'gastos_administrativos' | 'honorarios'
      ) => ({
        id: s.id || `srv-${Date.now()}`,
        grupo: grupoForzado,
        codigoConcepto: s.codigoConcepto || '',
        categoriaServicio: grupoForzado === 'honorarios' ? 'honorario' : 'gasto',
        descripcion: s.descripcion || '',
        cantidad: Number(s.cantidad) || 1,
        precioUnitario: Number(s.precioUnitario) || 0,
        tipoIva: s.tipoIva || '10',
        montoExento: Number(s.montoExento) || 0,
        montoIva5: Number(s.montoIva5) || 0,
        montoIva10: Number(s.montoIva10) || 0,
        total: Number(s.total) || 0,
        activo: Boolean(s.activo),
        esPersonalizado: Boolean(s.esPersonalizado),
      });

      const gastosSerializados = gastosAdministrativosRender.map((g) =>
        serializarServicioPorGrupo(g, 'gastos_administrativos')
      );
      const honorariosSerializados = honorariosRender.map((h) =>
        serializarServicioPorGrupo(h, 'honorarios')
      );

      const ownerWorkspaceId = effectiveWorkspaceId || authenticatedUser.uid;
      const sanitizedPayload = limpiarParaFirestore({
        uid: authenticatedUser.uid,
        userId: ownerWorkspaceId,
        workspaceId: ownerWorkspaceId,
        tipoComprobante: encabezadoPersistido.tipoComprobante || 'Presupuesto',
        numeroComprobante: numeroComprobanteFinal,
        timbrado: encabezadoPersistido.timbrado || '',
        fechaEmision: encabezadoPersistido.fechaEmision || new Date().toISOString().slice(0, 10),
        fechaVencimientoValidez: encabezadoPersistido.fechaVencimientoValidez || '',
        condicionVenta: encabezadoPersistido.condicionVenta || 'Contado',
        clienteNombre: encabezadoPersistido.clienteNombre || '',
        clienteRucCI: encabezadoPersistido.clienteRucCI || '',
        clienteTelefono: encabezadoPersistido.clienteTelefono || '',
        clienteDireccion: encabezadoPersistido.clienteDireccion || '',
        clienteEmail: encabezadoPersistido.clienteEmail || '',
        conceptoGeneral: encabezadoPersistido.conceptoGeneral || '',
        localidad: encabezadoPersistido.localidad || 'Asunción',
        // 3 grupos explícitos e independientes
        tasasJudiciales: tasasSerializadas,
        gastosAdministrativos: gastosSerializados,
        honorarios: honorariosSerializados,
        // Campos compatibles para consumidores legacy
        tasas: tasasSerializadas,
        servicios: [...gastosSerializados, ...honorariosSerializados],
        ...(!esAbogado
          ? {
              descuentoTipo,
              descuentoValor: Math.max(0, Number(descuentoValor) || 0),
            }
          : {}),
        observaciones: observaciones ?? '',
        liquidacion: {
          subtotalTasasReembolso: Number(liquidacion.subtotalTasasReembolso) || 0,
          subtotalGastosAdministrativos: Number(liquidacion.subtotalGastosAdministrativos) || 0,
          totalVentaServicios: Number(liquidacion.totalVentaServicios) || 0,
          ...(!esAbogado
            ? {
                subtotalHonorariosBruto: Number(liquidacion.subtotalHonorariosBruto) || 0,
                descuentoAplicado: Number(liquidacion.descuentoAplicado) || 0,
                honorariosNetos: Number(liquidacion.honorariosNetos) || 0,
                subtotalGastosMaterialesServicios: Number(liquidacion.subtotalGastosMaterialesServicios) || 0,
                subtotalGastosMaterialesTasas: Number(liquidacion.subtotalGastosMaterialesTasas) || 0,
                iva5Gastos: Number(liquidacion.iva5Gastos) || 0,
                iva10Gastos: Number(liquidacion.iva10Gastos) || 0,
                totalIvaGastos: Number(liquidacion.totalIvaGastos) || 0,
                iva5Honorarios: Number(liquidacion.iva5Honorarios) || 0,
                iva10Honorarios: Number(liquidacion.iva10Honorarios) || 0,
                totalIvaHonorarios: Number(liquidacion.totalIvaHonorarios) || 0,
              }
            : {}),
          iva5: Number(liquidacion.iva5) || 0,
          iva10: Number(liquidacion.iva10) || 0,
          totalIvaLiquidado: Number(liquidacion.totalIvaLiquidado) || 0,
          totalGeneralOperacion: Number(liquidacion.totalGeneralOperacion) || 0,
        },
        membrete: {
          nombreNotario: membrete.nombreNotario || '',
          registroNotarial: membrete.registroNotarial || '',
          nombreEscribania: membrete.nombreEscribania || '',
          direccion: membrete.direccion || '',
          ciudad: membrete.ciudad || '',
          telefono: membrete.telefono || '',
          email: membrete.email || '',
          ruc: membrete.ruc || '',
          timbradoNumero: membrete.timbradoNumero || '',
          timbradoVigenciaInicio: membrete.timbradoVigenciaInicio || '',
          timbradoVigenciaFin: membrete.timbradoVigenciaFin || '',
        },
        montoTotal: Number(liquidacion.totalGeneralOperacion) || 0,
        estado: 'emitido',
      });

      if (sobrescribir && presupuestoIdActivo) {
        const updatePayload = {
          ...sanitizedPayload,
          updatedAt: serverTimestamp(),
          actualizadoEn: serverTimestamp(),
        };
        await updateDoc(doc(db, 'presupuestos', presupuestoIdActivo), updatePayload);
        setPresupuestosGuardados((prev) =>
          prev.map((item) =>
            item.id === presupuestoIdActivo
              ? { ...item, ...sanitizedPayload, updatedAt: new Date(), actualizadoEn: new Date() }
              : item
          )
        );
        setSaveToastMessage('¡Presupuesto actualizado en la base de datos!');
      } else {
        const createPayload = {
          ...sanitizedPayload,
          createdAt: serverTimestamp(),
          creadoEn: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        const docRef = await addDoc(collection(db, 'presupuestos'), createPayload);
        setPresupuestoIdActivo(docRef.id);
        setPresupuestosGuardados((prev) => {
          const nuevoRegistro = {
            id: docRef.id,
            ...sanitizedPayload,
            createdAt: new Date(),
            creadoEn: new Date(),
          };
          const sinDuplicado = prev.filter((item) => item.id !== docRef.id);
          return [nuevoRegistro, ...sinDuplicado];
        });
        setSaveToastMessage(
          !esAbogado && numeroComprobanteFinal
            ? `¡Presupuesto ${numeroComprobanteFinal} guardado correctamente!`
            : '¡Presupuesto guardado correctamente en la base de datos!'
        );
      }

      setGuardadoExito(true);
      setTimeout(() => {
        setGuardadoExito(false);
        setSaveToastMessage(null);
      }, 3500);
    } catch (e: any) {
      console.error('Error detallado al guardar presupuesto en Firestore:', {
        code: e?.code,
        message: e?.message,
        name: e?.name,
        uid: authenticatedUser?.uid,
        workspaceId: effectiveWorkspaceId || authenticatedUser?.uid,
        sobrescribir,
        presupuestoIdActivo,
        error: e,
      });
      setGuardadoExito(false);
      let mensajeUsuario = `No se pudo guardar el presupuesto en la nube: ${e?.message || 'Error desconocido'}`;
      if (e?.code === 'permission-denied') {
        mensajeUsuario = 'Permiso denegado por Firestore al guardar el presupuesto. Verifique su sesión activa e intente nuevamente.';
      } else if (e?.code === 'unavailable') {
        mensajeUsuario = 'No se pudo conectar con Firestore. Verifique su conexión a internet e intente nuevamente.';
      }
      setSaveError(mensajeUsuario);
    } finally {
      setGuardandoFirestore(false);
    }
  };

  // Iniciar un presupuesto nuevo con el siguiente número correlativo (exclusivo Escribanía)
  const handleNuevoPresupuesto = () => {
    const siguienteNumero = calcularSiguienteNumeroPresupuesto(presupuestosGuardados);
    setPresupuestoIdActivo(null);
    setNumeroEditadoManual(false);
    setDescuentoTipo('porcentaje');
    setDescuentoValor(0);
    setEncabezado({
      ...ENCABEZADO_INICIAL,
      fechaEmision: new Date().toISOString().slice(0, 10),
      numeroComprobante: siguienteNumero,
      timbrado: membrete.timbradoNumero || ENCABEZADO_INICIAL.timbrado,
      fechaVencimientoValidez: membrete.timbradoVigenciaFin || ENCABEZADO_INICIAL.fechaVencimientoValidez,
    });
    setTasas(defaultTasasBase.map((t) => ({ ...t, grupo: 'tasas_judiciales' as GrupoPresupuesto })));
    setGastosAdministrativos(
      defaultGastosBase.map((g) => normalizarItemConGrupo(g, 'gastos_administrativos'))
    );
    setHonorarios(defaultHonorariosBase.map((h) => normalizarItemConGrupo(h, 'honorarios')));
    setObservaciones(OBSERVACIONES_ESCRIBANIA_DEFAULT);
    try {
      localStorage.removeItem('olga_presupuesto_encabezado');
      localStorage.removeItem(storageKeyTasas);
      localStorage.removeItem(storageKeyGastos);
      localStorage.removeItem(storageKeyHonorarios);
      localStorage.removeItem(legacyStorageKeyTasas);
      localStorage.removeItem(legacyStorageKeyServicios);
      localStorage.removeItem('olga_presupuesto_observaciones');
      localStorage.removeItem('olga_presupuesto_descuento');
    } catch {}
    setSaveToastMessage(`Listo para nuevo presupuesto correlativo: ${siguienteNumero}`);
    setTimeout(() => setSaveToastMessage(null), 3000);
  };

  // Restaurar valores por defecto
  const handleRestaurarDefecto = () => {
    if (window.confirm('¿Desea restablecer todos los campos a los valores iniciales por defecto?')) {
      const numeroRestaurado = !esAbogado
        ? calcularSiguienteNumeroPresupuesto(presupuestosGuardados)
        : ENCABEZADO_INICIAL.numeroComprobante;
      setPresupuestoIdActivo(null);
      setNumeroEditadoManual(false);
      if (!esAbogado) {
        setDescuentoTipo('porcentaje');
        setDescuentoValor(0);
      }
      setEncabezado({
        ...ENCABEZADO_INICIAL,
        fechaEmision: new Date().toISOString().slice(0, 10),
        numeroComprobante: numeroRestaurado,
        timbrado: membrete.timbradoNumero || ENCABEZADO_INICIAL.timbrado,
        fechaVencimientoValidez: membrete.timbradoVigenciaFin || ENCABEZADO_INICIAL.fechaVencimientoValidez,
      });
      setTasas(defaultTasasBase.map((t) => ({ ...t, grupo: 'tasas_judiciales' as GrupoPresupuesto })));
      setGastosAdministrativos(
        defaultGastosBase.map((g) => normalizarItemConGrupo(g, 'gastos_administrativos'))
      );
      setHonorarios(defaultHonorariosBase.map((h) => normalizarItemConGrupo(h, 'honorarios')));
      setObservaciones(
        esAbogado
          ? 'Validez del presupuesto: 30 días a partir de la fecha de emisión. Los montos correspondientes a Tasas Judiciales CSJ y diligenciamientos quedan sujetos a aranceles oficiales vigentes.'
          : OBSERVACIONES_ESCRIBANIA_DEFAULT
      );
      try {
        localStorage.removeItem('olga_presupuesto_encabezado');
        localStorage.removeItem(storageKeyTasas);
        localStorage.removeItem(storageKeyGastos);
        localStorage.removeItem(storageKeyHonorarios);
        localStorage.removeItem(legacyStorageKeyTasas);
        localStorage.removeItem(legacyStorageKeyServicios);
        localStorage.removeItem('olga_presupuesto_observaciones');
        if (!esAbogado) {
          localStorage.removeItem('olga_presupuesto_descuento');
        }
      } catch {}
    }
  };

  const handleToggleVozPresupuesto = () => {
    setAiPresupuestoError(null);
    if (escuchandoVozPresupuesto && aiPresupuestoRecognitionRef.current) {
      try {
        aiPresupuestoRecognitionRef.current.stop();
      } catch {}
      setEscuchandoVozPresupuesto(false);
      return;
    }

    const SpeechRecognitionCtor =
      typeof window !== 'undefined'
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

    if (!SpeechRecognitionCtor) {
      setAiPresupuestoError('Tu navegador no soporta dictado por voz. Escribe los datos en el campo de texto.');
      return;
    }

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = 'es-PY';
      recognition.interimResults = false;
      recognition.continuous = false;

      recognition.onstart = () => setEscuchandoVozPresupuesto(true);
      recognition.onresult = (event: any) => {
        const transcript = Array.from(event.results || [])
          .map((res: any) => res?.[0]?.transcript || '')
          .join(' ')
          .trim();
        if (transcript) {
          setAiPresupuestoTexto((prev) => (prev ? `${prev.trim()} ${transcript}` : transcript));
        }
      };
      recognition.onerror = () => {
        setEscuchandoVozPresupuesto(false);
        setAiPresupuestoError('No se pudo capturar el audio. Verifica el permiso del micrófono.');
      };
      recognition.onend = () => {
        setEscuchandoVozPresupuesto(false);
        aiPresupuestoRecognitionRef.current = null;
      };

      aiPresupuestoRecognitionRef.current = recognition;
      recognition.start();
    } catch {
      setEscuchandoVozPresupuesto(false);
      setAiPresupuestoError('No se pudo iniciar el micrófono. Escribe los datos manualmente.');
    }
  };

  const handleCompletarPresupuestoConIA = async () => {
    const prompt = aiPresupuestoTexto.trim();
    if (!prompt || cargandoAiPresupuesto) return;

    if (escuchandoVozPresupuesto && aiPresupuestoRecognitionRef.current) {
      try {
        aiPresupuestoRecognitionRef.current.stop();
      } catch {}
      setEscuchandoVozPresupuesto(false);
    }

    setAiPresupuestoTexto('');
    setCargandoAiPresupuesto(true);
    setAiPresupuestoError(null);
    try {
      const parsed = await parsePresupuestoConIA(prompt, esAbogado);

      setEncabezado((prev) => ({
        ...prev,
        clienteNombre: parsed.clienteNombre?.trim() || prev.clienteNombre,
        clienteRucCI: parsed.clienteRucCI?.trim() || prev.clienteRucCI,
        clienteTelefono: parsed.clienteTelefono?.trim() || prev.clienteTelefono,
        clienteDireccion: parsed.clienteDireccion?.trim() || prev.clienteDireccion,
        clienteEmail: parsed.clienteEmail?.trim() || prev.clienteEmail,
        conceptoGeneral: parsed.conceptoGeneral?.trim() || prev.conceptoGeneral,
      }));

      if (Array.isArray(parsed.tasas) && parsed.tasas.length > 0) {
        const VALID_CATS: CategoriaTasaReembolso[] = ['judicial', 'hipoteca', 'municipal', 'especial', 'automotor', 'otro'];
        setTasas((prev) => {
          const next = [...prev];
          parsed.tasas!.forEach((aiTasa, idx) => {
            const desc = String(aiTasa?.descripcion || '').trim();
            const monto = Math.max(0, Math.round(Number(aiTasa?.monto) || 0));
            if (!desc && monto <= 0) return;
            const normDesc = desc.toLowerCase();
            const catRaw = String(aiTasa?.categoria || 'judicial').toLowerCase() as CategoriaTasaReembolso;
            const categoria: CategoriaTasaReembolso = VALID_CATS.includes(catRaw) ? catRaw : 'judicial';

            const matchIdx = next.findIndex((existing) => {
              const eDesc = existing.descripcion.toLowerCase();
              if (normDesc.includes('csj') || normDesc.includes('tasa judicial')) return existing.id === 'tasa-abog-csj';
              if (normDesc.includes('notif') || normDesc.includes('diligenc')) return existing.id === 'tasa-abog-notif';
              if (normDesc.includes('registr') || normDesc.includes('dgrp')) return existing.id === 'tasa-abog-reg';
              return eDesc.includes(normDesc) || normDesc.includes(eDesc);
            });

            if (matchIdx >= 0) {
              next[matchIdx] = {
                ...next[matchIdx],
                grupo: 'tasas_judiciales',
                descripcion: desc || next[matchIdx].descripcion,
                categoria,
                monto,
                activo: true,
              };
            } else {
              next.push({
                id: `tasa-ia-${Date.now()}-${idx}`,
                grupo: 'tasas_judiciales',
                categoria,
                descripcion: desc || 'Tasa judicial / gasto oficial',
                monto,
                tipoIva: 'exenta',
                activo: true,
                numeroComprobantePago: '',
              });
            }
          });
          return next;
        });
      }

      if (Array.isArray(parsed.honorarios) && parsed.honorarios.length > 0) {
        setHonorarios((prev) => {
          const next = [...prev];
          parsed.honorarios!.forEach((aiHon, idx) => {
            const desc = String(aiHon?.descripcion || '').trim();
            const cantidad = Math.max(1, Number(aiHon?.cantidad) || 1);
            const precioUnitario = Math.max(0, Math.round(Number(aiHon?.precioUnitario) || 0));
            const rawIva = String(aiHon?.tipoIva || '10').toLowerCase();
            const tipoIva: TipoIvaNotarial = rawIva === '5' ? '5' : rawIva === 'exenta' ? 'exenta' : '10';
            if (!desc && precioUnitario <= 0) return;

            const total = cantidad * precioUnitario;
            const normDesc = desc.toLowerCase();
            const matchIdx = next.findIndex((existing) => {
              const eDesc = existing.descripcion.toLowerCase();
              if (normDesc.includes('patroc') || normDesc.includes('represent')) return existing.id === 'srv-abog-patrocinio';
              if (normDesc.includes('escrit') || normDesc.includes('contrat') || normDesc.includes('demand')) return existing.id === 'srv-abog-escritos';
              if (normDesc.includes('consult') || normDesc.includes('dictam')) return existing.id === 'srv-abog-consulta';
              if (normDesc.includes('audienc')) return existing.id === 'srv-abog-audiencias';
              if (normDesc.includes('honorar')) return existing.id === 'srv-abog-hon';
              return eDesc.includes(normDesc) || normDesc.includes(eDesc);
            });

            const itemBase: Partial<ItemServicioHonorario> = {
              grupo: 'honorarios',
              categoriaServicio: 'honorario',
              descripcion: desc || 'Honorarios Profesionales',
              cantidad,
              precioUnitario,
              tipoIva,
              total,
              montoExento: tipoIva === 'exenta' ? total : 0,
              montoIva5: tipoIva === '5' ? total : 0,
              montoIva10: tipoIva === '10' ? total : 0,
              activo: true,
            };

            if (matchIdx >= 0) {
              next[matchIdx] = {
                ...next[matchIdx],
                ...itemBase,
              };
            } else {
              next.push({
                id: `srv-ia-${Date.now()}-${idx}`,
                grupo: 'honorarios',
                codigoConcepto: 'HON-IA',
                categoriaServicio: 'honorario',
                descripcion: itemBase.descripcion!,
                cantidad,
                precioUnitario,
                tipoIva,
                montoExento: itemBase.montoExento!,
                montoIva5: itemBase.montoIva5!,
                montoIva10: itemBase.montoIva10!,
                total,
                activo: true,
                esPersonalizado: true,
              });
            }
          });
          return next;
        });
      }

      void incrementarUsoIA(authUid || userProfile?.uid);
      setSaveToastMessage('¡Presupuesto completado con IA! Revisa los importes antes de guardar o imprimir.');
      setTimeout(() => setSaveToastMessage(null), 4000);
    } catch (err: any) {
      setAiPresupuestoError(err?.message || 'No se pudo completar el presupuesto con IA.');
    } finally {
      setCargandoAiPresupuesto(false);
    }
  };

  // Guardar cambios rápidos del membrete institucional
  const handleGuardarMembrete = () => {
    const configAGuardar: MembreteEscribaniaConfig = {
      ...membreteDraft,
      nombreNotario: sanitizarDatoReal(membreteDraft.nombreNotario),
      registroNotarial: sanitizarDatoReal(membreteDraft.registroNotarial),
      nombreEscribania: sanitizarDatoReal(membreteDraft.nombreEscribania),
      direccion: sanitizarDatoReal(membreteDraft.direccion),
      ciudad: sanitizarDatoReal(membreteDraft.ciudad),
      telefono: sanitizarDatoReal(membreteDraft.telefono),
      email: sanitizarDatoReal(membreteDraft.email),
      ruc: sanitizarDatoReal(membreteDraft.ruc),
      timbradoNumero: sanitizarDatoReal(membreteDraft.timbradoNumero),
      timbradoVigenciaInicio: sanitizarDatoReal(membreteDraft.timbradoVigenciaInicio),
      timbradoVigenciaFin: sanitizarDatoReal(membreteDraft.timbradoVigenciaFin),
      membreteConfigurado: true,
    };
    guardarMembreteUsuario(configAGuardar, userId);
    setMembrete(configAGuardar);
    setMembreteDraft(configAGuardar);
    // Sincronizar número de timbrado en el encabezado si aún es el mismo o estaba vacío
    if (!encabezado.timbrado || encabezado.timbrado === membrete.timbradoNumero) {
      setEncabezado(prev => ({
        ...prev,
        timbrado: configAGuardar.timbradoNumero,
        fechaVencimientoValidez: configAGuardar.timbradoVigenciaFin || prev.fechaVencimientoValidez,
      }));
    }
    setModalMembreteAbierto(false);
  };

    // Abre el Modal Oficial de Previsualización e Impresión Notarial
  const handleImprimir = () => {
    autoguardarClienteSilencioso();
    setModalImpresionAbierto(true);
  };

  const buildCurrentPresupuestoPdfInput = () => {
    const clienteNombreVal = (encabezado.clienteNombre || '').trim() || 'Cliente';
    const conceptoVal =
      (encabezado.conceptoGeneral || '').trim() ||
      (esAbogado ? 'Servicios Jurídicos y Patrocinio Procesal' : 'Servicios notariales y gestión registral');
    const rawValidez = (encabezado.fechaVencimientoValidez || '').trim();
    const validezParts = rawValidez.split('-');
    const validezFmt =
      validezParts.length === 3
        ? `${validezParts[2]}/${validezParts[1]}/${validezParts[0]}`
        : rawValidez || '30 días a partir de la fecha de emisión';
    const nombreEntidad = sanitizarDatoReal(
      esAbogado
        ? membrete.nombreNotario || membrete.nombreEscribania
        : membrete.nombreEscribania || membrete.nombreNotario
    );

    return {
      tipoComprobante: encabezado.tipoComprobante || 'Presupuesto',
      numeroComprobante: (encabezado.numeroComprobante || '').trim(),
      fechaEmision: encabezado.fechaEmision,
      validez: validezFmt,
      condicionVenta: encabezado.condicionVenta,
      conceptoGeneral: conceptoVal,
      escribania: {
        nombre: nombreEntidad,
        ruc: sanitizarDatoReal(membrete.ruc),
        registro: sanitizarDatoReal(membrete.registroNotarial),
        telefono: sanitizarDatoReal(membrete.telefono),
        direccion: sanitizarDatoReal(membrete.direccion),
        email: sanitizarDatoReal(membrete.email),
        timbrado: sanitizarDatoReal(membrete.timbradoNumero),
        esAbogado,
        omitDefaultName: true,
      },
      clienteNombre: clienteNombreVal,
      clienteDocumento: encabezado.clienteRucCI,
      clienteTelefono: encabezado.clienteTelefono,
      clienteDireccion: encabezado.clienteDireccion,
      tasas: tasasJudicialesRender
        .filter((t) => t.activo)
        .map((t) => ({
          descripcion: t.descripcion,
          monto: Number(t.monto) || 0,
          numeroComprobantePago: t.numeroComprobantePago,
        })),
      ...(!esAbogado
        ? {
            gastosAdministrativos: gastosAdministrativosRender
              .filter((g) => g.activo)
              .map((g) => ({
                descripcion: g.descripcion,
                cantidad: Number(g.cantidad) || 1,
                precioUnitario: Number(g.precioUnitario) || 0,
                total: Number(g.total) || (Number(g.cantidad) || 1) * (Number(g.precioUnitario) || 0),
                tipoIva: g.tipoIva,
              })),
            honorarios: honorariosRender
              .filter((h) => h.activo)
              .map((h) => ({
                descripcion: h.descripcion,
                cantidad: Number(h.cantidad) || 1,
                precioUnitario: Number(h.precioUnitario) || 0,
                total: Number(h.total) || (Number(h.cantidad) || 1) * (Number(h.precioUnitario) || 0),
                tipoIva: h.tipoIva,
              })),
          }
        : {}),
      servicios: [...gastosAdministrativosRender, ...honorariosRender]
        .filter((s) => s.activo)
        .map((s) => ({
          descripcion: s.descripcion,
          cantidad: Number(s.cantidad) || 1,
          precioUnitario: Number(s.precioUnitario) || 0,
          total: Number(s.total) || (Number(s.cantidad) || 1) * (Number(s.precioUnitario) || 0),
          tipoIva: s.tipoIva,
        })),
      subtotalTasas: Number(liquidacion.subtotalTasasReembolso) || 0,
      subtotalServicios: Number(liquidacion.totalVentaServicios) || 0,
      ...(!esAbogado
        ? {
            subtotalGastosAdministrativos: Number(liquidacion.subtotalGastosAdministrativos) || 0,
            subtotalHonorarios: Number(liquidacion.subtotalHonorariosBruto) || 0,
            descuentoTipo,
            descuentoValor: Math.max(0, Number(descuentoValor) || 0),
            descuentoMonto: Number(liquidacion.descuentoAplicado) || 0,
            honorariosNetos: Number(liquidacion.honorariosNetos) || 0,
            subtotalGastosMaterialesTasas: Number(liquidacion.subtotalGastosMaterialesTasas) || 0,
          }
        : {}),
      iva5: Number(liquidacion.iva5) || 0,
      iva10: Number(liquidacion.iva10) || 0,
      subtotalServiciosExentas: Number(liquidacion.subtotalServiciosExentas) || 0,
      subtotalServicios5: Number(liquidacion.subtotalServicios5) || 0,
      subtotalServicios10: Number(liquidacion.subtotalServicios10) || 0,
      totalIva: Number(liquidacion.totalIvaLiquidado) || 0,
      totalGeneral: Number(liquidacion.totalGeneralOperacion) || 0,
      totalLetras: liquidacion.totalLetras,
      notas: observaciones || OBSERVACIONES_ESCRIBANIA_DEFAULT,
    };
  };

  const handleDescargarPdfPresupuesto = () => {
    if (descargandoPdf) return;
    setDescargandoPdf(true);
    setSaveError(null);
    try {
      autoguardarClienteSilencioso();
      const payload = buildCurrentPresupuestoPdfInput();
      const pdf = generatePresupuestoPdfBase64(payload);
      const nroSafe = (payload.numeroComprobante || 'S-N').replace(/[\\/:*?"<>|\s]+/g, '-');
      const cliSafe = (payload.clienteNombre || 'Cliente')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[\\/:*?"<>|]+/g, '')
        .replace(/\s+/g, '_')
        .slice(0, 48) || 'Cliente';
      const nombreArchivo = `Presupuesto_${nroSafe}_${cliSafe}.pdf`;
      downloadPdfFromBase64(pdf.fileBase64, nombreArchivo);
      setSaveToastMessage(`PDF descargado: ${nombreArchivo}`);
      setTimeout(() => setSaveToastMessage(null), 3500);
    } catch (err) {
      console.warn('Error generando PDF directo, usando fallback de impresión:', err);
      try {
        handleImprimirPresupuestoDirecto(formatoPapel);
      } catch {
        window.print();
      }
    } finally {
      setDescargandoPdf(false);
    }
  };

  const handleGuardarEnDocumentos = async () => {
    if (guardandoEnDocumentos) return;
    setSaveError(null);

    const authenticatedUser = auth?.currentUser;
    if (!authenticatedUser?.uid) {
      setSaveError('Debe iniciar sesión con una cuenta autenticada para guardar el presupuesto en Documentos.');
      return;
    }

    setGuardandoEnDocumentos(true);
    setGuardadoEnDocumentosExito(false);
    try {
      autoguardarClienteSilencioso();

      const numComp = (encabezado.numeroComprobante || 'PRES-0001').trim();
      const clienteNom = (encabezado.clienteNombre || 'Consumidor Final').trim();
      const clienteDoc = (encabezado.clienteRucCI || 'A confirmar').trim();
      const concepto =
        (encabezado.conceptoGeneral || '').trim() ||
        (esAbogado ? 'Servicios Jurídicos y Patrocinio Procesal' : 'Servicios y Gestiones Notariales');

      const tasasActivas = tasasJudicialesRender.filter((t) => t.activo);
      const gastosActivos = gastosAdministrativosRender.filter((g) => g.activo);
      const honorariosActivos = honorariosRender.filter((h) => h.activo);

      const lineasTasas =
        tasasActivas.length > 0
          ? tasasActivas.map(
              (t, i) =>
                `${i + 1}. ${t.descripcion}${t.numeroComprobantePago ? ` (Comp.: ${t.numeroComprobantePago})` : ''} — Gs. ${Number(t.monto || 0).toLocaleString('es-PY')}`
            )
          : ['Sin tasas judiciales asignadas.'];

      const formatearLineaItem = (item: ItemServicioHonorario, i: number) => {
        const cant = Number(item.cantidad) || 1;
        const unit = Number(item.precioUnitario) || 0;
        const tot = Number(item.total ?? cant * unit) || 0;
        const ivaTxt = item.tipoIva === 'exenta' ? 'Exenta' : `IVA ${item.tipoIva}%`;
        return `${i + 1}. ${item.descripcion} | Cant.: ${cant} x Gs. ${unit.toLocaleString('es-PY')} (${ivaTxt}) = Gs. ${tot.toLocaleString('es-PY')}`;
      };

      const lineasGastos =
        gastosActivos.length > 0
          ? gastosActivos.map(formatearLineaItem)
          : ['Sin gastos administrativos cargados.'];

      const lineasHonorarios =
        honorariosActivos.length > 0
          ? honorariosActivos.map(formatearLineaItem)
          : ['Sin honorarios cargados.'];

      const nombrePrincipalDoc = sanitizarDatoReal(membrete.nombreNotario || membrete.nombreEscribania);
      const nombreSecundarioDoc =
        membrete.nombreEscribania && membrete.nombreEscribania !== nombrePrincipalDoc
          ? sanitizarDatoReal(membrete.nombreEscribania)
          : '';
      const headerLineas = [
        nombrePrincipalDoc ? nombrePrincipalDoc.toUpperCase() : '',
        [sanitizarDatoReal(membrete.registroNotarial), nombreSecundarioDoc].filter(Boolean).join(' • '),
        [
          sanitizarDatoReal(membrete.ruc) ? `RUC: ${sanitizarDatoReal(membrete.ruc)}` : '',
          sanitizarDatoReal(membrete.telefono) ? `Tel.: ${sanitizarDatoReal(membrete.telefono)}` : '',
          sanitizarDatoReal(membrete.timbradoNumero) ? `Timbrado: ${sanitizarDatoReal(membrete.timbradoNumero)}` : '',
        ]
          .filter(Boolean)
          .join(' | '),
        sanitizarDatoReal(membrete.direccion),
        sanitizarDatoReal(membrete.email),
      ].filter(Boolean);

      const textoFormateado = [
        ...headerLineas,
        ...(headerLineas.length > 0 ? ['============================================================'] : []),
        esAbogado
          ? 'PRESUPUESTO DE HONORARIOS Y GASTOS JURÍDICOS'
          : 'PRESUPUESTO DE HONORARIOS Y GASTOS NOTARIALES',
        `Comprobante: ${encabezado.tipoComprobante || 'Presupuesto'} N.º ${numComp}`,
        `Fecha de Emisión: ${encabezado.fechaEmision || new Date().toISOString().slice(0, 10)}   |   Condición: ${encabezado.condicionVenta || 'Contado'}   |   Validez: 30 días`,
        '',
        'DATOS DEL CLIENTE Y CONCEPTO:',
        `• Cliente / Razón Social: ${clienteNom}`,
        `• C.I. / R.U.C.: ${clienteDoc}`,
        encabezado.clienteTelefono ? `• Teléfono: ${encabezado.clienteTelefono}` : '',
        encabezado.clienteDireccion ? `• Domicilio: ${encabezado.clienteDireccion}` : '',
        `• ${esAbogado ? 'Causa / Concepto Jurídico' : 'Acto / Concepto Notarial'}: ${concepto}`,
        '',
        esAbogado
          ? 'I. TASAS JUDICIALES, ARANCELES Y REEMBOLSOS OFICIALES (EXENTAS DE IVA):'
          : 'I. TASAS JUDICIALES (EXENTAS DE IVA):',
        ...lineasTasas,
        `Subtotal Tasas Judiciales: Gs. ${liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}`,
        '',
        ...(!esAbogado
          ? [
              'II. GASTOS ADMINISTRATIVOS:',
              ...lineasGastos,
              `Subtotal Gastos Administrativos: Gs. ${liquidacion.subtotalGastosAdministrativos.toLocaleString('es-PY')}`,
              '',
              'III. HONORARIOS:',
              ...lineasHonorarios,
              `Subtotal Bruto Honorarios: Gs. ${liquidacion.subtotalHonorariosBruto.toLocaleString('es-PY')}`,
              ...(liquidacion.descuentoAplicado > 0
                ? [
                    `Descuento sobre Honorarios${descuentoTipo === 'porcentaje' ? ` (${descuentoValor}%)` : ''}: - Gs. ${liquidacion.descuentoAplicado.toLocaleString('es-PY')}`,
                  ]
                : []),
              `Subtotal Honorarios Netos: Gs. ${liquidacion.honorariosNetos.toLocaleString('es-PY')}`,
              '',
            ]
          : [
              'II. SERVICIOS JURÍDICOS Y HONORARIOS PROFESIONALES:',
              ...lineasHonorarios,
              `Subtotal Honorarios y Servicios: Gs. ${liquidacion.totalVentaServicios.toLocaleString('es-PY')}`,
              '',
            ]),
        'LIQUIDACIÓN TRIBUTARIA Y TOTAL GENERAL:',
        `• 1. Tasas Judiciales (Exentas): Gs. ${liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}`,
        ...(!esAbogado
          ? [
              `• 2. Gastos Administrativos: Gs. ${liquidacion.subtotalGastosAdministrativos.toLocaleString('es-PY')}`,
              `• 3. Honorarios (Bruto): Gs. ${liquidacion.subtotalHonorariosBruto.toLocaleString('es-PY')}`,
              ...(liquidacion.descuentoAplicado > 0
                ? [
                    `• Descuento sobre Honorarios${descuentoTipo === 'porcentaje' ? ` (${descuentoValor}%)` : ''}: - Gs. ${liquidacion.descuentoAplicado.toLocaleString('es-PY')}`,
                  ]
                : []),
              `• 3. Honorarios Netos: Gs. ${liquidacion.honorariosNetos.toLocaleString('es-PY')}`,
            ]
          : [
              `• 2. Honorarios y Servicios: Gs. ${liquidacion.totalVentaServicios.toLocaleString('es-PY')}`,
            ]),
        `• Liquidación IVA 5%: Gs. ${liquidacion.iva5.toLocaleString('es-PY')}`,
        `• Liquidación IVA 10%: Gs. ${liquidacion.iva10.toLocaleString('es-PY')}`,
        `• Total IVA Liquidado: Gs. ${liquidacion.totalIvaLiquidado.toLocaleString('es-PY')}`,
        `• TOTAL GENERAL A PAGAR: Gs. ${liquidacion.totalGeneralOperacion.toLocaleString('es-PY')}`,
        '',
        'OBSERVACIONES Y VALIDEZ:',
        observaciones || OBSERVACIONES_ESCRIBANIA_DEFAULT,
      ]
        .filter((line) => line !== undefined)
        .join('\n');

      const ownerWorkspaceId = effectiveWorkspaceId || authenticatedUser.uid;
      const creatorName =
        userProfile?.nombre ||
        userProfile?.razonSocial ||
        authenticatedUser.displayName ||
        authenticatedUser.email?.split('@')[0] ||
        'Usuario';
      const creatorRole = userProfile?.role || userProfile?.rol || 'titular';
      const carpetaDestino = 'Presupuestos';
      const tituloDocumento = `${encabezado.tipoComprobante || 'Presupuesto'} ${numComp} - ${clienteNom}`;

      await addDoc(collection(db, 'documentos_olga'), {
        texto: textoFormateado,
        tipo: tituloDocumento,
        tipoHoja: 'blanca',
        tipoPapel: 'blanco',
        modoImpresion: 'simple',
        includeHeader: true,
        userId: ownerWorkspaceId,
        creator_id: authenticatedUser.uid,
        createdBy: authenticatedUser.uid,
        creator_name: creatorName,
        creator_role: creatorRole,
        categoria: carpetaDestino,
        origenModulo: 'presupuestos',
        numeroComprobante: numComp,
        clienteNombre: clienteNom,
        montoTotal: Number(liquidacion.totalGeneralOperacion) || 0,
        createdAt: new Date().toISOString(),
        fechaCreacion: serverTimestamp(),
      });

      setGuardadoEnDocumentosExito(true);
      setSaveToastMessage(`¡Presupuesto guardado en Documentos (carpeta "${carpetaDestino}")!`);
      setTimeout(() => {
        setGuardadoEnDocumentosExito(false);
        setSaveToastMessage(null);
      }, 4000);
    } catch (e: any) {
      console.error('Error al guardar presupuesto en documentos_olga:', e);
      setSaveError(
        e?.code === 'permission-denied'
          ? 'Permiso denegado por Firestore al guardar en Documentos.'
          : `No se pudo guardar en Documentos: ${e?.message || 'Error de conexión'}`
      );
    } finally {
      setGuardandoEnDocumentos(false);
    }
  };

  // Motor de Impresión Notarial Directo (Genera una ventana limpia calibrada a 1 página exacta en A4 u Oficio)
  const handleImprimirPresupuestoDirecto = (formato: 'a4' | 'oficio' = formatoPapel) => {
    autoguardarClienteSilencioso();
    
    const tasasActivas = tasasJudicialesRender.filter((t) => t.activo);
    const gastosActivos = gastosAdministrativosRender.filter((g) => g.activo);
    const honorariosActivos = honorariosRender.filter((h) => h.activo);

    const pageSizeCss = formato === 'a4' ? '210mm 297mm' : '216mm 330mm';
    const numPresupuesto = encabezado.numeroComprobante || 'PRES-0001';
    const fechaEmision = encabezado.fechaEmision || new Date().toISOString().slice(0, 10);
    const clienteNombre = encabezado.clienteNombre || 'Consumidor Final';
    const clienteRuc = encabezado.clienteRucCI || 'Sin Especificar';
    const clienteTel = encabezado.clienteTelefono || '-';
    const clienteDir = encabezado.clienteDireccion || '-';
    const concepto = encabezado.conceptoGeneral || (esAbogado ? 'Servicios Jurídicos y Patrocinio Procesal' : 'Servicios y Gestiones Notariales');

    const htmlContent = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>${esAbogado ? 'Presupuesto Jurídico' : 'Presupuesto Notarial'} ${numPresupuesto} - ${clienteNombre}</title>
  <style>
    @page {
      size: ${pageSizeCss} portrait;
      margin: 8mm 12mm 8mm 12mm;
    }
    *, *::before, *::after {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      font-size: 9pt;
      line-height: 1.3;
    }
    .hoja-impresion {
      width: 100%;
      max-width: ${formato === 'a4' ? '190mm' : '196mm'};
      margin: 0 auto;
      padding: 2mm 0;
    }
    .header-box {
      border-bottom: 2px solid #0f172a;
      padding-bottom: 8px;
      margin-bottom: 10px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .notaria-title {
      font-size: 14pt;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: #0f172a;
      margin: 0 0 2px 0;
      font-family: Georgia, "Times New Roman", serif;
    }
    .notaria-sub {
      font-size: 8pt;
      color: #475569;
      margin: 1px 0;
      line-height: 1.25;
    }
    .presupuesto-badge {
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 6px 12px;
      text-align: right;
      min-width: 160px;
    }
    .presupuesto-badge h2 {
      margin: 0 0 4px 0;
      font-size: 11pt;
      font-weight: 900;
      color: #0f172a;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .presupuesto-badge p {
      margin: 1px 0;
      font-size: 8pt;
      color: #334155;
    }
    .cliente-card {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px 12px;
      margin-bottom: 10px;
      background: #f8fafc;
      display: grid;
      grid-template-columns: 2fr 1.2fr;
      gap: 5px 16px;
      font-size: 8.5pt;
    }
    .cliente-card .full-row {
      grid-column: 1 / -1;
    }
    .cliente-card strong {
      color: #0f172a;
      text-transform: uppercase;
      font-size: 7.5pt;
      letter-spacing: 0.3px;
    }
    .seccion-title {
      font-size: 8.5pt;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: #0f172a;
      background: #e2e8f0;
      padding: 3.5px 8px;
      border-radius: 4px;
      margin: 8px 0 5px 0;
      display: flex;
      justify-content: space-between;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 6px;
      font-size: 8.5pt;
    }
    th {
      background: #f1f5f9;
      color: #334155;
      font-weight: 700;
      text-align: left;
      padding: 3.5px 6px;
      border-bottom: 1px solid #cbd5e1;
      font-size: 7.5pt;
      text-transform: uppercase;
    }
    td {
      padding: 3.5px 6px;
      border-bottom: 1px solid #f1f5f9;
      color: #1e293b;
    }
    .text-right { text-align: right; }
    .text-center { text-align: center; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .subtotal-row {
      font-weight: 700;
      background: #f8fafc;
      border-top: 1px solid #cbd5e1;
    }
    .liquidacion-box {
      border: 1.5px solid #0f172a;
      border-radius: 8px;
      padding: 7px 12px;
      margin-top: 8px;
      margin-bottom: 8px;
      display: grid;
      grid-template-columns: 1fr 1.3fr;
      gap: 12px;
      background: #ffffff;
    }
    .liquidacion-iva {
      font-size: 7.5pt;
      color: #475569;
      border-right: 1px dashed #cbd5e1;
      padding-right: 12px;
    }
    .liquidacion-totales {
      text-align: right;
    }
    .total-general {
      font-size: 13pt;
      font-weight: 900;
      color: #0f172a;
      margin-top: 4px;
      padding-top: 4px;
      border-top: 1px solid #e2e8f0;
    }
    .observaciones-box {
      font-size: 7.5pt;
      color: #64748b;
      line-height: 1.25;
      margin-bottom: 12px;
      border-left: 2px solid #cbd5e1;
      padding-left: 8px;
    }
    .firmas-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 30px;
      margin-top: 22px;
      text-align: center;
    }
    .linea-firma {
      border-top: 1px solid #0f172a;
      padding-top: 4px;
      font-size: 8pt;
      font-weight: 700;
      color: #0f172a;
    }
    .cargo-firma {
      font-size: 7pt;
      color: #64748b;
      text-transform: uppercase;
    }
  </style>
</head>
<body>
  <div class="hoja-impresion">
    <div class="header-box">
      <div>
        ${(membrete.nombreNotario || membrete.nombreEscribania) ? `<h1 class="notaria-title">${membrete.nombreNotario || membrete.nombreEscribania}</h1>` : ''}
        ${[membrete.registroNotarial ? `<strong>${membrete.registroNotarial}</strong>` : '', (membrete.nombreEscribania && membrete.nombreEscribania !== membrete.nombreNotario) ? membrete.nombreEscribania : ''].filter(Boolean).length > 0 ? `<p class="notaria-sub">${[membrete.registroNotarial ? `<strong>${membrete.registroNotarial}</strong>` : '', (membrete.nombreEscribania && membrete.nombreEscribania !== membrete.nombreNotario) ? membrete.nombreEscribania : ''].filter(Boolean).join(' • ')}</p>` : ''}
        ${membrete.direccion ? `<p class="notaria-sub">${membrete.direccion}</p>` : ''}
        ${[membrete.telefono ? `Tel: ${membrete.telefono}` : '', membrete.ruc ? `R.U.C.: ${membrete.ruc}` : '', membrete.timbradoNumero ? `Timbrado: ${membrete.timbradoNumero}` : '', membrete.email ? `Email: ${membrete.email}` : ''].filter(Boolean).length > 0 ? `<p class="notaria-sub">${[membrete.telefono ? `Tel: ${membrete.telefono}` : '', membrete.ruc ? `R.U.C.: ${membrete.ruc}` : '', membrete.timbradoNumero ? `Timbrado: ${membrete.timbradoNumero}` : '', membrete.email ? `Email: ${membrete.email}` : ''].filter(Boolean).join(' | ')}</p>` : ''}
      </div>
      <div class="presupuesto-badge">
        <h2>${encabezado.tipoComprobante || 'PRESUPUESTO'}</h2>
        <p><strong>Nº:</strong> <span class="mono">${numPresupuesto}</span></p>
        <p><strong>Fecha Emisión:</strong> ${fechaEmision}</p>
        <p><strong>Condición:</strong> ${encabezado.condicionVenta || 'Contado'}</p>
        <p><strong>Validez:</strong> 30 días</p>
      </div>
    </div>

    <div class="cliente-card">
      <div>
        <strong>Cliente / Razón Social:</strong><br>
        <span style="font-weight: 700; font-size: 9.5pt;">${clienteNombre}</span>
      </div>
      <div>
        <strong>R.U.C. / C.I. Nº:</strong><br>
        <span class="mono" style="font-weight: 700;">${clienteRuc}</span>
      </div>
      <div>
        <strong>Domicilio / Sede:</strong><br>
        <span>${clienteDir}</span>
      </div>
      <div>
        <strong>Teléfono:</strong><br>
        <span>${clienteTel}</span>
      </div>
      <div class="full-row" style="border-top: 1px dashed #e2e8f0; padding-top: 4px;">
        <strong>${esAbogado ? 'Causa / Concepto Jurídico:' : 'Acto / Concepto Notarial:'}</strong>
        <span style="font-weight: 600; color: #0f172a; margin-left: 4px;">${concepto}</span>
      </div>
    </div>

    <div class="seccion-title">
      <span>${esAbogado ? 'I. Tasas Judiciales, Aranceles de Registro e Impuestos (Exentas de IVA)' : 'I. Tasas Judiciales (Exentas de IVA)'}</span>
      <span>Subtotal: Gs. ${liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}</span>
    </div>
    <table>
      <thead>
        <tr>
          <th style="width: 65%;">Concepto / Arancel Oficial</th>
          <th style="width: 15%; text-align: center;">Nº Comprobante</th>
          <th style="width: 20%; text-align: right;">Importe (PYG)</th>
        </tr>
      </thead>
      <tbody>
        ${tasasActivas.length > 0 ? tasasActivas.map(t => `
          <tr>
            <td>${t.descripcion}</td>
            <td class="text-center mono" style="font-size: 8pt; color: #64748b;">${t.numeroComprobantePago || '-'}</td>
            <td class="text-right mono font-bold">Gs. ${Number(t.monto).toLocaleString('es-PY')}</td>
          </tr>
        `).join('') : `
          <tr>
            <td colspan="3" style="text-align: center; color: #94a3b8; font-style: italic; padding: 6px;">Sin tasas judiciales asignadas a este presupuesto.</td>
          </tr>
        `}
        <tr class="subtotal-row">
          <td colspan="2">SUBTOTAL TASAS JUDICIALES (EXENTAS DE IVA)</td>
          <td class="text-right mono">Gs. ${liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}</td>
        </tr>
      </tbody>
    </table>

    ${!esAbogado ? `
      <div class="seccion-title">
        <span>II. Gastos Administrativos</span>
        <span>Subtotal: Gs. ${liquidacion.subtotalGastosAdministrativos.toLocaleString('es-PY')}</span>
      </div>
      <table>
        <thead>
          <tr>
            <th style="width: 55%;">Descripción del Gasto Administrativo</th>
            <th style="width: 10%; text-align: center;">Cant.</th>
            <th style="width: 15%; text-align: right;">Precio Unit.</th>
            <th style="width: 5%; text-align: center;">IVA</th>
            <th style="width: 15%; text-align: right;">Subtotal (PYG)</th>
          </tr>
        </thead>
        <tbody>
          ${gastosActivos.length > 0 ? gastosActivos.map(g => `
            <tr>
              <td>${g.descripcion}</td>
              <td class="text-center mono">${g.cantidad}</td>
              <td class="text-right mono">Gs. ${Number(g.precioUnitario).toLocaleString('es-PY')}</td>
              <td class="text-center mono" style="font-size: 7.5pt;">${g.tipoIva === 'exenta' ? 'Ex.' : g.tipoIva + '%'}</td>
              <td class="text-right mono font-bold">Gs. ${Number(g.total).toLocaleString('es-PY')}</td>
            </tr>
          `).join('') : `
            <tr>
              <td colspan="5" style="text-align: center; color: #94a3b8; font-style: italic; padding: 6px;">Sin gastos administrativos cargados.</td>
            </tr>
          `}
          <tr class="subtotal-row">
            <td colspan="4">SUBTOTAL GASTOS ADMINISTRATIVOS${liquidacion.totalIvaGastos > 0 ? ` (IVA inc.: Gs. ${liquidacion.totalIvaGastos.toLocaleString('es-PY')})` : ''}</td>
            <td class="text-right mono">Gs. ${liquidacion.subtotalGastosAdministrativos.toLocaleString('es-PY')}</td>
          </tr>
        </tbody>
      </table>

      <div class="seccion-title">
        <span>III. Honorarios</span>
        <span>Subtotal Neto: Gs. ${liquidacion.honorariosNetos.toLocaleString('es-PY')}</span>
      </div>
      <table>
        <thead>
          <tr>
            <th style="width: 55%;">Descripción del Honorario Profesional</th>
            <th style="width: 10%; text-align: center;">Cant.</th>
            <th style="width: 15%; text-align: right;">Precio Unit.</th>
            <th style="width: 5%; text-align: center;">IVA</th>
            <th style="width: 15%; text-align: right;">Subtotal (PYG)</th>
          </tr>
        </thead>
        <tbody>
          ${honorariosActivos.length > 0 ? honorariosActivos.map(h => `
            <tr>
              <td>${h.descripcion}</td>
              <td class="text-center mono">${h.cantidad}</td>
              <td class="text-right mono">Gs. ${Number(h.precioUnitario).toLocaleString('es-PY')}</td>
              <td class="text-center mono" style="font-size: 7.5pt;">${h.tipoIva === 'exenta' ? 'Ex.' : h.tipoIva + '%'}</td>
              <td class="text-right mono font-bold">Gs. ${Number(h.total).toLocaleString('es-PY')}</td>
            </tr>
          `).join('') : `
            <tr>
              <td colspan="5" style="text-align: center; color: #94a3b8; font-style: italic; padding: 6px;">Sin honorarios profesionales cargados.</td>
            </tr>
          `}
          ${liquidacion.descuentoAplicado > 0 ? `
            <tr>
              <td colspan="4">Subtotal Bruto de Honorarios Profesionales</td>
              <td class="text-right mono font-bold">Gs. ${liquidacion.subtotalHonorariosBruto.toLocaleString('es-PY')}</td>
            </tr>
            <tr>
              <td colspan="4" style="color: #b45309; font-weight: 600;">Descuento sobre Honorarios Profesionales${descuentoTipo === 'porcentaje' ? ` (${descuentoValor}%)` : ''}</td>
              <td class="text-right mono font-bold" style="color: #b45309;">- Gs. ${liquidacion.descuentoAplicado.toLocaleString('es-PY')}</td>
            </tr>
          ` : ''}
          <tr class="subtotal-row">
            <td colspan="4">SUBTOTAL HONORARIOS${liquidacion.descuentoAplicado > 0 ? ' (NETO)' : ''}${liquidacion.totalIvaHonorarios > 0 ? ` (IVA inc.: Gs. ${liquidacion.totalIvaHonorarios.toLocaleString('es-PY')})` : ''}</td>
            <td class="text-right mono">Gs. ${liquidacion.honorariosNetos.toLocaleString('es-PY')}</td>
          </tr>
        </tbody>
      </table>
    ` : `
      <div class="seccion-title">
        <span>II. SERVICIOS JURÍDICOS Y HONORARIOS PROFESIONALES</span>
        <span>Subtotal: Gs. ${liquidacion.totalVentaServicios.toLocaleString('es-PY')}</span>
      </div>
      <table>
        <thead>
          <tr>
            <th style="width: 55%;">Descripción del Servicio / Honorario</th>
            <th style="width: 10%; text-align: center;">Cant.</th>
            <th style="width: 15%; text-align: right;">Precio Unit.</th>
            <th style="width: 5%; text-align: center;">IVA</th>
            <th style="width: 15%; text-align: right;">Subtotal (PYG)</th>
          </tr>
        </thead>
        <tbody>
          ${honorariosActivos.length > 0 ? honorariosActivos.map(s => `
            <tr>
              <td>${s.descripcion}</td>
              <td class="text-center mono">${s.cantidad}</td>
              <td class="text-right mono">Gs. ${Number(s.precioUnitario).toLocaleString('es-PY')}</td>
              <td class="text-center mono" style="font-size: 7.5pt;">${s.tipoIva === 'exenta' ? 'Ex.' : s.tipoIva + '%'}</td>
              <td class="text-right mono font-bold">Gs. ${Number(s.total).toLocaleString('es-PY')}</td>
            </tr>
          `).join('') : `
            <tr>
              <td colspan="5" style="text-align: center; color: #94a3b8; font-style: italic; padding: 6px;">Sin honorarios de servicios cargados.</td>
            </tr>
          `}
          <tr class="subtotal-row">
            <td colspan="4">TOTAL SERVICIOS Y HONORARIOS PROFESIONALES</td>
            <td class="text-right mono">Gs. ${liquidacion.totalVentaServicios.toLocaleString('es-PY')}</td>
          </tr>
        </tbody>
      </table>
    `}

    <div class="liquidacion-box">
      <div class="liquidacion-iva">
        <strong style="text-transform: uppercase; color: #334155; font-size: 7.5pt;">Liquidación del Impuesto al Valor Agregado (IVA):</strong><br>
        <div style="margin-top: 3px; display: grid; grid-template-columns: 1fr 1fr; gap: 2px;">
          <span>Exentas (c/ Tasas):</span><span class="mono text-right">Gs. ${(liquidacion.subtotalTasasReembolso + liquidacion.subtotalServiciosExentas).toLocaleString('es-PY')}</span>
          <span>Gravadas 5%:</span><span class="mono text-right">Gs. ${liquidacion.subtotalServicios5.toLocaleString('es-PY')}</span>
          <span>Gravadas 10%:</span><span class="mono text-right">Gs. ${liquidacion.subtotalServicios10.toLocaleString('es-PY')}</span>
          <span>Liquidación IVA 5%:</span><span class="mono text-right">Gs. ${liquidacion.iva5.toLocaleString('es-PY')}</span>
          <span>Liquidación IVA 10%:</span><span class="mono text-right">Gs. ${liquidacion.iva10.toLocaleString('es-PY')}</span>
          <span style="font-weight: 700; color: #0f172a;">TOTAL IVA LIQUIDADO:</span><span class="mono text-right" style="font-weight: 700; color: #0f172a;">Gs. ${liquidacion.totalIvaLiquidado.toLocaleString('es-PY')}</span>
        </div>
      </div>
      <div class="liquidacion-totales">
        ${!esAbogado ? `
          <div style="font-size: 8pt; color: #475569; display: flex; justify-content: space-between;">
            <span>1. Tasas Judiciales (Exentas):</span>
            <span class="mono font-bold">Gs. ${liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}</span>
          </div>
          <div style="font-size: 8pt; color: #475569; display: flex; justify-content: space-between; margin-top: 2px;">
            <span>2. Gastos Administrativos:</span>
            <span class="mono font-bold">Gs. ${liquidacion.subtotalGastosAdministrativos.toLocaleString('es-PY')}</span>
          </div>
          ${liquidacion.descuentoAplicado > 0 ? `
            <div style="font-size: 8pt; color: #475569; display: flex; justify-content: space-between; margin-top: 2px;">
              <span>3. Honorarios (Bruto):</span>
              <span class="mono font-bold">Gs. ${liquidacion.subtotalHonorariosBruto.toLocaleString('es-PY')}</span>
            </div>
            <div style="font-size: 8pt; color: #b45309; display: flex; justify-content: space-between; margin-top: 2px;">
              <span>Descuento Honorarios${descuentoTipo === 'porcentaje' ? ` (${descuentoValor}%)` : ''}:</span>
              <span class="mono font-bold">- Gs. ${liquidacion.descuentoAplicado.toLocaleString('es-PY')}</span>
            </div>
          ` : ''}
          <div style="font-size: 8pt; color: #0f172a; display: flex; justify-content: space-between; margin-top: 2px;">
            <span style="font-weight: 700;">3. Honorarios${liquidacion.descuentoAplicado > 0 ? ' Netos' : ''}:</span>
            <span class="mono font-bold">Gs. ${liquidacion.honorariosNetos.toLocaleString('es-PY')}</span>
          </div>
        ` : `
          <div style="font-size: 8pt; color: #475569; display: flex; justify-content: space-between;">
            <span>Subtotal Tasas Judiciales:</span>
            <span class="mono font-bold">Gs. ${liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}</span>
          </div>
          <div style="font-size: 8pt; color: #475569; display: flex; justify-content: space-between; margin-top: 2px;">
            <span>Subtotal Servicios y Honorarios:</span>
            <span class="mono font-bold">Gs. ${liquidacion.totalVentaServicios.toLocaleString('es-PY')}</span>
          </div>
        `}
        <div class="total-general" style="display: flex; justify-content: space-between; align-items: baseline;">
          <span style="font-size: 9.5pt; text-transform: uppercase; letter-spacing: 0.5px;">TOTAL GENERAL A PAGAR:</span>
          <span class="mono" style="font-size: 13pt; color: #0f172a;">Gs. ${liquidacion.totalGeneralOperacion.toLocaleString('es-PY')}</span>
        </div>
      </div>
    </div>

    <div class="observaciones-box">
      <strong>Validez y Observaciones:</strong> ${observaciones || OBSERVACIONES_ESCRIBANIA_DEFAULT}
    </div>

    <div class="firmas-grid">
      <div>
        <div class="linea-firma">Firma y Aclaración del Cliente / Aceptación</div>
        <div class="cargo-firma">C.I. / R.U.C.: ${clienteRuc}</div>
      </div>
      <div>
        <div class="linea-firma">${membrete.nombreNotario || membrete.nombreEscribania || (esAbogado ? 'Firma y Aclaración del Profesional' : 'Firma y Aclaración del Notario')}</div>
        <div class="cargo-firma">${[membrete.registroNotarial, 'Sello Oficial'].filter(Boolean).join(' • ')}</div>
      </div>
    </div>
  </div>
</body>
</html>`;

    try {
      const win = window.open('', '_blank');
      if (win) {
        win.document.open();
        win.document.write(htmlContent);
        win.document.close();
        win.focus();
        setTimeout(() => {
          win.print();
        }, 350);
        return;
      }
    } catch (e) {
      console.warn('window.open no disponible, usando fallback con iframe:', e);
    }

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document || iframe.contentDocument;
    if (doc) {
      doc.open();
      doc.write(htmlContent);
      doc.close();
      setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        setTimeout(() => {
          document.body.removeChild(iframe);
        }, 1000);
      }, 350);
    }
  };

  return (
    <div
      className={`w-full space-y-5 font-sans transition-colors duration-200 rounded-2xl p-3 sm:p-5 print:space-y-4 print:p-0 print:m-0 print:bg-white print:text-black ${
        modoFondoBlanco ? 'bg-slate-50/60 text-slate-900' : 'bg-slate-950 text-slate-100'
      }`}
      id="modulo-presupuestos-root"
    >
      {/* Cabecera Principal Limpia y Compacta (oculta al imprimir) */}
      <header
        className={`border rounded-xl px-5 py-4 flex flex-col 2xl:flex-row 2xl:items-center 2xl:justify-between gap-4 print:hidden ${
          modoFondoBlanco
            ? 'bg-white border-slate-200 border-b-slate-200'
            : 'bg-slate-900 border-slate-800'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          {onVolver && (
            <button
              onClick={onVolver}
              type="button"
              className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap ${
                modoFondoBlanco
                  ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700 hover:text-white'
              }`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Volver</span>
            </button>
          )}

          <div className="min-w-0 flex-1">
            <h1
              className={`text-xl font-semibold tracking-tight truncate ${
                modoFondoBlanco ? 'text-slate-900' : 'text-white'
              }`}
            >
              {esAbogado ? 'Presupuestos y Honorarios Jurídicos' : 'Presupuestos y Facturación Notarial'}
            </h1>
            <p className={`text-xs mt-0.5 truncate ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'}`}>
              {esAbogado
                ? 'Tasas judiciales CSJ, diligenciamientos y honorarios profesionales.'
                : 'Tasas RUN, aranceles registrales y honorarios de escribanía.'}
            </p>
          </div>
        </div>

        {/* Botones de Acción Global con jerarquía limpia */}
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {/* Acciones secundarias */}
          <button
            type="button"
            onClick={() => {
              setModalHistorialAbierto(true);
              fetchPresupuestosGuardados();
            }}
            className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              modoFondoBlanco
                ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
            title={presupuestoIdActivo ? 'Ver presupuestos guardados (editando uno existente)' : 'Ver presupuestos guardados'}
          >
            <FolderOpen className="w-3.5 h-3.5 text-slate-500" />
            <span>Guardados ({presupuestosGuardados.length})</span>
          </button>

          {!esAbogado && (
            <button
              type="button"
              onClick={handleNuevoPresupuesto}
              className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                modoFondoBlanco
                  ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
              }`}
              title="Iniciar un nuevo presupuesto correlativo limpio"
            >
              <Plus className="w-3.5 h-3.5 text-slate-500" />
              <span>Nuevo</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleRestaurarDefecto}
            className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              modoFondoBlanco
                ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
            title="Restablecer valores"
          >
            <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
            <span className="hidden sm:inline">Restablecer</span>
          </button>

          {/* Divisor vertical fino */}
          <div
            className={`hidden sm:block h-5 w-px mx-0.5 ${modoFondoBlanco ? 'bg-slate-200' : 'bg-slate-700'}`}
            aria-hidden="true"
          />

          {/* Acciones de salida (outline sobrio) */}
          <button
            type="button"
            onClick={() => void handleGuardarEnDocumentos()}
            disabled={guardandoEnDocumentos}
            className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 ${
              guardadoEnDocumentosExito
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : modoFondoBlanco
                  ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
            title="Guardar copia formateada en Documentos de O.L.G.A."
          >
            {guardandoEnDocumentos ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-500" />
            ) : guardadoEnDocumentosExito ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <FilePlus2 className="w-3.5 h-3.5 text-slate-500" />
            )}
            <span>{guardandoEnDocumentos ? 'Guardando...' : guardadoEnDocumentosExito ? 'En Docs' : 'Guardar en Docs'}</span>
          </button>

          <button
            type="button"
            onClick={handleDescargarPdfPresupuesto}
            disabled={descargandoPdf}
            className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 ${
              modoFondoBlanco
                ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
            title="Descargar archivo PDF directamente"
          >
            {descargandoPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-500" />
            ) : (
              <Download className="w-3.5 h-3.5 text-slate-500" />
            )}
            <span>PDF</span>
          </button>

          <button
            type="button"
            onClick={handleImprimir}
            className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              modoFondoBlanco
                ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            <span>Imprimir</span>
          </button>

          {/* Única acción principal sólida */}
          <button
            type="button"
            onClick={handleGuardarPresupuesto}
            disabled={guardandoFirestore}
            className={`h-9 px-3.5 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 ${
              guardadoExito
                ? 'bg-emerald-700 text-white border-emerald-700 hover:bg-emerald-800'
                : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
            }`}
            title="Guardar en base de datos Firestore y respaldo local"
          >
            {guardandoFirestore ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
            ) : guardadoExito ? (
              <Check className="w-3.5 h-3.5 text-white" />
            ) : (
              <Save className="w-3.5 h-3.5 text-white" />
            )}
            <span>{guardandoFirestore ? 'Guardando...' : guardadoExito ? 'Presupuesto Guardado' : 'Guardar Presupuesto'}</span>
          </button>

          {isWhatsAppEnabled && (
            <button
              type="button"
              onClick={() => setModalWhatsAppAbierto(true)}
              className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                modoFondoBlanco
                  ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
              <span>WhatsApp</span>
            </button>
          )}

          {onEnviarACobranzas && (
            <>
              <div
                className={`hidden sm:block h-5 w-px mx-0.5 ${modoFondoBlanco ? 'bg-slate-200' : 'bg-slate-700'}`}
                aria-hidden="true"
              />
              <button
                type="button"
                onClick={() => handleFacturarHonorariosActual()}
                className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                  sifenEnPruebasCliente
                    ? 'border-amber-500/70 bg-amber-600/90 hover:bg-amber-600 text-white'
                    : 'border-emerald-600 bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
                title={
                  sifenEstadoActual === 'no_activado'
                    ? 'Activá Facturación Electrónica SIFEN para emitir comprobantes desde este presupuesto'
                    : sifenEnPruebasCliente
                      ? 'Tu Facturación Electrónica está en fase de pruebas y aprobación ante la DNIT'
                      : 'Abrir Factura Electrónica (SIFEN) con el cliente y los honorarios/servicios gravados de este presupuesto'
                }
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Facturar Honorarios (SIFEN)</span>
                {sifenEstadoActual === 'no_activado' && (
                  <span className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-bold uppercase tracking-wide">
                    Activar
                  </span>
                )}
                {sifenEnPruebasCliente && (
                  <span className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-bold uppercase tracking-wide">
                    En pruebas
                  </span>
                )}
              </button>

              {liquidacion.subtotalTasasReembolso > 0 && (
                <button
                  type="button"
                  onClick={() => handleReciboTasasActual()}
                  className={`h-9 px-3 rounded-lg text-xs font-semibold transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                    modoFondoBlanco
                      ? 'bg-slate-50 border-slate-300 text-slate-800 hover:bg-slate-100'
                      : 'bg-slate-800 border-slate-600 text-slate-100 hover:bg-slate-700'
                  }`}
                  title="Abrir Recibo de Dinero precargado con el total de tasas y reembolsos oficiales (no requiere factura)"
                >
                  <Receipt className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>Recibo de Tasas / Reembolsos</span>
                </button>
              )}
            </>
          )}
        </div>
      </header>

      {/* Alertas visibles de guardado / error en Firestore */}
      {saveError && (
        <div
          className={`px-4 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-xs font-medium print:hidden ${
            modoFondoBlanco
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-red-500/15 border-red-500/30 text-red-200'
          }`}
          role="alert"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{saveError}</span>
          </div>
          <button
            type="button"
            onClick={() => setSaveError(null)}
            className="text-red-500 hover:text-red-700 p-1 rounded-lg cursor-pointer"
            aria-label="Cerrar error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {saveToastMessage && (
        <div
          className={`px-4 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-xs font-medium print:hidden ${
            modoFondoBlanco
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200'
          }`}
          role="status"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{saveToastMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setSaveToastMessage(null)}
            className="text-emerald-600 hover:text-emerald-800 p-1 rounded-lg cursor-pointer"
            aria-label="Cerrar notificación"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Barra Unificada de Pestañas y Resumen en Vivo (oculta al imprimir) */}
      <div
        className={`sticky top-2 z-20 rounded-xl border px-4 py-2 flex flex-wrap items-center justify-between gap-3 transition-colors print:hidden ${
          modoFondoBlanco
            ? 'bg-white/95 backdrop-blur-sm border-slate-200'
            : 'bg-slate-900/95 backdrop-blur-sm border-slate-800'
        }`}
      >
        <div className="flex items-center gap-1 flex-wrap">
          {((!esAbogado
            ? (['todo', 'tasas', 'gastos', 'honorarios', 'resumen'] as const)
            : (['todo', 'tasas', 'honorarios', 'resumen'] as const))).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setPestañaActiva(tab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                pestañaActiva === tab
                  ? 'bg-slate-900 text-white'
                  : modoFondoBlanco
                    ? 'text-slate-500 hover:text-slate-800 hover:bg-slate-100/80'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              {tab === 'todo' && 'Vista Completa'}
              {tab === 'tasas' && `1. Tasas Judiciales (${tasasActivasCount})`}
              {tab === 'gastos' && `2. Gastos Administrativos (${gastosActivosCount})`}
              {tab === 'honorarios' &&
                (esAbogado
                  ? `2. Servicios y Honorarios (${honorariosActivosCount})`
                  : `3. Honorarios (${honorariosActivosCount})`)}
              {tab === 'resumen' && (esAbogado ? '3. Liquidación Final' : '4. Liquidación Final')}
            </button>
          ))}
        </div>

        {/* Totales en vivo en tipografía tabular */}
        <div className="flex items-center gap-3.5 text-xs tabular-nums flex-wrap">
          <div className={`hidden sm:block ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'}`}>
            Tasas:{' '}
            <strong className={`font-semibold ${modoFondoBlanco ? 'text-slate-800' : 'text-slate-200'}`}>
              Gs. {liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}
            </strong>
          </div>
          {!esAbogado && (
            <div className={`hidden md:block ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'}`}>
              Gastos Admin.:{' '}
              <strong className={`font-semibold ${modoFondoBlanco ? 'text-slate-800' : 'text-slate-200'}`}>
                Gs. {liquidacion.subtotalGastosAdministrativos.toLocaleString('es-PY')}
              </strong>
            </div>
          )}
          <div className={`hidden sm:block ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'}`}>
            Honorarios:{' '}
            <strong className={`font-semibold ${modoFondoBlanco ? 'text-slate-800' : 'text-slate-200'}`}>
              Gs. {(esAbogado ? liquidacion.totalVentaServicios : liquidacion.honorariosNetos).toLocaleString('es-PY')}
            </strong>
          </div>
          <div
            className={`font-semibold px-3 py-1 rounded-md tabular-nums ${
              modoFondoBlanco ? 'bg-slate-100 text-slate-900' : 'bg-slate-800 text-white'
            }`}
          >
            Total: Gs. {liquidacion.totalGeneralOperacion.toLocaleString('es-PY')}
          </div>
        </div>
      </div>

      {/* Contenido Modular con Scroll Único Fluido */}
      <div className="space-y-5 print:p-0 print:m-0 print:space-y-4">
        {/* Banner de Membrete Notarial Compacto (Configuración Multi-usuario) */}
        <div
          className={`border rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 transition-colors print:border print:border-slate-800 print:shadow-none print:p-4 print:bg-white print:text-black ${
            modoFondoBlanco
              ? 'bg-white border-slate-200 text-slate-900'
              : 'bg-slate-900 border-slate-800 text-slate-100'
          }`}
        >
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 print:hidden ${
                modoFondoBlanco
                  ? 'bg-slate-50 border-slate-200 text-slate-500'
                  : 'bg-slate-800 border-slate-700 text-slate-400'
              }`}
            >
              <Building className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-x-2.5 gap-y-0.5 flex-wrap">
                {membrete.nombreNotario || membrete.nombreEscribania ? (
                  <h3 className={`text-sm font-semibold tracking-tight ${modoFondoBlanco ? 'text-slate-900' : 'text-white'}`}>
                    {membrete.nombreNotario || membrete.nombreEscribania}
                  </h3>
                ) : (
                  <h3 className={`text-xs font-medium italic ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'}`}>
                    Membrete sin configurar — Complete sus datos desde "Editar Membrete"
                  </h3>
                )}
                {membrete.registroNotarial && (
                  <span className={`text-xs font-medium tabular-nums ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-300'} print:text-black`}>
                    · {membrete.registroNotarial}
                  </span>
                )}
                {membrete.ruc && (
                  <span className={`text-xs tabular-nums ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'}`}>
                    · RUC: <strong className={`font-medium ${modoFondoBlanco ? 'text-slate-800' : 'text-slate-200'}`}>{membrete.ruc}</strong>
                  </span>
                )}
                {membrete.nombreEscribania && membrete.nombreEscribania !== membrete.nombreNotario && (
                  <span className={`text-xs ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'}`}>
                    · {membrete.nombreEscribania}
                  </span>
                )}
              </div>

              {(membrete.direccion || membrete.telefono || membrete.email || membrete.timbradoNumero) && (
                <div className={`flex items-center gap-x-3 gap-y-1 text-[11px] mt-1 flex-wrap ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'}`}>
                  {membrete.direccion && (
                    <span className="flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                      <span>{membrete.direccion}</span>
                    </span>
                  )}
                  {membrete.telefono && (
                    <span className="flex items-center gap-1 tabular-nums">
                      <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                      <span>{membrete.telefono}</span>
                    </span>
                  )}
                  {membrete.email && (
                    <span className="flex items-center gap-1">
                      <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                      <span>{membrete.email}</span>
                    </span>
                  )}
                  {membrete.timbradoNumero && (
                    <span className="tabular-nums print:text-black">
                      Timbrado Nº {membrete.timbradoNumero}
                      {(membrete.timbradoVigenciaInicio || membrete.timbradoVigenciaFin) &&
                        ` (${membrete.timbradoVigenciaInicio} al ${membrete.timbradoVigenciaFin})`}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 self-start lg:self-center shrink-0 print:hidden">
            <button
              type="button"
              onClick={() => {
                const actualizado = resolverMembreteDesdeFuentes(cargarMembreteUsuario(userId));
                setMembrete(actualizado);
                setMembreteDraft(actualizado);
                setModalMembreteAbierto(true);
              }}
              className={`h-8 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                modoFondoBlanco
                  ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700 hover:text-white'
              }`}
              title="Ajustar o completar datos del membrete para esta sesión"
            >
              <Edit3 className="w-3.5 h-3.5 text-slate-400" />
              <span>Editar Membrete</span>
            </button>
            {onIrAConfiguracion && (
              <button
                type="button"
                onClick={onIrAConfiguracion}
                className={`h-8 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  modoFondoBlanco
                    ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700 hover:text-white'
                }`}
                title="Ir a Configuración Global de Escribanía"
              >
                <Settings className="w-3.5 h-3.5 text-slate-400" />
                <span className="hidden sm:inline">Ajustes</span>
              </button>
            )}
          </div>
        </div>

        {/* ================================================================= */}
        {/* BARRA IA POR VOZ O TEXTO (EXCLUSIVO PERFIL ABOGADO)               */}
        {/* ================================================================= */}
        {esAbogado && (
          <div className={`rounded-2xl p-4 md:p-5 border shadow-lg space-y-3 print:hidden ${
            modoFondoBlanco
              ? 'bg-gradient-to-r from-indigo-50 via-white to-amber-50/60 border-indigo-200 text-slate-900'
              : 'bg-gradient-to-r from-indigo-950/60 via-slate-900 to-slate-900 border-indigo-500/30 text-slate-100'
          }`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-500 shrink-0" />
                <span className="text-xs md:text-sm font-bold tracking-tight">
                  ✨ Completar Presupuesto por Voz o Texto (IA)
                </span>
              </div>
              <span className={`text-[11px] font-medium ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'}`}>
                Dicta o escribe cliente, juicio, tasas judiciales y honorarios en Guaraníes
              </span>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <input
                type="text"
                value={aiPresupuestoTexto}
                disabled={cargandoAiPresupuesto}
                onChange={(e) => setAiPresupuestoTexto(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCompletarPresupuestoConIA();
                  }
                }}
                placeholder="Ej: Para Carlos Gómez CI 3.456.789, juicio de cobro de guaraníes, tasa judicial 350 mil y honorarios 2 millones..."
                className={`flex-1 rounded-xl px-3.5 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40 border ${
                  modoFondoBlanco
                    ? 'bg-white border-indigo-200 text-slate-900 placeholder:text-slate-400'
                    : 'bg-slate-950/80 border-indigo-500/30 text-white placeholder:text-slate-500'
                }`}
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleToggleVozPresupuesto}
                  disabled={cargandoAiPresupuesto}
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all cursor-pointer ${
                    escuchandoVozPresupuesto
                      ? 'bg-red-600 text-white border-red-600 animate-pulse shadow-md'
                      : modoFondoBlanco
                        ? 'bg-white hover:bg-indigo-50 text-indigo-700 border-indigo-200'
                        : 'bg-slate-800 hover:bg-slate-700 text-indigo-300 border-indigo-500/30'
                  }`}
                  title="Dictar presupuesto por micrófono (es-PY)"
                >
                  {escuchandoVozPresupuesto ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  <span>{escuchandoVozPresupuesto ? 'Escuchando...' : 'Dictar'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCompletarPresupuestoConIA()}
                  disabled={cargandoAiPresupuesto || !aiPresupuestoTexto.trim()}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1.5 shadow-md transition-all disabled:opacity-50 cursor-pointer"
                >
                  {cargandoAiPresupuesto ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  <span>{cargandoAiPresupuesto ? 'Procesando...' : 'Completar con IA'}</span>
                </button>
              </div>
            </div>

            {aiPresupuestoError && (
              <div className="text-xs font-semibold text-red-500 flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{aiPresupuestoError}</span>
              </div>
            )}
          </div>
        )}

        {/* SECCIÓN 1: ENCABEZADO Y DATOS FISCALES / DEL CLIENTE (PARTE 2) */}
        <section
          className={`rounded-xl p-5 space-y-4 border shadow-xs transition-colors print:rounded-none print:border print:border-slate-300 print:shadow-none print:p-4 print:bg-white print:text-black ${
            modoFondoBlanco
              ? 'bg-white border-slate-200 text-slate-900'
              : 'bg-slate-900 border-slate-800 text-slate-100'
          }`}
        >
          <div
            className={`flex items-center justify-between border-b pb-3 flex-wrap gap-3 ${
              modoFondoBlanco ? 'border-slate-200' : 'border-slate-800'
            } print:border-slate-300`}
          >
            <div className="flex items-center gap-3 flex-wrap">
              <div
                className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 print:hidden ${
                  modoFondoBlanco
                    ? 'bg-slate-50 border-slate-200 text-slate-500'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                <User className="w-4 h-4" />
              </div>
              <div>
                <h2 className={`text-sm font-semibold tracking-tight ${modoFondoBlanco ? 'text-slate-900' : 'text-white'} print:text-black`}>
                  Datos del Comprobante y del Cliente
                </h2>
                <p className={`text-xs ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'} print:hidden`}>
                  Búsqueda en Fichero Notarial, consulta al padrón DNIT y vinculación al comprobante.
                </p>
              </div>

              {/* Indicadores discretos de procedencia y autoguardado */}
              <div className="flex items-center gap-2 text-[11px] font-medium print:hidden">
                {origenCliente === 'FICHERO' && (
                  <span className="text-slate-600 flex items-center gap-1">
                    <Users className="w-3.5 h-3.5 text-slate-500" />
                    <span>Fichero Notarial</span>
                  </span>
                )}
                {origenCliente === 'DNIT' && (
                  <span className="text-emerald-700 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>DNIT Verificado</span>
                  </span>
                )}
                {clienteAutoguardado && (
                  <span className="text-emerald-700 flex items-center gap-1">
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Vinculado al Fichero</span>
                  </span>
                )}
              </div>
            </div>

            {/* Selector de Tipo de Comprobante (Segmented Control sobrio) */}
            <div
              className={`inline-flex items-center gap-0.5 p-0.5 rounded-lg border ${
                modoFondoBlanco ? 'bg-slate-100 border-slate-200/80' : 'bg-slate-800 border-slate-700'
              } print:border-none print:bg-transparent`}
            >
              <span className="hidden print:inline-block font-bold text-sm uppercase text-black font-mono">
                {encabezado.tipoComprobante}: {encabezado.numeroComprobante}
              </span>
              {(['Presupuesto', 'Factura'] as TipoComprobante[]).map((tipo) => (
                <button
                  key={tipo}
                  type="button"
                  onClick={() => handleActualizarEncabezado('tipoComprobante', tipo)}
                  className={`px-3 py-1 text-xs rounded-md transition-all cursor-pointer print:hidden whitespace-nowrap ${
                    encabezado.tipoComprobante === tipo
                      ? modoFondoBlanco
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'bg-slate-950 text-white shadow-xs font-semibold'
                      : modoFondoBlanco
                        ? 'text-slate-500 hover:text-slate-900 font-medium'
                        : 'text-slate-400 hover:text-white font-medium'
                  }`}
                >
                  {tipo}
                </button>
              ))}
            </div>
          </div>

          {/* Banner de retroalimentación DNIT o Fichero */}
          {feedbackDnit && (
            <div
              className={`px-3.5 py-2.5 rounded-lg border flex items-center justify-between gap-3 text-xs print:hidden ${
                feedbackDnit.tipo === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : feedbackDnit.tipo === 'warning'
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <div className="flex items-center gap-2">
                {feedbackDnit.tipo === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
                )}
                <span className="font-medium">{feedbackDnit.mensaje}</span>
              </div>
              <button
                type="button"
                onClick={() => setFeedbackDnit(null)}
                className="p-1 hover:bg-black/5 rounded-md text-slate-500 hover:text-slate-700 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Grilla de campos del comprobante */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 print:grid-cols-4 print:gap-2">
            {/* Nº Comprobante */}
            <div>
              <label className={`block text-xs font-medium mb-1.5 ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-400'} print:text-slate-700 print:text-[10px]`}>
                Nº Comprobante
              </label>
              <input
                type="text"
                value={encabezado.numeroComprobante}
                onChange={(e) => handleActualizarEncabezado('numeroComprobante', e.target.value)}
                className={`w-full h-9 rounded-lg px-3 text-sm font-medium tabular-nums focus:outline-none transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none print:text-xs ${
                  modoFondoBlanco
                    ? 'bg-white border border-slate-200 text-slate-900 focus:border-slate-400'
                    : 'bg-slate-950 border border-slate-700 text-white focus:border-slate-500'
                }`}
              />
            </div>

            {/* Timbrado SET / DNIT */}
            <div>
              <label className={`block text-xs font-medium mb-1.5 ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-400'} print:text-slate-700 print:text-[10px]`}>
                Timbrado SET / DNIT
              </label>
              <input
                type="text"
                value={encabezado.timbrado}
                onChange={(e) => handleActualizarEncabezado('timbrado', e.target.value)}
                className={`w-full h-9 rounded-lg px-3 text-sm font-medium tabular-nums focus:outline-none transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none print:text-xs ${
                  modoFondoBlanco
                    ? 'bg-white border border-slate-200 text-slate-900 focus:border-slate-400'
                    : 'bg-slate-950 border border-slate-700 text-white focus:border-slate-500'
                }`}
              />
            </div>

            {/* Fecha de Emisión */}
            <div>
              <label className={`block text-xs font-medium mb-1.5 ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-400'} print:text-slate-700 print:text-[10px]`}>
                Fecha Emisión
              </label>
              <input
                type="date"
                value={encabezado.fechaEmision}
                onChange={(e) => handleActualizarEncabezado('fechaEmision', e.target.value)}
                className={`w-full h-9 rounded-lg px-3 text-sm font-normal focus:outline-none cursor-pointer transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none print:text-xs ${
                  modoFondoBlanco
                    ? 'bg-white border border-slate-200 text-slate-900 focus:border-slate-400'
                    : 'bg-slate-950 border border-slate-700 text-white focus:border-slate-500'
                }`}
              />
            </div>

            {/* Condición de Venta */}
            <div>
              <label className={`block text-xs font-medium mb-1.5 ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-400'} print:text-slate-700 print:text-[10px]`}>
                Condición de Venta
              </label>
              <select
                value={encabezado.condicionVenta}
                onChange={(e) => handleActualizarEncabezado('condicionVenta', e.target.value as CondicionVenta)}
                className={`w-full h-9 rounded-lg px-3 text-sm font-medium focus:outline-none cursor-pointer transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none print:appearance-none print:text-xs ${
                  modoFondoBlanco
                    ? 'bg-white border border-slate-200 text-slate-900 focus:border-slate-400'
                    : 'bg-slate-950 border border-slate-700 text-white focus:border-slate-500'
                }`}
              >
                <option value="Contado">Contado</option>
                <option value="Crédito">Crédito</option>
              </select>
            </div>

            {/* Nombre / Razón Social del Cliente (con Autocompletado del Fichero) */}
            <div className="lg:col-span-2 relative print:col-span-2" ref={refBuscadorCliente}>
              <div className="flex items-center justify-between mb-1.5">
                <label className={`text-xs font-medium flex items-center gap-1.5 ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-400'} print:text-slate-700 print:text-[10px]`}>
                  <span>Nombre / Razón Social del Cliente *</span>
                </label>
                <span className={`text-[11px] tabular-nums ${modoFondoBlanco ? 'text-slate-400' : 'text-slate-500'} print:hidden`}>
                  {ficheroPersonas.length} en Fichero
                </span>
              </div>

              <div className="relative">
                <input
                  type="text"
                  value={encabezado.clienteNombre}
                  onFocus={() => setMostrarSugerenciasFichero(true)}
                  onChange={(e) => {
                    handleActualizarEncabezado('clienteNombre', e.target.value);
                    setMostrarSugerenciasFichero(true);
                  }}
                  placeholder="Escriba o busque en el Fichero (Ej: JUAN CARLOS PÉREZ GÓMEZ)"
                  className={`w-full h-9 rounded-lg pl-3 pr-9 text-sm font-medium focus:outline-none transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none print:text-xs ${
                    modoFondoBlanco
                      ? 'bg-white border border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-slate-400'
                      : 'bg-slate-950 border border-slate-700 text-white placeholder:text-slate-500 focus:border-slate-500'
                  }`}
                />

                <button
                  type="button"
                  onClick={() => setMostrarSugerenciasFichero((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer print:hidden"
                  title="Ver clientes del Fichero Notarial"
                >
                  <Users className="w-4 h-4" />
                </button>
              </div>

              {/* Menú desplegable de sugerencias del Fichero Notarial */}
              {mostrarSugerenciasFichero && personasSugeridas.length > 0 && (
                <div
                  className={`absolute left-0 right-0 top-full mt-1.5 rounded-xl border shadow-lg z-30 max-h-60 overflow-y-auto divide-y transition-all print:hidden ${
                    modoFondoBlanco
                      ? 'bg-white border-slate-200 divide-slate-100 text-slate-900'
                      : 'bg-slate-900 border-slate-700 divide-slate-800 text-slate-100'
                  }`}
                >
                  <div className={`px-3 py-1.5 text-[11px] font-medium ${modoFondoBlanco ? 'bg-slate-50 text-slate-500' : 'bg-slate-950 text-slate-400'}`}>
                    Clientes en Fichero Notarial (clic para seleccionar)
                  </div>
                  {personasSugeridas.map((persona) => {
                    const nombreMostrar =
                      persona.tipo_persona === 'física' && persona.apellido
                        ? `${persona.nombre} ${persona.apellido}`.trim()
                        : persona.nombre;
                    return (
                      <button
                        key={persona.id}
                        type="button"
                        onClick={() => handleSeleccionarPersonaFichero(persona)}
                        className={`w-full text-left px-3.5 py-2 transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                          modoFondoBlanco
                            ? 'hover:bg-slate-50 text-slate-800'
                            : 'hover:bg-slate-800 text-slate-200'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-xs truncate">{nombreMostrar}</div>
                          <div className={`text-[11px] truncate ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'}`}>
                            {persona.domicilio || 'Sin dirección registrada'}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono font-medium text-[11px] text-slate-700 dark:text-slate-300 tabular-nums">
                            {persona.nro_documento}
                          </div>
                          <span className="text-[10px] text-slate-400">
                            {persona.origen || 'Manual'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* RUC o C.I. del Cliente con Integración DNIT */}
            <div>
              <label className={`block text-xs font-medium mb-1.5 ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-400'} print:text-slate-700 print:text-[10px]`}>
                RUC o C.I. del Cliente *
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={encabezado.clienteRucCI}
                  onChange={(e) => {
                    handleActualizarEncabezado('clienteRucCI', e.target.value);
                    setOrigenCliente('MANUAL');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleConsultarDNIT();
                    }
                  }}
                  placeholder="Ej: 1234567-8"
                  className={`w-full h-9 rounded-lg px-3 text-sm font-medium tabular-nums focus:outline-none transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none print:text-xs ${
                    modoFondoBlanco
                      ? 'bg-white border border-slate-200 text-slate-900 focus:border-slate-400'
                      : 'bg-slate-950 border border-slate-700 text-white focus:border-slate-500'
                  }`}
                />

                <button
                  type="button"
                  onClick={handleConsultarDNIT}
                  disabled={cargandoDnit}
                  className="h-9 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-medium text-xs flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer disabled:opacity-50 print:hidden"
                  title="Consultar padrón SET / DNIT para autocompletar nombre y dirección"
                >
                  {cargandoDnit ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">{cargandoDnit ? '...' : 'DNIT'}</span>
                </button>
              </div>
            </div>

            {/* Teléfono / Móvil */}
            <div>
              <label className={`block text-xs font-medium mb-1.5 ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-400'} print:text-slate-700 print:text-[10px]`}>
                Teléfono / Móvil
              </label>
              <input
                type="text"
                value={encabezado.clienteTelefono}
                onChange={(e) => handleActualizarEncabezado('clienteTelefono', e.target.value)}
                placeholder="Ej: +595 981 123456"
                className={`w-full h-9 rounded-lg px-3 text-sm focus:outline-none transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none print:text-xs ${
                  modoFondoBlanco
                    ? 'bg-white border border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-slate-400'
                    : 'bg-slate-950 border border-slate-700 text-white placeholder:text-slate-500 focus:border-slate-500'
                }`}
              />
            </div>

            {/* Dirección del Cliente */}
            <div className="lg:col-span-2 print:col-span-2">
              <label className={`block text-xs font-medium mb-1.5 ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-400'} print:text-slate-700 print:text-[10px]`}>
                Dirección / Domicilio del Cliente
              </label>
              <input
                type="text"
                value={encabezado.clienteDireccion}
                onChange={(e) => handleActualizarEncabezado('clienteDireccion', e.target.value)}
                placeholder="Ej: Avda. Mcal. López c/ San Martín, Asunción"
                className={`w-full h-9 rounded-lg px-3 text-sm focus:outline-none transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none print:text-xs ${
                  modoFondoBlanco
                    ? 'bg-white border border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-slate-400'
                    : 'bg-slate-950 border border-slate-700 text-white placeholder:text-slate-500 focus:border-slate-500'
                }`}
              />
            </div>

            {/* Correo Electrónico del Cliente */}
            <div>
              <label className={`block text-xs font-medium mb-1.5 ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-400'} print:text-slate-700 print:text-[10px]`}>
                Correo Electrónico (Opcional)
              </label>
              <input
                type="email"
                value={encabezado.clienteEmail || ''}
                onChange={(e) => handleActualizarEncabezado('clienteEmail', e.target.value)}
                placeholder="cliente@ejemplo.com.py"
                className={`w-full h-9 rounded-lg px-3 text-sm focus:outline-none transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none print:text-xs ${
                  modoFondoBlanco
                    ? 'bg-white border border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-slate-400'
                    : 'bg-slate-950 border border-slate-700 text-white placeholder:text-slate-500 focus:border-slate-500'
                }`}
              />
            </div>

            {/* Concepto General del Acto Notarial */}
            <div className="lg:col-span-1 print:col-span-1">
              <label className={`block text-xs font-medium mb-1.5 ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-400'} print:text-slate-700 print:text-[10px]`}>
                Concepto General del Acto
              </label>
              <input
                type="text"
                value={encabezado.conceptoGeneral}
                onChange={(e) => handleActualizarEncabezado('conceptoGeneral', e.target.value)}
                placeholder="Ej: Escritura de Compraventa e Hipoteca"
                className={`w-full h-9 rounded-lg px-3 text-sm focus:outline-none transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none print:text-xs ${
                  modoFondoBlanco
                    ? 'bg-white border border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-slate-400'
                    : 'bg-slate-950 border border-slate-700 text-white placeholder:text-slate-500 focus:border-slate-500'
                }`}
              />
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* ================================================================= */}
        {/* SECCIÓN 2: REEMBOLSO DE IMPUESTOS Y TASAS                         */}
        {/* ================================================================= */}
        {/* ================================================================= */}
        {/* GRUPO 1: TASAS JUDICIALES (`tasas_judiciales`)                    */}
        {/* ================================================================= */}
        <section
          className={`rounded-xl p-5 space-y-4 border shadow-xs transition-colors print:rounded-none print:border print:border-slate-300 print:shadow-none print:p-4 print:bg-white print:text-black ${
            pestañaActiva !== 'todo' && pestañaActiva !== 'tasas' ? 'hidden print:block' : 'block'
          } ${
            modoFondoBlanco
              ? 'bg-white border-slate-200 text-slate-900'
              : 'bg-slate-900 border-slate-800 text-slate-100'
          }`}
        >
          <div
            className={`flex items-center justify-between border-b pb-3 flex-wrap gap-2 ${
              modoFondoBlanco ? 'border-slate-200' : 'border-slate-800'
            } print:border-slate-300`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 print:hidden ${
                  modoFondoBlanco
                    ? 'bg-slate-50 border-slate-200 text-slate-500'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                <CreditCard className="w-4 h-4" />
              </div>
              <div>
                <h2 className={`text-sm font-semibold tracking-tight ${modoFondoBlanco ? 'text-slate-900' : 'text-white'} print:text-black`}>
                  {esAbogado ? '1. Reembolso de Impuestos y Tasas Oficiales' : '1. Tasas Judiciales'}
                </h2>
                <p className={`text-xs ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'} print:hidden`}>
                  {esAbogado
                    ? 'Aranceles no computables / exentos pagados ante la CSJ, Registros Públicos y Municipios.'
                    : 'Tasas judiciales y aranceles oficiales exentos de IVA ante el RUN (Ley 7424/2025), CSJ y Municipios.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleAgregarTasa}
              className={`h-8 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer print:hidden whitespace-nowrap ${
                modoFondoBlanco
                  ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Plus className="w-3.5 h-3.5 text-slate-500" />
              <span>{esAbogado ? 'Agregar Tasa' : 'Agregar Tasa Judicial'}</span>
            </button>
          </div>

          <div className="overflow-x-auto print:overflow-visible">
            <table className="w-full text-xs text-left print:border-collapse print:text-black">
              <thead>
                <tr
                  className={`border-y text-[11px] font-medium print:border-slate-300 print:text-slate-800 ${
                    modoFondoBlanco
                      ? 'border-slate-200 text-slate-500 bg-slate-50/80'
                      : 'border-slate-800 text-slate-400 bg-slate-950/50'
                  }`}
                >
                  <th className="py-2.5 px-3 w-12 text-center print:hidden">Activo</th>
                  <th className="py-2.5 px-3">Descripción de la Tasa / Arancel</th>
                  <th className="py-2.5 px-3 w-44">Categoría</th>
                  <th className="py-2.5 px-3 w-40">Nº Comprobante</th>
                  <th className="py-2.5 px-3 w-40 text-right">Monto (Gs.)</th>
                  <th className="py-2.5 px-3 w-24 text-center print:hidden">Acciones</th>
                </tr>
              </thead>
              <tbody className={`divide-y print:divide-slate-200 ${modoFondoBlanco ? 'divide-slate-100' : 'divide-slate-800/60'}`}>
                {tasasJudicialesRender.map((tasa, idx) => (
                  <tr
                    key={tasa.id}
                    className={`transition-colors print:border-b print:border-slate-200 ${
                      !tasa.activo ? 'print:hidden' : ''
                    } ${
                      tasa.activo
                        ? modoFondoBlanco
                          ? 'bg-white hover:bg-slate-50/70'
                          : 'bg-slate-900/40 hover:bg-slate-900/80'
                        : modoFondoBlanco
                          ? 'opacity-60 hover:opacity-95 focus-within:opacity-100 bg-slate-50/50'
                          : 'opacity-60 hover:opacity-95 focus-within:opacity-100 bg-slate-950/40'
                    }`}
                  >
                    <td className="py-2 px-3 text-center print:hidden">
                      <input
                        type="checkbox"
                        checked={tasa.activo}
                        onChange={() => handleToggleTasa(tasa.id)}
                        className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        value={tasa.descripcion}
                        onChange={(e) => handleEditarTasa(tasa.id, 'descripcion', e.target.value)}
                        disabled={!tasa.activo}
                        className={`w-full h-8 bg-transparent border-b border-transparent focus:outline-none font-medium px-1 print:border-none print:p-0 print:text-black ${
                          modoFondoBlanco ? 'text-slate-900 focus:border-slate-400' : 'text-white focus:border-slate-500'
                        }`}
                      />
                    </td>
                    <td className="py-2 px-3">
                      <select
                        value={tasa.categoria}
                        onChange={(e) => handleEditarTasa(tasa.id, 'categoria', e.target.value as CategoriaTasaReembolso)}
                        disabled={!tasa.activo}
                        className={`w-full h-8 rounded-lg px-2 text-xs focus:outline-none print:border-none print:p-0 print:bg-transparent print:text-black print:appearance-none ${
                          modoFondoBlanco
                            ? 'bg-white border border-slate-200 text-slate-700 focus:border-slate-400'
                            : 'bg-slate-950 border border-slate-700 text-slate-300 focus:border-slate-500'
                        }`}
                      >
                        <option value="judicial">Judicial (CSJ / RUN)</option>
                        <option value="hipoteca">Hipoteca / Garantía (RUN)</option>
                        <option value="municipal">Municipal</option>
                        <option value="especial">RUN / Especial / Apostilla</option>
                        <option value="automotor">Automotores (RUN)</option>
                        <option value="otro">Otro Arancel</option>
                      </select>
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        value={tasa.numeroComprobantePago || ''}
                        onChange={(e) => handleEditarTasa(tasa.id, 'numeroComprobantePago', e.target.value)}
                        disabled={!tasa.activo}
                        placeholder="Nº Liquidación"
                        className={`w-full h-8 rounded-lg px-2.5 text-xs tabular-nums focus:outline-none print:border-none print:p-0 print:bg-transparent print:text-black ${
                          modoFondoBlanco
                            ? 'bg-white border border-slate-200 text-slate-700 placeholder:text-slate-400 focus:border-slate-400'
                            : 'bg-slate-950 border border-slate-700 text-slate-300 focus:border-slate-500'
                        }`}
                      />
                    </td>
                    <td className="py-2 px-3 text-right">
                      <input
                        type="number"
                        min="0"
                        value={tasa.monto === 0 ? '' : tasa.monto}
                        placeholder="0"
                        onChange={(e) => handleEditarTasa(tasa.id, 'monto', Number(e.target.value) || 0)}
                        className={`w-full h-8 rounded-lg px-2.5 text-right font-semibold text-xs tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:outline-none transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none ${
                          tasa.activo
                            ? modoFondoBlanco
                              ? 'bg-white border border-slate-300 text-slate-950 placeholder:text-slate-400 shadow-2xs hover:border-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10'
                              : 'bg-slate-950 border border-slate-500 text-white placeholder:text-slate-500 hover:border-slate-400 focus:border-white focus:ring-2 focus:ring-white/15'
                            : modoFondoBlanco
                              ? 'bg-white/90 border border-slate-300/80 text-slate-700 placeholder:text-slate-400 hover:border-slate-400 focus:bg-white focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10'
                              : 'bg-slate-950/80 border border-slate-700 text-slate-300 placeholder:text-slate-500 hover:border-slate-500 focus:bg-slate-950 focus:border-white focus:ring-2 focus:ring-white/15'
                        }`}
                      />
                    </td>
                    <td className="py-2 px-3 text-center print:hidden">
                      <div className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => handleReordenarTasa(tasa.id, 'up')}
                          disabled={idx === 0}
                          className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded transition-colors cursor-pointer disabled:cursor-default"
                          title="Subir fila en Tasas Judiciales"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReordenarTasa(tasa.id, 'down')}
                          disabled={idx === tasasJudicialesRender.length - 1}
                          className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded transition-colors cursor-pointer disabled:cursor-default"
                          title="Bajar fila en Tasas Judiciales"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEliminarTasa(tasa.id)}
                          className="p-1 text-slate-400 hover:text-red-600 rounded transition-colors cursor-pointer"
                          title="Eliminar tasa"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div
            className={`px-3.5 py-2.5 rounded-lg flex items-center justify-between text-xs font-medium border print:border print:border-slate-300 print:bg-slate-50 print:text-black ${
              modoFondoBlanco
                ? 'bg-slate-50/80 border-slate-200 text-slate-600'
                : 'bg-slate-950 border-slate-800 text-slate-400'
            }`}
          >
            <span>
              Subtotal Tasas Judiciales ({tasasActivasCount} ítems · Exentas de IVA)
            </span>
            <span className={`text-sm font-semibold tabular-nums print:text-black ${modoFondoBlanco ? 'text-slate-900' : 'text-white'}`}>
              Gs. {liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}
            </span>
          </div>
        </section>

        {/* ================================================================= */}
        {/* GRUPO 2: GASTOS ADMINISTRATIVOS (`gastos_administrativos`)        */}
        {/* ================================================================= */}
        {!esAbogado && (
          <section
            className={`rounded-xl p-5 space-y-4 border shadow-xs transition-colors print:rounded-none print:border print:border-slate-300 print:shadow-none print:p-4 print:bg-white print:text-black ${
              pestañaActiva !== 'todo' && pestañaActiva !== 'gastos' ? 'hidden print:block' : 'block'
            } ${
              modoFondoBlanco
                ? 'bg-white border-slate-200 text-slate-900'
                : 'bg-slate-900 border-slate-800 text-slate-100'
            }`}
          >
            <div
              className={`flex items-center justify-between border-b pb-3 flex-wrap gap-2 ${
                modoFondoBlanco ? 'border-slate-200' : 'border-slate-800'
              } print:border-slate-300`}
            >
              <div className="flex items-center gap-3">
                <div
                  className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 print:hidden ${
                    modoFondoBlanco
                      ? 'bg-slate-50 border-slate-200 text-slate-500'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <h2 className={`text-sm font-semibold tracking-tight ${modoFondoBlanco ? 'text-slate-900' : 'text-white'} print:text-black`}>
                    2. Gastos Administrativos
                  </h2>
                  <p className={`text-xs ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'} print:hidden`}>
                    Gastos administrativos, diligenciamientos, gestoría, hojas notariales y materiales (IVA 10% / 5% / Exenta).
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleAgregarGasto}
                className={`h-8 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer print:hidden whitespace-nowrap ${
                  modoFondoBlanco
                    ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                }`}
              >
                <Plus className="w-3.5 h-3.5 text-slate-500" />
                <span>Agregar Gasto Administrativo</span>
              </button>
            </div>

            <div className="overflow-x-auto print:overflow-visible">
              <table className="w-full text-xs text-left print:border-collapse print:text-black">
                <thead>
                  <tr
                    className={`border-y text-[11px] font-medium print:border-slate-300 print:text-slate-800 ${
                      modoFondoBlanco
                        ? 'border-slate-200 text-slate-500 bg-slate-50/80'
                        : 'border-slate-800 text-slate-400 bg-slate-950/50'
                    }`}
                  >
                    <th className="py-2.5 px-3 w-12 text-center print:hidden">Activo</th>
                    <th className="py-2.5 px-3">Descripción del Gasto / Diligencia</th>
                    <th className="py-2.5 px-3 w-20 text-center">Cant.</th>
                    <th className="py-2.5 px-3 w-36 text-right">Unitario (Gs.)</th>
                    <th className="py-2.5 px-3 w-28 text-center">Tipo IVA</th>
                    <th className="py-2.5 px-3 w-36 text-right">Total (Gs.)</th>
                    <th className="py-2.5 px-3 w-24 text-center print:hidden">Acciones</th>
                  </tr>
                </thead>
                <tbody className={`divide-y print:divide-slate-200 ${modoFondoBlanco ? 'divide-slate-100' : 'divide-slate-800/60'}`}>
                  {gastosAdministrativosRender.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-5 text-center text-xs text-slate-400 italic">
                        No hay gastos administrativos cargados en este presupuesto.
                      </td>
                    </tr>
                  ) : (
                    gastosAdministrativosRender.map((gasto, idx) => (
                      <tr
                        key={gasto.id}
                        className={`transition-colors print:border-b print:border-slate-200 ${
                          !gasto.activo ? 'print:hidden' : ''
                        } ${
                          gasto.activo
                            ? modoFondoBlanco
                              ? 'bg-white hover:bg-slate-50/70'
                              : 'bg-slate-900/40 hover:bg-slate-900/80'
                            : modoFondoBlanco
                              ? 'opacity-60 hover:opacity-95 focus-within:opacity-100 bg-slate-50/50'
                              : 'opacity-60 hover:opacity-95 focus-within:opacity-100 bg-slate-950/40'
                        }`}
                      >
                        <td className="py-2 px-3 text-center print:hidden">
                          <input
                            type="checkbox"
                            checked={gasto.activo}
                            onChange={() => handleToggleGasto(gasto.id)}
                            className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="text"
                            value={gasto.descripcion}
                            onChange={(e) => handleEditarGasto(gasto.id, 'descripcion', e.target.value)}
                            disabled={!gasto.activo}
                            className={`w-full h-8 bg-transparent border-b border-transparent focus:outline-none font-medium px-1 print:border-none print:p-0 print:text-black ${
                              modoFondoBlanco ? 'text-slate-900 focus:border-slate-400' : 'text-white focus:border-slate-500'
                            }`}
                          />
                        </td>
                        <td className="py-2 px-3 text-center">
                          <input
                            type="number"
                            min="1"
                            value={gasto.cantidad}
                            placeholder="0"
                            onChange={(e) => handleEditarGasto(gasto.id, 'cantidad', Number(e.target.value) || 1)}
                            disabled={!gasto.activo}
                            className={`w-16 h-8 rounded-lg px-2 text-center font-semibold text-xs tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:outline-none transition-colors mx-auto print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none ${
                              gasto.activo
                                ? modoFondoBlanco
                                  ? 'bg-white border border-slate-300 text-slate-950 placeholder:text-slate-400 shadow-2xs hover:border-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10'
                                  : 'bg-slate-950 border border-slate-500 text-white placeholder:text-slate-500 hover:border-slate-400 focus:border-white focus:ring-2 focus:ring-white/15'
                                : modoFondoBlanco
                                  ? 'bg-white/70 border border-slate-200 text-slate-500 placeholder:text-slate-400'
                                  : 'bg-slate-950/70 border border-slate-800 text-slate-400 placeholder:text-slate-600'
                            }`}
                          />
                        </td>
                        <td className="py-2 px-3 text-right">
                          <input
                            ref={(el) => {
                              if (el) {
                                gastoUnitarioInputRefs.current[gasto.id] = el;
                              } else {
                                delete gastoUnitarioInputRefs.current[gasto.id];
                              }
                            }}
                            type="number"
                            min="0"
                            value={gasto.precioUnitario === 0 ? '' : gasto.precioUnitario}
                            placeholder="0"
                            onChange={(e) => handleEditarGasto(gasto.id, 'precioUnitario', Number(e.target.value) || 0)}
                            className={`w-full h-8 rounded-lg px-2.5 text-right font-semibold text-xs tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:outline-none transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none ${
                              gasto.activo
                                ? modoFondoBlanco
                                  ? 'bg-white border border-slate-300 text-slate-950 placeholder:text-slate-400 shadow-2xs hover:border-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10'
                                  : 'bg-slate-950 border border-slate-500 text-white placeholder:text-slate-500 hover:border-slate-400 focus:border-white focus:ring-2 focus:ring-white/15'
                                : modoFondoBlanco
                                  ? 'bg-white/90 border border-slate-300/80 text-slate-700 placeholder:text-slate-400 hover:border-slate-400 focus:bg-white focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10'
                                  : 'bg-slate-950/80 border border-slate-700 text-slate-300 placeholder:text-slate-500 hover:border-slate-500 focus:bg-slate-950 focus:border-white focus:ring-2 focus:ring-white/15'
                            }`}
                          />
                        </td>
                        <td className="py-2 px-3 text-center">
                          <select
                            value={gasto.tipoIva}
                            onChange={(e) => handleEditarGasto(gasto.id, 'tipoIva', e.target.value as TipoIvaNotarial)}
                            disabled={!gasto.activo}
                            className={`h-8 rounded-lg px-2 text-xs focus:outline-none print:border-none print:p-0 print:bg-transparent print:text-black print:appearance-none ${
                              modoFondoBlanco
                                ? 'bg-white border border-slate-200 text-slate-700 focus:border-slate-400'
                                : 'bg-slate-950 border border-slate-700 text-slate-300 focus:border-slate-500'
                            }`}
                          >
                            <option value="10">IVA 10%</option>
                            <option value="5">IVA 5%</option>
                            <option value="exenta">Exenta</option>
                          </select>
                        </td>
                        <td className={`py-2 px-3 text-right font-semibold text-xs tabular-nums print:text-black ${modoFondoBlanco ? 'text-slate-900' : 'text-white'}`}>
                          Gs. {Number(gasto.total).toLocaleString('es-PY')}
                        </td>
                        <td className="py-2 px-3 text-center print:hidden">
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => handleReordenarGasto(gasto.id, 'up')}
                              disabled={idx === 0}
                              className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded transition-colors cursor-pointer disabled:cursor-default"
                              title="Subir fila en Gastos Administrativos"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReordenarGasto(gasto.id, 'down')}
                              disabled={idx === gastosAdministrativosRender.length - 1}
                              className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded transition-colors cursor-pointer disabled:cursor-default"
                              title="Bajar fila en Gastos Administrativos"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleEliminarGasto(gasto.id)}
                              className="p-1 text-slate-400 hover:text-red-600 rounded transition-colors cursor-pointer"
                              title="Eliminar gasto administrativo"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div
              className={`px-3.5 py-2.5 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs font-medium border print:border print:border-slate-300 print:bg-slate-50 print:text-black ${
                modoFondoBlanco
                  ? 'bg-slate-50/80 border-slate-200 text-slate-600'
                  : 'bg-slate-950 border-slate-800 text-slate-400'
              }`}
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>Subtotal Gastos Administrativos ({gastosActivosCount} activos)</span>
                {liquidacion.totalIvaGastos > 0 && (
                  <span className="text-[11px] tabular-nums opacity-85">
                    · IVA inc.: Gs. {liquidacion.totalIvaGastos.toLocaleString('es-PY')}
                    {liquidacion.iva10Gastos > 0 ? ` (10%: ${liquidacion.iva10Gastos.toLocaleString('es-PY')})` : ''}
                    {liquidacion.iva5Gastos > 0 ? ` (5%: ${liquidacion.iva5Gastos.toLocaleString('es-PY')})` : ''}
                  </span>
                )}
              </div>
              <span className={`text-sm font-semibold tabular-nums print:text-black ${modoFondoBlanco ? 'text-slate-900' : 'text-white'}`}>
                Gs. {liquidacion.subtotalGastosAdministrativos.toLocaleString('es-PY')}
              </span>
            </div>
          </section>
        )}

        {/* ================================================================= */}
        {/* GRUPO 3: HONORARIOS (`honorarios`) — INDEPENDIENTE Y EXCLUSIVO    */}
        {/* ================================================================= */}
        <section
          className={`rounded-xl p-5 space-y-4 border shadow-xs transition-colors print:rounded-none print:border print:border-slate-300 print:shadow-none print:p-4 print:bg-white print:text-black ${
            pestañaActiva !== 'todo' && pestañaActiva !== 'honorarios' ? 'hidden print:block' : 'block'
          } ${
            modoFondoBlanco
              ? 'bg-white border-slate-200 text-slate-900'
              : 'bg-slate-900 border-slate-800 text-slate-100'
          }`}
        >
          <div
            className={`flex items-center justify-between border-b pb-3 flex-wrap gap-2 ${
              modoFondoBlanco ? 'border-slate-200' : 'border-slate-800'
            } print:border-slate-300`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 print:hidden ${
                  modoFondoBlanco
                    ? 'bg-slate-50 border-slate-200 text-slate-500'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                <FileText className="w-4 h-4" />
              </div>
              <div>
                <h2 className={`text-sm font-semibold tracking-tight ${modoFondoBlanco ? 'text-slate-900' : 'text-white'} print:text-black`}>
                  {esAbogado ? '2. Servicios Jurídicos y Honorarios Profesionales' : '3. Honorarios'}
                </h2>
                <p className={`text-xs ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'} print:hidden`}>
                  {esAbogado
                    ? 'Honorarios profesionales, patrocinio procesal y gestiones gravadas por IVA (10% / 5% / Exenta).'
                    : 'Honorarios profesionales notariales según Ley 879/81 y certificaciones (IVA 10% / 5% / Exenta).'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleAgregarHonorario()}
              className={`h-8 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer print:hidden whitespace-nowrap ${
                modoFondoBlanco
                  ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Plus className="w-3.5 h-3.5 text-slate-500" />
              <span>{esAbogado ? 'Agregar Servicio / Honorario' : 'Agregar Honorario'}</span>
            </button>
          </div>

          <div className="overflow-x-auto print:overflow-visible">
            <table className="w-full text-xs text-left print:border-collapse print:text-black">
              <thead>
                <tr
                  className={`border-y text-[11px] font-medium print:border-slate-300 print:text-slate-800 ${
                    modoFondoBlanco
                      ? 'border-slate-200 text-slate-500 bg-slate-50/80'
                      : 'border-slate-800 text-slate-400 bg-slate-950/50'
                  }`}
                >
                  <th className="py-2.5 px-3 w-12 text-center print:hidden">Activo</th>
                  <th className="py-2.5 px-3">
                    {esAbogado ? 'Descripción del Concepto / Servicio' : 'Descripción del Honorario Profesional'}
                  </th>
                  <th className="py-2.5 px-3 w-20 text-center">Cant.</th>
                  <th className="py-2.5 px-3 w-36 text-right">Unitario (Gs.)</th>
                  <th className="py-2.5 px-3 w-28 text-center">Tipo IVA</th>
                  <th className="py-2.5 px-3 w-36 text-right">Total (Gs.)</th>
                  <th className="py-2.5 px-3 w-24 text-center print:hidden">Acciones</th>
                </tr>
              </thead>
              <tbody className={`divide-y print:divide-slate-200 ${modoFondoBlanco ? 'divide-slate-100' : 'divide-slate-800/60'}`}>
                {honorariosRender.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-5 text-center text-xs text-slate-400">
                      <div className="flex flex-col items-center gap-2">
                        <span className="italic">No hay honorarios cargados en este presupuesto.</span>
                        <button
                          type="button"
                          onClick={() => handleAgregarHonorario()}
                          className={`h-7 px-3 rounded-md text-[11px] font-medium border transition-colors cursor-pointer print:hidden ${
                            modoFondoBlanco
                              ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                              : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                          }`}
                        >
                          + Agregar Honorario
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  honorariosRender.map((hon, idx) => (
                    <tr
                      key={hon.id}
                      className={`transition-colors print:border-b print:border-slate-200 ${
                        !hon.activo ? 'print:hidden' : ''
                      } ${
                        hon.activo
                          ? modoFondoBlanco
                            ? 'bg-white hover:bg-slate-50/70'
                            : 'bg-slate-900/40 hover:bg-slate-900/80'
                          : modoFondoBlanco
                            ? 'opacity-60 hover:opacity-95 focus-within:opacity-100 bg-slate-50/50'
                            : 'opacity-60 hover:opacity-95 focus-within:opacity-100 bg-slate-950/40'
                      }`}
                    >
                      <td className="py-2 px-3 text-center print:hidden">
                        <input
                          type="checkbox"
                          checked={hon.activo}
                          onChange={() => handleToggleHonorario(hon.id)}
                          className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          value={hon.descripcion}
                          onChange={(e) => handleEditarHonorario(hon.id, 'descripcion', e.target.value)}
                          disabled={!hon.activo}
                          className={`w-full h-8 bg-transparent border-b border-transparent focus:outline-none font-medium px-1 print:border-none print:p-0 print:text-black ${
                            modoFondoBlanco ? 'text-slate-900 focus:border-slate-400' : 'text-white focus:border-slate-500'
                          }`}
                        />
                      </td>
                      <td className="py-2 px-3 text-center">
                        <input
                          type="number"
                          min="1"
                          value={hon.cantidad}
                          placeholder="0"
                          onChange={(e) => handleEditarHonorario(hon.id, 'cantidad', Number(e.target.value) || 1)}
                          disabled={!hon.activo}
                          className={`w-16 h-8 rounded-lg px-2 text-center font-semibold text-xs tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:outline-none transition-colors mx-auto print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none ${
                            hon.activo
                              ? modoFondoBlanco
                                ? 'bg-white border border-slate-300 text-slate-950 placeholder:text-slate-400 shadow-2xs hover:border-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10'
                                : 'bg-slate-950 border border-slate-500 text-white placeholder:text-slate-500 hover:border-slate-400 focus:border-white focus:ring-2 focus:ring-white/15'
                              : modoFondoBlanco
                                ? 'bg-white/70 border border-slate-200 text-slate-500 placeholder:text-slate-400'
                                : 'bg-slate-950/70 border border-slate-800 text-slate-400 placeholder:text-slate-600'
                          }`}
                        />
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          ref={(el) => {
                            if (el) {
                              honorarioUnitarioInputRefs.current[hon.id] = el;
                            } else {
                              delete honorarioUnitarioInputRefs.current[hon.id];
                            }
                          }}
                          type="number"
                          min="0"
                          value={hon.precioUnitario === 0 ? '' : hon.precioUnitario}
                          placeholder="0"
                          onChange={(e) => handleEditarHonorario(hon.id, 'precioUnitario', Number(e.target.value) || 0)}
                          className={`w-full h-8 rounded-lg px-2.5 text-right font-semibold text-xs tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:outline-none transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none ${
                            hon.activo
                              ? modoFondoBlanco
                                ? 'bg-white border border-slate-300 text-slate-950 placeholder:text-slate-400 shadow-2xs hover:border-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10'
                                : 'bg-slate-950 border border-slate-500 text-white placeholder:text-slate-500 hover:border-slate-400 focus:border-white focus:ring-2 focus:ring-white/15'
                              : modoFondoBlanco
                                ? 'bg-white/90 border border-slate-300/80 text-slate-700 placeholder:text-slate-400 hover:border-slate-400 focus:bg-white focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10'
                                : 'bg-slate-950/80 border border-slate-700 text-slate-300 placeholder:text-slate-500 hover:border-slate-500 focus:bg-slate-950 focus:border-white focus:ring-2 focus:ring-white/15'
                          }`}
                        />
                      </td>
                      <td className="py-2 px-3 text-center">
                        <select
                          value={hon.tipoIva}
                          onChange={(e) => handleEditarHonorario(hon.id, 'tipoIva', e.target.value as TipoIvaNotarial)}
                          disabled={!hon.activo}
                          className={`h-8 rounded-lg px-2 text-xs focus:outline-none print:border-none print:p-0 print:bg-transparent print:text-black print:appearance-none ${
                            modoFondoBlanco
                              ? 'bg-white border border-slate-200 text-slate-700 focus:border-slate-400'
                              : 'bg-slate-950 border border-slate-700 text-slate-300 focus:border-slate-500'
                          }`}
                        >
                          <option value="10">IVA 10%</option>
                          <option value="5">IVA 5%</option>
                          <option value="exenta">Exenta</option>
                        </select>
                      </td>
                      <td className={`py-2 px-3 text-right font-semibold text-xs tabular-nums print:text-black ${modoFondoBlanco ? 'text-slate-900' : 'text-white'}`}>
                        Gs. {Number(hon.total).toLocaleString('es-PY')}
                      </td>
                      <td className="py-2 px-3 text-center print:hidden">
                        <div className="inline-flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => handleReordenarHonorario(hon.id, 'up')}
                            disabled={idx === 0}
                            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded transition-colors cursor-pointer disabled:cursor-default"
                            title="Subir fila en Honorarios"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReordenarHonorario(hon.id, 'down')}
                            disabled={idx === honorariosRender.length - 1}
                            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded transition-colors cursor-pointer disabled:cursor-default"
                            title="Bajar fila en Honorarios"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEliminarHonorario(hon.id)}
                            className="p-1 text-slate-400 hover:text-red-600 rounded transition-colors cursor-pointer"
                            title="Eliminar honorario"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Descuento y Cierre de Honorarios Profesionales (Exclusivo Escribanía) */}
          {!esAbogado && (
            <div
              className={`rounded-lg border overflow-hidden transition-colors print:rounded-none print:border-slate-300 print:bg-white print:text-black ${
                modoFondoBlanco
                  ? 'bg-slate-50/70 border-slate-200 text-slate-800'
                  : 'bg-slate-950/60 border-slate-800 text-slate-200'
              }`}
            >
              <div className={`divide-y print:divide-slate-200 ${modoFondoBlanco ? 'divide-slate-200/80' : 'divide-slate-800/80'}`}>
                {/* Subtotal bruto de honorarios */}
                <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs flex-wrap">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className={modoFondoBlanco ? 'text-slate-600 font-medium' : 'text-slate-300 font-medium'}>
                      Subtotal Bruto de Honorarios Profesionales ({honorariosActivosCount} activos)
                    </span>
                    {honorariosActivosCount === 0 && (
                      <button
                        type="button"
                        onClick={() => handleAgregarHonorario()}
                        className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors border inline-flex items-center gap-1 cursor-pointer print:hidden ${
                          modoFondoBlanco
                            ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100 hover:border-slate-400 hover:text-slate-900'
                            : 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-800 hover:border-slate-500 hover:text-white'
                        }`}
                      >
                        <span>+ Agregar Honorario</span>
                      </button>
                    )}
                  </div>
                  <span className={`font-semibold tabular-nums print:text-black ${modoFondoBlanco ? 'text-slate-900' : 'text-white'}`}>
                    Gs. {liquidacion.subtotalHonorariosBruto.toLocaleString('es-PY')}
                  </span>
                </div>

                {/* Control de Descuento sobre Honorarios Profesionales (% o Gs.) */}
                <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
                  <div>
                    <div className="text-xs font-semibold flex items-center gap-2">
                      <span>Descuento sobre Honorarios Profesionales</span>
                      {liquidacion.descuentoAplicado > 0 && (
                        <span className={`font-medium tabular-nums text-xs ${modoFondoBlanco ? 'text-amber-700' : 'text-amber-400'}`}>
                          · - Gs. {liquidacion.descuentoAplicado.toLocaleString('es-PY')}
                        </span>
                      )}
                    </div>
                    <p className={`text-[11px] mt-0.5 ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'}`}>
                      Se aplica únicamente sobre el grupo 3. Honorarios (no descuenta Tasas Judiciales ni Gastos Administrativos).
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div
                      className={`inline-flex items-center p-0.5 rounded-lg border ${
                        modoFondoBlanco ? 'bg-slate-100 border-slate-200' : 'bg-slate-900 border-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setDescuentoTipo('porcentaje');
                          setDescuentoValor((prev) => (prev > 100 ? 0 : prev));
                        }}
                        className={`px-2.5 py-1 rounded-md text-xs transition-colors cursor-pointer ${
                          descuentoTipo === 'porcentaje'
                            ? modoFondoBlanco
                              ? 'bg-white text-slate-900 shadow-xs font-semibold'
                              : 'bg-slate-800 text-white font-semibold'
                            : modoFondoBlanco
                              ? 'text-slate-500 hover:text-slate-900 font-medium'
                              : 'text-slate-400 hover:text-white font-medium'
                        }`}
                      >
                        %
                      </button>
                      <button
                        type="button"
                        onClick={() => setDescuentoTipo('monto')}
                        className={`px-2.5 py-1 rounded-md text-xs transition-colors cursor-pointer ${
                          descuentoTipo === 'monto'
                            ? modoFondoBlanco
                              ? 'bg-white text-slate-900 shadow-xs font-semibold'
                              : 'bg-slate-800 text-white font-semibold'
                            : modoFondoBlanco
                              ? 'text-slate-500 hover:text-slate-900 font-medium'
                              : 'text-slate-400 hover:text-white font-medium'
                        }`}
                      >
                        Gs.
                      </button>
                    </div>

                    <input
                      type="number"
                      min="0"
                      max={descuentoTipo === 'porcentaje' ? 100 : undefined}
                      value={descuentoValor || ''}
                      onChange={(e) => {
                        const raw = Math.max(0, Number(e.target.value) || 0);
                        setDescuentoValor(descuentoTipo === 'porcentaje' ? Math.min(100, raw) : raw);
                      }}
                      placeholder={descuentoTipo === 'porcentaje' ? '0 %' : '0 Gs.'}
                      className={`w-28 h-9 rounded-lg px-3 text-right font-medium text-sm tabular-nums focus:outline-none border ${
                        modoFondoBlanco
                          ? 'bg-white border-slate-200 text-slate-900 focus:border-slate-400'
                          : 'bg-slate-900 border-slate-700 text-white focus:border-slate-500'
                      }`}
                    />
                    {descuentoValor > 0 && (
                      <button
                        type="button"
                        onClick={() => setDescuentoValor(0)}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg cursor-pointer"
                        title="Quitar descuento"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Fila de descuento solo visible en impresión del navegador si aplica */}
                {liquidacion.descuentoAplicado > 0 && (
                  <div className="hidden print:flex px-4 py-2 items-center justify-between text-xs text-amber-800 font-medium">
                    <span>
                      Descuento sobre Honorarios Profesionales{descuentoTipo === 'porcentaje' ? ` (${descuentoValor}%)` : ''}
                    </span>
                    <span className="tabular-nums font-semibold">
                      - Gs. {liquidacion.descuentoAplicado.toLocaleString('es-PY')}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          <div
            className={`px-3.5 py-2.5 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs font-medium border print:border print:border-slate-300 print:bg-slate-50 print:text-black ${
              modoFondoBlanco
                ? 'bg-slate-50/80 border-slate-200 text-slate-600'
                : 'bg-slate-950 border-slate-800 text-slate-400'
            }`}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                {esAbogado
                  ? `Subtotal Servicios / Honorarios (${honorariosActivosCount} activos)`
                  : `Subtotal Honorarios${liquidacion.descuentoAplicado > 0 ? ' Netos' : ''} (${honorariosActivosCount} activos)`}
              </span>
              {liquidacion.totalIvaHonorarios > 0 && (
                <span className="text-[11px] tabular-nums opacity-85">
                  · IVA inc.: Gs. {liquidacion.totalIvaHonorarios.toLocaleString('es-PY')}
                  {liquidacion.iva10Honorarios > 0 ? ` (10%: ${liquidacion.iva10Honorarios.toLocaleString('es-PY')})` : ''}
                  {liquidacion.iva5Honorarios > 0 ? ` (5%: ${liquidacion.iva5Honorarios.toLocaleString('es-PY')})` : ''}
                </span>
              )}
            </div>
            <span className={`text-sm font-semibold tabular-nums print:text-black ${modoFondoBlanco ? 'text-slate-900' : 'text-white'}`}>
              Gs. {(esAbogado ? liquidacion.totalVentaServicios : liquidacion.honorariosNetos).toLocaleString('es-PY')}
            </span>
          </div>
        </section>

        {/* SECCIÓN 4: OBSERVACIONES Y LIQUIDACIÓN TRIBUTARIA RESUMEN */}
        <section
          className={`grid grid-cols-1 lg:grid-cols-3 gap-5 print:grid-cols-3 print:gap-4 ${
            pestañaActiva !== 'todo' && pestañaActiva !== 'resumen' ? 'hidden print:grid' : 'grid'
          }`}
        >
          {/* Columna Izquierda: Observaciones y Validez */}
          <div
            className={`lg:col-span-2 rounded-xl p-5 space-y-3 border shadow-xs transition-colors print:col-span-2 print:rounded-none print:border print:border-slate-300 print:shadow-none print:p-4 print:bg-white print:text-black ${
              modoFondoBlanco
                ? 'bg-white border-slate-200 text-slate-900'
                : 'bg-slate-900 border-slate-800 text-slate-100'
            }`}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className={`text-sm font-semibold flex items-center gap-2 ${modoFondoBlanco ? 'text-slate-900' : 'text-white'} print:text-black`}>
                <AlertCircle className="w-4 h-4 text-slate-400 print:hidden" />
                <span>Condiciones Generales, Validez y Observaciones</span>
              </h3>
              <span
                className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-md border ${
                  modoFondoBlanco
                    ? 'bg-slate-50 border-slate-200 text-slate-700'
                    : 'bg-slate-800 border-slate-700 text-slate-200'
                } print:border-slate-300 print:text-black`}
              >
                Validez: 30 días
              </span>
            </div>
            <textarea
              rows={4}
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
              className={`w-full rounded-lg p-3 text-xs focus:outline-none resize-none leading-relaxed transition-colors print:border-none print:p-0 print:bg-transparent print:text-black print:shadow-none print:resize-none ${
                modoFondoBlanco
                  ? 'bg-white border border-slate-200 text-slate-700 focus:border-slate-400'
                  : 'bg-slate-950 border border-slate-700 text-slate-300 focus:border-slate-500'
              }`}
              placeholder="Validez de 30 días. Los importes están sujetos a variación según Dólar, Jornal Mínimo y Avalúo Fiscal..."
            />
            <p className={`text-[11px] print:hidden ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'}`}>
              * Incluye leyenda de validez (30 días) y cláusula de variación por cotización del Dólar, Jornal Mínimo y Avalúo Fiscal en la vista previa, impresión y PDF.
            </p>
          </div>

          {/* Columna Derecha: Tarjeta de Liquidación de Totales (Suma de los 3 grupos) */}
          <div
            className={`rounded-xl p-5 flex flex-col justify-between space-y-4 border shadow-xs transition-colors print:col-span-1 print:rounded-none print:border print:border-slate-400 print:shadow-none print:p-4 print:bg-white print:text-black ${
              modoFondoBlanco
                ? 'bg-white border-slate-200 text-slate-900'
                : 'bg-slate-900 border-slate-800 text-white'
            }`}
          >
            <div>
              <div
                className={`flex items-center justify-between border-b pb-2.5 mb-3 ${
                  modoFondoBlanco ? 'border-slate-200' : 'border-slate-800'
                } print:border-slate-300`}
              >
                <span className={`text-sm font-semibold flex items-center gap-1.5 print:text-black ${modoFondoBlanco ? 'text-slate-900' : 'text-white'}`}>
                  <Calculator className="w-4 h-4 text-slate-400 print:hidden" />
                  <span>{esAbogado ? 'Liquidación de Honorarios y Gastos' : 'Liquidación Notarial'}</span>
                </span>
                <span className={`text-xs font-medium ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'} print:text-black`}>
                  {encabezado.condicionVenta}
                </span>
              </div>

              <div className="space-y-2 text-xs">
                {!esAbogado ? (
                  <>
                    <div className={`flex justify-between ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-300'} print:text-black`}>
                      <span>1. Tasas Judiciales (Exentas):</span>
                      <span className={`font-medium tabular-nums ${modoFondoBlanco ? 'text-slate-900' : 'text-white'} print:text-black`}>
                        Gs. {liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}
                      </span>
                    </div>

                    <div className={`flex justify-between ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-300'} print:text-black`}>
                      <span>2. Gastos Administrativos:</span>
                      <span className={`font-medium tabular-nums ${modoFondoBlanco ? 'text-slate-900' : 'text-white'} print:text-black`}>
                        Gs. {liquidacion.subtotalGastosAdministrativos.toLocaleString('es-PY')}
                      </span>
                    </div>

                    {liquidacion.descuentoAplicado > 0 && (
                      <>
                        <div className={`flex justify-between ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-300'} print:text-black`}>
                          <span>3. Honorarios (Bruto):</span>
                          <span className={`font-medium tabular-nums ${modoFondoBlanco ? 'text-slate-900' : 'text-white'} print:text-black`}>
                            Gs. {liquidacion.subtotalHonorariosBruto.toLocaleString('es-PY')}
                          </span>
                        </div>
                        <div className={`flex justify-between ${modoFondoBlanco ? 'text-amber-700' : 'text-amber-400'} print:text-black`}>
                          <span>
                            Descuento Honorarios{descuentoTipo === 'porcentaje' ? ` (${descuentoValor}%)` : ''}:
                          </span>
                          <span className="font-medium tabular-nums">
                            - Gs. {liquidacion.descuentoAplicado.toLocaleString('es-PY')}
                          </span>
                        </div>
                      </>
                    )}

                    <div className={`flex justify-between font-semibold ${modoFondoBlanco ? 'text-slate-900' : 'text-white'} print:text-black`}>
                      <span>3. Honorarios{liquidacion.descuentoAplicado > 0 ? ' Netos' : ''}:</span>
                      <span className="tabular-nums">
                        Gs. {liquidacion.honorariosNetos.toLocaleString('es-PY')}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className={`flex justify-between ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-300'} print:text-black`}>
                      <span>1. Tasas Judiciales (Exentas):</span>
                      <span className={`font-medium tabular-nums ${modoFondoBlanco ? 'text-slate-900' : 'text-white'} print:text-black`}>
                        Gs. {liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}
                      </span>
                    </div>

                    <div className={`flex justify-between ${modoFondoBlanco ? 'text-slate-600' : 'text-slate-300'} print:text-black`}>
                      <span>2. Honorarios y Servicios:</span>
                      <span className={`font-medium tabular-nums ${modoFondoBlanco ? 'text-slate-900' : 'text-white'} print:text-black`}>
                        Gs. {liquidacion.totalVentaServicios.toLocaleString('es-PY')}
                      </span>
                    </div>
                  </>
                )}

                <div
                  className={`pt-2 border-t space-y-1 text-[11px] ${
                    modoFondoBlanco ? 'text-slate-500 border-slate-100' : 'text-slate-400 border-slate-800/80'
                  } print:border-slate-200 print:text-black`}
                >
                  <div className="flex justify-between">
                    <span>Liquidación IVA 10%:</span>
                    <span className={`tabular-nums font-medium ${modoFondoBlanco ? 'text-slate-700' : 'text-slate-300'} print:text-black`}>
                      Gs. {liquidacion.iva10.toLocaleString('es-PY')}
                    </span>
                  </div>

                  {liquidacion.iva5 > 0 && (
                    <div className="flex justify-between">
                      <span>Liquidación IVA 5%:</span>
                      <span className={`tabular-nums font-medium ${modoFondoBlanco ? 'text-slate-700' : 'text-slate-300'} print:text-black`}>
                        Gs. {liquidacion.iva5.toLocaleString('es-PY')}
                      </span>
                    </div>
                  )}

                  <div className={`flex justify-between font-semibold ${modoFondoBlanco ? 'text-slate-800' : 'text-slate-200'} print:text-black`}>
                    <span>Total IVA Incluido / Liquidado:</span>
                    <span className="tabular-nums">
                      Gs. {liquidacion.totalIvaLiquidado.toLocaleString('es-PY')}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Gran Total */}
            <div className={`pt-3 border-t ${modoFondoBlanco ? 'border-slate-200' : 'border-slate-800'} print:border-slate-300`}>
              <span className={`text-xs font-medium block mb-0.5 ${modoFondoBlanco ? 'text-slate-500' : 'text-slate-400'} print:text-slate-700`}>
                Total General de la Operación
              </span>
              <div className={`text-2xl font-semibold tabular-nums tracking-tight print:text-black ${modoFondoBlanco ? 'text-slate-900' : 'text-white'}`}>
                Gs. {liquidacion.totalGeneralOperacion.toLocaleString('es-PY')}
              </div>
            </div>
          </div>
        </section>

        {saveError && (
          <div
            className={`px-4 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-xs font-medium print:hidden ${
              modoFondoBlanco
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-red-500/15 border-red-500/30 text-red-200'
            }`}
            role="alert"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{saveError}</span>
            </div>
            <button
              type="button"
              onClick={() => setSaveError(null)}
              className="text-red-500 hover:text-red-700 p-1 rounded-lg cursor-pointer"
              aria-label="Cerrar error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {saveToastMessage && (
          <div
            className={`px-4 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-xs font-medium print:hidden ${
              modoFondoBlanco
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200'
            }`}
            role="status"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{saveToastMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setSaveToastMessage(null)}
              className="text-emerald-600 hover:text-emerald-800 p-1 rounded-lg cursor-pointer"
              aria-label="Cerrar notificación"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Botones de Acción Global Inferior (para evitar scroll hacia arriba) */}
        <div
          className={`pt-4 border-t flex flex-wrap items-center justify-end gap-2 print:hidden ${
            modoFondoBlanco ? 'border-slate-200' : 'border-slate-800'
          }`}
        >
          <button
            type="button"
            onClick={() => void handleGuardarEnDocumentos()}
            disabled={guardandoEnDocumentos}
            className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 ${
              guardadoEnDocumentosExito
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : modoFondoBlanco
                  ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
            title="Guardar copia formateada en Documentos de O.L.G.A."
          >
            {guardandoEnDocumentos ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-500" />
            ) : guardadoEnDocumentosExito ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <FilePlus2 className="w-3.5 h-3.5 text-slate-500" />
            )}
            <span>{guardandoEnDocumentos ? 'Guardando...' : guardadoEnDocumentosExito ? 'En Docs' : 'Guardar en Docs'}</span>
          </button>

          <button
            type="button"
            onClick={handleDescargarPdfPresupuesto}
            disabled={descargandoPdf}
            className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 ${
              modoFondoBlanco
                ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
            title="Descargar archivo PDF directamente"
          >
            {descargandoPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-500" />
            ) : (
              <Download className="w-3.5 h-3.5 text-slate-500" />
            )}
            <span>PDF</span>
          </button>

          <button
            type="button"
            onClick={handleImprimir}
            className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              modoFondoBlanco
                ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            <span>Imprimir</span>
          </button>

          <button
            type="button"
            onClick={handleGuardarPresupuesto}
            disabled={guardandoFirestore}
            className={`h-9 px-3.5 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 ${
              guardadoExito
                ? 'bg-emerald-700 text-white border-emerald-700 hover:bg-emerald-800'
                : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
            }`}
            title="Guardar en base de datos Firestore y respaldo local"
          >
            {guardandoFirestore ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
            ) : guardadoExito ? (
              <Check className="w-3.5 h-3.5 text-white" />
            ) : (
              <Save className="w-3.5 h-3.5 text-white" />
            )}
            <span>{guardandoFirestore ? 'Guardando...' : guardadoExito ? 'Presupuesto Guardado' : 'Guardar Presupuesto'}</span>
          </button>

          {isWhatsAppEnabled && (
            <button
              type="button"
              onClick={() => setModalWhatsAppAbierto(true)}
              className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                modoFondoBlanco
                  ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
              <span>WhatsApp</span>
            </button>
          )}

          {onEnviarACobranzas && (
            <>
              <button
                type="button"
                onClick={() => handleFacturarHonorariosActual()}
                className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                  sifenEnPruebasCliente
                    ? 'border-amber-500/70 bg-amber-600/90 hover:bg-amber-600 text-white'
                    : 'border-emerald-600 bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
                title={
                  sifenEstadoActual === 'no_activado'
                    ? 'Activá Facturación Electrónica SIFEN para emitir comprobantes desde este presupuesto'
                    : sifenEnPruebasCliente
                      ? 'Tu Facturación Electrónica está en fase de pruebas y aprobación ante la DNIT'
                      : 'Abrir Factura Electrónica (SIFEN) con el cliente y los honorarios/servicios gravados de este presupuesto'
                }
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Facturar Honorarios (SIFEN)</span>
                {sifenEstadoActual === 'no_activado' && (
                  <span className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-bold uppercase tracking-wide">
                    Activar
                  </span>
                )}
                {sifenEnPruebasCliente && (
                  <span className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-bold uppercase tracking-wide">
                    En pruebas
                  </span>
                )}
              </button>

              {liquidacion.subtotalTasasReembolso > 0 && (
                <button
                  type="button"
                  onClick={() => handleReciboTasasActual()}
                  className={`h-9 px-3 rounded-lg text-xs font-semibold transition-colors border flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                    modoFondoBlanco
                      ? 'bg-slate-50 border-slate-300 text-slate-800 hover:bg-slate-100'
                      : 'bg-slate-800 border-slate-600 text-slate-100 hover:bg-slate-700'
                  }`}
                  title="Abrir Recibo de Dinero precargado con el total de tasas y reembolsos oficiales (no requiere factura)"
                >
                  <Receipt className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>Recibo de Tasas / Reembolsos</span>
                </button>
              )}
            </>
          )}
        </div>

        {/* Bloque de Firmas Oficiales (Exclusivo para Impresión Física) */}
        <div className="hidden print:grid grid-cols-2 gap-12 pt-16 pb-6 text-center text-xs text-black">
          <div className="border-t border-slate-900 pt-2 mx-8">
            <p className="font-bold uppercase tracking-wider">{membrete.nombreNotario || membrete.nombreEscribania || ''}</p>
            <p className="text-[10px] text-slate-700">
              {esAbogado
                ? ['Abogado/a', membrete.registroNotarial].filter(Boolean).join(' • ')
                : ['Notario y Escribano Público', membrete.registroNotarial].filter(Boolean).join(' - ')}
            </p>
            <p className="text-[9px] text-slate-500 font-mono">
              {esAbogado ? 'Firma y Sello Profesional' : 'Firma y Sello Notarial'}
            </p>
          </div>
          <div className="border-t border-slate-900 pt-2 mx-8">
            <p className="font-bold uppercase tracking-wider">{encabezado.clienteNombre || 'Firma del Cliente / Aceptante'}</p>
            <p className="text-[10px] text-slate-700">RUC/CI: {encabezado.clienteRucCI || '........................'}</p>
            <p className="text-[9px] text-slate-500 font-mono">Conforme / Aceptación del Presupuesto</p>
          </div>
        </div>
      </div>

      {/* Modal de Configuración Rápida de Membrete */}
      {modalMembreteAbierto && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-2xl shadow-2xl p-6 md:p-8 space-y-6 text-slate-100 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400">
                  <Building className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {esAbogado ? 'Membrete del Estudio Jurídico / Abogado' : 'Membrete Institucional del Escribano'}
                  </h3>
                  <p className="text-xs text-slate-400">Configuración particular para presupuestos y facturación</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalMembreteAbierto(false)}
                className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="md:col-span-2">
                <label className="block text-slate-300 font-bold mb-1">
                  {esAbogado ? 'Nombre y Apellido del Abogado' : 'Nombre y Apellido del Notario / Escribano Público *'}
                </label>
                <input
                  type="text"
                  value={membreteDraft.nombreNotario}
                  onChange={(e) => setMembreteDraft(prev => ({ ...prev, nombreNotario: e.target.value }))}
                  placeholder={esAbogado ? 'Ej. Abg. Juan Pérez' : 'Ej. Esc. Sandra Molinas'}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white font-bold focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-bold mb-1">
                  {esAbogado ? 'Matrícula CSJ' : 'Número de Registro Notarial *'}
                </label>
                <input
                  type="text"
                  value={membreteDraft.registroNotarial}
                  onChange={(e) => setMembreteDraft(prev => ({ ...prev, registroNotarial: e.target.value }))}
                  placeholder={esAbogado ? 'Ej. Matrícula CSJ N.º 45.120' : 'Ej. Reg. Nº 1.292'}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white font-mono font-bold focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-bold mb-1">
                  {esAbogado ? 'RUC' : 'RUC de la Escribanía *'}
                </label>
                <input
                  type="text"
                  value={membreteDraft.ruc}
                  onChange={(e) => setMembreteDraft(prev => ({ ...prev, ruc: e.target.value }))}
                  placeholder="Ej. 80012345-6"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white font-mono font-bold focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-slate-300 font-bold mb-1">
                  {esAbogado ? 'Estudio Jurídico' : 'Firma / Nombre de la Escribanía'}
                </label>
                <input
                  type="text"
                  value={membreteDraft.nombreEscribania || ''}
                  onChange={(e) => setMembreteDraft(prev => ({ ...prev, nombreEscribania: e.target.value }))}
                  placeholder={esAbogado ? 'Ej. Estudio Jurídico Pérez & Asociados' : 'Ej. Escribanía Sandra Molinas & Asociados'}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-slate-300 font-bold mb-1">
                  {esAbogado ? 'Ciudad / Dirección' : 'Dirección Comercial *'}
                </label>
                <input
                  type="text"
                  value={membreteDraft.direccion}
                  onChange={(e) => setMembreteDraft(prev => ({ ...prev, direccion: e.target.value }))}
                  placeholder={esAbogado ? 'Ej. Avda. Carlos Antonio López 450, Asunción' : 'Ej. Avda. Carlos Antonio López 450, Asunción'}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-bold mb-1">
                  {esAbogado ? 'Teléfono' : 'Teléfono de Contacto *'}
                </label>
                <input
                  type="text"
                  value={membreteDraft.telefono}
                  onChange={(e) => setMembreteDraft(prev => ({ ...prev, telefono: e.target.value }))}
                  placeholder="Ej. +595 21 445 000"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-bold mb-1">
                  {esAbogado ? 'Correo Electrónico' : 'Correo Electrónico *'}
                </label>
                <input
                  type="email"
                  value={membreteDraft.email}
                  onChange={(e) => setMembreteDraft(prev => ({ ...prev, email: e.target.value }))}
                  placeholder={esAbogado ? 'Ej. estudio@abogado.com.py' : 'Ej. contacto@escribaniamolinas.com.py'}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-bold mb-1">
                  {esAbogado ? 'Timbrado (Opcional)' : 'Nº de Timbrado Oficial *'}
                </label>
                <input
                  type="text"
                  value={membreteDraft.timbradoNumero}
                  onChange={(e) => setMembreteDraft(prev => ({ ...prev, timbradoNumero: e.target.value }))}
                  placeholder="Ej. 16894321"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white font-mono font-bold focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-300 font-bold mb-1">Inicio Vigencia</label>
                  <input
                    type="date"
                    value={membreteDraft.timbradoVigenciaInicio}
                    onChange={(e) => setMembreteDraft(prev => ({ ...prev, timbradoVigenciaInicio: e.target.value }))}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-white focus:border-amber-500 focus:outline-none cursor-pointer"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-bold mb-1">Fin Vigencia</label>
                  <input
                    type="date"
                    value={membreteDraft.timbradoVigenciaFin}
                    onChange={(e) => setMembreteDraft(prev => ({ ...prev, timbradoVigenciaFin: e.target.value }))}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-white focus:border-amber-500 focus:outline-none cursor-pointer"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800 gap-3">
              <span className="text-[11px] text-slate-400">
                Se guardará de forma exclusiva en su perfil ({userId || 'usuario actual'}).
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setModalMembreteAbierto(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleGuardarMembrete}
                  className="px-5 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider transition-all shadow-md cursor-pointer"
                >
                  Guardar Membrete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL OFICIAL DE PREVISUALIZACIÓN E IMPRESIÓN NOTARIAL (A4 / OFICIO 1 PÁG) */}
      {/* ========================================================================= */}
      {modalImpresionAbierto && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex flex-col items-center justify-start p-3 sm:p-6 overflow-y-auto animate-in fade-in duration-200">
          {/* BARRA SUPERIOR DE ACCIONES Y FORMATO */}
          <div className="w-full max-w-4xl bg-slate-900 border border-slate-800 rounded-2xl p-4 mb-5 flex flex-wrap items-center justify-between gap-4 shadow-2xl sticky top-2 z-30">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-white font-bold text-sm tracking-tight">
                  {esAbogado ? 'Previsualización de Presupuesto Jurídico' : 'Previsualización de Presupuesto Notarial'}
                </h3>
                <p className="text-slate-400 text-xs">Formato oficial calibrado para encajar perfectamente en 1 sola página</p>
              </div>
            </div>

            {/* Selector de Papel y Acciones */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800">
                <button
                  type="button"
                  onClick={() => setFormatoPapel('a4')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    formatoPapel === 'a4'
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  A4 (210 × 297 mm)
                </button>
                <button
                  type="button"
                  onClick={() => setFormatoPapel('oficio')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    formatoPapel === 'oficio'
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Oficio (216 × 330 mm)
                </button>
              </div>

              <button
                type="button"
                onClick={handleDescargarPdfPresupuesto}
                disabled={descargandoPdf}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all shadow-lg cursor-pointer disabled:opacity-60"
              >
                {descargandoPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4 text-white" />}
                <span>Descargar PDF</span>
              </button>

              <button
                type="button"
                onClick={() => void handleGuardarEnDocumentos()}
                disabled={guardandoEnDocumentos}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer disabled:opacity-60"
              >
                {guardandoEnDocumentos ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : guardadoEnDocumentosExito ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : (
                  <FilePlus2 className="w-4 h-4 text-indigo-400" />
                )}
                <span>{guardadoEnDocumentosExito ? 'En Documentos' : 'Guardar en Documentos'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleImprimirPresupuestoDirecto(formatoPapel)}
                className="px-4 py-2 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all shadow-lg shadow-emerald-950/40 cursor-pointer active:scale-95"
              >
                <Printer className="w-4 h-4 text-white" />
                <span>IMPRIMIR AHORA</span>
              </button>

              {isWhatsAppEnabled && (
                <button
                  type="button"
                  onClick={() => setModalWhatsAppAbierto(true)}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all shadow-lg shadow-emerald-950/40 cursor-pointer whitespace-nowrap"
                >
                  <MessageCircle className="w-4 h-4 text-white" />
                  <span>Enviar por WhatsApp</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setModalImpresionAbierto(false)}
                className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
                title="Cerrar previsualización"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* SIMULACIÓN DE LA HOJA IMPRESA EN PAPEL BLANCO NOTARIAL */}
          <div className="w-full flex justify-center pb-12">
            <div
              id="hoja-presupuesto-impresion"
              style={{
                width: formatoPapel === 'a4' ? '210mm' : '216mm',
                minHeight: formatoPapel === 'a4' ? '297mm' : '330mm',
                boxSizing: 'border-box',
              }}
              className="bg-white text-slate-900 rounded-lg shadow-2xl p-8 sm:p-10 border border-slate-200 font-sans flex flex-col justify-between"
            >
              <div>
                {/* CABECERA NOTARIAL */}
                <div className="border-b-2 border-slate-900 pb-3 mb-4 flex justify-between items-start gap-4">
                  <div>
                    {(membrete.nombreNotario || membrete.nombreEscribania) && (
                      <h2 className="text-xl font-serif font-black uppercase tracking-wide text-slate-900">
                        {membrete.nombreNotario || membrete.nombreEscribania}
                      </h2>
                    )}
                    {[
                      membrete.registroNotarial,
                      membrete.nombreEscribania && membrete.nombreEscribania !== membrete.nombreNotario
                        ? membrete.nombreEscribania
                        : '',
                    ].filter(Boolean).length > 0 && (
                      <p className="text-xs text-slate-600 font-bold mt-0.5">
                        {[
                          membrete.registroNotarial,
                          membrete.nombreEscribania && membrete.nombreEscribania !== membrete.nombreNotario
                            ? membrete.nombreEscribania
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' • ')}
                      </p>
                    )}
                    {membrete.direccion && (
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {membrete.direccion}
                      </p>
                    )}
                    {[
                      membrete.telefono ? `Tel: ${membrete.telefono}` : '',
                      membrete.ruc ? `R.U.C.: ${membrete.ruc}` : '',
                      membrete.timbradoNumero ? `Timbrado: ${membrete.timbradoNumero}` : '',
                      membrete.email ? `Email: ${membrete.email}` : '',
                    ].filter(Boolean).length > 0 && (
                      <p className="text-[10px] text-slate-500">
                        {[
                          membrete.telefono ? `Tel: ${membrete.telefono}` : '',
                          membrete.ruc ? `R.U.C.: ${membrete.ruc}` : '',
                          membrete.timbradoNumero ? `Timbrado: ${membrete.timbradoNumero}` : '',
                          membrete.email ? `Email: ${membrete.email}` : '',
                        ]
                          .filter(Boolean)
                          .join(' | ')}
                      </p>
                    )}
                  </div>
                  <div style={{ backgroundColor: "#f8fafc", borderColor: "#cbd5e1" }} className="border rounded-xl p-3 text-right min-w-[170px] shrink-0">
                    <span className="text-xs font-black text-slate-900 uppercase tracking-widest block">
                      {encabezado.tipoComprobante || 'PRESUPUESTO'}
                    </span>
                    <span className="text-xs font-mono font-bold text-slate-800 block mt-0.5">
                      Nº {encabezado.numeroComprobante || 'PRES-0001'}
                    </span>
                    <span className="text-[10px] text-slate-600 block mt-1">
                      Emisión: {encabezado.fechaEmision || new Date().toISOString().slice(0, 10)}
                    </span>
                    <span className="text-[10px] text-slate-600 block">
                      Condición: {encabezado.condicionVenta || 'Contado'}
                    </span>
                    <span className="text-[10px] text-slate-600 block font-semibold">
                      Validez: 30 días
                    </span>
                  </div>
                </div>

                {/* TARJETA DE DATOS DEL CLIENTE */}
                <div style={{ backgroundColor: "#f8fafc", borderColor: "#cbd5e1" }} className="border rounded-xl p-3 mb-4 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-[9px] font-black uppercase text-slate-500 tracking-wider block">Cliente / Razón Social</span>
                    <strong className="text-slate-900 font-bold text-sm">{encabezado.clienteNombre || 'Consumidor Final'}</strong>
                  </div>
                  <div>
                    <span className="text-[9px] font-black uppercase text-slate-500 tracking-wider block">R.U.C. / C.I.</span>
                    <strong className="text-slate-900 font-mono font-bold">{encabezado.clienteRucCI || 'Sin Especificar'}</strong>
                  </div>
                  <div>
                    <span className="text-[9px] font-black uppercase text-slate-500 tracking-wider block">Domicilio</span>
                    <span className="text-slate-700">{encabezado.clienteDireccion || '-'}</span>
                  </div>
                  <div>
                    <span className="text-[9px] font-black uppercase text-slate-500 tracking-wider block">Contacto / Teléfono</span>
                    <span className="text-slate-700">{encabezado.clienteTelefono || '-'}</span>
                  </div>
                  <div className="sm:col-span-2 pt-1.5 border-t border-slate-200">
                    <span className="text-[9px] font-black uppercase text-slate-500 tracking-wider block">
                      {esAbogado ? 'Causa o Concepto Jurídico' : 'Acto o Trámite Notarial'}
                    </span>
                    <span className="text-slate-900 font-semibold">
                      {encabezado.conceptoGeneral || (esAbogado ? 'Servicios Jurídicos y Patrocinio Procesal' : 'Servicios y Gestiones Notariales')}
                    </span>
                  </div>
                </div>

                {/* TABLA 1: TASAS JUDICIALES (`tasas_judiciales`) */}
                <div className="mb-3">
                  <div style={{ backgroundColor: "#f1f5f9", borderColor: "#cbd5e1" }} className="px-3 py-1.5 rounded-lg flex justify-between items-center text-xs font-black uppercase text-slate-900 tracking-wide mb-1 border">
                    <span>{esAbogado ? 'I. Tasas Judiciales, Registros e Impuestos (Exentas de IVA)' : 'I. Tasas Judiciales (Exentas de IVA)'}</span>
                    <span className="font-mono text-emerald-800">Subtotal: Gs. {liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}</span>
                  </div>
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-300 text-[10px] text-slate-500 font-bold uppercase">
                        <th className="py-1 px-2 text-left">Concepto Oficial</th>
                        <th className="py-1 px-2 text-center w-28">Nº Boleta</th>
                        <th className="py-1 px-2 text-right w-32">Monto (PYG)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tasasJudicialesRender.filter((t) => t.activo).length > 0 ? (
                        tasasJudicialesRender
                          .filter((t) => t.activo)
                          .map((t) => (
                            <tr key={t.id} className="border-b border-slate-100">
                              <td className="py-1 px-2 text-slate-800">{t.descripcion}</td>
                              <td className="py-1 px-2 text-center text-slate-500 font-mono text-[10px]">{t.numeroComprobantePago || '-'}</td>
                              <td className="py-1 px-2 text-right font-mono font-bold text-slate-900">Gs. {Number(t.monto).toLocaleString('es-PY')}</td>
                            </tr>
                          ))
                      ) : (
                        <tr>
                          <td colSpan={3} className="py-2 text-center text-slate-400 italic text-[11px]">Sin tasas judiciales cargadas en este presupuesto.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* TABLA 2: GASTOS ADMINISTRATIVOS (`gastos_administrativos`) */}
                {!esAbogado && (
                  <div className="mb-3">
                    <div style={{ backgroundColor: "#f1f5f9", borderColor: "#cbd5e1" }} className="px-3 py-1.5 rounded-lg flex justify-between items-center text-xs font-black uppercase text-slate-900 tracking-wide mb-1 border">
                      <span>II. Gastos Administrativos</span>
                      <span className="font-mono text-slate-900">Subtotal: Gs. {liquidacion.subtotalGastosAdministrativos.toLocaleString('es-PY')}</span>
                    </div>
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-300 text-[10px] text-slate-500 font-bold uppercase">
                          <th className="py-1 px-2 text-left">Descripción del Gasto</th>
                          <th className="py-1 px-2 text-center w-16">Cant.</th>
                          <th className="py-1 px-2 text-right w-24">Precio Unit.</th>
                          <th className="py-1 px-2 text-center w-14">IVA</th>
                          <th className="py-1 px-2 text-right w-28">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {gastosAdministrativosRender.filter((g) => g.activo).length > 0 ? (
                          gastosAdministrativosRender
                            .filter((g) => g.activo)
                            .map((g) => (
                              <tr key={g.id} className="border-b border-slate-100">
                                <td className="py-1 px-2 text-slate-800">{g.descripcion}</td>
                                <td className="py-1 px-2 text-center font-mono">{g.cantidad}</td>
                                <td className="py-1 px-2 text-right font-mono">Gs. {Number(g.precioUnitario).toLocaleString('es-PY')}</td>
                                <td className="py-1 px-2 text-center font-mono text-[10px]">{g.tipoIva === 'exenta' ? 'Ex.' : g.tipoIva + '%'}</td>
                                <td className="py-1 px-2 text-right font-mono font-bold text-slate-900">Gs. {Number(g.total).toLocaleString('es-PY')}</td>
                              </tr>
                            ))
                        ) : (
                          <tr>
                            <td colSpan={5} className="py-2 text-center text-slate-400 italic text-[11px]">Sin gastos administrativos cargados.</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TABLA 3: HONORARIOS (`honorarios`) */}
                <div className="mb-3">
                  <div style={{ backgroundColor: "#f1f5f9", borderColor: "#cbd5e1" }} className="px-3 py-1.5 rounded-lg flex justify-between items-center text-xs font-black uppercase text-slate-900 tracking-wide mb-1 border">
                    <span>{esAbogado ? 'II. SERVICIOS JURÍDICOS Y HONORARIOS PROFESIONALES' : 'III. HONORARIOS'}</span>
                    <span className="font-mono text-amber-800">
                      {!esAbogado && liquidacion.descuentoAplicado > 0 ? 'Neto: ' : 'Subtotal: '}
                      Gs. {(esAbogado ? liquidacion.totalVentaServicios : liquidacion.honorariosNetos).toLocaleString('es-PY')}
                    </span>
                  </div>
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-300 text-[10px] text-slate-500 font-bold uppercase">
                        <th className="py-1 px-2 text-left">
                          {esAbogado ? 'Descripción del Servicio' : 'Descripción del Honorario Profesional'}
                        </th>
                        <th className="py-1 px-2 text-center w-16">Cant.</th>
                        <th className="py-1 px-2 text-right w-24">Precio Unit.</th>
                        <th className="py-1 px-2 text-center w-14">IVA</th>
                        <th className="py-1 px-2 text-right w-28">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {honorariosRender.filter((h) => h.activo).length > 0 ? (
                        honorariosRender
                          .filter((h) => h.activo)
                          .map((h) => (
                            <tr key={h.id} className="border-b border-slate-100">
                              <td className="py-1 px-2 text-slate-800">{h.descripcion}</td>
                              <td className="py-1 px-2 text-center font-mono">{h.cantidad}</td>
                              <td className="py-1 px-2 text-right font-mono">Gs. {Number(h.precioUnitario).toLocaleString('es-PY')}</td>
                              <td className="py-1 px-2 text-center font-mono text-[10px]">{h.tipoIva === 'exenta' ? 'Ex.' : h.tipoIva + '%'}</td>
                              <td className="py-1 px-2 text-right font-mono font-bold text-slate-900">Gs. {Number(h.total).toLocaleString('es-PY')}</td>
                            </tr>
                          ))
                      ) : (
                        <tr>
                          <td colSpan={5} className="py-2 text-center text-slate-400 italic text-[11px]">Sin honorarios profesionales cargados.</td>
                        </tr>
                      )}
                      {!esAbogado && liquidacion.descuentoAplicado > 0 && (
                        <>
                          <tr className="border-b border-slate-100">
                            <td colSpan={4} className="py-1 px-2 text-slate-700">Subtotal Bruto de Honorarios Profesionales</td>
                            <td className="py-1 px-2 text-right font-mono font-semibold text-slate-900">
                              Gs. {liquidacion.subtotalHonorariosBruto.toLocaleString('es-PY')}
                            </td>
                          </tr>
                          <tr className="border-b border-slate-100">
                            <td colSpan={4} className="py-1 px-2 text-amber-700 font-semibold">
                              Descuento sobre Honorarios Profesionales{descuentoTipo === 'porcentaje' ? ` (${descuentoValor}%)` : ''}
                            </td>
                            <td className="py-1 px-2 text-right font-mono font-bold text-amber-700">
                              - Gs. {liquidacion.descuentoAplicado.toLocaleString('es-PY')}
                            </td>
                          </tr>
                          <tr style={{ backgroundColor: "#f8fafc" }} className="border-b border-slate-300">
                            <td colSpan={4} className="py-1.5 px-2 font-bold text-slate-900">Honorarios Netos</td>
                            <td className="py-1.5 px-2 text-right font-mono font-bold text-slate-900">
                              Gs. {liquidacion.honorariosNetos.toLocaleString('es-PY')}
                            </td>
                          </tr>
                        </>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* CUADRO DE LIQUIDACIÓN Y TOTALES (SUMA DE LOS 3 GRUPOS) */}
                <div style={{ backgroundColor: "#ffffff", borderColor: "#0f172a" }} className="border-2 rounded-xl p-3 mb-3 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="text-[10px] text-slate-600 sm:border-r border-slate-200 pr-2">
                    <span className="font-black uppercase tracking-wider text-slate-800 block mb-1">Liquidación Tributaria (IVA):</span>
                    <div className="grid grid-cols-2 gap-1 font-mono">
                      <span>Exentas (c/ Tasas):</span><span className="text-right">Gs. {(liquidacion.subtotalTasasReembolso + liquidacion.subtotalServiciosExentas).toLocaleString('es-PY')}</span>
                      <span>Gravadas 5%:</span><span className="text-right">Gs. {liquidacion.subtotalServicios5.toLocaleString('es-PY')}</span>
                      <span>Gravadas 10%:</span><span className="text-right">Gs. {liquidacion.subtotalServicios10.toLocaleString('es-PY')}</span>
                      <span>Liquidación IVA 5%:</span><span className="text-right">Gs. {liquidacion.iva5.toLocaleString('es-PY')}</span>
                      <span>Liquidación IVA 10%:</span><span className="text-right">Gs. {liquidacion.iva10.toLocaleString('es-PY')}</span>
                      <span className="font-bold text-slate-900">Total IVA Liq.:</span>
                      <span className="text-right font-bold text-slate-900">Gs. {liquidacion.totalIvaLiquidado.toLocaleString('es-PY')}</span>
                    </div>
                  </div>

                  <div className="flex flex-col justify-between text-right">
                    <div className="space-y-0.5 text-xs">
                      {!esAbogado ? (
                        <>
                          <div className="flex justify-between text-slate-600">
                            <span>1. Tasas Judiciales (Exentas):</span>
                            <span className="font-mono font-semibold">Gs. {liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}</span>
                          </div>
                          <div className="flex justify-between text-slate-600">
                            <span>2. Gastos Administrativos:</span>
                            <span className="font-mono font-semibold">Gs. {liquidacion.subtotalGastosAdministrativos.toLocaleString('es-PY')}</span>
                          </div>
                          {liquidacion.descuentoAplicado > 0 && (
                            <>
                              <div className="flex justify-between text-slate-600">
                                <span>3. Honorarios (Bruto):</span>
                                <span className="font-mono font-semibold">Gs. {liquidacion.subtotalHonorariosBruto.toLocaleString('es-PY')}</span>
                              </div>
                              <div className="flex justify-between text-amber-700 font-semibold">
                                <span>Descuento Honorarios{descuentoTipo === 'porcentaje' ? ` (${descuentoValor}%)` : ''}:</span>
                                <span className="font-mono">- Gs. {liquidacion.descuentoAplicado.toLocaleString('es-PY')}</span>
                              </div>
                            </>
                          )}
                          <div className="flex justify-between text-slate-900 font-bold">
                            <span>3. Honorarios{liquidacion.descuentoAplicado > 0 ? ' Netos' : ''}:</span>
                            <span className="font-mono">Gs. {liquidacion.honorariosNetos.toLocaleString('es-PY')}</span>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="flex justify-between text-slate-600">
                            <span>Subtotal Tasas Judiciales:</span>
                            <span className="font-mono font-semibold">Gs. {liquidacion.subtotalTasasReembolso.toLocaleString('es-PY')}</span>
                          </div>
                          <div className="flex justify-between text-slate-600">
                            <span>Subtotal Honorarios:</span>
                            <span className="font-mono font-semibold">Gs. {liquidacion.totalVentaServicios.toLocaleString('es-PY')}</span>
                          </div>
                        </>
                      )}
                    </div>
                    <div className="pt-1.5 border-t border-slate-200 mt-2 flex justify-between items-baseline">
                      <span className="text-xs font-black uppercase tracking-wider text-slate-900">Total a Pagar:</span>
                      <span className="text-lg font-mono font-black text-slate-950">Gs. {liquidacion.totalGeneralOperacion.toLocaleString('es-PY')}</span>
                    </div>
                  </div>
                </div>

                {/* OBSERVACIONES */}
                <div className="border-l-2 border-slate-300 pl-2.5 text-[10px] text-slate-500 mb-6">
                  <strong className="text-slate-700">Validez y Observaciones:</strong> {observaciones || OBSERVACIONES_ESCRIBANIA_DEFAULT}
                </div>
              </div>

              {/* SECCIÓN DE FIRMAS */}
              <div className="grid grid-cols-2 gap-8 text-center pt-8 border-t border-slate-200">
                <div>
                  <div className="border-t border-slate-800 pt-1.5 text-xs font-bold text-slate-800">
                    Firma y Aclaración del Cliente
                  </div>
                  <span className="text-[10px] text-slate-500 block">C.I. / R.U.C.: {encabezado.clienteRucCI || 'Sin Especificar'}</span>
                </div>
                <div>
                  <div className="border-t border-slate-800 pt-1.5 text-xs font-bold text-slate-800">
                    {membrete.nombreNotario || membrete.nombreEscribania || (esAbogado ? 'Firma del Profesional' : 'Firma del Notario')}
                  </div>
                  <span className="text-[10px] text-slate-500 block">
                    {[membrete.registroNotarial, 'Sello'].filter(Boolean).join(' • ')}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL HISTORIAL DE PRESUPUESTOS GUARDADOS */}
      {modalHistorialAbierto && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#121214] border border-white/10 rounded-2xl w-full max-w-4xl max-h-[85vh] overflow-hidden flex flex-col shadow-2xl text-gray-200">
            <div className="p-4 border-b border-white/10 flex justify-between items-center bg-[#18181b]">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <FolderOpen className="w-5 h-5 text-blue-400" /> Presupuestos Guardados
              </h2>
              <button
                type="button"
                onClick={() => setModalHistorialAbierto(false)}
                className="text-gray-400 hover:text-white p-1.5 rounded-lg bg-white/5 hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              {cargandoHistorial ? (
                <div className="py-12 flex justify-center items-center">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
                </div>
              ) : presupuestosGuardados.length === 0 ? (
                <div className="py-12 text-center text-sm text-gray-400">
                  No hay presupuestos guardados en la base de datos.
                </div>
              ) : (
                <div className="space-y-2">
                  {presupuestosGuardados.map((p) => {
                    const montoFmt = typeof p.montoTotal === 'number' ? `Gs. ${p.montoTotal.toLocaleString('es-PY')}` : 'Gs. 0';
                    const fechaFmt = p.fechaEmision || 'Fecha no registrada';
                    const listaTasasGuardada = Array.isArray(p.tasasJudiciales)
                      ? p.tasasJudiciales
                      : Array.isArray(p.tasas)
                        ? p.tasas
                        : null;
                    const totalTasasGuardado = listaTasasGuardada
                      ? listaTasasGuardada
                          .filter((t: any) => t?.activo && Number(t?.monto || 0) > 0)
                          .reduce((acc: number, t: any) => acc + (Number(t.monto) || 0), 0)
                      : Number(p.subtotalTasasReembolso || 0);
                    return (
                      <div
                        key={p.id}
                        className="p-3.5 bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 rounded-xl flex flex-col gap-3 transition-colors group"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-white font-mono whitespace-nowrap shrink-0">
                                {p.numeroComprobante || 'S/N'}
                              </span>
                              <span className="text-[10px] bg-blue-500/10 text-blue-400 px-2 py-0.5 rounded font-medium border border-blue-500/20 whitespace-nowrap shrink-0">
                                {p.tipoComprobante || 'Presupuesto'}
                              </span>
                              <span className="text-[10px] text-gray-400 whitespace-nowrap shrink-0 font-mono">
                                {fechaFmt}
                              </span>
                            </div>
                            <p className="text-xs text-gray-200 font-medium truncate mt-1.5">
                              {p.clienteNombre || 'Cliente sin nombre'}{' '}
                              <span className="text-gray-500 font-mono">({p.clienteRucCI || 'Sin RUC/CI'})</span>
                            </p>
                          </div>
                          <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 pt-2 sm:pt-0 border-t border-white/5 sm:border-t-0">
                            <span className="text-xs font-bold text-emerald-400 font-mono whitespace-nowrap">
                              {montoFmt}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleCargarPresupuesto(p)}
                                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer shadow-sm whitespace-nowrap"
                              >
                                <FileText className="w-3.5 h-3.5" /> Abrir
                              </button>
                              <button
                                type="button"
                                onClick={(e) => handleEliminarPresupuestoGuardado(p.id, e)}
                                className="p-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-lg transition-colors cursor-pointer shrink-0"
                                title="Eliminar presupuesto"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </div>

                        {onEnviarACobranzas && (
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/5">
                            <button
                              type="button"
                              onClick={() => handleFacturarHonorariosGuardado(p)}
                              className={`px-2.5 py-1.5 text-white rounded-lg text-[11px] font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                                sifenEnPruebasCliente
                                  ? 'bg-amber-600/90 hover:bg-amber-600'
                                  : 'bg-emerald-600 hover:bg-emerald-500'
                              }`}
                            >
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              <span>Facturar Honorarios (SIFEN)</span>
                              {sifenEstadoActual === 'no_activado' && (
                                <span className="px-1.5 py-0.5 rounded bg-white/20 text-[9px] font-bold uppercase tracking-wide">
                                  Activar
                                </span>
                              )}
                              {sifenEnPruebasCliente && (
                                <span className="px-1.5 py-0.5 rounded bg-white/20 text-[9px] font-bold uppercase tracking-wide">
                                  En pruebas
                                </span>
                              )}
                            </button>
                            {totalTasasGuardado > 0 && (
                              <button
                                type="button"
                                onClick={() => handleReciboTasasGuardado(p)}
                                className="px-2.5 py-1.5 bg-white/10 hover:bg-white/15 border border-white/10 text-gray-100 rounded-lg text-[11px] font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                              >
                                <Receipt className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                <span>
                                  Recibo de Tasas / Reembolsos (Gs. {Math.round(totalTasasGuardado).toLocaleString('es-PY')})
                                </span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL SOBRESCRIBIR VS GUARDAR NUEVO */}
      {modalSobrescribirAbierto && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#121214] border border-white/10 rounded-2xl w-full max-w-md p-5 shadow-2xl text-gray-200 space-y-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-amber-400" /> Presupuesto Existente
            </h3>
            <p className="text-xs text-gray-300 leading-relaxed">
              Está editando un presupuesto previamente guardado. ¿Desea sobrescribir el registro actual o guardar los cambios como un presupuesto nuevo?
            </p>
            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                disabled={guardandoFirestore}
                onClick={() => ejecutarGuardadoPresupuesto(true)}
                className="w-full py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-semibold rounded-xl text-xs transition-colors shadow-md cursor-pointer flex items-center justify-center gap-2"
              >
                {guardandoFirestore ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                <span>Sobrescribir (Actualizar Actual)</span>
              </button>
              <button
                type="button"
                disabled={guardandoFirestore}
                onClick={() => ejecutarGuardadoPresupuesto(false)}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold rounded-xl text-xs transition-colors shadow-md cursor-pointer flex items-center justify-center gap-2"
              >
                {guardandoFirestore ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                <span>Guardar como Nuevo</span>
              </button>
              <button
                type="button"
                disabled={guardandoFirestore}
                onClick={() => setModalSobrescribirAbierto(false)}
                className="w-full py-2 bg-white/5 hover:bg-white/10 disabled:opacity-60 text-gray-400 hover:text-white font-semibold rounded-xl text-xs transition-colors cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {isWhatsAppEnabled && modalWhatsAppAbierto && (() => {
        const pdfInput = buildCurrentPresupuestoPdfInput();
        const clienteWa = pdfInput.clienteNombre;
        const conceptoWa = pdfInput.conceptoGeneral;
        const totalGsWa = `${Number(liquidacion.totalGeneralOperacion || 0).toLocaleString('es-PY')} Gs.`;
        const validezWa = pdfInput.validez;
        const escribaniaWa = pdfInput.escribania.nombre;
        const tipoComp = pdfInput.tipoComprobante;
        const numComp = pdfInput.numeroComprobante;
        const pdfPresupuesto = generatePresupuestoPdfBase64(pdfInput);

        const defaultMsg = [
          `Estimado/a ${clienteWa},`,
          '',
          `Compartimos adjunto en PDF su ${tipoComp} ${esAbogado ? 'Jurídico' : 'Notarial'}${numComp ? ` Nº ${numComp}` : ''}:`,
          '',
          `• Cliente: ${clienteWa}`,
          `• Concepto: ${conceptoWa}`,
          `• Total: ${totalGsWa}`,
          `• Validez: ${validezWa}`,
          ...(escribaniaWa ? [`• ${esAbogado ? 'Estudio Jurídico' : 'Escribanía'}: ${escribaniaWa}`] : []),
          '',
          'Quedamos atentos para confirmar e iniciar la gestión.',
        ].join('\n');

        return (
          <WhatsAppSendModal
            isOpen={modalWhatsAppAbierto}
            onClose={() => setModalWhatsAppAbierto(false)}
            workspaceId={effectiveWorkspaceId}
            defaultPhone={encabezado.clienteTelefono || ''}
            defaultMessage={defaultMsg}
            documentTitle={`${tipoComp}${numComp ? ` Nº ${numComp}` : ''}`}
            fileBase64={pdfPresupuesto.fileBase64}
            fileName={pdfPresupuesto.fileName}
            mimetype="application/pdf"
          />
        );
      })()}

    </div>
  );
};
