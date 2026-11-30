import React, { useEffect, useState } from "react";
import { AlertTriangle, ExternalLink, PlayCircle, Search, X } from "lucide-react";
import { api } from "../api";
import type { WorkoutExercise } from "../types";
import { ExerciseAnimation } from "./ExerciseAnimation";
import { MuscleMap } from "./workouts/BodyMap";

interface Props {
  exercise: WorkoutExercise;
  darkMode: boolean;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

/** Extrai o id do vídeo de um link do YouTube (watch, youtu.be, shorts, embed). */
function youtubeId(url?: string | null): string | null {
  if (!url) return null;
  const m = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

/** Janela com tudo sobre o exercício: vídeo (YouTube) ou animação, execução, erros comuns e recorde. */
export const ExerciseDetailModal: React.FC<Props> = ({ exercise, darkMode, onClose, onSaved }) => {
  const [videoInput, setVideoInput] = useState(exercise.youtube_url || "");
  const [videoUrl, setVideoUrl] = useState(exercise.youtube_url || "");
  const [editingVideo, setEditingVideo] = useState(false);
  const [showPhotos, setShowPhotos] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const videoId = youtubeId(videoUrl);

  // Fecha com Esc e trava a rolagem da página por trás
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const saveVideo = async (value: string) => {
    setSaving(true);
    setError(null);
    try {
      const res = await api.setExerciseVideo(exercise.id, value);
      setVideoUrl(res.youtube_url || "");
      setVideoInput(res.youtube_url || "");
      setEditingVideo(false);
      await onSaved();
    } catch (err: any) {
      setError(err.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${exercise.name} execução correta`)}`;
  const steps = exercise.instructions.split(/(?<=\.)\s+/).filter(Boolean);

  return (
    <div className="og-overlay" onClick={onClose} role="presentation" data-theme={darkMode ? "dark" : "light"}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={exercise.name}
        onClick={(e) => e.stopPropagation()}
        className="og-sheet"
        style={{ padding: 0, width: "min(680px, 100vw)" }}
      >
        {/* Vídeo do YouTube, se houver; senão, o mapa de músculos */}
        <div className="relative">
          {videoId ? (
            <iframe
              className="w-full aspect-video bg-black"
              src={`https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1&playsinline=1`}
              title={exercise.name}
              allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          ) : (
            <div className="px-4 pt-6">
              <MuscleMap exercise={exercise} />
            </div>
          )}
          <button
            onClick={onClose}
            aria-label="Fechar"
            className="og-glass absolute top-3 right-3 w-9 h-9 rounded-full flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4" style={{ paddingBottom: "calc(24px + env(safe-area-inset-bottom))" }}>
          <div>
            <div className="flex flex-wrap items-center gap-1.5 mb-2">
              <span className="og-badge acc">{exercise.muscle_group}</span>
              <span className="og-badge">{exercise.equipment}</span>
              <span className="og-cap og-l2">
                {exercise.mechanic} · {exercise.difficulty}
              </span>
            </div>
            <h3 className="og-title2 leading-snug">{exercise.name}</h3>
          </div>

          {exercise.times_trained > 0 && (
            <div className="og-card grid grid-cols-3 gap-3 text-center">
              <div>
                <div className="og-title3 og-num og-orange">{exercise.personal_record_kg} kg</div>
                <div className="og-cap og-l2">recorde</div>
              </div>
              <div>
                <div className="og-title3 og-num">{exercise.last_weight_kg} kg</div>
                <div className="og-cap og-l2">última carga</div>
              </div>
              <div>
                <div className="og-title3 og-num">{exercise.times_trained}×</div>
                <div className="og-cap og-l2">treinado</div>
              </div>
            </div>
          )}

          <div>
            <h4 className="og-sec" style={{ margin: "0 0 7px 4px" }}>
              Como executar
            </h4>
            <ol className="og-card space-y-2 og-subhead leading-relaxed">
              {steps.map((st, i) => (
                <li key={i} className="flex gap-3">
                  <span className="og-acc og-semibold og-num shrink-0">{i + 1}</span>
                  <span>{st}</span>
                </li>
              ))}
            </ol>
          </div>

          {videoId && (
            <div className="og-card">
              <MuscleMap exercise={exercise} />
            </div>
          )}

          {!!exercise.image_urls?.length && (
            <div className="space-y-3">
              <button type="button" className="og-btn tint full" aria-expanded={showPhotos} onClick={() => setShowPhotos(!showPhotos)}>
                {showPhotos ? "Esconder fotos" : "Ver fotos do movimento"}
              </button>
              {showPhotos && (
                <ExerciseAnimation
                  images={exercise.image_urls}
                  alt={exercise.name}
                  className="w-full aspect-[4/3] rounded-[10px]"
                  fit="contain"
                  intervalMs={1000}
                />
              )}
            </div>
          )}

          {exercise.common_mistakes && (
            <div className="og-card og-foot flex gap-2.5" style={{ background: "color-mix(in srgb, var(--orange) 14%, transparent)" }}>
              <AlertTriangle className="w-4 h-4 og-orange shrink-0 mt-0.5" />
              <span>
                <strong className="og-semibold">Evite:</strong> {exercise.common_mistakes}
              </span>
            </div>
          )}

          {/* Vídeo */}
          <div className="og-card space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="og-subhead flex items-center gap-2">
                <PlayCircle className="w-4 h-4 og-red" />
                {videoId ? "Vídeo de demonstração" : "Sem vídeo ainda"}
              </span>
              {!editingVideo && (
                <button onClick={() => setEditingVideo(true)} className="og-btn plain sm">
                  {videoId ? "Trocar" : "Adicionar do YouTube"}
                </button>
              )}
            </div>
            {editingVideo && (
              <div className="space-y-2.5">
                <div className="flex gap-2">
                  <input
                    value={videoInput}
                    onChange={(e) => setVideoInput(e.target.value)}
                    placeholder="Link do YouTube (youtube.com/watch?v=... ou youtu.be/...)"
                    className="og-input"
                  />
                  <button disabled={saving} onClick={() => saveVideo(videoInput)} className="og-btn">
                    Salvar
                  </button>
                </div>
                <div className="flex flex-wrap gap-4 og-foot">
                  <a href={searchUrl} target="_blank" rel="noopener noreferrer" className="og-red flex items-center gap-1">
                    <Search className="w-3.5 h-3.5" /> Procurar no YouTube
                  </a>
                  {videoId && (
                    <button onClick={() => saveVideo("")} className="og-l2">
                      Remover vídeo
                    </button>
                  )}
                  <button onClick={() => setEditingVideo(false)} className="og-l2">
                    Cancelar
                  </button>
                </div>
                {error && <p className="og-foot og-red">{error}</p>}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 og-cap og-l3">
            <span>Desenho: MuscleMap (MIT) · Fotos: free-exercise-db (domínio público)</span>
            <a
              href={exercise.video_url || "https://smartworkout.app/pt/biblioteca-de-exercicios"}
              target="_blank"
              rel="noopener noreferrer"
              className="og-acc flex items-center gap-1"
            >
              Ver no SmartWorkout <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
