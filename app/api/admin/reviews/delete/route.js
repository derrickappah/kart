import { NextResponse } from 'next/server';
import { requireAdmin } from '@/utils/supabase/server';
import { invalidateProductCaches, invalidateProfileCache } from '@/lib/cache';
import { isValidUuid } from '@/lib/pagination';

export async function POST(request) {
  try {
    const auth = await requireAdmin(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { reviewId } = body || {};
    if (!reviewId || !isValidUuid(reviewId)) {
      return NextResponse.json({ error: 'Valid Review ID is required' }, { status: 400 });
    }

    const { adminSupabase } = auth;
    const { data: review, error: reviewError } = await adminSupabase
      .from('reviews')
      .select('id, product_id, seller_id')
      .eq('id', reviewId)
      .maybeSingle();

    if (reviewError || !review) {
      return NextResponse.json({ error: 'Review not found' }, { status: 404 });
    }

    // Postgres trigger `on_review_delete` automatically recalculates seller average_rating & total_reviews
    const { error: deleteError } = await adminSupabase
      .from('reviews')
      .delete()
      .eq('id', reviewId);

    if (deleteError) {
      return NextResponse.json({ error: 'Failed to delete review' }, { status: 500 });
    }

    await Promise.allSettled([
      review.product_id ? invalidateProductCaches([review.product_id]) : Promise.resolve(),
      review.seller_id ? invalidateProfileCache(review.seller_id) : Promise.resolve(),
    ]);

    return NextResponse.json({ success: true, message: 'Review deleted successfully' });
  } catch (error) {
    console.error('Error deleting review:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
