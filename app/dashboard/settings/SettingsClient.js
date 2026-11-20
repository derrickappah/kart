'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { instantSignOut } from '@/utils/supabase/client';
import DeleteAccountModal from '@/components/DeleteAccountModal';
import { formatPhoneDisplay, getWhatsAppUrl } from '@/utils/phoneUtils';
import DesktopDashboardShell from '@/components/dashboard/DesktopDashboardShell';
import DashboardShellSkeleton from '@/components/dashboard/DashboardShellSkeleton';
import { useSessionUserId } from '@/app/hooks/useSessionUserId';
import { usePersistedSWR } from '@/lib/clientCache';
import { fetchSettingsBundle } from '@/lib/accountBundles';

export default function SettingsClient({ initialProfile, initialUser, whatsappSupportNumber: initialWhatsappNumber }) {
  const router = useRouter();
  const userId = useSessionUserId();
  const { data: fetchedBundle, isBootstrapping } = usePersistedSWR(
    'settings-bundle',
    initialProfile !== undefined ? null : userId,
    fetchSettingsBundle,
    { requireAuth: initialProfile === undefined }
  );

  const activeProfile = initialProfile !== undefined ? initialProfile : fetchedBundle?.profile;
  const activeUser = initialUser !== undefined ? initialUser : fetchedBundle?.user;
  const whatsappSupportNumber = initialWhatsappNumber || fetchedBundle?.whatsappSupportNumber || '+233500502158';

  const [loading, setLoading] = useState({});
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);

  // Profile form state
  const [profileData, setProfileData] = useState({
    display_name: activeProfile?.display_name || activeUser?.user_metadata?.full_name || '',
    email: activeProfile?.email || activeUser?.email || '',
    phone: activeProfile?.phone || activeUser?.phone || '',
    phone_verified: Boolean(activeProfile?.phone_verified),
    campus: activeProfile?.campus || '',
  });
  const [prevActiveProfile, setPrevActiveProfile] = useState(activeProfile);

  // Deletion request state
  const [deletionRequest, setDeletionRequest] = useState(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [loadingDeletion, setLoadingDeletion] = useState(true);

  // Delivery PIN configuration state
  const [hasPin, setHasPin] = useState(!!activeProfile?.delivery_pin_hash);

  if (activeProfile !== prevActiveProfile) {
    setPrevActiveProfile(activeProfile);
    if (activeProfile || activeUser) {
      setProfileData({
        display_name: activeProfile?.display_name || activeUser?.user_metadata?.full_name || '',
        email: activeProfile?.email || activeUser?.email || '',
        phone: activeProfile?.phone || activeUser?.phone || '',
        phone_verified: Boolean(activeProfile?.phone_verified),
        campus: activeProfile?.campus || '',
      });
      setHasPin(!!activeProfile?.delivery_pin_hash);
    }
  }

  // PWA Install state
  const [deferredPrompt, setDeferredPrompt] = useState(null);

  useEffect(() => {
    router.prefetch('/login');
  }, [router]);

  // Listen for PWA install prompt events
  useEffect(() => {
    // Check if prompt was already captured at window level
    if (typeof window !== 'undefined' && window.deferredPWAInstallPrompt) {
      setDeferredPrompt(window.deferredPWAInstallPrompt);
    }

    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
      window.deferredPWAInstallPrompt = e;
    };

    const handlePromptAvailable = (e) => {
      if (e.detail) {
        setDeferredPrompt(e.detail);
      } else if (window.deferredPWAInstallPrompt) {
        setDeferredPrompt(window.deferredPWAInstallPrompt);
      }
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      if (typeof window !== 'undefined') window.deferredPWAInstallPrompt = null;
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('pwa-prompt-available', handlePromptAvailable);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('pwa-prompt-available', handlePromptAvailable);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleAndroidInstallClick = async () => {
    const promptEvent = deferredPrompt || (typeof window !== 'undefined' ? window.deferredPWAInstallPrompt : null);
    if (promptEvent) {
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice && choice.outcome === 'accepted') {
          setDeferredPrompt(null);
          if (typeof window !== 'undefined') window.deferredPWAInstallPrompt = null;
        }
      } catch (err) {
        console.error('Error triggering PWA install prompt:', err);
      }
      return;
    }

    if (typeof window !== 'undefined') {
      const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
      if (isStandalone) {
        setSuccess('KART is already installed on your device.');
        setTimeout(() => setSuccess(null), 4000);
        return;
      }

      const ua = window.navigator.userAgent;
      const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (isIOS) {
        router.push('/install/ios');
        return;
      }

      setSuccess('To install: tap the browser menu (⋮) and select "Install app" or "Add to Home screen"');
      setTimeout(() => setSuccess(null), 5000);
    }
  };

  // Fetch deletion request status and PIN status once session is ready
  useEffect(() => {
    if (initialProfile === undefined && !userId) return;

    const fetchDeletionStatus = async () => {
      try {
        const response = await fetch('/api/account/request-deletion');
        const data = await response.json();
        if (response.ok && data.request) {
          setDeletionRequest(data.request);
        }
      } catch (err) {
        console.error('Error fetching deletion status:', err);
      } finally {
        setLoadingDeletion(false);
      }
    };

    const fetchPinStatus = async () => {
      try {
        const response = await fetch('/api/settings/delivery-pin/status');
        const data = await response.json();
        if (response.ok) {
          setHasPin(data.hasPin);
        }
      } catch (err) {
        console.error('Error fetching PIN status:', err);
      }
    };

    fetchDeletionStatus();
    fetchPinStatus();
  }, [initialProfile, userId]);

  const handleDeletionSuccess = (request) => {
    setDeletionRequest(request);
    setSuccess('Account deletion request submitted successfully');
    setTimeout(() => setSuccess(null), 5000);
  };

  if (initialProfile === undefined && (isBootstrapping || userId === null)) {
    return (
      <DesktopDashboardShell user={activeUser} profile={activeProfile}>
        <DashboardShellSkeleton rows={5} />
      </DesktopDashboardShell>
    );
  }

  return (
    <DesktopDashboardShell user={activeUser} profile={activeProfile}>
      <div className="bg-white dark:bg-[#242428] font-display text-slate-900 dark:text-white min-h-screen md:min-h-0 flex flex-col antialiased transition-colors duration-200">

        {/* Main Content */}
        <main className="flex-1 max-w-2xl md:max-w-none mx-auto w-full px-4 sm:px-6 lg:px-8 pb-28 md:pb-8 lg:pb-12 pt-4 space-y-8 bg-white dark:bg-[#242428] md:border md:border-gray-100 dark:md:border-gray-800 md:rounded-3xl shadow-sm">
        {/* Personal Info Section */}
        <section>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 ml-2">Personal Info</h3>
          <div className="bg-white dark:bg-[#1E292B] rounded-2xl shadow-[0_4px_20px_-2px_rgba(0,0,0,0.05)] overflow-hidden">
            {/* Email Item */}
            <Link href="/dashboard/settings/account/email" className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline">
              <div className="flex items-center gap-4 overflow-hidden">
                <div className="flex items-center justify-center size-10 rounded-full bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 shrink-0">
                  <DynamicLucideIcon name="mail" />
                </div>
                <div className="flex flex-col truncate">
                  <span className="text-base font-semibold text-slate-900 dark:text-white">Email</span>
                  <span className="text-sm text-slate-500 dark:text-slate-400 truncate">{profileData.email}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 pl-4 shrink-0">
                <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
              </div>
            </Link>
            <div className="h-px w-full bg-slate-100 dark:bg-slate-700/50 ml-16"></div>

            {/* Phone Item */}
            <Link href="/dashboard/settings/account/phone" className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline">
              <div className="flex items-center gap-4 overflow-hidden">
                <div className="flex items-center justify-center size-10 rounded-full bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 shrink-0">
                  <DynamicLucideIcon name="call" />
                </div>
                <div className="flex flex-col truncate">
                  <span className="text-base font-semibold text-slate-900 dark:text-white">Phone</span>
                  <span className="text-sm text-slate-500 dark:text-slate-400 truncate">
                    {profileData.phone ? formatPhoneDisplay(profileData.phone) : 'Add phone number'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 pl-4 shrink-0">
                {profileData.phone && (
                  profileData.phone_verified ? (
                    <div className="flex items-center gap-1 bg-green-100 dark:bg-green-900/30 px-2 py-0.5 rounded-full border border-green-200 dark:border-green-900/50">
                      <DynamicLucideIcon name="verified" style={{ fontVariationSettings: "'FILL' 1" }} className="text-[13px] text-green-700 dark:text-green-400" />
                      <span className="text-[11px] font-bold text-green-700 dark:text-green-400">Verified</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 bg-amber-50 dark:bg-amber-900/20 px-2 py-0.5 rounded-full border border-amber-200 dark:border-amber-900/50">
                      <DynamicLucideIcon name="warning" className="text-[13px] text-amber-600 dark:text-amber-400" />
                      <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400">Unverified</span>
                    </div>
                  )
                )}
                <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
              </div>
            </Link>
            <div className="h-px w-full bg-slate-100 dark:bg-slate-700/50 ml-16"></div>

            {/* Seller Verification */}
            <Link href="/dashboard/settings/verify" className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors">
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-[#247d8f]/10 text-[#247d8f] shrink-0">
                  <DynamicLucideIcon name="verified_user" />
                </div>
                <span className="text-base font-semibold text-slate-900 dark:text-white">Seller Verification</span>
              </div>
              <div className="flex items-center gap-2">
                {(activeProfile?.is_verified || activeProfile?.verification_status === 'Approved') ? (
                  <div className="flex items-center gap-1 bg-green-100 dark:bg-green-900/30 px-2 py-1 rounded-full border border-green-200 dark:border-green-900/50">
                    <DynamicLucideIcon name="verified" style={{ fontVariationSettings: "'FILL' 1" }} className="text-[14px] text-green-700 dark:text-green-400" />
                    <span className="text-xs font-bold text-green-700 dark:text-green-400">Verified</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/50 px-2 py-1 rounded-full border border-slate-200 dark:border-slate-700">
                    <DynamicLucideIcon name="pending" className="text-[14px] text-slate-500 dark:text-slate-400" />
                    <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Not Verified</span>
                  </div>
                )}
                <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
              </div>
            </Link>
          </div>
        </section>

        {/* Security Section */}
        <section>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 ml-2">Security</h3>
          <div className="bg-white dark:bg-[#1E292B] rounded-2xl shadow-[0_4px_20px_-2px_rgba(0,0,0,0.05)] overflow-hidden">
            <Link href="/dashboard/settings/security/password" className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline">
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-slate-100 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300 shrink-0">
                  <DynamicLucideIcon name="lock" />
                </div>
                <span className="text-base font-semibold text-slate-900 dark:text-white">Change Password</span>
              </div>
              <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
            </Link>
            <div className="h-px w-full bg-slate-100 dark:bg-slate-700/50 ml-16"></div>

            {/* Delivery PIN Item */}
            <Link href="/dashboard/settings/security/delivery-pin" className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline">
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-slate-100 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300 shrink-0">
                  <DynamicLucideIcon name="dialpad" />
                </div>
                <span className="text-base font-semibold text-slate-900 dark:text-white">Delivery PIN</span>
              </div>
              <div className="flex items-center gap-2">
                {hasPin ? (
                  <span className="text-[10px] font-bold text-green-700 dark:text-green-400 bg-green-500/10 px-2 py-0.5 rounded-full border border-green-500/20 uppercase tracking-wider">Configured</span>
                ) : (
                  <span className="text-[10px] font-bold text-amber-700 dark:text-amber-500 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20 uppercase tracking-wider">Not Set</span>
                )}
                <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
              </div>
            </Link>
            <div className="h-px w-full bg-slate-100 dark:bg-slate-700/50 ml-16"></div>

            <Link href="/dashboard/settings/security/2fa" className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline">
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-slate-100 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300 shrink-0">
                  <DynamicLucideIcon name="shield" />
                </div>
                <span className="text-base font-semibold text-slate-900 dark:text-white">Two-Factor Authentication</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-400">Off</span>
                <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
              </div>
            </Link>
            <div className="h-px w-full bg-slate-100 dark:bg-slate-700/50 ml-16"></div>

            <Link href="/dashboard/settings/security/activity" className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline">
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-slate-100 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300 shrink-0">
                  <DynamicLucideIcon name="history" />
                </div>
                <span className="text-base font-semibold text-slate-900 dark:text-white">Login Activity</span>
              </div>
              <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
            </Link>
          </div>
        </section>

        {/* Preferences Section */}
        <section>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 ml-2">Preferences</h3>
          <div className="bg-white dark:bg-[#1E292B] rounded-2xl shadow-[0_4px_20px_-2px_rgba(0,0,0,0.05)] overflow-hidden">
            <Link href="/dashboard/settings/payout" className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline">
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 shrink-0">
                  <DynamicLucideIcon name="payments" />
                </div>
                <span className="text-base font-semibold text-slate-900 dark:text-white">Payout Details</span>
              </div>
              <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
            </Link>
            <div className="h-px w-full bg-slate-100 dark:bg-slate-700/50 ml-16"></div>

            <Link href="/dashboard/settings/preferences/notifications" className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline">
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-orange-50 dark:bg-orange-900/20 text-orange-600 dark:text-orange-400 shrink-0">
                  <DynamicLucideIcon name="notifications" />
                </div>
                <span className="text-base font-semibold text-slate-900 dark:text-white">Notifications</span>
              </div>
              <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
            </Link>
            <div className="h-px w-full bg-slate-100 dark:bg-slate-700/50 ml-16"></div>

            <Link href="/dashboard/settings/preferences/language" className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline">
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-pink-50 dark:bg-pink-900/20 text-pink-600 dark:text-pink-400 shrink-0">
                  <DynamicLucideIcon name="language" />
                </div>
                <span className="text-base font-semibold text-slate-900 dark:text-white">Language</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-slate-500 dark:text-slate-400">English</span>
                <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
              </div>
            </Link>
          </div>
        </section>

        {/* Support Section */}
        <section>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 ml-2">Support</h3>
          <div className="bg-white dark:bg-[#1E292B] rounded-2xl shadow-[0_4px_20px_-2px_rgba(0,0,0,0.05)] overflow-hidden">
            <Link
              href={getWhatsAppUrl(whatsappSupportNumber || '0500502158')}
              target="_blank"
              rel="noopener noreferrer"
              className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline"
            >
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400 shrink-0">
                  <DynamicLucideIcon name="chat" />
                </div>
                <span className="text-base font-semibold text-slate-900 dark:text-white">Contact Support (WhatsApp)</span>
              </div>
              <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
            </Link>
            <div className="h-px w-full bg-slate-100 dark:bg-slate-700/50 ml-16"></div>

            <Link
              href="mailto:kartzendo@gmail.com"
              className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline"
            >
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 shrink-0">
                  <DynamicLucideIcon name="mail" />
                </div>
                <span className="text-base font-semibold text-slate-900 dark:text-white">Email Support</span>
              </div>
              <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
            </Link>
          </div>
        </section>

        {/* Legal Section */}
        <section>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 ml-2">Legal</h3>
          <div className="bg-white dark:bg-[#1E292B] rounded-2xl shadow-[0_4px_20px_-2px_rgba(0,0,0,0.05)] overflow-hidden">
            <Link href="/terms" className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline">
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                  <DynamicLucideIcon name="policy" />
                </div>
                <span className="text-base font-semibold text-slate-900 dark:text-white">Terms & Conditions</span>
              </div>
              <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
            </Link>
            <div className="h-px w-full bg-slate-100 dark:bg-slate-700/50 ml-16"></div>

            <Link href="/privacy" className="group relative flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-inherit no-underline">
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                  <DynamicLucideIcon name="security" />
                </div>
                <span className="text-base font-semibold text-slate-900 dark:text-white">Privacy Policy</span>
              </div>
              <DynamicLucideIcon name="chevron_right" className="text-slate-300 dark:text-slate-600" />
            </Link>
          </div>
        </section>

        {/* Danger Zone Section */}
        <section>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 ml-2">Danger Zone</h3>
          <div className="bg-white dark:bg-[#1E292B] rounded-2xl shadow-[0_4px_20px_-2px_rgba(0,0,0,0.05)] overflow-hidden border-2 border-red-100 dark:border-red-900/30">
            <div className="p-4">
              <div className="flex items-start gap-4">
                <div className="flex items-center justify-center size-10 rounded-full bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 shrink-0">
                  <DynamicLucideIcon name="delete_forever" />
                </div>
                <div className="flex-1">
                  <h4 className="text-base font-semibold text-slate-900 dark:text-white mb-1">Delete Account</h4>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
                    {deletionRequest?.status === 'pending'
                      ? 'Your account deletion request is pending review. This may take up to 30 days.'
                      : deletionRequest?.status === 'approved'
                        ? 'Your account deletion has been approved and will be processed soon.'
                        : deletionRequest?.status === 'rejected'
                          ? 'Your previous deletion request was rejected. You can submit a new request.'
                          : 'Permanently delete your account and all associated data. This action cannot be undone.'}
                  </p>

                  {deletionRequest?.status === 'pending' ? (
                    <div className="flex items-center gap-2 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-900/30 rounded-lg px-3 py-2">
                      <DynamicLucideIcon name="schedule" className="text-yellow-600 dark:text-yellow-400 text-sm" />
                      <span className="text-sm font-medium text-yellow-700 dark:text-yellow-300">Deletion Pending</span>
                    </div>
                  ) : deletionRequest?.status === 'approved' ? (
                    <div className="flex items-center gap-2 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-900/30 rounded-lg px-3 py-2">
                      <DynamicLucideIcon name="check_circle" className="text-red-600 dark:text-red-400 text-sm" />
                      <span className="text-sm font-medium text-red-700 dark:text-red-300">Approved - Processing Soon</span>
                    </div>
                  ) : (
                    <button
                      onClick={() => setShowDeleteModal(true)}
                      disabled={loadingDeletion}
                      className="bg-red-600 hover:bg-red-700 text-white font-semibold px-3 py-1.5 rounded-lg text-sm active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-lg shadow-red-600/25 flex items-center gap-1.5"
                    >
                      <DynamicLucideIcon name="warning" className="text-base" />
                      Request Account Deletion
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Footer Actions */}
        <div className="pt-4 pb-12 flex flex-col items-center gap-6">
          <button
            type="button"
            onPointerDown={() => router.prefetch('/login')}
            onClick={() => {
              instantSignOut();
              router.replace('/login');
            }}
            className="w-full bg-white dark:bg-[#1E292B] border border-red-100 dark:border-red-900/30 text-red-600 dark:text-red-400 font-bold py-4 rounded-xl shadow-sm active:scale-[0.98] transition-transform flex items-center justify-center gap-2"
          >
            <DynamicLucideIcon name="logout" className="text-lg" />
            Log Out
          </button>

          {/* Get App / PWA Install Badges */}
          <div className="w-full flex flex-col items-center gap-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Get the KART App
            </span>
            <div className="w-full grid grid-cols-2 gap-3 items-center">
              {/* Google Play Badge / Android PWA Install */}
              <button
                type="button"
                onClick={handleAndroidInstallClick}
                className="flex items-center justify-center h-10 sm:h-11 w-full hover:opacity-85 active:scale-98 transition-all cursor-pointer"
                title="Install for Android"
                aria-label="Install for Android (Google Play)"
              >
                <img
                  src="/badges/google-play-badge.svg"
                  alt="Get it on Google Play"
                  className="h-full w-auto max-w-full object-contain"
                />
              </button>

              {/* App Store Badge / iOS Guide Page */}
              <Link
                href="/install/ios"
                className="flex items-center justify-center h-10 sm:h-11 w-full hover:opacity-85 active:scale-98 transition-all cursor-pointer"
                title="Install on iOS"
                aria-label="Download on the App Store (iOS Setup Guide)"
              >
                <img
                  src="/badges/app-store-badge.svg"
                  alt="Download on the App Store"
                  className="h-full w-auto max-w-full object-contain"
                />
              </Link>
            </div>
          </div>

          <p className="text-xs text-slate-400 dark:text-slate-600 font-medium">Version 2.4.0 (Build 302)</p>
        </div>
      </main>

      {/* Delete Account Modal */}
      <DeleteAccountModal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        onSuccess={handleDeletionSuccess}
      />

      {/* Feedback Toast */}
      {success && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 max-w-sm w-[90%] bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-4 py-3 rounded-2xl shadow-2xl text-xs font-semibold flex items-center gap-3 animate-in fade-in slide-in-from-bottom-3 border border-slate-700/50 dark:border-slate-200">
          <DynamicLucideIcon name="info" className="text-[#247d8f] shrink-0" size={18} />
          <span className="flex-1 leading-snug">{success}</span>
        </div>
      )}
    </div>
    </DesktopDashboardShell>
  );
}
