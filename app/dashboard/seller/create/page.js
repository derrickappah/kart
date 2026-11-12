'use client';
import DynamicLucideIcon from '@/components/DynamicLucideIcon';
import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import Link from 'next/link';
import { validateImage, compressProductImage, convertHeicToJpeg } from '@/utils/imageUtils';
import { createListingAction } from './actions';
import LoadingScreen from '@/components/LoadingScreen';
import CategorySelector from '@/components/CategorySelector';
import ImageCropModal from '@/components/ImageCropModal';
import PhotoSourceModal from '@/components/PhotoSourceModal';
import InAppCameraModal from '@/components/InAppCameraModal';

export default function CreateListingPage() {
    const router = useRouter();
    const supabase = createClient();
    const [loading, setLoading] = useState(false);
    const [uploadProgress, setUploadProgress] = useState('');
    const [error, setError] = useState(null);
    const [imageFiles, setImageFiles] = useState([]);
    const [imagePreviews, setImagePreviews] = useState([]);
    const [subscriptionStatus, setSubscriptionStatus] = useState(null);
    const [verificationStatus, setVerificationStatus] = useState(null);
    const [freeListingsUsed, setFreeListingsUsed] = useState(0);
    const [isSubscriptionFree, setIsSubscriptionFree] = useState(false);
    const [checkingSubscription, setCheckingSubscription] = useState(true);
    const [sourceModal, setSourceModal] = useState({
        isOpen: false,
        replaceIndex: null,
    });
    const [cameraModal, setCameraModal] = useState({
        isOpen: false,
        replaceIndex: null,
    });
    const [cropModal, setCropModal] = useState({
        isOpen: false,
        images: [],
        replaceIndex: null,
    });
    const [showDiscardModal, setShowDiscardModal] = useState(false);
    const [touched, setTouched] = useState({
        title: false,
        price: false,
        category: false,
        description: false,
        photos: false,
    });

    const markTouched = (field) => {
        setTouched((prev) => ({ ...prev, [field]: true }));
    };

    const isSubmittingRef = useRef(false);
    const previewsRef = useRef(imagePreviews);

    const [formData, setFormData] = useState({
        title: '',
        price: '',
        category: '',
        condition: 'New',
        description: '',
        campus: '',
    });

    const [campuses, setCampuses] = useState([]);
    const [campusSearch, setCampusSearch] = useState('');
    const [showCampusDropdown, setShowCampusDropdown] = useState(false);

    // Fetch official campuses from database
    useEffect(() => {
        const fetchCampuses = async () => {
            try {
                const { data, error } = await supabase
                    .from('campus_locations')
                    .select('*')
                    .order('name', { ascending: true });
                if (!error && data) {
                    setCampuses(data);
                }
            } catch (err) {
                console.error('Error fetching campuses:', err);
            }
        };
        fetchCampuses();
    }, [supabase]);

    // Sync previews ref
    useEffect(() => {
        previewsRef.current = imagePreviews;
    }, [imagePreviews]);

    const isDirty = Boolean(
        formData.title?.trim() ||
        formData.price !== '' ||
        formData.category ||
        (formData.condition && formData.condition !== 'New') ||
        formData.description?.trim() ||
        formData.campus ||
        imageFiles.length > 0
    );

    const handleClose = () => {
        if (loading || isSubmittingRef.current) return;
        if (isDirty) {
            setShowDiscardModal(true);
        } else {
            router.back();
        }
    };

    const handleConfirmDiscard = () => {
        setShowDiscardModal(false);
        router.back();
    };

    // Warn before unloading if changes are made
    useEffect(() => {
        const handleBeforeUnload = (e) => {
            if (isSubmittingRef.current) return;
            if (isDirty) {
                e.preventDefault();
                e.returnValue = '';
            }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, [isDirty]);


    // Check subscription, trial, and verification status on mount
    useEffect(() => {
        const checkAccess = async () => {
            try {
                const { data: { user } } = await supabase.auth.getUser();
                if (!user) {
                    router.push('/login');
                    return;
                }

                // Fetch subscriptions, profile, products count, and subscription plans in parallel
                const [subsResult, profileResult, productsCountResult, plansResult] = await Promise.all([
                    supabase
                        .from('subscriptions')
                        .select('*, plan:subscription_plans(*)')
                        .eq('user_id', user.id)
                        .order('created_at', { ascending: false }),
                    supabase
                        .from('profiles')
                        .select('is_verified, verification_status, free_listings_used')
                        .eq('id', user.id)
                        .single(),
                    supabase
                        .from('products')
                        .select('*', { count: 'exact', head: true })
                        .eq('seller_id', user.id),
                    supabase
                        .from('subscription_plans')
                        .select('price')
                ]);

                const allSubscriptions = subsResult.data;
                const profile = profileResult.data;
                const plans = plansResult.data || [];
                const allPlansFree = plans.length > 0 && plans.every(p => parseFloat(p.price || 0) <= 0);
                setIsSubscriptionFree(allPlansFree);
                const usedFromProfile = profile?.free_listings_used ?? 0;
                const totalCreated = productsCountResult?.count ?? 0;
                const effectiveUsed = Math.max(usedFromProfile, totalCreated);
                setFreeListingsUsed(effectiveUsed);

                const subscription = allSubscriptions?.find(sub =>
                    (sub.status === 'Active' || sub.status === 'active') &&
                    new Date(sub.end_date) > new Date()
                );

                if (subscription) {
                    setSubscriptionStatus('active');
                } else {
                    setSubscriptionStatus('expired');
                }

                if (profile) {
                    const isVerified = profile.is_verified || profile.verification_status === 'Approved';
                    setVerificationStatus(isVerified ? 'approved' : (profile.verification_status || 'none'));
                } else {
                    setVerificationStatus('none');
                }
            } catch (err) {
                setSubscriptionStatus('expired');
                setVerificationStatus('none');
            } finally {
                setCheckingSubscription(false);
            }
        };
        checkAccess();
    }, [router, supabase]);

    const handleChange = (e) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const handleConditionChange = (condition) => {
        setFormData({ ...formData, condition });
    };

    // Process selected files from camera or gallery
    const handleFilesSelected = async (files, replaceIndex = null) => {
        if (!files || files.length === 0) return;

        // Validate each file
        for (const file of files) {
            const validation = validateImage(file);
            if (!validation.valid) {
                setError(validation.error);
                return;
            }
        }

        try {
            if (replaceIndex !== null) {
                // Replacing a specific image
                const file = files[0];
                const convertedFile = await convertHeicToJpeg(file);
                const processed = await compressProductImage(convertedFile);
                const originalUrl = URL.createObjectURL(convertedFile);
                const previewUrl = processed.dataUrl || originalUrl;

                const newFiles = [...imageFiles];
                newFiles[replaceIndex] = {
                    file: convertedFile,
                    dataUrl: processed.dataUrl,
                    originalSrc: originalUrl,
                };

                const newPreviews = [...imagePreviews];
                newPreviews[replaceIndex] = previewUrl;

                setImageFiles(newFiles);
                setImagePreviews(newPreviews);
            } else {
                // Adding new images directly to preview
                const remainingSlots = 5 - imageFiles.length;
                if (files.length > remainingSlots) {
                    setError(`You can only add up to 5 photos. ${remainingSlots} slot(s) remaining.`);
                    return;
                }

                const processedList = await Promise.all(
                    files.map(async (file) => {
                        const convertedFile = await convertHeicToJpeg(file);
                        const originalUrl = URL.createObjectURL(convertedFile);
                        const res = await compressProductImage(convertedFile);
                        return {
                            file: convertedFile,
                            dataUrl: res.dataUrl,
                            previewUrl: res.dataUrl || originalUrl,
                            originalSrc: originalUrl,
                        };
                    })
                );

                const nextFiles = [...imageFiles, ...processedList];
                const nextPreviews = [...imagePreviews, ...processedList.map((p) => p.previewUrl)];

                setImageFiles(nextFiles);
                setImagePreviews(nextPreviews);
            }
        } catch (err) {
            console.error('[CreateListing] Photo selection processing error:', err);
            setError('Failed to process selected photos. Please try again.');
        }
    };

    // Fallback file input change handler
    const handleFileChange = async (e, replaceIndex = null) => {
        if (e.target.files && e.target.files.length > 0) {
            await handleFilesSelected(Array.from(e.target.files), replaceIndex);
        }
        e.target.value = '';
    };

    // Open crop modal to re-crop an existing uploaded thumbnail
    const openReCrop = (index) => {
        const item = imageFiles[index];
        if (!item) return;

        const src = item.originalSrc || item.dataUrl || imagePreviews[index];
        setCropModal({
            isOpen: true,
            images: [
                {
                    src,
                    originalSrc: item.originalSrc || src,
                    file: item.file || null,
                    rawFile: item.file || null,
                },
            ],
            replaceIndex: index,
        });
    };

    // Callback when cropping is completed in ImageCropModal
    const handleCropDone = async (results) => {
        const replaceIdx = cropModal.replaceIndex;
        setCropModal({ isOpen: false, images: [], replaceIndex: null });

        try {
            if (replaceIdx !== null) {
                // Replacing / re-cropping an image at a specific index
                const item = results[0];
                if (!item) return;

                const processed = await compressProductImage(item.dataUrl || item.file || item.originalSrc);
                const previewUrl = processed.dataUrl || item.previewUrl || item.originalSrc;

                const newFiles = [...imageFiles];
                newFiles[replaceIdx] = {
                    file: item.file || item.blob || item.rawFile,
                    dataUrl: processed.dataUrl || item.dataUrl,
                    originalSrc: item.originalSrc,
                };

                const newPreviews = [...imagePreviews];
                newPreviews[replaceIdx] = previewUrl;

                setImageFiles(newFiles);
                setImagePreviews(newPreviews);
            } else {
                // Adding newly selected cropped images
                const processedList = await Promise.all(
                    results.map(async (item) => {
                        const res = await compressProductImage(item.dataUrl || item.file || item.originalSrc);
                        return {
                            file: item.file || item.blob || item.rawFile,
                            dataUrl: res.dataUrl || item.dataUrl,
                            previewUrl: res.dataUrl || item.previewUrl || item.originalSrc,
                            originalSrc: item.originalSrc,
                        };
                    })
                );

                setImageFiles((prev) => [...prev, ...processedList]);
                setImagePreviews((prev) => [...prev, ...processedList.map((p) => p.previewUrl)]);
            }
        } catch (err) {
            console.error('[CreateListing] Error processing cropped images:', err);
            setError('Failed to process cropped photos. Please try again.');
        }
    };

    const removeImage = (index) => {
        if (imagePreviews[index] && imagePreviews[index].startsWith('blob:')) {
            URL.revokeObjectURL(imagePreviews[index]);
        }

        const newFiles = imageFiles.filter((_, i) => i !== index);
        const newPreviews = imagePreviews.filter((_, i) => i !== index);

        setImageFiles(newFiles);
        setImagePreviews(newPreviews);
    };

    // Clean up previews ONLY on unmount to prevent memory leaks
    useEffect(() => {
        return () => {
            previewsRef.current.forEach(url => {
                if (url && url.startsWith('blob:')) URL.revokeObjectURL(url);
            });
        };
    }, []);

    const handleSubmit = async (e) => {
        e.preventDefault();
        
        // Mark all fields as touched immediately
        setTouched({
            title: true,
            price: true,
            category: true,
            description: true,
            photos: true,
        });

        setLoading(true);
        setUploadProgress('');
        setError(null);
        isSubmittingRef.current = true;

        try {
            // Client-side input validations
            if (imageFiles.length === 0) {
                throw new Error('Please add at least 1 photo for your listing');
            }

            const titleTrimmed = formData.title.trim();
            const descriptionTrimmed = formData.description.trim();
            const campusTrimmed = formData.campus.trim();

            if (titleTrimmed.length < 3) {
                throw new Error('Title must be at least 3 characters long');
            }
            if (descriptionTrimmed.length < 10) {
                throw new Error('Description must be at least 10 characters long');
            }

            const priceNum = parseFloat(formData.price);
            if (isNaN(priceNum) || priceNum < 0) {
                throw new Error('Price must be a non-negative number');
            }
            if (priceNum > 1000000) {
                throw new Error('Price cannot exceed ₵1,000,000');
            }

            if (!formData.category) {
                throw new Error('Please select a category');
            }

            // Step 1: Collect compressed photo payloads
            const imagesPayload = [];
            console.log('[CreateListing] imageFiles state:', imageFiles.length, 'items');
            
            if (imageFiles.length > 0) {
                for (let i = 0; i < imageFiles.length; i++) {
                    const item = imageFiles[i];
                    console.log(`[CreateListing] imageFiles[${i}]:`, {
                        hasDataUrl: !!item.dataUrl,
                        dataUrlLength: item.dataUrl ? item.dataUrl.length : 0,
                        dataUrlPrefix: item.dataUrl ? item.dataUrl.substring(0, 50) : 'NONE',
                        hasFile: !!item.file,
                        itemType: typeof item,
                        itemKeys: typeof item === 'object' ? Object.keys(item) : 'N/A'
                    });
                    
                    if (item.dataUrl) {
                        imagesPayload.push(item.dataUrl);
                    } else {
                        setUploadProgress(`Processing photo ${i + 1} of ${imageFiles.length}...`);
                        const processed = await compressProductImage(item.file || item);
                        console.log(`[CreateListing] Fallback compress result for [${i}]:`, {
                            hasDataUrl: !!processed.dataUrl,
                            dataUrlLength: processed.dataUrl ? processed.dataUrl.length : 0
                        });
                        if (processed.dataUrl) {
                            imagesPayload.push(processed.dataUrl);
                        }
                    }
                }
            }

            console.log('[CreateListing] Final imagesPayload:', imagesPayload.length, 'items');
            for (let i = 0; i < imagesPayload.length; i++) {
                console.log(`[CreateListing] imagesPayload[${i}]: length=${imagesPayload[i].length}, prefix="${imagesPayload[i].substring(0, 60)}"`);
            }

            if (imageFiles.length > 0 && imagesPayload.length === 0) {
                throw new Error('Could not process selected photos. Please re-select your photos and try again.');
            }

            setUploadProgress('Creating listing on server...');

            // Step 2: Call Server Action to handle atomic storage upload & database insert
            console.log('[CreateListing] Calling createListingAction with', imagesPayload.length, 'images');
            const result = await createListingAction({
                title: titleTrimmed,
                price: priceNum,
                category: formData.category,
                condition: formData.condition,
                description: descriptionTrimmed,
                campus: campusTrimmed || null,
                images: imagesPayload
            });

            console.log('[CreateListing] Server action result:', {
                success: result.success,
                error: result.error,
                productId: result.productId,
                debug: result.debug
            });

            if (!result.success) {
                // Include server debug info in error message
                const debugInfo = result.debug ? `\n\n[Server Debug]\n${result.debug}` : '';
                throw new Error((result.error || 'Failed to create listing') + debugInfo);
            }

            // Show debug info in console even on success
            // Step 3: Navigate directly to celebration success page
            const targetUrl = result.productId 
                ? `/dashboard/seller/create/success?id=${result.productId}`
                : '/dashboard/seller/listings';

            window.location.href = targetUrl;
            return;

        } catch (err) {
            console.error('[CreateListing] Submit error:', err);
            setError(err.message || 'Failed to create listing. Please try again.');
            isSubmittingRef.current = false;
            setLoading(false);
            setUploadProgress('');
        }
    };

    if (checkingSubscription) {
        return <LoadingScreen message="Checking access..." fullScreen={false} />;
    }

    if (!isSubscriptionFree && subscriptionStatus !== 'active' && freeListingsUsed >= 3) {
        return (
            <main className="bg-white dark:bg-[#242428] min-h-screen flex flex-col items-center justify-center p-6 text-center relative">
                <button
                    type="button"
                    onClick={() => router.back()}
                    className="absolute top-5 left-5 size-10 rounded-full flex items-center justify-center text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                    title="Close"
                    aria-label="Close"
                >
                    <DynamicLucideIcon name="close" className="text-2xl" />
                </button>
                <div className="w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center text-primary mb-6">
                    <DynamicLucideIcon name="lock" className="text-4xl" />
                </div>
                <h2 className="text-2xl font-extrabold text-gray-900 dark:text-white mb-2 tracking-tight">Free Trial Limit Reached</h2>
                <p className="text-gray-500 dark:text-gray-400 mb-8 max-w-sm">
                    You've used all 3 free trial listings. Subscribe to an active seller plan to post unlimited listings and reach more buyers across campus.
                </p>
                <Link href="/subscriptions" className="w-full max-w-xs btn-primary h-14">
                    View Subscription Plans
                </Link>
            </main>
        );
    }

    if (verificationStatus !== 'approved') {
        const isPending = verificationStatus === 'Pending';
        return (
            <main className="min-h-screen bg-slate-50 dark:bg-[#181a1d] text-gray-900 dark:text-white flex flex-col justify-between p-4 sm:p-8 relative selection:bg-primary/20">
                {/* Background decorative ambient glow */}
                <div className="pointer-events-none absolute inset-0 overflow-hidden">
                    <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-primary/10 dark:bg-primary/5 rounded-full blur-3xl" />
                </div>

                {/* Top Navigation */}
                <div className="w-full max-w-lg mx-auto flex items-center justify-between z-10">
                    <button
                        type="button"
                        onClick={() => router.back()}
                        className="size-11 rounded-full flex items-center justify-center text-gray-600 dark:text-gray-300 bg-white dark:bg-[#22262a] border border-gray-200/80 dark:border-white/10 shadow-sm hover:bg-gray-100 dark:hover:bg-white/10 transition-all active:scale-95"
                        title="Go back"
                        aria-label="Go back"
                    >
                        <DynamicLucideIcon name="arrow_back" size={20} aria-hidden="true" />
                    </button>
                    <span className="text-xs font-black uppercase tracking-widest text-gray-400 dark:text-gray-500">
                        Seller Trust & Safety
                    </span>
                    <div className="size-11" aria-hidden="true" />
                </div>

                {/* Central Card */}
                <div className="w-full max-w-lg mx-auto my-auto py-8 z-10 flex flex-col items-center text-center">
                    {/* Badge / Icon Hero */}
                    <div className="relative mb-6">
                        <div className={`size-24 rounded-3xl flex items-center justify-center shadow-xl transition-all duration-300 ${
                            isPending
                                ? 'bg-gradient-to-br from-amber-400 to-amber-600 text-white shadow-amber-500/25 ring-8 ring-amber-500/10'
                                : 'bg-gradient-to-br from-primary via-[#1da0ce] to-[#1281a8] text-white shadow-primary/30 ring-8 ring-primary/10'
                        }`}>
                            <DynamicLucideIcon
                                name={isPending ? 'schedule' : 'verified_user'}
                                size={44}
                                aria-hidden="true"
                            />
                        </div>
                        <div className={`absolute -bottom-1 -right-1 size-8 rounded-full border-2 border-white dark:border-[#181a1d] flex items-center justify-center text-white ${
                            isPending ? 'bg-amber-600' : 'bg-emerald-500'
                        }`}>
                            <DynamicLucideIcon
                                name={isPending ? 'pending' : 'lock'}
                                size={14}
                                aria-hidden="true"
                            />
                        </div>
                    </div>

                    {/* Pill Status */}
                    <div className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider mb-4 border ${
                        isPending
                            ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/20'
                            : 'bg-primary/10 text-primary border-primary/20'
                    }`}>
                        <span className={`size-2 rounded-full ${isPending ? 'bg-amber-500 animate-pulse' : 'bg-primary'}`} />
                        {isPending ? 'Review In Progress' : 'Action Required'}
                    </div>

                    {/* Headline */}
                    <h2 className="text-2xl sm:text-3xl font-black text-gray-900 dark:text-white tracking-tight mb-3">
                        {isPending ? 'Verification Pending' : 'Verification Required'}
                    </h2>

                    {/* Subtitle description */}
                    <p className="text-sm sm:text-base text-gray-600 dark:text-gray-300 max-w-md leading-relaxed mb-8">
                        {isPending
                            ? 'Your student credentials are under administrative review. Once approved, you can immediately post and manage listings on campus.'
                            : 'To keep our campus marketplace safe, authentic, and scam-free, all sellers must complete student identity verification before listing.'}
                    </p>

                    {/* Value Propositions / Why Verify */}
                    <div className="w-full bg-white dark:bg-[#202428] rounded-2xl border border-gray-200/80 dark:border-white/10 p-4 sm:p-5 text-left space-y-3.5 shadow-sm mb-8">
                        <div className="flex items-start gap-3">
                            <div className="size-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
                                <DynamicLucideIcon name="shield_check" size={18} aria-hidden="true" />
                            </div>
                            <div>
                                <h4 className="text-xs sm:text-sm font-bold text-gray-900 dark:text-white">
                                    Verified Student Badge
                                </h4>
                                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                    Earn trusted buyer interest with a verified badge on your profile and listings.
                                </p>
                            </div>
                        </div>

                        <div className="border-t border-gray-100 dark:border-white/5" />

                        <div className="flex items-start gap-3">
                            <div className="size-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
                                <DynamicLucideIcon name="lock" size={18} aria-hidden="true" />
                            </div>
                            <div>
                                <h4 className="text-xs sm:text-sm font-bold text-gray-900 dark:text-white">
                                    Protected Escrow & Payouts
                                </h4>
                                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                    Safe transactions backed by KART campus escrow and seamless wallet withdrawals.
                                </p>
                            </div>
                        </div>

                        <div className="border-t border-gray-100 dark:border-white/5" />

                        <div className="flex items-start gap-3">
                            <div className="size-8 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
                                <DynamicLucideIcon name="schedule" size={18} aria-hidden="true" />
                            </div>
                            <div>
                                <h4 className="text-xs sm:text-sm font-bold text-gray-900 dark:text-white">
                                    Takes Less Than 2 Minutes
                                </h4>
                                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                    Quick student ID check and selfie scan to confirm your enrollment status.
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* Actions */}
                    <div className="w-full flex flex-col gap-3">
                        <Link
                            href="/dashboard/settings/verify"
                            className="w-full h-13 sm:h-14 bg-primary hover:bg-[#159ac6] active:scale-[0.99] text-white rounded-2xl font-bold text-base flex items-center justify-center gap-2 shadow-lg shadow-primary/25 transition-all"
                        >
                            <DynamicLucideIcon name={isPending ? 'schedule' : 'verified_user'} size={20} aria-hidden="true" />
                            <span>{isPending ? 'Check Verification Status' : 'Verify Identity Now'}</span>
                            <DynamicLucideIcon name="arrow_forward" size={18} aria-hidden="true" />
                        </Link>

                        <button
                            type="button"
                            onClick={() => router.back()}
                            className="w-full h-11 text-xs sm:text-sm font-bold text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
                        >
                            Return to Dashboard
                        </button>
                    </div>
                </div>

                {/* Bottom Trust Microcopy */}
                <div className="w-full max-w-lg mx-auto text-center z-10 pt-4">
                    <p className="text-[11px] text-gray-400 dark:text-gray-500 flex items-center justify-center gap-1.5">
                        <DynamicLucideIcon name="lock" size={13} aria-hidden="true" />
                        <span>Your identity documents are encrypted and kept strictly confidential.</span>
                    </p>
                </div>
            </main>
        );
    }

    return (
        <main className="bg-white dark:bg-[#242428] font-display text-gray-900 dark:text-white min-h-screen flex flex-col pt-4">
            {/* Main Content Area */}
            <form onSubmit={handleSubmit} className="flex-1 pb-36 relative max-w-[430px] mx-auto w-full">
                {/* Header with Close Button */}
                <div className="px-4 mb-2 flex items-center justify-between">
                    <button
                        type="button"
                        onClick={handleClose}
                        disabled={loading}
                        className="size-10 rounded-full flex items-center justify-center text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors disabled:opacity-50"
                        title="Close"
                        aria-label="Close creation"
                    >
                        <DynamicLucideIcon name="close" className="text-2xl" />
                    </button>
                    <h1 className="text-lg font-extrabold text-gray-900 dark:text-white flex-1 text-center pr-10">
                        Create Listing
                    </h1>
                </div>
                {/* Free Trial Banner */}
                {!isSubscriptionFree && subscriptionStatus !== 'active' && (
                    <div className="mx-4 mb-4 p-3.5 bg-gradient-to-r from-amber-500/15 via-amber-500/10 to-transparent border border-amber-500/30 rounded-2xl flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                                <DynamicLucideIcon name="stars" className="text-xl" />
                            </div>
                            <div>
                                <div className="text-xs font-black text-gray-900 dark:text-white flex items-center gap-1.5">
                                    <span>Free Trial:</span>
                                    <span className="text-amber-600 dark:text-amber-400">{Math.max(0, 3 - freeListingsUsed)} of 3</span>
                                    <span>remaining</span>
                                </div>
                                <div className="text-[11px] text-gray-500 dark:text-gray-400">
                                    Post up to 3 listings free before subscribing.
                                </div>
                            </div>
                        </div>
                        <Link 
                            href="/subscriptions" 
                            className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 active:scale-95 text-white rounded-xl text-xs font-bold shrink-0 transition-all shadow-sm"
                        >
                            Upgrade
                        </Link>
                    </div>
                )}

                {error && (
                    <div className="mx-4 mt-4 p-4 bg-red-50 dark:bg-red-900/10 border border-red-100 dark:border-red-900/30 rounded-xl text-red-600 dark:text-red-400 text-sm font-medium">
                        {error}
                    </div>
                )}

                {/* Photo Upload Section */}
                <section className="p-4">
                    <div className="grid grid-cols-2 gap-3">
                        {imagePreviews.map((url, index) => (
                            <div key={url + index} className="relative aspect-[4/3] rounded-2xl overflow-hidden border border-gray-100 dark:border-gray-800 shadow-sm animate-fade-in group bg-white dark:bg-gray-800">
                                <img 
                                    src={url} 
                                    className="w-full h-full object-cover bg-white dark:bg-gray-800" 
                                    alt={`Preview ${index + 1}`}
                                    onError={(e) => {
                                        const orig = imageFiles[index]?.originalSrc;
                                        if (orig && e.currentTarget.src !== orig) {
                                            e.currentTarget.src = orig;
                                        }
                                    }}
                                />
                                
                                {/* Top-right remove button */}
                                <button
                                    type="button"
                                    disabled={loading}
                                    onClick={() => removeImage(index)}
                                    className="absolute top-2 right-2 bg-red-500/90 hover:bg-red-600 text-white rounded-full p-1.5 shadow-md transition-all opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transform translate-y-0 sm:translate-y-1 sm:group-hover:translate-y-0 disabled:opacity-50"
                                    title="Remove photo"
                                    aria-label="Remove photo"
                                >
                                    <DynamicLucideIcon name="close" className="text-[14px]" />
                                </button>

                                {/* Bottom-right actions: Crop & Replace */}
                                <div className="absolute bottom-2 right-2 flex items-center gap-1.5 opacity-100 transition-all">
                                    <button
                                        type="button"
                                        disabled={loading}
                                        onClick={() => openReCrop(index)}
                                        className="bg-black/60 hover:bg-primary text-white backdrop-blur-md rounded-lg px-2 py-1 text-[10px] font-bold shadow-md transition-all flex items-center gap-1 border border-white/20 active:scale-95 disabled:opacity-50"
                                        title="Crop photo"
                                        aria-label="Crop photo"
                                    >
                                        <DynamicLucideIcon name="crop" className="text-[12px]" />
                                        <span>Crop</span>
                                    </button>

                                    <button
                                        type="button"
                                        disabled={loading}
                                        onClick={() => setSourceModal({ isOpen: true, replaceIndex: index })}
                                        className={`bg-black/60 hover:bg-white/30 text-white backdrop-blur-md rounded-lg p-1 shadow-md transition-all cursor-pointer border border-white/20 active:scale-95 ${loading ? 'pointer-events-none opacity-50' : ''}`}
                                        title="Replace photo"
                                        aria-label="Replace photo"
                                    >
                                        <DynamicLucideIcon name="sync" className="text-[12px]" />
                                    </button>
                                </div>

                                {index === 0 && (
                                    <div className="absolute top-2 left-2 bg-[#1daddd] text-white text-[9px] font-black uppercase tracking-widest px-2 py-1 rounded-lg shadow-sm border border-white/20 z-10">
                                        Main
                                    </div>
                                )}
                            </div>
                        ))}

                        {imageFiles.length < 5 && (
                            <button
                                type="button"
                                disabled={loading}
                                onClick={() => {
                                    markTouched('photos');
                                    setSourceModal({ isOpen: true, replaceIndex: null });
                                }}
                                className={`cursor-pointer block text-left ${loading ? 'pointer-events-none opacity-50' : ''}`}
                            >
                                <div className={`aspect-[4/3] w-full rounded-2xl border-2 border-dashed ${
                                    touched.photos && imageFiles.length === 0
                                        ? 'border-red-400 dark:border-red-500/60 bg-red-500/5'
                                        : 'border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#2E2E32]'
                                } flex flex-col items-center justify-center gap-2 transition-all duration-300 hover:border-[#1daddd] hover:bg-[#1daddd]/5 active:scale-[0.98]`}>
                                    <div className={`size-10 rounded-full ${
                                        touched.photos && imageFiles.length === 0
                                            ? 'bg-red-500/10 text-red-500'
                                            : 'bg-[#1daddd]/10 text-[#1daddd]'
                                    } flex items-center justify-center`}>
                                        <DynamicLucideIcon name="add_a_photo" />
                                    </div>
                                    <div className="text-center">
                                        <p className={`${touched.photos && imageFiles.length === 0 ? 'text-red-500' : 'text-[#1daddd]'} font-bold text-xs uppercase tracking-widest`}>
                                            {imageFiles.length === 0 ? 'Add Photo' : 'Add More'}
                                        </p>
                                        <p className="text-gray-400 text-[9px] font-medium mt-0.5">
                                            Camera & Gallery
                                        </p>
                                    </div>
                                </div>
                            </button>
                        )}
                    </div>
                    {touched.photos && imageFiles.length === 0 && (
                        <p className="mt-2 text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-1.5 ml-1 animate-fade-in">
                            <DynamicLucideIcon name="error" className="text-sm shrink-0" />
                            <span>Please add at least 1 photo of your item</span>
                        </p>
                    )}
                </section>

                {/* Form Fields */}
                <section className="px-4 space-y-6">
                    {/* Item Name */}
                    {(() => {
                        const titleTrimmed = (formData.title || '').trim();
                        const isTitleEmpty = titleTrimmed.length === 0;
                        const isTitleTooShort = !isTitleEmpty && titleTrimmed.length < 3;
                        const isTitleValid = titleTrimmed.length >= 3;
                        const showTitleError = (touched.title || isTitleTooShort) && !isTitleValid;
                        const charsNeeded = Math.max(0, 3 - titleTrimmed.length);

                        return (
                            <div className="space-y-2">
                                <div className="flex items-center justify-between ml-1">
                                    <label className="block text-sm font-semibold text-gray-800 dark:text-gray-200" htmlFor="title">
                                        Title
                                    </label>
                                    {isTitleValid ? (
                                        <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 bg-emerald-500/10 px-2.5 py-0.5 rounded-full animate-fade-in">
                                            <DynamicLucideIcon name="check_circle" className="text-xs" />
                                            <span>Valid</span>
                                        </span>
                                    ) : showTitleError ? (
                                        <span className="text-[11px] font-bold text-red-600 dark:text-red-400 flex items-center gap-1 bg-red-500/10 px-2.5 py-0.5 rounded-full animate-pulse">
                                            <DynamicLucideIcon name="info" className="text-xs" />
                                            <span>{isTitleEmpty ? 'Required' : `${charsNeeded} more needed`}</span>
                                        </span>
                                    ) : (
                                        <span className="text-[11px] font-medium text-gray-400 dark:text-gray-500">Min. 3 chars</span>
                                    )}
                                </div>
                                <input
                                    required
                                    disabled={loading}
                                    maxLength={80}
                                    className={`w-full bg-[#F5F5F5] dark:bg-[#2E2E32] rounded-xl px-4 py-4 text-base font-medium text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none transition-all disabled:opacity-50 ${
                                        showTitleError
                                            ? 'ring-2 ring-red-500/60 dark:ring-red-500/60 focus:ring-2 focus:ring-red-500'
                                            : isTitleValid
                                                ? 'ring-1 ring-emerald-500/30 dark:ring-emerald-500/30 focus:ring-2 focus:ring-emerald-500/50'
                                                : 'border-none focus:ring-2 focus:ring-primary/50'
                                    }`}
                                    id="title"
                                    name="title"
                                    placeholder="What are you selling?"
                                    type="text"
                                    value={formData.title}
                                    onChange={handleChange}
                                    onBlur={() => markTouched('title')}
                                />
                                {showTitleError && (
                                    <p className="text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-1 ml-1 animate-fade-in">
                                        <DynamicLucideIcon name="error" className="text-sm shrink-0" />
                                        <span>{isTitleEmpty ? 'Title is required (at least 3 characters)' : `Title must be at least 3 characters long (${charsNeeded} more needed)`}</span>
                                    </p>
                                )}
                            </div>
                        );
                    })()}

                    {/* Price & Category Grid */}
                    <div className="grid grid-cols-2 gap-4">
                        {/* Price Field */}
                        {(() => {
                            const priceStr = formData.price !== undefined && formData.price !== null ? String(formData.price).trim() : '';
                            const priceNum = parseFloat(priceStr);
                            const isPriceEmpty = priceStr.length === 0;
                            const isPriceInvalid = !isPriceEmpty && (isNaN(priceNum) || priceNum < 0 || priceNum > 1000000);
                            const isPriceValid = !isPriceEmpty && !isNaN(priceNum) && priceNum >= 0 && priceNum <= 1000000;
                            const showPriceError = (touched.price || isPriceInvalid) && !isPriceValid;

                            return (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between ml-1">
                                        <label className="block text-sm font-semibold text-gray-800 dark:text-gray-200" htmlFor="price">
                                            Price
                                        </label>
                                        {isPriceValid ? (
                                            <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 bg-emerald-500/10 px-2 py-0.5 rounded-full animate-fade-in">
                                                <DynamicLucideIcon name="check_circle" className="text-xs" />
                                                <span>Valid</span>
                                            </span>
                                        ) : showPriceError ? (
                                            <span className="text-[11px] font-bold text-red-600 dark:text-red-400 flex items-center gap-1 bg-red-500/10 px-2 py-0.5 rounded-full animate-pulse">
                                                <span>{isPriceEmpty ? 'Required' : 'Invalid'}</span>
                                            </span>
                                        ) : null}
                                    </div>
                                    <div className="relative">
                                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 font-bold">₵</span>
                                        <input
                                            required
                                            disabled={loading}
                                            min="0.00"
                                            max="1000000.00"
                                            className={`w-full bg-[#F5F5F5] dark:bg-[#2E2E32] rounded-xl pl-8 pr-4 py-4 text-base font-medium text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none transition-all disabled:opacity-50 ${
                                                showPriceError
                                                    ? 'ring-2 ring-red-500/60 dark:ring-red-500/60 focus:ring-2 focus:ring-red-500'
                                                    : isPriceValid
                                                        ? 'ring-1 ring-emerald-500/30 dark:ring-emerald-500/30 focus:ring-2 focus:ring-emerald-500/50'
                                                        : 'border-none focus:ring-2 focus:ring-primary/50'
                                            }`}
                                            id="price"
                                            name="price"
                                            placeholder="0.00"
                                            type="number"
                                            step="0.01"
                                            value={formData.price}
                                            onChange={handleChange}
                                            onBlur={() => markTouched('price')}
                                        />
                                    </div>
                                    {showPriceError && (
                                        <p className="text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-1 ml-1 animate-fade-in">
                                            <DynamicLucideIcon name="error" className="text-sm shrink-0" />
                                            <span>{isPriceEmpty ? 'Price is required' : priceNum > 1000000 ? 'Max ₵1,000,000' : 'Enter a valid price'}</span>
                                        </p>
                                    )}
                                </div>
                            );
                        })()}

                        {/* Category Field */}
                        {(() => {
                            const isCategoryEmpty = !formData.category;
                            const showCategoryError = touched.category && isCategoryEmpty;
                            const isCategoryValid = !isCategoryEmpty;

                            return (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between ml-1">
                                        <label className="block text-sm font-semibold text-gray-800 dark:text-gray-200" htmlFor="category">
                                            Category
                                        </label>
                                        {isCategoryValid ? (
                                            <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 bg-emerald-500/10 px-2 py-0.5 rounded-full animate-fade-in">
                                                <DynamicLucideIcon name="check_circle" className="text-xs" />
                                                <span>Valid</span>
                                            </span>
                                        ) : showCategoryError ? (
                                            <span className="text-[11px] font-bold text-red-600 dark:text-red-400 flex items-center gap-1 bg-red-500/10 px-2 py-0.5 rounded-full animate-pulse">
                                                <span>Required</span>
                                            </span>
                                        ) : null}
                                    </div>
                                    <CategorySelector
                                        id="category"
                                        value={formData.category}
                                        hasError={showCategoryError}
                                        onChange={(category) => {
                                            setFormData((prev) => ({ ...prev, category }));
                                            markTouched('category');
                                        }}
                                        onBlur={() => markTouched('category')}
                                        disabled={loading}
                                    />
                                    {showCategoryError && (
                                        <p className="text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-1 ml-1 animate-fade-in">
                                            <DynamicLucideIcon name="error" className="text-sm shrink-0" />
                                            <span>Please select a category</span>
                                        </p>
                                    )}
                                </div>
                            );
                        })()}
                    </div>

                    {/* Condition Chips */}
                    <div className="space-y-2">
                        <label className="block text-sm font-semibold text-gray-800 dark:text-gray-200 ml-1" id="condition-label">Condition</label>
                        <div role="radiogroup" aria-labelledby="condition-label" className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                            {['New', 'Like New', 'Good', 'Fair', 'Acceptable'].map((cond) => (
                                <button
                                    key={cond}
                                    type="button"
                                    role="radio"
                                    aria-checked={formData.condition === cond}
                                    disabled={loading}
                                    onClick={() => handleConditionChange(cond)}
                                    className={`chip ${formData.condition === cond ? 'chip-active shadow-lg shadow-primary/25' : 'chip-inactive'} disabled:opacity-50`}
                                >
                                    {cond}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Location */}
                    <div className="space-y-2 relative">
                        <label className="block text-sm font-semibold text-gray-800 dark:text-gray-200 ml-1" htmlFor="campus">Location</label>
                        <div className="relative">
                            <input
                                disabled={loading}
                                className="w-full bg-[#F5F5F5] dark:bg-[#2E2E32] border-none rounded-xl px-4 py-4 pr-10 text-base font-medium text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-primary/50 transition-shadow disabled:opacity-50"
                                id="campus"
                                name="campus"
                                placeholder="Search by name, abbreviation (e.g. UG), or region..."
                                type="text"
                                value={campusSearch}
                                onChange={(e) => {
                                    setCampusSearch(e.target.value);
                                    setFormData(prev => ({ ...prev, campus: e.target.value }));
                                    setShowCampusDropdown(true);
                                }}
                                onFocus={() => setShowCampusDropdown(true)}
                                onBlur={() => {
                                    // Delay to let click event on option fire before dropdown hides
                                    setTimeout(() => setShowCampusDropdown(false), 250);
                                }}
                            />
                            <div className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">
                                <DynamicLucideIcon name="search" className="text-xl" />
                            </div>
                        </div>

                        {/* Search Results Dropdown */}
                        {showCampusDropdown && (
                            <div className="absolute z-50 w-full mt-1 bg-white dark:bg-[#2E2E32] border border-gray-100 dark:border-gray-800 rounded-xl shadow-xl max-h-60 overflow-y-auto scrollbar-thin animate-fade-in">
                                {campuses.filter(c => {
                                    const q = campusSearch.toLowerCase();
                                    return (
                                        c.name.toLowerCase().includes(q) ||
                                        c.abbreviation.toLowerCase().includes(q) ||
                                        c.region.toLowerCase().includes(q)
                                    );
                                }).length > 0 ? (
                                    campuses.filter(c => {
                                        const q = campusSearch.toLowerCase();
                                        return (
                                            c.name.toLowerCase().includes(q) ||
                                            c.abbreviation.toLowerCase().includes(q) ||
                                            c.region.toLowerCase().includes(q)
                                        );
                                    }).map((c) => (
                                        <button
                                            key={c.id}
                                            type="button"
                                            onClick={() => {
                                                setFormData(prev => ({ ...prev, campus: c.name }));
                                                setCampusSearch(c.name);
                                                setShowCampusDropdown(false);
                                            }}
                                            className="w-full px-4 py-3 text-left hover:bg-primary/5 hover:text-primary transition-colors flex flex-col gap-0.5 border-b border-gray-50 dark:border-gray-800/50 last:border-none"
                                        >
                                            <span className="text-sm font-black text-gray-900 dark:text-white">
                                                {c.name} ({c.abbreviation})
                                            </span>
                                            <span className="text-[10px] text-gray-400 dark:text-gray-500 font-bold uppercase tracking-wider">
                                                {c.region}
                                            </span>
                                        </button>
                                    ))
                                ) : (
                                    <div className="px-4 py-3 text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                                        No campuses found. You can keep typing to use a custom location.
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Description */}
                    {(() => {
                        const descTrimmed = (formData.description || '').trim();
                        const descLength = descTrimmed.length;
                        const hasStarted = (formData.description || '').length > 0;
                        const isDescEmpty = descLength === 0;
                        const isDescTooShort = !isDescEmpty && descLength < 10;
                        const isDescValid = descLength >= 10;
                        const showDescError = (touched.description || isDescTooShort) && !isDescValid;
                        const charsNeeded = Math.max(0, 10 - descLength);

                        return (
                            <div className="space-y-2 pb-6">
                                <div className="flex items-center justify-between ml-1">
                                    <label className="block text-sm font-semibold text-gray-800 dark:text-gray-200" htmlFor="description">
                                        Description
                                    </label>
                                    {isDescValid ? (
                                        <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 bg-emerald-500/10 px-2.5 py-0.5 rounded-full animate-fade-in">
                                            <DynamicLucideIcon name="check_circle" className="text-xs" />
                                            <span>Valid length</span>
                                        </span>
                                    ) : isDescTooShort ? (
                                        <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 flex items-center gap-1 bg-amber-500/10 px-2.5 py-0.5 rounded-full animate-pulse">
                                            <DynamicLucideIcon name="info" className="text-xs" />
                                            <span>{charsNeeded} more {charsNeeded === 1 ? 'char' : 'chars'} needed</span>
                                        </span>
                                    ) : showDescError ? (
                                        <span className="text-[11px] font-bold text-red-600 dark:text-red-400 flex items-center gap-1 bg-red-500/10 px-2.5 py-0.5 rounded-full animate-pulse">
                                            <span>Required</span>
                                        </span>
                                    ) : (
                                        <span className="text-[11px] font-medium text-gray-400 dark:text-gray-500">
                                            Min. 10 characters
                                        </span>
                                    )}
                                </div>

                                <div className="relative">
                                    <textarea
                                        required
                                        disabled={loading}
                                        aria-describedby="char-counter desc-live-feedback"
                                        className={`w-full bg-[#F5F5F5] dark:bg-[#2E2E32] rounded-2xl px-4 py-4 text-base font-normal text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none transition-all resize-none disabled:opacity-50 ${
                                            isDescTooShort
                                                ? 'ring-2 ring-amber-500/60 dark:ring-amber-500/60 focus:ring-2 focus:ring-amber-500'
                                                : showDescError && isDescEmpty
                                                    ? 'ring-2 ring-red-500/60 dark:ring-red-500/60 focus:ring-2 focus:ring-red-500'
                                                    : isDescValid
                                                        ? 'ring-1 ring-emerald-500/30 dark:ring-emerald-500/30 focus:ring-2 focus:ring-emerald-500/50'
                                                        : 'border-none focus:ring-2 focus:ring-primary/50'
                                        }`}
                                        id="description"
                                        name="description"
                                        placeholder="Describe the item details, defects, or preferred pickup location..."
                                        rows="5"
                                        value={formData.description}
                                        onChange={handleChange}
                                        onBlur={() => markTouched('description')}
                                        maxLength={300}
                                    ></textarea>
                                </div>

                                {/* Visual Progress Bar toward 10 chars requirement */}
                                {hasStarted && (
                                    <div className="w-full bg-gray-200 dark:bg-gray-700/60 h-1.5 rounded-full overflow-hidden transition-all">
                                        <div
                                            className={`h-full transition-all duration-300 rounded-full ${
                                                isDescValid ? 'bg-emerald-500' : 'bg-amber-500'
                                            }`}
                                            style={{ width: `${Math.min(100, (descLength / 10) * 100)}%` }}
                                        />
                                    </div>
                                )}

                                <div className="flex items-center justify-between px-1" id="desc-live-feedback">
                                    <div>
                                        {isDescTooShort ? (
                                            <p className="text-xs font-bold text-amber-600 dark:text-amber-400 flex items-center gap-1 animate-fade-in">
                                                <DynamicLucideIcon name="error" className="text-sm shrink-0" />
                                                <span>Description must be at least 10 characters long</span>
                                            </p>
                                        ) : showDescError && isDescEmpty ? (
                                            <p className="text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-1 animate-fade-in">
                                                <DynamicLucideIcon name="error" className="text-sm shrink-0" />
                                                <span>Description is required (minimum 10 characters)</span>
                                            </p>
                                        ) : isDescValid ? (
                                            <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 animate-fade-in">
                                                <DynamicLucideIcon name="check" className="text-sm shrink-0" />
                                                <span>Ready to post</span>
                                            </p>
                                        ) : (
                                            <p className="text-xs text-gray-400 dark:text-gray-500">
                                                Please enter at least 10 characters
                                            </p>
                                        )}
                                    </div>
                                    <p
                                        id="char-counter"
                                        aria-live="polite"
                                        className={`text-xs font-semibold transition-colors ${
                                            isDescTooShort
                                                ? 'text-amber-600 dark:text-amber-400'
                                                : showDescError && isDescEmpty
                                                    ? 'text-red-600 dark:text-red-400'
                                                    : isDescValid
                                                        ? 'text-emerald-600 dark:text-emerald-400'
                                                        : 'text-gray-400 dark:text-gray-500'
                                        }`}
                                    >
                                        {formData.description.length}/300
                                    </p>
                                </div>
                            </div>
                        );
                    })()}


                </section>

                {/* Sticky Bottom Action Bar */}
                <footer className="fixed bottom-0 left-0 right-0 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] bg-white/90 dark:bg-[#242428]/90 backdrop-blur-md border-t border-gray-100 dark:border-gray-800 z-[100]">
                    <div className="max-w-[430px] mx-auto w-full">
                        <button
                            type="submit"
                            disabled={loading}
                            className="btn-primary w-full h-14 shadow-xl shadow-primary/20 disabled:opacity-50"
                        >
                            <span>{loading ? (uploadProgress || 'Posting...') : 'Post Item'}</span>
                            {!loading && <DynamicLucideIcon name="arrow_forward" className="text-xl" />}
                        </button>
                    </div>
                </footer>
            </form>

            {/* Photo Source Selector Modal (Camera vs Gallery) */}
            <PhotoSourceModal
                isOpen={sourceModal.isOpen}
                onClose={() => setSourceModal({ isOpen: false, replaceIndex: null })}
                onOpenInAppCamera={(replaceIndex) => setCameraModal({ isOpen: true, replaceIndex })}
                onFilesSelected={handleFilesSelected}
                replaceIndex={sourceModal.replaceIndex}
                remainingSlots={5 - imageFiles.length}
            />

            {/* In-App Live Camera Viewfinder Modal */}
            <InAppCameraModal
                isOpen={cameraModal.isOpen}
                onClose={() => setCameraModal({ isOpen: false, replaceIndex: null })}
                onPhotosCaptured={handleFilesSelected}
                maxPhotos={5 - imageFiles.length}
                replaceIndex={cameraModal.replaceIndex}
            />

            {/* Image Cropping Modal */}
            <ImageCropModal
                isOpen={cropModal.isOpen}
                images={cropModal.images}
                onCropDone={handleCropDone}
                onCancel={() => setCropModal({ isOpen: false, images: [], replaceIndex: null })}
            />

            {/* Discard Confirmation Modal */}
            {showDiscardModal && (
                <div 
                    className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="discard-title"
                >
                    <div 
                        className="relative w-full max-w-[320px] bg-white dark:bg-[#1a1d21] rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 ring-1 ring-black/5 dark:ring-white/10"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Decorative Top Accent */}
                        <div className="absolute top-0 left-0 w-full h-24 bg-gradient-to-b from-amber-500/10 to-transparent pointer-events-none" />

                        <div className="flex flex-col items-center pt-7 px-6 pb-6 relative z-10">
                            {/* Icon Wrapper */}
                            <div className="size-14 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mb-4 ring-4 ring-amber-500/10">
                                <DynamicLucideIcon name="warning" className="text-2xl" />
                            </div>

                            {/* Text Content */}
                            <h2 id="discard-title" className="text-xl font-extrabold text-gray-900 dark:text-white text-center tracking-tight mb-2">
                                Discard Listing?
                            </h2>
                            <p className="text-center text-gray-500 dark:text-gray-400 text-sm leading-relaxed mb-6">
                                You have unsaved changes. If you leave now, the information you entered will be lost.
                            </p>

                            {/* Action Buttons */}
                            <div className="w-full space-y-2.5">
                                <button
                                    type="button"
                                    onClick={handleConfirmDiscard}
                                    className="w-full h-11 flex items-center justify-center rounded-xl bg-red-500 hover:bg-red-600 active:scale-[0.98] transition-all text-white font-bold text-sm tracking-wide shadow-md shadow-red-500/20"
                                >
                                    Discard Changes
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowDiscardModal(false)}
                                    className="w-full h-11 flex items-center justify-center rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 active:scale-[0.98] transition-all text-gray-700 dark:text-gray-200 font-semibold text-sm"
                                >
                                    Keep Editing
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </main>
    );
}
