function combineAbortSignals(externalSignal, timeoutMs) {
    const controller = new AbortController()
    const timer = setTimeout(() => {
        try {
            controller.abort(new DOMException('Request timed out', 'TimeoutError'))
        } catch {
            controller.abort()
        }
    }, timeoutMs)

    const onExternalAbort = () => {
        clearTimeout(timer)
        controller.abort(externalSignal.reason)
    }

    if (externalSignal) {
        if (externalSignal.aborted) {
            clearTimeout(timer)
            controller.abort(externalSignal.reason)
        } else {
            externalSignal.addEventListener('abort', onExternalAbort, { once: true })
        }
    }

    return {
        signal: controller.signal,
        cleanup: () => {
            clearTimeout(timer)
            if (externalSignal) {
                externalSignal.removeEventListener('abort', onExternalAbort)
            }
        },
    }
}

/**
 * Fetch wrapper with per-category timeouts so stalled sockets after tab sleep
 * or slow upstream responses never deadlock Supabase auth locks or SSR requests.
 */
export function createResilientFetch({
    timeoutMs = 10000,
    authTimeoutMs = timeoutMs,
    uploadTimeoutMs = 60000,
    retryGetOnce = false,
} = {}) {
    return async function resilientFetch(input, init = {}) {
        const url = typeof input === 'string' ? input : input?.url || ''
        const method = (init?.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase()
        const isAuthCall = url.includes('/auth/v1/')
        const isUploadCall =
            url.includes('/storage/v1/') ||
            (typeof FormData !== 'undefined' && init?.body instanceof FormData) ||
            (typeof Blob !== 'undefined' && init?.body instanceof Blob)

        const activeTimeoutMs = isUploadCall ? uploadTimeoutMs : isAuthCall ? authTimeoutMs : timeoutMs
        const canRetry = retryGetOnce && !isAuthCall && !isUploadCall && (method === 'GET' || method === 'HEAD')

        const attempt = async () => {
            const { signal, cleanup } = combineAbortSignals(init?.signal, activeTimeoutMs)
            try {
                return await fetch(input, { ...init, signal })
            } finally {
                cleanup()
            }
        }

        try {
            return await attempt()
        } catch (err) {
            if (!canRetry || init?.signal?.aborted) throw err
            await new Promise((r) => setTimeout(r, 120))
            return await attempt()
        }
    }
}
