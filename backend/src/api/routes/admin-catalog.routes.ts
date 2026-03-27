import { Router } from 'express';
import { adminCatalogController } from '../controllers/admin-catalog.controller';
import { asyncHandler } from '../middlewares/async-handler';
import { requireAdminPermission } from '../middlewares/require-admin-permission';
import { ADMIN_PERMISSIONS } from '../../config/admin-permissions';
import { validateRequest } from '../middlewares/validate-request';
import {
  adminCategoryCreateSchema,
  adminCategoryUpdateSchema,
  adminDeleteWithReasonSchema,
  adminProductCreateSchema,
  adminProductStatusUpdateSchema,
  adminProductUpdateSchema,
  adminReorderSchema,
  adminUploadProductImageSchema,
} from '../validators/admin-write.schemas';

const router = Router();

// Categories
router.get('/categories', requireAdminPermission(ADMIN_PERMISSIONS.CATALOG_VIEW), asyncHandler(adminCatalogController.getCategories.bind(adminCatalogController)));
router.post('/categories', requireAdminPermission(ADMIN_PERMISSIONS.CATALOG_CREATE), validateRequest(adminCategoryCreateSchema), asyncHandler(adminCatalogController.createCategory.bind(adminCatalogController)));
router.put('/categories/reorder', requireAdminPermission(ADMIN_PERMISSIONS.CATALOG_REORDER), validateRequest(adminReorderSchema), asyncHandler(adminCatalogController.reorderCategories.bind(adminCatalogController)));
router.put('/categories/:id', requireAdminPermission(ADMIN_PERMISSIONS.CATALOG_UPDATE), validateRequest(adminCategoryUpdateSchema), asyncHandler(adminCatalogController.updateCategory.bind(adminCatalogController)));
router.delete('/categories/:id', requireAdminPermission(ADMIN_PERMISSIONS.CATALOG_DELETE), validateRequest(adminDeleteWithReasonSchema), asyncHandler(adminCatalogController.deleteCategory.bind(adminCatalogController)));

// Products
router.get('/products', requireAdminPermission(ADMIN_PERMISSIONS.CATALOG_VIEW), asyncHandler(adminCatalogController.getProducts.bind(adminCatalogController)));
router.post('/products', requireAdminPermission(ADMIN_PERMISSIONS.CATALOG_CREATE), validateRequest(adminProductCreateSchema), asyncHandler(adminCatalogController.createProduct.bind(adminCatalogController)));
router.put('/products/reorder', requireAdminPermission(ADMIN_PERMISSIONS.CATALOG_REORDER), validateRequest(adminReorderSchema), asyncHandler(adminCatalogController.reorderProducts.bind(adminCatalogController)));
router.put('/products/:id', requireAdminPermission(ADMIN_PERMISSIONS.CATALOG_UPDATE), validateRequest(adminProductUpdateSchema), asyncHandler(adminCatalogController.updateProduct.bind(adminCatalogController)));
router.patch('/products/:id/status', requireAdminPermission(ADMIN_PERMISSIONS.CATALOG_UPDATE), validateRequest(adminProductStatusUpdateSchema), asyncHandler(adminCatalogController.updateProductStatus.bind(adminCatalogController)));
router.delete('/products/:id', requireAdminPermission(ADMIN_PERMISSIONS.CATALOG_DELETE), validateRequest(adminDeleteWithReasonSchema), asyncHandler(adminCatalogController.deleteProduct.bind(adminCatalogController)));
router.post('/products/upload-image', requireAdminPermission(ADMIN_PERMISSIONS.CATALOG_UPDATE), validateRequest(adminUploadProductImageSchema), asyncHandler(adminCatalogController.uploadProductImage.bind(adminCatalogController)));

export default router;
