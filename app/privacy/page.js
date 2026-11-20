'use client';

import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import { useRouter } from 'next/navigation';

export default function PrivacyPage() {
  const router = useRouter();

  const sections = [
    {
      id: 1,
      title: 'Information We Collect',
      icon: 'person_add',
      content: 'We collect information you directly provide when creating an account, signing in with email or Google OAuth, editing your profile, or listing products. This includes your full name, email address, phone number, university affiliation, profile avatar, student ID and selfie verification photos (used solely for seller verification), listing images and descriptions, and chat messages (including optional voice notes) sent through our in-app messaging system.'
    },
    {
      id: 2,
      title: 'Device Permissions & Push Notifications',
      icon: 'settings_suggest',
      content: 'On mobile and web, KART requests optional access to: (i) your camera and photo library to capture or upload product photos, student IDs, and verification selfies; (ii) your microphone only when you choose to record voice messages in chat; and (iii) push notification tokens (via Firebase Cloud Messaging on Android and Web Push in browsers) to deliver order updates, messages, and marketplace alerts. You can manage or revoke these permissions at any time in your device or app settings.'
    },
    {
      id: 3,
      title: 'How We Use Your Information',
      icon: 'verified_user',
      content: 'We use the collected information to: (i) operate, maintain, and improve the KART marketplace; (ii) verify your student status to ensure campus safety; (iii) process listings, orders, and chat communication between buyers and sellers; (iv) send notifications, transaction updates, and support messages; and (v) detect and prevent fraud, abuse, or violations of our campus policies.'
    },
    {
      id: 4,
      title: 'Information Sharing & Disclosure',
      icon: 'groups',
      content: 'KART does not sell or rent your personal information to third parties. We share information only: (i) with other KART users when you publish listings, send messages, or place/fulfill orders; (ii) with trusted service providers that operate our infrastructure (Supabase for authentication/database/storage, Paystack for payment processing, Firebase Cloud Messaging for push notifications, and Resend for transactional emails), all under encryption in transit (HTTPS/TLS); and (iii) when required by law or to protect campus community safety.'
    },
    {
      id: 5,
      title: 'Data Security & Storage',
      icon: 'security',
      content: 'We prioritize your data security. Data transmitted between the KART app and our servers is encrypted using HTTPS/TLS. Authentication tokens, verification records, and account credentials are stored securely with role-based access controls. However, no method of electronic transmission or storage is 100% secure.'
    },
    {
      id: 6,
      title: 'Your Rights, Account Deletion & Retention',
      icon: 'rule',
      content: 'You can access, edit, or update your profile details and notification preferences from Account Settings. You can also request account deactivation and removal from public listings either in-app (Dashboard → Settings → Danger Zone) or on the web at https://www.kart.cx/delete-account. Approved requests disable login access and archive active listings, while completed order records and fraud-prevention logs may be retained as required by law.'
    },
    {
      id: 7,
      title: 'Cookies & Local Storage',
      icon: 'language',
      content: 'We use cookies and local storage to keep you signed in, remember preferences (such as dark mode), and maintain app performance. Disabling cookies may limit your ability to stay logged in or use certain KART marketplace features.'
    },
    {
      id: 8,
      title: 'Changes to This Policy & Contact',
      icon: 'history',
      content: 'We may update this Privacy Policy from time to time to reflect changes in our practices or legal requirements, updating the "Last updated" date below. If you have privacy questions or data requests, contact KART Support at kartzendo@gmail.com.'
    }
  ];

  return (
    <main className="bg-white dark:bg-[#242428] min-h-screen py-8 px-4 md:px-6 font-display text-slate-900 dark:text-white transition-colors duration-300">
      {/* Header */}
      <header className="max-w-4xl mx-auto flex items-center gap-4 mb-10 px-2">
        <button
          onClick={() => router.back()}
          className="size-10 flex items-center justify-center rounded-full bg-white dark:bg-slate-800 shadow-sm border border-slate-100 dark:border-white/5 active:scale-95 transition-transform text-[#1daddd] dark:text-[#1daddd]"
        >
          <DynamicLucideIcon name="arrow_back" />
        </button>
        <div>
          <h1 className="text-xl md:text-2xl font-black uppercase tracking-tight">Privacy Policy</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Last updated: November 2026</p>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="max-w-4xl mx-auto bg-white dark:bg-[#1E292B] rounded-3xl p-6 md:p-10 shadow-[0_4px_24px_-2px_rgba(0,0,0,0.05)] border border-slate-100 dark:border-white/5 space-y-8 md:space-y-10">
        <div className="text-center max-w-2xl mx-auto pb-4 border-b border-slate-100 dark:border-slate-800">
          <p className="text-sm md:text-base text-slate-600 dark:text-slate-400 leading-relaxed font-medium">
            Your privacy is extremely important to us. This Privacy Policy describes how we collect, use, and protect your personal information at KART.
          </p>
        </div>

        <div className="space-y-8">
          {sections.map((section) => (
            <section
              key={section.id}
              className="flex gap-4 md:gap-6 items-start group"
            >
              <div className="flex items-center justify-center size-10 md:size-12 rounded-2xl bg-blue-500/10 text-blue-500 dark:bg-blue-500/20 dark:text-blue-400 shrink-0 transition-transform group-hover:scale-105 duration-300">
                <DynamicLucideIcon name={section.icon} />
              </div>
              <div className="space-y-2">
                <h2 className="text-lg md:text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <span className="text-xs font-black text-blue-500/60 tracking-wider">0{section.id}.</span>
                  {section.title}
                </h2>
                <p className="text-sm md:text-base text-slate-600 dark:text-slate-400 leading-relaxed font-medium">
                  {section.content}
                </p>
              </div>
            </section>
          ))}
        </div>

        <div className="pt-8 border-t border-slate-100 dark:border-slate-800 text-center text-xs text-slate-400 dark:text-slate-500 font-medium">
          <p>Have questions or concerns about your data and privacy?</p>
          <p className="mt-1">
            Email us at{' '}
            <a href="mailto:kartzendo@gmail.com" className="text-blue-500 font-bold hover:underline">
              kartzendo@gmail.com
            </a>
          </p>
        </div>
      </div>
    </main>
  );
}
