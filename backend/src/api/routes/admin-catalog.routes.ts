import { Router } from 'express';
import { adminCatalogController } from '../controllers/admin-catalog.controller';
import { asyncHandler } from '../middlewares/async-handler';

const router = Router();

// Categories
router.get('/categories', asyncHandler(adminCatalogController.getCategories.bind(adminCatalogController)));
router.post('/categories', asyncHandler(adminCatalogController.createCategory.bind(adminCatalogController)));
router.put('/categories/reorder', asyncHandler(adminCatalogController.reorderCategories.bind(adminCatalogController)));
router.put('/categories/:id', asyncHandler(adminCatalogController.updateCategory.bind(adminCatalogController)));
router.delete('/categories/:id', asyncHandler(adminCatalogController.deleteCategory.bind(adminCatalogController)));

// Products
router.get('/products', asyncHandler(adminCatalogController.getProducts.bind(adminCatalogController)));
router.post('/products', asyncHandler(adminCatalogController.createProduct.bind(adminCatalogController)));
router.put('/products/reorder', asyncHandler(adminCatalogController.reorderProducts.bind(adminCatalogController)));
router.put('/products/:id', asyncHandler(adminCatalogController.updateProduct.bind(adminCatalogController)));
router.delete('/products/:id', asyncHandler(adminCatalogController.deleteProduct.bind(adminCatalogController)));
router.post('/products/upload-image', asyncHandler(adminCatalogController.uploadProductImage.bind(adminCatalogController)));

export default router;
