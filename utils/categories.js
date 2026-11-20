export const categoryDetails = [
  {
    name: 'Clothing',
    subtitle: 'Outfits, shoes, bags',
    image: '/categories/clothing.webp',
    icon: 'checkroom'
  },
  {
    name: 'Electronics',
    subtitle: 'Phones, laptops, audio',
    image: '/categories/electronics.webp',
    icon: 'devices'
  },
  {
    name: 'Dorm Furniture',
    subtitle: 'Chairs, desks, lamps',
    image: '/categories/furniture.webp',
    icon: 'chair'
  },
  {
    name: 'Kitchenware',
    subtitle: 'Cookware, kettles, blenders',
    image: '/categories/kitchenware.webp',
    icon: 'kitchen'
  },
  {
    name: 'Textbooks',
    subtitle: 'Course books, guides, notes',
    image: '/categories/textbooks.webp',
    icon: 'menu_book'
  },
  {
    name: 'Beauty & Grooming',
    subtitle: 'Skincare, hair, perfumes',
    image: '/categories/beauty.webp',
    icon: 'face_retouching_natural'
  },
  {
    name: 'Sports & Fitness',
    subtitle: 'Footballs, gym, mats',
    image: '/categories/sports.webp',
    icon: 'sports_soccer'
  },
  {
    name: 'Health & Wellness',
    subtitle: 'Vitamins, juices, snacks',
    image: '/categories/wellness.webp',
    icon: 'favorite'
  },
  {
    name: 'Games & Consoles',
    subtitle: 'PS5, Switch, games',
    image: '/categories/games.webp',
    icon: 'sports_esports'
  },
  {
    name: 'Tickets & Events',
    subtitle: 'Concerts, raves, passes',
    image: '/categories/tickets.webp',
    icon: 'confirmation_number'
  },
  {
    name: 'Musical Instruments',
    subtitle: 'Guitars, keyboards, mics',
    image: '/categories/instruments.webp',
    icon: 'piano'
  },
  {
    name: 'School Supplies',
    subtitle: 'Calculators, bags, stationery',
    image: '/categories/school.webp',
    icon: 'school'
  },
  {
    name: 'Home Appliances',
    subtitle: 'Fridges, microwaves, fans',
    image: '/categories/appliances.webp',
    icon: 'home_iot_device'
  },
  {
    name: 'Services & Tutoring',
    subtitle: 'Lessons, tech support, repair',
    image: '/categories/services.webp',
    icon: 'support_agent'
  },
  {
    name: 'Arts & Crafts',
    subtitle: 'Paints, canvas, design',
    image: '/categories/crafts.webp',
    icon: 'palette'
  },
];

export const topFourCategories = categoryDetails.slice(0, 4);
export const CATEGORY_ASSET_PATHS = categoryDetails.map((category) => category.image);
