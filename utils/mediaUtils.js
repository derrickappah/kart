/**
 * Shared media detection, URL validation, and Cloudflare Image Resizing helpers.
 */

const TRUSTED_MEDIA_HOSTS = new Set([
  'cdn.kart.cx',
  'www.kart.cx',
  'kart.cx',
  'ldenazbzeidskjbqjxwe.supabase.co',
  'lh3.googleusercontent.com',
  'api.dicebear.com',
  'images.unsplash.com',
]);

export function isAudioUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('http')) return false;
  if (/[?&]dur=\d+/i.test(url)) return true;
  const clean = url.split('?')[0].toLowerCase();
  if (clean.includes('/voice_') || clean.includes('/audio_') || clean.includes('voice-') || clean.includes('audio-')) {
    return true;
  }
  return /\.(mp3|wav|m4a|aac|opus|weba|oga|caf|flac)$/i.test(clean);
}

export function isVideoUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('http')) return false;
  if (isAudioUrl(url)) return false;
  const clean = url.split('?')[0].toLowerCase();
  return /\.(mp4|webm|mov|m4v|3gp|mkv|avi|ogv)$/i.test(clean);
}

export function isImageUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('http')) return false;
  const clean = url.split('?')[0].toLowerCase();
  return /\.(jpg|jpeg|png|gif|webp|svg|bmp|heic|heif|avif)$/i.test(clean);
}

export function isTrustedMediaUrl(url) {
  if (typeof url !== 'string' || !url) return false;
  if (url.startsWith('/')) return true;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    if (TRUSTED_MEDIA_HOSTS.has(parsed.hostname)) return true;
    return parsed.hostname.endsWith('.r2.dev') || parsed.hostname.endsWith('.r2.cloudflarestorage.com');
  } catch {
    return false;
  }
}

export function getOptimizedImageUrl(url, variant = 'card') {
  if (!url || typeof url !== 'string') return url;
  if (url.startsWith('/') || url.startsWith('data:')) return url;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'cdn.kart.cx') {
      return url;
    }
    const preset =
      variant === 'detail'
        ? { width: 1200, format: 'webp', quality: 82 }
        : variant === 'avatar'
          ? { width: 256, format: 'webp', quality: 78 }
          : { width: 480, format: 'webp', quality: 75 };

    parsed.searchParams.set('width', String(preset.width));
    parsed.searchParams.set('format', preset.format);
    parsed.searchParams.set('quality', String(preset.quality));
    return parsed.toString();
  } catch {
    return url;
  }
}

export function getMessageSnippet(content) {
  if (!content) return 'No messages yet';
  if (typeof content !== 'string') return String(content);
  const raw = content.trim();
  if (!raw) return 'No messages yet';

  if (raw.startsWith('[REPLY:')) {
    const closingIdx = raw.indexOf(']');
    if (closingIdx > 0) {
      return getMessageSnippet(raw.slice(closingIdx + 1).trim());
    }
  }
  if (raw.startsWith('[VOICE:')) return '🎤 Voice message';
  if (raw.startsWith('[IMAGE:')) return '📷 Photo';
  if (raw.startsWith('[PRODUCT:')) {
    const closingIdx = raw.indexOf(']');
    if (closingIdx > 0) {
      const parts = raw.slice('[PRODUCT:'.length, closingIdx).split('|');
      const rawTitle = parts[2]?.trim() || '';
      let title = rawTitle;
      try {
        title = decodeURIComponent(rawTitle.replace(/\+/g, '%20'));
      } catch {}
      const caption = raw.slice(closingIdx + 1).trim();
      if (title) {
        return caption ? `🛍️ ${title}: ${caption}` : `🛍️ ${title}`;
      }
    }
    return '🛍️ Product';
  }

  if (raw.startsWith('http')) {
    if (isAudioUrl(raw)) return '🎤 Voice message';
    if (isVideoUrl(raw)) return '🎥 Video';
    if (isImageUrl(raw)) return '📷 Photo';
    if (raw.includes('chat-attachments') || raw.includes('storage') || raw.includes('cdn.kart.cx')) {
      return '📎 Attachment';
    }
  }

  return raw;
}
