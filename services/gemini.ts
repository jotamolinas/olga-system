import { auth } from './auth';

const CHAT_TIMEOUT_MS = 90000;

export interface SendMessageOptions {
  systemInstructionExtra?: string;
  systemInput?: string;
  interactionId?: string | null;
  previousInteractionId?: string | null;
  useInteractions?: boolean;
  onChunk?: (textPartial: string) => void;
  onInteractionId?: (interactionId: string) => void;
  timeoutMs?: number;
}

const getAuthHeaders = async (): Promise<Record<string, string>> => {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  try {
    if (!auth?.currentUser && typeof auth?.authStateReady === 'function') {
      await auth.authStateReady();
    }
    const user = auth?.currentUser;
    if (user) {
      const token = await user.getIdToken();
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
    }
  } catch {
    // Continuar sin token si no está disponible aún
  }
  return headers;
};

const HIGH_VOLUME_ORACLE_MESSAGE =
  'El Oráculo está atendiendo un alto volumen de consultas en este momento. No se trata de un error del sistema ni de tu cuenta; por favor, aguarda unos segundos y vuelve a enviar tu solicitud.';

const sanitizeUserErrorMessage = (rawMessage: unknown, status?: number): string => {
  const msg = typeof rawMessage === 'string' ? rawMessage : '';
  if (
    status === 429 ||
    status === 503 ||
    /429|503|RESOURCE_EXHAUSTED|UNAVAILABLE|quota|Free Tier|cuota gratuita|facturaci[óo]n|Settings > Secrets|Gemini API/i.test(msg)
  ) {
    return HIGH_VOLUME_ORACLE_MESSAGE;
  }
  return msg || 'El Oráculo experimentó una interrupción temporal. Por favor, intenta nuevamente en unos segundos.';
};

const parseJsonError = async (response: Response, fallbackMessage: string): Promise<string> => {
  try {
    const rawText = await response.text();
    const trimmed = rawText.trim();
    if (trimmed && !trimmed.startsWith('<') && !/<!doctype|<html/i.test(trimmed)) {
      const body = JSON.parse(trimmed);
      if (body && typeof body.error === 'string' && body.error.trim()) {
        return sanitizeUserErrorMessage(body.error, response.status);
      }
    }
  } catch {
    // Ignorar fallo al leer JSON de error
  }
  return sanitizeUserErrorMessage(fallbackMessage, response.status);
};

const OVERSIZED_OR_HTML_MSG =
  'El archivo o la solicitud superó el límite de transferencia del servidor o recibió una respuesta HTML inesperada. Si adjuntaste un PDF o imagen pesada, comprimilo a menos de 2.5 MB e intentá nuevamente.';

const fetchSafeJson = async <T = any>(
  url: string,
  init: RequestInit,
  options?: {
    fallbackErrorMsg?: string;
    htmlErrorMsg?: string;
    maxRetries?: number;
  }
): Promise<T> => {
  const maxRetries = options?.maxRetries ?? 1;
  const fallbackErrorMsg =
    options?.fallbackErrorMsg ||
    'No se pudo completar la solicitud con El Oráculo en este momento. Intentá nuevamente.';
  const htmlErrorMsg = options?.htmlErrorMsg || OVERSIZED_OR_HTML_MSG;

  const baseHeaders: Record<string, string> = {
    ...((init.headers as Record<string, string>) || {}),
    Accept: 'application/json',
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const response = await fetch(url, {
      ...init,
      headers: baseHeaders,
      cache: 'no-store',
    });

    if (response.status === 413) {
      throw new Error(
        'El archivo adjunto supera el tamaño máximo permitido por el servidor (máx. 2.5 MB).'
      );
    }

    const rawText = await response.text();
    const trimmed = rawText.trim();
    const looksLikeHtml = trimmed.startsWith('<') || /<!doctype|<html/i.test(trimmed);

    if (looksLikeHtml) {
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, 900 * (attempt + 1)));
        continue;
      }
      throw new Error(htmlErrorMsg);
    }

    let parsed: any = null;
    let isValidJson = false;
    if (trimmed) {
      try {
        parsed = JSON.parse(trimmed);
        isValidJson = true;
      } catch {
        isValidJson = false;
      }
    }

    if (!response.ok) {
      if (
        attempt < maxRetries &&
        (response.status === 503 ||
          response.status === 429 ||
          response.status === 502 ||
          response.status === 504)
      ) {
        await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
        continue;
      }
      const rawErr =
        isValidJson && parsed && typeof parsed.error === 'string' && parsed.error.trim()
          ? parsed.error.trim()
          : fallbackErrorMsg;
      throw new Error(sanitizeUserErrorMessage(rawErr, response.status));
    }

    if (isValidJson && parsed !== null && parsed !== undefined) {
      return parsed as T;
    }

    if (attempt < maxRetries) {
      await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
      continue;
    }
    throw new Error(fallbackErrorMsg);
  }

  throw new Error(fallbackErrorMsg);
};

export const sendMessageToOlga = async (
  message: string,
  history: { role: 'user' | 'model'; parts: { text?: string; inlineData?: any }[] }[],
  lang: string = 'es',
  attachments?: { data: string; mimeType: string }[],
  options?: SendMessageOptions
) => {
  const timeoutMs = options?.timeoutMs ?? CHAT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  let timerCleared = false;

  const clearSafetyTimer = () => {
    if (!timerCleared) {
      timerCleared = true;
      clearTimeout(timeoutId);
    }
  };

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('TIMEOUT_90S'));
  }, timeoutMs);

  try {
    const headers = await getAuthHeaders();
    const resolvedInteractionId =
      options?.interactionId ?? options?.previousInteractionId ?? null;
    const response = await fetch('/api/gemini/chat-stream', {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        message,
        history,
        lang,
        attachments,
        systemInstructionExtra: options?.systemInstructionExtra,
        ...(options?.systemInput ? { systemInput: options.systemInput } : {}),
        ...(resolvedInteractionId
          ? {
              previousInteractionId: resolvedInteractionId,
              interactionId: resolvedInteractionId,
            }
          : {}),
        ...(options?.useInteractions ? { useInteractions: true } : {}),
        timeoutMs,
      }),
    });

    if (!response.ok) {
      clearSafetyTimer();
      const errMsg = await parseJsonError(
        response,
        'El Oráculo experimentó una interrupción temporal. Por favor, intenta nuevamente en unos segundos.'
      );
      throw new Error(errMsg);
    }

    if (!response.body) {
      clearSafetyTimer();
      throw new Error('La respuesta del servidor no incluyó un flujo de lectura.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let accumulatedText = '';
    let capturedInteractionId: string | null = null;

    const processLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr) return;

      let eventData: {
        text?: string;
        interactionId?: string;
        error?: string;
        status?: number;
        done?: boolean;
      };
      try {
        eventData = JSON.parse(jsonStr);
      } catch {
        return;
      }

      if (eventData.error) {
        throw new Error(sanitizeUserErrorMessage(eventData.error, eventData.status));
      }

      if (typeof eventData.interactionId === 'string' && eventData.interactionId.trim()) {
        capturedInteractionId = eventData.interactionId.trim();
        if (options?.onInteractionId) {
          options.onInteractionId(capturedInteractionId);
        }
      }

      if (typeof eventData.text === 'string' && eventData.text.length > 0) {
        clearSafetyTimer();
        accumulatedText += eventData.text;
        if (options?.onChunk) {
          options.onChunk(accumulatedText);
        }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        processLine(line);
      }
    }

    const tail = buffer + decoder.decode();
    if (tail.trim()) {
      for (const line of tail.split('\n')) {
        processLine(line);
      }
    }

    clearSafetyTimer();
    return {
      text: accumulatedText,
      functionCalls: null,
      interactionId: capturedInteractionId,
    };
  } catch (error: any) {
    console.warn('[sendMessageToOlga] Aviso:', error?.message || error);
    if (timedOut || error?.message === 'TIMEOUT_90S' || error?.name === 'AbortError') {
      throw new Error(
        'La consulta superó el tiempo máximo de espera (90s). Por favor, intenta nuevamente.'
      );
    }
    throw new Error(sanitizeUserErrorMessage(error?.message));
  } finally {
    clearSafetyTimer();
  }
};

export const generateExecutiveSummary = async (
  history: any[],
  lang: string,
  currentUrl: string
) => {
  try {
    const headers = await getAuthHeaders();
    const response = await fetch('/api/gemini/executive-summary', {
      method: 'POST',
      headers,
      body: JSON.stringify({ history, lang, currentUrl }),
    });
    if (!response.ok) {
      const errMsg = await parseJsonError(response, 'No se pudo generar el resumen ejecutivo.');
      console.warn('[generateExecutiveSummary] Aviso:', errMsg);
      return null;
    }
    const payload = await response.json();
    return payload?.functionCalls ?? null;
  } catch (error: any) {
    console.warn('[generateExecutiveSummary] Aviso:', error?.message || error);
    return null;
  }
};

export const analyzePagareImage = async (fileBase64: string, mimeType: string) => {
  const headers = await getAuthHeaders();
  const payload = await fetchSafeJson<{ data?: any }>(
    '/api/gemini/analyze-pagare',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ fileBase64, mimeType }),
    },
    {
      fallbackErrorMsg: 'No se pudo analizar el documento en este momento.',
      maxRetries: 1,
    }
  );
  return payload?.data ?? null;
};

export const limpiarLatexJuridico = (texto: string): string => {
  if (!texto) return '';
  let out = texto;

  // 1. Limpiar variantes de $N^{\circ}$ / $N^\circ$ / $N^{o}$ / $\text{N}^{\circ}$ -> N.º
  out = out.replace(
    /\$\s*(?:\\(?:text|mathrm|mathbf|textbf)\s*\{\s*)?[nN](?:\s*\.|\s*\\[,;!])?\s*(?:\}\s*)?\^\s*\{?\s*(?:\\circ|\\text\s*\{\s*[oº°]\s*\}|\\underline\s*\{\s*[oº°]\s*\}|[oOº°])\s*\}?\.?\s*\$/g,
    'N.º'
  );
  out = out.replace(/\$\s*[nN]\s*\.?\s*[º°]\s*\$/g, 'N.º');

  // 2. Ordinales en LaTeX tipo $1^{\circ}$, $2^{\text{a}}$
  out = out.replace(
    /\$\s*(\d+)\s*(?:\.?\s*)\^\s*\{?\s*(?:\\circ|\\text\s*\{\s*[oº°]\s*\}|\\underline\s*\{\s*[oº°]\s*\}|[oº°])\s*\}?\s*\$/g,
    '$1.º'
  );
  out = out.replace(
    /\$\s*(\d+)\s*(?:\.?\s*)\^\s*\{?\s*(?:\\text\s*\{\s*[aª]\s*\}|\\underline\s*\{\s*[aª]\s*\}|[aª])\s*\}?\s*\$/g,
    '$1.ª'
  );

  // 3. Fragmentos LaTeX inline $...$ con sintaxis LaTeX (\, ^, {, }) sin afectar montos en dólares (US$ 1.000)
  out = out.replace(/\$(?!\s*\d[\d.,]*(?:\s|$))([^$\n]{1,80})\$/g, (full, inner: string) => {
    if (!/[\\^{}]/.test(inner)) {
      return full;
    }
    return inner
      .replace(/\\(?:textbf|mathbf|mathrm|text|textit|emph|underline)\s*\{([^{}]*)\}/g, '$1')
      .replace(/\\[,;! ]/g, ' ')
      .replace(/\^\s*\{?\s*\\circ\s*\}?/g, 'º')
      .replace(/\\circ/g, '°')
      .replace(/\\&/g, '&')
      .replace(/\\%/g, '%')
      .replace(/[{}]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  });

  // 4. Restos de LaTeX sin delimitadores $
  out = out
    .replace(/\b[nN]\s*\.?\s*\^\s*\{?\s*(?:\\circ|[oº°])\s*\}?/g, 'N.º')
    .replace(/\^\s*\{\s*(?:\\circ|°|º)\s*\}/g, 'º')
    .replace(/\^\\circ\b/g, 'º')
    .replace(/\\(?:textbf|mathbf|mathrm|text|textit|emph|underline)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\circ/g, '°')
    .replace(/\\&/g, '&')
    .replace(/\\%/g, '%');

  return out;
};

const fetchWith503Retry = async (
  url: string,
  init: RequestInit,
  maxRetries = 1
): Promise<globalThis.Response> => {
  let lastResponse: globalThis.Response | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const response = await fetch(url, init);
    lastResponse = response;
    if (response.status !== 503 && response.status !== 429) {
      return response;
    }
    if (attempt < maxRetries) {
      await new Promise((resolve) => setTimeout(resolve, 1400 * (attempt + 1)));
    }
  }
  return lastResponse as globalThis.Response;
};

export const redactarEscritoConIA = async (
  prompt: string,
  contextoActual?: string,
  attachments?: { data: string; mimeType: string; name?: string }[],
  options?: { esAbogado?: boolean }
): Promise<string> => {
  const esAbogado = Boolean(options?.esAbogado);
  const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
  const headers = await getAuthHeaders();
  const payload = await fetchSafeJson<{ text?: unknown }>(
    '/api/gemini/redactar-escrito',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ prompt, contextoActual, attachments, esAbogado }),
    },
    {
      fallbackErrorMsg:
        'No se pudo generar la redacción en este momento. Por favor, intenta nuevamente.',
      htmlErrorMsg: hasAttachments
        ? OVERSIZED_OR_HTML_MSG
        : 'El servidor devolvió una respuesta HTML inesperada en lugar de datos de IA. Intentá nuevamente en unos segundos.',
      maxRetries: 1,
    }
  );

  if (typeof payload?.text === 'string' && payload.text) {
    return esAbogado ? limpiarLatexJuridico(payload.text) : payload.text;
  }

  throw new Error('No se pudo generar la redacción en este momento. Por favor, intenta nuevamente.');
};

export const draftNotificationWithAI = async (
  draft: string,
  options?: { type?: string; targetSegment?: string }
): Promise<{ title: string; message: string }> => {
  const cleanDraft = draft.trim();
  if (!cleanDraft) {
    throw new Error('Escribe una idea o borrador corto antes de redactar con IA.');
  }

  const headers = await getAuthHeaders();
  const payload = await fetchSafeJson<{ title?: unknown; message?: unknown }>(
    '/api/gemini/draft-notification',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        draft: cleanDraft,
        type: options?.type,
        targetSegment: options?.targetSegment,
      }),
    },
    {
      fallbackErrorMsg:
        'No se pudo redactar el aviso con IA en este momento. Puedes escribirlo manualmente.',
      maxRetries: 1,
    }
  );

  if (
    payload &&
    typeof payload.title === 'string' &&
    payload.title.trim() &&
    typeof payload.message === 'string' &&
    payload.message.trim()
  ) {
    return {
      title: payload.title.trim(),
      message: payload.message.trim(),
    };
  }

  throw new Error('La IA no devolvió un título y mensaje válidos. Intenta nuevamente.');
};

export interface ExpedientePdfAnalysisPayload {
  caratula: string;
  nroExpediente?: string;
  anio?: string;
  juzgado: string;
  fuero?: string;
  tipoJuicio: string;
  rolParteSugerido: string;
  clienteNombre?: string;
  tipoActuacion?: string;
  fechaNotificacion?: string;
  puntosFuertes?: string[];
  falenciasContraparte?: string[];
  notasEstrategicas?: string;
  resumenHechos: string;
  fundamentoCPC?: string;
  plazoPrincipal: {
    titulo: string;
    diasPlazo: number;
    fechaVencimiento: string;
    tipo: 'plazo_legal' | 'impulso';
  } | null;
  impulsosSugeridos: Array<{
    titulo: string;
    diasPlazo: number;
    fechaVencimiento: string;
    tipo: 'plazo_legal' | 'impulso';
  }>;
}

const RADIOGRAFIA_TIMEOUT_MS = 45000;
const EXPEDIENTE_MODAL_TIMEOUT_MS = 35000;

const MAX_ANALISIS_DIRECTO_MSG =
  'El archivo supera el límite de análisis directo (máx. 2.5 MB). Comprimí el PDF o subí las fojas clave';

const stripBase64FromText = (value: unknown, maxLen: number): string => {
  if (typeof value !== 'string') return '';
  return value
    .replace(/data:[a-z0-9/+.-]+;base64,[A-Za-z0-9+/=\s]+/gi, '[archivo omitido]')
    .trim()
    .slice(0, maxLen);
};

interface PostGeminiExpedienteOptions {
  htmlErrorMsg?: string;
  allowPlainTextFallback?: boolean;
  retryOnTransientHtml?: boolean;
  unwrapDataObject?: boolean;
}

const postGeminiExpedienteJson = async <T = any>(
  endpoint: string,
  bodyPayload: Record<string, unknown>,
  timeoutMs: number,
  defaultErrorMsg: string,
  options?: PostGeminiExpedienteOptions
): Promise<T> => {
  const htmlErrMessage = options?.htmlErrorMsg || MAX_ANALISIS_DIRECTO_MSG;
  const allowPlainTextFallback = Boolean(options?.allowPlainTextFallback);
  const unwrapDataObject = options?.unwrapDataObject !== false;
  const maxAttempts = options?.retryOnTransientHtml ? 2 : 1;

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort(
      new Error(`Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s) al analizar con Gemini.`)
    );
  }, timeoutMs);

  try {
    const baseHeaders = await getAuthHeaders();
    const headers: Record<string, string> = {
      ...baseHeaders,
      Accept: 'application/json',
    };
    const serializedBody = JSON.stringify(bodyPayload);

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        cache: 'no-store',
        signal: controller.signal,
        body: serializedBody,
      });

      const rawText = await response.text();
      const trimmedRaw = rawText.trim();
      const looksLikeHtml = trimmedRaw.startsWith('<') || /<!doctype|<html/i.test(trimmedRaw);

      if (response.status === 413) {
        throw new Error(MAX_ANALISIS_DIRECTO_MSG);
      }

      if (looksLikeHtml) {
        if (attempt < maxAttempts && !timedOut) {
          await new Promise((resolve) => setTimeout(resolve, 650));
          continue;
        }
        throw new Error(htmlErrMessage);
      }

      let parsed: any = null;
      let parsedIsValidJson = false;
      if (trimmedRaw) {
        try {
          parsed = JSON.parse(trimmedRaw);
          parsedIsValidJson = true;
        } catch {
          parsedIsValidJson = false;
        }
      }

      if (!response.ok) {
        if (
          attempt < maxAttempts &&
          (response.status === 502 || response.status === 503 || response.status === 504) &&
          !timedOut
        ) {
          await new Promise((resolve) => setTimeout(resolve, 750));
          continue;
        }
        const exactError =
          parsedIsValidJson && parsed && typeof parsed.error === 'string' && parsed.error.trim()
            ? parsed.error.trim()
            : allowPlainTextFallback && !parsedIsValidJson && trimmedRaw && trimmedRaw.length < 400
              ? trimmedRaw
              : `Error HTTP ${response.status}: ${defaultErrorMsg}`;
        throw new Error(exactError);
      }

      if (parsedIsValidJson) {
        if (unwrapDataObject && parsed?.data && typeof parsed.data === 'object') {
          return parsed.data as T;
        }
        if (parsed !== null && parsed !== undefined) {
          return parsed as T;
        }
      } else if (allowPlainTextFallback && trimmedRaw) {
        return { text: trimmedRaw } as T;
      } else if (trimmedRaw && !parsedIsValidJson) {
        throw new Error(htmlErrMessage);
      }

      throw new Error('Gemini devolvió una respuesta vacía o inválida.');
    }

    throw new Error(defaultErrorMsg);
  } catch (err: any) {
    if (timedOut || err?.name === 'AbortError') {
      throw new Error(
        `Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s). El análisis con Gemini no respondió a tiempo.`
      );
    }
    if (/unexpected token\s*['"`]?<|not valid json|<!doctype/i.test(String(err?.message || ''))) {
      throw new Error(htmlErrMessage);
    }
    throw new Error(err?.message || defaultErrorMsg);
  } finally {
    clearTimeout(timeoutId);
  }
};

export const analyzeExpedientePdf = async (
  fileBase64: string,
  mimeType: string,
  options?: { fileName?: string; rolParteHint?: string; esAbogado?: boolean; timeoutMs?: number }
): Promise<ExpedientePdfAnalysisPayload> => {
  const esAbogado = Boolean(options?.esAbogado);
  if (esAbogado) {
    return postGeminiExpedienteJson<ExpedientePdfAnalysisPayload>(
      '/api/gemini/analyze-expediente-pdf',
      {
        fileBase64,
        mimeType,
        fileName: options?.fileName,
        rolParteHint: options?.rolParteHint,
        esAbogado: true,
      },
      options?.timeoutMs ?? EXPEDIENTE_MODAL_TIMEOUT_MS,
      'No se pudo analizar el documento en este momento. Intenta nuevamente.'
    );
  }

  const headers = await getAuthHeaders();
  const payload = await fetchSafeJson<{ data?: unknown }>(
    '/api/gemini/analyze-expediente-pdf',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fileBase64,
        mimeType,
        fileName: options?.fileName,
        rolParteHint: options?.rolParteHint,
        esAbogado: false,
      }),
    },
    {
      fallbackErrorMsg: 'No se pudo analizar el documento en este momento. Intenta nuevamente.',
      htmlErrorMsg: MAX_ANALISIS_DIRECTO_MSG,
      maxRetries: 1,
    }
  );
  if (payload?.data && typeof payload.data === 'object') {
    return payload.data as ExpedientePdfAnalysisPayload;
  }

  throw new Error('La IA no devolvió datos procesales válidos para este documento.');
};

export interface RadiografiaActuacionResponse {
  tipoActuacion: 'Demanda' | 'Contestación' | 'Providencia' | 'Sentencia' | 'Carpeta Fiscal' | 'Otro';
  fechaNotificacion: string;
  notaResumen: string;
  resumenEjecutivo: string;
  puntosFuertes: string[];
  puntosFortaleza: string[];
  falenciasContraparte: string[];
  plazoSugerido: {
    aplicaPlazo: boolean;
    dias: number;
    descripcion: string;
    titulo: string;
    diasPlazo: number;
    tipoComputo: 'habiles' | 'corridos';
    fechaVencimiento: string;
    fundamentoLegal: string;
  } | null;
  generadaAt: string;
}

export const generarRadiografiaActuacionIA = async (params: {
  fileBase64?: string;
  fileUrl?: string;
  extractedText?: string;
  mimeType: string;
  fileName?: string;
  fuero: string;
  tipoActuacion?: string;
  fechaNotificacion?: string;
  rolParte?: string;
  caratula?: string;
  nota?: string;
  timeoutMs?: number;
}): Promise<RadiografiaActuacionResponse> => {
  return postGeminiExpedienteJson<RadiografiaActuacionResponse>(
    '/api/gemini/radiografia-actuacion',
    params as unknown as Record<string, unknown>,
    params.timeoutMs ?? RADIOGRAFIA_TIMEOUT_MS,
    'Error inesperado al analizar la actuación con Gemini.'
  );
};

export interface ExpedienteChatContextActuacion {
  tipoActuacion: string;
  fechaNotificacion: string;
  archivoNombre: string;
  notaResumen?: string;
  resumenEjecutivo?: string;
  puntosFuertes?: string[];
  falenciasContraparte?: string[];
  plazoSugerido?: {
    aplicaPlazo: boolean;
    dias?: number;
    descripcion?: string;
    fechaVencimiento?: string;
    fundamentoLegal?: string;
  } | null;
}

export const consultarChatExpedienteIA = async (params: {
  expediente: {
    id: string;
    caratula: string;
    nroExpediente?: string;
    anio?: string;
    fuero: string;
    juzgado?: string;
    tipoJuicio?: string;
    rolParte?: string;
    estado?: string;
  };
  actuaciones: ExpedienteChatContextActuacion[];
  historialChat: Array<{ role: 'user' | 'assistant'; content: string }>;
  pregunta: string;
  timeoutMs?: number;
  modoEdicion?: 'editar_escrito';
  tituloActual?: string;
  textoActual?: string;
  instruccion?: string;
}): Promise<string> => {
  const timeoutMs = params.timeoutMs ?? 45000;

  // Sanitización estricta solo-texto: únicamente carátula/metadatos, radiografías y últimos 10 mensajes (nunca base64)
  const cleanExpediente = {
    id: stripBase64FromText(params.expediente?.id, 120),
    caratula: stripBase64FromText(params.expediente?.caratula, 260),
    nroExpediente: stripBase64FromText(params.expediente?.nroExpediente, 60),
    anio: stripBase64FromText(params.expediente?.anio, 12),
    fuero: stripBase64FromText(params.expediente?.fuero, 40) || 'Civil',
    juzgado: stripBase64FromText(params.expediente?.juzgado, 160),
    tipoJuicio: stripBase64FromText(params.expediente?.tipoJuicio, 60),
    rolParte: stripBase64FromText(params.expediente?.rolParte, 60),
    estado: stripBase64FromText(params.expediente?.estado, 60),
  };

  const cleanActuaciones: ExpedienteChatContextActuacion[] = Array.isArray(params.actuaciones)
    ? params.actuaciones.slice(0, 40).map((act) => ({
        tipoActuacion: stripBase64FromText(act?.tipoActuacion, 50) || 'Otro',
        fechaNotificacion: stripBase64FromText(act?.fechaNotificacion, 20),
        archivoNombre: stripBase64FromText(act?.archivoNombre, 180),
        notaResumen: stripBase64FromText(act?.notaResumen, 500),
        resumenEjecutivo: stripBase64FromText(act?.resumenEjecutivo, 2500),
        puntosFuertes: Array.isArray(act?.puntosFuertes)
          ? act.puntosFuertes.map((p) => stripBase64FromText(p, 400)).filter(Boolean).slice(0, 6)
          : [],
        falenciasContraparte: Array.isArray(act?.falenciasContraparte)
          ? act.falenciasContraparte.map((f) => stripBase64FromText(f, 400)).filter(Boolean).slice(0, 6)
          : [],
        plazoSugerido: act?.plazoSugerido
          ? {
              aplicaPlazo: Boolean(act.plazoSugerido.aplicaPlazo),
              dias: Number(act.plazoSugerido.dias) || 0,
              descripcion: stripBase64FromText(act.plazoSugerido.descripcion, 300),
              fechaVencimiento: stripBase64FromText(act.plazoSugerido.fechaVencimiento, 20),
              fundamentoLegal: stripBase64FromText(act.plazoSugerido.fundamentoLegal, 200),
            }
          : null,
      }))
    : [];

  const cleanHistorial = Array.isArray(params.historialChat)
    ? params.historialChat
        .slice(-10)
        .map((m) => ({
          role: m?.role === 'assistant' ? ('assistant' as const) : ('user' as const),
          content: stripBase64FromText(m?.content, 4000),
        }))
        .filter((m) => m.content.length > 0)
    : [];

  const payload = await postGeminiExpedienteJson<
    string | { text?: unknown; data?: { text?: unknown } }
  >(
    '/api/gemini/expediente-chat',
    {
      expediente: cleanExpediente,
      actuaciones: cleanActuaciones,
      historialChat: cleanHistorial,
      pregunta: stripBase64FromText(params.pregunta, 2500),
      ...(params.modoEdicion ? { modoEdicion: params.modoEdicion } : {}),
      ...(params.tituloActual ? { tituloActual: stripBase64FromText(params.tituloActual, 200) } : {}),
      ...(params.textoActual ? { textoActual: stripBase64FromText(params.textoActual, 30000) } : {}),
      ...(params.instruccion ? { instruccion: stripBase64FromText(params.instruccion, 2000) } : {}),
    },
    timeoutMs,
    'Error inesperado al consultar el Chat IA del expediente.',
    {
      htmlErrorMsg:
        'El servidor devolvió HTML en lugar de una respuesta del asistente jurídico. Intentá nuevamente.',
      allowPlainTextFallback: true,
      retryOnTransientHtml: true,
      unwrapDataObject: false,
    }
  );

  const rawReply =
    typeof payload === 'string'
      ? payload.trim()
      : typeof payload?.text === 'string' && payload.text.trim()
        ? payload.text.trim()
        : typeof payload?.data?.text === 'string' && payload.data.text.trim()
          ? payload.data.text.trim()
          : '';

  if (rawReply) {
    return limpiarLatexJuridico(rawReply);
  }

  throw new Error('La IA no generó respuesta para esta consulta.');
};

export const asistirEdicionEscritoExpedienteIA = async (params: {
  expediente: {
    id: string;
    caratula: string;
    nroExpediente?: string;
    anio?: string;
    fuero: string;
    juzgado?: string;
    tipoJuicio?: string;
    rolParte?: string;
    estado?: string;
  };
  actuaciones: ExpedienteChatContextActuacion[];
  tituloActual: string;
  textoActual: string;
  instruccion: string;
  timeoutMs?: number;
}): Promise<string> => {
  const cleanCurrentText = stripBase64FromText(params.textoActual, 30000);
  const cleanInstruction = stripBase64FromText(params.instruccion, 2000);
  const cleanTitle = stripBase64FromText(params.tituloActual, 200) || 'Escrito Judicial';

  const draftChunks: string[] = [];
  for (let i = 0; i < cleanCurrentText.length && draftChunks.length < 8; i += 3900) {
    draftChunks.push(cleanCurrentText.slice(i, i + 3900));
  }

  const historialFallback: Array<{ role: 'user' | 'assistant'; content: string }> = [
    {
      role: 'user',
      content: `Te comparto el borrador actual titulado "${cleanTitle}" para editarlo exclusivamente según derecho procesal paraguayo.`,
    },
    ...draftChunks.map((chunk) => ({
      role: 'assistant' as const,
      content: chunk,
    })),
  ];

  const preguntaEdicion = [
    `[MODO EDITOR DE ESCRITO JUDICIAL · TÍTULO: "${cleanTitle}"]`,
    `Aplicá al borrador compartido inmediatamente arriba la siguiente instrucción del abogado: "${cleanInstruction}".`,
    `Reglas obligatorias:`,
    `1. Si la instrucción es ajena al ámbito jurídico o a este expediente, respondé únicamente en una oración breve: "Solo estoy habilitado para asistir en materia jurídica y procesal de este expediente."`,
    `2. Caso contrario, devolvé EXCLUSIVAMENTE el texto completo y corregido del escrito en español formal de Paraguay, sin saludos, sin explicaciones, sin notas al pie y sin marcas Markdown (** o #).`,
  ].join('\n');

  return consultarChatExpedienteIA({
    expediente: params.expediente,
    actuaciones: params.actuaciones,
    historialChat: historialFallback,
    pregunta: preguntaEdicion,
    timeoutMs: params.timeoutMs ?? 45000,
    modoEdicion: 'editar_escrito',
    tituloActual: cleanTitle,
    textoActual: cleanCurrentText,
    instruccion: cleanInstruction,
  });
};

export interface MemoriaDocumentoEscritoPayload {
  titulo?: string;
  fecha?: string;
  parteOrigen?: string;
  resumen?: string;
  fundamentoCPC?: string;
  extracto?: string;
}

export const redactarEscritoJudicialConIA = async (params: {
  expediente: Record<string, any>;
  modo: 'contestacion' | 'impulso';
  plazoObjetivo?: { titulo?: string; fechaVencimiento?: string };
  estudio?: {
    razonSocial?: string;
    nombre?: string;
    matricula?: string;
    ciudad?: string;
  };
  instruccionesAdicionales?: string;
  memoriaDocumentos?: MemoriaDocumentoEscritoPayload[];
  esAbogado?: boolean;
}): Promise<string> => {
  const esAbogado = Boolean(params?.esAbogado);
  const headers = await getAuthHeaders();
  const payload = await fetchSafeJson<{ text?: unknown }>(
    '/api/gemini/redactar-escrito-judicial',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    },
    {
      fallbackErrorMsg:
        'No se pudo redactar el escrito judicial en este momento. Intenta nuevamente.',
      maxRetries: 1,
    }
  );

  if (typeof payload?.text === 'string' && payload.text.trim()) {
    const cleanText = payload.text.trim();
    return esAbogado ? limpiarLatexJuridico(cleanText) : cleanText;
  }

  throw new Error('La IA no generó texto para el escrito judicial. Intenta nuevamente.');
};

export interface ParsedPresupuestoIA {
  clienteNombre?: string;
  clienteRucCI?: string;
  clienteTelefono?: string;
  clienteDireccion?: string;
  clienteEmail?: string;
  conceptoGeneral?: string;
  tasas?: Array<{
    descripcion: string;
    categoria: 'judicial' | 'hipoteca' | 'municipal' | 'especial' | 'automotor' | 'otro';
    monto: number;
  }>;
  honorarios?: Array<{
    descripcion: string;
    cantidad: number;
    precioUnitario: number;
    tipoIva: '10' | '5' | 'exenta';
  }>;
}

export const parsePresupuestoConIA = async (
  texto: string,
  esAbogado: boolean = true
): Promise<ParsedPresupuestoIA> => {
  const cleanTexto = texto.trim();
  if (!cleanTexto) {
    throw new Error('Escribe o dicta los conceptos del presupuesto antes de enviarlo a la IA.');
  }

  const headers = await getAuthHeaders();
  const payload = await fetchSafeJson<{ data?: unknown }>(
    '/api/gemini/parse-presupuesto',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ texto: cleanTexto, esAbogado }),
    },
    {
      fallbackErrorMsg:
        'No se pudo interpretar el presupuesto con IA en este momento. Intenta nuevamente.',
      maxRetries: 1,
    }
  );

  if (payload?.data && typeof payload.data === 'object') {
    return payload.data as ParsedPresupuestoIA;
  }

  throw new Error('La IA no devolvió datos válidos para completar el presupuesto.');
};

export interface AudioToDocumentPayload {
  audioBase64: string;
  mimeType: string;
  modulo: string;
  rubro?: string;
  contexto?: string;
  mode?: 'transcribe' | 'draft' | 'update';
  contextTitle?: string;
  currentText?: string;
  esAbogado?: boolean;
}

export interface AudioToDocumentResponse {
  ok: true;
  transcript: string;
  documentText: string;
  processedText: string;
}

export const audioToDocumentWithIA = async (
  params: AudioToDocumentPayload
): Promise<AudioToDocumentResponse> => {
  const cleanAudio = String(params.audioBase64 || '')
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '');
  if (!cleanAudio) {
    throw new Error('No se capturó audio para procesar el dictado.');
  }

  const headers = await getAuthHeaders();
  const payload = await fetchSafeJson<{
    ok?: boolean;
    transcript?: unknown;
    documentText?: unknown;
    processedText?: unknown;
  }>(
    '/api/gemini/audio-to-document',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        audioBase64: cleanAudio,
        mimeType: params.mimeType || 'audio/webm',
        modulo: stripBase64FromText(params.modulo, 80) || 'general',
        rubro: stripBase64FromText(params.rubro, 100),
        contexto: stripBase64FromText(params.contexto, 14000),
        mode: params.mode || 'draft',
        contextTitle: stripBase64FromText(params.contextTitle, 240),
        currentText: stripBase64FromText(params.currentText, 24000),
        esAbogado: Boolean(params.esAbogado),
      }),
    },
    {
      fallbackErrorMsg:
        'No se pudo procesar el dictado de voz en este momento. Intenta nuevamente.',
      maxRetries: 1,
    }
  );

  const transcript = typeof payload?.transcript === 'string' ? payload.transcript.trim() : '';
  const rawDocument =
    typeof payload?.documentText === 'string' && payload.documentText.trim()
      ? payload.documentText.trim()
      : typeof payload?.processedText === 'string' && payload.processedText.trim()
        ? payload.processedText.trim()
        : transcript;

  if (!transcript && !rawDocument) {
    throw new Error('No se obtuvo texto del dictado de voz. Intenta hablar más cerca del micrófono.');
  }

  const cleanTranscript = limpiarLatexJuridico(transcript);
  const cleanDocument = limpiarLatexJuridico(rawDocument);

  return {
    ok: true,
    transcript: cleanTranscript,
    documentText: cleanDocument,
    processedText: cleanDocument,
  };
};

export interface VoiceDocumentPayload {
  audioBase64: string;
  mimeType: string;
  mode?: 'transcribe' | 'draft' | 'update';
  contextType?: 'expediente' | 'contrato' | 'escrito' | 'general';
  modulo?: string;
  rubro?: string;
  contextTitle?: string;
  contextSummary?: string;
  contexto?: string;
  currentText?: string;
  esAbogado?: boolean;
}

export interface VoiceDocumentResponse {
  transcript: string;
  documentText: string;
  processedText: string;
}

export const procesarDictadoVozDocumento = async (
  params: VoiceDocumentPayload
): Promise<VoiceDocumentResponse> => {
  const moduloResolved = params.modulo || params.contextType || 'general';
  const rubroResolved =
    params.rubro ||
    (moduloResolved === 'contrato' || moduloResolved === 'contratos'
      ? 'Sector Público UOC'
      : params.esAbogado
        ? 'Abogado'
        : 'Escribano');
  const res = await audioToDocumentWithIA({
    audioBase64: params.audioBase64,
    mimeType: params.mimeType,
    modulo: moduloResolved,
    rubro: rubroResolved,
    contexto: params.contexto ?? params.contextSummary,
    mode: params.mode || 'draft',
    contextTitle: params.contextTitle,
    currentText: params.currentText,
    esAbogado: params.esAbogado,
  });
  return {
    transcript: res.transcript,
    documentText: res.documentText,
    processedText: res.documentText,
  };
};
