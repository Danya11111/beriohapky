export type Category = {
  id: number;
  name: string;
  slug?: string;
  parent_id?: number;
  sort_order?: number;
  is_active?: boolean;
};

export type CategoryDraft = Partial<Category> & { product_ids?: number[] };

export type Product = {
  id: number;
  category_id?: number;
  name: string;
  description?: string;
  price: number;
  old_price?: number;
  cost_price?: number;
  images: string[];
  composition?: Array<{ name: string; quantity: number }>;
  stock_quantity?: number;
  in_stock: boolean;
  is_hit: boolean;
  sort_order: number;
  is_active: boolean;
  category_name?: string;
};

export type ProductDraft = Omit<Partial<Product>, 'category_id'> & { category_id?: number | '__new__' | 'all' };

