import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminCatalog from './AdminCatalog';

const mockApiGet = vi.fn();

vi.mock('../../hooks/useAdminPermissions', () => ({
  useAdminPermissions: () => ({
    hasPermission: () => true,
  }),
}));

vi.mock('../../api/client', () => ({
  default: {
    get: (...args: unknown[]) => mockApiGet(...args),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('../../api/admin.api', () => ({
  uploadAdminProductImage: vi.fn(),
  ADMIN_CATALOG_TIMEOUT_MS: 90000,
}));

describe('AdminCatalog smoke', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApiGet.mockImplementation(async (url: string) => {
      if (url.includes('/categories')) {
        return { data: { data: [{ id: 5, name: 'Букеты', sort_order: 0, is_active: true }] } };
      }
      if (url.includes('/products')) {
        return {
          data: {
            data: {
              items: [
                {
                  id: 10,
                  category_id: 5,
                  category_name: 'Букеты',
                  name: 'Розы',
                  price: 3000,
                  images: [],
                  in_stock: true,
                  is_hit: false,
                  sort_order: 0,
                  is_active: true,
                },
              ],
            },
          },
        };
      }
      return { data: { data: [] } };
    });
  });

  it('opens product form by deep link and shows reorder tab', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/catalog?tab=products&productId=10']}>
        <AdminCatalog />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('admin-catalog-product-name-input')).toHaveValue('Розы');
    });

    fireEvent.click(screen.getByTestId('admin-catalog-tab-order'));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Порядок категорий/i })).toBeInTheDocument();
    });
  });
});

