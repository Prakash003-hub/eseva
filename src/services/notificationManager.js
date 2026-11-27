// Notification Manager for Subi e-Sevai
// Dedicated to tracking and alerting for new Job Openings (Chrome Push & Web Notifications)

const STORAGE_KEY = 'subi_seen_records';
const NOTIFICATION_PERMISSION_KEY = 'subi_push_enabled';

export function getSeenState() {
  if (typeof window === 'undefined') return { jobs: [] };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { jobs: [], initialized: false };
    const parsed = JSON.parse(raw);
    return {
      jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
      initialized: !!parsed.initialized
    };
  } catch (err) {
    console.error('[NotificationManager] Error reading storage:', err);
    return { jobs: [], initialized: false };
  }
}

export function saveSeenState(state) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      jobs: state.jobs || [],
      initialized: true,
      lastUpdated: Date.now()
    }));
  } catch (err) {
    console.error('[NotificationManager] Error saving storage:', err);
  }
}

function formatNotificationDate(rawDate) {
  if (!rawDate) return 'Recently';
  try {
    const d = new Date(rawDate);
    if (isNaN(d.getTime())) return String(rawDate);
    const now = new Date();
    const diffMs = now - d;
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(diffHours / 24);

    if (diffHours < 1 && diffHours >= 0) return 'Just now';
    if (diffHours < 24 && diffHours > 0) return `${diffHours}h ago`;
    if (diffDays === 1) return 'Yesterday';
    if (diffDays > 1 && diffDays < 7) return `${diffDays}d ago`;

    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch (e) {
    return String(rawDate);
  }
}

// Computes unread counts and formats a dedicated feed of Job Notifications
export function computeNotifications(posts = [], forms = [], jobs = [], announcements = []) {
  const seen = getSeenState();

  // If this is the user's first visit, initialize seen state to avoid overwhelming them,
  // but leave the latest 1 job as a "New" sample
  if (!seen.initialized) {
    const jobIds = jobs.map(j => String(j.id || j.title));
    const initSeen = {
      jobs: jobIds.slice(1),
      initialized: true
    };
    saveSeenState(initSeen);
    return computeNotifications(posts, forms, jobs, announcements);
  }

  const seenJobs = new Set(seen.jobs);
  const notifications = [];

  // ONLY Job Alerts are tracked and included as notifications
  jobs.forEach(j => {
    const key = String(j.id || j.title);
    const isNew = !seenJobs.has(key);
    notifications.push({
      id: `job_${key}`,
      rawId: j.id,
      category: 'jobs',
      categoryLabel: 'Job Alert',
      categoryBadge: '💼 Job Alert',
      title: j.title || 'New Vacancy Announcement',
      description: j.description || j.short_desc || `Recruitment: ${j.title}`,
      date: formatNotificationDate(j.created_at || j.date || j.start_date),
      startDate: j.start_date || '',
      endDate: j.end_date || '',
      applyUrl: j.apply_url || '',
      buttonName: j.button_name || 'Apply',
      isNew,
      actionTab: 'jobs',
      linkUrl: `/user?tab=jobs&jobId=${j.id}`
    });
  });

  // Sort: Newest / Unread items first
  notifications.sort((a, b) => (b.isNew ? 1 : 0) - (a.isNew ? 1 : 0));

  const unreadJobs = notifications.filter(n => n.isNew).length;
  const unreadCounts = {
    home: 0,
    apply: 0,
    jobs: unreadJobs,
    announcements: 0,
    total: unreadJobs
  };

  return { notifications, unreadCounts };
}

// Mark all items of a particular category as seen
export function markCategorySeen(category, items = []) {
  const seen = getSeenState();
  const existing = new Set(seen.jobs || []);
  items.forEach(it => {
    const k = String(it.id || it.title || it.rawId);
    if (k) existing.add(k);
  });

  seen.jobs = Array.from(existing);
  saveSeenState(seen);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('subi-notifications-updated'));
  }
}

// Mark all items as seen
export function markAllSeen(posts = [], forms = [], jobs = [], announcements = []) {
  saveSeenState({
    jobs: jobs.map(j => String(j.id || j.title)),
    initialized: true
  });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('subi-notifications-updated'));
  }
}

// Request Native Web Push / Chrome Browser Notification Permission
export async function requestMobileNotificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      localStorage.setItem(NOTIFICATION_PERMISSION_KEY, 'true');
      sendDeviceNotification(
        '💼 Job Alerts Activated! (Chrome Alerts)',
        'You will now receive instant Chrome notifications whenever new government and technical jobs are posted.',
        '/user?tab=jobs'
      );
    }
    return permission;
  } catch (err) {
    console.error('[NotificationManager] Permission error:', err);
    return 'denied';
  }
}

// Check if device push notifications are enabled
export function isMobileNotificationEnabled() {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  return Notification.permission === 'granted';
}

// Send native mobile device / Chrome browser notification
export function sendDeviceNotification(title, body, url = '/user?tab=jobs') {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    const targetUrl = url || '/user?tab=jobs';
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.ready.then(reg => {
        reg.showNotification(title, {
          body,
          icon: '/whatsbro_logo.png',
          badge: '/favicon.png',
          vibrate: [200, 100, 200],
          tag: 'subi-job-alert',
          renotify: true,
          data: { url: targetUrl }
        });
      }).catch(() => {
        const notif = new Notification(title, {
          body,
          icon: '/whatsbro_logo.png',
          tag: 'subi-job-alert'
        });
        notif.onclick = () => {
          window.focus();
          window.location.href = targetUrl;
        };
      });
    } else {
      const notif = new Notification(title, {
        body,
        icon: '/whatsbro_logo.png',
        tag: 'subi-job-alert'
      });
      notif.onclick = () => {
        window.focus();
        window.location.href = targetUrl;
      };
    }
  } catch (err) {
    console.warn('[NotificationManager] Native notification error:', err);
  }
}

// Play notification sound
export function playNotificationSound() {
  if (typeof window === 'undefined') return;
  try {
    const audio = new Audio('/click-sound.wav');
    audio.volume = 0.5;
    audio.play().catch(() => {});
  } catch (err) {
    // Audio autoplay might be blocked
  }
}
