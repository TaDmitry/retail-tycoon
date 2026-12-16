type Locale = 'ru' | 'en';
type Name = Readonly<Record<Locale, string>>;
export const categories = {
	bakery: { ru: 'Хлебобулочные изделия', en: 'Bakery' },
	dairy: { ru: 'Молочная продукция', en: 'Dairy' },
	meat: { ru: 'Мясная продукция', en: 'Meat' },
	pantry: { ru: 'Бакалея', en: 'Pantry' },
	drinks: { ru: 'Напитки', en: 'Drinks' },
	sweets: { ru: 'Сладости', en: 'Sweets' },
	household: { ru: 'Бытовые товары', en: 'Household' },
} satisfies Record<string, Name>;
export type CategoryId = keyof typeof categories;

export interface Product {
	readonly id: string;
	readonly category: CategoryId;
	readonly name: Name;
	readonly costCents: number;
	readonly marketCents: number;
	readonly baseDemand: number;
}
function product(
	id: string,
	category: CategoryId,
	ru: string,
	en: string,
	costCents: number,
	marketCents: number,
	baseDemand: number
): Product {
	return Object.freeze({
		id,
		category,
		name: Object.freeze({ ru, en }),
		costCents,
		marketCents,
		baseDemand,
	});
}
// Profile 1 by design: new economy profiles must copy, not edit these rows.
export const kioskCatalogV1: readonly Product[] = Object.freeze([
	product('bread', 'bakery', 'Хлеб', 'Bread', 100, 125, 12),
	product('bun', 'bakery', 'Булочка', 'Bun', 50, 75, 10),
	product('milk', 'dairy', 'Молоко', 'Milk', 120, 160, 10),
	product('cheese', 'dairy', 'Сыр', 'Cheese', 300, 400, 4),
	product('sausage', 'meat', 'Колбаса', 'Sausage', 350, 475, 4),
	product('frankfurters', 'meat', 'Сосиски', 'Frankfurters', 250, 340, 5),
	product('rice', 'pantry', 'Рис', 'Rice', 150, 200, 6),
	product('pasta', 'pantry', 'Макароны', 'Pasta', 100, 140, 7),
	product('water', 'drinks', 'Вода', 'Water', 40, 65, 12),
	product('juice', 'drinks', 'Сок', 'Juice', 100, 150, 8),
	product('chocolate', 'sweets', 'Шоколад', 'Chocolate', 80, 120, 8),
	product('cookies', 'sweets', 'Печенье', 'Cookies', 90, 130, 7),
	product('soap', 'household', 'Мыло', 'Soap', 70, 110, 4),
	product('detergent', 'household', 'Стиральный порошок', 'Laundry detergent', 300, 420, 3),
]);

export const catalogV1: readonly Product[] = Object.freeze([
	...kioskCatalogV1,
	product('eggs', 'dairy', 'Яйца', 'Eggs', 200, 270, 8),
	product('yogurt', 'dairy', 'Йогурт', 'Yogurt', 80, 115, 8),
	product('chicken', 'meat', 'Куриное мясо', 'Chicken', 320, 430, 5),
	product('tea', 'pantry', 'Чай', 'Tea', 180, 250, 4),
	product('coffee', 'pantry', 'Кофе', 'Coffee', 450, 600, 4),
	product('toothpaste', 'household', 'Зубная паста', 'Toothpaste', 150, 210, 3),
]);

export const kioskCatalog = kioskCatalogV1;
export const catalog = catalogV1;
