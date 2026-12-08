import { DataSource, Not, Repository } from "typeorm";

import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";

import { ProductStatus } from "../common/enums/product.enum";
import {
    isForeignKeyViolation,
    isUniqueViolation,
} from "../common/utils/db.util";
import { slugify } from "../common/utils/slug.util";
import { Product } from "../product/enities/product.entity";
import {
    AdminCategoryNode,
    CategoryNode,
    CategoryNodeAdmin,
    emptyCounts,
    StatusCounts,
} from "./category.type";
import { CreateCategoryDto } from "./dto/create-category.dto";
import { UpdateCategoryDto } from "./dto/update-category.dto";
import { Category } from "./entities/category.entity";

@Injectable()
export class CategoryService {
    constructor(
        @InjectRepository(Category)
        private readonly categoryRepository: Repository<Category>,
        @InjectRepository(Product)
        private readonly productCategory: Repository<Product>,
        private readonly dataSource: DataSource,
    ) {}

    async createCategory(dto: CreateCategoryDto) {
        const name = dto.name.trim();
        const slug = slugify(dto.name);
        if (!name || !slug) throw new Error("Category name is required");

        if (dto.parentId) {
            const parentExists = await this.categoryRepository.exists({
                where: { id: dto.parentId },
            });
            if (!parentExists)
                throw new NotFoundException("Parent category not found");
        }

        if (await this.categoryRepository.exists({ where: { slug } }))
            throw new ConflictException("Category name or slug already exists");

        try {
            return await this.categoryRepository.save(
                this.categoryRepository.create({
                    name,
                    slug,
                    parentId: dto.parentId ?? null,
                }),
            );
        } catch (error) {
            if (isUniqueViolation(error))
                throw new ConflictException(
                    "Category name or slug already exists",
                );
            throw error;
        }
    }

    async getBySlug(slug: string) {
        const rows = await this.categoryRepository.find();
        const byIds = new Map(rows.map((r) => [r.id, r]));

        const current = rows.find((r) => r.slug === slug);
        if (!current) throw new NotFoundException("Category not found");

        const breakcrumb: { id: string; name: string; slug: string }[] = [];
        for (
            let c: Category | undefined = current;
            c;
            c = c.parentId ? byIds.get(c.parentId) : undefined
        ) {
            breakcrumb.unshift({
                id: c.id,
                name: c.name,
                slug: c.slug,
            });
            if (!c.parentId) break;
        }

        return {
            ...current,
            breakcrumb,
            children: rows.filter((r) => r.parentId === current.id),
        };
    }

    async getTree() {
        const rows = await this.categoryRepository.find({
            select: ["id", "name", "slug", "parentId"],
            order: { name: "ASC" },
        });

        const nodes = new Map<string, CategoryNode>(
            rows.map((r) => [r.id, { ...r, children: [] }]),
        );

        const roots: CategoryNode[] = [];
        for (const node of nodes.values()) {
            const parent = node.parentId ? nodes.get(node.parentId) : undefined;
            (parent ? parent.children : roots).push(node);
        }

        return roots;
    }

    /**
     * get api: admin get category: full hd
     * @returns tree:category with product counts
     */
    async getCategoryTree() {
        const [tree, counts] = await Promise.all([
            this.getTree(),
            this.countByCategoryAndStatus(),
        ]);

        const build = (node: CategoryNodeAdmin): AdminCategoryNode => {
            const children = node.children.map(build);
            const own = counts.get(node.id) ?? emptyCounts();
            return {
                id: node.id,
                name: node.name,
                slug: node.slug,
                counts: own,
                branchTotal:
                    own.total +
                    children.reduce((sum, c) => sum + c.branchTotal, 0),
                children,
            };
        };

        return tree.map(build);
    }

    async getBranchCategoryIds(categoryId: string): Promise<string[]> {
        const rows = await this.dataSource
            .getRepository(Category)
            .find({ select: { id: true, parentId: true } });

        if (!rows.some((c) => c.id === categoryId))
            throw new NotFoundException("Category not found");

        const childrenOf = new Map<string, string[]>();
        for (const c of rows)
            if (c.parentId)
                childrenOf.set(c.parentId, [
                    ...(childrenOf.get(c.parentId) ?? []),
                    c.id,
                ]);

        const ids = [categoryId];
        for (let i = 0; i < ids.length; i++)
            ids.push(...(childrenOf.get(ids[i]) ?? []));
        return ids;
    }

    async updateCategory(id: string, dto: UpdateCategoryDto) {
        const category = await this.categoryRepository.findOne({
            where: { id },
        });

        if (!category) throw new NotFoundException("Category not found");

        if (dto.name !== undefined) {
            const name = dto.name.trim();
            const slug = slugify(dto.name);
            if (!slug)
                throw new BadRequestException("Category name is required");

            const duplicate = await this.categoryRepository.exists({
                where: { slug: slug, id: Not(id) },
            });

            if (duplicate)
                throw new BadRequestException(
                    "Category with this name already exists",
                );

            category.name = name;
        }

        if (dto.parentId !== undefined && dto.parentId !== category.parentId) {
            if (dto.parentId !== null)
                await this.assertValidParent(id, dto.parentId);
            category.parentId = dto.parentId;
        }

        return await this.categoryRepository.save(category);
    }

    async removeCategory(id: string) {
        const exist = await this.categoryRepository.exists({ where: { id } });
        if (!exist) throw new NotFoundException("Category not found");

        const hasChildren = await this.categoryRepository.exists({
            where: { parentId: id },
        });

        if (hasChildren)
            throw new ConflictException("Category still has sub-category");

        const hasProduct = await this.productCategory.exists({
            where: { categoryId: id },
        });

        if (hasProduct)
            throw new ConflictException("Category still has products");

        try {
            await this.categoryRepository.delete(id);
        } catch (error) {
            if (isForeignKeyViolation(error))
                throw new ConflictException(
                    "category is still referenced by other data",
                );

            throw error;
        }

        return { message: "Category removed" };
    }

    private async assertValidParent(id: string, parentId: string) {
        if (parentId === id)
            throw new BadRequestException("category can not be its own parent");

        const rows = await this.categoryRepository.find({
            select: { id: true, parentId: true },
        });

        const parentOf = new Map(rows.map((c) => [c.id, c.parentId]));

        if (!parentOf.has(parentId))
            throw new NotFoundException("parent can not be found");

        for (
            let cur: string | null | undefined = parentId;
            cur;
            cur = parentOf.get(cur)
        ) {
            if (cur === id) {
                throw new ConflictException(
                    "cannot  move a category  under its own descendant",
                );
            }
        }
    }

    private async countByCategoryAndStatus(): Promise<
        Map<string, StatusCounts>
    > {
        const rows = await this.dataSource
            .getRepository(Product)
            .createQueryBuilder("p")
            .select("p.categoryId", "categoryId")
            .addSelect("p.status", "status")
            .addSelect("COUNT(*)", "count")
            .groupBy("p.categoryId")
            .addGroupBy("p.status")
            .getRawMany<{
                categoryId: string;
                status: ProductStatus;
                count: string;
            }>();

        const result = new Map<string, StatusCounts>();
        for (const r of rows) {
            const counts = result.get(r.categoryId) ?? emptyCounts();
            const n = Number(r.count);
            counts[r.status] += n;
            counts.total += n;
            result.set(r.categoryId, counts);
        }
        return result;
    }
}
