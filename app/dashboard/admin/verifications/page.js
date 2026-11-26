import { createClient, createServiceRoleClient } from '../../../../utils/supabase/server';
import { createPresignedR2Url, isR2Configured } from '@/lib/r2';
import { redirect } from 'next/navigation';
import VerificationsClient from './VerificationsClient';

export default async function AdminVerificationsPage({ searchParams }) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
        redirect('/login');
    }

    // Verify if user is actually an admin server-side
    const { data: profile } = await supabase
        .from('profiles')
        .select('is_admin')
        .eq('id', user.id)
        .single();

    if (!profile || !profile.is_admin) {
        redirect('/dashboard');
    }

    let adminSupabase;
    try {
        adminSupabase = createServiceRoleClient();
    } catch {
        adminSupabase = supabase;
    }

    // Get filter from search params
    const resolvedSearchParams = await searchParams;
    const statusFilter = resolvedSearchParams?.status || 'all';

    // 1. Build bounded query for filtered verifications
    let query = adminSupabase
        .from('verification_requests')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50);

    // Apply status filter
    if (statusFilter !== 'all') {
        query = query.eq('status', statusFilter);
    }

    const [{ data: verifications, error }, { data: kpis, error: kpiErr }] = await Promise.all([
        query,
        adminSupabase.rpc('get_admin_dashboard_kpis'),
    ]);

    // Manual mapping for profiles and generating batch signed URLs for private files (R2 or Supabase Storage)
    let verificationsWithUsers = [];
    if (verifications && verifications.length > 0) {
        const userIds = [...new Set(verifications.map(v => v.user_id))];
        const { data: profiles } = await adminSupabase
            .from('profiles')
            .select('id, email, display_name, is_verified')
            .in('id', userIds);

        // Collect relative paths to sign (both student_id_image and face_image)
        const idPaths = verifications
            .map(v => v.student_id_image)
            .filter(path => path && !path.startsWith('http'));

        const facePaths = verifications
            .map(v => v.face_image)
            .filter(path => path && !path.startsWith('http'));

        const allRelativePaths = [...new Set([...idPaths, ...facePaths])];

        const signedUrlMap = {};
        if (allRelativePaths.length > 0) {
            const r2Paths = [];
            const supabasePaths = [];
            const r2Ready = isR2Configured();

            for (const p of allRelativePaths) {
                if (r2Ready && p.startsWith('verifications/')) {
                    r2Paths.push(p);
                } else {
                    supabasePaths.push(p);
                }
            }

            for (const r2Key of r2Paths) {
                try {
                    signedUrlMap[r2Key] = createPresignedR2Url({
                        method: 'GET',
                        objectKey: r2Key,
                        expiresInSeconds: 3600,
                    });
                } catch {}
            }

            if (supabasePaths.length > 0) {
                const { data: signedUrls, error: signError } = await adminSupabase.storage
                    .from('verifications')
                    .createSignedUrls(supabasePaths, 3600); // 1 hour expiry

                if (!signError && signedUrls) {
                    supabasePaths.forEach((path, idx) => {
                        if (signedUrls[idx]?.signedUrl) {
                            signedUrlMap[path] = signedUrls[idx].signedUrl;
                        }
                    });
                }
            }
        }

        verificationsWithUsers = verifications.map(verification => {
            const idPath = verification.student_id_image;
            const studentIdImage = (idPath && !idPath.startsWith('http'))
                ? (signedUrlMap[idPath] || '')
                : idPath;

            const facePath = verification.face_image;
            const faceImage = (facePath && !facePath.startsWith('http'))
                ? (signedUrlMap[facePath] || '')
                : facePath;

            return {
                ...verification,
                student_id_image: studentIdImage,
                face_image: faceImage || null,
                user: profiles?.find(p => p.id === verification.user_id) || null
            };
        });
    }

    // 2. Global Stats from SQL KPI RPC (never scanning full table)
    let stats;
    if (!kpiErr && kpis?.verifications) {
        stats = {
            total: Number(kpis.verifications.total || 0),
            pending: Number(kpis.verifications.pending || 0),
            approved: Number(kpis.verifications.approved || 0),
            rejected: Number(kpis.verifications.rejected || 0),
        };
    } else {
        const [totalR, pendingR, approvedR, rejectedR] = await Promise.all([
            adminSupabase.from('verification_requests').select('id', { count: 'estimated', head: true }),
            adminSupabase.from('verification_requests').select('id', { count: 'estimated', head: true }).eq('status', 'Pending'),
            adminSupabase.from('verification_requests').select('id', { count: 'estimated', head: true }).eq('status', 'Approved'),
            adminSupabase.from('verification_requests').select('id', { count: 'estimated', head: true }).eq('status', 'Rejected'),
        ]);
        stats = {
            total: totalR.count || 0,
            pending: pendingR.count || 0,
            approved: approvedR.count || 0,
            rejected: rejectedR.count || 0,
        };
    }

    return (
        <div className="space-y-8">
            {error && (
                <div className="bg-red-500/10 border border-red-500/20 p-4 rounded-xl text-red-500 text-sm font-medium">
                    Error loading verification requests: {error.message}
                </div>
            )}

            <VerificationsClient
                initialVerifications={verificationsWithUsers || []}
                stats={stats}
            />
        </div>
    );
}

