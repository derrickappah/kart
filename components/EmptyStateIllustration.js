import Image from 'next/image';

const ILLUSTRATIONS = {
  wishlist: {
    src: '/empty-states/wishlist.webp',
    alt: 'Empty wishlist illustration',
  },
  search: {
    src: '/empty-states/search.webp',
    alt: 'No search results illustration',
  },
  messages: {
    src: '/empty-states/messages.webp',
    alt: 'Empty messages illustration',
  },
  listings: {
    src: '/empty-states/listings.webp',
    alt: 'Empty shop listings illustration',
  },
  orders: {
    src: '/empty-states/orders.webp',
    alt: 'No orders yet illustration',
  },
  notifications: {
    src: '/empty-states/notifications.webp',
    alt: 'No notifications illustration',
  },
  verification: {
    src: '/empty-states/verification.webp',
    alt: 'Seller verification illustration',
  },
  activeListings: {
    src: '/empty-states/active-listings.webp',
    alt: 'No active listings illustration',
  },
  reviews: {
    src: '/empty-states/reviews.webp',
    alt: 'No reviews yet illustration',
  },
  promotions: {
    src: '/empty-states/promotions.webp',
    alt: 'No promoted items illustration',
  },
  wallet: {
    src: '/empty-states/wallet.webp',
    alt: 'Empty wallet transactions illustration',
  },
  verifyIdentity: {
    src: '/empty-states/verify-identity.webp',
    alt: 'Identity verification illustration',
  },
  verificationPending: {
    src: '/empty-states/verification-pending.webp',
    alt: 'Verification review in progress illustration',
  },
  verifyEmail: {
    src: '/empty-states/verify-email.webp',
    alt: 'Email verification illustration',
  },
  offline: {
    src: '/empty-states/offline.webp',
    alt: 'No internet connection illustration',
  },
  authError: {
    src: '/empty-states/auth-error.webp',
    alt: 'Authentication failed illustration',
  },
  error: {
    src: '/empty-states/error.webp',
    alt: 'Something went wrong illustration',
  },
};

export const EMPTY_STATE_ASSET_PATHS = Object.values(ILLUSTRATIONS).map((item) => item.src);

const SIZE_CLASSES = {
  sm: 'w-28 h-28',
  md: 'w-32 h-32 sm:w-36 sm:h-36',
  lg: 'w-36 h-36 sm:w-40 sm:h-40',
  xl: 'w-44 h-44 sm:w-52 sm:h-52',
};

/**
 * Renders one of KART's 3D clay empty-state illustrations with consistent sizing.
 */
export default function EmptyStateIllustration({
  name,
  size = 'lg',
  className = '',
  priority = true,
}) {
  const asset = ILLUSTRATIONS[name];
  if (!asset) return null;

  return (
    <div
      className={`relative mx-auto select-none pointer-events-none ${SIZE_CLASSES[size] || SIZE_CLASSES.lg} ${className}`}
      aria-hidden="true"
    >
      <Image
        src={asset.src}
        alt={asset.alt}
        fill
        sizes="(max-width: 640px) 160px, 208px"
        unoptimized
        priority={priority}
        loading={priority ? undefined : 'eager'}
        decoding="sync"
        fetchPriority="high"
        className="object-contain drop-shadow-sm"
      />
    </div>
  );
}
