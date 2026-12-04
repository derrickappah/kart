'use client';

import { createClient } from '@/utils/supabase/client';
import { formatToInternationalPhone } from '@/utils/phoneUtils';

const supabase = createClient();

async function getSessionUser() {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.user || null;
}

export async function fetchProfileBundle(userId) {
    const [user, profileRes, listingsRes, walletRes] = await Promise.all([
        getSessionUser(),
        supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
        supabase.from('products').select('id', { count: 'estimated', head: true }).eq('seller_id', userId),
        supabase.from('wallets').select('balance').eq('user_id', userId).maybeSingle(),
    ]);

    const profile = profileRes.data ? { ...profileRes.data } : null;
    if (profile && 'delivery_pin_hash' in profile) {
        delete profile.delivery_pin_hash;
    }

    let followersCount = profile?.followers_count;
    let followingCount = profile?.following_count;

    // Only run follows count fallback if denormalized counters have not been backfilled yet
    if (followersCount == null || followingCount == null) {
        const [followersRes, followingRes] = await Promise.all([
            supabase.from('follows').select('id', { count: 'estimated', head: true }).eq('following_id', userId),
            supabase.from('follows').select('id', { count: 'estimated', head: true }).eq('follower_id', userId),
        ]);
        followersCount = followersCount ?? followersRes.count ?? 0;
        followingCount = followingCount ?? followingRes.count ?? 0;
    }

    return {
        user: user || { id: userId },
        profile,
        wallet: walletRes.data || null,
        stats: {
            listings: listingsRes.count || 0,
            reviews: profile?.average_rating || 0,
            followers: followersCount || 0,
            following: followingCount || 0,
        },
    };
}

export async function fetchOrdersBundle(userId) {
    const { data, error } = await supabase
        .from('orders')
        .select(`
            *,
            product:products(id, title, images, image_url),
            seller:profiles!orders_seller_id_profiles_fkey(display_name, email, is_verified)
        `)
        .eq('buyer_id', userId)
        .order('created_at', { ascending: false })
        .limit(50);

    if (error) {
        console.error('Error loading orders:', error);
    }
    return data || [];
}

export async function fetchWalletBundle(userId) {
    const { data: wallet } = await supabase
        .from('wallets')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

    let transactions = [];
    if (wallet?.id) {
        const { data: txData } = await supabase
            .from('wallet_transactions')
            .select('*, order:orders(id, product:products(title))')
            .eq('wallet_id', wallet.id)
            .order('created_at', { ascending: false })
            .limit(50);
        transactions = txData || [];
    }

    return {
        wallet: wallet || { balance: 0, pending_balance: 0 },
        transactions,
    };
}

export async function fetchWishlistBundle(userId) {
    const { data, error } = await supabase
        .from('wishlist')
        .select(`
            *,
            product:products(
                *,
                seller:profiles(
                    display_name,
                    avatar_url
                )
            )
        `)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(50);

    if (error) {
        console.error('Error loading wishlist:', error);
    }
    return data || [];
}

export async function fetchNotificationsBundle(userId) {
    const readExpiryCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [notifRes, countRes] = await Promise.all([
        supabase
            .from('notifications')
            .select('*')
            .eq('user_id', userId)
            .or(`is_read.eq.false,read_at.is.null,read_at.gt.${readExpiryCutoff}`)
            .order('created_at', { ascending: false })
            .limit(20),
        supabase
            .from('notifications')
            .select('*', { count: 'exact', head: true })
            .eq('user_id', userId)
            .eq('is_read', false),
    ]);

    return {
        notifications: notifRes.data || [],
        unreadCount: countRes.count || 0,
    };
}

export async function fetchSettingsBundle(userId) {
    const [user, profileRes, supportRes] = await Promise.all([
        getSessionUser(),
        supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
        supabase.from('platform_settings').select('value').eq('key', 'whatsapp_support_number').maybeSingle(),
    ]);

    let whatsappSupportNumber = '+233500502158';
    try {
        if (supportRes.data?.value) {
            const parsed = JSON.parse(supportRes.data.value);
            whatsappSupportNumber = formatToInternationalPhone(String(parsed)) || '+233500502158';
        }
    } catch {
        // default fallback
    }

    return {
        user: user || { id: userId },
        profile: profileRes.data || null,
        whatsappSupportNumber,
    };
}

export async function fetchSellerHubBundle(userId) {
    const [
        user,
        profileRes,
        subsRes,
        listingsRes,
        ordersRes,
        promosRes,
        plansRes,
    ] = await Promise.all([
        getSessionUser(),
        supabase.from('profiles').select('*').eq('id', userId).single(),
        supabase.from('subscriptions').select('*, plan:subscription_plans(*)').eq('user_id', userId).order('created_at', { ascending: false }).limit(20),
        supabase.from('products').select('*').eq('seller_id', userId).order('created_at', { ascending: false }).limit(50),
        supabase.from('orders').select('total_amount, status, seller_payout_amount, created_at').eq('seller_id', userId).in('status', ['Paid', 'Completed', 'Delivered']).order('created_at', { ascending: false }).limit(200),
        supabase.from('advertisements').select('id', { count: 'exact', head: true }).eq('seller_id', userId).eq('status', 'Active'),
        supabase.from('subscription_plans').select('price').limit(20),
    ]);

    const profile = profileRes.data || null;
    const allSubscriptions = subsRes.data || [];
    const listings = listingsRes.data || [];
    const sellerOrders = ordersRes.data || [];
    const plans = plansRes.data || [];
    const isSubscriptionFree = plans.length > 0 && plans.every((p) => parseFloat(p.price || 0) <= 0);

    const subscription = allSubscriptions.find(
        (sub) => (sub.status === 'Active' || sub.status === 'active') && new Date(sub.end_date) > new Date()
    ) || null;
    const pendingSubscriptions = allSubscriptions.filter(
        (sub) => sub.status === 'Pending' || sub.status === 'pending'
    );

    const isSubscribed = Boolean(subscription && new Date(subscription.end_date) > new Date());
    const daysUntilExpiry = subscription
        ? Math.ceil((new Date(subscription.end_date) - new Date()) / (1000 * 60 * 60 * 24))
        : 0;

    const activeListings = listings.filter((p) => p.status === 'Active' || !p.status).length;
    const totalEarnings = sellerOrders.reduce(
        (sum, order) => sum + parseFloat(order.seller_payout_amount || order.total_amount || 0),
        0
    );
    const itemsSold = sellerOrders.length;

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    const chartData = Array(7).fill(0);
    const dayLabels = [];
    for (let i = 0; i < 7; i += 1) {
        const d = new Date(sevenDaysAgo);
        d.setDate(d.getDate() + i);
        dayLabels.push(d.toLocaleDateString('en-US', { weekday: 'short' }));
        chartData[i] = sellerOrders
            .filter((order) => new Date(order.created_at).toDateString() === d.toDateString())
            .reduce((sum, order) => sum + parseFloat(order.seller_payout_amount || order.total_amount || 0), 0);
    }

    const freeListingsUsed = Math.max(profile?.free_listings_used ?? 0, listings.length);

    return {
        user: user || { id: userId, email: profile?.email || '' },
        profile,
        listings,
        isSubscribed: isSubscribed || isSubscriptionFree,
        isSubscriptionFree,
        subscription,
        pendingSubscriptions,
        totalEarnings,
        itemsSold,
        activeListings,
        daysUntilExpiry,
        activePromotions: promosRes.count || 0,
        chartData,
        dayLabels,
        freeListingsUsed,
    };
}

export async function fetchSellerListingsBundle(userId) {
    const { data, error } = await supabase
        .from('products')
        .select('*')
        .eq('seller_id', userId)
        .order('created_at', { ascending: false })
        .limit(50);

    if (error) console.error('Error loading seller listings:', error);
    return data || [];
}

export async function fetchSellerOrdersBundle(userId) {
    const { data, error } = await supabase
        .from('orders')
        .select(`
            *,
            product:products(id, title, images, image_url),
            buyer:profiles!orders_buyer_id_profiles_fkey(display_name, email)
        `)
        .eq('seller_id', userId)
        .order('created_at', { ascending: false })
        .limit(50);

    if (error) throw error;
    return data || [];
}

export async function fetchSellerPromotionsBundle(userId) {
    const { data, error } = await supabase
        .from('advertisements')
        .select(`
            *,
            product:products(id, title, image_url, price)
        `)
        .eq('seller_id', userId)
        .order('created_at', { ascending: false })
        .limit(50);

    if (error) console.error('Error fetching advertisements:', error);
    return data || [];
}

export async function fetchSellerAnalyticsBundle(userId) {
    const [productsRes, ordersRes] = await Promise.all([
        supabase.from('products').select('*').eq('seller_id', userId).order('created_at', { ascending: false }).limit(200),
        supabase
            .from('orders')
            .select('*, product:products(id, title, image_url)')
            .eq('seller_id', userId)
            .in('status', ['Paid', 'Completed', 'Delivered'])
            .order('created_at', { ascending: false })
            .limit(200),
    ]);

    const products = productsRes.data || [];
    const orders = ordersRes.data || [];
    const totalViews = products.reduce((sum, p) => sum + (p.views_count || 0), 0);
    const totalShares = products.reduce((sum, p) => sum + (p.shares_count || 0), 0);
    const totalLikes = products.reduce((sum, p) => sum + (p.likes_count || 0), 0);

    const productStats = products
        .map((product) => {
            const productOrders = orders.filter((o) => o.product_id === product.id);
            const sales = productOrders.length;
            const views = product.views_count || 0;
            return {
                ...product,
                sales,
                views,
                favorites: product.likes_count || 0,
                shares: product.shares_count || 0,
                conversionRate: views > 0 ? ((sales / views) * 100).toFixed(1) : 0,
            };
        })
        .sort((a, b) => b.views - a.views)
        .slice(0, 5);

    return {
        orders,
        totalViews,
        totalShares,
        totalLikes,
        productStats,
    };
}

export async function fetchSellerAccessBundle(userId) {
    const [subsResult, profileResult, productsCountResult, plansResult] = await Promise.all([
        supabase
            .from('subscriptions')
            .select('*, plan:subscription_plans(*)')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(20),
        supabase
            .from('profiles')
            .select('is_verified, verification_status, free_listings_used')
            .eq('id', userId)
            .single(),
        supabase
            .from('products')
            .select('*', { count: 'exact', head: true })
            .eq('seller_id', userId),
        supabase.from('subscription_plans').select('price'),
    ]);

    const allSubscriptions = subsResult.data || [];
    const profile = profileResult.data;
    const plans = plansResult.data || [];
    const isSubscriptionFree = plans.length > 0 && plans.every((p) => parseFloat(p.price || 0) <= 0);
    const usedFromProfile = profile?.free_listings_used ?? 0;
    const totalCreated = productsCountResult?.count ?? 0;
    const freeListingsUsed = Math.max(usedFromProfile, totalCreated);

    const activeSub = allSubscriptions.find(
        (sub) => (sub.status === 'Active' || sub.status === 'active') && new Date(sub.end_date) > new Date()
    );

    const isVerified = profile?.is_verified || profile?.verification_status === 'Approved';

    return {
        subscriptionStatus: activeSub ? 'active' : 'expired',
        verificationStatus: profile ? (isVerified ? 'approved' : (profile.verification_status || 'none')) : 'none',
        freeListingsUsed,
        isSubscriptionFree,
    };
}

export async function fetchSubscriptionsBundle(userId) {
    const [plansRes, currentSubRes, profileRes, countRes] = await Promise.all([
        supabase.from('subscription_plans').select('*').order('duration_months', { ascending: true }),
        supabase
            .from('subscriptions')
            .select('*, plan:subscription_plans(name)')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
        supabase.from('profiles').select('free_listings_used').eq('id', userId).single(),
        supabase.from('products').select('*', { count: 'exact', head: true }).eq('seller_id', userId),
    ]);

    return {
        plans: plansRes.data || [],
        currentSubscription: currentSubRes.data || null,
        freeListingsUsed: Math.max(profileRes.data?.free_listings_used ?? 0, countRes.count ?? 0),
    };
}
