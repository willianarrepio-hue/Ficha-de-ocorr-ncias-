import React, { useEffect, useRef, useState } from 'react';
import { Camera, Mic, Square, Trash2, Sparkles, Maximize2, X, Volume2, HardDrive } from 'lucide-react';
import { MediaAttachmentRef } from '../types';
import {
  blobToBase64,
  compressImageToJpegBlob,
  deleteMediaBlob,
  getMediaBlob,
  saveMediaBlob,
} from '../utils/offlineMediaVault';
import { postAiWithTimeout } from '../utils/aiClient';

interface MediaRefsViewerProps {
  mediaRefs?: MediaAttachmentRef[];
  onRemove?: (id: string) => void;
  onTranscribeText?: (text: string) => void;
  compact?: boolean;
}

export function MediaRefsViewer({
  mediaRefs,
  onRemove,
  onTranscribeText,
  compact = false,
}: MediaRefsViewerProps) {
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  const [lightboxUrl, setLightboxUrl] = useState<{ url: string; name: string } | null>(null);
  const [transcribingId, setTranscribingId] = useState<string | null>(null);
  const [transcribeNote, setTranscribeNote] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const createdUrls: string[] = [];

    if (!mediaRefs || mediaRefs.length === 0) {
      setUrls({});
      return;
    }

    (async () => {
      const next: Record<string, string | null> = {};
      for (const ref of mediaRefs) {
        const blob = await getMediaBlob(ref.id);
        if (blob) {
          const objUrl = URL.createObjectURL(blob);
          createdUrls.push(objUrl);
          next[ref.id] = objUrl;
        } else {
          next[ref.id] = null;
        }
      }
      if (active) {
        setUrls(next);
      } else {
        createdUrls.forEach((u) => URL.revokeObjectURL(u));
      }
    })();

    return () => {
      active = false;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [mediaRefs]);

  if (!mediaRefs || mediaRefs.length === 0) return null;

  const handleTranscribeAudio = async (ref: MediaAttachmentRef) => {
    if (!onTranscribeText) return;
    setTranscribeNote(null);
    setTranscribingId(ref.id);
    try {
      const blob = await getMediaBlob(ref.id);
      if (!blob) {
        setTranscribeNote('Áudio local não encontrado neste aparelho.');
        return;
      }
      const audioBase64 = await blobToBase64(blob);
      const res = await postAiWithTimeout<{ text?: string }>(
        '/api/ai/transcribe-audio',
        { audioBase64, mimeType: ref.mimeType || blob.type || 'audio/webm' },
        12000
      );
      if (res.ok && res.data?.text) {
        onTranscribeText(res.data.text);
      } else if (res.staticHost) {
        setTranscribeNote(
          'Transcrição automática via servidor indisponível nesta hospedagem estática (GitHub Pages). O áudio continua salvo offline para reprodução neste aparelho.'
        );
      } else {
        setTranscribeNote(res.error || 'Não foi possível transcrever este áudio no momento.');
      }
    } catch {
      setTranscribeNote('Falha ao preparar áudio para transcrição.');
    } finally {
      setTranscribingId(null);
    }
  };

  return (
    <div className={`space-y-2 ${compact ? 'pt-1.5' : 'pt-2'}`}>
      <div className="flex flex-wrap gap-2">
        {mediaRefs.map((ref) => {
          const objUrl = urls[ref.id];

          if (ref.kind === 'photo') {
            if (!objUrl) {
              return (
                <div
                  key={ref.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-[10px] text-slate-500"
                >
                  <HardDrive className="w-3 h-3 shrink-0" />
                  <span className="truncate max-w-[160px]" title={ref.name}>
                    Foto no aparelho de origem ({ref.name})
                  </span>
                </div>
              );
            }
            return (
              <div
                key={ref.id}
                className="relative group w-20 h-16 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0 shadow-2xs"
              >
                <img
                  src={objUrl}
                  alt={ref.name}
                  onClick={() => setLightboxUrl({ url: objUrl, name: ref.name })}
                  className="w-full h-full object-cover cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => setLightboxUrl({ url: objUrl, name: ref.name })}
                  className="absolute bottom-1 left-1 p-1 rounded-md bg-black/55 text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                  title="Ampliar foto"
                >
                  <Maximize2 className="w-3 h-3" />
                </button>
                {onRemove && (
                  <button
                    type="button"
                    onClick={() => onRemove(ref.id)}
                    className="absolute top-1 right-1 p-1 rounded-md bg-rose-600/90 text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                    title="Remover foto"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          }

          return (
            <div
              key={ref.id}
              className="flex flex-col gap-1.5 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 min-w-[220px] max-w-full"
            >
              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-600 dark:text-slate-300">
                <span className="flex items-center gap-1 font-semibold truncate">
                  <Volume2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span className="truncate max-w-[140px]">{ref.name}</span>
                  {typeof ref.durationSec === 'number' && (
                    <span className="font-mono text-slate-400">({ref.durationSec}s)</span>
                  )}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {onTranscribeText && objUrl && (
                    <button
                      type="button"
                      disabled={transcribingId === ref.id}
                      onClick={() => handleTranscribeAudio(ref)}
                      className="px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>{transcribingId === ref.id ? 'Transcrevendo...' : 'Transcrever'}</span>
                    </button>
                  )}
                  {onRemove && (
                    <button
                      type="button"
                      onClick={() => onRemove(ref.id)}
                      className="p-1 text-rose-500 hover:text-rose-600 cursor-pointer"
                      title="Remover áudio"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              {objUrl ? (
                <audio controls src={objUrl} className="w-full h-8" preload="metadata" />
              ) : (
                <span className="text-[10px] text-slate-400 flex items-center gap-1">
                  <HardDrive className="w-3 h-3 shrink-0" /> Áudio salvo no aparelho de origem
                </span>
              )}
            </div>
          );
        })}
      </div>

      {transcribeNote && (
        <p className="text-[10px] text-amber-700 dark:text-amber-400 font-medium">{transcribeNote}</p>
      )}

      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <div
            className="relative max-w-3xl max-h-[90vh] bg-slate-900 rounded-2xl overflow-hidden border border-slate-700 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-2.5 bg-slate-950 text-slate-200 text-xs">
              <span className="font-semibold truncate">{lightboxUrl.name}</span>
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Fechar visualização"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightboxUrl.url}
              alt={lightboxUrl.name}
              className="max-h-[80vh] w-auto object-contain mx-auto"
            />
          </div>
        </div>
      )}
    </div>
  );
}

interface MediaCaptureToolbarProps {
  mediaRefs: MediaAttachmentRef[];
  onChange: React.Dispatch<React.SetStateAction<MediaAttachmentRef[]>>;
  onTranscribeText?: (text: string) => void;
}

export function MediaCaptureToolbar({
  mediaRefs,
  onChange,
  onTranscribeText,
}: MediaCaptureToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const durationRef = useRef<number>(0);

  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [busyPhoto, setBusyPhoto] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const handlePhotoSelection = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    const files: File[] = fileList ? Array.from(fileList) : [];
    e.target.value = '';
    if (files.length === 0) return;

    setMediaError(null);
    setBusyPhoto(true);
    try {
      const added: MediaAttachmentRef[] = [];
      for (const file of files) {
        const compressed = await compressImageToJpegBlob(file, 960, 0.74);
        const mediaId = `med_img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const ref = await saveMediaBlob(mediaId, compressed, file.name, 'photo');
        added.push(ref);
      }
      onChange((prev) => [...prev, ...added]);
    } catch {
      setMediaError('Não foi possível processar a foto selecionada.');
    } finally {
      setBusyPhoto(false);
    }
  };

  const startRecording = async () => {
    setMediaError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMediaError('Gravação de áudio não suportada neste navegador.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      chunksRef.current = [];
      durationRef.current = 0;
      setRecordingSec(0);

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        if (timerRef.current) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;

        const mimeType = recorder.mimeType || 'audio/webm';
        const audioBlob = new Blob(chunksRef.current, { type: mimeType });
        chunksRef.current = [];

        if (audioBlob.size > 0) {
          const secs = Math.max(1, durationRef.current);
          const mediaId = `med_aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          const label = `Nota_de_voz_${new Date().toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
          })}`;
          const ref = await saveMediaBlob(mediaId, audioBlob, label, 'audio', secs);
          onChange((prev) => [...prev, ref]);
        }
      };

      recorder.start();
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        durationRef.current += 1;
        setRecordingSec((prev) => prev + 1);
      }, 1000);
    } catch {
      setMediaError('Permissão de microfone negada ou dispositivo indisponível.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  };

  const handleRemove = async (id: string) => {
    onChange((prev) => prev.filter((item) => item.id !== id));
    await deleteMediaBlob(id);
  };

  return (
    <div className="space-y-2.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 block">
            Evidências Reais (Salvas Offline no Aparelho)
          </span>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">
            Fotos comprimidas e áudios reais gravados no navegador via IndexedDB.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            multiple
            onChange={handlePhotoSelection}
            className="hidden"
          />
          <button
            type="button"
            disabled={busyPhoto}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[40px] px-3 py-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>{busyPhoto ? 'Comprimindo...' : 'Foto / Câmera'}</span>
          </button>

          {!recording ? (
            <button
              type="button"
              onClick={startRecording}
              className="min-h-[40px] px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Gravar Áudio</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopRecording}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer animate-pulse"
            >
              <Square className="w-3.5 h-3.5 fill-white" />
              <span>Parar Áudio ({recordingSec}s)</span>
            </button>
          )}
        </div>
      </div>

      {mediaError && (
        <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{mediaError}</p>
      )}

      <MediaRefsViewer
        mediaRefs={mediaRefs}
        onRemove={handleRemove}
        onTranscribeText={onTranscribeText}
        compact
      />
    </div>
  );
}
