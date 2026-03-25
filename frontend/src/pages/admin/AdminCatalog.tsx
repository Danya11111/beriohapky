import { useState, useEffect } from 'react';
import { isAxiosError } from 'axios';
import apiClient from '../../api/client';
import { uploadAdminProductImage, ADMIN_CATALOG_TIMEOUT_MS } from '../../api/admin.api';
import { resolveImageUrl } from '../../utils/image';
import DangerActionModal from '../../components/DangerActionModal';
import { useAdminPermissions } from '../../hooks/useAdminPermissions';
import { ADMIN_PERMISSIONS } from '../../config/admin-permissions';
import './admin.css';

type Category = {
  id: number;
  name: string;
  slug?: string;
  parent_id?: number;
  sort_order?: number;
  is_active?: boolean;
};
type CategoryDraft = Partial<Category> & { product_ids?: number[] };

type Product = {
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
type ProductDraft = Omit<Partial<Product>, 'category_id'> & { category_id?: number | '__new__' | 'all' };

function getApiErrorMessage(error: unknown, fallback: string): string {
  if (isAxiosError(error)) {
    const msg = (error.response?.data as { error?: { message?: string } } | undefined)?.error?.message;
    if (typeof msg === 'string' && msg.trim()) return msg;
  }
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error ?? new Error('read-failed'));
    reader.readAsDataURL(file);
  });
}

async function prepareImageForUpload(file: File): Promise<{ dataBase64: string; contentType: string }> {
  const MAX_SIDE = 1200;
  const jpegQuality = 0.76;
  const dataUrl = await fileToDataUrl(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Не удалось прочитать изображение. Попробуйте JPG/PNG/WEBP.'));
    image.src = dataUrl;
  });

  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Не удалось подготовить изображение.');
  ctx.drawImage(img, 0, 0, width, height);
  const outputType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const encoded = canvas.toDataURL(outputType, outputType === 'image/jpeg' ? jpegQuality : undefined);
  const dataBase64 = encoded.includes(',') ? encoded.split(',')[1] : '';
  if (!dataBase64) throw new Error('Не удалось преобразовать изображение.');
  return { dataBase64, contentType: outputType };
}

const emptyCompositionRow = { name: '', quantity: 1 };

export default function AdminCatalog() {
  const [activeTab, setActiveTab] = useState<'products' | 'categories' | 'order'>('products');
  
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Form states
  const [editingCategory, setEditingCategory] = useState<CategoryDraft | null>(null);
  const [editingProduct, setEditingProduct] = useState<ProductDraft | null>(null);
  const [newCategoryNameForProduct, setNewCategoryNameForProduct] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [categoryProductSearch, setCategoryProductSearch] = useState('');
  const [showOnlyUncategorized, setShowOnlyUncategorized] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [dangerState, setDangerState] = useState<{ type: 'category' | 'product'; id: number; label: string } | null>(null);
  const [dangerLoading, setDangerLoading] = useState(false);
  const [dangerError, setDangerError] = useState<string | null>(null);
  const [compactView, setCompactView] = useState<boolean>(() => window.innerWidth <= 900);
  const { hasPermission } = useAdminPermissions();
  const canCreate = hasPermission(ADMIN_PERMISSIONS.CATALOG_CREATE);
  const canUpdate = hasPermission(ADMIN_PERMISSIONS.CATALOG_UPDATE);
  const canDelete = hasPermission(ADMIN_PERMISSIONS.CATALOG_DELETE);
  const canReorder = hasPermission(ADMIN_PERMISSIONS.CATALOG_REORDER);

  // Order tab: -1 = Все товары, 0 = Без категории, >0 = category id
  const [orderSelectedCategoryId, setOrderSelectedCategoryId] = useState<number | null>(null);
  const [orderCategoryRows, setOrderCategoryRows] = useState<Array<{ id: number; name: string; sort_order: number }>>([]);
  const [orderProductRows, setOrderProductRows] = useState<Array<{ id: number; name: string; sort_order: number; images: string[] }>>([]);
  const [orderSaving, setOrderSaving] = useState(false);
  const ORDER_ALL = -1;

  useEffect(() => {
    const onResize = () => setCompactView(window.innerWidth <= 900);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    fetchCategories();
    fetchProducts();
  }, [activeTab]);

  // Sync order rows when data or selection changes. Initial order: sort_order, then id.
  useEffect(() => {
    if (activeTab === 'order') {
      setOrderCategoryRows(
        categories.map((c) => ({ id: c.id, name: c.name, sort_order: c.sort_order ?? 0 }))
      );
      if (orderSelectedCategoryId === null) {
        setOrderProductRows([]);
      } else {
        let list: Product[];
        if (orderSelectedCategoryId === ORDER_ALL) {
          list = [...products];
        } else if (orderSelectedCategoryId === 0) {
          list = products.filter((p) => p.category_id == null);
        } else {
          list = products.filter((p) => p.category_id === orderSelectedCategoryId);
        }
        const sorted = list.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id);
        setOrderProductRows(
          sorted.map((p, i) => ({
            id: p.id,
            name: p.name,
            sort_order: i,
            images: p.images || [],
          }))
        );
      }
    }
  }, [activeTab, categories, products, orderSelectedCategoryId]);

  const fetchCategories = async () => {
    try {
      const res = await apiClient.get<{ success: true; data: Category[] }>('/api/admin/catalog/categories');
      setCategories(res.data?.data || []);
    } catch (e) {
      setError('Не удалось загрузить категории');
    }
  };

  const fetchProducts = async () => {
    setLoading(true);
    try {
      const limit = activeTab === 'order' ? 500 : 100;
      const res = await apiClient.get<{ success: true; data: { items: Product[] } }>(`/api/admin/catalog/products?limit=${limit}`);
      setProducts(res.data?.data?.items || []);
    } catch (e) {
      setError('Не удалось загрузить товары');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCategory) return;
    if (!editingCategory.name?.trim()) {
      setError('Название категории обязательно');
      return;
    }
    try {
      const payload = {
        name: editingCategory.name.trim(),
        is_active: editingCategory.is_active ?? true,
        product_ids: editingCategory.product_ids || [],
        product_order_ids: editingCategory.product_ids || [],
      };
      if (editingCategory.id) {
        await apiClient.put(`/api/admin/catalog/categories/${editingCategory.id}`, payload);
      } else {
        await apiClient.post('/api/admin/catalog/categories', payload);
      }
      setEditingCategory(null);
      fetchCategories();
      fetchProducts();
    } catch (e) {
      setError(getApiErrorMessage(e, 'Ошибка при сохранении категории'));
    }
  };

  const handleDeleteCategory = async (id: number) => {
    const category = categories.find((c) => c.id === id);
    setDangerError(null);
    setDangerState({ type: 'category', id, label: category?.name ?? `ID ${id}` });
  };

  const handleSaveCategoryOrder = async () => {
    setOrderSaving(true);
    try {
      await apiClient.put('/api/admin/catalog/categories/reorder', {
        items: orderCategoryRows.map((r, i) => ({ id: r.id, sort_order: i })),
      });
      fetchCategories();
    } catch (e) {
      setError(getApiErrorMessage(e, 'Ошибка при сохранении порядка категорий'));
    } finally {
      setOrderSaving(false);
    }
  };

  const handleSaveProductOrder = async () => {
    if (orderSelectedCategoryId === null) return;
    setOrderSaving(true);
    try {
      await apiClient.put('/api/admin/catalog/products/reorder', {
        items: orderProductRows.map((r, i) => ({ id: r.id, sort_order: i })),
      });
      fetchProducts();
    } catch (e) {
      setError(getApiErrorMessage(e, 'Ошибка при сохранении порядка товаров'));
    } finally {
      setOrderSaving(false);
    }
  };

  const moveOrderRow = <T extends { id: number; sort_order: number }>(
    rows: T[],
    index: number,
    direction: 'up' | 'down'
  ): T[] => {
    const next = [...rows];
    const swapIdx = direction === 'up' ? index - 1 : index + 1;
    if (swapIdx < 0 || swapIdx >= next.length) return rows;
    [next[index], next[swapIdx]] = [next[swapIdx], next[index]];
    return next.map((r, i) => ({ ...r, sort_order: i })) as T[];
  };

  const setOrderProductRowPosition = (rowId: number, newPos: number) => {
    const idx = orderProductRows.findIndex((r) => r.id === rowId);
    if (idx < 0) return;
    const pos = Math.max(0, Math.min(newPos, orderProductRows.length - 1));
    if (pos === idx) return;
    const next = [...orderProductRows];
    const [item] = next.splice(idx, 1);
    next.splice(pos, 0, item);
    setOrderProductRows(next.map((r, i) => ({ ...r, sort_order: i })));
  };

  const setOrderCategoryRowPosition = (rowId: number, newPos: number) => {
    const idx = orderCategoryRows.findIndex((r) => r.id === rowId);
    if (idx < 0) return;
    const pos = Math.max(0, Math.min(newPos, orderCategoryRows.length - 1));
    if (pos === idx) return;
    const next = [...orderCategoryRows];
    const [item] = next.splice(idx, 1);
    next.splice(pos, 0, item);
    setOrderCategoryRows(next.map((r, i) => ({ ...r, sort_order: i })));
  };

  const getFilteredCategoryProducts = () => {
    const query = categoryProductSearch.trim().toLowerCase();
    return products.filter((product) => {
      if (showOnlyUncategorized && product.category_id) return false;
      if (!query) return true;
      return product.name.toLowerCase().includes(query);
    });
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    if (!editingProduct.name?.trim()) {
      setError('Название товара обязательно');
      return;
    }
    if (editingProduct.price == null || Number.isNaN(Number(editingProduct.price))) {
      setError('Цена обязательна');
      return;
    }
    if (!editingProduct.images || editingProduct.images.length === 0) {
      setError('Добавьте хотя бы одно изображение товара');
      return;
    }
    try {
      let categoryId: number | null | undefined =
        editingProduct.category_id === 'all' ? null : typeof editingProduct.category_id === 'number' ? editingProduct.category_id : null;
      if (editingProduct.category_id === '__new__') {
        if (!newCategoryNameForProduct.trim()) {
          setError('Введите название новой категории');
          return;
        }
        const categoryRes = await apiClient.post<{ success: true; data: Category }>(
          '/api/admin/catalog/categories',
          { name: newCategoryNameForProduct.trim(), is_active: true },
          { timeout: ADMIN_CATALOG_TIMEOUT_MS }
        );
        categoryId = categoryRes.data?.data?.id;
        await fetchCategories();
      }

      const payload = {
        ...editingProduct,
        category_id: categoryId ?? null,
        cost_price:
          editingProduct.cost_price == null || Number.isNaN(Number(editingProduct.cost_price))
            ? null
            : Number(editingProduct.cost_price),
      };
      if (editingProduct.id) {
        await apiClient.put(`/api/admin/catalog/products/${editingProduct.id}`, payload, {
          timeout: ADMIN_CATALOG_TIMEOUT_MS,
        });
      } else {
        await apiClient.post('/api/admin/catalog/products', payload, {
          timeout: ADMIN_CATALOG_TIMEOUT_MS,
        });
      }
      setEditingProduct(null);
      setNewCategoryNameForProduct('');
      fetchProducts();
    } catch (e) {
      setError(getApiErrorMessage(e, 'Ошибка при сохранении товара'));
    }
  };

  const handleDeleteProduct = async (id: number) => {
    const product = products.find((p) => p.id === id);
    setDangerError(null);
    setDangerState({ type: 'product', id, label: product?.name ?? `ID ${id}` });
  };

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0 || !editingProduct) return;
    try {
      setUploadingImage(true);
      const uploadedUrls: string[] = [];
      for (const file of files) {
        if (!file.type.startsWith('image/')) continue;
        const prepared = await prepareImageForUpload(file);
        const url = await uploadAdminProductImage({
          fileName: file.name,
          contentType: prepared.contentType,
          dataBase64: prepared.dataBase64,
        });
        uploadedUrls.push(url);
      }
      if (uploadedUrls.length === 0) {
        setError('Выберите файлы изображений');
        return;
      }
      setEditingProduct({
        ...editingProduct,
        images: [...(editingProduct.images || []), ...uploadedUrls],
      });
    } catch (err) {
      setError(getApiErrorMessage(err, 'Не удалось загрузить изображение'));
    } finally {
      setUploadingImage(false);
      e.target.value = '';
    }
  };

  const composition = editingProduct?.composition || [emptyCompositionRow];

  return (
    <div className="admin-page">
      <div className="admin-tabs">
        <button 
          className={`admin-btn ${activeTab === 'products' ? 'admin-btn-primary' : 'admin-btn-secondary'}`}
          onClick={() => setActiveTab('products')}
        >
          Товары
        </button>
        <button 
          className={`admin-btn ${activeTab === 'categories' ? 'admin-btn-primary' : 'admin-btn-secondary'}`}
          onClick={() => setActiveTab('categories')}
        >
          Категории
        </button>
        <button 
          className={`admin-btn ${activeTab === 'order' ? 'admin-btn-primary' : 'admin-btn-secondary'}`}
          onClick={() => setActiveTab('order')}
        >
          Порядок
        </button>
      </div>

      {error && <div className="admin-error">{error}</div>}
      {notice && <div className="admin-card">{notice}</div>}
      {!canUpdate && <div className="admin-card">У вас только режим просмотра каталога: действия изменения скрыты или заблокированы.</div>}

      {activeTab === 'categories' && (
        <div>
          <div className="admin-section-header">
            <h2 className="admin-card-title">Категории</h2>
            <button
              className="admin-btn admin-btn-primary"
              disabled={!canCreate}
              onClick={() => {
                setEditingCategory({ is_active: true, product_ids: [] });
                setCategoryProductSearch('');
                setShowOnlyUncategorized(false);
              }}
            >
              + Добавить
            </button>
          </div>

          {editingCategory && (
            <form onSubmit={handleSaveCategory} className="admin-card admin-editor-form" style={{ marginBottom: '20px' }}>
              <label className="admin-field">
                <span className="admin-field-label">Название категории</span>
                <input
                  className="admin-input"
                  placeholder="Например: Букеты"
                  value={editingCategory.name || ''}
                  onChange={e => setEditingCategory({...editingCategory, name: e.target.value})}
                  required
                />
                <span className="admin-field-hint">Название категории, которое увидит клиент в каталоге.</span>
              </label>
              <div className="admin-field">
                <span className="admin-field-label">Товары в категории</span>
                {products.length > 0 && (
                  <div className="admin-category-products-toolbar">
                    <input
                      className="admin-input"
                      placeholder="Поиск товара..."
                      value={categoryProductSearch}
                      onChange={(e) => setCategoryProductSearch(e.target.value)}
                    />
                    <label className="admin-category-product-row">
                      <input
                        type="checkbox"
                        checked={showOnlyUncategorized}
                        onChange={(e) => setShowOnlyUncategorized(e.target.checked)}
                      />
                      <span>Только без категории</span>
                    </label>
                  </div>
                )}
                <div className="admin-category-products-list">
                  {products.length === 0 ? (
                    <span className="admin-field-hint">Товаров пока нет. Можно сохранить категорию без товаров.</span>
                  ) : (
                    getFilteredCategoryProducts().map((product) => {
                      const checked = (editingCategory.product_ids || []).includes(product.id);
                      return (
                        <label key={product.id} className="admin-category-product-row">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const currentIds = editingCategory.product_ids || [];
                              const nextIds = e.target.checked
                                ? Array.from(new Set([...currentIds, product.id]))
                                : currentIds.filter((id) => id !== product.id);
                              setEditingCategory({ ...editingCategory, product_ids: nextIds });
                            }}
                          />
                          <span>{product.name}</span>
                        </label>
                      );
                    })
                  )}
                </div>
                {products.length > 0 && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="admin-btn admin-btn-secondary admin-btn-sm"
                      onClick={() => {
                        const visibleIds = getFilteredCategoryProducts().map((p) => p.id);
                        const current = editingCategory.product_ids || [];
                        const merged = Array.from(new Set([...current, ...visibleIds]));
                        setEditingCategory({ ...editingCategory, product_ids: merged });
                      }}
                    >
                      Выбрать все видимые
                    </button>
                    <button
                      type="button"
                      className="admin-btn admin-btn-secondary admin-btn-sm"
                      onClick={() => {
                        const visibleIds = new Set(getFilteredCategoryProducts().map((p) => p.id));
                        const current = editingCategory.product_ids || [];
                        const next = current.filter((id) => !visibleIds.has(id));
                        setEditingCategory({ ...editingCategory, product_ids: next });
                      }}
                    >
                      Снять видимые
                    </button>
                    <button
                      type="button"
                      className="admin-btn admin-btn-secondary admin-btn-sm"
                      onClick={() => setEditingCategory({ ...editingCategory, product_ids: [] })}
                    >
                      Очистить выбор
                    </button>
                  </div>
                )}
                {(editingCategory.product_ids || []).length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <span className="admin-field-label">Очередность товаров в категории</span>
                    <div className="admin-category-products-list">
                      {(editingCategory.product_ids || []).map((productId, index) => {
                        const product = products.find((p) => p.id === productId);
                        if (!product) return null;
                        return (
                          <div key={productId} className="admin-category-product-row" style={{ justifyContent: 'space-between' }}>
                            <span>{product.name}</span>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                type="button"
                                className="admin-btn admin-btn-secondary admin-btn-sm"
                                disabled={index === 0}
                                onClick={() => {
                                  const next = [...(editingCategory.product_ids || [])];
                                  [next[index - 1], next[index]] = [next[index], next[index - 1]];
                                  setEditingCategory({ ...editingCategory, product_ids: next });
                                }}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="admin-btn admin-btn-secondary admin-btn-sm"
                                disabled={index === (editingCategory.product_ids || []).length - 1}
                                onClick={() => {
                                  const next = [...(editingCategory.product_ids || [])];
                                  [next[index + 1], next[index]] = [next[index], next[index + 1]];
                                  setEditingCategory({ ...editingCategory, product_ids: next });
                                }}
                              >
                                ↓
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input 
                  type="checkbox" 
                  checked={editingCategory.is_active ?? true} 
                  onChange={e => setEditingCategory({...editingCategory, is_active: e.target.checked})} 
                />
                Активна
              </label>
              <div style={{ display: 'flex', gap: '10px' }}>
                <button type="submit" className="admin-btn admin-btn-primary" disabled={editingCategory?.id ? !canUpdate : !canCreate}>Сохранить</button>
                <button type="button" className="admin-btn admin-btn-secondary" onClick={() => setEditingCategory(null)}>Отмена</button>
              </div>
            </form>
          )}

          {compactView ? (
            <div style={{ display: 'grid', gap: 10 }}>
              {categories.map((c) => (
                <div key={c.id} className="admin-card">
                  <div style={{ fontWeight: 700 }}>{c.name}</div>
                  <div>ID: {c.id}</div>
                  <div>Статус: {c.is_active ? 'Активна' : 'Отключена'}</div>
                  <div className="admin-cell-actions">
                    <button
                      className="admin-btn admin-btn-secondary admin-btn-sm"
                      onClick={() => {
                        setEditingCategory({
                          ...c,
                          product_ids: products.filter((p) => p.category_id === c.id).map((p) => p.id),
                        });
                        setCategoryProductSearch('');
                        setShowOnlyUncategorized(false);
                      }}
                    >
                      Ред.
                    </button>
                    <button className="admin-btn admin-btn-secondary admin-btn-sm" disabled={!canDelete} onClick={() => handleDeleteCategory(c.id)} style={{ color: 'red' }}>Удал.</button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th className="admin-th admin-num">ID</th>
                  <th className="admin-th">Название</th>
                  <th className="admin-th admin-center">Статус</th>
                  <th className="admin-th admin-center">Действия</th>
                </tr>
              </thead>
              <tbody>
                <tr className="admin-table-row">
                  <td className="admin-td admin-num admin-mono">0</td>
                  <td className="admin-td">Общая (все товары в наличии)</td>
                  <td className="admin-td admin-center">✅</td>
                  <td className="admin-td admin-center">Авто</td>
                </tr>
                {categories.map(c => (
                  <tr key={c.id} className="admin-table-row">
                    <td className="admin-td admin-num admin-mono">{c.id}</td>
                    <td className="admin-td">{c.name}</td>
                    <td className="admin-td admin-center">{c.is_active ? '✅' : '❌'}</td>
                    <td className="admin-td admin-center">
                      <div className="admin-cell-actions admin-cell-actions-center">
                      <button
                        className="admin-btn admin-btn-secondary admin-btn-sm"
                        onClick={() => {
                          setEditingCategory({
                            ...c,
                            product_ids: products.filter((p) => p.category_id === c.id).map((p) => p.id),
                          });
                          setCategoryProductSearch('');
                          setShowOnlyUncategorized(false);
                        }}
                      >
                        Ред.
                      </button>
                      <button className="admin-btn admin-btn-secondary admin-btn-sm" disabled={!canDelete} onClick={() => handleDeleteCategory(c.id)} style={{ color: 'red' }}>Удал.</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </div>
      )}

      {activeTab === 'order' && (
        <div className="admin-order-tab">
          <div className="admin-card" style={{ marginBottom: 20 }}>
            <h2 className="admin-card-title">Порядок категорий</h2>
            <p className="admin-order-hint">
              Порядок категорий: число или стрелки ↑↓. При сдвиге товары ниже спускаются.
            </p>
            <div className="admin-order-list">
              {orderCategoryRows.map((row, idx) => (
                <div key={row.id} className="admin-order-row admin-order-row-compact">
                  <span className="admin-order-name">{row.name}</span>
                  <label className="admin-order-input-wrap">
                    <span className="admin-order-label">№</span>
                    <input
                      type="number"
                      min={0}
                      max={orderCategoryRows.length - 1}
                      className="admin-input admin-order-input admin-order-input-sm"
                      value={row.sort_order}
                      onChange={(e) => {
                        const v = parseInt(e.target.value, 10);
                        if (Number.isFinite(v)) setOrderCategoryRowPosition(row.id, v);
                      }}
                    />
                  </label>
                  <div className="admin-order-arrows">
                    <button
                      type="button"
                      className="admin-btn admin-btn-secondary admin-btn-sm admin-order-arrow"
                      disabled={idx === 0}
                      onClick={() => setOrderCategoryRows((prev) => moveOrderRow(prev, idx, 'up'))}
                      title="Выше"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="admin-btn admin-btn-secondary admin-btn-sm admin-order-arrow"
                      disabled={idx === orderCategoryRows.length - 1}
                      onClick={() => setOrderCategoryRows((prev) => moveOrderRow(prev, idx, 'down'))}
                      title="Ниже"
                    >
                      ↓
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              className="admin-btn admin-btn-primary"
              onClick={handleSaveCategoryOrder}
              disabled={!canReorder || orderSaving || orderCategoryRows.length === 0}
            >
              {orderSaving ? 'Сохранение…' : 'Сохранить порядок категорий'}
            </button>
          </div>

          <div className="admin-card">
            <h2 className="admin-card-title">Порядок товаров в категории</h2>
            <p className="admin-order-hint">
              Выберите категорию. Порядок: число или стрелки ↑↓. При сдвиге остальные опускаются.
            </p>
            <div className="admin-order-category-btns">
              <button
                type="button"
                className={`admin-btn ${orderSelectedCategoryId === ORDER_ALL ? 'admin-btn-primary' : 'admin-btn-secondary'}`}
                onClick={() => setOrderSelectedCategoryId(orderSelectedCategoryId === ORDER_ALL ? null : ORDER_ALL)}
              >
                Все товары
              </button>
              <button
                type="button"
                className={`admin-btn ${orderSelectedCategoryId === 0 ? 'admin-btn-primary' : 'admin-btn-secondary'}`}
                onClick={() => setOrderSelectedCategoryId(orderSelectedCategoryId === 0 ? null : 0)}
              >
                Без категории
              </button>
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`admin-btn ${orderSelectedCategoryId === c.id ? 'admin-btn-primary' : 'admin-btn-secondary'}`}
                  onClick={() => setOrderSelectedCategoryId(orderSelectedCategoryId === c.id ? null : c.id)}
                >
                  {c.name}
                </button>
              ))}
            </div>
            {orderSelectedCategoryId !== null && (
              <>
                <div className="admin-order-list admin-order-products">
                  {orderProductRows.map((row, idx) => (
                    <div key={row.id} className="admin-order-row admin-order-product-row">
                      <div className="admin-order-product-thumb">
                        {row.images?.[0] ? (
                          <img src={resolveImageUrl(row.images[0])} alt="" />
                        ) : (
                          <div className="admin-order-product-thumb-placeholder" />
                        )}
                      </div>
                      <div className="admin-order-product-info">
                        <span className="admin-order-product-name">{row.name}</span>
                      </div>
                      <label className="admin-order-input-wrap">
                        <span className="admin-order-label">№</span>
                        <input
                          type="number"
                          min={0}
                          max={orderProductRows.length - 1}
                          className="admin-input admin-order-input admin-order-input-sm"
                          value={row.sort_order}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            if (Number.isFinite(v)) setOrderProductRowPosition(row.id, v);
                          }}
                        />
                      </label>
                      <div className="admin-order-arrows">
                        <button
                          type="button"
                          className="admin-btn admin-btn-secondary admin-btn-sm admin-order-arrow"
                          disabled={idx === 0}
                          onClick={() => setOrderProductRows((prev) => moveOrderRow(prev, idx, 'up'))}
                          title="Выше"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="admin-btn admin-btn-secondary admin-btn-sm admin-order-arrow"
                          disabled={idx === orderProductRows.length - 1}
                          onClick={() => setOrderProductRows((prev) => moveOrderRow(prev, idx, 'down'))}
                          title="Ниже"
                        >
                          ↓
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  className="admin-btn admin-btn-primary"
                  onClick={handleSaveProductOrder}
                  disabled={!canReorder || orderSaving || orderProductRows.length === 0}
                >
                  {orderSaving ? 'Сохранение…' : 'Сохранить порядок товаров'}
                </button>
              </>
            )}
            {orderSelectedCategoryId !== null && orderProductRows.length === 0 && (
              <p className="admin-order-hint">В этой категории нет товаров</p>
            )}
          </div>
        </div>
      )}

      {activeTab === 'products' && (
        <div>
          <div className="admin-section-header">
            <h2 className="admin-card-title">Товары</h2>
            <button
              className="admin-btn admin-btn-primary"
              disabled={!canCreate}
              onClick={() => {
                setEditingProduct({ is_active: true, in_stock: true, is_hit: false, images: [], composition: [{ ...emptyCompositionRow }], stock_quantity: undefined });
                setNewCategoryNameForProduct('');
              }}
            >
              + Добавить
            </button>
          </div>

          {editingProduct && (
            <form onSubmit={handleSaveProduct} className="admin-card admin-editor-form" style={{ marginBottom: '20px' }}>
              <label className="admin-field">
                <span className="admin-field-label">Название товара</span>
                <input
                  className="admin-input"
                  placeholder="Например: Розовый букет"
                  value={editingProduct.name || ''}
                  onChange={e => setEditingProduct({...editingProduct, name: e.target.value})}
                  required
                />
              </label>
              <label className="admin-field">
                <span className="admin-field-label">Описание товара</span>
                <textarea
                  className="admin-input"
                  placeholder="Что входит в букет, кому подойдет и т.д."
                  value={editingProduct.description || ''}
                  onChange={e => setEditingProduct({...editingProduct, description: e.target.value})}
                />
              </label>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <label className="admin-field" style={{ flex: 1, minWidth: 160 }}>
                  <span className="admin-field-label">Текущая цена, ₽</span>
                  <input
                    className="admin-input"
                    type="number"
                    value={editingProduct.price || ''}
                    onChange={e => setEditingProduct({...editingProduct, price: parseFloat(e.target.value)})}
                    required
                  />
                </label>
                <label className="admin-field" style={{ flex: 1, minWidth: 160 }}>
                  <span className="admin-field-label">Старая цена, ₽ (опционально)</span>
                  <input
                    className="admin-input"
                    type="number"
                    value={editingProduct.old_price || ''}
                    onChange={e => setEditingProduct({...editingProduct, old_price: parseFloat(e.target.value)})}
                  />
                </label>
                <label className="admin-field" style={{ flex: 1, minWidth: 160 }}>
                  <span className="admin-field-label">Себестоимость, ₽</span>
                  <input
                    className="admin-input"
                    type="number"
                    min={0}
                    value={editingProduct.cost_price ?? ''}
                    onChange={e => setEditingProduct({...editingProduct, cost_price: e.target.value ? parseFloat(e.target.value) : undefined})}
                    placeholder="Опционально"
                  />
                </label>
              </div>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <label className="admin-field" style={{ flex: 1, minWidth: 220 }}>
                  <span className="admin-field-label">Категория товара</span>
                  <select
                    className="admin-input"
                    value={editingProduct.category_id ?? ''}
                    onChange={e => {
                      const nextValue = e.target.value;
                      setEditingProduct({
                        ...editingProduct,
                        category_id:
                          nextValue === '__new__' || nextValue === 'all'
                            ? nextValue
                            : nextValue
                              ? parseInt(nextValue, 10)
                              : undefined,
                      });
                    }}
                  >
                    <option value="all">Общая (все товары)</option>
                    <option value="">Без категории</option>
                    <option value="__new__">Новая категория...</option>
                    {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  {categories.length === 0 && (
                    <span className="admin-field-hint">Категории пока не созданы, можно выбрать пункт "Новая категория...".</span>
                  )}
                </label>
              </div>
              {editingProduct.category_id === '__new__' && (
                <div className="admin-quick-category">
                  <label className="admin-field">
                    <span className="admin-field-label">Название новой категории</span>
                    <input
                      className="admin-input"
                      placeholder="Например: Монобукеты"
                      value={newCategoryNameForProduct}
                      onChange={(e) => setNewCategoryNameForProduct(e.target.value)}
                    />
                  </label>
                </div>
              )}

              <div className="admin-field">
                <span className="admin-field-label">Изображения товара</span>
                <div className="admin-upload-row">
                  <label className="admin-btn admin-btn-secondary" style={{ cursor: uploadingImage ? 'not-allowed' : 'pointer' }}>
                    {uploadingImage ? 'Загрузка...' : 'Загрузить изображения'}
                    <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={handleUploadImage} disabled={uploadingImage} style={{ display: 'none' }} />
                  </label>
                </div>
                {(editingProduct.images || []).length > 0 && (
                  <div className="admin-upload-preview-list">
                    {(editingProduct.images || []).map((img, idx) => (
                      <div className="admin-upload-preview-item" key={`${img}-${idx}`}>
                        <img src={resolveImageUrl(img)} alt="" />
                        <div style={{ display: 'flex', gap: 6, width: '100%' }}>
                          <button
                            type="button"
                            className="admin-btn admin-btn-secondary admin-btn-sm"
                            disabled={idx === 0}
                            onClick={() => {
                              const next = [...(editingProduct.images || [])];
                              [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                              setEditingProduct({ ...editingProduct, images: next });
                            }}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="admin-btn admin-btn-secondary admin-btn-sm"
                            disabled={idx === (editingProduct.images || []).length - 1}
                            onClick={() => {
                              const next = [...(editingProduct.images || [])];
                              [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                              setEditingProduct({ ...editingProduct, images: next });
                            }}
                          >
                            ↓
                          </button>
                        </div>
                        <button
                          type="button"
                          className="admin-btn admin-btn-secondary admin-btn-sm"
                          onClick={() =>
                            setEditingProduct({
                              ...editingProduct,
                              images: (editingProduct.images || []).filter((_, imageIndex) => imageIndex !== idx),
                            })
                          }
                        >
                          Удалить
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="admin-field">
                <span className="admin-field-label">Состав (название - количество)</span>
                <div className="admin-composition-grid">
                  {composition.map((item, index) => (
                    <div className="admin-composition-row" key={`composition-row-${index}`}>
                      <input
                        className="admin-input"
                        placeholder="Название цветка/элемента"
                        value={item.name}
                        onChange={(e) => {
                          const next = [...composition];
                          next[index] = { ...next[index], name: e.target.value };
                          setEditingProduct({ ...editingProduct, composition: next });
                        }}
                      />
                      <input
                        className="admin-input"
                        type="number"
                        min={1}
                        placeholder="Кол-во"
                        value={item.quantity}
                        onChange={(e) => {
                          const next = [...composition];
                          next[index] = { ...next[index], quantity: Math.max(1, parseInt(e.target.value || '1', 10)) };
                          setEditingProduct({ ...editingProduct, composition: next });
                        }}
                      />
                      <button
                        type="button"
                        className="admin-btn admin-btn-secondary admin-btn-sm"
                        onClick={() => {
                          const next = composition.filter((_, rowIndex) => rowIndex !== index);
                          setEditingProduct({ ...editingProduct, composition: next.length ? next : [emptyCompositionRow] });
                        }}
                      >
                        Удалить
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="admin-btn admin-btn-secondary"
                    onClick={() => setEditingProduct({ ...editingProduct, composition: [...composition, { ...emptyCompositionRow }] })}
                  >
                    + Добавить строку состава
                  </button>
                </div>
              </div>

              <label className="admin-field">
                <span className="admin-field-label">Количество в наличии (шт.)</span>
                <input
                  className="admin-input"
                  type="number"
                  min={0}
                  value={editingProduct.stock_quantity ?? ''}
                  onChange={e => setEditingProduct({...editingProduct, stock_quantity: e.target.value ? parseInt(e.target.value, 10) : undefined})}
                  placeholder="Например: 100"
                  disabled={editingProduct.stock_quantity == null}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                  type="checkbox"
                  checked={editingProduct.stock_quantity == null}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      stock_quantity: e.target.checked ? undefined : 0,
                    })
                  }
                />
                Неограниченное количество
              </label>
              <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <input type="checkbox" checked={editingProduct.in_stock ?? true} onChange={e => setEditingProduct({...editingProduct, in_stock: e.target.checked})} />
                  В наличии
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <input type="checkbox" checked={editingProduct.is_hit ?? false} onChange={e => setEditingProduct({...editingProduct, is_hit: e.target.checked})} />
                  Хит продаж
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <input type="checkbox" checked={editingProduct.is_active ?? true} onChange={e => setEditingProduct({...editingProduct, is_active: e.target.checked})} />
                  Активен
                </label>
              </div>
              <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                <button type="submit" className="admin-btn admin-btn-primary" disabled={editingProduct?.id ? !canUpdate : !canCreate}>Сохранить</button>
                <button type="button" className="admin-btn admin-btn-secondary" onClick={() => setEditingProduct(null)}>Отмена</button>
              </div>
            </form>
          )}

          {loading ? <p>Загрузка...</p> : compactView ? (
            <div style={{ display: 'grid', gap: 10 }}>
              {products.map((p) => (
                <div key={p.id} className="admin-card">
                  <div style={{ fontWeight: 700 }}>{p.name}</div>
                  <div>Категория: {p.category_name || '-'}</div>
                  <div>Цена: {p.price} ₽</div>
                  <div>Себестоимость: {p.cost_price != null ? `${p.cost_price} ₽` : '—'}</div>
                  <div>Статус: {p.is_active ? 'Активен' : 'Выключен'}, {p.in_stock ? 'В наличии' : 'Нет в наличии'}</div>
                  <div className="admin-cell-actions">
                    <button className="admin-btn admin-btn-secondary admin-btn-sm" disabled={!canUpdate} onClick={() => setEditingProduct(p)}>Ред.</button>
                    <button className="admin-btn admin-btn-secondary admin-btn-sm" disabled={!canDelete} onClick={() => handleDeleteProduct(p.id)} style={{ color: 'red' }}>Удал.</button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th className="admin-th admin-num">ID</th>
                    <th className="admin-th admin-center">Фото</th>
                    <th className="admin-th">Название</th>
                    <th className="admin-th">Категория</th>
                    <th className="admin-th">Состав</th>
                    <th className="admin-th admin-num">Цена</th>
                    <th className="admin-th admin-num">Себестоимость</th>
                    <th className="admin-th admin-center">Статус</th>
                    <th className="admin-th admin-center">Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map(p => (
                    <tr key={p.id} className="admin-table-row">
                      <td className="admin-td admin-num admin-mono">{p.id}</td>
                      <td className="admin-td admin-center admin-cell-photo">
                        {p.images?.[0] && <img src={resolveImageUrl(p.images[0])} alt="" className="admin-thumb" />}
                      </td>
                      <td className="admin-td">{p.name}</td>
                      <td className="admin-td">{p.category_name || '-'}</td>
                      <td className="admin-td admin-cell-composition">{Array.isArray(p.composition) ? p.composition.map((line) => `${line.name} - ${line.quantity}`).join(', ') : '-'}</td>
                      <td className="admin-td admin-num admin-mono">{p.price} ₽</td>
                      <td className="admin-td admin-num admin-mono">{p.cost_price != null ? `${p.cost_price} ₽` : '—'}</td>
                      <td className="admin-td admin-center admin-cell-status">
                        {p.is_active ? '✅' : '❌'} {p.in_stock ? '📦' : '🚫'} {p.is_hit ? '🔥' : ''}
                      </td>
                      <td className="admin-td admin-center">
                        <div className="admin-cell-actions admin-cell-actions-center">
                        <button className="admin-btn admin-btn-secondary admin-btn-sm" disabled={!canUpdate} onClick={() => setEditingProduct(p)}>Ред.</button>
                        <button className="admin-btn admin-btn-secondary admin-btn-sm" disabled={!canDelete} onClick={() => handleDeleteProduct(p.id)} style={{ color: 'red' }}>Удал.</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <DangerActionModal
        open={dangerState != null}
        title="Опасное действие"
        description="Удаление необратимо и может повлиять на витрину и отчеты."
        entityLabel={dangerState?.label ?? ''}
        confirmationText="DELETE"
        requireReason
        loading={dangerLoading}
        error={dangerError}
        onClose={() => {
          if (!dangerLoading) setDangerState(null);
        }}
        onConfirm={async ({ reason }) => {
          if (!dangerState) return;
          setDangerLoading(true);
          setDangerError(null);
          try {
            if (dangerState.type === 'category') {
              await apiClient.delete(`/api/admin/catalog/categories/${dangerState.id}`, { data: { reason } });
              fetchCategories();
            } else {
              await apiClient.delete(`/api/admin/catalog/products/${dangerState.id}`, { data: { reason } });
              fetchProducts();
            }
            setNotice('Действие успешно выполнено.');
            setDangerState(null);
          } catch (e) {
            setDangerError(getApiErrorMessage(e, 'Ошибка при удалении'));
          } finally {
            setDangerLoading(false);
          }
        }}
      />
    </div>
  );
}
