import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import apiClient from '../../api/client';
import { uploadAdminProductImage, ADMIN_CATALOG_TIMEOUT_MS } from '../../api/admin.api';
import { resolveImageUrl } from '../../utils/image';
import DangerActionModal from '../../components/DangerActionModal';
import { useAdminPermissions } from '../../hooks/useAdminPermissions';
import { ADMIN_PERMISSIONS } from '../../config/admin-permissions';
import { emptyCompositionRow, getApiErrorMessage, prepareImageForUpload } from './catalog/catalog.helpers';
import type { Category, CategoryDraft, Product, ProductDraft } from './catalog/catalog.types';
import { CategoriesList, ProductsList } from './catalog/CatalogLists';
import CatalogReorderSection from './catalog/CatalogReorderSection';
import './admin.css';

export default function AdminCatalog() {
  const [searchParams, setSearchParams] = useSearchParams();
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
  const [categorySaving, setCategorySaving] = useState(false);
  const [productSaving, setProductSaving] = useState(false);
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
  const deepLinkTab = searchParams.get('tab');
  const deepLinkCategoryId = searchParams.get('categoryId');
  const deepLinkProductId = searchParams.get('productId');

  useEffect(() => {
    const onResize = () => setCompactView(window.innerWidth <= 900);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    fetchCategories();
    fetchProducts();
  }, [activeTab]);
  useEffect(() => {
    if (deepLinkTab === 'categories' || deepLinkTab === 'products' || deepLinkTab === 'order') {
      setActiveTab(deepLinkTab);
    }
  }, [deepLinkTab]);
  useEffect(() => {
    const categoryId = Number(deepLinkCategoryId);
    if (!Number.isInteger(categoryId) || categoryId <= 0 || categories.length === 0) return;
    const found = categories.find((c) => c.id === categoryId);
    if (!found) return;
    setActiveTab('categories');
    setEditingCategory({
      ...found,
      product_ids: products.filter((p) => p.category_id === found.id).map((p) => p.id),
    });
    setCategoryProductSearch('');
    setShowOnlyUncategorized(false);
  }, [deepLinkCategoryId, categories, products]);
  useEffect(() => {
    const productId = Number(deepLinkProductId);
    if (!Number.isInteger(productId) || productId <= 0 || products.length === 0) return;
    const found = products.find((p) => p.id === productId);
    if (!found) return;
    setActiveTab('products');
    setEditingProduct(found);
  }, [deepLinkProductId, products]);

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
    if (categorySaving) return;
    if (!editingCategory) return;
    if (!editingCategory.name?.trim()) {
      setError('Название категории обязательно');
      return;
    }
    try {
      setCategorySaving(true);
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
      setNotice('Категория сохранена. Действие зафиксировано в журнале.');
    } catch (e) {
      setError(getApiErrorMessage(e, 'Ошибка при сохранении категории'));
    } finally {
      setCategorySaving(false);
    }
  };

  const handleDeleteCategory = async (id: number) => {
    const category = categories.find((c) => c.id === id);
    setDangerError(null);
    setDangerState({ type: 'category', id, label: category?.name ?? `ID ${id}` });
  };
  const openCategoryEditor = (draft: CategoryDraft) => {
    setEditingCategory(draft);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', 'categories');
      if (draft.id) next.set('categoryId', String(draft.id));
      else next.delete('categoryId');
      next.delete('productId');
      return next;
    });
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
  const resetOrderDrafts = () => {
    setOrderCategoryRows(categories.map((c) => ({ id: c.id, name: c.name, sort_order: c.sort_order ?? 0 })));
    if (orderSelectedCategoryId === null) {
      setOrderProductRows([]);
      return;
    }
    let list: Product[];
    if (orderSelectedCategoryId === ORDER_ALL) list = [...products];
    else if (orderSelectedCategoryId === 0) list = products.filter((p) => p.category_id == null);
    else list = products.filter((p) => p.category_id === orderSelectedCategoryId);
    const sorted = list.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id);
    setOrderProductRows(sorted.map((p, i) => ({ id: p.id, name: p.name, sort_order: i, images: p.images || [] })));
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (productSaving) return;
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
      setProductSaving(true);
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
      setNotice('Товар сохранен. Действие зафиксировано в журнале.');
    } catch (e) {
      setError(getApiErrorMessage(e, 'Ошибка при сохранении товара'));
    } finally {
      setProductSaving(false);
    }
  };

  const handleDeleteProduct = async (id: number) => {
    const product = products.find((p) => p.id === id);
    setDangerError(null);
    setDangerState({ type: 'product', id, label: product?.name ?? `ID ${id}` });
  };
  const openProductEditor = (draft: ProductDraft) => {
    setEditingProduct(draft);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', 'products');
      if (draft.id) next.set('productId', String(draft.id));
      else next.delete('productId');
      next.delete('categoryId');
      return next;
    });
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
          onClick={() => {
            setActiveTab('products');
            setSearchParams((prev) => {
              const next = new URLSearchParams(prev);
              next.set('tab', 'products');
              return next;
            });
          }}
        >
          Товары
        </button>
        <button 
          className={`admin-btn ${activeTab === 'categories' ? 'admin-btn-primary' : 'admin-btn-secondary'}`}
          onClick={() => {
            setActiveTab('categories');
            setSearchParams((prev) => {
              const next = new URLSearchParams(prev);
              next.set('tab', 'categories');
              return next;
            });
          }}
        >
          Категории
        </button>
        <button 
          className={`admin-btn ${activeTab === 'order' ? 'admin-btn-primary' : 'admin-btn-secondary'}`}
          onClick={() => {
            setActiveTab('order');
            setSearchParams((prev) => {
              const next = new URLSearchParams(prev);
              next.set('tab', 'order');
              return next;
            });
          }}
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
                setSearchParams((prev) => {
                  const next = new URLSearchParams(prev);
                  next.set('tab', 'categories');
                  next.delete('categoryId');
                  next.delete('productId');
                  return next;
                });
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
                <button type="submit" className="admin-btn admin-btn-primary" disabled={categorySaving || (editingCategory?.id ? !canUpdate : !canCreate)}>{categorySaving ? 'Сохранение...' : 'Сохранить'}</button>
                <button type="button" className="admin-btn admin-btn-secondary" disabled={categorySaving} onClick={() => {
                  setEditingCategory(null);
                  setSearchParams((prev) => {
                    const next = new URLSearchParams(prev);
                    next.delete('categoryId');
                    return next;
                  });
                }}>Отмена</button>
              </div>
            </form>
          )}

          <CategoriesList
            categories={categories}
            products={products}
            compactView={compactView}
            canDelete={canDelete}
            onDelete={handleDeleteCategory}
            onEdit={(category) => {
              openCategoryEditor(category);
              setCategoryProductSearch('');
              setShowOnlyUncategorized(false);
            }}
          />
        </div>
      )}

      {activeTab === 'order' && (
        <CatalogReorderSection
          orderCategoryRows={orderCategoryRows}
          orderProductRows={orderProductRows}
          orderSelectedCategoryId={orderSelectedCategoryId}
          categories={categories}
          orderSaving={orderSaving}
          canReorder={canReorder}
          orderAllValue={ORDER_ALL}
          onSelectCategory={setOrderSelectedCategoryId}
          onSetCategoryPos={setOrderCategoryRowPosition}
          onSetProductPos={setOrderProductRowPosition}
          onMoveCategory={(idx, direction) => setOrderCategoryRows((prev) => moveOrderRow(prev, idx, direction))}
          onMoveProduct={(idx, direction) => setOrderProductRows((prev) => moveOrderRow(prev, idx, direction))}
          onSaveCategoryOrder={handleSaveCategoryOrder}
          onSaveProductOrder={handleSaveProductOrder}
          onResetDrafts={resetOrderDrafts}
        />
      )}

      {activeTab === 'products' && (
        <div>
          <div className="admin-section-header">
            <h2 className="admin-card-title">Товары</h2>
            <button
              className="admin-btn admin-btn-primary"
              disabled={!canCreate}
              onClick={() => {
                openProductEditor({ is_active: true, in_stock: true, is_hit: false, images: [], composition: [{ ...emptyCompositionRow }], stock_quantity: undefined });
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
                <button type="submit" className="admin-btn admin-btn-primary" disabled={productSaving || uploadingImage || (editingProduct?.id ? !canUpdate : !canCreate)}>{productSaving ? 'Сохранение...' : 'Сохранить'}</button>
                <button type="button" className="admin-btn admin-btn-secondary" disabled={productSaving || uploadingImage} onClick={() => {
                  setEditingProduct(null);
                  setSearchParams((prev) => {
                    const next = new URLSearchParams(prev);
                    next.delete('productId');
                    return next;
                  });
                }}>Отмена</button>
              </div>
            </form>
          )}

          <ProductsList
            products={products}
            compactView={compactView}
            loading={loading}
            canUpdate={canUpdate}
            canDelete={canDelete}
            onEdit={(product) => openProductEditor(product)}
            onDelete={handleDeleteProduct}
          />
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
