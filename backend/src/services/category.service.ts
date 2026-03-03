import { NotFoundError } from '../utils/errors';
import { db } from '../database/connection';
import { logger } from '../utils/logger';

export interface Category {
  id: number;
  name: string;
  slug: string;
  parent_id?: number;
  description?: string;
  image?: string;
  icon?: string;
  sort_order: number;
  is_active: boolean;
  products_count?: number;
  children?: Category[];
}

export class CategoryService {
  async getCategories(): Promise<Category[]> {
    try {
      const result = await db.query(
        `SELECT id, name, slug, parent_id, sort_order, is_active
         FROM categories
         WHERE is_active = true
         ORDER BY sort_order ASC`
      );
      
      const mapped = result.rows.map(row => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        parent_id: row.parent_id ?? undefined,
        sort_order: row.sort_order,
        is_active: Boolean(row.is_active),
      }));

      return [{ id: 0, name: 'Все товары', slug: 'all', sort_order: 0, is_active: true }, ...mapped];
    } catch (e) {
      logger.warn('Failed to load categories from DB', {
        error: e instanceof Error ? e.message : String(e),
      });
      return [{ id: 0, name: 'Все товары', slug: 'all', sort_order: 0, is_active: true }];
    }
  }

  async getCategoryById(id: number): Promise<Category> {
    const list = await this.getCategories();
    const category = list.find((c) => c.id === id);
    if (!category) {
      throw new NotFoundError(`Category with id ${id} not found`);
    }
    return { ...category };
  }
}

export const categoryService = new CategoryService();
