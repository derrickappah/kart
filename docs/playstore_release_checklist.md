# Google Play Store Release Checklist — KART (`kart.cx`)

This checklist documents the release configuration, Play Console declarations, and pre-submission checks for the KART Android application (`applicationId: "kart.cx"`).

---

## 1. Release Build Configuration

- **Package Name (`applicationId`)**: `kart.cx`
- **Current Version**: `versionCode 4` / `versionName "1.0.3"` (in `android/app/build.gradle`)
- **SDK Targets**: `minSdkVersion 24`, `compileSdkVersion 36`, `targetSdkVersion 36`
- **Release Optimization**: R8 shrinking & resource shrinking enabled (`minifyEnabled true`, `shrinkResources true`) with `FULL` native debug symbols and `android/app/proguard-rules.pro`
- **Signing**: Release bundle (`app-release.aab`) signed using `android/keystore.properties` and `android/kart-release.jks`
- **Output Artifact**: `android/app/build/outputs/bundle/release/app-release.aab`

---

## 2. Verified Android App Links (`assetlinks.json`)

`AndroidManifest.xml` includes `android:autoVerify="true"` for `https://www.kart.cx` and `https://kart.cx`. Before deploying the Next.js web app:

1. Open **Google Play Console → Test and release → Setup → App signing**.
2. Copy the **SHA-256 certificate fingerprint** under **App signing key certificate**.
3. Replace `"REPLACE_WITH_PLAY_CONSOLE_APP_SIGNING_SHA256"` in `public/.well-known/assetlinks.json` with that SHA-256 fingerprint (and optionally add your local upload key SHA-256 as a second entry for local testing).
4. Deploy the Next.js app to `https://www.kart.cx` and verify:
   - `https://www.kart.cx/.well-known/assetlinks.json` returns HTTP `200` with `Content-Type: application/json`.
   - Test with Google's Digital Asset Links verifier or `adb shell pm get-app-links kart.cx` on an Android 12+ device.

---

## 3. Play Console App Content & Policy Declarations

### Privacy Policy & Account Deletion URLs
- **Privacy Policy URL**: `https://www.kart.cx/privacy`
- **Account Deletion URL**: `https://www.kart.cx/delete-account`
- **In-App Deletion Path**: Dashboard → Settings → Danger Zone → Request Account Deletion

> **Policy Advisory (Account Deletion):**
> The current admin approval endpoint (`app/api/admin/account-deletions/approve/route.js`) deactivates/bans the account, disables login, and archives listings. If Google Play reviewers request full permanent deletion of personal data instead of deactivation, update `approve/route.js` to purge/anonymize profile PII, push tokens, and verification documents and delete the Supabase Auth user (`auth.admin.deleteUser`).

### Payments Policy Advisory (Subscriptions & Listing Promotions)
- **Physical Marketplace Goods (`app/marketplace/[id]/buy/CheckoutClient.js`)**: Permitted to use Paystack under Google Play Payments Policy.
- **Digital Subscriptions (`app/subscriptions/SubscriptionClient.js`) & Listing Promotions (`app/dashboard/seller/listings/promote/[id]/PromotionClient.js`)**: Currently open Paystack via `@capacitor/browser` when running inside the native app. If Google Play flags digital features sold via external checkout, either gate/hide paid digital checkout on Android native or integrate Google Play Billing.

### Other App Content Declarations
- **Ads**: Declare **Yes, my app contains ads** if promoted/sponsored listings (`advertisements`) are shown in marketplace feeds.
- **Target Audience & Content**: University students / adults (**18+** recommended; do not target children under 13).
- **User-Generated Content (UGC)**: KART supports product listings, reviews, and buyer-seller chat, backed by in-app reporting (`components/ReportModal.js` → `/api/reports/create`) and admin moderation (`/dashboard/admin/reports`).
- **Permissions**:
  - `INTERNET` — Marketplace API, WebView content, real-time chat.
  - `POST_NOTIFICATIONS` — Order updates, chat alerts, and marketplace notifications via FCM.
  - `CAMERA` (`required="false"`) — Optional product photo capture and student ID/selfie verification.
  - `RECORD_AUDIO` / `MODIFY_AUDIO_SETTINGS` (`required="false"`) — Optional voice messages in buyer-seller chat.

---

## 4. Play Console Data Safety Form Guide

| Data Category | Data Types | Purpose | Encrypted in Transit? | User Can Request Deletion? |
|---|---|---|---|---|
| **Personal info** | Name, Email address, Phone number, University/Campus affiliation | Account management, marketplace trust, order coordination | Yes (HTTPS/TLS) | Yes (`/delete-account`) |
| **Financial info** | Purchase history & Paystack payment references (card/MoMo details handled by Paystack) | Order fulfillment, seller payouts, subscriptions | Yes (HTTPS/TLS) | Statutory order records retained |
| **Messages** | In-app buyer/seller chat messages & optional voice notes | User-to-user marketplace communication | Yes (HTTPS/TLS) | Yes (`/delete-account`) |
| **Photos and videos** | Profile avatar, product listing images, student ID/selfie verification images | Marketplace listings & seller verification | Yes (HTTPS/TLS) | Yes (`/delete-account`) |
| **Device or other IDs** | Firebase Cloud Messaging (FCM) push tokens | Delivering push notifications | Yes (HTTPS/TLS) | Yes (`/delete-account`) |

---

## 5. Store Listing Assets Checklist

Prepare and upload these graphics in **Play Console → Grow users → Store presence → Main store listing**:

- **App Icon**: `512 × 512 px` PNG (32-bit, up to 1024 KB)
- **Feature Graphic**: `1024 × 500 px` PNG or JPEG (no alpha)
- **Phone Screenshots**: Minimum 2 (recommended 4–8), `16:9` or `9:16`, 320–3840 px (showcase Home/Marketplace, Product Detail, Messaging, Seller Dashboard, Checkout)
- **Tablet Screenshots (7-inch & 10-inch)**: Recommended if targeting tablet/large-screen distribution in Play Console

---

## 6. Rollout Workflow

1. Deploy web changes (`next.config.mjs`, `AppDeepLinkHandler.js`, `lib/pushClient.js`, `/delete-account`, `/api/account/web-deletion-request`, `/privacy`, `.well-known/assetlinks.json`) to `https://www.kart.cx`.
2. Run `npx cap sync android` and `.\gradlew.bat clean bundleRelease` (inside `android/`).
3. Upload `android/app/build/outputs/bundle/release/app-release.aab` to **Internal testing** first.
4. Inspect Play Console **Pre-launch report** (crashes, layout issues, accessibility, security warnings) and test on a physical Android device before promoting to **Production**.
