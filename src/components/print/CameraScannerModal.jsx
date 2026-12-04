/**
 * Continuous Multi-Page Camera Document Scanner Modal
 * Uses WebRTC getUserMedia (environment camera) with continuous capture strip,
 * torch toggle, camera flip, and native camera fallback if permission is unavailable.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  X,
  RefreshCw,
  Zap,
  ZapOff,
  Trash2,
  Check,
  ImagePlus
} from 'lucide-react';

export default function CameraScannerModal({ isOpen, onClose, onConfirmCaptures }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const [facingMode, setFacingMode] = useState('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [isInitializing, setIsInitializing] = useState(false);
  const [captures, setCaptures] = useState([]); // [{ id, file, previewUrl }]
  const [flashEffect, setFlashEffect] = useState(false);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  };

  useEffect(() => {
    if (!isOpen) {
      stopStream();
      return;
    }

    let cancelled = false;
    const startCamera = async () => {
      setIsInitializing(true);
      setCameraError('');
      stopStream();

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('Live WebRTC camera is unavailable in this browser. Use native camera capture below.');
        setIsInitializing(false);
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1080 }
          },
          audio: false
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities();
          setTorchSupported(Boolean(caps?.torch));
        }
      } catch (err) {
        console.warn('[CameraScanner] getUserMedia error:', err);
        setCameraError(
          err?.name === 'NotAllowedError'
            ? 'Camera permission denied. Allow camera access or capture via native camera button below.'
            : 'Could not start rear camera. Use native camera capture or upload from gallery.'
        );
      } finally {
        if (!cancelled) setIsInitializing(false);
      }
    };

    startCamera();
    return () => {
      cancelled = true;
      stopStream();
    };
  }, [isOpen, facingMode]);

  if (!isOpen) return null;

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()?.[0];
    if (!track || !torchSupported) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch (err) {
      console.warn('Torch toggle unavailable:', err);
    }
  };

  const handleCaptureFrame = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    setFlashEffect(true);
    setTimeout(() => setFlashEffect(false), 160);

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const idx = captures.length + 1;
        const file = new File([blob], `Scan_Page_${idx}_${Date.now()}.jpg`, {
          type: 'image/jpeg',
          lastModified: Date.now()
        });
        const previewUrl = URL.createObjectURL(blob);
        setCaptures((prev) => [...prev, { id: `cap_${Date.now()}_${idx}`, file, previewUrl }]);
      },
      'image/jpeg',
      0.94
    );
  };

  const handleFallbackFiles = (e) => {
    const files = Array.from(e.target.files || []).filter((f) => f.type.startsWith('image/'));
    e.target.value = '';
    if (files.length === 0) return;
    const added = files.map((file, idx) => ({
      id: `cap_${Date.now()}_${idx}`,
      file,
      previewUrl: URL.createObjectURL(file)
    }));
    setCaptures((prev) => [...prev, ...added]);
  };

  const handleRemoveCapture = (id) => {
    setCaptures((prev) => prev.filter((c) => c.id !== id));
  };

  const handleDone = () => {
    const files = captures.map((c) => c.file);
    setCaptures([]);
    stopStream();
    if (files.length > 0 && typeof onConfirmCaptures === 'function') {
      onConfirmCaptures(files);
    } else if (typeof onClose === 'function') {
      onClose();
    }
  };

  const handleCancel = () => {
    setCaptures([]);
    stopStream();
    if (typeof onClose === 'function') onClose();
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100005,
        background: '#020617',
        display: 'flex',
        flexDirection: 'column',
        color: '#ffffff'
      }}
    >
      {/* Top Bar */}
      <div
        style={{
          padding: '12px 16px',
          background: 'rgba(15, 23, 42, 0.92)',
          borderBottom: '1px solid rgba(255,255,255,0.1)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            type="button"
            onClick={handleCancel}
            style={{
              background: 'rgba(255,255,255,0.1)',
              color: '#ffffff',
              border: 'none',
              width: '36px',
              height: '36px',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer'
            }}
            title="Close Camera"
          >
            <X size={18} />
          </button>
          <div>
            <div style={{ fontSize: '0.95rem', fontWeight: 800 }}>Document Camera Scanner</div>
            <div style={{ fontSize: '0.7rem', color: '#94a3b8' }}>
              Continuous multi-page capture • Tap shutter for each page
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {torchSupported && (
            <button
              type="button"
              onClick={toggleTorch}
              style={{
                background: torchOn ? '#f59e0b' : 'rgba(255,255,255,0.12)',
                color: '#ffffff',
                border: 'none',
                borderRadius: '10px',
                padding: '8px 10px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '0.75rem',
                fontWeight: 700
              }}
            >
              {torchOn ? <Zap size={15} /> : <ZapOff size={15} />}
              <span>Flash</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
            style={{
              background: 'rgba(255,255,255,0.12)',
              color: '#ffffff',
              border: 'none',
              borderRadius: '10px',
              padding: '8px 10px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '0.75rem',
              fontWeight: 700
            }}
            title="Switch Camera"
          >
            <RefreshCw size={15} />
            <span>Flip</span>
          </button>
        </div>
      </div>

      {/* Viewfinder Area */}
      <div
        style={{
          flex: 1,
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          background: '#000000'
        }}
      >
        {cameraError ? (
          <div style={{ maxWidth: '380px', padding: '24px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '14px', alignItems: 'center' }}>
            <Camera size={46} style={{ color: '#34d399' }} />
            <p style={{ margin: 0, fontSize: '0.88rem', color: '#e2e8f0', lineHeight: 1.5 }}>
              {cameraError}
            </p>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' }}>
              <label
                style={{
                  background: '#10b981',
                  color: '#ffffff',
                  padding: '10px 18px',
                  borderRadius: '12px',
                  fontWeight: 800,
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <Camera size={16} /> Native Camera
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleFallbackFiles}
                  style={{ display: 'none' }}
                />
              </label>
              <label
                style={{
                  background: 'rgba(255,255,255,0.15)',
                  color: '#ffffff',
                  padding: '10px 18px',
                  borderRadius: '12px',
                  fontWeight: 700,
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <ImagePlus size={16} /> Add Gallery Images
                <input
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/jpg,image/webp"
                  onChange={handleFallbackFiles}
                  style={{ display: 'none' }}
                />
              </label>
            </div>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                opacity: isInitializing ? 0.3 : 1
              }}
            />

            {/* Alignment Frame Overlay */}
            <div
              style={{
                position: 'absolute',
                width: 'min(82%, 440px)',
                aspectRatio: '210 / 297',
                maxHeight: '78%',
                border: '2px dashed rgba(52, 211, 153, 0.78)',
                borderRadius: '12px',
                boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.25)',
                pointerEvents: 'none',
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'center',
                paddingBottom: '10px'
              }}
            >
              <span
                style={{
                  background: 'rgba(2, 6, 23, 0.72)',
                  color: '#a7f3d0',
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  padding: '3px 10px',
                  borderRadius: '999px'
                }}
              >
                Align document inside frame
              </span>
            </div>

            {flashEffect && (
              <div style={{ position: 'absolute', inset: 0, background: 'rgba(255,255,255,0.7)', pointerEvents: 'none' }} />
            )}
          </>
        )}
      </div>

      {/* Bottom Capture Strip & Shutter Bar */}
      <div
        style={{
          background: 'rgba(15, 23, 42, 0.96)',
          borderTop: '1px solid rgba(255,255,255,0.12)',
          padding: '12px 16px 18px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px'
        }}
      >
        {captures.length > 0 && (
          <div style={{ display: 'flex', gap: '10px', overflowX: 'auto', paddingBottom: '4px' }}>
            {captures.map((cap, idx) => (
              <div
                key={cap.id}
                style={{
                  position: 'relative',
                  width: '62px',
                  height: '78px',
                  borderRadius: '8px',
                  overflow: 'hidden',
                  border: '1.5px solid #10b981',
                  flexShrink: 0
                }}
              >
                <img
                  src={cap.previewUrl}
                  alt={`Capture ${idx + 1}`}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none' }}
                />
                <span
                  style={{
                    position: 'absolute',
                    left: '3px',
                    bottom: '3px',
                    background: 'rgba(2, 6, 23, 0.8)',
                    color: '#fff',
                    fontSize: '0.62rem',
                    fontWeight: 800,
                    padding: '1px 5px',
                    borderRadius: '4px'
                  }}
                >
                  #{idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => handleRemoveCapture(cap.id)}
                  style={{
                    position: 'absolute',
                    top: '2px',
                    right: '2px',
                    background: 'rgba(239, 68, 68, 0.9)',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '50%',
                    width: '18px',
                    height: '18px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    padding: 0
                  }}
                >
                  <Trash2 size={10} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <label
            style={{
              background: 'rgba(255,255,255,0.1)',
              color: '#e2e8f0',
              borderRadius: '12px',
              padding: '10px 12px',
              fontSize: '0.78rem',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <ImagePlus size={16} />
            <span>Gallery</span>
            <input
              type="file"
              multiple
              accept="image/png,image/jpeg,image/jpg,image/webp"
              onChange={handleFallbackFiles}
              style={{ display: 'none' }}
            />
          </label>

          {!cameraError && (
            <button
              type="button"
              disabled={isInitializing}
              onClick={handleCaptureFrame}
              style={{
                width: '66px',
                height: '66px',
                borderRadius: '50%',
                border: '4px solid #ffffff',
                background: '#10b981',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                boxShadow: '0 0 0 4px rgba(16, 185, 129, 0.35)'
              }}
              title="Capture Page"
            >
              <Camera size={26} />
            </button>
          )}

          <button
            type="button"
            disabled={captures.length === 0}
            onClick={handleDone}
            style={{
              background: captures.length > 0 ? '#10b981' : 'rgba(255,255,255,0.12)',
              color: '#ffffff',
              border: 'none',
              borderRadius: '12px',
              padding: '10px 16px',
              fontSize: '0.82rem',
              fontWeight: 800,
              cursor: captures.length > 0 ? 'pointer' : 'not-allowed',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              opacity: captures.length > 0 ? 1 : 0.55
            }}
          >
            <Check size={16} />
            <span>Done ({captures.length})</span>
          </button>
        </div>
      </div>
    </div>
  );
}
