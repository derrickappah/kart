package cx.kart.app.data.network

import com.google.firebase.appcheck.FirebaseAppCheck
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.tasks.await
import okhttp3.Interceptor
import okhttp3.Response
import java.util.UUID

/**
 * Attaches Play Integrity backed Firebase App Check tokens on high-value routes
 * and supplies automatic Idempotency-Key headers on financial POST requests when omitted.
 */
class AppCheckInterceptor(
    private val appCheck: FirebaseAppCheck = FirebaseAppCheck.getInstance()
) : Interceptor {

    private val protectedPrefixes = listOf(
        "/api/auth/",
        "/api/orders/create",
        "/api/orders/pay-with-wallet",
        "/api/paystack/initiate",
        "/api/wallet/deposit",
        "/api/wallet/withdraw",
        "/api/promotions/create",
        "/api/subscriptions/create"
    )

    override fun intercept(chain: Interceptor.Chain): Response {
        val original = chain.request()
        val path = original.url.encodedPath
        val requiresAppCheck = protectedPrefixes.any { path.startsWith(it) }

        val builder = original.newBuilder()

        if (requiresAppCheck) {
            val token = runCatching {
                runBlocking {
                    appCheck.getAppCheckToken(false).await().token
                }
            }.getOrNull()

            if (!token.isNullOrBlank()) {
                builder.header("X-Firebase-AppCheck", token)
            }
        }

        if ("POST".equals(original.method, ignoreCase = true) &&
            requiresAppCheck &&
            original.header("Idempotency-Key").isNullOrBlank()
        ) {
            builder.header("Idempotency-Key", UUID.randomUUID().toString())
        }

        return chain.proceed(builder.build())
    }
}
