import React, { useState, useMemo, useEffect } from 'react';
import { auth } from '../services/auth';
import { useWorkspace } from '../hooks/useWorkspace';
import { 
  Users, 
  User, 
  Building, 
  Search, 
  Plus, 
  Trash2, 
  Edit3, 
  Check, 
  AlertCircle, 
  Phone, 
  Mail, 
  MapPin, 
  X, 
  ShieldCheck, 
  UserCheck,
  Filter,
  Eye,
  FileText,
  DollarSign,
  TrendingDown,
  CheckCircle2,
  Clock,
  AlertTriangle,
  FolderOpen,
  Save,
  Calendar,
  ExternalLink,
  Lock,
  Loader2,
  Sparkles,
  RefreshCw,
  Landmark,
  ShieldAlert
} from 'lucide-react';
import { Persona, TipoPersona, TipoDocumento, Pagare } from '../types';
import { consultarRUC, formatearRUCConDV, calcularDVParaguay } from '../services/dnitService';
import { useTrialStatus } from '../hooks/useTrialStatus';
import { 
  buscarPersonaDuplicada, 
  depurarDuplicadosLista, 
  detectarGruposDuplicados, 
  sonMismaPersona, 
  extraerDocBase 
} from '../services/personaDedup';
import { deletePersonaFromFirestore, syncPersonaToFirestore, fetchPersonasFromFirestore, normalizePersona } from '../services/firestore';
import { sincronizarRetroactivoTodosLosPagares, getPagaresFromStorage } from '../services/personaSync';

interface PersonasTabProps {
  personas?: Persona[];
  pagares?: Pagare[];
  onAddPersona?: (persona: Persona) => boolean | void;
  onUpdatePersona?: (persona: Persona) => void;
  onDeletePersona?: (id: string) => void;
  isAdmin?: boolean;
  currentUser?: any;
  userData?: any;
  isSoftBlocked?: boolean;
  initialEditingId?: string | null;
  onClose?: () => void;
  esPlanFull?: boolean;
}

const STORAGE_KEY = 'olga_directorio_personas';
const GLOBAL_STORAGE_KEY = 'olga_directorio_personas_global';
const PAGARES_STORAGE_KEY = 'olga_pagares';

export const PersonasTab: React.FC<PersonasTabProps> = ({
  personas = [],
  pagares = [],
  onAddPersona,
  onUpdatePersona,
  onDeletePersona,
  isAdmin = false,
  currentUser,
  userData,
  isSoftBlocked = false,
  initialEditingId = null,
  onClose,
  esPlanFull
}) => {
  // FASE 3: Asignación de Propiedad al Workspace
  const { workspaceId, workspaceData } = useWorkspace(currentUser || auth?.currentUser, userData);

  // Guardián Blando de Recursos - Restricción de consultas a la API del DNIT
  const { diasRestantes, pruebaActiva, isTrialExpired, userData: liveUserData } = useTrialStatus(auth?.currentUser);
  const activeUserData = liveUserData || userData;
  const tipoPerfilNorm = String(
    workspaceData?.tipoPerfil || activeUserData?.tipoPerfil || userData?.tipoPerfil || ''
  ).trim().toLowerCase();
  const esSectorPublicoBeta = tipoPerfilNorm === 'sector_publico_beta' || tipoPerfilNorm === 'sector_publico';
  const rawPlan = String(activeUserData?.planActual || activeUserData?.plan || '').toLowerCase();
  const isFull = esPlanFull !== undefined ? esPlanFull : (rawPlan.includes('full') || (isAdmin && rawPlan.includes('full')));
  const isOperador = activeUserData?.rol === 'operador' || activeUserData?.role === 'operador';
  const esAdmin = isAdmin || auth?.currentUser?.email === 'jotamolinas@gmail.com' || isOperador;
  const isAprobado = String(activeUserData?.estadoPago).toUpperCase() === 'APROBADO' || String(activeUserData?.estadoPlataforma).toUpperCase() === 'APROBADO';
  const tienePlanPago = rawPlan.includes('pro') || rawPlan.includes('empresa') || rawPlan.includes('full') || rawPlan.includes('básico') || rawPlan.includes('basico') || isAprobado || esAdmin;
  const accesoBloqueadoPorTrial = !tienePlanPago && (isTrialExpired || !pruebaActiva || diasRestantes <= 0);

  let suscripcionVencida = false;
  const fechaVencimientoPlan = activeUserData?.fecha_vencimiento_plan;
  if (tienePlanPago && fechaVencimientoPlan && !esAdmin) {
    const vDate = new Date(fechaVencimientoPlan);
    const diasParaVencimiento = Math.ceil((vDate.getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24));
    if (diasParaVencimiento < 0) suscripcionVencida = true;
  }

  const isDnitBlocked = isSoftBlocked;

  const [loadingDnit, setLoadingDnit] = useState(false);
  const [feedbackDnit, setFeedbackDnit] = useState<string | null>(null);
  const [loadingDncp, setLoadingDncp] = useState(false);
  const [dncpFeedback, setDncpFeedback] = useState<string | null>(null);
  const [dncpStatus, setDncpStatus] = useState<{
    tipo: 'habilitado_rupe' | 'no_rupe' | 'inhabilitado' | 'pendiente';
    estadoTexto: string;
    rucConsultado: string;
    motivo: string;
    resolucion?: string;
    vigencia?: string;
    razonSocial?: string;
  } | null>(null);

  const handleVerificarDncp = async () => {
    const rucRaw = nroDocumento.trim();
    if (!rucRaw || rucRaw.length < 3) {
      setDncpFeedback('Ingrese un RUC o número de documento para verificar en la DNCP.');
      setTimeout(() => setDncpFeedback(null), 3500);
      return;
    }

    setLoadingDncp(true);
    setDncpFeedback(null);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 12000);

    try {
      const response = await fetch(
        `https://olga-dncp-api-933976114072.us-central1.run.app/api/dncp/proveedor?ruc=${encodeURIComponent(rucRaw)}`,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
          },
          signal: controller.signal,
        }
      );

      const contentType = response.headers.get('content-type') || '';
      if (!response.ok || !contentType.includes('application/json')) {
        setDncpStatus({
          tipo: 'pendiente',
          estadoTexto: 'Pendiente de conexión con API DNCP',
          rucConsultado: rucRaw,
          motivo: '',
        });
        return;
      }

      const data = await response.json();
      if (!data || typeof data !== 'object' || (data.error && typeof data.habilitado !== 'boolean')) {
        setDncpStatus({
          tipo: 'pendiente',
          estadoTexto: 'Pendiente de conexión con API DNCP',
          rucConsultado: rucRaw,
          motivo: '',
        });
        return;
      }

      let tipo: 'habilitado_rupe' | 'no_rupe' | 'inhabilitado' = 'habilitado_rupe';
      let defaultEstadoTexto = 'Inscripto y Habilitado en RUPE';
      let defaultMotivo = 'Proveedor inscripto en el RUPE y habilitado para contratar sin sanciones vigentes.';

      if (data.habilitado === false) {
        tipo = 'inhabilitado';
        defaultEstadoTexto = 'Inhabilitado / Sancionado';
        defaultMotivo = 'Proveedor con sanción o inhabilitación vigente en la DNCP.';
      } else if (data.habilitado === true && data.inscriptoRupe === false) {
        tipo = 'no_rupe';
        defaultEstadoTexto = 'No inscripto en RUPE - Sin sanciones';
        defaultMotivo = 'No registra sanciones, pero no figura inscripto en el RUPE.';
      } else if (data.habilitado === true && data.inscriptoRupe === true) {
        tipo = 'habilitado_rupe';
        defaultEstadoTexto = 'Inscripto y Habilitado en RUPE';
      } else {
        const esInhabilitadoFallback = /INHABILITAD|SANCIONAD|SUSPENDID|BLOQUEAD/.test(
          String(data.estado || '').toUpperCase()
        );
        tipo = esInhabilitadoFallback ? 'inhabilitado' : 'habilitado_rupe';
        defaultEstadoTexto = esInhabilitadoFallback
          ? 'Inhabilitado / Sancionado'
          : 'Inscripto y Habilitado en RUPE';
      }

      const estadoTexto = String(data.estado || defaultEstadoTexto).trim();
      const motivoRes = String(data.motivo ?? defaultMotivo).trim();
      const resolucionRes = String(data.resolucion || data.nroResolucion || data.numero_resolucion || '').trim();
      const vigenciaRes = String(data.vigencia || data.fechaVigencia || data.fecha_vigencia || '').trim();
      const razonSocialRes = String(data.razonSocial || data.razon_social || data.nombre || '').trim();

      setDncpStatus({
        tipo,
        estadoTexto,
        rucConsultado: String(data.ruc || rucRaw).trim(),
        motivo: motivoRes || defaultMotivo,
        resolucion: resolucionRes || undefined,
        vigencia: vigenciaRes || undefined,
        razonSocial: razonSocialRes || undefined,
      });
    } catch {
      setDncpStatus({
        tipo: 'pendiente',
        estadoTexto: 'Pendiente de conexión con API DNCP',
        rucConsultado: rucRaw,
        motivo: '',
      });
    } finally {
      window.clearTimeout(timeoutId);
      setLoadingDncp(false);
    }
  };

  const renderDncpVerificationCard = () => {
    if (!esSectorPublicoBeta) return null;
    if (!loadingDncp && !dncpFeedback && !dncpStatus) return null;

    return (
      <div className="mt-2 space-y-1.5">
        {loadingDncp && (
          <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center gap-2 text-[11px] font-bold text-slate-700 animate-pulse">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 shrink-0" />
            <span>Consultando estado en DNCP...</span>
          </div>
        )}

        {dncpFeedback && !loadingDncp && (
          <p className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg border bg-amber-50 text-amber-900 border-amber-200 leading-tight">
            {dncpFeedback}
          </p>
        )}

        {dncpStatus && !loadingDncp && (
          dncpStatus.tipo === 'pendiente' ? (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                    <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                    <span>Pendiente de conexión con API DNCP</span>
                  </span>
                  <span className="text-[10px] font-mono font-semibold text-slate-500">
                    RUC {dncpStatus.rucConsultado}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setDncpStatus(null)}
                  className="text-slate-400 hover:text-slate-600 p-0.5 rounded transition-colors cursor-pointer shrink-0"
                  title="Cerrar vista previa DNCP"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[11px] text-slate-600 leading-snug">
                No se pudo obtener respuesta de la API DNCP en este momento. Verificá la conexión e intentá nuevamente.
              </p>
            </div>
          ) : (
            <div
              className={`p-3 rounded-xl border space-y-2 shadow-2xs ${
                dncpStatus.tipo === 'habilitado_rupe'
                  ? 'bg-emerald-50/75 border-emerald-200'
                  : dncpStatus.tipo === 'no_rupe'
                    ? 'bg-amber-50/85 border-amber-300'
                    : 'bg-red-50/80 border-red-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                  {dncpStatus.tipo === 'habilitado_rupe' ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-emerald-600 text-white">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>{dncpStatus.estadoTexto}</span>
                    </span>
                  ) : dncpStatus.tipo === 'no_rupe' ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-amber-600 text-white">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      <span>{dncpStatus.estadoTexto}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-red-600 text-white">
                      <ShieldAlert className="w-3 h-3 shrink-0" />
                      <span>{dncpStatus.estadoTexto}</span>
                    </span>
                  )}
                  <span className="text-[10px] font-mono font-bold text-slate-600">
                    RUC {dncpStatus.rucConsultado}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setDncpStatus(null)}
                  className="text-slate-400 hover:text-slate-700 p-0.5 rounded transition-colors cursor-pointer shrink-0"
                  title="Cerrar estado DNCP"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {dncpStatus.razonSocial && (
                <p className="text-[11px] font-bold text-slate-900 leading-tight">
                  {dncpStatus.razonSocial}
                </p>
              )}

              <p
                className={`text-[11px] leading-snug ${
                  dncpStatus.tipo === 'habilitado_rupe'
                    ? 'text-emerald-950'
                    : dncpStatus.tipo === 'no_rupe'
                      ? 'text-amber-950'
                      : 'text-red-950'
                }`}
              >
                {dncpStatus.motivo}
              </p>

              {(dncpStatus.resolucion || dncpStatus.vigencia) && (
                <div
                  className={`grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1.5 border-t text-[10px] ${
                    dncpStatus.tipo === 'habilitado_rupe'
                      ? 'border-emerald-200/80 text-emerald-900'
                      : dncpStatus.tipo === 'no_rupe'
                        ? 'border-amber-200 text-amber-900'
                        : 'border-red-200/80 text-red-900'
                  }`}
                >
                  {dncpStatus.resolucion && (
                    <div>
                      <span className="font-bold uppercase tracking-wider opacity-75 block">Resolución</span>
                      <span className="font-mono font-bold">{dncpStatus.resolucion}</span>
                    </div>
                  )}
                  {dncpStatus.vigencia && (
                    <div>
                      <span className="font-bold uppercase tracking-wider opacity-75 block">Vigencia</span>
                      <span className="font-mono font-bold">{dncpStatus.vigencia}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        )}
      </div>
    );
  };

  const handleConsultarPersonaDnit = async () => {
    if (isDnitBlocked) {
      setFeedbackDnit("⚠️ Consulta bloqueada: Requiere un plan activo o periodo de prueba vigente para utilizar la conexión con el DNIT.");
      setTimeout(() => setFeedbackDnit(null), 5000);
      return;
    }

    const ruc = nroDocumento.trim();
    if (!ruc || ruc.length < 4) {
      setFeedbackDnit('Ingrese un número de documento para consultar.');
      setTimeout(() => setFeedbackDnit(null), 3000);
      return;
    }

    setLoadingDnit(true);
    setFeedbackDnit(null);
    try {
      const res = await consultarRUC(ruc);
      if (res && res.nombre_o_razon_social) {
        setOrigenDnitActivo(true);
        // En Paraguay, las personas jurídicas inician con prefijo '800'
        const rucLimpio = ruc.replace(/\D/g, '');
        const esJuridica = rucLimpio.startsWith('800');
        setTipoPersona(esJuridica ? 'jurídica' : 'física');

        // GESTIÓN DEL DÍGITO VERIFICADOR OBLIGATORIA CON DNIT:
        // Cargar siempre el documento formateado con su Dígito Verificador (-DV) obtenido de DNIT
        const docConDv = res.ruc || (res.dv ? `${res.documento_numero}-${res.dv}` : formatearRUCConDV(ruc));
        setNroDocumento(docConDv);

        if (!esJuridica) {
          const raw = res.nombre_o_razon_social.trim();
          if (raw.includes(',')) {
            const [apellidosPart, nombresPart] = raw.split(',');
            setApellido(apellidosPart.trim());
            setNombre(nombresPart.trim());
          } else {
            const parts = raw.split(/\s+/);
            if (parts.length >= 2) {
              const mid = Math.ceil(parts.length / 2);
              setNombre(parts.slice(0, mid).join(' '));
              setApellido(parts.slice(mid).join(' '));
            } else {
              setNombre(raw);
              setApellido('');
            }
          }
        } else {
          setNombre(res.nombre_o_razon_social);
          setApellido('');
        }
        if (res.direccion) setDomicilio(res.direccion);
        if (res.telefono) setTelefono(res.telefono);
        setFeedbackDnit(`Datos y Dígito Verificador (-${res.dv}) obtenidos de ${res.origen === 'FICHERO' ? 'Fichero' : 'DNIT'}`);
        setTimeout(() => setFeedbackDnit(null), 4000);
      } else {
        // Si no está registrado en el DNIT, se respeta el número de cédula tal cual lo ingresó el usuario sin forzar DV
        setFeedbackDnit('Documento no encontrado en DNIT. Puede completar los datos manualmente sin dígito verificador.');
        setTimeout(() => setFeedbackDnit(null), 4000);
      }
    } catch (err) {
      console.warn('Consulta DNIT no completada:', err);
      // No forzar Dígito Verificador al usuario si la consulta no se completa
      setFeedbackDnit('No encontrado en DNIT o sin conexión. Puede ingresar los datos manualmente sin dígito verificador.');
      setTimeout(() => setFeedbackDnit(null), 4000);
    } finally {
      setLoadingDnit(false);
    }
  };

  const [listaPersonas, setListaPersonas] = useState<Persona[]>(() => {
    if (Array.isArray(personas) && personas.length > 0) {
      return depurarDuplicadosLista(personas.map((p) => normalizePersona(p, p?.id || ''))).listaLimpia;
    }
    return [];
  });

  // Pagarés del sistema para el Expediente 360° (estrictamente los del usuario actual)
  const pagaresEfectivos = useMemo<Pagare[]>(() => {
    if (pagares && Array.isArray(pagares)) {
      return pagares;
    }
    return [];
  }, [pagares]);

  // Helper para persistir lista normalizada por workspace en almacenamiento local
  const guardarListaPersistente = (nuevaLista: Persona[]) => {
    const normalizada = (Array.isArray(nuevaLista) ? nuevaLista : []).map((p) => normalizePersona(p, p?.id || ''));
    const { listaLimpia } = depurarDuplicadosLista(normalizada);
    setListaPersonas(listaLimpia);
    try {
      const targetUid = workspaceId || currentUser?.uid || auth?.currentUser?.uid || userData?.tenant_id || userData?.uid;
      if (targetUid) {
        localStorage.setItem(`${STORAGE_KEY}_${targetUid}`, JSON.stringify(listaLimpia));
      }
    } catch (err) {
      console.error('Error persistiendo personas en localStorage:', err);
    }
  };

  // 2. Estados del Formulario de Registro / Edición
  const [editingId, setEditingId] = useState<string | null>(initialEditingId);
  const [tipoPersona, setTipoPersona] = useState<TipoPersona>('física');
  const [nombre, setNombre] = useState('');
  const [apellido, setApellido] = useState('');
  const [nroDocumento, setNroDocumento] = useState('');
  const [representanteId, setRepresentanteId] = useState('');
  const [telefono, setTelefono] = useState('');
  const [email, setEmail] = useState('');
  const [domicilio, setDomicilio] = useState('');
  const [origenDnitActivo, setOrigenDnitActivo] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDepurando, setIsDepurando] = useState(false);
  const [isSyncingRetroactivo, setIsSyncingRetroactivo] = useState(false);
  const [syncFeedbackBanner, setSyncFeedbackBanner] = useState<string | null>(null);

  // Detección reactiva de registros duplicados en el Fichero
  const gruposDuplicados = useMemo(() => {
    return detectarGruposDuplicados(listaPersonas);
  }, [listaPersonas]);

  const totalDuplicadosCount = useMemo(() => {
    return gruposDuplicados.reduce((acc, g) => acc + g.duplicados.length, 0);
  }, [gruposDuplicados]);

  // 3. Estados de Buscador y Filtros
  const [searchTerm, setSearchTerm] = useState('');
  const [filtroTipo, setFiltroTipo] = useState<'todos' | 'física' | 'jurídica'>('todos');

  // 4. Estados del Expediente 360°
  const [clienteExpediente, setClienteExpediente] = useState<Persona | null>(null);
  const [notasNotarialesTexto, setNotasNotarialesTexto] = useState('');
  const [feedbackNotas, setFeedbackNotas] = useState('');

  // Personas físicas disponibles para Representante Legal
  const personasFisicas = useMemo(() => {
    return (Array.isArray(listaPersonas) ? listaPersonas : []).filter(p => p && p.tipo_persona === 'física');
  }, [listaPersonas]);

  // Al seleccionar cliente para expediente, cargar sus notas
  useEffect(() => {
    if (clienteExpediente) {
      setNotasNotarialesTexto(clienteExpediente.notas_notariales || '');
      setFeedbackNotas('');
    }
  }, [clienteExpediente]);

  // Cerrar vista de persona (Expediente 360° o Formulario de Edición) con la tecla Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (clienteExpediente) {
          setClienteExpediente(null);
        } else if (editingId) {
          resetFormulario();
          if (onClose) onClose();
        } else if (onClose) {
          onClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [clienteExpediente, editingId, onClose]);

  // Sincronizar si se recibe initialEditingId externo
  useEffect(() => {
    if (initialEditingId) {
      const encontrada = listaPersonas.find(p => p.id === initialEditingId);
      if (encontrada) {
        handleEditPersona(encontrada);
      }
    }
  }, [initialEditingId, listaPersonas]);

  // Sincronización continua de listaPersonas con props recibidas (siempre normalizadas)
  useEffect(() => {
    if (Array.isArray(personas)) {
      const normalizadas = personas.map((p) => normalizePersona(p, p?.id || ''));
      setListaPersonas(prev => {
        if (prev.length > 0 && normalizadas.length === 0) return prev;
        const { listaLimpia } = depurarDuplicadosLista([...normalizadas, ...prev]);
        return listaLimpia;
      });
    }
  }, [personas]);

  // Sincronización con eventos globales de almacenamiento
  useEffect(() => {
    const handlePersonasEvent = (e: any) => {
      if (e.detail && Array.isArray(e.detail)) {
        setListaPersonas(e.detail.map((p: any) => normalizePersona(p, p?.id || '')));
      }
    };
    window.addEventListener('olga_personas_updated', handlePersonasEvent);
    return () => {
      window.removeEventListener('olga_personas_updated', handlePersonasEvent);
    };
  }, []);

  // Carga inicial automática desde directorio_personas (Firestore) con consultas retrocompatibles
  useEffect(() => {
    let activo = true;
    const cargarPersonasCloud = async () => {
      const effectiveId = workspaceId || currentUser?.uid || auth?.currentUser?.uid || userData?.tenant_id || userData?.uid;
      if (!effectiveId) {
        setListaPersonas([]);
        return;
      }
      try {
        const cloudPersonas = await fetchPersonasFromFirestore(effectiveId);
        if (!activo) return;
        const mapa = new Map<string, Persona>();
        cloudPersonas.forEach((p) => mapa.set(p.id, normalizePersona(p, p.id)));
        const { listaLimpia } = depurarDuplicadosLista(Array.from(mapa.values()));
        setListaPersonas(listaLimpia);
        try {
          localStorage.setItem(`${STORAGE_KEY}_${effectiveId}`, JSON.stringify(listaLimpia));
        } catch {}
      } catch (err) {
        console.error("Error sincronizando personas de directorio_personas:", err);
      }
    };
    cargarPersonasCloud();
    return () => {
      activo = false;
    };
  }, [workspaceId, currentUser?.uid, userData?.tenant_id, userData?.uid]);

  const resetFormulario = () => {
    setEditingId(null);
    setTipoPersona('física');
    setNombre('');
    setApellido('');
    setNroDocumento('');
    setRepresentanteId('');
    setTelefono('');
    setEmail('');
    setDomicilio('');
    setOrigenDnitActivo(false);
    setDncpStatus(null);
    setDncpFeedback(null);
    setLoadingDncp(false);
    setErrorMsg('');
  };

  // Iniciar edición de una persona
  const handleEditPersona = (persona: Persona) => {
    if (!persona || !persona.id) {
      console.warn('handleEditPersona: registro de persona inválido o sin id');
      return;
    }
    setEditingId(persona.id);
    setTipoPersona(persona.tipo_persona);
    setNombre(persona.nombre || '');
    setApellido(persona.apellido || '');
    setNroDocumento(persona.nro_documento || '');
    setRepresentanteId(persona.representante_id || '');
    setTelefono(persona.telefono || '');
    setEmail(persona.email || '');
    setDomicilio(persona.domicilio || '');
    setOrigenDnitActivo(persona.origen === 'DNIT');
    setDncpStatus(null);
    setDncpFeedback(null);
    setLoadingDncp(false);
    setErrorMsg('');
    setSuccessMsg('');
    setFeedbackDnit(null);
    
    const formElement = document.getElementById('formulario-persona');
    if (formElement) {
      formElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Abrir Expediente 360° de un cliente
  const handleAbrirExpediente = (persona: Persona) => {
    setClienteExpediente(persona);
  };

  // Guardar notas notariales del expediente en directorio_personas
  const handleGuardarNotasExpediente = async () => {
    if (!clienteExpediente) return;

    const effectiveUserId = workspaceId || currentUser?.uid || auth?.currentUser?.uid || userData?.tenant_id || userData?.uid || '';
    const personaActualizada: Persona = normalizePersona(
      {
        ...clienteExpediente,
        notas_notariales: notasNotarialesTexto.trim(),
        ownedByWorkspace: clienteExpediente.ownedByWorkspace || effectiveUserId,
        userId: clienteExpediente.userId || auth?.currentUser?.uid || effectiveUserId
      },
      clienteExpediente.id
    );

    const nuevaLista = listaPersonas.map(p => 
      p.id === clienteExpediente.id ? personaActualizada : p
    );

    guardarListaPersistente(nuevaLista);
    setClienteExpediente(personaActualizada);

    try {
      await syncPersonaToFirestore(effectiveUserId, personaActualizada);
      if (onUpdatePersona) {
        onUpdatePersona(personaActualizada);
      }
      setFeedbackNotas('Notas notariales archivadas en el expediente del cliente.');
    } catch (err) {
      console.error('Error guardando notas en directorio_personas:', err);
      setFeedbackNotas('Error al sincronizar notas en la nube. Verifica tu conexión.');
    }
    setTimeout(() => setFeedbackNotas(''), 3500);
  };

  // Eliminar persona del estado local y localStorage
  const handleDeletePersona = (id: string) => {
    const personaEliminar = listaPersonas.find(p => p.id === id);
    const esRepresentante = listaPersonas.some(p => p.representante_id === id);
    
    if (esRepresentante) {
      const confirmar = window.confirm(
        'Esta persona física figura como Representante Legal de una entidad jurídica registrada. ¿Deseas eliminarla igualmente?'
      );
      if (!confirmar) return;
    }

    const nuevaLista = listaPersonas.filter(p => p.id !== id);
    guardarListaPersistente(nuevaLista);

    const effectiveUserId = workspaceId || currentUser?.uid || auth?.currentUser?.uid || userData?.tenant_id || userData?.uid || '';
    deletePersonaFromFirestore(id).catch(console.error);

    if (onDeletePersona) {
      onDeletePersona(id);
    }
    if (editingId === id) {
      resetFormulario();
    }
    if (clienteExpediente?.id === id) {
      setClienteExpediente(null);
    }

    setSuccessMsg(`Registro ${personaEliminar ? `"${personaEliminar.nombre}"` : ''} eliminado exitosamente.`);
    setTimeout(() => setSuccessMsg(''), 3500);
  };

  // Función Notarial para depurar y fusionar registros duplicados
  const handleDepurarDuplicados = async () => {
    setIsDepurando(true);
    try {
      const baseParaDepurar = (personas && personas.length > 0) ? personas : listaPersonas;
      const { listaLimpia, duplicadosEliminados, idsEliminados } = depurarDuplicadosLista(baseParaDepurar);

      if (duplicadosEliminados === 0) {
        setSuccessMsg('✓ Fichero auditado: No se detectaron registros duplicados.');
        setTimeout(() => setSuccessMsg(''), 3500);
        return;
      }

      // Eliminar registros secundarios de Firestore
      for (const idEliminado of idsEliminados) {
        if (onDeletePersona) {
          onDeletePersona(idEliminado);
        } else {
          deletePersonaFromFirestore(idEliminado).catch(console.error);
        }
      }

      // Actualizar registros principales/fusionados
      if (onUpdatePersona) {
        for (const p of listaLimpia) {
          onUpdatePersona(p);
        }
      }

      guardarListaPersistente(listaLimpia);
      setSuccessMsg(`⚡ Depuración notarial exitosa: Se unificaron ${duplicadosEliminados} registro(s) duplicado(s).`);
      setTimeout(() => setSuccessMsg(''), 5000);
    } catch (err) {
      console.error('Error al depurar duplicados:', err);
      setErrorMsg('Ocurrió un error al depurar los duplicados del fichero.');
      setTimeout(() => setErrorMsg(''), 4000);
    } finally {
      setIsDepurando(false);
    }
  };

  // Sincronización retroactiva: revisa pagarés y auto-registra firmantes faltantes en el Fichero de Personas
  const handleSincronizarFirmantesConFichero = async () => {
    if (isSyncingRetroactivo) return;
    setIsSyncingRetroactivo(true);
    setSyncFeedbackBanner(null);
    try {
      const effectiveWs = String(
        workspaceId || currentUser?.uid || auth?.currentUser?.uid || userData?.tenant_id || userData?.uid || ''
      ).trim();
      const pagaresFuente =
        pagaresEfectivos.length > 0 ? pagaresEfectivos : getPagaresFromStorage(effectiveWs);
      const basePersonas = [...listaPersonas];

      const res = sincronizarRetroactivoTodosLosPagares(
        pagaresFuente,
        basePersonas,
        (nueva) => {
          if (onAddPersona) {
            onAddPersona(nueva);
          }
        },
        effectiveWs
      );

      if (res.syncPromises && res.syncPromises.length > 0) {
        await Promise.allSettled(res.syncPromises);
      }

      if (res.agregadas.length > 0) {
        guardarListaPersistente(basePersonas);
      }

      setSyncFeedbackBanner(res.mensaje);
      setTimeout(() => setSyncFeedbackBanner(null), 7000);
    } catch (err) {
      console.error('Error al sincronizar firmantes con el Fichero de Personas:', err);
      setErrorMsg('Ocurrió un error al sincronizar los firmantes con el fichero.');
      setTimeout(() => setErrorMsg(''), 4000);
    } finally {
      setTimeout(() => setIsSyncingRetroactivo(false), 500);
    }
  };

  // Guardar persona (Crear o Actualizar) en directorio_personas
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    setErrorMsg('');
    setSuccessMsg('');

    // Validación Básica
    let nombreFinal = nombre.trim();
    let apellidoFinal = apellido.trim();

    if (!nombreFinal) {
      setErrorMsg(tipoPersona === 'física' ? 'El Nombre es obligatorio.' : 'La Razón Social es obligatoria.');
      return;
    }

    if (tipoPersona === 'física' && !apellidoFinal) {
      const partes = nombreFinal.split(/\s+/);
      if (partes.length >= 2) {
        const mid = Math.ceil(partes.length / 2);
        nombreFinal = partes.slice(0, mid).join(' ');
        apellidoFinal = partes.slice(mid).join(' ');
        setNombre(nombreFinal);
        setApellido(apellidoFinal);
      } else {
        setErrorMsg('El Apellido es obligatorio para personas físicas.');
        return;
      }
    }

    if (!nroDocumento.trim()) {
      setErrorMsg('El número de documento (C.I. o R.U.C.) es obligatorio.');
      return;
    }

    const docFinal = nroDocumento.trim();

    // Validar duplicado de documento y nombre con la máxima precisión notarial
    const candidato: Partial<Persona> = {
      id: editingId || undefined,
      nombre: nombreFinal,
      apellido: tipoPersona === 'física' ? apellidoFinal : '',
      nro_documento: docFinal,
      tipo_persona: tipoPersona
    };

    const baseComparar = (personas && personas.length > 0) ? personas : listaPersonas;
    const duplicado = buscarPersonaDuplicada(candidato, baseComparar, editingId);

    if (duplicado) {
      const nomDup = `${duplicado.nombre || ''} ${duplicado.apellido || ''}`.trim();
      setErrorMsg(`⚠️ No se puede guardar: Ya existe un interviniente registrado con este documento o identidad ("${nomDup}" - Doc: ${duplicado.nro_documento || ''}). No se permite el doble guardado.`);
      return;
    }

    setIsSubmitting(true);
    try {
      const representanteLegalValor = tipoPersona === 'física' 
        ? 'No aplica' 
        : (representanteId ? 'Asignado' : 'Sin Asignar');

      const activeUser = (currentUser || auth?.currentUser) as any;
      const uid = String(activeUser?.uid || auth?.currentUser?.uid || userData?.uid || '').trim();
      const effectiveUserId = String(workspaceId || uid || userData?.tenant_id || '').trim();

      if (!effectiveUserId && !uid) {
        setErrorMsg('No se detectó una sesión activa para guardar en Firestore.');
        return;
      }

      const nombreRazonSocial = tipoPersona === 'física'
        ? `${nombreFinal} ${apellidoFinal}`.trim()
        : nombreFinal;

      // 1. SI ES EDICIÓN: El ID ya existe y debe preservarse de forma intacta
      if (editingId) {
        const personaExistente = (personas && personas.length > 0 ? personas : listaPersonas).find(p => p.id === editingId);
        const registroFinal: Persona = normalizePersona(
          {
            ...(personaExistente || {}),
            id: editingId,
            tipo_persona: tipoPersona,
            nombre: nombreFinal,
            apellido: tipoPersona === 'física' ? apellidoFinal : '',
            nombre_o_razon_social: nombreRazonSocial,
            tipo_documento: tipoPersona === 'física' ? (docFinal.includes('-') ? 'RUC' : 'CI') : 'RUC',
            nro_documento: docFinal,
            documento_numero: docFinal,
            telefono: telefono.trim(),
            email: email.trim(),
            domicilio: domicilio.trim(),
            representante_id: tipoPersona === 'jurídica' ? (representanteId || '') : '',
            representanteLegal: representanteLegalValor,
            responsable: personaExistente?.responsable && personaExistente.responsable !== 'MONKEY BUSINESS IA' && personaExistente.responsable !== 'Titular' 
              ? personaExistente.responsable 
              : null,
            origen: personaExistente?.origen || (origenDnitActivo ? 'DNIT' : (tipoPersona === 'jurídica' && docFinal.includes('-') ? 'DNIT' : 'MANUAL')),
            notas_notariales: personaExistente?.notas_notariales || '',
            ownedByWorkspace: personaExistente?.ownedByWorkspace || effectiveUserId || uid,
            userId: uid || personaExistente?.userId || effectiveUserId,
            creator_id: personaExistente?.creator_id || uid,
            createdBy: personaExistente?.createdBy || uid,
          },
          editingId
        );

        await syncPersonaToFirestore(effectiveUserId, registroFinal);

        if (onUpdatePersona) {
          onUpdatePersona(registroFinal);
        }

        const baseParaActualizar = (personas && personas.length >= listaPersonas.length) ? personas : listaPersonas;
        const nuevaLista = baseParaActualizar.map(p => p.id === editingId ? registroFinal : p);
        guardarListaPersistente(nuevaLista);

        setSuccessMsg(`Datos de "${registroFinal.nombre}" actualizados exitosamente.`);
        resetFormulario();
        setTimeout(() => setSuccessMsg(''), 4000);

        if (onClose) {
          onClose();
        }
        return;
      }

      // 2. SI ES CREACIÓN NUEVA (editingId no existe)
      const nuevoId = `p-${Date.now()}`;
      const registroNuevo: Persona = normalizePersona(
        {
          id: nuevoId,
          tipo_persona: tipoPersona,
          nombre: nombreFinal,
          apellido: tipoPersona === 'física' ? apellidoFinal : '',
          nombre_o_razon_social: nombreRazonSocial,
          tipo_documento: tipoPersona === 'física' ? (docFinal.includes('-') ? 'RUC' : 'CI') : 'RUC',
          nro_documento: docFinal,
          documento_numero: docFinal,
          telefono: telefono.trim(),
          email: email.trim(),
          domicilio: domicilio.trim(),
          representante_id: tipoPersona === 'jurídica' ? (representanteId || '') : '',
          representanteLegal: representanteLegalValor,
          responsable: null,
          origen: origenDnitActivo ? 'DNIT' : (tipoPersona === 'jurídica' && docFinal.includes('-') ? 'DNIT' : 'MANUAL'),
          ownedByWorkspace: effectiveUserId || uid,
          userId: uid || effectiveUserId,
          creator_id: uid,
          createdBy: uid,
        },
        nuevoId
      );

      await syncPersonaToFirestore(effectiveUserId, registroNuevo);

      if (onAddPersona) {
        const agregado = onAddPersona(registroNuevo);
        if (agregado === false) {
          setErrorMsg(`⚠️ Ya existe un registro para esta persona o documento en el sistema.`);
          return;
        }
      }

      const baseParaAgregar = (personas && personas.length >= listaPersonas.length) ? personas : listaPersonas;
      const nuevaLista = [registroNuevo, ...baseParaAgregar];
      guardarListaPersistente(nuevaLista);

      setSuccessMsg(`Persona "${registroNuevo.nombre}" registrada en el fichero.`);
      resetFormulario();
      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (err: any) {
      console.error('Error guardando persona en directorio_personas:', err);
      setErrorMsg(err?.message || 'Error al guardar en Firestore. Por favor, intenta nuevamente.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // 5. Filtrado blindado en tiempo real con .filter()
  const listaFiltrada = useMemo(() => {
    const lista = Array.isArray(listaPersonas) ? listaPersonas : [];
    const term = (searchTerm ?? '').toString().trim().toLowerCase();

    return lista.filter(p => {
      if (!p) return false;
      const tipo = (p?.tipo_persona ?? 'física').toString().toLowerCase();
      const tipoNorm = tipo === 'juridica' ? 'jurídica' : (tipo === 'fisica' ? 'física' : tipo);
      if (filtroTipo !== 'todos' && tipoNorm !== filtroTipo) {
        return false;
      }

      if (!term) return true;

      const nombreMatch = (p?.nombre ?? '').toString().toLowerCase().includes(term);
      const apellidoMatch = (p?.apellido ?? '').toString().toLowerCase().includes(term);
      const razonMatch = (p?.nombre_o_razon_social ?? '').toString().toLowerCase().includes(term);
      const docMatch = (p?.nro_documento ?? p?.documento_numero ?? '').toString().toLowerCase().includes(term);
      const emailMatch = (p?.email ?? '').toString().toLowerCase().includes(term);

      return nombreMatch || apellidoMatch || razonMatch || docMatch || emailMatch;
    });
  }, [listaPersonas, searchTerm, filtroTipo]);

  const conteoFisicas = useMemo(() => (Array.isArray(listaPersonas) ? listaPersonas : []).filter(p => {
    if (!p) return false;
    const t = (p?.tipo_persona ?? '').toString().toLowerCase();
    return t === 'física' || t === 'fisica';
  }).length, [listaPersonas]);

  const conteoJuridicas = useMemo(() => (Array.isArray(listaPersonas) ? listaPersonas : []).filter(p => {
    if (!p) return false;
    const t = (p?.tipo_persona ?? '').toString().toLowerCase();
    return t === 'jurídica' || t === 'juridica';
  }).length, [listaPersonas]);

  // 6. Lógica de Expediente 360° para el cliente seleccionado
  const instrumentosVinculados = useMemo(() => {
    if (!clienteExpediente) return [];
    const id = clienteExpediente.id;
    const docLimpio = (clienteExpediente?.nro_documento ?? clienteExpediente?.documento_numero ?? '').toString().replace(/[^\d]/g, '');
    const nombreCliente = (clienteExpediente?.nombre ?? '').toString().toLowerCase();

    const pagaresList = Array.isArray(pagaresEfectivos) ? pagaresEfectivos : [];
    return pagaresList.filter(p => {
      if (!p) return false;
      if (p.status === 'anulado' || p.estado === 'Anulado') return false;

      const docAcreedor = (p?.acreedor_documento_raw ?? '').toString().replace(/[^\d]/g, '');
      const docDeudor = (p?.deudor_documento_raw ?? '').toString().replace(/[^\d]/g, '');

      const esDeudor = p.deudor_id === id || 
        (Boolean(docLimpio) && docDeudor === docLimpio) ||
        (Boolean(nombreCliente) && (p?.deudor_nombre_raw ?? '').toString().toLowerCase().includes(nombreCliente));

      const esAcreedor = p.acreedor_id === id ||
        (Boolean(docLimpio) && docAcreedor === docLimpio) ||
        (Boolean(nombreCliente) && (p?.acreedor_nombre_raw ?? '').toString().toLowerCase().includes(nombreCliente));

      const esCodeudor = p.codeudor1_id === id || p.codeudor2_id === id;

      return esDeudor || esAcreedor || esCodeudor;
    });
  }, [clienteExpediente, pagaresEfectivos]);

  // Resumen Financiero del Cliente 360°
  const resumenFinanciero = useMemo(() => {
    if (!clienteExpediente) return { totalDeudas: 0, totalPagado: 0, saldoPendiente: 0, totalAcreencias: 0 };
    
    let totalDeudas = 0;
    let totalPagado = 0;
    let totalAcreencias = 0;

    const id = clienteExpediente.id;
    const docLimpio = (clienteExpediente?.nro_documento ?? clienteExpediente?.documento_numero ?? '').toString().replace(/[^\d]/g, '');
    const nombreCliente = (clienteExpediente?.nombre ?? '').toString().toLowerCase();

    instrumentosVinculados.forEach(p => {
      if (!p) return;
      const docDeudor = (p?.deudor_documento_raw ?? '').toString().replace(/[^\d]/g, '');
      const esDeudor = p.deudor_id === id || (Boolean(docLimpio) && docDeudor === docLimpio) || 
        (Boolean(nombreCliente) && (p?.deudor_nombre_raw ?? '').toString().toLowerCase().includes(nombreCliente));

      const docAcreedor = (p?.acreedor_documento_raw ?? '').toString().replace(/[^\d]/g, '');
      const esAcreedor = p.acreedor_id === id || (Boolean(docLimpio) && docAcreedor === docLimpio) ||
        (Boolean(nombreCliente) && (p?.acreedor_nombre_raw ?? '').toString().toLowerCase().includes(nombreCliente));

      if (esDeudor) {
        totalDeudas += (p.valor_total || 0);
        if (p.cronograma && Array.isArray(p.cronograma)) {
          p.cronograma.forEach(cuota => {
            if (cuota && (cuota.pagado || cuota.estado === 'cobrado')) {
              totalPagado += (cuota.monto || 0);
            }
          });
        }
      }

      if (esAcreedor) {
        totalAcreencias += (p.valor_total || 0);
      }
    });

    const saldoPendiente = Math.max(0, totalDeudas - totalPagado);
    return { totalDeudas, totalPagado, saldoPendiente, totalAcreencias };
  }, [clienteExpediente, instrumentosVinculados]);

  // Buscar representante legal del cliente del expediente si es jurídica
  const representanteDelExpediente = useMemo(() => {
    if (!clienteExpediente || clienteExpediente.tipo_persona !== 'jurídica' || !clienteExpediente.representante_id) {
      return null;
    }
    return listaPersonas.find(p => p.id === clienteExpediente.representante_id);
  }, [clienteExpediente, listaPersonas]);

  return (
    <div className="space-y-5 md:space-y-6 w-full max-w-7xl mx-auto p-0 md:p-6 bg-transparent overflow-x-hidden">
      {/* Encabezado del Módulo */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 w-full min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="bg-slate-50 border border-slate-200 text-slate-700 rounded-lg p-2 shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xl font-semibold text-slate-900 tracking-tight truncate">
              {esSectorPublicoBeta ? 'Gestión de Proveedores y Legajos' : 'Directorio de Personas y Expedientes'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {esSectorPublicoBeta
                ? 'Registro de proveedores, validación DNIT/DNCP, historial contractual y observaciones UOC.'
                : 'Fichero unificado con historial crediticio, resumen de obligaciones y notas.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-medium text-slate-500 tabular-nums whitespace-nowrap shrink-0">
            {listaPersonas.length}{' '}
            {esSectorPublicoBeta
              ? (listaPersonas.length === 1 ? 'Proveedor registrado' : 'Proveedores registrados')
              : (listaPersonas.length === 1 ? 'Cliente registrado' : 'Clientes registrados')}
          </span>
        </div>
      </div>

      {/* Cartel Reglamentario */}
      <div className="p-4 bg-white border border-slate-200 rounded-xl flex items-start gap-3 shadow-sm w-full min-w-0">
        <ShieldCheck className="w-5 h-5 text-[#FF3131] shrink-0 mt-0.5" />
        <div className="text-xs text-slate-600 leading-relaxed min-w-0 break-words">
          {esSectorPublicoBeta ? (
            <>
              <strong className="text-slate-900 block mb-0.5">Aviso UOC de Registro y Validación de Proveedores:</strong>
              La carga de proveedores y representantes legales en este módulo constituye un registro administrativo preparatorio. Verifique la situación tributaria (DNIT) y el estado de habilitación ante la <strong>DNCP</strong> antes de formalizar adjudicaciones o contratos.
            </>
          ) : (
            <>
              <strong className="text-slate-900 block mb-0.5">Aviso Notarial de Resguardo y Validación:</strong>
              La identificación de comparecientes y representantes legales incorporados en este directorio constituye un borrador de datos preparatorios. Requiere la certificación de identidad, verificación de personería y sello del <strong>Escribano Titular</strong> para poseer validez legal administrativa.
            </>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-6 min-w-0">
        
        {/* Formulario de Registro / Edición (ARRIBA) */}
        <div id="formulario-persona" className="w-full min-w-0 bg-white p-4 md:p-6 rounded-2xl border border-slate-200 shadow-sm space-y-5">
          <div className="border-b border-slate-200 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 break-words">
                {editingId
                  ? (esSectorPublicoBeta ? 'Editar Proveedor' : 'Editar Cliente')
                  : (esSectorPublicoBeta ? 'Registrar Nuevo Proveedor' : 'Registrar Nuevo Cliente')}
              </h3>
              <p className="text-xs text-slate-500 break-words">
                {editingId
                  ? (esSectorPublicoBeta
                      ? 'Modifique los datos del proveedor y guarde los cambios.'
                      : 'Modifique los datos del interviniente y guarde los cambios.')
                  : (esSectorPublicoBeta
                      ? 'Complete los datos del proveedor o consulte DNIT / DNCP para validar su información oficial.'
                      : 'Complete los datos del cliente o consulte el DNIT para autocompletar la información oficial.')}
              </p>
            </div>
            {editingId && (
              <span className="px-2.5 py-1 text-[10px] font-bold uppercase rounded-lg bg-red-100 text-[#FF3131] border border-red-200 self-start sm:self-auto shrink-0">
                Edición Activa
              </span>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Selector de Tipo de Persona / Entidad (Editable manualmente para FÍSICA o JURÍDICA) */}
            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <label htmlFor="tipoPersona" className="block text-[11px] font-bold uppercase text-slate-700 tracking-wider">
                  Tipo de Entidad / Persona *
                </label>
                {editingId && (
                  <span className="text-[10px] text-amber-800 font-bold bg-amber-100/80 px-2 py-0.5 rounded border border-amber-300">
                    Edición manual habilitada
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center min-w-0">
                {/* Selector Dropdown (<select>) */}
                <div className="min-w-0">
                  <select
                    id="tipoPersona"
                    name="tipoPersona"
                    value={tipoPersona}
                    onChange={(e) => {
                      const nuevoTipo = e.target.value as TipoPersona;
                      setTipoPersona(nuevoTipo);
                      setErrorMsg('');
                    }}
                    className="w-full min-w-0 bg-white border border-slate-300 focus:border-[#FF3131] rounded-xl px-3 py-2 text-xs font-bold text-slate-900 outline-none transition-colors cursor-pointer shadow-xs"
                  >
                    <option value="física">FÍSICA</option>
                    <option value="jurídica">JURÍDICA</option>
                  </select>
                </div>

                {/* Botones de Selección / Radio */}
                <div className="flex flex-wrap items-center gap-4 px-1 md:px-2 min-w-0">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-700 hover:text-slate-900">
                    <input
                      type="radio"
                      name="tipoPersonaRadio"
                      value="física"
                      checked={tipoPersona === 'física'}
                      onChange={() => {
                        setTipoPersona('física');
                        setErrorMsg('');
                      }}
                      className="w-4 h-4 text-[#FF3131] focus:ring-[#FF3131] cursor-pointer"
                    />
                    <span>FÍSICA</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-700 hover:text-slate-900">
                    <input
                      type="radio"
                      name="tipoPersonaRadio"
                      value="jurídica"
                      checked={tipoPersona === 'jurídica'}
                      onChange={() => {
                        setTipoPersona('jurídica');
                        setErrorMsg('');
                      }}
                      className="w-4 h-4 text-[#FF3131] focus:ring-[#FF3131] cursor-pointer"
                    />
                    <span>JURÍDICA</span>
                  </label>
                </div>
              </div>
              <p className="text-[10px] text-slate-500">
                Permite sobrescribir manualmente cualquier clasificación del DNIT (Física vs Jurídica).
              </p>
            </div>

            {/* Campos condicionales */}
            {tipoPersona === 'física' ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 min-w-0">
                {/* Nombre */}
                <div className="min-w-0">
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1 tracking-wider w-full min-w-0">
                    Nombre(s) *
                  </label>
                  <input
                    type="text"
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    placeholder="Ej. Juan Carlos"
                    className="w-full min-w-0 bg-slate-50 border border-slate-200 focus:border-[#FF3131] rounded-xl p-2.5 text-xs font-bold text-slate-900 outline-none transition-colors"
                  />
                </div>

                {/* Apellido */}
                <div className="min-w-0">
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1 tracking-wider w-full min-w-0">
                    Apellido(s) *
                  </label>
                  <input
                    type="text"
                    value={apellido}
                    onChange={(e) => setApellido(e.target.value)}
                    placeholder="Ej. Pérez Gómez"
                    className="w-full min-w-0 bg-slate-50 border border-slate-200 focus:border-[#FF3131] rounded-xl p-2.5 text-xs font-bold text-slate-900 outline-none transition-colors"
                  />
                </div>

                {/* C.I. / R.U.C. con DNIT */}
                <div className="min-w-0">
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1 tracking-wider w-full min-w-0">
                    {esSectorPublicoBeta ? 'Nro. Documento (R.U.C. / C.I.) *' : 'Nro. Documento (CI / RUC) *'}
                  </label>
                  {esSectorPublicoBeta ? (
                    <div className="flex flex-wrap items-center gap-1.5 w-full min-w-0">
                      <input
                        type="text"
                        value={nroDocumento}
                        onChange={(e) => {
                          setNroDocumento(e.target.value);
                          if (dncpStatus) setDncpStatus(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleConsultarPersonaDnit();
                          }
                        }}
                        placeholder="Ej. 1.234.567 o 1234567-8"
                        className="flex-1 min-w-[130px] bg-slate-50 border border-slate-200 focus:border-[#FF3131] rounded-xl p-2.5 text-xs font-bold text-slate-900 outline-none transition-colors font-mono"
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={loadingDnit}
                          onClick={() => handleConsultarPersonaDnit()}
                          className={`px-2.5 py-2 ${
                            isDnitBlocked 
                              ? 'bg-slate-400 text-slate-100 hover:bg-slate-500 cursor-pointer' 
                              : 'bg-blue-600 hover:bg-blue-700 text-white'
                          } disabled:bg-slate-400 text-white rounded-xl text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 transition-colors shadow-xs cursor-pointer`}
                          title={isDnitBlocked ? "⚠️ Consulta bloqueada: Requiere un plan activo o periodo de prueba vigente para utilizar la conexión con el DNIT." : "Consultar documento en DNIT"}
                        >
                          {loadingDnit ? (
                            <Loader2 className="w-3 h-3 animate-spin text-white" />
                          ) : isDnitBlocked ? (
                            <Lock className="w-3 h-3 text-white/90" />
                          ) : (
                            <Search className="w-3 h-3 text-white" />
                          )}
                          <span>DNIT</span>
                        </button>
                        <button
                          type="button"
                          disabled={loadingDncp}
                          onClick={() => handleVerificarDncp()}
                          className="px-2.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 text-white rounded-xl text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 transition-colors shadow-xs cursor-pointer"
                          title="Verificar habilitación o sanción del proveedor en la DNCP"
                        >
                          {loadingDncp ? (
                            <Loader2 className="w-3 h-3 animate-spin text-white" />
                          ) : (
                            <Landmark className="w-3 h-3 text-white" />
                          )}
                          <span>Verificar DNCP</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="relative w-full min-w-0">
                      <input
                        type="text"
                        value={nroDocumento}
                        onChange={(e) => setNroDocumento(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleConsultarPersonaDnit();
                          }
                        }}
                        placeholder="Ej. 1.234.567 o 1234567-8"
                        className="w-full min-w-0 bg-slate-50 border border-slate-200 focus:border-[#FF3131] rounded-xl p-2.5 pr-20 text-xs font-bold text-slate-900 outline-none transition-colors font-mono"
                      />
                      <button
                        type="button"
                        disabled={loadingDnit}
                        onClick={() => handleConsultarPersonaDnit()}
                        className={`absolute right-1.5 top-1.5 px-2.5 py-1 ${
                          isDnitBlocked 
                            ? 'bg-slate-400 text-slate-100 hover:bg-slate-500 cursor-pointer' 
                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                        } disabled:bg-slate-400 text-white rounded-lg text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 transition-colors shadow-xs`}
                        title={isDnitBlocked ? "⚠️ Consulta bloqueada: Requiere un plan activo o periodo de prueba vigente para utilizar la conexión con el DNIT." : "Consultar documento en DNIT"}
                      >
                        {loadingDnit ? (
                          <Loader2 className="w-3 h-3 animate-spin text-white" />
                        ) : isDnitBlocked ? (
                          <Lock className="w-3 h-3 text-white/90" />
                        ) : (
                          <Search className="w-3 h-3 text-white" />
                        )}
                        <span>DNIT</span>
                      </button>
                    </div>
                  )}
                  {loadingDnit && (
                    <div className="mt-1.5 p-1.5 bg-slate-100 border border-slate-200 rounded-lg flex items-center gap-1.5 text-[11px] font-bold text-slate-800 animate-pulse">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF3131]" />
                      <span>Consultando registro DNIT...</span>
                    </div>
                  )}
                  {feedbackDnit && !loadingDnit && (
                    <p className={`mt-1.5 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border leading-tight ${
                      feedbackDnit.includes('⚠️') 
                        ? 'bg-amber-50 text-amber-900 border-amber-200 shadow-xs' 
                        : 'text-slate-700 bg-slate-100 border-slate-200'
                    }`}>
                      {feedbackDnit}
                    </p>
                  )}
                  {renderDncpVerificationCard()}
                  <p className="text-[10px] text-slate-500 mt-1">
                    Permite guardar C.I. sin dígito verificador. El DV se añade al consultar DNIT.
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 min-w-0">
                {/* Razón Social */}
                <div className="min-w-0">
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1 tracking-wider w-full min-w-0">
                    Nombre Completo / Razón Social *
                  </label>
                  <input
                    type="text"
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    placeholder="Ej. Agroganadera del Este S.A."
                    className="w-full min-w-0 bg-slate-50 border border-slate-200 focus:border-[#FF3131] rounded-xl p-2.5 text-xs font-bold text-slate-900 outline-none transition-colors"
                  />
                </div>

                {/* R.U.C. con DNIT */}
                <div className="min-w-0">
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1 tracking-wider w-full min-w-0">
                    Nro. Documento (R.U.C.) *
                  </label>
                  {esSectorPublicoBeta ? (
                    <div className="flex flex-wrap items-center gap-1.5 w-full min-w-0">
                      <input
                        type="text"
                        value={nroDocumento}
                        onChange={(e) => {
                          setNroDocumento(e.target.value);
                          if (dncpStatus) setDncpStatus(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleConsultarPersonaDnit();
                          }
                        }}
                        placeholder="Ej. 80012345-6"
                        className="flex-1 min-w-[130px] bg-slate-50 border border-slate-200 focus:border-[#FF3131] rounded-xl p-2.5 text-xs font-bold text-slate-900 outline-none transition-colors font-mono"
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={loadingDnit}
                          onClick={() => handleConsultarPersonaDnit()}
                          className={`px-2.5 py-2 ${
                            isDnitBlocked 
                              ? 'bg-slate-400 text-slate-100 hover:bg-slate-500 cursor-pointer' 
                              : 'bg-blue-600 hover:bg-blue-700 text-white'
                          } disabled:bg-slate-400 text-white rounded-xl text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 transition-colors shadow-xs cursor-pointer`}
                          title={isDnitBlocked ? "⚠️ Consulta bloqueada: Requiere un plan activo o periodo de prueba vigente para utilizar la conexión con el DNIT." : "Consultar RUC en DNIT (Acción voluntaria)"}
                        >
                          {loadingDnit ? (
                            <Loader2 className="w-3 h-3 animate-spin text-white" />
                          ) : isDnitBlocked ? (
                            <Lock className="w-3 h-3 text-white/90" />
                          ) : (
                            <Search className="w-3 h-3 text-white" />
                          )}
                          <span>DNIT</span>
                        </button>
                        <button
                          type="button"
                          disabled={loadingDncp}
                          onClick={() => handleVerificarDncp()}
                          className="px-2.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 text-white rounded-xl text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 transition-colors shadow-xs cursor-pointer"
                          title="Verificar habilitación o sanción del proveedor en la DNCP"
                        >
                          {loadingDncp ? (
                            <Loader2 className="w-3 h-3 animate-spin text-white" />
                          ) : (
                            <Landmark className="w-3 h-3 text-white" />
                          )}
                          <span>Verificar DNCP</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="relative w-full min-w-0">
                      <input
                        type="text"
                        value={nroDocumento}
                        onChange={(e) => setNroDocumento(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleConsultarPersonaDnit();
                          }
                        }}
                        placeholder="Ej. 80012345-6"
                        className="w-full min-w-0 bg-slate-50 border border-slate-200 focus:border-[#FF3131] rounded-xl p-2.5 pr-20 text-xs font-bold text-slate-900 outline-none transition-colors font-mono"
                      />
                      <button
                        type="button"
                        disabled={loadingDnit}
                        onClick={() => handleConsultarPersonaDnit()}
                        className={`absolute right-1.5 top-1.5 px-2.5 py-1 ${
                          isDnitBlocked 
                            ? 'bg-slate-400 text-slate-100 hover:bg-slate-500 cursor-pointer' 
                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                        } disabled:bg-slate-400 text-white rounded-lg text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 transition-colors shadow-xs`}
                        title={isDnitBlocked ? "⚠️ Consulta bloqueada: Requiere un plan activo o periodo de prueba vigente para utilizar la conexión con el DNIT." : "Consultar RUC en DNIT (Acción voluntaria)"}
                      >
                        {loadingDnit ? (
                          <Loader2 className="w-3 h-3 animate-spin text-white" />
                        ) : isDnitBlocked ? (
                          <Lock className="w-3 h-3 text-white/90" />
                        ) : (
                          <Search className="w-3 h-3 text-white" />
                        )}
                        <span>DNIT</span>
                      </button>
                    </div>
                  )}
                  {loadingDnit && (
                    <div className="mt-1.5 p-1.5 bg-slate-100 border border-slate-200 rounded-lg flex items-center gap-1.5 text-[11px] font-bold text-slate-800 animate-pulse">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF3131]" />
                      <span>Consultando registro DNIT...</span>
                    </div>
                  )}
                  {feedbackDnit && !loadingDnit && (
                    <p className={`mt-1.5 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border leading-tight ${
                      feedbackDnit.includes('⚠️') 
                        ? 'bg-amber-50 text-amber-900 border-amber-200 shadow-xs' 
                        : 'text-slate-700 bg-slate-100 border-slate-200'
                    }`}>
                      {feedbackDnit}
                    </p>
                  )}
                  {renderDncpVerificationCard()}
                  <p className="text-[10px] text-slate-500 mt-1">
                    R.U.C. con dígito verificador obtenido automáticamente al consultar DNIT.
                  </p>
                </div>

                {/* Selector de Representante Legal */}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <UserCheck className="w-4 h-4 text-slate-700 shrink-0" />
                    <label className="block text-[11px] font-bold uppercase text-slate-700 tracking-wider w-full min-w-0">
                      Representante Legal (Persona Física) *
                    </label>
                  </div>
                  <select
                    value={representanteId}
                    onChange={(e) => setRepresentanteId(e.target.value)}
                    className="w-full min-w-0 bg-white border border-slate-300 focus:border-[#FF3131] rounded-xl p-2 text-xs font-bold text-slate-900 outline-none transition-colors"
                  >
                    <option value="">-- Seleccionar Persona Física Firmante --</option>
                    {personasFisicas.map(pf => (
                      <option key={pf.id} value={pf.id}>
                        {pf.nombre} {pf.apellido || ''} (C.I. {pf.nro_documento})
                      </option>
                    ))}
                  </select>
                  {personasFisicas.length === 0 ? (
                    <p className="text-[10px] text-red-600 font-semibold leading-normal pt-0.5">
                      Aviso: Registra primero una Persona Física para poder asignarla como Representante Legal.
                    </p>
                  ) : (
                    <p className="text-[10px] text-slate-500 leading-normal">
                      {esSectorPublicoBeta
                        ? 'Para personas jurídicas proveedoras, asigne el representante legal o apoderado firmante.'
                        : 'Exigencia notarial: toda persona jurídica compareciente requiere apoderado firmante físico.'}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Teléfono, Email y Domicilio */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 min-w-0">
              <div className="min-w-0">
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1 tracking-wider w-full min-w-0">
                  Teléfono
                </label>
                <input
                  type="text"
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  placeholder="+595 981 ..."
                  className="w-full min-w-0 bg-slate-50 border border-slate-200 focus:border-[#FF3131] rounded-xl p-2.5 text-xs text-slate-900 outline-none transition-colors"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1 tracking-wider w-full min-w-0">
                  Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="correo@..."
                  className="w-full min-w-0 bg-slate-50 border border-slate-200 focus:border-[#FF3131] rounded-xl p-2.5 text-xs text-slate-900 outline-none transition-colors"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1 tracking-wider w-full min-w-0">
                  {esSectorPublicoBeta ? 'Domicilio Fiscal / Comercial' : 'Domicilio / Dirección Notarial'}
                </label>
                <input
                  type="text"
                  value={domicilio}
                  onChange={(e) => setDomicilio(e.target.value)}
                  placeholder="Dirección real, legal o comercial..."
                  className="w-full min-w-0 bg-slate-50 border border-slate-200 focus:border-[#FF3131] rounded-xl p-2.5 text-xs text-slate-900 outline-none transition-colors"
                />
              </div>
            </div>

            {/* Validación y Alertas Visuales */}
            {errorMsg && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-xs font-bold text-red-700 animate-pulse">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span className="break-words">{errorMsg}</span>
              </div>
            )}
            {successMsg && (
              <div className="p-3 bg-slate-100 border border-slate-300 rounded-xl flex items-center gap-2 text-xs font-bold text-slate-900">
                <Check className="w-4 h-4 text-[#FF3131] shrink-0" />
                <span className="break-words">{successMsg}</span>
              </div>
            )}

            {/* Botones de Acción */}
            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-1">
              {editingId && (
                <button
                  type="button"
                  onClick={resetFormulario}
                  className="w-full sm:w-auto px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors text-center"
                >
                  Cancelar
                </button>
              )}
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full sm:w-auto px-6 py-2.5 bg-[#FF3131] hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl font-bold text-xs uppercase tracking-wider shadow-sm transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : editingId ? (
                  <Check className="w-4 h-4" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>
                  {isSubmitting
                    ? 'Guardando...'
                    : editingId
                      ? 'Guardar Cambios'
                      : (esSectorPublicoBeta ? 'Registrar Proveedor' : 'Registrar Persona')}
                </span>
              </button>
            </div>
          </form>
        </div>

        {/* Directorio Enterprise / Proveedores con Buscador y Filtros (ABAJO - Ancho Completo) */}
        <div className="w-full min-w-0 bg-white p-4 md:p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 break-words">
                {esSectorPublicoBeta ? 'Directorio de Proveedores' : 'Directorio Enterprise'} ({listaFiltrada.length})
              </h3>
              <p className="text-[11px] text-slate-500 break-words">
                {esSectorPublicoBeta
                  ? 'Haz clic en cualquier proveedor para ver su legajo 360°'
                  : 'Haz clic en cualquier cliente para ver su Expediente 360°'}
              </p>
            </div>
            
            {/* Buscador Local Reactivo */}
            <div className="relative w-full sm:w-72 min-w-0">
              <input
                type="text"
                placeholder="Buscar por nombre, CI, RUC..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full min-w-0 bg-slate-50 border border-slate-200 focus:border-[#FF3131] rounded-xl pl-9 pr-8 py-2 text-xs font-bold text-slate-900 outline-none transition-colors"
              />
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Filtros Rápidos por Categoría y Control Notarial de Duplicados */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <button
                type="button"
                onClick={() => setFiltroTipo('todos')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  filtroTipo === 'todos' 
                    ? 'bg-slate-900 text-white' 
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                Todos ({listaPersonas.length})
              </button>
              <button
                type="button"
                onClick={() => setFiltroTipo('física')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  filtroTipo === 'física' 
                    ? 'bg-slate-900 text-white' 
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                Físicas ({conteoFisicas})
              </button>
              <button
                type="button"
                onClick={() => setFiltroTipo('jurídica')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  filtroTipo === 'jurídica' 
                    ? 'bg-slate-900 text-white' 
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                Jurídicas ({conteoJuridicas})
              </button>
            </div>

            {/* Herramienta de Sincronización de Firmantes y Auditoría de Duplicados */}
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => handleSincronizarFirmantesConFichero()}
                disabled={isSyncingRetroactivo}
                className="w-full sm:w-auto justify-center px-3 py-1.5 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                title="Detección retroactiva: Revisa todos los pagarés y auto-registra a los firmantes no fichados en el Fichero de Personas"
              >
                {isSyncingRetroactivo ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF3131] shrink-0" />
                ) : (
                  <UserCheck className="w-3.5 h-3.5 text-[#FF3131] shrink-0" />
                )}
                <span>{esSectorPublicoBeta ? 'Sincronizar Proveedores' : 'Sincronizar Firmantes con Fichero'}</span>
              </button>

              <button
                type="button"
                onClick={handleDepurarDuplicados}
                disabled={isDepurando}
                className="w-full sm:w-auto justify-center px-3 py-1.5 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                title="Escanear y depurar registros duplicados por documento o identidad"
              >
                {isDepurando ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600 shrink-0" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                )}
                <span>Auditar Duplicados</span>
                {totalDuplicadosCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-500 text-white font-black animate-pulse">
                    {totalDuplicadosCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {syncFeedbackBanner && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-950 p-3.5 rounded-2xl flex items-center justify-between gap-3 shadow-xs animate-fade-in">
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <p className="text-xs font-semibold text-emerald-900">{syncFeedbackBanner}</p>
              </div>
              <button
                type="button"
                onClick={() => setSyncFeedbackBanner(null)}
                className="text-emerald-700 hover:text-emerald-900 font-bold text-xs p-1 rounded-lg cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>
          )}

          {/* Banner Activo de Detección de Duplicados en el Fichero */}
          {totalDuplicadosCount > 0 && (
            <div className="p-4 bg-gradient-to-r from-amber-50 to-orange-50 border-2 border-amber-300 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-amber-950 shadow-sm animate-fade-in">
              <div className="flex items-start sm:items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400 text-amber-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5 text-amber-700" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <p className="font-bold text-sm text-amber-950">
                      Se detectaron {totalDuplicadosCount} registro(s) duplicado(s) en el Fichero
                    </p>
                    <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-200 text-amber-900 border border-amber-300">
                      Acción Notarial
                    </span>
                  </div>
                  <p className="text-xs text-amber-800 mt-0.5">
                    Coinciden por C.I. base, RUC con o sin Dígito Verificador o identidad de nombres. Puede fusionarlos para unificar su historial de pagarés y expediente en un único registro limpio.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDepurarDuplicados}
                disabled={isDepurando}
                className="px-4 py-2.5 bg-amber-600 hover:bg-amber-700 active:scale-95 text-white text-xs font-bold rounded-xl shrink-0 transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isDepurando ? (
                  <Loader2 className="w-4 h-4 animate-spin text-white" />
                ) : (
                  <Sparkles className="w-4 h-4 text-yellow-200" />
                )}
                <span>Fusionar y Eliminar Duplicados</span>
              </button>
            </div>
          )}

          {/* Vista Móvil en Tarjetas Verticales del Directorio */}
          <div className="md:hidden space-y-3">
            {listaFiltrada.length === 0 ? (
              <div className="py-10 px-4 text-center text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                <Users className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                <p className="font-bold text-sm text-slate-600">No se encontraron registros coincidentes.</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  {searchTerm
                    ? 'Intenta modificar el término de búsqueda o limpiar filtros.'
                    : (esSectorPublicoBeta ? 'Registra el primer proveedor con el formulario.' : 'Registra el primer cliente con el formulario.')}
                </p>
              </div>
            ) : (
              listaFiltrada.map((p) => {
                const repLegal = p.tipo_persona === 'jurídica' && p.representante_id
                  ? listaPersonas.find(rep => rep.id === p.representante_id)
                  : null;

                const nombreCompleto = p.tipo_persona === 'física' 
                  ? `${p.nombre} ${p.apellido || ''}`.trim() 
                  : p.nombre;

                return (
                  <div
                    key={p.id}
                    onClick={() => handleAbrirExpediente(p)}
                    className={`p-4 rounded-2xl border transition-all space-y-3 cursor-pointer ${
                      editingId === p.id
                        ? 'bg-red-50/40 border-red-200'
                        : 'bg-slate-50/70 border-slate-200 active:bg-slate-100'
                    }`}
                  >
                    {/* Cabecera tarjeta: Icono, Nombre y Badge FÍSICA/JURÍDICA */}
                    <div className="flex items-start justify-between gap-2.5 min-w-0">
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-xl bg-white text-slate-700 flex items-center justify-center shrink-0 border border-slate-200">
                          {p.tipo_persona === 'física' ? (
                            <User className="w-4 h-4" />
                          ) : (
                            <Building className="w-4 h-4 text-[#FF3131]" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <h4 className="font-bold text-sm text-slate-900 leading-snug break-words">
                            {nombreCompleto}
                          </h4>
                          <p className="text-[11px] font-mono font-bold text-slate-700 mt-0.5 break-all">
                            {p.tipo_documento}: {p.nro_documento}
                          </p>
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider shrink-0 ${
                        p.tipo_persona === 'física'
                          ? 'bg-white text-slate-800 border border-slate-200'
                          : 'bg-slate-800 text-white'
                      }`}>
                        {p.tipo_persona}
                      </span>
                    </div>

                    {/* Datos de contacto y domicilio */}
                    {(p.domicilio || p.telefono || p.email || p.tipo_persona === 'jurídica') && (
                      <div className="space-y-1.5 text-xs text-slate-600 pt-1 min-w-0">
                        {p.domicilio && (
                          <div className="flex items-start gap-1.5 min-w-0">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <span className="break-words min-w-0">{p.domicilio}</span>
                          </div>
                        )}
                        {p.telefono && (
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="break-all min-w-0">{p.telefono}</span>
                          </div>
                        )}
                        {p.email && (
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="break-all min-w-0">{p.email}</span>
                          </div>
                        )}
                        {p.tipo_persona === 'jurídica' && (
                          <div className="flex items-start gap-1.5 pt-0.5 min-w-0">
                            <UserCheck className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                            <span className="text-[11px] break-words min-w-0">
                              <strong className="text-slate-700">Rep. Legal:</strong>{' '}
                              {repLegal ? `${repLegal.nombre} ${repLegal.apellido || ''} (CI ${repLegal.nro_documento})` : 'Sin asignar'}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Botones táctiles en la parte inferior */}
                    <div
                      className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-200/80"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleAbrirExpediente(p)}
                        className="flex-1 py-2 px-3 text-xs font-bold rounded-xl text-slate-800 bg-white hover:bg-slate-100 border border-slate-200 transition-colors flex items-center justify-center gap-1.5"
                      >
                        <Eye className="w-3.5 h-3.5 text-[#FF3131]" />
                        <span>Ver 360°</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditPersona(p)}
                        className="flex-1 py-2 px-3 text-xs font-bold rounded-xl text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 transition-colors flex items-center justify-center gap-1.5"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Editar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePersona(p.id)}
                        className="py-2 px-3 text-xs font-bold rounded-xl text-red-600 bg-white hover:bg-red-50 border border-red-200 transition-colors flex items-center justify-center gap-1"
                        title="Eliminar registro"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Eliminar</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Tabla de Directorio Enterprise (Escritorio) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[700px]">
              <thead>
                <tr className="border-b border-slate-200 text-[10px] font-black uppercase text-slate-500 tracking-wider">
                  <th className="py-3 px-3">{esSectorPublicoBeta ? 'Proveedor / Razón Social' : 'Cliente / Interviniente'}</th>
                  <th className="py-3 px-3">Tipo / Documento</th>
                  <th className="py-3 px-3">Contacto</th>
                  <th className="py-3 px-3">Representante Legal</th>
                  <th className="py-3 px-3">Responsable</th>
                  <th className="py-3 px-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {listaFiltrada.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      <Users className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                      <p className="font-bold text-sm text-slate-600">No se encontraron registros coincidentes.</p>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {searchTerm
                          ? 'Intenta modificar el término de búsqueda o limpiar filtros.'
                          : (esSectorPublicoBeta ? 'Registra el primer proveedor con el formulario.' : 'Registra el primer cliente con el formulario.')}
                      </p>
                    </td>
                  </tr>
                ) : (
                  listaFiltrada.map((p) => {
                    const repLegal = p.tipo_persona === 'jurídica' && p.representante_id
                      ? listaPersonas.find(rep => rep.id === p.representante_id)
                      : null;

                    const nombreCompleto = p.tipo_persona === 'física' 
                      ? `${p.nombre} ${p.apellido || ''}`.trim() 
                      : p.nombre;

                    return (
                      <tr 
                        key={p.id} 
                        onClick={() => handleAbrirExpediente(p)}
                        className={`hover:bg-slate-100/70 transition-colors cursor-pointer group ${editingId === p.id ? 'bg-red-50/40' : ''}`}
                        title={esSectorPublicoBeta ? 'Haz clic para abrir el Legajo 360°' : 'Haz clic para abrir el Expediente 360°'}
                      >
                        {/* Nombre / Interviniente */}
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2">
                            <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 border border-slate-200 group-hover:border-[#FF3131] transition-colors">
                              {p.tipo_persona === 'física' ? (
                                <User className="w-4 h-4" />
                              ) : (
                                <Building className="w-4 h-4" />
                              )}
                            </div>
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-slate-900 leading-tight group-hover:text-[#FF3131] transition-colors">
                                  {nombreCompleto}
                                </span>
                              </div>
                              {p.domicilio && (
                                <span className="text-[10px] text-slate-500 truncate max-w-[180px] block" title={p.domicilio}>
                                  {p.domicilio}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Tipo y Documento */}
                        <td className="py-3 px-3">
                          <span className={`inline-block px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider mb-0.5 ${
                            p.tipo_persona === 'física' 
                              ? 'bg-slate-100 text-slate-800 border border-slate-200' 
                              : 'bg-slate-800 text-white'
                          }`}>
                            {p.tipo_persona}
                          </span>
                          <span className="text-slate-800 font-mono font-bold block text-[11px]">
                            {p.tipo_documento}: {p.nro_documento}
                          </span>
                        </td>

                        {/* Contacto */}
                        <td className="py-3 px-3 text-[11px] text-slate-600">
                          {p.telefono && (
                            <div className="flex items-center gap-1">
                              <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                              <span>{p.telefono}</span>
                            </div>
                          )}
                          {p.email && (
                            <div className="flex items-center gap-1">
                              <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="truncate max-w-[150px]" title={p.email}>{p.email}</span>
                            </div>
                          )}
                          {!p.telefono && !p.email && (
                            <span className="text-slate-400 italic text-[10px]">Sin contacto</span>
                          )}
                        </td>

                        {/* Representante Legal */}
                        <td className="py-3 px-3 text-xs">
                          {p.tipo_persona === 'jurídica' ? (
                            repLegal ? (
                              <div>
                                <span className="font-bold text-slate-900 block leading-tight">
                                  {repLegal.nombre} {repLegal.apellido || ''}
                                </span>
                                <span className="text-[10px] text-slate-500 font-mono">
                                  CI: {repLegal.nro_documento}
                                </span>
                              </div>
                            ) : (
                              <span className="text-[10px] font-bold text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded inline-block">
                                Sin Asignar
                              </span>
                            )
                          ) : (
                            <span className="text-slate-400 italic text-[11px]">No aplica</span>
                          )}
                        </td>

                        {/* Responsable */}
                        <td className="py-3 px-3 text-xs">
                          {p.responsable && p.responsable !== 'MONKEY BUSINESS IA' && p.responsable !== 'Titular' ? (
                            <span className="font-bold text-slate-800 text-[11px] truncate max-w-[120px] block" title={p.responsable}>
                              {p.responsable}
                            </span>
                          ) : (
                            <span className="text-slate-400 font-bold text-xs">-</span>
                          )}
                        </td>

                        {/* Acciones */}
                        <td className="py-3 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => handleAbrirExpediente(p)}
                              className="px-2.5 py-1.5 text-xs font-bold rounded-lg text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors flex items-center gap-1"
                              title="Ver Expediente 360°"
                            >
                              <Eye className="w-3.5 h-3.5 text-[#FF3131]" />
                              <span className="hidden sm:inline">360°</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleEditPersona(p)}
                              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                              title="Editar registro"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeletePersona(p.id)}
                              className="p-1.5 text-slate-400 hover:text-[#FF3131] hover:bg-red-50 rounded-lg transition-colors"
                              title="Eliminar registro"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

      </div>

      {/* ================= MODAL EXPEDIENTE 360° DEL CLIENTE ================= */}
      {clienteExpediente && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[92vh] animate-scale-in">
            
            {/* Cabecera del Modal Expediente */}
            <div className="p-4 md:p-5 bg-slate-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2 bg-slate-800 rounded-xl text-[#FF3131] border border-slate-700 shrink-0">
                  <FolderOpen className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base md:text-lg font-bold font-serif text-white">
                      {esSectorPublicoBeta ? 'Legajo de Proveedor 360°' : 'Expediente Notarial 360°'}
                    </h3>
                    <span className="px-2 py-0.5 text-[9px] font-black uppercase rounded bg-[#FF3131] text-white shrink-0">
                      Legajo #{clienteExpediente.id.replace('p-', '')}
                    </span>
                  </div>
                  <p className="text-slate-400 text-xs break-words">
                    {esSectorPublicoBeta
                      ? 'Auditoría de antecedentes, contrataciones y observaciones UOC'
                      : 'Auditoría de obligaciones, contratos notariales y antecedentes'}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const personaAEditar = clienteExpediente;
                    setClienteExpediente(null);
                    handleEditPersona(personaAEditar);
                  }}
                  className="px-3 py-1.5 text-xs font-bold rounded-xl bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 flex items-center gap-1.5 transition-colors cursor-pointer"
                  title={esSectorPublicoBeta ? 'Editar datos del proveedor en el formulario' : 'Editar datos del cliente en el formulario'}
                >
                  <Edit3 className="w-3.5 h-3.5 text-[#FF3131]" />
                  <span>{esSectorPublicoBeta ? 'Editar Proveedor' : 'Editar Cliente'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setClienteExpediente(null)}
                  className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
                  title="Cerrar Expediente"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Contenido con Scroll del Expediente */}
            <div className="p-4 md:p-6 space-y-5 md:space-y-6 overflow-y-auto flex-grow bg-slate-50/50">
              
              {/* 1. Cabecera de Identificación del Cliente */}
              <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                  <div className="flex items-center gap-3.5">
                    <div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-800 border border-slate-200 flex items-center justify-center shrink-0">
                      {clienteExpediente.tipo_persona === 'física' ? (
                        <User className="w-7 h-7 text-slate-700" />
                      ) : (
                        <Building className="w-7 h-7 text-[#FF3131]" />
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="text-lg font-black text-slate-900">
                          {clienteExpediente.tipo_persona === 'física' 
                            ? `${clienteExpediente.nombre} ${clienteExpediente.apellido || ''}`.trim()
                            : clienteExpediente.nombre}
                        </h4>
                        <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase ${
                          clienteExpediente.tipo_persona === 'física' 
                            ? 'bg-slate-100 text-slate-800 border border-slate-200' 
                            : 'bg-slate-900 text-white'
                        }`}>
                          Persona {clienteExpediente.tipo_persona}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 font-mono font-bold mt-0.5">
                        {clienteExpediente.tipo_documento}: {clienteExpediente.nro_documento}
                      </p>
                    </div>
                  </div>

                  {clienteExpediente.tipo_persona === 'jurídica' && (
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1">
                      <span className="text-[10px] font-black uppercase text-slate-500 tracking-wider block">
                        Representante Legal Autorizado
                      </span>
                      {representanteDelExpediente ? (
                        <div className="flex items-center gap-1.5 font-bold text-slate-900">
                          <UserCheck className="w-4 h-4 text-[#FF3131]" />
                          <span>{representanteDelExpediente.nombre} {representanteDelExpediente.apellido || ''}</span>
                          <span className="text-slate-500 font-mono text-[10px]">
                            (CI: {representanteDelExpediente.nro_documento})
                          </span>
                        </div>
                      ) : (
                        <span className="text-red-600 font-semibold text-[11px]">
                          Sin representante legal asignado
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 text-xs text-slate-600">
                  <div className="flex items-center gap-2">
                    <Phone className="w-4 h-4 text-slate-400 shrink-0" />
                    <span>{clienteExpediente.telefono || 'Sin teléfono registrado'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-slate-400 shrink-0" />
                    <span className="truncate">{clienteExpediente.email || 'Sin correo registrado'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
                    <span className="truncate">{clienteExpediente.domicilio || 'Sin domicilio registrado'}</span>
                  </div>
                </div>
              </div>

              {/* 2. Resumen Financiero del Cliente */}
              <div>
                <h4 className="text-xs font-black uppercase text-slate-500 tracking-wider mb-2.5">
                  Resumen Financiero Notarial
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* Total Deudas */}
                  <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-1">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-[10px] font-black uppercase tracking-wider">Total Obligaciones / Deuda</span>
                      <DollarSign className="w-4 h-4 text-slate-400" />
                    </div>
                    <p className="text-lg font-black text-slate-900">
                      {resumenFinanciero.totalDeudas.toLocaleString('es-PY')} <span className="text-xs font-semibold text-slate-500">Gs.</span>
                    </p>
                    <p className="text-[10px] text-slate-400">Pagarés donde figura como Deudor Principal</p>
                  </div>

                  {/* Cuotas Pagadas */}
                  <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-1">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-[10px] font-black uppercase tracking-wider">Cuotas Amortizadas</span>
                      <CheckCircle2 className="w-4 h-4 text-slate-700" />
                    </div>
                    <p className="text-lg font-black text-slate-800">
                      {resumenFinanciero.totalPagado.toLocaleString('es-PY')} <span className="text-xs font-semibold text-slate-500">Gs.</span>
                    </p>
                    <p className="text-[10px] text-slate-400">Total recaudado / liquidado en término</p>
                  </div>

                  {/* Saldo Pendiente */}
                  <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-1">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-[10px] font-black uppercase tracking-wider">Saldo Pendiente de Cobro</span>
                      <TrendingDown className="w-4 h-4 text-[#FF3131]" />
                    </div>
                    <p className="text-lg font-black text-[#FF3131]">
                      {resumenFinanciero.saldoPendiente.toLocaleString('es-PY')} <span className="text-xs font-semibold text-slate-500">Gs.</span>
                    </p>
                    <p className="text-[10px] text-slate-400">Capital pendiente de vencimiento o cobro</p>
                  </div>
                </div>
              </div>

              {/* 3. Historial de Pagarés e Instrumentos */}
              <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#FF3131]" />
                    <h4 className="text-xs font-black uppercase text-slate-800 tracking-wider">
                      Historial de Pagarés e Instrumentos Vinculados ({instrumentosVinculados.length})
                    </h4>
                  </div>
                </div>

                {instrumentosVinculados.length === 0 ? (
                  <div className="p-8 text-center text-slate-400 text-xs bg-slate-50 rounded-xl border border-dashed border-slate-200 space-y-1">
                    <FileText className="w-6 h-6 mx-auto text-slate-300" />
                    <p className="font-bold text-slate-700">No registra pagarés vigentes</p>
                    <p className="text-[11px] text-slate-400">Este cliente aún no ha sido vinculado como acreedor, deudor o codeudor en ningún instrumento.</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 text-[10px] font-black uppercase text-slate-400 tracking-wider">
                          <th className="py-2.5 px-3">Instrumento</th>
                          <th className="py-2.5 px-3">Rol del Cliente</th>
                          <th className="py-2.5 px-3">Contraparte</th>
                          <th className="py-2.5 px-3">Monto Total</th>
                          <th className="py-2.5 px-3">Estado</th>
                          <th className="py-2.5 px-3">Cronograma</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {instrumentosVinculados.map(pag => {
                          const docLimpio = (clienteExpediente?.nro_documento ?? clienteExpediente?.documento_numero ?? '').toString().replace(/[^\d]/g, '');
                          const docDeudor = (pag?.deudor_documento_raw ?? '').toString().replace(/[^\d]/g, '');
                          const docAcreedor = (pag?.acreedor_documento_raw ?? '').toString().replace(/[^\d]/g, '');
                          const nombreCliente = (clienteExpediente?.nombre ?? '').toString().toLowerCase();

                          const esDeudor = pag.deudor_id === clienteExpediente.id || 
                            (Boolean(docLimpio) && docDeudor === docLimpio) ||
                            (Boolean(nombreCliente) && (pag?.deudor_nombre_raw ?? '').toString().toLowerCase().includes(nombreCliente));

                          const esAcreedor = pag.acreedor_id === clienteExpediente.id ||
                            (Boolean(docLimpio) && docAcreedor === docLimpio) ||
                            (Boolean(nombreCliente) && (pag?.acreedor_nombre_raw ?? '').toString().toLowerCase().includes(nombreCliente));

                          const rol = esDeudor ? 'Deudor Principal' : esAcreedor ? 'Acreedor' : 'Co-Deudor';
                          const contraparte = esDeudor ? pag.acreedor_nombre_raw : pag.deudor_nombre_raw;

                          const cuotasPagas = pag.cronograma ? pag.cronograma.filter(c => c.pagado || c.estado === 'cobrado').length : 0;
                          const totalCuotas = pag.cronograma ? pag.cronograma.length : 0;

                          return (
                            <tr key={pag.id} className="hover:bg-slate-50 transition-colors">
                              <td className="py-3 px-3">
                                <span className="font-bold text-slate-900 block font-mono">
                                  Pagaré #{pag.correlativo}
                                </span>
                                <span className="text-[10px] text-slate-400 font-mono">
                                  {pag.certificado_firmas_nro ? `Cert. ${pag.certificado_firmas_nro}` : 'Sin cert.'}
                                </span>
                              </td>
                              <td className="py-3 px-3">
                                <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider ${
                                  esDeudor 
                                    ? 'bg-red-50 text-red-700 border border-red-200' 
                                    : 'bg-slate-100 text-slate-800 border border-slate-200'
                                }`}>
                                  {rol}
                                </span>
                              </td>
                              <td className="py-3 px-3 text-slate-700 font-semibold truncate max-w-[160px]" title={contraparte}>
                                {contraparte || 'Sin especificar'}
                              </td>
                              <td className="py-3 px-3 font-bold text-slate-900">
                                {pag.valor_total?.toLocaleString('es-PY')} {pag.moneda || 'PYG'}
                              </td>
                              <td className="py-3 px-3">
                                <span className="px-2 py-0.5 rounded text-[9px] font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200">
                                  {pag.estado || 'Pendiente'}
                                </span>
                              </td>
                              <td className="py-3 px-3">
                                <span className="text-[11px] font-bold text-slate-700 font-mono">
                                  {cuotasPagas}/{totalCuotas} cuotas
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* 4. Notas Notariales / Observaciones (Guardable en localStorage) */}
              <div className="bg-white p-4 md:p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-4 h-4 text-slate-700 shrink-0" />
                    <h4 className="text-xs font-black uppercase text-slate-800 tracking-wider break-words">
                      {esSectorPublicoBeta ? 'Notas y Observaciones UOC' : 'Notas Notariales & Observaciones del Titular'}
                    </h4>
                  </div>
                  <span className="text-[10px] text-slate-400">
                    Guardado persistente en almacenamiento local
                  </span>
                </div>

                <textarea
                  rows={3}
                  value={notasNotarialesTexto}
                  onChange={(e) => setNotasNotarialesTexto(e.target.value)}
                  placeholder={
                    esSectorPublicoBeta
                      ? 'Registra antecedentes del proveedor, observaciones de UOC, resoluciones o notas de seguimiento...'
                      : 'Registra antecedentes notariales, cumplimiento de obligaciones, poderes presentados o cualquier observación relevante para la Escribanía...'
                  }
                  className="w-full bg-slate-50 border border-slate-200 focus:border-[#FF3131] rounded-xl p-3 text-xs text-slate-900 outline-none resize-none transition-colors"
                />

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                  {feedbackNotas ? (
                    <span className="text-xs font-bold text-slate-900 bg-slate-100 border border-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-[#FF3131]" />
                      <span>{feedbackNotas}</span>
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-400">
                      {esSectorPublicoBeta
                        ? 'Estas observaciones son de uso interno de la UOC.'
                        : 'Estas observaciones son estrictamente de uso interno para la Notaría.'}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleGuardarNotasExpediente}
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors shadow-sm"
                  >
                    <Save className="w-3.5 h-3.5 text-[#FF3131]" />
                    <span>Guardar Notas</span>
                  </button>
                </div>
              </div>

            </div>

            {/* Footer del Modal */}
            <div className="p-4 bg-white border-t border-slate-200 flex items-center justify-between shrink-0">
              <span className="text-xs text-slate-500 font-semibold hidden sm:inline">
                {esSectorPublicoBeta ? 'Legajo vinculado a' : 'Expediente vinculado a'} {clienteExpediente.nombre}
              </span>
              <button
                type="button"
                onClick={() => setClienteExpediente(null)}
                className="w-full sm:w-auto px-6 py-2.5 bg-[#FF3131] hover:bg-red-700 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors shadow-sm text-center"
              >
                {esSectorPublicoBeta ? 'Cerrar Legajo' : 'Cerrar Expediente'}
              </button>
            </div>

          </div>
        </div>
      )}
    </div>
  );
};
