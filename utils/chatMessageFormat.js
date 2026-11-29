import { isAudioUrl, isImageUrl, isVideoUrl, isTrustedMediaUrl } from './mediaUtils';

/**
 * 1:1 wire-compatible chat message encoder/decoder matching Android's KartFormatters.kt.
 * Supports:
 *   - [REPLY:<id>|<urlEncodedSender>|<urlEncodedSnippet>]\n<body>
 *   - [PRODUCT:<id>|<price>|<urlEncodedTitle>|<urlEncodedImage>]\n<caption>
 *   - [VOICE:<url>|<durationSeconds>] and raw audio URLs (with optional ?dur=...)
 *   - [IMAGE:<url>] and raw image URLs
 */

function safeDecodeURIComponent(str) {
  if (typeof str !== 'string') return '';
  try {
    // Java's URLEncoder encodes spaces as '+'
    return decodeURIComponent(str.replace(/\+/g, '%20'));
  } catch {
    return str;
  }
}

export function extractMessageVoice(content) {
  if (typeof content !== 'string') return null;
  const trimmed = content.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('[VOICE:') && trimmed.endsWith(']')) {
    const inner = trimmed.slice('[VOICE:'.length, -1).trim();
    const pipeIdx = inner.indexOf('|');
    const url = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
    const rawDur = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : '';
    const parsedDur = Number.parseInt(rawDur, 10);
    const durationSeconds = Number.isFinite(parsedDur) ? Math.max(0, Math.min(600, parsedDur)) : 0;
    if (url && isTrustedMediaUrl(url)) {
      return { url, durationSeconds };
    }
    return null;
  }

  if (isAudioUrl(trimmed)) {
    let durationSeconds = 0;
    try {
      const u = new URL(trimmed);
      const qDur = Number.parseFloat(u.searchParams.get('dur') || '0');
      if (Number.isFinite(qDur) && qDur > 0) {
        durationSeconds = Math.round(qDur);
      }
    } catch {
      // ignore URL parse error
    }
    return { url: trimmed, durationSeconds };
  }

  return null;
}

export function extractMessageImageUrl(content) {
  if (typeof content !== 'string') return null;
  const trimmed = content.trim();
  if (!trimmed) return null;
  if (extractMessageVoice(trimmed)) return null;

  if (trimmed.startsWith('[IMAGE:') && trimmed.endsWith(']')) {
    const url = trimmed.slice('[IMAGE:'.length, -1).trim();
    return isTrustedMediaUrl(url) ? url : null;
  }

  if (isImageUrl(trimmed)) {
    return trimmed;
  }

  return null;
}

export function encodeMessageProduct(product, caption = '') {
  if (!product?.id || !product?.title) return (caption || '').trim();
  const safeId = String(product.id).trim().replace(/[|\]]/g, '');
  const price = Number.parseFloat(product.price) || 0;
  const encodedTitle = encodeURIComponent(String(product.title).trim());
  const rawImage = product.images?.[0] || product.image_url || '';
  const safeImage = isTrustedMediaUrl(rawImage) ? rawImage : '';
  const encodedImage = encodeURIComponent(safeImage);
  const header = `[PRODUCT:${safeId}|${price}|${encodedTitle}|${encodedImage}]`;
  const trimmedCaption = String(caption || '').trim();
  return trimmedCaption ? `${header}\n${trimmedCaption}` : header;
}

export function extractMessageProduct(content) {
  if (typeof content !== 'string') return null;
  const trimmed = content.trim();
  if (!trimmed.startsWith('[PRODUCT:')) return null;
  const closingIdx = trimmed.indexOf(']');
  if (closingIdx <= '[PRODUCT:'.length) return null;

  const inner = trimmed.slice('[PRODUCT:'.length, closingIdx);
  const parts = inner.split('|');
  if (parts.length < 3) return null;

  const productId = parts[0].trim();
  const price = Number.parseFloat(parts[1].trim());
  if (!productId || !Number.isFinite(price)) return null;

  const title = safeDecodeURIComponent(parts[2].trim());
  if (!title) return null;

  const rawImage = parts.length >= 4 ? parts.slice(3).join('|').trim() : '';
  const decodedImage = rawImage ? safeDecodeURIComponent(rawImage) : '';
  const imageUrl = decodedImage && isTrustedMediaUrl(decodedImage) ? decodedImage : null;
  const caption = trimmed.slice(closingIdx + 1).trim();

  return {
    productId,
    title,
    price,
    imageUrl,
    caption,
  };
}

export function encodeMessageReply(replyToId, senderName, snippet, body) {
  const safeId = String(replyToId || '').trim().replace(/[|\]]/g, '');
  const encodedSender = encodeURIComponent(String(senderName || 'Message').trim().slice(0, 60));
  const encodedSnippet = encodeURIComponent(
    String(snippet || 'Message').trim().replace(/\s+/g, ' ').slice(0, 140)
  );
  const header = `[REPLY:${safeId}|${encodedSender}|${encodedSnippet}]`;
  const trimmedBody = String(body || '').trim();
  return trimmedBody ? `${header}\n${trimmedBody}` : header;
}

export function extractMessageReply(content) {
  if (typeof content !== 'string') return null;
  const trimmed = content.trim();
  if (!trimmed.startsWith('[REPLY:')) return null;
  const closingIdx = trimmed.indexOf(']');
  if (closingIdx <= '[REPLY:'.length) return null;

  const inner = trimmed.slice('[REPLY:'.length, closingIdx);
  const firstPipe = inner.indexOf('|');
  if (firstPipe < 0) return null;
  const secondPipe = inner.indexOf('|', firstPipe + 1);
  if (secondPipe < 0) return null;

  const replyToId = inner.slice(0, firstPipe).trim();
  const senderName = safeDecodeURIComponent(inner.slice(firstPipe + 1, secondPipe).trim());
  const snippet = safeDecodeURIComponent(inner.slice(secondPipe + 1).trim());
  const body = trimmed.slice(closingIdx + 1).trim();

  if (!senderName && !snippet) return null;

  return {
    replyToId,
    senderName: senderName || 'Message',
    snippet: snippet || 'Message',
    body,
  };
}

export function getStructuredMessageSnippet(content) {
  if (!content) return 'No messages yet';
  if (typeof content !== 'string') return String(content);
  const raw = content.trim();
  if (!raw) return 'No messages yet';

  const reply = extractMessageReply(raw);
  if (reply) {
    return getStructuredMessageSnippet(reply.body);
  }

  if (extractMessageVoice(raw) || raw.startsWith('[VOICE:')) return '🎤 Voice message';
  if (extractMessageImageUrl(raw) || raw.startsWith('[IMAGE:')) return '📷 Photo';

  const product = extractMessageProduct(raw);
  if (product) {
    return product.caption ? `🛍️ ${product.title}: ${product.caption}` : `🛍️ ${product.title}`;
  }
  if (raw.startsWith('[PRODUCT:')) return '🛍️ Product';

  if (raw.startsWith('http')) {
    if (isVideoUrl(raw)) return '🎥 Video';
    if (raw.includes('chat-attachments') || raw.includes('storage') || raw.includes('cdn.kart.cx')) {
      return '📎 Attachment';
    }
  }

  return raw;
}
