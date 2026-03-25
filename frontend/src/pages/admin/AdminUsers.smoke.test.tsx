import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminUsers from './AdminUsers';

const mockGetAdminUserDetails = vi.fn();

vi.mock('../../hooks/useAdminUsers', () => ({
  useAdminUsers: () => ({
    users: [
      {
        id: 42,
        name: 'Иван',
        phone: '+79990001122',
        telegramUsername: 'ivan',
        telegramId: '4242',
        createdAt: '2026-03-20T10:00:00.000Z',
        source: 'vk',
        orderCount: 3,
        totalSum: 9000,
        bonusBalance: 200,
      },
    ],
    pagination: null,
    loading: false,
    error: null,
    from: '',
    to: '',
    source: '',
    search: '',
    page: 1,
    sortBy: 'created_at',
    sortOrder: 'desc',
    setFrom: vi.fn(),
    setTo: vi.fn(),
    setSource: vi.fn(),
    setSearch: vi.fn(),
    setPage: vi.fn(),
    setSort: vi.fn(),
    resetFilters: vi.fn(),
  }),
}));

vi.mock('../../api/admin.api', () => ({
  getAdminUserDetails: (...args: unknown[]) => mockGetAdminUserDetails(...args),
}));

describe('AdminUsers smoke', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAdminUserDetails.mockResolvedValue({
      id: 42,
      telegramId: '4242',
      telegramUsername: 'ivan',
      name: 'Иван',
      phone: '+79990001122',
      source: 'vk',
      bonusBalance: 200,
      createdAt: '2026-03-20T10:00:00.000Z',
      orderCount: 3,
      totalSum: 9000,
      paidOrderCount: 2,
      paidTotalSum: 7000,
      lastOrderAt: '2026-03-22T10:00:00.000Z',
      recentOrders: [],
    });
  });

  it('opens user details by deep link userId', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/users?userId=42']}>
        <AdminUsers />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(mockGetAdminUserDetails).toHaveBeenCalledWith(42);
    });
    expect(await screen.findByText('Детали пользователя')).toBeInTheDocument();
    expect(screen.getByText('Telegram ID: 4242')).toBeInTheDocument();
  });
});

