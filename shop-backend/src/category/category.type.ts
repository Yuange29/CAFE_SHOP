import { ProductStatus } from "../product/enities/product.entity";
import { CategoryService } from "./category.service";

export type CategoryNode = {
    id: string;
    name: string;
    slug: string;
    parentId: string | null;
    children: CategoryNode[];
};

export type CategoryNodeAdmin = Awaited<
    ReturnType<CategoryService["getTree"]>
>[number];

export type StatusCounts = Record<ProductStatus, number> & { total: number };

export interface AdminCategoryNode {
    id: string;
    name: string;
    slug: string;
    counts: StatusCounts;
    branchTotal: number;
    children: AdminCategoryNode[];
}

export const emptyCounts = (): StatusCounts => ({
    [ProductStatus.ACTIVE]: 0,
    [ProductStatus.DRAFT]: 0,
    [ProductStatus.ARCHIVED]: 0,
    total: 0,
});
