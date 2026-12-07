import React, { useState, useEffect, useRef } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../services/auth';
import { useWorkspace } from '../hooks/useWorkspace';
import {
  RotateCcw,
  Printer,
  Eye,
  EyeOff,
  Stamp,
  Sliders,
  Type,
  MoveVertical,
  MoveHorizontal,
  Save,
  Check,
  Bold,
  Italic,
  Underline,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify
} from 'lucide-react';
export type TipoDocumentoNotarial = 
  | 'Concuerda' 
  | 'Certificación de Firmas' 
  | 'Legalización' 
  | 'Sellado Notarial - Protocolo';

export type NotarialTextAlign = 'left' | 'center' | 'right' | 'justify';

export interface ConfiguracionHojaNotarial {
  offsetX: number;
  offsetY: number;
  fontSizeGlobal: string;
  fontFamilyGlobal: string;
  interlineadoGlobal: number;
  margenHorizontal: number;
  textBold?: boolean;
  textItalic?: boolean;
  textUnderline?: boolean;
  textAlign?: NotarialTextAlign;
}

export const NOTARIAL_FONT_OPTIONS = [
  { label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Georgia', value: 'Georgia, "Times New Roman", serif' },
  { label: 'Calibri', value: 'Calibri, "Segoe UI", Arial, sans-serif' },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Courier New', value: '"Courier New", Courier, monospace' },
] as const;

export const NOTARIAL_FONT_SIZES = ['10pt', '11pt', '12pt', '13pt', '14pt', '16pt', '18pt'] as const;

const normalizarFontFamily = (raw?: string): string => {
  if (!raw) return 'Arial, Helvetica, sans-serif';
  if (raw === 'Georgia, serif') return 'Georgia, "Times New Roman", serif';
  const match = NOTARIAL_FONT_OPTIONS.find((opt) => opt.value === raw || opt.label === raw);
  return match ? match.value : 'Arial, Helvetica, sans-serif';
};

const normalizarFontSize = (raw?: string): string => {
  if (!raw) return '12pt';
  if ((NOTARIAL_FONT_SIZES as readonly string[]).includes(raw)) return raw;
  const legacyPxMap: Record<string, string> = {
    '12px': '10pt',
    '13px': '10pt',
    '14px': '11pt',
    '15px': '11pt',
    '16px': '12pt',
    '18px': '14pt',
    '20px': '16pt',
  };
  return legacyPxMap[raw] || '12pt';
};

export const CONFIG_POR_DEFECTO: ConfiguracionHojaNotarial = {
  offsetX: 0,
  offsetY: 0,
  fontSizeGlobal: '12pt',
  fontFamilyGlobal: 'Arial, Helvetica, sans-serif',
  interlineadoGlobal: 8.47,
  margenHorizontal: 0,
  textBold: false,
  textItalic: false,
  textUnderline: false,
  textAlign: 'justify',
};

export type ClaveCalibracionNotarial = 'protocolo' | 'certificacion' | 'concuerda' | 'legalizacion';

export const getFirestoreCalibrationKey = (tipo: TipoDocumentoNotarial): ClaveCalibracionNotarial => {
  switch (tipo) {
    case 'Sellado Notarial - Protocolo':
      return 'protocolo';
    case 'Certificación de Firmas':
      return 'certificacion';
    case 'Concuerda':
      return 'concuerda';
    case 'Legalización':
      return 'legalizacion';
    default:
      return 'protocolo';
  }
};

const CLAVES_A_TIPO_DOCUMENTO: Record<ClaveCalibracionNotarial, TipoDocumentoNotarial> = {
  protocolo: 'Sellado Notarial - Protocolo',
  certificacion: 'Certificación de Firmas',
  concuerda: 'Concuerda',
  legalizacion: 'Legalización',
};

const CLAVES_CALIBRACION_ORDEN: ClaveCalibracionNotarial[] = [
  'protocolo',
  'certificacion',
  'concuerda',
  'legalizacion',
];

const normalizarConfiguracionHoja = (parsed: any): ConfiguracionHojaNotarial => {
  if (!parsed || typeof parsed !== 'object') {
    return { ...CONFIG_POR_DEFECTO };
  }
  const parsedAlign: NotarialTextAlign =
    parsed.textAlign === 'left' ||
    parsed.textAlign === 'center' ||
    parsed.textAlign === 'right' ||
    parsed.textAlign === 'justify'
      ? parsed.textAlign
      : 'justify';
  return {
    offsetX: typeof parsed.offsetX === 'number' && Number.isFinite(parsed.offsetX) ? parsed.offsetX : 0,
    offsetY: typeof parsed.offsetY === 'number' && Number.isFinite(parsed.offsetY) ? parsed.offsetY : 0,
    fontSizeGlobal: normalizarFontSize(parsed.fontSizeGlobal),
    fontFamilyGlobal: normalizarFontFamily(parsed.fontFamilyGlobal),
    interlineadoGlobal:
      typeof parsed.interlineadoGlobal === 'number' && Number.isFinite(parsed.interlineadoGlobal)
        ? parsed.interlineadoGlobal
        : 8.47,
    margenHorizontal:
      typeof parsed.margenHorizontal === 'number' && Number.isFinite(parsed.margenHorizontal)
        ? parsed.margenHorizontal
        : 0,
    textBold: typeof parsed.textBold === 'boolean' ? parsed.textBold : false,
    textItalic: typeof parsed.textItalic === 'boolean' ? parsed.textItalic : false,
    textUnderline: typeof parsed.textUnderline === 'boolean' ? parsed.textUnderline : false,
    textAlign: parsedAlign,
  };
};

const guardarConfiguracionEnLocalStorage = (
  tipoDestino: TipoDocumentoNotarial,
  configToSave: ConfiguracionHojaNotarial
) => {
  try {
    localStorage.setItem(getConfigKey(tipoDestino), JSON.stringify(configToSave));
    // Guardar también retrocompatibilidad
    localStorage.setItem(`olga_print_offset_x_${tipoDestino}`, configToSave.offsetX.toString());
    localStorage.setItem(`olga_print_offset_y_${tipoDestino}`, configToSave.offsetY.toString());
  } catch (e) {
    console.error('Error guardando configuración notarial:', e);
  }
};

export const getConfigKey = (tipo: TipoDocumentoNotarial): string => {
  switch (tipo) {
    case 'Sellado Notarial - Protocolo':
      return 'olga_config_protocolo';
    case 'Certificación de Firmas':
      return 'olga_config_certificacion';
    case 'Concuerda':
      return 'olga_config_concuerda';
    case 'Legalización':
      return 'olga_config_legalizacion';
    default:
      return 'olga_config_general';
  }
};

export const cargarConfiguracionHoja = (tipo: TipoDocumentoNotarial): ConfiguracionHojaNotarial => {
  try {
    const raw = localStorage.getItem(getConfigKey(tipo));
    if (raw) {
      return normalizarConfiguracionHoja(JSON.parse(raw));
    }
    // Retrocompatibilidad con offsets previos si existen
    const legacyX = localStorage.getItem(`olga_print_offset_x_${tipo}`);
    const legacyY = localStorage.getItem(`olga_print_offset_y_${tipo}`);
    return {
      ...CONFIG_POR_DEFECTO,
      offsetX: legacyX ? parseFloat(legacyX) : 0,
      offsetY: legacyY ? parseFloat(legacyY) : 0,
    };
  } catch (e) {
    console.error('Error cargando configuración notarial:', e);
    return { ...CONFIG_POR_DEFECTO };
  }
};

interface EditorNotarialOficialProps {
  onVolver?: () => void;
  hojaInicial?: 'hoja-0' | 'hoja-1' | 'hoja-2' | 'hoja-3';
  esPlanFull?: boolean;
}

const resolverTipoDocumentoInicial = (hojaInicial?: string): TipoDocumentoNotarial => {
  const ruta = hojaInicial || (typeof window !== 'undefined' ? window.location.pathname : '');
  if (ruta.includes('hoja-0')) return 'Sellado Notarial - Protocolo';
  if (ruta.includes('hoja-1')) return 'Certificación de Firmas';
  if (ruta.includes('hoja-2')) return 'Concuerda';
  if (ruta.includes('hoja-3')) return 'Legalización';
  return 'Sellado Notarial - Protocolo';
};

export const EditorNotarialOficial: React.FC<EditorNotarialOficialProps> = ({ onVolver, hojaInicial, esPlanFull = false }) => {
  const tipoInicial = resolverTipoDocumentoInicial(hojaInicial);
  const [tipoDocumento, setTipoDocumento] = useState<TipoDocumentoNotarial>(tipoInicial);
  const [mostrarGuia, setMostrarGuia] = useState<boolean>(true);
  const [rellenoGuiones, setRellenoGuiones] = useState<boolean>(true);

  // Carga inicial independiente para la plantilla activa por defecto
  const initialConfig = cargarConfiguracionHoja(tipoInicial);
  const [offsetX, setOffsetX] = useState<number>(initialConfig.offsetX);
  const [offsetY, setOffsetY] = useState<number>(initialConfig.offsetY);
  const [fontSizeGlobal, setFontSizeGlobal] = useState<string>(initialConfig.fontSizeGlobal);
  const [fontFamilyGlobal, setFontFamilyGlobal] = useState<string>(initialConfig.fontFamilyGlobal);
  const [interlineadoGlobal, setInterlineadoGlobal] = useState<number>(initialConfig.interlineadoGlobal);
  const [margenHorizontal, setMargenHorizontal] = useState<number>(initialConfig.margenHorizontal);
  const [textBold, setTextBold] = useState<boolean>(Boolean(initialConfig.textBold));
  const [textItalic, setTextItalic] = useState<boolean>(Boolean(initialConfig.textItalic));
  const [textUnderline, setTextUnderline] = useState<boolean>(Boolean(initialConfig.textUnderline));
  const [textAlign, setTextAlign] = useState<NotarialTextAlign>(initialConfig.textAlign || 'justify');
  const [guardadoFeedback, setGuardadoFeedback] = useState<boolean>(false);
  const [guardandoConfig, setGuardandoConfig] = useState<boolean>(false);

  // Resolución de sesión y espacio de trabajo (titular/operador) para persistencia en Firestore
  const [authUser, setAuthUser] = useState<User | null>(() => auth?.currentUser || null);
  const [perfilUsuarioDoc, setPerfilUsuarioDoc] = useState<any>(null);
  const [perfilResueltoUid, setPerfilResueltoUid] = useState<string | null>(null);
  const { workspaceId } = useWorkspace(authUser, perfilUsuarioDoc);
  const targetWorkspaceId: string | null = workspaceId || authUser?.uid || auth?.currentUser?.uid || null;
  const [calibracionesMap, setCalibracionesMap] = useState<
    Partial<Record<ClaveCalibracionNotarial, ConfiguracionHojaNotarial>>
  >({});

  const isMountedRef = useRef<boolean>(true);
  const tipoDocumentoRef = useRef<TipoDocumentoNotarial>(tipoInicial);
  const calibracionesMemoriaRef = useRef<Partial<Record<ClaveCalibracionNotarial, ConfiguracionHojaNotarial>>>({});
  const plantillasGuardadasEnSesionRef = useRef<Set<ClaveCalibracionNotarial>>(new Set());
  const feedbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const aplicarConfiguracionEnEstado = (config: ConfiguracionHojaNotarial) => {
    setOffsetX(config.offsetX);
    setOffsetY(config.offsetY);
    setFontSizeGlobal(config.fontSizeGlobal);
    setFontFamilyGlobal(config.fontFamilyGlobal);
    setInterlineadoGlobal(config.interlineadoGlobal);
    setMargenHorizontal(config.margenHorizontal);
    setTextBold(Boolean(config.textBold));
    setTextItalic(Boolean(config.textItalic));
    setTextUnderline(Boolean(config.textUnderline));
    setTextAlign(config.textAlign || 'justify');
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (feedbackTimeoutRef.current) {
        clearTimeout(feedbackTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    tipoDocumentoRef.current = tipoDocumento;
  }, [tipoDocumento]);

  useEffect(() => {
    if (!auth) return;
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
    });
    return () => unsubscribe();
  }, []);

  // Resolver perfil del usuario autenticado para que useWorkspace detecte rol operador -> tenantId del titular
  useEffect(() => {
    const uid = authUser?.uid;
    if (!uid || !db) {
      setPerfilUsuarioDoc(null);
      setPerfilResueltoUid(null);
      return;
    }

    let activo = true;
    const cargarPerfilUsuario = async () => {
      try {
        const ownSnap = await getDoc(doc(db, 'users', uid));
        if (!activo) return;
        setPerfilUsuarioDoc(ownSnap.exists() ? ownSnap.data() : null);
      } catch (e) {
        console.warn('No se pudo leer perfil de usuario para resolver workspace:', e);
      } finally {
        if (activo) {
          setPerfilResueltoUid(uid);
        }
      }
    };

    void cargarPerfilUsuario();
    return () => {
      activo = false;
    };
  }, [authUser?.uid]);

  // Carga inicial desde Firestore: users/{targetWorkspaceId}/notarial_config/calibration
  useEffect(() => {
    const uid = authUser?.uid;
    if (!targetWorkspaceId || !db) return;
    if (uid && perfilResueltoUid !== uid) return;

    let activo = true;
    const cargarCalibracionDesdeFirestore = async () => {
      try {
        const calRef = doc(db, 'users', targetWorkspaceId, 'notarial_config', 'calibration');
        const calSnap = await getDoc(calRef);
        if (!activo || !calSnap.exists()) return;

        const remoteData = calSnap.data();
        if (!remoteData || typeof remoteData !== 'object') return;

        const mapaCargado: Partial<Record<ClaveCalibracionNotarial, ConfiguracionHojaNotarial>> = {};
        for (const clave of CLAVES_CALIBRACION_ORDEN) {
          const rawCfg = (remoteData as Record<string, any>)[clave];
          if (rawCfg && typeof rawCfg === 'object' && !plantillasGuardadasEnSesionRef.current.has(clave)) {
            const normalized = normalizarConfiguracionHoja(rawCfg);
            mapaCargado[clave] = normalized;
            calibracionesMemoriaRef.current[clave] = normalized;
            guardarConfiguracionEnLocalStorage(CLAVES_A_TIPO_DOCUMENTO[clave], normalized);
          }
        }

        if (Object.keys(mapaCargado).length > 0 && activo) {
          setCalibracionesMap((prev) => ({ ...prev, ...mapaCargado }));
        }

        const claveActiva = getFirestoreCalibrationKey(tipoDocumentoRef.current);
        const configActivaRemota = mapaCargado[claveActiva];
        if (activo && configActivaRemota && !plantillasGuardadasEnSesionRef.current.has(claveActiva)) {
          aplicarConfiguracionEnEstado(configActivaRemota);
        }
      } catch (e) {
        console.warn('No se pudo cargar calibración notarial desde Firestore, usando localStorage:', e);
      }
    };

    void cargarCalibracionDesdeFirestore();
    return () => {
      activo = false;
    };
  }, [targetWorkspaceId, perfilResueltoUid, authUser?.uid]);

  // Función para guardar en localStorage (y mapa en memoria/estado) de forma aislada según el tipo de hoja
  const guardarConfiguracionActual = (
    tipoDestino: TipoDocumentoNotarial = tipoDocumento,
    valoresSobrescritos?: Partial<ConfiguracionHojaNotarial>
  ): ConfiguracionHojaNotarial => {
    const configToSave: ConfiguracionHojaNotarial = {
      offsetX: valoresSobrescritos?.offsetX !== undefined ? valoresSobrescritos.offsetX : offsetX,
      offsetY: valoresSobrescritos?.offsetY !== undefined ? valoresSobrescritos.offsetY : offsetY,
      fontSizeGlobal: valoresSobrescritos?.fontSizeGlobal !== undefined ? valoresSobrescritos.fontSizeGlobal : fontSizeGlobal,
      fontFamilyGlobal: valoresSobrescritos?.fontFamilyGlobal !== undefined ? valoresSobrescritos.fontFamilyGlobal : fontFamilyGlobal,
      interlineadoGlobal: valoresSobrescritos?.interlineadoGlobal !== undefined ? valoresSobrescritos.interlineadoGlobal : interlineadoGlobal,
      margenHorizontal: valoresSobrescritos?.margenHorizontal !== undefined ? valoresSobrescritos.margenHorizontal : margenHorizontal,
      textBold: valoresSobrescritos?.textBold !== undefined ? valoresSobrescritos.textBold : textBold,
      textItalic: valoresSobrescritos?.textItalic !== undefined ? valoresSobrescritos.textItalic : textItalic,
      textUnderline: valoresSobrescritos?.textUnderline !== undefined ? valoresSobrescritos.textUnderline : textUnderline,
      textAlign: valoresSobrescritos?.textAlign !== undefined ? valoresSobrescritos.textAlign : textAlign,
    };
    const clave = getFirestoreCalibrationKey(tipoDestino);
    calibracionesMemoriaRef.current[clave] = configToSave;
    setCalibracionesMap((prev) => ({ ...prev, [clave]: configToSave }));
    guardarConfiguracionEnLocalStorage(tipoDestino, configToSave);
    return configToSave;
  };

  // Cambio de plantilla con persistencia automática de la anterior y carga de la nueva
  const handleCambiarTipoDocumento = (nuevoTipo: TipoDocumentoNotarial) => {
    if (nuevoTipo === tipoDocumento) return;

    // 1. Guardar la configuración actual de la plantilla saliente en caché local y memoria
    guardarConfiguracionActual(tipoDocumento);

    // 2. Cargar la configuración independiente de la nueva plantilla entrante (mapa Firestore/memoria -> localStorage -> default)
    const claveEntrante = getFirestoreCalibrationKey(nuevoTipo);
    const configEntrante =
      calibracionesMap[claveEntrante] ||
      calibracionesMemoriaRef.current[claveEntrante] ||
      cargarConfiguracionHoja(nuevoTipo);
    aplicarConfiguracionEnEstado(configEntrante);

    // 3. Cambiar el tipo de documento activo
    tipoDocumentoRef.current = nuevoTipo;
    setTipoDocumento(nuevoTipo);
  };

  // Guardar configuración manual con feedback visual en el botón
  
  // Función para vaciar los campos de la hoja activa
  const handleLimpiarCampos = () => {
    if (tipoDocumento === 'Certificación de Firmas') {
      setFirmasT1('');
      setFirmasT2('');
      setFirmasT3('');
      setTramoPrimero1('');
      setTramoPrimero2('');
      setTramoPrimero3('');
      setIncisoANombre('');
      setIncisoADoc('');
      setIncisoADom('');
      setIncisoBNombre('');
      setIncisoBDoc('');
      setIncisoBDom('');
      setIncisoCNombre('');
      setIncisoCDoc('');
      setIncisoCDom('');
      setIncisoDNombre('');
      setIncisoDDoc('');
      setIncisoDDom('');
      setFolio1('');
      setFolio2('');
      setTomoLibro('');
      setHoraCert('');
      setDiaCert('');
      setMesCert('');
      setAnioCert('');
    } else if (tipoDocumento === 'Concuerda') {
      setMatrizNro('');
      setFolioConcuerda('');
      setDivisionConcuerda('');
      setSeccionConcuerda('');
      setRegistroConcuerda('');
      setAsientoConcuerda('');
      setAutorizanteConcuerda('');
      setCaracterConcuerda('');
      setCopiaConcuerda('');
      setDestinatarioConcuerda('');
      setLineaAdicionalConcuerda('');
      setCierreConcuerda('');
      setDiaLetrasConcuerda('');
      setMesConcuerda('');
      setAnioLetrasConcuerda('');
    } else if (tipoDocumento === 'Legalización') {
      setNombreNotarioLeg('');
      setLineaAdicionalLeg('');
      setEscrituraNroLeg('');
      setFechaEscrituraLeg('');
      setHojaSeguridadNroLeg('');
      setDiaLeg('');
      setMesLeg('');
      setAnioLeg('');
    } else if (tipoDocumento === 'Sellado Notarial - Protocolo') {
      setProtocoloPaginas(['']);
      setTextoRegistrosPublicos('');
      setFueEditadoRegistros(true);
    }
  };

  const handleGuardarConfiguracion = async () => {
    if (guardandoConfig) return;
    const tipoActual = tipoDocumento;
    const clave = getFirestoreCalibrationKey(tipoActual);
    const configToSave = guardarConfiguracionActual(tipoActual);
    plantillasGuardadasEnSesionRef.current.add(clave);

    const workspaceDestino = targetWorkspaceId || auth?.currentUser?.uid || null;
    setGuardandoConfig(true);
    try {
      if (workspaceDestino && db) {
        await setDoc(
          doc(db, 'users', workspaceDestino, 'notarial_config', 'calibration'),
          {
            [clave]: configToSave,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
    } catch (e) {
      console.warn('No se pudo persistir calibración notarial en Firestore (respaldada en localStorage):', e);
    } finally {
      if (isMountedRef.current) {
        setGuardandoConfig(false);
        setGuardadoFeedback(true);
        if (feedbackTimeoutRef.current) {
          clearTimeout(feedbackTimeoutRef.current);
        }
        feedbackTimeoutRef.current = setTimeout(() => {
          if (isMountedRef.current) {
            setGuardadoFeedback(false);
          }
        }, 2000);
      }
    }
  };

  // PLANTILLA 1: Certificación de Firmas (Art. 152 Ley 879)
  const [firmasT1, setFirmasT1] = useState<string>('');
  const [firmasT2, setFirmasT2] = useState<string>('');
  const [firmasT3, setFirmasT3] = useState<string>('');
  
  // Desborde inteligente Punto Primero (Tramo 1, 2, 3)
  const [tramoPrimero1, setTramoPrimero1] = useState<string>('');
  const [tramoPrimero2, setTramoPrimero2] = useState<string>('');
  const [tramoPrimero3, setTramoPrimero3] = useState<string>('');

  // Incisos a, b, c, d
  const [incisoANombre, setIncisoANombre] = useState<string>('');
  const [incisoADoc, setIncisoADoc] = useState<string>('');
  const [incisoADom, setIncisoADom] = useState<string>('');

  const [incisoBNombre, setIncisoBNombre] = useState<string>('');
  const [incisoBDoc, setIncisoBDoc] = useState<string>('');
  const [incisoBDom, setIncisoBDom] = useState<string>('');

  const [incisoCNombre, setIncisoCNombre] = useState<string>('');
  const [incisoCDoc, setIncisoCDoc] = useState<string>('');
  const [incisoCDom, setIncisoCDom] = useState<string>('');

  const [incisoDNombre, setIncisoDNombre] = useState<string>('');
  const [incisoDDoc, setIncisoDDoc] = useState<string>('');
  const [incisoDDom, setIncisoDDom] = useState<string>('');

  // Segundo, Cuarto
  const [folio1, setFolio1] = useState<string>('');
  const [folio2, setFolio2] = useState<string>('');
  const [tomoLibro, setTomoLibro] = useState<string>('');
  const [horaCert, setHoraCert] = useState<string>('');
  const [diaCert, setDiaCert] = useState<string>('');
  const [mesCert, setMesCert] = useState<string>('');
  const [anioCert, setAnioCert] = useState<string>('');

  // PLANTILLA 2: Concuerda
  const [matrizNro, setMatrizNro] = useState<string>('');
  const [folioConcuerda, setFolioConcuerda] = useState<string>('');
  const [divisionConcuerda, setDivisionConcuerda] = useState<string>('');
  const [seccionConcuerda, setSeccionConcuerda] = useState<string>('');
  const [registroConcuerda, setRegistroConcuerda] = useState<string>('');
  const [asientoConcuerda, setAsientoConcuerda] = useState<string>('');
  const [autorizanteConcuerda, setAutorizanteConcuerda] = useState<string>('');
  const [caracterConcuerda, setCaracterConcuerda] = useState<string>('');
  const [copiaConcuerda, setCopiaConcuerda] = useState<string>('');
  const [destinatarioConcuerda, setDestinatarioConcuerda] = useState<string>('');
  const [lineaAdicionalConcuerda, setLineaAdicionalConcuerda] = useState<string>('');
  const [cierreConcuerda, setCierreConcuerda] = useState<string>('');
  const [diaLetrasConcuerda, setDiaLetrasConcuerda] = useState<string>('');
  const [mesConcuerda, setMesConcuerda] = useState<string>('');
  const [anioLetrasConcuerda, setAnioLetrasConcuerda] = useState<string>('');

  // PLANTILLA 3: Legalización
  const [nombreNotarioLeg, setNombreNotarioLeg] = useState<string>('');
  const [lineaAdicionalLeg, setLineaAdicionalLeg] = useState<string>('');
  const [escrituraNroLeg, setEscrituraNroLeg] = useState<string>('');
  const [fechaEscrituraLeg, setFechaEscrituraLeg] = useState<string>('');
  const [hojaSeguridadNroLeg, setHojaSeguridadNroLeg] = useState<string>('');
  const [diaLeg, setDiaLeg] = useState<string>('');
  const [mesLeg, setMesLeg] = useState<string>('');
  const [anioLeg, setAnioLeg] = useState<string>('');

  // PLANTILLA 0: Protocolo
  const TEXTO_DEFECTO_PROTOCOLO = '';
  const [textoRegistrosPublicos, setTextoRegistrosPublicos] = useState<string>('');
  const [fueEditadoRegistros, setFueEditadoRegistros] = useState<boolean>(false);
  const protocoloTextoVertical = fueEditadoRegistros ? textoRegistrosPublicos : TEXTO_DEFECTO_PROTOCOLO;

  const handleFocusRegistros = () => {
    if (!fueEditadoRegistros) {
      setFueEditadoRegistros(true);
    }
  };

  const handleChangeRegistros = (nuevoValor: string) => {
    if (!fueEditadoRegistros) {
      setFueEditadoRegistros(true);
    }
    setTextoRegistrosPublicos(nuevoValor);
  };

  const [protocoloPaginas, setProtocoloPaginas] = useState<string[]>(['']);
  const textareasRefs = useRef<(HTMLTextAreaElement | null)[]>([]);


  const handleTextareaChange = (index: number, e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const texto = e.target.value;
    const nuevasPaginas = [...protocoloPaginas];
    
    // Límite de seguridad: Cuántos caracteres entran aproximadamente en 25 renglones
    // Ajustable según el tamaño de fuente. 1800 es un buen promedio para oficios.
    const MAX_CARACTERES_POR_PAGINA = 1800; 
    const MAX_LINEAS_ENTER = 25;

    const lineas = texto.split('\n');

    // CONDICIÓN 1: Si hay más de 25 Enters forzados
    if (lineas.length > MAX_LINEAS_ENTER) {
      nuevasPaginas[index] = lineas.slice(0, MAX_LINEAS_ENTER).join('\n');
      const sobrante = lineas.slice(MAX_LINEAS_ENTER).join('\n');
      
      const sobranteLimpio = sobrante.trim();
      if (sobranteLimpio.length > 0) {
        if (nuevasPaginas.length <= index + 1) {
          nuevasPaginas.push(sobranteLimpio);
        } else {
          nuevasPaginas[index + 1] = sobranteLimpio + (nuevasPaginas[index + 1] ? '\n' + nuevasPaginas[index + 1] : '');
        }
      }
      
      const resultado = nuevasPaginas.filter((p, i) => (p && p.trim() !== '') || i === 0);
      setProtocoloPaginas(resultado.length > 0 ? resultado : ['']);
      setTimeout(() => {
        textareasRefs.current[index + 1]?.focus();
        textareasRefs.current[index + 1]?.setSelectionRange(0, 0);
      }, 50);
    } 
    // CONDICIÓN 2: Si el texto es muy largo pero no tiene Enters (párrafos bloque)
    else if (texto.length > MAX_CARACTERES_POR_PAGINA) {
      let puntoDeCorte = texto.lastIndexOf(' ', MAX_CARACTERES_POR_PAGINA);
      if (puntoDeCorte === -1) puntoDeCorte = MAX_CARACTERES_POR_PAGINA; // Fallback

      const textoActual = texto.substring(0, puntoDeCorte);
      const sobrante = texto.substring(puntoDeCorte).trimStart();

      nuevasPaginas[index] = textoActual;

      const sobranteLimpio = sobrante.trim();
      if (sobranteLimpio.length > 0) {
        if (nuevasPaginas.length <= index + 1) {
          nuevasPaginas.push(sobranteLimpio);
        } else {
          nuevasPaginas[index + 1] = sobranteLimpio + (nuevasPaginas[index + 1] ? ' ' + nuevasPaginas[index + 1] : '');
        }
      }

      const resultado = nuevasPaginas.filter((p, i) => i === 0 || (p && p.trim() !== ''));
      setProtocoloPaginas(resultado.length > 0 ? resultado : ['']);
      setTimeout(() => {
        textareasRefs.current[index + 1]?.focus();
        textareasRefs.current[index + 1]?.setSelectionRange(0, 0);
      }, 50);
    } 
    // Si no excede nada, guarda el texto normal y elimina páginas vacías sobrantes o intermedias
    else {
      nuevasPaginas[index] = texto;
      const resultado = nuevasPaginas.filter((p, i) => i === 0 || (p && p.trim() !== ''));
      setProtocoloPaginas(resultado.length > 0 ? resultado : ['']);
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Backspace') {
      const ta = e.currentTarget;
      if (ta.selectionStart === 0 && ta.selectionEnd === 0 && index > 0) {
        e.preventDefault();
        const nuevasPaginas = [...protocoloPaginas];
        const textoActual = nuevasPaginas[index] || '';
        const textoAnterior = nuevasPaginas[index - 1] || '';

        // Toma el texto de la página actual, súmalo al final de la página anterior
        nuevasPaginas[index - 1] = textoAnterior + textoActual;
        // Elimina la página actual del array (splice)
        nuevasPaginas.splice(index, 1);
        // Actualiza el estado
        setProtocoloPaginas([...nuevasPaginas]);

        setTimeout(() => {
          const prevTa = textareasRefs.current[index - 1];
          if (prevTa) {
            prevTa.focus();
            prevTa.setSelectionRange(textoAnterior.length, textoAnterior.length);
          }
        }, 50);
      }
    }
  };

  const imprimirConIframe = (html: string) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const iframeDoc = iframe.contentWindow?.document || iframe.contentDocument;
    if (iframeDoc) {
      iframeDoc.open();
      iframeDoc.write(html);
      iframeDoc.close();
      iframe.contentWindow?.focus();
      setTimeout(() => {
        iframe.contentWindow?.print();
        setTimeout(() => {
          if (iframe.parentNode) {
            document.body.removeChild(iframe);
          }
        }, 1500);
      }, 500);
    } else {
      window.print();
    }
  };

  const handlePrint = () => {
    const lienzoEl = document.getElementById('lienzo-notarial');
    if (!lienzoEl) { window.print(); return; }

    const clone = lienzoEl.cloneNode(true) as HTMLElement;
    clone.style.transform = `translate(${offsetX}mm, ${offsetY}mm)`;
    clone.style.transformOrigin = 'top left';
    clone.style.transition = 'none';

    // 1. Mostrar texto espejo y ocultar UI interactiva
    clone.querySelectorAll('textarea').forEach((ta) => ta.remove());
    clone.querySelectorAll('.print\\:block, [class*="print:block"]').forEach((mirror) => {
      mirror.classList.remove('hidden');
      (mirror as HTMLElement).style.display = 'block';
    });
    clone.querySelectorAll('.guia-impresion, .print\\:hidden, .renglones-container').forEach((el) => el.remove());

    // 2. Limpieza de estilos inline inyectados por React en .z-20
    clone.querySelectorAll('.z-20').forEach((el) => {
      const hEl = el as HTMLElement;
      hEl.style.padding = '';
      hEl.style.margin = '';
      hEl.style.width = '';
      hEl.style.height = '';
      hEl.style.position = '';
      hEl.style.paddingTop = '';
      hEl.style.paddingBottom = '';
      hEl.style.paddingLeft = '';
      hEl.style.paddingRight = '';
      hEl.style.top = '';
      hEl.style.bottom = '';
      hEl.style.left = '';
      hEl.style.right = '';
      hEl.classList.remove('print:!p-0', 'print:!static', 'print:!h-auto', 'print:!overflow-visible');
    });

    // 3. Limpieza del DOM clonado y Aislamiento de Hojas
    const paginas = Array.from(clone.querySelectorAll('.hoja-notarial'));
    const paginasValidas: HTMLElement[] = [];

    paginas.forEach((pag) => {
      const divEspejo = pag.querySelector('.print\\:block') || pag.querySelector('[class*="print:block"]');
      if (!divEspejo || (divEspejo.textContent || '').trim() === '') {
        pag.remove();
      } else {
        paginasValidas.push(pag as HTMLElement);
      }
    });

    // Aislamiento del Lomo:
    if (paginasValidas.length > 0) {
      // Eliminar lomos en hojas posteriores (index > 0)
      paginasValidas.forEach((pag, idx) => {
        if (idx > 0) {
          pag.querySelectorAll('.texto-vertical-sello, .lomo-impresion, .nuevo-lomo-grid, .caja-fija-lomo').forEach((el) => el.remove());
        }
      });

      // En la primera hoja (index === 0)
      if (tipoDocumento === 'Sellado Notarial - Protocolo') {
        const pagina1 = paginasValidas[0];
        let lomo = pagina1.querySelector('.caja-fija-lomo, .nuevo-lomo-grid, .texto-vertical-sello, .lomo-impresion') as HTMLElement;

        if (!lomo) {
          lomo = document.createElement('div');
          pagina1.insertBefore(lomo, pagina1.firstChild);
        } else if (pagina1.firstChild !== lomo) {
          pagina1.insertBefore(lomo, pagina1.firstChild);
        }

        lomo.className = 'caja-fija-lomo';
        lomo.removeAttribute('style');
        lomo.innerHTML = '';
        if (protocoloTextoVertical.trim() !== '') {
          const lomoSpan = document.createElement('span');
          lomoSpan.textContent = protocoloTextoVertical;
          lomo.appendChild(lomoSpan);
        }
      }
    }

    // Para plantillas de una sola hoja (Certificación, Concuerda, Legalización)
    if (tipoDocumento !== 'Sellado Notarial - Protocolo') {
      clone.classList.add('plantilla-unica-hoja');
      clone.classList.remove('shadow-2xl', 'flex', 'flex-col', 'justify-between');
      clone.style.display = 'block';
      clone.style.width = '215.9mm';
      clone.style.height = '355.6mm';
      clone.style.maxHeight = '355.6mm';
      clone.style.overflow = 'hidden';
      clone.style.boxSizing = 'border-box';
      clone.style.margin = '0';
      clone.style.padding = '0';
      clone.style.border = 'none';
    }

    // Convertir todos los inputs a spans transfiriendo exactamente su id, style, className y contenido
    clone.querySelectorAll('input').forEach((inp) => {
      const span = document.createElement('span');
      let valorTexto = inp.value;
      if (!valorTexto || valorTexto.trim() === '') {
        if (rellenoGuiones) {
          if (inp.id === 'compareciente-nombre-2' || inp.id === 'compareciente-nombre-3' || inp.id === 'compareciente-nombre-4') {
            valorTexto = '****************************************';
          } else if (inp.id === 'compareciente-cedula-2' || inp.id === 'compareciente-cedula-3' || inp.id === 'compareciente-cedula-4') {
            valorTexto = '****************';
          } else if (inp.id === 'compareciente-ciudad-2' || inp.id === 'compareciente-ciudad-3' || inp.id === 'compareciente-ciudad-4') {
            valorTexto = '****************************************';
          } else if (inp.id === 'linea-adicional-concuerda') {
            valorTexto = '-----------------------------------------------------';
          } else {
            valorTexto = '\u00A0';
          }
        } else {
          valorTexto = '\u00A0';
        }
      }
      span.textContent = valorTexto;
      if (inp.id) span.id = inp.id;
      span.className = inp.className;
      const inlineStyle = inp.getAttribute('style');
      if (inlineStyle) span.setAttribute('style', inlineStyle);
      inp.parentNode?.replaceChild(span, inp);
    });

    // Capturar todos los estilos y links de Tailwind presentes en el documento principal
    const estilosTailwind = Array.from(
      document.head.querySelectorAll('style, link[rel="stylesheet"]')
    ).map((node) => node.outerHTML).join('\n');

    const titulo = `Documento Notarial - ${tipoDocumento}`;

    const htmlImpresion = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>${titulo}</title>
  ${estilosTailwind}
  <style>
    /* ==========================================================================
       CONFIGURACIÓN DE PÁGINA FÍSICA ESTRICTA (OFICIO PARAGUAYO: 215.9mm x 355.6mm)
       ========================================================================== */
    @page { 
      size: 215.9mm 355.6mm; 
      margin: 0mm !important; 
    }
    
    html, body { 
      width: 215.9mm !important;
      height: 355.6mm !important;
      margin: 0mm !important; 
      padding: 0mm !important; 
      background: #ffffff !important; 
      -webkit-print-color-adjust: exact; 
      print-color-adjust: exact; 
      zoom: 1 !important; 
    }
    
    * { 
      box-sizing: border-box !important; 
    }

    #lienzo-notarial {
      width: 215.9mm !important;
      min-height: 355.6mm !important;
      margin: 0mm !important;
      padding: 0mm !important;
      box-shadow: none !important;
      transform: translate(${offsetX}mm, ${offsetY}mm) !important;
      transform-origin: top left !important;
      page-break-inside: avoid !important;
      break-inside: avoid !important;
    }

    /* HOJAS NOTARIALES (Oficio / Legal: 215.9mm x 355.6mm) */
    .hoja-notarial {
      width: 215.9mm !important;
      height: 355.6mm !important;
      max-height: 355.6mm !important;
      position: relative !important;
      overflow: hidden !important;
      page-break-inside: avoid !important;
      break-inside: avoid !important;
      page-break-after: always !important;
      break-after: page !important;
      margin: 0mm !important;
      padding: 0mm !important;
      display: block !important;
      box-sizing: border-box !important;
      background: #ffffff !important;
      border: none !important;
      box-shadow: none !important;
    }

    .hoja-notarial:last-child {
      page-break-after: avoid !important;
      break-after: avoid !important;
    }

    /* PLANTILLAS DE UNA SOLA HOJA (Certificación, Concuerda, Legalización) */
    .plantilla-unica-hoja, .contenedor-hoja {
      width: 215.9mm !important;
      height: 355.6mm !important;
      max-height: 355.6mm !important;
      position: relative !important;
      box-sizing: border-box !important;
      overflow: hidden !important;
      background: #ffffff !important;
      page-break-after: avoid !important;
      break-after: avoid !important;
      margin: 0mm !important;
      padding: 0mm !important;
      box-shadow: none !important;
    }

    /* CUERPO DE TEXTO DE PROTOCOLO - SIMETRÍA DOBLE FAZ ESTRICTA */
    /* ANVERSO (Carilla 1 / Frente): top 64.5mm, left 41.0mm, width 150.0mm */
    .pagina-anverso #notarial-cuerpo-texto,
    .pagina-anverso [id^="notarial-cuerpo-texto"],
    .pagina-anverso .notarial-cuerpo-texto {
      position: absolute !important;
      top: 64.5mm !important;
      left: 41.0mm !important;
      width: 150.0mm !important;
      height: 211.75mm !important;
      line-height: ${interlineadoGlobal}mm !important;
      font-size: ${fontSizeGlobal} !important;
      font-family: ${fontFamilyGlobal} !important;
      font-weight: ${textBold ? 'bold' : 'normal'} !important;
      font-style: ${textItalic ? 'italic' : 'normal'} !important;
      text-decoration: ${textUnderline ? 'underline' : 'none'} !important;
      text-align: ${textAlign} !important;
      margin: 0mm !important;
      padding: 0mm !important;
      display: block !important;
      box-sizing: border-box !important;
    }

    /* REVERSO (Carilla 2 / Dorso): Margen izquierdo libre 25mm, Lomo derecho a 35mm */
    .pagina-reverso #notarial-cuerpo-texto,
    .pagina-reverso [id^="notarial-cuerpo-texto"],
    .pagina-reverso .notarial-cuerpo-texto {
      position: absolute !important;
      top: 42.55mm !important;
      left: 25.0mm !important;
      width: 155.9mm !important;
      height: 211.75mm !important;
      line-height: ${interlineadoGlobal}mm !important;
      font-size: ${fontSizeGlobal} !important;
      font-family: ${fontFamilyGlobal} !important;
      font-weight: ${textBold ? 'bold' : 'normal'} !important;
      font-style: ${textItalic ? 'italic' : 'normal'} !important;
      text-decoration: ${textUnderline ? 'underline' : 'none'} !important;
      text-align: ${textAlign} !important;
      margin: 0mm !important;
      padding: 0mm !important;
      display: block !important;
      box-sizing: border-box !important;
    }

    /* ==========================================================================
       HOJA 1: CERTIFICACIÓN DE FIRMAS - COORDENADAS MILIMÉTRICAS ESTRICTAS
       ========================================================================== */
    #contenedor-hoja-1 {
      position: relative !important;
      top: 0mm !important;
      left: 0mm !important;
      width: 215.9mm !important;
      height: 355.6mm !important;
      max-height: 355.6mm !important;
      overflow: hidden !important;
      background: #ffffff !important;
      margin: 0mm !important;
      padding: 0mm !important;
      box-sizing: border-box !important;
    }

    #contenedor-hoja-1 .capa-datos-certificacion {
      position: absolute !important;
      top: 0mm !important;
      left: 0mm !important;
      width: 215.9mm !important;
      height: 355.6mm !important;
    }

    #contenedor-hoja-1 span,
    #contenedor-hoja-1 .campo-hoja-1,
    #contenedor-hoja-1 .input-impresion {
      position: absolute !important;
      white-space: nowrap !important;
      border: none !important;
      background: transparent !important;
      color: #000000 !important;
      font-weight: bold !important;
      line-height: 1 !important;
      margin: 0mm !important;
      padding: 0mm !important;
      box-sizing: border-box !important;
    }

    #contenedor-hoja-1 #titular-notaria-cf, #contenedor-hoja-1 .pos-cert-firmas-t1 { top: 74.0mm !important; left: 99.2mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #registro-notaria-cf, #contenedor-hoja-1 .pos-cert-firmas-t2 { top: 86.0mm !important; left: 69.6mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #ciudad-registro-cf, #contenedor-hoja-1 .pos-cert-firmas-t3 { top: 86.0mm !important; left: 137.3mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #tipo-contrato-cf, #contenedor-hoja-1 .pos-cert-tramo1 { top: 124.0mm !important; left: 160.6mm !important; font-size: 8pt !important; }
    #contenedor-hoja-1 #objeto-acto-cf, #contenedor-hoja-1 .pos-cert-tramo2 { top: 134.5mm !important; left: 31.5mm !important; font-size: 8pt !important; }

    #contenedor-hoja-1 #compareciente-nombre-1, #contenedor-hoja-1 .pos-cert-inciso-a-nom { top: 146.0mm !important; left: 37.8mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #compareciente-cedula-1, #contenedor-hoja-1 .pos-cert-inciso-a-doc { top: 146.0mm !important; left: 154.3mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #compareciente-ciudad-1, #contenedor-hoja-1 .pos-cert-inciso-a-dom { top: 157.0mm !important; left: 63.2mm !important; font-size: 12pt !important; }

    #contenedor-hoja-1 #compareciente-nombre-2, #contenedor-hoja-1 .pos-cert-inciso-b-nom { top: 169.0mm !important; left: 37.8mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #compareciente-cedula-2, #contenedor-hoja-1 .pos-cert-inciso-b-doc { top: 169.0mm !important; left: 155.3mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #compareciente-ciudad-2, #contenedor-hoja-1 .pos-cert-inciso-b-dom { top: 180.0mm !important; left: 63.2mm !important; font-size: 12pt !important; }

    #contenedor-hoja-1 #compareciente-nombre-3, #contenedor-hoja-1 .pos-cert-inciso-c-nom { top: 192.0mm !important; left: 37.8mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #compareciente-cedula-3, #contenedor-hoja-1 .pos-cert-inciso-c-doc { top: 192.0mm !important; left: 155.3mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #compareciente-ciudad-3, #contenedor-hoja-1 .pos-cert-inciso-c-dom { top: 203.0mm !important; left: 63.2mm !important; font-size: 12pt !important; }

    #contenedor-hoja-1 #compareciente-nombre-4, #contenedor-hoja-1 .pos-cert-inciso-d-nom { top: 215.5mm !important; left: 37.8mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #compareciente-cedula-4, #contenedor-hoja-1 .pos-cert-inciso-d-doc { top: 215.5mm !important; left: 154.3mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #compareciente-ciudad-4, #contenedor-hoja-1 .pos-cert-inciso-d-dom { top: 225.0mm !important; left: 63.2mm !important; font-size: 12pt !important; }

    #contenedor-hoja-1 #libro-tomo-cf, #contenedor-hoja-1 .pos-cert-tomo { top: 244.0mm !important; left: 80.2mm !important; font-size: 8pt !important; }

    #contenedor-hoja-1 #hora-certificacion, #contenedor-hoja-1 .pos-cert-hora { top: 282.0mm !important; left: 82.0mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #dia-certificacion, #contenedor-hoja-1 .pos-cert-dia { top: 282.0mm !important; left: 120.0mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #mes-certificacion, #contenedor-hoja-1 .pos-cert-mes { top: 282.0mm !important; left: 143.0mm !important; font-size: 12pt !important; }
    #contenedor-hoja-1 #anio-letras-cierre, #contenedor-hoja-1 .pos-cert-anio { top: 291.5mm !important; left: 62.0mm !important; font-size: 12pt !important; }

    /* ==========================================================================
       HOJA 2: CONCUERDA - COORDENADAS MILIMÉTRICAS ESTRICTAS
       ========================================================================== */
    #contenedor-hoja-2 {
      position: relative !important;
      top: 0mm !important;
      left: 0mm !important;
      width: 215.9mm !important;
      height: 355.6mm !important;
      max-height: 355.6mm !important;
      overflow: hidden !important;
      background: #ffffff !important;
      margin: 0mm !important;
      padding: 0mm !important;
      box-sizing: border-box !important;
    }

    #contenedor-hoja-2 .capa-datos-concuerda {
      position: absolute !important;
      top: 0mm !important;
      left: 0mm !important;
      width: 215.9mm !important;
      height: 355.6mm !important;
      font-family: Arial, Helvetica, sans-serif !important;
    }

    #contenedor-hoja-2 span,
    #contenedor-hoja-2 .campo-hoja-2,
    #contenedor-hoja-2 .input-impresion {
      position: absolute !important;
      white-space: nowrap !important;
      border: none !important;
      background: transparent !important;
      color: #000000 !important;
      font-weight: bold !important;
      font-family: Arial, Helvetica, sans-serif !important;
      line-height: 1 !important;
      margin: 0mm !important;
      padding: 0mm !important;
      box-sizing: border-box !important;
    }

    #contenedor-hoja-2 #escritura-nro-concuerda, #contenedor-hoja-2 .pos-matriz { top: 84.2mm !important; left: 140.5mm !important; font-size: 12pt !important; }
    #contenedor-hoja-2 #fojas-concuerda, #contenedor-hoja-2 .pos-folio { top: 93.7mm !important; left: 36.8mm !important; font-size: 12pt !important; }
    #contenedor-hoja-2 #division-concuerda, #contenedor-hoja-2 .pos-division { top: 93.7mm !important; left: 142.6mm !important; font-size: 12pt !important; }
    #contenedor-hoja-2 #seccion-concuerda, #contenedor-hoja-2 .pos-seccion { top: 105.2mm !important; left: 47.3mm !important; font-size: 12pt !important; }
    #contenedor-hoja-2 #registro-concuerda, #contenedor-hoja-2 .pos-registro { top: 104.8mm !important; left: 108.7mm !important; font-size: 12pt !important; }
    #contenedor-hoja-2 #ciudad-concuerda, #contenedor-hoja-2 .pos-asiento { top: 115.5mm !important; left: 56.0mm !important; font-size: 12pt !important; }
    #contenedor-hoja-2 #notario-nombre-concuerda, #contenedor-hoja-2 .pos-autorizante { top: 126.2mm !important; left: 57.9mm !important; font-size: 12pt !important; }
    #contenedor-hoja-2 #notario-caracter-concuerda, #contenedor-hoja-2 .pos-caracter { top: 137.2mm !important; left: 60.0mm !important; font-size: 12pt !important; }
    #contenedor-hoja-2 #copia-concuerda, #contenedor-hoja-2 .pos-copia { top: 147.2mm !important; left: 49.0mm !important; font-size: 12pt !important; }
    #contenedor-hoja-2 #destinatario-concuerda, #contenedor-hoja-2 .pos-destinatario { top: 147.2mm !important; left: 121.4mm !important; font-size: 11.5pt !important; }
    #contenedor-hoja-2 #linea-adicional-concuerda, #contenedor-hoja-2 .pos-linea-adicional { top: 158.2mm !important; left: 26.2mm !important; font-size: 8pt !important; }
    #contenedor-hoja-2 #dia-concuerda, #contenedor-hoja-2 .pos-dia { top: 158.2mm !important; left: 100.3mm !important; font-size: 12pt !important; }
    #contenedor-hoja-2 #mes-concuerda, #contenedor-hoja-2 .pos-mes { top: 168.7mm !important; left: 34.6mm !important; font-size: 12pt !important; }
    #contenedor-hoja-2 #anio-concuerda, #contenedor-hoja-2 .pos-anio { top: 168.7mm !important; left: 81.2mm !important; font-size: 12pt !important; }

    /* CAJA FIJA LOMO (Texto vertical de abajo hacia arriba anclado a 15mm) */
    .caja-fija-lomo {
      position: absolute !important;
      left: 15mm !important;
      top: 42.55mm !important;
      width: 12mm !important;
      height: 211.75mm !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      transform: none !important;
      z-index: 9999 !important;
      pointer-events: none !important;
    }

    .caja-fija-lomo span {
      writing-mode: vertical-rl !important;
      transform: rotate(180deg) !important;
      white-space: nowrap !important;
      text-transform: uppercase !important;
      color: #000000 !important;
      font-size: 7pt !important;
      font-weight: 900 !important;
      letter-spacing: 0.5mm !important;
      font-family: "Times New Roman", Times, serif !important;
    }

    /* TIPOGRAFÍA NOTARIAL DE ALTA PRECISIÓN */
    .print\\:block, [class*="print:block"] {
      font-family: ${fontFamilyGlobal} !important;
      font-size: ${fontSizeGlobal} !important;
      line-height: ${interlineadoGlobal}mm !important;
      font-weight: ${textBold ? 'bold' : 'normal'} !important;
      font-style: ${textItalic ? 'italic' : 'normal'} !important;
      text-decoration: ${textUnderline ? 'underline' : 'none'} !important;
      text-align: ${textAlign} !important;
      text-justify: ${textAlign === 'justify' ? 'inter-word' : 'auto'} !important;
      white-space: pre-wrap !important;
      color: #000000 !important;
      display: block !important;
      margin: 0mm !important;
      padding: 0mm !important;
    }


    /* ==========================================================================
       HOJA 3: LEGALIZACIÓN - COORDENADAS MILIMÉTRICAS ESTRICTAS
       ========================================================================== */
    #contenedor-hoja-3 {
      position: absolute !important;
      top: 0mm !important;
      left: 0mm !important;
      width: 215.9mm !important;
      height: 355.6mm !important;
      max-height: 355.6mm !important;
      overflow: hidden !important;
      background: #ffffff !important;
      margin: 0mm !important;
      padding: 0mm !important;
      box-sizing: border-box !important;
    }

    #contenedor-hoja-3 .capa-datos-legalizacion {
      position: absolute !important;
      top: 0mm !important;
      left: 0mm !important;
      width: 215.9mm !important;
      height: 355.6mm !important;
      margin: 0mm !important;
      padding: 0mm !important;
    }

    #contenedor-hoja-3 span,
    #contenedor-hoja-3 input,
    #contenedor-hoja-3 .campo-hoja-3,
    #contenedor-hoja-3 .input-impresion {
      position: absolute !important;
      white-space: nowrap !important;
      border: none !important;
      outline: none !important;
      background: transparent !important;
      color: #000000 !important;
      box-shadow: none !important;
      font-family: "Times New Roman", Times, serif !important;
      font-size: 11pt !important;
      line-height: 1 !important;
      margin: 0mm !important;
      padding: 0mm !important;
      box-sizing: border-box !important;
    }

    #contenedor-hoja-3 #notaria-titular,
    #contenedor-hoja-3 .pos-leg-notaria {
      top: 97.5mm !important;
      left: 72.0mm !important;
      width: 92.0mm !important;
      height: 5.5mm !important;
      font-weight: bold !important;
      font-style: italic !important;
      font-family: "Times New Roman", Times, serif !important;
    }

    #contenedor-hoja-3 #numero-registro,
    #contenedor-hoja-3 .pos-leg-registro {
      top: 111.0mm !important;
      left: 35.0mm !important;
      width: 58.0mm !important;
      height: 5.5mm !important;
      font-weight: normal !important;
      font-style: normal !important;
      font-family: "Times New Roman", Times, serif !important;
    }

    #contenedor-hoja-3 #fecha-emision-leg,
    #contenedor-hoja-3 .pos-leg-fecha-doc {
      top: 137.5mm !important;
      left: 30.0mm !important;
      width: 40.0mm !important;
      height: 5.5mm !important;
      font-weight: normal !important;
      font-style: normal !important;
      font-family: "Times New Roman", Times, serif !important;
    }

    #contenedor-hoja-3 #control-hoja-leg,
    #contenedor-hoja-3 .pos-leg-control {
      top: 137.5mm !important;
      left: 152.0mm !important;
      width: 55.0mm !important;
      height: 5.5mm !important;
      font-weight: normal !important;
      font-style: normal !important;
      font-family: "Times New Roman", Times, serif !important;
    }

    #contenedor-hoja-3 #dia-legalizacion,
    #contenedor-hoja-3 .pos-leg-dia {
      top: 175.5mm !important;
      left: 98.0mm !important;
      width: 12.0mm !important;
      height: 5.5mm !important;
      font-weight: normal !important;
      font-style: normal !important;
      font-family: "Times New Roman", Times, serif !important;
    }

    #contenedor-hoja-3 #mes-anio-legalizacion,
    #contenedor-hoja-3 .pos-leg-mes {
      top: 175.5mm !important;
      left: 128.0mm !important;
      width: 26.0mm !important;
      height: 5.5mm !important;
      font-weight: normal !important;
      font-style: normal !important;
      font-family: "Times New Roman", Times, serif !important;
    }

    #contenedor-hoja-3 #anio-legalizacion,
    #contenedor-hoja-3 .pos-leg-anio {
      top: 175.5mm !important;
      left: 176.0mm !important;
      width: 16.0mm !important;
      height: 5.5mm !important;
      font-weight: normal !important;
      font-style: normal !important;
      font-family: "Times New Roman", Times, serif !important;
    }

    /* CAMPOS DE FORMULARIO CONVERTIDOS A SPAN */
    .input-impresion {
      position: absolute !important;
      white-space: nowrap !important;
      display: block !important;
    }

    /* OCULTAR ELEMENTOS NO IMPRIMIBLES */
    .guia-impresion, .print\\:hidden, textarea, .renglones-container { 
      display: none !important; 
    }
  </style>
</head>
<body>
  ${clone.outerHTML}
  <script>
    window.onload = () => {
      window.focus();
      setTimeout(() => { window.print(); }, 250);
    };
  </script>
</body>
</html>`;

    try {
      const win = window.open('', '_blank');
      if (win) {
        win.document.open();
        win.document.write(htmlImpresion);
        win.document.close();
        win.focus();
        setTimeout(() => {
          try {
            win.print();
          } catch (e) {
            console.warn('Fallback a iframe tras error en popup:', e);
            imprimirConIframe(htmlImpresion);
          }
        }, 300);
        return;
      }
    } catch (e) {
      console.warn('Popup bloqueado, utilizando iframe oculto:', e);
    }

    imprimirConIframe(htmlImpresion);
  };

  const guionesSeguridad = '------------------------------------------------------------------------';

  // Función para saltar al siguiente input o al botón de imprimir al presionar Enter
  const handleEnterKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const container = document.getElementById('lienzo-notarial');
      if (!container) return;
      
      const inputs = Array.from(container.querySelectorAll('input.input-impresion:not([readOnly])')) as HTMLInputElement[];
      const index = inputs.indexOf(e.currentTarget);
      
      if (index > -1) {
        if (index < inputs.length - 1) {
          // Si hay más inputs, salta al siguiente
          inputs[index + 1].focus();
        } else {
          // Si es el último input, salta al botón de imprimir
          const btnImprimir = document.getElementById('btn-imprimir-hoja');
          if (btnImprimir) {
            btnImprimir.focus();
          }
        }
      }
    }
  };

  return (
    <div id="contenedor-principal-notarial" className="min-h-screen bg-[#F6F7F9] text-slate-800 flex flex-col font-sans print:min-h-0 print:bg-white print:block print:m-0 print:p-0">
      {/* Estilos de Paginación Estricta de 25 líneas con Simetría Doble Faz (Anverso/Reverso) */}
      <style>{`
        .lomo-impresion, .texto-vertical-sello {
          position: absolute !important;
          left: 15mm !important;
          top: 42.55mm !important;
          width: 12mm !important;
          height: 211.75mm !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          writing-mode: horizontal-tb !important;
          transform: none !important;
          z-index: 100 !important;
          pointer-events: none !important;
        }
        .texto-vertical-contenido {
          writing-mode: vertical-rl !important;
          transform: rotate(180deg) !important;
          display: inline-block !important;
          white-space: nowrap !important;
        }
        #notarial-cuerpo-texto,
        .notarial-cuerpo-texto,
        .pagina-anverso #notarial-cuerpo-texto,
        .pagina-anverso .notarial-cuerpo-texto {
          position: absolute !important;
          top: 64.5mm !important;
          left: 41.0mm !important;
          width: 150.0mm !important;
          height: 211.75mm !important;
          line-height: ${interlineadoGlobal}mm !important;
          margin: 0mm !important;
          padding: 0mm !important;
          box-sizing: border-box !important;
        }
        .pagina-reverso #notarial-cuerpo-texto,
        .pagina-reverso .notarial-cuerpo-texto {
          top: 42.55mm !important;
          left: 25.0mm !important;
          width: 155.9mm !important;
          height: 211.75mm !important;
          line-height: ${interlineadoGlobal}mm !important;
        }
        @media print {
          @page {
            size: 215.9mm 355.6mm;
            margin: 0mm !important;
          }

          html, body {
            width: 215.9mm !important;
            height: 355.6mm !important;
            margin: 0mm !important;
            padding: 0mm !important;
            background: #ffffff !important;
            zoom: 1 !important;
          }

          /* Box Sizing Estricto */
          *, *::before, *::after,
          #lienzo-notarial,
          .print-container,
          .documento-notarial,
          .contenedor-maestro-impresion,
          .pagina-notarial,
          .pagina-anverso,
          .pagina-reverso,
          .hoja-notarial {
            box-sizing: border-box !important;
          }

          /* Ocultar absolutamente la interfaz fuera del lienzo para que (0,0) coincida con el borde físico de la hoja */
          header,
          .opciones-auxiliares-notarial,
          .barra-controles-notarial,
          .print\\:hidden,
          [class*="print:hidden"],
          textarea,
          .renglones-container,
          .texto-lateral-izq,
          .guia-impresion {
            display: none !important;
            visibility: hidden !important;
          }

          #contenedor-principal-notarial,
          #envoltorio-lienzo-notarial,
          #lienzo-notarial,
          #contenedor-paginas-protocolo {
            display: block !important;
            position: relative !important;
            top: 0mm !important;
            left: 0mm !important;
            width: 215.9mm !important;
            min-height: 355.6mm !important;
            margin: 0mm !important;
            padding: 0mm !important;
            background: #ffffff !important;
            box-shadow: none !important;
            transform: none !important;
          }

          #lienzo-notarial {
            transform: translate(${offsetX}mm, ${offsetY}mm) !important;
            transform-origin: top left !important;
          }

          .hoja-notarial,
          .contenedor-hoja {
            display: block !important;
            position: relative !important;
            top: 0mm !important;
            left: 0mm !important;
            width: 215.9mm !important;
            height: 355.6mm !important;
            min-height: 355.6mm !important;
            max-height: 355.6mm !important;
            margin: 0mm !important;
            padding: 0mm !important;
            background: #ffffff !important;
            color: #000000 !important;
            box-shadow: none !important;
            transform: none !important;
            overflow: hidden !important;
          }

          /* Hoja 0: Cuerpo de Texto de Protocolo (25 renglones exactos) */
          #notarial-cuerpo-texto,
          .notarial-cuerpo-texto,
          .pagina-anverso #notarial-cuerpo-texto,
          .pagina-anverso .notarial-cuerpo-texto {
            display: block !important;
            visibility: visible !important;
            position: absolute !important;
            top: 64.5mm !important;
            left: 41.0mm !important;
            width: 150.0mm !important;
            height: 211.75mm !important;
            line-height: ${interlineadoGlobal}mm !important;
            margin: 0mm !important;
            padding: 0mm !important;
            color: #000000 !important;
          }

          .pagina-reverso #notarial-cuerpo-texto,
          .pagina-reverso .notarial-cuerpo-texto {
            top: 42.55mm !important;
            left: 25.0mm !important;
            width: 155.9mm !important;
            height: 211.75mm !important;
            line-height: ${interlineadoGlobal}mm !important;
          }

          /* Controlar el Sello Vertical Exclusivamente desde CSS (Lectura de abajo hacia arriba) */
          .texto-vertical-sello,
          .lomo-impresion {
            position: absolute !important;
            top: 42.55mm !important;
            left: 15mm !important;
            height: 211.75mm !important;
            width: 12mm !important;
            display: flex !important;
            align-items: center !important;
            justify-content: center !important;
            writing-mode: horizontal-tb !important;
            transform: none !important;
            z-index: 100 !important;
            color: #64748b !important;
            font-family: sans-serif !important;
            font-size: 7pt !important;
            font-weight: 900 !important;
            letter-spacing: 0.5mm !important;
            text-transform: uppercase !important;
            pointer-events: none !important;
            margin: 0mm !important;
            padding: 0mm !important;
            float: none !important;
          }
          .texto-vertical-contenido {
            writing-mode: vertical-rl !important;
            transform: rotate(180deg) !important;
            display: inline-block !important;
            white-space: nowrap !important;
          }

          /* Asegurar renderizado único: Solo visible en la primera página */
          .hoja-notarial:not(:first-child) .texto-vertical-sello,
          .hoja-notarial:not(:first-child) .lomo-impresion,
          .pagina-reverso .texto-vertical-sello,
          .pagina-reverso .lomo-impresion {
            display: none !important;
            visibility: hidden !important;
          }

          /* Evitar que contenedores vacíos o elementos ocultos generen páginas de relleno */
          .pagina-anverso:empty, .pagina-reverso:empty, .hoja-notarial:empty {
            display: none !important;
          }

          /* Salto limpio entre carillas: a las páginas no finales sí, a la última no */
          .pagina-anverso:not(:last-child),
          .pagina-reverso:not(:last-child),
          .hoja-notarial:not(:last-child) {
            page-break-after: always !important;
            break-after: page !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          .pagina-anverso:last-child,
          .pagina-reverso:last-child,
          .hoja-notarial:last-child {
            page-break-after: avoid !important;
            break-after: avoid !important;
          }

          .print\\:block, [class*="print:block"] {
            display: block !important;
          }

          .guia-linea {
            border-bottom-color: transparent !important;
          }
          .input-impresion {
            position: absolute !important;
            border: none !important;
            background: transparent !important;
            color: #000000 !important;
            font-weight: bold !important;
            box-shadow: none !important;
            padding: 0mm !important;
            margin: 0mm !important;
          }
        }

        .pagina-notarial {
          position: relative;
          width: 215.9mm;
          min-height: 355.6mm;
          background: #ffffff;
          overflow: hidden;
          box-sizing: border-box;
        }
        /* ANVERSO (Impar) */
        .pagina-notarial.anverso .contenido-pagina {
          position: absolute;
          top: 64.5mm;
          left: 41.0mm;
          width: 150.0mm;
          line-height: ${interlineadoGlobal}mm; /* 25 renglones exactos */
        }
        /* REVERSO (Par) */
        .pagina-notarial.reverso .contenido-pagina {
          position: absolute;
          top: 42.55mm;
          left: 25.0mm;
          width: 155.9mm;
          line-height: ${interlineadoGlobal}mm;
        }
        .renglones-container {
          position: absolute;
          top: 64.5mm;
          left: 41.0mm;
          width: 150.0mm;
          height: 211.75mm;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          pointer-events: none;
        }
        .linea-renglon {
          display: flex;
          align-items: center;
          width: 100%;
          height: 8.47mm;
        }
        .nro-renglon {
          font-family: monospace;
          font-size: 8pt;
          color: #94a3b8;
          width: 6mm;
          text-align: right;
          padding-right: 2mm;
        }
        .guia-linea {
          flex: 1;
          border-bottom: 1px dotted #cbd5e1;
          height: 0;
        }
        .texto-lateral-izq {
          position: absolute;
          left: 15mm;
          top: 42.55mm;
          writing-mode: vertical-rl;
          transform: rotate(180deg);
          text-align: center;
          height: 211.75mm;
          font-family: sans-serif;
          font-size: 7pt;
          font-weight: 900;
          letter-spacing: 0.5mm;
          color: #64748b;
          text-transform: uppercase;
          pointer-events: none;
        }
      `}</style>

      {/* Cabecera Principal */}
      <header className="bg-white border border-slate-200 rounded-xl px-5 py-4 m-4 md:m-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 print:hidden">
        <div className="flex items-center gap-3 min-w-0">
          {onVolver && (
            <button
              onClick={onVolver}
              type="button"
              className="h-9 px-3.5 text-xs font-medium rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              ← Volver
            </button>
          )}
          <div className="bg-slate-50 border border-slate-200 text-slate-700 rounded-lg p-2 shrink-0">
            <Stamp className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight truncate">
              Sección Notarial
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              Plantillas oficiales de la Corte Suprema de Justicia generadas en formato milimétrico.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-2 h-9 px-3 rounded-lg bg-white border border-slate-200">
            <label htmlFor="tipo-doc-select" className="text-xs font-medium text-slate-500 whitespace-nowrap">
              Plantilla:
            </label>
            <select
              id="tipo-doc-select"
              value={tipoDocumento}
              onChange={(e) => handleCambiarTipoDocumento(e.target.value as TipoDocumentoNotarial)}
              className="bg-transparent text-xs font-medium text-slate-900 focus:outline-none cursor-pointer"
            >
              <option value="Sellado Notarial - Protocolo">Sellado Notarial - Protocolo</option>
              <option value="Certificación de Firmas">Certificación de Firmas</option>
              <option value="Concuerda">Hoja de Seguridad</option>
              <option value="Legalización">Legalización Notarial</option>
            </select>
          </div>
        </div>
      </header>

      {/* Contenedor del Lienzo Digital (Oficio / Legal: 215.9mm x 355.6mm) */}
      <div id="envoltorio-lienzo-notarial" className="flex-1 flex flex-col items-center justify-start p-4 md:p-8 overflow-auto bg-slate-100 print:p-0 print:m-0 print:block print:bg-white">
        {/* Barra Unificada de Control Notarial (Calibración, Tipografía, Formato, Espaciado, Guía, Guardar e Imprimir) */}
        <div className="barra-controles-notarial mb-4 bg-white border border-slate-200 rounded-xl p-4 space-y-3 print:hidden w-full max-w-7xl">
          {/* Fila 1: Calibración milimétrica + Acciones */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {/* Calibrador de Impresora (Offset X / Y) */}
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 h-9 text-slate-800">
                <span className="text-xs font-medium text-slate-600 flex items-center gap-1" title="Calibrador milimétrico de impresora">
                  <Sliders className="w-3.5 h-3.5 text-slate-500" />
                  Offset:
                </span>
                <div className="flex items-center gap-0.5 bg-white px-1.5 py-0.5 rounded border border-slate-200">
                  <span className="text-[11px] text-slate-500">X:</span>
                  <button
                    type="button"
                    onClick={() => setOffsetX(offsetX - 1)}
                    title="Restar 1mm horizontal"
                    className="px-1.5 py-0.5 hover:bg-slate-100 rounded text-slate-700 font-semibold cursor-pointer"
                  >
                    -
                  </button>
                  <span className="w-8 text-center font-mono text-[11px] font-semibold text-slate-800 tabular-nums">{offsetX}mm</span>
                  <button
                    type="button"
                    onClick={() => setOffsetX(offsetX + 1)}
                    title="Sumar 1mm horizontal"
                    className="px-1.5 py-0.5 hover:bg-slate-100 rounded text-slate-700 font-semibold cursor-pointer"
                  >
                    +
                  </button>
                </div>
                <div className="flex items-center gap-0.5 bg-white px-1.5 py-0.5 rounded border border-slate-200">
                  <span className="text-[11px] text-slate-500">Y:</span>
                  <button
                    type="button"
                    onClick={() => setOffsetY(offsetY - 1)}
                    title="Restar 1mm vertical"
                    className="px-1.5 py-0.5 hover:bg-slate-100 rounded text-slate-700 font-semibold cursor-pointer"
                  >
                    -
                  </button>
                  <span className="w-8 text-center font-mono text-[11px] font-semibold text-slate-800 tabular-nums">{offsetY}mm</span>
                  <button
                    type="button"
                    onClick={() => setOffsetY(offsetY + 1)}
                    title="Sumar 1mm vertical"
                    className="px-1.5 py-0.5 hover:bg-slate-100 rounded text-slate-700 font-semibold cursor-pointer"
                  >
                    +
                  </button>
                </div>
                {(offsetX !== 0 || offsetY !== 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setOffsetX(0);
                      setOffsetY(0);
                    }}
                    title="Restablecer Offset X e Y a 0mm"
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-900 underline ml-0.5 cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>

              {/* Espaciado vertical (Interlineado) */}
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 h-9 text-slate-800">
                <span className="text-xs font-medium text-slate-600 flex items-center gap-1" title="Espaciado vertical / Interlineado">
                  <MoveVertical className="w-3.5 h-3.5 text-slate-500" />
                  Líneas:
                </span>
                <div className="flex items-center gap-0.5 bg-white px-1 py-0.5 rounded border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setInterlineadoGlobal((prev) => Math.max(8.0, Number((prev - 0.2).toFixed(1))))}
                    title="Reducir interlineado (-0.2mm)"
                    className="px-1.5 py-0.5 hover:bg-slate-100 rounded text-slate-700 font-semibold cursor-pointer"
                  >
                    -
                  </button>
                  <span className="w-12 text-center font-mono text-[11px] font-semibold text-slate-800 tabular-nums">
                    {interlineadoGlobal.toFixed(1)}mm
                  </span>
                  <button
                    type="button"
                    onClick={() => setInterlineadoGlobal((prev) => Math.min(16.0, Number((prev + 0.2).toFixed(1))))}
                    title="Aumentar interlineado (+0.2mm)"
                    className="px-1.5 py-0.5 hover:bg-slate-100 rounded text-slate-700 font-semibold cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>

              {/* Margen horizontal (Indentación In/Out) */}
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 h-9 text-slate-800">
                <span className="text-xs font-medium text-slate-600 flex items-center gap-1" title="Margen horizontal / Sangría In-Out">
                  <MoveHorizontal className="w-3.5 h-3.5 text-slate-500" />
                  Margen H:
                </span>
                <div className="flex items-center gap-0.5 bg-white px-1 py-0.5 rounded border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setMargenHorizontal((prev) => Math.max(-25, prev - 1))}
                    title="Desplazar a la izquierda (-1mm)"
                    className="px-1.5 py-0.5 hover:bg-slate-100 rounded text-slate-700 font-semibold cursor-pointer"
                  >
                    ◄
                  </button>
                  <span className="w-11 text-center font-mono text-[11px] font-semibold text-slate-800 tabular-nums">
                    {margenHorizontal > 0 ? `+${margenHorizontal}` : margenHorizontal}mm
                  </span>
                  <button
                    type="button"
                    onClick={() => setMargenHorizontal((prev) => Math.min(25, prev + 1))}
                    title="Desplazar a la derecha (+1mm)"
                    className="px-1.5 py-0.5 hover:bg-slate-100 rounded text-slate-700 font-semibold cursor-pointer"
                  >
                    ►
                  </button>
                </div>
                {margenHorizontal !== 0 && (
                  <button
                    type="button"
                    onClick={() => setMargenHorizontal(0)}
                    title="Restablecer margen a 0mm"
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-900 underline ml-0.5 cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            {/* Bloque Derecho: Acciones (Guía, Limpiar, Guardar e Imprimir) */}
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setMostrarGuia(!mostrarGuia)}
                className="flex items-center gap-1.5 bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 h-9 px-3 text-xs font-medium rounded-lg transition-colors cursor-pointer"
              >
                {mostrarGuia ? <Eye className="w-3.5 h-3.5 text-slate-600" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
                <span>{mostrarGuia ? 'Guía Visible' : 'Guía Oculta'}</span>
              </button>

              <button
                type="button"
                onClick={handleLimpiarCampos}
                title={`Limpiar todos los campos de "${tipoDocumento}"`}
                className="flex items-center gap-1.5 bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 h-9 px-3 text-xs font-medium rounded-lg transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-slate-600" />
                <span>Limpiar Campos</span>
              </button>

              <button
                type="button"
                disabled={guardandoConfig}
                onClick={() => void handleGuardarConfiguracion()}
                title={`Guardar tipografía, calibración y márgenes para "${tipoDocumento}"`}
                className={`flex items-center gap-1.5 h-9 px-3 text-xs font-medium rounded-lg border transition-colors ${
                  guardandoConfig ? 'opacity-70 cursor-wait' : 'cursor-pointer'
                } ${
                  guardadoFeedback
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {guardadoFeedback ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>¡Guardado!</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5 text-slate-600" />
                    <span>{guardandoConfig ? 'Guardando...' : 'Guardar Config.'}</span>
                  </>
                )}
              </button>

              <button
                id="btn-imprimir-hoja"
                type="button"
                onClick={handlePrint}
                className="flex items-center gap-1.5 bg-slate-900 text-white hover:bg-slate-800 h-9 px-4 text-xs font-medium rounded-lg transition-colors cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir Hoja</span>
              </button>
            </div>
          </div>

          {/* Fila 2: Herramientas de Formato, Fuente y Tamaño (idénticas a Gestión de Escritos) */}
          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
            <span className="text-xs font-medium text-slate-500 flex items-center gap-1 mr-1">
              <Type className="w-3.5 h-3.5" />
              <span>Formato:</span>
            </span>

            {/* Negrita, Cursiva, Subrayado */}
            <div className="flex items-center gap-0.5 bg-slate-50 border border-slate-200 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setTextBold((prev) => !prev)}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  textBold
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
                title="Negrita"
                aria-label="Negrita"
              >
                <Bold className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTextItalic((prev) => !prev)}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  textItalic
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
                title="Cursiva"
                aria-label="Cursiva"
              >
                <Italic className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTextUnderline((prev) => !prev)}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  textUnderline
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
                title="Subrayado"
                aria-label="Subrayado"
              >
                <Underline className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Selector de Fuente Completo */}
            <select
              value={fontFamilyGlobal}
              onChange={(e) => setFontFamilyGlobal(e.target.value)}
              className="h-9 bg-white border border-slate-200 focus:border-slate-400 rounded-lg px-2.5 text-xs font-medium text-slate-800 outline-none cursor-pointer"
              title="Tipo de letra"
              aria-label="Tipo de letra"
            >
              {NOTARIAL_FONT_OPTIONS.map((font) => (
                <option key={font.label} value={font.value}>
                  {font.label}
                </option>
              ))}
            </select>

            {/* Control de Tamaño (A-, Select, A+) */}
            <div className="flex items-center bg-white border border-slate-200 rounded-lg overflow-hidden h-9">
              <button
                type="button"
                onClick={() => {
                  const idx = NOTARIAL_FONT_SIZES.indexOf(fontSizeGlobal as (typeof NOTARIAL_FONT_SIZES)[number]);
                  const nextIdx = idx > 0 ? idx - 1 : 0;
                  setFontSizeGlobal(NOTARIAL_FONT_SIZES[nextIdx]);
                }}
                disabled={NOTARIAL_FONT_SIZES.indexOf(fontSizeGlobal as (typeof NOTARIAL_FONT_SIZES)[number]) <= 0}
                title="Reducir tamaño (A-)"
                className="h-full px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer border-r border-slate-200"
              >
                A-
              </button>
              <select
                value={fontSizeGlobal}
                onChange={(e) => setFontSizeGlobal(e.target.value)}
                className="h-full bg-white px-2 text-xs font-medium text-slate-800 outline-none cursor-pointer tabular-nums"
                title="Tamaño de letra en puntos"
                aria-label="Tamaño de letra"
              >
                {NOTARIAL_FONT_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  const idx = NOTARIAL_FONT_SIZES.indexOf(fontSizeGlobal as (typeof NOTARIAL_FONT_SIZES)[number]);
                  const maxIdx = NOTARIAL_FONT_SIZES.length - 1;
                  const nextIdx = idx >= 0 && idx < maxIdx ? idx + 1 : maxIdx;
                  setFontSizeGlobal(NOTARIAL_FONT_SIZES[nextIdx]);
                }}
                disabled={NOTARIAL_FONT_SIZES.indexOf(fontSizeGlobal as (typeof NOTARIAL_FONT_SIZES)[number]) >= NOTARIAL_FONT_SIZES.length - 1}
                title="Aumentar tamaño (A+)"
                className="h-full px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer border-l border-slate-200"
              >
                A+
              </button>
            </div>

            {/* Alineaciones: Izquierda, Centro, Derecha, Justificado */}
            <div className="flex items-center gap-0.5 bg-slate-50 border border-slate-200 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setTextAlign('left')}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  textAlign === 'left'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
                title="Alinear a la izquierda"
                aria-label="Alinear a la izquierda"
              >
                <AlignLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTextAlign('center')}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  textAlign === 'center'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
                title="Centrar"
                aria-label="Centrar"
              >
                <AlignCenter className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTextAlign('right')}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  textAlign === 'right'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
                title="Alinear a la derecha"
                aria-label="Alinear a la derecha"
              >
                <AlignRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTextAlign('justify')}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  textAlign === 'justify'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
                title="Justificar"
                aria-label="Justificar"
              >
                <AlignJustify className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Fila 3: Opciones auxiliares (Autorrelleno y Registros Públicos) */}
          <div className="w-full pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700">
            <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-700 hover:text-slate-900 transition-colors">
              <input
                type="checkbox"
                checked={rellenoGuiones}
                onChange={(e) => setRellenoGuiones(e.target.checked)}
                className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
              />
              <span>Autorrellenar líneas vacías con guiones (----)</span>
            </label>

            {tipoDocumento === 'Sellado Notarial - Protocolo' && (
              <div className="flex items-center gap-2">
                <span className="text-slate-600 font-medium text-xs uppercase tracking-wide whitespace-nowrap">
                  Registros Públicos:
                </span>
                <input
                  type="text"
                  value={textoRegistrosPublicos}
                  onFocus={handleFocusRegistros}
                  onClick={handleFocusRegistros}
                  onChange={(e) => handleChangeRegistros(e.target.value)}
                  placeholder="Ej: PARA REGISTROS PÚBLICOS..."
                  className="bg-white border border-slate-200 text-slate-800 placeholder:text-slate-400 text-xs px-3 h-9 rounded-lg w-64 sm:w-80 md:w-96 outline-none focus:border-slate-400 transition-colors"
                />
              </div>
            )}
          </div>
        </div>

        <div 
          id="lienzo-notarial"
          style={{
            width: '215.9mm',
            minHeight: '355.6mm',
            transform: `translate(${offsetX}mm, ${offsetY}mm)`,
            transition: 'transform 0.1s ease-out'
          }}
          className={`${tipoDocumento === 'Sellado Notarial - Protocolo' ? 'relative flex flex-col items-center p-0' : 'bg-white text-black shadow-2xl relative p-0 flex flex-col justify-between'} box-border font-serif text-[12pt] leading-relaxed selection:bg-red-100`}
        >
          {/* ESTILOS TIPOGRÁFICOS Y DE CALIBRACIÓN GLOBALES PARA LAS 4 PLANTILLAS */}
          <style>{`
            #notarial-cuerpo-texto,
            .notarial-cuerpo-texto,
            #lienzo-notarial textarea {
              font-family: ${fontFamilyGlobal} !important;
              font-size: ${fontSizeGlobal} !important;
              font-weight: ${textBold ? 'bold' : 'normal'} !important;
              font-style: ${textItalic ? 'italic' : 'normal'} !important;
              text-decoration: ${textUnderline ? 'underline' : 'none'} !important;
              text-align: ${textAlign} !important;
            }
            .input-impresion:not([class*="pos-"]) {
              font-family: ${fontFamilyGlobal};
              font-size: ${fontSizeGlobal};
            }

/* Ajuste dinámico de interlineado (Espaciado Vertical) */
            #lienzo-notarial textarea,
            #lienzo-notarial .print\\:block,
            #notarial-cuerpo-texto,
            .notarial-cuerpo-texto,
            .linea-renglon,
            .contenido-pagina,
            .ajuste-interlineado-datos {
              line-height: ${interlineadoGlobal}mm !important;
            }

            /* Ajuste dinámico de margen horizontal (Indentación In/Out) */
            .ajuste-horizontal-datos,
            .capa-datos-concuerda,
            .capa-datos-certificacion,
            .capa-datos-legalizacion {
              transform: translateX(${margenHorizontal}mm) !important;
            }

            @media print {
              .input-impresion,
              #lienzo-notarial input,
              #lienzo-notarial textarea,
              #lienzo-notarial .print\\:block,
              .print\\:block {
                font-family: ${fontFamilyGlobal} !important;
                font-size: ${fontSizeGlobal} !important;
              }

              #notarial-cuerpo-texto,
              .notarial-cuerpo-texto,
              #lienzo-notarial .print\\:block {
                font-weight: ${textBold ? 'bold' : 'normal'} !important;
                font-style: ${textItalic ? 'italic' : 'normal'} !important;
                text-decoration: ${textUnderline ? 'underline' : 'none'} !important;
                text-align: ${textAlign} !important;
              }

              #lienzo-notarial textarea,
              #lienzo-notarial .print\\:block,
              #notarial-cuerpo-texto,
              .notarial-cuerpo-texto,
              .linea-renglon,
              .contenido-pagina,
              .ajuste-interlineado-datos {
                line-height: ${interlineadoGlobal}mm !important;
              }

              .ajuste-horizontal-datos,
              .capa-datos-concuerda,
              .capa-datos-certificacion,
              .capa-datos-legalizacion {
                transform: translateX(${margenHorizontal}mm) !important;
              }
            }
          `}</style>
          {/* MARCO EXTERIOR GUÍA (Solo visible en pantalla si mostrarGuia es true y no es Protocolo) */}
          {tipoDocumento !== 'Sellado Notarial - Protocolo' && (
            <div className={`absolute inset-4 border border-dashed border-slate-300 pointer-events-none transition-opacity duration-300 ${mostrarGuia ? 'opacity-100' : 'opacity-0'} guia-impresion`}></div>
          )}

          {/* ========================================================================= */}
          {/* PLANTILLA 1: CERTIFICACIÓN DE FIRMAS (COORDENADAS VML EXACTAS AL MILÍMETRO) */}
          {/* ========================================================================= */}
          {tipoDocumento === 'Certificación de Firmas' && (
            <div
              id="contenedor-hoja-1"
              className="contenedor-hoja relative w-[215.9mm] h-[355.6mm] overflow-hidden bg-white"
              style={{ width: '215.9mm', height: '355.6mm', position: 'relative', overflow: 'hidden', background: 'white' }}
            >
              {/* ESTILOS FORZADOS Y CLASES DE POSICIONAMIENTO PARA CERTIFICACIÓN DE FIRMAS */}
              <style>{`
                /* Contenedor padre de la Hoja 1 (Pantalla e Impresión) */
                #contenedor-hoja-1,
                .contenedor-hoja {
                  position: relative !important;
                  width: 215.9mm !important;
                  height: 355.6mm !important;
                  overflow: hidden !important;
                  background: white !important;
                  margin: 0mm !important;
                  padding: 0mm !important;
                }

                /* Reglas estrictas para todos los campos hijos de Certificación de Firmas */
                .capa-datos-certificacion input,
                .capa-datos-certificacion .campo-hoja-1 {
                  position: absolute !important;
                  white-space: nowrap !important;
                  margin: 0mm !important;
                  padding: 0mm !important;
                  background: transparent;
                  font-family: ${fontFamilyGlobal} !important;
                  font-weight: bold !important;
                  line-height: 1 !important;
                }

                .capa-datos-certificacion .campo-hoja-1:hover {
                  background-color: rgba(254, 243, 199, 0.35);
                  border-bottom-color: #64748b;
                }

                .capa-datos-certificacion .campo-hoja-1:focus {
                  background-color: rgba(254, 243, 199, 0.55);
                  border-bottom-color: #FF3131;
                  outline: none;
                }

                /* Coordenadas absolutas milimétricas para Certificación de Firmas (215.9mm x 355.6mm) */
                .pos-cert-firmas-t1, #titular-notaria-cf { top: 74.0mm !important; left: 99.2mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-firmas-t2, #registro-notaria-cf { top: 86.0mm !important; left: 69.6mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-firmas-t3, #ciudad-registro-cf { top: 86.0mm !important; left: 137.3mm !important; font-size: 12pt !important; font-weight: bold !important; }

                .pos-cert-tramo1, #tipo-contrato-cf { top: 124.0mm !important; left: 160.6mm !important; font-size: 8pt !important; font-weight: bold !important; }
                .pos-cert-tramo2, #objeto-acto-cf { top: 134.5mm !important; left: 31.5mm !important; font-size: 8pt !important; font-weight: bold !important; }

                .pos-cert-inciso-a-nom, #compareciente-nombre-1 { top: 146.0mm !important; left: 37.8mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-inciso-a-doc, #compareciente-cedula-1 { top: 146.0mm !important; left: 154.3mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-inciso-a-dom, #compareciente-ciudad-1 { top: 157.0mm !important; left: 63.2mm !important; font-size: 12pt !important; font-weight: bold !important; }

                .pos-cert-inciso-b-nom, #compareciente-nombre-2 { top: 169.0mm !important; left: 37.8mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-inciso-b-doc, #compareciente-cedula-2 { top: 169.0mm !important; left: 155.3mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-inciso-b-dom, #compareciente-ciudad-2 { top: 180.0mm !important; left: 63.2mm !important; font-size: 12pt !important; font-weight: bold !important; }

                .pos-cert-inciso-c-nom, #compareciente-nombre-3 { top: 192.0mm !important; left: 37.8mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-inciso-c-doc, #compareciente-cedula-3 { top: 192.0mm !important; left: 155.3mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-inciso-c-dom, #compareciente-ciudad-3 { top: 203.0mm !important; left: 63.2mm !important; font-size: 12pt !important; font-weight: bold !important; }

                .pos-cert-inciso-d-nom, #compareciente-nombre-4 { top: 215.5mm !important; left: 37.8mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-inciso-d-doc, #compareciente-cedula-4 { top: 215.5mm !important; left: 154.3mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-inciso-d-dom, #compareciente-ciudad-4 { top: 225.0mm !important; left: 63.2mm !important; font-size: 12pt !important; font-weight: bold !important; }

                .pos-cert-tomo, #libro-tomo-cf { top: 244.0mm !important; left: 80.2mm !important; font-size: 8pt !important; font-weight: bold !important; }

                .pos-cert-hora, #hora-certificacion { top: 282.0mm !important; left: 82.0mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-dia, #dia-certificacion   { top: 282.0mm !important; left: 120.0mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-mes, #mes-certificacion   { top: 282.0mm !important; left: 143.0mm !important; font-size: 12pt !important; font-weight: bold !important; }
                .pos-cert-anio, #anio-letras-cierre { top: 291.5mm !important; left: 62.0mm !important; font-size: 12pt !important; font-weight: bold !important; }

                @media print {
                  @page { size: 215.9mm 355.6mm; margin: 0mm !important; }
                  body, html { margin: 0mm !important; padding: 0mm !important; }
                  
                  /* Forzar al contenedor a mantener su marco de referencia */
                  #contenedor-hoja-1,
                  .contenedor-hoja {
                    position: relative !important;
                    width: 215.9mm !important;
                    height: 355.6mm !important;
                    overflow: hidden !important;
                    background: white !important;
                    display: block !important;
                    margin: 0mm !important;
                    padding: 0mm !important;
                  }
                  
                  /* Evitar que el CSS base convierta los inputs absolutos en estáticos */
                  .input-impresion {
                    position: absolute !important;
                    white-space: nowrap !important;
                    border: none !important;
                    background: transparent !important;
                    color: black !important;
                    box-shadow: none !important;
                    margin: 0mm !important;
                    padding: 0mm !important;
                    font-family: ${fontFamilyGlobal} !important;
                  }
                }
              `}</style>

              {/* CAPA DE GUÍA VISUAL (Solo visible en pantalla, sincronizada al milímetro con los 22 inputs) */}
              <div className={`absolute inset-0 pointer-events-none z-0 print:hidden transition-opacity duration-300 ${mostrarGuia ? 'opacity-100' : 'opacity-0'} guia-impresion`}>
                {/* Cabecera preimpresa */}
                <div className="absolute flex items-start justify-between border-b-2 border-slate-300 pb-3" style={{ top: '18mm', left: '25mm', right: '25mm' }}>
                  <div>
                    <h2 className="font-black text-sm uppercase tracking-wider text-slate-500">CORTE SUPREMA DE JUSTICIA</h2>
                    <p className="text-[11px] font-bold text-slate-400">REPÚBLICA DEL PARAGUAY</p>
                    <p className="text-[10px] font-bold mt-0.5 text-red-400">CERTIFICACIÓN DE FIRMAS (Art. 152 - Ley 879) (Hoja de Seguridad)</p>
                  </div>
                  <div className="border border-dashed border-slate-300 p-1.5 text-center w-20 h-16 flex flex-col items-center justify-center bg-slate-50/60 shrink-0">
                    <span className="text-[9px] font-mono font-bold text-slate-400">SELLO / QR</span>
                    <span className="text-[8px] text-slate-400">PREIMPRESO</span>
                  </div>
                </div>

                {/* Cabecera Notario: sincronizada con top: 74.0mm y top: 86.0mm */}
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '74.5mm', left: '25.0mm' }}>En mi carácter de Escribano Público</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '74.5mm', left: '176.0mm' }}>del</div>

                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '86.5mm', left: '25.0mm' }}>Registro Notarial Nº</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '86.5mm', left: '104.5mm' }}>con asiento en</div>

                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '98.0mm', left: '25.0mm' }}>y en uso de las atribuciones que me acuerda la legislación vigente:</div>

                <div className="absolute text-slate-400 text-[12pt] font-black tracking-[0.35em] text-center" style={{ top: '110.5mm', left: '25.0mm', width: '165.0mm' }}>CERTIFICO</div>

                {/* Punto PRIMERO: sincronizado con top: 124.0mm y top: 134.5mm */}
                <div className="absolute text-slate-400 text-[10pt] font-normal whitespace-nowrap" style={{ top: '124.0mm', left: '25.0mm' }}>
                  <span className="font-bold text-slate-500">PRIMERO:</span> Que las firmas que obran en el documento anexo inserto en
                </div>
                <div className="absolute text-slate-400 text-[9.5pt] font-normal whitespace-nowrap" style={{ top: '134.5mm', left: '148.0mm' }}>han sido puestas en mi presencia por:</div>

                {/* Inciso a: sincronizado con top: 146.0mm y top: 157.0mm */}
                <div className="absolute text-slate-400 text-[10.5pt] font-bold whitespace-nowrap" style={{ top: '146.5mm', left: '25.0mm' }}>a)</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '146.5mm', left: '133.5mm' }}>documento</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '157.5mm', left: '25.0mm' }}>con domicilio en</div>

                {/* Inciso b: sincronizado con top: 169.0mm y top: 180.0mm */}
                <div className="absolute text-slate-400 text-[10.5pt] font-bold whitespace-nowrap" style={{ top: '169.5mm', left: '25.0mm' }}>b)</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '169.5mm', left: '133.5mm' }}>documento</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '180.5mm', left: '25.0mm' }}>con domicilio en</div>

                {/* Inciso c: sincronizado con top: 192.0mm y top: 203.0mm */}
                <div className="absolute text-slate-400 text-[10.5pt] font-bold whitespace-nowrap" style={{ top: '192.5mm', left: '25.0mm' }}>c)</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '192.5mm', left: '133.5mm' }}>documento</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '203.5mm', left: '25.0mm' }}>con domicilio en</div>

                {/* Inciso d: sincronizado con top: 215.5mm y top: 225.0mm */}
                <div className="absolute text-slate-400 text-[10.5pt] font-bold whitespace-nowrap" style={{ top: '216.0mm', left: '25.0mm' }}>d)</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '216.0mm', left: '133.5mm' }}>documento</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '225.5mm', left: '25.0mm' }}>con domicilio en</div>

                {/* Punto SEGUNDO: sincronizado con top: 244.0mm, left: 80.2mm */}
                <div className="absolute text-slate-400 text-[10pt] font-normal whitespace-nowrap" style={{ top: '234.5mm', left: '25.0mm' }}>
                  <span className="font-bold text-slate-500">SEGUNDO:</span> Que las firmas de las mencionadas personas fueron registradas en el libro correspondiente
                </div>
                <div className="absolute text-slate-400 text-[10pt] font-normal whitespace-nowrap" style={{ top: '244.0mm', left: '25.0mm' }}>bajo el folio / libro Nº</div>
                <div className="absolute text-slate-400 text-[10pt] font-normal whitespace-nowrap" style={{ top: '244.0mm', left: '136.5mm' }}>, en donde se halla consignado el motivo de la certificación.</div>

                {/* Punto TERCERO */}
                <div className="absolute text-slate-400 text-[10pt] font-normal" style={{ top: '256.5mm', left: '25.0mm', right: '25.0mm' }}>
                  <span className="font-bold text-slate-500">TERCERO:</span> Que la presente actuación no autentica la veracidad de los términos del contrato, ni juzga su forma, ni su contenido.
                </div>

                {/* Punto CUARTO: sincronizado con top: 282.0mm y top: 291.5mm */}
                <div className="absolute text-slate-400 text-[10pt] font-normal" style={{ top: '270.5mm', left: '25.0mm', right: '25.0mm' }}>
                  <span className="font-bold text-slate-500">CUARTO:</span> Que esta certificación la efectúo a requerimiento de las personas nombradas en el punto Primero,
                </div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '282.5mm', left: '25.0mm' }}>siendo las</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '282.5mm', left: '100.5mm' }}>horas del día</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '282.5mm', left: '134.5mm' }}>de</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '292.0mm', left: '25.0mm' }}>del año</div>

                {/* Pie de firma y sello */}
                <div className="absolute text-center flex flex-col items-center" style={{ top: '312.0mm', left: '58.0mm', width: '100.0mm' }}>
                  <div className="w-60 border-b border-dotted border-slate-300 mb-1"></div>
                  <p className="font-bold text-[9px] uppercase tracking-wider text-slate-400">Firma y Sello del Notario</p>
                </div>
              </div>

              {/* CAPA DE DATOS (Interacción y posicionamiento milimétrico estricto) */}
              <div 
                className="capa-datos-certificacion absolute inset-0 z-10" 
                style={{ position: 'absolute', top: '0mm', left: '0mm', width: '215.9mm', height: '355.6mm', fontFamily: fontFamilyGlobal }}
              >
                {/* Cabecera: TITULAR, Registro, Ciudad Registro */}
                <input 
                  id="titular-notaria-cf"
                  type="text" 
                  value={firmasT1} 
                  onChange={(e) => setFirmasT1(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="TITULAR / ADSCRIPTO" 
                  style={{ position: 'absolute', top: '74.0mm', left: '99.2mm', width: '75mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-firmas-t1" 
                />
                <input 
                  id="registro-notaria-cf"
                  type="text" 
                  value={firmasT2} 
                  onChange={(e) => setFirmasT2(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="N° Registro" 
                  style={{ position: 'absolute', top: '86.0mm', left: '69.6mm', width: '33mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-firmas-t2" 
                />
                <input 
                  id="ciudad-registro-cf"
                  type="text" 
                  value={firmasT3} 
                  onChange={(e) => setFirmasT3(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="Ciudad / Asiento" 
                  style={{ position: 'absolute', top: '86.0mm', left: '137.3mm', width: '50mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-firmas-t3" 
                />

                {/* Acto: Tipo de Acto y Objeto del Acto */}
                <input 
                  id="tipo-contrato-cf"
                  type="text" 
                  value={tramoPrimero1} 
                  onChange={(e) => setTramoPrimero1(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="Tipo de contrato" 
                  style={{ position: 'absolute', top: '124.0mm', left: '160.6mm', width: '48mm', height: '5.5mm', fontSize: '8pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-tramo1" 
                />
                <input 
                  id="objeto-acto-cf"
                  type="text" 
                  value={tramoPrimero2} 
                  onChange={(e) => setTramoPrimero2(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="Objeto del acto / contrato" 
                  style={{ position: 'absolute', top: '134.5mm', left: '31.5mm', width: '114mm', height: '5.5mm', fontSize: '8pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-tramo2" 
                />

                {/* Compareciente 1 (INCISO A): Nombre, Cédula, Ciudad */}
                <input 
                  id="compareciente-nombre-1"
                  type="text" 
                  value={incisoANombre} 
                  onChange={(e) => setIncisoANombre(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="Nombre completo compareciente 1" 
                  style={{ position: 'absolute', top: '146.0mm', left: '37.8mm', width: '94mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-inciso-a-nom" 
                />
                <input 
                  id="compareciente-cedula-1"
                  type="text" 
                  value={incisoADoc} 
                  onChange={(e) => setIncisoADoc(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="C.I. / RUC" 
                  style={{ position: 'absolute', top: '146.0mm', left: '154.3mm', width: '36mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-inciso-a-doc" 
                />
                <input 
                  id="compareciente-ciudad-1"
                  type="text" 
                  value={incisoADom} 
                  onChange={(e) => setIncisoADom(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="Ciudad / Domicilio" 
                  style={{ position: 'absolute', top: '157.0mm', left: '63.2mm', width: '124mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-inciso-a-dom" 
                />

                {/* Compareciente 2 (INCISO B): Nombre, Cédula, Ciudad */}
                <input 
                  id="compareciente-nombre-2"
                  type="text" 
                  value={incisoBNombre} 
                  onChange={(e) => setIncisoBNombre(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder={rellenoGuiones ? "****************************************" : "Nombre completo (opcional)"} 
                  style={{ position: 'absolute', top: '169.0mm', left: '37.8mm', width: '94mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-inciso-b-nom" 
                />
                <input 
                  id="compareciente-cedula-2"
                  type="text" 
                  value={incisoBDoc} 
                  onChange={(e) => setIncisoBDoc(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder={rellenoGuiones ? "****************" : "C.I. / RUC (opcional)"} 
                  style={{ position: 'absolute', top: '169.0mm', left: '155.3mm', width: '36mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-inciso-b-doc" 
                />
                <input 
                  id="compareciente-ciudad-2"
                  type="text" 
                  value={incisoBDom} 
                  onChange={(e) => setIncisoBDom(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder={rellenoGuiones ? "****************************************" : "Ciudad / Domicilio (opcional)"} 
                  style={{ position: 'absolute', top: '180.0mm', left: '63.2mm', width: '124mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-inciso-b-dom" 
                />

                {/* Compareciente 3 (INCISO C): Nombre, Cédula, Ciudad */}
                <input 
                  id="compareciente-nombre-3"
                  type="text" 
                  value={incisoCNombre} 
                  onChange={(e) => setIncisoCNombre(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder={rellenoGuiones ? "****************************************" : "Nombre completo (opcional)"} 
                  style={{ position: 'absolute', top: '192.0mm', left: '37.8mm', width: '94mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-inciso-c-nom" 
                />
                <input 
                  id="compareciente-cedula-3"
                  type="text" 
                  value={incisoCDoc} 
                  onChange={(e) => setIncisoCDoc(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder={rellenoGuiones ? "****************" : "C.I. / RUC (opcional)"} 
                  style={{ position: 'absolute', top: '192.0mm', left: '155.3mm', width: '36mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-inciso-c-doc" 
                />
                <input 
                  id="compareciente-ciudad-3"
                  type="text" 
                  value={incisoCDom} 
                  onChange={(e) => setIncisoCDom(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder={rellenoGuiones ? "****************************************" : "Ciudad / Domicilio (opcional)"} 
                  style={{ position: 'absolute', top: '203.0mm', left: '63.2mm', width: '124mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-inciso-c-dom" 
                />

                {/* Compareciente 4 (INCISO D): Nombre, Cédula, Ciudad */}
                <input 
                  id="compareciente-nombre-4"
                  type="text" 
                  value={incisoDNombre} 
                  onChange={(e) => setIncisoDNombre(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder={rellenoGuiones ? "****************************************" : "Nombre completo (opcional)"} 
                  style={{ position: 'absolute', top: '215.5mm', left: '37.8mm', width: '94mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-inciso-d-nom" 
                />
                <input 
                  id="compareciente-cedula-4"
                  type="text" 
                  value={incisoDDoc} 
                  onChange={(e) => setIncisoDDoc(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder={rellenoGuiones ? "****************" : "C.I. / RUC (opcional)"} 
                  style={{ position: 'absolute', top: '215.5mm', left: '154.3mm', width: '36mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-inciso-d-doc" 
                />
                <input 
                  id="compareciente-ciudad-4"
                  type="text" 
                  value={incisoDDom} 
                  onChange={(e) => setIncisoDDom(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder={rellenoGuiones ? "****************************************" : "Ciudad / Domicilio (opcional)"} 
                  style={{ position: 'absolute', top: '225.0mm', left: '63.2mm', width: '124mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-inciso-d-dom" 
                />

                {/* SEGUNDO: Libro/Tomo */}
                <input 
                  id="libro-tomo-cf"
                  type="text" 
                  value={tomoLibro} 
                  onChange={(e) => setTomoLibro(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="Libro / Tomo" 
                  style={{ position: 'absolute', top: '244.0mm', left: '80.2mm', width: '55mm', height: '5.5mm', fontSize: '8pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-tomo" 
                />

                {/* Cierre/Fechas: Hora, Día, Mes, Año */}
                <input 
                  id="hora-certificacion"
                  type="text" 
                  value={horaCert} 
                  onChange={(e) => setHoraCert(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="Hora" 
                  style={{ position: 'absolute', top: '282.0mm', left: '82.0mm', width: '18mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-hora" 
                />
                <input 
                  id="dia-certificacion"
                  type="text" 
                  value={diaCert} 
                  onChange={(e) => setDiaCert(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="Día" 
                  style={{ position: 'absolute', top: '282.0mm', left: '120.0mm', width: '13mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-dia" 
                />
                <input 
                  id="mes-certificacion"
                  type="text" 
                  value={mesCert} 
                  onChange={(e) => setMesCert(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="Mes" 
                  style={{ position: 'absolute', top: '282.0mm', left: '143.0mm', width: '44mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-mes" 
                />
                <input 
                  id="anio-letras-cierre"
                  type="text" 
                  value={anioCert} 
                  onChange={(e) => setAnioCert(e.target.value)} 
                  onKeyDown={handleEnterKey} 
                  placeholder="Año en letras (ej. DOS MIL VEINTISÉIS.-)" 
                  style={{ position: 'absolute', top: '291.5mm', left: '62.0mm', width: '80mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-1 pos-cert-anio" 
                />
              </div>
            </div>
          )}

          {/* ========================================================================= */}
          {/* PLANTILLA 2: CONCUERDA (COORDENADAS MATEMÁTICAS EXACTAS DEL WORD)        */}
          {/* ========================================================================= */}
          {tipoDocumento === 'Concuerda' && (
            <div
              id="contenedor-hoja-2"
              className="contenedor-hoja relative w-[215.9mm] h-[355.6mm] overflow-hidden bg-white"
              style={{ width: '215.9mm', height: '355.6mm', position: 'relative', overflow: 'hidden', background: 'white' }}
            >
              {/* ESTILOS FORZADOS Y CLASES DE POSICIONAMIENTO PARA CONCUERDA */}
              <style>{`
                /* Contenedor padre de la Hoja 2 (Pantalla e Impresión) */
                #contenedor-hoja-2,
                .contenedor-hoja {
                  position: relative !important;
                  width: 215.9mm !important;
                  height: 355.6mm !important;
                  overflow: hidden !important;
                  background: white !important;
                  margin: 0mm !important;
                  padding: 0mm !important;
                }

                /* Reglas estrictas para todos los campos hijos de Concuerda */
                #contenedor-hoja-2 .capa-datos-concuerda input,
                #contenedor-hoja-2 .capa-datos-concuerda .campo-hoja-2 {
                  position: absolute !important;
                  white-space: nowrap !important;
                  margin: 0mm !important;
                  padding: 0mm !important;
                  background: transparent;
                  font-family: Arial, Helvetica, sans-serif !important;
                  font-weight: bold !important;
                  line-height: 1 !important;
                }

                #contenedor-hoja-2 .capa-datos-concuerda .campo-hoja-2:hover {
                  background-color: rgba(254, 243, 199, 0.35);
                  border-bottom-color: #64748b;
                }

                #contenedor-hoja-2 .capa-datos-concuerda .campo-hoja-2:focus {
                  background-color: rgba(254, 243, 199, 0.55);
                  border-bottom-color: #FF3131;
                  outline: none;
                }

                /* Coordenadas absolutas milimétricas para los campos de Concuerda (215.9mm x 355.6mm) */
                #contenedor-hoja-2 .pos-matriz, #contenedor-hoja-2 #escritura-nro-concuerda, .pos-matriz, #escritura-nro-concuerda { top: 84.2mm !important; left: 140.5mm !important; font-size: 12pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-folio, #contenedor-hoja-2 #fojas-concuerda, .pos-folio, #fojas-concuerda { top: 93.7mm !important; left: 36.8mm !important; font-size: 12pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-division, #contenedor-hoja-2 #division-concuerda, .pos-division, #division-concuerda { top: 93.7mm !important; left: 142.6mm !important; font-size: 12pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-seccion, #contenedor-hoja-2 #seccion-concuerda, .pos-seccion, #seccion-concuerda { top: 105.2mm !important; left: 47.3mm !important; font-size: 12pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-registro, #contenedor-hoja-2 #registro-concuerda, .pos-registro, #registro-concuerda { top: 104.8mm !important; left: 108.7mm !important; font-size: 12pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-asiento, #contenedor-hoja-2 #ciudad-concuerda, .pos-asiento, #ciudad-concuerda { top: 115.5mm !important; left: 56.0mm !important; font-size: 12pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-autorizante, #contenedor-hoja-2 #notario-nombre-concuerda, .pos-autorizante, #notario-nombre-concuerda { top: 126.2mm !important; left: 57.9mm !important; font-size: 12pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-caracter, #contenedor-hoja-2 #notario-caracter-concuerda, .pos-caracter, #notario-caracter-concuerda { top: 137.2mm !important; left: 60.0mm !important; font-size: 12pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-copia, #contenedor-hoja-2 #copia-concuerda, .pos-copia, #copia-concuerda { top: 147.2mm !important; left: 49.0mm !important; font-size: 12pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-destinatario, #contenedor-hoja-2 #destinatario-concuerda, .pos-destinatario, #destinatario-concuerda { top: 147.2mm !important; left: 121.4mm !important; font-size: 11.5pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-linea-adicional, #contenedor-hoja-2 #linea-adicional-concuerda, .pos-linea-adicional, #linea-adicional-concuerda { top: 158.2mm !important; left: 26.2mm !important; font-size: 8pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-dia, #contenedor-hoja-2 #dia-concuerda, .pos-dia, #dia-concuerda { top: 158.2mm !important; left: 100.3mm !important; font-size: 12pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-mes, #contenedor-hoja-2 #mes-concuerda, .pos-mes, #mes-concuerda { top: 168.7mm !important; left: 34.6mm !important; font-size: 12pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }
                #contenedor-hoja-2 .pos-anio, #contenedor-hoja-2 #anio-concuerda, .pos-anio, #anio-concuerda { top: 168.7mm !important; left: 81.2mm !important; font-size: 12pt !important; font-weight: bold !important; font-family: Arial, Helvetica, sans-serif !important; }

                @media print {
                  @page { size: 215.9mm 355.6mm; margin: 0mm !important; }
                  body, html { margin: 0mm !important; padding: 0mm !important; }
                  
                  /* Forzar al contenedor a mantener su marco de referencia */
                  #contenedor-hoja-2,
                  .contenedor-hoja {
                    position: relative !important;
                    width: 215.9mm !important;
                    height: 355.6mm !important;
                    overflow: hidden !important;
                    background: white !important;
                    display: block !important;
                    margin: 0mm !important;
                    padding: 0mm !important;
                  }
                  
                  /* Evitar que el CSS base convierta los inputs absolutos en estáticos */
                  .input-impresion {
                    position: absolute !important;
                    white-space: nowrap !important;
                    border: none !important;
                    background: transparent !important;
                    color: black !important;
                    box-shadow: none !important;
                    margin: 0mm !important;
                    padding: 0mm !important;
                    font-family: Arial, Helvetica, sans-serif !important;
                  }
                }
              `}</style>
              
              {/* CAPA DE GUÍA VISUAL (Solo visible en pantalla, sincronizada con los 14 campos de Concuerda) */}
              <div className={`absolute inset-0 pointer-events-none z-0 print:hidden transition-opacity duration-300 ${mostrarGuia ? 'opacity-100' : 'opacity-0'} guia-impresion`}>
                {/* Cabecera preimpresa Hoja de Seguridad */}
                <div className="absolute flex items-start justify-between border-b-2 border-slate-300 pb-3" style={{ top: '18mm', left: '26.2mm', right: '25mm' }}>
                  <div>
                    <h2 className="font-black text-sm uppercase tracking-wider text-slate-500">CORTE SUPREMA DE JUSTICIA</h2>
                    <p className="text-[11px] font-bold text-slate-400">REPÚBLICA DEL PARAGUAY</p>
                    <p className="text-[10px] font-bold mt-0.5 text-red-400">HOJA DE SEGURIDAD NOTARIAL - CONCUERDA</p>
                  </div>
                  <div className="border border-dashed border-slate-300 p-1.5 text-center w-20 h-16 flex flex-col items-center justify-center bg-slate-50/60 shrink-0">
                    <span className="text-[9px] font-mono font-bold text-slate-400">SELLO / QR</span>
                    <span className="text-[8px] text-slate-400">PREIMPRESO</span>
                  </div>
                </div>

                {/* Renglón 1 (top: 84.2mm) */}
                <div className="absolute text-slate-400 text-[10.5pt] font-normal tracking-widest whitespace-nowrap" style={{ top: '84.5mm', left: '26.2mm' }}>...///... C U E R D A</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '84.5mm', left: '80.0mm' }}>fielmente con su escritura matriz Nº</div>
                 
                {/* Renglón 2 (top: 95.2mm) */}
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '95.5mm', left: '26.2mm' }}>folio</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '95.5mm', left: '93.0mm' }}>del Protocolo de la División</div>
                 
                {/* Renglón 3 (top: 105.2mm / 106.0mm) */}
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '105.5mm', left: '26.2mm' }}>Sección “</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '106.2mm', left: '60.5mm' }}>” del Registro Notarial Nº</div>
                 
                {/* Renglón 4 (top: 115.5mm) */}
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '115.8mm', left: '26.2mm' }}>con asiento en</div>
                 
                {/* Renglón 5 (top: 126.2mm) */}
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '126.5mm', left: '26.2mm' }}>y autorizada por</div>
                 
                {/* Renglón 6 (top: 137.2mm) */}
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '137.5mm', left: '26.2mm' }}>en el carácter de</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '137.5mm', left: '148.0mm' }}>de dicho Registro,</div>
                 
                {/* Renglón 7 (top: 147.2mm) */}
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '147.5mm', left: '26.2mm' }}>expido esta</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '147.5mm', left: '99.0mm' }}>copia para</div>
                 
                {/* Renglón 8 (top: 158.2mm) */}
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '158.5mm', left: '89.0mm' }}>a los</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '158.5mm', left: '160.5mm' }}>días del mes</div>
                 
                {/* Renglón 9 (top: 168.7mm) */}
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '169.0mm', left: '26.2mm' }}>de</div>
                <div className="absolute text-slate-400 text-[10.5pt] font-normal whitespace-nowrap" style={{ top: '169.0mm', left: '68.0mm' }}>del año</div>

                {/* Pie de firma y sello */}
                <div className="absolute text-center flex flex-col items-center" style={{ top: '215.0mm', left: '58.0mm', width: '100.0mm' }}>
                  <div className="w-60 border-b border-dotted border-slate-300 mb-1"></div>
                  <p className="font-bold text-[9px] uppercase tracking-wider text-slate-400">Firma y Sello del Notario</p>
                </div>
              </div>

              {/* CAPA DE DATOS (Interacción y posicionamiento milimétrico estricto) */}
              <div 
                className="capa-datos-concuerda absolute inset-0 z-10" 
                style={{ position: 'absolute', top: '0mm', left: '0mm', width: '215.9mm', height: '355.6mm', fontFamily: 'Arial, Helvetica, sans-serif' }}
              >
                 {/* N° Escritura */}
                 <input
                   id="escritura-nro-concuerda"
                   type="text"
                   value={matrizNro}
                   onChange={(e) => setMatrizNro(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="N° Escritura"
                   style={{ position: 'absolute', top: '84.2mm', left: '140.5mm', width: '50mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-matriz"
                 />
                 
                 {/* Fojas, Sección (CIVIL), Serie/Letra (B) */}
                 <input
                   id="fojas-concuerda"
                   type="text"
                   value={folioConcuerda}
                   onChange={(e) => setFolioConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="Fojas"
                   style={{ position: 'absolute', top: '93.7mm', left: '36.8mm', width: '54mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-folio"
                 />
                 
                 <input
                   id="division-concuerda"
                   type="text"
                   value={divisionConcuerda}
                   onChange={(e) => setDivisionConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="Sección (CIVIL)"
                   style={{ position: 'absolute', top: '93.7mm', left: '142.6mm', width: '44.5mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-division"
                 />
                 
                 <input
                   id="seccion-concuerda"
                   type="text"
                   value={seccionConcuerda}
                   onChange={(e) => setSeccionConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="Serie (B)"
                   style={{ position: 'absolute', top: '105.2mm', left: '47.3mm', width: '12mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-seccion"
                 />
                 
                 {/* N° Registro y Ciudad */}
                 <input
                   id="registro-concuerda"
                   type="text"
                   value={registroConcuerda}
                   onChange={(e) => setRegistroConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="N° Registro"
                   style={{ position: 'absolute', top: '104.8mm', left: '108.7mm', width: '74mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-registro"
                 />
                 
                 <input
                   id="ciudad-concuerda"
                   type="text"
                   value={asientoConcuerda}
                   onChange={(e) => setAsientoConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="Ciudad / Asiento"
                   style={{ position: 'absolute', top: '115.5mm', left: '56.0mm', width: '105mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-asiento"
                 />
                 
                 {/* Nombre Escribano y Cargo */}
                 <input
                   id="notario-nombre-concuerda"
                   type="text"
                   value={autorizanteConcuerda}
                   onChange={(e) => setAutorizanteConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="Nombre del Escribano Autorizante"
                   style={{ position: 'absolute', top: '126.2mm', left: '57.9mm', width: '125mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-autorizante"
                 />
                 
                 <input
                   id="notario-caracter-concuerda"
                   type="text"
                   value={caracterConcuerda}
                   onChange={(e) => setCaracterConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="Carácter (TITULAR / ADSCRIPTO)"
                   style={{ position: 'absolute', top: '137.2mm', left: '60.0mm', width: '56mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-caracter"
                 />
                 
                 {/* Copia y A favor de */}
                 <input
                   id="copia-concuerda"
                   type="text"
                   value={copiaConcuerda}
                   onChange={(e) => setCopiaConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="Copia (PRIMERA / SEGUNDA)"
                   style={{ position: 'absolute', top: '147.2mm', left: '49.0mm', width: '38mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-copia"
                 />
                 
                 <input
                   id="destinatario-concuerda"
                   type="text"
                   value={destinatarioConcuerda}
                   onChange={(e) => setDestinatarioConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="A favor de (Titular / Destinatario)"
                   style={{ position: 'absolute', top: '147.2mm', left: '121.4mm', width: '72mm', height: '6mm', fontSize: '11.5pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-destinatario"
                 />
                 
                 {/* Línea de guiones de relleno izquierdo */}
                 <input
                   id="linea-adicional-concuerda"
                   type="text"
                   value={lineaAdicionalConcuerda}
                   onChange={(e) => setLineaAdicionalConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="Guiones de seguridad (-----------------)"
                   style={{ position: 'absolute', top: '158.2mm', left: '26.2mm', width: '61mm', height: '5.5mm', fontSize: '8pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-linea-adicional"
                 />

                 {/* Día, Mes, Año de expedición */}
                 <input
                   id="dia-concuerda"
                   type="text"
                   value={diaLetrasConcuerda}
                   onChange={(e) => setDiaLetrasConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="Día en letras"
                   style={{ position: 'absolute', top: '158.2mm', left: '100.3mm', width: '58mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-dia"
                 />
                 
                 <input
                   id="mes-concuerda"
                   type="text"
                   value={mesConcuerda}
                   onChange={(e) => setMesConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="Mes"
                   style={{ position: 'absolute', top: '168.7mm', left: '34.6mm', width: '32mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-mes"
                 />
                 
                 <input
                   id="anio-concuerda"
                   type="text"
                   value={anioLetrasConcuerda}
                   onChange={(e) => setAnioLetrasConcuerda(e.target.value)}
                   onKeyDown={handleEnterKey}
                   placeholder="Año en letras (ej. DOS MIL VEINTICINCO.-)"
                   style={{ position: 'absolute', top: '168.7mm', left: '81.2mm', width: '101.5mm', height: '6mm', fontSize: '12pt', fontWeight: 'bold', fontFamily: 'Arial, Helvetica, sans-serif', whiteSpace: 'nowrap' }}
                   className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold campo-hoja-2 pos-anio"
                 />

              </div>
            </div>
          )}

          {/* ========================================================================= */}
          {/* PLANTILLA 3: LEGALIZACIÓN (HOJA 3 - COORDENADAS ABSOLUTAS EN MILÍMETROS) */}
          {/* ========================================================================= */}
          {tipoDocumento === 'Legalización' && (
            <div
              id="contenedor-hoja-3"
              className="contenedor-hoja relative w-[215.9mm] h-[355.6mm] overflow-hidden bg-white"
              style={{ width: '215.9mm', height: '355.6mm', position: 'relative', overflow: 'hidden', background: 'white' }}
            >
              <style>{`
                #contenedor-hoja-3, .contenedor-hoja {
                  position: relative !important;
                  width: 215.9mm !important;
                  height: 355.6mm !important;
                  max-height: 355.6mm !important;
                  overflow: hidden !important;
                  background: white !important;
                  box-sizing: border-box !important;
                  margin: 0mm !important;
                  padding: 0mm !important;
                }

                .capa-datos-legalizacion {
                  position: absolute !important;
                  top: 0mm !important;
                  left: 0mm !important;
                  width: 215.9mm !important;
                  height: 355.6mm !important;
                  margin: 0mm !important;
                  padding: 0mm !important;
                }

                #contenedor-hoja-3 .capa-datos-legalizacion input,
                #contenedor-hoja-3 .capa-datos-legalizacion .campo-hoja-3,
                #contenedor-hoja-3 .capa-datos-legalizacion .input-impresion {
                  position: absolute !important;
                  white-space: nowrap !important;
                  background: transparent;
                  font-family: "Times New Roman", Times, serif !important;
                  font-size: 11pt !important;
                  line-height: 1 !important;
                  margin: 0mm !important;
                  padding: 0mm !important;
                }

                #contenedor-hoja-3 .capa-datos-legalizacion .campo-hoja-3:hover {
                  background-color: rgba(254, 243, 199, 0.35);
                  border-bottom-color: #64748b;
                }

                #contenedor-hoja-3 .capa-datos-legalizacion .campo-hoja-3:focus {
                  background-color: rgba(254, 243, 199, 0.55);
                  border-bottom-color: #FF3131;
                  outline: none;
                }

                #contenedor-hoja-3 #notaria-titular, #contenedor-hoja-3 .pos-leg-notaria, #notaria-titular, .pos-leg-notaria { position: absolute !important; top: 97.5mm !important; left: 72.0mm !important; width: 92.0mm; height: 5.5mm; font-size: 11pt !important; font-weight: bold !important; font-style: italic !important; font-family: "Times New Roman", Times, serif !important; white-space: nowrap !important; }
                #contenedor-hoja-3 #numero-registro, #contenedor-hoja-3 .pos-leg-registro, #numero-registro, .pos-leg-registro { position: absolute !important; top: 111.0mm !important; left: 35.0mm !important; width: 58.0mm; height: 5.5mm; font-size: 11pt !important; font-weight: normal !important; font-style: normal !important; font-family: "Times New Roman", Times, serif !important; white-space: nowrap !important; }
                #contenedor-hoja-3 #fecha-emision-leg, #contenedor-hoja-3 .pos-leg-fecha-doc, #fecha-emision-leg, .pos-leg-fecha-doc { position: absolute !important; top: 137.5mm !important; left: 30.0mm !important; width: 40.0mm; height: 5.5mm; font-size: 11pt !important; font-weight: normal !important; font-style: normal !important; font-family: "Times New Roman", Times, serif !important; white-space: nowrap !important; }
                #contenedor-hoja-3 #control-hoja-leg, #contenedor-hoja-3 .pos-leg-control, #control-hoja-leg, .pos-leg-control { position: absolute !important; top: 137.5mm !important; left: 152.0mm !important; width: 55.0mm; height: 5.5mm; font-size: 11pt !important; font-weight: normal !important; font-style: normal !important; font-family: "Times New Roman", Times, serif !important; white-space: nowrap !important; }
                #contenedor-hoja-3 #dia-legalizacion, #contenedor-hoja-3 .pos-leg-dia, #dia-legalizacion, .pos-leg-dia { position: absolute !important; top: 175.5mm !important; left: 98.0mm !important; width: 12.0mm; height: 5.5mm; font-size: 11pt !important; font-weight: normal !important; font-style: normal !important; font-family: "Times New Roman", Times, serif !important; white-space: nowrap !important; }
                #contenedor-hoja-3 #mes-anio-legalizacion, #contenedor-hoja-3 .pos-leg-mes, #mes-anio-legalizacion, .pos-leg-mes { position: absolute !important; top: 175.5mm !important; left: 128.0mm !important; width: 26.0mm; height: 5.5mm; font-size: 11pt !important; font-weight: normal !important; font-style: normal !important; font-family: "Times New Roman", Times, serif !important; white-space: nowrap !important; }
                #contenedor-hoja-3 #anio-legalizacion, #contenedor-hoja-3 .pos-leg-anio, #anio-legalizacion, .pos-leg-anio { position: absolute !important; top: 175.5mm !important; left: 176.0mm !important; width: 16.0mm; height: 5.5mm; font-size: 11pt !important; font-weight: normal !important; font-style: normal !important; font-family: "Times New Roman", Times, serif !important; white-space: nowrap !important; }

                @media print {
                  @page { size: 215.9mm 355.6mm; margin: 0mm !important; }
                  body, html {
                    width: 215.9mm !important;
                    height: 355.6mm !important;
                    margin: 0mm !important;
                    padding: 0mm !important;
                    overflow: hidden !important;
                  }

                  #contenedor-hoja-3, .contenedor-hoja {
                    position: relative !important;
                    width: 215.9mm !important;
                    height: 355.6mm !important;
                    max-height: 355.6mm !important;
                    overflow: hidden !important;
                    background: white !important;
                    display: block !important;
                    margin: 0mm !important;
                    padding: 0mm !important;
                  }

                  .capa-datos-legalizacion {
                    position: absolute !important;
                    top: 0mm !important;
                    left: 0mm !important;
                    width: 215.9mm !important;
                    height: 355.6mm !important;
                  }

                  #contenedor-hoja-3 .capa-datos-legalizacion input,
                  #contenedor-hoja-3 .capa-datos-legalizacion .campo-hoja-3,
                  #contenedor-hoja-3 .capa-datos-legalizacion .input-impresion {
                    position: absolute !important;
                    white-space: nowrap !important;
                    border: none !important;
                    background: transparent !important;
                    color: black !important;
                    box-shadow: none !important;
                    font-family: "Times New Roman", Times, serif !important;
                    font-size: 11pt !important;
                    line-height: 1 !important;
                    margin: 0mm !important;
                    padding: 0mm !important;
                  }
                }
              `}</style>
              {/* CABECERA GUÍA Y ESTRUCTURAL (Sincronizada al milímetro con los 7 campos de Legalización) */}
              <div className={`absolute inset-0 pointer-events-none z-0 print:hidden transition-opacity duration-300 ${mostrarGuia ? 'opacity-100' : 'opacity-0'} guia-impresion`}>
                <div className="absolute flex items-start justify-between border-b-2 border-slate-300 pb-3" style={{ top: '18mm', left: '25mm', right: '25mm' }}>
                  <div>
                    <h2 className="font-black text-sm uppercase tracking-wider text-slate-500 whitespace-nowrap">CORTE SUPREMA DE JUSTICIA</h2>
                    <p className="text-[11px] font-bold text-slate-400 whitespace-nowrap">REPÚBLICA DEL PARAGUAY</p>
                    <p className="text-[10px] font-bold mt-0.5 text-red-400 whitespace-nowrap">LEGALIZACIÓN - ACTUACIÓN NOTARIAL (Serie PJH-2022)</p>
                  </div>
                  <div className="border border-dashed border-slate-300 p-1.5 text-center w-20 h-16 flex flex-col items-center justify-center bg-slate-50/60 shrink-0">
                    <span className="text-[9px] font-mono font-bold text-slate-400 whitespace-nowrap">QR PJE</span>
                    <span className="text-[8px] text-slate-400 whitespace-nowrap">SEC-2022</span>
                  </div>
                </div>

                <div className="absolute text-slate-400 text-[10.5pt] whitespace-nowrap" style={{ top: '86.0mm', left: '25.0mm' }}>La CORTE SUPREMA DE JUSTICIA, legaliza la firma y sello del/la</div>
                <div className="absolute text-slate-400 text-[10.5pt] whitespace-nowrap" style={{ top: '97.8mm', left: '25.0mm' }}>Notario/a Público/a:</div>
                <div className="absolute text-slate-400 text-[10.5pt] whitespace-nowrap" style={{ top: '111.3mm', left: '25.0mm' }}>Nº</div>
                <div className="absolute text-slate-400 text-[10.5pt] whitespace-nowrap" style={{ top: '111.3mm', left: '96.0mm' }}>Titular del Registro Notarial</div>
                <div className="absolute text-slate-400 text-[10.5pt] whitespace-nowrap" style={{ top: '125.0mm', left: '25.0mm' }}>correspondiente a la actuación notarial de fecha y control de hoja:</div>
                <div className="absolute text-slate-400 text-[10.5pt] whitespace-nowrap" style={{ top: '137.8mm', left: '15.0mm' }}>Fecha:</div>
                <div className="absolute text-slate-400 text-[10.5pt] whitespace-nowrap" style={{ top: '137.8mm', left: '128.0mm' }}>Control Nº</div>
                <div className="absolute text-slate-400 text-[10pt]" style={{ top: '154.0mm', left: '25.0mm', right: '25.0mm' }}>La presente Legalización se realiza sobre un documento de uso notarial expedido a nombre del/la Notario/a solicitante.</div>
                <div className="absolute text-slate-400 text-[10.5pt] whitespace-nowrap" style={{ top: '175.8mm', left: '66.0mm' }}>Asunción, a los</div>
                <div className="absolute text-slate-400 text-[10.5pt] whitespace-nowrap" style={{ top: '175.8mm', left: '112.0mm' }}>días de</div>
                <div className="absolute text-slate-400 text-[10.5pt] whitespace-nowrap" style={{ top: '175.8mm', left: '160.0mm' }}>del año</div>

                {/* Pie de firma y sello */}
                <div className="absolute text-center flex flex-col items-center" style={{ top: '215.0mm', left: '58.0mm', width: '100.0mm' }}>
                  <div className="w-60 border-b border-dotted border-slate-300 mb-1"></div>
                  <p className="font-bold text-[9px] uppercase tracking-wider text-slate-400">Firma y Sello de Legalización</p>
                </div>
              </div>

              {/* CAPA DE DATOS EN COORDENADAS FÍSICAS EXACTAS (mm) */}
              <div
                className="capa-datos-legalizacion absolute inset-0 z-10"
                style={{ position: 'absolute', top: '0mm', left: '0mm', width: '215.9mm', height: '355.6mm', fontSize: '11pt', fontFamily: '"Times New Roman", Times, serif' }}
              >
                {/* Notario: Nombre y Registro */}
                <input 
                  id="notaria-titular"
                  type="text" 
                  value={nombreNotarioLeg} 
                  onChange={(e) => setNombreNotarioLeg(e.target.value)} 
                  onKeyDown={handleEnterKey}
                  placeholder="Nombre del/la Notario/a"
                  style={{ position: 'absolute', top: '97.5mm', left: '72.0mm', width: '92mm', height: '5.5mm', fontSize: '11pt', fontWeight: 'bold', fontStyle: 'italic', fontFamily: '"Times New Roman", Times, serif', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-bold italic campo-hoja-3 pos-leg-notaria" 
                />
                <input 
                  id="numero-registro"
                  type="text" 
                  value={escrituraNroLeg} 
                  onChange={(e) => setEscrituraNroLeg(e.target.value)} 
                  onKeyDown={handleEnterKey}
                  placeholder="N° Registro (ej. SEIS (6).-)"
                  style={{ position: 'absolute', top: '111.0mm', left: '35.0mm', width: '58mm', height: '5.5mm', fontSize: '11pt', fontWeight: 'normal', fontStyle: 'normal', fontFamily: '"Times New Roman", Times, serif', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-normal campo-hoja-3 pos-leg-registro" 
                />

                {/* Documento Base: Fecha doc y Control */}
                <input 
                  id="fecha-emision-leg"
                  type="text" 
                  value={fechaEscrituraLeg} 
                  onChange={(e) => setFechaEscrituraLeg(e.target.value)} 
                  onKeyDown={handleEnterKey}
                  placeholder="Fecha doc (ej. 15 de febrero del 2022.-)"
                  style={{ position: 'absolute', top: '137.5mm', left: '30.0mm', width: '40mm', height: '5.5mm', fontSize: '11pt', fontWeight: 'normal', fontStyle: 'normal', fontFamily: '"Times New Roman", Times, serif', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-normal campo-hoja-3 pos-leg-fecha-doc" 
                />
                <input 
                  id="control-hoja-leg"
                  type="text" 
                  value={hojaSeguridadNroLeg} 
                  onChange={(e) => setHojaSeguridadNroLeg(e.target.value)} 
                  onKeyDown={handleEnterKey}
                  placeholder="N° Control (ej. 000019301.-)"
                  style={{ position: 'absolute', top: '137.5mm', left: '152.0mm', width: '55mm', height: '5.5mm', fontSize: '11pt', fontWeight: 'normal', fontStyle: 'normal', fontFamily: '"Times New Roman", Times, serif', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-normal campo-hoja-3 pos-leg-control" 
                />

                {/* Fecha Legalización: Día, Mes, Año */}
                <input 
                  id="dia-legalizacion"
                  type="text" 
                  value={diaLeg} 
                  onChange={(e) => setDiaLeg(e.target.value)} 
                  onKeyDown={handleEnterKey}
                  placeholder="Día"
                  style={{ position: 'absolute', top: '175.5mm', left: '98.0mm', width: '12mm', height: '5.5mm', fontSize: '11pt', fontWeight: 'normal', fontStyle: 'normal', fontFamily: '"Times New Roman", Times, serif', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-normal campo-hoja-3 pos-leg-dia" 
                />
                <input 
                  id="mes-anio-legalizacion"
                  type="text" 
                  value={mesLeg} 
                  onChange={(e) => setMesLeg(e.target.value)} 
                  onKeyDown={handleEnterKey}
                  placeholder="Mes"
                  style={{ position: 'absolute', top: '175.5mm', left: '128.0mm', width: '26mm', height: '5.5mm', fontSize: '11pt', fontWeight: 'normal', fontStyle: 'normal', fontFamily: '"Times New Roman", Times, serif', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-normal campo-hoja-3 pos-leg-mes" 
                />
                <input 
                  id="anio-legalizacion"
                  type="text" 
                  value={anioLeg} 
                  onChange={(e) => setAnioLeg(e.target.value)} 
                  onKeyDown={handleEnterKey}
                  placeholder="Año"
                  style={{ position: 'absolute', top: '175.5mm', left: '176.0mm', width: '16mm', height: '5.5mm', fontSize: '11pt', fontWeight: 'normal', fontStyle: 'normal', fontFamily: '"Times New Roman", Times, serif', whiteSpace: 'nowrap' }}
                  className="absolute whitespace-nowrap bg-amber-50/40 hover:bg-amber-100/50 focus:bg-white border-b border-dashed border-slate-400 focus:border-amber-500 outline-none px-0.5 transition-colors placeholder:text-slate-400/70 placeholder:font-normal placeholder:italic print:bg-transparent print:border-none print:placeholder-transparent print:p-0 print:shadow-none input-impresion text-black font-normal campo-hoja-3 pos-leg-anio" 
                />
              </div>
            </div>
          )}
          {/* ========================================================================= */}
          {/* PLANTILLA 0: SELLADO NOTARIAL - PROTOCOLO (25 RENGLONES Y TEXTO VERTICAL)   */}
          {/* ========================================================================= */}
          {tipoDocumento === 'Sellado Notarial - Protocolo' && (
            <div id="contenedor-paginas-protocolo" className="flex flex-col gap-12 print:gap-0 print:py-0 print:m-0 print:p-0 print:bg-white items-center bg-slate-100 py-12">
              {protocoloPaginas
                .filter((textoPagina, i) => i === 0 || (textoPagina && textoPagina.trim() !== ''))
                .map((textoPagina, index, arr) => {
                  const isAnverso = index % 2 === 0;
                  const esUltima = index === arr.length - 1;

                  return (
                    <div 
                      key={index} 
                      className={`hoja-notarial pagina-virtual relative bg-white text-black shrink-0 print:shadow-none print:m-0 print:p-0 shadow-2xl ${isAnverso ? 'pagina-anverso' : 'pagina-reverso'}`}
                      style={{ width: '215.9mm', height: '355.6mm', pageBreakAfter: esUltima ? 'avoid' : 'always' }}
                    >
                      {/* CAPA 0: GRILLA DE 25 RENGLONES EXACTOS A 8.47mm (Invisible al imprimir) */}
                      <div 
                        className={` absolute flex flex-col pointer-events-none z-0 print:hidden ${mostrarGuia ? 'opacity-100' : 'opacity-0'}`}
                        style={{
                          position: 'absolute',
                          top: isAnverso ? '64.5mm' : '42.55mm',
                          left: isAnverso ? '41.0mm' : '25.0mm',
                          width: isAnverso ? '150.0mm' : '155.9mm',
                          height: '211.75mm',
                        }}
                      >
                        {Array.from({ length: 25 }, (_, i) => (
                          <div key={i} className="relative w-full border-b border-dashed border-slate-300" style={{ height: '8.47mm' }}>
                            <span className={`absolute bottom-0 text-[8pt] font-mono text-slate-400 ${isAnverso ? '-left-6' : '-right-6'}`}>{i + 1}</span>
                          </div>
                        ))}
                      </div>

                      {/* CAPA 1: TEXTO VERTICAL (Lomo, ÚNICAMENTE en la Primera Página, de abajo hacia arriba) */}
                      {index === 0 && (
                        <div 
                          className="texto-vertical-sello lomo-impresion pointer-events-none z-10 print:visible"
                          style={{ position: 'absolute', left: '15mm', top: '42.55mm', width: '12mm', height: '211.75mm', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                        >
                          <span
                            className="texto-vertical-contenido text-[7pt] font-bold tracking-[0.5mm] whitespace-nowrap text-slate-400 print:text-black"
                            style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', display: 'inline-block' }}
                          >
                            {protocoloTextoVertical}
                          </span>
                        </div>
                      )}

                      {/* CAPA 2: EDITOR EN PANTALLA */}
                      <textarea
                        ref={(el) => { textareasRefs.current[index] = el; }}
                        value={textoPagina}
                        onChange={(e) => handleTextareaChange(index, e)}
                        onKeyDown={(e) => handleKeyDown(index, e)}
                        placeholder="Ingrese aquí su texto, o comience a escribir aquí..."
                        className="absolute z-20 bg-transparent text-black outline-none border-none resize-none print:hidden selection:bg-red-100 overflow-hidden"
                        style={{
                          position: 'absolute',
                          top: isAnverso ? '64.5mm' : '42.55mm',
                          left: isAnverso ? '41.0mm' : '25.0mm',
                          width: isAnverso ? '150.0mm' : '155.9mm',
                          height: '211.75mm',
                          lineHeight: `${interlineadoGlobal}mm`,
                          fontSize: fontSizeGlobal,
                          fontFamily: fontFamilyGlobal,
                          fontWeight: textBold ? 'bold' : 'normal',
                          fontStyle: textItalic ? 'italic' : 'normal',
                          textDecoration: textUnderline ? 'underline' : 'none',
                          textAlign,
                          margin: '0mm',
                          padding: '0mm',
                        }}
                      />

                      {/* CAPA 3: CUERPO DE TEXTO OFICIAL CALIBRADO PARA IMPRESIÓN (25 RENGLONES A 8.47mm) */}
                      <div 
                        id={index === 0 ? 'notarial-cuerpo-texto' : `notarial-cuerpo-texto-${index}`}
                        className="notarial-cuerpo-texto hidden print:block text-black whitespace-pre-wrap"
                        style={{
                          position: 'absolute',
                          top: isAnverso ? '64.5mm' : '42.55mm',
                          left: isAnverso ? '41.0mm' : '25.0mm',
                          width: isAnverso ? '150.0mm' : '155.9mm',
                          height: '211.75mm',
                          lineHeight: `${interlineadoGlobal}mm`,
                          fontSize: fontSizeGlobal,
                          fontFamily: fontFamilyGlobal,
                          fontWeight: textBold ? 'bold' : 'normal',
                          fontStyle: textItalic ? 'italic' : 'normal',
                          textDecoration: textUnderline ? 'underline' : 'none',
                          textAlign,
                          margin: '0mm',
                          padding: '0mm',
                        }}
                      >
                        {textoPagina}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}


        </div>
      </div>
    </div>
  );
};
