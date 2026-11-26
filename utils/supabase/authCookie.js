export function readSessionFromAuthCookies() {
    if (typeof document === 'undefined' || !document.cookie) return null
    try {
        const chunksByKey = new Map()
        for (const entry of document.cookie.split(';')) {
            const eqIdx = entry.indexOf('=')
            if (eqIdx === -1) continue
            const name = entry.slice(0, eqIdx).trim()
            const match = name.match(/^(sb-[^=]+-auth-token)(?:\.(\d+))?$/)
            if (!match) continue
            const baseKey = match[1]
            const chunkIdx = match[2] !== undefined ? Number(match[2]) : -1
            const rawVal = entry.slice(eqIdx + 1).trim()
            const val = rawVal ? decodeURIComponent(rawVal) : ''
            if (!chunksByKey.has(baseKey)) chunksByKey.set(baseKey, [])
            chunksByKey.get(baseKey).push({ idx: chunkIdx, val })
        }

        for (const parts of chunksByKey.values()) {
            parts.sort((a, b) => a.idx - b.idx)
            const combined = parts.map((p) => p.val).join('')
            if (!combined) continue
            let jsonStr = combined
            if (combined.startsWith('base64-')) {
                const b64 = combined.slice(7).replace(/-/g, '+').replace(/_/g, '/')
                const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
                const binary = atob(padded)
                const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
                jsonStr = new TextDecoder().decode(bytes)
            }
            const parsed = JSON.parse(jsonStr)
            if (parsed && typeof parsed === 'object') return parsed
        }
    } catch {
        // Ignore malformed cookies
    }
    return null
}

export function readAccessTokenFromAuthCookies() {
    return readSessionFromAuthCookies()?.access_token || null
}

export function readUserIdFromAuthCookies() {
    const parsed = readSessionFromAuthCookies()
    if (!parsed) return null
    if (parsed.user?.id) return String(parsed.user.id)
    if (typeof parsed.access_token === 'string') {
        try {
            const payloadPart = parsed.access_token.split('.')[1]
            if (!payloadPart) return null
            const b64 = payloadPart.replace(/-/g, '+').replace(/_/g, '/')
            const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
            const payload = JSON.parse(atob(padded))
            if (payload?.sub) return String(payload.sub)
        } catch {
            return null
        }
    }
    return null
}

export function clearSupabaseAuthCookies() {
    if (typeof document === 'undefined' || !document.cookie) return
    const isHttps = typeof window !== 'undefined' && window.location?.protocol === 'https:'
    for (const entry of document.cookie.split(';')) {
        const eqIdx = entry.indexOf('=')
        const name = (eqIdx === -1 ? entry : entry.slice(0, eqIdx)).trim()
        if (!name || !/^sb-.*-auth-token/.test(name)) continue
        document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax`
        if (isHttps) {
            document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax; Secure`
        }
    }
}
