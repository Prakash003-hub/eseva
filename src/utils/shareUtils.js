/**
 * Centralized WhatsApp Share Content Builder
 * Supports section-specific share headers/content (job, info, form, post, print, more),
 * per-item custom share text, and the join/contact footer.
 */

export const DEFAULT_SHARE_FOOTER = [
  '📢 வேலைவாய்ப்பு செய்திகள் மற்றும் முக்கிய தகவல்களை உடனுக்குடன் தெரிந்துகொள்ள எங்கள் WhatsApp குழுவில் இணையுங்கள்! 👇',
  'https://tinyurl.com/subiwhatsapp',
  'தொடர்புக்கு : https://tinyurl.com/msgsubiwhatsapp'
].join('\n');

export const DEFAULT_SECTION_SHARE_CONTENTS = {
  job: '💼 *வேலைவாய்ப்பு தகவல் (Job Alert)*',
  info: '📢 *அரசு தகவல் & வழிகாட்டுதல் (Info Hub)*',
  form: '📄 *ஆன்லைன் விண்ணப்ப சேவை (Apply Online)*',
  post: '✨ *புதிய சேவை அறிவிப்பு (Service Update)*',
  print: '🖨️ *ஆன்லைன் பிரிண்ட் & ஆவண சேவை (Symbol Print)*',
  more: '🛒 *சுபி இ-சேவை & கூடுதல் சேவைகள்*'
};

export function resolveShareAbsoluteUrl(url = '') {
  if (!url) {
    return typeof window !== 'undefined' ? window.location.origin : '';
  }
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  if (typeof window !== 'undefined') {
    const path = url.startsWith('/') ? url : `/${url}`;
    return `${window.location.protocol}//${window.location.host}${path}`;
  }
  return url;
}

export function buildWhatsAppShareMessage({
  title = '',
  text = '',
  url = '',
  type = 'more',
  customShare = '',
  systemSettings = {}
}) {
  const safeType = DEFAULT_SECTION_SHARE_CONTENTS[type] ? type : 'more';
  const sectionSettingKey = `share_${safeType}_content`;
  const rawSectionContent = systemSettings?.[sectionSettingKey];
  const sectionHeader =
    rawSectionContent !== undefined && rawSectionContent !== null && String(rawSectionContent).trim() !== ''
      ? String(rawSectionContent).trim()
      : DEFAULT_SECTION_SHARE_CONTENTS[safeType];

  const footerSetting = systemSettings?.share_footer_text;
  const footer =
    footerSetting !== undefined && footerSetting !== null && String(footerSetting).trim() !== ''
      ? String(footerSetting).trim()
      : DEFAULT_SHARE_FOOTER;

  const absoluteUrl = resolveShareAbsoluteUrl(url);
  const customBody = String(customShare || '').trim();
  const bodyBlock = customBody
    ? customBody
    : [title ? `*${String(title).trim()}*` : '', String(text || '').trim()].filter(Boolean).join('\n');

  const parts = [];
  if (sectionHeader) parts.push(sectionHeader);
  if (bodyBlock) parts.push(bodyBlock);
  if (absoluteUrl) parts.push(`Apply/View here: ${absoluteUrl}`);

  const baseMessage = parts.join('\n\n');
  if (footer && !baseMessage.includes('tinyurl.com/subiwhatsapp')) {
    return baseMessage ? `${baseMessage}\n\n${footer}` : footer;
  }
  return baseMessage || footer;
}

export function openWhatsAppShare(options) {
  const message = buildWhatsAppShareMessage(options);
  const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
  if (typeof window !== 'undefined') {
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  }
  return message;
}
