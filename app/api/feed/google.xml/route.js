import { createReadReplicaClient } from '@/utils/supabase/public';
import { applyKeysetPagination, encodeCursor } from '@/lib/pagination';
import { buildCdnImageUrl } from '@/lib/r2';

export const revalidate = 3600; // Cache and revalidate feed every hour

const BATCH_SIZE = 1000;
const MAX_FEED_ITEMS = 10000;

function escapeXml(unsafe) {
    if (unsafe == null) return '';
    // Strip XML illegal control characters and escape special characters
    return String(unsafe)
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
        .replace(/[<>&'"]/g, (c) => {
            switch (c) {
                case '<': return '&lt;';
                case '>': return '&gt;';
                case '&': return '&amp;';
                case '\'': return '&apos;';
                case '"': return '&quot;';
                default: return c;
            }
        });
}

function normalizeCondition(cond) {
    if (!cond) return 'used';
    const lower = cond.trim().toLowerCase();
    if (lower === 'new') return 'new';
    if (lower === 'refurbished') return 'refurbished';
    return 'used';
}

function resolveImageUrl(imgUrl, baseUrl) {
    if (!imgUrl) return `${baseUrl}/icon.png`;
    if (imgUrl.startsWith('http://') || imgUrl.startsWith('https://')) {
        return buildCdnImageUrl(imgUrl, 'detail');
    }
    const cleanPath = imgUrl.startsWith('/') ? imgUrl : `/${imgUrl}`;
    return `${baseUrl}${cleanPath}`;
}

export async function GET() {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
        return new Response('Feed service unavailable', {
            status: 503,
            headers: { 'Cache-Control': 'no-store' },
        });
    }

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://www.kart.cx';
    const products = [];

    try {
        const supabase = createReadReplicaClient();
        let cursor = null;

        while (products.length < MAX_FEED_ITEMS) {
            const take = Math.min(BATCH_SIZE, MAX_FEED_ITEMS - products.length);
            let query = supabase
                .from('products')
                .select('id, title, description, price, category, condition, status, image_url, images, created_at')
                .eq('status', 'Active')
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
                .limit(take);

            if (cursor) {
                query = applyKeysetPagination(query, cursor);
            }

            const { data, error } = await query;
            if (error) {
                console.error('Google Merchant Feed: Database error fetching products:', error);
                if (products.length === 0) {
                    return new Response('Feed service unavailable', {
                        status: 503,
                        headers: { 'Cache-Control': 'no-store' },
                    });
                }
                break;
            }

            if (!Array.isArray(data) || data.length === 0) {
                break;
            }

            products.push(...data);
            if (data.length < take) {
                break;
            }

            const last = data[data.length - 1];
            cursor = encodeCursor({ createdAt: last.created_at, id: last.id });
        }
    } catch (err) {
        console.error('Google Merchant Feed: Unexpected error:', err);
        if (products.length === 0) {
            return new Response('Feed service unavailable', {
                status: 503,
                headers: { 'Cache-Control': 'no-store' },
            });
        }
    }

    const itemsXml = products.map((product) => {
        const id = escapeXml(product.id);
        const title = escapeXml((product.title || 'Product Listing').slice(0, 150));
        const numPrice = parseFloat(product.price);
        const formattedPrice = !isNaN(numPrice) ? `${numPrice.toFixed(2)} GHS` : '0.00 GHS';
        const link = `${baseUrl}/marketplace/${product.id}`;

        const desc = product.description && product.description.trim().length > 0
            ? product.description.trim()
            : `Buy ${product.title} for ₵${product.price} on KART — the trusted campus marketplace.`;
        const descriptionXml = escapeXml(desc.slice(0, 5000));

        const mainRawImage = product.images?.[0] || product.image_url || `${baseUrl}/icon.png`;
        const mainImage = resolveImageUrl(mainRawImage, baseUrl);

        const additionalImages = Array.isArray(product.images)
            ? product.images.slice(1, 10).map((img) => resolveImageUrl(img, baseUrl))
            : [];

        const condition = normalizeCondition(product.condition);
        const availability = (product.status === 'Active' || product.status === 'active') ? 'in_stock' : 'out_of_stock';
        const category = product.category ? escapeXml(product.category) : '';

        return `    <item>
      <g:id>${id}</g:id>
      <g:title>${title}</g:title>
      <g:description>${descriptionXml}</g:description>
      <g:link>${escapeXml(link)}</g:link>
      <g:image_link>${escapeXml(mainImage)}</g:image_link>
${additionalImages.map(img => `      <g:additional_image_link>${escapeXml(img)}</g:additional_image_link>`).join('\n')}
      <g:condition>${condition}</g:condition>
      <g:availability>${availability}</g:availability>
      <g:price>${formattedPrice}</g:price>
      <g:brand>KART</g:brand>
      <g:identifier_exists>no</g:identifier_exists>
${category ? `      <g:product_type>${category}</g:product_type>` : ''}
      <g:shipping>
        <g:country>GH</g:country>
        <g:service>Campus Handover</g:service>
        <g:price>0.00 GHS</g:price>
      </g:shipping>
    </item>`;
    }).join('\n');

    const feedXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0">
  <channel>
    <title>KART Campus Marketplace</title>
    <link>${escapeXml(baseUrl)}</link>
    <description>Live product listings and prices from KART — the trusted student campus marketplace.</description>
${itemsXml}
  </channel>
</rss>`;

    return new Response(feedXml, {
        status: 200,
        headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
        },
    });
}
