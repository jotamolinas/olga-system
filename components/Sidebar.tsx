import React, { useEffect, useState } from 'react';
import {
  Activity,
  Banknote,
  Users,
  FileText,
  Stamp,
  Settings,
  CreditCard,
  Sparkles,
  MessageSquare,
  LifeBuoy,
  Pin,
  PinOff,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronRight,
  LogOut,
  X,
  Building,
  Sliders,
  ShieldCheck,
  Download,
  KeyRound,
  Lock as LockIcon,
  MessageCircle,
  Briefcase,
  Calculator,
  ClipboardList,
  Landmark,
  Receipt
} from 'lucide-react';
import { GlobalConfig } from '../types';
import { UsePWAInstallResult } from '../hooks/usePWAInstall';
import { PWAInstallButton } from './PWAInstallBanner';

export type SidebarTabId =
  | 'tablero'
  | 'pagares'
  | 'cobranzas'
  | 'personas'
  | 'escritos'
  | 'config'
  | 'chat'
  | 'monitor'
  | 'planes'
  | 'pagos'
  | 'soporte'
  | 'cuenta'
  | 'lienzo'
  | 'facturacion'
  | 'onboarding-sifen'
  | 'whatsapp'
  | 'expedientes'
  | 'cotizador'
  | 'contratos_uoc'
  | 'licitaciones-dncp';

export interface SidebarProps {
  activeTab: SidebarTabId | string;
  setActiveTab: (tab: any) => void;
  isMobileMenuOpen: boolean;
  setIsMobileMenuOpen: (open: boolean) => void;
  isPinned: boolean;
  setIsPinned: (pinned: boolean) => void;
  role: 'admin' | 'usuario';
  setRole: (role: 'admin' | 'usuario') => void;
  isAdmin: boolean;
  isOperador: boolean;
  currentUser: any;
  userProfile: any;
  userData: any;
  customBranding: any;
  workspaceName?: string;
  config: GlobalConfig;
  activePlan: string;
  esPlanFull: boolean;
  logoInstitucional: string | null;
  setShowBenefits: (show: boolean) => void;
  onLogout: () => void;
  isStandalone?: boolean;
  installMessage?: string | null;
  handleInstallClick?: () => void;
  pwaInstall?: UsePWAInstallResult;
  isSoftBlocked?: boolean;
  hasUnreadChatResponse?: boolean;
  isChatLoading?: boolean;
  canUseWhatsApp?: boolean;
  canUseLienzo?: boolean;
  canUsePresupuesto?: boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  isMobileMenuOpen,
  setIsMobileMenuOpen,
  isPinned,
  setIsPinned,
  role,
  setRole,
  isAdmin,
  isOperador,
  currentUser,
  userProfile,
  userData,
  customBranding,
  workspaceName,
  config,
  activePlan,
  esPlanFull,
  logoInstitucional,
  setShowBenefits,
  onLogout,
  isStandalone = true,
  installMessage,
  handleInstallClick,
  pwaInstall,
  isSoftBlocked = false,
  hasUnreadChatResponse = false,
  isChatLoading = false,
  canUseWhatsApp: canUseWhatsAppProp,
  canUseLienzo: canUseLienzoProp,
  canUsePresupuesto: canUsePresupuestoProp,
}) => {
  const [isHovered, setIsHovered] = useState(false);

  // En móvil se expande si el drawer está abierto. En desktop se expande si está anclado o con hover.
  const isExpandedDesktop = isPinned || isHovered;
  const isExpanded = isMobileMenuOpen || isExpandedDesktop;

  const togglePin = () => {
    const nextPinned = !isPinned;
    setIsPinned(nextPinned);
    try {
      localStorage.setItem('olga_sidebar_pinned', String(nextPinned));
    } catch {
      // Ignorar restricciones de storage
    }
  };

  useEffect(() => {
    const handleNavigateTab = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: SidebarTabId }>)?.detail;
      if (detail?.tab) {
        setActiveTab(detail.tab);
        setIsMobileMenuOpen(false);
      }
    };
    window.addEventListener('olga_navigate_tab', handleNavigateTab);
    return () => window.removeEventListener('olga_navigate_tab', handleNavigateTab);
  }, [setActiveTab, setIsMobileMenuOpen]);

  const tipoPerfilNorm = String(
    userProfile?.tipoPerfil ||
    userProfile?.tipodeperfil ||
    userData?.tipoPerfil ||
    userData?.tipodeperfil ||
    ''
  ).trim().toLowerCase();
  const esAbogado = tipoPerfilNorm === 'abogado';
  const esPlayero = tipoPerfilNorm === 'playero';
  const esInmobiliario = tipoPerfilNorm === 'inmobiliario';
  const esContador = tipoPerfilNorm === 'contador';
  const esSectorPublicoBeta = tipoPerfilNorm === 'sector_publico_beta';
  const esMinisterioPublico = tipoPerfilNorm === 'ministerio_publico';
  const esRubroComercial = esPlayero || esInmobiliario || esContador;

  const resolvedWorkspaceDisplay =
    workspaceName && (!(esAbogado || esRubroComercial || esSectorPublicoBeta || esMinisterioPublico) || workspaceName !== 'Mi Escribanía')
      ? workspaceName
      : '';

  // Nombre visible del usuario, escribanía, estudio o comercio
  const displayName = isOperador
    ? (currentUser?.displayName || currentUser?.email || (esMinisterioPublico ? 'Operador Fiscal' : 'Operador Notarial'))
    : (
        userProfile?.razonSocial ||
        userData?.razonSocial ||
        userProfile?.nombreComercial ||
        userData?.nombreComercial ||
        customBranding?.nombreInstitucion ||
        resolvedWorkspaceDisplay ||
        userProfile?.nombre ||
        userData?.nombre ||
        currentUser?.phoneNumber ||
        (esAbogado
          ? 'Estudio Jurídico'
          : esMinisterioPublico
            ? 'Ministerio Público'
            : esSectorPublicoBeta
              ? 'Unidad Operativa de Contratación (UOC)'
              : esPlayero
                ? 'Playa de Vehículos'
                : esInmobiliario
                  ? 'Inmobiliaria'
                  : esContador
                    ? 'Estudio Contable'
                    : 'Escribanía Titular')
      );

  const rucSidebar = String(
    userProfile?.ruc || userData?.ruc || customBranding?.ruc || ''
  ).trim();
  const rubroSidebarFallback = esPlayero
    ? 'Playa de Vehículos'
    : esInmobiliario
      ? 'Inmobiliaria / Broker'
      : 'Estudio Contable';

  const sublineText = isOperador
    ? (workspaceName ? `${esMinisterioPublico ? 'Fiscalía' : esAbogado ? 'Estudio' : esRubroComercial ? 'Equipo' : 'Escribanía'} ${workspaceName}` : (esMinisterioPublico ? 'Operador Fiscal' : 'Operador Notarial'))
    : esMinisterioPublico
      ? (role === 'admin' ? 'Administrador' : 'Gestión Fiscal / Expedientes')
      : esSectorPublicoBeta
        ? (role === 'admin' ? 'Administrador' : 'Sector Público (Beta) • Gestión UOC')
        : esAbogado
          ? (role === 'admin' ? 'Administrador' : 'Estudio Jurídico • Panel Legal')
          : esRubroComercial
            ? (role === 'admin'
                ? 'Administrador'
                : rucSidebar
                  ? `RUC: ${rucSidebar}`
                  : rubroSidebarFallback)
            : (customBranding?.registroNotarial || (role === 'admin' ? 'Administrador' : `Reg. Nº ${config?.escribania?.nro_registro || 'Titular'}`));

  // Insignia dinámica de plan
  const planRaw = userProfile?.planActual || userProfile?.plan || userData?.planActual || userData?.plan || (config as any)?.tipoPlan || activePlan || 'basico';
  const planNameStr = String(planRaw).trim().toUpperCase();
  const planLower = planNameStr.toLowerCase();

  const esAdmin = role === 'admin' || currentUser?.email === 'jotamolinas@gmail.com';
  // El skin dorado es EXCLUSIVO para Plan Full. Plan Empresa usa el mismo skin de Plan Básico y Pro.
  const esSkinDorado = esAdmin || planLower.includes('full');
  // Plan Full y Plan Empresa tienen acceso a El Oráculo
  const tieneOraculo = esAdmin || planLower.includes('full') || planLower.includes('empresa');
  // Plan Pro, Full y Empresa tienen acceso base a Lienzo Notarial y Presupuestos
  const planIncluyeLienzoYPresupuestos = planLower.includes('pro') || planLower.includes('empresa') || planLower.includes('full');

  // En Plan Full y Empresarial se llama 'El Oráculo'; en Básico y Pro es 'Asistente IA'
  const nombreAsistente = tieneOraculo ? 'El Oráculo' : 'Asistente IA';

  const renderPlanBadge = () => {
    if (isOperador) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
          <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
          OPERADOR
        </span>
      );
    }

    const planLower = planNameStr.toLowerCase();

    // Eliminar por completo el badge de trial: solo mostrar si tiene un plan de pago real
    if (!planLower || planLower === 'trial' || planLower.includes('trial') || planLower.includes('prueba') || planLower === 'ninguno' || planLower === 'sin plan') {
      return null;
    }

    if (planLower.includes('full')) {
      return (
        <span
          onClick={(e) => {
            e.stopPropagation();
            setShowBenefits(true);
          }}
          className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-bold bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 text-slate-950 shadow-[0_4px_14px_rgba(251,191,36,0.35)] cursor-pointer hover:scale-105 transition-transform"
        >
          {planNameStr.startsWith('PLAN ') ? planNameStr : `PLAN ${planNameStr}`}
        </span>
      );
    }

    if (planLower.includes('empresa')) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[9px] font-extrabold bg-slate-900 text-white border border-slate-700 shadow-sm">
          {planNameStr.startsWith('PLAN ') ? planNameStr : `PLAN ${planNameStr}`}
        </span>
      );
    }

    if (planLower.includes('pro')) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
          {planNameStr.startsWith('PLAN ') ? planNameStr : `PLAN ${planNameStr}`}
        </span>
      );
    }

    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
        {planNameStr.startsWith('PLAN ') ? planNameStr : `PLAN ${planNameStr}`}
      </span>
    );
  };

  // Menú completo de navegación
  interface NavItem {
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    adminOnly?: boolean;
    customRenderLabel?: () => string;
  }

  // Regla Crítica: Verificación estricta de Super Admin
  const isSuperAdmin = Boolean(
    userProfile?.role === 'SUPERADMIN' ||
    userData?.role === 'SUPERADMIN' ||
    currentUser?.role === 'SUPERADMIN' ||
    String(userProfile?.role || '').toUpperCase() === 'SUPERADMIN' ||
    String(userData?.role || '').toUpperCase() === 'SUPERADMIN' ||
    role === 'admin' ||
    currentUser?.email === 'jotamolinas@gmail.com' ||
    isAdmin
  );

  // Acceso estricto exclusivo para SuperAdmin (jotamolinas@gmail.com o rol SUPERADMIN)
  const isStrictSuperAdmin = Boolean(
    currentUser?.email === 'jotamolinas@gmail.com' ||
    String(userProfile?.role || userProfile?.rol || userData?.role || userData?.rol || currentUser?.role || '').toUpperCase().trim() === 'SUPERADMIN'
  );

  const getExplicitFlag = (field: 'whatsappEnabled' | 'lienzoEnabled' | 'presupuestoEnabled'): boolean | undefined => {
    if (typeof userProfile?.[field] === 'boolean') return userProfile[field];
    if (typeof userData?.[field] === 'boolean') return userData[field];
    return undefined;
  };

  const resolveAddon = (
    propOverride: boolean | undefined,
    field: 'whatsappEnabled' | 'lienzoEnabled' | 'presupuestoEnabled',
    defaultByPlan: boolean
  ): boolean => {
    if (typeof propOverride === 'boolean') return propOverride;
    const explicit = getExplicitFlag(field);
    if (explicit === true) return true;
    if (explicit === false) return false;
    return defaultByPlan;
  };

  const canUseWhatsApp = resolveAddon(canUseWhatsAppProp, 'whatsappEnabled', false);
  const canUseLienzo = resolveAddon(canUseLienzoProp, 'lienzoEnabled', planIncluyeLienzoYPresupuestos);
  const canUsePresupuesto = resolveAddon(canUsePresupuestoProp, 'presupuestoEnabled', planIncluyeLienzoYPresupuestos);

  const navItems: NavItem[] = esSectorPublicoBeta
    ? [
        { id: 'contratos_uoc', label: 'Mis Contratos (UOC)', icon: ClipboardList },
        { id: 'cobranzas', label: 'Facturación y Cobranzas', icon: Receipt },
        { id: 'escritos', label: 'Gestión de Escritos y Legajos', icon: FileText },
        { id: 'personas', label: 'Proveedores', icon: Users },
        ...(canUseWhatsApp ? [{ id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle }] : []),
        { id: 'cuenta', label: 'Configuración', icon: Sliders },
        { id: 'config', label: 'Configuración Legal', icon: Settings, adminOnly: true },
        { id: 'monitor', label: 'Monitor Central', icon: ShieldCheck, adminOnly: true },
        ...(isSuperAdmin ? [{ id: 'onboarding-sifen', label: 'Onboarding SIFEN', icon: KeyRound, adminOnly: true }] : []),
        { id: 'pagos', label: 'Gestión Cobros', icon: CreditCard, adminOnly: true },
      ]
    : [
        { id: 'tablero', label: 'Dashboard', icon: Activity },
        ...(esAbogado ? [{ id: 'expedientes', label: 'Expedientes', icon: Briefcase }] : []),
        ...(esPlayero ? [{ id: 'cotizador', label: 'Cotizador / Financiación', icon: Calculator }] : []),
        ...(!esMinisterioPublico ? [{ id: 'pagares', label: 'Gestión de Pagarés', icon: Banknote }] : []),
        { id: 'cobranzas', label: 'Facturación y Cobranzas', icon: Receipt },
        {
          id: 'personas',
          label: esAbogado
            ? 'Clientes / Partes'
            : esMinisterioPublico
              ? 'Intervinientes / Personas'
              : 'Fichero Personas',
          icon: Users,
        },
        { id: 'escritos', label: 'Gestión de Escritos', icon: FileText },
        // Lienzo Notarial (solo Escribanía) y Presupuesto: Controlados por permisos modulares (o herencia del plan)
        ...(!esAbogado && !esMinisterioPublico && canUseLienzo ? [{ id: 'lienzo', label: 'Lienzo Notarial', icon: Stamp }] : []),
        ...(!esMinisterioPublico && canUsePresupuesto ? [{ id: 'facturacion', label: 'Presupuesto', icon: CreditCard }] : []),
        // Asistente IA / El Oráculo
        {
          id: 'chat',
          label: nombreAsistente,
          icon: tieneOraculo ? Sparkles : MessageSquare,
          customRenderLabel: () => nombreAsistente
        },
        // Conexión QR WhatsApp (Feature Flag)
        ...(canUseWhatsApp ? [{ id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle }] : []),
        // Soporte
        {
          id: 'soporte',
          label: 'Soporte',
          icon: LifeBuoy,
          customRenderLabel: () => role === 'admin' ? 'Buzón de Consultas' : 'Soporte'
        },
        // Configuración de Escribanía / Estudio / Fiscalía / Cuenta
        {
          id: 'cuenta',
          label: esAbogado
            ? 'Configuración Estudio'
            : esMinisterioPublico
              ? 'Configuración Fiscalía'
              : esRubroComercial
                ? 'Configuración'
                : 'Configuración Escribanía',
          icon: Sliders
        },
        // Opciones administrativas
        { id: 'config', label: 'Configuración Legal', icon: Settings, adminOnly: true },
        { id: 'monitor', label: 'Monitor Central', icon: ShieldCheck, adminOnly: true },
        // Regla Crítica: Envuelto en renderizado condicional estricto de Super Admin
        ...(isSuperAdmin ? [{ id: 'onboarding-sifen', label: 'Onboarding SIFEN', icon: KeyRound, adminOnly: true }] : []),
        ...(isStrictSuperAdmin ? [{ id: 'licitaciones-dncp', label: 'Licitaciones DNCP', icon: Landmark, adminOnly: true }] : []),
        { id: 'pagos', label: 'Gestión Cobros', icon: CreditCard, adminOnly: true },
      ];

  const visibleNavItems = navItems.filter(item => !item.adminOnly || role === 'admin');

  return (
    <>
      {/* Backdrop overlay para pantallas móviles */}
      {isMobileMenuOpen && (
        <div
          onClick={() => setIsMobileMenuOpen(false)}
          className="fixed inset-0 bg-slate-950/40 backdrop-blur-sm z-40 transition-all duration-300 md:hidden print:hidden"
        />
      )}

      {/* Contenedor principal de la Barra Lateral Inteligente */}
      <aside
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className={`bg-slate-900 border-r border-slate-800 text-slate-300 shadow-[4px_0_24px_-4px_rgba(0,0,0,0.5)] flex flex-col h-screen overflow-x-hidden print:hidden select-none ${
          // En móvil es un drawer clásico con z-[100]
          'fixed inset-y-0 left-0 z-[100] w-72 transition-transform duration-300 ease-in-out ' +
          (isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0')
        } ${
          // En desktop (md:): si está fijada es relative w-64; si está suelta es fixed flotante con transición suave
          isPinned
            ? 'md:relative md:shrink-0 md:w-64 md:z-30 md:shadow-none'
            : `md:fixed md:left-0 md:top-0 md:z-50 md:transition-all md:duration-300 md:ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isHovered
                  ? 'md:w-64 md:shadow-[12px_0_36px_-4px_rgba(0,0,0,0.6)]'
                  : 'md:w-[72px]'
              }`
        }`}
      >
        {/* ============================================================== */}
        {/* 1. CABECERA: PERFIL COMPACTO + LOGO + BOTÓN FIJAR            */}
        {/* ============================================================== */}
        <div className="safe-header-top px-3 pb-3 border-b border-slate-800 shrink-0">
          {isExpanded ? (
            <div className="bg-slate-800/80 border border-slate-700/60 rounded-2xl p-2.5 flex items-center justify-between gap-2.5 relative shadow-sm">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className={`w-9 h-9 rounded-xl ${
                  esPlanFull 
                    ? 'bg-gradient-to-tr from-amber-500 via-yellow-400 to-amber-600 text-slate-950 shadow-[0_4px_12px_rgba(245,158,11,0.3)]' 
                    : 'bg-slate-700 text-white border border-slate-600 shadow-sm'
                } flex items-center justify-center font-serif font-black text-xs shrink-0 overflow-hidden`}>
                  {logoInstitucional ? (
                    <img src={logoInstitucional} alt="Logo" className="w-full h-full object-cover" />
                  ) : (
                    <span>O</span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-white truncate leading-tight">
                    {displayName}
                  </p>
                  <p className="text-[10px] text-slate-400 truncate font-medium mt-0.5">
                    {sublineText}
                  </p>
                  <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                    {renderPlanBadge()}
                  </div>
                </div>
              </div>

              {/* Botón de fijar en desktop o cerrar en móvil */}
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={togglePin}
                  className={`hidden md:flex p-1.5 rounded-xl transition-all cursor-pointer ${
                    isPinned
                      ? esPlanFull
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm'
                        : 'bg-slate-700 text-white border border-slate-600 shadow-sm'
                      : 'text-slate-400 hover:text-white hover:bg-slate-700/60'
                  }`}
                  title={isPinned ? 'Desanclar barra lateral (colapsar)' : 'Fijar barra lateral abierta'}
                >
                  {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                </button>

                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="md:hidden p-1.5 text-slate-400 hover:text-white hover:bg-slate-700/60 rounded-xl"
                  title="Cerrar menú"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            // Modo Encogido (Solo Avatar / Isotipo Centrado)
            <div className="flex justify-center">
              <button
                type="button"
                onClick={togglePin}
                className={`w-10 h-10 rounded-xl ${
                  esPlanFull 
                    ? 'bg-gradient-to-tr from-amber-500 via-yellow-400 to-amber-600 text-slate-950 shadow-[0_4px_12px_rgba(245,158,11,0.3)]' 
                    : 'bg-slate-800 text-white border border-slate-700 shadow-md'
                } flex items-center justify-center font-serif font-black text-xs relative group cursor-pointer overflow-hidden`}
                title="O.L.G.A. - Clic para fijar barra abierta"
              >
                {logoInstitucional ? (
                  <img src={logoInstitucional} alt="Logo" className="w-full h-full object-cover" />
                ) : (
                  <span>O</span>
                )}
                {/* Tooltip flotante a la derecha */}
                <span className="absolute left-full ml-3 px-3 py-1.5 bg-slate-900 border border-slate-800 text-white text-xs font-medium rounded-xl shadow-xl whitespace-nowrap pointer-events-none opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-150 z-[60]">
                  {displayName}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* ============================================================== */}
        {/* 2. MENÚ DE NAVEGACIÓN CENTRAL CON DISTINCIÓN CONDICIONAL POR PLAN*/}
        {/* ============================================================== */}
        <nav className="flex-1 overflow-y-auto overflow-x-hidden py-3 px-2 space-y-1 scrollbar-thin">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const labelText = item.customRenderLabel ? item.customRenderLabel() : item.label;

            // Bloqueo estricto si isSoftBlocked es true (salvo habilitación explícita por Superadmin)
            const isModuleLocked =
              isSoftBlocked &&
              ((item.id === 'lienzo' && getExplicitFlag('lienzoEnabled') !== true) ||
                (item.id === 'facturacion' && getExplicitFlag('presupuestoEnabled') !== true));

            return (
              <button
                key={item.id}
                type="button"
                disabled={isModuleLocked}
                onClick={() => {
                  if (isModuleLocked) return;
                  setActiveTab(item.id);
                  setIsMobileMenuOpen(false);
                }}
                className={`w-full transition-all duration-200 relative group flex items-center ${
                  isModuleLocked ? 'opacity-50 pointer-events-none grayscale cursor-not-allowed' : 'cursor-pointer'
                } ${
                  isExpanded
                    ? 'px-3 py-2.5 rounded-xl gap-3 text-left'
                    : 'w-10 h-10 mx-auto rounded-xl justify-center'
                } ${
                  isActive
                    ? esPlanFull
                      ? 'bg-gradient-to-r from-amber-500/20 via-yellow-500/10 to-transparent text-amber-300 font-semibold border border-amber-500/40 shadow-[0_4px_20px_-4px_rgba(245,158,11,0.15)]'
                      : 'bg-slate-800 text-white font-semibold border border-slate-700/80 shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60 font-medium'
                }`}
                title={!isExpanded ? (isModuleLocked ? `${labelText} (Plan Expirado)` : labelText) : undefined}
              >
                {/* Indicador luminoso lateral */}
                {isActive && (
                  <span
                    className={`absolute rounded-full ${
                      isExpanded ? 'left-1 w-1 h-5' : 'left-0.5 w-1 h-5'
                    } ${
                      esPlanFull
                        ? 'bg-amber-400 shadow-[0_0_12px_2px_rgba(251,191,36,0.6)]'
                        : 'bg-slate-400 shadow-none'
                    }`}
                  />
                )}

                {/* Icono con indicador de estado en segundo plano para El Oráculo / Asistente IA */}
                <span className="relative shrink-0 inline-flex items-center justify-center">
                  <Icon
                    className={`w-4 h-4 shrink-0 transition-colors stroke-[1.75] ${
                      item.id === 'whatsapp'
                        ? isActive
                          ? 'text-emerald-400'
                          : 'text-emerald-500 group-hover:text-emerald-400'
                        : isActive
                          ? esPlanFull
                            ? 'text-amber-400'
                            : 'text-white'
                          : 'text-slate-400 group-hover:text-slate-200'
                    }`}
                  />
                  {item.id === 'chat' && isChatLoading && (
                    <span
                      className="absolute -top-1 -right-1 flex h-2.5 w-2.5"
                      title="Generando respuesta en segundo plano..."
                    >
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-500 border border-slate-900" />
                    </span>
                  )}
                  {item.id === 'chat' && !isChatLoading && hasUnreadChatResponse && (
                    <span
                      className="absolute -top-1 -right-1 flex h-2.5 w-2.5"
                      title="Nueva respuesta lista en El Oráculo"
                    >
                      <span className="animate-pulse absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500 border border-slate-900 shadow-[0_0_8px_rgba(16,185,129,0.8)]" />
                    </span>
                  )}
                </span>

                {/* Texto del ítem visible solo cuando la barra está desplegada */}
                {isExpanded && (
                  <span
                    className={`text-xs truncate flex-1 tracking-tight ${
                      isActive 
                        ? esPlanFull 
                          ? 'text-amber-200 font-semibold' 
                          : 'text-white font-semibold'
                        : 'text-slate-400 group-hover:text-slate-200'
                    }`}
                  >
                    {labelText}
                  </span>
                )}

                {/* Icono ChevronRight o Lock a la derecha */}
                {isExpanded && (
                  isModuleLocked ? (
                    <LockIcon className="w-3.5 h-3.5 ml-auto shrink-0 text-red-400" />
                  ) : (
                    <ChevronRight
                      className={`w-3.5 h-3.5 ml-auto shrink-0 transition-opacity ${
                        isActive 
                          ? esPlanFull 
                            ? 'text-amber-400 opacity-80' 
                            : 'text-slate-400 opacity-80'
                          : 'text-slate-600 opacity-40 group-hover:opacity-75'
                      }`}
                    />
                  )
                )}

                {/* Tooltip flotante minimalista en modo encogido */}
                {!isExpanded && (
                  <span className="absolute left-full ml-3 px-3 py-1.5 bg-slate-900 border border-slate-800 text-white text-xs font-medium rounded-xl shadow-xl whitespace-nowrap pointer-events-none opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-150 z-[60]">
                    {labelText}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* ============================================================== */}
        {/* 3. SWITCH ROL ADMIN / USUARIO (SI ES ADMINISTRADOR)            */}
        {/* ============================================================== */}
        {(role === 'admin' || isAdmin) && isExpanded && (
          <div className="px-3 pb-2 shrink-0">
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-800/80 rounded-xl border border-slate-700/60">
              <button
                type="button"
                onClick={() => setRole('admin')}
                className={`py-1 text-[10px] font-bold uppercase tracking-wider rounded-lg transition-all ${
                  role === 'admin'
                    ? 'bg-slate-700 text-white shadow-sm font-black'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Admin
              </button>
              <button
                type="button"
                onClick={() => {
                  setRole('usuario');
                  if (activeTab === 'config' || activeTab === 'monitor' || activeTab === 'pagos' || activeTab === 'onboarding-sifen' || activeTab === 'licitaciones-dncp') {
                    setActiveTab(esSectorPublicoBeta ? 'contratos_uoc' : 'tablero');
                  }
                }}
                className={`py-1 text-[10px] font-bold uppercase tracking-wider rounded-lg transition-all ${
                  role === 'usuario'
                    ? 'bg-slate-700 text-white shadow-sm font-black'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Usuario
              </button>
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* 4. PIE DEL SIDEBAR: TARJETA DE ASISTENCIA + BOTÓN EXPANDIR/CERRAR*/}
        {/* ============================================================== */}
        <div className="p-3 border-t border-slate-800 shrink-0">
          {!isStandalone && pwaInstall && (
            <div className="mb-2">
              {isExpanded ? (
                <PWAInstallButton pwa={pwaInstall} variant="sidebar" />
              ) : (
                <button
                  type="button"
                  onClick={() => void pwaInstall.triggerInstall()}
                  className="w-full p-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 flex items-center justify-center transition-colors cursor-pointer relative group"
                  title="Instalar App en tu celular"
                >
                  <Download className="w-4 h-4" />
                  <span className="absolute left-full ml-3 px-3 py-1.5 bg-slate-900 border border-slate-800 text-white text-xs font-medium rounded-xl shadow-xl whitespace-nowrap pointer-events-none opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-150 z-[60]">
                    📲 Instalar App en tu celular
                  </span>
                </button>
              )}
            </div>
          )}
          {!isStandalone && !pwaInstall && handleInstallClick && isExpanded && (
            <div className="mb-2">
              <button
                type="button"
                onClick={handleInstallClick}
                className="w-full px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span className="truncate">📲 Instalar App en tu celular</span>
              </button>
            </div>
          )}
          {/* Logo / Isotipo gráfico minimalista de O.L.G.A. */}
          <div className="flex items-center justify-center py-2 mb-1 bg-transparent">
            <img
              src="/logo-olga.png?v=3"
              alt="Logo O.L.G.A."
              className="h-8 w-auto opacity-70 object-contain hover:opacity-100 transition-opacity duration-300 select-none pointer-events-none"
            />
          </div>
          {/* Fila de controles inferiores: Expandir/Fijar + Cerrar Sesión */}
          <div
            className={`flex items-center gap-1.5 ${
              isExpanded ? 'justify-between px-1' : 'flex-col justify-center'
            }`}
          >
            <button
              type="button"
              onClick={togglePin}
              className={`p-2 rounded-xl transition-colors cursor-pointer relative group ${
                isPinned
                  ? esPlanFull
                    ? 'text-amber-400 bg-amber-500/20 border border-amber-500/30'
                    : 'text-white bg-slate-800 border border-slate-700'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
              title={isPinned ? 'Desanclar barra lateral' : 'Fijar barra lateral abierta'}
            >
              {isPinned ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
              {!isExpanded && (
                <span className="absolute left-full ml-3 px-3 py-1.5 bg-slate-900 border border-slate-800 text-white text-xs font-medium rounded-xl shadow-xl whitespace-nowrap pointer-events-none opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-150 z-[60]">
                  Fijar barra lateral
                </span>
              )}
            </button>

            {isExpanded && (
              <span className="text-[10px] text-slate-500 font-mono tracking-widest uppercase">
                O.L.G.A. • 2026
              </span>
            )}

            <button
              type="button"
              onClick={onLogout}
              className="p-2 text-slate-400 hover:text-red-400 hover:bg-red-950/40 rounded-xl transition-colors cursor-pointer relative group"
              title="Cerrar Sesión"
            >
              <LogOut className="w-4 h-4" />
              {!isExpanded && (
                <span className="absolute left-full ml-3 px-3 py-1.5 bg-slate-900 border border-slate-800 text-white text-xs font-medium rounded-xl shadow-xl whitespace-nowrap pointer-events-none opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-150 z-[60]">
                  Cerrar Sesión
                </span>
              )}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
