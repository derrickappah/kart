import { Suspense, cache } from 'react';
import { createPublicClient } from '@/utils/supabase/public';
import ProductDetailsClient from './ProductDetailsClient';
import ProductDetailsSkeleton from './ProductDetailsSkeleton';
import Link from 'next/link';
import { toSentenceCase, formatPrice } from '@/utils/formatters';
import { getOrSet } from '@/lib/cache';

/**
 * ISR revalidation: 60 seconds keeps sold/removed listings from being
 * visible for too long while still benefiting from caching.
 */
export const revalidate = 60;

/**
 * Allow product pages to be rendered on-demand for any valid ID
 * (i.e. IDs not pregenerated still work, they're just rendered fresh).
 */
export const dynamicParams = true;

/**
 * Cached product details fetcher (deduped per request via React cache + 120s Redis/memory TTL)
 */
const getProductDetails = cache(async (id) => {
    return getOrSet(`product:${id}:details`, async () => {
        const supabase = createPublicClient();
        const [productRes, reviewsRes] = await Promise.all([
            supabase
                .from('products')
                .select(`
                    *,
                    seller:profiles (
                        display_name,
                        email,
                        created_at,
                        is_verified,
                        average_rating,
                        total_reviews,
                        avatar_url
                    )
                `)
                .eq('id', id)
                .maybeSingle(),
            supabase
                .from('reviews')
                .select('rating')
                .eq('product_id', id)
        ]);

        if (productRes.error || !productRes.data) return null;
        const product = productRes.data;

        const reviews = reviewsRes.data || [];
        const totalReviews = reviews.length;
        const averageRating = totalReviews > 0
            ? (reviews.reduce((acc, r) => acc + (Number(r.rating) || 0), 0) / totalReviews).toFixed(1)
            : null;

        product.product_average_rating = averageRating;
        product.product_total_reviews = totalReviews;

        return product;
    }, 120);
});

/**
 * generateMetadata — produces per-product SEO title, description, and OG tags
 * so that shared product links look rich in social previews.
 */
export async function generateMetadata({ params }) {
    const resolvedParams = await params;
    const id = decodeURIComponent(resolvedParams.id);
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://www.kart.cx';

    const product = await getProductDetails(id);

    if (!product) {
        return {
            title: 'Product Not Found | KART',
            description: 'This item may have been removed or is no longer available.',
        };
    }

    const title = toSentenceCase(product.title);
    const price = formatPrice(product.price);

    let description = `Buy ${title} for ₵${price} on KART — the campus marketplace.`;
    if (product.description) {
        const rawDesc = product.description.trim();
        if (rawDesc.length > 150) {
            description = `${rawDesc.slice(0, 147).split(' ').slice(0, -1).join(' ')}…`;
        } else {
            description = rawDesc;
        }
    }

    const fallbackImage = `${baseUrl}/icon.png`;
    const rawOgImage = product.images?.[0] || product.image_url || fallbackImage;
    const ogImage = rawOgImage.startsWith('/') ? `${baseUrl}${rawOgImage}` : rawOgImage;

    return {
        title: `${title} — ₵${price} | KART Marketplace`,
        description,
        openGraph: {
            title: `${title} — ₵${price}`,
            description,
            images: [{ url: ogImage, width: 800, height: 1000, alt: title }],
            type: 'website',
            url: `${baseUrl}/marketplace/${id}`,
        },
        twitter: {
            card: 'summary_large_image',
            title: `${title} — ₵${price}`,
            description,
            images: [ogImage],
        },
        alternates: {
            canonical: `${baseUrl}/marketplace/${id}`,
        },
    };
}

async function ProductDetailsDataSection({ id }) {
    // Public data only — ownership/wishlist hydrate on the client, so this page
    // stays ISR-cacheable instead of being re-rendered per visitor.
    const product = await getProductDetails(id);

    if (!product) {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center p-5 text-center">
                <h1 className="text-2xl font-bold mb-2">Product Not Found</h1>
                <p className="text-gray-500 mb-6">The item you&apos;re looking for might have been removed or is no longer available.</p>
                <Link href="/marketplace" className="btn-primary">Back to Marketplace</Link>
            </div>
        );
    }

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://www.kart.cx';
    const fallbackImage = `${baseUrl}/icon.png`;
    const ogImage = product.images?.[0] || product.image_url || fallbackImage;
    const absoluteOgImage = ogImage.startsWith('/') ? `${baseUrl}${ogImage}` : ogImage;
    const imagesList = product.images && product.images.length > 0
        ? product.images.map(img => img.startsWith('/') ? `${baseUrl}${img}` : img)
        : [absoluteOgImage];

    let schemaCondition = 'https://schema.org/UsedCondition';
    if (product.condition) {
        const condLower = product.condition.toLowerCase();
        if (condLower === 'new') {
            schemaCondition = 'https://schema.org/NewCondition';
        } else if (condLower === 'refurbished') {
            schemaCondition = 'https://schema.org/RefurbishedCondition';
        }
    }

    const numericPrice = parseFloat(product.price);
    const formattedPrice = !isNaN(numericPrice) ? numericPrice.toFixed(2) : '0.00';
    const priceValidUntil = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        'name': product.title,
        'description': product.description || `Buy ${product.title} for ₵${product.price} on KART — the campus marketplace.`,
        'image': imagesList,
        'sku': product.id,
        'brand': {
            '@type': 'Brand',
            'name': 'KART'
        },
        'offers': {
            '@type': 'Offer',
            'price': formattedPrice,
            'priceCurrency': 'GHS',
            'priceValidUntil': priceValidUntil,
            'itemCondition': schemaCondition,
            'availability': (product.status === 'Active' || product.status === 'active')
                ? 'https://schema.org/InStock'
                : 'https://schema.org/OutOfStock',
            'url': `${baseUrl}/marketplace/${product.id}`,
            'seller': {
                '@type': 'Person',
                'name': product.seller?.display_name || 'Anonymous'
            },
            'hasMerchantReturnPolicy': {
                '@type': 'MerchantReturnPolicy',
                'applicableCountry': 'GH',
                'returnPolicyCategory': 'https://schema.org/MerchantReturnNotPermitted'
            },
            'shippingDetails': {
                '@type': 'OfferShippingDetails',
                'shippingRate': {
                    '@type': 'MonetaryAmount',
                    'value': '0',
                    'currency': 'GHS'
                },
                'shippingDestination': {
                    '@type': 'DefinedRegion',
                    'addressCountry': 'GH'
                },
                'deliveryTime': {
                    '@type': 'ShippingDeliveryTime',
                    'handlingTime': {
                        '@type': 'QuantitativeValue',
                        'minValue': 0,
                        'maxValue': 1,
                        'unitCode': 'DAY'
                    },
                    'transitTime': {
                        '@type': 'QuantitativeValue',
                        'minValue': 0,
                        'maxValue': 1,
                        'unitCode': 'DAY'
                    }
                }
            }
        }
    };

    if (product.product_average_rating && Number(product.product_total_reviews) > 0) {
        jsonLd.aggregateRating = {
            '@type': 'AggregateRating',
            'ratingValue': product.product_average_rating,
            'reviewCount': product.product_total_reviews
        };
    }

    return (
        <>
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
            />
            <ProductDetailsClient key={product.id} product={product} initialUser={null} />
        </>
    );
}

export default async function ProductDetails({ params }) {
    const resolvedParams = await params;
    const id = decodeURIComponent(resolvedParams.id);

    return (
        <Suspense fallback={<ProductDetailsSkeleton />}>
            <ProductDetailsDataSection id={id} />
        </Suspense>
    );
}

