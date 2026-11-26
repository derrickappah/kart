import { createClient, createServiceRoleClient } from '../../../../utils/supabase/server';
import { redirect } from 'next/navigation';
import UserManagementClient from './UserManagementClient';

export default async function AdminUsersPage({ searchParams }) {
    const sParams = await searchParams;
    const q = sParams?.q ? sParams.q.trim() : '';
    const campus = sParams?.campus || '';
    const status = sParams?.status || '';
    const role = sParams?.role || '';
    const verified = sParams?.verified || '';
    const sort = sParams?.sort || 'newest';
    const page = Math.max(1, parseInt(sParams?.page || '1', 10));
    const pageSize = 20;

    const supabase = await createClient();

    // Auth verification
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) redirect('/login');

    const adminSupabase = createServiceRoleClient();

    // Fetch aggregated user counts via SQL RPC + campus_locations (not nonexistent campuses table)
    const [kpiResult, campusesResult] = await Promise.all([
        adminSupabase.rpc('get_admin_dashboard_kpis'),
        adminSupabase.from('campus_locations').select('name, abbreviation').order('name', { ascending: true }).limit(100)
    ]);

    const kpis = kpiResult.data;
    const campusesList = campusesResult.data || [];

    let stats;
    if (!kpiResult.error && kpis?.users) {
        stats = {
            total: Number(kpis.users.total || 0),
            active: Number(kpis.users.active || 0),
            admins: Number(kpis.users.admins || 0),
            banned: Number(kpis.users.banned || 0),
            verified: Number(kpis.users.verified || 0)
        };
    } else {
        const [totalR, adminsR, bannedR, verifiedR] = await Promise.all([
            adminSupabase.from('profiles').select('id', { count: 'estimated', head: true }),
            adminSupabase.from('profiles').select('id', { count: 'estimated', head: true }).eq('is_admin', true),
            adminSupabase.from('profiles').select('id', { count: 'estimated', head: true }).eq('banned', true),
            adminSupabase.from('profiles').select('id', { count: 'estimated', head: true }).eq('is_verified', true),
        ]);
        const total = totalR.count || 0;
        const banned = bannedR.count || 0;
        stats = {
            total,
            active: Math.max(0, total - banned),
            admins: adminsR.count || 0,
            banned,
            verified: verifiedR.count || 0,
        };
    }

    // Filtered users query (explicit safe columns, never exposing delivery_pin_hash)
    let query = adminSupabase
        .from('profiles')
        .select('id, email, display_name, full_name, phone, campus, avatar_url, is_admin, banned, is_verified, verification_status, average_rating, total_reviews, followers_count, following_count, created_at, updated_at', { count: 'estimated' });

    if (q) {
        const safeQ = q.replace(/[,%*()\\]/g, '').slice(0, 100);
        if (safeQ) {
            query = query.or(`email.ilike.%${safeQ}%,display_name.ilike.%${safeQ}%,phone.ilike.%${safeQ}%`);
        }
    }

    if (campus) {
        query = query.eq('campus', campus);
    }

    if (status === 'Active') {
        query = query.eq('banned', false);
    } else if (status === 'Banned') {
        query = query.eq('banned', true);
    }

    if (role === 'admin') {
        query = query.eq('is_admin', true);
    } else if (role === 'user') {
        query = query.eq('is_admin', false);
    }

    if (verified === 'true') {
        query = query.eq('is_verified', true);
    } else if (verified === 'false') {
        query = query.eq('is_verified', false);
    }

    // Apply sorting
    if (sort === 'oldest') {
        query = query.order('created_at', { ascending: true });
    } else if (sort === 'name_asc') {
        query = query.order('display_name', { ascending: true, nullsFirst: false });
    } else if (sort === 'name_desc') {
        query = query.order('display_name', { ascending: false, nullsFirst: false });
    } else {
        // default newest
        query = query.order('created_at', { ascending: false });
    }

    // Apply pagination range
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    query = query.range(from, to);

    const { data: users, count: totalFiltered, error } = await query;

    if (error) {
        console.error('Error fetching admin users:', error);
    }

    return (
        <div className="space-y-6">
            <UserManagementClient
                initialUsers={users || []}
                stats={stats}
                totalFiltered={totalFiltered ?? (users?.length || 0)}
                currentPage={page}
                pageSize={pageSize}
                campuses={campusesList}
                currentFilters={{
                    q,
                    campus,
                    status,
                    role,
                    verified,
                    sort
                }}
            />
        </div>
    );
}


