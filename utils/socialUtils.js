/**
 * Utility functions for normalizing, validating, and building canonical URLs
 * for social media handles (Snapchat, Instagram).
 */

const SNAPCHAT_SHORT_LINK_REGEX = /^https?:\/\/(?:t\.snapchat\.com|(?:www\.)?snapchat\.com\/t)\/[A-Za-z0-9_-]+\/?(?:\?.*)?$/i;

/**
 * Extracts and normalizes a Snapchat username from raw user input.
 * Handles leading/trailing whitespace, leading '@', uppercase characters,
 * and pasted snapchat.com profile/add URLs.
 *
 * Returns an empty string for empty input or opaque t.snapchat.com short links
 * (use `getSnapchatUrl` directly when building hrefs so short links still work).
 *
 * @param {string|null|undefined} input
 * @returns {string}
 */
export function normalizeSnapchatHandle(input) {
    if (!input || typeof input !== 'string') return '';

    let value = input.trim();
    if (!value) return '';

    // Opaque Snapchat short share links don't contain a parseable username
    if (SNAPCHAT_SHORT_LINK_REGEX.test(value)) {
        return '';
    }

    // Strip full or partial snapchat.com URLs:
    // e.g. https://www.snapchat.com/add/username?share_id=...
    //      https://snapchat.com/@username/
    //      snapchat.com/add/username
    const urlMatch = value.match(/(?:https?:\/\/)?(?:www\.)?snapchat\.com\/(?:add\/|@)([^/?#\s]+)/i);
    if (urlMatch && urlMatch[1]) {
        value = urlMatch[1];
    }

    // Strip any query string, fragment, trailing slashes, and leading '@'
    value = value
        .split(/[?#]/)[0]
        .replace(/^@+/, '')
        .replace(/\/+$/, '')
        .trim()
        .toLowerCase();

    return value;
}

/**
 * Validates whether a raw Snapchat input normalizes to a valid Snapchat username
 * (3-15 chars: lowercase letters, numbers, '.', '_', '-') or a valid t.snapchat.com share link.
 *
 * @param {string|null|undefined} input
 * @returns {boolean}
 */
export function isValidSnapchatHandle(input) {
    if (!input || typeof input !== 'string') return false;
    const trimmed = input.trim();
    if (!trimmed) return false;
    if (SNAPCHAT_SHORT_LINK_REGEX.test(trimmed)) return true;

    const handle = normalizeSnapchatHandle(trimmed);
    return /^[a-z0-9._-]{3,15}$/.test(handle);
}

/**
 * Builds the canonical Snapchat Add Friend deep link URL.
 * Uses https://www.snapchat.com/add/<lowercase-username> so Android App Links
 * and iOS Universal Links route cleanly inside the Snapchat app without
 * hitting "Something went wrong" from spaces, uppercase chars, or apex redirects.
 *
 * @param {string|null|undefined} input
 * @returns {string}
 */
export function getSnapchatUrl(input) {
    if (!input || typeof input !== 'string') return '';
    const trimmed = input.trim();
    if (!trimmed) return '';

    if (SNAPCHAT_SHORT_LINK_REGEX.test(trimmed)) {
        return trimmed;
    }

    const handle = normalizeSnapchatHandle(trimmed);
    if (!handle || !/^[a-z0-9._-]{3,15}$/.test(handle)) return '';

    return `https://www.snapchat.com/add/${encodeURIComponent(handle)}`;
}

/**
 * Extracts and normalizes an Instagram username from raw user input.
 * Handles leading/trailing whitespace, leading '@', uppercase characters,
 * and pasted instagram.com URLs.
 *
 * @param {string|null|undefined} input
 * @returns {string}
 */
export function normalizeInstagramHandle(input) {
    if (!input || typeof input !== 'string') return '';

    let value = input.trim();
    if (!value) return '';

    const urlMatch = value.match(/(?:https?:\/\/)?(?:www\.)?instagram\.com\/([^/?#\s]+)/i);
    if (urlMatch && urlMatch[1]) {
        value = urlMatch[1];
    }

    value = value
        .split(/[?#]/)[0]
        .replace(/^@+/, '')
        .replace(/\/+$/, '')
        .trim()
        .toLowerCase();

    return value;
}

/**
 * Validates whether a raw Instagram input normalizes to a valid Instagram username
 * (1-30 chars: lowercase letters, numbers, '.', '_').
 *
 * @param {string|null|undefined} input
 * @returns {boolean}
 */
export function isValidInstagramHandle(input) {
    const handle = normalizeInstagramHandle(input);
    return /^[a-z0-9._]{1,30}$/.test(handle);
}

/**
 * Builds the canonical Instagram profile URL.
 *
 * @param {string|null|undefined} input
 * @returns {string}
 */
export function getInstagramUrl(input) {
    const handle = normalizeInstagramHandle(input);
    if (!handle || !/^[a-z0-9._]{1,30}$/.test(handle)) return '';

    return `https://www.instagram.com/${encodeURIComponent(handle)}/`;
}
