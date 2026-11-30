import React, { useState, useEffect, useRef, useMemo } from 'react';
import { 
  Bell, 
  CheckCheck, 
  CheckCircle2, 
  AlertTriangle, 
  Clock, 
  Check, 
  Calendar,
  MessageSquare,
  Briefcase
} from 'lucide-react';
import { Expediente, Pagare } from '../types';
import { calcularAlertasNotariales, AlertaNotarial } from './ConfiguracionTab';
import {
  calcDaysUntil,
  buildExpedienteDismissKeys,
  loadDiscardedExpKeys,
  loadLocalPlazoChecksForExpediente,
} from './ExpedientesTab';
import { auth, db } from '../services/auth';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';

const ALERTAS_LEIDAS_KEY_PREFIX = 'olga_alertas_leidas_ids_';

export interface NotificationBellProps {
  pagares?: Pagare[];
  expedientes?: Expediente[];
  onSelectPagare?: (pagareId: string) => void;
  onSelectExpediente?: (expedienteId: string) => void;
  currentUser?: any;
  workspaceId?: string;
  esAbogado?: boolean;
  esMinisterioPublico?: boolean;
}

interface AlertaJudicial {
  id: string;
  expedienteId: string;
  caratula: string;
  nroExpediente: string;
  tituloPlazo: string;
  fechaVencimiento: string;
  diasRestantes: number;
  tipoAlerta: 'vencida' | 'proxima';
  leida: boolean;
}

const getAlertasLeidasStorageKey = (uid: string | null): string | null =>
  uid ? `${ALERTAS_LEIDAS_KEY_PREFIX}${uid}` : null;

const loadAlertasLeidasForUser = (uid: string | null): string[] => {
  const key = getAlertasLeidasStorageKey(uid);
  if (!key) return [];
  try {
    const stored = localStorage.getItem(key);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
};

export const NotificationBell: React.FC<NotificationBellProps> = ({
  pagares = [],
  expedientes = [],
  onSelectPagare,
  onSelectExpediente,
  currentUser,
  workspaceId,
  esAbogado = false,
  esMinisterioPublico = false
}) => {
  const [dropdownAbierto, setDropdownAbierto] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeUid, setActiveUid] = useState<string | null>(
    String(currentUser?.uid || auth.currentUser?.uid || '').trim() || null
  );

  useEffect(() => {
    const syncUid = (authUid?: string | null) => {
      const nextUid = String(currentUser?.uid || authUid || '').trim() || null;
      setActiveUid(nextUid);
    };
    syncUid(auth.currentUser?.uid);
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      syncUid(user?.uid);
    });
    return () => unsubscribe();
  }, [currentUser?.uid]);

  const effectiveWorkspaceId = String(workspaceId || activeUid || '').trim();

  // Almacenar IDs de alertas marcadas como leídas aisladas estrictamente por UID
  const [alertasLeidasIds, setAlertasLeidasIds] = useState<string[]>(() =>
    loadAlertasLeidasForUser(currentUser?.uid || auth.currentUser?.uid || null)
  );

  useEffect(() => {
    setAlertasLeidasIds(loadAlertasLeidasForUser(activeUid));
  }, [activeUid]);

  const persistAlertasLeidas = (updated: string[]) => {
    setAlertasLeidasIds(updated);
    const key = getAlertasLeidasStorageKey(activeUid);
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify(updated));
    } catch {}
  };

  const [ticketsNotificados, setTicketsNotificados] = useState<any[]>([]);

  useEffect(() => {
    const uid = String(activeUid || currentUser?.uid || auth.currentUser?.uid || '').trim();
    setTicketsNotificados([]);
    if (!uid) {
      return;
    }

    const q = query(
      collection(db, 'support_tickets'), 
      where('userId', '==', uid)
    );
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const tickets: any[] = [];
      snapshot.forEach(docSnap => {
        const data = docSnap.data();
        const docUid = String(data?.userId || '').trim();
        if (docUid !== uid) return;
        if (data.estado === 'en_proceso' || data.estado === 'resuelto') {
          tickets.push({ id: docSnap.id, ...data });
        }
      });
      setTicketsNotificados(tickets);
    }, (err) => {
      console.error("Error listening to support tickets:", err);
    });
    return () => unsubscribe();
  }, [activeUid, currentUser]);

  const allowedOwnerIds = useMemo(() => {
    const ids = new Set<string>();
    const cleanUid = String(activeUid || '').trim();
    const cleanWs = String(effectiveWorkspaceId || '').trim();
    if (cleanUid && cleanUid !== 'anon') ids.add(cleanUid);
    if (cleanWs && cleanWs !== 'anon') ids.add(cleanWs);
    return ids;
  }, [activeUid, effectiveWorkspaceId]);

  // Pagarés activos: únicamente los de la cuenta/workspace autenticado actual (sin fallback a localStorage global)
  const pagaresEfectivos = useMemo(() => {
    if (esMinisterioPublico || !activeUid || !Array.isArray(pagares) || pagares.length === 0) {
      return [];
    }
    return pagares.filter((pag: any) => {
      if (!pag || typeof pag !== 'object') return false;
      const ownerCandidates = [pag.userId, pag.ownedByWorkspace, pag.creator_id]
        .map((v) => String(v || '').trim())
        .filter(Boolean);
      if (ownerCandidates.length === 0) return false;
      return ownerCandidates.some((id) => allowedOwnerIds.has(id));
    });
  }, [pagares, activeUid, allowedOwnerIds, esMinisterioPublico]);

  // Cálculo Dinámico en Tiempo Real de Alertas Notariales
  const alertasNotariales = useMemo(() => {
    return calcularAlertasNotariales(pagaresEfectivos, alertasLeidasIds);
  }, [pagaresEfectivos, alertasLeidasIds]);

  // Cálculo Dinámico en Tiempo Real de Plazos Judiciales (<= 5 días o vencidos) aislados estrictamente por cuenta/workspace activo
  const alertasJudiciales = useMemo<AlertaJudicial[]>(() => {
    if (!esAbogado) {
      return [];
    }
    const sessionUid = String(currentUser?.uid || activeUid || '').trim();
    if (!sessionUid || allowedOwnerIds.size === 0 || !Array.isArray(expedientes) || expedientes.length === 0) {
      return [];
    }
    const explicitWorkspaceId = String(workspaceId || '').trim();
    const discardedSet = esAbogado ? new Set(loadDiscardedExpKeys(sessionUid)) : null;

    const isExpedienteOwnedByActiveSession = (exp: Expediente): boolean => {
      const ownerUserId = String(exp.userId || '').trim();
      const ownerWorkspaceId = String(exp.ownedByWorkspace || '').trim();

      // Exigir propietario explícito (nunca emparejar por creator_id ni permitir registros huérfanos)
      if (!ownerUserId && !ownerWorkspaceId) return false;

      // Si el expediente pertenece a otro workspace, rechazar siempre (evita cruces con cuentas admin)
      if (ownerWorkspaceId && !allowedOwnerIds.has(ownerWorkspaceId)) {
        return false;
      }

      // Si tiene userId explícito de otra cuenta, solo aceptar si comparte explícitamente el workspaceId activo
      if (ownerUserId && !allowedOwnerIds.has(ownerUserId)) {
        if (!(explicitWorkspaceId && ownerWorkspaceId === explicitWorkspaceId)) {
          return false;
        }
      }

      return (
        (Boolean(ownerUserId) && allowedOwnerIds.has(ownerUserId)) ||
        (Boolean(ownerWorkspaceId) && allowedOwnerIds.has(ownerWorkspaceId))
      );
    };

    const list: AlertaJudicial[] = [];
    expedientes.forEach((exp) => {
      if (!exp || exp.anulado === true || exp.eliminado === true || exp.estado === 'Finalizado') return;
      if (!isExpedienteOwnedByActiveSession(exp)) return;

      if (discardedSet && discardedSet.size > 0) {
        const expKeys = buildExpedienteDismissKeys(exp);
        if (expKeys.some((k) => discardedSet.has(k))) return;
      }

      const localChecks = esAbogado ? loadLocalPlazoChecksForExpediente(sessionUid, exp.id) : null;

      (exp.plazos || []).forEach((plazo) => {
        if (!plazo || !plazo.fechaVencimiento) return;
        const localOverride = localChecks?.[plazo.id];
        const isCompleted = localOverride ? localOverride.completado === true : plazo.completado === true;
        if (isCompleted) return;
        const dias = calcDaysUntil(plazo.fechaVencimiento);
        if (dias === null || dias > 5) return;
        const alertId = `exp_${exp.id}_${plazo.id}`;
        list.push({
          id: alertId,
          expedienteId: exp.id,
          caratula: exp.caratula || 'Expediente sin carátula',
          nroExpediente: exp.nroExpediente ? `${exp.nroExpediente}/${exp.anio || ''}` : '',
          tituloPlazo: plazo.titulo || 'Plazo procesal',
          fechaVencimiento: plazo.fechaVencimiento,
          diasRestantes: dias,
          tipoAlerta: dias <= 0 ? 'vencida' : 'proxima',
          leida: alertasLeidasIds.includes(alertId),
        });
      });
    });
    list.sort((a, b) => a.diasRestantes - b.diasRestantes);
    return list;
  }, [expedientes, alertasLeidasIds, activeUid, currentUser?.uid, workspaceId, allowedOwnerIds, esAbogado]);

  // Cantidad real de incidencias no leídas
  const totalAlertasNoLeidas = useMemo(() => {
    const noLeidasNotariales = alertasNotariales.filter(a => !a.leida).length;
    const noLeidasJudiciales = alertasJudiciales.filter(a => !a.leida).length;
    const noLeidasTickets = ticketsNotificados.filter(t => {
      const ticketKey = `ticket_${t.id}_${t.estado}`;
      return !alertasLeidasIds.includes(ticketKey);
    }).length;
    return noLeidasNotariales + noLeidasJudiciales + noLeidasTickets;
  }, [alertasNotariales, alertasJudiciales, ticketsNotificados, alertasLeidasIds]);

  const totalAlertas = totalAlertasNoLeidas;

  // Cerrar dropdown al hacer clic fuera
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setDropdownAbierto(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const marcarTodasComoLeidas = () => {
    const allNotarialIds = alertasNotariales.map(a => a.id);
    const allJudicialIds = alertasJudiciales.map(a => a.id);
    const allTicketIds = ticketsNotificados.map(t => `ticket_${t.id}_${t.estado}`);
    const updated = Array.from(new Set([...alertasLeidasIds, ...allNotarialIds, ...allJudicialIds, ...allTicketIds]));
    persistAlertasLeidas(updated);
  };

  const marcarTicketLeido = (ticket: any) => {
    const ticketKey = `ticket_${ticket.id}_${ticket.estado}`;
    let updated: string[];
    if (alertasLeidasIds.includes(ticketKey)) {
      updated = alertasLeidasIds.filter(item => item !== ticketKey);
    } else {
      updated = [...alertasLeidasIds, ticketKey];
    }
    persistAlertasLeidas(updated);
  };

  const alternarLeidaAlerta = (alerta: AlertaNotarial) => {
    const id = alerta.id;
    let updated: string[];
    if (alertasLeidasIds.includes(id)) {
      updated = alertasLeidasIds.filter(item => item !== id);
    } else {
      updated = [...alertasLeidasIds, id];
    }
    persistAlertasLeidas(updated);

    if (onSelectPagare && alerta.pagareId) {
      onSelectPagare(alerta.pagareId);
      setDropdownAbierto(false);
    }
  };

  const alternarLeidaJudicial = (alerta: AlertaJudicial) => {
    if (!esAbogado) return;
    const id = alerta.id;
    const updated = alertasLeidasIds.includes(id)
      ? alertasLeidasIds
      : [...alertasLeidasIds, id];
    persistAlertasLeidas(updated);

    if (onSelectExpediente && alerta.expedienteId) {
      onSelectExpediente(alerta.expedienteId);
      setDropdownAbierto(false);
    }
  };

  const restablecerLeidas = () => {
    setAlertasLeidasIds([]);
    const key = getAlertasLeidasStorageKey(activeUid);
    if (!key) return;
    try {
      localStorage.removeItem(key);
    } catch {}
  };

  return (
    <div className="relative" ref={containerRef}>
      {/* Botón de la Campana */}
      <button
        type="button"
        onClick={() => setDropdownAbierto(prev => !prev)}
        className="relative p-2 sm:p-2.5 bg-slate-900 hover:bg-slate-800 text-slate-200 hover:text-white rounded-xl border border-slate-700 transition-all flex items-center justify-center shadow-sm"
        title={
          esMinisterioPublico
            ? 'Centro de Alertas (Ministerio Público y Notificaciones)'
            : esAbogado
              ? 'Centro de Alertas (Plazos Procesales y Notificaciones)'
              : 'Centro de Alertas Notariales (Vencimientos y Cuotas)'
        }
        aria-label="Notificaciones"
      >
        <Bell className="w-4 h-4 sm:w-5 sm:h-5" />
        {totalAlertas > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] sm:min-w-[20px] h-4 sm:h-5 px-1 sm:px-1.5 bg-[#FF3131] text-white text-[9px] sm:text-[10px] font-black rounded-full flex items-center justify-center shadow-md animate-pulse">
            {totalAlertas}
          </span>
        )}
      </button>

      {/* Popover Desplegable Global */}
      {dropdownAbierto && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-24px)] bg-white rounded-2xl border border-slate-200 shadow-2xl z-50 overflow-hidden animate-scale-in text-slate-900">
          <div className="p-4 bg-slate-900 text-white flex items-center justify-between gap-2 border-b border-slate-800">
            <div className="flex items-center gap-2 min-w-0">
              <Bell className="w-4 h-4 text-[#FF3131] shrink-0" />
              <span className="text-xs font-bold uppercase tracking-wider truncate">
                Centro de Alertas ({totalAlertas})
              </span>
            </div>
            {totalAlertasNoLeidas > 0 && (
              <button
                type="button"
                onClick={marcarTodasComoLeidas}
                className="text-[10px] text-slate-300 hover:text-white flex items-center gap-1 font-semibold transition-colors shrink-0 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5 text-[#FF3131]" />
                <span>Marcar leídas</span>
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {ticketsNotificados.map(ticket => {
              const isResuelto = ticket.estado === 'resuelto';
              const ticketKey = `ticket_${ticket.id}_${ticket.estado}`;
              const isLeida = alertasLeidasIds.includes(ticketKey);
              return (
                <div 
                  key={ticket.id} 
                  onClick={() => marcarTicketLeido(ticket)}
                  className={`p-4 border-b transition-colors cursor-pointer ${
                    isResuelto 
                      ? (isLeida ? 'border-emerald-100 bg-white opacity-70' : 'border-emerald-100 bg-emerald-50/80 hover:bg-emerald-50') 
                      : (isLeida ? 'border-blue-100 bg-white opacity-70' : 'border-blue-100 bg-blue-50/80 hover:bg-blue-50')
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider border ${
                      isResuelto 
                        ? 'text-emerald-700 bg-emerald-100/80 border-emerald-200' 
                        : 'text-blue-700 bg-blue-100/80 border-blue-200'
                    }`}>
                      <MessageSquare className="w-3 h-3"/> {isResuelto ? 'SOPORTE RESUELTO' : 'SOPORTE EN PROCESO'}
                    </span>
                    {!isLeida ? (
                      <span className="w-2 h-2 rounded-full bg-[#FF3131] shrink-0" title="No leída" />
                    ) : (
                      <Check className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </div>
                  <h4 className="text-xs font-bold text-slate-900 mb-1">
                    Actualización sobre tu consulta
                  </h4>
                  <p className="text-[11px] leading-relaxed text-slate-700">
                    {ticket.respuestaAdmin || (isResuelto ? 'Tu consulta ha sido resuelta.' : 'Hemos recibido tu consulta y nuestro equipo ya está trabajando en ella.')}
                  </p>
                </div>
              );
            })}

            {alertasJudiciales.map((alerta) => (
              <div
                key={alerta.id}
                onClick={() => alternarLeidaJudicial(alerta)}
                className={`p-3.5 hover:bg-slate-50 transition-colors cursor-pointer text-left ${
                  !alerta.leida
                    ? (alerta.tipoAlerta === 'vencida' ? 'bg-red-50/50' : 'bg-amber-50/40')
                    : 'opacity-70'
                }`}
              >
                <div className="flex items-start justify-between gap-2 mb-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`px-2 py-0.5 text-[9px] font-black uppercase rounded flex items-center gap-1 ${
                        alerta.tipoAlerta === 'vencida'
                          ? 'bg-red-100 text-red-700 border border-red-200'
                          : 'bg-amber-100 text-amber-800 border border-amber-200'
                      }`}
                    >
                      <Briefcase className="w-3 h-3" />
                      <span>
                        {alerta.diasRestantes < 0
                          ? `Plazo Vencido (${Math.abs(alerta.diasRestantes)}d)`
                          : alerta.diasRestantes === 0
                            ? 'Vence HOY'
                            : `Plazo Judicial (${alerta.diasRestantes}d)`}
                      </span>
                    </span>
                    {alerta.nroExpediente && (
                      <span className="text-[10px] text-slate-500 font-mono font-semibold">
                        Expte. {alerta.nroExpediente}
                      </span>
                    )}
                  </div>
                  {!alerta.leida ? (
                    <span className="w-2 h-2 rounded-full bg-[#FF3131] shrink-0 mt-1" title="No leída" />
                  ) : (
                    <Check className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                  )}
                </div>
                <span className={`text-xs font-bold block ${!alerta.leida ? 'text-slate-900' : 'text-slate-600'}`}>
                  {alerta.tituloPlazo}
                </span>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-snug truncate">
                  {alerta.caratula}
                </p>
                <div className="flex items-center justify-between text-[10px] text-slate-400 mt-1.5 pt-1 border-t border-slate-100">
                  <span className="flex items-center gap-1 font-mono">
                    <Calendar className="w-3 h-3 text-slate-400" />
                    {alerta.fechaVencimiento}
                  </span>
                  <span className="font-bold text-indigo-700">Ver Expediente →</span>
                </div>
              </div>
            ))}

            {alertasNotariales.length === 0 && alertasJudiciales.length === 0 && ticketsNotificados.length === 0 ? (
              <div className="p-8 text-center text-slate-500 space-y-2">
                <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-400 mx-auto flex items-center justify-center">
                  <CheckCircle2 className="w-5 h-5 text-slate-400" />
                </div>
                <p className="text-xs font-bold text-slate-800">No hay alertas pendientes</p>
                <p className="text-[11px] text-slate-400 max-w-[240px] mx-auto leading-relaxed">
                  {esMinisterioPublico
                    ? 'Todas tus actuaciones fiscales y notificaciones se encuentran al día.'
                    : esAbogado
                      ? 'Todos tus plazos procesales y alertas se encuentran al día en los próximos 5 días.'
                      : 'Todos los pagarés, plazos procesales y cuotas se encuentran al día en los próximos 5 días.'}
                </p>
              </div>
            ) : (
              alertasNotariales.map((alerta) => (
                <div
                  key={alerta.id}
                  onClick={() => alternarLeidaAlerta(alerta)}
                  className={`p-3.5 hover:bg-slate-50 transition-colors cursor-pointer text-left ${
                    !alerta.leida 
                      ? (alerta.tipo === 'vencida' ? 'bg-red-50/40' : 'bg-amber-50/30') 
                      : 'opacity-70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`px-2 py-0.5 text-[9px] font-black uppercase rounded flex items-center gap-1 ${
                          alerta.tipo === 'vencida'
                            ? 'bg-red-100 text-red-700 border border-red-200'
                            : 'bg-amber-100 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {alerta.tipo === 'vencida' ? (
                          <>
                            <AlertTriangle className="w-3 h-3 text-red-600" />
                            <span>Cuota Vencida</span>
                          </>
                        ) : (
                          <>
                            <Clock className="w-3 h-3 text-amber-700" />
                            <span>Vencimiento Inminente</span>
                          </>
                        )}
                      </span>
                      <span className="text-[10px] text-slate-500 font-mono font-semibold">
                        #{alerta.correlativo}
                      </span>
                    </div>

                    {!alerta.leida ? (
                      <span className="w-2 h-2 rounded-full bg-[#FF3131] shrink-0 mt-1" title="No leída" />
                    ) : (
                      <span title="Leída" className="shrink-0">
                        <Check className="w-3.5 h-3.5 text-slate-400 mt-0.5" />
                      </span>
                    )}
                  </div>

                  <span className={`text-xs font-bold block ${!alerta.leida ? 'text-slate-900' : 'text-slate-600'}`}>
                    {alerta.titulo}
                  </span>

                  <p className="text-[11px] text-slate-600 mt-1 leading-snug">
                    {alerta.detalle}
                  </p>

                  <div className="flex items-center justify-between text-[10px] text-slate-400 mt-1.5 pt-1 border-t border-slate-100">
                    <span className="flex items-center gap-1 font-mono">
                      <Calendar className="w-3 h-3 text-slate-400" />
                      {alerta.fechaVencimiento}
                    </span>
                    <span className="font-bold text-slate-800">
                      {alerta.monto.toLocaleString('es-PY')} {alerta.moneda}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="p-3 bg-slate-50 border-t border-slate-100 flex justify-between items-center text-[10px]">
            <span className="text-slate-500 font-semibold">
              {alertasNotariales.length + alertasJudiciales.length + ticketsNotificados.length}{' '}
              {alertasNotariales.length + alertasJudiciales.length + ticketsNotificados.length === 1
                ? 'incidencia detectada'
                : 'incidencias detectadas'}
            </span>
            {alertasLeidasIds.length > 0 && (
              <button
                type="button"
                onClick={restablecerLeidas}
                className="text-slate-500 hover:text-slate-800 font-bold uppercase transition-colors"
              >
                Restablecer leídas
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
