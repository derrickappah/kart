import { invalidateProductCaches } from '../cache.js';
import { cacheProductCards } from '../feedEngine.js';
import { publishWsEvent } from '../outbox.js';
import {
  deleteProductsFromSearchIndex,
  upsertProductsToSearchIndex,
} from '../searchEngine.js';

/**
 * Processes pending `public.outbox_events` rows using `FOR UPDATE SKIP LOCKED`
 * (`claim_outbox_batch`) with batched FCM/Search execution and exponential-backoff DLQ.
 */
export async function processOutboxBatch({
  adminSupabase,
  workerId = `worker-${process.pid}`,
  batchSize = 100,
  eventTypes = null,
} = {}) {
  if (!adminSupabase) {
    throw new Error('adminSupabase is required to process outbox');
  }

  const { data: events, error: claimErr } = await adminSupabase.rpc('claim_outbox_batch', {
    p_worker_id: workerId,
    p_batch_size: Math.max(1, Math.min(200, Number(batchSize) || 100)),
    p_event_types: Array.isArray(eventTypes) && eventTypes.length > 0 ? eventTypes : null,
  });

  if (claimErr) {
    throw new Error(`claim_outbox_batch failed: ${claimErr.message}`);
  }

  const list = Array.isArray(events) ? events : [];
  if (list.length === 0) {
    return { claimed: 0, completed: 0, failed: 0 };
  }

  let completed = 0;
  let failed = 0;

  // Group search upserts & deletes for high-throughput batching
  const searchUpserts = [];
  const searchDeletes = [];
  const invalidatedProducts = [];
  const remainingEvents = [];

  for (const ev of list) {
    if (ev.event_type === 'search.product.upsert') {
      searchUpserts.push(ev);
    } else if (ev.event_type === 'search.product.delete') {
      searchDeletes.push(ev);
    } else if (ev.event_type === 'feed.invalidate') {
      invalidatedProducts.push(ev);
    } else {
      remainingEvents.push(ev);
    }
  }

  // 1. Batched Search Upserts
  if (searchUpserts.length > 0) {
    const productIds = [...new Set(searchUpserts.map((e) => e.payload?.product_id || e.aggregate_id).filter(Boolean))];
    try {
      const { data: rows, error } = await adminSupabase
        .from('products')
        .select('id, title, description, price, category, condition, campus, image_url, images, seller_id, is_boosted, is_featured, status, views_count, likes_count, created_at')
        .in('id', productIds);
      if (error) throw new Error(error.message);

      const activeDocs = (rows || []).filter((p) => p.status === 'Active');
      const inactiveIds = productIds.filter((id) => !activeDocs.some((p) => p.id === id));

      if (activeDocs.length > 0) {
        await upsertProductsToSearchIndex(activeDocs);
        await cacheProductCards(activeDocs);
      }
      if (inactiveIds.length > 0) {
        await deleteProductsFromSearchIndex(inactiveIds);
      }

      for (const ev of searchUpserts) {
        await adminSupabase.rpc('complete_outbox_event', { p_id: ev.id });
        completed += 1;
      }
    } catch (err) {
      for (const ev of searchUpserts) {
        await adminSupabase.rpc('fail_outbox_event', { p_id: ev.id, p_error: err?.message || 'Search upsert error' });
        failed += 1;
      }
    }
  }

  // 2. Batched Search Deletes
  if (searchDeletes.length > 0) {
    const deleteIds = [...new Set(searchDeletes.map((e) => e.payload?.product_id || e.aggregate_id).filter(Boolean))];
    try {
      await deleteProductsFromSearchIndex(deleteIds);
      for (const ev of searchDeletes) {
        await adminSupabase.rpc('complete_outbox_event', { p_id: ev.id });
        completed += 1;
      }
    } catch (err) {
      for (const ev of searchDeletes) {
        await adminSupabase.rpc('fail_outbox_event', { p_id: ev.id, p_error: err?.message || 'Search delete error' });
        failed += 1;
      }
    }
  }

  // 3. Coalesced Feed Cache Invalidations
  if (invalidatedProducts.length > 0) {
    const prodIds = [...new Set(invalidatedProducts.map((e) => e.payload?.product_id || e.aggregate_id).filter(Boolean))];
    try {
      await invalidateProductCaches(prodIds);
      for (const ev of invalidatedProducts) {
        await adminSupabase.rpc('complete_outbox_event', { p_id: ev.id });
        completed += 1;
      }
    } catch (err) {
      for (const ev of invalidatedProducts) {
        await adminSupabase.rpc('fail_outbox_event', { p_id: ev.id, p_error: err?.message || 'Feed invalidation error' });
        failed += 1;
      }
    }
  }

  // 4. Individual Push / Email / WS Events
  for (const ev of remainingEvents) {
    try {
      if (ev.event_type === 'push.dispatch') {
        const { triggerPushNotification } = await import('../notifications.js');
        const p = ev.payload || {};
        if (p.user_id && p.title && p.message) {
          await triggerPushNotification(p.user_id, p.title, p.message, p.related_order_id || null, {
            type: p.type || 'order',
            senderId: p.sender_id || null,
            url: p.url || undefined,
            data: p.data || undefined,
            force: Boolean(p.force),
          });
        }
      } else if (ev.event_type === 'email.send') {
        const p = ev.payload || {};
        const apiKey = process.env.RESEND_API_KEY;
        if (apiKey && p.to && p.subject) {
          const { Resend } = await import('resend');
          const resend = new Resend(apiKey);
          const { error } = await resend.emails.send({
            from: p.from || 'Kart <noreply@kart.cx>',
            to: p.to,
            subject: p.subject,
            html: p.html || undefined,
            text: p.text || undefined,
          });
          if (error) throw new Error(error.message || 'Resend dispatch failed');
        }
      } else if (ev.event_type === 'ws.event') {
        const p = ev.payload || {};
        await publishWsEvent(p.channel, p.event, p.data);
      }

      await adminSupabase.rpc('complete_outbox_event', { p_id: ev.id });
      completed += 1;
    } catch (err) {
      await adminSupabase.rpc('fail_outbox_event', { p_id: ev.id, p_error: err?.message || 'Event processing failed' });
      failed += 1;
    }
  }

  return {
    claimed: list.length,
    completed,
    failed,
  };
}
