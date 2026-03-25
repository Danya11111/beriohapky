import { Request, Response } from 'express';
import { db } from '../../database/connection';
import { buildSuccessResponse } from '../utils/response';
import { ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors';
import { config } from '../../config';

type DiscountType = 'percent' | 'fixed';

function assertPromocodesModuleEnabled(): void {
  if (!config.admin.modules.promocodes) {
    throw new ForbiddenError('Admin module "promocodes" is disabled');
  }
}

function normalizeCode(code: string): string {
  return String(code || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function parseDiscountType(raw: unknown): DiscountType {
  const value = String(raw || '').trim().toLowerCase();
  if (value === 'percent' || value === 'fixed') return value;
  throw new ValidationError('discountType must be "percent" or "fixed"');
}

function toNullableNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toNullableDate(value: unknown): string | null {
  if (value == null || value === '') return null;
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) throw new ValidationError('Invalid datetime value');
  return d.toISOString();
}

export const adminPromocodesController = {
  async list(_req: Request, res: Response): Promise<void> {
    assertPromocodesModuleEnabled();
    const result = await db.query(
      `SELECT id, code, description, discount_type, discount_value, min_order_sum,
              usage_limit, usage_count, starts_at, ends_at, is_active, created_at, updated_at
       FROM promocodes
       ORDER BY created_at DESC, id DESC`
    );
    const rows = result.rows.map((row) => ({
      id: row.id,
      code: row.code,
      description: row.description ?? '',
      discountType: row.discount_type as DiscountType,
      discountValue: Number(row.discount_value) || 0,
      minOrderSum: Number(row.min_order_sum) || 0,
      usageLimit: row.usage_limit == null ? null : Number(row.usage_limit),
      usageCount: Number(row.usage_count) || 0,
      startsAt: row.starts_at ? new Date(row.starts_at).toISOString() : null,
      endsAt: row.ends_at ? new Date(row.ends_at).toISOString() : null,
      isActive: Boolean(row.is_active),
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
    }));
    res.json(buildSuccessResponse(rows));
  },

  async create(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.promocodes.create', targetEntityType: 'promocode', targetEntityLabel: String(req.body?.code || '') };
    assertPromocodesModuleEnabled();
    const body = req.body || {};
    const code = normalizeCode(body.code);
    const description = body.description == null ? '' : String(body.description);
    const discountType = parseDiscountType(body.discountType);
    const discountValue = Number(body.discountValue);
    const minOrderSum = Math.max(0, Number(body.minOrderSum || 0));
    const usageLimit = toNullableNumber(body.usageLimit);
    const startsAt = toNullableDate(body.startsAt);
    const endsAt = toNullableDate(body.endsAt);
    const isActive = body.isActive == null ? true : Boolean(body.isActive);

    if (!code) throw new ValidationError('code is required');
    if (!Number.isFinite(discountValue) || discountValue <= 0) {
      throw new ValidationError('discountValue must be greater than 0');
    }
    if (discountType === 'percent' && discountValue > 100) {
      throw new ValidationError('Percent discount cannot exceed 100');
    }
    if (usageLimit != null && usageLimit < 1) {
      throw new ValidationError('usageLimit must be >= 1');
    }
    if (startsAt && endsAt && new Date(startsAt).getTime() > new Date(endsAt).getTime()) {
      throw new ValidationError('startsAt cannot be after endsAt');
    }

    try {
      const result = await db.query(
        `INSERT INTO promocodes
           (code, description, discount_type, discount_value, min_order_sum, usage_limit, starts_at, ends_at, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [code, description, discountType, discountValue, minOrderSum, usageLimit, startsAt, endsAt, isActive]
      );
      res.json(buildSuccessResponse({ id: result.rows[0].id }));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/duplicate key|unique/i.test(message)) {
        throw new ValidationError('Промокод с таким кодом уже существует');
      }
      throw err;
    }
  },

  async update(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.promocodes.update', targetEntityType: 'promocode', targetEntityId: req.params.id, targetEntityLabel: typeof req.body?.code === 'string' ? req.body.code : undefined };
    assertPromocodesModuleEnabled();
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) throw new ValidationError('Invalid promocode id');
    const beforeResult = await db.query<{
      code: string;
      description: string | null;
      discount_type: string;
      discount_value: string;
      min_order_sum: string;
      usage_limit: number | null;
      starts_at: Date | null;
      ends_at: Date | null;
      is_active: boolean;
    }>(
      `SELECT code, description, discount_type, discount_value::text, min_order_sum::text, usage_limit, starts_at, ends_at, is_active
       FROM promocodes WHERE id = $1`,
      [id]
    );

    const body = req.body || {};
    const fields: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (body.code !== undefined) {
      const code = normalizeCode(body.code);
      if (!code) throw new ValidationError('code cannot be empty');
      fields.push(`code = $${idx++}`);
      values.push(code);
    }
    if (body.description !== undefined) {
      fields.push(`description = $${idx++}`);
      values.push(String(body.description ?? ''));
    }
    if (body.discountType !== undefined) {
      fields.push(`discount_type = $${idx++}`);
      values.push(parseDiscountType(body.discountType));
    }
    if (body.discountValue !== undefined) {
      const discountValue = Number(body.discountValue);
      if (!Number.isFinite(discountValue) || discountValue <= 0) {
        throw new ValidationError('discountValue must be greater than 0');
      }
      fields.push(`discount_value = $${idx++}`);
      values.push(discountValue);
    }
    if (body.minOrderSum !== undefined) {
      const minOrderSum = Math.max(0, Number(body.minOrderSum || 0));
      fields.push(`min_order_sum = $${idx++}`);
      values.push(minOrderSum);
    }
    if (body.usageLimit !== undefined) {
      const usageLimit = toNullableNumber(body.usageLimit);
      if (usageLimit != null && usageLimit < 1) throw new ValidationError('usageLimit must be >= 1');
      fields.push(`usage_limit = $${idx++}`);
      values.push(usageLimit);
    }
    if (body.startsAt !== undefined) {
      fields.push(`starts_at = $${idx++}`);
      values.push(toNullableDate(body.startsAt));
    }
    if (body.endsAt !== undefined) {
      fields.push(`ends_at = $${idx++}`);
      values.push(toNullableDate(body.endsAt));
    }
    if (body.isActive !== undefined) {
      fields.push(`is_active = $${idx++}`);
      values.push(Boolean(body.isActive));
    }

    if (!fields.length) throw new ValidationError('Nothing to update');

    values.push(id);
    const result = await db.query(
      `UPDATE promocodes
       SET ${fields.join(', ')}, updated_at = NOW()
       WHERE id = $${idx}
       RETURNING id`,
      values
    );
    if (!result.rowCount) throw new NotFoundError('Promocode not found');
    const afterResult = await db.query<{
      code: string;
      description: string | null;
      discount_type: string;
      discount_value: string;
      min_order_sum: string;
      usage_limit: number | null;
      starts_at: Date | null;
      ends_at: Date | null;
      is_active: boolean;
    }>(
      `SELECT code, description, discount_type, discount_value::text, min_order_sum::text, usage_limit, starts_at, ends_at, is_active
       FROM promocodes WHERE id = $1`,
      [id]
    );
    const before = beforeResult.rows[0];
    const after = afterResult.rows[0];
    if (before && after) {
      const changes: string[] = [];
      const keys: Array<keyof typeof before> = [
        'code',
        'description',
        'discount_type',
        'discount_value',
        'min_order_sum',
        'usage_limit',
        'starts_at',
        'ends_at',
        'is_active',
      ];
      keys.forEach((key) => {
        if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
          changes.push(`${String(key)}: ${String(before[key] ?? 'null')} -> ${String(after[key] ?? 'null')}`);
        }
      });
      req.adminAudit = {
        ...req.adminAudit,
        changeSummary: changes.length ? changes.join('; ') : undefined,
      };
    }
    res.json(buildSuccessResponse({ id }));
  },

  async remove(req: Request, res: Response): Promise<void> {
    req.adminAudit = { action: 'admin.promocodes.delete', targetEntityType: 'promocode', targetEntityId: req.params.id, reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined };
    assertPromocodesModuleEnabled();
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) throw new ValidationError('Invalid promocode id');
    const result = await db.query('DELETE FROM promocodes WHERE id = $1 RETURNING id', [id]);
    if (!result.rowCount) throw new NotFoundError('Promocode not found');
    res.json(buildSuccessResponse({ id }));
  },
};

