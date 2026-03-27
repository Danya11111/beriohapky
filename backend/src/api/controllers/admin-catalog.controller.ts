import fs from 'fs/promises';
import path from 'path';
import { randomUUID } from 'crypto';
import { Request, Response } from 'express';
import { db } from '../../database/connection';
import { buildSuccessResponse } from '../utils/response';
import { ValidationError, NotFoundError } from '../../utils/errors';

type CompositionLine = { name: string; quantity: number };

function summarizeChanges(beforeRow: Record<string, unknown>, afterRow: Record<string, unknown>, keys: string[]): string | undefined {
  const changes: string[] = [];
  keys.forEach((key) => {
    const beforeValue = beforeRow[key];
    const afterValue = afterRow[key];
    if (JSON.stringify(beforeValue) !== JSON.stringify(afterValue)) {
      changes.push(`${key}: ${String(beforeValue ?? 'null')} -> ${String(afterValue ?? 'null')}`);
    }
  });
  return changes.length ? changes.join('; ') : undefined;
}

function toCategorySlug(value: string): string {
  const base = value
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9а-яё-]/gi, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || `category-${Date.now()}`;
}

async function getUniqueCategorySlug(baseName: string, preferredSlug?: string): Promise<string> {
  const rawBase = preferredSlug?.trim() || toCategorySlug(baseName);
  let slug = rawBase;
  let suffix = 1;
  while (true) {
    const exists = await db.query<{ id: number }>('SELECT id FROM categories WHERE slug = $1 LIMIT 1', [slug]);
    if (exists.rows.length === 0) {
      return slug;
    }
    slug = `${rawBase}-${suffix}`;
    suffix += 1;
  }
}

function normalizeComposition(raw: unknown): CompositionLine[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item): CompositionLine | null => {
      if (!item || typeof item !== 'object') return null;
      const row = item as Record<string, unknown>;
      const name = typeof row.name === 'string' ? row.name.trim() : '';
      const quantityRaw = typeof row.quantity === 'number' ? row.quantity : Number(row.quantity);
      const quantity = Number.isFinite(quantityRaw) ? Math.max(1, Math.floor(quantityRaw)) : 1;
      if (!name) return null;
      return { name, quantity };
    })
    .filter((item): item is CompositionLine => item !== null);
}

export const adminCatalogController = {
  // Categories
  async getCategories(req: Request, res: Response): Promise<void> {
    const result = await db.query('SELECT * FROM categories ORDER BY sort_order ASC, id ASC');
    res.json(buildSuccessResponse(result.rows));
  },

  async createCategory(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.catalog.category.create', targetEntityType: 'category', targetEntityLabel: String(req.body?.name || '') };
    const { name, slug, parent_id, sort_order, is_active, product_ids, product_order_ids } = req.body;
    if (!name) throw new ValidationError('Name is required');
    const categorySlug = await getUniqueCategorySlug(String(name), typeof slug === 'string' ? slug : undefined);

    const result = await db.query(
      `INSERT INTO categories (name, slug, parent_id, sort_order, is_active)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [name, categorySlug, parent_id || null, sort_order || 0, is_active ?? true]
    );
    const created = result.rows[0];

    if (Array.isArray(product_ids) && product_ids.length > 0) {
      const ids = product_ids.map((id: unknown) => Number(id)).filter((id: number) => Number.isInteger(id) && id > 0);
      if (ids.length > 0) {
        await db.query(`UPDATE products SET category_id = $1, updated_at = NOW() WHERE id = ANY($2::int[])`, [created.id, ids]);
      }
    }
    if (Array.isArray(product_order_ids) && product_order_ids.length > 0) {
      const orderedIds = product_order_ids
        .map((id: unknown) => Number(id))
        .filter((id: number) => Number.isInteger(id) && id > 0);
      for (let index = 0; index < orderedIds.length; index += 1) {
        await db.query(
          `UPDATE products SET category_id = $1, sort_order = $2, updated_at = NOW() WHERE id = $3`,
          [created.id, index, orderedIds[index]]
        );
      }
    }

    res.json(buildSuccessResponse(created));
  },

  async updateCategory(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.catalog.category.update', targetEntityType: 'category', targetEntityId: req.params.id, targetEntityLabel: typeof req.body?.name === 'string' ? req.body.name : undefined };
    const id = parseInt(req.params.id, 10);
    const { name, slug, parent_id, sort_order, is_active, product_ids, product_order_ids } = req.body;
    const beforeResult = await db.query<{ name: string; slug: string; parent_id: number | null; sort_order: number; is_active: boolean }>(
      `SELECT name, slug, parent_id, sort_order, is_active FROM categories WHERE id = $1`,
      [id]
    );
    let nextSlug: string | undefined;
    if (typeof slug === 'string' && slug.trim().length > 0) {
      nextSlug = slug.trim();
    }
    
    const result = await db.query(
      `UPDATE categories 
       SET name = COALESCE($1, name),
           slug = COALESCE($2, slug),
           parent_id = COALESCE($3, parent_id),
           sort_order = COALESCE($4, sort_order),
           is_active = COALESCE($5, is_active),
           updated_at = NOW()
       WHERE id = $6 RETURNING *`,
      [name, nextSlug, parent_id, sort_order, is_active, id]
    );

    if (result.rowCount === 0) throw new NotFoundError('Category not found');

    if (Array.isArray(product_ids)) {
      const ids = product_ids.map((x: unknown) => Number(x)).filter((x: number) => Number.isInteger(x) && x > 0);
      await db.query(`UPDATE products SET category_id = NULL, updated_at = NOW() WHERE category_id = $1`, [id]);
      if (ids.length > 0) {
        await db.query(`UPDATE products SET category_id = $1, updated_at = NOW() WHERE id = ANY($2::int[])`, [id, ids]);
      }
    }
    if (Array.isArray(product_order_ids) && product_order_ids.length > 0) {
      const orderedIds = product_order_ids
        .map((x: unknown) => Number(x))
        .filter((x: number) => Number.isInteger(x) && x > 0);
      for (let index = 0; index < orderedIds.length; index += 1) {
        await db.query(
          `UPDATE products SET category_id = $1, sort_order = $2, updated_at = NOW() WHERE id = $3`,
          [id, index, orderedIds[index]]
        );
      }
    }

    const afterResult = await db.query<{ name: string; slug: string; parent_id: number | null; sort_order: number; is_active: boolean }>(
      `SELECT name, slug, parent_id, sort_order, is_active FROM categories WHERE id = $1`,
      [id]
    );
    if (beforeResult.rows[0] && afterResult.rows[0]) {
      req.adminAudit = {
        ...req.adminAudit,
        changeSummary: summarizeChanges(beforeResult.rows[0], afterResult.rows[0], ['name', 'slug', 'parent_id', 'sort_order', 'is_active']),
      };
    }

    res.json(buildSuccessResponse(result.rows[0]));
  },

  async deleteCategory(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.catalog.category.delete', targetEntityType: 'category', targetEntityId: req.params.id, reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined };
    const id = parseInt(req.params.id, 10);
    const result = await db.query('DELETE FROM categories WHERE id = $1 RETURNING id', [id]);
    if (result.rowCount === 0) throw new NotFoundError('Category not found');
    res.json(buildSuccessResponse({ success: true }));
  },

  async reorderCategories(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.catalog.category.reorder', targetEntityType: 'category' };
    const { items } = req.body as { items?: Array<{ id: number; sort_order: number }> };
    if (!Array.isArray(items) || items.length === 0) {
      throw new ValidationError('items array is required');
    }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      for (const { id, sort_order } of items) {
        const idNum = Number(id);
        const orderNum = Number(sort_order);
        if (!Number.isInteger(idNum) || idNum <= 0) continue;
        const order = Number.isFinite(orderNum) ? Math.max(0, Math.floor(orderNum)) : 0;
        await client.query(
          'UPDATE categories SET sort_order = $1, updated_at = NOW() WHERE id = $2',
          [order, idNum]
        );
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    res.json(buildSuccessResponse({ success: true }));
  },

  // Products
  async getProducts(req: Request, res: Response): Promise<void> {
    const page = Math.max(1, parseInt(req.query.page as string || '1', 10));
    const limit = Math.max(1, parseInt(req.query.limit as string || '20', 10));
    const offset = (page - 1) * limit;

    const countResult = await db.query('SELECT COUNT(*) FROM products');
    const total = parseInt(countResult.rows[0].count, 10);

    const result = await db.query(
      `SELECT p.*, c.name as category_name 
       FROM products p 
       LEFT JOIN categories c ON p.category_id = c.id 
       ORDER BY p.sort_order ASC, p.id DESC 
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    res.json(buildSuccessResponse({
      items: result.rows,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
    }));
  },

  async createProduct(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.catalog.product.create', targetEntityType: 'product', targetEntityLabel: String(req.body?.name || '') };
    const { category_id, name, description, price, old_price, cost_price, images, in_stock, is_hit, sort_order, is_active, composition, stock_quantity } = req.body;
    if (!name || price == null) throw new ValidationError('Name and price are required');
    if (!Array.isArray(images) || images.length === 0) throw new ValidationError('At least one image is required');
    const stockQuantity =
      stock_quantity == null || stock_quantity === ''
        ? null
        : Math.max(0, Math.floor(Number(stock_quantity)));

    const costPrice =
      cost_price == null || cost_price === ''
        ? null
        : Math.max(0, Number(cost_price));
    if (costPrice != null && !Number.isFinite(costPrice)) {
      throw new ValidationError('Cost price must be a valid number');
    }

    const compositionRows = normalizeComposition(composition);
    const result = await db.query(
      `INSERT INTO products (category_id, name, description, price, old_price, cost_price, images, in_stock, is_hit, sort_order, is_active, composition, stock_quantity)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
      [
        category_id || null, name, description || null, price, old_price || null, costPrice,
        JSON.stringify(images || []), in_stock ?? true, is_hit ?? false, sort_order || 0, is_active ?? true,
        JSON.stringify(compositionRows),
        stockQuantity,
      ]
    );
    res.json(buildSuccessResponse(result.rows[0]));
  },

  async updateProduct(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.catalog.product.update', targetEntityType: 'product', targetEntityId: req.params.id, targetEntityLabel: typeof req.body?.name === 'string' ? req.body.name : undefined };
    const id = parseInt(req.params.id, 10);
    const beforeResult = await db.query<{
      category_id: number | null;
      name: string;
      description: string | null;
      price: string;
      old_price: string | null;
      cost_price: string | null;
      in_stock: boolean;
      is_hit: boolean;
      sort_order: number;
      is_active: boolean;
      stock_quantity: number | null;
    }>(
      `SELECT category_id, name, description, price::text, old_price::text, cost_price::text, in_stock, is_hit, sort_order, is_active, stock_quantity
       FROM products WHERE id = $1`,
      [id]
    );
    const { category_id, name, description, price, old_price, cost_price, images, in_stock, is_hit, sort_order, is_active, composition, stock_quantity } = req.body;
    const hasCostPrice = cost_price !== undefined;
    const costPrice =
      cost_price === undefined
        ? undefined
        : cost_price == null || cost_price === ''
          ? null
          : Math.max(0, Number(cost_price));
    if (costPrice !== undefined && costPrice != null && !Number.isFinite(costPrice)) {
      throw new ValidationError('Cost price must be a valid number');
    }
    const compositionRows = composition === undefined ? null : normalizeComposition(composition);
    const hasStockQuantity = stock_quantity !== undefined;
    const stockQuantity =
      stock_quantity === undefined
        ? undefined
        : stock_quantity == null || stock_quantity === ''
          ? null
          : Math.max(0, Math.floor(Number(stock_quantity)));
    const imagesPayload = images ? JSON.stringify(images) : null;
    if (Array.isArray(images) && images.length === 0) {
      throw new ValidationError('Product must contain at least one image');
    }

    const result = await db.query(
      `UPDATE products 
       SET category_id = $1,
           name = COALESCE($2, name),
           description = $3,
           price = COALESCE($4, price),
           old_price = $5,
           cost_price = CASE WHEN $6 THEN $7 ELSE cost_price END,
           images = COALESCE($8, images),
           in_stock = COALESCE($9, in_stock),
           is_hit = COALESCE($10, is_hit),
           sort_order = COALESCE($11, sort_order),
           is_active = COALESCE($12, is_active),
           composition = COALESCE($13, composition),
           stock_quantity = CASE WHEN $14 THEN $15 ELSE stock_quantity END,
           updated_at = NOW()
       WHERE id = $16 RETURNING *`,
      [
        category_id, name, description, price, old_price,
        hasCostPrice,
        costPrice,
        imagesPayload, in_stock, is_hit, sort_order, is_active,
        compositionRows ? JSON.stringify(compositionRows) : null,
        hasStockQuantity,
        stockQuantity,
        id,
      ]
    );

    if (result.rowCount === 0) throw new NotFoundError('Product not found');
    const afterResult = await db.query<{
      category_id: number | null;
      name: string;
      description: string | null;
      price: string;
      old_price: string | null;
      cost_price: string | null;
      in_stock: boolean;
      is_hit: boolean;
      sort_order: number;
      is_active: boolean;
      stock_quantity: number | null;
    }>(
      `SELECT category_id, name, description, price::text, old_price::text, cost_price::text, in_stock, is_hit, sort_order, is_active, stock_quantity
       FROM products WHERE id = $1`,
      [id]
    );
    if (beforeResult.rows[0] && afterResult.rows[0]) {
      req.adminAudit = {
        ...req.adminAudit,
        changeSummary: summarizeChanges(beforeResult.rows[0], afterResult.rows[0], [
          'category_id',
          'name',
          'description',
          'price',
          'old_price',
          'cost_price',
          'in_stock',
          'is_hit',
          'sort_order',
          'is_active',
          'stock_quantity',
        ]),
      };
    }
    res.json(buildSuccessResponse(result.rows[0]));
  },

  async updateProductStatus(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.catalog.product.update', targetEntityType: 'product', targetEntityId: req.params.id };
    const id = parseInt(req.params.id, 10);
    const { is_active, in_stock } = req.body as { is_active?: boolean; in_stock?: boolean };
    const beforeResult = await db.query<{ is_active: boolean; in_stock: boolean; name: string }>(
      `SELECT is_active, in_stock, name FROM products WHERE id = $1`,
      [id]
    );
    if (beforeResult.rowCount === 0) {
      throw new NotFoundError('Product not found');
    }

    const result = await db.query(
      `UPDATE products
       SET is_active = COALESCE($1, is_active),
           in_stock = COALESCE($2, in_stock),
           updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [is_active, in_stock, id]
    );

    const afterResult = await db.query<{ is_active: boolean; in_stock: boolean; name: string }>(
      `SELECT is_active, in_stock, name FROM products WHERE id = $1`,
      [id]
    );
    req.adminAudit = {
      ...req.adminAudit,
      targetEntityLabel: afterResult.rows[0]?.name,
      changeSummary:
        beforeResult.rows[0] && afterResult.rows[0]
          ? summarizeChanges(beforeResult.rows[0], afterResult.rows[0], ['is_active', 'in_stock'])
          : undefined,
    };

    res.json(buildSuccessResponse(result.rows[0]));
  },

  async deleteProduct(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.catalog.product.delete', targetEntityType: 'product', targetEntityId: req.params.id, reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined };
    const id = parseInt(req.params.id, 10);
    const result = await db.query('DELETE FROM products WHERE id = $1 RETURNING id', [id]);
    if (result.rowCount === 0) throw new NotFoundError('Product not found');
    res.json(buildSuccessResponse({ success: true }));
  },

  async reorderProducts(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.catalog.product.reorder', targetEntityType: 'product' };
    const { items } = req.body as { items?: Array<{ id: number; sort_order: number }> };
    if (!Array.isArray(items) || items.length === 0) {
      throw new ValidationError('items array is required');
    }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      for (const { id, sort_order } of items) {
        const idNum = Number(id);
        const orderNum = Number(sort_order);
        if (!Number.isInteger(idNum) || idNum <= 0) continue;
        const order = Number.isFinite(orderNum) ? Math.max(0, Math.floor(orderNum)) : 0;
        await client.query(
          'UPDATE products SET sort_order = $1, updated_at = NOW() WHERE id = $2',
          [order, idNum]
        );
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    res.json(buildSuccessResponse({ success: true }));
  },

  async uploadProductImage(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.catalog.product.upload_image', targetEntityType: 'product' };
    const { fileName, contentType, dataBase64 } = req.body ?? {};
    if (!fileName || !contentType || !dataBase64) {
      throw new ValidationError('fileName, contentType and dataBase64 are required');
    }

    if (typeof fileName !== 'string' || typeof contentType !== 'string' || typeof dataBase64 !== 'string') {
      throw new ValidationError('Invalid upload payload');
    }

    const allowedMime = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (!allowedMime.has(contentType)) {
      throw new ValidationError('Supported formats: JPG, PNG, WEBP');
    }

    const cleanName = fileName.replace(/[^\w.\-]/g, '').toLowerCase();
    const extension = cleanName.includes('.') ? cleanName.split('.').pop() : '';
    const safeExt =
      extension && ['jpg', 'jpeg', 'png', 'webp'].includes(extension)
        ? extension
        : contentType === 'image/png'
          ? 'png'
          : contentType === 'image/webp'
            ? 'webp'
            : 'jpg';

    const buffer = Buffer.from(dataBase64, 'base64');
    if (!buffer.length) {
      throw new ValidationError('File is empty');
    }
    if (buffer.length > 8 * 1024 * 1024) {
      throw new ValidationError('Max image size is 8MB');
    }

    const uploadsDir = path.resolve(process.cwd(), 'uploads', 'products');
    await fs.mkdir(uploadsDir, { recursive: true });

    const savedName = `${Date.now()}-${randomUUID()}.${safeExt}`;
    const outputPath = path.join(uploadsDir, savedName);
    await fs.writeFile(outputPath, buffer);

    res.json(
      buildSuccessResponse({
        url: `/uploads/products/${savedName}`,
      })
    );
  },
};
