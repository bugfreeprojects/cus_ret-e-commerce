const sellerPools = [
  "GlobalMart",
  "ShopEase",
  "BuyMore",
  "DealHub",
  "QuickCart",
  "TrendCart",
  "MegaStore",
  "UrbanBasket",
];

const curatedProducts = [
  {
    id: "iphone-13",
    name: "iPhone 13",
    category: "Electronics",
    description: "Apple smartphone with A15 Bionic chip.",
    image: "/static/images/electronics/iphone-13.jpg",
    trending: true,
    featured: true,
    sellers: [
      { seller_name: "GlobalTech", price: 799, delivery_days: 3, rating: 4.7, stock: 20 },
      { seller_name: "ElectroHub", price: 779, delivery_days: 5, rating: 4.5, stock: 35 },
    ],
  },
  {
    id: "samsung-smart-tv-55-inch",
    name: "Samsung Smart TV 55 inch",
    category: "Electronics",
    description: "4K UHD Smart LED TV with HDR.",
    image: "/static/images/electronics/samsung-smart-tv-55-inch.jpg",
    trending: true,
    featured: true,
    sellers: [
      { seller_name: "VisionStore", price: 599, delivery_days: 4, rating: 4.4, stock: 15 },
      { seller_name: "DealHub", price: 579, delivery_days: 6, rating: 4.2, stock: 25 },
    ],
  },
  {
    id: "nike-running-shoes",
    name: "Nike Running Shoes",
    category: "Fashion",
    description: "Comfortable sports running shoes.",
    image: "/static/images/fashion/nike-running-shoes.jpeg",
    trending: true,
    featured: false,
    sellers: [
      { seller_name: "FitWear", price: 120, delivery_days: 3, rating: 4.6, stock: 40 },
      { seller_name: "SportZone", price: 110, delivery_days: 5, rating: 4.3, stock: 30 },
    ],
  },
  {
    id: "leather-handbag",
    name: "Leather Handbag",
    category: "Fashion",
    description: "Premium leather handbag for daily use.",
    image: "/static/images/fashion/leather-handbag.jpeg",
    trending: false,
    featured: true,
    sellers: [
      { seller_name: "StyleMart", price: 85, delivery_days: 4, rating: 4.5, stock: 25 },
      { seller_name: "UrbanLook", price: 80, delivery_days: 6, rating: 4.2, stock: 20 },
    ],
  },
  {
    id: "blender-mixer",
    name: "Blender Mixer",
    category: "Home",
    description: "High-speed kitchen blender.",
    image: "/static/images/home/blender-mixer.jpg",
    trending: false,
    featured: true,
    sellers: [
      { seller_name: "HomeEase", price: 70, delivery_days: 3, rating: 4.3, stock: 50 },
      { seller_name: "KitchenPro", price: 65, delivery_days: 5, rating: 4.1, stock: 45 },
    ],
  },
  {
    id: "sofa-set",
    name: "Sofa Set",
    category: "Home",
    description: "Luxury 3-seater sofa.",
    image: "/static/images/home/sofa-set.jpeg",
    trending: true,
    featured: false,
    sellers: [
      { seller_name: "FurniWorld", price: 499, delivery_days: 7, rating: 4.4, stock: 10 },
      { seller_name: "ComfortLiving", price: 480, delivery_days: 9, rating: 4.2, stock: 8 },
    ],
  },
  {
    id: "face-serum",
    name: "Face Serum",
    category: "Beauty",
    description: "Hydrating vitamin C serum.",
    image: "/static/images/beauty/face-serum.jpeg",
    trending: true,
    featured: false,
    sellers: [
      { seller_name: "GlowCare", price: 25, delivery_days: 3, rating: 4.6, stock: 60 },
      { seller_name: "SkinPlus", price: 22, delivery_days: 5, rating: 4.3, stock: 50 },
    ],
  },
  {
    id: "perfume-spray",
    name: "Perfume Spray",
    category: "Beauty",
    description: "Long-lasting fragrance.",
    image: "/static/images/beauty/perfume-spray.jpeg",
    trending: false,
    featured: true,
    sellers: [
      { seller_name: "FragranceHub", price: 40, delivery_days: 4, rating: 4.5, stock: 30 },
      { seller_name: "LuxuryScents", price: 38, delivery_days: 6, rating: 4.3, stock: 25 },
    ],
  },
];

const categoryBlueprints = {
  Electronics: [
    "Bluetooth Speaker",
    "Gaming Laptop",
    "Wireless Earbuds",
    "Tablet Pro",
    "Smart Refrigerator",
    "Noise Cancelling Headphones",
  ],
  Fashion: [
    "Denim Jacket",
    "Casual Sneakers",
    "Cotton Kurta",
    "Designer Wallet",
    "Travel Backpack",
    "Classic Sunglasses",
  ],
  Home: [
    "Air Fryer",
    "Dining Table",
    "Vacuum Cleaner",
    "Bedside Lamp",
    "Bookshelf Rack",
    "Microwave Oven",
  ],
  Beauty: [
    "Matte Lipstick",
    "Hair Dryer",
    "Skin Cleanser",
    "Night Repair Cream",
    "Sunscreen Gel",
    "Makeup Brush Set",
  ],
  Sports: [
    "Yoga Mat",
    "Tennis Racket",
    "Cricket Bat",
    "Football Kit",
    "Dumbbell Set",
    "Cycling Helmet",
  ],
  Books: [
    "Startup Playbook",
    "Modern Web Design",
    "Machine Learning Basics",
    "Productivity Handbook",
    "Retail Strategy Guide",
    "Data Storytelling",
  ],
};

const categoryDescriptions = {
  Electronics: "Smart consumer electronics with daily-use performance and strong seller competition.",
  Fashion: "Versatile fashion essentials built for comfort, style, and everyday value.",
  Home: "Practical home products designed for comfort, kitchen utility, and organized living.",
  Beauty: "Personal care and beauty products focused on routine use and reliable seller value.",
  Sports: "Fitness and sports gear for training, mobility, and active lifestyles.",
  Books: "Popular titles for learning, growth, technology, and modern business thinking.",
};

function slugify(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function categoryFolder(category) {
  return category.toLowerCase();
}

function buildGeneratedProduct(category, name, index) {
  const basePrice = 35 + index * 18 + category.length * 4;
  const sellerCount = 2 + (index % 3);
  const sellers = Array.from({ length: sellerCount }, (_, sellerIndex) => {
    const sellerName = sellerPools[(index + sellerIndex + category.length) % sellerPools.length];
    const price = Number((basePrice + sellerIndex * 9 + (index % 4) * 3).toFixed(2));
    const deliveryDays = 2 + ((index + sellerIndex) % 6);
    const rating = Number((4.0 + ((index + sellerIndex) % 9) * 0.1).toFixed(1));
    const stock = 18 + index * 6 + sellerIndex * 11;

    return {
      seller_name: sellerName,
      price,
      delivery_days: deliveryDays,
      rating,
      stock,
    };
  });

  return {
    id: slugify(`${category}-${name}`),
    name,
    category,
    description: categoryDescriptions[category],
    image: `/static/images/${categoryFolder(category)}/${categoryFolder(category)}${(index % 8) + 1}.jpg`,
    trending: index % 2 === 0,
    featured: index % 3 === 0,
    sellers,
  };
}

function normalizeProduct(product) {
  const imageOverrides = {
    "Bluetooth Speaker": "/static/images/electronics/bluetooth-speaker.avif",
    "Gaming Laptop": "/static/images/electronics/gaming-laptop.jpeg",
    "Wireless Earbuds": "/static/images/electronics/wireless-earbuds.png",
    "Tablet Pro": "/static/images/electronics/tablet-pro.jpeg",
    "Smart Refrigerator": "/static/images/electronics/smart-refrigerator.jpeg",
    "Denim Jacket": "/static/images/fashion/denim-jacket.jpeg",
    "Travel Backpack": "/static/images/fashion/travel-backpack.jpeg",
    "Designer Wallet": "/static/images/fashion/designer-wallet.jpeg",
    "Classic Sunglasses": "/static/images/fashion/classic-sunglasses.jpeg",
    "Air Fryer": "/static/images/home/air-fryer.jpeg",
    "Dining Table": "/static/images/home/dining-table.jpeg",
    "Vacuum Cleaner": "/static/images/home/vacuum-cleaner.jpeg",
    "Bookshelf Rack": "/static/images/home/bookshelf-rack.jpeg",
    "Microwave Oven": "/static/images/home/microwave-oven.jpeg",
    "Matte Lipstick": "/static/images/beauty/matte-lipstick.jpeg",
    "Hair Dryer": "/static/images/beauty/hair-dryer.jpg",
    "Skin Cleanser": "/static/images/beauty/skin-cleanser.jpg",
    "Night Repair Cream": "/static/images/beauty/night-repair-cream.jpg",
    "Sunscreen Gel": "/static/images/beauty/sunscreen-gel.jpg",
    "Makeup Brush Set": "/static/images/beauty/makeup-brush-set.jpg",
    "Yoga Mat": "/static/images/sports/yoga-mat.jpeg",
    "Tennis Racket": "/static/images/sports/tennis-racket.jpeg",
    "Cricket Bat": "/static/images/sports/cricket-bat.jpeg",
    "Startup Playbook": "/static/images/books/startup-playbook.jpeg",
    "Modern Web Design": "/static/images/books/modern-web-design.jpeg",
    "Machine Learning Basics": "/static/images/books/machine-learning-basics.jpeg",
    "Productivity Handbook": "/static/images/books/productivity-handbook.jpeg",
    "Retail Strategy Guide": "/static/images/books/retail-strategy-guide.jpeg",
    "Data Storytelling": "/static/images/books/data-storytelling.jpeg",
  };

  return {
    id: String(product.id),
    name: product.name,
    category: product.category,
    description: product.description,
    image: imageOverrides[product.name] ?? product.image,
    art: product.name,
    trending: Boolean(product.trending),
    featured: Boolean(product.featured),
    sellers: product.sellers.map((seller, index) => ({
      id: `${slugify(product.name)}-${slugify(seller.seller_name)}-${index + 1}`,
      name: seller.seller_name,
      price: Number(seller.price),
      deliveryDays: Number(seller.delivery_days),
      rating: Number(seller.rating),
      stock: Number(seller.stock),
    })),
  };
}

const generatedProducts = Object.entries(categoryBlueprints).flatMap(([category, names]) =>
  names.map((name, index) => buildGeneratedProduct(category, name, index + 1)),
);

export const customerCatalog = [...curatedProducts, ...generatedProducts].map(normalizeProduct);
