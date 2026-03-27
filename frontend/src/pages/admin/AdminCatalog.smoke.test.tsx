import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminCatalog from './AdminCatalog';

const mockApiGet = vi.fn();
const mockApiPatch = vi.fn();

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
    patch: (...args: unknown[]) => mockApiPatch(...args),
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
    mockApiPatch.mockResolvedValue({
      data: {
        success: true,
        data: {
          id: 10,
          is_active: false,
          in_stock: true,
        },
      },
    });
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

  it('updates active status from products list without validation errors', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/catalog?tab=products']}>
        <AdminCatalog />
      </MemoryRouter>
    );

    const activeToggle = await screen.findByRole('checkbox', { name: 'Активен' });
    fireEvent.click(activeToggle);

    await waitFor(() => {
      expect(mockApiPatch).toHaveBeenCalledWith(
        '/api/admin/catalog/products/10/status',
        { is_active: false },
        expect.objectContaining({ timeout: 90000 })
      );
    });
  });
});

