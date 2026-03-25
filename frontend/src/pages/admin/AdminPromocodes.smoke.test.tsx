import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminPromocodes from './AdminPromocodes';

const mockGetAdminPromocodes = vi.fn();

vi.mock('../../hooks/useAdminPermissions', () => ({
  useAdminPermissions: () => ({
    hasPermission: () => true,
  }),
}));

vi.mock('../../api/admin.api', () => ({
  getAdminPromocodes: (...args: unknown[]) => mockGetAdminPromocodes(...args),
  createAdminPromocode: vi.fn(),
  updateAdminPromocode: vi.fn(),
  deleteAdminPromocode: vi.fn(),
}));

describe('AdminPromocodes smoke', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAdminPromocodes.mockResolvedValue([
      {
        id: 7,
        code: 'WELCOME10',
        description: 'test',
        discountType: 'percent',
        discountValue: 10,
        minOrderSum: 0,
        usageLimit: null,
        usageCount: 0,
        startsAt: null,
        endsAt: null,
        isActive: true,
        createdAt: null,
        updatedAt: null,
      },
    ]);
  });

  it('opens edit by deep link and opens danger confirm on delete', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/promocodes?promocodeId=7']}>
        <AdminPromocodes />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('admin-promocode-code-input')).toHaveValue('WELCOME10');
    });
    fireEvent.click(await screen.findByTestId('admin-promocode-delete-7'));
    expect(await screen.findByText('Удаление промокода')).toBeInTheDocument();
  });
});

