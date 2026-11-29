export const categoryDetails = [
  {
    name: 'Clothing',
    subtitle: 'Outfits, shoes, bags',
    image: '/categories/clothing.svg',
    icon: 'checkroom'
  },
  {
    name: 'Electronics',
    subtitle: 'Phones, laptops, audio',
    image: '/categories/electronics.svg',
    icon: 'devices'
  },
  {
    name: 'Dorm Furniture',
    subtitle: 'Chairs, desks, lamps',
    image: '/categories/furniture.svg',
    icon: 'chair'
  },
  {
    name: 'Kitchenware',
    subtitle: 'Cookware, kettles, blenders',
    image: '/categories/kitchenware.svg',
    icon: 'kitchen'
  },
  {
    name: 'Textbooks',
    subtitle: 'Course books, guides, notes',
    image: '/categories/textbooks.svg',
    icon: 'menu_book'
  },
  {
    name: 'Beauty & Grooming',
    subtitle: 'Skincare, hair, perfumes',
    image: '/categories/beauty.svg',
    icon: 'face_retouching_natural'
  },
  {
    name: 'Sports & Fitness',
    subtitle: 'Footballs, gym, mats',
    image: '/categories/sports.svg',
    icon: 'sports_soccer'
  },
  {
    name: 'Health & Wellness',
    subtitle: 'Vitamins, juices, snacks',
    image: '/categories/wellness.svg',
    icon: 'favorite'
  },
  {
    name: 'Games & Consoles',
    subtitle: 'PS5, Switch, games',
    image: '/categories/games.svg',
    icon: 'sports_esports'
  },
  {
    name: 'Tickets & Events',
    subtitle: 'Concerts, raves, passes',
    image: '/categories/tickets.svg',
    icon: 'confirmation_number'
  },
  {
    name: 'Musical Instruments',
    subtitle: 'Guitars, keyboards, mics',
    image: '/categories/instruments.svg',
    icon: 'piano'
  },
  {
    name: 'School Supplies',
    subtitle: 'Calculators, bags, stationery',
    image: '/categories/school.svg',
    icon: 'school'
  },
  {
    name: 'Home Appliances',
    subtitle: 'Fridges, microwaves, fans',
    image: '/categories/appliances.svg',
    icon: 'home_iot_device'
  },
  {
    name: 'Services & Tutoring',
    subtitle: 'Lessons, tech support, repair',
    image: '/categories/services.svg',
    icon: 'support_agent'
  },
  {
    name: 'Arts & Crafts',
    subtitle: 'Paints, canvas, design',
    image: '/categories/crafts.svg',
    icon: 'palette'
  },
];

export const topFourCategories = categoryDetails.slice(0, 4);
export const CATEGORY_ASSET_PATHS = categoryDetails.map((category) => category.image);
