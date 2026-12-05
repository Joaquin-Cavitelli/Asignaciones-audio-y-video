import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  fullWidth?: boolean;
  bannerMode?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  fullWidth = false,
  bannerMode = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [dismissedBanner, setDismissedBanner] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (!isInstallable && !isIOS) {
    return null;
  }

  const handleAction = () => {
    if (isInstallable) {
      void install();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  const iosModal = showIOSGuide && (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
      onClick={() => setShowIOSGuide(false)}
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 p-6 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/apple-touch-icon.png"
              alt="Asignaciones AV"
              className="w-11 h-11 rounded-xl shrink-0 border border-slate-200"
            />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Agregar a pantalla de inicio
              </h3>
              <p className="text-xs text-slate-500">Asignaciones AV</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            aria-label="Cerrar instrucciones"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ol className="space-y-2.5 text-sm text-slate-700">
          <li className="flex items-start gap-2.5">
            <span className="w-5 h-5 rounded-md bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              1
            </span>
            <span>
              Tocá el botón <strong className="inline-flex items-center gap-1 font-semibold text-slate-900">Compartir <Share className="w-3.5 h-3.5 inline" /></strong> en la barra inferior de Safari.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="w-5 h-5 rounded-md bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              2
            </span>
            <span>
              Deslizá y seleccioná <strong className="font-semibold text-slate-900">Agregar a inicio</strong>.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="w-5 h-5 rounded-md bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              3
            </span>
            <span>
              Confirmá tocando <strong className="font-semibold text-slate-900">Agregar</strong>. Se guardará como <strong>Asignaciones AV</strong>.
            </span>
          </li>
        </ol>

        <button
          type="button"
          onClick={() => setShowIOSGuide(false)}
          className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors cursor-pointer"
        >
          Entendido
        </button>
      </div>
    </div>
  );

  if (bannerMode) {
    if (dismissedBanner) return null;
    return (
      <>
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/pwa-192x192.png"
              alt="Asignaciones AV"
              className="w-9 h-9 rounded-lg shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">
                Asignaciones AV
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                Instalala en el inicio de tu celular
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleAction}
              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              Instalar
            </button>
            <button
              type="button"
              onClick={() => setDismissedBanner(true)}
              aria-label="Ocultar aviso de instalación"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        {iosModal}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={handleAction}
        className={`flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap ${
          compact ? 'min-h-[36px] px-2.5 text-xs' : 'px-3 py-2 text-xs'
        } ${fullWidth ? 'w-full' : ''}`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{compact ? 'Instalar' : 'Instalar app'}</span>
      </button>
      {iosModal}
    </>
  );
};
