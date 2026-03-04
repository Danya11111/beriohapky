import { NotFoundError } from '../utils/errors';
import { db } from '../database/connection';
import { PaginationResult } from '../types/pagination';
import { logger } from '../utils/logger';

export interface Product {
  id: number;
  name: string;
  description?: string;
  price: number;
  old_price?: number;
  cost_price?: number;
  currency: string;
  category_id?: number;
  category_name?: string;
  images: string[];
  composition?: Array<{ name: string; quantity: number }>;
  stock_quantity?: number;
  in_stock: boolean;
  is_hit?: boolean;
  sort_order?: number;
  is_active?: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface ProductFilters {
  categoryId?: number;
  categorySlug?: string;
  search?: string;
  inStock?: boolean;
  minPrice?: number;
  maxPrice?: number;
  page?: number;
  limit?: number;
  sort?: 'default' | 'price_asc' | 'price_desc' | 'newest' | 'oldest';
}

export interface ProductsResponse {
  data: Product[];
  pagination: PaginationResult;
}

function orderByClause(sort: string, tableAlias: string): string {
  const t = tableAlias ? `${tableAlias}.` : '';
  switch (sort) {
    case 'price_asc':
      return `${t}price ASC NULLS LAST`;
    case 'price_desc':
      return `${t}price DESC NULLS LAST`;
    case 'oldest':
      return `${t}created_at ASC NULLS LAST`;
    case 'newest':
      return `${t}created_at DESC NULLS LAST`;
    case 'default':
    default:
      return `${t}sort_order ASC NULLS LAST, ${t}id ASC`;
  }
}

export class ProductService {
  async getProducts(filters: ProductFilters = {}): Promise<ProductsResponse> {
    const {
      categoryId,
      categorySlug,
      search,
      inStock,
      minPrice,
      maxPrice,
      page = 1,
      limit = 20,
      sort = 'default',
    } = filters;

    const conditions: string[] = ['p.is_active = true'];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (inStock === true) {
      conditions.push('p.in_stock = true');
    }

    if (categoryId != null && categoryId > 0) {
      conditions.push(`p.category_id = $${paramIndex}`);
      params.push(categoryId);
      paramIndex += 1;
    }

    if (categorySlug && categorySlug !== 'all') {
      conditions.push(`c.slug = $${paramIndex}`);
      params.push(categorySlug);
      paramIndex += 1;
    }

    if (search && search.trim()) {
      const words = search.trim().split(/\s+/).filter(Boolean);
      const wordConditions = words.map((word) => {
        const pattern = `%${word}%`;
        params.push(pattern);
        const idx = paramIndex;
        paramIndex += 1;
        return `(p.name ILIKE $${idx} OR p.description ILIKE $${idx})`;
      });
      if (wordConditions.length > 0) {
        conditions.push(`(${wordConditions.join(' AND ')})`);
      }
    }

    if (minPrice != null && Number.isFinite(minPrice)) {
      conditions.push(`p.price >= $${paramIndex}`);
      params.push(minPrice);
      paramIndex += 1;
    }
    if (maxPrice != null && Number.isFinite(maxPrice)) {
      conditions.push(`p.price <= $${paramIndex}`);
      params.push(maxPrice);
      paramIndex += 1;
    }

    const whereSql = conditions.join(' AND ');
    const offset = (page - 1) * limit;

    const countResult = await db.query(
      `SELECT COUNT(*)::int AS total 
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       WHERE ${whereSql}`,
      params
    );
    const total = countResult.rows[0]?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const orderSql = orderByClause(sort, 'p');

    const dataResult = await db.query(
      `SELECT p.id, p.name, p.description, p.price, p.old_price, p.cost_price, p.images, p.composition, p.stock_quantity, p.in_stock, p.is_hit, p.sort_order, p.is_active, p.created_at, p.updated_at,
              c.name AS category_name, c.id AS category_id
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       WHERE ${whereSql}
       ORDER BY ${orderSql}
       LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...params, limit, offset]
    );

    const products: Product[] = dataResult.rows.map(row => ({
      id: row.id,
      name: row.name,
      description: row.description ?? undefined,
      price: parseFloat(row.price),
      old_price: row.old_price != null ? parseFloat(row.old_price) : undefined,
      cost_price: row.cost_price != null ? parseFloat(row.cost_price) : undefined,
      currency: 'RUB',
      category_id: row.category_id ?? undefined,
      category_name: row.category_name ?? undefined,
      images: Array.isArray(row.images) ? row.images : [],
      composition: Array.isArray(row.composition) ? row.composition : [],
      stock_quantity: row.stock_quantity != null ? Number(row.stock_quantity) : undefined,
      in_stock: Boolean(row.in_stock),
      is_hit: Boolean(row.is_hit),
      sort_order: row.sort_order,
      is_active: Boolean(row.is_active),
      created_at: new Date(row.created_at),
      updated_at: new Date(row.updated_at),
    }));

    return {
      data: products,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    };
  }

  async getProductById(id: number): Promise<Product> {
    const result = await db.query(
      `SELECT p.id, p.name, p.description, p.price, p.old_price, p.cost_price, p.images, p.composition, p.stock_quantity, p.in_stock, p.is_hit, p.sort_order, p.is_active, p.created_at, p.updated_at,
              c.name AS category_name, c.id AS category_id
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       WHERE p.id = $1 AND p.is_active = true`,
      [id]
    );
    const row = result.rows[0];
    if (!row) {
      throw new NotFoundError(`Product with id ${id} not found`);
    }

    return {
      id: row.id,
      name: row.name,
      description: row.description ?? undefined,
      price: parseFloat(row.price),
      old_price: row.old_price != null ? parseFloat(row.old_price) : undefined,
      cost_price: row.cost_price != null ? parseFloat(row.cost_price) : undefined,
      currency: 'RUB',
      category_id: row.category_id ?? undefined,
      category_name: row.category_name ?? undefined,
      images: Array.isArray(row.images) ? row.images : [],
      composition: Array.isArray(row.composition) ? row.composition : [],
      stock_quantity: row.stock_quantity != null ? Number(row.stock_quantity) : undefined,
      in_stock: Boolean(row.in_stock),
      is_hit: Boolean(row.is_hit),
      sort_order: row.sort_order,
      is_active: Boolean(row.is_active),
      created_at: new Date(row.created_at),
      updated_at: new Date(row.updated_at),
    };
  }
}

export const productService = new ProductService();
