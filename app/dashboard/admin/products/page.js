import { createClient, createServiceRoleClient } from '../../../../utils/supabase/server';
import { redirect } from 'next/navigation';
import ProductModerationClient from './ProductModerationClient';

export default async function AdminProductsPage({ searchParams }) {
    const sParams = await searchParams;
    const q = sParams?.q ? sParams.q.trim() : '';
    const category = sParams?.category || '';
    const status = sParams?.status || '';
    const minPrice = sParams?.minPrice || '';
    const maxPrice = sParams?.maxPrice || '';
    const sort = sParams?.sort || 'newest';
    const page = Math.max(1, parseInt(sParams?.page || '1', 10));
    const pageSize = 20;

    const supabase = await createClient();

    // Auth verification
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) redirect('/login');

    const adminSupabase = createServiceRoleClient();

    // Fetch aggregated product status counts via SQL RPC (never downloading full table)
    const { data: kpis, error: kpiErr } = await adminSupabase.rpc('get_admin_dashboard_kpis');
    let stats;
    if (!kpiErr && kpis?.products) {
        stats = {
            total: Number(kpis.products.total || 0),
            active: Number(kpis.products.active || 0),
            pending: Number(kpis.products.pending || 0),
            banned: Number(kpis.products.banned || 0),
            sold: Number(kpis.products.sold || 0),
        };
    } else {
        const [totalR, activeR, pendingR, bannedR, soldR] = await Promise.all([
            adminSupabase.from('products').select('id', { count: 'estimated', head: true }),
            adminSupabase.from('products').select('id', { count: 'estimated', head: true }).eq('status', 'Active'),
            adminSupabase.from('products').select('id', { count: 'estimated', head: true }).eq('status', 'Pending'),
            adminSupabase.from('products').select('id', { count: 'estimated', head: true }).eq('status', 'Banned'),
            adminSupabase.from('products').select('id', { count: 'estimated', head: true }).eq('status', 'Sold'),
        ]);
        stats = {
            total: totalR.count || 0,
            active: activeR.count || 0,
            pending: pendingR.count || 0,
            banned: bannedR.count || 0,
            sold: soldR.count || 0,
        };
    }

    // Filtered products query with joined seller profile info
    let query = adminSupabase
        .from('products')
        .select('*, seller:profiles(id, email, display_name, avatar_url, campus, is_verified)', { count: 'estimated' });

    if (q) {
        const safeQ = q.replace(/[,%*()\\]/g, '').slice(0, 100);
        if (safeQ) {
            query = query.or(`title.ilike.%${safeQ}%,description.ilike.%${safeQ}%`);
        }
    }

    if (category) {
        query = query.eq('category', category);
    }

    if (status) {
        query = query.eq('status', status);
    }

    if (minPrice && !isNaN(parseFloat(minPrice))) {
        query = query.gte('price', parseFloat(minPrice));
    }

    if (maxPrice && !isNaN(parseFloat(maxPrice))) {
        query = query.lte('price', parseFloat(maxPrice));
    }

    // Apply sorting
    if (sort === 'oldest') {
        query = query.order('created_at', { ascending: true });
    } else if (sort === 'price_asc') {
        query = query.order('price', { ascending: true });
    } else if (sort === 'price_desc') {
        query = query.order('price', { ascending: false });
    } else {
        // default newest
        query = query.order('created_at', { ascending: false });
    }

    // Apply pagination range
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    query = query.range(from, to);

    const { data: products, count: totalFiltered, error } = await query;

    if (error) {
        console.error('Error fetching admin products:', error);
    }

    return (
        <div className="space-y-6">
            <ProductModerationClient
                initialProducts={products || []}
                stats={stats}
                totalFiltered={totalFiltered ?? (products?.length || 0)}
                currentPage={page}
                pageSize={pageSize}
                currentFilters={{
                    q,
                    category,
                    status,
                    minPrice,
                    maxPrice,
                    sort
                }}
            />
        </div>
    );
}

