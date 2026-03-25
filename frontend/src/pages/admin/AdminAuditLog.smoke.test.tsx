import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminAuditLog from './AdminAuditLog';

const mockGetAdminAuditLog = vi.fn();

vi.mock('../../api/admin.api', () => ({
  getAdminAuditLog: (...args: unknown[]) => mockGetAdminAuditLog(...args),
}));

describe('AdminAuditLog smoke', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAdminAuditLog
      .mockResolvedValueOnce({
        data: [
          {
            id: '100',
            actorTelegramId: '4242',
            role: null,
            actionType: 'admin.catalog.product.update',
            entityType: 'product',
            entityId: '10',
            entityLabel: 'Роза',
            reason: null,
            changeSummary: null,
            status: 'success',
            statusCode: 200,
            durationMs: 20,
            method: 'PUT',
            path: '/api/admin/catalog/products/10',
            createdAt: '2026-03-25T10:00:00.000Z',
          },
        ],
        pagination: { limit: 50, hasMore: true, nextBeforeId: '100' },
      })
      .mockResolvedValueOnce({
        data: [],
        pagination: { limit: 50, hasMore: false, nextBeforeId: null },
      });
  });

  it('renders object-level link and loads more', async () => {
    render(
      <MemoryRouter>
        <AdminAuditLog />
      </MemoryRouter>
    );

    const link = await screen.findByRole('link', { name: 'Перейти к сущности' });
    expect(link.getAttribute('href')).toContain('/admin/catalog?tab=products&productId=10');

    fireEvent.click(screen.getByTestId('admin-audit-load-more'));
    await waitFor(() => {
      expect(mockGetAdminAuditLog).toHaveBeenCalledTimes(2);
    });
    expect(mockGetAdminAuditLog.mock.calls[1][0]).toMatchObject({ beforeId: '100' });
  });
});

