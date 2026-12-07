import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Square, Upload, X } from 'lucide-react';
import { audioToDocumentWithIA } from '../services/gemini';

export type VoiceDocumentMode = 'transcribe' | 'draft' | 'update';
export type VoiceDocumentContextType = 'expediente' | 'contrato' | 'escrito' | 'general';

export interface VoiceDocumentResult {
  transcript: string;
  documentText: string;
  processedText: string;
  mode: VoiceDocumentMode;
}

export interface VoiceDocumentButtonProps {
  modulo?: string;
  rubro?: string;
  contexto?: string;
  contextType?: VoiceDocumentContextType;
  mode?: VoiceDocumentMode;
  contextTitle?: string;
  contextSummary?: string;
  currentText?: string;
  esAbogado?: boolean;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
  title?: string;
  allowFileFallback?: boolean;
  className?: string;
  onResult: (result: VoiceDocumentResult) => void;
  onError?: (message: string) => void;
}

const MAX_AUDIO_BYTES = 9.5 * 1024 * 1024;
const MAX_RECORDING_SECONDS = 180;

const pickSupportedRecorderMime = (): string => {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    try {
      if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Continuar con el siguiente candidato
    }
  }
  return '';
};

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      if (!base64) {
        reject(new Error('No se pudo codificar el audio grabado.'));
        return;
      }
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el audio capturado.'));
    reader.readAsDataURL(blob);
  });

const formatSeconds = (sec: number): string => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

export const VoiceDocumentButton: React.FC<VoiceDocumentButtonProps> = ({
  modulo,
  rubro,
  contexto,
  contextType = 'general',
  mode = 'transcribe',
  contextTitle,
  contextSummary,
  currentText,
  esAbogado = false,
  disabled = false,
  compact = false,
  label,
  title,
  allowFileFallback = false,
  className = '',
  onResult,
  onError,
}) => {
  const [status, setStatus] = useState<'idle' | 'recording' | 'processing'>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const canceledRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopTracksAndTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignorar pista ya detenida
        }
      });
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      canceledRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignorar error de cierre en unmount
        }
      }
      stopTracksAndTimer();
    };
  }, []);

  const processAudioBlob = async (blob: Blob, explicitMimeType?: string) => {
    if (!blob || blob.size === 0) {
      if (isMountedRef.current) setStatus('idle');
      onError?.('La grabación está vacía. Habla cerca del micrófono e intenta nuevamente.');
      return;
    }

    if (blob.size > MAX_AUDIO_BYTES) {
      if (isMountedRef.current) setStatus('idle');
      onError?.('El audio supera el límite permitido (9.5 MB). Realiza un dictado más corto.');
      return;
    }

    if (isMountedRef.current) {
      setStatus('processing');
    }

    try {
      const audioBase64 = await blobToBase64(blob);
      const rawMime = explicitMimeType || blob.type || 'audio/webm';
      const cleanMime = rawMime.split(';')[0].trim().toLowerCase() || 'audio/webm';

      const resolvedModulo = modulo || contextType || 'general';
      const resolvedRubro =
        rubro ||
        (resolvedModulo === 'contrato' || resolvedModulo === 'contratos'
          ? 'Sector Público UOC'
          : esAbogado
            ? 'Abogado'
            : 'Escribano');
      const response = await audioToDocumentWithIA({
        audioBase64,
        mimeType: cleanMime,
        modulo: resolvedModulo,
        rubro: resolvedRubro,
        contexto: contexto ?? contextSummary,
        mode,
        contextTitle,
        currentText,
        esAbogado,
      });

      if (!isMountedRef.current) return;
      onResult({
        transcript: response.transcript,
        documentText: response.documentText,
        processedText: response.documentText,
        mode,
      });
    } catch (err: any) {
      if (!isMountedRef.current) return;
      onError?.(
        err?.message || 'No se pudo procesar el dictado de voz. Verifica tu conexión e intenta nuevamente.'
      );
    } finally {
      if (isMountedRef.current) {
        setStatus('idle');
        setElapsedSeconds(0);
      }
    }
  };

  const handleStartRecording = async () => {
    if (disabled || status !== 'idle') return;

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      if (fileInputRef.current) {
        fileInputRef.current.click();
        return;
      }
      onError?.('Tu navegador no admite grabación de audio directa. Puedes adjuntar un archivo de audio.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!isMountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const preferredMime = pickSupportedRecorderMime();
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      canceledRef.current = false;
      mediaStreamRef.current = stream;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onerror = () => {
        stopTracksAndTimer();
        if (isMountedRef.current) {
          setStatus('idle');
          setElapsedSeconds(0);
          onError?.('Ocurrió un error al capturar el audio del micrófono.');
        }
      };

      recorder.onstop = () => {
        const wasCanceled = canceledRef.current;
        const collectedChunks = [...chunksRef.current];
        const recorderMime = recorder.mimeType || preferredMime || 'audio/webm';
        chunksRef.current = [];
        stopTracksAndTimer();

        if (wasCanceled || !isMountedRef.current) {
          if (isMountedRef.current) {
            setStatus('idle');
            setElapsedSeconds(0);
          }
          return;
        }

        const audioBlob = new Blob(collectedChunks, { type: recorderMime });
        void processAudioBlob(audioBlob, recorderMime);
      };

      recorder.start(250);
      setElapsedSeconds(0);
      setStatus('recording');

      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => {
          const next = prev + 1;
          if (next >= MAX_RECORDING_SECONDS && mediaRecorderRef.current?.state === 'recording') {
            try {
              mediaRecorderRef.current.stop();
            } catch {
              // Ignorar
            }
          }
          return next;
        });
      }, 1000);
    } catch (err: any) {
      stopTracksAndTimer();
      const name = String(err?.name || '');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        onError?.(
          'Permiso de micrófono denegado. Habilita el micrófono en tu navegador o sube un archivo de audio.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        onError?.('No se detectó un micrófono disponible en este dispositivo.');
      } else {
        onError?.(err?.message || 'No se pudo iniciar la grabación de voz.');
      }
    }
  };

  const handleStopRecording = () => {
    if (status !== 'recording') return;
    canceledRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        stopTracksAndTimer();
        setStatus('idle');
      }
    } else {
      stopTracksAndTimer();
      setStatus('idle');
    }
  };

  const handleCancelRecording = () => {
    canceledRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        stopTracksAndTimer();
        setStatus('idle');
      }
    } else {
      stopTracksAndTimer();
      setStatus('idle');
    }
  };

  const handleAudioFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void processAudioBlob(file, file.type || 'audio/mpeg');
  };

  const defaultTooltip =
    title ||
    (mode === 'update'
      ? 'Dictar por voz cambios para actualizar este documento con O.L.G.A. IA'
      : mode === 'draft'
        ? 'Dictar por voz para redactar automáticamente el borrador con O.L.G.A. IA'
        : 'Dictar consulta o instrucción por voz');

  const processingText =
    mode === 'update'
      ? 'Actualizando...'
      : mode === 'draft'
        ? 'Redactando...'
        : 'Transcribiendo...';

  return (
    <div className={`inline-flex items-center gap-1 shrink-0 ${className}`}>
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/webm,audio/mp4,audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/m4a,.mp3,.wav,.m4a,.ogg,.webm"
        onChange={handleAudioFileSelected}
        className="hidden"
      />

      {status === 'recording' ? (
        <div className="inline-flex items-center gap-1 rounded-xl border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/70 px-2 py-1">
          <button
            type="button"
            onClick={() => handleStopRecording()}
            className="inline-flex items-center gap-1.5 text-[11px] font-bold text-rose-700 dark:text-rose-200 hover:text-rose-900 dark:hover:text-white cursor-pointer"
            title="Detener grabación y procesar dictado"
          >
            <span className="w-2 h-2 rounded-full bg-rose-600 animate-pulse shrink-0" />
            <span className="tabular-nums font-mono">{formatSeconds(elapsedSeconds)}</span>
            <Square className="w-3 h-3 fill-current shrink-0" />
            {!compact && <span>Listo</span>}
          </button>
          <button
            type="button"
            onClick={() => handleCancelRecording()}
            className="p-0.5 rounded-md text-rose-500 hover:text-rose-800 hover:bg-rose-100 dark:hover:bg-rose-900/60 cursor-pointer transition-colors"
            title="Cancelar dictado"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      ) : status === 'processing' ? (
        <button
          type="button"
          disabled
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold cursor-wait ${
            compact ? 'h-9 px-2.5' : 'px-3 py-1.5'
          }`}
          title="Procesando dictado con O.L.G.A. IA..."
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span>{compact ? 'IA...' : processingText}</span>
        </button>
      ) : (
        <>
          <button
            type="button"
            disabled={disabled}
            onClick={() => void handleStartRecording()}
            title={defaultTooltip}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              compact ? 'h-9 px-2.5' : 'px-3 py-1.5'
            }`}
          >
            <Mic className="w-3.5 h-3.5 text-slate-700 dark:text-amber-400 shrink-0" />
            {label ? <span>{label}</span> : !compact ? <span>Dictar</span> : null}
          </button>
          {allowFileFallback && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => fileInputRef.current?.click()}
              title="Subir archivo de audio pregrabado (.mp3, .wav, .m4a, .ogg)"
              className="h-9 w-8 inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Upload className="w-3.5 h-3.5" />
            </button>
          )}
        </>
      )}
    </div>
  );
};
