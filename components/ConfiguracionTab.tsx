import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Settings, 
  Building, 
  Bell, 
  Shield, 
  Upload, 
  Users, 
  Check, 
  X, 
  Trash2, 
  Image as ImageIcon, 
  Plus, 
  Lock, 
  AlertCircle,
  CheckCheck,
  AlertTriangle,
  Clock,
  CheckCircle2,
  Calendar,
  Loader2,
  Copy,
  Mail,
  Sun,
  Moon
} from 'lucide-react';
import { collection, addDoc, serverTimestamp, doc, deleteDoc, getDoc, getDocs, query, where, setDoc, updateDoc } from 'firebase/firestore';
import { db, auth } from '../services/auth';
import { useWorkspace } from '../hooks/useWorkspace';
import { Pagare } from '../types';
import {
  MembreteEscribaniaConfig,
  cargarMembreteUsuario,
  guardarMembreteUsuario,
  limpiarValorEjemplo,
  MEMBRETE_DEFAULT,
} from '../types/presupuesto';
import {
  DEFAULT_SECRETARIA_SCHEDULE,
  fetchConnectedWorkspaceWhatsApp,
  formatAbogadoWhatsAppDisplay,
  formatSecretariaScheduleSummary,
  loadAbogadoCustomWhatsappSecretaria,
  loadAbogadoSecretariaSchedule,
  normalizeAbogadoWhatsAppPhone,
  normalizeSecretariaSchedule,
  resolveEffectiveAbogadoWhatsapp,
  sanitizeFrecuenciaDias,
  sanitizeHoraEnvio,
  saveAbogadoSecretariaSchedule,
  saveAbogadoWhatsappSecretaria,
  SecretariaReminderSchedule,
} from '../services/secretariaOlga';

export interface ConfiguracionInstitucionalData {
  nombreInstitucion: string;
  nombreNotario?: string;
  ruc: string;
  registroNotarial: string;
  direccion?: string;
  ciudad?: string;
  telefono?: string;
  email?: string;
  timbradoNumero?: string;
  timbradoVigenciaInicio?: string;
  timbradoVigenciaFin?: string;
  logoUrl: string | null;
  logo_institucional?: string | null;
  notificacionesVencimiento: boolean;
  multasMoraAutomatica: boolean;
  numeracionCorrelativa: boolean;
  autenticacion2FA: boolean;
}

export interface AlertaNotarial {
  id: string;
  tipo: 'vencida' | 'inminente';
  titulo: string;
  detalle: string;
  pagareId: string;
  correlativo: number;
  deudor: string;
  cuotaNro: string;
  monto: number;
  moneda: string;
  fechaVencimiento: string;
  diasDiferencia: number;
  leida: boolean;
}

interface ConfiguracionTabProps {
  onConfigUpdate?: (config: ConfiguracionInstitucionalData) => void;
  initialData?: Partial<ConfiguracionInstitucionalData>;
  pagares?: Pagare[];
  userPlan?: string;
  userData?: any;
  currentUser?: any;
  esPlanFull?: boolean;
}

const PLAN_LIMITS = {
  full: 15,
  empresa: 10,
  pro: 5,
  basico: 2
};

const STORAGE_KEY = 'olga_configuracion_institucional';
const ALERTAS_LEIDAS_KEY = 'olga_alertas_leidas_ids';

/**
 * Función pura para calcular alertas dinámicas a partir de los pagarés reales
 */
export function calcularAlertasNotariales(
  listaPagares: Pagare[],
  leidasIds: string[] = []
): AlertaNotarial[] {
  if (!listaPagares || !Array.isArray(listaPagares)) return [];

  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);

  const alertas: AlertaNotarial[] = [];

  for (const pag of listaPagares) {
    // Excluir pagarés dados de baja o anulados
    if (pag.status === 'anulado' || pag.estado === 'Anulado') continue;
    if (!pag.cronograma || !Array.isArray(pag.cronograma)) continue;

    for (const item of pag.cronograma) {
      // Omitir cuotas ya cobradas o marcadas como pagadas
      const estaCobrada = Boolean(item.pagado || item.estado === 'cobrado');
      if (estaCobrada) continue;

      if (!item.fecha_pag) continue;
      const partesFecha = item.fecha_pag.split('-');
      if (partesFecha.length !== 3) continue;

      const fechaCuota = new Date(
        parseInt(partesFecha[0], 10),
        parseInt(partesFecha[1], 10) - 1,
        parseInt(partesFecha[2], 10)
      );
      fechaCuota.setHours(0, 0, 0, 0);

      const diffMs = fechaCuota.getTime() - hoy.getTime();
      const diffDias = Math.round(diffMs / (1000 * 60 * 60 * 24));

      const alertId = `alerta-${pag.id}-${item.id || item.numero_cuota || item.fecha_pag}`;
      const isLeida = leidasIds.includes(alertId);

      const deudor = pag.deudor_nombre_raw || 'Deudor sin registrar';
      const cuotaNro = item.numero_cuota || '1';
      const correlativo = pag.correlativo || 0;
      const montoFormateado = item.monto ? item.monto.toLocaleString('es-PY') : '0';
      const moneda = pag.moneda || 'PYG';

      // 1. Cuota Vencida: fecha de pago ya pasó y no está pagada (diffDias < 0)
      if (diffDias < 0) {
        const diasAtraso = Math.abs(diffDias);
        alertas.push({
          id: alertId,
          tipo: 'vencida',
          titulo: `Cuota ${cuotaNro} Vencida (Pagaré #${correlativo})`,
          detalle: `Deudor: ${deudor}. Venció el ${item.fecha_pag} (${diasAtraso} ${diasAtraso === 1 ? 'día' : 'días'} de atraso). Monto: ${montoFormateado} ${moneda}.`,
          pagareId: pag.id,
          correlativo,
          deudor,
          cuotaNro,
          monto: item.monto || 0,
          moneda,
          fechaVencimiento: item.fecha_pag,
          diasDiferencia: diffDias,
          leida: isLeida
        });
      } 
      // 2. Vencimiento Inminente: cuota que vence en los próximos 5 días (0 <= diffDias <= 5)
      else if (diffDias >= 0 && diffDias <= 5) {
        const plazo = diffDias === 0 ? 'vence hoy' : `vence en ${diffDias} ${diffDias === 1 ? 'día' : 'días'}`;
        alertas.push({
          id: alertId,
          tipo: 'inminente',
          titulo: `Vencimiento Inminente - Cuota ${cuotaNro} (Pagaré #${correlativo})`,
          detalle: `Deudor: ${deudor}. ${plazo} (${item.fecha_pag}). Monto: ${montoFormateado} ${moneda}.`,
          pagareId: pag.id,
          correlativo,
          deudor,
          cuotaNro,
          monto: item.monto || 0,
          moneda,
          fechaVencimiento: item.fecha_pag,
          diasDiferencia: diffDias,
          leida: isLeida
        });
      }
    }
  }

  // Ordenar: primero las vencidas por mayor atraso, luego las inminentes más próximas
  alertas.sort((a, b) => a.diasDiferencia - b.diasDiferencia);

  return alertas;
}

/**
 * Comprime una imagen a formato WebP utilizando un <canvas> oculto.
 * Reduce las dimensiones a un ancho máximo de 400px (manteniendo el aspect ratio original).
 * REGLA CRÍTICA DE FORMATO: Convierte estrictamente usando canvas.toDataURL('image/webp', 0.8).
 * Previene el QuotaExceededError en localStorage garantizando soporte para transparencias.
 */
export const comprimirImagenWebP = (file: File, maxWidth = 400): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Error al leer el archivo'));
    reader.onload = (event) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Error al cargar la imagen'));
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('No se pudo inicializar el contexto 2D del canvas'));
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);

        try {
          const webpData = canvas.toDataURL('image/webp', 0.8);
          resolve(webpData);
        } catch (err) {
          reject(err);
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  });
};

export const ConfiguracionTab: React.FC<ConfiguracionTabProps> = ({ 
  onConfigUpdate,
  initialData,
  pagares = [],
  userPlan,
  userData,
  currentUser,
  esPlanFull
}) => {
  const planNormalizado = String(userPlan || userData?.planActual || userData?.plan || '').toLowerCase();
  const isFull = esPlanFull !== undefined ? esPlanFull : planNormalizado.includes('full');
  const tipoPerfilNorm = String(userData?.tipoPerfil || (userData as any)?.tipodeperfil || '').trim().toLowerCase();
  const esAbogado = tipoPerfilNorm === 'abogado';
  const esPlayero = tipoPerfilNorm === 'playero';
  const esInmobiliario = tipoPerfilNorm === 'inmobiliario';
  const esContador = tipoPerfilNorm === 'contador';
  const esMinisterioPublico = tipoPerfilNorm === 'ministerio_publico';
  const esRubroComercial = esPlayero || esInmobiliario || esContador;
  // FASE 3: Identificación de Workspace para persistencia en la nube
  const { workspaceId, workspaceData } = useWorkspace(currentUser || auth?.currentUser, userData);
  const esSectorPublicoBeta =
    String(userData?.tipoPerfil || workspaceData?.tipoPerfil || currentUser?.tipoPerfil || '')
      .trim()
      .toLowerCase() === 'sector_publico_beta';
  const effectiveWorkspaceId = workspaceId || userData?.tenant_id || userData?.uid || currentUser?.uid;

  // El logo se obtiene EXCLUSIVAMENTE de Firestore (userData.logo_institucional)
  const firestoreLogo = userData?.logo_institucional || userData?.logoUrl || initialData?.logo_institucional || initialData?.logoUrl || null;

  const userKey = currentUser?.uid || currentUser?.email || userData?.uid || 'default';
  const userScopedStorageKey = `${STORAGE_KEY}_${userKey}`;

  // Helper para inicializar configuración desde localStorage por usuario (excluyendo el logo y ejemplos demo)
  const loadStoredConfig = (): ConfiguracionInstitucionalData => {
    try {
      const stored = localStorage.getItem(userScopedStorageKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.logoUrl || parsed.logo_institucional) {
          delete parsed.logoUrl;
          delete parsed.logo_institucional;
          localStorage.setItem(userScopedStorageKey, JSON.stringify(parsed));
        }
        return {
          nombreInstitucion: limpiarValorEjemplo(userData?.nombreInstitucion || userData?.razonSocial || parsed.nombreInstitucion),
          ruc: limpiarValorEjemplo(userData?.ruc || parsed.ruc),
          registroNotarial: limpiarValorEjemplo(userData?.registroNotarial || parsed.registroNotarial),
          logoUrl: firestoreLogo,
          notificacionesVencimiento: parsed.notificacionesVencimiento ?? true,
          multasMoraAutomatica: parsed.multasMoraAutomatica ?? true,
          numeracionCorrelativa: parsed.numeracionCorrelativa ?? true,
          autenticacion2FA: parsed.autenticacion2FA ?? false
        };
      }
    } catch (e) {
      console.warn('Error leyendo configuración de localStorage:', e);
    }

    return {
      nombreInstitucion: limpiarValorEjemplo(userData?.nombreInstitucion || userData?.razonSocial || initialData?.nombreInstitucion),
      ruc: limpiarValorEjemplo(userData?.ruc || initialData?.ruc),
      registroNotarial: limpiarValorEjemplo(userData?.registroNotarial || initialData?.registroNotarial),
      logoUrl: firestoreLogo,
      notificacionesVencimiento: initialData?.notificacionesVencimiento ?? true,
      multasMoraAutomatica: initialData?.multasMoraAutomatica ?? true,
      numeracionCorrelativa: initialData?.numeracionCorrelativa ?? true,
      autenticacion2FA: initialData?.autenticacion2FA ?? false
    };
  };

  const initialValues = loadStoredConfig();
  const membreteUsuario = cargarMembreteUsuario(userKey);
  const tieneMembreteGuardado = Boolean(membreteUsuario.membreteConfigurado || userData?.membreteConfigurado);
  const authEmailFallback = currentUser?.email || auth?.currentUser?.email || '';

  const resolveComercialFields = (source: any, m: MembreteEscribaniaConfig) => {
    const safeSource = source || {};
    const nombreInstFallback =
      safeSource.nombreInstitucion && safeSource.nombreInstitucion !== 'Mi Escribanía'
        ? safeSource.nombreInstitucion
        : '';
    return {
      titular: String(
        m.nombreNotario ||
          safeSource.titular ||
          safeSource.nombreTitular ||
          safeSource.nombre ||
          ''
      ).trim(),
      nombreComercial: String(
        m.nombreEscribania ||
          safeSource.nombreComercial ||
          safeSource.razonSocial ||
          safeSource.nombreEscribania ||
          nombreInstFallback ||
          safeSource.nombre ||
          ''
      ).trim(),
      ruc: String(m.ruc || safeSource.ruc || '').trim(),
      matriculaProfesional: esContador
        ? String(
            m.registroNotarial ||
              safeSource.matriculaProfesional ||
              safeSource.matricula ||
              safeSource.registroNotarial ||
              ''
          ).trim()
        : '',
      direccion: String(
        m.direccion || safeSource.direccion || safeSource.domicilio || ''
      ).trim(),
      ciudad: String(m.ciudad || safeSource.ciudad || '').trim(),
      telefono: String(
        m.telefono ||
          safeSource.telefono ||
          safeSource.whatsapp ||
          safeSource.phoneNumber ||
          ''
      ).trim(),
      email: String(
        m.email || safeSource.email || safeSource.correo || authEmailFallback || ''
      ).trim(),
      timbradoNumero: String(m.timbradoNumero || safeSource.timbradoNumero || '').trim(),
      timbradoVigenciaInicio: String(
        m.timbradoVigenciaInicio || safeSource.timbradoVigenciaInicio || ''
      ).trim(),
      timbradoVigenciaFin: String(
        m.timbradoVigenciaFin || safeSource.timbradoVigenciaFin || ''
      ).trim(),
    };
  };

  const comercialInicial = esRubroComercial
    ? resolveComercialFields(userData, membreteUsuario)
    : null;

  // Estados Perfil Institucional y Membrete (Escribanía/Abogado mantienen comportamiento intacto; rubros comerciales precargan registro)
  const [nombreNotario, setNombreNotario] = useState(
    esRubroComercial
      ? comercialInicial!.titular
      : tieneMembreteGuardado
        ? limpiarValorEjemplo(membreteUsuario.nombreNotario || userData?.nombreTitular)
        : ''
  );
  const [nombreInstitucion, setNombreInstitucion] = useState(
    esRubroComercial
      ? comercialInicial!.nombreComercial
      : tieneMembreteGuardado
        ? limpiarValorEjemplo(membreteUsuario.nombreEscribania || initialValues.nombreInstitucion)
        : ''
  );
  const [ruc, setRuc] = useState(
    esRubroComercial
      ? comercialInicial!.ruc
      : tieneMembreteGuardado
        ? limpiarValorEjemplo(membreteUsuario.ruc || initialValues.ruc)
        : ''
  );
  const [registroNotarial, setRegistroNotarial] = useState(
    esRubroComercial
      ? comercialInicial!.matriculaProfesional
      : tieneMembreteGuardado
        ? limpiarValorEjemplo(membreteUsuario.registroNotarial || initialValues.registroNotarial)
        : ''
  );
  const [direccion, setDireccion] = useState(
    esRubroComercial
      ? comercialInicial!.direccion
      : tieneMembreteGuardado
        ? limpiarValorEjemplo(membreteUsuario.direccion || userData?.direccion)
        : ''
  );
  const [ciudad, setCiudad] = useState(
    esRubroComercial
      ? comercialInicial!.ciudad
      : tieneMembreteGuardado
        ? limpiarValorEjemplo(membreteUsuario.ciudad || userData?.ciudad || (initialData as any)?.ciudad)
        : ''
  );
  const [telefono, setTelefono] = useState(
    esRubroComercial
      ? comercialInicial!.telefono
      : tieneMembreteGuardado
        ? limpiarValorEjemplo(membreteUsuario.telefono || userData?.telefono)
        : ''
  );
  const [email, setEmail] = useState(
    esRubroComercial
      ? comercialInicial!.email
      : tieneMembreteGuardado
        ? limpiarValorEjemplo(membreteUsuario.email || userData?.correo)
        : ''
  );
  const [timbradoNumero, setTimbradoNumero] = useState(
    esRubroComercial
      ? comercialInicial!.timbradoNumero
      : tieneMembreteGuardado
        ? limpiarValorEjemplo(membreteUsuario.timbradoNumero || userData?.timbradoNumero)
        : ''
  );
  const [timbradoVigenciaInicio, setTimbradoVigenciaInicio] = useState(
    esRubroComercial
      ? comercialInicial!.timbradoVigenciaInicio
      : tieneMembreteGuardado
        ? limpiarValorEjemplo(membreteUsuario.timbradoVigenciaInicio || userData?.timbradoVigenciaInicio)
        : ''
  );
  const [timbradoVigenciaFin, setTimbradoVigenciaFin] = useState(
    esRubroComercial
      ? comercialInicial!.timbradoVigenciaFin
      : tieneMembreteGuardado
        ? limpiarValorEjemplo(membreteUsuario.timbradoVigenciaFin || userData?.timbradoVigenciaFin)
        : ''
  );
  const [connectedWaPhone, setConnectedWaPhone] = useState<string>('');
  const [whatsappSecretaria, setWhatsappSecretaria] = useState(() =>
    esAbogado
      ? loadAbogadoCustomWhatsappSecretaria(
          auth?.currentUser?.uid || userData?.uid || userKey,
          userData,
          effectiveWorkspaceId
        )
      : ''
  );
  const [secretariaSchedule, setSecretariaSchedule] = useState<SecretariaReminderSchedule>(() =>
    esAbogado
      ? loadAbogadoSecretariaSchedule(auth?.currentUser?.uid || userData?.uid || userKey, userData, effectiveWorkspaceId)
      : { ...DEFAULT_SECRETARIA_SCHEDULE }
  );
  const [logoPreview, setLogoPreview] = useState<string | null>(firestoreLogo);

  const waResolution = useMemo(
    () =>
      esAbogado
        ? resolveEffectiveAbogadoWhatsapp({
            uid: auth?.currentUser?.uid || userData?.uid || userKey,
            workspaceId: effectiveWorkspaceId,
            userData,
            currentUser,
            connectedWaPhone,
            customPhoneOverride: whatsappSecretaria,
          })
        : { effectivePhone: '', defaultPhone: '', customPhone: '', source: 'none' as const },
    [esAbogado, userData, currentUser, userKey, effectiveWorkspaceId, connectedWaPhone, whatsappSecretaria]
  );

  useEffect(() => {
    if (!esAbogado) {
      setConnectedWaPhone('');
      return;
    }
    const targetWs = effectiveWorkspaceId || auth?.currentUser?.uid || userData?.uid;
    if (!targetWs) return;
    let active = true;
    void fetchConnectedWorkspaceWhatsApp(targetWs).then((phone) => {
      if (active) setConnectedWaPhone(phone);
    });
    return () => {
      active = false;
    };
  }, [esAbogado, effectiveWorkspaceId, userData?.uid]);

  const uidParaFirestore = auth?.currentUser?.uid || currentUser?.uid || userData?.uid || effectiveWorkspaceId;

  // Sincronizar campos cuando cambia la cuenta activa (userKey) e hidratar desde Firestore para nuevos rubros
  useEffect(() => {
    let isMounted = true;
    const m = cargarMembreteUsuario(userKey);

    if (esRubroComercial) {
      const aplicarHidratacionComercial = (sourceData: any) => {
        if (!isMounted) return;
        const fields = resolveComercialFields(sourceData, m);
        setNombreNotario(fields.titular);
        setNombreInstitucion(fields.nombreComercial);
        setRuc(fields.ruc);
        setRegistroNotarial(fields.matriculaProfesional);
        setDireccion(fields.direccion);
        setCiudad(fields.ciudad);
        setTelefono(fields.telefono);
        setEmail(fields.email);
        setTimbradoNumero(fields.timbradoNumero);
        setTimbradoVigenciaInicio(fields.timbradoVigenciaInicio);
        setTimbradoVigenciaFin(fields.timbradoVigenciaFin);
      };

      aplicarHidratacionComercial(userData);

      if (uidParaFirestore) {
        getDoc(doc(db, 'users', uidParaFirestore))
          .then((snap) => {
            if (!isMounted) return;
            if (snap.exists()) {
              aplicarHidratacionComercial({ ...(userData || {}), ...snap.data() });
            }
          })
          .catch((err) => {
            console.warn('No se pudo leer perfil desde Firestore en Configuración:', err);
          });
      }

      return () => {
        isMounted = false;
      };
    }

    const configurado = Boolean(m.membreteConfigurado || userData?.membreteConfigurado);
    setNombreNotario(configurado ? limpiarValorEjemplo(m.nombreNotario || userData?.nombreTitular) : '');
    setNombreInstitucion(configurado ? limpiarValorEjemplo(m.nombreEscribania || userData?.nombreInstitucion) : '');
    setRuc(configurado ? limpiarValorEjemplo(m.ruc || userData?.ruc) : '');
    setRegistroNotarial(configurado ? limpiarValorEjemplo(m.registroNotarial || userData?.registroNotarial) : '');
    setDireccion(configurado ? limpiarValorEjemplo(m.direccion || userData?.direccion) : '');
    setCiudad(configurado ? limpiarValorEjemplo(m.ciudad || userData?.ciudad) : '');
    setTelefono(configurado ? limpiarValorEjemplo(m.telefono || userData?.telefono) : '');
    setEmail(configurado ? limpiarValorEjemplo(m.email || userData?.correo) : '');
    setTimbradoNumero(configurado ? limpiarValorEjemplo(m.timbradoNumero || userData?.timbradoNumero) : '');
    setTimbradoVigenciaInicio(configurado ? limpiarValorEjemplo(m.timbradoVigenciaInicio || userData?.timbradoVigenciaInicio) : '');
    setTimbradoVigenciaFin(configurado ? limpiarValorEjemplo(m.timbradoVigenciaFin || userData?.timbradoVigenciaFin) : '');
    if (esAbogado) {
      setWhatsappSecretaria(
        loadAbogadoCustomWhatsappSecretaria(
          auth?.currentUser?.uid || userData?.uid || userKey,
          userData,
          effectiveWorkspaceId
        )
      );
      setSecretariaSchedule(
        loadAbogadoSecretariaSchedule(auth?.currentUser?.uid || userData?.uid || userKey, userData, effectiveWorkspaceId)
      );
    }

    return () => {
      isMounted = false;
    };
  }, [userKey, esAbogado, esRubroComercial, esContador, uidParaFirestore]);

  useEffect(() => {
    if (!esAbogado) return;
    const onWaUpdated = (e: any) => {
      if (e?.detail?.phone !== undefined) {
        setWhatsappSecretaria(String(e.detail.phone || ''));
      }
    };
    const onScheduleUpdated = (e: any) => {
      if (e?.detail?.schedule) {
        setSecretariaSchedule(normalizeSecretariaSchedule(e.detail.schedule));
      }
    };
    window.addEventListener('olga_abogado_wa_updated', onWaUpdated);
    window.addEventListener('olga_abogado_schedule_updated', onScheduleUpdated);
    return () => {
      window.removeEventListener('olga_abogado_wa_updated', onWaUpdated);
      window.removeEventListener('olga_abogado_schedule_updated', onScheduleUpdated);
    };
  }, [esAbogado]);

  // Sincronización reactiva del logo directamente desde Firestore (userData)
  useEffect(() => {
    if (userData?.logo_institucional !== undefined) {
      setLogoPreview(userData.logo_institucional);
    } else if (userData?.logoUrl !== undefined) {
      setLogoPreview(userData.logoUrl);
    }
  }, [userData?.logo_institucional, userData?.logoUrl]);

  // Estados Preferencias y Notificaciones (Toggles)
  const [notificacionesVencimiento, setNotificacionesVencimiento] = useState(initialValues.notificacionesVencimiento);
  const [multasMoraAutomatica, setMultasMoraAutomatica] = useState(initialValues.multasMoraAutomatica);
  const [numeracionCorrelativa, setNumeracionCorrelativa] = useState(initialValues.numeracionCorrelativa);

  // Estado del Tema Visual Global (Fondo Blanco vs Modo Oscuro)
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      const storedTheme = localStorage.getItem('olga_theme');
      if (storedTheme) return storedTheme === 'dark';
      const storedFondo = localStorage.getItem('olga_facturacion_fondo_blanco');
      if (storedFondo !== null) return !JSON.parse(storedFondo);
    } catch {}
    return false; // Por defecto Fondo Blanco
  });

  const handleToggleTema = (dark: boolean) => {
    setIsDarkMode(dark);
    try {
      localStorage.setItem('olga_theme', dark ? 'dark' : 'light');
      localStorage.setItem('olga_facturacion_fondo_blanco', JSON.stringify(!dark));
      if (dark) {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
      window.dispatchEvent(
        new CustomEvent('olga_theme_changed', {
          detail: { isDark: dark, modoFondoBlanco: !dark },
        })
      );
    } catch (e) {
      console.warn('Error guardando preferencia de tema:', e);
    }
  };

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDarkMode]);

  useEffect(() => {
    const syncExternalTheme = (e: any) => {
      if (e?.detail?.isDark !== undefined) {
        setIsDarkMode(Boolean(e.detail.isDark));
      } else {
        try {
          setIsDarkMode(localStorage.getItem('olga_theme') === 'dark');
        } catch {}
      }
    };
    window.addEventListener('olga_theme_changed', syncExternalTheme);
    window.addEventListener('storage', syncExternalTheme);
    return () => {
      window.removeEventListener('olga_theme_changed', syncExternalTheme);
      window.removeEventListener('storage', syncExternalTheme);
    };
  }, []);

  // Estados Seguridad y Accesos
  const [autenticacion2FA, setAutenticacion2FA] = useState(initialValues.autenticacion2FA);
  const [modalUsuariosAbierto, setModalUsuariosAbierto] = useState(false);

  // Pagarés activos: estrictamente desde props de la cuenta autenticada (sin fallback global en localStorage)
  const pagaresEfectivos = useMemo(() => {
    if (pagares && Array.isArray(pagares)) {
      return pagares;
    }
    return [];
  }, [pagares]);

  // Mensaje flotante de confirmación de éxito
  const [mensajeExito, setMensajeExito] = useState('');
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const timeoutMensajeRef = useRef<number | null>(null);

  // Estados para Modal de Gestión de Usuarios y Operadores
  const [operadores, setOperadores] = useState<Array<{
    id: string;
    nombre: string;
    email?: string | null;
    telefono?: string | null;
    rol: string;
    estado?: string;
    tenant_id?: string;
    fecha_creacion?: any;
  }>>([]);
  const [nuevoUsuarioNombre, setNuevoUsuarioNombre] = useState('');
  const [nuevoUsuarioContacto, setNuevoUsuarioContacto] = useState('');
  const [isAddingOperador, setIsAddingOperador] = useState(false);
  const [errorOperador, setErrorOperador] = useState('');
  const [enlaceCopiadoId, setEnlaceCopiadoId] = useState<string | null>(null);

  // Diccionario y cálculo de slots según plan del usuario
  const planKey = useMemo(() => {
    const raw = String(userPlan || userData?.planActual || userData?.plan || '').toLowerCase().trim();
    if (raw.includes('full')) return 'full' as const;
    if (raw.includes('empresa')) return 'empresa' as const;
    if (raw.includes('pro')) return 'pro' as const;
    return 'basico' as const;
  }, [userPlan, userData]);

  const isOperador = currentUser?.role === 'operador' || currentUser?.rol === 'operador' || userData?.rol === 'operador' || userData?.role === 'operador';
  const limiteActual = PLAN_LIMITS[planKey] ?? PLAN_LIMITS.basico;
  const slotsOcupados = operadores.length + 1;
  const slotsLibres = Math.max(0, limiteActual - slotsOcupados);

  const currentUserId = auth.currentUser?.uid || userData?.uid || userData?.id;

  // Fase 3: Lectura Inicial (Fetch de Datos en Vivo con prevención de bucles infinitos)
  useEffect(() => {
    if (!currentUserId || isOperador) return;
    let isMounted = true;

    const fetchOperadores = async () => {
      try {
        const q = query(
          collection(db, 'operadores_invitados'),
          where('tenant_id', '==', currentUserId)
        );
        const snapshot = await getDocs(q);
        if (!isMounted) return;

        const lista = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...(docSnap.data() as any)
        }));

        setOperadores(lista);
      } catch (err) {
        console.error('Error al cargar operadores de Firestore:', err);
      }
    };

    fetchOperadores();

    return () => {
      isMounted = false;
    };
  }, [currentUserId]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // MIGRACIÓN A LA NUBE: Guardar imagen directamente en Firestore (users/{workspaceId}.logo_institucional)
  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      try {
        const webpBase64 = await comprimirImagenWebP(file, 400);
        setLogoPreview(webpBase64);

        if (effectiveWorkspaceId) {
          await setDoc(doc(db, 'users', effectiveWorkspaceId), {
            logo_institucional: webpBase64
          }, { merge: true });
        }

        // Purgar inmediatamente cualquier residuo de logo en localStorage
        try {
          const stored = localStorage.getItem(STORAGE_KEY);
          if (stored) {
            const parsed = JSON.parse(stored);
            delete parsed.logoUrl;
            delete parsed.logo_institucional;
            localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
          }
        } catch {}

        mostrarMensajeExito('Insignia institucional guardada en la nube (Firestore) y sincronizada.');
      } catch (err) {
        console.error('Error al procesar y subir la imagen:', err);
        mostrarMensajeExito('Error al procesar la imagen del logo.');
      }
    }
  };

  const handleRemoverLogo = async () => {
    setLogoPreview(null);
    if (fileInputRef.current) fileInputRef.current.value = '';

    if (effectiveWorkspaceId) {
      try {
        await setDoc(doc(db, 'users', effectiveWorkspaceId), {
          logo_institucional: null
        }, { merge: true });
      } catch (err) {
        console.error('Error al remover logo en Firestore:', err);
      }
    }

    // Purgar residuo de localStorage
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        delete parsed.logoUrl;
        delete parsed.logo_institucional;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      }
    } catch {}

    mostrarMensajeExito('Insignia institucional removida de la nube.');
  };

  // Función principal para persistir preferencias no-sensibles en localStorage (sin el logo)
  const guardarYNotificar = (
    overrides?: Partial<ConfiguracionInstitucionalData>,
    mensajeFeedback?: string
  ) => {
    const dataToSave: ConfiguracionInstitucionalData = {
      nombreInstitucion: overrides?.nombreInstitucion ?? nombreInstitucion,
      nombreNotario: overrides?.nombreNotario ?? nombreNotario,
      ruc: overrides?.ruc ?? ruc,
      registroNotarial: overrides?.registroNotarial ?? registroNotarial,
      direccion: overrides?.direccion ?? direccion,
      ciudad: overrides?.ciudad ?? ciudad,
      telefono: overrides?.telefono ?? telefono,
      email: overrides?.email ?? email,
      timbradoNumero: overrides?.timbradoNumero ?? timbradoNumero,
      timbradoVigenciaInicio: overrides?.timbradoVigenciaInicio ?? timbradoVigenciaInicio,
      timbradoVigenciaFin: overrides?.timbradoVigenciaFin ?? timbradoVigenciaFin,
      logoUrl: null, // ELIMINADO de localStorage para prevenir fugas de estado entre sesiones
      notificacionesVencimiento: overrides?.notificacionesVencimiento ?? notificacionesVencimiento,
      multasMoraAutomatica: overrides?.multasMoraAutomatica ?? multasMoraAutomatica,
      numeracionCorrelativa: overrides?.numeracionCorrelativa ?? numeracionCorrelativa,
      autenticacion2FA: overrides?.autenticacion2FA ?? autenticacion2FA
    };

    try {
      localStorage.setItem(userScopedStorageKey, JSON.stringify(dataToSave));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(dataToSave));
      window.dispatchEvent(new CustomEvent('olga_config_updated', { detail: dataToSave }));
    } catch (err) {
      console.error('Error guardando en localStorage:', err);
    }

    if (onConfigUpdate) {
      onConfigUpdate(dataToSave);
    }

    mostrarMensajeExito(mensajeFeedback || '¡Cambios guardados exitosamente!');
  };

  const mostrarMensajeExito = (texto: string) => {
    setMensajeExito(texto);
    if (timeoutMensajeRef.current) {
      window.clearTimeout(timeoutMensajeRef.current);
    }
    timeoutMensajeRef.current = window.setTimeout(() => {
      setMensajeExito('');
    }, 4000);
  };

  const handleGuardarPerfil = async (e: React.FormEvent) => {
    e.preventDefault();

    // 1. Guardar membrete multi-usuario aislado por ID en localStorage
    const nuevoMembrete: MembreteEscribaniaConfig = {
      nombreNotario,
      registroNotarial,
      nombreEscribania: nombreInstitucion,
      direccion,
      ciudad,
      telefono,
      email,
      ruc,
      timbradoNumero,
      timbradoVigenciaInicio,
      timbradoVigenciaFin,
      logoUrl: logoPreview || null,
      membreteConfigurado: true,
    };
    guardarMembreteUsuario(nuevoMembrete, userKey);

    const normalizedScheduleForSave = esAbogado
      ? normalizeSecretariaSchedule({
          ...secretariaSchedule,
          updatedAt: new Date().toISOString(),
        })
      : null;

    if (esAbogado && normalizedScheduleForSave) {
      const normalizedWa = whatsappSecretaria.trim()
        ? normalizeAbogadoWhatsAppPhone(whatsappSecretaria)
        : '';
      await saveAbogadoWhatsappSecretaria({
        uid: currentUserId || userData?.uid,
        workspaceId: effectiveWorkspaceId,
        phone: normalizedWa,
      });
      await saveAbogadoSecretariaSchedule({
        uid: currentUserId || userData?.uid,
        workspaceId: effectiveWorkspaceId,
        schedule: normalizedScheduleForSave,
      });
    }

    // 2. Persistir en Firestore estrictamente con updateDoc y mutación parcial
    if (effectiveWorkspaceId) {
      const userRef = doc(db, 'users', effectiveWorkspaceId);
      const waPayload =
        esAbogado && normalizedScheduleForSave
          ? {
              whatsappSecretaria: whatsappSecretaria.trim()
                ? normalizeAbogadoWhatsAppPhone(whatsappSecretaria)
                : '',
              secretariaOlgaSchedule: normalizedScheduleForSave,
              frecuenciaDias: normalizedScheduleForSave.frecuenciaDias,
              horaEnvio: normalizedScheduleForSave.horaEnvio,
              incluirSabado: normalizedScheduleForSave.incluirSabado,
              incluirDomingo: normalizedScheduleForSave.incluirDomingo,
              recordatorioActivo: normalizedScheduleForSave.recordatorioActivo,
            }
          : {};
      const comercialPayload = esRubroComercial
        ? {
            titular: nombreNotario,
            nombreComercial: nombreInstitucion,
            nombreEscribania: nombreInstitucion,
            nombre: nombreInstitucion || nombreNotario,
            domicilio: direccion,
            whatsapp: telefono,
            ...(esContador ? { matriculaProfesional: registroNotarial } : {}),
          }
        : {};
      try {

        // Mutación Parcial Exclusiva: solo las propiedades correspondientes al membrete (y campos estándar en rubros comerciales)
        await updateDoc(userRef, {
          razonSocial: nombreInstitucion,
          nombreInstitucion,
          nombreTitular: nombreNotario,
          registroNotarial,
          ruc,
          direccion,
          ciudad,
          telefono,
          correo: email,
          email,
          timbradoNumero,
          timbradoVigenciaInicio,
          timbradoVigenciaFin,
          logo_institucional: logoPreview || null,
          membreteConfigurado: true,
          ...comercialPayload,
          ...waPayload,
        });
      } catch (err: any) {
        // En caso de no existir el documento, se inicializa sin alterar campos de plan o roles
        if (err?.code === 'not-found') {
          await setDoc(userRef, {
            razonSocial: nombreInstitucion,
            nombreInstitucion,
            nombreTitular: nombreNotario,
            registroNotarial,
            ruc,
            direccion,
            ciudad,
            telefono,
            correo: email,
            email,
            timbradoNumero,
            timbradoVigenciaInicio,
            timbradoVigenciaFin,
            logo_institucional: logoPreview || null,
            membreteConfigurado: true,
            ...comercialPayload,
            ...waPayload,
          }, { merge: true });
        } else {
          console.error('Error guardando membrete institucional en Firestore:', err);
        }
      }
    }

    guardarYNotificar(undefined, '¡Membrete institucional y configuración guardados exitosamente!');
    setSaveSuccess('¡Membrete institucional guardado correctamente!');
    setTimeout(() => setSaveSuccess(null), 3500);
  };

  // Fase 2: Lógica de Invitación Segura de Operadores (Soporte Email / Celular PY)
  const handleAddOperador = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorOperador('');

    const nombreLimpio = nuevoUsuarioNombre.trim();
    const contactoLimpio = nuevoUsuarioContacto.trim();

    // 1. Validación Básica
    if (!nombreLimpio || !contactoLimpio) {
      setErrorOperador('Por favor complete todos los campos obligatorios.');
      return;
    }

    // Validación Dual: Correo Electrónico O Celular Paraguayo (09XXXXXXXX)
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const isEmail = emailRegex.test(contactoLimpio.toLowerCase());

    const digitsOnly = contactoLimpio.replace(/\D/g, '');
    const isParaguayPhone = /^09\d{8}$/.test(digitsOnly);

    if (!isEmail && !isParaguayPhone) {
      setErrorOperador('Ingrese un correo válido o un número de celular de Paraguay válido (10 dígitos comenzando con 09, ej: 0983 123 456).');
      return;
    }

    // 2. Doble Validación de Seguridad (Límite según plan)
    if ((operadores.length + 1) >= limiteActual) {
      setErrorOperador(
        `Límite de ${limiteActual} slots alcanzado para su plan (${
          esSectorPublicoBeta ? 'incluye al Funcionario Responsable' : 'incluye al Escribano Titular'
        }).`
      );
      return;
    }

    setIsAddingOperador(true);

    try {
      // 3. Registro Dinámico en Base de Datos (colección operadores_invitados)
      const tenantId = userData?.uid || userData?.id || auth.currentUser?.uid || 'titular-principal';
      const docData: any = {
        nombre: nombreLimpio,
        tenant_id: tenantId,
        rol: 'operador',
        estado: 'pendiente',
        fecha_creacion: serverTimestamp()
      };

      if (isEmail) {
        docData.email = contactoLimpio.toLowerCase();
      } else {
        docData.telefono = digitsOnly;
      }

      const docRef = await addDoc(collection(db, 'operadores_invitados'), docData);

      // 4. Actualización Optimista de la Interfaz
      const nuevoOperador = {
        id: docRef.id,
        nombre: docData.nombre,
        email: isEmail ? docData.email : null,
        telefono: !isEmail ? docData.telefono : null,
        tenant_id: tenantId,
        rol: 'operador',
        estado: 'pendiente',
        fecha_creacion: new Date().toISOString()
      };

      setOperadores(prev => [...prev, nuevoOperador]);

      // 5. Limpieza y notificación de éxito
      setNuevoUsuarioNombre('');
      setNuevoUsuarioContacto('');
      setErrorOperador('');
      mostrarMensajeExito(`Invitación registrada exitosamente para ${isEmail ? docData.email : docData.telefono}.`);
    } catch (err: any) {
      console.error('Error registrando operador en Firestore:', err);
      // Fallback optimista local
      const fallbackId = 'op-' + Date.now();
      const tenantId = userData?.uid || userData?.id || auth.currentUser?.uid || 'titular-principal';
      setOperadores(prev => [...prev, {
        id: fallbackId,
        nombre: nombreLimpio,
        email: isEmail ? contactoLimpio.toLowerCase() : null,
        telefono: !isEmail ? digitsOnly : null,
        tenant_id: tenantId,
        rol: 'operador',
        estado: 'pendiente'
      }]);
      setNuevoUsuarioNombre('');
      setNuevoUsuarioContacto('');
      mostrarMensajeExito(`Operador "${nombreLimpio}" incorporado al equipo.`);
    } finally {
      setIsAddingOperador(false);
    }
  };

  // Fase 3: Lógica de Eliminación (Revocar y Liberar Slot)
  const handleDeleteOperador = async (docId: string) => {
    if (!docId) return;

    try {
      if (db && !docId.startsWith('mock-') && !docId.startsWith('op-')) {
        await deleteDoc(doc(db, 'operadores_invitados', docId));
      }

      // Actualización optimista inmediata en el estado local para liberar el slot
      setOperadores(prev => prev.filter(op => op.id !== docId));
      mostrarMensajeExito('Operador revocado con éxito. Slot liberado.');
    } catch (err) {
      console.error('Error eliminando operador de Firestore:', err);
      setOperadores(prev => prev.filter(op => op.id !== docId));
      mostrarMensajeExito('Operador removido del equipo.');
    }
  };

  // Fase 4: Auxiliares para acciones de compartir invitación (WhatsApp, Correo y Enlace)
  const formatearTelefonoWhatsApp = (tel?: string | null) => {
    if (!tel) return '';
    const digits = tel.replace(/\D/g, '');
    if (digits.startsWith('595')) return digits;
    if (digits.startsWith('0')) return '595' + digits.substring(1);
    return '595' + digits;
  };

  const handleCopiarEnlace = (docId: string, link: string) => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(link).catch(() => {});
    }
    setEnlaceCopiadoId(docId);
    mostrarMensajeExito('Enlace copiado');
    setTimeout(() => {
      setEnlaceCopiadoId(null);
    }, 2500);
  };

  return (
    <div className="space-y-5 md:space-y-6 w-full max-w-6xl mx-auto p-0 md:p-6 bg-transparent min-h-screen transition-colors duration-200 overflow-x-hidden">
      {/* Cabecera Principal */}
      <div className="bg-white dark:bg-[#121824]/90 border border-slate-200 dark:border-slate-800 rounded-xl px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 w-full min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg p-2 shrink-0">
            <Settings className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight truncate">
              Configuración del Sistema
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              Parámetros institucionales, sincronización en tiempo real y directivas de seguridad.
            </p>
          </div>
        </div>
        {!esSectorPublicoBeta && !esMinisterioPublico && (
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
              {pagaresEfectivos.length} Pagarés Monitoreados
            </span>
          </div>
        )}
      </div>

      {/* Cartel de Advertencia Reglamentaria */}
      <div className="p-4 bg-white dark:bg-[#121824]/90 dark:backdrop-blur-xl dark:border dark:border-slate-800/80 dark:shadow-[0_8px_30px_rgb(0,0,0,0.4)] dark:rounded-2xl border border-slate-200 rounded-xl flex items-start gap-3 shadow-sm">
        <AlertCircle className="w-5 h-5 text-[#FF3131] shrink-0 mt-0.5" />
        <div className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          <strong className="text-slate-900 dark:text-slate-100 block mb-0.5">
            {esMinisterioPublico
              ? 'Aviso Fiscal de Resguardo y Validación Institucional:'
              : esSectorPublicoBeta
                ? 'Aviso de Resguardo y Validación Institucional:'
                : esRubroComercial
                  ? 'Aviso de Resguardo y Validación:'
                  : 'Aviso Notarial de Resguardo y Validación:'}
          </strong>
          {esMinisterioPublico ? (
            <>
              Todo escrito, dictamen o actuación generada por la plataforma constituye un borrador técnico. Su validez procesal y administrativa requiere la revisión, firma y sello de la autoridad fiscal competente.
            </>
          ) : esSectorPublicoBeta ? (
            <>
              Todo documento, legajo o solicitud generado por la plataforma constituye un borrador técnico. Su validez administrativa y legal requiere la revisión, firma y sello de la autoridad o funcionario responsable.
            </>
          ) : esRubroComercial ? (
            <>
              Todo documento, pagaré o instrumento generado por la plataforma constituye un borrador técnico editable. Su validez comercial y administrativa requiere la revisión y autorización del <strong className="dark:text-slate-200">Titular o Responsable autorizado</strong>.
            </>
          ) : (
            <>
              Todo documento, pagaré o instrumento generado por la plataforma constituye un borrador técnico avanzado. Su validez legal y administrativa plena requiere la revisión, autorización y sello protocolar del <strong className="dark:text-slate-200">Escribano Titular</strong>.
            </>
          )}
        </div>
      </div>

      {/* Banner / Mensaje Flotante de Éxito de Persistencia */}
      {saveSuccess && (
        <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[200] bg-emerald-50 text-emerald-800 border border-emerald-200 px-5 py-4 rounded-2xl shadow-2xl flex items-center justify-between gap-4 animate-in fade-in zoom-in duration-300 w-[calc(100%-2rem)] max-w-md">
          <div className="flex items-center gap-3">
            <div className="w-6 h-6 rounded-full bg-emerald-600 flex items-center justify-center text-white shrink-0">
              <Check className="w-4 h-4 stroke-[3]" />
            </div>
            <span className="text-sm font-bold tracking-wide">{saveSuccess}</span>
          </div>
          <button 
            type="button" 
            onClick={() => setSaveSuccess(null)} 
            className="text-emerald-700 hover:text-emerald-900 p-1 rounded-lg hover:bg-emerald-100/50 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      )}

      {/* Banner / Mensaje Flotante de Éxito de Persistencia */}
      {mensajeExito && (
        <div className="p-4 bg-slate-900 text-white border border-slate-700 rounded-xl flex items-center justify-between text-xs font-bold shadow-xl animate-fade-in">
          <div className="flex items-center gap-2.5">
            <div className="w-5 h-5 rounded-full bg-[#FF3131] flex items-center justify-center text-white shrink-0">
              <Check className="w-3.5 h-3.5 stroke-[3]" />
            </div>
            <span className="tracking-wide">{mensajeExito}</span>
          </div>
          <button 
            type="button" 
            onClick={() => setMensajeExito('')} 
            className="text-slate-400 hover:text-white p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Banner Informativo de Entorno de Operador Notarial */}
      {isOperador && (
        <div className="bg-white dark:bg-[#121824]/90 dark:backdrop-blur-xl dark:border dark:border-slate-800/80 dark:shadow-[0_8px_30px_rgb(0,0,0,0.4)] dark:rounded-2xl p-4 md:p-6 rounded-2xl border border-slate-200 shadow-sm flex items-start gap-4 w-full min-w-0">
          <div className="p-3 bg-slate-900 text-white rounded-xl shrink-0 mt-0.5">
            <Building className="w-5 h-5 text-[#FF3131]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {esMinisterioPublico ? 'Entorno de Operador Fiscal' : esSectorPublicoBeta ? 'Entorno de Operador Institucional' : 'Entorno de Operador Notarial'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed break-words">
              {esMinisterioPublico
                ? 'Estás conectado como operador fiscal bajo el membrete oficial del Ministerio Público. Los ajustes de membrete institucional, suscripción y administración de equipo están centralizados bajo la supervisión del Titular.'
                : esSectorPublicoBeta
                  ? 'Estás conectado como operador institucional bajo el membrete oficial del Funcionario Responsable / Encargado UOC. Los ajustes de membrete institucional, suscripción y administración de equipo están centralizados bajo la supervisión del Titular.'
                  : 'Estás conectado como operador notarial bajo el membrete oficial del Escribano Titular. Los ajustes de membrete institucional, facturación y administración de equipo están centralizados bajo la supervisión del Titular.'}
            </p>
          </div>
        </div>
      )}

      {/* Tarjeta 1: Perfil Institucional / Configuración de Membrete (Oculto para operadores) */}
      {currentUser?.role !== 'operador' && !isOperador && (
        <div className="bg-white dark:bg-[#121824]/90 dark:backdrop-blur-xl dark:border dark:border-slate-800/80 dark:shadow-[0_8px_30px_rgb(0,0,0,0.4)] dark:rounded-2xl p-4 md:p-8 rounded-2xl border border-slate-200 shadow-sm space-y-6 w-full min-w-0 overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 bg-slate-100 dark:bg-slate-800/80 rounded-xl text-slate-900 dark:text-slate-100 shrink-0">
              <Building className="w-5 h-5 text-[#FF3131]" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base md:text-lg font-bold text-slate-900 dark:text-slate-100 break-words">Perfil Institucional</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
                {esMinisterioPublico
                  ? 'Datos institucionales, membrete fiscal e identidad visual de la unidad o fiscalía'
                  : esSectorPublicoBeta
                    ? 'Datos institucionales, membrete oficial e identidad visual de la dependencia'
                    : esRubroComercial
                      ? 'Datos públicos, membrete comercial e identidad visual para todo el sistema'
                      : 'Datos públicos, membrete protocolar e identidad visual para todo el sistema'}
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleGuardarPerfil} className="space-y-6 w-full min-w-0">
          <div className="flex flex-col md:flex-row items-center gap-5 md:gap-6 p-4 md:p-5 bg-slate-50 dark:bg-[#0B0F17]/80 rounded-2xl border border-slate-200 dark:border-slate-800 w-full min-w-0">
            {/* Círculo grande placeholder para el logo */}
            <div className="relative group shrink-0">
              <div className="w-28 h-28 rounded-full border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center overflow-hidden shadow-inner">
                {logoPreview ? (
                  <img src={logoPreview} alt={esSectorPublicoBeta || esMinisterioPublico ? 'Logo Institucional' : 'Logo Notaría'} className="w-full h-full object-cover" />
                ) : (
                  <div className="flex flex-col items-center justify-center text-slate-400 p-2 text-center">
                    <Building className="w-8 h-8 mb-1 text-slate-400" />
                    <span className="text-[10px] font-bold uppercase tracking-wider">O.L.G.A.</span>
                  </div>
                )}
              </div>
            </div>

            {/* Controles para subir logo */}
            <div className="space-y-2 text-center md:text-left flex-grow">
              <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">Insignia o Logotipo Oficial</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
                Se guardará directamente en su cuenta en la nube (Firestore) y se sincronizará automáticamente con el encabezado y panel lateral de la aplicación.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1 justify-center md:justify-start">
                <input 
                  type="file" 
                  ref={fileInputRef} 
                  onChange={handleLogoUpload} 
                  accept="image/*" 
                  className="hidden" 
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className={`px-4 py-2.5 rounded-xl font-semibold text-xs uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer ${
                    isFull
                      ? 'bg-slate-900 hover:bg-slate-800 text-amber-300 border border-amber-500/30 shadow-[0_4px_14px_rgba(0,0,0,0.1)]'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 shadow-sm'
                  }`}
                >
                  <Upload className={`w-3.5 h-3.5 ${isFull ? 'text-amber-400' : 'text-slate-300'}`} />
                  <span>Subir Logo</span>
                </button>
                {logoPreview && (
                  <button
                    type="button"
                    onClick={handleRemoverLogo}
                    className="px-3 py-2 bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-red-500" />
                    <span>Quitar</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Campos de Membrete Notarial y Datos Fiscales */}
          <div className="space-y-5">
            {/* Grupo 1: Datos Principales */}
            <div className="min-w-0">
              <h5 className="text-[11px] font-black uppercase text-slate-400 dark:text-slate-400 tracking-wider mb-2.5 flex items-center gap-1.5">
                <Building className="w-3.5 h-3.5 text-[#FF3131] shrink-0" />
                <span>
                  {esMinisterioPublico
                    ? 'Identificación Institucional y Unidad Fiscal'
                    : esSectorPublicoBeta
                      ? 'Identificación Institucional y UOC'
                      : esAbogado
                        ? 'Identificación Profesional y Estudio Jurídico'
                        : esPlayero
                          ? 'Identificación Comercial de la Playa de Vehículos'
                          : esInmobiliario
                            ? 'Identificación Comercial de la Inmobiliaria'
                            : esContador
                              ? 'Identificación Profesional del Estudio Contable'
                              : 'Identificación Notarial e Institucional'}
                </span>
              </h5>
              <div className={`grid grid-cols-1 md:grid-cols-2 ${esPlayero || esInmobiliario ? 'lg:grid-cols-2' : 'lg:grid-cols-3'} gap-4 min-w-0`}>
                <div className="min-w-0">
                  <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1.5 w-full min-w-0">
                    {esMinisterioPublico
                      ? 'Agente Fiscal / Responsable *'
                      : esSectorPublicoBeta
                        ? 'Funcionario Responsable / Encargado UOC *'
                        : esAbogado
                          ? 'Abogado Titular *'
                          : esPlayero
                            ? 'Titular / Responsable Comercial *'
                            : esInmobiliario
                              ? 'Broker / Titular Responsable *'
                              : esContador
                                ? 'Contador Público / Titular *'
                                : 'Notario / Escribano Titular *'}
                  </label>
                  <input
                    type="text"
                    value={nombreNotario}
                    onChange={(e) => setNombreNotario(e.target.value)}
                    placeholder={
                      esMinisterioPublico
                        ? 'Ej. Abg. Carlos Mendoza'
                        : esSectorPublicoBeta
                          ? 'Ej. Fernando Ayala'
                          : esAbogado
                            ? 'Ej. Abg. Juan Pérez'
                            : esPlayero
                              ? 'Ej. Carlos Gómez'
                              : esInmobiliario
                                ? 'Ej. María López'
                                : esContador
                                  ? 'Ej. Lic. Roberto Ramírez'
                                  : 'Ej. Esc. Sandra Molinas'
                    }
                    className="w-full min-w-0 bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700/80 focus:border-[#FF3131] focus:placeholder-transparent rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 placeholder:font-normal placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors"
                  />
                </div>

                {!esPlayero && !esInmobiliario && (
                  <div className="min-w-0">
                    <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1.5 w-full min-w-0">
                      {esMinisterioPublico
                        ? 'Unidad Fiscal / Dependencia'
                        : esSectorPublicoBeta
                          ? 'Cargo / Dependencia / UOC'
                          : esAbogado
                            ? 'Matrícula CSJ de Abogado *'
                            : esContador
                              ? 'Matrícula Profesional (Opcional)'
                              : 'N° de Registro Notarial *'}
                    </label>
                    <input
                      type="text"
                      value={registroNotarial}
                      onChange={(e) => setRegistroNotarial(e.target.value)}
                      placeholder={
                        esMinisterioPublico
                          ? 'Ej. Unidad Penal Nº 4'
                          : esSectorPublicoBeta
                            ? 'Ej. Unidad Operativa de Contrataciones (UOC)'
                            : esAbogado
                              ? 'Ej. Mat. CSJ Nº 14.520'
                              : esContador
                                ? 'Ej. Mat. CCP Nº 4.520'
                                : 'Ej. Reg. Nº 1.292'
                      }
                      className={`w-full min-w-0 bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700/80 focus:border-[#FF3131] focus:placeholder-transparent rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 placeholder:font-normal placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors${esSectorPublicoBeta || esMinisterioPublico ? '' : ' font-mono'}`}
                    />
                  </div>
                )}

                <div className={`min-w-0 ${esPlayero || esInmobiliario ? '' : 'md:col-span-2 lg:col-span-1'}`}>
                  <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1.5 w-full min-w-0">
                    {esMinisterioPublico
                      ? 'Fiscalía / Ministerio Público *'
                      : esSectorPublicoBeta
                        ? 'Institución / Ministerio *'
                        : esAbogado
                          ? 'Nombre del Estudio Jurídico *'
                          : esPlayero
                            ? 'Nombre de la Playa / Razón Social *'
                            : esInmobiliario
                              ? 'Nombre de la Inmobiliaria / Broker *'
                              : esContador
                                ? 'Nombre del Estudio Contable *'
                                : 'Firma / Nombre de Escribanía *'}
                  </label>
                  <input
                    type="text"
                    value={nombreInstitucion}
                    onChange={(e) => setNombreInstitucion(e.target.value)}
                    placeholder={
                      esMinisterioPublico
                        ? 'Ej. Ministerio Público - Fiscalía Penal'
                        : esSectorPublicoBeta
                          ? 'Ej. Ministerio de la Niñez y la Adolescencia (MINNA)'
                          : esAbogado
                            ? 'Ej. Estudio Jurídico Pérez & Asociados'
                            : esPlayero
                              ? 'Ej. Automotores del Este S.A.'
                              : esInmobiliario
                                ? 'Ej. Inmobiliaria Horizonte'
                                : esContador
                                  ? 'Ej. Estudio Contable Ramírez & Asociados'
                                  : 'Ej. Escribanía Molinas & Asociados'
                    }
                    className="w-full min-w-0 bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700/80 focus:border-[#FF3131] focus:placeholder-transparent rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 placeholder:font-normal placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors"
                  />
                </div>
              </div>
            </div>

            {/* Grupo 2: Ubicación y Contacto */}
            <div className="min-w-0">
              <h5 className="text-[11px] font-black uppercase text-slate-400 dark:text-slate-400 tracking-wider mb-2.5 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <span>Ubicación y Canales de Contacto</span>
              </h5>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 min-w-0">
                <div className="min-w-0">
                  <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1.5 w-full min-w-0">
                    {esSectorPublicoBeta || esMinisterioPublico ? 'Dirección de la Sede / Institución' : 'Dirección Comercial / Sede *'}
                  </label>
                  <input
                    type="text"
                    value={direccion}
                    onChange={(e) => setDireccion(e.target.value)}
                    placeholder={esSectorPublicoBeta || esMinisterioPublico ? 'Ej. Chile Nº 1090 e/ Jejuí' : 'Ej. Avda. Carlos A. López 450'}
                    className="w-full min-w-0 bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700/80 focus:border-[#FF3131] focus:placeholder-transparent rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 placeholder:font-normal placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1.5 w-full min-w-0">
                    Ciudad *
                  </label>
                  <input
                    type="text"
                    value={ciudad}
                    onChange={(e) => setCiudad(e.target.value)}
                    placeholder="Ej. Asunción, Hernandarias, etc."
                    className="w-full min-w-0 bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700/80 focus:border-[#FF3131] focus:placeholder-transparent rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 placeholder:font-normal placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1.5 w-full min-w-0">
                    Teléfono / Celular *
                  </label>
                  <input
                    type="text"
                    value={telefono}
                    onChange={(e) => setTelefono(e.target.value)}
                    placeholder="Ej. +595 21 445 000 / 0981 123 456"
                    className="w-full min-w-0 bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700/80 focus:border-[#FF3131] focus:placeholder-transparent rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 placeholder:font-normal placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors"
                  />
                </div>

                <div className="min-w-0">
                  <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1.5 w-full min-w-0">
                    {esSectorPublicoBeta || esMinisterioPublico
                      ? 'Correo Electrónico Institucional'
                      : esAbogado
                        ? 'Correo Electrónico Profesional *'
                        : esPlayero || esInmobiliario
                          ? 'Correo Electrónico Comercial *'
                          : esContador
                            ? 'Correo Electrónico Profesional *'
                            : 'Correo Electrónico Notarial *'}
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={
                      esMinisterioPublico
                        ? 'Ej. fiscalia@ministeriopublico.gov.py'
                        : esSectorPublicoBeta
                          ? 'Ej. uoc@minna.gov.py'
                          : esAbogado
                            ? 'Ej. estudio@abogados.com.py'
                            : esPlayero
                              ? 'Ej. ventas@automotores.com.py'
                              : esInmobiliario
                                ? 'Ej. contacto@inmobiliaria.com.py'
                                : esContador
                                  ? 'Ej. estudio@contadores.com.py'
                                  : 'Ej. notaria@olgatech.com.py'
                    }
                    className="w-full min-w-0 bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700/80 focus:border-[#FF3131] focus:placeholder-transparent rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 placeholder:font-normal placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors"
                  />
                </div>
              </div>

              {esAbogado && (
                <div className="mt-4 p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-emerald-200/70 dark:border-emerald-800/50">
                    <div>
                      <span className="block text-xs font-black uppercase text-emerald-900 dark:text-emerald-200 tracking-wider">
                        Secretaría O.L.G.A. • Autoenvío WhatsApp
                      </span>
                      <span className="text-[11px] text-slate-600 dark:text-slate-400">
                        {waResolution.effectivePhone
                          ? waResolution.source === 'custom'
                            ? `Enviando a otro número: ${formatAbogadoWhatsAppDisplay(waResolution.effectivePhone)}`
                            : waResolution.source === 'connected'
                              ? `Usando automáticamente tu WhatsApp vinculado: ${formatAbogadoWhatsAppDisplay(waResolution.effectivePhone)}`
                              : `Usando tu teléfono de perfil: ${formatAbogadoWhatsAppDisplay(waResolution.effectivePhone)}`
                          : 'Vinculá tu WhatsApp o ingresá un número alternativo abajo.'}
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={secretariaSchedule.recordatorioActivo}
                      onClick={() =>
                        setSecretariaSchedule((prev) => ({
                          ...prev,
                          recordatorioActivo: !prev.recordatorioActivo,
                        }))
                      }
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-black uppercase tracking-wider border transition-colors cursor-pointer ${
                        secretariaSchedule.recordatorioActivo
                          ? 'bg-emerald-600 text-white border-emerald-500'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          secretariaSchedule.recordatorioActivo ? 'bg-white' : 'bg-slate-400'
                        }`}
                      />
                      <span>
                        {secretariaSchedule.recordatorioActivo
                          ? 'Secretaría O.L.G.A. Activa'
                          : 'Secretaría Inactiva'}
                      </span>
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase text-emerald-800 dark:text-emerald-300 tracking-wider mb-1.5">
                      Recibir avisos en otro número (opcional)
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="tel"
                        value={whatsappSecretaria}
                        onChange={(e) => setWhatsappSecretaria(e.target.value)}
                        placeholder={
                          waResolution.defaultPhone
                            ? `Dejá vacío para usar ${formatAbogadoWhatsAppDisplay(waResolution.defaultPhone)}`
                            : 'Ej. 0981 123 456 o +595 981 123 456'
                        }
                        className="w-full md:max-w-md bg-white dark:bg-[#0B0F17] border border-emerald-300 dark:border-emerald-700/80 focus:border-emerald-500 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 placeholder:font-normal placeholder:text-slate-400 outline-none transition-colors"
                      />
                      {whatsappSecretaria.trim() && waResolution.defaultPhone && (
                        <button
                          type="button"
                          onClick={() => setWhatsappSecretaria('')}
                          className="px-3 py-2 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-xs font-bold cursor-pointer"
                        >
                          Usar vinculado
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                      Si ya tienes un número vinculado, O.L.G.A. lo usa automáticamente; completá este campo solo si querés recibir el parte en un número distinto.
                    </p>
                  </div>

                  <div className="pt-3 border-t border-emerald-200/80 dark:border-emerald-800/50 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black uppercase tracking-wider text-emerald-900 dark:text-emerald-200">
                        Programación de recordatorios automáticos
                      </span>
                      <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        {formatSecretariaScheduleSummary(secretariaSchedule)}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1">
                          Frecuencia (días)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          value={secretariaSchedule.frecuenciaDias}
                          onChange={(e) =>
                            setSecretariaSchedule((prev) => ({
                              ...prev,
                              frecuenciaDias: sanitizeFrecuenciaDias(e.target.value),
                            }))
                          }
                          className="w-full bg-white dark:bg-[#0B0F17] border border-emerald-300 dark:border-emerald-700/80 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100 outline-none transition-colors"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1">
                          Hora de envío (HH:mm)
                        </label>
                        <input
                          type="time"
                          value={secretariaSchedule.horaEnvio}
                          onChange={(e) =>
                            setSecretariaSchedule((prev) => ({
                              ...prev,
                              horaEnvio: sanitizeHoraEnvio(e.target.value),
                            }))
                          }
                          className="w-full bg-white dark:bg-[#0B0F17] border border-emerald-300 dark:border-emerald-700/80 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100 outline-none transition-colors"
                        />
                      </div>

                      <div className="flex flex-col justify-end gap-1.5">
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={secretariaSchedule.incluirSabado}
                            onChange={(e) =>
                              setSecretariaSchedule((prev) => ({
                                ...prev,
                                incluirSabado: e.target.checked,
                              }))
                            }
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          <span>Notificar los sábados</span>
                        </label>
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={secretariaSchedule.incluirDomingo}
                            onChange={(e) =>
                              setSecretariaSchedule((prev) => ({
                                ...prev,
                                incluirDomingo: e.target.checked,
                              }))
                            }
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          <span>Notificar los domingos</span>
                        </label>
                      </div>

                      <div className="flex flex-col justify-end">
                        <label className="inline-flex items-center gap-2 text-xs font-bold text-emerald-900 dark:text-emerald-200 cursor-pointer bg-white dark:bg-[#0B0F17] border border-emerald-300 dark:border-emerald-700/80 rounded-xl px-3 py-2">
                          <input
                            type="checkbox"
                            checked={secretariaSchedule.recordatorioActivo}
                            onChange={(e) =>
                              setSecretariaSchedule((prev) => ({
                                ...prev,
                                recordatorioActivo: e.target.checked,
                              }))
                            }
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          <span>Recordatorio activo</span>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Grupo 3: Datos de Facturación y Timbrado Fiscal */}
            <div className="bg-slate-50 dark:bg-[#0B0F17]/80 p-3.5 md:p-4 rounded-xl border border-slate-200 dark:border-slate-800 w-full min-w-0">
              <h5 className="text-[11px] font-black uppercase text-slate-700 dark:text-slate-300 tracking-wider mb-2.5 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  {esSectorPublicoBeta || esMinisterioPublico
                    ? 'Identificación Tributaria Institucional (Opcional)'
                    : esAbogado
                      ? 'RUC y Timbrado Fiscal SET/DNIT'
                      : esRubroComercial
                        ? 'RUC Comercial y Timbrado Fiscal SET/DNIT'
                        : 'RUC de la Escribanía y Timbrado Fiscal SET/DNIT'}
                </span>
              </h5>
              <div className={`grid grid-cols-1 ${esSectorPublicoBeta || esMinisterioPublico ? 'md:grid-cols-2 lg:grid-cols-2' : 'md:grid-cols-2 lg:grid-cols-3'} gap-4 min-w-0`}>
                <div className="min-w-0">
                  <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1.5 w-full min-w-0">
                    {esSectorPublicoBeta || esMinisterioPublico
                      ? 'RUC de la Institución'
                      : esAbogado
                        ? 'RUC del Estudio / Profesional'
                        : esRubroComercial
                          ? 'RUC de la Empresa / Profesional'
                          : 'RUC de la Escribanía *'}
                  </label>
                  <input
                    type="text"
                    value={ruc}
                    onChange={(e) => setRuc(e.target.value)}
                    placeholder={esSectorPublicoBeta || esMinisterioPublico ? 'Ej. 80000000-0' : 'Ej. 80012345-6'}
                    className="w-full min-w-0 bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-700/80 focus:border-[#FF3131] focus:placeholder-transparent rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 placeholder:font-normal placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors font-mono"
                  />
                </div>

                {!esSectorPublicoBeta && !esMinisterioPublico && (
                  <>
                    <div className="min-w-0">
                      <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1.5 w-full min-w-0">
                        N° de Timbrado Oficial *
                      </label>
                      <input
                        type="text"
                        value={timbradoNumero}
                        onChange={(e) => setTimbradoNumero(e.target.value)}
                        placeholder="Ej. 16894321"
                        className="w-full min-w-0 bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-700/80 focus:border-[#FF3131] focus:placeholder-transparent rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 placeholder:font-normal placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors font-mono"
                      />
                    </div>

                    <div className="md:col-span-2 lg:col-span-1 grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
                      <div className="min-w-0">
                        <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1.5 w-full min-w-0">
                          Inicio Vigencia
                        </label>
                        <input
                          type="date"
                          value={timbradoVigenciaInicio}
                          onChange={(e) => setTimbradoVigenciaInicio(e.target.value)}
                          className="w-full min-w-0 bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-700/80 focus:border-[#FF3131] rounded-xl px-2.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 outline-none cursor-pointer"
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-400 tracking-wider mb-1.5 w-full min-w-0">
                          Fin Vigencia
                        </label>
                        <input
                          type="date"
                          value={timbradoVigenciaFin}
                          onChange={(e) => setTimbradoVigenciaFin(e.target.value)}
                          className="w-full min-w-0 bg-white dark:bg-[#121824] border border-slate-200 dark:border-slate-700/80 focus:border-[#FF3131] rounded-xl px-2.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100 outline-none cursor-pointer"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              className="w-full sm:w-auto px-6 py-2.5 bg-[#FF3131] hover:bg-red-700 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors shadow-md flex items-center justify-center gap-2 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>{esRubroComercial ? 'Guardar Membrete Comercial' : 'Guardar Membrete Institucional'}</span>
            </button>
          </div>
        </form>
      </div>
      )}

      {/* Tarjeta 2: Preferencias y Notificaciones */}
      <div className="bg-white dark:bg-[#121824]/90 dark:backdrop-blur-xl dark:border dark:border-slate-800/80 dark:shadow-[0_8px_30px_rgb(0,0,0,0.4)] dark:rounded-2xl p-4 md:p-8 rounded-2xl border border-slate-200 shadow-sm space-y-6 w-full min-w-0 overflow-hidden">
        <div className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 pb-4 min-w-0">
          <div className="p-2.5 bg-slate-100 dark:bg-slate-800/80 rounded-xl text-slate-900 dark:text-slate-100 shrink-0">
            <Bell className="w-5 h-5 text-[#FF3131]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base md:text-lg font-bold text-slate-900 dark:text-slate-100 break-words">Preferencias y Notificaciones</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
              {esMinisterioPublico
                ? 'Automatizaciones operativas y alertas del flujo fiscal'
                : esSectorPublicoBeta
                  ? 'Automatizaciones operativas y alertas del flujo institucional'
                  : esRubroComercial
                    ? 'Automatizaciones operativas y alertas del flujo comercial'
                    : 'Automatizaciones operativas y alertas del flujo notarial'}
            </p>
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {/* Toggle Tema Visual: Fondo Blanco vs Modo Oscuro */}
          <div className="py-4 flex items-center justify-between gap-4 min-w-0">
            <div className="space-y-0.5 min-w-0 flex-1">
              <span className="text-sm font-bold text-slate-800 dark:text-slate-100 flex flex-wrap items-center gap-2">
                <span>Tema Visual del Sistema</span>
                <span className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-md border ${
                  isDarkMode 
                    ? 'bg-slate-900 text-amber-400 border-slate-700 dark:bg-gradient-to-r dark:from-amber-500 dark:via-yellow-400 dark:to-amber-600 dark:text-slate-950 dark:font-bold dark:shadow-[0_0_20px_rgba(245,158,11,0.35)] dark:border-amber-400' 
                    : 'bg-amber-50 text-amber-900 border-amber-200'
                }`}>
                  {isDarkMode ? 'Modo Oscuro' : 'Fondo Blanco'}
                </span>
              </span>
              <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
                {esSectorPublicoBeta || esMinisterioPublico
                  ? 'Alterna entre la vista institucional en fondo blanco y el modo oscuro en toda la plataforma.'
                  : 'Alterna entre la vista notarial en fondo blanco y el modo oscuro en toda la plataforma.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isDarkMode}
              onClick={() => handleToggleTema(!isDarkMode)}
              className={`relative inline-flex h-7 w-14 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none items-center shadow-inner ${
                isDarkMode ? 'bg-amber-500 shadow-[0_0_15px_rgba(245,158,11,0.4)]' : 'bg-slate-300'
              }`}
              title={isDarkMode ? 'Cambiar a Fondo Blanco' : 'Cambiar a Modo Oscuro'}
            >
              <span
                className={`pointer-events-none flex items-center justify-center h-6 w-6 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                  isDarkMode ? 'translate-x-7 text-slate-900' : 'translate-x-0 text-amber-600'
                }`}
              >
                {isDarkMode ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
              </span>
            </button>
          </div>

          {/* Toggle 1 */}
          <div className="py-4 flex items-center justify-between gap-4 min-w-0">
            <div className="space-y-0.5 min-w-0 flex-1">
              <span className="text-sm font-bold text-slate-800 dark:text-slate-100 block break-words">
                Activar notificaciones de vencimientos
              </span>
              <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
                {esMinisterioPublico
                  ? 'Emite recordatorios preventivos y alertas sobre actuaciones, dictámenes o plazos fiscales.'
                  : esSectorPublicoBeta
                    ? 'Emite recordatorios preventivos y alertas antes del vencimiento de pólizas, contratos o plazos administrativos.'
                    : 'Emite recordatorios preventivos y alertas en la campana 5 días antes de la caducidad de cuotas.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={notificacionesVencimiento}
              onClick={() => {
                const nuevo = !notificacionesVencimiento;
                setNotificacionesVencimiento(nuevo);
                guardarYNotificar({ notificacionesVencimiento: nuevo }, nuevo ? 'Notificaciones de vencimiento activadas.' : 'Notificaciones de vencimiento desactivadas.');
              }}
              className={`relative inline-flex h-6 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                notificacionesVencimiento ? 'bg-[#FF3131]' : 'bg-slate-200 dark:bg-slate-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                  notificacionesVencimiento ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Toggle 2 (oculto para Ministerio Público) */}
          {!esMinisterioPublico && (
          <div className="py-4 flex items-center justify-between gap-4 min-w-0">
            <div className="space-y-0.5 min-w-0 flex-1">
              <span className="text-sm font-bold text-slate-800 dark:text-slate-100 block break-words">
                Aplicar multas por mora automáticamente
              </span>
              <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
                Calcula recargos compensatorios y punitorios reglamentarios al sobrepasar el plazo perentorio fijado.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={multasMoraAutomatica}
              onClick={() => {
                const nuevo = !multasMoraAutomatica;
                setMultasMoraAutomatica(nuevo);
                guardarYNotificar({ multasMoraAutomatica: nuevo }, nuevo ? 'Multas por mora automáticas habilitadas.' : 'Multas por mora automáticas pausadas.');
              }}
              className={`relative inline-flex h-6 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                multasMoraAutomatica ? 'bg-[#FF3131]' : 'bg-slate-200 dark:bg-slate-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                  multasMoraAutomatica ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          )}

          {/* Toggle 3 */}
          <div className="py-4 flex items-center justify-between gap-4 min-w-0">
            <div className="space-y-0.5 min-w-0 flex-1">
              <span className="text-sm font-bold text-slate-800 dark:text-slate-100 block break-words">
                Numeración correlativa automática
              </span>
              <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
                {esSectorPublicoBeta || esMinisterioPublico
                  ? 'Garantiza correlatividad estricta sin omisiones ni duplicaciones en el registro de documentos institucionales.'
                  : 'Garantiza correlatividad estricta sin omisiones ni duplicaciones en el registro de pagarés creados.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={numeracionCorrelativa}
              onClick={() => {
                const nuevo = !numeracionCorrelativa;
                setNumeracionCorrelativa(nuevo);
                guardarYNotificar({ numeracionCorrelativa: nuevo }, nuevo ? 'Numeración correlativa secuencial forzada.' : 'Numeración correlativa manual permitida.');
              }}
              className={`relative inline-flex h-6 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                numeracionCorrelativa ? 'bg-[#FF3131]' : 'bg-slate-200 dark:bg-slate-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                  numeracionCorrelativa ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Tarjeta 3: Seguridad y Accesos */}
      <div className="bg-white dark:bg-[#121824]/90 dark:backdrop-blur-xl dark:border dark:border-slate-800/80 dark:shadow-[0_8px_30px_rgb(0,0,0,0.4)] dark:rounded-2xl p-4 md:p-8 rounded-2xl border border-slate-200 shadow-sm space-y-6 w-full min-w-0 overflow-hidden">
        <div className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 pb-4 min-w-0">
          <div className="p-2.5 bg-slate-100 dark:bg-slate-800/80 rounded-xl text-slate-900 dark:text-slate-100 shrink-0">
            <Shield className="w-5 h-5 text-[#FF3131]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base md:text-lg font-bold text-slate-900 dark:text-slate-100 break-words">Seguridad y Accesos</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
              {esSectorPublicoBeta
                ? 'Blindaje de credenciales y autorización de operadores institucionales'
                : 'Blindaje de credenciales y autorización de operadores notariados'}
            </p>
          </div>
        </div>

        <div className="space-y-5">
          {/* Toggle 2FA */}
          <div className="p-4 bg-slate-50 dark:bg-[#0B0F17]/80 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 min-w-0">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <Lock className="w-5 h-5 text-slate-700 dark:text-slate-300 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Autenticación en 2 pasos (2FA)
                  </span>
                  <span className="px-2 py-0.5 text-[9px] font-black uppercase rounded bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 shrink-0">
                    Recomendado
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                  {esSectorPublicoBeta
                    ? 'Exige confirmación por token o código OTP antes de emitir o autorizar documentos institucionales.'
                    : 'Exige confirmación por token o código OTP antes de emitir o certificar pagarés con valor cambiario.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autenticacion2FA}
              onClick={() => {
                const nuevo = !autenticacion2FA;
                setAutenticacion2FA(nuevo);
                guardarYNotificar({ autenticacion2FA: nuevo }, nuevo ? 'Autenticación 2FA activada para todos los operadores.' : 'Autenticación 2FA deshabilitada.');
              }}
              className={`relative inline-flex h-6 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                autenticacion2FA ? 'bg-[#FF3131]' : 'bg-slate-200 dark:bg-slate-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                  autenticacion2FA ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Botón secundario Gestionar Operadores (Oculto para operadores) */}
          {currentUser?.role !== 'operador' && !isOperador && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-slate-50 dark:bg-[#0B0F17]/80 rounded-2xl border border-slate-200 dark:border-slate-800 gap-4 min-w-0">
              <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                <Users className="w-5 h-5 text-slate-700 dark:text-slate-300 shrink-0 mt-0.5 sm:mt-0" />
                <div className="min-w-0">
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100 block">
                    {esSectorPublicoBeta
                      ? 'Gestión de Operadores Institucionales'
                      : esRubroComercial
                        ? 'Gestión de Operadores del Equipo'
                        : 'Gestión de Operadores Notariales'}
                  </span>
                  <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
                    Slots utilizados: {operadores.length + 1} de {limiteActual} ({slotsLibres} libres) •{' '}
                    <span className="italic">
                      {esSectorPublicoBeta
                        ? 'Incluye al Funcionario Responsable / Titular'
                        : esRubroComercial
                          ? 'Incluye al Titular'
                          : 'Incluye al Escribano Titular'}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalUsuariosAbierto(true)}
                className="w-full sm:w-auto px-5 py-2.5 bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors shadow-sm shrink-0"
              >
                <Users className="w-3.5 h-3.5 text-[#FF3131]" />
                <span>Gestionar Operadores</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Modal Interactivo de Gestión de Operadores */}
      {currentUser?.role !== 'operador' && !isOperador && modalUsuariosAbierto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-white dark:bg-[#121824]/95 dark:backdrop-blur-xl dark:border dark:border-slate-800/80 dark:shadow-[0_8px_30px_rgb(0,0,0,0.4)] dark:rounded-2xl rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden animate-scale-in">
            <div className="p-4 md:p-6 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Users className="w-5 h-5 text-[#FF3131] shrink-0" />
                <div className="min-w-0">
                  <h4 className="text-base font-bold text-white dark:text-slate-100 break-words">Gestión de Usuarios y Operadores</h4>
                  <p className="text-xs text-slate-400 break-words">
                    Slots utilizados: {operadores.length + 1} de {limiteActual} ({esSectorPublicoBeta ? 'Incluye al Funcionario Responsable' : 'Incluye al Escribano Titular'})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalUsuariosAbierto(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 md:p-6 space-y-6 max-h-[75vh] overflow-y-auto">
              {/* Formulario para agregar usuario */}
              <form onSubmit={handleAddOperador} className="p-4 bg-slate-50 dark:bg-[#0B0F17]/90 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 block">
                    Registrar Nuevo Operador Local
                  </span>
                  <span className={`text-xs font-bold ${(operadores.length + 1) >= limiteActual ? 'text-red-500' : 'text-slate-500 dark:text-slate-400'}`}>
                    Slots utilizados: {operadores.length + 1} de {limiteActual}
                  </span>
                </div>

                {errorOperador && (
                  <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-red-600 text-xs font-semibold flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-red-500" />
                    <span>{errorOperador}</span>
                  </div>
                )}

                {(operadores.length + 1) >= limiteActual && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      Has alcanzado el límite de <strong>{limiteActual} slots</strong> permitido por tu plan ({esSectorPublicoBeta ? 'incluye al Funcionario Responsable' : 'incluye al Escribano Titular'}).
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    placeholder="Nombre Completo"
                    value={nuevoUsuarioNombre}
                    disabled={(operadores.length + 1) >= limiteActual || isAddingOperador}
                    onChange={(e) => {
                      setNuevoUsuarioNombre(e.target.value);
                      if (errorOperador) setErrorOperador('');
                    }}
                    className="w-full bg-white disabled:bg-slate-100 disabled:cursor-not-allowed border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-[#FF3131]"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Correo o Celular (Ej: 0983...)"
                    value={nuevoUsuarioContacto}
                    disabled={(operadores.length + 1) >= limiteActual || isAddingOperador}
                    onChange={(e) => {
                      setNuevoUsuarioContacto(e.target.value);
                      if (errorOperador) setErrorOperador('');
                    }}
                    className="w-full bg-white disabled:bg-slate-100 disabled:cursor-not-allowed border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-[#FF3131]"
                  />
                </div>
                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={(operadores.length + 1) >= limiteActual || isAddingOperador}
                    className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-colors shadow-sm ${
                      (operadores.length + 1) >= limiteActual || isAddingOperador
                        ? 'bg-slate-300 text-slate-500 cursor-not-allowed border border-slate-300'
                        : 'bg-[#FF3131] hover:bg-red-700 text-white'
                    }`}
                  >
                    {isAddingOperador ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>REGISTRANDO...</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        <span>+ AGREGAR OPERADOR</span>
                      </>
                    )}
                  </button>
                </div>
              </form>

              {/* Lista de usuarios */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500 block">
                    Equipo Habilitado ({operadores.length})
                  </span>
                  <span className="text-xs text-slate-400 font-medium">
                    {slotsLibres} slots libres
                  </span>
                </div>

                {operadores.length === 0 ? (
                  <div className="p-8 text-center bg-slate-50 border border-slate-200 rounded-xl">
                    <Users className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-xs font-bold text-slate-600">No hay operadores registrados</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {esSectorPublicoBeta
                        ? 'Utilice el formulario superior para incorporar miembros a su equipo institucional / UOC.'
                        : 'Utilice el formulario superior para incorporar miembros a su equipo notarial.'}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                    {operadores.map((u) => {
                      const inviteLink = `${window.location.origin}/registro-operador?token=${u.id}`;
                      const numeroLimpiado = formatearTelefonoWhatsApp(u.telefono);
                      const nombreSistemaInvitacion = esSectorPublicoBeta ? 'sistema institucional O.L.G.A.' : 'sistema notarial O.L.G.A.';
                      const mensajeWA = encodeURIComponent(`¡Hola! Te he invitado a unirte a mi equipo en el ${nombreSistemaInvitacion} Crea tu cuenta de operador en este enlace: ${inviteLink}`);
                      const asuntoEmail = encodeURIComponent('Invitación a O.L.G.A.');
                      const cuerpoEmail = encodeURIComponent(`¡Hola! Te he invitado a unirte a mi equipo en el ${nombreSistemaInvitacion}\n\nCrea tu cuenta de operador en este enlace:\n${inviteLink}\n\nSaludos.`);

                      return (
                        <div key={u.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 transition-colors">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 font-bold flex items-center justify-center text-xs border border-slate-200 shrink-0">
                              {u.nombre.charAt(0)}
                            </div>
                            <div>
                              <span className="text-xs font-bold text-slate-900 block">{u.nombre}</span>
                              <span className="text-[11px] text-slate-500 font-mono">
                                {u.email || u.telefono || 'Sin contacto'}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 self-end sm:self-auto flex-wrap">
                            {/* Acciones de Envío de Invitación (WhatsApp, Correo, Copiar Enlace) - Condicional si está pendiente */}
                            {u.estado === 'pendiente' && (
                              <div className="flex items-center gap-1 bg-slate-100 border border-slate-200 rounded-lg p-0.5">
                                {/* 1. Botón Copiar Enlace */}
                                <button
                                  type="button"
                                  onClick={() => handleCopiarEnlace(u.id, inviteLink)}
                                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-white rounded transition-colors"
                                  title="Copiar enlace de registro"
                                >
                                  {enlaceCopiadoId === u.id ? (
                                    <Check className="w-3.5 h-3.5 text-[#FF3131]" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>

                                {/* 2. Botón WhatsApp (Condicional si tiene teléfono) */}
                                {u.telefono && (
                                  <a
                                    href={`https://wa.me/${numeroLimpiado}?text=${mensajeWA}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-white rounded transition-colors"
                                    title={`Enviar invitación por WhatsApp al ${u.telefono}`}
                                  >
                                    <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24">
                                      <path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"/>
                                    </svg>
                                  </a>
                                )}

                                {/* Botón Correo (Condicional si tiene email) */}
                                {u.email && (
                                  <a
                                    href={`mailto:${u.email}?subject=${asuntoEmail}&body=${cuerpoEmail}`}
                                    className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-white rounded transition-colors"
                                    title={`Enviar invitación por Correo a ${u.email}`}
                                  >
                                    <Mail className="w-3.5 h-3.5" />
                                  </a>
                                )}
                              </div>
                            )}

                            <span className={`px-2 py-0.5 text-[10px] font-bold rounded border uppercase ${
                              u.estado === 'pendiente'
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}>
                              {u.estado || 'Activo'}
                            </span>
                            <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-slate-100 text-slate-700 border border-slate-200">
                              {u.rol}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDeleteOperador(u.id)}
                              className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg transition-colors"
                              title="Eliminar acceso y liberar cupo"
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
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setModalUsuariosAbierto(false)}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors"
              >
                Cerrar Panel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
