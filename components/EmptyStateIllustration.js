import Image from 'next/image';

const ILLUSTRATIONS = {
  wishlist: {
    src: '/empty-states/wishlist.png',
    alt: 'Empty wishlist illustration',
  },
  search: {
    src: '/empty-states/search.png',
    alt: 'No search results illustration',
  },
  messages: {
    src: '/empty-states/messages.png',
    alt: 'Empty messages illustration',
  },
  listings: {
    src: '/empty-states/listings.png',
    alt: 'Empty shop listings illustration',
  },
  orders: {
    src: '/empty-states/orders.png',
    alt: 'No orders yet illustration',
  },
  notifications: {
    src: '/empty-states/notifications.png',
    alt: 'No notifications illustration',
  },
  verification: {
    src: '/empty-states/verification.png',
    alt: 'Seller verification illustration',
  },
  activeListings: {
    src: '/empty-states/active-listings.png',
    alt: 'No active listings illustration',
  },
  reviews: {
    src: '/empty-states/reviews.png',
    alt: 'No reviews yet illustration',
  },
  promotions: {
    src: '/empty-states/promotions.png',
    alt: 'No promoted items illustration',
  },
  wallet: {
    src: '/empty-states/wallet.png',
    alt: 'Empty wallet transactions illustration',
  },
  verifyIdentity: {
    src: '/empty-states/verify-identity.png',
    alt: 'Identity verification illustration',
  },
  verificationPending: {
    src: '/empty-states/verification-pending.png',
    alt: 'Verification review in progress illustration',
  },
  verifyEmail: {
    src: '/empty-states/verify-email.png',
    alt: 'Email verification illustration',
  },
};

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
  priority = false,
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
        sizes="(max-width: 640px) 144px, 160px"
        priority={priority}
        className="object-contain drop-shadow-sm"
      />
    </div>
  );
}
