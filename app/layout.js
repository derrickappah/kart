import { Plus_Jakarta_Sans } from "next/font/google";
import LayoutWrapper from "../components/LayoutWrapper";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: '--font-jakarta'
});

export const metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://www.kart.cx'),
  title: "KART | Campus Marketplace",
  description: "The premium marketplace for students.",
  icons: {
    icon: "/icon.png",
    apple: "/icon.png",
  },
  openGraph: {
    title: "KART | Campus Marketplace",
    description: "The premium marketplace for students.",
    url: "https://www.kart.cx",
    siteName: "KART",
    images: [
      {
        url: "/icon.png",
        width: 512,
        height: 512,
        alt: "KART Logo",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "KART | Campus Marketplace",
    description: "The premium marketplace for students.",
    images: ["/icon.png"],
  },
  verification: {
    google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION || 'LLtTWQpLtmmIjT0Y_Pjk63Kx1xjEkTPyVlNn38--0lY',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${jakarta.variable}`} suppressHydrationWarning>
      <head>
        <meta name="google-site-verification" content="LLtTWQpLtmmIjT0Y_Pjk63Kx1xjEkTPyVlNn38--0lY" />
        <link rel="manifest" href="/manifest.json" />
        {process.env.NEXT_PUBLIC_SUPABASE_URL && (
          <>
            <link rel="preconnect" href={process.env.NEXT_PUBLIC_SUPABASE_URL} crossOrigin="anonymous" />
            <link rel="dns-prefetch" href={process.env.NEXT_PUBLIC_SUPABASE_URL} />
          </>
        )}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              // Session hint, applied before first paint: the home/marketplace
              // HTML is static for everyone, so without this a signed-in refresh
              // paints the guest navbar and swaps it once JS boots. CSS hides
              // the guest controls and shows a sized placeholder instead.
              try {
                if (/(^|;\\s*)sb-[^=;]*-auth-token/.test(document.cookie)) {
                  document.documentElement.classList.add('has-session');
                }
              } catch (e) {}
              window.deferredPWAInstallPrompt = null;
              window.addEventListener('beforeinstallprompt', function(e) {
                e.preventDefault();
                window.deferredPWAInstallPrompt = e;
                window.dispatchEvent(new CustomEvent('pwa-prompt-available', { detail: e }));
              });
              window.addEventListener('appinstalled', function() {
                window.deferredPWAInstallPrompt = null;
                window.dispatchEvent(new CustomEvent('pwa-installed'));
              });
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', function() {
                  navigator.serviceWorker.register('/sw.js').catch(function(err) {
                    console.error('SW registration error:', err);
                  });
                });
              }
            `,
          }}
        />
      </head>
      <body className="antialiased bg-white" suppressHydrationWarning>
        <LayoutWrapper>
          {children}
        </LayoutWrapper>
      </body>
    </html>
  );
}
