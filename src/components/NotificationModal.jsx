import React, { useState } from 'react';
import {
  Bell,
  X,
  CheckCircle,
  Briefcase,
  ChevronRight,
  CheckCheck,
  Calendar,
  Sparkles
} from 'lucide-react';
import {
  requestMobileNotificationPermission,
  isMobileNotificationEnabled
} from '../services/notificationManager';

export default function NotificationModal({
  isOpen,
  onClose,
  notifications = [],
  unreadCounts = { total: 0 },
  onSelectNotification,
  onMarkAllAsRead
}) {
  const [permissionStatus, setPermissionStatus] = useState(() => (
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  ));

  if (!isOpen) return null;

  const handleEnablePush = async () => {
    const res = await requestMobileNotificationPermission();
    setPermissionStatus(res);
  };

  return (
    <div
      className="modal-overlay"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.6)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-start',
        zIndex: 999999,
        padding: '16px',
        paddingTop: '28px'
      }}
      onClick={onClose}
    >
      <div
        className="premium-card notification-center-modal"
        style={{
          backgroundColor: '#ffffff',
          borderRadius: '20px',
          width: '100%',
          maxWidth: '480px',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)',
          overflow: 'hidden',
          animation: 'slideUpFade 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards',
          border: '1.5px solid rgba(4, 120, 87, 0.2)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header - Dedicated to Job Alerts */}
        <div
          style={{
            padding: '16px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'linear-gradient(135deg, #075e54 0%, #128c7e 100%)',
            color: 'white'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '12px',
                background: 'rgba(255, 255, 255, 0.2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
                flexShrink: 0
              }}
            >
              <Briefcase size={20} color="white" />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.02rem', fontWeight: '800', color: 'white', letterSpacing: '0.01em' }}>
                வேலைவாய்ப்பு அறிவிப்புகள் (Job Alerts)
              </h3>
              <p style={{ margin: '3px 0 0 0', fontSize: '0.74rem', color: '#86efac', fontWeight: '600' }}>
                {unreadCounts.total > 0 ? `${unreadCounts.total} புதிய வேலைவாய்ப்புகள் (New Vacancies)` : 'All caught up! Latest recruitment updates'}
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {unreadCounts.total > 0 && (
              <button
                onClick={onMarkAllAsRead}
                title="Mark all as read"
                style={{
                  background: 'rgba(255, 255, 255, 0.2)',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '6px 10px',
                  color: 'white',
                  fontSize: '0.72rem',
                  fontWeight: '700',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                <CheckCheck size={14} /> Read All
              </button>
            )}
            <button
              onClick={onClose}
              title="Close"
              style={{
                background: 'rgba(255, 255, 255, 0.2)',
                border: 'none',
                borderRadius: '50%',
                width: '32px',
                height: '32px',
                color: 'white',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 0
              }}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Chrome Push Notifications Banner */}
        {permissionStatus !== 'granted' && permissionStatus !== 'unsupported' ? (
          <div
            style={{
              padding: '12px 18px',
              background: '#ecfdf5',
              borderBottom: '1.5px solid #a7f3d0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
              <div
                style={{
                  width: '30px',
                  height: '30px',
                  borderRadius: '50%',
                  background: '#dcfce7',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <Bell size={16} color="#047857" />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '0.80rem', color: '#065f46', fontWeight: '800' }}>
                  Enable Chrome Job Notifications
                </div>
                <div style={{ fontSize: '0.70rem', color: '#047857', opacity: 0.9 }}>
                  புதிய வேலைவாய்ப்புகள் வந்தவுடன் Chrome Alert பெறவும்
                </div>
              </div>
            </div>
            <button
              onClick={handleEnablePush}
              style={{
                background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                color: 'white',
                border: 'none',
                borderRadius: '8px',
                padding: '7px 12px',
                fontSize: '0.75rem',
                fontWeight: '800',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                boxShadow: '0 2px 6px rgba(4, 120, 87, 0.25)',
                flexShrink: 0
              }}
            >
              Turn On
            </button>
          </div>
        ) : permissionStatus === 'granted' ? (
          <div
            style={{
              padding: '7px 18px',
              background: '#f8fafc',
              borderBottom: '1px solid #f1f5f9',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '0.72rem',
              color: '#059669',
              fontWeight: '700'
            }}
          >
            <CheckCircle size={14} color="#059669" />
            <span>Chrome Notifications Active (New job alerts sent directly to your device)</span>
          </div>
        ) : null}

        {/* Notification List Body (Jobs Only, Clean Card UI - No Nav Bar Appearance) */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            backgroundColor: '#f8fafc'
          }}
        >
          {notifications.length === 0 ? (
            <div
              style={{
                padding: '48px 20px',
                textAlign: 'center',
                color: '#94a3b8',
                background: '#ffffff',
                borderRadius: '16px',
                border: '1px dashed #cbd5e1'
              }}
            >
              <div
                style={{
                  width: '56px',
                  height: '56px',
                  borderRadius: '50%',
                  background: '#f0fdf4',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 14px'
                }}
              >
                <Briefcase size={28} style={{ color: '#10b981' }} />
              </div>
              <h4 style={{ margin: 0, fontSize: '0.96rem', fontWeight: '800', color: '#1e293b' }}>
                தற்போது புதிய வேலைவாய்ப்புகள் இல்லை
              </h4>
              <p style={{ margin: '6px 0 0', fontSize: '0.78rem', color: '#64748b' }}>
                புதிய அரசு & தனியார் வேலைவாய்ப்புகள் அறிவிக்கப்பட்டதும் இங்கே தோன்றும் மற்றும் Chrome Notification மூலம் உடனடியாக தெரிவிக்கப்படும்!
              </p>
            </div>
          ) : (
            notifications.map((item) => (
              <div
                key={item.id}
                onClick={() => onSelectNotification(item)}
                style={{
                  background: item.isNew ? '#ffffff' : '#ffffff',
                  border: item.isNew ? '1.5px solid #10b981' : '1px solid #e2e8f0',
                  borderRadius: '14px',
                  padding: '14px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  cursor: 'pointer',
                  transition: 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
                  position: 'relative',
                  boxShadow: item.isNew ? '0 4px 12px rgba(16, 185, 129, 0.12)' : '0 2px 4px rgba(0,0,0,0.03)'
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.transform = 'translateY(-2px)';
                  e.currentTarget.style.boxShadow = '0 8px 20px rgba(0,0,0,0.08)';
                  e.currentTarget.style.borderColor = '#047857';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.boxShadow = item.isNew ? '0 4px 12px rgba(16, 185, 129, 0.12)' : '0 2px 4px rgba(0,0,0,0.03)';
                  e.currentTarget.style.borderColor = item.isNew ? '#10b981' : '#e2e8f0';
                }}
              >
                {/* Top Row: Category Badge & Date */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span
                      style={{
                        fontSize: '0.68rem',
                        fontWeight: '800',
                        padding: '2px 8px',
                        borderRadius: '6px',
                        background: '#dcfce7',
                        color: '#065f46',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                    >
                      <Briefcase size={12} color="#047857" />
                      வேலைவாய்ப்பு (Job Alert)
                    </span>
                    {item.isNew && (
                      <span
                        style={{
                          fontSize: '0.62rem',
                          fontWeight: '900',
                          padding: '2px 6px',
                          borderRadius: '6px',
                          background: '#ef4444',
                          color: 'white',
                          boxShadow: '0 2px 6px rgba(239, 68, 68, 0.35)'
                        }}
                      >
                        NEW
                      </span>
                    )}
                  </div>

                  <span style={{ fontSize: '0.70rem', color: '#94a3b8', fontWeight: '600' }}>
                    {item.date}
                  </span>
                </div>

                {/* Job Title */}
                <h4
                  style={{
                    margin: 0,
                    fontSize: '0.92rem',
                    fontWeight: '800',
                    color: '#0f172a',
                    lineHeight: '1.35'
                  }}
                >
                  {item.title}
                </h4>

                {/* Job Short Description */}
                {item.description && (
                  <p
                    style={{
                      margin: 0,
                      fontSize: '0.76rem',
                      color: '#475569',
                      lineHeight: '1.4',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden'
                    }}
                  >
                    {item.description}
                  </p>
                )}

                {/* Bottom Row: Last Date & Action Link */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginTop: '2px',
                    paddingTop: '8px',
                    borderTop: '1px solid #f1f5f9'
                  }}
                >
                  {item.endDate ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', color: '#d97706', fontWeight: '700' }}>
                      <Calendar size={13} />
                      <span>கடைசி நாள்: {item.endDate}</span>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', color: '#059669', fontWeight: '700' }}>
                      <Sparkles size={13} />
                      <span>ஆன்லைனில் விண்ணப்பிக்கலாம்</span>
                    </div>
                  )}

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '0.74rem',
                      fontWeight: '800',
                      color: '#047857'
                    }}
                  >
                    <span>விவரம் பார்க்க (View Job)</span>
                    <ChevronRight size={15} />
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Bottom Footer Note */}
        <div
          style={{
            padding: '11px 16px',
            borderTop: '1px solid #f1f5f9',
            background: '#ffffff',
            fontSize: '0.74rem',
            color: '#64748b',
            textAlign: 'center',
            fontWeight: '600'
          }}
        >
          💡 வேலைவாய்ப்பின் தகுதி மற்றும் கல்வி விவரங்களை காண கிளிக் செய்யவும்
        </div>
      </div>
    </div>
  );
}
